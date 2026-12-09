//! Tables (ECMA-376 Part 1, §21.1.3) and table styles (§20.1.4.2).

use crate::color::Color;
use crate::props::{EffectHolder, Effects, Fill, FillHolder, FontRef, Line, StyleRef};
use crate::text::TextBody;
use crate::theme::FontCollection;
use crate::xml::{Raw, Text};
use crate::xml_element;

xml_element! {
    /// `a:tblPr`: the style and its options.
    pub struct TableProps {
        attrs {
            rtl: bool = "rtl", first_row: bool = "firstRow", first_col: bool = "firstCol",
            last_row: bool = "lastRow", last_col: bool = "lastCol", band_row: bool = "bandRow",
            band_col: bool = "bandCol",
        }
        children {
            fill: Option<Box<Fill>> = choice,
            effects: Option<Box<Effects>> = choice,
            table_style: Option<Box<Raw>> = one "a:tableStyle",
            table_style_id: Option<Box<Text>> = one "a:tableStyleId",
        }
    }
}

xml_element! {
    /// `a:gridCol`: a column, its width in EMU. `id` is the deck's (`c<a16:colId>`).
    pub struct GridColumn {
        plain { id: String }
        attrs { w: i64 = "w" }
        children {}
    }
}

xml_element! {
    pub struct TableGrid {
        attrs {}
        children { columns: Vec<GridColumn> = many "a:gridCol" }
    }
}

xml_element! {
    /// `a:tcPr`: margins (EMU), borders, fill.
    pub struct CellProps {
        attrs {
            mar_l: i64 = "marL", mar_r: i64 = "marR", mar_t: i64 = "marT", mar_b: i64 = "marB",
            vert: String = "vert", anchor: String = "anchor", anchor_ctr: bool = "anchorCtr",
            horz_overflow: String = "horzOverflow",
        }
        children {
            ln_l: Option<Box<Line>> = one "a:lnL",
            ln_r: Option<Box<Line>> = one "a:lnR",
            ln_t: Option<Box<Line>> = one "a:lnT",
            ln_b: Option<Box<Line>> = one "a:lnB",
            ln_tl_to_br: Option<Box<Line>> = one "a:lnTlToBr",
            ln_bl_to_tr: Option<Box<Line>> = one "a:lnBlToTr",
            cell3d: Option<Box<Raw>> = one "a:cell3D",
            fill: Option<Box<Fill>> = choice,
        }
    }
}

xml_element! {
    /// `a:tc`: a cell, its span, or `hMerge`/`vMerge` when another covers it.
    pub struct TableCell {
        attrs {
            row_span: i32 = "rowSpan", grid_span: i32 = "gridSpan", h_merge: bool = "hMerge",
            v_merge: bool = "vMerge", id: String = "id",
        }
        children {
            tx_body: Option<Box<TextBody>> = one "a:txBody",
            tc_pr: Option<Box<CellProps>> = one "a:tcPr",
        }
    }
}

xml_element! {
    /// `a:tr`: a row, its smallest height in EMU. `id` is the deck's (`r<a16:rowId>`).
    pub struct TableRow {
        plain { id: String }
        attrs { h: i64 = "h" }
        children { cells: Vec<TableCell> = many "a:tc" }
    }
}

xml_element! {
    /// `a:tbl`.
    pub struct Table {
        attrs {}
        children {
            tbl_pr: Option<Box<TableProps>> = one "a:tblPr",
            tbl_grid: Option<Box<TableGrid>> = one "a:tblGrid",
            rows: Vec<TableRow> = many "a:tr",
        }
    }
}

impl Table {
    /// The style's id, a GUID.
    pub fn style_id(&self) -> Option<&str> {
        Some(self.tbl_pr.as_ref()?.table_style_id.as_ref()?.text.as_str())
    }
}

xml_element! {
    /// A border of a style part: a line, or a reference to a theme line.
    pub struct ThemeableLine {
        attrs {}
        children {
            ln: Option<Box<Line>> = one "a:ln",
            ln_ref: Option<Box<StyleRef>> = one "a:lnRef",
        }
    }
}

