//! Body blocks and the paragraph lists they contain (decision 0030).
use serde::{Deserialize, Serialize};

use super::{Doc, Paragraph};
use crate::Error;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DocBlock {
    Paragraph(Paragraph),
    Table(Box<DocTable>),
    Toc(Box<Toc>),
    Linked(Box<crate::LinkedBlock>),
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
                serde_json::from_str(&stripped).map(|t| Self::Table(Box::new(t)))
            }
            "toc" => {
                let stripped = obj.without_key("kind")?;
                serde_json::from_str(&stripped).map(|t| Self::Toc(Box::new(t)))
            }
            "linked" => {
                let stripped = obj.without_key("kind")?;
                serde_json::from_str(&stripped).map(|l| Self::Linked(Box::new(l)))
            }
            other => Err(serde::de::Error::unknown_variant(other, DOC_BLOCK_VARIANTS)),
        }
    }

    pub(crate) fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        Self::from_obj(&obj)
    }

    fn deserialize_tagged<'de, A: serde::de::MapAccess<'de>>(
        kind: &str,
        map: A,
    ) -> Result<Self, A::Error> {
        match kind {
            "paragraph" => Paragraph::deserialize_from_map(map).map(Self::Paragraph),
            "table" => DocTable::deserialize(serde::de::value::MapAccessDeserializer::new(map))
                .map(|t| Self::Table(Box::new(t))),
            "toc" => Toc::deserialize(serde::de::value::MapAccessDeserializer::new(map))
                .map(|t| Self::Toc(Box::new(t))),
            "linked" => {
                crate::LinkedBlock::deserialize(serde::de::value::MapAccessDeserializer::new(map))
                    .map(|l| Self::Linked(Box::new(l)))
            }
            other => Err(serde::de::Error::unknown_variant(other, DOC_BLOCK_VARIANTS)),
        }
    }
}

fn deserialize_block_map<'de, A: serde::de::MapAccess<'de>>(
    mut map: A,
    allow_untagged: bool,
) -> Result<DocBlock, A::Error> {
    let Some(first_key) = map.next_key::<std::borrow::Cow<'de, str>>()? else {
        return Err(if allow_untagged {
            serde::de::Error::missing_field("id")
        } else {
            serde::de::Error::missing_field("kind")
        });
    };
    if first_key == "kind" {
        let kind: std::borrow::Cow<'de, str> = map.next_value()?;
        return DocBlock::deserialize_tagged(&kind, map);
    }
    // Rare path: legacy v20 untagged paragraph or out-of-order `"kind"` key.
    // Reconstruct the JSON object once and dispatch via `RawObj`.
    let first_val: Box<serde_json::value::RawValue> = map.next_value()?;
    let mut raw = String::from("{");
    serde_json::to_string(first_key.as_ref())
        .map(|k| raw.push_str(&k))
        .map_err(serde::de::Error::custom)?;
    raw.push(':');
    raw.push_str(first_val.get());
    while let Some(k) = map.next_key::<std::borrow::Cow<'de, str>>()? {
        let v: Box<serde_json::value::RawValue> = map.next_value()?;
        raw.push(',');
        serde_json::to_string(k.as_ref())
            .map(|k| raw.push_str(&k))
            .map_err(serde::de::Error::custom)?;
        raw.push(':');
        raw.push_str(v.get());
    }
    raw.push('}');
    if allow_untagged {
        read_block_input_str(&raw).map_err(serde::de::Error::custom)
    } else {
        DocBlock::from_json_str(&raw).map_err(serde::de::Error::custom)
    }
}

impl<'de> Deserialize<'de> for DocBlock {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = DocBlock;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a document block object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                map: A,
            ) -> Result<Self::Value, A::Error> {
                deserialize_block_map(map, false)
            }
        }
        d.deserialize_map(V)
    }
}

