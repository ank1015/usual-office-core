// The generated half of the slides .pptx corpus (spec/slides/corpus/README.md).
//
//   node spec/slides/corpus/make.mjs [folder]
//
// writes the corpus files into `folder` (default spec/slides/corpus/generated/). It uses only
// Node's built-ins and writes the same bytes on every run: zip entries carry the DOS date
// 1980-01-01, and every id and GUID is worked out from the file and part it is in.
//
// The XML is ECMA-376 transitional PresentationML and DrawingML, written in the forms and
// element orders PowerPoint 2016 and later write. Shared builders make the package, theme,
// master and layouts; each corpus file below only describes its slides.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync, deflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------------------------
// Lists from ECMA-376 Part 1

/** ST_ShapeType, §20.1.10.56: the 187 preset geometries. */
export const PRESET_SHAPES = [
  'line',
  'lineInv',
  'triangle',
  'rtTriangle',
  'rect',
  'diamond',
  'parallelogram',
  'trapezoid',
  'nonIsoscelesTrapezoid',
  'pentagon',
  'hexagon',
  'heptagon',
  'octagon',
  'decagon',
  'dodecagon',
  'star4',
  'star5',
  'star6',
  'star7',
  'star8',
  'star10',
  'star12',
  'star16',
  'star24',
  'star32',
  'roundRect',
  'round1Rect',
  'round2SameRect',
  'round2DiagRect',
  'snipRoundRect',
  'snip1Rect',
  'snip2SameRect',
  'snip2DiagRect',
  'plaque',
  'ellipse',
  'teardrop',
  'homePlate',
  'chevron',
  'pieWedge',
  'pie',
  'blockArc',
  'donut',
  'noSmoking',
  'rightArrow',
  'leftArrow',
  'upArrow',
  'downArrow',
  'stripedRightArrow',
  'notchedRightArrow',
  'bentUpArrow',
  'leftRightArrow',
  'upDownArrow',
  'leftUpArrow',
  'leftRightUpArrow',
  'quadArrow',
  'leftArrowCallout',
  'rightArrowCallout',
  'upArrowCallout',
  'downArrowCallout',
  'leftRightArrowCallout',
  'upDownArrowCallout',
  'quadArrowCallout',
  'bentArrow',
  'uturnArrow',
  'circularArrow',
  'leftCircularArrow',
  'leftRightCircularArrow',
  'curvedRightArrow',
  'curvedLeftArrow',
  'curvedUpArrow',
  'curvedDownArrow',
  'swooshArrow',
  'cube',
  'can',
  'lightningBolt',
  'heart',
  'sun',
  'moon',
  'smileyFace',
  'irregularSeal1',
  'irregularSeal2',
  'foldedCorner',
  'bevel',
  'frame',
  'halfFrame',
  'corner',
  'diagStripe',
  'chord',
  'arc',
  'leftBracket',
  'rightBracket',
  'leftBrace',
  'rightBrace',
  'bracketPair',
  'bracePair',
  'straightConnector1',
  'bentConnector2',
  'bentConnector3',
  'bentConnector4',
  'bentConnector5',
  'curvedConnector2',
  'curvedConnector3',
  'curvedConnector4',
  'curvedConnector5',
  'callout1',
  'callout2',
  'callout3',
  'accentCallout1',
  'accentCallout2',
  'accentCallout3',
  'borderCallout1',
  'borderCallout2',
  'borderCallout3',
  'accentBorderCallout1',
  'accentBorderCallout2',
  'accentBorderCallout3',
  'wedgeRectCallout',
  'wedgeRoundRectCallout',
  'wedgeEllipseCallout',
  'cloudCallout',
  'cloud',
  'ribbon',
  'ribbon2',
  'ellipseRibbon',
  'ellipseRibbon2',
  'leftRightRibbon',
  'verticalScroll',
  'horizontalScroll',
  'wave',
  'doubleWave',
  'plus',
  'flowChartProcess',
  'flowChartDecision',
  'flowChartInputOutput',
  'flowChartPredefinedProcess',
  'flowChartInternalStorage',
  'flowChartDocument',
  'flowChartMultidocument',
  'flowChartTerminator',
  'flowChartPreparation',
  'flowChartManualInput',
  'flowChartManualOperation',
  'flowChartConnector',
  'flowChartPunchedCard',
  'flowChartPunchedTape',
  'flowChartSummingJunction',
  'flowChartOr',
  'flowChartCollate',
  'flowChartSort',
  'flowChartExtract',
  'flowChartMerge',
  'flowChartOfflineStorage',
  'flowChartOnlineStorage',
  'flowChartMagneticTape',
  'flowChartMagneticDisk',
  'flowChartMagneticDrum',
  'flowChartDisplay',
  'flowChartDelay',
  'flowChartAlternateProcess',
  'flowChartOffpageConnector',
  'actionButtonBlank',
  'actionButtonHome',
  'actionButtonHelp',
  'actionButtonInformation',
  'actionButtonForwardNext',
  'actionButtonBackPrevious',
  'actionButtonEnd',
  'actionButtonBeginning',
  'actionButtonReturn',
  'actionButtonDocument',
  'actionButtonSound',
  'actionButtonMovie',
  'gear6',
  'gear9',
  'funnel',
  'mathPlus',
  'mathMinus',
  'mathMultiply',
  'mathDivide',
  'mathEqual',
  'mathNotEqual',
  'cornerTabs',
  'squareTabs',
  'plaqueTabs',
  'chartX',
  'chartStar',
  'chartPlus',
];

/** ST_PresetPatternVal, §20.1.10.51: the 54 preset patterns. */
export const PRESET_PATTERNS = [
  'pct5',
  'pct10',
  'pct20',
  'pct25',
  'pct30',
  'pct40',
  'pct50',
  'pct60',
  'pct70',
  'pct75',
  'pct80',
  'pct90',
  'horz',
  'vert',
  'ltHorz',
  'ltVert',
  'dkHorz',
  'dkVert',
  'narHorz',
  'narVert',
  'dashHorz',
  'dashVert',
  'cross',
  'dnDiag',
  'upDiag',
  'ltDnDiag',
  'ltUpDiag',
  'dkDnDiag',
  'dkUpDiag',
  'wdDnDiag',
  'wdUpDiag',
  'dashDnDiag',
  'dashUpDiag',
  'diagCross',
  'smCheck',
  'lgCheck',
  'smGrid',
  'lgGrid',
  'dotGrid',
  'smConfetti',
  'lgConfetti',
  'horzBrick',
  'diagBrick',
  'solidDmnd',
  'openDmnd',
  'dotDmnd',
  'plaid',
  'sphere',
  'weave',
  'divot',
  'shingle',
  'wave',
  'trellis',
  'zigZag',
];

/** ST_PresetLineDashVal, §20.1.10.49. */
export const PRESET_DASHES = [
  'solid',
  'dot',
  'dash',
  'lgDash',
  'dashDot',
  'lgDashDot',
  'lgDashDotDot',
  'sysDash',
  'sysDot',
  'sysDashDot',
  'sysDashDotDot',
];

/** ST_TextUnderlineType, §20.1.10.82, without `none`. */
export const UNDERLINES = [
  'sng',
  'dbl',
  'heavy',
  'dotted',
  'dottedHeavy',
  'dash',
  'dashHeavy',
  'dashLong',
  'dashLongHeavy',
  'dotDash',
  'dotDashHeavy',
  'dotDotDash',
  'dotDotDashHeavy',
  'wavy',
  'wavyHeavy',
  'wavyDbl',
  'words',
];

/** ST_TextAutonumberScheme, §20.1.10.61. */
export const AUTONUMBER_SCHEMES = [
  'alphaLcParenBoth',
  'alphaUcParenBoth',
  'alphaLcParenR',
  'alphaUcParenR',
  'alphaLcPeriod',
  'alphaUcPeriod',
  'arabicParenBoth',
  'arabicParenR',
  'arabicPeriod',
  'arabicPlain',
  'romanLcParenBoth',
  'romanUcParenBoth',
  'romanLcParenR',
  'romanUcParenR',
  'romanLcPeriod',
  'romanUcPeriod',
  'circleNumDbPlain',
  'circleNumWdBlackPlain',
  'circleNumWdWhitePlain',
  'arabicDbPeriod',
  'arabicDbPlain',
  'ea1ChsPeriod',
  'ea1ChsPlain',
  'ea1ChtPeriod',
  'ea1ChtPlain',
  'ea1JpnChsDbPeriod',
  'ea1JpnKorPlain',
  'ea1JpnKorPeriod',
  'arabic1Minus',
  'arabic2Minus',
  'hebrew2Minus',
  'thaiAlphaPeriod',
  'thaiAlphaParenR',
  'thaiAlphaParenBoth',
  'thaiNumPeriod',
  'thaiNumParenR',
  'thaiNumParenBoth',
  'hindiAlphaPeriod',
  'hindiNumPeriod',
  'hindiNumParenR',
  'hindiAlpha1Period',
];

/** ST_TextShapeType, §20.1.10.76: the 41 text warps. */
export const TEXT_WARPS = [
  'textNoShape',
  'textPlain',
  'textStop',
  'textTriangle',
  'textTriangleInverted',
  'textChevron',
  'textChevronInverted',
  'textRingInside',
  'textRingOutside',
  'textArchUp',
  'textArchDown',
  'textCircle',
  'textButton',
  'textArchUpPour',
  'textArchDownPour',
  'textCirclePour',
  'textButtonPour',
  'textCurveUp',
  'textCurveDown',
  'textCanUp',
  'textCanDown',
  'textWave1',
  'textWave2',
  'textDoubleWave1',
  'textWave4',
  'textInflate',
  'textDeflate',
  'textInflateBottom',
  'textDeflateBottom',
  'textInflateTop',
  'textDeflateTop',
  'textDeflateInflate',
  'textDeflateInflateDeflate',
  'textFadeRight',
  'textFadeLeft',
  'textFadeUp',
  'textFadeDown',
  'textSlantUp',
  'textSlantDown',
  'textCascadeUp',
  'textCascadeDown',
];

function assertCount(list, count, name) {
  if (list.length !== count || new Set(list).size !== count) {
    throw new Error(`${name}: expected ${count} distinct names, have ${list.length}`);
  }
}
assertCount(PRESET_SHAPES, 187, 'ST_ShapeType');
assertCount(PRESET_PATTERNS, 54, 'ST_PresetPatternVal');
assertCount(PRESET_DASHES, 11, 'ST_PresetLineDashVal');
assertCount(UNDERLINES, 17, 'ST_TextUnderlineType');
assertCount(AUTONUMBER_SCHEMES, 41, 'ST_TextAutonumberScheme');
assertCount(TEXT_WARPS, 41, 'ST_TextShapeType');

// ---------------------------------------------------------------------------------------------
// Bytes: CRC-32, zip, PNG and MP4

