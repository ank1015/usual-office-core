//! Version 20 adds documents (decision 0029): a tab's `kind` of `doc`, and its content (`doc`):
//! its page, and its paragraphs of runs of text. Written only when a workbook has a document.

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
