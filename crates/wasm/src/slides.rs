//! Slides bindings in the shared wasm module (spec/slides/README.md).
//!
//! As the canvas's: operations, contexts and options come in as JSON, reads go out as JSON, and
//! bytes cross as `Uint8Array`s beside the JSON. Text is measured by a function the app gives.
#![allow(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen gives owned strings and vectors"
)]
mod insert;

use usual_slides::Deck;
use usual_slides::display::DisplayOptions;
use usual_slides::display::text::{Font, Measure, Measurer};
use usual_slides::ops::{Context, Op};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(typescript_custom_section)]
const SLIDES_TYPES: &str = r#"
/** A field an operation sets: a value, or `null` to take it off. */
export type SlidesSet<T> = T | null;
/** A rigid transform `[a, b, c, d, e, f]`: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type SlidesMatrix = [number, number, number, number, number, number];
/** What a reverse puts back: made by the engine, applied as it is. */
export type SlidesRestore = Record<string, unknown>;
/** What Copy takes from a deck for `pasteFrom` (`deck.clip`): made by the engine, applied as it is. */
export type SlidesClip = Record<string, unknown>;
/** Measures a run for the display list: the font's ascent and descent in px, then each grapheme
 * cluster's length in UTF-16 code units and its advance in px, with the font's spacing.
 * `flags` bit 0 = bold, bit 1 = italic. */
export type SlidesMeasureFn = (
  text: string,
  family: string,
  size: number,
  flags: number,
  spacing: number,
  language?: string,
) => Float64Array | number[];
"#;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(typescript_type = "SlidesMeasureFn")]
    pub type MeasureFn;

    #[wasm_bindgen(method, js_name = call)]
    fn call(
        this: &MeasureFn,
        this_arg: &JsValue,
        text: &str,
        family: &str,
        size: f64,
        flags: u8,
        spacing: f64,
        language: Option<&str>,
    ) -> Vec<f64>;
}

/// The app's measurer, as the engine asks for it. Passes `Font` fields as flat primitive scalars
/// (zero JSON serialization or parsing across the WASM boundary).
struct JsMeasurer<'a>(&'a MeasureFn);

impl Measurer for JsMeasurer<'_> {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    fn measure(&self, text: &str, font: &Font) -> Measure {
        let flags = u8::from(font.bold) | (u8::from(font.italic) << 1);
        let out = self.0.call(
            &JsValue::UNDEFINED,
            text,
            &font.family,
            font.size,
            flags,
            font.spacing,
            font.language.as_deref(),
        );
        let mut m = Measure {
            ascent: out.first().copied().unwrap_or(0.0),
            descent: out.get(1).copied().unwrap_or(0.0),
            clusters: Vec::new(),
        };
        // UTF-16 lengths to the text's UTF-8 bytes.
        let mut chars = text.chars();
        for pair in out.get(2..).unwrap_or_default().chunks_exact(2) {
            let (mut units, mut bytes) = (pair[0].max(0.0) as usize, 0);
            while units > 0 {
                let Some(c) = chars.next() else { break };
                units = units.saturating_sub(c.len_utf16());
                bytes += c.len_utf8();
            }
            m.clusters.push((bytes, pair[1]));
        }
        m
    }
}

/// A refusal, thrown as an `Error` whose message is `{ code, message, details? }` as JSON.
#[allow(clippy::needless_pass_by_value)]
fn refusal(e: usual_slides::Error) -> JsError {
    crate::wire_error(e)
}

fn invalid(message: impl std::fmt::Display) -> JsError {
    refusal(usual_slides::Error::invalid(message.to_string()))
}

fn read<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, JsError> {
    serde_json::from_str(json).map_err(|e| invalid(usual_base::validate::json_message(&e)))
}

fn out<T: serde::Serialize>(value: &T) -> Result<String, JsError> {
    serde_json::to_string(value).map_err(invalid)
}

