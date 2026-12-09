//! What Office's files are made of: a zip of XML parts (Office Open XML, ECMA-376). Written and
//! read here by hand, as the engine takes no crate beyond serde (`boundaries.json`): a zip
//! writer and reader with CRC-32, an inflater for the parts other apps compress, and XML.

pub mod asset;
pub mod date;
pub mod inflate;
pub mod opc;
pub mod sort;
pub mod tree;
pub mod xml;
pub mod zip;
