//! What a change did, as a file's history (Review → Show Changes) lists it: in words, as Excel
//! says them ("Merged Sheet1 B2:K10", "Inserted 3 rows at row 5"), and, for cells whose inputs
//! changed, from what to what. Worked out from the workbook before the change, its operations,
//! and what applying them reversed, so that every copy that applies a change says the same of
//! it (the server's room keeps it; the app could too).
//!
//! It is bounded, whatever the change: each item lists at most [`MAX_CELLS`] cells and counts the
//! rest; what the cells showed before is read, before the change, from at most [`KEPT_CELLS`] of
//! each sheet's cells it may change (in reading order, so the first ones listed are among them);
//! a change says at most [`MAX_ITEMS`] things; and text is cut at [`MAX_TEXT`] characters.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::formula::Place;
use crate::insert::DrawingContent;
use crate::read::range_a1;
use crate::restore::{RegionsRestore, Restore, SheetParts};
use crate::reverse::{joined, opposite};
use crate::{
    Applied, CalculationMode, CellRef, ClearMode, DataAxis, DeleteShift, DrawingPlacement,
    Envelope, Error, InsertShift, MAX_COLS, MAX_ROWS, Op, Range, Workbook, cell::column_name,
};

/// The most cells an item lists; the others are counted.
pub const MAX_CELLS: usize = 20;
/// The most cells of a sheet whose value is kept before a change, to say what they showed.
const KEPT_CELLS: usize = 1000;
/// The most things a change says; past them, how many more there were.
const MAX_ITEMS: usize = 50;
/// The longest text kept of an input, a value shown, or a name in words.
pub const MAX_TEXT: usize = 255;

/// What a cell held (a formula as written) and what it showed; empty for an empty cell.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CellShown {
    pub input: String,
    pub display: String,
}

/// One cell a change set, before and after.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CellChange {
    /// Its address when the change was made, as `B2`.
    pub address: String,
    pub before: CellShown,
    pub after: CellShown,
}

/// What a change did, in parts: most changes have one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SummaryItem {
    /// Cells whose inputs changed: typed, cleared, pasted, filled, sorted…
    Cells {
        sheet: String,
        /// The sheet's name when the change was made.
        sheet_name: String,
        /// The range the changed cells are in, as `A1:D30` (one cell: `B2`).
        range: String,
        /// How many cells changed.
        count: u64,
        /// The changed cells, in reading order, at most [`MAX_CELLS`]: the rest are counted only.
        cells: Vec<CellChange>,
    },
    /// Anything else, said in words, as Excel's Show Changes does.
    Other {
        /// The sheet it was on, if one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "string | undefined"))]
        sheet: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "string | undefined"))]
        sheet_name: Option<String>,
        text: String,
    },
}

/// Where a change was made, for finding the changes to a sheet or a range: a range of a sheet's
/// cells as they were placed when it was made, or the sheet alone (its settings: page setup,
/// frozen panes, its filter's sort…), which no range holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Touched {
    pub sheet: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub range: Option<Range>,
}

/// What a change did, said, and where.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub items: Vec<SummaryItem>,
    pub touched: Vec<Touched>,
    /// It was made by undo (the envelope says so).
    pub undo: bool,
    /// It restored a version (`replaceWorkbook`).
    pub restore: bool,
}

/// What applying a change gave, and what it did, said.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Summarized {
    pub applied: Applied,
    pub summary: Summary,
    /// The last operation's target for presence, before history groups and limits its items.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub last_write: Option<Touched>,
}

/// What an operation is said as, worked out before it is applied.
#[derive(Debug, Clone)]
enum Piece {
    /// It changes cells' inputs on a sheet: they are listed from what changed, or, when none
    /// did but something else on the sheet did, `fallback` is said.
    Cells {
        sheet: String,
        fallback: Option<String>,
        area: Option<Range>,
    },
    /// Said in words.
    Words {
        sheet: Option<String>,
        text: String,
        touched: Vec<Touched>,
    },
    /// Formats or borders, said once for a sheet around all of them, if they changed.
    Formatted { sheet: String, range: Range },
    /// Data validation, as formats are.
    Validation { sheet: String, range: Range },
    /// A sheet added by copying another (`from`) or pasting one, said by its name once made.
    NewSheet { id: String, from: Option<String> },
    /// Restoring a version: every sheet before it and after.
    Restored { before: Vec<String> },
    /// An edit to a document, said once for a change however many of its operations say it
    /// (an edit across paragraphs is several).
    Document { sheet: String, text: String },
}

impl Piece {
    fn write_target(&self) -> Option<Touched> {
        let (sheet, range) = match self {
            Self::Cells { sheet, area, .. } => (sheet, *area),
            Self::Formatted { sheet, range } | Self::Validation { sheet, range } => {
                (sheet, Some(*range))
            }
            Self::NewSheet { id, .. } | Self::Document { sheet: id, .. } => (id, None),
            Self::Words { touched, .. } => return touched.last().cloned(),
            Self::Restored { .. } => return None,
        };
        Some(Touched {
            sheet: sheet.clone(),
            range,
        })
    }
}

/// What an item was said from, while the items are merged.
#[derive(Debug, Clone)]
struct Said {
    item: SummaryItem,
    touched: Vec<Touched>,
    /// For formats and validation: which, and around what.
    group: Option<(Group, Range)>,
    /// For cells: every change, with the place of each listed one.
    cells: Vec<CellRef>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Group {
    Formats,
    Validation,
}

/// What a part of a change put back, per sheet: its cells' earlier inputs, and which other
/// kinds of things changed.
#[derive(Debug, Default)]
struct PartChanges {
    cells: BTreeMap<String, Vec<(CellRef, Option<String>)>>,
    formats: BTreeSet<String>,
    validation: BTreeSet<String>,
    sheets: BTreeSet<String>,
}

/// A cell kept before the change: its input and what it showed.
type Kept = BTreeMap<String, BTreeMap<CellRef, (String, CellShown)>>;

const WHOLE: Range = Range {
    start_row: 0,
    start_col: 0,
    end_row: MAX_ROWS - 1,
    end_col: MAX_COLS - 1,
};

fn one(row: u32, col: u32) -> Range {
    Range {
        start_row: row,
        start_col: col,
        end_row: row,
        end_col: col,
    }
}

fn rows(start: u32, end: u32) -> Range {
    Range {
        start_row: start.min(end),
        start_col: 0,
        end_row: end.max(start).min(MAX_ROWS - 1),
        end_col: MAX_COLS - 1,
    }
}

fn columns(start: u32, end: u32) -> Range {
    Range {
        start_row: 0,
        start_col: start.min(end),
        end_row: MAX_ROWS - 1,
        end_col: end.max(start).min(MAX_COLS - 1),
    }
}

fn lines(axis: DataAxis, start: u32, end: u32) -> Range {
    match axis {
        DataAxis::Rows => rows(start, end),
        DataAxis::Columns => columns(start, end),
    }
}

fn around(a: Range, b: Range) -> Range {
    Range {
        start_row: a.start_row.min(b.start_row),
        start_col: a.start_col.min(b.start_col),
        end_row: a.end_row.max(b.end_row),
        end_col: a.end_col.max(b.end_col),
    }
}

fn around_all(ranges: impl IntoIterator<Item = Range>) -> Option<Range> {
    ranges.into_iter().reduce(around)
}

/// A rectangle of `rows` by `cols` cells from `at`, kept inside a sheet.
fn sized(at: CellRef, rows: u32, cols: u32) -> Range {
    Range {
        start_row: at.row,
        start_col: at.col,
        end_row: at
            .row
            .saturating_add(rows.saturating_sub(1))
            .min(MAX_ROWS - 1),
        end_col: at
            .col
            .saturating_add(cols.saturating_sub(1))
            .min(MAX_COLS - 1),
    }
}

fn span(range: Range) -> (u32, u32) {
    (
        range.end_row.saturating_sub(range.start_row) + 1,
        range.end_col.saturating_sub(range.start_col) + 1,
    )
}

/// Text cut to [`MAX_TEXT`] characters, with an ellipsis when it was longer.
fn clip(text: &str) -> String {
    match text.char_indices().nth(MAX_TEXT) {
        None => text.to_owned(),
        Some((at, _)) => format!("{}…", &text[..at]),
    }
}

fn count(n: u32, one: &str, many: &str) -> String {
    if n == 1 {
        format!("1 {one}")
    } else {
        format!("{n} {many}")
    }
}

fn drawing_kind(content: &DrawingContent) -> &'static str {
    match content {
        DrawingContent::Picture { .. } => "a picture",
        DrawingContent::Shape { .. } => "a shape",
        DrawingContent::TextBox { .. } => "a text box",
    }
}

