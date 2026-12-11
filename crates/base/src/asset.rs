//! Content-addressed binary assets (SHA-256), base64, sideband binary payloads (`Bytes`), and
//! packed binary splitting. Pure values only — zero thread-local state.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::{Error, Result};

/// The bytes an engine was given, by their asset ID, and the assets the content it opened named
/// without them. Cheap to clone.
#[derive(Clone, Default)]
pub struct Assets(Arc<BTreeMap<String, Arc<[u8]>>>, Arc<BTreeSet<String>>);

impl Assets {
    /// Keeps the bytes and returns their ID (64 lowercase hex SHA-256). Stored once per hash.
    pub fn add(&mut self, bytes: &[u8]) -> String {
        let asset_id = id(bytes);
        if !self.0.contains_key(&asset_id) {
            Arc::make_mut(&mut self.0).insert(asset_id.clone(), bytes.into());
        }
        asset_id
    }

    /// Keeps every asset of `other` too, and what it knows was named.
    pub fn extend(&mut self, other: &Self) {
        if other.0.keys().any(|k| !self.0.contains_key(k)) {
            let map = Arc::make_mut(&mut self.0);
            for (k, bytes) in other.0.iter() {
                map.entry(k.clone()).or_insert_with(|| bytes.clone());
            }
        }
        if other.1.iter().any(|k| !self.1.contains(k)) {
            Arc::make_mut(&mut self.1).extend(other.1.iter().cloned());
        }
    }

    /// Notes an asset ID that opened content named, whose bytes may arrive later: content may name
    /// it again (for example, when an undo puts back a removed picture).
    pub fn name(&mut self, asset_id: &str) {
        if !self.1.contains(asset_id) {
            Arc::make_mut(&mut self.1).insert(asset_id.to_owned());
        }
    }

    /// Notes a collection of asset IDs that opened content named.
    pub fn name_all<'a>(&mut self, ids: impl IntoIterator<Item = &'a str>) {
        for asset_id in ids {
            self.name(asset_id);
        }
    }

    /// Whether content may name this asset: its bytes are kept and pass `check`, or the content
    /// opened named it without them.
    pub fn allows(&self, asset_id: &str, check: impl FnOnce(&[u8]) -> bool) -> bool {
        is_id(asset_id)
            && (self.get(asset_id).is_some_and(check)
                || (!self.contains(asset_id) && self.1.contains(asset_id)))
    }

    #[must_use]
    pub fn get(&self, asset_id: &str) -> Option<&[u8]> {
        self.0.get(asset_id).map(AsRef::as_ref)
    }

    #[must_use]
    pub fn contains(&self, asset_id: &str) -> bool {
        self.0.contains_key(asset_id)
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &[u8])> {
        self.0.iter().map(|(k, bytes)| (k.as_str(), bytes.as_ref()))
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.0.len()
    }

    /// Removes a stored asset by ID (and any named record of it). Returns `true` if bytes were removed.
    pub fn remove(&mut self, asset_id: &str) -> bool {
        let removed = if self.0.contains_key(asset_id) {
            Arc::make_mut(&mut self.0).remove(asset_id).is_some()
        } else {
            false
        };
        if self.1.contains(asset_id) {
            Arc::make_mut(&mut self.1).remove(asset_id);
        }
        removed
    }

    /// Keeps only assets whose IDs satisfy `keep` (evicting unreferenced bytes and named IDs).
    /// Returns the number of stored byte entries removed.
    pub fn retain(&mut self, mut keep: impl FnMut(&str) -> bool) -> usize {
        let mut removed = 0;
        if self.0.keys().any(|k| !keep(k)) {
            let map = Arc::make_mut(&mut self.0);
            let before = map.len();
            map.retain(|k, _| keep(k));
            removed = before - map.len();
        }
        if self.1.iter().any(|k| !keep(k)) {
            Arc::make_mut(&mut self.1).retain(|k| keep(k));
        }
        removed
    }

    /// Iterates over all stored asset IDs.
    pub fn ids(&self) -> impl Iterator<Item = &str> {
        self.0.keys().map(String::as_str)
    }

    /// Total byte length of all stored asset payloads.
    #[must_use]
    pub fn total_bytes(&self) -> usize {
        self.0.values().map(|b| b.len()).sum()
    }

    /// Copies a subset of stored assets by ID into a new `Assets` store, sharing `Arc<[u8]>`
    /// payloads with zero SHA-256 re-hashing and zero byte duplication.
    #[must_use]
    pub fn subset_missing<'a>(
        &self,
        ids: impl IntoIterator<Item = &'a str>,
        already: &Self,
    ) -> Self {
        if self.is_empty() {
            return Self::default();
        }
        let mut map = BTreeMap::new();
        for asset_id in ids {
            if !already.contains(asset_id)
                && let Some(arc) = self.0.get(asset_id)
            {
                map.insert(asset_id.to_owned(), Arc::clone(arc));
            }
        }
        if map.is_empty() {
            Self::default()
        } else {
            Self(Arc::new(map), Arc::default())
        }
    }

    /// Returns a subset containing every asset named in `json` that `self` holds and `already` does not,
    /// sharing `Arc<[u8]>` payloads without re-hashing or duplicating bytes.
    #[must_use]
    pub fn lend_named(&self, json: &str, already: &Self) -> Self {
        if self.is_empty() {
            return Self::default();
        }
        let named = named_assets(json);
        self.subset_missing(named.iter().map(String::as_str), already)
    }
}

