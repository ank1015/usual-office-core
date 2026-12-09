//! The slides engine against the .pptx corpus (`spec/slides/corpus/`): every file opens, saves
//! back byte for byte, and written again from the model has the same content (see
//! `usual_slides::pptx`). Then a few checks of what the model reads from the files.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use usual_ooxml::tree::{self, Child, Node};
use usual_ooxml::zip::Archive;
use usual_slides::Deck;
use usual_slides::drawingml::Color;
use usual_slides::model::Owner;
use usual_slides::pptx::PptxOptions;

/// The corpus: the generated half (`generated/` when it has been made, or made now with Node
/// into the test's own folder, as it is git-ignored) and the PowerPoint-saved half, committed.
fn corpus() -> Vec<(String, Vec<u8>)> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus");
    let mut files = generated();
    files.extend(decks_in(&root.join("powerpoint"), "powerpoint/"));
    assert_eq!(
        files.len(),
        21 + 23,
        "the corpus has 21 generated files and 23 PowerPoint saved"
    );
    files
}

fn decks_in(dir: &Path, prefix: &str) -> Vec<(String, Vec<u8>)> {
    let mut files: Vec<(String, Vec<u8>)> = std::fs::read_dir(dir)
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .is_some_and(|e| e == "pptx" || e == "potx" || e == "ppsx")
        })
        .map(|p| {
            (
                format!("{prefix}{}", p.file_name().unwrap().to_string_lossy()),
                std::fs::read(&p).unwrap(),
            )
        })
        .collect();
    files.sort();
    files
}

