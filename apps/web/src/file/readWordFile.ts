import type { importDocx } from './docx.ts';
import type { ImportMessage } from './import.worker.ts';

export async function readWordFile(file: File, progress?: (stage: string) => void) {
  const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<ReturnType<typeof importDocx>>((resolve, reject) => {
      worker.addEventListener('message', ({ data }: MessageEvent<ImportMessage>) => {
        if ('stage' in data) progress?.(data.stage);
        else if ('error' in data) reject(new Error(data.error));
        else resolve(data.result);
      });
      worker.addEventListener('error', (event) => reject(new Error(event.message)));
      worker.postMessage(file, []);
    });
  } finally {
    worker.terminate();
  }
}
