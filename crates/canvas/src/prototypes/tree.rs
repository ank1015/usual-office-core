//! Interactions on a frame's element tree: the attribute operations applied to an element
//! (CANVAS-PROTO-005 to -008), the reads of an element's interactions and of every wired element
//! with its label (CANVAS-PROTO-011), and the frame targets of copies (CANVAS-PROTO-010).

use super::flow::{label, remap_targets};
use super::model::{Interaction, parse_attributes};
use super::ops::{AttributeWrite, Error, ProtoOp, apply_to_element, code};
use crate::components::{ElementTree, TreeChild, ancestors};

/// The most text read for an element's label: far more than the 40 characters it keeps.
const LABEL_TEXT: usize = 4096;

fn op_element(op: &ProtoOp) -> Option<&str> {
    match op {
        ProtoOp::SetInteractions { element, .. }
        | ProtoOp::AddInteraction { element, .. }
        | ProtoOp::ChangeInteraction { element, .. }
        | ProtoOp::RemoveInteraction { element, .. }
        | ProtoOp::Connect { element, .. }
        | ProtoOp::RestoreInteractionAttributes { element, .. } => Some(element),
        ProtoOp::SetFlowStart { .. } => None,
    }
}

fn is_locked(attrs: &[(String, String)]) -> bool {
    attrs
        .iter()
        .any(|(n, v)| n == "data-uo-locked" && v == "true")
}

/// An element under `data-uo-locked="true"` (itself or an ancestor; CANVAS-EL-012).
fn element_locked(tree: &dyn ElementTree, element: &str) -> bool {
    is_locked(&tree.attributes(element))
        || ancestors(tree, element)
            .iter()
            .any(|(_, attrs)| is_locked(attrs))
}

/// Applies an interaction operation (`setInteractions`, `addInteraction`, `changeInteraction`,
/// `removeInteraction`, `connect`, or the reverse's `restoreInteractionAttributes`) to its
/// element in this frame's tree: refused with `not_found` for an element the frame lacks and
/// `locked` under a lock (`frame_locked` for the frame's own). Returns what it wrote: its
/// `reverse` restores the element's interaction attributes exactly, its `changes` are the
/// records (`interaction.*`).
pub fn apply_interaction_op(
    tree: &mut dyn ElementTree,
    op: &ProtoOp,
    frame_locked: bool,
) -> Result<AttributeWrite, Error> {
    let Some(element) = op_element(op) else {
        return Err(Error::new(
            code::INVALID_VALUE,
            "setFlowStart is a page operation",
        ));
    };
    if tree.tag(element).is_none() {
        return Err(Error::new(
            code::NOT_FOUND,
            format!("no element {element} in this frame"),
        ));
    }
    let locked = frame_locked || element_locked(&*tree, element);
    let write = apply_to_element(op, &tree.attributes(element), locked)?;
    for (name, value) in &write.set {
        tree.set_attribute(element, name, value.as_deref());
    }
    Ok(write)
}

/// `interactions(frame, element)`: the element's interactions as read from its attributes.
pub fn element_interactions(
    tree: &dyn ElementTree,
    element: &str,
) -> Result<Vec<Interaction>, Error> {
    if tree.tag(element).is_none() {
        return Err(Error::new(
            code::NOT_FOUND,
            format!("no element {element} in this frame"),
        ));
    }
    Ok(parse_attributes(&tree.attributes(element)))
}

/// The text an element holds (not that of `style`, `script` or `template`), up to
/// [`LABEL_TEXT`] bytes.
fn text_of(tree: &dyn ElementTree, element: &str) -> String {
    let mut text = String::new();
    let mut stack: Vec<TreeChild> = tree.children(Some(element));
    stack.reverse();
    while let Some(child) = stack.pop() {
        if text.len() >= LABEL_TEXT {
            break;
        }
        match child {
            TreeChild::Text(t) => {
                text.push_str(&t);
                text.push(' ');
            }
            TreeChild::Comment(_) => {}
            TreeChild::Element(id) => {
                let tag = tree.tag(&id).unwrap_or_default();
                if matches!(tag.as_str(), "style" | "script" | "template") {
                    continue;
                }
                let mut kids = tree.children(Some(&id));
                kids.reverse();
                stack.extend(kids);
            }
        }
    }
    text
}

/// An element's label in `prototype()` (CANVAS-PROTO-011): `#<html id>`, else the first 40
/// characters of its text in quotes, else `.<first class>`, else its tag. `None` for an element
/// the tree lacks.
pub fn element_label(tree: &dyn ElementTree, element: &str) -> Option<String> {
    let tag = tree.tag(element)?;
    let attrs = tree.attributes(element);
    let get = |name: &str| {
        attrs
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    };
    Some(label(
        &tag,
        get("id"),
        &text_of(tree, element),
        get("class"),
    ))
}

/// An element of a frame that carries interactions.
#[derive(Debug, Clone, PartialEq)]
pub struct WiredElement {
    pub element: String,
    pub label: String,
    pub interactions: Vec<Interaction>,
}

/// Every element of the frame that carries interactions, in document order, with its label:
/// what `prototype()` reads of each frame (give them to [`prototype`](super::prototype) as
/// [`ScannedElement`](super::ScannedElement)s).
pub fn wired_elements(tree: &dyn ElementTree) -> Vec<WiredElement> {
    let mut out = Vec::new();
    let mut stack: Vec<String> = element_ids(tree, None);
    stack.reverse();
    while let Some(id) = stack.pop() {
        let attrs = tree.attributes(&id);
        let interactions = parse_attributes(&attrs);
        if !interactions.is_empty() {
            out.push(WiredElement {
                label: element_label(tree, &id).unwrap_or_default(),
                element: id.clone(),
                interactions,
            });
        }
        let mut kids = element_ids(tree, Some(&id));
        kids.reverse();
        stack.extend(kids);
    }
    out
}

fn element_ids(tree: &dyn ElementTree, parent: Option<&str>) -> Vec<String> {
    tree.children(parent)
        .into_iter()
        .filter_map(|c| match c {
            TreeChild::Element(id) => Some(id),
            TreeChild::Text(_) | TreeChild::Comment(_) => None,
        })
        .collect()
}

/// Points the frame targets of a copied frame's interactions at the copies (CANVAS-PROTO-010):
/// `map` gives the copy of a copied frame. Returns the elements written. A consequential write
/// of the duplicate operation.
pub fn remap_frame_targets(
    tree: &mut dyn ElementTree,
    map: impl Fn(&str) -> Option<String>,
) -> Vec<String> {
    remap_frame_targets_dyn(tree, &map)
}

fn remap_frame_targets_dyn(
    tree: &mut dyn ElementTree,
    map: &dyn Fn(&str) -> Option<String>,
) -> Vec<String> {
    let mut writes: Vec<(String, Vec<(String, String)>)> = Vec::new();
    let mut stack: Vec<String> = element_ids(&*tree, None);
    while let Some(id) = stack.pop() {
        let set = remap_targets(&tree.attributes(&id), map);
        if !set.is_empty() {
            writes.push((id.clone(), set));
        }
        stack.extend(element_ids(&*tree, Some(&id)));
    }
    let mut written = Vec::new();
    for (element, set) in writes {
        for (name, value) in &set {
            tree.set_attribute(&element, name, Some(value));
        }
        written.push(element);
    }
    written
}
