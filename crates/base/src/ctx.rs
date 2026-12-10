//! Explicit per-apply context passed at engine boundaries (zero TLS).

use crate::{Assets, Author, Time};

/// Context passed into engine `apply` calls: explicit assets store, optional clock time, optional
/// author, and optional change ID. Foundation for the unified `Engine` trait.
#[derive(Debug, Clone, Copy)]
pub struct ApplyCtx<'a> {
    pub assets: &'a Assets,
    pub time: Option<Time>,
    pub author: Option<&'a Author>,
    pub change_id: Option<&'a str>,
}

impl<'a> ApplyCtx<'a> {
    pub const fn new(assets: &'a Assets) -> Self {
        Self {
            assets,
            time: None,
            author: None,
            change_id: None,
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
}
