// Linking a canvas element to data (CANVAS-LINK-010, with LINK-004's editor part) without the
// drawing: what an element can show, the batches Paste Link, Update Link and Break Link apply,
// and the errors in words. Resolution is the app's resolver's (dataLinks/resolver.ts).

import type { LinkReference, LinkValue } from '@usual-office/core';
import type { Canvas, LinkView, Op } from '@usual-office/core/canvas';

import type { Resolution } from '../../dataLinks/sources.ts';

/** The canvas's own value kinds: the document's, and a picture (CANVAS-LINK-009). */
type Kind = LinkValue['type'] | 'picture';

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

/** Elements whose children can become one table (CANVAS-LINK-002). */
const TABLE_HOLDERS = new Set([
  'div',
  'section',
  'article',
  'aside',
  'main',
  'header',
  'footer',
  'figure',
  'li',
  'td',
  'th',
  'dd',
  'blockquote',
  'body',
]);

/** Whether an element can show a value of a kind (CANVAS-LINK-002). */
export function canShow(tag: string, kind: Kind): boolean {
  const t = tag.toLowerCase();
  if (kind === 'picture') return t === 'img';
  if (kind === 'table') return t === 'table' || TABLE_HOLDERS.has(t);
  return t !== 'table' && !VOID.has(t);
}

/** The kind of a link's value, when it has one. */
export function kindOf(value: unknown): Kind | undefined {
  const type = (value as { type?: unknown } | null | undefined)?.type;
  return type === 'text' || type === 'value' || type === 'table' || type === 'picture'
    ? type
    : undefined;
}

/** A link error in words for a canvas element (LINK-ERROR-002, CANVAS-LINK-010). */
export function errorText(error: unknown, shown: string, value?: unknown): string | undefined {
  switch (error) {
    case undefined:
    case null:
      return undefined;
    case 'missingFile':
      return `${shown} is not in this workbook.`;
    case 'missingAddress':
      return `${shown} is no longer there.`;
    case 'noAccess':
      return `You don't have access to ${shown}.`;
    case 'wrongKind':
      // spec: LINK-ERROR-002 gives two wordings; a value of another kind in an `img` takes the
      // table one, as no element but a picture can show a picture.
      return kindOf(value) === 'picture'
        ? 'Only a picture element can show a picture.'
        : "This element can't show a table.";
    case 'cycle':
      return 'This link refers to itself.';
    default:
      return shown;
  }
}

/**
 * Paste Link: one batch linking the element to a new link of `reference`, with the value the
 * clipboard carried written at once when there is one.
 */
export function pasteLinkOps(
  target: { frame: string; element: string },
  link: string,
  reference: LinkReference,
  cached?: unknown,
  checked = Date.now(),
): Op[] {
  const ops: Op[] = [{ type: 'linkElement', ...target, link, reference }];
  if (cached !== undefined)
    ops.push({ type: 'refreshLink', link, cached, checked, shown: reference.shown } as Op);
  return ops;
}

/** A value as JSON with its keys sorted, so equal values read the same. */
function canonical(value: unknown): string {
  return JSON.stringify(value ?? null, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** Whether a resolution changes what a link holds. */
export function changes(view: LinkView, r: Resolution): boolean {
  if ((view.error ?? undefined) !== (r.error ?? undefined)) return true;
  if (r.shown && r.shown !== view.shown) return true;
  return !r.error && canonical(view.cached) !== canonical(r.value);
}

/** The `refreshLink` a resolution makes. */
export function refreshOp(view: LinkView, r: Resolution, checked = Date.now()): Op {
  const cached = r.value ?? view.cached ?? undefined;
  return {
    type: 'refreshLink',
    link: view.id,
    checked,
    ...(cached !== undefined && cached !== null && { cached }),
    ...(r.shown && { shown: r.shown }),
    ...(r.error && { error: r.error }),
  } as Op;
}

/** The links the frames of a page use, each once. */
export function pageLinks(canvas: Canvas, page: string): LinkView[] {
  const frames = new Set(canvas.frames({ page }).map((f) => f.id));
  return canvas.links().filter((l) => l.uses.some((u) => frames.has(u.frame)));
}

/** Break Link everywhere (Edit Links to Files): one `breakLink` per use, in one batch. */
export function breakAllOps(view: LinkView): Op[] {
  return view.uses.map((u) => ({ type: 'breakLink', frame: u.frame, element: u.element }) as Op);
}

/** The link's reference, when it is one the app can read. */
export function referenceOf(view: LinkView): LinkReference | undefined {
  const ref = view.reference as Partial<LinkReference> | null | undefined;
  return ref && typeof ref.file === 'string' && ref.at && typeof ref.shown === 'string'
    ? (ref as LinkReference)
    : undefined;
}
