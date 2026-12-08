//! Who applies a batch, when, and against which revisions (README, CANVAS-AGENT-001, -004).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::util::{check_time, utf16_len};

/// A person or an agent. Copied whole wherever the engine records who did something.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Author {
    pub id: String,
    pub kind: AuthorKind,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "lowercase")]
pub enum AuthorKind {
    Person,
    Agent,
}

impl Author {
    pub fn check(&self) -> Result<()> {
        let id = utf16_len(&self.id);
        if !(1..=128).contains(&id) {
            return Err(Error::invalid("an author's id is 1 to 128 characters"));
        }
        let name = utf16_len(&self.name);
        if !(1..=100).contains(&name) {
            return Err(Error::invalid("an author's name is 1 to 100 characters"));
        }
        Ok(())
    }

    /// Whether two authors are the same one (by id and kind).
    pub fn same(&self, other: &Author) -> bool {
        self.id == other.id && self.kind == other.kind
    }
}

/// `{ author, at, ifRevision?, change? }`, as the caller sends it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct ContextInput {
    pub author: Author,
    pub at: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional, type = "Record<string, number>"))]
    pub if_revision: Option<BTreeMap<String, f64>>,
    /// The ID of the change the batch is part of (CHANGE-ENV-001): the element ids the batch
    /// creates are worked out from it (CHANGE-ID-001). Without it, a frame's counter gives them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub change: Option<String>,
}

/// A checked context.
#[derive(Debug, Clone, PartialEq)]
pub struct Context {
    pub author: Author,
    pub at: u64,
    pub if_revision: BTreeMap<String, u64>,
    pub change: Option<String>,
}

impl Context {
    pub fn new(author: Author, at: u64) -> Self {
        Self {
            author,
            at,
            if_revision: BTreeMap::new(),
            change: None,
        }
    }

    pub fn from_input(input: ContextInput) -> Result<Self> {
        input.author.check()?;
        let at = check_time(input.at)?;
        let mut if_revision = BTreeMap::new();
        for (frame, revision) in input.if_revision.unwrap_or_default() {
            if !revision.is_finite() || revision < 0.0 || revision.fract() != 0.0 {
                return Err(Error::invalid("a revision is a whole number"));
            }
            #[allow(clippy::cast_sign_loss, clippy::cast_possible_truncation)]
            if_revision.insert(frame, revision as u64);
        }
        if let Some(change) = &input.change
            && !(1..=64).contains(&change.chars().count())
        {
            return Err(Error::invalid("a change's id is 1 to 64 characters"));
        }
        Ok(Self {
            author: input.author,
            at,
            if_revision,
            change: input.change,
        })
    }

    /// The context of a batch that is part of a change (CHANGE-ID-001).
    #[must_use]
    pub fn in_change(mut self, change: &str) -> Self {
        self.change = Some(change.to_owned());
        self
    }

    #[must_use]
    pub fn if_revision(mut self, frame: &str, revision: u64) -> Self {
        self.if_revision.insert(frame.to_owned(), revision);
        self
    }
}
