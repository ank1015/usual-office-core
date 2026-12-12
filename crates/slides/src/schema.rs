//! The operation schema (SLIDES-AGENT-008): a JSON Schema of every operation, generated from the
//! types, with an example of each. Every example applies to [`fixture`]. And the schema of the
//! native file (SLIDES-MODEL-002), generated from the model's types.

use crate::ops::Op;
use schemars::{Schema, schema_for};
use serde_json::{Value, json};

/// One example of each operation, by its `type`. Each applies to [`fixture`].
fn examples() -> Vec<Value> {
    vec![
        json!({ "type": "addSlide", "id": "s9", "layout": "l2", "at": 1 }),
        json!({ "type": "duplicateSlides", "slides": ["s2"], "ids": { "s2": "s3", "s2-1": "s3-1", "s2-2": "s3-2", "t1": "t3" } }),
        json!({ "type": "deleteSlides", "slides": ["s2"] }),
        json!({ "type": "moveSlides", "slides": ["s2"], "to": 0 }),
        json!({ "type": "updateSlide", "slide": "s2", "set": { "hidden": true } }),
        json!({ "type": "setLayout", "slides": ["s2"], "layout": "l4" }),
        json!({ "type": "addSection", "id": "end", "name": "The end", "at": 1 }),
        json!({ "type": "renameSection", "section": "intro", "name": "Opening" }),
        json!({ "type": "moveSection", "section": "intro", "to": 0 }),
        json!({ "type": "deleteSection", "section": "intro", "slides": "keep" }),
        json!({ "type": "setTransition", "slides": "all", "transition": { "effect": "push", "options": { "direction": "up" }, "duration": 800 } }),
        json!({ "type": "setAdvance", "slides": ["s1"], "advance": { "onClick": true, "after": 5000 } }),
        json!({ "type": "addShape", "id": "r9", "on": "s1", "kind": "shape", "geometry": "roundRect", "x": 100, "y": 100, "width": 200, "height": 100,
                "fill": { "type": "solid", "color": { "scheme": "accent2" } }, "text": "Hello" }),
        json!({ "type": "updateShape", "shape": "box", "set": { "x": 120, "rotation": 15, "line": { "width": 2, "dash": "dash" } } }),
        json!({ "type": "updateShapes", "shapes": ["box", "dot"], "set": { "fill": { "type": "solid", "color": "#336699" } } }),
        json!({ "type": "deleteShapes", "shapes": ["dot"] }),
        json!({ "type": "duplicateShapes", "shapes": ["box"], "ids": { "box": "box2" }, "offset": { "x": 20, "y": 20 } }),
        json!({ "type": "pasteFrom", "clip": { "shapes": "<uo:shapes><p:sp uo:id=\"x\"><p:nvSpPr><p:cNvPr id=\"2\" name=\"Rectangle 1\"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"952500\" cy=\"952500\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:sp></uo:shapes>" },
                "ids": { "x": "x2" }, "on": "s1" }),
        json!({ "type": "changeShape", "shape": "box", "geometry": "chevron", "adjust": { "adj": 30000 } }),
        json!({ "type": "setShapeStyle", "shapes": ["box"], "style": { "fill": { "index": 1, "color": { "scheme": "accent2" } }, "line": { "index": 2, "color": { "scheme": "accent2", "mods": [{ "shade": 0.5 }] } } } }),
        json!({ "type": "group", "id": "g2", "shapes": ["box", "dot"] }),
        json!({ "type": "ungroup", "group": "pair" }),
        json!({ "type": "restack", "shapes": ["box"], "to": "back" }),
        json!({ "type": "insertText", "target": "box", "at": 5, "text": ", dear", "properties": { "italic": true } }),
        json!({ "type": "deleteText", "target": "box", "from": 0, "to": 6 }),
        json!({ "type": "replaceText", "target": "box", "from": 6, "to": 11, "text": "slides" }),
        json!({ "type": "formatText", "target": "box", "from": 0, "to": 5, "set": { "bold": true, "size": 28, "color": "#c00000" } }),
        json!({ "type": "changeCase", "target": "box", "from": 0, "to": 5, "case": "upper" }),
        json!({ "type": "formatParagraphs", "target": "box", "from": 0, "to": 11, "set": { "align": "center", "bullet": { "type": "char", "char": "•" } } }),
        json!({ "type": "setPlainText", "target": "s1:notes", "text": "Say hello\nThen go on" }),
        json!({ "type": "insertField", "target": "box", "at": 5, "field": "link", "link": { "file": "w1", "part": "t2", "at": { "range": "B2" }, "shown": "Sheet1!B2" } }),
        json!({ "type": "refreshField", "target": "s2:notes", "at": 0, "text": "42" }),
        json!({ "type": "setBodyProperties", "target": "box", "set": { "anchor": "middle", "autofit": { "shrink": { "fontScale": 0.9, "lineSpacingReduction": 0.1 } } } }),
        json!({ "type": "insertRows", "table": "t1", "at": 1, "rows": [{ "id": "r9" }] }),
        json!({ "type": "deleteRows", "table": "t1", "rows": ["r2"] }),
        json!({ "type": "insertColumns", "table": "t1", "at": 2, "columns": [{ "id": "c9", "width": 120 }] }),
        json!({ "type": "deleteColumns", "table": "t1", "columns": ["c2"] }),
        json!({ "type": "setColumnWidth", "table": "t1", "column": "c1", "width": 200 }),
        json!({ "type": "setRowHeight", "table": "t1", "row": "r1", "height": 60 }),
        json!({ "type": "mergeCells", "table": "t1", "from": "r1:c1", "to": "r1:c2" }),
        json!({ "type": "splitCell", "cell": "t1:r1:c1", "columns": 2, "ids": { "columns": ["c3"] } }),
        json!({ "type": "distribute", "table": "t1", "axis": "columns" }),
        json!({ "type": "updateCells", "cells": { "from": "t1:r2:c1", "to": "t1:r2:c2" }, "set": { "fill": { "type": "solid", "color": "#ffeeaa" }, "anchor": "middle",
                "borders": { "bottom": { "width": 2, "fill": { "type": "solid", "color": "#333333" } } }, "margins": { "left": 12 } } }),
        json!({ "type": "setTableStyle", "table": "t1", "style": "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}", "options": { "bandRow": false, "firstCol": true } }),
        json!({ "type": "changePicture", "shape": "pic", "asset": "img" }),
        json!({ "type": "setPictureStyle", "shape": "pic", "style": 4 }),
        json!({ "type": "updateChart", "shape": "ch1", "set": { "kind": "line", "legend": "right", "title": "Sales" } }),
        json!({ "type": "setChartData", "shape": "ch1", "data": [["", "Sales"], ["North", 1200], ["South", 950]] }),
        json!({ "type": "setLink", "target": "box", "from": 0, "to": 5, "link": { "url": "https://example.com" } }),
        json!({ "type": "insertWordArt", "id": "w9", "on": "s1", "style": 2, "text": "Your text here" }),
        json!({ "type": "addEffect", "id": "e9", "shape": "dot", "class": "entrance", "preset": "flyIn", "direction": "fromLeft", "start": "afterPrevious" }),
        json!({ "type": "deleteEffects", "effects": ["e1"] }),
        json!({ "type": "moveEffect", "effect": "e1", "to": 0 }),
        json!({ "type": "updateEffect", "effect": "e1", "set": { "delay": 250, "duration": 1000 } }),
        json!({ "type": "addComment", "id": "c9", "slide": "s1", "shape": "box", "text": "Shorter title?" }),
        json!({ "type": "replyComment", "comment": "c1", "id": "c1r1", "text": "Agreed" }),
        json!({ "type": "editComment", "comment": "c1", "text": "Looks good to me" }),
        json!({ "type": "resolveComment", "comment": "c1", "resolved": true }),
        json!({ "type": "deleteComment", "comment": "c1" }),
        json!({ "type": "addAsset", "id": "logo", "mime": "image/png", "bytes": [137, 80, 78, 71, 13, 10, 26, 10] }),
        json!({ "type": "removeAsset", "asset": "img" }),
        json!({ "type": "setBackground", "targets": ["l2"], "fill": { "type": "solid", "color": { "scheme": "accent1" } } }),
        json!({ "type": "setHeaderFooter", "slides": "all", "slideNumber": { "show": true }, "footer": { "show": true, "text": "Usual" }, "hideOnTitle": true }),
        json!({ "type": "setFirstSlideNumber", "number": 0 }),
        json!({ "type": "fillPlaceholder", "shape": "s2-2", "with": { "kind": "picture", "asset": "img" } }),
        json!({ "type": "setSlideSize", "width": 960, "height": 720, "scale": "fit" }),
        json!({ "type": "addMaster", "id": "m9", "name": "Second", "from": "m1",
                "layoutIds": ["m9-l1", "m9-l2", "m9-l3", "m9-l4", "m9-l5", "m9-l6", "m9-l7", "m9-l8", "m9-l9", "m9-l10", "m9-l11"] }),
        json!({ "type": "updateMaster", "master": "m1", "set": { "name": "Main", "colorMap": { "bg1": "lt1" } } }),
        json!({ "type": "deleteMaster", "master": "m2" }),
        json!({ "type": "addLayout", "id": "quote", "master": "m1", "name": "Quote", "kind": "cust" }),
        json!({ "type": "updateLayout", "layout": "l2", "set": { "name": "Content", "showMasterShapes": false } }),
        json!({ "type": "moveLayout", "layout": "l7", "to": 0 }),
        json!({ "type": "deleteLayout", "layout": "l7" }),
        json!({ "type": "restore" }),
    ]
}

