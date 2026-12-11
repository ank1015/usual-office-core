// Pictures in the Design pane (CANVAS-EDIT-033): the sizing menu's styles, and Replace, which
// adds the file as an asset and points the `img` or the background at it in one batch.
import type { Op } from '@usual-office/core/canvas';

import { pictureName } from '../edit/clipboard.ts';
import type { EditController } from '../edit/controller.ts';
import type { ElementInfo, ImageFill } from '../runtime/protocol.ts';
import { nameFromFile } from '../io/importFiles.ts';
import { withSvgNamespace } from '../io/svgImport.ts';
import { newId } from '../stage/frames.ts';
import type { Styles } from './cssValues.ts';

export type Sizing = 'fill' | 'fit' | 'stretch' | 'original' | 'scaleDown' | 'tile';

export const IMG_SIZINGS: readonly { value: Sizing; label: string }[] = [
  { value: 'fill', label: 'Fill' },
  { value: 'fit', label: 'Fit' },
  { value: 'stretch', label: 'Stretch' },
  { value: 'original', label: 'Original' },
  { value: 'scaleDown', label: 'Scale down' },
];

export const BACKGROUND_SIZINGS: readonly { value: Sizing; label: string }[] = [
  { value: 'fill', label: 'Fill' },
  { value: 'fit', label: 'Fit' },
  { value: 'stretch', label: 'Stretch' },
  { value: 'original', label: 'Original' },
  { value: 'tile', label: 'Tile' },
];

const FIT: Partial<Record<Sizing, string>> = {
  fill: 'cover',
  fit: 'contain',
  stretch: 'fill',
  original: 'none',
  scaleDown: 'scale-down',
};
const SIZE: Partial<Record<Sizing, string>> = {
  fill: 'cover',
  fit: 'contain',
  stretch: '100% 100%',
  original: 'auto',
  tile: 'auto',
};

/** The sizing a picture shows. */
export function sizingOf(image: ImageFill): Sizing | undefined {
  if (image.kind === 'img')
    return (Object.keys(FIT) as Sizing[]).find((k) => FIT[k] === image.fit) ?? 'stretch';
  if (image.repeat.startsWith('repeat') && image.size === 'auto') return 'tile';
  return (Object.keys(SIZE) as Sizing[]).find((k) => k !== 'tile' && SIZE[k] === image.size);
}

/** What a sizing writes; a standalone image's `img` also fills its box. */
export function sizingStyles(image: ImageFill, sizing: Sizing, standalone: boolean): Styles {
  if (image.kind === 'img') {
    const fit = FIT[sizing] ?? 'cover';
    return {
      'object-fit': fit,
      'object-position': null,
      'object-view-box': null,
      ...(standalone && { left: '0px', top: '0px', width: '100%', height: '100%' }),
    };
  }
  return {
    'background-size': SIZE[sizing] ?? 'cover',
    'background-position': 'center',
    'background-repeat': sizing === 'tile' ? 'repeat' : 'no-repeat',
  };
}

/** Whether the `img` sits in a standalone image drawing (CANVAS-EDIT-025). */
export function isStandalone(edit: EditController, frame: string, info: ElementInfo): boolean {
  const parent = info.parent?.id;
  if (!parent) return false;
  try {
    return (
      edit.session.canvas
        .element(frame, parent)
        .attributes.find((a) => a.name === 'data-uo-drawing')?.value === 'image'
    );
  } catch {
    return false;
  }
}

const CONTAINED = /\bsize\b|\bstrict\b/;

/** The default names a picture gets when its file has none (CANVAS-EDIT-033, CANVAS-IO-013). */
const UNNAMED = new Set(['Image', 'Pasted image', 'Dropped image', 'Video']);

/** The file a stored picture came from: its asset's name, else the last part of its URL. */
function sourceName(edit: EditController, ref: string | undefined): string | undefined {
  if (!ref) return undefined;
  const asset = /^asset:(.+)$/.exec(ref.trim())?.[1];
  if (asset !== undefined) return edit.session.mirror.asset(asset)?.name;
  try {
    return decodeURIComponent(new URL(ref, 'https://x.invalid/').pathname.split('/').pop() ?? '');
  } catch {
    return undefined;
  }
}

