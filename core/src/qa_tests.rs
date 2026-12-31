use super::*;
use crate::layers::qa::{self, CurrentQaRequest};

fn current_request(project: &ProjectRecord, extra: serde_json::Value) -> CurrentQaRequest {
    let mut body = extra;
    body["projectPath"] = project.project_path.clone().into();
    serde_json::from_value(body).expect("current QA request")
}

fn save_text(project: &ProjectRecord, id: &str, text: &str) {
    update_translation(TranslationUpdateRequest {
        translated_text: Some(Some(text.into())),
        translation_status: Some("machine_translated".into()),
        ..translation_update_request(project, id)
    })
    .unwrap();
}

#[test]
fn translation_qa_current_is_read_only_and_never_infers_free_form_rules() {
    let project = create_test_project("qa_explicit_only");
    import_three_test_segments(&project, "qa_explicit_only");
    let rows = all_test_segments(&project);
    create_work_context(WorkContextCreateRequest {
        narration_note: Some("子供向け。漢字を使わない。ですわ・拙者は禁止。".into()),
        ..work_context_create_request(&project, "no kanji")
    })
    .unwrap();
    save_text(&project, &rows[0].id, "漢字ですわ拙者");
    save_text(&project, &rows[1].id, "以前の訳文");
    update_translation(TranslationUpdateRequest {
        translation_status: Some("error".into()),
        ..translation_update_request(&project, &rows[1].id)
    })
    .unwrap();
    let db = PathBuf::from(&project.project_path).join("project.db");
    let before = fs::read(&db).unwrap();
    let free_form = qa::check_current(current_request(&project, serde_json::json!({}))).unwrap();
    assert_eq!(free_form.basis, "current_settings");
    assert_eq!(free_form.completion.available_count, 1);
    assert_eq!(free_form.completion.failed_count, 1);
    assert_eq!(free_form.completion.missing_count, 1);
    assert!(free_form.segments.iter().all(|s| s.findings.is_empty()));
    let explicit = qa::check_current(current_request(
        &project,
        serde_json::json!({"rules":{"forbidKanji":true}}),
    ))
    .unwrap();
    assert_eq!(explicit.segments[0].findings.len(), 1);
    assert_eq!(explicit.segments[0].findings[0].code, "forbidden_kanji");
    assert!(explicit.segments[1].findings.is_empty()); // Old text in error status is not checked.
    assert!(!explicit.trace.provider_called && !explicit.trace.persisted);
    assert_eq!(before, fs::read(&db).unwrap());
    let encoded = serde_json::to_value(explicit).unwrap();
    assert!(!encoded.to_string().contains("子供向け"));
    assert!(encoded["segments"][0].get("translatedText").is_none());
}

#[test]
fn translation_qa_terms_follow_actual_prompt_hits_and_include_flags() {
    let project = create_test_project("qa_prompt_hits");
    import_six_test_segments(&project, "qa_prompt_hits");
    let rows = all_test_segments(&project);
    for (source, target, status) in [
        ("alpha", Some("アルファ"), "confirmed"),
        ("beta", Some("ベータ"), "needs_review"),
        ("gamma", None, "confirmed"),
        ("delta", Some("デルタ"), "manual_fixed"),
    ] {
        create_glossary_term(GlossaryCreateRequest {
            target_term: target.map(str::to_string),
            status: status.into(),
            ..glossary_create_request(&project, source)
        })
        .unwrap();
    }
    for (context, glossary, check, expected) in [
        (true, true, true, 1),
        (true, false, true, 0),
        (false, true, true, 0),
        (true, true, false, 0),
    ] {
        let content = serde_json::json!({"translations":[{"segmentId":rows[0].id,"translatedText":"別訳"},{"segmentId":rows[2].id,"translatedText":"べつやく"}]}).to_string();
        let (url, server) = start_test_openai_provider_capture(content);
        let response =
            run_provider_translation_preview_batch(ProviderTranslationPreviewBatchRequest {
                use_context_preview: context,
                include_glossary: glossary,
                surrounding_after: 3,
                qa_rules: QaRules {
                    forbid_kanji: false,
                    check_mandatory_terms: check,
                },
                ..provider_translation_batch_request(
                    &project,
                    vec![rows[0].id.clone(), rows[2].id.clone()],
                    url,
                )
            })
            .unwrap();
        server.join().unwrap();
        assert_eq!(response.qa.basis, "execution_request");
        assert_eq!(response.qa.segments[0].checked_term_count, expected);
        assert_eq!(response.qa.segments[0].findings.len(), expected);
        assert_eq!(response.qa.segments[1].checked_term_count, 0); // Note-only; other/surrounding hits never forced.
        assert_eq!(response.qa.completion.status, "complete"); // Quality finding does not mean missing output.
        if expected == 1 {
            assert_eq!(
                response.qa.segments[0].findings[0].target_term.as_deref(),
                Some("アルファ")
            );
        }
    }
    // Select the weak and manual-fixed hits themselves; surrounding-only
    // exclusions above cannot substitute for this independent priority check.
    let content = serde_json::json!({"translations":[
        {"segmentId":rows[1].id,"translatedText":"別訳"},
        {"segmentId":rows[3].id,"translatedText":"別訳"}
    ]})
    .to_string();
    let (url, server) = start_test_openai_provider_capture(content);
    let response = run_provider_translation_preview_batch(ProviderTranslationPreviewBatchRequest {
        include_unconfirmed_context: true,
        ..provider_translation_batch_request(
            &project,
            vec![rows[1].id.clone(), rows[3].id.clone()],
            url,
        )
    })
    .unwrap();
    server.join().unwrap();
    assert_eq!(response.qa.segments[0].checked_term_count, 0); // Direct weak registration is still optional.
    assert!(response.qa.segments[0].findings.is_empty());
    assert_eq!(response.qa.segments[1].checked_term_count, 1);
    assert_eq!(
        response.qa.segments[1].findings[0].target_term.as_deref(),
        Some("デルタ")
    );
}

