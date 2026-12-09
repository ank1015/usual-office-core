//! The acceptance criteria of CANVAS-MODEL, the canvas-wide parts of CANVAS-AGENT,
//! CANVAS-COMMENT and CANVAS-LINK's engine side, through the engine's Rust interface.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde_json::{Value, json};

use crate::assets::tests::png;
use crate::change::Cause;
use crate::model::Rewrite;
use crate::reads::{ReadingOrderOptions, SummaryQuery};
use crate::{Applied, Author, AuthorKind, Canvas, Context, Error, Op};

/// Whether a list of operations given back to a caller is guarded: no unguarded `restoreHtml`
/// anywhere in it, and each `setDocument` right after the state guard of its frame.
fn guarded(ops: &[Op]) -> std::result::Result<(), String> {
    fn walk(value: &Value) -> bool {
        match value {
            Value::Object(map) => {
                map.get("type").and_then(Value::as_str) != Some("restoreHtml")
                    && map.values().all(walk)
            }
            Value::Array(items) => items.iter().all(walk),
            _ => true,
        }
    }
    for (n, op) in ops.iter().enumerate() {
        let value = serde_json::to_value(op).map_err(|e| e.to_string())?;
        if !walk(&value) {
            return Err(format!("an unguarded restoreHtml: {value}"));
        }
        if let Op::Html(crate::html::ElementOp::SetDocument { frame, .. }) = op {
            let guard = n.checked_sub(1).map(|p| &ops[p]);
            let is_guard = matches!(
                guard,
                Some(Op::Html(crate::html::ElementOp::RestoreRegion { frame: f, edit, region: Some(r), .. }))
                    if f == frame && edit.length == 0 && edit.text.is_empty() && r.at == 0
            );
            if !is_guard {
                return Err(format!("setDocument without a state guard: {value}"));
            }
        }
    }
    Ok(())
}

/// Every batch applied in these tests gives back only guarded reverses (CANVAS-AGENT-004).
pub(crate) fn assert_guarded(applied: &Applied) {
    for ops in std::iter::once(&applied.reverse).chain(applied.stream_reverse.as_ref()) {
        if let Err(e) = guarded(ops) {
            panic!("{e}");
        }
    }
}

fn person(id: &str, name: &str) -> Author {
    Author {
        id: id.into(),
        kind: AuthorKind::Person,
        name: name.into(),
    }
}

fn agent(id: &str, name: &str) -> Author {
    Author {
        id: id.into(),
        kind: AuthorKind::Agent,
        name: name.into(),
    }
}

fn ana() -> Author {
    person("u1", "Ana")
}

fn at(time: u64) -> Context {
    Context::new(ana(), time)
}

fn ops(value: Value) -> Vec<Op> {
    match value {
        Value::Array(items) => items.into_iter().map(|v| Op::route(v).unwrap()).collect(),
        v => vec![Op::route(v).unwrap()],
    }
}

fn apply(c: &mut Canvas, value: Value) -> Applied {
    c.apply(ops(value), &at(1000)).unwrap()
}

fn apply_as(c: &mut Canvas, value: Value, cx: &Context) -> Result<Applied, Error> {
    c.apply(ops(value), cx)
}

fn refused(c: &mut Canvas, value: Value) -> String {
    let before = c.to_json(true).unwrap();
    let code = c
        .apply(ops(value), &at(1000))
        .unwrap_err()
        .code()
        .to_owned();
    assert_eq!(
        c.to_json(true).unwrap(),
        before,
        "a refused batch changes nothing"
    );
    code
}

fn frame(c: &Canvas, id: &str) -> crate::reads::FrameEntry {
    c.state().frame_read(id).unwrap()
}

fn source(c: &Canvas, id: &str) -> String {
    c.frame_source(id).unwrap().to_owned()
}

fn kinds(applied: &Applied) -> Vec<String> {
    applied
        .changes
        .iter()
        .map(|c| {
            serde_json::to_value(c.kind)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect()
}

/// The design a canvas holds, without what only moves on (revisions, versions, last editor).
fn design(c: &Canvas) -> Value {
    let mut file: Value = serde_json::from_str(&c.to_json(true).unwrap()).unwrap();
    file.as_object_mut().unwrap().remove("revision");
    // Anchor ids are never reused, so undoing an anchor's creation keeps its id taken.
    file.as_object_mut().unwrap().remove("removedAnchors");
    for frame in file["frames"].as_array_mut().unwrap() {
        let frame = frame.as_object_mut().unwrap();
        for field in [
            "revision",
            "updatedAt",
            "updatedBy",
            "versions",
            "nextVersion",
            // Element ids are never reused, so a reverse leaves the counter where it is.
            "nextElementId",
        ] {
            frame.remove(field);
        }
    }
    // An edit undone is the message edited back: it keeps the time of that edit.
    for thread in file["comments"].as_array_mut().into_iter().flatten() {
        for message in thread["messages"].as_array_mut().into_iter().flatten() {
            message.as_object_mut().unwrap().remove("editedAt");
        }
    }
    file
}

/// `design` of a file's JSON.
fn design_of(json: &str) -> Value {
    design(&Canvas::from_json(json, None).unwrap())
}

/// Applies a batch. On a copy it also applies the batch's reverse, which gives the design as
/// before, and the reverse of that, which gives the design as after.
fn verify_reverse(c: &mut Canvas, value: Value) -> Applied {
    let mut copy = c.clone();
    let before = design(&copy);
    let applied = apply(&mut copy, value.clone());
    let after = design(&copy);
    let undone = copy.apply(applied.reverse.clone(), &at(2000)).unwrap();
    assert_eq!(design(&copy), before, "the reverse restores the design");
    copy.apply(undone.reverse, &at(3000)).unwrap();
    assert_eq!(design(&copy), after, "the reverse of the reverse redoes it");
    let applied = apply(c, value);
    assert_eq!(design(c), after);
    applied
}

fn with_frames(ids: &[&str]) -> Canvas {
    let mut c = Canvas::new();
    for id in ids {
        apply(
            &mut c,
            json!({ "type": "addFrame", "id": id, "page": "p1" }),
        );
    }
    c
}

fn stack(c: &Canvas, page: &str) -> Vec<String> {
    c.state().page(page).unwrap().stack.clone()
}

// CANVAS-MODEL-001

#[test]
fn canvas_model_001_a_new_canvas() {
    let c = Canvas::new();
    let pages = c.state().pages_read();
    assert_eq!(pages.len(), 1);
    assert_eq!(
        (pages[0].id.as_str(), pages[0].name.as_str()),
        ("p1", "Page 1")
    );
    assert!(c.state().frames_read(None).unwrap().is_empty());
    assert_eq!(c.revision(), 0);
}

#[test]
fn canvas_model_001_limits() {
    let mut c = Canvas::new();
    let pages: Vec<Value> = (2..=100)
        .map(|n| json!({ "type": "addPage", "id": format!("p{n}") }))
        .collect();
    apply(&mut c, Value::Array(pages));
    assert_eq!(
        refused(&mut c, json!({ "type": "addPage", "id": "p101" })),
        "too_large"
    );

    let mut c = Canvas::new();
    let frames: Vec<Value> = (0..5000)
        .map(|n| json!({ "type": "addFrame", "id": format!("f{n}"), "page": "p1", "x": 0, "y": 0 }))
        .collect();
    apply(&mut c, Value::Array(frames));
    let code = refused(
        &mut c,
        json!({ "type": "addFrame", "id": "f5000", "page": "p1" }),
    );
    assert_eq!(code, "too_large");

    let mut c = Canvas::new();
    let guides: Vec<Value> = (0..500)
        .map(|n| json!({ "type": "addGuide", "id": format!("g{n}"), "page": "p1", "axis": "vertical", "at": n }))
        .collect();
    apply(&mut c, Value::Array(guides));
    let code = refused(
        &mut c,
        json!({ "type": "addGuide", "id": "g500", "page": "p1", "axis": "vertical", "at": 1 }),
    );
    assert_eq!(code, "too_large");

    let mut c = Canvas::new();
    let mut batch = Vec::new();
    for n in 0..2000 {
        let mut op = Op::route(json!({
            "type": "addAsset", "id": format!("a{n}"), "name": "a.png", "mime": "image/png", "bytes": []
        }))
        .unwrap();
        if let Op::Canvas(crate::CanvasOp::AddAsset { bytes, .. }) = &mut op {
            *bytes = png(1, 1).into();
        }
        batch.push(op);
    }
    c.apply(batch, &at(1)).unwrap();
    let mut op = ops(
        json!({ "type": "addAsset", "id": "a2000", "name": "a.png", "mime": "image/png", "bytes": [] }),
    );
    if let Op::Canvas(crate::CanvasOp::AddAsset { bytes, .. }) = &mut op[0] {
        *bytes = png(1, 1).into();
    }
    assert_eq!(c.apply(op, &at(2)).unwrap_err().code(), "too_large");
}

#[test]
fn canvas_model_001_ids_are_unique_across_kinds() {
    let mut c = Canvas::new();
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "addFrame", "id": "p1", "page": "p1" })
        ),
        "duplicate_id"
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "addFrame", "id": "bad id", "page": "p1" })
        ),
        "invalid_value"
    );
}

fn add_asset(
    c: &mut Canvas,
    id: &str,
    mime: &str,
    bytes: Vec<u8>,
    font: Option<Value>,
) -> Result<Applied, Error> {
    let mut value = json!({ "type": "addAsset", "id": id, "name": format!("{id}.bin"), "mime": mime, "bytes": [] });
    if let Some(font) = font {
        value["font"] = font;
    }
    let mut op = ops(value);
    if let Op::Canvas(crate::CanvasOp::AddAsset { bytes: b, .. }) = &mut op[0] {
        *b = bytes.into();
    }
    c.apply(op, &at(1000))
}

fn sample() -> Canvas {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "addPage", "id": "p2", "name": "Second" },
            { "type": "addFrame", "id": "f1", "page": "p1", "rotation": 30, "html": "<p>One</p>" },
            { "type": "addFrame", "id": "f2", "page": "p1", "hidden": true },
            { "type": "addFrame", "id": "f3", "page": "p2", "locked": true, "html": "<DIV  class=x>two</DIV >" },
            { "type": "addGuide", "id": "g1", "page": "p1", "axis": "vertical", "at": 10 },
            { "type": "addGuide", "id": "g2", "page": "p2", "axis": "horizontal", "at": -5.5 },
        ]),
    );
    add_asset(&mut c, "img", "image/png", png(300, 200), None).unwrap();
    add_asset(
        &mut c,
        "font",
        "font/woff2",
        b"wOF2rest".to_vec(),
        Some(json!({ "family": "Inter", "weight": "400", "style": "normal" })),
    )
    .unwrap();
    c
}

// CANVAS-MODEL-002

#[test]
fn canvas_model_002_round_trip() {
    let c = sample();
    let json = c.to_json(true).unwrap();
    let back = Canvas::from_json(&json, None).unwrap();
    assert_eq!(back.to_json(true).unwrap(), json);
    assert_eq!(
        back.state().summary(&SummaryQuery::default()).unwrap(),
        c.state().summary(&SummaryQuery::default()).unwrap()
    );
    assert_eq!(back.state().assets_read(), c.state().assets_read());
    assert_eq!(back.state().guides_read(None), c.state().guides_read(None));
    assert_eq!(source(&back, "f3"), "<DIV  class=x>two</DIV >");
    let file: Value = serde_json::from_str(&json).unwrap();
    assert_eq!(file["format"], "usual-office/canvas");
    let f2 = &file["frames"][1];
    assert!(f2.get("rotation").is_none() && f2["hidden"] == true);
    let f1 = &file["frames"][0];
    assert!(f1.get("hidden").is_none());
    assert_eq!(f1["rotation"], 30);
    for section in [
        "components",
        "tokens",
        "themes",
        "comments",
        "links",
        "anchors",
        "storybook",
        "publication",
    ] {
        assert!(
            file.get(section).is_none(),
            "{section} is left out when empty"
        );
    }
}

#[test]
fn canvas_model_002_asset_data_beside_the_file() {
    let c = sample();
    let json = c.to_json(false).unwrap();
    assert!(!json.contains("\"data\""));
    let err = Canvas::from_json(&json, None).unwrap_err();
    assert_eq!(err.code(), "invalid_file");
    assert!(err.message().contains("img"));
    let mut map = BTreeMap::new();
    map.insert("img".to_owned(), png(300, 200));
    map.insert("font".to_owned(), b"wOF2rest".to_vec());
    let back = Canvas::from_json(&json, Some(&map)).unwrap();
    assert_eq!(back.to_json(true).unwrap(), c.to_json(true).unwrap());
}

#[test]
fn canvas_model_002_a_video_may_be_opened_loading() {
    let mp4 = |n: u8| [&[0, 0, 0, 24][..], b"ftypmp42", &[n; 12]].concat();
    let mut c = sample();
    add_asset(&mut c, "clip", "video/mp4", mp4(1), None).unwrap();
    let json = c.to_json(false).unwrap();
    let mut map = BTreeMap::new();
    map.insert("img".to_owned(), png(300, 200));
    map.insert("font".to_owned(), b"wOF2rest".to_vec());
    // Without its bytes only a video is taken loading, and only when asked.
    assert_eq!(
        Canvas::from_json(&json, Some(&map)).unwrap_err().code(),
        "invalid_file"
    );
    let mut open = Canvas::from_json_loading(&json, Some(&map)).unwrap();
    assert_eq!(open.loading_assets(), vec!["clip".to_owned()]);
    let entry = open
        .state()
        .assets_read()
        .into_iter()
        .find(|a| a.id == "clip")
        .unwrap();
    assert!(entry.loading);
    assert_eq!(entry.size, 0);
    // Its bytes are not read, written, or removed with an undo that has none.
    assert_eq!(open.asset_bytes("clip").unwrap_err().code(), "conflict");
    assert_eq!(open.to_json(true).unwrap_err().code(), "conflict");
    assert_eq!(open.to_json(false).unwrap(), json);
    let remove = ops(json!({ "type": "removeAsset", "asset": "clip" }));
    assert_eq!(
        open.apply(remove, &at(1000)).unwrap_err().code(),
        "conflict"
    );
    assert_eq!(open.loading_assets(), vec!["clip".to_owned()]);
    // Filled in with bytes it would be added with: then it is as it was.
    assert_eq!(
        open.fill_asset("img", png(300, 200)).unwrap_err().code(),
        "conflict"
    );
    assert_eq!(
        open.fill_asset("nope", mp4(1)).unwrap_err().code(),
        "not_found"
    );
    assert_eq!(
        open.fill_asset("clip", b"not a video".to_vec())
            .unwrap_err()
            .code(),
        "invalid_value"
    );
    open.fill_asset("clip", mp4(1)).unwrap();
    assert!(open.loading_assets().is_empty());
    assert_eq!(open.to_json(true).unwrap(), c.to_json(true).unwrap());
    assert_eq!(open.asset_bytes("clip").unwrap(), mp4(1).as_slice());
    // A picture or font is never taken loading.
    map.remove("img");
    map.insert("clip".to_owned(), mp4(1));
    assert_eq!(
        Canvas::from_json_loading(&json, Some(&map))
            .unwrap_err()
            .code(),
        "invalid_file"
    );
}

#[test]
fn canvas_model_002_refusals() {
    for file in [
        json!({ "format": "usual-office/canvas", "version": 2 }),
        json!({ "format": "usual-office/workbook", "version": 1 }),
    ] {
        assert_eq!(
            Canvas::from_json(&file.to_string(), None)
                .unwrap_err()
                .code(),
            "invalid_file"
        );
    }
    let mut file: Value = serde_json::from_str(&sample().to_json(true).unwrap()).unwrap();
    file["frames"][0]["page"] = json!("nope");
    let err = Canvas::from_json(&file.to_string(), None).unwrap_err();
    assert_eq!(err.code(), "invalid_file");
    assert!(err.message().contains("f1"), "{}", err.message());
    let mut file: Value = serde_json::from_str(&sample().to_json(true).unwrap()).unwrap();
    file["frames"][1]["id"] = json!("f1");
    assert_eq!(
        Canvas::from_json(&file.to_string(), None)
            .unwrap_err()
            .code(),
        "invalid_file"
    );
}

#[test]
fn canvas_model_002_defaults_written_out_are_read() {
    let mut file: Value = serde_json::from_str(&sample().to_json(true).unwrap()).unwrap();
    file["frames"][1]["rotation"] = json!(0);
    file["frames"][0]["hidden"] = json!(false);
    file["publication"] = Value::Null;
    file["comments"] = json!([]);
    let back = Canvas::from_json(&file.to_string(), None).unwrap();
    assert_eq!(back.to_json(true).unwrap(), sample().to_json(true).unwrap());
}

// CANVAS-MODEL-003

#[test]
fn canvas_model_003_page_names() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([{ "type": "addPage", "id": "a" }, { "type": "addPage", "id": "b" }, { "type": "addPage", "id": "c" }]),
    );
    let names: Vec<String> = c.state().pages_read().into_iter().map(|p| p.name).collect();
    assert_eq!(names, ["Page 1", "Page 2", "Page 3", "Page 4"]);
    apply(&mut c, json!({ "type": "deletePage", "page": "b" }));
    apply(&mut c, json!({ "type": "addPage", "id": "d" }));
    assert_eq!(c.state().page("d").unwrap().page.name, "Page 3");

    apply(
        &mut c,
        json!({ "type": "renamePage", "page": "a", "name": " Home " }),
    );
    assert_eq!(c.state().page("a").unwrap().page.name, "Home");
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "addPage", "id": "e", "name": "HOME" })
        ),
        "duplicate_name"
    );
    apply(
        &mut c,
        json!({ "type": "renamePage", "page": "a", "name": "HOME" }),
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "renamePage", "page": "a", "name": "x".repeat(101) })
        ),
        "invalid_value"
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "renamePage", "page": "a", "name": "  " })
        ),
        "invalid_value"
    );
    assert_eq!(
        refused(&mut c, json!({ "type": "movePage", "page": "a", "to": 9 })),
        "invalid_value"
    );
}

