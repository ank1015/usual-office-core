import {
  addAsset,
  Document as LocalDocument,
  loadCore,
  loadIo,
  type WorkerSnapshot,
} from '@usual-office/core';

export type WordExport = { bytes: Uint8Array<ArrayBuffer> } | { error: string };

self.addEventListener(
  'message',
  async ({ data }: MessageEvent<WorkerSnapshot & { title: string }>) => {
    try {
      await Promise.all([loadCore(), loadIo()]);
      // The bytes of its pictures, which the document names (CHANGE-ASSET-002).
      for (const [, bytes] of data.assets ?? []) addAsset(bytes);
      using model = LocalDocument.fromJson(data.content);
      if (data.pending.length) model.apply(data.pending);
      const bytes = model.docx(data.title);
      self.postMessage({ bytes } satisfies WordExport, { transfer: [bytes.buffer] });
    } catch (error) {
      self.postMessage({ error: String(error) } satisfies WordExport, { transfer: [] });
    }
  },
);
