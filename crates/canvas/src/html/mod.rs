//! Frame HTML: the parser, the element tree with stable ids, byte-exact writing, the render and
//! agent forms, element operations and reads (spec/canvas/elements.md, agents.md).

mod builder;
mod entities;
#[allow(dead_code)] // the void and raw-text tables are for the serializer (next commit)
mod names;
mod tokenizer;
mod tree;

pub use builder::{FragmentContext, parse_document, parse_fragment};
pub use tree::*;
#[cfg(test)]
pub(crate) mod dump;

#[cfg(test)]
mod tests;
