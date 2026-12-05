//! Unpacking DEFLATE (RFC 1951), as zip compresses the parts of the files other apps write.
//! Short Huffman codes use an eight-bit lookup. Longer codes use the canonical counts.

/// Lengths of a match, by its symbol (257 to 285): the shortest, and how many bits more.
const LENGTH_BASE: [u16; 29] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
];
const LENGTH_EXTRA: [u8; 29] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
/// Distances back to a match, by its symbol (0 to 29).
const DISTANCE_BASE: [u16; 30] = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
    2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DISTANCE_EXTRA: [u8; 30] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];
/// The order the lengths of the code lengths' code come in.
const CODE_LENGTH_ORDER: [usize; 19] = [
    16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];
const MAX_BITS: usize = 15;

struct Bits<'a> {
    data: &'a [u8],
    at: usize,
    buffer: u32,
    count: u32,
}

impl Bits<'_> {
    fn bits(&mut self, n: u32) -> Result<u32, &'static str> {
        while self.count < n {
            let byte = *self.data.get(self.at).ok_or("it is cut short")?;
            self.at += 1;
            self.buffer |= u32::from(byte) << self.count;
            self.count += 8;
        }
        let value = self.buffer & ((1_u32 << n) - 1);
        self.buffer >>= n;
        self.count -= n;
        Ok(value)
    }

    /// Drops the bits left in the byte being read.
    fn align(&mut self) {
        self.buffer = 0;
        self.count = 0;
    }
}

/// A canonical Huffman code: how many codes each length has, and the symbols by their codes.
struct Huffman {
    counts: [u16; MAX_BITS + 1],
    symbols: Vec<u16>,
    /// Packed (symbol, bit length) for codes up to eight bits, zero for a longer code.
    short: [u16; 256],
}

impl Huffman {
    /// The code for symbols of these lengths (0: no code). One that is over-full is refused;
    /// one short of full is taken, as a distance code of one symbol is.
    fn new(lengths: &[u8]) -> Result<Self, &'static str> {
        let mut counts = [0_u16; MAX_BITS + 1];
        for &length in lengths {
            counts[usize::from(length)] += 1;
        }
        let mut left = 1_i32;
        for &count in &counts[1..] {
            left = (left << 1) - i32::from(count);
            if left < 0 {
                return Err("a code is over-full");
            }
        }
        let mut offsets = [0_u16; MAX_BITS + 2];
        for length in 1..=MAX_BITS {
            offsets[length + 1] = offsets[length] + counts[length];
        }
        let mut symbols = vec![0_u16; lengths.len()];
        for (symbol, &length) in lengths.iter().enumerate() {
            if length != 0 {
                let slot = &mut offsets[usize::from(length)];
                symbols[usize::from(*slot)] = u16::try_from(symbol).unwrap_or(u16::MAX);
                *slot += 1;
            }
        }
        counts[0] = 0;
        let mut short = [0; 256];
        let mut first = 0_u16;
        let mut index = 0;
        for length in 1..=8 {
            first = (first + counts[length - 1]) << 1;
            for n in 0..counts[length] {
                let prefix = (first + n).reverse_bits() >> (16 - length);
                let packed = (symbols[index] << 4) | length as u16;
                for slot in short[usize::from(prefix)..].iter_mut().step_by(1 << length) {
                    *slot = packed;
                }
                index += 1;
            }
        }
        Ok(Self {
            counts,
            symbols,
            short,
        })
    }

    fn decode(&self, bits: &mut Bits) -> Result<u16, &'static str> {
        // Peek without advancing into the next block. bits() still detects a truncated code.
        let byte = bits.data.get(bits.at).copied().unwrap_or(0);
        let prefix = (bits.buffer | (u32::from(byte) << bits.count)) & 255;
        let packed = self.short[prefix as usize];
        if packed != 0 {
            bits.bits(u32::from(packed & 15))?;
            return Ok(packed >> 4);
        }
        let (mut code, mut first, mut index) = (0_i32, 0_i32, 0_i32);
        for &count in &self.counts[1..] {
            code |= i32::try_from(bits.bits(1)?).unwrap_or(0);
            let count = i32::from(count);
            if code - count < first {
                let at = usize::try_from(index + (code - first)).map_err(|_| "a bad code")?;
                return self.symbols.get(at).copied().ok_or("a bad code");
            }
            index += count;
            first = (first + count) << 1;
            code <<= 1;
        }
        Err("a bad code")
    }
}

