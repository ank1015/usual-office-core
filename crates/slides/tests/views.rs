//! Reads for the editor's views (SLIDES-MODEL-018, SLIDES-EDIT-013, SLIDES-RENDER-006,
//! SLIDES-PPTX-006): masters and sections, a layout or master read and drawn as a slide is, a
//! notes page, the import report, and a deck saved as a template.

use serde_json::json;
use usual_slides::Deck;
use usual_slides::display::{DisplayOptions, Item, text::FixedMeasurer};
use usual_slides::pptx::{Format, PptxOptions};
use usual_slides::template::NewSize;

fn run(deck: &mut Deck, ops: serde_json::Value) {
    let ops: Vec<usual_slides::ops::Op> = match ops {
        serde_json::Value::Array(_) => serde_json::from_value(ops).unwrap(),
        one => vec![serde_json::from_value(one).unwrap()],
    };
    let context = usual_slides::ops::Context {
        author: usual_slides::ops::Author {
            id: "a1".into(),
            kind: usual_slides::ops::AuthorKind::Person,
            name: "Person".into(),
        },
        at: 1_765_000_000_000,
        if_revision: None,
    };
    deck.apply(&ops, &context).unwrap();
}

fn texts(items: &[Item]) -> Vec<String> {
    items
        .iter()
        .flat_map(Item::flatten)
        .filter_map(|i| match i {
            Item::Text(t) => Some(
                t.lines
                    .iter()
                    .flat_map(|l| l.runs.iter().map(|r| r.text.as_str()))
                    .collect::<String>(),
            ),
            _ => None,
        })
        .collect()
}

#[test]
fn masters_and_sections_are_read_with_their_layouts_and_slides() {
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    run(
        &mut deck,
        json!([
            { "type": "addSlide", "id": "s2", "layout": "l2" },
            { "type": "addSlide", "id": "s3", "layout": "l2" },
            { "type": "addSection", "id": "x1", "name": "Start", "at": 0 },
            { "type": "addSection", "id": "x2", "name": "End", "at": 2 },
            { "type": "updateMaster", "master": "m1", "set": { "preserve": true } },
            { "type": "updateLayout", "layout": "l6", "set": { "showMasterShapes": false } }
        ]),
    );
    let masters = deck.master_views();
    assert_eq!(masters.len(), 1);
    let m = &masters[0];
    assert_eq!((m.id.as_str(), m.preserve), ("m1", true));
    assert_eq!(m.layouts.len(), 11);
    assert_eq!(m.layouts[0].slides, vec![0]);
    assert_eq!(m.layouts[1].slides, vec![1, 2]);
    assert_eq!(m.layouts[1].kind.as_deref(), Some("obj"));
    assert!(!m.layouts[5].show_master_shapes && m.layouts[1].show_master_shapes);

    let sections = deck.section_views();
    let got: Vec<_> = sections
        .iter()
        .map(|s| (s.name.as_str(), s.start, s.count))
        .collect();
    assert_eq!(got, vec![("Start", 0, 2), ("End", 2, 1)]);
}

#[test]
fn a_layout_or_master_is_read_and_drawn_as_a_slide() {
    let m = FixedMeasurer;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    // Title and Content: its title and content placeholders, with the master as `layout`.
    let view = deck.slide_view("l2", true).unwrap();
    assert_eq!((view.layout.as_str(), view.index), ("m1", 1));
    let kinds: Vec<_> = view
        .shapes
        .iter()
        .filter_map(|s| s.placeholder.as_ref().map(|p| p.kind.as_str()))
        .collect();
    assert!(
        kinds.contains(&"title") && kinds.contains(&"obj"),
        "{kinds:?}"
    );
    assert!(view.shapes.iter().all(|s| s.width > 0.0));
    let master = deck.slide_view("m1", false).unwrap();
    assert_eq!(master.layout, "m1");
    assert!(deck.slide_view("x9", false).is_err());

    // Drawn with its placeholders' own text, and a shape added to it shows on its slides.
    let list = deck
        .display_list("l2", &DisplayOptions::default(), Some(&m))
        .unwrap();
    assert!(
        texts(&list.items)
            .iter()
            .any(|t| t.contains("Master title"))
    );
    run(
        &mut deck,
        json!([
            { "type": "addSlide", "id": "s2", "layout": "l2" },
            { "type": "addShape", "id": "l2-x", "on": "l2", "kind": "textBox",
              "x": 10, "y": 10, "width": 200, "height": 40, "text": "On every slide" }
        ]),
    );
    let slide = deck
        .display_list("s2", &DisplayOptions::default(), Some(&m))
        .unwrap();
    assert!(texts(&slide.items).iter().any(|t| t == "On every slide"));
    assert!(
        deck.slide_view("l2", false)
            .unwrap()
            .shapes
            .iter()
            .any(|s| s.id == "l2-x")
    );
    let master = deck
        .display_list("m1", &DisplayOptions::default(), Some(&m))
        .unwrap();
    assert!(!texts(&master.items).iter().any(|t| t == "On every slide"));
}

