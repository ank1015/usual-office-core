import { bodyParagraphs } from '@usual-office/core/docs';
import { type Op, type Paragraph, Document as LocalDocument } from '@usual-office/core/docs';
import { describe, expect, test } from 'vitest';

import { changeCase } from './changeCase.ts';
import {
  autoList,
  backspace,
  clearFormatting,
  deleteForward,
  enter,
  indent,
  type MarkEdit,
  selectionAfter,
  selectionMarks,
  selectionParagraphs,
  setAlign,
  setList,
  setSpace,
  stepSize,
  toggleMark,
  typeText,
} from './edits.ts';
import { caretAt, DocIndex, type DocSelection, stylesByName, textOf } from './model.ts';
import { pageBreakEdit } from './pageBreak.ts';

const DOC = 'd';

let count = 0;
/** A document of these paragraphs, its IDs `a`, `b`… */
function book(paragraphs: (string | Partial<Paragraph>)[]) {
  const model = LocalDocument.create();

  model.apply({
    type: 'setDoc',
    paragraphs: paragraphs.map((p, i) => {
      const id = String.fromCharCode(97 + i);
      return typeof p === 'string'
        ? { id, style: 'Normal', ...(p === '' ? {} : { runs: [{ text: p }] }) }
        : { id, style: 'Normal', ...p };
    }),
  });
  const styles = stylesByName(model.docStyles());
  const index = () => new DocIndex(model.view());
  /** Applies `ops` as one change, giving the operations that undo it. */
  const apply = (ops: Op[]): Op[] => {
    count += 1;
    return model.apply(ops);
  };
  const texts = () => bodyParagraphs(model.view().blocks).map(textOf);
  return { model, styles, index, apply, texts };
}

const at = (paragraph: string, offset: number) => ({ paragraph, at: offset });
const range = (a: [string, number], b: [string, number]): DocSelection => ({
  anchor: at(...a),
  focus: at(...b),
});

function changed(edit: MarkEdit) {
  if (!('edit' in edit) || edit.edit === undefined) throw new Error('nothing changed');
  return edit.edit;
}

describe('[DOCS-EDIT-001] typing', () => {
  test('in place of a selection across paragraphs, joined, the caret after it', () => {
    const doc = book(['Hello world', 'middle', 'and more']);
    const edit = typeText(doc.index(), range(['c', 3], ['a', 6]), 'there');
    doc.apply(edit?.ops ?? []);
    expect(doc.texts()).toEqual(['Hello there more']);
    expect(edit?.selection).toEqual(caretAt(at('a', 11)));
  });

  test('with marks chosen at the caret, else those of the text before', () => {
    const doc = book([{ runs: [{ text: 'ab', bold: true }] }]);
    doc.apply(typeText(doc.index(), caretAt(at('a', 2)), 'c')?.ops ?? []);
    doc.apply(typeText(doc.index(), caretAt(at('a', 3)), 'd', { italic: true })?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.runs).toEqual([
      { text: 'abc', bold: true },
      { text: 'd', italic: true },
    ]);
  });
});

