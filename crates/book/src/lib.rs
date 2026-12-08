//! A workbook's structure and the change every tab's edits travel in (decision 0037,
//! `spec/changes/changes.md`).
//!
//! [`Book`] keeps what belongs to the workbook rather than to one tab: its name, its timezone
//! and its tabs in order, with their names, groups, colours and hidden state. It is changed only
//! by [`BookOp`]s, each with an exact reverse, and checks the workbook's rules after each batch
//! (CHANGE-BOOK-003). [`Change`] is the envelope: one change's author, time and parts, a part
//! being one engine's operations. Applying a change across engines is the holder's: each part
//! goes to its engine, in order, and a refused part reverses the ones before it.

mod book;
mod change;
mod error;

pub use book::{Book, BookOp, GridSheet, Group, Tab, TabKind};
pub use change::{Change, Part, Time};
pub use error::{Error, Result};
pub use usual_canvas::{Author, AuthorKind};