#[test]
#[allow(clippy::float_cmp)]
fn a_notes_page_has_the_slide_box_and_the_notes() {
    let m = FixedMeasurer;
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let page = deck
        .notes_page("s1", &DisplayOptions::default(), Some(&m))
        .unwrap();
    assert_eq!((page.width, page.height), (720.0, 960.0));
    assert_eq!(page.items.len(), 1);
    run(
        &mut deck,
        json!({ "type": "insertText", "target": "s1:notes", "at": 0, "text": "Say hi" }),
    );
    let page = deck
        .notes_page("s1", &DisplayOptions::default(), Some(&m))
        .unwrap();
    let b = page.slide_box;
    assert!(b.y + b.height < page.height / 2.0 + 1.0, "{b:?}");
    assert!((b.width / b.height - 1280.0 / 720.0).abs() < 0.01);
    let notes = page
        .items
        .iter()
        .find_map(|i| match i {
            Item::Text(t) => Some(t),
            _ => None,
        })
        .expect("the notes' text");
    assert_eq!(texts(&page.items), vec!["Say hi".to_owned()]);
    assert!(notes.transform[5] + notes.lines[0].y > b.y + b.height);
    assert!(
        deck.notes_page("s9", &DisplayOptions::default(), Some(&m))
            .is_err()
    );
}

#[test]
fn the_notes_pane_text_runs_at_its_width_from_the_top_named_for_the_text_ops() {
    let m = FixedMeasurer;
    let o = DisplayOptions::default();
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    assert!(
        deck.notes_text("s1", 300.0, &o, Some(&m))
            .unwrap()
            .is_none()
    );
    run(
        &mut deck,
        json!({ "type": "insertText", "target": "s1:notes", "at": 0, "text": "" }),
    );
    let empty = deck.notes_text("s1", 300.0, &o, Some(&m)).unwrap().unwrap();
    assert_eq!((empty.id.as_str(), empty.lines.len()), ("s1:notes", 1));
    let long = "word ".repeat(80);
    run(
        &mut deck,
        json!([
            { "type": "insertText", "target": "s1:notes", "at": 0, "text": long },
            { "type": "formatText", "target": "s1:notes", "from": 0, "to": 4, "set": { "bold": true } },
        ]),
    );
    let item = deck.notes_text("s1", 300.0, &o, Some(&m)).unwrap().unwrap();
    assert!(item.lines.len() > 3, "{}", item.lines.len());
    assert!(item.lines.iter().all(|l| l.x + l.width <= 300.0));
    assert!(item.lines[0].y + item.transform[5] < 20.0);
    assert!(item.lines[0].runs[0].font.bold);
    assert_eq!(
        deck.text_format("s1:notes", 0, 4).unwrap().run.bold,
        Some(true)
    );
    assert!(deck.notes_text("s9", 300.0, &o, Some(&m)).is_err());
}

