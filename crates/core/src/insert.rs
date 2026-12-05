//! Document operations and derived data for the Insert ribbon.

mod chart;
pub(crate) mod component;
mod drawing;
mod pivot;

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::formula::Place;
use crate::{CellRef, Change, Error, FormatPatch, Op, Range, Value, Workbook};

pub use chart::{
    BoxSummary, ChartBin, ChartLine, ChartOptions, ChartPreset, HierarchyNode, InsertChartData,
    ParetoPoint, WaterfallPoint, insert_chart_catalog,
};
pub use component::{
    Component, ComponentFallback, ComponentImage, ComponentPlacement, MAX_COMPONENT_HTML_BYTES,
    MAX_COMPONENT_LIBS, MAX_COMPONENT_TITLE_LEN,
};
pub use drawing::{
    Drawing, DrawingContent, DrawingPlacement, DrawingStyle, ImageFormat, ShapePreset,
    shape_catalog,
};
pub(crate) use drawing::{base64, shift_anchor};
pub use pivot::{
    PivotAggregate, PivotData, PivotFilter, PivotMeasure, PivotRowItem, PivotShowAs, PivotSort,
    PivotSource, PivotTable, PivotTopBy, PivotValueCondition, PivotValueFilter, Slicer,
};
pub(crate) use pivot::{field_map, reindex};

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct InsertObjects {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) drawings: Vec<Drawing>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) pivots: Vec<PivotTable>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) slicers: Vec<Slicer>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) components: Vec<Component>,
}

impl InsertObjects {
    pub(crate) fn is_empty(&self) -> bool {
        self.drawings.is_empty()
            && self.pivots.is_empty()
            && self.slicers.is_empty()
            && self.components.is_empty()
    }

    /// Whether they hold what only version 13 of the file writes.
    pub(crate) fn is_v13(&self) -> bool {
        self.drawings.iter().any(Drawing::is_v13)
            || self.pivots.iter().any(PivotTable::is_v13)
            || self.slicers.iter().any(|slicer| slicer.table.is_some())
    }

    /// Whether they hold what only version 15 of the file writes.
    pub(crate) fn is_v15(&self) -> bool {
        !self.components.is_empty()
    }

    /// Whether they hold what only version 16 of the file writes.
    pub(crate) fn is_v16(&self) -> bool {
        self.pivots.iter().any(PivotTable::is_v16)
    }
}

const MAX_CELLS: usize = 100_000;

fn checked_cells(ranges: &[Range]) -> Result<BTreeSet<CellRef>, Error> {
    let mut cells = BTreeSet::new();
    let too_many = || Error::Bounds("one checkbox operation can affect up to 100,000 cells");
    for &range in ranges {
        range.check()?;
        if u64::from(range.end_row - range.start_row + 1)
            * u64::from(range.end_col - range.start_col + 1)
            > MAX_CELLS as u64
        {
            return Err(too_many());
        }
        for row in range.start_row..=range.end_row {
            for col in range.start_col..=range.end_col {
                cells.insert(CellRef { row, col });
                if cells.len() > MAX_CELLS {
                    return Err(too_many());
                }
            }
        }
    }
    Ok(cells)
}

