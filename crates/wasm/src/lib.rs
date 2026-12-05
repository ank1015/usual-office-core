//! `usual-core` for the browser. Nothing is decided here: each function turns JavaScript values
//! into the core's and back, and calls the core.
//!
//! Values cross as plain JavaScript objects (by serde), and their TypeScript types are generated
//! from the core's own types (by tsify), so the two sides cannot disagree on a shape.

use usual_core::{
    CellRef, Clock, Envelope, HomeNumberFormat, NumberFormat, Op, PrintPlanRequest, Range,
    SplitDelimiter, SplitOptions, Value, numfmt,
};
use wasm_bindgen::prelude::*;

/// A workbook, held in the module's memory. Call `free()` when done with it.
#[wasm_bindgen]
#[derive(Debug, Default)]
pub struct Workbook {
    inner: usual_core::Workbook,
}

#[wasm_bindgen]
impl Workbook {
    /// A new workbook, with one empty sheet.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// A working copy for moving sequences of operations, including the workbook's formula clock.
    #[must_use]
    pub fn fork(&self) -> Self {
        Self {
            inner: self.inner.clone(),
        }
    }

    /// The workbook a file holds. Throws when it is not one, or a newer app wrote it.
    ///
    /// # Errors
    ///
    /// Why the file was refused.
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(json: &str) -> Result<Workbook, JsError> {
        Ok(Self {
            inner: usual_core::file::from_json(json).map_err(error)?,
        })
    }

    /// A new workbook whose one tab is a document of this ID and name, with this content and
    /// page.
    ///
    /// # Errors
    ///
    /// Why the tab or the document was refused, or that it is not a document's content.
    #[wasm_bindgen(js_name = fromDoc)]
    pub fn from_doc(
        id: &str,
        name: &str,
        #[wasm_bindgen(unchecked_param_type = "Doc")] doc: JsValue,
        #[wasm_bindgen(unchecked_param_type = "CommentThread[] | undefined")] comments: Option<
            JsValue,
        >,
    ) -> Result<Workbook, JsValue> {
        let doc: usual_core::Doc = serde_wasm_bindgen::from_value(doc)?;
        Ok(Self {
            inner: usual_core::Workbook::from_doc_with_comments(
                id,
                name,
                doc,
                comments
                    .map(serde_wasm_bindgen::from_value)
                    .transpose()?
                    .unwrap_or_default(),
            )
            .map_err(error)?,
        })
    }

