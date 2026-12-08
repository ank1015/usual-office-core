//! Documents: tabs of paragraphs of runs of text (decision 0029, `spec/docs/engine.md`).

use serde_json::{Value as Json, json};
use usual_core::{Doc, Document, Error, LETTER, Op};
fn op(value: Json) -> Op {
    let shown = value.to_string();
    serde_json::from_value(value).unwrap_or_else(|e| panic!("not an op: {shown}: {e}"))
}

fn apply(book: &mut Document, value: Json) {
    let shown = value.to_string();
    book.apply(vec![op(value)])
        .unwrap_or_else(|e| panic!("{shown}: {e}"));
}

/// Why an operation is refused; it changed nothing.
fn refused(book: &mut Document, value: Json) -> Error {
    let before = book.clone();
    let shown = value.to_string();
    let error = book
        .apply(vec![op(value)])
        .expect_err(&format!("taken: {shown}"));
    assert_eq!(*book, before, "{shown}");
    error
}

fn book() -> Document {
    Document::default()
}
fn written(paragraphs: &Json) -> Document {
    let mut book = book();
    apply(
        &mut book,
        json!({ "type": "setDoc", "paragraphs": paragraphs }),
    );
    book
}

/// The document's paragraphs, as JSON, as the app reads them.
fn paragraphs(book: &Document) -> Json {
    serde_json::to_value(book.view().paragraphs().collect::<Vec<_>>()).unwrap()
}

/// Each paragraph's text, its runs joined.
fn texts(book: &Document) -> Vec<String> {
    book.view()
        .paragraphs()
        .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect())
        .collect()
}

/// "Hello world": `Hello ` plain, `world` bold.
fn hello() -> Document {
    written(&json!([
        { "id": "p1", "style": "Normal", "runs": [{ "text": "Hello " }, { "text": "world", "bold": true }] }
    ]))
}

// DOCS-MODEL-001

#[test]
fn a_document_is_added_with_one_empty_paragraph_on_a_letter_page() {
    let book = book();
    let doc = book.view();
    assert_eq!(doc.page, LETTER);
    assert_eq!(
        serde_json::to_value(&doc).unwrap(),
        json!({
            "page": { "headerDistance":36.0, "footerDistance":36.0, "width": 612.0, "height": 792.0,
                "margins": { "top": 72.0, "right": 72.0, "bottom": 72.0, "left": 72.0 } },
            "blocks": [{ "kind": "paragraph", "id": "p1", "style": "Normal", "runs": [] }], "header": [], "footer": [], "notes": []
        })
    );
}

#[test]
fn runs_side_by_side_are_never_the_same_and_none_is_empty() {
    let book = written(&json!([
        { "id": "p1", "style": "Normal", "runs": [
            { "text": "a" }, { "text": "" }, { "text": "b" },
            { "text": "c", "bold": true }, { "text": "d", "bold": true, "color": "#ff0000" }
        ] },
        { "id": "p2", "style": "Normal", "runs": [{ "text": "" }] }
    ]));
    assert_eq!(
        paragraphs(&book),
        json!([
            { "id": "p1", "style": "Normal", "runs": [
                { "text": "ab" }, { "text": "c", "bold": true },
                { "text": "d", "bold": true, "color": "#FF0000" }
            ] },
            { "id": "p2", "style": "Normal", "runs": [] }
        ])
    );
}

/// The labels of paragraphs in lists, by their lists.
fn labels(lists: &[Json]) -> Vec<Option<String>> {
    let paragraphs: Vec<Json> = lists
        .iter()
        .enumerate()
        .map(|(i, list)| {
            let mut p = json!({ "id": format!("p{i}"), "style": "Normal", "runs": [] });
            if !list.is_null() {
                p["list"] = list.clone();
            }
            p
        })
        .collect();
    written(&Json::Array(paragraphs))
        .view()
        .paragraphs()
        .cloned()
        .map(|p| p.label)
        .collect()
}

fn number(level: u8) -> Json {
    json!({ "kind": "number", "level": level })
}

fn bullet(level: u8) -> Json {
    json!({ "kind": "bullet", "level": level })
}

fn some(labels: &[&str]) -> Vec<Option<String>> {
    labels
        .iter()
        .map(|l| (!l.is_empty()).then(|| (*l).to_owned()))
        .collect()
}

#[test]
fn a_numbered_paragraph_counts_those_at_its_level_back_to_a_lower_one_or_none() {
    assert_eq!(
        labels(&[
            number(0),
            number(0),
            number(1),
            number(1),
            number(2),
            number(0),
            number(1),
            Json::Null,
            number(0),
        ]),
        some(&["1.", "2.", "a.", "b.", "i.", "3.", "a.", "", "1."])
    );
    // A bullet at its level does not stop the count; one at a lower level restarts it.
    assert_eq!(
        labels(&[number(1), bullet(1), number(1), bullet(0), number(1)]),
        some(&["a.", "○", "b.", "•", "a."])
    );
}

#[test]
fn bullets_and_formats_go_by_level_unless_given() {
    let levels: Vec<Json> = (0..9).map(bullet).collect();
    assert_eq!(
        labels(&levels),
        some(&["•", "○", "▪", "•", "○", "▪", "•", "○", "▪"])
    );
    let levels: Vec<Json> = (0..4).map(number).collect();
    assert_eq!(labels(&levels), some(&["1.", "a.", "i.", "1."]));
    let formats = [
        "1.", "1)", "(1)", "a.", "a)", "(a)", "A.", "A)", "i.", "i)", "I.", "I)",
    ];
    for (format, expected) in formats.iter().zip([
        "2.", "2)", "(2)", "b.", "b)", "(b)", "B.", "B)", "ii.", "ii)", "II.", "II)",
    ]) {
        let list = json!({ "kind": "number", "level": 0, "format": format });
        assert_eq!(
            labels(&[list.clone(), list])[1].as_deref(),
            Some(expected),
            "{format}"
        );
    }
    let star = json!({ "kind": "bullet", "level": 0, "bullet": "★" });
    assert_eq!(labels(&[star]), some(&["★"]));
}

#[test]
fn a_label_is_worked_out_never_kept() {
    let mut book = written(&json!([
        { "id": "a", "style": "Normal", "runs": [], "list": number(0), "label": "9." },
        { "id": "b", "style": "Normal", "runs": [], "list": number(0) }
    ]));
    assert_eq!(paragraphs(&book)[0]["label"], "1.");
    apply(
        &mut book,
        json!({ "type": "removeParagraphs", "paragraphs": ["a"] }),
    );
    assert_eq!(paragraphs(&book)[0]["label"], "1.");
    assert!(!book.to_json().contains("\"label\""));
}

// DOCS-MODEL-003