impl Workbook {
    pub(crate) fn apply_insert(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::SetCheckboxes {
                sheet,
                ranges,
                enabled,
            } => self.set_checkboxes(&sheet, &ranges, enabled),
            Op::ToggleCheckboxes { sheet, ranges } => self.toggle_checkboxes(&sheet, &ranges),
            Op::SetDrawing { sheet, drawing } => self.set_drawing(&sheet, drawing),
            Op::RemoveDrawing { sheet, id } => self.remove_drawing(&sheet, &id),
            Op::MoveDrawing {
                sheet,
                id,
                placement,
            } => self.move_drawing(&sheet, &id, placement),
            Op::ReorderDrawing { sheet, id, to } => self.reorder_drawing(&sheet, &id, to),
            Op::SetPivotTable { sheet, pivot } => self.set_pivot(&sheet, pivot),
            Op::RemovePivotTable { sheet, id } => self.remove_pivot(&sheet, &id),
            Op::SetSlicer { sheet, slicer } => self.set_slicer(&sheet, slicer),
            Op::RemoveSlicer { sheet, id } => self.remove_slicer(&sheet, &id),
            Op::SetComponent { sheet, component } => self.set_component(&sheet, component),
            Op::MoveComponent {
                sheet,
                id,
                placement,
            } => self.move_component(&sheet, &id, placement),
            Op::SetComponentFallback {
                sheet,
                id,
                fallback,
            } => self.set_component_fallback(&sheet, &id, fallback),
            Op::RemoveComponent { sheet, id } => self.remove_component(&sheet, &id),
            op => self.apply_page_layout(op),
        }
    }

    fn set_checkboxes(&mut self, id: &str, ranges: &[Range], enabled: bool) -> Result<(), Error> {
        let index = self.sheet_index(id)?;
        let cells = checked_cells(ranges)?;
        let data = &self.sheets[index];
        // An empty cell becomes FALSE; one inside a merge but not its first is left out, as
        // Excel puts a merge's checkbox in its first cell.
        let empty: Vec<CellRef> = if enabled {
            cells
                .into_iter()
                .filter(|at| {
                    !data.cells.contains_key(at)
                        && self
                            .formulas
                            .spilled(Place {
                                sheet: index,
                                at: *at,
                            })
                            .is_none()
                        && !data
                            .merges
                            .iter()
                            .any(|m| m.has(*at) && (at.row, at.col) != (m.start_row, m.start_col))
                })
                .collect()
        } else {
            Vec::new()
        };
        let patch = FormatPatch {
            checkbox: if enabled {
                Change::Set(true)
            } else {
                Change::Clear
            },
            ..FormatPatch::default()
        };
        let data = &mut self.sheets[index];
        for &range in ranges {
            data.set_format(range, patch.clone())?;
        }
        for at in empty {
            data.set_cell(at, "FALSE".into())?;
        }
        self.formulas.values_set(&self.sheets, index, ranges);
        Ok(())
    }

    fn toggle_checkboxes(&mut self, id: &str, ranges: &[Range]) -> Result<(), Error> {
        let sheet = self.sheet_index(id)?;
        let checked = checked_cells(ranges)?;
        let data = &self.sheets[sheet];
        let mut cells = Vec::new();
        for at in checked {
            if data
                .formats
                .get(at)
                .is_none_or(|format| format.checkbox != Some(true))
            {
                continue;
            }
            let is_checked = match data.cells.get(&at).map(String::as_str) {
                Some(input) if !input.starts_with('=') => match self.value_at(sheet, at) {
                    Value::Bool(checked) => checked,
                    _ => {
                        return Err(Error::InvalidFormat(
                            "a checkbox must have an explicit boolean to toggle it",
                        ));
                    }
                },
                _ => {
                    return Err(Error::InvalidFormat(
                        "a checkbox must have an explicit boolean to toggle it",
                    ));
                }
            };
            cells.push((at, is_checked));
        }
        let input = if cells.iter().all(|(_, checked)| *checked) {
            "FALSE"
        } else {
            "TRUE"
        };
        // Every cell is an explicit boolean on the sheet, so writing cannot be refused.
        let data = &mut self.sheets[sheet];
        for (at, _) in cells {
            data.set_cell(at, input.into())?;
        }
        self.formulas.values_set(&self.sheets, sheet, ranges);
        Ok(())
    }
}

fn unknown(kind: &'static str, id: &str) -> Error {
    Error::UnknownObject {
        kind,
        id: id.to_owned(),
    }
}

fn arm_id(id: &str, kind: &'static str, taken: bool) -> Result<(), Error> {
    crate::objects::check_id(id)?;
    if taken {
        return Err(Error::DuplicateId {
            kind,
            id: id.to_owned(),
        });
    }
    Ok(())
}

fn sized(width: u32, height: u32) -> bool {
    (1..=10_000).contains(&width) && (1..=10_000).contains(&height)
}

impl InsertObjects {
    pub(crate) fn moved(&self, change: crate::structure::Move) -> Self {
        let mut next = self.clone();
        next.drawings = next
            .drawings
            .into_iter()
            .filter_map(|drawing| drawing.moved(change))
            .collect();
        for pivot in &mut next.pivots {
            let mut anchor = crate::ChartAnchor {
                row: pivot.anchor.row,
                col: pivot.anchor.col,
                dx: 0,
                dy: 0,
            };
            drawing::shift_anchor(&mut anchor, change);
            pivot.anchor = CellRef {
                row: anchor.row,
                col: anchor.col,
            };
        }
        for slicer in &mut next.slicers {
            drawing::shift_anchor(&mut slicer.anchor, change);
        }
        next.components = next
            .components
            .into_iter()
            .filter_map(|component| component.moved(change))
            .collect();
        next
    }

