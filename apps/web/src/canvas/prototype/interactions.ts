// The interaction parser (CANVAS-PROTO-001 to -006), a port of the engine's
// (crates/canvas/src/prototypes/model.rs). The same parser runs in the player's screens (its
// source is put into the frame runtime) and in the player, which parses again whatever a screen
// posts. `interactionParser` holds every helper inside it so its source can be sent as is.

// oxlint-disable unicorn/consistent-function-scoping -- `interactionParser` holds its helpers, as
// its source is sent as is.

export type Trigger = 'click' | 'hover' | 'press' | 'delay' | 'key';
export type ActionKind =
  'navigate' | 'back' | 'overlay' | 'swap-overlay' | 'close-overlay' | 'scroll-to' | 'url';
export type Transition =
  | 'instant'
  | 'dissolve'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'slide-down'
  | 'push-left'
  | 'push-right';
export type Position =
  | 'center'
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'anchor';

export type Overlay = {
  position: Position;
  offset: { x: number; y: number };
  closeOutside: boolean;
  backdrop: boolean;
};

/** One interaction as reads give it (`canvas.interactions`). */
export type Interaction = {
  id: string | undefined;
  trigger: Trigger;
  delay?: number;
  key?: string;
  action: ActionKind;
  target?: string;
  transition: Transition;
  duration: number;
  overlay?: Overlay;
};

/** One entry's raw settings, attribute or JSON form alike. */
export type RawEntry = {
  id?: unknown;
  on?: unknown;
  action?: unknown;
  transition?: unknown;
  duration?: unknown;
  position?: unknown;
  offset?: unknown;
  closeOutside?: unknown;
  backdrop?: unknown;
};

export const TRANSITIONS: readonly Transition[] = [
  'instant',
  'dissolve',
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'push-left',
  'push-right',
];

export const POSITIONS: readonly Position[] = [
  'center',
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
  'anchor',
];

export const DEFAULT_DURATION = 300;

