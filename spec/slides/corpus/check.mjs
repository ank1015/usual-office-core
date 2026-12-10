// Checks the generated corpus (spec/slides/corpus/README.md).
//
//   node spec/slides/corpus/check.mjs [folder] [--python] [--soffice <out>] [--schemas <xsd>]
//
// For every .pptx, .potx and .ppsx in `folder` (default spec/slides/corpus/generated/) it checks the zip, the
// content types, the relationships, that every XML part is well formed with its prefixes
// declared, the element order and attributes of the PresentationML and DrawingML it uses, and a
// set of PresentationML rules (ids, placeholders, glue, tables, sections). It then checks that
// make.mjs gives the same bytes again. Options run real readers as well:
//
//   --python          opens each file with python-pptx and lists its slides and shapes
//   --soffice <out>   converts each file to PDF, and its first slide to PNG, with LibreOffice
//   --schemas <xsd>   validates each XML part with xmllint against the ECMA-376 transitional
//                     schemas in <xsd> (pml.xsd, dml-main.xsd, opc-*.xsd, …)
//
// It exits with 1 when anything fails.

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import {
  AUTONUMBER_SCHEMES,
  PRESET_DASHES,
  PRESET_PATTERNS,
  PRESET_SHAPES,
  TEXT_WARPS,
  UNDERLINES,
  buildAll,
  crc32,
} from './make.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const sofficeOut = option('--soffice');
const schemaDir = option('--schemas');
const python = flag('--python');
const folder = resolve(args[0] ?? join(here, 'generated'));

const out = (line) => process.stdout.write(`${line}\n`);
let failures = 0;
const fail = (file, message) => {
  failures++;
  out(`FAIL ${file}: ${message}`);
};

// ---------------------------------------------------------------------------------------------
// Zip

function readZip(buf, file) {
  const entries = new Map();
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('no end of central directory');
  const count = buf.readUInt16LE(end + 10);
  const size = buf.readUInt32LE(end + 12);
  const start = buf.readUInt32LE(end + 16);
  if (start + size !== end)
    fail(file, 'central directory does not end where the end record starts');
  let p = start;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`bad central directory entry ${n}`);
    const method = buf.readUInt16LE(p + 10);
    const flags = buf.readUInt16LE(p + 8);
    const time = buf.readUInt16LE(p + 12);
    const date = buf.readUInt16LE(p + 14);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLength = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLength).toString('utf8');
    p += 46 + nameLength + extra + comment;
    if (buf.readUInt32LE(offset) !== 0x04034b50) throw new Error(`${name}: no local header`);
    const localName = buf
      .subarray(offset + 30, offset + 30 + buf.readUInt16LE(offset + 26))
      .toString('utf8');
    if (
      localName !== name ||
      buf.readUInt16LE(offset + 8) !== method ||
      buf.readUInt32LE(offset + 14) !== crc ||
      buf.readUInt32LE(offset + 18) !== csize ||
      buf.readUInt32LE(offset + 22) !== usize
    ) {
      fail(file, `${name}: local header differs from the central directory`);
    }
    if (flags & 0x0001) fail(file, `${name}: encrypted`);
    if (time !== 0 || date !== 0x21) fail(file, `${name}: timestamp is not 1980-01-01 00:00`);
    const dataStart = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const raw = buf.subarray(dataStart, dataStart + csize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`${name}: compression method ${method}`);
    if (data.length !== usize) fail(file, `${name}: size ${data.length}, header says ${usize}`);
    if (crc32(data) !== crc) fail(file, `${name}: CRC-32 does not match`);
    if (name.endsWith('/')) fail(file, `${name}: a folder entry`);
    const key = name.toLowerCase();
    if ([...entries.keys()].some((k) => k.toLowerCase() === key))
      fail(file, `${name}: twice in the zip`);
    entries.set(name, data);
  }
  return entries;
}

// ---------------------------------------------------------------------------------------------
// XML: a strict well-formedness parser with namespace checks

const KNOWN_NS = {
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  p14: 'http://schemas.microsoft.com/office/powerpoint/2010/main',
  p15: 'http://schemas.microsoft.com/office/powerpoint/2012/main',
  a14: 'http://schemas.microsoft.com/office/drawing/2010/main',
  a16: 'http://schemas.microsoft.com/office/drawing/2014/main',
  asvg: 'http://schemas.microsoft.com/office/drawing/2016/SVG/main',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
};
const NAME = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/;
const ENTITY = /^&(?:#\d+|#x[0-9A-Fa-f]+|lt|gt|amp|quot|apos);/;
const badChar = (text) => {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0xfffe || c === 0xffff)
      return true;
  }
  return false;
};

function checkText(text, where) {
  if (badChar(text)) throw new Error(`${where}: a character XML does not allow`);
  for (let i = text.indexOf('&'); i >= 0; i = text.indexOf('&', i + 1)) {
    if (!ENTITY.test(text.slice(i, i + 12)))
      throw new Error(`${where}: a bare & or unknown entity`);
  }
  if (text.includes('<')) throw new Error(`${where}: a < in text or a value`);
}

const decode = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');

const prefixOf = (n) => (n.includes(':') ? n.split(':')[0] : '');

/** Parses XML into { name, attrs, children, text, parent }; throws on anything not well formed. */
function parseXml(source) {
  let s = source;
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  let i = 0;
  if (s.startsWith('<?xml')) {
    const e = s.indexOf('?>');
    if (e < 0) throw new Error('unterminated XML declaration');
    i = e + 2;
  }
  const stack = [];
  const scopes = [{ xml: 'http://www.w3.org/XML/1998/namespace' }];
  let root = null;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    const text = s.slice(i, lt < 0 ? s.length : lt);
    if (text) {
      checkText(text, 'text');
      if (stack.length) stack[stack.length - 1].text += decode(text);
      else if (text.trim()) throw new Error('text outside the root element');
    }
    if (lt < 0) break;
    i = lt;
    if (s.startsWith('<!--', i)) {
      const e = s.indexOf('-->', i + 4);
      if (e < 0 || s.slice(i + 4, e).includes('--')) throw new Error('bad comment');
      i = e + 3;
    } else if (s.startsWith('<![CDATA[', i)) {
      const e = s.indexOf(']]>', i);
      if (e < 0 || !stack.length) throw new Error('bad CDATA');
      stack[stack.length - 1].text += s.slice(i + 9, e);
      i = e + 3;
    } else if (s.startsWith('<?', i)) {
      const e = s.indexOf('?>', i);
      if (e < 0) throw new Error('bad processing instruction');
      i = e + 2;
    } else if (s.startsWith('<!', i)) {
      throw new Error('a DOCTYPE or other declaration, which Open XML does not allow');
    } else if (s.startsWith('</', i)) {
      const e = s.indexOf('>', i);
      const name = s.slice(i + 2, e).trim();
      const open = stack.pop();
      scopes.pop();
      if (!open || open.name !== name) throw new Error(`</${name}> closes <${open?.name}>`);
      i = e + 1;
    } else {
      let j = i + 1;
      while (j < s.length && !/[\s/>]/.test(s[j])) j++;
      const name = s.slice(i + 1, j);
      if (!NAME.test(name)) throw new Error(`bad element name ${name}`);
      const attrs = {};
      for (;;) {
        while (/\s/.test(s[j])) j++;
        if (s[j] === '>' || s.startsWith('/>', j)) break;
        let k = j;
        while (k < s.length && !/[\s=/>]/.test(s[k])) k++;
        const attr = s.slice(j, k);
        if (!NAME.test(attr)) throw new Error(`<${name}>: bad attribute name ${attr}`);
        while (/\s/.test(s[k])) k++;
        if (s[k] !== '=') throw new Error(`<${name}>: attribute ${attr} has no value`);
        k++;
        while (/\s/.test(s[k])) k++;
        const quote = s[k];
        if (quote !== '"' && quote !== "'") throw new Error(`<${name}>: ${attr} is not quoted`);
        const e = s.indexOf(quote, k + 1);
        if (e < 0) throw new Error(`<${name}>: ${attr} is not closed`);
        const raw = s.slice(k + 1, e);
        checkText(raw, `<${name} ${attr}>`);
        if (attr in attrs) throw new Error(`<${name}>: ${attr} twice`);
        attrs[attr] = decode(raw);
        j = e + 1;
        if (!/[\s/>]/.test(s[j])) throw new Error(`<${name}>: no space after ${attr}`);
      }
      const scope = { ...scopes[scopes.length - 1] };
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'xmlns') scope[''] = v;
        else if (k.startsWith('xmlns:')) scope[k.slice(6)] = v;
      }
      const elPrefix = prefixOf(name);
      if (elPrefix && !(elPrefix in scope))
        throw new Error(`<${name}>: prefix ${elPrefix} is not declared`);
      for (const k of Object.keys(attrs)) {
        const ap = prefixOf(k);
        if (ap && ap !== 'xmlns' && !(ap in scope))
          throw new Error(`<${name}>: prefix of ${k} is not declared`);
      }
      for (const [prefix, uri] of Object.entries(KNOWN_NS)) {
        if (
          prefix in scope &&
          scope[prefix] !== uri &&
          (elPrefix === prefix || Object.keys(attrs).some((k) => k.startsWith(`${prefix}:`)))
        ) {
          throw new Error(`<${name}>: prefix ${prefix} is bound to ${scope[prefix]}`);
        }
      }
      const node = {
        name,
        attrs,
        children: [],
        text: '',
        parent: stack[stack.length - 1] ?? null,
        ns: scope,
      };
      if (node.parent) node.parent.children.push(node);
      else if (root) throw new Error('a second root element');
      else root = node;
      if (s.startsWith('/>', j)) {
        i = j + 2;
      } else {
        stack.push(node);
        scopes.push(scope);
        i = j + 1;
      }
    }
  }
  if (stack.length) throw new Error(`<${stack[stack.length - 1].name}> is not closed`);
  if (!root) throw new Error('no root element');
  return root;
}

