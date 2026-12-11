//! CHANGE-SAME-001, CHANGE-SAME-002, CHANGE-SAME-003, CHANGE-SAME-005: a change gives the same
//! workbook on every copy that applies it, whatever the copy's clock, recalculations, unlocked
//! sheets or calculation mode.

use super::common;

use common::{FIRST, clock, n};
use usual_sheets::{Access, CellRef, Clock, Op, Range, SortKey, Value, Workbook, file};

fn set_cell(address: &str, input: &str) -> Op {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    Op::SetCell {
        sheet: FIRST.into(),
        row,
        col,
        input: input.into(),
    }
}

fn values(book: &Workbook) -> Vec<(u32, u32, Value)> {
    book.cells(FIRST)
        .unwrap()
        .into_iter()
        .map(|cell| (cell.row, cell.col, cell.value))
        .collect()
}

fn shown(book: &Workbook, address: &str) -> Value {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    book.cell(FIRST, row, col)
        .unwrap()
        .map_or(Value::Empty, |cell| cell.value)
}

/// A copy of a workbook, as another device reads it from its file.
fn copy(book: &Workbook) -> Workbook {
    file::from_json(&file::to_json(book)).unwrap()
}

fn sort_rows(end_row: u32) -> Op {
    Op::SortRange {
        sheet: FIRST.into(),
        range: Range {
            start_row: 0,
            start_col: 0,
            end_row,
            end_col: 1,
        },
        keys: vec![SortKey {
            column: 0,
            ascending: true,
        }],
        has_header: false,
    }
}

fn random_book(at: Clock) -> Workbook {
    let mut book = Workbook::new();
    let mut ops: Vec<Op> = (1..=6)
        .map(|row| set_cell(&format!("A{row}"), "=RAND()"))
        .collect();
    ops.extend((1..=6).map(|row| set_cell(&format!("B{row}"), &row.to_string())));
    ops.push(set_cell("D1", "=RANDBETWEEN(1, 1000000)"));
    ops.push(set_cell("E1", "=RANDARRAY(2, 2)"));
    ops.push(set_cell("F1", "=A1*2"));
    book.apply_change(ops, at, "change-1").unwrap();
    book
}

#[test]
fn copies_show_the_same_random_numbers_whatever_either_recalculated() {
    let mut first = random_book(clock(2026, 3, 4, 9, 0));
    assert_eq!(first.last_change(), Some("change-1"));
    let mut second = copy(&first);
    assert_eq!(second.last_change(), Some("change-1"));
    assert_eq!(values(&second), values(&first));
    // Each copy works its volatile formulas out again for its own view, as often as it likes.
    let before = values(&first);
    first.set_clock(clock(2026, 3, 5, 10, 0));
    first.tick(clock(2026, 3, 6, 0, 1));
    first.tick(clock(2026, 3, 7, 0, 1));
    second.set_clock(clock(2031, 8, 1, 12, 0));
    assert_eq!(
        values(&first),
        before,
        "a recalculation moves no random number"
    );
    assert_eq!(values(&second), before);
    // A change sorts the rows by their random numbers: what it stores depends on them. A change
    // that works nothing out, as a column's width, starts them again too.
    let width = Op::SetColumnWidth {
        sheet: FIRST.into(),
        start: 2,
        end: 2,
        width: 120,
        automatic: None,
    };
    let changes = [sort_rows(5), set_cell("C1", "note"), width];
    for (i, change) in changes.into_iter().enumerate() {
        let id = format!("change-{}", i + 2);
        let at = clock(2026, 3, 8 + u32::try_from(i).unwrap(), 9, 0);
        first.apply_change(vec![change.clone()], at, &id).unwrap();
        second.apply_change(vec![change], at, &id).unwrap();
        assert_eq!(file::to_json(&first), file::to_json(&second));
        assert_eq!(values(&first), values(&second));
        assert_eq!(values(&copy(&first)), values(&first));
        assert_eq!(first.last_change(), Some(id.as_str()));
    }
    // What depends on a random number follows it.
    let Value::Number(a1) = shown(&first, "A1") else {
        panic!("RAND gives a number");
    };
    assert_eq!(shown(&first, "F1"), n(a1 * 2.0));
    // Another change's ID starts them elsewhere.
    let mut other = random_book(clock(2026, 3, 4, 9, 0));
    other
        .apply_change(
            vec![set_cell("C1", "x")],
            clock(2026, 3, 4, 9, 0),
            "change-x",
        )
        .unwrap();
    assert_ne!(shown(&other, "A1"), shown(&first, "A1"));
}