    /// The workbook's file, at the current version.
    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self) -> String {
        usual_core::file::to_json(&self.inner)
    }

    /// Applies an operation. Throws, having changed nothing, when it is refused.
    ///
    /// # Errors
    ///
    /// Why the operation was refused, or that it is not an operation.
    pub fn apply(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Op")] op: JsValue,
    ) -> Result<(), JsValue> {
        let op: Op = serde_wasm_bindgen::from_value(op)?;
        self.inner.apply(op).map_err(error)?;
        Ok(())
    }

    /// Applies a change: all its operations or none, at the time it was made. Gives back the
    /// operations that reverse it and what it changed. Throws, having changed nothing, when it
    /// is refused.
    ///
    /// # Errors
    ///
    /// Why the change was refused, or that it is not an envelope.
    #[wasm_bindgen(js_name = applyEnvelope, unchecked_return_type = "Applied")]
    pub fn apply_envelope(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Envelope")] envelope: JsValue,
    ) -> Result<JsValue, JsValue> {
        let envelope: Envelope = serde_wasm_bindgen::from_value(envelope)?;
        Ok(to_js(&self.inner.apply_envelope(envelope).map_err(error)?)?)
    }

    /// Applies a change as `applyEnvelope` does, and says what it did: what a file's history
    /// lists for it, and where it was made.
    ///
    /// # Errors
    ///
    /// Why the change was refused, or that it is not an envelope.
    #[wasm_bindgen(js_name = applyEnvelopeSummarized, unchecked_return_type = "Summarized")]
    pub fn apply_envelope_summarized(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Envelope")] envelope: JsValue,
    ) -> Result<JsValue, JsValue> {
        let envelope: Envelope = serde_wasm_bindgen::from_value(envelope)?;
        Ok(to_js(
            &self
                .inner
                .apply_envelope_summarized(envelope)
                .map_err(error)?,
        )?)
    }

    /// A range's values, inputs and formats by its address (`A1:D20`), on a sheet given by its
    /// ID or name.
    ///
    /// # Errors
    ///
    /// When there is no such sheet, it is not an address, or the range is too large to read.
    #[wasm_bindgen(js_name = readRange, unchecked_return_type = "RangeRead")]
    pub fn read_range(&self, sheet: &str, address: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.read_range(sheet, address).map_err(error)?)
    }

    /// What a sheet, given by its ID or name, holds, in short.
    ///
    /// # Errors
    ///
    /// When there is no such sheet.
    #[wasm_bindgen(js_name = sheetSummary, unchecked_return_type = "SheetSummary")]
    pub fn sheet_summary(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.sheet_summary(sheet).map_err(error)?)
    }

    /// Applies an operation at a time, which the formulas it works out see in `TODAY`, `NOW` and
    /// the random functions. Throws, having changed nothing, when it is refused.
    ///
    /// # Errors
    ///
    /// Why the operation was refused, or that it is not an operation or the time not a clock.
    #[wasm_bindgen(js_name = applyAt)]
    pub fn apply_at(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Op")] op: JsValue,
        #[wasm_bindgen(unchecked_param_type = "Clock")] clock: JsValue,
    ) -> Result<(), JsValue> {
        let op: Op = serde_wasm_bindgen::from_value(op)?;
        let clock: Clock = serde_wasm_bindgen::from_value(clock)?;
        self.inner.apply_at(op, clock).map_err(error)?;
        Ok(())
    }

    /// `op` as it must be applied after `past`, both made on this workbook at the same time:
    /// none when what it acts on is gone, more than one when that was split. `pastFirst`
    /// (true when left out) says `past` is placed first in the order; false, ties go the other
    /// way.
    ///
    /// # Errors
    ///
    /// When either is not an operation.
    #[wasm_bindgen(unchecked_return_type = "Op[]")]
    pub fn transform(
        &self,
        #[wasm_bindgen(unchecked_param_type = "Op")] op: JsValue,
        #[wasm_bindgen(unchecked_param_type = "Op")] past: JsValue,
        #[wasm_bindgen(js_name = pastFirst)] past_first: Option<bool>,
    ) -> Result<JsValue, JsValue> {
        let op: Op = serde_wasm_bindgen::from_value(op)?;
        let past: Op = serde_wasm_bindgen::from_value(past)?;
        Ok(to_js(&self.inner.transform_ordered(
            &op,
            &past,
            past_first.unwrap_or(true),
        ))?)
    }

    /// Moves two sequences past each other on their common base.
    ///
    /// # Errors
    ///
    /// An input was not a list of operations or an original prefix was refused.
    #[wasm_bindgen(js_name = transformSequences, unchecked_return_type = "[Op[], Op[]]")]
    pub fn transform_sequences(
        &self,
        #[wasm_bindgen(unchecked_param_type = "Op[]")] later: JsValue,
        #[wasm_bindgen(unchecked_param_type = "Op[]")] earlier: JsValue,
    ) -> Result<JsValue, JsValue> {
        let later: Vec<Op> = serde_wasm_bindgen::from_value(later)?;
        let earlier: Vec<Op> = serde_wasm_bindgen::from_value(earlier)?;
        Ok(to_js(
            &self
                .inner
                .transform_sequences(&later, &earlier, true)
                .map_err(error)?,
        )?)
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
        #[wasm_bindgen(unchecked_param_type = "Clock")] clock: JsValue,
    ) -> Result<(), JsValue> {
        let clock: Clock = serde_wasm_bindgen::from_value(clock)?;
        self.inner.set_clock(clock);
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
        #[wasm_bindgen(unchecked_param_type = "Clock")] clock: JsValue,
    ) -> Result<bool, JsValue> {
        let clock: Clock = serde_wasm_bindgen::from_value(clock)?;
        Ok(self.inner.tick(clock))
    }

    /// The sheets, in order.
    ///
    /// # Errors
    ///
    /// Never, in practice: only if the value cannot be made.
    #[wasm_bindgen(unchecked_return_type = "SheetInfo[]")]
    pub fn sheets(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.sheets())
    }

    /// The cells of a sheet that have an input, in row and then column order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "CellView[]")]
    pub fn cells(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.cells(sheet).map_err(error)?)
    }

    /// One cell's format.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID, or the coordinate is outside the engine limits.
    #[wasm_bindgen(unchecked_return_type = "CellFormat")]
    pub fn format(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "CellRef")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = serde_wasm_bindgen::from_value(at)?;
        Ok(to_js(
            &self.inner.format(sheet, at.row, at.col).map_err(error)?,
        )?)
    }

    /// The formatted cells, in row and then column order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "FormattedCell[]")]
    pub fn formats(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.formats(sheet).map_err(error)?)
    }

    /// The formatted cells, as rectangles of the same format.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "FormatRegion[]", js_name = formatRegions)]
    pub fn format_regions(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.format_regions(sheet).map_err(error)?)
    }

    /// The marked border lines, as rectangles of the same line, horizontal and vertical.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "BorderRegions", js_name = borderRegions)]
    pub fn border_regions(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.border_regions(sheet).map_err(error)?)
    }

    /// The marked border lines, horizontal and vertical.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "BorderLines")]
    pub fn borders(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.borders(sheet).map_err(error)?)
    }

    /// The merged ranges, in top-left cell order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "Range[]")]
    pub fn merges(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.merges(sheet).map_err(error)?)
    }

    /// The sheet size, row and column overrides, and frozen counts.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "SheetLayout")]
    pub fn layout(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.layout(sheet).map_err(error)?)
    }

    /// The linked cells, in row and then column order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "CellLink[]")]
    pub fn links(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.links(sheet).map_err(error)?)
    }

    /// The comment threads, by cell in row and then column order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "CommentThread[]")]
    pub fn comments(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.comments(sheet).map_err(error)?)
    }

    /// The sheet's filter, or null.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "Filter | null")]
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
    #[wasm_bindgen(unchecked_return_type = "TableView[]")]
    pub fn tables(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.tables(sheet).map_err(error)?)
    }

    /// The notes on this sheet.
    ///
    /// # Errors
    ///
    /// When the sheet is unknown.
    #[wasm_bindgen(unchecked_return_type = "CellNote[]")]
    pub fn notes(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.notes(sheet).map_err(error)?)
    }

    /// The sheet's conditional rules in priority order.
    ///
    /// # Errors
    ///
    /// When the sheet is unknown.
    #[wasm_bindgen(js_name = conditionalRules, unchecked_return_type = "ConditionalRule[]")]
    pub fn conditional_rules(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.conditional_rules(sheet).map_err(error)?)
    }

    /// Conditional effects in the supplied area.
    ///
    /// # Errors
    ///
    /// When the sheet or area is invalid.
    #[wasm_bindgen(js_name = conditionalFormats, unchecked_return_type = "ConditionalFormat[]")]
    pub fn conditional_formats(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "Range")] area: JsValue,
    ) -> Result<JsValue, JsValue> {
        let area: Range = serde_wasm_bindgen::from_value(area)?;
        Ok(to_js(
            &self.inner.conditional_formats(sheet, area).map_err(error)?,
        )?)
    }

    /// Captures the source range for a clipboard command.
    ///
    /// # Errors
    ///
    /// When the sheet or source is invalid.
    #[wasm_bindgen(js_name = copyRange, unchecked_return_type = "ClipboardRange")]
    pub fn copy_range(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "Range")] area: JsValue,
    ) -> Result<JsValue, JsValue> {
        let area: Range = serde_wasm_bindgen::from_value(area)?;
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
    #[wasm_bindgen(js_name = autoSumRange, unchecked_return_type = "Range | null")]
    pub fn auto_sum_range(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "CellRef")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = serde_wasm_bindgen::from_value(at)?;
        Ok(to_js(
            &self.inner.auto_sum_range(sheet, at).map_err(error)?,
        )?)
    }

    /// The sheet's drawing objects.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(unchecked_return_type = "Drawing[]")]
    pub fn drawings(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.drawings(sheet).map_err(error)?)
    }

    /// The sheet's HTML/JS components.
    ///
    /// # Errors
    ///
    /// When the sheet does not exist.
    #[wasm_bindgen(unchecked_return_type = "Component[]")]
    pub fn components(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.components(sheet).map_err(error)?)
    }

    /// A page's content: its HTML and the ranges of sheets it reads.
    ///
    /// # Errors
    ///
    /// When no tab has the ID, or it is not a page.
    #[wasm_bindgen(unchecked_return_type = "Page")]
    pub fn page(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.page(sheet).map_err(error)?)
    }

    /// A document's content: its page, and its paragraphs, each list paragraph with its label.
    ///
    /// # Errors
    ///
    /// When no tab has the ID, or it is not a document.
    #[wasm_bindgen(unchecked_return_type = "Doc")]
    pub fn doc(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.doc(sheet).map_err(error)?)
    }

    /// Converts ordinary document edits to suggestions on their common starting document.
    ///
    /// # Errors
    ///
    /// The input or an edit is invalid.
    #[wasm_bindgen(js_name = suggestEdits, unchecked_return_type = "Op[]")]
    pub fn suggest_edits(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "Op[]")] ops: JsValue,
        #[wasm_bindgen(unchecked_param_type = "Suggestion")] mark: JsValue,
    ) -> Result<JsValue, JsValue> {
        let ops: Vec<Op> = serde_wasm_bindgen::from_value(ops)?;
        let mark = serde_wasm_bindgen::from_value(mark)?;
        Ok(to_js(
            &self
                .inner
                .suggest_edits(sheet, &ops, &mark)
                .map_err(error)?,
        )?)
    }

    /// A document's Word file (.docx), as its bytes.
    ///
    /// # Errors
    ///
    /// When no tab has the ID, or it is not a document.
    pub fn docx(&self, sheet: &str) -> Result<Vec<u8>, JsError> {
        self.inner.docx(sheet).map_err(error)
    }

    /// Resolves the sheet and cells of a linked range.
    ///
    /// # Errors
    /// When the source is invalid or missing.
    #[wasm_bindgen(js_name = docSheetRange, unchecked_return_type = "DataRange")]
    pub fn doc_sheet_range(&self, reference: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.doc_sheet_range(reference).map_err(error)?)
    }

    /// Reads a sheet table as the document currently shows it.
    ///
    /// # Errors
    /// When the document or table is missing.
    #[wasm_bindgen(js_name = docSheetTable, unchecked_return_type = "DocTable")]
    pub fn doc_sheet_table(&self, sheet: &str, id: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.doc_sheet_table(sheet, id).map_err(error)?)
    }

    /// Reads the formatted value of a document cell reference.
    ///
    /// # Errors
    /// When the document or reference is invalid.
    #[wasm_bindgen(js_name = docText)]
    pub fn doc_text(&self, sheet: &str, reference: &str) -> Result<String, JsError> {
        self.inner.doc_text(sheet, reference).map_err(error)
    }

    /// The built-in table styles.
    ///
    /// # Errors
    /// When the styles cannot be serialized.
    #[wasm_bindgen(js_name = docTableStyles, unchecked_return_type = "DocTableStyle[]")]
    pub fn doc_table_styles(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.doc_table_styles())
    }

    /// The styles every document has, as Word's built-in ones.
    ///
    /// # Errors
    ///
    /// Never, in practice: when they cannot be turned into JavaScript values.
    #[wasm_bindgen(js_name = docStyles, unchecked_return_type = "DocStyle[]")]
    pub fn doc_styles(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.doc_styles())
    }

    /// The sheet's pivot table definitions.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = pivotTables, unchecked_return_type = "PivotTable[]")]
    pub fn pivot_tables(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.pivot_tables(sheet).map_err(error)?)
    }

    /// The calculated pivot table report.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = pivotData, unchecked_return_type = "PivotData")]
    pub fn pivot_data(&self, sheet: &str, id: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.pivot_data(sheet, id).map_err(error)?)
    }

    /// The sheet's saved print settings.
    ///
    /// # Errors
    /// When the sheet does not exist.
    #[wasm_bindgen(js_name = pageLayout, unchecked_return_type = "PageLayout")]
    pub fn page_layout(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(self.inner.page_layout(sheet).map_err(error)?)
    }

    /// Plans the physical pages of a document.
    ///
    /// # Errors
    /// When the request is malformed or the engine refuses it.
    #[wasm_bindgen(js_name = printPlan, unchecked_return_type = "PrintPage[]")]
    pub fn print_plan(
        &self,
        #[wasm_bindgen(unchecked_param_type = "PrintPlanRequest")] request: JsValue,
    ) -> Result<JsValue, JsValue> {
        let request: PrintPlanRequest = serde_wasm_bindgen::from_value(request)?;
        Ok(to_js(&self.inner.print_plan(&request).map_err(error)?)?)
    }

    /// All workbook-scoped defined names.
    ///
    /// # Errors
    /// When serializing to JavaScript fails.
    #[wasm_bindgen(js_name = definedNames, unchecked_return_type = "DefinedName[]")]
    pub fn defined_names(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.defined_names())
    }

    /// What a formula gives in a cell without being put there, its values row by row.
    ///
    /// # Errors
    /// When the worksheet or address is invalid.
    #[wasm_bindgen(js_name = evaluateFormula, unchecked_return_type = "Value[]")]
    pub fn evaluate_formula(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "CellRef")] at: JsValue,
        input: &str,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = serde_wasm_bindgen::from_value(at)?;
        Ok(to_js(
            &self
                .inner
                .evaluate_formula(sheet, at, input)
                .map_err(error)?,
        )?)
    }

    /// The workbook's calculation mode.
    ///
    /// # Errors
    /// When serializing to JavaScript fails.
    #[wasm_bindgen(js_name = calculationMode, unchecked_return_type = "CalculationMode")]
    pub fn calculation_mode(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.calculation_mode())
    }

    /// The sites the workbook's pages may reach (decision 0023), by name.
    #[wasm_bindgen(js_name = allowedDomains)]
    pub fn allowed_domains(&self) -> Vec<String> {
        self.inner.allowed_domains()
    }

    /// The worksheet's row and column outline groups.
    ///
    /// # Errors
    /// When the sheet does not exist.
    #[wasm_bindgen(js_name = outlineGroups, unchecked_return_type = "OutlineGroup[]")]
    pub fn outline_groups(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.outline_groups(sheet).map_err(error)?)
    }

    /// The validation rule that applies to a cell.
    ///
    /// # Errors
    /// When the worksheet or address is invalid.
    #[wasm_bindgen(js_name = dataValidation, unchecked_return_type = "DataValidation | null")]
    pub fn data_validation(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "CellRef")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = serde_wasm_bindgen::from_value(at)?;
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
        #[wasm_bindgen(unchecked_param_type = "CellRef")] at: JsValue,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = serde_wasm_bindgen::from_value(at)?;
        Ok(to_js(
            &self.inner.validation_choices(sheet, at).map_err(error)?,
        )?)
    }

    /// Checks a prospective input against the cell's validation rule.
    ///
    /// # Errors
    /// When the worksheet, address or input is invalid.
    #[wasm_bindgen(js_name = validateCellInput, unchecked_return_type = "ValidationResult")]
    pub fn validate_cell_input(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "CellRef")] at: JsValue,
        input: &str,
    ) -> Result<JsValue, JsValue> {
        let at: CellRef = serde_wasm_bindgen::from_value(at)?;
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
    #[wasm_bindgen(js_name = splitTextPreview, unchecked_return_type = "SplitTextPreview")]
    pub fn split_text_preview(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "Range")] range: JsValue,
        #[wasm_bindgen(unchecked_param_type = "SplitDelimiter[]")] delimiters: JsValue,
        #[wasm_bindgen(unchecked_param_type = "SplitOptions | undefined")] options: JsValue,
    ) -> Result<JsValue, JsValue> {
        let range: Range = serde_wasm_bindgen::from_value(range)?;
        let delimiters: Vec<SplitDelimiter> = serde_wasm_bindgen::from_value(delimiters)?;
        let options: SplitOptions = if options.is_undefined() || options.is_null() {
            SplitOptions::default()
        } else {
            serde_wasm_bindgen::from_value(options)?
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
    #[wasm_bindgen(js_name = invalidCells, unchecked_return_type = "CellRef[]")]
    pub fn invalid_cells(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "Range")] range: JsValue,
    ) -> Result<JsValue, JsValue> {
        let range: Range = serde_wasm_bindgen::from_value(range)?;
        Ok(to_js(
            &self.inner.invalid_cells(sheet, range).map_err(error)?,
        )?)
    }

    /// Writes Flash Fill can learn from the destination's examples.
    ///
    /// # Errors
    /// When the range, destination or examples are invalid.
    #[wasm_bindgen(js_name = flashFillPreview, unchecked_return_type = "DataWrite[]")]
    pub fn flash_fill_preview(
        &self,
        sheet: &str,
        #[wasm_bindgen(unchecked_param_type = "Range")] source: JsValue,
        output_column: u32,
    ) -> Result<JsValue, JsValue> {
        let source: Range = serde_wasm_bindgen::from_value(source)?;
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
        #[wasm_bindgen(unchecked_param_type = "Range")] range: JsValue,
        #[wasm_bindgen(unchecked_param_type = "number[]")] columns: JsValue,
        has_header: bool,
    ) -> Result<JsValue, JsValue> {
        let range: Range = serde_wasm_bindgen::from_value(range)?;
        let columns: Vec<u32> = serde_wasm_bindgen::from_value(columns)?;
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
    #[wasm_bindgen(unchecked_return_type = "Slicer[]")]
    pub fn slicers(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.slicers(sheet).map_err(error)?)
    }

    /// The distinct values a slicer can select.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = slicerValues, unchecked_return_type = "Value[]")]
    pub fn slicer_values(&self, sheet: &str, id: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.slicer_values(sheet, id).map_err(error)?)
    }

    /// Chart data for an Insert gallery type.
    ///
    /// # Errors
    ///
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = insertChartData, unchecked_return_type = "InsertChartData")]
    pub fn insert_chart_data(&self, sheet: &str, id: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.insert_chart_data(sheet, id).map_err(error)?)
    }

    /// The charts, bottom to top.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(unchecked_return_type = "Chart[]")]
    pub fn charts(&self, sheet: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.charts(sheet).map_err(error)?)
    }

    /// A chart's labels and series values, read from the cells.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID, or no chart on it has `id`.
    #[wasm_bindgen(js_name = chartData, unchecked_return_type = "ChartData")]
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
#[wasm_bindgen(js_name = fromA1, unchecked_return_type = "CellRef")]
pub fn from_a1(address: &str) -> Result<JsValue, JsError> {
    to_js(&CellRef::from_a1(address).map_err(error)?)
}

