//! Values read from file-local anchors and the last resolved state of a data link.
use super::{DocBlock, DocObject, Paragraph, text};
use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LinkReference {
    pub file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub part: Option<String>,
    pub at: LinkAddress,
    pub shown: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(untagged)]
pub enum LinkAddress {
    Anchor { anchor: String },
    Range { range: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(untagged)]
pub enum LinkScalar {
    Number(f64),
    String(String),
    Boolean(bool),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LinkValue {
    Text {
        paragraphs: Vec<LinkParagraph>,
    },
    Value {
        value: LinkScalar,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        format: Option<String>,
        /// The value as its source shows it (`$1,200.00`), which text shows instead.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        text: Option<String>,
    },
    Table {
        /// Whether `columns` are the source's own header row (a Sheet Table's, or a document
        /// table's repeated header row) rather than names made up for it (`Column 1`, …), which
        /// are not shown. Values cached before it was kept have none: see `LinkValue::header`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        header: Option<bool>,
        columns: Vec<LinkColumn>,
        rows: Vec<Vec<LinkCell>>,
    },
}

impl LinkValue {
    /// Whether a table's column names are a header row to show (LINK-VALUE-001): its flag, or for
    /// a value cached without one, unless the names are exactly `Column 1`, `Column 2`, ….
    #[must_use]
    pub fn header(&self) -> bool {
        match self {
            Self::Table {
                header: Some(header),
                ..
            } => *header,
            Self::Table { columns, .. } => !generated_columns(columns),
            _ => false,
        }
    }
}

/// Whether column names are the ones made up for a table with no header row.
fn generated_columns(columns: &[LinkColumn]) -> bool {
    columns
        .iter()
        .enumerate()
        .all(|(i, c)| c.name == format!("Column {}", i + 1))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LinkParagraph {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LinkColumn {
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LinkCell {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub value: Option<LinkScalar>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum LinkError {
    MissingFile,
    MissingAddress,
    NoAccess,
    WrongKind,
    Cycle,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LinkState {
    pub link: LinkReference,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cached: Option<LinkValue>,
    pub checked: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub error: Option<LinkError>,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LinkedBlock {
    pub id: String,
    #[cfg_attr(feature = "tsify", serde(flatten))]
    pub state: LinkState,
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style: Option<String>,
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub look: Option<u16>,
}

impl Serialize for LinkedBlock {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Wire<'a> {
            id: &'a str,
            link: &'a LinkReference,
            #[serde(skip_serializing_if = "Option::is_none")]
            cached: Option<&'a LinkValue>,
            checked: f64,
            #[serde(skip_serializing_if = "Option::is_none")]
            error: Option<&'a LinkError>,
            #[serde(skip_serializing_if = "Option::is_none")]
            style: Option<&'a str>,
            #[serde(skip_serializing_if = "Option::is_none")]
            look: Option<u16>,
        }
        Wire {
            id: &self.id,
            link: &self.state.link,
            cached: self.state.cached.as_ref(),
            checked: self.state.checked,
            error: self.state.error.as_ref(),
            style: self.style.as_deref(),
            look: self.look,
        }
        .serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for LinkedBlock {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        struct Wire {
            id: String,
            link: LinkReference,
            #[serde(default)]
            cached: Option<LinkValue>,
            checked: f64,
            #[serde(default)]
            error: Option<LinkError>,
            #[serde(default)]
            style: Option<String>,
            #[serde(default)]
            look: Option<u16>,
        }
        let w = Wire::deserialize(deserializer)?;
        Ok(Self {
            id: w.id,
            state: LinkState {
                link: w.link,
                cached: w.cached,
                checked: w.checked,
                error: w.error,
            },
            style: w.style,
            look: w.look,
        })
    }
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(untagged)]
pub enum LinkTarget {
    Object { object: crate::DocPlace },
    Block { block: String },
}

impl LinkState {
    pub(super) fn validate(&self) -> Result<(), Error> {
        crate::validate::check_id(&self.link.file)?;
        match &self.link.at {
            LinkAddress::Anchor { anchor } => crate::validate::check_id(anchor)?,
            LinkAddress::Range { range } => crate::validate::check_id(range)?,
        }
        if !crate::validate::check_time(self.checked) {
            return Err(Error::InvalidDoc("invalid link check time".into()));
        }
        if let Some(LinkValue::Table { columns, rows, .. }) = &self.cached
            && (columns.is_empty() || rows.iter().any(|r| r.len() != columns.len()))
        {
            return Err(Error::InvalidDoc(
                "linked table needs a rectangular grid".into(),
            ));
        }
        Ok(())
    }
    pub(crate) fn display(&self) -> String {
        if self.error == Some(LinkError::WrongKind) {
            return self.link.shown.clone();
        }
        match &self.cached {
            Some(LinkValue::Text { paragraphs }) => paragraphs
                .iter()
                .map(|p| p.text.as_str())
                .collect::<Vec<_>>()
                .join("\u{2028}"),
            Some(LinkValue::Value {
                text: Some(text), ..
            }) => text.clone(),
            Some(LinkValue::Value { value, .. }) => match value {
                LinkScalar::String(v) => v.clone(),
                LinkScalar::Boolean(v) => v.to_string(),
                LinkScalar::Number(v) => v.to_string(),
            },
            _ => self.link.shown.clone(),
        }
    }
}
fn paragraph_text(p: &Paragraph, from: u32, to: u32) -> Option<String> {
    Some(
        text::pieces(p, from, to)?
            .into_iter()
            .filter(|(_, r)| r.marks.deleted.is_none())
            .map(|(_, r)| match r.marks.object {
                Some(DocObject::Link(link)) => link.display(),
                Some(_) => String::new(),
                None => r.text,
            })
            .collect(),
    )
}
impl crate::Document {
    /// Reads the saved value of an anchor without opening any other file.
    /// # Errors
    /// Returns missingAddress when the source place is gone.
    pub fn link_value(&self, id: &str) -> Result<LinkValue, LinkError> {
        if let Some(t) = self.doc.table(id) {
            let mut rows = vec![
                vec![
                    LinkCell {
                        text: String::new(),
                        value: None
                    };
                    t.columns.len()
                ];
                t.rows.len()
            ];
            super::grid::walk(t, &mut |r, c, cell| {
                rows[r][c].text = cell
                    .paragraphs
                    .iter()
                    .filter_map(|p| paragraph_text(p, 0, text::paragraph_length(p)))
                    .collect::<Vec<_>>()
                    .join("\n");
            })
            .map_err(|_| LinkError::MissingAddress)?;
            let header = t.rows.first().is_some_and(|r| r.header == Some(true));
            let columns = if header {
                rows.remove(0)
                    .into_iter()
                    .map(|c| LinkColumn { name: c.text })
                    .collect()
            } else {
                (1..=t.columns.len())
                    .map(|i| LinkColumn {
                        name: format!("Column {i}"),
                    })
                    .collect()
            };
            return Ok(LinkValue::Table {
                header: Some(header),
                columns,
                rows,
            });
        }
        let range = self
            .resolve_anchor(id)
            .filter(|a| !a.range.deleted)
            .ok_or(LinkError::MissingAddress)?
            .range;
        let mut paragraphs = Vec::new();
        for p in self
            .doc
            .all_paragraphs()
            .skip_while(|p| p.id != range.from.paragraph)
        {
            let from = if p.id == range.from.paragraph {
                range.from.at
            } else {
                0
            };
            let to = if p.id == range.to.paragraph {
                range.to.at
            } else {
                text::paragraph_length(p)
            };
            paragraphs.push(LinkParagraph {
                text: paragraph_text(p, from, to).ok_or(LinkError::MissingAddress)?,
                style: Some(p.style.clone()),
            });
            if p.id == range.to.paragraph {
                break;
            }
        }
        Ok(LinkValue::Text { paragraphs })
    }
}

use super::{Doc, Marks, Run};
use crate::{Error, Op};

fn missing() -> Error {
    Error::InvalidDoc("no link at the selected place".into())
}
fn inline(p: &Paragraph, at: u32) -> Option<(usize, &LinkState)> {
    let mut offset = 0;
    for (i, r) in p.runs.iter().enumerate() {
        if offset == at
            && let Some(DocObject::Link(s)) = &r.marks.object
        {
            return Some((i, s));
        }
        offset += text::length(&r.text);
    }
    None
}
impl LinkTarget {
    pub(super) fn state<'a>(&self, doc: &'a Doc) -> Option<&'a LinkState> {
        match self {
            Self::Object { object } => {
                inline(doc.paragraph(&object.paragraph)?, object.at).map(|(_, s)| s)
            }
            Self::Block { block } => doc.blocks.iter().find_map(|b| match b {
                DocBlock::Linked(l) if l.id == *block => Some(&l.state),
                _ => None,
            }),
        }
    }
    pub(super) fn replace(&self, doc: &mut Doc, state: LinkState) -> Result<bool, Error> {
        state.validate()?;
        if self.state(doc) == Some(&state) {
            return Ok(false);
        }
        match self {
            Self::Object { object } => super::one(doc, &object.paragraph, |p| {
                let (i, _) = inline(p, object.at).ok_or_else(missing)?;
                p.runs[i].marks.object = Some(DocObject::Link(Box::new(state)));
                Ok(())
            }),
            Self::Block { block } => {
                for b in &mut doc.blocks {
                    if let DocBlock::Linked(l) = b
                        && l.id == *block
                    {
                        l.state = state;
                        return Ok(true);
                    }
                }
                Err(missing())
            }
        }
    }
    pub(crate) fn break_ops(&self, doc: &Doc) -> Result<Vec<Op>, Error> {
        match self {
            Self::Object { object } => {
                let p = doc.paragraph(&object.paragraph).ok_or_else(missing)?;
                let (i, s) = inline(p, object.at).ok_or_else(missing)?;
                let mut marks = p.runs[i].marks.clone();
                marks.object = None;
                Ok(vec![
                    Op::DeleteText {
                        paragraph: p.id.clone(),
                        from: object.at,
                        to: object.at + 1,
                    },
                    Op::InsertText {
                        paragraph: p.id.clone(),
                        at: object.at,
                        text: plain(&s.display()),
                        marks: Some(marks),
                    },
                ])
            }
            Self::Block { block } => {
                let Some(DocBlock::Linked(b)) = doc.blocks.iter().find(|b| b.id() == block) else {
                    return Err(missing());
                };
                let paragraphs = b.materialize(doc);
                Ok(vec![
                    Op::InsertParagraphs {
                        after: Some(super::DocAfter::Id(block.clone())),
                        container: None,
                        paragraphs,
                    },
                    Op::RemoveParagraphs {
                        paragraphs: vec![block.clone()],
                    },
                ])
            }
        }
    }
}
fn plain(s: &str) -> String {
    s.replace(['\r', '\n'], "\u{2028}").replace('\u{fffc}', "")
}
impl LinkedBlock {
    fn materialize(&self, doc: &Doc) -> Vec<DocBlock> {
        let taken = doc.ids();
        let mut n = 0;
        let mut id = || loop {
            n += 1;
            let s = format!("unlinked-{n}");
            if !taken.contains(&s.as_str()) {
                break s;
            }
        };
        let paragraph = |id: String, s: &str, style: Option<&str>| {
            let style = style
                .filter(|s| super::check_style(s, &doc.styles).is_ok())
                .unwrap_or("Normal");
            let mut p = Paragraph::new(id, style.to_owned());
            if !s.is_empty() {
                p.runs.push(Run {
                    text: plain(s),
                    marks: Marks::default(),
                });
            }
            p
        };
        match &self.state.cached {
            Some(value @ LinkValue::Table { columns, rows, .. }) if !columns.is_empty() => {
                // Column names made up for a table with no header row are not drawn.
                let header = value.header();
                let mut table = super::DocTable {
                    id: id(),
                    columns: vec![72.; columns.len()],
                    rows: vec![],
                    style: self.style.clone(),
                    look: self.look,
                    revision: None,
                    description: None,
                    title: None,
                    margins: None,
                    auto_fit: None,
                    word_style: None,
                    align: None,
                    indent: None,
                };
                let names = columns.iter().map(|c| c.name.as_str()).collect::<Vec<_>>();
                for (i, row) in header
                    .then_some(names)
                    .into_iter()
                    .chain(
                        rows.iter()
                            .map(|r| r.iter().map(|c| c.text.as_str()).collect()),
                    )
                    .enumerate()
                {
                    table.rows.push(super::DocRow {
                        id: id(),
                        header: (header && i == 0).then_some(true),
                        height: None,
                        exact_height: None,
                        cells: (0..columns.len())
                            .map(|j| super::DocCell {
                                id: id(),
                                paragraphs: vec![paragraph(
                                    id(),
                                    row.get(j).copied().unwrap_or(""),
                                    None,
                                )],
                                ..Default::default()
                            })
                            .collect(),
                    });
                }
                vec![DocBlock::Table(table)]
            }
            Some(LinkValue::Text { paragraphs }) if !paragraphs.is_empty() => paragraphs
                .iter()
                .map(|p| DocBlock::Paragraph(paragraph(id(), &p.text, p.style.as_deref())))
                .collect(),
            _ => vec![DocBlock::Paragraph(paragraph(
                id(),
                &self.state.display(),
                None,
            ))],
        }
    }
}
pub(super) fn change(doc: &mut Doc, op: Op) -> Result<bool, Error> {
    let (target, state) = match op {
        Op::RestoreLink { target, state } => (target, state),
        Op::SetLink { target, link } => (
            target,
            LinkState {
                link,
                cached: None,
                checked: 0.,
                error: None,
            },
        ),
        Op::RefreshLink {
            target,
            cached,
            checked,
            error,
            shown,
        } => {
            let mut state = target.state(doc).ok_or_else(missing)?.clone();
            state.checked = checked;
            state.error = error;
            if state.error.is_none()
                && matches!(target, LinkTarget::Object { .. })
                && matches!(cached, Some(LinkValue::Table { .. }))
            {
                state.error = Some(LinkError::WrongKind);
            } else if state.error.is_none() {
                state.cached = cached;
            }
            if let Some(shown) = shown {
                state.link.shown = shown;
            }
            (target, state)
        }
        _ => unreachable!(),
    };
    target.replace(doc, state)
}
