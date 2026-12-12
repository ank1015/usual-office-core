// Cut, copy and paste in a document (DOCS-EDIT-004). Copied, the selection is text (its
// paragraphs on lines of their own) and HTML, which other apps read for its bold, colours,
// headings and lists, and which carries the paragraphs themselves (`data-usual-office-doc`):
// pasted in a document, from this one or another, they come back as they were. HTML from
// elsewhere keeps its bold, italic, underline, strikethrough, headings and lists; plain text is
// a paragraph a line.

import type { DocBlock, DocStyle, Marks, Op, Paragraph, Run } from '@usual-office/core/docs';

import { inlineDataUrlForImage } from '../image.ts';
import { externalAddress } from './insert/linkAddress.ts';
import type { Picture } from './picture/files.ts';
import { cssFontName } from './font.ts';
import {
  deleteRange,
  replacementStart,
  type Edit,
  settingsOf,
  splitParagraphOps,
} from './edits.ts';
import {
  caretAt,
  type DocIndex,
  type DocSelection,
  lengthOf,
  marksAt,
  newParagraphId,
  runsIn,
  styleOf,
  type Styles,
} from './model.ts';
import type { PasteMode } from './ribbonState.ts';
import { isPictureMime, pictureFiles } from './picture/files.ts';

import { clipboardReference, parseReference, linkMime } from '../dataLinks/clipboard.ts';
import { currentEditor } from '../host.tsx';
import { docStateOf } from './docState.ts';
export type ClipboardContents = {
  reference?: import('@usual-office/core/links').LinkReference | undefined;
  html: string | undefined;
  text: string | undefined;
  pictures: File[];
};

/** What `data` holds; a link or reference only when copied in `workbook`. */
export function fromDataTransfer(
  data: DataTransfer,
  plain: boolean,
  workbook: string | undefined,
): ClipboardContents {
  const html = !plain && data.types.includes('text/html') ? data.getData('text/html') : undefined;
  const reference =
    !plain && data.types.includes(linkMime)
      ? parseReference(data.getData(linkMime), workbook)
      : clipboardReference(html, workbook);
  return {
    ...(reference && { reference }),
    html,
    text: data.types.includes('text/plain') ? data.getData('text/plain') : undefined,
    pictures: plain ? [] : pictureFiles(data),
  };
}

/** What the clipboard holds; a reference only when copied in `workbook`, by default that of the
 * editor the person works in. */
export async function readClipboard(
  plain: boolean,
  workbook = docStateOf(currentEditor()).view().workbook,
): Promise<ClipboardContents | undefined> {
  const contents: ClipboardContents = { html: undefined, text: undefined, pictures: [] };
  try {
    for (const item of await navigator.clipboard.read()) {
      if (!plain) {
        const custom = item.types.find((t) => t === linkMime || t === 'web ' + linkMime);
        if (custom)
          contents.reference = parseReference(await (await item.getType(custom)).text(), workbook);
        const imageType = item.types.find(isPictureMime);
        if (imageType !== undefined) {
          contents.pictures.push(
            new File([await item.getType(imageType)], '', { type: imageType }),
          );
        }
        if (item.types.includes('text/html'))
          contents.html = await (await item.getType('text/html')).text();
        contents.reference ??= clipboardReference(contents.html, workbook);
      }
      if (item.types.includes('text/plain'))
        contents.text = await (await item.getType('text/plain')).text();
    }
    return contents;
  } catch {
    // The browser did not give access to the clipboard.
    return undefined;
  }
}

/** Paragraphs copied, or to paste: those of a document, or read from HTML or text. */
export type Fragment = {
  paragraphs: Paragraph[];
  /** Copied from a document: each run has every mark it had (else it takes the caret's). */
  exact: boolean;
};

/** The attribute the HTML copied carries its paragraphs in. */
const ATTRIBUTE = 'data-usual-office-doc';

/** The paragraphs selected, each cut at the selection's ends, without their labels. */
export function copied(index: DocIndex, selection: DocSelection): Paragraph[] {
  return index.pieces(selection).map(({ paragraph, from, to }) => {
    const { label: _, runs: __, ...rest } = paragraph;
    const runs: Run[] = runsIn(paragraph, from, to).map(({ text, marks }) => ({ text, ...marks }));
    return runs.length === 0 ? rest : { ...rest, runs };
  });
}

export const textOfRuns = (paragraph: Paragraph) =>
  (paragraph.runs ?? [])
    .map((r) => (r.object?.kind === 'picture' ? (r.object.alt ?? '') : r.text))
    .join('');