#[test]
fn edits_without_a_change_id_still_move_random_numbers_on() {
    let mut book = random_book(clock(2026, 3, 4, 9, 0));
    let before = shown(&book, "A1");
    book.apply(set_cell("C1", "x")).unwrap();
    assert_ne!(shown(&book, "A1"), before);
    // The latest change is still the one with an ID: a copy starts from it.
    assert_eq!(book.last_change(), Some("change-1"));
    assert_eq!(shown(&copy(&book), "A1"), before);
}

#[test]
fn a_change_keeps_what_its_own_clock_gives() {
    // Rows sorted by a key that depends on the date: before 2025 the rows keep their order,
    // after it they turn round.
    let mut first = Workbook::new();
    let mut ops: Vec<Op> = (1..=3)
        .map(|row| set_cell(&format!("A{row}"), "=IF(TODAY()>45658, -ROW(), ROW())"))
        .collect();
    ops.extend([
        set_cell("B1", "a"),
        set_cell("B2", "b"),
        set_cell("B3", "c"),
    ]);
    first
        .apply_change(ops, clock(2020, 6, 1, 12, 0), "change-1")
        .unwrap();
    let mut second = copy(&first);
    // The two devices' clocks and timezones differ, and neither matches the change's.
    first.set_clock(clock(2019, 1, 1, 0, 0));
    second.set_clock(Clock {
        utc_offset_minutes: 600.0,
        ..clock(2031, 12, 31, 23, 0)
    });
    let change = vec![
        sort_rows(2),
        set_cell("C1", "1/2"),
        set_cell("C2", "=TODAY()"),
    ];
    let at = clock(2026, 3, 4, 9, 0);
    first.apply_change(change.clone(), at, "change-2").unwrap();
    second.apply_change(change, at, "change-2").unwrap();
    assert_eq!(file::to_json(&first), file::to_json(&second));
    for book in [&first, &second] {
        assert_eq!(shown(book, "B1"), Value::Text("c".into()));
        // A date typed without a year is in the change's year: 2 January 2026.
        assert_eq!(shown(book, "C1"), n(46024.0));
        assert_eq!(shown(book, "C2"), n(46085.0));
    }
}

#[test]
fn a_clock_moving_on_never_changes_the_file() {
    let mut book = random_book(clock(2026, 3, 4, 9, 0));
    book.apply_change(
        vec![set_cell("C1", "=TODAY()"), set_cell("C2", "=NOW()")],
        clock(2026, 3, 4, 9, 0),
        "change-2",
    )
    .unwrap();
    let saved = file::to_json(&book);
    book.set_clock(clock(2027, 1, 1, 0, 0));
    assert!(book.tick(clock(2027, 1, 2, 0, 0)));
    assert_eq!(shown(&book, "C1"), n(46389.0));
    assert_eq!(file::to_json(&book), saved);
}

#[test]
fn a_refused_change_leaves_where_random_numbers_start() {
    let mut book = random_book(clock(2026, 3, 4, 9, 0));
    let before = book.clone();
    let refused = vec![
        set_cell("C1", "x"),
        Op::RemoveSheet {
            sheet: FIRST.into(),
        },
    ];
    assert!(
        book.apply_change(refused, clock(2026, 3, 5, 9, 0), "change-2")
            .is_err()
    );
    assert_eq!(book.last_change(), Some("change-1"));
    assert_eq!(values(&book), values(&before));
    for id in ["", &"x".repeat(65)] {
        assert_eq!(
            book.apply_change(vec![set_cell("C1", "x")], clock(2026, 3, 5, 9, 0), id)
                .unwrap_err()
                .code(),
            "invalid_data"
        );
    }
    book.apply_change(
        vec![set_cell("C1", "x")],
        clock(2026, 3, 5, 9, 0),
        &"x".repeat(64),
    )
    .unwrap();
}

#[test]
fn an_old_file_has_no_latest_change_and_a_bad_one_is_refused() {
    let saved = file::to_json(&Workbook::new());
    assert!(!saved.contains("lastChange"));
    assert_eq!(file::from_json(&saved).unwrap().last_change(), None);
    let mut json: serde_json::Value = serde_json::from_str(&saved).unwrap();
    json["lastChange"] = "".into();
    assert!(file::from_json(&json.to_string()).is_err());
}

