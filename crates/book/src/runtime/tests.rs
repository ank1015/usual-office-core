use super::*;
use crate::{Book, EngineKind, EngineRegistry, Tab};
use usual_canvas::Canvas;
use usual_docs::Document;
use usual_sheets::Sheets;
use usual_slides::Deck;

/// The four built-in engines, with their JSON.
fn registry() -> EngineRegistry {
    EngineRegistry::new()
        .with(EngineKind::with_json::<Document>())
        .with(EngineKind::with_json::<Sheets>())
        .with(EngineKind::with_json::<Canvas>())
        .with(EngineKind::with_json::<Deck>())
}

/// Typed access to the built-in engines, over the runtime's generic `engine` and `mount`.
trait Typed {
    fn doc(&self, tab: &str) -> Option<&Document>;
    fn sheets(&self) -> Option<&Sheets>;
    fn sheets_mut(&mut self) -> Option<&mut Sheets>;
    fn canvas(&self, tab: &str) -> Option<&Canvas>;
    fn slides(&self, tab: &str) -> Option<&Deck>;
    fn mount_doc(&mut self, tab: &str, doc: Document);
    fn mount_sheets(&mut self, sheets: Sheets);
    fn mount_canvas(&mut self, tab: &str, canvas: Canvas);
    fn mount_slides(&mut self, tab: &str, deck: Deck);
}

impl Typed for WorkbookRuntime {
    fn doc(&self, tab: &str) -> Option<&Document> {
        self.engine(Some(tab))
    }
    fn sheets(&self) -> Option<&Sheets> {
        self.engine(None)
    }
    fn sheets_mut(&mut self) -> Option<&mut Sheets> {
        self.engine_mut(None)
    }
    fn canvas(&self, tab: &str) -> Option<&Canvas> {
        self.engine(Some(tab))
    }
    fn slides(&self, tab: &str) -> Option<&Deck> {
        self.engine(Some(tab))
    }
    fn mount_doc(&mut self, tab: &str, doc: Document) {
        self.mount(Some(tab), doc).unwrap();
    }
    fn mount_sheets(&mut self, sheets: Sheets) {
        self.mount(None, sheets).unwrap();
    }
    fn mount_canvas(&mut self, tab: &str, canvas: Canvas) {
        self.mount(Some(tab), canvas).unwrap();
    }
    fn mount_slides(&mut self, tab: &str, deck: Deck) {
        self.mount(Some(tab), deck).unwrap();
    }
}

const TIME_JSON: &str = r#"{"unixMs": 1765190400000, "utcOffsetMinutes": 60}"#;
const AUTHOR_JSON: &str = r#"{"id": "u1", "kind": "person", "name": "Ana"}"#;

fn sample_book() -> Book {
    Book::from_json(
        r#"{
          "id": "w1",
          "name": "Budget",
          "timezone": "Europe/Berlin",
          "tabs": [
            { "id": "d1", "kind": "document", "name": "Notes" },
            { "id": "s1", "kind": "sheet", "name": "Sheet1", "part": "sheet-1" },
            { "id": "c1", "kind": "canvas", "name": "Board" },
            { "id": "sl1", "kind": "slides", "name": "Deck" }
          ]
        }"#,
    )
    .expect("valid book")
}

fn minimal_deck() -> usual_slides::Deck {
    usual_slides::Deck::from_json(
        r#"{
          "format": "usual-office/slides",
          "version": 1,
          "revision": 1,
          "size": { "width": 12192000, "height": 6858000 },
          "notesSize": { "width": 6858000, "height": 9144000 },
          "themes": [
            { "id": "th1", "path": "ppt/theme/theme1.xml", "xml": "<a:theme/>" }
          ],
          "masters": [
            {
              "id": "m1",
              "path": "ppt/slideMasters/slideMaster1.xml",
              "entry": "<p:id id=\"2147483648\" r:id=\"rId1\"/>",
              "theme": "th1",
              "revision": 1,
              "xml": "<p:sldMaster/>",
              "layouts": [
                {
                  "id": "l1",
                  "path": "ppt/slideLayouts/slideLayout1.xml",
                  "entry": "<p:id id=\"2147483649\" r:id=\"rId1\"/>",
                  "revision": 1,
                  "xml": "<p:sldLayout/>"
                }
              ]
            }
          ],
          "slides": [
            {
              "id": "slide1",
              "path": "ppt/slides/slide1.xml",
              "entry": "<p:id id=\"256\" r:id=\"rId2\"/>",
              "layout": "l1",
              "revision": 1,
              "xml": "<p:sld/>"
            }
          ],
          "presentation": { "path": "ppt/presentation.xml", "xml": "<p:presentation/>" }
        }"#,
        None,
    )
    .expect("valid minimal deck")
}

