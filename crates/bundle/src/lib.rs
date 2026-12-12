//! The headless workbook runtime behind wasm-bindgen, for any engines (decision 0041).
//!
//! [`Runtime`] is a [`usual_book::WorkbookRuntime`] with the calls a JavaScript host makes:
//! strings, bytes and JSON in, JSON wire errors out. [`bundle!`] turns it into a wasm module for
//! a list of engines: the crate that invokes it is the module, and the list is the engines it
//! can mount. `usual-wasm-server` is the four built-in engines; a host with an engine of its own
//! (`examples/custom-engine`) makes its own bundle the same way.
//!
//! Zero Office I/O, zero editor views, zero `tsify`, zero `thread_local!` state.

use serde::Serialize;
use serde_json::value::RawValue;
use usual_base::{
    FxBuildHasher, FxHashMap, LinkAddress, TabSpan, pack_checkpoint, pack_checkpoint_batch,
};
use usual_book::{ApplyChangeOptions, PartFilter, WorkbookRuntime};
pub use usual_book::{EngineKind, EngineRegistry};
use wasm_bindgen::JsError;

#[allow(clippy::needless_pass_by_value)]
fn wire_err(e: usual_base::Error) -> JsError {
    JsError::new(&e.to_json_wire())
}

fn wire_code(code: &str, message: &str) -> JsError {
    JsError::new(&usual_base::error::to_json_wire(code, message, None))
}

fn chunk_slice_map<'a>(
    keys: &'a [String],
    data: &'a [u8],
    lengths: &[u32],
) -> Result<FxHashMap<&'a str, &'a [u8]>, JsError> {
    if keys.len() != lengths.len() {
        return Err(wire_code(
            "invalid_value",
            "chunk keys and lengths must have the same length",
        ));
    }
    let mut map = FxHashMap::with_capacity_and_hasher(keys.len(), FxBuildHasher);
    let mut at = 0usize;
    for (key, &len) in keys.iter().zip(lengths) {
        let end = at
            .checked_add(len as usize)
            .ok_or_else(|| wire_code("invalid_value", "chunk lengths overflow"))?;
        let slice = data
            .get(at..end)
            .ok_or_else(|| wire_code("invalid_value", "chunk data shorter than lengths"))?;
        map.insert(key.as_str(), slice);
        at = end;
    }
    if at != data.len() {
        return Err(wire_code("invalid_value", "chunk data has trailing bytes"));
    }
    Ok(map)
}

fn parse_apply_options(options_json: Option<&str>) -> Result<ApplyChangeOptions<'static>, JsError> {
    let mut opts = ApplyChangeOptions::default();
    if let Some(raw) = options_json.map(str::trim)
        && !matches!(raw, "" | "null" | "undefined")
    {
        let obj = usual_base::de::scan_object(raw)
            .map_err(|e| wire_code("invalid_value", &format!("options: {e}")))?;
        for (k, v) in &obj.fields {
            match k.as_ref() {
                "accepted" => {
                    opts.accepted = usual_base::de::field::<bool>(v).map_err(|e| {
                        wire_code("invalid_value", &format!("options.accepted: {e}"))
                    })?;
                }
                "noReverse" => {
                    opts.no_reverse = usual_base::de::field::<bool>(v).map_err(|e| {
                        wire_code("invalid_value", &format!("options.noReverse: {e}"))
                    })?;
                }
                "only" => {
                    let s = v.get().trim();
                    if s == "null" {
                        opts.only = None;
                    } else if s == "\"mounted\"" {
                        opts.only = Some(PartFilter::Mounted);
                    } else if s.starts_with('[') {
                        let list: Vec<String> = usual_base::de::field(v).map_err(|e| {
                            wire_code("invalid_value", &format!("options.only: {e}"))
                        })?;
                        opts.only = Some(PartFilter::set(list));
                    } else {
                        return Err(wire_code(
                            "invalid_value",
                            "options.only must be \"mounted\" or an array of engine IDs",
                        ));
                    }
                }
                other => {
                    return Err(wire_code(
                        "invalid_value",
                        &format!("unknown option field {other:?}"),
                    ));
                }
            }
        }
    }
    Ok(opts)
}

fn opt_tab(tab: Option<&str>) -> Option<&str> {
    tab.filter(|t| !t.is_empty())
}

/// A workbook runtime as a JavaScript host calls it. [`bundle!`] puts it behind wasm-bindgen.
#[derive(Debug)]
pub struct Runtime {
    inner: WorkbookRuntime,
}

#[allow(
    clippy::needless_pass_by_value,
    clippy::missing_errors_doc,
    reason = "wasm-bindgen passes optional strings and Vecs by value; each error is a JSON wire error"
)]
impl Runtime {
    pub fn from_book_json(book_json: &str, registry: EngineRegistry) -> Result<Self, JsError> {
        Ok(Self {
            inner: WorkbookRuntime::from_book_json(book_json, registry).map_err(wire_err)?,
        })
    }

