// Videos in the Design pane (CANVAS-EDIT-033): Replace, the poster, the playback flags and the
// fit, each one batch over the picked `video`s.
import type { Op } from '@usual-office/core/canvas';

import { isVideoFile, pictureName, videoName } from '../edit/clipboard.ts';
import type { EditController } from '../edit/controller.ts';
import { MAX_PICTURE_BYTES, MAX_VIDEO_BYTES, pictureMime, videoMime } from '../io/importFiles.ts';
import { newId } from '../stage/frames.ts';
import { renamedOps } from './image.ts';

/** The playback flags, as boolean attributes. */
export const VIDEO_FLAGS = [
  ['autoplay', 'Autoplay'],
  ['loop', 'Loop'],
  ['muted', 'Muted'],
  ['controls', 'Controls'],
] as const;

export type VideoFlag = (typeof VIDEO_FLAGS)[number][0];

/** The fit menu: Fill, Fit and Crop as `object-fit` cover, contain and none. */
export const VIDEO_FITS = [
  { value: 'cover', label: 'Fill' },
  { value: 'contain', label: 'Fit' },
  { value: 'none', label: 'Crop' },
] as const;

/** A video's attributes as the engine has them. */
export function videoAttributes(
  edit: EditController,
  frame: string,
  id: string,
): ReadonlyMap<string, string> {
  try {
    return new Map(edit.session.canvas.element(frame, id).attributes.map((a) => [a.name, a.value]));
  } catch {
    return new Map();
  }
}

/** The `source` children of a video. */
function sourcesOf(edit: EditController, frame: string, id: string): string[] {
  const canvas = edit.session.canvas;
  try {
    return canvas
      .childNodes(frame, id)
      .flatMap((n) => (n.kind === 'element' ? [n.id] : []))
      .filter((child) => canvas.element(frame, child).tag === 'source');
  } catch {
    return [];
  }
}

/** What a video shows: its `src`, else its first `source`'s. */
function shownRef(edit: EditController, frame: string, id: string): string | undefined {
  const src = videoAttributes(edit, frame, id).get('src');
  if (src) return src;
  const [first] = sourcesOf(edit, frame, id);
  return first ? videoAttributes(edit, frame, first).get('src') : undefined;
}

/** A refusal of a file, said as the import says it. */
export class VideoFileError extends Error {}

/** The bytes and type of a video file, or a refusal. */
async function videoBytes(file: File): Promise<{ bytes: Uint8Array; mime: string }> {
  if (!isVideoFile(file)) throw new VideoFileError(`${file.name} isn't an MP4 or WebM video`);
  if (file.size > MAX_VIDEO_BYTES) throw new VideoFileError(`${file.name} is over 100 MB`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = videoMime(bytes);
  if (!mime) throw new VideoFileError(`${file.name} isn't an MP4 or WebM video`);
  return { bytes, mime };
}

/**
 * Replaces a video with a file: the asset, its `source`s removed and `src` pointed at it. A
 * layer name made from the old file is made from the new one (as for pictures).
 */
export async function replaceVideo(
  edit: EditController,
  frame: string,
  id: string,
  file: File,
): Promise<boolean> {
  const { bytes, mime } = await videoBytes(file);
  const asset = newId('a');
  const ops: Op[] = [
    { type: 'addAsset', id: asset, name: file.name || 'Video', mime, bytes },
    ...renamedOps(edit, frame, id, shownRef(edit, frame, id), file.name, videoName),
  ];
  const sources = sourcesOf(edit, frame, id);
  if (sources.length > 0) ops.push({ type: 'removeElements', frame, elements: sources });
  ops.push({ type: 'setAttribute', frame, element: id, name: 'src', value: `asset:${asset}` });
  return edit.session.apply(ops) !== undefined;
}

/** Sets the picked videos' poster to a picture file, or clears it with null. One batch. */
export async function setPoster(
  edit: EditController,
  frame: string,
  ids: readonly string[],
  file: File | null,
): Promise<boolean> {
  const ops: Op[] = [];
  let value: string | undefined;
  if (file) {
    if (file.size > MAX_PICTURE_BYTES) throw new VideoFileError(`${file.name} is over 20 MB`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = pictureMime(bytes);
    if (!mime) throw new VideoFileError(`${file.name} isn't a picture this app can read`);
    const asset = newId('a');
    ops.push({ type: 'addAsset', id: asset, name: file.name || pictureName(''), mime, bytes });
    value = `asset:${asset}`;
  }
  for (const element of ids)
    ops.push({ type: 'setAttribute', frame, element, name: 'poster', value });
  return edit.session.apply(ops) !== undefined;
}

/** Turns a playback flag on or off on the picked videos. One batch. */
export function setFlag(
  edit: EditController,
  frame: string,
  ids: readonly string[],
  flag: VideoFlag,
  on: boolean,
): void {
  edit.session.apply(
    ids.map((element) => ({
      type: 'setAttribute',
      frame,
      element,
      name: flag,
      value: on ? '' : undefined,
    })),
  );
}
