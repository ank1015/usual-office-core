//! Inline objects and page setup for documents.
use super::{DocMargins, DocPage, DocPictureSize};
use crate::{CellRef, Change, Error, ImageFormat, Workbook};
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

impl super::Doc {
    pub(crate) fn has_columns(&self) -> bool {
        self.page.columns.is_some()
            || self
                .all_paragraphs()
                .any(|p| p.column_break_before.is_some())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum DocObject {
    Picture {
        format: ImageFormat,
        #[serde(with = "crate::insert::base64")]
        #[cfg_attr(feature = "tsify", tsify(type = "string"))]
        #[cfg_attr(feature = "schema", schemars(with = "String"))]
        bytes: Vec<u8>,
        width: f64,
        height: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alt: Option<String>,
    },
    Page,
    Pages,
    Cell {
        #[serde(rename = "ref")]
        reference: String,
    },
    Note {
        note: String,
    },
}

pub(super) fn check_object(text: &str, marks: &super::Marks) -> Result<(), Error> {
    let object = marks.object.as_ref();
    if marks.legacy_literal && object.is_none() && text == "\u{fffc}" {
        return Ok(());
    }
    if marks.legacy_literal
        || (object.is_some() && text != "\u{fffc}")
        || (object.is_none() && text.contains('\u{fffc}'))
    {
        return Err(Error::InvalidDoc(
            "an object occupies exactly one U+FFFC character".into(),
        ));
    }
    match object {
        Some(DocObject::Picture {
            format,
            bytes,
            width,
            height,
            ..
        }) if bytes.len() > 4 * 1024 * 1024
            || !format.accepts(bytes)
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
        Some(DocObject::Cell { reference }) => address(reference).map(|_| ()),
        Some(DocObject::Note { note }) => crate::objects::check_id(note),
        _ => Ok(()),
    }
}

pub(super) fn qualified(reference: &str) -> Result<(String, &str), Error> {
    let (sheet, cell) = reference
        .rsplit_once('!')
        .filter(|(s, _)| !s.is_empty())
        .ok_or_else(|| Error::InvalidAddress(reference.into()))?;
    let sheet = sheet
        .strip_prefix('\'')
        .and_then(|s| s.strip_suffix('\''))
        .map_or_else(|| sheet.to_owned(), |s| s.replace("''", "'"));
    Ok((sheet, cell))
}

fn address(reference: &str) -> Result<(String, CellRef), Error> {
    let (sheet, cell) = qualified(reference)?;
    Ok((sheet, CellRef::from_a1(&cell.replace('$', ""))?))
}

impl Workbook {
    /// Resolves a document's cell object using the cell's current display format.
    ///
    /// # Errors
    /// When the document, referenced sheet or cell address is invalid.
    pub fn doc_text(&self, sheet: &str, reference: &str) -> Result<String, Error> {
        self.doc_of(sheet)?;
        let (name, at) = address(reference)?;
        Ok(self
            .cell(&self.find_sheet(&name)?, at.row, at.col)?
            .map(|c| c.display)
            .unwrap_or_default())
    }
}

pub(super) fn check_link(link: &str) -> Result<(), Error> {
    if let Some(id) = link.strip_prefix('#') {
        return crate::objects::check_id(id);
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
}

pub(super) fn valid_decoration(p: &DocPage) -> bool {
    [p.header_distance, p.footer_distance]
        .iter()
        .all(|x| x.is_finite() && *x >= 0.0)
        && p.columns
            .as_ref()
            .is_none_or(|c| c.fits(p.width - p.margins.left - p.margins.right))
        && p.color
            .as_ref()
            .is_none_or(|s| crate::format::valid_color(s))
        && p.border.as_ref().is_none_or(|b| {
            b.width.is_finite()
                && b.width > 0.0
                && b.offset.is_finite()
                && b.offset >= 0.0
                && crate::format::valid_color(&b.color)
        })
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocPageChanges {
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
            columns: if self.columns.is_keep() {
                Change::Keep
            } else {
                p.columns.clone().map_or(Change::Clear, Change::Set)
            },
            border: if self.border.is_keep() {
                Change::Keep
            } else {
                p.border.clone().map_or(Change::Clear, Change::Set)
            },
        }
    }
}
