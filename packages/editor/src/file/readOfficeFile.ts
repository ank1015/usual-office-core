import { AssetStore, load } from '@usual-office/core';
import type { ImportMessage, ImportResult } from './import.worker.ts';
import type { Destination, Opened } from './destination.ts';
import { isWorkbookFile, openWorkbook } from './workbookFile.ts';

export async function readOfficeFile(file: File, progress?: (stage: string) => void) {
  const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
  try {
    const result = await new Promise<ImportResult>((resolve, reject) => {
      worker.addEventListener('message', ({ data }: MessageEvent<ImportMessage>) => {
        if ('stage' in data) progress?.(data.stage);
        else if ('error' in data) reject(new Error(data.error));
        else resolve(data.result);
      });
      worker.addEventListener('error', (event) => reject(new Error(event.message)));
      worker.postMessage(file, []);
    });
    // The pictures' bytes came from the worker: the workbook the content goes to keeps them,
    // and saving the content that names them stores them (CHANGE-ASSET-002).
    // The store is the book engine's: loaded first, as no page need have loaded it yet.
    await load({ engines: ['book'] });
    const assets = new AssetStore();
    for (const [, bytes] of result?.assets ?? []) assets.put(bytes);
    return result && { content: result.content, note: result.note, assets };
  } finally {
    worker.terminate();
  }
}

// Home, File › Open and Upload From Device use the same reader and atomic storage path.
export async function importFromDevice(
  file: File,
  to: Destination,
  progress?: (stage: string) => void,
): Promise<Opened> {
  const { backend, into } = to;
  if (isWorkbookFile(file.name)) {
    progress?.('Saving workbook…');
    return openWorkbook(backend, file);
  }
  const { isPowerPointFile, importPowerPoint } = await import('../slides/newSlides.ts');
  if (isPowerPointFile(file.name)) {
    progress?.('Saving presentation…');
    return importPowerPoint(file, to);
  }
  const result = await readOfficeFile(file, progress);
  if (!result) throw new Error('This file could not be opened as a Word document.');
  const [{ createWorkbook, importExcelWorkbook }, { addDocument, importSheets }] =
    await Promise.all([import('../workbook/create.ts'), import('../workbook/tabOps.ts')]);
  const excel = file.name.toLowerCase().endsWith('.xlsx');
  const name = file.name.replace(/\.(docx|xlsx)$/i, '').trim() || (excel ? 'Workbook' : 'Document');
  progress?.(excel ? 'Saving workbook…' : 'Saving document…');
  if (excel) {
    if (!into)
      return importExcelWorkbook(
        backend,
        result.content,
        name,
        result.note,
        result.assets,
        to.preferences,
      );
    const tab = await importSheets(into, result.content, result.note, result.assets);
    return { book: into.id, id: tab.id };
  }
  if (!into)
    return createWorkbook(
      backend,
      result.content,
      name,
      result.note,
      result.assets,
      to.preferences,
    );
  const tab = await addDocument(into, result.content, name, result.note, result.assets);
  return { book: into.id, id: tab.id };
}
