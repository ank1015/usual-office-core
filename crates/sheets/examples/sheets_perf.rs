//! Native release benchmarks. Pass a generated workbook, workload size and measurement group:
//! `cargo run --release -p usual-sheets --example sheets_perf -- large.json large edit`.
//! Generate input with `python3 crates/sheets/examples/sheets_perf/fixture.py large large.json`.
//! The io group accepts a real .xlsx path as its optional fourth argument.
use std::{collections::BTreeMap, env, fs, hint::black_box, time::Instant};
use usual_base::{ChunkedCheckpoint, decode_checkpoint, encode_checkpoint};
use usual_sheets::{CellRef, Op, PasteMode, Range, SortKey, Workbook, file, xlsx};

const SHEET: &str = "sheet-1";

fn set(row: u32, col: u32, input: String) -> Op {
    Op::SetCell {
        sheet: SHEET.into(),
        row,
        col,
        input,
    }
}

fn bench<T>(name: &str, repeats: usize, mut f: impl FnMut(usize) -> T) {
    let mut samples = Vec::with_capacity(repeats);
    for i in 0..repeats {
        let start = Instant::now();
        let result = black_box(f(i));
        samples.push(start.elapsed().as_nanos());
        drop(result);
    }
    samples.sort_unstable();
    println!(
        "{name}\t{}\t{}\t{repeats}",
        samples[repeats / 2],
        samples[(repeats * 95).div_ceil(100) - 1]
    );
}

fn edits(book: &mut Workbook, large: bool) {
    let last = if large { 99_999 } else { 19 };
    // These two edits touch the same input and one dependent, with a constant and a formula.
    book.apply(set(last, 25, format!("=Y{}+1", last + 1)))
        .unwrap();
    for formula in [false, true] {
        bench(
            if formula {
                "formula_edit"
            } else {
                "value_edit"
            },
            1000,
            |i| {
                let value = if formula {
                    format!("={}+1", i % 2)
                } else {
                    (i % 2).to_string()
                };
                book.apply(set(last, 24, value)).unwrap();
            },
        );
    }
    bench("chain", 9, |i| {
        book.apply(set(1, 0, (i + 2).to_string())).unwrap();
    });
    let address = if large { "A50000:T50049" } else { "A1:J20" };
    bench("viewport", 31, |_| book.read_range(SHEET, address).unwrap());
}

fn bulk(input: &str, large: bool) {
    let rows = if large { 100_000 } else { 20 };
    let cols = if large { 20 } else { 10 };
    let range = Range {
        start_row: 0,
        start_col: 0,
        end_row: rows - 1,
        end_col: cols - 1,
    };
    // Reset the workbook outside each timed operation; sort always starts with the same permutation.
    for name in ["fill", "paste", "sort"] {
        for _ in 0..3 {
            let mut book = file::from_json(input).unwrap();
            let op = match name {
                "paste" => Some(Op::PasteRange {
                    sheet: SHEET.into(),
                    at: CellRef { row: rows, col: 0 },
                    source: Box::new(
                        book.copy_range(
                            SHEET,
                            Range {
                                end_row: rows.min(1000) - 1,
                                ..range
                            },
                        )
                        .unwrap(),
                    ),
                    mode: PasteMode::All,
                }),
                "sort" => Some(Op::SortRange {
                    sheet: SHEET.into(),
                    range,
                    keys: vec![SortKey {
                        column: 1,
                        ascending: true,
                    }],
                    has_header: true,
                }),
                _ => None,
            };
            let ops = if op.is_none() {
                (0..rows.min(10_000))
                    .map(|r| set(r, 26, "7".into()))
                    .collect()
            } else {
                Vec::new()
            };
            let start = Instant::now();
            if let Some(op) = op {
                book.apply(op).unwrap();
            } else {
                black_box(book.apply_ops_with_reverse(ops).unwrap());
            }
            println!("{name}\t{}\t-\t1", start.elapsed().as_nanos());
        }
    }
}