#[test]
fn each_author_applies_changes_with_their_own_access() {
    let hash = usual_sheets::PasswordHash::new("secret", &[7; 16], 3).unwrap();
    let protection: usual_sheets::Protection = serde_json::from_value(serde_json::json!({
        "enabled": true,
        "password": hash,
    }))
    .unwrap();
    let at = clock(2026, 3, 4, 9, 0);
    let mut book = Workbook::new();
    book.apply_change(
        vec![
            set_cell("A1", "kept"),
            Op::SetSheetProtection {
                sheet: FIRST.into(),
                protection: Box::new(protection),
            },
        ],
        at,
        "protect",
    )
    .unwrap();
    let saved = file::to_json(&book);
    // A unlocks the sheet with its password; B does not know it.
    let mut a = Access::default();
    let mut b = Access::default();
    // An access holds unlocks alone: the owner, who protected the sheet, has unlocked none.
    let owner = book.swap_access(std::mem::take(&mut a));
    assert_eq!(owner, Access::default());
    book.access_protection(FIRST, None, "secret", false)
        .unwrap();
    assert!(book.protection_paused(FIRST));
    a = book.swap_access(b);
    assert!(!book.protection_paused(FIRST));
    let refused = book.apply_change(vec![set_cell("A1", "by b")], at, "b-1");
    assert_eq!(refused.unwrap_err().code(), "sheet_protected");
    b = book.swap_access(a);
    book.apply_change(vec![set_cell("A1", "by a")], at, "a-1")
        .unwrap();
    assert_eq!(shown(&book, "A1"), Value::Text("by a".into()));
    // The file never carries anyone's access.
    let unlocked = file::to_json(&book);
    a = book.swap_access(b);
    assert_eq!(file::to_json(&book), unlocked);
    assert!(!file::from_json(&unlocked).unwrap().protection_paused(FIRST));
    assert_ne!(saved, unlocked);
    // C unlocks it too; then A gives it a new password. C's unlock was for the old protection.
    let mut c = Access::default();
    b = book.swap_access(std::mem::take(&mut c));
    book.access_protection(FIRST, None, "secret", false)
        .unwrap();
    c = book.swap_access(a);
    let new_hash = usual_sheets::PasswordHash::new("other", &[9; 16], 3).unwrap();
    let renewed: usual_sheets::Protection = serde_json::from_value(serde_json::json!({
        "enabled": true,
        "password": new_hash,
    }))
    .unwrap();
    book.apply_change(
        vec![Op::SetSheetProtection {
            sheet: FIRST.into(),
            protection: Box::new(renewed),
        }],
        at,
        "a-2",
    )
    .unwrap();
    a = book.swap_access(c);
    assert!(!book.protection_paused(FIRST));
    let refused = book.apply_change(vec![set_cell("A1", "by c")], at, "c-1");
    assert_eq!(refused.unwrap_err().code(), "sheet_protected");
    drop((a, b, owner));
}

#[test]
fn a_copy_opened_in_manual_calculation_shows_what_the_original_shows() {
    let at = clock(2026, 12, 8, 9, 0);
    let mut book = Workbook::new();
    book.apply_change(
        vec![
            set_cell("A1", "1"),
            set_cell("B1", "=A1*2"),
            Op::SetCalculationMode {
                mode: usual_sheets::CalculationMode::Manual,
            },
        ],
        at,
        "c1",
    )
    .unwrap();
    book.apply_change(vec![set_cell("A1", "5")], at, "c2")
        .unwrap();
    assert_eq!(shown(&book, "B1"), n(2.0), "manual: B1 waits for Calculate");
    let other = copy(&book);
    assert_eq!(values(&other), values(&book));
    book.apply_change(vec![Op::CalculateWorkbook], at, "c3")
        .unwrap();
    let mut other = other;
    other
        .apply_change(vec![Op::CalculateWorkbook], at, "c3")
        .unwrap();
    assert_eq!(shown(&book, "B1"), n(10.0));
    assert_eq!(values(&other), values(&book));
}

#[test]
fn a_refused_change_reverses_its_sheets_parts_after_one_that_added_a_sheet() {
    // CHANGE-ENV-002: a change's sheets parts are applied one at a time, and when a later part
    // is refused they are reversed newest first, under the same access. Reversing the part that
    // added a sheet does not stop the part before it being reversed on a protected sheet.
    let hash = usual_sheets::PasswordHash::new("secret", &[7; 16], 3).unwrap();
    let protection: usual_sheets::Protection = serde_json::from_value(serde_json::json!({
        "enabled": true,
        "password": hash,
    }))
    .unwrap();
    let at = clock(2026, 3, 4, 9, 0);
    let mut book = Workbook::new();
    book.apply_change(
        vec![Op::SetSheetProtection {
            sheet: FIRST.into(),
            protection: Box::new(protection),
        }],
        at,
        "protect",
    )
    .unwrap();
    // Another author, who has not unlocked the sheet, colours its tab and adds a sheet.
    drop(book.swap_access(Access::default()));
    let before = file::to_json(&book);
    let colour = Op::SetSheetColor {
        sheet: FIRST.into(),
        color: Some("#ED7D31".into()),
    };
    let first = book.apply_change(vec![colour], at, "c1").unwrap().reverse;
    let added = Op::AddSheet {
        id: "added".into(),
        name: "Added".into(),
    };
    let second = book.apply_change(vec![added], at, "c1").unwrap().reverse;
    book.apply_change(second, at, "protect").unwrap();
    book.apply_change(first, at, "protect").unwrap();
    assert_eq!(file::to_json(&book), before);
}

