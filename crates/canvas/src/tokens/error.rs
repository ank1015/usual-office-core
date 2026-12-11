//! Why a token or theme operation was refused: re-exports the unified [`usual_base::Error`].

/// A refused token or theme operation. A refused operation changes nothing.
pub type Error = usual_base::Error;

/// Shared code constants for token refusals.
pub mod code {
    pub const NOT_FOUND: &str = "not_found";
    pub const DUPLICATE_ID: &str = "duplicate_id";
    pub const INVALID_VALUE: &str = "invalid_value";
    pub const TOO_LARGE: &str = "too_large";
    pub const ALIASED: &str = "aliased";
    pub const ALIAS_LOOP: &str = "alias_loop";
}
