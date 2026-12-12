//! The JSON Schemas of a document operation and of the native file, generated from the types:
//! `contracts/ops/` and `contracts/files/` keep them.

use schemars::{JsonSchema, Schema, schema_for};

use crate::Op;

/// The JSON Schema of an [`Op`].
pub fn op() -> Schema {
    schema_for!(Op)
}

/// The JSON Schema of the native file, as [`crate::Document::to_json`] (and
/// `to_json_with_assets`) writes it and [`crate::Document::from_json`] reads it.
#[cfg(feature = "json-snapshots")]
pub fn file() -> Schema {
    schema_for!(crate::document::File)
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

/// A block as `insertParagraphs` and `setDoc`'s `paragraphs` read it: a block, or a paragraph
/// without `kind`, as histories of version 20 have them.
#[derive(JsonSchema)]
#[serde(untagged)]
#[allow(dead_code)]
pub(crate) enum BlockInput {
    Block(crate::DocBlock),
    Paragraph(crate::Paragraph),
}

/// A table as `insertTable` reads it: with or without `kind: "table"`.
#[derive(JsonSchema)]
#[serde(untagged)]
#[allow(dead_code)]
pub(crate) enum TableInput {
    Table(crate::DocTable),
    Block(TableBlock),
}

/// A table as a block: `kind: "table"` and the table's fields.
#[derive(JsonSchema)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[allow(dead_code)]
pub(crate) enum TableBlock {
    Table(crate::DocTable),
}
