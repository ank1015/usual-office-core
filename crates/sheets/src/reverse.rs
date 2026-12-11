//! What applying a change gives back: the operations that reverse it, and what it changed.
//!
//! The reverse is made by the engine, for every operation, in one of two ways:
//!
//! - **What was there, put back.** Before the change, only the exact parts of the workbook it
//!   may touch are captured via bitmask-scoped capture (`UndoScope`); after it, they are
//!   compared with what is there now, and what differs is a [`Restore`] of only that: the
//!   inputs of the cells it changed, the format rectangles it replaced, the tables or charts it
//!   altered (by ID), a sheet it removed.
//! - **The opposite operation**, for rows, columns and cells inserted or deleted, whose
//!   restore would hold every cell they moved: `DeleteRows` reverses `InsertRows`, and the
//!   other way round, followed by a `Restore` of what the opposite does not bring back (the
//!   deleted cells, formulas that became `#REF!`, a border the deletion joined). Computed with a
//!   sparse cell shadow so untouched cells are never cloned.
//!
//! Either way, applying the reverse gives back the same file (`tests/reverse.rs` checks it for
//! every operation, and the `verify-reverse` feature, on in the engine's own tests, checks it
//! after every operation they apply).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::cell_store::CellStore;
use crate::formula::moved_input;
use crate::range::Region;
use crate::restore::{
    CellInput, CellText, Identified, ListRestore, RegionsRestore, Restore, SheetParts, SheetPut,
    SheetRestore,
};
use crate::sheet::Sheet;
use crate::structure::{Move, Shift};
use crate::style_table::{StyleId, StyleTable};
use crate::{
    CalculationMode, CellRef, DefinedName, DeleteShift, Error, InsertShift, MAX_COLS, MAX_ROWS, Op,
    Range, Workbook,
};

/// What applying a change gave: the operations that reverse it, to apply in order, and what it
/// changed.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    /// Applied in order, they put the workbook back as it was. Empty when nothing changed.
    pub reverse: Vec<Op>,
    pub changed: Changed,
}

/// What a change changed in the workbook's file (what formulas give may change elsewhere too).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    /// The list of sheets: one was added, removed, moved, renamed, hidden, shown or coloured.
    pub sheets: bool,
    /// The defined names or calculation mode.
    pub workbook: bool,
    /// What changed on each sheet that did, in no particular order.
    pub on: Vec<SheetChange>,
}

/// What changed on one sheet.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct SheetChange {
    pub sheet: String,
    /// Anything on it may have: it was added or put back, or its rows or columns moved.
    pub all: bool,
    /// A rectangle around the cells whose inputs, formats, borders, rules, links or notes
    /// changed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cells: Option<Range>,
    /// Its merges, or its rows' or columns' sizes, hiding or freezing.
    pub layout: bool,
    /// The kinds of what else changed, by the name of their part in a `restore`
    /// (`tables`, `charts`, `comments`, `filter`, `pageLayout`…).
    pub parts: Vec<String>,
}

impl Changed {
    fn sheet(&mut self, id: &str) -> &mut SheetChange {
        if let Some(index) = self.on.iter().position(|c| c.sheet == id) {
            return &mut self.on[index];
        }
        self.on.push(SheetChange {
            sheet: id.to_owned(),
            ..SheetChange::default()
        });
        self.on.last_mut().expect("just pushed")
    }

    /// Adds what another change changed.
    pub(crate) fn merge(&mut self, other: Changed) {
        self.sheets |= other.sheets;
        self.workbook |= other.workbook;
        for change in other.on {
            let mine = self.sheet(&change.sheet);
            mine.all |= change.all;
            mine.layout |= change.layout;
            mine.cells = match (mine.cells, change.cells) {
                (Some(a), Some(b)) => Some(around(a, b)),
                (a, b) => a.or(b),
            };
            for part in change.parts {
                if !mine.parts.contains(&part) {
                    mine.parts.push(part);
                }
            }
        }
    }
}

// Workbook-level capture bitmask.
const BOOK_SHEETS: u16 = 1 << 0;
const BOOK_NAMES: u16 = 1 << 1;
const BOOK_LINKS: u16 = 1 << 2;
const BOOK_MODE: u16 = 1 << 3;
const BOOK_PROTECTION: u16 = 1 << 4;
const BOOK_DEFAULT_FONT: u16 = 1 << 5;
const BOOK_STYLES_REPLACED: u16 = 1 << 6;
const BOOK_ALL: u16 = BOOK_SHEETS
    | BOOK_NAMES
    | BOOK_LINKS
    | BOOK_MODE
    | BOOK_PROTECTION
    | BOOK_DEFAULT_FONT
    | BOOK_STYLES_REPLACED;

// Per-sheet capture bitmask.
const S_META: u32 = 1 << 0;
const S_PROTECTION: u32 = 1 << 1;
const S_CELLS: u32 = 1 << 2;
const S_CACHED: u32 = 1 << 3;
const S_FORMATS: u32 = 1 << 4;
const S_BORDERS: u32 = 1 << 5;
const S_VALIDATION: u32 = 1 << 6;
const S_LINKS: u32 = 1 << 7;
const S_NOTES: u32 = 1 << 8;
const S_MERGES: u32 = 1 << 9;
const S_ROWS: u32 = 1 << 10;
const S_COLS: u32 = 1 << 11;
const S_VIEW: u32 = 1 << 12;
const S_PAGE_LAYOUT: u32 = 1 << 13;
const S_OUTLINES: u32 = 1 << 14;
const S_COMMENTS: u32 = 1 << 15;
const S_CONDITIONAL: u32 = 1 << 16;
const S_FILTER: u32 = 1 << 17;
const S_TABLES: u32 = 1 << 18;
const S_CHARTS: u32 = 1 << 19;
const S_DRAWINGS: u32 = 1 << 20;
const S_PIVOTS: u32 = 1 << 21;
const S_SLICERS: u32 = 1 << 22;
const S_ALL: u32 = (1 << 23) - 1;

const S_SCOPED_FIELDS: u32 = S_CELLS | S_FORMATS | S_BORDERS | S_VALIDATION | S_LINKS | S_NOTES;

struct SheetScope {
    index: usize,
    mask: u32,
    /// `None` means whole sheet for any cell/region/map fields in `mask`.
    /// `Some(ranges)` means only cells/regions touching `ranges` are captured.
    ranges: Option<Vec<Range>>,
}

struct UndoScope {
    all: bool,
    book_mask: u16,
    sheets: Vec<SheetScope>,
}

impl UndoScope {
    fn empty() -> Self {
        Self {
            all: false,
            book_mask: 0,
            sheets: Vec::new(),
        }
    }

    fn all() -> Self {
        Self {
            all: true,
            book_mask: BOOK_ALL,
            sheets: Vec::new(),
        }
    }

    fn add_book(&mut self, bits: u16) {
        self.book_mask |= bits;
    }

    fn add_sheet(&mut self, index: usize, mask: u32, ranges: Option<Vec<Range>>) {
        if self.all {
            return;
        }
        if let Some(entry) = self.sheets.iter_mut().find(|s| s.index == index) {
            entry.mask |= mask;
            match (&mut entry.ranges, ranges) {
                (None, _) => {}
                (slot, None) => *slot = None,
                (Some(existing), Some(more)) => existing.extend(more),
            }
        } else {
            self.sheets.push(SheetScope {
                index,
                mask,
                ranges,
            });
        }
    }
}

struct SheetBefore {
    id: String,
    mask: u32,
    /// `None` means whole sheet was captured for any field in `mask`.
    areas: Option<Vec<Range>>,
    meta: Option<(String, Option<String>, bool)>,
    protection: Option<crate::Protection>,
    cells: Option<CellStore>,
    cached: Option<BTreeMap<CellRef, crate::Value>>,
    formats: Option<Vec<Region<StyleId>>>,
    horizontal: Option<Vec<Region<crate::Border>>>,
    vertical: Option<Vec<Region<crate::Border>>>,
    validation: Option<Vec<Region<crate::DataValidation>>>,
    links: Option<BTreeMap<CellRef, String>>,
    notes: Option<BTreeMap<CellRef, crate::home::NoteContent>>,
    merges: Option<Vec<Range>>,
    rows: Option<crate::layout::Axis>,
    columns: Option<crate::layout::Axis>,
    view: Option<crate::layout::WorksheetView>,
    page_layout: Option<crate::PageLayout>,
    outlines: Option<Vec<crate::OutlineGroup>>,
    comments: Option<Vec<crate::CommentThread>>,
    conditional_rules: Option<Vec<crate::ConditionalRule>>,
    #[allow(clippy::option_option)]
    filter: Option<Option<crate::Filter>>,
    tables: Option<Vec<crate::Table>>,
    charts: Option<Vec<crate::Chart>>,
    drawings: Option<Vec<crate::Drawing>>,
    pivots: Option<Vec<crate::PivotTable>>,
    slicers: Option<Vec<crate::Slicer>>,
}

