use rusqlite::hooks::{AuthAction, AuthContext, Authorization, TransactionOperation};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::{fs, io};

use crate::ApiError;

pub(crate) const PROJECT_SCHEMA_VERSION: &str = "0.1.0";
pub(crate) const DB_APP_NAME: &str = "Milfiyu";
pub(crate) const DB_INFO_TABLE: &str = "__milfiyu_db_info";
pub(crate) const IMPORT_JOBS_TABLE: &str = "import_jobs";
pub(crate) const SEGMENTS_TABLE: &str = "segments";
pub(crate) const CHARACTERS_TABLE: &str = "characters";
pub(crate) const GLOSSARY_TERMS_TABLE: &str = "glossary_terms";
pub(crate) const CHARACTER_RELATIONS_TABLE: &str = "character_relations";
pub(crate) const WORK_CONTEXTS_TABLE: &str = "work_contexts";

pub(crate) const DB_FILES: [&str; 4] = [
    "project.db",
    "project.db-journal",
    "project.db-wal",
    "project.db-shm",
];

pub(crate) struct ProjectDirectory {
    path: PathBuf,
    #[cfg(windows)]
    _handles: Vec<fs::File>,
    #[cfg(unix)]
    handle: fs::File,
}

impl ProjectDirectory {
    pub(crate) fn create(path: &Path) -> io::Result<Self> {
        Self::open(path, true)
    }

    pub(crate) fn open(path: &Path, create: bool) -> io::Result<Self> {
        #[cfg(windows)]
        let handles = {
            use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
            use windows_sys::Win32::Storage::FileSystem::*;

            // Hold the path from the volume root down without delete sharing.
            // Opening a reparse point itself lets us reject it before descending.
            let mut options = fs::OpenOptions::new();
            options
                .access_mode(FILE_READ_ATTRIBUTES)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT);
            let mut handles = Vec::new();
            for dir in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
                if dir.parent().is_none() {
                    continue;
                }
                let handle = match options.open(dir) {
                    Err(err) if create && err.kind() == io::ErrorKind::NotFound => {
                        fs::create_dir(dir)?;
                        options.open(dir)?
                    }
                    result => result?,
                };
                let meta = handle.metadata()?;
                if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                handles.push(handle);
            }
            handles
        };
        #[cfg(not(windows))]
        if create {
            fs::create_dir_all(path)?;
        }
        #[cfg(unix)]
        let handle = {
            use std::os::unix::fs::OpenOptionsExt;
            fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
                .open(path)?
        };
        // System paths such as /tmp may themselves contain aliases on macOS.
        #[cfg(unix)]
        let path = path.canonicalize()?;
        let directory = Self {
            path: path.to_owned(),
            #[cfg(windows)]
            _handles: handles,
            #[cfg(unix)]
            handle,
        };
        directory.check_identity()?;
        Ok(directory)
    }

    pub(crate) fn check_identity(&self) -> io::Result<()> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let opened = self.handle.metadata()?;
            let current = fs::symlink_metadata(&self.path)?;
            if (opened.dev(), opened.ino()) != (current.dev(), current.ino()) {
                return Err(io::ErrorKind::InvalidData.into());
            }
        }
        Ok(())
    }
}

pub(crate) fn open_project_meta(path: &Path, write: bool) -> io::Result<fs::File> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let dir = ProjectDirectory::open(parent, false)?;
    let file = open_regular_file(&dir.path.join("project.meta.json"), write)?;
    dir.check_identity()?;
    Ok(file)
}

