//! A document as a Word file: written as a .docx, and a .docx read into one
//! (`spec/docs/files.md`).

use serde_json::{Value as Json, json};
use usual_core::{Doc, DocPage, Document, DocxLeftOut, Op, doc_from_docx};

fn apply(book: &mut Document, value: Json) {
    let shown = value.to_string();
    let op: Op = serde_json::from_value(value).unwrap_or_else(|e| panic!("not an op: {e}"));
    book.apply(vec![op])
        .unwrap_or_else(|e| panic!("{shown}: {e}"));
}

/// A workbook with a document "Memo" of these paragraphs, on this page when one is given.
fn written(paragraphs: &Json, page: Option<Json>) -> Document {
    let mut book = Document::default();
    apply(
        &mut book,
        json!({ "type": "setDoc", "paragraphs": paragraphs }),
    );
    match page {
        None => book,
        Some(page) => {
            let doc: Doc = serde_json::from_value(json!({
                "page": page, "paragraphs": paragraphs
            }))
            .unwrap();
            Document::from_doc(doc, vec![]).unwrap()
        }
    }
}

/// The document, written as a .docx and read again.
fn round_trip(book: &Document) -> (Doc, DocxLeftOut) {
    let read = doc_from_docx(&book.docx("Memo").unwrap()).unwrap();
    let again = Document::from_doc(read.doc, vec![]).unwrap();
    (again.view(), read.left_out)
}

/// Every paragraph has the IDs a .docx is read with, so that what comes back is the same.
fn every_mark_setting_style_and_list() -> Json {
    json!([
        { "id": "p1", "style": "Title", "runs": [{ "text": "Quarterly report" }] },
        { "id": "p2", "style": "Subtitle", "runs": [{ "text": "Third quarter" }] },
        { "id": "p3", "style": "Heading 1", "runs": [{ "text": "Summary" }] },
        { "id": "p4", "style": "Normal", "runs": [
            { "text": "plain " },
            { "text": "bold", "bold": true },
            { "text": " " },
            { "text": "italic", "italic": true },
            { "text": " " },
            { "text": "underlined", "underline": true },
            { "text": " " },
            { "text": "struck", "strike": true },
            { "text": " H" },
            { "text": "2", "script": "sub" },
            { "text": "O x" },
            { "text": "2", "script": "super" },
            { "text": " " },
            { "text": "Georgia", "font": "Georgia" },
            { "text": " " },
            { "text": "big", "size": 14.5 },
            { "text": " " },
            { "text": "red", "color": "#C00000" },
            { "text": " " },
            { "text": "yellow", "highlight": "#FFFF00" },
            { "text": " " },
            { "text": "peach", "highlight": "#FFDAB9" },
            { "text": " & <escaped> \"quotes\" 'too' é😀" }
        ] },
        { "id": "p5", "style": "Heading 2", "runs": [
            { "text": "not bold here", "bold": false, "italic": false, "underline": false, "strike": false }
        ] },
        { "id": "p6", "style": "Heading 3", "runs": [] },
        { "id": "p7", "style": "Heading 4", "runs": [{ "text": "four" }] },
        { "id": "p8", "style": "Heading 5", "runs": [{ "text": "five" }] },
        { "id": "p9", "style": "Heading 6", "runs": [{ "text": "six" }] },
        { "id": "p10", "style": "Quote", "runs": [{ "text": "A quote." }] },
        { "id": "p11", "style": "No Spacing", "align": "center", "runs": [{ "text": "centred" }] },
        { "id": "p12", "style": "Normal", "align": "right", "indentRight": 36, "runs": [{ "text": "right" }] },
        { "id": "p13", "style": "Normal", "align": "justify", "indentLeft": 18.5,
          "indentFirst": 36, "runs": [{ "text": "justified, first line in" }] },
        { "id": "p14", "style": "Normal", "align": "left", "indentLeft": 72, "indentFirst": -36,
          "spaceBefore": 6, "spaceAfter": 0, "lineSpacing": 1.15, "runs": [{ "text": "hanging" }] },
        { "id": "p15", "style": "Normal", "lineSpacing": 2, "spaceBefore": 12.3,
          "runs": [{ "text": "double" }] },
        { "id": "p16", "style": "Normal", "list": { "kind": "bullet", "level": 0 },
          "runs": [{ "text": "a bullet" }] },
        { "id": "p17", "style": "Normal", "list": { "kind": "bullet", "level": 1 },
          "runs": [{ "text": "a bullet in it" }] },
        { "id": "p18", "style": "Normal", "list": { "kind": "bullet", "level": 2, "bullet": "✓" },
          "runs": [{ "text": "a tick" }] },
        { "id": "p19", "style": "Normal", "list": { "kind": "bullet", "level": 0, "bullet": "■" },
          "runs": [{ "text": "a square" }] },
        { "id": "p20", "style": "Normal", "runs": [{ "text": "between lists" }] },
        { "id": "p21", "style": "Normal", "list": { "kind": "number", "level": 0 },
          "runs": [{ "text": "one" }] },
        { "id": "p22", "style": "Normal", "list": { "kind": "number", "level": 1 },
          "runs": [{ "text": "one a" }] },
        { "id": "p23", "style": "Normal", "list": { "kind": "number", "level": 2 },
          "runs": [{ "text": "one a i" }] },
        { "id": "p24", "style": "Normal", "list": { "kind": "number", "level": 1, "format": "(1)" },
          "runs": [{ "text": "one b, as (2)" }] },
        { "id": "p25", "style": "Normal", "list": { "kind": "number", "level": 0 },
          "runs": [{ "text": "two" }] },
        { "id": "p26", "style": "Normal", "list": { "kind": "bullet", "level": 0 },
          "runs": [{ "text": "a bullet among numbers" }] },
        { "id": "p27", "style": "Normal", "list": { "kind": "number", "level": 0, "format": "I." },
          "runs": [{ "text": "three, as III." }] },
        { "id": "p28", "style": "Heading 1", "list": { "kind": "number", "level": 0, "format": "A)" },
          "indentLeft": 0, "runs": [{ "text": "a numbered heading" }] }
    ])
}

