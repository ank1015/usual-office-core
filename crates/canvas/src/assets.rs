//! Assets and fonts (CANVAS-MODEL-016, -017): what a file must be to be kept, picture sizes
//! read from headers, and what still uses an asset.

use crate::error::{Error, Result};
use crate::model::{FontFace, State};
use crate::util::{same_name, utf16_len};

pub const MAX_PICTURE: usize = 20 * 1024 * 1024;
pub const MAX_FONT: usize = 10 * 1024 * 1024;
pub const MAX_VIDEO: usize = 100 * 1024 * 1024;

const PICTURES: [&str; 6] = [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/avif",
    "image/svg+xml",
];
const FONTS: [&str; 4] = ["font/woff2", "font/woff", "font/ttf", "font/otf"];
const VIDEOS: [&str; 2] = ["video/mp4", "video/webm"];

pub fn is_font_mime(mime: &str) -> bool {
    FONTS.contains(&mime)
}

pub fn is_video_mime(mime: &str) -> bool {
    VIDEOS.contains(&mime)
}

/// Checks an asset's type, bytes and font face; returns a picture's pixel size.
pub fn check(
    mime: &str,
    bytes: &[u8],
    font: Option<&FontFace>,
) -> Result<(Option<u32>, Option<u32>)> {
    let font_type = is_font_mime(mime);
    let video = is_video_mime(mime);
    if !font_type && !video && !PICTURES.contains(&mime) {
        return Err(Error::invalid(format!(
            "{mime:?} is not a type an asset can be: a picture (image/png, image/jpeg, \
             image/gif, image/webp, image/avif, image/svg+xml), a video (video/mp4, video/webm) \
             or a font (font/woff2, font/woff, font/ttf, font/otf)"
        )));
    }
    let (limit, what) = if font_type {
        (MAX_FONT, "font file")
    } else if video {
        (MAX_VIDEO, "video")
    } else {
        (MAX_PICTURE, "picture")
    };
    if bytes.len() > limit {
        return Err(Error::too_large(format!(
            "a {what} is at most {} MiB",
            limit / 1024 / 1024
        )));
    }
    if bytes.starts_with(b"ttcf") {
        return Err(Error::invalid("font collections are not kept"));
    }
    if !signature_matches(mime, bytes) {
        return Err(Error::invalid(format!("the bytes are not a {mime} file")));
    }
    match (font_type, font) {
        (true, None) => return Err(Error::invalid("a font asset names its font face")),
        (false, Some(_)) => {
            return Err(Error::invalid(format!("a {what} has no font face")));
        }
        (true, Some(face)) => check_face(face)?,
        (false, None) => {}
    }
    Ok(picture_size(mime, bytes).map_or((None, None), |(w, h)| (Some(w), Some(h))))
}

fn signature_matches(mime: &str, b: &[u8]) -> bool {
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
        "image/svg+xml" => is_svg(b),
        "font/woff2" => b.starts_with(b"wOF2"),
        "font/woff" => b.starts_with(b"wOFF"),
        "font/ttf" => b.starts_with(b"\0\x01\0\0") || b.starts_with(b"true"),
        "font/otf" => b.starts_with(b"OTTO"),
        // An ISO base media file's `ftyp` box; an EBML header whose doc type is `webm`.
        "video/mp4" => b.len() >= 12 && &b[4..8] == b"ftyp",
        "video/webm" => {
            b.starts_with(b"\x1A\x45\xDF\xA3")
                && b[..b.len().min(64)].windows(4).any(|w| w == b"webm")
        }
        _ => false,
    }
}

