//! A workbook's structure, runtime, and the change every tab's edits travel in (decision 0037,
//! `spec/changes/changes.md`).
//!
//! [`Book`] keeps what belongs to the workbook rather than to one tab: its name, its timezone
//! and its tabs in order, with their names, groups, colours and hidden state. It is changed only
//! by [`BookOp`]s, each with an exact reverse, and checks the workbook's rules after each batch
//! (CHANGE-BOOK-003). [`Change`] is the envelope: one change's author, time and parts, a part
//! being one engine's operations. [`WorkbookRuntime`] owns a [`Book`], lazily mounted tab engines
//! across all four content engines, and an explicit workbook-scoped [`usual_base::Assets`] store,
//! applying changes atomically in a single pass directly in Rust.

mod book;
mod change;
mod error;
#[cfg(feature = "runtime")]
mod runtime;

pub use book::{Book, BookOp, GridSheet, Group, Tab, TabKind};
#[cfg(feature = "runtime")]
pub use change::{Change, Part};
pub use change::{RawChange, RawPart, Time, check_change_json, reverse_change_id};
pub use error::{Error, Result};
#[cfg(feature = "runtime")]
pub use runtime::{
    AppliedBatch, AppliedChange, ApplyChangeOptions, PartFilter, ReversePart, WorkbookRuntime,
};
pub use usual_base::{Author, AuthorKind};
