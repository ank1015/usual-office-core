import type { DocNote, DocPart } from '@usual-office/core';
import { type MouseEvent, useContext } from 'react';
import { sectionsOf, pageNumber, variantOf, marginOf } from '../sections.ts';
import { pageStyles } from '../DocPages.tsx';
import { columnStyle } from '../columns.ts';
import { placeAtPoint } from '../dom.ts';

import type { DocIndex, DocSelection, Styles } from '../model.ts';
import { pageTop, pixels } from '../pages.ts';
import { type PageLayout } from '../Piece.tsx';
import type { PartCommands } from './commands.ts';
import { NOTE_RULE } from './footnoteLayout.ts';
import { endnoteGroups, endnoteRule, noteLabel, noteName, partsOf, type Part } from './indexes.ts';
import { ParagraphPieces } from './ParagraphPieces.tsx';
import { DocumentFields } from './Fields.tsx';

export type PartsDrawing = {
  body: DocIndex;

  selected?: DocSelection | undefined;
  styles: Styles;
  layout: PageLayout;
  commands?: PartCommands;
  active?: Part | undefined;
  marginPage?: number;
  marginSection?: number | undefined;
  redrawn?: ReadonlyMap<string, number>;
  printPage?: number;
  pageGap?: number;
};

export function marginName(part: DocPart, page: number) {
  return (part === 'header' ? 'Header' : 'Footer') + ', page ' + (page + 1);
}

export function PageMargins({ drawing, page }: { drawing: PartsDrawing; page: number }) {
  const fields = useContext(DocumentFields);
  const { body, styles, active, commands, redrawn, printPage } = drawing;
  const sections = sectionsOf(body.doc);
  const placement = drawing.layout.sections;
  const sheet = placement?.sheets[page];
  const i =
    active && 'margin' in active && drawing.marginPage === page
      ? (drawing.marginSection ?? sheet?.section ?? 0)
      : (sheet?.section ?? 0);
  const setup = sections[i]?.page ?? body.doc.page;
  const number = pageNumber(sections, placement?.starts ?? [0], i, page);
  const variant = variantOf(setup, page === (placement?.starts[i] ?? 0), number);
  const start = printPage === undefined ? (sheet?.top ?? pageTop(page, setup, drawing.pageGap)) : 0;
  return (['header', 'footer'] as const).map((part) => {
    const name = marginName(part, page);
    const editing =
      active && 'margin' in active && active.margin === part && drawing.marginPage === page;
    const header = part === 'header';
    const distance = pixels((header ? setup.headerDistance : setup.footerDistance) ?? 36);
    const height = pixels(header ? setup.margins.top : setup.margins.bottom);
    const top = start + (header ? 0 : pixels(setup.height) - height);
    const open = (e: MouseEvent<HTMLDivElement>) => {
      if (!commands || editing) return;
      const place = placeAtPoint(e.currentTarget, e.clientX, e.clientY);
      commands.openMargin(part, page + 1, place, i);
    };
    return (
      <div
        key={part}
        className="doc-margin"
        style={{
          ...pageStyles(setup),
          top,
          height,
          width: pixels(setup.width),
          left:
            printPage === undefined
              ? pixels((Math.max(...sections.map((s) => s.page.width)) - setup.width) / 2)
              : 0,
        }}
        role={editing ? undefined : 'group'}
        aria-label={editing ? undefined : name}
        onDoubleClick={open}
        onClick={active && 'margin' in active ? open : undefined}
      >
        <div
          className="doc-margin-text"
          data-margin-section={i}
          style={header ? { top: distance } : { bottom: distance }}
          role={editing ? 'textbox' : undefined}
          aria-label={editing ? name : undefined}
          aria-multiline={editing || undefined}
          data-active-surface={editing || undefined}
          contentEditable={!!editing}
          spellCheck
          lang="en-US"
          suppressContentEditableWarning
        >
          {marginOf(body.doc, sections, i, part, variant).paragraphs.map((paragraph) => (
            <ParagraphPieces
              key={paragraph.id}
              paragraph={paragraph}
              fields={fields}
              selected={editing ? drawing.selected : undefined}
              styles={styles}
              page={page}
              again={redrawn?.get(paragraph.id) ?? 0}
            />
          ))}
        </div>
      </div>
    );
  });
}

