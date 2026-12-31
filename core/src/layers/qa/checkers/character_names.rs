use super::{
    CheckOutput, CheckerDescriptor, LocalizedLabel, QaChecker, QaFinding, QaRuleDefinition,
    QaTarget, Skip,
};
use crate::layers::names::matched_names;
use serde_json::Value;

pub(super) struct CharacterNames;

impl QaChecker for CharacterNames {
    fn descriptor(&self) -> CheckerDescriptor {
        CheckerDescriptor {
            id: "character_names",
            label: LocalizedLabel {
                ja: "人物の訳名と用語を照合",
                en: "Check character names and glossary conflicts",
            },
            requires: "character_names",
        }
    }

    fn validate_parameters(&self, p: &Value) -> bool {
        let Some(params) = p.as_object() else {
            return false;
        };
        params.is_empty()
            || params.len() == 1
                && params
                    .get("allowedAliases")
                    .and_then(Value::as_array)
                    .is_some_and(|pairs| {
                        pairs.len() <= 16
                            && pairs.iter().all(|pair| {
                                pair.as_array().is_some_and(|items| {
                                    items.len() == 2
                                        && items.iter().all(|s| {
                                            s.as_str().is_some_and(|v| {
                                                !v.trim().is_empty() && v == v.trim()
                                            })
                                        })
                                })
                            })
                    })
    }

    fn check(&self, target: &QaTarget, text: &str, rule: &QaRuleDefinition) -> CheckOutput {
        let aliases = rule.parameters["allowedAliases"].as_array();
        let spellings = target
            .names
            .iter()
            .map(|n| n.target.as_str())
            .chain(
                aliases
                    .into_iter()
                    .flatten()
                    .filter(|pair| target.names.iter().any(|n| pair[0] == n.target))
                    .filter_map(|pair| pair[1].as_str()),
            )
            .collect::<std::collections::BTreeSet<_>>();
        let present = matched_names(text, spellings);
        let mut findings = Vec::new();
        for name in &target.names {
            // Don't insist on either spelling while the two instructions disagree.
            let code = if name.glossary_target.is_some() {
                "character_glossary_conflict"
            } else if present.contains(name.target.as_str())
                || aliases.is_some_and(|pairs| {
                    pairs.iter().any(|pair| {
                        pair[0] == name.target
                            && pair[1]
                                .as_str()
                                .is_some_and(|alias| present.contains(alias))
                    })
                })
            {
                continue;
            } else {
                "missing_character_name"
            };
            findings.push(QaFinding {
                rule_id: None,
                code,
                characters: None,
                source_term: Some(name.source.clone()),
                target_term: Some(name.target.clone()),
                glossary_target: name.glossary_target.clone(),
            });
        }
        CheckOutput {
            checked_items: target.names.len(),
            checked_terms: 0,
            findings,
            skip: target
                .names
                .is_empty()
                .then_some(Skip::NotApplicable("no_character_names")),
        }
    }
}