#[test]
fn a_template_is_saved_with_its_content_type_and_the_report_lists_what_is_left_out() {
    let deck = Deck::create(NewSize::Widescreen).unwrap();
    assert!(deck.import_report().is_empty());
    let bytes = deck.to_pptx(&PptxOptions {
        format: Some(Format::Potx),
        ..PptxOptions::default()
    });
    let archive = usual_ooxml::zip::Archive::new(&bytes).unwrap();
    let content_types =
        String::from_utf8(archive.read("[Content_Types].xml").unwrap().unwrap()).unwrap();
    assert!(content_types.contains("presentationml.template.main+xml"));
    let again = Deck::from_pptx(&bytes).unwrap();
    assert_eq!(again.summary().slide_count, 1);

    // A file with macros: listed once, kept.
    let archive = usual_ooxml::zip::Archive::new(&bytes).unwrap();
    let mut w = usual_ooxml::zip::Writer::default();
    for name in archive.names() {
        let mut part = archive.read(name).unwrap().unwrap();
        let text = String::from_utf8_lossy(&part).into_owned();
        if name == "[Content_Types].xml" {
            part = text
                .replace(
                    "</Types>",
                    "<Default Extension=\"bin\" ContentType=\"application/vnd.ms-office.vbaProject\"/></Types>",
                )
                .into_bytes();
        } else if name == "ppt/_rels/presentation.xml.rels" {
            part = text
                .replace(
                    "</Relationships>",
                    "<Relationship Id=\"rId99\" Type=\"http://schemas.microsoft.com/office/2006/relationships/vbaProject\" Target=\"vbaProject.bin\"/></Relationships>",
                )
                .into_bytes();
        }
        w.add(name, &part);
    }
    w.add("ppt/vbaProject.bin", b"macros");
    let deck = Deck::from_pptx(&w.finish()).unwrap();
    let codes: Vec<_> = deck.import_report().into_iter().map(|f| f.code).collect();
    assert_eq!(codes, vec!["macros".to_owned()]);
    assert!(
        String::from_utf8_lossy(&deck.to_pptx(&PptxOptions::default())).contains("vbaProject.bin")
    );
}

/// SLIDES-EDIT-013: Slide Master › Insert Placeholder adds a content or text placeholder to a
/// layout, which a slide on that layout then has; a master or slide is refused.
#[test]
fn insert_placeholder_adds_a_content_or_text_placeholder_to_a_layout() {
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    run(
        &mut deck,
        json!([
            { "type": "addShape", "id": "p1", "on": "l6", "kind": "placeholder", "placeholder": "content",
              "x": 100, "y": 150, "width": 400, "height": 300 },
            { "type": "addShape", "id": "p2", "on": "l6", "kind": "placeholder", "placeholder": "text" },
            { "type": "addSlide", "id": "s2", "layout": "l6" }
        ]),
    );
    let layout = deck.slide_view("l6", false).unwrap();
    let added: Vec<_> = layout
        .shapes
        .iter()
        .filter(|s| s.id == "p1" || s.id == "p2")
        .map(|s| {
            let p = s.placeholder.as_ref().unwrap();
            (s.id.as_str(), p.kind.as_str(), s.x, s.y, s.width)
        })
        .collect();
    assert_eq!(
        added,
        [
            ("p1", "obj", 100.0, 150.0, 400.0),
            ("p2", "body", 0.0, 0.0, 480.0)
        ]
    );
    let slide = deck.slide_view("s2", false).unwrap();
    let kinds: Vec<_> = slide
        .shapes
        .iter()
        .filter_map(|s| s.placeholder.as_ref().map(|p| p.kind.as_str()))
        .collect();
    assert!(
        kinds.contains(&"obj") && kinds.contains(&"body"),
        "{kinds:?}"
    );

    let context = usual_slides::ops::Context::default();
    for on in ["m1", "s2"] {
        let op = serde_json::from_value(json!({ "type": "addShape", "id": "p3", "on": on,
            "kind": "placeholder", "placeholder": "text" }))
        .unwrap();
        assert!(deck.clone().apply(&[op], &context).is_err());
    }
}

/// SLIDES-EDIT-009: the summary gives the first slide's number, which Slide Sorter numbers the
/// slides from.
#[test]
fn the_summary_gives_the_first_slide_number() {
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    assert_eq!(deck.summary().first_slide_number, 1);
    run(
        &mut deck,
        json!({ "type": "setFirstSlideNumber", "number": 0 }),
    );
    assert_eq!(deck.summary().first_slide_number, 0);
}