fn io(input: &str, real: Option<&String>) {
    let book = file::from_json(input).unwrap();
    bench("to_json", 3, |_| file::to_json(&book));
    bench("from_json", 3, |_| file::from_json(input).unwrap());
    bench("xlsx_write", 3, |_| xlsx::write(&book).unwrap());
    let bytes = xlsx::write(&book).unwrap().0;
    drop(book);
    bench("xlsx_read", 3, |_| xlsx::read(&bytes).unwrap());
    if let Some(path) = real {
        let bytes = fs::read(path).unwrap();
        let (book, _) = xlsx::read(&bytes).unwrap();
        bench("real_xlsx_read", 5, |_| xlsx::read(&bytes).unwrap());
        bench("real_xlsx_write", 5, |_| xlsx::write(&book).unwrap());
    }
}

fn checkpoint(input: &str, large: bool) {
    let mut book = file::from_json(input).unwrap();
    let full = book.checkpoint_full();
    let full_bytes: usize =
        full.manifest.len() + full.dirty.iter().map(|(_, b)| b.len()).sum::<usize>();
    let packed = encode_checkpoint(&book);
    println!(
        "checkpoint_sizes\tmanifest={}\tchunks={}\ttotal_bytes={}\tpacked_bytes={}",
        full.manifest.len(),
        full.dirty.len(),
        full_bytes,
        packed.len()
    );
    bench("checkpoint_full", 5, |_| book.checkpoint_full());
    bench("checkpoint_encode_packed", 5, |_| encode_checkpoint(&book));

    // Seed clean state, then measure 1-cell dirty checkpoint encode time & size.
    let mut store: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let initial = book.checkpoint_dirty();
    for (k, v) in initial.dirty {
        store.insert(k, v);
    }
    let target_row = if large { 50_000 } else { 5 };
    let mut dirty_bytes = 0usize;
    let mut dirty_chunks = 0usize;
    bench("checkpoint_dirty_1cell", 31, |i| {
        book.apply(set(target_row, 0, (1000 + i).to_string()))
            .unwrap();
        let delta = book.checkpoint_dirty();
        dirty_chunks = delta.dirty.len();
        dirty_bytes =
            delta.manifest.len() + delta.dirty.iter().map(|(_, b)| b.len()).sum::<usize>();
        delta
    });
    println!("checkpoint_dirty_1cell_size\tchunks={dirty_chunks}\tbytes={dirty_bytes}");

    // Cold binary decode from chunk store.
    let latest = book.checkpoint_full();
    store.clear();
    for (k, v) in latest.dirty {
        store.insert(k, v);
    }
    let manifest = latest.manifest;
    drop(book);
    bench("checkpoint_decode_cold", 5, |_| {
        Workbook::from_checkpoint(&manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap()
    });
    bench("checkpoint_decode_packed", 5, |_| {
        decode_checkpoint::<Workbook>(&packed).unwrap()
    });
}

fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    let large = args[1] == "large";
    if args[2] == "checkpoint_save" {
        let input = fs::read_to_string(&args[0]).unwrap();
        let book = file::from_json(&input).unwrap();
        let packed = encode_checkpoint(&book);
        fs::write(&args[3], &packed).unwrap();
        println!("saved\t{}", packed.len());
        return;
    }
    if args[2] == "checkpoint_memory" {
        let packed = fs::read(&args[0]).unwrap();
        let book: Workbook = decode_checkpoint(&packed).unwrap();
        drop(packed);
        black_box(book);
        return;
    }
    let input = fs::read_to_string(&args[0]).unwrap();
    match args[2].as_str() {
        "edit" => edits(&mut file::from_json(&input).unwrap(), large),
        "bulk" => bulk(&input, large),
        "io" => io(&input, args.get(3)),
        "checkpoint" => checkpoint(&input, large),
        "memory" => {
            let book = file::from_json(&input).unwrap();
            drop(input);
            black_box(book);
        }
        _ => panic!(
            "expected edit, bulk, io, checkpoint, checkpoint_save, checkpoint_memory or memory"
        ),
    }
}
