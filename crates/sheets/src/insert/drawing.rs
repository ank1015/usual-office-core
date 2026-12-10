use serde::{Deserialize, Serialize};

use crate::format::normalize_color;
use crate::structure::{Move, Shift};
use crate::{CellRef, ChartAnchor, Error, MAX_COLS, MAX_INPUT_LEN, MAX_ROWS, Range, Workbook};

use super::{arm_id, sized, unknown};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Drawing {
    pub id: String,
    pub placement: DrawingPlacement,
    pub content: DrawingContent,
    #[serde(default, skip_serializing_if = "DrawingDetails::is_default")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub details: DrawingDetails,
    /// Clockwise, in degrees: from 0 up to 360. Only a floating drawing turns.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub rotation: f64,
    /// Mirrored left to right (a line drawn from right to left).
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub flip_horizontal: bool,
    /// Mirrored top to bottom (a line drawn upwards).
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub flip_vertical: bool,
    /// Resizing keeps its width to height ratio, as Excel's pictures do.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub lock_aspect: bool,
    /// Its place in the sheet's one stack of charts and drawings (see
    /// [`Workbook::object_order`]): higher is in front. Set by the workbook, not by `setDrawing`.
    #[serde(default, skip_serializing_if = "crate::insert::is_ground")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub z: u32,
}

/// Editor properties shared by shapes, text boxes, and pictures.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DrawingDetails {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub border: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub shadow: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub group: Option<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub alt_title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub alt_description: String,
    /// Percentage trimmed at each edge, in top, right, bottom, left order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub crop: Option<[f64; 4]>,
}

impl DrawingDetails {
    fn is_default(&self) -> bool {
        self == &Self::default()
    }
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_zero(value: &f64) -> bool {
    *value == 0.0
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum DrawingPlacement {
    InCell {
        cell: CellRef,
    },
    OverCells {
        anchor: ChartAnchor,
        width: u32,
        height: u32,
    },
}

impl DrawingPlacement {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "inCell" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "cell" => cell: CellRef },
                Self::InCell { cell }
            ),
            "overCells" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "anchor" => anchor: ChartAnchor, req "width" => width: u32, req "height" => height: u32 },
                Self::OverCells { anchor, width, height }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["inCell", "overCells"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for DrawingPlacement {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum DrawingContent {
    /// Points in the unit square of the floating drawing, in pen travel order.
    Ink {
        tool: InkTool,
        color: String,
        width: f64,
        points: Vec<[f64; 2]>,
    },
    Picture {
        format: ImageFormat,
        /// The asset ID of the image file: its SHA-256, as 64 lowercase hex digits. The workbook
        /// keeps the bytes beside its content (CHANGE-ASSET-001).
        asset: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        alt_text: String,
    },
    Shape {
        shape: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        text: String,
        #[serde(default, skip_serializing_if = "DrawingStyle::is_default")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        style: DrawingStyle,
    },
    TextBox {
        text: String,
        #[serde(default, skip_serializing_if = "DrawingStyle::is_default")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        style: DrawingStyle,
    },
}

impl DrawingContent {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "ink" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "tool" => tool: InkTool,
                    req "color" => color: String,
                    req "width" => width: f64,
                    req "points" => points: Vec<[f64; 2]>
                },
                Self::Ink { tool, color, width, points }
            ),
            "picture" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "format" => format: ImageFormat,
                    req "asset" => asset: String,
                    def "altText" => alt_text: String
                },
                Self::Picture { format, asset, alt_text }
            ),
            "shape" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "shape" => shape: String,
                    def "text" => text: String,
                    def "style" => style: DrawingStyle
                },
                Self::Shape { shape, text, style }
            ),
            "textBox" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "text" => text: String,
                    def "style" => style: DrawingStyle
                },
                Self::TextBox { text, style }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["ink", "picture", "shape", "textBox"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for DrawingContent {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

pub use usual_base::ImageFormat;

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(clippy::struct_excessive_bools)] // Independent font-style switches.
pub struct DrawingStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub stroke: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub text_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub font_size: Option<f64>,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bold: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub italic: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub underline: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub strikethrough: bool,
}