// Change registration only after receiving the actual provider request, before
// answering it. An implementation that rebuilds current context after the call fails.
#[test]
fn translation_qa_execution_uses_frozen_terms_while_current_recheck_uses_new_terms() {
    for canonical in [false, true] {
        let project = create_test_project("qa_frozen_inflight");
        import_three_test_segments(&project, "qa_frozen_inflight");
        let row = first_segment(&project);
        let term = create_glossary_term(GlossaryCreateRequest {
            target_term: Some("旧語".into()),
            ..glossary_create_request(&project, "alpha")
        })
        .unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        let (captured_tx, captured_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let id = row.id.clone();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let request =
                read_http_request_bytes_with_timeout(&mut stream, Duration::from_secs(5)).unwrap();
            captured_tx
                .send(String::from_utf8(request).unwrap())
                .unwrap();
            release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            let content =
                serde_json::json!({"translations":[{"segmentId":id,"translatedText":"旧語"}]})
                    .to_string();
            let body = serde_json::json!({"choices":[{"message":{"content":content}}]}).to_string();
            write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
        });
        let mut request = provider_translation_request(&project, vec![row.id.clone()], url);
        if canonical {
            request.qa_config = Some(canonical_config(
                serde_json::json!([{"id":"frozen-terms","checker":"mandatory_terms"}]),
                serde_json::json!([{"ruleId":"frozen-terms","scope":{"type":"segments","segmentIds":[row.id]}}]),
            ));
        }
        let caller = std::thread::spawn(move || run_provider_translation_preview(request).unwrap());
        let capture = captured_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(capture.contains("旧語"));
        let update = handle_glossary_update(&serde_json::to_vec(&serde_json::json!({"projectPath":project.project_path,"glossaryTermId":term.id,"targetTerm":"新語"})).unwrap());
        assert!(update.starts_with("HTTP/1.1 200"));
        release_tx.send(()).unwrap();
        let response = caller.join().unwrap();
        server.join().unwrap();
        assert_eq!(response.qa.segments[0].checked_term_count, 1);
        assert!(response.qa.segments[0].findings.is_empty());
        save_text(&project, &row.id, "旧語");
        let before = fs::read(PathBuf::from(&project.project_path).join("project.db")).unwrap();
        let recheck = qa::check_current(current_request(
        &project,
        if canonical { serde_json::json!({"segmentIds":[row.id],"qaConfig":{"rules":[{"id":"current-terms","checker":"mandatory_terms"}],"applications":[{"ruleId":"current-terms","scope":{"type":"targets"}}]}}) } else { serde_json::json!({"segmentIds":[row.id]}) },
    ))
    .unwrap();
        assert_eq!(recheck.basis, "current_settings");
        assert_eq!(
            recheck.segments[0].findings[0].target_term.as_deref(),
            Some("新語")
        );
        assert_eq!(
            before,
            fs::read(PathBuf::from(&project.project_path).join("project.db")).unwrap()
        );
    }
}

