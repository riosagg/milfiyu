//! Foreground checkpoints. No prompt, provider settings, source or response text.
use super::*;
use rusqlite::TransactionBehavior;
use serde::Deserialize;

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Checkpoint {
    pub run_id: String,
    // Only the first submit carries the complete, previewed set of row versions.
    pub targets: Option<BTreeMap<String, i64>>,
    pub input_targets: Option<BTreeMap<String, i64>>,
}

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS translation_run_steps (
        run_id TEXT NOT NULL, segment_id TEXT NOT NULL REFERENCES segments(id),
        started_ms INTEGER NOT NULL, revision INTEGER NOT NULL, input_revision INTEGER,
        state TEXT NOT NULL CHECK(state IN ('pending','unknown','failed','saved','skipped')),
        PRIMARY KEY(run_id,segment_id)
    );
    CREATE INDEX IF NOT EXISTS translation_steps_by_row ON translation_run_steps(segment_id,state);";

fn storage_error(_: rusqlite::Error) -> ApiError {
    ApiError::internal_with_code("progress_error", "could not access translation progress")
}

pub(super) fn stale() -> ApiError {
    ApiError::conflict(
        "progress_changed",
        "translation progress changed, create a new plan",
    )
}

fn database(path: &str, flags: OpenFlags) -> Result<(ProjectRecord, Connection), ApiError> {
    let project = open_project(OpenProjectRequest {
        project_path: path.to_owned(),
    })?;
    let db_path = validated_project_path(&project.project_path)?.join("project.db");
    let db = crate::storage::open_project_database(&db_path, flags).map_err(storage_error)?;
    Ok((project, db))
}

fn exists(db: &Connection) -> Result<bool, ApiError> {
    db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='translation_run_steps')",[],|r|r.get(0)).map_err(storage_error)
}

// Bind an explicit single-row preview to the uncertain send that existed
// before this request. A later interruption must never be acknowledged by it.
pub(super) fn unknown_run(path: &str, id: &str) -> Result<Option<String>, ApiError> {
    use rusqlite::OptionalExtension;
    let (project, mut db) = database(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let tx = db.transaction().map_err(storage_error)?;
    if !exists(&tx)? {
        return Ok(None);
    }
    let revision = history::revision(&tx, &project.project_id, id)?;
    tx.query_row(
        "SELECT run_id FROM translation_run_steps
        WHERE segment_id=?1 AND revision=?2 AND state='unknown'",
        params![id, revision],
        |r| r.get(0),
    )
    .optional()
    .map_err(storage_error)
}

pub(super) fn resolve_unknown(
    db: &Connection,
    run_id: &str,
    row: &TranslationRecord,
) -> Result<(), ApiError> {
    // The original batch never saved a result. Only the new, deliberately
    // accepted translation belongs to this row, so count the old step as skipped.
    if !exists(db)?
        || db
            .execute(
                "UPDATE translation_run_steps SET state='skipped'
        WHERE run_id=?1 AND segment_id=?2 AND revision=?3 AND state='unknown'",
                params![run_id, row.segment_id, row.translation_revision],
            )
            .map_err(storage_error)?
            != 1
    {
        return Err(stale());
    }
    Ok(())
}

// Suppress uncertain rows in ordinary plans too, including "all untranslated".
pub(super) fn unknowns(db: &Connection) -> Result<HashSet<(String, i64)>, ApiError> {
    if !exists(db)? {
        return Ok(HashSet::new());
    }
    let mut stmt = db
        .prepare("SELECT segment_id,revision FROM translation_run_steps WHERE state='unknown'")
        .map_err(storage_error)?;
    let mut pending = HashSet::new();
    for item in stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(storage_error)?
    {
        pending.insert(item.map_err(storage_error)?);
    }
    Ok(pending)
}

fn has_step_inputs(db: &Connection) -> Result<bool, ApiError> {
    db.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('translation_run_steps') WHERE name='input_revision')", [], |r|r.get(0)).map_err(storage_error)
}

