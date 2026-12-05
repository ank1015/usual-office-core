//! Repeatable latency benchmark harness for `usual-core`.
//!
//! Run with:
//! `cargo test --release -p usual-core --test perf -- --ignored --nocapture`

use std::time::Instant;

use usual_core::file;
use usual_core::{
    Border, BorderPatch, BorderStyle, CellFormat, Change, Component, ComponentPlacement,
    FormatPatch, NumberFormat, NumberFormatKind, Op, Range, Workbook,
};

fn measure<T>(name: &str, f: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let result = f();
    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
    println!("{name:<34} | {elapsed_ms:9.3} ms");
    result
}

fn set(sheet: &str, row: u32, col: u32, input: impl Into<String>) -> Op {
    Op::SetCell {
        sheet: sheet.to_owned(),
        row,
        col,
        input: input.into(),
    }
}

fn rect(r1: u32, c1: u32, r2: u32, c2: u32) -> Range {
    Range {
        start_row: r1,
        start_col: c1,
        end_row: r2,
        end_col: c2,
    }
}

fn build_rich_workbook(rows: u32) -> (Workbook, String) {
    let mut wb = Workbook::new();
    let sheet = wb.sheets()[0].id.clone();
    for r in 0..rows {
        wb.apply(set(&sheet, r, 0, format!("Item-{r}"))).unwrap();
        wb.apply(set(&sheet, r, 1, format!("{}", (r % 500) + 1)))
            .unwrap();
        wb.apply(set(&sheet, r, 2, format!("=B{}*1.15", r + 1)))
            .unwrap();
        wb.apply(set(&sheet, r, 3, format!("=C{}-B{}", r + 1, r + 1)))
            .unwrap();
    }
    for (col, kind) in [
        (1, NumberFormatKind::Currency),
        (2, NumberFormatKind::Currency),
        (3, NumberFormatKind::Percent),
    ] {
        wb.apply(Op::SetFormat {
            sheet: sheet.clone(),
            range: rect(0, col, rows - 1, col),
            format: FormatPatch {
                number_format: Change::Set(NumberFormat {
                    kind,
                    pattern: None,
                }),
                ..FormatPatch::default()
            },
        })
        .unwrap();
    }
    let edge = Change::Set(Border {
        style: BorderStyle::Solid,
        color: "#000000".into(),
    });
    wb.apply(Op::SetBorders {
        sheet: sheet.clone(),
        range: rect(0, 0, rows - 1, 3),
        borders: BorderPatch {
            top: edge.clone(),
            bottom: edge.clone(),
            left: edge.clone(),
            right: edge,
            ..BorderPatch::default()
        },
    })
    .unwrap();
    wb.apply(Op::SetComponent {
        sheet: sheet.clone(),
        component: Component {
            id: "c1".into(),
            title: "Summary".into(),
            placement: ComponentPlacement::InRange {
                range: rect(0, 5, 5, 8),
            },
            html: "<div>ok</div>".into(),
            libs: Vec::new(),
            fallback: None,
        },
    })
    .unwrap();
    (wb, sheet)
}

