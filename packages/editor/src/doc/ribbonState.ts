// What a document's Home ribbon is given (`DocRibbon.tsx`): the selection's state, as the editor
// reads it from the engine, and what each control does, which the editor makes operations of.
// The ribbon keeps no state of the document's own. Its shapes are the engine's
// (`@usual-office/core`, generated from Rust).

import type {
  DocStyle,
  NumberingFormat,
  ParagraphAlign,
  ParagraphList,
  TextScript,
} from '@usual-office/core/docs';

import type { CaseChoice } from './changeCase.ts';

export type Align = ParagraphAlign;

export type Script = TextScript;

/** A bulleted or numbered list, as a paragraph's `list` gives it, without its level. */
export type ListState =
  | Omit<Extract<ParagraphList, { kind: 'bullet' }>, 'level'>
  | Omit<Extract<ParagraphList, { kind: 'number' }>, 'level'>;

/** A style's look, as `LocalDocument.docStyles()` gives it: what the gallery draws it with. */
export type StyleLook = Pick<
  DocStyle,
  'displayName' | 'name' | 'font' | 'size' | 'color' | 'bold' | 'italic' | 'letterSpacing'
>;

/**
 * The selection's state. A value `undefined` is mixed: the selection has more than one (the
 * box is blank, the button not pressed). A mark is `true` when all of the selection has it.
 */
export type DocRibbonState = {
  canUndo: boolean;
  canRedo: boolean;
  /** Whether text is selected, to cut or copy. */
  canCopy: boolean;
  /** The font's name, as the selection shows it (its own, or its style's). */
  font: string | undefined;
  /** Points. */
  size: number | undefined;
  color: string | undefined;
  bold: boolean | undefined;
  italic: boolean | undefined;
  underline: boolean | undefined;
  strike: boolean | undefined;
  /** `null` when none of it is sub- or superscript. */
  script: Script | null | undefined;
  align: Align | undefined;
  /** `null` when none of the paragraphs is in a list. */
  list: ListState | null | undefined;
  /** The paragraphs' style's name. */
  style: string | undefined;
  /** A multiple of a line (1, 1.15, 2). */
  lineSpacing: number | undefined;
  /** Points. */
  spaceBefore: number | undefined;
  spaceAfter: number | undefined;
  /** The styles the gallery shows, in its order, each with its look. */
  styles: readonly StyleLook[];
  /** Format Painter is waiting for its next selection. */
  painting: boolean;
};

export type PasteMode = 'keep' | 'merge' | 'text' | 'link';

/** What each control does. Each is the editor's: a change through its `apply`. */
export type DocRibbonActions = {
  undo: () => void;
  redo: () => void;
  /** Paste with source formatting, merged formatting, or text only. */
  paste: (how: PasteMode) => void | Promise<void>;
  cut: () => void | Promise<void>;
  copy: () => void | Promise<void>;
  /** A double click keeps the painter active. */
  formatPainter: (continuous?: boolean) => void;
  changeCase: (how: CaseChoice) => void;
  setFont: (font: string) => void;
  setSize: (points: number) => void;
  /** Increase Font Size (1) and Decrease Font Size (-1): each run to its next size. */
  stepSize: (direction: 1 | -1) => void;
  clearFormatting: () => void;
  /** Bold, Italic, Underline and Strikethrough: on, or off when all of the selection has it. */
  toggleMark: (mark: 'bold' | 'italic' | 'underline' | 'strike') => void;
  /** Subscript and Superscript: on, or off when all of the selection has it. */
  toggleScript: (script: Script) => void;
  /** A highlight colour (`#RRGGBB`), or `null` for No Color. */
  setHighlight: (color: string | null) => void;
  /** A font colour (`#RRGGBB`), or `null` for Automatic. */
  setColor: (color: string | null) => void;
  /** Bullets' main part: a bulleted list, or not when the paragraphs are one. */
  toggleBullets: () => void;
  /** A bullet from the Bullet Library, or `null` for None. */
  setBullet: (bullet: string | null) => void;
  toggleNumbering: () => void;
  /** A format from the Numbering Library (`1.`, `a)`), or `null` for None. */
  setNumbering: (format: NumberingFormat | null) => void;
  /** Increase Indent (1) and Decrease Indent (-1). */
  indent: (direction: 1 | -1) => void;
  setAlign: (align: Align) => void;
  setLineSpacing: (lines: number) => void;
  /** Add Space Before Paragraph (`true`) or Remove it. */
  spaceBefore: (add: boolean) => void;
  /** Add Space After Paragraph (`true`) or Remove it. */
  spaceAfter: (add: boolean) => void;
  setStyle: (style: string) => void;
  /** Find: the Find pane (Ctrl+F). */
  find: () => void;
  /** Replace: the Find and Replace dialog (Ctrl+H). */
  replace: () => void;
  /** Select's Select All (Ctrl+A). */
  selectAll: () => void;
};

/** What the text's editor does of them: Find and Replace open what is the tab's. */
export type DocTextActions = Omit<DocRibbonActions, 'find' | 'replace'>;

export type DocRibbonProps = { state: DocRibbonState; actions: DocRibbonActions };
