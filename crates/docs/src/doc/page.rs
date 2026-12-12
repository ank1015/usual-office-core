//! Inline objects and page setup for documents.
use super::{DocMargins, DocPage, DocPictureSize};
use crate::{Change, Error, ImageFormat};
use serde::{Deserialize, Serialize};

/// Text columns in reading order. Widths share the space left after the gutters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocColumns {
    pub count: u8,
    pub spacing: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub widths: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gaps: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<bool>,
}

impl DocColumns {
    pub(super) fn total_spacing(&self) -> f64 {
        self.gaps.as_ref().map_or_else(
            || self.spacing * f64::from(self.count.saturating_sub(1)),
            |gaps| gaps.iter().sum(),
        )
    }

    pub(super) fn fits(&self, width: f64) -> bool {
        (1..=45).contains(&self.count)
            && self.spacing.is_finite()
            && self.spacing >= 0.0
            && self.gaps.as_ref().is_none_or(|gs| {
                self.widths.is_some()
                    && gs.len() == usize::from(self.count - 1)
                    && gs.iter().all(|g| g.is_finite() && *g >= 0.0)
            })
            && self.total_spacing() < width
            && self.widths.as_ref().is_none_or(|ws| {
                ws.len() == usize::from(self.count)
                    && ws.iter().all(|w| w.is_finite() && *w > 0.0)
                    && ws.iter().sum::<f64>().is_finite()
            })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedPart {
    pub id: String,
    pub relation: String,
    pub name: String,
    pub content_type: String,
    /// The asset ID of its bytes (CHANGE-ASSET-001).
    pub asset: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum DocObject {
    Link(Box<crate::LinkState>),
    Attachment {
        name: String,
        markup: String,
        #[serde(default)]
        parts: Vec<EmbeddedPart>,
    },
    Equation {
        omml: String,
        #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
        #[cfg_attr(feature = "tsify", tsify(type = "Record<string, string>", optional))]
        namespaces: std::collections::BTreeMap<String, String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        linear: Option<String>,
    },
    Sequence {
        label: CaptionLabel,
        value: String,
    },
    Reference {
        anchor: String,
        display: ReferenceDisplay,
        value: String,
    },
    Picture {
        format: ImageFormat,
        /// The asset ID of its bytes (CHANGE-ASSET-001).
        asset: String,
        width: f64,
        height: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alt: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        anchor: Option<Box<super::DrawingAnchor>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        border: Option<Box<super::PictureBorder>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        decorative: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        appearance: Option<Box<super::drawing::PictureAppearance>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        original: Option<Box<super::drawing::OriginalPicture>>,
    },
    Shape(super::DrawingShape),
    Page,
    Pages,
    SectionPages,
    Tab,
    Note {
        note: String,
    },
}

const DOC_OBJECT_VARIANTS: &[&str] = &[
    "link",
    "attachment",
    "equation",
    "sequence",
    "reference",
    "picture",
    "shape",
    "page",
    "pages",
    "sectionPages",
    "tab",
    "note",
];

impl DocObject {
    #[allow(clippy::too_many_lines)]
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .tag("kind")
            .ok_or_else(|| usual_base::de::missing_field("kind"))?;
        match kind.as_str() {
            "link" => {
                let stripped = obj.without_key("kind")?;
                serde_json::from_str(&stripped).map(|l| Self::Link(Box::new(l)))
            }
            "attachment" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                {
                    req "name" => name: String,
                    req "markup" => markup: String,
                    def "parts" => parts: Vec<EmbeddedPart>
                },
                Self::Attachment { name, markup, parts }
            ),
            "equation" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                {
                    req "omml" => omml: String,
                    def "namespaces" => namespaces: std::collections::BTreeMap<String, String>,
                    opt "linear" => linear: String
                },
                Self::Equation { omml, namespaces, linear }
            ),
            "sequence" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { req "label" => label: CaptionLabel, req "value" => value: String },
                Self::Sequence { label, value }
            ),
            "reference" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                {
                    req "anchor" => anchor: String,
                    req "display" => display: ReferenceDisplay,
                    req "value" => value: String
                },
                Self::Reference { anchor, display, value }
            ),
            "picture" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                {
                    req "format" => format: ImageFormat,
                    req "asset" => asset: String,
                    req "width" => width: f64,
                    req "height" => height: f64,
                    opt "alt" => alt: String,
                    opt "anchor" => anchor: Box<super::DrawingAnchor>,
                    opt "border" => border: Box<super::PictureBorder>,
                    opt "decorative" => decorative: bool,
                    opt "appearance" => appearance: Box<super::drawing::PictureAppearance>,
                    opt "original" => original: Box<super::drawing::OriginalPicture>
                },
                Self::Picture {
                    format,
                    asset,
                    width,
                    height,
                    alt,
                    anchor,
                    border,
                    decorative,
                    appearance,
                    original,
                }
            ),
            "shape" => {
                let stripped = obj.without_key("kind")?;
                serde_json::from_str(&stripped).map(Self::Shape)
            }
            "page" => usual_base::de_map!(obj, Self, deny("kind"), {}, Self::Page),
            "pages" => usual_base::de_map!(obj, Self, deny("kind"), {}, Self::Pages),
            "sectionPages" => usual_base::de_map!(obj, Self, deny("kind"), {}, Self::SectionPages),
            "tab" => usual_base::de_map!(obj, Self, deny("kind"), {}, Self::Tab),
            "note" => usual_base::de_map!(
                obj,
                Self,
                deny("kind"),
                { req "note" => note: String },
                Self::Note { note }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                DOC_OBJECT_VARIANTS,
            )),
        }
    }
}

