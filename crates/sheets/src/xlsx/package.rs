use crate::Error;
use std::collections::BTreeMap;
use usual_ooxml::{xml, zip::Archive};

pub(super) const PKG: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
#[derive(Debug)]
pub(super) struct Relationship {
    pub kind: String,
    pub target: String,
    pub external: bool,
}

pub(super) type Relationships = BTreeMap<String, Relationship>;

pub(super) fn part(zip: &Archive<'_>, path: &str) -> Result<xml::Element, Error> {
    let bytes = zip
        .read(path)
        .map_err(Error::InvalidFile)?
        .ok_or_else(|| Error::InvalidFile(format!("missing {path}")))?;
    xml::parse(&bytes).map_err(Error::InvalidFile)
}

pub(super) fn relationships(zip: &Archive<'_>, source: &str) -> Result<Relationships, Error> {
    let (dir, file) = source
        .rsplit_once('/')
        .map_or(("", source), |(dir, file)| (&source[..=dir.len()], file));
    let path = format!("{dir}_rels/{file}.rels");
    let mut result = Relationships::new();
    if let Some(bytes) = zip.read(&path).map_err(Error::InvalidFile)? {
        let root = xml::parse(&bytes).map_err(Error::InvalidFile)?;
        for r in root.elements().filter(|r| r.is(PKG, "Relationship")) {
            let (Some(id), Some(kind), Some(target)) =
                (r.attr("", "Id"), r.attr("", "Type"), r.attr("", "Target"))
            else {
                continue;
            };
            let external = r.attr("", "TargetMode") == Some("External");
            let target = if external {
                target.to_owned()
            } else {
                let absolute = if target.starts_with('/') {
                    target.to_owned()
                } else {
                    format!("{dir}{target}")
                };
                let mut pieces = Vec::new();
                for piece in absolute.split('/') {
                    match piece {
                        "" | "." => (),
                        ".." => {
                            pieces.pop().ok_or_else(|| {
                                Error::InvalidFile("relationship escapes package".into())
                            })?;
                        }
                        _ => pieces.push(piece),
                    }
                }
                pieces.join("/")
            };
            result.insert(
                id.to_owned(),
                Relationship {
                    kind: kind.rsplit('/').next().unwrap_or(kind).into(),
                    target,
                    external,
                },
            );
        }
    }
    Ok(result)
}
