import type { WorkerSnapshot } from '@usual-office/core/docs';
import { load, docToDocx } from '@usual-office/core/io';

export type WordExport = { bytes: Uint8Array<ArrayBuffer> } | { error: string };

self.addEventListener(
  'message',
  async ({ data }: MessageEvent<WorkerSnapshot & { title: string }>) => {
    try {
      await load({ engines: ['io'] });
      const bytes = docToDocx(data.checkpoint, data.assets, data.title);
      self.postMessage({ bytes } satisfies WordExport, { transfer: [bytes.buffer] });
    } catch (error) {
      self.postMessage({ error: String(error) } satisfies WordExport, { transfer: [] });
    }
  },
);
