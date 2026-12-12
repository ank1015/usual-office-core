import type { WordExport } from './export.worker.ts';

/** A document for the export worker: its packed binary checkpoint (or JSON) and the bytes of the
 * assets it names, so the worker writes `.docx` with `@usual-office/core/io` alone. */
export type WorkerSnapshot = {
  checkpoint: Uint8Array<ArrayBuffer> | string;
  assets: [asset: string, bytes: Uint8Array][];
};

export async function writeWordFile(snapshot: WorkerSnapshot, title: string) {
  const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      worker.addEventListener('message', ({ data }: MessageEvent<WordExport>) => {
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.bytes);
      });
      worker.addEventListener('error', (event) => reject(new Error(event.message)));
      const transfer = new Set<ArrayBuffer>();
      if (
        snapshot.checkpoint instanceof Uint8Array &&
        snapshot.checkpoint.buffer instanceof ArrayBuffer &&
        snapshot.checkpoint.byteOffset === 0 &&
        snapshot.checkpoint.byteLength === snapshot.checkpoint.buffer.byteLength
      ) {
        transfer.add(snapshot.checkpoint.buffer);
      }
      for (const [, bytes] of snapshot.assets) {
        if (
          bytes.buffer instanceof ArrayBuffer &&
          bytes.byteOffset === 0 &&
          bytes.byteLength === bytes.buffer.byteLength
        ) {
          transfer.add(bytes.buffer);
        }
      }
      worker.postMessage({ ...snapshot, title }, [...transfer]);
    });
  } finally {
    worker.terminate();
  }
}
