// The runtime's own stylesheets (CANVAS-EDIT-001 step 3). Each is adopted, never a `<style>`
// in the DOM, so a morph cannot wipe it and nothing serializes it.

import { editing } from './state.ts';

/** The runtime's own sheets: never a design's, so never a reason to rescue (CANVAS-EDIT-019). */
export const ownSheets = new WeakSet<CSSStyleSheet>();

export function sheet(css: string): CSSStyleSheet | null {
  try {
    const made = new CSSStyleSheet();
    made.replaceSync(css);
    ownSheets.add(made);
    return made;
  } catch {
    return null;
  }
}

function adopt(target: CSSStyleSheet | null, on: boolean): void {
  if (!target) return;
  const rest = document.adoptedStyleSheets.filter((s) => s !== target);
  const has = rest.length !== document.adoptedStyleSheets.length;
  if (has === on) return;
  document.adoptedStyleSheets = on ? [...rest, target] : rest;
}

const base = sheet(
  'html,body{overscroll-behavior:none}' +
    'html:root,html:root>body{scrollbar-width:none!important}' +
    'html:root::-webkit-scrollbar,html:root>body::-webkit-scrollbar{display:none!important}' +
    '[data-uo-rt-path-hidden],[data-uo-rt-crop-hidden]{visibility:hidden!important}' +
    '[data-uo-rt-crop-bg-hidden]{background-image:none!important}' +
    'svg[data-uo-drawing=path]{overflow:visible}' +
    '[data-uo-rt-active]{outline:none!important}' +
    '[data-uo-rt-active] [data-uo-rt-hover],[data-uo-rt-hover]{cursor:text}' +
    '[data-uo-rt-active] a{cursor:text}',
);

// An edit is not an interaction: while one is applied, transitions are held still. In a layer, a
// layered !important outranks an unlayered one whatever its specificity.
const still = sheet('@layer uo-still{*,*::before,*::after{transition:none!important}}');
let stillHolds = 0;

const outline = sheet(
  'html,body{background:transparent!important}' +
    'body *{outline:1px solid rgba(1,119,211,.6)!important;outline-offset:-1px!important;' +
    'background:transparent!important;box-shadow:none!important;text-shadow:none!important}' +
    'body img,body video,body canvas,body svg,body picture,body iframe{opacity:.25!important}',
);

const cursorSheet = sheet('');
let cursor: string | null = null;
let cursorRule = '';

export function installSheets(): void {
  adopt(base, true);
}

export function holdStill(): void {
  if (stillHolds++ === 0) adopt(still, true);
}

export function releaseStill(): void {
  if (stillHolds === 0 || --stillHolds > 0) return;
  // Styles settle first, so lifting the rule starts no transition of its own.
  void getComputedStyle(document.documentElement).transitionProperty;
  adopt(still, false);
}

export function setOutline(on: boolean): void {
  adopt(outline, on);
}

/** The stage tool's cursor (a cursor value, never rules), or null for the document's own. */
export function setCursor(value: unknown): void {
  cursor = typeof value === 'string' && value !== '' && !/[{}<;]/.test(value) ? value : null;
  syncCursor();
}

/** The cursor sheet is held while a tool other than Select is active and no text is edited. */
export function syncCursor(): void {
  const on = cursor !== null && editing === null;
  if (on && cursorSheet && cursorRule !== cursor && cursor !== null) {
    cursorSheet.replaceSync(`*,*::before,*::after{cursor:${cursor}!important}`);
    cursorRule = cursor;
  }
  adopt(cursorSheet, on);
}