export function fragmentText(paragraphs: readonly Paragraph[]): string {
  return paragraphs.map(textOfRuns).join('\n');
}

const escapeText = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (text: string) => escapeText(text).replace(/"/g, '&quot;');

function runHtml(run: Run, style: DocStyle): string {
  if (run.object?.kind === 'picture') {
    const { width, height, alt } = run.object;
    const src = escapeAttribute(inlineDataUrlForImage(run.object));
    return `<img src="${src}" alt="${escapeAttribute(alt ?? '')}" style="width:${width}pt;height:${height}pt">`;
  }
  let html = escapeText(run.text);
  const css: string[] = [];
  if (run.font !== undefined) css.push(`font-family:${cssFontName(run.font)}`);
  css.push(`font-size:${run.size ?? style.size}pt`);
  const color = run.color ?? style.color;
  if (color.toUpperCase() !== '#000000') css.push(`color:${color}`);
  if (run.highlight !== undefined) css.push(`background-color:${run.highlight}`);
  html = `<span style="${escapeAttribute(css.join(';'))}">${html}</span>`;
  if (run.script === 'sub') html = `<sub>${html}</sub>`;
  if (run.script === 'super') html = `<sup>${html}</sup>`;
  if (run.strike ?? false) html = `<s>${html}</s>`;
  if (run.underline ?? false) html = `<u>${html}</u>`;
  if (run.italic ?? style.italic ?? false) html = `<i>${html}</i>`;
  if (run.bold ?? style.bold ?? false) html = `<b>${html}</b>`;
  if (run.link) html = `<a href="${escapeAttribute(run.link)}">${html}</a>`;
  return html;
}

function blockOf(paragraph: Paragraph): string {
  const heading = /^Heading ([1-6])$/.exec(paragraph.style);
  if (heading !== null) return `h${heading[1]}`;
  if (paragraph.style === 'Title') return 'h1';
  return 'p';
}

/** The HTML copied: headings and lists as HTML has them, and the paragraphs in its attribute. */
export function fragmentHtml(paragraphs: readonly Paragraph[], styles: Styles): string {
  const parts: string[] = [];
  let list: 'ul' | 'ol' | undefined;
  for (const paragraph of paragraphs) {
    const style = styleOf(styles, paragraph);
    const kind =
      paragraph.list === undefined ? undefined : paragraph.list.kind === 'bullet' ? 'ul' : 'ol';
    if (list !== kind) {
      if (list !== undefined) parts.push(`</${list}>`);
      if (kind !== undefined) parts.push(`<${kind}>`);
      list = kind;
    }
    const inner = (paragraph.runs ?? []).map((run) => runHtml(run, style)).join('') || '<br>';
    const align = paragraph.align === undefined ? '' : ` style="text-align:${paragraph.align}"`;
    const tag = kind === undefined ? blockOf(paragraph) : 'li';
    parts.push(`<${tag}${align}>${inner}</${tag}>`);
  }
  if (list !== undefined) parts.push(`</${list}>`);
  const data = escapeAttribute(JSON.stringify(paragraphs));
  return `<div ${ATTRIBUTE}="${data}">${parts.join('')}</div>`;
}

export function isParagraph(value: unknown): value is Paragraph {
  if (typeof value !== 'object' || value === null) return false;
  const { id, style, runs } = value as Record<string, unknown>;
  if (typeof id !== 'string' || typeof style !== 'string') return false;
  return (
    runs === undefined ||
    (Array.isArray(runs) &&
      runs.every((r) => typeof r === 'object' && r !== null && typeof r.text === 'string'))
  );
}

/** The paragraphs a document's HTML carries, or undefined when it is not one's. */
export function documentFragment(html: string): Paragraph[] | undefined {
  const found = new RegExp(`${ATTRIBUTE}="([^"]*)"`).exec(html);
  if (found === null) return undefined;
  const json = (found[1] ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value) || !value.every(isParagraph) || value.length === 0) return undefined;
    return value;
  } catch {
    return undefined;
  }
}

/** Plain text: each line a paragraph, Normal. */
export function textFragment(text: string): Paragraph[] {
  return text
    .replace(/\uFFFC/g, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line, i) => {
      const clean = cleanText(line);
      return clean === ''
        ? { id: `t${i}`, style: 'Normal' }
        : { id: `t${i}`, style: 'Normal', runs: [{ text: clean }] };
    });
}