#[test]
fn canvas_model_003_deleting_pages() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([{ "type": "addPage", "id": "p2" }, { "type": "addFrame", "id": "f1", "page": "p2" }]),
    );
    assert_eq!(
        refused(&mut c, json!({ "type": "deletePage", "page": "p2" })),
        "page_not_empty"
    );
    apply(
        &mut c,
        json!([{ "type": "deleteFrame", "frame": "f1" }, { "type": "deletePage", "page": "p2" }]),
    );
    assert_eq!(
        refused(&mut c, json!({ "type": "deletePage", "page": "p1" })),
        "last_page"
    );

    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "addPage", "id": "p2" },
            { "type": "addPage", "id": "p3" },
            { "type": "addGuide", "id": "g0", "page": "p1", "axis": "vertical", "at": 1 },
            { "type": "addGuide", "id": "g1", "page": "p2", "axis": "vertical", "at": 1 },
            { "type": "addGuide", "id": "g2", "page": "p3", "axis": "vertical", "at": 1 },
            { "type": "addGuide", "id": "g3", "page": "p2", "axis": "horizontal", "at": 2 },
            { "type": "setPageBackground", "page": "p2", "color": "#123456" },
        ]),
    );
    let applied = verify_reverse(&mut c, json!({ "type": "deletePage", "page": "p2" }));
    assert_eq!(
        kinds(&applied),
        ["guide.deleted", "guide.deleted", "page.deleted"]
    );
}

#[test]
fn canvas_model_003_reverses() {
    let mut c = Canvas::new();
    verify_reverse(&mut c, json!({ "type": "addPage", "id": "p2", "index": 0 }));
    verify_reverse(&mut c, json!({ "type": "movePage", "page": "p2", "to": 1 }));
    verify_reverse(
        &mut c,
        json!({ "type": "renamePage", "page": "p2", "name": "Other" }),
    );
}

// CANVAS-MODEL-004

#[test]
fn canvas_model_004_duplicating_a_page() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "renamePage", "page": "p1", "name": "Home" },
            { "type": "addFrame", "id": "f1", "page": "p1", "html": "<p>a</p>", "locked": true },
            { "type": "addFrame", "id": "f2", "page": "p1" },
            { "type": "addGuide", "id": "g1", "page": "p1", "axis": "vertical", "at": 3 },
            { "type": "setFlowStart", "page": "p1", "frame": "f1" },
            { "type": "saveVersion", "frame": "f1" },
        ]),
    );
    let applied = verify_reverse(
        &mut c,
        json!({
            "type": "duplicatePage", "page": "p1", "id": "q1",
            "frames": { "f1": "g-f1", "f2": "g-f2" }, "guides": { "g1": "g-g1" }
        }),
    );
    assert_eq!(
        kinds(&applied),
        [
            "page.created",
            "frame.created",
            "frame.created",
            "guide.created"
        ]
    );
    let pages: Vec<String> = c.state().pages_read().into_iter().map(|p| p.name).collect();
    assert_eq!(pages, ["Home", "Home copy"]);
    apply(
        &mut c,
        json!({ "type": "duplicatePage", "page": "p1", "id": "r1", "frames": { "f1": "h1", "f2": "h2" }, "guides": { "g1": "h3" } }),
    );
    let pages: Vec<String> = c.state().pages_read().into_iter().map(|p| p.name).collect();
    assert_eq!(pages, ["Home", "Home copy 2", "Home copy"]);
    let copy = frame(&c, "g-f1");
    assert_eq!(
        (copy.revision, copy.version_count, copy.locked),
        (1, 0, true)
    );
    assert_eq!(source(&c, "g-f1"), "<p>a</p>");
    assert_eq!(
        c.state().frame("g-f1").unwrap().doc.runs(),
        c.state().frame("f1").unwrap().doc.runs()
    );
    assert_eq!(
        c.state().page("q1").unwrap().page.flow_start.as_deref(),
        Some("g-f1")
    );
    assert_eq!(stack(&c, "q1"), ["g-f1", "g-f2"]);

    let code = refused(
        &mut c,
        json!({ "type": "duplicatePage", "page": "p1", "id": "s1", "frames": { "f1": "s2" }, "guides": { "g1": "s3" } }),
    );
    assert_eq!(code, "invalid_value");
    let code = refused(
        &mut c,
        json!({ "type": "duplicatePage", "page": "p1", "id": "s1", "frames": { "f1": "s2", "f2": "f1" }, "guides": { "g1": "s3" } }),
    );
    assert_eq!(code, "duplicate_id");

    let mut c = Canvas::new();
    let long = "n".repeat(100);
    apply(
        &mut c,
        json!({ "type": "renamePage", "page": "p1", "name": long }),
    );
    apply(
        &mut c,
        json!({ "type": "duplicatePage", "page": "p1", "id": "q", "frames": {}, "guides": {} }),
    );
    let name = c.state().page("q").unwrap().page.name.clone();
    assert_eq!(name.len(), 100);
    assert!(name.ends_with(" copy"));
}

// CANVAS-MODEL-005

#[test]
fn canvas_model_005_backgrounds() {
    let mut c = Canvas::new();
    verify_reverse(
        &mut c,
        json!({ "type": "setPageBackground", "page": "p1", "color": "#1E1E1E" }),
    );
    let page = &c.state().pages_read()[0];
    assert_eq!(page.background.as_deref(), Some("#1e1e1e"));
    assert_eq!(page.tone, Some(crate::reads::Tone::Dark));
    apply(
        &mut c,
        json!({ "type": "setPageBackground", "page": "p1", "color": null }),
    );
    assert_eq!(c.state().pages_read()[0].background, None);
    for bad in ["#fff", "red", "#11223344"] {
        assert_eq!(
            refused(
                &mut c,
                json!({ "type": "setPageBackground", "page": "p1", "color": bad })
            ),
            "invalid_value"
        );
    }
}

// CANVAS-MODEL-006

#[test]
fn canvas_model_006_flow_start() {
    let mut c = with_frames(&["f1"]);
    apply(
        &mut c,
        json!([{ "type": "addPage", "id": "p2" }, { "type": "addFrame", "id": "g1", "page": "p2" }]),
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "setFlowStart", "page": "p1", "frame": "g1" })
        ),
        "invalid_value"
    );
    apply(
        &mut c,
        json!({ "type": "setFlowStart", "page": "p1", "frame": "f1" }),
    );
    let applied = verify_reverse(&mut c, json!({ "type": "deleteFrame", "frame": "f1" }));
    assert_eq!(kinds(&applied), ["frame.deleted", "flow.changed"]);
    assert_eq!(c.state().page("p1").unwrap().page.flow_start, None);
}

// CANVAS-MODEL-007

#[test]
fn canvas_model_007_frame_fields() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1", "x": 10.004, "rotation": 270 }),
    );
    let f = frame(&c, "f1");
    assert_eq!((f.x, f.rotation), (10.0, -90.0));
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "rotation": -180 }),
    );
    assert_eq!(frame(&c, "f1").rotation, 180.0);
    for bad in [
        json!({ "width": 0 }),
        json!({ "height": 100_001 }),
        json!({ "x": null }),
        json!({ "name": "" }),
        json!({ "x": 1_000_001 }),
    ] {
        let mut op = json!({ "type": "addFrame", "id": "f2", "page": "p1" });
        for (k, v) in bad.as_object().unwrap() {
            op[k] = v.clone();
        }
        let code = c
            .apply(ops(op.clone()), &at(1))
            .map_err(|e| e.code().to_owned());
        if op["x"].is_null() && op.get("x").is_some() {
            // `null` for an optional number is its default.
            assert!(code.is_ok() || code == Err("invalid_value".into()));
            if code.is_ok() {
                apply(&mut c, json!({ "type": "deleteFrame", "frame": "f2" }));
            }
        } else {
            assert_eq!(code, Err("invalid_value".into()), "{op}");
        }
    }
    let html = "a".repeat(3_000_001);
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "addFrame", "id": "f2", "page": "p1", "html": html })
        ),
        "too_large"
    );
    let f64_nan = Op::Canvas(crate::CanvasOp::UpdateFrame {
        frame: "f1".into(),
        name: None,
        x: Some(f64::NAN),
        y: None,
        width: None,
        height: None,
        rotation: None,
        hidden: None,
        locked: None,
        standalone: None,
    });
    assert_eq!(
        c.apply(vec![f64_nan], &at(1)).unwrap_err().code(),
        "invalid_value"
    );
}

// CANVAS-MODEL-008

#[test]
fn canvas_model_008_placement() {
    let mut c = Canvas::new();
    let applied = apply(
        &mut c,
        json!([{ "type": "addFrame", "id": "a", "page": "p1" }, { "type": "addFrame", "id": "b", "page": "p1" }]),
    );
    let (a, b) = (frame(&c, "a"), frame(&c, "b"));
    assert_eq!(
        (a.name.as_str(), a.x, a.y, a.width, a.height),
        ("Frame 1", 120.0, 120.0, 640.0, 480.0)
    );
    assert_eq!((b.name.as_str(), b.x, b.y), ("Frame 2", 840.0, 120.0));
    assert_eq!(stack(&c, "p1"), ["a", "b"]);
    assert_eq!(kinds(&applied), ["frame.created", "frame.created"]);

    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "addFrame", "id": "a", "page": "p1", "x": 0, "width": 100 },
            { "type": "addFrame", "id": "b", "page": "p1", "x": 500, "width": 50, "hidden": true },
            { "type": "addFrame", "id": "c", "page": "p1", "index": 0 },
            { "type": "addFrame", "id": "d", "page": "p1", "y": 7 },
        ]),
    );
    assert_eq!((frame(&c, "c").x, frame(&c, "c").y), (630.0, 120.0));
    assert_eq!(stack(&c, "p1"), ["c", "a", "b", "d"]);
    assert_eq!(frame(&c, "d").y, 7.0);
}

// CANVAS-MODEL-009

#[test]
fn canvas_model_009_changing_a_frame() {
    let mut c = with_frames(&["f1"]);
    let cx = Context::new(agent("bot", "Agent"), 5000);
    let applied = apply_as(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "x": 40 }),
        &cx,
    )
    .unwrap();
    assert_eq!(
        applied.changes[0].fields.as_deref(),
        Some(&["x".to_owned()][..])
    );
    let f = frame(&c, "f1");
    assert_eq!(
        (f.x, f.revision, f.updated_at, f.updated_by.id.as_str()),
        (40.0, 2, 5000, "bot")
    );
    assert_eq!(applied.reverse.len(), 1);
    assert_eq!(
        serde_json::to_value(&applied.reverse).unwrap(),
        json!([{ "type": "updateFrame", "frame": "f1", "x": 120.0 }])
    );
    let f = frame(&c, "f1");
    let same = apply(
        &mut c,
        json!({
            "type": "updateFrame", "frame": "f1", "name": f.name, "x": f.x, "y": f.y, "width": f.width,
            "height": f.height, "rotation": null, "hidden": false, "locked": false, "standalone": false
        }),
    );
    assert!(same.changes.is_empty());
    assert_eq!(frame(&c, "f1").revision, 2);
    verify_reverse(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "name": "N", "width": 10, "rotation": 45, "standalone": true }),
    );
    verify_reverse(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "x": 1, "locked": true }),
    );
}

// CANVAS-MODEL-010

#[test]
fn canvas_model_010_locks() {
    let mut c = with_frames(&["f1", "f2"]);
    apply(
        &mut c,
        json!([{ "type": "addPage", "id": "p2" }, { "type": "updateFrame", "frame": "f1", "locked": true }]),
    );
    for op in [
        json!({ "type": "updateFrame", "frame": "f1", "x": 5 }),
        json!({ "type": "updateFrame", "frame": "f1", "locked": false, "x": 5 }),
        json!({ "type": "deleteFrame", "frame": "f1" }),
        json!({ "type": "moveFramesToPage", "frames": ["f1"], "page": "p2" }),
        json!({ "type": "restackFrames", "frames": ["f1"], "move": "front" }),
        json!({ "type": "setDocument", "frame": "f1", "html": "<p>x</p>" }),
        json!({ "type": "beginStream", "frame": "f1" }),
        json!({ "type": "restoreVersion", "frame": "f1", "version": "v1" }),
    ] {
        assert_eq!(refused(&mut c, op.clone()), "locked", "{op}");
    }
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "hidden": true }),
    );
    apply(
        &mut c,
        json!([{ "type": "updateFrame", "frame": "f1", "locked": false }, { "type": "updateFrame", "frame": "f1", "x": 5 }]),
    );
    assert_eq!(frame(&c, "f1").x, 5.0);
}

// CANVAS-MODEL-011

#[test]
fn canvas_model_011_deleting_and_restoring() {
    let mut c = with_frames(&["a", "f1", "b"]);
    for n in 0..3 {
        apply(
            &mut c,
            json!({ "type": "setDocument", "frame": "f1", "html": format!("<p>{n}</p>") }),
        );
    }
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<p>last</p>" }),
    );
    let record = c.state().frame("f1").unwrap().record();
    assert_eq!(record.versions.len(), 3);
    let applied = apply(&mut c, json!({ "type": "deleteFrame", "frame": "f1" }));
    c.apply(applied.reverse, &at(2000)).unwrap();
    let back = c.state().frame("f1").unwrap().record();
    assert_eq!(back.versions, record.versions);
    assert_eq!(back.revision, record.revision + 1);
    assert_eq!(back.html, record.html);
    assert_eq!(stack(&c, "p1"), ["a", "f1", "b"]);

    let mut taken = record.clone();
    taken.id = "a".into();
    let restore =
        |r: &crate::model::FrameRecord| json!({ "type": "restoreFrame", "frame": r, "index": 0 });
    assert_eq!(refused(&mut c, restore(&taken)), "duplicate_id");
    let mut elsewhere = record;
    elsewhere.id = "new".into();
    elsewhere.page = "nope".into();
    assert_eq!(refused(&mut c, restore(&elsewhere)), "not_found");
}

// CANVAS-MODEL-012

#[test]
fn canvas_model_012_duplicating_frames() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "addFrame", "id": "card", "page": "p1", "name": "Card", "x": 0, "y": 0, "html": "<p>x</p>", "locked": true },
            { "type": "addFrame", "id": "a", "page": "p1" },
            { "type": "addFrame", "id": "b", "page": "p1" },
        ]),
    );
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "duplicateFrames", "frames": [{ "frame": "card", "id": "card2" }] }),
    );
    assert_eq!(kinds(&applied), ["frame.created"]);
    let copy = frame(&c, "card2");
    assert_eq!(
        (
            copy.name.as_str(),
            copy.x,
            copy.y,
            copy.locked,
            copy.revision
        ),
        ("Card copy", 40.0, 40.0, false, 1)
    );
    assert_eq!(source(&c, "card2"), "<p>x</p>");
    assert_eq!(*stack(&c, "p1").last().unwrap(), "card2");
    apply(
        &mut c,
        json!({ "type": "duplicateFrames", "frames": [{ "frame": "b", "id": "b2" }, { "frame": "a", "id": "a2" }] }),
    );
    let s = stack(&c, "p1");
    assert_eq!(&s[s.len() - 2..], ["a2", "b2"]);
}

// CANVAS-MODEL-013

#[test]
fn canvas_model_013_stacking() {
    let cases = [
        (
            json!({ "type": "restackFrames", "frames": ["a", "c"], "move": "forward" }),
            ["b", "a", "d", "c"],
        ),
        (
            json!({ "type": "restackFrames", "frames": ["b", "d"], "move": "backward" }),
            ["b", "a", "d", "c"],
        ),
        (
            json!({ "type": "restackFrames", "frames": ["a", "b"], "move": "front" }),
            ["c", "d", "a", "b"],
        ),
        (
            json!({ "type": "restackFrames", "frames": ["c", "d"], "move": "back" }),
            ["c", "d", "a", "b"],
        ),
        (
            json!({ "type": "placeFrames", "frames": ["d"], "index": 1 }),
            ["a", "d", "b", "c"],
        ),
        (
            json!({ "type": "placeFrames", "frames": ["d", "a"], "index": 1 }),
            ["b", "a", "d", "c"],
        ),
    ];
    for (op, want) in cases {
        let mut c = with_frames(&["a", "b", "c", "d"]);
        verify_reverse(&mut c, op.clone());
        assert_eq!(stack(&c, "p1"), want, "{op}");
    }
    let mut c = with_frames(&["a", "b", "c", "d"]);
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "c", "locked": true }),
    );
    apply(
        &mut c,
        json!({ "type": "restackFrames", "frames": ["a"], "move": "front" }),
    );
    assert_eq!(stack(&c, "p1"), ["b", "c", "d", "a"]);
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "restackFrames", "frames": ["c"], "move": "front" })
        ),
        "locked"
    );
    apply(
        &mut c,
        json!([{ "type": "addPage", "id": "p2" }, { "type": "addFrame", "id": "e", "page": "p2" }]),
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "restackFrames", "frames": ["a", "e"], "move": "front" })
        ),
        "invalid_value"
    );

    let mut c = with_frames(&["a", "b", "c"]);
    let applied = apply(
        &mut c,
        json!({ "type": "restackFrames", "frames": ["a"], "move": "front" }),
    );
    assert_eq!(kinds(&applied), ["frame.order"]);
    assert_eq!(applied.changes[0].frame.as_deref(), Some("a"));
}

