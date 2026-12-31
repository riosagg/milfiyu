use super::*;
use crate::backup::tests::Fixture;
use crate::ServerConfig;
use std::io::Write;

fn server() -> ServerState {
    ServerState::new(ServerConfig {
        port: 0,
        token: "test-token".into(),
        mode: "test".into(),
    })
}

fn reopen(f: &Fixture) -> Store {
    Store::open(f.path().to_owned(), f.root.join("local-state")).unwrap()
}

fn edit(f: &Fixture) {
    fs::OpenOptions::new()
        .append(true)
        .open(f.path().join(METADATA))
        .unwrap()
        .write_all(b" ")
        .unwrap();
}

fn tick(s: &Store, at: u64, expected: &str) {
    let result = s.tick(&server(), at, write_new).unwrap();
    assert_eq!(result["outcome"], expected);
}

#[test]
fn opt_in_change_interval_and_restart() {
    let f = Fixture::new();
    let store = reopen(&f);
    edit(&f);
    tick(&store, 10, "idle");
    assert!(!store.root.exists());
    store.configure(true).unwrap();
    tick(&store, 20, "idle");
    crate::tests::project_restore_tests::prepare_edited_project(&f.project, &f.root);
    tick(&store, 30, "created");
    let fresh = reopen(&f);
    assert_eq!(fresh.read().unwrap().last_success, Some(30));
    tick(&fresh, 30 + INTERVAL_MS, "idle");
    let db =
        open_project_database(&f.path().join(DATABASE), OpenFlags::SQLITE_OPEN_READ_WRITE).unwrap();
    db.execute("UPDATE segments SET translated_text='new'", [])
        .unwrap();
    drop(db);
    tick(&fresh, 30 + INTERVAL_MS, "created");
    edit(&f);
    edit(&f);
    tick(&fresh, 29 + 2 * INTERVAL_MS, "idle");
    tick(&fresh, 30 + 2 * INTERVAL_MS, "created");
    fresh.configure(false).unwrap();
    edit(&f);
    tick(&reopen(&f), 30 + 4 * INTERVAL_MS, "idle");
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), 3);
}

#[test]
fn busy_provider_writer_and_shutdown_defer_without_losing_changes() {
    let f = Fixture::new();
    let s = reopen(&f);
    s.configure(true).unwrap();
    edit(&f);
    let server = server();
    server.provider_call_active.store(true, Ordering::Release);
    assert_eq!(
        s.tick(&server, INTERVAL_MS, write_new).unwrap()["outcome"],
        "deferred"
    );
    server.provider_call_active.store(false, Ordering::Release);
    let permit =
        crate::acquire_write_permit(&server, "/api/projects/translation/run/execute").unwrap();
    assert_eq!(
        s.tick(&server, 2 * INTERVAL_MS, write_new).unwrap()["outcome"],
        "deferred"
    );
    drop(permit);
    server.shutdown_requested.store(true, Ordering::Release);
    assert_eq!(
        s.tick(&server, 3 * INTERVAL_MS, write_new).unwrap()["outcome"],
        "deferred"
    );
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), 0);
    tick(&s, 4 * INTERVAL_MS, "created");
}

#[test]
fn manual_copies_and_unknown_or_damaged_generations_survive_rotation() {
    let f = Fixture::new();
    let s = reopen(&f);
    s.configure(true).unwrap();
    let manual = f.backup();
    let other = f.dir().join("unrelated");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("keep"), "keep").unwrap();
    let pending = f.dir().join(".pending-unfinished");
    fs::create_dir(&pending).unwrap();
    for i in 1..=5 {
        edit(&f);
        tick(&s, INTERVAL_MS * i, "created");
    }
    let ledger = s.read().unwrap();
    let first = &ledger.owned[4].id;
    let second = &ledger.owned[3].id;
    let third = &ledger.owned[2].id;
    let original = fs::read(f.dir().join(first).join(DATABASE)).unwrap();
    edit(&f);
    let failed = s
        .tick(&server(), 6 * INTERVAL_MS, |_, _| {
            Err(io_error(io::ErrorKind::StorageFull.into()))
        })
        .unwrap_err();
    assert_eq!(failed.code, "backup_no_space");
    assert_eq!(s.read().unwrap().last_success, Some(5 * INTERVAL_MS));
    assert_eq!(
        fs::read(f.dir().join(first).join(DATABASE)).unwrap(),
        original
    );
    // Same size, different bytes. Neither this nor an extra user file may be deleted.
    let mut corrupt = original;
    corrupt[10] ^= 1;
    fs::write(f.dir().join(first).join(DATABASE), &corrupt).unwrap();
    fs::write(f.dir().join(second).join("keep"), "private").unwrap();
    tick(&s, 6 * INTERVAL_MS, "cleanup_warning");
    for i in 7..=8 {
        edit(&f);
        tick(&s, INTERVAL_MS * i, "created");
    }
    assert!(!f.dir().join(third).exists());
    assert_eq!(
        fs::read(f.dir().join(first).join(DATABASE)).unwrap(),
        corrupt
    );
    assert_eq!(
        fs::read(f.dir().join(second).join("keep")).unwrap(),
        b"private"
    );
    assert_eq!(fs::read(other.join("keep")).unwrap(), b"keep");
    assert!(pending.is_dir());
    assert_eq!(
        f.post("verify", Some(&manual), 200)["backup"]["kind"],
        "manual"
    );
    let final_state = s.read().unwrap();
    assert_eq!(final_state.owned.len(), KEEP);
    for generation in final_state.owned {
        assert_eq!(
            f.post("verify", Some(&generation.id), 200)["backup"]["kind"],
            "automatic"
        );
    }
}