fn drawing_at(placement: &DrawingPlacement) -> Range {
    match placement {
        DrawingPlacement::InCell { cell } => one(cell.row, cell.col),
        DrawingPlacement::OverCells { anchor, .. } => one(anchor.row, anchor.col),
    }
}

fn mode_name(mode: CalculationMode) -> &'static str {
    match mode {
        CalculationMode::Automatic => "Automatic",
        CalculationMode::AutomaticExceptForDataTables => "Automatic except for data tables",
        CalculationMode::Manual => "Manual",
    }
}

/// The rectangles a restore of regions takes out and puts back.
fn regions_of<T>(restore: Option<&RegionsRestore<T>>) -> impl Iterator<Item = Range> + '_ {
    restore.into_iter().flat_map(|r| {
        r.removed
            .iter()
            .copied()
            .chain(r.added.iter().map(|region| region.range))
    })
}

impl Workbook {
    /// Applies a change, as [`Workbook::apply_envelope`] does, and says what it did: the items
    /// a file's history lists for it, and where it was made.
    ///
    /// # Errors
    ///
    /// Why the envelope or one of its operations was refused: then nothing changed.
    pub fn apply_envelope_summarized(&mut self, envelope: Envelope) -> Result<Summarized, Error> {
        let undo = envelope.undo;
        let restore = envelope
            .ops
            .iter()
            .any(|op| matches!(op, Op::ReplaceWorkbook { .. }));
        let names: BTreeMap<String, String> = self
            .sheets
            .iter()
            .map(|s| (s.id.clone(), s.name.clone()))
            .collect();
        let mut plans: Vec<Vec<Piece>> = Vec::with_capacity(envelope.ops.len());
        let mut targets: BTreeMap<String, Vec<Range>> = BTreeMap::new();
        let mut moving = false;
        for op in &envelope.ops {
            moving |= opposite(op).is_some();
            let pieces = self.pieces(op);
            for piece in &pieces {
                if let Piece::Cells {
                    sheet,
                    area: Some(area),
                    ..
                } = piece
                {
                    targets.entry(sheet.clone()).or_default().push(*area);
                }
            }
            if let Op::Restore(restore) = op {
                for part in &restore.sheets {
                    let cells = part.parts.cells.iter().flatten();
                    targets
                        .entry(part.sheet.clone())
                        .or_default()
                        .extend(cells.map(|cell| one(cell.row, cell.col)));
                }
            }
            plans.push(pieces);
        }
        let kept = self.keep_shown(&targets);
        // One part for all the operations, or one for each (see `apply_in_parts`), each said
        // from the workbook as it left it.
        let count = plans.len();
        let last_write = plans.iter().flatten().rev().find_map(Piece::write_target);
        let mut plans = plans.into_iter();
        let mut said = Vec::new();
        let parts = self.apply_envelope_in_parts(envelope, &mut |book, applied| {
            let pieces: Vec<Piece> = if count > 1 && moving {
                plans.next().unwrap_or_default()
            } else {
                plans.by_ref().flatten().collect()
            };
            book.say(&mut said, pieces, applied, &names, &kept);
        })?;
        let said = merged(said);
        let mut items: Vec<SummaryItem> = Vec::new();
        let mut touched: Vec<Touched> = Vec::new();
        let more = said.len().saturating_sub(MAX_ITEMS);
        for said in said.into_iter().take(MAX_ITEMS) {
            items.push(said.item);
            for place in said.touched {
                if !touched.contains(&place) {
                    touched.push(place);
                }
            }
        }
        if more > 0 {
            items.push(SummaryItem::Other {
                sheet: None,
                sheet_name: None,
                text: format!("And {more} more changes"),
            });
        }
        let applied = joined(parts);
        // A change that changed nothing says nothing.
        if applied.reverse.is_empty() {
            items.clear();
            touched.clear();
        }
        Ok(Summarized {
            last_write: last_write
                .filter(|target| !applied.reverse.is_empty() && self.sheet(&target.sheet).is_ok()),
            applied,
            summary: Summary {
                items,
                touched,
                undo,
                restore,
            },
        })
    }

    /// The name of a sheet now, or its ID when there is none.
    /// An element of a page, as people would say it: its kind, and the start of its text.
    fn element_said(&self, sheet: &str, element: &str) -> String {
        let page = self.sheet(sheet).ok().and_then(|s| s.page.as_ref());
        page.and_then(|page| {
            let document = crate::page::html::Document::read(&page.html);
            let index = document.by_id(element)?;
            Some(crate::page::said(&page.html, index))
        })
        .unwrap_or_else(|| "an element".to_owned())
    }

    fn name_of(&self, sheet: &str) -> String {
        self.sheets
            .iter()
            .find(|s| s.id == sheet)
            .map_or_else(|| clip(sheet), |s| s.name.clone())
    }

    /// Before a change: the cells of each sheet it may change, at most [`KEPT_CELLS`] of each
    /// (the first in reading order), with what they hold and show.
    fn keep_shown(&self, targets: &BTreeMap<String, Vec<Range>>) -> Kept {
        let mut kept = Kept::new();
        for (sheet, ranges) in targets {
            let Ok(index) = self.sheet_index(sheet) else {
                continue;
            };
            let cells = &self.sheets[index].cells;
            let mut found: BTreeSet<CellRef> = BTreeSet::new();
            let full = |found: &BTreeSet<CellRef>| found.len() >= KEPT_CELLS;
            for range in ranges {
                if range.is_single_cell() {
                    let at = CellRef {
                        row: range.start_row,
                        col: range.start_col,
                    };
                    if cells.contains_key(&at) && !(full(&found) && found.last() < Some(&at)) {
                        found.insert(at);
                    }
                } else {
                    let first = CellRef {
                        row: range.start_row,
                        col: 0,
                    };
                    let last = CellRef {
                        row: range.end_row,
                        col: u32::MAX,
                    };
                    for (at, _) in cells.range(first..=last) {
                        if full(&found) && found.last() < Some(at) {
                            break;
                        }
                        if range.has(*at) {
                            found.insert(*at);
                        }
                        if found.len() > KEPT_CELLS {
                            found.pop_last();
                        }
                    }
                }
                while found.len() > KEPT_CELLS {
                    found.pop_last();
                }
            }
            let shown = found
                .into_iter()
                .filter_map(|at| {
                    let input = cells.get(&at)?;
                    let view = self.view(Place { sheet: index, at }, input);
                    Some((
                        at,
                        (
                            input.clone(),
                            CellShown {
                                input: clip(&view.input),
                                display: clip(&view.display),
                            },
                        ),
                    ))
                })
                .collect();
            kept.insert(sheet.clone(), shown);
        }
        kept
    }

