//! Spreadsheet bindings in the shared wasm module.
use super::{from_js, from_json, to_js};
use crate::sheet_cells::OpenCells;
use usual_sheets::{
    CellRef, Clock, HomeNumberFormat, NumberFormat, Op, PrintPlanRequest, Range, SplitDelimiter,
    SplitOptions, Value, numfmt,
};
use wasm_bindgen::prelude::*;

/// `SpreadsheetML` SHA-512 verifier with a caller-supplied random salt.
#[wasm_bindgen(js_name=protectionHash, unchecked_return_type="SheetPasswordHash")]
pub fn protection_hash(password: &str, salt: &[u8]) -> Result<JsValue, JsError> {
    to_js(&usual_sheets::PasswordHash::new(password, salt, 100_000).map_err(error)?)
}

/// A workbook, held in the module's memory. Call `free()` when done with it.
#[wasm_bindgen]
#[derive(Debug, Default)]
pub struct Workbook {
    inner: usual_sheets::Workbook,
    /// The sheet an editor has open, whose cells it keeps in step (`openCells`).
    open: Option<OpenCells>,
}

#[wasm_bindgen]
impl Workbook {
    /// A new workbook, with one empty sheet.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// The workbook a file holds. Throws when it is not one, or a newer app wrote it.
    ///
    /// # Errors
    ///
    /// Why the file was refused.
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(json: &str) -> Result<Workbook, JsError> {
        Ok(Self {
            inner: usual_sheets::file::from_json(json).map_err(error)?,
            open: None,
        })
    }
    /// Decode Excel on the importing worker.
    #[wasm_bindgen(js_name=readXlsx,unchecked_return_type="[string, string[]]")]
    pub fn read_xlsx(bytes: &[u8], prefix: &str) -> Result<JsValue, JsError> {
        let (book, omitted) = usual_sheets::xlsx::read_with_prefix(bytes, prefix).map_err(error)?;
        to_js(&(usual_sheets::file::to_json(&book), omitted))
    }

    /// Prepare a single replaceWorkbook edit containing all the new sheets.
    #[wasm_bindgen(js_name=appendImported)]
    pub fn append_imported(
        existing: &str,
        source: &str,
        names: Vec<String>,
    ) -> Result<String, JsError> {
        let dest = usual_sheets::file::from_json(existing).map_err(error)?;
        let source = usual_sheets::file::from_json(source).map_err(error)?;
        let combined = usual_sheets::xlsx::append(dest, source, names).map_err(error)?;
        Ok(usual_sheets::file::to_json(&combined))
    }

