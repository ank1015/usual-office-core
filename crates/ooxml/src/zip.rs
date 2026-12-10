//! Zip archives, as Office's files are (APPNOTE 6.3): written with XML/text parts DEFLATE-
//! compressed (method 8, level 6) and already-compressed media parts stored (method 0), and read
//! whether a part is stored or deflated.
//!
//! What is written is the same for the same parts: every part has one fixed time, as the engine
//! has no clock (1980-01-01 00:00, the first a zip can say).

use usual_base::inflate;

const LOCAL: u32 = 0x0403_4b50;
const CENTRAL: u32 = 0x0201_4b50;
const END: u32 = 0x0605_4b50;
/// 2.0: what a reader needs for a stored or deflated part.
const VERSION: u16 = 20;
const STORED: u16 = 0;
const DEFLATED: u16 = 8;
/// 1980-01-01, as MS-DOS writes a date: years since 1980, month, day.
const DATE: u16 = (1 << 5) | 1;
/// The most a part may hold, unpacked: far above any document's, and below what would run a
/// browser's memory out.
const MAX_PART: usize = 256 * 1024 * 1024;

/// The CRC-32 of bytes, as zip's (ISO 3309, the reflected polynomial `0xEDB88320`).
///
/// Every part written or read is checked, so this is computed eight bytes at a time
/// ("slicing-by-8"): table `k` holds the CRC of a byte followed by `k` zero bytes, and the eight
/// lookups of a step are independent. The tables are built on first use rather than kept in the
/// engine's binary.
pub fn crc32(bytes: &[u8]) -> u32 {
    static TABLES: std::sync::OnceLock<[[u32; 256]; 8]> = std::sync::OnceLock::new();
    let tables = TABLES.get_or_init(|| {
        let mut tables = [[0_u32; 256]; 8];
        for (n, entry) in (0_u32..).zip(&mut tables[0]) {
            let mut c = n;
            for _ in 0..8 {
                c = if c & 1 == 1 {
                    0xEDB8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                };
            }
            *entry = c;
        }
        for k in 1..8 {
            for n in 0..256 {
                let c = tables[k - 1][n];
                tables[k][n] = tables[0][usize::from(c as u8)] ^ (c >> 8);
            }
        }
        tables
    });
    let mut crc = 0xFFFF_FFFF_u32;
    let mut chunks = bytes.chunks_exact(8);
    for chunk in &mut chunks {
        let [a, b, c, d] =
            (crc ^ u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])).to_le_bytes();
        crc = tables[7][usize::from(a)]
            ^ tables[6][usize::from(b)]
            ^ tables[5][usize::from(c)]
            ^ tables[4][usize::from(d)]
            ^ tables[3][usize::from(chunk[4])]
            ^ tables[2][usize::from(chunk[5])]
            ^ tables[1][usize::from(chunk[6])]
            ^ tables[0][usize::from(chunk[7])];
    }
    for &byte in chunks.remainder() {
        crc = tables[0][usize::from(crc as u8 ^ byte)] ^ (crc >> 8);
    }
    crc ^ 0xFFFF_FFFF
}

/// A zip being written: its parts in the order they are added.
#[derive(Debug, Default)]
pub struct Writer {
    out: Vec<u8>,
    central: Vec<u8>,
    count: u16,
}

fn put16(out: &mut Vec<u8>, n: u16) {
    out.extend_from_slice(&n.to_le_bytes());
}

fn put32(out: &mut Vec<u8>, n: u32) {
    out.extend_from_slice(&n.to_le_bytes());
}

fn is_precompressed(name: &str) -> bool {
    let Some((_, ext)) = name.rsplit_once('.') else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "mp4" | "mp3" | "woff2"
    )
}

