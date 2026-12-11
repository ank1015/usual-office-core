//! Why a change or workbook operation was refused: re-exports [`usual_base::Error`].

pub use usual_base::{Error, Result};

pub(crate) fn missing(message: impl Into<String>) -> Error {
    Error::new("not_found", message)
}

pub(crate) fn taken(message: impl Into<String>) -> Error {
    Error::new("name_taken", message)
}