impl std::fmt::Debug for Assets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_set().entries(self.0.keys()).finish()
    }
}

/// Two copies of the same content are equal whichever bytes each holds: the store is beside
/// the content, not part of it.
impl PartialEq for Assets {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

/// Sideband binary payload carried by an operation (shared by canvas and slides).
///
/// Crosses WASM as `{ "$bytes": index }` beside a packed `Uint8Array`, or as `{ "asset": sha256 }`
/// in a change envelope naming an asset already registered in the store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Bytes {
    Data(Arc<[u8]>),
    Pending(usize),
    Asset(String),
}

impl Default for Bytes {
    fn default() -> Self {
        Self::Data(Arc::from([]))
    }
}

impl Bytes {
    /// Returns the loaded byte slice, or `&[]` while pending/named.
    pub fn as_slice(&self) -> &[u8] {
        match self {
            Self::Data(d) => d,
            Self::Pending(_) | Self::Asset(_) => &[],
        }
    }

    /// Returns the loaded `Arc<[u8]>`, or `None` while pending/named.
    pub fn as_arc(&self) -> Option<&Arc<[u8]>> {
        match self {
            Self::Data(d) => Some(d),
            Self::Pending(_) | Self::Asset(_) => None,
        }
    }

    /// Resolves `Pending(i)` from `blobs` or `Asset(sha)` from `lookup`.
    ///
    /// # Errors
    ///
    /// Returns `invalid_value` if a sideband slot is missing/reused or a named asset is unknown.
    pub fn resolve(
        &mut self,
        blobs: &mut [Option<Vec<u8>>],
        lookup: &mut impl FnMut(&str) -> Option<Vec<u8>>,
    ) -> Result<()> {
        match self {
            Self::Data(_) => Ok(()),
            Self::Pending(index) => {
                let data = blobs
                    .get_mut(*index)
                    .and_then(Option::take)
                    .ok_or_else(|| Error::invalid(format!("missing bytes at index {index}")))?;
                *self = Self::Data(data.into());
                Ok(())
            }
            Self::Asset(sha) => {
                let data =
                    lookup(sha).ok_or_else(|| Error::invalid(format!("unknown asset {sha:?}")))?;
                if id(&data) != *sha {
                    return Err(Error::invalid(format!(
                        "asset {sha:?} does not match its bytes"
                    )));
                }
                *self = Self::Data(data.into());
                Ok(())
            }
        }
    }
}

impl From<Vec<u8>> for Bytes {
    fn from(v: Vec<u8>) -> Self {
        Self::Data(v.into())
    }
}

impl From<&[u8]> for Bytes {
    fn from(v: &[u8]) -> Self {
        Self::Data(v.into())
    }
}

impl From<Arc<[u8]>> for Bytes {
    fn from(v: Arc<[u8]>) -> Self {
        Self::Data(v)
    }
}

impl Serialize for Bytes {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        match self {
            Self::Data(d) => s.serialize_bytes(d),
            Self::Pending(i) => {
                let mut m = s.serialize_map(Some(1))?;
                m.serialize_entry("$bytes", i)?;
                m.end()
            }
            Self::Asset(asset_id) => {
                let mut m = s.serialize_map(Some(1))?;
                m.serialize_entry("asset", asset_id)?;
                m.end()
            }
        }
    }
}

