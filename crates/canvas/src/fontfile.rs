//! A font file's face, read from its tables (CANVAS-MODEL-017): the name table's typographic
//! family, else its family; the OS/2 weight class, or the `fvar` `wght` axis for a range; italic
//! from OS/2 and `head`. TrueType, OpenType and WOFF are read; WOFF2 (Brotli) is not.

use crate::model::{FontFace, FontStyle};

/// What a font file says of its face, each part `None` when it is not read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ReadFace {
    pub family: Option<String>,
    pub weight: Option<String>,
    pub style: Option<FontStyle>,
}

impl ReadFace {
    /// The whole face, when every part was read.
    pub fn face(self) -> Option<FontFace> {
        Some(FontFace {
            family: self.family?,
            weight: self.weight?,
            style: self.style?,
            variation_settings: None,
        })
    }
}

/// The face a font file of type `mime` describes; `None` when its tables are not read.
pub fn read(mime: &str, bytes: &[u8]) -> Option<ReadFace> {
    let tables = match mime {
        "font/ttf" | "font/otf" => sfnt_tables(bytes)?,
        "font/woff" => woff_tables(bytes)?,
        _ => return None,
    };
    let get = |tag: &[u8; 4]| {
        tables
            .iter()
            .find(|(t, _)| t == tag)
            .map(|(_, b)| b.as_slice())
    };
    let family = get(b"name").and_then(family_name);
    let os2 = get(b"OS/2");
    let range = get(b"fvar").and_then(weight_axis);
    let weight = range
        .map(|(a, b)| {
            if a == b {
                a.to_string()
            } else {
                format!("{a} {b}")
            }
        })
        .or_else(|| {
            os2.and_then(|t| u16_at(t, 4))
                .map(|w| if w == 0 { 400 } else { u32::from(w).min(1000) }.to_string())
        });
    let italic_os2 = os2.and_then(|t| u16_at(t, 62)).map(|s| s & 0x0201 != 0);
    let italic_head = get(b"head")
        .and_then(|t| u16_at(t, 44))
        .map(|s| s & 0x02 != 0);
    let style = match (italic_os2, italic_head) {
        (None, None) => None,
        (a, b) => Some(if a.unwrap_or(false) || b.unwrap_or(false) {
            FontStyle::Italic
        } else {
            FontStyle::Normal
        }),
    };
    Some(ReadFace {
        family,
        weight,
        style,
    })
}

fn u16_at(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*b.get(at)?, *b.get(at + 1)?]))
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

/// The tables a face is read from.
const WANTED: [&[u8; 4]; 4] = [b"name", b"OS/2", b"head", b"fvar"];

fn sfnt_tables(b: &[u8]) -> Option<Vec<([u8; 4], Vec<u8>)>> {
    let count = usize::from(u16_at(b, 4)?);
    let mut out = Vec::new();
    for i in 0..count {
        let at = 12 + i * 16;
        let tag: [u8; 4] = b.get(at..at + 4)?.try_into().ok()?;
        if !WANTED.contains(&&tag) {
            continue;
        }
        let offset = u32_at(b, at + 8)? as usize;
        let len = u32_at(b, at + 12)? as usize;
        out.push((tag, b.get(offset..offset.checked_add(len)?)?.to_vec()));
    }
    Some(out)
}

fn woff_tables(b: &[u8]) -> Option<Vec<([u8; 4], Vec<u8>)>> {
    let count = usize::from(u16_at(b, 12)?);
    let mut out = Vec::new();
    for i in 0..count {
        let at = 44 + i * 20;
        let tag: [u8; 4] = b.get(at..at + 4)?.try_into().ok()?;
        if !WANTED.contains(&&tag) {
            continue;
        }
        let offset = u32_at(b, at + 4)? as usize;
        let comp = u32_at(b, at + 8)? as usize;
        let orig = u32_at(b, at + 12)? as usize;
        let data = b.get(offset..offset.checked_add(comp)?)?;
        let table = if comp < orig {
            zlib(data, orig)?
        } else {
            data.to_vec()
        };
        out.push((tag, table));
    }
    Some(out)
}

