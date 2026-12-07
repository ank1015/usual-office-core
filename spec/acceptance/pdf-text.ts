// The text of a PDF as Chromium prints it, for tests: each page's text, read from the page's
// content streams (and the forms they draw) through the fonts' ToUnicode maps.
import { inflateSync } from 'node:zlib';

type PdfObject = { dict: string; stream?: Buffer };

function objects(pdf: Buffer): Map<number, PdfObject> {
  const text = pdf.toString('latin1');
  const out = new Map<number, PdfObject>();
  const re = /(\d+) 0 obj\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    const end = text.indexOf('endobj', start);
    if (end < 0) break;
    const body = text.slice(start, end);
    const at = body.indexOf('stream');
    if (at < 0) {
      out.set(Number(m[1]), { dict: body });
      continue;
    }
    const dict = body.slice(0, at);
    let from = start + at + 'stream'.length;
    if (text[from] === '\r') from++;
    if (text[from] === '\n') from++;
    const length = Number(/\/Length (\d+)/.exec(dict)?.[1] ?? '0');
    let data: Buffer = pdf.subarray(from, from + length);
    if (/\/FlateDecode/.test(dict)) {
      try {
        data = inflateSync(data);
      } catch {
        /* Not deflated after all. */
      }
    }
    out.set(Number(m[1]), { dict, stream: data });
    re.lastIndex = end;
  }
  return out;
}

const refs = (text: string, key: string) => {
  const at = text.indexOf(key);
  if (at < 0) return [];
  const rest = text.slice(at + key.length).trimStart();
  const list = rest.startsWith('[') ? rest.slice(0, rest.indexOf(']')) : rest.slice(0, 20);
  return [...list.matchAll(/(\d+) 0 R/g)].map((r) => Number(r[1]));
};

const utf16 = (hex: string) =>
  String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)));

/** A ToUnicode map: glyph code (hex) to text. */
function cmap(data: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const block of data.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const m of (block[1] ?? '').matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g))
      map.set((m[1] ?? '').toUpperCase(), utf16(m[2] ?? ''));
  for (const block of data.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const m of (block[1] ?? '').matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g,
    )) {
      const width = (m[1] ?? '').length;
      const lo = parseInt(m[1] ?? '0', 16);
      const hi = parseInt(m[2] ?? '0', 16);
      const base = parseInt(m[3] ?? '0', 16);
      for (let c = lo; c <= hi; c++)
        map.set(
          c.toString(16).toUpperCase().padStart(width, '0'),
          String.fromCharCode(base + c - lo),
        );
    }
  return map;
}

/** Each page's text, in page order. */
export function pdfPageTexts(pdf: Buffer): string[] {
  const all = objects(pdf);
  const fonts = new Map<number, Map<string, string>>();
  const fontMap = (id: number): Map<string, string> => {
    let map = fonts.get(id);
    if (!map) {
      const font = all.get(id);
      const to = font ? refs(font.dict, '/ToUnicode')[0] : undefined;
      const data = to === undefined ? undefined : all.get(to)?.stream?.toString('latin1');
      const descendant = font ? refs(font.dict, '/DescendantFonts')[0] : undefined;
      map = data ? cmap(data) : descendant !== undefined ? fontMap(descendant) : new Map();
      fonts.set(id, map);
    }
    return map;
  };
  /** A resources dictionary's fonts and forms by name. */
  const named = (dict: string, kind: '/Font' | '/XObject') => {
    const out = new Map<string, number>();
    const at = dict.indexOf(kind);
    if (at < 0) return out;
    let body = dict.slice(at + kind.length).trimStart();
    const ref = /^(\d+) 0 R/.exec(body);
    if (ref) body = all.get(Number(ref[1]))?.dict ?? '';
    else body = body.slice(0, body.indexOf('>>') + 2);
    for (const m of body.matchAll(/\/([\w.+-]+)\s+(\d+) 0 R/g)) out.set(m[1] ?? '', Number(m[2]));
    return out;
  };
  const resourcesOf = (dict: string) => {
    const ref = /\/Resources\s+(\d+) 0 R/.exec(dict);
    return ref ? (all.get(Number(ref[1]))?.dict ?? '') : dict;
  };
  const read = (content: string, resources: string, depth: number): string => {
    const fontsHere = named(resources, '/Font');
    const forms = named(resources, '/XObject');
    let font = new Map<string, string>();
    let out = '';
    const ops =
      /\/([\w.+-]+)\s+[\d.]+\s+Tf|(\[(?:[^\]\\]|\\.)*\]|<[0-9a-fA-F]*>)\s*(TJ|Tj)|\/([\w.+-]+)\s+Do/g;
    for (const m of content.matchAll(ops)) {
      if (m[1]) font = fontMap(fontsHere.get(m[1]) ?? -1);
      else if (m[2]) {
        for (const hex of m[2].matchAll(/<([0-9a-fA-F]*)>/g)) {
          const codes = (hex[1] ?? '').toUpperCase();
          const width = [...font.keys()][0]?.length ?? 4;
          for (let i = 0; i < codes.length; i += width)
            out += font.get(codes.slice(i, i + width)) ?? '';
        }
        out += ' ';
      } else if (m[4] && depth < 8) {
        const form = all.get(forms.get(m[4]) ?? -1);
        if (form?.stream && /\/Subtype\s*\/Form/.test(form.dict))
          out += read(form.stream.toString('latin1'), resourcesOf(form.dict), depth + 1);
      }
    }
    return out;
  };
  const pages = [...all.values()].filter((o) => /\/Type\s*\/Page\b(?!s)/.test(o.dict));
  const root = [...all.values()].find(
    (o) => /\/Type\s*\/Pages\b/.test(o.dict) && !/\/Parent/.test(o.dict),
  );
  const order = root ? leaves(root.dict) : [];
  function leaves(dict: string): string[] {
    return refs(dict, '/Kids').flatMap((id) => {
      const kid = all.get(id);
      if (!kid) return [];
      return /\/Type\s*\/Pages\b/.test(kid.dict) ? leaves(kid.dict) : [kid.dict];
    });
  }
  return (order.length ? order : pages.map((p) => p.dict)).map((dict) => {
    const contents = refs(dict, '/Contents').map(
      (id) => all.get(id)?.stream?.toString('latin1') ?? '',
    );
    return read(contents.join('\n'), resourcesOf(dict), 0).replace(/\s+/g, ' ').trim();
  });
}
