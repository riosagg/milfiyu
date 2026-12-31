//! Project backups. Only the published generation name is a public handle.
pub(crate) mod automatic;
mod files;
pub(crate) mod restore;
#[cfg(test)]
mod tests;
use self::files::{
    create_file, fingerprint, io_error, read_small, write_new, Fingerprint, Pending,
};
use crate::projects::{
    open_project, read_project_meta, read_project_record, OpenProjectRequest,
    MAX_PROJECT_META_BYTES,
};
use crate::storage::{self, open_project_database, ProjectDirectory, PROJECT_SCHEMA_VERSION};
use crate::{current_millis, json_response, required_field, validated_project_path, ApiError};
use ring::rand::{SecureRandom, SystemRandom};
use rusqlite::{
    backup::{Backup, StepResult},
    ErrorCode, OpenFlags,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

type Result<T> = std::result::Result<T, ApiError>;
const DATABASE: &str = "project.db";
const METADATA: &str = "project.meta.json";
const MANIFEST: &str = "manifest.json";
const FORMAT: u32 = 1;
const MANIFEST_LIMIT: u64 = 16 * 1024;
const PAGE_SIZE: usize = 50;

fn invalid() -> ApiError {
    ApiError::bad_request(
        "invalid_backup",
        "backup is incomplete, damaged or mismatched",
    )
}

fn unsupported() -> ApiError {
    ApiError::bad_request(
        "unsupported_backup_version",
        "unsupported backup or project version",
    )
}

fn sqlite_error(e: rusqlite::Error) -> ApiError {
    match e.sqlite_error_code() {
        Some(ErrorCode::DiskFull) => io_error(std::io::ErrorKind::StorageFull.into()),
        Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => {
            ApiError::conflict("project_busy", "project is in use")
        }
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => invalid(),
        _ => ApiError::internal_with_code("backup_io_error", "could not copy project database"),
    }
}

fn new_id() -> Result<String> {
    let mut nonce = [0; 8];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| ApiError::internal("backup ID unavailable"))?;
    Ok(format!(
        "{:016}-{:016x}",
        current_millis(),
        u64::from_be_bytes(nonce)
    ))
}

fn valid_id(id: &str) -> bool {
    let Some((time, nonce)) = id.split_once('-') else {
        return false;
    };
    time.len() == 16
        && time.bytes().all(|b| b.is_ascii_digit())
        && nonce.len() == 16
        && nonce
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    format_version: u32,
    schema_version: String,
    project_id: String,
    backup_id: String,
    created_at_ms: u64,
    kind: String,
    segment_count: u64,
    translated_count: u64,
    database: Fingerprint,
    metadata: Fingerprint,
}

impl Manifest {
    fn summary(&self, status: &str) -> Value {
        json!({
            "backupId": self.backup_id,
            "createdAtMs": self.created_at_ms,
            "kind": self.kind,
            "segmentCount": self.segment_count,
            "translatedCount": self.translated_count,
            "dataBytes": self.database.bytes + self.metadata.bytes,
            "status": status
        })
    }
}

struct Repository {
    root: PathBuf,
    guard: ProjectDirectory,
    project_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Identity {
    project_id: String,
    schema_version: String,
}

fn identity(data: &[u8]) -> Result<String> {
    let meta: Identity = serde_json::from_slice(data).map_err(|_| invalid())?;
    if meta.schema_version != PROJECT_SCHEMA_VERSION {
        return Err(unsupported());
    }
    if meta.project_id.trim().is_empty() {
        return Err(invalid());
    }
    Ok(meta.project_id)
}

impl Repository {
    fn open(project: &Path) -> Result<Self> {
        let _project_guard = ProjectDirectory::open(project, false).map_err(io_error)?;
        let root = project.join("backups");
        let guard = ProjectDirectory::open(&root, false).map_err(io_error)?;
        let project_id = identity(&read_project_meta(&project.join(METADATA))?)?;
        Ok(Self {
            root,
            guard,
            project_id,
        })
    }

    fn list(&self, before: Option<&str>) -> Result<Value> {
        let mut ids = BTreeSet::new();
        self.guard.check_identity().map_err(io_error)?;
        for entry in fs::read_dir(&self.root).map_err(io_error)? {
            let name = entry.map_err(io_error)?.file_name();
            let Some(id) = name.to_str() else { continue };
            if !valid_id(id) || before.is_some_and(|cursor| id >= cursor) {
                continue;
            }
            ids.insert(id.to_owned());
            if ids.len() > PAGE_SIZE + 1 {
                ids.pop_first();
            }
        }
        let more = ids.len() > PAGE_SIZE;
        let mut backups = Vec::new();
        let mut last = None;
        for id in ids.into_iter().rev().take(PAGE_SIZE) {
            let summary = match self.inspect(&self.root.join(&id), &id, false) {
                Ok(m) => m.summary("unchecked"),
                Err(error) => json!({"backupId":id,"status":"invalid","error":error.code}),
            };
            backups.push(summary);
            last = Some(id);
        }
        Ok(json!({"backups": backups, "nextBeforeId": if more { last } else { None }}))
    }