describe('[DOCS-EDIT-003] Enter, Backspace and Delete', () => {
  test('Enter ends the paragraph at the caret, in a new paragraph with an ID of its own', () => {
    const doc = book(['Hello world']);
    const edit = enter(doc.index(), DOC, caretAt(at('a', 5)));
    doc.apply(edit?.ops ?? []);
    expect(doc.texts()).toEqual(['Hello', ' world']);
    const second = bodyParagraphs(doc.model.view().blocks)[1]?.id ?? '';
    expect(second).toMatch(/^p[0-9a-f]{8}$/);
    expect(edit?.selection).toEqual(caretAt(at(second, 0)));
  });

  test('at the end of a heading, the next paragraph is Normal', () => {
    const doc = book([{ style: 'Heading 1', runs: [{ text: 'Title' }] }]);
    doc.apply(enter(doc.index(), DOC, caretAt(at('a', 5)))?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks).map((p) => p.style)).toEqual([
      'Heading 1',
      'Normal',
    ]);
  });

  test('Backspace takes the character before, a whole one, and joins at the start', () => {
    const doc = book(['ab👍', 'cd']);
    doc.apply(backspace(doc.index(), DOC, caretAt(at('a', 4)))?.ops ?? []);
    expect(doc.texts()).toEqual(['ab', 'cd']);
    const edit = backspace(doc.index(), DOC, caretAt(at('b', 0)));
    doc.apply(edit?.ops ?? []);
    expect(doc.texts()).toEqual(['abcd']);
    expect(edit?.selection).toEqual(caretAt(at('a', 2)));
    expect(backspace(doc.index(), DOC, caretAt(at('a', 0)))).toBeUndefined();
  });

  test('Delete takes the character after, and joins the next at the end', () => {
    const doc = book(['ab', 'cd']);
    doc.apply(deleteForward(doc.index(), caretAt(at('a', 2)))?.ops ?? []);
    expect(doc.texts()).toEqual(['abcd']);
    doc.apply(deleteForward(doc.index(), caretAt(at('a', 0)))?.ops ?? []);
    expect(doc.texts()).toEqual(['bcd']);
    expect(deleteForward(doc.index(), caretAt(at('a', 3)))).toBeUndefined();
  });

  test('Ctrl+Backspace and Ctrl+Delete take out a word', () => {
    const doc = book(['one two three']);
    doc.apply(backspace(doc.index(), DOC, caretAt(at('a', 8)), true)?.ops ?? []);
    expect(doc.texts()).toEqual(['one three']);
    doc.apply(deleteForward(doc.index(), caretAt(at('a', 0)), true)?.ops ?? []);
    expect(doc.texts()).toEqual(['three']);
  });

  test('a selection across three paragraphs is taken out in one change, and undone whole', () => {
    const doc = book(['first', { style: 'Heading 1', runs: [{ text: 'middle' }] }, 'last']);
    const before = doc.model.view();
    const reverse = doc.apply(backspace(doc.index(), DOC, range(['a', 2], ['c', 2]))?.ops ?? []);
    expect(doc.texts()).toEqual(['fist']);
    doc.apply(reverse);
    expect(doc.model.view()).toEqual(before);
  });

  test('the first paragraph taken out whole, what is left is the last one, in its style', () => {
    const doc = book([
      { style: 'Heading 2', runs: [{ text: 'Head' }] },
      { runs: [{ text: 'body' }], align: 'center' },
    ]);
    const before = doc.model.view();
    const reverse = doc.apply(backspace(doc.index(), DOC, range(['a', 0], ['b', 2]))?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)).toEqual([
      { id: 'a', style: 'Normal', align: 'center', runs: [{ text: 'dy' }] },
    ]);
    doc.apply(reverse);
    expect(doc.model.view()).toEqual(before);
  });
});

describe('[DOCS-EDIT-005] the caret after undo and redo', () => {
  test('where the change was: typing undone puts it where the text was', () => {
    const doc = book(['Hello']);
    const before = doc.index();
    const reverse = doc.apply(typeText(before, caretAt(at('a', 5)), ' there')?.ops ?? []);
    const typed = doc.index();
    doc.apply(reverse);
    expect(selectionAfter(typed, doc.index(), reverse, caretAt(at('a', 11)))).toEqual(
      caretAt(at('a', 5)),
    );
  });

  test('Enter undone puts it where the paragraph was ended', () => {
    const doc = book(['Hello world']);
    const reverse = doc.apply(enter(doc.index(), DOC, caretAt(at('a', 5)))?.ops ?? []);
    const split = doc.index();
    doc.apply(reverse);
    const second = split.paragraphs[1]?.id ?? '';
    expect(selectionAfter(split, doc.index(), reverse, caretAt(at(second, 0)))).toEqual(
      caretAt(at('a', 5)),
    );
  });
});

