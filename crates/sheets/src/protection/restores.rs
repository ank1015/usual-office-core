//! A restore on a protected sheet, checked as the operations it reverses are (CHANGE-ENV-003):
//! by what it puts back, so that every copy gives the same answer whatever it remembers.

use std::collections::BTreeSet;

use serde::Serialize;
use serde_json::Value as Json;

use super::AllowedAction as Action;
use crate::range::Regions;
use crate::restore::{Identified, ListRestore, RegionsRestore, put_list, put_regions};
use crate::sheet::Sheet;
use crate::{CellFormat, CellRef, Error, Range, SheetParts, Workbook};

impl Workbook {
    /// Whether whoever applies it may put these parts back into a protected sheet they have not
    /// unlocked. Each part is allowed as the operations that change it are: cells that can
    /// receive input, formats with Format cells, and so on. A part they may not change is
    /// allowed when it changes only references (a formula's, a chart's or a pivot table's
    /// source, a validation's list), as renaming a sheet or table, or moving cells, rewrites
    /// them on every sheet that refers to it.
    #[allow(clippy::too_many_lines)]
    pub(super) fn restore_permitted_on(
        &self,
        data: &Sheet,
        parts: &SheetParts,
    ) -> Result<bool, Error> {
        let allowed = |action| data.protection.allowed.contains(&action);
        let editable = |at: CellRef| self.editable_range(&data.id, single(at));
        let SheetParts {
            protection,
            cached,
            view: _,
            name: _,
            color: _,
            hidden: _,
            cells,
            formats,
            horizontal,
            vertical,
            validation,
            merges,
            rows,
            columns,
            page_layout: _,
            outlines,
            links,
            notes,
            comments,
            conditional_rules,
            filter,
            tables,
            charts,
            drawings,
            pivots,
            slicers,
        } = parts;
        // As `setSheetProtection` is: a sheet with a password keeps its protection.
        if protection
            .as_ref()
            .is_some_and(|p| *p != data.protection && data.protection.password.is_some())
        {
            return Ok(false);
        }
        let mut rewritten = BTreeSet::new();
        for cell in cells.iter().flatten() {
            let at = CellRef {
                row: cell.row,
                col: cell.col,
            };
            let now = data.cells.get_input_cow(at);
            if now.as_deref() == cell.input.as_deref() {
                continue;
            }
            if let (Some(now), Some(was)) = (now.as_deref(), cell.input.as_deref())
                && crate::formula::same_but_references(now, was)
            {
                rewritten.insert(at);
            } else if !editable(at)? {
                return Ok(false);
            }
        }
        // A formula's last result goes with its input.
        if let Some(cached) = cached {
            let after: std::collections::BTreeMap<_, _> =
                cached.iter().map(|c| (c.at, &c.value)).collect();
            let places: BTreeSet<CellRef> =
                data.cached.keys().chain(after.keys()).copied().collect();
            for at in places {
                if data.cached.get(&at) != after.get(&at).copied()
                    && !rewritten.contains(&at)
                    && !editable(at)?
                {
                    return Ok(false);
                }
            }
        }
        for cell in links.iter().flatten() {
            let at = CellRef {
                row: cell.row,
                col: cell.col,
            };
            if data.objects.links.get(&at) != cell.text.as_ref()
                && !(allowed(Action::InsertHyperlinks) && editable(at)?)
            {
                return Ok(false);
            }
        }
        for cell in notes.iter().flatten() {
            let at = CellRef {
                row: cell.row,
                col: cell.col,
            };
            let now = data.objects.notes.get(&at);
            let same = now.map(|n| (&n.text, &n.author))
                == cell.text.as_ref().map(|text| (text, &cell.author));
            if !same && !allowed(Action::EditObjects) {
                return Ok(false);
            }
        }
        if let Some(formats) = formats
            && !(allowed(Action::FormatCells) && keeps_locks(&data.formats, &self.styles, formats))
        {
            return Ok(false);
        }
        if (horizontal.is_some() || vertical.is_some()) && !allowed(Action::FormatCells) {
            return Ok(false);
        }
        if let Some(validation) = validation {
            let mut after = data.validation.clone();
            put_regions(&mut after, Some(validation.clone()));
            if !same_but_references(data.validation.as_slice(), after.as_slice()) {
                return Ok(false);
            }
        }
        if merges.as_ref().is_some_and(|m| *m != data.merges)
            || outlines.as_ref().is_some_and(|o| *o != data.outlines)
        {
            return Ok(false);
        }
        // Filtering hides rows, as Use AutoFilter allows.
        if rows.as_ref().is_some_and(|r| {
            *r != data.rows.state()
                && !allowed(Action::FormatRows)
                && !allowed(Action::UseAutoFilter)
        }) || columns
            .as_ref()
            .is_some_and(|c| *c != data.columns.state() && !allowed(Action::FormatColumns))
        {
            return Ok(false);
        }
        if let Some(was) = filter {
            // The criteria or the sort of the filter that is there.
            let same_range = was
                .as_ref()
                .zip(data.objects.filter.as_ref())
                .is_some_and(|(was, now)| was.range == now.range);
            let criteria = same_range && (allowed(Action::UseAutoFilter) || allowed(Action::Sort));
            if !criteria && !same_but_references(&data.objects.filter, was) {
                return Ok(false);
            }
        }
        let objects = &data.objects;
        let insert = &objects.insert;
        Ok(list_allowed(
            &objects.comments,
            comments.as_ref(),
            allowed(Action::EditObjects),
        ) && list_allowed(
            &objects.conditional_rules,
            conditional_rules.as_ref(),
            allowed(Action::FormatCells),
        ) && list_allowed(&objects.tables, tables.as_ref(), false)
            && list_allowed(
                &objects.charts,
                charts.as_ref(),
                allowed(Action::EditObjects),
            )
            && list_allowed(
                &insert.drawings,
                drawings.as_ref(),
                allowed(Action::EditObjects),
            )
            && list_allowed(
                &insert.pivots,
                pivots.as_ref(),
                allowed(Action::UsePivotTable),
            )
            && list_allowed(
                &insert.slicers,
                slicers.as_ref(),
                allowed(Action::EditObjects),
            ))
    }
}

