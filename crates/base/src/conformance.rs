//! The engine conformance suite (docs/vision.md, Phase 1): generic checks every
//! [`TabEngine`] passes, driven by a per-engine [`Fixture`]. Only the engines' own tests turn it
//! on, through the `testing` feature; no build that ships does.
//!
//! [`run`] checks, for the fixture's batches applied one after another:
//!
//! - **kind**: [`TabEngine::KIND`] is the part kind a change uses for the engine.
//! - **create**: [`TabEngine::create`] succeeds and its content survives the snapshot
//!   round-trips.
//! - **apply and reverse**: applying a batch then its reverse gives back exactly the content
//!   before, also after a checkpoint round-trip; applying the reverse of the reverse gives the
//!   content after the batch again. Undo and redo are changes of their own, so these compare the
//!   content without the fixture's [`Fixture::edit_metadata`] (revision counters, last-edited
//!   time and author), which every other check compares exactly.
//! - **snapshots**: `to_json` → `from_json` → `to_json` is identical; `checkpoint_full` →
//!   `open_checkpoint` gives the same content; each `checkpoint_dirty`, applied on top of the
//!   earlier checkpoints' chunks, gives the same content.
//! - **determinism** (decision 0037): two copies opened from the same snapshot that apply the
//!   same batch under the same context end identical and return identical reverses. A batch
//!   that creates IDs (or random numbers) from the change's ID creates different ones under
//!   another change ID; a batch whose result depends on the time gives another result under
//!   another time.
//! - **links**: each anchor of a link source gives a value, an unknown anchor gives
//!   [`LinkError::MissingAddress`], and an engine that is no source gives
//!   [`LinkError::WrongKind`].
//!
//! Every failure names the batch and the check, with a short diff. All failures are gathered,
//! then reported in one panic.

use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;

use serde_json::Value;

use crate::{
    ApplyCtx, Assets, Author, AuthorKind, CheckpointDelta, JsonSnapshot, LinkAddress, LinkError,
    TabEngine, Time,
};

/// One batch of operations, applied as one change.
#[derive(Debug, Clone)]
pub struct Batch {
    /// What the batch does, as failures name it.
    pub name: String,
    /// The operations, as the JSON array a change's part carries.
    pub ops: Value,
    /// The batch creates IDs worked out from the change's ID, or random numbers it seeds
    /// (decision 0037): under another change ID its content, edit metadata aside, must differ.
    pub ids_from_change: bool,
    /// The batch's result depends on the change's time (`=NOW()`, a comment's date): under
    /// another time its content, edit metadata aside, must differ.
    pub reads_time: bool,
}

impl Batch {
    /// A batch named `name` of the operations `ops` (a JSON array).
    pub fn new(name: impl Into<String>, ops: Value) -> Self {
        Self {
            name: name.into(),
            ops,
            ids_from_change: false,
            reads_time: false,
        }
    }

    /// Marks the batch as creating IDs, or random numbers, from the change's ID.
    #[must_use]
    pub fn ids_from_change(mut self) -> Self {
        self.ids_from_change = true;
        self
    }

    /// Marks the batch's result as depending on the change's time.
    #[must_use]
    pub fn reads_time(mut self) -> Self {
        self.reads_time = true;
        self
    }
}

/// A place a data link may point at: the part (the sheet's ID for sheets) and the address.
#[derive(Debug, Clone)]
pub struct LinkCase {
    pub part: Option<String>,
    pub at: LinkAddress,
}

impl LinkCase {
    /// An anchor in `part`.
    pub fn anchor(part: Option<&str>, anchor: &str) -> Self {
        Self {
            part: part.map(str::to_owned),
            at: LinkAddress::Anchor {
                anchor: anchor.to_owned(),
            },
        }
    }

    /// An address in `part`'s own form (`B4:D20`).
    pub fn range(part: Option<&str>, range: &str) -> Self {
        Self {
            part: part.map(str::to_owned),
            at: LinkAddress::Range {
                range: range.to_owned(),
            },
        }
    }
}

