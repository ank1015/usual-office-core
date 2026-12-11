// What the editor and a frame's runtime say to each other (CANVAS-EDIT-002, -003): every `uo:*`
// message, both ways, with its fields. The editor end (link.ts) and the runtime (frame/) compile
// against these maps, so a misspelt name or a renamed field is a type error. Types only.
//
// Positions are design pixels from the frame's top-left corner, with any bleed removed.

import type { ElementOp } from '@usual-office/core/canvas';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Modifiers {
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
}

/** An implied element of the render form (CANVAS-EL-009), as `renderFrame` lists it. */
export interface Unmarked {
  element: string;
  parent: string | null | undefined;
  index: number;
}

/** An element operation as the runtime writes it, naming its frame. */
export type FrameOp = ElementOp;

/** The operations a `uo:commit` may carry (CANVAS-EDIT-004). */
export const COMMIT_OPS = [
  'setStyle',
  'setAttribute',
  'setClass',
  'setText',
  'replaceChildren',
  'replaceElement',
] as const;

/** What a point resolves to (CANVAS-EDIT-006). */
export interface HitInfo {
  id: string;
  tag: string;
  /** At most 80 characters, whitespace collapsed. */
  text: string;
  /** The outer HTML, cut to 397 characters plus `...`. */
  snippet: string;
  /** The rendered bounding box. */
  rect: Rect;
  /** The layout box before the element's own turn. */
  box: Size;
  /** The element's own turn in degrees, or null for a skew, flip or 3D transform. */
  rotation: number | null;
  sizable: boolean;
  locked: boolean;
  /** `move` only: the parent's rect (unless `body`) and its visible element siblings', at most 80. */
  snapRects?: Rect[];
  /** `hover` only: the `a[href]` under the point. */
  href?: string;
  linkRect?: Rect;
}

export type HitMode = 'click' | 'context' | 'move' | 'hover';

/** An element's picture (CANVAS-EDIT-033). */
export type ImageFill =
  | { kind: 'img'; src: string; fit: string; position: string; viewBox: string }
  | { kind: 'background'; src: string; size: string; position: string; repeat: string };

export interface ParentInfo {
  id: string | null;
  tag: string;
  display: string;
  flexDirection: string;
  writingMode: string;
  /** The parent's rendered box in design px (omitted for `body` and `html`). */
  rect?: Rect;
}

/** The text fields of ElementInfo, which `textMixed` names. */
export type TextField =
  | 'color'
  | 'fontFamily'
  | 'fontSize'
  | 'fontWeight'
  | 'lineHeight'
  | 'letterSpacing'
  | 'textAlign'
  | 'textDecorationLine'
  | 'textTransform';

/** An element read from the live layout (CANVAS-EDIT-005). */
export interface ElementInfo {
  id: string;
  tag: string;
  classes: string[];
  htmlId: string;
  parent: ParentInfo | null;
  /** The parent, skipping `display: contents` ancestors. */
  layoutParent: ParentInfo | null;
  /** 1-based among element siblings. */
  index: number;
  count: number;
  /** Every inline longhand, plus some shorthands when set inline, so `var()` survives. */
  inline: Record<string, { value: string; important: boolean }>;
  hasText: boolean;
  rect: Rect;
  box: Size;
  rotation: number | null;
  scaleX: number;
  scaleY: number;
  geometry: { enabled: boolean; canAlign: boolean; sizable: boolean };
  position: string;
  display: string;
  flexDirection: string;
  flexWrap: string;
  justifyContent: string;
  alignItems: string;
  writingMode: string;
  direction: string;
  width: number;
  height: number;
  widthValue: string;
  heightValue: string;
  flexGrow: number;
  boxSizing: string;
  boxExtras: Size;
  aspectRatio: string;
  naturalAspectRatio: number | null;
  /** The computed `object-fit` (a picture's or a video's, CANVAS-EDIT-033). */
  objectFit?: string;
  minWidth: string;
  maxWidth: string;
  minHeight: string;
  maxHeight: string;
  rowGap: number;
  columnGap: number;
  padding: [number, number, number, number];
  margin: [number, number, number, number];
  opacity: number;
  visibility: string;
  clipsContent: boolean;
  backgroundColor: string;
  image: ImageFill | null;
  borderWidths: [number, number, number, number];
  borderStyle: string;
  borderColor: string;
  radii: [number, number, number, number];
  /** Each corner's unit as written: `%` for a percentage radius (`50%` on an ellipse). */
  radiusUnits: ['px' | '%', 'px' | '%', 'px' | '%', 'px' | '%'];
  boxShadow: string;
  filter: string;
  backdropFilter: string;
  mixBlendMode: string;
  vector: boolean;
  /** The first shape's paint, for a vector; `fill` and `stroke` are `mixed` when shapes differ. */
  vectorPaint: {
    fill: string;
    fillOpacity: number;
    stroke: string;
    strokeWidth: number;
    /** The first shape's inline `fill` and `stroke` as written (`var(--x)` when bound). */
    inlineFill: string;
    inlineStroke: string;
  } | null;
  color: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  lineHeight: string;
  letterSpacing: string;
  textAlign: string;
  textDecorationLine: string;
  textTransform: string;
  /** The text fields that differ across the element's text runs. */
  textMixed: TextField[];
  /** The families `document.fonts` holds. */
  fontFamilies: string[];
}

