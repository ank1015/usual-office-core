//! Versioned chunked binary checkpointing for [`Workbook`].
//!
//! Layout:
//! - **Manifest** (`kind::SHEETS_MANIFEST`): workbook metadata, binary-encoded [`StyleTable`],
//!   defined names, data links, calculation mode, `last_change`, per-sheet metadata/layout/
//!   regions/borders/merges/cached values/objects, and active `RowBlock` IDs.
//! - **Per-sheet `StringPool` chunk** (`s:{sheet_id}:pool`): length-prefixed UTF-8 entries +
//!   formula flag. Only emitted when dirty/non-empty.
//! - **Per-sheet 64-row `RowBlock` chunks** (`s:{sheet_id}:b:{block_idx}`): raw little-endian
//!   `pos: Vec<u32>` + raw NaN-boxed `vals: Vec<u64>` (zero float formatting, zero JSON escaping,
//!   zero string parsing on load).

use std::collections::BTreeMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use usual_base::bin::{BinReader, BinWriter, kind};
use usual_base::{CheckpointDelta, ChunkedCheckpoint, Error as BaseError, Result as BaseResult};

use crate::cell_store::{CellStore, CellVal, RowBlock, StringPool};
use crate::data::ValidationRegions;
use crate::formula::{CalculationMode, DefinedName, Place, name_key};
use crate::home::NoteContent;
use crate::insert::InsertObjects;
use crate::layout::{Axis, AxisRun, AxisSpan, AxisState, WorksheetView};
use crate::objects::Objects;
use crate::range::{Region, Regions};
use crate::sheet::Sheet;
use crate::style_table::{StyleId, StyleTable};
use crate::{
    Baseline, Border, BorderStyle, CellFormat, CellRef, DataLink, DataValidation, FillPattern,
    FormulaError, GradientFill, GradientKind, GradientStop, HorizontalAlign, MAX_COLS, MAX_ROWS,
    NumberFormat, NumberFormatKind, OutlineGroup, PageLayout, PasswordHash, PatternStyle,
    Protection, Range, Rotation, StackedRotation, Value, VerticalAlign, Workbook, Wrap,
};

fn pool_key(sheet_id: &str) -> String {
    format!("s:{sheet_id}:pool")
}

fn block_key(sheet_id: &str, bid: u32) -> String {
    format!("s:{sheet_id}:b:{bid}")
}

impl Workbook {
    /// Returns whether the workbook has unsaved mutations since creation or the last `checkpoint_dirty`.
    #[must_use]
    pub fn is_dirty(&self) -> bool {
        <Self as ChunkedCheckpoint>::is_dirty(self)
    }
}

impl ChunkedCheckpoint for Workbook {
    fn is_dirty(&self) -> bool {
        self.manifest_dirty
            || !self.deleted_chunks.is_empty()
            || self.sheets.iter().any(|sheet| {
                sheet.cells.pool().is_dirty()
                    || sheet.cells.has_deleted_blocks()
                    || sheet.cells.blocks().values().any(|b| b.dirty)
            })
    }

    fn checkpoint_full(&self) -> CheckpointDelta {
        let manifest = encode_manifest(self);
        let mut dirty = Vec::new();
        for sheet in &self.sheets {
            if !sheet.cells.pool().is_empty() {
                dirty.push((pool_key(&sheet.id), encode_pool(sheet.cells.pool())));
            }
            for (&bid, block) in sheet.cells.blocks() {
                dirty.push((block_key(&sheet.id, bid), encode_row_block(block)));
            }
        }
        CheckpointDelta {
            manifest,
            dirty,
            deleted: Vec::new(),
        }
    }

    fn checkpoint_dirty(&mut self) -> CheckpointDelta {
        let manifest = encode_manifest(self);
        let mut dirty = Vec::new();
        let mut deleted_set = std::mem::take(&mut self.deleted_chunks);

        for sheet in &mut self.sheets {
            let sid = sheet.id.clone();
            if sheet.cells.pool().is_dirty() {
                if !sheet.cells.pool().is_empty() {
                    let key = pool_key(&sid);
                    deleted_set.remove(&key);
                    dirty.push((key, encode_pool(sheet.cells.pool())));
                }
                sheet.cells.pool_mut().clear_dirty();
            }
            for (&bid, block) in sheet.cells.blocks_mut() {
                if block.dirty {
                    let key = block_key(&sid, bid);
                    deleted_set.remove(&key);
                    dirty.push((key, encode_row_block(block)));
                    block.dirty = false;
                }
            }
            for bid in sheet.cells.take_deleted_blocks() {
                if !sheet.cells.blocks().contains_key(&bid) {
                    deleted_set.insert(block_key(&sid, bid));
                }
            }
        }

        // Guarantee no currently active chunk key appears in `deleted`.
        for sheet in &self.sheets {
            if !sheet.cells.pool().is_empty() {
                deleted_set.remove(&pool_key(&sheet.id));
            }
            for &bid in sheet.cells.blocks().keys() {
                deleted_set.remove(&block_key(&sheet.id, bid));
            }
        }

        self.manifest_dirty = false;
        CheckpointDelta {
            manifest,
            dirty,
            deleted: deleted_set.into_iter().collect(),
        }
    }