/**
 * The layer name a replaced picture gets (CANVAS-EDIT-033): a name still made from the old
 * file, or a default one, is made from the new file; a name the person gave is kept. `null`
 * keeps the name.
 */
function replacedName(
  name: string | undefined,
  old: string | undefined,
  given: string,
  made: (file: string) => string = pictureName,
): string | null {
  if (name === undefined) return null;
  const auto = UNNAMED.has(name) || (old !== undefined && name === made(old));
  if (!auto) return null;
  const next = made(given).slice(0, 100);
  return next && next !== name ? next : null;
}

/** The ops that rename a replaced picture's layer, and its standalone frame, after the file. */
function renameOps(
  edit: EditController,
  frame: string,
  element: string,
  kind: ImageFill['kind'],
  given: string,
): Op[] {
  let style = '';
  let src: string | undefined;
  try {
    const attributes = edit.session.canvas.element(frame, element).attributes;
    style = attributes.find((a) => a.name === 'style')?.value ?? '';
    src = attributes.find((a) => a.name === 'src')?.value;
  } catch {
    return [];
  }
  const ref = kind === 'img' ? src : /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(style)?.[1];
  return renamedOps(edit, frame, element, ref, given);
}

/**
 * The ops that rename a replaced picture's or video's layer, and its standalone frame, after the
 * new file (CANVAS-EDIT-033), given the reference it showed (`asset:` or a URL); `made` makes a
 * layer name from a file name.
 */
export function renamedOps(
  edit: EditController,
  frame: string,
  element: string,
  ref: string | undefined,
  given: string,
  made: (file: string) => string = pictureName,
): Op[] {
  const canvas = edit.session.canvas;
  let attributes: { name: string; value: string }[];
  try {
    attributes = canvas.element(frame, element).attributes;
  } catch {
    return [];
  }
  const attr = (name: string) => attributes.find((a) => a.name === name)?.value;
  const old = sourceName(edit, ref);
  const ops: Op[] = [];
  const name = replacedName(attr('data-uo-name'), old, given, made);
  if (name !== null)
    ops.push({ type: 'setAttribute', frame, element, name: 'data-uo-name', value: name });
  // A picture frame (CANVAS-IO-013) is named after its file too.
  const entry = canvas.frames().find((f) => f.id === frame);
  if (entry?.standalone && attr('data-uo-drawing') === 'image') {
    const named = replacedName(entry.name, old, given, (file) =>
      nameFromFile(file, 'Pasted image'),
    );
    if (named !== null) ops.push({ type: 'updateFrame', frame, name: named });
  }
  return ops;
}

/**
 * Replaces the picture with a file: the asset, then for an `img` its layout fixed when it is not
 * already size-contained, `srcset`, `sizes` and sibling `source`s removed and `src` pointed at
 * the asset; for a background, the `background-image`. A layer name made from the old file is
 * made from the new one. Refused when the element no longer shows the picture it showed when
 * the dialog opened.
 */
export async function replaceImage(
  edit: EditController,
  frame: string,
  info: ElementInfo,
  opened: ImageFill,
  given: File,
): Promise<boolean> {
  const file = await withSvgNamespace(given);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const now = await edit.bus(frame).request('uo:image', { element: info.id });
  if (!now || now.src !== opened.src) return false;
  const asset = newId('a');
  const ops: Op[] = [
    { type: 'addAsset', id: asset, name: file.name || 'image', mime: file.type, bytes },
    ...renameOps(edit, frame, info.id, now.kind, file.name),
  ];
  if (now.kind === 'background') {
    ops.push({
      type: 'setStyle',
      frame,
      element: info.id,
      styles: { 'background-image': `url("asset:${asset}")` },
      important: ['background-image'],
    });
  } else {
    const contain = info.inline['contain']?.value ?? '';
    if (!CONTAINED.test(contain)) {
      const ratio =
        info.aspectRatio && info.aspectRatio !== 'auto'
          ? info.aspectRatio
          : info.naturalAspectRatio
            ? String(Math.round(info.naturalAspectRatio * 10000) / 10000)
            : `${Math.round(info.width)} / ${Math.round(info.height)}`;
      ops.push({
        type: 'setStyle',
        frame,
        element: info.id,
        styles: {
          'aspect-ratio': ratio,
          'contain-intrinsic-size': `${Math.round(info.width)}px ${Math.round(info.height)}px`,
          contain: 'size',
        },
        important: ['aspect-ratio', 'contain-intrinsic-size', 'contain'],
      });
    }
    for (const name of ['srcset', 'sizes'])
      ops.push({ type: 'setAttribute', frame, element: info.id, name, value: undefined });
    const parent = info.parent;
    if (parent?.id && parent.tag === 'picture') {
      const sources = edit.session.canvas
        .childNodes(frame, parent.id)
        .flatMap((n) => (n.kind === 'element' ? [n.id] : []))
        .filter((id) => {
          try {
            return edit.session.canvas.element(frame, id).tag === 'source';
          } catch {
            return false;
          }
        });
      if (sources.length > 0) ops.push({ type: 'removeElements', frame, elements: sources });
    }
    ops.push({
      type: 'setAttribute',
      frame,
      element: info.id,
      name: 'src',
      value: `asset:${asset}`,
    });
  }
  return edit.session.apply(ops) !== undefined;
}

