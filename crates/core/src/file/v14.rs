//! Version 14 has every sheet at Excel's size, 1,048,576 rows by 16,384 columns (an earlier
//! file's smaller size is read as Excel's, which holds all it did), and writes a run of rows or
//! columns with the same height, width or hiding as one entry, from `row` (or `col`) to `end`.

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