// Stage in the guarded project directory. Never truncate the live metadata or
// fall back to deleting it if atomic replacement is unavailable.
pub(crate) fn replace_project_meta(
    path: &Path,
    expected: &[u8],
    write: impl FnOnce(&mut fs::File) -> io::Result<()>,
) -> io::Result<()> {
    use std::io::Read;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT_ID: AtomicU64 = AtomicU64::new(0);

    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let dir = ProjectDirectory::open(parent, false)?;
    let target = dir.path.join("project.meta.json");
    let original = open_regular_file(&target, true)?;
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(0);
    }

    for _ in 0..64 {
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let tmp = dir.path.join(format!(
            ".project.meta.json.{}.{id}.tmp",
            std::process::id()
        ));
        let mut file = match options.open(&tmp) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            result => result?,
        };
        let result = (|| {
            write(&mut file)?;
            file.sync_all()?;
            drop(file);
            dir.check_identity()?;
            let mut staged = Vec::new();
            open_regular_file(&tmp, false)?
                .take(expected.len() as u64 + 1)
                .read_to_end(&mut staged)?;
            if staged != expected
                || serde_json::from_slice::<serde::de::IgnoredAny>(&staged).is_err()
            {
                return Err(io::ErrorKind::InvalidData.into());
            }
            // Windows requires both handles closed before renaming over the target.
            drop(original);
            drop(open_regular_file(&target, true)?);
            dir.check_identity()?;
            fs::rename(&tmp, &target)
        })();
        if result.is_err() && dir.check_identity().is_ok() {
            let _ = fs::remove_file(&tmp);
        }
        return result;
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

// Check the opened object before reading or truncating it. Never follow a leaf link.
pub(crate) fn open_regular_file(path: &Path, write: bool) -> io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.read(true).write(write);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::*;
        options
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE);
    }
    let file = options.open(path)?;
    let metadata = file.metadata()?;
    let mut regular = metadata.is_file();
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        regular &= metadata.nlink() == 1;
    }
    #[cfg(windows)]
    {
        use std::os::windows::{fs::MetadataExt, io::AsRawHandle};
        use windows_sys::Win32::Storage::FileSystem::*;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: file owns the handle throughout the call and info is writable.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
        regular &= metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
            && info.nNumberOfLinks == 1;
    }
    if !regular {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "expected a regular project file",
        ));
    }
    Ok(file)
}

#[derive(Default)]
struct CheckedDatabaseFiles {
    #[cfg(windows)]
    handles: Vec<fs::File>,
    #[cfg(unix)]
    db_identity: (u64, u64),
}

fn check_database_files(dir: &ProjectDirectory) -> io::Result<CheckedDatabaseFiles> {
    dir.check_identity()?;
    let mut checked = CheckedDatabaseFiles::default();
    for name in DB_FILES {
        let path = dir.path.join(name);
        #[cfg(windows)]
        let result = open_regular_file(&path, false).map(|file| checked.handles.push(file));
        #[cfg(not(windows))]
        let result = fs::symlink_metadata(&path).and_then(|metadata| {
            // Closing an extra file descriptor could release SQLite process locks.
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if metadata.nlink() != 1 {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                if name == "project.db" {
                    checked.db_identity = (metadata.dev(), metadata.ino());
                }
            }
            if !metadata.is_file() {
                return Err(io::ErrorKind::InvalidData.into());
            }
            Ok(())
        });
        match result {
            Ok(()) => {}
            Err(err) if name != "project.db" && err.kind() == io::ErrorKind::NotFound => {}
            Err(err) => return Err(err),
        }
    }
    Ok(checked)
}

pub(crate) fn open_project_database(
    db_path: &Path,
    flags: OpenFlags,
) -> rusqlite::Result<Connection> {
    let invalid = || rusqlite::Error::InvalidPath(db_path.to_owned());
    let parent = db_path.parent().ok_or_else(invalid)?;
    let dir = ProjectDirectory::open(parent, false).map_err(|_| invalid())?;
    let guards = check_database_files(&dir).map_err(|_| invalid())?;
    let path = dir.path.join("project.db");
    let mut connection =
        Connection::open_with_flags(&path, flags | OpenFlags::SQLITE_OPEN_NOFOLLOW)?;
    // SQLite must be free to remove its own journal after commit or rollback.
    #[cfg(windows)]
    drop(guards);
    // Retain the directory for the connection. Recheck late companions when
    // preparing SQL. This is not a filesystem lock during sqlite3_step().
    connection.authorizer(Some(move |ctx: AuthContext<'_>| {
        if matches!(
            ctx.action,
            AuthAction::Read { .. }
                | AuthAction::Transaction {
                    operation: TransactionOperation::Rollback
                }
        ) {
            // SELECT is checked once, not once per column. Never block rollback.
            return Authorization::Allow;
        }
        match check_database_files(&dir) {
            #[cfg(unix)]
            Ok(current) if current.db_identity != guards.db_identity => Authorization::Deny,
            Ok(_) => Authorization::Allow,
            Err(_) => Authorization::Deny,
        }
    }))?;
    Ok(connection)
}

