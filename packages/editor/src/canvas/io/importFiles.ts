// Files reaching the canvas (CANVAS-IO-012 … -014, -016): from Insert › Picture…, Video…
// and Import…, a drop or a paste. Each file becomes a picture, a video, a vector or an HTML
// frame, or a canvas font; all of one pick, drop or paste land as one batch, the frames in a
// row, and the new frames are selected.

import { Canvas, type Op } from '@usual-office/core/canvas';

import { fastBytesHash, type CanvasMirror } from '../mirror.ts';
import type { CanvasSession } from '../session.ts';
import {
  FONT_TYPES,
  type FontFace,
  MAX_FONT_BYTES,
  faceFromFileName,
  fontMime,
  readFontFace,
  validVariationSettings,
} from './fontFile.ts';
import { snapshotFrame } from './frameImage.ts';
import { type AssetMaker, cleanSvgMarkup, readSvg, svgSize } from './svgImport.ts';

/** The most bytes a picture may have (CANVAS-IO-013). */
export const MAX_PICTURE_BYTES = 20 * 1024 * 1024;
/** The most bytes a video may have (CANVAS-MODEL's video assets). */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
/** A video's size when its metadata cannot be read (CANVAS-IO-013). */
export const VIDEO_FALLBACK = { width: 640, height: 360 };
/** The most bytes an HTML frame may have (CANVAS-EL-035). */
export const MAX_HTML_BYTES = 3_000_000;
/**
 * The largest HTML file read at all. spec: the 3 MB limit applies after embedded pictures and
 * fonts become assets, so a file may be larger as read; this bounds the read itself.
 */
export const MAX_HTML_FILE_BYTES = 64 * 1024 * 1024;
/** Between imported items, in design px (doop `IMAGE_ROW_GAP`). */
export const ROW_GAP = 40;
/** The longest side of an imported picture's frame (doop `MAX_PASTE_DIM`). */
export const MAX_SIDE = 900;
export const MIN_SIDE = 40;
const HTML_WIDTH = 1280;
const HTML_MAX_HEIGHT = 6000;
const HTML_FALLBACK_HEIGHT = 800;

export type FileKind = 'picture' | 'video' | 'svg' | 'pdf' | 'html' | 'font' | 'other';

const PICTURE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
};

const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
};

const extension = (name: string) => /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';

/** What a file becomes, by its type, else its extension. */
export function fileKind(file: { name: string; type: string }): FileKind {
  const ext = extension(file.name);
  const type = file.type.toLowerCase();
  if (type === 'image/svg+xml' || ext === 'svg') return 'svg';
  if (Object.values(PICTURE_TYPES).includes(type) || ext in PICTURE_TYPES) return 'picture';
  if (Object.values(VIDEO_TYPES).includes(type) || ext in VIDEO_TYPES) return 'video';
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (type === 'text/html' || ext === 'html' || ext === 'htm') return 'html';
  if (Object.values(FONT_TYPES).includes(type) || ext in FONT_TYPES) return 'font';
  return 'other';
}

/** A picture's MIME type, by its bytes. */
export function pictureMime(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return 'image/avif';
  }
  return null;
}

/** Brands of the `ftyp` box that are pictures (AVIF, HEIF), not video. */
const PICTURE_BRANDS = new Set(['avif', 'avis', 'heic', 'heix', 'mif1', 'msf1']);

/**
 * A video's MIME type, by its bytes, as the engine takes it: `video/mp4` for an `ftyp` box at
 * byte 4 (not a picture's brand), `video/webm` for an EBML header whose doc type is webm.
 */
export function videoMime(bytes: Uint8Array): 'video/mp4' | 'video/webm' | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (ascii(4, 8) === 'ftyp') return PICTURE_BRANDS.has(ascii(8, 12)) ? null : 'video/mp4';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3)
    return ascii(0, 64).includes('webm') ? 'video/webm' : null;
  return null;
}