    fn inspect(&self, path: &Path, id: &str, verify: bool) -> Result<Manifest> {
        self.guard.check_identity().map_err(io_error)?;
        Self::inspect_generation(path, id, verify, Some(&self.project_id))
    }

    fn inspect_generation(
        path: &Path,
        id: &str,
        verify: bool,
        expected_project: Option<&str>,
    ) -> Result<Manifest> {
        let guard = ProjectDirectory::open(path, false).map_err(|_| invalid())?;
        let mut count = 0;
        for entry in fs::read_dir(path).map_err(|_| invalid())? {
            let entry = entry.map_err(|_| invalid())?;
            if !matches!(
                entry.file_name().to_str(),
                Some(DATABASE | METADATA | MANIFEST)
            ) {
                return Err(invalid());
            }
            count += 1;
        }
        if count != 3 {
            return Err(invalid());
        }
        let bytes = read_small(&path.join(MANIFEST), MANIFEST_LIMIT)?;
        let m: Manifest = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        if m.format_version != FORMAT || m.schema_version != PROJECT_SCHEMA_VERSION {
            return Err(unsupported());
        }
        if expected_project.is_some_and(|expected| expected != m.project_id)
            || m.backup_id != id
            || !matches!(m.kind.as_str(), "manual" | "automatic")
            || !valid_id(id)
            || id[..16].parse::<u64>().ok() != Some(m.created_at_ms)
            || m.translated_count > m.segment_count
            || m.metadata.bytes > MAX_PROJECT_META_BYTES as u64
            || m.database.bytes.checked_add(m.metadata.bytes).is_none()
        {
            return Err(invalid());
        }
        for (name, expected) in [(DATABASE, &m.database), (METADATA, &m.metadata)] {
            let file = path.join(name);
            let len = storage::open_regular_file(&file, false)
                .and_then(|f| f.metadata())
                .map_err(|_| invalid())?
                .len();
            if len == 0
                || len != expected.bytes
                || expected.sha256.len() != 64
                || !expected.sha256.bytes().all(|c| c.is_ascii_hexdigit())
                || (verify && fingerprint(&file)? != *expected)
            {
                return Err(invalid());
            }
        }
        if verify {
            let meta = read_small(&path.join(METADATA), MAX_PROJECT_META_BYTES as u64)?;
            if identity(&meta)? != m.project_id {
                return Err(invalid());
            }
            let record = read_project_record(path.to_str().ok_or_else(invalid)?.into(), &meta)
                .map_err(|e| {
                    if e.code == "unsupported_schema_version" {
                        unsupported()
                    } else {
                        invalid()
                    }
                })?;
            if record.project_id != m.project_id
                || check_database(path, &m.project_id)? != (m.segment_count, m.translated_count)
            {
                return Err(invalid());
            }
        }
        guard.check_identity().map_err(io_error)?;
        Ok(m)
    }
}

// The auxiliary connection reserves the writer slot even across processes.
// A backup source cannot itself be in a write transaction.
fn snapshot(
    project: &Path,
    dest: &Path,
    project_id: &str,
    expected_revision: Option<&str>,
) -> Result<()> {
    let _writer = storage::reserve_project_write(project)?;
    if let Some(expected) = expected_revision {
        if automatic::revision(project)? != expected {
            return Err(ApiError::conflict(
                "project_busy",
                "project changed before snapshot",
            ));
        }
    }
    let meta_path = project.join(METADATA);
    let meta = read_project_meta(&meta_path)?;
    if identity(&meta)? != project_id {
        return Err(invalid());
    }
    let source = open_project_database(&project.join(DATABASE), OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(sqlite_error)?;
    let db_path = dest.join(DATABASE);
    drop(create_file(&db_path)?);
    {
        let mut target = open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(sqlite_error)?;
        let copy = Backup::new(&source, &mut target).map_err(sqlite_error)?;
        match copy.step(-1).map_err(sqlite_error)? {
            StepResult::Done => (),
            _ => {
                return Err(ApiError::conflict(
                    "project_busy",
                    "could not finish the database snapshot",
                ))
            }
        }
    }
    storage::open_regular_file(&db_path, true)
        .and_then(|f| f.sync_all())
        .map_err(io_error)?;
    if read_project_meta(&meta_path)? != meta {
        return Err(ApiError::conflict(
            "project_busy",
            "project metadata changed during backup",
        ));
    }
    let target = dest.join(METADATA);
    write_new(&target, &meta)?;
    if read_small(&target, MAX_PROJECT_META_BYTES as u64)? != meta {
        return Err(invalid());
    }
    Ok(())
}

fn check_database(folder: &Path, project_id: &str) -> Result<(u64, u64)> {
    let db = open_project_database(&folder.join(DATABASE), OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| invalid())?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")
        .map_err(|_| invalid())?;
    let integrity: String = db
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|_| invalid())?;
    if integrity != "ok"
        || db
            .prepare("PRAGMA foreign_key_check")
            .and_then(|mut s| s.exists([]))
            .map_err(|_| invalid())?
    {
        return Err(invalid());
    }
    for table in [
        "import_jobs",
        "segments",
        "characters",
        "character_relations",
        "glossary_terms",
        "work_contexts",
    ] {
        let sql = format!("SELECT 1 FROM {table} WHERE project_id IS NOT ?1 LIMIT 1");
        if db
            .prepare(&sql)
            .and_then(|mut s| s.exists([project_id]))
            .map_err(|_| invalid())?
        {
            return Err(invalid());
        }
    }
    check_translation_tables(&db, project_id)?;
    counts(&db)
}

// Stream every revision, including those outside the first history page.
// Borrow SQLite's text for this row only, and keep content out of errors.
fn check_translation_history(db: &rusqlite::Connection, project_id: &str) -> Result<()> {
    let mut stmt = db
        .prepare(
            "SELECT h.translated_text, h.translation_status,
                    h.project_id IS ?1 AND s.project_id IS ?1
                    AND typeof(h.id)='integer' AND h.id>0
                    AND typeof(h.replaced_at_ms)='integer'
             FROM translation_history h LEFT JOIN segments s ON s.id=h.segment_id",
        )
        .map_err(|_| invalid())?;
    let mut rows = stmt.query([project_id]).map_err(|_| invalid())?;
    while let Some(row) = rows.next().map_err(|_| invalid())? {
        if !row.get::<_, bool>(2).map_err(|_| invalid())? {
            return Err(invalid());
        }
        let text = row
            .get_ref(0)
            .map_err(|_| invalid())?
            .as_str_or_null()
            .map_err(|_| invalid())?;
        let status = row
            .get_ref(1)
            .map_err(|_| invalid())?
            .as_str()
            .map_err(|_| invalid())?;
        crate::layers::translation::validate_translation_text_status(text, status)
            .map_err(|_| invalid())?;
    }
    Ok(())
}

// integrity_check validates the SQLite file, not whether this Core can read the
// optional history and recovery tables. Use the same gate for publish, restore
// and automatic retention. Never create or upgrade tables while checking a copy.
fn check_translation_tables(db: &rusqlite::Connection, project_id: &str) -> Result<()> {
    let history = "translation_history";
    let steps = "translation_run_steps";
    for table in [history, steps] {
        let kind: Option<String> = db
            .query_row(
                "SELECT (SELECT type FROM sqlite_schema WHERE name=?1 COLLATE NOCASE LIMIT 1)",
                [table],
                |r| r.get(0),
            )
            .map_err(|_| invalid())?;
        match kind.as_deref() {
            None => continue,
            Some("table") => {}
            _ => return Err(invalid()),
        }
        // Preparing explicit column references also checks empty tables.
        if table == history {
            check_translation_history(db, project_id)?;
            continue;
        }
        let sql = "SELECT 1 FROM translation_run_steps p
             LEFT JOIN segments s ON s.id=p.segment_id
             WHERE s.project_id IS NOT ?1 OR typeof(p.run_id)!='text'
                OR typeof(p.started_ms)!='integer'
                OR typeof(p.revision)!='integer' OR p.revision<0
                OR p.state IS NULL OR p.state NOT IN ('pending','unknown','failed','saved','skipped') LIMIT 1";
        if db
            .prepare(sql)
            .and_then(|mut stmt| stmt.exists([project_id]))
            .map_err(|_| invalid())?
        {
            return Err(invalid());
        }
    }
    // Both columns can be absent in older projects. A NULL step version
    // preserves the original pre-version checkpoint until a new plan is made.
    for table in ["segments", steps] {
        let present: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?1) WHERE name='input_revision')",
                [table],
                |r| r.get(0),
            )
            .map_err(|_| invalid())?;
        if present {
            let sql = if table == steps {
                "SELECT 1 FROM translation_run_steps WHERE input_revision IS NOT NULL AND
                 (typeof(input_revision)!='integer' OR input_revision<0) LIMIT 1"
            } else {
                "SELECT 1 FROM segments WHERE typeof(input_revision)!='integer' OR input_revision<0 LIMIT 1"
            };
            if db
                .prepare(sql)
                .and_then(|mut stmt| stmt.exists([]))
                .map_err(|_| invalid())?
            {
                return Err(invalid());
            }
        }
    }
    Ok(())
}

