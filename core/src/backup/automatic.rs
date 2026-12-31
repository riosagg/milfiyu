//! Opt-in state belongs to this user and location, never to an imported backup.
use super::*;
use crate::ServerState;
use ring::digest::{Context, SHA256};
use std::io;
#[cfg(not(unix))]
use std::io::Read;
use std::sync::atomic::Ordering;
use std::time::UNIX_EPOCH;

#[cfg(test)]
mod tests;

const INTERVAL_MS: u64 = 30 * 60 * 1000;
const KEEP: usize = 5;
const LIMIT: u64 = 64 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Owned {
    id: String,
    tag: String,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Settings {
    enabled: bool,
    baseline: String,
    last_success: Option<u64>,
    // Newest first, in publication order even if the system clock changes.
    owned: Vec<Owned>,
}

impl Settings {
    fn response(&self, outcome: &str) -> Value {
        json!({"enabled": self.enabled, "lastSuccessMs": self.last_success, "outcome": outcome})
    }
}

fn unavailable() -> ApiError {
    ApiError::internal_with_code(
        "automatic_state_error",
        "automatic backup settings unavailable",
    )
}

fn hex(hash: Context) -> String {
    hash.finish()
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

// Probe the DB, WAL and bounded metadata without rescanning the manuscript.
// On Unix, closing a second descriptor can release SQLite's POSIX file locks.
// Stat its files there instead of opening the locked database independently.
pub(super) fn revision(project: &Path) -> Result<String> {
    let mut hash = Context::new(&SHA256);
    for name in [DATABASE, "project.db-wal"] {
        let path = project.join(name);
        if name != DATABASE
            && matches!(fs::symlink_metadata(&path), Err(e) if e.kind() == io::ErrorKind::NotFound)
        {
            continue;
        }
        #[cfg(unix)]
        let info = {
            use std::os::unix::fs::MetadataExt;
            let info = fs::symlink_metadata(&path).map_err(io_error)?;
            if !info.is_file() || info.nlink() != 1 {
                return Err(invalid());
            }
            hash.update(&info.ino().to_le_bytes());
            hash.update(&info.ctime().to_le_bytes());
            hash.update(&info.ctime_nsec().to_le_bytes());
            info
        };
        #[cfg(not(unix))]
        let info = {
            let file = storage::open_regular_file(&path, false).map_err(io_error)?;
            let info = file.metadata().map_err(io_error)?;
            let mut header = Vec::new();
            file.take(100).read_to_end(&mut header).map_err(io_error)?;
            hash.update(&header);
            info
        };
        hash.update(&info.len().to_le_bytes());
        let modified = info
            .modified()
            .map_err(io_error)?
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        hash.update(&modified.as_nanos().to_le_bytes());
    }
    hash.update(&read_project_meta(&project.join(METADATA))?);
    Ok(hex(hash))
}

fn settings_root() -> Result<PathBuf> {
    #[cfg(windows)]
    let home = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .map(|p| p.join("MILFIYU"));
    #[cfg(not(windows))]
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .map(|p| p.join(".milfiyu"));
    Ok(home
        .filter(|p| p.is_absolute())
        .ok_or_else(unavailable)?
        .join("automatic-backups"))
}

struct Store {
    path: PathBuf,
    root: PathBuf,
    repo: Repository,
    key: String,
}

impl Store {
    fn open(path: PathBuf, root: PathBuf) -> Result<Self> {
        let repo = Repository::open(&path)?;
        let mut hash = Context::new(&SHA256);
        hash.update(
            path.canonicalize()
                .map_err(io_error)?
                .as_os_str()
                .as_encoded_bytes(),
        );
        hash.update(&[0]);
        hash.update(repo.project_id.as_bytes());
        Ok(Self {
            path,
            root,
            repo,
            key: hex(hash),
        })
    }

    fn file(&self) -> PathBuf {
        self.root.join(format!("{}.json", self.key))
    }

    fn read(&self) -> Result<Settings> {
        match fs::symlink_metadata(self.file()) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Settings::default()),
            Err(_) => return Err(unavailable()),
            Ok(_) => {}
        }
        let _dir = ProjectDirectory::open(&self.root, false).map_err(|_| unavailable())?;
        let body = read_small(&self.file(), LIMIT).map_err(|_| unavailable())?;
        let state: Settings = serde_json::from_slice(&body).map_err(|_| unavailable())?;
        let mut ids = BTreeSet::new();
        if state
            .owned
            .iter()
            .any(|g| !valid_id(&g.id) || !ids.insert(&g.id))
        {
            return Err(unavailable());
        }
        Ok(state)
    }

    fn lock(&self) -> Result<(ProjectDirectory, fs::File)> {
        let dir = ProjectDirectory::create(&self.root).map_err(|_| unavailable())?;
        let path = self.file().with_extension("lock");
        let file = match fs::File::create_new(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                storage::open_regular_file(&path, true).map_err(|_| unavailable())?
            }
            Err(_) => return Err(unavailable()),
        };
        file.try_lock()
            .map_err(|_| ApiError::conflict("project_busy", "automatic backup busy"))?;
        Ok((dir, file))
    }

    fn save(&self, state: &Settings) -> Result<()> {
        let bytes = serde_json::to_vec(state).map_err(|_| unavailable())?;
        if bytes.len() as u64 > LIMIT {
            return Err(unavailable());
        }
        let tmp = self.root.join(format!(".{}.tmp", new_id()?));
        write_new(&tmp, &bytes)?;
        if fs::rename(&tmp, self.file()).is_err() {
            let _ = fs::remove_file(tmp);
            return Err(unavailable());
        }
        Ok(())
    }

    fn configure(&self, enabled: bool) -> Result<Value> {
        let _lock = self.lock()?;
        let mut state = self.read()?;
        if state.enabled != enabled {
            if enabled {
                let _writer = storage::reserve_project_write(&self.path)?;
                state.baseline = revision(&self.path)?;
            }
            state.enabled = enabled;
            self.save(&state)?;
        }
        Ok(state.response("idle"))
    }

    fn tick(
        &self,
        server: &ServerState,
        now: u64,
        write: impl FnOnce(&Path, &[u8]) -> Result<()>,
    ) -> Result<Value> {
        if !self.file().try_exists().map_err(|_| unavailable())? {
            return Ok(Settings::default().response("idle"));
        }
        let _lock = self.lock()?;
        let mut state = self.read()?;
        if !state.enabled
            || state
                .last_success
                .is_some_and(|t| now.saturating_sub(t) < INTERVAL_MS)
        {
            return Ok(state.response("idle"));
        }
        if server.shutdown_requested.load(Ordering::Acquire)
            || server.provider_call_active.load(Ordering::Acquire)
        {
            return Ok(state.response("deferred"));
        }
        let current = revision(&self.path)?;
        if current == state.baseline {
            return Ok(state.response("idle"));
        }

        // Take a Core write slot only for a due snapshot, not for polling or verification.
        let Some(permit) =
            crate::acquire_write_permit(server, "/api/projects/backups/automatic/check")
        else {
            return Ok(state.response("deferred"));
        };
        if server.shutdown_requested.load(Ordering::Acquire)
            || server.provider_call_active.load(Ordering::Acquire)
        {
            return Ok(state.response("deferred"));
        }
        let manifest = publish(&self.path, Some(&current), || drop(permit), write)?;
        state.baseline = current;
        state.last_success = Some(now);
        state.owned.insert(
            0,
            Owned {
                id: manifest.backup_id.clone(),
                tag: restore::tag(&manifest)?,
            },
        );
        // Commit the success before even considering retirement. If settings
        // cannot be written, all generations survive.
        self.save(&state)?;
        if state.owned.len() > KEEP && !server.shutdown_requested.load(Ordering::Acquire) {
            let warning = self.trim(&mut state);
            self.save(&state)?;
            if warning {
                return Ok(state.response("cleanup_warning"));
            }
        }
        Ok(state.response("created"))
    }

    fn matches(&self, path: &Path, entry: &Owned) -> bool {
        self.repo.inspect(path, &entry.id, true).is_ok_and(|m| {
            m.kind == "automatic" && restore::tag(&m).is_ok_and(|tag| tag == entry.tag)
        })
    }

    fn trim(&self, state: &mut Settings) -> bool {
        if !state
            .owned
            .first()
            .is_some_and(|g| self.matches(&self.repo.root.join(&g.id), g))
        {
            return true;
        }
        // The newly published generation has already passed the check above.
        let mut kept = 0;
        let mut warning = false;
        state.owned.retain(|entry| {
            if kept == 0 {
                kept = 1;
                return true;
            }
            let path = self.repo.root.join(&entry.id);
            if !self.matches(&path, entry) {
                // Never adopt a replacement at this name later.
                warning = true;
                return false;
            }
            if kept < KEEP {
                kept += 1;
                return true;
            }
            if self.retire(&path, entry).is_err() {
                warning = true;
                return true;
            }
            false
        });
        warning
    }

    fn retire(&self, path: &Path, entry: &Owned) -> Result<()> {
        self.repo.guard.check_identity().map_err(io_error)?;
        let retired = self.repo.root.join(format!(".retiring-{}", new_id()?));
        files::rename_exclusive(path, &retired).map_err(io_error)?;
        // Recheck the moved directory. Never recursively delete arbitrary content.
        if !self.matches(&retired, entry) {
            let _ = files::rename_exclusive(&retired, path);
            return Err(invalid());
        }
        let guard = ProjectDirectory::open(&retired, false).map_err(io_error)?;
        for name in [MANIFEST, DATABASE, METADATA] {
            guard.check_identity().map_err(io_error)?;
            fs::remove_file(retired.join(name)).map_err(io_error)?;
        }
        drop(guard);
        fs::remove_dir(retired).map_err(io_error)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Configure {
    project_path: String,
    enabled: bool,
}

pub(crate) fn status(body: &[u8]) -> String {
    handle(body, |r: CreateRequest| {
        Ok(
            Store::open(project_path(r.project_path)?, settings_root()?)?
                .read()?
                .response("idle"),
        )
    })
}

pub(crate) fn configure(body: &[u8]) -> String {
    handle(body, |r: Configure| {
        Store::open(validated_project_path(&r.project_path)?, settings_root()?)?
            .configure(r.enabled)
    })
}

pub(crate) fn check(body: &[u8], server: &ServerState) -> String {
    handle(body, |r: CreateRequest| {
        Store::open(project_path(r.project_path)?, settings_root()?)?.tick(
            server,
            current_millis() as u64,
            write_new,
        )
    })
}
