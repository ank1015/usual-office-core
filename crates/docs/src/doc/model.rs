//! What a document is made of, as the app and the file see it: its page, and its paragraphs of
//! runs of text (decision 0029, `spec/docs/engine.md`).

use serde::ser::SerializeMap;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::sync::Arc;

use super::{LineRule, ListNumbering, ParagraphBorders, TabStop};
use crate::format::Change;

/// A document's content: its page, and its paragraphs in order.
#[derive(Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Doc {
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    #[cfg_attr(
        feature = "tsify",
        tsify(optional, type = "Record<string, NamedStyle>")
    )]
    pub styles: std::collections::BTreeMap<String, NamedStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style_defaults: Option<NamedStyle>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub footnote_options: Option<NoteOptions>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub endnote_options: Option<NoteOptions>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bookmarks: Vec<Bookmark>,
    pub page: DocPage,
    /// At least one.
    #[serde(alias = "paragraphs", deserialize_with = "super::blocks::read_blocks")]
    #[cfg_attr(
        feature = "schema",
        schemars(with = "Vec<crate::schema::BlockInput>", length(min = 1))
    )]
    pub blocks: Vec<super::DocBlock>,
    #[serde(default)]
    pub header: Vec<Paragraph>,
    #[serde(default)]
    pub footer: Vec<Paragraph>,
    #[serde(default)]
    pub notes: Vec<super::DocNote>,
    /// Lazily-built O(1) ID and paragraph-location index. Ignored by serde, `PartialEq`,
    /// `Debug`, and `Clone`.
    #[serde(skip)]
    #[cfg_attr(feature = "tsify", tsify(skip))]
    pub(crate) index: std::sync::OnceLock<Box<super::index::DocIndex>>,
}

impl Clone for Doc {
    fn clone(&self) -> Self {
        Self {
            styles: self.styles.clone(),
            style_defaults: self.style_defaults.clone(),
            footnote_options: self.footnote_options,
            endnote_options: self.endnote_options,
            bookmarks: self.bookmarks.clone(),
            page: self.page.clone(),
            blocks: self.blocks.clone(),
            header: self.header.clone(),
            footer: self.footer.clone(),
            notes: self.notes.clone(),
            index: std::sync::OnceLock::new(),
        }
    }
}

impl PartialEq for Doc {
    fn eq(&self, other: &Self) -> bool {
        self.styles == other.styles
            && self.style_defaults == other.style_defaults
            && self.footnote_options == other.footnote_options
            && self.endnote_options == other.endnote_options
            && self.bookmarks == other.bookmarks
            && self.page == other.page
            && self.blocks == other.blocks
            && self.header == other.header
            && self.footer == other.footer
            && self.notes == other.notes
    }
}

#[allow(clippy::missing_fields_in_debug)]
impl std::fmt::Debug for Doc {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Doc")
            .field("styles", &self.styles)
            .field("style_defaults", &self.style_defaults)
            .field("footnote_options", &self.footnote_options)
            .field("endnote_options", &self.endnote_options)
            .field("bookmarks", &self.bookmarks)
            .field("page", &self.page)
            .field("blocks", &self.blocks)
            .field("header", &self.header)
            .field("footer", &self.footer)
            .field("notes", &self.notes)
            .finish()
    }
}

/// A document's page: its size and margins, in points.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocPage {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<Box<SectionOptions>>,
    pub width: f64,
    pub height: f64,
    pub margins: DocMargins,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border: Option<super::DocBorder>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub columns: Option<super::DocColumns>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub default_tab_stop: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_numbers: Option<super::DocLineNumbers>,
    #[serde(default = "default_distance")]
    pub header_distance: f64,
    #[serde(default = "default_distance")]
    pub footer_distance: f64,
}

/// A page's margins, in points.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocMargins {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

const fn default_distance() -> f64 {
    36.0
}

/// Letter, with 1 inch margins: every document's page, as Word's in the United States.
pub const LETTER: DocPage = DocPage {
    section: None,
    header_distance: default_distance(),
    footer_distance: default_distance(),
    color: None,
    border: None,
    columns: None,
    default_tab_stop: None,
    line_numbers: None,
    width: 612.0,
    height: 792.0,
    margins: DocMargins {
        top: 72.0,
        right: 72.0,
        bottom: 72.0,
        left: 72.0,
    },
};

/// A piece of a paragraph's text with its marks. Runs side by side are never the same in
/// every mark, and none is empty.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(
    any(feature = "tsify", feature = "schema"),
    serde(rename_all = "camelCase")
)]
pub struct Run {
    /// UTF-16 editing offsets count a tab or a manual line break as one.
    pub text: String,
    #[cfg_attr(any(feature = "tsify", feature = "schema"), serde(flatten))]
    pub marks: Marks,
}

/// Sub- or superscript.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum TextScript {
    Sub,
    Super,
}

/// How a paragraph's lines are placed between its indents.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ParagraphAlign {
    Left,
    Center,
    Right,
    Justify,
}

/// The list a paragraph is in, at its level (0 to 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum ParagraphList {
    Bullet {
        level: u8,
        /// Its character: `•`, `○`, `▪` by level when left out, over again.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        bullet: Option<String>,
    },
    Number {
        level: u8,
        /// `1.`, `a.`, `i.` by level when left out, over again.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        format: Option<NumberingFormat>,
    },
}

impl ParagraphList {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .tag("kind")
            .ok_or_else(|| usual_base::de::missing_field("kind"))?;
        match kind.as_str() {
            "bullet" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { req "level" => level: u8, opt "bullet" => bullet: String },
                Self::Bullet { level, bullet }
            ),
            "number" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { req "level" => level: u8, opt "format" => format: NumberingFormat },
                Self::Number { level, format }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["bullet", "number"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for ParagraphList {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

impl ParagraphList {
    pub(crate) fn level(&self) -> u8 {
        match self {
            Self::Bullet { level, .. } | Self::Number { level, .. } => *level,
        }
    }
}

/// How a numbered paragraph's number is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub enum NumberingFormat {
    #[serde(rename = "1.")]
    Decimal,
    #[serde(rename = "1)")]
    DecimalParen,
    #[serde(rename = "(1)")]
    DecimalParens,
    #[serde(rename = "a.")]
    Lower,
    #[serde(rename = "a)")]
    LowerParen,
    #[serde(rename = "(a)")]
    LowerParens,
    #[serde(rename = "A.")]
    Upper,
    #[serde(rename = "A)")]
    UpperParen,
    #[serde(rename = "(A)")]
    UpperParens,
    #[serde(rename = "i.")]
    LowerRoman,
    #[serde(rename = "i)")]
    LowerRomanParen,
    #[serde(rename = "(i)")]
    LowerRomanParens,
    #[serde(rename = "I.")]
    UpperRoman,
    #[serde(rename = "I)")]
    UpperRomanParen,
    #[serde(rename = "(I)")]
    UpperRomanParens,
}

/// The dimensions of a resized inline picture, in points.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct DocPictureSize {
    pub width: f64,
    pub height: f64,
}

impl DocPictureSize {
    pub(crate) fn valid(self) -> bool {
        [self.width, self.height]
            .into_iter()
            .all(|v| v.is_finite() && v > 0.0)
    }
}

/// A Show Markup category for decisions limited to the changes shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum RevisionCategory {
    Content,
    Formatting,
}