    #[allow(clippy::too_many_lines)]
    fn from_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> BaseResult<Self> {
        let mut r = BinReader::new(manifest);
        r.read_header(kind::SHEETS_MANIFEST)?;

        let structure_protected = r.read_bool()?;
        let structure_password: Option<PasswordHash> = read_opt_json(&mut r)?;
        let theme = r.read_opt(|r| r.read_vec(BinReader::read_string))?;
        let xlsx_default_font = r.read_opt(read_cell_format)?;

        let style_vec = r.read_vec(read_cell_format)?;
        let style_count = style_vec.len();
        let styles = StyleTable::from_vec(style_vec);

        let defined_names: Vec<DefinedName> = read_vec_json(&mut r)?;
        let data_links: Vec<DataLink> = read_vec_json(&mut r)?;
        let calc_mode = match r.read_u8()? {
            0 => CalculationMode::Automatic,
            1 => CalculationMode::Manual,
            2 => CalculationMode::AutomaticExceptForDataTables,
            other => {
                return Err(BaseError::invalid_file(format!(
                    "invalid calculation mode {other}"
                )));
            }
        };
        let last_change = r.read_opt(BinReader::read_string)?;

        let sheet_count = r.read_usize()?;
        if sheet_count == 0 {
            return Err(BaseError::invalid_file("sheets checkpoint has zero sheets"));
        }

        let mut workbook = Self::without_sheets();
        workbook.structure_protected = structure_protected;
        workbook.structure_password = structure_password;
        workbook.theme = theme;
        workbook.xlsx_default_font = xlsx_default_font;
        workbook.styles = styles;
        workbook.sheets.reserve_exact(sheet_count);

        for _ in 0..sheet_count {
            let id = r.read_string()?;
            let name = r.read_string()?;
            let color = r.read_opt(BinReader::read_string)?;
            let hidden = r.read_bool()?;
            let protection: Protection = read_opt_json(&mut r)?.unwrap_or_default();
            let view = WorksheetView {
                gridlines: r.read_bool()?,
                zoom: r.read_u16()?,
            };
            let rows_state = read_axis_state(&mut r)?;
            let cols_state = read_axis_state(&mut r)?;
            let mut rows = Axis::new(MAX_ROWS);
            rows.restore(rows_state);
            let mut columns = Axis::new(MAX_COLS);
            columns.restore(cols_state);

            let formats = read_style_regions(&mut r, style_count)?;
            let horizontal = read_border_regions(&mut r)?;
            let vertical = read_border_regions(&mut r)?;
            let merges = r.read_vec(read_range)?;
            let cached = read_cached_map(&mut r)?;

            let page_layout: PageLayout = read_opt_json(&mut r)?.unwrap_or_default();
            let outlines: Vec<OutlineGroup> = read_vec_json(&mut r)?;
            let validation_list: Vec<Region<DataValidation>> = read_vec_json(&mut r)?;
            let mut validation = ValidationRegions::default();
            if !validation_list.is_empty() {
                validation.replace_sorted(validation_list);
            }
            let objects = read_objects(&mut r)?;

            let has_pool = r.read_bool()?;
            let pool = if has_pool {
                let key = pool_key(&id);
                let bytes = chunks(&key).ok_or_else(|| {
                    BaseError::invalid_file(format!("missing sheets chunk {key:?}"))
                })?;
                decode_pool(bytes)?
            } else {
                StringPool::default()
            };

            let block_ids = r.read_vec(BinReader::read_u32_var)?;
            let mut blocks = BTreeMap::new();
            for bid in block_ids {
                let key = block_key(&id, bid);
                let bytes = chunks(&key).ok_or_else(|| {
                    BaseError::invalid_file(format!("missing sheets chunk {key:?}"))
                })?;
                let block = decode_row_block(bytes, pool.len())?;
                blocks.insert(bid, block);
            }

            // Record any picture asset IDs referenced by drawings so `assets.allows` works.
            for drawing in &objects.insert.drawings {
                if let crate::DrawingContent::Picture { asset, .. } = &drawing.content
                    && usual_base::asset::is_id(asset)
                {
                    workbook.assets.name(asset);
                }
            }

            let cells = CellStore::from_parts(pool, blocks);
            workbook.sheets.push(Sheet {
                id,
                name,
                color,
                hidden,
                protection,
                cells,
                cached,
                formats,
                horizontal,
                vertical,
                merges,
                view,
                rows,
                page_layout,
                outlines,
                validation,
                columns,
                objects,
            });
        }
        r.finish()?;

        for definition in defined_names {
            workbook
                .formulas
                .names
                .insert(name_key(&definition), definition);
        }
        if !data_links.is_empty() {
            let links = std::rc::Rc::make_mut(&mut workbook.formulas.links);
            for link in data_links {
                let key = crate::data_links::link_key(&link)
                    .ok_or_else(|| BaseError::invalid_file("invalid data link key"))?;
                links.insert(key, link);
            }
        }
        workbook.formulas.set_last_change(last_change);
        workbook.formulas.rebuild(&workbook.sheets);
        workbook.refresh_subtotal_visibility(false);
        workbook.formulas.mode = calc_mode;

        if calc_mode == CalculationMode::Manual {
            for (i, sheet) in workbook.sheets.iter_mut().enumerate() {
                for (at, value) in std::mem::take(&mut sheet.cached) {
                    let place = Place { sheet: i, at };
                    let fresh = workbook.formulas.formula_value(place);
                    if workbook.formulas.needs_imported_result(place, &fresh) {
                        sheet.cached.insert(at, value.clone());
                    }
                    workbook.formulas.seed_cache(place, &value);
                }
            }
        }

        workbook.manifest_dirty = false;
        Ok(workbook)
    }
}

// -----------------------------------------------------------------------------
// Chunk encoders / decoders (hot path — zero Serde, zero float/string parsing)
// -----------------------------------------------------------------------------

fn encode_pool(pool: &StringPool) -> Vec<u8> {
    let mut w = BinWriter::with_capacity(16 + pool.len() * 16);
    w.write_header(kind::SHEETS_POOL);
    w.write_usize(pool.len());
    for (text, is_formula) in pool.entries_raw() {
        w.write_bool(is_formula);
        w.write_str(text);
    }
    w.into_bytes()
}

fn decode_pool(bytes: &[u8]) -> BaseResult<StringPool> {
    let mut r = BinReader::new(bytes);
    r.read_header(kind::SHEETS_POOL)?;
    let len = r.read_usize()?;
    let mut raw = Vec::with_capacity(len.min(r.remaining() / 2));
    for _ in 0..len {
        let is_formula = r.read_bool()?;
        let text = r.read_str()?;
        raw.push((text, is_formula));
    }
    r.finish()?;
    Ok(StringPool::from_entries(raw))
}

fn encode_row_block(block: &RowBlock) -> Vec<u8> {
    let n = block.pos.len();
    let mut w = BinWriter::with_capacity(24 + n * 12);
    w.write_header(kind::SHEETS_ROW_BLOCK);
    w.write_u16(block.max_col);
    w.write_u32_var(block.formula_count);
    w.write_u32_slice(&block.pos);
    w.write_usize(n);
    for &val in &block.vals {
        w.write_u64_fixed(val.raw_bits());
    }
    w.into_bytes()
}

fn decode_row_block(bytes: &[u8], pool_len: usize) -> BaseResult<RowBlock> {
    let mut r = BinReader::new(bytes);
    r.read_header(kind::SHEETS_ROW_BLOCK)?;
    let max_col = r.read_u16()?;
    let formula_count = r.read_u32_var()?;
    let pos = r.read_u32_vec()?;
    let raw_vals = r.read_u64_vec()?;
    r.finish()?;
    if pos.len() != raw_vals.len() {
        return Err(BaseError::invalid_file(
            "row block pos/vals length mismatch",
        ));
    }
    let mut vals = Vec::with_capacity(raw_vals.len());
    for bits in raw_vals {
        vals.push(CellVal::from_raw_bits(bits, pool_len)?);
    }
    Ok(RowBlock {
        pos,
        vals,
        max_col,
        formula_count,
        dirty: false,
    })
}

