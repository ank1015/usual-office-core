//! Version 5 keeps a filter's date conditions counted from today (date is today, before
//! yesterday, in the past week…). Everything else is written as in version 4.
//!
//! It is a new version because an app that reads only version 4 must refuse a file with them
//! (as newer) instead of failing to read it. A version 3 or 4 file that holds one is refused.

use super::v3::{self, Charts};
use crate::objects::{Condition, Objects};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}

/// The workbook of a version 3 or 4 file, which cannot hold relative date conditions.
pub(super) fn without_relative_dates(workbook: Workbook, version: u32) -> Result<Workbook, Error> {
    if workbook
        .sheets
        .iter()
        .any(|sheet| has_relative_dates(&sheet.objects))
    {
        return Err(Error::InvalidFile(format!(
            "a version {version} file cannot hold date conditions counted from today"
        )));
    }
    Ok(workbook)
}

fn has_relative_dates(objects: &Objects) -> bool {
    objects.filter.as_ref().is_some_and(|filter| {
        filter.criteria.iter().any(|column| {
            matches!(
                column.criteria.condition,
                Some(
                    Condition::DateIsRelative { .. }
                        | Condition::DateIsBeforeRelative { .. }
                        | Condition::DateIsAfterRelative { .. }
                )
            )
        })
    })
}