    #[wasm_bindgen(js_name=toXlsx,unchecked_return_type="[Uint8Array<ArrayBuffer>, string[]]")]
    pub fn to_xlsx(&self) -> Result<JsValue, JsError> {
        struct Bytes(Vec<u8>);
        impl serde::Serialize for Bytes {
            fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                s.serialize_bytes(&self.0)
            }
        }
        let (bytes, omitted) = usual_sheets::xlsx::write(&self.inner).map_err(error)?;
        serde_wasm_bindgen::to_value(&(Bytes(bytes), omitted))
            .map_err(|e| JsError::new(&e.to_string()))
    }

    /// The workbook's file, at the current version.
    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self) -> String {
        usual_sheets::file::to_json(&self.inner)
    }

    #[wasm_bindgen(js_name=structureProtected)]
    pub fn structure_protected(&self) -> bool {
        self.inner.structure_protected()
    }

    #[wasm_bindgen(js_name=structurePasswordRequired)]
    pub fn structure_password_required(&self) -> bool {
        self.inner.structure_password_required()
    }
    #[wasm_bindgen(js_name=authorizeStructure)]
    pub fn authorize_structure(&mut self, password: &str) -> Result<(), JsError> {
        self.inner.authorize_structure(password).map_err(error)?;
        self.invalidate();
        Ok(())
    }
    #[wasm_bindgen(js_name=hasSessionProtectionAccess)]
    pub fn has_session_protection_access(&self, restoring: bool) -> bool {
        self.inner.has_session_protection_access(restoring)
    }

    #[wasm_bindgen(js_name=protectionPaused)]
    pub fn protection_paused(&self, sheet: &str) -> bool {
        self.inner.protection_paused(sheet)
    }

    #[wasm_bindgen(js_name=unlockedAreas, unchecked_return_type="SheetRange[]")]
    pub fn unlocked_areas(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.unlocked_areas(sheet).map_err(error)?)
    }

    #[wasm_bindgen(js_name=editableRange)]
    pub fn editable_range(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetRange")] range: JsValue,
    ) -> Result<bool, JsError> {
        self.inner
            .editable_range(sheet, from_js(range)?)
            .map_err(error)
    }

    #[expect(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen takes optional strings by value"
    )]
    #[wasm_bindgen(js_name=accessProtection)]
    pub fn access_protection(
        &mut self,
        sheet: &str,
        range: Option<String>,
        password: &str,
        resume: bool,
    ) -> Result<(), JsError> {
        self.inner
            .access_protection(sheet, range.as_deref(), password, resume)
            .map_err(error)?;
        self.invalidate();
        Ok(())
    }

    /// Applies an operation, as JSON. Throws, having changed nothing, when it is refused.
    ///
    /// # Errors
    ///
    /// Why the operation was refused, or that it is not an operation.
    pub fn apply(&mut self, op: &str) -> Result<(), JsValue> {
        let op: Op = from_json(op)?;
        self.inner.apply(op).map_err(error)?;
        self.invalidate();
        Ok(())
    }

    /// Apply one batch (operations as JSON) at the caller's clock and return its reverse in undo
    /// order.
    #[wasm_bindgen(js_name = applyBatch, unchecked_return_type = "SheetApplied")]
    pub fn apply_batch(
        &mut self,
        ops: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetClock")] clock: JsValue,
    ) -> Result<JsValue, JsValue> {
        let applied = self
            .inner
            .apply_ops_at(from_json(ops)?, from_js(clock)?)
            .map_err(error)?;
        self.note(&applied.changed);
        Ok(to_js(&applied)?)
    }

    /// Apply a batch (operations as JSON) and describe what changed for the local history.
    #[wasm_bindgen(js_name = applySummarized, unchecked_return_type = "SheetSummarized")]
    pub fn apply_summarized(
        &mut self,
        ops: &str,
        undo: bool,
        #[wasm_bindgen(unchecked_param_type = "SheetClock")] clock: JsValue,
    ) -> Result<JsValue, JsValue> {
        let summarized = self
            .inner
            .apply_ops_summarized_at(from_json(ops)?, undo, from_js(clock)?)
            .map_err(error)?;
        self.note(&summarized.applied.changed);
        Ok(to_js(&summarized)?)
    }

    /// A range's values, inputs and formats by its address (`A1:D20`), on a sheet given by its
    /// ID or name.
    ///
    /// # Errors
    ///
    /// When there is no such sheet, it is not an address, or the range is too large to read.
    #[wasm_bindgen(js_name = readRange, unchecked_return_type = "SheetRangeRead")]
    pub fn read_range(&self, sheet: &str, address: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.read_range(sheet, address).map_err(error)?)
    }

    /// What a sheet, given by its ID or name, holds, in short.
    ///
    /// # Errors
    ///
    /// When there is no such sheet.
    #[wasm_bindgen(js_name = sheetSummary, unchecked_return_type = "SheetSheetSummary")]
    pub fn sheet_summary(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.sheet_summary(sheet).map_err(error)?)
    }

    /// Applies an operation (as JSON) at a time, which the formulas it works out see in `TODAY`, `NOW` and
    /// the random functions. Throws, having changed nothing, when it is refused.
    ///
    /// # Errors
    ///
    /// Why the operation was refused, or that it is not an operation or the time not a clock.
    #[wasm_bindgen(js_name = applyAt)]
    pub fn apply_at(
        &mut self,
        op: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetClock")] clock: JsValue,
    ) -> Result<(), JsValue> {
        let op: Op = from_json(op)?;
        let clock: Clock = from_js(clock)?;
        self.inner.apply_at(op, clock).map_err(error)?;
        self.invalidate();
        Ok(())
    }

    /// Sets the date and time `TODAY`, `NOW` and the random functions see, and works out again
    /// the formulas that use them.
    ///
    /// # Errors
    ///
    /// When it is not a clock.
    #[wasm_bindgen(js_name = setClock)]
    pub fn set_clock(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "SheetClock")] clock: JsValue,
    ) -> Result<(), JsValue> {
        let clock: Clock = from_js(clock)?;
        self.inner.set_clock(clock);
        if let Some(open) = &mut self.open {
            open.recalculated();
        }
        Ok(())
    }

    /// Moves the clock on: formulas are worked out again only when the date has changed. Says
    /// whether it did.
    ///
    /// # Errors
    ///
    /// When it is not a clock.
    pub fn tick(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "SheetClock")] clock: JsValue,
    ) -> Result<bool, JsValue> {
        let clock: Clock = from_js(clock)?;
        let changed = self.inner.tick(clock);
        if changed && let Some(open) = &mut self.open {
            open.recalculated();
        }
        Ok(changed)
    }

    /// The sheets, in order.
    ///
    /// # Errors
    ///
    /// Never, in practice: only if the value cannot be made.
    #[wasm_bindgen(unchecked_return_type = "SheetSheetInfo[]")]
    pub fn sheets(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.sheets())
    }

    /// The cells of a sheet that have an input, in row and then column order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetCellView[]")]
    pub fn cells(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.cells(sheet).map_err(error)?)
    }

    /// The cells of a sheet, as `cells` gives them but as JSON (parsed faster than a sheet's
    /// worth of values is made), and from now on followed: `cellChanges` says what changed on
    /// it. One sheet at a time.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = openCells)]
    pub fn open_cells(&mut self, sheet: &str) -> Result<String, JsError> {
        self.open = None;
        let cells = self.inner.cells(sheet).map_err(error)?;
        let computed = self.inner.computed_cells(sheet).map_err(error)?;
        self.open = Some(OpenCells::new(sheet, computed));
        serde_json::to_string(&cells).map_err(|e| JsError::new(&e.to_string()))
    }

    /// What changed on the sheet `openCells` follows since it or this was last called:
    /// `undefined` when nothing did, `null` when it must be read whole again (or none is
    /// followed), or the cells of the areas that changed and the formulas' cells that show
    /// something new elsewhere.
    ///
    /// # Errors
    ///
    /// When the followed sheet is gone, which then is no longer followed.
    #[wasm_bindgen(
        js_name = cellChanges,
        unchecked_return_type = "{ areas: SheetRange[]; cells: SheetCellView[]; removed: SheetCellRef[] } | null | undefined"
    )]
    pub fn cell_changes(&mut self) -> Result<JsValue, JsError> {
        let Some(open) = self.open.as_mut().filter(|open| !open.whole()) else {
            return Ok(JsValue::NULL);
        };
        match open.read(&self.inner) {
            Ok(None) => Ok(JsValue::UNDEFINED),
            Ok(Some(changes)) => to_js(&changes),
            Err(e) => {
                self.open = None;
                Err(error(e))
            }
        }
    }

    /// The selected cell's spill range and anchor formula.
    ///
    /// # Errors
    ///
    /// When the cell or sheet is unknown.
    #[wasm_bindgen(js_name = spillRange, unchecked_return_type = "SheetSpillRange | undefined")]
    pub fn spill_range(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetCellRef")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at = from_js(at)?;
        let range = self.inner.spill_range(sheet, at).map_err(error)?;
        Ok(range.map_or(Ok(JsValue::UNDEFINED), |range| to_js(&range))?)
    }

    /// The first circular reference, preferring the current sheet.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = circularReference, unchecked_return_type = "SheetCircularReference | undefined")]
    pub fn circular_reference(&self, sheet: &str) -> Result<JsValue, JsError> {
        let reference = self.inner.circular_reference(sheet).map_err(error)?;
        reference.map_or(Ok(JsValue::UNDEFINED), |reference| to_js(&reference))
    }

    /// One cell's format.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID, or the coordinate is outside the engine limits.
    #[wasm_bindgen(unchecked_return_type = "SheetCellFormat")]
    pub fn format(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetCellRef")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = from_js(at)?;
        Ok(to_js(
            &self.inner.format(sheet, at.row, at.col).map_err(error)?,
        )?)
    }

    /// The formatted cells, in row and then column order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetFormattedCell[]")]
    pub fn formats(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.formats(sheet).map_err(error)?)
    }

    /// The formatted cells, as rectangles of the same format.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetFormatRegion[]", js_name = formatRegions)]
    pub fn format_regions(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.format_regions(sheet).map_err(error)?)
    }

    /// The marked border lines, as rectangles of the same line, horizontal and vertical.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetBorderRegions", js_name = borderRegions)]
    pub fn border_regions(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.border_regions(sheet).map_err(error)?)
    }

    /// The marked border lines, horizontal and vertical.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetBorderLines")]
    pub fn borders(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.borders(sheet).map_err(error)?)
    }

    /// The merged ranges, in top-left cell order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetRange[]")]
    pub fn merges(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.merges(sheet).map_err(error)?)
    }

    /// The sheet size, row and column overrides, and frozen counts.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetSheetLayout")]
    pub fn layout(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.layout(sheet).map_err(error)?)
    }

    /// The linked cells, in row and then column order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetCellLink[]")]
    pub fn links(&self, sheet: &str, stored_only: Option<bool>) -> Result<JsValue, JsError> {
        let links = if stored_only.unwrap_or(false) {
            self.inner.stored_links(sheet)
        } else {
            self.inner.links(sheet)
        };
        to_js(&links.map_err(error)?)
    }

    /// The comment threads, by cell in row and then column order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetCommentThread[]")]
    pub fn comments(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.comments(sheet).map_err(error)?)
    }

    /// The sheet's filter, or null.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetFilter | null")]
    pub fn filter(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.filter(sheet).map_err(error)?)
    }

    /// The rows the sheet's filter hides, in order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = filteredRows)]
    pub fn filtered_rows(&self, sheet: &str) -> Result<Vec<u32>, JsError> {
        self.inner.filtered_rows(sheet).map_err(error)
    }

    /// The tables, in the order they were added.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetTableView[]")]
    pub fn tables(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.tables(sheet).map_err(error)?)
    }

    /// The notes on this sheet.
    ///
    /// # Errors
    ///
    /// When the sheet is unknown.
    #[wasm_bindgen(unchecked_return_type = "SheetCellNote[]")]
    pub fn notes(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.notes(sheet).map_err(error)?)
    }

    /// The sheet's conditional rules in priority order.
    ///
    /// # Errors
    ///
    /// When the sheet is unknown.
    #[wasm_bindgen(js_name = conditionalRules, unchecked_return_type = "SheetConditionalRule[]")]
    pub fn conditional_rules(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.conditional_rules(sheet).map_err(error)?)
    }

    /// Conditional effects in the supplied area.
    ///
    /// # Errors
    ///
    /// When the sheet or area is invalid.
    #[wasm_bindgen(js_name = conditionalFormats, unchecked_return_type = "SheetConditionalFormat[]")]
    pub fn conditional_formats(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetRange")] area: JsValue,
    ) -> Result<JsValue, JsValue> {
        let area: Range = from_js(area)?;
        Ok(to_js(
            &self.inner.conditional_formats(sheet, area).map_err(error)?,
        )?)
    }

    /// Captures the source range for a clipboard command.
    ///
    /// # Errors
    ///
    /// When the sheet or source is invalid.
    #[wasm_bindgen(js_name = copyRange, unchecked_return_type = "SheetClipboardRange")]
    pub fn copy_range(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetRange")] area: JsValue,
    ) -> Result<JsValue, JsValue> {
        let area: Range = from_js(area)?;
        Ok(to_js(&self.inner.copy_range(sheet, area).map_err(error)?)?)
    }

    /// Captures one sheet as a clipboard file.
    ///
    /// # Errors
    ///
    /// When the sheet is unknown.
    #[wasm_bindgen(js_name = copySheet)]
    pub fn copy_sheet(&self, sheet: &str) -> Result<String, JsError> {
        self.inner.copy_sheet(sheet).map_err(error)
    }

    /// The nearby range proposed by the `AutoSum` command, when there is one.
    ///
    /// # Errors
    ///
    /// When the sheet or address is invalid.
    #[wasm_bindgen(js_name = autoSumRange, unchecked_return_type = "SheetRange | null")]
    pub fn auto_sum_range(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetCellRef")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = from_js(at)?;
        Ok(to_js(
            &self.inner.auto_sum_range(sheet, at).map_err(error)?,
        )?)
    }

    /// The sheet's drawing objects.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(unchecked_return_type = "SheetDrawing[]")]
    pub fn drawings(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.drawings(sheet).map_err(error)?)
    }

    /// The sheet's pivot table definitions.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = pivotTables, unchecked_return_type = "SheetPivotTable[]")]
    pub fn pivot_tables(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.pivot_tables(sheet).map_err(error)?)
    }

    /// The calculated pivot table report.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = pivotData, unchecked_return_type = "SheetPivotData")]
    pub fn pivot_data(&self, sheet: &str, id: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.pivot_data(sheet, id).map_err(error)?)
    }

    /// The sheet's saved print settings.
    ///
    /// # Errors
    /// When the sheet does not exist.
    #[wasm_bindgen(js_name = pageLayout, unchecked_return_type = "SheetPageLayout")]
    pub fn page_layout(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(self.inner.page_layout(sheet).map_err(error)?)
    }

    /// Plans the physical pages of a document.
    ///
    /// # Errors
    /// When the request is malformed or the engine refuses it.
    #[wasm_bindgen(js_name = printPlan, unchecked_return_type = "SheetPrintPage[]")]
    pub fn print_plan(
        &self,
        #[wasm_bindgen(unchecked_param_type = "SheetPrintPlanRequest")] request: JsValue,
    ) -> Result<JsValue, JsValue> {
        let request: PrintPlanRequest = from_js(request)?;
        Ok(to_js(&self.inner.print_plan(&request).map_err(error)?)?)
    }

    /// All workbook-scoped defined names.
    ///
    /// # Errors
    /// When serializing to JavaScript fails.
    #[wasm_bindgen(js_name = definedNames, unchecked_return_type = "SheetDefinedName[]")]
    pub fn defined_names(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.defined_names())
    }

    /// What a sheet's cells, a defined name or a Sheet Table give a document (LINK-SHEET-001):
    /// `at` is `{ anchor }`, a name's or table's ID, or `{ range }`, an address of the sheet.
    ///
    /// # Errors
    /// `[missingAddress]` when there is no such sheet, anchor or address.
    #[wasm_bindgen(js_name = linkValue, unchecked_return_type = "SheetLinkValue")]
    pub fn link_value(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetLinkAddress")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at: usual_sheets::LinkAddress = from_js(at)?;
        let value = self
            .inner
            .link_value(sheet, &at)
            .map_err(|_| JsError::new("[missingAddress] Missing address"))?;
        Ok(to_js(&value)?)
    }

    /// The documents' anchors the workbook's formulas name, each with its cached value and the
    /// cells that name it (LINK-SHEET-002).
    ///
    /// # Errors
    /// When serializing to JavaScript fails.
    #[wasm_bindgen(js_name = dataLinks, unchecked_return_type = "SheetDataLinkUse[]")]
    pub fn data_links(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.data_links())
    }

    /// The places of a sheet a document can link to: its Sheet Tables and visible names.
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = linkSources, unchecked_return_type = "SheetLinkSource[]")]
    pub fn link_sources(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.link_sources(sheet).map_err(error)?)
    }

    /// The ID of the table or name a range of a sheet is exactly, if any.
    ///
    /// # Errors
    /// When no sheet has the ID, or it is not a range.
    #[wasm_bindgen(js_name = linkAnchorAt)]
    pub fn link_anchor_at(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetRange")] range: JsValue,
    ) -> Result<Option<String>, JsValue> {
        let range: Range = from_js(range)?;
        Ok(self.inner.link_anchor_at(sheet, range).map_err(error)?)
    }

    /// The name the next hidden link anchor takes (`_Link1`, `_Link2`, …).
    #[wasm_bindgen(js_name = nextLinkName)]
    pub fn next_link_name(&self) -> String {
        self.inner.next_link_name()
    }

    /// The links a formula names by names the workbook has no link for yet, as written.
    ///
    /// # Errors
    /// When serializing to JavaScript fails.
    #[wasm_bindgen(js_name = unknownLinks, unchecked_return_type = "SheetLinkPlace[]")]
    pub fn unknown_links(&self, input: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.unknown_links(input))
    }

    /// The links one cell's formula names, each once.
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = cellLinks, unchecked_return_type = "SheetLinkPlace[]")]
    pub fn cell_links(&self, sheet: &str, row: u32, col: u32) -> Result<JsValue, JsError> {
        to_js(
            &self
                .inner
                .cell_data_links(sheet, usual_sheets::CellRef { row, col })
                .map_err(error)?,
        )
    }

    /// The link the workbook keeps for a document's anchor, if any.
    ///
    /// # Errors
    /// When serializing to JavaScript fails.
    #[wasm_bindgen(js_name = dataLink, unchecked_return_type = "SheetDataLink | undefined")]
    pub fn data_link(&self, part: &str, anchor: &str) -> Result<JsValue, JsError> {
        match self.inner.data_link(part, anchor) {
            Some(link) => to_js(&link),
            None => Ok(JsValue::UNDEFINED),
        }
    }

    /// The references of the links one sheet's formulas name, each once.
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = sheetLinkReferences, unchecked_return_type = "SheetLinkReference[]")]
    pub fn sheet_link_references(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.sheet_link_references(sheet).map_err(error)?)
    }

    /// The cells a Sheet Table or defined name covers, by its ID.
    ///
    /// # Errors
    /// When serializing to JavaScript fails.
    #[wasm_bindgen(js_name = linkAnchorArea, unchecked_return_type = "SheetLinkArea | undefined")]
    pub fn link_anchor_area(&self, anchor: &str) -> Result<JsValue, JsError> {
        match self.inner.link_anchor_area(anchor) {
            Some(area) => to_js(&area),
            None => Ok(JsValue::UNDEFINED),
        }
    }

    /// What a formula gives in a cell without being put there, its values row by row.
    ///
    /// # Errors
    /// When the worksheet or address is invalid.
    #[wasm_bindgen(js_name = evaluateFormula, unchecked_return_type = "SheetValue[]")]
    pub fn evaluate_formula(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetCellRef")] at: JsValue,
        input: &str,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = from_js(at)?;
        Ok(to_js(
            &self
                .inner
                .evaluate_formula(sheet, at, input)
                .map_err(error)?,
        )?)
    }

    /// The colours of the imported workbook's theme (light 1, dark 1, light 2, dark 2, accents 1
    /// to 6, hyperlink, followed hyperlink), or null for the default theme.
    ///
    /// # Errors
    /// When serializing to JavaScript fails.
    #[wasm_bindgen(unchecked_return_type = "string[] | null")]
    pub fn theme(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.theme())
    }

    /// The workbook's calculation mode.
    ///
    /// # Errors
    /// When serializing to JavaScript fails.
    #[wasm_bindgen(js_name = calculationMode, unchecked_return_type = "SheetCalculationMode")]
    pub fn calculation_mode(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.calculation_mode())
    }

    /// The worksheet's row and column outline groups.
    ///
    /// # Errors
    /// When the sheet does not exist.
    #[wasm_bindgen(js_name = outlineGroups, unchecked_return_type = "SheetOutlineGroup[]")]
    pub fn outline_groups(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.outline_groups(sheet).map_err(error)?)
    }

    /// The validation rule that applies to a cell.
    ///
    /// # Errors
    /// When the worksheet or address is invalid.
    #[wasm_bindgen(js_name = dataValidation, unchecked_return_type = "SheetDataValidation | null")]
    pub fn data_validation(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetCellRef")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = from_js(at)?;
        Ok(to_js(
            &self.inner.data_validation(sheet, at).map_err(error)?,
        )?)
    }

    /// The choices a list rule offers in the cell's dropdown.
    ///
    /// # Errors
    /// When the worksheet or address is invalid.
    #[wasm_bindgen(js_name = validationChoices, unchecked_return_type = "string[]")]
    pub fn validation_choices(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetCellRef")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = from_js(at)?;
        Ok(to_js(
            &self.inner.validation_choices(sheet, at).map_err(error)?,
        )?)
    }

    /// Checks a prospective input against the cell's validation rule.
    ///
    /// # Errors
    /// When the worksheet, address or input is invalid.
    #[wasm_bindgen(js_name = validateCellInput, unchecked_return_type = "SheetValidationResult")]
    pub fn validate_cell_input(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetCellRef")] at: JsValue,
        input: &str,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = from_js(at)?;
        Ok(to_js(
            &self
                .inner
                .validate_cell_input(sheet, at, input)
                .map_err(error)?,
        )?)
    }

    /// Preview of a delimiter split, including the first occupied destination.
    ///
    /// # Errors
    /// When the range, delimiters or output cells are invalid.
    #[wasm_bindgen(js_name = splitTextPreview, unchecked_return_type = "SheetSplitTextPreview")]
    pub fn split_text_preview(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetRange")] range: JsValue,
        #[wasm_bindgen(unchecked_param_type = "SheetSplitDelimiter[]")] delimiters: JsValue,
        #[wasm_bindgen(unchecked_param_type = "SheetSplitOptions | undefined")] options: JsValue,
    ) -> Result<JsValue, JsValue> {
        let range: Range = from_js(range)?;
        let delimiters: Vec<SplitDelimiter> = from_js(delimiters)?;
        let options: SplitOptions = if options.is_undefined() || options.is_null() {
            SplitOptions::default()
        } else {
            from_js(options)?
        };
        Ok(to_js(
            &self
                .inner
                .split_text_preview(sheet, range, &delimiters, &options)
                .map_err(error)?,
        )?)
    }

    /// Excel's Circle Invalid Data: the cells of the range that fail their validation rule,
    /// row by row, at most 255.
    ///
    /// # Errors
    /// When the worksheet or range is invalid.
    #[wasm_bindgen(js_name = invalidCells, unchecked_return_type = "SheetCellRef[]")]
    pub fn invalid_cells(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetRange")] range: JsValue,
    ) -> Result<JsValue, JsValue> {
        let range: Range = from_js(range)?;
        Ok(to_js(
            &self.inner.invalid_cells(sheet, range).map_err(error)?,
        )?)
    }

    /// Writes Flash Fill can learn from the destination's examples.
    ///
    /// # Errors
    /// When the range, destination or examples are invalid.
    #[wasm_bindgen(js_name = flashFillPreview, unchecked_return_type = "SheetDataWrite[]")]
    pub fn flash_fill_preview(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetRange")] source: JsValue,
        output_column: u32,
    ) -> Result<JsValue, JsValue> {
        let source: Range = from_js(source)?;
        Ok(to_js(
            &self
                .inner
                .flash_fill_preview(sheet, source, output_column)
                .map_err(error)?,
        )?)
    }

    /// Rows that Remove Duplicates would remove from the selected range.
    ///
    /// # Errors
    /// When the worksheet, range or columns are invalid.
    #[wasm_bindgen(js_name = duplicateRows, unchecked_return_type = "number[]")]
    pub fn duplicate_rows(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "SheetRange")] range: JsValue,
        #[wasm_bindgen(unchecked_param_type = "number[]")] columns: JsValue,
        has_header: bool,
    ) -> Result<JsValue, JsValue> {
        let range: Range = from_js(range)?;
        let columns: Vec<u32> = from_js(columns)?;
        Ok(to_js(
            &self
                .inner
                .duplicate_rows(sheet, range, &columns, has_header)
                .map_err(error)?,
        )?)
    }

    /// The sheet's slicers.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(unchecked_return_type = "SheetSlicer[]")]
    pub fn slicers(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.slicers(sheet).map_err(error)?)
    }

    /// The distinct values a slicer can select.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = slicerValues, unchecked_return_type = "SheetValue[]")]
    pub fn slicer_values(&self, sheet: &str, id: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.slicer_values(sheet, id).map_err(error)?)
    }

    /// Chart data for an Insert gallery type.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = insertChartData, unchecked_return_type = "SheetInsertChartData")]
    pub fn insert_chart_data(&self, sheet: &str, id: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.insert_chart_data(sheet, id).map_err(error)?)
    }

    /// The charts, bottom to top.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetChart[]")]
    pub fn charts(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.charts(sheet).map_err(error)?)
    }

    /// A chart's labels and series values, read from the cells.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID, or no chart on it has `id`.
    #[wasm_bindgen(js_name = chartData, unchecked_return_type = "SheetChartData")]
    pub fn chart_data(&self, sheet: &str, id: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.chart_data(sheet, id).map_err(error)?)
    }
}