impl Writer {
    /// Adds a part, DEFLATE-compressing XML/text parts (method 8, level 6) when that saves space
    /// and keeping already-compressed media files stored (method 0). Its name and size are a
    /// document's, far below zip's limits (65,535 parts, 4 GB).
    ///
    /// # Panics
    /// Panics if a part, name, or archive exceeds the classic ZIP limits.
    pub fn add(&mut self, name: &str, bytes: &[u8]) {
        let crc = crc32(bytes);
        let size = u32::try_from(bytes.len()).expect("a part below 4 GB");
        let name_len = u16::try_from(name.len()).expect("a part's name below 64 KB");
        let offset = u32::try_from(self.out.len()).expect("a zip below 4 GB");

        let compressed = if !bytes.is_empty() && !is_precompressed(name) {
            let deflated = miniz_oxide::deflate::compress_to_vec(bytes, 6);
            (deflated.len() < bytes.len()).then_some(deflated)
        } else {
            None
        };
        let (method, payload): (u16, &[u8]) = match compressed.as_deref() {
            Some(data) => (DEFLATED, data),
            None => (STORED, bytes),
        };
        let packed = u32::try_from(payload.len()).expect("a part below 4 GB");

        // The local header and the central directory's say the same of the part.
        let common = |out: &mut Vec<u8>| {
            put16(out, VERSION);
            put16(out, 0); // flags
            put16(out, method);
            put16(out, 0); // time: 00:00:00
            put16(out, DATE);
            put32(out, crc);
            put32(out, packed);
            put32(out, size);
            put16(out, name_len);
            put16(out, 0); // extra field
        };
        put32(&mut self.out, LOCAL);
        common(&mut self.out);
        self.out.extend_from_slice(name.as_bytes());
        self.out.extend_from_slice(payload);

        put32(&mut self.central, CENTRAL);
        put16(&mut self.central, VERSION); // made by: MS-DOS, 2.0
        common(&mut self.central);
        put16(&mut self.central, 0); // comment
        put16(&mut self.central, 0); // disk
        put16(&mut self.central, 0); // internal attributes
        put32(&mut self.central, 0); // external attributes
        put32(&mut self.central, offset);
        self.central.extend_from_slice(name.as_bytes());
        self.count += 1;
    }

    /// The zip's bytes.
    ///
    /// # Panics
    /// Panics when the archive or central directory exceeds 4 GB.
    pub fn finish(mut self) -> Vec<u8> {
        let offset = u32::try_from(self.out.len()).expect("a zip below 4 GB");
        let size = u32::try_from(self.central.len()).expect("a zip below 4 GB");
        self.out.append(&mut self.central);
        put32(&mut self.out, END);
        put16(&mut self.out, 0); // this disk
        put16(&mut self.out, 0); // the central directory's disk
        put16(&mut self.out, self.count);
        put16(&mut self.out, self.count);
        put32(&mut self.out, size);
        put32(&mut self.out, offset);
        put16(&mut self.out, 0); // comment
        self.out
    }
}

/// A part of a zip, as its central directory gives it.
#[derive(Debug)]
struct Entry {
    name: String,
    method: u16,
    crc: u32,
    packed: usize,
    size: usize,
    header: usize,
}

/// A zip being read.
#[derive(Debug)]
pub struct Archive<'a> {
    bytes: &'a [u8],
    entries: Vec<Entry>,
}

fn u16_at(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(bytes.get(at..at + 2)?.try_into().ok()?))
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

fn size_at(bytes: &[u8], at: usize) -> Option<usize> {
    usize::try_from(u32_at(bytes, at)?).ok()
}

impl<'a> Archive<'a> {
    /// Reads a zip's central directory.
    ///
    /// # Errors
    ///
    /// Why it is not a zip this can read: not one, cut short, or split across disks or zip64.
    pub fn new(bytes: &'a [u8]) -> Result<Self, String> {
        let short = || "the file is cut short".to_owned();
        // The end record is the last 22 bytes, unless a comment (up to 64 KB) follows it.
        let end = (0..=bytes.len().saturating_sub(22))
            .rev()
            .take(22 + 65_535)
            .find(|&at| u32_at(bytes, at) == Some(END))
            .ok_or_else(|| "it is not a zip file".to_owned())?;
        let count = u16_at(bytes, end + 10).ok_or_else(short)?;
        let offset = size_at(bytes, end + 16).ok_or_else(short)?;
        if u16_at(bytes, end + 4) != Some(0) || u16_at(bytes, end + 6) != Some(0) {
            return Err("it is a zip split across disks".to_owned());
        }
        if count == u16::MAX || offset == 0xFFFF_FFFF {
            return Err("it is a zip64 file, which is not read".to_owned());
        }
        let mut entries = Vec::with_capacity(usize::from(count));
        let mut at = offset;
        for _ in 0..count {
            if u32_at(bytes, at) != Some(CENTRAL) {
                return Err("its list of parts is damaged".to_owned());
            }
            let flags = u16_at(bytes, at + 8).ok_or_else(short)?;
            let method = u16_at(bytes, at + 10).ok_or_else(short)?;
            let crc = u32_at(bytes, at + 16).ok_or_else(short)?;
            let packed = size_at(bytes, at + 20).ok_or_else(short)?;
            let size = size_at(bytes, at + 24).ok_or_else(short)?;
            let name_len = usize::from(u16_at(bytes, at + 28).ok_or_else(short)?);
            let extra_len = usize::from(u16_at(bytes, at + 30).ok_or_else(short)?);
            let comment_len = usize::from(u16_at(bytes, at + 32).ok_or_else(short)?);
            let header = size_at(bytes, at + 42).ok_or_else(short)?;
            let name = bytes.get(at + 46..at + 46 + name_len).ok_or_else(short)?;
            if flags & 1 == 1 {
                return Err("it is encrypted".to_owned());
            }
            if packed == 0xFFFF_FFFF || size == 0xFFFF_FFFF || header == 0xFFFF_FFFF {
                return Err("it is a zip64 file, which is not read".to_owned());
            }
            entries.push(Entry {
                name: String::from_utf8_lossy(name).into_owned(),
                method,
                crc,
                packed,
                size,
                header,
            });
            at += 46 + name_len + extra_len + comment_len;
        }
        Ok(Self { bytes, entries })
    }