function* walk(node) {
  yield node;
  for (const c of node.children) yield* walk(c);
}

// ---------------------------------------------------------------------------------------------
// Element order and attributes, from the ECMA-376 transitional schema's sequences

const FILLS = ['a:noFill', 'a:solidFill', 'a:gradFill', 'a:blipFill', 'a:pattFill', 'a:grpFill'];
const EFFECTS = ['a:effectLst', 'a:effectDag'];
const COLORS = ['a:scrgbClr', 'a:srgbClr', 'a:hslClr', 'a:sysClr', 'a:schemeClr', 'a:prstClr'];
const SHAPES = [
  'p:sp',
  'p:grpSp',
  'p:graphicFrame',
  'p:cxnSp',
  'p:pic',
  'p:contentPart',
  'mc:AlternateContent',
];
const PPR = [
  ['a:lnSpc'],
  ['a:spcBef'],
  ['a:spcAft'],
  ['a:buClrTx', 'a:buClr'],
  ['a:buSzTx', 'a:buSzPct', 'a:buSzPts'],
  ['a:buFontTx', 'a:buFont'],
  ['a:buNone', 'a:buAutoNum', 'a:buChar', 'a:buBlip'],
  ['a:tabLst'],
  ['a:defRPr'],
  ['a:extLst'],
];
const RPR = [
  ['a:ln'],
  FILLS,
  EFFECTS,
  ['a:highlight'],
  ['a:uLnTx', 'a:uLn'],
  ['a:uFillTx', 'a:uFill'],
  ['a:latin'],
  ['a:ea'],
  ['a:cs'],
  ['a:sym'],
  ['a:hlinkClick'],
  ['a:hlinkMouseOver'],
  ['a:rtl'],
  ['a:extLst'],
];
const SPPR = [
  ['a:xfrm'],
  ['a:custGeom', 'a:prstGeom'],
  FILLS,
  ['a:ln'],
  EFFECTS,
  ['a:scene3d'],
  ['a:sp3d'],
  ['a:extLst'],
];
const LINE = [
  ['a:noFill', 'a:solidFill', 'a:gradFill', 'a:pattFill'],
  ['a:prstDash', 'a:custDash'],
  ['a:round', 'a:bevel', 'a:miter'],
  ['a:headEnd'],
  ['a:tailEnd'],
  ['a:extLst'],
];
const TRANSITIONS = [
  'p:blinds',
  'p:checker',
  'p:circle',
  'p:dissolve',
  'p:comb',
  'p:cover',
  'p:cut',
  'p:diamond',
  'p:fade',
  'p:newsflash',
  'p:plus',
  'p:pull',
  'p:push',
  'p:random',
  'p:randomBar',
  'p:split',
  'p:strips',
  'p:wedge',
  'p:wheel',
  'p:wipe',
  'p:zoom',
];
const COLOR_MODS = [
  'a:tint',
  'a:shade',
  'a:comp',
  'a:inv',
  'a:gray',
  'a:alpha',
  'a:alphaOff',
  'a:alphaMod',
  'a:hue',
  'a:hueOff',
  'a:hueMod',
  'a:sat',
  'a:satOff',
  'a:satMod',
  'a:lum',
  'a:lumOff',
  'a:lumMod',
  'a:red',
  'a:redOff',
  'a:redMod',
  'a:green',
  'a:greenOff',
  'a:greenMod',
  'a:blue',
  'a:blueOff',
  'a:blueMod',
  'a:gamma',
  'a:invGamma',
];
const BLIP_EFFECTS = [
  'a:alphaBiLevel',
  'a:alphaCeiling',
  'a:alphaFloor',
  'a:alphaInv',
  'a:alphaMod',
  'a:alphaModFix',
  'a:alphaRepl',
  'a:biLevel',
  'a:blur',
  'a:clrChange',
  'a:clrRepl',
  'a:duotone',
  'a:fillOverlay',
  'a:grayscl',
  'a:hsl',
  'a:lum',
  'a:tint',
];
const LEVELS = [
  ['a:defPPr'],
  ...Array.from({ length: 9 }, (_, i) => [`a:lvl${i + 1}pPr`]),
  ['a:extLst'],
];
const CNVPR = [['a:hlinkClick'], ['a:hlinkHover'], ['a:extLst']];
const NVPR = [
  ['p:ph'],
  ['a:audioCd', 'a:wavAudioFile', 'a:audioFile', 'a:videoFile', 'a:quickTimeFile'],
  ['p:custDataLst'],
  ['p:extLst'],
];
const TBL_PART = [['a:tcTxStyle'], ['a:tcStyle']];
const CLR_SCHEME = [
  ['a:dk1'],
  ['a:lt1'],
  ['a:dk2'],
  ['a:lt2'],
  ...[1, 2, 3, 4, 5, 6].map((n) => [`a:accent${n}`]),
  ['a:hlink'],
  ['a:folHlink'],
  ['a:extLst'],
];

