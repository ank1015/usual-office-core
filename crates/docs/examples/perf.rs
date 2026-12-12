//! Engine timings in microseconds. `PERF_FIXTURES` exports the same inputs for Chromium.
#[path = "perf/workloads.rs"]
mod workloads;

use std::{
    env, fs,
    hint::black_box,
    path::PathBuf,
    time::{Duration, Instant},
};
use usual_docs::{DocPlace, DocRange, Document, Op, Suggestion, doc_from_docx};

fn median<T>(name: &str, mut f: impl FnMut() -> T) {
    let mut times = Vec::new();
    for _ in 0..11 {
        let start = Instant::now();
        let value = black_box(f());
        times.push(start.elapsed());
        drop(value);
    }
    times.sort_unstable();
    println!("{name}\t{:.3}", micros(times[5]));
}

fn micros(d: Duration) -> f64 {
    d.as_secs_f64() * 1e6
}

fn reverse_and_range(doc: &Document, paragraph: &str) {
    let insert = Op::InsertText {
        paragraph: paragraph.into(),
        at: 25,
        marks: None,
        text: "x".into(),
    };
    let place = DocPlace {
        paragraph: paragraph.into(),
        at: 25,
    };
    let range = DocRange {
        from: place.clone(),
        to: place,
        deleted: false,
    };
    median("range_after", || {
        doc.range_after(range.clone(), std::slice::from_ref(&insert))
            .unwrap()
    });
    let mark = Suggestion {
        id: "revision".into(),
        author: "Author".into(),
        time: 1.0,
    };
    median("suggest", || {
        doc.suggest_edits(std::slice::from_ref(&insert), &mark)
            .unwrap()
    });
    let mut cursor = doc.clone();
    let mut undo = cursor.apply(vec![insert]).unwrap();
    let mut times = Vec::new();
    for _ in 0..11 {
        let start = Instant::now();
        let redo = cursor.apply(undo).unwrap();
        times.push(start.elapsed());
        undo = cursor.apply(redo).unwrap();
    }
    times.sort_unstable();
    println!("undo\t{:.3}", micros(times[5]));
}

/// Applies a batch and then its reverse eleven times: the median of each.
fn edit_and_undo(name: &str, doc: &mut Document, ops: &[Op]) {
    let (mut forward, mut back) = (Vec::new(), Vec::new());
    for _ in 0..11 {
        let start = Instant::now();
        let undo = black_box(doc.apply(ops.to_vec()).unwrap());
        forward.push(start.elapsed());
        let start = Instant::now();
        black_box(doc.apply(undo).unwrap());
        back.push(start.elapsed());
    }
    forward.sort_unstable();
    back.sort_unstable();
    println!("{name}\t{:.3}", micros(forward[5]));
    println!("{name}_undo\t{:.3}", micros(back[5]));
}

fn op(value: serde_json::Value) -> Op {
    serde_json::from_value(value).unwrap()
}

