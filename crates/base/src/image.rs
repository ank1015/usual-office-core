//! Image formats, media magic-byte signature verification, and header dimension sniffing.

use serde::{Deserialize, Serialize};

/// Image formats accepted by documents, sheets, and assets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ImageFormat {
    Png,
    Jpeg,
    Gif,
    Webp,
    Bmp,
    Tiff,
    Ico,
    Svg,
    Emf,
    Wmf,
}

impl ImageFormat {
    /// Parses a lowercase format name (`"png"`, `"jpeg"`, ...).
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "png" => Some(Self::Png),
            "jpeg" => Some(Self::Jpeg),
            "gif" => Some(Self::Gif),
            "webp" => Some(Self::Webp),
            "bmp" => Some(Self::Bmp),
            "tiff" => Some(Self::Tiff),
            "ico" => Some(Self::Ico),
            "svg" => Some(Self::Svg),
            "emf" => Some(Self::Emf),
            "wmf" => Some(Self::Wmf),
            _ => None,
        }
    }

    /// Whether the bytes are an image of this format, by magic header.
    #[must_use]
    pub fn accepts(self, data: &[u8]) -> bool {
        let starts = |header: &[u8]| data.len() > header.len() && data.starts_with(header);
        match self {
            Self::Png => starts(b"\x89PNG\r\n\x1a\n"),
            Self::Jpeg => starts(b"\xff\xd8\xff"),
            Self::Gif => starts(b"GIF87a") || starts(b"GIF89a"),
            Self::Webp => starts(b"RIFF") && data.get(8..12) == Some(b"WEBP"),
            Self::Bmp => starts(b"BM"),
            Self::Tiff => starts(b"II*\0") || starts(b"MM\0*"),
            Self::Ico => starts(b"\0\0\x01\0"),
            Self::Emf => starts(b"\x01\0\0\0") && data.get(40..44) == Some(b" EMF"),
            Self::Wmf => {
                starts(b"\xd7\xcd\xc6\x9a") || starts(b"\x01\0\x09\0") || starts(b"\x02\0\x09\0")
            }
            Self::Svg => std::str::from_utf8(data).is_ok_and(|xml| {
                xml.split('<').skip(1).any(|tag| {
                    let name = tag.split([' ', '\t', '\r', '\n', '>', '/']).next();
                    name.is_some_and(|name| {
                        name == "svg"
                            || name.split_once(':').is_some_and(|(prefix, local)| {
                                local == "svg" && prefix.starts_with(char::is_alphabetic)
                            })
                    })
                })
            }),
        }
    }
}

/// Checks whether `bytes` start with UTF-8 SVG (optional BOM, XML declaration, comments, doctype,
/// followed by `<svg`).
pub fn is_svg_document(bytes: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    let mut rest = text.strip_prefix('\u{feff}').unwrap_or(text);
    loop {
        rest = rest.trim_start();
        if let Some(after) = rest.strip_prefix("<?") {
            let Some(end) = after.find("?>") else {
                return false;
            };
            rest = &after[end + 2..];
        } else if let Some(after) = rest.strip_prefix("<!--") {
            let Some(end) = after.find("-->") else {
                return false;
            };
            rest = &after[end + 3..];
        } else if rest.len() >= 9 && rest[..9].eq_ignore_ascii_case("<!doctype") {
            let Some(end) = rest.find('>') else {
                return false;
            };
            rest = &rest[end + 1..];
        } else {
            return rest.starts_with("<svg")
                && rest[4..]
                    .chars()
                    .next()
                    .is_none_or(|c| c.is_whitespace() || c == '>' || c == '/');
        }
    }
}