/// A cell's address as people write it, such as `B3`.
///
/// # Errors
///
/// When the cell is outside a sheet.
#[wasm_bindgen(js_name = toA1)]
pub fn to_a1(row: u32, col: u32) -> Result<String, JsError> {
    Ok(CellRef::new(row, col).map_err(error)?.to_a1())
}

/// The cell an address such as `B3` names.
///
/// # Errors
///
/// When it is not an address, or is outside a sheet.
#[wasm_bindgen(js_name = fromA1, unchecked_return_type = "SheetCellRef")]
pub fn from_a1(address: &str) -> Result<JsValue, JsError> {
    to_js(&CellRef::from_a1(address).map_err(error)?)
}

/// Every function formulas can call, with its category, syntax and description.
///
/// # Errors
///
/// Never, in practice: only if the value cannot be made.
#[wasm_bindgen(js_name = functionCatalog, unchecked_return_type = "SheetFunctionInfo[]")]
pub fn function_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_sheets::function_catalog())
}

/// A formula as it is when copied `rows` down and `cols` right (negative: up, left). Any other
/// input comes back as it is.
#[wasm_bindgen(js_name = translateFormula)]
pub fn translate_formula(input: &str, rows: i32, cols: i32) -> String {
    usual_sheets::translate_formula(input, i64::from(rows), i64::from(cols))
}

