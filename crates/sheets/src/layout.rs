//! Sheet size, dimension overrides, and frozen panes.

use std::borrow::Cow;

use serde::{Deserialize, Serialize};

use crate::Error;

pub(crate) const MAX_FROZEN: u32 = 100;

const DEFAULT_COLUMN_WIDTH: u32 = 64;

/// View saved with a worksheet by Excel.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorksheetView {
    pub gridlines: bool,
    pub zoom: u16,
}
impl Default for WorksheetView {
    fn default() -> Self {
        Self {
            gridlines: true,
            zoom: 100,
        }
    }
}
impl WorksheetView {
    pub(crate) fn check(self) -> Result<(), Error> {
        if (10..=400).contains(&self.zoom) {
            Ok(())
        } else {
            Err(Error::Bounds(
                "worksheet zoom must be from 10 to 400 percent",
            ))
        }
    }
}

/// Size and dimension overrides for one sheet. Every sheet has Excel's 1,048,576 rows and 16,384
/// columns. Unlisted rows are 20 pixels high and unlisted columns are 64 pixels wide. Hidden
/// entries do not change those defaults.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetLayout {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub view: Option<WorksheetView>,
    pub row_count: u32,
    pub column_count: u32,
    pub columns: Vec<ColumnLayout>,
    pub rows: Vec<RowLayout>,
    pub frozen_rows: u32,
    pub frozen_columns: u32,
}

/// Overrides for one column, or for each of a run of them, from `col` to `end`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ColumnLayout {
    pub col: u32,
    /// The run's last column, when it has more than one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    /// The width was grown on entry, so a later entry may grow it further.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub automatic: Option<bool>,
}

/// Overrides for one row, or for each of a run of them, from `row` to `end`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct RowLayout {
    pub row: u32,
    /// The run's last row, when it has more than one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// Height measured or stored by the producer while automatic sizing was on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub automatic: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
}

/// A sheet's rows (or columns) as it keeps them, exactly: what undo puts back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AxisState {
    pub frozen: u32,
    /// The runs of lines with overrides, in order and apart.
    pub runs: Vec<AxisRun>,
    /// The lines collapsed outline groups hide, as spans in order and apart.
    pub outline_hidden: Vec<AxisSpan>,
}

/// Lines `start` to `end` with the same overrides.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AxisRun {
    pub start: u32,
    pub end: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub pixels: Option<u32>,
    pub hidden: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub automatic: Option<bool>,
}

/// Lines `start` to `end`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AxisSpan {
    pub start: u32,
    pub end: u32,
}

/// A run of rows (or columns), `start` to `end`, all with the same overrides.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Run {
    start: u32,
    end: u32,
    dim: Dimension,
}

/// The rows (or the columns) of a sheet. There are always as many as Excel has: `count` is
/// that limit. The overrides are kept as runs, so that every row's height set at once is one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Axis {
    pub(crate) count: u32,
    pub(crate) frozen: u32,
    runs: Vec<Run>,
    outline_hidden: Vec<(u32, u32)>,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
struct Dimension {
    pixels: Option<u32>,
    automatic: bool,
    hidden: bool,
}

impl Dimension {
    fn is_default(self) -> bool {
        self.pixels.is_none() && !self.hidden
    }
}

#[derive(Clone, Copy)]
pub(crate) enum AxisEdit {
    Resize(u32),
    Grow(u32),
    ImportedSize(u32),
    Hide,
    Show,
}

impl Axis {
    /// What it keeps, exactly.
    pub(crate) fn state(&self) -> AxisState {
        AxisState {
            frozen: self.frozen,
            runs: self
                .runs
                .iter()
                .map(|run| AxisRun {
                    start: run.start,
                    end: run.end,
                    pixels: run.dim.pixels,
                    hidden: run.dim.hidden,
                    automatic: run.dim.automatic.then_some(true),
                })
                .collect(),
            outline_hidden: self
                .outline_hidden
                .iter()
                .map(|&(start, end)| AxisSpan { start, end })
                .collect(),
        }
    }

    /// Checks that a state could be this axis's: runs and spans in order, apart and on it.
    pub(crate) fn check_state(&self, state: &AxisState) -> Result<(), Error> {
        let spans = state
            .runs
            .iter()
            .map(|run| (run.start, run.end))
            .chain(std::iter::once((u32::MAX, u32::MAX)))
            .collect::<Vec<_>>();
        let hidden = state
            .outline_hidden
            .iter()
            .map(|span| (span.start, span.end))
            .collect::<Vec<_>>();
        let ordered = |spans: &[(u32, u32)]| {
            spans.windows(2).all(|w| w[0].1 < w[1].0)
                && spans.iter().all(|&(start, end)| start <= end)
        };
        let last = spans.len() - 1;
        if state.frozen > MAX_FROZEN
            || state
                .runs
                .iter()
                .any(|run| run.automatic == Some(true) && run.pixels.is_none())
            || !ordered(&spans)
            || spans[..last].iter().any(|&(_, end)| end >= self.count)
            || !ordered(&hidden)
            || hidden.iter().any(|&(_, end)| end >= self.count)
        {
            return Err(Error::InvalidRestore(
                "rows or columns to put back must be on the sheet, in order and apart",
            ));
        }
        Ok(())
    }