xml_element! {
    /// `a:tcBdr`.
    pub struct CellBorders {
        attrs {}
        children {
            left: Option<Box<ThemeableLine>> = one "a:left",
            right: Option<Box<ThemeableLine>> = one "a:right",
            top: Option<Box<ThemeableLine>> = one "a:top",
            bottom: Option<Box<ThemeableLine>> = one "a:bottom",
            inside_h: Option<Box<ThemeableLine>> = one "a:insideH",
            inside_v: Option<Box<ThemeableLine>> = one "a:insideV",
            tl2br: Option<Box<ThemeableLine>> = one "a:tl2br",
            tr2bl: Option<Box<ThemeableLine>> = one "a:tr2bl",
        }
    }
}

xml_element! {
    /// `a:tcStyle`.
    pub struct CellStyle {
        attrs {}
        children {
            borders: Option<Box<CellBorders>> = one "a:tcBdr",
            fill: Option<Box<FillHolder>> = one "a:fill",
            fill_ref: Option<Box<StyleRef>> = one "a:fillRef",
            cell3d: Option<Box<Raw>> = one "a:cell3D",
        }
    }
}

xml_element! {
    /// `a:tcTxStyle`: `b` and `i` are `on`, `off` or `def`.
    pub struct CellTextStyle {
        attrs { b: String = "b", i: String = "i" }
        children {
            font: Option<Box<FontCollection>> = one "a:font",
            font_ref: Option<Box<FontRef>> = one "a:fontRef",
            color: Option<Box<Color>> = choice,
        }
    }
}

xml_element! {
    /// A part of a table style: `a:wholeTbl`, `a:band1H`, `a:firstRow`, …
    pub struct TablePartStyle {
        attrs {}
        children {
            text: Option<Box<CellTextStyle>> = one "a:tcTxStyle",
            cell: Option<Box<CellStyle>> = one "a:tcStyle",
        }
    }
}

xml_element! {
    /// `a:tblBg`.
    pub struct TableBackground {
        attrs {}
        children {
            fill: Option<Box<FillHolder>> = one "a:fill",
            fill_ref: Option<Box<StyleRef>> = one "a:fillRef",
            effect: Option<Box<EffectHolder>> = one "a:effect",
            effect_ref: Option<Box<StyleRef>> = one "a:effectRef",
        }
    }
}

xml_element! {
    /// `a:tblStyle`.
    pub struct TableStyle {
        attrs { style_id: String = "styleId", style_name: String = "styleName" }
        children {
            background: Option<Box<TableBackground>> = one "a:tblBg",
            whole: Option<Box<TablePartStyle>> = one "a:wholeTbl",
            band1_h: Option<Box<TablePartStyle>> = one "a:band1H",
            band2_h: Option<Box<TablePartStyle>> = one "a:band2H",
            band1_v: Option<Box<TablePartStyle>> = one "a:band1V",
            band2_v: Option<Box<TablePartStyle>> = one "a:band2V",
            last_col: Option<Box<TablePartStyle>> = one "a:lastCol",
            first_col: Option<Box<TablePartStyle>> = one "a:firstCol",
            last_row: Option<Box<TablePartStyle>> = one "a:lastRow",
            se_cell: Option<Box<TablePartStyle>> = one "a:seCell",
            sw_cell: Option<Box<TablePartStyle>> = one "a:swCell",
            first_row: Option<Box<TablePartStyle>> = one "a:firstRow",
            ne_cell: Option<Box<TablePartStyle>> = one "a:neCell",
            nw_cell: Option<Box<TablePartStyle>> = one "a:nwCell",
        }
    }
}

xml_element! {
    /// `a:tblStyleLst`, the `tableStyles.xml` part.
    pub struct TableStyleList {
        attrs { def: String = "def" }
        children { styles: Vec<TableStyle> = many "a:tblStyle" }
    }
}
