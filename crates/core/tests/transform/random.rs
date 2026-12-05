//! Random workbooks, random changes and random operations made on them at the same time.

use serde_json::{Value as Json, json};
use usual_core::{CellRef, Op, Workbook};

use super::{ONE, TWO, apply_all, differs_by_design, op, structural};

/// Random numbers from a seed (xorshift64*): the same seed, the same run.
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    /// From 0 to `n - 1`.
    fn below(&mut self, n: u32) -> u32 {
        (self.next() % u64::from(n)) as u32
    }

    fn chance(&mut self, percent: u32) -> bool {
        self.below(100) < percent
    }
}

/// The part of a sheet the random operations work in, so that they meet often.
const ROWS: u32 = 12;
const COLS: u32 = 8;

fn sheet(r: &mut Random) -> &'static str {
    if r.chance(75) { ONE } else { TWO }
}

fn cell(r: &mut Random) -> CellRef {
    CellRef {
        row: r.below(ROWS),
        col: r.below(COLS),
    }
}

fn address(r: &mut Random) -> String {
    let at = cell(r);
    let dollar = |r: &mut Random| if r.chance(20) { "$" } else { "" };
    let a1 = at.to_a1();
    let split = a1.find(|c: char| c.is_ascii_digit()).unwrap();
    format!("{}{}{}{}", dollar(r), &a1[..split], dollar(r), &a1[split..])
}

fn range(r: &mut Random) -> Json {
    let (a, b) = (cell(r), cell(r));
    json!({
        "startRow": a.row.min(b.row),
        "startCol": a.col.min(b.col),
        "endRow": a.row.max(b.row),
        "endCol": a.col.max(b.col),
    })
}

fn lines(r: &mut Random, limit: u32) -> (u32, u32) {
    let (a, b) = (r.below(limit), r.below(limit));
    (a.min(b), a.max(b))
}

fn input(r: &mut Random) -> String {
    match r.below(6) {
        0 => r.below(100).to_string(),
        1 => format!("text {}", r.below(10)),
        2 => format!("={}+{}", address(r), address(r)),
        3 => {
            let (a, b) = (cell(r), cell(r));
            let (a, b) = (
                CellRef {
                    row: a.row.min(b.row),
                    col: a.col.min(b.col),
                },
                CellRef {
                    row: a.row.max(b.row),
                    col: a.col.max(b.col),
                },
            );
            format!("=SUM({}:{})", a.to_a1(), b.to_a1())
        }
        4 => format!("=Data!{}*2", address(r)),
        _ => format!("=Sheet1!{}-1", address(r)),
    }
}

fn set_cell(r: &mut Random) -> Json {
    let at = cell(r);
    json!({ "type": "setCell", "sheet": sheet(r), "row": at.row, "col": at.col,
        "input": input(r) })
}

/// A change that moves where things are.
fn change(r: &mut Random) -> Json {
    let sheet = sheet(r);
    let (start, end) = lines(r, ROWS);
    let (first, last) = lines(r, COLS);
    let count = 1 + r.below(3);
    match r.below(10) {
        // Rows inserted and deleted most, as people do.
        0 | 8 => json!({ "type": "insertRows", "sheet": sheet, "at": start, "count": count }),
        1 => json!({ "type": "deleteRows", "sheet": sheet, "start": start, "end": end }),
        2 => json!({ "type": "insertColumns", "sheet": sheet, "at": first, "count": count }),
        3 => json!({ "type": "deleteColumns", "sheet": sheet, "start": first, "end": last }),
        4 => json!({ "type": "insertCells", "sheet": sheet, "range": range(r),
            "shift": if r.chance(50) { "down" } else { "right" } }),
        5 => json!({ "type": "deleteCells", "sheet": sheet, "range": range(r),
            "shift": if r.chance(50) { "up" } else { "left" } }),
        6 => json!({ "type": "removeSheet", "sheet": TWO }),
        7 => json!({ "type": "renameSheet", "sheet": TWO, "name": "Figures" }),
        _ => json!({ "type": "deleteRows", "sheet": sheet, "start": start, "end": start }),
    }
}

