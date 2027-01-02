//! Registered checkers for request-local rules and saved rechecks.
use super::engine::{
    CheckOutput, CheckerDescriptor, LocalizedLabel, QaChecker, QaRuleDefinition, Skip,
};
use super::{is_han_ideograph, QaFinding, QaTarget};
use serde_json::Value;
mod character_names;
mod dialogue_quotes;
pub(super) use dialogue_quotes::{assess_dialogues, DialogueEvidence, Passage};

struct ForbidKanji;
struct MandatoryTerms;
pub(crate) static CHECKERS: &[&dyn QaChecker] = &[
    &ForbidKanji,
    &MandatoryTerms,
    &dialogue_quotes::DialogueQuotes,
    &character_names::CharacterNames,
];
fn no_parameters(value: &Value) -> bool {
    value.as_object().is_some_and(|m| m.is_empty())
}
impl QaChecker for ForbidKanji {
    fn descriptor(&self) -> CheckerDescriptor {
        CheckerDescriptor {
            id: "forbid_kanji",
            label: LocalizedLabel {
                ja: "漢字の使用を検査",
                en: "Check for kanji",
            },
            requires: "explicit_qa_rule",
        }
    }
    fn validate_parameters(&self, p: &Value) -> bool {
        no_parameters(p)
    }
    fn check(&self, _target: &QaTarget, text: &str, _rule: &QaRuleDefinition) -> CheckOutput {
        let mut sample = String::new();
        for c in text.chars().filter(|c| is_han_ideograph(*c)) {
            if !sample.contains(c) && sample.chars().count() < 8 {
                sample.push(c);
            }
        }
        let findings = if sample.is_empty() {
            vec![]
        } else {
            vec![QaFinding {
                glossary_target: None,
                rule_id: None,
                code: "forbidden_kanji",
                characters: Some(sample),
                source_term: None,
                target_term: None,
            }]
        };
        CheckOutput {
            checked_items: 1,
            checked_terms: 0,
            findings,
            skip: None,
        }
    }
}
impl QaChecker for MandatoryTerms {
    fn descriptor(&self) -> CheckerDescriptor {
        CheckerDescriptor {
            id: "mandatory_terms",
            label: LocalizedLabel {
                ja: "適用された必須用語を照合",
                en: "Check applicable mandatory terms",
            },
            requires: "applied_mandatory_terms",
        }
    }
    fn validate_parameters(&self, p: &Value) -> bool {
        no_parameters(p)
    }
    fn check(&self, target: &QaTarget, text: &str, _rule: &QaRuleDefinition) -> CheckOutput {
        let findings = target
            .mandatory_terms
            .iter()
            .filter(|(_, required)| !text.contains(required.as_str()))
            .map(|(source, required)| QaFinding {
                glossary_target: None,
                rule_id: None,
                code: "missing_required_term",
                characters: None,
                source_term: Some(source.clone()),
                target_term: Some(required.clone()),
            })
            .collect();
        CheckOutput {
            checked_items: target.mandatory_terms.len(),
            checked_terms: target.mandatory_terms.len(),
            findings,
            skip: target
                .mandatory_terms
                .is_empty()
                .then_some(Skip::NotApplicable("no_applied_terms")),
        }
    }
}
