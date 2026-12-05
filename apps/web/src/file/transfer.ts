import { CoreError, type Envelope, Workbook } from '@usual-office/core';

import { type FileRecord, readSheet } from '../storage.ts';
import { csvWorkbook } from './csv.ts';
import { docxWorkbook, isDocx, withoutDocx } from './docx.ts';
import { opening } from './opening.ts';

async function readWorkbook(file: File): Promise<string | undefined> {
  const bytes = await file.arrayBuffer();
  let json: string;
  try {
    json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) return undefined; // Not UTF-8; keep the original bytes.
    throw error;
  }
  try {
    using workbook = Workbook.fromJson(json);
    return workbook.toJson();
  } catch (error) {
    if (error instanceof CoreError && ['invalid_file', 'newer_file'].includes(error.code)) {
      return undefined;
    }
    throw error;
  }
}

/** Read and validate before the workspace dialog enables Import. */
export async function readImport(
  file: File,
): Promise<{ content: string; name: string; note?: string | undefined }> {
  const name = file.name.replace(/\.[^.]*$/, '') || 'Untitled workbook';
  if (!/\.(usheet|docx|csv)$/i.test(file.name)) {
    throw new Error(`${file.name} can't be imported. Choose a .usheet, .docx or .csv file.`);
  }
  if (file.name.toLowerCase().endsWith('.csv'))
    return { name, content: csvWorkbook(await file.text()) };
  try {
    const { record, note } = await importFile(file, Date.now());
    if (record.kind === 'sheet') return { name, content: record.content, note };
  } catch (cause) {
    throw new Error(`${file.name} can't be read.`, { cause });
  }
  throw new Error(`${file.name} can't be read.`);
}

/** A file added to the workspace, and what the app says of it: what a .docx left out. */
export type Imported = { record: FileRecord; note?: string };

export async function importFile(file: File, now: number): Promise<Imported> {
  const metadata = {
    id: crypto.randomUUID(),
    name: file.name,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
  };
  if (file.name.toLowerCase().endsWith('.usheet')) {
    const content = await readWorkbook(file);
    if (content !== undefined) {
      return {
        record: {
          ...metadata,
          kind: 'sheet',
          name: file.name.slice(0, -7) || 'Untitled workbook',
          content,
        },
      };
    }
  }
  // A Word file opens as a workbook whose one tab is its document (DOCS-FILE-011); one the
  // engine cannot read is kept as it is.
  if (isDocx(file.name)) {
    const opened = docxWorkbook(new Uint8Array(await file.arrayBuffer()), file.name);
    if (opened !== undefined) {
      const record: FileRecord = {
        ...metadata,
        kind: 'sheet',
        name: withoutDocx(file.name),
        content: opened.content,
      };
      return opened.note === undefined ? { record } : { record, note: opened.note };
    }
  }
  return { record: { ...metadata, kind: 'upload', content: file } };
}

export async function downloadFile(id: string): Promise<void> {
  const { file, changes } = await readSheet(id);
  if (file.kind === 'sheet') downloadWorkbook(file.name, current(file.content, changes));
  else saveBlob(file.content.name, file.content);
}

export function downloadWorkbook(name: string, content: string) {
  saveBlob(`${name}.usheet`, new Blob([content], { type: 'application/json' }));
}

function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  // Do not use the file's MIME type to render uploads in the app: only offer them as downloads.
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** A spreadsheet's file as it is now: its saved copy with the changes after it. */
function current(content: string, changes: Envelope[]): string {
  if (changes.length === 0) return content;
  using workbook = opening(content, changes);
  return workbook.toJson();
}
