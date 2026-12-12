//! A workbook: its structure, the change every tab's edits travel in, and a runtime that holds
//! the tabs' engines (decisions 0037 and 0041, `spec/changes/changes.md`).
//!
//! [`Book`] keeps what belongs to the workbook rather than to one tab: its name, its timezone
//! and its tabs in order, with their names, groups, colours and hidden state. It is changed only
//! by [`BookOp`]s, each with an exact reverse, and checks the workbook's rules after each batch
//! (CHANGE-BOOK-003). [`RawChange`] is the envelope: one change's author, time and parts, a part
//! being one engine's operations, named by its kind.
//!
//! The crate knows no engine. [`WorkbookRuntime`] holds the engines a workbook's tabs need, of
//! the kinds an [`EngineRegistry`] lists (any [`usual_base::TabEngine`]), with the workbook's
//! [`usual_base::Assets`], and applies changes atomically across them.

mod book;
mod change;
mod engines;
mod error;
mod runtime;

pub use book::{Book, BookOp, Group, Tab};
pub use change::{BOOK, RawChange, RawPart, Time, check_change_json, reverse_change_id};
pub use engines::{EngineKind, EngineRegistry, Mounted};
pub use error::{Error, Result};
pub use runtime::{
    AppliedBatch, AppliedChange, ApplyChangeOptions, PartFilter, ReversePart, WorkbookRuntime,
};
pub use usual_base::{Author, AuthorKind, SharedPart};
