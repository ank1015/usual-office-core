//! Why the engine refused something.

use std::fmt;

/// Why an operation, or a file, was refused. A refused operation changes nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    SheetProtected,
    WorkbookProtected,
    ProtectionPassword,
    /// A local edit supplied a non-finite formula clock.
    InvalidClock,
    /// No sheet has this ID.
    UnknownSheet(String),
    /// A sheet has this ID already.
    DuplicateSheetId(String),
    /// A sheet has this name already. Names are compared without case, as Excel does.
    DuplicateSheetName(String),
    /// A sheet's ID is empty or too long.
    InvalidSheetId(String),
    /// A sheet's name is not one Excel would take: why is said.
    InvalidSheetName {
        name: String,
        reason: &'static str,
    },
    /// A workbook keeps at least one visible sheet.
    LastVisibleSheet,
    /// A format property or border is not valid.
    InvalidFormat(&'static str),
    /// The change would partly overlap an existing merge, or set a covered cell's input.
    InvalidMerge,
    /// An operation's range, size, or position is outside its allowed bounds.
    Bounds(&'static str),
    /// The cell is past the sheet's last row or column.
    OutOfBounds {
        row: u32,
        col: u32,
    },
    /// Inserting would push cells that hold something past the sheet's last row or column.
    CellsOffSheet,
    /// Not an address such as `B3`.
    InvalidAddress(String),
    /// A cell's input is longer than a cell holds.
    InputTooLong {
        len: usize,
    },
    /// The file is not a workbook, or is broken: what is wrong is said.
    InvalidFile(String),
    /// The file was written by a newer version of the app than this one.
    NewerFile {
        version: u32,
    },
    /// An object's ID (a comment's, table's or chart's) is empty or too long.
    InvalidId(String),
    /// An object of this kind (`comment`, `table`, `chart`) has the ID already.
    DuplicateId {
        kind: &'static str,
        id: String,
    },
    /// No object of this kind (`comment`, `table`, `chart`) has the ID.
    UnknownObject {
        kind: &'static str,
        id: String,
    },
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
    InvalidTableName {
        name: String,
        reason: &'static str,
    },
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
    /// What undo would put back does not fit the workbook as it is: why is said.
    InvalidRestore(&'static str),
}

impl Error {
    /// A short name for the kind of error, which does not change between versions.
    pub fn code(&self) -> &'static str {
        match self {
            Self::SheetProtected => "sheet_protected",
            Self::WorkbookProtected => "workbook_protected",
            Self::ProtectionPassword => "protection_password",
            Self::UnknownSheet(_) => "unknown_sheet",
            Self::DuplicateSheetId(_) => "duplicate_sheet_id",
            Self::DuplicateSheetName(_) => "duplicate_sheet_name",
            Self::InvalidSheetId(_) => "invalid_sheet_id",
            Self::InvalidSheetName { .. } => "invalid_sheet_name",
            Self::LastVisibleSheet => "last_visible_sheet",
            Self::InvalidClock => "invalid_clock",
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
            Self::InvalidRestore(_) => "invalid_restore",
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SheetProtected => f.write_str(
                "This sheet is protected. Some parts may be view-only and can't be changed.",
            ),
            Self::WorkbookProtected => f.write_str("The workbook structure is protected."),
            Self::ProtectionPassword => f.write_str("The password is incorrect."),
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
            Self::InvalidClock => f.write_str("the formula clock must be finite"),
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
            | Self::InvalidRestore(why) => f.write_str(why),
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
                crate::file::VERSION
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

impl From<Error> for usual_base::Error {
    fn from(err: Error) -> Self {
        Self::new(err.code(), err.to_string())
    }
}
