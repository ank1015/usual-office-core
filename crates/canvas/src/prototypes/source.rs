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
            label: label(&tag.name, tag.attr("id"), &text, tag.attr("class")),
            interactions,
        });
    }
    out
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
