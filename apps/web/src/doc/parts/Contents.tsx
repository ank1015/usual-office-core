import type { Toc } from '@usual-office/core';
import { docView } from '../docState.ts';
import { columnStyle } from '../columns.ts';
import { pageOf, type PageLayout } from '../Piece.tsx';
import type { PartCommands } from './commands.ts';

// Synthetic layout keys are separate from engine paragraph IDs.
export const tocRow = (toc: Toc, row: number) => JSON.stringify(['contents', toc.id, row]);

export function Contents({
  toc,
  layout,
  commands,
  printPage,
}: {
  toc: Toc;
  layout: PageLayout;
  commands?: PartCommands | undefined;
  printPage?: number;
}) {
  const options = toc.options;
  return (
    <nav
      aria-label="Table of Contents"
      className="doc-contents"
      contentEditable={false}
      tabIndex={commands ? 0 : undefined}
      data-toc={toc.id}
      aria-current={(commands && docView().selectedToc === toc.id) || undefined}
      onFocus={(e) => {
        if (e.target !== e.currentTarget || !commands) return;
        // Mouseup also reads the native selection. The old text caret belongs to another block.
        document.getSelection()?.removeAllRanges();
        commands.selectContents(toc.id);
      }}
      onMouseDown={(e) => {
        if (!commands || e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
      }}
      onKeyDownCapture={(e) => {
        if (!commands || e.target !== e.currentTarget) return;
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          e.stopPropagation();
          commands.contents(true);
        } else if (e.key === 'Escape' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          commands.leaveContents(toc.id, e.key === 'ArrowLeft');
        }
      }}
    >
      {[undefined, ...(toc.entries ?? [])].map((entry, i) => {
        const key = tocRow(toc, i);
        const piece = layout.pieces.get(key)?.[0];
        if (printPage !== undefined && printPage !== (piece?.page ?? 0)) return null;
        const style = {
          ...columnStyle(piece ?? {}),
          marginTop: printPage === undefined && piece?.column === undefined ? piece?.margin : 0,
        };
        if (!entry)
          return (
            <h2 key={key} data-toc-row={key} style={style}>
              Contents
            </h2>
          );
        const place = { paragraph: entry.paragraph, at: 0 };
        const page = pageOf(layout.pieces, place) + 1;
        return (
          <a
            key={key}
            href={options?.hyperlinks === false ? undefined : '#' + entry.paragraph}
            aria-label={options?.pageNumbers === false ? entry.text : entry.text + ' ' + page}
            data-toc-row={key}
            style={{ ...style, paddingLeft: (entry.level - 1) * 16 }}
            onClick={(e) => {
              e.preventDefault();
              if (options?.hyperlinks !== false && (e.ctrlKey || e.metaKey || e.detail === 0))
                commands?.go(place);
            }}
          >
            <span>{entry.text}</span>
            {options?.pageNumbers !== false && (
              <>
                {options?.rightAlign !== false && (
                  <span
                    className="doc-dots"
                    style={{
                      borderBottomStyle: (
                        {
                          none: 'none',
                          dot: 'dotted',
                          hyphen: 'dashed',
                          underscore: 'solid',
                        } as const
                      )[options?.leader ?? 'dot'],
                    }}
                  />
                )}
                <span>{page}</span>
              </>
            )}
          </a>
        );
      })}
    </nav>
  );
}