// -----------------------------------------------------------------------------
// Manifest encoder
// -----------------------------------------------------------------------------

fn encode_manifest(wb: &Workbook) -> Vec<u8> {
    let mut w = BinWriter::with_capacity(512 + wb.sheets.len() * 256);
    w.write_header(kind::SHEETS_MANIFEST);

    w.write_bool(wb.structure_protected);
    write_opt_json(&mut w, wb.structure_password.as_ref());
    w.write_opt(wb.theme.as_ref(), |w, colors| {
        w.write_slice(colors, |w, c| w.write_str(c));
    });
    w.write_opt(wb.xlsx_default_font.as_ref(), write_cell_format);

    // Binary-encoded StyleTable.
    w.write_slice(wb.styles.as_slice(), |w, fmt| write_cell_format(w, fmt));

    let defined_names = wb.defined_names();
    write_vec_json(&mut w, &defined_names);
    let data_links: Vec<&DataLink> = wb.formulas.links.values().collect();
    write_vec_json(&mut w, &data_links);

    let mode_byte = match wb.calculation_mode() {
        CalculationMode::Automatic => 0_u8,
        CalculationMode::Manual => 1_u8,
        CalculationMode::AutomaticExceptForDataTables => 2_u8,
    };
    w.write_u8(mode_byte);
    w.write_opt(wb.last_change().as_ref(), |w, s| w.write_str(s));

    w.write_usize(wb.sheets.len());
    for (sheet_idx, sheet) in wb.sheets.iter().enumerate() {
        w.write_str(&sheet.id);
        w.write_str(&sheet.name);
        w.write_opt(sheet.color.as_ref(), |w, c| w.write_str(c));
        w.write_bool(sheet.hidden);
        let prot = (!sheet.protection.is_default()).then_some(&sheet.protection);
        write_opt_json(&mut w, prot);

        w.write_bool(sheet.view.gridlines);
        w.write_u16(sheet.view.zoom);
        write_axis_state(&mut w, &sheet.rows.state());
        write_axis_state(&mut w, &sheet.columns.state());

        write_style_regions(&mut w, &sheet.formats);
        write_border_regions(&mut w, &sheet.horizontal);
        write_border_regions(&mut w, &sheet.vertical);
        w.write_slice(&sheet.merges, write_range);

        // In Manual mode, preserve every formula's currently shown cached answer.
        if wb.calculation_mode() == CalculationMode::Manual {
            let mut merged_cached: BTreeMap<CellRef, Value> = sheet.cached.clone();
            for (at, val) in sheet.cells.iter() {
                if val.is_formula() {
                    let v = wb.formulas.formula_value(Place {
                        sheet: sheet_idx,
                        at,
                    });
                    merged_cached.insert(at, v);
                }
            }
            write_cached_map(&mut w, &merged_cached);
        } else {
            write_cached_map(&mut w, &sheet.cached);
        }

        let pl = (sheet.page_layout != PageLayout::default()).then_some(&sheet.page_layout);
        write_opt_json(&mut w, pl);
        write_vec_json(&mut w, &sheet.outlines);
        write_vec_json(&mut w, sheet.validation.as_slice());
        write_objects(&mut w, &sheet.objects);

        w.write_bool(!sheet.cells.pool().is_empty());
        w.write_usize(sheet.cells.blocks().len());
        for &bid in sheet.cells.blocks().keys() {
            w.write_u32_var(bid);
        }
    }

    w.into_bytes()
}

// -----------------------------------------------------------------------------
// Direct binary codecs for hot sheet structures
// -----------------------------------------------------------------------------

fn write_range(w: &mut BinWriter, r: &Range) {
    w.write_u32_var(r.start_row);
    w.write_u32_var(r.start_col);
    w.write_u32_var(r.end_row);
    w.write_u32_var(r.end_col);
}

fn read_range(r: &mut BinReader<'_>) -> BaseResult<Range> {
    Ok(Range {
        start_row: r.read_u32_var()?,
        start_col: r.read_u32_var()?,
        end_row: r.read_u32_var()?,
        end_col: r.read_u32_var()?,
    })
}

fn write_axis_state(w: &mut BinWriter, s: &AxisState) {
    w.write_u32_var(s.frozen);
    w.write_slice(&s.runs, |w, run| {
        w.write_u32_var(run.start);
        w.write_u32_var(run.end);
        w.write_opt(run.pixels.as_ref(), |w, &p| w.write_u32_var(p));
        w.write_bool(run.hidden);
        w.write_opt(run.automatic.as_ref(), |w, &a| w.write_bool(a));
    });
    w.write_slice(&s.outline_hidden, |w, span| {
        w.write_u32_var(span.start);
        w.write_u32_var(span.end);
    });
}

fn read_axis_state(r: &mut BinReader<'_>) -> BaseResult<AxisState> {
    let frozen = r.read_u32_var()?;
    let runs = r.read_vec(|r| {
        Ok(AxisRun {
            start: r.read_u32_var()?,
            end: r.read_u32_var()?,
            pixels: r.read_opt(BinReader::read_u32_var)?,
            hidden: r.read_bool()?,
            automatic: r.read_opt(BinReader::read_bool)?,
        })
    })?;
    let outline_hidden = r.read_vec(|r| {
        Ok(AxisSpan {
            start: r.read_u32_var()?,
            end: r.read_u32_var()?,
        })
    })?;
    Ok(AxisState {
        frozen,
        runs,
        outline_hidden,
    })
}

fn write_style_regions(w: &mut BinWriter, regions: &Regions<StyleId>) {
    w.write_slice(regions.as_slice(), |w, reg| {
        write_range(w, &reg.range);
        w.write_u32_var(reg.value.0);
    });
}

fn read_style_regions(r: &mut BinReader<'_>, style_count: usize) -> BaseResult<Regions<StyleId>> {
    let list = r.read_vec(|r| {
        let range = read_range(r)?;
        let id = r.read_u32_var()?;
        if (id as usize) >= style_count {
            return Err(BaseError::invalid_file("StyleId out of range"));
        }
        Ok(Region {
            range,
            value: StyleId(id),
        })
    })?;
    let mut regions = Regions::default();
    if !list.is_empty() {
        regions.replace_sorted(list);
    }
    Ok(regions)
}