    /// Puts back a state given by [`Axis::state`], checked by [`Axis::check_state`].
    pub(crate) fn restore(&mut self, state: AxisState) {
        self.frozen = state.frozen;
        self.runs = state
            .runs
            .into_iter()
            .map(|run| Run {
                start: run.start,
                end: run.end,
                dim: Dimension {
                    pixels: run.pixels,
                    hidden: run.hidden,
                    automatic: run.pixels.is_some() && run.automatic == Some(true),
                },
            })
            .collect();
        self.outline_hidden = state
            .outline_hidden
            .into_iter()
            .map(|span| (span.start, span.end))
            .collect();
    }

    pub(crate) fn new(count: u32) -> Self {
        Self {
            count,
            frozen: 0,
            runs: Vec::new(),
            outline_hidden: Vec::new(),
        }
    }

    /// `count` new rows (or columns) before `at`, of the default size and shown; those pushed
    /// past the end go. Inserted among the frozen ones, they are frozen too.
    pub(crate) fn insert(&mut self, at: u32, count: u32) {
        let limit = self.count;
        let mut runs = Vec::with_capacity(self.runs.len() + 1);
        for run in std::mem::take(&mut self.runs) {
            if run.end < at {
                runs.push(run);
                continue;
            }
            if run.start < at {
                runs.push(Run {
                    end: at - 1,
                    ..run.clone()
                });
            }
            let start = run.start.max(at).saturating_add(count);
            if start < limit {
                runs.push(Run {
                    start,
                    end: run.end.saturating_add(count).min(limit - 1),
                    dim: run.dim,
                });
            }
        }
        self.runs = runs;
        if at < self.frozen {
            self.frozen = (self.frozen + count).min(MAX_FROZEN);
        }
    }

    /// Takes out the rows (or columns) from `start` to `end`: as many new ones, of the default
    /// size, come in at the end.
    pub(crate) fn delete(&mut self, start: u32, end: u32) {
        let n = end - start + 1;
        let mut runs = Vec::with_capacity(self.runs.len());
        for run in std::mem::take(&mut self.runs) {
            if run.end < start {
                runs.push(run);
            } else if run.start > end {
                runs.push(Run {
                    start: run.start - n,
                    end: run.end - n,
                    dim: run.dim,
                });
            } else {
                // What is left of it, before and after the deleted ones, is now one run.
                let before = start.saturating_sub(run.start);
                let after = run.end.saturating_sub(end);
                if before + after > 0 {
                    let first = run.start.min(start);
                    runs.push(Run {
                        start: first,
                        end: first + before + after - 1,
                        dim: run.dim,
                    });
                }
            }
        }
        self.runs = runs;
        normalize(&mut self.runs);
        let frozen_deleted = self.frozen.min(end + 1).saturating_sub(start);
        self.frozen -= frozen_deleted;
    }

    pub(crate) fn edit(
        &mut self,
        start: u32,
        end: u32,
        limit: u32,
        edit: AxisEdit,
    ) -> Result<(), Error> {
        if start > end || end >= limit {
            return Err(Error::Bounds(
                "the row or column range is outside the engine limits or reversed",
            ));
        }
        match edit {
            AxisEdit::Resize(pixels) | AxisEdit::Grow(pixels) | AxisEdit::ImportedSize(pixels) => {
                if !(2..=2000).contains(&pixels) {
                    return Err(Error::Bounds(
                        "a row height or column width must be from 2 to 2000 pixels",
                    ));
                }
                let grow = matches!(edit, AxisEdit::Grow(_));
                let automatic = grow || matches!(edit, AxisEdit::ImportedSize(_));
                if grow && pixels <= DEFAULT_COLUMN_WIDTH {
                    return Ok(());
                }
                update(&mut self.runs, start, end, |dim| {
                    if grow
                        && (dim.hidden
                            || dim
                                .pixels
                                .is_some_and(|size| !dim.automatic || size >= pixels))
                    {
                        return dim;
                    }
                    Dimension {
                        pixels: Some(pixels),
                        automatic,
                        ..dim
                    }
                });
            }
            AxisEdit::Hide => update(&mut self.runs, start, end, |dim| Dimension {
                hidden: true,
                ..dim
            }),
            AxisEdit::Show => update(&mut self.runs, start, end, |dim| Dimension {
                hidden: false,
                ..dim
            }),
        }
        Ok(())
    }

    fn get(&self, index: u32) -> Dimension {
        let at = self.runs.partition_point(|run| run.end < index);
        self.runs
            .get(at)
            .filter(|run| run.start <= index)
            .map_or_else(Dimension::default, |run| run.dim)
    }