#[test]
fn every_document_has_word_s_built_in_styles() {
    let styles = serde_json::to_value(book().doc_styles()).unwrap();
    let style = |name: &str| {
        styles
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == name)
            .unwrap_or_else(|| panic!("no style {name}"))
            .clone()
    };
    let names: Vec<_> = styles
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(
        names,
        [
            "Normal",
            "No Spacing",
            "Heading 1",
            "Heading 2",
            "Heading 3",
            "Heading 4",
            "Heading 5",
            "Heading 6",
            "Title",
            "Subtitle",
            "Quote",
            "Header",
            "Footer",
            "Hyperlink",
            "Heading 7",
            "Heading 8",
            "Heading 9",
            "Intense Quote",
            "List Paragraph",
            "List Bullet",
            "List Number",
            "Caption",
            "Emphasis",
            "Subtle Emphasis",
            "Intense Emphasis",
            "Strong",
            "Book Title",
            "Footnote Text",
            "TOC Heading",
            "TOC 1",
            "TOC 2",
            "TOC 3",
            "TOC 4",
            "TOC 5",
            "TOC 6",
            "TOC 7",
            "TOC 8",
            "TOC 9",
            "Endnote Text",
            "Footnote Reference",
            "Endnote Reference",
        ]
    );
    assert_eq!(
        style("Normal"),
        json!({ "name": "Normal", "font": "Calibri", "size": 11.0, "color": "#000000",
            "spaceBefore": 0.0, "spaceAfter": 8.0, "lineSpacing": 1.08 })
    );
    assert_eq!(
        style("Heading 1"),
        json!({ "name": "Heading 1", "font": "Calibri Light", "size": 16.0, "color": "#2F5496",
            "spaceBefore": 12.0, "spaceAfter": 0.0, "lineSpacing": 1.08, "next": "Normal", "settings":{"keepNext":true,"keepLines":true} })
    );
    assert_eq!(style("Heading 4")["italic"], true);
    assert_eq!(style("Heading 6")["color"], "#1F3763");
    assert_eq!(
        style("Title"),
        json!({ "name": "Title", "font": "Calibri Light", "size": 28.0, "color": "#000000",
            "spaceBefore": 0.0, "spaceAfter": 0.0, "lineSpacing": 1.0, "letterSpacing": -0.5,
            "next": "Normal" })
    );
    assert_eq!(style("Subtitle")["letterSpacing"], 0.75);
    assert_eq!(
        style("Quote"),
        json!({ "name": "Quote", "font": "Calibri", "size": 11.0, "color": "#404040",
            "italic": true, "align": "center", "spaceBefore": 10.0, "spaceAfter": 8.0,
            "lineSpacing": 1.08, "indentLeft": 43.2, "indentRight": 43.2 })
    );
    assert_eq!(style("No Spacing")["lineSpacing"], 1.0);
}

// DOCS-MODEL-004

#[test]
fn typed_text_takes_the_marks_before_it_or_after_it_at_the_start() {
    let mut book = hello();
    // At the end of the bold word: bold.
    apply(
        &mut book,
        json!({ "type": "insertText", "paragraph": "p1", "at": 11, "text": "!" }),
    );
    // At the start: as the text after it.
    apply(
        &mut book,
        json!({ "type": "insertText", "paragraph": "p1", "at": 0, "text": "Oh " }),
    );
    // Given marks: those, every one.
    apply(
        &mut book,
        json!({ "type": "insertText", "paragraph": "p1", "at": 9, "text": "big ",
            "marks": { "italic": true } }),
    );
    assert_eq!(
        paragraphs(&book)[0]["runs"],
        json!([
            { "text": "Oh Hello " }, { "text": "big ", "italic": true },
            { "text": "world!", "bold": true }
        ])
    );
    // In an empty paragraph: none.
    let mut empty = self::book();
    apply(
        &mut empty,
        json!({ "type": "insertText", "paragraph": "p1", "at": 0, "text": "Hi" }),
    );
    assert_eq!(paragraphs(&empty)[0]["runs"], json!([{ "text": "Hi" }]));
}

#[test]
fn offsets_count_utf16_code_units_as_javascript_does() {
    let mut book = written(&json!([
        { "id": "p1", "style": "Normal", "runs": [{ "text": "é😀x" }] }
    ]));
    // "é" is 1, the emoji 2.
    apply(
        &mut book,
        json!({ "type": "insertText", "paragraph": "p1", "at": 3, "text": "-" }),
    );
    assert_eq!(texts(&book), ["é😀-x"]);
    apply(
        &mut book,
        json!({ "type": "deleteText", "paragraph": "p1", "from": 1, "to": 3 }),
    );
    assert_eq!(texts(&book), ["é-x"]);
}

#[test]
fn text_is_deleted_across_runs_and_the_runs_left_are_joined() {
    let mut book = written(&json!([
        { "id": "p1", "style": "Normal", "runs": [
            { "text": "one " }, { "text": "two", "bold": true }, { "text": " three" }
        ] }
    ]));
    apply(
        &mut book,
        json!({ "type": "deleteText", "paragraph": "p1", "from": 2, "to": 8 }),
    );
    assert_eq!(paragraphs(&book)[0]["runs"], json!([{ "text": "onthree" }]));
    apply(
        &mut book,
        json!({ "type": "deleteText", "paragraph": "p1", "from": 0, "to": 7 }),
    );
    assert_eq!(paragraphs(&book)[0]["runs"], json!([]));
}

#[test]
fn marks_are_set_on_text_and_taken_out_with_null() {
    let mut book = hello();
    apply(
        &mut book,
        json!({ "type": "formatText", "paragraph": "p1", "from": 3, "to": 8,
            "marks": { "italic": true, "bold": null, "color": "#00b050", "size": 14,
                "font": "Georgia", "highlight": "#ffff00", "underline": true, "strike": false,
                "script": "sub" } }),
    );
    assert_eq!(
        paragraphs(&book)[0]["runs"],
        json!([
            { "text": "Hel" },
            { "text": "lo wo", "italic": true, "color": "#00B050", "size": 14.0,
                "font": "Georgia", "highlight": "#FFFF00", "underline": true, "strike": false,
                "script": "sub" },
            { "text": "rld", "bold": true }
        ])
    );
    apply(
        &mut book,
        json!({ "type": "formatText", "paragraph": "p1", "from": 0, "to": 11,
            "marks": { "italic": null, "color": null, "size": null, "font": null,
                "highlight": null, "underline": null, "strike": null, "script": null,
                "bold": true } }),
    );
    assert_eq!(
        paragraphs(&book)[0]["runs"],
        json!([{ "text": "Hello world", "bold": true }])
    );
}

// DOCS-MODEL-005

#[test]
fn a_split_gives_the_text_after_it_to_a_new_paragraph_of_its_style_and_settings() {
    let mut book = written(&json!([
        { "id": "p1", "style": "Quote", "align": "right", "list": bullet(1),
            "runs": [{ "text": "Hello " }, { "text": "world", "bold": true }] }
    ]));
    apply(
        &mut book,
        json!({ "type": "splitParagraph", "paragraph": "p1", "at": 8, "id": "p2" }),
    );
    assert_eq!(
        paragraphs(&book),
        json!([
            { "id": "p1", "style": "Quote", "align": "right", "list": bullet(1), "label": "○",
                "runs": [{ "text": "Hello " }, { "text": "wo", "bold": true }] },
            { "id": "p2", "style": "Quote", "align": "right", "list": bullet(1), "label": "○",
                "runs": [{ "text": "rld", "bold": true }] }
        ])
    );
}

#[test]
fn a_split_at_the_end_of_a_heading_gives_the_next_style() {
    let mut book = written(&json!([
        { "id": "h", "style": "Heading 1", "runs": [{ "text": "Plan" }] }
    ]));
    apply(
        &mut book,
        json!({ "type": "splitParagraph", "paragraph": "h", "at": 4, "id": "n" }),
    );
    // In the middle, it keeps its own.
    apply(
        &mut book,
        json!({ "type": "splitParagraph", "paragraph": "h", "at": 2, "id": "m" }),
    );
    assert_eq!(
        paragraphs(&book),
        json!([
            { "id": "h", "style": "Heading 1", "runs": [{ "text": "Pl" }] },
            { "id": "m", "style": "Heading 1", "runs": [{ "text": "an" }] },
            { "id": "n", "style": "Normal", "runs": [] }
        ])
    );
    // A style with no next style keeps its own.
    let mut quote = written(&json!([{ "id": "q", "style": "Quote", "runs": [{ "text": "x" }] }]));
    apply(
        &mut quote,
        json!({ "type": "splitParagraph", "paragraph": "q", "at": 1, "id": "r" }),
    );
    assert_eq!(paragraphs(&quote)[1]["style"], "Quote");
}

#[test]
fn a_join_puts_the_next_paragraph_s_text_at_the_end_with_its_marks() {
    let mut book = written(&json!([
        { "id": "a", "style": "Heading 2", "runs": [{ "text": "One " }] },
        { "id": "b", "style": "Normal", "align": "center",
            "runs": [{ "text": "two", "italic": true }, { "text": " three" }] },
        { "id": "c", "style": "Normal", "runs": [] }
    ]));
    apply(
        &mut book,
        json!({ "type": "joinParagraphs", "paragraph": "a" }),
    );
    assert_eq!(
        paragraphs(&book),
        json!([
            { "id": "a", "style": "Heading 2",
                "runs": [{ "text": "One " }, { "text": "two", "italic": true }, { "text": " three" }] },
            { "id": "c", "style": "Normal", "runs": [] }
        ])
    );
}

