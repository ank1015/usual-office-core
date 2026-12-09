//! Core Word `.docx` import/export roundtrip tests across all shipped fixtures.

use usual_core::{Document, Op, doc_from_docx};

const DOCX_FIXTURES: &[(&str, &[u8])] = &[
    ("1-resume.docx", include_bytes!("../fixtures/1-resume.docx")),
    (
        "4-invoice.docx",
        include_bytes!("../fixtures/4-invoice.docx"),
    ),
    (
        "5-newsletter.docx",
        include_bytes!("../fixtures/5-newsletter.docx"),
    ),
    (
        "ComplexNumberedLists.docx",
        include_bytes!("../fixtures/ComplexNumberedLists.docx"),
    ),
    (
        "embedded-worksheet.docx",
        include_bytes!("../fixtures/embedded-worksheet.docx"),
    ),
    (
        "picture-anchors.docx",
        include_bytes!("../fixtures/picture-anchors.docx"),
    ),
    (
        "picture-formats.docx",
        include_bytes!("../fixtures/picture-formats.docx"),
    ),
    (
        "picture-text-box.docx",
        include_bytes!("../fixtures/picture-text-box.docx"),
    ),
    (
        "unresolved-link.docx",
        include_bytes!("../fixtures/unresolved-link.docx"),
    ),
    ("word.docx", include_bytes!("../fixtures/word.docx")),
];

#[test]
fn every_docx_fixture_imports_and_roundtrips() {
    for (name, bytes) in DOCX_FIXTURES {
        let read = doc_from_docx(bytes).unwrap_or_else(|e| panic!("{name} read: {e}"));
        let doc = Document::from_doc(read.doc, read.comments)
            .unwrap_or_else(|e| panic!("{name} from_doc: {e}"))
            .with_assets(&read.assets);
        let json = doc.to_json_with_assets();
        let reopened = Document::from_json(&json).unwrap_or_else(|e| panic!("{name} json: {e}"));
        assert_eq!(
            reopened.to_json_with_assets(),
            json,
            "{name} canonical JSON"
        );

        let exported = doc
            .docx(name)
            .unwrap_or_else(|e| panic!("{name} write: {e}"));
        let reimported =
            doc_from_docx(&exported).unwrap_or_else(|e| panic!("{name} reimport: {e}"));
        assert!(
            !reimported.doc.blocks.is_empty(),
            "{name} non-empty after roundtrip"
        );
    }
}

#[test]
fn invalid_docx_is_refused_and_authored_doc_roundtrips() {
    assert!(doc_from_docx(b"not a docx").is_err());

    let mut doc = Document::default();
    let p1 = "p1";
    let ops: Vec<Op> = serde_json::from_value(serde_json::json!([
        {"type": "insertText", "paragraph": p1, "at": 0, "text": "Hello world"},
        {"type": "formatText", "paragraph": p1, "from": 0, "to": 5, "marks": {"bold": true}},
        {"type": "splitParagraph", "paragraph": p1, "at": 5, "id": "p2"}
    ]))
    .unwrap();
    let reverse = doc.apply(ops).unwrap();
    let docx = doc.docx("Test").unwrap();
    let imported = doc_from_docx(&docx).unwrap();
    assert_eq!(imported.doc.blocks.len(), 2);

    let before = Document::default().to_json();
    doc.apply(reverse).unwrap();
    assert_eq!(doc.to_json(), before);
}