/// A tracked change, identified and dated by its authoring envelope.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct Suggestion {
    pub id: String,
    pub author: String,
    pub time: f64,
}

/// A position between UTF-16 code units in a document paragraph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct DocPlace {
    pub paragraph: String,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub at: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum NoteFormat {
    Decimal,
    LowerLetter,
    LowerRoman,
    Symbol,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum NoteRestart {
    Continuous,
    EachSect,
    EachPage,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum NotePlacement {
    PageBottom,
    BeneathText,
    DocEnd,
    SectEnd,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct NoteOptions {
    pub format: NoteFormat,
    pub start: u16,
    pub restart: NoteRestart,
    pub placement: NotePlacement,
}

impl NoteOptions {
    pub(crate) fn check(self, kind: super::NoteKind) -> Result<(), crate::Error> {
        use NotePlacement::{BeneathText, DocEnd, PageBottom, SectEnd};
        if self.start == 0
            || !matches!(
                (kind, self.placement),
                (super::NoteKind::Foot, PageBottom | BeneathText)
                    | (super::NoteKind::End, DocEnd | SectEnd)
            )
        {
            return Err(crate::Error::InvalidDoc(
                "invalid note start or placement".into(),
            ));
        }
        Ok(())
    }
}

/// A named text range. Links address its stable ID independently of its Word name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct Bookmark {
    pub id: String,
    pub name: String,
    pub range: DocRange,
}

/// Current model text and UTF-16 endpoints of a bookmark or paragraph anchor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ResolvedAnchor {
    pub range: DocRange,
    pub text: String,
}

/// A comment's two ends. A deleted range is collapsed at the former text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct DocRange {
    pub from: DocPlace,
    pub to: DocPlace,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub deleted: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum UnderlineStyle {
    Double,
    Words,
}

// ---------------------------------------------------------------------------
// Compact Marks (16 bytes inline on 64-bit) & MarkChanges
// ---------------------------------------------------------------------------

const SHIFT_BOLD: u32 = 0;
const SHIFT_ITALIC: u32 = 2;
const SHIFT_UNDERLINE: u32 = 4;
const SHIFT_STRIKE: u32 = 6;
const SHIFT_CAPS: u32 = 8;
const SHIFT_SMALL_CAPS: u32 = 10;
const SHIFT_SCRIPT: u32 = 12;
const SHIFT_UNDERLINE_STYLE: u32 = 14;
const BIT_LEGACY_LITERAL: u32 = 1 << 16;

#[inline]
const fn get_opt_bool(flags: u32, shift: u32) -> Option<bool> {
    match (flags >> shift) & 0b11 {
        1 => Some(false),
        2 => Some(true),
        _ => None,
    }
}

#[inline]
fn set_opt_bool(flags: &mut u32, shift: u32, value: Option<bool>) {
    let bits = match value {
        None => 0,
        Some(false) => 1,
        Some(true) => 2,
    };
    *flags = (*flags & !(0b11 << shift)) | (bits << shift);
}

/// Heap-allocated rare/heavy run marks (allocated only when at least one field is `Some`).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct MarkExtras {
    pub object: Option<Box<super::DocObject>>,
    pub character_style: Option<String>,
    pub formatted: Option<Vec<super::FormatRevision>>,
    pub inserted: Option<Box<Suggestion>>,
    pub deleted: Option<Box<Suggestion>>,
    pub underline_color: Option<String>,
    pub font: Option<String>,
    /// In points.
    pub size: Option<f64>,
    /// As `#RRGGBB`.
    pub color: Option<String>,
    /// As `#RRGGBB`.
    pub highlight: Option<String>,
    pub link: Option<String>,
}

static EMPTY_MARK_EXTRAS: MarkExtras = MarkExtras {
    object: None,
    character_style: None,
    formatted: None,
    inserted: None,
    deleted: None,
    underline_color: None,
    font: None,
    size: None,
    color: None,
    highlight: None,
    link: None,
};

impl MarkExtras {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.object.is_none()
            && self.character_style.is_none()
            && self.formatted.is_none()
            && self.inserted.is_none()
            && self.deleted.is_none()
            && self.underline_color.is_none()
            && self.font.is_none()
            && self.size.is_none()
            && self.color.is_none()
            && self.highlight.is_none()
            && self.link.is_none()
    }
}

/// The marks of a piece of text: each left out is its paragraph's style's.
///
/// Compact 16-byte layout on 64-bit: common boolean/enum formatting flags live inline in a
/// `u32` bitfield, while strings, font size, objects, links, and tracked revisions live behind
/// `Option<Box<MarkExtras>>`.
#[derive(Debug, Clone, Default)]
pub struct Marks {
    flags: u32,
    extras: Option<Box<MarkExtras>>,
}

impl PartialEq for Marks {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        if self.flags != other.flags {
            return false;
        }
        match (&self.extras, &other.extras) {
            (None, None) => true,
            (Some(a), Some(b)) => a == b,
            (Some(a), None) => a.is_empty(),
            (None, Some(b)) => b.is_empty(),
        }
    }
}

