//! The traits every Usual Office content engine implements (`Document`, `Sheets`, `Canvas`,
//! `Deck`). [`Engine`] applies operations; [`TabEngine`] is the whole contract a workbook needs
//! to hold an engine as a tab, and [`JsonSnapshot`] its native JSON file. An engine never names
//! another engine: a workbook knows its engines only through these traits (docs/vision.md).

use std::collections::{BTreeMap, BTreeSet};

use crate::{ApplyCtx, Assets, ChunkedCheckpoint, LinkAddress, LinkError, LinkValue, Result};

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

/// How many of a workbook's tabs one engine backs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TabSpan {
    /// Each tab is an engine of its own (a document, a canvas, a deck).
    One,
    /// One engine backs every tab of its kind in a workbook, addressed as the part `KIND`: the
    /// sheets, whose formulas need one dependency graph (decision 0034).
    Shared,
}

/// An engine a workbook can hold as a tab: created, opened from a checkpoint, edited by
/// operations under a change's context, checkpointed, and read by data links.
///
/// The content of an engine is identical on every copy that applies the same operations under
/// the same [`ApplyCtx`] (decision 0037): time, random numbers and new IDs come from the context.
pub trait TabEngine: Engine + ChunkedCheckpoint {
    /// The `kind` of a change's part that carries this engine's operations.
    const KIND: &'static str;

    /// Whether each tab has its own engine or one engine backs every tab of the kind.
    const SPAN: TabSpan;

    /// A new, empty engine, as a new tab of the kind starts.
    ///
    /// # Errors
    ///
    /// Returns an error if the engine's built-in starting content cannot be made.
    fn create() -> Result<Self>;

    /// Restores an engine from a chunked binary checkpoint. Asset bytes the checkpoint names
    /// only by their SHA-256 are taken from `assets` when given.
    ///
    /// # Errors
    ///
    /// Returns `invalid_file` if the manifest or any referenced chunk is missing or corrupt.
    fn open_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        assets: Option<&Assets>,
    ) -> Result<Self>;

    /// Joins the engine's asset bytes with a workbook's `store`, so each picture's bytes are
    /// kept once: the engine's bytes go to the store, and bytes the engine names but lacks are
    /// lent to it from the store.
    fn share_assets(&mut self, store: &mut Assets);

    /// The value a data link to this engine gives (decision 0032): the anchor or address `at`,
    /// in the part `part` for an engine whose tabs are parts of one engine (the sheet's ID for
    /// [`TabSpan::Shared`]).
    ///
    /// An engine that is no source of links answers [`LinkError::WrongKind`].
    ///
    /// # Errors
    ///
    /// `missingAddress` when the part, anchor or address is not there; `wrongKind` when the
    /// engine gives no value for links.
    fn link_value(&self, part: Option<&str>, at: &LinkAddress) -> Result<LinkValue, LinkError> {
        let _ = (part, at);
        Err(LinkError::WrongKind)
    }
}

/// An engine's native JSON file, as `.uoffice` and engine snapshots carry it. Asset bytes are
/// kept apart from the content (decision 0037): `to_json` writes their SHA-256 only, and
/// `from_json` takes the bytes, by SHA-256, from `assets` when given.
pub trait JsonSnapshot: Sized {
    /// Opens an engine from its native JSON file.
    ///
    /// # Errors
    ///
    /// `invalid_file` for another format or version, or content that breaks the engine's rules.
    fn from_json(json: &str, assets: Option<&BTreeMap<String, Vec<u8>>>) -> Result<Self>;

    /// Writes the engine as its native JSON file, without asset bytes.
    ///
    /// # Errors
    ///
    /// Returns an error if the content cannot be written.
    fn to_json(&self) -> Result<String>;
}