fn write_border(w: &mut BinWriter, b: &Border) {
    w.write_opt(b.weight.as_ref(), |w, &wt| w.write_u16(wt));
    w.write_u8(border_style_to_u8(b.style));
    w.write_str(&b.color);
}

fn read_border(r: &mut BinReader<'_>) -> BaseResult<Border> {
    let weight = r.read_opt(BinReader::read_u16)?;
    let style = border_style_from_u8(r.read_u8()?)?;
    let color = r.read_string()?;
    Ok(Border {
        weight,
        style,
        color,
    })
}

fn write_border_regions(w: &mut BinWriter, regions: &Regions<Border>) {
    w.write_slice(regions.as_slice(), |w, reg| {
        write_range(w, &reg.range);
        write_border(w, &reg.value);
    });
}

fn read_border_regions(r: &mut BinReader<'_>) -> BaseResult<Regions<Border>> {
    let list = r.read_vec(|r| {
        Ok(Region {
            range: read_range(r)?,
            value: read_border(r)?,
        })
    })?;
    let mut regions = Regions::default();
    if !list.is_empty() {
        regions.replace_sorted(list);
    }
    Ok(regions)
}

fn write_value(w: &mut BinWriter, v: &Value) {
    match v {
        Value::Empty => w.write_u8(0),
        Value::Number(n) => {
            w.write_u8(1);
            w.write_f64(*n);
        }
        Value::Text(s) => {
            w.write_u8(2);
            w.write_str(s);
        }
        Value::Bool(b) => {
            w.write_u8(3);
            w.write_bool(*b);
        }
        Value::Error(e) => {
            w.write_u8(4);
            w.write_u8(formula_error_to_u8(*e));
        }
    }
}

fn read_value(r: &mut BinReader<'_>) -> BaseResult<Value> {
    match r.read_u8()? {
        0 => Ok(Value::Empty),
        1 => Ok(Value::Number(r.read_f64()?)),
        2 => Ok(Value::Text(Arc::from(r.read_str()?))),
        3 => Ok(Value::Bool(r.read_bool()?)),
        4 => Ok(Value::Error(formula_error_from_u8(r.read_u8()?)?)),
        other => Err(BaseError::invalid_file(format!(
            "invalid Value tag {other}"
        ))),
    }
}

fn write_cached_map(w: &mut BinWriter, map: &BTreeMap<CellRef, Value>) {
    w.write_btree_map(
        map,
        |w, at| {
            w.write_u32_var(at.row);
            w.write_u32_var(at.col);
        },
        write_value,
    );
}

fn read_cached_map(r: &mut BinReader<'_>) -> BaseResult<BTreeMap<CellRef, Value>> {
    r.read_btree_map(
        |r| {
            Ok(CellRef {
                row: r.read_u32_var()?,
                col: r.read_u32_var()?,
            })
        },
        read_value,
    )
}

/// Compact bitmask binary encoding for `CellFormat` (zero Serde!).
#[allow(clippy::too_many_lines)]
fn write_cell_format(w: &mut BinWriter, f: &CellFormat) {
    let mut mask = 0_u32;
    if f.number_format.is_some() {
        mask |= 1 << 0;
    }
    if f.font_family.is_some() {
        mask |= 1 << 1;
    }
    if f.font_family_class.is_some() {
        mask |= 1 << 2;
    }
    if f.font_size.is_some() {
        mask |= 1 << 3;
    }
    if f.font_outline.is_some() {
        mask |= 1 << 4;
    }
    if f.font_shadow.is_some() {
        mask |= 1 << 5;
    }
    if f.bold.is_some() {
        mask |= 1 << 6;
    }
    if f.italic.is_some() {
        mask |= 1 << 7;
    }
    if f.strikethrough.is_some() {
        mask |= 1 << 8;
    }
    if f.underline.is_some() {
        mask |= 1 << 9;
    }
    if f.double_underline.is_some() {
        mask |= 1 << 10;
    }
    if f.baseline.is_some() {
        mask |= 1 << 11;
    }
    if f.indent.is_some() {
        mask |= 1 << 12;
    }
    if f.checkbox.is_some() {
        mask |= 1 << 13;
    }
    if f.locked.is_some() {
        mask |= 1 << 14;
    }
    if f.hidden.is_some() {
        mask |= 1 << 15;
    }
    if f.text_color.is_some() {
        mask |= 1 << 16;
    }
    if f.fill_color.is_some() {
        mask |= 1 << 17;
    }
    if f.fill_pattern.is_some() {
        mask |= 1 << 18;
    }
    if f.fill_gradient.is_some() {
        mask |= 1 << 19;
    }
    if f.accounting_underline.is_some() {
        mask |= 1 << 20;
    }
    if f.horizontal_align.is_some() {
        mask |= 1 << 21;
    }
    if f.vertical_align.is_some() {
        mask |= 1 << 22;
    }
    if f.wrap.is_some() {
        mask |= 1 << 23;
    }
    if f.rotation.is_some() {
        mask |= 1 << 24;
    }
    if f.diagonal_up.is_some() {
        mask |= 1 << 25;
    }
    if f.diagonal_down.is_some() {
        mask |= 1 << 26;
    }
    w.write_u32_var(mask);

    if let Some(nf) = &f.number_format {
        w.write_u8(num_fmt_kind_to_u8(nf.kind));
        w.write_opt(nf.pattern.as_ref(), |w, p| w.write_str(p));
    }
    if let Some(v) = &f.font_family {
        w.write_str(v);
    }
    if let Some(v) = f.font_family_class {
        w.write_u8(v);
    }
    if let Some(v) = f.font_size {
        w.write_f64(v);
    }
    if let Some(v) = f.font_outline {
        w.write_bool(v);
    }
    if let Some(v) = f.font_shadow {
        w.write_bool(v);
    }
    if let Some(v) = f.bold {
        w.write_bool(v);
    }
    if let Some(v) = f.italic {
        w.write_bool(v);
    }
    if let Some(v) = f.strikethrough {
        w.write_bool(v);
    }
    if let Some(v) = f.underline {
        w.write_bool(v);
    }
    if let Some(v) = f.double_underline {
        w.write_bool(v);
    }
    if let Some(v) = f.baseline {
        w.write_u8(match v {
            Baseline::Superscript => 0,
            Baseline::Subscript => 1,
        });
    }
    if let Some(v) = f.indent {
        w.write_u16(v);
    }
    if let Some(v) = f.checkbox {
        w.write_bool(v);
    }
    if let Some(v) = f.locked {
        w.write_bool(v);
    }
    if let Some(v) = f.hidden {
        w.write_bool(v);
    }
    if let Some(v) = &f.text_color {
        w.write_str(v);
    }
    if let Some(v) = &f.fill_color {
        w.write_str(v);
    }
    if let Some(p) = &f.fill_pattern {
        w.write_u8(pattern_style_to_u8(p.style));
        w.write_str(&p.color);
    }
    if let Some(g) = &f.fill_gradient {
        w.write_u8(match g.kind {
            GradientKind::Linear => 0,
            GradientKind::Path => 1,
        });
        w.write_f64(g.degree);
        w.write_f64(g.left);
        w.write_f64(g.right);
        w.write_f64(g.top);
        w.write_f64(g.bottom);
        w.write_slice(&g.stops, |w, s| {
            w.write_f64(s.position);
            w.write_str(&s.color);
        });
    }
    if let Some(v) = f.accounting_underline {
        w.write_bool(v);
    }
    if let Some(v) = f.horizontal_align {
        w.write_u8(h_align_to_u8(v));
    }
    if let Some(v) = f.vertical_align {
        w.write_u8(v_align_to_u8(v));
    }
    if let Some(v) = f.wrap {
        w.write_u8(wrap_to_u8(v));
    }
    if let Some(rot) = f.rotation {
        match rot {
            Rotation::Degrees(d) => {
                w.write_u8(0);
                w.write_f64(d);
            }
            Rotation::Stacked(StackedRotation::Vertical) => w.write_u8(1),
        }
    }
    if let Some(b) = &f.diagonal_up {
        write_border(w, b);
    }
    if let Some(b) = &f.diagonal_down {
        write_border(w, b);
    }
}