/** A video's pixel size, from a detached `video`'s metadata; null when it does not load. */
export function videoSize(
  blob: Blob,
  timeout = 5000,
): Promise<{ width: number; height: number } | null> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  return new Promise<{ width: number; height: number } | null>((resolve) => {
    const done = (size: { width: number; height: number } | null) => {
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(size);
    };
    const timer = setTimeout(() => done(null), timeout);
    video.preload = 'metadata';
    video.muted = true;
    video.addEventListener(
      'loadedmetadata',
      () =>
        done(
          video.videoWidth > 0 && video.videoHeight > 0
            ? { width: video.videoWidth, height: video.videoHeight }
            : null,
        ),
      { once: true },
    );
    video.addEventListener('error', () => done(null), { once: true });
    video.src = url;
  });
}

/** The source of a video frame (CANVAS-IO-013): a picture frame's, with a `video`. */
export function videoSource(asset: string): string {
  return `<!doctype html><html><head><style>html,body{margin:0;width:100%;height:100%;background:transparent}</style></head><body><video data-uo-drawing="image" src="asset:${asset}" autoplay muted loop playsinline style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;"></video></body></html>`;
}

/** A frame's name from a file's: without its extension (and folders). */
export function nameFromFile(name: string, fallback: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const stem = base.replace(/\.[^.]+$/, '').trim();
  return (stem || fallback).slice(0, 100);
}

/**
 * A picture frame's size (CANVAS-IO-013): the picture's pixel size scaled down so its longer
 * side is at most 900, each side at least 40 and whole px; 512 × 512 unread.
 */
export function pictureFrameSize(size: { width: number; height: number } | null) {
  if (!size || !(size.width > 0) || !(size.height > 0)) return { width: 512, height: 512 };
  const scale = Math.min(1, MAX_SIDE / Math.max(size.width, size.height));
  return {
    width: Math.max(MIN_SIDE, Math.round(size.width * scale)),
    height: Math.max(MIN_SIDE, Math.round(size.height * scale)),
  };
}

/** The source of a picture frame (CANVAS-IO-013), exactly. */
export function pictureSource(asset: string): string {
  return `<!doctype html><html><head><style>html,body{margin:0;width:100%;height:100%;background:transparent}</style></head><body><img data-uo-drawing="image" src="asset:${asset}" alt="" style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain;"></body></html>`;
}

/**
 * Where items land (CANVAS-IO-012): in a row, `ROW_GAP` apart, top-aligned, the row centred on
 * `center`. Gives each item's top-left.
 */
export function layoutRow(
  sizes: readonly { width: number; height: number }[],
  center: { x: number; y: number },
): { x: number; y: number }[] {
  const width =
    sizes.reduce((sum, s) => sum + s.width, 0) + ROW_GAP * Math.max(0, sizes.length - 1);
  const height = sizes.reduce((max, s) => Math.max(max, s.height), 0);
  let x = Math.round(center.x - width / 2);
  const y = Math.round(center.y - height / 2);
  return sizes.map((size) => {
    const at = { x, y };
    x += size.width + ROW_GAP;
    return at;
  });
}

export type Failure = { name: string; why: string };

/** "2 files couldn't be imported: plan.pdf (PDF isn't supported yet), huge.png (over 20 MB)." */
export function failureMessage(failures: readonly Failure[]): string | undefined {
  if (failures.length === 0) return undefined;
  const list = failures.map((f) => `${f.name} (${f.why})`).join(', ');
  return `${failures.length} ${failures.length === 1 ? "file couldn't" : "files couldn't"} be imported: ${list}.`;
}

/** Decodes an HTML file (CANVAS-IO-016): by its BOM, else its `meta` charset, else UTF-8. */
export function decodeHtml(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  const charset =
    /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1]?.toLowerCase() ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** Whether pasted text is an HTML file (CANVAS-IO-016). */
export const isHtmlText = (text: string) => /^\s*<(!doctype\s+html|html)[\s>]/i.test(text);

/** Whether text is SVG markup, as a copied file or snippet is. */
export const isSvgText = (text: string) =>
  /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(
    text.trimStart().slice(0, 512),
  );

// --- The batch ----------------------------------------------------------------------------