/// The deck every example applies to: a new deck with a second slide holding a table, objects
/// `box` (with text), `dot`, and the group `pair`, an effect `e1`, a section `intro`, a comment
/// thread `c1`, an unused picture asset `img`, the picture `pic` of the asset `photo`, the chart `ch1` and a second master
/// `m2`.
///
/// # Panics
///
/// Never: the batch is the engine's own.
pub fn fixture() -> crate::Deck {
    let mut deck = crate::Deck::create(crate::template::NewSize::Widescreen).expect("a new deck");
    let ops: Vec<Op> = serde_json::from_value(json!([
        { "type": "addSlide", "id": "s2", "layout": "l2" },
        { "type": "addShape", "id": "t1", "on": "s2", "kind": "table", "rows": [{ "id": "r1" }, { "id": "r2" }], "columns": [{ "id": "c1" }, { "id": "c2" }] },
        { "type": "addShape", "id": "box", "on": "s1", "kind": "shape", "geometry": "rect", "x": 80, "y": 500, "width": 300, "height": 120, "text": "Hello world" },
        { "type": "addShape", "id": "dot", "on": "s1", "kind": "shape", "geometry": "ellipse", "x": 500, "y": 500, "width": 100, "height": 100 },
        { "type": "addShape", "id": "a", "on": "s1", "kind": "shape", "geometry": "rect", "x": 700, "y": 500, "width": 50, "height": 50 },
        { "type": "addShape", "id": "b", "on": "s1", "kind": "shape", "geometry": "rect", "x": 800, "y": 500, "width": 50, "height": 50 },
        { "type": "group", "id": "pair", "shapes": ["a", "b"] },
        { "type": "addEffect", "id": "e1", "shape": "box", "class": "entrance", "preset": "fade" },
        { "type": "addSection", "id": "intro", "name": "Intro", "at": 1 },
        { "type": "addComment", "id": "c1", "slide": "s1", "text": "Looks good" },
        { "type": "addAsset", "id": "img", "mime": "image/png", "bytes": [137, 80, 78, 71, 13, 10, 26, 10] },
        { "type": "addAsset", "id": "photo", "mime": "image/png", "bytes": [137, 80, 78, 71, 13, 10, 26, 10, 0] },
        { "type": "addShape", "id": "pic", "on": "s1", "kind": "picture", "asset": "photo", "width": 100, "height": 100 },
        { "type": "addShape", "id": "ch1", "on": "s1", "kind": "chart", "data": [["", "Sales"], ["North", 1200]] },
        { "type": "addMaster", "id": "m2", "name": "Spare", "from": "m1",
          "layoutIds": ["m2-l1", "m2-l2", "m2-l3", "m2-l4", "m2-l5", "m2-l6", "m2-l7", "m2-l8", "m2-l9", "m2-l10", "m2-l11"] },
        { "type": "insertField", "target": "s2:notes", "at": 0, "field": "link", "link": { "file": "w1", "part": "t2", "at": { "range": "B2" }, "shown": "Sheet1!B2" } },
    ]))
    .expect("the fixture's operations");
    deck.apply(&ops, &crate::ops::Context::default())
        .expect("the fixture applies");
    deck
}