// CANVAS-MODEL-014

#[test]
fn canvas_model_014_moving_to_another_page() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "addFrame", "id": "a", "page": "p1", "x": 100, "y": 50 },
            { "type": "addFrame", "id": "z", "page": "p1" },
            { "type": "addFrame", "id": "b", "page": "p1", "x": 300, "y": 80 },
            { "type": "addPage", "id": "p2" },
            { "type": "addFrame", "id": "c", "page": "p2" },
            { "type": "setFlowStart", "page": "p1", "frame": "b" },
        ]),
    );
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "moveFramesToPage", "frames": ["b", "a"], "page": "p2", "x": 0, "y": 0 }),
    );
    assert_eq!(stack(&c, "p2"), ["c", "a", "b"]);
    assert_eq!(
        (
            frame(&c, "a").x,
            frame(&c, "a").y,
            frame(&c, "b").x,
            frame(&c, "b").y
        ),
        (0.0, 0.0, 200.0, 30.0)
    );
    assert_eq!(c.state().page("p1").unwrap().page.flow_start, None);
    assert!(kinds(&applied).contains(&"flow.changed".to_owned()));
    assert_eq!(
        applied.changes[0].fields.as_deref().unwrap(),
        ["page", "x", "y"]
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "moveFramesToPage", "frames": ["c"], "page": "p2" })
        ),
        "invalid_value"
    );
}

// CANVAS-MODEL-015

#[test]
fn canvas_model_015_guides() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!({ "type": "addGuide", "id": "g1", "page": "p1", "axis": "vertical", "at": 12.345 }),
    );
    assert_eq!(c.state().guides_read(Some("p1"))[0].at, 12.35);
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "addGuide", "id": "g2", "page": "p1", "axis": "vertical", "at": 1_000_001 })
        ),
        "invalid_value"
    );
    let bad =
        Op::route(json!({ "type": "addGuide", "id": "g2", "page": "p1", "axis": "v", "at": 1 }));
    assert_eq!(bad.unwrap_err().code(), "invalid_value");
    apply(
        &mut c,
        json!({ "type": "addGuide", "id": "g2", "page": "p1", "axis": "horizontal", "at": 1 }),
    );
    verify_reverse(
        &mut c,
        json!({ "type": "moveGuide", "guide": "g1", "at": 3 }),
    );
    let ids: Vec<String> = c
        .state()
        .guides_read(None)
        .into_iter()
        .map(|g| g.id)
        .collect();
    assert_eq!(ids, ["g1", "g2"]);
    let applied = apply(
        &mut c,
        json!({ "type": "moveGuide", "guide": "g1", "at": 3 }),
    );
    assert!(applied.changes.is_empty());
    verify_reverse(&mut c, json!({ "type": "removeGuide", "guide": "g1" }));
    let ids: Vec<String> = c
        .state()
        .guides_read(None)
        .into_iter()
        .map(|g| g.id)
        .collect();
    assert_eq!(ids, ["g2"]);
}

// CANVAS-MODEL-016

#[test]
fn canvas_model_016_assets() {
    let mut c = Canvas::new();
    assert_eq!(
        add_asset(&mut c, "a1", "image/jpeg", png(1, 1), None)
            .unwrap_err()
            .code(),
        "invalid_value"
    );
    let mut big = png(1, 1);
    big.resize(20 * 1024 * 1024 + 1, 0);
    assert_eq!(
        add_asset(&mut c, "a1", "image/png", big, None)
            .unwrap_err()
            .code(),
        "too_large"
    );
    let applied = add_asset(&mut c, "a1", "image/png", png(300, 200), None).unwrap();
    assert_eq!(kinds(&applied), ["asset.created"]);
    let entry = &c.state().assets_read()[0];
    assert_eq!(
        (entry.width, entry.height, entry.size),
        (Some(300), Some(200), png(300, 200).len())
    );
    apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1", "html": "<img src=\"asset:a1\">" }),
    );
    let err = c
        .apply(ops(json!({ "type": "removeAsset", "asset": "a1" })), &at(1))
        .unwrap_err();
    assert_eq!(err.code(), "asset_in_use");
    assert!(err.message().contains("f1"));
    assert_eq!(c.asset_uses("a1").unwrap().frames, ["f1"]);
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<p>no picture</p>" }),
    );
    let err = c
        .apply(ops(json!({ "type": "removeAsset", "asset": "a1" })), &at(1))
        .unwrap_err();
    assert_eq!(err.code(), "asset_in_use", "a kept version still uses it");
    assert_eq!(c.asset_uses("a1").unwrap().versions.len(), 1);
    apply(&mut c, json!({ "type": "deleteFrame", "frame": "f1" }));
    verify_reverse(
        &mut c,
        json!({ "type": "renameAsset", "asset": "a1", "name": "b.png" }),
    );
    // The reverse puts the bytes back: the design compared includes them.
    let applied = verify_reverse(&mut c, json!({ "type": "removeAsset", "asset": "a1" }));
    assert_eq!(kinds(&applied), ["asset.deleted"]);
    assert_eq!(c.asset_bytes("a1").unwrap_err().code(), "not_found");
}

// CANVAS-MODEL-017

#[test]
fn canvas_model_017_fonts() {
    let mut c = Canvas::new();
    let face = |family: &str, weight: &str, style: &str| json!({ "family": family, "weight": weight, "style": style });
    let applied = add_asset(
        &mut c,
        "i400",
        "font/woff2",
        b"wOF2....".to_vec(),
        Some(face("Inter", "400", "normal")),
    )
    .unwrap();
    assert_eq!(kinds(&applied), ["font.created"]);
    assert_eq!(applied.changes[0].id.as_deref(), Some("i400"));
    let err = add_asset(
        &mut c,
        "i400b",
        "font/woff2",
        b"wOF2....".to_vec(),
        Some(face("Inter", "400", "normal")),
    )
    .unwrap_err();
    assert_eq!(err.code(), "duplicate_font");
    add_asset(
        &mut c,
        "i400i",
        "font/woff2",
        b"wOF2....".to_vec(),
        Some(face("inter", "400", "italic")),
    )
    .unwrap();
    add_asset(
        &mut c,
        "a100",
        "font/ttf",
        b"\0\x01\0\0....".to_vec(),
        Some(face("Alpha", "100 900", "normal")),
    )
    .unwrap();
    for weight in ["900 100", "1001"] {
        let err = add_asset(
            &mut c,
            "w",
            "font/woff2",
            b"wOF2....".to_vec(),
            Some(face("W", weight, "normal")),
        )
        .unwrap_err();
        assert_eq!(err.code(), "invalid_value");
    }
    let fonts = c.state().fonts_read();
    assert_eq!(
        fonts.iter().map(|f| f.family.as_str()).collect::<Vec<_>>(),
        ["Alpha", "Inter"]
    );
    assert_eq!(fonts[1].faces.len(), 2);
    apply(
        &mut c,
        json!({
            "type": "addFrame", "id": "f1", "page": "p1",
            "html": "<style>h1{font-family:Inter,var(--x)}</style><p style=\"font: 600 14px/1.2 'Brand Sans', sans-serif\">x</p>"
        }),
    );
    let families = c.state().font_families(None).unwrap();
    let names: Vec<(&str, bool)> = families
        .iter()
        .map(|f| (f.family.as_str(), f.canvas_font))
        .collect();
    assert_eq!(names, [("Inter", true), ("Brand Sans", false)]);
}

// CANVAS-MODEL-018

#[test]
fn canvas_model_018_saving_versions() {
    let mut c = with_frames(&["f1"]);
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<p>old</p>" }),
    );
    assert!(
        c.state().versions_read("f1").unwrap().is_empty(),
        "an empty frame saves none"
    );
    let cx = Context::new(agent("bot", "Bot"), 7000);
    let applied = apply_as(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<div>new</div>" }),
        &cx,
    )
    .unwrap();
    assert_eq!(kinds(&applied), ["version.saved", "frame.html"]);
    let versions = c.state().versions_read("f1").unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(
        (versions[0].saved_at, versions[0].saved_by.id.as_str()),
        (7000, "bot")
    );
    assert_eq!(c.state().version_html("f1", "v1").unwrap(), "<p>old</p>");
    // Undoing keeps the version; the undo is itself a replace and saves one.
    c.apply(applied.reverse, &at(8000)).unwrap();
    assert_eq!(c.state().versions_read("f1").unwrap().len(), 2);
    // Two replaces of the same state save one version.
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<p>a</p>" }),
    );
    let n = c.state().versions_read("f1").unwrap().len();
    apply(&mut c, json!({ "type": "saveVersion", "frame": "f1" }));
    apply(&mut c, json!({ "type": "saveVersion", "frame": "f1" }));
    assert_eq!(c.state().versions_read("f1").unwrap().len(), n + 1);
    let applied = apply(
        &mut c,
        json!({ "type": "saveVersion", "frame": "f1", "label": "Final" }),
    );
    assert!(applied.reverse.is_empty());
    let newest = &c.state().versions_read("f1").unwrap()[0];
    assert_eq!(newest.label.as_deref(), Some("Final"));
    let revision = frame(&c, "f1").revision;
    for n in 0..60 {
        apply(
            &mut c,
            json!([
                { "type": "setDocument", "frame": "f1", "html": format!("<p>{n}</p>") },
                { "type": "saveVersion", "frame": "f1" },
            ]),
        );
    }
    let versions = c.state().versions_read("f1").unwrap();
    assert_eq!(versions.len(), 50);
    let next = c.state().frame("f1").unwrap().next_version;
    assert_eq!(versions[0].id, format!("v{}", next - 1));
    assert!(frame(&c, "f1").revision > revision);
    let applied = apply(
        &mut c,
        json!({ "type": "saveVersion", "frame": "f1", "label": "x" }),
    );
    assert!(kinds(&applied).iter().all(|k| k.starts_with("version.")));
}

// CANVAS-MODEL-019

#[test]
fn canvas_model_019_restoring_versions() {
    let mut c = with_frames(&["f1"]);
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<P>v1 source</P >" }),
    );
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<p>two</p>" }),
    );
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "width": 300 }),
    );
    let ids_v1 = c.state().frame("f1").unwrap().versions[0]
        .element_ids
        .clone();
    let before = (
        source(&c, "f1"),
        c.state().frame("f1").unwrap().doc.runs(),
        frame(&c, "f1").width,
    );
    let versions_before = c.state().versions_read("f1").unwrap().len();
    let applied = apply(
        &mut c,
        json!({ "type": "restoreVersion", "frame": "f1", "version": "v1" }),
    );
    assert_eq!(
        kinds(&applied),
        ["version.saved", "frame.html", "frame.meta"]
    );
    assert_eq!(applied.changes[1].cause, Some(Cause::Restore));
    assert_eq!(source(&c, "f1"), "<P>v1 source</P >");
    assert_eq!(c.state().frame("f1").unwrap().doc.runs(), ids_v1);
    assert_eq!(frame(&c, "f1").width, 640.0);
    c.apply(applied.reverse, &at(2000)).unwrap();
    let after = (
        source(&c, "f1"),
        c.state().frame("f1").unwrap().doc.runs(),
        frame(&c, "f1").width,
    );
    assert_eq!(after, before);
    let reasons: Vec<_> = c
        .state()
        .versions_read("f1")
        .unwrap()
        .iter()
        .take(2)
        .map(|v| v.reason)
        .collect();
    assert_eq!(
        reasons,
        [
            crate::model::VersionReason::Replace,
            crate::model::VersionReason::Restore
        ]
    );
    assert_eq!(
        c.state().versions_read("f1").unwrap().len(),
        versions_before + 2
    );
    let json = serde_json::to_value(c.state().versions_read("f1").unwrap()).unwrap();
    assert!(json[0].get("html").is_none() && json[0]["htmlBytes"].is_number());
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "restoreVersion", "frame": "f1", "version": "v99" })
        ),
        "not_found"
    );
}

// CANVAS-MODEL-020

#[test]
fn canvas_model_020_reads_without_html() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "addPage", "id": "p2" },
            { "type": "addFrame", "id": "a", "page": "p2" },
            { "type": "addFrame", "id": "b", "page": "p2" },
            { "type": "addFrame", "id": "c", "page": "p2", "index": 0 },
            { "type": "setPageBackground", "page": "p2", "color": "#000000" },
        ]),
    );
    let frames = c.state().frames_read(Some("p2")).unwrap();
    let order: Vec<(String, usize)> = frames.into_iter().map(|f| (f.id, f.order)).collect();
    assert_eq!(order, [("c".into(), 0), ("a".into(), 1), ("b".into(), 2)]);
    assert_eq!(
        c.state().frame_read("nope").unwrap_err().code(),
        "not_found"
    );
    assert_eq!(
        c.state().pages_read()[1].tone,
        Some(crate::reads::Tone::Dark)
    );
    assert_eq!(c.parse_count(), 0);
}

// CANVAS-MODEL-021

#[test]
fn canvas_model_021_reading_order() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "addFrame", "id": "a", "page": "p1", "x": 300, "y": 0, "height": 100 },
            { "type": "addFrame", "id": "b", "page": "p1", "x": 0, "y": 40 },
            { "type": "addFrame", "id": "h", "page": "p1", "x": 0, "y": 900, "hidden": true },
        ]),
    );
    let order = |c: &Canvas, hidden| {
        c.state()
            .reading_order(
                "p1",
                &ReadingOrderOptions {
                    hidden: Some(hidden),
                    standalone: None,
                },
            )
            .unwrap()
    };
    assert_eq!(order(&c, false), ["b", "a"]);
    assert_eq!(order(&c, true), ["b", "a", "h"]);
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "b", "y": 50 }),
    );
    assert_eq!(order(&c, false), ["a", "b"]);
}

// CANVAS-AGENT-001

#[test]
fn canvas_agent_001_authors() {
    let mut c = Canvas::new();
    apply_as(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1" }),
        &Context::new(ana(), 1000),
    )
    .unwrap();
    let f = frame(&c, "f1");
    assert_eq!(
        (
            f.created_by.clone(),
            f.updated_by.clone(),
            f.created_at,
            f.updated_at
        ),
        (ana(), ana(), 1000, 1000)
    );
    let bot = agent("a1", "Claude");
    apply_as(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "x": 3 }),
        &Context::new(bot.clone(), 2000),
    )
    .unwrap();
    let f = frame(&c, "f1");
    assert_eq!(
        (f.updated_by.clone(), f.updated_at, f.created_by.clone()),
        (bot.clone(), 2000, ana())
    );

    // A consequential rewrite by a third author keeps the last direct editor.
    let third = Context::new(person("u3", "Third"), 3000);
    let applied = c
        .apply_with(&third, |tx| {
            tx.begin_step();
            tx.rewrite(
                "f1",
                Rewrite {
                    cause: Cause::Token,
                    rename: None,
                    redo: None,
                    run: Arc::new(|doc, env| {
                        crate::design::replace_source(doc, "<p>renamed</p>", env)
                    }),
                },
            )
        })
        .unwrap();
    assert_eq!(applied.changes[0].cause, Some(Cause::Token));
    let f = frame(&c, "f1");
    assert_eq!(
        (f.updated_by.clone(), f.updated_at, f.revision),
        (bot, 2000, 3)
    );
    let back = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    assert_eq!(back.state().frame_read("f1").unwrap(), frame(&c, "f1"));

    for author in [
        json!({ "id": "", "kind": "person", "name": "A" }),
        json!({ "id": "x", "kind": "bot", "name": "A" }),
        json!({ "id": "x", "kind": "person", "name": "n".repeat(101) }),
    ] {
        let input: Result<crate::ContextInput, _> =
            serde_json::from_value(json!({ "author": author, "at": 1 }));
        assert!(
            input
                .map_err(|_| ())
                .and_then(|i| Context::from_input(i).map_err(|_| ()))
                .is_err()
        );
    }
    let input: crate::ContextInput =
        serde_json::from_value(json!({ "author": ana(), "at": 1.5 })).unwrap();
    assert_eq!(
        Context::from_input(input).unwrap_err().code(),
        "invalid_value"
    );
}

// CANVAS-AGENT-002

#[test]
fn canvas_agent_002_change_records() {
    let mut c = Canvas::new();
    let applied = apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1", "html": "<p>a</p>" }),
    );
    assert_eq!(kinds(&applied), ["frame.created"]);
    let record = serde_json::to_value(&applied.changes[0]).unwrap();
    assert_eq!(record["frame"], "f1");
    assert_eq!(record["page"], "p1");
    assert_eq!(record["revision"], 1);

    let applied = apply(
        &mut c,
        json!([
            { "type": "updateFrame", "frame": "f1", "y": 9 },
            { "type": "updateFrame", "frame": "f1", "name": "B", "x": 1 },
        ]),
    );
    assert_eq!(kinds(&applied), ["frame.meta"]);
    assert_eq!(
        applied.changes[0].fields.as_deref().unwrap(),
        ["name", "x", "y"]
    );
    let applied = apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "name": "B" }),
    );
    assert!(applied.changes.is_empty());

    let applied = apply(
        &mut c,
        json!([
            { "type": "setDocument", "frame": "f1", "html": "<p>b</p>" },
            { "type": "setDocument", "frame": "f1", "html": "<p>c</p><p>d</p>" },
        ]),
    );
    let html: Vec<_> = applied
        .changes
        .iter()
        .filter(|c| c.kind == crate::ChangeKind::FrameHtml)
        .collect();
    assert_eq!(html.len(), 1);
    let size = html[0].size.unwrap();
    assert_eq!((size.before, size.after), (8, 16));
}

