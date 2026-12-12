import type { Paragraph } from '@usual-office/core/docs';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { replaceOps } from '../find.ts';
import { createContext, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { piecesById, rangeOf } from '../dom.ts';
import { showHighlight } from '../highlights.ts';
import { type DocState, useDocView, useDocState } from '../docState.ts';
import { caretAt, textOf, type Place } from '../model.ts';
import { textLocked } from '../review/actions.ts';
type SpellingWord = Place & { word: string };
type Dictionary = Awaited<ReturnType<typeof loadDictionary>>;
type MarkedWord = ReturnType<Dictionary['markedWords']>[number];
const loadDictionary = () => import('../../proofing/spelling.ts');

export const CellSpelling = createContext<(at: Place) => MenuEntry[]>(() => []);

// Shared by every editor on the page: kept by paragraph, which is content.
const paragraphIssuesCache = new WeakMap<
  Paragraph,
  { dictionary: Dictionary; ignored: ReadonlySet<string>; issues: readonly MarkedWord[] }
>();

function cachedMarkedWords(
  paragraph: Paragraph,
  dictionary: Dictionary,
  ignored: ReadonlySet<string>,
): readonly MarkedWord[] {
  const cached = paragraphIssuesCache.get(paragraph);
  if (cached && cached.dictionary === dictionary && cached.ignored === ignored) {
    return cached.issues;
  }
  const issues = dictionary.markedWords(textOf(paragraph), ignored);
  paragraphIssuesCache.set(paragraph, { dictionary, ignored, issues });
  return issues;
}

export function useSpelling(content: RefObject<HTMLElement | null>) {
  const docState = useDocState();
  const index = useDocView((v) => v.index);
  const [dictionary, setDictionary] = useState<Dictionary>();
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
  const indexRef = useRef(index);
  const ignoredRef = useRef(ignored);
  const dictionaryRef = useRef(dictionary);
  const scheduleRef = useRef<(() => void) | undefined>(undefined);

  // Keep the MutationObserver and CSS.highlights entry alive across edits so squiggles never
  // flicker on keystrokes; only clear CSS.highlights when the editor unmounts.
  useEffect(() => {
    if (!dictionary || !globalThis.CSS?.highlights) return;
    const container = content.current;
    if (!container) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // This part's squiggles among the page's: another editor's stay.
    const owner = {};
    function run() {
      const liveIndex = indexRef.current;
      const dict = dictionaryRef.current;
      const root = container?.querySelector<HTMLElement>(
        '[contenteditable="true"][role="textbox"]',
      );
      if (!root || !liveIndex || !dict || !globalThis.CSS?.highlights) return;
      const liveIgnored = ignoredRef.current;
      const byId = piecesById(root);
      const ranges: AbstractRange[] = [];
      for (const id of byId.keys()) {
        const paragraph = liveIndex.paragraph(id);
        if (!paragraph) continue;
        for (const { at, word } of cachedMarkedWords(paragraph, dict, liveIgnored)) {
          const range = rangeOf(
            byId,
            { paragraph: id, at },
            { paragraph: id, at: at + word.length },
          );
          if (range) ranges.push(range);
        }
      }
      showHighlight('doc-spelling', owner, ranges);
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(run, 120);
    }
    scheduleRef.current = schedule;
    const observer = new MutationObserver(schedule);
    observer.observe(container, { childList: true, characterData: true, subtree: true });
    schedule();
    return () => {
      clearTimeout(timer);
      scheduleRef.current = undefined;
      observer.disconnect();
      showHighlight('doc-spelling', owner, undefined);
    };
  }, [content, dictionary]);

  // Sync latest index/ignored/dictionary refs and trigger an incremental debounced re-check
  // without tearing down the observer or deleting existing highlights.
  useEffect(() => {
    indexRef.current = index;
    ignoredRef.current = ignored;
    dictionaryRef.current = dictionary;
    scheduleRef.current?.();
  }, [index, ignored, dictionary]);

  return useMemo(() => {
    function accept(issue: SpellingWord, persist: boolean) {
      if (!dictionary) return;
      if (persist) dictionary.acceptWord(issue.word);
      setIgnored((previous) => new Set([...previous, dictionary.normalizeWord(issue.word)]));
    }

    return {
      entries(place: Place): MenuEntry[] {
        const p = docState.view().index?.paragraph(place.paragraph);
        const issue =
          p &&
          dictionary &&
          dictionary
            .markedWords(textOf(p), ignored)
            .find((w) => w.at <= place.at && place.at <= w.at + w.word.length);
        return issue && dictionary
          ? spellingEntries(
              docState,
              { ...issue, paragraph: place.paragraph },
              accept,
              dictionary.suggestions(issue.word),
            )
          : [];
      },
      async next(place: Place) {
        const { markedWords } = dictionary ?? (await loadDictionary());
        const live = docState.view().index;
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
  }, [ignored, dictionary, docState]);
}

function spellingEntries(
  docState: DocState,
  issue: SpellingWord,
  accept: (issue: SpellingWord, persist: boolean) => void,
  alternatives: string[],
): MenuEntry[] {
  if (textLocked(docState.view().mode)) return [];
  return [
    { type: 'heading', label: 'Spelling' },
    ...alternatives.map((label) => ({
      label,
      run: () => {
        const { index: live, finder: editing } = docState.view();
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
