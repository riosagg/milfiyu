use super::{invalid, ApiError, Result, DATABASE, MANIFEST, METADATA};
use crate::storage::{open_regular_file, ProjectDirectory};
use ring::digest::{Context, SHA256};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

pub(super) fn io_error(error: io::Error) -> ApiError {
    match error.kind() {
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => ApiError {
            status_code: 507,
            code: "backup_no_space",
            message: "insufficient space for backup".into(),
        },
        io::ErrorKind::AlreadyExists => {
            ApiError::conflict("backup_exists", "destination already exists")
        }
        io::ErrorKind::InvalidData => invalid(),
        _ => ApiError::internal_with_code("backup_io_error", "backup file operation failed"),
    }
}

pub(super) fn create_file(path: &Path) -> Result<File> {
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path).map_err(io_error)
}

pub(super) fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut file = create_file(path)?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(io_error)
}

pub(super) fn read_small(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    open_regular_file(path, false)
        .map_err(|_| invalid())?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    if bytes.len() as u64 > limit {
        return Err(invalid());
    }
    Ok(bytes)
}

#[derive(Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(deny_unknown_fields)]
pub(super) struct Fingerprint {
    pub bytes: u64,
    pub sha256: String,
}

pub(super) fn fingerprint(path: &Path) -> Result<Fingerprint> {
    let file = open_regular_file(path, false).map_err(|_| invalid())?;
    let bytes = file.metadata().map_err(io_error)?.len();
    let mut input = file.take(bytes.saturating_add(1));
    let mut hash = Context::new(&SHA256);
    let mut buffer = [0; 32768];
    let mut total = 0;
    loop {
        let count = input.read(&mut buffer).map_err(io_error)?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
        total += count as u64;
    }
    if total != bytes {
        return Err(invalid());
    }
    let sha256 = hash
        .finish()
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok(Fingerprint { bytes, sha256 })
}

// A process killed before publish can leave a hidden pending directory.
// Never clean by prefix or recursively remove a caller-supplied directory.
pub(super) struct Pending {
    pub path: PathBuf,
    guard: Option<ProjectDirectory>,
    created_dirs: Vec<&'static str>,
}

impl Pending {
    pub fn new(root: &Path, id: &str) -> Result<Self> {
        let path = root.join(format!(".pending-{id}"));
        let builder = fs::DirBuilder::new();
        #[cfg(unix)]
        let builder = {
            use std::os::unix::fs::DirBuilderExt;
            let mut builder = builder;
            builder.mode(0o700);
            builder
        };
        builder.create(&path).map_err(io_error)?;
        let guard = ProjectDirectory::open(&path, false).map_err(io_error)?;
        Ok(Self {
            path,
            guard: Some(guard),
            created_dirs: Vec::new(),
        })
    }

    pub fn create_subdir(&mut self, name: &'static str) -> Result<()> {
        self.guard
            .as_ref()
            .unwrap()
            .check_identity()
            .map_err(io_error)?;
        fs::create_dir(self.path.join(name)).map_err(io_error)?;
        self.created_dirs.push(name);
        Ok(())
    }

    pub fn publish(mut self, dest: &Path) -> Result<()> {
        self.guard
            .as_ref()
            .unwrap()
            .check_identity()
            .map_err(io_error)?;
        // Windows denies a rename while the staging guard is open.
        drop(self.guard.take());
        rename_exclusive(&self.path, dest).map_err(io_error)
    }
}

impl Drop for Pending {
    fn drop(&mut self) {
        if let Some(guard) = self.guard.take() {
            if guard.check_identity().is_err() {
                return;
            }
            for file in [DATABASE, METADATA, MANIFEST] {
                let _ = fs::remove_file(self.path.join(file));
            }
            for dir in &self.created_dirs {
                let _ = fs::remove_dir(self.path.join(dir));
            }
            drop(guard);
            let _ = fs::remove_dir(&self.path);
        }
    }
}

#[cfg(windows)]
pub(super) fn rename_exclusive(src: &Path, dst: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let (from, to) = (wide(src), wide(dst));
    // SAFETY: both paths are NUL-terminated and live throughout this call.
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), MOVEFILE_WRITE_THROUGH) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub(super) fn rename_exclusive(src: &Path, dst: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let src = CString::new(src.as_os_str().as_bytes())?;
    let dst = CString::new(dst.as_os_str().as_bytes())?;
    // SAFETY: both strings live through the call. Fail closed on unsupported filesystems.
    #[cfg(target_os = "macos")]
    let result = unsafe { libc::renamex_np(src.as_ptr(), dst.as_ptr(), libc::RENAME_EXCL) };
    #[cfg(target_os = "linux")]
    let result = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            src.as_ptr(),
            libc::AT_FDCWD,
            dst.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
pub(super) fn rename_exclusive(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}
