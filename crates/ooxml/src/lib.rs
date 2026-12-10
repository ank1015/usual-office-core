//! What Office's files are made of: a zip of XML parts (Office Open XML, ECMA-376). Written and
//! read here by hand: a zip writer and reader with CRC-32, OPC packages, and XML.

pub mod opc;
pub mod tree;
pub mod xml;
pub mod zip;
