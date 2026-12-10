//! The package around the parts (ECMA-376 Part 2, Open Packaging Conventions): which part has
//! which content type, and the relationships from each part to others.
//!
//! Part names here have no leading `/` (`ppt/slides/slide1.xml`), as zip names them.

use crate::tree::{self, Out};

pub const RELATIONSHIPS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
pub const CONTENT_TYPES: &str = "http://schemas.openxmlformats.org/package/2006/content-types";
pub const RELATIONSHIPS_TYPE: &str = "application/vnd.openxmlformats-package.relationships+xml";

#[cfg(feature = "serde")]
#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_false(value: &bool) -> bool {
    !*value
}

/// A relationship from a part.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Relationship {
    pub id: String,
    /// Its type, the whole URI.
    pub kind: String,
    /// The part it names, or the address outside the package.
    pub target: String,
    #[cfg_attr(feature = "serde", serde(default, skip_serializing_if = "is_false"))]
    pub external: bool,
    /// Its `Target` as the file wrote it, written again while it still names the same part.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "String::is_empty")
    )]
    pub written: String,
}

/// The relationships part of a part (`_rels/.rels` for the package, with `source` empty).
pub fn rels_path(source: &str) -> String {
    match source.rsplit_once('/') {
        Some((dir, file)) => format!("{dir}/_rels/{file}.rels"),
        None if source.is_empty() => "_rels/.rels".to_owned(),
        None => format!("_rels/{source}.rels"),
    }
}

fn dir_of(source: &str) -> &str {
    source.rsplit_once('/').map_or("", |(dir, _)| dir)
}

/// The part a relative target from `source` names, or `None` when it leaves the package.
pub fn resolve(source: &str, target: &str) -> Option<String> {
    let target = target.split('#').next().unwrap_or(target);
    let absolute = if let Some(t) = target.strip_prefix('/') {
        t.to_owned()
    } else if dir_of(source).is_empty() {
        target.to_owned()
    } else {
        format!("{}/{target}", dir_of(source))
    };
    let mut pieces: Vec<&str> = Vec::new();
    for piece in absolute.split('/') {
        match piece {
            "" | "." => {}
            ".." => {
                pieces.pop()?;
            }
            _ => pieces.push(piece),
        }
    }
    Some(pieces.join("/"))
}

/// The relative target from `source` to the part `target`, as Office writes it.
pub fn relative(source: &str, target: &str) -> String {
    let from: Vec<&str> = dir_of(source)
        .split('/')
        .filter(|p| !p.is_empty())
        .collect();
    let to: Vec<&str> = target.split('/').collect();
    let common = from
        .iter()
        .zip(&to)
        .take_while(|(a, b)| a == b)
        .count()
        .min(to.len().saturating_sub(1));
    let mut out = String::new();
    for _ in common..from.len() {
        out.push_str("../");
    }
    out.push_str(&to[common..].join("/"));
    out
}

/// Reads a relationships part of the part `source`.
///
/// # Errors
///
/// When it is not XML.
pub fn parse_relationships(bytes: &[u8], source: &str) -> Result<Vec<Relationship>, String> {
    let root = tree::parse(tree::text_of(bytes)?)?;
    let mut out = Vec::new();
    for r in root.elements().filter(|r| r.local == "Relationship") {
        let (Some(id), Some(kind), Some(target)) = (r.attr("Id"), r.attr("Type"), r.attr("Target"))
        else {
            continue;
        };
        let external = r.attr("TargetMode") == Some("External");
        let resolved = if external {
            target.to_owned()
        } else {
            resolve(source, target).unwrap_or_else(|| target.to_owned())
        };
        out.push(Relationship {
            id: id.to_owned(),
            kind: kind.to_owned(),
            target: resolved,
            external,
            written: target.to_owned(),
        });
    }
    Ok(out)
}

/// Writes a relationships part of the part `source`.
pub fn write_relationships(rels: &[Relationship], source: &str) -> Vec<u8> {
    let mut out = Out::new();
    out.start("Relationships", &[("xmlns", RELATIONSHIPS)]);
    for r in rels {
        let target = if r.external || resolve(source, &r.written).as_deref() == Some(&r.target) {
            r.written.clone()
        } else {
            relative(source, &r.target)
        };
        let mut attrs = vec![
            ("Id", r.id.as_str()),
            ("Type", r.kind.as_str()),
            ("Target", target.as_str()),
        ];
        if r.external {
            attrs.push(("TargetMode", "External"));
        }
        out.start("Relationship", &attrs);
        out.end("Relationship");
    }
    out.end("Relationships");
    out.finish()
}

/// `[Content_Types].xml`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ContentTypes {
    /// By extension, lower case, without the dot.
    pub defaults: Vec<(String, String)>,
    /// By part name.
    pub overrides: Vec<(String, String)>,
}

impl ContentTypes {
    /// # Errors
    ///
    /// When it is not XML.
    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        let root = tree::parse(tree::text_of(bytes)?)?;
        let mut types = Self::default();
        for e in root.elements() {
            match (e.local.as_str(), e.attr("ContentType")) {
                ("Default", Some(t)) => {
                    if let Some(ext) = e.attr("Extension") {
                        types
                            .defaults
                            .push((ext.to_ascii_lowercase(), t.to_owned()));
                    }
                }
                ("Override", Some(t)) => {
                    if let Some(part) = e.attr("PartName") {
                        let part = part.trim_start_matches('/').to_owned();
                        types.overrides.push((part, t.to_owned()));
                    }
                }
                _ => {}
            }
        }
        Ok(types)
    }

    /// A part's content type: its override, or its extension's default.
    pub fn type_of(&self, part: &str) -> Option<&str> {
        if let Some((_, t)) = self
            .overrides
            .iter()
            .find(|(p, _)| p.eq_ignore_ascii_case(part))
        {
            return Some(t);
        }
        let ext = part.rsplit_once('.')?.1.to_ascii_lowercase();
        self.defaults
            .iter()
            .find(|(e, _)| *e == ext)
            .map(|(_, t)| t.as_str())
    }

    pub fn write(&self) -> Vec<u8> {
        let mut out = Out::new();
        out.start("Types", &[("xmlns", CONTENT_TYPES)]);
        for (ext, t) in &self.defaults {
            out.start(
                "Default",
                &[("Extension", ext.as_str()), ("ContentType", t.as_str())],
            );
            out.end("Default");
        }
        for (part, t) in &self.overrides {
            let name = format!("/{part}");
            out.start(
                "Override",
                &[("PartName", name.as_str()), ("ContentType", t.as_str())],
            );
            out.end("Override");
        }
        out.end("Types");
        out.finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn targets_resolve_and_are_written_relative_again() {
        assert_eq!(
            resolve("ppt/slides/slide1.xml", "../media/image1.png").as_deref(),
            Some("ppt/media/image1.png")
        );
        assert_eq!(
            resolve("", "ppt/presentation.xml").as_deref(),
            Some("ppt/presentation.xml")
        );
        assert_eq!(
            relative("ppt/slides/slide1.xml", "ppt/media/image1.png"),
            "../media/image1.png"
        );
        assert_eq!(
            relative("ppt/presentation.xml", "ppt/slides/slide1.xml"),
            "slides/slide1.xml"
        );
        assert_eq!(relative("", "docProps/core.xml"), "docProps/core.xml");
        assert_eq!(
            rels_path("ppt/presentation.xml"),
            "ppt/_rels/presentation.xml.rels"
        );
        assert_eq!(rels_path(""), "_rels/.rels");
    }
}