impl<'de> Deserialize<'de> for DocObject {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

#[derive(Debug, Clone, Copy, Ord, PartialOrd, Eq, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub enum CaptionLabel {
    Figure,
    Table,
    Equation,
}
impl CaptionLabel {
    #[cfg(feature = "files")]
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Figure => "Figure",
            Self::Table => "Table",
            Self::Equation => "Equation",
        }
    }
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ReferenceDisplay {
    Text,
    Page,
    Position,
}

pub(crate) fn check_object(
    text: &str,
    marks: &super::Marks,
    assets: Option<&crate::Assets>,
) -> Result<(), Error> {
    let object = marks.object();
    if marks.legacy_literal() && object.is_none() && text == "\u{fffc}" {
        return Ok(());
    }
    if marks.legacy_literal()
        || (object.is_some() && text != "\u{fffc}")
        || (object.is_none() && text.contains('\u{fffc}'))
    {
        return Err(Error::InvalidDoc(
            "an object occupies exactly one U+FFFC character".into(),
        ));
    }
    let anchor = match object {
        Some(DocObject::Shape(s)) => {
            if !(DocPictureSize {
                width: s.width,
                height: s.height,
            })
            .valid()
                || (s.story.is_some() && s.paragraphs.is_some())
                || s.preset.is_empty()
                || s.fill
                    .as_ref()
                    .is_some_and(|v| !crate::format::valid_color(v))
            {
                return Err(Error::InvalidDoc("invalid drawing shape".into()));
            }
            &s.anchor
        }
        Some(DocObject::Picture {
            anchor,
            border,
            original,
            ..
        }) => {
            if border.as_ref().is_some_and(|b| {
                !b.width.is_finite() || b.width <= 0. || !crate::format::valid_color(&b.color)
            }) || original.as_ref().is_some_and(|p| {
                !picture_bytes(&p.asset, p.format, assets)
                    || !(DocPictureSize {
                        width: p.width,
                        height: p.height,
                    })
                    .valid()
            }) {
                return Err(Error::InvalidDoc("invalid picture appearance".into()));
            }
            anchor
        }
        _ => return check_inline_content(object, assets),
    };
    if anchor
        .as_ref()
        .is_some_and(|a| !a.horizontal.offset.is_finite() || !a.vertical.offset.is_finite())
    {
        return Err(Error::InvalidDoc("invalid drawing position".into()));
    }
    match object {
        Some(DocObject::Picture {
            format,
            asset,
            width,
            height,
            ..
        }) if !picture_bytes(asset, *format, assets)
            || !(DocPictureSize {
                width: *width,
                height: *height,
            })
            .valid() =>
        {
            Err(Error::InvalidDoc(
                "a picture needs matching image bytes and positive dimensions".into(),
            ))
        }
        Some(DocObject::Reference { anchor, .. }) => crate::validate::check_id(anchor),
        Some(DocObject::Note { note }) => crate::validate::check_id(note),
        _ => Ok(()),
    }
}

/// Whether a picture names an asset whose bytes are an image of its format, up to 4 MB. While a
/// batch is applied (`assets` is `Some`), the bytes must have been added first (CHANGE-ASSET-001);
/// when opening a file (`assets` is `None`), any valid asset ID is accepted.
fn picture_bytes(asset: &str, format: ImageFormat, assets: Option<&crate::Assets>) -> bool {
    usual_base::asset::is_id(asset)
        && assets.is_none_or(|a| {
            a.allows(asset, |bytes| {
                bytes.len() <= 4 * 1024 * 1024 && format.accepts(bytes)
            })
        })
}

fn asset_allowed(asset: &str, assets: Option<&crate::Assets>) -> bool {
    usual_base::asset::is_id(asset) && assets.is_none_or(|a| a.allows(asset, |_| true))
}

