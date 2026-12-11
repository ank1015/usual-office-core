//! The envelope (CHANGE-ENV-001 to 004).

use std::collections::BTreeMap;

#[cfg(feature = "runtime")]
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
pub use usual_base::{Author, Time};

#[cfg(feature = "runtime")]
use crate::book::BookOp;
use crate::error::{Error, Result};

/// One engine's operations in a change.
#[cfg(feature = "runtime")]
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Book"))]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Part {
    Book {
        #[cfg_attr(feature = "tsify", tsify(type = "BookOp[]"))]
        ops: Vec<BookOp>,
    },
    Document {
        tab: String,
        #[cfg_attr(feature = "tsify", tsify(type = "Op[]"))]
        ops: Vec<usual_docs::Op>,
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

const PART_VARIANTS: &[&str] = &["book", "document", "sheets", "canvas", "slides"];

#[cfg(feature = "runtime")]
impl Part {
    /// Parses a single `Part` JSON object without `serde::__private::de::Content` buffering.
    ///
    /// # Errors
    /// Returns any JSON or field validation error.
    pub fn from_json_str(raw: &str) -> std::result::Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .tag("kind")
            .ok_or_else(|| usual_base::de::missing_field("kind"))?;
        match kind.as_str() {
            "book" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { raw "ops" => ops: Vec<BookOp>, BookOp::list_from_json_str },
                Self::Book { ops }
            ),
            "document" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { req "tab" => tab: String, req "ops" => ops: Vec<usual_docs::Op> },
                Self::Document { tab, ops }
            ),
            "sheets" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { req "ops" => ops: Vec<usual_sheets::Op> },
                Self::Sheets { ops }
            ),
            "canvas" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                {
                    req "tab" => tab: String,
                    raw "ops" => ops: Vec<usual_canvas::Op>, |s: &str| {
                        usual_base::de::parse_array(s, |item| {
                            usual_canvas::Op::from_json_str(item)
                                .map_err(|e| usual_base::de::custom_err(e.message()))
                        })
                    },
                    opt "ifRevision" => if_revision: BTreeMap<String, f64>
                },
                Self::Canvas { tab, ops, if_revision }
            ),
            "slides" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                {
                    req "tab" => tab: String,
                    raw "ops" => ops: Vec<usual_slides::ops::Op>, usual_slides::ops::Op::list_from_json_str,
                    opt "ifRevision" => if_revision: BTreeMap<String, u64>
                },
                Self::Slides { tab, ops, if_revision }
            ),
            other => Err(serde::de::Error::unknown_variant(other, PART_VARIANTS)),
        }
    }
}

#[cfg(feature = "runtime")]
impl<'de> Deserialize<'de> for Part {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// One part of a [`RawChange`], keeping `ops` borrowed as unparsed JSON so each target engine
/// parses its own operations in a single pass with zero intermediate buffering.
#[derive(Debug, Clone)]
pub enum RawPart<'a> {
    Book {
        ops: &'a RawValue,
    },
    Document {
        tab: String,
        ops: &'a RawValue,
    },
    Sheets {
        ops: &'a RawValue,
    },
    Canvas {
        tab: String,
        ops: &'a RawValue,
        if_revision: Option<BTreeMap<String, f64>>,
    },
    Slides {
        tab: String,
        ops: &'a RawValue,
        if_revision: Option<BTreeMap<String, u64>>,
    },
}

impl<'a> RawPart<'a> {
    /// Parses one part's envelope without deserializing its `ops` array elements.
    ///
    /// # Errors
    /// Returns any JSON syntax error, missing/unknown field, or non-array `ops`.
    pub fn from_json_str(raw: &'a str) -> std::result::Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .tag("kind")
            .ok_or_else(|| usual_base::de::missing_field("kind"))?;
        let part = match kind.as_str() {
            "book" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { raw_val "ops" => ops },
                Self::Book { ops }
            )?,
            "document" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { req "tab" => tab: String, raw_val "ops" => ops },
                Self::Document { tab, ops }
            )?,
            "sheets" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { raw_val "ops" => ops },
                Self::Sheets { ops }
            )?,
            "canvas" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                {
                    req "tab" => tab: String,
                    raw_val "ops" => ops,
                    opt "ifRevision" => if_revision: BTreeMap<String, f64>
                },
                Self::Canvas { tab, ops, if_revision }
            )?,
            "slides" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                {
                    req "tab" => tab: String,
                    raw_val "ops" => ops,
                    opt "ifRevision" => if_revision: BTreeMap<String, u64>
                },
                Self::Slides { tab, ops, if_revision }
            )?,
            other => return Err(serde::de::Error::unknown_variant(other, PART_VARIANTS)),
        };
        if !part.ops_raw().get().trim_start().starts_with('[') {
            return Err(usual_base::de::custom_err(
                "expected a JSON array for `ops`",
            ));
        }
        Ok(part)
    }

    /// The target engine identifier: `"book"`, `"sheets"`, or the tab ID (`partOf`).
    #[must_use]
    pub fn target(&self) -> &str {
        match self {
            Self::Book { .. } => "book",
            Self::Sheets { .. } => "sheets",
            Self::Document { tab, .. } | Self::Canvas { tab, .. } | Self::Slides { tab, .. } => {
                tab.as_str()
            }
        }
    }

    /// The part's kind tag (`"book"`, `"document"`, `"sheets"`, `"canvas"`, `"slides"`).
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Book { .. } => "book",
            Self::Document { .. } => "document",
            Self::Sheets { .. } => "sheets",
            Self::Canvas { .. } => "canvas",
            Self::Slides { .. } => "slides",
        }
    }

    /// The borrowed raw JSON array of operations.
    #[must_use]
    pub fn ops_raw(&self) -> &'a RawValue {
        match self {
            Self::Book { ops }
            | Self::Document { ops, .. }
            | Self::Sheets { ops }
            | Self::Canvas { ops, .. }
            | Self::Slides { ops, .. } => ops,
        }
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

/// A change: who made it, when, and each engine's operations, applied in order, all or none.
#[cfg(feature = "runtime")]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Book"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub id: String,
    pub author: Author,
    pub time: Time,
    pub parts: Vec<Part>,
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

#[cfg(feature = "runtime")]
impl Change {
    /// Validates a change's JSON envelope and part shapes (CHANGE-ENV-001) without deserializing
    /// individual engine operations.
    ///
    /// # Errors
    /// When it is not a change, or its envelope breaks CHANGE-ENV-001.
    pub fn check_json(json: &str) -> Result<()> {
        check_change_json(json)
    }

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
        check_envelope(&self.id, &self.author, self.time, self.parts.len())
    }

    /// The ID of a change's reverse (CHANGE-ENV-003).
    pub fn reverse_id(id: &str) -> String {
        reverse_change_id(id)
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

#[cfg(all(test, feature = "runtime"))]
mod tests;