#[test]
fn a_paragraph_s_style_and_settings_are_set_and_taken_out() {
    let mut book = hello();
    apply(
        &mut book,
        json!({ "type": "setParagraph", "paragraph": "p1", "style": "Heading 3",
            "settings": { "align": "justify", "indentLeft": 36, "indentRight": 12,
                "indentFirst": -18, "spaceBefore": 6, "spaceAfter": 0, "lineSpacing": 2,
                "list": { "kind": "number", "level": 2, "format": "I)" } } }),
    );
    assert_eq!(
        paragraphs(&book)[0],
        json!({ "id": "p1", "style": "Heading 3", "label": "I)",
            "runs": [{ "text": "Hello " }, { "text": "world", "bold": true }],
            "align": "justify", "indentLeft": 36.0, "indentRight": 12.0, "indentFirst": -18.0,
            "spaceBefore": 6.0, "spaceAfter": 0.0, "lineSpacing": 2.0,
            "list": { "kind": "number", "level": 2, "format": "I)" } })
    );
    apply(
        &mut book,
        json!({ "type": "setParagraph", "paragraph": "p1",
            "settings": { "align": null, "indentLeft": null, "indentRight": null,
                "indentFirst": null, "spaceBefore": null, "spaceAfter": null,
                "lineSpacing": null, "list": null } }),
    );
    assert_eq!(
        paragraphs(&book)[0],
        json!({ "id": "p1", "style": "Heading 3",
            "runs": [{ "text": "Hello " }, { "text": "world", "bold": true }] })
    );
}

#[test]
fn paragraphs_are_inserted_after_one_or_first_and_removed() {
    let mut book = hello();
    apply(
        &mut book,
        json!({ "type": "insertParagraphs", "after": "p1", "paragraphs": [
            { "id": "p2", "style": "Normal", "runs": [{ "text": "Two" }] },
            { "id": "p3", "style": "Normal", "runs": [{ "text": "Three" }] }
        ] }),
    );
    apply(
        &mut book,
        json!({ "type": "insertParagraphs", "after": null, "paragraphs": [
            { "id": "p0", "style": "Title", "runs": [{ "text": "Zero" }] }
        ] }),
    );
    assert_eq!(texts(&book), ["Zero", "Hello world", "Two", "Three"]);
    apply(
        &mut book,
        json!({ "type": "removeParagraphs", "paragraphs": ["p0", "p2"] }),
    );
    assert_eq!(texts(&book), ["Hello world", "Three"]);
}

#[test]
fn a_document_written_whole_keeps_its_page() {
    let mut book = hello();
    apply(
        &mut book,
        json!({ "type": "setDoc", "paragraphs": [
            { "id": "x", "style": "No Spacing", "runs": [{ "text": "All new" }] }
        ] }),
    );
    let doc: Doc = book.view();
    assert_eq!(doc.page, LETTER);
    assert_eq!(texts(&book), ["All new"]);
}

#[test]
#[allow(clippy::too_many_lines)] // Every refusal, each said.
fn what_cannot_be_done_to_a_document_is_refused_saying_why() {
    let mut book = written(&json!([
        { "id": "p1", "style": "Normal", "runs": [{ "text": "a😀b" }] },
        { "id": "p2", "style": "Normal", "runs": [] }
    ]));
    let say = |book: &mut Document, value: Json| {
        let error = refused(book, value);
        (error.code(), error.to_string())
    };
    let text = |at: u32, text: &str| json!({ "type": "insertText", "paragraph": "p1", "at": at, "text": text });
    assert_eq!(
        say(
            &mut book,
            json!({ "type": "formatText", "paragraph": "p9", "from": 0, "to": 1, "marks": { "bold": true } })
        ),
        (
            "unknown_paragraph",
            "no paragraph of the document has the ID \"p9\"".into()
        )
    );
    assert_eq!(
        say(&mut book, text(5, "x")),
        (
            "invalid_offset",
            "offset 5 is past the end of the paragraph \"p1\", whose text is 4 long".into()
        )
    );
    assert_eq!(say(&mut book, text(2, "x")).0, "invalid_offset");
    assert_eq!(
        say(
            &mut book,
            json!({ "type": "deleteText", "paragraph": "p1", "from": 3, "to": 1 })
        )
        .0,
        "invalid_doc"
    );
    for (bad, said) in [("a\nb", "line break"), ("a\rb", "carriage return")] {
        let (code, message) = say(&mut book, text(0, bad));
        assert_eq!(code, "invalid_doc");
        assert!(message.contains(said), "{message}");
    }
    assert_eq!(
        say(
            &mut book,
            json!({ "type": "splitParagraph", "paragraph": "p1", "at": 1, "id": "p2" })
        ),
        (
            "duplicate_id",
            "a paragraph has the ID \"p2\" already".into()
        )
    );
    assert_eq!(
        say(&mut book, json!({ "type": "insertParagraphs", "after": null, "paragraphs": [
            { "id": "n", "style": "Normal", "runs": [] }, { "id": "n", "style": "Normal", "runs": [] }
        ] })).0,
        "duplicate_id"
    );
    assert_eq!(
        say(&mut book, json!({ "type": "setDoc", "paragraphs": [
            { "id": "n", "style": "Normal", "runs": [] }, { "id": "n", "style": "Normal", "runs": [] }
        ] })).0,
        "duplicate_id"
    );
    assert_eq!(
        say(
            &mut book,
            json!({ "type": "setParagraph", "paragraph": "p1", "style": "Missing" })
        ),
        (
            "unknown_style",
            "a document has no style \"Missing\"".into()
        )
    );
    assert_eq!(
        say(
            &mut book,
            json!({ "type": "insertParagraphs", "after": "p1", "paragraphs": [
            { "id": "n", "style": "Body", "runs": [] }
        ] })
        )
        .0,
        "unknown_style"
    );
    assert_eq!(
        say(
            &mut book,
            json!({ "type": "removeParagraphs", "paragraphs": ["p1", "p2"] })
        ),
        (
            "invalid_doc",
            "a document keeps at least one paragraph: removing all of them is refused".into()
        )
    );
    assert_eq!(
        say(
            &mut book,
            json!({ "type": "joinParagraphs", "paragraph": "p2" })
        ),
        (
            "invalid_doc",
            "\"p2\" is the document's last paragraph: there is none after it to join".into()
        )
    );
    assert_eq!(
        say(&mut book, json!({ "type": "setDoc", "paragraphs": [] })).0,
        "invalid_doc"
    );
    // What a paragraph or its text cannot be.
    for value in [
        json!({ "type": "formatText", "paragraph": "p1", "from": 0, "to": 1, "marks": { "color": "red" } }),
        json!({ "type": "formatText", "paragraph": "p1", "from": 0, "to": 1, "marks": { "size": 0 } }),
        json!({ "type": "formatText", "paragraph": "p1", "from": 0, "to": 1, "marks": { "font": " " } }),
        json!({ "type": "insertText", "paragraph": "p1", "at": 0, "text": "x", "marks": { "highlight": "#12345" } }),
        json!({ "type": "setParagraph", "paragraph": "p1", "settings": { "list": { "kind": "bullet", "level": 9 } } }),
        json!({ "type": "setParagraph", "paragraph": "p1", "settings": { "list": { "kind": "bullet", "level": 0, "bullet": "ab" } } }),
        json!({ "type": "setParagraph", "paragraph": "p1", "settings": { "spaceAfter": -1 } }),
        json!({ "type": "setParagraph", "paragraph": "p1", "settings": { "lineSpacing": 0 } }),
        json!({ "type": "insertParagraphs", "after": "p1", "paragraphs": [
            { "id": "n", "style": "Normal", "runs": [{ "text": "a\nb" }] }
        ] }),
        json!({ "type": "insertParagraphs", "after": "p1", "paragraphs": [
            { "id": "", "style": "Normal", "runs": [] }
        ] }),
    ] {
        let shown = value.to_string();
        let error = refused(&mut book, value);
        assert!(
            matches!(error, Error::InvalidDoc(_) | Error::InvalidId(_)),
            "{shown}: {error}"
        );
    }
    // Refused as a change, nothing of it is applied.
    let before = book.clone();
    let change = vec![
        op(text(0, "kept?")),
        op(json!({ "type": "joinParagraphs", "paragraph": "p2" })),
    ];
    assert!(book.apply(change).is_err());
    assert_eq!(book, before);
}

