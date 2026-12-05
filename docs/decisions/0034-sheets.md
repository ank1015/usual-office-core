# Sheets in a workbook

Sheets use a second pure Rust engine, `usual-sheets`, alongside the document engine in the
same wasm module. The requirements are in `spec/sheets/`.

- **One spreadsheet engine Workbook per workbook.** Every sheet tab is a grid. Keeping the
  grids together gives formulas, names, charts and pivots access to the other sheets.
  Document tabs continue to use their own Document handles (decision 0033).
- **Edits are local batches of operations.** The engine returns the reverse batch for undo.
  The caller can also request a bounded change summary. Collaboration, envelopes and
  rebasing stay in the closed product.
- **The native spreadsheet file starts at version 1.** It contains all the workbook's grids.
  The open product has no earlier spreadsheet files to migrate. In-cell HTML and HTML page
  tabs were dropped to keep executable web content out of the local spreadsheet model.
- **Browser storage comes next.** Plan one hidden record per workbook for the sheets engine
  JSON and one tab record per sheet with kind `sheet` and the engine sheet ID. The tab records
  supply the visible order alongside document tabs.
- **Excel interchange belongs to the sheets engine.** SpreadsheetML and WordprocessingML share
  the local ZIP, DEFLATE and XML implementation. Workbook downloads include the sheet tabs.