// CANVAS-AGENT-003

#[test]
fn canvas_agent_003_revisions() {
    let mut c = with_frames(&["f", "g"]);
    let canvas_revision = c.revision();
    assert_eq!(frame(&c, "f").revision, 1);
    let applied = apply(
        &mut c,
        json!([
            { "type": "setDocument", "frame": "f", "html": "<p>1</p>" },
            { "type": "updateFrame", "frame": "f", "x": 1 },
            { "type": "updateFrame", "frame": "f", "y": 1 },
        ]),
    );
    assert_eq!(frame(&c, "f").revision, 2);
    c.apply(applied.reverse, &at(2)).unwrap();
    assert_eq!(frame(&c, "f").revision, 3);
    assert_eq!(source(&c, "f"), "");
    apply(
        &mut c,
        json!([{ "type": "updateFrame", "frame": "f", "x": 7 }, { "type": "updateFrame", "frame": "g", "x": 7 }]),
    );
    assert_eq!((frame(&c, "f").revision, frame(&c, "g").revision), (4, 2));
    assert_eq!(c.revision(), canvas_revision + 3);
    apply(
        &mut c,
        json!({ "type": "addComment", "id": "c1", "anchor": { "kind": "frame", "frame": "f", "x": 1, "y": 2 }, "text": "hi" }),
    );
    assert_eq!(frame(&c, "f").revision, 4);
    assert_eq!(c.revision(), canvas_revision + 4);
    let back = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    assert_eq!(
        (
            back.revision(),
            back.state().frame_read("f").unwrap().revision
        ),
        (c.revision(), 4)
    );
}

// CANVAS-AGENT-004

#[test]
fn canvas_agent_004_conflicts() {
    let mut c = with_frames(&["F"]);
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "x": 1 }),
    );
    let read = frame(&c, "F").revision;
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "x": 2 }),
    );
    let stale = at(5).if_revision("F", read);
    let before = c.to_json(true).unwrap();
    let err = apply_as(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "x": 3 }),
        &stale,
    )
    .unwrap_err();
    assert_eq!(err.code(), "conflict");
    assert_eq!(
        err.details().unwrap()["frames"],
        json!([{ "frame": "F", "revision": read + 1 }])
    );
    assert_eq!(c.to_json(true).unwrap(), before);
    apply_as(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "x": 3 }),
        &at(5).if_revision("F", read + 1),
    )
    .unwrap();
    let err = apply_as(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "x": 4 }),
        &at(5).if_revision("G", 1),
    )
    .unwrap_err();
    assert_eq!(err.code(), "not_found");
}

// CANVAS-AGENT-006

#[test]
fn canvas_agent_006_units() {
    let mut c = Canvas::new();
    c.begin_unit();
    apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1" }),
    );
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<p>x</p>" }),
    );
    assert_eq!(c.to_json(true).unwrap_err().code(), "conflict");
    let combined = c.commit_unit().unwrap();
    assert_eq!(kinds(&combined), ["frame.created", "frame.html"]);
    c.apply(combined.reverse, &at(2)).unwrap();
    assert!(c.state().frame("f1").is_none());

    let mut c = with_frames(&["f1"]);
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<p>start</p>" }),
    );
    let revision = frame(&c, "f1").revision;
    c.begin_unit();
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<p>one</p>" }),
    );
    c.begin_unit();
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "x": 9 }),
    );
    c.rollback_unit().unwrap();
    assert_eq!(
        source(&c, "f1"),
        "<p>one</p>",
        "an inner rollback keeps the outer unit's batches"
    );
    assert_eq!(frame(&c, "f1").x, 120.0);
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "y": 9 }),
    );
    let err = c
        .apply(
            ops(json!({ "type": "deleteFrame", "frame": "nope" })),
            &at(1),
        )
        .unwrap_err();
    assert_eq!(
        err.code(),
        "not_found",
        "a refused batch leaves the unit open"
    );
    let undone = c.rollback_unit().unwrap();
    assert!(!undone.is_empty());
    assert_eq!(source(&c, "f1"), "<p>start</p>");
    assert_eq!(frame(&c, "f1").y, 120.0);
    assert!(frame(&c, "f1").revision > revision);
    assert_eq!(c.commit_unit().unwrap_err().code(), "invalid_value");
    assert_eq!(c.rollback_unit().unwrap_err().code(), "invalid_value");
}

// CANVAS-AGENT-007

#[test]
fn canvas_agent_007_dry_runs() {
    let mut c = Canvas::new();
    let batch = json!([{ "type": "addFrame", "id": "f1", "page": "p1", "html": "<p>a</p>" }, { "type": "setDocument", "frame": "f1", "html": "&lt;p&gt;b&lt;/p&gt;" }]);
    let revision = c.revision();
    let checked = c.check(ops(batch.clone()), &at(1));
    assert_eq!(c.revision(), revision);
    let applied = c.apply(ops(batch), &at(1)).unwrap();
    let crate::Checked::Ok {
        changes, issues, ..
    } = checked
    else {
        panic!("{checked:?}")
    };
    assert_eq!(changes, applied.changes);
    assert_eq!(issues, applied.issues);
    let checked = c.check(ops(json!({ "type": "setDocument", "frame": "f1", "html": "<img src=\"data:image/png;base64,iVBORw0KGgo=\">" })), &at(1));
    let value = serde_json::to_value(&checked).unwrap();
    assert_eq!(value["ok"], false);
    assert_eq!(value["code"], "inline_data");
    assert_eq!(value["details"]["items"][0]["kind"], "image");
}

// CANVAS-AGENT-008

#[test]
fn canvas_agent_008_summary() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([{ "type": "addPage", "id": "p2" }, { "type": "addFrame", "id": "a", "page": "p1" }, { "type": "addFrame", "id": "b", "page": "p2" }]),
    );
    let summary = c
        .state()
        .summary(&SummaryQuery {
            page: Some("p2".into()),
            approval: None,
        })
        .unwrap();
    assert_eq!(summary.pages.len(), 2);
    assert_eq!(
        summary
            .frames
            .iter()
            .map(|f| f.id.as_str())
            .collect::<Vec<_>>(),
        ["b"]
    );
    assert!(summary.pages[0].tone.is_none());
    assert_eq!(
        c.state()
            .summary(&SummaryQuery {
                page: Some("x".into()),
                approval: None
            })
            .unwrap_err()
            .code(),
        "not_found"
    );
    let revision = frame(&c, "a").revision;
    apply(
        &mut c,
        json!({ "type": "setApproval", "frame": "a", "status": "ready_for_dev", "revision": revision }),
    );
    let drafts = c
        .state()
        .summary(&SummaryQuery {
            page: None,
            approval: Some(crate::reads::ApprovalFilter::Draft),
        })
        .unwrap();
    assert_eq!(
        drafts
            .frames
            .iter()
            .map(|f| f.id.as_str())
            .collect::<Vec<_>>(),
        ["b"]
    );
    let bot = Context::new(agent("x", "X"), 9);
    apply_as(
        &mut c,
        json!({ "type": "beginStream", "frame": "b", "chunk": "<p>hi" }),
        &bot,
    )
    .unwrap();
    let entry = frame(&c, "b");
    let stream = entry.stream.unwrap();
    assert_eq!(
        (stream.owner.id.as_str(), stream.bytes),
        ("x", entry.source_bytes)
    );
    let value = serde_json::to_value(c.state().summary(&SummaryQuery::default()).unwrap()).unwrap();
    for field in [
        "createdBy",
        "updatedAt",
        "sourceBytes",
        "elementCount",
        "versionCount",
        "order",
        "approval",
        "stream",
    ] {
        assert!(value["frames"][0].get(field).is_some(), "{field}");
    }
    assert!(value["pages"][0].get("background").is_some());
}

fn streaming(owner: &Author) -> (Canvas, Context) {
    let mut c = with_frames(&["F"]);
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "F", "html": "<p>base</p>" }),
    );
    let cx = Context::new(owner.clone(), 100);
    (c, cx)
}

// CANVAS-AGENT-016, -019

#[test]
fn canvas_agent_016_streams() {
    let bot = agent("a1", "Claude");
    let (mut c, cx) = streaming(&bot);
    let chunks = [
        "<!doctype html><html><head><style>",
        "p{color:red}</style></head><body><p>one",
        "</p><p>two</p>",
    ];
    let mut reverses = Vec::new();
    let begin = apply_as(
        &mut c,
        json!({ "type": "beginStream", "frame": "F", "chunk": chunks[0] }),
        &cx,
    )
    .unwrap();
    assert_eq!(
        kinds(&begin),
        ["version.saved", "stream.started", "frame.html"]
    );
    reverses.push(begin.reverse);
    let append = apply_as(
        &mut c,
        json!({ "type": "appendStream", "frame": "F", "chunk": chunks[1] }),
        &cx,
    )
    .unwrap();
    assert_eq!(append.changes[0].cause, Some(Cause::Stream));
    reverses.push(append.reverse);
    let ids_after_two = c.state().frame("F").unwrap().doc.runs();
    let other = Context::new(agent("a2", "Other"), 101);
    assert_eq!(
        apply_as(
            &mut c,
            json!({ "type": "appendStream", "frame": "F", "chunk": "x" }),
            &other
        )
        .unwrap_err()
        .code(),
        "conflict"
    );
    assert_eq!(
        apply_as(&mut c, json!({ "type": "beginStream", "frame": "F" }), &cx)
            .unwrap_err()
            .code(),
        "conflict"
    );
    assert_eq!(
        apply_as(
            &mut c,
            json!({ "type": "appendStream", "frame": "F", "chunk": "" }),
            &cx
        )
        .unwrap_err()
        .code(),
        "invalid_value"
    );
    // Mid-stream the file keeps the partial source and no stream.
    let mid = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    assert!(mid.state().streams_read().is_empty());
    assert_eq!(source(&mid, "F"), chunks[..2].concat());
    let end = apply_as(
        &mut c,
        json!({ "type": "endStream", "frame": "F", "chunk": chunks[2] }),
        &cx,
    )
    .unwrap();
    assert_eq!(*kinds(&end).last().unwrap(), "stream.ended");
    reverses.push(end.reverse);
    assert_eq!(source(&c, "F"), chunks.concat());
    assert!(
        c.state()
            .frame("F")
            .unwrap()
            .doc
            .runs()
            .iter()
            .flat_map(|&[a, n]| a..a + n)
            .collect::<Vec<_>>()
            .starts_with(&crate::doc::from_runs(&ids_after_two))
    );
    assert!(c.state().streams_read().is_empty());
    let reasons: Vec<_> = c
        .state()
        .versions_read("F")
        .unwrap()
        .iter()
        .map(|v| v.reason)
        .collect();
    assert_eq!(reasons[0], crate::model::VersionReason::Stream);
    // CANVAS-AGENT-019: one batch back to the base, or the batches' reverses newest first.
    let mut copy = c.clone();
    copy.apply(end.stream_reverse.unwrap(), &at(200)).unwrap();
    assert_eq!(source(&copy, "F"), "<p>base</p>");
    for reverse in reverses.into_iter().rev() {
        c.apply(reverse, &at(300)).unwrap();
    }
    assert_eq!(source(&c, "F"), "<p>base</p>");

    let (mut c, _) = streaming(&bot);
    assert_eq!(
        apply_as(
            &mut c,
            json!({ "type": "appendStream", "frame": "F", "chunk": "x" }),
            &at(1)
        )
        .unwrap_err()
        .code(),
        "no_stream"
    );
    let big = "x".repeat(1_000_001);
    apply_as(&mut c, json!({ "type": "beginStream", "frame": "F" }), &cx).unwrap();
    assert_eq!(
        apply_as(
            &mut c,
            json!({ "type": "appendStream", "frame": "F", "chunk": big }),
            &cx
        )
        .unwrap_err()
        .code(),
        "too_large"
    );
    apply_as(
        &mut c,
        json!({ "type": "appendStream", "frame": "F", "chunk": "x ".repeat(500_000) }),
        &cx,
    )
    .unwrap();
    let err = c.apply(ops(json!([{ "type": "appendStream", "frame": "F", "chunk": "x" }, { "type": "updateFrame", "frame": "F", "x": 1 }])), &cx).unwrap_err();
    assert_eq!(err.code(), "invalid_value");
}

#[test]
fn canvas_agent_016_inline_data_across_chunks() {
    let bot = agent("a1", "Claude");
    let (mut c, cx) = streaming(&bot);
    apply_as(
        &mut c,
        json!({ "type": "beginStream", "frame": "F", "chunk": "<img src=\"data:image/png;" }),
        &cx,
    )
    .unwrap();
    let err = apply_as(
        &mut c,
        json!({ "type": "appendStream", "frame": "F", "chunk": "base64,iVBORw0KGgo=\">" }),
        &cx,
    )
    .unwrap_err();
    assert_eq!(err.code(), "inline_data");
}

// CANVAS-AGENT-018

#[test]
fn canvas_agent_018_ownership() {
    let bot = agent("a1", "Claude");
    let (mut c, cx) = streaming(&bot);
    apply_as(
        &mut c,
        json!({ "type": "beginStream", "frame": "F", "chunk": "<p>a" }),
        &cx,
    )
    .unwrap();
    // Frame fields and comments leave the stream open.
    let other = Context::new(agent("a2", "Other"), 150);
    apply_as(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "x": 3 }),
        &other,
    )
    .unwrap();
    assert!(frame(&c, "F").stream.is_some());
    // Another agent's whole-document write ends it.
    let applied = apply_as(
        &mut c,
        json!({ "type": "setDocument", "frame": "F", "html": "<p>mine</p>" }),
        &other,
    )
    .unwrap();
    assert_eq!(kinds(&applied)[0], "version.saved");
    assert!(kinds(&applied).contains(&"stream.ended".to_owned()));
    assert!(applied.stream_reverse.is_some());
    assert!(c.state().streams_read().is_empty());

    // The idle close.
    apply_as(&mut c, json!({ "type": "beginStream", "frame": "F" }), &cx).unwrap();
    apply_as(
        &mut c,
        json!({ "type": "appendStream", "frame": "F", "chunk": "x" }),
        &Context::new(bot.clone(), 160),
    )
    .unwrap();
    let closer = Context::new(person("u9", "Closer"), 200);
    let err = apply_as(
        &mut c,
        json!({ "type": "endStream", "frame": "F", "ifLastAt": 100 }),
        &closer,
    )
    .unwrap_err();
    assert_eq!(err.code(), "conflict");
    let applied = apply_as(
        &mut c,
        json!({ "type": "endStream", "frame": "F", "ifLastAt": 160 }),
        &closer,
    )
    .unwrap();
    let ended = applied
        .changes
        .iter()
        .find(|ch| ch.kind == crate::ChangeKind::StreamEnded)
        .unwrap();
    assert_eq!(ended.author.id, "u9");

    // Locking keeps it open; chunks are then refused.
    apply_as(&mut c, json!({ "type": "beginStream", "frame": "F" }), &cx).unwrap();
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "locked": true }),
    );
    assert!(frame(&c, "F").stream.is_some());
    assert_eq!(
        apply_as(
            &mut c,
            json!({ "type": "appendStream", "frame": "F", "chunk": "x" }),
            &cx
        )
        .unwrap_err()
        .code(),
        "locked"
    );
    apply_as(&mut c, json!({ "type": "endStream", "frame": "F" }), &cx).unwrap();
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "locked": false }),
    );
    // Deleting the frame closes the stream first.
    apply_as(&mut c, json!({ "type": "beginStream", "frame": "F" }), &cx).unwrap();
    let applied = apply(&mut c, json!({ "type": "deleteFrame", "frame": "F" }));
    // The stream made nothing, so it saves no version.
    assert_eq!(kinds(&applied), ["stream.ended", "frame.deleted"]);
    assert!(c.state().streams_read().is_empty());
}

// CANVAS-AGENT-020

#[test]
fn canvas_agent_020_rewrites_wait_for_the_stream() {
    let bot = agent("a1", "Claude");
    let (mut c, cx) = streaming(&bot);
    apply_as(
        &mut c,
        json!({ "type": "beginStream", "frame": "F", "chunk": "<p style=\"color:var(--brand)\">" }),
        &cx,
    )
    .unwrap();
    let rename = || Rewrite {
        cause: Cause::Token,
        rename: None,
        redo: None,
        run: Arc::new(
            |doc: &mut crate::html::FrameDoc, env: &mut crate::html::Env| {
                let renamed = doc.source().replace("--brand", "--accent");
                crate::design::replace_source(doc, &renamed, env)
            },
        ),
    };
    let applied = c
        .apply_with(&at(150), |tx| {
            tx.begin_step();
            tx.rewrite("F", rename())
        })
        .unwrap();
    assert!(applied.changes.is_empty());
    assert!(source(&c, "F").contains("--brand"));
    let end = apply_as(&mut c, json!({ "type": "endStream", "frame": "F" }), &cx).unwrap();
    assert!(source(&c, "F").contains("--accent"));
    let html = end
        .changes
        .iter()
        .find(|ch| ch.kind == crate::ChangeKind::FrameHtml)
        .unwrap();
    assert_eq!(html.cause, Some(Cause::Token));

    // Rolling back a unit leaves nothing recorded on the stream.
    apply_as(
        &mut c,
        json!({ "type": "beginStream", "frame": "F", "chunk": "--brand" }),
        &cx,
    )
    .unwrap();
    c.begin_unit();
    c.apply_with(&at(160), |tx| {
        tx.begin_step();
        tx.rewrite("F", rename())
    })
    .unwrap();
    c.rollback_unit().unwrap();
    assert!(c.state().streams["F"].pending.is_empty());
}

