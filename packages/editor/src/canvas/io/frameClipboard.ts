// The frame clipboard (CANVAS-IO-017): Copy and Cut keep the selected frames' records and assets
// in this page under a token, telling the browser's other pages of this origin, and put the token
// and the frames' sources on the system clipboard; Paste, Paste Over and Paste to Replace add them
// back as one batch. A token this page does not hold pastes the HTML as an HTML file
// (CANVAS-IO-016).

import type { AssetEntry, FontFace, Op } from '@usual-office/core/canvas';

import type { CanvasSession } from '../session.ts';
import { stageCenter } from './context.ts';
import { importFiles, incomingText, newId, sameBytes } from './importFiles.ts';

/** One copied frame: its record, placed relative to the copy's combined box's top-left. */
export type ClipFrame = {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  hidden: boolean;
  standalone: boolean;
  html: string;
};

export type ClipAsset = {
  id: string;
  name: string;
  mime: string;
  bytes: Uint8Array;
  font?: FontFace | undefined;
};

export type Clip = {
  token: string;
  frames: ClipFrame[];
  assets: ClipAsset[];
  width: number;
  height: number;
};

/** How a paste places the copy. */
export type PasteHow =
  | { kind: 'center'; at: { x: number; y: number } }
  | { kind: 'topLeft'; at: { x: number; y: number } }
  | { kind: 'replace' };

// --- Storage: one clip, kept until the next copy -------------------------------------------

// Shared by every editor on the page, as the system clipboard is: the last clip copied here or
// in another page of this origin open then. A page opened after the copy pastes its HTML.
let last: Clip | undefined;
let channel: BroadcastChannel | undefined;

/** The channel the clips go between pages on; none where there is no BroadcastChannel. */
function clips(): BroadcastChannel | undefined {
  if (channel || typeof BroadcastChannel === 'undefined') return channel;
  channel = new BroadcastChannel('usual-office-canvas-clips');
  channel.addEventListener('message', (event: MessageEvent<Clip>) => {
    if (typeof event.data?.token === 'string') last = event.data;
  });
  return channel;
}

/** The last clip of this browser, by its token. */
export function storedClip(token: string): Promise<Clip | undefined> {
  clips();
  return Promise.resolve(last?.token === token ? last : undefined);
}

function saveClip(clip: Clip): Promise<void> {
  last = clip;
  // BroadcastChannel sends only to pages of this origin.
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  clips()?.postMessage(clip);
  return Promise.resolve();
}

// Listening from the first use of this module: a clip copied in another page reaches this one.
clips();

// --- The system clipboard's form ------------------------------------------------------------

const META = /<meta\s+name="uo-clipboard"\s+content="frames ([A-Za-z0-9_-]{1,64})"\s*\/?>/i;

export const clipboardHtml = (clip: Clip) =>
  `<meta name="uo-clipboard" content="frames ${clip.token}">${clip.frames.map((f) => f.html).join('')}`;

export const clipboardText = (clip: Clip) => clip.frames.map((f) => f.html).join('\n');

/**
 * The token of clipboard HTML that holds copied frames. Browsers may wrap what they put on the
 * system clipboard (a `<meta charset>`, `<html><body><!--StartFragment-->`), so the marker is
 * looked for before any other content.
 */
export function clipboardToken(html: string): string | undefined {
  const match = META.exec(html);
  if (!match) return undefined;
  const before = html.slice(0, match.index);
  const wrapper = before.replace(
    /<meta\b[^>]*>|<\/?(html|head|body)\b[^>]*>|<!--[^]*?-->|\s/gi,
    '',
  );
  return wrapper === '' ? match[1] : undefined;
}

/** The first source in copied frames' HTML (what another browser pastes as an HTML file). */
export function firstSource(html: string): string {
  const match = META.exec(html);
  const rest = match ? html.slice(match.index + match[0].length) : html;
  const end = /<\/html\s*>/i.exec(rest);
  return end ? rest.slice(0, end.index + end[0].length) : rest;
}

const ASSET_REF = /asset:([A-Za-z0-9_-]{1,64})/g;

// --- Copy and Cut ---------------------------------------------------------------------------

