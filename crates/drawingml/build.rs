//! Packs the standard's preset geometry and text warp definitions (`data/`) for the engine:
//! white space between elements and the namespace declaration repeated on every list are left
//! out, and the rest is deflated, so the wasm build carries a small fraction of the 600 KB of
//! XML. The same files always give the same bytes.

use std::fmt::Write as _;
use std::path::PathBuf;

const NS: &str = " xmlns=\"http://schemas.openxmlformats.org/drawingml/2006/main\"";

fn main() {
    let out = PathBuf::from(std::env::var("OUT_DIR").expect("cargo sets OUT_DIR"));
    let mut sizes = String::new();
    for (file, name) in [
        ("presetShapeDefinitions.xml", "shapes"),
        ("presetTextWarpDefinitions.xml", "warps"),
    ] {
        let path = format!("data/{file}");
        println!("cargo:rerun-if-changed={path}");
        let text = std::fs::read_to_string(&path).expect("the preset data is in data/");
        let mut xml = minify(&text);
        if name == "shapes" {
            // What the standard's file lacks (see data/supplement.xml), added before its end.
            println!("cargo:rerun-if-changed=data/supplement.xml");
            let extra =
                std::fs::read_to_string("data/supplement.xml").expect("data/supplement.xml");
            let extra = minify(&strip_comments(&extra));
            let inner = &extra
                [extra.find('>').map_or(0, |i| i + 1)..extra.rfind("</").unwrap_or(extra.len())];
            let end = xml.rfind("</").expect("a root element");
            xml.insert_str(end, inner);
        }
        let packed = deflate(xml.as_bytes());
        std::fs::write(out.join(format!("{name}.deflate")), packed).expect("OUT_DIR is writable");
        let upper = name.to_uppercase();
        let _ = writeln!(sizes, "pub const {upper}_SIZE: usize = {};", xml.len());
        let mut entries = index_children(&xml);
        entries.sort_by(|a, b| a.0.cmp(&b.0));
        let _ = writeln!(sizes, "pub const {upper}_COUNT: usize = {};", entries.len());
        let _ = writeln!(
            sizes,
            "pub const {upper}_ENTRIES: [(&str, usize, usize); {}] = [",
            entries.len()
        );
        for (tag, start, end) in &entries {
            let _ = writeln!(sizes, "    ({tag:?}, {start}, {end}),");
        }
        let _ = writeln!(sizes, "];");
    }
    println!("cargo:rerun-if-changed=build.rs");
    std::fs::write(out.join("sizes.rs"), sizes).expect("OUT_DIR is writable");
}

/// Finds the `(local_name, start, end)` byte range of every direct child element of the root
/// element in a minified XML document (no comments, no CDATA, no processing instructions).
fn index_children(xml: &str) -> Vec<(String, usize, usize)> {
    let bytes = xml.as_bytes();
    let mut i = xml.find('>').expect("root start tag") + 1;
    let mut out = Vec::new();
    while i < bytes.len() {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        if i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            // Closing tag of root element.
            break;
        }
        let start = i;
        let name_start = i + 1;
        let mut j = name_start;
        while j < bytes.len() && !matches!(bytes[j], b' ' | b'>' | b'/' | b'\t' | b'\n' | b'\r') {
            j += 1;
        }
        let raw_name = &xml[name_start..j];
        let local = raw_name.rsplit(':').next().unwrap_or(raw_name).to_owned();
        // Walk to matching end tag (or self-closing `/>`).
        let mut depth = 0usize;
        let mut pos = start;
        let end = loop {
            let lt = xml[pos..].find('<').expect("xml tag") + pos;
            let gt = xml[lt..].find('>').expect("xml tag end") + lt;
            if bytes[lt + 1] == b'/' {
                depth -= 1;
                if depth == 0 {
                    break gt + 1;
                }
            } else if bytes[gt - 1] == b'/' {
                if depth == 0 {
                    break gt + 1;
                }
            } else {
                depth += 1;
            }
            pos = gt + 1;
        };
        out.push((local, start, end));
        i = end;
    }
    out
}

fn strip_comments(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find("<!--") {
        out.push_str(&rest[..i]);
        rest = rest[i..].find("-->").map_or("", |j| &rest[i + j + 3..]);
    }
    out.push_str(rest);
    out
}

