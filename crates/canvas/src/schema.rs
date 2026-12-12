//! The JSON Schemas of a canvas operation and of the native canvas file, generated from the
//! types: `contracts/ops/` and `contracts/files/` keep them.

use schemars::{Schema, schema_for};

use crate::Op;

/// The JSON Schema of an [`Op`].
pub fn op() -> Schema {
    schema_for!(Op)
}

/// The JSON Schema of the native canvas file, as [`crate::Canvas::to_json`] writes it (with or
/// without the assets' bytes) and [`crate::Canvas::from_json`] reads it.
#[cfg(feature = "json-snapshots")]
pub fn file() -> Schema {
    schema_for!(crate::file::CanvasFile)
}

/// Every kind of operation, as its `type` on the wire, in the order `Op` lists them.
pub fn op_kinds() -> Vec<String> {
    let schema = op();
    let mut kinds = Vec::new();
    for variant in schema
        .get("oneOf")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
    {
        collect_kinds(variant, &mut kinds);
    }
    kinds
}

fn collect_kinds(schema: &serde_json::Value, kinds: &mut Vec<String>) {
    if let Some(kind) = schema
        .pointer("/properties/type/const")
        .and_then(serde_json::Value::as_str)
    {
        kinds.push(kind.to_owned());
        return;
    }
    for part in ["allOf", "anyOf", "oneOf"] {
        for inner in schema
            .get(part)
            .and_then(serde_json::Value::as_array)
            .into_iter()
            .flatten()
        {
            collect_kinds(inner, kinds);
        }
    }
}

/// What `createComponent` makes a component from: the element `element` of the frame `frame`,
/// or, given `html` (and `css`), a new main frame of that markup, placed on `page` at `x`, `y`,
/// `width` and `height` when they are given. Other keys are ignored.
#[derive(schemars::JsonSchema)]
#[allow(dead_code)]
pub(crate) struct ComponentFrom {
    frame: String,
    #[serde(default)]
    element: Option<String>,
    #[serde(default)]
    html: Option<String>,
    #[serde(default)]
    css: Option<String>,
    #[serde(default)]
    page: Option<String>,
    #[serde(default)]
    x: Option<f64>,
    #[serde(default)]
    y: Option<f64>,
    #[serde(default)]
    width: Option<f64>,
    #[serde(default)]
    height: Option<f64>,
}

/// Where `insertInstance` puts the instance: `place` of `element`.
#[derive(schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
pub(crate) struct InstanceTo {
    element: crate::html::ElementRef,
    place: crate::html::PlaceKind,
}

/// A Storybook source as the canvas file holds it (CANVAS-IO-018), as `restoreStorybookSource`
/// reads it (the `StorybookRecord` of `apply.rs`).
#[derive(schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
pub(crate) struct StorybookSource {
    id: String,
    folder: String,
    imported_at: f64,
    components: Vec<crate::op::StorybookComponent>,
    tokens: Vec<String>,
}