/// What data links to the engine give, checked after every batch was applied.
#[derive(Debug, Clone)]
pub enum Links {
    /// The engine is a source of links: each of `resolve` gives a value, each of `missing`
    /// gives [`LinkError::MissingAddress`]. An unknown anchor in `part` is always checked.
    Source {
        part: Option<String>,
        resolve: Vec<LinkCase>,
        missing: Vec<LinkCase>,
    },
    /// The engine is no source of links: each of these gives [`LinkError::WrongKind`].
    NotSource(Vec<LinkCase>),
}

/// What one engine's conformance run applies and checks.
#[derive(Debug, Clone)]
pub struct Fixture {
    /// The part kind a change uses for the engine (`crates/book/src/change.rs`).
    pub kind: &'static str,
    /// The native JSON file the batches start from; `None` starts from [`TabEngine::create`].
    pub start: Option<String>,
    /// The workbook's asset store: picture bytes the operations name by SHA-256.
    pub assets: Assets,
    /// The batches, applied one after another.
    pub batches: Vec<Batch>,
    /// What data links give once every batch is applied.
    pub links: Links,
    /// Object keys that record edits rather than content: a revision counter that every applied
    /// change advances (an undo too), the time and author of an item's last edit. They are left
    /// out only when the content after a reverse is compared with the content before.
    pub edit_metadata: Vec<&'static str>,
}

impl Fixture {
    /// A fixture for the part kind `kind`, starting from a new engine.
    pub fn new(kind: &'static str) -> Self {
        Self {
            kind,
            start: None,
            assets: Assets::default(),
            batches: Vec::new(),
            links: Links::NotSource(Vec::new()),
            edit_metadata: Vec::new(),
        }
    }

    /// Sets the object keys that record edits rather than content ([`Fixture::edit_metadata`]).
    #[must_use]
    pub fn edit_metadata(mut self, keys: &[&'static str]) -> Self {
        self.edit_metadata = keys.to_vec();
        self
    }

    /// Starts the batches from the native JSON file `json`.
    #[must_use]
    pub fn start(mut self, json: impl Into<String>) -> Self {
        self.start = Some(json.into());
        self
    }

    /// Adds `bytes` to the asset store and returns their asset ID.
    pub fn asset(&mut self, bytes: &[u8]) -> String {
        self.assets.add(bytes)
    }

    /// Adds a batch.
    #[must_use]
    pub fn batch(mut self, batch: Batch) -> Self {
        self.batches.push(batch);
        self
    }

    /// Sets what data links give.
    #[must_use]
    pub fn links(mut self, links: Links) -> Self {
        self.links = links;
        self
    }
}

/// The fixture as JSON, for engines tested through other bindings: `@usual-office/core/testing`
/// runs the same batches through the TypeScript handles. Asset bytes are base64; change `n` is
/// made at `time.startMs + n * time.stepMs`.
#[must_use]
pub fn fixture_json(fixture: &Fixture) -> Value {
    let case = |c: &LinkCase| serde_json::json!({ "part": c.part, "at": c.at });
    let links = match &fixture.links {
        Links::Source {
            part,
            resolve,
            missing,
        } => serde_json::json!({ "source": {
            "part": part,
            "resolve": resolve.iter().map(case).collect::<Vec<_>>(),
            "missing": missing.iter().map(case).collect::<Vec<_>>(),
        } }),
        Links::NotSource(cases) => {
            serde_json::json!({ "notSource": cases.iter().map(case).collect::<Vec<_>>() })
        }
    };
    let assets: BTreeMap<&str, String> = fixture
        .assets
        .iter()
        .map(|(id, bytes)| (id, crate::asset::base64(bytes)))
        .collect();
    let first = time(0);
    serde_json::json!({
        "kind": fixture.kind,
        "start": fixture.start,
        "assets": assets,
        "author": author(),
        "time": {
            "startMs": first.unix_ms,
            "stepMs": time(1).unix_ms - first.unix_ms,
            "utcOffsetMinutes": first.utc_offset_minutes,
        },
        "editMetadata": fixture.edit_metadata,
        "batches": fixture.batches.iter().map(|b| serde_json::json!({
            "name": b.name,
            "ops": b.ops,
            "idsFromChange": b.ids_from_change,
            "readsTime": b.reads_time,
        })).collect::<Vec<_>>(),
        "links": links,
    })
}

/// Keeps the fixture's JSON ([`fixture_json`]) in `packages/core/fixtures/conformance/<name>.json`:
/// with `UPDATE_FIXTURES=1` it writes the file, otherwise it panics when the file differs.
///
/// # Panics
///
/// When the kept file is missing or differs, and `UPDATE_FIXTURES` is not set.
pub fn keep(fixture: &Fixture, name: &str) {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/core/fixtures/conformance")
        .join(format!("{name}.json"));
    let json = serde_json::to_string_pretty(&fixture_json(fixture)).unwrap_or_default() + "\n";
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).expect("the fixtures folder");
        }
        std::fs::write(&path, json).expect("the fixture is written");
        return;
    }
    let kept = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        kept == json,
        "{} differs from the {} fixture: run the test with UPDATE_FIXTURES=1",
        path.display(),
        fixture.kind
    );
}

