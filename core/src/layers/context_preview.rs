use rusqlite::{params, Connection, OpenFlags, Row};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap, HashSet};

use crate::projects::{open_project, OpenProjectRequest, ProjectRecord};
use crate::{current_timestamp, validated_project_path, ApiError};

pub(crate) const WORK_CONTEXT_PROJECT_SCOPE_CONFLICT_CODE: &str =
    "work_context_project_scope_conflict";
pub(crate) const WORK_CONTEXT_PROJECT_SCOPE_CONFLICT_MESSAGE: &str =
    "作品全体の有効な文脈が複数あります。今回使う作品全体文脈を1つだけ通常適用または優先適用にしてください。";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ContextPreviewRequest {
    pub(crate) project_path: String,
    pub(crate) segment_ids: Vec<String>,
    pub(crate) include_surrounding_segments: bool,
    pub(crate) surrounding_before: usize,
    pub(crate) surrounding_after: usize,
    pub(crate) include_characters: bool,
    pub(crate) include_relations: bool,
    pub(crate) include_glossary: bool,
    pub(crate) include_unconfirmed_context: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContextPreviewResponse {
    pub(crate) project: ContextPreviewProject,
    pub(crate) selected_segments: Vec<PreviewSegment>,
    pub(crate) surrounding_segments: Vec<PreviewSegment>,
    pub(crate) involved_characters: Vec<PreviewCharacter>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) name_conflicts: Vec<super::names::NameMatch>,
    pub(crate) segment_character_bindings: Vec<SegmentCharacterBinding>,
    pub(crate) matched_relations: Vec<PreviewRelation>,
    pub(crate) glossary_hits: Vec<PreviewGlossaryHit>,
    pub(crate) matched_work_contexts: Vec<PreviewWorkContext>,
    pub(crate) warnings: Vec<PreviewWarning>,
    pub(crate) context_summary: Vec<String>,
    pub(crate) trace: ContextPreviewTrace,
    // Local structural evidence only. Never expose project offsets in the provider payload.
    #[serde(skip)]
    pub(crate) dialogue_spans: Vec<std::ops::RangeInclusive<usize>>,
    #[serde(skip)]
    pub(crate) allow_dialogue_hints: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContextPreviewProject {
    pub(crate) project_id: String,
    pub(crate) display_name: String,
    pub(crate) source_language: String,
    pub(crate) target_language: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewSegment {
    pub(crate) segment_id: String,
    pub(crate) stable_key: String,
    pub(crate) source_text: String,
    pub(crate) source_ref: serde_json::Value,
    pub(crate) segment_type: String,
    pub(crate) speaker_id: Option<String>,
    pub(crate) speaker_display_name: Option<String>,
    pub(crate) listener_id: Option<String>,
    pub(crate) listener_display_name: Option<String>,
    pub(crate) mapping_status: String,
    pub(crate) request_order_index: Option<usize>,
    pub(crate) source_order_index: usize,
    pub(crate) scope: &'static str,
    pub(crate) is_translation_target: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SegmentCharacterBinding {
    pub(crate) segment_id: String,
    pub(crate) speaker_id: Option<String>,
    pub(crate) listener_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewCharacter {
    pub(crate) id: String,
    pub(crate) display_name: String,
    pub(crate) target_name: Option<String>,
    pub(crate) aliases: Vec<String>,
    pub(crate) role: Option<String>,
    pub(crate) profile: Option<String>,
    pub(crate) speech_style: Option<String>,
    pub(crate) first_person: Option<String>,
    pub(crate) second_person: Option<String>,
    pub(crate) status: String,
    pub(crate) context_strength: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewRelation {
    pub(crate) id: String,
    pub(crate) speaker_character_id: String,
    pub(crate) listener_character_id: String,
    pub(crate) speaker_display_name: Option<String>,
    pub(crate) listener_display_name: Option<String>,
    pub(crate) relation_label: Option<String>,
    pub(crate) addressing: Option<String>,
    pub(crate) tone_note: Option<String>,
    pub(crate) translation_note: Option<String>,
    pub(crate) status: String,
    pub(crate) context_strength: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewGlossaryHit {
    pub(crate) id: String,
    pub(crate) source_term: String,
    pub(crate) target_term: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) note: Option<String>,
    pub(crate) status: String,
    pub(crate) matched_segments: Vec<PreviewGlossaryMatchedSegment>,
    pub(crate) context_strength: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewGlossaryMatchedSegment {
    pub(crate) segment_id: String,
    pub(crate) scope: &'static str,
    pub(crate) match_count: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewWorkContext {
    pub(crate) id: String,
    pub(crate) scope_type: String,
    pub(crate) name: String,
    pub(crate) summary: Option<String>,
    pub(crate) tone_note: Option<String>,
    pub(crate) narration_note: Option<String>,
    pub(crate) translation_note: Option<String>,
    pub(crate) status: String,
    pub(crate) context_strength: &'static str,
    pub(crate) matched_segment_ids: Vec<String>,
    pub(crate) match_scope: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewWarning {
    pub(crate) code: &'static str,
    pub(crate) severity: &'static str,
    pub(crate) message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) segment_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) character_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) relation_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) glossary_term_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContextPreviewTrace {
    pub(crate) generated_at: String,
    pub(crate) selected_segment_count: usize,
    pub(crate) surrounding_segment_count: usize,
    pub(crate) selected_order: &'static str,
    pub(crate) request_order_preserved_as: &'static str,
}

#[derive(Debug, Clone)]
struct SegmentRecord {
    id: String,
    stable_key: String,
    source_text: String,
    source_ref: serde_json::Value,
    segment_type: String,
    speaker_id: Option<String>,
    listener_id: Option<String>,
    mapping_status: String,
    source_order_index: usize,
}

#[derive(Debug, Clone)]
struct CharacterRecord {
    id: String,
    display_name: String,
    target_name: Option<String>,
    aliases: Vec<String>,
    role: Option<String>,
    profile: Option<String>,
    speech_style: Option<String>,
    first_person: Option<String>,
    second_person: Option<String>,
    status: String,
}

#[derive(Debug, Clone)]
struct RelationRecord {
    id: String,
    speaker_character_id: String,
    listener_character_id: String,
    relation_label: Option<String>,
    addressing: Option<String>,
    tone_note: Option<String>,
    translation_note: Option<String>,
    status: String,
}

#[derive(Debug, Clone)]
struct GlossaryTermRecord {
    id: String,
    source_term: String,
    target_term: Option<String>,
    category: Option<String>,
    note: Option<String>,
    status: String,
}

#[derive(Debug, Clone)]
struct WorkContextRecord {
    id: String,
    scope_type: String,
    name: String,
    summary: Option<String>,
    tone_note: Option<String>,
    narration_note: Option<String>,
    translation_note: Option<String>,
    status: String,
    start_segment_id: Option<String>,
    end_segment_id: Option<String>,
}

pub(crate) fn build_context_preview(
    request: ContextPreviewRequest,
) -> Result<ContextPreviewResponse, ApiError> {
    if request.segment_ids.is_empty() {
        return Err(ApiError::bad_request(
            "validation_error",
            "segmentIds must not be empty",
        ));
    }

    if request.surrounding_before > 3 || request.surrounding_after > 3 {
        return Err(ApiError::bad_request(
            "validation_error",
            "surroundingBefore and surroundingAfter must be between 0 and 3",
        ));
    }

    let project = open_project(OpenProjectRequest {
        project_path: request.project_path,
    })?;
    let project_path = validated_project_path(&project.project_path)?;
    let db_path = project_path.join("project.db");
    let connection =
        crate::storage::open_project_database(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(
            |_| ApiError::bad_request("invalid_project_db", "project.db must be valid SQLite"),
        )?;

    let all_segments = load_segments(&connection, &project.project_id)?;
    let request_order = request_order_map(&request.segment_ids);
    let requested_unique: HashSet<&str> = request.segment_ids.iter().map(String::as_str).collect();
    let selected_indexes: Vec<usize> = all_segments
        .iter()
        .enumerate()
        .filter_map(|(index, segment)| {
            requested_unique
                .contains(segment.id.as_str())
                .then_some(index)
        })
        .collect();

    if selected_indexes.len() != requested_unique.len() {
        let found: HashSet<&str> = selected_indexes
            .iter()
            .map(|index| all_segments[*index].id.as_str())
            .collect();
        let missing: Vec<&str> = request
            .segment_ids
            .iter()
            .map(String::as_str)
            .filter(|segment_id| !found.contains(segment_id))
            .collect();

        return Err(ApiError::bad_request(
            "validation_error",
            &format!("segmentIds contain unknown id(s): {}", missing.join(", ")),
        ));
    }

    let surrounding_indexes = if request.include_surrounding_segments {
        surrounding_indexes(
            &selected_indexes,
            all_segments.len(),
            request.surrounding_before,
            request.surrounding_after,
        )
    } else {
        Vec::new()
    };
    let preview_indexes: Vec<usize> = selected_indexes
        .iter()
        .chain(surrounding_indexes.iter())
        .copied()
        .collect();
    let characters = if request.include_characters || request.include_relations {
        load_characters(&connection, &project.project_id)?
    } else {
        Vec::new()
    };
    let character_map: HashMap<&str, &CharacterRecord> = characters
        .iter()
        .map(|character| (character.id.as_str(), character))
        .collect();
    let mut warnings = Vec::new();

    add_segment_character_warnings(
        &all_segments,
        &preview_indexes,
        &character_map,
        request.include_characters || request.include_relations,
        &mut warnings,
    );

    let selected_segments: Vec<_> = selected_indexes
        .iter()
        .map(|index| {
            preview_segment(
                &all_segments[*index],
                "selected",
                true,
                request_order.get(all_segments[*index].id.as_str()).copied(),
                &character_map,
            )
        })
        .collect();
    let surrounding_segments = surrounding_indexes
        .iter()
        .map(|index| {
            preview_segment(
                &all_segments[*index],
                "surrounding",
                false,
                None,
                &character_map,
            )
        })
        .collect();
    let segment_character_bindings = preview_indexes
        .iter()
        .map(|index| SegmentCharacterBinding {
            segment_id: all_segments[*index].id.clone(),
            speaker_id: all_segments[*index].speaker_id.clone(),
            listener_id: all_segments[*index].listener_id.clone(),
        })
        .collect();
    let involved_characters = if request.include_characters {
        involved_characters(
            &all_segments,
            &preview_indexes,
            &characters,
            &character_map,
            request.include_unconfirmed_context,
        )
    } else {
        Vec::new()
    };
    let matched_relations = if request.include_relations {
        let relations = load_relations(&connection, &project.project_id)?;
        matched_relations(
            &all_segments,
            &preview_indexes,
            &relations,
            &character_map,
            request.include_unconfirmed_context,
            &mut warnings,
        )
    } else {
        Vec::new()
    };
    let glossary_hits = if request.include_glossary {
        let glossary = load_glossary_terms(&connection, &project.project_id)?;
        glossary_hits(
            &all_segments,
            &selected_indexes,
            &surrounding_indexes,
            &glossary,
            request.include_unconfirmed_context,
            &mut warnings,
        )
    } else {
        Vec::new()
    };
    let work_contexts = load_work_contexts(&connection, &project.project_id)?;
    let matched_work_contexts = matched_work_contexts(
        &all_segments,
        &selected_indexes,
        &surrounding_indexes,
        &work_contexts,
        request.include_unconfirmed_context,
    );
    add_work_context_project_scope_conflict_warning(&matched_work_contexts, &mut warnings);
    add_work_context_overlap_warnings(&matched_work_contexts, &mut warnings);
    let context_summary =
        context_summary(&matched_relations, &glossary_hits, &matched_work_contexts);

    let dialogue_spans = if super::dialogue::japanese(&project.target_language) {
        super::dialogue::spans(all_segments.iter().map(|s| s.source_text.as_str()))
    } else {
        Vec::new()
    };
    Ok(ContextPreviewResponse {
        name_conflicts: super::names::NameIndex::from_characters(&involved_characters)
            .conflicts(&selected_segments, &glossary_hits),
        dialogue_spans,
        allow_dialogue_hints: request.include_surrounding_segments
            && request.surrounding_before > 0
            && request.surrounding_after > 0,
        project: project_response(project),
        selected_segments,
        surrounding_segments,
        involved_characters,
        segment_character_bindings,
        matched_relations,
        glossary_hits,
        matched_work_contexts,
        warnings,
        context_summary,
        trace: ContextPreviewTrace {
            generated_at: current_timestamp(),
            selected_segment_count: selected_indexes.len(),
            surrounding_segment_count: surrounding_indexes.len(),
            selected_order: "display_order",
            request_order_preserved_as: "requestOrderIndex",
        },
    })
}

fn project_response(project: ProjectRecord) -> ContextPreviewProject {
    ContextPreviewProject {
        project_id: project.project_id,
        display_name: project.display_name,
        source_language: project.source_language,
        target_language: project.target_language,
    }
}

fn request_order_map(segment_ids: &[String]) -> HashMap<&str, usize> {
    let mut request_order = HashMap::new();

    for (index, segment_id) in segment_ids.iter().enumerate() {
        request_order.entry(segment_id.as_str()).or_insert(index);
    }

    request_order
}

fn surrounding_indexes(
    selected_indexes: &[usize],
    segment_count: usize,
    before: usize,
    after: usize,
) -> Vec<usize> {
    let mut indexes = BTreeSet::new();

    for selected_index in selected_indexes {
        let start = selected_index.saturating_sub(before);
        let end = (*selected_index + after).min(segment_count.saturating_sub(1));

        for index in start..=end {
            indexes.insert(index);
        }
    }

    indexes
        .into_iter()
        .filter(|index| !selected_indexes.contains(index))
        .collect()
}

fn preview_segment(
    segment: &SegmentRecord,
    scope: &'static str,
    is_translation_target: bool,
    request_order_index: Option<usize>,
    character_map: &HashMap<&str, &CharacterRecord>,
) -> PreviewSegment {
    PreviewSegment {
        segment_id: segment.id.clone(),
        stable_key: segment.stable_key.clone(),
        source_text: segment.source_text.clone(),
        source_ref: segment.source_ref.clone(),
        segment_type: segment.segment_type.clone(),
        speaker_id: segment.speaker_id.clone(),
        speaker_display_name: segment
            .speaker_id
            .as_deref()
            .and_then(|id| character_map.get(id))
            .map(|character| character.display_name.clone()),
        listener_id: segment.listener_id.clone(),
        listener_display_name: segment
            .listener_id
            .as_deref()
            .and_then(|id| character_map.get(id))
            .map(|character| character.display_name.clone()),
        mapping_status: segment.mapping_status.clone(),
        request_order_index,
        source_order_index: segment.source_order_index,
        scope,
        is_translation_target,
    }
}

fn add_segment_character_warnings(
    segments: &[SegmentRecord],
    preview_indexes: &[usize],
    character_map: &HashMap<&str, &CharacterRecord>,
    check_known_characters: bool,
    warnings: &mut Vec<PreviewWarning>,
) {
    let mut warned_characters = HashSet::new();

    for index in preview_indexes {
        let segment = &segments[*index];

        match segment.speaker_id.as_deref() {
            Some(character_id)
                if check_known_characters && !character_map.contains_key(character_id) =>
            {
                if warned_characters.insert(format!("speaker:{character_id}")) {
                    warnings.push(warning(
                        "character_not_found",
                        format!("speakerId {character_id} was not found in characters"),
                        Some(segment.id.clone()),
                        Some(character_id.to_string()),
                        None,
                        None,
                    ));
                }
            }
            Some(_) => {}
            None => warnings.push(warning(
                "missing_speaker_id",
                "segment has no speakerId".to_string(),
                Some(segment.id.clone()),
                None,
                None,
                None,
            )),
        }

        match segment.listener_id.as_deref() {
            Some(character_id)
                if check_known_characters && !character_map.contains_key(character_id) =>
            {
                if warned_characters.insert(format!("listener:{character_id}")) {
                    warnings.push(warning(
                        "character_not_found",
                        format!("listenerId {character_id} was not found in characters"),
                        Some(segment.id.clone()),
                        Some(character_id.to_string()),
                        None,
                        None,
                    ));
                }
            }
            Some(_) => {}
            None => warnings.push(warning(
                "missing_listener_id",
                "segment has no listenerId".to_string(),
                Some(segment.id.clone()),
                None,
                None,
                None,
            )),
        }
    }
}

fn involved_characters(
    segments: &[SegmentRecord],
    preview_indexes: &[usize],
    character_records: &[CharacterRecord],
    character_map: &HashMap<&str, &CharacterRecord>,
    include_unconfirmed_context: bool,
) -> Vec<PreviewCharacter> {
    let mut seen = HashSet::new();
    let mut characters = Vec::new();

    for index in preview_indexes {
        let segment = &segments[*index];

        for character_id in [&segment.speaker_id, &segment.listener_id]
            .into_iter()
            .flatten()
        {
            if !seen.insert(character_id.as_str()) {
                continue;
            }

            let Some(character) = character_map.get(character_id.as_str()) else {
                continue;
            };
            let strength = context_strength(&character.status);

            if strength == "weak" && !include_unconfirmed_context {
                continue;
            }

            characters.push(preview_character(character, strength));
        }
    }

    for character in character_records {
        if seen.contains(character.id.as_str())
            || !is_confirmed_character_status(&character.status)
            || !has_non_empty_target_name(character)
            || !character_name_matches_preview_text(character, segments, preview_indexes)
        {
            continue;
        }

        seen.insert(character.id.as_str());
        characters.push(preview_character(
            character,
            context_strength(&character.status),
        ));
    }

    characters
}

fn preview_character(character: &CharacterRecord, strength: &'static str) -> PreviewCharacter {
    PreviewCharacter {
        id: character.id.clone(),
        display_name: character.display_name.clone(),
        target_name: character.target_name.clone(),
        aliases: character.aliases.clone(),
        role: character.role.clone(),
        profile: character.profile.clone(),
        speech_style: character.speech_style.clone(),
        first_person: character.first_person.clone(),
        second_person: character.second_person.clone(),
        status: character.status.clone(),
        context_strength: strength,
    }
}

fn has_non_empty_target_name(character: &CharacterRecord) -> bool {
    character
        .target_name
        .as_deref()
        .is_some_and(|target_name| !target_name.trim().is_empty())
}

fn character_name_matches_preview_text(
    character: &CharacterRecord,
    segments: &[SegmentRecord],
    preview_indexes: &[usize],
) -> bool {
    let mut match_names = Vec::with_capacity(character.aliases.len() + 1);
    match_names.push(character.display_name.as_str());
    match_names.extend(character.aliases.iter().map(String::as_str));

    preview_indexes.iter().any(|index| {
        let source_text = &segments[*index].source_text;
        match_names
            .iter()
            .map(|name| name.trim())
            .any(|name| !name.is_empty() && source_text.contains(name))
    })
}

fn matched_relations(
    segments: &[SegmentRecord],
    preview_indexes: &[usize],
    relations: &[RelationRecord],
    character_map: &HashMap<&str, &CharacterRecord>,
    include_unconfirmed_context: bool,
    warnings: &mut Vec<PreviewWarning>,
) -> Vec<PreviewRelation> {
    let relation_map: HashMap<(&str, &str), &RelationRecord> = relations
        .iter()
        .map(|relation| {
            (
                (
                    relation.speaker_character_id.as_str(),
                    relation.listener_character_id.as_str(),
                ),
                relation,
            )
        })
        .collect();
    let mut seen = HashSet::new();
    let mut matched = Vec::new();

    for index in preview_indexes {
        let segment = &segments[*index];
        let (Some(speaker_id), Some(listener_id)) = (
            segment.speaker_id.as_deref(),
            segment.listener_id.as_deref(),
        ) else {
            continue;
        };

        let Some(relation) = relation_map.get(&(speaker_id, listener_id)) else {
            warnings.push(warning(
                "relation_not_found",
                format!("no directed relation found for {speaker_id} -> {listener_id}"),
                Some(segment.id.clone()),
                None,
                None,
                None,
            ));
            continue;
        };
        let strength = context_strength(&relation.status);

        if strength == "weak" {
            warnings.push(warning(
                "weak_relation",
                "matched relation is weak or unconfirmed".to_string(),
                Some(segment.id.clone()),
                None,
                Some(relation.id.clone()),
                None,
            ));

            if !include_unconfirmed_context {
                continue;
            }
        }

        if !seen.insert(relation.id.as_str()) {
            continue;
        }

        matched.push(PreviewRelation {
            id: relation.id.clone(),
            speaker_character_id: relation.speaker_character_id.clone(),
            listener_character_id: relation.listener_character_id.clone(),
            speaker_display_name: character_map
                .get(relation.speaker_character_id.as_str())
                .map(|character| character.display_name.clone()),
            listener_display_name: character_map
                .get(relation.listener_character_id.as_str())
                .map(|character| character.display_name.clone()),
            relation_label: relation.relation_label.clone(),
            addressing: relation.addressing.clone(),
            tone_note: relation.tone_note.clone(),
            translation_note: relation.translation_note.clone(),
            status: relation.status.clone(),
            context_strength: strength,
        });
    }

    matched
}

fn glossary_hits(
    segments: &[SegmentRecord],
    selected_indexes: &[usize],
    surrounding_indexes: &[usize],
    glossary: &[GlossaryTermRecord],
    include_unconfirmed_context: bool,
    warnings: &mut Vec<PreviewWarning>,
) -> Vec<PreviewGlossaryHit> {
    let mut hits = Vec::new();

    for term in glossary {
        if term.source_term.is_empty() {
            continue;
        }

        let mut matched_segments = Vec::new();

        for index in selected_indexes {
            let segment = &segments[*index];
            let match_count = segment.source_text.matches(&term.source_term).count();

            if match_count > 0 {
                matched_segments.push(PreviewGlossaryMatchedSegment {
                    segment_id: segment.id.clone(),
                    scope: "selected",
                    match_count,
                });
            }
        }

        for index in surrounding_indexes {
            let segment = &segments[*index];
            let match_count = segment.source_text.matches(&term.source_term).count();

            if match_count > 0 {
                matched_segments.push(PreviewGlossaryMatchedSegment {
                    segment_id: segment.id.clone(),
                    scope: "surrounding",
                    match_count,
                });
            }
        }

        if matched_segments.is_empty() {
            continue;
        }

        let mut strength = context_strength(&term.status);

        if term.target_term.is_none() {
            strength = "weak";
            warnings.push(warning(
                "glossary_target_missing",
                format!("glossary term {} has no targetTerm", term.source_term),
                matched_segments
                    .first()
                    .map(|matched| matched.segment_id.clone()),
                None,
                None,
                Some(term.id.clone()),
            ));
        }

        if context_strength(&term.status) == "weak" {
            warnings.push(warning(
                "weak_glossary_term",
                format!("glossary term {} is weak or unconfirmed", term.source_term),
                matched_segments
                    .first()
                    .map(|matched| matched.segment_id.clone()),
                None,
                None,
                Some(term.id.clone()),
            ));
        }

        if strength == "weak" && !include_unconfirmed_context {
            continue;
        }

        hits.push(PreviewGlossaryHit {
            id: term.id.clone(),
            source_term: term.source_term.clone(),
            target_term: term.target_term.clone(),
            category: term.category.clone(),
            note: term.note.clone(),
            status: term.status.clone(),
            matched_segments,
            context_strength: strength,
        });
    }

    if hits.is_empty() {
        warnings.push(warning(
            "no_glossary_hits",
            "no glossary terms matched preview segments".to_string(),
            None,
            None,
            None,
            None,
        ));
    }

    hits
}

fn matched_work_contexts(
    segments: &[SegmentRecord],
    selected_indexes: &[usize],
    surrounding_indexes: &[usize],
    work_contexts: &[WorkContextRecord],
    include_unconfirmed_context: bool,
) -> Vec<PreviewWorkContext> {
    let source_order_by_segment_id: HashMap<&str, usize> = segments
        .iter()
        .map(|segment| (segment.id.as_str(), segment.source_order_index))
        .collect();
    let mut matched = Vec::new();

    for context in work_contexts {
        let strength = context_strength(&context.status);

        if strength == "weak" && !include_unconfirmed_context {
            continue;
        }

        let (matched_segment_ids, match_scope) = if context.scope_type == "project" {
            (
                selected_indexes
                    .iter()
                    .map(|index| segments[*index].id.clone())
                    .collect::<Vec<_>>(),
                "project",
            )
        } else {
            let Some(start_segment_id) = context.start_segment_id.as_deref() else {
                continue;
            };
            let Some(end_segment_id) = context.end_segment_id.as_deref() else {
                continue;
            };
            let Some(start_order) = source_order_by_segment_id.get(start_segment_id).copied()
            else {
                continue;
            };
            let Some(end_order) = source_order_by_segment_id.get(end_segment_id).copied() else {
                continue;
            };

            let range_start = start_order.min(end_order);
            let range_end = start_order.max(end_order);

            let selected_matches =
                indexes_in_range(segments, selected_indexes, range_start, range_end);
            let surrounding_matches =
                indexes_in_range(segments, surrounding_indexes, range_start, range_end);

            if selected_matches.is_empty() && surrounding_matches.is_empty() {
                continue;
            }

            let match_scope = if selected_matches.is_empty() {
                "surrounding"
            } else {
                "selected"
            };
            let matched_segment_ids = selected_matches
                .into_iter()
                .chain(surrounding_matches.into_iter())
                .map(|index| segments[index].id.clone())
                .collect();

            (matched_segment_ids, match_scope)
        };

        if matched_segment_ids.is_empty() {
            continue;
        }

        matched.push(PreviewWorkContext {
            id: context.id.clone(),
            scope_type: context.scope_type.clone(),
            name: context.name.clone(),
            summary: context.summary.clone(),
            tone_note: context.tone_note.clone(),
            narration_note: context.narration_note.clone(),
            translation_note: context.translation_note.clone(),
            status: context.status.clone(),
            context_strength: strength,
            matched_segment_ids,
            match_scope,
        });
    }

    matched.sort_by_key(|context| scope_type_order(&context.scope_type));
    matched
}

pub(crate) fn has_active_project_scope_conflict(work_contexts: &[PreviewWorkContext]) -> bool {
    active_project_scope_context_count(work_contexts) > 1
}

fn active_project_scope_context_count(work_contexts: &[PreviewWorkContext]) -> usize {
    work_contexts
        .iter()
        .filter(|context| {
            context.scope_type == "project" && is_active_work_context_status(&context.status)
        })
        .count()
}

fn add_work_context_project_scope_conflict_warning(
    work_contexts: &[PreviewWorkContext],
    warnings: &mut Vec<PreviewWarning>,
) {
    if has_active_project_scope_conflict(work_contexts) {
        warnings.push(warning(
            WORK_CONTEXT_PROJECT_SCOPE_CONFLICT_CODE,
            WORK_CONTEXT_PROJECT_SCOPE_CONFLICT_MESSAGE.to_string(),
            None,
            None,
            None,
            None,
        ));
    }
}

fn add_work_context_overlap_warnings(
    work_contexts: &[PreviewWorkContext],
    warnings: &mut Vec<PreviewWarning>,
) {
    let mut active_by_effective_scope: HashMap<(String, &'static str, Vec<String>), usize> =
        HashMap::new();

    for context in work_contexts.iter().filter(|context| {
        context.scope_type != "project" && is_active_work_context_status(&context.status)
    }) {
        let mut matched_segment_ids = context.matched_segment_ids.clone();
        matched_segment_ids.sort();
        let key = (
            context.scope_type.clone(),
            context.match_scope,
            matched_segment_ids,
        );
        *active_by_effective_scope.entry(key).or_insert(0) += 1;
    }

    for count in active_by_effective_scope.values() {
        if *count > 1 {
            warnings.push(warning(
                "work_context_overlap_conflict",
                "この範囲には同じ粒度の優先文脈が複数あります。翻訳方針が競合する可能性があります。"
                    .to_string(),
                None,
                None,
                None,
                None,
            ));
        }
    }
}

fn indexes_in_range(
    segments: &[SegmentRecord],
    indexes: &[usize],
    start_order: usize,
    end_order: usize,
) -> Vec<usize> {
    indexes
        .iter()
        .copied()
        .filter(|index| {
            let source_order = segments[*index].source_order_index;
            source_order >= start_order && source_order <= end_order
        })
        .collect()
}

fn context_summary(
    relations: &[PreviewRelation],
    glossary_hits: &[PreviewGlossaryHit],
    work_contexts: &[PreviewWorkContext],
) -> Vec<String> {
    let mut summary = Vec::new();

    for relation in relations {
        let speaker = relation
            .speaker_display_name
            .as_deref()
            .unwrap_or(&relation.speaker_character_id);
        let listener = relation
            .listener_display_name
            .as_deref()
            .unwrap_or(&relation.listener_character_id);

        summary.push(format!("{speaker} -> {listener} relation matched"));
    }

    for hit in glossary_hits {
        match hit.target_term.as_deref() {
            Some(target_term) => summary.push(format!("{} -> {}", hit.source_term, target_term)),
            None => summary.push(format!("{} matched without targetTerm", hit.source_term)),
        }
    }

    for context in work_contexts {
        summary.push(format!(
            "{} work context matched ({})",
            context.name, context.scope_type
        ));
    }

    summary
}

fn warning(
    code: &'static str,
    message: String,
    segment_id: Option<String>,
    character_id: Option<String>,
    relation_id: Option<String>,
    glossary_term_id: Option<String>,
) -> PreviewWarning {
    PreviewWarning {
        code,
        severity: "warning",
        message,
        segment_id,
        character_id,
        relation_id,
        glossary_term_id,
    }
}

fn context_strength(status: &str) -> &'static str {
    match status {
        "confirmed" | "manual_fixed" => "strong",
        _ => "weak",
    }
}

fn is_confirmed_character_status(status: &str) -> bool {
    matches!(status, "confirmed" | "manual_fixed")
}

fn is_active_work_context_status(status: &str) -> bool {
    matches!(status, "confirmed" | "manual_fixed")
}

fn scope_type_order(scope_type: &str) -> usize {
    match scope_type {
        "project" => 0,
        "chapter" => 1,
        "scene" => 2,
        "selection" => 3,
        _ => 4,
    }
}

fn load_segments(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<SegmentRecord>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                stable_key,
                COALESCE(corrected_source_text, source_text),
                source_ref_json,
                speaker_id,
                listener_id,
                mapping_status,
                segment_type
            FROM segments
            WHERE project_id = ?1
            ORDER BY display_order ASC, import_order ASC, rowid ASC",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut rows = statement
        .query(params![project_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query segments"))?;
    let mut segments = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?
    {
        let source_order_index = segments.len();
        segments.push(segment_record_from_row(row, source_order_index)?);
    }

    Ok(segments)
}

fn segment_record_from_row(
    row: &Row<'_>,
    source_order_index: usize,
) -> Result<SegmentRecord, ApiError> {
    let source_ref_json: String = row
        .get(3)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?;
    let source_ref = serde_json::from_str(&source_ref_json).map_err(|_| {
        ApiError::bad_request(
            "invalid_source_ref_json",
            "segment source_ref_json must be valid JSON",
        )
    })?;

    Ok(SegmentRecord {
        id: row
            .get(0)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        stable_key: row
            .get(1)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        source_text: row
            .get(2)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        source_ref,
        speaker_id: row
            .get(4)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        listener_id: row
            .get(5)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        mapping_status: row
            .get(6)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        segment_type: row
            .get(7)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read segments"))?,
        source_order_index,
    })
}

// Project QA matches the effective source in each batch. Keep only confirmed
// names and term pairs, without retaining profiles, notes or manuscript text.
#[derive(Default)]
pub(super) struct QaReferences {
    pub names: Vec<(String, String)>,
    pub terms: Vec<(String, String)>,
}

pub(super) fn qa_references(
    connection: &Connection,
    project_id: &str,
    needs_names: bool,
    needs_terms: bool,
) -> Result<QaReferences, ApiError> {
    let mut refs = QaReferences::default();
    if needs_names {
        for c in load_characters(connection, project_id)? {
            if is_confirmed_character_status(&c.status) {
                if let Some(target) = c.target_name {
                    for name in std::iter::once(c.display_name).chain(c.aliases) {
                        refs.names.push((name, target.clone()));
                    }
                }
            }
        }
    }
    if needs_terms {
        for term in load_glossary_terms(connection, project_id)? {
            if context_strength(&term.status) == "strong" && !term.source_term.is_empty() {
                if let Some(target) = term.target_term.filter(|s| !s.is_empty()) {
                    refs.terms.push((term.source_term, target));
                }
            }
        }
    }
    Ok(refs)
}

fn load_characters(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<CharacterRecord>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                display_name,
                target_name,
                aliases_json,
                role,
                profile,
                speech_style,
                first_person,
                second_person,
                status
            FROM characters
            WHERE project_id = ?1
            ORDER BY rowid ASC",
        )
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query characters"))?;
    let mut rows = statement
        .query(params![project_id])
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to query characters"))?;
    let mut characters = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read characters"))?
    {
        characters.push(character_record_from_row(row)?);
    }

    Ok(characters)
}

fn character_record_from_row(row: &Row<'_>) -> Result<CharacterRecord, ApiError> {
    let aliases_json: String = row
        .get(3)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read characters"))?;
    let aliases: Vec<String> = serde_json::from_str(&aliases_json).map_err(|_| {
        ApiError::bad_request(
            "invalid_character_aliases_json",
            "character aliases_json must be valid JSON",
        )
    })?;

    Ok(CharacterRecord {
        id: row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        display_name: row.get(1).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        target_name: row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        aliases,
        role: row.get(4).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        profile: row.get(5).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        speech_style: row.get(6).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        first_person: row.get(7).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        second_person: row.get(8).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
        status: row.get(9).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read characters")
        })?,
    })
}

fn load_relations(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<RelationRecord>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                speaker_character_id,
                listener_character_id,
                relation_label,
                addressing,
                tone_note,
                translation_note,
                status
            FROM character_relations
            WHERE project_id = ?1
            ORDER BY speaker_character_id ASC, listener_character_id ASC, rowid ASC",
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to query character relations")
        })?;
    let mut rows = statement.query(params![project_id]).map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to query character relations")
    })?;
    let mut relations = Vec::new();

    while let Some(row) = rows.next().map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to read character relations")
    })? {
        relations.push(relation_record_from_row(row)?);
    }

    Ok(relations)
}