    /// What one operation is said as, from the workbook before it.
    #[allow(clippy::too_many_lines)]
    fn pieces(&self, op: &Op) -> Vec<Piece> {
        let name = |sheet: &str| self.name_of(sheet);
        // What a tab is called, by its kind.
        let noun = |sheet: &str| match self.sheet(sheet).map(|s| s.kind) {
            Ok(crate::SheetKind::Html) => "page",
            Ok(crate::SheetKind::Doc) => "document",
            _ => "sheet",
        };
        let at = |sheet: &str, range: Range| format!("{} {}", name(sheet), range_a1(range));
        let words = |sheet: &str, text: String, range: Option<Range>| Piece::Words {
            sheet: Some(sheet.to_owned()),
            text,
            touched: vec![Touched {
                sheet: sheet.to_owned(),
                range,
            }],
        };
        let book = |text: &str| Piece::Words {
            sheet: None,
            text: text.to_owned(),
            touched: Vec::new(),
        };
        let cells = |sheet: &str, area: Range, fallback: Option<String>| Piece::Cells {
            sheet: sheet.to_owned(),
            fallback,
            area: Some(area),
        };
        let formatted = |sheet: &str, range: Range| Piece::Formatted {
            sheet: sheet.to_owned(),
            range,
        };
        let validation = |sheet: &str, range: Range| Piece::Validation {
            sheet: sheet.to_owned(),
            range,
        };
        let sheet_obj = |sheet: &str| self.sheet(sheet).ok().map(|s| &s.objects);
        match op {
            Op::SetCell {
                sheet, row, col, ..
            } => vec![cells(sheet, one(*row, *col), None)],
            Op::AddSheet { id, name } => vec![words(
                id,
                format!("Inserted the sheet {}", clip(name)),
                Some(WHOLE),
            )],
            Op::AddTab { id, name, kind } => vec![words(
                id,
                match kind {
                    crate::SheetKind::Sheet => format!("Inserted the sheet {}", clip(name)),
                    crate::SheetKind::Html => format!("Inserted the page {}", clip(name)),
                    crate::SheetKind::Doc => format!("Inserted the document {}", clip(name)),
                },
                Some(WHOLE),
            )],
            Op::SetPage { sheet, .. } => vec![words(
                sheet,
                format!("Changed the page {}", name(sheet)),
                None,
            )],
            Op::InsertText { sheet, .. }
            | Op::DeleteText { sheet, .. }
            | Op::FormatText { sheet, .. }
            | Op::SplitParagraph { sheet, .. }
            | Op::JoinParagraphs { sheet, .. }
            | Op::SetParagraph { sheet, .. }
            | Op::InsertParagraphs { sheet, .. }
            | Op::RemoveParagraphs { sheet, .. }
            | Op::SetDocPage { sheet, .. }
            | Op::InsertTable { sheet, .. }
            | Op::InsertTableRows { sheet, .. }
            | Op::RemoveTableRows { sheet, .. }
            | Op::InsertTableColumns { sheet, .. }
            | Op::RemoveTableColumns { sheet, .. }
            | Op::MergeTableCells { sheet, .. }
            | Op::SplitTableCell { sheet, .. }
            | Op::SetTable { sheet, .. }
            | Op::SetTableCell { sheet, .. }
            | Op::RestoreDocTable { sheet, .. }
            | Op::SetSheetTable { sheet, .. }
            | Op::ConvertSheetTable { sheet, .. }
            | Op::SetToc { sheet, .. }
            | Op::InsertNote { sheet, .. }
            | Op::RestoreDocNote { sheet, .. }
            | Op::AcceptSuggestions { sheet, .. }
            | Op::RejectSuggestions { sheet, .. }
            | Op::SetCommentRange { sheet, .. }
            | Op::RestoreDocPage { sheet, .. }
            | Op::SetDocPart { sheet, .. }
            | Op::SetDoc { sheet, .. } => {
                let what = match op {
                    Op::AcceptSuggestions { .. } => "Accepted suggestions in",
                    Op::RejectSuggestions { .. } => "Rejected suggestions in",
                    Op::SetCommentRange { .. } => "Moved a comment in",
                    Op::InsertText { .. } => "Typed in",
                    Op::DeleteText { .. } => "Deleted text in",
                    Op::FormatText { .. } => "Formatted text in",
                    Op::SplitParagraph { .. } => "Started a paragraph in",
                    Op::JoinParagraphs { .. } => "Joined paragraphs in",
                    Op::SetParagraph { .. } => "Formatted a paragraph in",
                    Op::InsertParagraphs { .. } => "Inserted paragraphs in",
                    Op::RemoveParagraphs { .. } => "Deleted paragraphs from",
                    _ => "Changed",
                };
                vec![Piece::Document {
                    sheet: sheet.clone(),
                    text: format!("{what} the document {}", name(sheet)),
                }]
            }
            Op::SetElementStyle { sheet, element, .. } => vec![words(
                sheet,
                format!(
                    "Changed the look of {} on {}",
                    self.element_said(sheet, element),
                    name(sheet)
                ),
                None,
            )],
            Op::SetElementText { sheet, element, .. }
            | Op::SetElementContent { sheet, element, .. }
            | Op::SetElementTag { sheet, element, .. } => vec![words(
                sheet,
                format!(
                    "Changed {} on {}",
                    self.element_said(sheet, element),
                    name(sheet)
                ),
                None,
            )],
            Op::SetElementAttribute {
                sheet,
                element,
                name: attribute,
                ..
            } => vec![words(
                sheet,
                format!(
                    "Changed the {} of {} on {}",
                    clip(attribute),
                    self.element_said(sheet, element),
                    name(sheet)
                ),
                None,
            )],
            Op::InsertElement { sheet, html, .. } => vec![words(
                sheet,
                format!("Inserted {} on {}", crate::page::said(html, 0), name(sheet)),
                None,
            )],
            Op::RemoveElement { sheet, element } => vec![words(
                sheet,
                format!(
                    "Deleted {} from {}",
                    self.element_said(sheet, element),
                    name(sheet)
                ),
                None,
            )],
            Op::MoveElement { sheet, element, .. } => vec![words(
                sheet,
                format!(
                    "Moved {} on {}",
                    self.element_said(sheet, element),
                    name(sheet)
                ),
                None,
            )],
            Op::SetPageStyle { sheet, .. } => vec![words(
                sheet,
                format!("Changed the look of the page {}", name(sheet)),
                None,
            )],
            Op::RenameSheet { sheet, name: new } => vec![words(
                sheet,
                format!(
                    "Renamed the {} {} to {}",
                    noun(sheet),
                    name(sheet),
                    clip(new)
                ),
                None,
            )],
            Op::RemoveSheet { sheet } => vec![words(
                sheet,
                format!("Deleted the {} {}", noun(sheet), name(sheet)),
                Some(WHOLE),
            )],
            Op::ClearCells { sheet, ranges } => ranges
                .iter()
                .map(|range| cells(sheet, *range, None))
                .collect(),
            Op::SetFormat { sheet, range, .. }
            | Op::ClearFormat { sheet, range }
            | Op::SetBorders { sheet, range, .. }
            | Op::ApplyBorderPreset { sheet, range, .. }
            | Op::ApplyCellStyle { sheet, range, .. } => vec![formatted(sheet, *range)],
            Op::Merge { sheet, range, .. } | Op::MergeAndCenter { sheet, range } => {
                vec![words(
                    sheet,
                    format!("Merged {}", at(sheet, *range)),
                    Some(*range),
                )]
            }
            Op::Unmerge { sheet, range } => {
                vec![words(
                    sheet,
                    format!("Unmerged {}", at(sheet, *range)),
                    Some(*range),
                )]
            }
            Op::ClearSelection {
                sheet,
                ranges,
                mode,
            } => {
                let Some(area) = around_all(ranges.iter().copied()) else {
                    return Vec::new();
                };
                let mut said: Vec<Piece> = Vec::new();
                match mode {
                    ClearMode::Contents => {
                        said.extend(ranges.iter().map(|range| cells(sheet, *range, None)));
                    }
                    ClearMode::Formats => said.push(formatted(sheet, area)),
                    ClearMode::Comments => said.push(words(
                        sheet,
                        format!("Deleted comments in {}", at(sheet, area)),
                        Some(area),
                    )),
                    ClearMode::Notes => said.push(words(
                        sheet,
                        format!("Deleted notes in {}", at(sheet, area)),
                        Some(area),
                    )),
                    ClearMode::All => {
                        let fallback = Some(format!("Cleared {}", at(sheet, area)));
                        said.extend(
                            ranges
                                .iter()
                                .map(|range| cells(sheet, *range, fallback.clone())),
                        );
                        said.push(formatted(sheet, area));
                    }
                }
                said
            }
            Op::SetNote {
                sheet,
                row,
                col,
                text,
            } => {
                let cell = one(*row, *col);
                let had = sheet_obj(sheet).is_some_and(|o| {
                    o.notes.contains_key(&CellRef {
                        row: *row,
                        col: *col,
                    })
                });
                let verb = match (text, had) {
                    (None, _) => "Deleted the note in",
                    (Some(_), true) => "Edited the note in",
                    (Some(_), false) => "Inserted a note in",
                };
                vec![words(
                    sheet,
                    format!("{verb} {}", at(sheet, cell)),
                    Some(cell),
                )]
            }
            Op::SetConditionalRule { sheet, rule } => {
                let range = around_all(rule.ranges.iter().copied());
                vec![match range {
                    Some(range) => words(
                        sheet,
                        format!("Changed conditional formatting in {}", at(sheet, range)),
                        Some(range),
                    ),
                    None => words(
                        sheet,
                        format!("Changed conditional formatting on {}", name(sheet)),
                        None,
                    ),
                }]
            }
            Op::RemoveConditionalRule { sheet, id } => {
                let range = sheet_obj(sheet)
                    .and_then(|o| o.conditional_rules.iter().find(|r| r.id == *id))
                    .and_then(|r| around_all(r.ranges.iter().copied()));
                vec![match range {
                    Some(range) => words(
                        sheet,
                        format!("Deleted conditional formatting in {}", at(sheet, range)),
                        Some(range),
                    ),
                    None => words(
                        sheet,
                        format!("Deleted conditional formatting on {}", name(sheet)),
                        None,
                    ),
                }]
            }
            Op::MoveConditionalRule { sheet, .. } => vec![words(
                sheet,
                format!(
                    "Changed the order of conditional formatting rules on {}",
                    name(sheet)
                ),
                None,
            )],
            Op::ClearConditionalRules { sheet, ranges } => {
                match ranges.as_ref().and_then(|r| around_all(r.iter().copied())) {
                    Some(range) => vec![words(
                        sheet,
                        format!("Cleared conditional formatting in {}", at(sheet, range)),
                        Some(range),
                    )],
                    None => vec![words(
                        sheet,
                        format!("Cleared conditional formatting on {}", name(sheet)),
                        None,
                    )],
                }
            }
            Op::ClearFilterCriteria { sheet } => {
                let range = sheet_obj(sheet).and_then(|o| o.filter.as_ref().map(|f| f.range));
                vec![words(
                    sheet,
                    format!("Cleared the filter on {}", name(sheet)),
                    range,
                )]
            }
            Op::SetFilterSort { sheet, .. } => vec![words(
                sheet,
                format!("Changed the filter's sort on {}", name(sheet)),
                None,
            )],
            Op::ReapplyFilter { sheet } => {
                let range = sheet_obj(sheet).and_then(|o| o.filter.as_ref().map(|f| f.range));
                vec![Piece::Cells {
                    sheet: sheet.clone(),
                    fallback: Some(format!("Reapplied the filter on {}", name(sheet))),
                    area: range,
                }]
            }
            Op::SortFilter { sheet, .. } => {
                let range = sheet_obj(sheet).and_then(|o| o.filter.as_ref().map(|f| f.range));
                vec![Piece::Cells {
                    sheet: sheet.clone(),
                    fallback: Some(match range {
                        Some(range) => format!("Sorted {}", at(sheet, range)),
                        None => format!("Sorted the filter on {}", name(sheet)),
                    }),
                    area: range,
                }]
            }
            Op::AddStyledTable {
                sheet,
                range,
                name: table,
                ..
            }
            | Op::AddTable {
                sheet,
                range,
                name: table,
                ..
            } => vec![words(
                sheet,
                format!(
                    "Inserted the table {} in {}",
                    clip(table),
                    at(sheet, *range)
                ),
                Some(*range),
            )],
            Op::DeleteTableRows { table, start, end } => match self.table_of(table) {
                Some((sheet, table_name, range)) => {
                    let deleted = Range {
                        start_row: *start,
                        end_row: *end,
                        ..range
                    };
                    vec![words(
                        &sheet,
                        format!(
                            "Deleted rows of the table {table_name} in {}",
                            at(&sheet, deleted)
                        ),
                        Some(range),
                    )]
                }
                None => vec![book("Deleted rows of a table")],
            },
            Op::DeleteTableColumns { table, start, end } => match self.table_of(table) {
                Some((sheet, table_name, range)) => {
                    let deleted = Range {
                        start_col: *start,
                        end_col: *end,
                        ..range
                    };
                    vec![words(
                        &sheet,
                        format!(
                            "Deleted columns of the table {table_name} in {}",
                            at(&sheet, deleted)
                        ),
                        Some(range),
                    )]
                }
                None => vec![book("Deleted columns of a table")],
            },
            Op::PasteRange {
                sheet,
                at: to,
                source,
                ..
            } => {
                let (r, c) = span(source.range);
                let area = sized(*to, r, c);
                vec![
                    cells(
                        sheet,
                        area,
                        Some(format!("Pasted into {}", at(sheet, area))),
                    ),
                    formatted(sheet, area),
                ]
            }
            Op::InsertCopiedCells {
                sheet,
                at: to,
                source,
                shift,
            } => {
                let (r, c) = span(source.range);
                let area = sized(*to, r, c);
                let way = match shift {
                    InsertShift::Down => "down",
                    InsertShift::Right => "right",
                };
                vec![words(
                    sheet,
                    format!(
                        "Inserted copied cells at {} and shifted cells {way}",
                        at(sheet, area)
                    ),
                    Some(area),
                )]
            }
            Op::PasteValidations {
                sheet,
                at: to,
                source,
                ..
            } => {
                let (r, c) = span(*source);
                vec![validation(sheet, sized(*to, r, c))]
            }
            Op::PasteSheet { id, .. } => vec![Piece::NewSheet {
                id: id.clone(),
                from: None,
            }],
            Op::SetCheckboxes {
                sheet,
                ranges,
                enabled,
            } => around_all(ranges.iter().copied())
                .map(|area| {
                    let text = if *enabled {
                        format!("Inserted checkboxes in {}", at(sheet, area))
                    } else {
                        format!("Removed checkboxes from {}", at(sheet, area))
                    };
                    words(sheet, text, Some(area))
                })
                .into_iter()
                .collect(),
            Op::ToggleCheckboxes { sheet, ranges } => ranges
                .iter()
                .map(|range| cells(sheet, *range, None))
                .collect(),
            Op::SetDrawing { sheet, drawing } => {
                let had = sheet_obj(sheet)
                    .is_some_and(|o| o.insert.drawings.iter().any(|d| d.id == drawing.id));
                let verb = if had { "Changed" } else { "Inserted" };
                vec![words(
                    sheet,
                    format!(
                        "{verb} {} on {}",
                        drawing_kind(&drawing.content),
                        name(sheet)
                    ),
                    Some(drawing_at(&drawing.placement)),
                )]
            }
            Op::MoveDrawing { sheet, id, .. }
            | Op::ReorderDrawing { sheet, id, .. }
            | Op::RemoveDrawing { sheet, id } => {
                let found =
                    sheet_obj(sheet).and_then(|o| o.insert.drawings.iter().find(|d| d.id == *id));
                let kind = found.map_or("a drawing", |d| drawing_kind(&d.content));
                let verb = match op {
                    Op::MoveDrawing { .. } => "Moved",
                    Op::ReorderDrawing { .. } => "Brought forward or sent backward",
                    _ => "Deleted",
                };
                vec![words(
                    sheet,
                    format!("{verb} {kind} on {}", name(sheet)),
                    found.map(|d| drawing_at(&d.placement)),
                )]
            }
            Op::SetPivotTable { sheet, pivot } => {
                let had = sheet_obj(sheet)
                    .is_some_and(|o| o.insert.pivots.iter().any(|p| p.id == pivot.id));
                let place = one(pivot.anchor.row, pivot.anchor.col);
                let text = if had {
                    format!("Changed the PivotTable at {}", at(sheet, place))
                } else {
                    format!("Inserted a PivotTable at {}", at(sheet, place))
                };
                vec![words(sheet, text, Some(place))]
            }
            Op::RemovePivotTable { sheet, id } => {
                let place = sheet_obj(sheet)
                    .and_then(|o| o.insert.pivots.iter().find(|p| p.id == *id))
                    .map(|p| one(p.anchor.row, p.anchor.col));
                vec![match place {
                    Some(place) => words(
                        sheet,
                        format!("Deleted the PivotTable at {}", at(sheet, place)),
                        Some(place),
                    ),
                    None => words(
                        sheet,
                        format!("Deleted a PivotTable on {}", name(sheet)),
                        None,
                    ),
                }]
            }
            Op::SetSlicer { sheet, slicer } => {
                let had = sheet_obj(sheet)
                    .is_some_and(|o| o.insert.slicers.iter().any(|s| s.id == slicer.id));
                let verb = if had { "Changed" } else { "Inserted" };
                vec![words(
                    sheet,
                    format!("{verb} a slicer on {}", name(sheet)),
                    Some(one(slicer.anchor.row, slicer.anchor.col)),
                )]
            }
            Op::RemoveSlicer { sheet, id } => {
                let place = sheet_obj(sheet)
                    .and_then(|o| o.insert.slicers.iter().find(|s| s.id == *id))
                    .map(|s| one(s.anchor.row, s.anchor.col));
                vec![words(
                    sheet,
                    format!("Deleted a slicer on {}", name(sheet)),
                    place,
                )]
            }
            Op::SetComponent { sheet, component } => {
                let had = sheet_obj(sheet)
                    .is_some_and(|o| o.insert.components.iter().any(|c| c.id == component.id));
                let crate::ComponentPlacement::InRange { range } = component.placement;
                let text = if had {
                    format!(
                        "Changed the component {} on {}",
                        clip(&component.title),
                        name(sheet)
                    )
                } else {
                    format!(
                        "Inserted the component {} in {}",
                        clip(&component.title),
                        at(sheet, range)
                    )
                };
                vec![words(sheet, text, Some(range))]
            }
            Op::MoveComponent {
                sheet,
                id,
                placement,
            } => {
                let crate::ComponentPlacement::InRange { range } = *placement;
                let found =
                    sheet_obj(sheet).and_then(|o| o.insert.components.iter().find(|c| c.id == *id));
                let title = found.map_or_else(|| clip(id), |c| clip(&c.title));
                let was = found.map(|c| {
                    let crate::ComponentPlacement::InRange { range } = c.placement;
                    range
                });
                vec![words(
                    sheet,
                    format!("Moved the component {title} to {}", at(sheet, range)),
                    Some(was.map_or(range, |was| around(was, range))),
                )]
            }
            Op::SetComponentFallback { sheet, id, .. } | Op::RemoveComponent { sheet, id } => {
                let found =
                    sheet_obj(sheet).and_then(|o| o.insert.components.iter().find(|c| c.id == *id));
                let title = found.map_or_else(|| clip(id), |c| clip(&c.title));
                let verb = if matches!(op, Op::RemoveComponent { .. }) {
                    "Deleted"
                } else {
                    "Changed"
                };
                vec![words(
                    sheet,
                    format!("{verb} the component {title} on {}", name(sheet)),
                    found.map(|c| {
                        let crate::ComponentPlacement::InRange { range } = c.placement;
                        range
                    }),
                )]
            }
            Op::SetPageSetup { sheet, .. } => vec![words(
                sheet,
                format!("Changed the page setup of {}", name(sheet)),
                None,
            )],
            Op::SetSheetRightToLeft { sheet, enabled } => {
                let way = if *enabled {
                    "right to left"
                } else {
                    "left to right"
                };
                vec![words(
                    sheet,
                    format!("Set the sheet {} to read {way}", name(sheet)),
                    None,
                )]
            }
            Op::SetPrintAreas { sheet, areas } => {
                if areas.is_empty() {
                    vec![words(
                        sheet,
                        format!("Cleared the print area of {}", name(sheet)),
                        None,
                    )]
                } else {
                    let mut list: Vec<String> =
                        areas.iter().take(5).map(|a| range_a1(*a)).collect();
                    if areas.len() > 5 {
                        list.push("…".into());
                    }
                    vec![words(
                        sheet,
                        format!(
                            "Set the print area of {} to {}",
                            name(sheet),
                            list.join(", ")
                        ),
                        around_all(areas.iter().copied()),
                    )]
                }
            }
            Op::AddPrintArea { sheet, area } => vec![words(
                sheet,
                format!("Added {} to the print area", at(sheet, *area)),
                Some(*area),
            )],
            Op::SetPageBreak { sheet, enabled, .. } => {
                let verb = if *enabled { "Inserted" } else { "Removed" };
                vec![words(
                    sheet,
                    format!("{verb} a page break on {}", name(sheet)),
                    None,
                )]
            }
            Op::ResetPageBreaks { sheet } => vec![words(
                sheet,
                format!("Reset the page breaks of {}", name(sheet)),
                None,
            )],
            Op::SetPrintTitles { sheet, .. } => vec![words(
                sheet,
                format!("Changed the print titles of {}", name(sheet)),
                None,
            )],
            Op::SetHeaderFooter { sheet, .. } => vec![words(
                sheet,
                format!("Changed the header and footer of {}", name(sheet)),
                None,
            )],
            Op::SetDefinedName { definition } => {
                let was = self
                    .defined_names()
                    .into_iter()
                    .find(|n| n.id == definition.id);
                let new = clip(&definition.name);
                vec![book(&match was {
                    None => format!("Defined the name {new}"),
                    Some(was) if was.name != definition.name => {
                        format!("Renamed the name {} to {new}", clip(&was.name))
                    }
                    Some(_) => format!("Changed the name {new}"),
                })]
            }
            Op::RemoveDefinedName { id } => {
                let was = self.defined_names().into_iter().find(|n| n.id == *id);
                vec![book(&format!(
                    "Deleted the name {}",
                    was.map_or_else(|| clip(id), |n| clip(&n.name))
                ))]
            }
            Op::AllowDomain { domain } => vec![book(&format!(
                "Let pages reach {}",
                clip(&domain.trim().to_ascii_lowercase())
            ))],
            Op::RemoveDomain { domain } => vec![book(&format!(
                "Stopped pages reaching {}",
                clip(&domain.trim().to_ascii_lowercase())
            ))],
            Op::SetCalculationMode { mode } => {
                vec![book(&format!("Set calculation to {}", mode_name(*mode)))]
            }
            // Working formulas out again changes no file, and every sheet is already as large as
            // Excel's.
            // A binding of a page, made before decision 0026, changes nothing.
            Op::CalculateWorkbook
            | Op::CalculateSheet { .. }
            | Op::SetSheetSize { .. }
            | Op::SetPageBinding {} => Vec::new(),
            Op::SortData { sheet, range, .. } | Op::SortRange { sheet, range, .. } => {
                vec![cells(
                    sheet,
                    *range,
                    Some(format!("Sorted {}", at(sheet, *range))),
                )]
            }
            Op::RemoveDuplicates { sheet, range, .. } => vec![cells(
                sheet,
                *range,
                Some(format!("Removed duplicates in {}", at(sheet, *range))),
            )],
            Op::SetDataValidation { sheet, range, .. } => vec![validation(sheet, *range)],
            Op::SplitTextToColumns { sheet, range, .. } => vec![cells(
                sheet,
                Range {
                    end_col: MAX_COLS - 1,
                    ..*range
                },
                Some(format!("Split text in {}", at(sheet, *range))),
            )],
            Op::FlashFill {
                sheet,
                source,
                output_column,
            } => {
                let area = Range {
                    start_col: *output_column,
                    end_col: *output_column,
                    ..*source
                };
                vec![cells(
                    sheet,
                    area,
                    Some(format!("Flash filled {}", at(sheet, area))),
                )]
            }
            Op::AddOutlineGroup { sheet, group } => {
                let range = lines(group.axis, group.start, group.end);
                vec![words(
                    sheet,
                    format!("Grouped {}", at(sheet, range)),
                    Some(range),
                )]
            }
            Op::RemoveOutlineGroup { sheet, id } | Op::SetOutlineCollapsed { sheet, id, .. } => {
                let range = self
                    .sheet(sheet)
                    .ok()
                    .and_then(|s| s.outlines.iter().find(|g| g.id == *id))
                    .map(|g| lines(g.axis, g.start, g.end));
                let verb = match op {
                    Op::SetOutlineCollapsed {
                        collapsed: true, ..
                    } => "Collapsed",
                    Op::SetOutlineCollapsed { .. } => "Expanded",
                    _ => "Ungrouped",
                };
                vec![match range {
                    Some(range) => {
                        words(sheet, format!("{verb} {}", at(sheet, range)), Some(range))
                    }
                    None => words(sheet, format!("{verb} a group on {}", name(sheet)), None),
                }]
            }
            Op::GroupLines {
                sheet,
                axis,
                start,
                end,
                ..
            }
            | Op::UngroupLines {
                sheet,
                axis,
                start,
                end,
                ..
            } => {
                let range = lines(*axis, *start, *end);
                let verb = if matches!(op, Op::GroupLines { .. }) {
                    "Grouped"
                } else {
                    "Ungrouped"
                };
                vec![words(
                    sheet,
                    format!("{verb} {}", at(sheet, range)),
                    Some(range),
                )]
            }
            Op::ClearOutline { sheet, .. } => vec![words(
                sheet,
                format!("Cleared the outline of {}", name(sheet)),
                None,
            )],
            Op::AutoOutline { sheet, range, .. } => vec![match range {
                Some(range) => words(
                    sheet,
                    format!("Applied Auto Outline to {}", at(sheet, *range)),
                    Some(*range),
                ),
                None => words(
                    sheet,
                    format!("Applied Auto Outline to {}", name(sheet)),
                    None,
                ),
            }],
            Op::SetOutlineLevel { sheet, axis, level } => {
                let which = match axis {
                    DataAxis::Rows => "rows",
                    DataAxis::Columns => "columns",
                };
                vec![words(
                    sheet,
                    format!("Showed {which} to level {level} on {}", name(sheet)),
                    None,
                )]
            }
            Op::SetColumnWidth {
                sheet, start, end, ..
            } => {
                let range = columns(*start, *end);
                vec![words(
                    sheet,
                    format!("Changed the width of {}", at(sheet, range)),
                    Some(range),
                )]
            }
            Op::SetRowHeight {
                sheet, start, end, ..
            } => {
                let range = rows(*start, *end);
                vec![words(
                    sheet,
                    format!("Changed the height of {}", at(sheet, range)),
                    Some(range),
                )]
            }
            Op::HideColumns { sheet, start, end }
            | Op::ShowColumns { sheet, start, end }
            | Op::HideRows { sheet, start, end }
            | Op::ShowRows { sheet, start, end } => {
                let range = match op {
                    Op::HideColumns { .. } | Op::ShowColumns { .. } => columns(*start, *end),
                    _ => rows(*start, *end),
                };
                let verb = match op {
                    Op::HideColumns { .. } | Op::HideRows { .. } => "Hid",
                    _ => "Unhid",
                };
                vec![words(
                    sheet,
                    format!("{verb} {}", at(sheet, range)),
                    Some(range),
                )]
            }
            Op::Freeze {
                sheet,
                rows: 0,
                columns: 0,
            } => vec![words(
                sheet,
                format!("Unfroze panes on {}", name(sheet)),
                None,
            )],
            Op::Freeze { sheet, .. } => vec![words(
                sheet,
                format!("Froze panes on {}", name(sheet)),
                None,
            )],
            Op::SetSheetColor { sheet, color } => {
                let verb = if color.is_some() {
                    "Changed"
                } else {
                    "Removed"
                };
                vec![words(
                    sheet,
                    format!("{verb} the color of the sheet {}", name(sheet)),
                    None,
                )]
            }
            Op::HideSheet { sheet } => {
                vec![words(sheet, format!("Hid the sheet {}", name(sheet)), None)]
            }
            Op::ShowSheet { sheet } => vec![words(
                sheet,
                format!("Unhid the sheet {}", name(sheet)),
                None,
            )],
            Op::MoveSheet { sheet, .. } => vec![words(
                sheet,
                format!("Moved the sheet {}", name(sheet)),
                None,
            )],
            Op::DuplicateSheet { sheet, id } => vec![Piece::NewSheet {
                id: id.clone(),
                from: Some(name(sheet)),
            }],
            Op::InsertRows {
                sheet,
                at: row,
                count: n,
            } => vec![words(
                sheet,
                format!("Inserted {} at row {}", count(*n, "row", "rows"), row + 1),
                Some(rows(*row, row.saturating_add(n.saturating_sub(1)))),
            )],
            Op::InsertColumns {
                sheet,
                at: col,
                count: n,
            } => vec![words(
                sheet,
                format!(
                    "Inserted {} at column {}",
                    count(*n, "column", "columns"),
                    column_name(*col)
                ),
                Some(columns(*col, col.saturating_add(n.saturating_sub(1)))),
            )],
            Op::DeleteRows { sheet, start, end } => vec![words(
                sheet,
                format!(
                    "Deleted {} at row {}",
                    count(end.saturating_sub(*start) + 1, "row", "rows"),
                    start + 1
                ),
                Some(rows(*start, *end)),
            )],
            Op::DeleteColumns { sheet, start, end } => vec![words(
                sheet,
                format!(
                    "Deleted {} at column {}",
                    count(end.saturating_sub(*start) + 1, "column", "columns"),
                    column_name(*start)
                ),
                Some(columns(*start, *end)),
            )],
            Op::InsertCells {
                sheet,
                range,
                shift,
            } => {
                let way = match shift {
                    InsertShift::Down => "down",
                    InsertShift::Right => "right",
                };
                vec![words(
                    sheet,
                    format!("Inserted {} and shifted cells {way}", at(sheet, *range)),
                    Some(*range),
                )]
            }
            Op::DeleteCells {
                sheet,
                range,
                shift,
            } => {
                let way = match shift {
                    DeleteShift::Up => "up",
                    DeleteShift::Left => "left",
                };
                vec![words(
                    sheet,
                    format!("Deleted {} and shifted cells {way}", at(sheet, *range)),
                    Some(*range),
                )]
            }
            Op::SetLink {
                sheet,
                row,
                col,
                url,
                text,
            } => {
                let cell = one(*row, *col);
                let link = if url.is_some() {
                    format!("Inserted a link in {}", at(sheet, cell))
                } else {
                    format!("Removed the link from {}", at(sheet, cell))
                };
                let mut said = Vec::new();
                if text.is_some() && url.is_some() {
                    said.push(cells(sheet, cell, None));
                }
                said.push(words(sheet, link, Some(cell)));
                said
            }
            Op::AddComment {
                sheet,
                anchor: crate::CommentAnchor::Text(_),
                ..
            } => vec![words(
                sheet,
                format!("Commented on text in {}", name(sheet)),
                None,
            )],
            Op::AddComment {
                sheet,
                element: Some(element),
                ..
            } => vec![words(
                sheet,
                format!(
                    "Commented on {} on {}",
                    self.element_said(sheet, element),
                    name(sheet)
                ),
                None,
            )],
            Op::AddComment {
                sheet,
                anchor: crate::CommentAnchor::Cell { row, col },
                ..
            } => {
                let cell = one(*row, *col);
                vec![words(
                    sheet,
                    format!("Inserted a comment in {}", at(sheet, cell)),
                    Some(cell),
                )]
            }
            Op::ReplyComment { thread: id, .. }
            | Op::EditComment { id, .. }
            | Op::DeleteComment { id }
            | Op::ResolveThread { thread: id, .. } => {
                let Some((sheet, cell, thread)) = self.comment_of(id) else {
                    return vec![book("Changed a comment")];
                };
                let verb = match op {
                    Op::ReplyComment { .. } => "Replied to the comment in",
                    Op::EditComment { .. } => "Edited a comment in",
                    Op::DeleteComment { .. } if thread => "Deleted the comment in",
                    Op::DeleteComment { .. } => "Deleted a reply in",
                    Op::ResolveThread { resolved: true, .. } => "Resolved the comment in",
                    _ => "Reopened the comment in",
                };
                // A page's thread is on an element, not a cell (decision 0024).
                if self
                    .sheet(&sheet)
                    .is_ok_and(|s| s.kind != crate::SheetKind::Sheet)
                {
                    let verb = verb.trim_end_matches(" in");
                    let kind = if self.doc_of(&sheet).is_ok() {
                        "document"
                    } else {
                        "page"
                    };
                    return vec![words(
                        &sheet,
                        format!("{verb} on the {kind} {}", name(&sheet)),
                        None,
                    )];
                }
                vec![words(
                    &sheet,
                    format!("{verb} {}", at(&sheet, cell)),
                    Some(cell),
                )]
            }
            Op::SetFilter {
                sheet,
                range: Some(range),
            } => vec![words(
                sheet,
                format!("Applied a filter to {}", at(sheet, *range)),
                Some(*range),
            )],
            Op::SetFilter { sheet, range: None } => {
                let range = sheet_obj(sheet).and_then(|o| o.filter.as_ref().map(|f| f.range));
                vec![words(
                    sheet,
                    format!("Removed the filter from {}", name(sheet)),
                    range,
                )]
            }
            Op::SetFilterCriteria {
                sheet,
                column,
                criteria,
            } => {
                let range = sheet_obj(sheet)
                    .and_then(|o| o.filter.as_ref().map(|f| f.range))
                    .map(|r| Range {
                        start_col: *column,
                        end_col: *column,
                        ..r
                    });
                let letter = column_name(*column);
                let text = if criteria.is_some() {
                    format!("Filtered column {letter} on {}", name(sheet))
                } else {
                    format!("Cleared the filter of column {letter} on {}", name(sheet))
                };
                vec![words(sheet, text, range)]
            }
            Op::RemoveTable { table }
            | Op::RenameTable { table, .. }
            | Op::ResizeTable { table, .. }
            | Op::SetTableStyle { table, .. }
            | Op::SetTableColumn { table, .. } => {
                let Some((sheet, table_name, range)) = self.table_of(table) else {
                    return vec![book("Changed a table")];
                };
                match op {
                    Op::RemoveTable { .. } => vec![words(
                        &sheet,
                        format!("Converted the table {table_name} to a range"),
                        Some(range),
                    )],
                    Op::RenameTable { name: new, .. } => vec![words(
                        &sheet,
                        format!("Renamed the table {table_name} to {}", clip(new)),
                        Some(range),
                    )],
                    Op::ResizeTable { range: new, .. } => vec![words(
                        &sheet,
                        format!("Resized the table {table_name} to {}", at(&sheet, *new)),
                        Some(around(range, *new)),
                    )],
                    Op::SetTableStyle { .. } => vec![words(
                        &sheet,
                        format!("Changed the style of the table {table_name}"),
                        Some(range),
                    )],
                    Op::SetTableColumn {
                        column,
                        name: new,
                        column_type,
                        ..
                    } => {
                        let header = one(range.start_row, range.start_col.saturating_add(*column));
                        let mut said = Vec::new();
                        if new.is_some() {
                            said.push(cells(
                                &sheet,
                                header,
                                Some(format!("Renamed a column of the table {table_name}")),
                            ));
                        }
                        if column_type.is_some() {
                            said.push(words(
                                &sheet,
                                format!("Changed the type of a column of the table {table_name}"),
                                Some(Range {
                                    start_col: header.start_col,
                                    end_col: header.start_col,
                                    ..range
                                }),
                            ));
                        }
                        said
                    }
                    _ => Vec::new(),
                }
            }
            Op::AddChart { sheet, anchor, .. } => vec![words(
                sheet,
                format!("Inserted a chart on {}", name(sheet)),
                Some(one(anchor.row, anchor.col)),
            )],
            Op::UpdateChart { chart, .. }
            | Op::MoveChart { chart, .. }
            | Op::RemoveChart { chart } => {
                let Some((sheet, place)) = self.chart_of(chart) else {
                    return vec![book("Changed a chart")];
                };
                let verb = match op {
                    Op::UpdateChart { .. } => "Changed",
                    Op::MoveChart { .. } => "Moved",
                    _ => "Deleted",
                };
                let mut touched = vec![Touched {
                    sheet: sheet.clone(),
                    range: Some(place),
                }];
                if let Op::MoveChart { anchor, .. } = op {
                    touched.push(Touched {
                        sheet: sheet.clone(),
                        range: Some(one(anchor.row, anchor.col)),
                    });
                }
                vec![Piece::Words {
                    sheet: Some(sheet.clone()),
                    text: format!("{verb} a chart on {}", name(&sheet)),
                    touched,
                }]
            }
            Op::Restore(restore) => self.restore_pieces(restore),
            Op::ReplaceWorkbook { .. } => vec![Piece::Restored {
                before: self.sheets.iter().map(|s| s.id.clone()).collect(),
            }],
        }
    }

