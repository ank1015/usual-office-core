import { describe, expect, it } from 'vitest';
import { imageFromUrl } from './image.ts';

describe('[CANVAS-EDIT-033] Replace by URL', () => {
  it('refuses data: URLs and other schemes', async () => {
    await expect(imageFromUrl('data:image/png;base64,AAAA')).rejects.toMatchObject({
      code: 'inline_data',
    });
    await expect(imageFromUrl('file:///x.png')).rejects.toMatchObject({ code: 'invalid_url' });
    await expect(imageFromUrl('example')).rejects.toMatchObject({ code: 'invalid_url' });
  });
});
