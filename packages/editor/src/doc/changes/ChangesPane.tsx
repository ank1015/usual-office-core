// Show Changes (DOCS-REVIEW-002), as Word's: a card for each place edited, newest first, with who
// edited it and when, what was done, and the paragraph's words as they are now. A card goes to
// its paragraph; one whose paragraph is gone says so.

import { useMemo } from 'react';

import type { HistoryEntry } from '@usual-office/session/indexeddb';
import { Byline } from '../../editor/comments/CommentCard.tsx';
import { commentTime } from '../../editor/comments/time.ts';
import { useEditorFocus } from '../../editor/editorFocus.ts';
import { useFileInfo, useFileStatus } from '../../editor/fileInfo.ts';
import { openPane } from '../../editor/ribbon/hosts.tsx';
import { isBuiltIn } from '../../extensions/registry.ts';
import { currentEditor, type EditorInstance } from '../../host.tsx';
import { useDocView } from '../docState.ts';
import { caretAt, OBJECT_CHARACTER, textOf } from '../model.ts';
import { allParagraphs } from '../parts/indexes.ts';
import { changeCards } from './history.ts';
import './changes.css';

/** Past it, a card's words are cut, as Word's. */
const SHOWN = 160;

/** When a change was made, as Word's: just now, minutes ago within the hour, else the time. */
export function changeTime(at: number, now = Date.now()) {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return new Intl.RelativeTimeFormat(undefined).format(-minutes, 'minute');
  return commentTime(at, { now });
}

function excerpt(text: string) {
  const plain = text.replaceAll(OBJECT_CHARACTER, '').replace(/\s+/g, ' ').trim();
  return plain.length > SHOWN ? `${plain.slice(0, SHOWN).trimEnd()}…` : plain;
}

const EMPTY_HISTORY: HistoryEntry[] = [];

function Changes() {
  const focusEditor = useEditorFocus();
  const file = useFileInfo();
  const liveStatus = useFileStatus(file?.id);
  const body = useDocView((v) => v.body);
  const finder = useDocView((v) => v.finder);
  const index = useMemo(() => body && allParagraphs(body), [body]);
  const history = liveStatus?.history ?? file?.history ?? EMPTY_HISTORY;
  const cards = useMemo(() => changeCards(history), [history]);
  if (cards.length === 0) {
    return <p className="doc-changes-empty">There are no changes in this file.</p>;
  }
  return (
    <ul className="doc-changes" aria-label="Changes">
      {cards.map((card) => {
        const paragraph =
          card.paragraph === undefined ? undefined : index?.paragraph(card.paragraph);
        const words = paragraph === undefined ? undefined : excerpt(textOf(paragraph));
        const go =
          paragraph === undefined
            ? undefined
            : () => {
                finder?.select(caretAt({ paragraph: paragraph.id, at: 0 }));
                focusEditor();
              };
        const content = (
          <>
            <Byline author={card.author ?? 'You'}>
              <time className="comment-time" dateTime={new Date(card.at).toISOString()}>
                {changeTime(card.at)}
              </time>
            </Byline>
            <span className="doc-change-what">{card.summary}</span>
            {card.paragraph === undefined ? null : paragraph === undefined ? (
              <span className="doc-change-text" data-gone="">
                This text is no longer in the document.
              </span>
            ) : words ? (
              <span className="doc-change-text">{words}</span>
            ) : null}
          </>
        );
        return (
          <li key={`${card.at}:${card.paragraph ?? ''}`}>
            {go ? (
              <button type="button" className="doc-change" onClick={go}>
                {content}
              </button>
            ) : (
              <div className="doc-change">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Show Changes: none while a host replaces the built-in changes (extensions/builtIns.ts). */
export function openChanges(editor: EditorInstance = currentEditor()) {
  if (!isBuiltIn(editor, 'usual-office.changes')) return;
  openPane({ id: 'changes', title: 'Changes', render: () => <Changes /> }, editor);
}
