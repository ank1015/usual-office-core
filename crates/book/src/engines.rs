//! The engines a workbook holds: each kind registered once ([`EngineKind`]), and each mounted
//! engine held behind one object-safe face ([`Mounted`]) so the workbook needs no list of kinds.

use std::any::Any;
use std::collections::BTreeSet;
use std::fmt;

use usual_base::{
    ApplyCtx, Assets, CheckpointDelta, JsonSnapshot, LinkAddress, LinkError, LinkValue, SharedPart,
    TabEngine, TabSpan,
};

use crate::error::{Error, Result};

/// A mounted engine, whatever its kind: what the workbook asks of it.
pub trait Mounted: Any {
    /// [`TabEngine::KIND`].
    fn kind(&self) -> &'static str;
    /// [`usual_base::Engine::apply_raw_json`].
    ///
    /// # Errors
    /// Why the engine refused the operations; it is then as it was.
    fn apply_raw_json(&mut self, ops_json: &str, ctx: &ApplyCtx<'_>) -> Result<String>;
    /// [`usual_base::Engine::asset_ids`].
    fn asset_ids(&self) -> BTreeSet<String>;
    /// [`usual_base::ChunkedCheckpoint::checkpoint_full`].
    fn checkpoint_full(&self) -> CheckpointDelta;
    /// [`usual_base::ChunkedCheckpoint::checkpoint_dirty`].
    fn checkpoint_dirty(&mut self) -> CheckpointDelta;
    /// [`usual_base::ChunkedCheckpoint::is_dirty`].
    fn is_dirty(&self) -> bool;
    /// [`TabEngine::share_assets`].
    fn share_assets(&mut self, store: &mut Assets);
    /// [`TabEngine::link_value`].
    ///
    /// # Errors
    /// Why the address has no value.
    fn link_value(&self, part: Option<&str>, at: &LinkAddress) -> Result<LinkValue, LinkError>;
    /// [`TabEngine::shared_parts`].
    fn shared_parts(&self) -> Vec<SharedPart>;
    /// [`TabEngine::last_change`].
    fn last_change(&self) -> Option<String>;
    /// [`TabEngine::set_last_change`].
    fn set_last_change(&mut self, id: Option<&str>);
    /// The engine's native JSON file ([`JsonSnapshot::to_json`]), when its kind was registered
    /// with one.
    ///
    /// # Errors
    /// When the kind has no JSON form here, or writing it failed.
    fn to_json(&self) -> Result<String>;
    fn as_any(&self) -> &dyn Any;
    fn as_any_mut(&mut self) -> &mut dyn Any;
}

impl fmt::Debug for dyn Mounted {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Mounted({})", self.kind())
    }
}

/// An engine with how to write it as JSON, if its kind has that.
struct Held<E> {
    engine: E,
    json: Option<fn(&E) -> usual_base::Result<String>>,
}

impl<E: TabEngine + 'static> Mounted for Held<E> {
    fn kind(&self) -> &'static str {
        E::KIND
    }
    fn apply_raw_json(&mut self, ops_json: &str, ctx: &ApplyCtx<'_>) -> Result<String> {
        self.engine.apply_raw_json(ops_json, ctx)
    }
    fn asset_ids(&self) -> BTreeSet<String> {
        self.engine.asset_ids()
    }
    fn checkpoint_full(&self) -> CheckpointDelta {
        self.engine.checkpoint_full()
    }
    fn checkpoint_dirty(&mut self) -> CheckpointDelta {
        self.engine.checkpoint_dirty()
    }
    fn is_dirty(&self) -> bool {
        self.engine.is_dirty()
    }
    fn share_assets(&mut self, store: &mut Assets) {
        self.engine.share_assets(store);
    }
    fn link_value(&self, part: Option<&str>, at: &LinkAddress) -> Result<LinkValue, LinkError> {
        self.engine.link_value(part, at)
    }
    fn shared_parts(&self) -> Vec<SharedPart> {
        self.engine.shared_parts()
    }
    fn last_change(&self) -> Option<String> {
        self.engine.last_change()
    }
    fn set_last_change(&mut self, id: Option<&str>) {
        self.engine.set_last_change(id);
    }
    fn to_json(&self) -> Result<String> {
        let json = self.json.ok_or_else(|| {
            Error::invalid(format!("The {} engine has no JSON form here.", E::KIND))
        })?;
        json(&self.engine)
    }
    fn as_any(&self) -> &dyn Any {
        &self.engine
    }
    fn as_any_mut(&mut self) -> &mut dyn Any {
        &mut self.engine
    }
}

type Open = for<'a> fn(
    &[u8],
    &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    Option<&Assets>,
) -> Result<Box<dyn Mounted>>;

type Made = Result<Box<dyn Mounted>>;
type FromJson = fn(&str) -> Made;
type Wrap = fn(Box<dyn Any>) -> Option<Box<dyn Mounted>>;

/// One kind of engine a workbook can hold: how to make, open and write it, and which tabs it
/// backs. Made from a [`TabEngine`] with [`EngineKind::of`] or [`EngineKind::with_json`].
#[derive(Clone, Copy)]
pub struct EngineKind {
    /// [`TabEngine::KIND`]: the kind of the change parts it applies.
    pub kind: &'static str,
    /// [`TabEngine::SPAN`].
    pub span: TabSpan,
    /// [`TabEngine::TAB_KINDS`]: the kinds of book tab it backs.
    pub tab_kinds: &'static [&'static str],
    create: fn() -> Result<Box<dyn Mounted>>,
    open: Open,
    from_json: Option<FromJson>,
    wrap: Wrap,
}