/// Operations as JSON, each `Uint8Array` as `{ "$bytes": index }` into `data` cut at
/// `lengths`; bytes named by their SHA-256 are the page's.
fn ops(json: &str, data: &[u8], lengths: &[u32]) -> Result<Vec<Op>, JsError> {
    let mut ops = Op::list_from_json_str(json).map_err(invalid)?;
    let mut side: Vec<Option<Vec<u8>>> = usual_base::asset::split_packed(data, lengths)
        .map_err(refusal)?
        .into_iter()
        .map(Some)
        .collect();
    for op in &mut ops {
        op.take_bytes(&mut side).map_err(refusal)?;
        // Named assets are resolved into `$bytes` by the JS asset registry before crossing WASM;
        // any remaining unresolved asset ID triggers the canonical `unknown asset` error.
        op.take_assets(|_| None).map_err(refusal)?;
    }
    Ok(ops)
}

fn options(json: Option<String>) -> Result<DisplayOptions, JsError> {
    #[derive(serde::Deserialize, Default)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct In {
        #[serde(default)]
        prompts: bool,
        #[serde(default)]
        now: Option<i64>,
        #[serde(default)]
        editing: Option<String>,
    }
    let i: In = match json.as_deref().map(str::trim) {
        None | Some("" | "null" | "undefined") => In::default(),
        Some(j) => read(j)?,
    };
    Ok(DisplayOptions {
        prompts: i.prompts,
        now: i.now,
        editing: i.editing,
    })
}

/// A deck (SLIDES-MODEL-001).
#[wasm_bindgen]
#[derive(Debug)]
pub struct Slides {
    inner: Deck,
}

impl Slides {
    fn opened(inner: Deck) -> Self {
        Self { inner }
    }

    fn apply_with(
        &mut self,
        ops_json: &str,
        data: &[u8],
        lengths: &[u32],
        context_json: &str,
        dry: bool,
    ) -> Result<String, JsError> {
        let ops = ops(ops_json, data, lengths)?;
        let context: Context = read(context_json)?;
        let applied = if dry {
            self.inner.dry_run(&ops, &context)
        } else {
            self.inner.apply(&ops, &context)
        }
        .map_err(refusal)?;
        out(&applied)
    }
}

#[wasm_bindgen]
impl Slides {
    /// A new deck: `widescreen` (default), `standard`, or `{ width, height }` in px.
    ///
    /// # Errors
    ///
    /// A size out of a slide's limits.
    pub fn create(size_json: Option<String>) -> Result<Slides, JsError> {
        use usual_slides::template::NewSize;
        #[derive(serde::Deserialize)]
        #[serde(deny_unknown_fields)]
        struct CustomSize {
            width: f64,
            height: f64,
        }
        let size = match size_json.as_deref().map(str::trim) {
            None | Some("" | "null" | "undefined") => NewSize::Widescreen,
            Some(j) if j.starts_with('"') => match read::<String>(j)?.as_str() {
                "widescreen" => NewSize::Widescreen,
                "standard" => NewSize::Standard,
                n => return Err(invalid(format!("{n:?} is not a size"))),
            },
            Some(j) => {
                let CustomSize { width, height } = read(j)?;
                NewSize::Custom { width, height }
            }
        };
        Ok(Self::opened(Deck::create(size).map_err(refusal)?))
    }

    /// The deck a .pptx, .potx or .ppsx file holds.
    ///
    /// # Errors
    ///
    /// Why the file does not open.
    #[cfg(feature = "files")]
    #[wasm_bindgen(js_name = fromPptx)]
    pub fn from_pptx(bytes: &[u8]) -> Result<Slides, JsError> {
        Ok(Self::opened(Deck::from_pptx(bytes).map_err(refusal)?))
    }

    /// The deck as a .pptx file: what it opened from, byte for byte, but for what changed. With
    /// `format` `potx` or `ppsx`, a template or a show (SLIDES-PPTX-005).
    #[cfg(feature = "files")]
    #[wasm_bindgen(js_name = toPptx)]
    #[must_use]
    pub fn to_pptx(&self, format: Option<String>) -> Vec<u8> {
        use usual_slides::pptx::Format;
        let format = match format.as_deref() {
            Some("potx") => Some(Format::Potx),
            Some("ppsx") => Some(Format::Ppsx),
            Some("pptx") => Some(Format::Pptx),
            _ => None,
        };
        self.inner.to_pptx(&usual_slides::pptx::PptxOptions {
            format,
            ..Default::default()
        })
    }