fn counts(db: &rusqlite::Connection) -> Result<(u64, u64)> {
    db.query_row(
        "SELECT COUNT(*), COUNT(NULLIF(trim(translated_text), '')) FROM segments",
        [],
        |r| Ok((r.get::<_, i64>(0)? as u64, r.get::<_, i64>(1)? as u64)),
    )
    .map_err(|_| invalid())
}

fn create(
    project: &Path,
    release: impl FnOnce(),
    write_manifest: impl FnOnce(&Path, &[u8]) -> Result<()>,
) -> Result<Value> {
    let manifest = publish(project, None, release, write_manifest)?;
    Ok(json!({
        "backup": manifest.summary("verified"),
        "excludedFolders": ["imports", "assets", "exports", "backups", "logs"]
    }))
}

fn publish(
    project: &Path,
    automatic_revision: Option<&str>,
    release: impl FnOnce(),
    write_manifest: impl FnOnce(&Path, &[u8]) -> Result<()>,
) -> Result<Manifest> {
    let record = open_project(OpenProjectRequest {
        project_path: project.to_str().ok_or_else(invalid)?.into(),
    })?;
    let repo = Repository::open(project)?;
    if repo.project_id != record.project_id {
        return Err(invalid());
    }
    let id = new_id()?;
    let stage = Pending::new(&repo.root, &id)?;
    snapshot(project, &stage.path, &repo.project_id, automatic_revision)?;
    release();
    let db = stage.path.join(DATABASE);
    let reader =
        open_project_database(&db, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(sqlite_error)?;
    let (segment_count, translated_count) = counts(&reader)?;
    drop(reader);
    let manifest = Manifest {
        format_version: FORMAT,
        schema_version: PROJECT_SCHEMA_VERSION.into(),
        project_id: repo.project_id.clone(),
        backup_id: id.clone(),
        kind: if automatic_revision.is_some() {
            "automatic"
        } else {
            "manual"
        }
        .into(),
        created_at_ms: id[..16].parse().map_err(|_| invalid())?,
        segment_count,
        translated_count,
        database: fingerprint(&db)?,
        metadata: fingerprint(&stage.path.join(METADATA))?,
    };
    let bytes = serde_json::to_vec_pretty(&manifest).map_err(|_| invalid())?;
    if bytes.len() as u64 > MANIFEST_LIMIT {
        return Err(invalid());
    }
    write_manifest(&stage.path.join(MANIFEST), &bytes)?;
    if repo.inspect(&stage.path, &id, true)? != manifest {
        return Err(invalid());
    }
    repo.guard.check_identity().map_err(io_error)?;
    stage.publish(&repo.root.join(&id))?;
    Ok(manifest)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreateRequest {
    project_path: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ListRequest {
    project_path: Option<String>,
    before_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct VerifyRequest {
    project_path: Option<String>,
    backup_id: Option<String>,
}

fn handle<T: serde::de::DeserializeOwned>(
    body: &[u8],
    operation: impl FnOnce(T) -> Result<Value>,
) -> String {
    let request = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "invalid backup request"));
    match request.and_then(operation) {
        Ok(value) => json_response(200, &value.to_string()),
        Err(error) => json_response(error.status_code, &error.body()),
    }
}

fn project_path(raw: Option<String>) -> Result<PathBuf> {
    validated_project_path(&required_field(raw, "projectPath")?)
}

fn check_id(id: &str) -> Result<()> {
    if valid_id(id) {
        Ok(())
    } else {
        Err(ApiError::bad_request(
            "validation_error",
            "invalid backup ID",
        ))
    }
}

pub(crate) fn handle_create(body: &[u8], release: impl FnOnce()) -> String {
    handle(body, |r: CreateRequest| {
        create(&project_path(r.project_path)?, release, write_new)
    })
}

pub(crate) fn handle_list(body: &[u8]) -> String {
    handle(body, |r: ListRequest| {
        if let Some(id) = &r.before_id {
            check_id(id)?;
        }
        Repository::open(&project_path(r.project_path)?)?.list(r.before_id.as_deref())
    })
}

pub(crate) fn handle_verify(body: &[u8]) -> String {
    handle(body, |r: VerifyRequest| {
        let id = required_field(r.backup_id, "backupId")?;
        check_id(&id)?;
        let repo = Repository::open(&project_path(r.project_path)?)?;
        let path = repo.root.join(&id);
        if let Err(error) = fs::symlink_metadata(&path) {
            if error.kind() == std::io::ErrorKind::NotFound {
                return Err(ApiError::not_found("backup_not_found", "backup not found"));
            }
            return Err(io_error(error));
        }
        let manifest = repo.inspect(&path, &id, true)?;
        restore::verified(&manifest)
    })
}