/// A position between blocks or at the beginning of a nested paragraph list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(untagged, deny_unknown_fields)]
pub enum DocBody {
    Blocks {
        blocks: Vec<DocBlock>,
    },
    Paragraphs {
        #[cfg_attr(feature = "tsify", tsify(type = "(DocBlock | Paragraph)[]"))]
        #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::BlockInput>"))]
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
    let mut de = serde_json::Deserializer::from_str(raw);
    let blocks = read_blocks(&mut de)?;
    de.end()?;
    Ok(blocks)
}

/// Version 20 and its envelopes have untagged paragraphs.
pub(crate) fn read_blocks<'de, D: serde::Deserializer<'de>>(
    reader: D,
) -> Result<Vec<DocBlock>, D::Error> {
    struct BlockItem(DocBlock);
    impl<'de> Deserialize<'de> for BlockItem {
        fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            struct V;
            impl<'de> serde::de::Visitor<'de> for V {
                type Value = BlockItem;
                fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                    f.write_str("a document block or paragraph object")
                }
                fn visit_map<A: serde::de::MapAccess<'de>>(
                    self,
                    map: A,
                ) -> Result<Self::Value, A::Error> {
                    deserialize_block_map(map, true).map(BlockItem)
                }
            }
            d.deserialize_map(V)
        }
    }
    struct SeqV;
    impl<'de> serde::de::Visitor<'de> for SeqV {
        type Value = Vec<DocBlock>;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("a sequence of document blocks")
        }
        fn visit_seq<A: serde::de::SeqAccess<'de>>(
            self,
            mut seq: A,
        ) -> Result<Self::Value, A::Error> {
            let mut out = Vec::with_capacity(seq.size_hint().unwrap_or(0));
            while let Some(item) = seq.next_element::<BlockItem>()? {
                out.push(item.0);
            }
            Ok(out)
        }
    }
    reader.deserialize_seq(SeqV)
}