#[test]
fn a_link_field_shows_its_value_and_is_kept_in_the_file() {
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let link = json!({ "file": "w1", "part": "t2", "at": { "range": "B2" }, "shown": "Sheet1!B2" });
    run(
        &mut deck,
        json!([
            { "type": "insertText", "target": "s1-2", "at": 0, "text": "Sales: " },
            { "type": "insertField", "target": "s1-2", "at": 7, "field": "link", "link": link },
        ]),
    );
    assert_eq!(deck.plain_text("s1-2").unwrap(), "Sales: \u{fffc}");
    let fields = deck.link_fields();
    assert_eq!(fields.len(), 1);
    assert_eq!((fields[0].at, fields[0].text.as_str()), (7, "Sheet1!B2"));
    assert_eq!(fields[0].link, link);
    run(
        &mut deck,
        json!({ "type": "refreshField", "target": "s1-2", "at": 7, "text": "42" }),
    );
    let m = FixedMeasurer;
    let list = deck
        .display_list("s1", &DisplayOptions::default(), Some(&m))
        .unwrap();
    assert!(
        texts(&list.items).iter().any(|t| t == "Sales: 42"),
        "{:?}",
        texts(&list.items)
    );
    let again = Deck::from_pptx(&deck.to_pptx(&PptxOptions::default())).unwrap();
    let kept = again.link_fields();
    assert_eq!((kept[0].text.as_str(), &kept[0].link), ("42", &link));
    let bad = json!({ "type": "refreshField", "target": "s1-2", "at": 0, "text": "x" });
    let ops: Vec<usual_slides::ops::Op> = vec![serde_json::from_value(bad).unwrap()];
    assert!(
        deck.apply(&ops, &usual_slides::ops::Context::default())
            .is_err()
    );
}

#[test]
fn a_bodys_fields_are_listed_so_that_copied_text_pastes_them_again() {
    let mut deck = Deck::create(NewSize::Widescreen).unwrap();
    let link = json!({ "file": "w1", "part": "t2", "at": { "range": "B2" }, "shown": "Sheet1!B2" });
    run(
        &mut deck,
        json!([
            { "type": "insertText", "target": "s1-2", "at": 0, "text": "Slide  of " },
            { "type": "insertField", "target": "s1-2", "at": 6, "field": "slidenum", "properties": { "bold": true } },
            { "type": "insertField", "target": "s1-2", "at": 11, "field": "link", "link": link },
        ]),
    );
    let fields = deck.fields("s1-2").unwrap();
    let kinds: Vec<_> = fields.iter().map(|f| (f.at, f.field.as_str())).collect();
    assert_eq!(kinds, vec![(6, "slidenum"), (11, "link")]);
    assert_eq!(fields[1].link.as_ref(), Some(&link));
    // Pasted elsewhere: the same fields, put in with insertField.
    let mut ops =
        vec![json!({ "type": "insertText", "target": "s1-1", "at": 0, "text": "Slide  of " })];
    for f in &fields {
        let mut op =
            json!({ "type": "insertField", "target": "s1-1", "at": f.at, "field": f.field });
        if let Some(l) = &f.link {
            op["link"] = l.clone();
        }
        ops.push(op);
    }
    run(&mut deck, serde_json::Value::Array(ops));
    let again = deck.fields("s1-1").unwrap();
    assert_eq!(
        again
            .iter()
            .map(|f| (f.at, f.field.clone(), f.link.clone()))
            .collect::<Vec<_>>(),
        fields
            .iter()
            .map(|f| (f.at, f.field.clone(), f.link.clone()))
            .collect::<Vec<_>>(),
    );
    let m = FixedMeasurer;
    let list = deck
        .display_list("s1", &DisplayOptions::default(), Some(&m))
        .unwrap();
    assert!(
        texts(&list.items)
            .iter()
            .any(|t| t.starts_with("Slide 1 of ")),
        "{:?}",
        texts(&list.items)
    );
    assert!(deck.fields("nothing").is_err());
}

#[test]
fn the_themes_are_read_alone_as_the_design_context_has_them() {
    let deck = Deck::create(NewSize::Widescreen).unwrap();
    let themes = deck.themes();
    assert_eq!(themes, deck.design_context().themes);
    assert_eq!(themes[0].colors.len(), 12);
}