#[test]
fn a_reverse_on_a_protected_sheet_is_accepted_alike_on_every_copy() {
    // CHANGE-ENV-003: Sheet1 is protected and refers to Sheet2. An author who has not unlocked
    // it renames Sheet2, which rewrites Sheet1's formula. Every copy accepts the reverse, which
    // changes that formula's references alone, whatever the copy remembers; and refuses one
    // that changes more.
    let hash = usual_sheets::PasswordHash::new("secret", &[7; 16], 3).unwrap();
    let protection: usual_sheets::Protection = serde_json::from_value(serde_json::json!({
        "enabled": true,
        "password": hash,
    }))
    .unwrap();
    let at = clock(2026, 3, 4, 9, 0);
    let mut first = Workbook::new();
    first
        .apply_change(
            vec![
                Op::AddSheet {
                    id: "second".into(),
                    name: "Sheet2".into(),
                },
                set_cell("A1", "=Sheet2!A1+SUM(Sheet2!A1:A3)"),
                Op::SetSheetProtection {
                    sheet: FIRST.into(),
                    protection: Box::new(protection),
                },
            ],
            at,
            "protect",
        )
        .unwrap();
    drop(first.swap_access(Access::default()));
    let mut second = copy(&first);
    let before = file::to_json(&first);
    let rename = vec![Op::RenameSheet {
        sheet: "second".into(),
        name: "Other".into(),
    }];
    let reverse = first
        .apply_change(rename.clone(), at, "rename")
        .unwrap()
        .reverse;
    let theirs = second.apply_change(rename, at, "rename").unwrap().reverse;
    assert_eq!(theirs, reverse);
    assert_eq!(file::to_json(&second), file::to_json(&first));
    let formula = |book: &Workbook| book.cell(FIRST, 0, 0).unwrap().map(|cell| cell.input);
    assert_eq!(
        formula(&first).as_deref(),
        Some("=Other!A1+SUM(Other!A1:A3)")
    );
    // The file, but for the latest change the grids keep (CHANGE-SAME-002).
    let saved = |book: &Workbook| {
        let mut json: serde_json::Value = serde_json::from_str(&file::to_json(book)).unwrap();
        json.as_object_mut().unwrap().remove("lastChange");
        json
    };
    let before = saved(&file::from_json(&before).unwrap());
    let renamed = saved(&first);
    // A third copy is read from the file after the rename.
    let mut third = copy(&first);
    for book in [&mut first, &mut second, &mut third] {
        // A restore that puts back more than the references is refused.
        for input in ["=Sheet2!A1*2", "42"] {
            let mut forged = reverse.clone();
            let Op::Restore(restore) = &mut forged[0] else {
                panic!("a rename is reversed by a restore");
            };
            let part = restore
                .sheets
                .iter_mut()
                .find(|s| s.sheet == FIRST)
                .unwrap();
            part.parts.cells.as_mut().unwrap()[0].input = Some(input.into());
            let refused = book.apply_change(forged, at, "forged").unwrap_err();
            assert_eq!(refused.code(), "sheet_protected", "{input}");
        }
        // Undone, done again and undone: accepted each time.
        let redo = book
            .apply_change(reverse.clone(), at, "rename:undo")
            .unwrap()
            .reverse;
        assert_eq!(saved(book), before);
        let undo = book.apply_change(redo, at, "rename").unwrap().reverse;
        assert_eq!(saved(book), renamed);
        book.apply_change(undo, at, "rename:undo").unwrap();
        assert_eq!(
            formula(book).as_deref(),
            Some("=Sheet2!A1+SUM(Sheet2!A1:A3)")
        );
    }
    assert_eq!(file::to_json(&first), file::to_json(&second));
    assert_eq!(file::to_json(&first), file::to_json(&third));
}