    /// What a restore (undo) puts back, said.
    #[allow(clippy::too_many_lines)]
    fn restore_pieces(&self, restore: &Restore) -> Vec<Piece> {
        let name = |sheet: &str| self.name_of(sheet);
        let on = |sheet: &str, text: String| Piece::Words {
            sheet: Some(sheet.to_owned()),
            text,
            touched: vec![Touched {
                sheet: sheet.to_owned(),
                range: None,
            }],
        };
        let mut said = Vec::new();
        for id in &restore.drop {
            said.push(Piece::Words {
                sheet: Some(id.clone()),
                text: format!("Deleted the sheet {}", name(id)),
                touched: vec![Touched {
                    sheet: id.clone(),
                    range: Some(WHOLE),
                }],
            });
        }
        for put in &restore.put {
            let shown = put
                .parts
                .name
                .as_deref()
                .map_or_else(|| clip(&put.id), clip);
            said.push(Piece::Words {
                sheet: Some(put.id.clone()),
                text: format!("Inserted the sheet {shown}"),
                touched: vec![Touched {
                    sheet: put.id.clone(),
                    range: Some(WHOLE),
                }],
            });
        }
        for part in &restore.sheets {
            let sheet = part.sheet.as_str();
            let parts: &SheetParts = &part.parts;
            if parts.cells.is_some() {
                said.push(Piece::Cells {
                    sheet: sheet.to_owned(),
                    fallback: None,
                    area: None,
                });
            }
            let formats = regions_of(parts.formats.as_ref())
                .chain(regions_of(parts.horizontal.as_ref()))
                .chain(regions_of(parts.vertical.as_ref()));
            if let Some(range) = around_all(formats) {
                said.push(Piece::Formatted {
                    sheet: sheet.to_owned(),
                    range,
                });
            }
            if let Some(range) = around_all(regions_of(parts.validation.as_ref())) {
                said.push(Piece::Validation {
                    sheet: sheet.to_owned(),
                    range,
                });
            }
            if let Some(new) = &parts.name {
                said.push(on(
                    sheet,
                    format!("Renamed the sheet {} to {}", name(sheet), clip(new)),
                ));
            }
            if parts.color.is_some() {
                said.push(on(
                    sheet,
                    format!("Changed the color of the sheet {}", name(sheet)),
                ));
            }
            match parts.hidden {
                Some(true) => said.push(on(sheet, format!("Hid the sheet {}", name(sheet)))),
                Some(false) => said.push(on(sheet, format!("Unhid the sheet {}", name(sheet)))),
                None => {}
            }
            let others = [
                (parts.merges.is_some(), "merged cells"),
                (parts.rows.is_some(), "rows"),
                (parts.columns.is_some(), "columns"),
                (parts.page_layout.is_some(), "the page layout"),
                (parts.outlines.is_some(), "the outline"),
                (parts.links.is_some(), "links"),
                (parts.notes.is_some(), "notes"),
                (parts.comments.is_some(), "comments"),
                (parts.conditional_rules.is_some(), "conditional formatting"),
                (parts.filter.is_some(), "the filter"),
                (parts.tables.is_some(), "tables"),
                (parts.charts.is_some(), "charts"),
                (parts.drawings.is_some(), "drawings"),
                (parts.pivots.is_some(), "PivotTables"),
                (parts.slicers.is_some(), "slicers"),
                (parts.components.is_some(), "components"),
                (parts.page.is_some(), "the page"),
                (parts.doc.is_some(), "the document"),
            ];
            let kinds: Vec<&str> = others
                .iter()
                .filter(|(given, _)| *given)
                .map(|(_, kind)| *kind)
                .collect();
            if let Some((last, rest)) = kinds.split_last() {
                let list = if rest.is_empty() {
                    (*last).to_owned()
                } else {
                    format!("{} and {last}", rest.join(", "))
                };
                said.push(on(sheet, format!("Changed {list} on {}", name(sheet))));
            }
        }
        let book = |text: &str| Piece::Words {
            sheet: None,
            text: text.to_owned(),
            touched: Vec::new(),
        };
        if restore.order.is_some() && restore.drop.is_empty() && restore.put.is_empty() {
            said.push(book("Moved sheets"));
        }
        if restore.names.is_some() {
            said.push(book("Changed the defined names"));
        }
        if let Some(mode) = restore.calculation_mode {
            said.push(book(&format!("Set calculation to {}", mode_name(mode))));
        }
        said
    }

