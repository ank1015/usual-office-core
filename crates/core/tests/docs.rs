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
            "Heading 7",
            "Heading 8",
            "Heading 9",
            "Title",
            "Subtitle",
            "Quote",
            "Header",
            "Footer",
            "Caption",
            "Footnote Text",
            "Endnote Text",
            "Hyperlink"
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
            "spaceBefore": 12.0, "spaceAfter": 0.0, "lineSpacing": 1.08, "next": "Normal" })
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
        say(&mut book, json!({ "type": "setParagraph", "paragraph": "p1", "style": "Heading 10" })),
        (
            "unknown_style",
            "a document has no style \"Heading 10\": its styles are Normal, No Spacing, Heading 1 to Heading 9, Title, Subtitle, Quote, Header, Footer, Caption, Footnote Text, Endnote Text and Hyperlink".into()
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
