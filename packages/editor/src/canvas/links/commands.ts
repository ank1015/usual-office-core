// Linking a canvas element (CANVAS-LINK-010): Copy Link (CANVAS-LINK-008), Paste Link onto the picked element from a link or
// cells copied in this workbook, Update Link, Open Source and Break Link. Each change is one
// batch through the session.

import type { LinkReference } from '@usual-office/core/links';
import type { LinkView } from '@usual-office/core/canvas';

import { readClipboard } from '../../doc/clipboard.ts';
import { showToast } from '../../editor/toast.tsx';
import { clipboardLink } from '../../dataLinks/clipboard.ts';
import { resolver } from '../../dataLinks/resolver.ts';
import { hrefOf, type Route } from '../../route.ts';
import type { CanvasAction } from '../actions.ts';
import type { CanvasSession } from '../session.ts';
import { newId } from '../stage/frames.ts';
import { copyElementLink } from './anchors.ts';
import { openEditLinks, openLinkToData } from './LinkDialogs.tsx';
import { canShow, errorText, kindOf, pasteLinkOps, referenceOf, refreshOp } from './logic.ts';

/** The one picked element, when there is one. */
function pickedOne(session: CanvasSession) {
  const picked = session.view.picked;
  const element = picked?.elements.length === 1 ? picked.elements[0] : undefined;
  return picked && element !== undefined ? { frame: picked.frame, element } : undefined;
}

/** The link the picked element uses, when it has one. */
export function linkOfPicked(session: CanvasSession): LinkView | undefined {
  const target = pickedOne(session);
  if (!target) return undefined;
  return session.canvas
    .links({ frame: target.frame })
    .find((l) => l.uses.some((u) => u.frame === target.frame && u.element === target.element));
}

/** The reference a paste carries: a copied link, or copied cells anchored now. */
async function copiedReference(): Promise<{ link: LinkReference; cached?: unknown } | undefined> {
  const contents = await readClipboard(false);
  if (!contents) return undefined;
  const state = clipboardLink(contents.html);
  if (state) return { link: state.link, ...(state.cached && { cached: state.cached }) };
  let link = contents.reference;
  if (!link) return undefined;
  if ('range' in link.at && link.part) link = await resolver.anchor(link.part, link.at);
  return { link };
}

/** Paste Link (CANVAS-LINK-010): links the picked element to what the clipboard names. */
export async function pasteLink(session: CanvasSession): Promise<boolean> {
  const target = pickedOne(session);
  if (!target) return false;
  let copied: Awaited<ReturnType<typeof copiedReference>>;
  try {
    copied = await copiedReference();
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'Could not link to the cells.', session.editor);
    return false;
  }
  if (!copied) {
    showToast('Copy a link or cells in this workbook first.', session.editor);
    return false;
  }
  const r = await resolver.get(copied.link);
  const value = r.value ?? copied.cached;
  const tag = session.canvas.element(target.frame, target.element).tag;
  const kind = kindOf(value);
  if (kind && !canShow(tag, kind)) {
    showToast(
      errorText('wrongKind', copied.link.shown, value) ?? copied.link.shown,
      session.editor,
    );
    return false;
  }
  const link = { ...copied.link, shown: r.shown ?? copied.link.shown };
  return !!session.apply(pasteLinkOps(target, newId('ln'), link, value));
}

/** Update Link: reads the source now and writes what changed. */
export async function updateLink(session: CanvasSession, view: LinkView): Promise<void> {
  const ref = referenceOf(view);
  if (!ref) return;
  const r = await resolver.get(ref);
  const now = session.canvas.links().find((l) => l.id === view.id);
  if (now) session.apply(refreshOp(now, r));
}

/** Open Source: the source's tab, at the linked place. */
export function openSource(view: LinkView, navigate: (route: Route) => void) {
  const ref = referenceOf(view);
  if (!ref) return;
  navigate({ page: 'doc', book: ref.file, ...(ref.part && { id: ref.part }) });
}

/** The address of a link's source, for the design panel. */
export const sourceHref = (ref: LinkReference) =>
  hrefOf({ page: 'doc', book: ref.file, ...(ref.part && { id: ref.part }) });

export function breakLink(session: CanvasSession): boolean {
  const target = pickedOne(session);
  return !!target && !!session.apply({ type: 'breakLink', ...target });
}

/** The element menu's link commands (ids for its list). */
export function linkActions(): CanvasAction[] {
  return [
    {
      id: 'element.copyLink',
      // The element menu's Copy Link; elsewhere it says what it copies, as the frame's does.
      label: ({ source }) => (source === 'context' ? 'Copy Link' : 'Copy Link to Element'),
      group: 'Edit',
      enabled: ({ session }) => !!pickedOne(session),
      run: ({ session }) => {
        const target = pickedOne(session);
        if (target) void copyElementLink(session, target);
      },
    },
    {
      id: 'element.pasteLink',
      label: 'Paste Link',
      menu: 'edit',
      section: 'clipboard',
      order: 260,
      group: 'Edit',
      edits: true,
      enabled: ({ session }) => !!pickedOne(session),
      run: ({ session }) => void pasteLink(session),
    },
    {
      id: 'link.toData',
      label: 'Link to Data…',
      menu: 'insert',
      section: 'link',
      order: 900,
      group: 'Edit',
      edits: true,
      enabled: ({ session }) => !!pickedOne(session),
      run: ({ session }) => openLinkToData(session),
    },
    {
      id: 'link.editLinks',
      label: 'Edit Links to Files…',
      menu: 'edit',
      section: 'links',
      order: 900,
      group: 'Edit',
      enabled: ({ session }) => session.mirror.links.some((l) => l.uses.length > 0),
      run: ({ session }) => openEditLinks(session, linkOfPicked(session)?.id),
    },
    {
      id: 'link.update',
      label: 'Update Link',
      group: 'Edit',
      keys: ['F9'],
      edits: true,
      enabled: ({ session }) => !!linkOfPicked(session),
      run: ({ session }) => {
        const view = linkOfPicked(session);
        if (view) void updateLink(session, view);
      },
    },
    {
      id: 'link.openSource',
      label: 'Open Source',
      group: 'Edit',
      enabled: ({ session }) => !!linkOfPicked(session),
      run: ({ session }) => {
        const view = linkOfPicked(session);
        if (view) openSource(view, session.navigate);
      },
    },
    {
      id: 'link.break',
      label: 'Break Link',
      group: 'Edit',
      edits: true,
      enabled: ({ session }) => !!linkOfPicked(session),
      run: ({ session }) => void breakLink(session),
    },
  ];
}
