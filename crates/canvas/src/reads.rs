//! Reads that use stored fields only (CANVAS-MODEL-020, CANVAS-AGENT-008), and the
//! design-system context (CANVAS-AGENT-026).

use serde::{Deserialize, Serialize};

use crate::context::Author;
use crate::doc;
use crate::error::{Error, Result};
use crate::model::{Approval, ApprovalStatus, FontFace, FontStyle, Frame, State, VersionReason};
use crate::util::{num, same_name};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "lowercase")]
pub enum Tone {
    Light,
    Dark,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct PageEntry {
    pub id: String,
    pub name: String,
    pub background: Option<String>,
    pub flow_start: Option<String>,
    pub frame_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub tone: Option<Tone>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct StreamEntry {
    pub owner: Author,
    pub started_at: u64,
    pub last_at: u64,
    pub bytes: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct FrameEntry {
    pub id: String,
    pub page: String,
    pub name: String,
    #[serde(serialize_with = "num")]
    pub x: f64,
    #[serde(serialize_with = "num")]
    pub y: f64,
    #[serde(serialize_with = "num")]
    pub width: f64,
    #[serde(serialize_with = "num")]
    pub height: f64,
    #[serde(serialize_with = "num")]
    pub rotation: f64,
    pub order: usize,
    pub hidden: bool,
    pub locked: bool,
    pub standalone: bool,
    pub approval: Option<Approval>,
    pub created_by: Author,
    pub created_at: u64,
    pub updated_by: Author,
    pub updated_at: u64,
    pub revision: u64,
    pub source_bytes: usize,
    pub element_count: usize,
    pub version_count: usize,
    pub stream: Option<StreamEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Summary {
    pub revision: u64,
    pub pages: Vec<PageEntry>,
    pub frames: Vec<FrameEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "snake_case")]
pub enum ApprovalFilter {
    Draft,
    ReadyForDev,
    NeedsReview,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct SummaryQuery {
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub page: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub approval: Option<ApprovalFilter>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct AssetEntry {
    pub id: String,
    pub name: String,
    pub mime: String,
    pub size: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub font: Option<FontFace>,
    /// Its bytes are still loading (CANVAS-MODEL-002): `size` is 0 until they come.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub loading: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct FontFaceEntry {
    pub asset: String,
    pub weight: String,
    pub style: FontStyle,
    pub mime: String,
    #[serde(rename = "variationSettings", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub variation_settings: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct FontFamily {
    pub family: String,
    pub faces: Vec<FontFaceEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct FamilyUse {
    pub family: String,
    pub frames: Vec<String>,
    pub canvas_font: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct VersionEntry {
    pub id: String,
    pub saved_at: u64,
    pub saved_by: Author,
    pub reason: VersionReason,
    pub label: Option<String>,
    #[serde(serialize_with = "num")]
    pub width: f64,
    #[serde(serialize_with = "num")]
    pub height: f64,
    pub html_bytes: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct StreamInfo {
    pub frame: String,
    pub owner: Author,
    pub started_at: u64,
    pub last_at: u64,
    pub bytes: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct ReadingOrderOptions {
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hidden: Option<bool>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub standalone: Option<bool>,
}

/// WCAG 2 relative luminance of `#rrggbb`.
fn luminance(colour: &str) -> f64 {
    let channel = |i: usize| {
        let v = f64::from(u8::from_str_radix(&colour[i..i + 2], 16).unwrap_or(0)) / 255.0;
        if v <= 0.039_28 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

pub fn tone(background: Option<&str>) -> Tone {
    match background {
        Some(c) if luminance(c) <= 0.179 => Tone::Dark,
        _ => Tone::Light,
    }
}

impl State {
    fn page_entry(&self, index: usize, with_tone: bool) -> PageEntry {
        let slot = &self.pages[index];
        PageEntry {
            id: slot.page.id.clone(),
            name: slot.page.name.clone(),
            background: slot.page.background.clone(),
            flow_start: slot.page.flow_start.clone(),
            frame_count: slot.stack.len(),
            tone: with_tone.then(|| tone(slot.page.background.as_deref())),
        }
    }

    pub fn frame_entry(&self, frame: &Frame) -> FrameEntry {
        self.frame_entry_at(frame, self.stack_index(&frame.id).unwrap_or(0))
    }

    pub(crate) fn frame_entry_at(&self, frame: &Frame, order: usize) -> FrameEntry {
        FrameEntry {
            id: frame.id.clone(),
            page: frame.page.clone(),
            name: frame.name.clone(),
            x: frame.x,
            y: frame.y,
            width: frame.width,
            height: frame.height,
            rotation: frame.rotation,
            order,
            hidden: frame.hidden,
            locked: frame.locked,
            standalone: frame.standalone,
            approval: frame.approval.clone(),
            created_by: frame.created_by.clone(),
            created_at: frame.created_at,
            updated_by: frame.updated_by.clone(),
            updated_at: frame.updated_at,
            revision: frame.revision,
            source_bytes: frame.source_bytes(),
            element_count: frame.doc.element_count(),
            version_count: frame.versions.len(),
            stream: self.streams.get(&frame.id).map(|s| StreamEntry {
                owner: s.owner.clone(),
                started_at: s.started_at,
                last_at: s.last_at,
                bytes: frame.source_bytes(),
            }),
        }
    }

    pub fn summary(&self, query: &SummaryQuery) -> Result<Summary> {
        if let Some(page) = &query.page
            && self.page(page).is_none()
        {
            return Err(Error::not_found("page", page));
        }
        let mut frames = Vec::new();
        for slot in &self.pages {
            if query.page.as_deref().is_some_and(|p| slot.page.id != p) {
                continue;
            }
            for (order, id) in slot.stack.iter().enumerate() {
                let Some(f) = self.frame(id) else {
                    continue;
                };
                let keep = match query.approval {
                    None => true,
                    Some(ApprovalFilter::Draft) => f.approval.is_none(),
                    Some(ApprovalFilter::ReadyForDev) => f
                        .approval
                        .as_ref()
                        .is_some_and(|a| a.status == ApprovalStatus::ReadyForDev),
                    Some(ApprovalFilter::NeedsReview) => f
                        .approval
                        .as_ref()
                        .is_some_and(|a| a.status == ApprovalStatus::NeedsReview),
                };
                if keep {
                    frames.push(self.frame_entry_at(f, order));
                }
            }
        }
        Ok(Summary {
            revision: self.revision,
            pages: (0..self.pages.len())
                .map(|i| self.page_entry(i, false))
                .collect(),
            frames,
        })
    }

    pub fn pages_read(&self) -> Vec<PageEntry> {
        (0..self.pages.len())
            .map(|i| self.page_entry(i, true))
            .collect()
    }

    pub fn frames_read(&self, page: Option<&str>) -> Result<Vec<FrameEntry>> {
        Ok(self
            .summary(&SummaryQuery {
                page: page.map(str::to_owned),
                approval: None,
            })?
            .frames)
    }

    pub fn frame_read(&self, id: &str) -> Result<FrameEntry> {
        self.frame(id)
            .map(|f| self.frame_entry(f))
            .ok_or_else(|| Error::not_found("frame", id))
    }

    pub fn guides_read(&self, page: Option<&str>) -> Vec<crate::model::Guide> {
        self.guides
            .iter()
            .filter(|g| page.is_none_or(|p| g.page == p))
            .cloned()
            .collect()
    }

    pub fn assets_read(&self) -> Vec<AssetEntry> {
        self.assets
            .iter()
            .map(|a| AssetEntry {
                id: a.id.clone(),
                name: a.name.clone(),
                mime: a.mime.clone(),
                size: a.bytes.len(),
                width: a.width,
                height: a.height,
                font: a.font.clone(),
                loading: a.bytes.is_empty(),
            })
            .collect()
    }

    pub fn fonts_read(&self) -> Vec<FontFamily> {
        let mut families: Vec<FontFamily> = Vec::new();
        for asset in &self.assets {
            let Some(face) = &asset.font else { continue };
            let entry = FontFaceEntry {
                asset: asset.id.clone(),
                weight: face.weight.clone(),
                style: face.style,
                mime: asset.mime.clone(),
                variation_settings: face.variation_settings.clone(),
            };
            match families
                .iter_mut()
                .find(|f| same_name(&f.family, &face.family))
            {
                Some(family) => family.faces.push(entry),
                None => families.push(FontFamily {
                    family: face.family.clone(),
                    faces: vec![entry],
                }),
            }
        }
        let first_weight = |w: &str| {
            w.split(' ')
                .next()
                .and_then(|n| n.parse::<u32>().ok())
                .unwrap_or(0)
        };
        for family in &mut families {
            crate::de::sort_by(&mut family.faces, |a, b| {
                first_weight(&a.weight)
                    .cmp(&first_weight(&b.weight))
                    .then_with(|| a.weight.cmp(&b.weight))
                    .then_with(|| {
                        (a.style == FontStyle::Italic).cmp(&(b.style == FontStyle::Italic))
                    })
            });
        }
        crate::de::sort_by_key(&mut families, |f| f.family.to_lowercase());
        families
    }

    /// CANVAS-MODEL-017's `fontFamilies`: what the frames' CSS names.
    pub fn font_families(&self, frame: Option<&str>) -> Result<Vec<FamilyUse>> {
        if let Some(frame) = frame
            && self.frame(frame).is_none()
        {
            return Err(Error::not_found("frame", frame));
        }
        let has_canvas_fonts = self.assets.iter().any(|a| a.font.is_some());
        let mut out: Vec<FamilyUse> = Vec::new();
        for f in self
            .frames_in_order()
            .filter(|f| frame.is_none_or(|id| f.id == id))
        {
            for css in doc::css_texts(f.doc.source()) {
                let through_variables = if has_canvas_fonts && css.contains("--") {
                    custom_property_items(&css)
                        .into_iter()
                        .filter(|item| {
                            self.assets.iter().any(|a| {
                                a.font
                                    .as_ref()
                                    .is_some_and(|face| same_name(&face.family, item))
                            })
                        })
                        .collect::<Vec<_>>()
                } else {
                    Vec::new()
                };
                for family in css_families(&css, false)
                    .into_iter()
                    .chain(through_variables)
                {
                    match out.iter_mut().find(|u| same_name(&u.family, &family)) {
                        Some(u) => {
                            if !u.frames.contains(&f.id) {
                                u.frames.push(f.id.clone());
                            }
                        }
                        None => out.push(FamilyUse {
                            canvas_font: self.assets.iter().any(|a| {
                                a.font
                                    .as_ref()
                                    .is_some_and(|face| same_name(&face.family, &family))
                            }),
                            family,
                            frames: vec![f.id.clone()],
                        }),
                    }
                }
            }
        }
        Ok(out)
    }

    pub fn versions_read(&self, frame: &str) -> Result<Vec<VersionEntry>> {
        let f = self
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        Ok(f.versions
            .iter()
            .rev()
            .map(|v| VersionEntry {
                id: v.id.clone(),
                saved_at: v.saved_at,
                saved_by: v.saved_by.clone(),
                reason: v.reason,
                label: v.label.clone(),
                width: v.width,
                height: v.height,
                html_bytes: v.html.len(),
            })
            .collect())
    }

    /// A version's source (CANVAS-MODEL-019, source form).
    pub fn version_html(&self, frame: &str, version: &str) -> Result<String> {
        let f = self
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        f.versions
            .iter()
            .find(|v| v.id == version)
            .map(|v| v.html.clone())
            .ok_or_else(|| Error::not_found("version", version))
    }

    pub fn streams_read(&self) -> Vec<StreamInfo> {
        self.streams
            .iter()
            .map(|(frame, s)| StreamInfo {
                frame: frame.clone(),
                owner: s.owner.clone(),
                started_at: s.started_at,
                last_at: s.last_at,
                bytes: self.frame(frame).map_or(0, Frame::source_bytes),
            })
            .collect()
    }

    /// CANVAS-MODEL-021.
    pub fn reading_order(&self, page: &str, options: &ReadingOrderOptions) -> Result<Vec<String>> {
        let slot = self
            .page(page)
            .ok_or_else(|| Error::not_found("page", page))?;
        let mut frames: Vec<(usize, &Frame)> = slot
            .stack
            .iter()
            .enumerate()
            .filter_map(|(i, id)| self.frame(id).map(|f| (i, f)))
            .filter(|(_, f)| options.hidden.unwrap_or(false) || !f.hidden)
            .filter(|(_, f)| options.standalone.unwrap_or(true) || !f.standalone)
            .collect();
        crate::de::sort_by(&mut frames, |a, b| {
            a.1.y
                .total_cmp(&b.1.y)
                .then(a.1.x.total_cmp(&b.1.x))
                .then(a.0.cmp(&b.0))
        });
        let mut rows: Vec<Vec<(usize, &Frame)>> = Vec::new();
        for item in frames {
            match rows.last_mut() {
                Some(row) if item.1.y < row[0].1.y + row[0].1.height / 2.0 => row.push(item),
                _ => rows.push(vec![item]),
            }
        }
        Ok(rows
            .into_iter()
            .flat_map(|mut row| {
                crate::de::sort_by(&mut row, |a, b| a.1.x.total_cmp(&b.1.x).then(a.0.cmp(&b.0)));
                row.into_iter().map(|(_, f)| f.id.clone())
            })
            .collect())
    }
}

const GENERIC: [&str; 18] = [
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "math",
    "emoji",
    "fangsong",
    "inherit",
    "initial",
    "unset",
    "revert",
    "revert-layer",
];

/// The font families a stretch of CSS names: in `font-family`, the `font` shorthand and
/// `--font*` custom properties. With `first_only`, each declaration's first family.
pub fn css_families(css: &str, first_only: bool) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for declaration in css.split([';', '{', '}']) {
        let Some((property, value)) = declaration.split_once(':') else {
            continue;
        };
        let property = property.trim();
        let pb = property.as_bytes();
        let is_font_family = property.eq_ignore_ascii_case("font-family");
        let is_custom_font =
            !first_only && pb.len() >= 6 && pb[..6].eq_ignore_ascii_case(b"--font");
        let is_font = !first_only && property.eq_ignore_ascii_case("font");
        if !is_font_family && !is_custom_font && !is_font {
            continue;
        }
        let value = value.trim();
        let value = value
            .strip_suffix("!important")
            .map_or(value, str::trim_end);
        let list = if is_font_family || is_custom_font {
            value
        } else {
            match font_shorthand_families(value) {
                Some(list) => list,
                None => continue,
            }
        };
        for family in list.split(',') {
            let family = family.trim();
            let unquoted = family
                .strip_prefix('"')
                .and_then(|f| f.strip_suffix('"'))
                .or_else(|| family.strip_prefix('\'').and_then(|f| f.strip_suffix('\'')))
                .unwrap_or(family)
                .trim();
            let ub = unquoted.as_bytes();
            let skip = unquoted.is_empty()
                || (ub.len() >= 4 && ub[..4].eq_ignore_ascii_case(b"var("))
                || (unquoted == family && GENERIC.iter().any(|g| unquoted.eq_ignore_ascii_case(g)))
                || (first_only
                    && (unquoted.eq_ignore_ascii_case("-apple-system")
                        || unquoted.eq_ignore_ascii_case("blinkmacsystemfont")));
            if first_only {
                if !skip {
                    out.push(unquoted.to_owned());
                    break;
                }
                continue;
            }
            if !skip && !out.iter().any(|o| same_name(o, unquoted)) {
                out.push(unquoted.to_owned());
            }
        }
    }
    out
}

/// The items of every other custom property's value (`--sans: Brand, serif` gives `Brand` and
/// `serif`), unquoted: a family named through a variable of any name. Callers keep only the
/// items that are canvas font families, since most custom properties hold no family at all.
pub fn custom_property_items(css: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for declaration in css.split([';', '{', '}']) {
        let Some((property, value)) = declaration.split_once(':') else {
            continue;
        };
        let property = property.trim();
        let pb = property.as_bytes();
        if !property.starts_with("--") || (pb.len() >= 6 && pb[..6].eq_ignore_ascii_case(b"--font"))
        {
            continue;
        }
        for item in value.trim().trim_end_matches("!important").split(',') {
            let item = item.trim();
            let unquoted = item
                .strip_prefix('"')
                .and_then(|f| f.strip_suffix('"'))
                .or_else(|| item.strip_prefix('\'').and_then(|f| f.strip_suffix('\'')))
                .unwrap_or(item)
                .trim();
            if !unquoted.is_empty() && !out.iter().any(|o| same_name(o, unquoted)) {
                out.push(unquoted.to_owned());
            }
        }
    }
    out
}

/// The family list of a `font` shorthand: what follows the size.
fn font_shorthand_families(value: &str) -> Option<&str> {
    let mut rest = value;
    loop {
        let token_end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let token = &rest[..token_end];
        let starts_number = token
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_digit() || c == '.');
        let is_size = starts_number
            && (token.contains("px")
                || token.contains("em")
                || token.contains('%')
                || token.contains("pt")
                || token.contains("rem")
                || token.contains("vw")
                || token.contains("vh")
                || token.contains('/'));
        let keyword_size = [
            "small", "medium", "large", "x-small", "x-large", "xx-small", "xx-large", "smaller",
            "larger",
        ]
        .contains(&token.to_ascii_lowercase().split('/').next().unwrap_or(""));
        if token.is_empty() {
            return None;
        }
        rest = rest[token_end..].trim_start();
        if is_size || keyword_size {
            if let Some(after) = rest.strip_prefix('/') {
                let after = after.trim_start();
                let end = after.find(char::is_whitespace).unwrap_or(after.len());
                rest = after[end..].trim_start();
            }
            return (!rest.is_empty()).then_some(rest);
        }
    }
}

/// `designContext`'s options (CANVAS-AGENT-026).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct DesignContextQuery {
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub token_types: Option<Vec<String>>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub token_names: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub component_query: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct CustomFont {
    pub family: String,
    pub weight: String,
    pub style: FontStyle,
    pub asset: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct DesignFonts {
    pub custom: Vec<CustomFont>,
    pub other: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct ColourCount {
    pub value: String,
    pub frames: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct FamilyCount {
    pub family: String,
    pub frames: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct SharedStyle {
    pub frames: usize,
    pub colours: Vec<ColourCount>,
    pub fonts: Vec<FamilyCount>,
}

/// What an agent reads before it designs (CANVAS-AGENT-026).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct DesignContext {
    pub tokens: Vec<crate::tokens::Token>,
    pub themes: Vec<crate::tokens::Theme>,
    pub components: Vec<crate::design::CatalogEntry>,
    pub libraries: Vec<crate::components::LibraryUpdate>,
    pub fonts: DesignFonts,
    pub shared_style: Option<SharedStyle>,
}

/// A glob on a full name: `*` matches any run, ASCII case-insensitive.
pub fn glob(pattern: &str, text: &str) -> bool {
    let p: Vec<u8> = pattern.bytes().map(|b| b.to_ascii_lowercase()).collect();
    let t: Vec<u8> = text.bytes().map(|b| b.to_ascii_lowercase()).collect();
    let (mut pi, mut ti, mut star, mut mark) = (0, 0, None, 0);
    while ti < t.len() {
        if pi < p.len() && p[pi] != b'*' && p[pi] == t[ti] {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == b'*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|&b| b == b'*')
}

fn contains_ascii_ci(text: &str, query: &str) -> bool {
    text.to_ascii_lowercase()
        .contains(&query.to_ascii_lowercase())
}

/// Hex colours in CSS, normalized to lowercase 6 or 8 digits.
pub fn hex_colours(css: &str) -> Vec<String> {
    let bytes = css.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(rel) = css[i..].find('#') {
        i += rel;
        let start = i + 1;
        let mut digits = 0;
        while start + digits < bytes.len() && bytes[start + digits].is_ascii_hexdigit() {
            digits += 1;
        }
        let next = bytes.get(start + digits);
        let ends = next.is_none_or(|b| !(b.is_ascii_alphanumeric() || *b == b'-' || *b == b'_'));
        if ends && matches!(digits, 3 | 4 | 6 | 8) {
            let cap = if digits <= 4 {
                digits * 2 + 1
            } else {
                digits + 1
            };
            let mut s = String::with_capacity(cap);
            s.push('#');
            for &b in &bytes[start..start + digits] {
                let c = b.to_ascii_lowercase() as char;
                s.push(c);
                if digits <= 4 {
                    s.push(c);
                }
            }
            out.push(s);
        }
        i = start + digits;
    }
    out
}

/// Counts values once per frame, keeps those in 2 frames or more, most frames first (ties by
/// first appearance), at most `keep`.
fn top(per_frame: &[Vec<String>], keep: usize, fold: bool) -> Vec<(String, usize)> {
    let mut counts: Vec<(String, usize)> = Vec::new();
    for values in per_frame {
        let mut seen: Vec<&String> = Vec::new();
        for value in values {
            if seen.iter().any(|s| {
                if fold {
                    same_name(s, value)
                } else {
                    *s == value
                }
            }) {
                continue;
            }
            seen.push(value);
            match counts.iter_mut().find(|(v, _)| {
                if fold {
                    same_name(v, value)
                } else {
                    v == value
                }
            }) {
                Some(entry) => entry.1 += 1,
                None => counts.push((value.clone(), 1)),
            }
        }
    }
    counts.retain(|(_, n)| *n >= 2);
    crate::de::sort_by_key(&mut counts, |c| std::cmp::Reverse(c.1));
    counts.truncate(keep);
    counts
}

impl State {
    pub fn design_context(&self, query: &DesignContextQuery) -> DesignContext {
        let tokens = self
            .tokens
            .tokens
            .iter()
            .filter(|t| {
                query
                    .token_types
                    .as_ref()
                    .is_none_or(|types| types.iter().any(|x| x == t.kind.as_str()))
            })
            .filter(|t| {
                query
                    .token_names
                    .as_deref()
                    .is_none_or(|pattern| glob(pattern, &t.name))
            })
            .cloned()
            .collect();
        let components = self
            .components_read(&crate::design::ComponentsQuery::default())
            .into_iter()
            .filter(|c| {
                query.component_query.as_deref().is_none_or(|q| {
                    contains_ascii_ci(&c.name, q) || contains_ascii_ci(&c.description, q)
                })
            })
            .collect();
        let custom: Vec<CustomFont> = self
            .assets
            .iter()
            .filter_map(|a| {
                a.font.as_ref().map(|f| CustomFont {
                    family: f.family.clone(),
                    weight: f.weight.clone(),
                    style: f.style,
                    asset: a.id.clone(),
                })
            })
            .collect();
        let mut other: Vec<String> = Vec::new();
        let mut style_colours: Vec<Vec<String>> = Vec::new();
        let mut style_fonts: Vec<Vec<String>> = Vec::new();
        let mut style_frames = 0usize;
        for f in self.frames_in_order() {
            let css_list = doc::css_texts(f.doc.source());
            for css in &css_list {
                for family in css_families(css, false) {
                    if !custom.iter().any(|c| same_name(&c.family, &family))
                        && !other.iter().any(|o| same_name(o, &family))
                    {
                        other.push(family);
                    }
                }
            }
            let is_components_page = self
                .page(&f.page)
                .is_some_and(|p| same_name(&p.page.name, "Components"));
            if !is_components_page {
                style_frames += 1;
                style_colours.push(css_list.iter().flat_map(|c| hex_colours(c)).collect());
                style_fonts.push(
                    css_list
                        .iter()
                        .flat_map(|c| css_families(c, true))
                        .collect(),
                );
            }
        }
        let shared_style = (style_frames >= 2).then(|| SharedStyle {
            frames: style_frames,
            colours: top(&style_colours, 8, false)
                .into_iter()
                .map(|(value, frames)| ColourCount { value, frames })
                .collect(),
            fonts: top(&style_fonts, 4, true)
                .into_iter()
                .map(|(family, frames)| FamilyCount { family, frames })
                .collect(),
        });
        DesignContext {
            tokens,
            themes: self.tokens.themes.clone(),
            components,
            libraries: self.library_updates(),
            fonts: DesignFonts { custom, other },
            shared_style,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_agent_026_globs_and_colours() {
        assert!(glob("--color-*", "--COLOR-brand"));
        assert!(!glob("--color-*", "--space-1"));
        assert!(glob("*", ""));
        assert_eq!(
            hex_colours("a{color:#FFF;b:#0177D3}#abcdefgh"),
            vec!["#ffffff", "#0177d3"]
        );
    }

    #[test]
    fn canvas_model_005_tones() {
        assert_eq!(tone(Some("#1e1e1e")), Tone::Dark);
        assert_eq!(tone(Some("#ffffff")), Tone::Light);
        assert_eq!(tone(Some("#000000")), Tone::Dark);
        assert_eq!(tone(None), Tone::Light);
    }

    #[test]
    fn canvas_model_017_families_from_css() {
        assert_eq!(
            css_families("font: 600 14px/1.2 'Brand Sans', sans-serif", false),
            vec!["Brand Sans"]
        );
        assert_eq!(
            css_families("h1{font-family:Inter,var(--x)}", false),
            vec!["Inter"]
        );
        assert_eq!(
            css_families("--font-body: \"Geist\", serif", false),
            vec!["Geist"]
        );
        assert_eq!(
            css_families("font-family: -apple-system, Inter", true),
            vec!["Inter"]
        );
        assert_eq!(
            custom_property_items(":root{--sans: 'Brand Sans', Arial; --ink: #111; --font-x: A}"),
            vec!["Brand Sans", "Arial", "#111"]
        );
    }
}