/// Checks whether `b` begins with the expected magic bytes for `mime` (images, fonts, video, audio).
pub fn signature_matches(mime: &str, b: &[u8]) -> bool {
    let at = |i: usize, s: &[u8]| b.get(i..i + s.len()) == Some(s);
    match mime {
        "image/png" => b.starts_with(b"\x89PNG"),
        "image/jpeg" => b.starts_with(b"\xFF\xD8\xFF"),
        "image/gif" => b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a"),
        "image/webp" => b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP",
        "image/avif" => {
            b.len() >= 12 && &b[4..8] == b"ftyp" && {
                let size = u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize;
                let end = size.clamp(12, b.len());
                b[8..end]
                    .chunks(4)
                    .any(|brand| brand == b"avif" || brand == b"avis")
            }
        }
        "image/bmp" => at(0, b"BM"),
        "image/tiff" => at(0, b"II*\0") || at(0, b"MM\0*"),
        "image/x-emf" => at(0, b"\x01\0\0\0") && at(40, b" EMF"),
        "image/x-wmf" => {
            at(0, b"\xd7\xcd\xc6\x9a") || at(0, b"\x01\0\x09\0") || at(0, b"\x02\0\x09\0")
        }
        "image/svg+xml" => is_svg_document(b),
        "font/woff2" => b.starts_with(b"wOF2"),
        "font/woff" => b.starts_with(b"wOFF"),
        "font/ttf" => b.starts_with(b"\0\x01\0\0") || b.starts_with(b"true"),
        "font/otf" => b.starts_with(b"OTTO"),
        "video/mp4" | "video/quicktime" | "audio/mp4" => {
            at(4, b"ftyp") || at(4, b"moov") || at(4, b"mdat") || at(4, b"wide") || at(4, b"free")
        }
        "video/webm" => {
            b.starts_with(b"\x1A\x45\xDF\xA3")
                && b[..b.len().min(64)].windows(4).any(|w| w == b"webm")
        }
        "audio/mpeg" => at(0, b"ID3") || (b.len() > 1 && b[0] == 0xff && b[1] & 0xe0 == 0xe0),
        "audio/wav" => at(0, b"RIFF") && at(8, b"WAVE"),
        "audio/ogg" => at(0, b"OggS"),
        _ => false,
    }
}

fn be16(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from(u16::from_be_bytes([
        *b.get(at)?,
        *b.get(at + 1)?,
    ])))
}

fn le16(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from(u16::from_le_bytes([
        *b.get(at)?,
        *b.get(at + 1)?,
    ])))
}

fn le24(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes([
        *b.get(at)?,
        *b.get(at + 1)?,
        *b.get(at + 2)?,
        0,
    ]))
}

/// Reads pixel `(width, height)` from a PNG, JPEG, GIF, or WebP header.
pub fn picture_size(mime: &str, b: &[u8]) -> Option<(u32, u32)> {
    match mime {
        "image/png" => {
            if b.get(12..16)? != b"IHDR" {
                return None;
            }
            let w = u32::from_be_bytes(b.get(16..20)?.try_into().ok()?);
            let h = u32::from_be_bytes(b.get(20..24)?.try_into().ok()?);
            Some((w, h))
        }
        "image/gif" => Some((le16(b, 6)?, le16(b, 8)?)),
        "image/jpeg" => {
            let mut i = 2;
            while i + 9 < b.len() {
                if b[i] != 0xFF {
                    i += 1;
                    continue;
                }
                let marker = b[i + 1];
                if marker == 0xFF {
                    i += 1;
                    continue;
                }
                if matches!(marker, 0xD8 | 0x01 | 0xD0..=0xD7) {
                    i += 2;
                    continue;
                }
                let len = be16(b, i + 2)? as usize;
                let sof = matches!(marker, 0xC0..=0xCF) && !matches!(marker, 0xC4 | 0xC8 | 0xCC);
                if sof {
                    return Some((be16(b, i + 7)?, be16(b, i + 5)?));
                }
                i += 2 + len;
            }
            None
        }
        "image/webp" => {
            let chunk = b.get(12..16)?;
            match chunk {
                b"VP8 " => Some((le16(b, 26)? & 0x3FFF, le16(b, 28)? & 0x3FFF)),
                b"VP8L" => {
                    let bits = u32::from_le_bytes(b.get(21..25)?.try_into().ok()?);
                    Some(((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1))
                }
                b"VP8X" => Some((le24(b, 24)? + 1, le24(b, 27)? + 1)),
                _ => None,
            }
        }
        _ => None,
    }
}