struct Before {
    all: bool,
    ids: Option<Vec<String>>,
    sheets: Vec<SheetBefore>,
    /// Populated only when `styles` may be replaced (e.g. `ReplaceWorkbook`).
    styles: Option<StyleTable>,
    names: Option<Vec<DefinedName>>,
    links: Option<crate::data_links::Links>,
    mode: Option<CalculationMode>,
    #[allow(clippy::option_option)]
    xlsx_default_font: Option<Option<crate::CellFormat>>,
    structure_protected: Option<(bool, Option<crate::PasswordHash>)>,
}

/// The smallest rectangle around two.
fn around(a: Range, b: Range) -> Range {
    Range {
        start_row: a.start_row.min(b.start_row),
        start_col: a.start_col.min(b.start_col),
        end_row: a.end_row.max(b.end_row),
        end_col: a.end_col.max(b.end_col),
    }
}

/// A rectangle one cell wider all round: formats coalesce with the rectangles beside theirs,
/// and borders are the lines at the cells' edges.
fn widened(range: Range) -> Range {
    Range {
        start_row: range.start_row.saturating_sub(1),
        start_col: range.start_col.saturating_sub(1),
        end_row: range.end_row.saturating_add(1),
        end_col: range.end_col.saturating_add(1),
    }
}

/// Consecutive cells in a fill share most of their widened undo scope. Combine rectangles
/// only when their union is rectangular, keeping precisely the same covered cells.
fn undo_areas(ranges: &[Range]) -> Vec<Range> {
    let mut areas: Vec<Range> = Vec::new();
    for r in ranges.iter().copied().map(widened) {
        if let Some(last) = areas.last_mut()
            && ((last.start_col == r.start_col
                && last.end_col == r.end_col
                && last.start_row <= r.end_row.saturating_add(1)
                && r.start_row <= last.end_row.saturating_add(1))
                || (last.start_row == r.start_row
                    && last.end_row == r.end_row
                    && last.start_col <= r.end_col.saturating_add(1)
                    && r.start_col <= last.end_col.saturating_add(1)))
        {
            *last = around(*last, r);
        } else {
            areas.push(r);
        }
    }
    areas
}

fn single(row: u32, col: u32) -> Range {
    Range {
        start_row: row,
        start_col: col,
        end_row: row,
        end_col: col,
    }
}

fn target_range_for(source: Range, at: CellRef) -> Option<Range> {
    let height = source.end_row.checked_sub(source.start_row)?;
    let width = source.end_col.checked_sub(source.start_col)?;
    Some(Range {
        start_row: at.row,
        start_col: at.col,
        end_row: at.row.checked_add(height)?,
        end_col: at.col.checked_add(width)?,
    })
}

/// The opposite of an operation that moves cells, which reverses it but for what it removed.
pub(crate) fn opposite(op: &Op) -> Option<Op> {
    let span = |start: u32, end: u32| end.checked_sub(start).map(|n| n + 1);
    Some(match op {
        Op::InsertRows { sheet, at, count } => Op::DeleteRows {
            sheet: sheet.clone(),
            start: *at,
            end: at.checked_add(count.checked_sub(1)?)?,
        },
        Op::InsertColumns { sheet, at, count } => Op::DeleteColumns {
            sheet: sheet.clone(),
            start: *at,
            end: at.checked_add(count.checked_sub(1)?)?,
        },
        Op::DeleteRows { sheet, start, end } => Op::InsertRows {
            sheet: sheet.clone(),
            at: *start,
            count: span(*start, *end)?,
        },
        Op::DeleteColumns { sheet, start, end } => Op::InsertColumns {
            sheet: sheet.clone(),
            at: *start,
            count: span(*start, *end)?,
        },
        Op::InsertCells {
            sheet,
            range,
            shift,
        } => Op::DeleteCells {
            sheet: sheet.clone(),
            range: *range,
            shift: match shift {
                InsertShift::Down => DeleteShift::Up,
                InsertShift::Right => DeleteShift::Left,
            },
        },
        Op::DeleteCells {
            sheet,
            range,
            shift,
        } => Op::InsertCells {
            sheet: sheet.clone(),
            range: *range,
            shift: match shift {
                DeleteShift::Up => InsertShift::Down,
                DeleteShift::Left => InsertShift::Right,
            },
        },
        Op::InsertCopiedCells {
            sheet,
            at,
            source,
            shift,
        } => Op::DeleteCells {
            sheet: sheet.clone(),
            range: target_range_for(source.range, *at)?,
            shift: match shift {
                InsertShift::Down => DeleteShift::Up,
                InsertShift::Right => DeleteShift::Left,
            },
        },
        _ => return None,
    })
}

/// Structural move parameters for a moving op, plus an optional pasted target range for
/// `InsertCopiedCells`.
#[allow(clippy::too_many_lines)]
fn move_spec(op: &Op) -> Option<(&str, Move, Option<Range>)> {
    match op {
        Op::InsertRows { sheet, at, count } if *count > 0 => Some((
            sheet,
            Move {
                columns: false,
                shift: Shift::Insert {
                    at: *at,
                    count: *count,
                },
                band: None,
            },
            None,
        )),
        Op::InsertColumns { sheet, at, count } if *count > 0 => Some((
            sheet,
            Move {
                columns: true,
                shift: Shift::Insert {
                    at: *at,
                    count: *count,
                },
                band: None,
            },
            None,
        )),
        Op::DeleteRows { sheet, start, end } if start <= end => Some((
            sheet,
            Move {
                columns: false,
                shift: Shift::Delete {
                    start: *start,
                    end: *end,
                },
                band: None,
            },
            None,
        )),
        Op::DeleteColumns { sheet, start, end } if start <= end => Some((
            sheet,
            Move {
                columns: true,
                shift: Shift::Delete {
                    start: *start,
                    end: *end,
                },
                band: None,
            },
            None,
        )),
        Op::InsertCells {
            sheet,
            range,
            shift,
        } => {
            if range.start_row > range.end_row || range.start_col > range.end_col {
                return None;
            }
            let columns = *shift == InsertShift::Right;
            let (start, end, band) = if columns {
                (
                    range.start_col,
                    range.end_col,
                    (range.start_row, range.end_row),
                )
            } else {
                (
                    range.start_row,
                    range.end_row,
                    (range.start_col, range.end_col),
                )
            };
            Some((
                sheet,
                Move {
                    columns,
                    shift: Shift::Insert {
                        at: start,
                        count: end - start + 1,
                    },
                    band: Some(band),
                },
                None,
            ))
        }
        Op::DeleteCells {
            sheet,
            range,
            shift,
        } => {
            if range.start_row > range.end_row || range.start_col > range.end_col {
                return None;
            }
            let columns = *shift == DeleteShift::Left;
            let (start, end, band) = if columns {
                (
                    range.start_col,
                    range.end_col,
                    (range.start_row, range.end_row),
                )
            } else {
                (
                    range.start_row,
                    range.end_row,
                    (range.start_col, range.end_col),
                )
            };
            Some((
                sheet,
                Move {
                    columns,
                    shift: Shift::Delete { start, end },
                    band: Some(band),
                },
                None,
            ))
        }
        Op::InsertCopiedCells {
            sheet,
            at,
            source,
            shift,
        } => {
            let target = target_range_for(source.range, *at)?;
            let columns = *shift == InsertShift::Right;
            let (start, end, band) = if columns {
                (
                    target.start_col,
                    target.end_col,
                    (target.start_row, target.end_row),
                )
            } else {
                (
                    target.start_row,
                    target.end_row,
                    (target.start_col, target.end_col),
                )
            };
            Some((
                sheet,
                Move {
                    columns,
                    shift: Shift::Insert {
                        at: start,
                        count: end - start + 1,
                    },
                    band: Some(band),
                },
                Some(target),
            ))
        }
        _ => None,
    }
}

/// Settings changes and moving operations in the same batch are restored as one diff.
/// An ordinary delete operation must never masquerade as permission to undo an insert.
pub(crate) fn separate_moves(ops: &[Op]) -> bool {
    ops.iter().any(|op| opposite(op).is_some())
        && !ops.iter().any(|op| {
            matches!(
                op,
                Op::SetSheetProtection { .. } | Op::ProtectWorkbook { .. }
            )
        })
}

impl Workbook {
    /// Applies an operation, and gives back the operations that reverse it and what it
    /// changed. Refused, it changes nothing.
    ///
    /// # Errors
    ///
    /// Why the operation was refused.
    pub fn apply_with_reverse(&mut self, op: Op) -> Result<Applied, Error> {
        self.apply_ops_with_reverse(vec![op])
    }

    /// Applies operations as one change, all or (one refused) none, and gives back the
    /// operations that reverse all of them and what they changed.
    ///
    /// # Errors
    ///
    /// Why an operation was refused: then none of them is applied.
    pub fn apply_ops_with_reverse(&mut self, ops: Vec<Op>) -> Result<Applied, Error> {
        self.unnamed(|book| book.apply_joined(ops))
    }

    /// Applies operations as one change, whatever its random numbers start from.
    pub(crate) fn apply_joined(&mut self, ops: Vec<Op>) -> Result<Applied, Error> {
        Ok(joined(self.apply_in_parts(ops, &mut |_, _| {})?))
    }

