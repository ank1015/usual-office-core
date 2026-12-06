//! Components, instances and libraries (spec/canvas/components.md).
//!
//! Definitions live in [`Components`]. Operations that change only definitions or the
//! publication go through [`apply`], which returns the exact reverse and what the canvas does
//! next with the frame tree. Rendering ([`Renderer::render`]) and the three-way merge
//! ([`Renderer::reconcile`]) work on a [`Fragment`]; the pipeline in [`tree`] runs them against
//! any element tree that implements [`ElementTree`].

#![allow(clippy::missing_errors_doc)] // every error is an `Error` with its code

pub mod css;
mod error;
mod fold;
mod infer;
mod library;
mod markup;
mod merge;
mod model;
mod ops;
mod reads;
mod render;
mod scope;
#[cfg(test)]
mod tests;
mod tree;

pub use error::{Code, Error, Issue};
pub use fold::{Folded, Reset, fold_main};
pub use infer::{Inferred, MAX_INFERRED, align_rewrite, infer_props};
pub use library::{
    Library, LibraryChange, LibraryLink, LibraryUpdate, NestedRef, Publication, PublishEntry,
    PublishedToken, Snapshot, assets_named,
};
pub use markup::{
    Fragment, Node, NodeData, collapse, decode_entities, escape_attribute, is_raw_text, is_void,
    parse_style, serialize_style, set_style, stable_json, string_map, uses_in,
};
pub use model::{
    Binding, CodeLink, ComponentDef, Components, Condition, MAX_COMPONENTS, MAX_DESCRIPTION,
    MAX_HEAD, MAX_INSTANCE_DEPTH, MAX_NAME, MAX_NESTING, MAX_REVISIONS, MainRef, Prop, PropKind,
    PropValues, RenderSource, Revise, Revision, Slot, Source, Status, Target, USE_TAG, attr,
    check_code, check_name, check_prop, check_prop_value, derive_props_and_slots, is_prop_name,
    is_slot_name, parse_bindings, parse_condition, to_prop_name,
};
pub use ops::{
    Applied, Change, ComponentOp, Context, CopySource, MainPlace, WriteMain, apply, declared_props,
    max_part_key,
};
pub use reads::{
    Candidate, CandidateExample, CandidateOptions, CatalogEntry, ComponentRead, MAX_PREVIEW_CELLS,
    PartRead, PreviewValue, RevisionRead, Usage, UsageRead, candidates, catalog, component_read,
    default_props, instance_counts, preview_cells, preview_document, usages, use_tag,
};
pub use render::{
    Ids, InstanceState, Marker, ParseHtml, PartOverride, Renderer, child_path, is_tag_name,
    leading_tag, read_marker, table_parent,
};
pub use scope::{
    Ancestor, ComponentCss, MainCss, component_blocks, component_css, frame_head_tags,
    frame_stylesheets, scope_anchored, scope_matched, scope_of,
};
pub use tree::{
    Detached, ElementTree, IdMemory, InstanceAt, Rerendered, TreeChild, ancestors, detach,
    expand_uses, following, head, instances, propagate, read_fragment, rerender,
    rerender_remembering, rerender_with, short_form, sweep_detached_css,
};