    /// A table's sheet, name and range, by its ID.
    fn table_of(&self, id: &str) -> Option<(String, String, Range)> {
        self.sheets.iter().find_map(|s| {
            s.objects
                .tables
                .iter()
                .find(|t| t.id == id)
                .map(|t| (s.id.clone(), clip(&t.name), t.range))
        })
    }

    /// A chart's sheet and the cell at its top left, by its ID.
    fn chart_of(&self, id: &str) -> Option<(String, Range)> {
        self.sheets.iter().find_map(|s| {
            s.objects
                .charts
                .iter()
                .find(|c| c.id == id)
                .map(|c| (s.id.clone(), one(c.anchor.row, c.anchor.col)))
        })
    }

    /// A comment's sheet and cell, by its ID or its thread's, and whether it is a thread.
    fn comment_of(&self, id: &str) -> Option<(String, Range, bool)> {
        self.sheets.iter().find_map(|s| {
            s.objects.comments.iter().find_map(|t| {
                let cell = one(t.row, t.col);
                if t.id == id {
                    Some((s.id.clone(), cell, true))
                } else if t.messages.iter().any(|m| m.id == id) {
                    Some((s.id.clone(), cell, false))
                } else {
                    None
                }
            })
        })
    }

    /// Says what one part of a change did, after it was applied, from what it reversed.
    #[allow(clippy::too_many_lines)]
    fn say(
        &self,
        said: &mut Vec<Said>,
        pieces: Vec<Piece>,
        applied: &Applied,
        names: &BTreeMap<String, String>,
        kept: &Kept,
    ) {
        let changes = part_changes(&applied.reverse);
        let sheet_name = |sheet: &str| {
            names
                .get(sheet)
                .cloned()
                .unwrap_or_else(|| self.name_of(sheet))
        };
        let words = |sheet: Option<&str>, text: String, touched: Vec<Touched>| Said {
            item: SummaryItem::Other {
                sheet: sheet.map(str::to_owned),
                sheet_name: sheet.map(sheet_name),
                text,
            },
            touched,
            group: None,
            cells: Vec::new(),
        };
        let mut listed: BTreeSet<String> = BTreeSet::new();
        for piece in pieces {
            let piece_kind = if matches!(piece, Piece::Validation { .. }) {
                Group::Validation
            } else {
                Group::Formats
            };
            match piece {
                Piece::Cells {
                    sheet, fallback, ..
                } => {
                    if listed.contains(&sheet) {
                        continue;
                    }
                    match changes.cells.get(&sheet).filter(|c| !c.is_empty()) {
                        Some(cells) => {
                            listed.insert(sheet.clone());
                            said.push(self.cells_said(
                                &sheet,
                                sheet_name(&sheet),
                                cells,
                                kept.get(&sheet),
                            ));
                        }
                        None => {
                            if let Some(text) = fallback
                                && changes.sheets.contains(&sheet)
                            {
                                listed.insert(sheet.clone());
                                said.push(words(
                                    Some(&sheet),
                                    text,
                                    vec![Touched {
                                        sheet: sheet.clone(),
                                        range: None,
                                    }],
                                ));
                            }
                        }
                    }
                }
                Piece::Words {
                    sheet,
                    text,
                    touched,
                } => said.push(words(sheet.as_deref(), text, touched)),
                Piece::Document { sheet, text } => {
                    let again = said.iter().any(|s| {
                        matches!(&s.item, SummaryItem::Other { sheet: Some(on), text: was, .. }
                            if *on == sheet && *was == text)
                    });
                    if !again {
                        let touched = vec![Touched {
                            sheet: sheet.clone(),
                            range: None,
                        }];
                        said.push(words(Some(&sheet), text, touched));
                    }
                }
                Piece::Formatted { sheet, range } | Piece::Validation { sheet, range } => {
                    let (group, differs) = if matches!(piece_kind, Group::Validation) {
                        (Group::Validation, changes.validation.contains(&sheet))
                    } else {
                        (Group::Formats, changes.formats.contains(&sheet))
                    };
                    if differs {
                        let text = group_text(group, &sheet_name(&sheet), range);
                        let mut words = words(
                            Some(&sheet),
                            text,
                            vec![Touched {
                                sheet: sheet.clone(),
                                range: Some(range),
                            }],
                        );
                        words.group = Some((group, range));
                        said.push(words);
                    }
                }
                Piece::NewSheet { id, from } => {
                    let new = self.name_of(&id);
                    let text = match from {
                        Some(from) => format!("Duplicated the sheet {from} as {new}"),
                        None => format!("Pasted the sheet {new}"),
                    };
                    said.push(words(
                        Some(&id),
                        text,
                        vec![Touched {
                            sheet: id.clone(),
                            range: Some(WHOLE),
                        }],
                    ));
                }
                Piece::Restored { before } => {
                    let mut touched: Vec<Touched> = Vec::new();
                    for id in before.iter().chain(self.sheets.iter().map(|s| &s.id)) {
                        let place = Touched {
                            sheet: id.clone(),
                            range: Some(WHOLE),
                        };
                        if !touched.contains(&place) {
                            touched.push(place);
                        }
                    }
                    said.push(words(None, "Restored a previous version".into(), touched));
                }
            }
        }
    }