// DOCS-MODEL-006

#[test]
fn undoing_a_note_in_a_text_box_or_section_margin_restores_the_document() {
    let mut book = written(&json!([
        {"id":"host","style":"Normal","runs":[{"text":"Box: "},{"text":"\u{fffc}","object":{"kind":"shape","preset":"rect","height":72,"width":144,
            "story":{"id":"box","paragraphs":[{"id":"inside","style":"Normal","runs":[{"text":"Box text"}]}]}}}]}
    ]));
    let mut file: Json = serde_json::from_str(&book.to_json()).unwrap();
    file["doc"]["page"]["section"] = json!({"stories":[{"id":"first","part":"header","variant":"first",
        "paragraphs":[{"id":"top","style":"Normal","runs":[{"text":"Head"}]}]}]});
    book = Document::from_json(&file.to_string()).unwrap();
    let view = |book: &Document| serde_json::to_value(book.view()).unwrap();
    for paragraph in ["inside", "top", "host"] {
        let mut noted = book.clone();
        let back = noted
            .apply(vec![op(json!({"type":"insertNote","paragraph":paragraph,"at":2,
                "note":{"id":"n","kind":"foot","paragraphs":[{"id":"n-p","style":"Footnote Text","runs":[{"text":"Note"}]}]}}))])
            .unwrap();
        assert_eq!(noted.view().notes.len(), 1, "{paragraph}");
        noted.apply(back).unwrap();
        assert_eq!(noted.to_json(), book.to_json(), "{paragraph}");
        assert_eq!(view(&noted), view(&book), "{paragraph}");
    }
}

#[test]
fn undoing_an_edit_puts_back_what_it_changed_and_only_that() {
    let mut book = written(&json!([
        { "id": "a", "style": "Normal", "runs": [{ "text": "Hello" }] },
        { "id": "b", "style": "Normal", "runs": [{ "text": "Other" }] }
    ]));
    let typed = book
        .apply(vec![op(json!({ "type": "insertText", "paragraph": "a",
            "at": 5, "text": " world" }))])
        .unwrap();
    assert_eq!(
        serde_json::to_value(&typed).unwrap(),
        json!([{ "type": "deleteText", "paragraph": "a", "from": 5, "to": 11 }])
    );

    // Someone else edits the other paragraph; the undo leaves it.
    apply(
        &mut book,
        json!({ "type": "insertText", "paragraph": "b", "at": 0, "text": "An " }),
    );
    book.apply(typed).unwrap();
    assert_eq!(texts(&book), ["Hello", "An Other"]);
}

#[test]
fn an_edit_that_changes_nothing_has_no_reverse_and_says_nothing() {
    let mut book = hello();
    for value in [
        json!({ "type": "formatText", "paragraph": "p1", "from": 6, "to": 11, "marks": { "bold": true } }),
        json!({ "type": "insertText", "paragraph": "p1", "at": 3, "text": "" }),
        json!({ "type": "setParagraph", "paragraph": "p1", "style": "Normal" }),
        json!({ "type": "removeParagraphs", "paragraphs": [] }),
    ] {
        let shown = value.to_string();
        let summarized = book.apply(vec![op(value)]).unwrap();
        assert!(summarized.is_empty(), "{shown}");
    }
}

#[test]
fn inserting_the_first_header_paragraph_can_be_undone() {
    let mut book = book();
    let before = book.clone();
    let apply = op(json!({"type":"insertParagraphs", "after":{"in":"header"},
        "paragraphs":[{"id":"head","style":"Normal","runs":[]}]}));
    let back = book.apply(vec![apply]).unwrap();
    assert_eq!(book.view().header[0].id, "head");
    book.apply(back).unwrap();
    assert_eq!(book, before);
}

#[test]
fn column_changes_validate_the_result_and_undo_only_the_columns() {
    let mut book = book();
    let set = |columns: Json| json!({"type":"setDocPage","columns":columns});
    for columns in [
        json!({"count":0,"spacing":0}),
        json!({"count":46,"spacing":0}),
        json!({"count":2,"spacing":-1}),
        json!({"count":2,"spacing":468}),
        json!({"count":2,"spacing":36,"widths":[100]}),
        json!({"count":2,"spacing":36,"widths":[0,120]}),
        json!({"count":2,"spacing":36,"widths":[1,2],"gaps":[1,2]}),
    ] {
        assert!(matches!(
            refused(&mut book, set(columns)),
            Error::InvalidDoc(_)
        ));
    }
    let cols = json!({"count":3,"spacing":18,"widths":[100,150,164],"gaps":[18,36],"line":true});
    apply(&mut book, set(cols));
    let before = book.view().page.columns;
    let undo = book.apply(vec![op(set(Json::Null))]).unwrap();
    apply(&mut book, json!({"type":"setDocPage","color":"#123456"}));
    book.apply(undo).unwrap();
    let page = book.view().page;
    assert_eq!(page.columns, before);
    assert_eq!(page.color.as_deref(), Some("#123456"));
}

// DOCS-SUGGEST-007
#[test]
fn suggesting_a_removal_that_names_a_paragraph_twice_removes_it_once() {
    let mark = usual_core::Suggestion {
        id: "rev".into(),
        author: "You".into(),
        time: 1.0,
    };
    let mut book = written(&json!([
        { "id": "a", "style": "Normal", "runs": [{ "text": "One" }] },
        { "id": "b", "style": "Normal", "runs": [{ "text": "Two" }] },
        { "id": "c", "style": "Normal", "runs": [{ "text": "Three" }] }
    ]));
    // The author's own suggested insertion is taken out, not marked deleted.
    let typed = book
        .suggest_edits(
            &[op(
                json!({"type":"insertText","paragraph":"a","at":3,"text":"xy"}),
            )],
            &mark,
        )
        .unwrap();
    book.apply(typed).unwrap();
    let remove = |ids: Json| op(json!({"type":"removeParagraphs","paragraphs":ids}));
    let mut plain = book.clone();
    plain.apply(vec![remove(json!(["a", "a"]))]).unwrap();
    assert_eq!(texts(&plain), ["Two", "Three"]);
    let once = book.suggest_edits(&[remove(json!(["a"]))], &mark).unwrap();
    for ids in [json!(["a", "a"]), json!(["a", "a", "a"])] {
        assert_eq!(book.suggest_edits(&[remove(ids)], &mark).unwrap(), once);
    }
    assert_eq!(
        book.suggest_edits(&[remove(json!(["a", "b", "a"]))], &mark)
            .unwrap(),
        book.suggest_edits(&[remove(json!(["a", "b"]))], &mark)
            .unwrap()
    );
}

// DOCS-SUGGEST-008 and DOCS-SUGGEST-009
#[test]
fn rejecting_formatting_and_table_changes_restores_the_original_document() {
    let mut book = hello();
    let before = book.clone();
    let mark = usual_core::Suggestion {
        id: "rev".into(),
        author: "You".into(),
        time: 1.0,
    };
    for change in [
        json!({"type":"formatText","paragraph":"p1","from":0,"to":11,"marks":{"bold":true,"color":"#FF0000"}}),
        json!({"type":"setParagraph","paragraph":"p1","style":"Heading 1","settings":{"list":{"kind":"bullet","level":0}}}),
        json!({"type":"insertTable","after":"p1","table":{"id":"t","columns":[60],"rows":[{"id":"r","cells":[{"id":"c","paragraphs":[{"id":"inner","style":"Normal"}]}]}]}}),
    ] {
        let edits = book.suggest_edits(&[op(change)], &mark).unwrap();
        book.apply(edits).unwrap();
        let pending = book.clone();
        let reverse = book
            .apply(vec![op(json!({"type":"rejectSuggestions"}))])
            .unwrap();
        assert_eq!(book, before);
        book.apply(reverse).unwrap();
        assert_eq!(book, pending);
        book = before.clone();
    }
}