/// Unpacks raw DEFLATE data that unpacks to `size` bytes, as a zip's directory says.
///
/// # Errors
///
/// Why it cannot be unpacked: damaged, cut short, or larger than `size`.
pub(crate) fn inflate(data: &[u8], size: usize) -> Result<Vec<u8>, &'static str> {
    let mut bits = Bits {
        data,
        at: 0,
        buffer: 0,
        count: 0,
    };
    let mut out = Vec::with_capacity(size);
    loop {
        let last = bits.bits(1)? == 1;
        match bits.bits(2)? {
            0 => {
                bits.align();
                let header = data.get(bits.at..bits.at + 4).ok_or("it is cut short")?;
                let len = u16::from_le_bytes([header[0], header[1]]);
                let nlen = u16::from_le_bytes([header[2], header[3]]);
                if len != !nlen {
                    return Err("a stored block's length is damaged");
                }
                bits.at += 4;
                let block = data
                    .get(bits.at..bits.at + usize::from(len))
                    .ok_or("it is cut short")?;
                bits.at += usize::from(len);
                if out.len() + block.len() > size {
                    return Err("it unpacks larger than it says");
                }
                out.extend_from_slice(block);
            }
            1 => {
                let mut lengths = [0_u8; 288];
                lengths[..144].fill(8);
                lengths[144..256].fill(9);
                lengths[256..280].fill(7);
                lengths[280..].fill(8);
                let literals = Huffman::new(&lengths)?;
                let distances = Huffman::new(&[5; 30])?;
                codes(&mut bits, &mut out, size, &literals, &distances)?;
            }
            2 => {
                let (literals, distances) = dynamic(&mut bits)?;
                codes(&mut bits, &mut out, size, &literals, &distances)?;
            }
            _ => return Err("a block is of no kind"),
        }
        if last {
            return Ok(out);
        }
    }
}

/// A block's own codes, as it gives them.
fn dynamic(bits: &mut Bits) -> Result<(Huffman, Huffman), &'static str> {
    let literal_count = bits.bits(5)? as usize + 257;
    let distance_count = bits.bits(5)? as usize + 1;
    let code_count = bits.bits(4)? as usize + 4;
    if literal_count > 286 || distance_count > 30 {
        return Err("a block has too many codes");
    }
    let mut code_lengths = [0_u8; 19];
    for &at in &CODE_LENGTH_ORDER[..code_count] {
        code_lengths[at] = u8::try_from(bits.bits(3)?).unwrap_or(0);
    }
    let code = Huffman::new(&code_lengths)?;
    let mut lengths = vec![0_u8; literal_count + distance_count];
    let mut at = 0;
    while at < lengths.len() {
        let symbol = code.decode(bits)?;
        let (value, times) = match symbol {
            0..=15 => (u8::try_from(symbol).unwrap_or(0), 1),
            16 => {
                let previous = *lengths[..at].last().ok_or("a length repeats none")?;
                (previous, 3 + bits.bits(2)? as usize)
            }
            17 => (0, 3 + bits.bits(3)? as usize),
            _ => (0, 11 + bits.bits(7)? as usize),
        };
        let slots = lengths
            .get_mut(at..at + times)
            .ok_or("too many lengths are given")?;
        slots.fill(value);
        at += times;
    }
    if lengths[256] == 0 {
        return Err("a block has no end");
    }
    Ok((
        Huffman::new(&lengths[..literal_count])?,
        Huffman::new(&lengths[literal_count..])?,
    ))
}

