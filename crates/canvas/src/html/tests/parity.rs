//! CANVAS-EL-001, -003, -004: the tree of every corpus document equals Chromium's DOM (dumped
//! from Chromium into `spec/acceptance/fixtures/canvas-parse/*.dom` with scripts disabled by CSP,
//! so the scripting flag is on).

use std::fmt::Write;
use std::fs;
use std::path::PathBuf;

use crate::html::dump::dump;
use crate::html::parse_document;

pub(crate) fn corpus() -> Vec<(String, String, String)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../spec/acceptance/fixtures/canvas-parse");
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
/// larger fuzz runs than the corpus: `CANVAS_PARITY_DIR=… cargo test -- --ignored`. Each
/// document's render form (runtime slot and composed blocks included) must also parse to its
/// tree (CANVAS-EL-009).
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
        let ours = parse_document(&html);
        if dump(&ours) != dom {
            failures.push(path.display().to_string());
        }
        if !render_parity(&html, &ours) {
            failures.push(format!("{} (render form)", path.display()));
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

/// Whether the render form of `html` (runtime slot and composed blocks included), its blocks
/// taken out, parses to `tree` (CANVAS-EL-009).
fn render_parity(html: &str, tree: &crate::html::Tree) -> bool {
    let mut b = crate::html::Budget::new();
    let d = crate::html::FrameDoc::open(html.to_string(), &[], 1, &mut b)
        .unwrap()
        .0;
    let ctx = crate::html::FormContext {
        runtime: std::env::var("CANVAS_NO_RUNTIME")
            .is_err()
            .then_some("<script data-uo-runtime></script>"),
        tokens_css: Some(":root{--a:1}"),
        component_head: Some("<style data-uo-component-css>.a{}</style>"),
        ..crate::html::FormContext::default()
    };
    let mut r = parse_document(&d.render(&ctx).html);
    for n in r.elements().collect::<Vec<_>>() {
        r.el_mut(n).attrs.retain(|a| a.name != "data-uo-id");
    }
    let runtime: Vec<_> = r
        .elements()
        .filter(|&n| {
            let e = r.el(n);
            ["data-uo-runtime", "data-uo-tokens", "data-uo-component-css"]
                .iter()
                .any(|a| e.attr(a).is_some())
        })
        .collect();
    for n in runtime {
        r.detach(n);
    }
    dump(&r) == dump(tree)
}

/// The render form of every corpus document, runtime slot and composed blocks included,
/// parses to its tree (CANVAS-EL-009).
#[test]
fn canvas_el_009_corpus_render_form_parity() {
    let failures: Vec<String> = corpus()
        .into_iter()
        .filter(|(_, html, _)| !render_parity(html, &parse_document(html)))
        .map(|(name, _, _)| name)
        .collect();
    assert!(failures.is_empty(), "render forms differ: {failures:?}");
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
