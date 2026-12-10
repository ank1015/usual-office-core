//! What a document is made of, as the app and the file see it: its page, and its paragraphs of
//! runs of text (decision 0029, `spec/docs/engine.md`).

use serde::{Deserialize, Serialize};

use super::{LineRule, ListNumbering, ParagraphBorders, TabStop};
use crate::format::Change;

/// A document's content: its page, and its paragraphs in order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
    pub blocks: Vec<super::DocBlock>,
    #[serde(default)]
    pub header: Vec<Paragraph>,
    #[serde(default)]
    pub footer: Vec<Paragraph>,
    #[serde(default)]
    pub notes: Vec<super::DocNote>,
}

/// A document's page: its size and margins, in points.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
#[cfg_attr(feature = "tsify", serde(rename_all = "camelCase"))]
pub struct Run {
    /// UTF-16 editing offsets count a tab or a manual line break as one.
    pub text: String,
    #[cfg_attr(feature = "tsify", serde(flatten))]
    pub marks: Marks,
}

/// Sub- or superscript.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum TextScript {
    Sub,
    Super,
}

/// How a paragraph's lines are placed between its indents.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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

/// The marks of a run, and the changes to them.
macro_rules! marks {
    ($($(#[doc = $doc:literal])* $field:ident: $ty:ty),* $(,)?) => {
        /// The marks of a piece of text: each left out is its paragraph's style's.
        #[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
        #[serde(rename_all = "camelCase")]
        pub struct Marks {
            #[serde(default, skip_serializing_if = "Option::is_none")]
            pub object: Option<super::DocObject>,
            /// A literal U+FFFC from a version 20 paragraph, before the character denoted an object.
            #[serde(default, skip_serializing_if="std::ops::Not::not")]
            pub(crate) legacy_literal:bool,
            $($(#[doc = $doc])*
            #[serde(default, skip_serializing_if = "Option::is_none")]
            #[cfg_attr(feature = "tsify", tsify(optional))]
            pub $field: Option<$ty>,)*
        }

        // Direct serde representation for `Run` without `#[serde(flatten)]`, avoiding
        // serde's `Content` buffering and `FlatMapSerializer` on every text run.
        impl Serialize for Run {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                #[derive(Serialize)]
                #[serde(rename_all = "camelCase")]
                struct RunRef<'a> {
                    text: &'a str,
                    #[serde(skip_serializing_if = "Option::is_none")]
                    object: Option<&'a super::DocObject>,
                    #[serde(skip_serializing_if = "std::ops::Not::not")]
                    legacy_literal: bool,
                    $(#[serde(skip_serializing_if = "Option::is_none")]
                    $field: Option<&'a $ty>,)*
                }
                RunRef {
                    text: &self.text,
                    object: self.marks.object.as_ref(),
                    legacy_literal: self.marks.legacy_literal,
                    $($field: self.marks.$field.as_ref(),)*
                }
                .serialize(serializer)
            }
        }

        impl<'de> Deserialize<'de> for Run {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct RunWire {
                    text: String,
                    #[serde(default)]
                    object: Option<super::DocObject>,
                    #[serde(default)]
                    legacy_literal: bool,
                    $(#[serde(default)]
                    $field: Option<$ty>,)*
                }
                let wire = RunWire::deserialize(deserializer)?;
                Ok(Self {
                    text: wire.text,
                    marks: Marks {
                        object: wire.object,
                        legacy_literal: wire.legacy_literal,
                        $($field: wire.$field,)*
                    },
                })
            }
        }

        /// Marks set on text: each a value, or `null` to take it out (back to the style's).
        /// One left out stays as it is.
        #[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
            $($(#[doc = $doc])*
            #[serde(default, skip_serializing_if = "Change::is_keep")]
            #[cfg_attr(feature = "tsify", tsify(optional))]
            pub $field: Change<$ty>,)*
        }

        impl MarkChanges {

            #[cfg(feature = "files")]
            pub(crate) fn from_marks(marks: Marks) -> Self {
                Self { $($field: marks.$field.map_or(Change::Keep,Change::Set),)* ..Self::default() }
            }

            pub(crate) fn changes_picture(&self) -> bool {
                self.picture_size.is_some() || !self.picture_alt.is_keep()
            }


            pub(crate) fn apply(&self, marks: &mut Marks) {
                if let Some(drawing)=&self.drawing { marks.object = Some(*drawing.clone()); }
                $(self.$field.apply_to(&mut marks.$field);)*
                if let Some(super::DocObject::Picture { width, height, alt, .. }) = &mut marks.object {
                    if let Some(size) = self.picture_size {
                        *width = size.width;
                        *height = size.height;
                    }
                    self.picture_alt.apply_to(alt);
                }
            }

            /// What puts back `marks` where these change them.
            pub(crate) fn undoing(&self, marks: &Marks) -> Self {
                let (picture_size, picture_alt) =
                    if let Some(super::DocObject::Picture { width, height, alt, .. }) = &marks.object {
                        (
                            self.picture_size.map(|_| DocPictureSize { width: *width, height: *height }),
                            if self.picture_alt.is_keep() { Change::Keep }
                            else { alt.clone().map_or(Change::Clear, Change::Set) },
                        )
                    } else {
                        (None, Change::Keep)
                    };
                Self {
                    drawing:self.drawing.as_ref().and_then(|_|marks.object.clone().map(Box::new)),
                    picture_size,
                    picture_alt,
                    $($field: if self.$field.is_keep() {
                        Change::Keep
                    } else {
                        marks.$field.clone().map_or(Change::Clear, Change::Set)
                    },)*
                }
            }

            /// Each mark given a value, checked as marks are.
            pub(crate) fn given(&self) -> Marks {
                Marks {
                    object: None, legacy_literal:false,
                    $($field: match &self.$field {
                        Change::Set(value) => Some(value.clone()),
                        _ => None,
                    },)*
                }
            }

            /// These, with the values `marks` gives in their place.
            pub(crate) fn with_values(mut self, marks: Marks) -> Self {
                $(if let (Change::Set(value), Some(new)) = (&mut self.$field, marks.$field) {
                    *value = new;
                })*
                self
            }
        }
    };
}

/// A Show Markup category for decisions limited to the changes shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum RevisionCategory {
    Content,
    Formatting,
}

