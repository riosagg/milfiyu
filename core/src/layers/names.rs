//! Local name evidence shared by context preview and opt-in translation QA.
use super::context_preview::{PreviewCharacter, PreviewGlossaryHit, PreviewSegment};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Ord, PartialOrd, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NameMatch {
    pub source: String,
    pub target: String,
    pub glossary_target: Option<String>,
}

// A speaker binding alone is never evidence. Avoid matching Ann in Anna or
// プリン in プリンセス, while allowing possessives and Japanese particles.
fn joined(a: char, b: char) -> bool {
    let word = |c: char| {
        (c.is_alphanumeric() || c == '_')
            && !matches!(c as u32, 0x3040..=0x30ff | 0x3400..=0x9fff | 0xac00..=0xd7af | 0x20000..=0x3347f)
    };
    let katakana = |c: char| matches!(c, 'ァ'..='ヺ' | 'ー' | 'ｦ'..='ﾟ');
    word(a) && word(b) || katakana(a) && katakana(b)
}

// Preserve independent occurrences. A global longest-name filter would erase
// the second person in 小林と林. Byte offsets are UTF-8 boundaries from match_indices.
pub(super) fn matched_names<'a>(
    text: &str,
    names: impl IntoIterator<Item = &'a str>,
) -> BTreeSet<&'a str> {
    let mut spans = Vec::new();
    for name in names {
        let Some(first) = name.chars().next() else {
            continue;
        };
        let last = name.chars().next_back().unwrap();
        for (start, _) in text.match_indices(name) {
            let end = start + name.len();
            if text[..start]
                .chars()
                .next_back()
                .is_some_and(|c| joined(c, first))
                || text[end..].chars().next().is_some_and(|c| joined(last, c))
            {
                continue;
            }
            spans.push((start, std::cmp::Reverse(end), name));
        }
    }
    spans.sort_unstable();
    let mut accepted = BTreeSet::new();
    let mut rightmost = 0;
    for (_, std::cmp::Reverse(end), name) in spans {
        if end > rightmost {
            accepted.insert(name);
            rightmost = end;
        }
    }
    accepted
}

#[derive(Default)]
pub(super) struct NameIndex<'a>(BTreeMap<&'a str, Option<&'a str>>);

#[test]
fn translation_qa_names_avoid_partial_and_ambiguous_hits() {
    let contains_name = |text: &str, name: &str| !matched_names(text, [name]).is_empty();
    assert!(!contains_name("Anna and JoAnn", "Ann"));
    assert!(contains_name("Anna and Ann's friend", "Ann"));
    assert!(!contains_name("プリンセス", "プリン"));
    assert!(contains_name("「プリンさん！」", "プリン"));
    let mut index = NameIndex::default();
    index.add("Ann", "アン");
    index.add("Ann", "アンナ");
    assert!(index.matches("Ann", &[]).is_empty());
}
#[test]
fn translation_qa_names_only_suppress_contained_occurrences() {
    let mut index = NameIndex::default();
    index.add("小林", "Kobayashi");
    index.add("林", "Hayashi");
    index.add("小", "Sho");
    let terms = vec![("林".to_string(), "forest".to_string())];
    let only = index.matches("小林が来た。", &terms);
    assert_eq!(only.len(), 1);
    assert_eq!(only[0].source, "小林");
    assert_eq!(only[0].glossary_target, None);
    for text in ["小林と林", "林と小林", "小林と小林と林"] {
        let names = index.matches(text, &terms);
        assert_eq!(names.len(), 2);
        assert!(names
            .iter()
            .any(|n| n.source == "林" && n.glossary_target.as_deref() == Some("forest")));
    }
    assert_eq!(
        matched_names("Ann Marie met Ann", ["Ann", "Ann Marie"]).len(),
        2
    );
}

impl<'a> NameIndex<'a> {
    pub fn add(&mut self, source: &'a str, target: &'a str) {
        let (source, target) = (source.trim(), target.trim());
        if source.is_empty() || target.is_empty() {
            return;
        }
        // A shared nickname with different translations is ambiguous.
        self.0
            .entry(source)
            .and_modify(|old| {
                if *old != Some(target) {
                    *old = None;
                }
            })
            .or_insert(Some(target));
    }

    pub fn from_characters(characters: &'a [PreviewCharacter]) -> Self {
        let mut index = Self::default();
        for c in characters.iter().filter(|c| c.context_strength == "strong") {
            if let Some(target) = c.target_name.as_deref() {
                index.add(&c.display_name, target);
                for alias in &c.aliases {
                    index.add(alias, target);
                }
            }
        }
        index
    }

    pub fn matches(&self, text: &str, terms: &[(String, String)]) -> Vec<NameMatch> {
        let mut matches = BTreeSet::new();
        for source in matched_names(text, self.0.keys().copied()) {
            let Some(target) = self.0[source] else {
                continue;
            };
            let mut add = |glossary_target| {
                matches.insert(NameMatch {
                    source: source.into(),
                    target: target.into(),
                    glossary_target,
                })
            };
            let mut conflict = false;
            for (term, translation) in terms {
                if term == source && translation != target {
                    add(Some(translation.clone()));
                    conflict = true;
                }
            }
            if !conflict {
                add(None);
            }
        }
        matches.into_iter().collect()
    }

    pub fn conflicts(
        &self,
        segments: &[PreviewSegment],
        glossary: &[PreviewGlossaryHit],
    ) -> Vec<NameMatch> {
        let terms: Vec<_> = glossary
            .iter()
            .filter(|h| h.context_strength == "strong")
            .filter_map(|h| {
                h.target_term
                    .as_ref()
                    .filter(|t| !t.trim().is_empty())
                    .map(|t| (h.source_term.clone(), t.clone()))
            })
            .collect();
        if terms.is_empty() {
            return Vec::new();
        }
        segments
            .iter()
            .flat_map(|s| self.matches(&s.source_text, &terms))
            .filter(|m| m.glossary_target.is_some())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }
}
