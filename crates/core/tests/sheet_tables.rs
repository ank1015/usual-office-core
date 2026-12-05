use serde_json::{Value, json};
use usual_core::{DocBlock, Op, Workbook, file};

fn op(value: Value) -> Op {
    serde_json::from_value(value).unwrap()
}

#[test]
fn a_snapshot_keeps_display_formatting_relative_widths_and_exact_undo() {
    let mut book = Workbook::new();
    let range = json!({"startRow":0,"startCol":1,"endRow":0,"endCol":1});
    for change in [
        json!({"type":"addTab","id":"doc","name":"Report","kind":"doc"}),
        json!({"type":"setCell","sheet":"sheet-1","row":0,"col":1,"input":"=1/4"}),
        json!({"type":"setFormat","sheet":"sheet-1","range":range,"format":{"numberFormat":{"kind":"percent"},"bold":true,"italic":true,"textColor":"#123456","fillColor":"#ffeeaa","horizontalAlign":"center"}}),
        json!({"type":"setBorders","sheet":"sheet-1","range":range,"borders":{"bottom":{"style":"double","color":"#123456"}}}),
        json!({"type":"setColumnWidth","sheet":"sheet-1","start":1,"end":1,"width":128}),
        json!({"type":"insertParagraphs","sheet":"doc","after":"p1","paragraphs":[{"kind":"sheetTable","id":"live","ref":"Sheet1!A1:B2","formatting":true}]}),
    ] {
        book.apply(op(change)).unwrap();
    }
    let table = book.doc_sheet_table("doc", "live").unwrap();
    assert_eq!(table.columns, vec![156.0, 312.0]);
    let cell = &table.rows[0].cells[1];
    assert_eq!(cell.shading.as_deref(), Some("#ffeeaa"));
    assert_eq!(cell.borders.as_ref().unwrap().horizontal[0].row, 1);
    let p = serde_json::to_value(&cell.paragraphs[0]).unwrap();
    assert_eq!(p["align"], "center");
    assert_eq!(
        p["runs"],
        json!([{"text":"25.00%","bold":true,"italic":true,"color":"#123456"}])
    );
    let before = file::to_json(&book);
    let change = book
        .apply_with_reverse(Op::ConvertSheetTable {
            sheet: "doc".into(),
            block: DocBlock::Table(table),
        })
        .unwrap();
    for undo in change.reverse {
        book.apply(undo).unwrap();
    }
    assert_eq!(file::to_json(&book), before);
    let deletion = book
        .apply_with_reverse(op(
            json!({"type":"deleteColumns","sheet":"sheet-1","start":0,"end":1}),
        ))
        .unwrap();
    let broken = book.doc_sheet_table("doc", "live").unwrap();
    assert_eq!(broken.rows[0].cells[0].paragraphs[0].runs[0].text, "#REF!");
    for undo in deletion.reverse {
        book.apply(undo).unwrap();
    }
    assert_eq!(file::to_json(&book), before);
    for reference in [
        "A1:B2",
        "Unknown!A1",
        "Report!A1",
        "Sheet1!A1:B0",
        "Sheet1!A1:A100001",
    ] {
        assert!(
            book.apply(op(
                json!({"type":"setSheetTable","sheet":"doc","table":"live","ref":reference})
            ))
            .is_err()
        );
        assert_eq!(file::to_json(&book), before);
    }
    book.apply(op(json!({"type":"setSheetTable","sheet":"doc","table":"live","style":"List Table 3 - Accent 1","formatting":false}))).unwrap();
    let plain = book.doc_sheet_table("doc", "live").unwrap();
    assert_eq!(plain.columns, vec![234.0, 234.0]);
    assert_eq!(plain.style.as_deref(), Some("List Table 3 - Accent 1"));
    assert_eq!(plain.rows[0].cells[1].shading, None);
    assert_eq!(plain.rows[0].cells[1].paragraphs[0].runs[0].text, "25.00%");
}

#[test]
fn undoing_a_removed_source_keeps_later_typing_in_the_document() {
    let mut book = Workbook::new();
    book.apply(op(
        json!({"type":"addTab","id":"doc","name":"Memo","kind":"doc"}),
    ))
    .unwrap();
    book.apply(op(json!({"type":"insertParagraphs","sheet":"doc","after":"p1","paragraphs":[{"kind":"sheetTable","id":"linked","ref":"Sheet1!A1:B2","formatting":false}]}))).unwrap();
    let undo = book
        .apply_with_reverse(op(json!({"type":"removeSheet","sheet":"sheet-1"})))
        .unwrap()
        .reverse;
    let typing =
        op(json!({"type":"insertText","sheet":"doc","paragraph":"p1","at":0,"text":"Keep this"}));
    let (moved, _) = book
        .transform_sequences(&undo, std::slice::from_ref(&typing), true)
        .unwrap();
    book.apply(typing).unwrap();
    book.apply_ops_with_reverse(moved).unwrap();
    let doc = book.doc("doc").unwrap();
    assert_eq!(
        doc.paragraphs()
            .next()
            .unwrap()
            .runs
            .first()
            .map(|r| r.text.as_str()),
        Some("Keep this")
    );
    assert_eq!(book.doc_sheet_table("doc", "linked").unwrap().rows.len(), 2);
}

#[test]
fn undo_keeps_an_address_from_a_document_opened_without_its_source() {
    let mut book = Workbook::new();
    book.apply(op(
        json!({"type":"addTab","id":"doc","name":"Memo","kind":"doc"}),
    ))
    .unwrap();
    book.apply(op(json!({"type":"setDoc","sheet":"doc","blocks":[
        {"kind":"paragraph","id":"p1","style":"Normal","runs":[]},
        {"kind":"sheetTable","id":"linked","ref":"Missing!A1","formatting":true}
    ]})))
    .unwrap();
    let before = file::to_json(&book);
    for edit in [
        json!({"type":"removeParagraphs","sheet":"doc","paragraphs":["linked"]}),
        json!({"type":"setSheetTable","sheet":"doc","table":"linked","ref":"Sheet1!A1"}),
    ] {
        let reverse = book.apply_with_reverse(op(edit)).unwrap().reverse;
        book.apply_ops_with_reverse(reverse).unwrap();
        assert_eq!(file::to_json(&book), before);
    }
}