// CANVAS-AGENT-023

#[test]
fn canvas_agent_023_escaped_html() {
    let mut c = Canvas::new();
    let applied = apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1", "html": "&lt;!doctype html&gt;&lt;p&gt;Hi&lt;/p&gt;" }),
    );
    assert_eq!(source(&c, "f1"), "<!doctype html><p>Hi</p>");
    assert_eq!(applied.issues[0].code, "escaped_html_repaired");
    let applied = apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f2", "page": "p1", "html": "<pre>&lt;div&gt;</pre>" }),
    );
    assert!(applied.issues.is_empty());
    assert_eq!(source(&c, "f2"), "<pre>&lt;div&gt;</pre>");

    let bot = agent("a1", "Claude");
    let cx = Context::new(bot, 5);
    apply_as(
        &mut c,
        json!({ "type": "beginStream", "frame": "f1", "chunk": "&lt;section&gt;" }),
        &cx,
    )
    .unwrap();
    apply_as(
        &mut c,
        json!({ "type": "appendStream", "frame": "f1", "chunk": "a &lt;/section&gt;" }),
        &cx,
    )
    .unwrap();
    assert_eq!(source(&c, "f1"), "<section>a </section>");
    apply_as(&mut c, json!({ "type": "endStream", "frame": "f1" }), &cx).unwrap();
    apply_as(
        &mut c,
        json!({ "type": "beginStream", "frame": "f1", "chunk": "<p>" }),
        &cx,
    )
    .unwrap();
    apply_as(
        &mut c,
        json!({ "type": "appendStream", "frame": "f1", "chunk": "&lt;" }),
        &cx,
    )
    .unwrap();
    assert_eq!(source(&c, "f1"), "<p>&lt;");
}

// CANVAS-AGENT-025

#[test]
fn canvas_agent_025_approval() {
    let mut c = with_frames(&["F"]);
    for n in 0..6 {
        apply(
            &mut c,
            json!({ "type": "updateFrame", "frame": "F", "x": n }),
        );
    }
    assert_eq!(frame(&c, "F").revision, 7);
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "setApproval", "frame": "F", "status": "ready_for_dev", "revision": 6 })
        ),
        "conflict"
    );
    let applied = apply(
        &mut c,
        json!({ "type": "setApproval", "frame": "F", "status": "ready_for_dev", "revision": 7 }),
    );
    assert_eq!(kinds(&applied), ["frame.approval"]);
    let f = frame(&c, "F");
    let approval = f.approval.clone().unwrap();
    assert_eq!(
        (approval.by, approval.via, approval.revision, f.revision),
        (ana(), None, 7, 8)
    );

    let bot = Context::new(agent("a1", "Claude"), 9);
    let err = apply_as(
        &mut c,
        json!({ "type": "setApproval", "frame": "F", "status": "ready_for_dev", "revision": 8 }),
        &bot,
    )
    .unwrap_err();
    assert_eq!(err.code(), "invalid_value");
    apply_as(&mut c, json!({ "type": "setApproval", "frame": "F", "status": "ready_for_dev", "revision": 8, "onBehalfOf": ana() }), &bot).unwrap();
    let approval = frame(&c, "F").approval.unwrap();
    assert_eq!(
        (approval.by.id.as_str(), approval.via.unwrap().id.as_str()),
        ("u1", "a1")
    );

    // A rename and a move keep it; a source edit moves it to needs_review; undo restores it.
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "name": "Renamed", "x": 99 }),
    );
    assert_eq!(
        frame(&c, "F").approval.unwrap().status,
        crate::model::ApprovalStatus::ReadyForDev
    );
    let applied = apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "F", "html": "<p>edit</p>" }),
    );
    assert!(kinds(&applied).contains(&"frame.approval".to_owned()));
    assert_eq!(
        frame(&c, "F").approval.unwrap().status,
        crate::model::ApprovalStatus::NeedsReview
    );
    let undo = c.apply(applied.reverse, &at(10)).unwrap();
    assert_eq!(
        frame(&c, "F").approval.unwrap().status,
        crate::model::ApprovalStatus::ReadyForDev
    );
    c.apply(undo.reverse, &at(11)).unwrap();
    assert_eq!(
        frame(&c, "F").approval.unwrap().status,
        crate::model::ApprovalStatus::NeedsReview
    );
    // A size change drops it too; a draft removes it.
    let revision = frame(&c, "F").revision;
    apply(
        &mut c,
        json!({ "type": "setApproval", "frame": "F", "status": "ready_for_dev", "revision": revision }),
    );
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "F", "width": 100 }),
    );
    assert_eq!(
        frame(&c, "F").approval.unwrap().status,
        crate::model::ApprovalStatus::NeedsReview
    );
    let revision = frame(&c, "F").revision;
    apply(
        &mut c,
        json!({ "type": "setApproval", "frame": "F", "status": "draft", "revision": revision }),
    );
    assert!(frame(&c, "F").approval.is_none());
    // Kept in the file; refused while streaming or locked.
    apply(
        &mut c,
        json!({ "type": "setApproval", "frame": "F", "status": "ready_for_dev", "revision": revision + 1 }),
    );
    let back = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    assert_eq!(
        back.state().frame_read("F").unwrap().approval,
        frame(&c, "F").approval
    );
    apply_as(&mut c, json!({ "type": "beginStream", "frame": "F" }), &bot).unwrap();
    let revision = frame(&c, "F").revision;
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "setApproval", "frame": "F", "status": "draft", "revision": revision })
        ),
        "conflict"
    );
}

// CANVAS-AGENT-026

#[test]
fn canvas_agent_026_shared_style() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!({ "type": "addFrame", "id": "a", "page": "p1", "html": "<p style=\"color:#FFF\">a</p>" }),
    );
    assert!(
        c.state()
            .design_context(&crate::reads::DesignContextQuery::default())
            .shared_style
            .is_none()
    );
    apply(
        &mut c,
        json!([
            { "type": "addFrame", "id": "b", "page": "p1", "html": "<style>p{color:#ffffff;font-family:'Geist',sans-serif}</style>" },
            { "type": "addFrame", "id": "c", "page": "p1", "html": "<style>p{color:#0177d3;font-family:Geist}</style>" },
        ]),
    );
    let context = c
        .state()
        .design_context(&crate::reads::DesignContextQuery::default());
    let style = context.shared_style.unwrap();
    assert_eq!(style.frames, 3);
    assert_eq!(
        serde_json::to_value(&style.colours).unwrap(),
        json!([{ "value": "#ffffff", "frames": 2 }])
    );
    assert_eq!(
        serde_json::to_value(&style.fonts).unwrap(),
        json!([{ "family": "Geist", "frames": 2 }])
    );
    assert_eq!(context.fonts.other, ["Geist"]);
}

// CANVAS-COMMENT

fn commented() -> Canvas {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1", "html": "<p>a</p><button>b</button>", "locked": true }),
    );
    c
}

#[test]
fn canvas_comment_001_threads() {
    let mut c = commented();
    apply(
        &mut c,
        json!({ "type": "addComment", "id": "c1", "anchor": { "kind": "frame", "frame": "f1", "x": 1, "y": 2 }, "text": "first" }),
    );
    apply(
        &mut c,
        json!({ "type": "replyComment", "comment": "c1", "id": "r1", "text": "second" }),
    );
    apply(
        &mut c,
        json!({ "type": "replyComment", "comment": "c1", "id": "r2", "text": "third" }),
    );
    let thread = c.comment("r2").unwrap();
    assert_eq!(thread.thread.id, "c1");
    let texts: Vec<_> = thread
        .thread
        .messages
        .iter()
        .map(|m| m.text.as_str())
        .collect();
    assert_eq!(texts, ["first", "second", "third"]);
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "replyComment", "comment": "c1", "id": "r3", "text": "x".repeat(4001) })
        ),
        "invalid_value"
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "replyComment", "comment": "c1", "id": "r3", "text": "  " })
        ),
        "invalid_value"
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "replyComment", "comment": "c1", "id": "f1", "text": "x" })
        ),
        "duplicate_id"
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "replyComment", "comment": "nope", "id": "r3", "text": "x" })
        ),
        "not_found"
    );
}

#[test]
fn canvas_comment_002_anchors() {
    let mut c = commented();
    let element = |e: &str| json!({ "type": "addComment", "id": "c1", "anchor": { "kind": "element", "frame": "f1", "element": e, "point": { "x": 1, "y": 1 } }, "text": "x" });
    assert_eq!(
        refused(&mut c, element("e2")),
        "invalid_value",
        "the head is a frame anchor"
    );
    assert_eq!(refused(&mut c, element("e99")), "not_found");
    let bad_point = json!({ "type": "addComment", "id": "c1", "anchor": { "kind": "page", "page": "nope", "x": 1, "y": 1 }, "text": "x" });
    assert_eq!(refused(&mut c, bad_point), "not_found");
    apply(&mut c, element("e4"));
    assert!(!c.comment("c1").unwrap().detached);
}

#[test]
fn canvas_comment_003_when_the_anchor_goes() {
    let mut c = commented();
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "locked": false }),
    );
    apply(
        &mut c,
        json!([
            { "type": "addComment", "id": "c1", "anchor": { "kind": "element", "frame": "f1", "element": "e4" }, "text": "x" },
            { "type": "addComment", "id": "c2", "anchor": { "kind": "frame", "frame": "f1", "x": 0, "y": 0 }, "text": "y" },
            { "type": "addComment", "id": "c3", "anchor": { "kind": "page", "page": "p1", "x": 0, "y": 0 }, "text": "z" },
            { "type": "resolveThread", "comment": "c2", "resolved": true },
        ]),
    );
    // A whole-document write that drops the element detaches its thread. Its new div has no
    // id to keep, so the write also says it assigned one (CANVAS-EL-007).
    let applied = apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "f1", "html": "<div>new</div>" }),
    );
    assert_eq!(
        applied
            .issues
            .iter()
            .map(|i| i.code.as_str())
            .collect::<Vec<_>>(),
        ["element_ids_assigned", "comment_anchor_lost"]
    );
    assert!(c.comment("c1").unwrap().detached);
    c.apply(applied.reverse, &at(2)).unwrap();
    assert!(!c.comment("c1").unwrap().detached);

    let before = c
        .state()
        .comments_read(&crate::comments::CommentsQuery::default());
    let applied = apply(&mut c, json!({ "type": "deleteFrame", "frame": "f1" }));
    assert_eq!(
        kinds(&applied),
        ["frame.deleted", "comment.deleted", "comment.deleted"]
    );
    assert_eq!(c.state().comments.len(), 1);
    c.apply(applied.reverse, &at(3)).unwrap();
    assert_eq!(
        c.state()
            .comments_read(&crate::comments::CommentsQuery::default()),
        before
    );
}

#[test]
fn canvas_comment_004_operations() {
    let mut c = commented();
    let revision = frame(&c, "f1").revision;
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "addComment", "id": "c1", "anchor": { "kind": "element", "frame": "f1", "element": "e5" }, "text": "Too small" }),
    );
    assert_eq!(kinds(&applied), ["comment.created"]);
    assert_eq!(applied.changes[0].id.as_deref(), Some("c1"));
    assert_eq!(
        frame(&c, "f1").revision,
        revision,
        "comments move no frame revision"
    );
    verify_reverse(
        &mut c,
        json!({ "type": "resolveThread", "comment": "c1", "resolved": true }),
    );
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "replyComment", "comment": "c1", "id": "r1", "text": "ok" }),
    );
    assert_eq!(kinds(&applied), ["comment.changed", "comment.reopened"]);
    let applied = apply(
        &mut c,
        json!({ "type": "resolveThread", "comment": "c1", "resolved": false }),
    );
    assert!(applied.changes.is_empty());
    verify_reverse(
        &mut c,
        json!({ "type": "editComment", "comment": "r1", "text": "edited" }),
    );
    let applied = apply(
        &mut c,
        json!({ "type": "editComment", "comment": "r1", "text": "edited" }),
    );
    assert_eq!(
        c.comment("r1").unwrap().thread.messages[1].edited_at,
        Some(1000)
    );
    assert!(applied.changes.is_empty());
    verify_reverse(
        &mut c,
        json!({ "type": "moveComment", "comment": "c1", "anchor": { "kind": "page", "page": "p1", "x": 5, "y": 5 } }),
    );
    verify_reverse(&mut c, json!({ "type": "deleteComment", "comment": "r1" }));
    apply(
        &mut c,
        json!({ "type": "replyComment", "comment": "c1", "id": "r2", "text": "again" }),
    );
    let applied = verify_reverse(&mut c, json!({ "type": "deleteComment", "comment": "c1" }));
    assert_eq!(kinds(&applied), ["comment.deleted"]);
    assert_eq!(c.comment("r2").unwrap_err().code(), "not_found");
}

#[test]
fn canvas_comment_005_reads() {
    let mut c = commented();
    apply(
        &mut c,
        json!([
            { "type": "addPage", "id": "p2" },
            { "type": "addComment", "id": "c1", "anchor": { "kind": "element", "frame": "f1", "element": "e4" }, "text": "x" },
            { "type": "addComment", "id": "c2", "anchor": { "kind": "frame", "frame": "f1", "x": 0, "y": 0 }, "text": "y" },
            { "type": "addComment", "id": "c3", "anchor": { "kind": "page", "page": "p1", "x": 0, "y": 0 }, "text": "z" },
            { "type": "addComment", "id": "c4", "anchor": { "kind": "page", "page": "p2", "x": 0, "y": 0 }, "text": "w" },
            { "type": "resolveThread", "comment": "c2", "resolved": true },
        ]),
    );
    let query = crate::comments::CommentsQuery {
        page: Some("p1".into()),
        frame: None,
        status: Some(crate::comments::StatusFilter::Active),
    };
    let ids: Vec<String> = c
        .state()
        .comments_read(&query)
        .into_iter()
        .map(|t| t.thread.id)
        .collect();
    assert_eq!(ids, ["c1", "c3"]);
    let counts = c.state().comment_counts();
    assert_eq!(
        (
            counts["p1"].active,
            counts["p1"].resolved,
            counts["p2"].active
        ),
        (2, 1, 1)
    );
    let view = serde_json::to_value(c.comment("c2").unwrap()).unwrap();
    assert_eq!(view["page"], "p1");
    assert_eq!(view["resolvedBy"]["id"], "u1");
}

#[test]
fn canvas_comment_006_in_the_file() {
    let mut c = commented();
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "locked": false }),
    );
    apply(
        &mut c,
        json!([
            { "type": "addComment", "id": "c1", "anchor": { "kind": "element", "frame": "f1", "element": "e4", "point": { "x": 1.5, "y": 2 }, "origin": { "x": 0, "y": 0 } }, "text": "x" },
            { "type": "addComment", "id": "c2", "anchor": { "kind": "frame", "frame": "f1", "x": 0, "y": 0 }, "text": "y" },
            { "type": "resolveThread", "comment": "c2", "resolved": true },
            { "type": "addComment", "id": "c3", "anchor": { "kind": "page", "page": "p1", "x": 0, "y": 0 }, "text": "z" },
            { "type": "setDocument", "frame": "f1", "html": "<div>gone</div>" },
        ]),
    );
    let back = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    let query = crate::comments::CommentsQuery::default();
    assert_eq!(
        back.state().comments_read(&query),
        c.state().comments_read(&query)
    );
    assert!(back.comment("c1").unwrap().detached);
    assert!(!c.to_json(true).unwrap().contains("detached"));
}

// CANVAS-LINK

#[test]
fn canvas_link_003_link_records() {
    let mut c = with_frames(&["f1"]);
    let link = json!({ "id": "l1", "reference": { "file": "w1", "part": "s1", "at": { "range": "B4" }, "shown": "Summary!B4" }, "shown": "Summary!B4" });
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "restoreLink", "link": "l1", "state": link }),
    );
    assert_eq!(kinds(&applied), ["link.created"]);
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "refreshLink", "link": "l1", "cached": { "type": "value", "value": 1200 }, "checked": 5, "shown": "$1,200.00" }),
    );
    assert_eq!(kinds(&applied), ["link.changed"]);
    let applied = apply(
        &mut c,
        json!({ "type": "refreshLink", "link": "l1", "cached": { "type": "value", "value": 1200 }, "checked": 6, "shown": "$1,200.00" }),
    );
    assert!(
        applied.changes.is_empty(),
        "the same value again changes nothing"
    );
    verify_reverse(
        &mut c,
        json!({ "type": "setLink", "link": "l1", "reference": { "file": "w1", "part": "s1", "at": { "range": "C4" }, "shown": "Summary!C4" } }),
    );
    assert!(c.state().links[0].cached.is_none());
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "setLink", "link": "nope", "reference": {} })
        ),
        "not_found"
    );
    assert_eq!(c.state().links_read(None).len(), 1);
    assert!(c.state().links_read(Some("f1")).is_empty());
}

