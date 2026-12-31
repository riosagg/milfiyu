//! Offline recovery baseline for the current project format. Never copy a live DB.
use super::*;
use rusqlite::types::Value;

struct TestDirectory(PathBuf);

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn reopen(dir: &Path) -> ProjectRecord {
    open_project(OpenProjectRequest {
        project_path: dir.display().to_string(),
    })
    .expect("project should reopen through Core")
}

fn project_rows(dir: &Path, has_translation_history: bool) -> BTreeMap<String, Vec<Vec<Value>>> {
    let path = dir.join("project.db");
    let mut expected_tables = expected_project_tables();
    if has_translation_history {
        expected_tables.push("translation_history".into());
        expected_tables.sort();
    }
    assert_eq!(sqlite_table_names(&path), expected_tables);
    assert_eq!(sqlite_integrity_check(&path), "ok");
    let db =
        Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let mut foreign_keys = db.prepare("PRAGMA foreign_key_check").unwrap();
    assert!(!foreign_keys.exists([]).unwrap(), "broken foreign key");

    let mut tables = BTreeMap::new();
    // Include rowid because it breaks ties in display order. The table names
    // come from the test's fixed schema list, never from a supplied database.
    for table in expected_tables {
        let mut statement = db
            .prepare(&format!("SELECT rowid, * FROM {table} ORDER BY rowid"))
            .unwrap();
        let columns = statement.column_count();
        let rows = statement
            .query_map([], |row| (0..columns).map(|i| row.get(i)).collect())
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        tables.insert(table, rows);
    }
    tables
}

fn check_offline_restore(
    name: &str,
    has_translation_history: bool,
    prepare: impl FnOnce(&ProjectRecord, &Path),
    edit_copy: impl FnOnce(&ProjectRecord),
) {
    let path = unique_test_path(name);
    fs::create_dir(&path).expect("reserve a fresh temporary directory");
    let root = TestDirectory(path);
    let original = root.0.join("original");
    let restored = root.0.join("復元先");
    let project = create_project(CreateProjectRequest {
        project_path: original.display().to_string(),
        display_name: "復元試験".into(),
        source_language: "ja".into(),
        target_language: "en".into(),
    })
    .unwrap();
    prepare(&project, &root.0);
    let expected_segments = serde_json::to_value(all_test_segments(&project)).unwrap();
    let expected = project_rows(&original, has_translation_history);
    let db = fs::read(original.join("project.db")).unwrap();
    let meta = fs::read(original.join("project.meta.json")).unwrap();

    // All connections are closed. Reconstruct the five required directories
    // without bringing over exports, logs, or any previous backups.
    fs::create_dir(&restored).unwrap();
    create_required_dirs(&restored);
    for file in ["project.db", "project.meta.json"] {
        fs::copy(original.join(file), restored.join(file)).unwrap();
    }
    let offline = root.0.join("offline");
    fs::rename(&original, &offline).unwrap();
    let copy = reopen(&restored);
    assert_eq!(
        copy,
        ProjectRecord {
            project_path: restored.display().to_string(),
            ..project.clone()
        }
    );
    assert_eq!(project_rows(&restored, has_translation_history), expected);
    assert_eq!(
        serde_json::to_value(all_test_segments(&copy)).unwrap(),
        expected_segments
    );
    assert_eq!(fs::read(restored.join("project.meta.json")).unwrap(), meta);

    // Make both paths available for the write to detect accidental writes
    // through the old location, even when both copies have the same project ID.
    fs::rename(&offline, &original).unwrap();
    edit_copy(&copy);
    assert_ne!(project_rows(&restored, has_translation_history), expected);
    assert!(
        fs::read(original.join("project.db")).unwrap() == db,
        "original DB changed"
    );
    assert_eq!(fs::read(original.join("project.meta.json")).unwrap(), meta);
    assert_eq!(reopen(&original), project);
    assert_eq!(project_rows(&original, has_translation_history), expected);
}

#[test]
fn empty_project_remains_empty_after_editing_restored_copy() {
    check_offline_restore(
        "restore_empty",
        false,
        |_, _| {},
        |copy| {
            assert!(all_test_segments(copy).is_empty());
            let character = create_test_character(copy, "ユキ");
            let reopened = reopen(Path::new(&copy.project_path));
            let list = list_characters(CharacterListRequest {
                project_path: reopened.project_path,
            })
            .unwrap();
            assert_eq!(list.characters.len(), 1);
            assert_eq!(list.characters[0].id, character.id);
        },
    );
}

