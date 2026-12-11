//! Shared foundational primitives, codecs, errors, validation, and protocol types across all
//! Usual Office engines.

pub mod asset;
pub mod bin;
pub mod color;
#[cfg(feature = "testing")]
pub mod conformance;
pub mod ctx;
pub mod date;
pub mod de;
pub mod engine;
pub mod error;
pub mod hash;
pub mod image;
pub mod inflate;
pub mod protocol;
pub mod sort;
pub mod validate;

pub use asset::{Assets, Bytes};
pub use bin::{
    CheckpointDelta, ChunkedCheckpoint, decode_checkpoint, encode_checkpoint, open_packed,
    pack_checkpoint, pack_checkpoint_batch, unpack_checkpoint, unpack_checkpoint_batch,
};
pub use ctx::ApplyCtx;
pub use engine::{Engine, JsonSnapshot, SharedPart, TabEngine, TabSpan};
pub use error::{Error, Result};
pub use image::ImageFormat;
pub use protocol::{
    Author, AuthorKind, Border, BorderEdge, BorderLines, BorderStyle, Change, Comment, LinkAddress,
    LinkCell, LinkColumn, LinkError, LinkParagraph, LinkReference, LinkScalar, LinkState,
    LinkValue, Time,
};
pub use rustc_hash::{FxBuildHasher, FxHashMap, FxHashSet};
