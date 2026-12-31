use super::*;
mod restore;
use crate::projects::{create_project, CreateProjectRequest, ProjectRecord, REQUIRED_PROJECT_DIRS};
use crate::{route_request_bytes, ServerConfig, ServerState};

pub(super) struct Fixture {
    pub(super) root: PathBuf,
    pub(super) project: ProjectRecord,
}
impl Fixture {
    pub(super) fn new() -> Self {
        let root = std::env::temp_dir().join(format!("mfb-{}", &new_id().unwrap()[17..]));
        fs::create_dir(&root).unwrap();
        let project = create_project(CreateProjectRequest {
            project_path: root.join("作品").display().to_string(),
            display_name: "Private fixture".into(),
            source_language: "ja".into(),
            target_language: "en".into(),
        })
        .unwrap();
        Self { root, project }
    }
    pub(super) fn path(&self) -> &Path {
        Path::new(&self.project.project_path)
    }
    pub(super) fn dir(&self) -> PathBuf {
        self.path().join("backups")
    }
    pub(super) fn post(&self, action: &str, id: Option<&str>, status: u16) -> Value {
        let mut body = json!({"projectPath":self.project.project_path});
        if let Some(id) = id {
            body[if action == "list" {
                "beforeId"
            } else {
                "backupId"
            }] = json!(id);
        }
        request("POST", action, body, true, status)
    }
    pub(super) fn backup(&self) -> String {
        let body = self.post("create", None, 200);
        assert_eq!(body["backup"]["status"], "verified");
        body["backup"]["backupId"].as_str().unwrap().into()
    }

    fn reopen_copy_without_original(&self, id: &str) -> PathBuf {
        let copy = self.root.join("recovered");
        fs::create_dir(&copy).unwrap();
        for sub in REQUIRED_PROJECT_DIRS {
            fs::create_dir(copy.join(sub)).unwrap();
        }
        for file in [DATABASE, METADATA] {
            fs::copy(self.dir().join(id).join(file), copy.join(file)).unwrap();
        }
        fs::rename(self.path(), self.root.join("original")).unwrap();
        let recovered = open_project(OpenProjectRequest {
            project_path: copy.display().to_string(),
        })
        .unwrap();
        assert_eq!(recovered.project_id, self.project.project_id);
        copy
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn request(method: &str, action: &str, body: Value, authorized: bool, status: u16) -> Value {
    let state = ServerState::new(ServerConfig {
        port: 0,
        mode: "test".into(),
        token: "test-token".into(),
    });
    let auth = if authorized {
        "Authorization: Bearer test-token\r\n"
    } else {
        ""
    };
    let body = body.to_string();
    let raw = format!(
        "{method} /api/projects/backups/{action} HTTP/1.1\r\nHost: 127.0.0.1\r\n{auth}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let response = route_request_bytes(raw.as_bytes(), &state);
    assert!(
        response.starts_with(&format!("HTTP/1.1 {status} ")),
        "{response}"
    );
    for sensitive in [
        "test-token",
        "Private fixture",
        "North Gate",
        "原稿.txt",
        "mfb-",
    ] {
        assert!(!response.contains(sensitive));
    }
    serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap()
}

#[test]
fn manual_backup_empty_and_edited_projects_are_independently_readable() {
    let f = Fixture::new();
    let empty = f.backup();
    crate::tests::project_restore_tests::prepare_edited_project(&f.project, &f.root);
    for folder in REQUIRED_PROJECT_DIRS {
        fs::write(f.path().join(folder).join("private.txt"), "omit me").unwrap();
    }
    let edited = f.backup();
    assert_ne!(empty, edited);
    let list = f.post("list", None, 200);
    assert_eq!(list["backups"].as_array().unwrap().len(), 2);
    assert_eq!(list["backups"][0]["backupId"], edited);
    assert_eq!(list["backups"][0]["status"], "unchecked");
    assert_eq!(list["backups"][1]["segmentCount"], 0);
    for (id, count) in [(&empty, 0), (&edited, 3)] {
        let result = f.post("verify", Some(id), 200);
        assert_eq!(result["backup"]["segmentCount"], count);
        assert_eq!(
            result["backup"]["translatedCount"],
            if count > 0 { 1 } else { 0 }
        );
        assert_eq!(fs::read_dir(f.dir().join(id)).unwrap().count(), 3);
    }
    let copy = f.reopen_copy_without_original(&edited);
    let meta: Value = serde_json::from_slice(&fs::read(copy.join(METADATA)).unwrap()).unwrap();
    assert_eq!(
        meta["exportPresets"]["customTabularPresets"][0]["displayName"],
        "校正用"
    );
}

#[test]
fn backup_routes_require_auth_post_and_scoped_ids() {
    let f = Fixture::new();
    for action in ["create", "list", "verify", "inspect-folder", "restore"] {
        request("POST", action, json!({}), false, 401);
        request("GET", action, json!({}), true, 405);
        request("POST", action, json!({}), true, 400);
        request(
            "POST",
            action,
            json!({"projectPath":f.path(),"destination":"../other"}),
            true,
            400,
        );
    }
    for action in ["automatic/status", "automatic/configure", "automatic/check"] {
        request("POST", action, json!({}), false, 401);
        request("GET", action, json!({}), true, 405);
        request(
            "POST",
            action,
            json!({"projectPath":f.path(), "delete":true}),
            true,
            400,
        );
    }
    for invalid in ["", "../outside", "C:\\other", r"..\outside", "a/b", "CON"] {
        f.post("verify", Some(invalid), 400);
        f.post("list", Some(invalid), 400);
    }
    f.post("verify", Some(&new_id().unwrap()), 404);
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), 0);
    assert!(crate::is_write_request(
        "POST",
        "/api/projects/backups/create"
    ));
}

#[test]
fn concurrent_writer_blocks_backup_and_metadata_mutation() {
    let f = Fixture::new();
    let saved = f.backup();
    let writer = storage::reserve_project_write(f.path()).unwrap();
    assert_eq!(f.post("create", None, 409)["error"], "project_busy");
    let err = crate::save_export_preset(crate::ExportPresetSaveRequest {
        project_path: f.project.project_path.clone(),
        preset_id: None,
        display_name: "other".into(),
        base_preset: "review_sheet".into(),
        column_name_overrides: std::collections::BTreeMap::new(),
    })
    .unwrap_err();
    assert_eq!(err.code, "project_busy");
    drop(writer);
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), 1);
    f.post("verify", Some(&saved), 200);
    f.backup();
}

