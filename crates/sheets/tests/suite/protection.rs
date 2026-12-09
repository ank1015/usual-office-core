//! SHEETS-PROTECT-001: persisted protection applies to direct engine callers too.
use serde_json::{Value, json};
use usual_sheets::{Op, Workbook, file};

fn op(value: Value) -> Op {
    serde_json::from_value(value).unwrap()
}

#[test]
fn native_sheet_protection_refuses_a_locked_cell() {
    let mut snapshot: Value = serde_json::from_str(&file::to_json(&Workbook::new())).unwrap();
    snapshot["sheets"][0]["protection"] = json!({"enabled":true});
    let mut book = file::from_json(&snapshot.to_string()).unwrap();
    let edit = op(json!({"type":"setCell","sheet":"sheet-1","row":0,"col":0,"input":"42"}));
    assert_eq!(book.apply(edit).unwrap_err().code(), "sheet_protected");
}

const S: &str = "sheet-1";
fn rect(r: u32, c: u32, end_r: u32, end_c: u32) -> Value {
    json!({"startRow":r,"startCol":c,"endRow":end_r,"endCol":end_c})
}
fn policy(book: &mut Workbook, config: Value) {
    book.apply_with_reverse(Op::SetSheetProtection {
        sheet: S.to_owned(),
        protection: serde_json::from_value(config).unwrap(),
    })
    .unwrap();
}
fn edit(col: u32, input: &str) -> Op {
    op(json!({"type":"setCell","sheet":S,"row":0,"col":col,"input":input}))
}

#[test]
fn passwords_pause_and_range_grants_are_session_only() {
    let hash = usual_sheets::PasswordHash::new("Gríd🔒", &(0..16).collect::<Vec<u8>>(), 7).unwrap();
    assert_eq!(
        hash.hash_value,
        "E9ydN66p8PP5aMyKMavD4QayCUuzg41X5YfMrIUKFTf3t6hZLvrGdURoOW4PvasLIz8DC7xBqC+6gtyKxO3m9g=="
    );
    let mut book = Workbook::new();
    book.apply(edit(0, "=21*2")).unwrap();
    book.apply(op(
        json!({"type":"setFormat","sheet":S,"range":rect(0,0,0,0),"format":{"hidden":true}}),
    ))
    .unwrap();
    policy(
        &mut book,
        json!({"enabled":true,"password":hash,"ranges":[{"name":"Budget","range":rect(0,1,0,1),"password":hash}]}),
    );
    let saved = file::to_json(&book);
    assert!(!saved.contains("Gríd"));
    assert_eq!(book.cell(S, 0, 0).unwrap().unwrap().input, "");
    assert_eq!(book.cell(S, 0, 0).unwrap().unwrap().display, "42");
    assert!(book.apply(edit(1, "10")).is_err());
    assert!(
        book.access_protection(S, Some("Budget"), "bad", false)
            .is_err()
    );
    book.access_protection(S, Some("Budget"), "Gríd🔒", false)
        .unwrap();
    book.apply(edit(1, "10")).unwrap();
    assert!(book.apply(edit(0, "10")).is_err());
    assert!(book.access_protection(S, None, "bad", false).is_err());
    book.access_protection(S, None, "Gríd🔒", false).unwrap();
    assert_eq!(book.cell(S, 0, 0).unwrap().unwrap().input, "=21*2");
    assert!(
        file::from_json(&file::to_json(&book))
            .unwrap()
            .apply(edit(1, "20"))
            .is_err()
    );
    book.access_protection(S, None, "", true).unwrap();
    assert!(book.apply(edit(1, "20")).is_err());
    let mut reopened = file::from_json(&saved).unwrap();
    assert!(
        reopened
            .apply(op(
                json!({"type":"setSheetProtection","sheet":S,"protection":{"enabled":false}})
            ))
            .is_err()
    );
    assert!(reopened.apply(op(json!({"type":"restore","sheets":[{"sheet":S,"parts":{"protection":{"enabled":false}}}]}))).is_err());
    assert!(
        reopened
            .apply(Op::ReplaceWorkbook {
                file: file::to_json(&Workbook::new())
            })
            .is_err()
    );
}

