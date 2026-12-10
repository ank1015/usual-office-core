//! Unified engine trait implemented by all Usual Office content engines (`Document`, `Workbook`,
//! `Canvas`, `Deck`).

use std::collections::BTreeSet;

use crate::{ApplyCtx, Result};

/// Uniform content-engine interface for raw-JSON operation application, reverse generation, and
/// content-addressed asset inspection.
pub trait Engine {
    /// Applies a JSON array of engine-specific operations atomically under `ctx`, returning the
    /// reverse operations encoded as a JSON array string (in undo order).
    ///
    /// # Errors
    ///
    /// Returns a structured [`crate::Error`] when parsing fails or any operation is refused; on
    /// error, the engine's state is unchanged.
    fn apply_raw_json(&mut self, ops_json: &str, ctx: &ApplyCtx<'_>) -> Result<String>;

    /// Returns all content-addressed asset IDs (64-char lowercase hex SHA-256) referenced by this
    /// engine.
    fn asset_ids(&self) -> BTreeSet<String>;
}