/** Children allowed in each element, as the schema's sequence: a list of groups in order. */
const SEQ = {
  'p:presentation': [
    ['p:sldMasterIdLst'],
    ['p:notesMasterIdLst'],
    ['p:handoutMasterIdLst'],
    ['p:sldIdLst'],
    ['p:sldSz'],
    ['p:notesSz'],
    ['p:smartTags'],
    ['p:embeddedFontLst'],
    ['p:custShowLst'],
    ['p:photoAlbum'],
    ['p:custDataLst'],
    ['p:kinsoku'],
    ['p:defaultTextStyle'],
    ['p:modifyVerifier'],
    ['p:extLst'],
  ],
  'p:sldMasterIdLst': [['p:sldMasterId']],
  'p:sldIdLst': [['p:sldId']],
  'p:notesMasterIdLst': [['p:notesMasterId']],
  'p:custShowLst': [['p:custShow']],
  'p:custShow': [['p:sldLst'], ['p:extLst']],
  'p:sldLst': [['p:sld']],
  'p:defaultTextStyle': LEVELS,
  'p:extLst': [['p:ext']],
  'a:extLst': [['a:ext']],
  'p:sld': [
    ['p:cSld'],
    ['p:clrMapOvr'],
    ['p:transition', 'mc:AlternateContent'],
    ['p:timing'],
    ['p:extLst'],
  ],
  'p:sldLayout': [
    ['p:cSld'],
    ['p:clrMapOvr'],
    ['p:transition'],
    ['p:timing'],
    ['p:hf'],
    ['p:extLst'],
  ],
  'p:sldMaster': [
    ['p:cSld'],
    ['p:clrMap'],
    ['p:sldLayoutIdLst'],
    ['p:transition'],
    ['p:timing'],
    ['p:hf'],
    ['p:txStyles'],
    ['p:extLst'],
  ],
  'p:sldLayoutIdLst': [['p:sldLayoutId']],
  'p:notesMaster': [['p:cSld'], ['p:clrMap'], ['p:hf'], ['p:notesStyle'], ['p:extLst']],
  'p:notesStyle': LEVELS,
  'p:notes': [['p:cSld'], ['p:clrMapOvr'], ['p:extLst']],
  'p:cSld': [['p:bg'], ['p:spTree'], ['p:custDataLst'], ['p:controls'], ['p:extLst']],
  'p:bg': [['p:bgPr', 'p:bgRef']],
  'p:bgPr': [FILLS, EFFECTS, ['p:extLst']],
  'p:bgRef': [COLORS],
  'p:clrMapOvr': [['a:masterClrMapping', 'a:overrideClrMapping']],
  'p:txStyles': [['p:titleStyle'], ['p:bodyStyle'], ['p:otherStyle'], ['p:extLst']],
  'p:titleStyle': LEVELS,
  'p:bodyStyle': LEVELS,
  'p:otherStyle': LEVELS,
  'p:spTree': [['p:nvGrpSpPr'], ['p:grpSpPr'], SHAPES, ['p:extLst']],
  'p:grpSp': [['p:nvGrpSpPr'], ['p:grpSpPr'], SHAPES, ['p:extLst']],
  'p:sp': [['p:nvSpPr'], ['p:spPr'], ['p:style'], ['p:txBody'], ['p:extLst']],
  'p:pic': [['p:nvPicPr'], ['p:blipFill'], ['p:spPr'], ['p:style'], ['p:extLst']],
  'p:cxnSp': [['p:nvCxnSpPr'], ['p:spPr'], ['p:style'], ['p:extLst']],
  'p:graphicFrame': [['p:nvGraphicFramePr'], ['p:xfrm'], ['a:graphic'], ['p:extLst']],
  'p:nvSpPr': [['p:cNvPr'], ['p:cNvSpPr'], ['p:nvPr']],
  'p:nvPicPr': [['p:cNvPr'], ['p:cNvPicPr'], ['p:nvPr']],
  'p:nvCxnSpPr': [['p:cNvPr'], ['p:cNvCxnSpPr'], ['p:nvPr']],
  'p:nvGrpSpPr': [['p:cNvPr'], ['p:cNvGrpSpPr'], ['p:nvPr']],
  'p:nvGraphicFramePr': [['p:cNvPr'], ['p:cNvGraphicFramePr'], ['p:nvPr']],
  'p:cNvPr': CNVPR,
  'p:cNvSpPr': [['a:spLocks'], ['a:extLst']],
  'p:cNvPicPr': [['a:picLocks'], ['a:extLst']],
  'p:cNvGrpSpPr': [['a:grpSpLocks'], ['a:extLst']],
  'p:cNvGraphicFramePr': [['a:graphicFrameLocks'], ['a:extLst']],
  'p:cNvCxnSpPr': [['a:cxnSpLocks'], ['a:stCxn'], ['a:endCxn'], ['a:extLst']],
  'p:nvPr': NVPR,
  'p:ph': [['p:extLst']],
  'p:spPr': SPPR,
  'p:grpSpPr': [['a:xfrm'], FILLS, EFFECTS, ['a:scene3d'], ['a:extLst']],
  'p:xfrm': [['a:off'], ['a:ext']],
  'a:xfrm': [['a:off'], ['a:ext'], ['a:chOff'], ['a:chExt']],
  'p:style': [['a:lnRef'], ['a:fillRef'], ['a:effectRef'], ['a:fontRef']],
  'a:lnRef': [COLORS],
  'a:fillRef': [COLORS],
  'a:effectRef': [COLORS],
  'a:fontRef': [COLORS],
  'p:txBody': [['a:bodyPr'], ['a:lstStyle'], ['a:p']],
  'a:txBody': [['a:bodyPr'], ['a:lstStyle'], ['a:p']],
  'a:bodyPr': [
    ['a:prstTxWarp'],
    ['a:noAutofit', 'a:normAutofit', 'a:spAutoFit'],
    ['a:scene3d'],
    ['a:sp3d', 'a:flatTx'],
    ['a:extLst'],
  ],
  'a:prstTxWarp': [['a:avLst']],
  'a:prstGeom': [['a:avLst']],
  'a:avLst': [['a:gd']],
  'a:gdLst': [['a:gd']],
  'a:lstStyle': LEVELS,
  'a:p': [['a:pPr'], ['a:r', 'a:br', 'a:fld'], ['a:endParaRPr']],
  'a:r': [['a:rPr'], ['a:t']],
  'a:br': [['a:rPr']],
  'a:fld': [['a:rPr'], ['a:pPr'], ['a:t']],
  'a:pPr': PPR,
  'a:defPPr': PPR,
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`a:lvl${i + 1}pPr`, PPR])),
  'a:rPr': RPR,
  'a:defRPr': RPR,
  'a:endParaRPr': RPR,
  'a:lnSpc': [['a:spcPct', 'a:spcPts']],
  'a:spcBef': [['a:spcPct', 'a:spcPts']],
  'a:spcAft': [['a:spcPct', 'a:spcPts']],
  'a:buClr': [COLORS],
  'a:buBlip': [['a:blip']],
  'a:tabLst': [['a:tab']],
  'a:highlight': [COLORS],
  'a:uFill': [FILLS],
  'a:ln': LINE,
  'a:uLn': LINE,
  'a:lnL': LINE,
  'a:lnR': LINE,
  'a:lnT': LINE,
  'a:lnB': LINE,
  'a:lnTlToBr': LINE,
  'a:lnBlToTr': LINE,
  'a:custDash': [['a:ds']],
  'a:solidFill': [COLORS],
  'a:gradFill': [['a:gsLst'], ['a:lin', 'a:path'], ['a:tileRect']],
  'a:gsLst': [['a:gs']],
  'a:gs': [COLORS],
  'a:gradFill>a:path': [['a:fillToRect']],
  'a:pattFill': [['a:fgClr'], ['a:bgClr']],
  'a:fgClr': [COLORS],
  'a:bgClr': [COLORS],
  'a:blipFill': [['a:blip'], ['a:srcRect'], ['a:tile', 'a:stretch']],
  'p:blipFill': [['a:blip'], ['a:srcRect'], ['a:tile', 'a:stretch']],
  'a:stretch': [['a:fillRect']],
  'a:blip': [BLIP_EFFECTS, ['a:extLst']],
  'a:duotone': [COLORS],
  'a:clrChange': [['a:clrFrom'], ['a:clrTo']],
  'a:clrFrom': [COLORS],
  'a:clrTo': [COLORS],
  'a:effectLst': [
    ['a:blur'],
    ['a:fillOverlay'],
    ['a:glow'],
    ['a:innerShdw'],
    ['a:outerShdw'],
    ['a:prstShdw'],
    ['a:reflection'],
    ['a:softEdge'],
  ],
  'a:glow': [COLORS],
  'a:innerShdw': [COLORS],
  'a:outerShdw': [COLORS],
  'a:prstShdw': [COLORS],
  'a:scene3d': [['a:camera'], ['a:lightRig'], ['a:backdrop'], ['a:extLst']],
  'a:camera': [['a:rot']],
  'a:lightRig': [['a:rot']],
  'a:sp3d': [['a:bevelT'], ['a:bevelB'], ['a:extrusionClr'], ['a:contourClr'], ['a:extLst']],
  'a:extrusionClr': [COLORS],
  'a:contourClr': [COLORS],
  'a:custGeom': [['a:avLst'], ['a:gdLst'], ['a:ahLst'], ['a:cxnLst'], ['a:rect'], ['a:pathLst']],
  'a:pathLst': [['a:path']],
  'a:pathLst>a:path': [['a:close', 'a:moveTo', 'a:lnTo', 'a:arcTo', 'a:quadBezTo', 'a:cubicBezTo']],
  'a:moveTo': [['a:pt']],
  'a:lnTo': [['a:pt']],
  'a:quadBezTo': [['a:pt']],
  'a:cubicBezTo': [['a:pt']],
  'a:graphic': [['a:graphicData']],
  'a:tbl': [['a:tblPr'], ['a:tblGrid'], ['a:tr']],
  'a:tblPr': [FILLS, EFFECTS, ['a:tableStyle', 'a:tableStyleId'], ['a:extLst']],
  'a:tblGrid': [['a:gridCol']],
  'a:gridCol': [['a:extLst']],
  'a:tr': [['a:tc'], ['a:extLst']],
  'a:tc': [['a:txBody'], ['a:tcPr'], ['a:extLst']],
  'a:tcPr': [
    ['a:lnL'],
    ['a:lnR'],
    ['a:lnT'],
    ['a:lnB'],
    ['a:lnTlToBr'],
    ['a:lnBlToTr'],
    ['a:cell3D'],
    FILLS,
    ['a:headers'],
    ['a:extLst'],
  ],
  'p:transition': [TRANSITIONS, ['p:sndAc'], ['p:extLst']],
  'mc:AlternateContent': [['mc:Choice'], ['mc:Fallback']],
  'p:timing': [['p:tnLst'], ['p:bldLst'], ['p:extLst']],
  'p:tnLst': [['p:par', 'p:seq', 'p:excl']],
  'p:childTnLst': [
    [
      'p:par',
      'p:seq',
      'p:excl',
      'p:anim',
      'p:animClr',
      'p:animEffect',
      'p:animMotion',
      'p:animRot',
      'p:animScale',
      'p:cmd',
      'p:set',
      'p:audio',
      'p:video',
    ],
  ],
  'p:par': [['p:cTn']],
  'p:seq': [['p:cTn'], ['p:prevCondLst'], ['p:nextCondLst']],
  'p:cTn': [
    ['p:stCondLst'],
    ['p:endCondLst'],
    ['p:endSync'],
    ['p:iterate'],
    ['p:childTnLst'],
    ['p:subTnLst'],
  ],
  'p:stCondLst': [['p:cond']],
  'p:prevCondLst': [['p:cond']],
  'p:nextCondLst': [['p:cond']],
  'p:cond': [['p:tgtEl', 'p:tn', 'p:rtn']],
  'p:tgtEl': [['p:sldTgt', 'p:sndTgt', 'p:spTgt', 'p:inkTgt']],
  'p:cBhvr': [['p:cTn'], ['p:tgtEl'], ['p:attrNameLst']],
  'p:attrNameLst': [['p:attrName']],
  'p:set': [['p:cBhvr'], ['p:to']],
  'p:to': [['p:boolVal', 'p:intVal', 'p:fltVal', 'p:strVal', 'p:clrVal']],
  'p:anim': [['p:cBhvr'], ['p:tavLst']],
  'p:tavLst': [['p:tav']],
  'p:tav': [['p:val']],
  'p:val': [['p:boolVal', 'p:intVal', 'p:fltVal', 'p:strVal', 'p:clrVal']],
  'p:animEffect': [['p:cBhvr'], ['p:progress']],
  'p:animRot': [['p:cBhvr']],
  'p:bldLst': [['p:bldP', 'p:bldDgm', 'p:bldOleChart', 'p:bldGraphic']],
  'p:cmLst': [['p:cm'], ['p:extLst']],
  'p:cm': [['p:pos'], ['p:text'], ['p:extLst']],
  'p:cmAuthorLst': [['p:cmAuthor']],
  'p:cmAuthor': [['p:extLst']],
  'p:presentationPr': [
    ['p:htmlPubPr'],
    ['p:webPr'],
    ['p:prnPr'],
    ['p:showPr'],
    ['p:clrMru'],
    ['p:extLst'],
  ],
  'p:showPr': [
    ['p:present', 'p:browse', 'p:kiosk'],
    ['p:sldAll', 'p:sldRg', 'p:custShow'],
    ['p:penClr'],
    ['p:extLst'],
  ],
  'p:penClr': [COLORS],
  'p:viewPr': [
    ['p:normalViewPr'],
    ['p:slideViewPr'],
    ['p:outlineViewPr'],
    ['p:notesTextViewPr'],
    ['p:sorterViewPr'],
    ['p:notesViewPr'],
    ['p:gridSpacing'],
    ['p:extLst'],
  ],
  'p:normalViewPr': [['p:restoredLeft'], ['p:restoredTop'], ['p:extLst']],
  'p:slideViewPr': [['p:cSldViewPr'], ['p:extLst']],
  'p:cSldViewPr': [['p:cViewPr'], ['p:guideLst'], ['p:extLst']],
  'p:cViewPr': [['p:scale'], ['p:origin']],
  'p:scale': [['a:sx'], ['a:sy']],
  'p:notesTextViewPr': [['p:cViewPr'], ['p:extLst']],
  'a:theme': [
    ['a:themeElements'],
    ['a:objectDefaults'],
    ['a:extraClrSchemeLst'],
    ['a:custClrLst'],
    ['a:extLst'],
  ],
  'a:themeElements': [['a:clrScheme'], ['a:fontScheme'], ['a:fmtScheme'], ['a:extLst']],
  'a:clrScheme': CLR_SCHEME,
  ...Object.fromEntries(CLR_SCHEME.slice(0, 12).map(([n]) => [n, [COLORS]])),
  'a:fontScheme': [['a:majorFont'], ['a:minorFont'], ['a:extLst']],
  'a:majorFont': [['a:latin'], ['a:ea'], ['a:cs'], ['a:font'], ['a:extLst']],
  'a:minorFont': [['a:latin'], ['a:ea'], ['a:cs'], ['a:font'], ['a:extLst']],
  'a:fmtScheme': [['a:fillStyleLst'], ['a:lnStyleLst'], ['a:effectStyleLst'], ['a:bgFillStyleLst']],
  'a:fillStyleLst': [FILLS],
  'a:bgFillStyleLst': [FILLS],
  'a:lnStyleLst': [['a:ln']],
  'a:effectStyleLst': [['a:effectStyle']],
  'a:effectStyle': [EFFECTS, ['a:scene3d'], ['a:sp3d']],
  'a:tblStyleLst': [['a:tblStyle']],
  'a:tblStyle': [
    ['a:tblBg'],
    ['a:wholeTbl'],
    ['a:band1H'],
    ['a:band2H'],
    ['a:band1V'],
    ['a:band2V'],
    ['a:lastCol'],
    ['a:firstCol'],
    ['a:lastRow'],
    ['a:seCell'],
    ['a:swCell'],
    ['a:firstRow'],
    ['a:neCell'],
    ['a:nwCell'],
    ['a:extLst'],
  ],
  ...Object.fromEntries(
    [
      'wholeTbl',
      'band1H',
      'band2H',
      'band1V',
      'band2V',
      'lastCol',
      'firstCol',
      'lastRow',
      'firstRow',
    ].map((n) => [`a:${n}`, TBL_PART]),
  ),
  'a:tcTxStyle': [['a:font', 'a:fontRef'], COLORS, ['a:extLst']],
  'a:tcStyle': [['a:tcBdr'], ['a:fill', 'a:fillRef'], ['a:cell3D']],
  'a:tcBdr': [
    ['a:left'],
    ['a:right'],
    ['a:top'],
    ['a:bottom'],
    ['a:insideH'],
    ['a:insideV'],
    ['a:tl2br'],
    ['a:tr2bl'],
    ['a:extLst'],
  ],
  ...Object.fromEntries(
    ['left', 'right', 'top', 'bottom', 'insideH', 'insideV'].map((n) => [
      `a:${n}`,
      [['a:ln', 'a:lnRef']],
    ]),
  ),
  'a:fill': [FILLS],
};
for (const c of COLORS) SEQ[c] = [COLOR_MODS];
// The chart elements the corpus uses, in CT_ChartSpace's, CT_BarChart's and the axes' order.
Object.assign(SEQ, {
  'c:chartSpace': [
    ['c:date1904'],
    ['c:lang'],
    ['c:roundedCorners'],
    ['mc:AlternateContent'],
    ['c:style'],
    ['c:clrMapOvr'],
    ['c:pivotSource'],
    ['c:protection'],
    ['c:chart'],
    ['c:spPr'],
    ['c:txPr'],
    ['c:externalData'],
    ['c:printSettings'],
    ['c:userShapes'],
    ['c:extLst'],
  ],
  'c:chart': [
    ['c:title'],
    ['c:autoTitleDeleted'],
    ['c:pivotFmts'],
    ['c:view3D'],
    ['c:floor'],
    ['c:sideWall'],
    ['c:backWall'],
    ['c:plotArea'],
    ['c:legend'],
    ['c:plotVisOnly'],
    ['c:dispBlanksAs'],
    ['c:extLst'],
  ],
  'c:plotArea': [
    ['c:layout'],
    ['c:barChart', 'c:pieChart', 'c:lineChart', 'c:areaChart', 'c:scatterChart', 'c:doughnutChart'],
    ['c:valAx', 'c:catAx', 'c:dateAx', 'c:serAx'],
    ['c:dTable'],
    ['c:spPr'],
    ['c:extLst'],
  ],
  'c:barChart': [
    ['c:barDir'],
    ['c:grouping'],
    ['c:varyColors'],
    ['c:ser'],
    ['c:dLbls'],
    ['c:gapWidth'],
    ['c:overlap'],
    ['c:serLines'],
    ['c:axId'],
    ['c:extLst'],
  ],
  'c:pieChart': [['c:varyColors'], ['c:ser'], ['c:dLbls'], ['c:firstSliceAng'], ['c:extLst']],
  'c:ser': [
    ['c:idx'],
    ['c:order'],
    ['c:tx'],
    ['c:spPr'],
    ['c:invertIfNegative', 'c:explosion'],
    ['c:pictureOptions'],
    ['c:dPt'],
    ['c:dLbls'],
    ['c:trendline'],
    ['c:errBars'],
    ['c:cat'],
    ['c:val'],
    ['c:shape'],
    ['c:extLst'],
  ],
  'c:tx': [['c:strRef', 'c:v']],
  'c:cat': [['c:strRef', 'c:numRef', 'c:strLit', 'c:numLit', 'c:multiLvlStrRef']],
  'c:val': [['c:numRef', 'c:numLit']],
  'c:strRef': [['c:f'], ['c:strCache'], ['c:extLst']],
  'c:numRef': [['c:f'], ['c:numCache'], ['c:extLst']],
  'c:strCache': [['c:ptCount'], ['c:pt'], ['c:extLst']],
  'c:strLit': [['c:ptCount'], ['c:pt'], ['c:extLst']],
  'c:numCache': [['c:formatCode'], ['c:ptCount'], ['c:pt'], ['c:extLst']],
  'c:numLit': [['c:formatCode'], ['c:ptCount'], ['c:pt'], ['c:extLst']],
  'c:pt': [['c:v']],
  'c:catAx': [
    ['c:axId'],
    ['c:scaling'],
    ['c:delete'],
    ['c:axPos'],
    ['c:majorGridlines'],
    ['c:minorGridlines'],
    ['c:title'],
    ['c:numFmt'],
    ['c:majorTickMark'],
    ['c:minorTickMark'],
    ['c:tickLblPos'],
    ['c:spPr'],
    ['c:txPr'],
    ['c:crossAx'],
    ['c:crosses', 'c:crossesAt'],
    ['c:auto'],
    ['c:lblAlgn'],
    ['c:lblOffset'],
    ['c:tickLblSkip'],
    ['c:tickMarkSkip'],
    ['c:noMultiLvlLbl'],
    ['c:extLst'],
  ],
  'c:valAx': [
    ['c:axId'],
    ['c:scaling'],
    ['c:delete'],
    ['c:axPos'],
    ['c:majorGridlines'],
    ['c:minorGridlines'],
    ['c:title'],
    ['c:numFmt'],
    ['c:majorTickMark'],
    ['c:minorTickMark'],
    ['c:tickLblPos'],
    ['c:spPr'],
    ['c:txPr'],
    ['c:crossAx'],
    ['c:crosses', 'c:crossesAt'],
    ['c:crossBetween'],
    ['c:majorUnit'],
    ['c:minorUnit'],
    ['c:dispUnits'],
    ['c:extLst'],
  ],
  'c:legend': [
    ['c:legendPos'],
    ['c:legendEntry'],
    ['c:layout'],
    ['c:overlay'],
    ['c:spPr'],
    ['c:txPr'],
  ],
  'c:externalData': [['c:autoUpdate']],
});

