use super::*;
use serde_json::{json, Value};

fn read(project: &ProjectRecord, mut body: Value) -> Value {
    body["projectPath"] = json!(project.project_path);
    let config = ServerConfig {
        port: 0,
        token: "test-token".into(),
        mode: "development".into(),
    };
    let body = body.to_string();
    let response = route_raw_request(
        &format!("POST /api/projects/translations/search HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer test-token\r\nContent-Length: {}\r\n\r\n{}", body.len(), body), &config);
    assert!(
        response.starts_with("HTTP/1.1 200"),
        "{}",
        response.lines().next().unwrap()
    );
    serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap()
}

#[test]
fn review_search_rejects_invalid_parameters_and_requires_authorization() {
    use crate::layers::translation::search::search;
    for bad in [
        json!({"filters":[]}),
        json!({"filters":{"sourceFormat":null}}),
        json!({"filters":{"speakerId":"id","speakerUnset":true}}),
        json!({"filters":{"listenerId":" "}}),
        json!({"filters":{"tag":"other"}}),
        json!({"filters":{"textTarget":"other"}}),
        json!({"filters":{"sourceFormat":"other"}}),
        json!({"filters":{"status":"other"}}),
        json!({"filters":{"text":null}}),
        json!({"filters":{"unknown":false}}),
        json!({"filters":{"sceneContextId":"x","sceneUnset":true}}),
        json!({"filters":{"chapterContextId":"x","chapterUnset":true}}),
        json!({"filters":{"sourceFormatUnset":true,"sourceFormat":"txt"}}),
        json!({"anchorSegmentId":""}),
        json!({"apiKey":"not-accepted"}),
        json!({"limit":0}),
        json!({"limit":201}),
        json!({"offset":-1}),
        json!({"offset":9007199254740992_i64}),
    ] {
        let mut body = bad;
        body["projectPath"] = json!("fixture");
        assert_eq!(
            search(body.to_string().as_bytes()).err().unwrap().code,
            "validation_error"
        );
    }
    assert_eq!(search(b"{").err().unwrap().code, "invalid_json");
    let config = ServerConfig {
        port: 0,
        token: "test-token".into(),
        mode: "development".into(),
    };
    assert!(route_raw_request("POST /api/projects/translations/search HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 2\r\n\r\n{}",&config).starts_with("HTTP/1.1 401"));
    assert!(route_raw_request("GET /api/projects/translations/search HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer test-token\r\n\r\n",&config).starts_with("HTTP/1.1 405"));
}

