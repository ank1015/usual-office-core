//! Interactive HTML/JS components anchored to a cell range on a sheet.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::objects::moves::moved_or_gone;
use crate::structure::Move;
use crate::{CellRef, Error, ImageFormat, MAX_INPUT_LEN, Range, Workbook};

use super::{arm_id, unknown};

/// Maximum size of a component's HTML document, in UTF-8 bytes (512 KiB).
pub const MAX_COMPONENT_HTML_BYTES: usize = 512 * 1024;
/// Maximum characters in a component's accessible title.
pub const MAX_COMPONENT_TITLE_LEN: usize = 200;
/// Maximum number of declared libraries on one component.
pub const MAX_COMPONENT_LIBS: usize = 16;
/// Maximum image size for a component fallback snapshot (4 MiB, same as pictures).
const MAX_FALLBACK_IMAGE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", from = "ComponentRead")]
pub struct Component {
    pub id: String,
    /// Accessible name for the component frame, task pane, and print fallback.
    pub title: String,
    pub placement: ComponentPlacement,
    /// Self-contained HTML/CSS/JS fragment run inside a sandboxed iframe. It reads cells by
    /// their address (decision 0026).
    pub html: String,
    /// Optional declared runtime library identifiers (resolved by the host).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub libs: Vec<String>,
    /// Optional fallback text and/or snapshot image for print, export, and hibernation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub fallback: Option<ComponentFallback>,
}

// A component as it is read: as it is written, or as a file or change made before decision
// 0026 has it, with its bindings, which are dropped.
#[derive(Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ComponentRead {
    id: String,
    /// Accessible name for the component frame, task pane, and print fallback.
    title: String,
    placement: ComponentPlacement,
    /// Self-contained HTML/CSS/JS fragment run inside a sandboxed iframe. It reads cells by
    /// their address (decision 0026).
    html: String,
    /// The named ranges a component kept before decision 0026: read, and dropped.
    #[serde(default, rename = "bindings")]
    #[cfg_attr(feature = "schema", schemars(skip))]
    _bindings: serde::de::IgnoredAny,
    /// Optional declared runtime library identifiers (resolved by the host).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    libs: Vec<String>,
    /// Optional fallback text and/or snapshot image for print, export, and hibernation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fallback: Option<ComponentFallback>,
}