// DOCS-SUGGEST-008. Reopening a Word copy must not flatten pending formatting.
#[test]
fn reviewed_word_copy_keeps_formatting_decisions() {
    let mut book = hello();
    let before = book.clone();
    for (id, change) in [
        (
            "bold",
            json!({"type":"formatText","paragraph":"p1","from":0,"to":11,"marks":{"bold":true}}),
        ),
        (
            "para",
            json!({"type":"setParagraph","paragraph":"p1","style":"Heading 2","settings":{"align":"right","indentLeft":18,"list":{"kind":"bullet","level":0}}}),
        ),
    ] {
        let mark = usual_core::Suggestion {
            id: id.into(),
            author: "Morgan Lee".into(),
            time: 13.0,
        };
        let edits = book.suggest_edits(&[op(change)], &mark).unwrap();
        book.apply(edits).unwrap();
    }
    let word = usual_core::doc_from_docx(&book.docx("Review").unwrap()).unwrap();
    let mut reopened = Document::from_doc(word.doc, word.comments).unwrap();
    apply(
        &mut reopened,
        json!({"type":"rejectSuggestions","ids":["bold"]}),
    );
    assert_eq!(
        reopened.view().paragraphs().next().unwrap().style,
        "Heading 2"
    );
    apply(&mut reopened, json!({"type":"rejectSuggestions"}));
    assert_eq!(reopened, before);
}

