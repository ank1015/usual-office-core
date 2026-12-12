// `<usual-office-workbook>`: the editor in Shadow DOM, so the page's styles and the editor's do
// not meet. Attributes are the options a page writes; `file` and `extensions` are properties.
// It fires `ready` (the `Opened` as `detail`), `error`, `change` and `selection`.

import type { EditorChrome, EditorMode, Extension } from '@usual-office/editor';

import { mount } from './mount.tsx';
import type { EmbedEditor, EmbedOptions, Storage } from './options.ts';

const ATTRIBUTES = [
  'src',
  'name',
  'book',
  'storage',
  'mode',
  'ribbon',
  'header',
  'tab-bar',
  'file-menu',
  'status-bar',
  'author-id',
  'author-name',
  'assets-url',
] as const;

export class UsualOfficeWorkbook extends HTMLElement {
  static readonly observedAttributes = ATTRIBUTES;

  #editor: EmbedEditor | undefined;
  #file: EmbedOptions['file'];
  #extensions: readonly Extension[] | undefined;
  #pending = false;

  /** The editor's handle, once the element is in the page. */
  get editor(): EmbedEditor | undefined {
    return this.#editor;
  }

  /** The file to open, instead of `src`. */
  get file(): EmbedOptions['file'] {
    return this.#file;
  }
  set file(file: EmbedOptions['file']) {
    this.#file = file;
    this.#restart();
  }

  get extensions(): readonly Extension[] | undefined {
    return this.#extensions;
  }
  set extensions(extensions: readonly Extension[] | undefined) {
    this.#extensions = extensions;
    this.#restart();
  }

  connectedCallback(): void {
    this.#restart();
  }

  disconnectedCallback(): void {
    this.#editor?.destroy();
    this.#editor = undefined;
  }

  attributeChangedCallback(): void {
    this.#restart();
  }

  /** Once properties and attributes set together have all been set. */
  #restart() {
    if (this.#pending) return;
    this.#pending = true;
    queueMicrotask(() => {
      this.#pending = false;
      if (!this.isConnected) return;
      this.#editor?.destroy();
      this.#start();
    });
  }

  #start() {
    const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    shadow.replaceChildren();
    const container = document.createElement('div');
    container.className = 'uo-embed-root';
    shadow.append(container);
    const editor = mount(container, {
      ...this.#options(),
      onChange: (detail) => this.dispatchEvent(new CustomEvent('change', { detail })),
      onSelection: (detail) => this.dispatchEvent(new CustomEvent('selection', { detail })),
    });
    this.#editor = editor;
    editor.ready.then(
      (detail) => {
        if (this.#editor === editor) this.dispatchEvent(new CustomEvent('ready', { detail }));
      },
      (error: unknown) => {
        if (this.#editor === editor)
          this.dispatchEvent(new CustomEvent('error', { detail: error }));
      },
    );
  }

  #options(): EmbedOptions {
    const get = (name: (typeof ATTRIBUTES)[number]) => this.getAttribute(name) ?? undefined;
    const off = (name: (typeof ATTRIBUTES)[number]) => get(name) === 'false';
    const chrome: EditorChrome = {};
    const ribbon = get('ribbon');
    if (ribbon === 'full' || ribbon === 'collapsed' || ribbon === 'none') chrome.ribbon = ribbon;
    if (off('header')) chrome.header = false;
    if (off('tab-bar')) chrome.tabBar = false;
    if (off('file-menu')) chrome.fileMenu = false;
    if (off('status-bar')) chrome.statusBar = false;
    const file = this.#file ?? get('src');
    const name = get('name');
    const book = get('book');
    const storage = get('storage');
    const authorName = get('author-name');
    const authorId = get('author-id');
    const assetsUrl = get('assets-url');
    const mode = get('mode');
    return {
      ...(file !== undefined && { file }),
      ...(name !== undefined && { name }),
      ...(book !== undefined && { book }),
      ...((storage === 'memory' || storage === 'indexeddb') && { storage: storage as Storage }),
      ...(authorName !== undefined && {
        author: { name: authorName, ...(authorId !== undefined && { id: authorId }) },
      }),
      ...(assetsUrl !== undefined && { assetsUrl }),
      ...(mode !== undefined && { mode: mode as EditorMode }),
      chrome,
      ...(this.#extensions && { extensions: this.#extensions }),
    };
  }
}

/** Defines `<usual-office-workbook>` (once). */
export function defineElement(name = 'usual-office-workbook'): void {
  if (!customElements.get(name)) customElements.define(name, class extends UsualOfficeWorkbook {});
}