/// An operation of one of the kinds that name cells, ranges or lines.
fn operation(r: &mut Random) -> Json {
    let sheet = sheet(r);
    let at = cell(r);
    let (start, end) = lines(r, ROWS);
    let pen = json!({ "style": "solid", "color": "#112233" });
    let id = format!("x{}", r.below(1000));
    match r.below(26) {
        0..=3 => set_cell(r),
        4 => json!({ "type": "setFormat", "sheet": sheet, "range": range(r),
            "format": { "italic": true } }),
        5 => json!({ "type": "setBorders", "sheet": sheet, "range": range(r),
            "borders": { "top": pen } }),
        6 => json!({ "type": "clearCells", "sheet": sheet, "ranges": [range(r), range(r)] }),
        7 => json!({ "type": "setNote", "sheet": sheet, "row": at.row, "col": at.col,
            "text": "note" }),
        8 => json!({ "type": "setLink", "sheet": sheet, "row": at.row, "col": at.col,
            "url": "https://example.com" }),
        9 => json!({ "type": "addComment", "sheet": sheet, "row": at.row, "col": at.col,
            "id": id, "author": "A", "text": "c", "at": 0 }),
        10 => json!({ "type": "setDataValidation", "sheet": sheet, "range": range(r),
            "rule": { "criteria": { "type": "custom",
                "formula": format!("={}>{}", address(r), address(r)) },
            "ignoreBlank": true } }),
        11 => json!({ "type": "setConditionalRule", "sheet": sheet, "rule": { "id": id,
            "ranges": [range(r)], "anchor": { "row": at.row, "col": at.col },
            "effect": { "type": "condition",
                "condition": { "type": "customFormula",
                    "formula": format!("={}>1", address(r)) },
                "format": { "bold": true } } } }),
        12 => json!({ "type": "hideRows", "sheet": sheet, "start": start, "end": end }),
        13 => json!({ "type": "setColumnWidth", "sheet": sheet, "start": at.col.min(3),
            "end": at.col.max(3), "width": 44 }),
        14 => json!({ "type": "groupLines", "sheet": sheet, "axis": "rows", "start": start,
            "end": end, "id": id }),
        15 => json!({ "type": "freeze", "sheet": sheet, "rows": start, "columns": at.col }),
        16 => json!({ "type": "setPrintAreas", "sheet": sheet, "areas": [range(r)] }),
        17 => json!({ "type": "addChart", "sheet": sheet, "id": id,
            "spec": { "kind": "line",
                "series": [{ "range": { "sheet": TWO, "range": range(r) } }] },
            "anchor": { "row": at.row, "col": at.col, "dx": 0, "dy": 0 },
            "width": 100, "height": 100 }),
        18 => json!({ "type": "setDefinedName", "definition": { "id": id, "name": "Named",
            "sheet": sheet, "refersTo": format!("={}", address(r)),
            "anchor": { "row": at.row, "col": at.col } } }),
        19 => json!({ "type": "merge", "sheet": sheet, "range": range(r), "how": "all" }),
        20 => json!({ "type": "setFilter", "sheet": sheet, "range": range(r) }),
        21 => json!({ "type": "addTable", "sheet": sheet, "id": id, "range": range(r),
            "name": format!("T{id}"), "hasHeader": false }),
        22 => json!({ "type": "setPageBreak", "sheet": sheet, "row": start, "enabled": true }),
        _ => change(r),
    }
}

/// A random workbook: two sheets with inputs, formats, a merge, notes, a rule and a group.
fn workbook(r: &mut Random) -> Workbook {
    let mut book = Workbook::new();
    book.apply(op(json!({ "type": "addSheet", "id": TWO, "name": "Data" })))
        .unwrap();
    for _ in 0..12 + r.below(20) {
        let _ = book.apply(op(set_cell(r)));
    }
    for _ in 0..r.below(6) {
        let mut made = operation(r);
        // No structural changes here: the workbook is what both copies start from.
        if structural(&op(made.clone())) {
            made = set_cell(r);
        }
        let _ = book.apply(op(made));
    }
    book
}

/// The cells an operation that acts next to others names, where they are after `past`:
/// `None` for any other operation.
fn intended(book: &Workbook, made: &Op, past: &Op) -> Option<Vec<(String, CellRef)>> {
    let (sheet, range) = match made {
        Op::SetFormat { sheet, range, .. } | Op::SetDataValidation { sheet, range, .. } => {
            (sheet, *range)
        }
        Op::GroupLines {
            sheet, start, end, ..
        } => (
            sheet,
            serde_json::from_value(json!({ "startRow": start, "startCol": 0, "endRow": end,
                "endCol": 0 }))
            .unwrap(),
        ),
        _ => return None,
    };
    let mut cells = Vec::new();
    for row in range.start_row..=range.end_row {
        for col in range.start_col..=range.end_col {
            let probe = Op::SetCell {
                sheet: sheet.clone(),
                row,
                col,
                input: "1".into(),
            };
            // Where the cell is after the change, as a cell's edit is moved.
            for moved in book.transform(&probe, past) {
                if let Op::SetCell {
                    sheet, row, col, ..
                } = moved
                {
                    cells.push((sheet, CellRef { row, col }));
                }
            }
        }
    }
    Some(cells)
}

