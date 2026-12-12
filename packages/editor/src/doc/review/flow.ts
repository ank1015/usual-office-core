import type { MeasuredParagraph } from '../layout.ts';

/** In the accepted view two model paragraphs can share a line. Count that line
 * once, retaining both paragraph IDs for carets, anchors and page break offsets. */
export function joinedFlow(measured: MeasuredParagraph, first: HTMLElement | undefined) {
  if (!first) return measured;
  const previous = first.previousElementSibling;
  const continues = previous instanceof HTMLElement && previous.hasAttribute('data-joined');
  const joins = first.hasAttribute('data-joined');
  if (!continues && !joins) return measured;
  const lines = [...measured.lines];
  if (continues) {
    const before = Array.from(previous.getClientRects()).at(-1);
    const here = first.getClientRects()[0];
    if (before && here && here.top < before.bottom && before.top < here.bottom) lines[0] = 0;
  }
  return {
    ...measured,
    lines,
    before: continues ? 0 : measured.before,
    after: joins ? 0 : measured.after,
    columnBreakBefore: !continues && measured.columnBreakBefore,
    pageBreakBefore: !continues && measured.pageBreakBefore,
  };
}