/** Where an element's box is to show: its top-left in design pixels. */
export interface PlacedAt {
  element: string;
  x: number;
  y: number;
}

/** One element `uo:locate` finds. */
export interface Located {
  id: string;
  rect: Rect | null;
  box: Size | null;
  rotation: number | null;
  sizable: boolean;
}

/** A path for the path editor (CANVAS-EDIT-036). Matrices are `[a, b, c, d, e, f]`. */
export interface PathInfo {
  d: string;
  /** The path's user space to design pixels, as drawn. */
  screenMatrix: number[];
  /** The `svg`'s user space to its layout box. */
  layoutMatrix: number[];
  /** `scalingStroke`: false when the stroke keeps its width (`vector-effect: non-scaling-stroke`). */
  paint: { stroke: string; strokeWidth: number; fill: string; scalingStroke: boolean };
  /** The box of the canvas group holding the drawing, or null. */
  groupBox: Rect | null;
}

/** One target of a style gesture (CANVAS-EDIT-019). */
export interface StyleTarget {
  element: string;
  /** Property to value; `null` or `''` removes it. */
  styles?: Record<string, string | null>;
  geometry?: GeometryEdit;
}

export type GesturePhase = 'read' | 'begin' | 'preview' | 'apply' | 'commit' | 'cancel';

/** A geometry edit (CANVAS-EDIT-021). */
export type GeometryEdit =
  | { kind: 'position'; axis: 'x' | 'y'; value: number }
  | { kind: 'move'; x: number; y: number }
  | { kind: 'nudge'; dx: number; dy: number }
  | { kind: 'align'; axis: 'x' | 'y'; edge: 'start' | 'center' | 'end' }
  | { kind: 'rotate'; value: number }
  | { kind: 'flip'; axis: 'x' | 'y' }
  | {
      kind: 'size';
      width?: number;
      height?: number;
      flexMain?: boolean;
      /** Where a west or north pull leaves the box (design px); only positioned elements move. */
      x?: number;
      y?: number;
    };

/** The styles that place one dragged element where it lands (CANVAS-EDIT-024). */
export interface Placement {
  element: string;
  styles: Record<string, string | null>;
  important?: string[];
}

/** Where a dragged element would land (CANVAS-EDIT-024). */
export interface Drop {
  /** The sibling the drop goes beside, or the container it goes first or last in. */
  to: { element: string; place: 'before' | 'after' | 'first' | 'last' };
  container: Rect;
  /** The insertion line, or null for an absolute drop. */
  line: Rect | null;
  absolute: boolean;
  // spec: the runtime works out each dragged element's placement styles (CANVAS-EDIT-024
  // "Placement on commit"), since only it sees the layout and which values a stylesheet sets.
  placements: Placement[];
}

/** A crop of a picture (CANVAS-EDIT-034). */
export interface Crop {
  /** The picture's box relative to the element's content box, in its layout pixels. */
  picture: Rect;
}

/** What `uo:crop` begins with: the box the picture fills and where the picture is now. */
export interface CropStart {
  kind: 'img' | 'background';
  /** The content box (or the background's painting box), in design pixels. */
  box: Rect;
  /** The layout size of that box, which `picture` is measured in. */
  layout: Size;
  picture: Rect;
  natural: Size;
  src: string;
}

export type FormatCommand =
  'bold' | 'italic' | 'underline' | 'strikethrough' | 'ordered' | 'unordered';

/** What a frame's inspection gives (CANVAS-AGENT-028), less the revision the editor adds. */
export interface FrameInspection {
  document: { title: string; width: number; height: number; sourceBytes: number };
  design: {
    colors: string[];
    backgrounds: string[];
    fonts: string[];
    fontSizes: string[];
    radii: string[];
    shadows: string[];
    cssVariables: Record<string, string>;
  };
  elements: {
    id: string | null;
    selector: string;
    matched?: string;
    tag: string;
    role?: string;
    text?: string;
    rect: Rect;
    style: {
      color: string;
      background: string;
      fontFamily: string;
      fontSize: string;
      fontWeight: string;
    };
  }[];
  unmatched?: { selector: string; reason: 'no visible match' | 'invalid selector' }[];
  problems: {
    type: 'off-frame' | 'clipped' | 'overlap';
    element: string | null;
    selector: string;
    other?: { element: string | null; selector: string };
    text?: string;
    rect: Rect;
    detail: string;
  }[];
  problemCount: number;
}

