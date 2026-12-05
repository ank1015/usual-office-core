//! Moving an operation past another made at the same time, on another copy of the workbook
//! (`docs/plans/collaboration.md`, phase 2; the rules are in
//! `docs/decisions/0011-moving-a-change-past-another.md`).
//!
//! Two operations made on the same workbook are put in one order by the server. The later one
//! was made without the earlier: [`Workbook::transform`] gives it as it must be applied after
//! the earlier, so that it does what its author meant. A row inserted above moves an edit down
//! a row; an edit to a deleted row, sheet or object is dropped; a range partly deleted shrinks,
//! as a reference to it does; a formula is rewritten as the engine rewrites the formulas
//! already in the workbook, so it still reads the cells it named.
//!
//! What moves places is an earlier operation that changes where things are: rows, columns or
//! cells inserted or deleted (with a table's rows and columns, and copied cells inserted), a
//! sheet removed or renamed, an object removed, and what a restore (an undo) or a replaced
//! workbook takes away. Any other earlier operation changes no place, and the later one is
//! applied as it is: where both change the same thing, the later in the order wins.
//!
//! Each operation says what it names once, in [`names::visit`]; how each kind of place follows
//! a change is written once, in [`Mover`]. So every operation is moved past every change. A
//! restore, which names parts of sheets exactly as they were, is moved by applying it and the
//! change to copies (`restore.rs`). A document's edit past another to the same document, whose
//! places are a paragraph and an offset in its text, is moved in `doc.rs`.

mod doc;
pub(crate) use doc::move_ranges as move_doc_ranges;
pub(crate) mod names;
mod paste;
mod restore;

use crate::data::moving_parts;
use crate::doc::sheet_table::SourceChange;
use crate::formula::{moved_input, removed_sheet, renamed_qualifiers};
use crate::insert::{field_map, reindex, shift_anchor};
use crate::objects::Table;
use crate::objects::moves::{Moved, move_cells, move_range, moved_or_gone, moved_pieces};
use crate::sheet::Sheet;
use crate::structure::{Move, Shift};
use crate::{
    CellRef, ChartAnchor, ClipboardRange, ClipboardValidation, CommentThread, DataAxis, DataRange,
    DataValidation, Error, InsertShift, MAX_COLS, MAX_ROWS, Op, PivotSource, PivotTable, Range,
    Restore, Slicer, ValidationCriteria, ValidationList, Workbook,
};

use names::{Gone, Kept, Kind, On, Paste, Places, visit};

impl Workbook {
    /// `op` as it must be applied after `past`: both made on this workbook, at the same time,
    /// and `past` placed before `op` in the order. Empty when what `op` acts on is gone (its
    /// cells deleted, its sheet or object removed); more than one operation when what it acts
    /// on was split (a range with rows inserted in it, for a deletion).
    pub fn transform(&self, op: &Op, past: &Op) -> Vec<Op> {
        self.transform_ordered(op, past, true)
    }

    /// Moves two sequences past each other, preserving the order within each. Each pair
    /// sees the operations before it on its own side, including paragraphs just created.
    ///
    /// # Errors
    ///
    /// An operation before another in a sequence was refused on its original workbook.
    pub fn transform_sequences(
        &self,
        ops: &[Op],
        past: &[Op],
        past_first: bool,
    ) -> Result<(Vec<Op>, Vec<Op>), Error> {
        match (ops, past) {
            ([], _) | (_, []) => Ok((ops.to_vec(), past.to_vec())),
            ([op], [other]) => Ok((
                self.transform_ordered(op, other, past_first),
                self.transform_ordered(other, op, !past_first),
            )),
            ([_], _) => {
                let (theirs, ours) = self.transform_sequences(past, ops, !past_first)?;
                Ok((ours, theirs))
            }
            _ => {
                let mut cursor = self.clone();
                let mut moved = Vec::new();
                let mut across = past.to_vec();
                for (index, op) in ops.iter().enumerate() {
                    let (next, after) = cursor.transform_sequences(
                        std::slice::from_ref(op),
                        &across,
                        past_first,
                    )?;
                    moved.extend(next);
                    across = after;
                    if index + 1 < ops.len() {
                        cursor.apply_op(op.clone())?;
                    }
                }
                Ok((moved, across))
            }
        }
    }

    /// As [`Self::transform`], with `past_first` false when `op` is the earlier in the order
    /// though `past` is applied first, as when a device moves a change it received past its
    /// own pending ones. Only ties depend on it: of two insertions at the same place, the
    /// later in the order goes after (below, right of) the earlier.
    pub fn transform_ordered(&self, op: &Op, past: &Op, past_first: bool) -> Vec<Op> {
        // What a restore puts back was of the workbook that is replaced. A binding of a page,
        // made before decision 0026, changes nothing, so it goes.
        if let (Op::Restore(_), Op::ReplaceWorkbook { .. }) | (Op::SetPageBinding {}, _) =
            (op, past)
        {
            return Vec::new();
        }
        // A document's edit past another to the same document (DOCS-MODEL-007).
        if let Some(moved) = doc::transform(self, op, past, past_first) {
            return moved;
        }
        if let Op::RemoveTable { table } = past
            && let Some(cells) = self.without_table(op, table)
        {
            return vec![cells];
        }
        // HTML written without an edit to an element made at the same time has it made in it too
        // (decision 0022): an agent writing a page does not undo a change it did not see.
        if let Some((edited, edit)) = crate::page::Edit::of(past) {
            match op {
                Op::SetPage { sheet, html } if sheet == edited => {
                    return vec![Op::SetPage {
                        sheet: sheet.clone(),
                        html: crate::page::apply_onto(html, edit),
                    }];
                }
                Op::SetElementContent {
                    sheet,
                    element,
                    html,
                } if sheet == edited && edit.element() != Some(element.as_str()) => {
                    let moved = Op::SetElementContent {
                        sheet: sheet.clone(),
                        element: element.clone(),
                        html: crate::page::apply_onto(html, edit),
                    };
                    return self.transform_ordered_plain(&moved, past, past_first);
                }
                _ => {}
            }
        }
        self.transform_ordered_plain(op, past, past_first)
    }