impl From<ComponentRead> for Component {
    fn from(read: ComponentRead) -> Self {
        Self {
            id: read.id,
            title: read.title,
            placement: read.placement,
            html: read.html,
            libs: read.libs,
            fallback: read.fallback,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ComponentPlacement {
    /// Bound to a rectangular range of cells; moves and resizes with rows and columns.
    InRange { range: Range },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComponentFallback {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub alt_text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub image: Option<ComponentImage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComponentImage {
    pub format: ImageFormat,
    /// Image bytes encoded as standard base64 on the wire.
    #[serde(with = "super::drawing::base64")]
    #[cfg_attr(feature = "tsify", tsify(type = "string"))]
    #[cfg_attr(feature = "schema", schemars(with = "String"))]
    pub bytes: Vec<u8>,
}

impl ComponentPlacement {
    pub(crate) fn range(self) -> Range {
        match self {
            Self::InRange { range } => range,
        }
    }

    fn check(self, bounds: Range) -> Result<(), Error> {
        let range = self.range();
        range.check()?;
        if !range_in_bounds(range, bounds) {
            return Err(Error::Bounds(
                "a component's placement range must fit within the sheet",
            ));
        }
        Ok(())
    }
}

impl ComponentFallback {
    fn check(&self) -> Result<(), Error> {
        let len = self.alt_text.chars().count();
        if len > MAX_INPUT_LEN {
            return Err(Error::InputTooLong { len });
        }
        if let Some(image) = &self.image
            && (image.bytes.len() > MAX_FALLBACK_IMAGE_BYTES || !image.format.accepts(&image.bytes))
        {
            return Err(Error::InvalidComponent(
                "a component fallback image must match its format and fit in 4 MiB",
            ));
        }
        Ok(())
    }
}

fn range_in_bounds(range: Range, bounds: Range) -> bool {
    bounds.has(CellRef {
        row: range.start_row,
        col: range.start_col,
    }) && bounds.has(CellRef {
        row: range.end_row,
        col: range.end_col,
    })
}

fn is_valid_lib_name(lib: &str) -> bool {
    !lib.is_empty()
        && lib.chars().count() <= 128
        && lib.chars().all(|c| !c.is_whitespace() && !c.is_control())
}

impl Component {
    fn check(&self, bounds: Range) -> Result<(), Error> {
        if self.title.trim().is_empty() || self.title.chars().count() > MAX_COMPONENT_TITLE_LEN {
            return Err(Error::InvalidComponent(
                "a component's title must be 1 to 200 characters",
            ));
        }
        self.placement.check(bounds)?;
        if self.html.len() > MAX_COMPONENT_HTML_BYTES {
            return Err(Error::InvalidComponent(
                "a component's HTML must fit in 512 KiB",
            ));
        }
        if self.libs.len() > MAX_COMPONENT_LIBS {
            return Err(Error::InvalidComponent(
                "a component can declare at most 16 libraries",
            ));
        }
        let mut libs = BTreeSet::new();
        for lib in &self.libs {
            if !is_valid_lib_name(lib) {
                return Err(Error::InvalidComponent(
                    "a component library identifier must be 1 to 128 non-whitespace characters",
                ));
            }
            if !libs.insert(lib.as_str()) {
                return Err(Error::InvalidComponent(
                    "a component cannot declare the same library twice",
                ));
            }
        }
        if let Some(fallback) = &self.fallback {
            fallback.check()?;
        }
        Ok(())
    }

    pub(super) fn moved(mut self, change: Move) -> Option<Self> {
        match &mut self.placement {
            ComponentPlacement::InRange { range } => {
                *range = moved_or_gone(change, *range)?;
            }
        }
        Some(self)
    }

    pub(super) fn clip(&mut self, bounds: Range) -> bool {
        match &mut self.placement {
            ComponentPlacement::InRange { range } => {
                let Some(clipped) = range.intersection(bounds) else {
                    return false;
                };
                *range = clipped;
                true
            }
        }
    }
}

impl Workbook {
    pub(super) fn set_component(&mut self, sheet: &str, component: Component) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        arm_id(
            &component.id,
            "component",
            self.sheets.iter().enumerate().any(|(i, s)| {
                i != index
                    && s.objects
                        .insert
                        .components
                        .iter()
                        .any(|found| found.id == component.id)
            }),
        )?;
        component.check(self.sheets[index].bounds())?;
        let components = &mut self.sheets[index].objects.insert.components;
        if let Some(existing) = components.iter_mut().find(|item| item.id == component.id) {
            *existing = component;
        } else {
            components.push(component);
        }
        Ok(())
    }

    pub(super) fn move_component(
        &mut self,
        sheet: &str,
        id: &str,
        placement: ComponentPlacement,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let bounds = self.sheets[index].bounds();
        placement.check(bounds)?;
        let component = self.sheets[index]
            .objects
            .insert
            .components
            .iter_mut()
            .find(|item| item.id == id)
            .ok_or_else(|| unknown("component", id))?;
        component.placement = placement;
        Ok(())
    }

    pub(super) fn set_component_fallback(
        &mut self,
        sheet: &str,
        id: &str,
        fallback: Option<ComponentFallback>,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        if let Some(fb) = &fallback {
            fb.check()?;
        }
        let component = self.sheets[index]
            .objects
            .insert
            .components
            .iter_mut()
            .find(|item| item.id == id)
            .ok_or_else(|| unknown("component", id))?;
        component.fallback = fallback;
        Ok(())
    }

    pub(super) fn remove_component(&mut self, sheet: &str, id: &str) -> Result<(), Error> {
        let items = &mut self.sheet_mut(sheet)?.objects.insert.components;
        let index = items
            .iter()
            .position(|item| item.id == id)
            .ok_or_else(|| unknown("component", id))?;
        items.remove(index);
        Ok(())
    }

    /// The sheet's HTML/JS components, in stacking order.
    ///
    /// # Errors
    ///
    /// If no sheet has this ID.
    pub fn components(&self, sheet: &str) -> Result<Vec<Component>, Error> {
        Ok(self.sheet(sheet)?.objects.insert.components.clone())
    }
}