#[allow(clippy::too_many_lines)]
fn read_cell_format(r: &mut BinReader<'_>) -> BaseResult<CellFormat> {
    let mask = r.read_u32_var()?;
    let mut f = CellFormat::default();
    if mask & (1 << 0) != 0 {
        let kind = num_fmt_kind_from_u8(r.read_u8()?)?;
        let pattern = r.read_opt(BinReader::read_string)?;
        f.number_format = Some(NumberFormat { kind, pattern });
    }
    if mask & (1 << 1) != 0 {
        f.font_family = Some(r.read_string()?);
    }
    if mask & (1 << 2) != 0 {
        f.font_family_class = Some(r.read_u8()?);
    }
    if mask & (1 << 3) != 0 {
        f.font_size = Some(r.read_f64()?);
    }
    if mask & (1 << 4) != 0 {
        f.font_outline = Some(r.read_bool()?);
    }
    if mask & (1 << 5) != 0 {
        f.font_shadow = Some(r.read_bool()?);
    }
    if mask & (1 << 6) != 0 {
        f.bold = Some(r.read_bool()?);
    }
    if mask & (1 << 7) != 0 {
        f.italic = Some(r.read_bool()?);
    }
    if mask & (1 << 8) != 0 {
        f.strikethrough = Some(r.read_bool()?);
    }
    if mask & (1 << 9) != 0 {
        f.underline = Some(r.read_bool()?);
    }
    if mask & (1 << 10) != 0 {
        f.double_underline = Some(r.read_bool()?);
    }
    if mask & (1 << 11) != 0 {
        f.baseline = Some(match r.read_u8()? {
            0 => Baseline::Superscript,
            1 => Baseline::Subscript,
            other => return Err(BaseError::invalid_file(format!("invalid Baseline {other}"))),
        });
    }
    if mask & (1 << 12) != 0 {
        f.indent = Some(r.read_u16()?);
    }
    if mask & (1 << 13) != 0 {
        f.checkbox = Some(r.read_bool()?);
    }
    if mask & (1 << 14) != 0 {
        f.locked = Some(r.read_bool()?);
    }
    if mask & (1 << 15) != 0 {
        f.hidden = Some(r.read_bool()?);
    }
    if mask & (1 << 16) != 0 {
        f.text_color = Some(r.read_string()?);
    }
    if mask & (1 << 17) != 0 {
        f.fill_color = Some(r.read_string()?);
    }
    if mask & (1 << 18) != 0 {
        let style = pattern_style_from_u8(r.read_u8()?)?;
        let color = r.read_string()?;
        f.fill_pattern = Some(FillPattern { style, color });
    }
    if mask & (1 << 19) != 0 {
        let kind = match r.read_u8()? {
            0 => GradientKind::Linear,
            1 => GradientKind::Path,
            other => {
                return Err(BaseError::invalid_file(format!(
                    "invalid GradientKind {other}"
                )));
            }
        };
        let degree = r.read_f64()?;
        let left = r.read_f64()?;
        let right = r.read_f64()?;
        let top = r.read_f64()?;
        let bottom = r.read_f64()?;
        let stops = r.read_vec(|r| {
            Ok(GradientStop {
                position: r.read_f64()?,
                color: r.read_string()?,
            })
        })?;
        f.fill_gradient = Some(GradientFill {
            kind,
            degree,
            left,
            right,
            top,
            bottom,
            stops,
        });
    }
    if mask & (1 << 20) != 0 {
        f.accounting_underline = Some(r.read_bool()?);
    }
    if mask & (1 << 21) != 0 {
        f.horizontal_align = Some(h_align_from_u8(r.read_u8()?)?);
    }
    if mask & (1 << 22) != 0 {
        f.vertical_align = Some(v_align_from_u8(r.read_u8()?)?);
    }
    if mask & (1 << 23) != 0 {
        f.wrap = Some(wrap_from_u8(r.read_u8()?)?);
    }
    if mask & (1 << 24) != 0 {
        f.rotation = Some(match r.read_u8()? {
            0 => Rotation::Degrees(r.read_f64()?),
            1 => Rotation::Stacked(StackedRotation::Vertical),
            other => return Err(BaseError::invalid_file(format!("invalid Rotation {other}"))),
        });
    }
    if mask & (1 << 25) != 0 {
        f.diagonal_up = Some(read_border(r)?);
    }
    if mask & (1 << 26) != 0 {
        f.diagonal_down = Some(read_border(r)?);
    }
    Ok(f)
}

// -----------------------------------------------------------------------------
// Sheet Objects (binary for links/notes; per-field sidecars for rare cold objects)
// -----------------------------------------------------------------------------