type None = Record<never, never>;
type Ops = { ops?: FrameOp[] };

/** One localized DOM mutation carried by `uo:patch`. */
export type PatchOp =
  | {
      kind: 'setStyle';
      element: string;
      property: string;
      value: string | null;
      important?: boolean | undefined;
    }
  | { kind: 'setAttribute'; element: string; name: string; value: string | null }
  | { kind: 'setText'; element: string; index: number; text: string };

/** Requests from the editor: each is answered with `<type>-result` carrying `result`. */
export interface Requests {
  'uo:render': {
    // spec: `local` marks the render of a batch made in this editor. Any other (undo, redo, a
    // reload, a link's update) that changes the element being edited ends the editing, its
    // content winning (CANVAS-EDIT-027).
    // `restore` puts every attribute back to the render form, a refused live edit's included;
    // other renders leave attributes the design did not change since the last one as they are
    // live, so a design script's classes, styles and variables stay (CANVAS-EDIT-004).
    send: { html: string; unmarked: Unmarked[]; basis: number; local?: boolean; restore?: boolean };
    reply: { applied: boolean };
  };
  // Fast-path targeted DOM patch for localized single-element setStyle/setAttribute/setText edits.
  'uo:patch': {
    send: { basis: number; ops: PatchOp[] };
    reply: { applied: boolean };
  };
  // spec: `enter` asks for the hit one level into a picked group, for double-click (CANVAS-EDIT-009).
  'uo:hit': {
    send: { x: number; y: number; mode: HitMode; picked: string[]; enter?: boolean; light?: true };
    reply: HitInfo | null;
  };
  'uo:inspect': { send: { elements: string[] }; reply: ElementInfo[] };
  'uo:computed': {
    send: { elements: string[]; properties: string[]; fromTextRun: boolean };
    reply: { id: string; values: Record<string, string> }[];
  };
  'uo:locate': { send: { elements: string[] }; reply: Located[] };
  'uo:inspect-frame': {
    send: { elements?: string[]; selectors?: string[]; sourceBytes?: number };
    reply: FrameInspection;
  };
  'uo:style': {
    send: { gesture: number; phase: GesturePhase; targets: StyleTarget[] };
    reply: { infos: ElementInfo[]; ops?: FrameOp[] };
  };
  'uo:geometry': {
    send: { gesture: number; phase: GesturePhase; edit: GeometryEdit; elements: string[] };
    reply: Ops;
  };
  // spec: `{ free: false }` is the third answer: no free move and no drop (a locked hit, or
  // outside the frame for an element in flow).
  'uo:move-target': {
    send: { elements: string[]; x: number; y: number };
    reply: { free: boolean } | { drop: Drop };
  };
  // Coalesced single-RTT drag preview step: applies preview styles, computes move target, and locates.
  'uo:drag-step': {
    send: {
      gesture: number;
      targets: StyleTarget[];
      elements: string[];
      x: number;
      y: number;
      locate: string[];
    };
    reply: {
      move: { free: boolean } | { drop: Drop };
      located: Located[];
    };
  };
  // spec: rows dropped in the layers panel (CANVAS-EDIT-041): each element's placement styles in
  // `parent`, or null when the content rules keep them out. `at` gives where a floating element
  // is to show (its box's top-left in design pixels), for elements moved in from another frame.
  'uo:placements': {
    send: { elements: string[]; parent: string; at?: PlacedAt[] };
    reply: Placement[] | null;
  };
  'uo:edit': {
    send: {
      x?: number;
      y?: number;
      element?: string;
      selectAll: boolean;
      /** Typed at the selection once editing starts (CANVAS-EDIT-026); U+0008 deletes back. */
      text?: string;
    };
    reply: { element: string } | null;
  };
  'uo:edit-end': { send: None; reply: Ops };
  'uo:format': { send: { command: FormatCommand; elements?: string[] }; reply: Ops };
  'uo:image': { send: { element: string }; reply: ImageFill | null };
  // spec: `begin` answers with where the picture is, which the crop editor starts from.
  'uo:crop': {
    send: { element: string; phase: 'begin' | 'commit' | 'cancel'; crop?: Crop };
    reply: Ops & { start?: CropStart };
  };
  'uo:path': { send: { element: string; editing?: boolean }; reply: PathInfo | null };
  'uo:settle': { send: None; reply: None };
  // spec: the export image's document (CANVAS-IO-004), with the frame's size and, for an element,
  // its box (CANVAS-IO-008).
  'uo:snapshot': {
    send: { element?: string };
    reply: { html: string; width: number; height: number; rect?: Rect } | null;
  };
}

