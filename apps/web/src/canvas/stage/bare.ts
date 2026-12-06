// Elements onto the bare page (CANVAS-STAGE-035): what CANVAS-EDIT's drag and the clipboard's
// paste call when elements leave every frame or arrive with no frame to go into. Each is one
// batch.
import type { CanvasSession } from '../session.ts';
import { unionBox, type Box } from './camera.ts';
import { stageOf } from './controller.ts';
import { bodyOf, darkPage } from './draw.ts';
import { DEFAULT_SIZE, drawingMarkup, FRAME_SOURCE, shellHtml } from './drawing.ts';
import { newId, selectedFrames } from './frames.ts';

/** A dragged element and its box on the page at the drop, as the frame runtime measured it. */
export type DroppedElement = {
  element: string;
  box: Box;
  /** The root's `data-uo-carried-scope`, when the carried CSS is keyed on one. */
  scope?: string | undefined;
};

/** A `style data-uo-carried` block holding `css` (CANVAS-EL-030). */
export function carriedBlock(css: string): string {
  return `<style data-uo-carried>${css.replaceAll(/<\/style/gi, '<\\/style')}</style>`;
}

/**
 * Each root of `html` placed with `position: absolute` at its offset in the box.
 * spec: the margin is cleared so the offset is the element's border box, as it was measured.
 */
export function placeRoots(html: string, left: number, top: number, scope?: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const root of template.content.children) {
    if (!(root instanceof HTMLElement || root instanceof SVGElement)) continue;
    root.style.setProperty('position', 'absolute');
    root.style.setProperty('left', `${Math.round(left)}px`);
    root.style.setProperty('top', `${Math.round(top)}px`);
    root.style.setProperty('margin', '0');
    if (scope) root.setAttribute('data-uo-carried-scope', scope);
  }
  return template.innerHTML;
}

/** A standalone frame's source: the shell with the carried CSS in its head. */
function standaloneSource(body: string, carried: string | undefined): string {
  const shell = shellHtml(body);
  return carried ? shell.replace('</head>', `${carriedBlock(carried)}</head>`) : shell;
}

/**
 * Picked elements dragged out of their frame onto the bare page: a standalone frame at their
 * box holding their source form, and their removal from the frame. Returns the new frame's id.
 */
export function elementsOntoPage(
  session: CanvasSession,
  drop: { frame: string; elements: readonly DroppedElement[]; carried?: string | undefined },
): string | undefined {
  const box = unionBox(drop.elements.map((e) => e.box));
  if (!box || drop.elements.length === 0) return undefined;
  const canvas = session.canvas;
  const x = Math.round(box.x),
    y = Math.round(box.y);
  const body = drop.elements
    .map((e) =>
      placeRoots(
        canvas.elementHtml(drop.frame, e.element, { form: 'source' }),
        e.box.x - x,
        e.box.y - y,
        e.scope,
      ),
    )
    .join('');
  const [only] = drop.elements;
  const name =
    drop.elements.length === 1 && only
      ? canvas.elementTree(drop.frame).find((t) => t.id === only.element)?.name
      : 'Group';
  const id = newId('f');
  const applied = session.apply(
    [
      {
        type: 'addFrame',
        id,
        page: session.view.page,
        ...(name && { name }),
        x,
        y,
        width: Math.max(1, Math.round(box.width)),
        height: Math.max(1, Math.round(box.height)),
        standalone: true,
        html: standaloneSource(body, drop.carried),
      },
      { type: 'removeElements', frame: drop.frame, elements: drop.elements.map((e) => e.element) },
    ],
    { select: [id] },
  );
  return applied ? id : undefined;
}

/**
 * Where a paste of elements goes (CANVAS-STAGE-035): the end of the one selected frame's body,
 * the bare page with nothing selected, or `undefined` (elements picked or several frames: the
 * clipboard's own rules).
 */
export function pasteTarget(
  session: CanvasSession,
): { frame: string; element: string } | 'page' | undefined {
  const view = session.view;
  if (view.picked) return undefined;
  if (view.selection.length === 0) return 'page';
  const [frame] = selectedFrames(session);
  if (view.selection.length !== 1 || !frame) return undefined;
  const element = bodyOf(session, frame.id);
  return element ? { frame: frame.id, element } : undefined;
}

/** The stage's centre on the page, in design px. */
function stageCentre(session: CanvasSession): { x: number; y: number } {
  const stage = stageOf(session);
  const area = stage.area();
  const { camera } = session.view;
  return {
    x: (area.x + area.width / 2 - camera.x) / camera.zoom,
    y: (area.y + area.height / 2 - camera.y) / camera.zoom,
  };
}

/**
 * Elements pasted with nothing selected: a new 640 × 480 "Frame N" centred on the stage with the
 * Frame tool's source, the elements at the end of its body and the carried CSS in its head. The
 * pasted elements are picked. Returns the new frame's id.
 */
export function pasteOntoPage(
  session: CanvasSession,
  paste: { html: string; carried?: string | undefined },
): string | undefined {
  const { width, height } = DEFAULT_SIZE.frame;
  const centre = stageCentre(session);
  let html = FRAME_SOURCE.replace('</body>', `${paste.html}</body>`);
  if (paste.carried) html = html.replace('</head>', `${carriedBlock(paste.carried)}</head>`);
  const id = newId('f');
  const applied = session.apply(
    {
      type: 'addFrame',
      id,
      page: session.view.page,
      x: Math.round(centre.x - width / 2),
      y: Math.round(centre.y - height / 2),
      width,
      height,
      html,
    },
    { select: [id] },
  );
  if (!applied) return undefined;
  const body = bodyOf(session, id);
  const roots = body
    ? session.canvas
        .childNodes(id, body)
        .flatMap((node) => (node.kind === 'element' ? [node.id] : []))
    : [];
  if (roots.length > 0) session.pick({ frame: id, elements: roots });
  return id;
}

/** Plain text pasted with nothing selected: a standalone "Text" frame at the stage's centre. */
export function pasteTextOntoPage(session: CanvasSession, text: string): string | undefined {
  if (text === '') return undefined;
  const { width, height } = DEFAULT_SIZE.text;
  const centre = stageCentre(session);
  const box = {
    x: Math.round(centre.x - width / 2),
    y: Math.round(centre.y - height / 2),
    width,
    height,
  };
  const id = newId('f');
  const applied = session.apply(
    {
      type: 'addFrame',
      id,
      page: session.view.page,
      name: 'Text',
      ...box,
      standalone: true,
      html: shellHtml(drawingMarkup('text', box, { dark: darkPage(session), inset: true, text })),
    },
    { select: [id] },
  );
  return applied ? id : undefined;
}
