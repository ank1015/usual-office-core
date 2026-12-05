import type { CSSProperties } from 'react';

import { RunLink } from './RunLink.tsx';

export function CellValue({
  at,
  reference,
  value,
  active,
  style,
  link,
}: {
  at: number;
  reference: string;
  value: string;
  active: boolean;
  style: CSSProperties;
  link?: string | undefined;
}) {
  return (
    <span
      className="doc-cell-value"
      role="group"
      aria-label={`Cell value ${reference}`}
      data-at={at}
      data-doc-object="cell"
      data-active={active || undefined}
      style={style}
      contentEditable={false}
      onClick={(event) => {
        const field = event.currentTarget;
        const root = field.closest<HTMLElement>('[contenteditable=true]');
        const selection = field.ownerDocument.getSelection();
        if (
          !root ||
          !selection ||
          !field.parentNode ||
          event.shiftKey ||
          event.metaKey ||
          event.ctrlKey
        )
          return;
        // A drag across the field already has a text selection of its own.
        if (
          !selection.isCollapsed &&
          !(field.contains(selection.anchorNode) && field.contains(selection.focusNode))
        )
          return;
        const box = field.getBoundingClientRect();
        const edge = new Range();
        edge.selectNode(field);
        edge.collapse(event.clientX < box.left + box.width / 2);
        root.focus({ preventScroll: true });
        selection.collapse(edge.startContainer, edge.startOffset);
      }}
    >
      {link === undefined ? (
        value
      ) : (
        <RunLink address={link} style={style}>
          {value}
        </RunLink>
      )}
    </span>
  );
}
