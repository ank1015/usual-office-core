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
    let again = Document::from_doc(read.doc, vec![])
        .unwrap()
        .with_assets(&read.assets);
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
            usual_core::DocBlock::Toc(_) | usual_core::DocBlock::Linked(_) => Vec::new(),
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
            { "id": "p1", "style": "Title", "runs": [{ "text": "Project plan" }] },
            { "id": "p2", "style": "Heading 1", "runs": [{ "text": "Goals" }] },
            { "id": "p3", "style": "Normal", "runs": [
                { "text": "We ship " },
                { "text": "on time", "bold": true },
                { "text": " and " },
                { "text": "well", "characterStyle": "Emphasis", "color": "#C00000" },
                { "text": ". Tab\tthen\u{2028}break. " },
                { "text": "Shaded", "highlight": "#FFDAB9" },
                { "text": " " },
                { "text": "marked", "highlight": "#00FF00" },
                { "text": " page " },{ "text":"￼","object":{"kind":"page"} },{ "text": " of the plan, see " },
                { "text": "the site", "characterStyle":"Hyperlink", "link": "https://example.com/" },
                { "text": "." },{"text":"￼","script":"super","object":{"kind":"note","note":"footnote1"}}
            ] },
            { "id": "p4", "style": "Normal", "align": "center", "runs": [
                { "text": "Kept text, " },
                { "text": "removed ", "deleted": { "id": "1", "author": "Ann", "time": 1_767_225_600_000.0 } },
                { "text": "inserted", "inserted": { "id": "2", "author": "Ann", "time": 1_767_225_600_000.0 } },
                { "text": "." }
            ] },
            // Word's List Paragraph has no space between its paragraphs.
            { "id": "p5", "style": "List Paragraph", "list": { "kind": "bullet", "level": 0 },
              "numberingId":"num1", "runs": [{ "text": "First point" }] },
            { "id": "p6", "style": "List Paragraph", "list": { "kind": "bullet", "level": 1 },
              "numberingId":"num1", "runs": [{ "text": "Under it" }] },
            { "id": "p7", "style": "List Paragraph", "list": { "kind": "bullet", "level": 2 },
              "numberingId":"num1", "runs": [{ "text": "Under that" }] },
            { "id": "p8", "style": "List Paragraph", "list": { "kind": "number", "level": 0 },
              "numberingId":"num2", "runs": [{ "text": "Step one" }] },
            { "id": "p9", "style": "List Paragraph", "list": { "kind": "number", "level": 1, "format": "a)" },
              "numberingId":"num2", "runs": [{ "text": "Step one, a" }] },
            // The character and paragraph definitions remain in the document stylesheet.
            { "id": "p10", "style": "MyStyle", "runs": [
                { "text": "My own style" }
            ] },
            { "id": "p11", "style": "Normal", "runs": [{ "text": "Cell A1" }] },
            { "id": "p12", "style": "Normal", "runs": [{ "text": "Cell B1" }] },
            { "id": "p13", "style": "Normal", "runs": [{ "text": "After the table, with a box." }, {"text":"￼","object":{"kind":"shape","preset":"rect","width":144.0,"height":36.0,"paragraphs":["In the text box"],"anchor":{"wrap":"square","distance":{"left":9.0,"right":9.0,"top":0.0,"bottom":0.0},"layer":1,"horizontal":{"relativeFrom":"column","offset":0.0},"vertical":{"relativeFrom":"paragraph","offset":0.0}}}}, {"text":"￼","object":{"kind":"picture","width":0.75,"height":0.75,"format":"png","asset":"6b7fa434f92a8b80aab02d9bf1a12e49ffcae424e4013a1c4f68b67e3d2bbcd0"}}] },
            { "id": "p14", "style": "Quote", "pageBreakAfter":true, "runs": [{ "text": "Said and done." }] },
            { "id": "p16", "style": "Heading 2",
              "runs": [{ "text": "Arial heading" }] }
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
            text_boxes: 0,
            notes: 0,
            comments: 0,
            headers_and_footers: 0,
            links: 0,
            tracked_changes: 0,
            breaks: 0,
            styles: 0,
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
        &json!([{"id":"p1","style":"Quote","bidi":true,"lineRule":"exact","lineSpacing":15.5,"spaceBefore":3,"spaceAfter":7,"widowControl":false,"pageBreakBefore":true,"indentFirst":-12,"indentLeft":24,"indentRight":9,"shading":"#FFEE99","borders":{"bottom":{"width":1.5,"style":"double","offset":3,"color":"#AA2233"}},"tabStops":[{"position":72,"alignment":"decimal","leader":"dot"},{"position":150,"alignment":"bar","leader":"none"}],"runs":[{"text":"Cost\t12.50"}]}]),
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

