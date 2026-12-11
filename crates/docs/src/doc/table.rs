//! Document tables and their edits. Geometry is checked on the candidate document.
use super::{Doc, DocAfter, DocBlock, DocCell, DocTable, ParagraphAlign, grid};
use crate::{BorderLines, Change, Document, Error, Op, VerticalAlign};
use serde::{Deserialize, Serialize};

pub(crate) fn read_table_str(raw: &str) -> Result<DocTable, serde_json::Error> {
    let obj = usual_base::de::scan_object(raw)?;
    if obj.tag("kind").as_deref() == Some("table") {
        let stripped = obj.without_key("kind")?;
        serde_json::from_str(&stripped)
    } else {
        serde_json::from_str(raw)
    }
}

pub(super) fn invalid(reason: &str) -> Error {
    Error::InvalidDoc(reason.into())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
    match op {
        Op::RestoreDocTable { table, .. } => doc.table(&table.id),
        Op::InsertTableRows { table, .. }
        | Op::RemoveTableRows { table, .. }
        | Op::InsertTableColumns { table, .. }
        | Op::RemoveTableColumns { table, .. }
        | Op::MergeTableCells { table, .. }
        | Op::SetTable { table, .. } => doc.table(table),
        Op::SplitTableCell { cell, .. } | Op::SetTableCell { cell, .. } => doc.table_for_cell(cell),
        _ => None,
    }
}

