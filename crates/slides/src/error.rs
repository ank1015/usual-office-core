//! Why the engine refused something: a code that stays the same between versions (the README's
//! table) and a message for people.

use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    code: &'static str,
    message: String,
    details: Option<serde_json::Value>,
}

impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            details: None,
        }
    }

    /// The same error with details: `conflict` gives `{ revisions: [{ id, revision }] }`.
    #[must_use]
    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn details(&self) -> Option<&serde_json::Value> {
        self.details.as_ref()
    }

    /// `not_found`, `duplicate_id`, `invalid_value`, `locked`, `conflict`, `too_large`,
    /// `in_use`, `kept` or `invalid_file`.
    pub fn code(&self) -> &'static str {
        self.code
    }

    pub fn message(&self) -> &str {
        &self.message
    }

    pub fn invalid_file(message: impl Into<String>) -> Self {
        Self::new("invalid_file", message)
    }

    pub fn not_found(what: &str, id: &str) -> Self {
        Self::new("not_found", format!("there is no {what} {id:?}"))
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid_value", message)
    }

    pub fn duplicate(id: &str) -> Self {
        Self::new(
            "duplicate_id",
            format!("{id:?} is already used in this deck"),
        )
    }

    pub fn locked(id: &str, what: &str) -> Self {
        Self::new("locked", format!("{id:?} is locked against {what}"))
    }

    pub fn kept(id: &str) -> Self {
        Self::new(
            "kept",
            format!("{id:?} is kept as the file has it and cannot be edited"),
        )
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for Error {}
