//! Why a component operation was refused.

use std::fmt;

/// The kind of refusal: the README's shared codes and the ones CANVAS-COMP adds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Code {
    NotFound,
    DuplicateId,
    InvalidValue,
    Locked,
    Conflict,
    TooLarge,
    /// A library component is changed on its library tab.
    Linked,
    /// The component is soft-deleted.
    Deleted,
    /// A template would contain itself, or nest deeper than allowed.
    Nesting,
    /// An import would replace a component of this tab with the same id.
    IdClash,
}

/// A refused component operation. A refused operation changes nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub code: Code,
    pub message: String,
}

impl Error {
    pub(crate) fn new(code: Code, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub(crate) fn invalid(message: impl Into<String>) -> Self {
        Self::new(Code::InvalidValue, message)
    }

    pub(crate) fn not_found(message: impl Into<String>) -> Self {
        Self::new(Code::NotFound, message)
    }

    /// The code string.
    pub fn code(&self) -> &'static str {
        match self.code {
            Code::NotFound => "not_found",
            Code::DuplicateId => "duplicate_id",
            Code::InvalidValue => "invalid_value",
            Code::Locked => "locked",
            Code::Conflict => "conflict",
            Code::TooLarge => "too_large",
            Code::Linked => "linked",
            Code::Deleted => "deleted",
            Code::Nesting => "nesting",
            Code::IdClash => "id_clash",
        }
    }

    /// What was wrong.
    pub fn message(&self) -> &str {
        &self.message
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code(), self.message)
    }
}

impl std::error::Error for Error {}

impl From<crate::tokens::Error> for Error {
    fn from(error: crate::tokens::Error) -> Self {
        let code = match error.code() {
            "not_found" => Code::NotFound,
            "duplicate_id" => Code::DuplicateId,
            "too_large" => Code::TooLarge,
            _ => Code::InvalidValue,
        };
        Error::new(code, error.message)
    }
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