    /// The cells of a sheet whose inputs changed, said: how many, around what, and the first
    /// [`MAX_CELLS`] before and after.
    fn cells_said(
        &self,
        sheet: &str,
        sheet_name: String,
        changes: &[(CellRef, Option<String>)],
        kept: Option<&BTreeMap<CellRef, (String, CellShown)>>,
    ) -> Said {
        let range = around_all(changes.iter().map(|(at, _)| one(at.row, at.col))).unwrap_or(WHOLE);
        let listed: Vec<&(CellRef, Option<String>)> = changes.iter().take(MAX_CELLS).collect();
        let cells = listed
            .iter()
            .map(|(at, before)| CellChange {
                address: at.to_a1(),
                before: self.shown_before(sheet, *at, before.as_deref(), kept),
                after: self.shown_now(sheet, *at),
            })
            .collect();
        Said {
            item: SummaryItem::Cells {
                sheet: sheet.to_owned(),
                sheet_name,
                range: range_a1(range),
                count: changes.len() as u64,
                cells,
            },
            touched: vec![Touched {
                sheet: sheet.to_owned(),
                range: Some(range),
            }],
            group: None,
            cells: listed.iter().map(|(at, _)| *at).collect(),
        }
    }

    /// What a cell held and showed before a change: as it was kept, when it was and held what
    /// the change put back; else its input, shown by the cell's format now (a formula, which
    /// cannot be worked out as it was, as written).
    fn shown_before(
        &self,
        sheet: &str,
        at: CellRef,
        input: Option<&str>,
        kept: Option<&BTreeMap<CellRef, (String, CellShown)>>,
    ) -> CellShown {
        let Some(input) = input else {
            return CellShown::default();
        };
        if let Some((was, shown)) = kept.and_then(|k| k.get(&at))
            && was == input
        {
            return shown.clone();
        }
        match self.sheet_index(sheet) {
            Ok(index) if !input.starts_with('=') => {
                let view = self.view(Place { sheet: index, at }, input);
                CellShown {
                    input: clip(&view.input),
                    display: clip(&view.display),
                }
            }
            _ => CellShown {
                input: clip(input),
                display: clip(input),
            },
        }
    }

