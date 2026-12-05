import type { DrawingShape, DocObject } from '@usual-office/core';
import { useContext, useState } from 'react';
import {
  Button,
  MenuButton,
  openDialog,
  RibbonDialog,
  RibbonField,
} from '../../editor/ribbon/controls.tsx';
import { docView, useDocView } from '../docState.ts';
import { deleteRange } from '../edits.ts';
import { ParagraphPieces } from '../parts/ParagraphPieces.tsx';
import { DocumentFields } from '../parts/Fields.tsx';
import { caretAt, stylesByName, type Place } from '../model.ts';
import { floating } from './placement.ts';
import { pictureSelection } from './edits.ts';

const shapes = [
  ['Line', 'line'],
  ['Rectangle', 'rect'],
  ['Oval', 'ellipse'],
  ['Right Arrow', 'rightArrow'],
  ['Callout', 'wedgeRectCallout'],
] as const;
function TextBoxDialog({
  paragraphs,
  close,
  save,
  editInDocument,
}: {
  paragraphs: string[];
  close: () => void;
  save: (ps: string[]) => void;
  editInDocument?: (ps: string[]) => void;
}) {
  const [value, setValue] = useState(paragraphs.join('\n'));
  return (
    <RibbonDialog
      title="Text Box"
      buttons={
        editInDocument && (
          <button
            type="button"
            onClick={() => {
              close();
              editInDocument(value.split('\n'));
            }}
          >
            Edit in document
          </button>
        )
      }
      close={close}
      submit={() => {
        save(value.split('\n'));
        close();
      }}
    >
      <RibbonField label="Text box paragraphs">
        <textarea autoFocus rows={5} value={value} onChange={(e) => setValue(e.target.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}
export function ShapeCommands() {
  const { finder, mode } = useDocView();
  function insert(preset: string, textBox = false) {
    const index = finder?.current(),
      at = finder?.selection();
    if (!at || !index || mode === 'Viewing') return;
    const { start, end } = index.ordered(at);
    const save = (paragraphs?: string[]) => {
      if (finder?.current() !== index) return;
      const object: DocObject = {
        kind: 'shape',
        preset,
        width: 144,
        height: preset === 'line' ? 6 : 72,
        anchor: floating(),
        fill: textBox ? '#FFFFFF' : '#4472C4',
        ...(paragraphs && { paragraphs }),
      };
      finder.perform({
        ops: [
          ...deleteRange(index, start, end),
          { type: 'insertText', ...start, text: '\uFFFC', marks: { object } },
        ],
        selection: pictureSelection(start),
      });
    };
    if (textBox)
      openDialog((close) => <TextBoxDialog paragraphs={['']} close={close} save={save} />);
    else save();
  }
  return (
    <>
      <MenuButton
        label="Shapes"
        text
        icon="insert:pictures"
        disabled={mode === 'Viewing'}
        menu={() => shapes.map(([label, preset]) => ({ label, run: () => insert(preset) }))}
      />
      <Button
        label="Text Box"
        text
        onClick={() => insert('rect', true)}
        disabled={mode === 'Viewing'}
      />
    </>
  );
}
export function ShapeObject({ shape, place }: { shape: DrawingShape; place: Place }) {
  const { selection, mode, finder, styles } = useDocView();
  const fields = useContext(DocumentFields);
  const story = shape.story;
  const active = !!story?.paragraphs.some((p) => p.id === selection?.focus.paragraph);
  const selected =
    selection?.anchor.paragraph === place.paragraph &&
    selection.anchor.at === place.at &&
    selection.focus.paragraph === place.paragraph &&
    selection.focus.at === place.at + 1;
  const ink = shape.fill ?? (story || shape.paragraphs ? 'white' : '#4472c4');
  const style = { width: shape.width + 'pt', height: shape.height + 'pt' };
  function edit() {
    if (!finder || mode === 'Viewing') return;
    if (story?.paragraphs[0]) {
      if (!active) finder.select(caretAt({ paragraph: story.paragraphs[0].id, at: 0 }));
      return;
    }
    if (!shape.paragraphs) return;
    const index = finder.current();
    openDialog((close) => (
      <TextBoxDialog
        paragraphs={shape.paragraphs ?? []}
        editInDocument={(lines) => {
          if (finder.current() !== index) return;
          const { paragraphs: _, ...drawing } = shape;
          const paragraphs = lines.map((text) => ({
            id: crypto.randomUUID(),
            style: 'Normal',
            runs: text ? [{ text }] : [],
          }));
          const id = paragraphs[0]?.id;
          if (id)
            finder.perform({
              ops: [
                {
                  type: 'formatText',
                  paragraph: place.paragraph,
                  from: place.at,
                  to: place.at + 1,
                  marks: {
                    drawing: {
                      ...drawing,
                      kind: 'shape',
                      story: { id: crypto.randomUUID(), paragraphs },
                    },
                  },
                },
              ],
              selection: caretAt({ paragraph: id, at: 0 }),
            });
        }}
        close={close}
        save={(paragraphs) => {
          if (finder.current() === index)
            finder.perform({
              ops: [
                {
                  type: 'formatText',
                  paragraph: place.paragraph,
                  from: place.at,
                  to: place.at + 1,
                  marks: { drawing: { ...shape, kind: 'shape', paragraphs } },
                },
              ],
              selection: pictureSelection(place),
            });
        }}
      />
    ));
  }
  return (
    <span
      className="doc-shape"
      style={style}
      role={shape.decorative ? 'presentation' : 'img'}
      aria-label={
        shape.decorative
          ? undefined
          : shape.alt ||
            (story || shape.paragraphs
              ? 'Text Box'
              : (shapes.find(([, key]) => key === shape.preset)?.[0] ?? 'Shape'))
      }
      data-selected={selected || undefined}
      onClick={(event) => {
        if (active || (event.target as Element).closest('[data-box-text]')) return;
        docView().finder?.select(pictureSelection(place));
      }}
      onDoubleClick={edit}
    >
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        fill={ink}
        stroke="#305780"
      >
        {shape.preset === 'ellipse' ? (
          <ellipse cx="50" cy="50" rx="49" ry="49" />
        ) : shape.preset === 'line' ? (
          <path d="M0 50H100" vectorEffect="non-scaling-stroke" />
        ) : shape.preset === 'rightArrow' ? (
          <path d="M1 25H60V1L99 50 60 99V75H1Z" />
        ) : shape.preset === 'wedgeRectCallout' ? (
          <path d="M1 1H99V77H48L22 99 28 77H1Z" />
        ) : (
          <rect x=".5" y=".5" width="99" height="99" />
        )}
      </svg>
      {story && (
        <span
          data-box-text
          className="doc-box-content"
          role="textbox"
          aria-label="Text box content"
          aria-multiline="true"
          contentEditable={active && mode !== 'Viewing'}
          suppressContentEditableWarning
          data-active-surface={active || undefined}
          onClick={(event) => {
            if (active) return;
            event.stopPropagation();
            const p =
              (event.target as Element).closest<HTMLElement>('p[data-p]')?.dataset['p'] ??
              story.paragraphs[0]?.id;
            if (p) finder?.select(caretAt({ paragraph: p, at: 0 }));
          }}
        >
          {story.paragraphs.map((p) => (
            <ParagraphPieces
              key={p.id}
              paragraph={p}
              fields={fields}
              selected={selection}
              styles={stylesByName(styles)}
            />
          ))}
        </span>
      )}
      {shape.paragraphs && (
        <span className="doc-box-content">
          {shape.paragraphs.map((p, i) => (
            <span key={i}>{p || '\u00a0'}</span>
          ))}
        </span>
      )}
    </span>
  );
}