#[test]
fn canvas_link_006_anchors() {
    let mut c = commented();
    let revision = frame(&c, "f1").revision;
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "addAnchor", "id": "an1", "frame": "f1", "element": "e4" }),
    );
    assert_eq!(kinds(&applied), ["anchor.created"]);
    assert_eq!(c.anchors()[0].name, "_Ref1");
    assert_eq!(frame(&c, "f1").revision, revision);
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "addAnchor", "id": "an2", "frame": "f1", "element": "e4" })
        ),
        "invalid_value"
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "addAnchor", "id": "an2", "frame": "f1", "element": "e1" })
        ),
        "invalid_value"
    );
    apply(
        &mut c,
        json!({ "type": "addAnchor", "id": "an2", "frame": "f1", "element": "e5", "name": "Hero" }),
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "renameAnchor", "anchor": "an1", "name": "hero" })
        ),
        "duplicate_name"
    );
    verify_reverse(
        &mut c,
        json!({ "type": "renameAnchor", "anchor": "an1", "name": "Title" }),
    );
    verify_reverse(&mut c, json!({ "type": "removeAnchor", "anchor": "an1" }));
    let back = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    assert_eq!(back.anchors(), c.anchors());
}

// CANVAS-TOKEN and CANVAS-COMP, as the canvas wires them (phase 2a).

fn token(id: &str, name: &str, value: &str) -> Value {
    json!({ "type": "createToken", "id": id, "name": name, "kind": "color", "value": value })
}

#[test]
fn canvas_token_007_a_rename_reaches_every_frame_and_reverses() {
    let mut c = Canvas::new();
    apply(&mut c, token("t1", "--brand", "#0055ff"));
    apply(
        &mut c,
        json!([
            { "type": "addFrame", "id": "f1", "page": "p1",
              "html": "<div style=\"color: var(--brand)\">A</div>" },
            { "type": "addFrame", "id": "f2", "page": "p1", "locked": true,
              "html": "<p style=\"background: var(--brand)\">B</p>" },
            { "type": "addFrame", "id": "f3", "page": "p1", "html": "<p>C</p>" }
        ]),
    );
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "setToken", "token": "t1", "name": "--primary" }),
    );
    assert!(source(&c, "f1").contains("var(--primary)"));
    assert!(
        source(&c, "f2").contains("var(--primary)"),
        "locked frames too"
    );
    assert_eq!(source(&c, "f3"), "<p>C</p>");
    let frames: Vec<_> = applied
        .changes
        .iter()
        .filter(|ch| ch.cause == Some(Cause::Token))
        .filter_map(|ch| ch.frame.clone())
        .collect();
    assert_eq!(frames, ["f1", "f2"]);
    assert_eq!(kinds(&applied)[0], "token.renamed");
    assert_eq!(
        c.state().tokens.resolve("--primary", None).as_deref(),
        Some("#0055ff")
    );
}

#[test]
fn canvas_token_007_rename_carries_through_component_definitions() {
    let mut c = Canvas::new();
    apply(&mut c, token("t1", "--brand", "#0055ff"));
    c.set_libraries(vec![library(
        "lib",
        1,
        "<button class=\"b\">Go</button>",
        ".b { color: var(--brand) }",
    )]);
    apply(
        &mut c,
        json!({ "type": "importComponents", "source": { "workbook": "w2", "tab": "lib" },
                "components": [snapshot(1, "<button class=\"b\">Go</button>",
                    ".b { color: var(--brand) }")],
                "mains": { "c1": { "frame": "m1", "page": "comp" } } }),
    );
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "setToken", "token": "t1", "name": "--primary" }),
    );
    let def = c.state().components.get("c1").unwrap();
    assert!(def.css.contains("var(--primary)"));
    assert!(kinds(&applied).contains(&"component.changed".to_owned()));
}

#[test]
fn canvas_token_015_unknown_tokens_are_issues() {
    let mut c = Canvas::new();
    apply(&mut c, token("t1", "--brand", "#0055ff"));
    let applied = apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1",
                "html": "<p style=\"color: var(--brand); margin: var(--nope)\">x</p>" }),
    );
    let codes: Vec<_> = applied.issues.iter().map(|i| i.code.as_str()).collect();
    assert_eq!(codes, ["unknown_token"]);
    assert_eq!(applied.issues[0].frame.as_deref(), Some("f1"));
}

#[test]
fn canvas_token_001_ids_are_unique_across_the_canvas() {
    let mut c = with_frames(&["f1"]);
    assert_eq!(
        refused(&mut c, token("f1", "--brand", "#000")),
        "duplicate_id"
    );
    apply(&mut c, token("t1", "--brand", "#000"));
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "addFrame", "id": "t1", "page": "p1" })
        ),
        "duplicate_id"
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "createTheme", "id": "t1", "name": "dark" })
        ),
        "duplicate_id"
    );
}

#[test]
fn canvas_token_004_themes_round_trip_and_reverse() {
    let mut c = Canvas::new();
    apply(&mut c, token("t1", "--surface", "#fff"));
    let applied = verify_reverse(
        &mut c,
        json!([
            { "type": "createTheme", "id": "th1", "name": "dark" },
            { "type": "setToken", "token": "t1", "themes": { "th1": "#111" } }
        ]),
    );
    assert_eq!(kinds(&applied), ["theme.changed", "token.changed"]);
    assert_eq!(
        c.state()
            .tokens
            .resolve("--surface", Some("dark"))
            .as_deref(),
        Some("#111")
    );
    let again = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    assert_eq!(design(&again), design(&c));
    assert_eq!(again.state().token_themes()[0].name, "dark");
    apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1", "html": "<p>x</p>" }),
    );
    let set = verify_reverse(
        &mut c,
        json!({ "type": "setTheme", "frame": "f1", "theme": "th1" }),
    );
    assert_eq!(kinds(&set), ["frame.html"]);
    assert_eq!(c.state().frame_theme("f1").unwrap().as_deref(), Some("th1"));
}

#[test]
fn canvas_token_008_token_block_of_a_frame() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            token("t1", "--brand", "#0055ff"),
            token("t2", "--unused", "#123456"),
            { "type": "addFrame", "id": "f1", "page": "p1",
              "html": "<p style=\"color: var(--brand)\">x</p>" },
            { "type": "addFrame", "id": "f2", "page": "p1", "html": "<p>y</p>" }
        ]),
    );
    let block = c.state().token_block("f1").unwrap().unwrap();
    assert!(block.contains("--brand"));
    assert!(!block.contains("--unused"));
    assert_eq!(c.state().token_block("f2").unwrap(), None);
    let usage = c.state().token_usage("--brand");
    assert_eq!(usage.frames.len(), 1);
    assert_eq!(usage.frames[0].frame, "f1");
}

fn snapshot(version: u32, template: &str, css: &str) -> Value {
    json!({ "id": "c1", "name": "Button", "description": "", "template": template,
            "css": css, "rawCss": css, "head": [], "props": [], "slots": [], "code": null,
            "version": version, "nested": [] })
}

fn library(tab: &str, version: u32, template: &str, css: &str) -> crate::components::Library {
    serde_json::from_value(json!({
        "tab": tab, "name": "Kit",
        "publication": { "version": version, "published": { "by": "Bo", "at": 1.0 },
            "components": [snapshot(version, template, css)], "tokens": [], "assets": [] }
    }))
    .unwrap()
}

#[test]
fn canvas_comp_029_using_and_pulling_a_library_component() {
    let mut c = Canvas::new();
    c.set_libraries(vec![library("lib", 1, "<button>Go</button>", "")]);
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "useLibraryComponent", "library": "lib", "component": "c1" }),
    );
    assert_eq!(kinds(&applied), ["component.created"]);
    assert_eq!(
        c.state().frames_in_order().count(),
        0,
        "a linked definition has no main"
    );
    let links = c.state().components.library_links();
    assert_eq!(links.len(), 1);
    assert!(c.state().library_updates().is_empty());
    c.set_libraries(vec![library("lib", 2, "<button>Go now</button>", "")]);
    assert_eq!(c.state().library_updates().len(), 1);
    verify_reverse(&mut c, json!({ "type": "pullLibrary", "library": "lib" }));
    assert_eq!(
        c.state().components.get("c1").unwrap().template,
        "<button data-uo-part=\"k1\">Go now</button>",
        "a pulled template is keyed"
    );
    assert!(c.state().library_updates().is_empty());
    c.set_libraries(Vec::new());
    assert_eq!(
        c.state().library_updates().len(),
        1,
        "a missing library is listed"
    );
}

#[test]
fn canvas_comp_028_publishing_and_unpublishing() {
    let mut c = Canvas::new();
    c.set_libraries(vec![library("lib", 1, "<b>x</b>", "")]);
    apply(
        &mut c,
        json!({ "type": "importComponents", "source": { "workbook": "w2", "tab": "lib" },
                "components": [snapshot(1, "<b>x</b>", "")],
                "mains": { "c1": { "frame": "m1", "page": "comp" } } }),
    );
    assert_eq!(c.state().publish_preview(None).len(), 1);
    let applied = verify_reverse(&mut c, json!({ "type": "publishLibrary" }));
    assert!(!applied.changes.is_empty());
    let version = c.state().components.publication.as_ref().unwrap().version;
    let again = apply(&mut c, json!({ "type": "publishLibrary" }));
    assert!(
        again.changes.is_empty(),
        "publishing nothing new changes nothing"
    );
    assert_eq!(
        c.state().components.publication.as_ref().unwrap().version,
        version
    );
    verify_reverse(&mut c, json!({ "type": "unpublishLibrary" }));
    assert!(c.state().components.publication.is_none());
    let reopened = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    assert_eq!(design(&reopened), design(&c));
}

#[test]
fn canvas_comp_031_import_writes_a_main() {
    let mut c = Canvas::new();
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "importComponents", "source": { "workbook": "w2", "tab": "lib" },
                "components": [snapshot(1, "<button class=\"b\">Go</button>", ".b{}")],
                "mains": { "c1": { "frame": "m1", "page": "comp" } } }),
    );
    assert!(kinds(&applied).contains(&"component.created".to_owned()));
    let page = c.state().page("comp").unwrap();
    assert_eq!(page.page.name, "Components");
    assert!(source(&c, "m1").contains("data-uo-component=\"c1\""));
    let def = c.state().components.get("c1").unwrap();
    assert_eq!(def.main.as_ref().unwrap().frame, "m1");
    let catalog = c
        .state()
        .components_read(&crate::design::ComponentsQuery::default());
    assert_eq!(catalog.len(), 1);
    assert_eq!(catalog[0].use_tag, "<uo-use component=\"Button\"></uo-use>");
    assert_eq!(
        c.state()
            .components_read(&crate::design::ComponentsQuery {
                query: Some("nothing".into()),
                status: None,
            })
            .len(),
        0
    );
}

#[test]
fn canvas_comp_019_definition_operations_and_reverses() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!({ "type": "importComponents", "source": { "workbook": "w2", "tab": "lib" },
                "components": [snapshot(1, "<b>x</b>", "")],
                "mains": { "c1": { "frame": "m1", "page": "comp" } } }),
    );
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "updateComponent", "component": "c1", "description": "Primary" }),
    );
    assert_eq!(kinds(&applied), ["component.changed"]);
    verify_reverse(
        &mut c,
        json!({ "type": "deleteComponent", "component": "c1" }),
    );
    assert!(c.state().components.get("c1").unwrap().is_deleted());
    verify_reverse(
        &mut c,
        json!({ "type": "restoreComponent", "component": "c1" }),
    );
    assert!(!c.state().components.get("c1").unwrap().is_deleted());
    assert!(c.state().component_revisions("c1", false).is_ok());
    let inserted = verify_reverse(
        &mut c,
        json!({ "type": "insertInstance", "frame": "m1", "component": "c1" }),
    );
    assert_eq!(kinds(&inserted), ["frame.html"]);
    assert!(source(&c, "m1").contains("data-uo-instance"));
}

#[test]
fn canvas_proto_009_flow_start_and_prototype_read() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "addFrame", "id": "f1", "page": "p1",
              "html": "<button id=\"go\" data-uo-on=\"click\" data-uo-action=\"navigate:f2\">Go</button>" },
            { "type": "addFrame", "id": "f2", "page": "p1", "html": "<p>Two</p>" }
        ]),
    );
    let start = serde_json::to_value(c.state().flow_start_read("p1").unwrap()).unwrap();
    assert_eq!(start["frame"], "f1");
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "setFlowStart", "page": "p1", "frame": "f2" }),
    );
    assert_eq!(kinds(&applied), ["flow.changed"]);
    let proto = serde_json::to_value(c.state().prototype_read()).unwrap();
    assert_eq!(proto["interactions"].as_array().unwrap().len(), 1);
    assert_eq!(proto["interactions"][0]["label"], "#go");
    assert_eq!(proto["interactions"][0]["target"], "f2");
    let element = proto["interactions"][0]["element"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        c.state().interactions_read("f1", &element).unwrap().len(),
        1
    );
}

// Internal reverse operations from outside (CANVAS-AGENT-002): refused, never a panic.

#[test]
fn canvas_agent_002_malformed_internal_operations_are_refused() {
    let base = with_frames(&["f1"]);
    let bad = [
        json!({ "type": "restoreSource", "frame": "f1", "edits": [{ "offset": 99_999, "length": 5, "text": "x" }], "expect": ["x"], "ids": [], "cause": "token" }),
        json!({ "type": "restoreSource", "frame": "f1", "edits": [{ "offset": 0, "length": 0, "text": "x" }], "expect": [], "ids": [], "cause": "token" }),
        json!({ "type": "restoreSource", "frame": "f1", "edits": [{ "offset": 0, "length": 0, "text": "x" }], "expect": [""], "ids": [[0, 4_294_967_295u64]], "cause": "token" }),
        json!({ "type": "restoreSource", "frame": "f1", "edits": [], "expect": [], "ids": [], "cause": "stream" }),
        json!({ "type": "restoreSource", "frame": "nope", "edits": [], "expect": [], "ids": [], "cause": "token" }),
        json!({ "type": "truncateSource", "frame": "f1", "chunk": "zzz" }),
        json!({ "type": "truncateSource", "frame": "nope", "chunk": "zzz" }),
        json!({ "type": "renameInFrame", "frame": "nope", "rename": { "kind": "token", "from": "--a", "to": "--b" } }),
        json!({ "type": "restoreHtml", "frame": "f1", "edits": [{ "offset": 3, "length": 99_999, "text": "" }], "ids": [] }),
        json!({ "type": "restoreHtml", "frame": "f1", "edits": [], "ids": [[1, 4_294_967_295u64]] }),
        json!({ "type": "restoreHtml", "frame": "f1", "edits": [], "ids": [[4_294_967_295u64, 2]] }),
        json!({ "type": "restoreComments", "threads": [{ "id": "t", "anchor": { "kind": "page", "page": "p1", "x": 0, "y": 0 }, "resolved": false, "messages": [] }] }),
        json!({ "type": "putMessage", "comment": "nope", "index": 99, "message": { "id": "m", "author": { "id": "u1", "kind": "person", "name": "Ana" }, "text": "x", "at": 1 } }),
        json!({ "type": "restoreResolution", "comment": "nope", "resolved": true }),
        json!({ "type": "restoreLink", "link": "l1", "state": { "id": "l2", "reference": {}, "shown": "" } }),
        json!({ "type": "restoreAnchor", "anchor": { "id": "", "frame": "f1", "element": "e1", "name": "" }, "index": 99 }),
        json!({ "type": "restoreApproval", "frame": "nope", "approval": null }),
        json!({ "type": "putComponent", "component": "c1", "value": null, "index": 4_294_967_295u64 }),
        json!({ "type": "restoreTheme", "theme": "", "value": null }),
        json!({ "type": "restoreTokens", "tokens": [{ "token": "t", "value": null }] }),
        json!({ "type": "restoreFrame", "frame": { "id": "f9", "page": "nope", "name": "x", "x": 0, "y": 0, "width": 1, "height": 1, "html": "" }, "index": 0 }),
    ];
    for op in bad {
        let mut c = base.clone();
        let routed = Op::route(op.clone());
        let Ok(routed) = routed else {
            continue;
        };
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            c.apply(vec![routed], &at(1000)).map(|_| ())
        }))
        .unwrap_or_else(|_| panic!("{op} panicked"));
        if let Err(e) = result {
            let codes = [
                "invalid_value",
                "not_found",
                "conflict",
                "duplicate_id",
                "locked",
            ];
            assert!(codes.contains(&e.code()), "{op}: {}", e.code());
        }
    }
}

#[test]
fn canvas_model_002_a_file_outside_the_limits_is_refused() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!({ "type": "addFrame", "id": "f1", "page": "p1", "html": "<p>a</p>" }),
    );
    apply(&mut c, json!({ "type": "saveVersion", "frame": "f1" }));
    apply(
        &mut c,
        json!([
            { "type": "addComment", "id": "c1", "anchor": { "kind": "page", "page": "p1", "x": 0, "y": 0 }, "text": "Hi" },
            { "type": "addComment", "id": "c2", "anchor": { "kind": "element", "frame": "f1", "element": "e4" }, "text": "On a" },
        ]),
    );
    let file: Value = serde_json::from_str(&c.to_json(true).unwrap()).unwrap();
    let refused = |change: &dyn Fn(&mut Value)| {
        let mut f = file.clone();
        change(&mut f);
        Canvas::from_json(&f.to_string(), None)
            .unwrap_err()
            .code()
            .to_owned()
    };
    assert_eq!(
        refused(&|f| f["frames"][0]["versions"][0]["id"] = json!("v7")),
        "invalid_file"
    );
    assert_eq!(
        refused(&|f| f["frames"][0]["versions"][0]["width"] = json!(0)),
        "invalid_file"
    );
    assert_eq!(
        refused(&|f| f["comments"][0]["messages"][0]["text"] = json!("x".repeat(20_000))),
        "invalid_file"
    );
    assert_eq!(
        refused(&|f| f["comments"][1]["anchor"]["element"] = json!("e0x")),
        "invalid_file"
    );
    // Eleven versions of near the source limit pass 30,000,000 bytes together.
    let big = format!("<p>{}</p>", "x".repeat(2_900_000));
    assert_eq!(
        refused(&|f| {
            let frame = &mut f["frames"][0];
            let one = frame["versions"][0].clone();
            frame["versions"] = (1..=11)
                .map(|n| {
                    let mut v = one.clone();
                    v["id"] = json!(format!("v{n}"));
                    v["html"] = json!(big);
                    v
                })
                .collect();
            frame["nextVersion"] = json!(12);
        }),
        "invalid_file"
    );
    // A key this engine would not write back is not kept silently.
    assert_eq!(
        refused(&|f| f["frames"][0]["extra"] = json!(1)),
        "invalid_file"
    );
    assert_eq!(
        Canvas::from_json(&file.to_string(), None)
            .unwrap()
            .to_json(true)
            .unwrap(),
        c.to_json(true).unwrap()
    );
}