/// A Word file (.docx) read into a document's content, with what it had that a document does
/// not, counted.
///
/// # Errors
///
/// When it is not a Word file this reads.
#[wasm_bindgen(js_name = docFromDocx, unchecked_return_type = "DocxRead")]
pub fn doc_from_docx(bytes: &[u8]) -> Result<JsValue, JsError> {
    to_js(&usual_core::doc_from_docx(bytes).map_err(error)?)
}

/// Every function formulas can call, with its category, syntax and description.
///
/// # Errors
///
/// Never, in practice: only if the value cannot be made.
#[wasm_bindgen(js_name = functionCatalog, unchecked_return_type = "FunctionInfo[]")]
pub fn function_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_core::function_catalog())
}

/// A formula as it is when copied `rows` down and `cols` right (negative: up, left). Any other
/// input comes back as it is.
#[wasm_bindgen(js_name = translateFormula)]
pub fn translate_formula(input: &str, rows: i32, cols: i32) -> String {
    usual_core::translate_formula(input, i64::from(rows), i64::from(cols))
}

/// A number as a format shows it (the automatic format for `null`): its text and colour.
///
/// # Errors
///
/// When the format is not a number format.
#[wasm_bindgen(js_name = formatNumber, unchecked_return_type = "Shown")]
pub fn format_number(
    value: f64,
    #[wasm_bindgen(unchecked_param_type = "NumberFormat | null")] format: JsValue,
) -> Result<JsValue, JsValue> {
    let format: Option<NumberFormat> = serde_wasm_bindgen::from_value(format)?;
    Ok(to_js(&numfmt::format_number(value, format.as_ref()))?)
}