impl Marks {
    #[inline]
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.flags == 0 && self.extras.as_deref().is_none_or(MarkExtras::is_empty)
    }

    #[inline]
    #[must_use]
    pub fn has_extras(&self) -> bool {
        self.extras.is_some()
    }

    #[inline]
    #[must_use]
    pub fn extras(&self) -> &MarkExtras {
        self.extras.as_deref().unwrap_or(&EMPTY_MARK_EXTRAS)
    }

    #[inline]
    pub fn extras_mut(&mut self) -> &mut MarkExtras {
        self.extras
            .get_or_insert_with(|| Box::new(MarkExtras::default()))
    }

    #[inline]
    pub(crate) fn extras_opt_mut(&mut self) -> Option<&mut MarkExtras> {
        self.extras.as_deref_mut()
    }

    #[inline]
    pub fn compact(&mut self) {
        if self.extras.as_deref().is_some_and(MarkExtras::is_empty) {
            self.extras = None;
        }
    }

    // --- Inline flag accessors ---

    #[inline]
    #[must_use]
    pub const fn bold(&self) -> Option<bool> {
        get_opt_bool(self.flags, SHIFT_BOLD)
    }
    #[inline]
    pub fn set_bold(&mut self, value: Option<bool>) {
        set_opt_bool(&mut self.flags, SHIFT_BOLD, value);
    }

    #[inline]
    #[must_use]
    pub const fn italic(&self) -> Option<bool> {
        get_opt_bool(self.flags, SHIFT_ITALIC)
    }
    #[inline]
    pub fn set_italic(&mut self, value: Option<bool>) {
        set_opt_bool(&mut self.flags, SHIFT_ITALIC, value);
    }

    #[inline]
    #[must_use]
    pub const fn underline(&self) -> Option<bool> {
        get_opt_bool(self.flags, SHIFT_UNDERLINE)
    }
    #[inline]
    pub fn set_underline(&mut self, value: Option<bool>) {
        set_opt_bool(&mut self.flags, SHIFT_UNDERLINE, value);
    }

    #[inline]
    #[must_use]
    pub const fn strike(&self) -> Option<bool> {
        get_opt_bool(self.flags, SHIFT_STRIKE)
    }
    #[inline]
    pub fn set_strike(&mut self, value: Option<bool>) {
        set_opt_bool(&mut self.flags, SHIFT_STRIKE, value);
    }

    #[inline]
    #[must_use]
    pub const fn caps(&self) -> Option<bool> {
        get_opt_bool(self.flags, SHIFT_CAPS)
    }
    #[inline]
    pub fn set_caps(&mut self, value: Option<bool>) {
        set_opt_bool(&mut self.flags, SHIFT_CAPS, value);
    }

    #[inline]
    #[must_use]
    pub const fn small_caps(&self) -> Option<bool> {
        get_opt_bool(self.flags, SHIFT_SMALL_CAPS)
    }
    #[inline]
    pub fn set_small_caps(&mut self, value: Option<bool>) {
        set_opt_bool(&mut self.flags, SHIFT_SMALL_CAPS, value);
    }

    #[inline]
    #[must_use]
    pub const fn script(&self) -> Option<TextScript> {
        match (self.flags >> SHIFT_SCRIPT) & 0b11 {
            1 => Some(TextScript::Sub),
            2 => Some(TextScript::Super),
            _ => None,
        }
    }
    #[inline]
    pub fn set_script(&mut self, value: Option<TextScript>) {
        let bits = match value {
            None => 0,
            Some(TextScript::Sub) => 1,
            Some(TextScript::Super) => 2,
        };
        self.flags = (self.flags & !(0b11 << SHIFT_SCRIPT)) | (bits << SHIFT_SCRIPT);
    }

    #[inline]
    #[must_use]
    pub const fn underline_style(&self) -> Option<UnderlineStyle> {
        match (self.flags >> SHIFT_UNDERLINE_STYLE) & 0b11 {
            1 => Some(UnderlineStyle::Double),
            2 => Some(UnderlineStyle::Words),
            _ => None,
        }
    }
    #[inline]
    pub fn set_underline_style(&mut self, value: Option<UnderlineStyle>) {
        let bits = match value {
            None => 0,
            Some(UnderlineStyle::Double) => 1,
            Some(UnderlineStyle::Words) => 2,
        };
        self.flags =
            (self.flags & !(0b11 << SHIFT_UNDERLINE_STYLE)) | (bits << SHIFT_UNDERLINE_STYLE);
    }

    #[inline]
    #[must_use]
    pub const fn legacy_literal(&self) -> bool {
        (self.flags & BIT_LEGACY_LITERAL) != 0
    }
    #[inline]
    pub fn set_legacy_literal(&mut self, value: bool) {
        if value {
            self.flags |= BIT_LEGACY_LITERAL;
        } else {
            self.flags &= !BIT_LEGACY_LITERAL;
        }
    }

    // --- Boxed extra accessors ---

    #[inline]
    #[must_use]
    pub fn object(&self) -> Option<&super::DocObject> {
        self.extras.as_deref().and_then(|e| e.object.as_deref())
    }
    #[inline]
    pub fn object_mut(&mut self) -> Option<&mut super::DocObject> {
        self.extras
            .as_deref_mut()
            .and_then(|e| e.object.as_deref_mut())
    }
    #[inline]
    pub fn set_object(&mut self, value: Option<super::DocObject>) {
        match value {
            Some(v) => self.extras_mut().object = Some(Box::new(v)),
            None => {
                if let Some(e) = &mut self.extras {
                    e.object = None;
                    self.compact();
                }
            }
        }
    }
    #[inline]
    pub fn take_object(&mut self) -> Option<super::DocObject> {
        let out = self.extras.as_deref_mut()?.object.take().map(|b| *b);
        self.compact();
        out
    }

    #[inline]
    #[must_use]
    pub fn character_style(&self) -> Option<&String> {
        self.extras
            .as_deref()
            .and_then(|e| e.character_style.as_ref())
    }
    #[inline]
    pub fn set_character_style(&mut self, value: Option<String>) {
        match value {
            Some(v) => self.extras_mut().character_style = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.character_style = None;
                    self.compact();
                }
            }
        }
    }

    #[inline]
    #[must_use]
    pub fn formatted(&self) -> Option<&Vec<super::FormatRevision>> {
        self.extras.as_deref().and_then(|e| e.formatted.as_ref())
    }
    #[inline]
    pub fn set_formatted(&mut self, value: Option<Vec<super::FormatRevision>>) {
        match value {
            Some(v) => self.extras_mut().formatted = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.formatted = None;
                    self.compact();
                }
            }
        }
    }

    #[inline]
    #[must_use]
    pub fn inserted(&self) -> Option<&Suggestion> {
        self.extras.as_deref().and_then(|e| e.inserted.as_deref())
    }
    #[inline]
    pub fn set_inserted(&mut self, value: Option<Box<Suggestion>>) {
        match value {
            Some(v) => self.extras_mut().inserted = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.inserted = None;
                    self.compact();
                }
            }
        }
    }

    #[inline]
    #[must_use]
    pub fn deleted(&self) -> Option<&Suggestion> {
        self.extras.as_deref().and_then(|e| e.deleted.as_deref())
    }
    #[inline]
    pub fn set_deleted(&mut self, value: Option<Box<Suggestion>>) {
        match value {
            Some(v) => self.extras_mut().deleted = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.deleted = None;
                    self.compact();
                }
            }
        }
    }

    #[inline]
    #[must_use]
    pub fn underline_color(&self) -> Option<&String> {
        self.extras
            .as_deref()
            .and_then(|e| e.underline_color.as_ref())
    }
    #[inline]
    pub fn set_underline_color(&mut self, value: Option<String>) {
        match value {
            Some(v) => self.extras_mut().underline_color = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.underline_color = None;
                    self.compact();
                }
            }
        }
    }

    #[inline]
    #[must_use]
    pub fn font(&self) -> Option<&String> {
        self.extras.as_deref().and_then(|e| e.font.as_ref())
    }
    #[inline]
    pub fn set_font(&mut self, value: Option<String>) {
        match value {
            Some(v) => self.extras_mut().font = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.font = None;
                    self.compact();
                }
            }
        }
    }

    #[inline]
    #[must_use]
    pub fn size(&self) -> Option<f64> {
        self.extras.as_deref().and_then(|e| e.size)
    }
    #[inline]
    pub fn set_size(&mut self, value: Option<f64>) {
        match value {
            Some(v) => self.extras_mut().size = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.size = None;
                    self.compact();
                }
            }
        }
    }

    #[inline]
    #[must_use]
    pub fn color(&self) -> Option<&String> {
        self.extras.as_deref().and_then(|e| e.color.as_ref())
    }
    #[inline]
    pub fn set_color(&mut self, value: Option<String>) {
        match value {
            Some(v) => self.extras_mut().color = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.color = None;
                    self.compact();
                }
            }
        }
    }

    #[inline]
    #[must_use]
    pub fn highlight(&self) -> Option<&String> {
        self.extras.as_deref().and_then(|e| e.highlight.as_ref())
    }
    #[inline]
    pub fn set_highlight(&mut self, value: Option<String>) {
        match value {
            Some(v) => self.extras_mut().highlight = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.highlight = None;
                    self.compact();
                }
            }
        }
    }

    #[inline]
    #[must_use]
    pub fn link(&self) -> Option<&String> {
        self.extras.as_deref().and_then(|e| e.link.as_ref())
    }
    #[inline]
    pub fn set_link(&mut self, value: Option<String>) {
        match value {
            Some(v) => self.extras_mut().link = Some(v),
            None => {
                if let Some(e) = &mut self.extras {
                    e.link = None;
                    self.compact();
                }
            }
        }
    }

    /// Returns a clone of these marks stripped of object, revisions, suggestions, and
    /// `legacy_literal` — used when inheriting typing marks at a caret.
    #[must_use]
    pub(crate) fn for_typing(&self) -> Self {
        let flags = self.flags & !BIT_LEGACY_LITERAL;
        let Some(e) = self.extras.as_deref() else {
            return Self {
                flags,
                extras: None,
            };
        };
        let extra = MarkExtras {
            object: None,
            formatted: None,
            inserted: None,
            deleted: None,
            character_style: e.character_style.clone(),
            underline_color: e.underline_color.clone(),
            font: e.font.clone(),
            size: e.size,
            color: e.color.clone(),
            highlight: e.highlight.clone(),
            link: e.link.clone(),
        };
        let extras = (!extra.is_empty()).then(|| Box::new(extra));
        Self { flags, extras }
    }

    fn serialize_fields<M: SerializeMap>(&self, map: &mut M) -> Result<(), M::Error> {
        if let Some(e) = self.extras.as_deref()
            && let Some(obj) = e.object.as_deref()
        {
            map.serialize_entry("object", obj)?;
        }
        if self.legacy_literal() {
            map.serialize_entry("legacyLiteral", &true)?;
        }
        if let Some(e) = self.extras.as_deref() {
            if let Some(v) = &e.character_style {
                map.serialize_entry("characterStyle", v)?;
            }
            if let Some(v) = &e.formatted {
                map.serialize_entry("formatted", v)?;
            }
            if let Some(v) = &e.inserted {
                map.serialize_entry("inserted", v)?;
            }
            if let Some(v) = &e.deleted {
                map.serialize_entry("deleted", v)?;
            }
        }
        if self.flags != 0 {
            if let Some(v) = self.bold() {
                map.serialize_entry("bold", &v)?;
            }
            if let Some(v) = self.italic() {
                map.serialize_entry("italic", &v)?;
            }
            if let Some(v) = self.underline() {
                map.serialize_entry("underline", &v)?;
            }
            if let Some(v) = self.caps() {
                map.serialize_entry("caps", &v)?;
            }
            if let Some(v) = self.small_caps() {
                map.serialize_entry("smallCaps", &v)?;
            }
            if let Some(v) = self.underline_style() {
                map.serialize_entry("underlineStyle", &v)?;
            }
        }
        if let Some(e) = self.extras.as_deref()
            && let Some(v) = &e.underline_color
        {
            map.serialize_entry("underlineColor", v)?;
        }
        if self.flags != 0 {
            if let Some(v) = self.strike() {
                map.serialize_entry("strike", &v)?;
            }
            if let Some(v) = self.script() {
                map.serialize_entry("script", &v)?;
            }
        }
        if let Some(e) = self.extras.as_deref() {
            if let Some(v) = &e.font {
                map.serialize_entry("font", v)?;
            }
            if let Some(v) = &e.size {
                map.serialize_entry("size", v)?;
            }
            if let Some(v) = &e.color {
                map.serialize_entry("color", v)?;
            }
            if let Some(v) = &e.highlight {
                map.serialize_entry("highlight", v)?;
            }
            if let Some(v) = &e.link {
                map.serialize_entry("link", v)?;
            }
        }
        Ok(())
    }

    fn deserialize_field<'de, A: serde::de::MapAccess<'de>>(
        &mut self,
        key: &str,
        map: &mut A,
    ) -> Result<(), A::Error> {
        match key {
            "object" => {
                let v: Option<Box<super::DocObject>> = map.next_value()?;
                if let Some(v) = v {
                    self.extras_mut().object = Some(v);
                }
            }
            "legacyLiteral" => self.set_legacy_literal(map.next_value()?),
            "characterStyle" => {
                if let Some(v) = map.next_value::<Option<String>>()? {
                    self.extras_mut().character_style = Some(v);
                }
            }
            "formatted" => {
                if let Some(v) = map.next_value::<Option<Vec<super::FormatRevision>>>()? {
                    self.extras_mut().formatted = Some(v);
                }
            }
            "inserted" => {
                if let Some(v) = map.next_value::<Option<Box<Suggestion>>>()? {
                    self.extras_mut().inserted = Some(v);
                }
            }
            "deleted" => {
                if let Some(v) = map.next_value::<Option<Box<Suggestion>>>()? {
                    self.extras_mut().deleted = Some(v);
                }
            }
            "bold" => self.set_bold(map.next_value()?),
            "italic" => self.set_italic(map.next_value()?),
            "underline" => self.set_underline(map.next_value()?),
            "caps" => self.set_caps(map.next_value()?),
            "smallCaps" => self.set_small_caps(map.next_value()?),
            "underlineStyle" => self.set_underline_style(map.next_value()?),
            "underlineColor" => {
                if let Some(v) = map.next_value::<Option<String>>()? {
                    self.extras_mut().underline_color = Some(v);
                }
            }
            "strike" => self.set_strike(map.next_value()?),
            "script" => self.set_script(map.next_value()?),
            "font" => {
                if let Some(v) = map.next_value::<Option<String>>()? {
                    self.extras_mut().font = Some(v);
                }
            }
            "size" => {
                if let Some(v) = map.next_value::<Option<f64>>()? {
                    self.extras_mut().size = Some(v);
                }
            }
            "color" => {
                if let Some(v) = map.next_value::<Option<String>>()? {
                    self.extras_mut().color = Some(v);
                }
            }
            "highlight" => {
                if let Some(v) = map.next_value::<Option<String>>()? {
                    self.extras_mut().highlight = Some(v);
                }
            }
            "link" => {
                if let Some(v) = map.next_value::<Option<String>>()? {
                    self.extras_mut().link = Some(v);
                }
            }
            _ => {
                let _ = map.next_value::<serde::de::IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

impl Serialize for Marks {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(None)?;
        self.serialize_fields(&mut map)?;
        map.end()
    }
}

impl<'de> Deserialize<'de> for Marks {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Marks;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a marks object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Self::Value, A::Error> {
                let mut marks = Marks::default();
                while let Some(key) = map.next_key::<Cow<'de, str>>()? {
                    marks.deserialize_field(&key, &mut map)?;
                }
                Ok(marks)
            }
        }
        deserializer.deserialize_map(V)
    }
}

