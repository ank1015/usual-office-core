//! End-to-end canvas pipeline benchmarks through `Canvas::apply`, component edits
//! (`ComponentTree`), and `Canvas::to_json`/`from_json`.
//!
//! `cargo run --release -p usual-canvas --example canvas_bench`

#![allow(clippy::too_many_lines)]

use std::fmt::Write;
use std::hint::black_box;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use usual_canvas::{Author, AuthorKind, Canvas, Context, Op};

fn cx() -> Context {
    Context::new(
        Author {
            id: "u1".into(),
            name: "Bench".into(),
            kind: AuthorKind::Person,
        },
        1_700_000_000_000,
    )
}

fn ops(value: &Value) -> Vec<Op> {
    serde_json::from_value(value.clone()).expect("valid ops")
}

fn frame_html(sections: usize) -> String {
    let mut s = String::from(
        "<!doctype html><html><head><title>Canvas Bench</title><style>.card{padding:8px}</style></head><body><main id=\"root\">",
    );
    for i in 0..sections {
        let _ = write!(
            s,
            "<section class=\"card\" data-idx=\"{i}\"><h2 id=\"h{i}\">Section {i}</h2><p class=\"lead\">Body copy {i} with <b>emphasis</b>.</p></section>"
        );
    }
    s.push_str("<div id=\"slot\"></div></main></body></html>");
    s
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

fn edit_and_undo(label: &str, canvas: &mut Canvas, batch: &Value, context: &Context) {
    let batch_ops = ops(batch);
    let mut forward = Vec::with_capacity(11);
    let mut back = Vec::with_capacity(11);
    for _ in 0..11 {
        let start = Instant::now();
        let applied = black_box(canvas.apply(batch_ops.clone(), context).expect("apply"));
        forward.push(start.elapsed());
        let start = Instant::now();
        black_box(canvas.apply(applied.reverse, context).expect("undo"));
        back.push(start.elapsed());
    }
    forward.sort_unstable();
    back.sort_unstable();
    println!("{label}\t{:.3}", micros(forward[5]));
    println!("{label}_undo\t{:.3}", micros(back[5]));
}

fn main() {
    let context = cx();
    let mut canvas = Canvas::new();

    // Build a multi-frame canvas with 10 frames of 50 sections each (~1,500+ elements total).
    let html = frame_html(50);
    let mut setup = Vec::new();
    for i in 1..=10 {
        setup.push(json!({
            "type": "addFrame",
            "id": format!("f{i}"),
            "page": "p1",
            "name": format!("Frame {i}"),
            "x": f64::from(i - 1) * 420.0,
            "y": 0.0,
            "width": 400.0,
            "height": 600.0,
            "html": html
        }));
    }
    canvas
        .apply(ops(&Value::Array(setup)), &context)
        .expect("setup frames");

    // Create a component from the first section element in f1 and instantiate it across all 10 frames
    // so ComponentTree edits propagate across frames.
    canvas
        .apply(
            ops(&json!([
                {
                    "type": "createComponent",
                    "id": "card-btn",
                    "name": "Card Button",
                    "from": {
                        "frame": "f1",
                        "element": "e7"
                    }
                }
            ])),
            &context,
        )
        .expect("create component");

    let mut instantiate = Vec::new();
    for i in 1..=10 {
        instantiate.push(json!({
            "type": "insertInstance",
            "frame": format!("f{i}"),
            "component": "card-btn"
        }));
    }
    canvas
        .apply(ops(&Value::Array(instantiate)), &context)
        .expect("insert instances");

    let json_text = canvas.to_json(false).expect("to_json");
    println!("canvas_bytes\t{}", json_text.len());

    median("to_json", 11, || canvas.to_json(false).expect("to_json"));
    median("from_json", 11, || {
        Canvas::from_json(&json_text, None).expect("from_json")
    });

    // Element edits through full Canvas::apply + Tx::try_edit.
    let target_el = {
        let mut temp = canvas.clone();
        let tree = temp
            .apply(
                ops(&json!([
                    {"type": "setAttribute", "frame": "f5", "element": "e6", "name": "data-probe", "value": "1"}
                ])),
                &context,
            )
            .ok();
        if tree.is_some() { "e6" } else { "e4" }
    };

    edit_and_undo(
        "apply_set_attribute",
        &mut canvas,
        &json!([
            {"type": "setAttribute", "frame": "f5", "element": target_el, "name": "data-bench", "value": "yes"}
        ]),
        &context,
    );
    edit_and_undo(
        "apply_set_style",
        &mut canvas,
        &json!([
            {"type": "setStyle", "frame": "f5", "element": target_el, "styles": {"color": "#222222"}}
        ]),
        &context,
    );
    edit_and_undo(
        "apply_update_frame",
        &mut canvas,
        &json!([
            {"type": "updateFrame", "frame": "f5", "x": 1800.0, "y": 40.0}
        ]),
        &context,
    );
    edit_and_undo(
        "component_update_propagate",
        &mut canvas,
        &json!([
            {
                "type": "updateComponent",
                "component": "card-btn",
                "html": "<button class=\"cta primary\">Updated Action</button>"
            }
        ]),
        &context,
    );
    edit_and_undo(
        "component_insert_instance",
        &mut canvas,
        &json!([
            {"type": "insertInstance", "frame": "f1", "component": "card-btn"}
        ]),
        &context,
    );
}
