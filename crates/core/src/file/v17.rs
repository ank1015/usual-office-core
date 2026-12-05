//! Version 17 adds tabs of another kind than a sheet (decision 0020): a tab's `kind`, written
//! only when it is not a sheet, and a page's content (`page`). A tab of another kind holds no
//! cells: what a sheet holds is empty in it.

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