    /// The deck a native file holds. `ids` name the assets whose bytes are in `data`, cut at
    /// `lengths`; assets still without bytes take the page's.
    ///
    /// # Errors
    ///
    /// Why the file does not open.
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(
        json: &str,
        ids: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<Slides, JsError> {
        let parts = usual_base::asset::split_packed(data, &lengths).map_err(refusal)?;
        if parts.len() != ids.len() {
            return Err(invalid("each asset id has its bytes"));
        }
        let beside: std::collections::BTreeMap<String, Vec<u8>> =
            ids.into_iter().zip(parts).collect();
        let beside = (!beside.is_empty()).then_some(&beside);
        let inner = Deck::from_json(json, beside).map_err(refusal)?;
        Ok(Self::opened(inner))
    }

    /// Encodes the full deck into a packed binary checkpoint blob (for zero-copy handoff to
    /// `usual-wasm-io`).
    #[wasm_bindgen(js_name = checkpointPacked)]
    #[must_use]
    pub fn checkpoint_packed(&self) -> Vec<u8> {
        usual_base::encode_checkpoint(&self.inner)
    }

    /// Restores a deck from a packed binary checkpoint blob, hydrating asset bytes from
    /// `(ids, data, lengths)` (keyed by asset ID or SHA-256) and the page asset store.
    ///
    /// # Errors
    /// Returns `invalid_file` if the checkpoint or asset payloads are invalid.
    #[wasm_bindgen(js_name = fromCheckpointPacked)]
    pub fn from_checkpoint_packed(
        bytes: &[u8],
        ids: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<Slides, JsError> {
        let parts = usual_base::asset::split_packed(data, &lengths).map_err(refusal)?;
        if parts.len() != ids.len() {
            return Err(invalid("each asset id has its bytes"));
        }
        let mut asset_store = usual_base::Assets::default();
        let mut by_id: std::collections::BTreeMap<String, Vec<u8>> =
            std::collections::BTreeMap::new();
        for (id, payload) in ids.into_iter().zip(parts) {
            asset_store.add(&payload);
            by_id.insert(id, payload);
        }
        let mut deck: Deck = usual_base::decode_checkpoint(bytes).map_err(crate::wire_error)?;
        for a in &mut deck.assets {
            if a.bytes.is_empty() {
                if let Some(b) = by_id.get(&a.id) {
                    a.bytes = b.as_slice().into();
                } else if let Some(b) = asset_store.get(&a.sha256) {
                    a.bytes = b.into();
                }
            }
        }
        Ok(Self::opened(deck))
    }

    /// Emits a full chunked binary checkpoint (manifest + all slide chunks).
    #[wasm_bindgen(js_name = checkpointFull)]
    #[must_use]
    pub fn checkpoint_full(&self) -> crate::checkpoint::WasmCheckpointDelta {
        use usual_base::ChunkedCheckpoint;
        crate::checkpoint::WasmCheckpointDelta::from_delta(self.inner.checkpoint_full())
    }

    /// Emits an incremental dirty chunked binary checkpoint and clears dirty flags.
    #[wasm_bindgen(js_name = checkpointDirty)]
    pub fn checkpoint_dirty(&mut self) -> crate::checkpoint::WasmCheckpointDelta {
        use usual_base::ChunkedCheckpoint;
        crate::checkpoint::WasmCheckpointDelta::from_delta(self.inner.checkpoint_dirty())
    }

    /// Restores a deck from a binary manifest and packed slide chunks.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any slide chunk is missing or corrupt.
    #[wasm_bindgen(js_name = fromCheckpoint)]
    pub fn from_checkpoint(
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<Slides, JsError> {
        use usual_base::ChunkedCheckpoint;
        let map = crate::checkpoint::chunk_slice_map(&keys, data, &lengths)?;
        let deck =
            Deck::from_checkpoint(manifest, &|k| map.get(k).copied()).map_err(crate::wire_error)?;
        Ok(Self::opened(deck))
    }

    /// The native file; with `assetData`, the assets' bytes in it.
    #[wasm_bindgen(js_name = toJson)]
    #[must_use]
    pub fn to_json(&self, asset_data: bool) -> String {
        self.inner.to_json(asset_data)
    }

    /// The deck's revision.
    #[allow(clippy::cast_precision_loss)]
    #[must_use]
    pub fn revision(&self) -> f64 {
        self.inner.revision as f64
    }

    /// Returns the smallest free `<prefix><n>` (`n >= 1`) not currently taken anywhere in the deck.
    #[wasm_bindgen(js_name = nextId)]
    #[must_use]
    pub fn next_id(&self, prefix: &str) -> String {
        self.inner.next_id(prefix)
    }

    /// Clears the persistent run-measurement cache (call when web fonts finish loading).
    #[wasm_bindgen(js_name = clearMeasureCache)]
    pub fn clear_measure_cache(&self) {
        self.inner.clear_measure_cache();
    }

    /// Applies a batch: `SlidesOp`s as JSON, their bytes beside it, and the `SlidesContext` as
    /// JSON. Returns `SlidesApplied` as JSON.
    ///
    /// # Errors
    ///
    /// The refusal; nothing changed.
    pub fn apply(
        &mut self,
        ops_json: &str,
        data: &[u8],
        lengths: Vec<u32>,
        context_json: &str,
    ) -> Result<String, JsError> {
        self.apply_with(ops_json, data, &lengths, context_json, false)
    }

    /// What `apply` would give, changing nothing.
    ///
    /// # Errors
    ///
    /// The refusal.
    #[wasm_bindgen(js_name = dryRun)]
    pub fn dry_run(
        &mut self,
        ops_json: &str,
        data: &[u8],
        lengths: Vec<u32>,
        context_json: &str,
    ) -> Result<String, JsError> {
        self.apply_with(ops_json, data, &lengths, context_json, true)
    }

    /// `SlidesSummary` as JSON.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn summary(&self) -> Result<String, JsError> {
        out(&self.inner.summary())
    }

    /// `SlidesOutlineSlide[]` as JSON.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn outline(&self) -> Result<String, JsError> {
        out(&self.inner.outline())
    }

    /// An object's, a cell's or a notes page's text, as plain text.
    ///
    /// # Errors
    ///
    /// `not_found`.
    #[wasm_bindgen(js_name = plainText)]
    pub fn plain_text(&self, target: &str) -> Result<String, JsError> {
        self.inner.plain_text(target).map_err(refusal)
    }

    /// A compact view of a slide, or of the deck, for an agent.
    ///
    /// # Errors
    ///
    /// `not_found`.
    pub fn describe(&self, slide: Option<String>, full_text: bool) -> Result<String, JsError> {
        self.inner
            .describe(slide.as_deref(), full_text)
            .map_err(refusal)
    }

    /// The ids a selector matches, as JSON.
    ///
    /// # Errors
    ///
    /// A selector that is not one.
    pub fn select(&self, selector: &str) -> Result<String, JsError> {
        out(&self.inner.select(selector).map_err(refusal)?)
    }

    /// `SlidesDesignContext` as JSON.
    ///
    /// # Errors
    ///
    /// Never in practice.
    #[wasm_bindgen(js_name = designContext)]
    pub fn design_context(&self) -> Result<String, JsError> {
        out(&self.inner.design_context())
    }

    /// `SlidesDesignTheme[]` as JSON: the deck's themes, their colours and fonts.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn themes(&self) -> Result<String, JsError> {
        out(&self.inner.themes())
    }