fn write_objects(w: &mut BinWriter, obj: &Objects) {
    w.write_btree_map(
        &obj.links,
        |w, at| {
            w.write_u32_var(at.row);
            w.write_u32_var(at.col);
        },
        |w, url| w.write_str(url),
    );
    w.write_btree_map(
        &obj.notes,
        |w, at| {
            w.write_u32_var(at.row);
            w.write_u32_var(at.col);
        },
        |w, note| {
            w.write_str(&note.text);
            w.write_opt(note.author.as_ref(), |w, a| w.write_str(a));
        },
    );
    let mask = u8::from(!obj.comments.is_empty())
        | (u8::from(!obj.conditional_rules.is_empty()) << 1)
        | (u8::from(obj.filter.is_some()) << 2)
        | (u8::from(!obj.tables.is_empty()) << 3)
        | (u8::from(!obj.charts.is_empty()) << 4)
        | (u8::from(!obj.insert.is_empty()) << 5);
    w.write_u8(mask);
    if mask == 0 {
        return;
    }
    if (mask & 1) != 0 {
        write_vec_json(w, &obj.comments);
    }
    if (mask & 2) != 0 {
        write_vec_json(w, &obj.conditional_rules);
    }
    if (mask & 4) != 0 {
        write_opt_json(w, obj.filter.as_ref());
    }
    if (mask & 8) != 0 {
        write_vec_json(w, &obj.tables);
    }
    if (mask & 16) != 0 {
        write_vec_json(w, &obj.charts);
    }
    if (mask & 32) != 0 {
        write_opt_json(w, Some(&obj.insert));
    }
}

fn read_objects(r: &mut BinReader<'_>) -> BaseResult<Objects> {
    let links = r.read_btree_map(
        |r| {
            Ok(CellRef {
                row: r.read_u32_var()?,
                col: r.read_u32_var()?,
            })
        },
        BinReader::read_string,
    )?;
    let notes = r.read_btree_map(
        |r| {
            Ok(CellRef {
                row: r.read_u32_var()?,
                col: r.read_u32_var()?,
            })
        },
        |r| {
            Ok(NoteContent {
                text: r.read_string()?,
                author: r.read_opt(BinReader::read_string)?,
            })
        },
    )?;
    let mask = r.read_u8()?;
    let comments = if (mask & 1) != 0 {
        read_vec_json(r)?
    } else {
        Vec::new()
    };
    let conditional_rules = if (mask & 2) != 0 {
        read_vec_json(r)?
    } else {
        Vec::new()
    };
    let filter = if (mask & 4) != 0 {
        read_opt_json(r)?
    } else {
        None
    };
    let tables = if (mask & 8) != 0 {
        read_vec_json(r)?
    } else {
        Vec::new()
    };
    let charts = if (mask & 16) != 0 {
        read_vec_json(r)?
    } else {
        Vec::new()
    };
    let insert = if (mask & 32) != 0 {
        read_opt_json(r)?.unwrap_or_default()
    } else {
        InsertObjects::default()
    };
    Ok(Objects {
        links,
        comments,
        notes,
        conditional_rules,
        filter,
        tables,
        charts,
        insert,
    })
}

fn write_opt_json<T: Serialize>(w: &mut BinWriter, opt: Option<&T>) {
    match opt {
        None => w.write_u8(0),
        Some(v) => {
            w.write_u8(1);
            let json = serde_json::to_string(v).expect("manifest field always serializes");
            w.write_str(&json);
        }
    }
}

fn read_opt_json<T: for<'de> Deserialize<'de>>(r: &mut BinReader<'_>) -> BaseResult<Option<T>> {
    match r.read_u8()? {
        0 => Ok(None),
        1 => {
            let s = r.read_str()?;
            let val =
                serde_json::from_str(s).map_err(|e| BaseError::invalid_file(e.to_string()))?;
            Ok(Some(val))
        }
        other => Err(BaseError::invalid_file(format!(
            "invalid optional JSON tag {other}"
        ))),
    }
}

fn write_vec_json<T: Serialize>(w: &mut BinWriter, items: &[T]) {
    if items.is_empty() {
        w.write_u8(0);
    } else {
        w.write_u8(1);
        let json = serde_json::to_string(items).expect("manifest list always serializes");
        w.write_str(&json);
    }
}

fn read_vec_json<T: for<'de> Deserialize<'de>>(r: &mut BinReader<'_>) -> BaseResult<Vec<T>> {
    match r.read_u8()? {
        0 => Ok(Vec::new()),
        1 => {
            let s = r.read_str()?;
            serde_json::from_str(s).map_err(|e| BaseError::invalid_file(e.to_string()))
        }
        other => Err(BaseError::invalid_file(format!(
            "invalid list JSON tag {other}"
        ))),
    }
}

// -----------------------------------------------------------------------------
// Compact enum discriminant tables
// -----------------------------------------------------------------------------

fn border_style_to_u8(s: BorderStyle) -> u8 {
    match s {
        BorderStyle::Hairline => 0,
        BorderStyle::Solid => 1,
        BorderStyle::SolidMedium => 2,
        BorderStyle::SolidThick => 3,
        BorderStyle::Dashed => 4,
        BorderStyle::Dotted => 5,
        BorderStyle::Double => 6,
        BorderStyle::MediumDashed => 7,
        BorderStyle::DashDot => 8,
        BorderStyle::MediumDashDot => 9,
        BorderStyle::DashDotDot => 10,
        BorderStyle::MediumDashDotDot => 11,
        BorderStyle::SlantDashDot => 12,
    }
}

fn border_style_from_u8(v: u8) -> BaseResult<BorderStyle> {
    Ok(match v {
        0 => BorderStyle::Hairline,
        1 => BorderStyle::Solid,
        2 => BorderStyle::SolidMedium,
        3 => BorderStyle::SolidThick,
        4 => BorderStyle::Dashed,
        5 => BorderStyle::Dotted,
        6 => BorderStyle::Double,
        7 => BorderStyle::MediumDashed,
        8 => BorderStyle::DashDot,
        9 => BorderStyle::MediumDashDot,
        10 => BorderStyle::DashDotDot,
        11 => BorderStyle::MediumDashDotDot,
        12 => BorderStyle::SlantDashDot,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid BorderStyle {other}"
            )));
        }
    })
}