#[test]
fn storage_full_and_incomplete_manifest_never_publish() {
    let f = Fixture::new();
    let saved = f.backup();
    let original = fs::read(f.path().join(DATABASE)).unwrap();
    let failure = create(
        f.path(),
        || {},
        |path, bytes| {
            write_new(path, &bytes[..12])?;
            Err(io_error(std::io::ErrorKind::StorageFull.into()))
        },
    )
    .unwrap_err();
    assert_eq!(failure.status_code, 507);
    let corrupt = create(f.path(), || {}, |path, bytes| write_new(path, &bytes[..12])).unwrap_err();
    assert_eq!(corrupt.code, "invalid_backup");
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), 1);
    assert!(fs::read(f.path().join(DATABASE)).unwrap() == original);
    f.post("verify", Some(&saved), 200);
    f.backup();
}

#[test]
fn interrupted_process_leaves_only_an_ignored_pending_generation() {
    const CHILD: &str = "MILFIYU_TEST_INTERRUPT_BACKUP";
    if let Some(path) = std::env::var_os(CHILD) {
        let _ = create(
            Path::new(&path),
            || {},
            |file, bytes| {
                write_new(file, bytes)?;
                // Exit without destructors, even though all three files exist.
                std::process::exit(86);
            },
        );
        panic!("did not reach the interruption point");
    }
    let f = Fixture::new();
    let saved = f.backup();
    let result = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "backup::tests::interrupted_process_leaves_only_an_ignored_pending_generation",
        ])
        .env(CHILD, f.path())
        .output()
        .unwrap();
    assert_eq!(result.status.code(), Some(86));
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), 2);
    fs::rename(f.path().join(DATABASE), f.root.join("offline.db")).unwrap();
    let list = f.post("list", None, 200);
    assert_eq!(list["backups"].as_array().unwrap().len(), 1);
    assert_eq!(list["backups"][0]["backupId"], saved);
    f.post("verify", Some(&saved), 200);
    f.reopen_copy_without_original(&saved);
}

