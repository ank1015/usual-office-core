//! Fast non-cryptographic hashing, compact inline vectors, FNV-1a, and `SplitMix64`.

pub use rustc_hash::{FxBuildHasher, FxHashMap, FxHashSet, FxHasher};
pub use smallvec::{SmallVec, smallvec};

/// 64-bit FNV-1a offset basis.
pub const FNV1A_64_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
/// 64-bit FNV-1a prime.
pub const FNV1A_64_PRIME: u64 = 0x0100_0000_01b3;

/// Extends a 64-bit FNV-1a hash with `bytes`.
#[inline]
pub const fn fnv1a64_extend(mut hash: u64, bytes: &[u8]) -> u64 {
    let mut i = 0;
    while i < bytes.len() {
        hash = (hash ^ bytes[i] as u64).wrapping_mul(FNV1A_64_PRIME);
        i += 1;
    }
    hash
}

/// Mixes a 64-bit word into an FNV-1a hash.
#[inline]
pub const fn fnv1a64_word(hash: u64, word: u64) -> u64 {
    (hash ^ word).wrapping_mul(FNV1A_64_PRIME)
}

/// 64-bit FNV-1a over `bytes`.
#[inline]
pub const fn fnv1a64(bytes: &[u8]) -> u64 {
    fnv1a64_extend(FNV1A_64_OFFSET, bytes)
}

/// Fast 128-bit non-cryptographic FNV-inspired hash over 64-bit chunks and byte length.
pub fn fnv1a128(bytes: &[u8]) -> u128 {
    let mut h1: u64 = FNV1A_64_OFFSET ^ (bytes.len() as u64);
    let mut h2: u64 = 0x9e37_79b9_7f4a_7c15 ^ ((bytes.len() as u64).rotate_left(32));
    let mut chunks = bytes.chunks_exact(8);
    for chunk in &mut chunks {
        let word = u64::from_le_bytes([
            chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
        ]);
        h1 = (h1 ^ word).wrapping_mul(FNV1A_64_PRIME);
        h2 = (h2.rotate_left(13) ^ word).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    }
    let rem = chunks.remainder();
    if !rem.is_empty() {
        let mut tail = [0u8; 8];
        tail[..rem.len()].copy_from_slice(rem);
        let word = u64::from_le_bytes(tail);
        h1 = (h1 ^ word).wrapping_mul(FNV1A_64_PRIME);
        h2 = (h2.rotate_left(13) ^ word).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    }
    h1 ^= h1 >> 33;
    h2 ^= h2 >> 33;
    (u128::from(h1) << 64) | u128::from(h2)
}

/// 32-character lowercase hex representation of [`fnv1a128`].
pub fn fnv1a128_hex(bytes: &[u8]) -> String {
    format!("{:032x}", fnv1a128(bytes))
}

/// `SplitMix64` finalizer (bijection on `u64`).
#[inline]
pub const fn splitmix64(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fnv_and_splitmix_are_deterministic() {
        assert_eq!(fnv1a64(b""), FNV1A_64_OFFSET);
        assert_eq!(fnv1a64(b"hello"), fnv1a64_extend(fnv1a64(b"hel"), b"lo"));
        assert_ne!(fnv1a128(b"abc"), fnv1a128(b"abd"));
        assert_eq!(fnv1a128_hex(b"abc").len(), 32);
        assert_ne!(splitmix64(1), splitmix64(2));
    }
}