const RPR_ATTRS =
  'kumimoji lang altLang sz b i u strike kern cap spc normalizeH baseline noProof dirty err smtClean smtId bmk';
const PPR_ATTRS = 'marL marR lvl indent algn defTabSz rtl eaLnBrk fontAlgn latinLnBrk hangingPunct';
const LINK_ATTRS = 'r:id invalidUrl action tgtFrame tooltip history highlightClick endSnd';
const FONT_ATTRS = 'typeface panose pitchFamily charset';
const RECT_ATTRS = 'l t r b';

/** Attributes allowed on the elements whose attributes are checked. */
const ATTRS = {
  'a:xfrm': 'rot flipH flipV',
  'a:off': 'x y',
  'a:xfrm>a:ext': 'cx cy',
  'p:xfrm>a:ext': 'cx cy',
  'a:extLst>a:ext': 'uri',
  'p:extLst>p:ext': 'uri',
  'a:chOff': 'x y',
  'a:chExt': 'cx cy',
  'a:bodyPr':
    'rot spcFirstLastPara vertOverflow horzOverflow vert wrap lIns tIns rIns bIns numCol spcCol rtlCol fromWordArt anchor anchorCtr forceAA upright compatLnSpc',
  'a:pPr': PPR_ATTRS,
  'a:defPPr': PPR_ATTRS,
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`a:lvl${i + 1}pPr`, PPR_ATTRS])),
  'a:rPr': RPR_ATTRS,
  'a:defRPr': RPR_ATTRS,
  'a:endParaRPr': RPR_ATTRS,
  'a:ln': 'w cap cmpd algn',
  'a:uLn': 'w cap cmpd algn',
  ...Object.fromEntries(
    ['lnL', 'lnR', 'lnT', 'lnB', 'lnTlToBr', 'lnBlToTr'].map((n) => [`a:${n}`, 'w cap cmpd algn']),
  ),
  'a:prstDash': 'val',
  'a:ds': 'd sp',
  'a:miter': 'lim',
  'a:headEnd': 'type w len',
  'a:tailEnd': 'type w len',
  'a:prstGeom': 'prst',
  'a:gd': 'name fmla',
  'a:prstTxWarp': 'prst',
  'a:normAutofit': 'fontScale lnSpcReduction',
  'a:spAutoFit': '',
  'a:noAutofit': '',
  'p:ph': 'type orient sz idx hasCustomPrompt',
  'p:sp': 'useBgFill',
  'p:cNvPr': 'id name descr hidden title',
  'p:cNvSpPr': 'txBox',
  'p:transition': 'spd advClick advTm p14:dur',
  'p:fade': 'thruBlk',
  'p:cut': 'thruBlk',
  'p:push': 'dir',
  'p:wipe': 'dir',
  'p:cover': 'dir',
  'p:pull': 'dir',
  'p:split': 'orient dir',
  'p:strips': 'dir',
  'p:zoom': 'dir',
  'p:blinds': 'dir',
  'p:checker': 'dir',
  'p:comb': 'dir',
  'p:randomBar': 'dir',
  'p:wheel': 'spokes',
  'a:tcPr': 'marL marR marT marB vert anchor anchorCtr horzOverflow',
  'a:tc': 'rowSpan gridSpan hMerge vMerge id',
  'a:tr': 'h',
  'a:gridCol': 'w',
  'a:tblPr': 'rtl firstRow firstCol lastRow lastCol bandRow bandCol',
  'a:gradFill': 'flip rotWithShape',
  'a:gs': 'pos',
  'a:lin': 'ang scaled',
  'a:gradFill>a:path': 'path',
  'a:pathLst>a:path': 'w h fill stroke extrusionOk',
  'a:arcTo': 'wR hR stAng swAng',
  'a:pt': 'x y',
  'a:fillToRect': RECT_ATTRS,
  'a:tileRect': RECT_ATTRS,
  'a:srcRect': RECT_ATTRS,
  'a:fillRect': RECT_ATTRS,
  'a:pattFill': 'prst',
  'a:blipFill': 'dpi rotWithShape',
  'p:blipFill': 'dpi rotWithShape',
  'a:blip': 'r:embed r:link cstate',
  'a:tile': 'tx ty sx sy flip algn',
  'a:outerShdw': 'blurRad dist dir sx sy kx ky algn rotWithShape',
  'a:innerShdw': 'blurRad dist dir',
  'a:prstShdw': 'prst dist dir',
  'a:reflection': 'blurRad stA stPos endA endPos dist dir fadeDir sx sy kx ky algn rotWithShape',
  'a:glow': 'rad',
  'a:softEdge': 'rad',
  'a:camera': 'prst fov zoom',
  'a:lightRig': 'rig dir',
  'a:rot': 'lat lon rev',
  'a:bevelT': 'w h prst',
  'a:bevelB': 'w h prst',
  'a:sp3d': 'z extrusionH contourW prstMaterial',
  'a:hlinkClick': LINK_ATTRS,
  'a:hlinkHover': LINK_ATTRS,
  'a:hlinkMouseOver': LINK_ATTRS,
  'a:fld': 'id type',
  'a:buAutoNum': 'type startAt',
  'a:buChar': 'char',
  'a:buFont': FONT_ATTRS,
  'a:rPr>a:latin': FONT_ATTRS,
  'a:rPr>a:ea': FONT_ATTRS,
  'a:rPr>a:cs': FONT_ATTRS,
  'a:defRPr>a:latin': FONT_ATTRS,
  'a:tab': 'pos algn',
  'a:spcPct': 'val',
  'a:spcPts': 'val',
  'a:buSzPct': 'val',
  'a:buSzPts': 'val',
  'a:schemeClr': 'val',
  'a:srgbClr': 'val',
  'a:prstClr': 'val',
  'a:sysClr': 'val lastClr',
  'a:hslClr': 'hue sat lum',
  'a:scrgbClr': 'r g b',
  'a:stCxn': 'id idx',
  'a:endCxn': 'id idx',
  'p:sld': 'showMasterSp showMasterPhAnim show',
  'p:sldLst>p:sld': 'r:id',
  'p:sldLayout': 'showMasterSp showMasterPhAnim matchingName type preserve userDrawn',
  'p:presentation':
    'serverZoom firstSlideNum showSpecialPlsOnTitleSld rtl removePersonalInfoOnSave compatMode strictFirstAndLastChars embedTrueTypeFonts saveSubsetFonts autoCompressPictures bookmarkIdSeed conformance',
  'p:sldId': 'id r:id',
  'p:sldMasterId': 'id r:id',
  'p:sldLayoutId': 'id r:id',
  'p:hf': 'sldNum hdr ftr dt',
  'p:cTn':
    'id presetID presetClass presetSubtype dur repeatCount repeatDur spd accel decel autoRev restart fill syncBehavior tmFilter evtFilter display masterRel bldLvl grpId afterEffect nodeType nodePh',
  'p:cond': 'evt delay',
  'p:bldP': 'spid grpId uiExpand build bldLvl animBg autoUpdateAnimBg rev advAuto',
  'p:seq': 'concurrent prevAc nextAc',
  'p:anim': 'by from to calcmode valueType',
  'p:cBhvr': 'additive accumulate xfrmType from to by rctx override',
  'p:animEffect': 'transition filter prLst',
  'p:animRot': 'by from to',
  'p:tav': 'tm fmla',
  'p:cm': 'authorId dt idx',
  'p:cmAuthor': 'id name initials lastIdx clrIdx',
  'p:custShow': 'name id',
  'p:sldSz': 'cx cy type',
  'p:showPr': 'loop showNarration showAnimation useTimings',
  'p:bgRef': 'idx',
  'a:lnRef': 'idx',
  'a:fillRef': 'idx',
  'a:effectRef': 'idx',
  'a:fontRef': 'idx',
};