/// The author every conformance change is made by.
#[must_use]
pub fn author() -> Author {
    Author {
        id: "conformance-author".to_owned(),
        kind: AuthorKind::Person,
        name: "Conformance".to_owned(),
    }
}

/// The time of the `n`th conformance change: whole minutes after a fixed instant, at UTC+1.
#[must_use]
pub fn time(n: usize) -> Time {
    #[allow(clippy::cast_precision_loss)]
    let minutes = n as f64;
    Time {
        unix_ms: 1_765_000_000_000.0 + minutes * 60_000.0,
        utc_offset_minutes: 60.0,
    }
}

/// Runs every check of the suite on the engine `E` with `fixture`.
///
/// # Panics
///
/// Panics with every failed check, each naming its batch and check with a short diff.
pub fn run<E: TabEngine + JsonSnapshot>(fixture: &Fixture) {
    let mut run = Run::<E> {
        fixture,
        bytes: fixture
            .assets
            .iter()
            .map(|(id, b)| (id.to_owned(), b.to_vec()))
            .collect(),
        author: author(),
        failures: Vec::new(),
        _engine: std::marker::PhantomData,
    };
    run.all();
    assert!(
        run.failures.is_empty(),
        "{} conformance: {} check(s) failed\n\n{}",
        fixture.kind,
        run.failures.len(),
        run.failures.join("\n\n")
    );
}

struct Run<'f, E> {
    fixture: &'f Fixture,
    bytes: BTreeMap<String, Vec<u8>>,
    author: Author,
    failures: Vec<String>,
    _engine: std::marker::PhantomData<E>,
}

/// The engine's content and the checkpoint chunks that hold it.
struct Live<E> {
    engine: E,
    chunks: HashMap<String, Vec<u8>>,
}

