import { expect, test } from 'vitest';

import { type Edit, typeText } from '../edits.ts';
import { caretAt, DocIndex, marksAt } from '../model.ts';
import { externalAddress, linkAddress, typedAddress } from './linkAddress.ts';
import { typedLinkOp, changeLink, linkTarget, marksForTyping } from './linkEdits.ts';

const address = 'https://example.com/';
const paragraph = {
  kind: 'paragraph',
  id: 'p',
  style: 'Normal',
  runs: [
    { text: 'before ' },
    { text: 'split', link: address, bold: true },
    { text: ' link', link: address },
    { text: ' after' },
  ],
} as const;
const index = new DocIndex({
  page: { width: 612, height: 792, margins: { left: 72, right: 72, top: 72, bottom: 72 } },
  blocks: [{ ...paragraph, runs: [...paragraph.runs] }],
  header: [],
  footer: [],
  notes: [],
});

test('external links accept only web and mail addresses', () => {
  for (const allowed of [address, 'HTTP://example.com', 'mailto:a@example.com']) {
    expect(externalAddress(allowed)).toBe(allowed);
  }
  for (const denied of [
    'javascript:1',
    'data:text/html,a',
    'ftp://example.com',
    'https://',
    'https://x\ny',
  ]) {
    expect(externalAddress(denied)).toBeUndefined();
    expect(linkAddress(denied)).toBeUndefined();
    expect(typedAddress(denied)).toBeUndefined();
  }
  expect(externalAddress('#p')).toBeUndefined();
  expect(linkAddress('#p')).toBe('#p');
  expect(linkAddress('example.com:8080')).toBe('https://example.com:8080');
  expect(typedAddress('www.example.com')).toBe('https://www.example.com');
});

test('[DOCS-INSERT-005] e-mail addresses use mailto and sentence punctuation stays outside', () => {
  expect(linkAddress('a+b@example.com')).toBe('mailto:a+b@example.com');
  expect(linkAddress('a@b@example.com')).toBeUndefined();
  const p = { id: 'p', style: 'Normal', runs: [{ text: 'Write to a@b.com.' }] };
  expect(typedLinkOp(p, 17, 'Write to a@b.com.')).toEqual({
    type: 'formatText',
    paragraph: 'p',
    from: 9,
    to: 16,
    marks: { link: 'mailto:a@b.com' },
  });
});

test('editing a link spans runs with different formatting', () => {
  const target = linkTarget(index, caretAt({ paragraph: 'p', at: 12 }));
  expect(target.text).toBe('split link');
  expect(target.address).toBe(address);
  expect(changeLink(index, target, target.text, null)?.ops).toEqual([
    { type: 'formatText', paragraph: 'p', from: 7, to: 17, marks: { link: null } },
  ]);
  const p = index.doc.blocks[0];
  if (p?.kind !== 'paragraph') throw new Error('Missing paragraph');
  expect(marksForTyping(p, 10, marksAt(p, 10))).toEqual({ link: address, bold: true });
  expect(marksForTyping(p, 17, marksAt(p, 17))).toEqual({});
});

test('autoformat keeps the typed space outside the link', () => {
  const at = caretAt({ paragraph: 'p', at: 23 });
  const text = ' https://example.com/ ';
  const edit = typeText(index, at, text) as Edit;
  const p = index.doc.blocks[0];
  if (p?.kind !== 'paragraph') throw new Error('Missing paragraph');
  const link = typedLinkOp(p, at.focus.at, 'before split link after https://example.com/');
  if (link) edit.ops.push(link);
  expect(edit.ops).toEqual([
    { type: 'insertText', paragraph: 'p', at: 23, text },
    {
      type: 'formatText',
      paragraph: 'p',
      from: 24,
      to: 44,
      marks: { link: address },
    },
  ]);
});
