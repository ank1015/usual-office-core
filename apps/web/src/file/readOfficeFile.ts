import { addAsset, loadBook } from '@usual-office/core';
import type { ImportMessage, ImportResult } from './import.worker.ts';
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
    // The pictures' bytes came from the worker: this page keeps them, and saving the content
    // that names them stores them (CHANGE-ASSET-002).
    if (result?.assets?.length) {
      await loadBook();
      for (const [, bytes] of result.assets) addAsset(bytes);
    }
    return result && { content: result.content, note: result.note };
  } finally {
    worker.terminate();
  }
}

// Home, File › Open and Upload From Device use the same reader and atomic storage path.
export async function importFromDevice(
  file: File,
  destination?: string,
  progress?: (stage: string) => void,
) {
  if (isWorkbookFile(file.name)) {
    progress?.('Saving workbook…');
    return openWorkbook(file);
  }
  const { isPowerPointFile, importPowerPoint } = await import('../slides/newSlides.ts');
  if (isPowerPointFile(file.name)) {
    progress?.('Saving presentation…');
    return importPowerPoint(file, destination);
  }
  const result = await readOfficeFile(file, progress);
  if (!result) throw new Error('This file could not be opened as a Word document.');
  const { createWorkbook, addDocument, importExcelWorkbook } = await import('../storage.ts');
  const excel = file.name.toLowerCase().endsWith('.xlsx');
  const name = file.name.replace(/\.(docx|xlsx)$/i, '').trim() || (excel ? 'Workbook' : 'Document');
  progress?.(excel ? 'Saving workbook…' : 'Saving document…');
  if (excel) return importExcelWorkbook(result.content, name, result.note, destination);
  return destination
    ? addDocument(destination, result.content, name, result.note)
    : createWorkbook(result.content, name, result.note);
}
