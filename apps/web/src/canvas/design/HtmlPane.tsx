// The HTML tab (CANVAS-EDIT-020): the primary picked element's source form, or with a frame
// selected the frame's whole source. Typing commits 700 ms after the last key and on leaving the
// field, joined into one undo step; a refusal leaves the text and shows its message. A
// tag-changing replaceElement gives the element a new id: the editor follows it without remounting,
// and text still waiting to commit is committed before the editor goes.
import { CoreError, type Op } from '@usual-office/core/canvas';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  GESTURE_CONFLICT,
  useCanvasSession,
  useCanvasView,
  type CanvasSession,
  type CanvasView,
} from '../session.ts';

const selectGeneration = (view: CanvasView) => view.generation;
import './design.css';

const COMMIT_MS = 700;

type Target = { frame: string; element: string | null };

/**
 * How many elements the browser reads some HTML as. An element's HTML must be one element.
 */
// spec: the engine's replaceElement takes `<p><div>…</div></p>` as three elements (an empty `p`,
// the `div` and another `p`) instead of refusing it with invalid_structure (CANVAS-EDIT-020), so
// the pane refuses HTML that the browser does not read as one element before sending it.
export function rootCount(html: string): number {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content.children.length;
}

function sourceOf(session: CanvasSession, target: Target): string {
  try {
    return target.element
      ? session.canvas.elementHtml(target.frame, target.element, { form: 'source' })
      : session.canvas.frameHtml(target.frame, { form: 'source' });
  } catch {
    return '';
  }
}

export function HtmlPane({ session }: { session: CanvasSession }) {
  const view = useCanvasSession(session);
  const target: Target | null = view.picked
    ? { frame: view.picked.frame, element: view.picked.elements.at(-1) ?? null }
    : view.selection.length === 1 && view.selection[0]
      ? { frame: view.selection[0], element: null }
      : session.page && session.mirror.frames[0]
        ? { frame: session.mirror.frames[0].id, element: null }
        : null;
  // An element the editor replaced keeps the key it was opened with.
  const [followed, setFollowed] = useState<{ frame: string; to: string; key: string } | null>(null);
  const plain = target ? `${target.frame}:${target.element ?? ''}` : '';
  const key =
    followed && target && target.frame === followed.frame && target.element === followed.to
      ? followed.key
      : plain;
  const follow = useCallback(
    (frame: string, to: string, opened: string) => setFollowed({ frame, to, key: opened }),
    [],
  );
  return target ? (
    <HtmlEditor key={key} session={session} target={target} opened={key} onFollow={follow} />
  ) : null;
}

function HtmlEditor({
  session,
  target,
  opened,
  onFollow,
}: {
  session: CanvasSession;
  target: Target;
  /** The key the editor was mounted with. */
  opened: string;
  onFollow: (frame: string, to: string, opened: string) => void;
}) {
  // The source is read again when the canvas changes, not when the stage pans or zooms.
  useCanvasView(session, selectGeneration);
  const [element, setElement] = useState(target.element);
  // One undo step for the whole session of typing, across a replacement's new id.
  const [join] = useState(() =>
    target.element ? `html:${target.frame}:${target.element}` : `code:${target.frame}`,
  );
  // The typed text not yet committed, for the flush when the editor goes.
  const pending = useRef<string | null>(null);
  // The text as typed, while it differs from what is stored; else the stored source shows, so a
  // change from elsewhere replaces it unless the field is being typed in.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The frame's revision the typing began from (CANVAS-AGENT-004): a change from elsewhere since
  // refuses the next commit once, and the typing then goes on from what is stored.
  const shown = useRef<number | undefined>(undefined);
  const stored = sourceOf(session, { ...target, element });
  const revision = () => session.mirror.frame(target.frame)?.revision;

  /** Applies the text; whether it is stored now. `follow` picks an element that replaced it. */
  const commit = (html: string, follow = true): boolean => {
    clearTimeout(timer.current);
    pending.current = null;
    if (html === sourceOf(session, { ...target, element })) {
      setError(null);
      return true;
    }
    if (element && rootCount(html) !== 1) {
      setError('invalid_structure: The HTML must be one element, as the browser reads it.');
      return false;
    }
    const op: Op = element
      ? { type: 'replaceElement', frame: target.frame, element, html }
      : { type: 'setDocument', frame: target.frame, html };
    try {
      const began = shown.current ?? revision();
      const applied = session.applyOrThrow(op, {
        join,
        ...(began !== undefined && { ifRevision: { [target.frame]: began } }),
      });
      shown.current = revision();
      setError(null);
      // Identity keeps the element's id (CANVAS-EL-007); when it was replaced, follow the new one.
      const change = applied.changes.find((c) => c.frame === target.frame)?.elements;
      const next = change?.added[0];
      if (element && change?.removed.includes(element) && next && follow) {
        setElement(next);
        onFollow(target.frame, next, opened);
        session.pick({ frame: target.frame, elements: [next] });
      }
      return true;
    } catch (e) {
      if (e instanceof CoreError && e.code === 'conflict') {
        shown.current = revision();
        setError(GESTURE_CONFLICT);
        return false;
      }
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  // Leaving with text still waiting: commit it now, without moving the pick.
  const flush = useRef(commit);
  useEffect(() => {
    flush.current = commit;
  });
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (pending.current !== null) flush.current(pending.current, false);
    },
    [],
  );

  return (
    <div className="cv-ed-html">
      <textarea
        className="cv-ed-code"
        aria-label={element ? 'Element HTML' : 'Frame HTML'}
        spellCheck={false}
        value={draft ?? stored}
        readOnly={session.viewing}
        onChange={(e) => {
          const html = e.currentTarget.value;
          if (draft === null) shown.current = revision();
          setDraft(html);
          pending.current = html;
          clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(html), COMMIT_MS);
        }}
        onBlur={(e) => {
          if (commit(e.currentTarget.value)) {
            setDraft(null);
            shown.current = undefined;
          }
        }}
        onKeyDown={(e) => e.stopPropagation()}
      />
      {error ? (
        <p className="cv-field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
