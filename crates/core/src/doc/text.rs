//! A paragraph's text in runs, at offsets counted in UTF-16 code units, as JavaScript's `length`
//! counts them (decision 0029).

use super::model::{Marks, Paragraph, Run};
use crate::Error;

/// A text's length, in UTF-16 code units.
pub(crate) fn length(text: &str) -> u32 {
    u32::try_from(text.encode_utf16().count()).unwrap_or(u32::MAX)
}

/// A paragraph's text's length, in UTF-16 code units.
pub(crate) fn paragraph_length(paragraph: &Paragraph) -> u32 {
    paragraph
        .runs
        .iter()
        .map(|run| length(&run.text))
        .fold(0, u32::saturating_add)
}

/// The byte where the UTF-16 offset `at` of `text` is: `None` between the two halves of a
/// character (a pair of code units), or past its end.
pub(super) fn byte_at(text: &str, at: u32) -> Option<usize> {
    let mut units = 0_u32;
    for (byte, c) in text.char_indices() {
        if units == at {
            return Some(byte);
        }
        units += u32::try_from(c.len_utf16()).unwrap_or(2);
        if units > at {
            return None;
        }
    }
    (units == at).then_some(text.len())
}

/// Refuses an offset past a paragraph's text, or between the halves of one of its characters.
pub(crate) fn check_offset(paragraph: &Paragraph, at: u32) -> Result<(), Error> {
    let mut start = 0_u32;
    for run in &paragraph.runs {
        let len = length(&run.text);
        if at < start + len {
            return byte_at(&run.text, at - start).map(|_| ()).ok_or_else(|| {
                Error::InvalidOffset {
                    paragraph: paragraph.id.clone(),
                    at,
                    len: paragraph_length(paragraph),
                }
            });
        }
        start += len;
    }
    if at == start {
        Ok(())
    } else {
        Err(Error::InvalidOffset {
            paragraph: paragraph.id.clone(),
            at,
            len: start,
        })
    }
}

/// Refuses a span of a paragraph's text that ends before it starts, or either end.
pub(crate) fn check_span(paragraph: &Paragraph, from: u32, to: u32) -> Result<(), Error> {
    check_offset(paragraph, from)?;
    check_offset(paragraph, to)?;
    if from > to {
        return Err(Error::InvalidDoc(format!(
            "the text from {from} to {to} of the paragraph {:?} ends before it starts",
            paragraph.id
        )));
    }
    Ok(())
}

/// Refuses raw paragraph breaks. Tabs and manual line separators are editable text.
pub(crate) fn check_text(text: &str) -> Result<(), Error> {
    let found = |c: char, name: &str| {
        text.contains(c).then(|| {
            Error::InvalidDoc(format!(
                "the text has a {name}: a paragraph's text has no raw line breaks (split it into paragraphs)"
            ))
        })
    };
    match found('\n', "line break (\\n)").or_else(|| found('\r', "carriage return (\\r)")) {
        Some(error) => Err(error),
        None => Ok(()),
    }
}

/// Cuts the run at a checked offset so that one starts there: the index of the first run at
/// or after it.
pub(crate) fn cut(runs: &mut Vec<Run>, at: u32) -> usize {
    let mut start = 0_u32;
    for index in 0..runs.len() {
        if at == start {
            return index;
        }
        let len = length(&runs[index].text);
        if at < start + len {
            let byte = byte_at(&runs[index].text, at - start).expect("a checked offset");
            let rest = runs[index].text.split_off(byte);
            let marks = runs[index].marks.clone();
            runs.insert(index + 1, Run { text: rest, marks });
            return index + 1;
        }
        start += len;
    }
    runs.len()
}

/// Runs as they are kept: none empty, and none the same in every mark as the one before.
pub(crate) fn normalize(runs: &mut Vec<Run>) {
    let mut kept: Vec<Run> = Vec::with_capacity(runs.len());
    for run in runs.drain(..) {
        if run.text.is_empty() {
            continue;
        }
        match kept.last_mut() {
            Some(last)
                if !run.marks.legacy_literal
                    && run.marks.object.is_none()
                    && last.marks == run.marks =>
            {
                last.text.push_str(&run.text);
            }
            _ => kept.push(run),
        }
    }
    *runs = kept;
}

/// The marks text typed at `at` takes when none are given: those of the text before it, or
/// after it at the paragraph's start, or none in an empty paragraph.
pub(crate) fn marks_at(paragraph: &Paragraph, at: u32) -> Marks {
    let mut start = 0_u32;
    for run in &paragraph.runs {
        let end = start + length(&run.text);
        if at > start && at <= end {
            return Marks {
                object: None,
                formatted: None,
                inserted: None,
                deleted: None,
                legacy_literal: false,
                ..run.marks.clone()
            };
        }
        start = end;
    }
    paragraph.runs.first().map_or_else(
        || paragraph.mark.as_deref().cloned().unwrap_or_default(),
        |run| Marks {
            object: None,
            formatted: None,
            inserted: None,
            deleted: None,
            legacy_literal: false,
            ..run.marks.clone()
        },
    )
}

/// The pieces of a paragraph's text from `from` to `to`, each with its offset and marks, in
/// order: `None` when the span is not one of its text.
pub(crate) fn pieces(paragraph: &Paragraph, from: u32, to: u32) -> Option<Vec<(u32, Run)>> {
    check_span(paragraph, from, to).ok()?;
    let mut runs = paragraph.runs.clone();
    let first = cut(&mut runs, from);
    let last = cut(&mut runs, to);
    let mut at = from;
    Some(
        runs.drain(first..last)
            .map(|run| {
                let start = at;
                at += length(&run.text);
                (start, run)
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paragraph(texts: &[&str]) -> Paragraph {
        let mut paragraph = Paragraph::new("p".into(), "Normal".into());
        paragraph.runs = texts
            .iter()
            .enumerate()
            .map(|(i, text)| Run {
                text: (*text).to_owned(),
                marks: Marks {
                    bold: (i % 2 == 1).then_some(true),
                    ..Marks::default()
                },
            })
            .collect();
        paragraph
    }

    #[test]
    fn offsets_are_utf16_code_units() {
        let p = paragraph(&["é😀", "x"]);
        assert_eq!(paragraph_length(&p), 4);
        assert!(check_offset(&p, 1).is_ok());
        assert!(check_offset(&p, 2).is_err(), "inside the emoji");
        assert!(check_offset(&p, 3).is_ok());
        assert!(check_offset(&p, 4).is_ok());
        assert!(check_offset(&p, 5).is_err());
    }

    #[test]
    fn a_cut_splits_a_run_and_normalizing_joins_it_again() {
        let mut p = paragraph(&["hello", "world"]);
        assert_eq!(cut(&mut p.runs, 2), 1);
        assert_eq!(p.runs.len(), 3);
        assert_eq!(cut(&mut p.runs, 5), 2);
        normalize(&mut p.runs);
        assert_eq!(p.runs.len(), 2);
        assert_eq!(p.runs[0].text, "hello");
    }
}
