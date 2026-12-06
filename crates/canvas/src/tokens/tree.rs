//! Tokens and themes on a frame's element tree: `setTheme` (CANVAS-TOKEN-005), `frameTheme`,
//! and the `hardcoded_token_value` issue of written HTML (CANVAS-AGENT-024).

use super::css::MAX_ISSUES;
use super::error::Error;
use super::model::Tokens;
use super::ops::ThemeWrite;
use crate::components::{ElementTree, TreeChild};

/// The theme attribute (CANVAS-TOKEN-005).
pub const THEME_ATTRIBUTE: &str = "data-uo-theme";

/// What [`set_theme`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThemeSet {
    /// The element written: the one named, else `<html>`, else `<body>`.
    pub element: String,
    /// The attribute's value before (`None`: it was absent).
    pub before: Option<String>,
    /// Did the attribute change?
    pub changed: bool,
}

fn child_tagged<T: ElementTree + ?Sized>(
    tree: &T,
    parent: Option<&str>,
    tag: &str,
) -> Option<String> {
    tree.children(parent).into_iter().find_map(|c| match c {
        TreeChild::Element(id) if tree.tag(&id).as_deref() == Some(tag) => Some(id),
        _ => None,
    })
}

/// The frame's root for a theme: `<html>`, else `<body>`.
fn theme_root<T: ElementTree + ?Sized>(tree: &T) -> Option<String> {
    child_tagged(tree, None, "html").or_else(|| child_tagged(tree, None, "body"))
}

fn attribute<T: ElementTree + ?Sized>(tree: &T, element: &str, name: &str) -> Option<String> {
    tree.attributes(element)
        .into_iter()
        .find(|(n, _)| n == name)
        .map(|(_, v)| v)
}

/// Writes `setTheme` as [`apply`](super::apply) resolved it into the frame's tree: the
/// attribute on the element named (`not_found` when the frame lacks it), else on `<html>` (else
/// `<body>`); `value: None` removes it. Writing the value it already has changes nothing. The
/// frame's reverse is the tree's (its `restoreHtml`); `before` is the value it had.
pub fn set_theme<T: ElementTree + ?Sized>(
    tree: &mut T,
    write: &ThemeWrite,
) -> Result<ThemeSet, Error> {
    let element = match &write.element {
        Some(element) => {
            if tree.tag(element).is_none() {
                return Err(Error::not_found(format!(
                    "no element {element} in frame {}",
                    write.frame
                )));
            }
            element.clone()
        }
        None => theme_root(&*tree).ok_or_else(|| {
            Error::not_found(format!("frame {} has no html or body element", write.frame))
        })?,
    };
    let before = attribute(&*tree, &element, THEME_ATTRIBUTE);
    let changed = before != write.value;
    if changed {
        tree.set_attribute(&element, THEME_ATTRIBUTE, write.value.as_deref());
    }
    Ok(ThemeSet {
        element,
        before,
        changed,
    })
}

/// `frameTheme(frame)`: the theme id the frame's `<html>` (else `<body>`) names, or `None`.
pub fn frame_theme<T: ElementTree + ?Sized>(tree: &T, tokens: &Tokens) -> Option<String> {
    let named = |tag: &str| {
        let html = child_tagged(tree, None, "html");
        let element = match tag {
            "html" => html,
            _ => html
                .as_deref()
                .and_then(|h| child_tagged(tree, Some(h), "body"))
                .or_else(|| child_tagged(tree, None, "body")),
        }?;
        attribute(tree, &element, THEME_ATTRIBUTE)
    };
    named("html")
        .or_else(|| named("body"))
        .and_then(|value| tokens.theme_for_attribute(&value).map(str::to_owned))
}

/// One `hardcoded_token_value` issue (CANVAS-AGENT-024).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HardcodedValue {
    /// The frame written.
    pub frame: String,
    /// The colour token whose value the literal equals: the issue's `id`.
    pub token: String,
    /// The literal as written.
    pub literal: String,
    pub message: String,
}

impl HardcodedValue {
    pub const CODE: &'static str = "hardcoded_token_value";
}

/// The `hardcoded_token_value` issues of one batch: for each `(frame, written HTML)`, in order,
/// the colour literals equal to a colour token's value (compared in lowercase). Each token is
/// reported once per batch, and at most 10 issues per batch.
///
/// spec: "the written HTML" is the markup the batch's operations wrote (an element write's
/// `html`, `setDocument`'s document, a stream's chunks), not the frame's whole source, nor what
/// propagation or a rename rewrote.
pub fn hardcoded_token_values(tokens: &Tokens, written: &[(&str, &str)]) -> Vec<HardcodedValue> {
    let mut out: Vec<HardcodedValue> = Vec::new();
    for (frame, html) in written {
        for (token, literal) in tokens.hardcoded_colours(html) {
            if out.len() >= MAX_ISSUES {
                return out;
            }
            if out.iter().any(|h| h.token == token) {
                continue;
            }
            let name = tokens
                .tokens
                .iter()
                .find(|t| t.id == token)
                .map_or(token.as_str(), |t| t.name.as_str());
            out.push(HardcodedValue {
                frame: (*frame).to_owned(),
                message: format!(
                    "{literal} is the value of the token {name}: write var({name}) so the frame \
                     follows the token and its themes"
                ),
                token,
                literal,
            });
        }
    }
    out
}