/** Messages from the editor with no reply. */
export interface Commands {
  // spec: `bleed` sets the margin the editor grew a standalone frame's iframe by (CANVAS-EDIT-001),
  // and `anchor` scrolls to a `#anchor` the stage followed (CANVAS-EDIT-006).
  // `scroll` scrolls the document by that many px: an HTML tab's page scrolls under the editor's
  // wheel (HTML-VIEW-002).
  'uo:view': {
    outline?: boolean;
    cursor?: string | null;
    bleed?: number;
    anchor?: string;
    scroll?: { dx: number; dy: number };
    interact?: boolean;
  };
  // Sent once per asset per iframe so `uo:render` carries tiny sentinels instead of base64 blobs.
  'uo:asset': {
    id: string;
    sentinel: string;
    mime: string;
    /** The bytes, for an asset the loaded document doesn't inline (an iframe-local Blob URL). */
    bytes?: Uint8Array;
    /** The `data:` URL the loaded document inlines the asset as, kept as its URL. */
    url?: string;
  };
  // Sent once per iframe when the frame's app/Google `@font-face` rules change.
  'uo:gfonts': { css: string };
  // spec: a value for the page's `usual.links` (HTML-DATA-002): the answer to a `get`, or a
  // watch's new value.
  'uo:links-value': { id: number; value?: unknown; error?: { code: string; message: string } };
  // spec: the editor's end of `usual.links` started again (its tab shows again): the runtime
  // asks again for what is open.
  'uo:links-again': None;
}

/** Messages from the runtime, with no reply. */
export interface Events {
  /** Operations to apply (CANVAS-EDIT-004), with their join key (CANVAS-EDIT-045). */
  'uo:commit': { ops: FrameOp[]; basis: number; join: string | null; discrete: boolean };
  'uo:frame-updated': None;
  // spec: `up` marks a key's release (Space pans while held), and `repeat` a held key.
  'uo:key': { key: string; code: string; modifiers: Modifiers; up?: boolean; repeat?: boolean };
  'uo:wheel': { dx: number; dy: number; x: number; y: number; modifiers: Modifiers };
  'uo:text-state': {
    element: string;
    commands: Record<FormatCommand, boolean>;
    style: Partial<Record<TextField, string>>;
  };
  // spec: a right-click's point comes along, so the editor opens its menu there, and a click's
  // outside the text, so the editor picks what it hit (CANVAS-EDIT-026).
  'uo:edit-ended': {
    reason: 'outside' | 'escape' | 'context' | 'locked' | 'editor' | 'changed';
    x?: number;
    y?: number;
  };
  'uo:esc': None;
  'uo:follow': { href: string };
  // spec: the margin a standalone shape frame's strokes need past its box (CANVAS-EDIT-001).
  'uo:bleed': { px: number };
  // spec: the runtime's document goes (pagehide): the editor loads the frame again.
  'uo:unload': None;
  // spec: the page's `usual.links` asks for a reference's value once, watches it, or stops
  // watching (HTML-DATA-002). `id` is the runtime's own, per document.
  'uo:links-ask': { op: 'get' | 'watch' | 'unwatch'; id: number; reference?: string };
}

export type RequestType = keyof Requests;
export type Send<K extends RequestType> = Requests[K]['send'];
export type Reply<K extends RequestType> = Requests[K]['reply'];

export type ReqId = number;

/** What the editor posts down the port. */
export type EditorMessage =
  | { [K in RequestType]: { type: K; reqId: ReqId } & Send<K> }[RequestType]
  | { [K in keyof Commands]: { type: K } & Commands[K] }[keyof Commands];

/** What the runtime posts up the port. */
export type RuntimeMessage =
  | { [K in RequestType]: { type: `${K}-result`; reqId: ReqId; result: Reply<K> } }[RequestType]
  | { [K in keyof Events]: { type: K } & Events[K] }[keyof Events];

export type EventType = keyof Events;
export type EventOf<K extends EventType> = { type: K } & Events[K];

/**
 * The handshake: `uo:ready` goes to the window carrying the runtime's port, and `uo:port` is the
 * editor's first message on it.
 */
export interface ReadyMessage {
  type: 'uo:ready';
}
export interface PortMessage {
  type: 'uo:port';
  // spec: the port also names the frame, so the runtime's operations and join keys name it.
  frame: string;
  unmarked: Unmarked[];
  basis: number;
  // spec: a standalone shape frame is one target until entered, and bleeds (CANVAS-EDIT-001, -006).
  standalone?: boolean;
}

/** How long the editor waits for a reply (CANVAS-EDIT-002). */
export const REPLY_TIMEOUT = 2000;
export const SNAPSHOT_TIMEOUT = 15000;