    /// Applies operations as one change, as [`Workbook::apply_ops_with_reverse`] does, and gives
    /// back what each part of it reverses and changed: one part for all of them, or, when one
    /// of them moves cells (and there are several), one part for each, in order. `observe` is
    /// shown the workbook as each part leaves it (when one is refused after, none is kept).
    pub(crate) fn apply_in_parts(
        &mut self,
        ops: Vec<Op>,
        observe: &mut dyn FnMut(&Workbook, &Applied),
    ) -> Result<Vec<Applied>, Error> {
        // Replaying inputs cannot reproduce a volatile result or a stale manual result.
        // Preserve only those cached values when an earlier operation may need rolling back.
        let manual = self.calculation_mode() == crate::CalculationMode::Manual;
        let cached = (ops.len() > 1 && (self.formulas.has_volatile() || manual))
            .then(|| self.formulas.snapshot_cache(manual));
        let access = (ops.len() > 1).then(|| self.access.clone());
        let result = self.apply_parts(ops, observe);
        if result.is_err()
            && let Some(access) = access
        {
            self.access = access;
        }
        if result.is_err()
            && let Some(snapshot) = cached
        {
            self.formulas.restore_cache(snapshot);
        }
        result
    }

    fn apply_parts(
        &mut self,
        ops: Vec<Op>,
        observe: &mut dyn FnMut(&Workbook, &Applied),
    ) -> Result<Vec<Applied>, Error> {
        if separate_moves(&ops) {
            return match <[Op; 1]>::try_from(ops) {
                Ok([op]) => {
                    self.check_permission(&op)?;
                    let applied = self.apply_moving(op)?;
                    observe(self, &applied);
                    Ok(vec![applied])
                }
                Err(ops) => self.apply_each(ops, observe),
            };
        }
        let mut scope = UndoScope::empty();
        for op in &ops {
            self.widen(&mut scope, op);
        }
        let before = self.keep(&scope);
        for op in ops {
            if let Err(error) = self.check_permission(&op).and_then(|()| self.apply_op(op)) {
                let (restore, _) = self.since(&before);
                let undone = self.restore(restore);
                debug_assert!(undone.is_ok(), "undoing a refused change: {undone:?}");
                return Err(error);
            }
        }
        let (restore, changed) = self.since(&before);
        let applied = Applied {
            reverse: reverse_of(restore),
            changed,
        };
        observe(self, &applied);
        Ok(vec![applied])
    }

    /// One operation at a time, each with its own reverse.
    fn apply_each(
        &mut self,
        ops: Vec<Op>,
        observe: &mut dyn FnMut(&Workbook, &Applied),
    ) -> Result<Vec<Applied>, Error> {
        let mut done: Vec<Applied> = Vec::new();
        for op in ops {
            match self.apply_parts(vec![op], observe) {
                Ok(applied) => done.push(joined(applied)),
                Err(error) => {
                    for applied in done.into_iter().rev() {
                        for op in applied.reverse {
                            let undone = self.apply_op(op);
                            debug_assert!(undone.is_ok(), "undoing a refused change: {undone:?}");
                        }
                    }
                    return Err(error);
                }
            }
        }
        Ok(done)
    }

    /// Rows, columns or cells inserted or deleted: reversed by the opposite operation, then a
    /// restore of what that does not bring back.
    ///
    /// On unprotected workbooks (the common case), captures ONLY metadata + deleted band cells
    /// + formulas rewritten by the shift instead of cloning every untouched cell twice.
    #[allow(clippy::too_many_lines)]
    fn apply_moving(&mut self, op: Op) -> Result<Applied, Error> {
        let Some(back) = opposite(&op) else {
            return self.apply_each(vec![op], &mut |_, _| {}).map(joined);
        };
        let protected =
            self.structure_protected || self.sheets.iter().any(|s| s.protection.enabled);
        let sparse_spec =
            (!protected).then(|| move_spec(&op)).flatten().and_then(
                |(sheet_id, change, pasted_target)| {
                    let sheet_idx = self.sheet_index(sheet_id).ok()?;
                    // If InsertCopiedCells could touch a table header cell, it can rename a column
                    // and rewrite formulas across sheets; fall back to full capture.
                    if let Some(target) = pasted_target
                        && self.sheets[sheet_idx].objects.tables.iter().any(|t| {
                            t.has_header && target.intersection(header_row(t.range)).is_some()
                        })
                    {
                        return None;
                    }
                    Some((sheet_idx, change))
                },
            );

        let Some((sheet_idx, change)) = sparse_spec else {
            return self.apply_moving_full(op, back);
        };

        // Capture metadata of every sheet (empty CellStore) + ONLY deleted cells and formulas
        // that `change` rewrites. Zero untouched cells are cloned!
        let mut before_meta = self.keep_metadata_only();
        if let Shift::Delete { start, end } = change.shift {
            let deleted_band = if change.columns {
                let (r0, r1) = change.band.unwrap_or((0, MAX_ROWS - 1));
                Range {
                    start_row: r0,
                    end_row: r1,
                    start_col: start,
                    end_col: end,
                }
            } else {
                let (c0, c1) = change.band.unwrap_or((0, MAX_COLS - 1));
                Range {
                    start_row: start,
                    end_row: end,
                    start_col: c0,
                    end_col: c1,
                }
            };
            let src = &self.sheets[sheet_idx].cells;
            let dst = before_meta.sheets[sheet_idx]
                .cells
                .as_mut()
                .expect("cells slot");
            let mut buf = [0u8; 32];
            for (at, val) in src.range(deleted_band) {
                dst.push_sorted(at, src.format_val(val, &mut buf));
            }
            dst.finish_bulk_load();
        }
        let target_name = self.sheets[sheet_idx].name.to_lowercase();
        let mut watched_formulas: Vec<(usize, CellRef)> = Vec::new();
        for (s_idx, sheet) in self.sheets.iter().enumerate() {
            let dst = before_meta.sheets[s_idx]
                .cells
                .as_mut()
                .expect("cells slot");
            for (at, input) in sheet.cells.formulas_iter() {
                let refers =
                    |named: Option<&str>| named.map_or(s_idx == sheet_idx, |n| n == target_name);
                if moved_input(input, change, refers).is_some() {
                    dst.insert(at, input);
                    watched_formulas.push((s_idx, at));
                }
            }
        }

        let names_before = self.defined_names();
        self.apply_op(op)?;

        // Build a metadata-only shadow after `op`, seeded ONLY with the post-op state of the
        // watched formulas (deleted cells are already absent, and untouched cells round-trip
        // identically under `back`).
        let mut copy = self.shadow_without_cells();
        for &(s_idx, old_at) in &watched_formulas {
            let post_at = if s_idx == sheet_idx {
                match change.cell(old_at) {
                    Some(dest) => dest,
                    None => continue,
                }
            } else {
                old_at
            };
            if let Some(val) = self.sheets[s_idx].cells.get_val(post_at) {
                let mut buf = [0u8; 32];
                let input = self.sheets[s_idx].cells.format_val(val, &mut buf);
                copy.sheets[s_idx].cells.insert(post_at, input);
            }
        }

        let reverse = if copy.apply_op(back.clone()).is_ok() {
            let (rest, _) = copy.since(&before_meta);
            let mut reverse = vec![back];
            reverse.extend(reverse_of(rest));
            reverse
        } else {
            // `back` should not fail on unprotected sheets after a valid `op`, but if an
            // unforeseen edge case rejects `back`, fall back cleanly by keeping full state.
            debug_assert!(false, "opposite of moving op failed on unprotected sheet");
            vec![back]
        };

        let mut changed = Changed::default();
        for sheet in &self.sheets {
            changed.sheet(&sheet.id).all = true;
        }
        changed.workbook = names_before != self.defined_names();
        Ok(Applied { reverse, changed })
    }

    /// Fallback for protected moving operations (or `InsertCopiedCells` hitting a table header).
    fn apply_moving_full(&mut self, op: Op, back: Op) -> Result<Applied, Error> {
        let before = self.keep(&UndoScope::all());
        let names_before = before.names.clone().unwrap_or_default();
        self.apply_op(op)?;
        let reverse =
            if self.structure_protected || self.sheets.iter().any(|s| s.protection.enabled) {
                reverse_of(self.since(&before).0)
            } else {
                let mut copy = self.shadow();
                if copy.apply_op(back.clone()).is_ok() {
                    let (rest, _) = copy.since(&before);
                    let mut reverse = vec![back];
                    reverse.extend(reverse_of(rest));
                    reverse
                } else {
                    reverse_of(self.since(&before).0)
                }
            };
        let mut changed = Changed::default();
        for sheet in &self.sheets {
            changed.sheet(&sheet.id).all = true;
        }
        changed.workbook = names_before != self.defined_names();
        Ok(Applied { reverse, changed })
    }

    /// A copy of the workbook's sheets and names that works nothing out: to try an operation
    /// on, to see what it leaves.
    fn shadow(&self) -> Workbook {
        Workbook {
            sheets: self.sheets.clone(),
            styles: self.styles.clone(),
            formulas: self.formulas.shadow(),
            xlsx_default_font: self.xlsx_default_font.clone(),
            theme: self.theme.clone(),
            access: self.access.clone(),
            assets: self.assets.clone(),
            structure_protected: self.structure_protected,
            structure_password: self.structure_password.clone(),
            deleted_chunks: std::collections::BTreeSet::new(),
            manifest_dirty: false,
        }
    }