/// A tracked change, identified and dated by its authoring envelope.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct Suggestion {
    pub id: String,
    pub author: String,
    pub time: f64,
}

/// A position between UTF-16 code units in a document paragraph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct DocPlace {
    pub paragraph: String,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub at: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum NoteFormat {
    Decimal,
    LowerLetter,
    LowerRoman,
    Symbol,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum NoteRestart {
    Continuous,
    EachSect,
    EachPage,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum NotePlacement {
    PageBottom,
    BeneathText,
    DocEnd,
    SectEnd,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
pub struct DocRange {
    pub from: DocPlace,
    pub to: DocPlace,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub deleted: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum UnderlineStyle {
    Double,
    Words,
}

marks! {
    character_style: String,
    formatted: Vec<super::FormatRevision>,
    inserted: Box<Suggestion>,
    deleted: Box<Suggestion>,
    bold: bool,
    italic: bool,
    underline: bool,
    caps: bool,
    small_caps: bool,
    underline_style: UnderlineStyle,
    underline_color: String,
    strike: bool,
    script: TextScript,
    font: String,
    /// In points.
    size: f64,
    /// As `#RRGGBB`.
    color: String,
    /// As `#RRGGBB`.
    highlight: String,
    link: String,
}

/// A paragraph, and the changes to what it sets apart from its style.
macro_rules! paragraph {
    ($($(#[doc = $doc:literal])* $field:ident: $ty:ty),* $(,)?) => {
        /// A paragraph of a document: its ID, its style, its text in runs, and what it sets
        /// apart from its style (what is left out is its style's).
        #[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct Paragraph {
            /// The caller's, unique in its document.
            pub id: String,
            /// A style's name (`doc_styles`).
            pub style: String,
            /// Its text in pieces by their marks: none in an empty paragraph.
            #[serde(default)]
            pub runs: Vec<Run>,
            /// What a list paragraph shows before its text: its bullet, or its number in its
            /// format. Worked out as the document is read, never kept: one given is ignored.
            #[serde(default, skip_serializing_if = "Option::is_none")]
            #[cfg_attr(feature = "tsify", tsify(optional))]
            pub label: Option<String>,
            $($(#[doc = $doc])*
            #[serde(default, skip_serializing_if = "Option::is_none")]
            #[cfg_attr(feature = "tsify", tsify(optional))]
            pub $field: Option<$ty>,)*
        }

        /// What a paragraph sets apart from its style: each a value, or `null` to take it out
        /// (back to the style's). One left out stays as it is.
        #[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
                $(self.$field.apply_to(&mut paragraph.$field);)*
            }

            /// What puts back what `paragraph` sets where these change it.
            pub(crate) fn undoing(&self, paragraph: &Paragraph) -> Self {
                Self {
                    $($field: if self.$field.is_keep() {
                        Change::Keep
                    } else {
                        paragraph.$field.clone().map_or(Change::Clear, Change::Set)
                    },)*
                }
            }


            /// What makes `from` set what `to` sets: only the settings in which they differ.
            pub(crate) fn between(from: &Paragraph, to: &Paragraph) -> Self {
                Self {
                    $($field: if from.$field == to.$field {
                        Change::Keep
                    } else {
                        to.$field.clone().map_or(Change::Clear, Change::Set)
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
                    label: None,
                    $($field: None,)*
                }
            }

            /// It, setting what `other` sets apart from its style.
            pub(crate) fn setting_as(mut self, other: &Self) -> Self {
                $(self.$field.clone_from(&other.$field);)*
                self
            }

            /// Whether `self` and `other` agree on everything except `runs`, `label`, and
            /// `numbering` (the derived list fields).
            pub(crate) fn same_non_runs(&self, other: &Self) -> bool {
                self.id == other.id
                    && self.style == other.style
                    $(&& (stringify!($field) == "numbering" || self.$field == other.$field))*
            }
        }
    };
}

paragraph! {
    formatted: Vec<super::FormatRevision>,
    /// Properties of the section ending with this paragraph mark.
    section_end: Box<DocPage>,
    inserted: Box<Suggestion>,
    joined: Box<Suggestion>,
    /// Direct character formatting of the paragraph mark.
    mark: Box<Marks>,
    align: ParagraphAlign,
    /// Points.
    indent_left: f64,
    /// Points.
    indent_right: f64,
    /// Points: below 0, its first line hangs.
    indent_first: f64,
    /// Points.
    space_before: f64,
    /// Points.
    space_after: f64,
    /// A multiple of a line: 1, 1.15, 2.
    line_spacing: f64,
    suppress_style_list: bool,
    list: ParagraphList,
    numbering: Box<ListNumbering>,
    tab_stops: Vec<TabStop>,
    bidi: bool,
    keep_next: bool,
    keep_lines: bool,
    widow_control: bool,
    contextual_spacing: bool,
    line_rule: LineRule,
    shading: String,
    borders: Box<ParagraphBorders>,
    page_break_before: bool,
    /// A run-level page break ending this paragraph, before its paragraph mark.
    page_break_after: bool,
    column_break_before: bool,
    suppress_line_numbers: bool,
    section_break_after: bool,
    /// Part of the distinct first-page header or footer that contains a cover drawing.
    first_page_only: bool,
}

/// The properties explicitly set by one named Word style. References use stable style keys.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
#[serde(rename_all = "camelCase")]
pub enum SectionStart {
    NextPage,
    Continuous,
    EvenPage,
    OddPage,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
#[serde(rename_all = "camelCase")]
pub enum MarginVariant {
    Default,
    First,
    Even,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct MarginStory {
    pub id: String,
    pub part: super::DocPart,
    pub variant: MarginVariant,
    pub paragraphs: Vec<Paragraph>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