/// The definitions without the byte order mark, the declaration, white space between elements
/// or the repeated namespace, which goes once on the root so every element keeps it.
fn minify(text: &str) -> String {
    let text = text.trim_start_matches('\u{feff}');
    let text = match text.find("?>") {
        Some(end) if text.starts_with("<?xml") => &text[end + 2..],
        _ => text,
    };
    let mut out = String::with_capacity(text.len() / 2);
    let mut between = false;
    for c in text.trim().chars() {
        match c {
            '>' => {
                out.push('>');
                between = true;
            }
            '<' => {
                if between {
                    // Drop the white space just written between two elements.
                    while out.ends_with(char::is_whitespace) {
                        out.pop();
                    }
                }
                between = false;
                out.push('<');
            }
            c if between && c.is_whitespace() => {
                if !out.ends_with('>') {
                    out.push(c);
                }
            }
            c => {
                between = false;
                out.push(c);
            }
        }
    }
    let mut out = out.replace(NS, "").replace(" />", "/>");
    if let Some(end) = out.find('>') {
        out.insert_str(end, NS);
    }
    out
}

/// Deflate (RFC 1951) with the fixed Huffman codes and LZ77 matches found through hash chains.
fn deflate(data: &[u8]) -> Vec<u8> {
    const WINDOW: usize = 32 * 1024;
    let mut bits = BitWriter::default();
    bits.put(1, 1); // the last block
    bits.put(1, 2); // fixed codes
    let mut head = vec![usize::MAX; 1 << 15];
    let mut prev = vec![usize::MAX; data.len()];
    let hash = |i: usize| -> usize {
        let h = (u32::from(data[i]) << 10) ^ (u32::from(data[i + 1]) << 5) ^ u32::from(data[i + 2]);
        (h as usize) & ((1 << 15) - 1)
    };
    let mut i = 0;
    let insert = |i: usize, head: &mut Vec<usize>, prev: &mut Vec<usize>| {
        if i + 2 < data.len() {
            let h = hash(i);
            prev[i] = head[h];
            head[h] = i;
        }
    };
    while i < data.len() {
        let mut best = (0, 0);
        if i + 2 < data.len() {
            let mut candidate = head[hash(i)];
            let mut tries = 128;
            while candidate != usize::MAX && i - candidate <= WINDOW && tries > 0 {
                let max = (data.len() - i).min(258);
                let len = (0..max)
                    .take_while(|&k| data[candidate + k] == data[i + k])
                    .count();
                if len > best.0 {
                    best = (len, i - candidate);
                    if len == max {
                        break;
                    }
                }
                candidate = prev[candidate];
                tries -= 1;
            }
        }
        if best.0 >= 3 {
            bits.length(best.0);
            bits.distance(best.1);
            for k in i..i + best.0 {
                insert(k, &mut head, &mut prev);
            }
            i += best.0;
        } else {
            bits.literal(u16::from(data[i]));
            insert(i, &mut head, &mut prev);
            i += 1;
        }
    }
    bits.literal(256);
    bits.finish()
}

#[derive(Default)]
struct BitWriter {
    out: Vec<u8>,
    buffer: u64,
    count: u32,
}

const LENGTH_BASE: [u16; 29] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
];
const LENGTH_EXTRA: [u32; 29] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE: [u32; 30] = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
    2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA: [u32; 30] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];

impl BitWriter {
    /// Bits least significant first, as deflate packs everything but Huffman codes.
    fn put(&mut self, value: u32, count: u32) {
        self.buffer |= u64::from(value) << self.count;
        self.count += count;
        while self.count >= 8 {
            self.out.push(self.buffer as u8);
            self.buffer >>= 8;
            self.count -= 8;
        }
    }

    /// A Huffman code, most significant bit first.
    fn code(&mut self, code: u32, len: u32) {
        let reversed = code.reverse_bits() >> (32 - len);
        self.put(reversed, len);
    }

    /// A literal or length symbol in the fixed code.
    fn literal(&mut self, symbol: u16) {
        let s = u32::from(symbol);
        match s {
            0..=143 => self.code(0x30 + s, 8),
            144..=255 => self.code(0x190 + s - 144, 9),
            256..=279 => self.code(s - 256, 7),
            _ => self.code(0xC0 + s - 280, 8),
        }
    }

    fn length(&mut self, len: usize) {
        let i = LENGTH_BASE
            .iter()
            .rposition(|&b| usize::from(b) <= len)
            .expect("lengths are 3 or more");
        self.literal(257 + i as u16);
        self.put((len - usize::from(LENGTH_BASE[i])) as u32, LENGTH_EXTRA[i]);
    }

    fn distance(&mut self, dist: usize) {
        let i = DIST_BASE
            .iter()
            .rposition(|&b| b as usize <= dist)
            .expect("distances are 1 or more");
        self.code(i as u32, 5);
        self.put(dist as u32 - DIST_BASE[i], DIST_EXTRA[i]);
    }

    fn finish(mut self) -> Vec<u8> {
        if self.count > 0 {
            self.out.push(self.buffer as u8);
        }
        self.out
    }
}
