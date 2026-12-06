//! Frame HTML: the parser, the element tree with stable ids, byte-exact writing, the render and
//! agent forms, element operations and reads (spec/canvas/elements.md, agents.md).

mod builder;
mod doc;
mod edit;
mod entities;
mod error;
mod forms;
mod guard;
mod ident;
mod names;
mod ops;
mod reads;
mod selector;
mod serialize;
mod stream;
mod style;
mod tokenizer;
mod tree;

pub use builder::{FragmentContext, parse_document, parse_fragment};
pub use doc::{Env, FrameDoc, InlineCheck, WriteOptions, element_changes, element_id};
pub use error::{Budget, HtmlError, Issue, limits};
pub use forms::{AgentHook, AssetRef, FormContext, Rendered, Unmarked};
pub use guard::{
    EditKind, EditSize, InlineItem, added_inline_data, check_inline_data, decode_escaped,
    display_text, edit_size, looks_escaped, repair_escaped,
};
pub use ident::parse_element_id;
pub use ops::{
    Applied, ElementChanges, ElementOp, ElementRef, Form, OrderedMap, Place, PlaceKind, RenameIds,
    RenamedId, Restack, SourceEdit,
};
pub use reads::{
    Ancestor, AttributeEntry, ChildNode, ElementEntry, Hyperlink, Outline, OutlineOptions,
    ReadHtml, ReadHtmlOptions, ReadMatch, SearchHit, SearchIn, TreeEntry,
};
pub use selector::{Selected, Selector};
pub use serialize::{escape_attr, escape_text, inner_html, outer_html};
pub use tree::*;
#[cfg(test)]
pub(crate) mod dump;

#[cfg(test)]
mod tests;