fn a4_landscape() -> Json {
    json!({ "width": 841.9, "height": 595.3,
        "margins": { "top": 54, "right": 36.05, "bottom": 54, "left": 90 } })
}

fn labels(doc: &Doc) -> Vec<Option<String>> {
    doc.paragraphs().map(|p| p.label.clone()).collect()
}

// DOCS-FILE-001 to 004, and 009

#[test]
fn a_document_written_as_a_docx_is_read_back_the_same() {
    let book = written(&every_mark_setting_style_and_list(), Some(a4_landscape()));
    let (doc, left_out) = round_trip(&book);
    let original = book.view();
    for (back, was) in doc.paragraphs().zip(original.paragraphs()) {
        assert_eq!(back, was);
    }
    assert_eq!(doc, original);
    assert!(left_out.is_empty(), "{left_out:?}");
}

#[test]
fn a_new_document_is_read_back_as_new() {
    let book = Document::default();
    let (doc, _) = round_trip(&book);
    assert_eq!(doc, Doc::default());
}

#[test]
fn lists_are_numbered_in_word_as_in_the_document() {
    let number = |level: u8| json!({ "kind": "number", "level": level });
    let lists = [
        number(0),
        number(0),
        Json::Null,
        number(0), // 1 again: a paragraph in no list ends the count
        number(1),
        number(1),
        number(0), // 2
        number(1), // a again
        json!({ "kind": "bullet", "level": 0 }),
        number(0), // 3: a bullet at its level does not end the count
        json!({ "kind": "number", "level": 0, "format": "a)" }), // d): a format does not either
        number(2),
        number(0),
    ];
    let paragraphs: Vec<Json> = lists
        .iter()
        .enumerate()
        .map(|(i, list)| {
            let mut p = json!({ "id": format!("p{}", i + 1), "style": "Normal",
                "runs": [{ "text": "x" }] });
            if !list.is_null() {
                p["list"] = list.clone();
            }
            p
        })
        .collect();
    let book = written(&Json::Array(paragraphs), None);
    let (doc, _) = round_trip(&book);
    let shown: Vec<_> = labels(&doc)
        .into_iter()
        .map(Option::unwrap_or_default)
        .collect();
    assert_eq!(
        shown,
        [
            "1.", "2.", "", "1.", "a.", "b.", "2.", "a.", "•", "3.", "d)", "i.", "5."
        ]
    );
    assert_eq!(labels(&doc), labels(&book.view()));
}