#[test]
#[ignore = "benchmark harness; run explicitly in release mode"]
#[allow(clippy::too_many_lines)]
fn bench_engine() {
    println!("=== usual-core engine benchmarks ===");

    // 1. Bulk SetCell literals (10,000 cells)
    let _wb1 = measure("1_bulk_set_cell_10k", || {
        let mut wb = Workbook::new();
        let sheet = wb.sheets()[0].id.clone();
        for r in 0..2_500_u32 {
            wb.apply(set(&sheet, r, 0, format!("Label {r}"))).unwrap();
            wb.apply(set(&sheet, r, 1, format!("{}", r * 17 + 3)))
                .unwrap();
            wb.apply(set(&sheet, r, 2, format!("${}.50", r + 10)))
                .unwrap();
            wb.apply(set(&sheet, r, 3, format!("{}%", r % 100)))
                .unwrap();
        }
        wb
    });

    // 2. Formula chain + range SUMs (1,500 rows) + single-cell edit recalc
    let (mut wb2, s2) = measure("2a_formula_chain_build_1500", || {
        let mut wb = Workbook::new();
        let sheet = wb.sheets()[0].id.clone();
        wb.apply(set(&sheet, 0, 0, "10")).unwrap();
        for r in 1..1_500_u32 {
            wb.apply(set(&sheet, r, 0, format!("=A{r}"))).unwrap();
            wb.apply(set(&sheet, r, 1, format!("=SUM($A$1:A{})", r + 1)))
                .unwrap();
        }
        (wb, sheet)
    });
    measure("2b_formula_chain_recalc_1500", || {
        wb2.apply(set(&s2, 0, 0, "20")).unwrap();
    });

    // 3. VLOOKUP 1,500 x 1,500 exact matches
    let (mut wb3, s3) = {
        let mut wb = Workbook::new();
        let sheet = wb.sheets()[0].id.clone();
        wb.apply(Op::SetCalculationMode {
            mode: usual_core::CalculationMode::Manual,
        })
        .unwrap();
        for r in 0..1_500_u32 {
            wb.apply(set(&sheet, r, 0, format!("KEY-{r:04}"))).unwrap();
            wb.apply(set(&sheet, r, 1, format!("{}", r * 10))).unwrap();
            let target = (r * 73) % 1_500;
            wb.apply(set(&sheet, r, 3, format!("KEY-{target:04}")))
                .unwrap();
            wb.apply(set(
                &sheet,
                r,
                4,
                format!("=VLOOKUP(D{},$A$1:$B$1500,2,FALSE)", r + 1),
            ))
            .unwrap();
        }
        wb.apply(Op::SetCalculationMode {
            mode: usual_core::CalculationMode::Automatic,
        })
        .unwrap();
        (wb, sheet)
    };
    measure("3_vlookup_1500x1500_recalc", || {
        wb3.apply(set(&s3, 0, 1, "9999")).unwrap();
    });

    // 4. SUMIF + COUNTIF (1,000 rows x 1,000 criteria)
    let (mut wb4, s4) = {
        let mut wb = Workbook::new();
        let sheet = wb.sheets()[0].id.clone();
        wb.apply(Op::SetCalculationMode {
            mode: usual_core::CalculationMode::Manual,
        })
        .unwrap();
        for r in 0..1_000_u32 {
            wb.apply(set(&sheet, r, 0, format!("Cat-{}", r % 20)))
                .unwrap();
            wb.apply(set(&sheet, r, 1, format!("{}", r + 1))).unwrap();
            if r < 500 {
                wb.apply(set(
                    &sheet,
                    r,
                    3,
                    format!("=SUMIF($A$1:$A$1000,\"Cat-{}\",$B$1:$B$1000)", r % 20),
                ))
                .unwrap();
                wb.apply(set(
                    &sheet,
                    r,
                    4,
                    format!("=COUNTIF($A$1:$A$1000,\"<>Cat-{}\")", r % 20),
                ))
                .unwrap();
            }
        }
        wb.apply(Op::SetCalculationMode {
            mode: usual_core::CalculationMode::Automatic,
        })
        .unwrap();
        (wb, sheet)
    };
    measure("4_sumif_countif_1000_recalc", || {
        wb4.apply(set(&s4, 0, 1, "500")).unwrap();
    });

    // 5. Workbook::cells() view generation on 2,500 rows (10,000 formatted cells)
    let (wb5, s5) = build_rich_workbook(2_500);
    let views = measure("5_cells_view_10k_formatted", || wb5.cells(&s5).unwrap());
    assert_eq!(views.len(), 10_000);

    // 6. Format regions: 1,000 sequential per-row format writes + 4,000 format lookups
    let (wb6, s6) = measure("6a_format_regions_1000_writes", || {
        let mut wb = Workbook::new();
        let sheet = wb.sheets()[0].id.clone();
        for r in 0..1_000_u32 {
            let bold = r % 2 == 0;
            wb.apply(Op::SetFormat {
                sheet: sheet.clone(),
                range: rect(r, 0, r, 3),
                format: FormatPatch {
                    bold: Change::Set(bold),
                    fill_color: Change::Set(if bold { "#f0f0f0" } else { "#ffffff" }.into()),
                    ..FormatPatch::default()
                },
            })
            .unwrap();
        }
        (wb, sheet)
    });
    let fmt_hits = measure("6b_format_lookups_4000", || {
        let mut hits = 0usize;
        for r in 0..1_000_u32 {
            for c in 0..4_u32 {
                if wb6.format(&s6, r, c).unwrap() != CellFormat::default() {
                    hits += 1;
                }
            }
        }
        hits
    });
    assert_eq!(fmt_hits, 4_000);

    // 7 & 8. File to_json & from_json on 2,500-row rich workbook (10,000 cells + formulas)
    let json = measure("7_file_to_json_10k_cells", || file::to_json(&wb5));
    let reopened = measure("8_file_from_json_10k_cells", || {
        file::from_json(&json).unwrap()
    });
    assert_eq!(reopened.cells(&s5).unwrap().len(), 10_000);

    // 9. Structural insert & delete rows on formula-heavy sheet
    let mut wb9 = wb5.clone();
    measure("9_structural_insert_del_rows", || {
        wb9.apply(Op::InsertRows {
            sheet: s5.clone(),
            at: 1,
            count: 5,
        })
        .unwrap();
        wb9.apply(Op::DeleteRows {
            sheet: s5.clone(),
            start: 1,
            end: 5,
        })
        .unwrap();
    });

    // 10. Sort 2,500 rows
    let mut wb10 = wb5;
    measure("10_sort_2500_rows", || {
        wb10.apply(Op::SortRange {
            sheet: s5.clone(),
            range: rect(0, 0, 2_499, 3),
            keys: vec![usual_core::SortKey {
                column: 1,
                ascending: false,
            }],
            has_header: false,
        })
        .unwrap();
    });
}