fn check_inline_content(
    object: Option<&DocObject>,
    assets: Option<&crate::Assets>,
) -> Result<(), Error> {
    match object {
        Some(DocObject::Link(link)) => super::links::validate_link_state(link),
        Some(DocObject::Attachment { markup, parts, .. }) => {
            #[cfg(feature = "files")]
            let bad_xml = crate::ooxml::xml::parse(markup.as_bytes())
                .ok()
                .filter(|r| r.ns == crate::ooxml::xml::WORD)
                .and_then(|r| r.fragment)
                .is_none_or(|f| f.source != *markup);
            #[cfg(not(feature = "files"))]
            let bad_xml = markup.trim().is_empty() || !markup.trim_start().starts_with('<');
            if bad_xml
                || parts.iter().any(|p| {
                    !matches!(
                        p.relation.as_str(),
                        "oleObject" | "package" | "aFChunk" | "image"
                    ) || p.name.is_empty()
                        || !asset_allowed(&p.asset, assets)
                        || matches!(p.name.as_str(), "." | "..")
                        || p.name.contains(['/', '\\'])
                })
            {
                Err(Error::InvalidDoc("invalid embedded document".into()))
            } else {
                Ok(())
            }
        }
        Some(DocObject::Equation {
            omml, namespaces, ..
        }) => {
            if namespaces.keys().any(|p| {
                p == "xmlns"
                    || p == "xml"
                    || !p
                        .chars()
                        .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
            }) {
                return Err(Error::InvalidDoc(
                    "invalid equation namespace prefix".into(),
                ));
            }
            #[cfg(feature = "files")]
            let ok = {
                let expanded = crate::ooxml::xml::standalone(omml, namespaces);
                let root = crate::ooxml::xml::parse(expanded.as_bytes()).ok();
                root.filter(|r| r.ns == crate::ooxml::xml::MATH)
                    .and_then(|r| r.fragment)
                    .is_some_and(|f| f.source == expanded)
            };
            #[cfg(not(feature = "files"))]
            let ok = !omml.trim().is_empty() && omml.trim_start().starts_with('<');
            if ok {
                Ok(())
            } else {
                Err(Error::InvalidDoc("invalid Office Math equation".into()))
            }
        }
        Some(DocObject::Note { note }) => crate::validate::check_id(note),
        _ => Ok(()),
    }
}