    /// As [`Self::transform_ordered`], place by place.
    fn transform_ordered_plain(&self, op: &Op, past: &Op, past_first: bool) -> Vec<Op> {
        let effect = Effect::of(self, past);
        if matches!(effect, Effect::Nothing) {
            return vec![op.clone()];
        }
        let mut mover = Mover {
            book: self,
            past,
            effect,
            past_first,
            pieces: Vec::new(),
        };
        let mut first = op.clone();
        let source = match (&mover.effect, past) {
            (Effect::Move { sheet, change, .. }, _) => Some((sheet, SourceChange::Move(*change))),
            (Effect::RemoveSheet { sheet, .. }, _) => Some((sheet, SourceChange::Remove)),
            (Effect::RenameSheet { new, .. }, Op::RenameSheet { sheet, .. }) => {
                Some((sheet, SourceChange::Rename(new)))
            }
            _ => None,
        };
        if let Some((id, change)) = source {
            crate::doc::sheet_table::references_mut(&mut first, |r| {
                if let Some(moved) = self.followed_table_ref(r, id, change) {
                    *r = moved;
                }
            });
        }
        if visit(&mut first, &mut mover).is_err() {
            return Vec::new();
        }
        let mut ops = Vec::with_capacity(1 + mover.pieces.len());
        for piece in std::mem::take(&mut mover.pieces) {
            let mut copy = first.clone();
            let _ = visit(&mut copy, &mut Replace(Some(piece)));
            ops.push(copy);
        }
        ops.insert(0, first);
        ops
    }
}

impl Workbook {
    /// What an operation on a table does to its cells, once the table is a range again: its
    /// rows or columns deleted are its cells deleted, and a column's new name is typed into
    /// its header cell. `None` for any other operation.
    fn without_table(&self, op: &Op, id: &str) -> Option<Op> {
        let (sheet, table) = find_table(self, id)?;
        let sheet = sheet.id.clone();
        let mut range = table.range;
        match op {
            Op::DeleteTableRows { table, start, end } if table == id => {
                (range.start_row, range.end_row) = (*start, *end);
                Some(Op::DeleteCells {
                    sheet,
                    range,
                    shift: crate::DeleteShift::Up,
                })
            }
            Op::DeleteTableColumns { table, start, end } if table == id => {
                (range.start_col, range.end_col) = (*start, *end);
                Some(Op::DeleteCells {
                    sheet,
                    range,
                    shift: crate::DeleteShift::Left,
                })
            }
            Op::SetTableColumn {
                table: named,
                column,
                name: Some(name),
                ..
            } if named == id && table.has_header => Some(Op::SetCell {
                sheet,
                row: range.start_row,
                col: range.start_col + column,
                input: name.clone(),
            }),
            _ => None,
        }
    }
}

/// What an earlier operation does to the places later ones name.
#[derive(Debug)]
enum Effect {
    Nothing,
    /// Rows, columns or cells of a sheet moved; `name` is the sheet's, in lower case.
    Move {
        sheet: String,
        name: String,
        change: Move,
    },
    /// A sheet removed: `fallback` is the sheet that takes its place for a defined name, and
    /// `count` the number of sheets before.
    RemoveSheet {
        sheet: String,
        name: String,
        fallback: String,
        count: usize,
    },
    RenameSheet {
        old: String,
        new: String,
    },
    /// An object removed (`sheet` when its operation names it).
    Removed {
        kind: Kind,
        sheet: Option<String>,
        id: String,
    },
    /// Sheets and objects taken away whole by a restore (an undo: sheets it drops, objects
    /// left out of what it puts back), or sheets a replaced workbook does not have. Nothing
    /// else moves: formulas are left as they are, as the engine leaves them. `count` is the
    /// number of sheets after.
    Gone {
        sheets: Vec<String>,
        /// Each with its kind and the sheet it is on.
        objects: Vec<(Kind, String, String)>,
        count: usize,
    },
}