#[test]
fn a_bullet_or_format_that_is_its_level_s_own_is_read_as_left_out() {
    let book = written(
        &json!([
            { "id": "p1", "style": "Normal", "list": { "kind": "bullet", "level": 1, "bullet": "○" } },
            { "id": "p2", "style": "Normal", "list": { "kind": "number", "level": 0, "format": "1." } }
        ]),
        None,
    );
    let (doc, _) = round_trip(&book);
    assert_eq!(
        serde_json::to_value(doc.paragraphs().collect::<Vec<_>>()).unwrap(),
        json!([
            { "id": "p1", "style": "Normal", "runs": [], "label": "○",
              "list": { "kind": "bullet", "level": 1 } },
            { "id": "p2", "style": "Normal", "runs": [], "label": "1.",
              "list": { "kind": "number", "level": 0 } }
        ])
    );
}

#[test]
fn lengths_and_sizes_are_written_as_word_keeps_them() {
    // Word keeps sizes in half-points, lengths in twentieths of a point and line spacing in
    // 240ths of a line: what lies between is written as the nearest.
    let book = written(
        &json!([{ "id": "p1", "style": "Normal", "spaceBefore": 1.01, "lineSpacing": 1.3333,
            "runs": [{ "text": "x", "size": 10.3 }] }]),
        None,
    );
    let (doc, _) = round_trip(&book);
    let p = doc.paragraphs().next().unwrap();
    assert_eq!(p.space_before, Some(1.0));
    assert_eq!(p.line_spacing, Some(1.333));
    assert_eq!(p.runs[0].marks.size, Some(10.5));
}

#[test]
fn the_same_document_gives_the_same_bytes() {
    let book = written(&every_mark_setting_style_and_list(), None);
    assert_eq!(book.docx("Memo").unwrap(), book.docx("Memo").unwrap());
    assert_eq!(&book.docx("Memo").unwrap()[..4], b"PK\x03\x04");
}

// DOCS-FILE-005 to 008

/// A .docx made as Word makes one (`fixtures/word.docx`, its parts deflated): Word's default
/// styles with the theme's fonts, a custom style, a character style, Symbol-font bullets, a
/// table, a text box, a picture, a field, a link, tracked changes, a footnote, a comment,
/// breaks and an A4 page with a header.
fn word() -> (Doc, DocxLeftOut) {
    let read = doc_from_docx(include_bytes!("fixtures/word.docx")).unwrap();
    // What is read is a document as `setDoc` takes one.
    let book = Document::from_doc(read.doc, vec![]).unwrap();
    (book.view(), read.left_out)
}