/// The JSON Schema of an [`Op`], with an example under each operation.
pub fn op() -> Schema {
    let mut schema = schema_for!(Op);
    let examples = examples();
    if let Some(variants) = schema.get_mut("oneOf").and_then(Value::as_array_mut) {
        for v in variants {
            let kind = v
                .pointer("/properties/type/const")
                .and_then(Value::as_str)
                .map(str::to_owned);
            let example = kind.and_then(|k| examples.iter().find(|e| e["type"] == k.as_str()));
            if let (Some(e), Some(obj)) = (example, v.as_object_mut()) {
                obj.insert("examples".into(), json!([e]));
            }
        }
    }
    schema
}

/// Every kind of operation, as its `type`, in the order `Op` lists them.
pub fn op_kinds() -> Vec<String> {
    op().get("oneOf")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| {
            v.pointer("/properties/type/const")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .collect()
}

/// Each operation's example, by kind, as the schema holds it.
pub fn op_examples() -> Vec<(String, Value)> {
    op().get("oneOf")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| {
            let kind = v.pointer("/properties/type/const")?.as_str()?.to_owned();
            Some((
                kind,
                v.pointer("/examples/0").cloned().unwrap_or(Value::Null),
            ))
        })
        .collect()
}

/// The JSON Schema of the native file (SLIDES-MODEL-002), as [`crate::Deck::to_json`] writes it
/// (with or without the assets' bytes) and [`crate::Deck::from_json`] reads it.
#[cfg(feature = "json-snapshots")]
pub fn file() -> Schema {
    schema_for!(DeckFile)
}