const CRC_TABLE = (() => {
  const crcs = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcs[n] = c >>> 0;
  }
  return crcs;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (1 << 5) | 1; // 1980-01-01

/** A zip of `entries` ({ name, data }) in their order, deflated unless that is no smaller. */
export function zip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const deflated = deflateRawSync(data);
    const method = deflated.length < data.length ? 8 : 0;
    const body = method === 8 ? deflated : data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt16LE(DOS_TIME, 12);
    entry.writeUInt16LE(DOS_DATE, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    chunks.push(local, nameBytes, body);
    central.push(entry, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, directory, end]);
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** An 8-bit RGBA PNG; `pixel(x, y)` gives [r, g, b, a]. */
export function png(width, height, pixel) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  let i = 0;
  for (let y = 0; y < height; y++) {
    raw[i++] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = pixel(x, y);
      raw[i++] = r;
      raw[i++] = g;
      raw[i++] = b;
      raw[i++] = a;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

class Bits {
  constructor() {
    this.bytes = [];
    this.current = 0;
    this.count = 0;
  }
  u(value, bits) {
    for (let i = bits - 1; i >= 0; i--) {
      this.current = (this.current << 1) | ((value >>> i) & 1);
      if (++this.count === 8) {
        this.bytes.push(this.current);
        this.current = 0;
        this.count = 0;
      }
    }
  }
  ue(value) {
    const x = value + 1;
    const length = 32 - Math.clz32(x);
    this.u(0, length - 1);
    this.u(x, length);
  }
  se(value) {
    this.ue(value <= 0 ? -2 * value : 2 * value - 1);
  }
  align() {
    while (this.count !== 0) this.u(0, 1);
  }
  trailing() {
    this.u(1, 1);
    this.align();
  }
}

/** A NAL unit with its header byte and emulation prevention bytes. */
function nal(header, rbsp) {
  const out = [header];
  let zeros = 0;
  for (const b of rbsp) {
    if (zeros >= 2 && b <= 3) {
      out.push(3);
      zeros = 0;
    }
    out.push(b);
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return Buffer.from(out);
}

const clamp8 = (v) => Math.max(16, Math.min(235, Math.round(v)));
const lumaOf = ([r, g, b]) => clamp8(16 + 0.257 * r + 0.504 * g + 0.098 * b);
const cbOf = ([r, g, b]) => clamp8(128 - 0.148 * r - 0.291 * g + 0.439 * b);
const crOf = ([r, g, b]) => clamp8(128 + 0.439 * r - 0.368 * g - 0.071 * b);

/** Big-endian bytes and ISO BMFF boxes for `mp4`. */
const be8 = (...v) => Buffer.from(v);
const be16 = (...v) => Buffer.concat(v.map((n) => Buffer.from([(n >> 8) & 0xff, n & 0xff])));
const be32 = (...v) =>
  Buffer.concat(
    v.map((n) => {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(n >>> 0, 0);
      return b;
    }),
  );
const mp4Box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const fullBox = (type, version, flags, ...parts) =>
  mp4Box(type, be32((version << 24) | flags), ...parts);

/**
 * A tiny H.264 video in an MP4 file: Constrained Baseline, every frame an IDR picture of I_PCM
 * macroblocks, so no encoder is needed. `pixel(frame, x, y)` gives [r, g, b].
 */
export function mp4(width, height, frames, fps, pixel) {
  const sps = new Bits();
  sps.u(66, 8); // profile_idc: Baseline
  sps.u(0xc0, 8); // constraint_set0 and 1: Constrained Baseline
  sps.u(30, 8); // level_idc 3.0
  sps.ue(0); // seq_parameter_set_id
  sps.ue(0); // log2_max_frame_num_minus4
  sps.ue(2); // pic_order_cnt_type
  sps.ue(1); // max_num_ref_frames
  sps.u(0, 1); // gaps_in_frame_num_value_allowed_flag
  sps.ue(width / 16 - 1);
  sps.ue(height / 16 - 1);
  sps.u(1, 1); // frame_mbs_only_flag
  sps.u(1, 1); // direct_8x8_inference_flag
  sps.u(0, 1); // frame_cropping_flag
  sps.u(0, 1); // vui_parameters_present_flag
  sps.trailing();
  const spsNal = nal(0x67, sps.bytes);

  const pps = new Bits();
  pps.ue(0); // pic_parameter_set_id
  pps.ue(0); // seq_parameter_set_id
  pps.u(0, 1); // entropy_coding_mode_flag: CAVLC
  pps.u(0, 1); // bottom_field_pic_order_in_frame_present_flag
  pps.ue(0); // num_slice_groups_minus1
  pps.ue(0); // num_ref_idx_l0_default_active_minus1
  pps.ue(0); // num_ref_idx_l1_default_active_minus1
  pps.u(0, 1); // weighted_pred_flag
  pps.u(0, 2); // weighted_bipred_idc
  pps.se(0); // pic_init_qp_minus26
  pps.se(0); // pic_init_qs_minus26
  pps.se(0); // chroma_qp_index_offset
  pps.u(1, 1); // deblocking_filter_control_present_flag
  pps.u(0, 1); // constrained_intra_pred_flag
  pps.u(0, 1); // redundant_pic_cnt_present_flag
  pps.trailing();
  const ppsNal = nal(0x68, pps.bytes);

  const samples = [];
  for (let f = 0; f < frames; f++) {
    const s = new Bits();
    s.ue(0); // first_mb_in_slice
    s.ue(7); // slice_type: I, all slices
    s.ue(0); // pic_parameter_set_id
    s.u(0, 4); // frame_num
    s.ue(f % 2); // idr_pic_id, different in consecutive IDR pictures
    s.u(0, 1); // no_output_of_prior_pics_flag
    s.u(0, 1); // long_term_reference_flag
    s.se(0); // slice_qp_delta
    s.ue(1); // disable_deblocking_filter_idc
    for (let my = 0; my < height / 16; my++) {
      for (let mx = 0; mx < width / 16; mx++) {
        s.ue(25); // mb_type I_PCM
        s.align();
        const at = (x, y) => pixel(f, mx * 16 + x, my * 16 + y);
        for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) s.u(lumaOf(at(x, y)), 8);
        for (const chroma of [cbOf, crOf]) {
          for (let y = 0; y < 8; y++) {
            for (let x = 0; x < 8; x++) {
              const sum =
                chroma(at(2 * x, 2 * y)) +
                chroma(at(2 * x + 1, 2 * y)) +
                chroma(at(2 * x, 2 * y + 1)) +
                chroma(at(2 * x + 1, 2 * y + 1));
              s.u(Math.round(sum / 4), 8);
            }
          }
        }
      }
    }
    s.trailing();
    const slice = nal(0x65, s.bytes);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(slice.length, 0);
    samples.push(Buffer.concat([length, slice]));
  }

  const matrix = be32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
  const durationMs = Math.round((frames * 1000) / fps);

  const avcC = mp4Box(
    'avcC',
    be8(1, spsNal[1], spsNal[2], spsNal[3], 0xff, 0xe1),
    be16(spsNal.length),
    spsNal,
    be8(1),
    be16(ppsNal.length),
    ppsNal,
  );
  const compressor = Buffer.alloc(32);
  const avc1 = mp4Box(
    'avc1',
    Buffer.alloc(6),
    be16(1, 0, 0),
    be32(0, 0, 0),
    be16(width, height),
    be32(0x480000, 0x480000, 0),
    be16(1),
    compressor,
    be16(0x18, 0xffff),
    avcC,
  );
  const stbl = (chunkOffset) =>
    mp4Box(
      'stbl',
      fullBox('stsd', 0, 0, be32(1), avc1),
      fullBox('stts', 0, 0, be32(1, frames, 1)),
      fullBox('stsc', 0, 0, be32(1, 1, frames, 1)),
      fullBox('stsz', 0, 0, be32(0, frames, ...samples.map((s) => s.length))),
      fullBox('stco', 0, 0, be32(1, chunkOffset)),
    );
  const moov = (chunkOffset) =>
    mp4Box(
      'moov',
      fullBox(
        'mvhd',
        0,
        0,
        be32(0, 0, 1000, durationMs, 0x10000),
        be16(0x100, 0),
        be32(0, 0),
        matrix,
        be32(0, 0, 0, 0, 0, 0, 2),
      ),
      mp4Box(
        'trak',
        fullBox(
          'tkhd',
          0,
          3,
          be32(0, 0, 1, 0, durationMs, 0, 0),
          be16(0, 0, 0, 0),
          matrix,
          be32(width << 16, height << 16),
        ),
        mp4Box(
          'mdia',
          fullBox('mdhd', 0, 0, be32(0, 0, fps, frames), be16(0x55c4, 0)),
          fullBox(
            'hdlr',
            0,
            0,
            be32(0),
            Buffer.from('vide', 'latin1'),
            be32(0, 0, 0),
            Buffer.from('VideoHandler\0', 'latin1'),
          ),
          mp4Box(
            'minf',
            fullBox('vmhd', 0, 1, be16(0, 0, 0, 0)),
            mp4Box('dinf', fullBox('dref', 0, 0, be32(1), fullBox('url ', 0, 1))),
            stbl(chunkOffset),
          ),
        ),
      ),
    );
  const ftyp = mp4Box(
    'ftyp',
    Buffer.from('isom', 'latin1'),
    be32(0x200),
    Buffer.from('isomiso2avc1mp41', 'latin1'),
  );
  const offset = ftyp.length + moov(0).length + 8;
  return Buffer.concat([ftyp, moov(offset), mp4Box('mdat', ...samples)]);
}

// ---------------------------------------------------------------------------------------------
// XML

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => escText(s).replace(/"/g, '&quot;');

/**
 * An element. Attributes that are undefined, null or false are left out; true is written as 1.
 * Children are XML strings or arrays of them; empty ones are skipped.
 */
function el(name, attrs, ...children) {
  let out = `<${name}`;
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const v = attrs[key];
      if (v === undefined || v === null || v === false) continue;
      out += ` ${key}="${escAttr(v === true ? 1 : v)}"`;
    }
  }
  const body = children
    .flat(Infinity)
    .filter((c) => c !== undefined && c !== null && c !== false && c !== '')
    .join('');
  return body ? `${out}>${body}</${name}>` : `${out}/>`;
}

const NS = {
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  p14: 'http://schemas.microsoft.com/office/powerpoint/2010/main',
  p15: 'http://schemas.microsoft.com/office/powerpoint/2012/main',
  a14: 'http://schemas.microsoft.com/office/drawing/2010/main',
  a16: 'http://schemas.microsoft.com/office/drawing/2014/main',
  asvg: 'http://schemas.microsoft.com/office/drawing/2016/SVG/main',
  am3d: 'http://schemas.microsoft.com/office/drawing/2017/model3d',
  c: 'http://schemas.openxmlformats.org/drawingml/2006/chart',
  m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
};
const PML = { 'xmlns:a': NS.a, 'xmlns:r': NS.r, 'xmlns:p': NS.p };

const OD = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const RT = {
  officeDocument: `${OD}officeDocument`,
  core: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  extended: `${OD}extended-properties`,
  slide: `${OD}slide`,
  slideLayout: `${OD}slideLayout`,
  slideMaster: `${OD}slideMaster`,
  theme: `${OD}theme`,
  notesMaster: `${OD}notesMaster`,
  notesSlide: `${OD}notesSlide`,
  presProps: `${OD}presProps`,
  viewProps: `${OD}viewProps`,
  tableStyles: `${OD}tableStyles`,
  image: `${OD}image`,
  hyperlink: `${OD}hyperlink`,
  video: `${OD}video`,
  commentAuthors: `${OD}commentAuthors`,
  comments: `${OD}comments`,
  media: 'http://schemas.microsoft.com/office/2007/relationships/media',
  chart: `${OD}chart`,
  package: `${OD}package`,
  vmlDrawing: `${OD}vmlDrawing`,
  customXml: `${OD}customXml`,
  customXmlProps: `${OD}customXmlProps`,
  hdphoto: 'http://schemas.microsoft.com/office/2007/relationships/hdphoto',
  model3d: 'http://schemas.microsoft.com/office/2017/06/relationships/model3d',
  font: `${OD}font`,
};

const PCT = 'application/vnd.openxmlformats-officedocument.presentationml.';
const CT = {
  presentation: `${PCT}presentation.main+xml`,
  slide: `${PCT}slide+xml`,
  slideLayout: `${PCT}slideLayout+xml`,
  slideMaster: `${PCT}slideMaster+xml`,
  notesMaster: `${PCT}notesMaster+xml`,
  notesSlide: `${PCT}notesSlide+xml`,
  presProps: `${PCT}presProps+xml`,
  viewProps: `${PCT}viewProps+xml`,
  tableStyles: `${PCT}tableStyles+xml`,
  commentAuthors: `${PCT}commentAuthors+xml`,
  comments: `${PCT}comments+xml`,
  theme: 'application/vnd.openxmlformats-officedocument.theme+xml',
  core: 'application/vnd.openxmlformats-package.core-properties+xml',
  extended: 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
  rels: 'application/vnd.openxmlformats-package.relationships+xml',
  xml: 'application/xml',
  png: 'image/png',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  template: `${PCT}template.main+xml`,
  slideshow: `${PCT}slideshow.main+xml`,
  chart: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
  inkml: 'application/inkml+xml',
  customXmlProps: 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml',
  vml: 'application/vnd.openxmlformats-officedocument.vmlDrawing',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  glb: 'model/gltf-binary',
  fntdata: 'application/x-fontdata',
};

function hash(seed) {
  return createHash('sha256').update(seed).digest();
}

/** A GUID in braces, worked out from `seed`. */
function guid(seed) {
  const h = hash(seed).toString('hex').toUpperCase();
  const variant = '89AB'[parseInt(h[16], 16) & 3];
  return `{${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}}`;
}

const uint32 = (seed) => hash(seed).readUInt32BE(0);

// ---------------------------------------------------------------------------------------------
// Units and DrawingML values

export const SLIDE_W = 12192000;
export const SLIDE_H = 6858000;
/** Inches to EMU. */
const E = (inches) => Math.round(inches * 914400);
/** Degrees to DrawingML's 60,000ths. */
const deg = (d) => Math.round(d * 60000);

/** A colour: 'RRGGBB', or { scheme | rgb | prst | sys + last | hsl | scrgb, mods: [[name, val]] }. */
function clr(c) {
  if (typeof c === 'string') return el('a:srgbClr', { val: c });
  const mods = (c.mods ?? []).map(([name, val]) =>
    el(`a:${name}`, val === undefined ? null : { val }),
  );
  if (c.scheme) return el('a:schemeClr', { val: c.scheme }, mods);
  if (c.rgb) return el('a:srgbClr', { val: c.rgb }, mods);
  if (c.prst) return el('a:prstClr', { val: c.prst }, mods);
  if (c.sys) return el('a:sysClr', { val: c.sys, lastClr: c.last }, mods);
  if (c.hsl) return el('a:hslClr', { hue: c.hsl[0], sat: c.hsl[1], lum: c.hsl[2] }, mods);
  if (c.scrgb) return el('a:scrgbClr', { r: c.scrgb[0], g: c.scrgb[1], b: c.scrgb[2] }, mods);
  throw new Error(`unknown colour ${JSON.stringify(c)}`);
}
const sc = (scheme, ...mods) => ({ scheme, mods });
const rgb = (hex, ...mods) => ({ rgb: hex, mods });
const prst = (name, ...mods) => ({ prst: name, mods });

const solid = (c) => el('a:solidFill', null, clr(c));
const noFill = () => el('a:noFill');

/** A gradient: stops [[pos, colour]], `kind` { lin, scaled } or { path, to }. */
function grad(stops, kind = { lin: 90 }, opts = {}) {
  return el(
    'a:gradFill',
    { flip: opts.flip, rotWithShape: opts.rotWithShape ?? 1 },
    el(
      'a:gsLst',
      null,
      stops.map(([pos, c]) => el('a:gs', { pos }, clr(c))),
    ),
    kind.lin !== undefined
      ? el('a:lin', { ang: deg(kind.lin), scaled: kind.scaled ?? 0 })
      : el(
          'a:path',
          { path: kind.path },
          el('a:fillToRect', kind.to ?? { l: 50000, t: 50000, r: 50000, b: 50000 }),
        ),
    opts.tile ? el('a:tileRect', opts.tile) : null,
  );
}

const patt = (name, fg, bg) =>
  el('a:pattFill', { prst: name }, el('a:fgClr', null, clr(fg)), el('a:bgClr', null, clr(bg)));

/** A picture fill, as `a:blipFill` in shapes or `p:blipFill` in pictures. */
function blipFill(tag, rId, o = {}) {
  return el(
    tag,
    { dpi: o.dpi, rotWithShape: o.rotWithShape },
    el('a:blip', { 'r:embed': rId }, o.blip),
    o.srcRect ? el('a:srcRect', o.srcRect) : null,
    o.tile ? el('a:tile', o.tile) : el('a:stretch', null, el('a:fillRect', o.fillRect)),
  );
}

/** A line: { w, cap, cmpd, algn, fill, dash | custDash, join, lim, head, tail }. */
function ln(o = {}, tag = 'a:ln') {
  let dash = null;
  if (o.dash) dash = el('a:prstDash', { val: o.dash });
  else if (o.custDash) {
    dash = el(
      'a:custDash',
      null,
      o.custDash.map(([d, space]) => el('a:ds', { d, sp: space })),
    );
  }
  let join = null;
  if (o.join === 'round') join = el('a:round');
  else if (o.join === 'bevel') join = el('a:bevel');
  else if (o.join === 'miter') join = el('a:miter', { lim: o.lim ?? 800000 });
  return el(
    tag,
    { w: o.w, cap: o.cap, cmpd: o.cmpd, algn: o.algn },
    o.fill,
    dash,
    join,
    o.head ? el('a:headEnd', o.head) : null,
    o.tail ? el('a:tailEnd', o.tail) : null,
  );
}

/** An effect list; the keys are written in the schema's order. */
function effectLst(o = {}) {
  return el(
    'a:effectLst',
    null,
    o.blur,
    o.fillOverlay,
    o.glow,
    o.innerShdw,
    o.outerShdw,
    o.prstShdw,
    o.reflection,
    o.softEdge,
  );
}

const avLst = (av) =>
  el(
    'a:avLst',
    null,
    Object.entries(av ?? {}).map(([name, v]) => el('a:gd', { name, fmla: `val ${v}` })),
  );

function xfrm(o, tag = 'a:xfrm') {
  return el(
    tag,
    { rot: o.rot ? deg(o.rot) : undefined, flipH: o.flipH, flipV: o.flipV },
    el('a:off', { x: o.x, y: o.y }),
    el('a:ext', { cx: o.w, cy: o.h }),
    o.ch ? el('a:chOff', { x: o.ch.x, y: o.ch.y }) : null,
    o.ch ? el('a:chExt', { cx: o.ch.w, cy: o.ch.h }) : null,
  );
}

/** Shape properties, children in the schema's order. */
function spPr(o = {}, tag = 'p:spPr') {
  const geometry = o.custGeom ?? (o.geom ? el('a:prstGeom', { prst: o.geom }, avLst(o.av)) : null);
  return el(
    tag,
    null,
    o.x === undefined ? null : xfrm(o),
    geometry,
    o.fill,
    o.ln,
    o.effects,
    o.scene3d,
    o.sp3d,
  );
}

/** PowerPoint's style for a new shape: line 2 and fill 1 in accent 1, text in lt1. */
function shapeStyle(accent = 'accent1', effect = 0) {
  return el(
    'p:style',
    null,
    el('a:lnRef', { idx: 2 }, clr(sc(accent, ['shade', 50000]))),
    el('a:fillRef', { idx: 1 }, clr(sc(accent))),
    el('a:effectRef', { idx: effect }, clr(sc(accent))),
    el('a:fontRef', { idx: 'minor' }, clr(sc('lt1'))),
  );
}

function connectorStyle() {
  return el(
    'p:style',
    null,
    el('a:lnRef', { idx: 1 }, clr(sc('accent1'))),
    el('a:fillRef', { idx: 0 }, clr(sc('accent1'))),
    el('a:effectRef', { idx: 0 }, clr(sc('accent1'))),
    el('a:fontRef', { idx: 'minor' }, clr(sc('tx1'))),
  );
}

// ---------------------------------------------------------------------------------------------
// Text

const spacing = (v) =>
  v.pct !== undefined ? el('a:spcPct', { val: v.pct }) : el('a:spcPts', { val: v.pts });

/** Run properties (a:rPr, a:defRPr, a:endParaRPr), children in the schema's order. */
function rPr(o = {}, tag = 'a:rPr') {
  const font = (name, face) =>
    face ? el(`a:${name}`, typeof face === 'string' ? { typeface: face } : face) : null;
  return el(
    tag,
    {
      kumimoji: o.kumimoji,
      lang: o.lang ?? (tag === 'a:defRPr' ? undefined : 'en-US'),
      altLang: o.altLang,
      sz: o.sz === undefined ? undefined : Math.round(o.sz * 100),
      b: o.b,
      i: o.i,
      u: o.u,
      strike: o.strike,
      kern: o.kern,
      cap: o.cap,
      spc: o.spc,
      baseline: o.baseline,
      noProof: o.noProof,
    },
    o.ln,
    o.fill,
    o.effects,
    o.highlight ? el('a:highlight', null, clr(o.highlight)) : null,
    o.uLn,
    o.uFill,
    font('latin', o.latin),
    font('ea', o.ea),
    font('cs', o.cs),
    font('sym', o.sym),
    o.link ? el('a:hlinkClick', o.link) : null,
    o.hover ? el('a:hlinkMouseOver', o.hover) : null,
  );
}

/** Paragraph properties (a:pPr, a:lvlNpPr), children in the schema's order. */
function pPr(o = {}, tag = 'a:pPr') {
  let buClr = null;
  if (o.buClr === 'text') buClr = el('a:buClrTx');
  else if (o.buClr) buClr = el('a:buClr', null, clr(o.buClr));
  let buSz = null;
  if (o.buSz === 'text') buSz = el('a:buSzTx');
  else if (o.buSz?.pct !== undefined) buSz = el('a:buSzPct', { val: o.buSz.pct });
  else if (o.buSz?.pts !== undefined) buSz = el('a:buSzPts', { val: o.buSz.pts });
  let buFont = null;
  if (o.buFont === 'text') buFont = el('a:buFontTx');
  else if (o.buFont)
    buFont = el('a:buFont', typeof o.buFont === 'string' ? { typeface: o.buFont } : o.buFont);
  let bullet = null;
  if (o.bullet === 'none') bullet = el('a:buNone');
  else if (o.bullet?.autoNum)
    bullet = el('a:buAutoNum', { type: o.bullet.autoNum, startAt: o.bullet.startAt });
  else if (o.bullet?.char) bullet = el('a:buChar', { char: o.bullet.char });
  else if (o.bullet?.blip)
    bullet = el('a:buBlip', null, el('a:blip', { 'r:embed': o.bullet.blip }));
  return el(
    tag,
    {
      marL: o.marL,
      marR: o.marR,
      lvl: o.lvl,
      indent: o.indent,
      algn: o.algn,
      defTabSz: o.defTabSz,
      rtl: o.rtl,
      eaLnBrk: o.eaLnBrk,
      fontAlgn: o.fontAlgn,
      latinLnBrk: o.latinLnBrk,
      hangingPunct: o.hangingPunct,
    },
    o.lnSpc ? el('a:lnSpc', null, spacing(o.lnSpc)) : null,
    o.spcBef ? el('a:spcBef', null, spacing(o.spcBef)) : null,
    o.spcAft ? el('a:spcAft', null, spacing(o.spcAft)) : null,
    buClr,
    buSz,
    buFont,
    bullet,
    o.tabs
      ? el(
          'a:tabLst',
          null,
          o.tabs.map(([pos, algn]) => el('a:tab', { pos, algn })),
        )
      : null,
    o.defRPr ? rPr(o.defRPr, 'a:defRPr') : null,
  );
}

const fieldId = (type) => guid(`field|${type}`);

/**
 * A paragraph. `runs` are strings or { t, ...run properties }, { br: true }, or
 * { fld: type, t }. `end` gives the end mark's properties, or null for none.
 */
function para(runs = [], props = null, end = {}) {
  const items = (Array.isArray(runs) ? runs : [runs]).map((run) => {
    const r = typeof run === 'string' ? { t: run } : run;
    if (r.br) return el('a:br', null, rPr(r));
    if (r.fld)
      return el(
        'a:fld',
        { id: fieldId(r.fld), type: r.fld },
        rPr(r),
        el('a:t', null, escText(r.t)),
      );
    return el('a:r', null, rPr(r), el('a:t', null, escText(r.t)));
  });
  return el(
    'a:p',
    null,
    props ? pPr(props) : null,
    items,
    end === null ? null : rPr(end, 'a:endParaRPr'),
  );
}

/** Body properties, children in the schema's order. */
function bodyPr(o = {}) {
  let autofit = null;
  if (o.autofit === 'none') autofit = el('a:noAutofit');
  else if (o.autofit === 'shape') autofit = el('a:spAutoFit');
  else if (o.autofit === 'norm') {
    autofit = el('a:normAutofit', { fontScale: o.fontScale, lnSpcReduction: o.lnSpcReduction });
  }
  return el(
    'a:bodyPr',
    {
      rot: o.rot,
      spcFirstLastPara: o.spcFirstLastPara,
      vertOverflow: o.vertOverflow,
      horzOverflow: o.horzOverflow,
      vert: o.vert,
      wrap: o.wrap,
      lIns: o.lIns,
      tIns: o.tIns,
      rIns: o.rIns,
      bIns: o.bIns,
      numCol: o.numCol,
      spcCol: o.spcCol,
      rtlCol: o.rtlCol,
      fromWordArt: o.fromWordArt,
      anchor: o.anchor,
      anchorCtr: o.anchorCtr,
      forceAA: o.forceAA,
      upright: o.upright,
      compatLnSpc: o.compatLnSpc,
    },
    o.warp ? el('a:prstTxWarp', { prst: o.warp }, avLst(o.warpAv)) : null,
    autofit,
    o.scene3d,
    o.sp3d,
  );
}

/** A list style from level options (index 0 is level 1). */
function lstStyle(levels) {
  return el(
    'a:lstStyle',
    null,
    (levels ?? []).map((o, i) => (o ? pPr(o, `a:lvl${i + 1}pPr`) : null)),
  );
}

function txBody(paras, body = {}, levels = null, tag = 'p:txBody') {
  return el(tag, null, bodyPr(body), lstStyle(levels), paras.length ? paras : para([]));
}

// ---------------------------------------------------------------------------------------------
// Package

class Rels {
  constructor(part) {
    this.part = part;
    this.list = [];
  }
  /** Reserves rId1 for the part's parent (a slide's layout, a layout's master). */
  reserve() {
    this.list.push(null);
  }
  setReserved(type, target) {
    this.list[0] = {
      id: 'rId1',
      type,
      target: posix.relative(posix.dirname(this.part), target),
      external: false,
    };
  }
  add(type, target, external = false) {
    const t = external ? target : posix.relative(posix.dirname(this.part), target);
    const found = this.list.find((r) => r && r.type === type && r.target === t);
    if (found) return found.id;
    const id = `rId${this.list.length + 1}`;
    this.list.push({ id, type, target: t, external });
    return id;
  }
  get name() {
    const i = this.part.lastIndexOf('/');
    return `${this.part.slice(0, i + 1)}_rels/${this.part.slice(i + 1)}.rels`;
  }
  xml() {
    return (
      XML_DECL +
      el(
        'Relationships',
        { xmlns: 'http://schemas.openxmlformats.org/package/2006/relationships' },
        this.list.map((r) =>
          el('Relationship', {
            Id: r.id,
            Type: r.type,
            Target: r.target,
            TargetMode: r.external ? 'External' : undefined,
          }),
        ),
      )
    );
  }
}

class Package {
  constructor(file) {
    this.file = file;
    this.parts = new Map();
    this.overrides = new Map();
    this.media = new Map();
    this.counts = {};
  }
  add(name, xml, type) {
    this.parts.set(name, Buffer.isBuffer(xml) ? xml : Buffer.from(xml, 'utf8'));
    if (type) this.overrides.set(name, type);
  }
  addRels(rels) {
    this.add(rels.name, rels.xml());
  }
  /** Adds media once per content; gives its part name. */
  addMedia(bytes, ext, kind) {
    const key = `${hash(bytes).toString('hex')}.${ext}`;
    let name = this.media.get(key);
    if (!name) {
      this.counts[kind] = (this.counts[kind] ?? 0) + 1;
      name = `ppt/media/${kind}${this.counts[kind]}.${ext}`;
      this.media.set(key, name);
      this.parts.set(name, bytes);
    }
    return name;
  }
  bytes() {
    const exts = new Set(['rels', 'xml']);
    for (const name of this.parts.keys())
      if (!this.overrides.has(name)) exts.add(name.split('.').pop());
    const types =
      XML_DECL +
      el(
        'Types',
        { xmlns: 'http://schemas.openxmlformats.org/package/2006/content-types' },
        [...exts].toSorted().map((ext) => el('Default', { Extension: ext, ContentType: CT[ext] })),
        [...this.overrides].map(([name, type]) =>
          el('Override', { PartName: `/${name}`, ContentType: type }),
        ),
      );
    const entries = [{ name: '[Content_Types].xml', data: Buffer.from(types, 'utf8') }];
    for (const [name, data] of this.parts) entries.push({ name, data });
    return zip(entries);
  }
}

/** A part being written: its relationships, its next DrawingML id and its seeds. */
class Part {
  constructor(pkg, name, { number, parent = false } = {}) {
    this.pkg = pkg;
    this.name = name;
    this.rels = new Rels(name);
    if (parent) this.rels.reserve();
    this.nextId = 2;
    this.number = number;
  }
  id() {
    return this.nextId++;
  }
  guid(seed) {
    return guid(`${this.pkg.file}|${this.name}|${seed}`);
  }
  uint(seed) {
    return uint32(`${this.pkg.file}|${this.name}|${seed}`);
  }
  image(bytes, ext = 'png') {
    return this.rels.add(RT.image, this.pkg.addMedia(bytes, ext, 'image'));
  }
  link(url) {
    return this.rels.add(RT.hyperlink, url, true);
  }
  slide(n) {
    return this.rels.add(RT.slide, `ppt/slides/slide${n}.xml`);
  }
  video(bytes, ext = 'mp4') {
    const name = this.pkg.addMedia(bytes, ext, 'media');
    return { media: this.rels.add(RT.media, name), video: this.rels.add(RT.video, name) };
  }
  /** Adds a part `name` with its own relationships: `make(part)` gives its content. */
  child(name, type, relType, make) {
    const part = new Part(this.pkg, name);
    const data = make(part);
    this.pkg.add(name, data, type);
    if (part.rels.list.length) this.pkg.addRels(part.rels);
    return this.rels.add(relType, name);
  }
  /** Adds a binary part as it is, typed by its extension. */
  embed(name, bytes, relType) {
    this.pkg.parts.set(name, bytes);
    return this.rels.add(relType, name);
  }
  /** A video linked to a file outside the package, as PowerPoint writes "Link to File". */
  linkedVideo(target) {
    return {
      media: this.rels.add(RT.media, target, true),
      video: this.rels.add(RT.video, target, true),
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Shapes

function cNvPr(s, id, name, o = {}) {
  return el(
    'p:cNvPr',
    { id, name, descr: o.descr, hidden: o.hidden, title: o.title },
    o.click ? el('a:hlinkClick', o.click) : null,
    o.hover ? el('a:hlinkHover', o.hover) : null,
    el(
      'a:extLst',
      null,
      el(
        'a:ext',
        { uri: '{FF2B5EF4-FFF2-40B4-BE49-F238E27FC236}' },
        el('a16:creationId', { 'xmlns:a16': NS.a16, id: s.guid(`shape${id}`) }),
      ),
    ),
  );
}

function spTree(shapes) {
  return el(
    'p:spTree',
    null,
    el('p:nvGrpSpPr', null, el('p:cNvPr', { id: 1, name: '' }), el('p:cNvGrpSpPr'), el('p:nvPr')),
    el(
      'p:grpSpPr',
      null,
      el(
        'a:xfrm',
        null,
        el('a:off', { x: 0, y: 0 }),
        el('a:ext', { cx: 0, cy: 0 }),
        el('a:chOff', { x: 0, y: 0 }),
        el('a:chExt', { cx: 0, cy: 0 }),
      ),
    ),
    shapes,
  );
}

function cSld(s, { name, bg, shapes }) {
  return el(
    'p:cSld',
    { name },
    bg,
    spTree(shapes),
    el(
      'p:extLst',
      null,
      el(
        'p:ext',
        { uri: '{BB962C8B-B14F-4D97-AF65-F5344CB8AC3E}' },
        el('p14:creationId', { 'xmlns:p14': NS.p14, val: s.uint('creationId') }),
      ),
    ),
  );
}

/**
 * A shape (p:sp). Options: id, name, descr, click, hover, txBox, useBgFill, geom (default rect),
 * av, custGeom, x, y, w, h, rot, flipH, flipV, fill, ln, effects, scene3d, sp3d, style (undefined
 * gives PowerPoint's new-shape style, false none), paras, body, levels.
 */
function sp(s, o) {
  const id = o.id ?? s.id();
  const styled = o.style === undefined && !o.txBox;
  const name = o.name ?? `${o.txBox ? 'TextBox' : (o.geom ?? 'rect')} ${id - 1}`;
  return el(
    'p:sp',
    { useBgFill: o.useBgFill },
    el(
      'p:nvSpPr',
      null,
      cNvPr(s, id, name, o),
      el('p:cNvSpPr', { txBox: o.txBox }),
      el('p:nvPr', null, o.nvPrExt),
    ),
    spPr({ ...o, geom: o.custGeom ? undefined : (o.geom ?? 'rect') }),
    styled ? shapeStyle() : o.style || null,
    o.paras || styled
      ? txBody(
          o.paras ?? [para([], { algn: 'ctr' })],
          o.body ?? { rtlCol: 0, anchor: 'ctr' },
          o.levels,
        )
      : null,
  );
}

/** A text box: a rectangle with no fill and no line, resized to fit its text. */
function textBox(s, o) {
  return sp(s, {
    ...o,
    txBox: 1,
    fill: o.fill ?? noFill(),
    style: false,
    paras: o.paras ?? [para([])],
    body: o.body ?? { wrap: 'square', rtlCol: 0, autofit: 'shape' },
  });
}

/** A small centred label. */
function label(s, box, text, sz = 9) {
  return textBox(s, {
    ...box,
    paras: [para([{ t: text, sz }], { algn: 'ctr' }, { sz })],
    body: { wrap: 'square', lIns: 0, tIns: 0, rIns: 0, bIns: 0, rtlCol: 0, autofit: 'shape' },
  });
}

function phName(ph) {
  if (ph.type === 'title' && ph.orient === 'vert') return 'Vertical Title';
  if (ph.type === 'title' || ph.type === 'ctrTitle') return 'Title';
  if (ph.type === 'subTitle') return 'Subtitle';
  if (ph.type === 'body')
    return ph.orient === 'vert' ? 'Vertical Text Placeholder' : 'Text Placeholder';
  if (ph.type === 'pic') return 'Picture Placeholder';
  if (ph.type === 'dt') return 'Date Placeholder';
  if (ph.type === 'ftr') return 'Footer Placeholder';
  if (ph.type === 'sldNum') return 'Slide Number Placeholder';
  if (ph.type === 'hdr') return 'Header Placeholder';
  if (ph.type === 'sldImg') return 'Slide Image Placeholder';
  return 'Content Placeholder';
}

/** A placeholder shape on a master, layout, slide or notes page. */
function phShape(s, o) {
  const id = s.id();
  const box = o.xfrm ? { x: o.xfrm[0], y: o.xfrm[1], w: o.xfrm[2], h: o.xfrm[3] } : {};
  return el(
    'p:sp',
    null,
    el(
      'p:nvSpPr',
      null,
      cNvPr(s, id, `${o.name ?? phName(o.ph)} ${id - 1}`, o),
      el('p:cNvSpPr', null, el('a:spLocks', o.locks ?? { noGrp: 1 })),
      el('p:nvPr', null, el('p:ph', o.ph)),
    ),
    spPr({ ...box, geom: o.geom, fill: o.fill, ln: o.ln }),
    o.paras === null ? null : txBody(o.paras ?? [para([])], o.body ?? {}, o.levels),
  );
}

/** A picture (p:pic). Options: rId, ph, srcRect, blip, geom, box, ln, effects, descr, media, nvPrExt. */
function pic(s, o) {
  const id = s.id();
  return el(
    'p:pic',
    null,
    el(
      'p:nvPicPr',
      null,
      cNvPr(s, id, o.name ?? `${o.ph ? 'Picture Placeholder' : 'Picture'} ${id - 1}`, o),
      el('p:cNvPicPr', null, el('a:picLocks', { noGrp: o.ph ? 1 : undefined, noChangeAspect: 1 })),
      el('p:nvPr', null, o.ph ? el('p:ph', o.ph) : null, o.media, o.nvPrExt),
    ),
    blipFill('p:blipFill', o.rId, {
      blip: o.blip,
      srcRect: o.srcRect,
      rotWithShape: o.srcRect ? 1 : undefined,
    }),
    spPr({ ...o, geom: o.ph ? o.geom : (o.geom ?? 'rect') }),
  );
}

/** A group: `children` is a function that makes the children, so their ids follow the group's. */
function grpSp(s, o, children) {
  const id = s.id();
  return el(
    'p:grpSp',
    null,
    el(
      'p:nvGrpSpPr',
      null,
      cNvPr(s, id, o.name ?? `Group ${id - 1}`, o),
      el('p:cNvGrpSpPr'),
      el('p:nvPr'),
    ),
    el('p:grpSpPr', null, xfrm(o), o.fill, o.effects),
    children(),
  );
}

/** A connector (p:cxnSp). Options: id, name, geom, x, y, w, h, rot, flipH, flipV, av, ln, st, end. */
function cxnSp(s, o) {
  const id = o.id ?? s.id();
  return el(
    'p:cxnSp',
    null,
    el(
      'p:nvCxnSpPr',
      null,
      cNvPr(s, id, o.name ?? `${o.geom} ${id - 1}`, o),
      el(
        'p:cNvCxnSpPr',
        null,
        o.st ? el('a:stCxn', o.st) : null,
        o.end ? el('a:endCxn', o.end) : null,
      ),
      el('p:nvPr'),
    ),
    spPr(o),
    connectorStyle(),
  );
}

export const MEDIUM_STYLE_2_ACCENT_1 = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';

const a16Id = (kind, val) =>
  el(
    'a:extLst',
    null,
    el(
      'a:ext',
      {
        uri:
          kind === 'colId'
            ? '{9D8B030D-6E8A-4147-A177-3AD203B41FA5}'
            : '{0D108BD9-81ED-4DB2-BD59-A6C34878D82A}',
      },
      el(`a16:${kind}`, { 'xmlns:a16': NS.a16, val }),
    ),
  );

function tcPr(o = {}) {
  return el(
    'a:tcPr',
    {
      marL: o.marL,
      marR: o.marR,
      marT: o.marT,
      marB: o.marB,
      vert: o.vert,
      anchor: o.anchor,
      anchorCtr: o.anchorCtr,
    },
    o.lnL ? ln(o.lnL, 'a:lnL') : null,
    o.lnR ? ln(o.lnR, 'a:lnR') : null,
    o.lnT ? ln(o.lnT, 'a:lnT') : null,
    o.lnB ? ln(o.lnB, 'a:lnB') : null,
    o.lnTlToBr ? ln(o.lnTlToBr, 'a:lnTlToBr') : null,
    o.lnBlToTr ? ln(o.lnBlToTr, 'a:lnBlToTr') : null,
    o.fill,
  );
}

function tableCell(c) {
  const cell = typeof c === 'string' ? { text: c } : c;
  return el(
    'a:tc',
    { rowSpan: cell.rowSpan, gridSpan: cell.gridSpan, hMerge: cell.hMerge, vMerge: cell.vMerge },
    txBody(cell.paras ?? [para(cell.text ? [cell.text] : [])], {}, null, 'a:txBody'),
    tcPr(cell.tcPr),
  );
}

/** A table: { x, y, cols: [width], rows: [{ h, cells }], options: { firstRow, … }, style }. */
function table(s, o) {
  const id = s.id();
  const w = o.cols.reduce((a, b) => a + b, 0);
  const h = o.rows.reduce((a, r) => a + r.h, 0);
  return el(
    'p:graphicFrame',
    null,
    el(
      'p:nvGraphicFramePr',
      null,
      cNvPr(s, id, o.name ?? `Table ${id - 1}`),
      el('p:cNvGraphicFramePr', null, el('a:graphicFrameLocks', { noGrp: 1 })),
      el(
        'p:nvPr',
        null,
        el(
          'p:extLst',
          null,
          el(
            'p:ext',
            { uri: '{D42A27DB-BD31-4B8C-83A1-F6EECF244321}' },
            el('p14:modId', { 'xmlns:p14': NS.p14, val: s.uint(`table${id}`) }),
          ),
        ),
      ),
    ),
    el('p:xfrm', null, el('a:off', { x: o.x, y: o.y }), el('a:ext', { cx: w, cy: h })),
    el(
      'a:graphic',
      null,
      el(
        'a:graphicData',
        { uri: 'http://schemas.openxmlformats.org/drawingml/2006/table' },
        el(
          'a:tbl',
          null,
          el('a:tblPr', o.options, el('a:tableStyleId', null, o.style ?? MEDIUM_STYLE_2_ACCENT_1)),
          el(
            'a:tblGrid',
            null,
            o.cols.map((cw, i) => el('a:gridCol', { w: cw }, a16Id('colId', 20000 + i))),
          ),
          o.rows.map((row, r) =>
            el('a:tr', { h: row.h }, row.cells.map(tableCell), a16Id('rowId', 10000 + r)),
          ),
        ),
      ),
    ),
  );
}

// ---------------------------------------------------------------------------------------------
// Theme "Usual"

const PALETTE = {
  dk2: '1F2A44',
  lt2: 'EEF1F4',
  accent1: '2F6FB0',
  accent2: 'E07A3F',
  accent3: '3E9C6E',
  accent4: '8A5CC2',
  accent5: 'D4A72C',
  accent6: 'C2475A',
  hlink: '1F6FD1',
  folHlink: '7A4E9E',
};

function fontSet(tag, latin, panose, scripts) {
  return el(
    tag,
    null,
    el('a:latin', { typeface: latin, panose }),
    el('a:ea', { typeface: '' }),
    el('a:cs', { typeface: '' }),
    Object.entries(scripts).map(([script, typeface]) => el('a:font', { script, typeface })),
  );
}

const phClr = (...mods) => sc('phClr', ...mods);

function themeXml(name = 'Usual') {
  const line = (w) =>
    el(
      'a:ln',
      { w, cap: 'flat', cmpd: 'sng', algn: 'ctr' },
      solid(phClr()),
      el('a:prstDash', { val: 'solid' }),
      el('a:miter', { lim: 800000 }),
    );
  return (
    XML_DECL +
    el(
      'a:theme',
      { 'xmlns:a': NS.a, name },
      el(
        'a:themeElements',
        null,
        el(
          'a:clrScheme',
          { name },
          el('a:dk1', null, clr({ sys: 'windowText', last: '000000' })),
          el('a:lt1', null, clr({ sys: 'window', last: 'FFFFFF' })),
          Object.entries(PALETTE).map(([k, v]) => el(`a:${k}`, null, clr(v))),
        ),
        el(
          'a:fontScheme',
          { name },
          fontSet('a:majorFont', 'Calibri Light', '020F0302020204030204', {
            Jpan: '游ゴシック Light',
            Hang: '맑은 고딕',
            Hans: '等线 Light',
            Hant: '新細明體',
            Arab: 'Times New Roman',
            Hebr: 'Times New Roman',
            Thai: 'Angsana New',
          }),
          fontSet('a:minorFont', 'Calibri', '020F0502020204030204', {
            Jpan: '游ゴシック',
            Hang: '맑은 고딕',
            Hans: '等线',
            Hant: '新細明體',
            Arab: 'Arial',
            Hebr: 'Arial',
            Thai: 'Cordia New',
          }),
        ),
        el(
          'a:fmtScheme',
          { name },
          el(
            'a:fillStyleLst',
            null,
            solid(phClr()),
            grad(
              [
                [0, phClr(['tint', 60000], ['satMod', 110000])],
                [100000, phClr(['shade', 95000])],
              ],
              { lin: 90 },
            ),
            grad(
              [
                [0, phClr(['tint', 90000])],
                [100000, phClr(['shade', 70000], ['satMod', 120000])],
              ],
              { lin: 90 },
            ),
          ),
          el('a:lnStyleLst', null, line(9525), line(19050), line(28575)),
          el(
            'a:effectStyleLst',
            null,
            el('a:effectStyle', null, effectLst()),
            el('a:effectStyle', null, effectLst()),
            el(
              'a:effectStyle',
              null,
              effectLst({
                outerShdw: el(
                  'a:outerShdw',
                  { blurRad: 38100, dist: 19050, dir: 5400000, algn: 'ctr', rotWithShape: 0 },
                  clr(rgb('000000', ['alpha', 35000])),
                ),
              }),
            ),
          ),
          el(
            'a:bgFillStyleLst',
            null,
            solid(phClr()),
            solid(phClr(['tint', 92000], ['satMod', 120000])),
            grad(
              [
                [0, phClr(['tint', 95000])],
                [100000, phClr(['shade', 80000], ['satMod', 120000])],
              ],
              { lin: 90 },
            ),
          ),
        ),
      ),
      el('a:objectDefaults'),
      el('a:extraClrSchemeLst'),
    )
  );
}

// ---------------------------------------------------------------------------------------------
// Master and the eleven layouts, placed as PowerPoint's default 16:9 layouts

const DATE_TEXTS = {
  datetime: '12/9/2026',
  datetimeFigureOut: '12/9/2026',
  datetime1: '12/9/2026',
  datetime2: 'Wednesday, December 9, 2026',
  datetime3: '9 December 2026',
  datetime4: 'December 9, 2026',
  datetime5: '9-Dec-26',
  datetime6: 'December 26',
  datetime7: 'Dec-26',
  datetime8: '12/9/2026 10:30 AM',
  datetime9: '12/9/2026 10:30:00 AM',
  datetime10: '10:30',
  datetime11: '10:30:00',
  datetime12: '10:30 AM',
  datetime13: '10:30:00 AM',
};

const TITLE_PROMPT = () => [para('Click to edit Master title style')];
const SUBTITLE_PROMPT = () => [para('Click to edit Master subtitle style')];
const TEXT_PROMPT = () => [para('Click to edit Master text styles')];
const LEVELS_PROMPT = () =>
  [
    'Click to edit Master text styles',
    'Second level',
    'Third level',
    'Fourth level',
    'Fifth level',
  ].map((t, i) => para(t, i ? { lvl: i } : null));

const nine = (a, b, c, d) => [a, b, c, d, d, d, d, d, d];
/** Levels without bullets or hanging indents, as captions and subtitles have them. */
const plainLevels = (sizes, ppr = {}, rpr = {}) =>
  sizes.map((sz, i) => ({
    marL: i * 457200,
    indent: 0,
    ...ppr,
    bullet: 'none',
    defRPr: { sz, ...rpr },
  }));
const sizedLevels = (sizes) => sizes.map((sz) => ({ defRPr: { sz } }));

const FOOTERS = [
  {
    footer: true,
    ph: { type: 'dt', sz: 'half', idx: 10 },
    prompt: () => [para([{ fld: 'datetimeFigureOut', t: DATE_TEXTS.datetimeFigureOut }])],
  },
  { footer: true, ph: { type: 'ftr', sz: 'quarter', idx: 11 }, prompt: () => [para([])] },
  {
    footer: true,
    ph: { type: 'sldNum', sz: 'quarter', idx: 12 },
    prompt: () => [para([{ fld: 'slidenum', t: '‹#›' }])],
  },
];

const TITLE = { ph: { type: 'title' }, prompt: TITLE_PROMPT };
const CAPTION_TITLE = {
  ph: { type: 'title' },
  xfrm: [839788, 457200, 3932237, 1600200],
  body: { anchor: 'b' },
  levels: [{ defRPr: { sz: 32 } }],
  prompt: TITLE_PROMPT,
};
const CAPTION_TEXT = {
  ph: { type: 'body', sz: 'half', idx: 2 },
  xfrm: [839788, 2057400, 3932237, 3811588],
  levels: plainLevels(nine(16, 14, 12, 10)),
  prompt: TEXT_PROMPT,
};
const COMPARISON_HEAD = {
  body: { anchor: 'b' },
  levels: plainLevels(nine(24, 20, 18, 16), {}, { b: 1 }),
  prompt: TEXT_PROMPT,
};

export const LAYOUTS = [
  {
    type: 'title',
    name: 'Title Slide',
    ph: [
      {
        ph: { type: 'ctrTitle' },
        xfrm: [1524000, 1122363, 9144000, 2387600],
        body: { anchor: 'b' },
        levels: [{ algn: 'ctr', defRPr: { sz: 60 } }],
        prompt: TITLE_PROMPT,
      },
      {
        ph: { type: 'subTitle', idx: 1 },
        xfrm: [1524000, 3602038, 9144000, 1655762],
        levels: plainLevels(nine(24, 20, 18, 16), { algn: 'ctr' }),
        prompt: SUBTITLE_PROMPT,
      },
      ...FOOTERS,
    ],
  },
  {
    type: 'obj',
    name: 'Title and Content',
    ph: [TITLE, { ph: { idx: 1 }, prompt: LEVELS_PROMPT }, ...FOOTERS],
  },
  {
    type: 'secHead',
    name: 'Section Header',
    ph: [
      {
        ph: { type: 'title' },
        xfrm: [831850, 1709738, 10515600, 2852737],
        body: { anchor: 'b' },
        levels: [{ defRPr: { sz: 60 } }],
        prompt: TITLE_PROMPT,
      },
      {
        ph: { type: 'body', idx: 1 },
        xfrm: [831850, 4589463, 10515600, 1500187],
        levels: plainLevels(nine(24, 20, 18, 16), {}, { fill: solid(sc('tx1', ['tint', 75000])) }),
        prompt: TEXT_PROMPT,
      },
      ...FOOTERS,
    ],
  },
  {
    type: 'twoObj',
    name: 'Two Content',
    ph: [
      TITLE,
      {
        ph: { sz: 'half', idx: 1 },
        xfrm: [838200, 1825625, 5181600, 4351338],
        prompt: LEVELS_PROMPT,
      },
      {
        ph: { sz: 'half', idx: 2 },
        xfrm: [6172200, 1825625, 5181600, 4351338],
        prompt: LEVELS_PROMPT,
      },
      ...FOOTERS,
    ],
  },
  {
    type: 'twoTxTwoObj',
    name: 'Comparison',
    ph: [
      { ph: { type: 'title' }, xfrm: [839788, 365125, 10515600, 1325563], prompt: TITLE_PROMPT },
      {
        ph: { type: 'body', idx: 1 },
        xfrm: [839788, 1681163, 5157787, 823912],
        ...COMPARISON_HEAD,
      },
      {
        ph: { sz: 'half', idx: 2 },
        xfrm: [839788, 2505075, 5157787, 3684588],
        prompt: LEVELS_PROMPT,
      },
      {
        ph: { type: 'body', sz: 'quarter', idx: 3 },
        xfrm: [6172200, 1681163, 5183188, 823912],
        ...COMPARISON_HEAD,
      },
      {
        ph: { sz: 'quarter', idx: 4 },
        xfrm: [6172200, 2505075, 5183188, 3684588],
        prompt: LEVELS_PROMPT,
      },
      ...FOOTERS,
    ],
  },
  { type: 'titleOnly', name: 'Title Only', ph: [TITLE, ...FOOTERS] },
  { type: 'blank', name: 'Blank', ph: [...FOOTERS] },
  {
    type: 'objTx',
    name: 'Content with Caption',
    ph: [
      CAPTION_TITLE,
      {
        ph: { idx: 1 },
        xfrm: [5183188, 987425, 6172200, 4873625],
        levels: sizedLevels(nine(32, 28, 24, 20)),
        prompt: LEVELS_PROMPT,
      },
      CAPTION_TEXT,
      ...FOOTERS,
    ],
  },
  {
    type: 'picTx',
    name: 'Picture with Caption',
    ph: [
      CAPTION_TITLE,
      {
        ph: { type: 'pic', idx: 1 },
        xfrm: [5183188, 987425, 6172200, 4873625],
        levels: plainLevels(nine(32, 28, 24, 20)),
      },
      CAPTION_TEXT,
      ...FOOTERS,
    ],
  },
  {
    type: 'vertTx',
    name: 'Title and Vertical Text',
    ph: [
      TITLE,
      {
        ph: { type: 'body', orient: 'vert', idx: 1 },
        body: { vert: 'eaVert' },
        prompt: LEVELS_PROMPT,
      },
      ...FOOTERS,
    ],
  },
  {
    type: 'vertTitleAndTx',
    name: 'Vertical Title and Text',
    ph: [
      {
        ph: { type: 'title', orient: 'vert' },
        xfrm: [8724900, 365125, 2628900, 5811838],
        body: { vert: 'eaVert' },
        prompt: TITLE_PROMPT,
      },
      {
        ph: { type: 'body', orient: 'vert', idx: 1 },
        xfrm: [838200, 365125, 7734300, 5811838],
        body: { vert: 'eaVert' },
        prompt: LEVELS_PROMPT,
      },
      ...FOOTERS,
    ],
  },
];
assertCount(LAYOUTS, 11, 'layouts');
const LAYOUT_INDEX = Object.fromEntries(LAYOUTS.map((l, i) => [l.type, i]));

const MASTER_BODY = { vert: 'horz', lIns: 91440, tIns: 45720, rIns: 91440, bIns: 45720, rtlCol: 0 };
const FOOTER_RPR = { sz: 12, fill: solid(sc('tx1', ['tint', 75000])) };
const MN = { latin: '+mn-lt', ea: '+mn-ea', cs: '+mn-cs' };
const MJ = { latin: '+mj-lt', ea: '+mj-ea', cs: '+mj-cs' };
const LEVEL_PPR = { defTabSz: 914400, rtl: 0, eaLnBrk: 1, latinLnBrk: 0, hangingPunct: 1 };

/** The default text style and the master's other style: levels 1–9 at 18 pt. */
function plainTextLevels(tag) {
  return el(
    tag,
    null,
    pPr({ defRPr: { lang: 'en-US' } }, 'a:defPPr'),
    Array.from({ length: 9 }, (_, i) =>
      pPr(
        {
          marL: i * 457200,
          algn: 'l',
          ...LEVEL_PPR,
          defRPr: { sz: 18, kern: 1200, fill: solid(sc('tx1')), ...MN },
        },
        `a:lvl${i + 1}pPr`,
      ),
    ),
  );
}

function masterXml(s, layoutRids, opts = {}) {
  const shapes = [
    phShape(s, {
      ph: { type: 'title' },
      name: 'Title Placeholder',
      xfrm: [838200, 365125, 10515600, 1325563],
      geom: 'rect',
      body: { ...MASTER_BODY, anchor: 'ctr', autofit: 'norm' },
      paras: TITLE_PROMPT(),
    }),
    phShape(s, {
      ph: { type: 'body', idx: 1 },
      xfrm: [838200, 1825625, 10515600, 4351338],
      geom: 'rect',
      body: { ...MASTER_BODY, autofit: 'norm' },
      paras: LEVELS_PROMPT(),
    }),
    phShape(s, {
      ph: { type: 'dt', sz: 'half', idx: 2 },
      xfrm: [838200, 6356350, 2743200, 365125],
      geom: 'rect',
      body: { ...MASTER_BODY, anchor: 'ctr' },
      levels: [{ algn: 'l', defRPr: FOOTER_RPR }],
      paras: [para([{ fld: 'datetimeFigureOut', t: DATE_TEXTS.datetimeFigureOut }])],
    }),
    phShape(s, {
      ph: { type: 'ftr', sz: 'quarter', idx: 3 },
      xfrm: [4038600, 6356350, 4114800, 365125],
      geom: 'rect',
      body: { ...MASTER_BODY, anchor: 'ctr' },
      levels: [{ algn: 'ctr', defRPr: FOOTER_RPR }],
      paras: [para([])],
    }),
    phShape(s, {
      ph: { type: 'sldNum', sz: 'quarter', idx: 4 },
      xfrm: [8610600, 6356350, 2743200, 365125],
      geom: 'rect',
      body: { ...MASTER_BODY, anchor: 'ctr' },
      levels: [{ algn: 'r', defRPr: FOOTER_RPR }],
      paras: [para([{ fld: 'slidenum', t: '‹#›' }])],
    }),
    opts.shapes ? opts.shapes(s) : [],
  ];
  const bodySizes = nine(28, 24, 20, 20);
  const bodySpace = [10, 5, 5, 5, 5, 5, 5, 5, 5];
  return (
    XML_DECL +
    el(
      'p:sldMaster',
      PML,
      cSld(s, { bg: el('p:bg', null, el('p:bgRef', { idx: 1001 }, clr(sc('bg1')))), shapes }),
      el('p:clrMap', {
        bg1: 'lt1',
        tx1: 'dk1',
        bg2: 'lt2',
        tx2: 'dk2',
        accent1: 'accent1',
        accent2: 'accent2',
        accent3: 'accent3',
        accent4: 'accent4',
        accent5: 'accent5',
        accent6: 'accent6',
        hlink: 'hlink',
        folHlink: 'folHlink',
      }),
      el(
        'p:sldLayoutIdLst',
        null,
        layoutRids.map((rid, i) => el('p:sldLayoutId', { id: 2147483649 + i, 'r:id': rid })),
      ),
      opts.hf ? el('p:hf', opts.hf) : null,
      el(
        'p:txStyles',
        null,
        el(
          'p:titleStyle',
          null,
          pPr(
            {
              algn: 'l',
              ...LEVEL_PPR,
              lnSpc: { pct: 90000 },
              spcBef: { pct: 0 },
              bullet: 'none',
              defRPr: { sz: 44, kern: 1200, fill: solid(sc('tx1')), ...MJ },
            },
            'a:lvl1pPr',
          ),
        ),
        el(
          'p:bodyStyle',
          null,
          bodySizes.map((sz, i) =>
            pPr(
              {
                marL: 228600 + i * 457200,
                indent: -228600,
                algn: 'l',
                ...LEVEL_PPR,
                lnSpc: { pct: 90000 },
                spcBef: { pts: bodySpace[i] * 100 },
                buFont: {
                  typeface: 'Arial',
                  panose: '020B0604020202020204',
                  pitchFamily: 34,
                  charset: 0,
                },
                bullet: { char: '•' },
                defRPr: { sz, kern: 1200, fill: solid(sc('tx1')), ...MN },
              },
              `a:lvl${i + 1}pPr`,
            ),
          ),
        ),
        plainTextLevels('p:otherStyle'),
      ),
    )
  );
}

function layoutXml(s, layout, opts = {}) {
  const shapes = layout.ph.map((p) =>
    phShape(s, {
      ph: p.ph,
      xfrm: p.xfrm,
      body: p.body,
      levels: p.levels,
      paras: p.prompt ? p.prompt() : [para([])],
    }),
  );
  return (
    XML_DECL +
    el(
      'p:sldLayout',
      { ...PML, showMasterSp: opts.showMasterSp, type: layout.type, preserve: 1 },
      cSld(s, { name: layout.name, shapes }),
      el('p:clrMapOvr', null, el('a:masterClrMapping')),
    )
  );
}

/**
 * The placeholders a slide on `type` gets, filled from `contents` in the layout's order (footers
 * not counted). An entry is a string, an array of paragraphs, { paras, xfrm, body } or
 * { pic: rId, srcRect } for a picture placeholder; undefined or null leaves it empty.
 * `footers` { dt: field type, ftr: text, sldNum: true } adds the footer placeholders.
 */
function placeholders(s, type, contents = [], footers = null) {
  const out = [];
  let i = 0;
  for (const p of LAYOUTS[LAYOUT_INDEX[type]].ph) {
    if (p.footer) {
      const f = footers?.[p.ph.type];
      if (!f) continue;
      let run = { t: f };
      if (p.ph.type === 'dt') run = { fld: f, t: DATE_TEXTS[f] };
      if (p.ph.type === 'sldNum') run = { fld: 'slidenum', t: String(s.number) };
      out.push(phShape(s, { ph: p.ph, paras: [para([run])] }));
      continue;
    }
    const c = contents[i++];
    if (c?.pic) {
      out.push(pic(s, { ph: p.ph, rId: c.pic, srcRect: c.srcRect }));
      continue;
    }
    let paras = [para([])];
    if (typeof c === 'string') paras = [para(c)];
    else if (Array.isArray(c)) paras = c;
    else if (c?.paras) paras = c.paras;
    out.push(phShape(s, { ph: p.ph, paras, xfrm: c?.xfrm, body: c?.body }));
  }
  return out;
}

/** A title placeholder made smaller, for slides that are mostly a grid. */
function smallTitle(s, text) {
  return phShape(s, {
    ph: { type: 'title' },
    xfrm: [E(0.4), E(0.15), E(12.53), E(0.75)],
    paras: [para([{ t: text, sz: 28 }])],
    body: { autofit: 'norm' },
  });
}

/** A Title Only slide with a small title; `build` makes the rest after the title. */
function titled(s, text, build, extra = {}) {
  const title = smallTitle(s, text);
  return { layout: 'titleOnly', shapes: [title, build()], ...extra };
}

/**
 * Lays `items` out in a grid under a small title. `draw(box, item, index)` makes each object;
 * `labelOf(item)` gives its label.
 */
function grid(s, items, o, draw, labelOf) {
  const left = o.left ?? E(0.3);
  const top = o.top ?? E(1.05);
  const cellW = Math.floor((SLIDE_W - 2 * left) / o.cols);
  const rows = o.rows ?? Math.ceil(items.length / o.cols);
  const cellH = Math.floor((SLIDE_H - top - (o.bottom ?? E(0.15))) / rows);
  const labelH = labelOf ? (o.labelH ?? E(0.22)) : 0;
  const w = o.w ?? Math.round(cellW * 0.7);
  const h = o.h ?? cellH - labelH - E(0.12);
  return items.map((item, i) => {
    const x0 = left + (i % o.cols) * cellW;
    const y0 = top + Math.floor(i / o.cols) * cellH;
    const box = { x: x0 + Math.round((cellW - w) / 2), y: y0 + E(0.04), w, h };
    return [
      draw(box, item, i),
      labelOf
        ? label(
            s,
            { x: x0, y: box.y + h + E(0.03), w: cellW, h: labelH },
            labelOf(item, i),
            o.labelSz ?? 9,
          )
        : null,
    ];
  });
}

// ---------------------------------------------------------------------------------------------
// Other parts

function presPropsXml(showPr) {
  return (
    XML_DECL +
    el(
      'p:presentationPr',
      PML,
      showPr,
      el(
        'p:extLst',
        null,
        el(
          'p:ext',
          { uri: '{E76CE94A-603C-4142-B9EB-6D1370010A27}' },
          el('p14:discardImageEditData', { 'xmlns:p14': NS.p14, val: 0 }),
        ),
        el(
          'p:ext',
          { uri: '{D31A062A-798A-4329-ABDD-BBA856620510}' },
          el('p14:defaultImageDpi', { 'xmlns:p14': NS.p14, val: 220 }),
        ),
        el(
          'p:ext',
          { uri: '{FD5EFAAD-0ECE-453E-9831-46B23BE46B34}' },
          el('p15:chartTrackingRefBased', { 'xmlns:p15': NS.p15, val: 1 }),
        ),
      ),
    )
  );
}

function viewPropsXml() {
  const scale = (n, d) => el('p:scale', null, el('a:sx', { n, d }), el('a:sy', { n, d }));
  return (
    XML_DECL +
    el(
      'p:viewPr',
      PML,
      el(
        'p:normalViewPr',
        { horzBarState: 'maximized' },
        el('p:restoredLeft', { sz: 15987, autoAdjust: 0 }),
        el('p:restoredTop', { sz: 94660 }),
      ),
      el(
        'p:slideViewPr',
        null,
        el(
          'p:cSldViewPr',
          { snapToGrid: 0 },
          el('p:cViewPr', { varScale: 1 }, scale(114, 100), el('p:origin', { x: 414, y: 102 })),
          el('p:guideLst'),
        ),
      ),
      el(
        'p:notesTextViewPr',
        null,
        el('p:cViewPr', null, scale(1, 1), el('p:origin', { x: 0, y: 0 })),
      ),
      el('p:gridSpacing', { cx: 76200, cy: 76200 }),
    )
  );
}

/** Medium Style 2 – Accent 1, as PowerPoint writes it into tableStyles.xml. */
function mediumStyle2(
  color = 'accent1',
  id = MEDIUM_STYLE_2_ACCENT_1,
  name = 'Medium Style 2 - Accent 1',
) {
  const line = (w) => el('a:ln', { w, cmpd: 'sng' }, solid(sc('lt1')));
  const border = (side, w = 12700) => el(`a:${side}`, null, line(w));
  const txStyle = (b, textColor) =>
    el(
      'a:tcTxStyle',
      { b },
      el('a:fontRef', { idx: 'minor' }, clr(prst('black'))),
      clr(sc(textColor)),
    );
  const fill = (c) => el('a:fill', null, solid(c));
  return el(
    'a:tblStyle',
    { styleId: id, styleName: name },
    el(
      'a:wholeTbl',
      null,
      txStyle(undefined, 'dk1'),
      el(
        'a:tcStyle',
        null,
        el(
          'a:tcBdr',
          null,
          ['left', 'right', 'top', 'bottom', 'insideH', 'insideV'].map((side) => border(side)),
        ),
        fill(sc(color, ['tint', 20000])),
      ),
    ),
    el('a:band1H', null, el('a:tcStyle', null, el('a:tcBdr'), fill(sc(color, ['tint', 40000])))),
    el('a:band2H', null, el('a:tcStyle', null, el('a:tcBdr'))),
    el('a:band1V', null, el('a:tcStyle', null, el('a:tcBdr'), fill(sc(color, ['tint', 40000])))),
    el('a:band2V', null, el('a:tcStyle', null, el('a:tcBdr'))),
    el(
      'a:lastCol',
      null,
      txStyle('on', 'lt1'),
      el('a:tcStyle', null, el('a:tcBdr'), fill(sc(color))),
    ),
    el(
      'a:firstCol',
      null,
      txStyle('on', 'lt1'),
      el('a:tcStyle', null, el('a:tcBdr'), fill(sc(color))),
    ),
    el(
      'a:lastRow',
      null,
      txStyle('on', 'lt1'),
      el('a:tcStyle', null, el('a:tcBdr', null, border('top', 38100)), fill(sc(color))),
    ),
    el(
      'a:firstRow',
      null,
      txStyle('on', 'lt1'),
      el('a:tcStyle', null, el('a:tcBdr', null, border('bottom', 38100)), fill(sc(color))),
    ),
  );
}

/** A light style: lines above and below in `color`, bands at 20% alpha, as Light Style 1. */
function lightStyle1(color, id, name) {
  const line = el('a:ln', { w: 12700, cmpd: 'sng' }, solid(sc(color)));
  const none = el('a:ln', null, noFill());
  const bold = el('a:tcTxStyle', { b: 'on' });
  const band = el(
    'a:tcStyle',
    null,
    el('a:tcBdr'),
    el('a:fill', null, solid(sc(color, ['alpha', 20000]))),
  );
  const empty = el('a:tcStyle', null, el('a:tcBdr'));
  const edge = (side) =>
    el(
      'a:tcStyle',
      null,
      el('a:tcBdr', null, el(`a:${side}`, null, line)),
      el('a:fill', null, noFill()),
    );
  return el(
    'a:tblStyle',
    { styleId: id, styleName: name },
    el(
      'a:wholeTbl',
      null,
      el(
        'a:tcTxStyle',
        null,
        el('a:fontRef', { idx: 'minor' }, clr(prst('black'))),
        clr(sc('tx1')),
      ),
      el(
        'a:tcStyle',
        null,
        el(
          'a:tcBdr',
          null,
          el('a:left', null, none),
          el('a:right', null, none),
          el('a:top', null, line),
          el('a:bottom', null, line),
          el('a:insideH', null, none),
          el('a:insideV', null, none),
        ),
        el('a:fill', null, noFill()),
      ),
    ),
    el('a:band1H', null, band),
    el('a:band2H', null, empty),
    el('a:band1V', null, band),
    el('a:band2V', null, empty),
    el('a:lastCol', null, bold, empty),
    el('a:firstCol', null, bold, empty),
    el('a:lastRow', null, bold, edge('top')),
    el('a:firstRow', null, bold, edge('bottom')),
  );
}

/** No Style, Table Grid: the text colour and a grid of tx1 lines. */
function tableGridStyle(id, name) {
  const line = el('a:ln', { w: 12700, cmpd: 'sng' }, solid(sc('tx1')));
  const sides = ['left', 'right', 'top', 'bottom', 'insideH', 'insideV'];
  return el(
    'a:tblStyle',
    { styleId: id, styleName: name },
    el(
      'a:wholeTbl',
      null,
      el(
        'a:tcTxStyle',
        null,
        el('a:fontRef', { idx: 'minor' }, clr(prst('black'))),
        clr(sc('tx1')),
      ),
      el(
        'a:tcStyle',
        null,
        el(
          'a:tcBdr',
          null,
          sides.map((side) => el(`a:${side}`, null, line)),
        ),
        el('a:fill', null, noFill()),
      ),
    ),
  );
}

export const MEDIUM_STYLE_2 = '{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}';
export const LIGHT_STYLE_1_ACCENT_1 = '{3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5}';
export const TABLE_GRID = '{5940675A-B579-460E-94D1-54222C63F5DA}';

/** The built-in table styles make.mjs can write, in the order tableStyles.xml lists them. */
const TABLE_STYLES = [
  [MEDIUM_STYLE_2_ACCENT_1, () => mediumStyle2()],
  [MEDIUM_STYLE_2, () => mediumStyle2('dk1', MEDIUM_STYLE_2, 'Medium Style 2')],
  [
    LIGHT_STYLE_1_ACCENT_1,
    () => lightStyle1('accent1', LIGHT_STYLE_1_ACCENT_1, 'Light Style 1 - Accent 1'),
  ],
  [TABLE_GRID, () => tableGridStyle(TABLE_GRID, 'No Style, Table Grid')],
];

/** tableStyles.xml, with a definition of each built-in style the slides use, as PowerPoint writes. */
function tableStylesXml(used) {
  return (
    XML_DECL +
    el(
      'a:tblStyleLst',
      { 'xmlns:a': NS.a, def: MEDIUM_STYLE_2_ACCENT_1 },
      TABLE_STYLES.filter(([id]) => used.has(id)).map(([, make]) => make()),
    )
  );
}

function notesMasterXml(s) {
  const body = { ...MASTER_BODY };
  const shapes = [
    phShape(s, {
      ph: { type: 'hdr', sz: 'quarter' },
      xfrm: [0, 0, 2971800, 458788],
      geom: 'rect',
      body,
      levels: [{ algn: 'l', defRPr: { sz: 12 } }],
    }),
    phShape(s, {
      ph: { type: 'dt', idx: 1 },
      xfrm: [3884613, 0, 2971800, 458788],
      geom: 'rect',
      body,
      levels: [{ algn: 'r', defRPr: { sz: 12 } }],
      paras: [para([{ fld: 'datetimeFigureOut', t: DATE_TEXTS.datetimeFigureOut }])],
    }),
    phShape(s, {
      ph: { type: 'sldImg', idx: 2 },
      locks: { noGrp: 1, noRot: 1, noChangeAspect: 1 },
      xfrm: [685800, 1143000, 5486400, 3086100],
      geom: 'rect',
      fill: noFill(),
      ln: ln({ w: 12700, fill: solid(prst('black')) }),
      body: { ...body, anchor: 'ctr' },
    }),
    phShape(s, {
      ph: { type: 'body', sz: 'quarter', idx: 3 },
      xfrm: [685800, 4400550, 5486400, 3600450],
      geom: 'rect',
      body,
      paras: LEVELS_PROMPT(),
    }),
    phShape(s, {
      ph: { type: 'ftr', sz: 'quarter', idx: 4 },
      xfrm: [0, 8685213, 2971800, 458787],
      geom: 'rect',
      body: { ...body, anchor: 'b' },
      levels: [{ algn: 'l', defRPr: { sz: 12 } }],
    }),
    phShape(s, {
      ph: { type: 'sldNum', sz: 'quarter', idx: 5 },
      xfrm: [3884613, 8685213, 2971800, 458787],
      geom: 'rect',
      body: { ...body, anchor: 'b' },
      levels: [{ algn: 'r', defRPr: { sz: 12 } }],
      paras: [para([{ fld: 'slidenum', t: '‹#›' }])],
    }),
  ];
  return (
    XML_DECL +
    el(
      'p:notesMaster',
      PML,
      cSld(s, { bg: el('p:bg', null, el('p:bgRef', { idx: 1001 }, clr(sc('bg1')))), shapes }),
      el('p:clrMap', {
        bg1: 'lt1',
        tx1: 'dk1',
        bg2: 'lt2',
        tx2: 'dk2',
        accent1: 'accent1',
        accent2: 'accent2',
        accent3: 'accent3',
        accent4: 'accent4',
        accent5: 'accent5',
        accent6: 'accent6',
        hlink: 'hlink',
        folHlink: 'folHlink',
      }),
      el(
        'p:notesStyle',
        null,
        Array.from({ length: 9 }, (_, i) =>
          pPr(
            {
              marL: i * 457200,
              algn: 'l',
              ...LEVEL_PPR,
              defRPr: { sz: 12, kern: 1200, fill: solid(sc('tx1')), ...MN },
            },
            `a:lvl${i + 1}pPr`,
          ),
        ),
      ),
    )
  );
}

function notesSlideXml(s, paras, slideNumber) {
  const shapes = [
    phShape(s, {
      ph: { type: 'sldImg' },
      locks: { noGrp: 1, noRot: 1, noChangeAspect: 1 },
      paras: null,
    }),
    phShape(s, { ph: { type: 'body', idx: 1 }, paras }),
    phShape(s, {
      ph: { type: 'sldNum', sz: 'quarter', idx: 5 },
      paras: [para([{ fld: 'slidenum', t: String(slideNumber) }])],
    }),
  ];
  return (
    XML_DECL +
    el('p:notes', PML, cSld(s, { shapes }), el('p:clrMapOvr', null, el('a:masterClrMapping')))
  );
}

function coreXml(props) {
  const W3 = { 'xsi:type': 'dcterms:W3CDTF' };
  return (
    XML_DECL +
    el(
      'cp:coreProperties',
      {
        'xmlns:cp': 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties',
        'xmlns:dc': 'http://purl.org/dc/elements/1.1/',
        'xmlns:dcterms': 'http://purl.org/dc/terms/',
        'xmlns:dcmitype': 'http://purl.org/dc/dcmitype/',
        'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
      },
      el('dc:title', null, escText(props.title)),
      props.subject ? el('dc:subject', null, escText(props.subject)) : null,
      el('dc:creator', null, escText(props.author ?? 'Usual Office corpus')),
      props.keywords ? el('cp:keywords', null, escText(props.keywords)) : null,
      props.description ? el('dc:description', null, escText(props.description)) : null,
      el('cp:lastModifiedBy', null, escText(props.author ?? 'Usual Office corpus')),
      el('cp:revision', null, '1'),
      el('dcterms:created', W3, '2026-12-09T10:30:00Z'),
      el('dcterms:modified', W3, '2026-12-09T10:30:00Z'),
      props.category ? el('cp:category', null, escText(props.category)) : null,
      props.language ? el('dc:language', null, escText(props.language)) : null,
    )
  );
}

function appXml(stats) {
  const v = (name, value) => el(name, null, String(value));
  return (
    XML_DECL +
    el(
      'Properties',
      {
        xmlns: 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties',
        'xmlns:vt': 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes',
      },
      v('TotalTime', 0),
      v('Application', 'Usual Office corpus (make.mjs)'),
      v('PresentationFormat', 'Widescreen'),
      v('Slides', stats.slides),
      v('Notes', stats.notes),
      v('HiddenSlides', stats.hidden),
      v('MMClips', stats.clips),
      v('ScaleCrop', 'false'),
      v('LinksUpToDate', 'false'),
      v('SharedDoc', 'false'),
      v('HyperlinksChanged', 'false'),
      v('AppVersion', '16.0000'),
    )
  );
}

// ---------------------------------------------------------------------------------------------
// Embedded fonts (SLIDES-MODEL-016)

/** Where a TrueType font's table starts. */
function fontTable(ttf, tag) {
  for (let i = 0; i < ttf.readUInt16BE(4); i++) {
    const at = 12 + 16 * i;
    if (ttf.toString('latin1', at, at + 4) === tag) return ttf.readUInt32BE(at + 8);
  }
  throw new Error(`the font has no ${tag} table`);
}

/**
 * A TrueType font as PowerPoint embeds it in `ppt/fonts/fontN.fntdata`: Embedded OpenType,
 * version 0x00020001, not compressed, its font data XOR-ed with 0x50 (`TTEMBED_XORENCRYPTDATA`).
 */
function eot(ttf, family) {
  const os2 = fontTable(ttf, 'OS/2');
  const fixed = Buffer.alloc(82);
  fixed.writeUInt32LE(0x00020001, 8);
  fixed.writeUInt32LE(0x10000000, 12);
  ttf.copy(fixed, 16, os2 + 32, os2 + 42);
  fixed.writeUInt8(1, 26);
  fixed.writeUInt8(ttf.readUInt16BE(os2 + 62) & 1, 27);
  fixed.writeUInt32LE(ttf.readUInt16BE(os2 + 4), 28);
  fixed.writeUInt16LE(ttf.readUInt16BE(os2 + 8), 32);
  fixed.writeUInt16LE(0x504c, 34);
  for (let i = 0; i < 4; i++) fixed.writeUInt32LE(ttf.readUInt32BE(os2 + 42 + 4 * i), 36 + 4 * i);
  for (let i = 0; i < 2; i++) fixed.writeUInt32LE(ttf.readUInt32BE(os2 + 78 + 4 * i), 52 + 4 * i);
  fixed.writeUInt32LE(ttf.readUInt32BE(fontTable(ttf, 'head') + 8), 60);
  const names = [family, 'Regular', 'Version 4.001', `${family} Regular`, ''].map((name, i) => {
    const text = Buffer.from(name, 'utf16le');
    const head = Buffer.alloc(i ? 4 : 2);
    head.writeUInt16LE(text.length, i ? 2 : 0);
    return Buffer.concat([head, text]);
  });
  const data = Buffer.from(ttf.map((b) => b ^ 0x50));
  const out = Buffer.concat([fixed, ...names, data]);
  out.writeUInt32LE(out.length, 0);
  out.writeUInt32LE(data.length, 4);
  return out;
}

/** Inter's Regular renamed "Usual Embed Test" (SIL Open Font License, `fonts/OFL.txt`): a family
 * no device has, so text drawn in it shows the embedded font was read. */
const EMBED_TEST = readFileSync(
  fileURLToPath(new URL('fonts/UsualEmbedTest-Regular.ttf', import.meta.url)),
);

// ---------------------------------------------------------------------------------------------
// A deck

/**
 * Builds one .pptx. `spec.slides` are functions (part) → { layout, shapes, name, hidden,
 * showMasterSp, bg, clrMapOvr, transition, timing, notes: [paragraph], comments }. Deck options:
 * title and other core properties, firstSlideNum, showSpecialPlsOnTitleSld, sections
 * [{ name, slides: [n] }], shows [{ name, slides: [n] }], showPr, master { shapes, hf },
 * layouts { type: { showMasterSp } }, authors [{ name, initials }].
 */
function buildDeck(file, spec) {
  const scale = spec.size
    ? (xml) =>
        xml
          .replace(
            /<a:off x="(\d+)" y="(\d+)"\/>/g,
            (_, x, y) =>
              `<a:off x="${Math.round((x * spec.size.cx) / SLIDE_W)}" y="${Math.round((y * spec.size.cy) / SLIDE_H)}"/>`,
          )
          .replace(
            /<a:ext cx="(\d+)" cy="(\d+)"\/>/g,
            (_, x, y) =>
              `<a:ext cx="${Math.round((x * spec.size.cx) / SLIDE_W)}" cy="${Math.round((y * spec.size.cy) / SLIDE_H)}"/>`,
          )
    : (xml) => xml;
  const pkg = new Package(file);
  const root = new Rels('');
  root.add(RT.officeDocument, 'ppt/presentation.xml');
  root.add(RT.core, 'docProps/core.xml');
  root.add(RT.extended, 'docProps/app.xml');
  const pres = new Part(pkg, 'ppt/presentation.xml');
  const master = new Part(pkg, 'ppt/slideMasters/slideMaster1.xml');
  const masterRid = pres.rels.add(RT.slideMaster, master.name);

  const layoutRids = LAYOUTS.map((layout, i) => {
    const part = new Part(pkg, `ppt/slideLayouts/slideLayout${i + 1}.xml`);
    part.rels.add(RT.slideMaster, master.name);
    pkg.add(part.name, scale(layoutXml(part, layout, spec.layouts?.[layout.type])), CT.slideLayout);
    pkg.addRels(part.rels);
    return master.rels.add(RT.slideLayout, part.name);
  });
  master.rels.add(RT.theme, 'ppt/theme/theme1.xml');
  pkg.add(master.name, scale(masterXml(master, layoutRids, spec.master)), CT.slideMaster);
  pkg.addRels(master.rels);

  const first = spec.firstSlideNum ?? 1;
  const slideRids = [];
  const authors = (spec.authors ?? []).map((a) => ({ ...a, last: 0 }));
  const stats = { slides: spec.slides.length, notes: 0, hidden: 0, clips: 0 };
  const tableStyles = new Set();
  spec.slides.forEach((make, i) => {
    const part = new Part(pkg, `ppt/slides/slide${i + 1}.xml`, { number: first + i, parent: true });
    const sl = make(part);
    if (LAYOUT_INDEX[sl.layout] === undefined)
      throw new Error(`${file}: unknown layout ${sl.layout}`);
    part.rels.setReserved(
      RT.slideLayout,
      `ppt/slideLayouts/slideLayout${LAYOUT_INDEX[sl.layout] + 1}.xml`,
    );
    if (sl.notes) {
      stats.notes++;
      const notes = new Part(pkg, `ppt/notesSlides/notesSlide${stats.notes}.xml`);
      notes.rels.add(RT.notesMaster, 'ppt/notesMasters/notesMaster1.xml');
      notes.rels.add(RT.slide, part.name);
      pkg.add(notes.name, notesSlideXml(notes, sl.notes, first + i), CT.notesSlide);
      pkg.addRels(notes.rels);
      part.rels.add(RT.notesSlide, notes.name);
    }
    if (sl.comments) {
      const name = `ppt/comments/comment${i + 1}.xml`;
      const list = sl.comments.map((c) => {
        const author = authors[c.author];
        author.last++;
        return el(
          'p:cm',
          { authorId: c.author + 1, dt: c.dt, idx: author.last },
          el('p:pos', { x: c.x, y: c.y }),
          el('p:text', null, escText(c.text)),
        );
      });
      pkg.add(name, XML_DECL + el('p:cmLst', PML, list), CT.comments);
      part.rels.add(RT.comments, name);
    }
    if (sl.hidden) stats.hidden++;
    stats.clips += sl.clips ?? 0;
    const xml =
      XML_DECL +
      el(
        'p:sld',
        { ...PML, showMasterSp: sl.showMasterSp, show: sl.hidden ? 0 : undefined },
        cSld(part, { name: sl.name, bg: sl.bg, shapes: sl.shapes }),
        el('p:clrMapOvr', null, sl.clrMapOvr ?? el('a:masterClrMapping')),
        sl.transition,
        sl.timing,
      );
    for (const m of xml.matchAll(/<a:tableStyleId>([^<]+)</g)) tableStyles.add(m[1]);
    pkg.add(part.name, xml, CT.slide);
    pkg.addRels(part.rels);
    slideRids.push(pres.rels.add(RT.slide, part.name));
  });

  let notesMasterRid = null;
  if (stats.notes) {
    const nm = new Part(pkg, 'ppt/notesMasters/notesMaster1.xml');
    nm.rels.add(RT.theme, 'ppt/theme/theme2.xml');
    pkg.add(nm.name, notesMasterXml(nm), CT.notesMaster);
    pkg.addRels(nm.rels);
    pkg.add('ppt/theme/theme2.xml', themeXml(), CT.theme);
    notesMasterRid = pres.rels.add(RT.notesMaster, nm.name);
  }
  pres.rels.add(RT.presProps, 'ppt/presProps.xml');
  pres.rels.add(RT.viewProps, 'ppt/viewProps.xml');
  pres.rels.add(RT.theme, 'ppt/theme/theme1.xml');
  pres.rels.add(RT.tableStyles, 'ppt/tableStyles.xml');
  if (authors.length) {
    pres.rels.add(RT.commentAuthors, 'ppt/commentAuthors.xml');
    pkg.add(
      'ppt/commentAuthors.xml',
      XML_DECL +
        el(
          'p:cmAuthorLst',
          PML,
          authors.map((a, i) =>
            el('p:cmAuthor', {
              id: i + 1,
              name: a.name,
              initials: a.initials,
              lastIdx: a.last,
              clrIdx: i,
            }),
          ),
        ),
      CT.commentAuthors,
    );
  }

  const presentation =
    XML_DECL +
    el(
      'p:presentation',
      {
        ...PML,
        firstSlideNum: spec.firstSlideNum,
        showSpecialPlsOnTitleSld: spec.showSpecialPlsOnTitleSld,
        embedTrueTypeFonts: spec.fonts ? 1 : undefined,
        saveSubsetFonts: 1,
      },
      el('p:sldMasterIdLst', null, el('p:sldMasterId', { id: 2147483648, 'r:id': masterRid })),
      notesMasterRid
        ? el('p:notesMasterIdLst', null, el('p:notesMasterId', { 'r:id': notesMasterRid }))
        : null,
      el(
        'p:sldIdLst',
        null,
        slideRids.map((rid, i) => el('p:sldId', { id: 256 + i, 'r:id': rid })),
      ),
      el('p:sldSz', spec.size ?? { cx: SLIDE_W, cy: SLIDE_H }),
      el('p:notesSz', { cx: 6858000, cy: 9144000 }),
      spec.fonts
        ? el(
            'p:embeddedFontLst',
            null,
            spec.fonts.map((f, i) => {
              const name = `ppt/fonts/font${i + 1}.fntdata`;
              pkg.add(name, eot(f.ttf, f.typeface));
              return el(
                'p:embeddedFont',
                null,
                el('p:font', {
                  typeface: f.typeface,
                  panose: f.ttf
                    .subarray(fontTable(f.ttf, 'OS/2') + 32, fontTable(f.ttf, 'OS/2') + 42)
                    .toString('hex')
                    .toUpperCase(),
                  pitchFamily: 34,
                  charset: 0,
                }),
                el('p:regular', { 'r:id': pres.rels.add(RT.font, name) }),
              );
            }),
          )
        : null,
      spec.shows
        ? el(
            'p:custShowLst',
            null,
            spec.shows.map((show, i) =>
              el(
                'p:custShow',
                { name: show.name, id: i },
                el(
                  'p:sldLst',
                  null,
                  show.slides.map((n) => el('p:sld', { 'r:id': slideRids[n - 1] })),
                ),
              ),
            ),
          )
        : null,
      plainTextLevels('p:defaultTextStyle'),
      el(
        'p:extLst',
        null,
        spec.presentationExt,
        spec.sections
          ? el(
              'p:ext',
              { uri: '{521415D9-36F7-43E2-AB2F-B90AF26B5E84}' },
              el(
                'p14:sectionLst',
                { 'xmlns:p14': NS.p14 },
                spec.sections.map((section) =>
                  el(
                    'p14:section',
                    { name: section.name, id: pres.guid(`section ${section.name}`) },
                    el(
                      'p14:sldIdLst',
                      null,
                      section.slides.map((n) => el('p14:sldId', { id: 255 + n })),
                    ),
                  ),
                ),
              ),
            )
          : null,
        el(
          'p:ext',
          { uri: '{EFAFB233-063F-42B5-8137-9DF3F51BA10A}' },
          el('p15:sldGuideLst', { 'xmlns:p15': NS.p15 }),
        ),
      ),
    );
  pkg.add(pres.name, presentation, spec.mainType ?? CT.presentation);
  if (spec.extra) spec.extra(pres);
  pkg.addRels(pres.rels);
  pkg.add('ppt/presProps.xml', presPropsXml(spec.showPr), CT.presProps);
  pkg.add('ppt/viewProps.xml', viewPropsXml(), CT.viewProps);
  pkg.add('ppt/theme/theme1.xml', themeXml(), CT.theme);
  pkg.add('ppt/tableStyles.xml', tableStylesXml(tableStyles), CT.tableStyles);
  pkg.add('docProps/core.xml', coreXml(spec), CT.core);
  pkg.add('docProps/app.xml', appXml(stats), CT.extended);
  pkg.parts = new Map([[root.name, Buffer.from(root.xml(), 'utf8')], ...pkg.parts]);
  return pkg.bytes();
}

// ---------------------------------------------------------------------------------------------
// Pictures and media made here

const rgbOf = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, t))));

