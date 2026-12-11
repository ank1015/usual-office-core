import { Document as LocalDocument, type Paragraph } from '@usual-office/core/docs';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { getFileStatus, publishFileStatus } from '../editor/fileInfo.ts';
import { createDocViewSnapshot, sameValues, type DocView, DocState } from './docState.ts';

// The view of the document of the editor these tests stand for.
let docState = new DocState();
import { DocIndex, stylesByName } from './model.ts';
import { sameParagraphPieces, type ParagraphPiecesProps } from './parts/ParagraphPieces.tsx';
import type { PageLayout } from './Piece.tsx';

afterEach(() => {
  vi.restoreAllMocks();
  docState = new DocState();
});

describe('useDocView snapshot stability', () => {
  test('retains cached object reference across inline arrow selectors and unrelated store updates', () => {
    let active = true;
    let capturedFlag = false;
    let select = (v: DocView) => ({ zoom: v.zoom, ruler: v.ruler, flag: capturedFlag });
    const snapshot = createDocViewSnapshot(
      docState,
      () => select,
      () => sameValues,
      () => active,
    );

    const first = snapshot();
    expect(first).toEqual({ zoom: 100, ruler: false, flag: false });

    // Simulate a parent re-render passing a brand new inline arrow selector + unrelated DocView edit.
    select = (v: DocView) => ({ zoom: v.zoom, ruler: v.ruler, flag: capturedFlag });
    docState.set({ page: 3, pages: 10, painting: true });
    const second = snapshot();
    expect(second).toBe(first);

    // Changing a captured closure value updates the snapshot immediately even without a DocView change.
    capturedFlag = true;
    select = (v: DocView) => ({ zoom: v.zoom, ruler: v.ruler, flag: capturedFlag });
    const third = snapshot();
    expect(third).toEqual({ zoom: 100, ruler: false, flag: true });
    expect(third).not.toBe(first);

    // Changing a selected DocView field returns a new snapshot.
    docState.set({ zoom: 125 });
    const fourth = snapshot();
    expect(fourth).toEqual({ zoom: 125, ruler: false, flag: true });

    // When hidden (inactive ribbon tab), updates freeze until active flips back to true.
    active = false;
    docState.set({ zoom: 150 });
    expect(snapshot()).toBe(fourth);
    active = true;
    expect(snapshot()).toEqual({ zoom: 150, ruler: false, flag: true });
  });
});