/// A deck's native file, `usual-office/slides` version 1 (SLIDES-MODEL-002), as `Deck::to_json`
/// writes it and `Deck::from_json` reads it: the deck as one JSON object. Each part the deck
/// models holds its `PresentationML` or `DrawingML` element as one string of compact XML (see
/// `Xml`). Keys it does not know are ignored.
#[derive(schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct DeckFile {
    #[schemars(extend("const" = "usual-office/slides"))]
    format: String,
    #[schemars(extend("const" = 1))]
    version: u32,
    revision: u64,
    size: crate::model::SlideSize,
    notes_size: crate::model::NotesSize,
    themes: Vec<crate::model::Theme>,
    /// Each with its layouts, in order.
    masters: Vec<crate::model::Master>,
    /// In order.
    slides: Vec<crate::model::Slide>,
    #[serde(default)]
    sections: Vec<crate::model::Section>,
    /// What the file's section list holds that the deck does not model.
    #[serde(default)]
    sections_kept: Kept,
    #[serde(default)]
    shows: Vec<crate::model::CustomShow>,
    #[serde(default)]
    notes_master: Option<crate::model::NotesMaster>,
    #[serde(default)]
    handout_master: Option<crate::model::NotesMaster>,
    /// The bytes the deck holds once: each named by its SHA-256, its bytes in `assetData` or
    /// kept apart from the content.
    #[serde(default)]
    assets: Vec<crate::model::Asset>,
    /// The `p:cmAuthorLst` part.
    #[serde(default)]
    comment_authors: Option<crate::model::Part<()>>,
    /// The `p188:authorLst` part.
    #[serde(default)]
    authors: Option<crate::model::Part<()>>,
    /// The `p:presentationPr` part.
    #[serde(default)]
    show_settings: Option<crate::model::Part<()>>,
    /// The `a:tblStyleLst` part.
    #[serde(default)]
    table_styles: Option<crate::model::Part<()>>,
    /// The `cp:coreProperties` part.
    #[serde(default)]
    properties: Option<crate::model::Part<()>>,
    /// The `p:presentation` part.
    presentation: crate::model::Part<()>,
    #[serde(default)]
    kept: Vec<crate::model::KeptPart>,
    #[serde(default)]
    charts: Vec<crate::chart::ChartPart>,
    #[serde(default)]
    package: crate::model::Package,
    /// The assets' bytes as base64 by asset id, when written with them.
    #[serde(default)]
    asset_data: Option<std::collections::BTreeMap<String, String>>,
}

/// An element, and everything in it, as one string of compact XML: the element as the part has
/// it, with the engine's own data in the internal `uo:` namespace.
#[derive(schemars::JsonSchema, Default)]
#[allow(dead_code)]
pub(crate) struct Xml(String);

/// A part the deck models: its name, its element as compact XML and its relationships. Every
/// field may be left out.
#[derive(schemars::JsonSchema)]
#[serde(rename_all = "camelCase", default)]
#[schemars(rename = "Part")]
#[allow(dead_code)]
#[derive(Default)]
struct PartSchema {
    path: String,
    xml: Xml,
    rels: Vec<Rel>,
}

impl<T> schemars::JsonSchema for crate::model::Part<T> {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        PartSchema::schema_name()
    }

    fn json_schema(generator: &mut schemars::SchemaGenerator) -> Schema {
        PartSchema::json_schema(generator)
    }
}

/// A relationship of a part: its id in the part, its type (the whole URI), and the part it
/// names (by part name) or the address outside the package.
#[derive(schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub(crate) struct Rel {
    id: String,
    kind: String,
    target: String,
    /// Whether `target` is outside the package.
    #[serde(default)]
    external: bool,
    /// Its `Target` as the file wrote it, written again while it still names the same part.
    #[serde(default)]
    written: String,
}

/// What an element holds that the deck does not model, kept to be written again: its
/// attributes as `[name, value]`, and its children as `[slot, xml, namespaces]`, each child's
/// XML with the `[prefix, uri]` namespaces it uses.
#[derive(schemars::JsonSchema, Default)]
#[allow(dead_code)]
pub(crate) struct Kept {
    #[serde(default)]
    attrs: Vec<(String, String)>,
    #[serde(default)]
    children: Vec<KeptChild>,
}

/// A child element kept: its slot among the element's children, its XML, and the
/// `[prefix, uri]` namespaces it uses.
type KeptChild = (u16, String, Vec<(String, String)>);