/** A small landscape, 240 × 160, with a red marker in its top-left corner. */
const PICTURE = png(240, 160, (x, y) => {
  if (x < 24 && y < 24) return [...rgbOf(PALETTE.accent6), 255];
  if (y > 128 + 10 * Math.sin(x / 15 + 1)) return [...rgbOf('2C6E4E'), 255];
  if (y > 108 + 14 * Math.sin(x / 22)) return [...rgbOf(PALETTE.accent3), 255];
  if ((x - 180) ** 2 + (y - 45) ** 2 < 22 ** 2) return [...rgbOf(PALETTE.accent5), 255];
  return [...mix(rgbOf(PALETTE.accent1), rgbOf(PALETTE.lt2), y / 120), 255];
});
const PICTURE_SIZE = { w: 240, h: 160 };

/** A diamond on transparency, for a picture bullet. */
const BULLET = png(32, 32, (x, y) =>
  Math.abs(x - 15.5) + Math.abs(y - 15.5) < 14 ? [...rgbOf(PALETTE.accent2), 255] : [0, 0, 0, 0],
);

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">' +
    `<rect x="8" y="8" width="80" height="80" rx="12" fill="#${PALETTE.accent1}"/>` +
    `<circle cx="48" cy="48" r="24" fill="#${PALETTE.accent5}"/>` +
    `<path d="M28 70 L48 30 L68 70 Z" fill="#${PALETTE.accent6}"/>` +
    '</svg>\n',
  'utf8',
);