fn single(at: CellRef) -> Range {
    Range {
        start_row: at.row,
        end_row: at.row,
        start_col: at.col,
        end_col: at.col,
    }
}

/// Whether objects put back are allowed: by the action that edits them, or because they differ
/// only in their references.
fn list_allowed<T: Identified + Clone + Serialize>(
    current: &[T],
    restore: Option<&ListRestore<T>>,
    action: bool,
) -> bool {
    let Some(restore) = restore else {
        return true;
    };
    if action {
        return true;
    }
    let mut after = current.to_vec();
    put_list(&mut after, Some(restore.clone()));
    same_but_references(current, &after)
}

/// Whether formats put back leave every cell locked or unlocked, hidden or shown, as it is:
/// Format cells never changes those.
fn keeps_locks(
    current: &Regions<crate::style_table::StyleId>,
    styles: &crate::style_table::StyleTable,
    restore: &RegionsRestore<CellFormat>,
) -> bool {
    let mut after_styles = styles.clone();
    let mut after = current.clone();
    crate::restore::put_format_regions(&mut after, &mut after_styles, Some(restore.clone()));
    let flagged = |regions: &Regions<crate::style_table::StyleId>,
                   table: &crate::style_table::StyleTable,
                   flag: fn(&CellFormat) -> bool|
     -> Vec<Range> {
        regions
            .iter()
            .filter(|r| flag(table.get(r.value)))
            .map(|r| r.range)
            .collect()
    };
    let unlocked = |f: &CellFormat| f.locked == Some(false);
    let hidden = |f: &CellFormat| f.hidden == Some(true);
    [unlocked as fn(&CellFormat) -> bool, hidden]
        .into_iter()
        .all(|flag| {
            let (before, after) = (
                flagged(current, styles, flag),
                flagged(&after, &after_styles, flag),
            );
            covers(&before, &after) && covers(&after, &before)
        })
}

/// Whether every cell of `inner` is in one of `outer`'s rectangles.
fn covers(outer: &[Range], inner: &[Range]) -> bool {
    inner.iter().all(|&range| {
        let mut remaining = vec![range];
        for &area in outer {
            remaining = remaining
                .into_iter()
                .flat_map(|part| match part.intersection(area) {
                    Some(inside) => part.around(inside).collect::<Vec<_>>(),
                    None => vec![part],
                })
                .collect();
            if remaining.is_empty() {
                return true;
            }
        }
        remaining.is_empty()
    })
}

/// Whether two values are the same but for their references: formulas that differ only in
/// them, and references to cells (`{ sheet, range }`) anywhere inside, including one that was
/// lost with its sheet (a source `missing` or `unavailable`, a chart's series gone).
fn same_but_references<T: Serialize + ?Sized>(a: &T, b: &T) -> bool {
    let (Ok(a), Ok(b)) = (serde_json::to_string(a), serde_json::to_string(b)) else {
        return false;
    };
    if a == b {
        return true;
    }
    match (
        serde_json::from_str::<Json>(&a),
        serde_json::from_str::<Json>(&b),
    ) {
        (Ok(a), Ok(b)) => same_json(&a, &b),
        _ => false,
    }
}

fn same_json(a: &Json, b: &Json) -> bool {
    match (a, b) {
        _ if a == b => true,
        (Json::String(a), Json::String(b)) => crate::formula::same_but_references(a, b),
        (Json::Array(a), Json::Array(b)) if a.len() == b.len() => {
            a.iter().zip(b).all(|(a, b)| same_json(a, b))
        }
        (Json::Array(a), Json::Array(b)) => {
            let (long, short) = if a.len() > b.len() { (a, b) } else { (b, a) };
            let mut kept = short.iter().peekable();
            for item in long {
                if kept.peek().is_some_and(|k| same_json(item, k)) {
                    kept.next();
                } else if !holds_reference(item) {
                    return false;
                }
            }
            kept.next().is_none()
        }
        (Json::Object(a), Json::Object(b)) => {
            if (lost(a) && holds_reference(&Json::Object(b.clone())))
                || (lost(b) && holds_reference(&Json::Object(a.clone())))
            {
                return true;
            }
            let skip = reference(a) && reference(b);
            let keys = |o: &serde_json::Map<String, Json>| -> BTreeSet<String> {
                o.keys()
                    .filter(|k| !skip || (k.as_str() != "sheet" && k.as_str() != "range"))
                    .cloned()
                    .collect()
            };
            keys(a) == keys(b) && keys(a).iter().all(|k| same_json(&a[k], &b[k]))
        }
        _ => false,
    }
}

/// A reference to cells: `{ sheet, range }`, with anything else beside them.
fn reference(o: &serde_json::Map<String, Json>) -> bool {
    o.contains_key("sheet") && o.contains_key("range")
}

/// A reference, or a value with one directly inside.
fn holds_reference(value: &Json) -> bool {
    value
        .as_object()
        .is_some_and(|o| reference(o) || o.values().any(|v| v.as_object().is_some_and(reference)))
}

/// A source whose sheet is gone.
fn lost(o: &serde_json::Map<String, Json>) -> bool {
    o.len() == 1
        && matches!(
            o.get("type").and_then(Json::as_str),
            Some("missing" | "unavailable")
        )
}