#[test]
fn verify_detects_same_length_damage_unknown_versions_and_mismatched_metadata() {
    let f = Fixture::new();
    let good = f.backup();
    let id = f.backup();
    let dir = f.dir().join(&id);
    let manifest = dir.join(MANIFEST);
    let original = fs::read(&manifest).unwrap();
    let mut parsed: Value = serde_json::from_slice(&original).unwrap();
    parsed["formatVersion"] = json!(2);
    fs::write(&manifest, parsed.to_string()).unwrap();
    assert_eq!(
        f.post("verify", Some(&id), 400)["error"],
        "unsupported_backup_version"
    );
    assert_eq!(f.post("list", None, 200)["backups"][0]["status"], "invalid");
    fs::write(&manifest, &original).unwrap();
    let meta = dir.join(METADATA);
    let mut wrong: Value = serde_json::from_slice(&fs::read(&meta).unwrap()).unwrap();
    wrong["projectId"] = json!("different");
    fs::write(&meta, wrong.to_string()).unwrap();
    let mut swapped: Value = serde_json::from_slice(&original).unwrap();
    swapped["metadata"] = json!(fingerprint(&meta).unwrap());
    fs::write(&manifest, swapped.to_string()).unwrap();
    assert_eq!(f.post("verify", Some(&id), 400)["error"], "invalid_backup");
    fs::copy(f.path().join(METADATA), &meta).unwrap();
    fs::write(&manifest, original).unwrap();
    f.post("verify", Some(&id), 200);
    let db = dir.join(DATABASE);
    let mut bytes = fs::read(&db).unwrap();
    let middle = bytes.len() / 2;
    bytes[middle] ^= 1;
    fs::write(db, bytes).unwrap();
    assert_eq!(f.post("verify", Some(&id), 400)["error"], "invalid_backup");
    f.post("verify", Some(&good), 200);
}

#[test]
fn mismatched_rows_are_rejected_even_with_matching_file_hashes() {
    let f = Fixture::new();
    crate::tests::project_restore_tests::prepare_edited_project(&f.project, &f.root);
    let good = f.backup();
    let path = f.path().join(DATABASE);
    {
        let db = open_project_database(&path, OpenFlags::SQLITE_OPEN_READ_WRITE).unwrap();
        db.execute("UPDATE glossary_terms SET project_id='another_project'", [])
            .unwrap();
    }
    assert_eq!(f.post("create", None, 400)["error"], "invalid_backup");
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), 1);
    f.post("verify", Some(&good), 200);
}

#[test]
fn history_values_are_checked_beyond_the_first_page_before_publish() {
    let f = Fixture::new();
    crate::tests::project_restore_tests::prepare_edited_project(&f.project, &f.root);
    let path = f.path().join(DATABASE);
    open_project_database(&path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .unwrap()
        .execute_batch(
            "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<20)
             INSERT INTO translation_history(project_id,segment_id,translated_text,translation_status,replaced_at_ms)
             SELECT project_id,segment_id,'valid','reviewed',replaced_at_ms FROM translation_history,n WHERE id=1",
        )
        .unwrap();
    let good = f.backup();
    for (status, text) in [
        ("future_status", Some("North Gate")),
        ("machine_translated", None),
        ("reviewed", Some("　\n")),
        ("manual_fixed", Some("")),
    ] {
        let db = open_project_database(&path, OpenFlags::SQLITE_OPEN_READ_WRITE).unwrap();
        assert_eq!(db.execute(
            "UPDATE translation_history SET translation_status=?1,translated_text=?2 WHERE id=1",
            rusqlite::params![status, text],
        ).unwrap(), 1);
        drop(db);
        assert_eq!(f.post("create", None, 400)["error"], "invalid_backup");
    }
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), 1);
    f.post("verify", Some(&good), 200);
}