describe('[DOCS-FONT-001] [DOCS-FONT-002] marks', () => {
  test('Bold on all of the selection, then off; mixed shows blank', () => {
    const doc = book([{ runs: [{ text: 'ab', bold: true }, { text: 'cd' }] }]);
    const all = range(['a', 0], ['a', 4]);
    expect(selectionMarks(doc.index(), doc.styles, all, undefined).bold).toBeUndefined();
    doc.apply(changed(toggleMark(doc.index(), doc.styles, all, undefined, 'bold')).ops);
    expect(selectionMarks(doc.index(), doc.styles, all, undefined).bold).toBe(true);
    doc.apply(changed(toggleMark(doc.index(), doc.styles, all, undefined, 'bold')).ops);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.runs).toEqual([{ text: 'abcd' }]);
  });

  test('at a caret, a mark chosen is for what is typed next', () => {
    const doc = book(['ab']);
    const edit = toggleMark(doc.index(), doc.styles, caretAt(at('a', 2)), undefined, 'bold');
    expect(edit).toEqual({ pending: { bold: true } });
    const shown = selectionMarks(doc.index(), doc.styles, caretAt(at('a', 2)), { bold: true });
    expect(shown.bold).toBe(true);
  });

  test("italic off in a style that is italic is set false; the font shown is the style's", () => {
    const doc = book([{ style: 'Quote', runs: [{ text: 'said' }] }]);
    const all = range(['a', 0], ['a', 4]);
    expect(selectionMarks(doc.index(), doc.styles, all, undefined)).toMatchObject({
      italic: true,
      font: 'Calibri',
      size: 11,
    });
    doc.apply(changed(toggleMark(doc.index(), doc.styles, all, undefined, 'italic')).ops);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.runs).toEqual([
      { text: 'said', italic: false },
    ]);
  });

  test('Increase Font Size takes each run to its next size', () => {
    const doc = book([{ runs: [{ text: 'ab' }, { text: 'cd', size: 14 }] }]);
    const all = range(['a', 0], ['a', 4]);
    doc.apply(changed(stepSize(doc.index(), doc.styles, all, undefined, 1)).ops);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.runs).toEqual([
      { text: 'ab', size: 12 },
      { text: 'cd', size: 16 },
    ]);
  });

  test('Clear All Formatting takes the marks out and makes the paragraphs Normal', () => {
    const doc = book([{ style: 'Heading 2', align: 'center', runs: [{ text: 'ab', bold: true }] }]);
    const edit = clearFormatting(doc.index(), range(['a', 0], ['a', 2]));
    doc.apply(edit.edit?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)).toEqual([
      { id: 'a', style: 'Normal', runs: [{ text: 'ab' }] },
    ]);
  });
});

describe('[DOCS-PARA-001] lists', () => {
  test('Bullets makes the paragraphs a list, and not when they are one', () => {
    const doc = book(['one', 'two']);
    const both = range(['a', 0], ['b', 1]);
    doc.apply(setList(doc.index(), doc.styles, both, 'bullet', { toggle: true })?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks).map((p) => p.label)).toEqual(['•', '•']);
    expect(selectionParagraphs(doc.index(), doc.styles, both).list).toEqual({
      kind: 'bullet',
      level: 0,
    });
    doc.apply(setList(doc.index(), doc.styles, both, 'bullet', { toggle: true })?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks).map((p) => p.list)).toEqual([
      undefined,
      undefined,
    ]);
  });

  test('Numbering from its library, and None', () => {
    const doc = book(['one', 'two']);
    const both = range(['a', 0], ['b', 1]);
    doc.apply(setList(doc.index(), doc.styles, both, 'number', { format: 'a)' })?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks).map((p) => p.label)).toEqual(['a)', 'b)']);
    doc.apply(setList(doc.index(), doc.styles, both, 'number', { format: null })?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks).map((p) => p.list)).toEqual([
      undefined,
      undefined,
    ]);
  });

  test('`* `, `- ` and `1. ` at the start make a list, the characters taken out', () => {
    for (const [typed, label] of [
      ['* ', '•'],
      ['- ', '•'],
      ['1. ', '1.'],
      ['a) ', 'a)'],
      ['A. ', 'A.'],
      ['i. ', 'i.'],
      ['1) ', '1)'],
      ['3. ', '3.'],
    ] as const) {
      const doc = book([typed]);
      doc.apply(autoList(doc.index(), at('a', typed.length))?.ops ?? []);
      expect(bodyParagraphs(doc.model.view().blocks)[0]).toMatchObject({ label });
      expect(doc.texts()).toEqual(['']);
    }
    const doc = book(['a * ']);
    expect(autoList(doc.index(), at('a', 4))).toBeUndefined();
  });

  test('Tab a level in, Shift+Tab out; Enter in an empty one and Backspace at its start end it', () => {
    const list = { kind: 'bullet', level: 0 } as const;
    const doc = book([{ list, runs: [{ text: 'one' }] }, { list }]);
    doc.apply(indent(doc.index(), doc.styles, caretAt(at('a', 0)), 1)?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.list).toEqual({
      kind: 'bullet',
      level: 1,
    });
    doc.apply(indent(doc.index(), doc.styles, caretAt(at('a', 0)), -1)?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.list).toEqual(list);
    doc.apply(enter(doc.index(), DOC, caretAt(at('b', 0)))?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)[1]?.list).toBeUndefined();
    doc.apply(backspace(doc.index(), DOC, caretAt(at('a', 0)))?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.list).toBeUndefined();
    expect(doc.texts()).toEqual(['one', '']);
  });
});

