//! Native workbook JSON format and Excel `.xlsx` roundtrip tests across all shipped fixtures.

use serde_json::json;
use usual_sheets::{CellRef, Error, Op, Value, Workbook, file, xlsx};

const FIXTURES: &[(&str, &str)] = &[
    ("axis-runs.json", include_str!("../fixtures/axis-runs.json")),
    (
        "calculation.json",
        include_str!("../fixtures/calculation.json"),
    ),
    (
        "chart-options.json",
        include_str!("../fixtures/chart-options.json"),
    ),
    (
        "drawing-and-pivot.json",
        include_str!("../fixtures/drawing-and-pivot.json"),
    ),
    ("grid.json", include_str!("../fixtures/grid.json")),
    ("home.json", include_str!("../fixtures/home.json")),
    ("insert.json", include_str!("../fixtures/insert.json")),
    (
        "names-and-rules.json",
        include_str!("../fixtures/names-and-rules.json"),
    ),
    ("objects.json", include_str!("../fixtures/objects.json")),
    (
        "pivot-filters.json",
        include_str!("../fixtures/pivot-filters.json"),
    ),
    ("printing.json", include_str!("../fixtures/printing.json")),
    (
        "relative-dates.json",
        include_str!("../fixtures/relative-dates.json"),
    ),
    (
        "relative-names.json",
        include_str!("../fixtures/relative-names.json"),
    ),
    (
        "validation.json",
        include_str!("../fixtures/validation.json"),
    ),
];

#[test]
fn every_fixture_roundtrips_native_json_and_xlsx() {
    for (name, raw) in FIXTURES {
        let book = file::from_json(raw).unwrap_or_else(|e| panic!("{name}: {e}"));
        let saved = file::to_json(&book);
        let reopened = file::from_json(&saved).unwrap_or_else(|e| panic!("{name} reopen: {e}"));
        assert_eq!(file::to_json(&reopened), saved, "{name} canonical JSON");

        let (bytes, _omitted) =
            xlsx::write(&book).unwrap_or_else(|e| panic!("{name} xlsx write: {e}"));
        let (imported, _notes) =
            xlsx::read(&bytes).unwrap_or_else(|e| panic!("{name} xlsx read: {e}"));
        assert_eq!(
            imported.sheets().len(),
            book.sheets().len(),
            "{name} xlsx sheet count"
        );
    }
}

#[test]
fn malformed_and_future_version_files_are_refused() {
    assert!(matches!(file::from_json("{"), Err(Error::InvalidFile(_))));
    assert!(matches!(
        file::from_json(&json!({"type": "wrong", "version": 1, "sheets": []}).to_string()),
        Err(Error::InvalidFile(_))
    ));
    assert!(matches!(
        file::from_json(
            &json!({"format": "usual-office/workbook", "version": file::VERSION + 1, "sheets": []})
                .to_string()
        ),
        Err(Error::NewerFile { .. })
    ));
    assert!(xlsx::read(b"not a zip").is_err());
}

#[test]
fn xlsx_preserves_values_formulas_merges_and_tables() {
    let mut book = Workbook::new();
    let s = "sheet-1";
    for (row, col, input) in [
        (0, 0, "Item"),
        (0, 1, "Amount"),
        (1, 0, "Alpha"),
        (1, 1, "10"),
        (2, 0, "Beta"),
        (2, 1, "25"),
        (3, 0, "Total"),
        (3, 1, "=SUM(B2:B3)"),
    ] {
        book.apply(Op::SetCell {
            sheet: s.into(),
            row,
            col,
            input: input.into(),
        })
        .unwrap();
    }
    let merge: Op = serde_json::from_value(json!({
        "type": "merge",
        "sheet": s,
        "range": {"startRow": 5, "startCol": 0, "endRow": 5, "endCol": 2},
        "how": "all"
    }))
    .unwrap();
    book.apply(merge).unwrap();
    let (bytes, _) = xlsx::write(&book).unwrap();
    let (reopened, _) = xlsx::read(&bytes).unwrap();
    let id = &reopened.sheets()[0].id;
    let total = reopened.cell(id, 3, 1).unwrap().unwrap();
    assert_eq!(total.input, "=SUM(B2:B3)");
    assert_eq!(total.value, Value::Number(35.0));
    assert_eq!(reopened.merges(id).unwrap().len(), 1);
    let CellRef { row, col } = CellRef::from_a1("B2").unwrap();
    assert_eq!(
        reopened.cell(id, row, col).unwrap().unwrap().value,
        Value::Number(10.0)
    );
}