    pub fn from_book_checkpoint(bytes: &[u8], registry: EngineRegistry) -> Result<Self, JsError> {
        Ok(Self {
            inner: WorkbookRuntime::from_book_checkpoint(bytes, registry).map_err(wire_err)?,
        })
    }

    /// The Rust runtime, for a host that also works on it natively.
    #[must_use]
    pub fn inner(&self) -> &WorkbookRuntime {
        &self.inner
    }

    pub fn inner_mut(&mut self) -> &mut WorkbookRuntime {
        &mut self.inner
    }

    /// The engines it can mount, as JSON: `[{ kind, span: "one" | "shared", tabKinds, json }]`.
    #[must_use]
    pub fn engines(&self) -> String {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Wire<'a> {
            kind: &'a str,
            span: &'a str,
            tab_kinds: &'a [&'a str],
            json: bool,
        }
        let list: Vec<Wire<'_>> = self
            .inner
            .registry()
            .kinds()
            .map(|k| Wire {
                kind: k.kind,
                span: match k.span {
                    TabSpan::One => "one",
                    TabSpan::Shared => "shared",
                },
                tab_kinds: k.tab_kinds,
                json: k.has_json(),
            })
            .collect();
        serde_json::to_string(&list).unwrap_or_default()
    }

    #[must_use]
    pub fn book_json(&self) -> String {
        self.inner.book().to_json()
    }

    #[must_use]
    pub fn book_checkpoint(&self) -> Vec<u8> {
        self.inner.book_checkpoint()
    }

    pub fn tab_json(&self, target: &str) -> Result<String, JsError> {
        self.inner.tab_json(target).map_err(wire_err)
    }

    pub fn mount_new(&mut self, kind: &str, tab: Option<String>) -> Result<(), JsError> {
        self.inner
            .mount_new(kind, opt_tab(tab.as_deref()))
            .map_err(wire_err)
    }

    pub fn mount_json(
        &mut self,
        kind: &str,
        tab: Option<String>,
        json: &str,
    ) -> Result<(), JsError> {
        self.inner
            .mount_json(kind, opt_tab(tab.as_deref()), json)
            .map_err(wire_err)
    }

    pub fn mount_packed(
        &mut self,
        kind: &str,
        tab: Option<String>,
        bytes: &[u8],
    ) -> Result<(), JsError> {
        self.inner
            .mount_packed(kind, opt_tab(tab.as_deref()), bytes)
            .map_err(wire_err)
    }

    pub fn mount_checkpoint(
        &mut self,
        kind: &str,
        tab: Option<String>,
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let map = chunk_slice_map(&keys, data, &lengths)?;
        self.inner
            .mount_checkpoint(kind, opt_tab(tab.as_deref()), manifest, &|key| {
                map.get(key).copied()
            })
            .map_err(wire_err)
    }

    pub fn unmount_tab(&mut self, target: &str) -> bool {
        self.inner.unmount_tab(target)
    }

    pub fn evict_unlisted_tabs(&mut self) -> usize {
        self.inner.evict_unlisted_tabs()
    }

    #[must_use]
    pub fn mounted_tabs(&self) -> Vec<String> {
        self.inner.mounted_engines()
    }

    #[must_use]
    pub fn is_mounted(&self, target: &str) -> bool {
        self.inner.is_mounted(target)
    }

    /// The value at an address in a tab, as JSON: `{ "value": … }` or `{ "error": "missingAddress" | … }`.
    pub fn link_value(&self, tab: &str, address_json: &str) -> Result<String, JsError> {
        let at: LinkAddress = serde_json::from_str(address_json)
            .map_err(|e| wire_code("invalid_value", &format!("the address: {e}")))?;
        let out = match self.inner.link_value(tab, &at) {
            Ok(value) => serde_json::json!({ "value": value }),
            Err(error) => serde_json::json!({ "error": error }),
        };
        Ok(out.to_string())
    }

    pub fn apply_change_json(
        &mut self,
        change_json: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct WireApplied {
            reverse_id: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            reverse: Option<Box<RawValue>>,
            touched: Vec<String>,
        }

        let opts = parse_apply_options(options_json.as_deref())?;
        let applied = self
            .inner
            .apply_change_json(change_json, &opts)
            .map_err(wire_err)?;
        let reverse = if opts.no_reverse {
            None
        } else {
            Some(
                RawValue::from_string(applied.reverse_json)
                    .map_err(|e| wire_code("invalid_value", &e.to_string()))?,
            )
        };
        serde_json::to_string(&WireApplied {
            reverse_id: applied.reverse_id,
            reverse,
            touched: applied.touched,
        })
        .map_err(|e| wire_code("invalid_value", &e.to_string()))
    }

    pub fn apply_changes_batch_json(
        &mut self,
        changes_json: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let opts = parse_apply_options(options_json.as_deref())?;
        let batch = self
            .inner
            .apply_changes_batch_json(changes_json, &opts)
            .map_err(wire_err)?;
        serde_json::to_string(&batch).map_err(|e| wire_code("invalid_value", &e.to_string()))
    }

    pub fn checkpoint_dirty_packed(&mut self, target: &str) -> Result<Vec<u8>, JsError> {
        let delta = self.inner.checkpoint_tab_dirty(target).map_err(wire_err)?;
        Ok(pack_checkpoint(&delta))
    }

    pub fn checkpoint_full_packed(&self, target: &str) -> Result<Vec<u8>, JsError> {
        let delta = self.inner.checkpoint_tab_full(target).map_err(wire_err)?;
        Ok(pack_checkpoint(&delta))
    }

    pub fn checkpoint_all_dirty_packed(&mut self) -> Vec<u8> {
        let items = self.inner.checkpoint_all_dirty();
        pack_checkpoint_batch(&items)
    }

    pub fn add_asset(&mut self, bytes: &[u8], format: Option<String>) -> Result<String, JsError> {
        self.inner
            .add_validated_asset(bytes, format.as_deref())
            .map_err(wire_err)
    }

    #[must_use]
    pub fn asset_bytes(&self, id: &str) -> Option<Vec<u8>> {
        self.inner.asset_bytes(id).map(<[u8]>::to_vec)
    }

    #[must_use]
    pub fn referenced_asset_ids(&self) -> Vec<String> {
        self.inner.referenced_asset_ids().into_iter().collect()
    }

    pub fn evict_unused_assets(&mut self) -> usize {
        self.inner.evict_unused_assets()
    }

    #[must_use]
    pub fn total_asset_bytes(&self) -> usize {
        self.inner.assets().total_bytes()
    }
}

