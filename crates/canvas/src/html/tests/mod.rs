//! Tests across the module: Chromium parity of the parser over the corpus, round trips, and the
//! operations' reverses.

#![allow(
    clippy::many_single_char_names,
    clippy::too_many_lines,
    clippy::needless_pass_by_value
)]

mod ops;
mod parity;
mod roundtrip;