describe('sameParagraphPieces O(1) identity fast-path', () => {
  test('skips JSON.stringify completely for unchanged paragraphs preserved by editorView()', () => {
    const model = LocalDocument.create();
    model.apply({
      type: 'setDoc',
      paragraphs: [
        { id: 'p0', style: 'Normal', runs: [{ text: 'First paragraph' }] },
        { id: 'p1', style: 'Normal', runs: [{ text: 'Middle unchanged paragraph' }] },
        { id: 'p2', style: 'Normal', runs: [{ text: 'Third unchanged paragraph' }] },
        { id: 'p3', style: 'Normal', runs: [{ text: 'Fourth unchanged paragraph' }] },
      ],
    });
    const styles = stylesByName(model.docStyles());
    const beforeDoc = model.editorView().doc;
    const beforeIndex = new DocIndex(beforeDoc);
    const beforeLayout: PageLayout = {
      pages: 1,
      pieces: new Map([['p2', [{ from: 0, margin: 0, page: 0 }]]]),
      splitParagraphs: new Map(),
    };

    // Edit only paragraph p0; p2 (and its neighbors p1, p3) keep identical object references.
    model.apply({ type: 'insertText', paragraph: 'p0', at: 5, text: ' edited' });
    const afterDoc = model.editorView().doc;
    const afterIndex = new DocIndex(afterDoc);
    const afterLayout: PageLayout = {
      pages: 1,
      pieces: new Map([['p2', [{ from: 0, margin: 0, page: 0 }]]]),
      splitParagraphs: new Map(),
    };

    const p2Before = beforeIndex.paragraph('p2') as Paragraph;
    const p2After = afterIndex.paragraph('p2') as Paragraph;
    expect(p2After).toBe(p2Before);

    const prevProps: ParagraphPiecesProps = {
      paragraph: p2Before,
      fields: { body: beforeIndex, styles, layout: beforeLayout, pages: 1 },
      styles,
      layout: beforeLayout,
    };
    const nextProps: ParagraphPiecesProps = {
      paragraph: p2After,
      fields: { body: afterIndex, styles, layout: afterLayout, pages: 1 },
      styles,
      layout: afterLayout,
    };

    const stringifySpy = vi.spyOn(JSON, 'stringify');
    expect(sameParagraphPieces(prevProps, nextProps)).toBe(true);
    expect(stringifySpy).not.toHaveBeenCalled();

    // Moving p2 to page 1 invalidates the fast-path and returns false.
    const movedLayout: PageLayout = {
      pages: 2,
      pieces: new Map([['p2', [{ from: 0, margin: 0, page: 1 }]]]),
      splitParagraphs: new Map(),
    };
    const movedProps: ParagraphPiecesProps = {
      ...nextProps,
      fields: { body: afterIndex, styles, layout: movedLayout, pages: 2 },
      layout: movedLayout,
    };
    expect(sameParagraphPieces(prevProps, movedProps)).toBe(false);

    // Editing p0 itself causes sameParagraphPieces(p0Before, p0After) to return false.
    const p0Prev: ParagraphPiecesProps = {
      paragraph: beforeIndex.paragraph('p0') as Paragraph,
      fields: { body: beforeIndex, styles, layout: beforeLayout, pages: 1 },
      styles,
      layout: beforeLayout,
    };
    const p0Next: ParagraphPiecesProps = {
      paragraph: afterIndex.paragraph('p0') as Paragraph,
      fields: { body: afterIndex, styles, layout: afterLayout, pages: 1 },
      styles,
      layout: afterLayout,
    };
    expect(sameParagraphPieces(p0Prev, p0Next)).toBe(false);

    model.free();
  });

  test('falls back for paragraphs with dynamic page fields when page count changes', () => {
    const model = LocalDocument.create();
    model.apply({
      type: 'setDoc',
      paragraphs: [
        {
          id: 'pf',
          style: 'Normal',
          runs: [{ text: '\uFFFC', object: { kind: 'pages' } }],
        },
      ],
    });
    const styles = stylesByName(model.docStyles());
    const doc = model.editorView().doc;
    const index = new DocIndex(doc);
    const pf = index.paragraph('pf') as Paragraph;
    const layout1: PageLayout = {
      pages: 1,
      pieces: new Map([['pf', [{ from: 0, margin: 0, page: 0 }]]]),
      splitParagraphs: new Map(),
    };
    const layout2: PageLayout = {
      pages: 2,
      pieces: new Map([['pf', [{ from: 0, margin: 0, page: 0 }]]]),
      splitParagraphs: new Map(),
    };
    expect(
      sameParagraphPieces(
        {
          paragraph: pf,
          fields: { body: index, styles, layout: layout1, pages: 1 },
          styles,
          layout: layout1,
        },
        {
          paragraph: pf,
          fields: { body: index, styles, layout: layout2, pages: 2 },
          styles,
          layout: layout2,
        },
      ),
    ).toBe(false);
    model.free();
  });
});

describe('fileStatus external store', () => {
  test('publishes volatile status updates without changing stable FileInfo identity', () => {
    publishFileStatus('doc-perf-1', {
      state: 'saving',
      status: 'Saving…',
      nameFailed: false,
      updatedAt: 1000,
      history: [],
    });
    expect(getFileStatus('doc-perf-1')?.state).toBe('saving');
    expect(getFileStatus('doc-perf-1')?.status).toBe('Saving…');

    publishFileStatus('doc-perf-1', {
      state: 'saved',
      status: 'Saved to this device',
      nameFailed: false,
      updatedAt: 2000,
      history: [],
    });
    expect(getFileStatus('doc-perf-1')?.state).toBe('saved');
    expect(getFileStatus('doc-perf-1')?.updatedAt).toBe(2000);
  });
});