/** The SVG drawn as a PNG, its fallback. */
const SVG_FALLBACK = png(96, 96, (px, py) => {
  const x = px + 0.5;
  const y = py + 0.5;
  const inTriangle = y <= 70 && y >= 30 && Math.abs(x - 48) <= (y - 30) / 2;
  if (inTriangle) return [...rgbOf(PALETTE.accent6), 255];
  if ((x - 48) ** 2 + (y - 48) ** 2 <= 24 ** 2) return [...rgbOf(PALETTE.accent5), 255];
  const dx = Math.max(20 - x, 0, x - 76);
  const dy = Math.max(20 - y, 0, y - 76);
  if (x >= 8 && x <= 88 && y >= 8 && y <= 88 && dx * dx + dy * dy <= 144)
    return [...rgbOf(PALETTE.accent1), 255];
  return [0, 0, 0, 0];
});

const VIDEO_SIZE = { w: 48, h: 32, frames: 10, fps: 10 };
const videoPixel = (f, x) => {
  const base = mix(rgbOf(PALETTE.accent1), rgbOf(PALETTE.accent3), f / (VIDEO_SIZE.frames - 1));
  return x >= 4 + f * 4 && x < 8 + f * 4 ? [240, 240, 240] : base;
};
const VIDEO = mp4(VIDEO_SIZE.w, VIDEO_SIZE.h, VIDEO_SIZE.frames, VIDEO_SIZE.fps, videoPixel);
const POSTER = png(VIDEO_SIZE.w, VIDEO_SIZE.h, (x, y) => [...videoPixel(0, x, y), 255]);

// ---------------------------------------------------------------------------------------------
// The corpus

const LOREM =
  'Slides are drawn from a display list, so every frame is the same for the same time. ' +
  'This sentence runs on so that wrapping, justification and spacing can be seen.';

function file01() {
  return buildDeck('01-minimal.pptx', {
    title: 'Corpus: minimal',
    slides: [(s) => ({ layout: 'title', shapes: placeholders(s, 'title') })],
  });
}

const threeLevels = (prefix) =>
  ['First level', 'Second level', 'Third level'].map((t, i) =>
    para(`${prefix}: ${t}`, i ? { lvl: i } : null),
  );

function file02() {
  const fill = {
    title: ['Title Slide', 'Subtitle text on the Title Slide layout'],
    obj: ['Title and Content', threeLevels('Content')],
    secHead: ['Section Header', 'Text under the section title'],
    twoObj: ['Two Content', threeLevels('Left'), threeLevels('Right')],
    twoTxTwoObj: [
      'Comparison',
      'Left heading',
      threeLevels('Left'),
      'Right heading',
      threeLevels('Right'),
    ],
    titleOnly: ['Title Only'],
    blank: [],
    objTx: ['Content with Caption', threeLevels('Content'), 'Caption text beside the content'],
    picTx: ['Picture with Caption', null, 'Caption text under the title'],
    vertTx: ['Title and Vertical Text', threeLevels('Vertical')],
    vertTitleAndTx: ['Vertical Title and Text', threeLevels('Vertical')],
  };
  return buildDeck('02-layouts.pptx', {
    title: 'Corpus: the eleven layouts',
    slides: LAYOUTS.map((layout) => (s) => {
      const contents = [...fill[layout.type]];
      if (layout.type === 'picTx') {
        // PowerPoint crops a picture to fill its placeholder: 6172200 × 4873625 EMU.
        const keep = 6172200 / 4873625 / (PICTURE_SIZE.w / PICTURE_SIZE.h);
        const side = Math.round(((1 - keep) / 2) * 100000);
        contents[1] = { pic: s.image(PICTURE), srcRect: { l: side, r: side } };
      }
      const footers =
        layout.type === 'blank' ? { dt: 'datetime1', ftr: 'Blank layout', sldNum: true } : null;
      return { layout: layout.type, shapes: placeholders(s, layout.type, contents, footers) };
    }),
  });
}

