//! Tests across the module: Chromium parity of the parser over the corpus, round trips, and the
//! operations' reverses.

#![allow(
    clippy::many_single_char_names,
    clippy::too_many_lines,
    clippy::needless_pass_by_value,
    clippy::cast_possible_wrap,
    clippy::cloned_ref_to_slice_refs
)]

mod components;
mod html5lib;
mod ops;
mod parity;
mod reads;
mod review;
mod roundtrip;
mod stream;
mod undo;
