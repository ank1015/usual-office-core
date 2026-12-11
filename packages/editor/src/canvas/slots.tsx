// The sidebars' slots (CANVAS-STAGE-001): the panes the other parts of the editor provide.
// Each is a component taking the session; the shell shows a stub until one is registered.
// See README.md.
import {
  type ComponentType,
  Fragment,
  memo,
  type ReactNode,
  createElement,
  useSyncExternalStore,
} from 'react';

import type { CanvasSession } from './session.ts';

export type SlotName =
  /** The left sidebar's Assets tab (CANVAS-COMP). */
  | 'left.assets'
  /** The left sidebar's Tokens tab (CANVAS-TOKEN). */
  | 'left.tokens'
  /** The Layers tab's element rows under an open frame row (CANVAS-EDIT-041). */
  | 'layers.elements'
  /**
   * The right sidebar's Design pane with elements picked (CANVAS-EDIT-011). With only frames
   * selected, or nothing, the shell shows the frames' or the page's section.
   */
  | 'right.design'
  /** The right sidebar's Prototype pane (CANVAS-PROTO-020). */
  | 'right.prototype'
  /** The right sidebar's HTML pane (CANVAS-EDIT-011, -020). */
  | 'right.html'
  /** The Comments pane, in Comment mode (CANVAS-COMMENT-010). */
  | 'right.comments'
  /** Drawn over the stage, in the stage's coordinates (picked-element overlays, pins). */
  | 'stage.overlay';

export type SlotProps = {
  session: CanvasSession;
  /** For `layers.elements`: the frame whose rows to show. */
  frame?: string | undefined;
  /** For `layers.elements`: the Layers search text as typed ("" when none). */
  query?: string | undefined;
};

// Shared by every editor on the page: which component fills a slot, the same in every one;
// each draws it with its own session.
const slots = new Map<SlotName, ComponentType<SlotProps>>();
/** Slots several parts draw into: their components stack in the order registered. */
const STACKED: ReadonlySet<SlotName> = new Set(['stage.overlay']);
const stacks = new Map<SlotName, readonly ComponentType<SlotProps>[]>();
const listeners = new Set<() => void>();
let version = 0;

/**
 * Puts a component in a slot (or on top of a stacked slot's, `stage.overlay`); returns the
 * function that takes it out.
 */
export function registerSlot(name: SlotName, component: ComponentType<SlotProps>): () => void {
  if (STACKED.has(name)) {
    const stack = stacks.get(name) ?? [];
    // Dev: a hot update registers the parts again, a component perhaps as a new function of the
    // same name; it keeps its place rather than drawing beside its old self.
    const hot = import.meta.hot
      ? stack.findIndex((c) => c === component || (!!c.name && c.name === component.name))
      : -1;
    stacks.set(
      name,
      hot === -1
        ? [...stack.filter((c) => c !== component), component]
        : stack.with(hot, component),
    );
    changed();
    return () => {
      stacks.set(
        name,
        (stacks.get(name) ?? []).filter((c) => c !== component),
      );
      changed();
    };
  }
  slots.set(name, component);
  changed();
  return () => {
    if (slots.get(name) === component) {
      slots.delete(name);
      changed();
    }
  };
}

function changed() {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getVersion() {
  return version;
}

/** The component in a slot, or `undefined`. */
export function useSlot(name: SlotName): ComponentType<SlotProps> | undefined {
  useSyncExternalStore(subscribe, getVersion);
  return slots.get(name);
}

/** Renders a slot's component, or nothing (`fallback`) while none is registered. */
export const Slot = memo(function Slot({
  name,
  fallback = null,
  ...props
}: SlotProps & { name: SlotName; fallback?: ReactNode }) {
  const component = useSlot(name);
  const stack = STACKED.has(name) ? (stacks.get(name) ?? []) : undefined;
  if (stack)
    return stack.length
      ? createElement(
          Fragment,
          null,
          ...stack.map((c, i) => createElement(c, { key: i, ...props })),
        )
      : fallback;
  return component ? createElement(component, props) : fallback;
});
