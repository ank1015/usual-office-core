//! SLIDES-AGENT-008: the JSON Schemas of a slides operation and of the native deck file,
//! generated from the Rust types, are the ones `contracts/ops/` and `contracts/files/` keep: they
//! cannot drift. `UPDATE_SCHEMA=1 cargo test -p usual-slides --test schema` writes them again
//! after a change to the types (then `pnpm fix` formats them: they are compared as JSON, not as
//! text). Every operation is in the operation schema, with an example that applies.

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
        "{} is not the schema the types give: run UPDATE_SCHEMA=1 cargo test -p usual-slides --test schema",
        path.display()
    );
}

#[test]
fn the_kept_schema_is_the_types() {
    same("ops/slides.op.schema.json", &usual_slides::schema::op());
}

#[test]
fn the_kept_file_schema_is_the_types() {
    same(
        "files/slides.file.schema.json",
        &usual_slides::schema::file(),
    );
}

#[test]
fn every_kind_of_operation_is_in_the_schema_with_an_example() {
    let kinds = usual_slides::schema::op_kinds();
    let unique: std::collections::BTreeSet<_> = kinds.iter().collect();
    assert_eq!(unique.len(), kinds.len(), "{kinds:?}");
    for kind in [
        "addSlide",
        "pasteFrom",
        "insertText",
        "insertField",
        "updateCells",
        "setChartData",
        "addAsset",
        "addMaster",
        "deleteLayout",
        "restore",
    ] {
        assert!(kinds.iter().any(|k| k == kind), "{kind} in {kinds:?}");
    }
    // Every variant of `Op`: a new one is counted here and given an example in `schema.rs`.
    assert_eq!(kinds.len(), 74);
    let missing: Vec<_> = usual_slides::schema::op_examples()
        .into_iter()
        .filter(|(_, example)| example.is_null())
        .map(|(kind, _)| kind)
        .collect();
    assert!(missing.is_empty(), "no example for {missing:?}");
}

#[test]
fn every_example_applies() {
    let fixture = usual_slides::schema::fixture();
    let mut failures = Vec::new();
    for (kind, example) in usual_slides::schema::op_examples() {
        let op: Result<usual_slides::ops::Op, _> = serde_json::from_value(example.clone());
        match op {
            Err(e) => failures.push(format!("{kind}: {e}")),
            Ok(op) => {
                if let Err(e) = fixture
                    .clone()
                    .apply(&[op], &usual_slides::ops::Context::default())
                {
                    failures.push(format!("{kind}: {e}"));
                }
            }
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
