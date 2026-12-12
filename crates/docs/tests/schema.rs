//! The JSON Schemas of a document operation and of the native document file, generated from the
//! Rust types, are the ones `contracts/ops/` and `contracts/files/` keep: they cannot drift.
//! `UPDATE_SCHEMA=1 cargo test -p usual-docs --test schema` writes them again after a change to
//! the types (then `pnpm fix` formats them: they are compared as JSON, not as text).

use std::path::PathBuf;

fn kept(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts")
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
        "{} is not the schema the types give: run UPDATE_SCHEMA=1 cargo test -p usual-docs --test schema",
        path.display()
    );
}

#[test]
fn the_kept_schema_is_the_types() {
    same("ops/docs.op.schema.json", &usual_docs::schema::op());
}

#[test]
fn the_kept_file_schema_is_the_types() {
    same("files/docs.file.schema.json", &usual_docs::schema::file());
}

#[test]
fn every_kind_of_operation_is_in_the_schema() {
    let kinds = usual_docs::schema::op_kinds();
    let unique: std::collections::BTreeSet<_> = kinds.iter().collect();
    assert_eq!(unique.len(), kinds.len(), "{kinds:?}");
    for kind in [
        "setStyle",
        "insertText",
        "insertParagraphs",
        "setDoc",
        "setDocPage",
        "insertTable",
        "setLink",
        "refreshLink",
        "restoreLink",
        "breakLink",
        "setToc",
        "restoreDocPage",
        "setCommentRange",
        "addComment",
        "restoreThread",
    ] {
        assert!(kinds.iter().any(|k| k == kind), "{kind} in {kinds:?}");
    }
    // Every variant of `Op`: a new one is counted here and listed above if its shape is unusual.
    assert_eq!(kinds.len(), 48);
}

#[test]
fn every_kind_in_the_schema_is_an_operation() {
    for kind in usual_docs::schema::op_kinds() {
        let err =
            serde_json::from_value::<usual_docs::Op>(serde_json::json!({ "type": kind })).err();
        assert!(
            err.as_ref()
                .is_none_or(|e| !e.to_string().contains("unknown variant")),
            "{kind}: {err:?}"
        );
    }
}
