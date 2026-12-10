//! Why the engine refused something: re-exports the unified [`usual_base::Error`].

pub use usual_base::Error;

pub(crate) fn duplicate(id: &str) -> Error {
    Error::new(
        "duplicate_id",
        format!("{id:?} is already used in this deck"),
    )
}

pub(crate) fn locked_against(id: &str, what: &str) -> Error {
    Error::new("locked", format!("{id:?} is locked against {what}"))
}