#[test]
fn canvas_agent_019_a_stream_without_its_document_is_refused() {
    let mut c = with_frames(&["f1"]);
    apply(
        &mut c,
        json!({ "type": "beginStream", "frame": "f1", "chunk": "<p>a</p>" }),
    );
    let mut copy = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    let err = copy
        .apply(
            vec![
                Op::route(json!({ "type": "appendStream", "frame": "f1", "chunk": "<p>b</p>" }))
                    .unwrap(),
            ],
            &at(5),
        )
        .unwrap_err();
    assert_eq!(err.code(), "no_stream");
}

#[test]
fn canvas_agent_004_every_reverse_is_guarded() {
    // `restoreHtml` is the engine's own: no caller reaches it.
    let err = Op::route(json!({ "type": "restoreHtml", "frame": "f1", "edits": [], "ids": [] }))
        .unwrap_err();
    assert_eq!(err.code(), "invalid_value");
    let unguarded = Op::Html(crate::html::ElementOp::RestoreHtml {
        frame: "f1".into(),
        edits: Vec::new(),
        ids: Vec::new(),
    });
    assert!(guarded(&[unguarded]).is_err());
    assert!(guarded(&[Op::set_document("f1", "<p>a</p>", None)]).is_err());

    let mut c = Canvas::new();
    let mut reverses = Vec::new();
    let mut run = |c: &mut Canvas, value: Value| {
        let applied = apply(c, value);
        reverses.push(applied.reverse.clone());
        reverses.extend(applied.stream_reverse);
    };
    run(
        &mut c,
        json!([
            { "type": "createToken", "id": "t1", "name": "--brand", "kind": "color", "value": "#0055ff" },
            { "type": "addFrame", "id": "f1", "page": "p1", "html": "<div style=\"color: var(--brand)\"><p>a</p></div>" },
            { "type": "addFrame", "id": "f2", "page": "p1", "html": "<p>x</p>" },
            { "type": "addFrame", "id": "f3", "page": "p1", "html": "<p>z</p>" },
        ]),
    );
    run(
        &mut c,
        json!({ "type": "setAttribute", "frame": "f1", "element": "e5", "name": "title", "value": "t" }),
    );
    run(
        &mut c,
        json!({ "type": "insertElements", "frame": "f1", "to": { "element": "e4", "place": "last" }, "html": "<span>b</span>" }),
    );
    run(
        &mut c,
        json!({ "type": "setDocument", "frame": "f2", "html": "<h1>y</h1>" }),
    );
    run(&mut c, json!({ "type": "saveVersion", "frame": "f1" }));
    run(
        &mut c,
        json!({ "type": "setToken", "token": "t1", "name": "--ink" }),
    );
    run(
        &mut c,
        json!({ "type": "restoreVersion", "frame": "f1", "version": "v1" }),
    );
    run(
        &mut c,
        json!({ "type": "linkElement", "frame": "f3", "element": "e4", "link": "l1", "reference": { "file": "w1", "part": "s1", "at": { "range": "B4" }, "shown": "Summary!B4" } }),
    );
    run(
        &mut c,
        json!({ "type": "refreshLink", "link": "l1", "cached": { "type": "text", "paragraphs": [{ "text": "new" }] }, "checked": 5 }),
    );
    run(
        &mut c,
        json!({ "type": "beginStream", "frame": "f2", "chunk": "<p>s</p>" }),
    );
    run(&mut c, json!({ "type": "endStream", "frame": "f2" }));
    // Component and token operations, on a canvas with an instance.
    let mut k = chip_canvas();
    let mut undo = Vec::new();
    for value in [
        json!({ "type": "setStyle", "frame": "F", "element": "e6", "styles": { "color": "red" } }),
        json!({ "type": "changeInstances", "frame": "F", "changes": [{ "instance": "e5", "props": { "label": "Hi" } }] }),
        json!({ "type": "updateComponent", "component": "chip", "css": ".chip { padding: 4px }" }),
        json!({ "type": "updateComponent", "component": "chip", "description": "A chip" }),
        json!({ "type": "insertInstance", "frame": "F", "component": "chip" }),
        json!({ "type": "insertElements", "frame": "F", "to": { "element": "e4", "place": "last" }, "html": "<uo-use component=\"Chip\" />" }),
        json!([
            { "type": "createToken", "id": "t1", "name": "--brand", "kind": "color", "value": "#0055ff" },
            { "type": "createTheme", "id": "th1", "name": "dark" },
            { "type": "setStyle", "frame": "F", "element": "e4", "styles": { "color": "var(--brand)" } },
        ]),
        json!({ "type": "setToken", "token": "t1", "value": "#111111" }),
        json!({ "type": "setToken", "token": "t1", "name": "--ink" }),
        json!({ "type": "setToken", "token": "t1", "themes": { "th1": "#222222" } }),
        json!({ "type": "setTheme", "frame": "F", "theme": "th1" }),
        json!({ "type": "renameTheme", "theme": "th1", "name": "night" }),
        json!({ "type": "createComponent", "id": "card", "name": "Card", "from": { "frame": "F", "element": "e4" } }),
        json!({ "type": "detachAllInstances", "component": "chip" }),
        json!({ "type": "deleteComponent", "component": "card" }),
        json!({ "type": "deleteTheme", "theme": "th1" }),
        json!({ "type": "deleteToken", "token": "t1" }),
    ] {
        let before = k.to_json(true).unwrap();
        let applied = apply(&mut k, value.clone());
        guarded(&applied.reverse).unwrap_or_else(|e| panic!("{value}: {e}"));
        reverses.push(applied.reverse.clone());
        undo.push((value, before, applied.reverse));
    }
    // Undone newest first, each lands: the reverses are guarded and still exact.
    for (value, before, reverse) in undo.into_iter().rev() {
        k.apply(reverse, &at(1500))
            .unwrap_or_else(|e| panic!("undoing {value}: {e:?}"));
        assert_eq!(
            design_of(&k.to_json(true).unwrap()),
            design_of(&before),
            "undoing {value}"
        );
    }
    for ops in &reverses {
        guarded(ops).unwrap();
    }
    let kinds: std::collections::BTreeSet<String> =
        reverses.iter().flatten().map(Op::kind).collect();
    for kind in [
        "restoreRegion",
        "restoreAttributes",
        "restoreSource",
        "setDocument",
        "putComponent",
        "restoreTokens",
    ] {
        assert!(kinds.contains(kind), "{kind} in {kinds:?}");
    }
}

#[cfg(test)]
fn chip_canvas() -> Canvas {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "importComponents", "source": { "workbook": "Kit", "tab": "UI" },
              "components": [{ "id": "chip", "name": "Chip", "description": "",
                "template": "<span class=\"chip\" data-uo-part=\"k1\"><b data-uo-part=\"k2\" data-uo-prop=\"label\">Chip</b></span>",
                "css": ".chip { padding: 2px }", "rawCss": ".chip { padding: 2px }", "head": [],
                "props": [{ "name": "label", "kind": "text" }], "slots": [], "code": null,
                "version": 1, "nested": [] }],
              "mains": { "chip": { "frame": "m-chip", "page": "comp" } } },
            { "type": "addFrame", "id": "F", "page": "p1", "html": "<main></main>" },
            { "type": "insertInstance", "frame": "F", "component": "chip" }
        ]),
    );
    c
}

#[test]
fn canvas_comp_011_instance_edit_becomes_an_override_in_the_batch() {
    let mut c = chip_canvas();
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "setStyle", "frame": "F", "element": "e6", "styles": { "color": "red" } }),
    );
    assert_eq!(kinds(&applied), ["frame.html"]);
    assert!(source(&c, "F").contains("data-uo-overrides="));
    assert!(
        !c.state()
            .components
            .get("chip")
            .unwrap()
            .template
            .contains("color")
    );
}

/// The first element of a frame a selector matches.
fn first(c: &Canvas, frame: &str, selector: &str) -> String {
    c.state()
        .select(frame, selector, &crate::elements::SelectOptions::default())
        .unwrap()
        .value
        .elements[0]
        .clone()
}

#[test]
fn canvas_proto_008_an_interaction_on_a_main_reaches_its_instances() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "addFrame", "id": "A", "page": "p1", "html": "<button class=\"b\">Go</button>" },
            { "type": "addFrame", "id": "B", "page": "p1", "x": 900, "html": "<main></main>" },
            { "type": "addFrame", "id": "T", "page": "p1", "x": 1800 }
        ]),
    );
    let main = first(&c, "A", ".b");
    apply(
        &mut c,
        json!([
            { "type": "createComponent", "id": "go", "name": "Go", "from": { "frame": "A", "element": main } },
            { "type": "insertInstance", "frame": "A", "component": "go" },
            { "type": "insertInstance", "frame": "B", "component": "go" }
        ]),
    );
    let main = first(&c, "A", "[data-uo-component]");
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "addInteraction", "frame": "A", "element": main,
                "interaction": { "trigger": "click", "action": "navigate", "target": "T" } }),
    );
    assert!(
        kinds(&applied).contains(&"component.changed".to_owned()),
        "{:?}",
        kinds(&applied)
    );
    let template = &c.state().components.get("go").unwrap().template;
    assert!(
        template.contains("data-uo-action=\"navigate:T\""),
        "{template}"
    );
    for frame in ["A", "B"] {
        let html = source(&c, frame);
        let instance = html
            .split("<button")
            .find(|b| b.contains("data-uo-instance"))
            .unwrap_or_default();
        assert!(
            instance.contains("data-uo-action=\"navigate:T\""),
            "{frame}: {html}"
        );
    }
}

#[test]
fn canvas_proto_008_an_interaction_inside_an_instance_is_its_override() {
    let mut c = chip_canvas();
    let root = first(&c, "F", "[data-uo-instance]");
    verify_reverse(
        &mut c,
        json!({ "type": "addInteraction", "frame": "F", "element": root,
                "interaction": { "trigger": "click", "action": "back" } }),
    );
    let html = source(&c, "F");
    assert!(html.contains("data-uo-overrides="), "{html}");
    assert!(html.contains("data-uo-action=\"back\""), "{html}");
    assert!(
        !c.state()
            .components
            .get("chip")
            .unwrap()
            .template
            .contains("data-uo-on")
    );
}

#[test]
fn canvas_comp_027_a_use_written_is_undone_exactly() {
    let mut c = chip_canvas();
    let before = source(&c, "F");
    let applied = apply(
        &mut c,
        json!({ "type": "insertElements", "frame": "F", "to": { "element": "e4", "place": "last" },
                "html": "<uo-use component=\"Chip\" />" }),
    );
    assert_eq!(source(&c, "F").matches("data-uo-instance").count(), 2);
    c.apply(applied.reverse, &at(1001)).unwrap();
    assert_eq!(source(&c, "F"), before);
}

#[test]
fn canvas_comp_022_detached_stylesheet_swept_with_its_last_element() {
    let mut c = chip_canvas();
    apply(
        &mut c,
        json!({ "type": "detachAllInstances", "component": "chip" }),
    );
    assert!(source(&c, "F").contains("data-uo-detached-css"));
    let applied = verify_reverse(
        &mut c,
        json!({ "type": "removeElements", "frame": "F", "elements": ["e5"] }),
    );
    assert!(kinds(&applied).contains(&"component.changed".to_owned()));
    assert!(!source(&c, "F").contains("data-uo-detached-css"));
}

// CANVAS-AGENT-021: undo is never refused for data the frame held.

/// A frame opened from a file with a base64 font in a style element and a data URI image.
fn held_data_canvas() -> (Canvas, String) {
    let font = format!("data:font/woff2;base64,{}", "d09GMgABAAAA".repeat(500));
    let image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!({ "type": "addFrame", "id": "F", "page": "p1", "html": "<style>@font-face{font-family:A;src:url(FONT)}</style><p>x</p><img src=\"IMAGE\">" }),
    );
    let json = c
        .to_json(true)
        .unwrap()
        .replace("FONT", &font)
        .replace("IMAGE", image);
    let c = Canvas::from_json(&json, None).unwrap();
    let src = source(&c, "F");
    assert!(src.contains(&font) && src.contains(image));
    (c, src)
}

#[test]
fn canvas_agent_021_undo_puts_back_held_data() {
    // The style element (e3) and the image (e6): removed, then undone byte for byte.
    for element in ["e3", "e6"] {
        let (mut c, src) = held_data_canvas();
        let removed = apply(
            &mut c,
            json!({ "type": "removeElements", "frame": "F", "elements": [element] }),
        );
        assert_ne!(source(&c, "F"), src);
        c.apply(removed.reverse, &at(2000)).unwrap();
        assert_eq!(source(&c, "F"), src, "{element}");
    }
    // A whole-document write, and the frame's deletion.
    for batch in [
        json!({ "type": "setDocument", "frame": "F", "html": "<p>y</p>" }),
        json!({ "type": "deleteFrame", "frame": "F" }),
    ] {
        let (mut c, src) = held_data_canvas();
        let done = apply(&mut c, batch.clone());
        c.apply(done.reverse, &at(2000)).unwrap();
        assert_eq!(source(&c, "F"), src, "{batch}");
    }
    // Nothing of it is in the file: a reload starts with none retired.
    let (mut c, _) = held_data_canvas();
    let removed = apply(
        &mut c,
        json!({ "type": "removeElements", "frame": "F", "elements": ["e3"] }),
    );
    let mut reloaded = Canvas::from_json(&c.to_json(true).unwrap(), None).unwrap();
    assert!(reloaded.state().retired.frames.is_empty());
    let err = reloaded.apply(removed.reverse, &at(2000)).unwrap_err();
    assert_eq!(err.code(), "inline_data");
}

#[test]
fn canvas_agent_021_crafted_restore_with_new_data_is_refused() {
    let (mut c, _) = held_data_canvas();
    let removed = apply(
        &mut c,
        json!({ "type": "removeElements", "frame": "F", "elements": ["e3"] }),
    );
    let mut forged = removed.reverse.clone();
    let mut changed = false;
    for op in &mut forged {
        if let Op::Html(crate::html::ElementOp::RestoreRegion { edit, .. }) = op {
            edit.text = edit.text.replace("d09GMgABAAAA", "QUJDREVGR0hJ");
            changed = true;
        }
    }
    assert!(changed);
    let err = c.apply(forged, &at(2000)).unwrap_err();
    assert_eq!(err.code(), "inline_data");
    // A duplicate of the frame starts with nothing retired.
    apply(
        &mut c,
        json!({ "type": "duplicateFrames", "frames": [{ "frame": "F", "id": "G" }] }),
    );
    assert!(!c.state().retired.frames.contains_key("G"));
}

#[test]
fn canvas_comp_027_a_preview_holds_the_tokens_of_the_components_it_nests() {
    let mut c = Canvas::new();
    apply(
        &mut c,
        json!([
            { "type": "createToken", "id": "t1", "name": "--inner", "kind": "color", "value": "#ff0000" },
            { "type": "createToken", "id": "t2", "name": "--unused", "kind": "color", "value": "#00ff00" },
            { "type": "importComponents", "source": { "workbook": "Kit", "tab": "UI" },
              "components": [
                { "id": "inner", "name": "Inner", "description": "",
                  "template": "<span class=\"in\" data-uo-part=\"k1\" style=\"color: var(--inner)\">I</span>",
                  "css": "", "rawCss": "", "head": [], "props": [], "slots": [], "code": null,
                  "version": 1, "nested": [] },
                { "id": "outer", "name": "Outer", "description": "",
                  "template": "<div class=\"out\" data-uo-part=\"k1\"><uo-use component=\"inner\"></uo-use></div>",
                  "css": ".out { padding: 2px }", "rawCss": ".out { padding: 2px }", "head": [],
                  "props": [], "slots": [], "code": null, "version": 1,
                  "nested": [{ "component": "inner" }] }
              ],
              "mains": { "inner": { "frame": "m-inner", "page": "comp" },
                         "outer": { "frame": "m-outer", "page": "comp" } } }
        ]),
    );
    let preview = c
        .state()
        .component_preview("outer", &std::collections::BTreeMap::new())
        .unwrap();
    let block = preview
        .split("<style data-uo-tokens>")
        .nth(1)
        .and_then(|rest| rest.split("</style>").next())
        .unwrap_or_default();
    assert!(block.contains("--inner:"), "{preview}");
    assert!(!block.contains("--unused"), "{preview}");
}

