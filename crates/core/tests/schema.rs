//! The JSON Schemas of an operation and of an envelope, generated from the Rust types, are the
//! ones `packages/core/schema/` keeps: they cannot drift. `UPDATE_SCHEMA=1 cargo test -p
//! usual-core --test schema` writes them again after a change to the types (then `pnpm fix`
//! formats them: they are compared as JSON, not as text).

use std::path::PathBuf;

fn kept(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/core/schema")
        .join(name)
}

fn same(name: &str, schema: &schemars::Schema) {
    let generated = serde_json::to_string_pretty(schema).unwrap() + "\n";
    let path = kept(name);
    if std::env::var_os("UPDATE_SCHEMA").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &generated).unwrap();
    }
    let on_disk: serde_json::Value = std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    assert!(
        on_disk == serde_json::to_value(schema).unwrap(),
        "{} is not the schema the types give: run UPDATE_SCHEMA=1 cargo test -p usual-core --test schema",
        path.display()
    );
}

#[test]
fn the_kept_schemas_are_the_types() {
    same("op.schema.json", &usual_core::schema::op());
    same("envelope.schema.json", &usual_core::schema::envelope());
}

#[test]
fn every_kind_of_operation_is_in_the_schema() {
    let kinds = usual_core::schema::op_kinds();
    for kind in [
        "setCell",
        "restore",
        "replaceWorkbook",
        "removeChart",
        "calculateWorkbook",
        "addTab",
        "setPage",
        "insertText",
        "acceptSuggestions",
        "rejectSuggestions",
        "setCommentRange",
        "setSheetTable",
        "convertSheetTable",
        "setDoc",
    ] {
        assert!(kinds.iter().any(|k| k == kind), "{kind} in {kinds:?}");
    }
    assert_eq!(kinds.len(), 153);
}
