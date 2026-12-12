//! A toy engine the core has never heard of: a tab of named counters. It implements the engine
//! contract (`usual_base::TabEngine`, decision 0040) and is built into its own wasm module with
//! the document engine by `usual_bundle::bundle!` (decision 0041), so a workbook can hold
//! documents and tallies, apply one change across both, and link to a count.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use usual_base::{
    ApplyCtx, Assets, CheckpointDelta, ChunkedCheckpoint, Engine, Error, JsonSnapshot, LinkAddress,
    LinkError, LinkScalar, LinkValue, Result, TabEngine, TabSpan,
};

/// One operation on a tally.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Op {
    /// Adds `by` (which may be negative) to a counter, made at 0 if new.
    Add { counter: String, by: i64 },
    /// Sets a counter, or removes it with `null`.
    Set { counter: String, value: Option<i64> },
}

/// A tab of named counters. None is ever below 0.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tally {
    pub counters: BTreeMap<String, i64>,
    #[serde(skip)]
    dirty: bool,
}

impl Tally {
    fn apply_one(&mut self, op: Op) -> Result<Op> {
        Ok(match op {
            Op::Add { counter, by } => {
                let was = self.counters.get(&counter).copied();
                let now = was.unwrap_or(0) + by;
                if now < 0 {
                    return Err(Error::invalid(format!("{counter} would be below 0.")));
                }
                self.counters.insert(counter.clone(), now);
                // A counter the add made goes again with its reverse.
                match was {
                    Some(_) => Op::Add { counter, by: -by },
                    None => Op::Set {
                        counter,
                        value: None,
                    },
                }
            }
            Op::Set { counter, value } => {
                if value.is_some_and(|v| v < 0) {
                    return Err(Error::invalid(format!("{counter} would be below 0.")));
                }
                let was = match value {
                    Some(v) => self.counters.insert(counter.clone(), v),
                    None => self.counters.remove(&counter),
                };
                Op::Set {
                    counter,
                    value: was,
                }
            }
        })
    }
}

impl Engine for Tally {
    /// All the operations or none; the reverse in the order to apply it.
    fn apply_raw_json(&mut self, ops_json: &str, _ctx: &ApplyCtx<'_>) -> Result<String> {
        let ops: Vec<Op> =
            serde_json::from_str(ops_json).map_err(|e| Error::invalid(e.to_string()))?;
        let before = self.counters.clone();
        let mut reverse = Vec::with_capacity(ops.len());
        for op in ops {
            match self.apply_one(op) {
                Ok(undo) => reverse.push(undo),
                Err(e) => {
                    self.counters = before;
                    return Err(e);
                }
            }
        }
        self.dirty = true;
        reverse.reverse();
        serde_json::to_string(&reverse).map_err(|e| Error::invalid(e.to_string()))
    }

    fn asset_ids(&self) -> BTreeSet<String> {
        BTreeSet::new()
    }
}

/// The whole tally is its manifest: a toy needs no chunks.
impl ChunkedCheckpoint for Tally {
    fn checkpoint_full(&self) -> CheckpointDelta {
        CheckpointDelta {
            manifest: serde_json::to_vec(&self.counters).unwrap_or_default(),
            dirty: Vec::new(),
            deleted: Vec::new(),
        }
    }

    fn is_dirty(&self) -> bool {
        self.dirty
    }

    fn checkpoint_dirty(&mut self) -> CheckpointDelta {
        self.dirty = false;
        self.checkpoint_full()
    }

    fn from_checkpoint<'a>(
        manifest: &[u8],
        _chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> Result<Self> {
        let counters = serde_json::from_slice(manifest)
            .map_err(|e| Error::new("invalid_file", e.to_string()))?;
        Ok(Self {
            counters,
            dirty: false,
        })
    }
}

impl TabEngine for Tally {
    const KIND: &'static str = "tally";
    const SPAN: TabSpan = TabSpan::One;
    const TAB_KINDS: &'static [&'static str] = &["tally"];

    fn create() -> Result<Self> {
        Ok(Self::default())
    }

    fn open_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        _assets: Option<&Assets>,
    ) -> Result<Self> {
        Self::from_checkpoint(manifest, chunks)
    }

    fn share_assets(&mut self, _store: &mut Assets) {}

    /// A counter's count, by its name as an anchor.
    fn link_value(&self, _part: Option<&str>, at: &LinkAddress) -> Result<LinkValue, LinkError> {
        let LinkAddress::Anchor { anchor } = at else {
            return Err(LinkError::MissingAddress);
        };
        let n = self.counters.get(anchor).ok_or(LinkError::MissingAddress)?;
        #[allow(clippy::cast_precision_loss, reason = "a toy's counts are small")]
        Ok(LinkValue::Value {
            value: LinkScalar::Number(*n as f64),
            format: None,
            text: None,
        })
    }
}

impl JsonSnapshot for Tally {
    fn from_json(json: &str, _assets: Option<&BTreeMap<String, Vec<u8>>>) -> Result<Self> {
        serde_json::from_str(json).map_err(|e| Error::new("invalid_file", e.to_string()))
    }

    fn to_json(&self) -> Result<String> {
        serde_json::to_string(self).map_err(|e| Error::invalid(e.to_string()))
    }
}

// The wasm module: a headless workbook runtime holding documents and tallies.
usual_bundle::bundle![
    usual_bundle::EngineKind::with_json::<usual_docs::Document>(),
    usual_bundle::EngineKind::with_json::<Tally>(),
];