// Hold SQLite's writer reservation across operations that also depend on the
// sidecar metadata. No SQL is written on this connection. Drop releases it.
pub(crate) fn reserve_project_write(project: &Path) -> Result<Connection, ApiError> {
    let db = open_project_database(&project.join("project.db"), OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "cannot open project database"))?;
    db.busy_timeout(std::time::Duration::ZERO)
        .and_then(|_| db.execute_batch("BEGIN IMMEDIATE"))
        .map_err(|err| match err.sqlite_error_code() {
            Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked) => {
                ApiError::conflict("project_busy", "project is in use")
            }
            _ => ApiError::internal("cannot reserve project for writing"),
        })?;
    Ok(db)
}

pub(crate) fn create_project_db(
    db_path: &PathBuf,
    created_at: &str,
    updated_at: &str,
) -> Result<(), ApiError> {
    let connection = open_project_database(db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|_| ApiError::internal("failed to create project.db"))?;

    if initialize_project_schema(&connection, created_at, updated_at).is_err() {
        drop(connection);

        if validate_project_db(db_path).is_ok() {
            return Ok(());
        }

        return Err(ApiError::internal("failed to initialize project.db"));
    }

    Ok(())
}

fn initialize_project_schema(
    connection: &Connection,
    created_at: &str,
    updated_at: &str,
) -> rusqlite::Result<()> {
    connection.execute_batch(
        "CREATE TABLE IF NOT EXISTS __milfiyu_db_info (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS import_jobs (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            source_file_name TEXT NOT NULL,
            source_file_path TEXT,
            format TEXT NOT NULL,
            status TEXT NOT NULL,
            total_segments INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            error_message TEXT
        );

        CREATE TABLE IF NOT EXISTS segments (
            id TEXT PRIMARY KEY,
            input_revision INTEGER NOT NULL DEFAULT 0,
            project_id TEXT NOT NULL,
            import_job_id TEXT,
            stable_key TEXT NOT NULL,
            import_order INTEGER NOT NULL,
            display_order INTEGER NOT NULL,
            source_text TEXT NOT NULL,
            corrected_source_text TEXT,
            source_correction_status TEXT NOT NULL DEFAULT 'none',
            source_corrected_at TEXT,
            translated_text TEXT,
            source_language TEXT NOT NULL,
            target_language TEXT NOT NULL,
            segment_type TEXT NOT NULL,
            speaker_id TEXT,
            listener_id TEXT,
            mapping_status TEXT NOT NULL,
            translation_status TEXT NOT NULL,
            source_ref_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, stable_key),
            FOREIGN KEY(import_job_id) REFERENCES import_jobs(id)
        );

        CREATE TABLE IF NOT EXISTS characters (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            target_name TEXT,
            aliases_json TEXT NOT NULL DEFAULT '[]',
            role TEXT,
            profile TEXT,
            speech_style TEXT,
            first_person TEXT,
            second_person TEXT,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, display_name)
        );

        CREATE TABLE IF NOT EXISTS glossary_terms (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            source_term TEXT NOT NULL,
            target_term TEXT,
            category TEXT,
            note TEXT,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, source_term)
        );

        CREATE TABLE IF NOT EXISTS character_relations (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            speaker_character_id TEXT NOT NULL,
            listener_character_id TEXT NOT NULL,
            relation_label TEXT,
            addressing TEXT,
            tone_note TEXT,
            translation_note TEXT,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, speaker_character_id, listener_character_id)
        );",
    )?;

    connection.execute_batch(
        "CREATE TABLE IF NOT EXISTS work_contexts (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            scope_type TEXT NOT NULL,
            name TEXT NOT NULL,
            summary TEXT,
            tone_note TEXT,
            narration_note TEXT,
            translation_note TEXT,
            status TEXT NOT NULL,
            start_segment_id TEXT,
            end_segment_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_work_contexts_project_scope
            ON work_contexts(project_id, scope_type);

        CREATE INDEX IF NOT EXISTS idx_work_contexts_project_start
            ON work_contexts(project_id, start_segment_id);

        CREATE INDEX IF NOT EXISTS idx_work_contexts_project_end
            ON work_contexts(project_id, end_segment_id);",
    )?;

    for (key, value) in [
        ("app_name", DB_APP_NAME),
        ("schema_version", PROJECT_SCHEMA_VERSION),
        ("created_at", created_at),
        ("updated_at", updated_at),
    ] {
        connection.execute(
            "INSERT INTO __milfiyu_db_info (key, value) VALUES (?1, ?2);",
            params![key, value],
        )?;
    }

    Ok(())
}

