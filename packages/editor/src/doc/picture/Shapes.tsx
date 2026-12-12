import type { DrawingShape, DocObject } from '@usual-office/core/docs';
import { type ReactNode, useContext, useState } from 'react';
import {
  MenuButton,
  openDialog,
  RibbonDialog,
  RibbonField,
} from '../../editor/ribbon/controls.tsx';
import { useDocView, useDocState } from '../docState.ts';
import { deleteRange } from '../edits.ts';
import { ParagraphPieces } from '../parts/ParagraphPieces.tsx';
import { DocumentFields } from '../parts/Fields.tsx';
import { caretAt, stylesByName, type Place } from '../model.ts';
import { floating } from './placement.ts';
import { pictureSelection } from './edits.ts';
import { textLocked } from '../review/actions.ts';

/** Word's Shapes gallery, its headings and in each the shapes this editor draws. */
const SHAPE_GROUPS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  ['Lines', [['Line', 'line']]],
  ['Rectangles', [['Rectangle', 'rect']]],
  [
    'Basic Shapes',
    [
      ['Text Box', 'textBox'],
      ['Oval', 'ellipse'],
    ],
  ],
  ['Block Arrows', [['Right Arrow', 'rightArrow']]],
  ['Callouts', [['Callout', 'wedgeRectCallout']]],
];

/** Each shape's name, by its preset, for the shape's accessible name. */
const SHAPE_NAMES = new Map(
  SHAPE_GROUPS.flatMap(([, items]) => items.map(([label, preset]) => [preset, label] as const)),
);

/** Each shape drawn as Word's gallery draws it. */
function ShapeThumb({ preset }: { preset: string }) {
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 } as const;
  const path: Record<string, ReactNode> = {
    line: <path d="M4 18L18 4" {...line} />,
    rect: <rect x="3.5" y="5.5" width="15" height="11" {...line} />,
    textBox: (
      <>
        <rect x="3.5" y="4.5" width="15" height="13" {...line} />
        <path d="M7 8h8M11 8v6" {...line} />
      </>
    ),
    ellipse: <ellipse cx="11" cy="11" rx="7.5" ry="5.5" {...line} />,
    rightArrow: <path d="M3.5 8.5h9v-4l6 6.5-6 6.5v-4h-9z" {...line} />,
    wedgeRectCallout: <path d="M3.5 4.5h15v9h-8l-4 4v-4h-3z" {...line} />,
  };
  return (
    <svg viewBox="0 0 22 22" width="22" height="22" aria-hidden="true">
      {path[preset]}
    </svg>
  );
}

function ShapeGallery({ pick }: { pick: (preset: string) => void }) {
  return (
    <div className="doc-shape-gallery">
      {SHAPE_GROUPS.map(([heading, items]) => (
        <div key={heading}>
          <div className="x-menu-heading">{heading}</div>
          <div className="doc-shape-tiles">
            {items.map(([label, preset]) => (
              <button
                key={preset}
                type="button"
                role="menuitem"
                aria-label={label}
                data-tip={label}
                onClick={() => pick(preset)}
              >
                <ShapeThumb preset={preset} />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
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
  const docState = useDocState();
  const mode = useDocView((v) => v.mode);
  function insert(preset: string, textBox = false) {
    const { finder } = docState.view();
    const index = finder?.current(),
      at = finder?.selection();
    if (!at || !index || textLocked(mode)) return;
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
        icon="insert:shapes"
        disabled={textLocked(mode)}
        menu={() => [
          {
            type: 'custom',
            label: 'Shapes',
            render: (close) => (
              <ShapeGallery
                pick={(preset) => {
                  close();
                  // Word's Text Box is the first of its Basic Shapes: a white box to type in.
                  if (preset === 'textBox') insert('rect', true);
                  else insert(preset);
                }}
              />
            ),
          },
        ]}
      />
    </>
  );
}
export function ShapeObject({ shape, place }: { shape: DrawingShape; place: Place }) {
  const docState = useDocState();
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
    if (!finder || textLocked(mode)) return;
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
            (story || shape.paragraphs ? 'Text Box' : (SHAPE_NAMES.get(shape.preset) ?? 'Shape'))
      }
      data-selected={selected || undefined}
      onClick={(event) => {
        if (active || (event.target as Element).closest('[data-box-text]')) return;
        docState.view().finder?.select(pictureSelection(place));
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
          contentEditable={active && !textLocked(mode)}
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