/// A formula moved from one cell to another while transposing a copied range.
#[wasm_bindgen(js_name = transposeFormula)]
pub fn transpose_formula(
    input: &str,
    from_row: u32,
    from_col: u32,
    to_row: u32,
    to_col: u32,
) -> String {
    usual_sheets::transpose_formula(
        input,
        CellRef {
            row: from_row,
            col: from_col,
        },
        CellRef {
            row: to_row,
            col: to_col,
        },
    )
}

/// A number as a format shows it (the automatic format for `null`): its text and colour.
///
/// # Errors
///
/// When the format is not a number format.
#[wasm_bindgen(js_name = formatNumber, unchecked_return_type = "SheetShown")]
pub fn format_number(
    value: f64,
    #[wasm_bindgen(unchecked_param_type = "SheetNumberFormat | null")] format: JsValue,
) -> Result<JsValue, JsValue> {
    let format: Option<NumberFormat> = from_js(format)?;
    Ok(to_js(&numfmt::format_number(value, format.as_ref()))?)
}

/// The display of a typed formatted number, for choosing its column's width.
///
/// # Errors
///
/// When the format is not a number format.
#[wasm_bindgen(js_name = formattedEntryDisplay)]
pub fn formatted_entry_display(
    input: &str,
    #[wasm_bindgen(unchecked_param_type = "SheetNumberFormat | null")] format: JsValue,
    year: i32,
) -> Result<Option<String>, JsValue> {
    let format: Option<NumberFormat> = from_js(format)?;
    Ok(numfmt::formatted_entry_display(
        input,
        format.as_ref(),
        year,
    ))
}

