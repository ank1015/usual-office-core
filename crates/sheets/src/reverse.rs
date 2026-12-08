//! What applying a change gives back: the operations that reverse it, and what it changed.
//!
//! The reverse is made by the engine, for every operation, in one of two ways:
//!
//! - **What was there, put back.** Before the change, the parts of the workbook it may touch
//!   are kept (the cells of its ranges, for the edits made most, typing among them; the whole
//!   workbook for the rest); after it, they are compared with what is there now, and what
//!   differs is a [`Restore`] of only that: the inputs of the cells it changed, the format
//!   rectangles it replaced, the tables or charts it altered (by ID), a sheet it removed.
//! - **The opposite operation**, for rows, columns and cells inserted or deleted, whose
//!   restore would hold every cell they moved: `DeleteRows` reverses `InsertRows`, and the
//!   other way round, followed by a `Restore` of what the opposite does not bring back (the
//!   deleted cells, formulas that became `#REF!`, a border the deletion joined).
//!
//! Either way, applying the reverse gives back the same file (`tests/reverse.rs` checks it for
//! every operation, and the `verify-reverse` feature, on in the engine's own tests, checks it
//! after every operation they apply).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::objects::Objects;
use crate::range::Region;
use crate::restore::{
    CellInput, CellText, Identified, ListRestore, RegionsRestore, Restore, SheetParts, SheetPut,
    SheetRestore,
};
use crate::sheet::Sheet;
use crate::{
    CalculationMode, CellRef, DefinedName, DeleteShift, Error, InsertShift, Op, Range, Workbook,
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

/// What part of the workbook a change may touch, kept before it.
pub(crate) enum Scope {
    /// Anything.
    All,
    /// Only these cells of these sheets (by index), and the sheets' other parts but their
    /// cells' inputs, formats, borders, rules, links and notes elsewhere.
    Cells(Vec<(usize, Vec<Range>)>),
}

/// The workbook (or the part of it in a scope) as it was before a change.
pub(crate) struct Before {
    ids: Vec<String>,
    /// Every sheet, in order, or (for cells) the sheets in the scope with only those cells.
    sheets: Vec<Sheet>,
    /// For cells: the cells kept of each of `sheets`.
    areas: Option<Vec<Vec<Range>>>,
    names: Vec<DefinedName>,
    links: crate::data_links::Links,
    mode: CalculationMode,
    xlsx_default_font: Option<crate::CellFormat>,
    structure_protected: bool,
    structure_password: Option<crate::PasswordHash>,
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
            range: Range {
                start_row: at.row,
                start_col: at.col,
                end_row: at
                    .row
                    .checked_add(source.range.end_row.checked_sub(source.range.start_row)?)?,
                end_col: at
                    .col
                    .checked_add(source.range.end_col.checked_sub(source.range.start_col)?)?,
            },
            shift: match shift {
                InsertShift::Down => DeleteShift::Up,
                InsertShift::Right => DeleteShift::Left,
            },
        },
        _ => return None,
    })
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
        // Preserve those caches when an earlier operation may need rolling back.
        let cached = (ops.len() > 1
            && (self.formulas.has_volatile()
                || self.calculation_mode() == crate::CalculationMode::Manual))
            .then(|| self.formulas.clone());
        let (trusted, target) = self.access.inverse_prefix(&ops, || self.protection_key());
        let previous = self.access.revision();
        let access = (ops.len() > 1).then(|| self.access.clone());
        let result = self.apply_parts(ops, observe, trusted);
        if let Ok(parts) = &result {
            if self.structure_protected || self.sheets.iter().any(|s| s.protection.enabled) {
                let inverse: Vec<_> = parts
                    .iter()
                    .rev()
                    .flat_map(|p| p.reverse.iter().cloned())
                    .collect();
                let protection = self.protection_key();
                self.access.remember(&inverse, previous, target, protection);
            }
        } else if let Some(access) = access {
            self.access = access;
        }
        if result.is_err()
            && let Some(formulas) = cached
        {
            self.formulas = formulas;
        }
        result
    }

    fn apply_parts(
        &mut self,
        ops: Vec<Op>,
        observe: &mut dyn FnMut(&Workbook, &Applied),
        trusted: usize,
    ) -> Result<Vec<Applied>, Error> {
        if separate_moves(&ops) {
            return match <[Op; 1]>::try_from(ops) {
                Ok([op]) => {
                    if trusted == 0 {
                        self.check_permission(&op)?;
                    }
                    let applied = self.apply_moving(op)?;
                    observe(self, &applied);
                    Ok(vec![applied])
                }
                Err(ops) => self.apply_each(ops, observe, trusted),
            };
        }
        let mut scope = Scope::Cells(Vec::new());
        for op in &ops {
            scope = self.widen(scope, op);
        }
        let before = self.keep(&scope);
        for (i, op) in ops.into_iter().enumerate() {
            let allowed = if i < trusted {
                Ok(())
            } else {
                self.check_permission(&op)
            };
            if let Err(error) = allowed.and_then(|()| self.apply_op(op)) {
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
        trusted: usize,
    ) -> Result<Vec<Applied>, Error> {
        let mut done: Vec<Applied> = Vec::new();
        for (i, op) in ops.into_iter().enumerate() {
            match self.apply_parts(vec![op], observe, usize::from(i < trusted)) {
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
    /// restore of what that does not bring back, found by applying it to a copy.
    fn apply_moving(&mut self, op: Op) -> Result<Applied, Error> {
        let Some(back) = opposite(&op) else {
            return self.apply_each(vec![op], &mut |_, _| {}, 0).map(joined);
        };
        let before = self.keep(&Scope::All);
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
        // Moving cells rewrites formulas on any sheet, and moves everything on its own.
        let mut changed = Changed::default();
        for sheet in &self.sheets {
            changed.sheet(&sheet.id).all = true;
        }
        changed.workbook = before.names != self.defined_names();
        Ok(Applied { reverse, changed })
    }

    /// A copy of the workbook's sheets and names that works nothing out: to try an operation
    /// on, to see what it leaves.
    pub(crate) fn shadow(&self) -> Workbook {
        Workbook {
            sheets: self.sheets.clone(),
            formulas: self.formulas.shadow(),
            xlsx_default_font: self.xlsx_default_font.clone(),
            theme: self.theme.clone(),
            access: self.access.clone(),
            assets: self.assets.clone(),
            structure_protected: self.structure_protected,
            structure_password: self.structure_password.clone(),
        }
    }

    /// The scope, widened to what an operation may touch.
    pub(crate) fn widen(&self, scope: Scope, op: &Op) -> Scope {
        let Scope::Cells(mut areas) = scope else {
            return Scope::All;
        };
        let mut add = |sheet: &str, ranges: Vec<Range>| -> bool {
            let Ok(index) = self.sheet_index(sheet) else {
                return false;
            };
            match areas.iter_mut().find(|(i, _)| *i == index) {
                Some((_, kept)) => kept.extend(ranges),
                None => areas.push((index, ranges)),
            }
            true
        };
        let fits = match op {
            Op::SetDataLink { .. } | Op::RemoveDataLink { .. } => true,
            Op::SetCell {
                sheet, row, col, ..
            } => {
                // A table's header cell names its column: formulas anywhere follow the name.
                let header = self.sheet_index(sheet).is_ok_and(|index| {
                    !self
                        .header_names_at(
                            index,
                            CellRef {
                                row: *row,
                                col: *col,
                            },
                        )
                        .is_empty()
                });
                !header && add(sheet, vec![single(*row, *col)])
            }
            Op::SetNote {
                sheet, row, col, ..
            } => add(sheet, vec![single(*row, *col)]),
            Op::ClearCells { sheet, ranges } | Op::ClearSelection { sheet, ranges, .. } => {
                add(sheet, ranges.clone())
            }
            Op::SetFormat { sheet, range, .. }
            | Op::ClearFormat { sheet, range }
            | Op::SetBorders { sheet, range, .. } => add(sheet, vec![*range]),
            Op::Restore(restore) => {
                restore.drop.is_empty()
                    && restore.put.is_empty()
                    && restore.order.is_none()
                    && restore.names.is_none()
                    && restore.calculation_mode.is_none()
                    && restore
                        .sheets
                        .iter()
                        .all(|part| add(&part.sheet, cells_of(&part.parts)))
            }
            _ => false,
        };
        if fits {
            Scope::Cells(areas)
        } else {
            Scope::All
        }
    }

    /// Keeps what a scope holds.
    pub(crate) fn keep(&self, scope: &Scope) -> Before {
        let ids = self.sheets.iter().map(|s| s.id.clone()).collect();
        let (sheets, areas) = match scope {
            Scope::All => (self.sheets.clone(), None),
            Scope::Cells(areas) => {
                let mut sheets = Vec::new();
                let mut kept = Vec::new();
                for (index, ranges) in areas {
                    let area = undo_areas(ranges);
                    sheets.push(partial(&self.sheets[*index], &area));
                    kept.push(area);
                }
                (sheets, Some(kept))
            }
        };
        Before {
            ids,
            sheets,
            areas,
            names: self.defined_names(),
            links: self.formulas.links.clone(),
            mode: self.calculation_mode(),
            xlsx_default_font: self.xlsx_default_font.clone(),
            structure_protected: self.structure_protected,
            structure_password: self.structure_password.clone(),
        }
    }

    /// What differs now from what was kept, as the restore that puts it back.
    #[allow(clippy::too_many_lines)]
    pub(crate) fn since(&self, before: &Before) -> (Restore, Changed) {
        let mut restore = Restore::default();
        let mut changed = Changed::default();
        let ids: Vec<String> = self.sheets.iter().map(|s| s.id.clone()).collect();
        match &before.areas {
            None => {
                for sheet in &self.sheets {
                    if !before.ids.contains(&sheet.id) {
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
                                parts: whole(was),
                            });
                            changed.sheets = true;
                        }
                        Some(now) => {
                            let parts = sheet_diff(was, now, None);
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
            }
            Some(areas) => {
                for (was, area) in before.sheets.iter().zip(areas) {
                    let Some(now) = self.sheets.iter().find(|s| s.id == was.id) else {
                        debug_assert!(false, "a change kept by its cells removed a sheet");
                        continue;
                    };
                    let parts = sheet_diff(was, now, Some(area));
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
        if ids != before.ids {
            restore.order = Some(before.ids.clone());
            changed.sheets = true;
        }
        if self.defined_names() != before.names {
            restore.names = Some(before.names.clone());
            changed.workbook = true;
        }
        if self.structure_protected != before.structure_protected
            || self.structure_password != before.structure_password
        {
            restore
                .structure_password
                .clone_from(&before.structure_password);
            restore.structure_protected = Some(before.structure_protected);
            changed.workbook = true;
        }
        if !std::rc::Rc::ptr_eq(&self.formulas.links, &before.links)
            && *self.formulas.links != *before.links
        {
            for (key, was) in before.links.iter() {
                if self.formulas.links.get(key) != Some(was) {
                    restore.links.push(was.clone());
                }
            }
            for key in self.formulas.links.keys() {
                if !before.links.contains_key(key) {
                    restore.unlinks.push(crate::LinkPlace {
                        part: key.0.clone(),
                        anchor: key.1.clone(),
                    });
                }
            }
            changed.workbook = true;
        }
        if self.calculation_mode() != before.mode {
            restore.calculation_mode = Some(before.mode);
            changed.workbook = true;
        }
        if self.xlsx_default_font != before.xlsx_default_font {
            restore.xlsx_default_font = Some(before.xlsx_default_font.clone());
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

/// The entries of a map of cells within the area, in order.
fn within<T: Clone>(map: &BTreeMap<CellRef, T>, area: &[Range]) -> BTreeMap<CellRef, T> {
    let mut found = BTreeMap::new();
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

fn touching<T: Clone>(regions: &[Region<T>], area: &[Range]) -> Vec<Region<T>> {
    regions
        .iter()
        .filter(|r| area.iter().any(|a| a.intersection(r.range).is_some()))
        .cloned()
        .collect()
}

/// A sheet with only the given cells' inputs, formats, borders, rules, links and notes, and
/// all of everything else.
fn partial(sheet: &Sheet, area: &[Range]) -> Sheet {
    let objects = &sheet.objects;
    Sheet {
        id: sheet.id.clone(),
        name: sheet.name.clone(),
        color: sheet.color.clone(),
        hidden: sheet.hidden,
        protection: sheet.protection.clone(),
        cells: within(&sheet.cells, area),
        formats: crate::range::Regions(touching(&sheet.formats.0, area)),
        horizontal: crate::range::Regions(touching(&sheet.horizontal.0, area)),
        vertical: crate::range::Regions(touching(&sheet.vertical.0, area)),
        merges: sheet.merges.clone(),
        rows: sheet.rows.clone(),
        cached: sheet.cached.clone(),
        view: sheet.view,
        page_layout: sheet.page_layout.clone(),
        outlines: sheet.outlines.clone(),
        validation: crate::range::Regions(touching(&sheet.validation.0, area)),
        columns: sheet.columns.clone(),
        objects: Objects {
            links: within(&objects.links, area),
            comments: objects.comments.clone(),
            notes: within(&objects.notes, area),
            conditional_rules: objects.conditional_rules.clone(),
            filter: objects.filter.clone(),
            tables: objects.tables.clone(),
            charts: objects.charts.clone(),
            insert: objects.insert.clone(),
        },
    }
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
    match area {
        None => map_diff(was.iter(), now.iter()),
        Some(area) => {
            let current = within(now, area);
            // The before-image was already clipped to this exact area by partial().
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

/// What a sheet had (`was`) that it has not now, as the parts that put it back. With an area,
/// only its cells are compared there; the rest of `was` is whole.
fn sheet_diff(was: &Sheet, now: &Sheet, area: Option<&[Range]>) -> SheetParts {
    let differs = |a: bool| a;
    let (a, b) = (&was.objects, &now.objects);
    SheetParts {
        name: differs(was.name != now.name).then(|| was.name.clone()),
        color: differs(was.color != now.color).then(|| was.color.clone()),
        protection: (was.protection != now.protection).then(|| was.protection.clone()),
        hidden: differs(was.hidden != now.hidden).then_some(was.hidden),
        cells: inputs(cells_diff(&was.cells, &now.cells, area)),
        formats: regions_diff(&was.formats.0, &now.formats.0, area),
        horizontal: regions_diff(&was.horizontal.0, &now.horizontal.0, area),
        vertical: regions_diff(&was.vertical.0, &now.vertical.0, area),
        validation: regions_diff(&was.validation.0, &now.validation.0, area),
        merges: (was.merges != now.merges).then(|| was.merges.clone()),
        rows: (was.rows != now.rows).then(|| was.rows.state()),
        columns: (was.columns != now.columns).then(|| was.columns.state()),
        cached: (was.cached != now.cached).then(|| {
            was.cached
                .iter()
                .map(|(&at, value)| crate::restore::CachedCell {
                    at,
                    value: value.clone(),
                })
                .collect()
        }),
        view: (was.view != now.view).then_some(was.view),
        page_layout: (was.page_layout != now.page_layout).then(|| was.page_layout.clone()),
        outlines: (was.outlines != now.outlines).then(|| was.outlines.clone()),
        links: texts(cells_diff(&a.links, &b.links, area)),
        notes: notes(cells_diff(&a.notes, &b.notes, area)),
        comments: list_diff(&a.comments, &b.comments),
        conditional_rules: list_diff(&a.conditional_rules, &b.conditional_rules),
        filter: (a.filter != b.filter).then(|| a.filter.clone()),
        tables: list_diff(&a.tables, &b.tables),
        charts: list_diff(&a.charts, &b.charts),
        drawings: list_diff(&a.insert.drawings, &b.insert.drawings),
        pivots: list_diff(&a.insert.pivots, &b.insert.pivots),
        slicers: list_diff(&a.insert.slicers, &b.insert.slicers),
    }
}

/// All of a sheet, as the parts that put it back whole.
fn whole(sheet: &Sheet) -> SheetParts {
    let empty = Sheet::new(sheet.id.clone(), String::new());
    let mut parts = sheet_diff(sheet, &empty, None);
    parts.name = Some(sheet.name.clone());
    parts.hidden = Some(sheet.hidden);
    parts
}
