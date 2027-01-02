mod checkers;
pub(crate) mod engine;
pub(crate) mod project;
pub(crate) use engine::QaConfiguration;

use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{params_from_iter, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::context_preview::{
    build_context_preview, ContextPreviewRequest, ContextPreviewResponse,
};
use crate::projects::{open_project, OpenProjectRequest};
use crate::storage::open_project_database;
use crate::{current_timestamp, validated_project_path, ApiError};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
/// Legacy wire adapter only. Canonical dispatch uses QaConfiguration.
pub(crate) struct QaRules {
    pub(crate) forbid_kanji: bool,
    pub(crate) check_mandatory_terms: bool,
}

impl Default for QaRules {
    fn default() -> Self {
        Self {
            forbid_kanji: false,
            check_mandatory_terms: true,
        }
    }
}

impl QaRules {
    pub(crate) fn configuration(&self) -> QaConfiguration {
        let mut config = QaConfiguration::default();
        for (enabled, checker) in [
            (self.forbid_kanji, "forbid_kanji"),
            (self.check_mandatory_terms, "mandatory_terms"),
        ] {
            if enabled {
                let id = format!("legacy.{checker}");
                config.rules.push(engine::QaRuleDefinition {
                    id: id.clone(),
                    checker: checker.into(),
                    parameters: serde_json::json!({}),
                });
                config.applications.push(engine::QaRuleApplication {
                    rule_id: id,
                    scope: engine::QaScope::Targets,
                });
            }
        }
        config
    }
}
pub(crate) fn effective_configuration(
    config: Option<&QaConfiguration>,
    legacy: &QaRules,
) -> Result<QaConfiguration, ApiError> {
    let config = config.cloned().unwrap_or_else(|| legacy.configuration());
    config.validate()?;
    Ok(config)
}
pub(crate) fn validate_project_configuration(
    project_path: &str,
    config: &QaConfiguration,
) -> Result<(), ApiError> {
    let ids = config.segment_ids();
    if ids.is_empty() {
        return Ok(());
    }
    let path = validated_project_path(project_path)?;
    let connection =
        open_project_database(&path.join("project.db"), OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read QA scopes"))?;
    for id in ids {
        let exists: bool = connection
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM segments WHERE id=?1)",
                [id],
                |r| r.get(0),
            )
            .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read QA scopes"))?;
        if !exists {
            return Err(ApiError::not_found(
                "segment_not_found",
                "a configured QA segment does not exist",
            ));
        }
    }
    Ok(())
}

fn present_non_null<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CurrentQaRequest {
    project_path: String,
    segment_ids: Option<Vec<String>>,
    #[serde(default, deserialize_with = "present_non_null")]
    rules: Option<QaRules>,
    #[serde(default, deserialize_with = "present_non_null")]
    qa_config: Option<QaConfiguration>,
}

#[derive(Debug, Clone)]
pub(crate) struct QaTarget {
    pub(crate) segment_id: String,
    pub(crate) display_order_number: Option<i64>,
    pub(crate) mandatory_terms: Vec<(String, String)>,
    pub(crate) names: Vec<super::names::NameMatch>,
    pub(crate) dialogue: Option<checkers::DialogueEvidence>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QaFinding {
    pub(crate) rule_id: Option<String>,
    pub(crate) code: &'static str,
    pub(crate) characters: Option<String>,
    pub(crate) source_term: Option<String>,
    pub(crate) target_term: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) glossary_target: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QaSegment {
    pub(crate) segment_id: String,
    pub(crate) display_order_number: Option<i64>,
    pub(crate) state: &'static str,
    pub(crate) checked_term_count: usize,
    pub(crate) findings: Vec<QaFinding>,
    pub(crate) rule_results: Vec<engine::QaRuleResult>,
}

impl QaSegment {
    pub(crate) fn empty(id: String, state: &'static str) -> Self {
        Self {
            segment_id: id,
            display_order_number: None,
            state,
            checked_term_count: 0,
            findings: Vec::new(),
            rule_results: Vec::new(),
        }
    }

