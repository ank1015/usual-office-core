import { useSyncExternalStore } from 'react';
import type { DrawingContent } from '@usual-office/core/sheets';

export type Ink = Extract<DrawingContent, { type: 'ink' }>;
export type Pen = 'black' | 'red' | 'highlighter';
type Tool = Pen | 'select' | 'eraser';
export const pens: Pen[] = ['black', 'red', 'highlighter'];
export const names = { black: 'Black pen', red: 'Red pen', highlighter: 'Highlighter' };

export const penColors = [
  '#ffff00',
  '#ff9900',
  '#ff66cc',
  '#ff0000',
  '#7030a0',
  '#cc00cc',
  '#e63c77',
  '#0055cc',
  '#00b0f0',
  '#00ffff',
  '#00b050',
  '#92d050',
  '#000000',
  '#595959',
  '#a6a6a6',
  '#ffffff',
];
export const highlightColors = [
  '#ffff00',
  '#00ff00',
  '#00ffff',
  '#ff00ff',
  '#ff9933',
  '#a9db68',
  '#a9dffb',
  '#ffb6db',
  '#ff3366',
  '#33bf66',
  '#2878be',
  '#ddb6ff',
  '#ff4422',
  '#e6e6e6',
  '#a6a6a6',
  '#1c1c1c',
];

const defaults = {
  tool: 'select' as Tool,
  touch: false,
  pens: {
    black: { color: '#000000', width: 2 },
    red: { color: '#ff0000', width: 2 },
    highlighter: { color: '#ffff00', width: 12 },
  },
  recent: ['#00ff00', '#00ffff', '#ff00ff', '#ff9933'],
};
let state = defaults;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function set(patch: Partial<typeof state>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}
export const useInkTools = () => useSyncExternalStore(subscribe, () => state);
export const selectTool = (tool: Tool) => set({ tool });
export const toggleTouch = () => set({ touch: !state.touch });
export function setPen(pen: Pen, patch: Partial<{ color: string; width: number }>) {
  const recent = patch.color
    ? [patch.color, ...state.recent.filter((c) => c !== patch.color)].slice(0, 4)
    : state.recent;
  set({ pens: { ...state.pens, [pen]: { ...state.pens[pen], ...patch } }, recent });
}
