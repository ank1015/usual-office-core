//! Version 4 keeps more of a chart's look, as Sheets' Customize tab sets it: the chart's font
//! and border, its axes' options (ends, log scale, the labels' format, order, gridlines and
//! ticks), its series' lines, points, data labels and trendlines, and a pie's slice labels and
//! hole. These are new fields of a chart's spec, left out of the file when they are as a version
//! 3 chart has them; everything else is written as in version 3.
//!
//! It is a new version, not version 3 with optional fields, because an app that reads only
//! version 3 must refuse a file with them (as newer) instead of failing to read it, or, if it
//! read it, dropping them when it saves.

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
