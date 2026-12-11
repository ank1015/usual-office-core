//! The envelope (CHANGE-ENV-001 to 004).
//!
//! A change is open: each part names its engine by `kind` (`book`, or the kind of an engine the
//! workbook holds, as `document`), a tab for an engine that backs one tab, and that engine's
//! operations. This crate checks the envelope; the runtime knows which kinds there are, and each
//! engine checks its own operations when they are applied.

use std::collections::BTreeMap;

use serde_json::value::RawValue;
pub use usual_base::{Author, Time};

use crate::error::{Error, Result};

/// The kind of the part that changes the workbook's structure ([`crate::BookOp`]s).
pub const BOOK: &str = "book";

/// One part of a [`RawChange`]: an engine's operations, kept as unparsed JSON for the engine to
/// read in one pass.
#[derive(Debug, Clone)]
pub struct RawPart<'a> {
    /// `book`, or the kind of an engine (`usual_base::TabEngine::KIND`).
    pub kind: String,
    /// The tab, for an engine that backs one tab; none for the book and for an engine that backs
    /// every tab of its kind.
    pub tab: Option<String>,
    /// The JSON array of operations.
    pub ops: &'a RawValue,
    /// The revisions the author read, by object, for an engine that refuses a stale change
    /// (SLIDES-AGENT-004, the canvas's frames).
    pub if_revision: Option<BTreeMap<String, u64>>,
}

impl<'a> RawPart<'a> {
    /// Parses one part's envelope without deserializing its `ops` array elements.
    ///
    /// # Errors
    /// Returns any JSON syntax error, missing/unknown field, or non-array `ops`.
    pub fn from_json_str(raw: &'a str) -> std::result::Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let part = usual_base::de_map!(
            obj,
            Self,
            deny(""),
            {
                req "kind" => kind: String,
                opt "tab" => tab: String,
                raw_val "ops" => ops,
                opt "ifRevision" => if_revision: BTreeMap<String, u64>
            },
            Self { kind, tab, ops, if_revision }
        )?;
        if part.kind.is_empty() || part.kind.len() > 64 {
            return Err(usual_base::de::custom_err(
                "a part's kind is 1 to 64 characters",
            ));
        }
        if part.kind == BOOK && part.tab.is_some() {
            return Err(usual_base::de::custom_err("the book part names no tab"));
        }
        if !part.ops.get().trim_start().starts_with('[') {
            return Err(usual_base::de::custom_err(
                "expected a JSON array for `ops`",
            ));
        }
        Ok(part)
    }

    /// The engine it changes: its tab, or its kind (`book`, or a shared engine's kind as
    /// `sheets`) when it names none (`partOf`).
    #[must_use]
    pub fn target(&self) -> &str {
        self.tab.as_deref().unwrap_or(&self.kind)
    }

    /// The part's kind.
    #[must_use]
    pub fn kind(&self) -> &str {
        &self.kind
    }

    /// The borrowed raw JSON array of operations.
    #[must_use]
    pub fn ops_raw(&self) -> &'a RawValue {
        self.ops
    }
}

/// A borrowed change envelope parsed in a single pass, with each part's `ops` kept as `&RawValue`.
#[derive(Debug, Clone)]
pub struct RawChange<'a> {
    pub id: String,
    pub author: Author,
    pub time: Time,
    pub parts: Vec<RawPart<'a>>,
}

impl<'a> RawChange<'a> {
    /// Parses and validates a change envelope in a single pass without deserializing engine ops.
    ///
    /// # Errors
    /// Returns `invalid_value` when the JSON is not a valid change or violates CHANGE-ENV-001.
    pub fn from_json(json: &'a str) -> Result<Self> {
        let obj = usual_base::de::scan_object(json).map_err(|e| Error::invalid(e.to_string()))?;
        let (id, author, time, parts_raw) = usual_base::de_map!(
            obj,
            (String, Author, Time, &RawValue),
            deny(""),
            {
                req "id" => id: String,
                req "author" => author: Author,
                req "time" => time: Time,
                raw_val "parts" => parts
            },
            (id, author, time, parts)
        )
        .map_err(|e| Error::invalid(e.to_string()))?;
        let raw_parts = usual_base::de::scan_array(parts_raw.get())
            .map_err(|e| Error::invalid(e.to_string()))?;
        let mut parts = Vec::with_capacity(raw_parts.len());
        for raw_part in raw_parts {
            parts.push(
                RawPart::from_json_str(raw_part.get())
                    .map_err(|e| Error::invalid(e.to_string()))?,
            );
        }
        check_envelope(&id, &author, time, parts.len())?;
        Ok(Self {
            id,
            author,
            time,
            parts,
        })
    }
}

/// Validates a change's JSON envelope and part shapes (CHANGE-ENV-001) without deserializing
/// individual engine operations.
///
/// # Errors
/// When it is not a change, or its envelope breaks CHANGE-ENV-001.
pub fn check_change_json(json: &str) -> Result<()> {
    RawChange::from_json(json).map(|_| ())
}

/// The ID of a change's reverse (CHANGE-ENV-003).
#[must_use]
pub fn reverse_change_id(id: &str) -> String {
    format!("{id}:undo")
}

fn check_envelope(id: &str, author: &Author, time: Time, part_count: usize) -> Result<()> {
    if id.is_empty() || id.encode_utf16().count() > 64 {
        return Err(Error::invalid("A change's ID is 1 to 64 characters."));
    }
    author.check().map_err(|e| Error::invalid(e.to_string()))?;
    time.check()?;
    if part_count == 0 {
        return Err(Error::invalid("A change has at least one part."));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
