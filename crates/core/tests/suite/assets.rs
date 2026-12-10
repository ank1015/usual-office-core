//! A picture's bytes are an asset (CHANGE-ASSET-001, CHANGE-ASSET-002): content names them by
//! their SHA-256 and the document keeps them beside it.

use serde_json::{Value as Json, json};
use usual_core::{Document, ImageFormat, Op, doc_from_docx};

/// A 1×1 GIF, and its SHA-256 as `shasum -a 256` gives it.
const GIF: &str = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const GIF_ID: &str = "ef1955ae757c8b966c83248350331bd3a30f658ced11f387f8ebf05ab3368629";

fn gif() -> Vec<u8> {
    usual_core::asset::from_base64(GIF).unwrap()
}

fn op(value: Json) -> Op {
    serde_json::from_value(value).unwrap()
}

fn insert_picture(asset: &str) -> Op {
    op(json!({
        "type": "insertText", "paragraph": "p1", "at": 0, "text": "\u{fffc}",
        "marks": { "object": { "kind": "picture", "format": "gif", "asset": asset,
                               "width": 10, "height": 10 } }
    }))
}

fn one_paragraph() -> Document {
    let mut doc = Document::default();
    doc.apply(vec![op(json!({
        "type": "setDoc",
        "paragraphs": [{ "id": "p1", "style": "Normal", "runs": [] }]
    }))])
    .unwrap();
    doc
}

fn picture(json: &str) -> Json {
    let file: Json = serde_json::from_str(json).unwrap();
    file["doc"]["blocks"][0]["runs"][0]["object"].clone()
}

#[test]
fn change_asset_001_files_carry_picture_bytes_in_top_level_assets_map() {
    let file = json!({
        "version": 1,
        "doc": { "page": usual_core::LETTER, "blocks": [{ "kind": "paragraph", "id": "p1",
            "style": "Normal", "runs": [{ "text": "\u{fffc}", "object": {
                "kind": "picture", "format": "gif", "asset": GIF_ID, "width": 10, "height": 10,
                "original": { "format": "gif", "asset": GIF_ID, "width": 20, "height": 20 }
            } }] }] },
        "assets": { (GIF_ID): GIF }
    });
    let doc = Document::from_json(&file.to_string()).unwrap();
    let id = GIF_ID.to_owned();
    assert_eq!(doc.assets().len(), 1, "the same bytes are kept once");
    assert_eq!(doc.assets().get(&id), Some(gif().as_slice()));
    let saved = doc.to_json();
    assert!(!saved.contains(GIF), "the file does not inline the bytes");
    let shown = picture(&saved);
    assert_eq!(shown["asset"], json!(id));
    assert_eq!(shown["original"]["asset"], json!(id));
    assert!(shown.get("bytes").is_none());
    assert_eq!(doc.asset_ids().into_iter().collect::<Vec<_>>(), [id]);
}

#[test]
fn change_asset_001_json_names_assets_and_may_carry_their_bytes() {
    let mut doc = one_paragraph();
    let id = doc.add_asset(&gif(), Some(ImageFormat::Gif)).unwrap();
    doc.apply(vec![insert_picture(&id)]).unwrap();

    // Without the bytes: the content names them, and they come back once added.
    let bare = Document::from_json(&doc.to_json()).unwrap();
    assert!(bare.assets().is_empty());
    assert_eq!(bare, doc);
    assert!(bare.docx("Missing").is_err(), "export needs the bytes");
    // A picture it opened naming, removed, is put back by undo though its bytes never came.
    let mut undone = bare.clone();
    let reverse = undone
        .apply(vec![op(json!({
            "type": "deleteText", "paragraph": "p1", "from": 0, "to": 1
        }))])
        .unwrap();
    undone.apply(reverse).unwrap();
    assert_eq!(undone, bare);
    let mut added = bare.clone();
    added.add_asset(&gif(), Some(ImageFormat::Gif)).unwrap();
    assert!(added.docx("Added").is_ok());

    // With them: a copy with nowhere else to find them.
    let carried = doc.to_json_with_assets();
    let file: Json = serde_json::from_str(&carried).unwrap();
    assert_eq!(file["assets"][&id], json!(GIF));
    let copy = Document::from_json(&carried).unwrap();
    assert_eq!(copy.assets().get(&id), Some(gif().as_slice()));
    assert_eq!(copy.to_json(), doc.to_json());

    // Bytes that are not the asset they are written under are refused.
    let wrong = carried.replace(&id, &"0".repeat(64));
    assert!(Document::from_json(&wrong).is_err());
}

#[test]
fn change_asset_001_a_picture_is_inserted_only_after_its_bytes_are_added() {
    let mut doc = one_paragraph();
    let id = GIF_ID.to_owned();
    let refused = doc.apply(vec![insert_picture(&id)]).unwrap_err();
    assert!(refused.to_string().contains("picture"), "{refused}");
    assert_eq!(doc, one_paragraph());

    // Bytes are checked against the format they are added for.
    assert!(doc.add_asset(&gif(), Some(ImageFormat::Png)).is_err());
    assert!(doc.add_asset(&gif(), Some(ImageFormat::Gif)).is_ok());
    // Added as some other kind of part, they still must match the picture's format.
    let mut png = one_paragraph();
    png.add_asset(&gif(), None).unwrap();
    let mut wrong_format = insert_picture(&id);
    if let Op::InsertText {
        marks: Some(marks), ..
    } = &mut wrong_format
        && let Some(usual_core::DocObject::Picture { format, .. }) = marks.object_mut()
    {
        *format = ImageFormat::Png;
    }
    assert!(png.apply(vec![wrong_format]).is_err());

    doc.apply(vec![insert_picture(&id)]).unwrap();
    // An operation never carries the bytes themselves.
    let inline = serde_json::from_value::<Op>(json!({
        "type": "insertText", "paragraph": "p1", "at": 0, "text": "\u{fffc}",
        "marks": { "object": { "kind": "picture", "format": "gif", "bytes": GIF,
                               "width": 10, "height": 10 } }
    }));
    assert!(inline.is_err());
}

#[test]
fn change_asset_002_word_import_adds_the_bytes_and_export_reads_them() {
    let mut doc = one_paragraph();
    let id = doc.add_asset(&gif(), Some(ImageFormat::Gif)).unwrap();
    doc.apply(vec![insert_picture(&id)]).unwrap();
    let read = doc_from_docx(&doc.docx("Pictured").unwrap()).unwrap();
    assert_eq!(read.assets.get(&id), Some(gif().as_slice()));
    let again = Document::from_doc(read.doc, read.comments)
        .unwrap()
        .with_assets(&read.assets);
    assert_eq!(again.asset_ids().into_iter().collect::<Vec<_>>(), [id]);
    assert_eq!(
        again.docx("Pictured").unwrap(),
        doc.docx("Pictured").unwrap()
    );
}