    /// A copy of the workbook's metadata and objects with empty `CellStore`s.
    fn shadow_without_cells(&self) -> Workbook {
        let sheets = self
            .sheets
            .iter()
            .map(|s| Sheet {
                id: s.id.clone(),
                name: s.name.clone(),
                color: s.color.clone(),
                hidden: s.hidden,
                protection: s.protection.clone(),
                cells: CellStore::new(),
                cached: s.cached.clone(),
                formats: s.formats.clone(),
                horizontal: s.horizontal.clone(),
                vertical: s.vertical.clone(),
                merges: s.merges.clone(),
                view: s.view,
                rows: s.rows.clone(),
                page_layout: s.page_layout.clone(),
                outlines: s.outlines.clone(),
                validation: s.validation.clone(),
                columns: s.columns.clone(),
                objects: s.objects.clone(),
            })
            .collect();
        Workbook {
            sheets,
            styles: self.styles.clone(),
            formulas: self.formulas.shadow(),
            xlsx_default_font: self.xlsx_default_font.clone(),
            theme: None,
            access: self.access.clone(),
            assets: usual_base::Assets::default(),
            structure_protected: self.structure_protected,
            structure_password: self.structure_password.clone(),
            deleted_chunks: std::collections::BTreeSet::new(),
            manifest_dirty: false,
        }
    }

    /// Captures all workbook and sheet metadata with empty `CellStore`s (for sparse `apply_moving`).
    fn keep_metadata_only(&self) -> Before {
        let sheets = self
            .sheets
            .iter()
            .map(|sheet| {
                let mut sb = capture_sheet(sheet, S_ALL & !S_CELLS, None);
                sb.mask |= S_CELLS;
                sb.cells = Some(CellStore::new());
                sb
            })
            .collect();
        Before {
            all: true,
            ids: Some(self.sheets.iter().map(|s| s.id.clone()).collect()),
            sheets,
            styles: None,
            names: Some(self.defined_names()),
            links: Some(self.formulas.links.clone()),
            mode: Some(self.calculation_mode()),
            xlsx_default_font: Some(self.xlsx_default_font.clone()),
            structure_protected: Some((self.structure_protected, self.structure_password.clone())),
        }
    }

    fn sheet_owning_comment(&self, id: &str) -> Option<usize> {
        self.sheets.iter().position(|s| {
            s.objects
                .comments
                .iter()
                .any(|t| t.id == id || t.messages.iter().any(|m| m.id == id))
        })
    }

    fn sheet_owning_chart(&self, chart: &str) -> Option<usize> {
        self.sheets
            .iter()
            .position(|s| s.objects.charts.iter().any(|c| c.id == chart))
    }

    fn sheet_owning_table(&self, table: &str) -> Option<usize> {
        self.sheets
            .iter()
            .position(|s| s.objects.tables.iter().any(|t| t.id == table))
    }

    fn touches_table_header(&self, sheet_idx: usize, range: Range) -> bool {
        self.sheets[sheet_idx]
            .objects
            .tables
            .iter()
            .any(|t| t.has_header && range.intersection(header_row(t.range)).is_some())
    }