impl DrawingStyle {
    fn is_default(&self) -> bool {
        self == &Self::default()
    }

    fn normalize(&mut self) -> Result<(), Error> {
        for color in [&mut self.fill, &mut self.stroke, &mut self.text_color]
            .into_iter()
            .flatten()
        {
            normalize_color(color)?;
        }
        if self.font_size.is_some_and(|n| !(1.0..=400.0).contains(&n))
            || self
                .font
                .as_ref()
                .is_some_and(|font| font.is_empty() || font.chars().count() > 100)
        {
            return Err(Error::InvalidFormat(
                "the drawing's font or size is invalid",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct ShapePreset {
    pub group: String,
    pub name: String,
}

const SHAPES: &[(&str, &[&str])] = &[
    (
        "Lines",
        &[
            "Line",
            "Arrow",
            "Double Arrow",
            "Elbow Connector",
            "Elbow Arrow Connector",
            "Elbow Double-Arrow Connector",
            "Curved Connector",
            "Curved Arrow Connector",
            "Curved Double-Arrow Connector",
        ],
    ),
    (
        "Rectangles",
        &[
            "Rectangle",
            "Rounded Rectangle",
            "Snip Single Corner Rectangle",
            "Snip Same Side Corner Rectangle",
            "Snip Diagonal Corner Rectangle",
            "Snip and Round Single Corner Rectangle",
            "Round Single Corner Rectangle",
            "Round Same Side Corner Rectangle",
            "Round Diagonal Corner Rectangle",
        ],
    ),
    (
        "Basic Shapes",
        &[
            "Text Box",
            "Oval",
            "Isosceles Triangle",
            "Right Triangle",
            "Parallelogram",
            "Trapezoid",
            "Diamond",
            "Pentagon",
            "Hexagon",
            "Heptagon",
            "Octagon",
            "Decagon",
            "Dodecagon",
            "Pie",
            "Chord",
            "Teardrop",
            "Frame",
            "Half Frame",
            "L-Shape",
            "Diagonal Stripe",
            "Cross",
            "Plaque",
            "Can",
            "Cube",
            "Bevel",
            "Donut",
            "\"No\" Symbol",
            "Block Arc",
            "Folded Corner",
            "Smiley Face",
            "Heart",
            "Lightning Bolt",
            "Sun",
            "Moon",
            "Cloud",
            "Arc",
            "Double Bracket",
            "Double Brace",
            "Left Bracket",
            "Right Bracket",
            "Left Brace",
            "Right Brace",
        ],
    ),
    (
        "Block Arrows",
        &[
            "Right Arrow",
            "Left Arrow",
            "Up Arrow",
            "Down Arrow",
            "Left-Right Arrow",
            "Up-Down Arrow",
            "Quad Arrow",
            "Left-Right-Up Arrow",
            "Bent Arrow",
            "U-Turn Arrow",
            "Left-Up Arrow",
            "Bent-Up Arrow",
            "Curved Right Arrow",
            "Curved Left Arrow",
            "Curved Up Arrow",
            "Curved Down Arrow",
            "Striped Right Arrow",
            "Notched Right Arrow",
            "Chevron",
            "Right Arrow Callout",
            "Down Arrow Callout",
            "Left Arrow Callout",
            "Up Arrow Callout",
            "Left-Right Arrow Callout",
            "Quad Arrow Callout",
            "Circular Arrow",
        ],
    ),
    (
        "Equation Shapes",
        &[
            "Plus",
            "Minus",
            "Multiply",
            "Division",
            "Equal",
            "Not Equal",
        ],
    ),
    (
        "Flowchart",
        &[
            "Flowchart: Process",
            "Flowchart: Alternate Process",
            "Flowchart: Decision",
            "Flowchart: Data",
            "Flowchart: Predefined Process",
            "Flowchart: Internal Storage",
            "Flowchart: Document",
            "Flowchart: Multidocument",
            "Flowchart: Terminator",
            "Flowchart: Preparation",
            "Flowchart: Manual Input",
            "Flowchart: Manual Operation",
            "Flowchart: Connector",
            "Flowchart: Off-page Connector",
            "Flowchart: Card",
            "Flowchart: Punched Tape",
            "Flowchart: Summing Junction",
            "Flowchart: Or",
            "Flowchart: Collate",
            "Flowchart: Sort",
            "Flowchart: Extract",
            "Flowchart: Merge",
            "Flowchart: Stored Data",
            "Flowchart: Delay",
            "Flowchart: Sequential Access Storage",
            "Flowchart: Magnetic Disk",
            "Flowchart: Direct Access Storage",
            "Flowchart: Display",
        ],
    ),
    (
        "Stars and Banners",
        &[
            "Explosion 1",
            "Explosion 2",
            "4 Point Star",
            "Star",
            "6 Point Star",
            "7 Point Star",
            "8 Point Star",
            "10 Point Star",
            "12 Point Star",
            "16 Point Star",
            "24 Point Star",
            "32 Point Star",
            "Up Ribbon",
            "Down Ribbon",
            "Curved Up Ribbon",
            "Curved Down Ribbon",
            "Vertical Scroll",
            "Horizontal Scroll",
            "Wave",
            "Double Wave",
        ],
    ),
    (
        "Callouts",
        &[
            "Rectangular Callout",
            "Rounded Rectangular Callout",
            "Oval Callout",
            "Cloud Callout",
            "Line Callout 1 (No Border)",
            "Line Callout 2 (No Border)",
            "Line Callout 3 (No Border)",
            "Line Callout 1 (Accent Bar)",
            "Line Callout 2 (Accent Bar)",
            "Line Callout 3 (Accent Bar)",
            "Line Callout 1",
            "Line Callout 2",
            "Line Callout 3",
            "Line Callout 1 (Border and Accent Bar)",
            "Line Callout 2 (Border and Accent Bar)",
            "Line Callout 3 (Border and Accent Bar)",
        ],
    ),
];

/// Shape presets grouped in gallery order.
pub fn shape_catalog() -> Vec<ShapePreset> {
    SHAPES
        .iter()
        .flat_map(|(group, shapes)| {
            shapes.iter().map(move |name| ShapePreset {
                group: (*group).into(),
                name: (*name).into(),
            })
        })
        .collect()
}

fn short(text: &str) -> Result<(), Error> {
    let len = text.chars().count();
    if len > MAX_INPUT_LEN {
        Err(Error::InputTooLong { len })
    } else {
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum InkTool {
    Pen,
    Highlighter,
}

fn check_ink(color: &mut str, width: f64, points: &[[f64; 2]]) -> Result<(), Error> {
    normalize_color(color)?;
    if !(0.25..=64.0).contains(&width) {
        return Err(Error::InvalidFormat(
            "an ink stroke needs a thickness between 0.25 and 64 pixels",
        ));
    }
    if points.is_empty()
        || points.len() > 65_536
        || points.iter().flatten().any(|v| !(0.0..=1.0).contains(v))
    {
        return Err(Error::InvalidFormat(
            "an ink stroke needs 1 to 65536 points inside its bounds",
        ));
    }
    Ok(())
}

impl Drawing {
    fn normalize(&mut self, bounds: Range) -> Result<(), Error> {
        if let Some(border) = &mut self.details.border {
            normalize_color(border)?;
        }
        if let Some(name) = &mut self.details.name {
            *name = name.trim().into();
            if name.is_empty() {
                return Err(Error::InvalidFormat("a drawing name cannot be blank"));
            }
            short(name)?;
        }
        if let Some(group) = &self.details.group {
            short(group)?;
        }
        short(&self.details.alt_title)?;
        short(&self.details.alt_description)?;
        if let Some([top, right, bottom, left]) = self.details.crop
            && (!matches!(self.content, DrawingContent::Picture { .. })
                || [top, right, bottom, left]
                    .iter()
                    .any(|v| !(0.0..100.0).contains(v))
                || top + bottom >= 100.0
                || left + right >= 100.0)
        {
            return Err(Error::InvalidFormat("invalid picture crop"));
        }
        if !self.rotation.is_finite() {
            return Err(Error::InvalidFormat(
                "a drawing's rotation must be a finite number of degrees",
            ));
        }
        // 360, -0 and the like are 0, which is not written.
        self.rotation = self.rotation.rem_euclid(360.0);
        if self.rotation >= 360.0 || self.rotation == 0.0 {
            self.rotation = 0.0;
        }
        match self.placement {
            DrawingPlacement::InCell { cell } => {
                if !bounds.has(cell) {
                    return Err(Error::Bounds("a picture must be in a cell on the sheet"));
                }
                if !matches!(self.content, DrawingContent::Picture { .. }) {
                    return Err(Error::InvalidFormat(
                        "only a picture can be placed in a cell",
                    ));
                }
                if self.rotation != 0.0 || self.flip_horizontal || self.flip_vertical {
                    return Err(Error::InvalidFormat(
                        "a picture in a cell cannot be rotated or flipped",
                    ));
                }
            }
            DrawingPlacement::OverCells {
                anchor,
                width,
                height,
            } => check_anchor(bounds, anchor, width, height)?,
        }
        match &mut self.content {
            DrawingContent::Ink {
                color,
                width,
                points,
                ..
            } => check_ink(color, *width, points),
            DrawingContent::Picture { alt_text, .. } => short(alt_text),
            DrawingContent::Shape { shape, text, style } => {
                if !SHAPES
                    .iter()
                    .any(|(_, names)| names.contains(&shape.as_str()))
                {
                    return Err(Error::InvalidFormat("unknown drawing shape"));
                }
                short(text)?;
                style.normalize()
            }
            DrawingContent::TextBox { text, style } => {
                short(text)?;
                style.normalize()
            }
        }
    }

    pub(super) fn moved(mut self, change: Move) -> Option<Self> {
        match &mut self.placement {
            DrawingPlacement::InCell { cell } => *cell = change.cell(*cell)?,
            DrawingPlacement::OverCells { anchor, .. } => shift_anchor(anchor, change),
        }
        Some(self)
    }

    pub(super) fn clip(&mut self, bounds: Range) -> bool {
        match &mut self.placement {
            DrawingPlacement::InCell { cell } => bounds.has(*cell),
            DrawingPlacement::OverCells { anchor, .. } => {
                clamp_anchor(anchor, bounds);
                true
            }
        }
    }
}

pub(super) fn check_anchor(
    bounds: Range,
    anchor: ChartAnchor,
    width: u32,
    height: u32,
) -> Result<(), Error> {
    if !bounds.has(CellRef {
        row: anchor.row,
        col: anchor.col,
    }) || !sized(width, height)
        || anchor.dx > 10_000
        || anchor.dy > 10_000
    {
        return Err(Error::Bounds(
            "the floating object's anchor or size is out of bounds",
        ));
    }
    Ok(())
}

pub(crate) fn shift_anchor(anchor: &mut ChartAnchor, change: Move) {
    let at = CellRef {
        row: anchor.row,
        col: anchor.col,
    };
    let moved = change.cell(at).unwrap_or_else(|| {
        let i = match change.shift {
            Shift::Delete { start, .. } => start,
            Shift::Insert { .. } if change.columns => MAX_COLS - 1,
            Shift::Insert { .. } => MAX_ROWS - 1,
        };
        if change.columns {
            CellRef { col: i, ..at }
        } else {
            CellRef { row: i, ..at }
        }
    });
    anchor.row = moved.row;
    anchor.col = moved.col;
}

pub(super) fn clamp_anchor(anchor: &mut ChartAnchor, bounds: Range) {
    anchor.row = anchor.row.min(bounds.end_row);
    anchor.col = anchor.col.min(bounds.end_col);
}

impl Workbook {
    pub(super) fn move_drawing(
        &mut self,
        sheet: &str,
        id: &str,
        placement: DrawingPlacement,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let mut drawing = self.sheets[index]
            .objects
            .insert
            .drawings
            .iter()
            .find(|item| item.id == id)
            .ok_or_else(|| unknown("drawing", id))?
            .clone();
        drawing.placement = placement;
        self.set_drawing(sheet, drawing)
    }

    pub(super) fn set_drawing(&mut self, id: &str, mut drawing: Drawing) -> Result<(), Error> {
        let index = self.sheet_index(id)?;
        arm_id(
            &drawing.id,
            "drawing",
            self.sheets.iter().enumerate().any(|(i, sheet)| {
                i != index
                    && sheet
                        .objects
                        .insert
                        .drawings
                        .iter()
                        .any(|found| found.id == drawing.id)
            }),
        )?;
        drawing.normalize(self.sheets[index].bounds())?;
        if let DrawingContent::Picture { format, asset, .. } = &drawing.content
            && !self.picture_bytes(asset, *format)
        {
            return Err(Error::InvalidFormat(
                "a picture names bytes added first, which match its image format and fit in 4 MiB",
            ));
        }
        let top = self.top_z(index);
        let drawings = &mut self.sheets[index].objects.insert.drawings;
        if let Some(cell) = drawn_cell(&drawing)
            && drawings
                .iter()
                .any(|item| item.id != drawing.id && drawn_cell(item) == Some(cell))
        {
            return Err(Error::InvalidFormat("a cell already has a picture"));
        }
        // Its place in the stack is the workbook's: kept by a change, on top for a new one.
        if let Some(existing) = drawings.iter_mut().find(|item| item.id == drawing.id) {
            drawing.z = existing.z;
            *existing = drawing;
        } else {
            drawing.z = top;
            drawings.push(drawing);
        }
        Ok(())
    }

    /// Keeps the bytes of a picture its drawings may then name, and returns their asset ID
    /// (CHANGE-ASSET-001).
    ///
    /// # Errors
    ///
    /// When the bytes are not an image of that format, or are more than 4 MiB.
    pub fn add_asset(&mut self, bytes: &[u8], format: ImageFormat) -> Result<String, Error> {
        if bytes.len() > 4 * 1024 * 1024 || !format.accepts(bytes) {
            return Err(Error::InvalidFormat(
                "a picture must match its image format and fit in 4 MiB",
            ));
        }
        Ok(self.assets.add(bytes))
    }

    /// The bytes it keeps, by asset ID.
    #[must_use]
    pub fn assets(&self) -> &usual_base::Assets {
        &self.assets
    }

    /// Keeps these bytes too, as another copy was given them.
    pub fn keep_assets(&mut self, assets: &usual_base::Assets) {
        self.assets.extend(assets);
    }

    /// The asset IDs its pictures name, on every sheet.
    #[must_use]
    pub fn asset_ids(&self) -> std::collections::BTreeSet<String> {
        self.sheets
            .iter()
            .flat_map(|sheet| &sheet.objects.insert.drawings)
            .filter_map(|drawing| match &drawing.content {
                DrawingContent::Picture { asset, .. } => Some(asset.clone()),
                _ => None,
            })
            .collect()
    }

    /// Whether a picture may name this asset: one whose bytes were added, of its format and up
    /// to 4 MiB, or one the file it opened named without them.
    fn picture_bytes(&self, asset: &str, format: ImageFormat) -> bool {
        self.assets.allows(asset, |bytes| {
            bytes.len() <= 4 * 1024 * 1024 && format.accepts(bytes)
        })
    }

    pub(super) fn remove_drawing(&mut self, sheet: &str, id: &str) -> Result<(), Error> {
        let items = &mut self.sheet_mut(sheet)?.objects.insert.drawings;
        let index = items
            .iter()
            .position(|item| item.id == id)
            .ok_or_else(|| unknown("drawing", id))?;
        items.remove(index);
        Ok(())
    }

    /// The sheet's drawings ordered bottom to top.
    ///
    /// # Errors
    ///
    /// If no sheet has this ID.
    pub fn drawings(&self, sheet: &str) -> Result<Vec<Drawing>, Error> {
        Ok(self.sheet(sheet)?.objects.insert.drawings.clone())
    }
}

pub(super) fn drawn_cell(drawing: &Drawing) -> Option<CellRef> {
    match drawing.placement {
        DrawingPlacement::InCell { cell } => Some(cell),
        DrawingPlacement::OverCells { .. } => None,
    }
}

/// Standard base64 with padding, as a protection's salt and hash are written.
pub(crate) mod base64 {
    pub(crate) use usual_base::asset::{base64 as encode, from_base64 as decode};
}
