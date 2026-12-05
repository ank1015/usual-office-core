//! The engine of Usual Office: its documents, the operations that change them, and the file
//! they are kept in. It knows nothing of browsers: the `usual-wasm` crate puts it behind
//! wasm-bindgen, and the web app calls that.
//!
//! A document is changed only by applying an operation to it ([`Op`] for a workbook). Nothing
//! else mutates one, so what a person does in the app, what an agent does through the API, and
//! what a test does are the same calls.

pub mod border;
pub mod cell;
pub mod data;
mod doc;
mod envelope;
mod error;
pub mod file;
pub mod format;
mod formula;
mod header_codes;
pub mod history;
mod home;
mod insert;
pub mod layout;
pub mod numfmt;
mod objects;
mod ooxml;
pub mod op;
mod page;
mod page_layout;
pub mod range;
mod read;
mod restore;
mod reverse;
#[cfg(feature = "schema")]
pub mod schema;
mod sheet;
mod structure;
mod transform;
#[cfg(feature = "verify-reverse")]
mod verify;
pub mod workbook;

pub use border::{
    Border, BorderEdge, BorderLines, BorderPatch, BorderRegion, BorderRegions, BorderStyle,
};
pub use cell::{CellRef, FormulaError, MAX_COLS, MAX_INPUT_LEN, MAX_ROWS, Value};
pub use data::*;
pub use doc::{
    Doc, DocAfter, DocBlock, DocBody, DocBorder, DocBorderStyle, DocCell, DocCellChanges,
    DocColumns, DocMargins, DocNote, DocObject, DocPage, DocPageChanges, DocPart, DocPictureSize,
    DocPlace, DocRange, DocRow, DocStyle, DocTable, DocTableChanges, DocTableStyle, DocxLeftOut,
    DocxRead, LETTER, MarkChanges, Marks, NoteKind, NumberingFormat, Paragraph, ParagraphAlign,
    ParagraphChanges, ParagraphList, Run, SheetTable, SheetTableChanges, SplitCellIds, Suggestion,
    TextScript, Toc, TocEntry, doc_from_docx, doc_styles,
};
pub use envelope::{Author, ENGINE_VERSION, Envelope};
pub use error::Error;
pub use format::{
    Baseline, CellFormat, Change, FormatPatch, FormatRegion, FormattedCell, HorizontalAlign,
    NumberFormat, NumberFormatKind, Rotation, StackedRotation, VerticalAlign, Wrap,
};
pub use formula::translate_formula;
pub use formula::{
    CalculationMode, Clock, DefinedName, FunctionCategory, FunctionInfo, function_catalog,
};
pub use header_codes::{HeaderFooterRun, HeaderFooterRuns, RunScript, RunUnderline};
pub use history::{CellChange, CellShown, Summarized, Summary, SummaryItem, Touched};
pub use home::*;
pub use insert::*;
pub use layout::{AxisRun, AxisSpan, AxisState, ColumnLayout, RowLayout, SheetLayout};
pub use objects::{
    AxisOptions, CellLink, Chart, ChartAnchor, ChartData, ChartKind, ChartSeries, ChartSpec,
    ColorFilter, ColorTarget, ColumnFilter, ColumnType, Comment, CommentAnchor, CommentThread,
    Condition, DataLabels, DataRange, DataSortKey, DataSortOptions, DataSortOrder, DropdownOption,
    Filter, FilterCriteria, Gridlines, LabelPosition, LegendPosition, PieLabel, PointShape,
    RelativeDate, SeriesData, SeriesKind, SortKey, Stacking, Table, TableColumn, TableColumnView,
    TableStyle, TableView, Trendline, TrendlineKind, is_valid_object_id,
};
pub use op::{DeleteShift, InsertShift, MergeHow, Op};
pub use page::{MAX_ALLOWED_DOMAINS, MAX_PAGE_HTML_BYTES, Page, StyleChanges};
pub use page_layout::*;
pub use range::{Range, Region};
pub use read::{
    CellRead, MAX_READ_CELLS, NameSummary, ObjectSummary, RangeRead, SheetSummary, TableSummary,
    parse_range, range_a1,
};
pub use restore::{
    CellInput, CellText, ListRestore, RegionsRestore, Restore, SheetParts, SheetPut, SheetRestore,
};
pub use reverse::{Applied, Changed, SheetChange};
pub use workbook::{CellView, SheetInfo, SheetKind, Workbook};