/// UTF-8 text whose first element, after a BOM, XML declaration, comments and doctype, is `<svg`.
fn is_svg(bytes: &[u8]) -> bool {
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

/// A PNG, JPEG, GIF or WebP picture's pixel size, from its header.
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

fn check_face(face: &FontFace) -> Result<()> {
    let len = utf16_len(&face.family);
    if !(1..=100).contains(&len) {
        return Err(Error::invalid("a font family is 1 to 100 characters"));
    }
    let weight = |w: &str| -> Option<u32> {
        if w.is_empty() || w.starts_with('0') || !w.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        w.parse().ok().filter(|n| (1..=1000).contains(n))
    };
    let parts: Vec<&str> = face.weight.split(' ').collect();
    let ok = match parts.as_slice() {
        [one] => weight(one).is_some(),
        [a, b] => matches!((weight(a), weight(b)), (Some(a), Some(b)) if a < b),
        _ => false,
    };
    if !ok {
        return Err(Error::invalid(format!(
            "{:?} is not a font weight: a whole number 1 to 1000, or a range of two",
            face.weight
        )));
    }
    if let Some(settings) = &face.variation_settings
        && !variation_settings_ok(settings)
    {
        return Err(Error::invalid(format!(
            "{settings:?} is not a font's variation settings: axes as \"opsz\" 36, comma-separated"
        )));
    }
    Ok(())
}

/// `font-variation-settings` as a face holds it: one to 16 `"tag" number`, comma-separated,
/// each tag four printable ASCII characters (no quote or backslash).
fn variation_settings_ok(settings: &str) -> bool {
    if settings.len() > 400 {
        return false;
    }
    let axes: Vec<&str> = settings.split(',').map(str::trim).collect();
    (1..=16).contains(&axes.len())
        && axes.iter().all(|axis| {
            let Some(rest) = axis.strip_prefix('"') else {
                return false;
            };
            let Some((tag, value)) = rest.split_once('"') else {
                return false;
            };
            let value = value.trim();
            tag.len() == 4
                && tag
                    .bytes()
                    .all(|b| (0x20..0x7f).contains(&b) && b != b'"' && b != b'\\')
                && !value.is_empty()
                && value.parse::<f64>().is_ok_and(f64::is_finite)
                && value
                    .bytes()
                    .all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'+' | b'e' | b'E'))
        })
}

/// Two faces with the same family (ignoring case), weight and style are refused.
pub fn check_font_unique(state: &State, face: &FontFace, except: Option<&str>) -> Result<()> {
    let clash = state.assets.iter().any(|a| {
        Some(a.id.as_str()) != except
            && a.font.as_ref().is_some_and(|f| {
                same_name(&f.family, &face.family)
                    && f.weight == face.weight
                    && f.style == face.style
            })
    });
    if clash {
        return Err(Error::new(
            "duplicate_font",
            format!(
                "the canvas already has {} {} {:?}",
                face.family, face.weight, face.style
            ),
        ));
    }
    Ok(())
}

