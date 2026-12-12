//! The local spreadsheet engine. All workbook edits are operations.
#![recursion_limit = "1024"]
#![cfg_attr(
    not(all(feature = "views", feature = "files", feature = "json-snapshots")),
    allow(dead_code)
)]

pub mod border;
pub mod cell;
mod cell_store;
mod checkpoint;
pub mod data;
mod data_links;
mod error;
#[cfg(feature = "json-snapshots")]
pub mod file;
pub mod format;
mod formula;
mod header_codes;
#[cfg(feature = "views")]
pub mod history;
mod home;
mod insert;
pub mod layout;
pub mod numfmt;
mod objects;
pub mod op;
mod page_layout;
mod protection;
pub mod range;
pub use protection::{Access, AllowedAction, EditRange, PasswordHash, Protection};
#[cfg(feature = "views")]
mod cell_reads;
#[cfg(feature = "views")]
mod read;
mod restore;
mod reverse;
#[cfg(feature = "schema")]
pub mod schema;
mod sheet;
pub mod sheets;
mod structure;
mod style_table;
mod tab;
#[cfg(feature = "verify-reverse")]
mod verify;
#[cfg(feature = "files")]
pub mod xlsx;

pub use border::{
    Border, BorderEdge, BorderLines, BorderPatch, BorderRegion, BorderRegions, BorderStyle,
};
pub use cell::{CellRef, FormulaError, MAX_COLS, MAX_INPUT_LEN, MAX_ROWS, Value};
#[cfg(feature = "views")]
pub use cell_reads::RecalcChanges;
pub use data::*;
pub use data_links::{
    DataLink, DataLinkUse, LINK_NAME_PREFIX, LinkAddress, LinkArea, LinkCell, LinkCellRef,
    LinkColumn, LinkError, LinkParagraph, LinkPlace, LinkReference, LinkScalar, LinkSource,
    LinkValue, is_link_name,
};
pub use error::Error;
pub use format::{
    Baseline, CellFormat, Change, FillPattern, FormatPatch, FormatRegion, FormattedCell,
    GradientFill, GradientKind, GradientStop, HorizontalAlign, NumberFormat, NumberFormatKind,
    PatternStyle, Rotation, StackedRotation, VerticalAlign, Wrap,
};
pub use formula::{
    CalculationMode, Clock, DefinedName, FunctionCategory, FunctionInfo, function_catalog,
};
pub use formula::{translate_formula, transpose_formula};
pub use header_codes::{HeaderFooterRun, HeaderFooterRuns, RunScript, RunUnderline};
#[cfg(feature = "views")]
pub use history::{CellChange, CellShown, Summarized, Summary, SummaryItem, Touched};
pub use home::*;
pub use insert::*;
pub use layout::{
    AxisRun, AxisSpan, AxisState, ColumnLayout, RowLayout, SheetLayout, WorksheetView,
};
pub use objects::{
    AxisOptions, CellLink, Chart, ChartAnchor, ChartAppearance, ChartAxisAppearance, ChartData,
    ChartKind, ChartSeries, ChartSpec, ChartTextStyle, ChartTickPosition, ChartTitlePosition,
    ColorFilter, ColorTarget, ColumnFilter, ColumnType, Comment, CommentThread, Condition,
    DataLabels, DataRange, DataSortKey, DataSortOptions, DataSortOrder, DropdownOption, Filter,
    FilterCriteria, Gridlines, LabelPosition, LegendPosition, PieLabel, PointShape, RelativeDate,
    SeriesData, SeriesKind, SortKey, Stacking, Table, TableColumn, TableColumnView, TableStyle,
    TableView, Trendline, TrendlineKind,
};
pub use op::{DeleteShift, InsertShift, MergeHow, Op};
pub use page_layout::*;
pub use range::{Range, Region, parse_range, range_a1};
#[cfg(feature = "views")]
pub use read::{
    CellRead, CircularReference, MAX_READ_CELLS, NameSummary, ObjectSummary, RangeRead,
    SheetSummary, SpillRange, TableSummary,
};
pub use restore::{
    CellInput, CellText, ListRestore, RegionsRestore, Restore, SheetParts, SheetPut, SheetRestore,
};
pub use reverse::{Applied, Changed, SheetChange};
pub use sheets::{CellView, SheetInfo, Sheets};