pub(crate) fn prepare_edited_project(project: &ProjectRecord, root: &Path) {
    let source = root.join("原稿.txt");
    fs::write(&source, "北門でまつ。\n灯りが見えた。\n出発しよう。\n").unwrap();
    import_txt(TxtImportRequest {
        project_path: project.project_path.clone(),
        source_file_path: source.display().to_string(),
        source_file_name: None,
        source_language: None,
        target_language: None,
        skip_empty_lines: true,
    })
    .unwrap();
    fs::remove_file(source).unwrap();
    let rows = all_test_segments(project);
    let first = &rows[0].id;
    let speaker = create_test_character(project, "ユキ");
    let listener = create_test_character(project, "アキ");
    create_relation(RelationCreateRequest {
        addressing: Some("先輩".into()),
        ..relation_create_request(project, &speaker.id, &listener.id)
    })
    .unwrap();
    create_glossary_term(GlossaryCreateRequest {
        target_term: Some("North Gate".into()),
        ..glossary_create_request(project, "北門")
    })
    .unwrap();
    update_segment(SegmentUpdateRequest {
        speaker_id: Some(Some(speaker.id)),
        listener_id: Some(Some(listener.id)),
        segment_type: Some("dialogue".into()),
        mapping_status: Some("manual_fixed".into()),
        ..segment_update_request(project, first)
    })
    .unwrap();
    update_segment_source_correction(source_correction_update_request(
        project,
        first,
        "北門で待つ。",
    ))
    .unwrap();
    update_translation(TranslationUpdateRequest {
        translated_text: Some(Some("I'll wait at the North Gate.".into())),
        translation_status: Some("manual_fixed".into()),
        ..translation_update_request(project, first)
    })
    .unwrap();
    reorder_segments(segment_reorder_request(
        project,
        vec![first.clone()],
        "move_down",
    ))
    .unwrap();
    let ordered = all_test_segments(project);
    for (scope, name, start, end) in [("chapter", "旅立ち", 0, 2), ("scene", "待ち合わせ", 1, 1)]
    {
        create_work_context(WorkContextCreateRequest {
            scope_type: scope.into(),
            start_segment_id: Some(ordered[start].id.clone()),
            end_segment_id: Some(ordered[end].id.clone()),
            ..work_context_create_request(project, name)
        })
        .unwrap();
    }
    save_export_preset(ExportPresetSaveRequest {
        project_path: project.project_path.clone(),
        preset_id: None,
        display_name: "校正用".into(),
        base_preset: "review_sheet".into(),
        column_name_overrides: BTreeMap::from([("sourceText".into(), "原文欄".into())]),
    })
    .unwrap();
}

#[test]
fn edited_project_restores_order_context_and_presets_without_source_file() {
    check_offline_restore("restore_edited", true, prepare_edited_project, |copy| {
        let rows = all_test_segments(copy);
        assert_eq!(
            rows.iter().map(|row| row.import_order).collect::<Vec<_>>(),
            [2, 1, 3]
        );
        let row = &rows[1];
        assert!(row.import_job_id.is_some());
        assert!(rows.iter().all(|r| r.import_job_id == row.import_job_id));
        assert_eq!(row.imported_source_text, "北門でまつ。");
        assert_eq!(row.effective_source_text, "北門で待つ。");
        assert_eq!(
            row.translated_text.as_deref(),
            Some("I'll wait at the North Gate.")
        );
        assert_eq!(row.translation_status, "manual_fixed");
        assert!(row.translation_revision > 0);
        assert_eq!(row.chapter_context_name.as_deref(), Some("旅立ち"));
        assert_eq!(row.scene_context_name.as_deref(), Some("待ち合わせ"));
        let relations = list_relations(RelationListRequest {
            project_path: copy.project_path.clone(),
        })
        .unwrap()
        .relations;
        assert_eq!(relations.len(), 1);
        let relation = &relations[0];
        assert_eq!(
            row.speaker_id.as_ref(),
            Some(&relation.speaker_character_id)
        );
        assert_eq!(
            row.listener_id.as_ref(),
            Some(&relation.listener_character_id)
        );
        assert_eq!(relation.addressing.as_deref(), Some("先輩"));
        let terms = list_glossary_terms(GlossaryListRequest {
            project_path: copy.project_path.clone(),
        })
        .unwrap()
        .glossary;
        assert_eq!(terms.len(), 1);
        assert_eq!(terms[0].source_term, "北門");
        assert_eq!(terms[0].target_term.as_deref(), Some("North Gate"));
        let presets = || {
            list_export_presets(ExportPresetListRequest {
                project_path: copy.project_path.clone(),
            })
            .unwrap()
            .presets
        };
        let saved = presets();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].column_name_overrides["sourceText"], "原文欄");

        update_translation(TranslationUpdateRequest {
            translated_text: Some(Some("Only in the restored copy.".into())),
            translation_status: Some("reviewed".into()),
            ..translation_update_request(copy, &row.id)
        })
        .unwrap();
        delete_export_preset(ExportPresetDeleteRequest {
            project_path: copy.project_path.clone(),
            preset_id: saved[0].preset_id.clone(),
        })
        .unwrap();
        let reopened = reopen(Path::new(&copy.project_path));
        let edited = &all_test_segments(&reopened)[1];
        assert_eq!(edited.id, row.id);
        assert_eq!(
            edited.translated_text.as_deref(),
            Some("Only in the restored copy.")
        );
        assert_eq!(edited.translation_status, "reviewed");
        assert!(presets().is_empty());
    });
}
