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
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    /// Applied in order, they put the workbook back as it was. Empty when nothing changed.
    pub reverse: Vec<Op>,
    pub changed: Changed,
}

/// What a change changed in the workbook's file (what formulas give may change elsewhere too).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    /// The list of sheets: one was added, removed, moved, renamed, hidden, shown or coloured.
    pub sheets: bool,
    /// The defined names, the calculation mode or the sites pages may reach.
    pub workbook: bool,
    /// What changed on each sheet that did, in no particular order.
    pub on: Vec<SheetChange>,
}

/// What changed on one sheet.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
    mode: CalculationMode,
    domains: Vec<String>,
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
        if let Some(applied) = self.apply_page_edits(&ops)? {
            observe(self, &applied);
            return Ok(vec![applied]);
        }
        if let Some(applied) = self.apply_doc_edits(&ops)? {
            observe(self, &applied);
            return Ok(vec![applied]);
        }
        if let Some(applied) = self.apply_domains(&ops)? {
            observe(self, &applied);
            return Ok(vec![applied]);
        }
        if ops.iter().any(|op| opposite(op).is_some()) {
            return match <[Op; 1]>::try_from(ops) {
                Ok([op]) => {
                    let applied = self.apply_moving(op)?;
                    observe(self, &applied);
                    Ok(vec![applied])
                }
                Err(ops) => self.apply_each(ops, observe),
            };
        }
        let mut scope = Scope::Cells(Vec::new());
        for op in &ops {
            scope = self.widen(scope, op);
        }
        let before = self.keep(&scope);
        for op in ops {
            if let Err(error) = self.apply_op(op) {
                let (restore, _) = self.since(&before);
                let undone = self.restore(restore);
                debug_assert!(undone.is_ok(), "undoing a refused change: {undone:?}");
                return Err(error);
            }
        }
        let (restore, changed) = self.since(&before);
        let applied = Applied {
            reverse: self.restore_ops(restore),
            changed,
        };
        observe(self, &applied);
        Ok(vec![applied])
    }

    /// Edits to elements of pages, each reversed by the edit that puts back what it changed
    /// (decision 0022), not by its page put back whole: undoing it then changes only that
    /// element, whatever else changed on the page since. `None`, having changed nothing, when
    /// they are not all such edits or one has no such reverse.
    fn apply_page_edits(&mut self, ops: &[Op]) -> Result<Option<Applied>, Error> {
        if ops.is_empty() || !ops.iter().all(|op| crate::page::Edit::of(op).is_some()) {
            return Ok(None);
        }
        let mut reverse = Vec::with_capacity(ops.len());
        let undo = |book: &mut Self, reverse: &[Op]| {
            for op in reverse.iter().rev() {
                let undone = book.apply_op(op.clone());
                debug_assert!(undone.is_ok(), "undoing a refused change: {undone:?}");
            }
        };
        for op in ops {
            let Some(back) = self.page_inverse(op) else {
                undo(self, &reverse);
                return Ok(None);
            };
            if let Err(error) = self.apply_op(op.clone()) {
                undo(self, &reverse);
                return Err(error);
            }
            reverse.push(back);
        }
        let mut changed = Changed::default();
        for op in ops {
            if let Some((sheet, _)) = crate::page::Edit::of(op) {
                changed.sheet(sheet).parts = vec!["page".to_owned()];
            }
        }
        reverse.reverse();
        Ok(Some(Applied { reverse, changed }))
    }

    /// Edits to documents, each reversed by the edits that put back exactly what it changed
    /// (DOCS-MODEL-006), not by its document put back whole: undoing it then changes only that,
    /// whatever else changed in the document since. An edit that changed nothing has no
    /// reverse. `None`, having changed nothing, when they are not all such edits.
    fn apply_doc_edits(&mut self, ops: &[Op]) -> Result<Option<Applied>, Error> {
        if ops.is_empty() || !ops.iter().all(|op| crate::doc::sheet_of(op).is_some()) {
            return Ok(None);
        }
        let mut reverses: Vec<Vec<Op>> = Vec::with_capacity(ops.len());
        let mut changed = Changed::default();
        for op in ops {
            let sheet = crate::doc::sheet_of(op).expect("a document's edit");
            let anchors = |book: &Workbook| {
                book.sheet(sheet)
                    .into_iter()
                    .flat_map(|s| &s.objects.comments)
                    .filter_map(crate::CommentThread::doc_range)
                    .collect::<Vec<_>>()
            };
            let before = anchors(self);
            let back = self.doc_inverse(op);
            match self.edit_doc(op.clone()) {
                Ok(true) => {
                    debug_assert!(back.is_some(), "an edit taken has its reverse: {op:?}");
                    reverses.push(back.unwrap_or_default());
                    let parts = &mut changed.sheet(sheet).parts;
                    if !matches!(op, Op::SetCommentRange { .. })
                        && !parts.iter().any(|s| s == "doc")
                    {
                        parts.push("doc".into());
                    }
                    if before != anchors(self) && !parts.iter().any(|s| s == "comments") {
                        parts.push("comments".into());
                    }
                }
                Ok(false) => {}
                Err(error) => {
                    for op in reverses.into_iter().rev().flatten() {
                        let undone = self.edit_doc(op);
                        debug_assert!(undone.is_ok(), "undoing a refused change: {undone:?}");
                    }
                    return Err(error);
                }
            }
        }
        let reverse = reverses.into_iter().rev().flatten().collect();
        Ok(Some(Applied { reverse, changed }))
    }

    /// Sites allowed and taken out (decision 0023), each reversed by its opposite when it changed
    /// the list: undoing one then leaves the sites others allowed since. `None`, having changed
    /// nothing, when they are not all such.
    fn apply_domains(&mut self, ops: &[Op]) -> Result<Option<Applied>, Error> {
        let is_domain = |op: &Op| matches!(op, Op::AllowDomain { .. } | Op::RemoveDomain { .. });
        if ops.is_empty() || !ops.iter().all(is_domain) {
            return Ok(None);
        }
        let before = self.domains.clone();
        let mut reverse = Vec::new();
        for op in ops {
            let had = self.domains.clone();
            if let Err(error) = self.apply_op(op.clone()) {
                self.set_domains(before);
                return Err(error);
            }
            let added = self.domains.iter().find(|d| !had.contains(d)).cloned();
            let taken = had.into_iter().find(|d| !self.domains.contains(d));
            if let Some(domain) = added {
                reverse.push(Op::RemoveDomain { domain });
            } else if let Some(domain) = taken {
                reverse.push(Op::AllowDomain { domain });
            }
        }
        reverse.reverse();
        let changed = Changed {
            workbook: self.domains != before,
            ..Changed::default()
        };
        Ok(Some(Applied { reverse, changed }))
    }

    /// One operation at a time, each with its own reverse.
    fn apply_each(
        &mut self,
        ops: Vec<Op>,
        observe: &mut dyn FnMut(&Workbook, &Applied),
    ) -> Result<Vec<Applied>, Error> {
        let mut done: Vec<Applied> = Vec::new();
        for op in ops {
            match self.apply_in_parts(vec![op], observe) {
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
            return self.apply_each(vec![op], &mut |_, _| {}).map(joined);
        };
        let before = self.keep(&Scope::All);
        self.apply_op(op)?;
        let mut copy = self.shadow();
        let reverse = if copy.apply_op(back.clone()).is_ok() {
            let (rest, _) = copy.since(&before);
            let mut reverse = vec![back];
            reverse.extend(copy.restore_ops(rest));
            reverse
        } else {
            self.restore_ops(self.since(&before).0)
        };
        // Moving cells rewrites formulas on any sheet, and moves everything on its own.
        let mut changed = Changed::default();
        for sheet in &self.sheets {
            changed.sheet(&sheet.id).all = true;
        }
        changed.workbook = before.names != self.defined_names();
        Ok(Applied { reverse, changed })
    }

    fn restore_ops(&self, mut restore: Restore) -> Vec<Op> {
        let mut links = Vec::new();
        for s in &mut restore.sheets {
            if let Some(before) = &s.parts.doc
                && let Ok(doc) = self.doc_of(&s.sheet)
                && let Some(edits) = doc.restore_sheet_references(&s.sheet, before)
            {
                links.extend(edits);
                s.parts.doc = None;
            }
        }
        restore.sheets.retain(|s| !s.parts.is_empty());
        let mut ops = reverse_of(restore);
        ops.extend(links);
        ops
    }

    /// A copy of the workbook's sheets and names that works nothing out: to try an operation
    /// on, to see what it leaves.
    pub(crate) fn shadow(&self) -> Workbook {
        Workbook {
            sheets: self.sheets.clone(),
            formulas: self.formulas.shadow(),
            domains: self.domains.clone(),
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
                    && restore.domains.is_none()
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
                    let area: Vec<Range> = ranges.iter().copied().map(widened).collect();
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
            mode: self.calculation_mode(),
            domains: self.domains.clone(),
        }
    }

    /// What differs now from what was kept, as the restore that puts it back.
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
        if self.calculation_mode() != before.mode {
            restore.calculation_mode = Some(before.mode);
            changed.workbook = true;
        }
        if self.domains != before.domains {
            restore.domains = Some(before.domains.clone());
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
    let layout = parts.merges.is_some() || parts.rows.is_some() || parts.columns.is_some();
    let mut kinds = Vec::new();
    let mut kind = |given: bool, name: &str| {
        if given {
            kinds.push(name.to_owned());
        }
    };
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
    kind(parts.components.is_some(), "components");
    kind(parts.page.is_some(), "page");
    kind(parts.doc.is_some(), "doc");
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
fn within(map: &BTreeMap<CellRef, String>, area: &[Range]) -> BTreeMap<CellRef, String> {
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
        kind: sheet.kind,
        page: sheet.page.clone(),
        doc: sheet.doc.clone(),
        color: sheet.color.clone(),
        hidden: sheet.hidden,
        cells: within(&sheet.cells, area),
        formats: crate::range::Regions(touching(&sheet.formats.0, area)),
        horizontal: crate::range::Regions(touching(&sheet.horizontal.0, area)),
        vertical: crate::range::Regions(touching(&sheet.vertical.0, area)),
        merges: sheet.merges.clone(),
        rows: sheet.rows.clone(),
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
fn map_diff<'a>(
    was: impl Iterator<Item = (&'a CellRef, &'a String)>,
    now: impl Iterator<Item = (&'a CellRef, &'a String)>,
) -> Vec<(CellRef, Option<String>)> {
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

fn cells_diff(
    was: &BTreeMap<CellRef, String>,
    now: &BTreeMap<CellRef, String>,
    area: Option<&[Range]>,
) -> Vec<(CellRef, Option<String>)> {
    match area {
        None => map_diff(was.iter(), now.iter()),
        Some(area) => {
            let current = within(now, area);
            map_diff(within(was, area).iter(), current.iter())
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
        hidden: differs(was.hidden != now.hidden).then_some(was.hidden),
        cells: inputs(cells_diff(&was.cells, &now.cells, area)),
        formats: regions_diff(&was.formats.0, &now.formats.0, area),
        horizontal: regions_diff(&was.horizontal.0, &now.horizontal.0, area),
        vertical: regions_diff(&was.vertical.0, &now.vertical.0, area),
        validation: regions_diff(&was.validation.0, &now.validation.0, area),
        merges: (was.merges != now.merges).then(|| was.merges.clone()),
        rows: (was.rows != now.rows).then(|| was.rows.state()),
        columns: (was.columns != now.columns).then(|| was.columns.state()),
        page_layout: (was.page_layout != now.page_layout).then(|| was.page_layout.clone()),
        outlines: (was.outlines != now.outlines).then(|| was.outlines.clone()),
        links: texts(cells_diff(&a.links, &b.links, area)),
        notes: texts(cells_diff(&a.notes, &b.notes, area)),
        comments: list_diff(&a.comments, &b.comments),
        conditional_rules: list_diff(&a.conditional_rules, &b.conditional_rules),
        filter: (a.filter != b.filter).then(|| a.filter.clone()),
        tables: list_diff(&a.tables, &b.tables),
        charts: list_diff(&a.charts, &b.charts),
        drawings: list_diff(&a.insert.drawings, &b.insert.drawings),
        pivots: list_diff(&a.insert.pivots, &b.insert.pivots),
        slicers: list_diff(&a.insert.slicers, &b.insert.slicers),
        components: list_diff(&a.insert.components, &b.insert.components),
        // A tab's kind does not change; a page's or a document's content does.
        kind: None,
        page: (was.page != now.page).then(|| was.page.clone()).flatten(),
        doc: (was.doc != now.doc).then(|| was.doc.clone()).flatten(),
    }
}

/// All of a sheet, as the parts that put it back whole.
fn whole(sheet: &Sheet) -> SheetParts {
    let empty = Sheet::new(sheet.id.clone(), String::new());
    let mut parts = sheet_diff(sheet, &empty, None);
    parts.name = Some(sheet.name.clone());
    parts.hidden = Some(sheet.hidden);
    parts.kind = (sheet.kind != crate::SheetKind::Sheet).then_some(sheet.kind);
    parts.page.clone_from(&sheet.page);
    parts.doc.clone_from(&sheet.doc);
    parts
}
