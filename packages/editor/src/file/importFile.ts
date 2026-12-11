// A host's way in for a file it has (the embed's `file`): the file as a new workbook in the
// backend, as Home's New workbook and Import make one.

import type { Backend } from '@usual-office/core/backend';

export type Imported = {
  /** The new workbook. */
  book: string;
  /** Its first tab. */
  tab: string;
};

/**
 * Keeps `file` (`.docx`, `.xlsx`, `.pptx` or `.uoffice`) as a new workbook in `backend`, or a
 * blank document's workbook when there is none, and answers where it is.
 */
export async function importFile(
  backend: Backend,
  file?: File,
  progress?: (stage: string) => void,
): Promise<Imported> {
  if (file) {
    const { importFromDevice } = await import('./readOfficeFile.ts');
    const record = await importFromDevice(file, { backend }, progress);
    return { book: record.book, tab: record.id };
  }
  const [{ Document, load }, { createWorkbook }] = await Promise.all([
    import('@usual-office/core'),
    import('../workbook/create.ts'),
  ]);
  await load({ engines: ['book', 'docs'] });
  using blank = Document.create();
  const record = await createWorkbook(backend, blank.toJson());
  return { book: record.book, tab: record.id };
}
