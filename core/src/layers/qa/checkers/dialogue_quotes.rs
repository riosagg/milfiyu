use super::{
    no_parameters, CheckOutput, CheckerDescriptor, LocalizedLabel, QaChecker, QaFinding,
    QaRuleDefinition, QaTarget, Skip,
};
use crate::layers::context_preview::ContextPreviewResponse;
use crate::layers::qa::QaConfiguration;
use serde_json::Value;
use std::collections::HashMap;

pub(super) struct DialogueQuotes;
const ID: &str = "dialogue_quotes";

#[derive(Debug, Clone, Copy)]
pub(crate) enum Assessment {
    Partial,
    NoMarks,
    Checked,
    Review,
}
pub(crate) type DialogueEvidence = HashMap<String, Assessment>;

impl QaChecker for DialogueQuotes {
    fn descriptor(&self) -> CheckerDescriptor {
        CheckerDescriptor {
            id: ID,
            label: LocalizedLabel {
                ja: "複数行の会話でかぎ括弧を照合",
                en: "Check 「」 across dialogue segments",
            },
            requires: "saved_dialogue",
        }
    }

    fn validate_parameters(&self, p: &Value) -> bool {
        no_parameters(p)
    }

    fn check(&self, target: &QaTarget, _: &str, rule: &QaRuleDefinition) -> CheckOutput {
        let mut findings = Vec::new();
        let skip = match &target.dialogue {
            None => Some(Skip::NotChecked("saved_recheck_required")),
            Some(evidence) => match evidence.get(&rule.id) {
                None => Some(Skip::NotApplicable("no_multiline_dialogue")),
                Some(Assessment::Partial) => Some(Skip::NotChecked("incomplete_dialogue")),
                Some(Assessment::NoMarks) => Some(Skip::NotApplicable("no_corner_quotes")),
                Some(Assessment::Checked) => None,
                Some(Assessment::Review) => {
                    findings.push(QaFinding {
                        glossary_target: None,
                        rule_id: None,
                        code: "unbalanced_dialogue_quotes",
                        characters: None,
                        source_term: None,
                        target_term: None,
                    });
                    None
                }
            },
        };
        CheckOutput {
            checked_items: usize::from(skip.is_none()),
            checked_terms: 0,
            findings,
            skip,
        }
    }
}

// Never join across a selection gap, a rule boundary or an unavailable translation.
// Only the current-settings check sees a single consistent saved snapshot.
pub(in crate::layers::qa) fn assess_dialogues(
    preview: &ContextPreviewResponse,
    available: &HashMap<&str, &str>,
    config: &QaConfiguration,
) -> HashMap<String, DialogueEvidence> {
    let mut result = HashMap::<String, DialogueEvidence>::new();
    let selected = &preview.selected_segments;
    for span in &preview.dialogue_spans {
        let start = selected.partition_point(|s| s.source_order_index < *span.start());
        let end = selected.partition_point(|s| s.source_order_index <= *span.end());
        let rows = &selected[start..end];
        if rows.is_empty() {
            continue;
        }
        let mut assessment = None;
        for rule in config.rules.iter().filter(|r| r.checker == ID) {
            let complete = rows.len() == span.end() - span.start() + 1
                && rows.iter().all(|s| {
                    config.applies(&rule.id, &s.segment_id)
                        && available.contains_key(s.segment_id.as_str())
                });
            let outcome = if complete {
                *assessment.get_or_insert_with(|| {
                    inspect(rows.iter().map(|s| available[s.segment_id.as_str()]))
                })
            } else {
                Outcome::Partial
            };
            for (i, row) in rows.iter().enumerate() {
                let state = match outcome {
                    Outcome::Partial => Assessment::Partial,
                    Outcome::NoMarks => Assessment::NoMarks,
                    Outcome::Mismatch(at) if at == i => Assessment::Review,
                    _ => Assessment::Checked,
                };
                result
                    .entry(row.segment_id.clone())
                    .or_default()
                    .insert(rule.id.clone(), state);
            }
        }
    }
    result
}

#[derive(Clone, Copy)]
enum Outcome {
    Partial,
    NoMarks,
    Balanced,
    Mismatch(usize),
}

// A balanced close/reopen at a line boundary is legitimate. Only localize a
// suspect boundary after confirming an actual imbalance over the whole span.
fn inspect<'a>(lines: impl Iterator<Item = &'a str>) -> Outcome {
    let mut depth = 0;
    let mut seen = false;
    let mut first_gap = None;
    let mut first_extra = None;
    for (i, line) in lines.enumerate() {
        for c in line.chars() {
            match c {
                '「' => {
                    seen = true;
                    if depth > 0 {
                        first_extra.get_or_insert(i);
                    }
                    depth += 1;
                }
                '」' if depth == 0 => return Outcome::Mismatch(first_gap.unwrap_or(i)),
                '」' => depth -= 1,
                _ => {}
            }
        }
        if depth == 0 {
            first_gap.get_or_insert(i);
        }
    }
    if !seen {
        Outcome::NoMarks
    } else if depth > 0 {
        Outcome::Mismatch(first_extra.unwrap_or(0))
    } else {
        Outcome::Balanced
    }
}

#[test]
fn dialogue_balance_allows_reopening_and_reports_the_suspect_row() {
    use Outcome::*;
    let check = |lines: [&str; 3]| inspect(lines.into_iter());
    assert!(matches!(
        check(["「待って。", "見て。", "あそこ」"]),
        Balanced
    ));
    assert!(matches!(
        check(["「待って」", "「見て。", "あそこ」"]),
        Balanced
    ));
    assert!(matches!(
        check(["「待って。", "見て」", "あそこ」"]),
        Mismatch(1)
    ));
    assert!(matches!(
        check(["「待って。", "「見て。", "あそこ」"]),
        Mismatch(1)
    ));
    assert!(matches!(check(["待って。", "見て。", "あそこ"]), NoMarks));
}
