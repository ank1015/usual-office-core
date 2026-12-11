//! Why the engine refused something: re-exports the unified [`usual_base::Error`].

pub use usual_base::{Error, Result};

/// Refusal when a named canvas frame is locked.
pub(crate) fn locked_frame(frame: &str) -> Error {
    Error::locked(format!("frame {frame:?} is locked"))
}
