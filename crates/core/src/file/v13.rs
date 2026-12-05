//! Version 13 adds, for the Insert tab: a drawing's rotation, its flips and its locked aspect
//! ratio; a pivot table's Show Values As and custom names for its values, and the order of its
//! rows (by label or by a value, ascending or descending); slicers on a table.

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
