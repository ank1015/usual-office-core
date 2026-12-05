//! Version 18 adds the sites a workbook's pages may reach (decision 0023): `allowedDomains`,
//! written only when there is one.

use super::v3::{self, Charts};
use crate::{Error, Workbook};

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    v3::read_sheets(json, Charts::V4)
}
