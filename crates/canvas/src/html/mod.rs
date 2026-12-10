//! Frame HTML: the parser, the element tree with stable ids, byte-exact writing, the render and
//! agent forms, element operations and reads (spec/canvas/elements.md, the HTML parts of
//! spec/canvas/agents.md).
//!
//! # The document
//!
//! [`FrameDoc`] is one frame's HTML: the stored source (kept byte for byte), its tree
//! ([`Tree`], WHATWG tree construction at Chromium parity, built without recursion) and its
//! element ids (`e<n>`, CANVAS-EL-005).
//!
//! - Save: [`FrameDoc::source`], [`FrameDoc::element_id_runs`] (ids in tree order as
//!   `[first, count]` runs) and [`FrameDoc::next_element_id`]. Open: [`FrameDoc::open`] with the
//!   three (ids that do not fit the parse are reset, which it reports). New:
//!   [`FrameDoc::empty`], [`FrameDoc::create`].
//! - Address: [`FrameDoc::node`] (id → node, `not_found`), [`FrameDoc::resolve`] (an
//!   [`ElementRef`], `{ new: n }` naming the batch's created ids), [`FrameDoc::id_of`].
//!
//! # Writing
//!
//! [`FrameDoc::apply`] runs one [`ElementOp`] (serde `type`-tagged, camelCase: every element
//! operation of CANVAS-EL-015 to -031, `replaceText` of CANVAS-AGENT-015, and the engine's
//! `restoreHtml`, `restoreRegion` and `restoreAttributes`) inside an [`Env`] (the batch's
//! [`Budget`], created ids, frame lock, consequential flag, held text for the inline-data rule,
//! form context). It returns [`Applied`]: `reverse` (operations to apply in order; on the frame
//! as the write left it they restore the source and ids exactly), `created`, `changes`
//! ([`ElementChanges`]: added, removed, changed, renamed HTML ids), `issues` and `changed`; or
//! an [`HtmlError`] whose `code()` is the refusal (`not_found`, `invalid_value`,
//! `invalid_structure`, `locked`, `too_large`, `inline_data`, `conflict`, …).
//!
//! Reverses are guarded, so one applied after later writes to the frame never corrupts it:
//! `restoreAttributes` (a write that changed only start tags) puts back the attributes it
//! changed by element id; `restoreRegion` (any other write) puts back the region it wrote,
//! found by a tag edge of an element and its exact text and ids, every element outside it
//! keeping its id; `setDocument`'s reverse starts with a `restoreRegion` that only checks the
//! frame is as it left it. Where the later writes changed what a reverse would restore, it is
//! refused with `conflict`. `restoreHtml` is unguarded, for edits applied at once.
//! [`reverse_of`] makes the reverse of any change between two documents, [`state_guard`] the
//! check that a frame is as a document.
//! A refused operation changes nothing. Every write is parse-stable (CANVAS-EL-014), keeps
//! identity by CANVAS-EL-007, honours locks (CANVAS-EL-012) and the limits ([`limits`]).
//! [`FrameDoc::write_document`] is the whole-document write with [`WriteOptions`], for
//! callers that need other checks than `setDocument`'s.
//!
//! Streams (CANVAS-AGENT-016, -017): [`StreamDoc`] holds a frame while a stream is open.
//! `append` costs about the chunk (no parse); `doc`, `display_doc` and `end` parse when read,
//! elements keeping their ids by start tag place. [`FrameDoc::append_stream`] (a parse per
//! chunk) and [`FrameDoc::display_doc`] remain for one-off use ([`display_text`]). Escaped HTML
//! ([`looks_escaped`], [`decode_escaped`], [`repair_escaped`]), inline data
//! ([`check_inline_data`], [`added_inline_data`]) and edit size ([`edit_size`]) are also usable
//! on their own.
//!
//! # Forms
//!
//! [`FrameDoc::frame_html`] and [`FrameDoc::element_html`] write the source, agent or render
//! [`Form`]; [`FrameDoc::render`] is the render form with its composed head blocks, asset URLs,
//! [`Unmarked`] implied elements and missing assets ([`Rendered`]), from a [`FormContext`]. An
//! [`AgentHook`] collapses component instances in the agent form and the outline.
//! [`FrameDoc::asset_refs`] lists `asset:` references. [`FrameDoc::element_selector`] is
//! `[data-uo-id="eN"]`, which also identifies the render form's elements in the iframe.
//!
//! # Reads
//!
//! [`FrameDoc::element_tree`], [`FrameDoc::element`], [`FrameDoc::child_nodes`],
//! [`FrameDoc::ancestors`], [`FrameDoc::hyperlink`] (CANVAS-EL-028, -032, -033);
//! [`FrameDoc::read_html`] (bounded, by offset or by phrase), [`FrameDoc::outline`] and
//! [`FrameDoc::search`] (one frame, UTF-16 offsets into the form) for agents
//! (CANVAS-AGENT-009 to -012); [`Selector`], [`FrameDoc::select`], [`FrameDoc::matches`]
//! (CANVAS-AGENT-013, -014). Results are serde structs; the caller adds `revision`.

mod builder;
mod comp;
mod doc;
mod edit;
mod entities;
mod error;
mod forms;
mod guard;
mod ident;
mod names;
mod ops;
mod reads;
mod selector;
mod serialize;
mod stream;
mod style;
mod tokenizer;
mod tree;
mod undo;

pub use builder::{FragmentContext, parse_document, parse_fragment};
pub use comp::{ComponentTree, HtmlParser};
pub(crate) use doc::common_ends;
pub use doc::{
    CHANGE_IDS, ChangeIds, Env, FrameDoc, InlineCheck, WriteOptions, element_changes, element_id,
};
pub(crate) use entities::decode_entities;
pub use error::{Budget, HtmlError, Issue, limits};
pub use forms::{AgentHook, AssetRef, FormContext, Rendered, Unmarked};
pub(crate) use guard::may_have_inline_data;
pub use guard::{
    EditKind, EditSize, InlineItem, added_inline_data, check_inline_data, decode_escaped,
    display_text, edit_size, looks_escaped, repair_escaped, retired_data,
};
pub use ident::parse_element_id;
pub use ops::{
    Applied, AttrRestore, Boundary, Edge, ElementChanges, ElementOp, ElementRef, Form, OrderedMap,
    Place, PlaceKind, RegionGuard, RenameIds, RenamedId, Restack, SourceEdit, TagRestore,
};
pub use reads::{
    Ancestor, AttributeEntry, ChildNode, ElementEntry, Hyperlink, LayerComponent, LayerEntry,
    Outline, OutlineOptions, ReadHtml, ReadHtmlOptions, ReadMatch, SearchHit, SearchIn, TreeEntry,
};
pub use selector::{Selected, Selector};
pub use serialize::{escape_attr, escape_text, inner_html, outer_html};
pub use stream::StreamDoc;
pub use tree::*;
pub use undo::{reverse_of, state_guard};
#[cfg(test)]
pub(crate) mod dump;

#[cfg(test)]
mod tests;
