//! Restore a validated generation into a new sibling of a private staging directory.
use super::*;
use crate::projects::REQUIRED_PROJECT_DIRS;
use std::io::{self, Read};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FolderRequest {
    backup_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RestoreRequest {
    project_path: Option<String>,
    backup_path: Option<String>,
    backup_id: String,
    verification_tag: String,
    destination_path: String,
}

fn destination_error() -> ApiError {
    ApiError::bad_request(
        "invalid_destination",
        "choose a new folder outside any project",
    )
}

pub(super) fn tag(m: &Manifest) -> Result<String> {
    let data = serde_json::to_vec(m).map_err(|_| invalid())?;
    Ok(ring::digest::digest(&ring::digest::SHA256, &data)
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

pub(super) fn verified(m: &Manifest) -> Result<Value> {
    Ok(json!({"backup": m.summary("verified"), "verificationTag": tag(m)?}))
}

// Unlike a destination, a source may be inside a (possibly damaged) project.
// Reject intermediate aliases too. ProjectDirectory guards Windows reparse points.
fn source_guard(path: &Path) -> Result<ProjectDirectory> {
    #[cfg(unix)]
    for dir in path.ancestors().skip(1) {
        #[cfg(target_os = "macos")]
        if matches!(dir.to_str(), Some("/tmp" | "/var" | "/etc")) {
            continue;
        }
        if !fs::symlink_metadata(dir).map_err(|_| invalid())?.is_dir() {
            return Err(invalid());
        }
    }
    ProjectDirectory::open(path, false).map_err(|_| invalid())
}

struct Source {
    path: PathBuf,
    guard: ProjectDirectory,
    manifest: Manifest,
}

fn external(raw: &str) -> Result<Source> {
    let path = validated_project_path(raw)?;
    let id = path
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| valid_id(s))
        .ok_or_else(invalid)?;
    let guard = source_guard(&path)?;
    let manifest = Repository::inspect_generation(&path, id, true, None)?;
    Ok(Source {
        path,
        guard,
        manifest,
    })
}

pub(crate) fn inspect_folder(body: &[u8]) -> String {
    handle(body, |r: FolderRequest| {
        verified(&external(&r.backup_path)?.manifest)
    })
}

fn source(r: &RestoreRequest) -> Result<Source> {
    check_id(&r.backup_id)?;
    let selected = match (&r.project_path, &r.backup_path) {
        (None, Some(folder)) => external(folder)?,
        (Some(project), None) => {
            let project = validated_project_path(project)?;
            let path = project.join("backups").join(&r.backup_id);
            let guard = source_guard(&path)?;
            let manifest = Repository::open(&project)?.inspect(&path, &r.backup_id, true)?;
            Source {
                path,
                guard,
                manifest,
            }
        }
        _ => {
            return Err(ApiError::bad_request(
                "validation_error",
                "choose one backup source",
            ))
        }
    };
    if selected.manifest.backup_id != r.backup_id || tag(&selected.manifest)? != r.verification_tag
    {
        return Err(ApiError::conflict(
            "backup_changed",
            "verify the backup again",
        ));
    }
    Ok(selected)
}

fn check_destination(dest: &Path) -> Result<ProjectDirectory> {
    let parent = dest.parent().ok_or_else(destination_error)?;
    let name = dest
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(destination_error)?;
    if name.trim() != name
        || name.ends_with('.')
        || name.starts_with(".pending-")
        || name
            .chars()
            .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
    {
        return Err(destination_error());
    }
    crate::folder_creation::check_location(dest).map_err(|_| destination_error())?;
    let guard = ProjectDirectory::open(parent, false).map_err(|_| destination_error())?;
    // Also recognize a damaged original whose DB and metadata are both gone.
    for dir in parent.ancestors() {
        if REQUIRED_PROJECT_DIRS
            .iter()
            .all(|name| dir.join(name).is_dir())
        {
            return Err(destination_error());
        }
    }
    match fs::symlink_metadata(dest) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(guard),
        Ok(_) => Err(ApiError::conflict(
            "folder_exists",
            "destination already exists",
        )),
        Err(_) => Err(destination_error()),
    }
}

pub(super) fn copy_checked(from: &Path, to: &Path, expected: &Fingerprint) -> Result<()> {
    let input = storage::open_regular_file(from, false).map_err(|_| invalid())?;
    let mut output = create_file(to)?;
    let len = io::copy(&mut input.take(expected.bytes), &mut output).map_err(io_error)?;
    output.sync_all().map_err(io_error)?;
    drop(output);
    if len != expected.bytes || fingerprint(to)? != *expected {
        return Err(invalid());
    }
    Ok(())
}

pub(super) fn restore(
    r: RestoreRequest,
    copy: impl Fn(&Path, &Path, &Fingerprint) -> Result<()>,
) -> Result<Value> {
    let src = source(&r)?;
    let dest = validated_project_path(&r.destination_path)?;
    let parent = dest.parent().ok_or_else(destination_error)?;
    let parent_guard = check_destination(&dest)?;
    let mut stage = Pending::new(parent, &format!("restore-{}", new_id()?))?;
    let m = &src.manifest;
    for (file, expected) in [(DATABASE, &m.database), (METADATA, &m.metadata)] {
        src.guard.check_identity().map_err(|_| invalid())?;
        copy(&src.path.join(file), &stage.path.join(file), expected)?;
    }
    for sub in REQUIRED_PROJECT_DIRS {
        stage.create_subdir(sub)?;
    }
    let opened = open_project(OpenProjectRequest {
        project_path: stage.path.to_str().ok_or_else(destination_error)?.into(),
    })?;
    if opened.project_id != m.project_id
        || check_database(&stage.path, &m.project_id)? != (m.segment_count, m.translated_count)
    {
        return Err(invalid());
    }
    parent_guard
        .check_identity()
        .map_err(|_| destination_error())?;
    if fs::read_dir(&stage.path).map_err(io_error)?.count() != REQUIRED_PROJECT_DIRS.len() + 2 {
        return Err(invalid());
    }
    let _checked = check_destination(&dest)?;
    stage.publish(&dest)?;
    Ok(json!({"restored": true, "backupId": m.backup_id}))
}

pub(crate) fn handle_restore(body: &[u8]) -> String {
    handle(body, |r| restore(r, copy_checked))
}
