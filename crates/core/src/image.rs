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
    pub(crate) fn accepts(self, data: &[u8]) -> bool {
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

pub(crate) mod base64 {
    use serde::de::{self, SeqAccess, Visitor};
    use serde::{Deserializer, Serializer};

    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    #[allow(clippy::ptr_arg)]
    pub(crate) fn serialize<S: Serializer>(
        bytes: &Vec<u8>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&encode(bytes))
    }

    pub(crate) fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Vec<u8>, D::Error> {
        deserializer.deserialize_any(BytesVisitor)
    }

    pub(super) fn encode(bytes: &[u8]) -> String {
        let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
        for chunk in bytes.chunks(3) {
            let n = (u32::from(chunk[0]) << 16)
                | (u32::from(chunk.get(1).copied().unwrap_or(0)) << 8)
                | u32::from(chunk.get(2).copied().unwrap_or(0));
            for i in 0..4 {
                if i <= chunk.len() {
                    out.push(char::from(ALPHABET[(n >> (18 - 6 * i)) as usize & 63]));
                } else {
                    out.push('=');
                }
            }
        }
        out
    }

    pub(super) fn decode(text: &str) -> Option<Vec<u8>> {
        let text = text.as_bytes();
        if !text.len().is_multiple_of(4) {
            return None;
        }
        let chunks = text.len() / 4;
        let mut out = Vec::with_capacity(chunks * 3);
        for (index, chunk) in text.chunks(4).enumerate() {
            let padding = chunk.iter().rev().take_while(|&&c| c == b'=').count();
            if padding > 2 || (padding > 0 && index + 1 != chunks) {
                return None;
            }
            let mut n = 0_u32;
            for &c in &chunk[..4 - padding] {
                let value = ALPHABET.iter().position(|&a| a == c)?;
                n = (n << 6) | u32::try_from(value).ok()?;
            }
            n <<= 6 * padding;
            let bytes = n.to_be_bytes();
            out.extend_from_slice(&bytes[1..4 - padding]);
        }
        Some(out)
    }

    struct BytesVisitor;

    impl<'de> Visitor<'de> for BytesVisitor {
        type Value = Vec<u8>;

        fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
            formatter.write_str("base64 text or a list of bytes")
        }

        fn visit_str<E: de::Error>(self, text: &str) -> Result<Vec<u8>, E> {
            decode(text).ok_or_else(|| E::custom("the image is not base64"))
        }

        fn visit_bytes<E: de::Error>(self, bytes: &[u8]) -> Result<Vec<u8>, E> {
            Ok(bytes.to_vec())
        }

        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Vec<u8>, A::Error> {
            let mut bytes = Vec::with_capacity(seq.size_hint().unwrap_or(0).min(1 << 22));
            while let Some(byte) = seq.next_element::<u8>()? {
                bytes.push(byte);
            }
            Ok(bytes)
        }
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn base64_round_trips_every_length() {
            for len in 0..20_u8 {
                let bytes: Vec<u8> = (0..len).map(|i| i.wrapping_mul(37)).collect();
                assert_eq!(super::decode(&super::encode(&bytes)), Some(bytes));
            }
            assert_eq!(super::encode(b"Man"), "TWFu");
            assert_eq!(super::encode(b"Ma"), "TWE=");
            assert_eq!(super::decode("TQ=="), Some(b"M".to_vec()));
            assert_eq!(super::decode("TQ="), None);
            assert_eq!(super::decode("T!=="), None);
            assert_eq!(super::decode("TQ==TWFu"), None);
        }
    }
}