/// The pattern a number format shows by: its own, or its kind's; `undefined` for automatic.
///
/// # Errors
///
/// When the format is not a number format.
#[wasm_bindgen(js_name = numberFormatPattern)]
pub fn number_format_pattern(
    #[wasm_bindgen(unchecked_param_type = "SheetNumberFormat")] format: JsValue,
) -> Result<Option<String>, JsValue> {
    let format: NumberFormat = from_js(format)?;
    Ok(numfmt::pattern_of(&format))
}

/// Whether a custom number format pattern can be read.
#[wasm_bindgen(js_name = isValidNumberFormat)]
pub fn is_valid_number_format(pattern: &str) -> bool {
    numfmt::is_valid_pattern(pattern)
}

/// The number format after Increase (`more`) or Decrease decimal places, for a cell of this
/// format and value; `undefined` when nothing changes.
///
/// # Errors
///
/// When the format or the value is not one.
#[wasm_bindgen(js_name = changeDecimals, unchecked_return_type = "SheetNumberFormat | undefined")]
pub fn change_decimals(
    #[wasm_bindgen(unchecked_param_type = "SheetNumberFormat | undefined")] format: JsValue,
    #[wasm_bindgen(unchecked_param_type = "SheetValue | undefined")] value: JsValue,
    more: bool,
) -> Result<JsValue, JsValue> {
    let format: Option<NumberFormat> = from_js(format)?;
    let value: Option<Value> = from_js(value)?;
    match numfmt::change_decimals(format.as_ref(), value.as_ref(), more) {
        Some(changed) => Ok(to_js(&changed)?),
        None => Ok(JsValue::UNDEFINED),
    }
}

