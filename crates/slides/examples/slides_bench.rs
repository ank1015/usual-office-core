//! End-to-end slides benchmarks: `Deck::create`, `Deck::apply` (text/shape/table edits on a
//! multi-slide deck), `to_json`/`from_json`, `slide_view`, and `to_pptx`/`from_pptx`.
//!
//! `cargo run --release -p usual-slides --example slides_bench`

use std::hint::black_box;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use usual_slides::Deck;
use usual_slides::ops::{Author, AuthorKind, Context, Op};
use usual_slides::pptx::PptxOptions;
use usual_slides::template::NewSize;

fn cx() -> Context {
    Context {
        author: Author {
            id: "u1".into(),
            name: "Bench".into(),
            kind: AuthorKind::Person,
        },
        at: 1_700_000_000_000,
        if_revision: None,
    }
}

fn ops(value: &Value) -> Vec<Op> {
    serde_json::from_value(value.clone()).expect("valid ops")
}

fn micros(d: Duration) -> f64 {
    d.as_secs_f64() * 1e6
}

fn median<T>(label: &str, repeats: usize, mut f: impl FnMut() -> T) {
    let mut times = Vec::with_capacity(repeats);
    for _ in 0..repeats {
        let start = Instant::now();
        let out = black_box(f());
        times.push(start.elapsed());
        drop(out);
    }
    times.sort_unstable();
    println!("{label}\t{:.3}", micros(times[repeats / 2]));
}

fn edit_and_undo(label: &str, deck: &mut Deck, batch: &Value, context: &Context) {
    let batch_ops = ops(batch);
    let mut forward = Vec::with_capacity(11);
    let mut back = Vec::with_capacity(11);
    for _ in 0..11 {
        let start = Instant::now();
        let applied = black_box(deck.apply(&batch_ops, context).expect("apply"));
        forward.push(start.elapsed());
        let start = Instant::now();
        black_box(deck.apply(&applied.reverse, context).expect("undo"));
        back.push(start.elapsed());
    }
    forward.sort_unstable();
    back.sort_unstable();
    println!("{label}\t{:.3}", micros(forward[5]));
    println!("{label}_undo\t{:.3}", micros(back[5]));
}

fn build_deck(slides: usize, context: &Context) -> Deck {
    let mut deck = Deck::create(NewSize::Widescreen).expect("create");
    let mut setup = vec![json!({
        "type": "insertText",
        "target": "s1-1",
        "at": 0,
        "text": "Quarterly Review"
    })];
    for i in 2..=slides {
        let sid = format!("s{i}");
        setup.push(json!({ "type": "addSlide", "id": sid, "layout": "l2" }));
        setup.push(json!({
            "type": "insertText",
            "target": format!("{sid}-1"),
            "at": 0,
            "text": format!("Slide {i} Title")
        }));
        setup.push(json!({
            "type": "addShape",
            "id": format!("sh-{i}"),
            "on": sid,
            "kind": "shape",
            "geometry": "rect",
            "x": 80.0,
            "y": 140.0,
            "width": 320.0,
            "height": 180.0,
            "text": format!("Card {i} content with summary metrics.")
        }));
        if i % 4 == 0 {
            setup.push(json!({
                "type": "addShape",
                "id": format!("tbl-{i}"),
                "on": sid,
                "kind": "table",
                "x": 440.0,
                "y": 140.0,
                "width": 420.0,
                "height": 200.0,
                "rows": [
                    { "id": "r1" },
                    { "id": "r2" },
                    { "id": "r3" }
                ],
                "columns": [
                    { "id": "c1" },
                    { "id": "c2" },
                    { "id": "c3" }
                ]
            }));
        }
    }
    deck.apply(&ops(&Value::Array(setup)), context)
        .expect("build multi-slide deck");
    deck
}

fn main() {
    let context = cx();

    median("deck_create", 11, || {
        Deck::create(NewSize::Widescreen).expect("create")
    });

    let mut deck = build_deck(20, &context);
    let json_text = deck.to_json(false);
    let pptx_bytes = deck.to_pptx(&PptxOptions::default());
    println!("deck_json_bytes\t{}", json_text.len());
    println!("deck_pptx_bytes\t{}", pptx_bytes.len());

    median("to_json", 11, || deck.to_json(false));
    median("from_json", 11, || {
        Deck::from_json(&json_text, None).expect("from_json")
    });
    median("slide_view", 11, || {
        deck.slide_view("s12", true).expect("slide_view")
    });
    median("to_pptx", 11, || deck.to_pptx(&PptxOptions::default()));
    median("from_pptx", 11, || {
        Deck::from_pptx(&pptx_bytes).expect("from_pptx")
    });

    edit_and_undo(
        "apply_insert_text",
        &mut deck,
        &json!([
            { "type": "insertText", "target": "s10-1", "at": 0, "text": "Updated: " }
        ]),
        &context,
    );
    edit_and_undo(
        "apply_add_shape",
        &mut deck,
        &json!([
            {
                "type": "addShape",
                "id": "bench-shape",
                "on": "s10",
                "kind": "shape",
                "geometry": "roundRect",
                "x": 120.0,
                "y": 240.0,
                "width": 220.0,
                "height": 90.0,
                "text": "Callout"
            }
        ]),
        &context,
    );
    edit_and_undo(
        "apply_table_insert_row",
        &mut deck,
        &json!([
            {
                "type": "insertRows",
                "table": "tbl-12",
                "at": 1,
                "rows": [{ "id": "r-bench" }]
            }
        ]),
        &context,
    );
}
