import { useRef } from 'react';
import { pixels } from '../pages.ts';
import { runTable } from './actions.ts';
import type { DocTable } from '@usual-office/core';

export function ColumnBorder({ table, column }: { table: DocTable; column: number }) {
  const drag = useRef<{ x: number; scale: number } | null>(null);
  function change(delta: number) {
    runTable((index, selection, sheet) => {
      const live = index.tables.get(table.id)?.table;
      if (!live || live.columns.length !== table.columns.length) return;
      const columns = [...live.columns];
      const next = columns[column + 1];
      const width = columns[column];
      if (width === undefined) return;
      const move = Math.max(
        Math.min(12, width) - width,
        Math.min(delta, next === undefined ? Infinity : next - Math.min(12, next)),
      );
      if (move === 0) return;
      columns[column] = width + move;
      if (next !== undefined) columns[column + 1] = next - move;
      return {
        ops: [{ type: 'setTable', sheet, table: table.id, settings: { columns } }],
        selection,
      };
    });
  }
  return (
    <span
      className="doc-col-border"
      role="separator"
      aria-label={`Resize column ${column + 1}`}
      aria-orientation="vertical"
      contentEditable={false}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const el = e.currentTarget;
        const box = el.closest('table');
        if (!box) return;
        drag.current = {
          x: e.clientX,
          scale:
            box.getBoundingClientRect().width / pixels(table.columns.reduce((a, b) => a + b, 0)),
        };
        el.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (drag.current)
          e.currentTarget.style.transform = `translateX(${(e.clientX - drag.current.x) / drag.current.scale}px)`;
      }}
      onLostPointerCapture={(e) => {
        drag.current = null;
        e.currentTarget.style.transform = '';
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        change((e.clientX - drag.current.x) / pixels(drag.current.scale));
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
    />
  );
}
