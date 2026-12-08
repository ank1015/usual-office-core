use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
    /// Whether the bytes are an image of this format, by how its files begin.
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

/// A picture names its bytes by asset ID (CHANGE-ASSET-001). A file written before assets holds
/// the bytes themselves, as base64, under `bytes`: read in `asset::reading`, they are kept beside
/// the content and the picture names them. Elsewhere, as in an operation, content only names
/// assets.
pub(crate) mod asset {
    use serde::Deserializer;
    use serde::de::{self, SeqAccess, Visitor};
    use usual_ooxml::asset;

    pub(crate) fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<String, D::Error> {
        deserializer.deserialize_any(AssetVisitor)
    }

    fn inline<E: de::Error>(bytes: &[u8]) -> Result<String, E> {
        asset::inline(bytes).ok_or_else(|| {
            E::custom("a picture names its asset: add the bytes first, then refer to them")
        })
    }

    struct AssetVisitor;

    impl<'de> Visitor<'de> for AssetVisitor {
        type Value = String;

        fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
            formatter.write_str("an asset ID")
        }

        fn visit_str<E: de::Error>(self, text: &str) -> Result<String, E> {
            if asset::is_id(text) {
                asset::named(text);
                return Ok(text.into());
            }
            inline(&asset::from_base64(text).ok_or_else(|| E::custom("not an asset ID"))?)
        }

        fn visit_bytes<E: de::Error>(self, bytes: &[u8]) -> Result<String, E> {
            inline(bytes)
        }

        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<String, A::Error> {
            let mut bytes = Vec::with_capacity(seq.size_hint().unwrap_or(0).min(1 << 22));
            while let Some(byte) = seq.next_element::<u8>()? {
                bytes.push(byte);
            }
            inline(&bytes)
        }
    }
}
