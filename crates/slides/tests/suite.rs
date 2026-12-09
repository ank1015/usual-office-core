//! The slides engine against the .pptx corpus (`spec/slides/corpus/`): every file opens, saves
//! back byte for byte, and written again from the model has the same content (see
//! `usual_slides::pptx`). Then a few checks of what the model reads from the files.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use usual_ooxml::tree::{self, Child, Node};
use usual_ooxml::zip::Archive;
use usual_slides::Deck;
use usual_slides::pptx::PptxOptions;

/// The generated corpus: `generated/` when it has been made, or made now with Node into the
/// test's own folder (it is git-ignored, so CI makes it).
fn corpus() -> Vec<(String, Vec<u8>)> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus");
    let mut dir = root.join("generated");
    if !dir.join("21-show.ppsx").exists() {
        dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("slides-corpus");
        if !dir.join("21-show.ppsx").exists() {
            let status = std::process::Command::new("node")
                .arg(root.join("make.mjs"))
                .arg(&dir)
                .status()
                .expect("node makes the corpus (spec/slides/corpus/make.mjs)");
            assert!(status.success(), "make.mjs failed");
        }
    }
    let mut files: Vec<(String, Vec<u8>)> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .is_some_and(|e| e == "pptx" || e == "potx" || e == "ppsx")
        })
        .map(|p| {
            (
                p.file_name().unwrap().to_string_lossy().into_owned(),
                std::fs::read(&p).unwrap(),
            )
        })
        .collect();
    files.sort();
    assert_eq!(files.len(), 21, "the generated corpus has 21 files");
    files
}

fn parts(bytes: &[u8]) -> BTreeMap<String, Vec<u8>> {
    let zip = Archive::new(bytes).unwrap();
    zip.names()
        .iter()
        .map(|n| ((*n).to_owned(), zip.read(n).unwrap().unwrap()))
        .collect()
}

/// An element as text that is the same for the same content: names by namespace, attributes
/// sorted without namespace declarations, booleans as 1 and 0, white space between elements
/// left out.
fn canonical(node: &Node, depth: usize, out: &mut Vec<String>) {
    let mut attrs: Vec<String> = node
        .attrs
        .iter()
        .filter(|a| !a.is_declaration())
        .map(|a| {
            let v = match a.value.as_str() {
                "true" => "1",
                "false" => "0",
                v => v,
            };
            format!("{{{}}}{}={v:?}", a.ns, a.local)
        })
        .collect();
    attrs.sort();
    out.push(format!(
        "{}{{{}}}{} {}",
        "  ".repeat(depth),
        node.ns,
        node.local,
        attrs.join(" ")
    ));
    let mixed = node.elements().next().is_some();
    for c in &node.children {
        match c {
            Child::Element(e) => canonical(e, depth + 1, out),
            Child::Text(t) if !(mixed && t.trim().is_empty()) => {
                out.push(format!("{}{t:?}", "  ".repeat(depth + 1)));
            }
            Child::Text(_) => {}
        }
    }
}

fn canonical_part(name: &str, bytes: &[u8]) -> Option<Vec<String>> {
    let root = tree::parse(tree::text_of(bytes).ok()?).ok()?;
    let mut out = Vec::new();
    canonical(&root, 0, &mut out);
    // The order of relationships and content types means nothing (OPC).
    if Path::new(name).extension().is_some_and(|e| e == "rels") || name == "[Content_Types].xml" {
        let head = out.remove(0);
        out.sort();
        out.insert(0, head);
    }
    Some(out)
}

/// What differs between two files' parts, when their content is not the same.
fn content_differences(a: &[u8], b: &[u8]) -> Vec<String> {
    let (a, b) = (parts(a), parts(b));
    let mut problems = Vec::new();
    let names: BTreeSet<&String> = a.keys().chain(b.keys()).collect();
    for name in names {
        let (Some(x), Some(y)) = (a.get(name), b.get(name)) else {
            problems.push(format!("{name}: only in one"));
            continue;
        };
        if x == y {
            continue;
        }
        match (canonical_part(name, x), canonical_part(name, y)) {
            (Some(cx), Some(cy)) if cx == cy => {}
            (Some(cx), Some(cy)) => {
                let at = cx
                    .iter()
                    .zip(&cy)
                    .position(|(l, r)| l != r)
                    .unwrap_or(cx.len().min(cy.len()));
                problems.push(format!(
                    "{name}: line {at}\n  was: {}\n  now: {}",
                    cx.get(at).map_or("(end)", String::as_str),
                    cy.get(at).map_or("(end)", String::as_str)
                ));
            }
            _ => problems.push(format!("{name}: different bytes")),
        }
    }
    problems
}

#[test]
fn every_corpus_file_opens_and_saves_back_with_the_same_content() {
    let mut failures = Vec::new();
    for (name, bytes) in corpus() {
        let deck = match Deck::from_pptx(&bytes) {
            Ok(d) => d,
            Err(e) => {
                failures.push(format!("{name} does not open: {e}"));
                continue;
            }
        };
        assert!(!deck.slides.is_empty(), "{name} has slides");
        // Untouched: every part as it was opened, byte for byte.
        let saved = deck.to_pptx(&PptxOptions::default());
        let (before, after) = (parts(&bytes), parts(&saved));
        assert_eq!(
            before.keys().collect::<Vec<_>>(),
            after.keys().collect::<Vec<_>>(),
            "{name}: the same parts"
        );
        for (part, b) in &before {
            assert!(
                after[part] == *b,
                "{name}: {part} is byte for byte the same"
            );
        }
        // Written from the model: the same content.
        let rewritten = deck.to_pptx(&PptxOptions {
            from_model: true,
            ..PptxOptions::default()
        });
        for p in content_differences(&bytes, &rewritten) {
            failures.push(format!("{name}: {p}"));
        }
        // And opened again, the same deck.
        let again = Deck::from_pptx(&rewritten).unwrap();
        let ids = |d: &Deck| d.slides.iter().map(|s| s.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&deck), ids(&again), "{name}: the same slide ids");
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
