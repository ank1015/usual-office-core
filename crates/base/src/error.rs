//! Unified engine error type and canonical JSON wire encoding across all engines.

use std::fmt;

use serde::Serialize;

/// A refusal from any engine: a stable error code, a human message, and optional structured
/// details (`conflict` revisions/frames, `inline_data` items, `in_use` users, etc.).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
    pub details: Option<serde_json::Value>,
}

/// Convenience result alias using [`Error`].
pub type Result<T, E = Error> = std::result::Result<T, E>;

impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            details: None,
        }
    }

    #[must_use]
    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn code(&self) -> &'static str {
        self.code
    }

    pub fn message(&self) -> &str {
        &self.message
    }

    pub fn details(&self) -> Option<&serde_json::Value> {
        self.details.as_ref()
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid_value", message)
    }

    pub fn invalid_value(message: impl Into<String>) -> Self {
        Self::new("invalid_value", message)
    }

    pub fn invalid_structure(message: impl Into<String>) -> Self {
        Self::new("invalid_structure", message)
    }

    pub fn invalid_file(message: impl Into<String>) -> Self {
        Self::new("invalid_file", message)
    }

    pub fn not_found(what: &str, id: &str) -> Self {
        Self::new("not_found", format!("there is no {what} {id:?}"))
    }

    pub fn not_found_msg(message: impl Into<String>) -> Self {
        Self::new("not_found", message)
    }

    pub fn duplicate_id(id: &str) -> Self {
        Self::new("duplicate_id", format!("the id {id:?} is already used"))
    }

    pub fn locked(message: impl Into<String>) -> Self {
        Self::new("locked", message)
    }

    pub fn too_large(message: impl Into<String>) -> Self {
        Self::new("too_large", message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new("conflict", message)
    }

    pub fn in_use(message: impl Into<String>) -> Self {
        Self::new("in_use", message)
    }

    pub fn kept(id: &str) -> Self {
        Self::new(
            "kept",
            format!("{id:?} is kept as the file has it and cannot be edited"),
        )
    }

    /// Re-labels the same message as `invalid_file`.
    #[must_use]
    pub fn in_file(self) -> Self {
        Self::new("invalid_file", self.message)
    }

    /// Encodes the error in the canonical WASM wire JSON format:
    /// `{"code": "...", "message": "...", "details"?: ...}`.
    pub fn to_json_wire(&self) -> String {
        to_json_wire(self.code, &self.message, self.details.as_ref())
    }
}

/// Encodes any `(code, message, details)` error tuple into the canonical WASM wire JSON format.
pub fn to_json_wire(code: &str, message: &str, details: Option<&serde_json::Value>) -> String {
    #[derive(Serialize)]
    struct Wire<'a> {
        code: &'a str,
        message: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        details: Option<&'a serde_json::Value>,
    }
    serde_json::to_string(&Wire {
        code,
        message,
        details,
    })
    .unwrap_or_else(|_| r#"{"code":"unknown","message":"failed to serialize error"}"#.to_owned())
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Error {}