fn generated() -> Vec<(String, Vec<u8>)> {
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
    let files = decks_in(&dir, "");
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
        if before.keys().ne(after.keys()) {
            failures.push(format!("{name}: other parts"));
        }
        for (part, b) in &before {
            if after.get(part) != Some(b) {
                failures.push(format!("{name}: {part} is not byte for byte the same"));
            }
        }
        // Written from the model: the same content.
        let rewritten = deck.to_pptx(&PptxOptions {
            from_model: true,
            ..PptxOptions::default()
        });
        for p in content_differences(&bytes, &rewritten) {
            failures.push(format!("{name}: {p}"));
        }
        // And opened again, the same deck, with the same ids.
        let json = deck.to_json(true);
        let again = Deck::from_pptx(&rewritten).unwrap().to_json(true);
        if let Some(d) = first_difference(&json, &again) {
            failures.push(format!("{name}: opened again, another deck at {d}"));
        }
        // The native file: toJson, fromJson, toJson gives the same text, and the deck it
        // opens saves the same content.
        let opened = Deck::from_json(&json, None).unwrap();
        if let Some(d) = first_difference(&json, &opened.to_json(true)) {
            failures.push(format!("{name}: other JSON again at {d}"));
        }
        for p in content_differences(&bytes, &opened.to_pptx(&PptxOptions::default())) {
            failures.push(format!("{name} from JSON: {p}"));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// Where two texts first differ, with a little of each.
fn first_difference(a: &str, b: &str) -> Option<String> {
    let at = a
        .bytes()
        .zip(b.bytes())
        .position(|(x, y)| x != y)
        .or_else(|| (a.len() != b.len()).then(|| a.len().min(b.len())))?;
    let near = |s: &str| {
        let from = s.floor_char_boundary(at.saturating_sub(60));
        let to = s.ceil_char_boundary((at + 60).min(s.len()));
        s[from..to].to_owned()
    };
    Some(format!("{at}: {:?} / {:?}", near(a), near(b)))
}

fn open(name: &str) -> Deck {
    let bytes = corpus().into_iter().find(|(n, _)| n == name).unwrap().1;
    Deck::from_pptx(&bytes).unwrap()
}

/// SLIDES-MODEL-008, SLIDES-TEXT-012: placeholders inherit from their layout's and master's,
/// and text from the master's text styles.
#[test]
fn objects_inherit_from_layout_master_and_text_styles() {
    let deck = open("01-minimal.pptx");
    // The empty centre title takes its place and size from the Title Slide layout's, its
    // 60 pt from the layout's list style, and its font from the master's title style.
    assert_eq!(deck.inherits("s256-2", "position").as_deref(), Some("l1-2"));
    assert_eq!(deck.inherits("s256-2", "fontSize").as_deref(), Some("l1-2"));
    assert_eq!(
        deck.inherits("s256-2", "font").as_deref(),
        Some("master:m1:title:1")
    );
    assert_eq!(
        deck.inherits("s256-3", "font").as_deref(),
        Some("master:m1:body:1")
    );
    let slide = deck.resolved_slide("s256").unwrap();
    let title = slide.shapes.iter().find(|s| s.id == "s256-2").unwrap();
    let layout_title = deck.resolved_shape("l1-2").unwrap();
    assert_eq!(title.transform, layout_title.transform);
    assert_eq!(
        title.text.as_ref().unwrap().paragraphs[0].end.sz,
        Some(6000)
    );

    // Body levels come from the master's body style: 28, 24 and 20 pt.
    let deck = open("02-layouts.pptx");
    let content = deck.resolved_shape("s257-3").unwrap();
    let sizes: Vec<_> = content
        .text
        .unwrap()
        .paragraphs
        .iter()
        .map(|p| p.runs[0].props.sz)
        .collect();
    assert_eq!(sizes, [Some(2800), Some(2400), Some(2000)]);
    assert_eq!(
        deck.inherits("s257-2", "fontSize").as_deref(),
        Some("master:m1:title:1")
    );
}

/// SLIDES-THEME-003, SLIDES-MODEL-010: colour map overrides and the background chain.
#[test]
fn colour_maps_and_backgrounds_follow_slide_layout_master() {
    let deck = open("10-structure.pptx");
    let colour = |id: &str, name: &str| {
        deck.scope(Owner::Slide(deck.slide(id).unwrap()))
            .color(&Color::scheme(name))
    };
    // s261 maps tx1 and bg1 the other way round.
    assert_eq!(colour("s256", "tx1"), colour("s261", "bg1"));
    assert_eq!(colour("s256", "bg1"), colour("s261", "tx1"));
    assert_ne!(colour("s261", "tx1"), colour("s261", "bg1"));
    let from = |id: &str| deck.resolved_slide(id).unwrap().background.map(|b| b.from);
    assert_eq!(from("s256").as_deref(), Some("m1"));
    assert_eq!(from("s257").as_deref(), Some("s257"));
}

/// SLIDES-PPTX-004: what the deck does not model is kept: parts, objects and extensions.
#[test]
fn unknown_parts_objects_and_extensions_are_kept() {
    let deck = open("14-kept-objects.pptx");
    let kept: Vec<_> = deck.kept.iter().map(|k| k.path.as_str()).collect();
    for path in [
        "ppt/embeddings/Microsoft_Excel_Worksheet.xlsx",
        "ppt/drawings/vmlDrawing1.vml",
        "ppt/ink/ink1.xml",
        "customXml/item1.xml",
    ] {
        assert!(kept.contains(&path), "{path} is kept");
    }
    assert!(
        deck.asset("model3d1").is_some(),
        "the 3D model's bytes are an asset"
    );
    // The ink and OLE object are objects with ids, in mc:AlternateContent.
    assert!(deck.shape("s256-3").is_some() && deck.shape("s257-3").is_some());
    let json = deck.to_json(true);
    assert!(
        json.contains("a14:m") && json.contains("am3d:model3d"),
        "unknown elements are kept in place"
    );
}

/// SLIDES-PPTX-001, SLIDES-MODEL-002: what does not open, and why.
#[test]
fn files_that_do_not_open_say_why() {
    let err = Deck::from_pptx(b"not a zip").unwrap_err();
    assert_eq!(err.code(), "invalid_file");
    let mut ole = vec![0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    ole.resize(1024, 0);
    let err = Deck::from_pptx(&ole).unwrap_err();
    assert_eq!(err.code(), "invalid_file");
    assert!(err.message().contains("97"), "{}", err.message());

    let deck = open("07-pictures-media.pptx");
    let json = deck.to_json(true);
    let broken = json.replacen("\"layout\":\"l", "\"layout\":\"missing", 1);
    assert_eq!(
        Deck::from_json(&broken, None).unwrap_err().code(),
        "invalid_file"
    );
    let other = json.replacen("usual-office/slides", "usual-office/sheets", 1);
    assert_eq!(
        Deck::from_json(&other, None).unwrap_err().code(),
        "invalid_file"
    );
    // Without asset data, the pictures open empty and are listed as missing.
    let opened = Deck::from_json(&deck.to_json(false), None).unwrap();
    assert!(opened.missing_assets().contains(&"image1"));
}

/// SLIDES-MOTION-003 to -005: the timing tree is read into effects, and an edit writes it back
/// as `PowerPoint` arranges it, with each preset as `PowerPoint` writes it.
#[test]
fn animations_are_read_as_effects_and_written_as_powerpoint_writes_them() {
    use usual_slides::motion::{self, Start};
    let deck = open("12-animations.pptx");
    let s = &deck.slides[0];
    let effects = motion::effects(s);
    let named: Vec<_> = effects
        .iter()
        .map(|e| (e.preset.as_str(), e.start))
        .collect();
    assert_eq!(
        named,
        [
            ("appear", Start::OnClick),
            ("fade", Start::OnClick),
            ("flyIn", Start::AfterPrevious)
        ]
    );
    assert_eq!(effects[2].direction.as_deref(), Some("fromBottom"));
    // PowerPoint's own: every preset its Animation pane made is named, with its timing.
    let web = open("powerpoint/p04-animations.pptx");
    let all: Vec<_> = web.slides.iter().flat_map(motion::effects).collect();
    assert_eq!(all.len(), 17);
    assert!(all.iter().all(|e| e.preset != "custom"), "{all:#?}");
    let with = all.iter().find(|e| e.start == Start::WithPrevious).unwrap();
    assert_eq!(
        (with.preset.as_str(), with.delay, with.duration),
        ("fade", 500, 1250)
    );
    for s in &deck.slides {
        let timing = s.xml.timing.clone();
        let mut again = timing.clone();
        motion::put(
            &mut again,
            motion::take(timing.as_deref().unwrap()).unwrap(),
        );
        assert_eq!(again, timing, "{}: the same tree, put back", s.id);
        for (placed, e) in motion::take(timing.as_deref().unwrap())
            .unwrap()
            .iter()
            .zip(motion::effects(s))
        {
            let spid = motion::drawing_id(s, e.shape.as_deref().unwrap()).unwrap();
            let mut made = motion::preset_node(
                &e.id,
                &e.class,
                &e.preset,
                e.direction.as_deref(),
                spid,
                Some(e.duration),
            )
            .unwrap();
            let mut file = placed.node.clone();
            for n in [&mut made, &mut file] {
                usual_slides::timing::walk_nodes_mut(std::slice::from_mut(n), &mut |x| {
                    if let Some(c) = x.c_tn_mut() {
                        c.id = None;
                    }
                });
                let c = n.c_tn_mut().unwrap();
                (c.node_type, c.st_cond_lst, c.grp_id) = (None, None, None);
            }
            assert_eq!(made, file, "{}: {} as PowerPoint writes it", s.id, e.preset);
        }
    }
}

/// SLIDES-MODEL-001, SLIDES-THEME-007: a new deck, in the Usual theme.
#[test]
fn a_new_deck_has_the_usual_theme_master_and_eleven_layouts() {
    use usual_slides::template::NewSize;
    let deck = Deck::create(NewSize::Widescreen).unwrap();
    assert_eq!((deck.size.width, deck.size.height), (12_192_000, 6_858_000));
    let layouts: Vec<_> = deck.masters[0]
        .layouts
        .iter()
        .map(|l| l.id.as_str())
        .collect();
    assert_eq!(
        layouts,
        [
            "l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8", "l9", "l10", "l11"
        ]
    );
    assert_eq!(
        (deck.slides[0].id.as_str(), deck.slides[0].layout.as_str()),
        ("s1", "l1")
    );
    assert_eq!(deck.slides[0].revision, 1);
    let title = deck.resolved_shape("s1-1").unwrap();
    let p = &title.text.unwrap().paragraphs[0];
    assert_eq!(
        (p.end.sz, p.props.algn.as_deref()),
        (Some(6000), Some("ctr"))
    );
    let l2_title = deck.resolved_shape("l2-2").unwrap();
    assert_eq!(
        l2_title.text.unwrap().paragraphs[0].runs[0].props.sz,
        Some(4400)
    );
    // It saves as a file that opens again with the same content.
    let bytes = deck.to_pptx(&PptxOptions::default());
    let again = Deck::from_pptx(&bytes).unwrap();
    assert!(content_differences(&bytes, &again.to_pptx(&PptxOptions::default())).is_empty());
    let standard = Deck::create(NewSize::Standard).unwrap();
    assert_eq!(standard.size.width, 9_144_000);
}