fn full_runtime() -> WorkbookRuntime {
    let mut rt = WorkbookRuntime::new(sample_book(), registry());
    rt.mount_doc("d1", usual_docs::Document::default());
    rt.mount_sheets(usual_sheets::Sheets::new());
    rt.mount_canvas("c1", usual_canvas::Canvas::new());
    rt.mount_slides("sl1", minimal_deck());
    rt
}

fn snapshot(rt: &WorkbookRuntime) -> (String, String, String, String, String) {
    (
        rt.book().to_json(),
        rt.doc("d1").unwrap().to_json(),
        usual_sheets::file::to_json(rt.sheets().unwrap()),
        rt.canvas("c1").unwrap().to_json(false).unwrap(),
        rt.slides("sl1").unwrap().to_json(false),
    )
}

fn change_json(id: &str, parts: &str) -> String {
    format!(r#"{{"id":"{id}","author":{AUTHOR_JSON},"time":{TIME_JSON},"parts":[{parts}]}}"#)
}

#[test]
fn applies_reverses_and_redoes_across_all_four_tab_engines() {
    let mut rt = full_runtime();
    let before = snapshot(&rt);

    let c1 = change_json(
        "c1",
        r#"
        {"kind":"book","ops":[{"type":"renameTab","id":"s1","name":"Plan"}]},
        {"kind":"sheets","ops":[{"type":"renameSheet","sheet":"sheet-1","name":"Plan"},{"type":"setCell","sheet":"sheet-1","row":0,"col":0,"input":"42"}]},
        {"kind":"document","tab":"d1","ops":[{"type":"insertText","paragraph":"p1","at":0,"text":"Hello"}]},
        {"kind":"canvas","tab":"c1","ops":[{"type":"addPage","id":"p2","name":"Page 2"}]},
        {"kind":"slides","tab":"sl1","ops":[{"type":"updateSlide","slide":"slide1","set":{"hidden":true}}]}
        "#,
    );

    let applied = rt
        .apply_change_json(&c1, &ApplyChangeOptions::default())
        .expect("all 5 parts apply");
    assert_eq!(applied.reverse_id, "c1:undo");
    assert_eq!(applied.touched, vec!["book", "sheets", "d1", "c1", "sl1"]);
    assert_eq!(rt.book().tab("s1").unwrap().name, "Plan");
    assert_eq!(rt.sheets().unwrap().last_change(), Some("c1"));
    assert_eq!(rt.slides("sl1").unwrap().slides[0].xml.show, Some(false));
    assert_eq!(rt.canvas("c1").unwrap().state().pages.len(), 2);

    // Apply the reverse change directly back into the runtime.
    let redo = rt
        .apply_change_json(&applied.reverse_json, &ApplyChangeOptions::default())
        .expect("reverse applies");
    assert_eq!(rt.sheets().unwrap().last_change(), Some("c1:undo"));
    rt.sheets_mut().unwrap().set_last_change(None);
    assert_eq!(rt.book().to_json(), before.0);
    assert_eq!(rt.doc("d1").unwrap().to_json(), before.1);
    assert_eq!(usual_sheets::file::to_json(rt.sheets().unwrap()), before.2);
    assert_eq!(rt.canvas("c1").unwrap().state().pages.len(), 1);
    assert_ne!(rt.slides("sl1").unwrap().slides[0].xml.show, Some(false));

    // Redo restores all edits cleanly.
    rt.apply_change_json(&redo.reverse_json, &ApplyChangeOptions::default())
        .expect("redo applies");
    assert_eq!(rt.book().tab("s1").unwrap().name, "Plan");
    assert_eq!(rt.slides("sl1").unwrap().slides[0].xml.show, Some(false));
    assert_eq!(rt.canvas("c1").unwrap().state().pages.len(), 2);
}

#[test]
fn atomic_mid_change_rollback_restores_all_engines_and_sheets_last_change() {
    let mut rt = full_runtime();

    // First apply a valid change so sheets.last_change() is "c0".
    let c0 = change_json(
        "c0",
        r#"{"kind":"sheets","ops":[{"type":"setCell","sheet":"sheet-1","row":0,"col":0,"input":"10"}]}"#,
    );
    rt.apply_change_json(&c0, &ApplyChangeOptions::default())
        .expect("c0 applies");
    assert_eq!(rt.sheets().unwrap().last_change(), Some("c0"));
    let before = snapshot(&rt);

    // Part 4 fails (unknown paragraph); parts 1-3 (book, sheets, document) must all roll back.
    let failing = change_json(
        "c-bad",
        r#"
        {"kind":"book","ops":[{"type":"renameTab","id":"d1","name":"Draft"}]},
        {"kind":"sheets","ops":[{"type":"setCell","sheet":"sheet-1","row":0,"col":0,"input":"999"}]},
        {"kind":"document","tab":"d1","ops":[{"type":"insertText","paragraph":"p1","at":0,"text":"Temp"}]},
        {"kind":"document","tab":"d1","ops":[{"type":"insertText","paragraph":"missing","at":0,"text":"!"}]}
        "#,
    );
    let err = rt
        .apply_change_json(&failing, &ApplyChangeOptions::default())
        .unwrap_err();
    assert!(
        err.message.starts_with("Part 4 of the change:"),
        "unexpected error: {}",
        err.message
    );
    assert_eq!(rt.sheets().unwrap().last_change(), Some("c0"));
    assert_eq!(snapshot(&rt), before);
}

#[test]
fn check_grids_enforced_and_rolls_back_on_mismatch() {
    let mut rt = full_runtime();
    let before = snapshot(&rt);

    // Renaming sheet tab in book alone without renaming grid sheet must fail and roll back.
    let book_only = change_json(
        "c-mismatch-1",
        r#"{"kind":"book","ops":[{"type":"renameTab","id":"s1","name":"Plan"}]}"#,
    );
    let err = rt
        .apply_change_json(&book_only, &ApplyChangeOptions::default())
        .unwrap_err();
    assert!(
        err.message.contains("differ"),
        "unexpected: {}",
        err.message
    );
    assert_eq!(snapshot(&rt), before);

    // Adding grid sheet without adding matching sheet tab must fail and roll back sheets + last_change.
    let sheets_only = change_json(
        "c-mismatch-2",
        r#"{"kind":"sheets","ops":[{"type":"addSheet","id":"sheet-2","name":"Sheet2"}]}"#,
    );
    let err = rt
        .apply_change_json(&sheets_only, &ApplyChangeOptions::default())
        .unwrap_err();
    assert!(
        err.message.contains("sheet tabs"),
        "unexpected: {}",
        err.message
    );
    assert_eq!(rt.sheets().unwrap().last_change(), None);
    assert_eq!(snapshot(&rt), before);

    // Doing both together passes check_grids.
    let both = change_json(
        "c-both",
        r#"
        {"kind":"sheets","ops":[{"type":"addSheet","id":"sheet-2","name":"Sheet2"}]},
        {"kind":"book","ops":[{"type":"addTab","tab":{"id":"s2","kind":"sheet","name":"Sheet2","part":"sheet-2"},"at":2}]}
        "#,
    );
    rt.apply_change_json(&both, &ApplyChangeOptions::default())
        .expect("matching book + sheets passes check_grids");
    assert_eq!(rt.book().tabs.len(), 5);
    assert_eq!(rt.sheets().unwrap().sheets().len(), 2);
}

#[test]
fn lazy_mount_unmount_evict_and_partial_replay() {
    let mut rt = WorkbookRuntime::new(sample_book(), registry());
    assert!(rt.is_mounted("book"));
    assert!(!rt.is_mounted("sheets"));
    assert!(!rt.is_mounted("d1"));

    // Without `only`, naming an unmounted document returns `not_found`.
    let doc_change = change_json(
        "c-unmounted",
        r#"
        {"kind":"book","ops":[{"type":"renameTab","id":"s1","name":"Plan"}]},
        {"kind":"document","tab":"d1","ops":[{"type":"insertText","paragraph":"p1","at":0,"text":"Hi"}]}
        "#,
    );
    let err = rt
        .apply_change_json(&doc_change, &ApplyChangeOptions::default())
        .unwrap_err();
    assert_eq!(err.code, "not_found");
    assert_eq!(rt.book().tab("s1").unwrap().name, "Sheet1");

    // Partial replay (`PartFilter::Mounted`) applies only mounted parts (`book`) and skips `check_grids`.
    let applied = rt
        .apply_change_json(
            &doc_change,
            &ApplyChangeOptions {
                only: Some(PartFilter::Mounted),
                accepted: true,
                access: &[],
                no_reverse: false,
            },
        )
        .expect("partial replay succeeds");
    assert_eq!(applied.touched, vec!["book"]);
    assert_eq!(rt.book().tab("s1").unwrap().name, "Plan");

    // Mount and evict unlisted tabs.
    rt.mount_doc("d1", usual_docs::Document::default());
    rt.mount_doc("stale-tab", usual_docs::Document::default());
    assert!(rt.is_mounted("d1"));
    assert!(rt.is_mounted("stale-tab"));
    assert_eq!(rt.evict_unlisted_tabs(), 1);
    assert!(!rt.is_mounted("stale-tab"));
    assert!(rt.unmount_tab("d1"));
    assert!(!rt.is_mounted("d1"));
}

#[test]
fn accepted_mode_bypasses_sheet_protection_and_revisions() {
    let mut rt = full_runtime();

    // Protect sheet-1.
    let protect = change_json(
        "c-prot",
        r#"{"kind":"sheets","ops":[{"type":"setSheetProtection","sheet":"sheet-1","protection":{"enabled":true,"allowed":[]}}]}"#,
    );
    rt.apply_change_json(&protect, &ApplyChangeOptions::default())
        .expect("protection applied");

    let edit_protected = change_json(
        "c-edit-prot",
        r#"{"kind":"sheets","ops":[{"type":"setCell","sheet":"sheet-1","row":0,"col":0,"input":"7"}]}"#,
    );
    // Refused when accepted=false and default access.
    let err = rt
        .apply_change_json(&edit_protected, &ApplyChangeOptions::default())
        .unwrap_err();
    assert_eq!(err.code, "sheet_protected");

    // Allowed when the access given for sheets grants accepted access or accepted=true.
    let accepted_access = usual_sheets::Access::accepted();
    rt.apply_change_json(
        &edit_protected,
        &ApplyChangeOptions {
            only: None,
            accepted: false,
            access: &[("sheets", &accepted_access)],
            no_reverse: false,
        },
    )
    .expect("the sheets access permits the edit");

    let edit_accepted = change_json(
        "c-edit-acc",
        r#"{"kind":"sheets","ops":[{"type":"setCell","sheet":"sheet-1","row":0,"col":1,"input":"8"}]}"#,
    );
    rt.apply_change_json(
        &edit_accepted,
        &ApplyChangeOptions {
            only: None,
            accepted: true,
            access: &[],
            no_reverse: false,
        },
    )
    .expect("accepted=true permits edit");

    // Slides ifRevision check: stale revision fails when accepted=false, passes when accepted=true.
    let stale_slides = change_json(
        "c-stale-slides",
        r#"{"kind":"slides","tab":"sl1","ifRevision":{"slide1":999},"ops":[{"type":"updateSlide","slide":"slide1","set":{"hidden":true}}]}"#,
    );
    let err = rt
        .apply_change_json(&stale_slides, &ApplyChangeOptions::default())
        .unwrap_err();
    assert_eq!(err.code, "conflict");
    rt.apply_change_json(
        &stale_slides,
        &ApplyChangeOptions {
            only: None,
            accepted: true,
            access: &[],
            no_reverse: false,
        },
    )
    .expect("accepted=true ignores stale slides ifRevision");
    assert_eq!(rt.slides("sl1").unwrap().slides[0].xml.show, Some(false));
}

#[test]
fn workbook_scoped_assets_and_eviction() {
    // Minimal valid 1x1 PNG bytes.
    const PNG_1X1: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
        0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, b'I', b'D', b'A', b'T', 0x78, 0x9C, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, b'I',
        b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82,
    ];
    let mut rt = WorkbookRuntime::new(
        Book::new(
            "w1".into(),
            "Assets".into(),
            "UTC".into(),
            vec![Tab {
                id: "d1".into(),
                kind: "document".into(),
                name: "Notes".into(),
                group: None,
                color: None,
                hidden: false,
                part: None,
            }],
        ),
        registry(),
    );
    rt.mount_doc("d1", usual_docs::Document::default());
    let used_id = rt
        .add_validated_asset(PNG_1X1, Some("png"))
        .expect("valid png");
    let unused_id = rt.add_asset(b"orphan-bytes");
    assert_eq!(rt.asset_bytes(&used_id), Some(PNG_1X1));
    assert_eq!(rt.asset_bytes(&unused_id), Some(b"orphan-bytes".as_slice()));

    // Insert the PNG into the document via a Change (WorkbookRuntime lends assets to Document!).
    let insert_pic = change_json(
        "c-img",
        &format!(
            r#"{{"kind":"document","tab":"d1","ops":[{{"type":"insertText","paragraph":"p1","at":0,"text":"\uFFFC","marks":{{"object":{{"kind":"picture","format":"png","asset":"{used_id}","width":10,"height":10}}}}}}]}}"#
        ),
    );
    rt.apply_change_json(&insert_pic, &ApplyChangeOptions::default())
        .expect("picture inserted using workbook asset store");

    let refs = rt.referenced_asset_ids();
    assert!(refs.contains(&used_id));
    assert!(!refs.contains(&unused_id));

    assert_eq!(rt.evict_unused_assets(), 1);
    assert!(rt.asset_bytes(&used_id).is_some());
    assert!(rt.asset_bytes(&unused_id).is_none());
}

