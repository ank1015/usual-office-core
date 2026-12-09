//! A picture's bytes are an asset (CHANGE-ASSET-001): content names them by their SHA-256, and
//! the engine keeps them beside the content, once each. Shared by the document and the
//! spreadsheet engines, which each write the name into their JSON with serde.
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// The bytes an engine was given, by their asset ID, and the assets the content it opened named
/// without them. Cheap to clone.
#[derive(Clone, Default)]
pub struct Assets(Arc<BTreeMap<String, Arc<[u8]>>>, Arc<BTreeSet<String>>);

impl Assets {
    /// Keeps the bytes and returns their ID. The same bytes are kept once.
    pub fn add(&mut self, bytes: &[u8]) -> String {
        let id = id(bytes);
        if !self.0.contains_key(&id) {
            Arc::make_mut(&mut self.0).insert(id.clone(), bytes.into());
        }
        id
    }

    /// Keeps every asset of `other` too, and what it knows was named.
    pub fn extend(&mut self, other: &Self) {
        if other.0.keys().any(|id| !self.0.contains_key(id)) {
            let map = Arc::make_mut(&mut self.0);
            for (id, bytes) in other.0.iter() {
                map.entry(id.clone()).or_insert_with(|| bytes.clone());
            }
        }
        if other.1.iter().any(|id| !self.1.contains(id)) {
            Arc::make_mut(&mut self.1).extend(other.1.iter().cloned());
        }
    }

    /// Notes an asset the content opened named, whose bytes may never come: content may name it
    /// again, as an undo puts back a picture removed.
    pub fn name(&mut self, id: &str) {
        if !self.1.contains(id) {
            Arc::make_mut(&mut self.1).insert(id.to_owned());
        }
    }

    /// Whether content may name this asset: its bytes are kept and pass `check`, or the content
    /// opened named it without them.
    pub fn allows(&self, id: &str, check: impl FnOnce(&[u8]) -> bool) -> bool {
        is_id(id)
            && (self.get(id).is_some_and(check) || (!self.contains(id) && self.1.contains(id)))
    }

    #[must_use]
    pub fn get(&self, id: &str) -> Option<&[u8]> {
        self.0.get(id).map(AsRef::as_ref)
    }

    #[must_use]
    pub fn contains(&self, id: &str) -> bool {
        self.0.contains_key(id)
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &[u8])> {
        self.0
            .iter()
            .map(|(id, bytes)| (id.as_str(), bytes.as_ref()))
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.0.len()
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

thread_local! {
    static READING: RefCell<Option<Assets>> = const { RefCell::new(None) };
    static HOLDING: RefCell<Option<Assets>> = const { RefCell::new(None) };
}

/// Runs `apply` with these assets as the ones content may name: [`held`] checks against them.
pub fn holding<T>(assets: &Assets, apply: impl FnOnce() -> T) -> T {
    let outer = HOLDING.with(|h| h.replace(Some(assets.clone())));
    let value = apply();
    HOLDING.with(|h| h.replace(outer));
    value
}

/// Whether content may name this asset: inside [`holding`], when the asset is held and its bytes
/// pass `check`. Outside it, as when a file is read, any ID may be named: its bytes may come later.
pub fn held(id: &str, check: impl FnOnce(&[u8]) -> bool) -> bool {
    is_id(id)
        && HOLDING.with(|h| {
            h.borrow()
                .as_ref()
                .is_none_or(|assets| assets.allows(id, check))
        })
}

/// Runs `read` and returns what it read with the bytes it met written in the content itself, as
/// files did before assets: [`inline`] keeps them here while `read` runs.
pub fn reading<T>(read: impl FnOnce() -> T) -> (T, Assets) {
    let outer = READING.with(|r| r.replace(Some(Assets::default())));
    let value = read();
    let met = READING.with(|r| r.replace(outer)).unwrap_or_default();
    (value, met)
}

/// Whether a file is being read in [`reading`].
#[must_use]
pub fn is_reading() -> bool {
    READING.with(|r| r.borrow().is_some())
}

/// The ID of bytes that a file read in [`reading`] holds in its content; `None` outside it, where
/// content only names assets.
pub fn inline(bytes: &[u8]) -> Option<String> {
    READING.with(|r| r.borrow_mut().as_mut().map(|assets| assets.add(bytes)))
}

/// Notes, in [`reading`], an asset ID the file names: see [`Assets::name`].
pub fn named(id: &str) {
    READING.with(|r| {
        if let Some(assets) = r.borrow_mut().as_mut() {
            assets.name(id);
        }
    });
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

/// One 64-byte block into the hash value (FIPS 180-4, 6.2.2).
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

/// Standard base64 with padding, as files wrote pictures before assets and as JSON written with
/// its bytes holds them.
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

/// The bytes of standard base64 with padding, or `None` when it is not that.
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
    // Process all full non-final chunks without padding checks in the hot loop.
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
        assert_eq!(
            id(&[b'a'; 1000]),
            "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3"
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

    #[test]
    fn reading_collects_inline_bytes_and_nests() {
        assert_eq!(inline(b"x"), None);
        let ((), met) = reading(|| {
            assert_eq!(inline(b"x"), Some(id(b"x")));
            let ((), inner) = reading(|| {
                inline(b"y");
            });
            assert!(inner.contains(&id(b"y")));
        });
        assert_eq!(met.len(), 1);
        assert_eq!(met.get(&id(b"x")), Some(&b"x"[..]));
    }
}
