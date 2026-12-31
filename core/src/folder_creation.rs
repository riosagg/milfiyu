use crate::storage::ProjectDirectory;
use crate::{
    json_response, project_response_body, projects, required_field, validated_project_path,
    ApiError,
};
use serde::Deserialize;
use std::{
    fs, io,
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Payload {
    display_name: String,
    project_path: String,
    source_language: String,
    target_language: String,
    mode: Mode,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Mode {
    NewFolder,
    ExistingEmpty,
}

fn inaccessible() -> ApiError {
    ApiError::bad_request(
        "folder_unavailable",
        "choose an accessible project location",
    )
}
fn occupied() -> ApiError {
    ApiError::conflict("folder_exists", "folder already exists")
}

// Remove only empty directories we successfully created, in reverse order.
#[derive(Default)]
pub(crate) struct CreatedDirs(Vec<(PathBuf, ProjectDirectory)>);
impl CreatedDirs {
    pub(crate) fn create(&mut self, path: &Path) -> Result<(), ApiError> {
        fs::create_dir(path).map_err(|e| {
            if e.kind() == io::ErrorKind::AlreadyExists {
                occupied()
            } else {
                inaccessible()
            }
        })?;
        let guard = ProjectDirectory::open(path, false).map_err(|_| inaccessible())?;
        self.0.push((path.to_owned(), guard));
        Ok(())
    }
    pub(crate) fn keep(&mut self) {
        self.0.clear()
    }
}
impl Drop for CreatedDirs {
    fn drop(&mut self) {
        while let Some((path, guard)) = self.0.pop() {
            if guard.check_identity().is_ok() {
                drop(guard);
                let _ = fs::remove_dir(path);
            }
        }
    }
}

pub(crate) fn check_location(path: &Path) -> Result<(), ApiError> {
    for dir in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        if dir.parent().is_none() {
            continue;
        }
        match fs::symlink_metadata(dir) {
            Ok(meta) if meta.is_dir() && !meta.is_symlink() => {}
            #[cfg(target_os = "macos")]
            Ok(_) if matches!(dir.to_str(), Some("/tmp" | "/var" | "/etc")) => continue,
            Err(e) if e.kind() == io::ErrorKind::NotFound => break,
            _ => return Err(inaccessible()),
        }
        let _guard = ProjectDirectory::open(dir, false).map_err(|_| inaccessible())?;
        if dir != path {
            for marker in ["project.db", "project.meta.json"] {
                match fs::symlink_metadata(dir.join(marker)) {
                    Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                    _ => return Err(inaccessible()),
                }
            }
        }
    }
    Ok(())
}

fn create(body: &[u8]) -> Result<projects::ProjectRecord, ApiError> {
    let payload: Payload = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "invalid folder creation request"))?;
    let request = projects::CreateProjectRequest {
        display_name: required_field(Some(payload.display_name), "displayName")?,
        project_path: required_field(Some(payload.project_path), "projectPath")?,
        source_language: required_field(Some(payload.source_language), "sourceLanguage")?,
        target_language: required_field(Some(payload.target_language), "targetLanguage")?,
    };
    let path = validated_project_path(&request.project_path)?;
    let parent = path.parent().ok_or_else(inaccessible)?;
    check_location(&path)?;
    let mut folders = CreatedDirs::default();
    if matches!(payload.mode, Mode::NewFolder) {
        // Only the proposed first-run location may need intermediate folders.
        if parent.ends_with(Path::new("MILFIYU").join("Projects")) {
            for dir in [parent.parent().ok_or_else(inaccessible)?, parent] {
                if !dir.try_exists().map_err(|_| inaccessible())? {
                    folders.create(dir)?;
                }
            }
        }
    }
    let _parent = ProjectDirectory::open(parent, false).map_err(|_| inaccessible())?;
    if matches!(payload.mode, Mode::NewFolder) {
        folders.create(&path)?;
    }
    let _target = ProjectDirectory::open(&path, false).map_err(|_| inaccessible())?;
    if fs::read_dir(&path)
        .map_err(|_| inaccessible())?
        .next()
        .is_some()
    {
        return Err(ApiError::conflict(
            "folder_not_empty",
            "select an empty folder",
        ));
    }
    let project = projects::initialize_project(request, path, true)?;
    folders.keep();
    Ok(project)
}

pub(crate) fn handle(body: &[u8]) -> String {
    match create(body) {
        Ok(p) => json_response(201, &project_response_body(&p)),
        Err(e) => json_response(e.status_code, &e.body()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn strict_creation_never_reuses_or_nests_projects() {
        let root = std::env::temp_dir().join(format!(
            "mfy-new-{}-{}",
            std::process::id(),
            crate::current_millis()
        ));
        fs::create_dir(&root).unwrap();
        let run = |path: &Path, mode: &str| {
            create(json!({"displayName":"海","projectPath":path,"sourceLanguage":"ja","targetLanguage":"en","mode":mode}).to_string().as_bytes())
        };
        let a = root.join("MILFIYU/Projects/海");
        assert_eq!(run(&a, "newFolder").unwrap().source_language, "ja");
        assert_eq!(run(&a, "newFolder").unwrap_err().status_code, 409);
        assert!(run(&a.join("backups/other"), "newFolder").is_err());
        let b = root.join("empty");
        fs::create_dir(&b).unwrap();
        assert_eq!(run(&b, "newFolder").unwrap_err().code, "folder_exists");
        fs::write(b.join(".hidden"), "keep").unwrap();
        assert_eq!(
            run(&b, "existingEmpty").unwrap_err().code,
            "folder_not_empty"
        );
        assert_eq!(fs::read_dir(&b).unwrap().count(), 1);
        fs::remove_file(b.join(".hidden")).unwrap();
        assert!(run(&b, "unknown").is_err());
        run(&b, "existingEmpty").unwrap();
        assert!(run(&root.join("missing"), "existingEmpty").is_err());
        assert!(run(&root.join("../escape"), "newFolder").is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