    /// `SlidesShapeStyleView[]` as JSON: the Shape Styles gallery.
    ///
    /// # Errors
    ///
    /// Never in practice.
    #[wasm_bindgen(js_name = shapeStyles)]
    pub fn shape_styles(&self) -> Result<String, JsError> {
        out(&self.inner.shape_styles())
    }

    /// `SlidesCommentThread[]` of a slide or the deck, as JSON.
    ///
    /// # Errors
    ///
    /// `not_found`.
    pub fn comments(&self, slide: Option<String>) -> Result<String, JsError> {
        out(&self.inner.comments(slide.as_deref()).map_err(refusal)?)
    }

    /// `SlidesTextField[]` as JSON: a body's fields, in order (SLIDES-TEXT-009).
    ///
    /// # Errors
    ///
    /// `not_found`; `invalid_value` for an object with no text.
    pub fn fields(&self, target: &str) -> Result<String, JsError> {
        out(&self.inner.fields(target).map_err(refusal)?)
    }

    /// `SlidesLinkField[]` as JSON: the slides' link fields (SLIDES-TAB-006).
    ///
    /// # Errors
    ///
    /// Never in practice.
    #[wasm_bindgen(js_name = linkFields)]
    pub fn link_fields(&self) -> Result<String, JsError> {
        out(&self.inner.link_fields())
    }