    pub(crate) fn set_state(&mut self, state: &'static str) {
        self.state = state;
        if state != "available" {
            self.checked_term_count = 0;
            self.findings.clear();
            for result in &mut self.rule_results {
                if result.status != "not_applicable" || result.reason != Some("outside_scope") {
                    result.status = "not_checked";
                    result.reason = Some("translation_unavailable");
                    result.checked_items = 0;
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QaCompletion {
    pub(crate) status: &'static str,
    pub(crate) expected_count: usize,
    pub(crate) available_count: usize,
    pub(crate) missing_count: usize,
    pub(crate) failed_count: usize,
    pub(crate) skipped_count: usize,
    pub(crate) pending_count: usize,
    pub(crate) unverified_count: usize,
    pub(crate) duplicate_segment_ids: Vec<String>,
    pub(crate) unexpected_segment_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QaTrace {
    pub(crate) provider_called: bool,
    pub(crate) persisted: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QaReport {
    pub(crate) basis: &'static str,
    pub(crate) stage: &'static str,
    pub(crate) generated_at: String,
    pub(crate) rules: QaRules,
    pub(crate) configuration: QaConfiguration,
    pub(crate) completion: QaCompletion,
    pub(crate) segments: Vec<QaSegment>,
    pub(crate) trace: QaTrace,
}

#[cfg(test)]
pub(crate) fn report(
    basis: &'static str,
    stage: &'static str,
    rules: QaRules,
    segments: Vec<QaSegment>,
    observed_ids: &[String],
) -> QaReport {
    let configuration = rules.configuration();
    report_configured(basis, stage, rules, segments, observed_ids, configuration)
}
pub(crate) fn report_configured(
    basis: &'static str,
    stage: &'static str,
    rules: QaRules,
    mut segments: Vec<QaSegment>,
    observed_ids: &[String],
    configuration: QaConfiguration,
) -> QaReport {
    for row in &mut segments {
        if row.rule_results.is_empty() {
            row.rule_results = engine::unchecked_results(
                &row.segment_id,
                row.state == "available",
                &configuration,
            );
        }
    }
    let expected: HashSet<&str> = segments.iter().map(|s| s.segment_id.as_str()).collect();
    let mut seen = HashSet::new();
    let mut duplicates = Vec::new();
    let mut unexpected = Vec::new();
    for id in observed_ids {
        if !seen.insert(id.as_str()) && !duplicates.contains(id) {
            duplicates.push(id.clone());
        }
        if !expected.contains(id.as_str()) && !unexpected.contains(id) {
            unexpected.push(id.clone());
        }
    }
    for row in &mut segments {
        if row.state == "available" && !seen.contains(row.segment_id.as_str()) {
            row.set_state("missing");
        }
    }
    let count = |state| segments.iter().filter(|s| s.state == state).count();
    let available_count = count("available");
    let skipped_count = count("skipped");
    QaReport {
        basis,
        stage,
        generated_at: current_timestamp(),
        rules,
        configuration,
        completion: QaCompletion {
            status: if available_count + skipped_count == segments.len()
                && duplicates.is_empty()
                && unexpected.is_empty()
            {
                "complete"
            } else {
                "incomplete"
            },
            expected_count: segments.len(),
            available_count,
            skipped_count,
            missing_count: count("missing"),
            failed_count: count("failed"),
            pending_count: count("pending"),
            unverified_count: count("unverified"),
            duplicate_segment_ids: duplicates,
            unexpected_segment_ids: unexpected,
        },
        segments,
        trace: QaTrace {
            provider_called: false,
            persisted: false,
        },
    }
}

pub(crate) fn preview_report(
    targets: &[QaTarget],
    translated: &BTreeMap<String, String>,
    rules: QaRules,
    configuration: QaConfiguration,
) -> QaReport {
    let rows = targets
        .iter()
        .map(|target| {
            engine::check_target(
                target,
                translated.get(&target.segment_id).map(String::as_str),
                &configuration,
            )
        })
        .collect();
    report_configured(
        "execution_request",
        "preview",
        rules,
        rows,
        &translated.keys().cloned().collect::<Vec<_>>(),
        configuration,
    )
}

// Freeze each row's evidence from the actual outgoing context.
// Never reconstruct historical applicability from a later Context Estimate.
pub(crate) fn freeze_prompt_targets<'a>(
    sources: impl Iterator<Item = (&'a String, &'a str)>,
    context: Option<&Value>,
    configuration: &QaConfiguration,
) -> Vec<QaTarget> {
    let mut names = super::names::NameIndex::default();
    if configuration.needs("character_names") {
        if let Some(locks) =
            context.and_then(|c| c["nameLockPolicy"]["characterNameLocks"].as_array())
        {
            for lock in locks.iter().filter(|l| l["contextStrength"] == "strong") {
                let Some(target) = lock["targetName"].as_str() else {
                    continue;
                };
                if let Some(source) = lock["sourceName"].as_str() {
                    names.add(source, target);
                }
                if let Some(aliases) = lock["aliases"].as_array() {
                    for alias in aliases.iter().filter_map(Value::as_str) {
                        names.add(alias, target);
                    }
                }
            }
        }
    }
    sources
        .map(|(id, source_text)| {
            let mut terms = Vec::new();
            if let Some(context) = context {
                let app = context["layerApplications"]["targets"]
                    .as_array()
                    .and_then(|apps| {
                        apps.iter()
                            .find(|a| a["referenceSegmentId"].as_str() == Some(id))
                    });
                if let Some(indexes) = app.and_then(|a| a["glossaryIndexes"].as_array()) {
                    for index in indexes {
                        let Some(hit) = index
                            .as_u64()
                            .and_then(|i| context["glossaryHits"].get(i as usize))
                        else {
                            continue;
                        };
                        let Some(source) = hit["sourceTerm"].as_str() else {
                            continue;
                        };
                        let Some(target) = hit["targetTerm"].as_str().filter(|t| !t.is_empty())
                        else {
                            continue;
                        };
                        let direct = hit["matchedSegments"].as_array().is_some_and(|matches| {
                            matches.iter().any(|m| {
                                m["referenceSegmentId"].as_str() == Some(id)
                                    && m["scope"] == "selected"
                            })
                        });
                        let mandatory = context["terminologyPolicy"]["mandatoryTerminology"]
                            .as_array()
                            .is_some_and(|rules| {
                                rules.iter().any(|r| {
                                    r["sourceTerm"] == source
                                        && r["targetTerm"] == target
                                        && r["contextStrength"] == "strong"
                                })
                            });
                        if direct && mandatory && hit["contextStrength"] == "strong" {
                            let pair = (source.to_owned(), target.to_owned());
                            if !terms.contains(&pair) {
                                terms.push(pair);
                            }
                        }
                    }
                }
            }
            QaTarget {
                segment_id: id.clone(),
                display_order_number: None,
                names: names.matches(source_text, &terms),
                mandatory_terms: terms,
                dialogue: None,
            }
        })
        .collect()
}

#[cfg(test)]
pub(crate) fn check_target(target: &QaTarget, text: Option<&str>, rules: &QaRules) -> QaSegment {
    engine::check_target(target, text, &rules.configuration())
}

fn is_han_ideograph(c: char) -> bool {
    matches!(c as u32, 0x3400..=0x4dbf | 0x4e00..=0x9fff | 0xf900..=0xfaff |
        0x20000..=0x2a6df | 0x2a700..=0x2b73f | 0x2b740..=0x2b81f |
        0x2b820..=0x2ceaf | 0x2ceb0..=0x2ebef | 0x2ebf0..=0x2ee5f |
        0x2f800..=0x2fa1f | 0x30000..=0x3134f | 0x31350..=0x323af |
        0x323b0..=0x3347f)
}

fn saved_state(status: &str) -> &'static str {
    match status {
        "error" => "failed",
        "untranslated" => "missing",
        "machine_translated" | "needs_review" | "reviewed" | "manual_fixed" => "available",
        _ => "unverified",
    }
}

impl CurrentQaRequest {
    fn configuration(&self) -> Result<(QaRules, QaConfiguration), ApiError> {
        if self.rules.is_some() && self.qa_config.is_some() {
            return Err(ApiError::bad_request(
                "validation_error",
                "choose rules or qaConfig, not both",
            ));
        }
        let legacy = self.rules.clone().unwrap_or_default();
        let config = effective_configuration(self.qa_config.as_ref(), &legacy)?;
        Ok((legacy, config))
    }
}

fn target_limit() -> ApiError {
    ApiError::bad_request(
        "qa_target_limit",
        "QA supports at most 500 targets; select a smaller range",
    )
}

fn state_changed() -> ApiError {
    ApiError::conflict(
        "qa_state_changed",
        "Project data changed during QA; retry manually",
    )
}

fn check_saved(
    target: &QaTarget,
    text: Option<&str>,
    state: &'static str,
    config: &QaConfiguration,
) -> QaSegment {
    let mut row = engine::check_target(target, text, config);
    if state != "available" {
        row.set_state(state);
    }
    row
}

pub(crate) fn check_current(request: CurrentQaRequest) -> Result<QaReport, ApiError> {
    if request.segment_ids.is_none() {
        project::single_batch(request)
    } else {
        check_current_with_preview(request, build_context_preview)
    }
}

pub(crate) fn check_current_with_preview(
    request: CurrentQaRequest,
    preview: impl FnOnce(ContextPreviewRequest) -> Result<ContextPreviewResponse, ApiError>,
) -> Result<QaReport, ApiError> {
    let (legacy, configuration) = request.configuration()?;
    validate_project_configuration(&request.project_path, &configuration)?;
    if let Some(ids) = &request.segment_ids {
        let unique: HashSet<_> = ids.iter().collect();
        if ids.is_empty()
            || ids.len() > project::BATCH_SIZE
            || unique.len() != ids.len()
            || ids.iter().any(|id| id.trim().is_empty())
        {
            return Err(ApiError::bad_request(
                "validation_error",
                "segmentIds must contain 1..500 unique non-empty IDs",
            ));
        }
    }
    let project = open_project(OpenProjectRequest {
        project_path: request.project_path.clone(),
    })?;
    let path = validated_project_path(&request.project_path)?;
    let connection =
        open_project_database(&path.join("project.db"), OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(
            |_| ApiError::bad_request("invalid_project_db", "project.db must be valid SQLite"),
        )?;
    // Context preview opens its own read-only connection. Refuse a result if a
    // writer commits between these reads instead of mixing two valid versions.
    let data_version = || {
        connection
            .query_row("PRAGMA data_version", [], |row| row.get::<_, i64>(0))
            .map_err(|_| {
                ApiError::bad_request("invalid_project_db", "failed to read QA data version")
            })
    };
    let initial_version = data_version()?;
    let mut values = vec![project.project_id.clone()];
    let filter = match &request.segment_ids {
        Some(ids) => {
            values.extend(ids.iter().cloned());
            format!(" AND id IN ({})", vec!["?"; ids.len()].join(","))
        }
        None => String::new(),
    };
    let sql = format!("SELECT id, display_order, translated_text, translation_status FROM segments WHERE project_id = ?{filter} ORDER BY display_order ASC, import_order ASC, rowid ASC LIMIT 501");
    let mut statement = connection
        .prepare(&sql)
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read QA targets"))?;
    let records = statement
        .query_map(params_from_iter(values), |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .and_then(|rows| rows.collect::<Result<Vec<_>, _>>())
        .map_err(|_| ApiError::bad_request("invalid_project_db", "failed to read QA targets"))?;
    if records.len() > project::BATCH_SIZE {
        return Err(target_limit());
    }
    if request
        .segment_ids
        .as_ref()
        .is_some_and(|ids| ids.len() != records.len())
    {
        return Err(ApiError::not_found(
            "segment_not_found",
            "a QA target does not exist in this project",
        ));
    }
    let ids: Vec<_> = records.iter().map(|r| r.0.clone()).collect();
    let mut terms = HashMap::<String, Vec<(String, String)>>::new();
    let needs_names = configuration.needs("character_names");
    let mut names = HashMap::new();
    let needs_terms = needs_names || configuration.needs("applied_mandatory_terms");
    let needs_dialogues = configuration.needs("saved_dialogue");
    let mut dialogues = HashMap::new();
    if (needs_terms || needs_dialogues) && !ids.is_empty() {
        let preview = preview(ContextPreviewRequest {
            project_path: request.project_path,
            segment_ids: ids.clone(),
            include_surrounding_segments: false,
            surrounding_before: 0,
            surrounding_after: 0,
            include_characters: needs_names,
            include_relations: false,
            include_glossary: needs_terms,
            include_unconfirmed_context: false,
        })?;
        if needs_dialogues {
            let available = records
                .iter()
                .filter_map(|(id, _, text, status)| {
                    let text = text.as_deref().filter(|t| !t.trim().is_empty())?;
                    (saved_state(status) == "available").then_some((id.as_str(), text))
                })
                .collect();
            dialogues = checkers::assess_dialogues(&preview, &available, &configuration);
        }
        for hit in preview
            .glossary_hits
            .iter()
            .filter(|h| h.context_strength == "strong")
        {
            if let Some(target) = hit.target_term.as_ref().filter(|t| !t.is_empty()) {
                for matched in hit
                    .matched_segments
                    .iter()
                    .filter(|m| m.scope == "selected")
                {
                    terms
                        .entry(matched.segment_id.clone())
                        .or_default()
                        .push((hit.source_term.clone(), target.clone()));
                }
            }
        }
        if needs_names {
            let index = super::names::NameIndex::from_characters(&preview.involved_characters);
            for segment in &preview.selected_segments {
                let hits = terms
                    .get(&segment.segment_id)
                    .map(Vec::as_slice)
                    .unwrap_or_default();
                names.insert(
                    segment.segment_id.clone(),
                    index.matches(&segment.source_text, hits),
                );
            }
        }
    }
    if data_version()? != initial_version {
        return Err(state_changed());
    }
    let segments = records
        .iter()
        .map(|(id, order, text, status)| {
            let target = QaTarget {
                segment_id: id.clone(),
                display_order_number: Some(*order),
                mandatory_terms: terms.remove(id).unwrap_or_default(),
                names: names.remove(id).unwrap_or_default(),
                dialogue: needs_dialogues.then(|| dialogues.remove(id).unwrap_or_default()),
            };
            check_saved(
                &target,
                text.as_deref(),
                saved_state(status),
                &configuration,
            )
        })
        .collect();
    Ok(report_configured(
        "current_settings",
        "saved_current",
        legacy,
        segments,
        &ids,
        configuration,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translation_qa_han_boundaries_and_explicit_rules() {
        let target = QaTarget {
            segment_id: "one".into(),
            display_order_number: Some(1),
            mandatory_terms: Vec::new(),
            names: vec![],
            dialogue: None,
        };
        assert!(
            check_target(&target, Some("漢字 ですわ 拙者"), &QaRules::default())
                .findings
                .is_empty()
        );
        let rules = QaRules {
            forbid_kanji: true,
            ..QaRules::default()
        };
        assert!(
            check_target(&target, Some("ひらがな カタカナ 々 〆 Eve"), &rules)
                .findings
                .is_empty()
        );
        for c in [
            '漢',
            '\u{3400}',
            '\u{f900}',
            '\u{20000}',
            '\u{2ebf0}',
            '\u{30000}',
            '\u{31350}',
            '\u{323b0}',
        ] {
            assert_eq!(
                check_target(&target, Some(&c.to_string()), &rules)
                    .findings
                    .len(),
                1
            );
        }
        let row = check_target(&target, Some("漢漢字"), &rules);
        assert_eq!(row.findings[0].characters.as_deref(), Some("漢字"));
    }

    #[test]
    fn translation_qa_completion_is_not_a_quality_verdict() {
        let mut rows: Vec<_> = (0..151)
            .map(|i| QaSegment::empty(format!("s{i}"), "available"))
            .collect();
        for row in &mut rows[140..145] {
            row.set_state("failed");
        }
        let ids: Vec<_> = rows
            .iter()
            .filter(|s| s.state == "available")
            .map(|s| s.segment_id.clone())
            .collect();
        let result = report(
            "execution_request",
            "saved_run",
            QaRules::default(),
            rows.clone(),
            &ids,
        );
        assert_eq!(result.completion.available_count, 146);
        assert_eq!(result.completion.failed_count, 5);
        assert_eq!(result.completion.missing_count, 0);
        assert_eq!(result.completion.status, "incomplete");
        for row in &mut rows[140..145] {
            row.set_state("pending");
        }
        assert_eq!(
            report(
                "execution_request",
                "saved_run",
                QaRules::default(),
                rows.clone(),
                &ids
            )
            .completion
            .pending_count,
            5
        );
        for row in &mut rows[140..145] {
            row.set_state("skipped");
        }
        assert_eq!(
            report(
                "execution_request",
                "saved_run",
                QaRules::default(),
                rows,
                &ids
            )
            .completion
            .status,
            "complete"
        );
        let result = report(
            "execution_request",
            "preview",
            QaRules::default(),
            vec![QaSegment::empty("one".into(), "available")],
            &["one".into(), "one".into(), "extra".into()],
        );
        assert_eq!(result.completion.duplicate_segment_ids, ["one"]);
        assert_eq!(result.completion.unexpected_segment_ids, ["extra"]);
        assert_eq!(result.completion.status, "incomplete");
    }
}