/** Keep emphasis and objects while taking the destination's font and paragraph style. */
export function destinationFormatting(
  source: Paragraph,
  destination: Paragraph,
  base: Marks,
  how: Exclude<PasteMode, 'keep'>,
): Paragraph {
  const { link: _link, ...marks } = base;
  const {
    id: _id,
    label: _label,
    runs: _runs,
    inserted: _inserted,
    joined: _joined,
    pageBreakBefore: _pageBreak,
    columnBreakBefore: _columnBreak,
    list: destinationList,
    ...settings
  } = destination;
  const list = how === 'merge' ? (source.list ?? destinationList) : destinationList;
  return {
    ...settings,
    id: source.id,
    style: destination.style,
    ...(list && { list }),
    runs: (source.runs ?? []).map((run) => {
      if (how === 'text') return { text: run.text, ...marks };
      const { text, bold, italic, underline, strike, script, link, object, legacyLiteral } = run;
      return {
        ...marks,
        text,
        ...(bold !== undefined && { bold }),
        ...(italic !== undefined && { italic }),
        ...(underline !== undefined && { underline }),
        ...(strike !== undefined && { strike }),
        ...(script !== undefined && { script }),
        ...(link !== undefined && { link }),
        ...(object !== undefined && { object }),
        ...(legacyLiteral !== undefined && { legacyLiteral }),
      };
    }),
  };
}

type ClipboardBlock = Exclude<DocBlock, { kind: 'toc' | 'linked' }>;

export function mergeBlockFormatting(
  block: ClipboardBlock,
  into: Paragraph,
  marks: Marks,
): ClipboardBlock {
  if (block.kind === 'paragraph')
    return { ...destinationFormatting(block, into, marks, 'merge'), kind: 'paragraph' };
  return {
    ...block,
    rows: block.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => ({
        ...cell,
        paragraphs: cell.paragraphs.map((p) => destinationFormatting(p, into, marks, 'merge')),
      })),
    })),
  };
}

/** Keep tab characters in pasted text. Other ASCII controls are not paragraph text. */
export function cleanText(text: string): string {
  // oxlint-disable-next-line no-control-regex -- control characters are what is taken out.
  return text.replace(/[\u0000-\u0008\u000a-\u001f\u007f]/g, '');
}

/** A copied drawing owns fresh paragraphs. Its links to its own text follow the copy. */
export function copyBoxStories<P extends Paragraph>(p: P): P {
  if (!p.runs?.some((r) => r.object?.kind === 'shape' && r.object.story)) return p;
  const runs = p.runs.map((run) => {
    const shape = run.object;
    if (shape?.kind !== 'shape' || !shape.story) return run;
    const ids = new Map(shape.story.paragraphs.map((inner) => [inner.id, crypto.randomUUID()]));
    const paragraphs = shape.story.paragraphs.map((inner) => ({
      ...inner,
      id: ids.get(inner.id) ?? inner.id,
      ...(inner.runs && {
        runs: inner.runs.map((r) => {
          const target = r.link?.startsWith('#') && ids.get(r.link.slice(1));
          const anchor = r.object?.kind === 'reference' && ids.get(r.object.anchor);
          return {
            ...r,
            ...(target && { link: '#' + target }),
            ...(anchor && r.object?.kind === 'reference' && { object: { ...r.object, anchor } }),
          };
        }),
      }),
    }));
    return { ...run, object: { ...shape, story: { id: crypto.randomUUID(), paragraphs } } };
  });
  return { ...p, runs };
}

/**
 * Paste (DOCS-EDIT-004): the fragment in place of the selection. Its first paragraph's text
 * goes on the caret's paragraph, its last's before the text after the caret, those between as
 * they are, with IDs of their own; pasted at a paragraph's start, that paragraph takes the
 * first one's style, as a paragraph copied whole.
 */