impl<E: TabEngine + JsonSnapshot> Run<'_, E> {
    fn fail(&mut self, at: &str, check: &str, detail: impl std::fmt::Display) {
        self.failures.push(format!("[{at}] {check}: {detail}"));
    }

    fn ctx<'c>(&'c self, n: usize, change: &'c str) -> ApplyCtx<'c> {
        ApplyCtx::new(&self.fixture.assets)
            .with_time(time(n))
            .with_author(&self.author)
            .with_change_id(change)
    }

    fn all(&mut self) {
        if E::KIND != self.fixture.kind {
            let detail = format!(
                "KIND is {:?}, a change's part for this engine is {:?}",
                E::KIND,
                self.fixture.kind
            );
            self.fail("engine", "kind", detail);
        }
        match E::create() {
            Ok(created) => {
                if let Some(json) = self.json(&created, "create", "to_json") {
                    self.snapshots(&created, &json, "create");
                }
            }
            Err(e) => self.fail("create", "create", format!("refused: {e}")),
        }
        let start = match &self.fixture.start {
            Some(json) => match E::from_json(json, Some(&self.bytes)) {
                Ok(engine) => engine,
                Err(e) => return self.fail("start", "from_json", format!("refused: {e}")),
            },
            None => match E::create() {
                Ok(engine) => engine,
                Err(_) => return,
            },
        };
        let Some(start_json) = self.json(&start, "start", "to_json") else {
            return;
        };
        self.snapshots(&start, &start_json, "start");
        let Some(mut live) = self.live(start, "start") else {
            return;
        };
        for n in 0..self.fixture.batches.len() {
            if !self.batch(&mut live, n) {
                return;
            }
        }
        self.links(&live.engine, "links (live)");
        if let Some(reopened) = self.reopen(&live.engine, "links", "checkpoint_full") {
            self.links(&reopened, "links (reopened from a checkpoint)");
        }
    }

    /// Opens `engine`'s full checkpoint as the chunks later dirty checkpoints build on.
    fn live(&mut self, mut engine: E, at: &str) -> Option<Live<E>> {
        let full = engine.checkpoint_full();
        let mut chunks: HashMap<String, Vec<u8>> = full.dirty.into_iter().collect();
        let first = engine.checkpoint_dirty();
        merge(&mut chunks, &first);
        if engine.is_dirty() {
            self.fail(at, "checkpoint_dirty", "is_dirty() is still true after it");
        }
        let before = self.json(&engine, at, "to_json")?;
        let reopened = self.open(&first.manifest, &chunks, at, "first checkpoint_dirty")?;
        let after = self.json(&reopened, at, "to_json")?;
        self.same(
            &before,
            &after,
            at,
            "first checkpoint_dirty over checkpoint_full",
        );
        Some(Live { engine, chunks })
    }

    /// Applies batch `n` to the live engine and checks it. Returns whether the run goes on.
    #[allow(clippy::too_many_lines)]
    fn batch(&mut self, live: &mut Live<E>, n: usize) -> bool {
        let batch = &self.fixture.batches[n];
        let at = format!("batch {n} \"{}\"", batch.name);
        let ops = batch.ops.to_string();
        let change = format!("conformance-{n}");
        let Some(before) = self.json(&live.engine, &at, "to_json before") else {
            return false;
        };
        let applied = live.engine.apply_raw_json(&ops, &self.ctx(2 * n, &change));
        let reverse = match applied {
            Ok(reverse) => reverse,
            Err(e) => {
                self.fail(&at, "apply", format!("refused: {e}"));
                return false;
            }
        };
        let Some(after) = self.json(&live.engine, &at, "to_json after") else {
            return false;
        };
        if self.content(&before) == self.content(&after) {
            self.fail(
                &at,
                "apply",
                "the batch changes no content; a fixture's batch must",
            );
        }
        for id in live.engine.asset_ids() {
            if !crate::asset::is_id(&id) {
                self.fail(&at, "asset_ids", format!("{id:?} is not a SHA-256"));
            }
        }

        // Dirty checkpoints build on the earlier chunks.
        self.dirty(live, &after, &at, "checkpoint_dirty after the batch");
        self.snapshots(&live.engine, &after, &at);

        // The reverse, then the reverse of the reverse, on the live engine: as undo and redo
        // are applied, under changes of their own.
        let undo = format!("conformance-{n}-undo");
        let reverse_reverse = match live
            .engine
            .apply_raw_json(&reverse, &self.ctx(2 * n + 1, &undo))
        {
            Ok(rr) => Some(rr),
            Err(e) => {
                self.fail(
                    &at,
                    "apply the reverse",
                    format!("refused: {e}\nreverse: {}", short(&reverse)),
                );
                None
            }
        };
        if let Some(rr) = reverse_reverse {
            if let Some(undone) = self.json(&live.engine, &at, "to_json after the reverse") {
                self.same_content(
                    &before,
                    &undone,
                    &at,
                    "apply then reverse gives back the content before",
                );
                if let Some(reopened) =
                    self.reopen(&live.engine, &at, "checkpoint_full after the reverse")
                    && let Some(reopened) = self.json(&reopened, &at, "to_json")
                {
                    self.same_content(
                        &before,
                        &reopened,
                        &at,
                        "apply then reverse, through a checkpoint, gives back the content before",
                    );
                }
            }
            let redo = format!("conformance-{n}-redo");
            match live.engine.apply_raw_json(&rr, &self.ctx(2 * n + 1, &redo)) {
                Ok(_) => {
                    if let Some(redone) = self.json(&live.engine, &at, "to_json after the redo") {
                        self.same_content(
                            &after,
                            &redone,
                            &at,
                            "the reverse of the reverse gives the content after the batch again",
                        );
                    }
                }
                Err(e) => self.fail(
                    &at,
                    "apply the reverse of the reverse",
                    format!("refused: {e}\nreverse of the reverse: {}", short(&rr)),
                ),
            }
        }
        // The live engine goes on from the content after the batch, whatever undo and redo did.
        let now = self.json(&live.engine, &at, "to_json");
        match now {
            Some(now) if self.content(&now) == self.content(&after) => {
                self.dirty(live, &now, &at, "checkpoint_dirty after undo and redo");
            }
            _ => {
                let Some(engine) = self.open_json(&after, &at, "reset") else {
                    return false;
                };
                let Some(reset) = self.live(engine, &at) else {
                    return false;
                };
                *live = reset;
            }
        }

        self.determinism(n, &before, &after, &reverse, &at);
        true
    }

    /// Two copies opened from `before` that apply batch `n` under the same context end as the
    /// live engine did; under another change ID or time, as the batch's flags say.
    fn determinism(&mut self, n: usize, before: &str, after: &str, reverse: &str, at: &str) {
        let batch = &self.fixture.batches[n];
        let ops = batch.ops.to_string();
        let change = format!("conformance-{n}");
        for copy in ["first copy", "second copy"] {
            let Some(mut engine) = self.open_json(before, at, "determinism") else {
                return;
            };
            // A copy applying later must not see another clock.
            std::thread::sleep(std::time::Duration::from_millis(3));
            match engine.apply_raw_json(&ops, &self.ctx(2 * n, &change)) {
                Ok(rev) => {
                    if let Some(json) = self.json(&engine, at, "to_json") {
                        self.same(
                            after,
                            &json,
                            at,
                            &format!("determinism: the {copy}'s content"),
                        );
                    }
                    self.same(
                        reverse,
                        &rev,
                        at,
                        &format!("determinism: the {copy}'s reverse"),
                    );
                }
                Err(e) => self.fail(at, "determinism", format!("the {copy} refused: {e}")),
            }
        }
        let mut varied = Vec::new();
        if batch.ids_from_change {
            varied.push(("another change ID", 2 * n, format!("conformance-{n}-other")));
        }
        if batch.reads_time {
            varied.push(("another time", 2 * n + 1000, change.clone()));
        }
        for (what, time_n, change) in varied {
            let Some(mut engine) = self.open_json(before, at, "determinism") else {
                return;
            };
            match engine.apply_raw_json(&ops, &self.ctx(time_n, &change)) {
                Ok(_) => {
                    if let Some(json) = self.json(&engine, at, "to_json")
                        && self.content(&json) == self.content(after)
                    {
                        self.fail(
                            at,
                            "determinism",
                            format!(
                                "under {what} the batch gives the same content, edit metadata aside"
                            ),
                        );
                    }
                }
                Err(e) => self.fail(at, "determinism", format!("under {what} refused: {e}")),
            }
        }
    }

    /// Takes a dirty checkpoint of the live engine and checks it over the earlier chunks.
    fn dirty(&mut self, live: &mut Live<E>, expected: &str, at: &str, check: &str) {
        if !live.engine.is_dirty() {
            self.fail(at, check, "is_dirty() is false after an edit");
        }
        let delta = live.engine.checkpoint_dirty();
        if live.engine.is_dirty() {
            self.fail(at, check, "is_dirty() is still true after checkpoint_dirty");
        }
        merge(&mut live.chunks, &delta);
        if let Some(reopened) = self.open(&delta.manifest, &live.chunks, at, check)
            && let Some(json) = self.json(&reopened, at, "to_json")
        {
            self.same(expected, &json, at, check);
        }
    }

    /// `to_json` → `from_json` → `to_json` is identical, and a full checkpoint reopens as the
    /// same content.
    fn snapshots(&mut self, engine: &E, json: &str, at: &str) {
        if let Some(copy) = self.open_json(json, at, "snapshot round-trip")
            && let Some(again) = self.json(&copy, at, "to_json")
            && again != json
        {
            let detail = diff(&parse(json), &parse(&again));
            let detail = if detail.is_empty() {
                "the JSON text differs (the same content, written differently)".to_owned()
            } else {
                detail
            };
            self.fail(at, "to_json → from_json → to_json is identical", detail);
        }
        if let Some(reopened) = self.reopen(engine, at, "checkpoint_full → open_checkpoint")
            && let Some(again) = self.json(&reopened, at, "to_json")
        {
            self.same(
                json,
                &again,
                at,
                "checkpoint_full → open_checkpoint gives the same content",
            );
        }
    }

    fn links(&mut self, engine: &E, at: &str) {
        match &self.fixture.links {
            Links::Source {
                part,
                resolve,
                missing,
            } => {
                let unknown = LinkCase::anchor(part.as_deref(), "conformance-no-such-anchor");
                for case in resolve {
                    if let Err(e) = engine.link_value(case.part.as_deref(), &case.at) {
                        let detail = format!("{} gives {e:?}", show(case));
                        self.failures.push(format!("[{at}] link_value: {detail}"));
                    }
                }
                for case in missing.iter().chain([&unknown]) {
                    let got = engine.link_value(case.part.as_deref(), &case.at);
                    if !matches!(got, Err(LinkError::MissingAddress)) {
                        let detail = format!("{} gives {got:?}, not MissingAddress", show(case));
                        self.failures.push(format!("[{at}] link_value: {detail}"));
                    }
                }
            }
            Links::NotSource(cases) => {
                let any = LinkCase::anchor(None, "conformance-anchor");
                for case in cases.iter().chain([&any]) {
                    let got = engine.link_value(case.part.as_deref(), &case.at);
                    if !matches!(got, Err(LinkError::WrongKind)) {
                        let detail = format!("{} gives {got:?}, not WrongKind", show(case));
                        self.failures.push(format!("[{at}] link_value: {detail}"));
                    }
                }
            }
        }
    }

    fn json(&mut self, engine: &E, at: &str, check: &str) -> Option<String> {
        match engine.to_json() {
            Ok(json) => Some(json),
            Err(e) => {
                self.fail(at, check, format!("refused: {e}"));
                None
            }
        }
    }

    fn open_json(&mut self, json: &str, at: &str, check: &str) -> Option<E> {
        match E::from_json(json, Some(&self.bytes)) {
            Ok(engine) => Some(engine),
            Err(e) => {
                self.fail(at, check, format!("from_json refused its own to_json: {e}"));
                None
            }
        }
    }

    fn reopen(&mut self, engine: &E, at: &str, check: &str) -> Option<E> {
        let full = engine.checkpoint_full();
        let chunks: HashMap<String, Vec<u8>> = full.dirty.into_iter().collect();
        self.open(&full.manifest, &chunks, at, check)
    }

    fn open(
        &mut self,
        manifest: &[u8],
        chunks: &HashMap<String, Vec<u8>>,
        at: &str,
        check: &str,
    ) -> Option<E> {
        let lookup = |key: &str| chunks.get(key).map(Vec::as_slice);
        match E::open_checkpoint(manifest, &lookup, Some(&self.fixture.assets)) {
            Ok(engine) => Some(engine),
            Err(e) => {
                self.fail(at, check, format!("open_checkpoint refused: {e}"));
                None
            }
        }
    }

    /// Fails `check` when the two JSON texts are different content, edit metadata aside.
    fn same_content(&mut self, expected: &str, actual: &str, at: &str, check: &str) {
        let (expected, actual) = (self.content(expected), self.content(actual));
        if expected != actual {
            let detail = diff(&expected, &actual);
            self.fail(at, check, detail);
        }
    }

    /// The JSON text's content without the fixture's edit metadata.
    fn content(&self, json: &str) -> Value {
        let mut value = parse(json);
        strip(&mut value, &self.fixture.edit_metadata);
        value
    }

    /// Fails `check` when the two JSON texts are different, edit metadata included.
    fn same(&mut self, expected: &str, actual: &str, at: &str, check: &str) {
        let (expected, actual) = (parse(expected), parse(actual));
        if expected != actual {
            let detail = diff(&expected, &actual);
            self.fail(at, check, detail);
        }
    }
}