    /// What a cell holds and shows now.
    fn shown_now(&self, sheet: &str, at: CellRef) -> CellShown {
        match self.cell(sheet, at.row, at.col) {
            Ok(Some(view)) => CellShown {
                input: clip(&view.input),
                display: clip(&view.display),
            },
            _ => CellShown::default(),
        }
    }
}

/// What the restores among a part's reverse put back, sheet by sheet.
fn part_changes(reverse: &[Op]) -> PartChanges {
    let mut changes = PartChanges::default();
    for op in reverse {
        let Op::Restore(restore) = op else {
            continue;
        };
        for id in &restore.drop {
            changes.sheets.insert(id.clone());
        }
        for put in &restore.put {
            changes.sheets.insert(put.id.clone());
        }
        for part in &restore.sheets {
            let sheet = &part.sheet;
            let parts = &part.parts;
            changes.sheets.insert(sheet.clone());
            if let Some(cells) = &parts.cells {
                changes
                    .cells
                    .entry(sheet.clone())
                    .or_default()
                    .extend(cells.iter().map(|c| {
                        (
                            CellRef {
                                row: c.row,
                                col: c.col,
                            },
                            c.input.clone(),
                        )
                    }));
            }
            if parts.formats.is_some() || parts.horizontal.is_some() || parts.vertical.is_some() {
                changes.formats.insert(sheet.clone());
            }
            if parts.validation.is_some() {
                changes.validation.insert(sheet.clone());
            }
        }
    }
    for cells in changes.cells.values_mut() {
        cells.sort_by_key(|(at, _)| *at);
    }
    changes
}