/** The attributes of an inline `svg` an `img` in its place keeps (CANVAS-EDIT-033). */
const KEPT_ON_IMG = /^(id|class|style|title|width|height|hidden|data-(?!uo-id$)[\w.:-]+)$/;

const attributeText = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * Replaces a picked inline `svg` with a picture file (CANVAS-EDIT-033): an `img` of the asset
 * in its place, the same element (its id, class, style and layer name kept), its layout fixed at
 * the svg's box as a replaced `img`'s is.
 */
export async function replaceSvg(
  edit: EditController,
  frame: string,
  info: ElementInfo,
  given: File,
): Promise<boolean> {
  const file = await withSvgNamespace(given);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let attributes: { name: string; value: string }[];
  try {
    attributes = edit.session.canvas.element(frame, info.id).attributes;
  } catch {
    return false;
  }
  const asset = newId('a');
  const kept = attributes
    .filter((a) => KEPT_ON_IMG.test(a.name))
    .map((a) => ` ${a.name}="${attributeText(a.value)}"`)
    .join('');
  const label = attributes.find((a) => a.name === 'aria-label')?.value ?? '';
  const width = Math.max(1, Math.round(info.width));
  const height = Math.max(1, Math.round(info.height));
  const ops: Op[] = [
    { type: 'addAsset', id: asset, name: file.name || 'image', mime: file.type, bytes },
    ...renamedOps(edit, frame, info.id, undefined, file.name),
    {
      type: 'replaceElement',
      frame,
      element: info.id,
      html: `<img data-uo-id="${info.id}" src="asset:${asset}" alt="${attributeText(label)}"${kept}>`,
    },
    {
      type: 'setStyle',
      frame,
      element: info.id,
      styles: {
        'aspect-ratio': `${width} / ${height}`,
        'contain-intrinsic-size': `${width}px ${height}px`,
        contain: 'size',
      },
      important: ['aspect-ratio', 'contain-intrinsic-size', 'contain'],
    },
  ];
  return edit.session.apply(ops) !== undefined;
}

/** A Replace URL that cannot be used; `code` as the spec's code table names it. */
export class ImageUrlError extends Error {
  readonly code: 'inline_data' | 'invalid_url' | 'load_failed';
  constructor(code: ImageUrlError['code'], message: string) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

/** The picture at a URL as a file: `http:` or `https:` only, loaded within 10 s. */
export async function imageFromUrl(text: string, timeout = 10_000): Promise<File> {
  const typed = text.trim();
  if (/^data:/i.test(typed))
    throw new ImageUrlError(
      'inline_data',
      'A data: URL is refused. Give an http or https address.',
    );
  let url: URL;
  try {
    url = new URL(typed);
  } catch {
    throw new ImageUrlError('invalid_url', 'The address is not a URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new ImageUrlError('invalid_url', 'Only http and https addresses can be used.');
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeout);
  try {
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok) throw new Error(String(response.status));
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) throw new Error(blob.type);
    const name = decodeURIComponent(url.pathname.split('/').pop() || 'image');
    return new File([blob], name, { type: blob.type });
  } catch {
    throw new ImageUrlError('load_failed', 'The picture did not load within 10 seconds.');
  } finally {
    clearTimeout(timer);
  }
}
