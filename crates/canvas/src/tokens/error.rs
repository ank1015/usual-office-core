//! Why a token or theme operation was refused.

use std::fmt;

/// The kind of refusal, as the spec's code strings name it (README, CANVAS-TOKEN).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Code {
    NotFound,
    DuplicateId,
    InvalidValue,
    TooLarge,
    /// Another token's value names this token (CANVAS-TOKEN-006).
    Aliased,
    /// An alias chain does not end at a value (CANVAS-TOKEN-003).
    AliasLoop,
}

/// A refused token or theme operation. A refused operation changes nothing.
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

    /// The code string: `not_found`, `duplicate_id`, `invalid_value`, `too_large`, `aliased` or
    /// `alias_loop`.
    pub fn code(&self) -> &'static str {
        match self.code {
            Code::NotFound => "not_found",
            Code::DuplicateId => "duplicate_id",
            Code::InvalidValue => "invalid_value",
            Code::TooLarge => "too_large",
            Code::Aliased => "aliased",
            Code::AliasLoop => "alias_loop",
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
