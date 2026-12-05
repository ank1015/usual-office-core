//! Version 16 adds a `PivotTable`'s value filters (`valueFilters`): Excel's Value Filters on its
//! row and column fields.

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