/// The family: name id 16 (typographic family), else 1; Windows English first, then any
/// Windows or Unicode record, then Macintosh Roman.
fn family_name(t: &[u8]) -> Option<String> {
    let count = usize::from(u16_at(t, 2)?);
    let strings = usize::from(u16_at(t, 4)?);
    for id in [16, 1] {
        let mut best: Option<(u8, String)> = None;
        for i in 0..count {
            let at = 6 + i * 12;
            let (Some(platform), Some(language), Some(name_id), Some(len), Some(offset)) = (
                u16_at(t, at),
                u16_at(t, at + 4),
                u16_at(t, at + 6),
                u16_at(t, at + 8),
                u16_at(t, at + 10),
            ) else {
                break;
            };
            if name_id != id {
                continue;
            }
            let start = strings + usize::from(offset);
            let Some(raw) = t.get(start..start + usize::from(len)) else {
                continue;
            };
            let (rank, text) = match platform {
                3 | 0 => {
                    let units: Vec<u16> = raw
                        .chunks_exact(2)
                        .map(|c| u16::from_be_bytes([c[0], c[1]]))
                        .collect();
                    let rank = u8::from(!(platform == 3 && language == 0x409));
                    (rank, String::from_utf16_lossy(&units))
                }
                1 => (2, raw.iter().map(|&c| char::from(c)).collect()),
                _ => continue,
            };
            let text = text.trim().to_owned();
            if !text.is_empty() && best.as_ref().is_none_or(|(r, _)| rank < *r) {
                best = Some((rank, text));
            }
        }
        if let Some((_, text)) = best {
            return Some(text.chars().take(100).collect());
        }
    }
    None
}

/// The `wght` axis's minimum and maximum, rounded and kept to 1–1000.
fn weight_axis(t: &[u8]) -> Option<(u32, u32)> {
    let axes = usize::from(u16_at(t, 4)?);
    let count = usize::from(u16_at(t, 8)?);
    let size = usize::from(u16_at(t, 10)?);
    let fixed = |at: usize| -> Option<u32> {
        #[allow(clippy::cast_possible_wrap)]
        let v = u32_at(t, at)? as i32;
        #[allow(clippy::cast_sign_loss, clippy::cast_possible_truncation)]
        Some((f64::from(v) / 65536.0).round().clamp(1.0, 1000.0) as u32)
    };
    for i in 0..count {
        let at = axes + i * size;
        if t.get(at..at + 4)? == b"wght" {
            return Some((fixed(at + 4)?, fixed(at + 12)?));
        }
    }
    None
}

/// A zlib stream's data, at most `limit` bytes.
fn zlib(data: &[u8], limit: usize) -> Option<Vec<u8>> {
    let (cmf, flg) = (*data.first()?, *data.get(1)?);
    if cmf & 0x0F != 8 || (u16::from(cmf) << 8 | u16::from(flg)) % 31 != 0 || flg & 0x20 != 0 {
        return None;
    }
    inflate(&data[2..], limit)
}

/// The bits of a DEFLATE stream, least significant first.
struct Bits<'a> {
    data: &'a [u8],
    at: usize,
    bit: u32,
}

impl Bits<'_> {
    fn take(&mut self, n: u32) -> Option<u32> {
        let mut v = 0;
        for i in 0..n {
            let byte = *self.data.get(self.at)?;
            v |= u32::from((byte >> self.bit) & 1) << i;
            self.bit += 1;
            if self.bit == 8 {
                self.bit = 0;
                self.at += 1;
            }
        }
        Some(v)
    }
}

/// A canonical Huffman code: the count of codes of each length, and the symbols in order.
struct Huffman {
    counts: [u16; 16],
    symbols: Vec<u16>,
}

impl Huffman {
    fn new(lengths: &[u8]) -> Self {
        let mut counts = [0u16; 16];
        for &l in lengths {
            counts[usize::from(l)] += 1;
        }
        counts[0] = 0;
        let mut offsets = [0u16; 16];
        for i in 1..16 {
            offsets[i] = offsets[i - 1] + counts[i - 1];
        }
        let mut symbols = vec![0u16; lengths.len()];
        for (s, &l) in lengths.iter().enumerate() {
            if l != 0 {
                #[allow(clippy::cast_possible_truncation)]
                {
                    symbols[usize::from(offsets[usize::from(l)])] = s as u16;
                }
                offsets[usize::from(l)] += 1;
            }
        }
        Huffman { counts, symbols }
    }

