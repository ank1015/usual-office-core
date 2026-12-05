//! Version 12 follows Excel's printing: a sheet's print titles, header and footer and page
//! order. Gridlines and frozen rows are no longer printed by default: a sheet that does not
//! say otherwise prints neither (an earlier file's stored choice is kept as it was).

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
