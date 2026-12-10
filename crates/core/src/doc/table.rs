//! Document tables and their edits. Geometry is checked on the candidate document.
use super::{Doc, DocAfter, DocBlock, DocCell, DocTable, ParagraphAlign, grid};
use crate::{BorderLines, Change, Document, Error, Op, VerticalAlign};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum TableBlock {
    Table(DocTable),
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum TableInput {
    Block(TableBlock),
    Table(DocTable),
}

pub(crate) fn read_table<'de, D: serde::Deserializer<'de>>(
    reader: D,
) -> Result<DocTable, D::Error> {
    Ok(match TableInput::deserialize(reader)? {
        TableInput::Block(TableBlock::Table(t)) | TableInput::Table(t) => t,
    })
}

pub(super) fn invalid(reason: &str) -> Error {
    Error::InvalidDoc(reason.into())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SplitCellIds {
    pub cell: String,
    pub paragraph: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct DocTableStyle {
    pub name: String,
    pub border_color: Option<String>,
    pub header_fill: Option<String>,
    pub header_color: Option<String>,
    pub band_fill: Option<String>,
}

type Style = (
    &'static str,
    Option<&'static str>,
    Option<&'static str>,
    Option<&'static str>,
    Option<&'static str>,
);
pub(super) const STYLES: &[Style] = &[
    ("Table Grid", Some("#000000"), None, None, None),
    ("Plain Table 1", None, None, None, None),
    (
        "Grid Table 1 Light",
        Some("#BFBFBF"),
        None,
        None,
        Some("#F2F2F2"),
    ),
    (
        "Grid Table 4 - Accent 1",
        Some("#8EAADB"),
        Some("#4472C4"),
        Some("#FFFFFF"),
        Some("#D9E2F3"),
    ),
    (
        "List Table 3 - Accent 1",
        None,
        Some("#4472C4"),
        Some("#FFFFFF"),
        Some("#D9E2F3"),
    ),
    (
        "Plain Table 2",
        Some("#333333"),
        None,
        None,
        Some("#F5F5F5"),
    ),
    (
        "Plain Table 3",
        Some("#BFBFBF"),
        Some("#EEEEEE"),
        None,
        None,
    ),
    (
        "Plain Table 4",
        Some("#777777"),
        Some("#DDDDDD"),
        None,
        Some("#F5F5F5"),
    ),
    ("Plain Table 5", Some("#333333"), None, None, None),
    (
        "Plain Table 6",
        Some("#BFBFBF"),
        Some("#EEEEEE"),
        None,
        Some("#F5F5F5"),
    ),
    (
        "Plain Table 7",
        Some("#777777"),
        Some("#DDDDDD"),
        None,
        None,
    ),
    (
        "Grid Table 1 - Accent 1",
        Some("#4472C4"),
        Some("#4472C4"),
        Some("#FFFFFF"),
        Some("#D9E2F3"),
    ),
    (
        "Grid Table 2 - Accent 2",
        Some("#ED7D31"),
        Some("#ED7D31"),
        Some("#FFFFFF"),
        Some("#FCE4D6"),
    ),
    (
        "Grid Table 3 - Accent 3",
        Some("#A5A5A5"),
        Some("#A5A5A5"),
        Some("#FFFFFF"),
        Some("#E7E6E6"),
    ),
    (
        "Grid Table 5 - Accent 6",
        Some("#70AD47"),
        Some("#70AD47"),
        Some("#FFFFFF"),
        Some("#E2EFDA"),
    ),
    (
        "Grid Table 6 - Accent 5",
        Some("#5B9BD5"),
        Some("#5B9BD5"),
        Some("#FFFFFF"),
        Some("#DDEBF7"),
    ),
    (
        "Grid Table 7 - Accent 4",
        Some("#8064A2"),
        Some("#8064A2"),
        Some("#FFFFFF"),
        Some("#E5DFEC"),
    ),
    (
        "List Table 1 - Accent 1",
        None,
        Some("#4472C4"),
        Some("#FFFFFF"),
        Some("#D9E2F3"),
    ),
    (
        "List Table 2 - Accent 2",
        None,
        Some("#ED7D31"),
        Some("#FFFFFF"),
        Some("#FCE4D6"),
    ),
    (
        "List Table 3 - Accent 3",
        None,
        Some("#A5A5A5"),
        Some("#FFFFFF"),
        Some("#E7E6E6"),
    ),
    (
        "List Table 4 - Accent 1",
        None,
        Some("#4472C4"),
        Some("#FFFFFF"),
        Some("#D9E2F3"),
    ),
    (
        "List Table 5 - Accent 6",
        None,
        Some("#70AD47"),
        Some("#FFFFFF"),
        Some("#E2EFDA"),
    ),
    (
        "List Table 6 - Accent 5",
        None,
        Some("#5B9BD5"),
        Some("#FFFFFF"),
        Some("#DDEBF7"),
    ),
    (
        "List Table 7 - Accent 4",
        None,
        Some("#8064A2"),
        Some("#FFFFFF"),
        Some("#E5DFEC"),
    ),
    (
        "Light Grid Accent 1",
        Some("#4F81BD"),
        None,
        None,
        Some("#D3DFEE"),
    ),
    ("Normal Table", None, None, None, None),
];
impl Document {
    /// Built-in table styles, in gallery order.
    pub fn doc_table_styles(&self) -> Vec<DocTableStyle> {
        STYLES
            .iter()
            .map(|&(name, border, header, text, band)| DocTableStyle {
                name: name.into(),
                border_color: border.map(str::to_owned),
                header_fill: header.map(str::to_owned),
                header_color: text.map(str::to_owned),
                band_fill: band.map(str::to_owned),
            })
            .collect()
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocTableChanges {
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub columns: Change<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style: Change<String>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub align: Change<ParagraphAlign>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub indent: Change<f64>,
}
impl DocTableChanges {
    fn apply(&self, target: &mut DocTable) {
        match &self.columns {
            Change::Keep => (),
            Change::Clear => {
                let average = target.columns.iter().sum::<f64>()
                    / f64::from(u32::try_from(target.columns.len()).unwrap_or(u32::MAX));
                target.columns.fill(average);
            }
            Change::Set(widths) => target.columns.clone_from(widths),
        }
        if !self.style.is_keep() {
            target.word_style = None;
        }
        self.style.apply_to(&mut target.style);
        self.align.apply_to(&mut target.align);
        self.indent.apply_to(&mut target.indent);
    }
    fn undoing(&self, target: &DocTable) -> Self {
        Self {
            columns: if self.columns.is_keep() {
                Change::Keep
            } else {
                Change::Set(target.columns.clone())
            },
            style: if self.style.is_keep() {
                Change::Keep
            } else {
                target.style.clone().map_or(Change::Clear, Change::Set)
            },
            align: if self.align.is_keep() {
                Change::Keep
            } else {
                target.align.map_or(Change::Clear, Change::Set)
            },
            indent: if self.indent.is_keep() {
                Change::Keep
            } else {
                target.indent.map_or(Change::Clear, Change::Set)
            },
        }
    }
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocCellChanges {
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub shading: Change<String>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub borders: Change<BorderLines>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub v_align: Change<VerticalAlign>,
}
impl DocCellChanges {
    fn apply(&self, target: &mut DocCell) {
        self.shading.apply_to(&mut target.shading);
        self.borders.apply_to(&mut target.borders);
        self.v_align.apply_to(&mut target.v_align);
    }
    fn undoing(&self, target: &DocCell) -> Self {
        Self {
            shading: if self.shading.is_keep() {
                Change::Keep
            } else {
                target.shading.clone().map_or(Change::Clear, Change::Set)
            },
            borders: if self.borders.is_keep() {
                Change::Keep
            } else {
                target.borders.clone().map_or(Change::Clear, Change::Set)
            },
            v_align: if self.v_align.is_keep() {
                Change::Keep
            } else {
                target.v_align.map_or(Change::Clear, Change::Set)
            },
        }
    }
}

pub(super) fn validate(t: &DocTable, assets: Option<&crate::Assets>) -> Result<(), Error> {
    if let Some(revision) = &t.revision {
        super::review::check_suggestions([Some(&revision.mark), None])?;
        for step in &revision.bands {
            super::review::check_suggestions([Some(&step.mark), None])?;
        }
        for original in revision
            .original
            .iter()
            .chain(revision.bands.iter().map(|b| &b.before))
        {
            if original.revision.is_some() || original.id != t.id {
                return Err(invalid("invalid original table in revision"));
            }
            validate(original, assets)?;
            let ids: std::collections::HashSet<_> = original.content_ids().collect();
            if ids.len() != original.content_ids().count() {
                return Err(invalid("duplicate ID in original grid"));
            }
            for p in original
                .rows
                .iter()
                .flat_map(|r| &r.cells)
                .flat_map(|c| &c.paragraphs)
            {
                super::normalize_paragraph(&mut p.clone(), assets)?;
            }
        }
    }
    if t.revision
        .as_ref()
        .is_some_and(|r| !super::table_bands::valid(t, r))
    {
        return Err(invalid("incompatible table band revisions"));
    }
    if t.margins.is_some_and(|m| {
        [m.top, m.left, m.bottom, m.right]
            .iter()
            .any(|n| !n.is_finite() || *n < 0.0)
    }) {
        return Err(invalid("cell margins must be nonnegative lengths"));
    }
    if t.rows.is_empty()
        || t.columns.is_empty()
        || t.columns.iter().any(|w| !w.is_finite() || *w <= 0.0)
    {
        return Err(invalid("a table needs rows and positive column widths"));
    }
    if t.style
        .as_ref()
        .is_some_and(|s| t.word_style.is_none() && !STYLES.iter().any(|v| v.0 == s))
        || t.align == Some(ParagraphAlign::Justify)
        || t.indent.is_some_and(|x| !x.is_finite())
    {
        return Err(invalid("invalid table style, alignment or indent"));
    }
    for row in &t.rows {
        if row.height.is_some_and(|x| !x.is_finite() || x < 0.0) {
            return Err(invalid("a row height must be zero or more points"));
        }
        for cell in &row.cells {
            for (before, nested) in &cell.tables_before {
                if !cell.paragraphs.iter().any(|p| &p.id == before) {
                    return Err(invalid(
                        "a nested table needs a following paragraph in its cell",
                    ));
                }
                for table in nested {
                    validate(table, assets)?;
                }
            }
            if cell
                .shading
                .as_ref()
                .is_some_and(|s| !crate::format::valid_color(s))
                || cell.borders.as_ref().is_some_and(|b| {
                    b.horizontal
                        .iter()
                        .chain(&b.vertical)
                        .any(|e| !crate::format::valid_color(&e.border.color))
                })
            {
                return Err(invalid("a cell colour must be #RRGGBB"));
            }
        }
    }
    grid::walk(t, &mut |_, _, _| {})
}

pub(crate) fn table_of<'a>(doc: &'a Doc, op: &Op) -> Option<&'a DocTable> {
    doc.blocks.iter().find_map(|b| {
        let DocBlock::Table(t) = b else {
            return None;
        };
        t.descendants().find(|&t| match op {
            Op::RestoreDocTable { table, .. } if table.id == t.id => true,
            Op::InsertTableRows { table, .. }
            | Op::RemoveTableRows { table, .. }
            | Op::InsertTableColumns { table, .. }
            | Op::RemoveTableColumns { table, .. }
            | Op::MergeTableCells { table, .. }
            | Op::SetTable { table, .. }
                if table == &t.id =>
            {
                true
            }
            Op::SplitTableCell { cell, .. } | Op::SetTableCell { cell, .. }
                if t.rows.iter().flat_map(|r| &r.cells).any(|c| &c.id == cell) =>
            {
                true
            }
            _ => false,
        })
    })
}

pub(super) fn edit(doc: &mut Doc, op: Op, assets: Option<&crate::Assets>) -> Result<bool, Error> {
    if let Op::InsertTable { after, table } = op {
        return super::edit(
            doc,
            Op::InsertParagraphs {
                after: after.map(DocAfter::Id),
                container: None,
                paragraphs: vec![DocBlock::Table(table)],
            },
            assets,
        );
    }
    let id = table_of(doc, &op)
        .ok_or_else(|| invalid("the table or cell does not exist"))?
        .id
        .clone();
    super::structural(doc, assets, |d| {
        let t = d
            .blocks
            .iter_mut()
            .find_map(|b| match b {
                DocBlock::Table(t) => t.find_mut(&id),
                _ => None,
            })
            .expect("located table");
        let restoring =
            matches!(&op, Op::RestoreDocTable { table } if table.revision != t.revision);
        match op {
            Op::RestoreDocTable { table, .. } => *t = table,
            Op::InsertTableRows { at, rows, .. } => grid::insert_rows(t, at, rows)?,
            Op::RemoveTableRows { rows, .. } => grid::remove_rows(t, &rows)?,
            Op::InsertTableColumns {
                at, widths, cells, ..
            } => grid::insert_columns(t, at, widths, cells)?,
            Op::RemoveTableColumns { at, count, .. } => grid::remove_columns(t, at, count)?,
            Op::MergeTableCells { from, to, .. } => grid::merge(t, &from, &to)?,
            Op::SplitTableCell { cell, ids, .. } => grid::split(t, &cell, ids)?,
            Op::SetTable { settings, .. } => settings.apply(t),
            Op::SetTableCell { cell, settings, .. } => settings.apply(
                t.rows
                    .iter_mut()
                    .flat_map(|r| &mut r.cells)
                    .find(|c| c.id == cell)
                    .expect("located cell"),
            ),
            _ => unreachable!("table edit"),
        }
        if !restoring
            && t.revision
                .as_ref()
                .is_some_and(|r| !super::table_bands::valid(t, r))
        {
            t.revision
                .as_mut()
                .expect("pending table revision")
                .bands
                .clear();
        }
        Ok(())
    })
}

pub(super) fn inverse(doc: &Doc, op: &Op) -> Option<Vec<Op>> {
    if let Op::InsertTable { table, .. } = op {
        return Some(vec![Op::RemoveParagraphs {
            paragraphs: vec![table.id.clone()],
        }]);
    }
    let t = table_of(doc, op)?;
    Some(vec![match op {
        Op::InsertTableRows { rows, .. } => Op::RemoveTableRows {
            table: t.id.clone(),
            rows: rows.iter().map(|r| r.id.clone()).collect(),
        },
        Op::InsertTableColumns { at, widths, .. } => Op::RemoveTableColumns {
            table: t.id.clone(),
            at: *at,
            count: widths.len(),
        },
        Op::SetTable { settings, .. } if !settings.style.is_keep() && t.word_style.is_some() => {
            Op::RestoreDocTable { table: t.clone() }
        }
        Op::SetTable { settings, .. } => Op::SetTable {
            table: t.id.clone(),
            settings: settings.undoing(t),
        },
        Op::SetTableCell { cell, settings, .. } => Op::SetTableCell {
            cell: cell.clone(),
            settings: settings.undoing(
                t.rows
                    .iter()
                    .flat_map(|r| &r.cells)
                    .find(|c| &c.id == cell)?,
            ),
        },
        _ => Op::RestoreDocTable { table: t.clone() },
    }])
}