#[test]
fn canvas_comp_027_usages_instances_preview_and_candidates() {
    let mut c = chip_canvas();
    apply(
        &mut c,
        json!([
            { "type": "insertInstance", "frame": "F", "component": "chip" },
            { "type": "addFrame", "id": "G", "page": "p1", "html": "<main></main>" },
            { "type": "insertInstance", "frame": "G", "component": "chip" }
        ]),
    );
    let s = c.state();
    let usages = s.component_usages("chip").unwrap();
    assert_eq!(usages.len(), 3);
    assert_eq!(
        usages.iter().filter(|u| u.frame == "F").count(),
        2,
        "{usages:?}"
    );
    assert!(
        usages
            .iter()
            .all(|u| !u.nested && !u.deleted && u.component == "chip")
    );
    let in_g = s.instances_read("G").unwrap();
    assert_eq!(in_g.len(), 1);
    assert_eq!(in_g[0].page, "p1");
    assert!(s.component_usages("nope").is_err());

    let mut props = std::collections::BTreeMap::new();
    let one = s.component_preview("chip", &props).unwrap();
    assert_eq!(one.matches("data-uo-cell=").count(), 1);
    assert!(one.contains("uo:preview-size"));
    assert!(one.contains("data-uo-component-css=\"chip\""));
    props.insert(
        "label".to_owned(),
        crate::components::PreviewValue::Many(vec!["A".into(), "B".into()]),
    );
    let two = s.component_preview("chip", &props).unwrap();
    assert_eq!(two.matches("data-uo-cell=").count(), 2);
    assert!(two.contains(">A<") && two.contains(">B<"), "{two}");

    let mut d = Canvas::new();
    let card = "<div class=\"card\"><h2>T</h2><p>x</p></div>";
    apply(
        &mut d,
        json!([
            { "type": "addFrame", "id": "a", "page": "p1", "html": format!("<main>{card}</main>") },
            { "type": "addFrame", "id": "b", "page": "p1", "html": format!("<main><nav></nav>{card}</main>") }
        ]),
    );
    let found = d
        .state()
        .component_candidates(crate::components::CandidateOptions::default())
        .unwrap();
    let top = found.first().expect("a candidate");
    assert_eq!(top.occurrences, 2);
    assert_eq!(top.frames, 2);
    assert_eq!(top.suggested_name, "Card");
}

#[test]
fn canvas_io_018_storybook_source_reverses_and_round_trips() {
    let mut c = chip_canvas();
    apply(&mut c, token("t1", "--brand", "#0055ff"));
    let first = json!({ "type": "setStorybookSource", "id": "sb1", "folder": "storybook-static",
        "importedAt": 1000.0,
        "components": [{ "title": "Example/Button", "story": "example-button--primary",
            "component": "chip", "hash": "h1" }],
        "tokens": ["t1"] });
    let before = c.to_json(true).unwrap();
    let added = verify_reverse(&mut c, first);
    assert!(
        added.changes.iter().any(
            |ch| ch.kind == crate::ChangeKind::CanvasChanged && ch.id.as_deref() == Some("sb1")
        )
    );
    assert_eq!(c.state().storybook.len(), 1);
    let file = c.to_json(true).unwrap();
    let back = Canvas::from_json(&file, None).unwrap();
    assert_eq!(back.to_json(true).unwrap(), file);
    assert_ne!(file, before);
    // Replacing keeps one source; the reverse puts the first back.
    let again = verify_reverse(
        &mut c,
        json!({ "type": "setStorybookSource", "id": "sb1", "folder": "storybook-static",
            "importedAt": 2000.0, "components": [], "tokens": [] }),
    );
    assert_eq!(c.state().storybook.len(), 1);
    assert_eq!(c.state().storybook[0]["importedAt"], json!(2000.0));
    c.apply(again.reverse, &at(3000)).unwrap();
    assert_eq!(c.state().storybook, back.state().storybook);
    c.apply(added.reverse, &at(3001)).unwrap();
    assert!(c.state().storybook.is_empty());
    // An id another object holds is refused.
    apply(&mut c, json!({ "type": "addPage", "id": "pg" }));
    let code = refused(
        &mut c,
        json!({ "type": "setStorybookSource", "id": "pg", "folder": "x", "importedAt": 1.0,
            "components": [], "tokens": [] }),
    );
    assert_eq!(code, "duplicate_id");
}

#[test]
fn canvas_io_018_a_storybook_source_names_what_the_canvas_has_and_is_checked_when_put_back() {
    let mut c = chip_canvas();
    apply(&mut c, token("t1", "--brand", "#0055ff"));
    let source = |components: serde_json::Value, tokens: serde_json::Value, folder: &str| {
        json!({ "type": "setStorybookSource", "id": "sb1", "folder": folder, "importedAt": 1.0,
            "components": components, "tokens": tokens })
    };
    let one = json!([{ "title": "A", "story": "a--b", "component": "chip", "hash": "h" }]);
    let ghost = json!([{ "title": "A", "story": "a--b", "component": "ghost", "hash": "h" }]);
    assert_eq!(refused(&mut c, source(ghost, json!([]), "sb")), "not_found");
    assert_eq!(
        refused(&mut c, source(one.clone(), json!(["nope"]), "sb")),
        "not_found"
    );
    let twice = json!([
        { "title": "A", "story": "a--b", "component": "chip", "hash": "h" },
        { "title": "B", "story": "b--c", "component": "chip", "hash": "h" }
    ]);
    assert_eq!(
        refused(&mut c, source(twice, json!([]), "sb")),
        "invalid_value"
    );
    assert_eq!(
        refused(&mut c, source(one.clone(), json!([]), &"x".repeat(100_000))),
        "invalid_value"
    );
    verify_reverse(&mut c, source(one, json!(["t1"]), "sb"));
    // A source put back is a source's shape, nothing else.
    for bad in [
        json!({ "id": "sb2", "anything": true }),
        json!({ "id": "sb2", "folder": "sb", "importedAt": 1.0, "components": [], "tokens": [], "more": 1 }),
        json!({ "id": "sb2", "folder": "", "importedAt": 1.0, "components": [], "tokens": [] }),
    ] {
        let code = refused(
            &mut c,
            json!({ "type": "restoreStorybookSource", "id": "sb2", "source": bad, "index": 0 }),
        );
        assert_eq!(code, "invalid_value");
    }
}

// HTML pages (spec/html).

#[test]
fn html_model_001_a_page_canvas_has_one_page_and_one_frame() {
    let mut c = Canvas::new_html(&at(1000)).unwrap();
    assert_eq!(c.kind(), crate::Kind::Html);
    let frames: Vec<_> = c.state().frames.values().collect();
    assert_eq!(frames.len(), 1);
    assert_eq!(frames[0].id, "f1");
    assert_eq!((frames[0].width, frames[0].height), (1280.0, 800.0));
    for value in [
        json!({ "type": "addFrame", "id": "f2", "page": "p1" }),
        json!({ "type": "addPage", "id": "p2", "name": "Two" }),
        json!({ "type": "deleteFrame", "frame": "f1" }),
        json!({ "type": "updateFrame", "frame": "f1", "x": 10 }),
        json!({ "type": "updateFrame", "frame": "f1", "rotation": 5 }),
        json!({ "type": "updateFrame", "frame": "f1", "width": 100 }),
        json!({ "type": "addGuide", "id": "g1", "page": "p1", "axis": "vertical", "at": 3 }),
    ] {
        assert_eq!(refused(&mut c, value.clone()), "invalid_value", "{value}");
    }
    apply(
        &mut c,
        json!({ "type": "updateFrame", "frame": "f1", "width": 390 }),
    );
    assert_eq!(c.state().frames["f1"].width, 390.0);
    let p = first(&c, "f1", "body");
    apply(
        &mut c,
        json!({ "type": "insertElements", "frame": "f1", "to": { "element": p, "place": "last" }, "html": "<h1>Hi</h1>" }),
    );
    let h1 = first(&c, "f1", "h1");
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "createComponent", "id": "k", "name": "K", "from": { "frame": "f1", "element": h1 } })
        ),
        "invalid_value"
    );
    assert_eq!(
        refused(
            &mut c,
            json!({ "type": "addInteraction", "frame": "f1", "element": h1,
                    "interaction": { "trigger": "click", "action": "back" } })
        ),
        "invalid_value"
    );
}

#[test]
fn html_model_002_the_file_keeps_its_kind_and_refuses_two_frames() {
    let c = Canvas::new_html(&at(1000)).unwrap();
    let json = c.to_json(true).unwrap();
    assert!(json.contains("\"kind\":\"html\""), "{json}");
    let back = Canvas::from_json(&json, None).unwrap();
    assert_eq!(back.kind(), crate::Kind::Html);
    assert_eq!(back.to_json(true).unwrap(), json);
    assert!(!Canvas::new().to_json(true).unwrap().contains("\"kind\""));

    let mut two = Canvas::new();
    apply(
        &mut two,
        json!([
            { "type": "addFrame", "id": "f1", "page": "p1", "width": 400, "height": 300 },
            { "type": "addFrame", "id": "f2", "page": "p1", "width": 400, "height": 300 }
        ]),
    );
    let mut value: Value = serde_json::from_str(&two.to_json(true).unwrap()).unwrap();
    value["kind"] = json!("html");
    let err = Canvas::from_json(&value.to_string(), None).unwrap_err();
    assert_eq!(err.code(), "invalid_file");
}

#[test]
fn html_tab_002_a_frame_copied_into_a_page() {
    let mut c = chip_canvas();
    add_asset(&mut c, "pic", "image/png", png(4, 4), None).unwrap();
    add_asset(&mut c, "other", "image/png", png(2, 2), None).unwrap();
    let main = first(&c, "F", "main");
    apply(
        &mut c,
        json!([
            { "type": "insertElements", "frame": "F", "to": { "element": main, "place": "last" },
              "html": "<img src=\"asset:pic\"><h2>Old</h2><a class=\"go\">Go</a>" },
            { "type": "addFrame", "id": "T", "page": "p1", "x": 2000 },
            { "type": "createToken", "id": "t1", "name": "--brand", "kind": "color", "value": "#0055ff" },
            { "type": "updateFrame", "frame": "F", "locked": true, "width": 900, "height": 700 }
        ]),
    );
    let go = first(&c, "F", ".go");
    let h2 = first(&c, "F", "h2");
    apply(
        &mut c,
        json!([
            { "type": "updateFrame", "frame": "F", "locked": false },
            { "type": "addInteraction", "frame": "F", "element": go,
              "interaction": { "trigger": "click", "action": "navigate", "target": "T" } },
            { "type": "linkElement", "frame": "F", "element": h2, "link": "l1",
              "reference": { "file": "w1", "part": "s1", "at": { "range": "B4" }, "shown": "Summary!B4" } },
            { "type": "updateFrame", "frame": "F", "locked": true }
        ]),
    );
    let before = c.to_json(true).unwrap();
    let page = c.html_page("F", &at(2000)).unwrap();
    assert_eq!(c.to_json(true).unwrap(), before, "the canvas is unchanged");

    assert_eq!(page.kind(), crate::Kind::Html);
    let f = &page.state().frames["f1"];
    assert_eq!((f.width, f.height, f.locked), (900.0, 700.0, false));
    let source = f.doc.source();
    assert!(!source.contains("data-uo-instance"), "{source}");
    assert!(!source.contains("data-uo-action"), "{source}");
    assert!(source.contains("asset:pic"), "{source}");
    let assets: Vec<&str> = page.state().assets.iter().map(|a| a.id.as_str()).collect();
    assert_eq!(assets, ["pic"]);
    assert_eq!(page.state().links.len(), 1);
    assert_eq!(page.state().tokens.tokens.len(), 1);
    assert!(page.state().components.components.is_empty());
    // Element ids are kept.
    assert_eq!(first(&page, "f1", "h2"), h2);
    // It is a valid page file.
    let json = page.to_json(true).unwrap();
    Canvas::from_json(&json, None).unwrap();
}

// CHANGE-ID-001

/// The element ids of a frame, in tree order, as its file has them.
fn frame_ids(c: &Canvas, frame: &str) -> Vec<u32> {
    let file: Value = serde_json::from_str(&c.to_json(true).unwrap()).unwrap();
    let f = file["frames"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["id"] == frame)
        .unwrap();
    let runs: Vec<[u32; 2]> = serde_json::from_value(f["elementIds"].clone()).unwrap();
    crate::doc::from_runs(&runs)
}

fn in_change(change: &str) -> Context {
    at(2000).in_change(change)
}

fn insert(html: &str) -> Value {
    json!({ "type": "insertElements", "frame": "F", "to": { "element": "e4", "place": "after" }, "html": html })
}

#[test]
fn change_id_001_changes_on_two_copies_create_different_ids() {
    let mut base = with_frames(&["F"]);
    apply(
        &mut base,
        json!({ "type": "setDocument", "frame": "F", "html": "<p>base</p>" }),
    );
    let file = base.to_json(true).unwrap();
    let copy = || Canvas::from_json(&file, None).unwrap();
    let before = frame_ids(&base, "F");
    let (x, y) = (insert("<p>x<b>1</b></p><p>2</p>"), insert("<p>y</p>"));
    // Each copy makes a change in the same frame, neither seeing the other's.
    let mut one = copy();
    apply_as(&mut one, x.clone(), &in_change("change-x")).unwrap();
    let mut two = copy();
    apply_as(&mut two, y.clone(), &in_change("change-y")).unwrap();
    let new = |c: &Canvas| -> Vec<u32> {
        frame_ids(c, "F")
            .into_iter()
            .filter(|id| !before.contains(id))
            .collect()
    };
    let (from_x, from_y) = (new(&one), new(&two));
    assert_eq!((from_x.len(), from_y.len()), (3, 1));
    assert!(from_x.iter().all(|id| !from_y.contains(id)));
    assert!(
        from_x
            .iter()
            .chain(&from_y)
            .all(|&id| id >= crate::html::CHANGE_IDS)
    );
    // A change's ids are a run: consecutive.
    assert_eq!(from_x, [from_x[0], from_x[0] + 1, from_x[0] + 2]);
    // In the order the changes were put in, every copy ends the same, and each change's
    // elements have the ids they had where it was made.
    apply_as(&mut one, y.clone(), &in_change("change-y")).unwrap();
    let mut three = copy();
    apply_as(&mut three, x, &in_change("change-x")).unwrap();
    apply_as(&mut three, y, &in_change("change-y")).unwrap();
    assert_eq!(one.to_json(true).unwrap(), three.to_json(true).unwrap());
    let all = new(&one);
    assert!(from_x.iter().chain(&from_y).all(|id| all.contains(id)));
    // Saved and opened, the ids stay, and the frame takes more.
    let mut reopened = Canvas::from_json(&one.to_json(true).unwrap(), None).unwrap();
    assert_eq!(frame_ids(&reopened, "F"), frame_ids(&one, "F"));
    apply_as(&mut reopened, insert("<i>z</i>"), &in_change("change-z")).unwrap();
    // Without a change's ID, the frame's counter gives the next id, as before.
    apply(&mut reopened, insert("<i>w</i>"));
    let ids = frame_ids(&reopened, "F");
    assert!(ids.contains(&5), "{ids:?}");
}

#[test]
fn change_id_001_a_reverse_gives_the_ids_back() {
    let mut c = with_frames(&["F"]);
    apply(
        &mut c,
        json!({ "type": "setDocument", "frame": "F", "html": "<p>base</p>" }),
    );
    let made = apply_as(&mut c, insert("<p>x</p><p>y</p>"), &in_change("change-x")).unwrap();
    let after = frame_ids(&c, "F");
    let undone = c.apply(made.reverse, &in_change("change-x:undo")).unwrap();
    assert_eq!(frame_ids(&c, "F"), [1, 2, 3, 4]);
    c.apply(undone.reverse, &in_change("change-x:undo:undo"))
        .unwrap();
    assert_eq!(frame_ids(&c, "F"), after);
}

#[test]
fn change_id_001_streamed_elements_have_the_same_ids_on_every_copy() {
    let bot = agent("a1", "Claude");
    let (base, _) = streaming(&bot);
    let file = base.to_json(true).unwrap();
    let chunks = [
        json!({ "type": "beginStream", "frame": "F", "chunk": "<!doctype html><body><p>one</p><p cla" }),
        json!({ "type": "appendStream", "frame": "F", "chunk": "ss=x>two</p><ul><li>a" }),
        json!({ "type": "appendStream", "frame": "F", "chunk": "</li><li>b</li></ul>" }),
        json!({ "type": "endStream", "frame": "F" }),
    ];
    let run = |read_between: bool| {
        let mut c = Canvas::from_json(&file, None).unwrap();
        for (i, chunk) in (100_u64..).zip(&chunks) {
            let cx = Context::new(bot.clone(), i).in_change(&format!("s{i}"));
            apply_as(&mut c, chunk.clone(), &cx).unwrap();
            if read_between {
                // A read parses the stream so far, numbering what has arrived.
                c.to_json(true).unwrap();
            }
        }
        c
    };
    let (read, unread) = (run(true), run(false));
    assert_eq!(read.to_json(true).unwrap(), unread.to_json(true).unwrap());
    // The elements the stream made have ids worked out from the change that began it.
    let ids = frame_ids(&read, "F");
    assert_eq!(ids.len(), 8);
    let made: Vec<u32> = ids
        .into_iter()
        .filter(|&id| id >= crate::html::CHANGE_IDS)
        .collect();
    // In tree order, one after another: stored as one run.
    assert_eq!(made, (made[0]..made[0] + 4).collect::<Vec<_>>());
}