describe('[DOCS-PARA-002] indent, alignment and spacing', () => {
  test('Increase Indent outside a list by half an inch, Decrease back to none', () => {
    const doc = book(['one']);
    const caret = caretAt(at('a', 0));
    doc.apply(indent(doc.index(), doc.styles, caret, 1)?.ops ?? []);
    doc.apply(indent(doc.index(), doc.styles, caret, 1)?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.indentLeft).toBe(72);
    doc.apply(indent(doc.index(), doc.styles, caret, -1)?.ops ?? []);
    doc.apply(indent(doc.index(), doc.styles, caret, -1)?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.indentLeft).toBeUndefined();
    expect(indent(doc.index(), doc.styles, caret, -1)).toBeUndefined();
  });

  test("alignment, and back to the style's", () => {
    const doc = book(['one']);
    const caret = caretAt(at('a', 0));
    doc.apply(setAlign(doc.index(), doc.styles, caret, 'center')?.ops ?? []);
    expect(selectionParagraphs(doc.index(), doc.styles, caret).align).toBe('center');
    doc.apply(setAlign(doc.index(), doc.styles, caret, 'left')?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.align).toBeUndefined();
  });

  test('space before and after: 12 points added, then taken out', () => {
    const doc = book(['one']);
    const caret = caretAt(at('a', 0));
    doc.apply(setSpace(doc.index(), doc.styles, caret, 'spaceBefore', true)?.ops ?? []);
    doc.apply(setSpace(doc.index(), doc.styles, caret, 'spaceAfter', false)?.ops ?? []);
    expect(selectionParagraphs(doc.index(), doc.styles, caret)).toMatchObject({
      spaceBefore: 12,
      spaceAfter: 0,
    });
    doc.apply(setSpace(doc.index(), doc.styles, caret, 'spaceAfter', true)?.ops ?? []);
    expect(bodyParagraphs(doc.model.view().blocks)[0]?.spaceAfter).toBe(12);
  });
});

test('[DOCS-LAYOUT-001] a page break splits at the caret and undoes in a step', () => {
  const doc = book(['FirstSecond']);
  const edit = pageBreakEdit(doc.index(), caretAt(at('a', 5)));
  if (edit === undefined) throw new Error('Nothing changed');
  const reverse = doc.apply(edit.ops);
  expect(doc.texts()).toEqual(['First', 'Second']);
  expect(doc.index().paragraphs.map((p) => p.pageBreakBefore)).toEqual([undefined, true]);
  expect(doc.index().paragraph(edit.selection.focus.paragraph)?.pageBreakBefore).toBe(true);
  doc.apply(reverse);
  expect(doc.texts()).toEqual(['FirstSecond']);
});

test('[DOCS-LAYOUT-001] Enter after a page break keeps it at the start of its own paragraph', () => {
  const doc = book([{ runs: [{ text: 'Two' }], pageBreakBefore: true }]);
  const edit = enter(doc.index(), DOC, caretAt(at('a', 3)));
  if (edit === undefined) throw new Error('Nothing changed');
  doc.apply(edit.ops);
  expect(doc.texts()).toEqual(['Two', '']);
  expect(doc.index().paragraphs.map((p) => p.pageBreakBefore)).toEqual([true, undefined]);
});

test('[DOCS-FONT-004] case expansion preserves run marks, backward selection and comment anchors', () => {
  const doc = book([
    {
      runs: [{ text: '😀 stra', bold: true }, { text: 'ße', italic: true }, { text: ' wider' }],
    },
  ]);
  doc.model.apply({
    type: 'addComment',
    id: 'c1',
    from: at('a', 7),
    to: at('a', 9),
    text: 'Accent',
    author: 'You',
    at: 1,
  });
  const before = doc.model.toJson();
  const selection = range(['a', 9], ['a', 3]);
  const edit = changeCase(doc.index(), selection, 'upper', doc.model.comments());
  expect(edit?.selection).toEqual(range(['a', 10], ['a', 3]));
  const inverse = doc.apply(edit?.ops ?? []);
  expect(doc.texts()).toEqual(['😀 STRASSE wider']);
  expect(bodyParagraphs(doc.model.view().blocks)[0]?.runs).toMatchObject([
    { text: '😀 STRA', bold: true },
    { text: 'SSE', italic: true },
    { text: ' wider' },
  ]);
  expect(doc.model.comments()[0]).toMatchObject({ from: at('a', 7), to: at('a', 10) });
  doc.apply(inverse);
  expect(doc.model.toJson()).toBe(before);
});