/** Values allowed for some attributes. */
const VALUES = {
  'a:prstGeom@prst': PRESET_SHAPES,
  'a:pattFill@prst': PRESET_PATTERNS,
  'a:prstDash@val': PRESET_DASHES,
  'a:buAutoNum@type': AUTONUMBER_SCHEMES,
  'a:prstTxWarp@prst': TEXT_WARPS,
  'a:rPr@u': ['none', ...UNDERLINES],
  'a:rPr@strike': ['noStrike', 'sngStrike', 'dblStrike'],
  'a:rPr@cap': ['none', 'small', 'all'],
  'a:bodyPr@anchor': ['t', 'ctr', 'b', 'just', 'dist'],
  'a:bodyPr@vert': [
    'horz',
    'vert',
    'vert270',
    'wordArtVert',
    'eaVert',
    'mongolianVert',
    'wordArtVertRtl',
  ],
  'a:bodyPr@wrap': ['none', 'square'],
  'a:pPr@algn': ['l', 'ctr', 'r', 'just', 'justLow', 'dist', 'thaiDist'],
  'a:pPr@fontAlgn': ['auto', 't', 'ctr', 'base', 'b'],
  'a:tab@algn': ['l', 'ctr', 'r', 'dec'],
  'a:ln@cap': ['rnd', 'sq', 'flat'],
  'a:ln@cmpd': ['sng', 'dbl', 'thickThin', 'thinThick', 'tri'],
  'a:ln@algn': ['ctr', 'in'],
  'a:headEnd@type': ['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow'],
  'a:tailEnd@type': ['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow'],
  'a:headEnd@w': ['sm', 'med', 'lg'],
  'a:headEnd@len': ['sm', 'med', 'lg'],
  'a:tailEnd@w': ['sm', 'med', 'lg'],
  'a:tailEnd@len': ['sm', 'med', 'lg'],
  'p:transition@spd': ['slow', 'med', 'fast'],
  'p:ph@type': [
    'title',
    'body',
    'ctrTitle',
    'subTitle',
    'dt',
    'sldNum',
    'ftr',
    'hdr',
    'obj',
    'chart',
    'tbl',
    'clipArt',
    'dgm',
    'media',
    'sldImg',
    'pic',
  ],
  'p:ph@sz': ['full', 'half', 'quarter'],
  'p:ph@orient': ['horz', 'vert'],
  'a:fld@type': [
    'slidenum',
    'datetime',
    'datetimeFigureOut',
    ...Array.from({ length: 13 }, (_, i) => `datetime${i + 1}`),
  ],
  'p:sldSz@type': [
    'screen4x3',
    'letter',
    'A4',
    '35mm',
    'overhead',
    'banner',
    'custom',
    'ledger',
    'A3',
    'B4ISO',
    'B5ISO',
    'B4JIS',
    'B5JIS',
    'hagakiCard',
    'screen16x9',
    'screen16x10',
  ],
  'p:sldLayout@type': [
    'title',
    'tx',
    'twoColTx',
    'tbl',
    'txAndChart',
    'chartAndTx',
    'dgm',
    'chart',
    'txAndClipArt',
    'clipArtAndTx',
    'titleOnly',
    'blank',
    'txAndObj',
    'objAndTx',
    'objOnly',
    'obj',
    'txAndMedia',
    'mediaAndTx',
    'objOverTx',
    'txOverObj',
    'txAndTwoObj',
    'twoObjAndTx',
    'twoObjOverTx',
    'fourObj',
    'vertTx',
    'clipArtAndVertTx',
    'vertTitleAndTx',
    'vertTitleAndTxOverChart',
    'twoObj',
    'objAndTwoObj',
    'twoObjAndObj',
    'cust',
    'secHead',
    'twoTxTwoObj',
    'objTx',
    'picTx',
  ],
  'a:tcPr@anchor': ['t', 'ctr', 'b', 'just', 'dist'],
  'a:tcPr@vert': [
    'horz',
    'vert',
    'vert270',
    'wordArtVert',
    'eaVert',
    'mongolianVert',
    'wordArtVertRtl',
  ],
};
for (const tag of ['a:defRPr', 'a:endParaRPr']) {
  for (const a of ['u', 'strike', 'cap']) VALUES[`${tag}@${a}`] = VALUES[`a:rPr@${a}`];
}
for (const tag of ['a:defPPr', ...Array.from({ length: 9 }, (_, i) => `a:lvl${i + 1}pPr`)]) {
  VALUES[`${tag}@algn`] = VALUES['a:pPr@algn'];
}

