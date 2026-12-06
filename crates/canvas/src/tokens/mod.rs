//! Design tokens and themes (spec/canvas/tokens.md).
//!
//! A tab's tokens and themes are a [`Tokens`]. Operations ([`TokenOp`]) change it through
//! [`apply`], which returns the exact reverse, the change records, and any rename the canvas must
//! carry through frame sources and component definitions ([`Rewrite`]). The token block of a
//! frame's render form, the exports and the reads are methods on [`Tokens`].

#![allow(clippy::missing_errors_doc)] // every error is an `Error` with its code

mod css;
mod error;
mod model;
mod ops;
mod rename;
#[cfg(test)]
mod tests;
mod tree;
#[cfg(test)]
mod tree_tests;

pub use css::{MAX_ISSUES, names_used, text_uses};
pub use error::{Code, Error};
pub use model::{
    DEFAULT_THEME, MAX_DESCRIPTION, MAX_NAME, MAX_THEMES, MAX_TOKENS, MAX_VALUE, Stamp, Theme,
    Token, TokenKind, TokenValue, Tokens, alias_of, glob_matches, is_id, is_theme_name,
    is_token_name, normalize_name, normalize_value, referenced_names,
};
pub use ops::{Applied, Change, ThemePlace, ThemeWrite, TokenOp, TokenRestore, apply};
pub use rename::{Rewrite, rename_theme_attrs, rename_token_refs};
pub use tree::{
    HardcodedValue, THEME_ATTRIBUTE, ThemeSet, frame_theme, hardcoded_token_values, set_theme,
};
