use serde_json::{Value, json};
use usual_core::{Document, Op};

fn op(v: Value) -> Op {
    serde_json::from_value(v).unwrap()
}

#[test]
fn cached_links_round_trip_and_reverse() {
    // LINK-REF-001, LINK-VALUE-001, LINK-VALUE-002, LINK-VALUE-003, LINK-DOC-001, LINK-DOC-003, LINK-DOC-004, LINK-DOC-005.
    let mut d = Document::default();
    let reference = json!({"file":"source","at":{"anchor":"abc"},"shown":"[Source]#Sales"});
    let cached = json!({"type":"text","paragraphs":[{"text":"Seven"}]});
    let state = json!({"kind":"link","link":reference,"cached":cached,"checked":1.0});
    let insert = op(
        json!({"type":"insertText","paragraph":"p1","at":0,"text":"\u{fffc}","marks":{"object":state,"bold":true}}),
    );
    let before = d.clone();
    let undo = d.apply(vec![insert]).unwrap();
    let linked = d.clone();
    assert_eq!(Document::from_json(&d.to_json()).unwrap(), linked);
    assert_eq!(
        serde_json::to_value(d.link_value("p1").unwrap()).unwrap()["paragraphs"][0]["text"],
        "Seven"
    );
    for edit in [
        json!({"type":"setLink","object":{"paragraph":"p1","at":0},"link":{"file":"other","at":{"anchor":"b"},"shown":"[Other]#B"}}),
        json!({"type":"refreshLink","object":{"paragraph":"p1","at":0},"cached":cached,"checked":2,"error":"missingFile"}),
        json!({"type":"breakLink","object":{"paragraph":"p1","at":0}}),
    ] {
        let reverse = d.apply(vec![op(edit)]).unwrap();
        assert_ne!(d, linked);
        d.apply(reverse).unwrap();
        assert_eq!(d, linked);
    }
    // LINK-ERROR-001, LINK-ERROR-002. A failed refresh keeps the last good snapshot.
    let restore = d
        .apply(vec![op(
            json!({"type":"refreshLink","object":{"paragraph":"p1","at":0},
       "cached":{"type":"table","columns":[{"name":"X"}],"rows":[]},"checked":2}),
        )])
        .unwrap();
    let after: Value = serde_json::from_str(&d.to_json()).unwrap();
    let object = &after["doc"]["blocks"][0]["runs"][0]["object"];
    assert_eq!(object["error"], "wrongKind");
    assert_eq!(object["cached"], cached);
    d.apply(restore).unwrap();
    assert_eq!(d, linked);
    let read = usual_core::doc_from_docx(&d.docx("Test").unwrap()).unwrap();
    assert_eq!(
        serde_json::to_value(read.doc.blocks[0].paragraph().unwrap()).unwrap()["runs"][0]["object"],
        state
    );
    d.apply(undo).unwrap();
    assert_eq!(d, before);
}

#[test]
fn table_value_and_linked_block() {
    // LINK-ANCHOR-001, LINK-VALUE-002, LINK-DOC-002, LINK-DOC-003, LINK-DOC-004, LINK-DOC-005.
    let mut d = Document::default();
    let table = json!({"id":"sales","columns":[72,72],"rows":[
    {"id":"r1","header":true,"cells":[{"id":"c1","span":2,"paragraphs":[{"id":"p2","style":"Normal","runs":[{"text":"Sales"}]}]}]},
    {"id":"r2","cells":[{"id":"c2","paragraphs":[{"id":"p3","style":"Normal","runs":[{"text":"Seven"}]}]},{"id":"c3","paragraphs":[{"id":"p4","style":"Normal"}]}]}]});
    d.apply(vec![op(
        json!({"type":"insertTable","after":"p1","table":table}),
    )])
    .unwrap();
    let v = serde_json::to_value(d.link_value("sales").unwrap()).unwrap();
    assert_eq!(
        v,
        json!({"type":"table","columns":[{"name":"Sales"},{"name":""}],"rows":[[{"text":"Seven"},{"text":""}]]})
    );
    assert!(d.link_value("gone").is_err());
    let b = json!({"kind":"linked","id":"linked","link":{"file":"f","at":{"anchor":"sales"},"shown":"[F]#Sales"},"checked":4.0,"cached":v});
    let mut consumer = Document::default();
    let before = consumer.clone();
    let undo = consumer
        .apply(vec![op(
            json!({"type":"insertParagraphs","paragraphs":[b]}),
        )])
        .unwrap();
    let saved = consumer.clone();
    assert_eq!(Document::from_json(&saved.to_json()).unwrap(), saved);
    let word = usual_core::doc_from_docx(&saved.docx("Table").unwrap()).unwrap();
    let block = serde_json::to_value(&word.doc.blocks[0]).unwrap();
    assert_eq!(block["kind"], "linked");
    assert_eq!(block["cached"], v);
    assert_eq!(block["link"], b["link"]);
    let back = consumer
        .apply(vec![op(json!({"type":"breakLink","block":"linked"}))])
        .unwrap();
    let body = consumer.view();
    assert!(matches!(body.blocks[0], usual_core::DocBlock::Table(_)));
    consumer.apply(back).unwrap();
    assert_eq!(consumer, saved);
    consumer.apply(undo).unwrap();
    assert_eq!(consumer, before);
}

#[test]
fn bookmarked_value_uses_reviewed_text_and_survives_word() {
    // LINK-ANCHOR-003, LINK-VALUE-002, LINK-VALUE-003.
    let rev = json!({"id":"rev1","author":"Sam","time":1});
    let mut native: Value = serde_json::from_str(&Document::default().to_json()).unwrap();
    native["doc"]["blocks"] = json!([
        {"kind":"paragraph","id":"p1","style":"Normal","runs":[
            {"text":"🙂Start"},{"text":"removed","deleted":rev},
            {"text":" kept","inserted":{"id":"rev2","author":"Sam","time":2}},
            {"text":"\u{fffc}","object":{"kind":"sequence","label":"Figure","value":"1"}}]},
        {"kind":"paragraph","id":"p2","style":"Heading 1","runs":[{"text":"End here"}]}]);
    native["doc"]["bookmarks"] = json!([{"id":"stable-id","name":"_Ref123",
        "range":{"from":{"paragraph":"p1","at":2},"to":{"paragraph":"p2","at":3}}}]);
    let doc = Document::from_json(&native.to_string()).unwrap();
    let value = doc.link_value("stable-id").unwrap();
    assert_eq!(
        serde_json::to_value(&value).unwrap(),
        json!({"type":"text","paragraphs":[
        {"text":"Start kept","style":"Normal"},{"text":"End","style":"Heading 1"}]})
    );
    let imported = usual_core::doc_from_docx(&doc.docx("Source").unwrap()).unwrap();
    assert_eq!(imported.doc.bookmarks[0].id, "stable-id");
    assert_eq!(imported.doc.bookmarks[0].name, "_Ref123");
}