#[allow(clippy::too_many_lines)] // Dispatches fast paths for SetTable/SetTableCell and single-table validation.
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
    if let Op::SetTable { table, settings } = op {
        let Some(t) = doc.table(&table) else {
            return Err(invalid("the table or cell does not exist"));
        };
        if let Change::Set(widths) = &settings.columns
            && (widths.len() != t.columns.len()
                || widths.iter().any(|w| !w.is_finite() || *w <= 0.0))
        {
            return Err(invalid("a table needs rows and positive column widths"));
        }
        if let Change::Set(s) = &settings.style
            && !STYLES.iter().any(|v| v.0 == s)
        {
            return Err(invalid("invalid table style, alignment or indent"));
        }
        if settings.align == Change::Set(ParagraphAlign::Justify)
            || matches!(settings.indent, Change::Set(x) if !x.is_finite())
        {
            return Err(invalid("invalid table style, alignment or indent"));
        }
        let t = doc.table_mut(&table).expect("located table");
        let before_cols = t.columns.clone();
        let before_style = t.style.clone();
        let before_word_style = t.word_style.clone();
        let before_align = t.align;
        let before_indent = t.indent;
        let before_bands = t.revision.as_ref().map_or(0, |r| r.bands.len());
        settings.apply(t);
        if t.revision
            .as_ref()
            .is_some_and(|r| !super::table_bands::valid(t, r))
        {
            t.revision
                .as_mut()
                .expect("pending table revision")
                .bands
                .clear();
        }
        let after_bands = t.revision.as_ref().map_or(0, |r| r.bands.len());
        return Ok(t.columns != before_cols
            || t.style != before_style
            || t.word_style != before_word_style
            || t.align != before_align
            || t.indent != before_indent
            || after_bands != before_bands);
    }
    if let Op::SetTableCell { cell, settings } = op {
        if let Change::Set(s) = &settings.shading
            && !crate::format::valid_color(s)
        {
            return Err(invalid("a cell colour must be #RRGGBB"));
        }
        if let Change::Set(b) = &settings.borders
            && b.horizontal
                .iter()
                .chain(&b.vertical)
                .any(|e| !crate::format::valid_color(&e.border.color))
        {
            return Err(invalid("a cell colour must be #RRGGBB"));
        }
        let Some(c) = doc.cell_mut(&cell) else {
            return Err(invalid("the table or cell does not exist"));
        };
        let before_shading = c.shading.clone();
        let before_borders = c.borders.clone();
        let before_v_align = c.v_align;
        settings.apply(c);
        return Ok(c.shading != before_shading
            || c.borders != before_borders
            || c.v_align != before_v_align);
    }
    let id = table_of(doc, &op)
        .ok_or_else(|| invalid("the table or cell does not exist"))?
        .id
        .clone();
    let t_loc = match doc.index().entries.get(&id) {
        Some(super::index::IdEntry::Table(loc)) => loc.clone(),
        _ => return Err(invalid("the table or cell does not exist")),
    };
    let can_prune = matches!(
        op,
        Op::RemoveTableRows { .. } | Op::RemoveTableColumns { .. } | Op::RestoreDocTable { .. }
    );
    let old = t_loc.get(doc).expect("located table");
    let mut candidate = old.clone();
    let restoring =
        matches!(&op, Op::RestoreDocTable { table } if table.revision != candidate.revision);
    match op {
        Op::RestoreDocTable { table, .. } => candidate = *table,
        Op::InsertTableRows { at, rows, .. } => grid::insert_rows(&mut candidate, at, rows)?,
        Op::RemoveTableRows { rows, .. } => grid::remove_rows(&mut candidate, &rows)?,
        Op::InsertTableColumns {
            at, widths, cells, ..
        } => grid::insert_columns(&mut candidate, at, widths, cells)?,
        Op::RemoveTableColumns { at, count, .. } => {
            grid::remove_columns(&mut candidate, at, count)?;
        }
        Op::MergeTableCells { from, to, .. } => grid::merge(&mut candidate, &from, &to)?,
        Op::SplitTableCell { cell, ids, .. } => grid::split(&mut candidate, &cell, ids)?,
        _ => unreachable!("table edit"),
    }
    if !restoring
        && candidate
            .revision
            .as_ref()
            .is_some_and(|r| !super::table_bands::valid(&candidate, r))
    {
        candidate
            .revision
            .as_mut()
            .expect("pending table revision")
            .bands
            .clear();
    }
    // Validate ONLY the single modified table against the maintained index (no full-Doc clone).
    let mut old_ids = usual_base::FxHashSet::default();
    super::for_each_table_id(old, &mut |id| {
        old_ids.insert(id);
    });
    let mut seen = usual_base::FxHashSet::default();
    let mut id_err: Option<Error> = None;
    super::for_each_table_id(&candidate, &mut |id| {
        if id_err.is_some() {
            return;
        }
        if let Err(e) = crate::validate::check_id(id) {
            id_err = Some(e);
            return;
        }
        if !seen.insert(id.to_owned()) || (!old_ids.contains(id) && doc.has_id(id)) {
            id_err = Some(Error::DuplicateId {
                kind: "paragraph",
                id: id.to_owned(),
            });
        }
    });
    if let Some(e) = id_err {
        return Err(e);
    }
    super::validate_table_contents(doc, &mut candidate, assets)?;
    if candidate == *old {
        return Ok(false);
    }
    let previous = (!doc.notes.is_empty() && can_prune && super::table_may_hold_reference(old))
        .then(|| super::references::referenced(doc));
    *t_loc.get_mut(doc).expect("located table") = candidate;
    doc.invalidate_index();
    if let Some(previous) = previous {
        super::references::prune(doc, &previous);
    }
    Ok(true)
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
            Op::RestoreDocTable {
                table: Box::new(t.clone()),
            }
        }
        Op::SetTable { settings, .. } => Op::SetTable {
            table: t.id.clone(),
            settings: Box::new(settings.undoing(t)),
        },
        Op::SetTableCell { cell, settings, .. } => Op::SetTableCell {
            cell: cell.clone(),
            settings: Box::new(
                settings.undoing(
                    t.rows
                        .iter()
                        .flat_map(|r| &r.cells)
                        .find(|c| &c.id == cell)?,
                ),
            ),
        },
        _ => Op::RestoreDocTable {
            table: Box::new(t.clone()),
        },
    }])
}
