import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { replaceOps } from '../find.ts';
import { createContext, type RefObject, useEffect, useState } from 'react';
import { piecesById, rangeOf } from '../dom.ts';
import { docView, useDocView } from '../docState.ts';
import { caretAt, textOf, type Place } from '../model.ts';
import { acceptWord, markedWords, suggestions, type SpellingWord } from './spelling.ts';

export const CellSpelling = createContext<(at: Place) => MenuEntry[]>(() => []);
export function useSpelling(content: RefObject<HTMLElement | null>) {
  const { index } = useDocView();
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const root = content.current?.querySelector<HTMLElement>(
      '[contenteditable="true"][role="textbox"]',
    );
    if (!root || !index || !globalThis.CSS?.highlights) return;
    // React can replace the range endpoints during pagination, even without a text edit.
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!root || !index) return;
        const byId = piecesById(root);
        const highlight = new Highlight();
        for (const id of byId.keys()) {
          const paragraph = index.paragraph(id);
          if (!paragraph) continue;
          for (const { at, word } of markedWords(textOf(paragraph), ignored)) {
            const range = rangeOf(
              byId,
              { paragraph: id, at },
              { paragraph: id, at: at + word.length },
            );
            if (range) highlight.add(range);
          }
        }
        CSS.highlights.set('doc-spelling', highlight);
      }, 120);
    }
    const observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    schedule();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      CSS.highlights.delete('doc-spelling');
    };
  }, [content, index, ignored]);

  function accept(issue: SpellingWord, persist: boolean) {
    if (persist) acceptWord(issue.word);
    setIgnored((previous) => new Set([...previous, issue.word.toLowerCase().replaceAll('’', "'")]));
  }

  return {
    entries(place: Place): MenuEntry[] {
      const p = index?.paragraph(place.paragraph);
      const issue =
        p &&
        markedWords(textOf(p), ignored).find(
          (w) => w.at <= place.at && place.at <= w.at + w.word.length,
        );
      return issue ? spellingEntries({ ...issue, paragraph: place.paragraph }, accept) : [];
    },
    next(place: Place) {
      if (!index) return;
      let first: SpellingWord | undefined;
      for (const p of index.paragraphs) {
        for (const word of markedWords(textOf(p), ignored)) {
          const issue = { ...word, paragraph: p.id };
          first ??= issue;
          if (index.compare(issue, place) >= 0) return issue;
        }
      }
      return first;
    },
  };
}

function spellingEntries(
  issue: SpellingWord,
  accept: (issue: SpellingWord, persist: boolean) => void,
): MenuEntry[] {
  if (docView().mode === 'Viewing') return [];
  return [
    { type: 'heading', label: 'Spelling' },
    ...suggestions(issue.word).map((label) => ({
      label,
      run: () => {
        const { index: live, finder: editing } = docView();
        const p = live?.paragraph(issue.paragraph);
        if (!live || !p || textOf(p).slice(issue.at, issue.at + issue.word.length) !== issue.word)
          return;
        editing?.perform({
          ops: replaceOps(
            live,
            [{ paragraph: p.id, from: issue.at, to: issue.at + issue.word.length }],
            label,
          ),
          selection: caretAt({ paragraph: p.id, at: issue.at + label.length }),
        });
      },
    })),
    { label: 'Ignore', run: () => accept(issue, false) },
    { label: 'Add to Dictionary', run: () => accept(issue, true) },
    { type: 'divider' },
  ];
}
