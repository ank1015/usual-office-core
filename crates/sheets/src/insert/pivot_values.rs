// Show Values As calculations that need the order and labels of the report's peers.
use std::collections::BTreeMap;

use crate::{PivotData, PivotShowAs as Mode, PivotTable, Value};

use super::pivot::{Key, key, ratio};

fn series(
    mode: Mode,
    base: Option<&str>,
    field: usize,
    paths: &[Vec<Key>],
    values: &[Option<f64>],
) -> Vec<Option<f64>> {
    let lookup = base
        .and_then(|item| serde_json::from_str::<Value>(item).ok())
        .as_ref()
        .map(key);
    let mut peers = BTreeMap::<Vec<Key>, Vec<usize>>::new();
    let mut result = vec![None; values.len()];
    for (i, path) in paths.iter().enumerate() {
        if field < path.len() {
            let mut rest = path.clone();
            rest.remove(field);
            peers.entry(rest).or_default().push(i);
        }
    }
    for indexes in peers.values() {
        let value = |i| values.get(i).copied().flatten();
        if matches!(
            mode,
            Mode::RankSmallestToLargest | Mode::RankLargestToSmallest
        ) {
            let mut sorted: Vec<_> = indexes
                .iter()
                .filter_map(|&i| value(i).map(|n| (i, n)))
                .collect();
            usual_ooxml::sort::sort_by(&mut sorted, |a, b| {
                if mode == Mode::RankSmallestToLargest {
                    a.1.total_cmp(&b.1)
                } else {
                    b.1.total_cmp(&a.1)
                }
            });
            let mut rank = 1;
            for (step, &(i, n)) in sorted.iter().enumerate() {
                if step > 0 && n.total_cmp(&sorted[step - 1].1).is_ne() {
                    rank = step + 1;
                }
                result[i] = u32::try_from(rank).ok().map(f64::from);
            }
            continue;
        }
        let total = indexes.iter().filter_map(|&i| value(i)).sum();
        let matching = lookup.as_ref().and_then(|base| {
            indexes
                .iter()
                .find(|&&i| paths[i][field] == *base)
                .and_then(|&i| value(i))
        });
        let mut running = 0.0;
        for (step, &i) in indexes.iter().enumerate() {
            let Some(n) = value(i) else {
                continue;
            };
            running += n;
            let reference = match base {
                Some("previous") => step.checked_sub(1).and_then(|j| value(indexes[j])),
                Some("next") => indexes.get(step + 1).copied().and_then(value),
                _ => matching,
            };
            result[i] = match mode {
                Mode::PercentOf => ratio(Some(n), reference),
                Mode::DifferenceFrom => reference.map(|b| n - b),
                Mode::PercentDifferenceFrom => ratio(reference.map(|b| n - b), reference),
                Mode::RunningTotalIn => Some(running),
                Mode::PercentRunningTotalIn => ratio(Some(running), Some(total)),
                _ => None,
            }
            .filter(|n| n.is_finite());
        }
    }
    result
}

#[derive(Clone, Copy)]
struct RowsAndColumns<'a> {
    rows: &'a [Vec<Key>],
    columns: &'a [Vec<Key>],
    row_base: Option<usize>,
    col_base: Option<usize>,
}

fn apply_ratios(
    mode: Mode,
    measure_index: usize,
    data: &mut PivotData,
    axes: RowsAndColumns<'_>,
    lines: &mut [Vec<Option<f64>>],
    column_parent_total: &impl Fn(usize, &[Key], &[Key]) -> Option<f64>,
) {
    let RowsAndColumns {
        rows,
        columns,
        row_base,
        col_base,
    } = axes;
    let measure_count = data.grand_totals.len();
    let grand = data.grand_totals[measure_index];
    let col_totals: Vec<_> = data
        .column_totals
        .iter()
        .map(|numbers| numbers[measure_index])
        .collect();
    let row_index: BTreeMap<_, _> = rows
        .iter()
        .enumerate()
        .map(|(i, key)| (key.as_slice(), i))
        .collect();
    let by_column = mode == Mode::PercentOfParentColumnTotal
        || (mode == Mode::PercentOfParentTotal && col_base.is_some());
    let depth = |path: &[Key], base: Option<usize>| {
        if mode == Mode::PercentOfParentTotal
            && let Some(base) = base
        {
            return base.min(path.len());
        }
        path.len().saturating_sub(1)
    };
    let raw = lines.to_vec();
    for (r, values) in lines.iter_mut().enumerate() {
        let parent = row_index
            .get(&rows[r][..depth(&rows[r], row_base)])
            .copied();
        let row_total = raw[r][columns.len()];
        let parent_total = parent.map_or(grand, |i| raw[i][columns.len()]);
        for c in 0..columns.len() {
            let value = raw[r][c];
            values[c] = if mode == Mode::Index {
                ratio(
                    value.zip(grand).map(|(v, g)| v * g),
                    row_total.zip(col_totals[c]).map(|(r, c)| r * c),
                )
            } else if by_column {
                let prefix = &columns[c][..depth(&columns[c], col_base)];
                let denominator = if prefix.is_empty() {
                    row_total
                } else {
                    column_parent_total(measure_index, &rows[r], prefix)
                };
                ratio(value, denominator)
            } else {
                ratio(value, parent.map_or(col_totals[c], |i| raw[i][c]))
            };
        }
        values[columns.len()] = ratio(
            row_total,
            if by_column || mode == Mode::Index {
                row_total
            } else {
                parent_total
            },
        );
    }
    for (column, &total) in col_totals.iter().enumerate() {
        let denominator = if by_column {
            let prefix = &columns[column][..depth(&columns[column], col_base)];
            if prefix.is_empty() {
                grand
            } else {
                column_parent_total(measure_index, &[], prefix)
            }
        } else {
            total
        };
        let value = ratio(total, denominator);
        data.column_totals[column][measure_index] = value;
        if lines.is_empty()
            && let Some(first) = data.values.first_mut()
        {
            first[column * measure_count + measure_index] = value;
        }
    }
    let value = ratio(grand, grand);
    data.grand_totals[measure_index] = value;
    if lines.is_empty()
        && let Some(first) = data.row_totals.first_mut()
    {
        first[measure_index] = value;
    }
}

