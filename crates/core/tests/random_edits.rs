//! DOCS-MODEL-004/006. Random edit sequences: consecutive typing and single edits take the
//! engine's fast paths, while a document reopened before each batch, given the batch behind an
//! edit that changes nothing, takes the general one. Both must give the same results, reverses,
//! saved files and views, and every reverse must restore the document.
#[path = "support/random_edits.rs"]
mod random_edits;
#[path = "../examples/perf/workloads.rs"]
mod workloads;

use random_edits::{Edits, Step};
use serde_json::Value;
use usual_core::{Document, Op, Suggestion};

fn ops(values: &[Value]) -> Option<Vec<Op>> {
    values
        .iter()
        .map(|v| serde_json::from_value(v.clone()).ok())
        .collect()
}

fn view(doc: &Document) -> String {
    serde_json::to_string(&doc.view()).unwrap()
}

fn run(start: &str, seed: u64, steps: usize) {
    let mut doc = Document::from_json(start).unwrap();
    let mut edits = Edits::new(seed);
    let mut undo: Vec<Vec<Op>> = Vec::new();
    for step in 0..steps {
        let before = doc.to_json();
        let mut reference = Document::from_json(&before).unwrap();
        let file: Value = serde_json::from_str(&before).unwrap();
        let batch = match edits.step(&file) {
            Step::Apply(values) => ops(&values),
            Step::Suggest(values, mark) => ops(&values).and_then(|batch| {
                let mark: Suggestion = serde_json::from_value(mark).unwrap();
                let converted = doc.suggest_edits(&batch, &mark);
                assert_eq!(converted, reference.suggest_edits(&batch, &mark));
                converted.ok()
            }),
            Step::Undo => undo.pop(),
        };
        let Some(batch) = batch else { continue };
        let shown = format!("seed {seed} step {step}: {batch:?}");
        let result = doc.apply(batch.clone());
        // Deciding on no suggestions changes nothing and makes the batch a general one.
        let nothing = Op::AcceptSuggestions {
            ids: Some(Vec::new()),
            category: None,
        };
        let general = std::iter::once(nothing).chain(batch).collect();
        assert_eq!(result, reference.apply(general), "{shown}");
        assert_eq!(doc.to_json(), reference.to_json(), "{shown}");
        assert_eq!(view(&doc), view(&reference), "{shown}");
        match result {
            Ok(reverse) if !reverse.is_empty() => undo.push(reverse),
            Ok(_) => {}
            Err(_) => assert_eq!(doc.to_json(), before, "{shown}"),
        }
    }
}

#[test]
fn random_edits_match_a_document_reopened_before_each() {
    let base: Value = serde_json::from_str(&Document::default().to_json()).unwrap();
    let mut starts: Vec<String> = random_edits::starts(&base)
        .iter()
        .map(Value::to_string)
        .collect();
    starts.push(workloads::workload(false).to_json());
    for seed in 0..24 {
        for (i, start) in starts.iter().enumerate() {
            run(start, seed * 10 + i as u64, 120);
        }
    }
}
