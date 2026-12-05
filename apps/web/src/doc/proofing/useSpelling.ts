import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { replaceOps } from '../find.ts';
import { createContext, type RefObject, useEffect, useMemo, useState } from 'react';
import { piecesById, rangeOf } from '../dom.ts';
import { docView, useDocView } from '../docState.ts';
import { caretAt, textOf, type Place } from '../model.ts';
type SpellingWord = Place & { word: string };
const loadDictionary = () => import('../../proofing/spelling.ts');

export const CellSpelling = createContext<(at: Place) => MenuEntry[]>(() => []);
export function useSpelling(content: RefObject<HTMLElement | null>) {
  const index = useDocView((v) => v.index);
  const [dictionary, setDictionary] = useState<Awaited<ReturnType<typeof loadDictionary>>>();
  useEffect(() => {
    let active = true;
    const frame = requestAnimationFrame(() => {
      void loadDictionary().then((d) => {
        if (active) setDictionary(d);
      });
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
    };
  }, []);
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const root = content.current?.querySelector<HTMLElement>(
      '[contenteditable="true"][role="textbox"]',
    );
    if (!root || !index || !dictionary || !globalThis.CSS?.highlights) return;
    const { markedWords } = dictionary;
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
  }, [content, index, ignored, dictionary]);

  return useMemo(() => {
    function accept(issue: SpellingWord, persist: boolean) {
      if (!dictionary) return;
      if (persist) dictionary.acceptWord(issue.word);
      setIgnored((previous) => new Set([...previous, dictionary.normalizeWord(issue.word)]));
    }

    return {
      entries(place: Place): MenuEntry[] {
        const p = docView().index?.paragraph(place.paragraph);
        const issue =
          p &&
          dictionary &&
          dictionary
            .markedWords(textOf(p), ignored)
            .find((w) => w.at <= place.at && place.at <= w.at + w.word.length);
        return issue && dictionary
          ? spellingEntries(
              { ...issue, paragraph: place.paragraph },
              accept,
              dictionary.suggestions(issue.word),
            )
          : [];
      },
      async next(place: Place) {
        const { markedWords } = dictionary ?? (await loadDictionary());
        const live = docView().index;
        if (!live) return;
        let first: SpellingWord | undefined;
        for (const p of live.paragraphs) {
          for (const word of markedWords(textOf(p), ignored)) {
            const issue = { ...word, paragraph: p.id };
            first ??= issue;
            if (live.compare(issue, place) >= 0) return issue;
          }
        }
        return first;
      },
    };
  }, [ignored, dictionary]);
}

function spellingEntries(
  issue: SpellingWord,
  accept: (issue: SpellingWord, persist: boolean) => void,
  alternatives: string[],
): MenuEntry[] {
  if (docView().mode === 'Viewing') return [];
  return [
    { type: 'heading', label: 'Spelling' },
    ...alternatives.map((label) => ({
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
    { label: 'Ignore', icon: 'doc:ignore', run: () => accept(issue, false) },
    { label: 'Add to Dictionary', icon: 'doc:add-dictionary', run: () => accept(issue, true) },
    { type: 'divider' },
  ];
}
