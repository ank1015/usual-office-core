//! Version 19 adds comments on a page's elements (decision 0024): a page tab's `comments`, each
//! thread with its `element`.

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
