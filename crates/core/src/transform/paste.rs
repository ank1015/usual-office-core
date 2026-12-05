//! Copied cells, moved past a change. A copy is pasted by translating its formulas from where
//! they were copied to where they go; past a change, it is first made as if copied from where
//! it goes (so its formulas read as they will be written), then its formulas, cells, formats
//! and rules follow the change as the pasted cells would have.

use super::names::{Gone, Kept, On, Paste, Places};
use super::{Effect, Mover, orient};
use crate::objects::moves::{Moved, move_range, moved_or_gone, moved_pieces};
use crate::structure::Move;
use crate::{
    CellRef, ClipboardRange, ClipboardValidation, DataAxis, InsertShift, PasteMode, Range,
    translate_formula,
};

fn offset(range: Range, rows: i64, cols: i64) -> Option<Range> {
    let at = |index: u32, by: i64| u32::try_from(i64::from(index) + by).ok();
    Some(Range {
        start_row: at(range.start_row, rows)?,
        end_row: at(range.end_row, rows)?,
        start_col: at(range.start_col, cols)?,
        end_col: at(range.end_col, cols)?,
    })
}

fn distance(from: Range, to: Range) -> (i64, i64) {
    (
        i64::from(to.start_row) - i64::from(from.start_row),
        i64::from(to.start_col) - i64::from(from.start_col),
    )
}

/// Where copied cells go: `source`'s size, from `at`.
fn target(at: CellRef, source: Range) -> Option<Range> {
    let target = Range {
        start_row: at.row,
        start_col: at.col,
        end_row: at
            .row
            .checked_add(source.end_row.checked_sub(source.start_row)?)?,
        end_col: at
            .col
            .checked_add(source.end_col.checked_sub(source.start_col)?)?,
    };
    target.check().ok()?;
    Some(target)
}

/// The copied rules as if copied from `to`, which is the size of their source.
fn rebase_rules(rules: &mut [ClipboardValidation], from: Range, to: Range) -> Option<()> {
    let (rows, cols) = distance(from, to);
    for item in rules {
        let range = offset(item.range, rows, cols)?;
        item.rule = item.rule.translated(item.range, range).ok()?;
        item.range = range;
    }
    Some(())
}

/// The copy as if copied from `to`: what pasting it there writes, unchanged.
fn rebase(source: &mut ClipboardRange, to: Range) -> Option<()> {
    let (rows, cols) = distance(source.range, to);
    if (rows, cols) == (0, 0) {
        return Some(());
    }
    let mut moved = source.clone();
    for cell in &mut moved.cells {
        let at = offset(
            Range {
                start_row: cell.row,
                end_row: cell.row,
                start_col: cell.col,
                end_col: cell.col,
            },
            rows,
            cols,
        )?;
        (cell.row, cell.col) = (at.start_row, at.start_col);
        cell.input = translate_formula(&cell.input, rows, cols);
    }
    for format in &mut moved.formats {
        format.range = offset(format.range, rows, cols)?;
    }
    for border in &mut moved.borders {
        border.range = offset(border.range, rows, cols)?;
    }
    rebase_rules(&mut moved.validations, source.range, to)?;
    moved.range = to;
    *source = moved;
    Some(())
}

/// Moves what is copied by `rows` and `cols`, as it is: only where it is pasted changes.
fn offset_snapshot(source: &mut ClipboardRange, rows: i64, cols: i64) -> Option<()> {
    let mut moved = source.clone();
    moved.range = offset(source.range, rows, cols)?;
    for cell in &mut moved.cells {
        cell.row = u32::try_from(i64::from(cell.row) + rows).ok()?;
        cell.col = u32::try_from(i64::from(cell.col) + cols).ok()?;
    }
    for format in &mut moved.formats {
        format.range = offset(format.range, rows, cols)?;
    }
    for border in &mut moved.borders {
        border.range = offset(border.range, rows, cols)?;
    }
    for item in &mut moved.validations {
        item.range = offset(item.range, rows, cols)?;
    }
    *source = moved;
    Some(())
}