/** The clip of these frames (CANVAS-IO-017): records, relative places, and their assets. */
export function makeClip(session: CanvasSession, ids: readonly string[]): Clip | undefined {
  const { canvas } = session;
  // In their stack order, as copies of frames go (CANVAS-MODEL-012).
  const entries = ids.map((id) => canvas.frame(id)).toSorted((a, b) => a.order - b.order);
  if (entries.length === 0) return undefined;
  const left = Math.min(...entries.map((f) => f.x));
  const top = Math.min(...entries.map((f) => f.y));
  const right = Math.max(...entries.map((f) => f.x + f.width));
  const bottom = Math.max(...entries.map((f) => f.y + f.height));
  // The pictures its sources name, and the canvas fonts of the families they use.
  const used = new Set<string>();
  const families = new Set<string>();
  for (const id of ids) {
    for (const ref of canvas.frameAssets(id).refs) used.add(ref.asset);
    for (const match of canvas.frameHtml(id).matchAll(ASSET_REF)) used.add(match[1] ?? '');
    for (const use of canvas.fontFamilies({ frame: id }))
      if (use.canvasFont) families.add(use.family.toLowerCase());
  }
  for (const family of canvas.fonts())
    if (families.has(family.family.toLowerCase()))
      for (const face of family.faces) used.add(face.asset);
  const assets: ClipAsset[] = canvas
    .assets()
    .filter((asset) => used.has(asset.id))
    .map((asset: AssetEntry) => ({
      id: asset.id,
      name: asset.name,
      mime: asset.mime,
      bytes: canvas.assetBytes(asset.id),
      font: asset.font,
    }));
  return {
    token: newId('c'),
    width: right - left,
    height: bottom - top,
    assets,
    frames: entries.map((f) => ({
      id: f.id,
      name: f.name,
      x: f.x - left,
      y: f.y - top,
      width: f.width,
      height: f.height,
      rotation: f.rotation,
      hidden: f.hidden,
      standalone: f.standalone,
      html: canvas.frameHtml(f.id),
    })),
  };
}

/** What goes on the system clipboard, and the clip's keeping in this browser. */
export type Copied = { html: string; text: string; saved: Promise<unknown> };

/**
 * Copy (⌘C): keeps the clip and gives what goes on the system clipboard, at once, so a copy
 * event's handler can set it.
 */
export function copyFrames(
  session: CanvasSession,
  ids: readonly string[] = session.view.selection,
): Copied | undefined {
  const clip = makeClip(session, ids);
  if (!clip) return undefined;
  return { html: clipboardHtml(clip), text: clipboardText(clip), saved: saveClip(clip) };
}

/** Cut (⌘X): Copy, then the unlocked frames deleted in one batch; locked ones stay. */
export function cutFrames(
  session: CanvasSession,
  ids: readonly string[] = session.view.selection,
): Copied | undefined {
  const copied = copyFrames(session, ids);
  if (!copied) return undefined;
  const locked = ids.filter((id) => session.canvas.frame(id).locked);
  const ops: Op[] = ids
    .filter((id) => !locked.includes(id))
    .map((frame) => ({ type: 'deleteFrame', frame }));
  if (ops.length) session.apply(ops, { select: locked });
  return copied;
}

// --- Paste ----------------------------------------------------------------------------------

const TARGETS = /\b(navigate|overlay|swap-overlay):([A-Za-z0-9_-]{1,64})\b/g;
const INTERACTION_ATTRS = /(\sdata-uo-(?:action|interactions)\s*=\s*)("[^"]*"|'[^']*')/gi;

/**
 * A copied source with interaction targets between copied frames moved to the copies' ids
 * (CANVAS-PROTO-010), in either form; other targets are kept.
 */
export function rewriteTargets(html: string, ids: ReadonlyMap<string, string>): string {
  if (ids.size === 0) return html;
  return html.replace(INTERACTION_ATTRS, (_all, name: string, value: string) => {
    const moved = value.replace(TARGETS, (whole, kind: string, id: string) => {
      const to = ids.get(id);
      return to === undefined ? whole : `${kind}:${to}`;
    });
    return `${name}${moved}`;
  });
}

function rewriteAssets(html: string, ids: ReadonlyMap<string, string>): string {
  if (ids.size === 0) return html;
  return html.replace(ASSET_REF, (whole, id: string) => {
    const to = ids.get(id);
    return to === undefined ? whole : `asset:${to}`;
  });
}