pub(super) fn check_link(link: &str) -> Result<(), Error> {
    if let Some(id) = link.strip_prefix('#') {
        return crate::validate::check_id(id);
    }
    if !link.chars().any(char::is_whitespace)
        && !link.chars().any(char::is_control)
        && link
            .split_once(':')
            .is_some_and(|(s, rest)| match s.to_ascii_lowercase().as_str() {
                "http" | "https" => rest.strip_prefix("//").is_some_and(|v| {
                    !v.split(['/', '?', '#'])
                        .next()
                        .unwrap_or_default()
                        .is_empty()
                }),
                "mailto" => !rest.is_empty(),
                _ => false,
            })
    {
        return Ok(());
    }
    Err(Error::InvalidDoc(
        "a link needs a web address, mailto address or paragraph ID starting with #".into(),
    ))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum DocBorderStyle {
    Wave,
    ThinThickThinSmallGap,
    Single,
    Double,
    Dotted,
    Dashed,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocBorder {
    pub style: DocBorderStyle,
    pub width: f64,
    pub color: String,
    pub offset: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offsets: Option<DocMargins>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sides: Option<Vec<DocBorderSide>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_text: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effect: Option<DocBorderEffect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<DocBorderDisplay>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum DocBorderEffect {
    Shadow,
    ThreeD,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum DocBorderDisplay {
    FirstPage,
    NotFirstPage,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum DocBorderSide {
    Top,
    Left,
    Bottom,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum LineNumberRestart {
    Continuous,
    NewPage,
    NewSection,
}

/// Line numbering for the body, with the first displayed number in start.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocLineNumbers {
    pub restart: LineNumberRestart,
    pub start: u32,
    pub count_by: u32,
    /// Points from the text's left edge. None uses automatic distance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distance: Option<f64>,
}

impl DocLineNumbers {
    fn valid(self) -> bool {
        (1..=32767).contains(&self.start)
            && (1..=32767).contains(&self.count_by)
            && self
                .distance
                .is_none_or(|v| v.is_finite() && (0.0..=1584.0).contains(&v))
    }
}

pub(super) fn valid_decoration(p: &DocPage) -> bool {
    if let Some(section) = &p.section
        && (section.stories.len() > 6
            || section.stories.iter().enumerate().any(|(i, s)| {
                section.stories[..i]
                    .iter()
                    .any(|prev| prev.part == s.part && prev.variant == s.variant)
            }))
    {
        return false;
    }
    p.default_tab_stop.is_none_or(|v| v.is_finite() && v > 0.0)
        && [p.header_distance, p.footer_distance]
            .iter()
            .all(|x| x.is_finite() && *x >= 0.0)
        && p.columns
            .as_ref()
            .is_none_or(|c| c.fits(p.width - p.margins.left - p.margins.right))
        && p.color
            .as_ref()
            .is_none_or(|s| crate::format::valid_color(s))
        && p.line_numbers.is_none_or(DocLineNumbers::valid)
        && p.border.as_ref().is_none_or(|b| {
            b.width.is_finite()
                && b.width > 0.0
                && b.offset.is_finite()
                && b.offset >= 0.0
                && b.offsets.is_none_or(|m| {
                    [m.top, m.right, m.bottom, m.left]
                        .into_iter()
                        .all(|v| v.is_finite() && v >= 0.0)
                })
                && crate::format::valid_color(&b.color)
        })
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
// Read only as the flattened settings of `setDocPage` and `restoreDocPage`, which ignore keys
// they do not know, as every operation does.
#[serde(rename_all = "camelCase")]
pub struct DocPageChanges {
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    pub section: Change<Box<super::SectionOptions>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub margins: Option<DocMargins>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub header_distance: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub footer_distance: Option<f64>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Change<String>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub border: Change<DocBorder>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub columns: Change<DocColumns>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub default_tab_stop: Change<f64>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub line_numbers: Change<DocLineNumbers>,
}

impl DocPageChanges {
    pub(super) fn edit(self, page: &mut DocPage, restoring: bool) -> Result<bool, Error> {
        let mut p = page.clone();
        if let Some(value) = self.width {
            p.width = value;
        }
        if let Some(value) = self.height {
            p.height = value;
        }
        if let Some(value) = self.margins {
            p.margins = value;
        }
        if let Some(value) = self.header_distance {
            p.header_distance = value;
        }
        if let Some(value) = self.footer_distance {
            p.footer_distance = value;
        }
        self.default_tab_stop.apply_to(&mut p.default_tab_stop);
        self.section.apply_to(&mut p.section);
        self.line_numbers.apply_to(&mut p.line_numbers);
        self.columns.apply_to(&mut p.columns);
        self.color.apply_to(&mut p.color);
        self.border.apply_to(&mut p.border);
        if p.columns
            .as_ref()
            .is_some_and(|columns| !columns.fits(p.width - p.margins.left - p.margins.right))
        {
            return Err(Error::InvalidDoc("columns need a count from 1 to 45, positive widths and nonnegative gaps that leave room between the margins".into()));
        }
        if !super::is_page(&p)
            || (!restoring
                && (self.width.is_some() || self.height.is_some() || self.margins.is_some())
                && (!(72.0..=1584.0).contains(&p.width)
                    || !(72.0..=1584.0).contains(&p.height)
                    || p.width - p.margins.left - p.margins.right < 72.0
                    || p.height - p.margins.top - p.margins.bottom < 72.0))
        {
            return Err(Error::InvalidDoc("invalid page setup: sizes are 72 to 1584 points with at least 72 points inside the margins; check the border, colour and distances".into()));
        }
        let changed = p != *page;
        *page = p;
        Ok(changed)
    }
    pub(super) fn undoing(&self, p: &DocPage) -> Self {
        Self {
            section: if self.section.is_keep() {
                Change::Keep
            } else {
                p.section.clone().map_or(Change::Clear, Change::Set)
            },
            width: self.width.map(|_| p.width),
            height: self.height.map(|_| p.height),
            margins: self.margins.map(|_| p.margins),
            header_distance: self.header_distance.map(|_| p.header_distance),
            footer_distance: self.footer_distance.map(|_| p.footer_distance),
            color: if self.color.is_keep() {
                Change::Keep
            } else {
                p.color.clone().map_or(Change::Clear, Change::Set)
            },
            default_tab_stop: if self.default_tab_stop.is_keep() {
                Change::Keep
            } else {
                p.default_tab_stop.map_or(Change::Clear, Change::Set)
            },
            columns: if self.columns.is_keep() {
                Change::Keep
            } else {
                p.columns.clone().map_or(Change::Clear, Change::Set)
            },
            line_numbers: if self.line_numbers.is_keep() {
                Change::Keep
            } else {
                p.line_numbers.map_or(Change::Clear, Change::Set)
            },
            border: if self.border.is_keep() {
                Change::Keep
            } else {
                p.border.clone().map_or(Change::Clear, Change::Set)
            },
        }
    }
}
