//! An operation's JSON reads as it always has, by the fast reader and by serde alike, and the
//! engine's reads for the app refuse a place past the sheet instead of failing the page.

mod common;

use common::{FIRST, book};
use usual_sheets::{CellRef, Error, Op, Range};

const CELL: &str = r#"{"type":"setCell","sheet":"sheet-1","row":1,"col":2,"input":"x"}"#;

fn both(json: &str) -> [Result<Op, String>; 2] {
    [
        Op::from_json_str(json).map_err(|e| e.to_string()),
        serde_json::from_str::<Op>(json).map_err(|e| e.to_string()),
    ]
}

#[test]
fn an_operation_reads_the_same_both_ways() {
    let expected = Op::SetCell {
        sheet: FIRST.into(),
        row: 1,
        col: 2,
        input: "x".into(),
    };
    for read in both(CELL) {
        assert_eq!(read.unwrap(), expected);
    }
    // Keys it does not know are passed over, as before.
    let extra = r#"{"type":"setCell","sheet":"sheet-1","row":1,"col":2,"input":"x","later":1}"#;
    for read in both(extra) {
        assert_eq!(read.unwrap(), expected);
    }
}

#[test]
fn a_repeated_key_is_refused() {
    let types = r#"{"type":"setCell","type":"addSheet","id":"s","name":"S"}"#;
    let rows = r#"{"type":"setCell","sheet":"sheet-1","row":1,"row":5,"col":2,"input":"x"}"#;
    for json in [types, rows] {
        for read in both(json) {
            let error = read.unwrap_err();
            assert!(error.contains("duplicate field"), "{json}: {error}");
        }
    }
}

#[test]
fn reads_past_the_sheet_are_refused_or_empty() {
    let workbook = book(&[("A1", "1"), ("B2", "2")]);
    let backwards = Range {
        start_row: 0,
        start_col: 5,
        end_row: 0,
        end_col: 1,
    };
    assert_eq!(workbook.cells_in_compact(FIRST, backwards).unwrap(), "[]");
    for at in [
        CellRef {
            row: 0,
            col: u32::MAX,
        },
        CellRef {
            row: u32::MAX,
            col: 0,
        },
    ] {
        assert!(matches!(
            workbook.current_region(FIRST, at),
            Err(Error::OutOfBounds { .. })
        ));
        assert!(matches!(
            workbook.jump_cell(FIRST, at, true, true, 1),
            Err(Error::OutOfBounds { .. })
        ));
    }
}
