use super::*;
use crate::layers::qa::{
    self,
    project::{ProjectQa, Step},
};
use serde_json::json;

struct Fixture {
    project: ProjectRecord,
    ids: Vec<String>,
    path: PathBuf,
}

impl Fixture {
    fn new(name: &str, count: usize) -> Self {
        let path = unique_test_path(name);
        let project = create_project(CreateProjectRequest {
            project_path: path.display().to_string(),
            display_name: "Project QA".into(),
            source_language: "en".into(),
            target_language: "ja".into(),
        })
        .unwrap();
        if count != 0 {
            let file = import_numbered_test_segments(&project, name, count);
            fs::remove_file(file).unwrap();
        }
        let db = Connection::open(path.join("project.db")).unwrap();
        db.execute(
            "UPDATE segments SET translated_text='ここ', translation_status='reviewed'",
            [],
        )
        .unwrap();
        let ids = db
            .prepare("SELECT id FROM segments ORDER BY display_order,import_order,rowid")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<String>, _>>()
            .unwrap();
        assert_eq!(ids.len(), count);
        Self { project, path, ids }
    }

    fn set(&self, line: usize, source: &str, text: Option<&str>) {
        Connection::open(self.path.join("project.db")).unwrap().execute(
            "UPDATE segments SET corrected_source_text=?1, translated_text=?2,
             translation_status=CASE WHEN ?2 IS NULL THEN 'untranslated' ELSE 'reviewed' END WHERE id=?3",
            params![source, text, self.ids[line-1]]).unwrap();
    }

    fn request(&self) -> qa::CurrentQaRequest {
        let mut rules = vec![
            json!({"id":"quotes","checker":"dialogue_quotes"}),
            json!({"id":"terms","checker":"mandatory_terms"}),
            json!({"id":"names","checker":"character_names"}),
        ];
        let mut apps: Vec<_> = rules
            .iter()
            .map(|r| json!({"ruleId":r["id"],"scope":{"type":"targets"}}))
            .collect();
        if !self.ids.is_empty() {
            rules.push(json!({"id":"partial","checker":"dialogue_quotes"}));
            apps.push(json!({"ruleId":"partial","scope":{"type":"segments","segmentIds":[self.ids[self.ids.len().min(500)-1]]}}));
        }
        serde_json::from_value(json!({"projectPath":self.project.project_path,
            "qaConfig":{"rules":rules,"applications":apps}}))
        .unwrap()
    }