#[test]
fn check_json_validates_envelope_without_deserializing_engine_ops() {
    let valid = change_json("c1", r#"{"kind":"sheets","ops":[{"type":"anyFutureOp"}]}"#);
    assert!(crate::check_change_json(&valid).is_ok());

    let bad_ops_not_array = change_json("c2", r#"{"kind":"sheets","ops":{}}"#);
    assert_eq!(
        crate::check_change_json(&bad_ops_not_array)
            .unwrap_err()
            .code,
        "invalid_value"
    );

    // Any kind is a change's; a runtime refuses one it holds no engine for.
    let unknown_kind = change_json("c3", r#"{"kind":"unknown","ops":[]}"#);
    assert!(crate::check_change_json(&unknown_kind).is_ok());
    let mut rt = full_runtime();
    let err = rt
        .apply_change_json(&unknown_kind, &ApplyChangeOptions::default())
        .unwrap_err();
    assert_eq!(err.code, "invalid_value");
    assert!(err.message.contains("no engine here"), "{}", err.message);
}

#[test]
fn chunked_binary_checkpoint_roundtrip_across_all_four_engines() {
    use std::collections::BTreeMap;

    let mut rt = full_runtime();

    // Mutate all 4 engines + book in one atomic change.
    let change = change_json(
        "c-all-ck",
        r#"
        {"kind":"book","ops":[{"type":"renameBook","name":"Checkpointed Book"}]},
        {"kind":"document","tab":"d1","ops":[{"type":"insertText","paragraph":"p1","at":0,"text":"Doc checkpoint!"}]},
        {"kind":"sheets","ops":[{"type":"setCell","sheet":"sheet-1","row":0,"col":0,"input":"42"},{"type":"setCell","sheet":"sheet-1","row":0,"col":1,"input":"=A1*2"}]},
        {"kind":"canvas","tab":"c1","ops":[{"type":"addFrame","id":"f1","page":"p1","name":"Card","x":10,"y":20,"width":300,"height":200,"html":"<div>Hi</div>"}]},
        {"kind":"slides","tab":"sl1","ops":[{"type":"updateSlide","slide":"slide1","set":{"hidden":true}}]}
        "#,
    );
    rt.apply_change_json(&change, &ApplyChangeOptions::default())
        .expect("multi-engine change applied");

    // Save initial dirty checkpoints into a simulated KV chunk store per target.
    let mut manifests: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut chunks: BTreeMap<String, BTreeMap<String, Vec<u8>>> = BTreeMap::new();
    for (target, delta) in rt.checkpoint_all_dirty() {
        manifests.insert(target.clone(), delta.manifest);
        let entry = chunks.entry(target).or_default();
        for k in delta.deleted {
            entry.remove(&k);
        }
        for (k, v) in delta.dirty {
            entry.insert(k, v);
        }
    }

    // Apply a second edit touching only sheets & doc, then checkpoint incrementally.
    let change2 = change_json(
        "c-inc",
        r#"
        {"kind":"sheets","ops":[{"type":"setCell","sheet":"sheet-1","row":0,"col":0,"input":"100"}]},
        {"kind":"document","tab":"d1","ops":[{"type":"insertText","paragraph":"p1","at":0,"text":"Updated: "}]}
        "#,
    );
    rt.apply_change_json(&change2, &ApplyChangeOptions::default())
        .expect("incremental change applied");

    for target in ["sheets", "d1"] {
        let delta = rt.checkpoint_tab_dirty(target).expect("dirty checkpoint");
        assert_eq!(delta.dirty.len(), 1, "{target} must dirty exactly 1 chunk");
        manifests.insert(target.to_owned(), delta.manifest);
        let entry = chunks.entry(target.to_owned()).or_default();
        for k in delta.deleted {
            entry.remove(&k);
        }
        for (k, v) in delta.dirty {
            entry.insert(k, v);
        }
    }

    // Cold-restore a brand new WorkbookRuntime from the binary chunk store.
    let mut restored = WorkbookRuntime::from_book_checkpoint(&manifests["book"], registry())
        .expect("book restored");
    restored
        .mount_checkpoint("sheets", None, &manifests["sheets"], &|k| {
            chunks["sheets"].get(k).map(Vec::as_slice)
        })
        .expect("sheets restored");
    restored
        .mount_checkpoint("document", Some("d1"), &manifests["d1"], &|k| {
            chunks["d1"].get(k).map(Vec::as_slice)
        })
        .expect("doc restored");
    restored
        .mount_checkpoint("canvas", Some("c1"), &manifests["c1"], &|k| {
            chunks["c1"].get(k).map(Vec::as_slice)
        })
        .expect("canvas restored");
    restored
        .mount_checkpoint("slides", Some("sl1"), &manifests["sl1"], &|k| {
            chunks["sl1"].get(k).map(Vec::as_slice)
        })
        .expect("slides restored");

    assert_eq!(snapshot(&rt), snapshot(&restored));
    assert_eq!(restored.canvas("c1").unwrap().parse_count(), 0);
}

#[test]
fn apply_changes_batch_no_reverse_and_dirty_only_checkpoint() {
    let mut rt = full_runtime();
    // Initial flush clears dirty on book + all 4 mounted engines.
    let initial = rt.checkpoint_all_dirty();
    assert_eq!(initial.len(), 5);
    assert!(
        rt.checkpoint_all_dirty().is_empty(),
        "clean runtime must emit zero dirty deltas"
    );

    // Single change with no_reverse: skips reverse_json serialization.
    let c0 = change_json(
        "c-norev",
        r#"{"kind":"document","tab":"d1","ops":[{"type":"insertText","paragraph":"p1","at":0,"text":"Hi"}]}"#,
    );
    let applied = rt
        .apply_change_json(
            &c0,
            &ApplyChangeOptions {
                no_reverse: true,
                ..ApplyChangeOptions::default()
            },
        )
        .expect("no_reverse apply");
    assert_eq!(applied.reverse_id, "c-norev:undo");
    assert!(applied.reverse_json.is_empty());
    assert!(applied.reverse_parts.is_empty());
    assert_eq!(applied.touched, vec!["d1"]);

    // Only d1 should be emitted by checkpoint_all_dirty.
    let after_doc = rt.checkpoint_all_dirty();
    let targets: Vec<&str> = after_doc.iter().map(|(t, _)| t.as_str()).collect();
    assert_eq!(targets, vec!["d1"]);

    // Batch replay 3 accepted changes touching sheets + d1 in 1 call.
    let batch_json = format!(
        "[{},{},{}]",
        change_json(
            "b1",
            r#"{"kind":"sheets","ops":[{"type":"setCell","sheet":"sheet-1","row":0,"col":0,"input":"10"}]}"#,
        ),
        change_json(
            "b2",
            r#"{"kind":"sheets","ops":[{"type":"setCell","sheet":"sheet-1","row":0,"col":1,"input":"=A1*5"}]}"#,
        ),
        change_json(
            "b3",
            r#"{"kind":"document","tab":"d1","ops":[{"type":"insertText","paragraph":"p1","at":2,"text":"!"}]}"#,
        ),
    );
    let batch = rt
        .apply_changes_batch_json(
            &batch_json,
            &ApplyChangeOptions {
                accepted: true,
                ..ApplyChangeOptions::default()
            },
        )
        .expect("batch replay");
    assert_eq!(batch.applied, 3);
    assert_eq!(batch.touched, vec!["sheets", "d1"]);
    assert_eq!(
        rt.sheets()
            .unwrap()
            .cell("sheet-1", 0, 1)
            .unwrap()
            .unwrap()
            .display,
        "50"
    );

    let after_batch = rt.checkpoint_all_dirty();
    let batch_targets: Vec<&str> = after_batch.iter().map(|(t, _)| t.as_str()).collect();
    assert_eq!(batch_targets, vec!["d1", "sheets"]);
    assert!(rt.checkpoint_all_dirty().is_empty());
}

/// An engine this crate has never heard of: a counter per tab, `[{ "add": n }]`.
#[derive(Debug, Default)]
struct Counter {
    n: i64,
    dirty: bool,
}

impl usual_base::Engine for Counter {
    fn apply_raw_json(
        &mut self,
        ops_json: &str,
        _ctx: &ApplyCtx<'_>,
    ) -> usual_base::Result<String> {
        #[derive(serde::Deserialize)]
        struct Add {
            add: i64,
        }
        let ops: Vec<Add> =
            serde_json::from_str(ops_json).map_err(|e| Error::invalid(e.to_string()))?;
        let total: i64 = ops.iter().map(|o| o.add).sum();
        if self.n + total < 0 {
            return Err(Error::invalid("A counter is never below 0."));
        }
        self.n += total;
        self.dirty = true;
        Ok(format!(r#"[{{"add":{}}}]"#, -total))
    }
    fn asset_ids(&self) -> BTreeSet<String> {
        BTreeSet::new()
    }
}

impl usual_base::ChunkedCheckpoint for Counter {
    fn checkpoint_full(&self) -> CheckpointDelta {
        CheckpointDelta {
            manifest: self.n.to_le_bytes().to_vec(),
            dirty: Vec::new(),
            deleted: Vec::new(),
        }
    }
    fn is_dirty(&self) -> bool {
        self.dirty
    }
    fn checkpoint_dirty(&mut self) -> CheckpointDelta {
        self.dirty = false;
        self.checkpoint_full()
    }
    fn from_checkpoint<'a>(
        manifest: &[u8],
        _chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> usual_base::Result<Self> {
        let n = manifest
            .try_into()
            .map(i64::from_le_bytes)
            .map_err(|_| Error::new("invalid_file", "not a counter"))?;
        Ok(Self { n, dirty: false })
    }
}

impl TabEngine for Counter {
    const KIND: &'static str = "counter";
    const SPAN: TabSpan = TabSpan::One;
    const TAB_KINDS: &'static [&'static str] = &["counter"];
    fn create() -> usual_base::Result<Self> {
        Ok(Self::default())
    }
    fn open_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        _assets: Option<&Assets>,
    ) -> usual_base::Result<Self> {
        usual_base::ChunkedCheckpoint::from_checkpoint(manifest, chunks)
    }
    fn share_assets(&mut self, _store: &mut Assets) {}
    fn link_value(&self, _part: Option<&str>, at: &LinkAddress) -> Result<LinkValue, LinkError> {
        match at {
            LinkAddress::Anchor { anchor } if anchor == "n" => Ok(LinkValue::Value {
                #[allow(clippy::cast_precision_loss)]
                value: usual_base::LinkScalar::Number(self.n as f64),
                format: None,
                text: None,
            }),
            _ => Err(LinkError::MissingAddress),
        }
    }
}

fn counter_runtime() -> WorkbookRuntime {
    let book = Book::from_json(
        r#"{ "id": "w1", "name": "Counts", "timezone": "UTC", "tabs": [
          { "id": "k1", "kind": "counter", "name": "Visitors" },
          { "id": "d1", "kind": "document", "name": "Notes" },
          { "id": "s1", "kind": "sheet", "name": "Sheet1", "part": "sheet-1" }
        ] }"#,
    )
    .unwrap();
    let mut rt = WorkbookRuntime::new(book, registry().with(EngineKind::of::<Counter>()));
    rt.mount_new("counter", Some("k1")).unwrap();
    rt.mount_new("document", Some("d1")).unwrap();
    rt.mount_new("sheets", None).unwrap();
    rt
}

#[test]
fn a_registered_engine_of_any_kind_takes_part_in_changes() {
    let mut rt = counter_runtime();
    let change = change_json(
        "c1",
        r#"{"kind":"counter","tab":"k1","ops":[{"add":5}]},
           {"kind":"book","ops":[{"type":"renameTab","id":"k1","name":"Guests"}]}"#,
    );
    let applied = rt
        .apply_change_json(&change, &ApplyChangeOptions::default())
        .unwrap();
    assert_eq!(rt.engine::<Counter>(Some("k1")).unwrap().n, 5);
    assert_eq!(applied.touched, ["k1", "book"]);
    assert!(
        applied
            .reverse_json
            .contains(r#"{"kind":"counter","tab":"k1","ops":[{"add":-5}]}"#)
    );

    // A later part refused undoes the counter too.
    let refused = change_json(
        "c2",
        r#"{"kind":"counter","tab":"k1","ops":[{"add":2}]},
           {"kind":"counter","tab":"k1","ops":[{"add":-100}]}"#,
    );
    assert!(
        rt.apply_change_json(&refused, &ApplyChangeOptions::default())
            .is_err()
    );
    assert_eq!(rt.engine::<Counter>(Some("k1")).unwrap().n, 5);

    // It saves and opens like the others; with no JSON form, it says so.
    let packed = usual_base::pack_checkpoint(&rt.checkpoint_tab_full("k1").unwrap());
    rt.unmount_tab("k1");
    rt.mount_packed("counter", Some("k1"), &packed).unwrap();
    assert_eq!(rt.engine::<Counter>(Some("k1")).unwrap().n, 5);
    assert!(rt.tab_json("k1").is_err());
    assert!(rt.tab_json("d1").is_ok());
}

#[test]
fn a_part_must_fit_its_engine() {
    let mut rt = counter_runtime();
    let bad = |rt: &mut WorkbookRuntime, part: &str| {
        rt.apply_change_json(&change_json("c", part), &ApplyChangeOptions::default())
            .unwrap_err()
    };
    assert!(
        bad(&mut rt, r#"{"kind":"counter","ops":[]}"#)
            .message
            .contains("names no tab")
    );
    assert!(
        bad(&mut rt, r#"{"kind":"sheets","tab":"s1","ops":[]}"#)
            .message
            .contains("names a tab")
    );
    assert_eq!(
        bad(&mut rt, r#"{"kind":"counter","tab":"k9","ops":[]}"#).code,
        "not_found"
    );
    // Mounting checks the tab's kind against the engine's.
    assert!(rt.mount_new("counter", Some("d1")).is_err());
    assert!(rt.mount_new("document", None).is_err());
    assert!(rt.mount_new("sheets", Some("s1")).is_err());
    assert!(rt.mount_new("kanban", Some("k1")).is_err());
}

#[test]
fn a_link_is_routed_to_the_tab_s_engine() {
    let mut rt = counter_runtime();
    rt.apply_change_json(
        &change_json(
            "c1",
            r#"{"kind":"counter","tab":"k1","ops":[{"add":3}]},
               {"kind":"sheets","ops":[{"type":"setCell","sheet":"sheet-1","row":0,"col":0,"input":"42"}]}"#,
        ),
        &ApplyChangeOptions::default(),
    )
    .unwrap();
    let anchor = |a: &str| LinkAddress::Anchor { anchor: a.into() };
    let number = |v: Result<LinkValue, LinkError>| match v {
        Ok(LinkValue::Value {
            value: usual_base::LinkScalar::Number(n),
            ..
        }) => n,
        other => panic!("{other:?}"),
    };
    assert!((number(rt.link_value("k1", &anchor("n"))) - 3.0).abs() < f64::EPSILON);
    // A sheet tab's link reaches the sheets with the tab's sheet.
    let a1 = LinkAddress::Range { range: "A1".into() };
    assert!((number(rt.link_value("s1", &a1)) - 42.0).abs() < f64::EPSILON);
    assert_eq!(
        rt.link_value("k1", &anchor("x")),
        Err(LinkError::MissingAddress)
    );
    assert_eq!(
        rt.link_value("nope", &anchor("n")),
        Err(LinkError::MissingAddress)
    );
    rt.unmount_tab("k1");
    assert_eq!(
        rt.link_value("k1", &anchor("n")),
        Err(LinkError::MissingFile)
    );
}
