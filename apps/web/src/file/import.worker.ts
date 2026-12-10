import { loadCore, loadIo, pageAssets } from '@usual-office/core';
import { Workbook } from '@usual-office/core/sheets';
import { importDocx } from './docx.ts';

/** The file read, with the bytes of the pictures it names: they are this worker's alone. */
export type ImportResult =
  (NonNullable<ReturnType<typeof importDocx>> & { assets: [string, Uint8Array][] }) | undefined;
export type ImportMessage = { stage: string } | { result: ImportResult } | { error: string };

function withAssets(read: ReturnType<typeof importDocx>): ImportResult {
  return read && { ...read, assets: pageAssets(read.content) };
}

const send = (message: ImportMessage) => self.postMessage(message, { transfer: [] });
self.addEventListener('message', async ({ data: file }: MessageEvent<File>) => {
  try {
    const [bytes] = await Promise.all([file.arrayBuffer(), loadCore(), loadIo()]);
    if (file.name.toLowerCase().endsWith('.xlsx')) {
      send({ stage: 'Opening Excel workbook…' });
      const { content, leftOut } = Workbook.readXlsx(
        new Uint8Array(bytes),
        crypto.randomUUID() + '-',
      );
      send({
        result: withAssets({
          content,
          note: leftOut.length ? 'Left out: ' + leftOut.join(', ') + '.' : undefined,
        }),
      });
      return;
    }
    send({ stage: 'Converting Word document…' });
    send({ result: withAssets(importDocx(new Uint8Array(bytes))) });
  } catch (error) {
    send({ error: error instanceof Error ? error.message : String(error) });
  }
});
