//! Document table styles and colour validation.

use serde::{Deserialize, Serialize};

use crate::Error;

pub use usual_base::Change;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum VerticalAlign {
    Top,
    Middle,
    Bottom,
}

pub(crate) fn normalize_color(color: &mut str) -> Result<(), Error> {
    usual_base::color::normalize_color(color)
        .map_err(|_| Error::InvalidFormat("a colour must be written as #rrggbb"))
}

pub(crate) fn valid_color(color: &str) -> bool {
    usual_base::color::valid_color(color)
}
