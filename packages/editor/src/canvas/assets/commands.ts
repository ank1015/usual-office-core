// The component commands of the element menu and the design panel (CANVAS-COMP-035): Create
// Component (⌘⌥K), Go to Main Component, Reset Overrides, Detach Instance, Restore Component,
// and Make a Prop / Make a Slot on a main's element. Each is one batch through the session.

import type { CanvasAction } from '../actions.ts';
import type { CanvasSession } from '../session.ts';
import { fit, fitBoxOf } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { newId } from '../stage/frames.ts';
import {
  type ComponentContext,
  bindingName,
  componentContext,
  componentName,
  elementStem,
} from './logic.ts';

/** What the first picked element is part of. */
export function componentAt(session: CanvasSession): ComponentContext | undefined {
  const picked = session.view.picked;
  const element = picked?.elements[0];
  if (!picked || element === undefined) return undefined;
  return componentContext(session.canvas, picked.frame, element, session.mirror);
}

const deleted = (session: CanvasSession, component: string) =>
  session.mirror.deletedComponents.some((c) => c.id === component);

const NOT_COMPONENTS = new Set(['html', 'head', 'body']);

/**
 * Whether Create Component takes the picked element (CANVAS-COMP-016): one element, not the
 * document's `html`, `head` or `body`, not already a main, not an instance or inside one.
 */
export function canCreateComponent(session: CanvasSession): boolean {
  const picked = session.view.picked;
  const element = picked?.elements[0];
  if (!picked || element === undefined || picked.elements.length !== 1) return false;
  const tag = session.mirror.frameTreeMap(picked.frame).get(element)?.tag;
  if (tag === undefined || NOT_COMPONENTS.has(tag)) return false;
  const context = componentAt(session);
  if (context?.kind === 'instance') return false;
  return !(context?.kind === 'main' && context.root === element);
}

/** Create Component from the picked element, named at once (CANVAS-COMP-016, -035). */
export function createComponent(session: CanvasSession): boolean {
  const picked = session.view.picked;
  const element = picked?.elements[0];
  if (!picked || element === undefined || !canCreateComponent(session)) return false;
  const { canvas } = session;
  const entry = canvas.element(picked.frame, element);
  const taken = [
    ...canvas.components().map((c) => c.name),
    ...canvas.components({ status: 'deleted' }).map((c) => c.name),
  ];
  const name = componentName(elementStem(entry), taken);
  return !!session.apply({
    type: 'createComponent',
    id: newId('cmp'),
    name,
    from: { frame: picked.frame, element },
  });
}

export function resetOverrides(
  session: CanvasSession,
  context: Extract<ComponentContext, { kind: 'instance' }>,
  reset: true | string[],
): boolean {
  return !!session.apply({
    type: 'changeInstances',
    frame: context.frame,
    changes: [{ instance: context.root, reset }],
  });
}

export function detachInstance(
  session: CanvasSession,
  context: Extract<ComponentContext, { kind: 'instance' }>,
): boolean {
  const done = session.apply(
    {
      type: 'changeInstances',
      frame: context.frame,
      changes: [{ instance: context.root, detach: true }],
    },
    { select: [context.frame] },
  );
  return !!done;
}

/** Shows the main's page, picks the main and flies to its frame. */
export function goToMain(session: CanvasSession, component: string): boolean {
  const main = session.canvas.components().find((c) => c.id === component)?.main;
  if (!main) return false;
  const frame = session.canvas.frames().find((f) => f.id === main.frame);
  if (!frame) return false;
  if (frame.page !== session.view.page) session.showPage(frame.page);
  session.pick({ frame: frame.id, elements: [main.element] });
  const stage = stageOf(session);
  stage.flyToCamera(fit(fitBoxOf(frame, !frame.standalone), stage.area(), 1));
  return true;
}

/** Make a Prop (`data-uo-prop`) or Make a Slot (`data-uo-slot`) on the picked element of a main. */
export function makeBinding(
  session: CanvasSession,
  context: Extract<ComponentContext, { kind: 'main' }>,
  kind: 'prop' | 'slot',
): boolean {
  const entry = session.canvas.element(context.frame, context.element);
  return !!session.apply({
    type: 'setAttribute',
    frame: context.frame,
    element: context.element,
    name: kind === 'prop' ? 'data-uo-prop' : 'data-uo-slot',
    value: bindingName(entry),
  });
}

const instanceAt = (session: CanvasSession) => {
  const context = componentAt(session);
  return context?.kind === 'instance' ? context : undefined;
};

/** The element menu's and the Object menu's component commands. */
export function componentActions(): CanvasAction[] {
  return [
    {
      id: 'component.create',
      label: 'Create Component',
      menu: 'object',
      section: 'component',
      order: 700,
      group: 'Object',
      keys: ['Mod+Alt+KeyK'],
      edits: true,
      enabled: ({ session }) => canCreateComponent(session),
      run: ({ session }) => void createComponent(session),
    },
    {
      id: 'component.goToMain',
      label: 'Go to Main Component',
      menu: 'object',
      section: 'component',
      order: 710,
      group: 'Object',
      enabled: ({ session }) => {
        const context = instanceAt(session);
        return !!context && !deleted(session, context.component);
      },
      run: ({ session }) => {
        const context = instanceAt(session);
        if (context) goToMain(session, context.component);
      },
    },
    {
      id: 'component.resetOverrides',
      label: 'Reset Overrides',
      menu: 'object',
      section: 'component',
      order: 720,
      group: 'Object',
      edits: true,
      enabled: ({ session }) => {
        const context = instanceAt(session);
        return (
          !!context &&
          !deleted(session, context.component) &&
          Object.keys(context.props).length + context.overridden.length > 0
        );
      },
      run: ({ session }) => {
        const context = instanceAt(session);
        if (context) resetOverrides(session, context, true);
      },
    },
    {
      id: 'component.detach',
      label: 'Detach Instance',
      menu: 'object',
      section: 'component',
      order: 730,
      group: 'Object',
      edits: true,
      enabled: ({ session }) => !!instanceAt(session),
      run: ({ session }) => {
        const context = instanceAt(session);
        if (context) detachInstance(session, context);
      },
    },
    {
      id: 'component.restore',
      label: 'Restore Component',
      menu: 'object',
      section: 'component',
      order: 740,
      group: 'Object',
      edits: true,
      enabled: ({ session }) => {
        const context = instanceAt(session);
        return !!context && deleted(session, context.component);
      },
      run: ({ session }) => {
        const context = instanceAt(session);
        if (context) session.apply({ type: 'restoreComponent', component: context.component });
      },
    },
  ];
}
