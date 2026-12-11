import { clipboardLink } from '../dataLinks/clipboard.ts';
import { resolver } from '../dataLinks/resolver.ts';
import { insertLink, updateLinks, currentEntry } from '../dataLinks/commands.ts';
import { showToast } from '../editor/toast.tsx';
import { clearFontMetrics } from './lineMetrics.ts';
// What a document's editor does (`DocEditor.tsx`), apart from drawing it: the selection kept as
// places in the text, each thing done to the text made operations (`edits.ts`) and applied
// through the editor's `apply`, the clipboard, a keyboard composing, others' changes, and the
// pages laid out from where the browser put each line (`layout.ts`). One per document drawn;
// the component gives it what it draws with (`update`) and the DOM it drew (`attach`).

import { cutThreads, pastedAnchors, type CutThreads } from './review/cut.ts';
import { autoCorrect } from './autoCorrect.ts';
import { rangeAfter } from './review/anchors.ts';
import { joinedFlow } from './review/flow.ts';
import { positionDrawings } from './picture/DrawingFlow.tsx';
import { newComment, toggleTracking } from './review/actions.ts';
import { suggestEdit, nextUndeleted } from './review/suggest.ts';
import type { Indent } from './ruler.ts';

import {
  AssetStore,
  type Suggestion,
  type Doc,
  type DocPage,
  Document as LocalDocument,
  type MarkChanges,
  type Op,
} from '@usual-office/core';
import type { RefObject } from 'react';

import type { EditorPosition } from '../editor/editorPosition.ts';
import type { Editor, TravelPosition } from '../editor/editor.tsx';
import { insertedSymbols, matchShortcut, type Shortcut } from '../editor/shortcuts.ts';
import { setRibbonTab } from '../editor/ribbon/commands.ts';
import type { EditorInstance } from '../host.tsx';
import { moveParagraphs, moveRows, splitTable } from './shortcutEdits.ts';
import { applyPreset, clearParagraphFormatting, formatParagraphs } from './paragraphCommands.ts';
import { openApplyStyles, openStyles } from './StylePane.tsx';
import { openFontDialog } from './ShortcutDialogs.tsx';
import { googleFontsLoaded, requestGoogleFonts } from '../fonts/googleFonts.ts';
import {
  type ClipboardContents,
  destinationFormatting,
  documentFragment,
  type Fragment,
  fromDataTransfer,
  htmlFragment,
  mergeBlockFormatting,
  paste,
  readClipboard,
  textFragment,
  textOfRuns,
} from './clipboard.ts';
import { changeCase, wordSelection } from './changeCase.ts';
import type { DocFinder, DocState, DocView } from './docState.ts';
import {
  columnLine,
  domOf,
  tabbedLineEdge,
  measureLines,
  piecesById,
  placeAtPoint,
  pageSelection,
  readSelection,
  selectionOfRange,
  writeSelection,
} from './dom.ts';
import {
  autoList,
  backspace,
  clearFormatting,
  clearCharacterFormatting,
  copyFormatting,
  type CopiedFormatting,
  paintFormatting,
  deleteForward,
  deleteSelection,
  type Edit,
  enter,
  indent,
  type MarkEdit,
  selectionMarks,
  setMarks,
  selectionAfter,
  setAlign,
  setLineSpacing,
  setList,
  setMark,
  setParagraphMeasure,
  setSpace,
  setStyle,
  setCharacterStyle,
  stepSize,
  toggleMark,
  toggleScript,
  typeText,
  withPending,
} from './edits.ts';
import { locateCellParagraphs } from './table/pagination.ts';
import { pageBreakEdit } from './pageBreak.ts';
import {
  clipboardSelection,
  clipboardBlocks,
  sheetRange,
  cutSelection,
  pasteBlocks,
} from './table/clipboard.ts';
import { tableEndOp, withTableEnd } from './table/blocks.ts';
import { cellCaret, cellSelection, selectedTable } from './table/commands.ts';
import { openCellMenu, tableKey } from './table/keys.ts';
import { paragraphLayoutKey } from './parts/Fields.tsx';

import { openBookmark } from './insert/BookmarkDialog.tsx';
import { openEquation } from './insert/Equation.tsx';
import { updateFields } from './parts/ReferenceDialogs.tsx';
import { openDocLink } from './insert/LinkDialog.tsx';
import { isBuiltIn } from '../extensions/registry.ts';
import { marksForTyping } from './insert/linkEdits.ts';
import { PartCommands } from './parts/commands.ts';
import { documentFlow } from './parts/flow.ts';
import { allParagraphs, surfaceAt } from './parts/indexes.ts';
import { layoutSections } from './sectionLayout.ts';
import { sameLayout } from './layout.ts';
import {
  caretAt,
  collapsed,
  DocIndex,
  type DocSelection,
  lengthOf,
  LINE_SEPARATOR,
  marksAt,
  nextWord,
  paragraphStop,
  type Place,
  previousWord,
  samePlace,
  shownParagraph,
  styledParagraph,
  paragraphEdges,
  styleOf,
  type Styles,
  textOf,
} from './model.ts';
import { pixels } from './pages.ts';
import { type PageLayout, pageOf, type PieceAt } from './Piece.tsx';
import {
  editPicture,
  insertPictures,
  pictureSelection,
  pictureLimits,
  selectedPictureEnd,
  type PictureChange,
} from './picture/edits.ts';
import { choosePicture, readPicture } from './picture/files.ts';
import { mouseEditing } from './mouse.ts';
import { dragEdit } from './dragEdit.ts';
import { openPasteSpecial } from './TextMenu.tsx';
import { webBlocks } from './table/webClipboard.ts';
import { clipboardPictures, pastedPictures } from './picture/pasted.ts';

import type { DocTextActions, PasteMode } from './ribbonState.ts';

/** How many times the pages are laid out again in a row, at most, before they settle. */
const MOST_LAYOUTS = 6;

/** What the component draws that this changes. */
export type Host = {
  setLayout: (layout: PageLayout) => void;
  /** While a keyboard composes, what is drawn stays as it was: the browser draws in it. */
  setFrozen: (index: DocIndex | undefined) => void;
  /** Draws a paragraph again from scratch (after a keyboard composed in it). */
  redraw: (paragraph: string) => void;
  /** Lays the pages out again. */
  refresh: () => void;
  /** The editor's view of the document, which this writes the selection and the rest to. */
  docState: DocState;
  /** The editor this document is drawn in. */
  editor: EditorInstance;
};

/** What the component draws with, as it last drew it. */
export type Drawn = {
  author?: () => string;
  editor: Pick<Editor, 'documentId' | 'model' | 'apply' | 'undo' | 'redo' | 'setError' | 'canRedo'>;
  liveIndex: DocIndex | undefined;
  styles: Styles;
  page: DocPage | undefined;
};

/** A paragraph's lines as measured, kept until it changes: lines do not change where they are. */
type Measure = {
  json: string;
  lines: number[];
  starts: Map<number, number | undefined>;
  wrapped?: boolean;
};

export function readDoc(editor: Pick<Editor, 'model' | 'documentId'>): Doc | undefined {
  return withTableEnd(editor.model.editorView().doc);
}

const sameSelection = (a: DocSelection | undefined, b: DocSelection) =>
  a !== undefined && samePlace(a.anchor, b.anchor) && samePlace(a.focus, b.focus);

export class DocController {
  readonly #host: Host;
  #drawn: Drawn | undefined;
  #columnCaret: { place: Place; x: number } | undefined;
  #beforeMarginClick: DocSelection | undefined;
  #root: HTMLDivElement | null = null;
  /** After a change not drawn yet: the model is read for the document, not what is drawn. */
  #stale = false;
  #repeat: (() => void) | undefined;
  #editNumber = 0;
  #typed: { group: string; text: string } | undefined;
  #composing: { selection: DocSelection; paragraph: string } | undefined;
  /** The undo group typing goes in: a word at a time (DOCS-EDIT-005). */
  #typing: { id: string; time: number; mode: DocView['mode']; caret: Place } | undefined;
  #consecutive: { mark: Suggestion; caret: Place; kind: 'insert' | 'delete' } | undefined;
  #cut: CutThreads | undefined;
  #clipboardVersion = 0;
  #copiedFormatting: CopiedFormatting | undefined;
  #painter: { format: CopiedFormatting; continuous: boolean } | undefined;
  /** Asked to show the caret, after a change or a move by the keys. */
  #reveal = false;
  /**
   * The DOM's selection to be put back where it is kept, at the next drawing: after a change,
   * others' changes, or the pieces drawn anew. Not else: the keys and the mouse move it, and
   * it is read from there.
   */
  #restore = false;
  #laidOut: PageLayout | undefined;
  readonly #measures = new Map<string, Measure>();
  readonly #unrequestedFaces = new Set<FontFace>();
  #wrappedPages = new Set<number>();
  #layouts = 0;
  #markup: string | undefined;
  #textWidth: string | undefined;
  readonly actions: DocTextActions;
  readonly #docState: DocState;