fn merge(chunks: &mut HashMap<String, Vec<u8>>, delta: &CheckpointDelta) {
    for key in &delta.deleted {
        chunks.remove(key);
    }
    for (key, bytes) in &delta.dirty {
        chunks.insert(key.clone(), bytes.clone());
    }
}

fn strip(value: &mut Value, keys: &[&str]) {
    match value {
        Value::Object(map) => {
            map.retain(|key, _| !keys.contains(&key.as_str()));
            for v in map.values_mut() {
                strip(v, keys);
            }
        }
        Value::Array(items) => {
            for v in items {
                strip(v, keys);
            }
        }
        _ => {}
    }
}

fn parse(json: &str) -> Value {
    serde_json::from_str(json).unwrap_or_else(|e| Value::String(format!("<not JSON: {e}>")))
}

fn show(case: &LinkCase) -> String {
    let at = match &case.at {
        LinkAddress::Anchor { anchor } => format!("anchor {anchor:?}"),
        LinkAddress::Range { range } => format!("range {range:?}"),
    };
    match &case.part {
        Some(part) => format!("{at} in {part:?}"),
        None => at,
    }
}

/// At most this many differences are shown.
const MAX_DIFFS: usize = 8;

/// The first differences between `expected` and `actual`, one per line, by JSON path.
#[must_use]
pub fn diff(expected: &Value, actual: &Value) -> String {
    let mut lines = Vec::new();
    walk(expected, actual, &mut String::from("$"), &mut lines);
    let mut out = String::new();
    for line in lines.iter().take(MAX_DIFFS) {
        let _ = write!(out, "\n    {line}");
    }
    if lines.len() > MAX_DIFFS {
        let _ = write!(out, "\n    … and {} more", lines.len() - MAX_DIFFS);
    }
    out
}