/// Before version 21 a replacement character was ordinary text. Keep it distinct
/// from an inline object, including when a delete is undone from serialized history.
pub(super) fn upgrade_literal_runs(p: &mut Paragraph) {
    if !p
        .runs
        .iter()
        .any(|r| r.marks.object().is_none() && r.text.contains('\u{fffc}'))
    {
        return;
    }
    let mut runs = Vec::new();
    for run in p.runs.drain(..) {
        if run.marks.object().is_some() || !run.text.contains('\u{fffc}') {
            runs.push(run);
            continue;
        }
        for (index, part) in run.text.split('\u{fffc}').enumerate() {
            if index > 0 {
                let mut marks = run.marks.clone();
                marks.set_legacy_literal(true);
                runs.push(super::Run {
                    text: "\u{fffc}".into(),
                    marks,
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
                    .map(|t| DocBlock::Table(Box::new(t))),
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
                DocBlock::Table(t) => pending.push(*t),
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
    #[cfg_attr(not(feature = "views"), allow(dead_code))]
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
    pub(super) fn remove_nested(&mut self, ids: &usual_base::FxHashSet<&str>) -> Result<(), Error> {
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
    #[cfg(feature = "files")]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum NoteKind {
    Foot,
    End,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocNote {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub id: String,
    pub kind: NoteKind,
    pub paragraphs: Vec<Paragraph>,
}

impl Doc {
    #[inline]
    pub(crate) fn index(&self) -> &super::index::DocIndex {
        self.index
            .get_or_init(|| Box::new(super::index::DocIndex::build(self)))
    }

    #[inline]
    pub(crate) fn invalidate_index(&mut self) {
        let _ = self.index.take();
    }

    pub(crate) fn table(&self, id: &str) -> Option<&DocTable> {
        match self.index().entries.get(id)? {
            super::index::IdEntry::Table(loc) => loc.get(self),
            _ => None,
        }
    }

    pub(crate) fn table_mut(&mut self, id: &str) -> Option<&mut DocTable> {
        let loc = match self.index().entries.get(id)? {
            super::index::IdEntry::Table(loc) => loc.clone(),
            _ => return None,
        };
        loc.get_mut(self)
    }

    pub(crate) fn table_for_cell(&self, cell_id: &str) -> Option<&DocTable> {
        match self.index().entries.get(cell_id)? {
            super::index::IdEntry::Container(super::index::ContainerLoc::TableCell {
                table,
                ..
            }) => table.get(self),
            _ => None,
        }
    }

    #[cfg_attr(not(feature = "views"), allow(dead_code))]
    pub(crate) fn cell(&self, key: &str) -> Option<&DocCell> {
        match self.index().entries.get(key)? {
            super::index::IdEntry::Container(c @ super::index::ContainerLoc::TableCell { .. }) => {
                c.cell(self)
            }
            _ => None,
        }
    }

    pub(crate) fn cell_mut(&mut self, key: &str) -> Option<&mut DocCell> {
        let loc = match self.index().entries.get(key)? {
            super::index::IdEntry::Container(c @ super::index::ContainerLoc::TableCell { .. }) => {
                c.clone()
            }
            _ => return None,
        };
        loc.cell_mut(self)
    }

    /// The body paragraphs in reading order, excluding tables and tables of contents.
    pub fn paragraphs(&self) -> impl DoubleEndedIterator<Item = &Paragraph> {
        self.blocks.iter().filter_map(DocBlock::paragraph)
    }

    /// Zero-allocation visitor over every ID in the document (including duplicates on
    /// unvalidated documents, so `normalize_doc` can detect collisions).
    pub(crate) fn for_each_id<'a>(&'a self, mut f: impl FnMut(&'a str)) {
        for b in &self.bookmarks {
            f(&b.id);
        }
        for b in &self.blocks {
            f(b.id());
            if let DocBlock::Table(t) = b {
                for table in t.descendants() {
                    if !std::ptr::eq(t.as_ref(), table) {
                        f(&table.id);
                    }
                    for r in &table.rows {
                        f(&r.id);
                    }
                }
            }
        }
        let mut idx = 0usize;
        self.for_each_list(|key, ps| {
            if idx >= 2 {
                f(key);
            }
            idx += 1;
            for p in ps {
                f(&p.id);
            }
        });
    }

    #[cfg(feature = "files")]
    pub(crate) fn ids(&self) -> Vec<&str> {
        let mut ids = Vec::new();
        self.for_each_id(|id| ids.push(id));
        ids
    }

    /// O(1) ID membership check via the maintained index.
    pub(crate) fn has_id(&self, id: &str) -> bool {
        self.index().entries.contains_key(id)
    }

    /// Zero-allocation visitor over outer lists (header, footer, notes, table cells, section stories).
    pub(crate) fn for_each_outer_list<'a>(&'a self, mut f: impl FnMut(&'a str, &'a [Paragraph])) {
        f("header", &self.header);
        f("footer", &self.footer);
        for n in &self.notes {
            f(&n.id, &n.paragraphs);
        }
        for block in &self.blocks {
            match block {
                DocBlock::Table(t) => {
                    for table in t.descendants() {
                        for r in &table.rows {
                            for c in &r.cells {
                                f(&c.id, &c.paragraphs);
                            }
                        }
                    }
                }
                DocBlock::Paragraph(p) => {
                    if let Some(sec) = p
                        .props()
                        .section_end
                        .as_deref()
                        .and_then(|pg| pg.section.as_deref())
                    {
                        for s in &sec.stories {
                            f(&s.id, &s.paragraphs);
                        }
                    }
                }
                DocBlock::Toc(_) | DocBlock::Linked(_) => {}
            }
        }
        if let Some(sec) = self.page.section.as_deref() {
            for s in &sec.stories {
                f(&s.id, &s.paragraphs);
            }
        }
    }

    /// Zero-allocation visitor over text box lists.
    pub(crate) fn for_each_box_list<'a>(&'a self, mut f: impl FnMut(&'a str, &'a [Paragraph])) {
        let mut visit_para = |p: &'a Paragraph| {
            for r in &p.runs {
                if !r.marks.has_extras() {
                    continue;
                }
                if let Some(super::DocObject::Shape(shape)) = r.marks.object()
                    && let Some(s) = shape.story.as_deref()
                {
                    f(&s.id, &s.paragraphs);
                }
            }
        };
        for p in self.paragraphs() {
            visit_para(p);
        }
        self.for_each_outer_list(|_, ps| {
            for p in ps {
                visit_para(p);
            }
        });
    }

    /// Zero-allocation visitor over all non-body paragraph lists (outer lists, then text boxes).
    pub(crate) fn for_each_list<'a>(&'a self, mut f: impl FnMut(&'a str, &'a [Paragraph])) {
        self.for_each_outer_list(&mut f);
        self.for_each_box_list(&mut f);
    }

    #[cfg(feature = "files")]
    pub(crate) fn lists(&self) -> impl Iterator<Item = (&str, &[Paragraph])> {
        let mut out = Vec::new();
        self.for_each_list(|k, ps| out.push((k, ps)));
        out.into_iter()
    }

    #[cfg_attr(not(any(feature = "views", feature = "files")), allow(dead_code))]
    pub(crate) fn box_paragraphs(&self) -> impl DoubleEndedIterator<Item = &Paragraph> {
        let mut out = Vec::new();
        self.for_each_box_list(|_, ps| out.extend(ps.iter()));
        out.into_iter()
    }

    /// Zero-allocation mutable visitor over outer lists (header, footer, notes, table cells, section stories).
    pub(crate) fn for_each_outer_list_mut(&mut self, mut f: impl FnMut(&str, &mut Vec<Paragraph>)) {
        f("header", &mut self.header);
        f("footer", &mut self.footer);
        for n in &mut self.notes {
            f(&n.id, &mut n.paragraphs);
        }
        for b in &mut self.blocks {
            match b {
                DocBlock::Table(t) => visit_table_cells_mut(t, &mut f),
                DocBlock::Paragraph(p) => {
                    if let Some(section) = p
                        .props
                        .as_deref_mut()
                        .and_then(|pr| pr.section_end.as_deref_mut())
                        .and_then(|pg| pg.section.as_deref_mut())
                    {
                        for s in &mut section.stories {
                            f(&s.id, &mut s.paragraphs);
                        }
                    }
                }
                DocBlock::Toc(_) | DocBlock::Linked(_) => {}
            }
        }
        if let Some(section) = self.page.section.as_deref_mut() {
            for s in &mut section.stories {
                f(&s.id, &mut s.paragraphs);
            }
        }
    }

    /// Zero-allocation mutable visitor over either outer lists (`boxes = false`) or text boxes (`boxes = true`).
    pub(crate) fn for_each_list_mut(
        &mut self,
        boxes: bool,
        mut f: impl FnMut(&str, &mut Vec<Paragraph>),
    ) {
        if !boxes {
            self.for_each_outer_list_mut(f);
            return;
        }
        let visit_runs = |runs: &mut [super::Run], f: &mut dyn FnMut(&str, &mut Vec<Paragraph>)| {
            for r in runs {
                if !r.marks.has_extras() {
                    continue;
                }
                if let Some(super::DocObject::Shape(shape)) = r.marks.object_mut()
                    && let Some(s) = shape.story.as_deref_mut()
                {
                    f(&s.id, &mut s.paragraphs);
                }
            }
        };
        for b in &mut self.blocks {
            if let DocBlock::Paragraph(p) = b {
                visit_runs(&mut p.runs, &mut f);
            }
        }
        self.for_each_outer_list_mut(|_, ps| {
            for p in ps {
                visit_runs(&mut p.runs, &mut f);
            }
        });
    }

    #[cfg(feature = "files")]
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
                    if let Some(section) = p
                        .props
                        .as_deref_mut()
                        .and_then(|pr| pr.section_end.as_mut())
                        .and_then(|p| p.section.as_mut())
                    {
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

    fn list_mut(&mut self, key: &str) -> Result<&mut Vec<Paragraph>, Error> {
        match key {
            "header" => return Ok(&mut self.header),
            "footer" => return Ok(&mut self.footer),
            _ => {}
        }
        let loc = match self.index().entries.get(key) {
            Some(super::index::IdEntry::Container(loc)) => loc.clone(),
            _ => return Err(Error::InvalidDoc(format!("no paragraph list {key:?}"))),
        };
        loc.paragraphs_mut(self)
            .ok_or_else(|| Error::InvalidDoc(format!("no paragraph list {key:?}")))
    }

    pub(crate) fn location(&self, id: &str) -> Result<(Option<String>, usize), Error> {
        let entry = self
            .index()
            .entries
            .get(id)
            .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))?;
        match entry {
            super::index::IdEntry::Paragraph(loc) => match &loc.container {
                super::index::ContainerLoc::Body => Ok((None, loc.index)),
                super::index::ContainerLoc::TableCell { .. } => {
                    let cell = loc
                        .container
                        .cell(self)
                        .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))?;
                    let offset = if cell.tables_before.is_empty() {
                        loc.index
                    } else {
                        cell.offset(id)
                            .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))?
                    };
                    Ok((Some(cell.id.clone()), offset))
                }
                other => {
                    let key = other
                        .key(self)
                        .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))?;
                    Ok((Some(key.to_owned()), loc.index))
                }
            },
            super::index::IdEntry::Table(loc) => {
                if let Some(steps) = loc.nested.as_deref() {
                    let parent_loc = if steps.len() == 1 {
                        super::index::TableLoc::top(loc.block_idx)
                    } else {
                        super::index::TableLoc {
                            block_idx: loc.block_idx,
                            nested: Some(Box::new(steps[..steps.len() - 1].to_vec())),
                        }
                    };
                    let (r, c, _, _) = *steps.last().expect("non-empty nested steps");
                    let cell = parent_loc
                        .get(self)
                        .and_then(|t| t.rows.get(r))
                        .and_then(|row| row.cells.get(c))
                        .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))?;
                    let offset = cell
                        .offset(id)
                        .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))?;
                    Ok((Some(cell.id.clone()), offset))
                } else {
                    Ok((None, loc.block_idx))
                }
            }
            super::index::IdEntry::Toc(idx) | super::index::IdEntry::Linked(idx) => {
                Ok((None, *idx))
            }
            _ => Err(Error::UnknownParagraph(id.to_owned())),
        }
    }

    pub(crate) fn paragraph_loc(&self, id: &str) -> Option<super::index::ParaLoc> {
        match self.index().entries.get(id)? {
            super::index::IdEntry::Paragraph(loc) => Some(loc.clone()),
            _ => None,
        }
    }

    pub(crate) fn paragraph(&self, id: &str) -> Option<&Paragraph> {
        match self.index().entries.get(id)? {
            super::index::IdEntry::Paragraph(loc) => loc.get(self),
            _ => None,
        }
    }

    pub(crate) fn paragraph_with_order(&self, id: &str) -> Option<(usize, &Paragraph)> {
        match self.index().entries.get(id)? {
            super::index::IdEntry::Paragraph(loc) => Some((loc.reading_order, loc.get(self)?)),
            _ => None,
        }
    }

    pub(crate) fn reading_order(&self, id: &str) -> Option<usize> {
        match self.index().entries.get(id)? {
            super::index::IdEntry::Paragraph(loc) => Some(loc.reading_order),
            _ => None,
        }
    }

    #[cfg(feature = "views")]
    pub(crate) fn view_part_of(&self, id: &str) -> Option<(super::ViewPart, usize)> {
        match self.index().entries.get(id)? {
            super::index::IdEntry::Paragraph(loc) => loc.view_part(),
            _ => None,
        }
    }

    pub(crate) fn following(&self, id: &str) -> Option<&Paragraph> {
        let super::index::IdEntry::Paragraph(loc) = self.index().entries.get(id)? else {
            return None;
        };
        match &loc.container {
            super::index::ContainerLoc::Body => self.blocks.get(loc.index + 1)?.paragraph(),
            super::index::ContainerLoc::TableCell { .. } => {
                let cell = loc.container.cell(self)?;
                let next = cell.paragraphs.get(loc.index + 1)?;
                if !cell.tables_before.is_empty() && cell.tables_before.contains_key(&next.id) {
                    return None;
                }
                Some(next)
            }
            other => other.paragraphs(self)?.get(loc.index + 1),
        }
    }

    /// O(1) inverse of `following`: the paragraph whose `following()` is `id`, if any.
    pub(crate) fn preceding(&self, id: &str) -> Option<&Paragraph> {
        let super::index::IdEntry::Paragraph(loc) = self.index().entries.get(id)? else {
            return None;
        };
        if loc.index == 0 {
            return None;
        }
        match &loc.container {
            super::index::ContainerLoc::Body => self.blocks.get(loc.index - 1)?.paragraph(),
            super::index::ContainerLoc::TableCell { .. } => {
                let cell = loc.container.cell(self)?;
                if !cell.tables_before.is_empty() && cell.tables_before.contains_key(id) {
                    return None;
                }
                cell.paragraphs.get(loc.index - 1)
            }
            other => other.paragraphs(self)?.get(loc.index - 1),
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
            let is_nested_cell = self.cell_mut(key).is_some_and(|cell| {
                !cell.tables_before.is_empty()
                    || new.iter().any(|b| matches!(b, DocBlock::Table(_)))
            });
            if is_nested_cell {
                let cell = self.cell_mut(key).expect("cell checked");
                let mut blocks = cell.blocks();
                blocks.splice(at..at + remove, new);
                cell.replace_blocks(blocks)?;
                self.invalidate_index();
                return Ok(());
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
        self.invalidate_index();
        Ok(())
    }
}

fn visit_table_cells_mut(table: &mut DocTable, f: &mut impl FnMut(&str, &mut Vec<Paragraph>)) {
    for row in &mut table.rows {
        for cell in &mut row.cells {
            f(&cell.id, &mut cell.paragraphs);
            for nested in cell.tables_before.values_mut().flatten() {
                visit_table_cells_mut(nested, f);
            }
        }
    }
}

#[cfg(feature = "files")]
fn boxes_in(runs: &mut [super::Run]) -> impl Iterator<Item = (&str, &mut Vec<Paragraph>)> {
    runs.iter_mut()
        .filter_map(|r| match r.marks.object_mut() {
            Some(super::DocObject::Shape(shape)) => shape.story.as_deref_mut(),
            _ => None,
        })
        .map(|s| (s.id.as_str(), &mut s.paragraphs))
}
