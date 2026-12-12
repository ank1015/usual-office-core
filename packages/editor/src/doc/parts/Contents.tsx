import { useContext } from 'react';
import { DocumentFields } from './Fields.tsx';
import { singleLineRatio } from '../lineMetrics.ts';
import { styleOf } from '../model.ts';
import { bodySection, sectionsOf, formattedNumber, pageNumber } from '../sections.ts';
import { fontStack, wordFontWeight } from '../../editor/fonts.ts';
import type { Toc } from '@usual-office/core/docs';
import { useDocView } from '../docState.ts';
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
  const selected = useDocView((v) => v.selectedToc === toc.id);
  const fields = useContext(DocumentFields);
  const doc = fields?.body.doc;
  const before = doc?.blocks[(doc?.blocks.findIndex((b) => b.id === toc.id) ?? 0) - 1];
  const hasTitle =
    before?.kind === 'paragraph' &&
    /^(table of )?contents$/i.test(
      (before.runs ?? [])
        .map((r) => r.text)
        .join('')
        .trim(),
    );
  const options = toc.options;
  return (
    <nav
      aria-label="Table of Contents"
      className="doc-contents"
      contentEditable={false}
      tabIndex={commands ? 0 : undefined}
      data-toc={toc.id}
      aria-current={(commands && selected) || undefined}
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
        if (!entry && hasTitle) return null;
        if (!entry)
          return (
            <h2 key={key} data-toc-row={key} style={style}>
              Contents
            </h2>
          );
        const place = { paragraph: entry.paragraph, at: 0 };
        const physical = pageOf(layout.pieces, place);
        const section = doc ? (bodySection(doc, entry.paragraph) ?? 0) : 0;
        const sections = doc ? sectionsOf(doc) : [];
        const page =
          entry.cachedPage ??
          formattedNumber(
            pageNumber(sections, layout.sections?.starts ?? [0], section, physical),
            sections[section]?.page.section?.numberFormat,
          );
        const omit = options?.omitPageLevels;
        const showPage =
          options?.pageNumbers !== false &&
          !(omit && entry.level >= omit[0] && entry.level <= omit[1]);
        const keyStyle = 'TOC ' + entry.level;
        const look = fields?.styles && styleOf(fields.styles, { id: '', style: keyStyle });
        const previous = toc.entries?.[i - 2],
          next = toc.entries?.[i];
        const prevLook = previous && fields?.styles?.get('TOC ' + previous.level);
        const context = look?.settings?.contextualSpacing;
        const spaceBefore =
          context && previous?.level === entry.level
            ? 0
            : Math.max(0, (look?.spaceBefore ?? 0) - (prevLook?.spaceAfter ?? 0));
        return (
          <a
            key={key}
            href={
              !entry.paragraph || options?.hyperlinks === false ? undefined : '#' + entry.paragraph
            }
            aria-label={showPage ? entry.text + ' ' + page : entry.text}
            data-toc-row={key}
            data-style={keyStyle}
            style={{
              ...style,
              paddingLeft: (look?.indentLeft ?? (entry.level - 1) * 11) + 'pt',
              ...(look && {
                fontFamily: fontStack(look.font),
                fontSize: look.size + 'pt',
                fontWeight: wordFontWeight(look.font, look.bold),
                fontStyle: look.italic ? 'italic' : 'normal',
                color: look.color,
                lineHeight:
                  look.settings?.lineRule === 'exact'
                    ? look.lineSpacing + 'pt'
                    : look.settings?.lineRule === 'atLeast'
                      ? Math.max(look.lineSpacing, look.size * singleLineRatio(look.font)) + 'pt'
                      : look.lineSpacing * singleLineRatio(look.font),
                fontVariantLigatures: 'none',
                paddingTop: spaceBefore + 'pt',
                paddingBottom:
                  (context && next?.level === entry.level ? 0 : look.spaceAfter) + 'pt',
              }),
            }}
            onClick={(e) => {
              e.preventDefault();
              if (
                entry.paragraph &&
                options?.hyperlinks !== false &&
                (e.ctrlKey || e.metaKey || e.detail === 0)
              )
                commands?.go(place);
            }}
          >
            <span>{entry.text}</span>
            {showPage && (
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
                {options?.rightAlign === false && options?.separator && (
                  <span>{options.separator}</span>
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
