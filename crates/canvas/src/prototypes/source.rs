//! `prototype()` from frame sources, without parsing them (CANVAS-PROTO-011).

use super::flow::label;
use super::model::{Interaction, parse_attributes};
use crate::components::{decode_entities, is_void, scan_tags};

/// The most text read for a label, as the tree read takes it.
const LABEL_TEXT: usize = 4096;

/// An element of a frame source that carries interactions, found by a text scan.
#[derive(Debug, Clone, PartialEq)]
pub struct SourceWired {
    /// The byte offset of its start tag's `<` in the source.
    pub start: usize,
    /// Its start tag's place among the source's start tags (from 0), comments, doctypes and the
    /// contents of `script`, `style`, `textarea` and `title` not counted.
    pub ordinal: usize,
    pub tag: String,
    /// Its place among the parsed document's elements (the `<html>`, `<head>` and `<body>` the
    /// parser implies counted), when [`source_elements`] can tell: the index of its id in the
    /// frame's element-id runs.
    pub place: Option<usize>,
    /// As [`element_label`](super::element_label) gives it from the tree.
    pub label: String,
    pub interactions: Vec<Interaction>,
}

/// Every element of a frame source that carries interactions, in document order, with its
/// label: what `prototype()` reads of a frame, in one pass over the text and no parse. The
/// canvas maps each one's start tag (`start` or `ordinal`) to its element id and gives them to
/// [`prototype`](super::prototype) as [`ScannedElement`](super::ScannedElement)s. Empty for a
/// source with no interactions.
///
/// spec: a label's text runs to the element's end tag, the end tag of an element it sits in, or
/// (for elements the parser closes at a sibling, `<li>` before another `<li>`) that sibling;
/// the other cases the parser repairs are not followed.
pub fn wired_in_source(source: &str) -> Vec<SourceWired> {
    let tags = scan_tags(source);
    let places = element_places(source, &tags).map(|(places, _)| places);
    let mut out = Vec::new();
    let mut ordinal = 0;
    for (index, tag) in tags.iter().enumerate() {
        if tag.closing {
            continue;
        }
        let here = ordinal;
        ordinal += 1;
        let interactions = parse_attributes(&tag.attrs);
        if interactions.is_empty() {
            continue;
        }
        let text = if tag.self_closing || is_void(&tag.name) {
            String::new()
        } else {
            text_from(source, &tags, index)
        };
        out.push(SourceWired {
            start: tag.start,
            ordinal: here,
            tag: tag.name.clone(),
            place: places.as_ref().map(|p| p[here]),
            label: label(&tag.name, tag.attr("id"), &text, tag.attr("class")),
            interactions,
        });
    }
    out
}

/// How many elements the parsed document of a source has, counting the `<html>`, `<head>` and
/// `<body>` the parser implies: the canvas compares it with the frame's element-id count before
/// taking [`SourceWired::place`]s. `None` when the source writes some of the three but not all.
///
/// spec: a source the parser repairs in other ways (misnested tables) can count the same and
/// place differently; the canvas reads frames already parsed from their trees.
pub fn source_elements(source: &str) -> Option<usize> {
    element_places(source, &scan_tags(source)).map(|(_, count)| count)
}

/// Elements a source may start with that go in the implied `<head>`.
const HEAD_CONTENT: [&str; 8] = [
    "base", "link", "meta", "noscript", "script", "style", "template", "title",
];

/// Each start tag's place among the document's elements, and their count.
fn element_places(
    source: &str,
    tags: &[crate::components::SourceTag],
) -> Option<(Vec<usize>, usize)> {
    let starts: Vec<(usize, &crate::components::SourceTag)> = tags
        .iter()
        .enumerate()
        .filter(|(_, t)| !t.closing)
        .collect();
    let has = |name: &str| starts.iter().any(|(_, t)| t.name == name);
    let written = ["html", "head", "body"].map(has);
    if written.iter().all(|w| *w) {
        return Some(((0..starts.len()).collect(), starts.len()));
    }
    if written.iter().any(|w| *w) {
        return None;
    }
    // The implied `<body>` starts at the first tag, or text, that is no head content.
    let mut body_at = starts.len();
    for (n, &(index, tag)) in starts.iter().enumerate() {
        let before = if index == 0 {
            &source[..tag.start]
        } else {
            let previous = &tags[index - 1];
            let raw = !previous.closing && is_raw(&previous.name);
            if raw {
                ""
            } else {
                &source[previous.end..tag.start]
            }
        };
        if !before.trim().is_empty() || !HEAD_CONTENT.contains(&tag.name.as_str()) {
            body_at = n;
            break;
        }
    }
    let places = (0..starts.len())
        .map(|n| n + 2 + usize::from(n >= body_at))
        .collect();
    Some((places, starts.len() + 3))
}

fn is_raw(tag: &str) -> bool {
    matches!(tag, "script" | "style" | "textarea" | "title")
}

/// The text of the element whose start tag is `tags[index]`, `style`, `script` and `template`
/// contents left out, up to [`LABEL_TEXT`] bytes.
fn text_from(source: &str, tags: &[crate::components::SourceTag], index: usize) -> String {
    let mut text = String::new();
    // Open elements below the element, by name.
    let mut open: Vec<&str> = Vec::new();
    let mut skipped = 0usize; // open `template`s
    let mut previous = &tags[index];
    for tag in &tags[index + 1..] {
        let raw = !previous.closing && matches!(previous.name.as_str(), "style" | "script");
        if skipped == 0 && !raw {
            text.push_str(&decode_entities(&source[previous.end..tag.start]));
            text.push(' ');
            if text.len() >= LABEL_TEXT {
                break;
            }
        }
        previous = tag;
        if tag.closing {
            match open.iter().rposition(|n| *n == tag.name) {
                Some(at) => {
                    for name in open.drain(at..) {
                        if name == "template" {
                            skipped -= 1;
                        }
                    }
                }
                // Its own end tag, or an end tag of an element it sits in.
                None => break,
            }
        } else if open.is_empty() && tag.name == tags[index].name && closes_itself(&tag.name) {
            // `<li>a<li>b`: the parser closes the first at the second.
            break;
        } else if !tag.self_closing && !is_void(&tag.name) {
            open.push(&tag.name);
            if tag.name == "template" {
                skipped += 1;
            }
        }
    }
    text
}

/// Elements the parser closes when a sibling of the same name starts.
fn closes_itself(tag: &str) -> bool {
    matches!(
        tag,
        "li" | "p" | "dt" | "dd" | "option" | "tr" | "td" | "th"
    )
}