/** The assets a paste needs: the canvas's own when it has them, else added (ids kept if free). */
function assetOps(session: CanvasSession, clip: Clip) {
  const { canvas } = session;
  const existing = canvas.assets();
  const ops: Op[] = [];
  const moved = new Map<string, string>();
  for (const asset of clip.assets) {
    if (asset.font) {
      const face = asset.font;
      const family = canvas
        .fonts()
        .find((f) => f.family.toLowerCase() === face.family.toLowerCase());
      const same = family?.faces.find((f) => f.weight === face.weight && f.style === face.style);
      if (same) {
        if (same.asset !== asset.id) moved.set(asset.id, same.asset);
        continue;
      }
    }
    const held = existing.find((a) => a.id === asset.id);
    if (held && sameBytes(canvas.assetBytes(held.id), asset.bytes)) continue;
    const twin = existing.find(
      (a) =>
        a.size === asset.bytes.length &&
        a.mime === asset.mime &&
        sameBytes(canvas.assetBytes(a.id), asset.bytes),
    );
    if (twin) {
      moved.set(asset.id, twin.id);
      continue;
    }
    const id = held ? newId('a') : asset.id;
    if (id !== asset.id) moved.set(asset.id, id);
    ops.push({
      type: 'addAsset',
      id,
      name: asset.name,
      mime: asset.mime,
      bytes: asset.bytes,
      ...(asset.font ? { font: asset.font } : {}),
    });
  }
  return { ops, moved };
}

/** The `addFrame`s of the clip with its top-left at (x, y) on a page. */
function frameOps(
  clip: Clip,
  page: string,
  at: { x: number; y: number },
  assets: ReadonlyMap<string, string>,
  index?: number,
) {
  const ids = new Map(clip.frames.map((f) => [f.id, newId('f')] as const));
  const ops: Op[] = clip.frames.map((f, i) => ({
    type: 'addFrame',
    id: ids.get(f.id) ?? newId('f'),
    page,
    name: f.name,
    x: Math.round(at.x + f.x),
    y: Math.round(at.y + f.y),
    width: f.width,
    height: f.height,
    ...(f.rotation ? { rotation: f.rotation } : {}),
    hidden: f.hidden,
    standalone: f.standalone,
    html: rewriteAssets(rewriteTargets(f.html, ids), assets),
    ...(index === undefined ? {} : { index: index + i }),
  }));
  return { ops, ids: [...ids.values()] };
}

/** Adds a clip as one batch, placed as `how` says; gives the new frames. */
export function pasteClip(session: CanvasSession, clip: Clip, how: PasteHow): string[] | undefined {
  const { canvas, view } = session;
  const assets = assetOps(session, clip);
  if (how.kind !== 'replace') {
    const at =
      how.kind === 'center'
        ? { x: how.at.x - clip.width / 2, y: how.at.y - clip.height / 2 }
        : how.at;
    const made = frameOps(clip, view.page, at, assets.moved);
    const applied = session.apply([...assets.ops, ...made.ops], { select: made.ids });
    return applied ? made.ids : undefined;
  }
  // Paste to Replace: each unlocked selected frame, from the top of the stack down so the
  // stack places below stay where they were.
  const targets = view.selection
    .map((id) => canvas.frame(id))
    .filter((f) => !f.locked)
    .toSorted((a, b) => b.order - a.order);
  if (targets.length === 0) return undefined;
  const ops: Op[] = [...assets.ops];
  const added: string[] = [];
  for (const target of targets) {
    ops.push({ type: 'deleteFrame', frame: target.id });
    const made = frameOps(clip, target.page, target, assets.moved, target.order);
    ops.push(...made.ops);
    added.push(...made.ids);
  }
  return session.apply(ops, { select: added }) ? added : undefined;
}

/**
 * Pastes clipboard HTML that holds copied frames. Gives `false` when the HTML is not a frame
 * copy; a token this browser does not hold pastes the first source as an HTML file.
 */
export async function pasteFrames(
  session: CanvasSession,
  html: string,
  how: PasteHow = { kind: 'center', at: stageCenter(session) },
): Promise<boolean> {
  const token = clipboardToken(html);
  if (token === undefined) return false;
  const clip = await storedClip(token).catch(() => undefined);
  if (clip) {
    pasteClip(session, clip, how);
    return true;
  }
  const center = how.kind === 'center' ? how.at : stageCenter(session);
  await importFiles(session, [incomingText(firstSource(html), '', 'text/html')], {
    center,
    unnamed: 'Pasted HTML',
  });
  return true;
}

/** The selected frames' combined box's centre (Paste Over). */
export function selectionCenter(session: CanvasSession): { x: number; y: number } | undefined {
  const frames = session.view.selection.map((id) => session.canvas.frame(id));
  if (frames.length === 0) return undefined;
  const left = Math.min(...frames.map((f) => f.x));
  const top = Math.min(...frames.map((f) => f.y));
  const right = Math.max(...frames.map((f) => f.x + f.width));
  const bottom = Math.max(...frames.map((f) => f.y + f.height));
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}
