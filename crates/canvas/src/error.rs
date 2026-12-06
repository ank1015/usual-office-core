//! Why the engine refused something: a code that stays the same between versions (README's
//! table, and the codes each spec file adds), a message for people, and for some codes details
//! a caller acts on (`conflict`'s `frames`, `inline_data`'s `items`, `text_ambiguous`'s `count`).

use std::fmt;

/// A refusal. A refused batch changes nothing.
#[derive(Debug, Clone, PartialEq)]
pub struct Error {
    code: String,
    message: String,
    details: Option<serde_json::Value>,
}

impl Error {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_owned(),
            message: message.into(),
            details: None,
        }
    }

    #[must_use]
    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn code(&self) -> &str {
        &self.code
    }

    pub fn message(&self) -> &str {
        &self.message
    }

    pub fn details(&self) -> Option<&serde_json::Value> {
        self.details.as_ref()
    }

    pub fn not_found(what: &str, id: &str) -> Self {
        Self::new("not_found", format!("there is no {what} {id:?}"))
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid_value", message)
    }

    pub fn duplicate_id(id: &str) -> Self {
        Self::new(
            "duplicate_id",
            format!("the id {id:?} is already used in this canvas"),
        )
    }

    pub fn locked(frame: &str) -> Self {
        Self::new("locked", format!("frame {frame:?} is locked"))
    }

    pub fn too_large(message: impl Into<String>) -> Self {
        Self::new("too_large", message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new("conflict", message)
    }

    /// The same refusal reported as a file problem (CANVAS-MODEL-002), naming where it was.
    #[must_use]
    pub fn in_file(self) -> Self {
        Self::new("invalid_file", self.message)
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Error {}

pub type Result<T, E = Error> = std::result::Result<T, E>;

impl From<crate::html::HtmlError> for Error {
    fn from(e: crate::html::HtmlError) -> Self {
        Self {
            code: e.code.to_owned(),
            message: e.message,
            details: e.details,
        }
    }
}
