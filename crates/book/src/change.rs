//! The envelope (CHANGE-ENV-001 to 004).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use usual_canvas::Author;

use crate::book::BookOp;
use crate::error::{Error, Result};

/// When a change was made, and the workbook timezone's offset from UTC then (CHANGE-SAME-001).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Book"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Time {
    pub unix_ms: f64,
    pub utc_offset_minutes: f64,
}

impl Time {
    /// The sheets' clock at this time.
    pub fn clock(self) -> usual_sheets::Clock {
        usual_sheets::Clock {
            unix_ms: self.unix_ms,
            utc_offset_minutes: self.utc_offset_minutes,
        }
    }

    fn check(self) -> Result<()> {
        let whole = |v: f64| v.is_finite() && v.fract() == 0.0;
        if !whole(self.unix_ms) || self.unix_ms < 0.0 {
            return Err(Error::invalid(
                "A change's time is a whole number of milliseconds since 1970.",
            ));
        }
        if !whole(self.utc_offset_minutes) || self.utc_offset_minutes.abs() > 840.0 {
            return Err(Error::invalid(
                "A change's UTC offset is a whole number of minutes from -840 to 840.",
            ));
        }
        Ok(())
    }
}

/// One engine's operations in a change.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Book"))]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Part {
    Book {
        #[cfg_attr(feature = "tsify", tsify(type = "BookOp[]"))]
        ops: Vec<BookOp>,
    },
    Document {
        tab: String,
        #[cfg_attr(feature = "tsify", tsify(type = "Op[]"))]
        ops: Vec<usual_core::Op>,
    },
    Sheets {
        #[cfg_attr(feature = "tsify", tsify(type = "SheetOp[]"))]
        ops: Vec<usual_sheets::Op>,
    },
    Canvas {
        tab: String,
        #[cfg_attr(feature = "tsify", tsify(type = "CanvasOp[]"))]
        ops: Vec<usual_canvas::Op>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "Record<string, number>"))]
        if_revision: Option<BTreeMap<String, f64>>,
    },
    /// A slides tab's operations, applied as one batch (spec/slides).
    Slides {
        tab: String,
        #[cfg_attr(feature = "tsify", tsify(type = "SlidesOp[]"))]
        ops: Vec<usual_slides::ops::Op>,
        /// The revisions the author read, by slide, layout or master (SLIDES-AGENT-004).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "Record<string, number>"))]
        if_revision: Option<BTreeMap<String, u64>>,
    },
}

/// A change: who made it, when, and each engine's operations, applied in order, all or none.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Book"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub id: String,
    #[cfg_attr(feature = "tsify", tsify(type = "CanvasAuthor"))]
    pub author: Author,
    pub time: Time,
    pub parts: Vec<Part>,
}

impl Change {
    /// A change from its JSON, its envelope checked; each part's operations are checked by
    /// their engine when applied.
    ///
    /// # Errors
    /// When it is not a change, or its envelope breaks CHANGE-ENV-001.
    pub fn from_json(json: &str) -> Result<Self> {
        let change: Self = serde_json::from_str(json).map_err(|e| Error::invalid(e.to_string()))?;
        change.check()?;
        Ok(change)
    }

    /// CHANGE-ENV-001.
    ///
    /// # Errors
    /// The first rule broken.
    pub fn check(&self) -> Result<()> {
        if self.id.is_empty() || self.id.encode_utf16().count() > 64 {
            return Err(Error::invalid("A change's ID is 1 to 64 characters."));
        }
        self.author
            .check()
            .map_err(|e| Error::invalid(e.to_string()))?;
        self.time.check()?;
        if self.parts.is_empty() {
            return Err(Error::invalid("A change has at least one part."));
        }
        Ok(())
    }

    /// The ID of a change's reverse (CHANGE-ENV-003).
    pub fn reverse_id(id: &str) -> String {
        format!("{id}:undo")
    }

    /// The reverse, from each part's reverse in the order the parts were applied
    /// (CHANGE-ENV-003): the parts in the opposite order, the author and time kept.
    #[must_use]
    pub fn reversed(&self, mut reverses: Vec<Part>) -> Self {
        reverses.reverse();
        Self {
            id: Self::reverse_id(&self.id),
            author: self.author.clone(),
            time: self.time,
            parts: reverses,
        }
    }
}

#[cfg(test)]
mod tests;