    /// A slide's `SlidesSlideView` as JSON: its objects with their boxes; `resolved` gives a
    /// placeholder's inherited box and geometry.
    ///
    /// # Errors
    ///
    /// `not_found`.
    pub fn slide(&self, id: &str, resolved: bool) -> Result<String, JsError> {
        out(&self.inner.slide_view(id, resolved).map_err(refusal)?)
    }

    /// `SlidesLayoutView[]` of a master, or of every master, as JSON.
    ///
    /// # Errors
    ///
    /// `not_found`.
    pub fn layouts(&self, master: Option<String>) -> Result<String, JsError> {
        out(&self
            .inner
            .layout_views(master.as_deref())
            .map_err(refusal)?)
    }

    /// `SlidesAssetView[]` as JSON.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn assets(&self) -> Result<String, JsError> {
        out(&self.inner.asset_views())
    }

    /// An object's connection sites, `SlidesHandleView[]` as JSON, in its own px: what a
    /// connector's end glues to.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing object.
    #[wasm_bindgen(js_name = connectionSites)]
    pub fn connection_sites(&self, shape: &str) -> Result<String, JsError> {
        out(&self.inner.connection_sites(shape).map_err(refusal)?)
    }

    /// An object's adjust handles, `SlidesHandleView[]` as JSON, in its own px.
    ///
    /// # Errors
    ///
    /// `not_found`, or `invalid_value` for an object without a preset geometry.
    #[wasm_bindgen(js_name = adjustHandles)]
    pub fn adjust_handles(&self, shape: &str) -> Result<String, JsError> {
        out(&self.inner.adjust_handles(shape).map_err(refusal)?)
    }

    /// The adjust values that bring a handle nearest to a point in the object's own px, as JSON.
    ///
    /// # Errors
    ///
    /// As `adjustHandles`, and `not_found` for a handle it does not have.
    #[wasm_bindgen(js_name = adjustAt)]
    pub fn adjust_at(&self, shape: &str, handle: u32, x: f64, y: f64) -> Result<String, JsError> {
        out(&self
            .inner
            .adjust_at(shape, handle as usize, (x, y))
            .map_err(refusal)?)
    }

    /// `SlidesTextFormat` of a range of an object's text, as JSON.
    ///
    /// # Errors
    ///
    /// `not_found`, or `invalid_value` for an object without text or a range past its end.
    #[wasm_bindgen(js_name = textFormat)]
    pub fn text_format(&self, target: &str, from: u32, to: u32) -> Result<String, JsError> {
        out(&self
            .inner
            .text_format(target, from as usize, to as usize)
            .map_err(refusal)?)
    }

    /// The operations that bring an object's `AutoFit` up to date, `SlidesOp[]` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found`.
    #[wasm_bindgen(js_name = fitText)]
    pub fn fit_text(&self, shape: &str, measure: &MeasureFn) -> Result<String, JsError> {
        let m = JsMeasurer(measure);
        out(&self.inner.fit_text(shape, Some(&m)).map_err(refusal)?)
    }

    /// A slide's `SlidesDisplayList` as JSON, its text measured by `measure`.
    ///
    /// # Errors
    ///
    /// `not_found`.
    #[wasm_bindgen(js_name = displayList)]
    pub fn display_list(
        &self,
        slide: &str,
        options_json: Option<String>,
        measure: &MeasureFn,
    ) -> Result<String, JsError> {
        let o = options(options_json)?;
        let m = JsMeasurer(measure);
        out(&self
            .inner
            .display_list(slide, &o, Some(&m))
            .map_err(refusal)?)
    }

    /// A layout's own objects as a display list.
    ///
    /// # Errors
    ///
    /// `not_found`.
    #[wasm_bindgen(js_name = layoutLayer)]
    pub fn layout_layer(
        &self,
        layout: &str,
        options_json: Option<String>,
        measure: &MeasureFn,
    ) -> Result<String, JsError> {
        let o = options(options_json)?;
        let m = JsMeasurer(measure);
        out(&self
            .inner
            .layout_layer(layout, &o, Some(&m))
            .map_err(refusal)?)
    }

    /// A master's own objects as a display list.
    ///
    /// # Errors
    ///
    /// `not_found`.
    #[wasm_bindgen(js_name = masterLayer)]
    pub fn master_layer(
        &self,
        master: &str,
        options_json: Option<String>,
        measure: &MeasureFn,
    ) -> Result<String, JsError> {
        let o = options(options_json)?;
        let m = JsMeasurer(measure);
        out(&self
            .inner
            .master_layer(master, &o, Some(&m))
            .map_err(refusal)?)
    }

    /// A slide's `SlidesNotesPage` as JSON, its text measured by `measure` (SLIDES-RENDER-006).
    ///
    /// # Errors
    ///
    /// `not_found`.
    #[wasm_bindgen(js_name = notesPage)]
    pub fn notes_page(
        &self,
        slide: &str,
        options_json: Option<String>,
        measure: &MeasureFn,
    ) -> Result<String, JsError> {
        let o = options(options_json)?;
        let m = JsMeasurer(measure);
        out(&self
            .inner
            .notes_page(slide, &o, Some(&m))
            .map_err(refusal)?)
    }

    /// A slide's notes as the notes pane shows them, `SlidesTextItem` or `null` as JSON, laid
    /// out at `width` px with `measure` (SLIDES-EDIT-001).
    ///
    /// # Errors
    ///
    /// `not_found`.
    #[wasm_bindgen(js_name = notesText)]
    pub fn notes_text(
        &self,
        slide: &str,
        width: f64,
        options_json: Option<String>,
        measure: &MeasureFn,
    ) -> Result<String, JsError> {
        let o = options(options_json)?;
        let m = JsMeasurer(measure);
        out(&self
            .inner
            .notes_text(slide, width, &o, Some(&m))
            .map_err(refusal)?)
    }

    /// `SlidesMasterView[]` as JSON: each master with its layouts (SLIDES-MODEL-018).
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn masters(&self) -> Result<String, JsError> {
        out(&self.inner.master_views())
    }

    /// `SlidesSectionView[]` as JSON.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn sections(&self) -> Result<String, JsError> {
        out(&self.inner.section_views())
    }

    /// `SlidesFinding[]` as JSON: what the file had that the deck cannot keep or show
    /// (SLIDES-PPTX-006).
    ///
    /// # Errors
    ///
    /// Never in practice.
    #[wasm_bindgen(js_name = importReport)]
    pub fn import_report(&self) -> Result<String, JsError> {
        out(&self.inner.import_report())
    }

    /// `SlidesIssue[]` of a slide, or of every slide, as JSON.
    ///
    /// # Errors
    ///
    /// `not_found`.
    pub fn issues(&self, slide: Option<String>, measure: &MeasureFn) -> Result<String, JsError> {
        let m = JsMeasurer(measure);
        out(&self
            .inner
            .issues(slide.as_deref(), Some(&m))
            .map_err(refusal)?)
    }

    /// What Copy takes for `pasteFrom` in another deck, `SlidesClip` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an id that is neither a slide nor an object; `kept`.
    pub fn clip(&self, ids: Vec<String>) -> Result<String, JsError> {
        out(&self.inner.clip(&ids).map_err(refusal)?)
    }

    /// `SlidesFontFaceView[]` as JSON: the embedded fonts' faces that can be drawn with
    /// (SLIDES-MODEL-016).
    ///
    /// # Errors
    ///
    /// Never in practice.
    #[wasm_bindgen(js_name = fontFaces)]
    pub fn font_faces(&self) -> Result<String, JsError> {
        out(&self.inner.font_faces())
    }

    /// The font an embedded font's asset holds, as TrueType or OpenType for a `FontFace`.
    #[wasm_bindgen(js_name = fontData)]
    #[must_use]
    pub fn font_data(&self, asset: &str) -> Option<Vec<u8>> {
        self.inner.font_data(asset)
    }

    /// An asset's bytes, if the deck has them (single-copy direct `Uint8Array`).
    #[wasm_bindgen(js_name = assetBytes)]
    #[must_use]
    pub fn asset_bytes(&self, asset: &str) -> Option<crate::assets::JsUint8Array> {
        self.inner
            .asset(asset)
            .filter(|a| !a.bytes.is_empty())
            .map(|a| crate::assets::slice_to_uint8_array(&a.bytes))
    }

    /// Deduplicated SHA-256 digests of assets whose bytes are currently empty on this deck.
    #[wasm_bindgen(js_name = missingAssetShas)]
    #[must_use]
    pub fn missing_asset_shas(&self) -> Vec<String> {
        let mut seen = usual_base::FxHashSet::default();
        let mut out = Vec::new();
        for a in &self.inner.assets {
            if a.bytes.is_empty() && seen.insert(a.sha256.as_str()) {
                out.push(a.sha256.clone());
            }
        }
        out
    }

    /// Deduplicated SHA-256 digests of assets whose bytes this deck currently holds.
    #[wasm_bindgen(js_name = heldAssetShas)]
    #[must_use]
    pub fn held_asset_shas(&self) -> Vec<String> {
        let mut seen = usual_base::FxHashSet::default();
        let mut out = Vec::new();
        for a in &self.inner.assets {
            if !a.bytes.is_empty() && seen.insert(a.sha256.as_str()) {
                out.push(a.sha256.clone());
            }
        }
        out
    }

    /// Returns the bytes of an asset matching `sha256`, if this deck holds them.
    #[wasm_bindgen(js_name = assetBytesBySha)]
    #[must_use]
    pub fn asset_bytes_by_sha(&self, sha256: &str) -> Option<crate::assets::JsUint8Array> {
        self.inner
            .assets
            .iter()
            .find(|a| !a.bytes.is_empty() && a.sha256 == sha256)
            .map(|a| crate::assets::slice_to_uint8_array(&a.bytes))
    }

    /// Hydrates any empty assets on this deck whose `sha256` matches an entry in `(shas, data, lengths)`.
    ///
    /// # Errors
    ///
    /// When `shas`, `data`, and `lengths` do not match.
    #[wasm_bindgen(js_name = fillAssetsBySha)]
    pub fn fill_assets_by_sha(
        &mut self,
        shas: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let parts = usual_base::asset::split_packed(data, &lengths).map_err(refusal)?;
        if parts.len() != shas.len() {
            return Err(invalid("each asset sha has its bytes"));
        }
        let by_sha: usual_base::FxHashMap<String, std::sync::Arc<[u8]>> = shas
            .into_iter()
            .zip(parts.into_iter().map(std::sync::Arc::<[u8]>::from))
            .collect();
        for a in &mut self.inner.assets {
            if a.bytes.is_empty()
                && let Some(bytes) = by_sha.get(&a.sha256)
            {
                a.bytes = std::sync::Arc::clone(bytes);
            }
        }
        Ok(())
    }

    /// The assets the deck names whose bytes it does not have, as JSON.
    ///
    /// # Errors
    ///
    /// Never in practice.
    #[wasm_bindgen(js_name = missingAssets)]
    pub fn missing_assets(&self) -> Result<String, JsError> {
        out(&self.inner.missing_assets())
    }
}