#[test]
fn protections_apply_atomically_and_reverses_preserve_permissions() {
    let mut book = Workbook::new();
    book.apply(op(
        json!({"type":"setFormat","sheet":S,"range":rect(0,1,0,1),"format":{"locked":false}}),
    ))
    .unwrap();
    policy(
        &mut book,
        json!({"enabled":true,"allowed":["formatCells","insertRows","formatRows"],"ranges":[{"name":"C","range":rect(0,2,0,2)}]}),
    );
    let saved = file::to_json(&book);
    assert!(
        book.apply_ops_with_reverse(vec![edit(1, "1"), edit(0, "2")])
            .is_err()
    );
    assert_eq!(file::to_json(&book), saved);
    book.apply(edit(1, "1")).unwrap();
    book.apply(edit(2, "2")).unwrap();
    assert!(
        book.apply(op(
            json!({"type":"setFormat","sheet":S,"range":rect(0,0,0,0),"format":{"locked":false}})
        ))
        .is_err()
    );
    book.apply(op(
        json!({"type":"setFormat","sheet":S,"range":rect(0,0,0,0),"format":{"bold":true}}),
    ))
    .unwrap();
    book.apply(op(
        json!({"type":"clearFormat","sheet":S,"range":rect(0,1,0,1)}),
    ))
    .unwrap();
    assert_eq!(book.format(S, 0, 1).unwrap().locked, Some(false));
    book.apply(op(
        json!({"type":"setRowHeight","sheet":S,"start":0,"end":0,"height":33}),
    ))
    .unwrap();
    assert!(
        book.apply(op(
            json!({"type":"setColumnWidth","sheet":S,"start":0,"end":0,"width":75})
        ))
        .is_err()
    );
    let before = file::to_json(&book);
    let insert = op(json!({"type":"insertRows","sheet":S,"at":0,"count":1}));
    let reverse = book.apply_with_reverse(insert).unwrap().reverse;
    assert_eq!(
        book.apply(op(json!({"type":"deleteRows","sheet":S,"start":0,"end":0})))
            .unwrap_err()
            .code(),
        "sheet_protected"
    );
    assert!(book.apply(edit(2, "wrong row")).is_err());
    assert!(
        book.apply(op(json!({"type":"deleteRows","sheet":S,"start":1,"end":1})))
            .is_err()
    );
    // Its reverse moves locked cells back, which only who unlocked the sheet may do: refused
    // here as on a copy read from the file (CHANGE-ENV-003), until the sheet is paused.
    let mut copy = file::from_json(&file::to_json(&book)).unwrap();
    for book in [&mut book, &mut copy] {
        let refused = book.apply_ops_with_reverse(reverse.clone()).unwrap_err();
        assert_eq!(refused.code(), "sheet_protected");
        book.access_protection(S, None, "", false).unwrap();
        book.apply_ops_with_reverse(reverse.clone()).unwrap();
        assert_eq!(file::to_json(book), before);
    }
}

#[test]
fn workbook_structure_keeps_sheet_order_names_and_visibility() {
    let mut book = Workbook::new();
    book.apply(op(json!({"type":"addSheet","id":"s2","name":"Two"})))
        .unwrap();
    book.apply(op(json!({"type":"protectWorkbook","enabled":true})))
        .unwrap();
    let saved = file::to_json(&book);
    let mut book = file::from_json(&saved).unwrap();
    for action in [
        json!({"type":"addSheet","id":"s3","name":"Three"}),
        json!({"type":"removeSheet","sheet":"s2"}),
        json!({"type":"duplicateSheet","sheet":S,"id":"s3"}),
        json!({"type":"moveSheet","sheet":"s2","to":0}),
        json!({"type":"hideSheet","sheet":"s2"}),
        json!({"type":"showSheet","sheet":"s2"}),
        json!({"type":"renameSheet","sheet":S,"name":"Renamed"}),
        json!({"type":"restore","drop":["s2"]}),
    ] {
        assert_eq!(
            book.apply(op(action)).unwrap_err().code(),
            "workbook_protected"
        );
    }
    assert_eq!(file::to_json(&book), saved);
    book.apply(edit(0, "42")).unwrap();
}