/// A workbook of only the inputs of a workbook's cells that are not formulas, its notes and
/// its links.
fn typed(book: &Workbook) -> Workbook {
    let mut typed = Workbook::new();
    for info in book.sheets() {
        if info.id != ONE {
            typed
                .apply(op(
                    json!({ "type": "addSheet", "id": info.id, "name": info.id }),
                ))
                .unwrap();
        }
        for cell in book.cells(&info.id).unwrap() {
            if !cell.input.starts_with('=') {
                typed
                    .apply(Op::SetCell {
                        sheet: info.id.clone(),
                        row: cell.row,
                        col: cell.col,
                        input: cell.input,
                    })
                    .unwrap();
            }
        }
        for note in book.notes(&info.id).unwrap() {
            typed
                .apply(op(
                    json!({ "type": "setNote", "sheet": info.id, "row": note.row,
                    "col": note.col, "text": note.text }),
                ))
                .unwrap();
        }
        for link in book.links(&info.id).unwrap() {
            typed
                .apply(op(
                    json!({ "type": "setLink", "sheet": info.id, "row": link.row,
                    "col": link.col, "url": link.url }),
                ))
                .unwrap();
        }
    }
    typed
}

fn file(book: &Workbook) -> Json {
    super::contents(book)
}

/// For random workbooks, changes and operations made on them at the same time: the moved
/// operation is never refused after the change (what it named is there, or it was dropped);
/// it ends the workbook as making it first and applying the change after does, but for the
/// differences by design; and two changes of whole rows and columns end the same in either
/// order.
#[test]
fn random_operations_moved_past_random_changes() {
    let (mut tried, mut compared, mut swapped) = (0, 0, 0);
    let mut failures = Vec::new();
    let seeds: u64 = std::env::var("TRANSFORM_SEEDS")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(2000);
    for seed in 1..=seeds {
        let mut r = Random(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let book = workbook(&mut r);
        let past = op(change(&mut r));
        let made = op(operation(&mut r));
        let mut after = book.clone();
        if after.apply(past.clone()).is_err() || book.clone().apply(made.clone()).is_err() {
            continue;
        }
        tried += 1;
        let moved = book.transform(&made, &past);
        let mut first = after.clone();
        if let Some(e) = moved.iter().find_map(|op| first.apply(op.clone()).err()) {
            failures.push(format!("seed {seed}: refused ({e})\n  op:    {made:?}\n  moved: {moved:?}\n  past:  {past:?}"));
            continue;
        }
        let second = if structural(&made) {
            let whole = |op: &Op| {
                matches!(
                    op,
                    Op::InsertRows { .. }
                        | Op::DeleteRows { .. }
                        | Op::InsertColumns { .. }
                        | Op::DeleteColumns { .. }
                )
            };
            if !(whole(&made) && whole(&past)) {
                continue;
            }
            swapped += 1;
            let mut ops = vec![made.clone()];
            ops.extend(book.transform_ordered(&past, &made, false));
            ops
        } else {
            vec![made.clone(), past.clone()]
        };
        if differs_by_design(&made, &past) {
            continue;
        }
        let Some(second) = apply_all(&book, &second) else {
            continue;
        };
        compared += 1;
        // What these do next to the cells they name depends on what is there (a format or rule
        // next to one joins it, and grows with rows inserted at its edge; groups side by side
        // join): they are compared on their own cells.
        if let Some(cells) = intended(&book, &made, &past) {
            let differ = cells.iter().find(|(sheet, at)| {
                let format = |b: &Workbook| b.format(sheet, at.row, at.col).ok();
                let rule = |b: &Workbook| b.data_validation(sheet, *at).ok();
                let grouped = |b: &Workbook| {
                    b.outline_groups(sheet).is_ok_and(|groups| {
                        groups.iter().any(|g| (g.start..=g.end).contains(&at.row))
                    })
                };
                format(&first) != format(&second)
                    || rule(&first) != rule(&second)
                    || grouped(&first) != grouped(&second)
            });
            if let Some((sheet, at)) = differ {
                failures.push(format!(
                    "seed {seed}: differs at {sheet} {}\n  op:    {made:?}\n  moved: {moved:?}\n  past:  {past:?}",
                    at.to_a1()
                ));
            }
            continue;
        }
        // Two structural changes in either order put what was typed in the same places; the
        // references of formulas, a range's extent most, are not the same in both orders.
        let (first, second) = if structural(&made) {
            (typed(&first), typed(&second))
        } else {
            (first, second)
        };
        if file(&first) != file(&second) {
            let mut paths = Vec::new();
            super::diff("", &file(&first), &file(&second), &mut paths);
            failures.push(format!(
                "seed {seed}: differs\n  op:    {made:?}\n  moved: {moved:?}\n  past:  {past:?}\n  diff:  {}",
                paths.join("\n         ")
            ));
        }
    }
    eprintln!("{tried} tried, {compared} compared, {swapped} swapped");
    assert!(
        failures.is_empty(),
        "{} of {tried}:\n{}",
        failures.len(),
        failures.join("\n")
    );
    assert!(
        tried > 300 && compared > 150 && swapped > 10,
        "{tried} tried, {compared} compared, {swapped} swapped"
    );
}