// Simulate a generation created by a writer with an unsupported history value.
// Keep file integrity and the verification tag consistent to test the read contract.
pub(super) fn incompatible_history_tag(folder: &Path) -> String {
    let path = folder.join(DATABASE);
    let db = open_project_database(&path, OpenFlags::SQLITE_OPEN_READ_WRITE).unwrap();
    assert_eq!(
        db.execute(
            "UPDATE translation_history SET translation_status='future_status'",
            []
        )
        .unwrap(),
        1
    );
    drop(db);
    let manifest_path = folder.join(MANIFEST);
    let mut manifest: Manifest =
        serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    manifest.database = fingerprint(&path).unwrap();
    fs::write(manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
    crate::backup::restore::tag(&manifest).unwrap()
}

#[test]
fn history_values_block_verification_and_restore_with_matching_tag() {
    let f = Fixture::new();
    crate::tests::project_restore_tests::prepare_edited_project(&f.project, &f.root);
    let id = f.backup();
    let folder = f.dir().join(&id);
    let tag = incompatible_history_tag(&folder);
    let destination = f.root.join("copy");
    assert_eq!(f.post("verify", Some(&id), 400)["error"], "invalid_backup");
    let body = json!({"backupPath":folder,"backupId":id,"verificationTag":tag,"destinationPath":destination});
    assert_eq!(
        request("POST", "restore", body, true, 400)["error"],
        "invalid_backup"
    );
    assert!(!destination.exists());
}

#[test]
fn optional_translation_tables_must_be_readable_even_when_empty() {
    for sql in [
        "CREATE TABLE translation_history(id INTEGER PRIMARY KEY,project_id TEXT,old_segment_id TEXT,translated_text TEXT,translation_status TEXT,replaced_at_ms INTEGER)",
        "CREATE TABLE translation_run_steps(run_id TEXT,segment_id TEXT,started_ms INTEGER,revision INTEGER,old_state TEXT)"
    ] {
        let f = Fixture::new();
        let good = f.backup();
        let id = f.backup();
        let dir = f.dir().join(&id);
        let path = dir.join(DATABASE);
        let manifest = dir.join(MANIFEST);
        let mut parsed: Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
        open_project_database(&path, OpenFlags::SQLITE_OPEN_READ_WRITE).unwrap().execute_batch(sql).unwrap();
        parsed["database"] = json!(fingerprint(&path).unwrap());
        fs::write(manifest, parsed.to_string()).unwrap();
        assert_eq!(f.post("verify", Some(&id), 400)["error"], "invalid_backup");
        f.post("verify", Some(&good), 200);
        open_project_database(&f.path().join(DATABASE), OpenFlags::SQLITE_OPEN_READ_WRITE).unwrap().execute_batch(sql).unwrap();
        assert_eq!(f.post("create", None, 400)["error"], "invalid_backup");
        assert_eq!(fs::read_dir(f.dir()).unwrap().count(),2);
    }
}

#[test]
fn optional_translation_tables_can_be_absent_or_pre_input_revision() {
    let f = Fixture::new();
    open_project_database(&f.path().join(DATABASE), OpenFlags::SQLITE_OPEN_READ_WRITE)
        .unwrap()
        .execute_batch("ALTER TABLE segments DROP COLUMN input_revision")
        .unwrap();
    f.backup();
    open_project_database(&f.path().join(DATABASE), OpenFlags::SQLITE_OPEN_READ_WRITE).unwrap()
        .execute_batch("CREATE TABLE translation_run_steps(run_id TEXT,segment_id TEXT,started_ms INTEGER,revision INTEGER,state TEXT,PRIMARY KEY(run_id,segment_id))").unwrap();
    let id = f.backup();
    f.post("verify", Some(&id), 200);
}

#[test]
fn listing_is_bounded_and_never_follows_arbitrary_entries() {
    let f = Fixture::new();
    for i in 0..=PAGE_SIZE {
        fs::create_dir(f.dir().join(format!("{i:016}-0000000000000000"))).unwrap();
    }
    fs::create_dir(f.dir().join("unrelated")).unwrap();
    let first = f.post("list", None, 200);
    assert_eq!(first["backups"].as_array().unwrap().len(), PAGE_SIZE);
    let cursor = first["nextBeforeId"].as_str().unwrap();
    let second = f.post("list", Some(cursor), 200);
    assert_eq!(second["backups"].as_array().unwrap().len(), 1);
    assert_eq!(second["backups"][0]["status"], "invalid");
    assert!(second["nextBeforeId"].is_null());
}

#[test]
fn publication_never_overwrites_an_existing_directory() {
    let f = Fixture::new();
    let id = f.backup();
    let destination = f.dir().join(&id);
    let stage = Pending::new(&f.dir(), &id).unwrap();
    assert!(stage.publish(&destination).is_err());
    f.post("verify", Some(&id), 200);
    let empty = f.dir().join("empty");
    fs::create_dir(&empty).unwrap();
    let stage = Pending::new(&f.dir(), &new_id().unwrap()).unwrap();
    assert!(stage.publish(&empty).is_err());
    assert!(empty.is_dir());
}

#[test]
fn linked_backup_file_is_rejected_and_other_generations_remain_readable() {
    let f = Fixture::new();
    let id = f.backup();
    let other = f.backup();
    let path = f.dir().join(&id).join(DATABASE);
    fs::hard_link(&path, f.root.join("alias")).unwrap();
    assert_eq!(f.post("verify", Some(&id), 400)["error"], "invalid_backup");
    f.post("verify", Some(&other), 200);
}

#[test]
fn edits_after_snapshot_do_not_change_the_copied_pair() {
    let f = Fixture::new();
    let meta = fs::read(f.path().join(METADATA)).unwrap();
    let result = create(
        f.path(),
        || {
            // This hook runs after the two-file snapshot and before validation.
            crate::tests::project_restore_tests::prepare_edited_project(&f.project, &f.root);
        },
        write_new,
    )
    .unwrap();
    let id = result["backup"]["backupId"].as_str().unwrap();
    assert_eq!(result["backup"]["segmentCount"], 0);
    assert_eq!(fs::read(f.dir().join(id).join(METADATA)).unwrap(), meta);
    assert_ne!(fs::read(f.path().join(METADATA)).unwrap(), meta);
    f.post("verify", Some(id), 200);
    let next = f.post("create", None, 200);
    assert_eq!(next["backup"]["segmentCount"], 3);
}