function Note({ note, drawing, page }: { note: DocNote; drawing: PartsDrawing; page: number }) {
  const fields = useContext(DocumentFields);
  const { commands, active, styles, layout, redrawn, printPage } = drawing;
  const label = noteLabel(note, drawing.body, layout.pieces);
  const name = noteName(note, label);
  const editing = active && 'note' in active && active.note.id === note.id;
  const end = note.kind === 'end';
  const first = note.paragraphs[0];
  const at = first && layout.pieces.get(first.id)?.[0];
  return (
    <div className="doc-note">
      {(printPage === undefined || printPage === (at?.page ?? 0)) && (
        <button
          type="button"
          className="doc-note-label"
          aria-label={name + ' reference'}
          style={
            end && at?.column !== undefined
              ? { ...columnStyle(at), width: undefined }
              : { top: end && printPage === undefined ? at?.margin : 0 }
          }
          onClick={() => commands?.toReference(note.id)}
        >
          {label}
        </button>
      )}
      <div
        role={commands ? 'textbox' : undefined}
        aria-label={name}
        aria-multiline="true"
        data-active-surface={editing || undefined}
        contentEditable={!!editing}
        spellCheck
        lang="en-US"
        suppressContentEditableWarning
        onMouseDown={(e) => {
          if (!commands || editing) return;
          e.preventDefault();
          const place = placeAtPoint(e.currentTarget, e.clientX, e.clientY);
          if (place) commands.go(place);
        }}
      >
        {note.paragraphs.map((paragraph) => (
          <ParagraphPieces
            key={paragraph.id}
            paragraph={paragraph}
            fields={fields}
            selected={editing ? drawing.selected : undefined}
            styles={styles}
            again={redrawn?.get(paragraph.id) ?? 0}
            layout={layout}
            page={page}
            {...(printPage !== undefined ? { printPage } : {})}
          />
        ))}
      </div>
    </div>
  );
}

export function Endnotes({ drawing }: { drawing: PartsDrawing }) {
  return [...endnoteGroups(drawing.body)].map(([section, notes]) => {
    const piece = drawing.layout.pieces.get(endnoteRule(section))?.[0];
    return (
      <div key={section} className="doc-endnotes">
        {(drawing.printPage === undefined || drawing.printPage === piece?.page) && (
          <div
            className="doc-endnote-rule"
            style={{
              ...columnStyle(piece ?? {}),
              height: NOTE_RULE,
              marginTop:
                drawing.printPage === undefined && piece?.column === undefined
                  ? piece?.margin
                  : undefined,
            }}
          />
        )}
        {notes.map((note) => (
          <Note key={note.id} note={note} drawing={drawing} page={0} />
        ))}
      </div>
    );
  });
}

export function Footnotes({ drawing }: { drawing: PartsDrawing }) {
  const { body, layout, printPage } = drawing;
  const { references, notes } = partsOf(body);
  const rules = new Map<number, number>();
  const continued = new Set<number>();
  const top = (page: number, y: number) =>
    pixels(
      (sectionsOf(body.doc)[layout.sections?.sheets[page]?.section ?? 0]?.page ?? body.doc.page)
        .margins.top,
    ) +
    y +
    (printPage === undefined
      ? (layout.sections?.sheets[page]?.top ?? pageTop(page, body.doc.page, drawing.pageGap))
      : 0);
  const rendered = [...references.keys()].map((id) => {
    const note = notes.get(id);
    if (note?.kind !== 'foot') return null;
    const pieces = note.paragraphs
      .flatMap((p) => layout.pieces.get(p.id) ?? [])
      .filter((piece) => printPage === undefined || piece.page === printPage);
    const start = pieces[0];
    if (printPage !== undefined && !start) return null;
    const first = layout.pieces.get(note.paragraphs[0]?.id ?? '')?.[0]?.page;
    for (const piece of pieces) {
      if (first !== undefined && piece.page > first) continued.add(piece.page);
      if (piece.noteTop !== undefined)
        rules.set(piece.page, Math.min(rules.get(piece.page) ?? Infinity, piece.noteTop));
    }
    const page = start?.page ?? 0;
    return (
      <div key={id} className="doc-footnote" style={{ top: top(page, start?.noteTop ?? 0) }}>
        <Note note={note} drawing={drawing} page={page} />
      </div>
    );
  });
  return (
    <>
      {rendered}
      {[...rules].map(([page, y]) => (
        <div
          key={page}
          className="doc-note-rule"
          data-continued={continued.has(page) || undefined}
          style={{ top: top(page, y - NOTE_RULE) }}
        />
      ))}
    </>
  );
}
