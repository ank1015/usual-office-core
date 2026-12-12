// The matches of what is found, highlighted in the text while the Find pane or the Find and
// Replace dialog is open (DOCS-FIND-002), the one selected more strongly. Drawn with the
// browser's custom highlights (`::highlight`, `doc.css`), which colour ranges of the text
// without changing the DOM the browser edits; where the browser has none, nothing is drawn.

import { memo, type RefObject, useLayoutEffect, useMemo } from 'react';

import { rangeOf, piecesById } from './dom.ts';
import { useDocView } from './docState.ts';
import { findAll, matchAt } from './find.ts';
import { useFind } from './findState.ts';
import { showHighlight } from './highlights.ts';
import { allParagraphs } from './parts/indexes.ts';
import type { DocIndex } from './model.ts';
import { useBuiltIn } from '../extensions/registry.ts';

export const FOUND = 'doc-found';
export const FOUND_CURRENT = 'doc-found-current';

/** Past it, each drawing would take too long: only the first ones are highlighted. */
const MOST = 2000;

export const FindMarks = memo(function FindMarks({
  root,
  index: body,
  layout,
}: {
  root: RefObject<HTMLDivElement | null>;
  index: DocIndex;
  /** Where the text is moves as it is laid out: each layout draws them again. */
  layout: unknown;
}) {
  const find = useFind();
  const searching = useBuiltIn('usual-office.find');
  const shown = searching && ((find.pane && find.tab === 'Results') || find.dialog);
  const selection = useDocView((v) => (shown ? v.selection : undefined));
  const active = useDocView((v) => (shown ? v.index : undefined));
  const index = useMemo(
    () => (shown && !find.dialog ? allParagraphs(body) : (active ?? body)),
    [body, active, find.dialog, shown],
  );
  const { query, matchCase, wholeWord } = find;
  const matches = useMemo(
    () => (shown ? findAll(index, query, { matchCase, wholeWord }) : []),
    [shown, index, query, matchCase, wholeWord],
  );

  useLayoutEffect(() => {
    const element = root.current;
    if (!shown || element === null || layout === undefined || !globalThis.CSS?.highlights) return;
    const surfaces = Array.from(
      element.querySelectorAll<HTMLElement>(
        '.doc-body-input, .doc-margin-text, .doc-note > [role="textbox"]',
      ),
      (surface) => ({
        pieces: piecesById(surface),
        editing: surface.isContentEditable,
      }),
    );
    const current = selection === undefined ? -1 : matchAt(index, matches, selection);
    const all: AbstractRange[] = [];
    const chosen: AbstractRange[] = [];
    matches.slice(0, MOST).forEach((m, i) => {
      for (const { pieces, editing } of surfaces) {
        const range = rangeOf(
          pieces,
          { paragraph: m.paragraph, at: m.from },
          { paragraph: m.paragraph, at: m.to },
        );
        if (range !== undefined) (i === current && editing ? chosen : all).push(range);
      }
    });
    // This editor's part of the page's highlights: another's matches stay.
    const owner = {};
    showHighlight(FOUND, owner, all);
    showHighlight(FOUND_CURRENT, owner, chosen);
    return () => {
      showHighlight(FOUND, owner, undefined);
      showHighlight(FOUND_CURRENT, owner, undefined);
    };
  }, [root, index, matches, selection, layout, shown]);

  return null;
});
