//! Request-local QA definitions, scope resolution, and checker dispatch.
use super::{QaFinding, QaSegment, QaTarget};
use crate::ApiError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

fn empty_parameters() -> Value {
    serde_json::json!({})
}
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct QaConfiguration {
    pub(crate) rules: Vec<QaRuleDefinition>,
    pub(crate) applications: Vec<QaRuleApplication>,
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct QaRuleDefinition {
    pub(crate) id: String,
    pub(crate) checker: String,
    #[serde(default = "empty_parameters")]
    pub(crate) parameters: Value,
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct QaRuleApplication {
    pub(crate) rule_id: String,
    pub(crate) scope: QaScope,
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum QaScope {
    Targets,
    Segments {
        #[serde(rename = "segmentIds")]
        segment_ids: Vec<String>,
    },
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QaRuleResult {
    pub(crate) rule_id: String,
    pub(crate) checker: String,
    pub(crate) status: &'static str,
    pub(crate) reason: Option<&'static str>,
    pub(crate) checked_items: usize,
}
#[derive(Serialize)]
pub(crate) struct LocalizedLabel {
    pub(crate) ja: &'static str,
    pub(crate) en: &'static str,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CheckerDescriptor {
    pub(crate) id: &'static str,
    pub(crate) label: LocalizedLabel,
    pub(crate) requires: &'static str,
}
pub(crate) enum Skip {
    NotApplicable(&'static str),
    NotChecked(&'static str),
}
pub(crate) struct CheckOutput {
    pub(crate) checked_items: usize,
    pub(crate) checked_terms: usize,
    pub(crate) findings: Vec<QaFinding>,
    pub(crate) skip: Option<Skip>,
}
pub(crate) trait QaChecker: Sync {
    fn descriptor(&self) -> CheckerDescriptor;
    fn validate_parameters(&self, parameters: &Value) -> bool;
    fn check(&self, target: &QaTarget, text: &str, rule: &QaRuleDefinition) -> CheckOutput;
}
pub(crate) fn catalog() -> Vec<CheckerDescriptor> {
    super::checkers::CHECKERS
        .iter()
        .map(|c| c.descriptor())
        .collect()
}
impl QaConfiguration {
    pub(crate) fn validate(&self) -> Result<(), ApiError> {
        let invalid = || {
            ApiError::bad_request(
                "validation_error",
                "invalid QA definitions, parameters, or applications",
            )
        };
        if self.rules.len() > 32 || self.applications.len() > 64 {
            return Err(invalid());
        }
        let mut ids = HashSet::new();
        for rule in &self.rules {
            if rule.id.trim().is_empty()
                || rule.id.len() > 128
                || rule.checker.trim().is_empty()
                || rule.checker.len() > 128
                || !ids.insert(&rule.id)
                || !rule.parameters.is_object()
                || rule.parameters.to_string().len() > 4096
            {
                return Err(invalid());
            }
            if let Some(checker) = super::checkers::CHECKERS
                .iter()
                .find(|c| c.descriptor().id == rule.checker)
            {
                if !checker.validate_parameters(&rule.parameters) {
                    return Err(invalid());
                }
            }
        }
        let mut all_segments = HashSet::new();
        for app in &self.applications {
            if !ids.contains(&app.rule_id) {
                return Err(invalid());
            }
            if let QaScope::Segments { segment_ids } = &app.scope {
                let unique: HashSet<_> = segment_ids.iter().collect();
                if segment_ids.is_empty()
                    || segment_ids.len() > 500
                    || unique.len() != segment_ids.len()
                    || segment_ids.iter().any(|id| id.trim().is_empty())
                {
                    return Err(invalid());
                }
                all_segments.extend(segment_ids);
            }
        }
        if all_segments.len() > 500 {
            return Err(invalid());
        }
        Ok(())
    }
    pub(crate) fn applies(&self, rule_id: &str, segment_id: &str) -> bool {
        self.applications.iter().any(|a| {
            a.rule_id == rule_id
                && match &a.scope {
                    QaScope::Targets => true,
                    QaScope::Segments { segment_ids } => {
                        segment_ids.iter().any(|id| id == segment_id)
                    }
                }
        })
    }
    pub(crate) fn needs(&self, evidence: &str) -> bool {
        self.rules.iter().any(|r| {
            self.applications.iter().any(|a| a.rule_id == r.id)
                && super::checkers::CHECKERS
                    .iter()
                    .any(|c| c.descriptor().id == r.checker && c.descriptor().requires == evidence)
        })
    }
    pub(crate) fn segment_ids(&self) -> HashSet<&str> {
        self.applications
            .iter()
            .flat_map(|a| match &a.scope {
                QaScope::Targets => &[][..],
                QaScope::Segments { segment_ids } => segment_ids.as_slice(),
            })
            .map(String::as_str)
            .collect()
    }
}
pub(crate) fn unchecked_results(
    id: &str,
    available: bool,
    config: &QaConfiguration,
) -> Vec<QaRuleResult> {
    config
        .rules
        .iter()
        .map(|rule| {
            let applies = config.applies(&rule.id, id);
            QaRuleResult {
                rule_id: rule.id.clone(),
                checker: rule.checker.clone(),
                status: if applies {
                    "not_checked"
                } else {
                    "not_applicable"
                },
                reason: Some(if !applies {
                    "outside_scope"
                } else if available {
                    "result_unavailable"
                } else {
                    "translation_unavailable"
                }),
                checked_items: 0,
            }
        })
        .collect()
}
pub(crate) fn check_target(
    target: &QaTarget,
    text: Option<&str>,
    config: &QaConfiguration,
) -> QaSegment {
    check_with_registry(target, text, config, super::checkers::CHECKERS)
}
pub(crate) fn check_with_registry(
    target: &QaTarget,
    text: Option<&str>,
    config: &QaConfiguration,
    registry: &[&dyn QaChecker],
) -> QaSegment {
    let mut row = QaSegment::empty(target.segment_id.clone(), "missing");
    row.display_order_number = target.display_order_number;
    row.rule_results = unchecked_results(&target.segment_id, false, config);
    let Some(text) = text.filter(|s| !s.trim().is_empty()) else {
        return row;
    };
    row.state = "available";
    for (rule, result) in config.rules.iter().zip(&mut row.rule_results) {
        if !config.applies(&rule.id, &target.segment_id) {
            continue;
        }
        let Some(checker) = registry.iter().find(|c| c.descriptor().id == rule.checker) else {
            result.status = "unsupported";
            result.reason = Some("checker_unavailable");
            continue;
        };
        let output = checker.check(target, text, rule);
        (result.status, result.reason) = match output.skip {
            Some(Skip::NotChecked(reason)) => ("not_checked", Some(reason)),
            Some(Skip::NotApplicable(reason)) => ("not_applicable", Some(reason)),
            None => ("checked", None),
        };
        result.checked_items = output.checked_items;
        row.checked_term_count += output.checked_terms;
        for mut finding in output.findings {
            finding.rule_id = Some(rule.id.clone());
            row.findings.push(finding);
        }
    }
    row
}