function file03() {
  const perSlide = 32;
  const slides = [];
  for (let start = 0; start < PRESET_SHAPES.length; start += perSlide) {
    const names = PRESET_SHAPES.slice(start, start + perSlide);
    const end = start + names.length;
    slides.push((s) =>
      titled(s, `Preset geometries ${start + 1}–${end} of ${PRESET_SHAPES.length}`, () =>
        grid(
          s,
          names,
          { cols: 8, rows: 4, w: E(1.1), h: E(0.85), labelH: E(0.2) },
          (box, geom) => sp(s, { ...box, geom, name: `${geom}` }),
          (geom) => geom,
        ),
      ),
    );
  }
  const adjusted = [
    ['roundRect', { adj: 50000 }],
    ['rightArrow', { adj1: 25000, adj2: 80000 }],
    ['star5', { adj: 40000, hf: 105146, vf: 110557 }],
    ['wedgeRoundRectCallout', { adj1: 40000, adj2: -110000, adj3: 30000 }],
  ];
  slides.push((s) =>
    titled(s, 'Adjust values: defaults above, set values below', () =>
      grid(
        s,
        [...adjusted.map(([geom]) => [geom, null]), ...adjusted],
        { cols: 4, rows: 2, top: E(1.3), w: E(2.2), h: E(1.6), labelH: E(0.4) },
        (box, [geom, av]) => sp(s, { ...box, geom, av: av ?? undefined, name: geom }),
        ([geom, av]) =>
          av
            ? `${geom} ${Object.entries(av)
                .map(([k, v]) => `${k}=${v}`)
                .join(' ')}`
            : `${geom} (defaults)`,
      ),
    ),
  );
  slides.push((s) =>
    titled(s, 'Custom geometry', () => {
      const pt = (x, y) => el('a:pt', { x, y });
      const freeform = el(
        'a:custGeom',
        null,
        el('a:avLst'),
        el('a:gdLst'),
        el('a:ahLst'),
        el('a:cxnLst'),
        el('a:rect', { l: 'l', t: 't', r: 'r', b: 'b' }),
        el(
          'a:pathLst',
          null,
          el(
            'a:path',
            { w: 2000, h: 1000 },
            el('a:moveTo', null, pt(0, 1000)),
            el('a:lnTo', null, pt(400, 200)),
            el('a:cubicBezTo', null, pt(700, -100), pt(1000, 500), pt(1200, 300)),
            el('a:quadBezTo', null, pt(1500, 0), pt(1750, 400)),
            el('a:arcTo', { wR: 125, hR: 150, stAng: deg(180), swAng: deg(-180) }),
            el('a:lnTo', null, pt(2000, 1000)),
            el('a:close'),
          ),
          el(
            'a:path',
            { w: 2000, h: 1000, fill: 'darken', stroke: 0 },
            el('a:moveTo', null, pt(300, 1000)),
            el('a:lnTo', null, pt(600, 700)),
            el('a:lnTo', null, pt(900, 1000)),
            el('a:close'),
          ),
          el(
            'a:path',
            { w: 2000, h: 1000, fill: 'none' },
            el('a:moveTo', null, pt(1100, 900)),
            el('a:lnTo', null, pt(1900, 650)),
          ),
        ),
      );
      return [
        sp(s, { name: 'Freeform 1', custGeom: freeform, x: E(1), y: E(1.6), w: E(6), h: E(3) }),
        label(
          s,
          { x: E(1), y: E(4.8), w: E(6), h: E(0.3) },
          'moveTo, lnTo, cubicBezTo, quadBezTo, arcTo, close; darken and none paths',
          11,
        ),
      ];
    }),
  );
  return buildDeck('03-preset-shapes.pptx', { title: 'Corpus: preset geometries', slides });
}

function file04() {
  const line = (w = 12700) =>
    ln({ w, fill: solid(sc('tx1', ['lumMod', 65000], ['lumOff', 35000])) });
  const solids = [
    ['srgbClr 2F6FB0', '2F6FB0'],
    ['accent1', sc('accent1')],
    ['accent2', sc('accent2')],
    ['accent3', sc('accent3')],
    ['accent4', sc('accent4')],
    ['accent5', sc('accent5')],
    ['accent6', sc('accent6')],
    ['accent1 alpha 50%', sc('accent1', ['alpha', 50000])],
    ['accent1 lumMod 75%', sc('accent1', ['lumMod', 75000])],
    ['accent1 lumMod 50%', sc('accent1', ['lumMod', 50000])],
    ['accent2 lumMod 60% lumOff 40%', sc('accent2', ['lumMod', 60000], ['lumOff', 40000])],
    ['accent2 lumMod 20% lumOff 80%', sc('accent2', ['lumMod', 20000], ['lumOff', 80000])],
    ['accent3 tint 50%', sc('accent3', ['tint', 50000])],
    ['accent3 shade 50%', sc('accent3', ['shade', 50000])],
    ['tx1 lumMod 65% lumOff 35%', sc('tx1', ['lumMod', 65000], ['lumOff', 35000])],
    ['bg1 lumMod 85%', sc('bg1', ['lumMod', 85000])],
    ['tx2', sc('tx2')],
    ['bg2', sc('bg2')],
    ['prstClr cornflowerBlue', prst('cornflowerBlue')],
    [
      'sysClr windowText',
      {
        sys: 'windowText',
        last: '000000',
        mods: [
          ['lumMod', 50000],
          ['lumOff', 50000],
        ],
      },
    ],
    ['hslClr 120° 60% 50%', { hsl: [deg(120), 60000, 50000] }],
    ['scrgbClr 50% 10% 70%', { scrgb: [50000, 10000, 70000] }],
    ['accent5 hueOff satMod', sc('accent5', ['hueOff', deg(40)], ['satMod', 150000])],
    ['accent6 alpha 25% gray', sc('accent6', ['alpha', 25000], ['gray'])],
  ];
  const matrixColumns = [
    'bg1',
    'tx1',
    'bg2',
    'tx2',
    'accent1',
    'accent2',
    'accent3',
    'accent4',
    'accent5',
    'accent6',
  ];
  const lighterDarker = [
    [],
    [
      ['lumMod', 20000],
      ['lumOff', 80000],
    ],
    [
      ['lumMod', 40000],
      ['lumOff', 60000],
    ],
    [
      ['lumMod', 60000],
      ['lumOff', 40000],
    ],
    [['lumMod', 75000]],
    [['lumMod', 50000]],
  ];
  const matrixMods = {
    bg1: [
      [],
      [['lumMod', 95000]],
      [['lumMod', 85000]],
      [['lumMod', 75000]],
      [['lumMod', 65000]],
      [['lumMod', 50000]],
    ],
    tx1: [
      [],
      [
        ['lumMod', 50000],
        ['lumOff', 50000],
      ],
      [
        ['lumMod', 65000],
        ['lumOff', 35000],
      ],
      [
        ['lumMod', 75000],
        ['lumOff', 25000],
      ],
      [
        ['lumMod', 85000],
        ['lumOff', 15000],
      ],
      [
        ['lumMod', 95000],
        ['lumOff', 5000],
      ],
    ],
    bg2: [
      [],
      [['lumMod', 90000]],
      [['lumMod', 75000]],
      [['lumMod', 50000]],
      [['lumMod', 25000]],
      [['lumMod', 10000]],
    ],
  };
  const gradients = [
    [
      'linear 0°',
      grad(
        [
          [0, sc('accent1')],
          [100000, sc('accent2')],
        ],
        { lin: 0 },
      ),
    ],
    [
      'linear 45° scaled',
      grad(
        [
          [0, sc('accent1')],
          [100000, sc('accent2')],
        ],
        { lin: 45, scaled: 1 },
      ),
    ],
    [
      'linear 90°',
      grad(
        [
          [0, sc('accent3')],
          [100000, sc('accent3', ['lumMod', 50000])],
        ],
        { lin: 90 },
      ),
    ],
    [
      'four stops',
      grad(
        [
          [0, sc('accent1')],
          [33000, sc('accent3')],
          [66000, sc('accent5')],
          [100000, sc('accent6')],
        ],
        { lin: 0 },
      ),
    ],
    [
      'stops with alpha',
      grad(
        [
          [0, sc('accent4')],
          [100000, sc('accent4', ['alpha', 0])],
        ],
        { lin: 0 },
      ),
    ],
    [
      'path circle',
      grad(
        [
          [0, sc('bg1')],
          [100000, sc('accent1')],
        ],
        { path: 'circle' },
      ),
    ],
    [
      'path circle from corner',
      grad(
        [
          [0, sc('bg1')],
          [100000, sc('accent2')],
        ],
        { path: 'circle', to: { l: 0, t: 0, r: 100000, b: 100000 } },
      ),
    ],
    [
      'path rect',
      grad(
        [
          [0, sc('accent5', ['lumMod', 40000], ['lumOff', 60000])],
          [100000, sc('accent5')],
        ],
        { path: 'rect' },
      ),
    ],
    [
      'path shape',
      grad(
        [
          [0, sc('bg1')],
          [100000, sc('accent6')],
        ],
        { path: 'shape' },
      ),
      'star5',
    ],
    [
      'rotWithShape 0, rot 30°',
      grad(
        [
          [0, sc('accent1')],
          [100000, sc('accent3')],
        ],
        { lin: 0 },
        { rotWithShape: 0 },
      ),
    ],
    [
      'tileRect, flip xy',
      grad(
        [
          [0, sc('accent2')],
          [100000, sc('bg1')],
        ],
        { lin: 0 },
        { flip: 'xy', tile: { r: -100000 } },
      ),
    ],
    [
      'radial on ellipse',
      grad(
        [
          [0, sc('accent5')],
          [100000, sc('accent4')],
        ],
        { path: 'circle' },
      ),
      'ellipse',
    ],
  ];
  const arrowTypes = ['triangle', 'stealth', 'diamond', 'oval', 'arrow'];
  const sizes = ['sm', 'med', 'lg'].flatMap((w) => ['sm', 'med', 'lg'].map((len) => [w, len]));
  return buildDeck('04-fills-lines.pptx', {
    title: 'Corpus: fills and lines',
    slides: [
      (s) =>
        titled(s, 'Solid fills and colour models', () => [
          sp(s, {
            name: 'Backdrop',
            x: E(0.3),
            y: E(2.7),
            w: E(12.7),
            h: E(0.25),
            fill: solid(sc('tx1')),
            style: false,
          }),
          grid(
            s,
            solids,
            { cols: 6, rows: 4, w: E(1.6), h: E(1.0), labelH: E(0.35) },
            (box, [, c]) => sp(s, { ...box, fill: solid(c), ln: line(), style: false }),
            ([name]) => name,
          ),
        ]),
      (s) =>
        titled(s, 'Theme colours as the colour picker gives them (lumMod, lumOff)', () =>
          grid(
            s,
            [0, 1, 2, 3, 4, 5].flatMap((row) =>
              matrixColumns.map((col) => [col, (matrixMods[col] ?? lighterDarker)[row], row]),
            ),
            { cols: 10, rows: 6, w: E(0.9), h: E(0.55), labelH: E(0.2), labelSz: 8 },
            (box, [col, mods]) =>
              sp(s, { ...box, fill: solid(sc(col, ...mods)), ln: line(6350), style: false }),
            ([col, mods]) =>
              `${col} ${mods.map(([k, v]) => `${k.replace('lum', '')} ${v / 1000}`).join(' ')}`,
          ),
        ),
      (s) =>
        titled(s, 'Gradient fills', () =>
          grid(
            s,
            gradients,
            { cols: 4, rows: 3, w: E(2.4), h: E(1.4), labelH: E(0.25) },
            (box, [name, fill, geom]) =>
              sp(s, {
                ...box,
                geom: geom ?? 'rect',
                fill,
                rot: name.includes('rot 30') ? 30 : undefined,
                style: false,
                ln: line(),
              }),
            ([name]) => name,
          ),
        ),
      (s) =>
        titled(s, 'The 54 preset patterns', () =>
          grid(
            s,
            PRESET_PATTERNS,
            { cols: 9, rows: 6, w: E(1.2), h: E(0.6), labelH: E(0.2) },
            (box, name) =>
              sp(s, {
                ...box,
                fill: patt(name, sc('accent1'), sc('bg1')),
                ln: line(6350),
                style: false,
              }),
            (name) => name,
          ),
        ),
      (s) => {
        const picture = s.image(PICTURE);
        return titled(
          s,
          'Picture, tile, none, background and group fills',
          () => [
            sp(s, {
              name: 'Picture stretch',
              x: E(0.5),
              y: E(1.3),
              w: E(2.6),
              h: E(1.8),
              fill: blipFill('a:blipFill', picture, { dpi: 0, rotWithShape: 1 }),
              style: false,
            }),
            label(s, { x: E(0.5), y: E(3.15), w: E(2.6), h: E(0.25) }, 'blipFill stretch'),
            sp(s, {
              name: 'Picture in ellipse',
              geom: 'ellipse',
              x: E(3.5),
              y: E(1.3),
              w: E(2.6),
              h: E(1.8),
              fill: blipFill('a:blipFill', picture, {
                dpi: 0,
                rotWithShape: 1,
                srcRect: { l: 10000, t: 10000, r: 10000, b: 10000 },
              }),
              style: false,
            }),
            label(s, { x: E(3.5), y: E(3.15), w: E(2.6), h: E(0.25) }, 'blipFill srcRect, ellipse'),
            sp(s, {
              name: 'Picture tile',
              x: E(6.5),
              y: E(1.3),
              w: E(2.6),
              h: E(1.8),
              fill: blipFill('a:blipFill', picture, {
                dpi: 0,
                rotWithShape: 1,
                tile: { tx: 0, ty: 0, sx: 40000, sy: 40000, flip: 'xy', algn: 'tl' },
              }),
              style: false,
            }),
            label(
              s,
              { x: E(6.5), y: E(3.15), w: E(2.6), h: E(0.25) },
              'blipFill tile 40%, flip xy',
            ),
            sp(s, {
              name: 'Picture stretch inset',
              x: E(9.5),
              y: E(1.3),
              w: E(2.6),
              h: E(1.8),
              fill: blipFill('a:blipFill', picture, {
                dpi: 0,
                rotWithShape: 1,
                fillRect: { l: 10000, t: 20000, r: 10000, b: 20000 },
              }),
              ln: line(),
              style: false,
            }),
            label(s, { x: E(9.5), y: E(3.15), w: E(2.6), h: E(0.25) }, 'stretch fillRect insets'),
            sp(s, {
              name: 'No fill',
              x: E(0.5),
              y: E(3.9),
              w: E(2.6),
              h: E(1.8),
              fill: noFill(),
              ln: ln({ w: 38100, fill: solid(sc('accent1')) }),
              style: false,
            }),
            label(s, { x: E(0.5), y: E(5.75), w: E(2.6), h: E(0.25) }, 'noFill'),
            sp(s, {
              name: 'Behind',
              geom: 'ellipse',
              x: E(3.3),
              y: E(3.7),
              w: E(1.6),
              h: E(1.6),
              fill: solid(sc('accent6')),
              style: false,
            }),
            sp(s, {
              name: 'Background fill',
              useBgFill: 1,
              x: E(3.5),
              y: E(3.9),
              w: E(2.6),
              h: E(1.8),
              ln: line(),
              style: false,
            }),
            label(s, { x: E(3.5), y: E(5.75), w: E(2.6), h: E(0.25) }, 'useBgFill over an ellipse'),
            grpSp(
              s,
              {
                name: 'Group with fill',
                x: E(6.5),
                y: E(3.9),
                w: E(5.6),
                h: E(1.8),
                ch: { x: E(6.5), y: E(3.9), w: E(5.6), h: E(1.8) },
                fill: solid(sc('accent4')),
              },
              () => [
                sp(s, {
                  name: 'Group fill child 1',
                  x: E(6.5),
                  y: E(3.9),
                  w: E(2.6),
                  h: E(1.8),
                  fill: el('a:grpFill'),
                  ln: line(),
                  style: false,
                }),
                sp(s, {
                  name: 'Group fill child 2',
                  geom: 'ellipse',
                  x: E(9.5),
                  y: E(3.9),
                  w: E(2.6),
                  h: E(1.8),
                  fill: el('a:grpFill'),
                  ln: line(),
                  style: false,
                }),
              ],
            ),
            label(s, { x: E(6.5), y: E(5.75), w: E(5.6), h: E(0.25) }, 'grpFill from the group'),
          ],
          {
            bg: el(
              'p:bg',
              null,
              el(
                'p:bgPr',
                null,
                grad(
                  [
                    [0, sc('accent1', ['lumMod', 20000], ['lumOff', 80000])],
                    [100000, sc('accent5', ['lumMod', 40000], ['lumOff', 60000])],
                  ],
                  { lin: 45 },
                ),
                effectLst(),
              ),
            ),
          },
        );
      },
      (s) =>
        titled(s, 'The 11 preset dashes and the compound lines', () => [
          PRESET_DASHES.map((dash, i) => [
            label(s, { x: E(0.4), y: E(1.2 + i * 0.5), w: E(2), h: E(0.25) }, dash, 11),
            cxnSp(s, {
              geom: 'line',
              name: `Dash ${dash}`,
              x: E(2.6),
              y: E(1.33 + i * 0.5),
              w: E(4),
              h: 0,
              ln: ln({ w: 38100, fill: solid(sc('tx1')), dash }),
            }),
          ]),
          ['sng', 'dbl', 'thickThin', 'thinThick', 'tri'].map((cmpd, i) => [
            label(s, { x: E(7.2), y: E(1.2 + i * 0.7), w: E(1.6), h: E(0.25) }, `cmpd ${cmpd}`, 11),
            cxnSp(s, {
              geom: 'line',
              name: `Compound ${cmpd}`,
              x: E(8.9),
              y: E(1.33 + i * 0.7),
              w: E(3.8),
              h: 0,
              ln: ln({ w: 114300, cmpd, fill: solid(sc('accent1')) }),
            }),
          ]),
          label(s, { x: E(7.2), y: E(4.8), w: E(1.6), h: E(0.25) }, 'custDash', 11),
          cxnSp(s, {
            geom: 'line',
            name: 'Custom dash',
            x: E(8.9),
            y: E(4.93),
            w: E(3.8),
            h: 0,
            ln: ln({
              w: 38100,
              fill: solid(sc('accent2')),
              custDash: [
                [400000, 100000],
                [100000, 100000],
              ],
            }),
          }),
        ]),
      (s) =>
        titled(s, 'Caps, joins, line fills and alignment', () => [
          ['flat', 'rnd', 'sq'].map((cap, i) => [
            label(s, { x: E(0.4), y: E(1.3 + i * 0.8), w: E(1.6), h: E(0.25) }, `cap ${cap}`, 11),
            cxnSp(s, {
              geom: 'line',
              name: `Cap ${cap}`,
              x: E(2.3),
              y: E(1.42 + i * 0.8),
              w: E(3),
              h: 0,
              ln: ln({ w: 190500, cap, fill: solid(sc('accent3')) }),
            }),
          ]),
          ['round', 'bevel', 'miter'].map((join, i) => [
            sp(s, {
              name: `Join ${join}`,
              geom: 'triangle',
              x: E(6 + i * 2.4),
              y: E(1.3),
              w: E(1.6),
              h: E(1.6),
              fill: noFill(),
              ln: ln({ w: 152400, join, fill: solid(sc('accent1')) }),
              style: false,
            }),
            label(s, { x: E(5.8 + i * 2.4), y: E(3.05), w: E(2), h: E(0.25) }, `join ${join}`, 11),
          ]),
          cxnSp(s, {
            geom: 'line',
            name: 'Gradient line',
            x: E(0.6),
            y: E(4.4),
            w: E(4.6),
            h: 0,
            ln: ln({
              w: 76200,
              fill: grad(
                [
                  [0, sc('accent1')],
                  [100000, sc('accent6')],
                ],
                { lin: 0 },
                { rotWithShape: undefined },
              ),
            }),
          }),
          label(s, { x: E(0.6), y: E(4.6), w: E(4.6), h: E(0.25) }, 'gradient line', 11),
          cxnSp(s, {
            geom: 'line',
            name: 'Pattern line',
            x: E(0.6),
            y: E(5.3),
            w: E(4.6),
            h: 0,
            ln: ln({ w: 76200, fill: patt('dkDnDiag', sc('accent2'), sc('bg1')) }),
          }),
          label(s, { x: E(0.6), y: E(5.5), w: E(4.6), h: E(0.25) }, 'pattern line', 11),
          sp(s, {
            name: 'Line inset',
            x: E(6),
            y: E(4),
            w: E(2.4),
            h: E(1.4),
            fill: solid(sc('lt2')),
            ln: ln({ w: 76200, algn: 'in', fill: solid(sc('accent4')) }),
            style: false,
          }),
          label(s, { x: E(6), y: E(5.5), w: E(2.4), h: E(0.25) }, 'algn in', 11),
          sp(s, {
            name: 'Line centre',
            x: E(9),
            y: E(4),
            w: E(2.4),
            h: E(1.4),
            fill: solid(sc('lt2')),
            ln: ln({ w: 76200, algn: 'ctr', fill: solid(sc('accent4')) }),
            style: false,
          }),
          label(s, { x: E(9), y: E(5.5), w: E(2.4), h: E(0.25) }, 'algn ctr', 11),
        ]),
      (s) =>
        titled(s, 'Arrowheads: each type with each width and length, at both ends', () => [
          arrowTypes.map((type, c) =>
            label(s, { x: E(1.6 + c * 2.3), y: E(1.0), w: E(2), h: E(0.25) }, type, 11),
          ),
          sizes.map(([w, len], r) => [
            label(
              s,
              { x: E(0.2), y: E(1.35 + r * 0.6), w: E(1.3), h: E(0.25) },
              `w=${w} len=${len}`,
              9,
            ),
            arrowTypes.map((type, c) =>
              cxnSp(s, {
                geom: 'straightConnector1',
                name: `Arrow ${type} ${w} ${len}`,
                x: E(1.7 + c * 2.3),
                y: E(1.47 + r * 0.6),
                w: E(1.8),
                h: 0,
                ln: ln({
                  w: 19050,
                  fill: solid(sc('tx1')),
                  head: { type, w, len },
                  tail: { type, w, len },
                }),
              }),
            ),
          ]),
        ]),
    ],
  });
}

const textAt = (s, x, y, w, h, paras, body = {}) =>
  textBox(s, {
    x: E(x),
    y: E(y),
    w: E(w),
    h: E(h),
    paras,
    body: { wrap: 'square', rtlCol: 0, ...body },
  });