impl Effect {
    #[allow(clippy::too_many_lines)]
    fn of(book: &Workbook, past: &Op) -> Self {
        if let Some(effect) = Self::removal(past) {
            return effect;
        }
        let lines = |sheet: &str, columns: bool, shift: Shift| {
            let band = None;
            Self::moved(
                book,
                sheet,
                Move {
                    columns,
                    shift,
                    band,
                },
            )
        };
        match past {
            Op::InsertRows { sheet, at, count } | Op::InsertColumns { sheet, at, count } => {
                let columns = matches!(past, Op::InsertColumns { .. });
                let (at, count) = (*at, *count);
                lines(sheet, columns, Shift::Insert { at, count })
            }
            Op::DeleteRows { sheet, start, end } | Op::DeleteColumns { sheet, start, end } => {
                let columns = matches!(past, Op::DeleteColumns { .. });
                let (start, end) = (*start, *end);
                lines(sheet, columns, Shift::Delete { start, end })
            }
            Op::InsertCells {
                sheet,
                range,
                shift,
            } => Self::cells(book, sheet, *range, *shift == InsertShift::Right, true),
            Op::DeleteCells {
                sheet,
                range,
                shift,
            } => {
                let columns = *shift == crate::DeleteShift::Left;
                Self::cells(book, sheet, *range, columns, false)
            }
            Op::InsertCopiedCells {
                sheet,
                at,
                source,
                shift,
            } => {
                let size = source.range;
                let target = Range {
                    start_row: at.row,
                    start_col: at.col,
                    end_row: at.row + (size.end_row.saturating_sub(size.start_row)),
                    end_col: at.col + (size.end_col.saturating_sub(size.start_col)),
                };
                Self::cells(book, sheet, target, *shift == InsertShift::Right, true)
            }
            Op::DeleteTableRows { table, start, end }
            | Op::DeleteTableColumns { table, start, end } => {
                let columns = matches!(past, Op::DeleteTableColumns { .. });
                let Some((sheet, found)) = find_table(book, table) else {
                    return Self::Nothing;
                };
                let mut area = found.range;
                if columns {
                    (area.start_col, area.end_col) = (*start, *end);
                } else {
                    (area.start_row, area.end_row) = (*start, *end);
                }
                Self::cells(book, &sheet.id, area, columns, false)
            }
            Op::RemoveSheet { sheet } => {
                let Some(index) = book.sheets.iter().position(|s| &s.id == sheet) else {
                    return Self::Nothing;
                };
                let fallback = book
                    .sheets
                    .iter()
                    .enumerate()
                    .find(|&(i, s)| i != index && !s.hidden)
                    .map_or_else(String::new, |(_, s)| s.id.clone());
                Self::RemoveSheet {
                    sheet: sheet.clone(),
                    name: book.sheets[index].name.clone(),
                    fallback,
                    count: book.sheets.len(),
                }
            }
            Op::RenameSheet { sheet, name } => match book.sheets.iter().find(|s| &s.id == sheet) {
                Some(found) if found.name != *name => Self::RenameSheet {
                    old: found.name.clone(),
                    new: name.clone(),
                },
                _ => Self::Nothing,
            },
            Op::Restore(restore) => Self::restored(book, restore),
            Op::ReplaceWorkbook { file } => Self::replaced(book, file),
            Op::SetPage { sheet, html, .. } => {
                let kept = crate::page::ids_in(html);
                Self::elements_gone(book, sheet, |had| {
                    crate::page::ids_in(had)
                        .into_iter()
                        .filter(|id| !kept.contains(id))
                        .collect()
                })
            }
            op => match crate::page::Edit::of(op) {
                Some((sheet, edit)) => {
                    Self::elements_gone(book, sheet, |had| crate::page::gone_ids(had, edit))
                }
                None => Self::Nothing,
            },
        }
    }

    /// Elements of a page a change takes away, found from the page's HTML before it.
    fn elements_gone(book: &Workbook, sheet: &str, gone: impl Fn(&str) -> Vec<String>) -> Self {
        let Some(page) = book
            .sheets
            .iter()
            .find(|s| s.id == sheet)
            .and_then(|s| s.page.as_ref())
        else {
            return Self::Nothing;
        };
        let objects: Vec<_> = gone(&page.html)
            .into_iter()
            .map(|id| (Kind::Element, sheet.to_owned(), id))
            .collect();
        if objects.is_empty() {
            return Self::Nothing;
        }
        Self::Gone {
            sheets: Vec::new(),
            objects,
            count: book.sheets.len(),
        }
    }

    /// An object removed by its ID.
    fn removal(past: &Op) -> Option<Self> {
        let (kind, sheet, id) = match past {
            Op::RemoveTable { table } => (Kind::Table, None, table),
            Op::RemoveChart { chart } => (Kind::Chart, None, chart),
            Op::DeleteComment { id } => (Kind::Comment, None, id),
            Op::RemoveDefinedName { id } => (Kind::DefinedName, None, id),
            Op::RemoveDrawing { sheet, id } => (Kind::Drawing, Some(sheet), id),
            Op::RemovePivotTable { sheet, id } => (Kind::Pivot, Some(sheet), id),
            Op::RemoveSlicer { sheet, id } => (Kind::Slicer, Some(sheet), id),
            Op::RemoveComponent { sheet, id } => (Kind::Component, Some(sheet), id),
            Op::RemoveConditionalRule { sheet, id } => (Kind::ConditionalRule, Some(sheet), id),
            Op::RemoveOutlineGroup { sheet, id } => (Kind::Outline, Some(sheet), id),
            _ => return None,
        };
        Some(Self::Removed {
            kind,
            sheet: sheet.cloned(),
            id: id.clone(),
        })
    }

    fn moved(book: &Workbook, sheet: &str, change: Move) -> Self {
        match book.sheets.iter().find(|s| s.id == sheet) {
            Some(found) => Self::Move {
                sheet: sheet.to_owned(),
                name: found.name.to_lowercase(),
                change,
            },
            None => Self::Nothing,
        }
    }

    /// Cells of a range inserted or deleted, as `Workbook::shift_cells` makes the change.
    fn cells(book: &Workbook, sheet: &str, range: Range, columns: bool, insert: bool) -> Self {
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
        let shift = if insert {
            Shift::Insert {
                at: start,
                count: end.saturating_sub(start) + 1,
            }
        } else {
            Shift::Delete { start, end }
        };
        Self::moved(
            book,
            sheet,
            Move {
                columns,
                shift,
                band: Some(band),
            },
        )
    }
}

fn find_table<'w>(book: &'w Workbook, id: &str) -> Option<(&'w Sheet, &'w Table)> {
    book.sheets.iter().find_map(|sheet| {
        sheet
            .objects
            .tables
            .iter()
            .find(|table| table.id == id)
            .map(|table| (sheet, table))
    })
}

fn find_thread<'w>(book: &'w Workbook, id: &str) -> Option<(&'w Sheet, &'w CommentThread)> {
    book.sheets.iter().find_map(|sheet| {
        sheet
            .objects
            .comments
            .iter()
            .find(|thread| thread.id == id || thread.messages.iter().any(|m| m.id == id))
            .map(|thread| (sheet, thread))
    })
}

/// A piece of a place that a change split: the first stays in the operation, each other one
/// is put in a copy of it, by [`Replace`].
#[derive(Debug, Clone)]
enum Piece {
    Range(Range),
    Rule(Range, Option<DataValidation>),
}

const fn is_columns(axis: DataAxis) -> bool {
    matches!(axis, DataAxis::Columns)
}

fn orient(change: Move, range: Range) -> Range {
    if change.columns {
        range.transpose()
    } else {
        range
    }
}

const fn limit(change: Move) -> u32 {
    if change.columns { MAX_COLS } else { MAX_ROWS }
}