pub(crate) fn validate_project_db(db_path: &PathBuf) -> Result<(), ApiError> {
    if !db_path.is_file() {
        return Err(ApiError::bad_request(
            "invalid_project_db",
            "project.db is required",
        ));
    }

    let connection =
        open_project_database(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "project.db must be valid SQLite")
        })?;

    if !sqlite_table_exists(&connection, DB_INFO_TABLE)? {
        return Err(ApiError::bad_request(
            "invalid_project_db",
            "__milfiyu_db_info is required",
        ));
    }

    let app_name = db_info_value(&connection, "app_name")?;
    if app_name.as_deref() != Some(DB_APP_NAME) {
        return Err(ApiError::bad_request(
            "invalid_project_db",
            "project.db app_name is not supported",
        ));
    }

    let schema_version = db_info_value(&connection, "schema_version")?;
    if schema_version.as_deref() != Some(PROJECT_SCHEMA_VERSION) {
        return Err(ApiError::bad_request(
            "unsupported_schema_version",
            "project.db schema_version is not supported",
        ));
    }

    if !sqlite_table_exists(&connection, IMPORT_JOBS_TABLE)? {
        return Err(ApiError::bad_request(
            "invalid_project_db",
            "import_jobs table is required",
        ));
    }

    if !sqlite_table_exists(&connection, SEGMENTS_TABLE)? {
        return Err(ApiError::bad_request(
            "invalid_project_db",
            "segments table is required",
        ));
    }

    if !sqlite_table_exists(&connection, CHARACTERS_TABLE)? {
        return Err(ApiError::bad_request(
            "invalid_project_db",
            "characters table is required",
        ));
    }

    if !sqlite_table_exists(&connection, GLOSSARY_TERMS_TABLE)? {
        return Err(ApiError::bad_request(
            "invalid_project_db",
            "glossary_terms table is required",
        ));
    }

    if !sqlite_table_exists(&connection, CHARACTER_RELATIONS_TABLE)? {
        return Err(ApiError::bad_request(
            "invalid_project_db",
            "character_relations table is required",
        ));
    }

    if !sqlite_table_exists(&connection, WORK_CONTEXTS_TABLE)? {
        return Err(ApiError::bad_request(
            "invalid_project_db",
            "work_contexts table is required",
        ));
    }

    validate_required_columns(&connection, DB_INFO_TABLE, &["key", "value"])?;
    validate_required_columns(
        &connection,
        IMPORT_JOBS_TABLE,
        &[
            "id",
            "project_id",
            "source_file_name",
            "source_file_path",
            "format",
            "status",
            "total_segments",
            "created_at",
            "updated_at",
            "error_message",
        ],
    )?;
    validate_required_columns(
        &connection,
        SEGMENTS_TABLE,
        &[
            "id",
            "project_id",
            "import_job_id",
            "stable_key",
            "import_order",
            "display_order",
            "source_text",
            "corrected_source_text",
            "source_correction_status",
            "source_corrected_at",
            "translated_text",
            "source_language",
            "target_language",
            "segment_type",
            "speaker_id",
            "listener_id",
            "mapping_status",
            "translation_status",
            "source_ref_json",
            "created_at",
            "updated_at",
        ],
    )?;
    validate_required_columns(
        &connection,
        CHARACTERS_TABLE,
        &[
            "id",
            "project_id",
            "display_name",
            "target_name",
            "aliases_json",
            "role",
            "profile",
            "speech_style",
            "first_person",
            "second_person",
            "status",
            "created_at",
            "updated_at",
        ],
    )?;
    validate_required_columns(
        &connection,
        GLOSSARY_TERMS_TABLE,
        &[
            "id",
            "project_id",
            "source_term",
            "target_term",
            "category",
            "note",
            "status",
            "created_at",
            "updated_at",
        ],
    )?;
    validate_required_columns(
        &connection,
        CHARACTER_RELATIONS_TABLE,
        &[
            "id",
            "project_id",
            "speaker_character_id",
            "listener_character_id",
            "relation_label",
            "addressing",
            "tone_note",
            "translation_note",
            "status",
            "created_at",
            "updated_at",
        ],
    )?;
    validate_required_columns(
        &connection,
        WORK_CONTEXTS_TABLE,
        &[
            "id",
            "project_id",
            "scope_type",
            "name",
            "summary",
            "tone_note",
            "narration_note",
            "translation_note",
            "status",
            "start_segment_id",
            "end_segment_id",
            "created_at",
            "updated_at",
        ],
    )?;

    Ok(())
}