/// Where an asset is used: frames, kept versions, and other sections.
#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct AssetUses {
    pub frames: Vec<String>,
    pub versions: Vec<VersionUse>,
    pub other: Vec<SectionUse>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct VersionUse {
    pub frame: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct SectionUse {
    pub section: String,
    pub id: String,
}

/// Whether `text` names the asset as `asset:<id>`.
pub fn names_asset(text: &str, asset: &str) -> bool {
    names(text, asset)
}

fn names(text: &str, asset: &str) -> bool {
    let mut from = 0;
    while let Some(pos) = text[from..].find("asset:") {
        let start = from + pos + 6;
        let rest = &text[start..];
        if rest.starts_with(asset)
            && !rest
                .as_bytes()
                .get(asset.len())
                .is_some_and(|&b| crate::util::is_id_byte(b))
        {
            return true;
        }
        from = start;
    }
    false
}

pub fn uses(state: &State, asset: &str) -> AssetUses {
    let mut out = AssetUses::default();
    for frame in state.frames_in_order() {
        if names(frame.doc.source(), asset) {
            out.frames.push(frame.id.clone());
        }
        for version in &frame.versions {
            if names(&version.html, asset) {
                out.versions.push(VersionUse {
                    frame: frame.id.clone(),
                    version: version.id.clone(),
                });
            }
        }
    }
    for def in &state.components.components {
        let texts = [
            def.template.as_str(),
            def.css.as_str(),
            def.raw_css.as_str(),
        ];
        if texts.iter().any(|t| names(t, asset)) {
            out.other.push(SectionUse {
                section: "components".into(),
                id: def.id.clone(),
            });
        }
    }
    for token in &state.tokens.tokens {
        if std::iter::once(&token.value)
            .chain(token.themes.values())
            .any(|v| names(v, asset))
        {
            out.other.push(SectionUse {
                section: "tokens".into(),
                id: token.id.clone(),
            });
        }
    }
    if let Some(publication) = &state.components.publication
        && (publication.assets.iter().any(|a| a == asset)
            || publication
                .components
                .iter()
                .any(|c| c.texts().iter().any(|t| names(t, asset))))
    {
        out.other.push(SectionUse {
            section: "publication".into(),
            id: String::new(),
        });
    }
    out
}

/// Something that uses the asset, named for a refusal's message (early exit on first match).
pub fn first_use(state: &State, asset: &str) -> Option<String> {
    for frame in state.frames_in_order() {
        if names(frame.doc.source(), asset) {
            return Some(format!("frame {:?}", frame.id));
        }
    }
    for frame in state.frames_in_order() {
        for version in &frame.versions {
            if names(&version.html, asset) {
                return Some(format!("version {} of frame {:?}", version.id, frame.id));
            }
        }
    }
    for def in &state.components.components {
        if [
            def.template.as_str(),
            def.css.as_str(),
            def.raw_css.as_str(),
        ]
        .iter()
        .any(|t| names(t, asset))
        {
            return Some(format!("components {:?}", def.id));
        }
    }
    for token in &state.tokens.tokens {
        if std::iter::once(&token.value)
            .chain(token.themes.values())
            .any(|v| names(v, asset))
        {
            return Some(format!("tokens {:?}", token.id));
        }
    }
    if let Some(publication) = &state.components.publication
        && (publication.assets.iter().any(|a| a == asset)
            || publication
                .components
                .iter()
                .any(|c| c.texts().iter().any(|t| names(t, asset))))
    {
        return Some("publication \"\"".into());
    }
    None
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A PNG of the given size: its signature and header, enough for the engine.
    pub fn png(width: u32, height: u32) -> Vec<u8> {
        let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        b.extend(width.to_be_bytes());
        b.extend(height.to_be_bytes());
        b.extend([8, 6, 0, 0, 0, 0, 0, 0, 0]);
        b
    }

    #[test]
    fn canvas_model_016_signatures_and_sizes() {
        assert_eq!(
            check("image/png", &png(300, 200), None).unwrap(),
            (Some(300), Some(200))
        );
        assert_eq!(
            check("image/jpeg", &png(1, 1), None).unwrap_err().code(),
            "invalid_value"
        );
        let mut big = png(1, 1);
        big.resize(MAX_PICTURE + 1, 0);
        assert_eq!(
            check("image/png", &big, None).unwrap_err().code(),
            "too_large"
        );
        assert!(
            check(
                "image/svg+xml",
                b"\xEF\xBB\xBF<?xml version=\"1.0\"?><!-- c --><svg/>",
                None
            )
            .is_ok()
        );
        assert!(check("image/svg+xml", b"<html><svg/>", None).is_err());
        assert!(check("image/gif", b"GIF89a\x10\0\x20\0", None).is_ok());
        assert_eq!(
            picture_size("image/gif", b"GIF89a\x10\0\x20\0"),
            Some((16, 32))
        );
        assert!(check("font/ttf", b"ttcf\0\0", None).is_err());
    }

    #[test]
    fn canvas_model_017_weights() {
        let face = |w: &str| FontFace {
            family: "Inter".into(),
            weight: w.into(),
            style: crate::model::FontStyle::Normal,
            variation_settings: None,
        };
        assert!(check("font/woff2", b"wOF2....", Some(&face("400"))).is_ok());
        assert!(check("font/woff2", b"wOF2....", Some(&face("100 900"))).is_ok());
        assert!(check("font/woff2", b"wOF2....", Some(&face("900 100"))).is_err());
        assert!(check("font/woff2", b"wOF2....", Some(&face("1001"))).is_err());
        assert!(check("font/woff2", b"wOF2....", None).is_err());
    }
}
