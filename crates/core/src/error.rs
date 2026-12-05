//! Why the engine refused something.

use std::fmt;

/// Why an operation, or a file, was refused. A refused operation changes nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// No sheet has this ID.
    UnknownSheet(String),
    /// A sheet has this ID already.
    DuplicateSheetId(String),
    /// A sheet has this name already. Names are compared without case, as Excel does.
    DuplicateSheetName(String),
    /// A sheet's ID is empty or too long.
    InvalidSheetId(String),
    /// A sheet's name is not one Excel would take: why is said.
    InvalidSheetName { name: String, reason: &'static str },
    /// A workbook keeps at least one visible sheet.
    LastVisibleSheet,
    /// A format property or border is not valid.
    InvalidFormat(&'static str),
    /// The change would partly overlap an existing merge, or set a covered cell's input.
    InvalidMerge,
    /// An operation's range, size, or position is outside its allowed bounds.
    Bounds(&'static str),
    /// The cell is past the sheet's last row or column.
    OutOfBounds { row: u32, col: u32 },
    /// Inserting would push cells that hold something past the sheet's last row or column.
    CellsOffSheet,
    /// Not an address such as `B3`.
    InvalidAddress(String),
    /// A cell's input is longer than a cell holds.
    InputTooLong { len: usize },
    /// The file is not a workbook, or is broken: what is wrong is said.
    InvalidFile(String),
    /// The file was written by a newer version of the app than this one.
    NewerFile { version: u32 },
    /// An object's ID (a comment's, table's or chart's) is empty or too long.
    InvalidId(String),
    /// An object of this kind (`comment`, `table`, `chart`) has the ID already.
    DuplicateId { kind: &'static str, id: String },
    /// No object of this kind (`comment`, `table`, `chart`) has the ID.
    UnknownObject { kind: &'static str, id: String },
    /// A link's URL is not one a cell can open: why is said.
    InvalidLink(&'static str),
    /// A comment's author, text or time is not valid: why is said.
    InvalidComment(&'static str),
    /// A note is empty or too long.
    InvalidNote(&'static str),
    /// A filter, its criteria or a sort is not valid: why is said.
    InvalidFilter(&'static str),
    /// The sheet has no filter.
    NoFilter,
    /// A table, its range or its columns are not valid, or a change would split one: why is said.
    InvalidTable(&'static str),
    /// A table has this name already. Names are compared without case.
    DuplicateTableName(String),
    /// A table's name is not one a formula could refer to: why is said.
    InvalidTableName { name: String, reason: &'static str },
    /// A workbook name or its definition violates a name rule.
    InvalidDefinedName(&'static str),
    /// A defined name or table already uses this name.
    DuplicateDefinedName(String),
    /// A Data tab transformation or rule is invalid.
    InvalidData(&'static str),
    /// A direct edit failed a blocking worksheet validation rule.
    DataValidationFailed,
    /// A chart's spec, anchor or size is not valid: why is said.
    InvalidChart(&'static str),
    /// A component's title, placement, HTML, libraries or fallback is not valid: why is said.
    InvalidComponent(&'static str),
    /// An operation on cells, rows, columns or what sits on them names a tab with none: the
    /// tab's name.
    NotAGrid(String),
    /// A page's content is set on a tab that is not a page: the tab's name.
    NotAPage(String),
    /// A page's HTML is not valid: why is said.
    InvalidPage(&'static str),
    /// No element of the page has the ID.
    UnknownElement(String),
    /// A document's content is read or edited on a tab that is not a document: the tab's name.
    NotADoc(String),
    /// No paragraph of the document has the ID.
    UnknownParagraph(String),
    /// An offset in a paragraph's text (UTF-16 code units) is past its end, or between the two
    /// halves of one of its characters: the paragraph, the offset, and its text's length.
    InvalidOffset {
        paragraph: String,
        at: u32,
        len: u32,
    },
    /// A document has no style of this name.
    UnknownStyle(String),
    /// A document, a paragraph or text is not valid: why is said.
    InvalidDoc(String),
    /// A file read as a Word document (.docx) is not one this reads: why is said.
    InvalidDocx(String),
    /// A site that pages may not be allowed to reach: it, and why.
    InvalidDomain(String, &'static str),
    /// What undo would put back does not fit the workbook as it is: why is said.
    InvalidRestore(&'static str),
    /// A change's envelope is not valid: why is said.
    InvalidEnvelope(&'static str),
}

impl Error {
    /// A short name for the kind of error, which does not change between versions.
    pub fn code(&self) -> &'static str {
        match self {
            Self::UnknownSheet(_) => "unknown_sheet",
            Self::DuplicateSheetId(_) => "duplicate_sheet_id",
            Self::DuplicateSheetName(_) => "duplicate_sheet_name",
            Self::InvalidSheetId(_) => "invalid_sheet_id",
            Self::InvalidSheetName { .. } => "invalid_sheet_name",
            Self::LastVisibleSheet => "last_visible_sheet",
            Self::InvalidFormat(_) => "invalid_format",
            Self::InvalidMerge => "invalid_merge",
            Self::Bounds(_) | Self::OutOfBounds { .. } => "out_of_bounds",
            Self::CellsOffSheet => "cells_off_sheet",
            Self::InvalidAddress(_) => "invalid_address",
            Self::InputTooLong { .. } => "input_too_long",
            Self::InvalidFile(_) => "invalid_file",
            Self::NewerFile { .. } => "newer_file",
            Self::InvalidId(_) => "invalid_id",
            Self::DuplicateId { .. } => "duplicate_id",
            Self::UnknownObject { .. } => "unknown_object",
            Self::InvalidLink(_) => "invalid_link",
            Self::InvalidComment(_) => "invalid_comment",
            Self::InvalidNote(_) => "invalid_note",
            Self::InvalidFilter(_) => "invalid_filter",
            Self::NoFilter => "no_filter",
            Self::InvalidTable(_) => "invalid_table",
            Self::DuplicateTableName(_) => "duplicate_table_name",
            Self::InvalidTableName { .. } => "invalid_table_name",
            Self::InvalidDefinedName(_) => "invalid_defined_name",
            Self::DuplicateDefinedName(_) => "duplicate_defined_name",
            Self::InvalidData(_) => "invalid_data",
            Self::DataValidationFailed => "data_validation_failed",
            Self::InvalidChart(_) => "invalid_chart",
            Self::InvalidComponent(_) => "invalid_component",
            Self::NotAGrid(_) => "not_a_grid",
            Self::NotAPage(_) => "not_a_page",
            Self::InvalidPage(_) => "invalid_page",
            Self::UnknownElement(_) => "unknown_element",
            Self::NotADoc(_) => "not_a_doc",
            Self::UnknownParagraph(_) => "unknown_paragraph",
            Self::InvalidOffset { .. } => "invalid_offset",
            Self::UnknownStyle(_) => "unknown_style",
            Self::InvalidDoc(_) => "invalid_doc",
            Self::InvalidDocx(_) => "invalid_docx",
            Self::InvalidDomain(..) => "invalid_domain",
            Self::InvalidRestore(_) => "invalid_restore",
            Self::InvalidEnvelope(_) => "invalid_envelope",
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownSheet(id) => write!(f, "no sheet has the ID {id:?}"),
            Self::DuplicateSheetId(id) => write!(f, "a sheet has the ID {id:?} already"),
            Self::DuplicateSheetName(name) => write!(f, "a sheet is named {name:?} already"),
            Self::InvalidSheetId(id) => {
                write!(f, "{id:?} is not a sheet ID: one is 1 to 64 characters")
            }
            Self::InvalidSheetName { name, reason } => {
                write!(f, "{name:?} is not a sheet name: {reason}")
            }
            Self::LastVisibleSheet => write!(f, "a workbook keeps at least one visible sheet"),
            Self::NotAGrid(name) => write!(f, "{name:?} has no cells: it is not a sheet"),
            Self::NotAPage(name) => write!(f, "{name:?} is not an HTML page"),
            Self::UnknownElement(id) => write!(f, "no element of the page has the ID {id:?}"),
            Self::InvalidDomain(domain, why) => write!(f, "{domain:?} cannot be allowed: {why}"),
            Self::NotADoc(name) => write!(f, "{name:?} is not a document"),
            Self::UnknownParagraph(id) => {
                write!(f, "no paragraph of the document has the ID {id:?}")
            }
            Self::InvalidOffset { paragraph, at, len } if at > len => write!(
                f,
                "offset {at} is past the end of the paragraph {paragraph:?}, whose text is {len} long"
            ),
            Self::InvalidOffset { paragraph, at, .. } => write!(
                f,
                "offset {at} of the paragraph {paragraph:?} is inside a character (between the two halves of a pair of UTF-16 code units)"
            ),
            Self::UnknownStyle(name) => write!(
                f,
                "a document has no style {name:?}: its styles are Normal, No Spacing, Heading 1 to Heading 6, Title, Subtitle, Quote, Header, Footer and Hyperlink"
            ),
            Self::InvalidDoc(why) => f.write_str(why),
            Self::InvalidDocx(why) => write!(f, "not a Word document (.docx) this opens: {why}"),
            Self::InvalidFormat(why)
            | Self::Bounds(why)
            | Self::InvalidLink(why)
            | Self::InvalidNote(why)
            | Self::InvalidComment(why)
            | Self::InvalidFilter(why)
            | Self::InvalidTable(why)
            | Self::InvalidDefinedName(why)
            | Self::InvalidData(why)
            | Self::InvalidChart(why)
            | Self::InvalidComponent(why)
            | Self::InvalidPage(why)
            | Self::InvalidRestore(why)
            | Self::InvalidEnvelope(why) => f.write_str(why),
            Self::DataValidationFailed => {
                f.write_str("the cell input does not satisfy its validation rule")
            }
            Self::InvalidMerge => {
                f.write_str("the operation would change only part of a merged cell")
            }
            // Excel's own words.
            Self::CellsOffSheet => f.write_str(
                "To prevent possible loss of data, nonblank cells can't be shifted off of the \
                 worksheet. Select another cell to insert new cells or delete all data from the \
                 end of your worksheet.",
            ),
            Self::OutOfBounds { row, col } => write!(
                f,
                "row {row}, column {col} is outside the engine limits of {} rows and {} columns",
                crate::MAX_ROWS,
                crate::MAX_COLS
            ),
            Self::InvalidAddress(address) => {
                write!(f, "{address:?} is not a cell address such as B3")
            }
            Self::InputTooLong { len } => write!(
                f,
                "the input is {len} characters, and a cell holds {}",
                crate::MAX_INPUT_LEN
            ),
            Self::InvalidFile(why) => write!(f, "not a workbook file: {why}"),
            Self::NewerFile { version } => write!(
                f,
                "the file is of version {version}, written by a newer app: this one reads up to {}",
                crate::file::LATEST
            ),
            Self::InvalidId(id) => write!(f, "{id:?} is not an ID: one is 1 to 256 characters"),
            Self::DuplicateId { kind, id } => write!(f, "a {kind} has the ID {id:?} already"),
            Self::UnknownObject { kind, id } => write!(f, "no {kind} has the ID {id:?}"),
            Self::NoFilter => f.write_str("the sheet has no filter"),
            Self::DuplicateDefinedName(name) => write!(f, "the name {name:?} is already used"),
            Self::DuplicateTableName(name) => write!(f, "a table is named {name:?} already"),
            Self::InvalidTableName { name, reason } => {
                write!(f, "{name:?} is not a table name: {reason}")
            }
        }
    }
}

impl std::error::Error for Error {}
