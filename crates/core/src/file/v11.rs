//! Version 11 adds a defined name's anchor, the cell its relative references are written
//! from, and names that start with a backslash.

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
