use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, Read, Write};
use std::path::PathBuf;

use crate::storage::{
    create_project_db, remove_project_db_files, validate_project_db, PROJECT_SCHEMA_VERSION,
};
use crate::{current_millis, current_timestamp, required_field, validated_project_path, ApiError};

pub(crate) const REQUIRED_PROJECT_DIRS: [&str; 5] =
    ["imports", "exports", "backups", "assets", "logs"];

pub(crate) const MAX_PROJECT_META_BYTES: usize = 1024 * 1024;

fn project_meta_too_large() -> ApiError {
    ApiError::bad_request(
        "project_meta_too_large",
        "project.meta.json exceeds the 1 MiB limit",
    )
}

pub(crate) fn read_project_meta(path: &std::path::Path) -> Result<Vec<u8>, ApiError> {
    let read_error =
        |_| ApiError::bad_request("invalid_project", "failed to read project.meta.json");
    let file = crate::storage::open_project_meta(path, false).map_err(read_error)?;
    let len = file.metadata().map_err(read_error)?.len();
    if len > MAX_PROJECT_META_BYTES as u64 {
        return Err(project_meta_too_large());
    }
    // The file can grow after the metadata check. Never parse a truncated prefix.
    let mut bytes = Vec::with_capacity(len as usize + 1);
    file.take(MAX_PROJECT_META_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(read_error)?;
    if bytes.len() > MAX_PROJECT_META_BYTES {
        return Err(project_meta_too_large());
    }
    Ok(bytes)
}

// Pretty-printing can expand compact project JSON, so bound the output as it
// is produced. Reserve one byte for the trailing newline.
#[derive(Default)]
struct ProjectMetaBuffer(Vec<u8>);

impl Write for ProjectMetaBuffer {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if buf.len() >= MAX_PROJECT_META_BYTES - self.0.len() {
            return Err(io::ErrorKind::FileTooLarge.into());
        }
        self.0.extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

pub(crate) fn serialize_project_meta(meta: &impl Serialize) -> Result<Vec<u8>, ApiError> {
    let mut body = ProjectMetaBuffer::default();
    serde_json::to_writer_pretty(&mut body, meta).map_err(|error| {
        if error.io_error_kind() == Some(io::ErrorKind::FileTooLarge) {
            project_meta_too_large()
        } else {
            ApiError::internal("failed to serialize project.meta.json")
        }
    })?;
    body.0.push(b'\n');
    Ok(body.0)
}

pub(crate) fn write_project_meta(path: &std::path::Path, body: &[u8]) -> Result<(), ApiError> {
    if body.len() > MAX_PROJECT_META_BYTES {
        return Err(project_meta_too_large());
    }
    crate::storage::replace_project_meta(path, body, |file| file.write_all(body))
        .map_err(|_| ApiError::internal("failed to write project.meta.json"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CreateProjectRequest {
    pub(crate) display_name: String,
    pub(crate) project_path: String,
    pub(crate) source_language: String,
    pub(crate) target_language: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct OpenProjectRequest {
    pub(crate) project_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProjectRecord {
    pub(crate) project_id: String,
    pub(crate) display_name: String,
    pub(crate) project_path: String,
    pub(crate) source_language: String,
    pub(crate) target_language: String,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectMeta<'a> {
    schema_version: &'static str,
    project_id: &'a str,
    display_name: &'a str,
    source_language: &'a str,
    target_language: &'a str,
    created_at: &'a str,
    updated_at: &'a str,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectMetaFile {
    project_id: Option<String>,
    display_name: Option<String>,
    source_language: Option<String>,
    target_language: Option<String>,
    created_at: Option<String>,
    updated_at: Option<String>,
}

pub(crate) fn create_project(request: CreateProjectRequest) -> Result<ProjectRecord, ApiError> {
    let project_path = validated_project_path(&request.project_path)?;
    initialize_project(request, project_path, false)
}

pub(crate) fn initialize_project(
    request: CreateProjectRequest,
    project_path: PathBuf,
    exclusive: bool,
) -> Result<ProjectRecord, ApiError> {

    let now = current_timestamp();
    let project = ProjectRecord {
        project_id: format!("proj_{}", current_millis()),
        display_name: request.display_name,
        project_path: request.project_path,
        source_language: request.source_language,
        target_language: request.target_language,
        created_at: now.clone(),
        updated_at: now,
    };
    let meta_body = project_meta_body(&project)?;
    let meta_path = project_path.join("project.meta.json");

    let _directory = (if exclusive {
        crate::storage::ProjectDirectory::open(&project_path, false)
    } else {
        crate::storage::ProjectDirectory::create(&project_path)
    }).map_err(|error| {
        match error.kind() {
            std::io::ErrorKind::InvalidData | std::io::ErrorKind::NotADirectory => {
                ApiError::bad_request("invalid_project", "invalid project folder")
            }
            _ => ApiError::internal("failed to create project folder"),
        }
    })?;

    if fs::symlink_metadata(&meta_path).is_ok() {
        return Err(ApiError::conflict(
            "project_exists",
            "project.meta.json already exists",
        ));
    }

    let db_path = project_path.join("project.db");
    if crate::storage::DB_FILES
        .iter()
        .any(|name| fs::symlink_metadata(project_path.join(name)).is_ok())
    {
        return Err(ApiError::conflict(
            "project_exists",
            "project.db already exists",
        ));
    }

    let mut created = crate::folder_creation::CreatedDirs::default();
    for subdir in REQUIRED_PROJECT_DIRS {
        if exclusive {
            created.create(&project_path.join(subdir))?;
        } else {
            fs::create_dir_all(project_path.join(subdir))
                .map_err(|_| ApiError::internal("failed to create project subfolders"))?;
        }
    }

    fs::File::create_new(&db_path).map_err(|err| match err.kind() {
        std::io::ErrorKind::AlreadyExists => {
            ApiError::conflict("project_exists", "project.db already exists")
        }
        _ => ApiError::internal("failed to create project.db"),
    })?;
    if let Err(error) = create_project_db(&db_path, &project.created_at, &project.updated_at) {
        remove_project_db_files(&db_path);
        return Err(error);
    }

    if fs::File::create_new(&meta_path)
        .and_then(|mut file| file.write_all(&meta_body))
        .is_err()
    {
        remove_project_db_files(&db_path);
        return Err(ApiError::internal("failed to write project.meta.json"));
    }

    created.keep();
    Ok(project)
}

pub(crate) fn open_project(request: OpenProjectRequest) -> Result<ProjectRecord, ApiError> {
    let project_path = validated_project_path(&request.project_path)?;
    let meta_path = project_path.join("project.meta.json");

    if !meta_path.exists() {
        return Err(ApiError::not_found(
            "project_not_found",
            "project.meta.json does not exist",
        ));
    }

    validate_project_structure(&project_path)?;

    let meta_bytes = read_project_meta(&meta_path)?;
    read_project_record(request.project_path, &meta_bytes)
}

// Backup generations contain only the two data files and a manifest.
pub(crate) fn read_project_record(
    path: String,
    meta_bytes: &[u8],
) -> Result<ProjectRecord, ApiError> {
    let meta: ProjectMetaFile = serde_json::from_slice(meta_bytes).map_err(|_| {
        ApiError::bad_request(
            "invalid_project_meta",
            "project.meta.json must be valid JSON",
        )
    })?;

    validate_project_db(&PathBuf::from(&path).join("project.db"))?;

    Ok(ProjectRecord {
        project_id: required_meta_field(meta.project_id, "projectId")?,
        display_name: required_meta_field(meta.display_name, "displayName")?,
        project_path: path,
        source_language: required_meta_field(meta.source_language, "sourceLanguage")?,
        target_language: required_meta_field(meta.target_language, "targetLanguage")?,
        created_at: required_meta_field(meta.created_at, "createdAt")?,
        updated_at: required_meta_field(meta.updated_at, "updatedAt")?,
    })
}

fn validate_project_structure(project_path: &PathBuf) -> Result<(), ApiError> {
    for subdir in REQUIRED_PROJECT_DIRS {
        let path = project_path.join(subdir);

        if !path.is_dir() {
            return Err(ApiError::bad_request(
                "invalid_project_structure",
                &format!("{subdir}/ is required"),
            ));
        }
    }

    Ok(())
}

fn required_meta_field(value: Option<String>, name: &'static str) -> Result<String, ApiError> {
    required_field(value, name).map_err(|_| {
        ApiError::bad_request(
            "invalid_project_meta",
            &format!("project.meta.json is missing {name}"),
        )
    })
}

fn project_meta_body(project: &ProjectRecord) -> Result<Vec<u8>, ApiError> {
    serialize_project_meta(&ProjectMeta {
        schema_version: PROJECT_SCHEMA_VERSION,
        project_id: &project.project_id,
        display_name: &project.display_name,
        source_language: &project.source_language,
        target_language: &project.target_language,
        created_at: &project.created_at,
        updated_at: &project.updated_at,
    })
}