/// Moves each place an operation names past the earlier operation's [`Effect`], read in the
/// workbook both were made on.
struct Mover<'w> {
    book: &'w Workbook,
    past: &'w Op,
    effect: Effect,
    past_first: bool,
    pieces: Vec<Piece>,
}

impl Mover<'_> {
    /// Whether the change takes the sheet `id` away.
    fn removes(&self, id: &str) -> bool {
        match &self.effect {
            Effect::RemoveSheet { sheet, .. } => sheet == id,
            Effect::Gone { sheets, .. } => sheets.iter().any(|s| s == id),
            _ => false,
        }
    }

    /// Whether a place is on the sheet `id`.
    fn is_on(&self, on: On, id: &str) -> bool {
        match on {
            On::Sheet(sheet) => sheet == id,
            On::Table(table) => find_table(self.book, table).is_some_and(|(s, _)| s.id == id),
            On::Chart(chart) => self.chart_sheet(chart).is_some_and(|s| s.id == id),
        }
    }

    fn chart_sheet(&self, id: &str) -> Option<&Sheet> {
        self.book
            .sheets
            .iter()
            .find(|sheet| sheet.objects.charts.iter().any(|chart| chart.id == id))
    }

    /// The change, when it is to the sheet the place is on.
    fn change(&self, on: On) -> Option<Move> {
        match &self.effect {
            Effect::Move { sheet, change, .. } if self.is_on(on, sheet) => Some(*change),
            _ => None,
        }
    }

    /// The sheet an object is on.
    fn object_sheet(&self, kind: Kind, sheet: Option<&str>, id: &str) -> Option<&Sheet> {
        if let Some(sheet) = sheet {
            return self.book.sheets.iter().find(|s| s.id == sheet);
        }
        match kind {
            Kind::Table => find_table(self.book, id).map(|(s, _)| s),
            Kind::Chart => self.chart_sheet(id),
            Kind::Comment => find_thread(self.book, id).map(|(s, _)| s),
            _ => None,
        }
    }

    /// Whether a change on its sheet deletes all of an object.
    fn deletes(change: Move, kind: Kind, sheet: &Sheet, id: &str) -> bool {
        let objects = &sheet.objects;
        match kind {
            Kind::Table => objects
                .tables
                .iter()
                .find(|t| t.id == id)
                .is_some_and(|t| move_cells(change, t.range, false) == Moved::Gone),
            Kind::Comment => objects
                .comments
                .iter()
                .find(|t| t.id == id || t.messages.iter().any(|m| m.id == id))
                .is_some_and(|t| {
                    change
                        .cell(CellRef {
                            row: t.row,
                            col: t.col,
                        })
                        .is_none()
                }),
            Kind::ConditionalRule => objects
                .conditional_rules
                .iter()
                .find(|r| r.id == id)
                .is_some_and(|r| {
                    r.ranges
                        .iter()
                        .all(|&range| moved_pieces(change, range).is_empty())
                }),
            Kind::Outline => sheet.outlines.iter().find(|g| g.id == id).is_some_and(|g| {
                change.band.is_none()
                    && change.columns == is_columns(g.axis)
                    && change.shift.span(g.start, g.end).is_none()
            }),
            Kind::Drawing => objects
                .insert
                .drawings
                .iter()
                .find(|d| d.id == id)
                .is_some_and(|d| match d.placement {
                    crate::DrawingPlacement::InCell { cell } => change.cell(cell).is_none(),
                    crate::DrawingPlacement::OverCells { .. } => false,
                }),
            Kind::Component => objects
                .insert
                .components
                .iter()
                .find(|c| c.id == id)
                .is_some_and(|c| moved_or_gone(change, c.placement.range()).is_none()),
            // A slicer goes with its field, on whichever sheet: see `slicer_gone`.
            Kind::Chart | Kind::Pivot | Kind::Slicer | Kind::DefinedName | Kind::Element => false,
        }
    }

    /// A formula's text after the change, `None` when it is the same. A cell's formula keeps
    /// its references to a sheet removed, as the engine keeps them (they read `#REF!`, and
    /// read again a sheet of that name added later); the formulas of names and rules, with
    /// `removal`, have them made `#REF!`.
    fn rewritten(&self, home: On, text: &str, removal: bool) -> Option<String> {
        match &self.effect {
            Effect::Move {
                sheet,
                name,
                change,
            } => {
                let local = self.is_on(home, sheet);
                moved_input(text, *change, |named| named.map_or(local, |n| n == name))
            }
            Effect::RemoveSheet { sheet, name, .. } if removal => {
                removed_sheet(text, name, self.is_on(home, sheet))
            }
            Effect::RenameSheet { old, new } => {
                renamed_qualifiers(text, &self.book.sheets, old, new)
            }
            Effect::Nothing
            | Effect::RemoveSheet { .. }
            | Effect::Removed { .. }
            | Effect::Gone { .. } => None,
        }
    }

    /// A validation rule's formulas and list of choices after the change, for a rule on the
    /// sheet `home`.
    fn rule_references(&self, home: &str, rule: &mut DataValidation) {
        // A formula that no longer fits is left as written: the engine then refuses the
        // operation, as it would have refused the change.
        let _ = rule.rewrite(|text| self.rewritten(On::Sheet(home), text, true));
        if let ValidationCriteria::List {
            source: ValidationList::Range { source },
        } = &mut rule.criteria
        {
            let gone = match &self.effect {
                Effect::Move { sheet, change, .. } if &source.sheet == sheet => {
                    match moved_or_gone(*change, source.range) {
                        Some(range) => {
                            source.range = range;
                            false
                        }
                        None => true,
                    }
                }
                _ => self.removes(&source.sheet),
            };
            if gone {
                rule.criteria = ValidationCriteria::List {
                    source: ValidationList::Unavailable,
                };
            }
        }
    }

    /// A rule written for the first cell of `range`, and the change splits or moves it: the
    /// pieces it is in after, each with the rule written for its first cell, as the engine
    /// keeps rules through a change.
    fn moved_rules(
        &self,
        home: &str,
        change: Move,
        range: Range,
        rule: Option<&DataValidation>,
    ) -> Vec<(Range, Option<DataValidation>)> {
        moving_parts(range, change)
            .into_iter()
            .map(|(original, moved)| {
                let rule = rule.map(|rule| {
                    let mut rule = rule
                        .translated(range, original)
                        .unwrap_or_else(|_| rule.clone());
                    self.rule_references(home, &mut rule);
                    rule
                });
                (moved, rule)
            })
            .collect()
    }

    /// A table's range before and after the change, when the change is to its sheet.
    fn table_ranges(&self, id: &str) -> Option<(Move, Range, Range)> {
        let (sheet, table) = find_table(self.book, id)?;
        let change = self.change(On::Sheet(&sheet.id))?;
        let now = match move_cells(change, table.range, false) {
            Moved::To(range) => range,
            _ => table.range,
        };
        Some((change, table.range, now))
    }

    /// A pivot's (or a table's) source range before and after the change, when the change
    /// moves its columns: what its fields, columns of the source, follow.
    fn source_ranges(&self, source: &PivotSource) -> Option<(Move, Range, Range)> {
        let (change, old, now) = match source {
            PivotSource::Range { sheet, range } => {
                let change = self.change(On::Sheet(sheet))?;
                (change, *range, moved_or_gone(change, *range)?)
            }
            PivotSource::Table { table } => self.table_ranges(table)?,
            PivotSource::Missing => return None,
        };
        (change.columns && (change.band.is_none() || old != now)).then_some((change, old, now))
    }

    /// Where an insertion or deletion of cells along `axis` starts, when the change is along
    /// the same axis and meets it: `None` when it is across, or elsewhere.
    fn along(&self, on: On, axis: DataAxis, whole: bool, range: Range) -> Option<(Move, Range)> {
        let change = self.change(on)?;
        if change.columns != is_columns(axis) {
            return None;
        }
        let oriented = orient(change, range);
        let meets = match change.band {
            None => true,
            // Cells moved in some columns do not move whole rows.
            Some((start, end)) => !whole && oriented.start_col <= end && start <= oriented.end_col,
        };
        meets.then_some((change, oriented))
    }

    /// An insertion or deletion of cells across the change's axis: its extent follows the
    /// change as a block of cells does.
    fn across(&self, on: On, axis: DataAxis, whole: bool, range: &mut Range) -> Kept {
        if let Some(change) = self.change(on)
            && change.columns != is_columns(axis)
            && !whole
        {
            *range = moved_or_gone(change, *range).ok_or(Gone)?;
        }
        Ok(())
    }

    /// Whether the object is a slicer whose field goes.
    fn slicer_gone(&self, kind: Kind, on: &Sheet, id: &str) -> bool {
        kind == Kind::Slicer
            && on
                .objects
                .insert
                .slicers
                .iter()
                .find(|s| s.id == id)
                .is_some_and(|s| self.slicer_field(s).is_none())
    }

    /// A slicer's field after the change: `None` when its column, or its source, is gone,
    /// and the slicer with it.
    fn slicer_field(&self, slicer: &Slicer) -> Option<u32> {
        let source = if let Some(table) = &slicer.table {
            PivotSource::Table {
                table: table.clone(),
            }
        } else {
            let id = slicer.pivots.first()?;
            self.book
                .sheets
                .iter()
                .flat_map(|s| &s.objects.insert.pivots)
                .find(|pivot| &pivot.id == id)
                .map_or(PivotSource::Missing, |pivot| pivot.source.clone())
        };
        let on = match &source {
            PivotSource::Range { sheet, .. } => Some(sheet.as_str()),
            PivotSource::Table { table } => {
                find_table(self.book, table).map(|(s, _)| s.id.as_str())
            }
            PivotSource::Missing => None,
        };
        if on.is_some_and(|on| self.removes(on)) {
            return None;
        }
        match self.source_ranges(&source) {
            Some((change, old, now)) => field_map(old, now, change)(slicer.field),
            None => Some(slicer.field),
        }
    }
}

