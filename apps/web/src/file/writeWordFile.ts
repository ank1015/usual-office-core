import type { WorkerSnapshot } from '@usual-office/core';
import type { WordExport } from './export.worker.ts';

export async function writeWordFile(snapshot: WorkerSnapshot, title: string) {
  const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      worker.addEventListener('message', ({ data }: MessageEvent<WordExport>) => {
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.bytes);
      });
      worker.addEventListener('error', (event) => reject(new Error(event.message)));
      worker.postMessage({ ...snapshot, title }, []);
    });
  } finally {
    worker.terminate();
  }
}