  #pendingAt(at: DocSelection): MarkChanges | undefined {
    const { pending } = this.#docState.view();
    return pending !== undefined && samePlace(pending.place, at.focus) ? pending.marks : undefined;
  }

  #keptSelection() {
    return this.#docState.view().selection;
  }

  constructor(host: Host) {
    this.#host = host;
    this.#docState = host.docState;
    const actions = this.#actions();
    // Each gives the keyboard back to the text after it, as Word's ribbon does.
    const wrapped: Record<string, unknown> = {};
    for (const key of Object.keys(actions) as (keyof DocTextActions)[]) {
      wrapped[key] = (...args: unknown[]) => {
        const before = this.#editNumber,
          pending = this.#docState.view().pending;
        const result = (actions[key] as (...a: unknown[]) => void | Promise<void>)(...args);
        if (
          this.#editNumber !== before ||
          (this.#docState.view().pending && pending !== this.#docState.view().pending)
        ) {
          this.#repeat = () => {
            (wrapped[key] as (...a: unknown[]) => void)(...args);
          };
        }
        if (key !== 'paste') this.focusText();
        return result;
      };
    }
    this.actions = wrapped as DocTextActions;
  }

  /** The store the document keeps its pictures' bytes in. */
  #assets(): AssetStore {
    return this.#editor?.model.assetStore ?? new AssetStore();
  }
  get #editor(): Drawn['editor'] | undefined {
    return this.#drawn?.editor;
  }

  /** What was drawn, after each drawing. */
  update(drawn: Drawn) {
    if (drawn.liveIndex !== this.#drawn?.liveIndex) {
      this.#layouts = 0;
      const before = this.#drawn?.liveIndex;
      const after = drawn.liveIndex;
      const at = this.#keptSelection();
      if (
        before &&
        after &&
        at &&
        drawn.editor.documentId === this.#docState.view().documentId &&
        !surfaceAt(after, at.focus.paragraph) &&
        (!after.has(at.anchor.paragraph) || !after.has(at.focus.paragraph))
      ) {
        const next = {
          anchor: after.clamp(at.anchor, before),
          focus: after.clamp(at.focus, before),
        };
        this.#keep(next, true);
        if (this.#composing) this.#composing.selection = next;
      }
      this.#clipboardVersion++;
      for (const id of this.#measures.keys()) {
        if (!drawn.liveIndex?.has(id) && !surfaceAt(drawn.liveIndex, id)) this.#measures.delete(id);
      }
    }
    this.#drawn = drawn;
    this.#stale = false;
  }

  /** The document as it is now. */
  #body(): DocIndex | undefined {
    if (!this.#stale) return this.#drawn?.liveIndex;
    const editor = this.#editor;
    const read = editor === undefined ? undefined : readDoc(editor);
    return read === undefined ? undefined : new DocIndex(read);
  }

  #current(): DocIndex | undefined {
    const body = this.#body();
    return surfaceAt(body, this.#keptSelection()?.focus.paragraph)?.index ?? body;
  }

  /** The selection: the DOM's while it is in the text as drawn, else the one kept. */
  #selection(): DocSelection | undefined {
    const index = this.#current();
    const root = this.#root;
    if (index === undefined) return undefined;
    if (root !== null && !this.#stale && document.activeElement === root) {
      const dom = readSelection(root);
      if (dom !== undefined && index.has(dom.anchor.paragraph) && index.has(dom.focus.paragraph)) {
        // Native selectionchange may coalesce two moves. Record the position seen by each key.
        const kept = this.#keptSelection();
        if ((kept?.cells || kept?.throughMark) && sameSelection(kept, dom)) return kept;
        if (!sameSelection(kept, dom)) this.#keep(dom);
        return dom;
      }
    }
    const kept =
      this.#docState.view().documentId === this.#editor?.documentId
        ? this.#keptSelection()
        : undefined;
    if (kept !== undefined && index.has(kept.anchor.paragraph) && index.has(kept.focus.paragraph)) {
      return { ...kept, anchor: index.clamp(kept.anchor), focus: index.clamp(kept.focus) };
    }
    return caretAt(index.start());
  }

  #keep(next: DocSelection, reveal = false) {
    if (!sameSelection(this.#keptSelection(), next)) {
      this.#typing = undefined;
      this.#consecutive = undefined;
      this.#clipboardVersion++;
      this.#docState.set({ pasteOptions: undefined });
    }
    const { pending } = this.#docState.view();
    this.#docState.set({
      activeThread: undefined,
      activeRevision: undefined,
      selectedLinkedTable: undefined,
      selectedToc: undefined,
      selection: next,
      // Marks chosen at the caret go when it moves away.
      pending:
        pending !== undefined && collapsed(next) && samePlace(pending.place, next.focus)
          ? pending
          : undefined,
    });
    if (reveal) {
      this.#reveal = true;
      this.#restore = true;
    }
  }

  /** Applies a change, the caret after it; false when the editor took none of it. */
  #perform(
    edit: Edit | undefined,
    group?: { id: string; time: number },
    alternative?: { group: string; snapshot?: Uint8Array | undefined },
    afterMarks?: MarkChanges,
    cut?: CutThreads,
    blocks?: ReadonlyMap<string, Place>,
  ): boolean {
    const editor = this.#editor;
    if (editor === undefined || edit === undefined || edit.ops.length === 0) return false;
    if (this.#docState.view().mode === 'Viewing') return false;
    const end = tableEndOp(this.#body()?.doc);
    if (end) edit = { ...edit, ops: [end, ...edit.ops] };
    const from = this.#selection();
    let consecutive: { mark: Suggestion; caret: Place; kind: 'insert' | 'delete' } | undefined;
    if (this.#docState.view().mode === 'Reviewing') {
      try {
        using original = alternative?.snapshot
          ? LocalDocument.fromCheckpointPacked(alternative.snapshot, { assets: this.#assets() })
          : undefined;
        const author = this.#drawn?.author?.() ?? 'You';
        const kind =
          group && !group.id.startsWith('paste:')
            ? 'insert'
            : edit.ops.length === 1 && edit.ops[0]?.type === 'deleteText'
              ? 'delete'
              : undefined;
        const last = this.#consecutive;
        const mark =
          kind &&
          last &&
          last.kind === kind &&
          last.mark.author === author &&
          from &&
          collapsed(from) &&
          samePlace(last.caret, from.focus)
            ? last.mark
            : { id: crypto.randomUUID(), author, time: Date.now() };
        edit = suggestEdit(original ?? editor.model, edit, mark);
        if (kind) consecutive = { mark, kind, caret: edit.selection.focus };
      } catch (error) {
        editor.setError({
          operation: edit.ops[0]?.type ?? 'insertText',
          message: error instanceof Error ? error.message : String(error),
        });
        return false;
      }
    }
    if (cut) {
      using base = alternative?.snapshot
        ? LocalDocument.fromCheckpointPacked(alternative.snapshot, { assets: this.#assets() })
        : undefined;
      edit = {
        ...edit,
        ops: [...edit.ops, ...pastedAnchors(base ?? editor.model, edit, cut, blocks)],
      };
    }
    const draft = this.#docState.view().draft;
    const moved = draft && !alternative && rangeAfter(editor.model, draft, edit.ops);
    if (
      !editor.apply(edit.ops, {
        group: group?.id,
        replaceGroup: alternative?.group,
        selection: from && {
          from: { ...from, marks: this.#pendingAt(from) },
          to: { ...edit.selection, marks: afterMarks },
        },
      })
    )
      return false;
    this.#docState.set({ pasteOptions: undefined });
    this.#repeat = undefined;
    this.#editNumber++;
    this.#stale = true;
    this.#clipboardVersion++;
    this.#typing = undefined;
    this.#keep(edit.selection, true);
    this.#consecutive = consecutive;
    if (afterMarks)
      this.#docState.set({ pending: { place: edit.selection.focus, marks: afterMarks } });
    if (moved) this.#docState.set({ draft: moved });
    return true;
  }

  #on(run: (index: DocIndex, at: DocSelection, documentId: string, styles: Styles) => void) {
    const index = this.#current();
    const at = this.#selection();
    const drawn = this.#drawn;
    if (index === undefined || at === undefined || drawn === undefined) return;
    run(index, at, drawn.editor.documentId, drawn.styles);
  }

  #mark(result: MarkEdit, at: DocSelection) {
    if (this.#docState.view().mode === 'Viewing') return;
    if ('pending' in result)
      this.#docState.set({ pending: { place: at.focus, marks: result.pending } });
    else this.#perform(result.edit);
  }

  #type(text: string, at: DocSelection) {
    const index = this.#current();
    const documentId = this.#editor?.documentId;
    if (index === undefined || documentId === undefined) return;
    const { start, end } = index.ordered(at);
    const paragraph = index.paragraph(start.paragraph);
    if (paragraph === undefined) return;
    const pending = collapsed(at) ? this.#pendingAt(at) : undefined;
    const inherited = marksAt(paragraph, start.at);
    const chosen =
      pending === undefined && inherited.link === undefined
        ? undefined
        : marksForTyping(paragraph, start.at, withPending(inherited, pending));
    const mode = this.#docState.view().mode;
    const group =
      collapsed(at) && this.#typing?.mode === mode && samePlace(this.#typing.caret, start)
        ? this.#typing
        : { id: `type:${crypto.randomUUID()}`, time: Date.now() };
    const edit = typeText(index, at, text, chosen);
    if (edit === undefined) return;
    const input = edit.ops.at(-1);
    const correction =
      start.paragraph === end.paragraph &&
      input?.type === 'insertText' &&
      autoCorrect(paragraph, start, input.text, edit.selection, chosen, mode === 'Editing');
    if (correction && mode === 'Reviewing') edit.ops.push(...correction.ops);
    if (!this.#perform(edit, group)) return;
    const typed = this.#typed?.group === group.id ? this.#typed.text + text : text;
    this.#typed = { group: group.id, text: typed };
    this.#repeat = () => this.#on((_d, selection) => this.#insertSpacing(typed, selection));
    this.#docState.set({ pending: undefined });
    if (correction && mode === 'Editing' && this.#perform(correction)) {
      this.#repeat = () => this.#on((_d, s) => this.#insertSpacing(typed, s));
      return;
    }
    if (!/\s$/.test(text)) {
      this.#typing = {
        ...group,
        mode,
        caret: this.#keptSelection()?.focus ?? edit.selection.focus,
      };
    } else {
      const after = this.#current();
      const list = after === undefined ? undefined : autoList(after, edit.selection.focus);
      if (list !== undefined) this.#perform(list);
    }
  }

  #enter(index: DocIndex, documentId: string, at: DocSelection) {
    const afterPicture = selectedPictureEnd(index, at);
    const selection = afterPicture ? caretAt(afterPicture) : at;
    const edit = enter(index, documentId, selection);
    if (!edit) return;
    const { start, end } = index.ordered(selection);
    const paragraph = index.paragraph(start.paragraph);
    const split = edit.ops.find((op) => op.type === 'splitParagraph');
    let carry: MarkChanges | undefined;
    if (paragraph && split?.paragraph === paragraph.id && end.paragraph === paragraph.id) {
      const marks = withPending(
        marksAt(paragraph, start.at),
        collapsed(selection) ? this.#pendingAt(selection) : undefined,
      );
      // New typing uses the formatting at the split even when differently formatted text follows.
      const { link: _, ...direct } = marks;
      const following = marksAt(paragraph, end.at + 1);
      const cleared = Object.fromEntries(
        Object.keys(following)
          .filter((mark) => !Object.hasOwn(direct, mark))
          .map((mark) => [mark, null]),
      );
      const changes = { ...cleared, ...direct };
      if (Object.keys(changes).length) carry = changes;
    }
    const mode = this.#docState.view().mode;
    const correction =
      paragraph &&
      split &&
      !afterPicture &&
      collapsed(at) &&
      this.#typing &&
      samePlace(this.#typing.caret, start)
        ? autoCorrect(paragraph, start, undefined, edit.selection, undefined, mode === 'Editing')
        : undefined;
    if (correction && mode === 'Reviewing') edit.ops.push(...correction.ops);
    if (this.#perform(edit, undefined, undefined, carry)) {
      if (correction && mode === 'Editing') this.#perform(correction, undefined, undefined, carry);
      this.#repeat = () => this.#on((d, s, id) => this.#enter(d, id, s));
    }
  }

  #insertSpacing(text: string, at: DocSelection) {
    // A keyboard command is one undo step, independent of adjacent typing.
    this.#typing = undefined;
    this.#type(text, at);
  }

  /** A clipboard result belongs to the open document and the selection that requested it. */
  #bookmark(at: DocSelection) {
    const version = this.#clipboardVersion;
    const editor = this.#editor;
    return () => {
      if (
        version !== this.#clipboardVersion ||
        editor?.model !== this.#editor?.model ||
        editor?.documentId !== this.#docState.view().documentId ||
        this.#root === null
      )
        return false;
      return sameSelection(this.#selection(), at);
    };
  }

  async #copy(cut: boolean) {
    const drawn = this.#drawn;
    const index = this.#current();
    const at = this.#selection();
    if (drawn === undefined || index === undefined || at === undefined || collapsed(at)) return;
    const current = this.#bookmark(at);
    const data = clipboardSelection(index, at, drawn.styles);
    const move = cut && cutThreads(index, at, drawn.editor.model.editorView().comments);
    const html = move ? `<div data-review-cut="${move.token}">${data.html}</div>` : data.html;
    const { text } = data;
    try {
      const item = new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      });
      await navigator.clipboard.write([item]);
    } catch {
      // The browser did not copy the text, so a cut must leave it in place.
      return;
    }
    if (cut && current() && this.#perform(cutSelection(index, at))) this.#cut = move || undefined;
  }

  async #insertPictures(files: File[], at = this.#selection(), current?: () => boolean) {
    if (at === undefined) return;
    const valid = current ?? this.#bookmark(at);
    const assets = this.#editor?.model.assetStore;
    if (!assets) return;
    try {
      const pictures = await Promise.all(files.map((file) => readPicture(file, assets)));
      if (!valid()) return;
      const insert = () =>
        this.#on((index, selection, _id, styles) => {
          if (this.#perform(insertPictures(index, selection, styles, pictures)))
            this.#repeat = insert;
        });
      insert();
      this.#root?.focus({ preventScroll: true });
    } catch (error) {
      if (!valid()) return;
      this.#editor?.setError({
        operation: 'insertText',
        message:
          error instanceof Error && !(error instanceof DOMException)
            ? error.message
            : 'This picture can’t be read.',
      });
    }
  }

  readonly pickPicture = () => {
    const at = this.#selection();
    if (at === undefined) return;
    const current = this.#bookmark(at);
    choosePicture((file) => void this.#insertPictures([file], at, current));
  };

  readonly pictureEditing = {
    limits: (place: Place) => {
      const index = this.#current();
      const paragraph = index?.paragraph(place.paragraph);
      const styles = this.#drawn?.styles;
      return index && paragraph && styles
        ? pictureLimits(index, paragraph, styles, place.at)
        : undefined;
    },
    select: (place: Place) => {
      this.#keep(pictureSelection(place));
      this.focusText();
    },
    begin: (place: Place) => {
      const current = this.#bookmark(pictureSelection(place));
      return (change: PictureChange) => {
        if (!current()) return;
        this.#on((index, _at, documentId, styles) =>
          this.#perform(editPicture(index, place, styles, change)),
        );
      };
    },
  };

  async #pasteFromClipboard(how: PasteMode) {
    const at = this.#selection();
    if (at === undefined) return;
    const current = this.#bookmark(at);
    const contents = await readClipboard(false, this.#docState.view().workbook);
    if (contents === undefined || !current()) return;
    if (
      how === 'link' &&
      contents.reference &&
      !clipboardLink(contents.html, this.#docState.view().workbook)
    ) {
      let link = contents.reference;
      // Cells copied from a sheet are anchored now, as Copy Link does (LINK-SHEET-001).
      if ('range' in link.at && link.part)
        try {
          link = await resolver.anchor(link.part, link.at);
        } catch (e) {
          showToast(
            e instanceof Error ? e.message : 'Could not link to the cells.',
            this.#host.editor,
          );
          return;
        }
      const r = await resolver.get(link, this.#editor?.documentId);
      if (current())
        this.#on((index, selection) =>
          this.#perform(
            insertLink(index, selection, {
              link: { ...link, shown: r.shown ?? link.shown },
              checked: Date.now(),
              ...(r.value && { cached: r.value }),
              ...(r.error && { error: r.error }),
            }),
          ),
        );
    } else
      this.#paste(
        contents,
        how === 'link' && !clipboardLink(contents.html, this.#docState.view().workbook)
          ? 'keep'
          : how,
      );
    this.focusText();
  }

  #pasteTransfer(data: DataTransfer, plain = false) {
    this.#paste(
      fromDataTransfer(data, false, this.#docState.view().workbook),
      plain ? 'text' : 'keep',
    );
  }

  #paste({ html, text, pictures }: ClipboardContents, how: PasteMode = 'keep', chip = true) {
    const cut =
      this.#cut && html?.includes(`data-review-cut="${this.#cut.token}"`) ? this.#cut : undefined;
    this.#on((index, at, documentId, styles) => {
      const { start } = index.ordered(at);
      const into = index.paragraph(start.paragraph);
      if (!into || this.#docState.view().mode === 'Viewing') return;
      const current = this.#bookmark(at);
      const { page } = index.doc;
      const blocks =
        (html ? clipboardBlocks(html) : undefined) ??
        (!pictures.length && !html?.includes('<img') && !index.container && how !== 'text'
          ? sheetRange(html, text, page.width - page.margins.left - page.margins.right)
          : undefined);
      const ours = html ? documentFragment(html) : undefined;
      const caretMarks = withPending(marksAt(into, start.at), this.#pendingAt(at));
      const pastingMode = this.#docState.view().mode;
      const suggesting = pastingMode === 'Reviewing';
      const initial = html && !ours ? htmlFragment(html) : [];
      const source =
        ours ??
        (initial.some((p) => p.runs?.length) || text === undefined ? initial : textFragment(text));
      const plain = text ?? (html ? source.map(textOfRuns).join('\n') : undefined);

      const insert = (paragraphs: Fragment['paragraphs']) => {
        if (!current()) return;
        const anchors = cut && blocks ? new Map<string, Place>() : undefined;
        const edit = (mode: PasteMode) => {
          if (mode === 'link') {
            const state = clipboardLink(html, this.#docState.view().workbook);
            return state && insertLink(index, at, state);
          }

          if (blocks && mode !== 'text') {
            return pasteBlocks(
              index,
              at,
              mode === 'keep'
                ? blocks
                : blocks.map((block) => mergeBlockFormatting(block, into, caretMarks)),
              anchors,
            );
          }
          if (mode === 'text' && plain === undefined) return undefined;
          const from = mode === 'text' ? textFragment(plain ?? '') : paragraphs;
          const fragment: Fragment =
            mode === 'keep'
              ? { paragraphs: from, exact: ours !== undefined }
              : {
                  paragraphs: from.map((p) => destinationFormatting(p, into, caretMarks, mode)),
                  exact: true,
                };
          return paste(index, documentId, at, fragment, suggesting);
        };

        const group = { id: `paste:${crypto.randomUUID()}`, time: Date.now() };
        const snapshot =
          (suggesting || cut) && chip ? this.#editor?.model.checkpointPacked() : undefined;
        const initialEdit = edit(how);
        if (
          !initialEdit ||
          !this.#perform(
            initialEdit,
            group,
            undefined,
            undefined,
            cut,
            how !== 'text' ? anchors : undefined,
          )
        )
          return;
        this.focusText();
        const pasted = this.#keptSelection();
        if (!chip || !pasted) return;
        this.#docState.set({
          pasteOptions: {
            at: pasted.focus,
            hasText: Boolean(plain),
            hasLink: !!clipboardLink(html, this.#docState.view().workbook),
            mode: how,
            pick: (mode) => {
              if (
                mode === how ||
                !sameSelection(this.#selection(), pasted) ||
                this.#docState.view().mode !== pastingMode
              ) {
                this.#docState.set({ pasteOptions: undefined });
                return;
              }
              if (
                this.#perform(
                  edit(mode),
                  undefined,
                  { group: group.id, snapshot },
                  undefined,
                  cut,
                  mode !== 'text' ? anchors : undefined,
                )
              ) {
                this.focusText();
              }
            },
          },
        });
      };

      if (
        html &&
        !blocks &&
        how !== 'text' &&
        // A link's copy carries its cells as a table too (LINK-SHEET-001): it pastes as the link.
        how !== 'link' &&
        !index.container &&
        /<table[\s>]/i.test(html)
      ) {
        const limit = pictureLimits(index, into, styles, start.at);
        void clipboardPictures(html, pictures, limit, this.#assets())
          .then(({ inline, extra }) => {
            if (!current()) return;
            const richBlocks = webBlocks(html, limit.width, inline);
            if (extra.length)
              richBlocks.push({
                kind: 'paragraph',
                id: crypto.randomUUID(),
                style: 'Normal',
                runs: extra.map((object) => ({ text: '\uFFFC', object })),
              });
            if (this.#perform(pasteBlocks(index, at, richBlocks))) this.focusText();
          })
          .catch((error: unknown) => {
            if (current())
              this.#editor?.setError({ operation: 'insertText', message: String(error) });
          });
        return;
      }
      if (!ours && !blocks && (pictures.length || (html && /<img[\s>]/i.test(html)))) {
        void pastedPictures(
          html,
          text,
          pictures,
          pictureLimits(index, into, styles, start.at),
          this.#assets(),
        )
          .then((paragraphs) => insert(paragraphs.length ? paragraphs : source))
          .catch((error: unknown) => {
            if (current())
              this.#editor?.setError({
                operation: 'insertText',
                message: error instanceof Error ? error.message : 'This picture could not be read.',
              });
          });
      } else insert(source);
    });
  }

  #cancelPainter() {
    this.#painter = undefined;
    this.#docState.set({ painting: false });
  }

  #startPainter(continuous = false) {
    if (this.#painter && !continuous) {
      this.#cancelPainter();
      return;
    }
    this.#on((index, at, _id, styles) => {
      if (this.#docState.view().mode === 'Viewing') return;
      const format = copyFormatting(index, styles, at, this.#pendingAt(at));
      if (!format) return;
      this.#painter = { format, continuous };
      this.#docState.set({ painting: true });
    });
  }

  #paint(pickWord: boolean) {
    const painter = this.#painter;
    if (!painter) return;
    this.#on((index, at, _id, styles) => {
      const target =
        pickWord && collapsed(at) && !at.throughMark ? wordSelection(index, at.focus) : at;
      if (!target || (collapsed(target) && !target.throughMark)) return;
      if (!painter.continuous) this.#cancelPainter();
      this.#mark(paintFormatting(index, styles, target, this.#pendingAt(at), painter.format), at);
    });
  }

  #changeCase(how: Parameters<typeof changeCase>[2]) {
    this.#on((index, at) => {
      const comments =
        this.#docState.view().mode === 'Reviewing'
          ? []
          : (this.#editor?.model.editorView().comments ?? []);
      this.#perform(changeCase(index, at, how, comments));
    });
  }

  #actions(): DocTextActions {
    const marks = (
      make: (index: DocIndex, at: DocSelection, documentId: string, styles: Styles) => MarkEdit,
    ) =>
      this.#on((index, at, documentId, styles) =>
        this.#mark(make(index, at, documentId, styles), at),
      );
    const change = (
      make: (
        index: DocIndex,
        at: DocSelection,
        documentId: string,
        styles: Styles,
      ) => Edit | undefined,
    ) =>
      this.#on((index, at, documentId, styles) =>
        this.#perform(make(index, at, documentId, styles)),
      );
    return {
      undo: () => this.#editor?.undo(),
      redo: () => this.#editor?.redo(),
      paste: (how) => this.#pasteFromClipboard(how),
      formatPainter: (continuous) => this.#startPainter(continuous),
      changeCase: (how) => this.#changeCase(how),
      cut: () => this.#copy(true),
      copy: () => this.#copy(false),
      setFont: (font) =>
        this.#on((index, at, _documentId, styles) => {
          if (this.#docState.view().mode === 'Viewing') return;
          this.#mark(setMark(index, styles, at, this.#pendingAt(at), 'font', font), at);
          requestGoogleFonts([font], true);
        }),
      setSize: (size) =>
        marks((d, at, s, st) => setMark(d, st, at, this.#pendingAt(at), 'size', size)),
      stepSize: (direction) =>
        marks((d, at, s, st) => stepSize(d, st, at, this.#pendingAt(at), direction)),
      clearFormatting: () =>
        this.#on((d, at) => {
          const cleared = clearFormatting(d, at);
          this.#perform(cleared.edit);
          if (cleared.pending !== undefined) {
            this.#docState.set({ pending: { place: at.focus, marks: cleared.pending } });
          }
        }),
      toggleMark: (mark) =>
        marks((d, at, s, st) => toggleMark(d, st, at, this.#pendingAt(at), mark)),
      toggleScript: (script) =>
        marks((d, at, s, st) => toggleScript(d, st, at, this.#pendingAt(at), script)),
      setHighlight: (color) =>
        marks((d, at, s, st) => setMark(d, st, at, this.#pendingAt(at), 'highlight', color)),
      setColor: (color) =>
        marks((d, at, s, st) => setMark(d, st, at, this.#pendingAt(at), 'color', color)),
      toggleBullets: () => change((d, at, s, st) => setList(d, st, at, 'bullet', { toggle: true })),
      setBullet: (bullet) => change((d, at, s, st) => setList(d, st, at, 'bullet', { bullet })),
      toggleNumbering: () =>
        change((d, at, s, st) => setList(d, st, at, 'number', { toggle: true })),
      setNumbering: (format) => change((d, at, s, st) => setList(d, st, at, 'number', { format })),
      indent: (direction) => change((d, at, s, st) => indent(d, st, at, direction)),
      setAlign: (align) => change((d, at, s, st) => setAlign(d, st, at, align)),
      setLineSpacing: (lines) => change((d, at, s, st) => setLineSpacing(d, st, at, lines)),
      spaceBefore: (add) => change((d, at, s, st) => setSpace(d, st, at, 'spaceBefore', add)),
      spaceAfter: (add) => change((d, at, s, st) => setSpace(d, st, at, 'spaceAfter', add)),
      setStyle: (style) =>
        this.#on((d, at, _id, styles) => {
          if (styles.get(style)?.character) {
            this.#mark(setCharacterStyle(d, styles, at, this.#pendingAt(at), style), at);
          } else this.#perform(setStyle(d, at, style));
        }),
      // Written into the DOM as the keyboard is given back (`focusText`).
      selectAll: () => {
        const index = this.#current();
        const at = this.#selection();
        if (!index || !at) return;
        const grid = index.cells.get(at.focus.paragraph)?.grid;
        const whole =
          grid && index.cells.get(at.anchor.paragraph)?.grid === grid && !selectedTable(index, at);
        this.#keep(
          whole
            ? cellSelection(
                grid.at(0, 0)?.cell,
                grid.at(grid.table.rows.length - 1, grid.table.columns.length - 1)?.cell,
              )
            : { anchor: index.start(), focus: index.end(), throughMark: true },
        );
      },
    };
  }

  /**
   * What finding and replacing does to the document (`FindPane.tsx`, `ReplaceDialog.tsx`),
   * while the keyboard stays where it is: the selection put on a match, shown, and written into
   * the text as the keyboard comes back to it; a change applied; the document as it is now.
   */
  readonly finder: DocFinder = {
    select: (selection, reveal = true) => this.#keep(selection, reveal),
    perform: (edit, repeat) => {
      const changed = this.#perform(edit);
      if (changed && repeat) this.#repeat = repeat;
      return changed;
    },
    current: () => this.#current(),
    // Kept as read, so that the text's last move is not lost as the keyboard leaves it: its
    // `selectionchange` comes after the key that opened the pane.
    selection: () => {
      const at = this.#selection();
      if (at !== undefined && !sameSelection(this.#keptSelection(), at)) this.#keep(at);
      return at;
    },
  };

  readonly parts = new PartCommands(
    () => this.#body(),
    this.finder,
    () => this.focusText(),
    () => this.#host,
  );

  readonly rulerIndent = (name: Indent, value: number) => {
    this.#on((index, at, documentId, styles) => {
      this.#perform(setParagraphMeasure(index, styles, at, name, value));
    });
  };

  /** Gives the keyboard to the text, the selection where it was. */
  readonly focusText = () => {
    const root = this.#root;
    if (root === null) return;
    if (document.activeElement !== root) root.focus({ preventScroll: true });
    const at = this.#keptSelection();
    if (at !== undefined && this.#composing === undefined) writeSelection(root, at);
  };

  /** While drawn, the editor gives the keyboard to the text (`Editor.keyboard`). */
  takeKeyboard(keyboard: RefObject<(() => void) | null>): () => void {
    keyboard.current = this.focusText;
    return () => {
      if (keyboard.current === this.focusText) keyboard.current = null;
    };
  }

  /** Give the text the keyboard at its saved selection, or the start on the first visit. */
  open(documentId: string, position?: EditorPosition): () => void {
    const body = this.#drawn?.liveIndex;
    const saved = position?.saved.text;
    const index = surfaceAt(body, saved?.selection.focus.paragraph)?.index ?? body;
    const selection =
      index &&
      (saved
        ? {
            anchor: index.clamp(saved.selection.anchor),
            focus: index.clamp(saved.selection.focus),
          }
        : caretAt(index.start()));
    this.#docState.set({
      documentId,
      selectedLinkedTable: undefined,
      selectedToc: undefined,
      selection,
      pending: undefined,
      marginPage: saved?.marginPage ?? 1,
      activeThread: undefined,
      activeRevision: undefined,
      draft: undefined,
    });
    this.#typing = undefined;
    this.#consecutive = undefined;
    this.#copiedFormatting = undefined;
    this.#cancelPainter();
    this.#clipboardVersion++;
    this.#root?.focus({ preventScroll: true });
    return () => {
      this.#clipboardVersion++;
      const { selection: at, marginPage } = this.#docState.view();
      if (at) position?.keep({ text: { selection: at, marginPage } });
      this.#docState.set({
        documentId: undefined,
        pasteOptions: undefined,
        painting: false,
        selection: undefined,
        pending: undefined,
        actions: undefined,
        finder: undefined,
        pictureEditing: undefined,
        cropping: false,
        pickPicture: undefined,
        parts: undefined,
        fit: undefined,
      });
    };
  }

  /** Undo and redo put the caret where the change was (DOCS-EDIT-005). */
  readonly travelled = (ops: Op[], saved?: TravelPosition) => {
    const editor = this.#editor;
    if (editor === undefined || ops.length === 0) return;
    this.#docState.set({ pasteOptions: undefined });
    const before = this.#drawn?.liveIndex;
    const read = readDoc(editor);
    const at = this.#keptSelection();
    this.#stale = true;
    this.#typing = undefined;
    this.#consecutive = undefined;
    this.#clipboardVersion++;
    if (before === undefined || read === undefined || at === undefined) return;
    const after = new DocIndex(read);
    const next = saved ?? selectionAfter(allParagraphs(before), allParagraphs(after), ops, at);
    if (!next && !after.has(at.focus.paragraph) && !surfaceAt(after, at.focus.paragraph))
      this.#keep(caretAt(after.start()), true);
    if (next !== undefined) {
      this.#keep(next, true);
      this.#docState.set({ pending: saved?.marks && { place: next.focus, marks: saved.marks } });
    }
  };

  // ---- The DOM's events.

  /** Listens to the text drawn in `root`, and to clicks on the pages over `content`. */
  attach(
    root: HTMLDivElement | null,
    content: HTMLDivElement | null,
    canvas?: HTMLElement | null,
  ): () => void {
    this.#root = root;
    if (root === null || content === null) return () => undefined;
    const detachMouse = mouseEditing(root, content, {
      current: () => this.#current(),
      selection: () => this.#selection(),
      select: (at) => {
        this.#keep(at);
        this.focusText();
      },
      drop: (source, target, copy, table, anchor) =>
        this.#on((index, _at, documentId) => {
          const editor = this.#editor;
          if (editor && this.#docState.view().mode !== 'Viewing')
            this.#perform(
              dragEdit(editor.model, documentId, index, source, target, copy, table, anchor),
            );
        }),
      external: (data, place) => this.#externalDrop(data, place),
    });
    let dragging = false;
    let selectionFrame = 0;
    const finishSelection = () => {
      dragging = false;
      if (selectionFrame) cancelAnimationFrame(selectionFrame);
      selectionFrame = 0;
      this.#selectionChanged();
    };
    const listen: [EventTarget, string, (e: never) => void][] = [
      [
        root,
        'mousedown',
        (event: MouseEvent) => {
          dragging = event.button === 0;
        },
      ],
      [
        document,
        'mouseup',
        () => {
          if (dragging) finishSelection();
        },
      ],
      [
        root,
        'blur',
        () => {
          dragging = false;
        },
      ],
      // A link or other native drag ends the press without a mouseup.
      [
        root,
        'dragstart',
        () => {
          if (dragging) finishSelection();
        },
      ],
      [
        document,
        'selectionchange',
        () => {
          if (!dragging) return this.#selectionChanged();
          if (!selectionFrame)
            selectionFrame = requestAnimationFrame(() => {
              selectionFrame = 0;
              this.#selectionChanged();
            });
        },
      ],
      [root, 'beforeinput', this.#beforeInput],
      [root, 'keydown', this.#keyDown],
      [root, 'copy', (e: ClipboardEvent) => this.#onCopy(e, false)],
      [root, 'cut', (e: ClipboardEvent) => this.#onCopy(e, true)],
      [root, 'paste', this.#onPaste],
      [root, 'compositionstart', this.#compositionStart],
      [root, 'compositionend', this.#compositionEnd],
      [root, 'mousedown', this.#tripleClick],
      [
        root,
        'mouseup',
        (event: MouseEvent) => {
          this.#selectionChanged();
          if (event.button === 0 && this.#painter) queueMicrotask(() => this.#paint(true));
        },
      ],
      [
        root,
        'keyup',
        (event: KeyboardEvent) => {
          if (
            this.#painter &&
            ['Shift', 'Home', 'End', 'PageUp', 'PageDown', 'a'].includes(event.key)
          )
            this.#paint(false);
        },
      ],
      [canvas ?? content, 'mousedown', (e: MouseEvent) => this.#pageDown(e, content)],
      [
        document.fonts,
        'loadingdone',
        (event: FontFaceSetLoadEvent) => {
          if (
            event.fontfaces.length &&
            event.fontfaces.every((face) => this.#unrequestedFaces.has(face))
          )
            return;
          this.#fontsLoaded();
        },
      ],
      [googleFontsLoaded, 'load', this.#fontsLoaded],
      [window.matchMedia('print'), 'change', this.#printMediaChanged],
    ];
    for (const [target, type, run] of listen) target.addEventListener(type, run as EventListener);
    return () => {
      for (const [target, type, run] of listen)
        target.removeEventListener(type, run as EventListener);
      if (selectionFrame) cancelAnimationFrame(selectionFrame);
      detachMouse();
      this.#root = null;
      this.#clipboardVersion++;
    };
  }

  readonly #selectionChanged = () => {
    const root = this.#root;
    if (root === null || this.#composing !== undefined || this.#stale) return;
    const at = readSelection(root);
    if (at === undefined) return;
    if (sameSelection(this.#keptSelection(), at)) return;
    this.#keep(at);
  };

  /** What the browser would do to the text, done as operations instead. */
  readonly #beforeInput = (e: InputEvent) => {
    if (this.#docState.view().mode === 'Viewing') {
      e.preventDefault();
      return;
    }
    if (this.#composing !== undefined || e.inputType === 'insertCompositionText') return;
    e.preventDefault();
    const root = this.#root;
    const at = this.#selection();
    const index = this.#current();
    const documentId = this.#editor?.documentId;
    if (root === null || at === undefined || index === undefined || documentId === undefined)
      return;
    const target = (): DocSelection | undefined => {
      const range = e.getTargetRanges()[0];
      return range === undefined ? undefined : selectionOfRange(root, range);
    };
    switch (e.inputType) {
      case 'insertText':
        if (e.data !== null) this.#type(e.data, at);
        return;
      case 'insertReplacementText':
        // A word the spelling put right, or one the system replaced.
        this.#perform(
          typeText(index, target() ?? at, e.dataTransfer?.getData('text/plain') ?? e.data ?? ''),
        );
        return;
      case 'insertLineBreak':
        this.#insertSpacing(LINE_SEPARATOR, at);
        return;
      case 'insertParagraph':
        this.#enter(index, documentId, at);
        return;
      case 'deleteContentBackward':
        this.#perform(backspace(index, documentId, at));
        return;
      case 'deleteWordBackward':
        this.#perform(backspace(index, documentId, at, true));
        return;
      case 'deleteContentForward':
        this.#perform(this.#deleteForward(index, at));
        return;
      case 'deleteWordForward':
        this.#perform(this.#deleteForward(index, at, true));
        return;
      case 'deleteSoftLineBackward':
      case 'deleteHardLineBackward':
      case 'deleteSoftLineForward':
      case 'deleteHardLineForward':
      case 'deleteEntireSoftLine':
      case 'deleteContent': {
        const range = target();
        if (range !== undefined && !collapsed(range)) this.#perform(deleteSelection(index, range));
        else if (e.inputType.endsWith('Forward')) this.#perform(this.#deleteForward(index, at));
        else this.#perform(backspace(index, documentId, at));
        return;
      }
      case 'historyUndo':
        this.#editor?.undo();
        return;
      case 'historyRedo':
        this.#editor?.redo();
        return;
      case 'formatBold':
        this.actions.toggleMark('bold');
        return;
      case 'formatItalic':
        this.actions.toggleMark('italic');
        return;
      case 'formatUnderline':
        this.actions.toggleMark('underline');
        return;
      case 'insertFromPaste':
      case 'insertFromPasteAsQuotation': {
        // A paste the browser did not give as a paste event (⌘⇧V on a Mac pastes as text).
        const data = e.dataTransfer;
        if (data === null) return;
        const plain = e.inputType === 'insertFromPasteAsQuotation';
        this.#pasteTransfer(data, plain);
        return;
      }
      default:
        // Clipboard and drop events handle changes the browser would make from a transfer.
        return;
    }
  };

  #deleteForward(index: DocIndex, at: DocSelection, word = false, trailingSpaces = true) {
    return deleteForward(
      index,
      this.#docState.view().mode === 'Reviewing' ? nextUndeleted(index, at) : at,
      word,
      trailingSpaces,
    );
  }

  #moveTo(place: Place, extend: boolean) {
    const root = this.#root;
    const at = this.#selection();
    const next = extend && at !== undefined ? { anchor: at.anchor, focus: place } : caretAt(place);
    this.#keep(next, true);
    if (root !== null) writeSelection(root, next);
  }

  #applyMarks(changes: MarkChanges) {
    this.#on((d, at, _id, styles) =>
      this.#mark(
        setMarks(d, styles, at, this.#pendingAt(at), () => changes),
        at,
      ),
    );
    this.#repeat = () => this.#applyMarks(changes);
  }
  #shortcut(command: Shortcut['command'], index: DocIndex, at: DocSelection): boolean {
    const act = this.actions;
    const styles = this.#drawn?.styles;
    if (!styles) return false;
    const marks = () => selectionMarks(index, styles, at, this.#pendingAt(at));
    const cell = index.cells.get(at.focus.paragraph);
    const before = this.#editNumber;
    const symbol = insertedSymbols[command];
    if (symbol) {
      this.#insertSpacing(symbol, at);
      return true;
    }
    switch (command) {
      case 'enter':
        this.#on((d, s, id) => this.#enter(d, id, s));
        return true;
      case 'softBreak':
        this.#insertSpacing(LINE_SEPARATOR, at);
        return true;
      case 'cut':
      case 'copy':
      case 'paste':
        return false; // Native clipboard events carry the system clipboard.
      case 'bold':
      case 'italic':
      case 'underline':
        act.toggleMark(command);
        break;
      case 'sub':
      case 'super':
        act.toggleScript(command);
        break;
      case 'caps':
      case 'smallCaps':
        this.#applyMarks({
          [command]: !marks()[command],
          [command === 'caps' ? 'smallCaps' : 'caps']: null,
        });
        return true;
      case 'double':
      case 'words': {
        const current = marks(),
          enabled = !current.underline || current.underlineStyle !== command;
        this.#applyMarks({ underline: enabled, underlineStyle: enabled ? command : null });
        return true;
      }
      case 'equation':
        openEquation();
        return true;
      case 'bookmark':
        openBookmark();
        return true;
      case 'updateField':
        {
          const spot = index.ordered(at).start;
          const link = spot && currentEntry(this.#docState, { object: spot });
          if (link && this.#editor) {
            void updateLinks(this.#docState, this.#editor, [link]);
            return true;
          }
          updateFields('selection', this.#docState);
        }
        return true;
      case 'fontDialog':
        openFontDialog(marks(), (changes) => {
          this.#applyMarks(changes);
          this.focusText();
        });
        return true;
      case 'fontBox':
      case 'sizeBox':
        setRibbonTab({ tab: 'Home', collapsed: false }, this.#host.editor);
        requestAnimationFrame(() =>
          this.#host.editor.root.current
            ?.querySelector<HTMLInputElement>(
              '[role="combobox"][aria-label="' +
                (command === 'fontBox' ? 'Font' : 'Font Size') +
                '"]',
            )
            ?.focus(),
        );
        return true;
      case 'tracking':
        this.#consecutive = undefined;
        toggleTracking(this.#docState);
        return true;
      case 'comment':
        newComment(this.#docState);
        return true;
      case 'cellMenu':
        return openCellMenu(this.#root, at.focus);
      case 'leavePicture': {
        const end = selectedPictureEnd(index, at);
        if (end) this.#moveTo(end, false);
        return !!end;
      }
      case 'cycleCase':
        this.#changeCase('cycle');
        break;
      case 'clearChars':
        this.#mark(clearCharacterFormatting(index, styles, at, this.#pendingAt(at)), at);
        break;
      case 'grow':
      case 'shrink':
        act.stepSize(command === 'grow' ? 1 : -1);
        break;
      case 'growPoint':
      case 'shrinkPoint':
        this.#mark(
          stepSize(index, styles, at, this.#pendingAt(at), command === 'growPoint' ? 1 : -1, true),
          at,
        );
        break;
      case 'copyFormat':
        this.#copiedFormatting = copyFormatting(index, styles, at, this.#pendingAt(at));
        return true;
      case 'pasteFormatOrText':
        if (this.#copiedFormatting && (!collapsed(at) || at.throughMark))
          this.#mark(
            paintFormatting(index, styles, at, this.#pendingAt(at), this.#copiedFormatting),
            at,
          );
        else void this.#pasteFromClipboard('text');
        break;
      case 'pasteSpecial':
        openPasteSpecial(act);
        return true;
      case 'footnote':
      case 'endnote':
        this.parts.insertNote(command === 'footnote' ? 'foot' : 'end');
        break;
      case 'applyStyles':
        openApplyStyles();
        return true;
      case 'stylesPane':
        openStyles();
        return true;
      case 'normal':
        act.setStyle('Normal');
        break;
      case 'heading1':
      case 'heading2':
      case 'heading3':
        act.setStyle('Heading ' + command.at(-1));
        break;
      case 'pageBreak':
      case 'columnBreak':
        this.#perform(pageBreakEdit(index, at, command === 'columnBreak' ? 'column' : 'page'));
        break;
      case 'link':
        // A host's links in place of the built-in ones have the keys (extensions/builtIns.ts).
        if (this.#docState.editor && !isBuiltIn(this.#docState.editor, 'usual-office.links'))
          return false;
        openDocLink();
        return true;
      case 'left':
      case 'center':
      case 'right':
      case 'justify':
        act.setAlign(command);
        break;
      case 'indent':
      case 'outdent':
        act.indent(command === 'indent' ? 1 : -1);
        break;
      case 'hanging':
      case 'unhang':
        formatParagraphs((p) => {
          const look = shownParagraph(styleOf(styles, p), p);
          const delta = command === 'hanging' ? 36 : -Math.min(36, Math.max(0, -look.indentFirst));
          return {
            indentLeft: Math.max(0, look.indentLeft + delta),
            indentFirst: look.indentFirst - delta,
          };
        });
        break;
      case 'clearPara':
        clearParagraphFormatting();
        break;
      case 'bullets':
        applyPreset('bullets');
        break;
      case 'moveUp':
      case 'moveDown':
        this.#perform(moveParagraphs(index, at, command === 'moveDown'));
        break;
      case 'rowUp':
      case 'rowDown':
        this.#perform(moveRows(index, at, command === 'rowDown'));
        break;
      case 'promote':
      case 'demote': {
        const delta = command === 'demote' ? 1 : -1;
        const { start, end } = index.ordered(at);
        const ops = index.between(start, end).flatMap((p): Op[] => {
          if (p.list)
            return indent(index, styles, caretAt({ paragraph: p.id, at: 0 }), delta)?.ops ?? [];
          const level = /^Heading ([1-9])$/.exec(p.style);
          return level
            ? [
                {
                  type: 'setParagraph',
                  paragraph: p.id,
                  style: 'Heading ' + Math.min(6, Math.max(1, Number(level[1]) + delta)),
                },
              ]
            : [];
        });
        this.#perform({ ops, selection: at });
        break;
      }
      case 'splitTable':
        this.#perform(splitTable(index, at));
        break;
      case 'firstInRow':
      case 'lastInRow':
      case 'firstInColumn':
      case 'lastInColumn': {
        if (!cell) return false;
        const { grid, position: p } = cell;
        const row =
          command === 'firstInColumn'
            ? 0
            : command === 'lastInColumn'
              ? grid.table.rows.length - 1
              : p.row;
        const col =
          command === 'firstInRow'
            ? 0
            : command === 'lastInRow'
              ? grid.table.columns.length - 1
              : p.col;
        const target = grid.at(row, col);
        if (target) this.#moveTo(cellCaret(target.cell).focus, false);
        return true;
      }
      case 'selectAll':
        act.selectAll();
        return true;
      case 'undo':
        act.undo();
        return true;
      case 'redo':
        act.redo();
        return true;
      case 'redoRepeat':
        if (this.#editor?.canRedo) {
          act.redo();
          return true;
        }
        this.#repeat?.();
        return true;
      case 'repeat':
        this.#repeat?.();
        return true;
      default:
        return false;
    }
    if (this.#editNumber !== before)
      this.#repeat = () => this.#on((d, s) => this.#shortcut(command, d, s));
    return true;
  }

  readonly #keyDown = (e: KeyboardEvent) => {
    if (e.isComposing || this.#composing !== undefined) return;
    const index = this.#current();
    const at = this.#selection();
    const editor = this.#editor;
    if (index === undefined || at === undefined || editor === undefined) return;
    const { documentId } = editor;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };

    const cellBinding = index.cells.has(at.focus.paragraph) ? matchShortcut(e, 'table') : undefined;
    const pictureBinding =
      !cellBinding && selectedPictureEnd(index, at) ? matchShortcut(e, 'picture') : undefined;
    const binding = cellBinding ?? pictureBinding ?? matchShortcut(e, 'document');
    if (binding && this.#shortcut(binding.command, index, at)) {
      done();
      return;
    }
    if (binding?.command === 'cancel' && this.#docState.view().borderPainter) {
      done();
      this.#docState.set({ borderPainter: undefined });
      return;
    }
    const vertical = binding?.command === 'arrows' && (key === 'ArrowUp' || key === 'ArrowDown');
    if (!vertical && key !== 'Shift') this.#columnCaret = undefined;
    const tableMove =
      (binding?.command === 'arrows' || binding?.command === 'tableTab') &&
      tableKey(index, at, e, this.#root);
    if (tableMove) {
      done();
      if ('ops' in tableMove) this.#perform(tableMove);
      else if ('anchor' in tableMove) {
        this.#keep(tableMove, true);
        this.focusText();
      } else this.#moveTo(tableMove, e.key !== 'Tab' && e.shiftKey);
      return;
    }
    if (vertical && this.#root && (index.doc.page.columns?.count ?? 1) > 1) {
      const last = this.#columnCaret;
      const next = columnLine(
        this.#root,
        key === 'ArrowDown',
        last && samePlace(last.place, at.focus) ? last.x : undefined,
      );
      if (next) {
        done();
        this.#columnCaret = next;
        this.#moveTo(next.place, e.shiftKey);
        return;
      }
    }
    if (binding?.command === 'cancel' && (this.#painter || this.#docState.view().pasteOptions)) {
      done();
      this.#cancelPainter();
      this.#docState.set({ pasteOptions: undefined });
      return;
    }
    if (binding?.command === 'cancel' && surfaceAt(this.#body(), at.focus.paragraph)) {
      done();
      this.parts.close();
      return;
    }
    // The document's start and end (Ctrl+Home, Ctrl+End; on a Mac with ⌘ too).
    if (binding?.command === 'docEdge') {
      done();
      this.#moveTo(e.key === 'Home' ? index.start() : index.end(), e.shiftKey);
      return;
    }
    if (binding?.command === 'paraStop' || binding?.command === 'optionPara') {
      done();
      const modifier = e.metaKey ? 'meta' : e.ctrlKey ? 'ctrl' : 'alt';
      this.#moveTo(paragraphStop(index, at.focus, key === 'ArrowUp', modifier), e.shiftKey);
      return;
    }
    // Home and End to the line's start and end, Page Up and Page Down a screen up and down,
    // as Word on every system (a Mac's browser scrolls the page with them).
    if (binding?.command === 'lineEdge') {
      done();
      const edge =
        this.#root && tabbedLineEdge(this.#root, at.focus, key === 'End' || key === 'ArrowRight');
      if (edge) {
        this.#moveTo(edge, e.shiftKey);
        return;
      }
      const dom = document.getSelection();
      const { anchorNode, anchorOffset } = dom ?? {};
      if (
        dom === null ||
        dom.focusNode === null ||
        anchorNode === null ||
        anchorNode === undefined
      ) {
        return;
      }
      // From the caret alone, and the selection's other end put back: extending a selection
      // the browser takes as having no direction moves the wrong end.
      dom.collapse(dom.focusNode, dom.focusOffset);
      dom.modify(
        'move',
        key === 'Home' || key === 'ArrowLeft' ? 'backward' : 'forward',
        'lineboundary',
      );
      const reached = this.#root && readSelection(this.#root)?.focus;
      if (
        reached &&
        reached.paragraph !== at.focus.paragraph &&
        (key === 'End' || key === 'ArrowRight')
      ) {
        // Chromium can place the native line end in the next paragraph after
        // a noneditable inline field at the right edge of the current line.
        const paragraph = index.paragraph(at.focus.paragraph);
        if (paragraph?.runs?.at(-1)?.object) {
          const end = { paragraph: paragraph.id, at: lengthOf(paragraph) };
          const next = e.shiftKey ? { anchor: at.anchor, focus: end } : caretAt(end);
          this.#keep(next, true);
          if (this.#root) writeSelection(this.#root, next);
          return;
        }
      }
      if (e.shiftKey && dom.focusNode !== null) {
        dom.setBaseAndExtent(anchorNode, anchorOffset ?? 0, dom.focusNode, dom.focusOffset);
      }
      this.#selectionChanged();
      this.#reveal = true;
      return;
    }
    if (binding?.command === 'screen') {
      done();
      this.#page(e.key === 'PageUp' ? -1 : 1, e.shiftKey);
      return;
    }
    // A word at a time (Ctrl+← and Ctrl+→), as Word does on every system.
    if (binding?.command === 'wordStop' || binding?.command === 'optionWord') {
      done();
      this.#moveTo(wordFrom(index, at.focus, key === 'ArrowLeft' ? -1 : 1, e.ctrlKey), e.shiftKey);
      return;
    }
    if (binding?.command === 'deleteWord') {
      done();
      this.#perform(
        e.key === 'Backspace'
          ? backspace(index, documentId, at, true)
          : this.#deleteForward(index, at, true, e.ctrlKey),
      );
      return;
    }
    if (binding?.command === 'tab') {
      done();
      // In a list, at a paragraph's start or over several: a level in, or out (DOCS-PARA-001).
      const { start, end } = index.ordered(at);
      const part = surfaceAt(this.parts.body(), start.paragraph)?.part;
      if (part && 'margin' in part) {
        if (!e.shiftKey) this.#perform(typeText(index, at, '\uFFFC', { object: { kind: 'tab' } }));
        return;
      }
      const inList = index.between(start, end).some((p) => p.list !== undefined);
      if (inList && (!collapsed(at) || at.focus.at === 0)) this.actions.indent(e.shiftKey ? -1 : 1);
      else if (!e.shiftKey) this.#insertSpacing('\t', at);
    }
  };

  /** Page Up and Page Down: the caret a screen up or down, and the pages with it. */
  #page(direction: -1 | 1, extend: boolean) {
    const root = this.#root;
    const canvas = root?.closest('.doc-canvas');
    const dom = document.getSelection();
    if (
      root === null ||
      canvas === null ||
      canvas === undefined ||
      dom === null ||
      dom.rangeCount === 0
    ) {
      return;
    }
    const range = document.createRange();
    if (dom.focusNode !== null) range.setStart(dom.focusNode, dom.focusOffset);
    const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
    const step = canvas.clientHeight * direction;
    const before = canvas.scrollTop;
    canvas.scrollTop += step;
    // Where the caret was on the screen, a screen on: less what the pages could not scroll.
    const y = rect.top + rect.height / 2 + step - (canvas.scrollTop - before);
    const index = this.#current();
    const box = root.getBoundingClientRect();
    if (index === undefined) return;
    const target =
      y < box.top ? index.start() : y > box.bottom ? index.end() : placeAtPoint(root, rect.left, y);
    if (target === undefined) return;
    this.#moveTo(target, extend);
  }

  #onCopy(e: ClipboardEvent, cut: boolean) {
    e.preventDefault();
    this.#on((index, at, documentId, styles) => {
      if (collapsed(at) || !e.clipboardData) return;
      const { text, html } = clipboardSelection(index, at, styles);
      e.clipboardData.setData('text/plain', text);
      const move =
        cut && this.#editor && cutThreads(index, at, this.#editor.model.editorView().comments);
      e.clipboardData.setData(
        'text/html',
        move ? `<div data-review-cut="${move.token}">${html}</div>` : html,
      );
      if (cut && this.#perform(cutSelection(index, at))) {
        this.#cut = move || undefined;
        this.focusText();
      }
    });
  }

  readonly #onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    const data = e.clipboardData;
    if (data !== null) this.#pasteTransfer(data);
  };

  #externalDrop(data: DataTransfer, place: Place) {
    if (this.#docState.view().mode === 'Viewing') return;
    const contents = fromDataTransfer(data, false, this.#docState.view().workbook);
    const files = [...data.files].filter((f) => f.type === 'text/plain' || /\.txt$/i.test(f.name));
    if (!files.length && !contents.html && !contents.text && !contents.pictures.length) return;
    const at = caretAt(place);
    this.#keep(at);
    this.focusText();
    if (!files.length) {
      this.#paste(contents, 'keep', false);
      return;
    }
    const current = this.#bookmark(at);
    void Promise.all(files.map((f) => f.text()))
      .then((lines) => {
        if (current()) this.#paste({ ...contents, text: lines.join('\n') }, 'keep', false);
      })
      .catch(() => {
        if (current())
          this.#editor?.setError({
            operation: 'insertText',
            message: 'The dropped text file could not be read.',
          });
      });
  }

  readonly #compositionStart = () => {
    const at = this.#selection();
    if (at === undefined) return;
    this.#clipboardVersion++;
    const start = this.#current()?.ordered(at).start;
    if (start === undefined) return;
    this.#composing = { selection: at, paragraph: start.paragraph };
    // Give the IME one insertion point so its transient DOM edits stay in one piece.
    if (!collapsed(at) && this.#root !== null) writeSelection(this.#root, caretAt(start));
    this.#host.setFrozen(this.#body());
  };

  readonly #compositionEnd = (e: CompositionEvent) => {
    const making = this.#composing;
    this.#composing = undefined;
    this.#host.setFrozen(undefined);
    if (making === undefined) return;
    // The paragraph the browser drew in is drawn again from scratch.
    this.#host.redraw(making.paragraph);
    this.#stale = true;
    if (e.data !== '') this.#type(e.data, making.selection);
    else this.#keep(making.selection, true);
  };

  /** A triple click selects the paragraph (DOCS-EDIT-002), not only its piece on this page. */
  readonly #tripleClick = (e: MouseEvent) => {
    const root = this.#root;
    if (root === null || e.detail < 3 || e.button !== 0 || e.metaKey || e.ctrlKey) return;
    const place = placeAtPoint(root, e.clientX, e.clientY);
    const paragraph = place === undefined ? undefined : this.#current()?.paragraph(place.paragraph);
    if (paragraph === undefined) return;
    e.preventDefault();
    const all = {
      anchor: { paragraph: paragraph.id, at: 0 },
      focus: { paragraph: paragraph.id, at: lengthOf(paragraph) },
      throughMark: true as const,
    };
    this.#keep(all);
    writeSelection(root, all);
  };

  /** A click on a page off the text (its margins, under its last line): the nearest place in it. */
  #pageDown(e: MouseEvent, content: HTMLElement) {
    const root = this.#root;
    this.#columnCaret = undefined;
    const target = e.target;
    if (!root || e.button !== 0 || !(target instanceof Element) || e.defaultPrevented) return;
    if (
      target.closest(
        '.doc-ruler, .doc-note, .doc-review-card, .doc-contents, button, input, [data-editor-table]',
      )
    )
      return;
    const margin = target.closest('.doc-margin');
    if (margin && !root.classList.contains('doc-body-input')) return;
    if (root.contains(target) && target.closest('p[data-p], table')) return;

    const paper = content.ownerDocument
      .elementsFromPoint(e.clientX, e.clientY)
      .find((layer) => layer.classList.contains('doc-page'))
      ?.getBoundingClientRect();
    if (!paper) {
      e.preventDefault();
      this.focusText();
      return;
    }
    if (!root.classList.contains('doc-body-input')) return;
    e.preventDefault();
    if (margin && e.detail === 2 && this.#beforeMarginClick) {
      // The first click placed a body caret. Escape from the margin returns to the
      // selection that preceded the entire double-click.
      this.#keep(this.#beforeMarginClick);
      this.focusText();
      return;
    }
    const previous = this.#selection();
    this.#beforeMarginClick = margin && e.detail === 1 ? previous : undefined;
    content.dataset['picking'] = 'true';
    const hit = pageSelection(root, paper, e.clientX, e.clientY, e.shiftKey);
    delete content.dataset['picking'];
    root.focus({ preventScroll: true });
    if (!hit) return;
    const at = e.shiftKey && previous ? { anchor: previous.anchor, focus: hit.focus } : hit;
    this.#keep(at);
    writeSelection(root, at);
  }

  readonly #fontsLoaded = () => {
    clearFontMetrics();
    // Where lines break changed: measured again.
    this.#measures.clear();
    this.#host.refresh();
  };

  readonly #printMediaChanged = (event: MediaQueryListEvent) => {
    if (!event.matches) this.#host.refresh();
  };

  // ---- The pages (DOCS-PAGE-002).

  /**
   * Each paragraph's lines measured as drawn, and laid out on pages.
   */
  layOut(drawing: {
    index: DocIndex | undefined;
    styles: Styles;
    scale: number;
    pageGap: number;
    layout: PageLayout;
    layoutRefresh: number;
    showMarks?: boolean;
    markup?: string;
    redrawn: unknown;

    flowRoot?: HTMLElement | null;
  }) {
    const root = drawing.flowRoot ?? this.#root;
    const page = this.#drawn?.page;
    if (root === null || this.#composing !== undefined) return;
    const { index, styles, scale, layout } = drawing;
    if (index === undefined || page === undefined) return;
    // Print hides the editor. Keep its last layout until the text can be measured again.
    if (root.getClientRects().length === 0) return;
    const { margins } = page;
    const textWidth = JSON.stringify([
      page.width - margins.left - margins.right,
      page.columns,
      index.doc.styles,
    ]);
    if (this.#textWidth !== textWidth || this.#markup !== drawing.markup) {
      this.#markup = drawing.markup;
      this.#textWidth = textWidth;
      this.#measures.clear();
      this.#layouts = 0;
      // Break offsets belong to the old wrapping width. Measure whole paragraphs first.
      if (
        layout.splitParagraphs.size > 0 ||
        [...layout.pieces.values()].some((p) => p[0]?.column !== undefined)
      ) {
        this.#host.setLayout({ pieces: new Map(), pages: 1, splitParagraphs: new Map() });
        return;
      }
    }
    const hasDrawings = root.querySelector('[data-drawing-anchor]') !== null;
    if (
      hasDrawings ||
      drawing.flowRoot?.parentElement?.querySelector('.doc-margin [data-drawing-anchor]')
    )
      positionDrawings(root, index, scale);
    // Only pages containing a text-wrapping floating drawing can alter paragraph line breaks.
    // Other pages keep their cached line measures across edits!
    const wrappedPages = new Set<number>();
    if (hasDrawings) {
      for (const anchor of root.querySelectorAll<HTMLElement>('[data-drawing-anchor]')) {
        const raw = anchor.dataset['drawingAnchor'];
        if (raw && (raw.includes('"behindText"') || raw.includes('"inFrontOfText"'))) continue;
        const p = anchor.closest<HTMLElement>('p');
        wrappedPages.add(Number(p?.dataset['drawingPage'] ?? 0));
      }
      for (const p of root.querySelectorAll<HTMLElement>('p[data-two-sided]')) {
        wrappedPages.add(Number(p.dataset['drawingPage'] ?? 0));
      }
    }
    // If a page previously had a wrapped float that was removed or moved, clear stale wrapped
    // measures (and any paragraphs that were on that page).
    let removedWrappedPage = false;
    for (const prevPage of this.#wrappedPages) {
      if (!wrappedPages.has(prevPage)) {
        removedWrappedPage = true;
        break;
      }
    }
    if (removedWrappedPage) {
      for (const [id, m] of this.#measures) {
        if (m.wrapped) this.#measures.delete(id);
      }
    }
    this.#wrappedPages = wrappedPages;
    const pieces = piecesById(drawing.flowRoot?.parentElement ?? root);
    const geometry = new Map<string, ReturnType<typeof measureLines>>();
    function linesOf(id: string) {
      let lines = geometry.get(id);
      if (lines === undefined) {
        lines = measureLines(pieces.get(id) ?? [], scale);
        geometry.set(id, lines);
      }
      return lines;
    }
    const measured = documentFlow(
      index,
      root.parentElement ?? root,
      scale,
      (paragraph) => {
        const json = paragraphLayoutKey(paragraph, index, layout);
        const first = pieces.get(paragraph.id)?.[0];
        const clean = drawing.markup !== undefined && drawing.markup !== 'All Markup';
        // A joined paragraph can wrap differently when its neighbour changes.
        const joined =
          clean && (paragraph.joined || first?.previousElementSibling?.hasAttribute('data-joined'));
        const paragraphPage = Number(first?.dataset?.['drawingPage'] ?? 0);
        const nearDrawing =
          hasDrawings &&
          (wrappedPages.has(paragraphPage) ||
            first?.hasAttribute?.('data-two-sided') === true ||
            first?.querySelector?.('[data-wrap-space]') !== null);
        let measure = joined || nearDrawing ? undefined : this.#measures.get(paragraph.id);
        if (measure?.wrapped) measure = undefined;
        if (measure === undefined || measure.json !== json) {
          const lines = linesOf(paragraph.id).heights;
          measure = {
            json,
            lines: lines.length === 0 ? [0] : lines,
            starts: new Map(),
            wrapped: nearDrawing,
          };
          this.#measures.set(paragraph.id, measure);
        }
        const style = styleOf(styles, paragraph);
        paragraph = styledParagraph(style, paragraph);
        const shown = shownParagraph(style, paragraph);
        const edges = paragraphEdges(paragraph, shown, index, styles);
        const measuredParagraph = {
          id: paragraph.id,
          before: pixels(edges.before),
          after: pixels(edges.after),
          widowControl: paragraph.widowControl ?? true,
          keepNext: paragraph.keepNext,
          keepLines: paragraph.keepLines,
          lines: measure.lines,
          pageBreakBefore: paragraph.pageBreakBefore,
          pageBreakAfter: paragraph.pageBreakAfter,
          breakClearance:
            drawing.showMarks &&
            (paragraph.pageBreakAfter || paragraph.sectionEnd || paragraph.sectionBreakAfter)
              ? pixels(edges.after) + 16
              : 0,
          columnBreakBefore: paragraph.columnBreakBefore,
        };
        if (paragraph.pageBreakAfter && !paragraph.runs?.length) {
          return { ...measuredParagraph, before: 0, after: 0, lines: [0] };
        }
        return joined ? joinedFlow(measuredParagraph, first) : measuredParagraph;
      },
      (id, line) => linesOf(id).start(line),
    );
    const laid = layoutSections(index, root, pieces, measured, scale, drawing.pageGap);
    // Lines to where they start in the text, read from the paragraphs as drawn.
    const next = new Map<string, PieceAt[]>();
    const splitParagraphs = new Map<string, string>();
    for (const [id, at] of laid.pieces) {
      const measure = this.#measures.get(id);
      const mine: PieceAt[] = [];
      for (const piece of at) {
        if (piece.from !== undefined || piece.line === 0) {
          mine.push({ ...piece, from: piece.from ?? 0 });
          continue;
        }
        let from = measure?.starts.get(piece.line);
        if (from === undefined && measure?.starts.has(piece.line) !== true) {
          from = linesOf(id).start(piece.line);
          measure?.starts.set(piece.line, from);
        }
        if (from !== undefined && from > 0) mine.push({ ...piece, from });
      }
      next.set(id, mine);
      if (mine.length > 1 && measure !== undefined) splitParagraphs.set(id, measure.json);
    }
    // Reading the line and page geometry above requests the faces needed to draw this text.
    // A face still unloaded here can later be requested by the ribbon's style previews.
    this.#unrequestedFaces.clear();
    for (const face of document.fonts) {
      if (face.status === 'unloaded') this.#unrequestedFaces.add(face);
    }
    locateCellParagraphs(index, next);
    const result = {
      pieces: next,
      pages: laid.pages,
      splitParagraphs,
      ...(laid.sections && { sections: laid.sections }),
      ...(laid.lineNumbers && { lineNumbers: laid.lineNumbers }),
    };
    if (samePieces(result, layout)) {
      this.#layouts = 0;
      return;
    }
    // Laid out again until it settles: each drawing moves what comes after it.
    if (this.#layouts >= MOST_LAYOUTS) {
      this.#layouts = 0;
      return;
    }
    this.#layouts += 1;
    this.#host.setLayout(result);
  }

  /** After each drawing: the caret's page, and the DOM's selection put back where it is kept. */
  afterDrawing(
    selection: DocSelection | undefined,
    layout: PageLayout,
    index: DocIndex | undefined,
  ) {
    const root = this.#root;
    if (root === null || selection === undefined || index === undefined) return;
    const part = surfaceAt(index, selection.focus.paragraph)?.part;
    this.#docState.set({
      sectionLayout: layout.sections,
      page:
        part && 'margin' in part
          ? Math.min(this.#docState.view().marginPage, layout.pages)
          : pageOf(layout.pieces, selection.focus) + 1,
      pages: layout.pages,
      pieces: layout.pieces,
    });
    const relaid = layout !== this.#laidOut;
    this.#laidOut = layout;
    if (this.#composing !== undefined) return;
    if (
      document.activeElement === root &&
      (this.#restore || relaid || readSelection(root) === undefined)
    ) {
      this.#restore = false;
      writeSelection(root, selection);
    }
    // Shown with the keyboard elsewhere too: a match found from the Find pane.
    if (this.#reveal && this.#layouts === 0) {
      this.#reveal = false;
      showCaret(root, selection.focus);
    }
  }
}

/** The place a word on from `place` (Ctrl+← and Ctrl+→), across paragraphs at their ends. */
function wordFrom(
  index: DocIndex,
  place: Place,
  direction: -1 | 1,
  trailingSpaces: boolean,
): Place {
  const paragraph = index.paragraph(place.paragraph);
  if (paragraph === undefined) return place;
  const text = textOf(paragraph);
  const beside = index.paragraphs[index.indexOf(paragraph.id) + direction];
  if (direction < 0) {
    if (place.at > 0) return { paragraph: paragraph.id, at: previousWord(text, place.at) };
    return beside === undefined ? place : { paragraph: beside.id, at: lengthOf(beside) };
  }
  if (place.at < text.length)
    return { paragraph: paragraph.id, at: nextWord(text, place.at, trailingSpaces) };
  return beside === undefined ? place : { paragraph: beside.id, at: 0 };
}

/** A layout without the paragraphs in one piece not pushed down: as if not laid out yet. */
function plainLayout(x: PageLayout) {
  const pieces = new Map<string, { line: number; margin: number; page: number }[]>();
  for (const [id, at] of x.pieces) {
    if (
      at.length === 1 &&
      at[0]?.margin === 0 &&
      at[0].page === 0 &&
      at[0].noteTop === undefined &&
      at[0].column === undefined
    )
      continue;
    pieces.set(
      id,
      at.map((p) => ({ ...p, line: p.from })),
    );
  }
  return { pieces, pages: x.pages, ...(x.lineNumbers && { lineNumbers: x.lineNumbers }) };
}

function samePieces(a: PageLayout, b: PageLayout): boolean {
  if (JSON.stringify(a.sections) !== JSON.stringify(b.sections)) return false;
  for (const [id, json] of a.splitParagraphs) if (b.splitParagraphs.get(id) !== json) return false;
  return sameLayout(plainLayout(a), plainLayout(b));
}

/** Scrolls the caret into view when a change or a key put it out of it. */
function showCaret(root: HTMLElement, place: Place) {
  const spot = domOf(piecesById(root), place);
  const canvas = root.closest('.doc-canvas');
  if (spot === undefined || canvas === null) return;
  const range = new Range();
  range.setStart(spot.node, spot.offset);
  const holder = spot.node instanceof HTMLElement ? spot.node : spot.node.parentElement;
  const rect = range.getClientRects()[0] ?? holder?.getBoundingClientRect();
  if (rect === undefined) return;
  const view = canvas.getBoundingClientRect();
  const ruler = canvas.querySelector('.doc-ruler-bar');
  const top = view.top + (ruler?.getBoundingClientRect().height ?? 0);
  const margin = 24;
  if (rect.bottom > view.bottom - margin) canvas.scrollTop += rect.bottom - view.bottom + margin;
  else if (rect.top < top + margin) canvas.scrollTop -= top + margin - rect.top;
}