/// Makes the invoking crate a wasm module holding a headless workbook runtime for these kinds
/// of engine: a wasm-bindgen class `WorkbookRuntime`. Each argument is an [`EngineKind`]:
/// `EngineKind::with_json::<E>()` for an engine that also reads and writes its native JSON,
/// `EngineKind::of::<E>()` for one that only opens from and saves to checkpoints.
///
/// The invoking crate is a `cdylib` that depends on `wasm-bindgen` (=0.2.130, as this crate
/// does), `usual-bundle`, and the engines' crates.
///
/// ```ignore
/// use usual_bundle::EngineKind;
/// usual_bundle::bundle![
///     EngineKind::with_json::<usual_docs::Document>(),
///     EngineKind::of::<my_engine::Kanban>(),
/// ];
/// ```
#[macro_export]
macro_rules! bundle {
    ($($kind:expr),+ $(,)?) => {
        /// The kinds of engine this module can mount.
        fn __usual_registry() -> $crate::EngineRegistry {
            $crate::EngineRegistry::new()$(.with($kind))+
        }

        /// A workbook as a server or worker holds it: its structure, the engines mounted so far
        /// (by target: a tab's ID, or a shared engine's kind as `sheets`), and their assets.
        #[::wasm_bindgen::prelude::wasm_bindgen]
        #[derive(Debug)]
        pub struct WorkbookRuntime {
            inner: $crate::Runtime,
        }

        #[::wasm_bindgen::prelude::wasm_bindgen]
        #[allow(
            clippy::needless_pass_by_value,
            clippy::missing_errors_doc,
            reason = "wasm-bindgen passes optional strings and Vecs by value; each error is a JSON wire error"
        )]
        impl WorkbookRuntime {
            /// A runtime for a workbook, from its structure's JSON.
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = fromBookJson)]
            pub fn from_book_json(book_json: &str) -> ::core::result::Result<WorkbookRuntime, ::wasm_bindgen::JsError> {
                Ok(Self { inner: $crate::Runtime::from_book_json(book_json, __usual_registry())? })
            }
            /// A runtime for a workbook, from its structure's checkpoint.
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = fromBookCheckpoint)]
            pub fn from_book_checkpoint(bytes: &[u8]) -> ::core::result::Result<WorkbookRuntime, ::wasm_bindgen::JsError> {
                Ok(Self { inner: $crate::Runtime::from_book_checkpoint(bytes, __usual_registry())? })
            }
            /// The kinds of engine it can mount, as JSON: `[{ kind, span, tabKinds, json }]`.
            pub fn engines(&self) -> String { self.inner.engines() }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = bookJson)]
            pub fn book_json(&self) -> String { self.inner.book_json() }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = bookCheckpoint)]
            pub fn book_checkpoint(&self) -> Vec<u8> { self.inner.book_checkpoint() }
            /// The native JSON of `"book"` or a mounted engine.
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = tabJson)]
            pub fn tab_json(&self, target: &str) -> ::core::result::Result<String, ::wasm_bindgen::JsError> { self.inner.tab_json(target) }
            /// Mounts a new, empty engine of a kind, at a tab (or none, for a shared engine).
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = mountNew)]
            pub fn mount_new(&mut self, kind: &str, tab: Option<String>) -> ::core::result::Result<(), ::wasm_bindgen::JsError> { self.inner.mount_new(kind, tab) }
            /// Mounts an engine from its native JSON file.
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = mountJson)]
            pub fn mount_json(&mut self, kind: &str, tab: Option<String>, json: &str) -> ::core::result::Result<(), ::wasm_bindgen::JsError> { self.inner.mount_json(kind, tab, json) }
            /// Mounts an engine from a packed checkpoint.
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = mountPacked)]
            pub fn mount_packed(&mut self, kind: &str, tab: Option<String>, bytes: &[u8]) -> ::core::result::Result<(), ::wasm_bindgen::JsError> { self.inner.mount_packed(kind, tab, bytes) }
            /// Mounts an engine from a manifest and its chunks, laid end to end in `data`.
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = mountCheckpoint)]
            pub fn mount_checkpoint(&mut self, kind: &str, tab: Option<String>, manifest: &[u8], keys: Vec<String>, data: &[u8], lengths: Vec<u32>) -> ::core::result::Result<(), ::wasm_bindgen::JsError> { self.inner.mount_checkpoint(kind, tab, manifest, keys, data, lengths) }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = unmountTab)]
            pub fn unmount_tab(&mut self, target: &str) -> bool { self.inner.unmount_tab(target) }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = evictUnlistedTabs)]
            pub fn evict_unlisted_tabs(&mut self) -> usize { self.inner.evict_unlisted_tabs() }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = mountedTabs)]
            pub fn mounted_tabs(&self) -> Vec<String> { self.inner.mounted_tabs() }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = isMounted)]
            pub fn is_mounted(&self, target: &str) -> bool { self.inner.is_mounted(target) }
            /// The value at an address in a tab, as JSON: `{ value }` or `{ error }`.
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = linkValue)]
            pub fn link_value(&self, tab: &str, address_json: &str) -> ::core::result::Result<String, ::wasm_bindgen::JsError> { self.inner.link_value(tab, address_json) }
            /// Applies a change atomically. Options: `{ accepted?, only?: "mounted" | string[], noReverse? }`.
            /// Returns `{ reverseId, reverse?, touched }`.
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = applyChangeJson)]
            pub fn apply_change_json(&mut self, change_json: &str, options_json: Option<String>) -> ::core::result::Result<String, ::wasm_bindgen::JsError> { self.inner.apply_change_json(change_json, options_json) }
            /// Replays an array of changes without reverses. Returns `{ applied, touched }`.
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = applyChangesBatchJson)]
            pub fn apply_changes_batch_json(&mut self, changes_json: &str, options_json: Option<String>) -> ::core::result::Result<String, ::wasm_bindgen::JsError> { self.inner.apply_changes_batch_json(changes_json, options_json) }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = checkpointDirtyPacked)]
            pub fn checkpoint_dirty_packed(&mut self, target: &str) -> ::core::result::Result<Vec<u8>, ::wasm_bindgen::JsError> { self.inner.checkpoint_dirty_packed(target) }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = checkpointFullPacked)]
            pub fn checkpoint_full_packed(&self, target: &str) -> ::core::result::Result<Vec<u8>, ::wasm_bindgen::JsError> { self.inner.checkpoint_full_packed(target) }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = checkpointAllDirtyPacked)]
            pub fn checkpoint_all_dirty_packed(&mut self) -> Vec<u8> { self.inner.checkpoint_all_dirty_packed() }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = addAsset)]
            pub fn add_asset(&mut self, bytes: &[u8], format: Option<String>) -> ::core::result::Result<String, ::wasm_bindgen::JsError> { self.inner.add_asset(bytes, format) }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = assetBytes)]
            pub fn asset_bytes(&self, id: &str) -> Option<Vec<u8>> { self.inner.asset_bytes(id) }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = referencedAssetIds)]
            pub fn referenced_asset_ids(&self) -> Vec<String> { self.inner.referenced_asset_ids() }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = evictUnusedAssets)]
            pub fn evict_unused_assets(&mut self) -> usize { self.inner.evict_unused_assets() }
            #[::wasm_bindgen::prelude::wasm_bindgen(js_name = totalAssetBytes)]
            pub fn total_asset_bytes(&self) -> usize { self.inner.total_asset_bytes() }
        }
    };
}
