use super::*;
use crate::backup::restore as implementation;

fn local(f: &Fixture, id: &str, destination: &Path) -> Value {
    let verification = f.post("verify", Some(id), 200);
    json!({
        "projectPath": f.path(), "backupId": id, "destinationPath": destination,
        "verificationTag": verification["verificationTag"]
    })
}

#[test]
fn restore_external_generation_without_original_and_reopen() {
    let f = Fixture::new();
    crate::tests::project_restore_tests::prepare_edited_project(&f.project, &f.root);
    let id = f.backup();
    let source = f.root.join(&id);
    fs::rename(f.dir().join(&id), &source).unwrap();
    fs::rename(f.path(), f.root.join("offline")).unwrap();
    let verified = request(
        "POST",
        "inspect-folder",
        json!({"backupPath":source}),
        true,
        200,
    );
    assert_eq!(verified["backup"]["translatedCount"], 1);
    let dest = f.root.join("復元した作品");
    let action = json!({
        "backupPath":source,"backupId":id,"destinationPath":dest,
        "verificationTag":verified["verificationTag"]
    });
    let result = request("POST", "restore", action.clone(), true, 200);
    assert_eq!(result, json!({"restored":true,"backupId":id}));
    for file in [DATABASE, METADATA] {
        assert_eq!(
            fs::read(dest.join(file)).unwrap(),
            fs::read(source.join(file)).unwrap()
        );
    }
    assert!(!dest.join(MANIFEST).exists());
    for dir in REQUIRED_PROJECT_DIRS {
        assert_eq!(fs::read_dir(dest.join(dir)).unwrap().count(), 0);
    }
    let opened = open_project(OpenProjectRequest {
        project_path: dest.display().to_string(),
    })
    .unwrap();
    assert_eq!(opened.project_id, f.project.project_id);
    request("POST", "restore", action, true, 409);
    request(
        "POST",
        "inspect-folder",
        json!({"backupPath":source}),
        true,
        200,
    );
}

#[test]
fn local_restore_preserves_original_and_refuses_existing_or_nested_targets() {
    let f = Fixture::new();
    let id = f.backup();
    let dest = f.root.join("copy");
    let action = local(&f, &id, &dest);
    let original = fs::read(f.path().join(DATABASE)).unwrap();
    for (location, status) in [
        (f.path().to_owned(), 409),
        (f.path().join("new"), 400),
        (f.dir().join(&id).join("new"), 400),
        (f.root.join("missing").join("new"), 400),
        (f.root.join("..").join("new"), 400),
    ] {
        let mut body = action.clone();
        body["destinationPath"] = json!(location);
        request("POST", "restore", body, true, status);
    }
    fs::create_dir(&dest).unwrap();
    request("POST", "restore", action.clone(), true, 409);
    assert_eq!(fs::read_dir(&dest).unwrap().count(), 0);
    fs::remove_dir(&dest).unwrap();
    let mut wrong = action.clone();
    wrong["verificationTag"] = json!("stale");
    assert_eq!(
        request("POST", "restore", wrong, true, 409)["error"],
        "backup_changed"
    );
    assert!(!dest.exists());
    request("POST", "restore", action, true, 200);
    assert_eq!(fs::read(f.path().join(DATABASE)).unwrap(), original);
    assert_eq!(
        fs::read(dest.join(METADATA)).unwrap(),
        fs::read(f.path().join(METADATA)).unwrap()
    );
}

#[test]
fn restore_revalidates_after_inspection_and_cleans_partial_copy() {
    let f = Fixture::new();
    let id = f.backup();
    let dest = f.root.join("copy");
    let action = local(&f, &id, &dest);
    let err = implementation::restore(
        serde_json::from_value(action.clone()).unwrap(),
        |from, to, expected| {
            if from.ends_with(METADATA) {
                fs::write(to, b"partial").unwrap();
                return Err(io_error(std::io::ErrorKind::StorageFull.into()));
            }
            implementation::copy_checked(from, to, expected)
        },
    )
    .err()
    .unwrap();
    assert_eq!(err.code, "backup_no_space");
    assert_eq!(fs::read_dir(&f.root).unwrap().count(), 1);
    f.post("verify", Some(&id), 200);
    let meta = f.dir().join(&id).join(METADATA);
    let mut bytes = fs::read(&meta).unwrap();
    bytes[0] ^= 1;
    fs::write(&meta, bytes).unwrap();
    assert_eq!(
        request("POST", "restore", action, true, 400)["error"],
        "invalid_backup"
    );
    assert!(!dest.exists());
}

#[test]
fn existing_target_created_mid_copy_wins_and_staging_is_removed() {
    let f = Fixture::new();
    let id = f.backup();
    let dest = f.root.join("new");
    let action = local(&f, &id, &dest);
    let error = implementation::restore(
        serde_json::from_value(action).unwrap(),
        |from, to, expected| {
            implementation::copy_checked(from, to, expected)?;
            if from.ends_with(METADATA) {
                fs::create_dir(&dest).unwrap();
                fs::write(dest.join("keep"), b"unchanged").unwrap();
            }
            Ok(())
        },
    )
    .err()
    .unwrap();
    assert_eq!(error.code, "folder_exists");
    assert_eq!(fs::read(dest.join("keep")).unwrap(), b"unchanged");
    assert_eq!(fs::read_dir(&f.root).unwrap().count(), 2);
    f.post("verify", Some(&id), 200);
}

#[cfg(unix)]
#[test]
fn refuses_intermediate_link_in_source_and_destination() {
    let f = Fixture::new();
    let id = f.backup();
    let alias = f.root.join("alias");
    std::os::unix::fs::symlink(&f.root, &alias).unwrap();
    let source = alias.join("作品").join("backups").join(&id);
    request(
        "POST",
        "inspect-folder",
        json!({"backupPath":source}),
        true,
        400,
    );
    request(
        "POST",
        "restore",
        local(&f, &id, &alias.join("copy")),
        true,
        400,
    );
    assert!(!f.root.join("copy").exists());
}

#[test]
fn rejects_pending_unknown_format_and_linked_generation_files() {
    let f = Fixture::new();
    let id = f.backup();
    let path = f.dir().join(&id);
    let inspect = || {
        request(
            "POST",
            "inspect-folder",
            json!({"backupPath":path}),
            true,
            400,
        )
    };
    let pending = f.dir().join(format!(".pending-{id}"));
    fs::rename(&path, &pending).unwrap();
    request(
        "POST",
        "inspect-folder",
        json!({"backupPath":pending}),
        true,
        400,
    );
    fs::rename(&pending, &path).unwrap();
    let file = path.join(MANIFEST);
    let mut manifest: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    manifest["formatVersion"] = json!(2);
    fs::write(&file, manifest.to_string()).unwrap();
    assert_eq!(inspect()["error"], "unsupported_backup_version");
    manifest["formatVersion"] = json!(1);
    fs::write(&file, manifest.to_string()).unwrap();
    fs::hard_link(path.join(DATABASE), f.root.join("other.db")).unwrap();
    assert_eq!(inspect()["error"], "invalid_backup");
}
