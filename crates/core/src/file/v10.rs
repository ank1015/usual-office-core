//! Version 10 follows Excel more closely: conditional formatting's Stop If True, cell value,
//! date, error and averaging rules and its scale, bar and icon thresholds; validation's Any
//! value, Information alerts and in-cell dropdown; names scoped to a sheet; custom margins and
//! fitting to pages. A picture's bytes are written as base64 (earlier versions wrote a list of
//! numbers, which still reads).

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
