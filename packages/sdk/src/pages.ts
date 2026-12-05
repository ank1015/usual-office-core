// A page's HTML as a script reads and writes it (decisions 0022, 0025): without the IDs the engine
// gives its elements (`data-uid`), which a write carries over to the elements it keeps, so that
// they keep their comments; and the sites it uses that the workbook does not allow (0023).
//
// No DOM here: this runs in the Worker. The HTML is read only as far as start tags, end tags and
// what is in them, which is what carrying IDs needs; the engine reads it again in full.

const ID = 'data-uid';

/** Elements whose content is text, not HTML. */
const RAW = new Set([
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
]);
const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

type Attribute = { name: string; value: string; start: number; end: number };

export type Tag = {
  name: string;
  /** Where its `<` is, and just after its `>`. */
  start: number;
  end: number;
  /** Just after its name, where an attribute may be put. */
  nameEnd: number;
  attributes: Attribute[];
  /** Where what is in it begins and ends (its end tag's `<`), when it is closed. */
  contentEnd?: number;
  /** Tags in it, as indexes into the list. */
  children: number[];
  parent?: number;
};

function decode(text: string): string {
  return text.replaceAll(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (all, code: string) => {
    const c = code.toLowerCase();
    if (c === 'amp') return '&';
    if (c === 'lt') return '<';
    if (c === 'gt') return '>';
    if (c === 'quot') return '"';
    if (c === 'apos') return "'";
    if (c === 'nbsp') return ' ';
    const n = c.startsWith('#x') ? Number.parseInt(c.slice(2), 16) : Number(c.slice(1));
    return Number.isFinite(n) ? String.fromCodePoint(n) : all;
  });
}

const isSpace = (c: string | undefined) =>
  c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

function readAttributes(text: string, from: number): { attributes: Attribute[]; end: number } {
  const attributes: Attribute[] = [];
  let i = from;
  for (;;) {
    while (i < text.length && (isSpace(text[i]) || text[i] === '/')) {
      if (text[i] === '/' && text[i + 1] === '>') return { attributes, end: i + 2 };
      i++;
    }
    if (i >= text.length) return { attributes, end: text.length };
    if (text[i] === '>') return { attributes, end: i + 1 };
    const start = i;
    i++;
    while (i < text.length && !isSpace(text[i]) && !'/>='.includes(text[i] ?? '')) i++;
    const name = text.slice(start, i).toLowerCase();
    let j = i;
    while (isSpace(text[j])) j++;
    let value = '';
    if (text[j] === '=') {
      j++;
      while (isSpace(text[j])) j++;
      const quote = text[j];
      if (quote === '"' || quote === "'") {
        const close = text.indexOf(quote, j + 1);
        const end = close === -1 ? text.length : close;
        value = decode(text.slice(j + 1, end));
        i = Math.min(end + 1, text.length);
      } else {
        let end = j;
        while (end < text.length && !isSpace(text[end]) && text[end] !== '>') end++;
        value = decode(text.slice(j, end));
        i = end;
      }
    }
    attributes.push({ name, value, start, end: i });
  }
}

/** The start tags of `html`, in order, with what each holds. */
export function readTags(html: string): Tag[] {
  const tags: Tag[] = [];
  const open: number[] = [];
  let i = 0;
  const close = (name: string, at: number) => {
    const depth = open.findLastIndex((t) => tags[t]?.name === name);
    if (depth === -1) return;
    for (const t of open.splice(depth)) {
      const tag = tags[t];
      if (tag !== undefined) tag.contentEnd = at;
    }
  };
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const next = html[lt + 1] ?? '';
    if (next === '!' || next === '?') {
      const end = html.indexOf('>', lt);
      i = end === -1 ? html.length : end + 1;
      continue;
    }
    if (next === '/') {
      const match = /^<\/([a-zA-Z][^\s/>]*)[^>]*>?/.exec(html.slice(lt, lt + 200));
      if (match === null) {
        i = lt + 2;
        continue;
      }
      close((match[1] ?? '').toLowerCase(), lt);
      i = lt + match[0].length;
      continue;
    }
    if (!/[a-zA-Z]/.test(next)) {
      i = lt + 1;
      continue;
    }
    let nameEnd = lt + 1;
    while (
      nameEnd < html.length &&
      !isSpace(html[nameEnd]) &&
      !'/>'.includes(html[nameEnd] ?? '')
    ) {
      nameEnd++;
    }
    const name = html.slice(lt + 1, nameEnd).toLowerCase();
    const { attributes, end } = readAttributes(html, nameEnd);
    const index = tags.length;
    const parent = open.at(-1);
    tags.push({
      name,
      start: lt,
      end,
      nameEnd,
      attributes,
      children: [],
      ...(parent === undefined ? {} : { parent }),
    });
    if (parent !== undefined) tags[parent]?.children.push(index);
    const selfClosed = html[end - 2] === '/';
    if (RAW.has(name)) {
      const closing = html.toLowerCase().indexOf(`</${name}`, end);
      const at = closing === -1 ? html.length : closing;
      const tag = tags[index];
      if (tag !== undefined) tag.contentEnd = at;
      const gt = closing === -1 ? -1 : html.indexOf('>', closing);
      i = gt === -1 ? html.length : gt + 1;
      continue;
    }
    if (!VOID.has(name) && !selfClosed) open.push(index);
    i = end;
  }
  return tags;
}

