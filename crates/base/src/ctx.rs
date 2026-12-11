//! Explicit per-apply context passed at engine boundaries (zero TLS).

use std::any::Any;
use std::collections::BTreeMap;

use crate::{Assets, Author, Time};

/// Context passed into engine `apply` calls: explicit assets store, optional clock time, optional
/// author, optional change ID, accepted-replay flag, optional optimistic-concurrency revisions, and
/// the access of the person applying the change.
#[derive(Debug, Clone, Copy)]
pub struct ApplyCtx<'a> {
    pub assets: &'a Assets,
    pub time: Option<Time>,
    pub author: Option<&'a Author>,
    pub change_id: Option<&'a str>,
    pub accepted: bool,
    pub if_revision: Option<&'a BTreeMap<String, u64>>,
    /// What the person applying the change has unlocked, in the engine's own type (for the
    /// sheets, `usual_sheets::Access`: the protected sheets and ranges they unlocked). It belongs
    /// to the person, not the file (decision 0037), and only the engine that defines the type
    /// reads it. Ignored when `accepted`: an accepted change was checked where it was made.
    pub access: Option<&'a dyn Any>,
}

impl<'a> ApplyCtx<'a> {
    pub const fn new(assets: &'a Assets) -> Self {
        Self {
            assets,
            time: None,
            author: None,
            change_id: None,
            accepted: false,
            if_revision: None,
            access: None,
        }
    }

    #[must_use]
    pub const fn with_time(mut self, time: Time) -> Self {
        self.time = Some(time);
        self
    }

    #[must_use]
    pub const fn with_author(mut self, author: &'a Author) -> Self {
        self.author = Some(author);
        self
    }

    #[must_use]
    pub const fn with_change_id(mut self, change_id: &'a str) -> Self {
        self.change_id = Some(change_id);
        self
    }

    #[must_use]
    pub const fn with_accepted(mut self, accepted: bool) -> Self {
        self.accepted = accepted;
        self
    }

    #[must_use]
    pub const fn with_access(mut self, access: &'a dyn Any) -> Self {
        self.access = Some(access);
        self
    }

    #[must_use]
    pub const fn with_if_revision(mut self, if_revision: &'a BTreeMap<String, u64>) -> Self {
        self.if_revision = Some(if_revision);
        self
    }
}