impl Serialize for Run {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        if self.marks.is_empty() {
            let mut map = serializer.serialize_map(Some(1))?;
            map.serialize_entry("text", &self.text)?;
            return map.end();
        }
        let mut map = serializer.serialize_map(None)?;
        map.serialize_entry("text", &self.text)?;
        self.marks.serialize_fields(&mut map)?;
        map.end()
    }
}

impl<'de> Deserialize<'de> for Run {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Run;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a text run object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Self::Value, A::Error> {
                let mut text: Option<String> = None;
                let mut marks = Marks::default();
                while let Some(key) = map.next_key::<Cow<'de, str>>()? {
                    if key == "text" {
                        if text.is_some() {
                            return Err(serde::de::Error::duplicate_field("text"));
                        }
                        text = Some(map.next_value()?);
                    } else {
                        marks.deserialize_field(&key, &mut map)?;
                    }
                }
                let text = text.ok_or_else(|| serde::de::Error::missing_field("text"))?;
                Ok(Run { text, marks })
            }
        }
        deserializer.deserialize_map(V)
    }
}

/// Marks set on text: each a value, or `null` to take it out (back to the style's).
/// One left out stays as it is.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarkChanges {
    /// Replace a drawing in place, keeping comment and selection endpoints intact.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub drawing: Option<Box<super::DocObject>>,
    /// New dimensions for the pictures in the span.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub picture_size: Option<DocPictureSize>,
    /// New alternative text for the pictures in the span.
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub picture_alt: Change<String>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub character_style: Change<String>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub formatted: Change<Vec<super::FormatRevision>>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub inserted: Change<Box<Suggestion>>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub deleted: Change<Box<Suggestion>>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bold: Change<bool>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub italic: Change<bool>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub underline: Change<bool>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub caps: Change<bool>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub small_caps: Change<bool>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub underline_style: Change<UnderlineStyle>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub underline_color: Change<String>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub strike: Change<bool>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub script: Change<TextScript>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub font: Change<String>,
    /// In points.
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub size: Change<f64>,
    /// As `#RRGGBB`.
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Change<String>,
    /// As `#RRGGBB`.
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub highlight: Change<String>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub link: Change<String>,
}