#[test]
fn review_search_numbers_duplicates_without_reusing_literal_names() {
    let project = create_test_project("review_choice_names");
    let names = [
        "再会",
        "再会",
        "再会 (1)",
        "再会 (3)",
        "再会 (3)",
        "再会 (3) (1)",
    ];
    let file = import_numbered_test_segments(&project, "review_choice_names", 6);
    let page = read(&project, json!({}));
    let mut ids = Vec::new();
    for (i, name) in names.iter().enumerate() {
        let segment_id = page["translations"][i]["segmentId"].as_str().unwrap();
        let scene = create_work_context(WorkContextCreateRequest {
            scope_type: "scene".into(),
            start_segment_id: Some(segment_id.into()),
            end_segment_id: Some(segment_id.into()),
            ..work_context_create_request(&project, name)
        })
        .unwrap();
        ids.push(scene.id);
    }
    let result = read(&project, json!({"includeOptions":true}));
    let scenes = result["options"]["scenes"].as_array().unwrap();
    let labels: Vec<_> = scenes
        .iter()
        .map(|s| s["label"].as_str().unwrap())
        .collect();
    assert_eq!(
        labels,
        [
            "再会 (2)",
            "再会 (4)",
            "再会 (1)",
            "再会 (3) (2)",
            "再会 (3) (3)",
            "再会 (3) (1)"
        ]
    );
    ids[..2].sort();
    ids[3..5].sort();
    for (choice, id) in scenes.iter().zip(ids) {
        assert_eq!(choice["id"], id);
    }
    let filtered = read(
        &project,
        json!({"includeOptions":true,"filters":{"sceneContextId":scenes[2]["id"]}}),
    );
    assert_eq!(filtered["total"], 1);
    assert_eq!(
        filtered["translations"][0]["segmentId"],
        page["translations"][2]["segmentId"]
    );
    assert_eq!(filtered["options"]["scenes"], result["options"]["scenes"]);
    let _ = fs::remove_file(file);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn review_search_resolves_ranges_in_display_order_before_filtering() {
    let project = create_test_project("review_range_order");
    let file = import_numbered_test_segments(&project, "review_range_order", 5);
    let conn = Connection::open(PathBuf::from(&project.project_path).join("project.db")).unwrap();
    let ids = conn
        .prepare("SELECT id FROM segments ORDER BY import_order")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    // Move the last row to the front, then order the rest by import order on ties.
    conn.execute(
        "UPDATE segments SET display_order=CASE WHEN id=?1 THEN 1 ELSE 2 END",
        [&ids[4]],
    )
    .unwrap();
    conn.execute(
        "UPDATE segments SET corrected_source_text='needle' WHERE id IN (?1,?2)",
        [&ids[0], &ids[3]],
    )
    .unwrap();
    conn.execute(
        "UPDATE segments SET segment_type='dialogue' WHERE id=?1",
        [&ids[2]],
    )
    .unwrap();
    let chapter = create_work_context(WorkContextCreateRequest {
        scope_type: "chapter".into(),
        start_segment_id: Some(ids[4].clone()),
        end_segment_id: Some(ids[1].clone()),
        ..work_context_create_request(&project, "第1章")
    })
    .unwrap();
    let first = read(
        &project,
        json!({"limit":1,"filters":{"chapterContextId":chapter.id}}),
    );
    assert_eq!(first["total"], 3);
    assert_eq!(first["translations"][0]["segmentId"], ids[4]);
    assert_eq!(first["nextSegmentId"], ids[0]);
    let filtered = read(
        &project,
        json!({"includeOptions":true,"filters":{"chapterContextId":chapter.id,"text":"needle","textTarget":"source"}}),
    );
    assert_eq!(filtered["total"], 1);
    assert_eq!(filtered["translations"][0]["segmentId"], ids[0]);
    assert!(filtered["options"]["tags"]
        .as_array()
        .unwrap()
        .contains(&json!("dialogue")));
    drop(conn);
    let _ = fs::remove_file(file);
    let _ = fs::remove_dir_all(project.project_path);
}

#[test]
fn review_search_matches_effective_source_and_saved_translation_across_pages() {
    let project = create_test_project("review_search_paging");
    let empty = read(&project, json!({"includeOptions":true}));
    assert_eq!(empty["total"], 0);
    assert_eq!(empty["offset"], 0);
    let file = import_numbered_test_segments(&project, "review_search_paging", 1200);
    let path = PathBuf::from(&project.project_path).join("project.db");
    let conn = Connection::open(&path).unwrap();
    let ids = conn
        .prepare("SELECT id FROM segments ORDER BY display_order")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    let speaker = create_test_character(&project, "Della");
    let listener = create_test_character(&project, "Jim");
    let wide = create_work_context(WorkContextCreateRequest {
        scope_type: "scene".into(),
        start_segment_id: Some(ids[493].clone()),
        end_segment_id: Some(ids[505].clone()),
        ..work_context_create_request(&project, "再会")
    })
    .unwrap();
    let narrow = create_work_context(WorkContextCreateRequest {
        scope_type: "selection".into(),
        start_segment_id: Some(ids[500].clone()),
        end_segment_id: Some(ids[501].clone()),
        ..work_context_create_request(&project, "再会")
    })
    .unwrap();
    let chapter = create_work_context(WorkContextCreateRequest {
        scope_type: "chapter".into(),
        start_segment_id: Some(ids[500].clone()),
        end_segment_id: Some(ids[600].clone()),
        ..work_context_create_request(&project, "第3章")
    })
    .unwrap();
    conn.execute(
        "UPDATE segments SET speaker_id=?1,listener_id=?2,segment_type='dialogue' WHERE id=?3",
        rusqlite::params![speaker.id, listener.id, ids[500]],
    )
    .unwrap();
    update_segment_source_correction(source_correction_update_request(
        &project,
        &ids[500],
        "Café %_ watch",
    ))
    .unwrap();
    update_translation(TranslationUpdateRequest {
        translated_text: Some(Some("懐中時計 Café".into())),
        translation_status: Some("reviewed".into()),
        ..translation_update_request(&project, &ids[500])
    })
    .unwrap();
    let first = read(&project, json!({"includeOptions":true}));
    assert_eq!(first["translations"].as_array().unwrap().len(), 50);
    assert_eq!(first["options"]["chapters"][0]["id"], chapter.id);
    assert_eq!(first["options"]["scenes"].as_array().unwrap().len(), 2);
    assert_ne!(
        first["options"]["scenes"][0]["label"],
        first["options"]["scenes"][1]["label"]
    );
    let before = fs::read(&path).unwrap();
    let result = read(
        &project,
        json!({"filters":{"text":" 懐中時計 ","textTarget":"translation","speakerId":speaker.id,"listenerId":listener.id,"status":"reviewed","chapterContextId":chapter.id,"sceneContextId":narrow.id,"tag":"dialogue","sourceFormat":"txt"}}),
    );
    assert_eq!(result["projectTotal"], 1200);
    assert_eq!(result["total"], 1);
    assert!(result.get("options").is_none());
    let row = &result["translations"][0];
    assert_eq!(row["segmentId"], ids[500]);
    assert_eq!(row["sourceText"], "Café %_ watch");
    assert_eq!(row["reviewMeta"]["sceneContextId"], narrow.id);
    assert_eq!(row["reviewMeta"]["tags"], json!(["dialogue"]));
    assert_eq!(row["reviewMeta"]["formats"], json!(["txt"]));
    assert!(
        row["inputRevision"].as_i64().unwrap() > 0
            && row["translationRevision"].as_i64().unwrap() > 0
    );
    for (filters, n) in [
        (json!({"text":"懐中時計","textTarget":"source"}), 0),
        (json!({"text":"segment 501"}), 0),
        (json!({"text":"CAFÉ"}), 1),
        (json!({"text":"%_"}), 1),
        (json!({"text":"watch","textTarget":"translation"}), 0),
        (json!({"speakerUnset":true,"listenerUnset":true}), 1199),
        (json!({"sceneContextId":wide.id}), 11),
        (json!({"sceneUnset":true}), 1187),
        (json!({"chapterUnset":true}), 1099),
        (json!({"sourceFormatUnset":true}), 0),
    ] {
        assert_eq!(read(&project, json!({"filters":filters}))["total"], n);
    }
    let page = read(&project, json!({"anchorSegmentId":ids[500]}));
    assert_eq!(page["offset"], 500);
    assert_eq!(page["nextSegmentId"], ids[550]);
    assert_eq!(page["translations"][0], *row);
    assert_eq!(
        read(&project, json!({"offset":1200,"anchorSegmentId":"missing"}))["offset"],
        1150
    );
    let mut seen = Vec::new();
    for offset in (0..1200).step_by(200) {
        let page = read(&project, json!({"limit":200,"offset":offset}));
        seen.extend(
            page["translations"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| r["segmentId"].as_str().unwrap().to_owned()),
        );
    }
    assert_eq!(seen, ids);
    assert_eq!(fs::read(&path).unwrap(), before);
    // Boundary counts in one fixture, including the transition to a new page.
    for count in [50, 51, 52, 500, 501] {
        conn.execute(
            "UPDATE segments SET translated_text='boundary' WHERE display_order<=?1",
            [count],
        )
        .unwrap();
        let page = read(
            &project,
            json!({"filters":{"text":"boundary","textTarget":"translation"},"offset":1200}),
        );
        let start = (count - 1) / 50 * 50;
        assert_eq!(page["total"], count);
        assert!(page.get("nextSegmentId").is_none());
        assert_eq!(page["offset"], start);
        assert_eq!(page["translations"][0]["segmentId"], ids[start as usize]);
        assert_eq!(
            page["translations"].as_array().unwrap().len(),
            (count - start) as usize
        );
    }
    // A save removes #50. The next page now starts at #52, but #51 is still unreviewed.
    conn.execute(
        "UPDATE segments SET translated_text=NULL WHERE display_order>52",
        [],
    )
    .unwrap();
    let filters = json!({"text":"boundary","textTarget":"translation"});
    let before_save = read(&project, json!({"filters":filters}));
    assert_eq!(before_save["nextSegmentId"], ids[50]);
    conn.execute(
        "UPDATE segments SET translated_text=NULL WHERE id=?1",
        [&ids[49]],
    )
    .unwrap();
    let after_save = read(
        &project,
        json!({
            "filters":filters, "offset":50, "anchorSegmentId":before_save["nextSegmentId"]
        }),
    );
    assert_eq!(after_save["offset"], 0);
    assert_eq!(after_save["translations"][49]["segmentId"], ids[50]);
    assert_eq!(after_save["nextSegmentId"], ids[51]);
    assert_eq!(
        read(&project, json!({"limit":1}))["translations"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    drop(conn);
    let _ = fs::remove_file(file);
    let _ = fs::remove_dir_all(project.project_path);
}
