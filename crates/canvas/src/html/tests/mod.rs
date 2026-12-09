//! HTML parser Chromium parity, html5lib compliance, and core element editing tests.

#![allow(
    clippy::many_single_char_names,
    clippy::too_many_lines,
    clippy::needless_pass_by_value,
    clippy::cast_possible_wrap,
    clippy::cloned_ref_to_slice_refs
)]

mod html5lib;
mod ops;
mod parity;
