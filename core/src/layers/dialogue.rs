//! Only directional, paired outer quotes provide evidence across segment boundaries.
use std::ops::RangeInclusive;

pub(super) fn japanese(language: &str) -> bool {
    let primary = language.trim().split(['-', '_']).next().unwrap_or_default();
    primary.eq_ignore_ascii_case("ja")
        || primary.eq_ignore_ascii_case("jpn")
        || primary.eq_ignore_ascii_case("Japanese")
        || primary == "日本語"
}

// Positions are in the full, effective source in display order. Closing a quote,
// inserting narration and opening another in the same row joins the two ranges:
// that row starts AND finishes inside speech. Do not guess an end at EOF.
pub(super) fn spans<'a>(lines: impl Iterator<Item = &'a str>) -> Vec<RangeInclusive<usize>> {
    let mut spans: Vec<RangeInclusive<usize>> = Vec::new();
    let mut open = None;
    for (index, line) in lines.enumerate() {
        for c in line.chars() {
            match c {
                '“' | '「' => {
                    // Ambiguous nesting or a broken source pair: abandon that candidate.
                    open = if open.is_some() {
                        None
                    } else {
                        Some((index, if c == '“' { '”' } else { '」' }))
                    };
                }
                '”' | '」' => {
                    let Some((start, expected)) = open.take() else {
                        continue;
                    };
                    if expected != c || start == index {
                        continue;
                    }
                    if let Some(last) = spans.last_mut().filter(|s| *s.end() == start) {
                        *last = *last.start()..=index;
                    } else {
                        spans.push(start..=index);
                    }
                }
                _ => {}
            }
        }
    }
    spans
}

pub(super) fn position(spans: &[RangeInclusive<usize>], index: usize) -> Option<&'static str> {
    let span = spans.get(spans.partition_point(|s| *s.end() < index))?;
    if !span.contains(&index) {
        return None;
    }
    Some(if index == *span.start() {
        "opens"
    } else if index == *span.end() {
        "closes"
    } else {
        "continues"
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dialogue_flow_across_narration_and_batch_edges() {
        let lines = [
            "A",
            "“Wait.",
            "Look,” she said. “There.",
            "One more step.",
            "Stop.”",
            "B",
        ];
        let ranges = spans(lines.into_iter());
        assert_eq!(ranges, vec![1..=4]);
        assert_eq!(position(&ranges, 0), None);
        assert_eq!(position(&ranges, 1), Some("opens"));
        assert_eq!(position(&ranges, 2), Some("continues"));
        assert_eq!(position(&ranges, 3), Some("continues"));
        assert_eq!(position(&ranges, 4), Some("closes"));
        assert_eq!(position(&ranges, 5), None);
    }

    #[test]
    fn dialogue_requires_a_matched_pair_across_rows() {
        let lines = ["“A”", "“B", "C」", "「D", "E」", "“F"];
        assert_eq!(spans(lines.into_iter()), vec![3..=4]);
    }
}
