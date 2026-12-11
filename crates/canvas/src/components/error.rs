//! Why a component operation was refused: re-exports the unified [`usual_base::Error`].

/// A refused component operation. A refused operation changes nothing.
pub type Error = usual_base::Error;

/// Shared code constants for component refusals.
pub mod code {
    pub const NOT_FOUND: &str = "not_found";
    pub const DUPLICATE_ID: &str = "duplicate_id";
    pub const INVALID_VALUE: &str = "invalid_value";
    pub const LOCKED: &str = "locked";
    pub const CONFLICT: &str = "conflict";
    pub const TOO_LARGE: &str = "too_large";
    pub const LINKED: &str = "linked";
    pub const DELETED: &str = "deleted";
    pub const NESTING: &str = "nesting";
    pub const ID_CLASH: &str = "id_clash";
}

/// A warning that did not refuse the batch (CANVAS-COMP-026, CANVAS-AGENT-024).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Issue {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub frame: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub element: Option<String>,
    /// The component the issue is about.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub id: Option<String>,
}

impl Issue {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Issue {
            code,
            message: message.into(),
            frame: None,
            element: None,
            id: None,
        }
    }

    pub(crate) fn about(mut self, component: &str) -> Self {
        self.id = Some(component.to_owned());
        self
    }
}