fn walk(expected: &Value, actual: &Value, path: &mut String, out: &mut Vec<String>) {
    if out.len() > MAX_DIFFS {
        return;
    }
    match (expected, actual) {
        (Value::Object(a), Value::Object(b)) => {
            for (key, va) in a {
                let len = path.len();
                let _ = write!(path, ".{key}");
                match b.get(key) {
                    Some(vb) => walk(va, vb, path, out),
                    None => out.push(format!(
                        "{path}: expected {}, missing",
                        short(&va.to_string())
                    )),
                }
                path.truncate(len);
            }
            for (key, vb) in b {
                if !a.contains_key(key) {
                    out.push(format!(
                        "{path}.{key}: unexpected {}",
                        short(&vb.to_string())
                    ));
                }
            }
        }
        (Value::Array(a), Value::Array(b)) => {
            for (i, (va, vb)) in a.iter().zip(b).enumerate() {
                let len = path.len();
                let _ = write!(path, "[{i}]");
                walk(va, vb, path, out);
                path.truncate(len);
            }
            if a.len() != b.len() {
                out.push(format!(
                    "{path}: expected {} items, got {}",
                    a.len(),
                    b.len()
                ));
            }
        }
        _ if expected != actual => out.push(format!(
            "{path}: expected {}, got {}",
            short(&expected.to_string()),
            short(&actual.to_string())
        )),
        _ => {}
    }
}

fn short(text: &str) -> String {
    const MAX: usize = 160;
    if text.chars().count() <= MAX {
        text.to_owned()
    } else {
        let cut: String = text.chars().take(MAX).collect();
        format!("{cut}…")
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::diff;

    #[test]
    fn a_diff_names_each_path_that_differs() {
        let a = json!({ "x": 1, "list": [1, 2, 3], "gone": true });
        let b = json!({ "x": 2, "list": [1, 5], "new": null });
        let d = diff(&a, &b);
        assert!(d.contains("$.x: expected 1, got 2"), "{d}");
        assert!(d.contains("$.list[1]: expected 2, got 5"), "{d}");
        assert!(d.contains("$.list: expected 3 items, got 2"), "{d}");
        assert!(d.contains("$.gone: expected true, missing"), "{d}");
        assert!(d.contains("$.new: unexpected null"), "{d}");
        assert!(diff(&a, &a).is_empty());
    }
}