impl<'de> Deserialize<'de> for Bytes {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Bytes;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("bytes, { \"$bytes\": index } or { \"asset\": sha256 }")
            }
            fn visit_bytes<E: serde::de::Error>(self, v: &[u8]) -> std::result::Result<Bytes, E> {
                Ok(v.to_vec().into())
            }
            fn visit_byte_buf<E: serde::de::Error>(
                self,
                v: Vec<u8>,
            ) -> std::result::Result<Bytes, E> {
                Ok(v.into())
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(
                self,
                mut seq: A,
            ) -> std::result::Result<Bytes, A::Error> {
                let mut out = Vec::with_capacity(seq.size_hint().unwrap_or(0));
                while let Some(b) = seq.next_element::<u8>()? {
                    out.push(b);
                }
                Ok(out.into())
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> std::result::Result<Bytes, A::Error> {
                let (mut index, mut asset) = (None, None);
                while let Some(k) = map.next_key::<String>()? {
                    match k.as_str() {
                        "$bytes" => index = Some(map.next_value::<usize>()?),
                        "asset" => asset = Some(map.next_value::<String>()?),
                        _ => {
                            map.next_value::<serde::de::IgnoredAny>()?;
                        }
                    }
                }
                match (index, asset) {
                    (Some(i), _) => Ok(Bytes::Pending(i)),
                    (None, Some(a)) if is_id(&a) => Ok(Bytes::Asset(a)),
                    (None, Some(_)) => Err(serde::de::Error::custom(
                        "an asset is named by the lowercase hex SHA-256 of its bytes",
                    )),
                    (None, None) => Err(serde::de::Error::custom("bytes are a Uint8Array")),
                }
            }
        }
        d.deserialize_any(V)
    }
}

#[cfg(feature = "schema")]
impl schemars::JsonSchema for Bytes {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        "Bytes".into()
    }

    fn json_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
        #[derive(schemars::JsonSchema)]
        #[serde(untagged)]
        #[allow(dead_code)]
        enum BytesSchema {
            Raw(Vec<u8>),
            Pending {
                #[serde(rename = "$bytes")]
                bytes: usize,
            },
            Asset {
                asset: String,
            },
        }
        BytesSchema::json_schema(generator)
    }
}

/// Splits a packed byte buffer into slices of `lengths` (shared by canvas & slides WASM bridges).
///
/// # Errors
///
/// Returns `invalid_value` if `lengths` do not sum exactly to `data.len()`.
pub fn split_packed(data: &[u8], lengths: &[u32]) -> Result<Vec<Vec<u8>>> {
    let mut out = Vec::with_capacity(lengths.len());
    let mut at = 0usize;
    for &len in lengths {
        let len = len as usize;
        let end = at
            .checked_add(len)
            .ok_or_else(|| Error::invalid("binary payload lengths overflow"))?;
        let slice = data
            .get(at..end)
            .ok_or_else(|| Error::invalid("binary payload is shorter than its lengths"))?;
        out.push(slice.to_vec());
        at = end;
    }
    if at != data.len() {
        return Err(Error::invalid("binary payload has trailing bytes"));
    }
    Ok(out)
}

/// The asset ID of these bytes: their SHA-256, as 64 lowercase hex digits.
#[must_use]
pub fn id(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    sha256(bytes)
        .iter()
        .fold(String::with_capacity(64), |mut out, b| {
            let _ = write!(out, "{b:02x}");
            out
        })
}