impl fmt::Debug for EngineKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EngineKind")
            .field("kind", &self.kind)
            .field("span", &self.span)
            .field("tab_kinds", &self.tab_kinds)
            .field("json", &self.from_json.is_some())
            .finish_non_exhaustive()
    }
}

fn held<E: TabEngine + 'static>(engine: E) -> Box<dyn Mounted> {
    Box::new(Held { engine, json: None })
}

fn create<E: TabEngine + 'static>() -> Result<Box<dyn Mounted>> {
    Ok(held(E::create()?))
}

fn open<'a, E: TabEngine + 'static>(
    manifest: &[u8],
    chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    assets: Option<&Assets>,
) -> Result<Box<dyn Mounted>> {
    Ok(held(E::open_checkpoint(manifest, chunks, assets)?))
}

fn wrap<E: TabEngine + 'static>(engine: Box<dyn Any>) -> Option<Box<dyn Mounted>> {
    engine.downcast::<E>().ok().map(|engine| held(*engine))
}

fn json_create<E: TabEngine + JsonSnapshot + 'static>() -> Result<Box<dyn Mounted>> {
    Ok(json_held(E::create()?))
}

fn json_open<'a, E: TabEngine + JsonSnapshot + 'static>(
    manifest: &[u8],
    chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    assets: Option<&Assets>,
) -> Result<Box<dyn Mounted>> {
    Ok(json_held(E::open_checkpoint(manifest, chunks, assets)?))
}

fn json_wrap<E: TabEngine + JsonSnapshot + 'static>(
    engine: Box<dyn Any>,
) -> Option<Box<dyn Mounted>> {
    engine.downcast::<E>().ok().map(|engine| json_held(*engine))
}

fn json_from<E: TabEngine + JsonSnapshot + 'static>(json: &str) -> Result<Box<dyn Mounted>> {
    Ok(json_held(E::from_json(json, None)?))
}

fn json_held<E: TabEngine + JsonSnapshot + 'static>(engine: E) -> Box<dyn Mounted> {
    Box::new(Held {
        engine,
        json: Some(<E as JsonSnapshot>::to_json),
    })
}

impl EngineKind {
    /// A kind of engine, without a JSON form: it opens from and saves to checkpoints only.
    #[must_use]
    pub fn of<E: TabEngine + 'static>() -> Self {
        Self {
            kind: E::KIND,
            span: E::SPAN,
            tab_kinds: E::TAB_KINDS,
            create: create::<E>,
            open: open::<E>,
            from_json: None,
            wrap: wrap::<E>,
        }
    }

    /// A kind of engine that also reads and writes its native JSON file.
    #[must_use]
    pub fn with_json<E: TabEngine + JsonSnapshot + 'static>() -> Self {
        Self {
            kind: E::KIND,
            span: E::SPAN,
            tab_kinds: E::TAB_KINDS,
            create: json_create::<E>,
            open: json_open::<E>,
            from_json: Some(json_from::<E>),
            wrap: json_wrap::<E>,
        }
    }

    /// Whether it reads and writes native JSON.
    #[must_use]
    pub fn has_json(&self) -> bool {
        self.from_json.is_some()
    }

    pub(crate) fn create(&self) -> Result<Box<dyn Mounted>> {
        (self.create)()
    }

    pub(crate) fn open<'a>(
        &self,
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        assets: Option<&Assets>,
    ) -> Result<Box<dyn Mounted>> {
        (self.open)(manifest, chunks, assets)
    }

    pub(crate) fn read_json(&self, json: &str) -> Result<Box<dyn Mounted>> {
        let read = self.from_json.ok_or_else(|| {
            Error::invalid(format!("The {} engine has no JSON form here.", self.kind))
        })?;
        read(json)
    }

    pub(crate) fn wrap(&self, engine: Box<dyn Any>) -> Option<Box<dyn Mounted>> {
        (self.wrap)(engine)
    }
}

/// The kinds of engine a workbook holds, in the order registered. A workbook runtime applies a
/// change part only for a kind registered here, besides `book`.
#[derive(Debug, Clone, Default)]
pub struct EngineRegistry {
    kinds: Vec<EngineKind>,
}

impl EngineRegistry {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds a kind of engine; one registered under the same kind is replaced.
    #[must_use]
    pub fn with(mut self, kind: EngineKind) -> Self {
        self.add(kind);
        self
    }

    /// Adds a kind of engine; one registered under the same kind is replaced.
    ///
    /// # Panics
    /// When the kind is `book`, which names the workbook's structure.
    pub fn add(&mut self, kind: EngineKind) {
        assert_ne!(
            kind.kind,
            crate::change::BOOK,
            "`book` is the workbook's own kind"
        );
        self.kinds.retain(|k| k.kind != kind.kind);
        self.kinds.push(kind);
    }

    /// The kind registered under a part kind (`document`, `sheets`…).
    #[must_use]
    pub fn get(&self, kind: &str) -> Option<&EngineKind> {
        self.kinds.iter().find(|k| k.kind == kind)
    }

    /// The kind that backs book tabs of a tab kind (`sheet` → the sheets).
    #[must_use]
    pub fn for_tab_kind(&self, tab_kind: &str) -> Option<&EngineKind> {
        self.kinds.iter().find(|k| k.tab_kinds.contains(&tab_kind))
    }

    /// Every kind, in the order registered.
    pub fn kinds(&self) -> impl Iterator<Item = &EngineKind> {
        self.kinds.iter()
    }
}
