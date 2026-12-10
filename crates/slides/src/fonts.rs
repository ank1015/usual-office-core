//! Embedded fonts (SLIDES-MODEL-016): the faces of a .pptx's `p:embeddedFontLst`, read from their
//! parts when the data is a plain TrueType or OpenType font, or Embedded OpenType without
//! `MicroType` Express compression. The list and its parts are kept as the file had them.

use crate::model::{Deck, rel_is};
use serde::Serialize;

/// A face of an embedded font, in [`Deck::font_faces`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct FontFaceView {
    /// The family text names it by (`p:font`'s `typeface`).
    pub family: String,
    /// `400`, or `700` for the bold faces.
    pub weight: String,
    /// `normal` or `italic`.
    pub style: String,
    /// The asset holding the part, for [`Deck::font_data`].
    pub asset: String,
}

const EOT_MAGIC: u16 = 0x504C;
const TTEMBED_TTCOMPRESSED: u32 = 0x4;
const TTEMBED_XORENCRYPTDATA: u32 = 0x1000_0000;

fn sfnt(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && matches!(&bytes[..4], [0, 1, 0, 0] | b"OTTO" | b"true")
}

/// The font a part's bytes hold: the bytes of a TrueType or OpenType font as they are; an
/// Embedded OpenType's font data, XOR-decoded when its flags say so. `None` for a compressed
/// Embedded OpenType or anything else.
#[must_use]
pub fn font_data(bytes: &[u8]) -> Option<Vec<u8>> {
    if sfnt(bytes) {
        return Some(bytes.to_vec());
    }
    let u32_at = |at: usize| {
        bytes
            .get(at..at + 4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    };
    let magic = bytes
        .get(34..36)
        .map(|b| u16::from_le_bytes([b[0], b[1]]))?;
    let size = usize::try_from(u32_at(0)?).ok()?;
    let data_size = usize::try_from(u32_at(4)?).ok()?;
    let flags = u32_at(12)?;
    if magic != EOT_MAGIC
        || !matches!(u32_at(8)?, 0x0001_0000 | 0x0002_0001 | 0x0002_0002)
        || flags & TTEMBED_TTCOMPRESSED != 0
        || size > bytes.len()
        || data_size > size
    {
        return None;
    }
    // The font data is the last field of every version.
    let data = &bytes[size - data_size..size];
    let out: Vec<u8> = if flags & TTEMBED_XORENCRYPTDATA == 0 {
        data.to_vec()
    } else {
        data.iter().map(|b| b ^ 0x50).collect()
    };
    sfnt(&out).then_some(out)
}

impl Deck {
    /// The embedded fonts' faces that can be drawn with (`deck.fontFaces()`), in the list's order.
    #[must_use]
    pub fn font_faces(&self) -> Vec<FontFaceView> {
        let Some(node) = self
            .presentation
            .xml
            .embedded_font_lst
            .as_ref()
            .and_then(|list| list.parse())
        else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for font in node.elements().filter(|e| e.local == "embeddedFont") {
            let Some(family) = font
                .elements()
                .find(|e| e.local == "font")
                .and_then(|e| e.attr("typeface"))
            else {
                continue;
            };
            for face in font.elements() {
                let (weight, style) = match face.local.as_str() {
                    "regular" => ("400", "normal"),
                    "bold" => ("700", "normal"),
                    "italic" => ("400", "italic"),
                    "boldItalic" => ("700", "italic"),
                    _ => continue,
                };
                let Some(asset) = face.attr("r:id").and_then(|id| self.font_asset(id)) else {
                    continue;
                };
                out.push(FontFaceView {
                    family: family.to_owned(),
                    weight: weight.into(),
                    style: style.into(),
                    asset,
                });
            }
        }
        out
    }

    /// The asset of the font part the presentation's relationship `id` names, when its font can
    /// be read.
    fn font_asset(&self, id: &str) -> Option<String> {
        let rel = self
            .presentation
            .rels
            .iter()
            .find(|r| r.id == id && rel_is(r, "font"))?;
        let asset = self.assets.iter().find(|a| a.path == rel.target)?;
        font_data(&asset.bytes).map(|_| asset.id.clone())
    }

    /// The font an embedded font's asset holds, ready for a `FontFace` (`deck.fontData(asset)`).
    #[must_use]
    pub fn font_data(&self, asset: &str) -> Option<Vec<u8>> {
        font_data(&self.asset(asset)?.bytes)
    }
}
