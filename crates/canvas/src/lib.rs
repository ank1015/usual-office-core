//! The local canvas engine (decision 0035, spec/canvas). A canvas holds pages, pages hold
//! frames, and each frame is an HTML document the engine keeps as an element tree.
//!
//! `Canvas` is one canvas tab. Every change is an `Op` applied in a batch with a `Context`
//! (author, time, revisions read); a batch returns its reverse, change records and issues.
//! A frame's document is the html module's, kept by `doc` and parsed when first needed.
#![allow(
    clippy::missing_errors_doc,
    reason = "every error is a CoreError whose code the spec lists"
)]
#![allow(
    clippy::float_cmp,
    reason = "stored numbers are rounded to 0.01 and compared exactly, as the file keeps them"
)]
#![allow(
    clippy::too_many_lines,
    clippy::struct_excessive_bools,
    clippy::maybe_infinite_iter,
    reason = "operations follow the spec's lists; name counters always find a free number"
)]
#![allow(
    clippy::missing_panics_doc,
    reason = "the expects are on lookups checked just before"
)]

mod apply;
pub mod assets;
pub mod canvas;
pub mod change;
mod checkpoint;
pub mod comments;
pub mod components;
pub mod context;
mod create;
pub(crate) mod de {
    pub(crate) use usual_base::de::*;
    pub(crate) use usual_base::sort::*;
}
pub mod design;
pub mod doc;
pub mod elements;
pub mod error;
#[cfg(feature = "json-snapshots")]
pub mod file;
pub mod fontfile;
mod frames;
pub mod html;
pub mod link_value;
pub mod linked;
pub mod links;
pub mod model;
pub mod op;
pub mod page;
pub mod prototypes;
pub mod reads;
pub mod render;
#[cfg(feature = "schema")]
pub mod schema;
mod streams;
pub mod systems;
mod tab;
pub mod tokens;
pub mod trees;
pub mod util;

pub use canvas::Canvas;
pub use change::{Applied, Cause, Change, ChangeKind, Checked, EditSize, Issue};
pub use context::{Author, AuthorKind, Context, ContextInput};
pub use error::{Error, Result};
pub use model::Kind;
pub use op::{CanvasOp, Op};

#[cfg(test)]
mod tests;
