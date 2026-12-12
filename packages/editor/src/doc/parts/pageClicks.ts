import { type MouseEvent, useRef } from 'react';
import { useDocState } from '../docState.ts';
import { placeAtPoint } from '../dom.ts';

export function usePartClicks() {
  const docState = useDocState();
  const noteClick = useRef<EventTarget | null>(null);
  // Following a note scrolls immediately. The second click of a double-click can
  // land on a different element at the same screen position.
  function continuedNoteClick(e: MouseEvent) {
    if (e.detail !== 2 || !noteClick.current || e.target === noteClick.current) return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return {
    onMouseDownCapture: continuedNoteClick,
    onClickCapture(e: MouseEvent) {
      if (continuedNoteClick(e)) return;
      noteClick.current =
        e.detail === 1 &&
        e.target instanceof Element &&
        e.target.closest('.doc-note-label, .doc-note-mark')
          ? e.target
          : null;
    },
    onDoubleClick(e: MouseEvent<HTMLDivElement>) {
      if (
        continuedNoteClick(e) ||
        !(e.target instanceof Element) ||
        e.target.closest('.doc-margin, .doc-note, .doc-review-card, .doc-contents, button')
      )
        return;
      const content = e.currentTarget;
      if (!content.querySelector('.doc-margin [data-active-surface]')) return;
      // The continuous editing surface also spans the grey gaps between pages.
      const onPaper = Array.from(content.parentElement?.querySelectorAll('.doc-page') ?? []).some(
        (page) => {
          const box = page.getBoundingClientRect();
          return (
            box.left <= e.clientX &&
            e.clientX <= box.right &&
            box.top <= e.clientY &&
            e.clientY <= box.bottom
          );
        },
      );
      const body = content.querySelector<HTMLElement>('.doc-body-input');
      const at = onPaper && body && placeAtPoint(body, e.clientX, e.clientY);
      if (at) docState.view().parts?.go(at);
    },
  };
}