/// Edits other than typing, at the typing paragraph, each undone before the next.
fn edits(doc: &mut Document, paragraph: &str) {
    use serde_json::json;
    let cases = [
        (
            "delete",
            json!({"type":"deleteText","paragraph":paragraph,"from":24,"to":25}),
        ),
        (
            "split",
            json!({"type":"splitParagraph","paragraph":paragraph,"at":25,"id":"perf-split"}),
        ),
        (
            "join",
            json!({"type":"joinParagraphs","paragraph":paragraph}),
        ),
        (
            "format",
            json!({"type":"formatText","paragraph":paragraph,"from":5,"to":15,"marks":{"bold":true}}),
        ),
        (
            "set_paragraph",
            json!({"type":"setParagraph","paragraph":paragraph,"settings":{"list":{"kind":"bullet","level":0}}}),
        ),
        (
            "set_style",
            json!({"type":"setStyle","key":"Heading 2","definition":{"name":"heading 2","basedOn":"Normal","next":"Normal","outlineLevel":1,"run":{"size":15}}}),
        ),
        ("reject_all", json!({"type":"rejectSuggestions"})),
    ];
    for (name, value) in cases {
        edit_and_undo(name, doc, &[op(value)]);
    }
    let page: Vec<_> = (0..30)
        .map(|i| json!({"id":format!("paste-{i}"),"style":"Normal","runs":[{"text":"Pasted paragraph of ordinary text, "},{"text":"some of it bold.","bold":true}]}))
        .collect();
    edit_and_undo(
        "paste_page",
        doc,
        &[op(
            json!({"type":"insertParagraphs","after":paragraph,"paragraphs":page}),
        )],
    );
    if doc.to_json().contains("table-60") {
        let cells: Vec<_> = (0..8)
            .map(|c| json!({"id":format!("perf-cell-{c}"),"paragraphs":[{"id":format!("perf-cell-p-{c}"),"style":"Normal"}]}))
            .collect();
        edit_and_undo(
            "table_row",
            doc,
            &[op(
                json!({"type":"insertTableRows","table":"table-60","at":2,"rows":[{"id":"perf-row","cells":cells}]}),
            )],
        );
    }
    // Consecutive Backspace after typing, as the typing loop leaves the paragraph.
    let mut times = Vec::new();
    for at in (26..226).rev() {
        let ops = vec![Op::DeleteText {
            paragraph: paragraph.into(),
            from: at - 1,
            to: at,
        }];
        let start = Instant::now();
        black_box(doc.apply(ops).unwrap());
        times.push(start.elapsed());
    }
    times.sort_unstable();
    println!("backspace_median\t{:.3}", micros(times[99]));
}

fn main() {
    println!("verify-reverse={}", cfg!(feature = "verify-reverse"));
    for (name, long, paragraph) in [("small", false, "p-1"), ("long", true, "p-60")] {
        let mut doc = workloads::workload(long);
        let json = doc.to_json();
        let word = doc.docx("Benchmark").unwrap();
        if let Some(dir) = env::var_os("PERF_FIXTURES") {
            let dir = PathBuf::from(dir);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join(format!("{name}.json")), &json).unwrap();
            fs::write(dir.join(format!("{name}.docx")), &word).unwrap();
            fs::write(
                dir.join(format!("{name}.view.json")),
                serde_json::to_vec(&doc.view()).unwrap(),
            )
            .unwrap();
        }
        println!("{name}");
        median("view", || doc.view());
        median("to_json", || doc.to_json());
        median("from_json", || Document::from_json(&json).unwrap());
        median("docx_write", || doc.docx("Benchmark").unwrap());
        median("docx_read", || doc_from_docx(&word).unwrap());
        median("resolve_anchor", || doc.resolve_anchor(paragraph).unwrap());
        median("styles", || doc.doc_styles());
        reverse_and_range(&doc, paragraph);
        let mut times = Vec::new();
        for at in 25..1025 {
            let ops = vec![Op::InsertText {
                paragraph: paragraph.into(),
                at,
                text: "x".into(),
                marks: None,
            }];
            let start = Instant::now();
            let inverse = black_box(doc.apply(ops).unwrap());
            times.push(start.elapsed());
            drop(inverse);
        }
        times.sort_unstable();
        println!(
            "insert_median\t{:.3}\ninsert_p95\t{:.3}",
            micros(times[499]),
            micros(times[949])
        );
        edits(&mut doc, paragraph);
    }
    let real = env::var_os("PERF_REAL").map(PathBuf::from).or_else(|| {
        Some(
            PathBuf::from(env::var_os("HOME")?)
                .join("Desktop/usual-office-core/.notes/word-compare/real-world"),
        )
    });
    if let Some(dir) = real.filter(|path| path.is_dir()) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let name = path.file_name().unwrap().to_string_lossy();
            if name.starts_with("Thesis") || name.starts_with("Assurance") {
                let bytes = fs::read(&path).unwrap();
                median(&name, || doc_from_docx(&bytes).unwrap());
            }
        }
    }
}