/// Whether the text is an asset ID: 64 lowercase hex digits.
#[must_use]
pub fn is_id(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// The asset IDs that JSON content names: every `"asset"` key's value, including escaped JSON
/// strings nested inside operations.
#[must_use]
pub fn named_assets(json: &str) -> BTreeSet<String> {
    let bytes = json.as_bytes();
    let mut ids = BTreeSet::new();
    for (at, _) in json.match_indices("asset") {
        let candidate_start =
            if at >= 1 && bytes[at - 1] == b'"' && bytes.get(at + 5..at + 8) == Some(b"\":\"") {
                at + 8
            } else if at >= 2
                && bytes.get(at - 2..at) == Some(b"\\\"")
                && bytes.get(at + 5..at + 10) == Some(b"\\\":\\\"")
            {
                at + 10
            } else {
                continue;
            };
        if let Some(candidate) = json.get(candidate_start..candidate_start + 64)
            && is_id(candidate)
        {
            ids.insert(candidate.to_owned());
        }
    }
    ids
}

/// SHA-256's round constants (FIPS 180-4, 4.2.2).
const K: [u32; 64] = [
    0x428a_2f98,
    0x7137_4491,
    0xb5c0_fbcf,
    0xe9b5_dba5,
    0x3956_c25b,
    0x59f1_11f1,
    0x923f_82a4,
    0xab1c_5ed5,
    0xd807_aa98,
    0x1283_5b01,
    0x2431_85be,
    0x550c_7dc3,
    0x72be_5d74,
    0x80de_b1fe,
    0x9bdc_06a7,
    0xc19b_f174,
    0xe49b_69c1,
    0xefbe_4786,
    0x0fc1_9dc6,
    0x240c_a1cc,
    0x2de9_2c6f,
    0x4a74_84aa,
    0x5cb0_a9dc,
    0x76f9_88da,
    0x983e_5152,
    0xa831_c66d,
    0xb003_27c8,
    0xbf59_7fc7,
    0xc6e0_0bf3,
    0xd5a7_9147,
    0x06ca_6351,
    0x1429_2967,
    0x27b7_0a85,
    0x2e1b_2138,
    0x4d2c_6dfc,
    0x5338_0d13,
    0x650a_7354,
    0x766a_0abb,
    0x81c2_c92e,
    0x9272_2c85,
    0xa2bf_e8a1,
    0xa81a_664b,
    0xc24b_8b70,
    0xc76c_51a3,
    0xd192_e819,
    0xd699_0624,
    0xf40e_3585,
    0x106a_a070,
    0x19a4_c116,
    0x1e37_6c08,
    0x2748_774c,
    0x34b0_bcb5,
    0x391c_0cb3,
    0x4ed8_aa4a,
    0x5b9c_ca4f,
    0x682e_6ff3,
    0x748f_82ee,
    0x78a5_636f,
    0x84c8_7814,
    0x8cc7_0208,
    0x90be_fffa,
    0xa450_6ceb,
    0xbef9_a3f7,
    0xc671_78f2,
];

/// SHA-256's first hash value (FIPS 180-4, 5.3.3).
const H: [u32; 8] = [
    0x6a09_e667,
    0xbb67_ae85,
    0x3c6e_f372,
    0xa54f_f53a,
    0x510e_527f,
    0x9b05_688c,
    0x1f83_d9ab,
    0x5be0_cd19,
];

/// SHA-256 (FIPS 180-4).
#[must_use]
pub fn sha256(bytes: &[u8]) -> [u8; 32] {
    let mut h = H;
    let mut tail = bytes[bytes.len() - bytes.len() % 64..].to_vec();
    tail.push(0x80);
    while tail.len() % 64 != 56 {
        tail.push(0);
    }
    tail.extend_from_slice(&((bytes.len() as u64).wrapping_mul(8)).to_be_bytes());
    let whole = &bytes[..bytes.len() - bytes.len() % 64];
    for block in whole.chunks_exact(64).chain(tail.chunks_exact(64)) {
        compress(&mut h, block);
    }
    let mut out = [0_u8; 32];
    for (chunk, word) in out.chunks_exact_mut(4).zip(h) {
        chunk.copy_from_slice(&word.to_be_bytes());
    }
    out
}

#[allow(clippy::many_single_char_names)]
fn compress(h: &mut [u32; 8], block: &[u8]) {
    let mut w = [0_u32; 64];
    for (i, word) in block.chunks_exact(4).enumerate() {
        w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
    }
    for i in 16..64 {
        let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
        let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16]
            .wrapping_add(s0)
            .wrapping_add(w[i - 7])
            .wrapping_add(s1);
    }
    let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = *h;
    for i in 0..64 {
        let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
        let ch = (e & f) ^ (!e & g);
        let t1 = hh
            .wrapping_add(s1)
            .wrapping_add(ch)
            .wrapping_add(K[i])
            .wrapping_add(w[i]);
        let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
        let maj = (a & b) ^ (a & c) ^ (b & c);
        let t2 = s0.wrapping_add(maj);
        hh = g;
        g = f;
        f = e;
        e = d.wrapping_add(t1);
        d = c;
        c = b;
        b = a;
        a = t1.wrapping_add(t2);
    }
    for (state, add) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
        *state = state.wrapping_add(add);
    }
}

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const BASE64_DECODE: [u8; 256] = {
    let mut table = [0xFF_u8; 256];
    let mut i = 0;
    while i < 64 {
        table[ALPHABET[i] as usize] = i as u8;
        i += 1;
    }
    table
};

