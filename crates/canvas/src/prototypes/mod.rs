//! Prototype interactions and flows (spec/canvas/prototypes.md).
//!
//! Interactions are attributes in frame HTML. This module reads them ([`parse_interactions`]),
//! writes their canonical form ([`canonical_attributes`]), and computes what each operation
//! writes on an element from the attributes it has ([`apply_to_element`]), so the canvas only
//! sets the attributes. The flow reads take frames and scanned elements.
//!
//! The player (CANVAS-PROTO-012 to -019) and Prototype mode (-020 to -022) run in the browser.

#![allow(clippy::missing_errors_doc)] // every error is an `Error` with its code

mod flow;
mod model;
mod ops;
mod source;
#[cfg(test)]
mod tests;
mod tree;
#[cfg(test)]
mod tree_tests;

pub use flow::{
    FlowFrame, FlowPage, FlowStart, Prototype, PrototypeLink, PrototypePage, ScannedElement,
    flow_start, label, missing_targets, prototype, remap_targets, remap_value,
};
pub use model::{
    ATTR_ACTION, ATTR_BACKDROP, ATTR_CLOSE_OUTSIDE, ATTR_DURATION, ATTR_ID, ATTR_INTERACTIONS,
    ATTR_OFFSET, ATTR_ON, ATTR_POSITION, ATTR_TRANSITION, ATTRIBUTES, Action, DEFAULT_DURATION,
    Interaction, MAX_DELAY, MAX_DURATION, MAX_INTERACTIONS, MAX_OFFSET, Offset, Overlay, Position,
    Transition, Trigger, canonical_attributes, interactions_json, is_web_url, parse_attributes,
    parse_interactions,
};
pub use ops::{
    At, AttributeWrite, Change, Code, Error, FlowStartWrite, InteractionInput, OverlayInput,
    ProtoOp, apply_to_element, interaction_from_input, set_flow_start,
};
pub use source::{SourceWired, source_elements, wired_in_source};
pub use tree::{
    WiredElement, apply_interaction_op, element_interactions, element_label, remap_frame_targets,
    wired_elements,
};