fn apply_inline<T: Copy>(change: &Change<T>, set: impl FnOnce(Option<T>)) {
    match change {
        Change::Keep => {}
        Change::Clear => set(None),
        Change::Set(v) => set(Some(*v)),
    }
}

impl MarkChanges {
    #[cfg(feature = "files")]
    pub(crate) fn from_marks(marks: Marks) -> Self {
        let mut out = Self {
            bold: marks.bold().map_or(Change::Keep, Change::Set),
            italic: marks.italic().map_or(Change::Keep, Change::Set),
            underline: marks.underline().map_or(Change::Keep, Change::Set),
            caps: marks.caps().map_or(Change::Keep, Change::Set),
            small_caps: marks.small_caps().map_or(Change::Keep, Change::Set),
            underline_style: marks.underline_style().map_or(Change::Keep, Change::Set),
            strike: marks.strike().map_or(Change::Keep, Change::Set),
            script: marks.script().map_or(Change::Keep, Change::Set),
            ..Self::default()
        };
        if let Some(e) = marks.extras {
            out.character_style = e.character_style.map_or(Change::Keep, Change::Set);
            out.formatted = e.formatted.map_or(Change::Keep, Change::Set);
            out.inserted = e.inserted.map_or(Change::Keep, Change::Set);
            out.deleted = e.deleted.map_or(Change::Keep, Change::Set);
            out.underline_color = e.underline_color.map_or(Change::Keep, Change::Set);
            out.font = e.font.map_or(Change::Keep, Change::Set);
            out.size = e.size.map_or(Change::Keep, Change::Set);
            out.color = e.color.map_or(Change::Keep, Change::Set);
            out.highlight = e.highlight.map_or(Change::Keep, Change::Set);
            out.link = e.link.map_or(Change::Keep, Change::Set);
        }
        out
    }

    pub(crate) fn changes_picture(&self) -> bool {
        self.picture_size.is_some() || !self.picture_alt.is_keep()
    }

    pub(crate) fn apply(&self, marks: &mut Marks) {
        if let Some(drawing) = &self.drawing {
            marks.extras_mut().object = Some(drawing.clone());
        }
        apply_inline(&self.bold, |v| marks.set_bold(v));
        apply_inline(&self.italic, |v| marks.set_italic(v));
        apply_inline(&self.underline, |v| marks.set_underline(v));
        apply_inline(&self.caps, |v| marks.set_caps(v));
        apply_inline(&self.small_caps, |v| marks.set_small_caps(v));
        apply_inline(&self.underline_style, |v| marks.set_underline_style(v));
        apply_inline(&self.strike, |v| marks.set_strike(v));
        apply_inline(&self.script, |v| marks.set_script(v));

        let touches_extras = !self.character_style.is_keep()
            || !self.formatted.is_keep()
            || !self.inserted.is_keep()
            || !self.deleted.is_keep()
            || !self.underline_color.is_keep()
            || !self.font.is_keep()
            || !self.size.is_keep()
            || !self.color.is_keep()
            || !self.highlight.is_keep()
            || !self.link.is_keep();
        if touches_extras {
            let e = marks.extras_mut();
            self.character_style.apply_to(&mut e.character_style);
            self.formatted.apply_to(&mut e.formatted);
            self.inserted.apply_to(&mut e.inserted);
            self.deleted.apply_to(&mut e.deleted);
            self.underline_color.apply_to(&mut e.underline_color);
            self.font.apply_to(&mut e.font);
            self.size.apply_to(&mut e.size);
            self.color.apply_to(&mut e.color);
            self.highlight.apply_to(&mut e.highlight);
            self.link.apply_to(&mut e.link);
        }
        if let Some(super::DocObject::Picture {
            width, height, alt, ..
        }) = marks.object_mut()
        {
            if let Some(size) = self.picture_size {
                *width = size.width;
                *height = size.height;
            }
            self.picture_alt.apply_to(alt);
        }
        marks.compact();
    }

    /// What puts back `marks` where these change them.
    pub(crate) fn undoing(&self, marks: &Marks) -> Self {
        let (picture_size, picture_alt) =
            if let Some(super::DocObject::Picture {
                width, height, alt, ..
            }) = marks.object()
            {
                (
                    self.picture_size.map(|_| DocPictureSize {
                        width: *width,
                        height: *height,
                    }),
                    if self.picture_alt.is_keep() {
                        Change::Keep
                    } else {
                        alt.clone().map_or(Change::Clear, Change::Set)
                    },
                )
            } else {
                (None, Change::Keep)
            };
        let e = marks.extras();
        macro_rules! undo_copy {
            ($c:expr, $v:expr) => {
                if $c.is_keep() {
                    Change::Keep
                } else {
                    $v.map_or(Change::Clear, Change::Set)
                }
            };
        }
        macro_rules! undo_ref {
            ($c:expr, $v:expr) => {
                if $c.is_keep() {
                    Change::Keep
                } else {
                    $v.clone().map_or(Change::Clear, Change::Set)
                }
            };
        }
        Self {
            drawing: self.drawing.as_ref().and_then(|_| e.object.clone()),
            picture_size,
            picture_alt,
            character_style: undo_ref!(self.character_style, e.character_style),
            formatted: undo_ref!(self.formatted, e.formatted),
            inserted: undo_ref!(self.inserted, e.inserted),
            deleted: undo_ref!(self.deleted, e.deleted),
            bold: undo_copy!(self.bold, marks.bold()),
            italic: undo_copy!(self.italic, marks.italic()),
            underline: undo_copy!(self.underline, marks.underline()),
            caps: undo_copy!(self.caps, marks.caps()),
            small_caps: undo_copy!(self.small_caps, marks.small_caps()),
            underline_style: undo_copy!(self.underline_style, marks.underline_style()),
            underline_color: undo_ref!(self.underline_color, e.underline_color),
            strike: undo_copy!(self.strike, marks.strike()),
            script: undo_copy!(self.script, marks.script()),
            font: undo_ref!(self.font, e.font),
            size: undo_copy!(self.size, e.size),
            color: undo_ref!(self.color, e.color),
            highlight: undo_ref!(self.highlight, e.highlight),
            link: undo_ref!(self.link, e.link),
        }
    }