export function paste(
  index: DocIndex,
  documentId: string,
  selection: DocSelection,
  fragment: Fragment,
  suggesting = false,
  moving = false,
): Edit | undefined {
  const { exact } = fragment;
  const paragraphs = moving ? fragment.paragraphs : fragment.paragraphs.map(copyBoxStories);
  const first = paragraphs[0];
  const last = paragraphs.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const range = index.ordered(selection);
  const { end } = range;
  const start = replacementStart(index, range.start, end);
  const into = index.paragraph(start.paragraph);
  if (into === undefined) return undefined;
  const caretMarks = marksAt(into, start.at);
  const ops = deleteRange(index, range.start, end);

  /** Puts a paragraph's runs in `paragraph` from `at`, giving where they end. */
  const insertRuns = (paragraph: string, at: number, runs: readonly Run[]) => {
    let place = at;
    for (const run of runs) {
      const { text: raw, ...marks } = run;
      const text = cleanText(raw);
      if (text === '') continue;
      ops.push({
        type: 'insertText',
        paragraph,
        at: place,
        text,
        marks: exact ? marks : { ...caretMarks, ...marks },
      });
      place += text.length;
    }
    return place;
  };

  const whole = start.at === 0 && (exact || first.style !== 'Normal' || first.list !== undefined);
  if (paragraphs.length === 1) {
    const at = insertRuns(start.paragraph, start.at, first.runs ?? []);
    if (whole && lengthOf(into) === 0) ops.push(restyle(documentId, start.paragraph, first));
    return { ops, selection: caretAt({ paragraph: start.paragraph, at }) };
  }
  const taken = new Set<string>();
  const fresh = () => {
    const id = newParagraphId(index, taken);
    taken.add(id);
    return id;
  };
  const tail = fresh();
  ops.push(...splitParagraphOps(into, start.at, tail));
  const firstEnd = insertRuns(start.paragraph, start.at, first.runs ?? []);
  if (whole) ops.push(restyle(documentId, start.paragraph, first));
  const middle = paragraphs.slice(1, -1).map((p) => {
    const { label: _, runs, ...rest } = p;
    const kept = (runs ?? [])
      .map((r) => ({ ...(exact ? r : { ...caretMarks, ...r }), text: cleanText(r.text) }))
      .filter((r) => r.text !== '');
    return { ...rest, id: fresh(), ...(kept.length === 0 ? {} : { runs: kept }) };
  });
  if (suggesting) {
    // Splits and run insertions let the engine track every break of a multiline paste.
    let previous = start.paragraph;
    let offset = firstEnd;
    for (const p of middle) {
      ops.push({ type: 'splitParagraph', paragraph: previous, at: offset, id: p.id });
      ops.push(restyle(documentId, p.id, p));
      previous = p.id;
      offset = insertRuns(p.id, 0, p.runs ?? []);
    }
  } else if (middle.length > 0) {
    ops.push({ type: 'insertParagraphs', after: start.paragraph, paragraphs: middle });
  }
  const at = insertRuns(tail, 0, last.runs ?? []);
  // With nothing after it, the last paragraph comes in whole too, so that a list or heading
  // pasted at the end of a paragraph is one.
  const rest = index.paragraph(end.paragraph);
  const nothingAfter = rest === undefined || end.at >= lengthOf(rest);
  if (nothingAfter && (exact || last.style !== 'Normal' || last.list !== undefined)) {
    ops.push(restyle(documentId, tail, last));
  }
  return { ops, selection: caretAt({ paragraph: tail, at }) };
}

const restyle = (documentId: string, paragraph: string, like: Paragraph): Op => ({
  type: 'setParagraph',
  paragraph,
  style: like.style,
  settings: settingsOf(like),
});

// HTML from elsewhere: read in the browser, which parses it.

const BLOCKS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TR',
  'UL',
]);
const SKIPPED = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'META', 'TEMPLATE', 'NOSCRIPT']);

type Inline = Pick<Marks, 'bold' | 'italic' | 'underline' | 'strike' | 'color' | 'size' | 'link'>;