/** Self-contained: the frame runtime embeds its source. */
export function interactionParser() {
  const MAX_INTERACTIONS = 20;
  const MAX_DELAY = 600_000;
  const DEFAULT = 300;
  const MAX_DURATION = 5000;
  const MAX_OFFSET = 10_000;
  const transitions = [
    'instant',
    'dissolve',
    'slide-left',
    'slide-right',
    'slide-up',
    'slide-down',
    'push-left',
    'push-right',
  ];
  const positions = [
    'center',
    'top-left',
    'top-center',
    'top-right',
    'bottom-left',
    'bottom-center',
    'bottom-right',
    'anchor',
  ];
  const count = (s: string) => [...s].length;
  const isId = (value: string) => /^[A-Za-z0-9_-]{1,64}$/.test(value);
  const digits = (value: string) => /^[0-9]{1,7}$/.test(value);

  function isWebUrl(value: string): boolean {
    if (value === '' || count(value) > 2000) return false;
    const lower = value.slice(0, 8).toLowerCase();
    let rest: string;
    if (lower.startsWith('https://')) rest = value.slice(8);
    else if (lower.startsWith('http://')) rest = value.slice(7);
    else return false;
    const end = rest.search(/[/?#]/);
    let host = end < 0 ? rest : rest.slice(0, end);
    const at = host.lastIndexOf('@');
    if (at >= 0) host = host.slice(at + 1);
    // oxlint-disable-next-line no-control-regex -- control characters are what it refuses
    return host !== '' && !host.startsWith(':') && !/[\s\u0000-\u001f\u007f-\u009f\\]/u.test(value);
  }

  function text(value: unknown): string | undefined {
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return undefined;
  }

  function flag(value: unknown): boolean | undefined {
    if (typeof value === 'boolean') return value;
    const t = text(value);
    if (t === '' || t === 'true') return true;
    if (t === 'false') return false;
    return undefined;
  }

  function coordinate(value: unknown): number | undefined {
    let n: number;
    if (typeof value === 'number') n = value;
    else if (typeof value === 'string' && value.trim() !== '') {
      const t = value.trim();
      if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return undefined;
      n = Number(t);
    } else return undefined;
    if (!Number.isFinite(n)) return undefined;
    const clamped = Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, n));
    return Math.floor(clamped + 0.5);
  }

  function offsetOf(value: unknown): { x: number; y: number } | undefined {
    let pair: unknown[];
    if (Array.isArray(value)) pair = value;
    else if (value && typeof value === 'object') {
      const o = value as Record<string, unknown>;
      pair = [o['x'] ?? null, o['y'] ?? null];
    } else if (typeof value === 'string') pair = value.split(',');
    else return undefined;
    if (pair.length !== 2) return undefined;
    const x = coordinate(pair[0]);
    const y = coordinate(pair[1]);
    return x === undefined || y === undefined ? undefined : { x, y };
  }

  /** Reads one entry, or `undefined` when it cannot be used (CANVAS-PROTO-006). */
  function readEntry(raw: RawEntry): Interaction | undefined {
    const trigger = text(raw.on);
    const action = text(raw.action);
    if (!trigger || !action) return undefined;
    const out: Interaction = {
      id: undefined,
      trigger: 'click',
      action: 'back',
      transition: 'instant',
      duration: DEFAULT,
    };
    if (trigger === 'click' || trigger === 'hover' || trigger === 'press') out.trigger = trigger;
    else if (trigger.startsWith('delay:')) {
      const ms = trigger.slice(6);
      if (!digits(ms)) return undefined;
      out.trigger = 'delay';
      out.delay = Math.min(Number(ms), MAX_DELAY);
    } else if (trigger.startsWith('key:')) {
      const key = trigger.slice(4);
      const n = count(key);
      if (n === 0 || n > 32 || /[\n\r]/.test(key)) return undefined;
      out.trigger = 'key';
      out.key = key === 'Space' ? ' ' : key;
    } else return undefined;

    if (action === 'back' || action === 'close-overlay') out.action = action;
    else {
      const colon = action.indexOf(':');
      if (colon < 0) return undefined;
      const name = action.slice(0, colon);
      const target = action.slice(colon + 1);
      if (name === 'navigate' || name === 'overlay' || name === 'swap-overlay') {
        if (!isId(target)) return undefined;
        out.action = name;
        out.target = target;
      } else if (name === 'scroll-to') {
        const selector = target.trim();
        const n = count(target);
        if (n === 0 || n > 300 || selector === '' || /[\n\r]/.test(target)) return undefined;
        out.action = 'scroll-to';
        out.target = selector;
      } else if (name === 'url') {
        const url = target.trim();
        if (count(target) > 2000 || !isWebUrl(url)) return undefined;
        out.action = 'url';
        out.target = url;
      } else return undefined;
    }

    const transition = text(raw.transition);
    if (transition !== undefined && transitions.includes(transition))
      out.transition = transition as Transition;
    const duration = text(raw.duration);
    if (duration !== undefined && digits(duration))
      out.duration = Math.min(Number(duration), MAX_DURATION);

    if (out.action === 'overlay' || out.action === 'swap-overlay') {
      const named = text(raw.position);
      const position = (
        named !== undefined && positions.includes(named) ? named : 'center'
      ) as Position;
      const overlay: Overlay = {
        position,
        offset: { x: 0, y: 0 },
        closeOutside: true,
        backdrop: position === 'center',
      };
      if (position === 'anchor') {
        const offset = raw.offset === undefined ? undefined : offsetOf(raw.offset);
        if (offset) overlay.offset = offset;
      }
      const close = flag(raw.closeOutside);
      if (close !== undefined) overlay.closeOutside = close;
      const backdrop = flag(raw.backdrop);
      if (backdrop !== undefined) overlay.backdrop = backdrop;
      out.overlay = overlay;
    }
    const id = text(raw.id);
    if (id !== undefined && isId(id)) out.id = id;
    return out;
  }

  /**
   * An element's interactions from its attributes: the attribute form first, then the JSON
   * entries, at most 20. A repeated id reads as none.
   */
  function parseInteractions(get: (name: string) => string | null | undefined): Interaction[] {
    const list: Interaction[] = [];
    const attr = (name: string) => get(name) ?? undefined;
    if (attr('data-uo-on') !== undefined || attr('data-uo-action') !== undefined) {
      const one = readEntry({
        id: attr('data-uo-interaction-id'),
        on: attr('data-uo-on'),
        action: attr('data-uo-action'),
        transition: attr('data-uo-transition'),
        duration: attr('data-uo-duration'),
        position: attr('data-uo-overlay-position'),
        offset: attr('data-uo-overlay-offset'),
        closeOutside: attr('data-uo-overlay-close-outside'),
        backdrop: attr('data-uo-overlay-backdrop'),
      });
      if (one) list.push(one);
    }
    const json = attr('data-uo-interactions');
    if (json !== undefined) {
      let entries: unknown[] = [];
      try {
        const value: unknown = JSON.parse(json);
        if (Array.isArray(value)) entries = value;
        else if (value && typeof value === 'object') entries = [value];
      } catch {
        entries = [];
      }
      for (const entry of entries) {
        if (list.length >= MAX_INTERACTIONS) break;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const one = readEntry(entry as RawEntry);
        if (one) list.push(one);
      }
    }
    const seen = new Set<string>();
    for (const interaction of list) {
      if (interaction.id === undefined) continue;
      if (seen.has(interaction.id)) interaction.id = undefined;
      else seen.add(interaction.id);
    }
    return list;
  }

  /** The interaction as an entry `readEntry` reads back the same. */
  function entryOf(interaction: Interaction): RawEntry {
    const on =
      interaction.trigger === 'delay'
        ? `delay:${interaction.delay ?? 0}`
        : interaction.trigger === 'key'
          ? `key:${interaction.key === ' ' ? 'Space' : (interaction.key ?? '')}`
          : interaction.trigger;
    const action =
      interaction.action === 'back' || interaction.action === 'close-overlay'
        ? interaction.action
        : `${interaction.action}:${interaction.target ?? ''}`;
    const entry: RawEntry = {
      on,
      action,
      transition: interaction.transition,
      duration: interaction.duration,
    };
    if (interaction.id !== undefined) entry.id = interaction.id;
    if (interaction.overlay) {
      entry.position = interaction.overlay.position;
      entry.offset = interaction.overlay.offset;
      entry.closeOutside = interaction.overlay.closeOutside;
      entry.backdrop = interaction.overlay.backdrop;
    }
    return entry;
  }

  return { readEntry, parseInteractions, entryOf, isWebUrl };
}

export const { readEntry, parseInteractions, entryOf, isWebUrl } = interactionParser();

/** Does an action open a frame as an overlay? */
export const opensOverlay = (action: ActionKind) =>
  action === 'overlay' || action === 'swap-overlay';

/** Does an action's target name a frame? */
export const targetsFrame = (action: ActionKind) => action === 'navigate' || opensOverlay(action);