const idOf = (tag: Tag) => tag.attributes.find((a) => a.name === ID)?.value;

/** `html` with every `data-uid` taken out: the page as a script reads it. */
export function withoutIds(html: string): string {
  const cuts: [number, number][] = [];
  for (const tag of readTags(html)) {
    for (const attribute of tag.attributes) {
      if (attribute.name !== ID) continue;
      let start = attribute.start;
      while (start > 0 && isSpace(html[start - 1])) start--;
      cuts.push([start, attribute.end]);
    }
  }
  let out = '';
  let at = 0;
  for (const [start, end] of cuts) {
    out += html.slice(at, start);
    at = end;
  }
  return out + html.slice(at);
}

/** A start tag as written, its ID left out: what says two tags are the same. */
function keyOf(html: string, tag: Tag): string {
  const id = tag.attributes.find((a) => a.name === ID);
  if (id === undefined) return html.slice(tag.start, tag.end);
  let start = id.start;
  while (start > tag.start && isSpace(html[start - 1])) start--;
  return html.slice(tag.start, start) + html.slice(id.end, tag.end);
}

/** Pairs of tags (old index, new index) that are the same element, in order. */
export function align(oldKeys: string[], newKeys: string[]): [number, number][] {
  const pairs: [number, number][] = [];
  let head = 0;
  while (head < oldKeys.length && head < newKeys.length && oldKeys[head] === newKeys[head]) {
    pairs.push([head, head]);
    head++;
  }
  let tail = 0;
  while (
    tail < oldKeys.length - head &&
    tail < newKeys.length - head &&
    oldKeys[oldKeys.length - 1 - tail] === newKeys[newKeys.length - 1 - tail]
  ) {
    tail++;
  }
  const a = oldKeys.slice(head, oldKeys.length - tail);
  const b = newKeys.slice(head, newKeys.length - tail);
  const middle: [number, number][] = [];
  if (a.length * b.length <= 4_000_000) {
    // The longest common sequence of the middle, by its table.
    const width = b.length + 1;
    const table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        table[i * width + j] =
          a[i] === b[j]
            ? (table[(i + 1) * width + j + 1] ?? 0) + 1
            : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        middle.push([i, j]);
        i++;
        j++;
      } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) i++;
      else j++;
    }
  } else {
    // Too large to compare in full: each new tag takes the next old one like it.
    let i = 0;
    for (let j = 0; j < b.length; j++) {
      const found = a.indexOf(b[j] ?? '', i);
      if (found !== -1) {
        middle.push([found, j]);
        i = found + 1;
      }
    }
  }
  for (const [i, j] of middle) pairs.push([i + head, j + head]);
  for (let k = tail; k > 0; k--) pairs.push([oldKeys.length - k, newKeys.length - k]);
  return pairs;
}

/**
 * `next` (a page as a script wrote it, without IDs) with the IDs of `before` (the page as it
 * is, with them) on the elements it keeps: those whose start tags are the same, and between
 * them, those of the same kind in the same order (an element whose attributes changed).
 */
export function carryIds(before: string, next: string): string {
  const oldTags = readTags(before);
  const newTags = readTags(next);
  const oldKeys = oldTags.map((t) => keyOf(before, t));
  const newKeys = newTags.map((t) => keyOf(next, t));
  const pairs = align(oldKeys, newKeys);
  // Between two matched tags, those left of one name are paired in order.
  const all: [number, number][] = [];
  let lastOld = -1;
  let lastNew = -1;
  for (const pair of [...pairs, [oldTags.length, newTags.length] as [number, number]]) {
    const [oi, ni] = pair;
    const olds = oldTags.slice(lastOld + 1, oi).map((t, k) => ({ t, k: lastOld + 1 + k }));
    const news = newTags.slice(lastNew + 1, ni).map((t, k) => ({ t, k: lastNew + 1 + k }));
    let from = 0;
    for (const n of news) {
      const at = olds.findIndex((o, k) => k >= from && o.t.name === n.t.name);
      if (at === -1) continue;
      const o = olds[at];
      if (o !== undefined) all.push([o.k, n.k]);
      from = at + 1;
    }
    if (oi < oldTags.length) all.push(pair);
    lastOld = oi;
    lastNew = ni;
  }
  const inserts: [number, string][] = [];
  const used = new Set<string>();
  for (const tag of newTags) {
    const id = idOf(tag);
    if (id !== undefined) used.add(id);
  }
  for (const [oi, ni] of all) {
    const id = idOf(oldTags[oi] as Tag);
    const tag = newTags[ni] as Tag;
    if (id === undefined || idOf(tag) !== undefined || used.has(id)) continue;
    used.add(id);
    inserts.push([tag.nameEnd, ` ${ID}="${id}"`]);
  }
  inserts.sort((x, y) => x[0] - y[0]);
  let out = '';
  let at = 0;
  for (const [index, text] of inserts) {
    out += next.slice(at, index) + text;
    at = index;
  }
  return out + next.slice(at);
}