const underChoice = (n) => (n ? n.name === 'mc:Choice' || underChoice(n.parent) : false);

function checkSchemaShape(root, report) {
  for (const node of walk(root)) {
    // A Choice holds what its extension defines; the Fallback is what the schema checks.
    if (underChoice(node.parent)) continue;
    const parentName = node.parent?.name;
    const key = (map) =>
      parentName && map[`${parentName}>${node.name}`] !== undefined
        ? `${parentName}>${node.name}`
        : node.name;
    const seqKey = key(SEQ);
    const seq = SEQ[seqKey];
    // Extension content is not ours to order; Choice and Fallback hold what their parent would.
    const insideExt =
      node.name === 'p:ext' ||
      node.name === 'a:ext' ||
      node.name === 'mc:Choice' ||
      node.name === 'mc:Fallback';
    if (seq && !insideExt) {
      let last = -1;
      for (const child of node.children) {
        const at = seq.findIndex((group) => group.includes(child.name));
        if (at < 0) report(`<${child.name}> is not allowed in <${node.name}>`);
        else if (at < last) report(`<${child.name}> comes too late in <${node.name}>`);
        else last = at;
      }
    }
    if (node.name === 'mc:Choice' || node.name === 'mc:Fallback') {
      const container = node.parent?.parent;
      const allowed = container && SEQ[container.name];
      if (allowed) {
        for (const child of node.children) {
          if (!allowed.some((g) => g.includes(child.name)))
            report(`<${child.name}> in <${node.name}> is not allowed in <${container.name}>`);
        }
      }
    }
    const attrKey = key(ATTRS);
    const allowedAttrs = ATTRS[attrKey];
    if (allowedAttrs !== undefined) {
      const list = allowedAttrs.split(' ').filter(Boolean);
      for (const a of Object.keys(node.attrs)) {
        if (a.startsWith('xmlns')) continue;
        if (!list.includes(a)) report(`<${node.name}> has no attribute ${a}`);
      }
    }
    for (const [a, v] of Object.entries(node.attrs)) {
      const values = VALUES[`${node.name}@${a}`];
      if (values && !values.includes(v))
        report(`<${node.name} ${a}="${v}"> is not a value the schema allows`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Package: content types, relationships and PresentationML rules

const OD = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const PML_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.';
const EXPECTED_TYPE = {
  [`${OD}officeDocument`]:
    /presentationml\.(presentation|template|slideshow)\.main\+xml$|spreadsheetml\.sheet\.main\+xml$/,
  'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties':
    'application/vnd.openxmlformats-package.core-properties+xml',
  [`${OD}extended-properties`]:
    'application/vnd.openxmlformats-officedocument.extended-properties+xml',
  [`${OD}slide`]: `${PML_TYPE}slide+xml`,
  [`${OD}slideLayout`]: `${PML_TYPE}slideLayout+xml`,
  [`${OD}slideMaster`]: `${PML_TYPE}slideMaster+xml`,
  [`${OD}notesMaster`]: `${PML_TYPE}notesMaster+xml`,
  [`${OD}notesSlide`]: `${PML_TYPE}notesSlide+xml`,
  [`${OD}presProps`]: `${PML_TYPE}presProps+xml`,
  [`${OD}viewProps`]: `${PML_TYPE}viewProps+xml`,
  [`${OD}tableStyles`]: `${PML_TYPE}tableStyles+xml`,
  [`${OD}commentAuthors`]: `${PML_TYPE}commentAuthors+xml`,
  [`${OD}comments`]: `${PML_TYPE}comments+xml`,
  [`${OD}theme`]: 'application/vnd.openxmlformats-officedocument.theme+xml',
  [`${OD}image`]: /^image\//,
  [`${OD}video`]: /^video\//,
  'http://schemas.microsoft.com/office/2007/relationships/media': /^(video|audio)\//,
  [`${OD}chart`]: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
  [`${OD}package`]: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  [`${OD}vmlDrawing`]: 'application/vnd.openxmlformats-officedocument.vmlDrawing',
  [`${OD}customXmlProps`]: 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml',
  'http://schemas.microsoft.com/office/2007/relationships/hdphoto': /^image\//,
  'http://schemas.microsoft.com/office/2017/06/relationships/model3d': 'model/gltf-binary',
  [`${OD}font`]: 'application/x-fontdata',
};
/** The main part's content type for each file extension. */
const MAIN_TYPE = {
  pptx: `${PML_TYPE}presentation.main+xml`,
  potx: `${PML_TYPE}template.main+xml`,
  ppsx: `${PML_TYPE}slideshow.main+xml`,
};
const OFFICE_NS = 'urn:schemas-microsoft-com:office:office';
/** Relationships a part has without naming them in an r: attribute. */
const IMPLICIT = new Set([
  'officeDocument',
  'core-properties',
  'extended-properties',
  'slideLayout@slide',
  'slideMaster@slideLayout',
  'theme@slideMaster',
  'theme@notesMaster',
  'theme@presentation',
  'notesSlide@slide',
  'comments@slide',
  'notesMaster@notesSlide',
  'slide@notesSlide',
  'presProps@presentation',
  'viewProps@presentation',
  'tableStyles@presentation',
  'commentAuthors@presentation',
  'vmlDrawing@slide',
  'customXml@presentation',
  'customXmlProps',
]);
const kindOf = (type) => type.split('/').pop();
const partKind = (name) => {
  if (name === 'ppt/presentation.xml') return 'presentation';
  const m = /\/(slide|slideLayout|slideMaster|notesSlide|notesMaster)\d+\.xml$/.exec(name);
  return m ? m[1] : 'other';
};

function relsName(part) {
  const i = part.lastIndexOf('/');
  return `${part.slice(0, i + 1)}_rels/${part.slice(i + 1)}.rels`;
}

/** Checks a package; `embedded` packages (a chart's workbook) get the OPC checks alone. */
function checkPackage(file, parts, embedded = false) {
  const report = (m) => fail(file, m);
  const xml = new Map();
  for (const [name, data] of parts) {
    if (name.endsWith('.xlsx')) checkPackage(`${file} ${name}`, readZip(data, name), true);
    if (!/\.(xml|rels|vml)$/.test(name)) continue;
    const text = data.toString('utf8');
    if (Buffer.from(text, 'utf8').compare(data) !== 0) report(`${name}: not UTF-8`);
    try {
      xml.set(name, parseXml(text));
    } catch (e) {
      report(`${name}: ${e.message}`);
    }
  }

  const types = xml.get('[Content_Types].xml');
  if (!types) return report('no [Content_Types].xml');
  const defaults = new Map();
  const overrides = new Map();
  for (const n of types.children) {
    if (n.name === 'Default') defaults.set(n.attrs.Extension.toLowerCase(), n.attrs.ContentType);
    else if (n.name === 'Override')
      overrides.set(n.attrs.PartName.toLowerCase(), n.attrs.ContentType);
    else report(`[Content_Types].xml: <${n.name}>`);
  }
  const typeOf = (name) =>
    overrides.get(`/${name}`.toLowerCase()) ?? defaults.get(name.split('.').pop().toLowerCase());
  for (const name of parts.keys()) {
    if (name === '[Content_Types].xml') continue;
    if (!typeOf(name)) report(`${name}: no content type`);
  }
  const main = MAIN_TYPE[file.split('.').pop()];
  if (!embedded && typeOf('ppt/presentation.xml') !== main)
    report(`ppt/presentation.xml is not typed ${main}`);
  for (const pn of overrides.keys()) {
    if (![...parts.keys()].some((n) => `/${n}`.toLowerCase() === pn))
      report(`an override for missing part ${pn}`);
  }
  for (const name of parts.keys()) {
    if (
      name.endsWith('.rels') &&
      typeOf(name) !== 'application/vnd.openxmlformats-package.relationships+xml'
    ) {
      report(`${name}: not typed as relationships`);
    }
  }

  // Relationships
  const rels = new Map();
  for (const [name, root] of xml) {
    const m = /^(.*?)_rels\/([^/]*)\.rels$/.exec(name);
    if (!m) continue;
    const source = m[1] + m[2];
    if (source && !parts.has(source)) report(`${name}: for a missing part`);
    const list = new Map();
    for (const r of root.children) {
      if (r.name !== 'Relationship') report(`${name}: <${r.name}>`);
      const { Id: id, Type: type, Target: target, TargetMode: mode } = r.attrs;
      if (!id || !type || target === undefined)
        report(`${name}: a relationship without Id, Type or Target`);
      if (list.has(id)) report(`${name}: ${id} twice`);
      let resolved = null;
      if (mode !== 'External') {
        resolved = target.startsWith('/')
          ? target.slice(1)
          : posix.normalize(posix.join(posix.dirname(source || 'x'), target));
        if (!parts.has(resolved)) report(`${name}: ${id} points at missing ${resolved}`);
        const expected = EXPECTED_TYPE[type];
        const actual = typeOf(resolved);
        if (
          expected &&
          actual &&
          (expected instanceof RegExp ? !expected.test(actual) : expected !== actual)
        ) {
          report(`${name}: ${id} (${kindOf(type)}) points at a part of type ${actual}`);
        }
      }
      list.set(id, { type, target, resolved, used: false });
    }
    rels.set(source, list);
  }

  // Every part is reached from the package's relationships.
  const reached = new Set(['[Content_Types].xml']);
  const queue = [''];
  while (queue.length) {
    const source = queue.shift();
    if (source) reached.add(source);
    const list = rels.get(source);
    if (!list) continue;
    reached.add(source ? relsName(source) : '_rels/.rels');
    for (const r of list.values())
      if (r.resolved && !reached.has(r.resolved)) {
        reached.add(r.resolved);
        queue.push(r.resolved);
      }
  }
  for (const name of parts.keys())
    if (!reached.has(name)) report(`${name}: no relationship reaches it`);

  // r: attributes name relationships of their part, and named ones are used.
  for (const [name, root] of xml) {
    if (name.endsWith('.rels') || name === '[Content_Types].xml') continue;
    const list = rels.get(name) ?? new Map();
    for (const node of walk(root)) {
      for (const [a, v] of Object.entries(node.attrs)) {
        const prefix = a.split(':')[0];
        const named =
          node.ns[prefix] === KNOWN_NS.r || (node.ns[prefix] === OFFICE_NS && a.endsWith(':relid'));
        if (!a.includes(':') || !named) continue;
        if (v === '') continue;
        const r = list.get(v);
        if (!r) report(`${name}: <${node.name} ${a}="${v}"> names no relationship`);
        else r.used = true;
      }
    }
    for (const [id, r] of list) {
      const kind = kindOf(r.type);
      if (!r.used && !IMPLICIT.has(kind) && !IMPLICIT.has(`${kind}@${partKind(name)}`)) {
        report(`${name}: ${id} (${kind}) is never named`);
      }
    }
  }

  if (embedded) return;
  // Schema order and attributes
  for (const [name, root] of xml) {
    if (name.endsWith('.rels') || name === '[Content_Types].xml' || name.startsWith('docProps/'))
      continue;
    checkSchemaShape(root, (m) => report(`${name}: ${m}`));
  }

  checkPresentation(file, parts, xml, rels, report);
}

const one = (list, kind) =>
  [...(list ?? new Map()).values()].filter((r) => kindOf(r.type) === kind);

const childNamed = (node, name) => node.children.find((c) => c.name === name);
const allNamed = (node, name) => [...walk(node)].filter((n) => n.name === name);

function checkPresentation(file, parts, xml, rels, report) {
  const pres = xml.get('ppt/presentation.xml');
  if (!pres) return report('no ppt/presentation.xml');
  const presRels = rels.get('ppt/presentation.xml');

  const size = childNamed(pres, 'p:sldSz')?.attrs ?? {};
  for (const k of ['cx', 'cy'])
    if (!(size[k] >= 914400 && size[k] <= 51206400))
      report(`sldSz ${k}=${size[k]} is out of range`);

  // Each table style a table names is defined in tableStyles.xml, as PowerPoint writes it.
  const defined = new Set(
    allNamed(xml.get('ppt/tableStyles.xml') ?? pres, 'a:tblStyle').map((n) => n.attrs.styleId),
  );
  for (const [name, root] of xml) {
    for (const n of allNamed(root, 'a:tableStyleId'))
      if (!defined.has(n.text)) report(`${name}: table style ${n.text} is not in tableStyles.xml`);
    // Chart caches hold as many points as they say.
    for (const n of allNamed(root, 'c:ptCount')) {
      const pts = n.parent.children.filter((c) => c.name === 'c:pt').length;
      if (pts !== Number(n.attrs.val)) report(`${name}: ptCount ${n.attrs.val} with ${pts} points`);
    }
  }

  const slideIds = new Map();
  for (const s of allNamed(pres, 'p:sldId')) {
    const id = Number(s.attrs.id);
    if (!(id >= 256 && id < 2147483648)) report(`sldId ${id} is out of range`);
    if (slideIds.has(id)) report(`sldId ${id} twice`);
    const r = presRels.get(s.attrs['r:id']);
    if (r && kindOf(r.type) !== 'slide')
      report(`sldId ${id} names a ${kindOf(r.type)} relationship`);
    slideIds.set(id, r?.resolved);
  }
  const bigIds = new Set();
  const checkBig = (id, what) => {
    if (!(id >= 2147483648)) report(`${what} id ${id} is below 2147483648`);
    if (bigIds.has(id)) report(`${what} id ${id} is used twice among masters and layouts`);
    bigIds.add(id);
  };
  for (const m of allNamed(pres, 'p:sldMasterId')) {
    checkBig(Number(m.attrs.id), 'master');
    const master = presRels.get(m.attrs['r:id'])?.resolved;
    const root = master && xml.get(master);
    if (!root) continue;
    for (const l of allNamed(root, 'p:sldLayoutId')) checkBig(Number(l.attrs.id), 'layout');
  }

  for (const sec of allNamed(pres, 'p14:sldId')) {
    if (!slideIds.has(Number(sec.attrs.id))) report(`section names missing slide ${sec.attrs.id}`);
  }
  const inSections = allNamed(pres, 'p14:sldId').map((n) => Number(n.attrs.id));
  if (
    inSections.length &&
    (inSections.length !== slideIds.size || new Set(inSections).size !== slideIds.size)
  ) {
    report('sections do not hold every slide once');
  }
  for (const s of allNamed(pres, 'p:sld')) {
    const r = presRels.get(s.attrs['r:id']);
    if (!r || kindOf(r.type) !== 'slide')
      report('a custom show names something other than a slide');
  }

  const phOf = (node) => {
    const ph = allNamed(node, 'p:ph')[0];
    return ph ? { type: ph.attrs.type ?? 'obj', idx: Number(ph.attrs.idx ?? 0) } : null;
  };
  const placeholdersIn = (root) =>
    [...walk(childNamed(root, 'p:cSld'))]
      .filter((n) => n.name === 'p:nvPr' && childNamed(n, 'p:ph'))
      .map((n) => phOf(n));

  for (const [name, root] of xml) {
    const kind = partKind(name);
    if (kind === 'other' || kind === 'presentation') continue;
    const list = rels.get(name);
    const parentKind = {
      slide: 'slideLayout',
      slideLayout: 'slideMaster',
      slideMaster: 'theme',
      notesSlide: 'notesMaster',
      notesMaster: 'theme',
    }[kind];
    const parents = one(list, parentKind);
    if (parents.length !== 1)
      report(`${name}: ${parents.length} ${parentKind} relationships, not 1`);

    // DrawingML ids unique in a part, and what names them exists.
    const ids = new Set();
    // A Choice and its Fallback are one object, so ids count once: in the Fallback.
    for (const c of allNamed(root, 'p:cNvPr').filter((n) => !underChoice(n))) {
      if (ids.has(c.attrs.id)) report(`${name}: shape id ${c.attrs.id} twice`);
      ids.add(c.attrs.id);
    }
    for (const n of [...allNamed(root, 'a:stCxn'), ...allNamed(root, 'a:endCxn')]) {
      if (!ids.has(n.attrs.id))
        report(`${name}: a connector is glued to missing shape ${n.attrs.id}`);
    }
    for (const n of [...allNamed(root, 'p:spTgt'), ...allNamed(root, 'p:bldP')]) {
      if (!ids.has(n.attrs.spid))
        report(`${name}: <${n.name}> names missing shape ${n.attrs.spid}`);
    }
    const ctnIds = allNamed(root, 'p:cTn').map((n) => n.attrs.id);
    if (new Set(ctnIds).size !== ctnIds.length) report(`${name}: a p:cTn id twice`);

    // A slide's placeholders match its layout's, a layout's match its master's.
    const parent = parents[0]?.resolved && xml.get(parents[0].resolved);
    if (parent && (kind === 'slide' || kind === 'slideLayout')) {
      const theirs = placeholdersIn(parent);
      for (const ph of placeholdersIn(root)) {
        const title = ph.type === 'title' || ph.type === 'ctrTitle';
        let found;
        if (kind === 'slide') {
          found = title
            ? theirs.some((t) => t.type === 'title' || t.type === 'ctrTitle')
            : theirs.some((t) => t.idx === ph.idx && t.type === ph.type);
        } else {
          const want = title
            ? 'title'
            : ['dt', 'ftr', 'sldNum', 'hdr'].includes(ph.type)
              ? ph.type
              : 'body';
          found = theirs.some((t) => t.type === want);
        }
        if (!found)
          report(
            `${name}: placeholder ${ph.type} ${ph.idx} has no match in ${parents[0].resolved}`,
          );
      }
    }

    // Tables: every row has a cell per column, and merges cover what their spans say.
    for (const tbl of allNamed(root, 'a:tbl')) {
      const cols = allNamed(tbl, 'a:gridCol').length;
      const rows = tbl.children
        .filter((c) => c.name === 'a:tr')
        .map((tr) => tr.children.filter((c) => c.name === 'a:tc'));
      rows.forEach((cells, r) => {
        if (cells.length !== cols)
          report(`${name}: table row ${r} has ${cells.length} cells for ${cols} columns`);
        cells.forEach((cell, c) => {
          const gs = Number(cell.attrs.gridSpan ?? 1);
          const rs = Number(cell.attrs.rowSpan ?? 1);
          for (let dr = 0; dr < rs; dr++) {
            for (let dc = 0; dc < gs; dc++) {
              if (!dr && !dc) continue;
              const other = rows[r + dr]?.[c + dc];
              if (!other) report(`${name}: a span at row ${r} column ${c} runs off the table`);
              else if ((dc && other.attrs.hMerge !== '1') || (dr && other.attrs.vMerge !== '1')) {
                report(`${name}: the cell at row ${r + dr} column ${c + dc} is not marked merged`);
              }
            }
          }
        });
      });
    }

    for (const ac of allNamed(root, 'mc:AlternateContent')) {
      if (!childNamed(ac, 'mc:Choice') || !childNamed(ac, 'mc:Fallback'))
        report(`${name}: mc:AlternateContent without Choice and Fallback`);
      if (childNamed(ac, 'mc:Choice') && !childNamed(ac, 'mc:Choice').attrs.Requires)
        report(`${name}: mc:Choice without Requires`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Readers

function runPython(files) {
  const script = String.raw`
import io, sys
from pptx import Presentation
try:
    import openpyxl
except ImportError:
    openpyxl = None
from pptx.enum.shapes import MSO_SHAPE_TYPE
failed = False
for path in sys.argv[1:]:
    try:
        prs = Presentation(path)
        counts = {'shapes': 0, 'pictures': 0, 'tables': 0, 'text': 0, 'notes': 0, 'unnamed': set(), 'more': []}
        def workbook(blob, what):
            if openpyxl is None:
                return
            sheet = openpyxl.load_workbook(io.BytesIO(blob)).active
            counts['more'].append(f"{what} workbook {sheet.max_row}x{sheet.max_column}")
        def visit(shapes):
            for shape in shapes:
                counts['shapes'] += 1
                _ = (shape.shape_type, shape.name, shape.left, shape.top, shape.width, shape.height)
                if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
                    visit(shape.shapes)
                    continue
                if shape.shape_type == MSO_SHAPE_TYPE.AUTO_SHAPE:
                    try:
                        _ = shape.auto_shape_type
                    except Exception:
                        counts['unnamed'].add(shape._element.spPr.prstGeom.get('prst'))
                if shape.has_text_frame:
                    counts['text'] += len(shape.text_frame.text)
                if shape.shape_type == MSO_SHAPE_TYPE.EMBEDDED_OLE_OBJECT:
                    workbook(shape.ole_format.blob, f"OLE {shape.ole_format.prog_id}")
                if getattr(shape, 'has_chart', False) and shape.has_chart:
                    chart = shape.chart
                    values = [list(s.values) for s in chart.plots[0].series]
                    counts['more'].append(f"chart {chart.chart_type} {values}")
                    if chart.part.chart_workbook.xlsx_part is not None:
                        workbook(chart.part.chart_workbook.xlsx_part.blob, 'chart')
                if getattr(shape, 'has_table', False) and shape.has_table:
                    counts['tables'] += 1
                    _ = [c.text for row in shape.table.rows for c in row.cells]
                if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                    counts['pictures'] += 1
                    _ = shape.image.blob
        for slide in prs.slides:
            _ = slide.slide_layout.name
            visit(slide.shapes)
            if slide.has_notes_slide:
                counts['notes'] += 1
                _ = slide.notes_slide.notes_text_frame.text
        for layout in prs.slide_layouts:
            visit(layout.placeholders)
        extra = f", prst python-pptx has no name for: {' '.join(sorted(counts['unnamed']))}" if counts['unnamed'] else ''
        extra += ''.join(f", {m}" for m in counts['more'])
        if prs.slide_width != 12192000 or prs.slide_height != 6858000:
            extra += f", size {prs.slide_width}x{prs.slide_height}"
        print(f"ok   {path.split('/')[-1]}: {len(prs.slides)} slides, {len(prs.slide_layouts)} layouts, {counts['shapes']} shapes, {counts['pictures']} pictures, {counts['tables']} tables, {counts['notes']} notes, {counts['text']} characters{extra}")
    except ValueError as e:
        # python-pptx opens only the .pptx main content types; a template or show is refused.
        if path.endswith(('.potx', '.ppsx')) and 'not a PowerPoint file' in str(e):
            print(f"note {path.split('/')[-1]}: python-pptx refuses it by content type, as it does every template and show")
        else:
            failed = True
            print(f"FAIL {path.split('/')[-1]}: python-pptx: {e}")
    except Exception as e:
        failed = True
        print(f"FAIL {path.split('/')[-1]}: python-pptx: {type(e).__name__}: {e}")
sys.exit(1 if failed else 0)
`;
  const r = spawnSync('python3', ['-I', '-c', script, ...files], { encoding: 'utf8' });
  process.stdout.write(r.stdout);
  if (r.stderr) process.stdout.write(r.stderr);
  if (r.status !== 0) failures++;
}

function runSoffice(files, dir) {
  mkdirSync(dir, { recursive: true });
  const profile = `file://${resolve(dir, '.lo-profile')}`;
  for (const format of ['pdf', 'png']) {
    const r = spawnSync(
      'soffice',
      [
        `-env:UserInstallation=${profile}`,
        '--headless',
        '--convert-to',
        format,
        '--outdir',
        dir,
        ...files,
      ],
      { encoding: 'utf8', timeout: 600000 },
    );
    if (r.status !== 0) {
      failures++;
      out(`FAIL soffice --convert-to ${format}: ${r.stderr || r.error}`);
    }
  }
  for (const f of files) {
    const base = f
      .split('/')
      .pop()
      .replace(/\.(pptx|potx|ppsx)$/, '');
    for (const ext of ['pdf', 'png']) {
      if (existsSync(join(dir, `${base}.${ext}`))) out(`ok   ${base}.${ext}`);
      else fail(f.split('/').pop(), `LibreOffice wrote no ${ext}`);
    }
  }
}

/**
 * Messages from the 2016 transitional schemas that PowerPoint's own files also give. ISO/IEC
 * 29500-4:2016 types a:buSzPct's value as a string like "150%"; PowerPoint writes ECMA-376 1st
 * edition's 150000, and so does make.mjs.
 */
const KNOWN_SCHEMA_DIFFERENCES = [
  /element buSzPct: .*The value '\d+' is not accepted by the pattern/,
];

/** Parts with no published schema: VML, InkML and the unknown custom XML. */
const NO_SCHEMA = /^(docProps\/core\.xml|ppt\/ink\/.*|customXml\/item\d+\.xml)$/;

function runSchemas(file, parts, dir) {
  const tmp = mkdtempSync(join(tmpdir(), 'corpus-xsd-'));
  // Graphic frames hold charts, so slides are checked against PresentationML and charts at once.
  const driver = join(tmp, 'pml-and-charts.xsd');
  writeFileSync(
    driver,
    '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema">' +
      `<xsd:import namespace="${KNOWN_NS.p}" schemaLocation="${pathToFileURL(join(dir, 'pml.xsd'))}"/>` +
      `<xsd:import namespace="http://schemas.openxmlformats.org/drawingml/2006/chart" schemaLocation="${pathToFileURL(join(dir, 'dml-chart.xsd'))}"/>` +
      '</xsd:schema>',
  );
  const bySchema = new Map();
  const all = [...parts];
  for (const [name, data] of parts) {
    if (!name.endsWith('.xlsx')) continue;
    for (const [inner, bytes] of readZip(data, name)) all.push([`${name}/${inner}`, bytes]);
  }
  for (const [name, data] of all) {
    if (!/\.(xml|rels)$/.test(name) || NO_SCHEMA.test(name)) continue;
    let text = data.toString('utf8');
    // Validate what a reader without the extension sees: the Fallback of each choice.
    text = text.replace(
      /<mc:AlternateContent[^>]*>[\s\S]*?<mc:Fallback>([\s\S]*?)<\/mc:Fallback><\/mc:AlternateContent>/g,
      '$1',
    );
    const root = /<([\w:]+)[\s>/]/.exec(text.replace(/^<\?xml[^>]*\?>\s*/, ''))?.[1];
    const schema = name.endsWith('[Content_Types].xml')
      ? 'opc-contentTypes.xsd'
      : name.endsWith('.rels')
        ? 'opc-relationships.xsd'
        : root === 'Properties'
          ? 'shared-documentPropertiesExtended.xsd'
          : root?.startsWith('p:')
            ? driver
            : root?.startsWith('c:')
              ? 'dml-chart.xsd'
              : root?.startsWith('ds:')
                ? 'shared-customXmlDataProperties.xsd'
                : root === 'workbook' || root === 'worksheet'
                  ? 'sml.xsd'
                  : 'dml-main.xsd';
    const path = join(tmp, name.replace(/[/[\]]/g, '_'));
    writeFileSync(path, text);
    if (!bySchema.has(schema)) bySchema.set(schema, []);
    bySchema.get(schema).push(path);
  }
  for (const [schema, paths] of bySchema) {
    const r = spawnSync(
      'xmllint',
      ['--noout', '--nonet', '--schema', schema === driver ? driver : join(dir, schema), ...paths],
      { encoding: 'utf8' },
    );
    for (const line of r.stderr.split('\n')) {
      if (!line || line.endsWith(' validates') || line.endsWith(' fails to validate')) continue;
      if (KNOWN_SCHEMA_DIFFERENCES.some((re) => re.test(line))) continue;
      fail(file, `xmllint: ${line.replace(`${tmp}/`, '')}`);
    }
  }
  rmSync(tmp, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------------------------

const files = readdirSync(folder)
  .filter((f) => /\.(pptx|potx|ppsx)$/.test(f))
  .toSorted();
if (!files.length) {
  out(`no .pptx, .potx or .ppsx files in ${folder}`);
  process.exit(1);
}
const fresh = buildAll();
for (const file of files) {
  const before = failures;
  const bytes = readFileSync(join(folder, file));
  try {
    const parts = readZip(bytes, file);
    checkPackage(file, parts);
    if (schemaDir) runSchemas(file, parts, resolve(schemaDir));
  } catch (e) {
    fail(file, e.message);
  }
  const again = fresh.get(file);
  if (!again) fail(file, 'make.mjs does not make this file');
  else if (again.compare(bytes) !== 0)
    fail(file, 'make.mjs now gives different bytes; run it again');
  if (failures === before) out(`ok   ${file} (${bytes.length} bytes)`);
}
for (const name of fresh.keys()) if (!files.includes(name)) fail(name, 'missing from the folder');
const paths = files.map((f) => join(folder, f));
if (python) runPython(paths);
if (sofficeOut) runSoffice(paths, resolve(sofficeOut));
out(failures ? `${failures} failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