function file05() {
  const framed = (s, name, x, y, w, h, paras, body) =>
    sp(s, {
      name,
      x: E(x),
      y: E(y),
      w: E(w),
      h: E(h),
      fill: solid(sc('lt2')),
      ln: ln({ w: 9525, fill: solid(sc('accent1')) }),
      style: false,
      paras,
      body: { rtlCol: 0, ...body },
    });
  const tx = { fill: solid(sc('tx1')) };
  return buildDeck('05-text.pptx', {
    title: 'Corpus: text',
    slides: [
      (s) =>
        titled(s, 'Fonts, sizes, bold and italic', () =>
          textAt(s, 0.5, 1.1, 12.3, 5.8, [
            para([{ t: '+mj-lt, the theme’s heading font', sz: 24, ...MJ }]),
            para([{ t: '+mn-lt, the theme’s body font', sz: 24, ...MN }]),
            para([{ t: 'Arial', sz: 24, latin: 'Arial' }]),
            para([{ t: 'Times New Roman', sz: 24, latin: 'Times New Roman' }]),
            para([{ t: 'Courier New', sz: 24, latin: 'Courier New' }]),
            para([
              {
                t: 'Cambria with panose',
                sz: 24,
                latin: {
                  typeface: 'Cambria',
                  panose: '02040503050406030204',
                  pitchFamily: 18,
                  charset: 0,
                },
              },
            ]),
            para([8, 12, 18, 24, 36, 54].map((sz) => ({ t: `${sz} pt `, sz }))),
            para([
              { t: 'Bold ', b: 1, sz: 24 },
              { t: 'Italic ', i: 1, sz: 24 },
              { t: 'Bold italic ', b: 1, i: 1, sz: 24 },
              { t: 'Not bold', b: 0, sz: 24 },
            ]),
            para([
              { t: '日本語のテキスト', lang: 'ja-JP', altLang: 'en-US', sz: 24, ea: '+mn-ea' },
            ]),
          ]),
        ),
      (s) =>
        titled(s, 'The 17 underline styles', () => [
          textAt(
            s,
            0.5,
            1.1,
            6,
            5.8,
            UNDERLINES.slice(0, 9).map((u) => para([{ t: `u=${u} underlined text`, u, sz: 20 }])),
          ),
          textAt(s, 6.8, 1.1, 6, 5.8, [
            ...UNDERLINES.slice(9).map((u) => para([{ t: `u=${u} underlined text`, u, sz: 20 }])),
            para([
              {
                t: 'uLn and uFill: own underline line and colour',
                u: 'sng',
                sz: 20,
                uLn: ln({ w: 25400 }, 'a:uLn'),
                uFill: el('a:uFill', null, solid(sc('accent2'))),
              },
            ]),
          ]),
        ]),
      (s) =>
        titled(s, 'Strike, baseline, caps, spacing, highlight, fill and outline', () => [
          textAt(s, 0.5, 1.1, 6, 5.8, [
            para([{ t: 'strike=sngStrike', strike: 'sngStrike', sz: 20 }]),
            para([{ t: 'strike=dblStrike', strike: 'dblStrike', sz: 20 }]),
            para([
              { t: 'E = mc', sz: 20 },
              { t: '2', baseline: 30000, sz: 20 },
              { t: ' superscript', sz: 20 },
            ]),
            para([
              { t: 'H', sz: 20 },
              { t: '2', baseline: -25000, sz: 20 },
              { t: 'O subscript', sz: 20 },
            ]),
            para([{ t: 'cap=small Small Caps', cap: 'small', sz: 20 }]),
            para([{ t: 'cap=all all caps', cap: 'all', sz: 20 }]),
            para([-150, 0, 300, 1000].map((spc) => ({ t: `spc ${spc} `, spc, sz: 20 }))),
            para([
              { t: 'kern 1200 AV To ', kern: 1200, sz: 20 },
              { t: 'kern 0 AV To', kern: 0, sz: 20 },
            ]),
            para([
              { t: 'lang fr-FR: bonjour ', lang: 'fr-FR', sz: 20 },
              { t: 'noProof: qwzx', noProof: 1, sz: 20 },
            ]),
          ]),
          textAt(s, 6.8, 1.1, 6, 5.8, [
            para([{ t: 'highlight yellow', highlight: 'FFFF00', sz: 20 }]),
            para([{ t: 'colour accent3', fill: solid(sc('accent3')), sz: 20 }]),
            para([
              {
                t: 'Gradient text',
                b: 1,
                sz: 54,
                fill: grad(
                  [
                    [0, sc('accent1')],
                    [100000, sc('accent6')],
                  ],
                  { lin: 0 },
                ),
              },
            ]),
            para([
              {
                t: 'Outline only',
                b: 1,
                sz: 54,
                ln: ln({ w: 19050, fill: solid(sc('accent2')) }),
                fill: noFill(),
              },
            ]),
            para([
              {
                t: 'Text shadow',
                b: 1,
                sz: 40,
                ...tx,
                effects: effectLst({
                  outerShdw: el(
                    'a:outerShdw',
                    { blurRad: 38100, dist: 38100, dir: 2700000, algn: 'tl' },
                    clr(prst('black', ['alpha', 43137])),
                  ),
                }),
              },
            ]),
            para([
              {
                t: 'Text glow',
                b: 1,
                sz: 40,
                ...tx,
                effects: effectLst({
                  glow: el(
                    'a:glow',
                    { rad: 101600 },
                    clr(sc('accent5', ['satMod', 175000], ['alpha', 40000])),
                  ),
                }),
              },
            ]),
          ]),
        ]),
      (s) =>
        titled(s, 'Paragraph alignment', () =>
          textAt(
            s,
            0.5,
            1.1,
            12.3,
            5.8,
            ['l', 'ctr', 'r', 'just', 'justLow', 'dist', 'thaiDist'].map((algn) =>
              para([{ t: `algn=${algn}: ${LOREM}`, sz: 12 }], { algn, spcAft: { pts: 600 } }),
            ),
          ),
        ),
      (s) =>
        titled(s, 'Indents, line spacing and space before and after', () => [
          textAt(s, 0.5, 1.1, 6, 5.8, [
            para([{ t: `marL 0.5 in, indent 0: ${LOREM}`, sz: 12 }], { marL: 457200, indent: 0 }),
            para([{ t: `Hanging indent with a bullet: ${LOREM}`, sz: 12 }], {
              marL: 342900,
              indent: -342900,
              buFont: 'Arial',
              bullet: { char: '•' },
            }),
            para([{ t: `First-line indent 0.5 in: ${LOREM}`, sz: 12 }], { indent: 457200 }),
            para([{ t: `marR 1 in: ${LOREM}`, sz: 12 }], { marR: 914400 }),
          ]),
          textAt(s, 6.8, 1.1, 6, 5.8, [
            para([{ t: `lnSpc 100%: ${LOREM}`, sz: 12 }], { lnSpc: { pct: 100000 } }),
            para([{ t: `lnSpc 150%: ${LOREM}`, sz: 12 }], { lnSpc: { pct: 150000 } }),
            para([{ t: `lnSpc 200%: ${LOREM}`, sz: 12 }], { lnSpc: { pct: 200000 } }),
            para([{ t: `lnSpc exactly 24 pt: ${LOREM}`, sz: 12 }], { lnSpc: { pts: 2400 } }),
            para([{ t: 'spcBef 18 pt, spcAft 6 pt', sz: 12 }], {
              spcBef: { pts: 1800 },
              spcAft: { pts: 600 },
            }),
            para([{ t: 'spcBef 50% of a line', sz: 12 }], { spcBef: { pct: 50000 } }),
            para([{ t: 'fontAlgn base, eaLnBrk 0, latinLnBrk 1, hangingPunct 0', sz: 12 }], {
              fontAlgn: 'base',
              eaLnBrk: 0,
              latinLnBrk: 1,
              hangingPunct: 0,
            }),
          ]),
        ]),
      (s) =>
        titled(s, 'Tab stops', () =>
          textAt(
            s,
            0.5,
            1.1,
            12.3,
            3,
            [
              ['Item', 'Left', 'Centre', 'Right', 'Decimal'],
              ['Apples', 'red', 'many', '12', '3.50'],
              ['Pears', 'green', 'few', '7', '12.125'],
            ].map((cells) =>
              para([{ t: cells.join('\t'), sz: 16 }], {
                defTabSz: 457200,
                tabs: [
                  [E(2), 'l'],
                  [E(5), 'ctr'],
                  [E(8), 'r'],
                  [E(10), 'dec'],
                ],
              }),
            ),
          ),
        ),
      (s) => {
        const bulletImage = s.image(BULLET);
        const wingdings = { typeface: 'Wingdings', pitchFamily: 2, charset: 2 };
        const arial = {
          typeface: 'Arial',
          panose: '020B0604020202020204',
          pitchFamily: 34,
          charset: 0,
        };
        const hang = { marL: 457200, indent: -457200 };
        return titled(s, 'Bullets: characters, colours, sizes, pictures and numbers', () =>
          textAt(s, 0.5, 1.1, 12.3, 5.8, [
            para([{ t: 'buChar • in Arial', sz: 20 }], {
              ...hang,
              buFont: arial,
              bullet: { char: '•' },
            }),
            para([{ t: 'buChar § in Wingdings', sz: 20 }], {
              ...hang,
              buFont: wingdings,
              bullet: { char: '§' },
            }),
            para([{ t: 'buChar – with buClr accent2 and buSzPct 150%', sz: 20 }], {
              ...hang,
              buClr: sc('accent2'),
              buSz: { pct: 150000 },
              buFont: arial,
              bullet: { char: '–' },
            }),
            para([{ t: 'buChar ✓ with buClrTx, buSzPts 24, buFontTx', sz: 20 }], {
              ...hang,
              buClr: 'text',
              buSz: { pts: 2400 },
              buFont: 'text',
              bullet: { char: '✓' },
            }),
            para([{ t: 'buBlip picture bullet', sz: 20 }], {
              ...hang,
              buSz: { pct: 100000 },
              bullet: { blip: bulletImage },
            }),
            para([{ t: 'buAutoNum arabicPeriod from 5', sz: 20 }], {
              ...hang,
              bullet: { autoNum: 'arabicPeriod', startAt: 5 },
            }),
            para([{ t: 'the next number', sz: 20 }], {
              ...hang,
              bullet: { autoNum: 'arabicPeriod', startAt: 5 },
            }),
            para([{ t: 'romanLcPeriod at level 2', sz: 20 }], {
              lvl: 1,
              marL: 914400,
              indent: -457200,
              bullet: { autoNum: 'romanLcPeriod' },
            }),
            para([{ t: 'buNone with the same indent', sz: 20 }], { ...hang, bullet: 'none' }),
          ]),
        );
      },
      (s) =>
        titled(s, 'The 41 numbering schemes, each from 3', () =>
          [0, 1, 2, 3].map((col) =>
            textAt(
              s,
              0.3 + col * 3.2,
              1.1,
              3.1,
              5.8,
              AUTONUMBER_SCHEMES.slice(col * 11, col * 11 + 11).map((scheme) =>
                para([{ t: scheme, sz: 12 }], {
                  marL: 457200,
                  indent: -457200,
                  bullet: { autoNum: scheme, startAt: 3 },
                }),
              ),
            ),
          ),
        ),
      (s) => ({
        layout: 'obj',
        shapes: placeholders(s, 'obj', [
          'Levels 1 to 9',
          {
            paras: Array.from({ length: 9 }, (_, i) =>
              para(`Level ${i + 1}`, i ? { lvl: i } : null),
            ),
            body: { autofit: 'norm', fontScale: 77500, lnSpcReduction: 20000 },
          },
        ]),
      }),
      (s) =>
        titled(s, 'Insets, anchors, wrap and columns', () => [
          framed(
            s,
            'Insets',
            0.4,
            1.1,
            3,
            1.6,
            [para('lIns 0.5 in, tIns 0.25 in, rIns 0.1 in, bIns 0')],
            { lIns: 457200, tIns: 228600, rIns: 91440, bIns: 0, anchor: 't' },
          ),
          ...['t', 'ctr', 'b'].map((anchor, i) =>
            framed(
              s,
              `Anchor ${anchor}`,
              3.6 + i * 3.1,
              1.1,
              2.9,
              1.6,
              [para(`anchor=${anchor}`)],
              { anchor },
            ),
          ),
          framed(
            s,
            'Anchor just',
            0.4,
            2.9,
            3,
            1.6,
            [para('anchor=just with two paragraphs'), para('spread over the height')],
            { anchor: 'just' },
          ),
          framed(s, 'Anchor dist', 3.6, 2.9, 2.9, 1.6, [para('anchor=dist'), para('distributed')], {
            anchor: 'dist',
          }),
          framed(s, 'Anchor centre', 6.7, 2.9, 2.9, 1.6, [para('anchorCtr=1, anchor=ctr', null)], {
            anchor: 'ctr',
            anchorCtr: 1,
          }),
          framed(
            s,
            'Wrap none',
            9.8,
            2.9,
            2.9,
            1.6,
            [para('wrap=none: this line is longer than its shape')],
            { wrap: 'none', anchor: 'ctr' },
          ),
          framed(
            s,
            'Two columns',
            0.4,
            4.7,
            6.1,
            2,
            [para([{ t: `numCol=2 spcCol 0.2 in. ${LOREM} ${LOREM}`, sz: 12 }])],
            { numCol: 2, spcCol: 182880 },
          ),
          framed(
            s,
            'Three columns',
            6.7,
            4.7,
            6,
            2,
            [para([{ t: `numCol=3 spcCol 0.1 in. ${LOREM} ${LOREM}`, sz: 12 }])],
            { numCol: 3, spcCol: 91440 },
          ),
        ]),
      (s) =>
        titled(s, 'Vertical and rotated text', () => [
          ...['vert', 'vert270', 'wordArtVert', 'wordArtVertRtl'].map((vert, i) =>
            framed(s, `Vertical ${vert}`, 0.4 + i * 1.7, 1.1, 1.4, 4, [para(`vert=${vert} text`)], {
              vert,
            }),
          ),
          framed(
            s,
            'Vertical eaVert',
            7.2,
            1.1,
            1.4,
            4,
            [para([{ t: '縦書きのテキスト', lang: 'ja-JP', altLang: 'en-US' }])],
            { vert: 'eaVert' },
          ),
          framed(s, 'Vertical mongolianVert', 8.9, 1.1, 1.4, 4, [para('mongolianVert')], {
            vert: 'mongolianVert',
          }),
          framed(s, 'Text rotated', 10.6, 1.1, 2.3, 1.8, [para('bodyPr rot 45°')], {
            rot: deg(45),
            anchor: 'ctr',
          }),
          sp(s, {
            name: 'Upright text',
            x: E(10.6),
            y: E(3.4),
            w: E(2.3),
            h: E(1.8),
            rot: 30,
            fill: solid(sc('lt2')),
            ln: ln({ w: 9525, fill: solid(sc('accent1')) }),
            style: false,
            paras: [para('upright=1 in a shape turned 30°')],
            body: { rtlCol: 0, anchor: 'ctr', upright: 1 },
          }),
        ]),
      (s) => ({
        layout: 'obj',
        shapes: [
          ...placeholders(s, 'obj', [
            'AutoFit',
            {
              xfrm: [E(0.9), E(2), E(5.6), E(4.6)],
              body: { autofit: 'norm', fontScale: 85000, lnSpcReduction: 10000 },
              paras: Array.from({ length: 9 }, (_, i) =>
                para(`normAutofit fontScale 85%, lnSpcReduction 10%: line ${i + 1}`),
              ),
            },
          ]),
          framed(s, 'No autofit', 6.9, 2, 2.8, 1.4, [para(`noAutofit: ${LOREM}`)], {
            anchor: 't',
            autofit: 'none',
          }),
          framed(
            s,
            'Shrink on overflow',
            10,
            2,
            2.8,
            1.4,
            [para([{ t: `normAutofit fontScale 62.5%, lnSpcReduction 20%: ${LOREM}`, sz: 18 }])],
            { anchor: 't', autofit: 'norm', fontScale: 62500, lnSpcReduction: 20000 },
          ),
          framed(
            s,
            'Resize shape to fit',
            6.9,
            4.4,
            5.9,
            0.6,
            [para('spAutoFit: the shape is sized to its text'), para('a second line')],
            { anchor: 't', autofit: 'shape' },
          ),
        ],
      }),
      (s) =>
        titled(s, 'The 41 text warps', () =>
          grid(
            s,
            TEXT_WARPS,
            { cols: 7, rows: 6, w: E(1.6), h: E(0.6), labelH: E(0.2) },
            (b, warp) =>
              textBox(s, {
                ...b,
                name: warp,
                paras: [
                  para([{ t: 'Usual', b: 1, sz: 24, fill: solid(sc('accent1')) }], { algn: 'ctr' }),
                ],
                body: { wrap: 'square', rtlCol: 0, warp, autofit: 'none' },
              }),
            (warp) => warp,
          ),
        ),
      (s) => {
        const url = s.link('https://example.com/');
        const mail = s.link('mailto:someone@example.com?subject=Corpus');
        const back = s.slide(1);
        const fields = [
          'slidenum',
          'datetime',
          ...Array.from({ length: 13 }, (_, i) => `datetime${i + 1}`),
        ];
        return titled(s, 'Fields, line breaks, links and right-to-left text', () => [
          textAt(
            s,
            0.5,
            1.1,
            5,
            5.8,
            fields.map((fld) =>
              para([
                { t: `${fld}: `, sz: 14 },
                { fld, t: fld === 'slidenum' ? String(s.number) : DATE_TEXTS[fld], sz: 14 },
              ]),
            ),
          ),
          textAt(s, 5.8, 1.1, 7, 4.2, [
            para([
              { t: 'A line', sz: 18 },
              { br: true, sz: 18 },
              { t: 'broken with a:br', sz: 18 },
            ]),
            para([{ t: 'A web link', sz: 18, link: { 'r:id': url, tooltip: 'example.com' } }]),
            para([{ t: 'A mail link', sz: 18, link: { 'r:id': mail } }]),
            para([
              {
                t: 'A link to slide 1',
                sz: 18,
                link: { 'r:id': back, action: 'ppaction://hlinksldjump' },
              },
            ]),
            para([
              {
                t: 'A link to the next slide',
                sz: 18,
                link: { 'r:id': '', action: 'ppaction://hlinkshowjump?jump=nextslide' },
              },
            ]),
            para([{ t: 'A link on hover', sz: 18, hover: { 'r:id': url, highlightClick: 1 } }]),
            para([{ t: 'שלום עולם, זו פסקה מימין לשמאל.', lang: 'he-IL', sz: 20, cs: 'Arial' }], {
              algn: 'r',
              rtl: 1,
            }),
          ]),
          sp(s, {
            name: 'Action button home',
            geom: 'actionButtonHome',
            x: E(5.9),
            y: E(5.5),
            w: E(1),
            h: E(1),
            click: {
              'r:id': '',
              action: 'ppaction://hlinkshowjump?jump=firstslide',
              highlightClick: 1,
            },
          }),
          sp(s, {
            name: 'Shape with a web link',
            geom: 'roundRect',
            x: E(7.2),
            y: E(5.5),
            w: E(2.6),
            h: E(1),
            click: { 'r:id': url },
            paras: [para('Click: a URL', { algn: 'ctr' })],
          }),
        ]);
      },
    ],
  });
}

const cellLine = (c, w = 28575) => ({ w, cmpd: 'sng', fill: solid(c) });

function file06() {
  const col = E(3);
  const row = 370840;
  return buildDeck('06-tables.pptx', {
    title: 'Corpus: tables',
    slides: [
      (s) =>
        titled(s, 'Medium Style 2 – Accent 1, header row and banded rows', () =>
          table(s, {
            x: E(2.17),
            y: E(1.6),
            cols: [col, col, col],
            options: { firstRow: 1, bandRow: 1 },
            rows: [
              ['Region', 'Quarter', 'Sales'],
              ['North', 'Q1', '1,200'],
              ['South', 'Q1', '950'],
              ['East', 'Q1', '1,430'],
            ].map((cells) => ({ h: row, cells })),
          }),
        ),
      (s) =>
        titled(s, 'Merged cells, and the other style options', () => [
          table(s, {
            x: E(0.5),
            y: E(1.4),
            cols: [E(1.5), E(1.5), E(1.5), E(1.5)],
            options: { firstRow: 1, bandRow: 1 },
            rows: [
              { h: row, cells: [{ text: 'A: gridSpan 2', gridSpan: 2 }, { hMerge: 1 }, 'C', 'D'] },
              {
                h: row,
                cells: [
                  { text: 'E: rowSpan 2', rowSpan: 2 },
                  'F',
                  { text: 'G: both 2', rowSpan: 2, gridSpan: 2 },
                  { hMerge: 1 },
                ],
              },
              { h: row, cells: [{ vMerge: 1 }, 'H', { vMerge: 1 }, { hMerge: 1, vMerge: 1 }] },
              { h: row, cells: ['I', 'J', 'K', 'L'] },
            ],
          }),
          table(s, {
            x: E(7),
            y: E(1.4),
            cols: [E(1.4), E(1.4), E(1.4), E(1.4)],
            options: { firstRow: 1, firstCol: 1, lastRow: 1, lastCol: 1, bandCol: 1 },
            rows: [
              ['', 'One', 'Two', 'Total'],
              ['Alpha', '1', '2', '3'],
              ['Beta', '4', '5', '9'],
              ['Sum', '5', '7', '12'],
            ].map((cells) => ({ h: row, cells })),
          }),
        ]),
      (s) =>
        titled(s, 'Cell fill, borders, margins, anchor and direction', () =>
          table(s, {
            x: E(1.67),
            y: E(1.4),
            cols: [col, col, col],
            options: { firstRow: 1, bandRow: 1 },
            rows: [
              { h: row, cells: ['Fill', 'Borders', 'Margins'] },
              {
                h: E(1.2),
                cells: [
                  {
                    text: 'solidFill accent4 lighter',
                    tcPr: { fill: solid(sc('accent4', ['lumMod', 40000], ['lumOff', 60000])) },
                  },
                  {
                    text: 'lnL lnR lnT lnB and a diagonal',
                    tcPr: {
                      lnL: cellLine(sc('accent2')),
                      lnR: cellLine(sc('accent2')),
                      lnT: cellLine(sc('accent2')),
                      lnB: cellLine(sc('accent2')),
                      lnTlToBr: cellLine(sc('accent6'), 12700),
                    },
                  },
                  {
                    text: 'marL 0.5 in, marT 0.3 in',
                    tcPr: { marL: 457200, marR: 91440, marT: 274320, marB: 45720 },
                  },
                ],
              },
              {
                h: E(1.2),
                cells: [
                  { text: 'anchor ctr', tcPr: { anchor: 'ctr' } },
                  {
                    text: 'anchor b, gradient',
                    tcPr: {
                      anchor: 'b',
                      fill: grad(
                        [
                          [0, sc('accent1', ['lumMod', 20000], ['lumOff', 80000])],
                          [100000, sc('accent1')],
                        ],
                        { lin: 90 },
                      ),
                    },
                  },
                  { text: 'vert270', tcPr: { vert: 'vert270', anchor: 'ctr', fill: noFill() } },
                ],
              },
            ],
          }),
        ),
    ],
  });
}

const inches = (x, y, w, h) => ({ x: E(x), y: E(y), w: E(w), h: E(h) });

const pictureLabel = (s, x, y, w, text) => label(s, inches(x, y, w, 0.3), text, 11);

function file07() {
  return buildDeck('07-pictures-media.pptx', {
    title: 'Corpus: pictures and media',
    slides: [
      (s) => {
        const p = s.image(PICTURE);
        return titled(s, 'Crops', () => [
          pic(s, {
            rId: p,
            descr: 'A landscape with a red marker in the top-left corner',
            ...inches(0.4, 1.3, 3, 2),
          }),
          pictureLabel(s, 0.4, 3.4, 3, 'no crop'),
          pic(s, { rId: p, srcRect: { l: 25000 }, ...inches(3.6, 1.3, 2.25, 2) }),
          pictureLabel(s, 3.6, 3.4, 2.25, 'srcRect l=25%'),
          pic(s, {
            rId: p,
            srcRect: { l: 10000, t: 20000, r: 30000, b: 5000 },
            ...inches(6.1, 1.3, 3, 2),
          }),
          pictureLabel(s, 6.1, 3.4, 3, 'srcRect l t r b'),
          pic(s, {
            rId: p,
            srcRect: { l: -10000, t: -10000, r: -10000, b: -10000 },
            ln: ln({ w: 12700, fill: solid(sc('tx1')) }),
            ...inches(9.4, 1.3, 3.6, 2.4),
          }),
          pictureLabel(s, 9.4, 3.8, 3.6, 'negative srcRect (space added)'),
          pic(s, { rId: p, geom: 'ellipse', ...inches(0.4, 4.3, 3, 2) }),
          pictureLabel(s, 0.4, 6.4, 3, 'cropped to an ellipse'),
          pic(s, {
            rId: p,
            geom: 'roundRect',
            av: { adj: 30000 },
            srcRect: { l: 20000, r: 20000 },
            ...inches(3.6, 4.3, 2, 2),
          }),
          pictureLabel(s, 3.6, 6.4, 2, 'roundRect, srcRect l r'),
          pic(s, { rId: p, rot: 15, flipH: 1, ...inches(6.1, 4.3, 3, 2) }),
          pictureLabel(s, 6.1, 6.4, 3, 'rot 15°, flipH'),
        ]);
      },
      (s) => {
        const p = s.image(PICTURE);
        const items = [
          ['lum bright 30% contrast −20%', el('a:lum', { bright: 30000, contrast: -20000 })],
          ['grayscl', el('a:grayscl')],
          ['alphaModFix 40%', el('a:alphaModFix', { amt: 40000 })],
          ['biLevel 50%', el('a:biLevel', { thresh: 50000 })],
          [
            'duotone',
            el(
              'a:duotone',
              null,
              clr(prst('black')),
              clr(sc('accent1', ['tint', 45000], ['satMod', 400000])),
            ),
          ],
          [
            'clrChange: sky to transparent',
            el(
              'a:clrChange',
              null,
              el('a:clrFrom', null, clr(PALETTE.accent6)),
              el('a:clrTo', null, clr(rgb(PALETTE.accent6, ['alpha', 0]))),
            ),
          ],
        ];
        return titled(s, 'Picture adjustments and a picture style', () => [
          grid(
            s,
            items,
            { cols: 4, rows: 2, w: E(2.4), h: E(1.6), labelH: E(0.3) },
            (b, [, blip]) => pic(s, { rId: p, blip, ...b }),
            ([name]) => name,
          ),
          pic(s, {
            rId: p,
            name: 'Picture style: frame and shadow',
            ...inches(9.75, 4.15, 2.4, 1.6),
            ln: ln({ w: 88900, cap: 'sq', fill: solid('FFFFFF'), join: 'miter' }),
            effects: effectLst({
              outerShdw: el(
                'a:outerShdw',
                { blurRad: 254000, algn: 'tl', rotWithShape: 0 },
                clr(prst('black', ['alpha', 43000])),
              ),
            }),
          }),
          pictureLabel(s, 9.75, 5.85, 2.4, 'frame and shadow'),
        ]);
      },
      (s) => {
        const fallback = s.image(SVG_FALLBACK);
        const svg = s.image(SVG, 'svg');
        return titled(s, 'An SVG picture with its PNG fallback', () => [
          pic(s, {
            rId: fallback,
            name: 'Graphic 1',
            descr: 'A square, a circle and a triangle',
            ...inches(4.67, 1.5, 4, 4),
            blip: el(
              'a:extLst',
              null,
              el(
                'a:ext',
                { uri: '{28A0092B-C50C-407E-A947-70E740481C1C}' },
                el('a14:useLocalDpi', { 'xmlns:a14': NS.a14, val: 0 }),
              ),
              el(
                'a:ext',
                { uri: '{96DAC541-7B7A-43D3-8B79-37D633B846F1}' },
                el('asvg:svgBlip', { 'xmlns:asvg': NS.asvg, 'r:embed': svg }),
              ),
            ),
          }),
        ]);
      },
      (s) => {
        const poster = s.image(POSTER);
        const v = s.video(VIDEO);
        const linked = s.linkedVideo('linked-clip.mp4');
        return titled(
          s,
          'An embedded and a linked video',
          () => [
            pic(s, {
              rId: poster,
              name: 'Corpus video',
              click: { 'r:id': '', action: 'ppaction://media' },
              media: el('a:videoFile', { 'r:link': v.video }),
              nvPrExt: el(
                'p:extLst',
                null,
                el(
                  'p:ext',
                  { uri: '{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}' },
                  el('p14:media', { 'xmlns:p14': NS.p14, 'r:embed': v.media }),
                ),
              ),
              ...inches(1.2, 1.4, 6, 4),
            }),
            pic(s, {
              rId: poster,
              name: 'Linked video',
              click: { 'r:id': '', action: 'ppaction://media' },
              media: el('a:videoFile', { 'r:link': linked.video }),
              nvPrExt: el(
                'p:extLst',
                null,
                el(
                  'p:ext',
                  { uri: '{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}' },
                  el('p14:media', { 'xmlns:p14': NS.p14, 'r:link': linked.media }),
                ),
              ),
              ...inches(8.13, 1.4, 4, 2.67),
            }),
            label(s, inches(1.2, 5.5, 6, 0.3), 'embedded: p14:media r:embed', 11),
            label(s, inches(8.13, 4.17, 4, 0.3), 'linked to linked-clip.mp4 beside the file', 11),
          ],
          { clips: 2 },
        );
      },
    ],
  });
}

