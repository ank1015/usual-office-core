//! Engine timings in microseconds. `PERF_FIXTURES` exports the same inputs for Chromium.
#[path = "perf/workloads.rs"]
mod workloads;

use std::{
    env, fs,
    hint::black_box,
    path::PathBuf,
    time::{Duration, Instant},
};
use usual_core::{DocPlace, DocRange, Document, Op, Suggestion, doc_from_docx};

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
