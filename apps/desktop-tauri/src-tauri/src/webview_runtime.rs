//! Recover a stale machine-wide Evergreen registration, e.g. in Windows Sandbox.
//! Leave normal WebView2 discovery and explicit deployment settings alone.
use std::{
    env, fs,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
};
use windows::{
    core::w,
    Win32::{
        System::{
            Com::CoTaskMemFree,
            Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RRF_SUBKEY_WOW6432KEY},
        },
        UI::Shell::{FOLDERID_ProgramFilesX86, SHGetKnownFolderPath, KF_FLAG_DEFAULT},
    },
};

const OVERRIDE: &str = "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER";

pub(super) fn recover_stale_registration() {
    if env::var_os(OVERRIDE).is_some() {
        return;
    }
    let (Some(registered), Some(root)) = (machine_version(), program_files_x86()) else {
        return;
    };
    let Some(folder) = replacement(&root, &registered) else {
        return;
    };
    // Respect a different runtime or preview channel found by the loader.
    if tauri::webview_version().is_ok_and(|version| !version.is_empty() && version != registered) {
        return;
    }
    // Windows process environment only, before Tauri starts any threads.
    env::set_var(OVERRIDE, folder);
}

fn machine_version() -> Option<String> {
    let mut value = [0u16; 64];
    let mut bytes = std::mem::size_of_val(&value) as u32;
    // SAFETY: The byte count is the size of the writable UTF-16 buffer.
    unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!(r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"),
            w!("pv"),
            RRF_RT_REG_SZ | RRF_SUBKEY_WOW6432KEY,
            None,
            Some(value.as_mut_ptr().cast()),
            Some(&mut bytes),
        )
        .ok()
        .ok()?;
    }
    String::from_utf16(&value[..value.iter().position(|&c| c == 0)?]).ok()
}

fn program_files_x86() -> Option<PathBuf> {
    // SAFETY: The shell allocates the returned string with the COM allocator.
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_ProgramFilesX86, KF_FLAG_DEFAULT, None).ok()?;
        let decoded = path.to_string();
        CoTaskMemFree(Some(path.0.cast()));
        decoded.ok().map(PathBuf::from)
    }
}

fn version(name: &str) -> Option<[u32; 4]> {
    let mut parts = name.split('.');
    let mut result = [0; 4];
    for field in &mut result {
        let part = parts.next()?;
        if !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        *field = part.parse().ok()?;
    }
    (parts.next().is_none() && result[0] > 0).then_some(result)
}

fn regular(path: &Path, directory: bool) -> bool {
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    fs::symlink_metadata(path).is_ok_and(|m| {
        m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
            && if directory {
                m.is_dir()
            } else {
                m.is_file() && m.len() > 0
            }
    })
}

fn complete(folder: &Path) -> bool {
    let platform = folder.join("EBWebView");
    let x64 = platform.join("x64");
    regular(folder, true)
        && regular(&folder.join("msedgewebview2.exe"), false)
        && regular(&folder.join("msedge.dll"), false)
        && regular(&platform, true)
        && regular(&x64, true)
        && regular(&x64.join("EmbeddedBrowserWebView.dll"), false)
}

fn replacement(program_files: &Path, registered: &str) -> Option<PathBuf> {
    let current = version(registered)?;
    // Never search the working directory, PATH, user profiles or registry-supplied paths.
    let mut root = program_files.to_owned();
    if !root.is_absolute() || !regular(&root, true) {
        return None;
    }
    for component in ["Microsoft", "EdgeWebView", "Application"] {
        root.push(component);
        if !regular(&root, true) {
            return None;
        }
    }
    if complete(&root.join(registered)) {
        return None;
    }
    fs::read_dir(root)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let candidate = version(entry.file_name().to_str()?)?;
            let folder = entry.path();
            (candidate > current && complete(&folder)).then_some((candidate, folder))
        })
        .max_by_key(|(number, _)| *number)
        .map(|(_, path)| path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_numeric_four_part_versions_are_accepted() {
        assert_eq!(version("150.0.9.10"), Some([150, 0, 9, 10]));
        for bad in [
            "",
            "0.0.0.0",
            "1.2.3",
            "1.2.3.4.5",
            "1.2..3",
            "1.2.3.+4",
            "1.2.3.4 beta",
            r"..\1.2.3.4",
            "99999999999.0.0.1",
        ] {
            assert_eq!(version(bad), None);
        }
    }

    #[test]
    fn stale_registration_selects_newest_complete_machine_runtime_only() {
        let root = env::temp_dir().join(format!(
            "milfiyu-webview-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        let base = root.join(r"Microsoft\EdgeWebView\Application");
        let make = |name: &str, files: usize| {
            let dir = base.join(name);
            fs::create_dir_all(dir.join(r"EBWebView\x64")).unwrap();
            for file in ["msedgewebview2.exe", "msedge.dll"] {
                fs::write(dir.join(file), b"test").unwrap();
            }
            if files == 3 {
                fs::write(
                    dir.join(r"EBWebView\x64\EmbeddedBrowserWebView.dll"),
                    b"test",
                )
                .unwrap();
            }
            dir
        };
        assert_eq!(replacement(&root, "150.0.1.8"), None);
        make("150.0.1.7", 3);
        let incomplete = make("151.0.0.1", 2);
        fs::write(
            incomplete.join("EmbeddedBrowserWebView.dll"),
            b"wrong folder",
        )
        .unwrap();
        assert!(!complete(&incomplete));
        make("152.0.0.1-preview", 3);
        assert_eq!(replacement(&root, "150.0.1.8"), None);
        make("150.0.1.9", 3);
        let newest = make("150.0.1.10", 3);
        assert_eq!(replacement(&root, "150.0.1.8"), Some(newest));
        assert_eq!(replacement(&root, "150.0.1.9"), None);
        assert_eq!(replacement(&root, r"..\150.0.1.8"), None);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn system_runtime_layout_when_installed() {
        let (Some(root), Some(pv)) = (program_files_x86(), machine_version()) else {
            return;
        };
        let installed = root.join(r"Microsoft\EdgeWebView\Application").join(&pv);
        if installed.join("msedgewebview2.exe").is_file() {
            assert!(complete(&installed));
            assert!(replacement(&root, &pv).is_none());
        }
    }
}