/// A Home number format preset.
///
/// # Errors
///
/// When the preset name is unknown.
#[wasm_bindgen(js_name = homeNumberFormat, unchecked_return_type = "SheetNumberFormat")]
pub fn home_number_format(
    #[wasm_bindgen(unchecked_param_type = "SheetHomeNumberFormat")] preset: JsValue,
) -> Result<JsValue, JsValue> {
    let preset: HomeNumberFormat = from_js(preset)?;
    Ok(to_js(&usual_sheets::home_number_format(preset))?)
}

/// Named cell styles for the Home gallery.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = cellStyleCatalog, unchecked_return_type = "SheetCellStyle[]")]
pub fn cell_style_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_sheets::cell_style_catalog())
}

/// Named table styles for the Home gallery.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = tableStyleCatalog, unchecked_return_type = "SheetTableStylePreset[]")]
pub fn table_style_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_sheets::table_style_catalog())
}

/// Colors for the default workbook theme's color picker.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = themeColors, unchecked_return_type = "SheetThemeColor[]")]
pub fn theme_colors() -> Result<JsValue, JsError> {
    to_js(&usual_sheets::theme_colors())
}

/// Shape presets for the Insert gallery.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = shapeCatalog, unchecked_return_type = "SheetShapePreset[]")]
pub fn shape_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_sheets::shape_catalog())
}

/// Chart presets for the Insert gallery.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = insertChartCatalog, unchecked_return_type = "SheetChartPreset[]")]
pub fn insert_chart_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_sheets::insert_chart_catalog())
}

/// The highest native workbook version this build supports.
#[wasm_bindgen(js_name = fileVersion)]
pub fn file_version() -> u32 {
    usual_sheets::file::VERSION
}

impl Workbook {
    /// Notes what an applied change changed on the followed sheet.
    fn note(&mut self, changed: &usual_sheets::Changed) {
        if let Some(open) = &mut self.open {
            open.changed(changed);
        }
    }

    /// Something changed without saying what: the followed sheet is read whole next time.
    fn invalidate(&mut self) {
        if let Some(open) = &mut self.open {
            open.invalidate();
        }
    }
}

/// The core's error, as a JavaScript one whose message starts with its code in brackets, such
/// as `[unknown_sheet] no sheet has the ID "x"`. The TypeScript side reads the code back.
// By value, as `map_err` passes it.
#[allow(clippy::needless_pass_by_value)]
fn error(e: usual_sheets::Error) -> JsError {
    JsError::new(&format!("[{}] {e}", e.code()))
}