#[test]
fn allowed_actions_are_independent_and_cover_existing_objects_and_line_spans() {
    let mut book = Workbook::new();
    let area = rect(0, 0, 2, 1);
    let ops = [
        (
            "formatCells",
            json!({"type":"setFormat","sheet":S,"range":area,"format":{"italic":true}}),
        ),
        (
            "formatColumns",
            json!({"type":"setColumnWidth","sheet":S,"start":0,"end":0,"width":50}),
        ),
        (
            "formatRows",
            json!({"type":"setRowHeight","sheet":S,"start":0,"end":0,"height":30}),
        ),
        (
            "insertColumns",
            json!({"type":"insertColumns","sheet":S,"at":0,"count":1}),
        ),
        (
            "insertRows",
            json!({"type":"insertRows","sheet":S,"at":0,"count":1}),
        ),
        (
            "deleteColumns",
            json!({"type":"deleteColumns","sheet":S,"start":1,"end":1}),
        ),
        (
            "deleteRows",
            json!({"type":"deleteRows","sheet":S,"start":2,"end":2}),
        ),
        (
            "insertHyperlinks",
            json!({"type":"setLink","sheet":S,"row":0,"col":0,"url":"https://example.com"}),
        ),
        (
            "sort",
            json!({"type":"sortRange","sheet":S,"range":area,"keys":[{"column":0,"ascending":true}],"hasHeader":false}),
        ),
        (
            "useAutoFilter",
            json!({"type":"clearFilterCriteria","sheet":S}),
        ),
        (
            "usePivotTable",
            json!({"type":"removePivotTable","sheet":S,"id":"pivot"}),
        ),
        (
            "editObjects",
            json!({"type":"setNote","sheet":S,"row":0,"col":1,"text":"Note"}),
        ),
    ];
    for (allowed, _) in &ops {
        policy(
            &mut book,
            json!({"enabled":true,"allowed":[allowed],"ranges":[{"name":"Input","range":rect(0,0,1_048_575,16_383)}]}),
        );
        for (required, value) in &ops {
            assert_eq!(
                book.check_permission(&op(value.clone())).is_ok(),
                allowed == required,
                "{allowed} / {required}"
            );
        }
        assert!(
            book.check_permission(&op(json!({"type":"setFilter","sheet":S,"range":area})))
                .is_err()
        );
    }
    policy(
        &mut book,
        json!({"enabled":true,"allowed":["sort","deleteRows","deleteColumns"]}),
    );
    for (action, value) in ops {
        if ["sort", "deleteRows", "deleteColumns"].contains(&action) {
            assert_eq!(book.apply(op(value)).unwrap_err().code(), "sheet_protected");
        }
    }
}

#[test]
fn xlsx_preserves_protection_and_drops_session_grants() {
    use usual_sheets::xlsx;
    let mut book = Workbook::new();
    book.apply(edit(0, "=6*7")).unwrap();
    for (col, fmt) in [(0, json!({"hidden":true})), (1, json!({"locked":false}))] {
        book.apply(op(
            json!({"type":"setFormat","sheet":S,"range":rect(0,col,0,col),"format":fmt}),
        ))
        .unwrap();
    }
    let hash = usual_sheets::PasswordHash::new("input", &[7; 16], 3).unwrap();
    policy(
        &mut book,
        json!({"enabled":true,"allowed":["selectLockedCells","sort"],"password":hash,"ranges":[{"name":"Budget","range":rect(0,2,0,2),"password":hash}]}),
    );
    book.apply(Op::ProtectWorkbook { enabled: true }).unwrap();
    book.access_protection(S, None, "input", false).unwrap();
    let (bytes, omitted) = xlsx::write(&book).unwrap();
    assert!(omitted.is_empty(), "{omitted:?}");
    let (mut imported, omitted) = xlsx::read(&bytes).unwrap();
    assert!(omitted.is_empty(), "{omitted:?}");
    assert!(imported.structure_protected());
    assert_eq!(imported.sheets()[0].protection, book.sheets()[0].protection);
    assert_eq!(imported.cell(S, 0, 0).unwrap().unwrap().input, "");
    imported.apply(edit(1, "unlocked")).unwrap();
    assert!(imported.apply(edit(2, "locked")).is_err());
    imported
        .access_protection(S, Some("Budget"), "input", false)
        .unwrap();
    imported.apply(edit(2, "allowed")).unwrap();
}

#[test]
fn imported_workbook_password_survives_export_and_gates_unprotect() {
    let mut snapshot: Value = serde_json::from_str(&file::to_json(&Workbook::new())).unwrap();
    snapshot["structureProtected"] = json!(true);
    snapshot["structurePassword"] =
        json!({"algorithmName":"XOR","saltValue":"","hashValue":"83AF","spinCount":0});
    let book = file::from_json(&snapshot.to_string()).unwrap();
    let (bytes, _) = usual_sheets::xlsx::write(&book).unwrap();
    let (mut book, _) = usual_sheets::xlsx::read(&bytes).unwrap();
    assert!(book.structure_password_required());
    assert!(book.apply(Op::ProtectWorkbook { enabled: false }).is_err());
    assert!(book.authorize_structure("wrong").is_err());
    book.authorize_structure("password").unwrap();
    book.apply(Op::ProtectWorkbook { enabled: false }).unwrap();
    assert!(!book.structure_protected());
}

#[test]
fn paste_options_can_replace_an_edit_in_an_unlocked_range_and_undo_as_one_step() {
    let mut book = Workbook::new();
    policy(
        &mut book,
        json!({"enabled":true,"ranges":[{"name":"Inputs","range":rect(0,1,0,1)}]}),
    );
    let before = file::to_json(&book);
    let previous = book.apply_with_reverse(edit(1, "12")).unwrap().reverse;
    let mut replace = previous.clone();
    replace.push(edit(1, "24"));
    let mut undo = book.apply_ops_with_reverse(replace).unwrap().reverse;
    undo.extend(previous);
    book.apply_ops_with_reverse(undo).unwrap();
    assert_eq!(file::to_json(&book), before);
}