/** The marks an element gives its text, over those it is in. */
function inlineOf(element: Element, outer: Inline): Inline {
  const marks = { ...outer };
  const tag = element.tagName;
  if (tag === 'B' || tag === 'STRONG') marks.bold = true;
  if (tag === 'I' || tag === 'EM') marks.italic = true;
  if (tag === 'U' || tag === 'INS') marks.underline = true;
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') marks.strike = true;
  const style = (element as HTMLElement).style as CSSStyleDeclaration | undefined;
  if (tag === 'A') {
    const href = externalAddress(element.getAttribute('href') ?? '');
    if (href) marks.link = href;
  }
  if (style !== undefined) {
    const size = /^(\d+(?:\.\d+)?)(pt|px)$/.exec(style.fontSize);
    if (size)
      marks.size = Math.min(1638, Math.max(1, Number(size[1]) * (size[2] === 'pt' ? 1 : 0.75)));
    if (style.color) {
      const ctx = document.createElement('canvas').getContext('2d');
      if (ctx) {
        ctx.fillStyle = style.color;
        if (/^#[0-9a-f]{6}$/i.test(ctx.fillStyle)) marks.color = ctx.fillStyle;
      }
    }
    const weight = style.fontWeight;
    if (weight === 'bold' || weight === 'bolder' || Number(weight) >= 600) marks.bold = true;
    else if (weight === 'normal' || (weight !== '' && Number(weight) < 600)) delete marks.bold;
    if (style.fontStyle === 'italic' || style.fontStyle === 'oblique') marks.italic = true;
    else if (style.fontStyle === 'normal') delete marks.italic;
    const decoration = `${style.textDecoration} ${style.textDecorationLine}`;
    if (decoration.includes('underline')) marks.underline = true;
    if (decoration.includes('line-through')) marks.strike = true;
  }
  return marks;
}

/** HTML from another app: its text in paragraphs, with the marks, headings and lists it keeps. */
export function htmlFragment(
  html: string,
  pictures: readonly (Picture | undefined)[] = [],
): Paragraph[] {
  let image = 0;
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  const paragraphs: Paragraph[] = [];
  let current: { style: string; list?: Paragraph['list']; runs: Run[] } | undefined;

  const end = () => {
    if (current === undefined) return;
    const runs = trimRuns(current.runs);
    const { style, list } = current;
    paragraphs.push({
      id: `h${paragraphs.length}`,
      style,
      ...(list === undefined ? {} : { list }),
      ...(runs.length === 0 ? {} : { runs }),
    });
    current = undefined;
  };
  const begin = (style: string, list?: Paragraph['list']) => {
    end();
    current = { style, runs: [], ...(list === undefined ? {} : { list }) };
  };

  const walk = (
    node: Node,
    marks: Inline,
    block: { style: string; list?: Paragraph['list'] },
    lists: string[],
  ) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ');
      if (text === '' || (text === ' ' && current === undefined)) return;
      current ??= {
        style: block.style,
        runs: [],
        ...(block.list === undefined ? {} : { list: block.list }),
      };
      current.runs.push({ text, ...marks });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    const tag = element.tagName;
    if (SKIPPED.has(tag)) return;
    if (tag === 'IMG') {
      const picture = pictures[image++];
      if (picture) {
        current ??= { ...block, runs: [] };
        current.runs.push({ text: '\uFFFC', ...marks, object: picture });
      } else {
        const src = element.getAttribute('src') ?? '';
        const link = externalAddress(src.startsWith('//') ? 'https:' + src : src) ?? marks.link;
        if (link) {
          current ??= { ...block, runs: [] };
          current.runs.push({ ...marks, link, text: element.getAttribute('alt') || link });
        }
      }
      return;
    }
    if (tag === 'BR') {
      // A line break ends the paragraph: a paragraph has no line breaks.
      if (current === undefined) begin(block.style, block.list);
      end();
      return;
    }
    const inner = inlineOf(element, marks);
    if (tag === 'UL' || tag === 'OL') {
      end();
      for (const child of element.childNodes) walk(child, inner, block, [...lists, tag]);
      end();
      return;
    }
    if (BLOCKS.has(tag)) {
      const heading = /^H([1-6])$/.exec(tag);
      let next: { style: string; list?: Paragraph['list'] } = block;
      if (heading !== null) next = { style: `Heading ${heading[1]}` };
      if (tag === 'LI') {
        const level = Math.min(8, Math.max(0, lists.length - 1));
        next = {
          style: 'Normal',
          list: lists.at(-1) === 'OL' ? { kind: 'number', level } : { kind: 'bullet', level },
        };
      }
      if ([...element.children].some((child) => BLOCKS.has(child.tagName))) end();
      else begin(next.style, next.list);
      for (const child of element.childNodes) walk(child, inner, next, lists);
      end();
      return;
    }
    for (const child of element.childNodes) walk(child, inner, block, lists);
  };
  for (const child of body.childNodes) walk(child, {}, { style: 'Normal' }, []);
  end();
  return paragraphs;
}

const sameInline = (a: Inline, b: Inline) =>
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.underline === b.underline &&
  a.strike === b.strike &&
  a.size === b.size &&
  a.color === b.color &&
  a.link === b.link;

/** A paragraph's runs without the spaces at its ends, and those side by side alike joined. */
function trimRuns(runs: Run[]): Run[] {
  const joined: Run[] = [];
  for (const run of runs) {
    const last = joined.at(-1);
    if (last !== undefined && !last.object && !run.object && sameInline(last, run)) {
      last.text += run.text;
    } else {
      joined.push({ ...run });
    }
  }
  const first = joined[0];
  if (first !== undefined) first.text = first.text.replace(/^ +/, '');
  const final = joined.at(-1);
  if (final !== undefined) final.text = final.text.replace(/ +$/, '');
  return joined.map((r) => ({ ...r, text: cleanText(r.text) })).filter((r) => r.text !== '');
}
