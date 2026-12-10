//! Body blocks and the paragraph lists they contain (decision 0030).
use serde::{Deserialize, Serialize};

use super::{Doc, Paragraph};
use crate::Error;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DocBlock {
    Paragraph(Paragraph),
    Table(DocTable),
    Toc(Toc),
    Linked(crate::LinkedBlock),
}

const DOC_BLOCK_VARIANTS: &[&str] = &["paragraph", "table", "toc", "linked"];

impl DocBlock {
    fn from_obj(obj: &usual_base::de::RawObj<'_>) -> Result<Self, serde_json::Error> {
        let kind = obj
            .tag("kind")
            .ok_or_else(|| usual_base::de::missing_field("kind"))?;
        match kind.as_str() {
            "paragraph" => {
                let stripped = obj.without_key("kind")?;
                serde_json::from_str(&stripped).map(Self::Paragraph)
            }
            "table" => {
                let stripped = obj.without_key("kind")?;
                serde_json::from_str(&stripped).map(Self::Table)
            }
            "toc" => {
                let stripped = obj.without_key("kind")?;
                serde_json::from_str(&stripped).map(Self::Toc)
            }
            "linked" => {
                let stripped = obj.without_key("kind")?;
                serde_json::from_str(&stripped).map(Self::Linked)
            }
            other => Err(serde::de::Error::unknown_variant(other, DOC_BLOCK_VARIANTS)),
        }
    }

    pub(crate) fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        // Fast path for canonical `to_json` output where `"kind"` is the first key.
        let trimmed = raw.trim_start();
        if let Some(rest) = trimmed.strip_prefix("{\"kind\":\"paragraph\",") {
            let mut stripped = String::with_capacity(rest.len() + 1);
            stripped.push('{');
            stripped.push_str(rest);
            return serde_json::from_str(&stripped).map(Self::Paragraph);
        }
        if let Some(rest) = trimmed.strip_prefix("{\"kind\":\"table\",") {
            let mut stripped = String::with_capacity(rest.len() + 1);
            stripped.push('{');
            stripped.push_str(rest);
            return serde_json::from_str(&stripped).map(Self::Table);
        }
        let obj = usual_base::de::scan_object(raw)?;
        Self::from_obj(&obj)
    }
}

impl<'de> Deserialize<'de> for DocBlock {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// A position between blocks or at the beginning of a nested paragraph list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(untagged, deny_unknown_fields)]
pub enum DocAfter {
    Id(String),
    Start {
        #[serde(rename = "in")]
        container: String,
    },
}

impl<'de> Deserialize<'de> for DocAfter {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = DocAfter;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a block ID string or { \"in\": container }")
            }
            fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<Self::Value, E> {
                Ok(DocAfter::Id(v.to_owned()))
            }
            fn visit_string<E: serde::de::Error>(self, v: String) -> Result<Self::Value, E> {
                Ok(DocAfter::Id(v))
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Self::Value, A::Error> {
                let mut container: Option<String> = None;
                while let Some(k) = map.next_key::<std::borrow::Cow<'de, str>>()? {
                    if k == "in" {
                        if container.is_some() {
                            return Err(serde::de::Error::duplicate_field("in"));
                        }
                        container = Some(map.next_value()?);
                    } else {
                        return Err(serde::de::Error::unknown_field(&k, &["in"]));
                    }
                }
                let container = container.ok_or_else(|| serde::de::Error::missing_field("in"))?;
                Ok(DocAfter::Start { container })
            }
        }
        d.deserialize_any(V)
    }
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
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(untagged, deny_unknown_fields)]
pub enum DocBody {
    Blocks {
        blocks: Vec<DocBlock>,
    },
    Paragraphs {
        #[cfg_attr(feature = "tsify", tsify(type = "(DocBlock | Paragraph)[]"))]
        paragraphs: Vec<DocBlock>,
    },
}

impl DocBody {
    pub(crate) fn from_obj(obj: &usual_base::de::RawObj<'_>) -> Result<Self, serde_json::Error> {
        if obj.has("blocks") {
            usual_base::de_map!(
                obj,
                Self,
                deny(""),
                { req "blocks" => blocks: Vec<DocBlock> },
                Self::Blocks { blocks }
            )
        } else if obj.has("paragraphs") {
            usual_base::de_map!(
                obj,
                Self,
                deny(""),
                { raw "paragraphs" => paragraphs: Vec<DocBlock>, read_blocks_str },
                Self::Paragraphs { paragraphs }
            )
        } else {
            Err(usual_base::de::custom_err(
                "data did not match any variant of untagged enum DocBody",
            ))
        }
    }

