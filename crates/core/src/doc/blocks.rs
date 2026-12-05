//! Body blocks and the paragraph lists they contain (decision 0030).
use serde::{Deserialize, Serialize};

use super::{Doc, Paragraph};
use crate::Error;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DocBlock {
    Paragraph(Paragraph),
    Table(DocTable),
    Toc(Toc),
}

/// A position between blocks or at the beginning of a nested paragraph list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(untagged, deny_unknown_fields)]
pub enum DocAfter {
    Id(String),
    Start {
        #[serde(rename = "in")]
        container: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum DocPart {
    Header,
    Footer,
}

impl DocPart {
    pub(crate) fn paragraphs(self, doc: &Doc) -> &[Paragraph] {
        match self {
            Self::Header => &doc.header,
            Self::Footer => &doc.footer,
        }
    }
}

/// The body of a setDoc change. Histories written by version 20 use paragraphs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(untagged, deny_unknown_fields)]
pub enum DocBody {
    Blocks {
        blocks: Vec<DocBlock>,
    },
    Paragraphs {
        #[serde(deserialize_with = "read_blocks")]
        #[cfg_attr(feature = "tsify", tsify(type = "(DocBlock | Paragraph)[]"))]
        paragraphs: Vec<DocBlock>,
    },
}
impl DocBody {
    pub(crate) fn into_blocks(self) -> Vec<DocBlock> {
        match self {
            Self::Blocks { blocks } | Self::Paragraphs { paragraphs: blocks } => blocks,
        }
    }
}
impl std::ops::Deref for DocBody {
    type Target = [DocBlock];
    fn deref(&self) -> &Self::Target {
        match self {
            Self::Blocks { blocks } | Self::Paragraphs { paragraphs: blocks } => blocks,
        }
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum BlockInput {
    Block(DocBlock),
    Paragraph(Paragraph),
}

/// Version 20 and its envelopes have untagged paragraphs.
pub(crate) fn read_blocks<'de, D: serde::Deserializer<'de>>(
    reader: D,
) -> Result<Vec<DocBlock>, D::Error> {
    Ok(Vec::<BlockInput>::deserialize(reader)?
        .into_iter()
        .map(|item| match item {
            BlockInput::Block(block) => block,
            BlockInput::Paragraph(mut p) => {
                upgrade_literal_runs(&mut p);
                DocBlock::Paragraph(p)
            }
        })
        .collect())
}

/// Before version 21 a replacement character was ordinary text. Keep it distinct
/// from an inline object, including when a delete is undone from serialized history.
pub(super) fn upgrade_literal_runs(p: &mut Paragraph) {
    if !p
        .runs
        .iter()
        .any(|r| r.marks.object.is_none() && r.text.contains('\u{fffc}'))
    {
        return;
    }
    let mut runs = Vec::new();
    for run in p.runs.drain(..) {
        if run.marks.object.is_some() || !run.text.contains('\u{fffc}') {
            runs.push(run);
            continue;
        }
        for (index, part) in run.text.split('\u{fffc}').enumerate() {
            if index > 0 {
                runs.push(super::Run {
                    text: "\u{fffc}".into(),
                    marks: super::Marks {
                        legacy_literal: true,
                        ..run.marks.clone()
                    },
                });
            }
            if !part.is_empty() {
                runs.push(super::Run {
                    text: part.into(),
                    marks: run.marks.clone(),
                });
            }
        }
    }
    p.runs = runs;
}

impl DocBlock {
    pub(crate) fn id(&self) -> &str {
        match self {
            Self::Paragraph(p) => &p.id,
            Self::Table(t) => &t.id,
            Self::Toc(t) => &t.id,
        }
    }

    pub fn paragraph(&self) -> Option<&Paragraph> {
        if let Self::Paragraph(p) = self {
            Some(p)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocTable {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub revision: Option<Box<TableRevision>>,
    pub id: String,
    pub columns: Vec<f64>,
    pub rows: Vec<DocRow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align: Option<super::ParagraphAlign>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub indent: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TableRevision {
    pub mark: super::Suggestion,
    pub description: String,
    pub deleted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub original: Option<DocTable>,
    /// Empty writing paragraphs created alongside an inserted table.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub accompanying: Vec<String>,
    /// Further independently reviewable edits on the same set of rows or columns.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bands: Vec<BandRevision>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct BandRevision {
    pub mark: super::Suggestion,
    pub description: String,
    pub before: DocTable,
}

impl DocTable {
    pub(crate) fn content_ids(&self) -> impl Iterator<Item = &String> {
        std::iter::once(&self.id).chain(self.rows.iter().flat_map(|r| {
            std::iter::once(&r.id).chain(
                r.cells
                    .iter()
                    .flat_map(|c| std::iter::once(&c.id).chain(c.paragraphs.iter().map(|p| &p.id))),
            )
        }))
    }

    pub(crate) fn content_ids_mut(&mut self) -> impl Iterator<Item = &mut String> {
        std::iter::once(&mut self.id).chain(self.rows.iter_mut().flat_map(|r| {
            std::iter::once(&mut r.id).chain(r.cells.iter_mut().flat_map(|c| {
                std::iter::once(&mut c.id).chain(c.paragraphs.iter_mut().map(|p| &mut p.id))
            }))
        }))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocRow {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
    pub cells: Vec<DocCell>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocCell {
    pub id: String,
    pub paragraphs: Vec<Paragraph>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub span: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row_span: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shading: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub borders: Option<crate::BorderLines>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v_align: Option<crate::VerticalAlign>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Toc {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entries: Option<Vec<TocEntry>>,
    pub id: String,
    #[serde(default = "default_levels")]
    pub levels: u8,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TocEntry {
    pub paragraph: String,
    pub level: u8,
    pub text: String,
}

fn default_levels() -> u8 {
    3
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum NoteKind {
    Foot,
    End,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocNote {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub id: String,
    pub kind: NoteKind,
    pub paragraphs: Vec<Paragraph>,
}

impl Doc {
    /// The body paragraphs in reading order, excluding tables and tables of contents.
    pub fn paragraphs(&self) -> impl Iterator<Item = &Paragraph> {
        self.blocks.iter().filter_map(DocBlock::paragraph)
    }

    pub(crate) fn ids(&self) -> Vec<&str> {
        let mut ids = Vec::new();
        for b in &self.blocks {
            ids.push(b.id());
            if let DocBlock::Table(t) = b {
                for row in &t.rows {
                    ids.push(&row.id);
                }
            }
        }
        for (i, (key, ps)) in self.lists().enumerate() {
            if i >= 2 {
                ids.push(key);
            }
            ids.extend(ps.iter().map(|p| p.id.as_str()));
        }
        ids
    }

    pub(crate) fn lists(&self) -> impl Iterator<Item = (&str, &[Paragraph])> {
        [
            ("header", self.header.as_slice()),
            ("footer", self.footer.as_slice()),
        ]
        .into_iter()
        .chain(
            self.notes
                .iter()
                .map(|n| (n.id.as_str(), n.paragraphs.as_slice())),
        )
        .chain(
            self.blocks
                .iter()
                .filter_map(|b| match b {
                    DocBlock::Table(t) => Some(t),
                    _ => None,
                })
                .flat_map(|t| &t.rows)
                .flat_map(|r| &r.cells)
                .map(|c| (c.id.as_str(), c.paragraphs.as_slice())),
        )
    }

    pub(crate) fn lists_mut(&mut self) -> impl Iterator<Item = (&str, &mut Vec<Paragraph>)> {
        [("header", &mut self.header), ("footer", &mut self.footer)]
            .into_iter()
            .chain(
                self.notes
                    .iter_mut()
                    .map(|n| (n.id.as_str(), &mut n.paragraphs)),
            )
            .chain(
                self.blocks
                    .iter_mut()
                    .filter_map(|b| match b {
                        DocBlock::Table(t) => Some(t),
                        _ => None,
                    })
                    .flat_map(|t| &mut t.rows)
                    .flat_map(|r| &mut r.cells)
                    .map(|c| (c.id.as_str(), &mut c.paragraphs)),
            )
    }

    fn list_mut(&mut self, key: &str) -> Result<&mut Vec<Paragraph>, Error> {
        self.lists_mut()
            .find_map(|(name, list)| (name == key).then_some(list))
            .ok_or_else(|| Error::InvalidDoc(format!("no paragraph list {key:?}")))
    }

    pub(crate) fn location(&self, id: &str) -> Result<(Option<String>, usize), Error> {
        if let Some(i) = self.blocks.iter().position(|b| b.id() == id) {
            return Ok((None, i));
        }
        self.lists()
            .find_map(|(key, list)| {
                list.iter()
                    .position(|p| p.id == id)
                    .map(|i| (Some(key.to_owned()), i))
            })
            .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))
    }

    pub(crate) fn paragraph(&self, id: &str) -> Option<&Paragraph> {
        self.paragraphs()
            .chain(self.lists().flat_map(|(_, ps)| ps))
            .find(|p| p.id == id)
    }

    pub(crate) fn following(&self, id: &str) -> Option<&Paragraph> {
        let (list, i) = self.location(id).ok()?;
        if let Some(key) = list {
            self.lists().find(|(k, _)| *k == key)?.1.get(i + 1)
        } else {
            self.blocks.get(i + 1)?.paragraph()
        }
    }

    pub(crate) fn splice(
        &mut self,
        list: Option<&str>,
        at: usize,
        remove: usize,
        new: Vec<DocBlock>,
    ) -> Result<(), Error> {
        if let Some(key) = list {
            let paragraphs = new
                .into_iter()
                .map(|b| match b {
                    DocBlock::Paragraph(p) => Ok(p),
                    _ => Err(Error::InvalidDoc(
                        "only a paragraph can go in this list".into(),
                    )),
                })
                .collect::<Result<Vec<_>, _>>()?;
            self.list_mut(key)?.splice(at..at + remove, paragraphs);
        } else {
            self.blocks.splice(at..at + remove, new);
        }
        Ok(())
    }
}