/// The pattern a number format shows by: its own, or its kind's; `undefined` for automatic.
///
/// # Errors
///
/// When the format is not a number format.
#[wasm_bindgen(js_name = numberFormatPattern)]
pub fn number_format_pattern(
    #[wasm_bindgen(unchecked_param_type = "NumberFormat")] format: JsValue,
) -> Result<Option<String>, JsValue> {
    let format: NumberFormat = serde_wasm_bindgen::from_value(format)?;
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
#[wasm_bindgen(js_name = changeDecimals, unchecked_return_type = "NumberFormat | undefined")]
pub fn change_decimals(
    #[wasm_bindgen(unchecked_param_type = "NumberFormat | undefined")] format: JsValue,
    #[wasm_bindgen(unchecked_param_type = "Value | undefined")] value: JsValue,
    more: bool,
) -> Result<JsValue, JsValue> {
    let format: Option<NumberFormat> = serde_wasm_bindgen::from_value(format)?;
    let value: Option<Value> = serde_wasm_bindgen::from_value(value)?;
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
#[wasm_bindgen(js_name = homeNumberFormat, unchecked_return_type = "NumberFormat")]
pub fn home_number_format(
    #[wasm_bindgen(unchecked_param_type = "HomeNumberFormat")] preset: JsValue,
) -> Result<JsValue, JsValue> {
    let preset: HomeNumberFormat = serde_wasm_bindgen::from_value(preset)?;
    Ok(to_js(&usual_core::home_number_format(preset))?)
}

/// Named cell styles for the Home gallery.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = cellStyleCatalog, unchecked_return_type = "CellStyle[]")]
pub fn cell_style_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_core::cell_style_catalog())
}