    pub(crate) fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        Self::from_obj(&obj)
    }
}

impl<'de> Deserialize<'de> for DocBody {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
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

fn read_block_input_str(raw: &str) -> Result<DocBlock, serde_json::Error> {
    let trimmed = raw.trim_start();
    if let Some(rest) = trimmed.strip_prefix("{\"kind\":\"paragraph\",") {
        let mut stripped = String::with_capacity(rest.len() + 1);
        stripped.push('{');
        stripped.push_str(rest);
        return serde_json::from_str(&stripped).map(DocBlock::Paragraph);
    }
    if let Some(rest) = trimmed.strip_prefix("{\"kind\":\"table\",") {
        let mut stripped = String::with_capacity(rest.len() + 1);
        stripped.push('{');
        stripped.push_str(rest);
        return serde_json::from_str(&stripped).map(DocBlock::Table);
    }
    let obj = usual_base::de::scan_object(raw)?;
    if obj.has("kind") {
        DocBlock::from_obj(&obj)
    } else {
        let mut p: Paragraph = serde_json::from_str(raw)?;
        upgrade_literal_runs(&mut p);
        Ok(DocBlock::Paragraph(p))
    }
}

pub(crate) fn read_blocks_str(raw: &str) -> Result<Vec<DocBlock>, serde_json::Error> {
    usual_base::de::parse_array(raw, read_block_input_str)
}

/// Version 20 and its envelopes have untagged paragraphs.
pub(crate) fn read_blocks<'de, D: serde::Deserializer<'de>>(
    reader: D,
) -> Result<Vec<DocBlock>, D::Error> {
    struct BlockItem(DocBlock);
    impl<'de> Deserialize<'de> for BlockItem {
        fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            usual_base::de::from_raw(d, read_block_input_str).map(Self)
        }
    }
    Ok(Vec::<BlockItem>::deserialize(reader)?
        .into_iter()
        .map(|b| b.0)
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
    /// Document-wide stable identifier shared by every kind of body block.
    #[must_use]
    pub fn block_id(&self) -> &str {
        self.id()
    }

    pub(crate) fn id(&self) -> &str {
        match self {
            Self::Paragraph(p) => &p.id,
            Self::Table(t) => &t.id,
            Self::Toc(t) => &t.id,
            Self::Linked(l) => &l.id,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub look: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margins: Option<super::DocMargins>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_fit: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub word_style: Option<WordTableStyle>,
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

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct WordTableStyle {
    /// Word style definitions, including the basedOn chain. Keep properties outside
    /// the editor's display subset when writing the document back to Word.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub definitions: Vec<String>,
    pub id: String,
    #[cfg_attr(feature = "tsify", tsify(type = "Record<string, TableCondition>"))]
    pub conditions: std::collections::BTreeMap<String, TableCondition>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct TableCondition {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub borders: Option<crate::BorderLines>,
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
        fn collect<'a>(table: &'a DocTable, ids: &mut Vec<&'a String>) {
            ids.push(&table.id);
            for row in &table.rows {
                ids.push(&row.id);
                for cell in &row.cells {
                    ids.push(&cell.id);
                    for p in &cell.paragraphs {
                        ids.push(&p.id);
                        for nested in cell.tables_before.get(&p.id).into_iter().flatten() {
                            collect(nested, ids);
                        }
                    }
                }
            }
        }
        let mut ids = Vec::new();
        collect(self, &mut ids);
        ids.into_iter()
    }

    #[cfg(feature = "files")]
    pub(crate) fn rename_ids(&mut self, ids: &std::collections::HashMap<String, String>) {
        let rename = |id: &mut String| {
            if let Some(new) = ids.get(id) {
                id.clone_from(new);
            }
        };
        if let Some(revision) = &mut self.revision {
            for snapshot in revision
                .original
                .iter_mut()
                .chain(revision.bands.iter_mut().map(|b| &mut b.before))
            {
                snapshot.rename_ids(ids);
            }
            for id in &mut revision.accompanying {
                rename(id);
            }
        }
        rename(&mut self.id);
        for row in &mut self.rows {
            rename(&mut row.id);
            for cell in &mut row.cells {
                rename(&mut cell.id);
                let mut tables = std::mem::take(&mut cell.tables_before);
                for p in &mut cell.paragraphs {
                    let nested = tables.remove(&p.id);
                    rename(&mut p.id);
                    if let Some(mut nested) = nested {
                        for t in &mut nested {
                            t.rename_ids(ids);
                        }
                        cell.tables_before.insert(p.id.clone(), nested);
                    }
                }
            }
        }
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exact_height: Option<bool>,
    pub cells: Vec<DocCell>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocCell {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_format: Option<super::Marks>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    #[cfg_attr(
        feature = "tsify",
        tsify(optional, type = "Record<string, DocTable[]>")
    )]
    pub tables_before: std::collections::BTreeMap<String, Vec<DocTable>>,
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

impl DocCell {
    pub(super) fn blocks(&self) -> Vec<DocBlock> {
        let mut blocks = Vec::new();
        for p in &self.paragraphs {
            blocks.extend(
                self.tables_before
                    .get(&p.id)
                    .into_iter()
                    .flatten()
                    .cloned()
                    .map(DocBlock::Table),
            );
            blocks.push(DocBlock::Paragraph(p.clone()));
        }
        blocks
    }
    fn replace_blocks(&mut self, blocks: Vec<DocBlock>) -> Result<(), Error> {
        let mut paragraphs = Vec::new();
        let mut nested = std::collections::BTreeMap::new();
        let mut pending = Vec::new();
        for b in blocks {
            match b {
                DocBlock::Table(t) => pending.push(t),
                DocBlock::Paragraph(p) => {
                    if !pending.is_empty() {
                        nested.insert(p.id.clone(), std::mem::take(&mut pending));
                    }
                    paragraphs.push(p);
                }
                DocBlock::Toc(_) | DocBlock::Linked(_) => {
                    return Err(Error::InvalidDoc(
                        "a cell contains paragraphs and tables".into(),
                    ));
                }
            }
        }
        if !pending.is_empty() || paragraphs.is_empty() {
            return Err(Error::InvalidDoc(
                "a cell ends in a writable paragraph".into(),
            ));
        }
        self.paragraphs = paragraphs;
        self.tables_before = nested;
        Ok(())
    }
    fn offset(&self, id: &str) -> Option<usize> {
        let mut at = 0;
        for p in &self.paragraphs {
            for t in self.tables_before.get(&p.id).into_iter().flatten() {
                if t.id == id {
                    return Some(at);
                }
                at += 1;
            }
            if p.id == id {
                return Some(at);
            }
            at += 1;
        }
        None
    }
}

/// Tables immediately preceding each named paragraph in the cell.
impl DocTable {
    pub(crate) fn descendants(&self) -> impl Iterator<Item = &Self> {
        let mut tables = vec![self];
        std::iter::from_fn(move || {
            let table = tables.pop()?;
            tables.extend(
                table
                    .rows
                    .iter()
                    .flat_map(|r| &r.cells)
                    .flat_map(|c| c.tables_before.values().flatten()),
            );
            Some(table)
        })
    }
    pub(crate) fn find_mut(&mut self, id: &str) -> Option<&mut Self> {
        if self.id == id {
            return Some(self);
        }
        self.rows
            .iter_mut()
            .flat_map(|r| &mut r.cells)
            .flat_map(|c| c.tables_before.values_mut().flatten())
            .find_map(|t| t.find_mut(id))
    }
    pub(super) fn remove_nested(
        &mut self,
        ids: &std::collections::BTreeSet<&str>,
    ) -> Result<(), Error> {
        for cell in self.rows.iter_mut().flat_map(|r| &mut r.cells) {
            if cell.tables_before.is_empty() {
                continue;
            }
            let mut blocks = cell.blocks();
            blocks.retain(|b| !ids.contains(b.id()));
            for b in &mut blocks {
                if let DocBlock::Table(t) = b {
                    t.remove_nested(ids)?;
                }
            }
            cell.replace_blocks(blocks)?;
        }
        Ok(())
    }
    fn cell_mut(&mut self, key: &str) -> Option<&mut DocCell> {
        for cell in self.rows.iter_mut().flat_map(|r| &mut r.cells) {
            if cell.id == key {
                return Some(cell);
            }
            if let Some(found) = cell
                .tables_before
                .values_mut()
                .flatten()
                .find_map(|t| t.cell_mut(key))
            {
                return Some(found);
            }
        }
        None
    }
    fn cell_lists_mut<'a>(&'a mut self, out: &mut Vec<(&'a str, &'a mut Vec<Paragraph>)>) {
        for cell in self.rows.iter_mut().flat_map(|r| &mut r.cells) {
            out.push((&cell.id, &mut cell.paragraphs));
            for nested in cell.tables_before.values_mut().flatten() {
                nested.cell_lists_mut(out);
            }
        }
    }
    pub(crate) fn reading_order<'a>(&'a self, out: &mut Vec<&'a Paragraph>) {
        for cell in self.rows.iter().flat_map(|r| &r.cells) {
            for p in &cell.paragraphs {
                for table in cell.tables_before.get(&p.id).into_iter().flatten() {
                    table.reading_order(out);
                }
                out.push(p);
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TocOptions {
    /// Optional Word field arguments used by imported tables.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub separator: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub omit_page_levels: Option<[u8; 2]>,
    pub leader: super::TabLeader,
    pub page_numbers: bool,
    pub right_align: bool,
    pub hyperlinks: bool,
}

impl Default for TocOptions {
    fn default() -> Self {
        Self {
            separator: None,
            omit_page_levels: None,
            leader: super::TabLeader::Dot,
            page_numbers: true,
            right_align: true,
            hyperlinks: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Toc {
    /// Authored rows supplied alongside an empty field. Update Table replaces these with the live outline.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub manual_rows: Vec<TocEntry>,
    /// First outline level when the field includes a subrange such as 2–4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub first_level: Option<u8>,
    /// Additional Word switches, including outline levels and web view, when different from the defaults.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub word_switches: Option<Vec<String>>,
    /// Word's explicit style-name to TOC-level mappings.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style_levels: std::collections::BTreeMap<String, u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mapped_only: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<TocOptions>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cached_page: Option<String>,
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
    pub(crate) fn table(&self, id: &str) -> Option<&DocTable> {
        self.blocks.iter().find_map(|b| match b {
            DocBlock::Table(table) => table.descendants().find(|t| t.id == id),
            _ => None,
        })
    }

    /// The body paragraphs in reading order, excluding tables and tables of contents.
    pub fn paragraphs(&self) -> impl DoubleEndedIterator<Item = &Paragraph> {
        self.blocks.iter().filter_map(DocBlock::paragraph)
    }

    pub(crate) fn ids(&self) -> Vec<&str> {
        let mut ids: Vec<_> = self.bookmarks.iter().map(|b| b.id.as_str()).collect();
        for b in &self.blocks {
            ids.push(b.id());
            if let DocBlock::Table(t) = b {
                for table in t.descendants() {
                    if !std::ptr::eq(t, table) {
                        ids.push(&table.id);
                    }
                    ids.extend(table.rows.iter().map(|r| r.id.as_str()));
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

    /// Whether `ids` has this one, without listing them all.
    pub(crate) fn has_id(&self, id: &str) -> bool {
        self.bookmarks.iter().any(|b| b.id == id)
            || self.blocks.iter().any(|b| {
                b.id() == id
                    || matches!(b, DocBlock::Table(t) if t.descendants().any(|table| {
                        (!std::ptr::eq(t, table) && table.id == id)
                            || table.rows.iter().any(|r| r.id == id)
                    }))
            })
            || self
                .lists()
                .enumerate()
                .any(|(i, (key, ps))| (i >= 2 && key == id) || ps.iter().any(|p| p.id == id))
    }

    pub(crate) fn lists(&self) -> impl Iterator<Item = (&str, &[Paragraph])> {
        self.outer_lists().chain(self.box_lists())
    }

    pub(crate) fn box_paragraphs(&self) -> impl DoubleEndedIterator<Item = &Paragraph> {
        // Text boxes are found by walking every run, so only once a search reaches them.
        std::iter::once(())
            .flat_map(|()| self.box_lists().flat_map(|(_, ps)| ps).collect::<Vec<_>>())
    }

    fn box_lists(&self) -> impl DoubleEndedIterator<Item = (&str, &[Paragraph])> {
        self.paragraphs()
            .chain(self.outer_lists().flat_map(|(_, ps)| ps))
            .flat_map(|p| &p.runs)
            .filter_map(|r| match &r.marks.object {
                Some(super::DocObject::Shape(shape)) => shape.story.as_deref(),
                _ => None,
            })
            .map(|s| (s.id.as_str(), s.paragraphs.as_slice()))
    }

    fn outer_lists(&self) -> impl DoubleEndedIterator<Item = (&str, &[Paragraph])> {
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
        .chain(self.blocks.iter().flat_map(|block| {
            match block {
                DocBlock::Table(t) => t
                    .descendants()
                    .flat_map(|table| &table.rows)
                    .flat_map(|r| r.cells.iter())
                    .map(|c| (c.id.as_str(), c.paragraphs.as_slice()))
                    .collect::<Vec<_>>(),
                DocBlock::Paragraph(p) => p
                    .section_end
                    .as_ref()
                    .and_then(|p| p.section.as_ref())
                    .into_iter()
                    .flat_map(|s| s.stories.iter())
                    .map(|s| (s.id.as_str(), s.paragraphs.as_slice()))
                    .collect(),
                DocBlock::Toc(_) | DocBlock::Linked(_) => Vec::new(),
            }
        }))
        .chain(
            self.page
                .section
                .iter()
                .flat_map(|s| s.stories.iter())
                .map(|s| (s.id.as_str(), s.paragraphs.as_slice())),
        )
    }

    pub(crate) fn lists_mut(
        &mut self,
        boxes: bool,
    ) -> impl Iterator<Item = (&str, &mut Vec<Paragraph>)> {
        let mut direct = Vec::new();
        let mut lists = vec![("header", &mut self.header), ("footer", &mut self.footer)];
        lists.extend(
            self.notes
                .iter_mut()
                .map(|n| (n.id.as_str(), &mut n.paragraphs)),
        );
        for b in &mut self.blocks {
            match b {
                DocBlock::Table(t) => t.cell_lists_mut(&mut lists),
                DocBlock::Paragraph(p) => {
                    if boxes {
                        direct.extend(boxes_in(&mut p.runs));
                    }
                    if let Some(section) = p.section_end.as_mut().and_then(|p| p.section.as_mut()) {
                        lists.extend(
                            section
                                .stories
                                .iter_mut()
                                .map(|s| (s.id.as_str(), &mut s.paragraphs)),
                        );
                    }
                }
                DocBlock::Toc(_) | DocBlock::Linked(_) => {}
            }
        }
        if let Some(section) = &mut self.page.section {
            lists.extend(
                section
                    .stories
                    .iter_mut()
                    .map(|s| (s.id.as_str(), &mut s.paragraphs)),
            );
        }
        if boxes {
            for (_, ps) in lists {
                for p in ps {
                    direct.extend(boxes_in(&mut p.runs));
                }
            }
            return direct.into_iter();
        }
        lists.into_iter()
    }

    pub(super) fn cells(&self) -> impl Iterator<Item = &DocCell> {
        self.blocks
            .iter()
            .filter_map(|b| {
                if let DocBlock::Table(t) = b {
                    Some(t)
                } else {
                    None
                }
            })
            .flat_map(DocTable::descendants)
            .flat_map(|t| &t.rows)
            .flat_map(|r| &r.cells)
    }
    fn list_mut(&mut self, key: &str) -> Result<&mut Vec<Paragraph>, Error> {
        let is_box = self.box_lists().any(|(id, _)| id == key);
        self.lists_mut(is_box)
            .find_map(|(name, list)| (name == key).then_some(list))
            .ok_or_else(|| Error::InvalidDoc(format!("no paragraph list {key:?}")))
    }

    pub(crate) fn location(&self, id: &str) -> Result<(Option<String>, usize), Error> {
        if let Some(i) = self.blocks.iter().position(|b| b.id() == id) {
            return Ok((None, i));
        }
        if let Some(location) = self
            .cells()
            .filter(|c| !c.tables_before.is_empty())
            .find_map(|c| c.offset(id).map(|i| (Some(c.id.clone()), i)))
        {
            return Ok(location);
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
            let ps = self.lists().find(|(k, _)| *k == key)?.1;
            let next = ps.get(ps.iter().position(|p| p.id == id)? + 1)?;
            if self
                .cells()
                .find(|c| c.id == key)
                .is_some_and(|c| c.tables_before.contains_key(&next.id))
            {
                return None;
            }
            Some(next)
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
            if let Some(cell) = self.blocks.iter_mut().find_map(|b| match b {
                DocBlock::Table(t) => t.cell_mut(key),
                _ => None,
            }) && (!cell.tables_before.is_empty()
                || new.iter().any(|b| matches!(b, DocBlock::Table(_))))
            {
                let mut blocks = cell.blocks();
                blocks.splice(at..at + remove, new);
                return cell.replace_blocks(blocks);
            }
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

fn boxes_in(runs: &mut [super::Run]) -> impl Iterator<Item = (&str, &mut Vec<Paragraph>)> {
    runs.iter_mut()
        .filter_map(|r| match &mut r.marks.object {
            Some(super::DocObject::Shape(shape)) => shape.story.as_deref_mut(),
            _ => None,
        })
        .map(|s| (s.id.as_str(), &mut s.paragraphs))
}
