use schemars::{Schema, schema_for};

use crate::Op;

/// The JSON Schema of an [`Op`].
pub fn op() -> Schema {
    schema_for!(Op)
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
