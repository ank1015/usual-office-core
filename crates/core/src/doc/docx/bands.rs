//! Word represents a compound grid replacement with its two grids. Store the ordering
//! of intermediate rows and columns so reopening here keeps independent review decisions.
use crate::{BandRevision, DocCell, DocRow, DocTable, Suggestion};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Serialize, Deserialize)]
struct Step {
    mark: Suggestion,
    description: String,
    widths: Vec<f64>,
    rows: Vec<(String, Vec<String>)>,
}

pub(super) fn encode(bands: &[BandRevision]) -> Option<String> {
    if bands.is_empty() {
        return None;
    }
    let steps: Vec<_> = bands
        .iter()
        .map(|b| Step {
            mark: b.mark.clone(),
            description: b.description.clone(),
            widths: b.before.columns.clone(),
            rows: b
                .before
                .rows
                .iter()
                .map(|r| (r.id.clone(), r.cells.iter().map(|c| c.id.clone()).collect()))
                .collect(),
        })
        .collect();
    serde_json::to_string(&steps).ok()
}

pub(super) fn decode(
    raw: &str,
    original: &DocTable,
    current: &DocTable,
    keys: &HashMap<&str, &str>,
) -> Option<Vec<BandRevision>> {
    let steps: Vec<Step> = serde_json::from_str(raw).ok()?;
    let all_rows = original.rows.iter().chain(&current.rows);
    let rows: HashMap<_, &DocRow> = all_rows.clone().map(|r| (r.id.as_str(), r)).collect();
    let cells: HashMap<_, &DocCell> = all_rows
        .flat_map(|r| &r.cells)
        .map(|c| (c.id.as_str(), c))
        .collect();
    steps
        .into_iter()
        .map(|step| {
            let rows = step
                .rows
                .into_iter()
                .map(|(key, cell_keys)| {
                    let row = *rows.get(keys.get(key.as_str())?)?;
                    let cells = cell_keys
                        .iter()
                        .map(|key| cells.get(keys.get(key.as_str())?).map(|c| (*c).clone()))
                        .collect::<Option<Vec<_>>>()?;
                    Some(DocRow {
                        cells,
                        ..row.clone()
                    })
                })
                .collect::<Option<Vec<_>>>()?;
            let before = DocTable {
                columns: step.widths,
                rows,
                revision: None,
                ..original.clone()
            };
            Some(BandRevision {
                mark: step.mark,
                description: step.description,
                before,
            })
        })
        .collect()
}