    /// Widens `scope` to cover every field and range that `op` may mutate.
    #[allow(clippy::too_many_lines)]
    fn widen(&self, scope: &mut UndoScope, op: &Op) {
        if scope.all {
            return;
        }
        let sheet_idx = |sheet: &str| self.sheet_index(sheet).ok();
        match op {
            // --- Workbook-only ops (ZERO sheets/cells cloned!) ---
            Op::SetDataLink { .. } | Op::RemoveDataLink { .. } => {
                scope.add_book(BOOK_LINKS);
            }
            Op::ProtectWorkbook { .. } => {
                scope.add_book(BOOK_PROTECTION);
            }
            Op::AddSheet { .. } | Op::MoveSheet { .. } => {
                scope.add_book(BOOK_SHEETS);
            }
            Op::DuplicateSheet { .. } | Op::PasteSheet { .. } => {
                scope.add_book(BOOK_SHEETS | BOOK_NAMES);
            }
            Op::SetCalculationMode { .. } | Op::CalculateWorkbook => {
                scope.add_book(BOOK_MODE);
                for (i, sheet) in self.sheets.iter().enumerate() {
                    if !sheet.cached.is_empty() {
                        scope.add_sheet(i, S_CACHED, Some(Vec::new()));
                    }
                }
            }
            Op::CalculateSheet { sheet } => {
                scope.add_book(BOOK_MODE);
                if let Some(i) = sheet_idx(sheet)
                    && !self.sheets[i].cached.is_empty()
                {
                    scope.add_sheet(i, S_CACHED, Some(Vec::new()));
                }
            }
            Op::SetDefinedName { definition } => {
                let renames = self.formulas.names.values().any(|old| {
                    old.id == definition.id
                        && old.name != definition.name
                        && old.scope == definition.scope
                });
                if renames {
                    *scope = UndoScope::all();
                } else {
                    scope.add_book(BOOK_NAMES);
                }
            }
            Op::RemoveDefinedName { .. } => {
                scope.add_book(BOOK_NAMES);
            }

            // --- Sheet metadata & protection (ZERO cells cloned!) ---
            Op::SetSheetColor { sheet, .. } | Op::HideSheet { sheet } | Op::ShowSheet { sheet } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_META, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetSheetProtection { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_PROTECTION, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }

            // --- Single-cell & cell-range ops (scoped to touched range!) ---
            Op::SetCell {
                sheet, row, col, ..
            }
            | Op::SetLink {
                sheet, row, col, ..
            } => {
                let Some(i) = sheet_idx(sheet) else {
                    *scope = UndoScope::all();
                    return;
                };
                if self
                    .header_names_at(
                        i,
                        CellRef {
                            row: *row,
                            col: *col,
                        },
                    )
                    .is_empty()
                {
                    scope.add_sheet(
                        i,
                        S_CELLS | S_FORMATS | S_LINKS,
                        Some(vec![single(*row, *col)]),
                    );
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetNote {
                sheet, row, col, ..
            } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_NOTES, Some(vec![single(*row, *col)]));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::ClearCells { sheet, ranges } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_CELLS | S_LINKS | S_DRAWINGS, Some(ranges.clone()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::ClearSelection {
                sheet,
                ranges,
                mode,
            } => {
                if let Some(i) = sheet_idx(sheet) {
                    let mask = match mode {
                        crate::ClearMode::All => {
                            S_CELLS
                                | S_FORMATS
                                | S_BORDERS
                                | S_LINKS
                                | S_NOTES
                                | S_COMMENTS
                                | S_CONDITIONAL
                                | S_DRAWINGS
                        }
                        crate::ClearMode::Contents => S_CELLS | S_LINKS | S_DRAWINGS,
                        crate::ClearMode::Formats => S_FORMATS | S_BORDERS,
                        crate::ClearMode::Comments => S_COMMENTS,
                        crate::ClearMode::Notes => S_NOTES,
                    };
                    scope.add_sheet(i, mask, Some(ranges.clone()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetFormat { sheet, range, .. } | Op::ClearFormat { sheet, range } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_FORMATS, Some(vec![*range]));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetBorders { sheet, range, .. } | Op::ApplyBorderPreset { sheet, range, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_BORDERS, Some(vec![*range]));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::ApplyCellStyle { sheet, range, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_FORMATS | S_BORDERS, Some(vec![*range]));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetCheckboxes { sheet, ranges, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_CELLS | S_FORMATS, Some(ranges.clone()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::ToggleCheckboxes { sheet, ranges } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_CELLS | S_FORMATS | S_LINKS, Some(ranges.clone()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::Merge { sheet, range, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(
                        i,
                        S_CELLS | S_LINKS | S_MERGES | S_DRAWINGS,
                        Some(vec![*range]),
                    );
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::MergeAndCenter { sheet, range } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(
                        i,
                        S_CELLS | S_FORMATS | S_LINKS | S_MERGES | S_DRAWINGS,
                        Some(vec![*range]),
                    );
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::Unmerge { sheet, range } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_MERGES, Some(vec![*range]));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetDataValidation { sheet, range, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_VALIDATION, Some(vec![*range]));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::PasteValidations {
                sheet, at, source, ..
            } => {
                if let (Some(i), Some(target)) = (sheet_idx(sheet), target_range_for(*source, *at))
                {
                    scope.add_sheet(i, S_VALIDATION, Some(vec![target]));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::PasteRange {
                sheet,
                at,
                source,
                mode,
            } => {
                let Some(i) = sheet_idx(sheet) else {
                    *scope = UndoScope::all();
                    return;
                };
                let Some(target) = target_range_for(source.range, *at) else {
                    *scope = UndoScope::all();
                    return;
                };
                if self.touches_table_header(i, target) {
                    *scope = UndoScope::all();
                } else {
                    let mut mask =
                        S_CELLS | S_FORMATS | S_BORDERS | S_VALIDATION | S_LINKS | S_DRAWINGS;
                    if *mode == crate::PasteMode::WithSourceWidths {
                        mask |= S_COLS;
                    }
                    scope.add_sheet(i, mask, Some(vec![target]));
                }
            }
            Op::SortRange { sheet, range, .. } | Op::SortData { sheet, range, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(
                        i,
                        S_CELLS
                            | S_FORMATS
                            | S_BORDERS
                            | S_LINKS
                            | S_NOTES
                            | S_COMMENTS
                            | S_DRAWINGS
                            | S_MERGES
                            | S_FILTER,
                        Some(vec![*range]),
                    );
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SortFilter { sheet, .. } | Op::ReapplyFilter { sheet } => {
                if let Some(i) = sheet_idx(sheet) {
                    if let Some(filter) = &self.sheets[i].objects.filter {
                        scope.add_sheet(
                            i,
                            S_CELLS
                                | S_FORMATS
                                | S_BORDERS
                                | S_LINKS
                                | S_NOTES
                                | S_COMMENTS
                                | S_DRAWINGS
                                | S_MERGES
                                | S_FILTER,
                            Some(vec![filter.range]),
                        );
                    } else {
                        scope.add_sheet(i, S_FILTER, Some(Vec::new()));
                    }
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::RemoveDuplicates { sheet, range, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(
                        i,
                        S_CELLS
                            | S_FORMATS
                            | S_BORDERS
                            | S_LINKS
                            | S_NOTES
                            | S_COMMENTS
                            | S_DRAWINGS
                            | S_MERGES
                            | S_FILTER
                            | S_TABLES,
                        Some(vec![*range]),
                    );
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::FlashFill {
                sheet,
                source,
                output_column,
            } => {
                if let Some(i) = sheet_idx(sheet) {
                    let target = Range {
                        start_row: source.start_row,
                        end_row: source.end_row,
                        start_col: *output_column,
                        end_col: *output_column,
                    };
                    if self.touches_table_header(i, target) {
                        *scope = UndoScope::all();
                    } else {
                        scope.add_sheet(i, S_CELLS | S_FORMATS | S_LINKS, Some(vec![target]));
                    }
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SplitTextToColumns {
                sheet,
                range,
                options,
                ..
            } => {
                if let Some(i) = sheet_idx(sheet) {
                    let height = range.end_row.saturating_sub(range.start_row);
                    let dest_start = options.destination.map_or(range.start_row, |d| d.row);
                    let dest_end = dest_start.saturating_add(height).min(MAX_ROWS - 1);
                    let dest_col = options.destination.map_or(range.start_col, |d| d.col);
                    let band = Range {
                        start_row: dest_start,
                        end_row: dest_end,
                        start_col: dest_col,
                        end_col: MAX_COLS - 1,
                    };
                    if self.touches_table_header(i, band) {
                        *scope = UndoScope::all();
                    } else {
                        scope.add_sheet(i, S_CELLS | S_FORMATS | S_LINKS, Some(vec![band]));
                    }
                } else {
                    *scope = UndoScope::all();
                }
            }

            // --- Layout & Outline ops (ZERO cells cloned!) ---
            Op::SetColumnWidth { sheet, .. }
            | Op::HideColumns { sheet, .. }
            | Op::ShowColumns { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_COLS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetRowHeight { sheet, .. }
            | Op::HideRows { sheet, .. }
            | Op::ShowRows { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_ROWS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::Freeze { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_ROWS | S_COLS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetWorksheetView { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_VIEW, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetPageSetup { sheet, .. }
            | Op::SetSheetRightToLeft { sheet, .. }
            | Op::SetPrintAreas { sheet, .. }
            | Op::AddPrintArea { sheet, .. }
            | Op::SetPageBreak { sheet, .. }
            | Op::ResetPageBreaks { sheet }
            | Op::SetPrintTitles { sheet, .. }
            | Op::SetHeaderFooter { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_PAGE_LAYOUT, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::AddOutlineGroup { sheet, .. }
            | Op::RemoveOutlineGroup { sheet, .. }
            | Op::SetOutlineCollapsed { sheet, .. }
            | Op::GroupLines { sheet, .. }
            | Op::UngroupLines { sheet, .. }
            | Op::ClearOutline { sheet, .. }
            | Op::AutoOutline { sheet, .. }
            | Op::SetOutlineLevel { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_OUTLINES | S_ROWS | S_COLS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }

            // --- Object-only ops (ZERO cells cloned!) ---
            Op::AddComment { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_COMMENTS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::ReplyComment { thread: id, .. }
            | Op::ResolveThread { thread: id, .. }
            | Op::EditComment { id, .. }
            | Op::DeleteComment { id } => {
                if let Some(i) = self.sheet_owning_comment(id) {
                    scope.add_sheet(i, S_COMMENTS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetConditionalRule { sheet, .. }
            | Op::RemoveConditionalRule { sheet, .. }
            | Op::MoveConditionalRule { sheet, .. }
            | Op::ClearConditionalRules { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_CONDITIONAL, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetFilter { sheet, .. }
            | Op::SetFilterCriteria { sheet, .. }
            | Op::ClearFilterCriteria { sheet }
            | Op::SetFilterSort { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_FILTER, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::AddChart { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_CHARTS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::UpdateChart { chart, .. }
            | Op::MoveChart { chart, .. }
            | Op::RemoveChart { chart } => {
                if let Some(i) = self.sheet_owning_chart(chart) {
                    scope.add_sheet(i, S_CHARTS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetDrawing { sheet, .. }
            | Op::MoveDrawing { sheet, .. }
            | Op::ReorderDrawing { sheet, .. }
            | Op::RemoveDrawing { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_DRAWINGS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::ReorderObject { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_CHARTS | S_DRAWINGS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetPivotTable { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_PIVOTS | S_SLICERS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::RemovePivotTable { .. } => {
                // Removing a pivot disconnects slicers on any sheet.
                for i in 0..self.sheets.len() {
                    scope.add_sheet(i, S_PIVOTS | S_SLICERS, Some(Vec::new()));
                }
            }
            Op::SetSlicer { sheet, .. } | Op::RemoveSlicer { sheet, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(i, S_SLICERS, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::SetTableStyle { table, .. } => {
                if let Some(i) = self.sheet_owning_table(table) {
                    scope.add_sheet(i, S_TABLES, Some(Vec::new()));
                } else {
                    *scope = UndoScope::all();
                }
            }
            Op::AddTable { sheet, range, .. } | Op::AddStyledTable { sheet, range, .. } => {
                if let Some(i) = sheet_idx(sheet) {
                    scope.add_sheet(
                        i,
                        S_TABLES | S_CELLS | S_FORMATS | S_LINKS | S_FILTER,
                        Some(vec![header_row(*range)]),
                    );
                } else {
                    *scope = UndoScope::all();
                }
            }

            // --- Restore: capture ONLY the exact fields/ranges named in `restore` ---
            Op::Restore(restore) => {
                if !restore.drop.is_empty()
                    || !restore.put.is_empty()
                    || restore.order.is_some()
                    || restore.xlsx_default_font.is_some()
                {
                    *scope = UndoScope::all();
                    return;
                }
                if restore.names.is_some() {
                    scope.add_book(BOOK_NAMES);
                }
                if !restore.links.is_empty() || !restore.unlinks.is_empty() {
                    scope.add_book(BOOK_LINKS);
                }
                if restore.calculation_mode.is_some() {
                    scope.add_book(BOOK_MODE);
                }
                if restore.structure_protected.is_some() || restore.structure_password.is_some() {
                    scope.add_book(BOOK_PROTECTION);
                }
                for part in &restore.sheets {
                    let Some(i) = sheet_idx(&part.sheet) else {
                        *scope = UndoScope::all();
                        return;
                    };
                    let (mask, ranges) = restore_parts_scope(&part.parts);
                    scope.add_sheet(i, mask, Some(ranges));
                }
            }

            // Truly global ops: ReplaceWorkbook, RemoveSheet, RenameSheet, MoveRange,
            // SetSheetSize, RenameTable, RemoveTable, ResizeTable, SetTableColumn,
            // SetTableHeader, DeleteTableRows, DeleteTableColumns, etc.
            _ => {
                *scope = UndoScope::all();
            }
        }
    }

    /// Keeps only what `scope` names.
    fn keep(&self, scope: &UndoScope) -> Before {
        let ids = (scope.all || (scope.book_mask & BOOK_SHEETS) != 0)
            .then(|| self.sheets.iter().map(|s| s.id.clone()).collect());
        let sheets = if scope.all {
            self.sheets
                .iter()
                .map(|s| capture_sheet(s, S_ALL, None))
                .collect()
        } else {
            scope
                .sheets
                .iter()
                .map(|ss| {
                    let area = ss.ranges.as_deref().map(undo_areas);
                    capture_sheet(&self.sheets[ss.index], ss.mask, area)
                })
                .collect()
        };
        Before {
            all: scope.all,
            ids,
            sheets,
            styles: (scope.all || (scope.book_mask & BOOK_STYLES_REPLACED) != 0)
                .then(|| self.styles.clone()),
            names: (scope.all || (scope.book_mask & BOOK_NAMES) != 0).then(|| self.defined_names()),
            links: (scope.all || (scope.book_mask & BOOK_LINKS) != 0)
                .then(|| self.formulas.links.clone()),
            mode: (scope.all || (scope.book_mask & BOOK_MODE) != 0)
                .then(|| self.calculation_mode()),
            xlsx_default_font: (scope.all || (scope.book_mask & BOOK_DEFAULT_FONT) != 0)
                .then(|| self.xlsx_default_font.clone()),
            structure_protected: (scope.all || (scope.book_mask & BOOK_PROTECTION) != 0)
                .then(|| (self.structure_protected, self.structure_password.clone())),
        }
    }

    /// What differs now from what was kept, as the restore that puts it back.
    #[allow(clippy::too_many_lines)]
    fn since(&self, before: &Before) -> (Restore, Changed) {
        let mut restore = Restore::default();
        let mut changed = Changed::default();
        let was_styles = before.styles.as_ref().unwrap_or(&self.styles);

        if before.all {
            let before_ids = before.ids.as_deref().unwrap_or(&[]);
            for sheet in &self.sheets {
                if !before_ids.contains(&sheet.id) {
                    restore.drop.push(sheet.id.clone());
                    changed.sheets = true;
                }
            }
            for (at, was) in (0_u32..).zip(&before.sheets) {
                match self.sheets.iter().find(|s| s.id == was.id) {
                    None => {
                        restore.put.push(SheetPut {
                            id: was.id.clone(),
                            at,
                            parts: whole_from_before(was, was_styles),
                        });
                        changed.sheets = true;
                    }
                    Some(now) => {
                        let parts = sheet_diff(was, now, was_styles, &self.styles);
                        note(&mut changed, &was.id, &parts);
                        if !parts.is_empty() {
                            restore.sheets.push(SheetRestore {
                                sheet: was.id.clone(),
                                parts,
                            });
                        }
                    }
                }
            }
        } else {
            if let Some(before_ids) = &before.ids {
                for sheet in &self.sheets {
                    if !before_ids.contains(&sheet.id) {
                        restore.drop.push(sheet.id.clone());
                        changed.sheets = true;
                    }
                }
            }
            for was in &before.sheets {
                let Some(now) = self.sheets.iter().find(|s| s.id == was.id) else {
                    debug_assert!(false, "a scoped change removed a sheet");
                    continue;
                };
                let parts = sheet_diff(was, now, was_styles, &self.styles);
                note(&mut changed, &was.id, &parts);
                if !parts.is_empty() {
                    restore.sheets.push(SheetRestore {
                        sheet: was.id.clone(),
                        parts,
                    });
                }
            }
        }

        if let Some(before_ids) = &before.ids {
            let ids: Vec<String> = self.sheets.iter().map(|s| s.id.clone()).collect();
            if ids != *before_ids {
                restore.order = Some(before_ids.clone());
                changed.sheets = true;
            }
        }
        if let Some(before_names) = &before.names
            && self.defined_names() != *before_names
        {
            restore.names = Some(before_names.clone());
            changed.workbook = true;
        }
        if let Some((was_prot, was_pass)) = &before.structure_protected
            && (self.structure_protected != *was_prot || self.structure_password != *was_pass)
        {
            restore.structure_password.clone_from(was_pass);
            restore.structure_protected = Some(*was_prot);
            changed.workbook = true;
        }
        if let Some(before_links) = &before.links
            && !std::rc::Rc::ptr_eq(&self.formulas.links, before_links)
            && *self.formulas.links != **before_links
        {
            for (key, was) in before_links.iter() {
                if self.formulas.links.get(key) != Some(was) {
                    restore.links.push(was.clone());
                }
            }
            for key in self.formulas.links.keys() {
                if !before_links.contains_key(key) {
                    restore.unlinks.push(crate::LinkPlace {
                        part: key.0.clone(),
                        anchor: key.1.clone(),
                    });
                }
            }
            changed.workbook = true;
        }
        if let Some(before_mode) = before.mode
            && self.calculation_mode() != before_mode
        {
            restore.calculation_mode = Some(before_mode);
            changed.workbook = true;
        }
        if let Some(before_font) = &before.xlsx_default_font
            && self.xlsx_default_font != *before_font
        {
            restore.xlsx_default_font = Some(before_font.clone());
            changed.workbook = true;
        }
        for put in &restore.put {
            changed.sheet(&put.id).all = true;
        }
        for id in &restore.drop {
            changed.sheet(id).all = true;
        }
        (restore, changed)
    }
}

fn header_row(range: Range) -> Range {
    Range {
        end_row: range.start_row,
        ..range
    }
}

fn restore_parts_scope(parts: &SheetParts) -> (u32, Vec<Range>) {
    let mut mask = 0_u32;
    if parts.name.is_some() || parts.color.is_some() || parts.hidden.is_some() {
        mask |= S_META;
    }
    if parts.protection.is_some() {
        mask |= S_PROTECTION;
    }
    if parts.cells.is_some() {
        mask |= S_CELLS | S_LINKS;
    }
    if parts.cached.is_some() {
        mask |= S_CACHED;
    }
    if parts.formats.is_some() {
        mask |= S_FORMATS;
    }
    if parts.horizontal.is_some() || parts.vertical.is_some() {
        mask |= S_BORDERS;
    }
    if parts.validation.is_some() {
        mask |= S_VALIDATION;
    }
    if parts.links.is_some() {
        mask |= S_LINKS;
    }
    if parts.notes.is_some() {
        mask |= S_NOTES;
    }
    if parts.merges.is_some() {
        mask |= S_MERGES;
    }
    if parts.rows.is_some() {
        mask |= S_ROWS;
    }
    if parts.columns.is_some() {
        mask |= S_COLS;
    }
    if parts.view.is_some() {
        mask |= S_VIEW;
    }
    if parts.page_layout.is_some() {
        mask |= S_PAGE_LAYOUT;
    }
    if parts.outlines.is_some() {
        mask |= S_OUTLINES;
    }
    if parts.comments.is_some() {
        mask |= S_COMMENTS;
    }
    if parts.conditional_rules.is_some() {
        mask |= S_CONDITIONAL;
    }
    if parts.filter.is_some() {
        mask |= S_FILTER;
    }
    if parts.tables.is_some() {
        mask |= S_TABLES;
    }
    if parts.charts.is_some() {
        mask |= S_CHARTS;
    }
    if parts.drawings.is_some() {
        mask |= S_DRAWINGS;
    }
    if parts.pivots.is_some() {
        mask |= S_PIVOTS;
    }
    if parts.slicers.is_some() {
        mask |= S_SLICERS;
    }
    (mask, cells_of(parts))
}

/// Captures ONLY the fields of `sheet` included in `mask`, scoped to `areas` for cell/region maps.
fn capture_sheet(sheet: &Sheet, mask: u32, areas: Option<Vec<Range>>) -> SheetBefore {
    let area = areas.as_deref();
    let has = |bit: u32| (mask & bit) != 0;
    let objects = &sheet.objects;

    let cells = if has(S_CELLS) {
        Some(match area {
            None => sheet.cells.clone(),
            Some(area) => {
                let mut store = CellStore::new();
                for (at, input) in sheet.cells.extract_areas(area) {
                    store.push_sorted(at, &input);
                }
                store.finish_bulk_load();
                store
            }
        })
    } else {
        None
    };

    // `sheet.cached` is empty on almost every workbook. When non-empty and we only captured
    // `S_CELLS` in `area`, only clone `sheet.cached` if it actually has an entry in `area`!
    let need_cached = has(S_CACHED)
        || (has(S_CELLS)
            && !sheet.cached.is_empty()
            && area.is_none_or(|a| has_any_in(&sheet.cached, a)));
    let cached = need_cached.then(|| sheet.cached.clone());

    let formats = has(S_FORMATS).then(|| match area {
        None => sheet.formats.as_slice().to_vec(),
        Some(a) => sheet.formats.touching(a),
    });
    let horizontal = has(S_BORDERS).then(|| match area {
        None => sheet.horizontal.as_slice().to_vec(),
        Some(a) => sheet.horizontal.touching(a),
    });
    let vertical = has(S_BORDERS).then(|| match area {
        None => sheet.vertical.as_slice().to_vec(),
        Some(a) => sheet.vertical.touching(a),
    });
    let validation = has(S_VALIDATION).then(|| match area {
        None => sheet.validation.as_slice().to_vec(),
        Some(a) => sheet.validation.touching(a),
    });
    let links = has(S_LINKS).then(|| match area {
        None => objects.links.clone(),
        Some(a) => within(&objects.links, a),
    });
    let notes = has(S_NOTES).then(|| match area {
        None => objects.notes.clone(),
        Some(a) => within(&objects.notes, a),
    });

    SheetBefore {
        id: sheet.id.clone(),
        mask: if need_cached { mask | S_CACHED } else { mask },
        areas: if (mask & S_SCOPED_FIELDS) != 0 {
            areas
        } else {
            None
        },
        meta: has(S_META).then(|| (sheet.name.clone(), sheet.color.clone(), sheet.hidden)),
        protection: has(S_PROTECTION).then(|| sheet.protection.clone()),
        cells,
        cached,
        formats,
        horizontal,
        vertical,
        validation,
        links,
        notes,
        merges: has(S_MERGES).then(|| sheet.merges.clone()),
        rows: has(S_ROWS).then(|| sheet.rows.clone()),
        columns: has(S_COLS).then(|| sheet.columns.clone()),
        view: has(S_VIEW).then_some(sheet.view),
        page_layout: has(S_PAGE_LAYOUT).then(|| sheet.page_layout.clone()),
        outlines: has(S_OUTLINES).then(|| sheet.outlines.clone()),
        comments: has(S_COMMENTS).then(|| objects.comments.clone()),
        conditional_rules: has(S_CONDITIONAL).then(|| objects.conditional_rules.clone()),
        filter: has(S_FILTER).then(|| objects.filter.clone()),
        tables: has(S_TABLES).then(|| objects.tables.clone()),
        charts: has(S_CHARTS).then(|| objects.charts.clone()),
        drawings: has(S_DRAWINGS).then(|| objects.insert.drawings.clone()),
        pivots: has(S_PIVOTS).then(|| objects.insert.pivots.clone()),
        slicers: has(S_SLICERS).then(|| objects.insert.slicers.clone()),
    }
}

/// The parts of a change as one: their reverses, last first, and all they changed.
pub(crate) fn joined(mut parts: Vec<Applied>) -> Applied {
    if parts.len() == 1 {
        return parts.pop().expect("one part");
    }
    let mut all = Applied::default();
    for applied in parts.into_iter().rev() {
        all.reverse.extend(applied.reverse);
        all.changed.merge(applied.changed);
    }
    all
}

pub(crate) fn reverse_of(restore: Restore) -> Vec<Op> {
    if restore == Restore::default() {
        Vec::new()
    } else {
        vec![Op::Restore(Box::new(restore))]
    }
}

fn regions<T>(restore: Option<&RegionsRestore<T>>, include: &mut impl FnMut(Range)) {
    if let Some(restore) = restore {
        restore.removed.iter().copied().for_each(&mut *include);
        restore.added.iter().for_each(|r| include(r.range));
    }
}

/// The cells a restore puts back into a sheet, as ranges: those its cell-by-cell parts name.
fn cells_of(parts: &SheetParts) -> Vec<Range> {
    let mut ranges = Vec::new();
    let mut cells: Option<Range> = None;
    let mut include = |range: Range| {
        cells = Some(cells.map_or(range, |c| around(c, range)));
    };
    for cell in parts.cells.iter().flatten() {
        include(single(cell.row, cell.col));
    }
    for cell in parts.links.iter().chain(&parts.notes).flatten() {
        include(single(cell.row, cell.col));
    }
    regions(parts.formats.as_ref(), &mut include);
    regions(parts.horizontal.as_ref(), &mut include);
    regions(parts.vertical.as_ref(), &mut include);
    regions(parts.validation.as_ref(), &mut include);
    ranges.extend(cells);
    ranges
}

/// Notes in `changed` what a sheet's restore puts back.
fn note(changed: &mut Changed, sheet: &str, parts: &SheetParts) {
    if parts.is_empty() {
        return;
    }
    if parts.name.is_some() || parts.color.is_some() || parts.hidden.is_some() {
        changed.sheets = true;
    }
    let cells = cells_of(parts).into_iter().reduce(around);
    let layout = parts.view.is_some()
        || parts.merges.is_some()
        || parts.rows.is_some()
        || parts.columns.is_some();
    let mut kinds = Vec::new();
    let mut kind = |given: bool, name: &str| {
        if given {
            kinds.push(name.to_owned());
        }
    };
    kind(parts.protection.is_some(), "protection");
    kind(parts.page_layout.is_some(), "pageLayout");
    kind(parts.outlines.is_some(), "outlines");
    kind(parts.comments.is_some(), "comments");
    kind(parts.conditional_rules.is_some(), "conditionalRules");
    kind(parts.filter.is_some(), "filter");
    kind(parts.tables.is_some(), "tables");
    kind(parts.charts.is_some(), "charts");
    kind(parts.drawings.is_some(), "drawings");
    kind(parts.pivots.is_some(), "pivots");
    kind(parts.slicers.is_some(), "slicers");
    changed.merge(Changed {
        on: vec![SheetChange {
            sheet: sheet.to_owned(),
            all: false,
            cells,
            layout,
            parts: kinds,
        }],
        ..Changed::default()
    });
}

fn has_any_in<T>(map: &BTreeMap<CellRef, T>, area: &[Range]) -> bool {
    for range in area {
        let first = CellRef {
            row: range.start_row,
            col: 0,
        };
        let last = CellRef {
            row: range.end_row,
            col: u32::MAX,
        };
        if map.range(first..=last).any(|(&at, _)| range.has(at)) {
            return true;
        }
    }
    false
}

/// The entries of a map of cells within the area, in order.
fn within<T: Clone>(map: &BTreeMap<CellRef, T>, area: &[Range]) -> BTreeMap<CellRef, T> {
    let mut found = BTreeMap::new();
    if map.is_empty() {
        return found;
    }
    for range in area {
        let first = CellRef {
            row: range.start_row,
            col: 0,
        };
        let last = CellRef {
            row: range.end_row,
            col: u32::MAX,
        };
        for (at, value) in map.range(first..=last) {
            if range.has(*at) {
                found.insert(*at, value.clone());
            }
        }
    }
    found
}

/// How two maps of cells differ: each cell whose entry changed, with what it was.
fn map_diff<'a, T: Clone + PartialEq + 'a>(
    was: impl Iterator<Item = (&'a CellRef, &'a T)>,
    now: impl Iterator<Item = (&'a CellRef, &'a T)>,
) -> Vec<(CellRef, Option<T>)> {
    let mut changes = Vec::new();
    let mut was = was.peekable();
    let mut now = now.peekable();
    loop {
        match (was.peek(), now.peek()) {
            (None, None) => break,
            (Some(&(at, value)), None) => {
                changes.push((*at, Some(value.clone())));
                was.next();
            }
            (None, Some(&(at, _))) => {
                changes.push((*at, None));
                now.next();
            }
            (Some(&(a, value)), Some(&(b, current))) => match a.cmp(b) {
                std::cmp::Ordering::Less => {
                    changes.push((*a, Some(value.clone())));
                    was.next();
                }
                std::cmp::Ordering::Greater => {
                    changes.push((*b, None));
                    now.next();
                }
                std::cmp::Ordering::Equal => {
                    if value != current {
                        changes.push((*a, Some(value.clone())));
                    }
                    was.next();
                    now.next();
                }
            },
        }
    }
    changes
}

fn cells_diff<T: Clone + PartialEq>(
    was: &BTreeMap<CellRef, T>,
    now: &BTreeMap<CellRef, T>,
    area: Option<&[Range]>,
) -> Vec<(CellRef, Option<T>)> {
    if was.is_empty() && now.is_empty() {
        return Vec::new();
    }
    match area {
        None => map_diff(was.iter(), now.iter()),
        Some(area) => {
            let current = within(now, area);
            map_diff(was.iter(), current.iter())
        }
    }
}

/// How two sorted lists of rectangles differ, as the restore that puts the first back.
fn regions_diff<T: Clone + PartialEq>(
    was: &[Region<T>],
    now: &[Region<T>],
    area: Option<&[Range]>,
) -> Option<RegionsRestore<T>> {
    if was.is_empty() && now.is_empty() {
        return None;
    }
    let near =
        |r: &&Region<T>| area.is_none_or(|a| a.iter().any(|x| x.intersection(r.range).is_some()));
    let mut was = was.iter().filter(near).peekable();
    let mut now = now.iter().filter(near).peekable();
    let mut removed = Vec::new();
    let mut added = Vec::new();
    loop {
        match (was.peek(), now.peek()) {
            (None, None) => break,
            (Some(a), None) => {
                added.push((*a).clone());
                was.next();
            }
            (None, Some(b)) => {
                removed.push(b.range);
                now.next();
            }
            (Some(a), Some(b)) => match a.range.cmp(&b.range) {
                std::cmp::Ordering::Less => {
                    added.push((*a).clone());
                    was.next();
                }
                std::cmp::Ordering::Greater => {
                    removed.push(b.range);
                    now.next();
                }
                std::cmp::Ordering::Equal => {
                    if a.value != b.value {
                        added.push((*a).clone());
                        removed.push(b.range);
                    }
                    was.next();
                    now.next();
                }
            },
        }
    }
    (!removed.is_empty() || !added.is_empty()).then_some(RegionsRestore { removed, added })
}

/// How two lists of objects with IDs differ, as the restore that puts the first back.
fn list_diff<T: Identified + Clone + PartialEq>(was: &[T], now: &[T]) -> Option<ListRestore<T>> {
    if was == now {
        return None;
    }
    let items = was
        .iter()
        .filter(|old| !now.iter().any(|new| new.id() == old.id() && new == *old))
        .cloned()
        .collect();
    Some(ListRestore {
        order: was.iter().map(|item| item.id().to_owned()).collect(),
        items,
    })
}

fn store_diff(
    was: &CellStore,
    now: &CellStore,
    area: Option<&[Range]>,
) -> Vec<(CellRef, Option<String>)> {
    let mut changes = Vec::new();
    match area {
        None => {
            let mut a = was.iter().peekable();
            let mut b = now.iter().peekable();
            let mut buf_a = [0u8; 32];
            let mut buf_b = [0u8; 32];
            loop {
                match (a.peek(), b.peek()) {
                    (None, None) => break,
                    (Some(&(at, val)), None) => {
                        changes.push((at, Some(was.input_string(val))));
                        a.next();
                    }
                    (None, Some(&(at, _))) => {
                        changes.push((at, None));
                        b.next();
                    }
                    (Some(&(at_a, val_a)), Some(&(at_b, val_b))) => match at_a.cmp(&at_b) {
                        std::cmp::Ordering::Less => {
                            changes.push((at_a, Some(was.input_string(val_a))));
                            a.next();
                        }
                        std::cmp::Ordering::Greater => {
                            changes.push((at_b, None));
                            b.next();
                        }
                        std::cmp::Ordering::Equal => {
                            let sa = was.format_val(val_a, &mut buf_a);
                            let sb = now.format_val(val_b, &mut buf_b);
                            if sa != sb {
                                changes.push((at_a, Some(sa.to_owned())));
                            }
                            a.next();
                            b.next();
                        }
                    },
                }
            }
        }
        Some(area) => {
            let current = now.extract_areas(area);
            let mut a = was.iter().peekable();
            let mut b = current.iter().peekable();
            let mut buf_a = [0u8; 32];
            loop {
                match (a.peek(), b.peek()) {
                    (None, None) => break,
                    (Some(&(at, val)), None) => {
                        changes.push((at, Some(was.input_string(val))));
                        a.next();
                    }
                    (None, Some(&(&at, _))) => {
                        changes.push((at, None));
                        b.next();
                    }
                    (Some(&(at_a, val_a)), Some(&(&at_b, sb))) => match at_a.cmp(&at_b) {
                        std::cmp::Ordering::Less => {
                            changes.push((at_a, Some(was.input_string(val_a))));
                            a.next();
                        }
                        std::cmp::Ordering::Greater => {
                            changes.push((at_b, None));
                            b.next();
                        }
                        std::cmp::Ordering::Equal => {
                            let sa = was.format_val(val_a, &mut buf_a);
                            if sa != sb.as_str() {
                                changes.push((at_a, Some(sa.to_owned())));
                            }
                            a.next();
                            b.next();
                        }
                    },
                }
            }
        }
    }
    changes
}

fn inputs(changes: Vec<(CellRef, Option<String>)>) -> Option<Vec<CellInput>> {
    (!changes.is_empty()).then(|| {
        changes
            .into_iter()
            .map(|(at, input)| CellInput {
                row: at.row,
                col: at.col,
                input,
            })
            .collect()
    })
}

fn texts(changes: Vec<(CellRef, Option<String>)>) -> Option<Vec<CellText>> {
    (!changes.is_empty()).then(|| {
        changes
            .into_iter()
            .map(|(at, text)| CellText {
                row: at.row,
                col: at.col,
                text,
                author: None,
            })
            .collect()
    })
}

fn notes(changes: Vec<(CellRef, Option<crate::home::NoteContent>)>) -> Option<Vec<CellText>> {
    (!changes.is_empty()).then(|| {
        changes
            .into_iter()
            .map(|(at, note)| {
                let (text, author) =
                    note.map_or((None, None), |note| (Some(note.text), note.author));
                CellText {
                    row: at.row,
                    col: at.col,
                    text,
                    author,
                }
            })
            .collect()
    })
}

/// How two sorted lists of style-ID rectangles differ across potentially distinct `StyleTable`s.
fn format_regions_diff(
    was: &[Region<StyleId>],
    was_styles: &StyleTable,
    now: &[Region<StyleId>],
    now_styles: &StyleTable,
    area: Option<&[Range]>,
) -> Option<RegionsRestore<crate::CellFormat>> {
    if was.is_empty() && now.is_empty() {
        return None;
    }
    let same_table = std::ptr::eq(was_styles, now_styles);
    let near = |r: &&Region<StyleId>| {
        area.is_none_or(|a| a.iter().any(|x| x.intersection(r.range).is_some()))
    };
    let mut was = was.iter().filter(near).peekable();
    let mut now = now.iter().filter(near).peekable();
    let mut removed = Vec::new();
    let mut added = Vec::new();
    loop {
        match (was.peek(), now.peek()) {
            (None, None) => break,
            (Some(a), None) => {
                added.push(Region {
                    range: a.range,
                    value: was_styles.get(a.value).clone(),
                });
                was.next();
            }
            (None, Some(b)) => {
                removed.push(b.range);
                now.next();
            }
            (Some(a), Some(b)) => match a.range.cmp(&b.range) {
                std::cmp::Ordering::Less => {
                    added.push(Region {
                        range: a.range,
                        value: was_styles.get(a.value).clone(),
                    });
                    was.next();
                }
                std::cmp::Ordering::Greater => {
                    removed.push(b.range);
                    now.next();
                }
                std::cmp::Ordering::Equal => {
                    let same = (same_table && a.value == b.value)
                        || std::sync::Arc::ptr_eq(
                            was_styles.get_arc(a.value),
                            now_styles.get_arc(b.value),
                        )
                        || was_styles.get(a.value) == now_styles.get(b.value);
                    if !same {
                        added.push(Region {
                            range: a.range,
                            value: was_styles.get(a.value).clone(),
                        });
                        removed.push(b.range);
                    }
                    was.next();
                    now.next();
                }
            },
        }
    }
    (!removed.is_empty() || !added.is_empty()).then_some(RegionsRestore { removed, added })
}

/// Diffs ONLY the captured fields of `was` against `now`.
#[allow(clippy::too_many_lines)]
fn sheet_diff(
    was: &SheetBefore,
    now: &Sheet,
    was_styles: &StyleTable,
    now_styles: &StyleTable,
) -> SheetParts {
    let area = was.areas.as_deref();
    let b = &now.objects;
    let (name, color, hidden) = match &was.meta {
        Some((w_name, w_color, w_hidden)) => (
            (*w_name != now.name).then(|| w_name.clone()),
            (*w_color != now.color).then(|| w_color.clone()),
            (*w_hidden != now.hidden).then_some(*w_hidden),
        ),
        None => (None, None, None),
    };
    SheetParts {
        name,
        color,
        protection: was
            .protection
            .as_ref()
            .filter(|w| **w != now.protection)
            .cloned(),
        hidden,
        cells: was
            .cells
            .as_ref()
            .and_then(|w| inputs(store_diff(w, &now.cells, area))),
        formats: was.formats.as_deref().and_then(|w| {
            format_regions_diff(w, was_styles, now.formats.as_slice(), now_styles, area)
        }),
        horizontal: was
            .horizontal
            .as_deref()
            .and_then(|w| regions_diff(w, now.horizontal.as_slice(), area)),
        vertical: was
            .vertical
            .as_deref()
            .and_then(|w| regions_diff(w, now.vertical.as_slice(), area)),
        validation: was
            .validation
            .as_deref()
            .and_then(|w| regions_diff(w, now.validation.as_slice(), area)),
        merges: was.merges.as_ref().filter(|w| **w != now.merges).cloned(),
        rows: was
            .rows
            .as_ref()
            .filter(|w| **w != now.rows)
            .map(crate::layout::Axis::state),
        columns: was
            .columns
            .as_ref()
            .filter(|w| **w != now.columns)
            .map(crate::layout::Axis::state),
        cached: was.cached.as_ref().and_then(|w| {
            (*w != now.cached).then(|| {
                w.iter()
                    .map(|(&at, value)| crate::restore::CachedCell {
                        at,
                        value: value.clone(),
                    })
                    .collect()
            })
        }),
        view: was.view.filter(|w| *w != now.view),
        page_layout: was
            .page_layout
            .as_ref()
            .filter(|w| **w != now.page_layout)
            .cloned(),
        outlines: was
            .outlines
            .as_ref()
            .filter(|w| **w != now.outlines)
            .cloned(),
        links: was
            .links
            .as_ref()
            .and_then(|w| texts(cells_diff(w, &b.links, area))),
        notes: was
            .notes
            .as_ref()
            .and_then(|w| notes(cells_diff(w, &b.notes, area))),
        comments: was
            .comments
            .as_deref()
            .and_then(|w| list_diff(w, &b.comments)),
        conditional_rules: was
            .conditional_rules
            .as_deref()
            .and_then(|w| list_diff(w, &b.conditional_rules)),
        filter: was.filter.as_ref().filter(|w| **w != b.filter).cloned(),
        tables: was.tables.as_deref().and_then(|w| list_diff(w, &b.tables)),
        charts: was.charts.as_deref().and_then(|w| list_diff(w, &b.charts)),
        drawings: was
            .drawings
            .as_deref()
            .and_then(|w| list_diff(w, &b.insert.drawings)),
        pivots: was
            .pivots
            .as_deref()
            .and_then(|w| list_diff(w, &b.insert.pivots)),
        slicers: was
            .slicers
            .as_deref()
            .and_then(|w| list_diff(w, &b.insert.slicers)),
    }
}

/// All of a captured sheet, as the parts that put it back whole.
fn whole_from_before(was: &SheetBefore, styles: &StyleTable) -> SheetParts {
    let empty = Sheet::new(was.id.clone(), String::new());
    let mut parts = sheet_diff(was, &empty, styles, styles);
    if let Some((name, _, hidden)) = &was.meta {
        parts.name = Some(name.clone());
        parts.hidden = Some(*hidden);
    }
    parts
}