#[test]
fn a_word_file_is_read_into_paragraphs_with_their_styles_and_marks() {
    let (doc, _) = word();
    let shown: Vec<Json> = doc
        .blocks
        .iter()
        .flat_map(|block| match block {
            usual_core::DocBlock::Paragraph(p) => vec![p],
            usual_core::DocBlock::Table(t) => t
                .rows
                .iter()
                .flat_map(|r| &r.cells)
                .flat_map(|c| &c.paragraphs)
                .collect(),
            usual_core::DocBlock::Toc(_) => Vec::new(),
        })
        .map(|p| {
            let mut p = serde_json::to_value(p).unwrap();
            p.as_object_mut().unwrap().remove("label");
            if let Some(def) = p.as_object_mut().unwrap().remove("numbering") {
                p["numberingId"] = def["id"].clone();
            }
            p
        })
        .collect();
    assert_eq!(
        Json::Array(shown),
        json!([
            { "id": "p1", "style": "Title", "contextualSpacing":true, "runs": [{ "text": "Project plan" }] },
            { "id": "p2", "style": "Heading 1","keepLines":true,"keepNext":true, "runs": [{ "text": "Goals" }] },
            { "id": "p3", "style": "Normal", "runs": [
                { "text": "We ship " },
                { "text": "on time", "bold": true },
                { "text": " and " },
                { "text": "well", "italic": true, "color": "#C00000" },
                { "text": ". Tab\tthen\u{2028}break. " },
                { "text": "Shaded", "highlight": "#FFDAB9" },
                { "text": " " },
                { "text": "marked", "highlight": "#00FF00" },
                { "text": " page " },{ "text":"￼","object":{"kind":"page"} },{ "text": " of the plan, see " },
                { "text": "the site", "link": "https://example.com/" },
                { "text": "." },{"text":"￼","script":"super","object":{"kind":"note","note":"footnote1"}}
            ] },
            { "id": "p4", "style": "Normal", "align": "center", "runs": [
                { "text": "Kept text, " },
                { "text": "removed ", "deleted": { "id": "1", "author": "Ann", "time": 1_767_225_600_000.0 } },
                { "text": "inserted", "inserted": { "id": "2", "author": "Ann", "time": 1_767_225_600_000.0 } },
                { "text": "." }
            ] },
            // Word's List Paragraph has no space between its paragraphs.
            { "id": "p5", "style": "Normal", "list": { "kind": "bullet", "level": 0 },
              "contextualSpacing":true,"numberingId":"num1", "runs": [{ "text": "First point" }] },
            { "id": "p6", "style": "Normal", "list": { "kind": "bullet", "level": 1 },
              "contextualSpacing":true,"numberingId":"num1", "runs": [{ "text": "Under it" }] },
            { "id": "p7", "style": "Normal", "list": { "kind": "bullet", "level": 2 },
              "contextualSpacing":true,"numberingId":"num1", "runs": [{ "text": "Under that" }] },
            { "id": "p8", "style": "Normal", "list": { "kind": "number", "level": 0 },
              "contextualSpacing":true,"numberingId":"num2", "runs": [{ "text": "Step one" }] },
            { "id": "p9", "style": "Normal", "list": { "kind": "number", "level": 1, "format": "a)" },
              "contextualSpacing":true,"numberingId":"num2", "runs": [{ "text": "Step one, a" }] },
            // A style not one of the document's: Normal, with what it set.
            { "id": "p10", "style": "Normal", "spaceBefore": 6.0, "runs": [
                { "text": "My own style", "bold": true, "color": "#7030A0" }
            ] },
            { "id": "p11", "style": "Normal", "runs": [{ "text": "Cell A1" }] },
            { "id": "p12", "style": "Normal", "runs": [{ "text": "Cell B1" }] },
            { "id": "p13", "style": "Normal", "runs": [{ "text": "After the table, with a box." }, {"text":"￼","object":{"kind":"picture","width":0.75,"height":0.75,"format":"png","bytes":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}}] },
            { "id": "p14", "style": "Normal", "runs": [{ "text": "In the text box" }] },
            { "id": "p15", "style": "Quote", "runs": [{ "text": "Said and done." }] },
            { "id": "p16", "style": "Heading 2","keepLines":true,"keepNext":true, "runs": [{ "text": "Arial heading", "font": "Arial" }] }
        ])
    );
}

#[test]
fn a_word_file_s_lists_page_and_what_is_left_out() {
    let (doc, left_out) = word();
    let labels: Vec<_> = labels(&doc).into_iter().flatten().collect();
    assert_eq!(labels, ["•", "○", "▪", "1.", "a)"]);
    // A4, with Word's margins for it.
    let a4: DocPage = serde_json::from_value(
        json!({ "width": 595.3, "height": 841.9,"headerDistance":35.4,"footerDistance":35.4,
        "margins": { "top": 72, "right": 72, "bottom": 72, "left": 72 } }),
    )
    .unwrap();
    assert_eq!(doc.page, a4);
    assert_eq!(
        left_out,
        DocxLeftOut {
            pictures: 0,
            tables: 0,
            text_boxes: 1,
            equations: 0,
            notes: 0,
            comments: 0,
            headers_and_footers: 0,
            links: 0,
            tracked_changes: 0,
            breaks: 1,
            styles: 1,
        }
    );
}

