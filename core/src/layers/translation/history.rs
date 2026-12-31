//! A revision is the ID of the last snapshot made for this row. It survives
//! A -> B -> A and is independent of timestamps and unrelated metadata edits.
use super::*;
use rusqlite::{OptionalExtension, TransactionBehavior};

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS translation_history (
        id INTEGER PRIMARY KEY,
        project_id TEXT NOT NULL,
        segment_id TEXT NOT NULL,
        translated_text TEXT,
        translation_status TEXT NOT NULL,
        replaced_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS translation_history_row
        ON translation_history(project_id, segment_id, id DESC);";

fn history_error(_: rusqlite::Error) -> ApiError {
    ApiError::internal("failed to access translation history")
}

fn exists(db: &Connection) -> Result<bool, ApiError> {
    db.prepare_cached("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='translation_history')")
        .and_then(|mut s| s.query_row([], |r| r.get(0)))
        .map_err(history_error)
}

// Call inside the same read snapshot as the segment query. Old projects
// have no history table and must remain read-only until the first change.
pub(crate) fn revision(db: &Connection, project: &str, segment: &str) -> Result<i64, ApiError> {
    if !exists(db)? {
        return Ok(0);
    }
    db.prepare_cached(
        "SELECT COALESCE(MAX(id),0) FROM translation_history
        WHERE project_id=?1 AND segment_id=?2",
    )
    .and_then(|mut s| s.query_row([project, segment], |r| r.get(0)))
    .map_err(history_error)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page {
    entries: Vec<Entry>,
    has_more: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: i64,
    translated_text: Option<String>,
    translation_status: String,
    replaced_at_ms: i64,
}

pub(crate) fn list(path: String, segment: String, before: Option<i64>) -> Result<Page, ApiError> {
    const LIMIT: usize = 10;
    let project = open_project(OpenProjectRequest { project_path: path })?;
    let db_path = validated_project_path(&project.project_path)?.join("project.db");
    let mut db = crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(history_error)?;
    let tx = db.transaction().map_err(history_error)?;
    let row = select_translation_record(&tx, &project.project_id, &segment)?;
    let mut entries = Vec::new();
    if row.translation_revision > 0 {
        let mut stmt = tx
            .prepare(
                "SELECT id, translated_text, translation_status, replaced_at_ms
            FROM translation_history WHERE project_id=?1 AND segment_id=?2 AND id < ?3
            ORDER BY id DESC LIMIT ?4",
            )
            .map_err(history_error)?;
        let rows = stmt
            .query_map(
                params![
                    project.project_id,
                    segment,
                    before.unwrap_or(i64::MAX),
                    LIMIT as i64 + 1
                ],
                |r| {
                    Ok(Entry {
                        id: r.get(0)?,
                        translated_text: r.get(1)?,
                        translation_status: r.get(2)?,
                        replaced_at_ms: r.get(3)?,
                    })
                },
            )
            .map_err(history_error)?;
        for entry in rows {
            let entry = entry.map_err(history_error)?;
            validate_translation_text_status(
                entry.translated_text.as_deref(),
                &entry.translation_status,
            )?;
            entries.push(entry);
        }
    }
    let has_more = entries.len() > LIMIT;
    entries.truncate(LIMIT);
    Ok(Page { entries, has_more })
}

pub(crate) enum Change {
    Edit(TranslationUpdateRequest),
    ConfirmPreview(TranslationUpdateRequest, String),
    Restore {
        path: String,
        segment: String,
        id: i64,
        expected: i64,
    },
}

pub(crate) fn save(change: Change) -> Result<TranslationRecord, ApiError> {
    save_checked(change, None, None)
}

pub(super) fn save_run(
    request: TranslationUpdateRequest,
    progress: Option<&progress::Checkpoint>,
    state: &str,
    input_revision: i64,
) -> Result<TranslationRecord, ApiError> {
    save_checked(
        Change::Edit(request),
        Some(input_revision),
        progress.map(|p| (p, state)),
    )
}

pub(crate) fn check_revision(expected: Option<i64>, actual: i64) -> Result<(), ApiError> {
    if expected.is_some_and(|version| version != actual) {
        return Err(ApiError::conflict(
            "translation_conflict",
            "translation changed since it was loaded",
        ));
    }
    Ok(())
}

pub(crate) fn save_checked(
    change: Change,
    expected_input: Option<i64>,
    progress: Option<(&progress::Checkpoint, &str)>,
) -> Result<TranslationRecord, ApiError> {
    let (path, segment, expected) = match &change {
        Change::Edit(r) | Change::ConfirmPreview(r, _) => {
            (&r.project_path, &r.segment_id, r.expected_revision)
        }
        Change::Restore {
            path,
            segment,
            expected,
            ..
        } => (path, segment, Some(*expected)),
    };
    let project = open_project(OpenProjectRequest {
        project_path: path.clone(),
    })?;
    let db_path = validated_project_path(&project.project_path)?.join("project.db");
    let mut db = crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(history_error)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(history_error)?;
    let current = select_translation_record(&tx, &project.project_id, segment)?;
    let check = crate::layers::segments::check_input(expected_input, current.input_revision)
        .and_then(|_| check_revision(expected, current.translation_revision));
    if let Err(error) = check {
        // A response was received. Do not confuse a known conflict with a timeout.
        if let Some((p, _)) = progress {
            p.finish(&tx, &current, "skipped")?;
            tx.commit().map_err(history_error)?;
        }
        return Err(error);
    }
    if let Change::ConfirmPreview(_, run_id) = &change {
        progress::resolve_unknown(&tx, run_id, &current)?;
    }
    let saved = apply(&tx, &project, current, &change, progress)?;
    tx.commit().map_err(history_error)?;
    Ok(saved)
}

// Callers hold the writer transaction and have verified the original row.
pub(crate) fn apply(
    tx: &rusqlite::Transaction<'_>,
    project: &ProjectRecord,
    current: TranslationRecord,
    change: &Change,
    progress: Option<(&progress::Checkpoint, &str)>,
) -> Result<TranslationRecord, ApiError> {
    let segment = &current.segment_id;
    let (text, status) = match change {
        Change::Edit(r) | Change::ConfirmPreview(r, _) => {
            if let Some(status) = &r.translation_status {
                validate_translation_status(status)?;
            }
            next_translation_state(&current, &r.translated_text, &r.translation_status)?
        }
        Change::Restore { id, .. } => {
            let missing =
                || ApiError::bad_request("history_not_found", "translation revision not found");
            if current.translation_revision == 0 {
                return Err(missing());
            }
            let (text, status): (Option<String>, String) = tx
                .query_row(
                    "SELECT translated_text, translation_status FROM translation_history
                 WHERE project_id=?1 AND segment_id=?2 AND id=?3",
                    params![project.project_id, segment, id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(history_error)?
                .ok_or_else(missing)?;
            validate_translation_text_status(text.as_deref(), &status)?;
            (text, status)
        }
    };
    if current.translated_text == text && current.translation_status == status {
        if let Some((p, state)) = progress {
            p.finish(tx, &current, state)?;
        }
        return Ok(current);
    }
    if !exists(tx)? {
        tx.execute_batch(SCHEMA).map_err(history_error)?;
    }
    let inserted = tx.execute(
        "INSERT INTO translation_history(project_id,segment_id,translated_text,translation_status,replaced_at_ms)
         VALUES (?1,?2,?3,?4,?5)",
        params![project.project_id,segment,current.translated_text,current.translation_status,crate::current_millis() as i64],
    ).map_err(history_error)?;
    let updated = tx
        .execute(
            "UPDATE segments SET translated_text=?1,translation_status=?2,updated_at=?3
         WHERE project_id=?4 AND id=?5",
            params![
                text,
                status,
                next_update_timestamp(&current.updated_at),
                project.project_id,
                segment
            ],
        )
        .map_err(history_error)?;
    if inserted != 1 || updated != 1 {
        return Err(ApiError::internal("translation change was not saved"));
    }
    let saved = select_translation_record(tx, &project.project_id, segment)?;
    if let Some((p, state)) = progress {
        p.finish(tx, &saved, state)?;
    }
    Ok(saved)
}