/// Named table styles for the Home gallery.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = tableStyleCatalog, unchecked_return_type = "TableStylePreset[]")]
pub fn table_style_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_core::table_style_catalog())
}

/// Colors for the default workbook theme's color picker.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = themeColors, unchecked_return_type = "ThemeColor[]")]
pub fn theme_colors() -> Result<JsValue, JsError> {
    to_js(&usual_core::theme_colors())
}

/// Shape presets for the Insert gallery.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = shapeCatalog, unchecked_return_type = "ShapePreset[]")]
pub fn shape_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_core::shape_catalog())
}

/// Chart presets for the Insert gallery.
///
/// # Errors
///
/// Only if the JavaScript value cannot be made.
#[wasm_bindgen(js_name = insertChartCatalog, unchecked_return_type = "ChartPreset[]")]
pub fn insert_chart_catalog() -> Result<JsValue, JsError> {
    to_js(&usual_core::insert_chart_catalog())
}

/// The version of the workbook file this build writes.
/// The engine's version, which the changes it makes carry.
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    usual_core::ENGINE_VERSION.to_owned()
}

#[wasm_bindgen(js_name = fileVersion)]
pub fn file_version() -> u32 {
    usual_core::file::VERSION
}

/// The core's error, as a JavaScript one whose message starts with its code in brackets, such
/// as `[unknown_sheet] no sheet has the ID "x"`. The TypeScript side reads the code back.
// By value, as `map_err` passes it.
#[allow(clippy::needless_pass_by_value)]
fn error(e: usual_core::Error) -> JsError {
    JsError::new(&format!("[{}] {e}", e.code()))
}

fn to_js<T: serde::Serialize>(value: &T) -> Result<JsValue, JsError> {
    value
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .map_err(|e| JsError::new(&e.to_string()))
}

/// Whether an ID can name a paragraph or sheet object.
#[wasm_bindgen(js_name = isValidObjectId)]
pub fn is_valid_object_id(id: &str) -> bool {
    usual_core::is_valid_object_id(id)
}