    fn run(&self, size: usize) -> Vec<qa::QaSegment> {
        let mut task = ProjectQa::start(self.request(), false).unwrap();
        let mut rows = Vec::new();
        let mut sizes = Vec::new();
        loop {
            match task.step(size).unwrap() {
                Step::Preparing => assert!(rows.is_empty()),
                Step::Checked(report) => {
                    assert!(!report.trace.provider_called && !report.trace.persisted);
                    assert_eq!(report.completion.expected_count, report.segments.len());
                    assert!(report.completion.duplicate_segment_ids.is_empty());
                    assert!(report.completion.unexpected_segment_ids.is_empty());
                    sizes.push(report.segments.len());
                    rows.extend(report.segments);
                }
                Step::Done => break,
            }
        }
        assert!(matches!(task.step(size).unwrap(), Step::Done));
        if self.ids.is_empty() {
            assert_eq!(sizes, [0]);
        } else {
            assert_eq!(
                sizes,
                self.ids
                    .chunks(size)
                    .map(|chunk| chunk.len())
                    .collect::<Vec<_>>()
            );
        }
        assert!(rows.iter().map(|s| &s.segment_id).eq(self.ids.iter()));
        rows
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[test]
fn project_qa_preserves_single_report_and_page_boundaries() {
    for count in [0, 1, 499, 500, 501, 1200] {
        let f = Fixture::new("project_qa_sizes", count);
        if count > 1 {
            f.set(1, "“Della saw a watch.", Some("「ここ"));
            f.set(count, "Here.”", Some("そこ」"));
            create_glossary_term(GlossaryCreateRequest {
                target_term: Some("時計".into()),
                ..glossary_create_request(&f.project, "watch")
            })
            .unwrap();
            create_character(CharacterCreateRequest {
                target_name: Some("デラ".into()),
                ..character_create_request(&f.project, "Della")
            })
            .unwrap();
        }
        let db = f.path.join("project.db");
        let before = fs::read(&db).unwrap();
        let rows = f.run(500);
        assert_eq!(json!(rows), json!(f.run(137)));
        if count > 1 {
            assert_eq!(rows[0].findings.len(), 2);
            assert!(rows.iter().all(|r| r.rule_results[0].status == "checked"));
        }
        if count <= 500 {
            let mut oracle =
                qa::check_current_with_preview(f.request(), build_context_preview).unwrap();
            let report = qa::check_current(f.request()).unwrap();
            oracle.generated_at.clone_from(&report.generated_at);
            assert_eq!(json!(report), json!(oracle));
            assert_eq!(json!(rows), json!(oracle.segments));
        } else {
            assert_eq!(
                qa::check_current(f.request()).unwrap_err().code,
                "qa_target_limit"
            );
        }
        assert_eq!(before, fs::read(db).unwrap());
    }
}

#[test]
fn project_qa_resolves_dialogue_before_emitting_the_first_batch() {
    let f = Fixture::new("project_qa_dialogue", 1200);
    f.set(500, "“Hello", Some("「やあ"));
    f.set(501, "there.”", Some("どうも」"));
    let rows = f.run(500);
    assert_eq!(
        rows[499].rule_results[3].reason,
        Some("incomplete_dialogue")
    );
    assert_eq!(rows[500].rule_results[3].reason, Some("outside_scope"));
    for row in &rows[499..501] {
        assert!(row.findings.is_empty());
        assert_eq!(row.rule_results[0].status, "checked");
    }

    // A close and a new open on the boundary row join the two passages.
    f.set(500, "Welcome.” Then “Hello", Some("どうぞ」「やあ"));
    f.set(499, "“Good day.", Some("「こんにちは"));
    assert!(f.run(499)[498..501]
        .iter()
        .all(|r| r.rule_results[0].status == "checked" && r.findings.is_empty()));
    f.set(500, "Welcome.” Then “Hello", Some("どうぞ」"));
    let rows = f.run(500);
    assert_eq!(rows.iter().map(|r| r.findings.len()).sum::<usize>(), 1);
    assert_eq!(rows[499].findings[0].code, "unbalanced_dialogue_quotes");
    assert_eq!(json!(rows), json!(f.run(73)));

    f.set(501, "there.”", None);
    let rows = f.run(500);
    assert_eq!(rows[500].state, "missing");
    assert_eq!(
        rows[499].rule_results[0].reason,
        Some("incomplete_dialogue")
    );
    assert!(rows.iter().all(|r| r.findings.is_empty()));
}

#[test]
fn project_qa_rejects_mixed_versions_between_steps() {
    let f = Fixture::new("project_qa_version", 501);
    let mut task = ProjectQa::start(f.request(), false).unwrap();
    assert!(task.step(501).is_err());
    assert!(matches!(task.step(500).unwrap(), Step::Preparing));
    f.set(501, "changed", Some("かえた"));
    assert_eq!(task.step(500).err().unwrap().code, "qa_state_changed");
}

fn server() -> ServerState {
    ServerState::new(ServerConfig {
        port: 0,
        token: "fixture".into(),
        mode: "development".into(),
    })
}

fn request(
    state: &ServerState,
    action: &str,
    body: serde_json::Value,
    expected: u16,
) -> serde_json::Value {
    let body = body.to_string();
    let path = format!("/api/projects/translation/qa/project/{action}");
    assert!(!is_write_request("POST", &path));
    let raw = format!(
        "POST {path} HTTP/1.1\r\nAuthorization: Bearer fixture\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let response = route_raw_request_with_state(&raw, state);
    assert!(
        response.starts_with(&format!("HTTP/1.1 {expected} ")),
        "{}",
        response.lines().next().unwrap()
    );
    serde_json::from_str(response_body(&response)).unwrap()
}

fn start_body(f: &Fixture) -> serde_json::Value {
    json!({"projectPath":f.project.project_path,"qaConfig":{
        "rules":[{"id":"quotes","checker":"dialogue_quotes"}],
        "applications":[{"ruleId":"quotes","scope":{"type":"targets"}}]
    }})
}

#[test]
fn project_qa_http_enforces_auth_and_session_protocol() {
    let state = server();
    for action in ["start", "step", "close"] {
        let path = format!("/api/projects/translation/qa/project/{action}");
        let raw = format!("POST {path} HTTP/1.1\r\nContent-Length: 2\r\n\r\n{{}}");
        assert!(route_raw_request_with_state(&raw, &state).starts_with("HTTP/1.1 401"));
        let raw = format!("GET {path} HTTP/1.1\r\nAuthorization: Bearer fixture\r\n\r\n");
        assert!(route_raw_request_with_state(&raw, &state).starts_with("HTTP/1.1 405"));
        assert_eq!(
            request(&state, action, json!({}), 400)["error"],
            "validation_error"
        );
    }
    let empty = Fixture::new("project_qa_empty_http", 0);
    let zero = request(&state, "start", start_body(&empty), 200);
    assert_eq!(zero["total"], 0);
    assert_eq!(zero["done"], true);
    request(
        &state,
        "step",
        json!({"sessionId":zero["sessionId"],"cursor":0}),
        404,
    );

    let f = Fixture::new("project_qa_http", 501);
    f.set(500, "“Hello", Some("「やあ"));
    f.set(501, "there.”", Some("どうも"));
    let db = f.path.join("project.db");
    let before = fs::read(&db).unwrap();
    let mut invalid = start_body(&f);
    invalid["segmentIds"] = json!([f.ids[0]]);
    request(&state, "start", invalid, 400);
    let start = request(&state, "start", start_body(&f), 200);
    let id = &start["sessionId"];
    assert_eq!(start["phase"], "source");
    assert_eq!(start["cursor"], 0);
    let step = |n| json!({"sessionId":id,"cursor":n});
    request(&server(), "step", step(0), 404);
    request(
        &state,
        "step",
        json!({"sessionId":id,"cursor":0,"projectPath":"different"}),
        400,
    );
    assert_eq!(
        request(&state, "step", step(1), 409)["error"],
        "qa_cursor_mismatch"
    );
    let mut ids = Vec::new();
    for (i, (phase, offset)) in [
        ("source", 500),
        ("dialogue", 0),
        ("dialogue", 500),
        ("check", 0),
        ("check", 500),
        ("done", 501),
    ]
    .into_iter()
    .enumerate()
    {
        let result = request(&state, "step", step(i), 200);
        assert_eq!(result["cursor"], i + 1);
        assert_eq!(result["sessionId"], *id);
        assert_eq!(result["total"], 501);
        assert_eq!(result["phase"], phase);
        assert_eq!(result["offset"], offset);
        assert_eq!(result["done"], i == 5);
        if i == 0 {
            request(&state, "step", step(i), 409);
        }
        if i < 4 {
            assert!(result.get("report").is_none());
            continue;
        }
        let report = &result["report"];
        let rows = report["segments"].as_array().unwrap();
        assert_eq!(rows.len(), if i == 4 { 500 } else { 1 });
        if i == 4 {
            assert_eq!(
                rows[499]["findings"][0]["code"],
                "unbalanced_dialogue_quotes"
            );
        }
        assert_eq!(
            report["trace"],
            json!({"providerCalled":false,"persisted":false})
        );
        ids.extend(
            rows.iter()
                .map(|r| r["segmentId"].as_str().unwrap().to_owned()),
        );
    }
    assert_eq!(ids, f.ids);
    assert_eq!(
        request(&state, "step", step(6), 404)["error"],
        "qa_session_not_found"
    );
    assert_eq!(before, fs::read(db).unwrap());
}

#[test]
fn project_qa_http_releases_closed_expired_and_changed_sessions() {
    let state = server();
    let f = Fixture::new("project_qa_sessions", 501);
    let start = || request(&state, "start", start_body(&f), 200)["sessionId"].clone();
    let a = start();
    let b = start();
    assert_ne!(a, b);
    assert_eq!(
        request(&state, "start", start_body(&f), 409)["error"],
        "qa_busy"
    );
    for _ in 0..2 {
        assert_eq!(
            request(&state, "close", json!({"sessionId":a}), 200),
            json!({"closed":true})
        );
    }
    request(&state, "step", json!({"sessionId":a,"cursor":0}), 404);
    request(&state, "step", json!({"sessionId":b,"cursor":0}), 200);
    create_test_glossary_term(&f.project, "added during QA");
    let next = json!({"sessionId":b,"cursor":1});
    assert_eq!(
        request(&state, "step", next.clone(), 409)["error"],
        "qa_state_changed"
    );
    request(&state, "step", next, 404);
    let c = start();
    let d = start();
    state
        .project_qa
        .expire(Instant::now() + Duration::from_secs(121));
    for id in [c, d] {
        request(&state, "step", json!({"sessionId":id,"cursor":0}), 404);
    }
    let id = start();
    request(&state, "close", json!({"sessionId":id}), 200);
}
