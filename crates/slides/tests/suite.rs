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
        22 + 23,
        "the corpus has 22 generated files and 23 PowerPoint saved"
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
    if !dir.join("22-embedded-font.pptx").exists() {
        dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("slides-corpus");
        if !dir.join("22-embedded-font.pptx").exists() {
            let status = std::process::Command::new("node")
                .arg(root.join("make.mjs"))
                .arg(&dir)
                .status()
                .expect("node makes the corpus (spec/slides/corpus/make.mjs)");
            assert!(status.success(), "make.mjs failed");
        }
    }
    let files = decks_in(&dir, "");
    assert_eq!(files.len(), 22, "the generated corpus has 22 files");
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
        // Laid out (SLIDES-RENDER-001): every slide, with a text item for each object's text
        // and an outline for each shape's geometry.
        failures.extend(lays_out(&name, &deck));
        if name.contains("p02-comments") {
            modern_comments(deck);
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// SLIDES-AGENT-012: `PowerPoint`'s modern thread opens with its replies and authors, takes a
/// reply, and saves back with it; the parts it does not touch stay byte for byte.
fn modern_comments(mut deck: Deck) {
    let threads = deck.comments(None).unwrap();
    assert_eq!(threads.len(), 2);
    let (t, r) = (&threads[0], &threads[1]);
    assert_eq!(t.messages.len(), 2);
    assert_eq!(t.messages[1].text, "A reply in the same thread.");
    assert_eq!(t.messages[0].author.as_ref().unwrap().name, "Corpus Author");
    assert!(t.shape.is_some() && !t.resolved && r.resolved && r.shape.is_none());
    let before = deck.to_pptx(&PptxOptions::default());
    let id = t.id.clone();
    run(
        &mut deck,
        serde_json::json!({ "type": "replyComment", "comment": id, "id": "x1", "text": "Done" }),
    )
    .unwrap();
    let saved = deck.to_pptx(&PptxOptions::default());
    let again = Deck::from_pptx(&saved).unwrap();
    let t = &again.comments(None).unwrap()[0];
    assert_eq!(
        t.messages
            .iter()
            .map(|m| m.text.as_str())
            .collect::<Vec<_>>(),
        [
            "A comment anchored to the title.",
            "A reply in the same thread.",
            "Done"
        ]
    );
    let (a, b) = (parts(&before), parts(&saved));
    let changed: Vec<&String> = a.keys().filter(|k| a.get(*k) != b.get(*k)).collect();
    assert_eq!(
        changed,
        [
            "ppt/authors.xml",
            "ppt/comments/modernComment_100_68C49C6.xml"
        ]
    );
}

fn lays_out(name: &str, deck: &Deck) -> Vec<String> {
    use usual_slides::display::{DisplayOptions, Item, text::FixedMeasurer};
    let m = FixedMeasurer;
    let options = DisplayOptions::default();
    let mut failures = Vec::new();
    for slide in &deck.slides {
        let list = match deck.display_list(&slide.id, &options, Some(&m)) {
            Ok(l) => l,
            Err(e) => {
                failures.push(format!("{name}: {} does not lay out: {e}", slide.id));
                continue;
            }
        };
        let items: Vec<&Item> = list.items.iter().flat_map(Item::flatten).collect();
        // Groups size their children's boxes, not their lines and text: every matrix is rigid,
        // but a 3D camera's turn, drawn flat (SLIDES-SHAPE-009).
        let turned: BTreeSet<&str> = items
            .iter()
            .filter_map(|i| match i {
                Item::Path(p) if p.effects.as_ref().is_some_and(|e| e.approximated) => {
                    Some(p.id.as_str())
                }
                _ => None,
            })
            .collect();
        for i in &items {
            if turned.contains(i.id()) {
                continue;
            }
            let t = match i {
                Item::Path(p) => p.transform,
                Item::Text(t) => t.transform,
                Item::Image(p) => p.transform,
                _ => continue,
            };
            if (t[0].hypot(t[1]) - 1.0).abs() > 1e-3 || (t[2].hypot(t[3]) - 1.0).abs() > 1e-3 {
                failures.push(format!("{name}: {} is drawn scaled: {t:?}", i.id()));
            }
        }
        let mut shapes = Vec::new();
        usual_slides::model::walk(Owner::Slide(slide).shapes(), &mut |s| shapes.push(s));
        for s in shapes {
            let visible =
                s.non_visual().and_then(|n| n.hidden) != Some(true) && s.transform().is_some();
            let text = s.text_body().is_some_and(|b| !b.plain_text().is_empty());
            if visible
                && text
                && !items
                    .iter()
                    .any(|i| matches!(i, Item::Text(t) if t.id == s.id()))
            {
                failures.push(format!("{name}: {}'s text is not laid out", s.id()));
            }
            let preset = s
                .shape_props()
                .and_then(|p| p.geometry.as_deref())
                .and_then(|g| match g {
                    usual_slides::drawingml::geometry::Geometry::Preset(p) => p.prst.clone(),
                    usual_slides::drawingml::geometry::Geometry::Custom(_) => None,
                });
            if let Some(p) =
                preset.filter(|p| !usual_slides::drawingml::geometry::presets().contains_key(p))
            {
                failures.push(format!("{name}: {} has the unknown preset {p}", s.id()));
            }
        }
    }
    for master in &deck.masters {
        if let Err(e) = deck.master_layer(&master.id, &options, Some(&m)) {
            failures.push(format!("{name}: {}'s layer: {e}", master.id));
        }
        for l in &master.layouts {
            if let Err(e) = deck.layout_layer(&l.id, &options, Some(&m)) {
                failures.push(format!("{name}: {}'s layer: {e}", l.id));
            }
        }
    }
    failures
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
    let all: Vec<_> = web.slides.iter().flat_map(|s| motion::effects(s)).collect();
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

fn run(
    deck: &mut Deck,
    ops: serde_json::Value,
) -> Result<usual_slides::ops::Applied, usual_slides::Error> {
    let ops: Vec<usual_slides::ops::Op> = match ops {
        serde_json::Value::Array(_) => serde_json::from_value(ops).unwrap(),
        one => vec![serde_json::from_value(one).unwrap()],
    };
    let context = usual_slides::ops::Context {
        author: usual_slides::ops::Author {
            id: "a1".into(),
            kind: usual_slides::ops::AuthorKind::Agent,
            name: "Agent".into(),
        },
        at: 1_765_000_000_000,
        if_revision: None,
    };
    deck.apply(&ops, &context)
}

fn kinds(applied: &usual_slides::ops::Applied) -> Vec<String> {
    applied.changes.iter().map(|c| c.kind.clone()).collect()
}

fn plain_text(deck: &Deck, id: &str) -> String {
    deck.shape(id)
        .unwrap()
        .1
        .text_body()
        .map(usual_slides::drawingml::text::TextBody::plain_text)
        .unwrap_or_default()
}

/// A deck's JSON without what every batch moves.
fn without_revisions(d: &Deck) -> serde_json::Value {
    fn clean(v: &mut serde_json::Value) {
        match v {
            serde_json::Value::Object(m) => {
                m.remove("revision");
                m.remove("updatedBy");
                m.remove("updatedAt");
                m.values_mut().for_each(clean);
            }
            serde_json::Value::Array(a) => a.iter_mut().for_each(clean),
            _ => {}
        }
    }
    let mut v: serde_json::Value = serde_json::from_str(&d.to_json(false)).unwrap();
    clean(&mut v);
    v
}

fn code(e: Result<usual_slides::ops::Applied, usual_slides::Error>) -> &'static str {
    e.err().map_or("ok", |e| e.code())
}

#[allow(clippy::too_many_lines)]
/// README "Operations", SLIDES-AGENT-002 to -005: batches, records, revisions, reverses (every
/// batch here is also checked by verify-reverse to undo exactly).
#[test]
fn operations_apply_in_batches_with_records_revisions_and_reverses() {
    use serde_json::json;
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let start = deck.clone();
    let mut reverses = Vec::new();

    // Slides (SLIDES-MODEL-006): placeholders s2-1 (title) and s2-2 (content).
    let a = run(
        &mut deck,
        json!({ "type": "addSlide", "id": "s2", "layout": "l2" }),
    )
    .unwrap();
    assert_eq!(kinds(&a), ["slide.created"]);
    let ids: Vec<_> = Owner::Slide(deck.slide("s2").unwrap())
        .shapes()
        .iter()
        .map(|s| s.id().to_owned())
        .collect();
    assert_eq!(ids, ["s2-1", "s2-2"]);
    assert_eq!((deck.slide("s2").unwrap().revision, deck.revision), (1, 1));
    reverses.push(a.reverse);
    assert_eq!(
        code(run(
            &mut deck,
            json!({ "type": "addSlide", "id": "s2-1", "layout": "l2" })
        )),
        "duplicate_id"
    );

    // One text.changed and one shape.changed with fields x, y (SLIDES-AGENT-002).
    let a = run(
        &mut deck,
        json!([
            { "type": "insertText", "target": "s1-1", "at": 0, "text": "Hello" },
            { "type": "updateShape", "shape": "s1-2", "set": { "x": 10, "y": 20 } },
        ]),
    )
    .unwrap();
    assert_eq!(kinds(&a), ["text.changed", "shape.changed"]);
    assert_eq!(a.changes[1].fields["fields"], json!(["x", "y"]));
    assert_eq!(
        deck.slide("s1").unwrap().updated_by.as_ref().unwrap().kind,
        usual_slides::ops::AuthorKind::Agent
    );
    reverses.push(a.reverse);
    // A placeholder's x set to null takes its layout's place again.
    let a = run(
        &mut deck,
        json!({ "type": "updateShape", "shape": "s1-2", "set": { "x": null } }),
    )
    .unwrap();
    assert!(deck.shape("s1-2").unwrap().1.transform().is_none());
    reverses.push(a.reverse);

    // Revisions and conflicts (SLIDES-AGENT-003, -004), dry runs (-005).
    let s1 = deck.slide("s1").unwrap().revision;
    assert_eq!(s1, 3);
    let ops: Vec<usual_slides::ops::Op> = serde_json::from_value(
        json!([{ "type": "insertText", "target": "s1-1", "at": 5, "text": "!" }]),
    )
    .unwrap();
    let context = usual_slides::ops::Context {
        if_revision: Some([("s1".to_owned(), 2)].into()),
        ..usual_slides::ops::Context::default()
    };
    let e = deck.apply(&ops, &context).unwrap_err();
    assert_eq!(
        (e.code(), e.details().cloned()),
        (
            "conflict",
            Some(json!({ "revisions": [{ "id": "s1", "revision": 3 }] }))
        )
    );
    let dry = deck
        .dry_run(&ops, &usual_slides::ops::Context::default())
        .unwrap();
    assert_eq!(
        (kinds(&dry), deck.revision),
        (vec!["text.changed".to_owned()], 3)
    );
    // A batch that changes nothing moves no revision; a refused one changes nothing.
    let none = run(
        &mut deck,
        json!({ "type": "updateSlide", "slide": "s1", "set": { "hidden": false } }),
    )
    .unwrap();
    assert!(none.changes.is_empty() && deck.revision == 3);
    let before = deck.to_json(true);
    assert_eq!(
        code(run(
            &mut deck,
            json!([{ "type": "insertText", "target": "s1-1", "at": 0, "text": "x" }, { "type": "addShape", "id": "r1", "on": "s1", "kind": "shape", "rotation": 450 }])
        )),
        "invalid_value"
    );
    assert_eq!(deck.to_json(true), before);

    // Moving and sections (SLIDES-MODEL-011): sections at 0 and 3 of six slides.
    for n in 3..=6 {
        reverses.push(
            run(
                &mut deck,
                json!({ "type": "addSlide", "id": format!("s{n}"), "layout": "l6" }),
            )
            .unwrap()
            .reverse,
        );
    }
    let order = |d: &Deck| {
        d.slides
            .iter()
            .map(|s| s.id.clone())
            .collect::<Vec<_>>()
            .join(" ")
    };
    let a = run(
        &mut deck,
        json!([
            { "type": "addSection", "id": "intro", "name": "Intro", "at": 0 },
            { "type": "addSection", "id": "body", "name": "Body", "at": 3 },
            { "type": "moveSection", "section": "body", "to": 0 },
        ]),
    )
    .unwrap();
    assert_eq!(order(&deck), "s4 s5 s6 s1 s2 s3");
    assert_eq!(
        deck.section_views()
            .iter()
            .map(|s| (s.name.as_str(), s.start))
            .collect::<Vec<_>>(),
        [("Body", 0), ("Intro", 3)]
    );
    reverses.push(a.reverse);
    let a = run(
        &mut deck,
        json!({ "type": "moveSlides", "slides": ["s3"], "to": 0 }),
    )
    .unwrap();
    assert_eq!(order(&deck), "s3 s4 s5 s6 s1 s2");
    assert_eq!(kinds(&a), ["slide.moved", "deck.meta"]);
    reverses.push(a.reverse);
    // Dropped under Intro's header, a slide joins Intro; and back under Body's last slide.
    let starts = |d: &Deck| {
        d.section_views()
            .iter()
            .map(|s| s.start)
            .collect::<Vec<_>>()
    };
    for (section, want) in [("intro", [0, 3]), ("body", [0, 4])] {
        run(
            &mut deck,
            json!({ "type": "moveSlides", "slides": ["s6"], "to": 3, "section": section }),
        )
        .unwrap();
        assert_eq!(
            (order(&deck).as_str(), starts(&deck)),
            ("s3 s4 s5 s6 s1 s2", want.to_vec())
        );
    }
    assert!(
        run(
            &mut deck,
            json!({ "type": "moveSlides", "slides": ["s6"], "to": 3, "section": "x" })
        )
        .is_err()
    );
    let a = run(
        &mut deck,
        json!({ "type": "deleteSection", "section": "intro", "slides": "delete" }),
    )
    .unwrap();
    assert_eq!(order(&deck), "s3 s4 s5 s6");
    reverses.push(a.reverse);

    // Changing the layout (SLIDES-MODEL-009): Title and Content to Two Content.
    let a = run(
        &mut deck,
        json!([
            { "type": "addSlide", "id": "s8", "layout": "l2" },
            { "type": "insertText", "target": "s8-2", "at": 0, "text": "Point" },
            { "type": "setLayout", "slides": ["s8"], "layout": "l4" },
        ]),
    )
    .unwrap();
    let shapes: Vec<_> = Owner::Slide(deck.slide("s8").unwrap())
        .shapes()
        .iter()
        .map(|s| (s.id().to_owned(), s.placeholder().and_then(|p| p.idx)))
        .collect();
    assert_eq!(
        shapes,
        [
            ("s8-1".to_owned(), None),
            ("s8-2".to_owned(), Some(1)),
            ("s8-3".to_owned(), Some(2))
        ]
    );
    assert_eq!(plain_text(&deck, "s8-2"), "Point");
    reverses.push(a.reverse);
    reverses.push(
        run(
            &mut deck,
            json!({ "type": "deleteSlides", "slides": ["s8"] }),
        )
        .unwrap()
        .reverse,
    );

    // Objects (SLIDES-SHAPE).
    let a = run(&mut deck, json!({ "type": "addShape", "id": "r1", "on": "s3", "kind": "shape", "geometry": "rect", "x": 100, "y": 100, "width": 200, "height": 100, "text": "Box" })).unwrap();
    assert_eq!(kinds(&a), ["shape.created"]);
    reverses.push(a.reverse);
    reverses.push(run(&mut deck, json!({ "type": "addShape", "id": "r2", "on": "s3", "kind": "shape", "geometry": "ellipse", "x": 400, "y": 100, "width": 100, "height": 100 })).unwrap().reverse);
    let a = run(&mut deck, json!({ "type": "updateShape", "shape": "r1", "set": { "locks": { "move": true }, "fill": { "type": "solid", "color": "#ff0000" }, "line": { "width": 2, "tail": { "type": "triangle", "width": "lg", "length": "lg" } } } })).unwrap();
    reverses.push(a.reverse);
    assert_eq!(
        code(run(
            &mut deck,
            json!({ "type": "updateShape", "shape": "r1", "set": { "x": 5 } })
        )),
        "locked"
    );
    let a = run(&mut deck, json!([{ "type": "group", "id": "g1", "shapes": ["r1", "r2"] }, { "type": "restack", "shapes": ["g1"], "to": "back" }])).unwrap();
    assert_eq!(deck.shape("g1").unwrap().1.children().len(), 2);
    reverses.push(a.reverse);
    let a = run(&mut deck, json!({ "type": "ungroup", "group": "g1" })).unwrap();
    assert!(deck.shape("g1").is_none() && deck.shape("r2").is_some());
    reverses.push(a.reverse);

    // Text (SLIDES-TEXT).
    let a = run(&mut deck, json!([
        { "type": "setPlainText", "target": "r1", "text": "Hello\nWorld" },
        { "type": "formatText", "target": "r1", "from": 6, "to": 11, "set": { "bold": true, "size": 24 } },
        { "type": "formatParagraphs", "target": "r1", "from": 0, "to": 0, "set": { "align": "left", "bullet": { "type": "char", "char": "•" } } },
        { "type": "setBodyProperties", "target": "r1", "set": { "anchor": "bottom", "columns": { "count": 2 } } },
    ])).unwrap();
    assert_eq!(plain_text(&deck, "r1"), "Hello\nWorld");
    reverses.push(a.reverse);
    let a = run(
        &mut deck,
        json!({ "type": "replaceText", "target": "r1", "from": 4, "to": 7, "text": "o, w" }),
    )
    .unwrap();
    assert_eq!(plain_text(&deck, "r1"), "Hello, world");
    reverses.push(a.reverse);
    assert_eq!(
        code(run(
            &mut deck,
            json!({ "type": "formatText", "target": "r1", "from": 0, "to": 2, "set": { "underline": "zigzag" } })
        )),
        "invalid_value"
    );
    let a = run(
        &mut deck,
        json!({ "type": "insertText", "target": "s3:notes", "at": 0, "text": "Say hello" }),
    )
    .unwrap();
    assert_eq!(kinds(&a), ["text.changed"]);
    reverses.push(a.reverse);

    // Tables (SLIDES-TABLE).
    let a = run(&mut deck, json!([
        { "type": "addShape", "id": "t1", "on": "s4", "kind": "table", "rows": [{ "id": "r1" }, { "id": "r2" }], "columns": [{ "id": "c1" }, { "id": "c2" }, { "id": "c3" }] },
        { "type": "insertText", "target": "t1:r2:c3", "at": 0, "text": "Cell" },
        { "type": "insertRows", "table": "t1", "at": 1, "rows": [{ "id": "r9" }] },
        { "type": "mergeCells", "table": "t1", "from": "r1:c1", "to": "r9:c2" },
        { "type": "updateCells", "cells": ["t1:r1:c1"], "set": { "fill": { "type": "solid", "color": { "scheme": "accent2" } } } },
    ])).unwrap();
    reverses.push(a.reverse);
    // Merged, then split: four cells again (SLIDES-TABLE-003).
    let spans = |deck: &Deck| -> String {
        use usual_slides::drawingml::xml::{Out, XmlChoice as _};
        let (_, s) = deck.shape("t1").unwrap();
        let mut out = Out::internal();
        s.write(&mut out);
        let xml = out.finish_string();
        ["gridSpan", "rowSpan", "hMerge", "vMerge"]
            .iter()
            .filter(|k| xml.contains(*k))
            .copied()
            .collect::<Vec<_>>()
            .join(" ")
    };
    assert_eq!(spans(&deck), "gridSpan rowSpan hMerge vMerge");
    let a = run(
        &mut deck,
        json!({ "type": "splitCell", "cell": "t1:r1:c1" }),
    )
    .unwrap();
    assert_eq!(spans(&deck), "");
    reverses.push(a.reverse);

    // Transitions and animations (SLIDES-MOTION).
    let a = run(&mut deck, json!({ "type": "setTransition", "slides": "all", "transition": { "effect": "push", "options": { "direction": "up" }, "duration": 800 } })).unwrap();
    assert_eq!(a.changes.len(), 4);
    reverses.push(a.reverse);
    assert_eq!(
        code(run(
            &mut deck,
            json!({ "type": "setTransition", "slides": ["s3"], "transition": { "effect": "fade", "duration": 5 } })
        )),
        "invalid_value"
    );
    let a = run(&mut deck, json!([
        { "type": "addEffect", "id": "e1", "shape": "r1", "class": "entrance", "preset": "fade" },
        { "type": "addEffect", "id": "e2", "shape": "r2", "class": "entrance", "preset": "flyIn", "direction": "fromLeft", "start": "afterPrevious" },
        { "type": "moveEffect", "effect": "e2", "to": 0 },
    ])).unwrap();
    assert_eq!(kinds(&a), ["animation.changed"]);
    let effects: Vec<_> = usual_slides::motion::effects(deck.slide("s3").unwrap())
        .into_iter()
        .map(|e| (e.id, e.preset))
        .collect();
    assert_eq!(
        effects,
        [
            ("e2".to_owned(), "flyIn".to_owned()),
            ("e1".to_owned(), "fade".to_owned())
        ]
    );
    reverses.push(a.reverse);
    // Deleting an object takes its effects with it.
    let a = run(
        &mut deck,
        json!({ "type": "deleteShapes", "shapes": ["r2"] }),
    )
    .unwrap();
    assert_eq!(
        usual_slides::motion::effects(deck.slide("s3").unwrap()).len(),
        1
    );
    reverses.push(a.reverse);

    // Comments.
    let a = run(
        &mut deck,
        json!({ "type": "addComment", "id": "c1", "slide": "s3", "text": "Looks good" }),
    )
    .unwrap();
    assert_eq!(kinds(&a), ["comment.created"]);
    reverses.push(a.reverse);

    // Duplicating, deleting.
    let a = run(&mut deck, json!({ "type": "duplicateSlides", "slides": ["s3"], "ids": { "s3": "s7", "s3-1": "s7-1", "r1": "r7" } })).unwrap();
    assert_eq!(order(&deck), "s3 s7 s4 s5 s6");
    reverses.push(a.reverse);

    // It saves as a file that opens again with the same content.
    let bytes = deck.to_pptx(&PptxOptions::default());
    let again = Deck::from_pptx(&bytes).unwrap();
    assert!(content_differences(&bytes, &again.to_pptx(&PptxOptions::default())).is_empty());

    // Every reverse, last first, gives back the new deck.
    for r in reverses.into_iter().rev() {
        deck.apply(&r, &usual_slides::ops::Context::default())
            .unwrap();
    }
    assert!(
        without_revisions(&deck) == without_revisions(&start),
        "undoing everything gives the new deck back"
    );

    // An edit to a PowerPoint file writes again only the parts it changed.
    let bytes = corpus()
        .into_iter()
        .find(|(n, _)| n == "powerpoint/05-text.pptx")
        .unwrap()
        .1;
    let mut deck = Deck::from_pptx(&bytes).unwrap();
    let first = deck.slides[0].clone();
    let shape = Owner::Slide(&first).shapes()[0].id().to_owned();
    run(
        &mut deck,
        json!({ "type": "updateShape", "shape": shape, "set": { "x": 12 } }),
    )
    .unwrap();
    let (before, after) = (parts(&bytes), parts(&deck.to_pptx(&PptxOptions::default())));
    let changed: Vec<&String> = before
        .keys()
        .filter(|k| after.get(*k) != before.get(*k))
        .collect();
    let rels = format!(
        "ppt/slides/_rels/{}.rels",
        first.path.rsplit('/').next().unwrap()
    );
    assert!(
        changed.iter().all(|p| **p == first.path || **p == rels),
        "{changed:?}"
    );
    assert!(changed.contains(&&first.path));
}

/// SLIDES-RENDER-001, -002: a slide laid out to draw, with the fallback measurer.
#[test]
#[allow(clippy::float_cmp)]
fn a_slide_lays_out_into_a_display_list() {
    use serde_json::json;
    use usual_slides::display::{DisplayOptions, Item, text::FixedMeasurer};
    use usual_slides::template::NewSize;
    let m = FixedMeasurer;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let plain = DisplayOptions::default();
    assert_eq!(
        deck.display_list("s1", &plain, None).unwrap_err().code(),
        "invalid_value"
    );
    run(
        &mut deck,
        json!({ "type": "insertText", "target": "s1-1", "at": 0, "text": "Hello" }),
    )
    .unwrap();
    let list = deck.display_list("s1", &plain, Some(&m)).unwrap();
    let texts: Vec<_> = list
        .items
        .iter()
        .filter(|i| matches!(i, Item::Text(_)))
        .map(Item::id)
        .collect();
    assert_eq!((list.items[0].id(), texts), ("s1", vec!["s1-1"]));
    let prompts = DisplayOptions {
        prompts: true,
        ..DisplayOptions::default()
    };
    let list = deck.display_list("s1", &prompts, Some(&m)).unwrap();
    let Some(Item::Text(sub)) = list.items.iter().find(|i| i.id() == "s1-2") else {
        panic!("the subtitle's prompt")
    };
    assert!(sub.prompt && sub.lines[0].runs[0].text == "Click to add subtitle");

    // A 200 px box of 20 px words breaks them, numbers them, and overflows when AutoFit is off.
    run(
        &mut deck,
        json!([
            { "type": "addShape", "id": "b1", "on": "s1", "kind": "textBox", "x": 100, "y": 100, "width": 200, "height": 100,
              "text": "one two three four five six seven eight nine ten eleven twelve" },
            { "type": "formatParagraphs", "target": "b1", "from": 0, "to": 0, "set": { "bullet": { "type": "number", "scheme": "romanUcPeriod", "startAt": 4 } } },
            { "type": "formatText", "target": "b1", "from": 0, "to": 62, "set": { "size": 15 } },
            { "type": "setBodyProperties", "target": "b1", "set": { "autofit": "none" } },
        ]),
    )
    .unwrap();
    let list = deck.display_list("s1", &plain, Some(&m)).unwrap();
    let Some(Item::Text(b)) = list.items.iter().find(|i| i.id() == "b1") else {
        panic!("b1's text")
    };
    assert!(b.lines.len() > 3 && b.overflow, "{b:?}");
    assert_eq!(b.lines[0].bullet.as_ref().unwrap().text, "IV. ");
    assert!(b.lines.iter().all(|l| l.x + l.width <= 200.0 - 9.6 + 0.01));
    // Offsets run on across lines: the second line starts where the first ended.
    let ends: Vec<(usize, usize)> = b
        .lines
        .iter()
        .map(|l| (l.runs[0].from, l.runs.last().unwrap().to))
        .collect();
    assert!(
        ends.windows(2).all(|w| w[1].0 >= w[0].1) && ends[0].0 == 0,
        "{ends:?}"
    );
    assert_eq!(b.transform, [1.0, 0.0, 0.0, 1.0, 100.0, 100.0]);

    // SLIDES-AGENT-009: the issues it gives.
    run(&mut deck, json!({ "type": "addShape", "id": "far", "on": "s1", "kind": "shape", "geometry": "ellipse", "x": 2000, "y": 100, "width": 50, "height": 50 })).unwrap();
    let issues: Vec<_> = deck
        .issues(Some("s1"), Some(&m))
        .unwrap()
        .into_iter()
        .map(|i| (i.code, i.shape.unwrap()))
        .collect();
    assert_eq!(
        issues,
        [
            ("overflow".to_owned(), "b1".to_owned()),
            ("off_slide".to_owned(), "far".to_owned())
        ]
    );
}

/// SLIDES-MODEL-018, SLIDES-TEXT-008, SLIDES-AGENT-006, -007, -013: the reads an agent works from.
#[test]
fn agents_read_a_summary_an_outline_a_description_selections_and_the_design() {
    use serde_json::json;
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    assert_eq!(deck.summary().slides[0].title, None);
    let d = deck.describe(Some("s1"), false).unwrap();
    let title = d.lines().find(|l| l.starts_with("s1-1 ")).unwrap();
    assert!(
        title.contains(" ph=ctrTitle 160,117.83 960x250.67 ") && title.ends_with(" empty"),
        "{d}"
    );
    let design = deck.design_context();
    assert_eq!(
        (design.layouts.len(), design.themes[0].colors.len()),
        (11, 12)
    );

    run(
        &mut deck,
        json!([
            { "type": "insertText", "target": "s1-1", "at": 0, "text": "Hello" },
            { "type": "addSlide", "id": "s2", "layout": "l2" },
            { "type": "insertText", "target": "s2-1", "at": 0, "text": "Results for Q3" },
            { "type": "insertText", "target": "s2-2", "at": 0, "text": "Revenue\nCosts" },
            { "type": "formatParagraphs", "target": "s2-2", "from": 8, "to": 13, "set": { "level": 2 } },
        ]),
    )
    .unwrap();
    assert_eq!(deck.summary().slides[0].title.as_deref(), Some("Hello"));
    let outline = serde_json::to_value(deck.outline()).unwrap();
    assert_eq!(
        outline[1],
        json!({ "id": "s2", "title": "Results for Q3", "paragraphs": [{ "level": 1, "text": "Revenue" }, { "level": 2, "text": "Costs" }] })
    );
    assert_eq!(deck.plain_text("s2-2").unwrap(), "Revenue\nCosts");
    assert_eq!(deck.plain_text("s9:notes").unwrap_err().code(), "not_found");

    assert_eq!(
        deck.select("slide(2) [placeholder=title]").unwrap(),
        ["s2-1"]
    );
    assert_eq!(
        deck.select("[placeholder=title]").unwrap(),
        ["s1-1", "s2-1"]
    );
    assert_eq!(
        deck.select(":text(\"q3\"), #s1-2").unwrap(),
        ["s1-2", "s2-1"]
    );
    assert_eq!(
        deck.select("layout(#l2) [placeholder^=\"dt\"]")
            .unwrap()
            .len(),
        1
    );
    let e = deck.select("slide(2) [colour=red]").unwrap_err();
    assert_eq!(
        (e.code(), e.details().cloned()),
        ("invalid_value", Some(json!({ "position": 10 })))
    );

    // Pictures and text, in slide order, from a file PowerPoint saved.
    let bytes = corpus()
        .into_iter()
        .find(|(n, _)| n == "powerpoint/07-pictures-media.pptx")
        .unwrap()
        .1;
    let deck = Deck::from_pptx(&bytes).unwrap();
    let pictures = deck.select("[kind=picture]").unwrap();
    assert!(!pictures.is_empty());
    let both = deck.select("[kind=picture], :text(\"a\")").unwrap();
    let order: Vec<_> = deck
        .select("[kind=picture], [kind=shape], [kind=textBox]")
        .unwrap();
    assert!(both.iter().all(|id| order.contains(id)));
    let at = |id: &String| order.iter().position(|x| x == id).unwrap();
    assert!(both.windows(2).all(|w| at(&w[0]) < at(&w[1])));

    // A slide of fifty objects stays under 4,000 characters.
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let ops: Vec<_> = (0..48)
        .map(|n| json!({ "type": "addShape", "id": format!("r{n}"), "on": "s1", "kind": "shape", "geometry": "rect", "x": n * 10, "y": n * 5, "width": 100, "height": 50, "text": "Some words in a box" }))
        .collect();
    run(&mut deck, serde_json::Value::Array(ops)).unwrap();
    let d = deck.describe(Some("s1"), false).unwrap();
    assert!(d.len() < 4000, "{} characters:\n{d}", d.len());
    assert!(
        deck.describe(None, false)
            .unwrap()
            .contains("theme t1 colors dk1=#")
    );
}

/// SLIDES-AGENT-008: `packages/core/schema/slides-op.schema.json` is the schema the types give
/// (`UPDATE_SCHEMA=1 cargo test -p usual-slides --test suite schema` writes it again), every
/// operation is in it, and every example applies.
#[test]
fn the_operation_schema_is_the_types_and_every_example_applies() {
    let generated = usual_slides::schema::op();
    let schema = serde_json::to_value(&generated).unwrap();
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/core/schema/slides-op.schema.json");
    if std::env::var_os("UPDATE_SCHEMA").is_some() {
        std::fs::write(
            &path,
            serde_json::to_string_pretty(&generated).unwrap() + "\n",
        )
        .unwrap();
    }
    let kept: serde_json::Value = std::fs::read_to_string(&path)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    assert!(
        kept == schema,
        "{} is not the schema the types give: run UPDATE_SCHEMA=1",
        path.display()
    );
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

#[test]
fn the_editor_reads_a_slide_its_layouts_assets_and_adjust_handles() {
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    // A new deck's title slide: its placeholders, empty, at their layout's boxes.
    let own = deck.slide_view("s1", false).unwrap();
    let title = &own.shapes[0];
    assert_eq!(title.id, "s1-1");
    assert!(title.empty);
    assert_eq!(title.placeholder.as_ref().unwrap().kind, "ctrTitle");
    assert_eq!((title.width, title.height), (0.0, 0.0));
    let resolved = deck.slide_view("s1", true).unwrap();
    let title = &resolved.shapes[0];
    assert!(title.width > 0.0 && title.height > 0.0);
    assert!(deck.slide_view("s9", false).is_err());

    let layouts = deck.layout_views(None).unwrap();
    assert_eq!(layouts.len(), 11);
    assert_eq!(
        (layouts[1].id.as_str(), layouts[1].name.as_str()),
        ("l2", "Title and Content")
    );
    assert!(deck.layout_views(Some("m9")).is_err());

    run(
        &mut deck,
        serde_json::json!([
            { "type": "addShape", "id": "r1", "on": "s1", "kind": "shape", "geometry": "roundRect",
              "x": 100, "y": 100, "width": 200, "height": 100 },
            { "type": "addShape", "id": "r2", "on": "s1", "kind": "shape", "geometry": "rect",
              "x": 400, "y": 100, "width": 100, "height": 100 },
            { "type": "group", "id": "g1", "shapes": ["r1", "r2"] },
            { "type": "updateShape", "shape": "g1", "set": { "x": 110 } }
        ]),
    )
    .unwrap();
    // A group's child is read in slide px.
    let view = deck.slide_view("s1", false).unwrap();
    let group = view.shapes.iter().find(|s| s.id == "g1").unwrap();
    assert_eq!(group.kind, "group");
    assert_eq!(
        (group.children[0].x, group.children[0].width),
        (110.0, 200.0)
    );
    assert_eq!(group.children[0].geometry.as_deref(), Some("roundRect"));
    // In a group made twice as wide, a child is also written in slide px.
    run(
        &mut deck,
        serde_json::json!([
            { "type": "updateShape", "shape": "g1", "set": { "width": 800 } },
            { "type": "updateShape", "shape": "r2", "set": { "x": 700, "width": 50 } }
        ]),
    )
    .unwrap();
    let view = deck.slide_view("s1", false).unwrap();
    let group = view.shapes.iter().find(|s| s.id == "g1").unwrap();
    assert_eq!(
        (group.children[1].x, group.children[1].width),
        (700.0, 50.0)
    );
    // The group takes its children's box again, and the other child stays where it was.
    assert_eq!((group.x, group.width), (110.0, 640.0));
    assert_eq!(
        (group.children[0].x, group.children[0].width),
        (110.0, 400.0)
    );
    assert!(deck.asset_views().iter().all(|a| a.sha256.len() == 64));

    // roundRect's one handle sits at the corner radius, on the top edge; dragged to 25 px it
    // gives a radius of a quarter of the shorter side.
    let handles = deck.adjust_handles("r1").unwrap();
    assert_eq!(handles.len(), 1);
    assert_eq!((handles[0].y, handles[0].kind.as_str()), (0.0, "xy"));
    let adjust = deck.adjust_at("r1", 0, (25.0, 0.0)).unwrap();
    assert!((adjust["adj"] - 25_000.0).abs() <= 500.0, "{adjust:?}");
    // Past its range, it stops at the end.
    assert!((deck.adjust_at("r1", 0, (500.0, 0.0)).unwrap()["adj"] - 50_000.0).abs() < 0.5);
    assert!(deck.adjust_at("r1", 3, (0.0, 0.0)).is_err());
}

#[test]
fn connectors_follow_the_sites_they_are_glued_to_and_layouts_outline_their_placeholders() {
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    // Connector glue: a rectangle's four sites, top, left, bottom, right; a connector glued from
    // one box's right to another's left follows the second box when it moves.
    run(
        &mut deck,
        serde_json::json!([
            { "type": "addShape", "id": "a1", "on": "s1", "kind": "shape", "geometry": "rect", "x": 0, "y": 0, "width": 100, "height": 50 },
            { "type": "addShape", "id": "b1", "on": "s1", "kind": "shape", "geometry": "rect", "x": 300, "y": 200, "width": 100, "height": 50 },
            { "type": "addShape", "id": "c1", "on": "s1", "kind": "connector", "geometry": "straightConnector1", "x": 0, "y": 0, "width": 10, "height": 10 },
            { "type": "updateShape", "shape": "c1", "set": { "glue": {
                "start": { "shape": "a1", "site": 3 }, "end": { "shape": "b1", "site": 1 } } } }
        ]),
    )
    .unwrap();
    let sites = deck.connection_sites("a1").unwrap();
    assert_eq!(
        sites.iter().map(|s| (s.x, s.y)).collect::<Vec<_>>(),
        vec![(50.0, 0.0), (0.0, 25.0), (50.0, 50.0), (100.0, 25.0)]
    );
    let c1 = |deck: &Deck| {
        let v = deck.slide_view("s1", false).unwrap();
        let o = v.shapes.into_iter().find(|o| o.id == "c1").unwrap();
        (o.x, o.y, o.width, o.height, o.flip_v)
    };
    assert_eq!(c1(&deck), (100.0, 25.0, 200.0, 200.0, false));
    run(
        &mut deck,
        serde_json::json!({ "type": "updateShape", "shape": "b1", "set": { "y": -200 } }),
    )
    .unwrap();
    assert_eq!(c1(&deck), (100.0, -175.0, 200.0, 200.0, true));

    // A layout's picture outlines its placeholders, not its date, footer and number.
    let layouts = deck.layout_views(None).unwrap();
    let kinds: Vec<_> = layouts[0]
        .placeholders
        .iter()
        .map(|p| p.kind.as_str())
        .collect();
    assert_eq!(kinds, vec!["ctrTitle", "subTitle"]);
    assert!(
        layouts[0]
            .placeholders
            .iter()
            .all(|p| p.width > 0.0 && p.height > 0.0)
    );
}

#[test]
#[allow(clippy::too_many_lines)]
fn text_edited_in_place_has_line_offsets_its_formatting_and_autofit() {
    use serde_json::json;
    use usual_slides::display::{DisplayOptions, Item, text::FixedMeasurer};
    use usual_slides::template::NewSize;
    let m = FixedMeasurer;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let text_of = |deck: &Deck, options: &DisplayOptions, id: &str| {
        let list = deck.display_list("s1", options, Some(&m)).unwrap();
        list.items.into_iter().find_map(|i| match i {
            Item::Text(t) if t.id == id => Some(t),
            _ => None,
        })
    };
    // The empty title being edited: no prompt, one empty line where the caret goes.
    let editing = DisplayOptions {
        prompts: true,
        editing: Some("s1-1".into()),
        ..DisplayOptions::default()
    };
    let empty = text_of(&deck, &editing, "s1-1").unwrap();
    assert!(!empty.prompt);
    assert_eq!(empty.lines.len(), 1);
    assert_eq!((empty.lines[0].from, empty.lines[0].to), (0, 0));
    assert!(empty.lines[0].runs.is_empty());

    // Lines know their offsets, a line break left out of the line it ends.
    run(
        &mut deck,
        json!({ "type": "insertText", "target": "s1-1", "at": 0, "text": "Hello\nWorld\u{b}again\n" }),
    )
    .unwrap();
    let item = text_of(&deck, &DisplayOptions::default(), "s1-1").unwrap();
    let offsets: Vec<_> = item.lines.iter().map(|l| (l.from, l.to)).collect();
    assert_eq!(offsets, vec![(0, 5), (6, 11), (12, 17), (18, 18)]);

    // The formatting at a caret and over a range, worked out from the master and theme.
    let at = deck.text_format("s1-1", 3, 3).unwrap();
    assert_eq!(at.run.size, Some(60.0));
    assert_eq!(at.run.bold, Some(false));
    assert_eq!(at.run.theme_font.as_deref(), Some("major"));
    assert_eq!(at.run.font.as_deref(), Some("Calibri Light"));
    assert_eq!(at.paragraph.align.as_deref(), Some("ctr"));
    assert_eq!(at.body.autofit, "shrink");
    assert_eq!(at.body.anchor, "bottom");
    assert_eq!(at.length, 18);
    run(
        &mut deck,
        json!({ "type": "formatText", "target": "s1-1", "from": 0, "to": 5, "set": { "bold": true, "size": 40 } }),
    )
    .unwrap();
    assert_eq!(deck.text_format("s1-1", 0, 5).unwrap().run.bold, Some(true));
    assert_eq!(deck.text_format("s1-1", 5, 5).unwrap().run.size, Some(40.0));
    assert_eq!(deck.text_format("s1-1", 6, 6).unwrap().run.size, Some(60.0));
    assert_eq!(deck.text_format("s1-1", 0, 11).unwrap().run.bold, None);
    assert!(deck.text_format("s1-1", 0, 99).is_err());
    // Enter after bold text: the new, empty paragraph types on in bold.
    run(
        &mut deck,
        json!({ "type": "insertText", "target": "s1-1", "at": 5, "text": "\n" }),
    )
    .unwrap();
    assert_eq!(deck.text_format("s1-1", 6, 6).unwrap().run.bold, Some(true));
    run(
        &mut deck,
        json!({ "type": "deleteText", "target": "s1-1", "from": 5, "to": 6 }),
    )
    .unwrap();

    // Shrink on overflow: many lines in the title shrink it, and fewer give it back.
    assert!(deck.fit_text("s1-1", None).is_err());
    let many = "Line\n".repeat(12);
    run(
        &mut deck,
        json!({ "type": "setPlainText", "target": "s1-1", "text": many }),
    )
    .unwrap();
    let ops = deck.fit_text("s1-1", Some(&m)).unwrap();
    let ops_json = serde_json::to_value(&ops).unwrap();
    assert_eq!(ops_json[0]["type"], "setBodyProperties");
    assert!(
        ops_json[0]["set"]["autofit"]["shrink"]["fontScale"]
            .as_f64()
            .unwrap()
            < 1.0
    );
    run(&mut deck, ops_json.clone()).unwrap();
    assert!(
        !text_of(&deck, &DisplayOptions::default(), "s1-1")
            .unwrap()
            .overflow
    );
    assert!(deck.fit_text("s1-1", Some(&m)).unwrap().is_empty());
    run(
        &mut deck,
        json!({ "type": "setPlainText", "target": "s1-1", "text": "Short" }),
    )
    .unwrap();
    let back = serde_json::to_value(deck.fit_text("s1-1", Some(&m)).unwrap()).unwrap();
    assert_eq!(back[0]["set"]["autofit"], json!({ "shrink": {} }));

    // Resize shape to fit text: a text box grows with its lines.
    run(
        &mut deck,
        json!([
            { "type": "addShape", "id": "t1", "on": "s1", "kind": "textBox", "x": 100, "y": 100, "width": 300, "height": 40 },
            { "type": "insertText", "target": "t1", "at": 0, "text": "One\nTwo\nThree" }
        ]),
    )
    .unwrap();
    let grow = serde_json::to_value(deck.fit_text("t1", Some(&m)).unwrap()).unwrap();
    assert_eq!(grow[0]["type"], "updateShape");
    assert!(grow[0]["set"]["height"].as_f64().unwrap() > 40.0);
    assert_eq!(deck.text_format("t1", 0, 0).unwrap().body.autofit, "resize");

    // Right To Left, and tab stops as the ruler sets them.
    run(
        &mut deck,
        json!({ "type": "formatParagraphs", "target": "t1", "from": 0, "to": 0,
                "set": { "rtl": true, "tabs": [96, 48] } }),
    )
    .unwrap();
    let para = deck.text_format("t1", 0, 0).unwrap().paragraph;
    assert_eq!(para.rtl, Some(true));
    assert_eq!(para.tabs, vec![48.0, 96.0]);
}

#[test]
fn shape_styles_come_from_the_theme_and_views_show_background_graphics_and_alt_text() {
    use serde_json::json;
    use usual_slides::display::{DisplayOptions, Item, text::FixedMeasurer};
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    run(
        &mut deck,
        json!({ "type": "addShape", "id": "r1", "on": "s1", "kind": "shape", "geometry": "rect",
                "x": 10, "y": 10, "width": 100, "height": 50, "fill": { "type": "solid", "color": "#ff0000" } }),
    )
    .unwrap();
    let paint = |deck: &Deck| {
        let list = deck
            .display_list("s1", &DisplayOptions::default(), Some(&FixedMeasurer))
            .unwrap();
        list.items
            .into_iter()
            .find_map(|i| match i {
                Item::Path(p) if p.id == "r1" => Some(serde_json::to_value(&p).unwrap()),
                _ => None,
            })
            .unwrap()
    };
    // Colored Outline - Accent 1: a white fill and an accent 1 line, the own red fill gone.
    let styles = deck.shape_styles();
    assert_eq!(styles.len(), 42);
    assert_eq!(styles[1].name, "Colored Outline - Accent 1");
    run(
        &mut deck,
        json!({ "type": "setShapeStyle", "shapes": ["r1"], "style": styles[1].style }),
    )
    .unwrap();
    let p = paint(&deck);
    assert_eq!(p["fill"]["color"], "#ffffffff");
    assert_eq!(p["line"]["paint"]["color"], "#2f6fb0ff");

    // Hide Background Graphics shows in the slide's view.
    assert!(deck.slide_view("s1", false).unwrap().show_master_shapes);
    run(
        &mut deck,
        json!({ "type": "updateSlide", "slide": "s1", "set": { "showMasterShapes": false } }),
    )
    .unwrap();
    assert!(!deck.slide_view("s1", false).unwrap().show_master_shapes);
    // Alt text shows in the object's view.
    run(
        &mut deck,
        json!({ "type": "updateShape", "shape": "r1", "set": { "altText": { "description": "A red box" } } }),
    )
    .unwrap();
    let view = deck.slide_view("s1", false).unwrap();
    let r1 = view.shapes.iter().find(|o| o.id == "r1").unwrap();
    assert_eq!(r1.description.as_deref(), Some("A red box"));
    assert!(!r1.decorative);
    // Mark as decorative, and a reflection, as Format Options sets them.
    run(
        &mut deck,
        json!({ "type": "updateShape", "shape": "r1", "set": {
            "altText": { "decorative": true },
            "effects": { "reflection": { "transparency": 0.5, "size": 0.54, "blur": 0, "distance": 4 } } } }),
    )
    .unwrap();
    let view = deck.slide_view("s1", false).unwrap();
    assert!(
        view.shapes
            .iter()
            .find(|o| o.id == "r1")
            .unwrap()
            .decorative
    );
    let p = paint(&deck);
    assert_eq!(p["effects"]["reflection"]["opacity"], 0.5);
    assert_eq!(p["effects"]["reflection"]["size"], 0.54);
    assert_eq!(p["effects"]["reflection"]["distance"], 4.0);
    assert!(p["effects"].get("approximated").is_none());
}

#[test]
fn change_case_keeps_each_runs_formatting() {
    use serde_json::json;
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    run(
        &mut deck,
        json!([
            { "type": "insertText", "target": "s1-1", "at": 0, "text": "hello WORLD. next one" },
            { "type": "formatText", "target": "s1-1", "from": 6, "to": 11, "set": { "bold": true } }
        ]),
    )
    .unwrap();
    let case = |deck: &mut Deck, case: &str, from: usize, to: usize| {
        run(
            deck,
            json!({ "type": "changeCase", "target": "s1-1", "from": from, "to": to, "case": case }),
        )
        .unwrap();
        deck.plain_text("s1-1").unwrap()
    };
    assert_eq!(case(&mut deck, "sentence", 0, 21), "Hello world. Next one");
    assert_eq!(
        case(&mut deck, "capitalize", 0, 21),
        "Hello World. Next One"
    );
    assert_eq!(case(&mut deck, "toggle", 0, 5), "hELLO World. Next One");
    assert_eq!(case(&mut deck, "upper", 13, 21), "hELLO World. NEXT ONE");
    assert_eq!(case(&mut deck, "lower", 0, 21), "hello world. next one");
    assert_eq!(
        deck.text_format("s1-1", 6, 11).unwrap().run.bold,
        Some(true)
    );
    assert_ne!(deck.text_format("s1-1", 0, 5).unwrap().run.bold, Some(true));
    assert!(
        run(
            &mut deck,
            json!({ "type": "changeCase", "target": "s1-1", "from": 0, "to": 3, "case": "title" })
        )
        .is_err()
    );
}

/// SLIDES-TABLE-001, -004, SLIDES-SHAPE-011, SLIDES-CHART-001, -003, SLIDES-TEXT-010, -013:
/// what the editor's Insert tab and contextual tabs read and change.
#[allow(clippy::too_many_lines)]
#[test]
fn tables_pictures_charts_links_and_wordart_for_the_insert_tab() {
    use serde_json::json;
    use usual_slides::display::{DisplayOptions, Item, text::FixedMeasurer};
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();

    // The 74 built-in table styles, and one written into the deck when a table takes it.
    let styles = deck.table_styles();
    assert_eq!(styles.len(), 74);
    assert_eq!(styles[0].name, "No Style, No Grid");
    assert_eq!(styles[73].name, "Dark Style 2 - Accent 5/Accent 6");
    assert!(
        styles
            .iter()
            .all(|s| ["light", "medium", "dark"].contains(&s.group.as_str()))
    );
    let light = "{3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5}";
    assert_eq!(
        styles.iter().find(|s| s.id == light).unwrap().name,
        "Light Style 1 - Accent 1"
    );
    run(
        &mut deck,
        json!([
            { "type": "addShape", "id": "t1", "on": "s1", "kind": "table", "rows": [{ "id": "r1" }, { "id": "r2" }], "columns": [{ "id": "c1" }, { "id": "c2" }] },
            { "type": "setTableStyle", "table": "t1", "style": light },
            { "type": "mergeCells", "table": "t1", "from": "r1:c1", "to": "r1:c2" },
        ]),
    )
    .unwrap();
    let t = deck.table("t1").unwrap();
    assert_eq!(t.style.as_deref(), Some(light));
    assert_eq!((t.rows.len(), t.columns.len(), t.cells.len()), (2, 2, 4));
    assert_eq!(
        (
            t.cells[0].name.as_str(),
            t.cells[0].column_span,
            t.cells[1].merged
        ),
        ("t1:r1:c1", 2, true)
    );
    let saved = Deck::from_pptx(&deck.to_pptx(&PptxOptions::default())).unwrap();
    let held = &saved.table_styles.as_ref().unwrap().xml.styles;
    assert!(held.iter().any(|s| s.style_id.as_deref() == Some(light)));

    // A picture's crop and transparency, and its asset swapped.
    run(
        &mut deck,
        json!([
            { "type": "addAsset", "id": "a1", "mime": "image/png", "bytes": [137, 80, 78, 71, 13, 10, 26, 10, 1] },
            { "type": "addAsset", "id": "a2", "mime": "image/png", "bytes": [137, 80, 78, 71, 13, 10, 26, 10, 2] },
            { "type": "addShape", "id": "p1", "on": "s1", "kind": "picture", "asset": "a1", "width": 200, "height": 100 },
            { "type": "updateShape", "shape": "p1", "set": { "crop": { "left": 0.1, "right": 0.25 }, "adjust": { "transparency": 0.5 } } },
            { "type": "changePicture", "shape": "p1", "asset": "a2" },
        ]),
    )
    .unwrap();
    let p = deck.picture("p1").unwrap();
    let crop = p.crop.unwrap();
    assert_eq!(
        (
            p.asset.as_deref(),
            crop.left,
            crop.right,
            crop.top,
            p.transparency
        ),
        (Some("a2"), 0.1, 0.25, 0.0, 0.5)
    );
    let undo = run(
        &mut deck,
        json!({ "type": "updateShape", "shape": "p1", "set": { "crop": null } }),
    )
    .unwrap();
    assert!(deck.picture("p1").unwrap().crop.is_none());
    deck.apply(&undo.reverse, &usual_slides::ops::Context::default())
        .unwrap();
    assert!(deck.picture("p1").unwrap().crop.is_some());

    // The corpus's column chart: its spec and data, and a change that keeps the rest of its part.
    let mut charts = open("powerpoint/15-charts.pptx");
    let ids: Vec<String> = charts
        .owners()
        .iter()
        .flat_map(|o| o.shapes().iter().map(|s| s.id().to_owned()))
        .filter(|id| charts.chart(id).is_some())
        .collect();
    assert_eq!(ids.len(), 2);
    let c = charts.chart(&ids[0]).unwrap();
    assert_eq!((c.kind.as_str(), c.legend.as_str()), ("column", "bottom"));
    assert_eq!(c.categories, ["North", "South", "East"]);
    assert_eq!(c.series[0].name, "Sales");
    assert_eq!(
        c.series[0].values,
        [Some(1200.0), Some(950.0), Some(1430.0)]
    );
    assert_eq!(charts.chart(&ids[1]).unwrap().kind, "pie");
    run(
        &mut charts,
        json!({ "type": "updateChart", "shape": ids[0], "set": { "legend": "right" } }),
    )
    .unwrap();
    let again = Deck::from_pptx(&charts.to_pptx(&PptxOptions::default())).unwrap();
    assert_eq!(again.chart(&ids[0]).unwrap().legend, "right");
    assert_eq!(
        again.chart(&ids[0]).unwrap().series[0].values[2],
        Some(1430.0)
    );
    let part = &again.charts[0];
    assert!(part.xml.contains("c:externalData") && !part.rels.is_empty());

    // A new chart: drawn from its data, linked, copied, and its part gone with it.
    run(
        &mut deck,
        json!({ "type": "addShape", "id": "ch", "on": "s1", "kind": "chart", "chart": { "kind": "pie" },
                "data": [["", "Sales"], ["North", 1200], ["South", 950], ["East", 1430]] }),
    )
    .unwrap();
    let c = deck.chart("ch").unwrap();
    assert_eq!(
        (c.kind.as_str(), c.title.as_deref()),
        ("pie", Some("Chart Title"))
    );
    assert_eq!(c.data[2], [json!("South"), json!(950.0)]);
    let list = deck
        .display_list("s1", &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    let Some(Item::Chart(item)) = list.items.iter().find(|i| i.id() == "ch") else {
        panic!("the chart's item")
    };
    assert_eq!(
        (item.width, item.chart.as_ref().unwrap().series.len()),
        (640.0, 1)
    );
    run(
        &mut deck,
        json!([
            { "type": "setChartData", "shape": "ch", "data": [["", "Sales", "Costs"], ["North", 1, 2], ["South", "=2*3", 6]] },
            { "type": "updateChart", "shape": "ch", "set": { "kind": "column", "link": { "tab": "t9", "range": "A1:C3" } } },
        ]),
    )
    .unwrap();
    let c = deck.chart("ch").unwrap();
    assert_eq!((c.kind.as_str(), c.series.len()), ("column", 2));
    assert_eq!(c.series[1].values, [Some(2.0), Some(6.0)]);
    assert_eq!(c.link.unwrap().range, "A1:C3");
    let saved = Deck::from_pptx(&deck.to_pptx(&PptxOptions::default())).unwrap();
    let model = usual_slides::chart::read(&saved.charts[0].xml).unwrap();
    assert_eq!(
        (model.kind.as_str(), model.series[0].0.as_str()),
        ("column", "Sales")
    );
    run(
        &mut deck,
        json!({ "type": "duplicateShapes", "shapes": ["ch"], "ids": { "ch": "ch2" }, "offset": { "x": 20, "y": 20 } }),
    )
    .unwrap();
    assert_eq!(deck.charts.len(), 2);
    run(
        &mut deck,
        json!({ "type": "updateChart", "shape": "ch2", "set": { "legend": "none" } }),
    )
    .unwrap();
    assert_eq!(deck.chart("ch").unwrap().legend, "bottom");
    run(
        &mut deck,
        json!({ "type": "deleteShapes", "shapes": ["ch2"] }),
    )
    .unwrap();
    assert_eq!(deck.charts.len(), 1);

    // A link of text, drawn in the theme's link colour and underlined; and WordArt.
    run(
        &mut deck,
        json!([
            { "type": "addShape", "id": "tb", "on": "s1", "kind": "textBox", "x": 10, "y": 10, "width": 300, "height": 40, "text": "Visit us" },
            { "type": "setLink", "target": "tb", "from": 0, "to": 5, "link": { "url": "https://example.com", "tooltip": "Home" } },
            { "type": "insertWordArt", "id": "w1", "on": "s1", "style": 3, "text": "Your text here" },
        ]),
    )
    .unwrap();
    assert!(
        deck.slides[0]
            .rels
            .iter()
            .any(|r| r.external && r.target == "https://example.com")
    );
    let format = deck.text_format("tb", 0, 5).unwrap();
    assert_eq!(format.run.link.as_deref(), Some("https://example.com"));
    run(
        &mut deck,
        json!({ "type": "setLink", "target": "tb", "from": 6, "to": 8, "link": { "jump": "next" } }),
    )
    .unwrap();
    assert_eq!(
        deck.text_format("tb", 6, 8).unwrap().run.link.as_deref(),
        Some("jump:next")
    );

    // A comment on an object names the object by its own id, whatever its cNvPr id.
    run(
        &mut deck,
        json!({ "type": "addComment", "id": "cm", "slide": "s1", "shape": "tb", "text": "Check this" }),
    )
    .unwrap();
    let thread = deck
        .comments(Some("s1"))
        .unwrap()
        .into_iter()
        .find(|t| t.id == "cm")
        .unwrap();
    assert_eq!(thread.shape.as_deref(), Some("tb"));
    let list = deck
        .display_list("s1", &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    let Some(Item::Text(t)) = list.items.iter().find(|i| i.id() == "tb") else {
        panic!("the text box")
    };
    assert_eq!(t.lines[0].runs[0].underline.as_deref(), Some("sng"));
    let Some(Item::Image(picture)) = list.items.iter().find(|i| i.id() == "p1") else {
        panic!("the picture")
    };
    assert_eq!(picture.alpha, Some(0.5));
    let Some(Item::Group(table)) = list.items.iter().find(|i| i.id() == "t1") else {
        panic!("the table")
    };
    let cells = table.cells.as_ref().unwrap();
    assert_eq!(
        (cells.len(), cells[0].column_span, cells[0].name.as_str()),
        (3, 2, "t1:r1:c1")
    );
    assert_eq!(plain_text(&deck, "w1"), "Your text here");
    let body = deck.shape("w1").unwrap().1.text_body().unwrap();
    assert_eq!(
        body.paragraphs[0].end_para_rpr.as_ref().unwrap().sz,
        Some(5400)
    );
}

/// SLIDES-SHAPE-011: Format Picture's Picture Corrections, kept in the file and drawn.
#[test]
fn picture_corrections() {
    use serde_json::json;
    use usual_slides::display::{DisplayOptions, Item, text::FixedMeasurer};
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    run(
        &mut deck,
        json!([
            { "type": "addAsset", "id": "a1", "mime": "image/png", "bytes": [137, 80, 78, 71, 13, 10, 26, 10, 1] },
            { "type": "addShape", "id": "p1", "on": "s1", "kind": "picture", "asset": "a1", "width": 200, "height": 100 },
            { "type": "updateShape", "shape": "p1", "set": { "adjust": { "brightness": 0.2, "contrast": -0.4, "saturation": 4, "transparency": 0.25 } } },
        ]),
    )
    .unwrap();
    // Past 200%, saturation is Office's `a14:saturation`, its layer the picture itself.
    let bytes = deck.to_pptx(&PptxOptions::default());
    let xml = String::from_utf8(parts(&bytes)["ppt/slides/slide1.xml"].clone()).unwrap();
    assert!(xml.contains(r#"<a14:saturation sat="400000"/>"#) && !xml.contains("<a:hsl"));
    let saved = Deck::from_pptx(&bytes).unwrap();
    let slide = saved.slides[0].id.clone();
    let id = saved
        .owners()
        .iter()
        .flat_map(|o| o.shapes().iter().map(|s| s.id().to_owned()))
        .find(|id| saved.picture(id).is_some())
        .unwrap();
    let p = saved.picture(&id).unwrap();
    assert_eq!(
        (p.brightness, p.contrast, p.saturation, p.transparency),
        (0.2, -0.4, 4.0, 0.25)
    );
    let list = saved
        .display_list(&slide, &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    let Some(Item::Image(image)) = list.items.iter().find(|i| i.id() == id) else {
        panic!("the picture's item")
    };
    let c = image.corrections.as_ref().unwrap();
    assert_eq!((c.brightness, c.contrast, c.saturation), (0.2, -0.4, 4.0));
    run(
        &mut deck,
        json!({ "type": "updateShape", "shape": "p1", "set": { "adjust": { "saturation": 1.5 } } }),
    )
    .unwrap();
    assert!((deck.picture("p1").unwrap().saturation - 1.5).abs() < 1e-9);
    let xml = parts(&deck.to_pptx(&PptxOptions::default()))["ppt/slides/slide1.xml"].clone();
    assert!(!String::from_utf8(xml).unwrap().contains("imgProps"));

    // Back to none, one at a time; out of range is refused.
    run(
        &mut deck,
        json!({ "type": "updateShape", "shape": "p1", "set": { "adjust": { "brightness": 0, "saturation": null } } }),
    )
    .unwrap();
    let p = deck.picture("p1").unwrap();
    assert_eq!((p.brightness, p.contrast, p.saturation), (0.0, -0.4, 1.0));
    run(
        &mut deck,
        json!({ "type": "updateShape", "shape": "p1", "set": { "adjust": { "contrast": null } } }),
    )
    .unwrap();
    let list = deck
        .display_list("s1", &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    let Some(Item::Image(image)) = list.items.iter().find(|i| i.id() == "p1") else {
        panic!("the picture's item")
    };
    assert!(image.corrections.is_none());
    assert!(
        run(
            &mut deck,
            json!({ "type": "updateShape", "shape": "p1", "set": { "adjust": { "saturation": 4.5 } } }),
        )
        .is_err()
    );
}

/// SLIDES-SHAPE-011: the 28 Picture Styles: shape, outline, effects and 3D, drawn and kept.
#[test]
fn picture_styles() {
    use serde_json::json;
    use usual_slides::display::{DisplayList, DisplayOptions, Item, text::FixedMeasurer};
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let names = deck.picture_styles();
    assert_eq!(names.len(), 28);
    assert_eq!(
        (names[0].as_str(), names[27].as_str()),
        ("Simple Frame, White", "Metal Oval")
    );
    run(
        &mut deck,
        json!([
            { "type": "addAsset", "id": "a1", "mime": "image/png", "bytes": [137, 80, 78, 71, 13, 10, 26, 10, 1] },
            { "type": "addShape", "id": "p1", "on": "s1", "kind": "picture", "asset": "a1", "width": 200, "height": 100 },
            { "type": "setPictureStyle", "shape": "p1", "style": 4 },
        ]),
    )
    .unwrap();
    let list = |deck: &Deck, slide: &str| {
        deck.display_list(slide, &DisplayOptions::default(), Some(&FixedMeasurer))
            .unwrap()
    };
    let parts = |l: &DisplayList, id: &str| {
        let items: Vec<Item> = l.items.iter().filter(|i| i.id() == id).cloned().collect();
        let Some(Item::Image(image)) = items.first().cloned() else {
            panic!("the picture's item")
        };
        let line = items.get(1).and_then(|i| match i {
            Item::Path(p) => Some(p.clone()),
            _ => None,
        });
        (image, line)
    };
    // Reflected Rounded Rectangle: clipped round, reflected, no outline.
    let (image, line) = parts(&list(&deck, "s1"), "p1");
    assert!(image.clip.is_some() && line.is_none());
    assert!(image.effects.as_ref().unwrap().reflection.is_some());

    // Rotated, White: a white outline, turned with the picture.
    run(
        &mut deck,
        json!({ "type": "setPictureStyle", "shape": "p1", "style": 16 }),
    )
    .unwrap();
    let (image, line) = parts(&list(&deck, "s1"), "p1");
    let line = line.unwrap();
    assert!(image.clip.is_none() && image.transform[1].abs() > 0.05);
    assert!(
        line.transform
            .iter()
            .zip(image.transform)
            .all(|(a, b)| (a - b).abs() < 1e-9)
    );
    assert_eq!(image.outline, Some(8.0));

    // Beveled Matte, White: kept in the file, its bevel drawn on picture and outline.
    run(
        &mut deck,
        json!({ "type": "setPictureStyle", "shape": "p1", "style": 1 }),
    )
    .unwrap();
    let saved = Deck::from_pptx(&deck.to_pptx(&PptxOptions::default())).unwrap();
    let slide = saved.slides[0].id.clone();
    let l = list(&saved, &slide);
    let id = l
        .items
        .iter()
        .find_map(|i| match i {
            Item::Image(i) => Some(i.id.clone()),
            _ => None,
        })
        .unwrap();
    let (image, line) = parts(&l, &id);
    assert_eq!(image.effects.as_ref().unwrap().bevel, Some(8.67));
    assert!(line.unwrap().effects.unwrap().bevel.is_some());

    // None takes it all off; there are 28.
    run(
        &mut deck,
        json!([{ "type": "setPictureStyle", "shape": "p1", "style": 27 }, { "type": "setPictureStyle", "shape": "p1" }]),
    )
    .unwrap();
    let (image, line) = parts(&list(&deck, "s1"), "p1");
    assert!(image.clip.is_none() && image.effects.is_none() && line.is_none());
    assert!(
        run(
            &mut deck,
            json!({ "type": "setPictureStyle", "shape": "p1", "style": 28 }),
        )
        .is_err()
    );
}

/// SLIDES-TABLE-003: a cell's margins, anchor and alignment as the Table tab's Align and Cell
/// Margins show them.
#[test]
fn a_cells_margins_anchor_and_alignment() {
    use serde_json::json;
    use usual_slides::display::{DisplayOptions, Item, text::FixedMeasurer};
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    run(
        &mut deck,
        json!([
            { "type": "addShape", "id": "t1", "on": "s1", "kind": "table", "rows": [{ "id": "r1" }], "columns": [{ "id": "c1" }, { "id": "c2" }] },
            { "type": "updateCells", "cells": ["t1:r1:c2"], "set": { "anchor": "bottom", "margins": { "left": 0, "right": 0, "top": 0, "bottom": 0 } } },
            { "type": "formatParagraphs", "target": "t1:r1:c2", "from": 0, "to": 0, "set": { "align": "center" } },
        ]),
    )
    .unwrap();
    let t = deck.table("t1").unwrap();
    let (a, b) = (&t.cells[0], &t.cells[1]);
    assert_eq!(
        (
            a.anchor.as_str(),
            a.align.as_str(),
            a.margins.left,
            a.margins.top
        ),
        ("top", "left", 9.6, 4.8)
    );
    assert_eq!(
        (
            b.anchor.as_str(),
            b.align.as_str(),
            b.margins.left,
            b.margins.bottom
        ),
        ("bottom", "center", 0.0, 0.0)
    );
    // A bottom-anchored cell's row keeps its height; its text sits at the bottom.
    let list = deck
        .display_list("s1", &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    let group = list
        .items
        .iter()
        .find_map(|i| match i {
            Item::Group(g) if g.id == "t1" => Some(g),
            _ => None,
        })
        .unwrap();
    let cells = group.cells.as_ref().unwrap();
    let row = t.rows[0].1;
    assert!(
        cells.iter().all(|c| (c.height - row).abs() < 0.5),
        "{cells:?}"
    );
    let low = group
        .items
        .iter()
        .find_map(|i| match i {
            Item::Text(x) if x.id == "t1:r1:c2" => x.lines.first().map(|l| l.y + l.height),
            _ => None,
        })
        .unwrap();
    assert!((low - row).abs() < 1.0, "{low} {row}");
}

/// SLIDES-TEXT-002: Set Proofing Language: a range's language and Don't check spelling.
#[test]
fn proofing_language() {
    use serde_json::json;
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    run(
        &mut deck,
        json!([
            { "type": "addShape", "id": "b1", "on": "s1", "kind": "textBox", "text": "colour colour" },
            { "type": "formatText", "target": "b1", "from": 0, "to": 6, "set": { "language": "en-GB", "noProof": true } },
        ]),
    )
    .unwrap();
    let f = deck.text_format("b1", 0, 6).unwrap();
    assert_eq!(
        (f.run.language.as_deref(), f.run.no_proof),
        (Some("en-GB"), Some(true))
    );
    assert_eq!(
        deck.text_format("b1", 7, 13).unwrap().run.no_proof,
        Some(false)
    );
    run(
        &mut deck,
        json!({ "type": "formatText", "target": "b1", "from": 0, "to": 6, "set": { "noProof": false } }),
    )
    .unwrap();
    assert_eq!(
        deck.text_format("b1", 0, 13).unwrap().run.no_proof,
        Some(false)
    );
}

/// SLIDES-RENDER-002: lines are spaced as `PowerPoint` spaces them: a single line 1.2 em, the
/// baseline 0.9 em down, whatever the font's own ascent and descent (Carlito's here). Against
/// `PowerPoint`'s picture of 05-text slide 2: 20 pt Calibri, the first baseline at 134.5 px of
/// 1280, the next ones 32 px apart.
#[test]
fn lines_are_spaced_as_powerpoint_spaces_them() {
    use usual_slides::display::DisplayOptions;
    use usual_slides::display::Item;
    use usual_slides::display::text::{FixedMeasurer, Font, Measure, Measurer};
    struct Carlito;
    impl Measurer for Carlito {
        fn measure(&self, text: &str, font: &Font) -> Measure {
            Measure {
                ascent: font.size * 0.952,
                descent: font.size * 0.269,
                ..FixedMeasurer.measure(text, font)
            }
        }
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus/powerpoint");
    let deck = Deck::from_pptx(&std::fs::read(root.join("05-text.pptx")).unwrap()).unwrap();
    let slide = deck.summary().slides[1].id.clone();
    let list = deck
        .display_list(&slide, &DisplayOptions::default(), Some(&Carlito))
        .unwrap();
    let body = list
        .items
        .iter()
        .find_map(|i| match i {
            Item::Text(t)
                if t.lines
                    .first()
                    .is_some_and(|l| l.runs[0].text.starts_with("u=sng")) =>
            {
                Some(t)
            }
            _ => None,
        })
        .unwrap();
    let y = |l: &usual_slides::display::TextLine| body.transform[5] + l.baseline;
    assert!(
        (y(&body.lines[0]) - 134.5).abs() < 1.0,
        "{}",
        y(&body.lines[0])
    );
    assert!(((y(&body.lines[1]) - y(&body.lines[0])) - 32.0).abs() < 0.5);
}

/// SLIDES-TEXT-005: a picture bullet (`a:buBlip`) is drawn from its picture, and its text keeps
/// the hanging indent, as `PowerPoint`'s picture of 05-text slide 7 shows: the text at its left
/// margin (105.6 px of 1280), like the character bullets' around it, the picture at the bullet's
/// place.
#[test]
fn a_picture_bullet_is_drawn_and_keeps_its_hanging_indent() {
    use usual_slides::display::text::FixedMeasurer;
    use usual_slides::display::{DisplayOptions, Item};
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus/powerpoint");
    let deck = Deck::from_pptx(&std::fs::read(root.join("05-text.pptx")).unwrap()).unwrap();
    let slide = deck.summary().slides[6].id.clone();
    let list = deck
        .display_list(&slide, &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    let body = list
        .items
        .iter()
        .find_map(|i| match i {
            Item::Text(t)
                if t.lines
                    .iter()
                    .any(|l| l.runs.iter().any(|r| r.text.starts_with("buBlip"))) =>
            {
                Some(t)
            }
            _ => None,
        })
        .unwrap();
    let line = |start: &str| {
        body.lines
            .iter()
            .find(|l| l.runs.first().is_some_and(|r| r.text.starts_with(start)))
            .unwrap()
    };
    let picture = line("buBlip");
    let bullet = picture.bullet.as_ref().expect("the picture bullet");
    let asset = bullet.picture.as_deref().expect("a picture");
    assert!(deck.assets.iter().any(|a| a.id == asset), "{asset}");
    let x = |l: &usual_slides::display::TextLine| body.transform[4] + l.runs[0].x;
    assert!((x(picture) - 105.6).abs() < 0.5, "{}", x(picture));
    assert!((x(picture) - x(line("buChar •"))).abs() < 0.01);
    assert!((body.transform[4] + bullet.x - 57.6).abs() < 1.0);
}

/// SLIDES-TEXT-006: text `AutoFit` shrinks shows its drawn size, as `PowerPoint`'s Font Size box
/// does (`217-autofit-shrunk-font-size.jpg`): 05-text slide 9 at 77.5%, levels 1, 2 and 9 of
/// 28, 24 and 20 pt show 22, 19 and 16.
#[test]
fn shrunk_text_shows_its_drawn_size() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus/powerpoint");
    let deck = Deck::from_pptx(&std::fs::read(root.join("05-text.pptx")).unwrap()).unwrap();
    let slide = deck.summary().slides[8].id.clone();
    let shapes = deck.slide_view(&slide, false).unwrap().shapes;
    let body = shapes
        .iter()
        .find(|o| {
            deck.plain_text(&o.id)
                .is_ok_and(|t| t.starts_with("Level 1"))
        })
        .unwrap();
    let title = shapes.iter().find(|o| o.id != body.id).unwrap();
    let text = deck.plain_text(&body.id).unwrap();
    let at = |line: &str| {
        let i = text.split('\n').position(|l| l == line).unwrap();
        let from: usize = text
            .split('\n')
            .take(i)
            .map(|l| l.encode_utf16().count() + 1)
            .sum();
        deck.text_format(&body.id, from, from + 1).unwrap().run
    };
    let shown = |line: &str| (at(line).size, at(line).shown_size);
    assert_eq!(shown("Level 1"), (Some(28.0), Some(22.0)));
    assert_eq!(shown("Level 2"), (Some(24.0), Some(19.0)));
    assert_eq!(shown("Level 9"), (Some(20.0), Some(16.0)));
    // Text that is not shrunk has none.
    assert_eq!(
        deck.text_format(&title.id, 0, 1).unwrap().run.shown_size,
        None
    );
}

/// SLIDES-RENDER-001, SLIDES-SHAPE-009: what the painter needs to draw effects, text and table
/// cells as `PowerPoint`'s pictures of the corpus show them (09-effects, 05-text, 06-tables).
#[test]
#[allow(clippy::too_many_lines, clippy::items_after_statements)]
fn the_display_list_carries_effects_text_looks_and_cell_directions() {
    use usual_slides::display::text::FixedMeasurer;
    use usual_slides::display::{DisplayOptions, Item};
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus/powerpoint");
    let list = |file: &str, n: usize| {
        let deck = Deck::from_pptx(&std::fs::read(root.join(file)).unwrap()).unwrap();
        let slide = deck.summary().slides[n - 1].id.clone();
        let list = deck
            .display_list(&slide, &DisplayOptions::default(), Some(&FixedMeasurer))
            .unwrap();
        fn flat(items: Vec<Item>, out: &mut Vec<Item>) {
            for i in items {
                match i {
                    Item::Group(g) => flat(g.items, out),
                    i => out.push(i),
                }
            }
        }
        let mut out = Vec::new();
        flat(list.items, &mut out);
        out
    };
    // Effects: a perspective shadow keeps its shape, a preset shadow is drawn as a plain one,
    // and 3D has its bevel and its extrusion, turned by the camera.
    let effects = list("09-effects.pptx", 1);
    let paths: Vec<_> = effects
        .iter()
        .filter_map(|i| match i {
            Item::Path(p) => p.effects.as_ref().map(|e| (p, e)),
            _ => None,
        })
        .collect();
    let shapes: Vec<_> = paths
        .iter()
        .filter_map(|(_, e)| e.shadow.as_ref()?.shape.as_ref())
        .collect();
    assert!(
        shapes
            .iter()
            .any(|s| (s.sy + 0.23).abs() < 1e-9 && s.align == "br"),
        "{shapes:?}"
    );
    assert!(
        paths
            .iter()
            .any(|(_, e)| e.approximated && e.shadow.as_ref().is_some_and(|s| s.blur == 0.0))
    );
    assert!(
        paths
            .iter()
            .any(|(_, e)| e.bevel == Some(16.0) && e.extrusion.is_none())
    );
    // effectRef idx 3: the theme's third effect style, a soft shadow straight down.
    let themed = paths
        .iter()
        .find(|(p, _)| p.id.ends_with("-23"))
        .and_then(|(_, e)| e.shadow.as_ref());
    assert!(
        themed.is_some_and(|s| (s.blur - 4.0).abs() < 1e-9 && s.color.ends_with("59")),
        "{themed:?}"
    );
    let (deep, e) = paths.iter().find(|(_, e)| e.extrusion.is_some()).unwrap();
    assert!(e.extrusion.as_ref().unwrap().depth > 10.0 && deep.transform[1].abs() > 0.05);
    let glowing = effects.iter().find_map(|i| match i {
        Item::Text(t) => t
            .lines
            .iter()
            .flat_map(|l| &l.runs)
            .find(|r| r.effects.as_ref().is_some_and(|e| e.glow.is_some())),
        _ => None,
    });
    assert!(glowing.is_some_and(|r| r.effects.as_ref().unwrap().shadow.is_some()));

    // Text: outline only fills nothing, superscript is smaller, an underline has its own colour.
    let runs = |items: &[Item]| -> Vec<usual_slides::display::GlyphRun> {
        items
            .iter()
            .filter_map(|i| match i {
                Item::Text(t) => Some(
                    t.lines
                        .iter()
                        .flat_map(|l| l.runs.clone())
                        .collect::<Vec<_>>(),
                ),
                _ => None,
            })
            .flatten()
            .collect()
    };
    let looks = runs(&list("05-text.pptx", 3));
    let outline = looks
        .iter()
        .find(|r| r.text.starts_with("Outline"))
        .unwrap();
    assert!(
        matches!(&outline.fill, Some(usual_slides::display::Paint::Solid { color }) if color == "#00000000")
            && outline.outline.is_some()
    );
    let two = looks.iter().find(|r| r.shift > 0.0).unwrap();
    let mc = looks.iter().find(|r| r.text.contains("mc")).unwrap();
    assert!(
        (two.font.size - mc.font.size * 2.0 / 3.0).abs() < 0.1,
        "{} {}",
        two.font.size,
        mc.font.size
    );
    // Small caps shrink only the lowercase letters: "Small Caps" keeps its S and C full size.
    let capital = looks.iter().find(|r| r.text.trim() == "S").unwrap();
    let small = looks.iter().find(|r| r.text.starts_with("MALL")).unwrap();
    assert!((small.font.size - capital.font.size * 0.8).abs() < 0.1);
    // marR 1 in keeps its lines 96 px short of the right side the other paragraphs reach.
    let indents = list("05-text.pptx", 5);
    let lines = indents
        .iter()
        .find_map(|i| match i {
            Item::Text(t) if t.lines.iter().any(|l| l.runs[0].text.starts_with("marR")) => {
                Some(&t.lines)
            }
            _ => None,
        })
        .unwrap();
    let at = lines
        .iter()
        .position(|l| l.runs[0].text.starts_with("marR"))
        .unwrap();
    let right = |ls: &[usual_slides::display::TextLine]| {
        ls.iter().map(|l| l.x + l.width).fold(0.0, f64::max)
    };
    assert!(right(&lines[at..]) < right(&lines[..at]) - 60.0);
    // `anchor="just"` and `"dist"` are drawn at the bottom, and `anchorCtr` centres the lines,
    // as PowerPoint's picture of 05-text slide 10 shows them.
    let boxes = list("05-text.pptx", 10);
    let text_of = |start: &str| {
        boxes
            .iter()
            .find_map(|i| match i {
                Item::Text(t)
                    if t.lines
                        .first()
                        .is_some_and(|l| l.runs[0].text.starts_with(start)) =>
                {
                    Some(t.lines.clone())
                }
                _ => None,
            })
            .unwrap()
    };
    let bottom = |ls: &[usual_slides::display::TextLine]| ls.last().map_or(0.0, |l| l.y + l.height);
    let (just, dist) = (text_of("anchor=just"), text_of("anchor=dist"));
    assert!(dist[0].y > 40.0 && (bottom(&just) - bottom(&dist)).abs() < 0.5);
    assert!(text_of("anchorCtr")[0].x > 25.0);
    // The text warps carry their paths: 40 of 05-text slide 13's 41 (textNoShape has none),
    // in bands of two but for the arches, the circle and the button.
    let warps: Vec<_> = list("05-text.pptx", 13)
        .iter()
        .filter_map(|i| match i {
            Item::Text(t) => t.warp.clone(),
            _ => None,
        })
        .collect();
    assert_eq!(warps.len(), 40);
    let odd = warps.iter().filter(|w| w.paths.len() % 2 == 1).count();
    assert_eq!(odd, 4);
    let underlines = runs(&list("05-text.pptx", 2));
    assert!(
        underlines
            .iter()
            .any(|r| r.text.starts_with("uLn") && r.underline_color.is_some())
    );

    // A tiled picture fill keeps its tiles' scale and flip.
    let fills = list("04-fills-lines.pptx", 5);
    assert!(fills.iter().any(|i| matches!(i, Item::Path(p) if matches!(&p.fill,
        Some(usual_slides::display::Paint::Image { tiling: Some(t), .. }) if t.flip == "xy" && (t.sx - 0.4).abs() < 1e-9))));

    // Picture adjustments: grayscale, black and white, duotone and a colour made transparent.
    let adjusted: Vec<_> = list("07-pictures-media.pptx", 2)
        .into_iter()
        .filter_map(|i| match i {
            Item::Image(p) => p.corrections,
            _ => None,
        })
        .collect();
    assert!(adjusted.iter().any(|c| c.grayscale));
    assert!(adjusted.iter().any(|c| c.bi_level == Some(0.5)));
    assert!(adjusted.iter().any(|c| c.duotone.is_some()));
    assert!(adjusted.iter().any(|c| {
        c.color_change
            .as_ref()
            .is_some_and(|[_, to]| to.ends_with("00"))
    }));

    // A shape filled with the slide's background: its gradient, laid over the whole slide.
    assert!(
        fills
            .iter()
            .any(|i| matches!(i, Item::Path(p) if p.id.ends_with("-14")
        && p.fill_slide.is_some_and(|[w, h]| (w - 1280.0).abs() < 1e-9 && (h - 720.0).abs() < 1e-9)
        && matches!(p.fill, Some(usual_slides::display::Paint::Linear { .. }))))
    );

    // An SVG picture saved without its PNG is drawn from its SVG.
    let svg = list("07-pictures-media.pptx", 3);
    assert!(
        svg.iter()
            .any(|i| matches!(i, Item::Image(p) if p.asset.is_some()))
    );

    // Tables: vert270 text turned, its row as tall as the others; a diagonal border.
    let table = list("06-tables.pptx", 3);
    let turned = table
        .iter()
        .find_map(|i| match i {
            Item::Text(t)
                if t.lines
                    .iter()
                    .any(|l| l.runs.iter().any(|r| r.text == "vert270")) =>
            {
                Some(t)
            }
            _ => None,
        })
        .unwrap();
    assert!(
        (turned.transform[1] + 1.0).abs() < 1e-9,
        "{:?}",
        turned.transform
    );
    assert!(
        table
            .iter()
            .any(|i| matches!(i, Item::Path(p) if p.line.is_some()
        && p.d.split(['M', 'L', ' ']).filter(|v| !v.is_empty()).filter(|v| *v != "0").count() == 2
        && p.d.starts_with("M0 0L") && !p.d.ends_with(" 0") && !p.d.starts_with("M0 0L0 ")))
    );
}

#[test]
fn copied_slides_and_objects_paste_into_another_deck() {
    use serde_json::json;
    use usual_slides::template::NewSize;
    let png = json!([137, 80, 78, 71, 13, 10, 26, 10, 7]);
    let mut from = Deck::create(NewSize::Widescreen).unwrap();
    run(
        &mut from,
        json!([
            { "type": "addAsset", "id": "a1", "mime": "image/png", "bytes": png },
            { "type": "addShape", "id": "p1", "on": "s1", "kind": "picture", "asset": "a1", "width": 200, "height": 100 },
            { "type": "addShape", "id": "box", "on": "s1", "kind": "shape", "geometry": "rect", "x": 10, "y": 10, "width": 100, "height": 50, "text": "Hello" },
            { "type": "addSlide", "id": "s2", "layout": "l2" },
            { "type": "setPlainText", "target": "s2-1", "text": "Second" },
            { "type": "setPlainText", "target": "s2:notes", "text": "Say it" },
        ]),
    )
    .unwrap();
    let objects = serde_json::to_value(from.clip(&["p1".into(), "box".into()]).unwrap()).unwrap();
    let slides = serde_json::to_value(from.clip(&["s2".into()]).unwrap()).unwrap();

    let mut to = Deck::create(NewSize::Widescreen).unwrap();
    // The picture's bytes are an asset first; without them the paste is refused.
    let paste = json!({ "type": "pasteFrom", "clip": objects, "ids": { "p1": "q1", "box": "q2" }, "on": "s1" });
    assert!(run(&mut to, paste.clone()).is_err());
    run(
        &mut to,
        json!([{ "type": "addAsset", "id": "b1", "mime": "image/png", "bytes": png }, paste]),
    )
    .unwrap();
    assert_eq!(to.picture("q1").unwrap().asset.as_deref(), Some("b1"));
    assert_eq!(to.plain_text("q2").unwrap(), "Hello");

    run(
        &mut to,
        json!({ "type": "pasteFrom", "clip": slides, "ids": { "s2": "t2", "s2-1": "t2-1", "s2-2": "t2-2" }, "at": 1 }),
    )
    .unwrap();
    assert_eq!(to.slides[1].id, "t2");
    assert_eq!(to.slides[1].layout, "l2");
    assert_eq!(to.plain_text("t2-1").unwrap(), "Second");
    assert_eq!(to.plain_text("t2:notes").unwrap(), "Say it");
    let again = Deck::from_pptx(&to.to_pptx(&PptxOptions::default())).unwrap();
    assert_eq!(again.slides.len(), 2);
}

/// SLIDES-MODEL-016, SLIDES-RENDER-004: an embedded font, Embedded OpenType with its data
/// `XOR`-ed as `PowerPoint` writes it, is read as a face; after an edit it is saved again as it was.
#[test]
fn an_embedded_font_is_read_as_a_face_and_kept() {
    use serde_json::json;
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus");
    let ttf = std::fs::read(root.join("fonts/UsualEmbedTest-Regular.ttf")).unwrap();
    let mut deck = open("22-embedded-font.pptx");
    let faces = deck.font_faces();
    assert_eq!(faces.len(), 1);
    assert_eq!(
        (
            faces[0].family.as_str(),
            faces[0].weight.as_str(),
            faces[0].style.as_str()
        ),
        ("Usual Embed Test", "400", "normal")
    );
    assert_eq!(deck.font_data(&faces[0].asset), Some(ttf));
    assert!(
        deck.import_report()
            .iter()
            .all(|f| f.code != "font_not_read")
    );
    let before = parts(&deck.to_pptx(&PptxOptions::default()));
    run(
        &mut deck,
        json!({ "type": "setPlainText", "target": "s256-2", "text": "Edited" }),
    )
    .unwrap();
    let after = parts(&deck.to_pptx(&PptxOptions::default()));
    assert_eq!(
        after.get("ppt/fonts/font1.fntdata"),
        before.get("ppt/fonts/font1.fntdata")
    );
    let again = Deck::from_pptx(&deck.to_pptx(&PptxOptions::default())).unwrap();
    assert_eq!(again.font_faces().len(), 1);
}

/// SLIDES-RENDER-001: a layout's shape filled with the background (`useBgFill`) shows the
/// background of the slide it is drawn on, laid over the whole slide; in Slide Master view, the
/// layout's own.
#[test]
fn a_layouts_background_filled_shape_shows_the_slides_background() {
    use serde_json::json;
    use usual_slides::display::text::FixedMeasurer;
    use usual_slides::display::{DisplayOptions, Item, Paint};
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let slide = deck.slides[0].id.clone();
    let layout = deck.slides[0].layout.clone();
    run(
        &mut deck,
        json!([
            { "type": "addShape", "id": "bg1", "on": layout, "kind": "shape", "geometry": "rect",
              "x": 100, "y": 100, "width": 200, "height": 100, "fill": { "type": "background" } },
            { "type": "setBackground", "targets": [slide], "fill": { "type": "solid", "color": "#336699" } },
            { "type": "setBackground", "targets": [layout], "fill": { "type": "solid", "color": "#996633" } }
        ]),
    )
    .unwrap();
    let fill_of = |page: &str| {
        deck.display_list(page, &DisplayOptions::default(), Some(&FixedMeasurer))
            .unwrap()
            .items
            .into_iter()
            .find_map(|i| match i {
                Item::Path(p) if p.id == "bg1" => Some((p.fill, p.fill_slide)),
                _ => None,
            })
            .unwrap()
    };
    let solid = |c: &str| Some(Paint::Solid { color: c.into() });
    assert_eq!(fill_of(&slide), (solid("#336699ff"), Some([1280.0, 720.0])));
    assert_eq!(
        fill_of(&layout),
        (solid("#996633ff"), Some([1280.0, 720.0]))
    );
    let layer = deck
        .layout_layer(&layout, &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    assert!(
        layer
            .iter()
            .any(|i| matches!(i, Item::Path(p) if p.id == "bg1" && p.fill == solid("#996633ff")))
    );
}

/// A line's own width or arrowheads, with no colour of its own, keep its theme style's colour,
/// as `PowerPoint` draws them.
#[test]
fn a_line_with_only_a_width_or_arrowheads_keeps_its_styles_colour() {
    use serde_json::json;
    use usual_slides::display::text::FixedMeasurer;
    use usual_slides::display::{DisplayOptions, Item};
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let slide = deck.slides[0].id.clone();
    run(
        &mut deck,
        json!([
            { "type": "addShape", "id": "r1", "on": slide, "kind": "shape", "geometry": "rect",
              "x": 100, "y": 100, "width": 200, "height": 100 },
            { "type": "addShape", "id": "c1", "on": slide, "kind": "connector",
              "geometry": "bentConnector3", "x": 400, "y": 100, "width": 200, "height": 100,
              "line": { "tail": { "type": "triangle" } } },
            { "type": "updateShape", "shape": "r1", "set": { "line": { "width": 4.5 } } }
        ]),
    )
    .unwrap();
    let strokes: Vec<_> = deck
        .display_list(&slide, &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap()
        .items
        .into_iter()
        .filter_map(|i| match i {
            Item::Path(p) if p.id == "r1" || p.id == "c1" => Some((p.id, p.line)),
            _ => None,
        })
        .collect();
    assert_eq!(strokes.len(), 2, "{strokes:?}");
    for (id, line) in strokes {
        let line = line.unwrap_or_else(|| panic!("{id} has no line"));
        assert!(
            matches!(&line.paint, usual_slides::display::Paint::Solid { color } if color != "#00000000"),
            "{id}: {line:?}"
        );
        if id == "r1" {
            assert!((line.width - 6.0).abs() < 1e-9, "{line:?}");
        }
    }
}

/// SLIDES-RIBBON-005: a slide says whether its background is its own, for Reset Background,
/// which `PowerPoint` for the web turns on only then (`219-format-background-menu.png`).
#[test]
fn a_slide_says_whether_its_background_is_its_own() {
    use serde_json::json;
    use usual_slides::template::NewSize;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let slide = deck.slides[0].id.clone();
    let own = |deck: &Deck| deck.slide_view(&slide, false).unwrap().own_background;
    assert!(!own(&deck));
    run(
        &mut deck,
        json!({ "type": "setBackground", "targets": [slide], "fill": { "type": "solid", "color": "#336699" } }),
    )
    .unwrap();
    assert!(own(&deck));
    run(
        &mut deck,
        json!({ "type": "setBackground", "targets": [slide], "fill": null }),
    )
    .unwrap();
    assert!(!own(&deck));
}

/// SLIDES-TEXT-005: a picture bullet set on the master is found in the master's relationships,
/// not the slide's.
#[test]
fn a_masters_picture_bullet_is_found_in_the_masters_relationships() {
    use usual_ooxml::zip::Writer;
    use usual_slides::display::text::FixedMeasurer;
    use usual_slides::display::{DisplayOptions, Item};
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus/powerpoint");
    let mut files = parts(&std::fs::read(root.join("05-text.pptx")).unwrap());
    let edit = |files: &mut BTreeMap<String, Vec<u8>>, name: &str, from: &str, to: &str| {
        let text = String::from_utf8(files[name].clone()).unwrap();
        assert!(text.contains(from), "{name}");
        files.insert(name.into(), text.replacen(from, to, 1).into_bytes());
    };
    // The master's first body level: the picture in place of its "•".
    edit(
        &mut files,
        "ppt/slideMasters/slideMaster1.xml",
        "<a:buChar char=\"•\"/>",
        "<a:buBlip><a:blip r:embed=\"rIdBullet\"/></a:buBlip>",
    );
    edit(
        &mut files,
        "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        "</Relationships>",
        "<Relationship Id=\"rIdBullet\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"../media/image1.png\"/></Relationships>",
    );
    let mut zip = Writer::default();
    for (name, bytes) in &files {
        zip.add(name, bytes);
    }
    let deck = Deck::from_pptx(&zip.finish()).unwrap();
    let slide = deck.summary().slides[8].id.clone();
    let list = deck
        .display_list(&slide, &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    let level1 = list
        .items
        .iter()
        .find_map(|i| match i {
            Item::Text(t) => t
                .lines
                .iter()
                .find(|l| l.runs.first().is_some_and(|r| r.text == "Level 1")),
            _ => None,
        })
        .unwrap();
    let asset = level1
        .bullet
        .as_ref()
        .and_then(|b| b.picture.clone())
        .unwrap();
    assert!(deck.assets.iter().any(|a| a.id == asset), "{asset:?}");
}

/// SLIDES-RENDER-001: kept objects (an OLE workbook, ink, a 3D model) carry the pictures their
/// files keep for them, drawn in their boxes as `PowerPoint` draws them (14 slide 1).
#[test]
fn kept_objects_carry_their_fallback_pictures() {
    use usual_slides::display::text::FixedMeasurer;
    use usual_slides::display::{DisplayOptions, Item};
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus/powerpoint");
    let deck = Deck::from_pptx(&std::fs::read(root.join("14-kept-objects.pptx")).unwrap()).unwrap();
    let slide = deck.summary().slides[0].id.clone();
    let list = deck
        .display_list(&slide, &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    let frames: Vec<_> = list
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Frame(f) => Some(f),
            _ => None,
        })
        .collect();
    assert_eq!(frames.len(), 3, "{frames:?}");
    for f in frames {
        let asset = f
            .picture
            .as_deref()
            .unwrap_or_else(|| panic!("{} has no picture", f.kind));
        assert!(deck.assets.iter().any(|a| a.id == asset));
    }
}

/// SLIDES-CHART-004: a chart says its columns' gap width and overlap, and whether its lines are
/// plain (no line of their own), for the painter to draw them as `PowerPoint` does (15 slide 1).
#[test]
fn a_chart_says_its_gap_width_overlap_and_plain_lines() {
    use usual_slides::display::text::FixedMeasurer;
    use usual_slides::display::{DisplayOptions, Item};
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/slides/corpus/powerpoint");
    let deck = Deck::from_pptx(&std::fs::read(root.join("15-charts.pptx")).unwrap()).unwrap();
    let slide = deck.summary().slides[0].id.clone();
    let list = deck
        .display_list(&slide, &DisplayOptions::default(), Some(&FixedMeasurer))
        .unwrap();
    let column = list
        .items
        .iter()
        .find_map(|i| match i {
            Item::Chart(f) => f.chart.as_deref().filter(|c| c.kind == "column"),
            _ => None,
        })
        .unwrap();
    assert_eq!((column.gap_width, column.overlap), (219.0, -27.0));
    assert!(column.plain_lines);
}