#[test]
fn restored_copy_is_off_and_never_inherits_the_originals_ledger() {
    let f = Fixture::new();
    let s = reopen(&f);
    s.configure(true).unwrap();
    edit(&f);
    tick(&s, INTERVAL_MS, "created");
    let state = s.read().unwrap();
    let entry = &state.owned[0];
    let copy = f.root.join("restored");
    let request = json!({"projectPath":f.path(),"backupId":entry.id,"verificationTag":entry.tag,"destinationPath":copy});
    let response = restore::handle_restore(&serde_json::to_vec(&request).unwrap());
    assert!(response.starts_with("HTTP/1.1 200 "));
    let restored = Store::open(copy, s.root.clone()).unwrap();
    assert!(!restored.read().unwrap().enabled);
    assert_ne!(restored.key, s.key);
    assert!(s.read().unwrap().enabled);
}

#[test]
fn history_values_do_not_count_toward_the_five_retained_copies() {
    let f = Fixture::new();
    crate::tests::project_restore_tests::prepare_edited_project(&f.project, &f.root);
    let s = reopen(&f);
    s.configure(true).unwrap();
    for i in 1..=5 {
        edit(&f);
        tick(&s, i * INTERVAL_MS, "created");
    }
    let mut ledger = s.read().unwrap();
    let bad = f.dir().join(&ledger.owned[1].id);
    ledger.owned[1].tag = crate::backup::tests::incompatible_history_tag(&bad);
    s.save(&ledger).unwrap();
    edit(&f);
    tick(&s, 6 * INTERVAL_MS, "cleanup_warning");
    assert!(bad.join(DATABASE).is_file());
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), KEEP + 1);
    let retained = s.read().unwrap();
    assert_eq!(retained.owned.len(), KEEP);
    for entry in retained.owned {
        f.post("verify", Some(&entry.id), 200);
    }
}

#[test]
fn incompatible_history_never_displaces_a_known_good_generation() {
    let f = Fixture::new();
    let s = reopen(&f);
    s.configure(true).unwrap();
    for n in 1..=5 {
        edit(&f);
        tick(&s, n * INTERVAL_MS, "created");
    }
    let before = s.read().unwrap();
    crate::storage::open_project_database(
        &f.path().join(DATABASE),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE,
    )
    .unwrap()
    .execute_batch("CREATE TABLE translation_history(id INTEGER PRIMARY KEY)")
    .unwrap();
    edit(&f);
    assert_eq!(
        s.tick(&server(), 6 * INTERVAL_MS, write_new)
            .unwrap_err()
            .code,
        "invalid_backup"
    );
    assert_eq!(s.read().unwrap().last_success, before.last_success);
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), KEEP);
    for entry in before.owned {
        f.post("verify", Some(&entry.id), 200);
    }
}

#[test]
fn sixth_verified_copy_retires_only_the_oldest_owned_generation() {
    let f = Fixture::new();
    let s = reopen(&f);
    s.configure(true).unwrap();
    let foreign = f.backup();
    // Changing the type alone cannot enroll an untracked folder in retention.
    let file = f.dir().join(&foreign).join(MANIFEST);
    let mut manifest: Manifest = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    manifest.kind = "automatic".into();
    fs::write(&file, serde_json::to_vec(&manifest).unwrap()).unwrap();
    let mut ids = Vec::new();
    for n in 1..=6 {
        edit(&f);
        tick(&s, n * INTERVAL_MS, "created");
        ids.push(s.read().unwrap().owned[0].id.clone());
    }
    assert!(!f.dir().join(&ids[0]).exists());
    for id in &ids[1..] {
        assert!(f.dir().join(id).is_dir());
    }
    assert!(file.exists());
    assert_eq!(s.read().unwrap().owned.len(), KEEP);
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), KEEP + 1);
}

#[test]
fn corrupt_registry_and_competing_schedulers_fail_closed() {
    let f = Fixture::new();
    let s = reopen(&f);
    s.configure(true).unwrap();
    edit(&f);
    let guard = s.lock().unwrap();
    assert_eq!(
        reopen(&f).tick(&server(), 1, write_new).unwrap_err().code,
        "project_busy"
    );
    drop(guard);
    fs::write(s.file(), b"invalid").unwrap();
    assert_eq!(
        s.tick(&server(), 1, write_new).unwrap_err().code,
        "automatic_state_error"
    );
    assert_eq!(fs::read_dir(f.dir()).unwrap().count(), 0);
}
