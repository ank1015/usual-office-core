//! CANVAS-EL-001, -003, -004: the tree of every corpus document equals Chromium's DOM (dumped
//! from Chromium into `corpus/*.dom` with scripts disabled by CSP, so the scripting flag is on).

use std::fmt::Write;
use std::fs;
use std::path::PathBuf;

use crate::html::dump::dump;
use crate::html::parse_document;

pub(crate) fn corpus() -> Vec<(String, String, String)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src/html/tests/corpus");
    let mut files: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "html"))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|p| {
            let html = fs::read_to_string(&p).unwrap();
            let dom = fs::read_to_string(p.with_extension("dom")).unwrap_or_default();
            (
                p.file_name().unwrap().to_string_lossy().into_owned(),
                html,
                dom,
            )
        })
        .collect()
}

#[test]
fn canvas_el_004_corpus_matches_chromium() {
    let corpus = corpus();
    assert!(
        corpus.len() >= 300,
        "the parity corpus has at least 300 documents"
    );
    let mut failures = Vec::new();
    for (name, html, dom) in &corpus {
        let got = dump(&parse_document(html));
        if &got != dom {
            failures.push((name.clone(), got, dom.clone()));
        }
    }
    if !failures.is_empty() {
        let mut report = format!(
            "{} of {} differ from Chromium:\n",
            failures.len(),
            corpus.len()
        );
        for (name, got, want) in failures.iter().take(6) {
            let _ = write!(report, "=== {name}\n--- ours\n{got}--- chromium\n{want}\n");
        }
        for (name, _, _) in &failures {
            let _ = writeln!(report, "{name}");
        }
        panic!("{report}");
    }
}

/// Parity over any directory of `.html` files with Chromium `.dom` dumps beside them, for
/// larger fuzz runs than the corpus: `CANVAS_PARITY_DIR=… cargo test -- --ignored`.
#[test]
#[ignore = "needs CANVAS_PARITY_DIR"]
fn canvas_el_004_parity_dir() {
    let Ok(dir) = std::env::var("CANVAS_PARITY_DIR") else {
        return;
    };
    let mut failures = Vec::new();
    let mut total = 0;
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|x| x != "html") {
            continue;
        }
        total += 1;
        if std::env::var("CANVAS_PARITY_TRACE").is_ok() {
            eprintln!("{}", path.display());
        }
        let html = fs::read_to_string(&path).unwrap();
        let dom = fs::read_to_string(path.with_extension("dom")).unwrap_or_default();
        if dump(&parse_document(&html)) != dom {
            failures.push(path.display().to_string());
        }
    }
    failures.sort();
    assert!(
        failures.is_empty(),
        "{} of {total} differ:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// Writes our dump of `CANVAS_PARITY_FILE` beside it as `.ours`, for diffing by hand.
#[test]
#[ignore = "needs CANVAS_PARITY_FILE"]
fn canvas_el_004_parity_file() {
    let Ok(file) = std::env::var("CANVAS_PARITY_FILE") else {
        return;
    };
    let html = fs::read_to_string(&file).unwrap();
    fs::write(
        PathBuf::from(&file).with_extension("ours"),
        dump(&parse_document(&html)),
    )
    .unwrap();
}