type ElementOp =
  | { type: 'setElementContent'; sheet: string; element: string; html: string }
  | {
      type: 'setElementAttribute';
      sheet: string;
      element: string;
      name: string;
      value: string | undefined;
    };

/**
 * The edits to elements that make `before` `after` (both with IDs), when what changed is in one
 * element: the content of one that holds no elements with IDs, or the attributes of one's start
 * tag. Undefined when the page must be written whole.
 */
export function elementEdits(
  sheet: string,
  before: string,
  after: string,
): ElementOp[] | undefined {
  if (before === after) return [];
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++;
  }
  const changedEnd = before.length - end;
  const tags = readTags(before);
  // A change in one start tag: its attributes.
  const inTag = tags.find((t) => t.start < start && changedEnd < t.end);
  if (inTag !== undefined) {
    const id = idOf(inTag);
    if (id === undefined) return undefined;
    // What is now there must be that one start tag still, changed.
    const span = after.slice(inTag.start, inTag.end + after.length - before.length);
    const [now, ...more] = readTags(span);
    if (now === undefined || more.length > 0 || now.end !== span.length) return undefined;
    if (now.name !== inTag.name || idOf(now) !== id) return undefined;
    const was = new Map(
      inTag.attributes.filter((a) => a.name !== ID).map((a) => [a.name, a.value]),
    );
    const is = new Map(now.attributes.filter((a) => a.name !== ID).map((a) => [a.name, a.value]));
    const ops: ElementOp[] = [];
    for (const [name, value] of is) {
      if (was.get(name) !== value)
        ops.push({ type: 'setElementAttribute', sheet, element: id, name, value });
    }
    for (const name of was.keys()) {
      if (!is.has(name))
        ops.push({ type: 'setElementAttribute', sheet, element: id, name, value: undefined });
    }
    return ops.length === 0 ? undefined : ops;
  }
  // A change in what one element holds: the innermost with an ID around it, holding no others.
  const around = tags
    .filter(
      (t) =>
        idOf(t) !== undefined &&
        !RAW.has(t.name) &&
        t.contentEnd !== undefined &&
        t.end <= start &&
        changedEnd <= t.contentEnd,
    )
    .at(-1);
  if (around === undefined || around.contentEnd === undefined) return undefined;
  const id = idOf(around) as string;
  const content = after.slice(around.end, around.contentEnd + (after.length - before.length));
  if (readTags(content).some((t) => idOf(t) !== undefined)) return undefined;
  return [{ type: 'setElementContent', sheet, element: id, html: content }];
}

/** An element said for a comment's thread: its start tag (without its ID) and the start of its text. */
export function elementAt(html: string, id: string | undefined): string {
  if (id === undefined) return 'an element taken out';
  const tags = readTags(html);
  const tag = tags.find((t) => idOf(t) === id);
  if (tag === undefined) return 'an element taken out';
  const start = keyOf(html, tag);
  if (tag.contentEnd === undefined) return start;
  const inner = html.slice(tag.end, tag.contentEnd);
  const text = decode(
    inner
      .replaceAll(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replaceAll(/<[^>]*>/g, ' ')
      .replaceAll(/\s+/g, ' ')
      .trim(),
  );
  const chars = [...text];
  const clipped = chars.length > 40 ? `${chars.slice(0, 40).join('')}…` : text;
  return clipped === '' ? start : `${start} ${clipped}`;
}

/** Hosts that name standards, not sites a page reaches. */
const NOT_SITES = new Set(['www.w3.org']);

/** Whether a workbook's allowed sites (`example.com`, `*.example.com`) allow a host. */
export function allows(allowed: readonly string[], host: string): boolean {
  const h = host.toLowerCase();
  return allowed.some((site) =>
    site.startsWith('*.') ? h.endsWith(site.slice(1)) && h.length > site.length - 1 : h === site,
  );
}

/** The sites `html` loads from or sends to that `allowed` does not allow, each with where it is used first. */
export function sitesNotAllowed(
  html: string,
  allowed: readonly string[],
): { site: string; used: string }[] {
  // Links a person follows are not reached by the page itself.
  const links = readTags(html)
    .filter((t) => t.name === 'a' || t.name === 'area')
    .map((t) => [t.start, t.end] as const);
  const found = new Map<string, string>();
  for (const match of html.matchAll(
    /(?:https?:)?\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?[^\s"'`<>)]*/gi,
  )) {
    const at = match.index;
    if (links.some(([s, e]) => s <= at && at < e)) continue;
    const host = (match[1] ?? '').toLowerCase();
    if (NOT_SITES.has(host) || found.has(host) || allows(allowed, host)) continue;
    // A protocol-relative `//x.y` must follow a quote, `(` or `=`, or it is a comment's text.
    if (!match[0].startsWith('http') && !`"'(=\``.includes(html[at - 1] ?? '')) continue;
    const used = match[0];
    found.set(host, used.length > 120 ? `${used.slice(0, 120)}…` : used);
  }
  return [...found].map(([site, used]) => ({ site, used }));
}
