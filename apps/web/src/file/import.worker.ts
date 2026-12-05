import { loadCore } from '@usual-office/core';
import { importDocx } from './docx.ts';

export type ImportMessage =
  { stage: string } | { result: ReturnType<typeof importDocx> } | { error: string };

const send = (message: ImportMessage) => self.postMessage(message, { transfer: [] });
self.addEventListener('message', async ({ data: file }: MessageEvent<File>) => {
  try {
    const [bytes] = await Promise.all([file.arrayBuffer(), loadCore()]);
    send({ stage: 'Converting Word document…' });
    send({ result: importDocx(new Uint8Array(bytes)) });
  } catch (error) {
    send({ error: error instanceof Error ? error.message : String(error) });
  }
});