fn relation_record_from_row(row: &Row<'_>) -> Result<RelationRecord, ApiError> {
    Ok(RelationRecord {
        id: row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        speaker_character_id: row.get(1).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        listener_character_id: row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        relation_label: row.get(3).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        addressing: row.get(4).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        tone_note: row.get(5).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        translation_note: row.get(6).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
        status: row.get(7).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read character relations")
        })?,
    })
}

fn load_glossary_terms(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<GlossaryTermRecord>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                source_term,
                target_term,
                category,
                note,
                status
            FROM glossary_terms
            WHERE project_id = ?1
            ORDER BY source_term ASC, rowid ASC",
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to query glossary terms")
        })?;
    let mut rows = statement.query(params![project_id]).map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to query glossary terms")
    })?;
    let mut glossary = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read glossary terms"))?
    {
        glossary.push(glossary_term_record_from_row(row)?);
    }

    Ok(glossary)
}

fn glossary_term_record_from_row(row: &Row<'_>) -> Result<GlossaryTermRecord, ApiError> {
    Ok(GlossaryTermRecord {
        id: row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        source_term: row.get(1).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        target_term: row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        category: row.get(3).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        note: row.get(4).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
        status: row.get(5).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read glossary terms")
        })?,
    })
}

fn load_work_contexts(
    connection: &Connection,
    project_id: &str,
) -> Result<Vec<WorkContextRecord>, ApiError> {
    let mut statement = connection
        .prepare(
            "SELECT
                id,
                scope_type,
                name,
                summary,
                tone_note,
                narration_note,
                translation_note,
                status,
                start_segment_id,
                end_segment_id
            FROM work_contexts
            WHERE project_id = ?1
            ORDER BY rowid ASC",
        )
        .map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to query work contexts")
        })?;
    let mut rows = statement.query(params![project_id]).map_err(|_| {
        ApiError::bad_request("invalid_project_db", "failed to query work contexts")
    })?;
    let mut contexts = Vec::new();

    while let Some(row) = rows
        .next()
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read work contexts"))?
    {
        contexts.push(work_context_record_from_row(row)?);
    }

    Ok(contexts)
}

fn work_context_record_from_row(row: &Row<'_>) -> Result<WorkContextRecord, ApiError> {
    Ok(WorkContextRecord {
        id: row.get(0).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        scope_type: row.get(1).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        name: row.get(2).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        summary: row.get(3).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        tone_note: row.get(4).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        narration_note: row.get(5).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        translation_note: row.get(6).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        status: row.get(7).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        start_segment_id: row.get(8).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
        end_segment_id: row.get(9).map_err(|_| {
            ApiError::bad_request("invalid_project_db", "failed to read work contexts")
        })?,
    })
}