// Input and translation versions are monotonic. Checking after prompt assembly
// protects the frozen request without holding a DB lock over the provider call.
pub(crate) fn verify(
    path: &str,
    ids: &[String],
    inputs: &BTreeMap<String, i64>,
    translations: &BTreeMap<String, i64>,
) -> Result<(), ApiError> {
    let (project, mut db) = database(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let tx = db.transaction().map_err(storage_error)?;
    for id in ids {
        if inputs.get(id).copied()
            != Some(crate::layers::segments::input_revision(
                &tx,
                &project.project_id,
                id,
            )?)
            || translations.get(id).copied()
                != Some(history::revision(&tx, &project.project_id, id)?)
        {
            return Err(stale());
        }
    }
    Ok(())
}

impl Checkpoint {
    // Register the plan and reserve the submitted rows before any provider I/O.
    // A process exit leaves an ambiguous request unknown, never pending.
    pub(crate) fn claim(
        &self,
        path: &str,
        batch: &BTreeMap<String, i64>,
        inputs: &BTreeMap<String, i64>,
    ) -> Result<(), ApiError> {
        if self.run_id.len() != 32
            || !self.run_id.bytes().all(|c| c.is_ascii_hexdigit())
            || batch.is_empty()
            || self.targets.is_some() != self.input_targets.is_some()
        {
            return Err(ApiError::bad_request(
                "validation_error",
                "invalid progress request",
            ));
        }
        let (project, mut db) = database(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(storage_error)?;
        tx.execute_batch(SCHEMA).map_err(storage_error)?;
        if !has_step_inputs(&tx)? {
            tx.execute_batch("ALTER TABLE translation_run_steps ADD COLUMN input_revision INTEGER")
                .map_err(storage_error)?;
        }
        if let (Some(targets), Some(initial)) = (&self.targets, &self.input_targets) {
            if !targets.keys().eq(initial.keys()) {
                return Err(stale());
            }
            if tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM translation_run_steps WHERE run_id=?1)",
                    [&self.run_id],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(storage_error)?
            {
                return Err(stale());
            }
            let started = crate::current_millis() as i64;
            let mut insert=tx.prepare("INSERT INTO translation_run_steps(run_id,segment_id,started_ms,revision,state,input_revision)
                SELECT ?1,id,?2,?3,'pending',?6 FROM segments WHERE id=?4 AND project_id=?5
                AND NOT EXISTS (SELECT 1 FROM translation_run_steps WHERE segment_id=?4 AND revision=?3 AND state='unknown')").map_err(storage_error)?;
            for (id, revision) in targets {
                if initial[id]
                    != crate::layers::segments::input_revision(&tx, &project.project_id, id)?
                    || *revision != history::revision(&tx, &project.project_id, id)?
                    || insert
                        .execute(params![
                            self.run_id,
                            started,
                            revision,
                            id,
                            project.project_id,
                            initial[id]
                        ])
                        .map_err(storage_error)?
                        != 1
                {
                    return Err(stale());
                }
            }
        }
        for (id, revision) in batch {
            let input = crate::layers::segments::input_revision(&tx, &project.project_id, id)?;
            if inputs.get(id) != Some(&input)
                || history::revision(&tx, &project.project_id, id)? != *revision
            {
                return Err(stale());
            }
            let changed=tx.execute("UPDATE translation_run_steps SET state='unknown'
                WHERE run_id=?1 AND segment_id=?2 AND revision=?3 AND input_revision=?4 AND state IN ('pending','failed')
                AND NOT EXISTS (SELECT 1 FROM translation_run_steps WHERE segment_id=?2 AND revision=?3 AND state='unknown')",
                params![self.run_id,id,revision,input]).map_err(storage_error)?;
            if changed != 1 {
                return Err(stale());
            }
            tx.execute(
                "UPDATE translation_run_steps SET state='skipped'
                WHERE run_id<>?1 AND segment_id=?2 AND state IN ('pending','failed')",
                params![self.run_id, id],
            )
            .map_err(storage_error)?;
        }
        tx.commit().map_err(storage_error)
    }

    // Called inside the same transaction that writes translation and history.
    pub(super) fn finish(
        &self,
        db: &Connection,
        row: &TranslationRecord,
        state: &str,
    ) -> Result<(), ApiError> {
        let n = db
            .execute(
                "UPDATE translation_run_steps SET state=?1,revision=?2
            WHERE run_id=?3 AND segment_id=?4 AND state='unknown'",
                params![state, row.translation_revision, self.run_id, row.segment_id],
            )
            .map_err(storage_error)?;
        if n != 1 {
            return Err(stale());
        }
        Ok(())
    }
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Summary {
    run_id: String,
    started_ms: i64,
    saved: usize,
    skipped: usize,
    pending: usize,
    failed: usize,
    unknown: Vec<i64>,
    remaining_ids: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Recovery {
    runs: Vec<Summary>,
    unfinished_ids: Vec<String>,
}

pub(crate) fn read(path: &str) -> Result<Recovery, ApiError> {
    let (project, mut db) = database(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let tx = db.transaction().map_err(storage_error)?;
    let mut summaries = BTreeMap::<String, Summary>::new();
    let mut blocked = HashSet::new();
    if exists(&tx)? {
        let version = if has_step_inputs(&tx)? {
            "p.input_revision"
        } else {
            "NULL"
        };
        let mut stmt=tx.prepare(&format!("SELECT p.run_id,p.started_ms,p.state,p.revision,s.id,s.display_order,s.translation_status,{version}
            FROM translation_run_steps p JOIN segments s ON s.id=p.segment_id
            WHERE s.project_id=?1 ORDER BY s.display_order,s.import_order,s.rowid")).map_err(storage_error)?;
        let mut rows = stmt.query([&project.project_id]).map_err(storage_error)?;
        while let Some(row) = rows.next().map_err(storage_error)? {
            let key: String = row.get(0).map_err(storage_error)?;
            let run = summaries.entry(key.clone()).or_default();
            run.run_id = key;
            run.started_ms = row.get(1).map_err(storage_error)?;
            let state: String = row.get(2).map_err(storage_error)?;
            let revision: i64 = row.get(3).map_err(storage_error)?;
            let id: String = row.get(4).map_err(storage_error)?;
            let status: String = row.get(6).map_err(storage_error)?;
            if state == "saved" {
                run.saved += 1;
            } else if state == "skipped"
                || revision != history::revision(&tx, &project.project_id, &id)?
            {
                run.skipped += 1;
            } else if state == "unknown" {
                blocked.insert(id);
                run.unknown.push(row.get(5).map_err(storage_error)?);
            } else if row.get::<_, Option<i64>>(7).map_err(storage_error)?
                != Some(crate::layers::segments::input_revision(
                    &tx,
                    &project.project_id,
                    &id,
                )?)
                || is_protected_translation_status_value(&status, false, false)
            {
                run.skipped += 1;
            } else {
                match state.as_str() {
                    "failed" => run.failed += 1,
                    "pending" => run.pending += 1,
                    _ => return Err(stale()),
                }
                run.remaining_ids.push(id);
            }
        }
    }
    let mut runs: Vec<_> = summaries.into_values().collect();
    runs.sort_by_key(|r| std::cmp::Reverse(r.started_ms));
    let mut stmt=tx.prepare("SELECT id FROM segments WHERE project_id=?1 AND translation_status IN ('untranslated','error')
        ORDER BY display_order,import_order,rowid").map_err(storage_error)?;
    let mut unfinished_ids = Vec::new();
    for id in stmt
        .query_map([&project.project_id], |r| r.get::<_, String>(0))
        .map_err(storage_error)?
    {
        let id = id.map_err(storage_error)?;
        if !blocked.contains(&id) {
            unfinished_ids.push(id);
        }
    }
    Ok(Recovery {
        runs,
        unfinished_ids,
    })
}
