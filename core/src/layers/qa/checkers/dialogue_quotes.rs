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
        let mut passage = Passage::default();
        for row in rows {
            passage.push(
                row.source_order_index,
                &row.segment_id,
                available.get(row.segment_id.as_str()).copied(),
                config,
            );
        }
        for row in rows {
            result.insert(
                row.segment_id.clone(),
                passage.evidence(row.source_order_index, span, config),
            );
        }
    }
    result
}
// Keep one summary per source passage, independent of page boundaries.
// Positions are absolute so that a later closing mark can flag an earlier row.
#[derive(Default)]
pub(in crate::layers::qa) struct Passage {
    balance: Balance,
    available: usize,
    partial_rules: std::collections::HashSet<String>,
}

impl Passage {
    pub(in crate::layers::qa) fn push(
        &mut self,
        index: usize,
        id: &str,
        text: Option<&str>,
        config: &QaConfiguration,
    ) {
        let Some(text) = text else { return };
        self.available += 1;
        self.balance.push(index, text);
        for rule in config.rules.iter().filter(|r| r.checker == ID) {
            if !self.partial_rules.contains(&rule.id) && !config.applies(&rule.id, id) {
                self.partial_rules.insert(rule.id.clone());
            }
        }
    }

    pub(in crate::layers::qa) fn evidence(
        &self,
        index: usize,
        span: &std::ops::RangeInclusive<usize>,
        config: &QaConfiguration,
    ) -> DialogueEvidence {
        let outcome = self.balance.outcome(*span.start());
        config
            .rules
            .iter()
            .filter(|r| r.checker == ID)
            .map(|rule| {
                let state = if self.available != span.end() - span.start() + 1
                    || self.partial_rules.contains(&rule.id)
                {
                    Assessment::Partial
                } else {
                    match outcome {
                        Outcome::NoMarks => Assessment::NoMarks,
                        Outcome::Mismatch(at) if at == index => Assessment::Review,
                        _ => Assessment::Checked,
                    }
                };
                (rule.id.clone(), state)
            })
            .collect()
    }
}

#[derive(Clone, Copy)]
enum Outcome {
    NoMarks,
    Balanced,
    Mismatch(usize),
}

#[derive(Default)]
struct Balance {
    depth: usize,
    seen: bool,
    first_gap: Option<usize>,
    first_extra: Option<usize>,
    unmatched_close: Option<usize>,
}

impl Balance {
    fn push(&mut self, i: usize, line: &str) {
        if self.unmatched_close.is_some() {
            return;
        }
        for c in line.chars() {
            match c {
                '「' => {
                    self.seen = true;
                    if self.depth > 0 {
                        self.first_extra.get_or_insert(i);
                    }
                    self.depth += 1;
                }
                '」' if self.depth == 0 => {
                    self.unmatched_close = Some(self.first_gap.unwrap_or(i));
                    return;
                }
                '」' => self.depth -= 1,
                _ => {}
            }
        }
        if self.depth == 0 {
            self.first_gap.get_or_insert(i);
        }
    }

    // Closing and reopening at a line boundary is legitimate.
    fn outcome(&self, start: usize) -> Outcome {
        if let Some(at) = self.unmatched_close {
            Outcome::Mismatch(at)
        } else if !self.seen {
            Outcome::NoMarks
        } else if self.depth > 0 {
            Outcome::Mismatch(self.first_extra.unwrap_or(start))
        } else {
            Outcome::Balanced
        }
    }
}

#[test]
fn dialogue_balance_allows_reopening_and_reports_the_suspect_row() {
    use Outcome::*;
    let check = |lines: [&str; 3]| {
        let mut balance = Balance::default();
        for (i, line) in lines.into_iter().enumerate() {
            balance.push(i, line);
        }
        balance.outcome(0)
    };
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
