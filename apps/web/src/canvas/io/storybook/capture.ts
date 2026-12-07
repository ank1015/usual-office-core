// Driving a Storybook build in its hidden, sandboxed frame (CANVAS-IO-018): the build talks to
// the app through Storybook's own channel (`storybook-channel` messages) as its manager would.
// The app selects a story, waits until it is rendered, asks the frame's agent for the capture,
// and renders each variant value once by updating the story's args.

import { type Folder, frameDocument } from './frame.ts';

export type Capture = {
  html: string;
  css: string;
  /** Custom properties the CSS uses, resolved in light and in dark. */
  light: Record<string, string>;
  dark: Record<string, string>;
};

/** A story's arg types and args, as Storybook prepares it. */
export type Prepared = {
  argTypes: Record<string, ArgType>;
  args: Record<string, unknown>;
};

export type ArgType = {
  name?: string;
  type?: { name?: string; value?: unknown };
  options?: unknown;
  control?: { type?: string } | string | false;
};

const KEY = 'storybook-channel';
/** How long a story may take to render before it is captured anyway. */
const RENDER_WAIT = 8000;

type ChannelEvent = { type: string; args: unknown[] };

function channelEvent(data: unknown): ChannelEvent | undefined {
  let value = data;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  const message = value as { key?: unknown; event?: { type?: unknown; args?: unknown } } | null;
  if (message?.key !== KEY || typeof message.event?.type !== 'string') return undefined;
  return {
    type: message.event.type,
    args: Array.isArray(message.event.args) ? message.event.args : [],
  };
}

export class StoryFrame {
  readonly #iframe: HTMLIFrameElement;
  readonly #listeners = new Set<(e: MessageEvent) => void>();
  readonly #onMessage = (e: MessageEvent) => {
    if (e.source !== this.#iframe.contentWindow) return;
    for (const listener of this.#listeners) listener(e);
  };
  #captures = 0;

  private constructor(iframe: HTMLIFrameElement) {
    this.#iframe = iframe;
    addEventListener('message', this.#onMessage);
  }

  /**
   * Loads the build hidden and waits until its preview has read the story index; `stories` are
   * the stories files it needs (all when not given).
   */
  static async open(folder: Folder, stories?: readonly string[]): Promise<StoryFrame> {
    const html = await frameDocument(folder, stories);
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.cssText =
      'position:fixed;left:-10000px;top:0;width:1024px;height:768px;border:0;visibility:hidden';
    const frame = new StoryFrame(iframe);
    const ready = frame.#next(
      (e) =>
        [
          'setIndex',
          'setStories',
          'storyMissing',
          'storyIndexInvalidated',
          'channelCreated',
        ].includes(e.type),
      RENDER_WAIT,
    );
    iframe.srcdoc = html;
    document.body.append(iframe);
    await ready;
    return frame;
  }

  /** Resolves with the first channel event that `test` takes, or undefined after `ms`. */
  #next(test: (e: ChannelEvent) => boolean, ms: number): Promise<ChannelEvent | undefined> {
    return new Promise((resolve) => {
      const done = (e: ChannelEvent | undefined) => {
        clearTimeout(timer);
        this.#listeners.delete(listener);
        resolve(e);
      };
      const listener = (m: MessageEvent) => {
        const e = channelEvent(m.data);
        if (e && test(e)) done(e);
      };
      const timer = setTimeout(() => done(undefined), ms);
      this.#listeners.add(listener);
    });
  }

  #emit(type: string, ...args: unknown[]) {
    this.#iframe.contentWindow?.postMessage(
      JSON.stringify({ key: KEY, event: { type, args, from: 'manager' } }),
      '*',
    );
  }

  #rendered(story: string) {
    return this.#next(
      (e) =>
        (e.type === 'storyRendered' && (e.args[0] === story || e.args.length === 0)) ||
        e.type === 'storyErrored' ||
        e.type === 'storyThrewException' ||
        e.type === 'storyMissing',
      RENDER_WAIT,
    );
  }

  /** Shows a story; resolves with its arg types and args once it is rendered. */
  async select(story: string): Promise<Prepared> {
    let prepared: Prepared = { argTypes: {}, args: {} };
    const preparing = this.#next((e) => e.type === 'storyPrepared', RENDER_WAIT).then((e) => {
      const p = e?.args[0] as Partial<Prepared> | undefined;
      if (p) prepared = { argTypes: p.argTypes ?? {}, args: p.args ?? {} };
    });
    const rendered = this.#rendered(story);
    this.#emit('setCurrentStory', { storyId: story, viewMode: 'story' });
    await rendered;
    await Promise.race([preparing, Promise.resolve()]);
    return prepared;
  }

  /** Renders the shown story with these args changed. */
  async update(story: string, args: Record<string, unknown>): Promise<void> {
    const rendered = this.#rendered(story);
    this.#emit('updateStoryArgs', { storyId: story, updatedArgs: args });
    await rendered;
  }

  /** Renders the shown story with its first args again. */
  async reset(story: string): Promise<void> {
    const rendered = this.#rendered(story);
    this.#emit('resetStoryArgs', { storyId: story });
    await rendered;
  }

  /** The agent's capture of what the frame shows now. */
  capture(): Promise<Capture> {
    const id = ++this.#captures;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#listeners.delete(listener);
        reject(new Error('The story did not answer.'));
      }, RENDER_WAIT);
      const listener = (m: MessageEvent) => {
        const d = m.data as (Capture & { type?: unknown; id?: unknown }) | null;
        if (!d || d.type !== 'uo:sb-captured' || d.id !== id) return;
        clearTimeout(timer);
        this.#listeners.delete(listener);
        resolve({ html: d.html, css: d.css, light: d.light ?? {}, dark: d.dark ?? {} });
      };
      this.#listeners.add(listener);
      this.#iframe.contentWindow?.postMessage({ type: 'uo:sb-capture', id }, '*');
    });
  }

  close() {
    removeEventListener('message', this.#onMessage);
    this.#listeners.clear();
    this.#iframe.remove();
  }
}

/** The values each variant prop renders: options of 2 to 12 values, and booleans. */
export function variantValues(argType: ArgType): string[] | undefined {
  const type = argType.type?.name;
  const control =
    typeof argType.control === 'object' && argType.control ? argType.control.type : argType.control;
  if (type === 'boolean' || control === 'boolean') return ['false', 'true'];
  const options = Array.isArray(argType.options)
    ? argType.options
    : type === 'enum' && Array.isArray(argType.type?.value)
      ? argType.type.value
      : undefined;
  if (!options) return undefined;
  const values = [...new Set(options.map(String))];
  return values.length >= 2 && values.length <= 12 ? values : undefined;
}

/** Whether an arg is a string shown as text (a text prop). */
export function isTextArg(argType: ArgType, value: unknown): value is string {
  const type = argType.type?.name;
  const control =
    typeof argType.control === 'object' && argType.control ? argType.control.type : argType.control;
  return (
    (type === 'string' || control === 'text') && typeof value === 'string' && value.trim() !== ''
  );
}