#[test]
fn what_is_not_a_word_file_is_refused_saying_why() {
    for bytes in [&b""[..], b"not a zip", b"PK\x03\x04 cut short"] {
        let error = doc_from_docx(bytes).unwrap_err();
        assert_eq!(error.code(), "invalid_docx", "{error}");
    }
    // A .docx damaged: its document's text is not what its CRC says.
    let book = written(&json!([{ "id": "p1", "style": "Normal" }]), None);
    let mut docx = book.docx("Memo").unwrap();
    let at = docx.windows(8).position(|w| w == b"<w:body>").unwrap();
    docx[at + 1] = b'x';
    let error = doc_from_docx(&docx).unwrap_err();
    assert_eq!(error.code(), "invalid_docx");
    assert!(error.to_string().contains("damaged"), "{error}");
}

#[test]
fn docs_para_103_numbered_lists_keep_their_instances_and_starts() {
    let source = include_bytes!("fixtures/ComplexNumberedLists.docx");
    let imported = doc_from_docx(source).unwrap();
    let book = Document::from_doc(imported.doc, vec![]).unwrap();
    for doc in [book.view(), round_trip(&book).0] {
        let actual = doc
            .paragraphs()
            .filter_map(|p| p.label.as_deref())
            .collect::<Vec<_>>();
        assert_eq!(
            actual,
            [
                "1.", "2.", "a.", "b.", "c.", "3.", "4.", "1.", "2.", "3.", "10.", "11.", "12.",
                "13."
            ]
        );
    }
}

#[test]
fn docs_para_104_resume_dates_use_right_tabs() {
    let imported = doc_from_docx(include_bytes!("fixtures/1-resume.docx")).unwrap();
    let book = Document::from_doc(imported.doc, vec![]).unwrap();
    for doc in [book.view(), round_trip(&book).0] {
        let job = serde_json::to_value(doc.paragraphs().nth(3).unwrap()).unwrap();
        assert!(
            job["runs"]
                .as_array()
                .unwrap()
                .iter()
                .any(|r| r["text"].as_str().unwrap().contains('\t'))
        );
        assert_eq!(job["tabStops"][0]["alignment"], "right");
        assert_eq!(job["tabStops"][0]["position"], 496.8);
        let experience = serde_json::to_value(doc.paragraphs().nth(2).unwrap()).unwrap();
        assert_eq!(
            experience["borders"]["bottom"],
            json!({"width":0.75,"color":"#1F4E79","offset":1.0,"style":"single"})
        );
    }
}

#[test]
fn docs_para_101_paragraph_settings_survive_word_and_exact_undo() {
    let book = written(
        &json!([{"id":"p1","style":"Quote","bidi":true,"lineRule":"exact","lineSpacing":15.5,"spaceBefore":3,"spaceAfter":7,"contextualSpacing":true,"keepLines":true,"keepNext":true,"widowControl":false,"pageBreakBefore":true,"indentFirst":-12,"indentLeft":24,"indentRight":9,"shading":"#FFEE99","borders":{"bottom":{"width":1.5,"style":"double","offset":3,"color":"#AA2233"}},"tabStops":[{"position":72,"alignment":"decimal","leader":"dot"},{"position":150,"alignment":"bar","leader":"none"}],"runs":[{"text":"Cost\t12.50"}]}]),
        None,
    );
    let (back, left) = round_trip(&book);
    assert!(left.is_empty());
    assert_eq!(back, book.view());
    let mut edited = book;
    let before = edited.to_json();
    let change=serde_json::from_value(json!({"type":"setParagraph","paragraph":"p1","settings":{"tabStops":null,"borders":null,"lineRule":"atLeast","lineSpacing":18,"bidi":false,"shading":null,"keepNext":false}})).unwrap();
    let reverse = edited.apply(vec![change]).unwrap();
    edited.apply(reverse).unwrap();
    assert_eq!(edited.to_json(), before);
}