fn is_contextual(mode: Mode) -> bool {
    !matches!(
        mode,
        Mode::Normal
            | Mode::PercentOfGrandTotal
            | Mode::PercentOfRowTotal
            | Mode::PercentOfColumnTotal
    )
}

fn report_paths(data: &PivotData) -> (Vec<Vec<Key>>, Vec<Vec<Key>>) {
    let mut path = Vec::new();
    let rows: Vec<_> = data
        .row_items
        .iter()
        .map(|item| {
            path.truncate(item.depth as usize);
            path.push(key(&item.label));
            path.clone()
        })
        .collect();
    let columns: Vec<Vec<Key>> = data
        .column_labels
        .iter()
        .map(|path| path.iter().map(key).collect())
        .collect();
    (rows, columns)
}

fn write_measure(
    data: &mut PivotData,
    lines: Vec<Vec<Option<f64>>>,
    columns: usize,
    measure_index: usize,
) {
    let measure_count = data.grand_totals.len();
    let slot = |column: usize| column * measure_count + measure_index;
    let mut leaf = 0;
    for (item, line) in data.row_items.iter_mut().zip(lines) {
        for (c, &value) in line[..columns].iter().enumerate() {
            item.values[slot(c)] = value;
        }
        item.totals[measure_index] = line[columns];
        if item.leaf {
            for (c, &value) in line[..columns].iter().enumerate() {
                data.values[leaf][slot(c)] = value;
            }
            data.row_totals[leaf][measure_index] = line[columns];
            leaf += 1;
        }
    }
}

pub(super) fn contextual_values(
    pivot: &PivotTable,
    data: &mut PivotData,
    column_parent_total: impl Fn(usize, &[Key], &[Key]) -> Option<f64>,
) {
    if !pivot
        .measures
        .iter()
        .any(|measure| is_contextual(measure.show_as))
    {
        return;
    }
    let (rows, columns) = report_paths(data);
    for (measure_index, measure) in pivot.measures.iter().enumerate() {
        let mode = measure.show_as;
        if !is_contextual(mode) {
            continue;
        }
        let slot = |column: usize| column * pivot.measures.len() + measure_index;
        let row_base = pivot
            .rows
            .iter()
            .position(|f| Some(*f) == measure.base_field);
        let col_base = pivot
            .columns
            .iter()
            .position(|f| Some(*f) == measure.base_field);
        let col_totals: Vec<_> = data
            .column_totals
            .iter()
            .map(|numbers| numbers[measure_index])
            .collect();
        let mut lines: Vec<_> = data
            .row_items
            .iter()
            .map(|item| {
                (0..columns.len())
                    .map(|c| item.values[slot(c)])
                    .chain([item.totals[measure_index]])
                    .collect::<Vec<_>>()
            })
            .collect();
        match mode {
            Mode::Index
            | Mode::PercentOfParentRowTotal
            | Mode::PercentOfParentColumnTotal
            | Mode::PercentOfParentTotal => apply_ratios(
                mode,
                measure_index,
                data,
                RowsAndColumns {
                    rows: &rows,
                    columns: &columns,
                    row_base,
                    col_base,
                },
                &mut lines,
                &column_parent_total,
            ),
            _ if row_base.is_some() => {
                for c in 0..=columns.len() {
                    let values: Vec<_> = lines.iter().map(|line| line[c]).collect();
                    let computed = series(
                        mode,
                        measure.base_item.as_deref(),
                        row_base.unwrap_or_default(),
                        &rows,
                        &values,
                    );
                    for (line, value) in lines.iter_mut().zip(computed) {
                        line[c] = value;
                    }
                }
                data.grand_totals[measure_index] = None;
            }
            _ if col_base.is_some() => {
                let compute = |input: &[Option<f64>]| {
                    series(
                        mode,
                        measure.base_item.as_deref(),
                        col_base.unwrap_or_default(),
                        &columns,
                        input,
                    )
                };
                for line in &mut lines {
                    let mut calculated = compute(&line[..columns.len()]);
                    calculated.push(None);
                    *line = calculated;
                }
                for (c, value) in compute(&col_totals).into_iter().enumerate() {
                    data.column_totals[c][measure_index] = value;
                    if lines.is_empty()
                        && let Some(first) = data.values.first_mut()
                    {
                        first[slot(c)] = value;
                    }
                }
                data.grand_totals[measure_index] = None;
            }
            _ => {}
        }
        write_measure(data, lines, columns.len(), measure_index);
    }
}