    pub(crate) fn is_hidden(&self, index: u32) -> bool {
        self.is_outline_hidden(index) || self.get(index).hidden
    }

    pub(crate) fn set_outline_hidden(&mut self, mut spans: Vec<(u32, u32)>) {
        usual_ooxml::sort::sort(&mut spans);
        self.outline_hidden.clear();
        for (start, end) in spans {
            if let Some(last) = self.outline_hidden.last_mut()
                && start <= last.1 + 1
            {
                last.1 = last.1.max(end);
            } else {
                self.outline_hidden.push((start, end));
            }
        }
    }

    fn is_outline_hidden(&self, index: u32) -> bool {
        let span = self.outline_hidden.partition_point(|&(_, end)| end < index);
        self.outline_hidden
            .get(span)
            .is_some_and(|&(start, _)| start <= index)
    }

    fn described(&self, outline: bool) -> Cow<'_, [Run]> {
        if !outline || self.outline_hidden.is_empty() {
            return Cow::Borrowed(&self.runs);
        }
        let mut runs = self.runs.clone();
        for &(start, end) in &self.outline_hidden {
            update(&mut runs, start, end, |dim| Dimension {
                hidden: true,
                ..dim
            });
        }
        Cow::Owned(runs)
    }

    pub(crate) fn visible_pixels(&self, index: u32, default: u32) -> Option<f64> {
        if self.is_hidden(index) {
            return None;
        }
        Some(f64::from(self.get(index).pixels.unwrap_or(default)))
    }

    /// Visible distance between the leading edges of two grid lines.
    #[cfg(feature = "files")]
    pub(crate) fn visible_span(&self, start: u32, end: u32, default: u32) -> u32 {
        let end = end.min(self.count);
        let start = start.min(end);
        let runs = self.described(true);
        let first = runs.partition_point(|r| r.end < start);
        let mut pixels = (end - start) * default;
        for r in runs[first..].iter().take_while(|r| r.start < end) {
            let lines = (r.end + 1).min(end) - r.start.max(start);
            pixels -= lines * default;
            if !r.dim.hidden {
                pixels += lines * r.dim.pixels.unwrap_or(default);
            }
        }
        pixels
    }

    pub(crate) fn rows(&self, outline: bool) -> Vec<RowLayout> {
        self.described(outline)
            .iter()
            .map(|run| RowLayout {
                row: run.start,
                end: (run.end > run.start).then_some(run.end),
                height: run.dim.pixels,
                automatic: run.dim.automatic.then_some(true),
                hidden: run.dim.hidden.then_some(true),
            })
            .collect()
    }

    pub(crate) fn columns(&self, outline: bool) -> Vec<ColumnLayout> {
        self.described(outline)
            .iter()
            .map(|run| ColumnLayout {
                col: run.start,
                end: (run.end > run.start).then_some(run.end),
                width: run.dim.pixels,
                automatic: run.dim.automatic.then_some(true),
                hidden: run.dim.hidden.then_some(true),
            })
            .collect()
    }
}

/// Changes the overrides of each row (or column) from `start` to `end`; one without any has
/// the default ones.
fn update(runs: &mut Vec<Run>, start: u32, end: u32, change: impl Fn(Dimension) -> Dimension) {
    let mut out = Vec::with_capacity(runs.len() + 2);
    // The first index from `start` on not yet changed; `None` once all are.
    let mut next = Some(start);
    let gap = |out: &mut Vec<Run>, next: Option<u32>, until: u32| {
        if let Some(from) = next
            && from <= until
        {
            out.push(Run {
                start: from,
                end: until,
                dim: change(Dimension::default()),
            });
        }
    };
    for run in std::mem::take(runs) {
        if run.end < start {
            out.push(run);
            continue;
        }
        if run.start > end {
            gap(&mut out, next, end);
            next = None;
            out.push(run);
            continue;
        }
        if run.start < start {
            out.push(Run {
                end: start - 1,
                ..run.clone()
            });
        }
        let lo = run.start.max(start);
        let hi = run.end.min(end);
        if lo > start {
            gap(&mut out, next, lo - 1);
        }
        out.push(Run {
            start: lo,
            end: hi,
            dim: change(run.dim),
        });
        next = hi.checked_add(1).filter(|&n| n <= end);
        if run.end > end {
            out.push(Run {
                start: end + 1,
                ..run
            });
        }
    }
    gap(&mut out, next, end);
    *runs = out;
    normalize(runs);
}

/// Drops the runs with no overrides and joins neighbours that have the same.
fn normalize(runs: &mut Vec<Run>) {
    let mut out: Vec<Run> = Vec::with_capacity(runs.len());
    for run in runs.drain(..) {
        if run.dim.is_default() {
            continue;
        }
        if let Some(last) = out.last_mut()
            && last.end + 1 == run.start
            && last.dim == run.dim
        {
            last.end = run.end;
        } else {
            out.push(run);
        }
    }
    *runs = out;
}