    fn decode(&self, bits: &mut Bits<'_>) -> Option<u16> {
        let (mut code, mut first, mut index) = (0i32, 0i32, 0i32);
        for len in 1..16 {
            code |= i32::try_from(bits.take(1)?).ok()?;
            let count = i32::from(self.counts[len]);
            if code - count < first {
                return self
                    .symbols
                    .get(usize::try_from(index + (code - first)).ok()?)
                    .copied();
            }
            index += count;
            first += count;
            first <<= 1;
            code <<= 1;
        }
        None
    }
}

const LENGTH_BASE: [u16; 29] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
];
const LENGTH_EXTRA: [u8; 29] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE: [u16; 30] = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
    2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA: [u8; 30] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];

/// A raw DEFLATE stream (RFC 1951), at most `limit` bytes out.
fn inflate(data: &[u8], limit: usize) -> Option<Vec<u8>> {
    let mut bits = Bits {
        data,
        at: 0,
        bit: 0,
    };
    let mut out: Vec<u8> = Vec::with_capacity(limit.min(1 << 20));
    loop {
        let last = bits.take(1)? == 1;
        match bits.take(2)? {
            0 => {
                if bits.bit != 0 {
                    bits.bit = 0;
                    bits.at += 1;
                }
                let len = usize::from(u16_at_le(data, bits.at)?);
                bits.at += 4;
                out.extend_from_slice(data.get(bits.at..bits.at + len)?);
                bits.at += len;
            }
            kind @ (1 | 2) => {
                let (lit, dist) = if kind == 1 {
                    let mut l = [8u8; 288];
                    l[144..256].fill(9);
                    l[256..280].fill(7);
                    (Huffman::new(&l), Huffman::new(&[5u8; 30]))
                } else {
                    dynamic(&mut bits)?
                };
                loop {
                    let sym = lit.decode(&mut bits)?;
                    match sym {
                        0..=255 => {
                            #[allow(clippy::cast_possible_truncation)]
                            out.push(sym as u8);
                        }
                        256 => break,
                        _ => {
                            let i = usize::from(sym - 257);
                            let len = usize::from(*LENGTH_BASE.get(i)?)
                                + bits.take(u32::from(LENGTH_EXTRA[i]))? as usize;
                            let d = usize::from(dist.decode(&mut bits)?);
                            let back = usize::from(*DIST_BASE.get(d)?)
                                + bits.take(u32::from(DIST_EXTRA[d]))? as usize;
                            if back > out.len() {
                                return None;
                            }
                            let from = out.len() - back;
                            for k in 0..len {
                                out.push(out[from + k]);
                            }
                        }
                    }
                    if out.len() > limit {
                        return None;
                    }
                }
            }
            _ => return None,
        }
        if out.len() > limit {
            return None;
        }
        if last {
            return Some(out);
        }
    }
}

fn u16_at_le(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*b.get(at)?, *b.get(at + 1)?]))
}

/// A dynamic block's literal/length and distance codes.
fn dynamic(bits: &mut Bits<'_>) -> Option<(Huffman, Huffman)> {
    const ORDER: [usize; 19] = [
        16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
    ];
    let hlit = bits.take(5)? as usize + 257;
    let hdist = bits.take(5)? as usize + 1;
    let hclen = bits.take(4)? as usize + 4;
    let mut code_lengths = [0u8; 19];
    for &i in ORDER.iter().take(hclen) {
        #[allow(clippy::cast_possible_truncation)]
        {
            code_lengths[i] = bits.take(3)? as u8;
        }
    }
    let code = Huffman::new(&code_lengths);
    let mut lengths: Vec<u8> = Vec::with_capacity(hlit + hdist);
    while lengths.len() < hlit + hdist {
        let sym = code.decode(bits)?;
        let (value, repeat) = match sym {
            0..=15 => {
                #[allow(clippy::cast_possible_truncation)]
                let v = sym as u8;
                (v, 1)
            }
            16 => (*lengths.last()?, 3 + bits.take(2)? as usize),
            17 => (0, 3 + bits.take(3)? as usize),
            18 => (0, 11 + bits.take(7)? as usize),
            _ => return None,
        };
        lengths.extend(std::iter::repeat_n(value, repeat));
    }
    if lengths.len() != hlit + hdist {
        return None;
    }
    Some((
        Huffman::new(&lengths[..hlit]),
        Huffman::new(&lengths[hlit..]),
    ))
}
