mod common;

use common::{FIRST, book, t, value};
use usual_sheets::{
    Border, BorderStyle, CellRef, CellStyle, Change, FormatPatch, Op, Range, Wrap, file,
};

#[test]
fn home_direct_formats_round_trip_and_undo() {
    // SHEETS-HOME-006
    let mut workbook = book(&[("A1", "sample")]);
    let at = CellRef { row: 0, col: 0 };
    let area = Range {
        start_row: 0,
        end_row: 0,
        start_col: 0,
        end_col: 0,
    };
    let before = file::to_json(&workbook);
    let applied = workbook
        .apply_ops_with_reverse(vec![
            Op::SetFormat {
                sheet: FIRST.into(),
                range: area,
                format: FormatPatch {
                    diagonal_down: Change::Set(Border {
                        style: BorderStyle::Dashed,
                        color: "#AA00BB".into(),
                    }),
                    wrap: Change::Set(Wrap::Shrink),
                    ..FormatPatch::default()
                },
            },
            Op::ApplyCellStyle {
                sheet: FIRST.into(),
                range: area,
                style: CellStyle::FollowedHyperlink,
            },
        ])
        .unwrap();

    let loaded = file::from_json(&file::to_json(&workbook)).unwrap();
    let style = loaded.format(FIRST, at.row, at.col).unwrap();
    assert_eq!(style.wrap, Some(Wrap::Shrink));
    assert_eq!(style.diagonal_down.unwrap().color, "#aa00bb");
    assert_eq!(style.text_color.as_deref(), Some("#954f72"));
    assert_eq!(style.underline, Some(true));
    assert_eq!(value(&loaded, "A1"), t("sample"));
    workbook.apply_ops_with_reverse(applied.reverse).unwrap();
    assert_eq!(file::to_json(&workbook), before);
}

#[test]
fn remove_hyperlinks_can_distinguish_the_links_a_formula_computes() {
    // SHEETS-HOME-UI-002
    let mut workbook = book(&[
        ("A1", "https://example.com"),
        ("B1", "=HYPERLINK(\"https://example.com\",\"Website\")"),
    ]);
    workbook
        .apply(Op::SetLink {
            sheet: FIRST.into(),
            row: 0,
            col: 0,
            url: Some("https://example.com".into()),
            text: None,
        })
        .unwrap();
    assert_eq!(workbook.links(FIRST).unwrap().len(), 2);
    let stored = workbook.stored_links(FIRST).unwrap();
    assert_eq!(stored.len(), 1);
    assert_eq!(stored[0].col, 0);
}