    /// Each mark given a value, checked as marks are.
    pub(crate) fn given(&self) -> Marks {
        let mut marks = Marks::default();
        if let Change::Set(v) = self.bold {
            marks.set_bold(Some(v));
        }
        if let Change::Set(v) = self.italic {
            marks.set_italic(Some(v));
        }
        if let Change::Set(v) = self.underline {
            marks.set_underline(Some(v));
        }
        if let Change::Set(v) = self.caps {
            marks.set_caps(Some(v));
        }
        if let Change::Set(v) = self.small_caps {
            marks.set_small_caps(Some(v));
        }
        if let Change::Set(v) = self.underline_style {
            marks.set_underline_style(Some(v));
        }
        if let Change::Set(v) = self.strike {
            marks.set_strike(Some(v));
        }
        if let Change::Set(v) = self.script {
            marks.set_script(Some(v));
        }
        macro_rules! set_extra {
            ($field:ident) => {
                if let Change::Set(v) = &self.$field {
                    marks.extras_mut().$field = Some(v.clone());
                }
            };
        }
        set_extra!(character_style);
        set_extra!(formatted);
        set_extra!(inserted);
        set_extra!(deleted);
        set_extra!(underline_color);
        set_extra!(font);
        set_extra!(size);
        set_extra!(color);
        set_extra!(highlight);
        set_extra!(link);
        marks
    }

    /// These, with the values `marks` gives in their place.
    pub(crate) fn with_values(mut self, marks: Marks) -> Self {
        if let (Change::Set(value), Some(new)) = (&mut self.bold, marks.bold()) {
            *value = new;
        }
        if let (Change::Set(value), Some(new)) = (&mut self.italic, marks.italic()) {
            *value = new;
        }
        if let (Change::Set(value), Some(new)) = (&mut self.underline, marks.underline()) {
            *value = new;
        }
        if let (Change::Set(value), Some(new)) = (&mut self.caps, marks.caps()) {
            *value = new;
        }
        if let (Change::Set(value), Some(new)) = (&mut self.small_caps, marks.small_caps()) {
            *value = new;
        }
        if let (Change::Set(value), Some(new)) =
            (&mut self.underline_style, marks.underline_style())
        {
            *value = new;
        }
        if let (Change::Set(value), Some(new)) = (&mut self.strike, marks.strike()) {
            *value = new;
        }
        if let (Change::Set(value), Some(new)) = (&mut self.script, marks.script()) {
            *value = new;
        }
        if let Some(e) = marks.extras {
            macro_rules! take_extra {
                ($field:ident) => {
                    if let (Change::Set(value), Some(new)) = (&mut self.$field, e.$field) {
                        *value = new;
                    }
                };
            }
            take_extra!(character_style);
            take_extra!(formatted);
            take_extra!(inserted);
            take_extra!(deleted);
            take_extra!(underline_color);
            take_extra!(font);
            take_extra!(size);
            take_extra!(color);
            take_extra!(highlight);
            take_extra!(link);
        }
        self
    }
}

// ---------------------------------------------------------------------------
// Compact Paragraph (80 bytes inline on 64-bit) & ParagraphChanges
// ---------------------------------------------------------------------------