function file08() {
  return buildDeck('08-groups-connectors.pptx', {
    title: 'Corpus: groups and connectors',
    slides: [
      (s) =>
        titled(s, 'Nested groups whose child space differs from their place', () => [
          grpSp(
            s,
            {
              name: 'Outer group',
              x: E(0.8),
              y: E(1.5),
              w: E(5),
              h: E(4),
              ch: { x: 0, y: 0, w: E(2.5), h: E(2) },
            },
            () => [
              sp(s, { name: 'Outer child rectangle', x: 0, y: 0, w: E(1), h: E(0.8) }),
              sp(s, {
                name: 'Outer child oval',
                geom: 'ellipse',
                x: E(1.5),
                y: 0,
                w: E(1),
                h: E(0.8),
              }),
              grpSp(
                s,
                {
                  name: 'Inner group',
                  x: 0,
                  y: E(1),
                  w: E(2.5),
                  h: E(1),
                  ch: { x: E(10), y: E(10), w: E(5), h: E(2) },
                },
                () => [
                  sp(s, {
                    name: 'Inner child triangle',
                    geom: 'triangle',
                    x: E(10),
                    y: E(10),
                    w: E(2),
                    h: E(2),
                  }),
                  sp(s, {
                    name: 'Inner child star',
                    geom: 'star5',
                    x: E(13),
                    y: E(10),
                    w: E(2),
                    h: E(2),
                  }),
                ],
              ),
            ],
          ),
          label(
            s,
            { x: E(0.8), y: E(5.7), w: E(5), h: E(0.3) },
            'outer: ext twice chExt; inner: chOff 10 in, ext half chExt',
            11,
          ),
          grpSp(
            s,
            {
              name: 'Plain group',
              x: E(7),
              y: E(1.5),
              w: E(5),
              h: E(4),
              ch: { x: E(7), y: E(1.5), w: E(5), h: E(4) },
            },
            () => [
              sp(s, { name: 'Plain child 1', x: E(7), y: E(1.5), w: E(2), h: E(1.6) }),
              sp(s, {
                name: 'Plain child 2',
                geom: 'ellipse',
                x: E(10),
                y: E(1.5),
                w: E(2),
                h: E(1.6),
              }),
              sp(s, {
                name: 'Plain child 3',
                geom: 'roundRect',
                x: E(7),
                y: E(3.9),
                w: E(5),
                h: E(1.6),
                paras: [para('chOff and chExt equal to off and ext', { algn: 'ctr' })],
              }),
            ],
          ),
        ]),
      (s) =>
        titled(s, 'A rotated group and flipped groups', () => {
          const arrows = (x, y, tag) => [
            sp(s, {
              name: `${tag} arrow`,
              geom: 'rightArrow',
              x,
              y,
              w: E(2),
              h: E(1),
              paras: [para('text', { algn: 'ctr' })],
            }),
            sp(s, {
              name: `${tag} rotated child`,
              geom: 'triangle',
              x: x + E(0.5),
              y: y + E(1.2),
              w: E(1),
              h: E(0.8),
              rot: 20,
            }),
          ];
          const group = (name, x, extra) =>
            grpSp(
              s,
              {
                name,
                x: E(x),
                y: E(2),
                w: E(2),
                h: E(2),
                ch: { x: E(x), y: E(2), w: E(2), h: E(2) },
                ...extra,
              },
              () => arrows(E(x), E(2), name),
            );
          return [
            group('Rotated group', 0.8, { rot: 30 }),
            label(s, { x: E(0.3), y: E(4.8), w: E(3), h: E(0.3) }, 'rot 30°', 11),
            group('FlipH group', 4.2, { flipH: 1 }),
            label(s, { x: E(3.7), y: E(4.8), w: E(3), h: E(0.3) }, 'flipH', 11),
            group('FlipV group', 7.6, { flipV: 1 }),
            label(s, { x: E(7.1), y: E(4.8), w: E(3), h: E(0.3) }, 'flipV', 11),
            group('Rotated flipped group', 10.8, { rot: 300, flipH: 1 }),
            label(s, { x: E(10.3), y: E(4.8), w: E(3), h: E(0.3) }, 'rot 300°, flipH', 11),
          ];
        }),
      (s) =>
        titled(s, 'Connectors glued to connection sites', () => {
          const ids = { a: s.id(), b: s.id(), c: s.id(), d: s.id(), e: s.id(), g: s.id() };
          const box = (key, name, x, y, w = 2, h = 1) =>
            sp(s, {
              id: ids[key],
              name,
              x: E(x),
              y: E(y),
              w: E(w),
              h: E(h),
              paras: [para(name, { algn: 'ctr' })],
            });
          const arrow = { tail: { type: 'triangle' } };
          return [
            box('a', 'A', 1, 1.5),
            box('b', 'B', 5, 1.5),
            box('c', 'C', 9, 3.5),
            box('d', 'D', 1, 4.5),
            box('e', 'E', 5, 3.5),
            box('g', 'G', 11, 5.5, 1.5, 1),
            cxnSp(s, {
              name: 'A to B straight',
              geom: 'straightConnector1',
              x: E(3),
              y: E(2),
              w: E(2),
              h: 0,
              ln: ln(arrow),
              st: { id: ids.a, idx: 3 },
              end: { id: ids.b, idx: 1 },
            }),
            cxnSp(s, {
              name: 'B to C elbow',
              geom: 'bentConnector3',
              x: E(7),
              y: E(2),
              w: E(2),
              h: E(2),
              ln: ln(arrow),
              st: { id: ids.b, idx: 3 },
              end: { id: ids.c, idx: 1 },
            }),
            cxnSp(s, {
              name: 'D to E curved',
              geom: 'curvedConnector3',
              x: E(3),
              y: E(4),
              w: E(2),
              h: E(1),
              flipV: 1,
              ln: ln(arrow),
              st: { id: ids.d, idx: 3 },
              end: { id: ids.e, idx: 1 },
            }),
            cxnSp(s, {
              name: 'C to G one bend',
              geom: 'bentConnector2',
              x: E(11),
              y: E(4),
              w: E(0.75),
              h: E(1.5),
              ln: ln(arrow),
              st: { id: ids.c, idx: 3 },
              end: { id: ids.g, idx: 0 },
            }),
            cxnSp(s, {
              name: 'Unglued bentConnector4',
              geom: 'bentConnector4',
              x: E(1),
              y: E(6.2),
              w: E(3),
              h: E(0.6),
              av: { adj1: 30000, adj2: 150000 },
            }),
            cxnSp(s, {
              name: 'Unglued curvedConnector5',
              geom: 'curvedConnector5',
              x: E(5),
              y: E(6.2),
              w: E(3),
              h: E(0.6),
            }),
          ];
        }),
    ],
  });
}

function file09() {
  const shadow = (attrs, alpha = 40000) =>
    el('a:outerShdw', attrs, clr(prst('black', ['alpha', alpha])));
  const items = [
    [
      'outerShdw',
      {
        effects: effectLst({
          outerShdw: shadow({
            blurRad: 50800,
            dist: 38100,
            dir: 2700000,
            algn: 'tl',
            rotWithShape: 0,
          }),
        }),
      },
    ],
    [
      'outerShdw perspective',
      {
        effects: effectLst({
          outerShdw: shadow(
            {
              blurRad: 76200,
              dist: 12700,
              dir: 8100000,
              sy: -23000,
              kx: 800400,
              algn: 'br',
              rotWithShape: 0,
            },
            20000,
          ),
        }),
      },
    ],
    [
      'innerShdw',
      {
        effects: effectLst({
          innerShdw: el(
            'a:innerShdw',
            { blurRad: 63500, dist: 50800, dir: 13500000 },
            clr(prst('black', ['alpha', 50000])),
          ),
        }),
      },
    ],
    [
      'prstShdw shdw17',
      {
        effects: effectLst({
          prstShdw: el(
            'a:prstShdw',
            { prst: 'shdw17', dist: 38100, dir: 2700000 },
            clr(sc('accent1', ['lumMod', 50000])),
          ),
        }),
      },
    ],
    [
      'reflection',
      {
        effects: effectLst({
          reflection: el('a:reflection', {
            blurRad: 6350,
            stA: 52000,
            endA: 300,
            endPos: 35000,
            dir: 5400000,
            sy: -100000,
            algn: 'bl',
            rotWithShape: 0,
          }),
        }),
      },
    ],
    [
      'glow',
      {
        effects: effectLst({
          glow: el(
            'a:glow',
            { rad: 228600 },
            clr(sc('accent2', ['satMod', 175000], ['alpha', 40000])),
          ),
        }),
      },
    ],
    ['softEdge', { effects: effectLst({ softEdge: el('a:softEdge', { rad: 127000 }) }) }],
    [
      'bevel (scene3d, sp3d)',
      {
        scene3d: el(
          'a:scene3d',
          null,
          el('a:camera', { prst: 'orthographicFront' }),
          el('a:lightRig', { rig: 'threePt', dir: 't' }),
        ),
        sp3d: el('a:sp3d', null, el('a:bevelT', { w: 152400, h: 50800, prst: 'circle' })),
      },
    ],
    [
      '3D rotation and depth',
      {
        scene3d: el(
          'a:scene3d',
          null,
          el(
            'a:camera',
            { prst: 'perspectiveFront' },
            el('a:rot', { lat: deg(20), lon: deg(30), rev: 0 }),
          ),
          el('a:lightRig', { rig: 'balanced', dir: 't' }),
        ),
        sp3d: el(
          'a:sp3d',
          { extrusionH: 228600, contourW: 12700, prstMaterial: 'plastic' },
          el('a:bevelT', { w: 63500, h: 25400, prst: 'softRound' }),
          el('a:bevelB', { w: 63500, h: 25400, prst: 'angle' }),
          el('a:extrusionClr', null, clr(sc('accent1', ['lumMod', 50000]))),
          el('a:contourClr', null, clr(sc('accent2'))),
        ),
      },
    ],
    [
      'glow, outerShdw and reflection together',
      {
        effects: effectLst({
          glow: el('a:glow', { rad: 63500 }, clr(sc('accent5', ['alpha', 60000]))),
          outerShdw: shadow({
            blurRad: 50800,
            dist: 38100,
            dir: 5400000,
            algn: 't',
            rotWithShape: 0,
          }),
          reflection: el('a:reflection', {
            blurRad: 6350,
            stA: 50000,
            endA: 300,
            endPos: 25000,
            dist: 12700,
            dir: 5400000,
            sy: -100000,
            algn: 'bl',
            rotWithShape: 0,
          }),
        }),
      },
    ],
    ['effectRef idx 3 (theme)', { style: shapeStyle('accent1', 3) }],
    ['effects on text', { text: true }],
  ];
  return buildDeck('09-effects.pptx', {
    title: 'Corpus: effects',
    slides: [
      (s) =>
        titled(s, 'Shadows, reflection, glow, soft edges, bevel and 3D', () =>
          grid(
            s,
            items,
            { cols: 4, rows: 3, w: E(2), h: E(1.2), labelH: E(0.25) },
            (b, [name, o]) =>
              sp(s, {
                ...b,
                name,
                geom: 'roundRect',
                ...o,
                paras: o.text
                  ? [
                      para(
                        [
                          {
                            t: 'Glow and shadow',
                            b: 1,
                            sz: 20,
                            fill: solid(sc('bg1')),
                            effects: effectLst({
                              glow: el(
                                'a:glow',
                                { rad: 63500 },
                                clr(sc('accent2', ['alpha', 60000])),
                              ),
                              outerShdw: shadow({
                                blurRad: 38100,
                                dist: 25400,
                                dir: 2700000,
                                algn: 'tl',
                              }),
                            }),
                          },
                        ],
                        { algn: 'ctr' },
                      ),
                    ]
                  : undefined,
              }),
            ([name]) => name,
          ),
        ),
    ],
  });
}

const notesParas = (...texts) => texts.map((t) => para(t));

function file10() {
  const footers = { dt: 'datetime1', ftr: 'Usual Office corpus', sldNum: true };
  return buildDeck('10-structure.pptx', {
    title: 'Corpus: deck structure',
    subject: 'Sections, notes, footers, backgrounds',
    author: 'Usual Office corpus',
    keywords: 'corpus; slides; structure',
    description: 'The structure features of a deck, one per slide.',
    category: 'Test corpus',
    language: 'en-US',
    firstSlideNum: 0,
    showSpecialPlsOnTitleSld: 0,
    sections: [
      { name: 'Opening', slides: [1, 2] },
      { name: 'Middle', slides: [3, 4, 5] },
      { name: 'Closing', slides: [6, 7, 8] },
    ],
    shows: [{ name: 'Short version', slides: [4, 2, 4] }],
    showPr: el(
      'p:showPr',
      { loop: 1, showAnimation: 0, useTimings: 0 },
      el('p:present'),
      el('p:custShow', { id: 0 }),
      el('p:penClr', null, clr(prst('red'))),
    ),
    master: {
      hf: { hdr: 0 },
      shapes: (s) => [
        sp(s, {
          name: 'Master accent bar',
          x: 0,
          y: 0,
          w: SLIDE_W,
          h: E(0.12),
          fill: solid(sc('accent1')),
          ln: ln({ fill: noFill() }),
          style: false,
        }),
      ],
    },
    layouts: { titleOnly: { showMasterSp: 0 } },
    slides: [
      (s) => ({
        layout: 'title',
        shapes: placeholders(
          s,
          'title',
          ['Deck structure', 'Sections, notes, footers and backgrounds'],
          footers,
        ),
        notes: notesParas('Speaker notes on the title slide.'),
      }),
      (s) => ({
        layout: 'obj',
        shapes: placeholders(
          s,
          'obj',
          [
            'Solid background, footers',
            [para('Date, footer and slide number placeholders'), para('First slide number is 0')],
          ],
          footers,
        ),
        bg: el(
          'p:bg',
          null,
          el(
            'p:bgPr',
            null,
            solid(sc('accent1', ['lumMod', 20000], ['lumOff', 80000])),
            effectLst(),
          ),
        ),
        notes: [
          para([{ t: 'Notes with ' }, { t: 'bold', b: 1 }, { t: ' text.' }]),
          para('A second paragraph of notes.'),
        ],
      }),
      (s) => ({
        layout: 'obj',
        hidden: true,
        shapes: placeholders(
          s,
          'obj',
          ['A hidden slide with a gradient background', 'show="0"'],
          footers,
        ),
        bg: el(
          'p:bg',
          null,
          el(
            'p:bgPr',
            null,
            grad(
              [
                [0, sc('accent5', ['lumMod', 40000], ['lumOff', 60000])],
                [100000, sc('bg1')],
              ],
              { lin: 90 },
            ),
            effectLst(),
          ),
        ),
      }),
      (s) => ({
        layout: 'obj',
        shapes: placeholders(s, 'obj', ['Picture background', 'blipFill in p:bgPr'], footers),
        bg: el(
          'p:bg',
          null,
          el(
            'p:bgPr',
            null,
            blipFill('a:blipFill', s.image(PICTURE), { dpi: 0, rotWithShape: 1 }),
            effectLst(),
          ),
        ),
      }),
      (s) => ({
        layout: 'obj',
        shapes: placeholders(
          s,
          'obj',
          ['Background style 3 in accent 1', 'bgRef idx 1003'],
          footers,
        ),
        bg: el('p:bg', null, el('p:bgRef', { idx: 1003 }, clr(sc('accent1')))),
      }),
      (s) => ({
        layout: 'obj',
        shapes: placeholders(
          s,
          'obj',
          ['A dark slide by colour map override', 'bg1 is dk1 and tx1 is lt1 here'],
          footers,
        ),
        clrMapOvr: el('a:overrideClrMapping', {
          bg1: 'dk1',
          tx1: 'lt1',
          bg2: 'dk2',
          tx2: 'lt2',
          accent1: 'accent1',
          accent2: 'accent2',
          accent3: 'accent3',
          accent4: 'accent4',
          accent5: 'accent5',
          accent6: 'accent6',
          hlink: 'hlink',
          folHlink: 'folHlink',
        }),
      }),
      (s) => ({
        layout: 'titleOnly',
        shapes: placeholders(
          s,
          'titleOnly',
          ['Title Only: its layout has showMasterSp="0"'],
          footers,
        ),
      }),
      (s) => ({
        layout: 'obj',
        showMasterSp: 0,
        shapes: placeholders(
          s,
          'obj',
          ['A slide with showMasterSp="0"', 'The master’s accent bar is not shown'],
          footers,
        ),
      }),
    ],
  });
}

const TRANSITIONS = [
  { name: 'fade', spd: 'med', dur: 700 },
  { name: 'fade', attrs: { thruBlk: 1 }, spd: 'slow', dur: 1000 },
  { name: 'push', attrs: { dir: 'u' }, spd: 'slow', dur: 1000, advClick: 0, advTm: 2000 },
  { name: 'wipe', attrs: { dir: 'd' }, spd: 'slow', dur: 1000, advTm: 5000 },
  { name: 'split', attrs: { orient: 'vert', dir: 'in' }, spd: 'slow', dur: 1250 },
  { name: 'cut' },
  { name: 'cut', attrs: { thruBlk: 1 } },
  { name: 'randomBar', attrs: { dir: 'vert' }, spd: 'med' },
  { name: 'circle', spd: 'slow', dur: 1000 },
  { name: 'diamond', spd: 'slow', dur: 1000 },
  { name: 'plus', spd: 'slow', dur: 1000 },
  { name: 'zoom', attrs: { dir: 'in' }, spd: 'med', dur: 750 },
  { name: 'pull', attrs: { dir: 'ru' }, spd: 'slow', dur: 1000 },
  { name: 'cover', attrs: { dir: 'ld' }, spd: 'slow', dur: 1000 },
  { name: 'dissolve', spd: 'fast' },
  { name: 'checker', attrs: { dir: 'vert' }, spd: 'slow', dur: 1500 },
  { name: 'blinds', attrs: { dir: 'vert' }, spd: 'slow', dur: 1500 },
  { name: 'wheel', attrs: { spokes: 8 }, spd: 'slow', dur: 2000 },
  { name: 'wedge', spd: 'med' },
  { name: 'comb', attrs: { dir: 'vert' }, spd: 'slow', dur: 1250 },
  { name: 'random' },
  { name: 'strips', attrs: { dir: 'rd' }, spd: 'slow', dur: 1000 },
  { name: 'newsflash', spd: 'slow', dur: 2000 },
];

/** A transition, wrapped in mc:AlternateContent as PowerPoint writes it when it has p14:dur. */
function transition(t) {
  const inner = el(`p:${t.name}`, t.attrs);
  const base = { spd: t.spd, advClick: t.advClick, advTm: t.advTm };
  if (t.dur === undefined) return el('p:transition', base, inner);
  return el(
    'mc:AlternateContent',
    { 'xmlns:mc': NS.mc },
    el(
      'mc:Choice',
      { 'xmlns:p14': NS.p14, Requires: 'p14' },
      el(
        'p:transition',
        { spd: t.spd, 'p14:dur': t.dur, advClick: t.advClick, advTm: t.advTm },
        inner,
      ),
    ),
    el('mc:Fallback', null, el('p:transition', base, inner)),
  );
}

function file11() {
  return buildDeck('11-transitions.pptx', {
    title: 'Corpus: transitions',
    slides: TRANSITIONS.map((t) => (s) => {
      const options = Object.entries(t.attrs ?? {}).map(([k, v]) => `${k}=${v}`);
      const timings = [
        t.spd ? `spd=${t.spd}` : null,
        t.dur ? `p14:dur=${t.dur}` : null,
        t.advClick === 0 ? 'advClick=0' : null,
        t.advTm ? `advTm=${t.advTm}` : null,
      ].filter(Boolean);
      return {
        layout: 'title',
        shapes: placeholders(s, 'title', [
          `p:${t.name} ${options.join(' ')}`.trim(),
          timings.join(', ') || 'no options',
        ]),
        transition: transition(t),
      };
    }),
  });
}