// DOCS-SUGGEST-009. Exercise every grid command through the public suggestion path.
#[test]
fn each_table_command_can_be_accepted_rejected_and_undone() {
    let mut base = hello();
    let cell = |id: &str| json!({"id":id,"paragraphs":[{"id":format!("p-{id}"),"style":"Normal","runs":[{"text":id}]}]});
    let row = |id: &str, a: &str, b: &str| json!({"id":id,"cells":[cell(a),cell(b)]});
    apply(
        &mut base,
        json!({"type":"insertTable","after":"p1","table":{"id":"t","columns":[90,65],"rows":[row("one","a","b"),row("two","c","d")]}}),
    );
    let merge = json!({"type":"mergeTableCells","table":"t","from":"a","to":"b"});
    for action in [
        json!({"type":"insertTableRows","table":"t","at":1,"rows":[row("three","e","f")]}),
        json!({"type":"removeTableRows","table":"t","rows":["one"]}),
        json!({"type":"insertTableColumns","table":"t","at":1,"widths":[80],"cells":[[cell("e")],[cell("f")]]}),
        json!({"type":"removeTableColumns","table":"t","at":0,"count":1}),
        merge.clone(),
        json!({"type":"splitTableCell","cell":"a","ids":[{"cell":"split","paragraph":"split-p"}]}),
        json!({"type":"removeParagraphs","paragraphs":["t"]}),
    ] {
        let mut original = base.clone();
        if action["type"] == "splitTableCell" {
            apply(&mut original, merge.clone());
        }
        let mut expected = original.clone();
        apply(&mut expected, action.clone());
        let mark = usual_core::Suggestion {
            id: "structure".into(),
            author: "You".into(),
            time: 1.0,
        };
        let mut book = original.clone();
        let ops = book.suggest_edits(&[op(action)], &mark).unwrap();
        book.apply(ops).unwrap();
        let saved = book.to_json();
        for (decision, expected) in [
            ("acceptSuggestions", &expected),
            ("rejectSuggestions", &original),
        ] {
            let word = usual_core::doc_from_docx(&book.docx("grid review").unwrap()).unwrap();
            let mut imported = Document::from_doc(word.doc, word.comments).unwrap();
            apply(&mut imported, json!({"type":decision}));
            let plain_word =
                usual_core::doc_from_docx(&expected.docx("grid review").unwrap()).unwrap();
            // Word assigns fresh IDs when reading either grid.
            let grid_text = |doc: &Doc| {
                doc.blocks
                    .iter()
                    .filter_map(|b| match b {
                        usual_core::DocBlock::Table(t) => Some((
                            t.columns.clone(),
                            t.rows
                                .iter()
                                .map(|r| {
                                    r.cells
                                        .iter()
                                        .map(|c| {
                                            (
                                                c.span,
                                                c.paragraphs
                                                    .iter()
                                                    .flat_map(|p| &p.runs)
                                                    .map(|r| r.text.as_str())
                                                    .collect::<String>(),
                                            )
                                        })
                                        .collect::<Vec<_>>()
                                })
                                .collect::<Vec<_>>(),
                        )),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
            };
            assert_eq!(grid_text(&imported.view()), grid_text(&plain_word.doc));
            let mut reopened = Document::from_json(&saved).unwrap();
            let undo = reopened
                .apply(vec![op(json!({"type":decision,"ids":["structure"]}))])
                .unwrap();
            assert_eq!(&reopened, expected);
            reopened.apply(undo).unwrap();
            assert_eq!(reopened, book);
        }
    }
}

#[test]
fn disjoint_row_changes_can_be_decided_out_of_order() {
    let mut book = hello();
    let row = |id: &str| json!({"id":id,"cells":[{"id":format!("c{id}"),"paragraphs":[{"id":format!("p{id}"),"style":"Normal"}]}]});
    apply(
        &mut book,
        json!({"type":"insertTable","after":"p1","table":{"id":"t","columns":[60],"rows":[row("base")]}}),
    );
    for (index, id) in ["first", "second"].into_iter().enumerate() {
        let mark = usual_core::Suggestion {
            id: id.into(),
            author: "You".into(),
            time: 1.0,
        };
        let edits = book
            .suggest_edits(
                &[op(
                    json!({"type":"insertTableRows","table":"t","at":index,"rows":[row(id)]}),
                )],
                &mark,
            )
            .unwrap();
        book.apply(edits).unwrap();
    }
    let word = usual_core::doc_from_docx(&book.docx("Pending rows").unwrap()).unwrap();
    let mut reopened = Document::from_doc(word.doc, word.comments).unwrap();
    apply(
        &mut reopened,
        json!({"type":"acceptSuggestions","ids":["second"]}),
    );
    apply(&mut reopened, json!({"type":"rejectSuggestions"}));
    let imported = reopened.view();
    let usual_core::DocBlock::Table(t) = &imported.blocks[1] else {
        panic!("expected table")
    };
    assert_eq!(t.rows.len(), 2);
    apply(
        &mut book,
        json!({"type":"acceptSuggestions","ids":["second"]}),
    );
    let rows = |book: &Document| {
        serde_json::to_value(book.view()).unwrap()["blocks"][1]["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(rows(&book), ["first", "second", "base"]);
    apply(&mut book, json!({"type":"rejectSuggestions"}));
    assert_eq!(rows(&book), ["second", "base"]);
}

// DOCS-SUGGEST-009. A later column keeps its own width and text after accepting it first.
#[test]
fn disjoint_columns_remain_separate_in_a_word_copy() {
    let mut book = hello();
    let cell = |id: &str| json!({"id":id,"paragraphs":[{"id":format!("p{id}"),"style":"Normal","runs":[{"text":id}]}]});
    apply(
        &mut book,
        json!({"type":"insertTable","after":"p1","table":{"id":"t","columns":[60],"rows":[{"id":"r","cells":[cell("base")]}]}}),
    );
    for (at, id) in ["first", "second"].into_iter().enumerate() {
        let mark = usual_core::Suggestion {
            id: id.into(),
            time: 1.0,
            author: "You".into(),
        };
        let edits = book.suggest_edits(&[op(json!({"type":"insertTableColumns","table":"t","at":at,"widths":[80],"cells":[[cell(id)]]}))], &mark).unwrap();
        book.apply(edits).unwrap();
    }
    let word = usual_core::doc_from_docx(&book.docx("Columns").unwrap()).unwrap();
    let mut reopened = Document::from_doc(word.doc, word.comments).unwrap();
    apply(
        &mut reopened,
        json!({"type":"acceptSuggestions","ids":["second"]}),
    );
    apply(&mut reopened, json!({"type":"rejectSuggestions"}));
    let doc = reopened.view();
    let usual_core::DocBlock::Table(t) = &doc.blocks[1] else {
        panic!("expected table")
    };
    assert_eq!(t.columns, [80., 60.]);
    assert_eq!(t.rows[0].cells[0].paragraphs[0].runs[0].text, "second");
}

// DOCS-MODEL-009
#[test]
fn paragraph_mark_formatting_is_independent_and_reversible() {
    let mut book = hello();
    let before = book.clone();
    let reverse = book
        .apply(vec![op(json!({
            "type": "setParagraph", "paragraph": "p1",
            "settings": { "mark": { "size": 24.5, "bold": true, "color": "#12ab56" } }
        }))])
        .unwrap();
    assert_eq!(
        paragraphs(&book)[0]["mark"],
        json!({
            "size": 24.5, "bold": true, "color": "#12AB56"
        })
    );
    assert_eq!(paragraphs(&book)[0]["runs"], paragraphs(&before)[0]["runs"]);
    let dressed = book.clone();
    let redo = book.apply(reverse).unwrap();
    assert_eq!(book, before);
    book.apply(redo).unwrap();
    assert_eq!(book, dressed);
    assert_eq!(Document::from_json(&book.to_json()).unwrap(), book);

    refused(
        &mut book,
        json!({
            "type": "setParagraph", "paragraph": "p1",
            "settings": { "mark": { "size": 2000 } }
        }),
    );
}

// DOCS-LAYOUT-008: Existing version 1 files gain optional numbering, with exact undo.
#[test]
fn numbering_and_suppression_are_atomic_and_reversible() {
    let mut book = hello();
    let unnumbered = book.clone();
    let back = book.apply(vec![
        op(json!({"type":"setDocPage","lineNumbers":{"restart":"continuous","start":1,"countBy":5}})),
        op(json!({"type":"setParagraph","paragraph":"p1","settings":{"suppressLineNumbers":true}})),
    ]).unwrap();
    let numbered = book.clone();
    let reopened = Document::from_json(&book.to_json()).unwrap();
    assert_eq!(reopened, numbered);
    assert!(matches!(
        refused(
            &mut book,
            json!({"type":"setDocPage","lineNumbers":{
                "restart":"newPage","start":1,"countBy":0
            }})
        ),
        Error::InvalidDoc(_)
    ));
    let redo = book.apply(back).unwrap();
    assert_eq!(book, unnumbered);
    book.apply(redo).unwrap();
    assert_eq!(book, numbered);
}

// DOCS-LAYOUT-008: Splitting keeps a section boundary after the same text.
#[test]
fn section_boundaries_follow_paragraph_splits_and_undo() {
    let mut book = written(&json!([
        {"id":"a","style":"Normal","sectionBreakAfter":true,"runs":[{"text":"First"}]},
        {"id":"b","style":"Normal","runs":[{"text":"Second"}]}
    ]));
    let original = book.clone();
    let back = book
        .apply(vec![op(
            json!({"type":"splitParagraph","paragraph":"a","at":3,"id":"c"}),
        )])
        .unwrap();
    assert_eq!(paragraphs(&book)[0]["sectionBreakAfter"], Json::Null);
    assert_eq!(paragraphs(&book)[1]["sectionBreakAfter"], true);
    book.apply(back).unwrap();
    assert_eq!(book, original);
    let restore = book
        .apply(vec![op(json!({"type":"joinParagraphs","paragraph":"a"}))])
        .unwrap();
    assert_eq!(paragraphs(&book)[0]["sectionBreakAfter"], Json::Null);
    book.apply(restore).unwrap();
    assert_eq!(book, original);
}

// DOCS-REF-003
#[test]
fn bookmark_range_moves_and_round_trips_with_its_identity() {
    let mut doc = hello();
    let range = json!({"from":{"paragraph":"p1","at":2},"to":{"paragraph":"p1","at":8}});
    apply(
        &mut doc,
        json!({"type":"setBookmarks","bookmarks":[{"id":"anchor1","name":"_RefExample","range":range}]}),
    );
    let before = doc.clone();
    let undo = doc
        .apply(vec![op(
            json!({"type":"splitParagraph","paragraph":"p1","at":5,"id":"next"}),
        )])
        .unwrap();
    let view = serde_json::to_value(doc.view()).unwrap();
    assert_eq!(doc.resolve_anchor("anchor1").unwrap().text, "llo\n wo");
    assert_eq!(
        view["bookmarks"][0]["range"]["to"],
        json!({"paragraph":"next","at":3})
    );
    let imported = usual_core::doc_from_docx(&doc.docx("Ranges").unwrap()).unwrap();
    let bookmark = serde_json::to_value(imported.doc).unwrap()["bookmarks"][0].clone();
    assert_eq!(bookmark["id"], "anchor1");
    assert_eq!(bookmark["name"], "_RefExample");
    assert_eq!(bookmark["range"]["from"]["at"], 2);
    assert_eq!(bookmark["range"]["to"]["at"], 3);
    doc.apply(undo).unwrap();
    assert_eq!(doc, before);
}

// DOCS-REF-004
#[test]
fn custom_contents_retains_its_settings_and_ninth_level() {
    let mut doc = written(
        &json!([{"kind":"toc","id":"contents","levels":3},{"id":"h","style":"Normal","runs":[{"text":"Deep heading"}]}]),
    );
    let options =
        json!({"leader":"hyphen","pageNumbers":false,"rightAlign":false,"hyperlinks":false});
    apply(
        &mut doc,
        json!({"type":"setToc","toc":"contents","levels":9,"options":options}),
    );
    apply(
        &mut doc,
        json!({"type":"setParagraph","paragraph":"h","style":"Heading 9"}),
    );
    let contents = &serde_json::to_value(doc.view()).unwrap()["blocks"][0];
    assert_eq!(contents["options"], options);
    assert_eq!(contents["entries"][0]["paragraph"], "h");
    let imported = usual_core::doc_from_docx(&doc.docx("Contents").unwrap()).unwrap();
    assert_eq!(
        serde_json::to_value(imported.doc).unwrap()["blocks"][0]["options"],
        options
    );
}

// DOCS-REF-005
#[test]
fn note_numbering_and_placement_survive_word_export() {
    let mut doc = book();
    let options =
        json!({"format":"lowerLetter","start":3,"restart":"eachSect","placement":"beneathText"});
    apply(
        &mut doc,
        json!({"type":"setNoteOptions","kind":"foot","options":options}),
    );
    apply(
        &mut doc,
        json!({"type":"insertNote","paragraph":"p1","at":0,"note":{"id":"n","kind":"foot","paragraphs":[{"id":"np","style":"Footnote Text"}]}}),
    );
    assert_eq!(doc.view().notes[0].label.as_deref(), Some("c"));
    let imported = usual_core::doc_from_docx(&doc.docx("Notes").unwrap()).unwrap();
    assert_eq!(
        serde_json::to_value(imported.doc).unwrap()["footnoteOptions"],
        options
    );
}

// DOCS-REF-006
#[test]
fn reference_fields_keep_targets_and_cached_results_through_word() {
    let doc = written(&json!([
      {"id":"h","style":"Heading 1","runs":[{"text":"Intro"}]},
      {"id":"c","style":"Caption","runs":[{"text":"Figure "},{"text":"￼","object":{"kind":"sequence","label":"Figure","value":"1"}}]},
      {"id":"r","style":"Normal","runs":[{"text":"￼","object":{"kind":"reference","anchor":"h","display":"text","value":"Intro"}}]}
    ]));
    let read = usual_core::doc_from_docx(&doc.docx("Fields").unwrap()).unwrap();
    let blocks = &serde_json::to_value(read.doc).unwrap()["blocks"];
    assert_eq!(blocks[1]["runs"][1]["object"]["kind"], "sequence");
    assert_eq!(
        blocks[2]["runs"][0]["object"],
        json!({"kind":"reference","anchor":"p1","display":"text","value":"Intro"})
    );
}

// DOCS-REF-003
#[test]
fn deleting_bookmarked_text_and_undoing_preserves_other_bookmarks() {
    let mut doc = hello();
    let mark = |id: &str, name: &str, start: u32, end: u32| json!({"id":id,"name":name,"range":{"from":{"paragraph":"p1","at":start},"to":{"paragraph":"p1","at":end}}});
    let first = mark("one", "First", 1, 6);
    let last = mark("last", "Last", 8, 10);
    apply(
        &mut doc,
        json!({"type":"setBookmarks","bookmarks":[first,last]}),
    );
    let undo = doc
        .apply(vec![op(
            json!({"type":"deleteText","paragraph":"p1","from":0,"to":7}),
        )])
        .unwrap();
    assert!(doc.resolve_anchor("one").unwrap().range.deleted);
    assert_eq!(doc.resolve_anchor("last").unwrap().text, "rl");
    let redo = doc.apply(undo).unwrap();
    assert_eq!(doc.resolve_anchor("one").unwrap().text, "ello ");
    doc.apply(redo).unwrap();
    assert!(doc.resolve_anchor("one").unwrap().range.deleted);
    refused(
        &mut doc,
        json!({"type":"setBookmarks","bookmarks":[mark("p1","Duplicate",0,0)]}),
    );
}

// DOCS-SUGGEST-008/009. Commands added by the sections, lists and tables work in Reviewing.
#[test]
fn reviewing_extended_paragraph_properties_and_sections() {
    let base = hello();
    let page = serde_json::to_value(&base.view().page).unwrap();
    let mark = usual_core::Suggestion {
        id: "review".into(),
        author: "You".into(),
        time: 1.0,
    };
    for ops in [
        vec![op(
            json!({"type":"setParagraph","paragraph":"p1","settings":{
            "shading":"#123456","bidi":true,"keepNext":true,"mark":{"italic":true},
            "borders":{"bottom":{"style":"single","color":"#123456","width":1,"offset":0}},
            "tabStops":[{"position":72,"alignment":"right","leader":"dot"}]}}),
        )],
        vec![
            op(json!({"type":"splitParagraph","paragraph":"p1","at":3,"id":"other"})),
            op(json!({"type":"setDocPage","section":{"start":"evenPage"}})),
            op(json!({"type":"setParagraph","paragraph":"p1","settings":{"sectionEnd":page}})),
        ],
    ] {
        let mut pending = base.clone();
        let edits = pending.suggest_edits(&ops, &mark).unwrap();
        pending.apply(edits).unwrap();
        let mut accepted = pending.clone();
        apply(&mut accepted, json!({"type":"acceptSuggestions"}));
        let mut expected = base.clone();
        expected.apply(ops).unwrap();
        assert_eq!(accepted, expected);
        apply(&mut pending, json!({"type":"rejectSuggestions"}));
        assert_eq!(pending, base);
    }
}

// DOCS-SUGGEST-009. The parent grid and the nested row retain their own decisions in Word.
#[test]
fn nested_table_row_and_parent_column_survive_review() {
    let mut book = hello();
    let cell = |id: &str| json!({"id":id,"paragraphs":[{"id":format!("p{id}"),"style":"Normal","runs":[{"text":id}]}]});
    let mut parent = cell("outer");
    parent["tablesBefore"] =
        json!({"pouter":[{"id":"inner","columns":[60],"rows":[{"id":"r","cells":[cell("one")]}]}]});
    apply(
        &mut book,
        json!({"type":"insertTable","after":"p1","table":{"id":"t","columns":[80],"rows":[{"id":"base","cells":[parent]}]}}),
    );
    for (id, change) in [
        (
            "row",
            json!({"type":"insertTableRows","table":"inner","at":1,"rows":[{"id":"added","cells":[cell("two")]}]}),
        ),
        (
            "column",
            json!({"type":"insertTableColumns","table":"t","at":1,"widths":[80],"cells":[[cell("other")]]}),
        ),
    ] {
        let mark = usual_core::Suggestion {
            id: id.into(),
            author: "You".into(),
            time: 1.0,
        };
        let edits = book.suggest_edits(&[op(change)], &mark).unwrap();
        book.apply(edits).unwrap();
    }
    let word = usual_core::doc_from_docx(&book.docx("Nested review").unwrap()).unwrap();
    for mut copy in [book, Document::from_doc(word.doc, word.comments).unwrap()] {
        apply(
            &mut copy,
            json!({"type":"rejectSuggestions","ids":["column"]}),
        );
        let view = copy.view();
        let usual_core::DocBlock::Table(t) = &view.blocks[1] else {
            panic!("expected a table")
        };
        assert_eq!(t.columns.len(), 1);
        let nested = t.rows[0].cells[0].tables_before.values().next().unwrap();
        assert_eq!(nested[0].rows.len(), 2);
        apply(&mut copy, json!({"type":"rejectSuggestions","ids":["row"]}));
        let view = copy.view();
        let usual_core::DocBlock::Table(t) = &view.blocks[1] else {
            panic!("expected a table")
        };
        let nested = t.rows[0].cells[0].tables_before.values().next().unwrap();
        assert_eq!(nested[0].rows.len(), 1);
        assert_eq!(nested[0].rows[0].cells[0].paragraphs[0].runs[0].text, "one");
    }
}

// DOCS-REF-003, DOCS-REF-006, DOCS-PIC-108, DOCS-SUGGEST-008
#[test]
fn box_ranges_captions_and_review_decisions_survive_edits() {
    let mut doc = written(
        &json!([{"id":"host","style":"Normal","runs":[{"text":"￼","object":{"kind":"shape","preset":"rect","height":72,"width":144,"story":{"id":"box","paragraphs":[{"id":"inside","style":"Normal","runs":[{"text":"Box text"}]}]}}}]}]),
    );
    apply(
        &mut doc,
        json!({"type":"setBookmarks","bookmarks":[{"id":"bookmark","name":"BoxText","range":{"from":{"paragraph":"inside","at":4},"to":{"paragraph":"inside","at":8}}}]}),
    );
    apply(
        &mut doc,
        json!({"type":"insertText","paragraph":"inside","at":0,"text":"New "}),
    );
    assert_eq!(doc.resolve_anchor("bookmark").unwrap().text, "text");
    let caption = op(
        json!({"type":"insertParagraphs","after":"inside","paragraphs":[{"id":"caption","style":"Caption","runs":[{"text":"Figure "},{"text":"￼","object":{"kind":"sequence","label":"Figure","value":"1"}}]}]}),
    );
    let field = op(
        json!({"type":"insertText","paragraph":"host","at":1,"text":"￼","marks":{"object":{"kind":"reference","anchor":"bookmark","display":"text","value":"text"}}}),
    );
    let edits = vec![caption, field];
    let mut review = doc.clone();
    let suggestion = usual_core::Suggestion {
        id: "s".into(),
        author: "You".into(),
        time: 1.0,
    };
    review
        .apply(review.suggest_edits(&edits, &suggestion).unwrap())
        .unwrap();
    let mut rejected = review.clone();
    apply(&mut rejected, json!({"type":"rejectSuggestions"}));
    assert_eq!(rejected, doc);
    doc.apply(edits).unwrap();
    apply(&mut review, json!({"type":"acceptSuggestions"}));
    assert_eq!(review, doc);
    let read = usual_core::doc_from_docx(&doc.docx("Box").unwrap()).unwrap();
    let back = Document::from_doc(read.doc, vec![]).unwrap();
    assert_eq!(back.resolve_anchor("bookmark").unwrap().text, "text");
    let box_view = serde_json::to_value(back.view()).unwrap();
    let ps = &box_view["blocks"][0]["runs"][0]["object"]["story"]["paragraphs"];
    assert_eq!(ps[1]["style"], "Caption");
    assert_eq!(ps[1]["runs"][1]["object"]["kind"], "sequence");
}

// DOCS-MODEL-004/006. Reopening before each edit forces paragraph lookup and the general
// anchored transaction. Compare that path with consecutive typing, including all reverse ops.
#[test]
fn consecutive_typing_matches_reopened_edits_and_anchor_bias() {
    let mut doc = hello();
    let span = json!({"from":{"paragraph":"p1","at":2},"to":{"paragraph":"p1","at":5}});
    let point =
        json!({"from":{"paragraph":"p1","at":2},"to":{"paragraph":"p1","at":2},"deleted":true});
    apply(
        &mut doc,
        json!({"type":"setBookmarks","bookmarks":[{"id":"b","name":"passage","range":span}]}),
    );
    for (id, range) in [("one", span), ("two", point)] {
        apply(
            &mut doc,
            json!({"type":"addComment","id":id,"from":range["from"],"to":range["to"],"deleted":range["deleted"].as_bool().unwrap_or(false),"author":"A","text":"Message","at":0}),
        );
    }
    let insert = |at, text| json!({"type":"insertText","paragraph":"p1","at":at,"text":text});
    for edit in [
        insert(8, "x"),
        insert(2, "😀"),
        insert(3, "bad"),
        insert(7, "y"),
        insert(4, "\n"),
        json!({"type":"insertText","paragraph":"p1","at":4,"text":"z","marks":{"bold":true}}),
        json!({"type":"insertParagraphs","after":null,"paragraphs":[{"kind":"paragraph","id":"first","style":"Normal","runs":[]}]}),
        insert(0, "w"),
        json!({"type":"insertText","paragraph":"first","at":0,"text":"m"}),
        json!({"type":"removeParagraphs","paragraphs":["first"]}),
        insert(1, "q"),
        insert(2, "r"),
    ] {
        let before = doc.to_json();
        let mut reopened = Document::from_json(&before).unwrap();
        let op = op(edit);
        let result = doc.apply(vec![op.clone()]);
        let expected = reopened.apply(vec![op]);
        assert_eq!(result, expected);
        assert_eq!(doc.to_json(), reopened.to_json());
        if let Ok(reverse) = result {
            let mut copy = doc.clone();
            let redo = copy.apply(reverse).unwrap();
            assert_eq!(copy.to_json(), before);
            copy.apply(redo).unwrap();
            assert_eq!(copy, doc);
        } else {
            assert_eq!(doc.to_json(), before);
        }
    }
}

// DOCS-MODEL-008. Range validation on reopen uses reading order even when IDs sort differently.
#[test]
fn reopening_checks_range_order_across_body_and_cell_ids() {
    let doc = written(&json!([
        {"id":"z","style":"Normal","runs":[{"text":"before"}]},
        {"kind":"table","id":"table","columns":[36],"rows":[{"id":"r","cells":[
            {"id":"c","paragraphs":[{"id":"a","style":"Normal","runs":[{"text":"after"}]}]}
        ]}]}
    ]));
    let mut file: Json = serde_json::from_str(&doc.to_json()).unwrap();
    let first = json!({"paragraph":"z","at":3});
    let last = json!({"paragraph":"a","at":2});
    let range = json!({"from":first,"to":last});
    file["doc"]["bookmarks"] = json!([{"id":"mark","name":"Span","range":range}]);
    file["comments"] = json!([{"id":"thread","from":first,"to":last,"resolved":false,
        "messages":[{"id":"thread","author":"Author","at":1,"text":"Check"}]}]);
    assert!(Document::from_json(&file.to_string()).is_ok());
    file["comments"][0]["from"] = last.clone();
    file["comments"][0]["to"] = first.clone();
    assert!(matches!(
        Document::from_json(&file.to_string()),
        Err(Error::InvalidComment(_))
    ));
    file["comments"] = json!([]);
    file["doc"]["bookmarks"][0]["range"] = json!({"from":last,"to":first});
    assert!(matches!(
        Document::from_json(&file.to_string()),
        Err(Error::InvalidComment(_))
    ));
}

// CHANGE-OP-001
#[test]
fn bookmarks_change_one_at_a_time() {
    let mut doc = hello();
    let mark = |id: &str, name: &str, from: u32, to: u32| json!({"id":id,"name":name,"range":{"from":{"paragraph":"p1","at":from},"to":{"paragraph":"p1","at":to}}});
    let start = doc.clone();
    let undo_a = doc
        .apply(vec![op(
            json!({"type":"addBookmark","bookmark":mark("a","First",0,5)}),
        )])
        .unwrap();
    assert_eq!(undo_a, vec![op(json!({"type":"removeBookmark","id":"a"}))]);
    // A second bookmark, added as another person's would be, keeps the first.
    apply(
        &mut doc,
        json!({"type":"addBookmark","bookmark":mark("b","Second",6,11)}),
    );
    let names = |doc: &Document| -> Vec<String> {
        serde_json::to_value(doc.view()).unwrap()["bookmarks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b["name"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(names(&doc), ["First", "Second"]);
    let before = doc.clone();
    let undo = doc
        .apply(vec![op(
            json!({"type":"renameBookmark","id":"a","name":"Opening"}),
        )])
        .unwrap();
    assert_eq!(names(&doc), ["Opening", "Second"]);
    doc.apply(undo).unwrap();
    assert_eq!(doc, before);
    let undo = doc
        .apply(vec![op(json!({"type":"removeBookmark","id":"a"}))])
        .unwrap();
    assert_eq!(names(&doc), ["Second"]);
    doc.apply(undo).unwrap();
    assert_eq!(doc, before);
    // Names stay unique ignoring case.
    assert!(
        doc.apply(vec![op(
            json!({"type":"renameBookmark","id":"b","name":"first"})
        )])
        .is_err()
    );
    assert!(
        doc.apply(vec![op(
            json!({"type":"addBookmark","bookmark":mark("c","SECOND",0,1)})
        )])
        .is_err()
    );
    assert_eq!(doc, before);
    doc.apply(vec![op(json!({"type":"removeBookmark","id":"b"}))])
        .unwrap();
    doc.apply(undo_a).unwrap();
    assert_eq!(doc, start);
}

// CHANGE-OP-002
#[test]
fn a_comment_edit_reverses_only_its_thread() {
    let mut doc = hello();
    let add = |id: &str, from: u32| {
        op(
            json!({"type":"addComment","id":id,"from":{"paragraph":"p1","at":from},"to":{"paragraph":"p1","at":from + 2},"author":"A","text":"Note","at":0}),
        )
    };
    doc.apply(vec![add("t1", 0)]).unwrap();
    doc.apply(vec![add("t2", 6)]).unwrap();
    let before = doc.clone();
    let undo = doc
        .apply(vec![op(
            json!({"type":"replyComment","thread":"t1","id":"r1","author":"B","text":"Yes","at":1}),
        )])
        .unwrap();
    assert_eq!(undo.len(), 1);
    assert!(
        matches!(&undo[0], Op::RestoreThread { thread, at: 0, value: Some(_) } if thread == "t1")
    );
    doc.apply(undo).unwrap();
    assert_eq!(doc, before);
    let undo = doc.apply(vec![add("t3", 3)]).unwrap();
    assert!(matches!(&undo[..], [Op::RestoreThread { value: None, .. }]));
    doc.apply(undo).unwrap();
    assert_eq!(doc, before);
    let undo = doc
        .apply(vec![op(json!({"type":"deleteComment","id":"t2"}))])
        .unwrap();
    doc.apply(undo).unwrap();
    assert_eq!(doc, before);
}