#[test]
fn translation_qa_run_preserves_failed_pending_and_saved_scopes() {
    let project = create_test_project("qa_run_scopes");
    import_six_test_segments(&project, "qa_run_scopes");
    let rows = all_test_segments(&project);
    save_text(&project, &rows[0].id, "古い訳文");
    let (url, server) = start_test_openai_provider("invalid JSON".into());
    let result = execute_translation_run(TranslationRunExecuteRequest {
        stop_on_first_error: true,
        ..translation_run_execute_request(
            &project,
            TranslationRunPlanTarget::SegmentIds(rows.iter().map(|r| r.id.clone()).collect()),
            2,
            url,
        )
    })
    .unwrap();
    server.join().unwrap();
    assert_eq!(result.qa.completion.expected_count, 6);
    assert_eq!(result.qa.completion.failed_count, 2);
    assert_eq!(result.qa.completion.pending_count, 4);
    assert_eq!(result.qa.completion.available_count, 0);
    assert_eq!(result.qa.completion.missing_count, 0);
    assert_eq!(result.qa.completion.status, "incomplete");
    assert!(result.qa.segments.iter().all(|r| r.findings.is_empty()));

    let content =
        serde_json::json!({"translations":[{"segmentId":rows[2].id,"translatedText":"漢字"}]})
            .to_string();
    let (url, server) = start_test_openai_provider(content);
    let result = execute_translation_run(TranslationRunExecuteRequest {
        qa_rules: QaRules {
            forbid_kanji: true,
            check_mandatory_terms: false,
        },
        ..translation_run_execute_request(
            &project,
            TranslationRunPlanTarget::SegmentIds(vec![rows[2].id.clone()]),
            1,
            url,
        )
    })
    .unwrap();
    server.join().unwrap();
    assert_eq!(result.qa.stage, "saved_run");
    assert_eq!(result.qa.completion.expected_count, 1); // Intentional subset, not all six.
    assert_eq!(result.qa.completion.status, "complete");
    assert_eq!(result.qa.segments[0].findings[0].code, "forbidden_kanji");
    assert_eq!(
        all_test_segments(&project)[2].translation_status,
        "machine_translated"
    ); // QA never changes the save decision.
}

#[test]
fn translation_qa_current_validates_auth_rules_targets_and_limits() {
    let project = create_test_project("qa_boundary");
    import_three_test_segments(&project, "qa_boundary");
    let row = first_segment(&project);
    let valid = serde_json::json!({"projectPath":project.project_path});
    for bad in [
        serde_json::json!({"rules":{"forbidKanji":"true"}}),
        serde_json::json!({"rules":{"unknown":true}}),
        serde_json::json!({"basis":"execution_request"}),
        serde_json::json!({"segmentIds":[]}),
        serde_json::json!({"segmentIds":[row.id,row.id]}),
    ] {
        let mut body = bad;
        body["projectPath"] = project.project_path.clone().into();
        let response = handle_translation_qa(&serde_json::to_vec(&body).unwrap());
        assert!(response.starts_with("HTTP/1.1 400"), "{response}");
    }
    let body = serde_json::json!({"projectPath":project.project_path,"segmentIds":["not-here"]});
    assert!(handle_translation_qa(&serde_json::to_vec(&body).unwrap()).starts_with("HTTP/1.1 404"));
    let config = ServerConfig {
        port: 4517,
        token: "fixture-token".into(),
        mode: "development".into(),
    };
    let body = valid.to_string();
    let unauthorized = format!(
        "POST /api/projects/translation/qa HTTP/1.1\r\nContent-Length: {}\r\n\r\n{}",
        body.len(),
        body
    );
    assert!(route_raw_request(&unauthorized, &config).starts_with("HTTP/1.1 401"));
    let authorized = format!("POST /api/projects/translation/qa HTTP/1.1\r\nAuthorization: Bearer fixture-token\r\nContent-Length: {}\r\n\r\n{}",body.len(),body);
    assert!(route_raw_request(&authorized, &config).starts_with("HTTP/1.1 200"));
    assert!(!is_write_request("POST", "/api/projects/translation/qa"));
    let large = create_test_project("qa_large_target");
    import_numbered_test_segments(&large, "qa_large_target", 501);
    assert_eq!(
        qa::check_current(current_request(&large, serde_json::json!({})))
            .unwrap_err()
            .code,
        "qa_target_limit"
    );
    let selected = first_segment(&large);
    assert_eq!(
        qa::check_current(current_request(
            &large,
            serde_json::json!({"segmentIds":[selected.id]})
        ))
        .unwrap()
        .completion
        .expected_count,
        1
    );
}

