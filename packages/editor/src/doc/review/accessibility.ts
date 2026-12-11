import type { DocObject, MarkChanges, Op, Paragraph, Run } from '@usual-office/core/docs';
import {
  type DocIndex,
  type DocSelection,
  marksOf,
  shownMarks,
  styleOf,
  type Styles,
} from '../model.ts';
import { pageOfParagraph } from '../sections.ts';
import { partsOf } from '../parts/indexes.ts';
import { splitGrid } from '../table/split.ts';

type Action = { label: string; field?: string; ops: (value: string) => Op[] };
export type Finding = {
  title: string;
  severity: 'Errors' | 'Warnings';
  location: string;
  selection: DocSelection;
  actions: Action[];
};

function range(paragraph: string, from: number, to = from): DocSelection {
  return { anchor: { paragraph, at: from }, focus: { paragraph, at: to } };
}
function luminance(color: string) {
  const channel = (start: number) => {
    const v = parseInt(color.slice(start, start + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function formatAction(selection: DocSelection, marks: MarkChanges): Op[] {
  return [
    {
      type: 'formatText',
      paragraph: selection.anchor.paragraph,
      from: selection.anchor.at,
      to: selection.focus.at,
      marks,
    },
  ];
}
function alternativeText(
  object: Extract<DocObject, { kind: 'picture' | 'shape' }>,
  selection: DocSelection,
): Finding {
  return {
    title: 'Missing alt text',
    severity: 'Errors',
    location: object.kind === 'picture' ? 'Picture' : 'Shape',
    selection,
    actions: [
      {
        label: 'Add alt text',
        field: 'Alt text',
        ops: (value) =>
          formatAction(selection, { drawing: { ...object, alt: value, decorative: false } }),
      },
      {
        label: 'Mark as decorative',
        ops: () => formatAction(selection, { drawing: { ...object, decorative: true } }),
      },
    ],
  };
}

function checkParagraph(index: DocIndex, p: Paragraph, styles: Styles, issues: Finding[]) {
  const style = styleOf(styles, p);
  const background =
    p.shading ??
    index.cells.get(p.id)?.position.cell.shading ??
    pageOfParagraph(index.doc, p.id).color ??
    '#ffffff';
  let at = 0;
  let link: { address: string; from: number; text: string; run: Run } | undefined;
  function finishLink() {
    if (!link) return;
    const { address, from, text, run } = link;
    if (/^(?:click here|here|link|read more|more|learn more)[.!]?$/iu.test(text.trim())) {
      const to = from + text.length;
      const bookmark = address.startsWith('#')
        ? index.doc.bookmarks?.find((b) => b.id === address.slice(1) && !b.name.startsWith('_'))
        : undefined;
      const replace = (value: string): Op[] => [
        { type: 'deleteText', paragraph: p.id, from, to },
        { type: 'insertText', paragraph: p.id, at: from, text: value, marks: marksOf(run) },
      ];
      issues.push({
        title: 'Unclear link text',
        severity: 'Warnings',
        location: bookmark ? text + ' → ' + bookmark.name : text,
        selection: range(p.id, from, to),
        actions: [
          { label: 'Apply', field: 'Link text', ops: replace },
          ...(bookmark ? [{ label: 'Use bookmark name', ops: () => replace(bookmark.name) }] : []),
        ],
      });
    }
    link = undefined;
  }
  for (const run of p.runs ?? []) {
    const from = at;
    at += run.text.length;
    if (run.deleted) continue;
    if (link && (run.link !== link.address || from !== link.from + link.text.length)) finishLink();
    if (run.link) {
      link ??= { address: run.link, from, text: '', run };
      link.text += run.text;
    }
    const selection = range(p.id, from, at);
    if (run.object) {
      const o = run.object;
      if ((o.kind === 'picture' || o.kind === 'shape') && !o.alt?.trim() && !o.decorative)
        issues.push(alternativeText(o, selection));
      continue;
    }
    if (!run.text.trim()) continue;
    const marks = shownMarks(style, run);
    const paper = luminance(marks.highlight ?? background),
      ink = luminance(marks.color);
    const ratio = (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
    if (ratio < (marks.size >= 18 || (marks.bold && marks.size >= 14) ? 3 : 4.5)) {
      const color = paper + 0.05 > Math.sqrt(1.05 * 0.05) ? '#000000' : '#ffffff';
      issues.push({
        title: 'Low-contrast text',
        severity: 'Warnings',
        location: run.text,
        selection,
        actions: [
          {
            label: 'Use ' + (color === '#000000' ? 'black' : 'white') + ' text',
            ops: () => formatAction(selection, { color }),
          },
        ],
      });
    }
  }
  finishLink();
}

export function accessibilityIssues(body: DocIndex, styles: Styles): Finding[] {
  const issues: Finding[] = [];
  const stories = new Set([
    body,
    ...Array.from(partsOf(body).byParagraph.values(), (s) => s.index),
  ]);
  for (const story of stories) {
    let previous = 0;
    for (const p of story.paragraphs) {
      const level = Number(/^Heading (\d+)$/i.exec(p.style)?.[1] ?? 0);
      if (level) {
        const text = (p.runs ?? [])
          .filter((r) => !r.deleted)
          .map((r) => r.text)
          .join('')
          .trim();
        const selection = range(p.id, 0);
        if (!text)
          issues.push({
            title: 'Empty heading',
            severity: 'Errors',
            location: p.style,
            selection,
            actions: [
              {
                label: 'Add heading text',
                field: 'Heading text',
                ops: (value) => [{ type: 'insertText', paragraph: p.id, at: 0, text: value }],
              },
              {
                label: 'Change to Normal',
                ops: () => [{ type: 'setParagraph', paragraph: p.id, style: 'Normal' }],
              },
            ],
          });
        if (level > previous + 1) {
          const next = 'Heading ' + (previous + 1);
          issues.push({
            title: 'Skipped heading level',
            severity: 'Warnings',
            location: p.style + ' · ' + text,
            selection,
            actions: [
              {
                label: 'Change to ' + next,
                ops: () => [{ type: 'setParagraph', paragraph: p.id, style: next }],
              },
            ],
          });
        }
        previous = level;
      }
      checkParagraph(body, p, styles, issues);
    }
  }
  for (const grid of body.tables.values()) {
    const { table } = grid,
      first = grid.cells[0]?.cell.paragraphs[0];
    if (first && !table.rows[0]?.header)
      issues.push({
        title: 'Table without a header row',
        severity: 'Errors',
        location: 'Table · ' + table.rows.length + ' rows',
        selection: range(first.id, 0),
        actions: [
          {
            label: 'Mark first row as header',
            ops: () => [
              {
                type: 'restoreDocTable',
                table: {
                  ...table,
                  rows: table.rows.map((row, i) => (i === 0 ? { ...row, header: true } : row)),
                },
              },
            ],
          },
        ],
      });
    for (const pos of grid.cells) {
      const cell = pos.cell,
        p = cell.paragraphs[0],
        cols = cell.span ?? 1,
        rows = cell.rowSpan ?? 1;
      if (p && (cols > 1 || rows > 1))
        issues.push({
          title: 'Merged cells',
          severity: 'Warnings',
          location: 'Row ' + (pos.row + 1) + ', column ' + (pos.col + 1),
          selection: range(p.id, 0),
          actions: [
            {
              label: 'Split merged cell',
              ops: () => [
                { type: 'restoreDocTable', table: splitGrid(grid, [pos], cols, rows, false) },
              ],
            },
          ],
        });
    }
  }
  return issues;
}