fn formula_error_to_u8(e: FormulaError) -> u8 {
    match e {
        FormulaError::Null => 0,
        FormulaError::DivideByZero => 1,
        FormulaError::Value => 2,
        FormulaError::Reference => 3,
        FormulaError::Name => 4,
        FormulaError::NotAvailable => 5,
        FormulaError::Number => 6,
        FormulaError::Spill => 7,
        FormulaError::Calc => 8,
    }
}

fn formula_error_from_u8(v: u8) -> BaseResult<FormulaError> {
    Ok(match v {
        0 => FormulaError::Null,
        1 => FormulaError::DivideByZero,
        2 => FormulaError::Value,
        3 => FormulaError::Reference,
        4 => FormulaError::Name,
        5 => FormulaError::NotAvailable,
        6 => FormulaError::Number,
        7 => FormulaError::Spill,
        8 => FormulaError::Calc,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid FormulaError {other}"
            )));
        }
    })
}

fn num_fmt_kind_to_u8(k: NumberFormatKind) -> u8 {
    match k {
        NumberFormatKind::Automatic => 0,
        NumberFormatKind::Number => 1,
        NumberFormatKind::Percent => 2,
        NumberFormatKind::Scientific => 3,
        NumberFormatKind::Accounting => 4,
        NumberFormatKind::Financial => 5,
        NumberFormatKind::Currency => 6,
        NumberFormatKind::CurrencyRounded => 7,
        NumberFormatKind::Date => 8,
        NumberFormatKind::Time => 9,
        NumberFormatKind::DateTime => 10,
        NumberFormatKind::Duration => 11,
        NumberFormatKind::Text => 12,
        NumberFormatKind::Custom => 13,
    }
}

fn num_fmt_kind_from_u8(v: u8) -> BaseResult<NumberFormatKind> {
    Ok(match v {
        0 => NumberFormatKind::Automatic,
        1 => NumberFormatKind::Number,
        2 => NumberFormatKind::Percent,
        3 => NumberFormatKind::Scientific,
        4 => NumberFormatKind::Accounting,
        5 => NumberFormatKind::Financial,
        6 => NumberFormatKind::Currency,
        7 => NumberFormatKind::CurrencyRounded,
        8 => NumberFormatKind::Date,
        9 => NumberFormatKind::Time,
        10 => NumberFormatKind::DateTime,
        11 => NumberFormatKind::Duration,
        12 => NumberFormatKind::Text,
        13 => NumberFormatKind::Custom,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid NumberFormatKind {other}"
            )));
        }
    })
}

fn pattern_style_to_u8(s: PatternStyle) -> u8 {
    match s {
        PatternStyle::DarkGray => 0,
        PatternStyle::MediumGray => 1,
        PatternStyle::LightGray => 2,
        PatternStyle::Gray125 => 3,
        PatternStyle::Gray0625 => 4,
        PatternStyle::DarkHorizontal => 5,
        PatternStyle::DarkVertical => 6,
        PatternStyle::DarkDown => 7,
        PatternStyle::DarkUp => 8,
        PatternStyle::DarkGrid => 9,
        PatternStyle::DarkTrellis => 10,
        PatternStyle::LightHorizontal => 11,
        PatternStyle::LightVertical => 12,
        PatternStyle::LightDown => 13,
        PatternStyle::LightUp => 14,
        PatternStyle::LightGrid => 15,
        PatternStyle::LightTrellis => 16,
    }
}

fn pattern_style_from_u8(v: u8) -> BaseResult<PatternStyle> {
    Ok(match v {
        0 => PatternStyle::DarkGray,
        1 => PatternStyle::MediumGray,
        2 => PatternStyle::LightGray,
        3 => PatternStyle::Gray125,
        4 => PatternStyle::Gray0625,
        5 => PatternStyle::DarkHorizontal,
        6 => PatternStyle::DarkVertical,
        7 => PatternStyle::DarkDown,
        8 => PatternStyle::DarkUp,
        9 => PatternStyle::DarkGrid,
        10 => PatternStyle::DarkTrellis,
        11 => PatternStyle::LightHorizontal,
        12 => PatternStyle::LightVertical,
        13 => PatternStyle::LightDown,
        14 => PatternStyle::LightUp,
        15 => PatternStyle::LightGrid,
        16 => PatternStyle::LightTrellis,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid PatternStyle {other}"
            )));
        }
    })
}

fn h_align_to_u8(a: HorizontalAlign) -> u8 {
    match a {
        HorizontalAlign::Left => 0,
        HorizontalAlign::Center => 1,
        HorizontalAlign::Right => 2,
        HorizontalAlign::Fill => 3,
        HorizontalAlign::Justify => 4,
        HorizontalAlign::Distributed => 5,
    }
}

fn h_align_from_u8(v: u8) -> BaseResult<HorizontalAlign> {
    Ok(match v {
        0 => HorizontalAlign::Left,
        1 => HorizontalAlign::Center,
        2 => HorizontalAlign::Right,
        3 => HorizontalAlign::Fill,
        4 => HorizontalAlign::Justify,
        5 => HorizontalAlign::Distributed,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid HorizontalAlign {other}"
            )));
        }
    })
}

fn v_align_to_u8(a: VerticalAlign) -> u8 {
    match a {
        VerticalAlign::Top => 0,
        VerticalAlign::Middle => 1,
        VerticalAlign::Bottom => 2,
        VerticalAlign::Justify => 3,
        VerticalAlign::Distributed => 4,
    }
}

fn v_align_from_u8(v: u8) -> BaseResult<VerticalAlign> {
    Ok(match v {
        0 => VerticalAlign::Top,
        1 => VerticalAlign::Middle,
        2 => VerticalAlign::Bottom,
        3 => VerticalAlign::Justify,
        4 => VerticalAlign::Distributed,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid VerticalAlign {other}"
            )));
        }
    })
}

fn wrap_to_u8(w: Wrap) -> u8 {
    match w {
        Wrap::Overflow => 0,
        Wrap::Wrap => 1,
        Wrap::Clip => 2,
        Wrap::Shrink => 3,
    }
}

