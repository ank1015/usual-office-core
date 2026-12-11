import { htmlFragment, textFragment } from '../clipboard.ts';
import { fitPicture } from './edits.ts';
import type { AssetStore } from '@usual-office/core';

import { embeddedPicture, type Picture, readPicture } from './files.ts';

/** HTML supplies image positions. A file flavor can supply the bytes for the same image. */
export async function pastedPictures(
  html: string | undefined,
  text: string | undefined,
  files: File[],
  limit: { width: number; height: number },
  assets: AssetStore,
) {
  const { inline, extra, images } = await clipboardPictures(html, files, limit, assets);
  let paragraphs = html ? htmlFragment(html, inline) : [];
  if (!paragraphs.some((p) => p.runs?.length)) paragraphs = textFragment(text ?? '');
  else if (
    text?.trim() &&
    !paragraphs.some((p) => p.runs?.some((r) => !r.object && r.text.trim())) &&
    !images.some((img) => img.alt === text.trim())
  ) {
    // Some clipboards put just the image in HTML and its accompanying caption in plain text.
    const caption = textFragment(text);
    const first = paragraphs[0];
    const end = caption.pop();
    if (first && end) first.runs = [...(end.runs ?? []), ...(first.runs ?? [])];
    paragraphs.unshift(...caption);
  }
  const last = paragraphs.at(-1);
  if (last && extra.length) {
    last.runs = [
      ...(last.runs ?? []),
      ...extra.map((object: Picture) => ({ text: '\uFFFC', object })),
    ];
  }
  return paragraphs;
}

export async function clipboardPictures(
  html: string | undefined,
  files: File[],
  limit: { width: number; height: number },
  assets: AssetStore,
) {
  const template = document.createElement('template');
  template.innerHTML = html ?? '';
  const images = [...template.content.querySelectorAll('img')];
  const read = async (file: File, alt?: string) => {
    const picture = await readPicture(file, assets);
    return { ...picture, ...fitPicture(picture, limit), ...(alt && { alt }) };
  };
  const inline = await Promise.all(
    images.map(async (img, i) => {
      const file = embeddedPicture(img.getAttribute('src') ?? '') ?? files[i];
      return file && read(file, img.alt).catch(() => undefined);
    }),
  );
  const extra = await Promise.all(files.slice(images.length).map((file) => read(file)));
  return { inline, extra, images };
}