    pub(crate) fn clip(&mut self, bounds: Range) {
        self.drawings.retain_mut(|drawing| drawing.clip(bounds));
        for pivot in &mut self.pivots {
            pivot.anchor.row = pivot.anchor.row.min(bounds.end_row);
            pivot.anchor.col = pivot.anchor.col.min(bounds.end_col);
        }
        for slicer in &mut self.slicers {
            drawing::clamp_anchor(&mut slicer.anchor, bounds);
        }
        self.components
            .retain_mut(|component| component.clip(bounds));
    }

    pub(crate) fn relocate_pictures(&mut self, moved: impl Fn(CellRef) -> Option<CellRef>) {
        self.drawings.retain_mut(|drawing| {
            if let DrawingPlacement::InCell { cell } = &mut drawing.placement {
                let Some(destination) = moved(*cell) else {
                    return false;
                };
                *cell = destination;
            }
            true
        });
    }

    pub(crate) fn clear_pictures(&mut self, ranges: &[Range]) {
        self.drawings.retain(|drawing| {
            drawing::drawn_cell(drawing)
                .is_none_or(|cell| !ranges.iter().any(|range| range.has(cell)))
        });
    }
}

impl Workbook {
    pub(crate) fn duplicate_insert_objects(
        &self,
        source: &crate::sheet::Sheet,
        copy: &str,
        objects: &mut crate::objects::Objects,
    ) -> Result<(), Error> {
        let mut ids = BTreeSet::new();
        let mut claim = |kind, original: &str, taken: &dyn Fn(&InsertObjects, &str) -> bool| {
            let id = crate::objects::derive_id(&source.id, copy, original);
            let already = self.sheets.iter().any(|s| taken(&s.objects.insert, &id))
                || !ids.insert((kind, id.clone()));
            arm_id(&id, kind, already)?;
            Ok::<_, Error>(id)
        };
        for drawing in &mut objects.insert.drawings {
            drawing.id = claim("drawing", &drawing.id, &|insert, id| {
                insert.drawings.iter().any(|d| d.id == id)
            })?;
        }
        for pivot in &mut objects.insert.pivots {
            pivot.id = claim("pivot table", &pivot.id, &|insert, id| {
                insert.pivots.iter().any(|p| p.id == id)
            })?;
            match &mut pivot.source {
                PivotSource::Range { sheet, .. } if *sheet == source.id => copy.clone_into(sheet),
                PivotSource::Table { table }
                    if source.objects.tables.iter().any(|t| t.id == *table) =>
                {
                    *table = crate::objects::derive_id(&source.id, copy, table);
                }
                _ => {}
            }
        }
        let mut slicers = Vec::new();
        for mut slicer in std::mem::take(&mut objects.insert.slicers) {
            slicer.pivots = slicer
                .pivots
                .into_iter()
                .filter_map(|id| {
                    source
                        .objects
                        .insert
                        .pivots
                        .iter()
                        .any(|p| p.id == id)
                        .then(|| crate::objects::derive_id(&source.id, copy, &id))
                })
                .collect();
            // A table's slicer is copied when its table is: it then filters the copy.
            slicer.table = slicer.table.and_then(|table| {
                source
                    .objects
                    .tables
                    .iter()
                    .any(|t| t.id == table)
                    .then(|| crate::objects::derive_id(&source.id, copy, &table))
            });
            if slicer.table.is_some() || !slicer.pivots.is_empty() {
                slicer.id = claim("slicer", &slicer.id, &|insert, id| {
                    insert.slicers.iter().any(|c| c.id == id)
                })?;
                slicers.push(slicer);
            }
        }
        objects.insert.slicers = slicers;
        for component in &mut objects.insert.components {
            component.id = claim("component", &component.id, &|insert, id| {
                insert.components.iter().any(|c| c.id == id)
            })?;
        }
        Ok(())
    }
}