fn wrap_from_u8(v: u8) -> BaseResult<Wrap> {
    Ok(match v {
        0 => Wrap::Overflow,
        1 => Wrap::Wrap,
        2 => Wrap::Clip,
        3 => Wrap::Shrink,
        other => return Err(BaseError::invalid_file(format!("invalid Wrap {other}"))),
    })
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use usual_base::{ChunkedCheckpoint, decode_checkpoint, encode_checkpoint};

    use crate::{
        Border, BorderPatch, BorderStyle, CalculationMode, Change, FormatPatch, MergeHow, Op,
        Range, Workbook,
    };

    fn apply_delta(store: &mut BTreeMap<String, Vec<u8>>, delta: &usual_base::CheckpointDelta) {
        for key in &delta.deleted {
            store.remove(key);
        }
        for (key, bytes) in &delta.dirty {
            store.insert(key.clone(), bytes.clone());
        }
    }

    fn rect(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> Range {
        Range {
            start_row,
            start_col,
            end_row,
            end_col,
        }
    }

    #[test]
    #[allow(clippy::too_many_lines)]
    fn full_and_incremental_dirty_checkpoint_roundtrip() {
        let mut wb = Workbook::new();
        for r in 0..200_u32 {
            wb.apply(Op::SetCell {
                sheet: "sheet-1".into(),
                row: r,
                col: 0,
                input: format!("{}", r * 10),
            })
            .unwrap();
            wb.apply(Op::SetCell {
                sheet: "sheet-1".into(),
                row: r,
                col: 1,
                input: if r % 2 == 0 {
                    format!("=A{}*2", r + 1)
                } else {
                    "hello".into()
                },
            })
            .unwrap();
        }
        wb.apply(Op::SetFormat {
            sheet: "sheet-1".into(),
            range: rect(0, 0, 10, 1),
            format: Box::new(FormatPatch {
                bold: Change::Set(true),
                fill_color: Change::Set("#ffcc00".into()),
                ..Default::default()
            }),
        })
        .unwrap();
        wb.apply(Op::SetBorders {
            sheet: "sheet-1".into(),
            range: rect(0, 0, 2, 1),
            borders: Box::new(BorderPatch {
                top: Change::Set(Border {
                    weight: None,
                    style: BorderStyle::Solid,
                    color: "#000000".into(),
                }),
                ..Default::default()
            }),
        })
        .unwrap();
        wb.apply(Op::Merge {
            sheet: "sheet-1".into(),
            range: rect(205, 0, 206, 2),
            how: MergeHow::All,
        })
        .unwrap();

        // Packed full checkpoint round-trip.
        let packed = encode_checkpoint(&wb);
        let restored: Workbook = decode_checkpoint(&packed).unwrap();
        assert_eq!(wb, restored);

        // Incremental dirty store test.
        let mut store = BTreeMap::new();
        let d0 = wb.checkpoint_dirty();
        assert!(!d0.dirty.is_empty());
        apply_delta(&mut store, &d0);

        // Edit 1 numeric cell in row 130 (block 2): must dirty ONLY 1 RowBlock chunk!
        wb.apply(Op::SetCell {
            sheet: "sheet-1".into(),
            row: 130,
            col: 0,
            input: "9999".into(),
        })
        .unwrap();
        let d1 = wb.checkpoint_dirty();
        assert_eq!(d1.dirty.len(), 1, "editing 1 cell must dirty only 1 chunk");
        assert_eq!(d1.dirty[0].0, "s:sheet-1:b:2");
        assert!(d1.deleted.is_empty());
        apply_delta(&mut store, &d1);

        let restored1 =
            Workbook::from_checkpoint(&d1.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(wb, restored1);

        // Clear all cells in block 3 (rows 192..=199): must emit deleted chunk `s:sheet-1:b:3`!
        let applied = wb
            .apply_ops_with_reverse(vec![Op::ClearCells {
                sheet: "sheet-1".into(),
                ranges: vec![rect(192, 0, 199, 5)],
            }])
            .unwrap();
        let d2 = wb.checkpoint_dirty();
        assert!(d2.deleted.contains(&"s:sheet-1:b:3".to_owned()));
        apply_delta(&mut store, &d2);
        let restored2 =
            Workbook::from_checkpoint(&d2.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(wb, restored2);

        // Undo the clear: must re-emit `s:sheet-1:b:3` in dirty and NOT in deleted!
        wb.apply_ops_with_reverse(applied.reverse).unwrap();
        let d3 = wb.checkpoint_dirty();
        assert!(d3.dirty.iter().any(|(k, _)| k == "s:sheet-1:b:3"));
        assert!(!d3.deleted.contains(&"s:sheet-1:b:3".to_owned()));
        apply_delta(&mut store, &d3);
        let restored3 =
            Workbook::from_checkpoint(&d3.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(wb, restored3);

        // Duplicate sheet + remove sheet + undo remove sheet.
        wb.apply(Op::DuplicateSheet {
            sheet: "sheet-1".into(),
            id: "sheet-2".into(),
        })
        .unwrap();
        let d4 = wb.checkpoint_dirty();
        assert!(d4.dirty.iter().any(|(k, _)| k == "s:sheet-2:b:0"));
        apply_delta(&mut store, &d4);

        let del = wb
            .apply_ops_with_reverse(vec![Op::RemoveSheet {
                sheet: "sheet-2".into(),
            }])
            .unwrap();
        let d5 = wb.checkpoint_dirty();
        assert!(d5.deleted.iter().any(|k| k == "s:sheet-2:b:0"));
        apply_delta(&mut store, &d5);
        let restored5 =
            Workbook::from_checkpoint(&d5.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(wb, restored5);

        wb.apply_ops_with_reverse(del.reverse).unwrap();
        let d6 = wb.checkpoint_dirty();
        apply_delta(&mut store, &d6);
        let restored6 =
            Workbook::from_checkpoint(&d6.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(wb, restored6);
    }

    #[test]
    fn manual_calculation_mode_preserves_cached_formula_values() {
        let mut wb = Workbook::new();
        wb.apply(Op::SetCell {
            sheet: "sheet-1".into(),
            row: 0,
            col: 0,
            input: "10".into(),
        })
        .unwrap();
        wb.apply(Op::SetCell {
            sheet: "sheet-1".into(),
            row: 0,
            col: 1,
            input: "=A1*3".into(),
        })
        .unwrap();
        wb.apply(Op::SetCalculationMode {
            mode: CalculationMode::Manual,
        })
        .unwrap();
        wb.apply(Op::SetCell {
            sheet: "sheet-1".into(),
            row: 0,
            col: 0,
            input: "50".into(),
        })
        .unwrap();
        // In Manual mode, B1 still displays stale cached 30 until Calculate.
        let packed = encode_checkpoint(&wb);
        let restored: Workbook = decode_checkpoint(&packed).unwrap();
        assert_eq!(wb, restored);
        assert_eq!(
            restored.cell("sheet-1", 0, 1).unwrap().unwrap().display,
            "30"
        );
    }
}
