import {
  load,
  CoreError,
  importDocxSnapshotWithAssets,
  importXlsxWithAssets,
} from '@usual-office/core/io';
import { leftOutNote } from './docxNote.ts';

/** The file read, with the bytes of the pictures it names: they are this worker's alone. */
export type ImportResult =
  | {
      content: string;
      note: string | undefined;
      assets: [string, Uint8Array<ArrayBuffer>][];
    }
  | undefined;
export type ImportMessage = { stage: string } | { result: ImportResult } | { error: string };

function assetEntries(assets: Record<string, Uint8Array<ArrayBuffer>>): {
  entries: [string, Uint8Array<ArrayBuffer>][];
  transfer: ArrayBuffer[];
} {
  const entries = Object.entries(assets) as [string, Uint8Array<ArrayBuffer>][];
  const buffers = new Set<ArrayBuffer>();
  for (const [, data] of entries) {
    if (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) {
      buffers.add(data.buffer);
    }
  }
  return { entries, transfer: [...buffers] };
}

const send = (message: ImportMessage, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer });

self.addEventListener('message', async ({ data: file }: MessageEvent<File>) => {
  try {
    const [bytes] = await Promise.all([file.arrayBuffer(), load({ engines: ['io'] })]);
    if (file.name.toLowerCase().endsWith('.xlsx')) {
      send({ stage: 'Opening Excel workbook…' });
      const { content, leftOut, assets } = importXlsxWithAssets(
        new Uint8Array(bytes),
        crypto.randomUUID() + '-',
      );
      const { entries, transfer } = assetEntries(assets);
      send(
        {
          result: {
            content,
            note: leftOut.length ? 'Left out: ' + leftOut.join(', ') + '.' : undefined,
            assets: entries,
          },
        },
        transfer,
      );
      return;
    }
    send({ stage: 'Converting Word document…' });
    let read;
    try {
      read = importDocxSnapshotWithAssets(new Uint8Array(bytes));
    } catch (error) {
      if (error instanceof CoreError && error.code === 'invalid_docx') {
        send({ result: undefined });
        return;
      }
      throw error;
    }
    const { entries, transfer } = assetEntries(read.assets);
    send(
      {
        result: {
          content: read.content,
          note: leftOutNote(read.leftOut),
          assets: entries,
        },
      },
      transfer,
    );
  } catch (error) {
    send({ error: error instanceof Error ? error.message : String(error) });
  }
});