/// A paragraph, its boxed optional properties (`ParaProps`), and changes to them.
macro_rules! paragraph {
    ($($(#[doc = $doc:literal])* $field:ident: $wire:literal => $ty:ty),* $(,)?) => {
        /// Heap-allocated optional formatting/layout/list/revision properties of a [`Paragraph`].
        /// Allocated only when at least one property (or derived `label`) is `Some`.
        #[derive(Debug, Clone, PartialEq, Default)]
        pub struct ParaProps {
            /// What a list paragraph shows before its text: its bullet, or its number in its
            /// format. Worked out as the document is read, never kept: one given is ignored.
            pub label: Option<String>,
            $($(#[doc = $doc])*
            pub $field: Option<$ty>,)*
        }

        static EMPTY_PARA_PROPS: ParaProps = ParaProps {
            label: None,
            $($field: None,)*
        };

        impl ParaProps {
            #[must_use]
            pub fn is_empty(&self) -> bool {
                self.label.is_none() $(&& self.$field.is_none())*
            }
        }

        /// A paragraph of a document: its ID, its style, its text in runs, and what it sets
        /// apart from its style (what is left out is its style's).
        #[derive(Debug, Clone)]
        pub struct Paragraph {
            /// The caller's, unique in its document.
            pub id: String,
            /// A style's name (`doc_styles`).
            pub style: String,
            /// Its text in pieces by their marks: none in an empty paragraph.
            pub runs: Vec<Run>,
            /// Optional formatting/list/layout/revision overrides (and derived `label`).
            pub props: Option<Box<ParaProps>>,
        }

        impl PartialEq for Paragraph {
            #[inline]
            fn eq(&self, other: &Self) -> bool {
                self.id == other.id
                    && self.style == other.style
                    && self.runs == other.runs
                    && match (&self.props, &other.props) {
                        (None, None) => true,
                        (Some(a), Some(b)) => a == b,
                        (Some(a), None) => a.is_empty(),
                        (None, Some(b)) => b.is_empty(),
                    }
            }
        }

        impl Serialize for Paragraph {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                let Some(props) = self.props.as_deref() else {
                    let mut map = serializer.serialize_map(Some(3))?;
                    map.serialize_entry("id", &self.id)?;
                    map.serialize_entry("style", &self.style)?;
                    map.serialize_entry("runs", &self.runs)?;
                    return map.end();
                };
                let mut map = serializer.serialize_map(None)?;
                map.serialize_entry("id", &self.id)?;
                map.serialize_entry("style", &self.style)?;
                map.serialize_entry("runs", &self.runs)?;
                if let Some(label) = &props.label {
                    map.serialize_entry("label", label)?;
                }
                $(if let Some(v) = &props.$field {
                    map.serialize_entry($wire, v)?;
                })*
                map.end()
            }
        }

        impl Paragraph {
            /// Deserializes a `Paragraph`'s fields directly from a `MapAccess` in a single pass.
            /// Used both by `Deserialize for Paragraph` and directly by `DocBlock` after reading
            /// `"kind": "paragraph"` so no intermediate `RawValue` or string copy occurs.
            pub(crate) fn deserialize_from_map<'de, A: serde::de::MapAccess<'de>>(
                mut map: A,
            ) -> Result<Self, A::Error> {
                const FIELDS: &[&str] = &["id", "style", "runs", "label", $($wire),*];
                let mut id: Option<String> = None;
                let mut style: Option<String> = None;
                let mut runs: Option<Vec<Run>> = None;
                let mut props: Option<Box<ParaProps>> = None;
                while let Some(key) = map.next_key::<Cow<'de, str>>()? {
                    match key.as_ref() {
                        "id" => {
                            if id.is_some() {
                                return Err(serde::de::Error::duplicate_field("id"));
                            }
                            id = Some(map.next_value()?);
                        }
                        "style" => {
                            if style.is_some() {
                                return Err(serde::de::Error::duplicate_field("style"));
                            }
                            style = Some(map.next_value()?);
                        }
                        "runs" => {
                            if runs.is_some() {
                                return Err(serde::de::Error::duplicate_field("runs"));
                            }
                            runs = Some(map.next_value()?);
                        }
                        "label" => {
                            if let Some(v) = map.next_value::<Option<String>>()? {
                                props.get_or_insert_with(|| Box::new(ParaProps::default())).label = Some(v);
                            }
                        }
                        $($wire => {
                            if let Some(v) = map.next_value::<Option<$ty>>()? {
                                props.get_or_insert_with(|| Box::new(ParaProps::default())).$field = Some(v);
                            }
                        })*
                        other => return Err(serde::de::Error::unknown_field(other, FIELDS)),
                    }
                }
                let id = id.ok_or_else(|| serde::de::Error::missing_field("id"))?;
                let style = style.ok_or_else(|| serde::de::Error::missing_field("style"))?;
                Ok(Self {
                    id,
                    style,
                    runs: runs.unwrap_or_default(),
                    props,
                })
            }
        }

        impl<'de> Deserialize<'de> for Paragraph {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                struct V;
                impl<'de> serde::de::Visitor<'de> for V {
                    type Value = Paragraph;
                    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                        f.write_str("a paragraph object")
                    }
                    fn visit_map<A: serde::de::MapAccess<'de>>(
                        self,
                        map: A,
                    ) -> Result<Self::Value, A::Error> {
                        Paragraph::deserialize_from_map(map)
                    }
                }
                deserializer.deserialize_map(V)
            }
        }

        /// What a paragraph sets apart from its style: each a value, or `null` to take it out
        /// (back to the style's). One left out stays as it is.
        #[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
        #[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct ParagraphChanges {
            $($(#[doc = $doc])*
            #[serde(default, skip_serializing_if = "Change::is_keep")]
            #[cfg_attr(feature = "tsify", tsify(optional))]
            pub $field: Change<$ty>,)*
        }

        impl ParagraphChanges {
            pub(crate) fn is_empty(&self) -> bool {
                $(self.$field.is_keep())&&*
            }

            pub(crate) fn apply(&self, paragraph: &mut Paragraph) {
                if self.is_empty() {
                    return;
                }
                let props = paragraph.props_mut();
                $(self.$field.apply_to(&mut props.$field);)*
                paragraph.compact_props();
            }

            /// What puts back what `paragraph` sets where these change it.
            pub(crate) fn undoing(&self, paragraph: &Paragraph) -> Self {
                let props = paragraph.props();
                Self {
                    $($field: if self.$field.is_keep() {
                        Change::Keep
                    } else {
                        props.$field.clone().map_or(Change::Clear, Change::Set)
                    },)*
                }
            }

            /// What makes `from` set what `to` sets: only the settings in which they differ.
            pub(crate) fn between(from: &Paragraph, to: &Paragraph) -> Self {
                if from.props.is_none() && to.props.is_none() {
                    return Self::default();
                }
                let a = from.props();
                let b = to.props();
                Self {
                    $($field: if a.$field == b.$field {
                        Change::Keep
                    } else {
                        b.$field.clone().map_or(Change::Clear, Change::Set)
                    },)*
                }
            }

            /// A paragraph setting what these set: to check the values with.
            pub(crate) fn given(&self) -> Paragraph {
                let mut paragraph = Paragraph::new(String::new(), String::new());
                self.apply(&mut paragraph);
                paragraph
            }
        }

        impl Paragraph {
            /// An empty paragraph of a style, setting nothing apart from it.
            pub(crate) fn new(id: String, style: String) -> Self {
                Self {
                    id,
                    style,
                    runs: Vec::new(),
                    props: None,
                }
            }

            /// Read-only access to the paragraph's optional properties (never allocates).
            #[inline]
            #[must_use]
            pub fn props(&self) -> &ParaProps {
                self.props.as_deref().unwrap_or(&EMPTY_PARA_PROPS)
            }

            /// Mutable access to the paragraph's optional properties (allocates on first use).
            #[inline]
            pub fn props_mut(&mut self) -> &mut ParaProps {
                self.props.get_or_insert_with(|| Box::new(ParaProps::default()))
            }

            /// Drops the boxed `ParaProps` if every field is `None`.
            #[inline]
            pub fn compact_props(&mut self) {
                if self.props.as_deref().is_some_and(ParaProps::is_empty) {
                    self.props = None;
                }
            }

            /// It, setting what `other` sets apart from its style (without `label`).
            pub(crate) fn setting_as(mut self, other: &Self) -> Self {
                if let Some(other_props) = other.props.as_deref() {
                    let mut cloned = other_props.clone();
                    cloned.label = None;
                    if !cloned.is_empty() {
                        self.props = Some(Box::new(cloned));
                    } else {
                        self.props = None;
                    }
                } else {
                    self.props = None;
                }
                self
            }

            /// Whether `self` and `other` agree on everything except `runs`, `label`, and
            /// `numbering` (the derived list fields).
            #[cfg_attr(not(feature = "views"), allow(dead_code))]
            pub(crate) fn same_non_runs(&self, other: &Self) -> bool {
                if self.id != other.id || self.style != other.style {
                    return false;
                }
                if self.props.is_none() && other.props.is_none() {
                    return true;
                }
                let a = self.props();
                let b = other.props();
                true $(&& (stringify!($field) == "numbering" || a.$field == b.$field))*
            }
        }

        // Exact TypeScript interface and JSON Schema declarations for `Marks` and `Paragraph`,
        // matching the flat JSON wire format without exposing the internal boxed storage.
        #[cfg(any(feature = "tsify", feature = "schema"))]
        #[allow(dead_code)]
        mod ts_wire {
            use super::*;

            /// The marks of a piece of text: each left out is its paragraph's style's, and
            /// `null` is the same as left out. Keys it does not know are ignored.
            #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
            #[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
            #[serde(rename_all = "camelCase")]
            pub struct Marks {
                #[serde(default)]
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub object: Option<crate::DocObject>,
                #[serde(default)]
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub legacy_literal: bool,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub character_style: Option<String>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub formatted: Option<Vec<crate::FormatRevision>>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub inserted: Option<Suggestion>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub deleted: Option<Suggestion>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub bold: Option<bool>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub italic: Option<bool>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub underline: Option<bool>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub caps: Option<bool>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub small_caps: Option<bool>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub underline_style: Option<UnderlineStyle>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub underline_color: Option<String>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub strike: Option<bool>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub script: Option<TextScript>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub font: Option<String>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub size: Option<f64>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub color: Option<String>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub highlight: Option<String>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub link: Option<String>,
            }

            /// A paragraph of a document: its ID, its style, its text in runs, and what it sets
            /// apart from its style (what is left out is its style's).
            #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
            #[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
            #[cfg_attr(feature = "schema", schemars(deny_unknown_fields))]
            #[serde(rename_all = "camelCase")]
            pub struct Paragraph {
                pub id: String,
                pub style: String,
                #[serde(default)]
                pub runs: Vec<Run>,
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub label: Option<String>,
                $($(#[doc = $doc])*
                #[cfg_attr(feature = "tsify", tsify(optional))]
                pub $field: Option<$ty>,)*
            }

            #[cfg(feature = "tsify")]
            pub(super) fn _keep() {}
        }

        #[cfg(feature = "schema")]
        impl schemars::JsonSchema for Marks {
            fn schema_name() -> Cow<'static, str> {
                ts_wire::Marks::schema_name()
            }

            // The wire type's own, so the two are one definition.
            fn schema_id() -> Cow<'static, str> {
                ts_wire::Marks::schema_id()
            }

            fn json_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
                ts_wire::Marks::json_schema(generator)
            }
        }

        #[cfg(feature = "schema")]
        impl schemars::JsonSchema for Paragraph {
            fn schema_name() -> Cow<'static, str> {
                ts_wire::Paragraph::schema_name()
            }

            // The wire type's own, so the two are one definition.
            fn schema_id() -> Cow<'static, str> {
                ts_wire::Paragraph::schema_id()
            }

            fn json_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
                ts_wire::Paragraph::json_schema(generator)
            }
        }

        // Keep `mod ts_wire`'s CGU linked into `usual-wasm` so `wasm-bindgen` always emits
        // `export interface Marks` and `export interface Paragraph` in `usual_wasm_docs.d.ts`.
        #[cfg(feature = "tsify")]
        #[used]
        static _KEEP_TS_WIRE: fn() = ts_wire::_keep;
    };
}