/// Standard base64 with padding.
///
/// # Panics
///
/// Never: base64 output is strictly ASCII.
#[must_use]
pub fn base64(bytes: &[u8]) -> String {
    let mut out = Vec::with_capacity(bytes.len().div_ceil(3) * 4);
    let mut chunks = bytes.chunks_exact(3);
    for chunk in &mut chunks {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(chunk[1]) << 8) | u32::from(chunk[2]);
        out.push(ALPHABET[((n >> 18) & 63) as usize]);
        out.push(ALPHABET[((n >> 12) & 63) as usize]);
        out.push(ALPHABET[((n >> 6) & 63) as usize]);
        out.push(ALPHABET[(n & 63) as usize]);
    }
    let rem = chunks.remainder();
    match rem.len() {
        1 => {
            let n = u32::from(rem[0]) << 16;
            out.push(ALPHABET[((n >> 18) & 63) as usize]);
            out.push(ALPHABET[((n >> 12) & 63) as usize]);
            out.push(b'=');
            out.push(b'=');
        }
        2 => {
            let n = (u32::from(rem[0]) << 16) | (u32::from(rem[1]) << 8);
            out.push(ALPHABET[((n >> 18) & 63) as usize]);
            out.push(ALPHABET[((n >> 12) & 63) as usize]);
            out.push(ALPHABET[((n >> 6) & 63) as usize]);
            out.push(b'=');
        }
        _ => {}
    }
    String::from_utf8(out).expect("base64 is ASCII")
}

/// Decodes standard base64 with padding, or `None` when invalid.
#[must_use]
pub fn from_base64(text: &str) -> Option<Vec<u8>> {
    let text = text.as_bytes();
    if !text.len().is_multiple_of(4) {
        return None;
    }
    if text.is_empty() {
        return Some(Vec::new());
    }
    let chunks = text.len() / 4;
    let mut out = Vec::with_capacity(chunks * 3);
    for chunk in text[..text.len() - 4].chunks_exact(4) {
        let v0 = BASE64_DECODE[usize::from(chunk[0])];
        let v1 = BASE64_DECODE[usize::from(chunk[1])];
        let v2 = BASE64_DECODE[usize::from(chunk[2])];
        let v3 = BASE64_DECODE[usize::from(chunk[3])];
        if (v0 | v1 | v2 | v3) & 0xC0 != 0 {
            return None;
        }
        let word =
            (u32::from(v0) << 18) | (u32::from(v1) << 12) | (u32::from(v2) << 6) | u32::from(v3);
        out.push((word >> 16) as u8);
        out.push(((word >> 8) & 0xFF) as u8);
        out.push((word & 0xFF) as u8);
    }
    let last = &text[text.len() - 4..];
    let padding = last.iter().rev().take_while(|&&c| c == b'=').count();
    if padding > 2 {
        return None;
    }
    let mut n = 0_u32;
    for &c in &last[..4 - padding] {
        let value = BASE64_DECODE[usize::from(c)];
        if value == 0xFF {
            return None;
        }
        n = (n << 6) | u32::from(value);
    }
    n <<= 6 * padding;
    let bytes = n.to_be_bytes();
    out.extend_from_slice(&bytes[1..4 - padding]);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_known_digests() {
        assert_eq!(
            id(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            id(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            id(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
        assert!(is_id(&id(b"abc")));
        assert!(!is_id("ABC"));
    }

    #[test]
    fn base64_round_trips_every_length() {
        for len in 0..20_u8 {
            let bytes: Vec<u8> = (0..len).map(|i| i.wrapping_mul(37)).collect();
            assert_eq!(from_base64(&base64(&bytes)), Some(bytes));
        }
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(from_base64("TQ=="), Some(b"M".to_vec()));
        assert_eq!(from_base64("TQ="), None);
        assert_eq!(from_base64("T!=="), None);
        assert_eq!(from_base64("TQ==TWFu"), None);
    }
}
