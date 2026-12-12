import type { DocNote, DocPart, Paragraph } from '@usual-office/core/docs';
import { type MouseEvent, memo, useContext } from 'react';
import { sectionsOf, pageNumber, variantOf, marginOf } from '../sections.ts';
import { pageStyles } from '../DocPages.tsx';
import { columnStyle } from '../columns.ts';
import { placeAtPoint } from '../dom.ts';

import type { DocIndex, DocSelection, Styles } from '../model.ts';
import { samePageSetup, pageTop, pixels } from '../pages.ts';
import { type PageLayout } from '../Piece.tsx';
import type { PartCommands } from './commands.ts';
import { NOTE_RULE } from './footnoteLayout.ts';
import { endnoteGroups, endnoteRule, noteLabel, noteName, partsOf, type Part } from './indexes.ts';
import {
  ParagraphPieces,
  sameParagraphPieces,
  type ParagraphPiecesProps,
} from './ParagraphPieces.tsx';
import { DocumentFields, type Fields } from './Fields.tsx';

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

function storyParagraphs(
  paragraphs: Paragraph[],
  drawing: PartsDrawing,
  fields: Fields,
  page: number,
  editing: boolean,
  layout?: PageLayout,
) {
  return paragraphs.map((paragraph): ParagraphPiecesProps => ({
    paragraph,
    fields,
    styles: drawing.styles,
    page,
    layout,
    selected: editing ? drawing.selected : undefined,
    again: drawing.redrawn?.get(paragraph.id) ?? 0,
    ...(layout && drawing.printPage !== undefined && { printPage: drawing.printPage }),
  }));
}

function sameStory(a: ParagraphPiecesProps[], b: ParagraphPiecesProps[]) {
  return (
    a.length === b.length &&
    a.every((p, i) => b[i] && p.paragraph.id === b[i].paragraph.id && sameParagraphPieces(p, b[i]))
  );
}

function drawParagraph(p: ParagraphPiecesProps) {
  return <ParagraphPieces key={p.paragraph.id} {...p} />;
}

export function pageMargins(drawing: PartsDrawing, fields: Fields, page: number) {
  const { body, active, commands, printPage } = drawing;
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
  const inMargin = !!active && 'margin' in active;
  const editing = inMargin && drawing.marginPage === page ? active.margin : undefined;
  const paragraphs = (part: DocPart) =>
    storyParagraphs(
      marginOf(body.doc, sections, i, part, variant).paragraphs,
      drawing,
      fields,
      page,
      editing === part,
    );
  return (
    <PageMargins
      key={page}
      page={page}
      section={i}
      setup={setup}
      start={start}
      commands={commands}
      left={
        printPage === undefined
          ? pixels((Math.max(...sections.map((s) => s.page.width)) - setup.width) / 2)
          : 0
      }
      inMargin={inMargin}
      editing={editing}
      header={paragraphs('header')}
      footer={paragraphs('footer')}
    />
  );
}

type MarginProps = {
  page: number;
  section: number;
  setup: PartsDrawing['body']['doc']['page'];
  start: number;
  left: number;
  commands: PartCommands | undefined;
  inMargin: boolean;
  editing: DocPart | undefined;
  header: ParagraphPiecesProps[];
  footer: ParagraphPiecesProps[];
};
const PageMargins = memo(
  function PageMargins(props: MarginProps) {
    const { page, section, setup, start, commands, left, inMargin } = props;
    return (['header', 'footer'] as const).map((part) => {
      const name = marginName(part, page);
      const editing = props.editing === part;
      const header = part === 'header';
      const distance = pixels((header ? setup.headerDistance : setup.footerDistance) ?? 36);
      const height = pixels(header ? setup.margins.top : setup.margins.bottom);
      const top = start + (header ? 0 : pixels(setup.height) - height);
      const open = (e: MouseEvent<HTMLDivElement>) => {
        if (!commands || editing) return;
        const place = placeAtPoint(e.currentTarget, e.clientX, e.clientY);
        commands.openMargin(part, page + 1, place, section);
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
            left,
          }}
          role={editing ? undefined : 'group'}
          aria-label={editing ? undefined : name}
          onDoubleClick={open}
          onClick={inMargin ? open : undefined}
        >
          <div
            className="doc-margin-text"
            data-margin-section={section}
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
            {props[part].map(drawParagraph)}
          </div>
        </div>
      );
    });
  },
  (a, b) =>
    a.page === b.page &&
    a.section === b.section &&
    samePageSetup(a.setup, b.setup) &&
    a.start === b.start &&
    a.left === b.left &&
    a.commands === b.commands &&
    a.inMargin === b.inMargin &&
    a.editing === b.editing &&
    sameStory(a.header, b.header) &&
    sameStory(a.footer, b.footer),
);

function drawNote(note: DocNote, drawing: PartsDrawing, fields: Fields, page: number) {
  const { commands, active, layout, printPage } = drawing;
  const label = noteLabel(note, drawing.body, layout.pieces);
  const editing = !!active && 'note' in active && active.note.id === note.id;
  const first = note.paragraphs[0];
  const at = first && layout.pieces.get(first.id)?.[0];
  return (
    <Note
      key={note.id}
      note={note}
      commands={commands}
      editing={editing}
      label={label}
      at={at}
      printPage={printPage}
      paragraphs={storyParagraphs(note.paragraphs, drawing, fields, page, editing, layout)}
    />
  );
}

type NoteProps = {
  note: DocNote;
  commands: PartCommands | undefined;
  editing: boolean;
  label: ReturnType<typeof noteLabel>;
  at: import('../Piece.tsx').PieceAt | undefined;
  printPage: number | undefined;
  paragraphs: ParagraphPiecesProps[];
};
const Note = memo(
  function Note({ note, commands, editing, label, at, printPage, paragraphs }: NoteProps) {
    const end = note.kind === 'end';
    const name = noteName(note, label);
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
          {paragraphs.map(drawParagraph)}
        </div>
      </div>
    );
  },
  (a, b) =>
    a.note === b.note &&
    a.commands === b.commands &&
    a.editing === b.editing &&
    a.label === b.label &&
    a.printPage === b.printPage &&
    JSON.stringify(a.at) === JSON.stringify(b.at) &&
    sameStory(a.paragraphs, b.paragraphs),
);

export function Endnotes({ drawing }: { drawing: PartsDrawing }) {
  const fields = useContext(DocumentFields);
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
        {notes.map((note) => drawNote(note, drawing, fields, 0))}
      </div>
    );
  });
}

export function Footnotes({ drawing }: { drawing: PartsDrawing }) {
  const fields = useContext(DocumentFields);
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
        {drawNote(note, drawing, fields, page)}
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
