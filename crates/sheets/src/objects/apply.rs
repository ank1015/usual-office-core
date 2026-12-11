//! The operations on a sheet's objects, and the hooks other operations call so that objects
//! follow them.

use super::check_url;
use super::{CellLink, Chart, Comment};
use crate::structure::Move;
use crate::{CellRef, Error, MergeHow, Op, Range, Workbook};

impl Workbook {
    /// Applies an operation on links, comments, filters, sorting, tables or charts.
    pub(crate) fn apply_object(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::SetLink {
                sheet,
                row,
                col,
                url,
                text,
            } => self.set_link(&sheet, CellRef::new(row, col)?, url, text),
            Op::AddComment {
                sheet,
                row,
                col,
                id,
                author,
                text,
                at,
            } => self.add_comment(
                &sheet,
                CellRef::new(row, col)?,
                Comment {
                    id,
                    author,
                    text,
                    at,
                    edited_at: None,
                },
            ),
            Op::ReplyComment {
                thread,
                id,
                author,
                text,
                at,
            } => self.reply_comment(
                &thread,
                Comment {
                    id,
                    author,
                    text,
                    at,
                    edited_at: None,
                },
            ),
            Op::EditComment { id, text, at } => self.edit_comment(&id, text, at),
            Op::DeleteComment { id } => self.delete_comment(&id),
            Op::ResolveThread { thread, resolved } => self.resolve_thread(&thread, resolved),
            Op::SetFilter { sheet, range } => self.set_filter(&sheet, range),
            Op::SetFilterCriteria {
                sheet,
                column,
                criteria,
            } => self.set_filter_criteria(&sheet, column, criteria),
            Op::SortRange {
                sheet,
                range,
                keys,
                has_header,
            } => self.sort_range(&sheet, range, &keys, has_header),
            Op::SortFilter {
                sheet,
                column,
                ascending,
            } => self.sort_filter(&sheet, column, ascending),
            op => self.apply_table_or_chart(op),
        }
    }

    fn apply_table_or_chart(&mut self, op: Op) -> Result<(), Error> {
        let tables = matches!(
            op,
            Op::AddTable { .. }
                | Op::RemoveTable { .. }
                | Op::ResizeTable { .. }
                | Op::SetTableHeader { .. }
                | Op::SetTableColumn { .. }
        );
        self.apply_table_or_chart_op(op)?;
        if tables {
            self.formulas.tables_changed(&self.sheets);
        }
        Ok(())
    }

    fn apply_table_or_chart_op(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::AddTable {
                sheet,
                id,
                range,
                name,
                has_header,
            } => self.add_table(&sheet, id, range, name, has_header),
            Op::RemoveTable {
                table,
                convert_references,
            } => {
                self.remove_table(&table, convert_references == Some(true))?;
                self.refresh_pivot_sources();
                Ok(())
            }
            Op::RenameTable { table, name } => self.rename_table(&table, name),
            Op::ResizeTable { table, range } => {
                self.resize_table(&table, range)?;
                self.refresh_pivot_sources();
                Ok(())
            }
            Op::SetTableColumn {
                table,
                column,
                name,
                column_type,
            } => self.set_table_column(&table, column, name, column_type),
            Op::SetTableHeader { table, has_header } => self.set_table_header(&table, has_header),
            Op::SetTableStyle { table, style } => self.set_table_style(&table, style),
            Op::AddChart {
                sheet,
                id,
                spec,
                anchor,
                width,
                height,
            } => self.add_chart(
                &sheet,
                Chart {
                    id,
                    spec: *spec,
                    anchor,
                    width,
                    height,
                    z: 0,
                },
            ),
            Op::UpdateChart { chart, spec } => self.update_chart(&chart, *spec),
            Op::MoveChart {
                chart,
                anchor,
                width,
                height,
            } => self.move_chart(&chart, anchor, width, height),
            Op::RemoveChart { chart } => self.remove_chart(&chart),
            _ => unreachable!("only operations on objects come here"),
        }
    }

    fn set_link(
        &mut self,
        sheet: &str,
        at: CellRef,
        url: Option<String>,
        text: Option<String>,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let Some(url) = url else {
            if text.is_some() {
                return Err(Error::InvalidLink("a link's text needs its URL"));
            }
            self.sheets[index].objects.links.remove(&at);
            return Ok(());
        };
        check_url(&url)?;
        if let Some(text) = text {
            if text.trim().is_empty() {
                return Err(Error::InvalidLink("a link's text is empty"));
            }
            // Checks its own refusals (a covered cell, a long input) before it changes.
            self.set_cell(sheet, at.row, at.col, text)?;
        } else {
            if !self.sheets[index].bounds().has(at) {
                return Err(Error::Bounds("a link's cell must be on the sheet"));
            }
            if self.sheets[index]
                .merges
                .iter()
                .any(|m| m.has(at) && (m.start_row, m.start_col) != (at.row, at.col))
            {
                return Err(Error::InvalidMerge);
            }
        }
        self.sheets[index].objects.links.insert(at, url);
        Ok(())
    }

    /// The links on a sheet, in row and then column order.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn links(&self, sheet: &str) -> Result<Vec<CellLink>, Error> {
        self.cell_links(sheet, true)
    }

    /// Explicitly stored links, excluding links computed by formulas.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn stored_links(&self, sheet: &str) -> Result<Vec<CellLink>, Error> {
        self.cell_links(sheet, false)
    }

    fn cell_links(&self, sheet: &str, include_formulas: bool) -> Result<Vec<CellLink>, Error> {
        let index = self.sheet_index(sheet)?;
        let set = &self.sheets[index].objects.links;
        // A stored link wins over a link returned by a formula at the same cell.
        let made = if include_formulas {
            self.formulas.links(index)
        } else {
            Vec::new()
        };
        let mut links: Vec<CellLink> = set
            .iter()
            .map(|(&at, url)| (at, url.clone()))
            .chain(made.into_iter().filter(|(at, _)| !set.contains_key(at)))
            .map(|(at, url)| CellLink {
                row: at.row,
                col: at.col,
                url,
            })
            .collect();
        usual_base::sort::sort_by_key(&mut links, |link| (link.row, link.col));
        Ok(links)
    }

    /// Merging: refused in a table; the links of the cells it covers go with their inputs.
    pub(crate) fn merge_cells(
        &mut self,
        id: &str,
        range: Range,
        how: MergeHow,
    ) -> Result<(), Error> {
        if self
            .sheet(id)?
            .objects
            .tables
            .iter()
            .any(|t| t.range.intersection(range).is_some())
        {
            return Err(Error::InvalidTable("cells in a table cannot be merged"));
        }
        self.prune_cells(id, &[range], |s, _| s.merge(range, how))?;
        let index = self.sheet_index(id)?;
        let sheet = &mut self.sheets[index];
        let merges = &sheet.merges;
        sheet.objects.links.retain(|&at, _| {
            !merges
                .iter()
                .any(|m| m.has(at) && (m.start_row, m.start_col) != (at.row, at.col))
        });
        self.formulas.merges_changed(&self.sheets, index, range);
        Ok(())
    }

    /// After a structural change of the sheet at `index`, its objects (computed before it, by
    /// `Objects::moved`) and the chart ranges on it, in every sheet.
    pub(crate) fn objects_restructured(
        &mut self,
        index: usize,
        mut objects: super::Objects,
        change: Move,
    ) {
        let sheet = &mut self.sheets[index];
        objects.clamp_anchors(sheet.bounds());
        sheet.objects = objects;
        let id = sheet.id.clone();
        self.move_chart_ranges(&id, change);
    }
}