/// The things said, with those that read better as one made one: a sheet's formats around all
/// of them, its validation likewise, its cells together, and the same words once.
fn merged(said: Vec<Said>) -> Vec<Said> {
    let mut out: Vec<Said> = Vec::new();
    for next in said {
        if let Some((group, range)) = next.group {
            let sheet = touched_sheet(&next);
            if let Some(first) = out
                .iter_mut()
                .find(|s| s.group.is_some_and(|(g, _)| g == group) && touched_sheet(s) == sheet)
            {
                let (_, was) = first.group.expect("a group");
                let range = around(was, range);
                first.group = Some((group, range));
                first.touched = vec![Touched {
                    sheet: sheet.clone(),
                    range: Some(range),
                }];
                if let SummaryItem::Other {
                    text, sheet_name, ..
                } = &mut first.item
                {
                    *text = group_text(group, sheet_name.as_deref().unwrap_or(&sheet), range);
                }
                continue;
            }
            out.push(next);
            continue;
        }
        if let SummaryItem::Cells { sheet, .. } = &next.item {
            let sheet = sheet.clone();
            if let Some(first) = out.iter_mut().find(
                |s| matches!(&s.item, SummaryItem::Cells { sheet: other, .. } if *other == sheet),
            ) {
                join_cells(first, next);
                continue;
            }
            out.push(next);
            continue;
        }
        if out.iter().any(|s| s.item == next.item) {
            continue;
        }
        out.push(next);
    }
    out
}

fn touched_sheet(said: &Said) -> String {
    said.touched
        .first()
        .map(|t| t.sheet.clone())
        .unwrap_or_default()
}

fn group_text(group: Group, sheet_name: &str, range: Range) -> String {
    match group {
        Group::Formats => format!("Formatted {sheet_name} {}", range_a1(range)),
        Group::Validation => format!(
            "Changed data validation in {sheet_name} {}",
            range_a1(range)
        ),
    }
}

/// Two items of one sheet's cells as one: counted together, around both, the first cells of
/// both in reading order (a cell in both before as the first had it, after as the second).
fn join_cells(first: &mut Said, next: Said) {
    let (
        SummaryItem::Cells {
            range,
            count,
            cells,
            ..
        },
        SummaryItem::Cells {
            count: more,
            cells: others,
            ..
        },
    ) = (&mut first.item, next.item)
    else {
        return;
    };
    let mut places: Vec<(CellRef, CellChange)> =
        first.cells.iter().copied().zip(cells.drain(..)).collect();
    for (at, change) in next.cells.into_iter().zip(others) {
        match places.iter_mut().find(|(place, _)| *place == at) {
            Some((_, was)) => was.after = change.after,
            None => places.push((at, change)),
        }
    }
    places.sort_by_key(|(at, _)| *at);
    places.truncate(MAX_CELLS);
    first.cells = places.iter().map(|(at, _)| *at).collect();
    *cells = places.into_iter().map(|(_, change)| change).collect();
    *count += more;
    let joined = match (
        first.touched.first().and_then(|t| t.range),
        next.touched.first().and_then(|t| t.range),
    ) {
        (Some(a), Some(b)) => around(a, b),
        (a, b) => a.or(b).unwrap_or(WHOLE),
    };
    *range = range_a1(joined);
    if let Some(place) = first.touched.first_mut() {
        place.range = Some(joined);
    }
}