fn sqlite_table_exists(connection: &Connection, table_name: &str) -> Result<bool, ApiError> {
    let table: Option<String> = connection
        .query_row(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?1;",
            params![table_name],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to inspect project.db"))?;

    Ok(table.is_some())
}

fn validate_required_columns(
    connection: &Connection,
    table_name: &str,
    required_columns: &[&str],
) -> Result<(), ApiError> {
    let existing_columns = sqlite_column_names(connection, table_name)?;

    for column_name in required_columns {
        if !existing_columns.contains(*column_name) {
            return Err(ApiError::bad_request(
                "invalid_project_db",
                &format!("{table_name}.{column_name} column is required"),
            ));
        }
    }

    Ok(())
}

fn sqlite_column_names(
    connection: &Connection,
    table_name: &str,
) -> Result<HashSet<String>, ApiError> {
    let mut statement = connection
        .prepare(&format!("PRAGMA table_info({table_name})"))
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to inspect project.db"))?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to inspect project.db"))?;
    let mut columns = HashSet::new();

    for row in rows {
        columns.insert(row.map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to inspect project.db")
        })?);
    }

    Ok(columns)
}

fn db_info_value(connection: &Connection, key: &str) -> Result<Option<String>, ApiError> {
    connection
        .query_row(
            "SELECT value FROM __milfiyu_db_info WHERE key = ?1;",
            params![key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read project.db info"))
}

pub(crate) fn remove_project_db_files(db_path: &PathBuf) {
    let Some(file_name) = db_path.file_name().and_then(|name| name.to_str()) else {
        let _ = fs::remove_file(db_path);
        return;
    };

    let candidates = [
        db_path.clone(),
        db_path.with_file_name(format!("{file_name}-journal")),
        db_path.with_file_name(format!("{file_name}-wal")),
        db_path.with_file_name(format!("{file_name}-shm")),
    ];

    for path in candidates {
        let _ = fs::remove_file(path);
    }
}
