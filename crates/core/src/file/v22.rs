//! Version 22 stores document comment ranges and suggested text and paragraph breaks.
use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) use v3::FileRef;

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