export const newId = (prefix: string) =>
  `${prefix}${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;

/** One file to import: a `File`, or text from the clipboard named as the spec says. */
export type Incoming = {
  name: string;
  type: string;
  bytes: () => Promise<Uint8Array>;
  /** The file's size in bytes, known before it is read: limits refuse a file unread. */
  size: number;
  path?: string;
};

export function incomingFile(file: File): Incoming {
  return {
    name: file.name,
    type: file.type,
    bytes: async () => new Uint8Array(await file.arrayBuffer()),
    size: file.size,
    path: file.webkitRelativePath || file.name,
  };
}

export function incomingText(text: string, name: string, type: string): Incoming {
  const bytes = new TextEncoder().encode(text);
  return { name, type, bytes: async () => bytes, size: bytes.length };
}

type Item = {
  kind: 'vector' | 'html' | 'picture' | 'video';
  order: number;
  name: string;
  width: number;
  height: number;
  html: string;
  standalone: boolean;
};

export const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** The assets of one import: existing ones reused by their bytes, new ones added once. */
class Assets {
  readonly ops: Op[] = [];
  readonly added = new Map<string, { mime: string; bytes: Uint8Array }>();
  private readonly faces: { id: string; face: FontFace }[] = [];
  private readonly canvas: Canvas;
  private readonly mirror: CanvasMirror | undefined;

  constructor(canvas: Canvas, mirror?: CanvasMirror) {
    this.canvas = canvas;
    this.mirror = mirror;
  }

  /** Where the assets stand, so that a file that fails takes back the assets it added. */
  mark(): { ops: number; faces: number; added: ReadonlySet<string> } {
    return { ops: this.ops.length, faces: this.faces.length, added: new Set(this.added.keys()) };
  }

  rollback(mark: ReturnType<Assets['mark']>) {
    this.ops.length = mark.ops;
    this.faces.length = mark.faces;
    for (const id of this.added.keys()) if (!mark.added.has(id)) this.added.delete(id);
  }

  /** The id of an asset with these bytes: the canvas's own when it has one, else a new one. */
  picture(mime: string, bytes: Uint8Array, name: string): string {
    for (const [id, asset] of this.added) if (sameBytes(asset.bytes, bytes)) return id;
    if (this.mirror) {
      const match = this.mirror.findAssetByBytes(bytes, mime);
      if (match) return match;
    } else {
      for (const asset of this.canvas.assets()) {
        if (
          asset.size === bytes.length &&
          asset.mime === mime &&
          sameBytes(this.canvas.assetBytes(asset.id), bytes)
        ) {
          return asset.id;
        }
      }
    }
    const id = newId('a');
    this.added.set(id, { mime, bytes });
    this.ops.push({ type: 'addAsset', id, name: name.slice(0, 100) || 'Picture', mime, bytes });
    return id;
  }

  font(mime: string, bytes: Uint8Array, name: string, face: FontFace): string | null {
    for (const family of this.canvas.fonts()) {
      if (family.family.toLowerCase() !== face.family.toLowerCase()) continue;
      for (const f of family.faces)
        if (f.weight === face.weight && f.style === face.style) return f.asset;
    }
    for (const made of this.faces) {
      if (
        made.face.family.toLowerCase() === face.family.toLowerCase() &&
        made.face.weight === face.weight &&
        made.face.style === face.style
      ) {
        return made.id;
      }
    }
    const id = newId('a');
    this.added.set(id, { mime, bytes });
    this.faces.push({ id, face });
    this.ops.push({
      type: 'addAsset',
      id,
      name: name.slice(0, 100) || face.family,
      mime,
      bytes,
      font: face,
    });
    return id;
  }

  /** The face of the canvas's font asset with these bytes (CANVAS-IO-013), if it has one. */
  fontOf(bytes: Uint8Array): FontFace | undefined {
    const hash = this.mirror ? fastBytesHash(bytes) : undefined;
    const list = this.mirror ? this.mirror.assets : this.canvas.assets();
    for (const asset of list) {
      if (
        asset.font &&
        asset.size === bytes.length &&
        (!this.mirror || this.mirror.assetHashes[asset.id] === hash) &&
        sameBytes(this.canvas.assetBytes(asset.id), bytes)
      ) {
        return asset.font;
      }
    }
    return undefined;
  }

  /**
   * A font file added by itself (CANVAS-IO-013): `present` when this import has its bytes, or
   * the canvas or this import a face of its family, weight and style, already.
   */
  ownFont(mime: string, bytes: Uint8Array, name: string, face: FontFace): 'added' | 'present' {
    for (const [, asset] of this.added) if (sameBytes(asset.bytes, bytes)) return 'present';
    const before = this.ops.length;
    this.font(mime, bytes, name, face);
    return this.ops.length > before ? 'added' : 'present';
  }
}

async function bitmapSize(bytes: Uint8Array, mime: string) {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

export type ImportOptions = {
  /** The design point the row is centred on: the stage's centre, or the drop point. */
  center: { x: number; y: number };
  /** The name a nameless picture takes: "Pasted image" or "Dropped image". */
  unnamed?: string | undefined;
  /**
   * Asks for the faces of font files whose face is not read (CANVAS-IO-013), each prefilled;
   * null when cancelled. Without it such a file fails.
   */
  askFaces?:
    ((asks: readonly { name: string; face: FontFace }[]) => Promise<FontFace[] | null>) | undefined;
  /** Optional mirror for zero-transfer asset deduplication by content hash. */
  mirror?: CanvasMirror | undefined;
};

export type ImportResult = { frames: string[]; message: string | undefined };

/** The canvas fonts an import added, and those the canvas had already. */
export type FontsAdded = { added: FontFace[]; present: FontFace[] };

const faceLabel = (f: FontFace) =>
  `${f.family} ${f.weight}${f.style === 'italic' ? ' italic' : ''}`;

/**
 * An import's message (CANVAS-IO-012, -013): the fonts added ("2 fonts added: Inter, Lora."),
 * those already on the canvas, then the files that failed.
 */
export function importMessage(
  failures: readonly Failure[],
  fonts: FontsAdded = { added: [], present: [] },
): string | undefined {
  const parts: string[] = [];
  const { added, present } = fonts;
  if (added.length) {
    const families = [...new Set(added.map((f) => f.family))].join(', ');
    parts.push(
      added.length === 1 ? `Font added: ${families}.` : `${added.length} fonts added: ${families}.`,
    );
  }
  const there = [...new Set(present.map(faceLabel))];
  if (there.length) {
    const list = there.join(', ');
    parts.push(
      there.length === 1
        ? `${list} is already on the canvas.`
        : `${there.length} fonts are already on the canvas: ${list}.`,
    );
  }
  const failed = failureMessage(failures);
  if (failed) parts.push(failed);
  return parts.length ? parts.join(' ') : undefined;
}

const wholeFace = (r: Partial<FontFace>): r is FontFace => !!(r.family && r.weight && r.style);

/** Reads the files and builds the one batch that lands them (without applying it). */
export async function planImport(
  canvas: Canvas,
  page: string,
  files: readonly Incoming[],
  options: ImportOptions,
): Promise<{ ops: Op[]; frames: string[]; failures: Failure[]; fonts: FontsAdded }> {
  const assets = new Assets(canvas, options.mirror);
  const failures: Failure[] = [];
  const items: Item[] = [];
  /** Font files by themselves, in order, their faces as read (CANVAS-IO-013). */
  const fonts: { name: string; mime: string; bytes: Uint8Array; read: Partial<FontFace> }[] = [];
  const siblings = new Map<string, Incoming>();
  for (const file of files) siblings.set((file.path ?? file.name).replace(/^\.\//, ''), file);
  // HTML files first: the files beside them that they use are theirs, not imports of their own.
  const used = new Set<Incoming>();
  const ordered = [
    ...files.map((file, i) => ({ file, order: i })).filter(({ file }) => fileKind(file) === 'html'),
    ...files.map((file, i) => ({ file, order: i })).filter(({ file }) => fileKind(file) !== 'html'),
  ];
  for (const { file, order } of ordered) {
    if (used.has(file)) continue;
    const kind = fileKind(file);
    const shown = file.name || 'Pasted file';
    if (kind === 'pdf') {
      failures.push({ name: shown, why: "PDF isn't supported yet" });
      continue;
    }
    if (kind === 'other') {
      // spec: a file of another kind is named with this reason.
      failures.push({ name: shown, why: "it isn't a picture, video, SVG, HTML or font file" });
      continue;
    }
    // One file that fails fails alone, taking back the assets it added (CANVAS-IO-012).
    const mark = assets.mark();
    const fail = (why: string) => {
      assets.rollback(mark);
      failures.push({ name: shown, why });
    };
    // A file over its limit is refused before it is read.
    if ((kind === 'picture' || kind === 'svg') && file.size > MAX_PICTURE_BYTES) {
      fail('over 20 MB');
      continue;
    }
    if (kind === 'video' && file.size > MAX_VIDEO_BYTES) {
      fail('over 100 MB');
      continue;
    }
    if (kind === 'html' && file.size > MAX_HTML_FILE_BYTES) {
      fail('it is over 3 MB');
      continue;
    }
    if (kind === 'font' && file.size > MAX_FONT_BYTES) {
      fail('over 10 MB');
      continue;
    }
    try {
      const bytes = await file.bytes();
      if (kind === 'font') {
        const mime = bytes.length <= MAX_FONT_BYTES ? fontMime(bytes) : null;
        if (mime === 'collection') fail("font collections aren't supported");
        else if (!mime) fail(bytes.length > MAX_FONT_BYTES ? 'over 10 MB' : "it isn't a font file");
        else fonts.push({ name: shown, mime, bytes, read: await readFontFace(mime, bytes) });
        continue;
      }
      if (kind === 'picture') {
        if (bytes.length > MAX_PICTURE_BYTES) {
          fail('over 20 MB');
          continue;
        }
        const mime = pictureMime(bytes);
        if (!mime) {
          fail("it isn't a picture this app can read");
          continue;
        }
        const name = nameFromFile(file.name, options.unnamed ?? 'Pasted image');
        const asset = assets.picture(mime, bytes, file.name || name);
        const size = pictureFrameSize(await bitmapSize(bytes, mime));
        items.push({
          kind: 'picture',
          order,
          name,
          ...size,
          html: pictureSource(asset),
          standalone: true,
        });
      } else if (kind === 'video') {
        const mime = bytes.length <= MAX_VIDEO_BYTES ? videoMime(bytes) : null;
        if (!mime) {
          fail(bytes.length > MAX_VIDEO_BYTES ? 'over 100 MB' : "it isn't an MP4 or WebM video");
          continue;
        }
        const name = nameFromFile(file.name, 'Video');
        const asset = assets.picture(mime, bytes, file.name || name);
        const read = await videoSize(new Blob([bytes as BlobPart], { type: mime }));
        const size = pictureFrameSize(read ?? VIDEO_FALLBACK);
        items.push({
          kind: 'video',
          order,
          name,
          ...size,
          html: videoSource(asset),
          standalone: true,
        });
      } else if (kind === 'svg') {
        if (bytes.length > MAX_PICTURE_BYTES) {
          fail('over 20 MB');
          continue;
        }
        const markup = new TextDecoder().decode(bytes);
        const name = nameFromFile(file.name, 'Vector');
        const read = readSvg(
          markup,
          name,
          (mime, data) => assets.picture(mime, data, `${name} picture`),
          newId('s'),
        );
        if (read.kind === 'unreadable') {
          fail("this SVG can't be read");
          continue;
        }
        if (read.kind === 'picture') {
          const clean = cleanSvgMarkup(markup);
          const data = new TextEncoder().encode(clean ?? markup);
          if (data.length > MAX_PICTURE_BYTES) {
            fail('over 20 MB');
            continue;
          }
          const asset = assets.picture('image/svg+xml', data, file.name || name);
          const size = pictureFrameSize(svgSize(markup));
          items.push({
            kind: 'picture',
            order,
            name,
            ...size,
            html: pictureSource(asset),
            standalone: true,
          });
          continue;
        }
        const size = pictureFrameSize({ width: read.width, height: read.height });
        items.push({ kind: 'vector', order, name, ...size, html: read.html, standalone: true });
      } else {
        const made = await htmlFrame(file, bytes, siblings, assets, used);
        if ('why' in made) {
          fail(made.why);
          continue;
        }
        const height = await measureHeight(made.html, assets);
        items.push({
          kind: 'html',
          order,
          name: nameFromFile(file.name, 'Pasted HTML'),
          width: HTML_WIDTH,
          height,
          html: made.html,
          standalone: false,
        });
      }
    } catch {
      fail("it can't be read");
    }
  }
  // Font files: one whose bytes the canvas has is that face; the faces not read are asked for in
  // one dialog, prefilled from the file's name.
  const added: FontsAdded = { added: [], present: [] };
  const fresh = fonts.filter((f) => {
    const known = assets.fontOf(f.bytes);
    if (known) added.present.push(known);
    return !known;
  });
  const unread = fresh.filter((f) => !wholeFace(f.read));
  const asked =
    unread.length && options.askFaces
      ? await options.askFaces(
          unread.map((f) => ({ name: f.name, face: { ...faceFromFileName(f.name), ...f.read } })),
        )
      : null;
  for (const font of fresh) {
    const i = unread.indexOf(font);
    const face = i < 0 ? (font.read as FontFace) : asked?.[i];
    if (!face) {
      // Cancelled: left out, no failure. With no one to ask: refused.
      if (!options.askFaces) failures.push({ name: font.name, why: "its face wasn't read" });
      continue;
    }
    const got = assets.ownFont(font.mime, font.bytes, font.name, face);
    added[got].push(face);
  }
  const rank = { vector: 0, html: 1, picture: 2, video: 2 } as const;
  const sorted = items.toSorted((a, b) => rank[a.kind] - rank[b.kind] || a.order - b.order);
  const places = layoutRow(sorted, options.center);
  const frames: string[] = [];
  const ops: Op[] = [...assets.ops];
  sorted.forEach((item, i) => {
    const id = newId('f');
    frames.push(id);
    const at = places[i] ?? { x: 0, y: 0 };
    ops.push({
      type: 'addFrame',
      id,
      page,
      name: item.name,
      x: at.x,
      y: at.y,
      width: item.width,
      height: item.height,
      standalone: item.standalone,
      html: item.html,
    });
  });
  return { ops, frames, failures, fonts: added };
}

/** Imports files onto the shown page as one batch and selects the new frames. */
export async function importFiles(
  session: CanvasSession,
  files: readonly Incoming[],
  options: ImportOptions,
): Promise<ImportResult> {
  const { ops, frames, failures, fonts } = await planImport(
    session.canvas,
    session.view.page,
    files,
    { ...options, mirror: session.mirror },
  );
  let landed: string[] = [];
  let applied = true;
  if (ops.length) {
    // A batch of fonts alone selects nothing new and keeps the selection.
    applied = !!session.apply(ops, frames.length ? { select: frames } : {});
    if (applied) landed = frames;
  }
  return { frames: landed, message: importMessage(failures, applied ? fonts : undefined) };
}

// --- HTML files ---------------------------------------------------------------------------

/**
 * A base64 `data:` URI as the engine finds one (crates/canvas/src/html/guard.rs `data_uri_at`):
 * `data:` in any case, an optional type, any `;name=value` parameters, then `;base64,` in any case.
 */
const DATA_URL =
  /data:([a-z0-9.+-]+\/[a-z0-9.+-]+)?(?:;[a-z0-9-]+=[^;,"'()\s]*)*;base64,([a-z0-9+/=_-]*)/gi;
/** Base64 or base64url bytes; throws on text that is neither. */
const fromBase64 = (data: string) =>
  Uint8Array.from(atob(data.replaceAll(/\s/g, '').replaceAll('-', '+').replaceAll('_', '/')), (c) =>
    c.charCodeAt(0),
  );

/** The face an `@font-face` block declares, for a font asset. */
function faceOf(block: string): FontFace | null {
  const family = /font-family\s*:\s*(["']?)([^;"'}]+)\1/i.exec(block)?.[2]?.trim();
  if (!family) return null;
  const weightRaw = /font-weight\s*:\s*([^;}]+)/i.exec(block)?.[1]?.trim() ?? '400';
  const weight = weightRaw === 'normal' ? '400' : weightRaw === 'bold' ? '700' : weightRaw;
  if (!/^\d{1,4}( \d{1,4})?$/.test(weight)) return null;
  const style = /font-style\s*:\s*italic/i.test(block) ? 'italic' : 'normal';
  const settings = /font-variation-settings\s*:\s*([^;}]+)/i.exec(block)?.[1]?.trim();
  return {
    family: family.slice(0, 100),
    weight,
    style,
    ...(settings && validVariationSettings(settings) && { variationSettings: settings }),
  };
}

/**
 * The text of an HTML file as a frame's source (CANVAS-IO-016): `data:` pictures and fonts, and
 * files beside it, made assets; stylesheets and scripts beside it inlined.
 */
async function htmlFrame(
  file: Incoming,
  bytes: Uint8Array,
  siblings: ReadonlyMap<string, Incoming>,
  assets: Assets,
  used: Set<Incoming>,
): Promise<{ html: string } | { why: string }> {
  let html = decodeHtml(bytes);
  const dir = (file.path ?? file.name).replace(/[^/]*$/, '');
  const sibling = (ref: string): Incoming | undefined => {
    if (/^([a-z][\w+.-]*:|\/\/|#)/i.test(ref)) return undefined;
    const clean = ref.split(/[?#]/)[0] ?? '';
    const parts = `${dir}${clean}`.split('/');
    const out: string[] = [];
    for (const part of parts) {
      if (part === '..') out.pop();
      else if (part !== '.' && part !== '') out.push(part);
    }
    return siblings.get(out.join('/'));
  };
  /**
   * A picture, video or font beside the file, made an asset. Only a file of those kinds is the
   * HTML file's own (and not imported by itself); any other is left to import as it is.
   */
  const resource = async (ref: string, face: FontFace | null): Promise<string | null> => {
    const found = sibling(ref);
    if (!found) return null;
    const ext = extension(found.name);
    const fontType = FONT_TYPES[ext];
    if (fontType) {
      if (!face || found.size > MAX_PICTURE_BYTES) return null;
      const data = await found.bytes();
      const id = assets.font(fontType, data, found.name, face);
      if (!id) return null;
      used.add(found);
      return `asset:${id}`;
    }
    const kind = fileKind(found);
    if (kind === 'video') {
      if (found.size > MAX_VIDEO_BYTES) return null;
      const data = await found.bytes();
      const mime = videoMime(data);
      if (!mime) return null;
      used.add(found);
      return `asset:${assets.picture(mime, data, found.name)}`;
    }
    if ((kind !== 'picture' && kind !== 'svg') || found.size > MAX_PICTURE_BYTES) return null;
    const data = await found.bytes();
    const mime = pictureMime(data) ?? (kind === 'svg' ? 'image/svg+xml' : null);
    if (!mime) return null;
    used.add(found);
    return `asset:${assets.picture(mime, data, found.name)}`;
  };
  /** The text of a stylesheet or script beside the file, unread when over the HTML limit. */
  const besideText = async (found: Incoming): Promise<string | null> => {
    if (found.size > MAX_HTML_BYTES) return null;
    used.add(found);
    return new TextDecoder().decode(await found.bytes());
  };
  const css = async (text: string, inFace: FontFace | null = null): Promise<string> => {
    // Each @font-face's fonts take its face; other url()s are pictures.
    const blocks = [...text.matchAll(/@font-face\s*\{[^}]*\}/gi)];
    let out = text;
    for (const block of blocks) {
      const face = faceOf(block[0]);
      let replaced = block[0];
      for (const m of block[0].matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
        const to = await resource((m[2] ?? '').trim(), face);
        if (to) replaced = replaced.replace(m[0], `url("${to}")`);
      }
      out = out.replace(block[0], replaced);
    }
    for (const m of out.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
      const ref = (m[2] ?? '').trim();
      if (ref.startsWith('asset:')) continue;
      const to = await resource(ref, inFace);
      if (to) out = out.replace(m[0], `url("${to}")`);
    }
    return out;
  };

  // Files beside it.
  if (siblings.size > 1) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]'))) {
      const found = sibling(link.getAttribute('href') ?? '');
      const text = found ? await besideText(found) : null;
      if (text === null) continue;
      const style = doc.createElement('style');
      style.textContent = await css(text);
      link.replaceWith(style);
    }
    for (const script of Array.from(doc.querySelectorAll('script[src]'))) {
      const found = sibling(script.getAttribute('src') ?? '');
      const text = found ? await besideText(found) : null;
      if (text === null) continue;
      script.removeAttribute('src');
      script.textContent = text;
    }
    for (const el of Array.from(doc.querySelectorAll('[src], [href], [poster]'))) {
      for (const name of ['src', 'href', 'poster']) {
        const ref = el.getAttribute(name);
        if (!ref || (name === 'href' && el.localName !== 'image' && el.localName !== 'use'))
          continue;
        const to = await resource(ref, null);
        if (to) el.setAttribute(name, to);
      }
    }
    for (const el of Array.from(doc.querySelectorAll('[srcset]'))) {
      const parts = await Promise.all(
        (el.getAttribute('srcset') ?? '').split(',').map(async (part) => {
          const [ref = '', ...rest] = part.trim().split(/\s+/);
          const to = await resource(ref, null);
          return [to ?? ref, ...rest].join(' ');
        }),
      );
      el.setAttribute('srcset', parts.join(', '));
    }
    for (const style of Array.from(doc.querySelectorAll('style'))) {
      style.textContent = await css(style.textContent ?? '');
    }
    for (const el of Array.from(doc.querySelectorAll('[style]'))) {
      el.setAttribute('style', await css(el.getAttribute('style') ?? ''));
    }
    const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? '<!doctype html>';
    html = `${doctype}\n${doc.documentElement.outerHTML}`;
  }

  // Embedded data: pictures and fonts become assets; anything else is refused.
  const faces = [...html.matchAll(/@font-face\s*\{[^}]*\}/gi)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    face: faceOf(m[0]),
  }));
  let refused = false;
  const replacements: { from: number; to: number; text: string }[] = [];
  for (const m of html.matchAll(DATA_URL)) {
    const mime = (m[1] ?? '').toLowerCase();
    const data = fromBase64(m[2] ?? '');
    if (mime.startsWith('image/')) {
      const real = mime === 'image/svg+xml' ? mime : pictureMime(data);
      if (!real || data.length > MAX_PICTURE_BYTES) {
        refused = true;
        break;
      }
      replacements.push({
        from: m.index,
        to: m.index + m[0].length,
        text: `asset:${assets.picture(real, data, 'Picture')}`,
      });
      continue;
    }
    const fontType =
      mime.startsWith('font/') || mime.includes('font')
        ? FONT_TYPES[mime.split('/').pop()?.replace('x-font-', '') ?? '']
        : undefined;
    const face = faces.find((f) => f.start <= m.index && m.index < f.end)?.face ?? null;
    if (fontType && face) {
      const id = assets.font(fontType, data, face.family, face);
      if (id) {
        replacements.push({ from: m.index, to: m.index + m[0].length, text: `asset:${id}` });
        continue;
      }
    }
    refused = true;
    break;
  }
  if (refused) return { why: 'it has embedded data' };
  for (const r of replacements.toReversed())
    html = html.slice(0, r.from) + r.text + html.slice(r.to);
  if (new TextEncoder().encode(html).length > MAX_HTML_BYTES) return { why: 'it is over 3 MB' };
  return { html };
}

/**
 * An HTML frame's height (CANVAS-IO-016): its content measured at 1280 wide, at most 6,000;
 * 800 when it grows with the viewport.
 * spec: CANVAS-AGENT-029's measure, simplified: the document's height at a viewport of 800 and
 * of 1,600; a height that follows the viewport is refused.
 */
async function measureHeight(html: string, assets: Assets): Promise<number> {
  const scratch = Canvas.create();
  try {
    const context = {
      author: { kind: 'person' as const, id: 'import', name: 'Import' },
      at: Date.now(),
    };
    const added: Op[] = [];
    for (const [id, asset] of assets.added) {
      const op = assets.ops.find((o) => o.type === 'addAsset' && o.id === id);
      if (op) added.push(op);
      else added.push({ type: 'addAsset', id, name: id, mime: asset.mime, bytes: asset.bytes });
    }
    const measure = async (viewport: number) => {
      scratch.apply(
        [
          {
            type: 'addFrame',
            id: `m${viewport}`,
            page: 'p1',
            width: HTML_WIDTH,
            height: viewport,
            html,
          },
        ],
        context,
      );
      const snapshot = await snapshotFrame({ canvas: scratch }, `m${viewport}`);
      return snapshot.contentHeight;
    };
    if (added.length) scratch.apply(added, context);
    const short = await measure(HTML_FALLBACK_HEIGHT);
    const tall = await measure(HTML_FALLBACK_HEIGHT * 2);
    if (short === null || tall === null) return HTML_FALLBACK_HEIGHT;
    if (tall - short > 0.6 * HTML_FALLBACK_HEIGHT) return HTML_FALLBACK_HEIGHT;
    return Math.max(1, Math.min(HTML_MAX_HEIGHT, Math.ceil(short)));
  } catch {
    return HTML_FALLBACK_HEIGHT;
  } finally {
    scratch.free();
  }
}

export type { AssetMaker };