    /// The names of its parts, in order.
    pub fn names(&self) -> Vec<&str> {
        self.entries.iter().map(|e| e.name.as_str()).collect()
    }

    /// A part's bytes, found by its name as Office's are, whatever its letters' case: `None`
    /// when it has none of that name.
    ///
    /// # Errors
    ///
    /// Why the part cannot be read: damaged, too large, or packed in a way not read.
    pub fn read(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        let name = name.trim_start_matches('/');
        let Some(entry) = self
            .entries
            .iter()
            .find(|e| e.name.eq_ignore_ascii_case(name))
        else {
            return Ok(None);
        };
        let damaged = || format!("its part {:?} is damaged", entry.name);
        if u32_at(self.bytes, entry.header) != Some(LOCAL) {
            return Err(damaged());
        }
        let name_len = usize::from(u16_at(self.bytes, entry.header + 26).ok_or_else(damaged)?);
        let extra_len = usize::from(u16_at(self.bytes, entry.header + 28).ok_or_else(damaged)?);
        let start = entry.header + 30 + name_len + extra_len;
        let packed = self
            .bytes
            .get(start..start + entry.packed)
            .ok_or_else(damaged)?;
        if entry.size > MAX_PART {
            return Err(format!("its part {:?} is too large to open", entry.name));
        }
        let bytes = match entry.method {
            STORED => packed.to_vec(),
            DEFLATED => inflate::inflate(packed, entry.size)
                .map_err(|why| format!("its part {:?} cannot be unpacked: {why}", entry.name))?,
            other => {
                return Err(format!(
                    "its part {:?} is packed in a way not read (method {other})",
                    entry.name
                ));
            }
        };
        if bytes.len() != entry.size || crc32(&bytes) != entry.crc {
            return Err(damaged());
        }
        Ok(Some(bytes))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32_is_the_same_eight_bytes_at_a_time_as_one() {
        let bytes: Vec<u8> = (0_u32..300).map(|n| (n * 7919 % 251) as u8).collect();
        for len in 0..bytes.len() {
            let mut crc = 0xFFFF_FFFF_u32;
            for &byte in &bytes[..len] {
                crc ^= u32::from(byte);
                for _ in 0..8 {
                    crc = if crc & 1 == 1 {
                        0xEDB8_8320 ^ (crc >> 1)
                    } else {
                        crc >> 1
                    };
                }
            }
            assert_eq!(crc32(&bytes[..len]), crc ^ 0xFFFF_FFFF, "{len} bytes");
        }
    }

    #[test]
    fn crc32_is_zips() {
        assert_eq!(crc32(b""), 0);
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        assert_eq!(
            crc32(b"The quick brown fox jumps over the lazy dog"),
            0x414F_A339
        );
    }

    #[test]
    fn a_zip_is_written_as_appnote_says() {
        let mut zip = Writer::default();
        zip.add("a.txt", b"hello");
        zip.add("b/c.xml", b"<x/>");
        let bytes = zip.finish();
        // The first local header: its signature, version, flags, method, time and date.
        assert_eq!(&bytes[..4], b"PK\x03\x04");
        assert_eq!(u16_at(&bytes, 4), Some(20));
        assert_eq!(u16_at(&bytes, 8), Some(0), "stored");
        assert_eq!(u16_at(&bytes, 10), Some(0));
        assert_eq!(u16_at(&bytes, 12), Some(0x21), "1980-01-01");
        assert_eq!(u32_at(&bytes, 14), Some(crc32(b"hello")));
        assert_eq!(u32_at(&bytes, 18), Some(5));
        assert_eq!(&bytes[30..35], b"a.txt");
        assert_eq!(&bytes[35..40], b"hello");
        // The end record: two parts, and where the central directory is.
        let end = bytes.len() - 22;
        assert_eq!(u32_at(&bytes, end), Some(END));
        assert_eq!(u16_at(&bytes, end + 8), Some(2));
        assert_eq!(u16_at(&bytes, end + 10), Some(2));
        let offset = size_at(&bytes, end + 16).unwrap();
        assert_eq!(u32_at(&bytes, offset), Some(CENTRAL));
        assert_eq!(size_at(&bytes, end + 12), Some(end - offset));
    }

    #[test]
    fn what_is_written_is_read_back() {
        let mut zip = Writer::default();
        zip.add("[Content_Types].xml", b"<Types/>");
        zip.add("word/document.xml", "é".repeat(1000).as_bytes());
        let bytes = zip.finish();
        let archive = Archive::new(&bytes).unwrap();
        assert_eq!(
            archive.names(),
            ["[Content_Types].xml", "word/document.xml"]
        );
        assert_eq!(
            archive.read("/WORD/Document.xml").unwrap().unwrap(),
            "é".repeat(1000).as_bytes()
        );
        assert_eq!(archive.read("word/none.xml").unwrap(), None);
    }

    #[test]
    fn the_same_parts_make_the_same_bytes() {
        let make = || {
            let mut zip = Writer::default();
            zip.add("x", b"1");
            zip.finish()
        };
        assert_eq!(make(), make());
    }

    #[test]
    fn a_damaged_part_is_refused() {
        let mut zip = Writer::default();
        zip.add("x", b"hello");
        let mut bytes = zip.finish();
        bytes[31] = b'j'; // the part's first byte, after its 30-byte header and 1-byte name
        let archive = Archive::new(&bytes).unwrap();
        assert!(archive.read("x").unwrap_err().contains("damaged"));
        assert!(Archive::new(b"not a zip at all, not at all").is_err());
        assert!(Archive::new(b"").is_err());
    }

    #[test]
    fn a_deflated_part_is_read() {
        // "hello hello hello", deflated by zlib (raw, fixed Huffman codes).
        let packed = [0xcb, 0x48, 0xcd, 0xc9, 0xc9, 0x57, 0xc8, 0x40, 0x90, 0x00];
        let text = b"hello hello hello";
        let mut bytes = Vec::new();
        put32(&mut bytes, LOCAL);
        for n in [VERSION, 0, DEFLATED, 0, DATE] {
            put16(&mut bytes, n);
        }
        put32(&mut bytes, crc32(text));
        put32(&mut bytes, packed.len() as u32);
        put32(&mut bytes, text.len() as u32);
        put16(&mut bytes, 1);
        put16(&mut bytes, 0);
        bytes.push(b'x');
        bytes.extend_from_slice(&packed);
        let central = bytes.len();
        put32(&mut bytes, CENTRAL);
        for n in [VERSION, VERSION, 0, DEFLATED, 0, DATE] {
            put16(&mut bytes, n);
        }
        put32(&mut bytes, crc32(text));
        put32(&mut bytes, packed.len() as u32);
        put32(&mut bytes, text.len() as u32);
        for n in [1, 0, 0, 0, 0] {
            put16(&mut bytes, n);
        }
        put32(&mut bytes, 0);
        put32(&mut bytes, 0);
        bytes.push(b'x');
        let size = bytes.len() - central;
        put32(&mut bytes, END);
        for n in [0, 0, 1, 1] {
            put16(&mut bytes, n);
        }
        put32(&mut bytes, size as u32);
        put32(&mut bytes, central as u32);
        put16(&mut bytes, 0);
        let archive = Archive::new(&bytes).unwrap();
        assert_eq!(archive.read("x").unwrap().unwrap(), text);
    }

    #[test]
    fn xml_parts_are_deflated_and_media_parts_stay_stored() {
        let xml = "<w:p><w:r><w:t>Repeated XML content for compression testing.</w:t></w:r></w:p>"
            .repeat(100);
        let fake_png = vec![
            0x89, b'P', b'N', b'G', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        ]
        .repeat(20);
        let mut zip = Writer::default();
        zip.add("word/document.xml", xml.as_bytes());
        zip.add("word/media/image1.PNG", &fake_png);
        let bytes = zip.finish();

        let archive = Archive::new(&bytes).unwrap();
        assert_eq!(archive.entries[0].method, DEFLATED);
        assert!(
            archive.entries[0].packed * 5 < archive.entries[0].size,
            "XML should compress >5x (packed={}, size={})",
            archive.entries[0].packed,
            archive.entries[0].size
        );
        assert_eq!(archive.entries[1].method, STORED);
        assert_eq!(
            archive.read("word/document.xml").unwrap().unwrap(),
            xml.as_bytes()
        );
        assert_eq!(
            archive.read("word/media/image1.png").unwrap().unwrap(),
            fake_png
        );
    }
}