/// A block's literals and matches, up to its end.
fn codes(
    bits: &mut Bits,
    out: &mut Vec<u8>,
    size: usize,
    literals: &Huffman,
    distances: &Huffman,
) -> Result<(), &'static str> {
    loop {
        let symbol = usize::from(literals.decode(bits)?);
        if symbol == 256 {
            return Ok(());
        }
        if symbol < 256 {
            if out.len() == size {
                return Err("it unpacks larger than it says");
            }
            out.push(u8::try_from(symbol).unwrap_or(0));
            continue;
        }
        let index = symbol - 257;
        let base = *LENGTH_BASE.get(index).ok_or("a bad length")?;
        let length = usize::from(base) + bits.bits(u32::from(LENGTH_EXTRA[index]))? as usize;
        let index = usize::from(distances.decode(bits)?);
        let base = *DISTANCE_BASE.get(index).ok_or("a bad distance")?;
        let distance = usize::from(base) + bits.bits(u32::from(DISTANCE_EXTRA[index]))? as usize;
        if distance > out.len() {
            return Err("a match reaches back before the start");
        }
        if out.len() + length > size {
            return Err("it unpacks larger than it says");
        }
        // An overlapping match repeats its prefix. Each copy makes more of it available.
        let start = out.len() - distance;
        let mut remaining = length;
        while remaining != 0 {
            let count = remaining.min(out.len() - start);
            out.extend_from_within(start..start + count);
            remaining -= count;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fmt::Write;

    use super::*;

    #[test]
    fn prefix_lookup_agrees_with_the_canonical_codes() {
        let mut fixed = [8; 288];
        fixed[144..256].fill(9);
        fixed[256..280].fill(7);
        for lengths in [fixed.as_slice(), &[1, 8, 9, 15]] {
            let lookup = Huffman::new(lengths).unwrap();
            let mut bitwise = Huffman::new(lengths).unwrap();
            bitwise.short.fill(0);
            for prefix in 0..=u8::MAX {
                let data = [prefix, prefix.reverse_bits(), 0xff];
                for len in 1..=data.len() {
                    for skip in 0..8 {
                        let bits = || Bits {
                            data: &data[..len],
                            at: 0,
                            buffer: 0,
                            count: 0,
                        };
                        let (mut a, mut b) = (bits(), bits());
                        a.bits(skip).unwrap();
                        b.bits(skip).unwrap();
                        let decoded = lookup.decode(&mut a);
                        assert_eq!(decoded, bitwise.decode(&mut b));
                        if decoded.is_ok() {
                            assert_eq!((a.at, a.count, a.buffer), (b.at, b.count, b.buffer));
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_fixed_code_block_is_unpacked() {
        let packed = [0xcb, 0x48, 0xcd, 0xc9, 0xc9, 0x57, 0xc8, 0x40, 0x90, 0x00];
        assert_eq!(inflate(&packed, 17).unwrap(), b"hello hello hello");
        assert!(inflate(&packed, 10).is_err(), "larger than it says");
        assert!(inflate(&packed[..5], 17).is_err(), "cut short");
    }

    #[test]
    fn a_stored_block_is_unpacked() {
        let packed = [0x01, 0x03, 0x00, 0xfc, 0xff, b'a', b'b', b'c'];
        assert_eq!(inflate(&packed, 3).unwrap(), b"abc");
        let damaged = [0x01, 0x03, 0x00, 0xfc, 0xfe, b'a', b'b', b'c'];
        assert!(inflate(&damaged, 3).is_err());
    }

    #[test]
    fn a_dynamic_code_block_is_unpacked() {
        // Forty numbered sentences, deflated by zlib at level 9: one block with its own codes.
        let packed = [
            0x95, 0xd4, 0xc9, 0x0d, 0xc2, 0x50, 0x10, 0x04, 0xd1, 0x54, 0x26, 0x02, 0xc4, 0x74,
            0xb3, 0xe6, 0xe1, 0x04, 0x58, 0x6c, 0x76, 0x3e, 0x18, 0xcc, 0xe2, 0xe8, 0x21, 0x00,
            0x84, 0x54, 0xf7, 0xba, 0x3d, 0x75, 0x57, 0xdb, 0x3a, 0xae, 0xdd, 0x6e, 0x75, 0x88,
            0x65, 0x5b, 0x9e, 0xe7, 0x68, 0xca, 0x2b, 0x86, 0xb1, 0xef, 0x4e, 0x97, 0x5b, 0x94,
            0x47, 0xdd, 0xc6, 0xfd, 0x1b, 0x1c, 0x17, 0xfd, 0x3b, 0xd6, 0x65, 0x33, 0x88, 0xea,
            0x47, 0x9e, 0x2c, 0x17, 0xcb, 0xcd, 0xf2, 0x11, 0xcb, 0xc7, 0x2c, 0x9f, 0xb0, 0x7c,
            0xca, 0xf2, 0x19, 0xcb, 0xe7, 0x90, 0x89, 0xb2, 0x42, 0xd7, 0x84, 0xb0, 0x09, 0x65,
            0x13, 0xd2, 0x26, 0xb4, 0x4d, 0x88, 0x9b, 0x50, 0x37, 0x21, 0x6f, 0x42, 0x5f, 0x41,
            0x5f, 0xd1, 0xdd, 0x42, 0x5f, 0x41, 0x5f, 0x41, 0x5f, 0x41, 0x5f, 0x41, 0x5f, 0x41,
            0x5f, 0x41, 0x5f, 0x41, 0x5f, 0x43, 0x5f, 0x43, 0x5f, 0xd3, 0x63, 0x86, 0xbe, 0x86,
            0xbe, 0x86, 0xbe, 0x86, 0xbe, 0x86, 0xbe, 0x86, 0xbe, 0xfe, 0xe3, 0xfb, 0x01,
        ];
        let text = (0..40).fold(String::new(), |mut text, i| {
            write!(text, "The quick brown fox {i} jumps over the lazy dog. ").unwrap();
            text
        });
        assert_eq!(inflate(&packed, text.len()).unwrap(), text.as_bytes());
    }
}