paragraph! {
    formatted: "formatted" => Vec<crate::FormatRevision>,
    /// Properties of the section ending with this paragraph mark.
    section_end: "sectionEnd" => Box<DocPage>,
    inserted: "inserted" => Box<Suggestion>,
    joined: "joined" => Box<Suggestion>,
    /// Direct character formatting of the paragraph mark.
    mark: "mark" => Box<Marks>,
    align: "align" => ParagraphAlign,
    /// Points.
    indent_left: "indentLeft" => f64,
    /// Points.
    indent_right: "indentRight" => f64,
    /// Points: below 0, its first line hangs.
    indent_first: "indentFirst" => f64,
    /// Points.
    space_before: "spaceBefore" => f64,
    /// Points.
    space_after: "spaceAfter" => f64,
    /// A multiple of a line: 1, 1.15, 2.
    line_spacing: "lineSpacing" => f64,
    suppress_style_list: "suppressStyleList" => bool,
    list: "list" => ParagraphList,
    numbering: "numbering" => Arc<ListNumbering>,
    tab_stops: "tabStops" => Vec<TabStop>,
    bidi: "bidi" => bool,
    keep_next: "keepNext" => bool,
    keep_lines: "keepLines" => bool,
    widow_control: "widowControl" => bool,
    contextual_spacing: "contextualSpacing" => bool,
    line_rule: "lineRule" => LineRule,
    shading: "shading" => String,
    borders: "borders" => Box<ParagraphBorders>,
    page_break_before: "pageBreakBefore" => bool,
    /// A run-level page break ending this paragraph, before its paragraph mark.
    page_break_after: "pageBreakAfter" => bool,
    column_break_before: "columnBreakBefore" => bool,
    suppress_line_numbers: "suppressLineNumbers" => bool,
    section_break_after: "sectionBreakAfter" => bool,
    /// Part of the distinct first-page header or footer that contains a cover drawing.
    first_page_only: "firstPageOnly" => bool,
}

/// The properties explicitly set by one named Word style. References use stable style keys.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct NamedStyle {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub based_on: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub next: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub linked: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub character: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub recommended: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub letter_spacing: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub outline_level: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub extra: Option<String>,
    /// For richer Word properties, the editable projection and original property XML.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub word_properties: std::collections::BTreeMap<String, [String; 2]>,
    /// Positions at which this style cancels an inherited tab stop.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cleared_tabs: Vec<f64>,
    #[serde(default)]
    pub run: MarkChanges,
    #[serde(default)]
    pub paragraph: ParagraphChanges,
}

/// One of the styles every document has, as Word's built-in ones: how a paragraph of it and its
/// text look, unless they set otherwise.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct DocStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub display_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub character: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub recommended: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub settings: Option<ParagraphChanges>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub run: Option<Marks>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    pub name: String,
    pub font: String,
    /// Points.
    pub size: f64,
    /// As `#RRGGBB`.
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bold: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub italic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub align: Option<ParagraphAlign>,
    /// Points.
    pub space_before: f64,
    /// Points.
    pub space_after: f64,
    /// A multiple of a line.
    pub line_spacing: f64,
    /// Points.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub indent_left: Option<f64>,
    /// Points.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub indent_right: Option<f64>,
    /// Points, between letters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub letter_spacing: Option<f64>,
    /// The style of the paragraph Enter makes at the end of one of this style, when it is not
    /// this one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub next: Option<String>,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum SectionStart {
    NextPage,
    Continuous,
    EvenPage,
    OddPage,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PageNumberFormat {
    Decimal,
    LowerRoman,
    UpperRoman,
    LowerLetter,
    UpperLetter,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum MarginVariant {
    Default,
    First,
    Even,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct MarginStory {
    pub id: String,
    pub part: super::DocPart,
    pub variant: MarginVariant,
    pub paragraphs: Vec<Paragraph>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct SectionOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<SectionStart>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub number_format: Option<PageNumberFormat>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub number_start: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub different_first: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub different_even: Option<bool>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stories: Vec<MarginStory>,
}

#[cfg(test)]
mod size_tests {
    use super::*;
    use crate::{DocBlock, DocCell, DocObject, DocTable, ListNumbering, Op};
    use std::mem::size_of;

    #[test]
    fn struct_size_ceilings() {
        eprintln!("AFTER size_of:");
        eprintln!("  Run:              {}", size_of::<Run>());
        eprintln!("  Marks:            {}", size_of::<Marks>());
        eprintln!("  Paragraph:        {}", size_of::<Paragraph>());
        eprintln!("  DocBlock:         {}", size_of::<DocBlock>());
        eprintln!("  Op:               {}", size_of::<Op>());
        eprintln!("  DocTable:         {}", size_of::<DocTable>());
        eprintln!("  DocCell:          {}", size_of::<DocCell>());
        eprintln!("  DocObject:        {}", size_of::<DocObject>());
        eprintln!("  ListNumbering:    {}", size_of::<ListNumbering>());
        eprintln!("  MarkChanges:      {}", size_of::<MarkChanges>());
        eprintln!("  ParagraphChanges: {}", size_of::<ParagraphChanges>());

        #[cfg(target_pointer_width = "64")]
        {
            assert!(size_of::<Run>() <= 64, "Run grew to {}", size_of::<Run>());
            assert!(
                size_of::<Paragraph>() <= 112,
                "Paragraph grew to {}",
                size_of::<Paragraph>()
            );
            assert!(
                size_of::<DocBlock>() <= 112,
                "DocBlock grew to {}",
                size_of::<DocBlock>()
            );
            assert!(size_of::<Op>() <= 96, "Op grew to {}", size_of::<Op>());
        }
    }
}
