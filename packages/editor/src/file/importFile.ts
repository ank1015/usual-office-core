// A host's way in for a file it has (the embed's `file`): the file as a new workbook the session
// keeps, as Home's New workbook and Import make one.

export type Imported = {
  /** The new workbook. */
  book: string;
  /** Its first tab. */
  tab: string;
};

/**
 * Keeps `file` (`.docx`, `.xlsx`, `.pptx` or `.uoffice`) as a new workbook, or a blank
 * document's workbook when there is none, and answers where it is.
 */
export async function importFile(
  file?: File,
  progress?: (stage: string) => void,
): Promise<Imported> {
  if (file) {
    const { importFromDevice } = await import('./readOfficeFile.ts');
    const record = await importFromDevice(file, undefined, progress);
    return { book: record.book, tab: record.id };
  }
  const [{ Document, load }, { createWorkbook }] = await Promise.all([
    import('@usual-office/core'),
    import('@usual-office/session/indexeddb'),
  ]);
  await load({ engines: ['book', 'docs'] });
  using blank = Document.create();
  const record = await createWorkbook(blank.toJson());
  return { book: record.book, tab: record.id };
}