impl Places for Mover<'_> {
    fn sheet(&mut self, sheet: &str) -> Kept {
        if self.removes(sheet) {
            return Err(Gone);
        }
        Ok(())
    }

    fn home(&mut self, sheet: &mut String) {
        match &self.effect {
            Effect::RemoveSheet {
                sheet: removed,
                fallback,
                ..
            } if removed == sheet => sheet.clone_from(fallback),
            // As the engine does for a sheet removed: the first shown sheet that stays.
            Effect::Gone { sheets, .. } if sheets.contains(sheet) => {
                if let Some(next) = self
                    .book
                    .sheets
                    .iter()
                    .find(|s| !s.hidden && !sheets.contains(&s.id))
                {
                    sheet.clone_from(&next.id);
                }
            }
            _ => {}
        }
    }

    fn position(&mut self, sheet: &str, to: &mut u32) {
        let after = match &self.effect {
            Effect::RemoveSheet {
                sheet: removed,
                count,
                ..
            } => {
                // It meant to be where it is once moved, among the others: one place earlier
                // when the sheet removed would have been before it then.
                let place = |id: &str| self.book.sheets.iter().position(|s| s.id == id);
                if let (Some(moving), Some(gone), Ok(at)) =
                    (place(sheet), place(removed), usize::try_from(*to))
                {
                    let gone = gone - usize::from(gone > moving);
                    let gone = gone + usize::from(gone >= at);
                    if gone < at {
                        *to -= 1;
                    }
                }
                count.saturating_sub(1)
            }
            Effect::Gone { count, .. } => *count,
            _ => return,
        };
        let last = u32::try_from(after.saturating_sub(1)).unwrap_or(u32::MAX);
        *to = (*to).min(last);
    }

    fn object(&mut self, kind: Kind, sheet: Option<&str>, id: &str) -> Kept {
        match &self.effect {
            Effect::Removed {
                kind: removed,
                sheet: on,
                id: gone,
            } if *removed == kind => {
                let same_sheet = match (on, sheet) {
                    (Some(a), Some(b)) => a == b,
                    _ => true,
                };
                // A thread deleted takes its replies with it.
                let thread = kind == Kind::Comment
                    && find_thread(self.book, id).is_some_and(|(_, thread)| thread.id == *gone);
                if same_sheet && (gone == id || thread) {
                    return Err(Gone);
                }
            }
            Effect::Gone {
                sheets, objects, ..
            } => {
                // A message of a thread taken away goes with it.
                let thread = if kind == Kind::Comment {
                    find_thread(self.book, id).map(|(_, thread)| thread.id.as_str())
                } else {
                    None
                };
                let named = objects.iter().any(|(k, on, gone)| {
                    *k == kind
                        && (gone == id || thread == Some(gone.as_str()))
                        && sheet.is_none_or(|sheet| sheet == on)
                });
                let on_gone = if kind == Kind::DefinedName {
                    self.book.formulas.names.values().any(|name| {
                        name.id == id && name.scope.as_ref().is_some_and(|s| sheets.contains(s))
                    })
                } else {
                    self.object_sheet(kind, sheet, id)
                        .is_some_and(|on| sheets.contains(&on.id))
                };
                if named || on_gone {
                    return Err(Gone);
                }
            }
            Effect::RemoveSheet { sheet: removed, .. } => {
                if kind == Kind::DefinedName {
                    let scoped = self.book.formulas.names.values().any(|name| {
                        name.id == id && name.scope.as_deref() == Some(removed.as_str())
                    });
                    if scoped {
                        return Err(Gone);
                    }
                } else if let Some(on) = self.object_sheet(kind, sheet, id)
                    && (&on.id == removed || self.slicer_gone(kind, on, id))
                {
                    return Err(Gone);
                }
            }
            Effect::Move {
                sheet: moved,
                change,
                ..
            } => {
                if let Some(on) = self.object_sheet(kind, sheet, id)
                    && ((&on.id == moved && Self::deletes(*change, kind, on, id))
                        || self.slicer_gone(kind, on, id))
                {
                    return Err(Gone);
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn cell(&mut self, on: On, at: &mut CellRef) -> Kept {
        if let Some(change) = self.change(on) {
            *at = change.cell(*at).ok_or(Gone)?;
        }
        Ok(())
    }

    fn cell_or(&mut self, on: On, at: &mut CellRef, fallback: Option<CellRef>) {
        if let Some(change) = self.change(on)
            && let Some(moved) = change.cell(*at).or(fallback)
        {
            *at = moved;
        }
    }

    fn area(&mut self, on: On, range: &mut Range) -> Kept {
        if let Some(change) = self.change(on) {
            let mut pieces = moved_pieces(change, *range).into_iter();
            *range = pieces.next().ok_or(Gone)?;
            self.pieces.extend(pieces.map(Piece::Range));
        }
        Ok(())
    }

    fn areas(&mut self, on: On, ranges: &mut Vec<Range>) -> Kept {
        if let Some(change) = self.change(on) {
            *ranges = ranges
                .iter()
                .flat_map(|&range| moved_pieces(change, range))
                .collect();
            if ranges.is_empty() {
                return Err(Gone);
            }
        }
        Ok(())
    }

    fn block(&mut self, on: On, range: &mut Range) -> Kept {
        if let Some(change) = self.change(on) {
            *range = moved_or_gone(change, *range).ok_or(Gone)?;
        }
        Ok(())
    }

    fn table(&mut self, on: On, range: &mut Range) -> Kept {
        if let Some(change) = self.change(on) {
            match move_cells(change, *range, false) {
                Moved::Same | Moved::Split => {}
                Moved::Gone => return Err(Gone),
                Moved::To(moved) => {
                    let mut moved = orient(change, moved);
                    moved.end_row = moved.end_row.min(limit(change) - 1);
                    *range = orient(change, moved);
                }
            }
        }
        Ok(())
    }

    fn anchor(&mut self, on: On, anchor: &mut ChartAnchor) {
        if let Some(change) = self.change(on) {
            shift_anchor(anchor, change);
        }
    }

    fn lines(&mut self, on: On, axis: DataAxis, start: &mut u32, end: &mut u32) -> Kept {
        if let Some(change) = self.change(on)
            && change.band.is_none()
            && change.columns == is_columns(axis)
        {
            let (first, last) = change.shift.span(*start, *end).ok_or(Gone)?;
            *start = first;
            *end = last.min(limit(change) - 1);
        }
        Ok(())
    }

    fn each_line(&mut self, on: On, axis: DataAxis, start: &mut u32, end: &mut u32) -> Kept {
        if let Some(change) = self.change(on)
            && change.band.is_none()
            && change.columns == is_columns(axis)
            && let Shift::Insert { at, count } = change.shift
            && *start < at
            && at <= *end
        {
            let after = (at + count, (*end + count).min(limit(change) - 1));
            *end = at - 1;
            if after.0 <= after.1 {
                self.pieces
                    .push(Piece::Range(names::whole(axis, after.0, after.1)));
            }
            return Ok(());
        }
        self.lines(on, axis, start, end)
    }

    fn line(&mut self, on: On, axis: DataAxis, at: &mut u32) -> Kept {
        if let Some(change) = self.change(on)
            && change.band.is_none()
            && change.columns == is_columns(axis)
        {
            *at = change
                .shift
                .index(*at)
                .filter(|&i| i < limit(change))
                .ok_or(Gone)?;
        }
        Ok(())
    }

    fn leading(&mut self, on: On, axis: DataAxis, count: &mut u32) {
        // As the engine keeps frozen rows: inserted among them, they are frozen too.
        if let Some(change) = self.change(on)
            && change.band.is_none()
            && change.columns == is_columns(axis)
        {
            *count = match change.shift {
                Shift::Insert { at, count: n } if at < *count => {
                    (*count + n).min(crate::layout::MAX_FROZEN)
                }
                Shift::Insert { .. } => *count,
                Shift::Delete { start, end } => {
                    *count - (*count).min(end + 1).saturating_sub(start)
                }
            };
        }
    }

    fn line_of(&mut self, on: On, range: Range, axis: DataAxis, at: &mut u32) -> Kept {
        if let Some(change) = self.change(on)
            && change.columns == is_columns(axis)
            && matches!(move_range(change, range), Moved::To(_))
        {
            *at = change.shift.index(*at).ok_or(Gone)?;
        }
        Ok(())
    }

    fn filter_column(&mut self, sheet: &str, at: &mut u32) -> Kept {
        let range = self
            .book
            .sheets
            .iter()
            .find(|s| s.id == sheet)
            .and_then(|s| s.objects.filter.as_ref())
            .map(|filter| filter.range);
        match range {
            Some(range) => self.line_of(On::Sheet(sheet), range, DataAxis::Columns, at),
            None => Ok(()),
        }
    }

    fn table_column(&mut self, table: &str, column: &mut u32) -> Kept {
        if let Some((change, old, now)) = self.table_ranges(table)
            && change.columns
            && old != now
        {
            let at = change.shift.index(old.start_col + *column).ok_or(Gone)?;
            *column = at.checked_sub(now.start_col).ok_or(Gone)?;
        }
        Ok(())
    }

    fn insertion(&mut self, on: On, axis: DataAxis, whole: bool, range: &mut Range) -> Kept {
        let Some((change, mut oriented)) = self.along(on, axis, whole, *range) else {
            return self.across(on, axis, whole, range);
        };
        let first = oriented.start_row;
        let start = match change.shift {
            // The tie: the later in the order goes after the earlier.
            Shift::Insert { at, count } if first > at || (first == at && self.past_first) => {
                first + count
            }
            Shift::Insert { .. } => first,
            Shift::Delete { start, end } if first > end => first - (end - start + 1),
            // Where the deleted ones were.
            Shift::Delete { start, .. } => first.min(start),
        };
        let size = oriented.end_row - oriented.start_row;
        if start + size >= limit(change) {
            return Err(Gone);
        }
        oriented.start_row = start;
        oriented.end_row = start + size;
        *range = orient(change, oriented);
        Ok(())
    }

    fn deletion(&mut self, on: On, axis: DataAxis, whole: bool, range: &mut Range) -> Kept {
        let Some((change, oriented)) = self.along(on, axis, whole, *range) else {
            return self.across(on, axis, whole, range);
        };
        let (first, last) = (oriented.start_row, oriented.end_row);
        let last_line = limit(change) - 1;
        let spans: Vec<(u32, u32)> = match change.shift {
            Shift::Insert { at, count } if at <= first => vec![(first + count, last + count)],
            // Rows inserted among those deleted stay: the deletion is split around them, the
            // lower part first so that the upper keeps its place.
            Shift::Insert { at, count } if at <= last => {
                vec![(at + count, last + count), (first, at - 1)]
            }
            Shift::Insert { .. } => vec![(first, last)],
            Shift::Delete { .. } => vec![change.shift.span(first, last).ok_or(Gone)?],
        };
        let mut pieces = spans
            .into_iter()
            .filter(|&(start, _)| start <= last_line)
            .map(|(start, end)| {
                orient(
                    change,
                    Range {
                        start_row: start,
                        end_row: end.min(last_line),
                        ..oriented
                    },
                )
            });
        *range = pieces.next().ok_or(Gone)?;
        self.pieces.extend(pieces.map(Piece::Range));
        Ok(())
    }

    fn table_lines(&mut self, table: &str, axis: DataAxis, start: &mut u32, end: &mut u32) -> Kept {
        let Some((_, found)) = find_table(self.book, table) else {
            return Ok(());
        };
        let mut area = found.range;
        if is_columns(axis) {
            (area.start_col, area.end_col) = (*start, *end);
        } else {
            (area.start_row, area.end_row) = (*start, *end);
        }
        self.deletion(On::Table(table), axis, false, &mut area)?;
        (*start, *end) = names::along(axis, area);
        Ok(())
    }

    fn data(&mut self, data: &mut DataRange) -> Kept {
        if self.removes(&data.sheet) {
            return Err(Gone);
        }
        if let Effect::Move { sheet, change, .. } = &self.effect
            && &data.sheet == sheet
        {
            data.range = moved_or_gone(*change, data.range).ok_or(Gone)?;
        }
        Ok(())
    }

    fn formula(&mut self, home: On, text: &mut String) {
        if let Some(next) = self.rewritten(home, text, false) {
            *text = next;
        }
    }

    fn definition(&mut self, home: On, text: &mut String) {
        if let Some(next) = self.rewritten(home, text, true) {
            *text = next;
        }
    }

    fn validation(
        &mut self,
        sheet: &str,
        range: &mut Range,
        rule: &mut Option<DataValidation>,
    ) -> Kept {
        if let Some(change) = self.change(On::Sheet(sheet)) {
            let mut parts = self
                .moved_rules(sheet, change, *range, rule.as_ref())
                .into_iter();
            (*range, *rule) = parts.next().ok_or(Gone)?;
            self.pieces
                .extend(parts.map(|(range, rule)| Piece::Rule(range, rule)));
        } else if let Some(rule) = rule {
            self.rule_references(sheet, rule);
        }
        Ok(())
    }

    fn snapshot(
        &mut self,
        sheet: &str,
        at: &mut CellRef,
        source: &mut ClipboardRange,
        paste: Paste,
    ) -> Kept {
        self.paste(sheet, at, source, paste)
    }

    fn validations(
        &mut self,
        sheet: &str,
        at: &mut CellRef,
        source: &mut Range,
        rules: &mut Vec<ClipboardValidation>,
    ) -> Kept {
        self.paste_validations(sheet, at, source, rules)
    }

    fn pivot(&mut self, sheet: &str, pivot: &mut PivotTable) -> Kept {
        if let Some(change) = self.change(On::Sheet(sheet)) {
            let mut anchor = ChartAnchor {
                row: pivot.anchor.row,
                col: pivot.anchor.col,
                dx: 0,
                dy: 0,
            };
            shift_anchor(&mut anchor, change);
            pivot.anchor = CellRef {
                row: anchor.row,
                col: anchor.col,
            };
        }
        if let Some((change, old, now)) = self.source_ranges(&pivot.source) {
            reindex(pivot, &field_map(old, now, change));
        }
        if let PivotSource::Range { sheet, range } = &mut pivot.source {
            // As the engine does: a sheet removed disconnects the pivots it was the source of.
            // One a restore takes away leaves them as they are, and none can be set on it.
            if let Effect::Gone { sheets, .. } = &self.effect
                && sheets.contains(sheet)
            {
                return Err(Gone);
            }
            if matches!(&self.effect, Effect::RemoveSheet { sheet: removed, .. } if removed == sheet)
            {
                pivot.source = PivotSource::Missing;
            } else if let Effect::Move {
                sheet: moved,
                change,
                ..
            } = &self.effect
                && sheet == moved
            {
                match moved_or_gone(*change, *range) {
                    Some(next) => *range = next,
                    None => pivot.source = PivotSource::Missing,
                }
            }
        }
        Ok(())
    }

    fn slicer(&mut self, sheet: &str, slicer: &mut Slicer) -> Kept {
        self.anchor(On::Sheet(sheet), &mut slicer.anchor);
        slicer.field = self.slicer_field(slicer).ok_or(Gone)?;
        Ok(())
    }

    fn restore(&mut self, restore: &mut Restore) -> Kept {
        // `None` leaves it as it is: the engine takes it after the change, or refuses it.
        if let Some(moved) = self.moved_restore(restore) {
            if moved == Restore::default() {
                return Err(Gone);
            }
            *restore = moved;
        }
        Ok(())
    }
}

/// Puts a piece of a split place into a copy of the operation, leaving the rest as it is.
struct Replace(Option<Piece>);

impl Places for Replace {
    fn sheet(&mut self, _: &str) -> Kept {
        Ok(())
    }
    fn home(&mut self, _: &mut String) {}
    fn position(&mut self, _: &str, _: &mut u32) {}
    fn object(&mut self, _: Kind, _: Option<&str>, _: &str) -> Kept {
        Ok(())
    }
    fn cell(&mut self, _: On, _: &mut CellRef) -> Kept {
        Ok(())
    }
    fn cell_or(&mut self, _: On, _: &mut CellRef, _: Option<CellRef>) {}
    fn area(&mut self, _: On, range: &mut Range) -> Kept {
        if let Some(Piece::Range(piece)) = self.0.take() {
            *range = piece;
        }
        Ok(())
    }
    fn areas(&mut self, _: On, _: &mut Vec<Range>) -> Kept {
        Ok(())
    }
    fn block(&mut self, _: On, _: &mut Range) -> Kept {
        Ok(())
    }
    fn table(&mut self, _: On, _: &mut Range) -> Kept {
        Ok(())
    }
    fn anchor(&mut self, _: On, _: &mut ChartAnchor) {}
    fn lines(&mut self, _: On, _: DataAxis, _: &mut u32, _: &mut u32) -> Kept {
        Ok(())
    }
    fn each_line(&mut self, _: On, axis: DataAxis, start: &mut u32, end: &mut u32) -> Kept {
        if let Some(Piece::Range(piece)) = self.0.take() {
            (*start, *end) = names::along(axis, piece);
        }
        Ok(())
    }
    fn line(&mut self, _: On, _: DataAxis, _: &mut u32) -> Kept {
        Ok(())
    }
    fn leading(&mut self, _: On, _: DataAxis, _: &mut u32) {}
    fn line_of(&mut self, _: On, _: Range, _: DataAxis, _: &mut u32) -> Kept {
        Ok(())
    }
    fn filter_column(&mut self, _: &str, _: &mut u32) -> Kept {
        Ok(())
    }
    fn table_column(&mut self, _: &str, _: &mut u32) -> Kept {
        Ok(())
    }
    fn insertion(&mut self, _: On, _: DataAxis, _: bool, _: &mut Range) -> Kept {
        Ok(())
    }
    fn deletion(&mut self, _: On, _: DataAxis, _: bool, range: &mut Range) -> Kept {
        self.area(On::Sheet(""), range)
    }
    fn table_lines(&mut self, _: &str, axis: DataAxis, start: &mut u32, end: &mut u32) -> Kept {
        if let Some(Piece::Range(piece)) = self.0.take() {
            (*start, *end) = names::along(axis, piece);
        }
        Ok(())
    }
    fn data(&mut self, _: &mut DataRange) -> Kept {
        Ok(())
    }
    fn formula(&mut self, _: On, _: &mut String) {}
    fn definition(&mut self, _: On, _: &mut String) {}
    fn validation(
        &mut self,
        _: &str,
        range: &mut Range,
        rule: &mut Option<DataValidation>,
    ) -> Kept {
        if let Some(Piece::Rule(piece, with)) = self.0.take() {
            *range = piece;
            *rule = with;
        }
        Ok(())
    }
    fn snapshot(&mut self, _: &str, _: &mut CellRef, _: &mut ClipboardRange, _: Paste) -> Kept {
        Ok(())
    }
    fn validations(
        &mut self,
        _: &str,
        _: &mut CellRef,
        _: &mut Range,
        _: &mut Vec<ClipboardValidation>,
    ) -> Kept {
        Ok(())
    }
    fn pivot(&mut self, _: &str, _: &mut PivotTable) -> Kept {
        Ok(())
    }
    fn slicer(&mut self, _: &str, _: &mut Slicer) -> Kept {
        Ok(())
    }
    fn restore(&mut self, _: &mut Restore) -> Kept {
        Ok(())
    }
}
