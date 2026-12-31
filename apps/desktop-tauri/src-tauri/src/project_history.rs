use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;

static LOCK: Mutex<()> = Mutex::new(());
const FAILED: &str = "history_unavailable";
const INVALID: &str = "invalid_history";
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct LanguagePair {
    source: String,
    target: String,
}

impl LanguagePair {
    fn valid(&self) -> bool {
        [&self.source, &self.target].iter().all(|code| {
            !code.trim().is_empty() && code.len() <= 128 && !code.chars().any(char::is_control)
        })
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Entry {
    project_path: String,
    updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    languages: Option<LanguagePair>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct History {
    version: u8,
    recent: Vec<Entry>,
    last_create_parent: Option<PathBuf>,
}
impl Default for History {
    fn default() -> Self {
        Self {
            version: 1,
            recent: vec![],
            last_create_parent: None,
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Action {
    Read,
    Opened {
        path: String,
        created: bool,
        languages: Option<LanguagePair>,
    },
    Remove {
        path: String,
    },
    Clear,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Response {
    history: History,
    default_parent: Option<PathBuf>,
}

fn valid(p: &Path) -> bool {
    p.is_absolute()
        && !p
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
}
fn read_file(path: &Path) -> Result<Option<Vec<u8>>> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Ok(meta) if meta.is_file() && meta.len() <= 1024 * 1024 => {
            fs::read(path).map(Some).map_err(|_| FAILED)
        }
        _ => Err(INVALID),
    }
}

fn persist(path: &Path, h: &History) -> Result<()> {
    let body = serde_json::to_vec_pretty(h).map_err(|_| FAILED)?;
    if body.len() > 1024 * 1024 {
        return Err(FAILED);
    }
    let dir = path.parent().ok_or(FAILED)?;
    fs::create_dir_all(dir).map_err(|_| FAILED)?;
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut opts = fs::OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&tmp).map_err(|_| FAILED)?;
    let written = file.write_all(&body).and_then(|_| file.sync_all());
    drop(file);
    if written.and_then(|_| fs::rename(&tmp, path)).is_err() {
        let _ = fs::remove_file(tmp);
        return Err(FAILED);
    }
    Ok(())
}

fn update(dir: &Path, action: Action) -> Result<History> {
    let _lock = LOCK.lock().map_err(|_| FAILED)?;
    let path = dir.join("recent-projects.json");
    let legacy = dir.join("last-project.json");
    let mut save = true;
    let mut h = if matches!(action, Action::Clear) {
        History::default()
    } else if let Some(bytes) = read_file(&path)? {
        let mut h: History = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
        if h.version != 1
            || h.recent.len() > 10
            || h.recent
                .iter()
                .any(|e| !valid(Path::new(&e.project_path)) || e.updated_at.parse::<u64>().is_err())
            || h.last_create_parent.as_ref().is_some_and(|p| !valid(p))
        {
            return Err(INVALID);
        }
        for entry in &mut h.recent {
            entry.languages = entry.languages.take().filter(LanguagePair::valid);
        }
        save = !matches!(action, Action::Read);
        h
    } else {
        let mut h = History::default();
        if let Some(bytes) = read_file(&legacy)? {
            let old: super::LastProjectStateFile =
                serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
            if !valid(Path::new(&old.last_project_path)) || old.updated_at.parse::<u64>().is_err() {
                return Err(INVALID);
            }
            h.recent.push(Entry {
                project_path: old.last_project_path,
                updated_at: old.updated_at,
                languages: None,
            });
        } else {
            save = !matches!(action, Action::Read)
        }
        h
    };
    match action {
        Action::Read | Action::Clear => {}
        Action::Remove { path } => h
            .recent
            .retain(|e| Path::new(&e.project_path) != Path::new(&path)),
        Action::Opened {
            path,
            created,
            languages,
        } => {
            let p = Path::new(&path);
            if !valid(p) {
                return Err(INVALID);
            }
            if created {
                h.last_create_parent = p.parent().map(Path::to_owned);
            }
            h.recent.retain(|e| Path::new(&e.project_path) != p);
            h.recent.insert(
                0,
                Entry {
                    project_path: path,
                    updated_at: super::current_unix_timestamp().to_string(),
                    languages: languages.filter(LanguagePair::valid),
                },
            );
            h.recent.truncate(10);
        }
    }
    if save {
        persist(&path, &h)?;
        match fs::remove_file(legacy) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(_) => return Err(FAILED),
        }
    }
    Ok(h)
}

#[tauri::command]
pub(super) fn project_history(app: tauri::AppHandle, request: Action) -> Result<Response> {
    let dir = app.path().app_config_dir().map_err(|_| FAILED)?;
    let history = update(&dir, request)?;
    let default_parent = app
        .path()
        .document_dir()
        .ok()
        .map(|p| p.join("MILFIYU").join("Projects"));
    Ok(Response {
        history,
        default_parent,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn languages_follow_the_reopened_path_and_survive_restart() {
        let dir = std::env::temp_dir().join(format!("mfy-language-history-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        fs::write(
            dir.join("recent-projects.json"),
            serde_json::json!({
                "version":1, "recent":[{"projectPath":dir.join("a"),"updatedAt":"1"}],
                "lastCreateParent":null
            })
            .to_string(),
        )
        .unwrap();
        assert!(update(&dir, Action::Read).unwrap().recent[0]
            .languages
            .is_none());
        for (name, source, target) in [("a", "en", "ja"), ("b", "ja", "ko"), ("a", "en-GB", "fr")] {
            let request = serde_json::from_value(serde_json::json!({
                "action":"opened","path":dir.join(name),"created":false,
                "languages":{"source":source,"target":target}
            }))
            .unwrap();
            update(&dir, request).unwrap();
        }
        let h = update(&dir, Action::Read).unwrap();
        assert_eq!(h.recent.len(), 2);
        let a = h.recent[0].languages.as_ref().unwrap();
        let b = h.recent[1].languages.as_ref().unwrap();
        assert_eq!((a.source.as_str(), a.target.as_str()), ("en-GB", "fr"));
        assert_eq!((b.source.as_str(), b.target.as_str()), ("ja", "ko"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn migrate_limit_remove_reset_and_recover() {
        let dir = std::env::temp_dir().join(format!("mfy-history-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let legacy = dir.join("last-project.json");
        fs::write(
            &legacy,
            serde_json::json!({"lastProjectPath":dir.join("old"),"updatedAt":"1"}).to_string(),
        )
        .unwrap();
        assert_eq!(update(&dir, Action::Read).unwrap().recent.len(), 1);
        assert!(!legacy.exists());
        let record = |p: PathBuf, created| {
            update(
                &dir,
                Action::Opened {
                    path: p.display().to_string(),
                    created,
                    languages: None,
                },
            )
            .unwrap()
        };
        for i in 0..12 {
            record(dir.join(i.to_string()), i == 0);
        }
        let last = dir.join("9");
        let h = record(last.join(""), false);
        assert_eq!(h.recent.len(), 10);
        assert_eq!(Path::new(&h.recent[0].project_path), last);
        assert_eq!(h.last_create_parent.as_deref(), Some(dir.as_path()));
        assert_eq!(
            update(
                &dir,
                Action::Remove {
                    path: last.display().to_string()
                }
            )
            .unwrap()
            .recent
            .len(),
            9
        );
        fs::write(dir.join("recent-projects.json"), "bad").unwrap();
        assert!(update(&dir, Action::Read).is_err());
        update(&dir, Action::Clear).unwrap();
        let reset = update(&dir, Action::Read).unwrap();
        assert!(reset.recent.is_empty() && reset.last_create_parent.is_none());
        fs::remove_dir_all(dir).unwrap();
    }
}
