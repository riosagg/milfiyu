use super::*;
use crate::layers::translation::progress::Checkpoint;
use serde_json::{json, Value};

const RUN: &str = "ba381aba03c471d743d3dc10da34e608";

fn read(project: &ProjectRecord) -> Value {
    let response = handle_run_recovery(
        &serde_json::to_vec(&json!({"projectPath":project.project_path})).unwrap(),
    );
    assert!(response.starts_with("HTTP/1.1 200"));
    serde_json::from_str(response_body(&response)).unwrap()
}

fn execute(
    project: &ProjectRecord,
    id: &str,
    tracker: Checkpoint,
    output: &str,
) -> TranslationRunExecuteResponse {
    let (url, server) = start_test_openai_provider_capture(output.to_string());
    let response = execute_translation_run(TranslationRunExecuteRequest {
        progress: Some(tracker),
        ..translation_run_execute_request(
            project,
            TranslationRunPlanTarget::SegmentIds(vec![id.to_string()]),
            1,
            url,
        )
    })
    .unwrap();
    server.join().unwrap();
    response
}

#[test]
fn recovery_reopens_stopped_plan_and_retries_only_the_unsaved_rows() {
    let project = create_test_project("recovery_resume");
    let source = import_three_test_segments(&project, "recovery_resume");
    let rows = all_test_segments(&project);
    let initial = read(&project);
    assert_eq!(initial["runs"], json!([]));
    assert_eq!(initial["unfinishedIds"].as_array().unwrap().len(), 3);
    assert_eq!(
        sqlite_table_names(&Path::new(&project.project_path).join("project.db")),
        expected_project_tables()
    );
    let mut tracker = Checkpoint {
        run_id: RUN.into(),
        targets: Some(rows.iter().map(|r| (r.id.clone(), 0)).collect()),
        input_targets: Some(rows.iter().map(|r| (r.id.clone(), 0)).collect()),
    };
    let good = |n: usize| {
        json!({"translations":[{"segmentId":rows[n].id,"translatedText":"private translation"}]})
            .to_string()
    };
    let first = execute(&project, &rows[0].id, tracker.clone(), &good(0));
    assert_eq!(first.run_summary.saved_segments, 1);
    assert!(first.trace.persisted_run_metadata);
    let stopped = read(&project);
    assert_eq!(stopped["runs"][0]["saved"], 1);
    assert_eq!(stopped["runs"][0]["pending"], 2);
    assert!(!stopped.to_string().contains("private translation"));
    assert!(!stopped.to_string().contains("test-model"));
    tracker.targets = None;
    tracker.input_targets = None;
    let failed = execute(&project, &rows[1].id, tracker.clone(), "{}");
    assert_eq!(failed.run_summary.failed_batches, 1);
    let reopened = open_project(OpenProjectRequest {
        project_path: project.project_path.clone(),
    })
    .unwrap();
    let summary = read(&reopened);
    assert_eq!(summary["runs"][0]["failed"], 1);
    assert_eq!(
        summary["runs"][0]["remainingIds"],
        json!([rows[1].id, rows[2].id])
    );
    execute(&reopened, &rows[1].id, tracker.clone(), &good(1));
    assert_eq!(read(&project)["runs"][0]["saved"], 2);
    update_translation(TranslationUpdateRequest {
        translated_text: Some(Some("preserve".into())),
        translation_status: Some("reviewed".into()),
        ..translation_update_request(&project, &rows[2].id)
    })
    .unwrap();
    let result = read(&project);
    assert_eq!(result["runs"][0]["remainingIds"], json!([]));
    assert_eq!(result["runs"][0]["skipped"], 1);
    assert_eq!(result["unfinishedIds"], json!([]));
    assert!(tracker
        .claim(
            &project.project_path,
            &BTreeMap::from([(rows[2].id.clone(), 0)]),
            &BTreeMap::from([(rows[2].id.clone(), 0)]),
        )
        .is_err());
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn recovery_after_interruption_excludes_unknown_even_from_another_plan() {
    let project = create_test_project("recovery_unknown");
    let source = import_three_test_segments(&project, "recovery_unknown");
    let rows = all_test_segments(&project);
    let mut tracker = Checkpoint {
        run_id: RUN.into(),
        targets: Some(rows.iter().map(|r| (r.id.clone(), 0)).collect()),
        input_targets: Some(rows.iter().map(|r| (r.id.clone(), 0)).collect()),
    };
    let batch = BTreeMap::from([(rows[0].id.clone(), 0)]);
    tracker
        .claim(&project.project_path, &batch, &batch)
        .unwrap();
    // Simulate losing the process immediately after the durable pre-send commit.
    let after = read(&project);
    assert_eq!(after["runs"][0]["unknown"], json!([1]));
    assert_eq!(after["unfinishedIds"], json!([rows[1].id, rows[2].id]));
    assert_eq!(after["runs"][0]["remainingIds"], after["unfinishedIds"]);
    let plan = preview_translation_run_plan(run_plan_preview_request(
        &project,
        TranslationRunPlanTarget::Untranslated,
        5,
    ))
    .unwrap();
    assert_eq!(plan.run_plan.total_target_segments, 2);
    assert_eq!(plan.run_plan.excluded_counts_by_status["unknown"], 1);
    tracker.run_id = "b".repeat(32);
    assert_eq!(
        tracker
            .claim(&project.project_path, &batch, &batch)
            .unwrap_err()
            .status_code,
        409
    );
    tracker.run_id = RUN.into();
    tracker.targets = None;
    tracker.input_targets = None;
    assert_eq!(
        tracker
            .claim(&project.project_path, &batch, &batch)
            .unwrap_err()
            .status_code,
        409
    );
    assert_eq!(read(&project), after);
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn recovery_confirmation_only_resolves_the_explicit_run_and_does_not_duplicate_history() {
    let project = create_test_project("confirm_unknown");
    let source = import_three_test_segments(&project, "confirm_unknown");
    let rows = all_test_segments(&project);
    let id = &rows[0].id;
    let saved = update_translation(TranslationUpdateRequest {
        translated_text: Some(Some("same".into())),
        translation_status: Some("machine_translated".into()),
        ..translation_update_request(&project, id)
    })
    .unwrap();
    let rev = saved.translation_revision;
    let targets = BTreeMap::from([(id.clone(), rev), (rows[1].id.clone(), 0)]);
    let inputs = BTreeMap::from([(id.clone(), 0), (rows[1].id.clone(), 0)]);
    let tracker = Checkpoint {
        run_id: RUN.into(),
        targets: Some(targets.clone()),
        input_targets: Some(inputs.clone()),
    };
    tracker
        .claim(&project.project_path, &targets, &inputs)
        .unwrap();
    let save = |run: Option<&str>, expected: i64| {
        let mut fields = json!({"projectPath":project.project_path,"segmentId":id,
            "expectedRevision":expected,"expectedInputRevision":0,"translatedText":"same","translationStatus":"machine_translated"});
        if let Some(run) = run {
            fields["resolveUnknownRunId"] = json!(run);
        }
        handle_translation_update(&serde_json::to_vec(&fields).unwrap())
    };
    assert!(save(None, rev).starts_with("HTTP/1.1 200"));
    assert!(save(Some(&"c".repeat(32)), rev).starts_with("HTTP/1.1 409"));
    assert!(save(Some(RUN), 0).starts_with("HTTP/1.1 409"));
    assert_eq!(read(&project)["runs"][0]["unknown"], json!([1, 2]));
    assert!(save(Some(RUN), rev).starts_with("HTTP/1.1 200"));
    assert_eq!(first_segment(&project).translation_revision, rev);
    let after = read(&project);
    assert_eq!(after["runs"][0]["unknown"], json!([2]));
    assert_eq!(after["runs"][0]["skipped"], 1);
    assert!(save(Some(RUN), rev).starts_with("HTTP/1.1 409"));
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn recovery_does_not_commit_translation_when_progress_cannot_commit() {
    let project = create_test_project("recovery_atomic");
    let source = import_three_test_segments(&project, "recovery_atomic");
    let rows = all_test_segments(&project);
    let mut tracker = Checkpoint {
        run_id: RUN.into(),
        targets: Some(rows.iter().map(|r| (r.id.clone(), 0)).collect()),
        input_targets: Some(rows.iter().map(|r| (r.id.clone(), 0)).collect()),
    };
    tracker
        .claim(
            &project.project_path,
            &BTreeMap::from([(rows[0].id.clone(), 0)]),
            &BTreeMap::from([(rows[0].id.clone(), 0)]),
        )
        .unwrap();
    let db = Connection::open(Path::new(&project.project_path).join("project.db")).unwrap();
    db.execute_batch(
        "CREATE TRIGGER refuse BEFORE UPDATE ON translation_run_steps WHEN NEW.state='saved'
        BEGIN SELECT RAISE(ABORT,'test'); END;",
    )
    .unwrap();
    tracker.targets = None;
    tracker.input_targets = None;
    let result = execute(
        &project,
        &rows[1].id,
        tracker,
        &json!({"translations":[{"segmentId":rows[1].id,"translatedText":"not saved"}]})
            .to_string(),
    );
    assert_eq!(result.run_summary.saved_segments, 0);
    assert!(result.trace.persisted_run_metadata);
    assert!(!result.trace.persisted);
    assert_eq!(read(&project)["runs"][0]["unknown"], json!([1, 2]));
    assert_eq!(all_test_segments(&project)[1].translation_revision, 0);
    assert!(all_test_segments(&project)[1].translated_text.is_none());
    drop(db);
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn recovery_requires_authorization_and_rejects_provider_settings() {
    let response=route_raw_request("POST /api/projects/translation/run/recovery HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 2\r\n\r\n{}",
        &ServerConfig{port:0,token:"test-token".into(),mode:"development".into()});
    assert!(response.starts_with("HTTP/1.1 401"));
    assert!(
        handle_run_recovery(br#"{"projectPath":"test","provider":{}}"#).starts_with("HTTP/1.1 400")
    );
}
#[test]
fn segment_save_checks_both_versions_and_rolls_back_input_and_history() {
    let project = create_test_project("atomic_edit");
    let source = import_three_test_segments(&project, "atomic_edit");
    let row = first_segment(&project);
    let db = Connection::open(Path::new(&project.project_path).join("project.db")).unwrap();
    // Simulate a pre-input-revision project. A read alone must leave it unchanged.
    db.execute_batch("ALTER TABLE segments DROP COLUMN input_revision")
        .unwrap();
    assert_eq!(first_segment(&project).input_revision, 0);
    assert!(!layers::segments::has_input_revision(&db).unwrap());
    let save = |mut patch: Value, input: i64, rev: i64, status: u16| {
        patch["projectPath"] = json!(project.project_path);
        patch["segmentId"] = json!(row.id);
        patch["expectedRevision"] = json!(rev);
        patch["expectedInputRevision"] = json!(input);
        let response = handle_segment_save(&serde_json::to_vec(&patch).unwrap());
        assert!(
            response.starts_with(&format!("HTTP/1.1 {status}")),
            "{response}"
        );
        serde_json::from_str::<Value>(response_body(&response)).unwrap()
    };
    let edit = json!({"segmentType":"dialogue","speakerId":"char_a","correctedSourceText":"","translatedText":"saved","translationStatus":"manual_fixed"});
    db.execute_batch(
        "CREATE TRIGGER refuse BEFORE UPDATE OF translated_text ON segments
        BEGIN SELECT RAISE(ABORT,'test'); END;",
    )
    .unwrap();
    save(edit.clone(), 0, 0, 500);
    assert!(!layers::segments::has_input_revision(&db).unwrap());
    let before = first_segment(&project);
    assert_eq!(before.translation_revision, 0);
    assert_eq!(before.segment_type, row.segment_type);
    assert_eq!(before.source_text, row.source_text);
    db.execute_batch("DROP TRIGGER refuse").unwrap();
    let saved = save(edit.clone(), 0, 0, 200);
    assert_eq!(saved["segment"]["inputRevision"], 1);
    assert_eq!(saved["segment"]["translationRevision"], 1);
    assert_eq!(saved["segment"]["sourceText"], "");
    assert_eq!(save(edit, 1, 1, 200)["segment"]["inputRevision"], 1);
    let patch = json!({"speakerId":null,"correctedSourceText":null});
    assert_eq!(
        save(patch.clone(), 1, 0, 409)["error"],
        "translation_conflict"
    );
    assert_eq!(save(patch.clone(), 0, 1, 409)["error"], "segment_conflict");
    assert_eq!(
        first_segment(&project).speaker_id.as_deref(),
        Some("char_a")
    );
    let restored = save(patch, 1, 1, 200);
    assert_eq!(restored["segment"]["inputRevision"], 2);
    assert_eq!(restored["segment"]["sourceText"], row.source_text);
    assert!(restored["segment"]["speakerId"].is_null());
    assert_eq!(restored["segment"]["translationRevision"], 1);
    let stale = json!({"projectPath":project.project_path,"segmentId":row.id,"expectedInputRevision":1,"expectedRevision":1,"translatedText":"stale","translationStatus":"machine_translated"});
    assert!(
        handle_translation_update(&serde_json::to_vec(&stale).unwrap())
            .contains("segment_conflict")
    );
    assert_eq!(
        first_segment(&project).translated_text.as_deref(),
        Some("saved")
    );
    assert!(handle_segment_save(
        br#"{"projectPath":"fixture","segmentId":"fixture","expectedRevision":0}"#
    )
    .starts_with("HTTP/1.1 400"));
    let denied=route_raw_request("POST /api/projects/segments/save HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 2\r\n\r\n{}",
        &ServerConfig{port:0,token:"test-token".into(),mode:"development".into()});
    assert!(denied.starts_with("HTTP/1.1 401"));
    drop(db);
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn recovery_rejects_changed_inputs_and_preserves_uncertain_legacy_steps() {
    let project = create_test_project("changed_inputs");
    let source = import_three_test_segments(&project, "changed_inputs");
    let rows = all_test_segments(&project);
    let versions: BTreeMap<_, _> = rows.iter().map(|r| (r.id.clone(), 0)).collect();
    let mut run = Checkpoint {
        run_id: RUN.into(),
        targets: Some(versions.clone()),
        input_targets: Some(versions),
    };
    let batch = |n: usize| BTreeMap::from([(rows[n].id.clone(), 0)]);
    run.claim(&project.project_path, &batch(0), &batch(0))
        .unwrap();
    run.targets = None;
    run.input_targets = None;
    for row in rows.iter().take(2) {
        update_segment_source_correction(source_correction_update_request(
            &project, &row.id, "changed",
        ))
        .unwrap();
    }
    let result = read(&project);
    assert_eq!(result["runs"][0]["unknown"], json!([1]));
    assert_eq!(result["runs"][0]["remainingIds"], json!([rows[2].id]));
    let fresh = BTreeMap::from([(rows[1].id.clone(), 1)]);
    assert_eq!(
        run.claim(&project.project_path, &batch(1), &fresh)
            .unwrap_err()
            .status_code,
        409
    );
    let db = Connection::open(Path::new(&project.project_path).join("project.db")).unwrap();
    db.execute_batch("ALTER TABLE translation_run_steps DROP COLUMN input_revision")
        .unwrap();
    let legacy = read(&project);
    assert_eq!(legacy["runs"][0]["unknown"], json!([1]));
    assert_eq!(legacy["runs"][0]["remainingIds"], json!([]));
    assert_eq!(
        run.claim(&project.project_path, &batch(2), &batch(2))
            .unwrap_err()
            .status_code,
        409
    );
    drop(db);
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}
