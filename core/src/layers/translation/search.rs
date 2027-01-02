//! Project-wide Review search. Keep the legacy list and translation target selection independent.
use super::{
    open_project, validate_translation_status, validated_project_path, ApiError,
    OpenProjectRequest, TranslationRecord, DEFAULT_TRANSLATION_LIST_LIMIT,
    MAX_TRANSLATION_LIST_LIMIT,
};
use crate::layers::segments::{ordered_work_context_labels, SegmentWorkContextLabels};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    project_path: String,
    #[serde(default)]
    filters: Filters,
    #[serde(default = "default_limit")]
    limit: i64,
    #[serde(default)]
    offset: i64,
    anchor_segment_id: Option<String>,
    #[serde(default)]
    include_options: bool,
}

fn default_limit() -> i64 {
    DEFAULT_TRANSLATION_LIST_LIMIT
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
enum TextTarget {
    #[default]
    Both,
    Source,
    Translation,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
struct Filters {
    text: String,
    text_target: TextTarget,
    status: Option<String>,
    speaker_id: Option<String>,
    speaker_unset: bool,
    listener_id: Option<String>,
    listener_unset: bool,
    chapter_context_id: Option<String>,
    chapter_unset: bool,
    scene_context_id: Option<String>,
    scene_unset: bool,
    tag: Option<String>,
    tag_unset: bool,
    source_format: Option<String>,
    source_format_unset: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SearchResult {
    translations: Vec<SearchRow>,
    total: usize,
    project_total: usize,
    offset: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_segment_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    options: Option<Options>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchRow {
    #[serde(flatten)]
    translation: TranslationRecord,
    review_meta: ReviewMeta,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReviewMeta {
    chapter_context_id: Option<String>,
    scene_context_id: Option<String>,
    tags: Vec<String>,
    formats: Vec<String>,
}

#[derive(Default, Serialize)]
struct Options {
    characters: Vec<Choice>,
    chapters: Vec<Choice>,
    scenes: Vec<Choice>,
    tags: BTreeSet<String>,
    formats: BTreeSet<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Choice {
    id: String,
    label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    scope_type: Option<String>,
}

fn invalid() -> ApiError {
    ApiError::bad_request("validation_error", "invalid review search parameters")
}

fn db_error(_: rusqlite::Error) -> ApiError {
    ApiError::bad_request("invalid_project_db", "failed to read review data")
}

fn parse(body: &[u8]) -> Result<Request, ApiError> {
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| ApiError::bad_request("invalid_json", "request body must be valid JSON"))?;
    let object = value.as_object().ok_or_else(invalid)?;
    crate::reject_translation_provider_fields(object)?;
    if object.values().any(|v| v.is_null())
        || object.get("filters").is_some_and(|v| {
            v.as_object()
                .is_none_or(|o| o.values().any(|v| v.is_null()))
        })
    {
        return Err(invalid());
    }
    let mut request: Request = serde_json::from_value(value).map_err(|_| invalid())?;
    let f = &mut request.filters;
    f.text = f.text.trim().to_lowercase();
    if let Some(status) = &f.status {
        validate_translation_status(status)?;
    }
    if request.project_path.trim().is_empty()
        || !(1..=MAX_TRANSLATION_LIST_LIMIT).contains(&request.limit)
        || !(0..=9_007_199_254_740_991).contains(&request.offset)
        || f.tag
            .as_deref()
            .is_some_and(|t| !crate::is_allowed_segment_type(t))
        || f.source_format
            .as_deref()
            .is_some_and(|t| !crate::is_allowed_segment_source_format(t))
    {
        return Err(invalid());
    }
    for (value, unset) in [
        (&request.anchor_segment_id, false),
        (&f.speaker_id, f.speaker_unset),
        (&f.listener_id, f.listener_unset),
        (&f.chapter_context_id, f.chapter_unset),
        (&f.scene_context_id, f.scene_unset),
        (&f.tag, f.tag_unset),
        (&f.source_format, f.source_format_unset),
    ] {
        if value.as_ref().is_some_and(|s| unset || s.trim().is_empty()) {
            return Err(invalid());
        }
    }
    Ok(request)
}

fn matches_value(value: Option<&str>, target: &Option<String>, unset: bool) -> bool {
    let value = value.filter(|s| !s.trim().is_empty());
    if unset {
        value.is_none()
    } else {
        target.as_deref().is_none_or(|t| Some(t) == value)
    }
}

fn collect_choices(
    db: &Connection,
    project: &str,
    labels: &[SegmentWorkContextLabels],
    out: &mut Options,
) -> Result<(), ApiError> {
    let mut stmt = db
        .prepare("SELECT id, display_name FROM characters WHERE project_id=?1 ORDER BY rowid")
        .map_err(db_error)?;
    let rows = stmt
        .query_map([project], |row| {
            Ok(Choice {
                id: row.get(0)?,
                label: row.get(1)?,
                scope_type: None,
            })
        })
        .map_err(db_error)?;
    for row in rows {
        out.characters.push(row.map_err(db_error)?);
    }
    let mut chapters = HashMap::new();
    let mut scenes = HashMap::new();
    for l in labels {
        if let Some(chapter) = &l.chapter {
            chapters.insert(&chapter.id, &chapter.name);
        }
        if let Some(scene) = &l.scene {
            scenes.insert(&scene.id, (&scene.name, &scene.scope_type));
        }
    }
    out.chapters = chapters
        .into_iter()
        .map(|(id, name)| Choice {
            id: id.clone(),
            label: name.clone(),
            scope_type: None,
        })
        .collect();
    out.scenes = scenes
        .into_iter()
        .map(|(id, (name, scope))| Choice {
            id: id.clone(),
            label: name.clone(),
            scope_type: Some(scope.clone()),
        })
        .collect();
    for list in [&mut out.chapters, &mut out.scenes, &mut out.characters] {
        list.sort_by(|a, b| (&a.label, &a.id).cmp(&(&b.label, &b.id)));
        // Reserve literal names before numbering, including names in later groups.
        let names: HashSet<_> = list.iter().map(|choice| choice.label.clone()).collect();
        for group in list.chunk_by_mut(|a, b| a.label == b.label) {
            if group.len() < 2 {
                continue;
            }
            let mut number = 0;
            for choice in group {
                loop {
                    number += 1;
                    let label = format!("{} ({number})", choice.label);
                    if !names.contains(&label) {
                        choice.label = label;
                        break;
                    }
                }
            }
        }
    }
    Ok(())
}

// A search only retains order keys, IDs and a match flag. Reading in storage
// order avoids SQLite sorting manuscript text or walking the stable-key index.
struct Candidate {
    id: String,
    order: (i64, i64, i64),
    matched: bool,
}

fn scan(
    db: &Connection,
    project: &str,
    f: &Filters,
    mut options: Option<&mut Options>,
) -> Result<Vec<Candidate>, ApiError> {
    let source = !f.text.is_empty() && !matches!(f.text_target, TextTarget::Translation);
    let target = !f.text.is_empty() && !matches!(f.text_target, TextTarget::Source);
    let need_format = options.is_some() || f.source_format.is_some() || f.source_format_unset;
    let need_tag = options.is_some() || f.tag.is_some() || f.tag_unset;
    let need_fields = source
        || target
        || need_format
        || need_tag
        || f.status.is_some()
        || f.speaker_id.is_some()
        || f.speaker_unset
        || f.listener_id.is_some()
        || f.listener_unset;
    let sql = if need_fields {
        "SELECT id, display_order, import_order, rowid, translation_status, speaker_id, listener_id, segment_type,
         CASE WHEN ?4 THEN COALESCE(json_extract(source_ref_json, '$.format'), 'txt') END,
         CASE WHEN ?2 THEN COALESCE(corrected_source_text,source_text) END,
         CASE WHEN ?3 THEN translated_text END
         FROM segments NOT INDEXED WHERE project_id=?1"
    } else {
        "SELECT id, display_order, import_order, rowid FROM segments NOT INDEXED WHERE project_id=?1"
    };
    let mut stmt = db.prepare(sql).map_err(db_error)?;
    let mut rows = if need_fields {
        stmt.query(rusqlite::params![project, source, target, need_format])
    } else {
        stmt.query([project])
    }
    .map_err(db_error)?;
    let mut candidates = Vec::new();
    while let Some(row) = rows.next().map_err(db_error)? {
        let matched = !need_fields || matches_row(row, f, options.as_deref_mut())?;
        candidates.push(Candidate {
            id: row.get(0).map_err(db_error)?,
            order: (
                row.get(1).map_err(db_error)?,
                row.get(2).map_err(db_error)?,
                row.get(3).map_err(db_error)?,
            ),
            matched,
        });
    }
    candidates.sort_unstable_by_key(|c| c.order);
    Ok(candidates)
}

fn matches_row(
    row: &rusqlite::Row<'_>,
    f: &Filters,
    options: Option<&mut Options>,
) -> Result<bool, ApiError> {
    let field = |i: usize| {
        row.get_ref(i)
            .map_err(db_error)?
            .as_str_or_null()
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read review data"))
    };
    let tag = field(7)?.filter(|v| crate::is_allowed_segment_type(v));
    let format = field(8)?.map(|v| v.trim().to_lowercase());
    let format = format
        .as_deref()
        .filter(|v| crate::is_allowed_segment_source_format(v));
    // Collect project options even for rows skipped by subsequent filters.
    if let Some(opt) = options {
        if let Some(tag) = tag.filter(|t| !opt.tags.contains(*t)) {
            opt.tags.insert(tag.to_owned());
        }
        if let Some(format) = format.filter(|t| !opt.formats.contains(*t)) {
            opt.formats.insert(format.to_owned());
        }
    }
    if !matches_value(field(4)?, &f.status, false)
        || !matches_value(field(5)?, &f.speaker_id, f.speaker_unset)
        || !matches_value(field(6)?, &f.listener_id, f.listener_unset)
        || !matches_value(tag, &f.tag, f.tag_unset)
        || !matches_value(format, &f.source_format, f.source_format_unset)
    {
        return Ok(false);
    }
    let contains = |v: &str| v.to_lowercase().contains(&f.text);
    Ok(f.text.is_empty() || field(9)?.is_some_and(contains) || field(10)?.is_some_and(contains))
}

pub(crate) fn search(body: &[u8]) -> Result<SearchResult, ApiError> {
    let req = parse(body)?;
    let project = open_project(OpenProjectRequest {
        project_path: req.project_path,
    })?;
    let path = validated_project_path(&project.project_path)?.join("project.db");
    let mut connection =
        crate::storage::open_project_database(&path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(
            |_| ApiError::bad_request("invalid_project_db", "project.db must be valid SQLite"),
        )?;
    let db = connection.transaction().map_err(db_error)?;
    let id = &project.project_id;
    let f = req.filters;
    let mut options = req.include_options.then(Options::default);
    let candidates = scan(&db, id, &f, options.as_mut())?;
    let project_total = candidates.len();
    // Resolve ranges before dropping misses. Either endpoint may fail the text filter.
    let labels = ordered_work_context_labels(&db, id, candidates.iter().map(|c| c.id.as_str()))?;
    if let Some(opt) = options.as_mut() {
        collect_choices(&db, id, &labels, opt)?;
    }
    let mut matches = Vec::new();
    let mut anchor = None;
    let filter_context = f.chapter_context_id.is_some()
        || f.scene_context_id.is_some()
        || f.chapter_unset
        || f.scene_unset;
    for (index, candidate) in candidates.iter().enumerate() {
        if !candidate.matched {
            continue;
        }
        if filter_context {
            let label = labels.get(index);
            if !matches_value(
                label.and_then(|l| l.chapter.as_ref().map(|v| v.id.as_str())),
                &f.chapter_context_id,
                f.chapter_unset,
            ) || !matches_value(
                label.and_then(|l| l.scene.as_ref().map(|v| v.id.as_str())),
                &f.scene_context_id,
                f.scene_unset,
            ) {
                continue;
            }
        }
        if req.anchor_segment_id.as_ref() == Some(&candidate.id) {
            anchor = Some(matches.len());
        }
        matches.push(index);
    }

    let total = matches.len();
    let limit = req.limit as usize;
    let last = total.saturating_sub(1) / limit * limit;
    let offset = anchor.map(|i| i / limit * limit).unwrap_or_else(|| {
        if req.offset >= total as i64 {
            last
        } else {
            req.offset as usize
        }
    });
    // Keep the first unseen match addressable if a save shrinks the current page.
    let next_segment_id = matches
        .get(offset + limit)
        .map(|&i| candidates[i].id.clone());
    let mut translations = Vec::new();
    let mut detail = db.prepare("SELECT id, import_order, display_order, COALESCE(corrected_source_text,source_text),
            translated_text, translation_status, speaker_id, listener_id, source_ref_json, updated_at, segment_type
            FROM segments WHERE project_id=?1 AND id=?2").map_err(db_error)?;
    for index in matches.into_iter().skip(offset).take(limit) {
        let mut page_rows = detail
            .query([id, &candidates[index].id])
            .map_err(db_error)?;
        let row = page_rows
            .next()
            .map_err(db_error)?
            .ok_or_else(|| ApiError::internal("review row missing"))?;
        let translation = super::translation_record_from_row(row, &db, id)?;
        let tag = row.get::<_, String>(10).map_err(db_error)?;
        let format = translation
            .source_ref
            .get("format")
            .and_then(|v| v.as_str())
            .unwrap_or("txt")
            .trim()
            .to_lowercase();
        let l = labels.get(index);
        translations.push(SearchRow {
            translation,
            review_meta: ReviewMeta {
                chapter_context_id: l
                    .and_then(|v| v.chapter.as_ref().map(|label| label.id.clone())),
                scene_context_id: l.and_then(|v| v.scene.as_ref().map(|label| label.id.clone())),
                tags: Some(tag)
                    .filter(|v| crate::is_allowed_segment_type(v))
                    .into_iter()
                    .collect(),
                formats: Some(format)
                    .filter(|v| crate::is_allowed_segment_source_format(v))
                    .into_iter()
                    .collect(),
            },
        });
    }
    Ok(SearchResult {
        translations,
        total,
        project_total,
        offset,
        next_segment_id,
        options,
    })
}