#[test]
fn translation_qa_current_handles_151_rows_and_current_display_order() {
    let project = create_test_project("qa_current_151");
    import_numbered_test_segments(&project, "qa_current_151", 151);
    let rows = list_segments(SegmentListRequest {
        project_path: project.project_path.clone(),
        limit: 500,
        offset: 0,
        filters: None,
    })
    .unwrap()
    .segments;
    assert_eq!(
        rows.len(),
        151,
        "The fixture must cover every page, not the legacy 100-row helper"
    );
    let db_path = PathBuf::from(&project.project_path).join("project.db");
    let mut connection = Connection::open(&db_path).unwrap();
    let tx = connection.transaction().unwrap();
    for (index, row) in rows.iter().enumerate() {
        let failed = (140..145).contains(&index);
        tx.execute(
            "UPDATE segments SET translated_text=?1,translation_status=?2 WHERE id=?3",
            params![
                if failed {
                    None
                } else {
                    Some("synthetic translation")
                },
                if failed {
                    "error"
                } else {
                    "machine_translated"
                },
                row.id
            ],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    drop(connection);
    let before = fs::read(&db_path).unwrap();
    let result = qa::check_current(current_request(&project, serde_json::json!({}))).unwrap();
    assert_eq!(result.completion.expected_count, 151);
    assert_eq!(result.completion.available_count, 146);
    assert_eq!(result.completion.failed_count, 5);
    assert_eq!(result.completion.missing_count, 0);
    assert_eq!(before, fs::read(&db_path).unwrap());
    reorder_segments(segment_reorder_request(
        &project,
        vec![rows[0].id.clone()],
        "move_down",
    ))
    .unwrap();
    let subset = qa::check_current(current_request(
        &project,
        serde_json::json!({"segmentIds":[rows[0].id]}),
    ))
    .unwrap();
    assert_eq!(subset.completion.expected_count, 1);
    assert_eq!(subset.segments[0].display_order_number, Some(2));
    assert_eq!(subset.completion.status, "complete");
}

// Both the old and the new registration/translation pair are valid. Interleave
// an atomic writer between QA's translation read and its real context read.
#[test]
fn translation_qa_current_rejects_mixed_database_versions() {
    for canonical in [false, true] {
        let project = create_test_project("qa_mixed_versions");
        import_three_test_segments(&project, "qa_mixed_versions");
        let row = first_segment(&project);
        let term = create_glossary_term(GlossaryCreateRequest {
            target_term: Some("旧語".into()),
            ..glossary_create_request(&project, "alpha")
        })
        .unwrap();
        save_text(&project, &row.id, "旧語");
        let result = qa::check_current_with_preview(
            current_request(
                &project,
                if canonical {
                    serde_json::json!({"segmentIds":[row.id],"qaConfig":{"rules":[{"id":"terms","checker":"mandatory_terms"}],"applications":[{"ruleId":"terms","scope":{"type":"targets"}}]}})
                } else {
                    serde_json::json!({"segmentIds":[row.id]})
                },
            ),
            |request| {
                let mut writer =
                    Connection::open(PathBuf::from(&project.project_path).join("project.db"))
                        .unwrap();
                let tx = writer.transaction().unwrap();
                tx.execute(
                    "UPDATE glossary_terms SET target_term='新語' WHERE id=?1",
                    params![term.id],
                )
                .unwrap();
                tx.execute(
                    "UPDATE segments SET translated_text='新語' WHERE id=?1",
                    params![row.id],
                )
                .unwrap();
                tx.commit().unwrap();
                build_context_preview(request)
            },
        );
        let error =
            result.expect_err("mixed snapshots must not produce a false missing-term finding");
        assert_eq!(error.code, "qa_state_changed");
        let retry = qa::check_current(current_request(
        &project,
        if canonical { serde_json::json!({"segmentIds":[row.id],"qaConfig":{"rules":[{"id":"terms","checker":"mandatory_terms"}],"applications":[{"ruleId":"terms","scope":{"type":"targets"}}]}}) } else { serde_json::json!({"segmentIds":[row.id]}) },
    ))
    .unwrap();
        assert!(retry.segments[0].findings.is_empty());
    }
}

#[test]
fn translation_qa_run_separates_partial_save_protection_and_pending() {
    let project = create_test_project("qa_partial_save");
    import_six_test_segments(&project, "qa_partial_save");
    let rows = all_test_segments(&project);
    let connection =
        Connection::open(PathBuf::from(&project.project_path).join("project.db")).unwrap();
    connection
        .execute_batch(&format!(
            "CREATE TRIGGER qa_test_save_failure BEFORE UPDATE ON segments
         WHEN NEW.id='{}' AND NEW.translation_status='machine_translated'
         BEGIN SELECT RAISE(FAIL, 'synthetic save failure'); END;",
            rows[1].id
        ))
        .unwrap();
    drop(connection);
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    let (captured_tx, captured_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let translations: Vec<_> = rows[..3]
        .iter()
        .map(|row| {
            serde_json::json!({
                "segmentId":row.id,"translatedText":"漢字"
            })
        })
        .collect();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        read_http_request_bytes_with_timeout(&mut stream, Duration::from_secs(10)).unwrap();
        captured_tx.send(()).unwrap();
        release_rx.recv_timeout(Duration::from_secs(10)).unwrap();
        let content = serde_json::json!({"translations":translations}).to_string();
        let body = serde_json::json!({"choices":[{"message":{"content":content}}]}).to_string();
        write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
    });
    let request = TranslationRunExecuteRequest {
        stop_on_first_error: true,
        qa_rules: QaRules::default(),
        qa_config: Some(
            QaRules {
                forbid_kanji: true,
                check_mandatory_terms: false,
            }
            .configuration(),
        ),
        ..translation_run_execute_request(
            &project,
            TranslationRunPlanTarget::SegmentIds(rows.iter().map(|r| r.id.clone()).collect()),
            3,
            url,
        )
    };
    let caller = std::thread::spawn(move || execute_translation_run(request).unwrap());
    captured_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    update_translation(TranslationUpdateRequest {
        translated_text: Some(Some("手動の保護訳".into())),
        translation_status: Some("manual_fixed".into()),
        ..translation_update_request(&project, &rows[2].id)
    })
    .unwrap();
    release_tx.send(()).unwrap();
    let result = caller.join().unwrap();
    server.join().unwrap();
    let c = &result.qa.completion;
    assert_eq!(
        (
            c.expected_count,
            c.available_count,
            c.failed_count,
            c.skipped_count,
            c.pending_count
        ),
        (6, 1, 1, 1, 3)
    );
    assert_eq!(c.status, "incomplete");
    assert_eq!(
        result
            .qa
            .segments
            .iter()
            .map(|r| r.state)
            .collect::<Vec<_>>(),
        vec![
            "available",
            "failed",
            "skipped",
            "pending",
            "pending",
            "pending"
        ]
    );
    assert_eq!(result.qa.segments[0].findings[0].code, "forbidden_kanji");
    assert!(result.qa.segments[1..]
        .iter()
        .all(|r| r.findings.is_empty()));
    let saved = all_test_segments(&project);
    assert_eq!(saved[0].translated_text.as_deref(), Some("漢字")); // QA cannot refuse a valid save.
    assert!(saved[1].translated_text.is_none());
    assert_eq!(saved[2].translated_text.as_deref(), Some("手動の保護訳"));
    assert_eq!(saved[2].translation_status, "manual_fixed");
    assert!(saved[3..]
        .iter()
        .all(|r| r.translation_status == "untranslated"));
}

fn canonical_config(
    rules: serde_json::Value,
    applications: serde_json::Value,
) -> qa::QaConfiguration {
    serde_json::from_value(serde_json::json!({"rules":rules,"applications":applications})).unwrap()
}

#[test]
fn translation_qa_names_respect_independent_surname_occurrences_in_both_languages() {
    let project = create_test_project("names_overlap");
    let source = import_three_test_segments(&project, "names_overlap");
    let rows = all_test_segments(&project);
    for (name, translation) in [
        ("小林", "Kobayashi"),
        ("林", "Hayashi"),
        ("Kobayashi", "小林"),
        ("Hayashi", "林"),
    ] {
        create_character(CharacterCreateRequest {
            target_name: Some(translation.into()),
            status: "manual_fixed".into(),
            ..character_create_request(&project, name)
        })
        .unwrap();
    }
    for (row, (text, translated)) in rows.iter().zip([
        ("小林が来た。", "Kobayashi arrived."),
        ("小林と林が来た。", "Kobayashi arrived."),
        ("Kobayashi and Hayashi arrived.", "小林が来た。"),
    ]) {
        update_segment_source_correction(source_correction_update_request(&project, &row.id, text))
            .unwrap();
        save_text(&project, &row.id, translated);
    }
    let config = serde_json::json!({"rules":[{"id":"names","checker":"character_names","parameters":{}}],
        "applications":[{"ruleId":"names","scope":{"type":"targets"}}]});
    let report = qa::check_current(current_request(
        &project,
        serde_json::json!({"qaConfig":config}),
    ))
    .unwrap();
    assert!(report.segments[0].findings.is_empty());
    for i in [1, 2] {
        assert_eq!(report.segments[i].findings.len(), 1);
        assert_eq!(
            report.segments[i].findings[0].code,
            "missing_character_name"
        );
    }
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn translation_qa_names_distinguish_conflict_omission_alias_and_speaker_only() {
    let project = create_test_project("qa_names");
    import_six_test_segments(&project, "qa_names");
    let rows = all_test_segments(&project);
    let person = create_character(CharacterCreateRequest {
        target_name: Some("アリス".into()),
        aliases: vec!["beta".into(), "delta".into()],
        status: "manual_fixed".into(),
        ..character_create_request(&project, "alpha")
    })
    .unwrap();
    create_character(CharacterCreateRequest {
        target_name: Some("仮名".into()),
        status: "needs_review".into(),
        ..character_create_request(&project, "epsilon")
    })
    .unwrap();
    update_segment(SegmentUpdateRequest {
        speaker_id: Some(Some(person.id)),
        ..segment_update_request(&project, &rows[2].id)
    })
    .unwrap();
    update_segment_source_correction(source_correction_update_request(
        &project,
        &rows[5].id,
        "alpha appears",
    ))
    .unwrap();
    for (source, target, status) in [
        ("alpha", "別訳", "confirmed"),
        ("beta", "アリス", "manual_fixed"),
        ("delta", "仮訳", "needs_review"),
    ] {
        create_glossary_term(GlossaryCreateRequest {
            target_term: Some(target.into()),
            status: status.into(),
            ..glossary_create_request(&project, source)
        })
        .unwrap();
    }
    let preview =
        build_context_preview(context_preview_request(&project, vec![rows[0].id.clone()])).unwrap();
    assert_eq!(preview.name_conflicts.len(), 1);
    assert_eq!(
        preview.name_conflicts[0].glossary_target.as_deref(),
        Some("別訳")
    );
    let preview =
        build_context_preview(context_preview_request(&project, vec![rows[1].id.clone()])).unwrap();
    assert!(preview.name_conflicts.is_empty()); // alpha is only a neighbor
    for (row, text) in rows
        .iter()
        .zip(["別訳", "beta", "地の文", "アリちゃん", "まだ", "アリス"])
    {
        save_text(&project, &row.id, text);
    }
    let config = serde_json::json!({"rules":[{"id":"name","checker":"character_names","parameters":{"allowedAliases":[["アリス","アリちゃん"]]}}],
        "applications":[{"ruleId":"name","scope":{"type":"targets"}}]});
    let db = PathBuf::from(&project.project_path).join("project.db");
    let before = fs::read(&db).unwrap();
    let report = qa::check_current(current_request(
        &project,
        serde_json::json!({"qaConfig":config}),
    ))
    .unwrap();
    let result = &report.segments;
    assert_eq!(result[0].findings.len(), 1);
    assert_eq!(result[0].findings[0].code, "character_glossary_conflict");
    assert_eq!(result[1].findings[0].code, "missing_character_name");
    assert_eq!(result[3].rule_results[0].status, "checked");
    assert!(result[3].findings.is_empty());
    for i in [2, 4] {
        assert_eq!(result[i].rule_results[0].reason, Some("no_character_names"));
        assert!(result[i].findings.is_empty());
    }
    assert_eq!(result[5].findings[0].code, "character_glossary_conflict");
    assert!(result.iter().all(|r| r.checked_term_count == 0));
    assert_eq!(before, fs::read(&db).unwrap());
}

#[test]
fn translation_qa_names_check_only_sent_locks_and_never_send_qa_aliases() {
    let project = create_test_project("qa_names_provider");
    import_three_test_segments(&project, "qa_names_provider");
    let rows = all_test_segments(&project);
    create_character(CharacterCreateRequest {
        target_name: Some("Alice".into()),
        ..character_create_request(&project, "alpha")
    })
    .unwrap();
    create_glossary_term(GlossaryCreateRequest {
        target_term: Some("Other".into()),
        status: "confirmed".into(),
        ..glossary_create_request(&project, "alpha")
    })
    .unwrap();
    for (characters, glossary, expected) in [
        (true, true, Some("character_glossary_conflict")),
        (true, false, Some("missing_character_name")),
        (false, true, None),
    ] {
        let config = canonical_config(
            serde_json::json!([{"id":"names","checker":"character_names","parameters":{"allowedAliases":[["Alice","QA_ONLY_ALIAS"]]}}]),
            serde_json::json!([{"ruleId":"names","scope":{"type":"targets"}}]),
        );
        let content=serde_json::json!({"translations":[{"segmentId":rows[0].id,"translatedText":"No name"}]}).to_string();
        let (url, server) = start_test_openai_provider_capture(content);
        let response =
            run_provider_translation_preview_batch(ProviderTranslationPreviewBatchRequest {
                include_characters: characters,
                include_glossary: glossary,
                qa_config: Some(config),
                ..provider_translation_batch_request(&project, vec![rows[0].id.clone()], url)
            })
            .unwrap();
        let sent = server.join().unwrap();
        assert!(!sent.contains("QA_ONLY_ALIAS") && !sent.contains("nameConflicts"));
        assert_eq!(
            response.qa.segments[0].findings.first().map(|f| f.code),
            expected
        );
    }
}

#[test]
fn translation_qa_scope_checks_reject_linked_project_files() {
    let project = create_test_project("qa_link_guard");
    import_three_test_segments(&project, "qa_link_guard");
    let rows = all_test_segments(&project);
    let config = canonical_config(
        serde_json::json!([{"id":"script","checker":"forbid_kanji"}]),
        serde_json::json!([{
            "ruleId":"script","scope":{"type":"segments","segmentIds":[rows[0].id]}
        }]),
    );
    let check = || qa::validate_project_configuration(&project.project_path, &config);
    check().unwrap();
    let folder = PathBuf::from(&project.project_path);
    let db = folder.join("project.db");
    let before = fs::read(&db).unwrap();
    let alias = unique_test_path("qa_db_alias");
    fs::hard_link(&db, &alias).unwrap();
    let error = check().unwrap_err();
    assert_eq!(error.code, "invalid_project_db");
    assert!(!error.message.contains(&project.project_path));
    fs::remove_file(alias).unwrap();
    check().unwrap();
    assert_eq!(fs::read(&db).unwrap(), before);
    fs::remove_dir_all(folder).unwrap();
}

#[test]
fn translation_qa_rechecks_project_files_for_scopes_and_current_results() {
    let project = create_test_project("qa_project_files");
    import_three_test_segments(&project, "qa_project_files");
    let row = first_segment(&project);
    let config = canonical_config(
        serde_json::json!([{"id":"terms","checker":"mandatory_terms"}]),
        serde_json::json!([{"ruleId":"terms","scope":{"type":"segments","segmentIds":[row.id]}}]),
    );
    let dir = Path::new(&project.project_path);
    let outside = write_test_source_file("qa_companion", b"unchanged");
    let link = dir.join("project.db-shm");
    fs::hard_link(&outside, &link).unwrap();
    let error = qa::validate_project_configuration(&project.project_path, &config).unwrap_err();
    assert_eq!(error.code, "invalid_project_db");
    fs::remove_file(&link).unwrap();

    // A new companion between the target read and final version check must
    // also stop QA, even when the database contents have not changed.
    let request = || current_request(&project, serde_json::json!({"qaConfig":config}));
    let result = qa::check_current_with_preview(request(), |input| {
        let preview = build_context_preview(input)?;
        fs::hard_link(&outside, &link).unwrap();
        Ok(preview)
    });
    assert_eq!(result.unwrap_err().code, "invalid_project_db");
    assert_eq!(fs::read(&outside).unwrap(), b"unchanged");
    fs::remove_file(link).unwrap();
    fs::remove_file(outside).unwrap();
    assert_eq!(qa::check_current(request()).unwrap().segments.len(), 3);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn translation_qa_config_scopes_are_per_segment_and_read_only() {
    let project = create_test_project("qa_generic_scopes");
    import_three_test_segments(&project, "qa_generic_scopes");
    let rows = all_test_segments(&project);
    for source in ["alpha", "beta"] {
        create_glossary_term(GlossaryCreateRequest {
            target_term: Some("必須訳語".into()),
            ..glossary_create_request(&project, source)
        })
        .unwrap();
    }
    for row in &rows {
        save_text(&project, &row.id, "漢字");
    }
    let config = canonical_config(
        serde_json::json!([
            {"id":"script","checker":"forbid_kanji"}, {"id":"terms","checker":"mandatory_terms"}
        ]),
        serde_json::json!([
            {"ruleId":"script","scope":{"type":"segments","segmentIds":[rows[0].id]}},
            {"ruleId":"terms","scope":{"type":"segments","segmentIds":[rows[1].id]}}
        ]),
    );
    let before = fs::read(PathBuf::from(&project.project_path).join("project.db")).unwrap();
    let result = qa::check_current(current_request(
        &project,
        serde_json::json!({"qaConfig":config}),
    ))
    .unwrap();
    assert_eq!(result.segments[0].findings[0].code, "forbidden_kanji");
    assert_eq!(result.segments[0].findings.len(), 1); // Do not force alpha's term here.
    assert_eq!(
        result.segments[0].rule_results[1].reason,
        Some("outside_scope")
    );
    assert_eq!(result.segments[1].findings[0].code, "missing_required_term");
    assert_eq!(result.segments[1].findings.len(), 1); // Kanji remains allowed in this row.
    assert!(result.segments[2].findings.is_empty());
    assert!(result.segments[2]
        .rule_results
        .iter()
        .all(|r| r.status == "not_applicable"));
    assert_eq!(result.completion.status, "complete"); // Completion is not quality acceptance.
    assert_eq!(
        before,
        fs::read(PathBuf::from(&project.project_path).join("project.db")).unwrap()
    );
    let empty = qa::check_current(current_request(
        &project,
        serde_json::json!({"qaConfig":{"rules":[],"applications":[]}}),
    ))
    .unwrap();
    assert!(empty
        .segments
        .iter()
        .all(|r| r.findings.is_empty() && r.rule_results.is_empty() && r.checked_term_count == 0));
}

#[test]
fn translation_qa_config_reports_capability_scope_and_availability_separately() {
    let project = create_test_project("qa_capability");
    import_three_test_segments(&project, "qa_capability");
    let rows = all_test_segments(&project);
    save_text(&project, &rows[0].id, "ですわ 拙者 漢字");
    let config = canonical_config(
        serde_json::json!([
            {"id":"voice","checker":"custom_voice"},{"id":"terms","checker":"mandatory_terms"},{"id":"unbound","checker":"forbid_kanji"}
        ]),
        serde_json::json!([
            {"ruleId":"voice","scope":{"type":"targets"}},{"ruleId":"terms","scope":{"type":"targets"}}
        ]),
    );
    let r = qa::check_current(current_request(
        &project,
        serde_json::json!({"qaConfig":config}),
    ))
    .unwrap();
    assert!(r.segments[0].findings.is_empty());
    assert_eq!(r.segments[0].rule_results[0].status, "unsupported");
    assert_eq!(
        r.segments[0].rule_results[1].reason,
        Some("no_applied_terms")
    );
    assert_eq!(r.segments[0].rule_results[2].reason, Some("outside_scope"));
    assert_eq!(r.segments[1].rule_results[0].status, "not_checked");
    assert_eq!(
        r.segments[1].rule_results[0].reason,
        Some("translation_unavailable")
    );
}

#[test]
fn translation_qa_config_boundary_and_catalog_are_strict_and_authenticated() {
    let project = create_test_project("qa_config_boundary");
    import_three_test_segments(&project, "qa_config_boundary");
    for config in [
        serde_json::json!({"rules":[],"applications":[],"unknown":true}),
        serde_json::json!({"rules":[{"id":"x","checker":"forbid_kanji","parameters":{"forbid":true}}],"applications":[]}),
        serde_json::json!({"rules":[{"id":"x","checker":"forbid_kanji"},{"id":"x","checker":"mandatory_terms"}],"applications":[]}),
        serde_json::json!({"rules":[],"applications":[{"ruleId":"missing","scope":{"type":"targets"}}]}),
        serde_json::json!({"rules":[{"id":"x","checker":"forbid_kanji"}],"applications":[{"ruleId":"x","scope":{"type":"segments","segmentIds":[]}}]}),
    ] {
        assert!(handle_translation_qa(
            &serde_json::to_vec(
                &serde_json::json!({"projectPath":project.project_path,"qaConfig":config})
            )
            .unwrap()
        )
        .starts_with("HTTP/1.1 400"));
    }
    for key in ["rules", "qaConfig"] {
        let mut body = serde_json::json!({"projectPath":project.project_path});
        body[key] = serde_json::Value::Null;
        assert!(
            handle_translation_qa(&serde_json::to_vec(&body).unwrap()).starts_with("HTTP/1.1 400")
        );
    }
    let both = serde_json::json!({"projectPath":project.project_path,"rules":{},"qaConfig":{"rules":[],"applications":[]}});
    assert!(handle_translation_qa(&serde_json::to_vec(&both).unwrap()).starts_with("HTTP/1.1 400"));
    let server = ServerConfig {
        port: 4517,
        token: "fixture".into(),
        mode: "development".into(),
    };
    assert!(route_raw_request(
        "GET /api/translation/qa/capabilities HTTP/1.1\r\n\r\n",
        &server
    )
    .starts_with("HTTP/1.1 401"));
    let good = route_raw_request(
        "GET /api/translation/qa/capabilities HTTP/1.1\r\nAuthorization: Bearer fixture\r\n\r\n",
        &server,
    );
    assert!(good.starts_with("HTTP/1.1 200"));
    assert!(good.contains("forbid_kanji") && good.contains("mandatory_terms"));
}

#[test]
fn translation_qa_checker_registration_does_not_require_translation_changes() {
    use crate::layers::qa::engine::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    struct Extra(AtomicUsize);
    impl QaChecker for Extra {
        fn descriptor(&self) -> CheckerDescriptor {
            CheckerDescriptor {
                id: "test.extra",
                label: LocalizedLabel {
                    ja: "テスト検査",
                    en: "Test checker",
                },
                requires: "explicit_qa_rule",
            }
        }
        fn validate_parameters(&self, p: &serde_json::Value) -> bool {
            p.as_object().unwrap().is_empty()
        }
        fn check(&self, _: &qa::QaTarget, _: &str, _: &QaRuleDefinition) -> CheckOutput {
            self.0.fetch_add(1, Ordering::SeqCst);
            CheckOutput {
                checked_items: 1,
                checked_terms: 0,
                findings: vec![],
                skip: None,
            }
        }
    }
    let extra = Extra(AtomicUsize::new(0));
    let config = canonical_config(
        serde_json::json!([{"id":"extension","checker":"test.extra"}]),
        serde_json::json!([{"ruleId":"extension","scope":{"type":"segments","segmentIds":["selected"]}}]),
    );
    let target = qa::QaTarget {
        segment_id: "other".into(),
        display_order_number: None,
        mandatory_terms: vec![],
        names: vec![],
        dialogue: None,
    };
    assert_eq!(
        check_with_registry(&target, Some("text"), &config, &[&extra]).rule_results[0].status,
        "not_applicable"
    );
    assert_eq!(extra.0.load(Ordering::SeqCst), 0);
    let target = qa::QaTarget {
        segment_id: "selected".into(),
        ..target
    };
    assert_eq!(
        check_with_registry(&target, Some("text"), &config, &[&extra]).rule_results[0].status,
        "checked"
    );
    assert_eq!(extra.0.load(Ordering::SeqCst), 1);
}