/** A main-sequence timing tree and build list, in the forms PowerPoint writes for these presets. */
function timing(effects) {
  let n = 0;
  const id = () => ++n;
  const target = (spid) => el('p:tgtEl', null, el('p:spTgt', { spid }));
  const start = (delay) => el('p:stCondLst', null, el('p:cond', { delay }));
  const attrNames = (...names) =>
    el(
      'p:attrNameLst',
      null,
      names.map((a) => el('p:attrName', null, a)),
    );
  const visibility = (spid, val, delay = 0) =>
    el(
      'p:set',
      null,
      el(
        'p:cBhvr',
        null,
        el('p:cTn', { id: id(), dur: 1, fill: 'hold' }, start(delay)),
        target(spid),
        attrNames('style.visibility'),
      ),
      el('p:to', null, el('p:strVal', { val })),
    );
  const fadeEffect = (spid, dir) =>
    el(
      'p:animEffect',
      { transition: dir, filter: 'fade' },
      el('p:cBhvr', null, el('p:cTn', { id: id(), dur: 500 }), target(spid)),
    );
  const move = (spid, attr, from, to) =>
    el(
      'p:anim',
      { calcmode: 'lin', valueType: 'num' },
      el(
        'p:cBhvr',
        { additive: 'base' },
        el('p:cTn', { id: id(), dur: 500, fill: 'hold' }),
        target(spid),
        attrNames(attr),
      ),
      el(
        'p:tavLst',
        null,
        el('p:tav', { tm: 0 }, el('p:val', null, el('p:strVal', { val: from }))),
        el('p:tav', { tm: 100000 }, el('p:val', null, el('p:strVal', { val: to }))),
      ),
    );
  const PRESETS = {
    appear: {
      presetID: 1,
      presetClass: 'entr',
      subtype: 0,
      dur: 0,
      body: (e) => [visibility(e.spid, 'visible')],
    },
    fade: {
      presetID: 10,
      presetClass: 'entr',
      subtype: 0,
      dur: 500,
      body: (e) => [visibility(e.spid, 'visible'), fadeEffect(e.spid, 'in')],
    },
    flyIn: {
      presetID: 2,
      presetClass: 'entr',
      subtype: 4,
      dur: 500,
      body: (e) => [
        visibility(e.spid, 'visible'),
        move(e.spid, 'ppt_x', '#ppt_x', '#ppt_x'),
        move(e.spid, 'ppt_y', '1+#ppt_h/2', '#ppt_y'),
      ],
    },
    spin: {
      presetID: 8,
      presetClass: 'emph',
      subtype: 0,
      dur: 2000,
      body: (e) => [
        el(
          'p:animRot',
          { by: 21600000 },
          el(
            'p:cBhvr',
            null,
            el('p:cTn', { id: id(), dur: 2000, fill: 'hold' }),
            target(e.spid),
            attrNames('r'),
          ),
        ),
      ],
    },
    fadeOut: {
      presetID: 10,
      presetClass: 'exit',
      subtype: 0,
      dur: 500,
      body: (e) => [fadeEffect(e.spid, 'out'), visibility(e.spid, 'hidden', 499)],
    },
    disappear: {
      presetID: 1,
      presetClass: 'exit',
      subtype: 0,
      dur: 0,
      body: (e) => [visibility(e.spid, 'hidden')],
    },
  };
  const NODE = { click: 'clickEffect', with: 'withEffect', after: 'afterEffect' };

  const groups = new Map();
  const builds = [];
  const clicks = [];
  for (const e of effects) {
    const grpId = groups.get(e.spid) ?? 0;
    groups.set(e.spid, grpId + 1);
    if (e.build !== false) builds.push({ spid: e.spid, grpId, animBg: e.animBg });
    if (e.start === 'click' || !clicks.length) clicks.push([{ at: 0, items: [] }]);
    const times = clicks[clicks.length - 1];
    let group = times[times.length - 1];
    if (e.start === 'after') {
      const end = group.at + Math.max(...group.items.map((x) => PRESETS[x.preset].dur));
      group = { at: end, items: [] };
      times.push(group);
    }
    group.items.push({ ...e, grpId });
  }
  const effectPar = (e) => {
    const p = PRESETS[e.preset];
    return el(
      'p:par',
      null,
      el(
        'p:cTn',
        {
          id: id(),
          presetID: p.presetID,
          presetClass: p.presetClass,
          presetSubtype: p.subtype,
          fill: 'hold',
          grpId: e.grpId,
          nodeType: NODE[e.start],
        },
        start(0),
        el('p:childTnLst', null, p.body(e)),
      ),
    );
  };
  const slideTarget = el('p:tgtEl', null, el('p:sldTgt'));
  return el(
    'p:timing',
    null,
    el(
      'p:tnLst',
      null,
      el(
        'p:par',
        null,
        el(
          'p:cTn',
          { id: id(), dur: 'indefinite', restart: 'never', nodeType: 'tmRoot' },
          el(
            'p:childTnLst',
            null,
            el(
              'p:seq',
              { concurrent: 1, nextAc: 'seek' },
              el(
                'p:cTn',
                { id: id(), dur: 'indefinite', nodeType: 'mainSeq' },
                el(
                  'p:childTnLst',
                  null,
                  clicks.map((times) =>
                    el(
                      'p:par',
                      null,
                      el(
                        'p:cTn',
                        { id: id(), fill: 'hold' },
                        start('indefinite'),
                        el(
                          'p:childTnLst',
                          null,
                          times.map((g) =>
                            el(
                              'p:par',
                              null,
                              el(
                                'p:cTn',
                                { id: id(), fill: 'hold' },
                                start(g.at),
                                el('p:childTnLst', null, g.items.map(effectPar)),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              el('p:prevCondLst', null, el('p:cond', { evt: 'onPrev', delay: 0 }, slideTarget)),
              el('p:nextCondLst', null, el('p:cond', { evt: 'onNext', delay: 0 }, slideTarget)),
            ),
          ),
        ),
      ),
    ),
    builds.length
      ? el(
          'p:bldLst',
          null,
          builds.map((b) =>
            el('p:bldP', { spid: b.spid, grpId: b.grpId, animBg: b.animBg ? 1 : undefined }),
          ),
        )
      : null,
  );
}

function file12() {
  return buildDeck('12-animations.pptx', {
    title: 'Corpus: animations',
    slides: [
      (s) => {
        const shapes = placeholders(
          s,
          'obj',
          [
            'Entrances',
            [
              para('Appear, on click (this title)'),
              para('Fade, on click'),
              para('Fly In from the bottom, after the fade'),
            ],
          ],
          null,
        );
        const rect = s.nextId;
        const r = sp(s, {
          name: 'Fade target',
          geom: 'roundRect',
          x: E(1),
          y: E(4.6),
          w: E(3),
          h: E(1.4),
          paras: [para('Fade', { algn: 'ctr' })],
        });
        const oval = s.nextId;
        const o = sp(s, {
          name: 'Fly In target',
          geom: 'ellipse',
          x: E(5),
          y: E(4.6),
          w: E(3),
          h: E(1.4),
          paras: [para('Fly In', { algn: 'ctr' })],
        });
        return {
          layout: 'obj',
          shapes: [...shapes, r, o],
          timing: timing([
            { spid: 2, preset: 'appear', start: 'click' },
            { spid: rect, preset: 'fade', start: 'click', animBg: true },
            { spid: oval, preset: 'flyIn', start: 'after', animBg: true },
          ]),
        };
      },
      (s) => {
        const title = smallTitle(s, 'Emphasis and exits');
        const a = s.nextId;
        const one = sp(s, {
          name: 'Spin target',
          geom: 'star5',
          x: E(1),
          y: E(2),
          w: E(2.5),
          h: E(2.5),
        });
        const b = s.nextId;
        const two = sp(s, {
          name: 'Fade out target',
          geom: 'rect',
          x: E(5),
          y: E(2),
          w: E(2.5),
          h: E(2.5),
          paras: [para('Fade out', { algn: 'ctr' })],
        });
        const c = s.nextId;
        const three = sp(s, {
          name: 'Disappear target',
          geom: 'ellipse',
          x: E(9),
          y: E(2),
          w: E(2.5),
          h: E(2.5),
          paras: [para('Disappear', { algn: 'ctr' })],
        });
        return {
          layout: 'titleOnly',
          shapes: [title, one, two, three],
          timing: timing([
            { spid: a, preset: 'spin', start: 'click', animBg: true },
            { spid: b, preset: 'fadeOut', start: 'click', animBg: true },
            { spid: c, preset: 'disappear', start: 'with', animBg: true },
            { spid: a, preset: 'fadeOut', start: 'after', animBg: true },
          ]),
        };
      },
    ],
  });
}

function file13() {
  return buildDeck('13-comments.pptx', {
    title: 'Corpus: comments',
    authors: [
      { name: 'Ada Reviewer', initials: 'AR' },
      { name: 'Ben Editor', initials: 'BE' },
    ],
    slides: [
      (s) => ({
        layout: 'title',
        shapes: placeholders(s, 'title', [
          'Legacy comments',
          'commentAuthors.xml and comments/comment1.xml',
        ]),
        comments: [
          {
            author: 0,
            dt: '2026-12-01T09:30:00.000',
            x: 10,
            y: 10,
            text: 'Is this the final title?',
          },
          {
            author: 1,
            dt: '2026-12-01T10:05:00.000',
            x: 600,
            y: 300,
            text: 'Subtitle reads well. Keep it.',
          },
        ],
      }),
      (s) => ({
        layout: 'obj',
        shapes: placeholders(s, 'obj', [
          'A second slide with a comment',
          'Comments are numbered per author across the deck',
        ]),
        comments: [
          {
            author: 0,
            dt: '2026-12-02T14:00:00.000',
            x: 1200,
            y: 100,
            text: 'Add a chart here & check “quotes” <ok>.',
          },
        ],
      }),
    ],
  });
}

// ---------------------------------------------------------------------------------------------
// Kept objects, charts, table styles, slide sizes, templates and shows

/** A graphic frame: { name, x, y, w, h, locks, uri, data }. */
function graphicFrame(s, o, id = s.id()) {
  return el(
    'p:graphicFrame',
    null,
    el(
      'p:nvGraphicFramePr',
      null,
      cNvPr(s, id, `${o.name} ${id - 1}`, o),
      el('p:cNvGraphicFramePr', null, o.locks ? el('a:graphicFrameLocks', o.locks) : null),
      el('p:nvPr'),
    ),
    el('p:xfrm', null, el('a:off', { x: o.x, y: o.y }), el('a:ext', { cx: o.w, cy: o.h })),
    el('a:graphic', null, el('a:graphicData', { uri: o.uri }, o.data)),
  );
}

/** A plain picture for a fallback: `id` and `name` are the object's own. */
function fallbackPic(s, id, name, rId, box) {
  return el(
    'p:pic',
    null,
    el(
      'p:nvPicPr',
      null,
      id ? cNvPr(s, id, name) : el('p:cNvPr', { id: 0, name: '' }),
      el('p:cNvPicPr', null, el('a:picLocks', { noGrp: 1, noChangeAspect: 1 })),
      el('p:nvPr'),
    ),
    blipFill('p:blipFill', rId),
    spPr({ ...box, geom: 'rect' }),
  );
}

const choice = (requires, ns, choiceContent, fallback) =>
  el(
    'mc:AlternateContent',
    { 'xmlns:mc': NS.mc },
    el('mc:Choice', { ...ns, Requires: requires }, choiceContent),
    el('mc:Fallback', null, fallback),
  );

/** Sheet1 of a tiny workbook: a header row, then [label, number] rows. */
function xlsx(header, rows) {
  const SML = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const inline = (ref, text) =>
    el('c', { r: ref, t: 'inlineStr' }, el('is', null, el('t', null, escText(text))));
  const sheetRows = [
    el('row', { r: 1 }, inline('B1', header)),
    ...rows.map(([text, n], i) =>
      el(
        'row',
        { r: i + 2 },
        inline(`A${i + 2}`, text),
        el('c', { r: `B${i + 2}` }, el('v', null, n)),
      ),
    ),
  ];
  const rels = (type, target) =>
    XML_DECL +
    el(
      'Relationships',
      { xmlns: 'http://schemas.openxmlformats.org/package/2006/relationships' },
      el('Relationship', { Id: 'rId1', Type: `${OD}${type}`, Target: target }),
    );
  const SCT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const parts = [
    [
      '[Content_Types].xml',
      el(
        'Types',
        { xmlns: 'http://schemas.openxmlformats.org/package/2006/content-types' },
        el('Default', { Extension: 'rels', ContentType: CT.rels }),
        el('Default', { Extension: 'xml', ContentType: CT.xml }),
        el('Override', { PartName: '/xl/workbook.xml', ContentType: `${SCT}sheet.main+xml` }),
        el('Override', {
          PartName: '/xl/worksheets/sheet1.xml',
          ContentType: `${SCT}worksheet+xml`,
        }),
      ),
    ],
    ['_rels/.rels', null, rels('officeDocument', 'xl/workbook.xml')],
    [
      'xl/workbook.xml',
      el(
        'workbook',
        { xmlns: SML, 'xmlns:r': NS.r },
        el('sheets', null, el('sheet', { name: 'Sheet1', sheetId: 1, 'r:id': 'rId1' })),
      ),
    ],
    ['xl/_rels/workbook.xml.rels', null, rels('worksheet', 'worksheets/sheet1.xml')],
    ['xl/worksheets/sheet1.xml', el('worksheet', { xmlns: SML }, el('sheetData', null, sheetRows))],
  ];
  return zip(
    parts.map(([name, xml, raw]) => ({ name, data: Buffer.from(raw ?? XML_DECL + xml, 'utf8') })),
  );
}

const glbChunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32LE(data.length, 0);
  head.writeUInt32LE(type, 4);
  return Buffer.concat([head, data]);
};

/** A glTF 2.0 binary holding one triangle. */
function glb() {
  const bin = Buffer.alloc(36);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => bin.writeFloatLE(v, i * 4));
  let json = JSON.stringify({
    asset: { version: '2.0', generator: 'Usual Office corpus' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
  });
  json += ' '.repeat((4 - (json.length % 4)) % 4);
  const body = Buffer.concat([glbChunk(0x4e4f534a, Buffer.from(json)), glbChunk(0x004e4942, bin)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}

const SALES = [
  ['North', 1200],
  ['South', 950],
  ['East', 1430],
];
const WORKBOOK = xlsx('Sales', SALES);

/** Fallback pictures, drawn as simply as the objects they stand for. */
const GRID_PICTURE = png(120, 60, (x, y) =>
  x % 40 === 0 || y % 20 === 0 || x === 119 || y === 59 ? [80, 80, 80, 255] : [255, 255, 255, 255],
);
const INK_PICTURE = png(120, 60, (x, y) =>
  Math.abs(y - (30 + 20 * Math.sin(x / 12))) < 2 ? [...rgbOf(PALETTE.accent6), 255] : [0, 0, 0, 0],
);
const MODEL_PICTURE = png(80, 80, (x, y) =>
  y >= 10 && y <= 70 && x >= 10 && x - 10 <= ((70 - y) * 60) / 60
    ? [...mix(rgbOf(PALETTE.accent1), rgbOf(PALETTE.accent3), x / 80), 255]
    : [0, 0, 0, 0],
);
const EQUATION_PICTURE = png(60, 30, (x, y) => {
  const cross = x < 24 && y > 8 && (Math.abs(x - (y - 8)) < 2 || Math.abs(x - (30 - y)) < 2);
  const two = x >= 28 && x < 38 && y >= 2 && y < 14 && (y < 4 || y > 11 || x > 35);
  return cross || two ? [0, 0, 0, 255] : [0, 0, 0, 0];
});
const SKETCH_PICTURE = png(PICTURE_SIZE.w, PICTURE_SIZE.h, (x, y) => {
  const edge =
    Math.abs(y - (128 + 10 * Math.sin(x / 15 + 1))) < 1.5 ||
    Math.abs(y - (108 + 14 * Math.sin(x / 22))) < 1.5;
  const sun = Math.abs(Math.hypot(x - 180, y - 45) - 22) < 1.5;
  const v = edge || sun ? 70 : 245 - ((x * 7 + y * 3) % 9);
  return [v, v, v, 255];
});

const UNKNOWN_NS = 'urn:usual-office:corpus:unknown';

function file14() {
  return buildDeck('14-kept-objects.pptx', {
    title: 'Corpus: objects kept with their fallbacks',
    extra: (pres) =>
      pres.child('customXml/item1.xml', null, RT.customXml, (item) => {
        item.child(
          'customXml/itemProps1.xml',
          CT.customXmlProps,
          RT.customXmlProps,
          () =>
            XML_DECL +
            el(
              'ds:datastoreItem',
              {
                'ds:itemID': item.guid('item'),
                'xmlns:ds': 'http://schemas.openxmlformats.org/officeDocument/2006/customXml',
              },
              el('ds:schemaRefs', null, el('ds:schemaRef', { 'ds:uri': UNKNOWN_NS })),
            ),
        );
        return (
          XML_DECL + el('corpus', { xmlns: UNKNOWN_NS }, el('kept', { by: 'SLIDES-PPTX-004' }))
        );
      }),
    slides: [
      (s) =>
        titled(s, 'An OLE workbook, ink and a 3D model', () => {
          const box = inches(0.6, 1.6, 3.6, 1.8);
          const preview = s.image(GRID_PICTURE);
          const workbook = s.embed(
            'ppt/embeddings/Microsoft_Excel_Worksheet.xlsx',
            WORKBOOK,
            RT.package,
          );
          s.child('ppt/drawings/vmlDrawing1.vml', null, RT.vmlDrawing, (vml) =>
            el(
              'xml',
              {
                'xmlns:v': 'urn:schemas-microsoft-com:vml',
                'xmlns:o': 'urn:schemas-microsoft-com:office:office',
              },
              el('o:shapelayout', { 'v:ext': 'edit' }, el('o:idmap', { 'v:ext': 'edit', data: 1 })),
              el(
                'v:shape',
                {
                  id: '_x0000_s1026',
                  style:
                    'position:absolute;left:0;text-align:left;margin-left:43.2pt;margin-top:115.2pt;width:259.2pt;height:129.6pt;z-index:1',
                  'o:ole': '',
                  filled: 'f',
                  stroked: 'f',
                },
                el('v:imagedata', { 'o:relid': vml.image(GRID_PICTURE), 'o:title': '' }),
              ),
            ),
          );
          const ole = (spid) =>
            el(
              'p:oleObj',
              {
                spid,
                name: 'Worksheet',
                'r:id': workbook,
                imgW: box.w,
                imgH: box.h,
                progId: 'Excel.Sheet.12',
              },
              el('p:embed'),
              spid ? null : fallbackPic(s, 0, '', preview, box),
            );
          const ink = s.id();
          const inkRid = s.child(
            'ppt/ink/ink1.xml',
            CT.inkml,
            RT.customXml,
            () =>
              XML_DECL +
              el(
                'inkml:ink',
                { 'xmlns:inkml': 'http://www.w3.org/2003/InkML' },
                el(
                  'inkml:definitions',
                  null,
                  el(
                    'inkml:brush',
                    { 'xml:id': 'br0' },
                    el('inkml:brushProperty', { name: 'width', value: '0.1', units: 'cm' }),
                    el('inkml:brushProperty', { name: 'color', value: `#${PALETTE.accent6}` }),
                  ),
                ),
                el(
                  'inkml:trace',
                  { brushRef: '#br0' },
                  Array.from(
                    { length: 11 },
                    (_, i) => `${i * 300} ${Math.round(1000 + 700 * Math.sin(i / 1.6))}`,
                  ).join(', '),
                ),
              ),
          );
          const inkBox = inches(4.9, 1.6, 3.6, 1.8);
          const model = s.id();
          const modelBox = inches(9.2, 1.4, 2.4, 2.4);
          const modelRid = s.embed('ppt/media/model3d1.glb', glb(), RT.model3d);
          const modelPicture = s.image(MODEL_PICTURE);
          const xf = (b, tag) =>
            el(tag, null, el('a:off', { x: b.x, y: b.y }), el('a:ext', { cx: b.w, cy: b.h }));
          return [
            graphicFrame(s, {
              name: 'Object',
              ...box,
              locks: { noChangeAspect: 1 },
              uri: 'http://schemas.openxmlformats.org/presentationml/2006/ole',
              data: choice(
                'v',
                { 'xmlns:v': 'urn:schemas-microsoft-com:vml' },
                ole('_x0000_s1026'),
                ole(),
              ),
            }),
            choice(
              'p14',
              { 'xmlns:p14': NS.p14 },
              el(
                'p:contentPart',
                { 'p14:bwMode': 'auto', 'r:id': inkRid },
                el(
                  'p14:nvContentPartPr',
                  null,
                  el('p14:cNvPr', { id: ink, name: `Ink ${ink - 1}` }),
                  el('p14:cNvContentPartPr'),
                  el('p14:nvPr'),
                ),
                xf(inkBox, 'p14:xfrm'),
              ),
              fallbackPic(s, ink, `Ink ${ink - 1}`, s.image(INK_PICTURE), inkBox),
            ),
            choice(
              'am3d',
              { 'xmlns:am3d': NS.am3d },
              graphicFrame(
                s,
                {
                  name: '3D Model',
                  ...modelBox,
                  locks: { noGrp: 1, noChangeAspect: 1 },
                  uri: NS.am3d,
                  data: el(
                    'am3d:model3d',
                    { 'r:embed': modelRid },
                    el(
                      'am3d:spPr',
                      null,
                      xf(modelBox, 'a:xfrm'),
                      el('a:prstGeom', { prst: 'rect' }, el('a:avLst')),
                    ),
                    el(
                      'am3d:camera',
                      null,
                      el('am3d:pos', { x: 0, y: 0, z: 68000000 }),
                      el('am3d:up', { dx: 0, dy: 36000000, dz: 0 }),
                      el('am3d:lookAt', { x: 0, y: 0, z: 0 }),
                      el('am3d:perspective', { fov: 2700000 }),
                    ),
                    el(
                      'am3d:trans',
                      null,
                      el('am3d:meterPerModelUnit', { n: 1, d: 1 }),
                      el('am3d:preTrans', { dx: 0, dy: 0, dz: 0 }),
                      el(
                        'am3d:scale',
                        null,
                        ['sx', 'sy', 'sz'].map((k) => el(`am3d:${k}`, { n: 1000000, d: 1000000 })),
                      ),
                      el('am3d:rot', { ax: 0, ay: 0, az: 0 }),
                      el('am3d:postTrans', { dx: 0, dy: 0, dz: 0 }),
                    ),
                    el(
                      'am3d:raster',
                      { rName: 'Office3DRenderer', rVer: '16.0.8326' },
                      el('am3d:blip', { 'r:embed': modelPicture }),
                    ),
                    el('am3d:objViewport', { viewportSz: modelBox.w }),
                  ),
                },
                model,
              ),
              fallbackPic(s, model, `3D Model ${model - 1}`, modelPicture, modelBox),
            ),
            label(s, inches(0.6, 3.5, 3.6, 0.3), 'Excel.Sheet.12 OLE object, VML and picture', 11),
            label(s, inches(4.9, 3.5, 3.6, 0.3), 'ink: p:contentPart in p14', 11),
            label(s, inches(9, 3.9, 2.8, 0.3), '3D model: am3d with a .glb', 11),
          ];
        }),
      (s) =>
        titled(s, 'An equation, an artistic effect and an unknown extension', () => {
          const eqBox = inches(0.8, 1.6, 2, 1);
          const id = s.id();
          const run = (t, italic) =>
            el(
              'm:r',
              null,
              el(
                'a:rPr',
                { lang: 'en-US', i: italic ? 1 : undefined },
                el('a:latin', { typeface: 'Cambria Math' }),
              ),
              el('m:t', null, escText(t)),
            );
          const equation = el(
            'p:sp',
            null,
            el(
              'p:nvSpPr',
              null,
              cNvPr(s, id, `TextBox ${id - 1}`),
              el('p:cNvSpPr', { txBox: 1 }),
              el('p:nvPr'),
            ),
            spPr({ ...eqBox, geom: 'rect', fill: noFill() }),
            el(
              'p:txBody',
              null,
              bodyPr({ wrap: 'none', rtlCol: 0, autofit: 'shape' }),
              el('a:lstStyle'),
              el(
                'a:p',
                null,
                el(
                  'a14:m',
                  null,
                  el(
                    'm:oMathPara',
                    { 'xmlns:m': NS.m },
                    el('m:oMathParaPr', null, el('m:jc', { 'm:val': 'centerGroup' })),
                    el(
                      'm:oMath',
                      null,
                      el(
                        'm:sSup',
                        null,
                        el('m:e', null, run('𝑥', true)),
                        el('m:sup', null, run('2')),
                      ),
                    ),
                  ),
                ),
                el('a:endParaRPr', { lang: 'en-US' }),
              ),
            ),
          );
          const fallback = el(
            'p:sp',
            null,
            el(
              'p:nvSpPr',
              null,
              cNvPr(s, id, `TextBox ${id - 1}`),
              el(
                'p:cNvSpPr',
                { txBox: 1 },
                el('a:spLocks', {
                  noRot: 1,
                  noChangeAspect: 1,
                  noMove: 1,
                  noResize: 1,
                  noEditPoints: 1,
                  noAdjustHandles: 1,
                  noChangeArrowheads: 1,
                  noChangeShapeType: 1,
                  noTextEdit: 1,
                }),
              ),
              el('p:nvPr'),
            ),
            el(
              'p:spPr',
              null,
              xfrm(eqBox),
              el('a:prstGeom', { prst: 'rect' }, el('a:avLst')),
              blipFill('a:blipFill', s.image(EQUATION_PICTURE)),
            ),
            el(
              'p:txBody',
              null,
              el('a:bodyPr'),
              el('a:lstStyle'),
              el(
                'a:p',
                null,
                el('a:r', null, el('a:rPr', { lang: 'en-US' }, noFill()), el('a:t', null, ' ')),
              ),
            ),
          );
          const original = s.rels.add(RT.hdphoto, s.pkg.addMedia(PICTURE, 'png', 'image'));
          return [
            el(
              'mc:AlternateContent',
              { 'xmlns:mc': NS.mc, 'xmlns:a14': NS.a14 },
              el('mc:Choice', { Requires: 'a14' }, equation),
              el('mc:Fallback', null, fallback),
            ),
            pic(s, {
              rId: s.image(SKETCH_PICTURE),
              name: 'Picture with an artistic effect',
              blip: el(
                'a:extLst',
                null,
                el(
                  'a:ext',
                  { uri: '{BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B}' },
                  el(
                    'a14:imgProps',
                    { 'xmlns:a14': NS.a14 },
                    el(
                      'a14:imgLayer',
                      { 'r:embed': original },
                      el('a14:imgEffect', null, el('a14:artisticPencilSketch')),
                    ),
                  ),
                ),
              ),
              ...inches(4.2, 1.5, 3.6, 2.4),
            }),
            sp(s, {
              name: 'Shape with an unknown extension',
              ...inches(9, 1.5, 3.4, 2.4),
              paras: [para('Its p:nvPr holds an extension no one knows')],
              nvPrExt: el(
                'p:extLst',
                null,
                el(
                  'p:ext',
                  { uri: s.guid('unknown ext') },
                  el('uoc:note', { 'xmlns:uoc': UNKNOWN_NS, kept: 'yes' }),
                ),
              ),
            }),
            label(s, inches(0.6, 3.5, 2.4, 0.3), 'OMML in a14:m', 11),
            label(s, inches(4.2, 4.0, 3.6, 0.3), 'a14:artisticPencilSketch over the original', 11),
            label(s, inches(9, 4.0, 3.4, 0.3), 'unknown p:ext; customXml part in the package', 11),
          ];
        }),
    ],
  });
}

/** A chart part with its graphic frame. `workbook` embeds the data; without it the data is literal. */
function chartFrame(s, o) {
  const rId = s.child(`ppt/charts/chart${o.n}.xml`, CT.chart, RT.chart, (c) => {
    const v = (tag, val) => el(`c:${tag}`, { val });
    const strPts = (texts) => [
      v('ptCount', texts.length),
      texts.map((t, i) => el('c:pt', { idx: i }, el('c:v', null, escText(t)))),
    ];
    const numPts = (nums) => [
      el('c:formatCode', null, 'General'),
      v('ptCount', nums.length),
      nums.map((n, i) => el('c:pt', { idx: i }, el('c:v', null, n))),
    ];
    const labels = SALES.map(([t]) => t);
    const nums = SALES.map(([, n]) => n);
    const series = o.workbook
      ? [
          el(
            'c:tx',
            null,
            el(
              'c:strRef',
              null,
              el('c:f', null, 'Sheet1!$B$1'),
              el('c:strCache', null, strPts(['Sales'])),
            ),
          ),
          el('c:spPr', null, solid(sc('accent1'))),
          v('invertIfNegative', 0),
          el(
            'c:cat',
            null,
            el(
              'c:strRef',
              null,
              el('c:f', null, 'Sheet1!$A$2:$A$4'),
              el('c:strCache', null, strPts(labels)),
            ),
          ),
          el(
            'c:val',
            null,
            el(
              'c:numRef',
              null,
              el('c:f', null, 'Sheet1!$B$2:$B$4'),
              el('c:numCache', null, numPts(nums)),
            ),
          ),
        ]
      : [
          el('c:tx', null, el('c:v', null, 'Share')),
          el('c:cat', null, el('c:strLit', null, strPts(labels))),
          el('c:val', null, el('c:numLit', null, numPts(nums))),
        ];
    // The schema allows any unsigned int, but PowerPoint repairs a chart whose axis id is 2^31 or more.
    const [cat, val] = [c.uint('catAx') & 0x7fffffff, c.uint('valAx') & 0x7fffffff];
    const plot =
      o.kind === 'bar'
        ? [
            el(
              'c:barChart',
              null,
              v('barDir', 'col'),
              v('grouping', 'clustered'),
              v('varyColors', 0),
              el('c:ser', null, v('idx', 0), v('order', 0), series),
              v('gapWidth', 219),
              v('overlap', -27),
              v('axId', cat),
              v('axId', val),
            ),
            el(
              'c:catAx',
              null,
              v('axId', cat),
              el('c:scaling', null, v('orientation', 'minMax')),
              v('delete', 0),
              v('axPos', 'b'),
              el('c:numFmt', { formatCode: 'General', sourceLinked: 1 }),
              v('majorTickMark', 'none'),
              v('minorTickMark', 'none'),
              v('tickLblPos', 'nextTo'),
              v('crossAx', val),
              v('crosses', 'autoZero'),
              v('auto', 1),
              v('lblAlgn', 'ctr'),
              v('lblOffset', 100),
              v('noMultiLvlLbl', 0),
            ),
            el(
              'c:valAx',
              null,
              v('axId', val),
              el('c:scaling', null, v('orientation', 'minMax')),
              v('delete', 0),
              v('axPos', 'l'),
              el('c:majorGridlines'),
              el('c:numFmt', { formatCode: 'General', sourceLinked: 1 }),
              v('majorTickMark', 'none'),
              v('minorTickMark', 'none'),
              v('tickLblPos', 'nextTo'),
              v('crossAx', cat),
              v('crosses', 'autoZero'),
              v('crossBetween', 'between'),
            ),
          ]
        : [
            el(
              'c:pieChart',
              null,
              v('varyColors', 1),
              el('c:ser', null, v('idx', 0), v('order', 0), series),
              v('firstSliceAng', 0),
            ),
          ];
    return (
      XML_DECL +
      el(
        'c:chartSpace',
        { 'xmlns:c': NS.c, 'xmlns:a': NS.a, 'xmlns:r': NS.r },
        v('date1904', 0),
        v('lang', 'en-US'),
        v('roundedCorners', 0),
        el(
          'c:chart',
          null,
          v('autoTitleDeleted', 1),
          el('c:plotArea', null, el('c:layout'), plot),
          el('c:legend', null, v('legendPos', o.kind === 'bar' ? 'b' : 'r'), v('overlay', 0)),
          v('plotVisOnly', 1),
          v('dispBlanksAs', 'gap'),
        ),
        o.workbook
          ? el(
              'c:externalData',
              {
                'r:id': c.embed(
                  'ppt/embeddings/Microsoft_Excel_Worksheet.xlsx',
                  WORKBOOK,
                  RT.package,
                ),
              },
              v('autoUpdate', 0),
            )
          : null,
      )
    );
  });
  return graphicFrame(s, {
    name: 'Chart',
    ...o.box,
    uri: NS.c,
    data: el('c:chart', { 'xmlns:c': NS.c, 'r:id': rId }),
  });
}

const chartBox = (x) => ({ x: E(x), y: E(1.3), w: E(5.8), h: E(4.6) });

function file15() {
  return buildDeck('15-charts.pptx', {
    title: 'Corpus: charts',
    slides: [
      (s) =>
        titled(s, 'A column chart with its workbook, and a pie chart with literal data', () => [
          chartFrame(s, { n: 1, kind: 'bar', workbook: true, box: chartBox(0.5) }),
          chartFrame(s, { n: 2, kind: 'pie', box: chartBox(7) }),
        ]),
    ],
  });
}

function file16() {
  const col = E(2);
  const rows = [
    ['Region', 'Q1', 'Q2'],
    ['North', '1,200', '1,310'],
    ['South', '950', '1,020'],
    ['Total', '2,150', '2,330'],
  ].map((cells) => ({ h: 370840, cells }));
  const styled = (s, x, style) =>
    table(s, {
      x: E(x),
      y: E(1.6),
      cols: [col, col / 2, col / 2],
      options: { firstRow: 1, lastRow: 1, bandRow: 1 },
      rows,
      style,
    });
  return buildDeck('16-table-styles.pptx', {
    title: 'Corpus: table styles',
    slides: [
      (s) =>
        titled(s, 'Medium Style 2, Light Style 1 – Accent 1 and No Style, Table Grid', () => [
          styled(s, 0.5, MEDIUM_STYLE_2),
          styled(s, 4.67, LIGHT_STYLE_1_ACCENT_1),
          styled(s, 8.83, TABLE_GRID),
        ]),
    ],
  });
}

/** 01-minimal again, with another slide size, or another main content type. */
function file22() {
  return buildDeck('22-embedded-font.pptx', {
    title: 'An embedded font',
    fonts: [{ typeface: 'Usual Embed Test', ttf: EMBED_TEST }],
    slides: [
      (s) => ({
        layout: 'blank',
        shapes: [
          textAt(s, 1, 1, 11, 1.5, [
            para([{ t: 'Drawn in the embedded font', sz: 40, latin: 'Usual Embed Test' }]),
          ]),
        ],
      }),
    ],
  });
}

function minimalVariant(file, title, extra) {
  return buildDeck(file, {
    title,
    ...extra,
    slides: [(s) => ({ layout: 'title', shapes: placeholders(s, 'title', [title]) })],
  });
}

const sizeVariants = () => [
  ['17-size-4x3.pptx', 'Standard 4:3', { size: { cx: 9144000, cy: 6858000, type: 'screen4x3' } }],
  ['18-size-custom.pptx', 'A custom size, 8 × 8 in', { size: { cx: E(8), cy: E(8) } }],
  ['19-size-portrait.pptx', 'Portrait, 7.5 × 13.333 in', { size: { cx: SLIDE_H, cy: SLIDE_W } }],
  ['20-template.potx', 'A template', { mainType: CT.template }],
  ['21-show.ppsx', 'A show', { mainType: CT.slideshow }],
];

/** Every corpus file, by name, in order. */
export function buildAll() {
  return new Map([
    ['01-minimal.pptx', file01()],
    ['02-layouts.pptx', file02()],
    ['03-preset-shapes.pptx', file03()],
    ['04-fills-lines.pptx', file04()],
    ['05-text.pptx', file05()],
    ['06-tables.pptx', file06()],
    ['07-pictures-media.pptx', file07()],
    ['08-groups-connectors.pptx', file08()],
    ['09-effects.pptx', file09()],
    ['10-structure.pptx', file10()],
    ['11-transitions.pptx', file11()],
    ['12-animations.pptx', file12()],
    ['13-comments.pptx', file13()],
    ['14-kept-objects.pptx', file14()],
    ['15-charts.pptx', file15()],
    ['16-table-styles.pptx', file16()],
    ...sizeVariants().map(([file, title, extra]) => [file, minimalVariant(file, title, extra)]),
    ['22-embedded-font.pptx', file22()],
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const out = resolve(process.argv[2] ?? resolve(here, 'generated'));
  mkdirSync(out, { recursive: true });
  for (const [name, bytes] of buildAll()) {
    writeFileSync(resolve(out, name), bytes);
    process.stdout.write(`${name.padEnd(28)} ${String(bytes.length).padStart(8)} bytes\n`);
  }
}
