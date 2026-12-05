//! A restore (what undo applies) moved past a change, and what a restore or a replaced
//! workbook takes away from the operations moved past it.
//!
//! A restore names the parts it puts back exactly as they were: format rectangles to take out
//! and put in, the whole list of a sheet's merges, its rows' runs, objects whole. Moved past a
//! change that moves or takes away places, those must be as the engine moves them, or the
//! restore no longer fits the workbook (a rectangle to take out is not there) and is refused.
//! So it is not moved place by place: both are applied, in both orders, to copies that work
//! nothing out, and the moved restore is what differs, as a reverse is found (`reverse.rs`).
//! It then ends the workbook as it would have ended had it been applied first.

use crate::restore::{Identified, ListRestore};
use crate::reverse::Scope;
use crate::{Op, Restore, Workbook};

use super::{Effect, Kind, Mover, On};

impl Effect {
    /// What a restore takes away: the sheets it drops, and the objects left out of the lists
    /// it puts back.
    pub(super) fn restored(book: &Workbook, restore: &Restore) -> Self {
        let mut objects = Vec::new();
        for part in &restore.sheets {
            let Some(sheet) = book.sheets.iter().find(|s| s.id == part.sheet) else {
                continue;
            };
            let (parts, have) = (&part.parts, &sheet.objects);
            let mut left_out = |kind, ids: Vec<&str>| {
                objects.extend(
                    ids.into_iter()
                        .map(|id| (kind, sheet.id.clone(), id.to_owned())),
                );
            };
            left_out(
                Kind::Comment,
                absent(&have.comments, parts.comments.as_ref()),
            );
            left_out(
                Kind::ConditionalRule,
                absent(&have.conditional_rules, parts.conditional_rules.as_ref()),
            );
            left_out(Kind::Table, absent(&have.tables, parts.tables.as_ref()));
            left_out(Kind::Chart, absent(&have.charts, parts.charts.as_ref()));
            left_out(
                Kind::Drawing,
                absent(&have.insert.drawings, parts.drawings.as_ref()),
            );
            left_out(
                Kind::Pivot,
                absent(&have.insert.pivots, parts.pivots.as_ref()),
            );
            left_out(
                Kind::Slicer,
                absent(&have.insert.slicers, parts.slicers.as_ref()),
            );
            left_out(
                Kind::Component,
                absent(&have.insert.components, parts.components.as_ref()),
            );
            if let Some(groups) = &parts.outlines {
                left_out(
                    Kind::Outline,
                    sheet
                        .outlines
                        .iter()
                        .filter(|g| !groups.iter().any(|kept| kept.id == g.id))
                        .map(|g| g.id.as_str())
                        .collect(),
                );
            }
            // A page put back without some of its elements.
            if let (Some(page), Some(had)) = (&parts.page, &sheet.page) {
                let kept = crate::page::ids_in(&page.html);
                objects.extend(
                    crate::page::ids_in(&had.html)
                        .into_iter()
                        .filter(|id| !kept.contains(id))
                        .map(|id| (Kind::Element, sheet.id.clone(), id)),
                );
            }
        }
        if let Some(names) = &restore.names {
            for name in book.formulas.names.values() {
                if !names.iter().any(|kept| kept.id == name.id) {
                    objects.push((Kind::DefinedName, String::new(), name.id.clone()));
                }
            }
        }
        if restore.drop.is_empty() && objects.is_empty() {
            return Self::Nothing;
        }
        Self::Gone {
            sheets: restore.drop.clone(),
            objects,
            count: (book.sheets.len() + restore.put.len()).saturating_sub(restore.drop.len()),
        }
    }

    /// What replacing the workbook takes away: the sheets the file does not have. Objects are
    /// not looked for (that would be reading the whole file): an operation on one the file
    /// does not have is left for the engine to refuse.
    pub(super) fn replaced(book: &Workbook, file: &str) -> Self {
        let Some(ids) = crate::file::sheet_ids(file) else {
            return Self::Nothing;
        };
        let sheets: Vec<String> = book
            .sheets
            .iter()
            .filter(|sheet| !ids.contains(&sheet.id))
            .map(|sheet| sheet.id.clone())
            .collect();
        if sheets.is_empty() {
            return Self::Nothing;
        }
        Self::Gone {
            sheets,
            objects: Vec::new(),
            count: ids.len(),
        }
    }
}

/// The IDs of the objects there that a list put back leaves out, and so takes away.
fn absent<'a, T: Identified>(have: &'a [T], restore: Option<&ListRestore<T>>) -> Vec<&'a str> {
    let Some(restore) = restore else {
        return Vec::new();
    };
    have.iter()
        .map(Identified::id)
        .filter(|id| !restore.order.iter().any(|kept| kept == id))
        .collect()
}

impl Mover<'_> {
    /// The restore that, applied after the change, ends the workbook as applying `restore`
    /// first and the change after it does (empty when that is nothing). `None` when the change
    /// is refused after the restore (it puts back a merge the change would cut, say): then the
    /// restore is left as it is, for the engine.
    pub(super) fn moved_restore(&self, restore: &Restore) -> Option<Restore> {
        let mut restore = restore.clone();
        // A sheet the change takes away is not taken away again; the order of sheets is put
        // back after the change, which may have taken one away.
        restore.drop.retain(|id| !self.removes(id));
        let order = restore.order.take().map(|mut order| {
            order.retain(|id| !self.removes(id));
            order
        });
        let mut after = self.book.shadow();
        after.apply_op(self.past.clone()).ok()?;
        let mut first = self.book.shadow();
        first.apply_op(Op::Restore(Box::new(restore))).ok()?;
        first.apply_op(self.past.clone()).ok()?;
        if let Some(order) = order {
            let order = Restore {
                order: Some(order),
                ..Restore::default()
            };
            first.apply_op(Op::Restore(Box::new(order))).ok()?;
        }
        let (mut moved, _) = after.since(&first.keep(&Scope::All));
        if let Effect::RenameSheet { .. } = self.effect {
            // A copy that works nothing out does not find the formulas a renaming rewrites
            // (the engine finds them by what it worked out): those the restore puts back are
            // rewritten here, as a formula typed at the same time is.
            let sheets = moved
                .sheets
                .iter_mut()
                .map(|part| (&part.sheet, &mut part.parts));
            let puts = moved.put.iter_mut().map(|put| (&put.id, &mut put.parts));
            for (sheet, parts) in sheets.chain(puts) {
                for cell in parts.cells.iter_mut().flatten() {
                    if let Some(input) = &mut cell.input
                        && let Some(next) = self.rewritten(On::Sheet(sheet), input, false)
                    {
                        *input = next;
                    }
                }
            }
        }
        Some(moved)
    }
}