// DOCS-MODEL-009
#[test]
fn paragraph_mark_formatting_round_trips_separately_from_list_text() {
    let book = written(
        &json!([{
            "id": "p1", "style": "Normal", "list": {"kind": "number", "level": 0},
            "mark": {"bold": true, "size": 24.5, "font": "Georgia", "color": "#12AB56"},
            "runs": [{"text": "Ordinary text"}]
        }]),
        None,
    );
    let (doc, _) = round_trip(&book);
    assert_eq!(doc, book.view());
}

// DOCS-LAYOUT-008: The settings and suppressed paragraphs use Word's own elements.
#[test]
fn line_numbering_and_section_boundaries_round_trip_through_word() {
    let mut book = written(
        &json!([
            {"id":"p1", "style":"Normal", "sectionBreakAfter":true, "runs":[{"text":"First"}]},
            {"id":"p2", "style":"Normal", "suppressLineNumbers":true, "runs":[{"text":"Second"}]}
        ]),
        None,
    );
    apply(
        &mut book,
        json!({"type":"setDocPage","lineNumbers":{
            "restart":"newSection","start":4,"countBy":2,"distance":12.5
        }}),
    );
    let bytes = book.docx("Numbered").unwrap();
    // The engine writes stored ZIP entries, so the XML is also visible in the archive bytes.
    let raw = String::from_utf8_lossy(&bytes);
    assert_eq!(
        raw.matches(
            r#"<w:lnNumType w:countBy="2" w:start="4" w:restart="newSection" w:distance="250"/>"#
        )
        .count(),
        2
    );
    assert!(raw.contains(r#"<w:suppressLineNumbers w:val="1"/>"#));
    let (view, _) = round_trip(&book);
    assert_eq!(view.page.line_numbers, book.view().page.line_numbers);
    let paragraphs = view.paragraphs().collect::<Vec<_>>();
    assert_eq!(paragraphs[0].section_break_after, Some(true));
    assert_eq!(paragraphs[1].suppress_line_numbers, Some(true));
}

// DOCS-LAYOUT-007: A Word page border can apply only to the first page, with any edge omitted.
#[test]
fn selected_border_edges_and_text_relative_distances_round_trip_through_word() {
    let mut book = Document::default();
    apply(
        &mut book,
        json!({"type":"setDocPage","border":{
            "style":"double","color":"#226688","width":2.5,"offset":8,
            "offsets":{"top":8,"right":10,"bottom":8,"left":11},
            "sides":["top","left","right"],"fromText":true,"display":"firstPage"
        }}),
    );
    let (view, _) = round_trip(&book);
    assert_eq!(view.page.border, book.view().page.border);
}

// DOCS-PIC-108: preserve the geometry, stacking and media of anchored drawings.
#[test]
fn real_floating_arrows_and_metafiles_round_trip() {
    for (bytes, count, anchors) in [
        (
            include_bytes!("fixtures/picture-anchors.docx").as_slice(),
            4,
            3,
        ),
        (
            include_bytes!("fixtures/picture-formats.docx").as_slice(),
            5,
            0,
        ),
    ] {
        let read = doc_from_docx(bytes).unwrap();
        assert_eq!(read.left_out.pictures, 0);
        let pictures = |doc: &Doc| {
            doc.paragraphs()
                .flat_map(|p| &p.runs)
                .filter_map(|r| serde_json::to_value(r.marks.object.as_ref()?).ok())
                .filter(|o| o["kind"] == "picture")
                .collect::<Vec<_>>()
        };
        let original = pictures(&read.doc);
        assert_eq!(original.len(), count);
        assert_eq!(
            original
                .iter()
                .filter(|p| p.get("anchor").is_some())
                .count(),
            anchors
        );
        let book = Document::from_doc(read.doc, vec![])
            .unwrap()
            .with_assets(&read.assets);
        assert_eq!(pictures(&round_trip(&book).0), original);
    }
}

// DOCS-PIC-108: text belongs to the drawing and never appears as extra body paragraphs.
#[test]
fn word_text_box_is_an_independent_positioned_shape() {
    let read = doc_from_docx(include_bytes!("fixtures/picture-text-box.docx")).unwrap();
    assert_eq!(read.left_out.text_boxes, 0);
    let shape = |doc: &Doc| {
        doc.paragraphs()
            .flat_map(|p| &p.runs)
            .find_map(|r| match &r.marks.object {
                Some(usual_core::DocObject::Shape(s)) => Some(s.clone()),
                _ => None,
            })
            .unwrap()
    };
    let original = shape(&read.doc);
    let story = original.story.as_ref().unwrap();
    assert_eq!(story.paragraphs.len(), 1);
    assert_eq!(story.paragraphs[0].runs[0].text, "Datum plane");
    let go_back = read
        .doc
        .bookmarks
        .iter()
        .find(|b| b.name == "_GoBack")
        .unwrap();
    assert_eq!(go_back.range.from.paragraph, story.paragraphs[0].id);
    assert_eq!(go_back.range.from.at, 11);
    assert!(original.anchor.is_some());
    let book = Document::from_doc(read.doc, vec![]).unwrap();
    assert_eq!(shape(&round_trip(&book).0), original);
}

#[test]
fn docs_table_107_nested_table_edits_undo_and_word_round_trip() {
    let mut book = written(
        &json!([{"kind":"table","id":"outer","columns":[120],"rows":[{"id":"r","cells":[{"id":"cell","paragraphs":[{"id":"before","style":"Normal"},{"id":"after","style":"Normal"}]}]}]}]),
        None,
    );
    let original = book.to_json();
    let ops=serde_json::from_value(json!([
      {"type":"insertParagraphs","after":"before","paragraphs":[{"kind":"table","id":"inner","columns":[60],"rows":[{"id":"ir","cells":[{"id":"ic","paragraphs":[{"id":"p","style":"Normal"}]}]}]}]},
      {"type":"insertText","paragraph":"p","at":0,"text":"Inside"},
      {"type":"setTableCell","cell":"ic","settings":{"shading":"#123456"}}
    ])).unwrap();
    let undo = book.apply(ops).unwrap();
    let (doc, left_out) = round_trip(&book);
    assert_eq!(left_out.tables, 0);
    let usual_core::DocBlock::Table(outer) = &doc.blocks[0] else {
        panic!("missing outer table")
    };
    let cell = &outer.rows[0].cells[0];
    let inner = &cell.tables_before[&cell.paragraphs[1].id][0];
    assert_eq!(inner.rows[0].cells[0].paragraphs[0].runs[0].text, "Inside");
    assert_eq!(inner.rows[0].cells[0].shading.as_deref(), Some("#123456"));
    book.apply(undo).unwrap();
    assert_eq!(book.to_json(), original);
}

#[test]
fn docs_section_002_header_tab_stops_replace_or_clear_the_style_defaults() {
    let mut doc = Doc::default();
    doc.page.default_tab_stop = Some(24.0);
    doc.header = serde_json::from_value(json!([
        {"id":"h1","style":"Header","tabStops":[{"position":180,"alignment":"right","leader":"dot"}],"runs":[{"text":"Name"},{"text":"￼","object":{"kind":"tab"}},{"text":"Date"}]},
        {"id":"h2","style":"Header","tabStops":[]}
    ])).unwrap();
    let book = Document::from_doc(doc.clone(), vec![]).unwrap();
    let (back, left) = round_trip(&book);
    assert!(left.is_empty());
    assert_eq!(back.page.default_tab_stop, Some(24.0));
    for (actual, expected) in back.header.iter().zip(&doc.header) {
        assert_eq!(actual.tab_stops, expected.tab_stops);
        assert_eq!(actual.runs, expected.runs);
    }
    assert_eq!(back.header.len(), 2);
}

// DOCS-STYLE-003, DOCS-FILE-006: a definition has its own identity and sparse overrides.
#[test]
fn named_styles_inherit_roundtrip_and_reverse_exactly() {
    let mut book = Document::default();
    let before = book.to_json();
    let actions = json!([
        {"type":"setStyle","key":"Base","definition":{"name":"Base prose","basedOn":"Normal","paragraph":{"spaceBefore":6,"indentLeft":18},"run":{"size":14,"font":"Cambria","smallCaps":true,"underline":true,"underlineStyle":"double","underlineColor":"#226699"}}},
        {"type":"setStyle","key":"Aside","definition":{"name":"Aside text","basedOn":"Base","next":"Base","linked":"AsideChar","paragraph":{"align":"right","tabStops":[{"position":72,"alignment":"right","leader":"dot"}],"borders":{"bottom":{"style":"single","color":"#334455","width":1,"offset":0}}},"run":{"bold":true}}},
        {"type":"setStyle","key":"AsideChar","definition":{"name":"Aside emphasis","character":true,"linked":"Aside","run":{"italic":true,"caps":true}}},
        {"type":"setParagraph","paragraph":"p1","style":"Aside"},
        {"type":"insertText","paragraph":"p1","at":0,"text":"A","marks":{"characterStyle":"AsideChar","underline":true}},
        {"type":"splitParagraph","paragraph":"p1","at":1,"id":"p2"}
    ]);
    let undo = book
        .apply(serde_json::from_value(actions).unwrap())
        .unwrap();
    let read = doc_from_docx(&book.docx("Styles").unwrap()).unwrap();
    assert_eq!(read.left_out.styles, 0);
    let again = Document::from_doc(read.doc, vec![]).unwrap();
    for model in [&book, &again] {
        let doc = model.view();
        let p = doc.paragraphs().next().unwrap();
        assert_eq!(p.style, "Aside");
        assert_eq!(p.runs[0].marks.font, None);
        assert_eq!(p.runs[0].marks.small_caps, None);
        assert_eq!(p.runs[0].marks.caps, None);
        assert_eq!(
            p.runs[0].marks.character_style.as_deref(),
            Some("AsideChar")
        );
        assert_eq!(doc.paragraphs().nth(1).unwrap().style, "Base");
        let s = &doc.styles["Aside"];
        assert_eq!(s.based_on.as_deref(), Some("Base"));
        assert_eq!(s.linked.as_deref(), Some("AsideChar"));
        assert_eq!(s.next.as_deref(), Some("Base"));
        let look = model
            .doc_styles()
            .into_iter()
            .find(|s| s.name == "Aside")
            .unwrap();
        assert_eq!(look.font, "Cambria");
        assert_eq!(look.size.to_bits(), 14f64.to_bits());
        assert_eq!(look.bold, Some(true));
        let marks = look.run.as_ref().unwrap();
        assert_eq!(marks.small_caps, Some(true));
        assert_eq!(
            marks.underline_style,
            Some(usual_core::UnderlineStyle::Double)
        );
        assert_eq!(marks.underline_color.as_deref(), Some("#226699"));
        assert_eq!(
            serde_json::to_value(&doc.styles["AsideChar"].run).unwrap()["caps"],
            true
        );
        assert_eq!(look.indent_left, Some(18.));
        assert_eq!(
            serde_json::to_value(s).unwrap()["paragraph"]["tabStops"][0]["position"],
            72.
        );
    }
    let redo = book.apply(undo).unwrap();
    assert_eq!(book.to_json(), before);
    book.apply(redo).unwrap();
    assert_eq!(book.view().styles, again.view().styles);
    assert_eq!(book.view().style_defaults, again.view().style_defaults);
}

#[test]
fn docs_style_003_numbering_belongs_to_the_style() {
    let mut book = Document::default();
    apply(
        &mut book,
        json!({"type":"setStyle","key":"Steps","definition":{"name":"Steps","basedOn":"Normal","paragraph":{"list":{"kind":"number","level":0,"format":"A."}}}}),
    );
    apply(
        &mut book,
        json!({"type":"setParagraph","paragraph":"p1","style":"Steps"}),
    );
    for model in [
        &book,
        &Document::from_doc(
            doc_from_docx(&book.docx("Steps").unwrap()).unwrap().doc,
            vec![],
        )
        .unwrap(),
    ] {
        let view = model.view();
        assert_eq!(
            view.styles["Steps"].paragraph.list,
            book.view().styles["Steps"].paragraph.list
        );
        let p = view.paragraphs().next().unwrap();
        assert_eq!(p.list, None);
        assert_eq!(p.label.as_deref(), Some("A."));
    }
}

#[test]
fn docs_style_003_symbol_and_unnumbered_levels_survive_style_export() {
    let mut book = Document::default();
    let numbering = json!({"id":"chapters","levels":[
        {"list":{"kind":"bullet","level":0,"bullet":"%"},"wordFormat":"none","pattern":"%1","start":1},
        {"list":{"kind":"bullet","level":1,"bullet":"•"},"font":"Symbol","pattern":"","start":1}
    ]});
    apply(
        &mut book,
        json!({"type":"setStyle","key":"Chapters","definition":{"name":"Chapters","paragraph":{"list":{"kind":"bullet","level":0,"bullet":"%"},"numbering":numbering}}}),
    );
    apply(
        &mut book,
        json!({"type":"setParagraph","paragraph":"p1","style":"Chapters"}),
    );
    let again = Document::from_doc(
        doc_from_docx(&book.docx("Chapters").unwrap()).unwrap().doc,
        vec![],
    )
    .unwrap();
    assert_eq!(
        book.view().styles["Chapters"].paragraph.numbering,
        again.view().styles["Chapters"].paragraph.numbering
    );
    assert_eq!(
        again.view().paragraphs().next().unwrap().label.as_deref(),
        Some("")
    );
}

#[test]
fn docs_style_003_child_style_adds_and_clears_individual_inherited_tabs() {
    let mut book = Document::default();
    apply(
        &mut book,
        json!({"type":"setStyle","key":"Stops","definition":{"name":"Stops","basedOn":"Normal","paragraph":{"tabStops":[{"position":36,"alignment":"left","leader":"none"},{"position":72,"alignment":"right","leader":"dot"}],"lineRule":"exact","lineSpacing":18}}}),
    );
    apply(
        &mut book,
        json!({"type":"setStyle","key":"Child","definition":{"name":"Child","basedOn":"Stops","clearedTabs":[36],"paragraph":{"lineSpacing":1.5,"tabStops":[{"position":108,"alignment":"right","leader":"none"}]}}}),
    );
    let again = Document::from_doc(
        doc_from_docx(&book.docx("Tabs").unwrap()).unwrap().doc,
        vec![],
    )
    .unwrap();
    for model in [&book, &again] {
        let look = model
            .doc_styles()
            .into_iter()
            .find(|s| s.name == "Child")
            .unwrap();
        let settings = serde_json::to_value(look.settings.unwrap()).unwrap();
        assert!(settings.get("lineRule").is_none());
        assert_eq!(
            settings["tabStops"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v["position"].as_f64().unwrap())
                .collect::<Vec<_>>(),
            vec![72., 108.]
        );
        assert_eq!(model.view().styles["Child"].cleared_tabs, vec![36.]);
    }
}

#[test]
fn version_one_cover_paragraphs_upgrade_to_first_page_stories() {
    let legacy = json!({"version":1,"doc":{"page":usual_core::LETTER,"blocks":[{"kind":"paragraph","id":"cover-header","style":"Normal"}],"header":[{"id":"h","style":"Header"},{"id":"logo","style":"Header","firstPageOnly":true}]}});
    let doc = Document::from_json(&legacy.to_string()).unwrap();
    let reopened = usual_core::doc_from_docx(&doc.docx("Cover").unwrap())
        .unwrap()
        .doc;
    assert_eq!(reopened.header.len(), 1);
    let section = reopened.page.section.unwrap();
    assert_eq!(section.different_first, Some(true));
    let first = &section.stories[0];
    assert_eq!(first.variant, usual_core::MarginVariant::First);
    assert_eq!(first.paragraphs.len(), 1);
    assert_eq!(first.paragraphs[0].first_page_only, None);
}

// DOCS-KEY-013
#[test]
fn keyboard_font_effects_survive_word() {
    for marks in [
        json!({"caps":true}),
        json!({"smallCaps":true}),
        json!({"underline":true,"underlineStyle":"words","underlineColor":"#123456"}),
        json!({"underline":true,"underlineStyle":"double"}),
    ] {
        let mut book = written(
            &json!([{"id":"p1","style":"Normal","runs":[{"text":"abc"}]}]),
            None,
        );
        apply(
            &mut book,
            json!({"type":"formatText","paragraph":"p1","from":0,"to":3,"marks":marks}),
        );
        assert_eq!(round_trip(&book).0, book.view());
    }
}