impl Mover<'_> {
    pub(super) fn paste(
        &mut self,
        sheet: &str,
        at: &mut CellRef,
        source: &mut ClipboardRange,
        paste: Paste,
    ) -> Kept {
        if paste == Paste::Over(PasteMode::LinkToSource) {
            // Links read the copied cells where they are now.
            let from = source.sheet.clone();
            if self.removes(&from) {
                return Err(Gone);
            }
            self.block(On::Sheet(&from), &mut source.range)?;
            return self.cell(On::Sheet(sheet), at);
        }
        if let Effect::Move { .. } = self.effect {
            let Some(to) = target(*at, source.range) else {
                return Ok(());
            };
            if rebase(source, to).is_none() {
                return Ok(());
            }
        }
        for cell in &mut source.cells {
            self.formula(On::Sheet(sheet), &mut cell.input);
        }
        let Some(change) = self.change(On::Sheet(sheet)) else {
            for item in &mut source.validations {
                self.rule_references(sheet, &mut item.rule);
            }
            return Ok(());
        };
        let target = source.range;
        if let Paste::Insert(shift) = paste {
            // New cells go in where they were meant to: only that place moves.
            let axis = match shift {
                InsertShift::Down => DataAxis::Rows,
                InsertShift::Right => DataAxis::Columns,
            };
            let mut moved = target;
            self.insertion(On::Sheet(sheet), axis, false, &mut moved)?;
            for item in &mut source.validations {
                self.rule_references(sheet, &mut item.rule);
            }
            let (rows, cols) = distance(target, moved);
            if offset_snapshot(source, rows, cols).is_some() {
                *at = CellRef {
                    row: moved.start_row,
                    col: moved.start_col,
                };
            }
            return Ok(());
        }
        match move_range(change, target) {
            Moved::Gone => return Err(Gone),
            Moved::Same | Moved::Split => {
                for item in &mut source.validations {
                    self.rule_references(sheet, &mut item.rule);
                }
                return Ok(());
            }
            Moved::To(_) => {}
        }
        self.moved_copy(sheet, change, target, at, source)
    }

    /// Copied cells pasted where the change moves cells: they follow it, as the pasted cells
    /// would have.
    fn moved_copy(
        &self,
        sheet: &str,
        change: Move,
        target: Range,
        at: &mut CellRef,
        source: &mut ClipboardRange,
    ) -> Kept {
        let now = moved_or_gone(change, target).ok_or(Gone)?;
        source.cells.retain_mut(|cell| {
            change
                .cell(CellRef {
                    row: cell.row,
                    col: cell.col,
                })
                .is_some_and(|at| {
                    (cell.row, cell.col) = (at.row, at.col);
                    now.has(at)
                })
        });
        source.formats = std::mem::take(&mut source.formats)
            .into_iter()
            .flat_map(|format| {
                moved_pieces(change, format.range)
                    .into_iter()
                    .filter_map(|range| range.intersection(now))
                    .map(move |range| crate::ClipboardFormat {
                        range,
                        format: format.format.clone(),
                    })
            })
            .collect();
        source.borders = std::mem::take(&mut source.borders)
            .into_iter()
            .flat_map(|border| {
                let edges = edge_range(now, border.vertical);
                moved_pieces(change, border.range)
                    .into_iter()
                    .filter_map(move |range| range.intersection(edges))
                    .map(move |range| crate::ClipboardBorder {
                        range,
                        vertical: border.vertical,
                        border: border.border.clone(),
                    })
            })
            .collect();
        source.validations = std::mem::take(&mut source.validations)
            .into_iter()
            .flat_map(|item| {
                self.moved_rules(sheet, change, item.range, Some(&item.rule))
                    .into_iter()
                    .filter_map(|(range, rule)| {
                        Some(ClipboardValidation {
                            range: range.intersection(now)?,
                            rule: rule?,
                        })
                    })
            })
            .collect();
        source.widths = moved_widths(change, target, now, &source.widths);
        source.range = now;
        *at = CellRef {
            row: now.start_row,
            col: now.start_col,
        };
        Ok(())
    }

    pub(super) fn paste_validations(
        &mut self,
        sheet: &str,
        at: &mut CellRef,
        source: &mut Range,
        rules: &mut Vec<ClipboardValidation>,
    ) -> Kept {
        if let Effect::Move { .. } = self.effect {
            let Some(to) = target(*at, *source) else {
                return Ok(());
            };
            let mut moved = rules.clone();
            if rebase_rules(&mut moved, *source, to).is_none() {
                return Ok(());
            }
            *rules = moved;
            *source = to;
        }
        let Some(change) = self
            .change(On::Sheet(sheet))
            .filter(|&change| matches!(move_range(change, *source), Moved::To(_) | Moved::Gone))
        else {
            for item in rules.iter_mut() {
                self.rule_references(sheet, &mut item.rule);
            }
            return Ok(());
        };
        let now = moved_or_gone(change, *source).ok_or(Gone)?;
        *rules = std::mem::take(rules)
            .into_iter()
            .flat_map(|item| {
                self.moved_rules(sheet, change, item.range, Some(&item.rule))
                    .into_iter()
                    .filter_map(|(range, rule)| {
                        Some(ClipboardValidation {
                            range: range.intersection(now)?,
                            rule: rule?,
                        })
                    })
            })
            .collect();
        *source = now;
        *at = CellRef {
            row: now.start_row,
            col: now.start_col,
        };
        Ok(())
    }
}

/// The lines along a range's cells: one more than its rows (or columns), its edges.
fn edge_range(range: Range, vertical: bool) -> Range {
    Range {
        end_row: range.end_row + u32::from(!vertical),
        end_col: range.end_col + u32::from(vertical),
        ..range
    }
}

/// The copied columns' widths, for the columns pasted after the change: a column inserted
/// among them has the width of the one before it.
fn moved_widths(change: Move, before: Range, now: Range, widths: &[u32]) -> Vec<u32> {
    if widths.is_empty() || !change.columns || change.band.is_some() {
        return widths.to_vec();
    }
    let old = orient(change, before);
    let mut moved = Vec::with_capacity(widths.len());
    for col in now.start_col..=now.end_col {
        let width = (old.start_row..=old.end_row)
            .position(|from| change.shift.index(from) == Some(col))
            .and_then(|i| widths.get(i).copied())
            .or_else(|| moved.last().copied())
            .unwrap_or(widths[0]);
        moved.push(width);
    }
    moved
}
