import { useSyncExternalStore } from 'react';

import { type CellLook, TEXT_PADDING } from './cellStyle.ts';
import { useEditor } from './editor.tsx';
import { FormulaText } from './formula/FormulaText.tsx';
import { isFormula } from './formula/tokens.ts';

/**
 * The text being typed in a cell, as Sheets' in-cell editor shows it: over the cells to its
 * right as it grows, and at the view's edge wrapped onto more lines, growing down. A cell set to
 * wrap wraps at its own width. Typed in the cell, it shows the caret where the input has it, as
 * Excel does: a see-through copy of the text with the caret in it lies over the shown one, so it
 * wraps as that does.
 */
export function CellEditor({
  text,
  look,
  width,
  height,
  room,
}: {
  text: string;
  look: CellLook;
  width: number;
  height: number;
  /** How far there is to the view's edge on the right. */
  room: number;
}) {
  const { edit } = useEditor();
  const session = useSyncExternalStore(edit.subscribe, edit.get);
  const caret =
    session?.place === 'cell' && session.text === text
      ? Math.min(session.caret, text.length)
      : undefined;
  const completion = caret === undefined ? undefined : session?.completion;
  return (
    <span
      className="grid-editor"
      style={{
        ...look.text,
        width: 'max-content',
        height: 'auto',
        minWidth: width,
        maxWidth: look.wrap === 'wrap' ? width : Math.max(width, room),
        minHeight: height,
        maxHeight: 'none',
        justifyContent: look.box.justifyContent,
        paddingInline: Math.min(TEXT_PADDING, (width - 1) / 2),
      }}
    >
      <span>
        {completion !== undefined ? (
          <>
            {text.slice(0, completion)}
            <span className="grid-editor-completion">{text.slice(completion)}</span>
          </>
        ) : isFormula(text) ? (
          <FormulaText text={text} />
        ) : (
          text
        )}
      </span>
      {caret !== undefined && (
        <span className="grid-editor-caret" aria-hidden="true">
          {/* The text is drawn by CSS from the attributes: it is not the cell's text twice. */}
          <span data-before={text.slice(0, caret)} data-after={text.slice(caret)}>
            <i key={caret} />
          </span>
        </span>
      )}
    </span>
  );
}
