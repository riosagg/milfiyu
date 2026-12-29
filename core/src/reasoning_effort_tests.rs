use super::*;
use serde_json::{json, Value};

const SINGLE: &str = "provider-preview";
const BATCH: &str = "provider-preview-batch";
const RUN: &str = "run/execute";

fn post(route: &str, request: &Value, expected: u16) -> Value {
    let body = request.to_string();
    let response = route_raw_request(
        &format!(
            "POST /api/projects/translation/{route} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer test-token\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        ),
        &ServerConfig {
            port: 0,
            token: "test-token".into(),
            mode: "development".into(),
        },
    );
    assert!(
        response.starts_with(&format!("HTTP/1.1 {expected} ")),
        "{route}: {}",
        response.lines().next().unwrap()
    );
    serde_json::from_str(response_body(&response)).unwrap()
}

fn request_for(project: &ProjectRecord, route: &str, ids: &[&str]) -> Value {
    let mut request = json!({"projectPath": project.project_path, "temperature": 0.3});
    if route == RUN {
        request["target"] = json!({"type":"segmentIds", "segmentIds":ids});
        request["batchSize"] = json!(1);
    } else {
        request["segmentIds"] = json!(ids);
    }
    request
}

fn provider(base_url: &str, effort: Option<&str>) -> Value {
    let mut config = json!({
        "kind": "openai_compatible", "baseUrl":base_url, "model":"local-test",
        "apiKey":"test-only-credential", "timeoutMs":3000
    });
    if let Some(value) = effort {
        config["kind"] = json!("llama_cpp_chat_template");
        config["reasoningEffort"] = json!(value);
    }
    config
}

fn snapshot(project: &ProjectRecord) -> Value {
    let rows = list_translations(translation_list_request(project))
        .unwrap()
        .translations;
    json!(rows)
}

#[test]
fn reasoning_effort_only_changes_template_kwargs_across_routes_and_batches() {
    let project = create_test_project("effort_routes");
    let source = import_three_test_segments(&project, "effort_routes");
    let segments = all_test_segments(&project);
    let before = snapshot(&project);
    for route in [SINGLE, BATCH, RUN] {
        let count = if route == SINGLE { 1 } else { 2 };
        let ids: Vec<_> = segments[..count].iter().map(|s| s.id.as_str()).collect();
        let mut request = request_for(&project, route, &ids);
        let replies: Vec<_> = ids
            .chunks(if route == RUN { 1 } else { count })
            .map(|chunk| {
                let rows: Vec<_> = chunk
                    .iter()
                    .map(|id| json!({"segmentId":id, "translatedText":"Translated"}))
                    .collect();
                json!({"translations":rows}).to_string()
            })
            .collect();
        let mut baseline = Vec::new();
        for effort in [
            None,
            Some("low"),
            Some("medium"),
            Some("high"),
            Some("xhigh"),
            None,
        ] {
            let (base_url, server) = start_test_openai_provider_sequence(replies.clone());
            request["provider"] = provider(&base_url, effort);
            let result = post(route, &request, 200);
            let trace = &result[if route == BATCH {
                "providerTrace"
            } else {
                "trace"
            }];
            assert_eq!(trace["providerCalled"], true);
            assert_eq!(trace["persisted"], route == RUN);
            assert!(!result.to_string().contains("test-only-credential"));
            if route == RUN {
                assert_eq!(result["runSummary"]["savedSegments"], 2);
                assert_eq!(result["runSummary"]["succeededBatches"], 2);
            } else {
                assert_eq!(trace["adapter"], "openai_compatible");
                assert_eq!(snapshot(&project), before);
            }
            let mut bodies = Vec::new();
            for raw in server.join().unwrap() {
                assert!(raw.starts_with("POST /v1/chat/completions "));
                assert!(raw
                    .to_ascii_lowercase()
                    .contains("authorization: bearer test-only-credential\r\n"));
                let mut body: Value = serde_json::from_str(response_body(&raw)).unwrap();
                let kwargs = body.as_object_mut().unwrap().remove("chat_template_kwargs");
                assert_eq!(kwargs, effort.map(|v| json!({"reasoning_effort":v})));
                assert_eq!(body.as_object().unwrap().len(), 4);
                assert_eq!(body["model"], "local-test");
                assert_eq!(body["temperature"], 0.3);
                assert_eq!(body["response_format"], json!({"type":"text"}));
                assert!(body["messages"].is_array());
                bodies.push(body);
            }
            if baseline.is_empty() {
                baseline = bodies;
            } else {
                assert!(
                    bodies == baseline,
                    "unexpected provider body change for {route}"
                );
            }
        }
    }
    let after = snapshot(&project);
    assert_eq!(after[0]["translationStatus"], "machine_translated");
    assert_eq!(after[1]["translatedText"], "Translated");
    assert_eq!(after[2], before[2]);
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn reasoning_effort_invalid_config_never_reaches_provider_or_changes_rows() {
    let project = create_test_project("effort_invalid");
    let source = import_three_test_segments(&project, "effort_invalid");
    let segments = all_test_segments(&project);
    let before = snapshot(&project);
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    let valid = provider(&url, Some("low"));
    let mut missing = valid.clone();
    missing.as_object_mut().unwrap().remove("reasoningEffort");
    let mut invalid = vec![missing];
    for value in [
        json!(null),
        json!(""),
        json!("Low"),
        json!(" low"),
        json!("low "),
        json!("auto"),
        json!(32),
        json!(true),
        json!(["low"]),
        json!({"low":null}),
    ] {
        let mut config = valid.clone();
        config["reasoningEffort"] = value;
        invalid.push(config);
    }
    for kind in ["openai_compatible", "openai", "anthropic_claude", "other"] {
        for value in [json!("medium"), Value::Null] {
            let mut config = valid.clone();
            config["kind"] = json!(kind);
            config["reasoningEffort"] = value;
            invalid.push(config);
        }
    }
    for key in [
        "chat_template_kwargs",
        "reasoning_effort",
        "enable_thinking",
        "confirmedExternalOrigin",
        "extra",
    ] {
        let mut config = valid.clone();
        config[key] = json!("private-test-value");
        invalid.push(config);
    }
    for origin in [None, Some("https://example.invalid")] {
        let mut config = provider("https://example.invalid/v1", Some("low"));
        if let Some(origin) = origin {
            config["confirmedExternalOrigin"] = json!(origin);
        }
        invalid.push(config);
    }
    for route in [SINGLE, BATCH, RUN] {
        let ids = [&segments[0].id[..], &segments[1].id[..]];
        let mut request = request_for(
            &project,
            route,
            if route == SINGLE { &ids[..1] } else { &ids },
        );
        for config in &invalid {
            request["provider"] = config.clone();
            let result = post(route, &request, 400);
            assert_eq!(result["error"], "validation_error");
            assert!(!result.to_string().contains("private-test-value"));
            assert!(!result.to_string().contains("test-only-credential"));
        }
    }
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    assert_eq!(before, snapshot(&project));
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn reasoning_effort_keeps_strict_batch_validation_and_existing_text() {
    let project = create_test_project("effort_missing_id");
    let source = import_three_test_segments(&project, "effort_missing_id");
    let segments = all_test_segments(&project);
    update_translation(TranslationUpdateRequest {
        translated_text: Some(Some("Existing".into())),
        translation_status: Some("machine_translated".into()),
        ..translation_update_request(&project, &segments[0].id)
    })
    .unwrap();

    let partial = json!({
        "translations": [{"segmentId": segments[0].id, "translatedText": "Partial"}]
    });
    let (url, server) = start_test_openai_provider_capture(partial.to_string());
    let mut request = request_for(&project, RUN, &[&segments[0].id, &segments[1].id]);
    request["batchSize"] = json!(2);
    request["provider"] = provider(&url, Some("medium"));
    request["provider"]
        .as_object_mut()
        .unwrap()
        .remove("apiKey");
    let result = post(RUN, &request, 200);
    assert_eq!(result["runSummary"]["savedSegments"], 0);
    assert_eq!(
        result["batchResults"][0]["error"]["code"],
        "provider_output_validation_error"
    );
    let raw = server.join().unwrap();
    assert!(!raw.to_ascii_lowercase().contains("authorization:"));
    let after = snapshot(&project);
    assert_eq!(after[0]["translatedText"], "Existing");
    assert!(after[1]["translatedText"].is_null());
    assert_eq!(after[0]["translationStatus"], "error");
    assert_eq!(after[1]["translationStatus"], "error");
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn reasoning_effort_rejection_is_sanitized_and_never_downgraded() {
    let project = create_test_project("effort_rejected");
    let source = import_three_test_segments(&project, "effort_rejected");
    let segments = all_test_segments(&project);
    for route in [SINGLE, BATCH, RUN] {
        let mut request = request_for(&project, route, &[&segments[0].id]);
        let (url, server) =
            start_test_openai_provider_http_error_with_body(400, "private-test-reply".into());
        request["provider"] = provider(&url, Some("xhigh"));
        let result = post(route, &request, if route == RUN { 200 } else { 502 });
        server.join().unwrap();
        assert!(!result.to_string().contains("private-test-reply"));
        if route == RUN {
            assert_eq!(result["runSummary"]["savedSegments"], 0);
            assert_eq!(
                result["batchResults"][0]["error"]["code"],
                "provider_request_failed"
            );
        } else {
            assert_eq!(result["error"], "provider_request_failed");
        }
    }
    let _ = fs::remove_file(source);
    let _ = fs::remove_dir_all(project.project_path);
}
