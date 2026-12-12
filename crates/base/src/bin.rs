//! Versioned compact binary codec (`BinWriter`, `BinReader`) and chunked checkpoint primitives
//! shared across all Usual Office engines (`Document`, `Sheets`, `Canvas`, `Deck`).
//!
//! Zero external dependencies, zero `unsafe`, zero Serde overhead.

use std::collections::BTreeMap;

use crate::{Error, FxHashMap, Result};

/// Magic header for all Usual Office binary checkpoints and chunks.
pub const MAGIC: [u8; 4] = *b"UOCK";

/// Current binary checkpoint format version.
pub const FORMAT_VERSION: u16 = 1;

/// Chunk/payload kind tags written into binary headers.
pub mod kind {
    pub const PACKED_CHECKPOINT: u8 = 0x01;
    pub const PACKED_CHECKPOINT_BATCH: u8 = 0x02;
    pub const SHEETS_MANIFEST: u8 = 0x10;
    pub const SHEETS_POOL: u8 = 0x11;
    pub const SHEETS_ROW_BLOCK: u8 = 0x12;
    pub const DOC_MANIFEST: u8 = 0x20;
    pub const DOC_BLOCK_GROUP: u8 = 0x21;
    pub const CANVAS_MANIFEST: u8 = 0x30;
    pub const CANVAS_FRAME: u8 = 0x31;
    pub const SLIDES_MANIFEST: u8 = 0x40;
    pub const SLIDES_SLIDE: u8 = 0x41;
    pub const BOOK_MANIFEST: u8 = 0x50;
}

/// Output of a full or incremental chunked checkpoint.
///
/// - `manifest`: compact binary manifest describing engine metadata, non-chunked tables, and the
///   ordered list of active chunk keys.
/// - `dirty`: `(key, bytes)` pairs for chunks created or modified since the last checkpoint (or
///   all active chunks for `checkpoint_full`).
/// - `deleted`: chunk keys removed since the last checkpoint (empty for `checkpoint_full`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CheckpointDelta {
    pub manifest: Vec<u8>,
    pub dirty: Vec<(String, Vec<u8>)>,
    pub deleted: Vec<String>,
}

/// Versioned chunked binary checkpointing interface implemented by all four Usual Office engines.
pub trait ChunkedCheckpoint: Sized {
    /// Emits a complete checkpoint containing the manifest and every active chunk.
    /// Does not clear dirty tracking flags.
    fn checkpoint_full(&self) -> CheckpointDelta;

    /// Returns whether the engine has unsaved mutations (manifest or chunk changes) since creation
    /// or the last `checkpoint_dirty` / `from_checkpoint`.
    fn is_dirty(&self) -> bool;

    /// Emits an incremental checkpoint containing the manifest, only chunks dirtied since the last
    /// `checkpoint_dirty` call (or load), and any chunk keys deleted since then, then clears all
    /// dirty tracking state.
    fn checkpoint_dirty(&mut self) -> CheckpointDelta;

    /// Restores an engine from its binary `manifest` and a `chunks` lookup function.
    ///
    /// # Errors
    ///
    /// Returns [`Error`] with code `"invalid_file"` if the manifest or any referenced chunk is
    /// missing, corrupted, or has an unsupported format version.
    fn from_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> Result<Self>;
}

/// Packs a [`CheckpointDelta`] (manifest + all dirty chunks + deleted keys) into a single
/// self-contained binary blob suitable for zero-copy transfer across WASM boundaries.
#[must_use]
pub fn pack_checkpoint(delta: &CheckpointDelta) -> Vec<u8> {
    let approx = 16
        + delta.manifest.len()
        + delta
            .dirty
            .iter()
            .map(|(k, v)| k.len() + v.len() + 8)
            .sum::<usize>()
        + delta.deleted.iter().map(|k| k.len() + 4).sum::<usize>();
    let mut w = BinWriter::with_capacity(approx);
    w.write_header(kind::PACKED_CHECKPOINT);
    w.write_bytes(&delta.manifest);
    w.write_u32_var(delta.dirty.len() as u32);
    for (key, bytes) in &delta.dirty {
        w.write_str(key);
        w.write_bytes(bytes);
    }
    w.write_u32_var(delta.deleted.len() as u32);
    for key in &delta.deleted {
        w.write_str(key);
    }
    w.into_bytes()
}

/// Unpacks a binary blob produced by [`pack_checkpoint`] back into a [`CheckpointDelta`].
///
/// # Errors
///
/// Returns `invalid_file` if the header, version, or payload is malformed.
pub fn unpack_checkpoint(bytes: &[u8]) -> Result<CheckpointDelta> {
    let mut r = BinReader::new(bytes);
    r.read_header(kind::PACKED_CHECKPOINT)?;
    let manifest = r.read_bytes()?.to_vec();
    let dirty_len = r.read_usize()?;
    let mut dirty = Vec::with_capacity(dirty_len.min(r.remaining() / 2));
    for _ in 0..dirty_len {
        let key = r.read_string()?;
        let data = r.read_bytes()?.to_vec();
        dirty.push((key, data));
    }
    let deleted_len = r.read_usize()?;
    let mut deleted = Vec::with_capacity(deleted_len.min(r.remaining()));
    for _ in 0..deleted_len {
        deleted.push(r.read_string()?);
    }
    r.finish()?;
    Ok(CheckpointDelta {
        manifest,
        dirty,
        deleted,
    })
}

/// Packs a batch of `(target, CheckpointDelta)` pairs into a single self-contained binary blob
/// for 1-crossing transfer across WASM boundaries.
#[must_use]
pub fn pack_checkpoint_batch(items: &[(String, CheckpointDelta)]) -> Vec<u8> {
    let approx = 16
        + items
            .iter()
            .map(|(target, d)| {
                12 + target.len()
                    + d.manifest.len()
                    + d.dirty
                        .iter()
                        .map(|(k, v)| k.len() + v.len() + 8)
                        .sum::<usize>()
                    + d.deleted.iter().map(|k| k.len() + 4).sum::<usize>()
            })
            .sum::<usize>();
    let mut w = BinWriter::with_capacity(approx);
    w.write_header(kind::PACKED_CHECKPOINT_BATCH);
    w.write_u32_var(items.len() as u32);
    for (target, delta) in items {
        w.write_str(target);
        w.write_bytes(&delta.manifest);
        w.write_u32_var(delta.dirty.len() as u32);
        for (key, bytes) in &delta.dirty {
            w.write_str(key);
            w.write_bytes(bytes);
        }
        w.write_u32_var(delta.deleted.len() as u32);
        for key in &delta.deleted {
            w.write_str(key);
        }
    }
    w.into_bytes()
}

/// Unpacks a batch blob produced by [`pack_checkpoint_batch`] back into `(target, CheckpointDelta)` pairs.
///
/// # Errors
///
/// Returns `invalid_file` if the header, version, or payload is malformed.
pub fn unpack_checkpoint_batch(bytes: &[u8]) -> Result<Vec<(String, CheckpointDelta)>> {
    let mut r = BinReader::new(bytes);
    r.read_header(kind::PACKED_CHECKPOINT_BATCH)?;
    let count = r.read_usize()?;
    let mut items = Vec::with_capacity(count.min(r.remaining()));
    for _ in 0..count {
        let target = r.read_string()?;
        let manifest = r.read_bytes()?.to_vec();
        let dirty_len = r.read_usize()?;
        let mut dirty = Vec::with_capacity(dirty_len.min(r.remaining() / 2));
        for _ in 0..dirty_len {
            let key = r.read_string()?;
            let data = r.read_bytes()?.to_vec();
            dirty.push((key, data));
        }
        let deleted_len = r.read_usize()?;
        let mut deleted = Vec::with_capacity(deleted_len.min(r.remaining()));
        for _ in 0..deleted_len {
            deleted.push(r.read_string()?);
        }
        items.push((
            target,
            CheckpointDelta {
                manifest,
                dirty,
                deleted,
            },
        ));
    }
    r.finish()?;
    Ok(items)
}

/// Encodes an engine's full chunked checkpoint into a single packed binary `Vec<u8>`.
#[must_use]
pub fn encode_checkpoint<T: ChunkedCheckpoint>(engine: &T) -> Vec<u8> {
    pack_checkpoint(&engine.checkpoint_full())
}

/// Decodes an engine from a single packed binary checkpoint produced by [`encode_checkpoint`].
///
/// # Errors
///
/// Returns `invalid_file` if the packed envelope, manifest, or any chunk is invalid.
pub fn decode_checkpoint<T: ChunkedCheckpoint>(packed: &[u8]) -> Result<T> {
    open_packed(packed, |manifest, chunks| {
        T::from_checkpoint(manifest, chunks)
    })
}

/// Unpacks a packed binary checkpoint ([`pack_checkpoint`]) and hands its manifest and chunks to
/// `open`, which builds the engine from them (as `TabEngine::open_checkpoint` does, with a
/// workbook's assets).
///
/// # Errors
///
/// Returns `invalid_file` if the packed envelope is invalid, or what `open` returns.
pub fn open_packed<T>(
    packed: &[u8],
    open: impl for<'a> FnOnce(&[u8], &(dyn Fn(&str) -> Option<&'a [u8]> + '_)) -> Result<T>,
) -> Result<T> {
    let mut r = BinReader::new(packed);
    r.read_header(kind::PACKED_CHECKPOINT)?;
    let manifest = r.read_bytes()?;
    let dirty_len = r.read_usize()?;
    let mut map: FxHashMap<&str, &[u8]> = FxHashMap::with_capacity_and_hasher(
        dirty_len.min(r.remaining() / 2),
        rustc_hash::FxBuildHasher,
    );
    for _ in 0..dirty_len {
        let key = r.read_str()?;
        let data = r.read_bytes()?;
        map.insert(key, data);
    }
    let deleted_len = r.read_usize()?;
    for _ in 0..deleted_len {
        let _ = r.read_str()?;
    }
    r.finish()?;
    open(manifest, &|key| map.get(key).copied())
}

/// Compact little-endian / LEB128 binary writer.
#[derive(Debug, Default, Clone)]
pub struct BinWriter {
    buf: Vec<u8>,
}

impl BinWriter {
    #[must_use]
    pub fn new() -> Self {
        Self { buf: Vec::new() }
    }

    #[must_use]
    pub fn with_capacity(capacity: usize) -> Self {
        Self {
            buf: Vec::with_capacity(capacity),
        }
    }

    #[must_use]
    pub fn into_bytes(self) -> Vec<u8> {
        self.buf
    }

    #[must_use]
    pub fn as_slice(&self) -> &[u8] {
        &self.buf
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.buf.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    /// Writes `MAGIC`, `FORMAT_VERSION` (u16 LE), and a 1-byte `kind` tag.
    pub fn write_header(&mut self, kind: u8) {
        self.buf.extend_from_slice(&MAGIC);
        self.write_u16(FORMAT_VERSION);
        self.write_u8(kind);
    }

    pub fn write_u8(&mut self, v: u8) {
        self.buf.push(v);
    }

    pub fn write_bool(&mut self, v: bool) {
        self.buf.push(u8::from(v));
    }

    pub fn write_u16(&mut self, v: u16) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_u32_fixed(&mut self, v: u32) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_u64_fixed(&mut self, v: u64) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_f64(&mut self, v: f64) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    /// Unsigned LEB128 varint for `u32`.
    pub fn write_u32_var(&mut self, mut v: u32) {
        loop {
            let byte = (v & 0x7F) as u8;
            v >>= 7;
            if v == 0 {
                self.buf.push(byte);
                break;
            }
            self.buf.push(byte | 0x80);
        }
    }

    /// Unsigned LEB128 varint for `u64`.
    pub fn write_u64_var(&mut self, mut v: u64) {
        loop {
            let byte = (v & 0x7F) as u8;
            v >>= 7;
            if v == 0 {
                self.buf.push(byte);
                break;
            }
            self.buf.push(byte | 0x80);
        }
    }

    /// `ZigZag` + unsigned LEB128 varint for `i32`.
    pub fn write_i32_var(&mut self, v: i32) {
        #[allow(clippy::cast_sign_loss)]
        let zigzag = ((v << 1) ^ (v >> 31)) as u32;
        self.write_u32_var(zigzag);
    }

    /// `ZigZag` + unsigned LEB128 varint for `i64`.
    pub fn write_i64_var(&mut self, v: i64) {
        #[allow(clippy::cast_sign_loss)]
        let zigzag = ((v << 1) ^ (v >> 63)) as u64;
        self.write_u64_var(zigzag);
    }

    /// Writes `usize` as an unsigned LEB128 varint.
    pub fn write_usize(&mut self, v: usize) {
        self.write_u64_var(v as u64);
    }

    /// Writes length-prefixed raw bytes.
    pub fn write_bytes(&mut self, bytes: &[u8]) {
        self.write_usize(bytes.len());
        self.buf.extend_from_slice(bytes);
    }

    /// Writes raw bytes without a length prefix.
    pub fn write_raw(&mut self, bytes: &[u8]) {
        self.buf.extend_from_slice(bytes);
    }

    /// Writes length-prefixed UTF-8 string bytes.
    pub fn write_str(&mut self, s: &str) {
        self.write_bytes(s.as_bytes());
    }

    /// Writes a length-prefixed slice of fixed little-endian `u32` values.
    pub fn write_u32_slice(&mut self, values: &[u32]) {
        self.write_usize(values.len());
        self.buf.reserve(values.len() * 4);
        for &v in values {
            self.buf.extend_from_slice(&v.to_le_bytes());
        }
    }

    /// Writes a length-prefixed slice of fixed little-endian `u64` values.
    pub fn write_u64_slice(&mut self, values: &[u64]) {
        self.write_usize(values.len());
        self.buf.reserve(values.len() * 8);
        for &v in values {
            self.buf.extend_from_slice(&v.to_le_bytes());
        }
    }

    /// Writes an `Option<T>` using a 1-byte presence tag followed by `f` when `Some`.
    pub fn write_opt<T>(&mut self, opt: Option<&T>, mut f: impl FnMut(&mut Self, &T)) {
        match opt {
            None => self.write_u8(0),
            Some(v) => {
                self.write_u8(1);
                f(self, v);
            }
        }
    }

    /// Writes a slice using a varint length prefix followed by `f` for each item.
    pub fn write_slice<T>(&mut self, items: &[T], mut f: impl FnMut(&mut Self, &T)) {
        self.write_usize(items.len());
        for item in items {
            f(self, item);
        }
    }

    /// Writes a `BTreeMap<K, V>` using a varint length prefix followed by `fk` and `fv` per entry.
    pub fn write_btree_map<K, V>(
        &mut self,
        map: &BTreeMap<K, V>,
        mut fk: impl FnMut(&mut Self, &K),
        mut fv: impl FnMut(&mut Self, &V),
    ) {
        self.write_usize(map.len());
        for (k, v) in map {
            fk(self, k);
            fv(self, v);
        }
    }
}

/// Bounds-checked binary reader paired with [`BinWriter`].
#[derive(Debug, Clone)]
pub struct BinReader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> BinReader<'a> {
    #[must_use]
    pub fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, pos: 0 }
    }

    #[must_use]
    pub fn remaining(&self) -> usize {
        self.bytes.len().saturating_sub(self.pos)
    }

    #[must_use]
    pub fn position(&self) -> usize {
        self.pos
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let end = self
            .pos
            .checked_add(n)
            .ok_or_else(|| Error::invalid_file("binary checkpoint offset overflow"))?;
        let slice = self
            .bytes
            .get(self.pos..end)
            .ok_or_else(|| Error::invalid_file("binary checkpoint ended unexpectedly"))?;
        self.pos = end;
        Ok(slice)
    }

    /// Verifies that no trailing bytes remain.
    ///
    /// # Errors
    /// Returns `invalid_file` if unread trailing bytes are present.
    pub fn finish(&self) -> Result<()> {
        if self.pos == self.bytes.len() {
            Ok(())
        } else {
            Err(Error::invalid_file(format!(
                "binary checkpoint has {} trailing bytes",
                self.bytes.len() - self.pos
            )))
        }
    }

    /// Reads and validates `MAGIC`, `FORMAT_VERSION`, and `expected_kind`.
    ///
    /// # Errors
    /// Returns `invalid_file` on magic, version, or kind mismatch.
    pub fn read_header(&mut self, expected_kind: u8) -> Result<()> {
        let magic = self.take(4)?;
        if magic != MAGIC {
            return Err(Error::invalid_file(
                "not a Usual Office binary checkpoint (bad magic)",
            ));
        }
        let version = self.read_u16()?;
        if version != FORMAT_VERSION {
            return Err(Error::invalid_file(format!(
                "unsupported binary checkpoint version {version} (expected {FORMAT_VERSION})"
            )));
        }
        let actual_kind = self.read_u8()?;
        if actual_kind != expected_kind {
            return Err(Error::invalid_file(format!(
                "unexpected binary checkpoint kind 0x{actual_kind:02x} (expected 0x{expected_kind:02x})"
            )));
        }
        Ok(())
    }

    /// # Errors
    /// Returns `invalid_file` if fewer than 1 byte remains.
    pub fn read_u8(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }

    /// # Errors
    /// Returns `invalid_file` if the byte is not 0 or 1.
    pub fn read_bool(&mut self) -> Result<bool> {
        match self.read_u8()? {
            0 => Ok(false),
            1 => Ok(true),
            other => Err(Error::invalid_file(format!(
                "invalid boolean byte {other} in binary checkpoint"
            ))),
        }
    }

    /// # Errors
    /// Returns `invalid_file` if fewer than 2 bytes remain.
    pub fn read_u16(&mut self) -> Result<u16> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    /// # Errors
    /// Returns `invalid_file` if fewer than 4 bytes remain.
    pub fn read_u32_fixed(&mut self) -> Result<u32> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    /// # Errors
    /// Returns `invalid_file` if fewer than 8 bytes remain.
    pub fn read_u64_fixed(&mut self) -> Result<u64> {
        let b = self.take(8)?;
        Ok(u64::from_le_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    /// # Errors
    /// Returns `invalid_file` if fewer than 8 bytes remain.
    pub fn read_f64(&mut self) -> Result<f64> {
        Ok(f64::from_bits(self.read_u64_fixed()?))
    }

    /// # Errors
    /// Returns `invalid_file` on truncated or overflowing LEB128 `u32`.
    pub fn read_u32_var(&mut self) -> Result<u32> {
        let mut out = 0_u32;
        let mut shift = 0_u32;
        loop {
            let byte = self.read_u8()?;
            if shift == 28 && byte > 0x0F {
                return Err(Error::invalid_file("varint u32 overflow"));
            }
            out |= u32::from(byte & 0x7F) << shift;
            if byte & 0x80 == 0 {
                return Ok(out);
            }
            shift += 7;
            if shift >= 35 {
                return Err(Error::invalid_file("varint u32 too long"));
            }
        }
    }

    /// # Errors
    /// Returns `invalid_file` on truncated or overflowing LEB128 `u64`.
    pub fn read_u64_var(&mut self) -> Result<u64> {
        let mut out = 0_u64;
        let mut shift = 0_u32;
        loop {
            let byte = self.read_u8()?;
            if shift == 63 && byte > 0x01 {
                return Err(Error::invalid_file("varint u64 overflow"));
            }
            out |= u64::from(byte & 0x7F) << shift;
            if byte & 0x80 == 0 {
                return Ok(out);
            }
            shift += 7;
            if shift >= 70 {
                return Err(Error::invalid_file("varint u64 too long"));
            }
        }
    }

    /// # Errors
    /// Returns `invalid_file` on truncated or overflowing `ZigZag` LEB128 `i32`.
    pub fn read_i32_var(&mut self) -> Result<i32> {
        let z = self.read_u32_var()?;
        #[allow(clippy::cast_possible_wrap)]
        Ok(((z >> 1) as i32) ^ -((z & 1) as i32))
    }

    /// # Errors
    /// Returns `invalid_file` on truncated or overflowing `ZigZag` LEB128 `i64`.
    pub fn read_i64_var(&mut self) -> Result<i64> {
        let z = self.read_u64_var()?;
        #[allow(clippy::cast_possible_wrap)]
        Ok(((z >> 1) as i64) ^ -((z & 1) as i64))
    }

    /// # Errors
    /// Returns `invalid_file` if the varint does not fit in `usize`.
    pub fn read_usize(&mut self) -> Result<usize> {
        let n = self.read_u64_var()?;
        usize::try_from(n).map_err(|_| Error::invalid_file("length exceeds platform usize"))
    }

    /// # Errors
    /// Returns `invalid_file` if the length prefix exceeds remaining bytes.
    pub fn read_bytes(&mut self) -> Result<&'a [u8]> {
        let len = self.read_usize()?;
        self.take(len)
    }

    /// # Errors
    /// Returns `invalid_file` if `n` bytes are not available.
    pub fn read_raw(&mut self, n: usize) -> Result<&'a [u8]> {
        self.take(n)
    }

    /// # Errors
    /// Returns `invalid_file` on truncated bytes or invalid UTF-8.
    pub fn read_str(&mut self) -> Result<&'a str> {
        let bytes = self.read_bytes()?;
        std::str::from_utf8(bytes)
            .map_err(|_| Error::invalid_file("invalid UTF-8 in binary checkpoint"))
    }

    /// # Errors
    /// Returns `invalid_file` on truncated bytes or invalid UTF-8.
    pub fn read_string(&mut self) -> Result<String> {
        Ok(self.read_str()?.to_owned())
    }

    /// Reads a length-prefixed vector of fixed little-endian `u32` values.
    ///
    /// # Errors
    /// Returns `invalid_file` if fewer than `len * 4` bytes remain.
    pub fn read_u32_vec(&mut self) -> Result<Vec<u32>> {
        let len = self.read_usize()?;
        let byte_len = len
            .checked_mul(4)
            .ok_or_else(|| Error::invalid_file("u32 slice length overflow"))?;
        let raw = self.take(byte_len)?;
        let mut out = Vec::with_capacity(len);
        for chunk in raw.chunks_exact(4) {
            out.push(u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
        }
        Ok(out)
    }

    /// Reads a length-prefixed vector of fixed little-endian `u64` values.
    ///
    /// # Errors
    /// Returns `invalid_file` if fewer than `len * 8` bytes remain.
    pub fn read_u64_vec(&mut self) -> Result<Vec<u64>> {
        let len = self.read_usize()?;
        let byte_len = len
            .checked_mul(8)
            .ok_or_else(|| Error::invalid_file("u64 slice length overflow"))?;
        let raw = self.take(byte_len)?;
        let mut out = Vec::with_capacity(len);
        for chunk in raw.chunks_exact(8) {
            out.push(u64::from_le_bytes([
                chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
            ]));
        }
        Ok(out)
    }

    /// Reads an `Option<T>` written by [`BinWriter::write_opt`].
    ///
    /// # Errors
    /// Returns `invalid_file` on invalid tag or inner decode error.
    pub fn read_opt<T>(&mut self, mut f: impl FnMut(&mut Self) -> Result<T>) -> Result<Option<T>> {
        match self.read_u8()? {
            0 => Ok(None),
            1 => Ok(Some(f(self)?)),
            other => Err(Error::invalid_file(format!(
                "invalid option tag {other} in binary checkpoint"
            ))),
        }
    }

    /// Reads a `Vec<T>` written by [`BinWriter::write_slice`].
    ///
    /// # Errors
    /// Returns `invalid_file` on length or item decode error.
    pub fn read_vec<T>(&mut self, mut f: impl FnMut(&mut Self) -> Result<T>) -> Result<Vec<T>> {
        let len = self.read_usize()?;
        let mut out = Vec::with_capacity(len.min(self.remaining()));
        for _ in 0..len {
            out.push(f(self)?);
        }
        Ok(out)
    }

    /// Reads a `BTreeMap<K, V>` written by [`BinWriter::write_btree_map`].
    ///
    /// # Errors
    /// Returns `invalid_file` on length or entry decode error.
    pub fn read_btree_map<K: Ord, V>(
        &mut self,
        mut fk: impl FnMut(&mut Self) -> Result<K>,
        mut fv: impl FnMut(&mut Self) -> Result<V>,
    ) -> Result<BTreeMap<K, V>> {
        let len = self.read_usize()?;
        let mut out = BTreeMap::new();
        for _ in 0..len {
            let k = fk(self)?;
            let v = fv(self)?;
            out.insert(k, v);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primitives_varints_and_collections_roundtrip() {
        let mut w = BinWriter::new();
        w.write_header(kind::SHEETS_MANIFEST);
        w.write_u8(0xAB);
        w.write_bool(true);
        w.write_bool(false);
        w.write_u16(0x1234);
        w.write_u32_fixed(0xDEAD_BEEF);
        w.write_u64_fixed(0x0123_4567_89AB_CDEF);
        w.write_f64(-1234.56789);
        for v in [0_u32, 1, 127, 128, 16_384, u32::MAX] {
            w.write_u32_var(v);
        }
        for v in [0_u64, 1, 127, 128, (1_u64 << 53) + 7, u64::MAX] {
            w.write_u64_var(v);
        }
        for v in [0_i32, 1, -1, 63, -64, 64, -65, i32::MIN, i32::MAX] {
            w.write_i32_var(v);
        }
        for v in [0_i64, 1, -1, 63, -64, i64::MIN, i64::MAX] {
            w.write_i64_var(v);
        }
        w.write_str("hello 🌍");
        w.write_bytes(&[1, 2, 3, 4]);
        w.write_u32_slice(&[10, 20, 30]);
        w.write_u64_slice(&[100, 200, u64::MAX]);
        w.write_opt(Some(&42_u32), |w, &v| w.write_u32_var(v));
        w.write_opt::<u32>(None, |w, &v| w.write_u32_var(v));
        let mut map = BTreeMap::new();
        map.insert("a".to_owned(), 1_i32);
        map.insert("b".to_owned(), -2_i32);
        w.write_btree_map(&map, |w, k| w.write_str(k), |w, &v| w.write_i32_var(v));

        let bytes = w.into_bytes();
        let mut r = BinReader::new(&bytes);
        r.read_header(kind::SHEETS_MANIFEST).unwrap();
        assert_eq!(r.read_u8().unwrap(), 0xAB);
        assert!(r.read_bool().unwrap());
        assert!(!r.read_bool().unwrap());
        assert_eq!(r.read_u16().unwrap(), 0x1234);
        assert_eq!(r.read_u32_fixed().unwrap(), 0xDEAD_BEEF);
        assert_eq!(r.read_u64_fixed().unwrap(), 0x0123_4567_89AB_CDEF);
        assert_eq!(r.read_f64().unwrap().to_bits(), (-1234.56789_f64).to_bits());
        for expected in [0_u32, 1, 127, 128, 16_384, u32::MAX] {
            assert_eq!(r.read_u32_var().unwrap(), expected);
        }
        for expected in [0_u64, 1, 127, 128, (1_u64 << 53) + 7, u64::MAX] {
            assert_eq!(r.read_u64_var().unwrap(), expected);
        }
        for expected in [0_i32, 1, -1, 63, -64, 64, -65, i32::MIN, i32::MAX] {
            assert_eq!(r.read_i32_var().unwrap(), expected);
        }
        for expected in [0_i64, 1, -1, 63, -64, i64::MIN, i64::MAX] {
            assert_eq!(r.read_i64_var().unwrap(), expected);
        }
        assert_eq!(r.read_str().unwrap(), "hello 🌍");
        assert_eq!(r.read_bytes().unwrap(), &[1, 2, 3, 4]);
        assert_eq!(r.read_u32_vec().unwrap(), vec![10, 20, 30]);
        assert_eq!(r.read_u64_vec().unwrap(), vec![100, 200, u64::MAX]);
        assert_eq!(r.read_opt(BinReader::read_u32_var).unwrap(), Some(42));
        assert_eq!(r.read_opt(BinReader::read_u32_var).unwrap(), None);
        let decoded_map = r
            .read_btree_map(BinReader::read_string, BinReader::read_i32_var)
            .unwrap();
        assert_eq!(decoded_map, map);
        r.finish().unwrap();
    }

    #[test]
    fn pack_and_unpack_checkpoint_delta_roundtrip() {
        let delta = CheckpointDelta {
            manifest: vec![1, 2, 3],
            dirty: vec![
                ("s:1:pool".to_owned(), vec![10, 20]),
                ("s:1:b:0".to_owned(), vec![30, 40, 50]),
            ],
            deleted: vec!["s:1:b:5".to_owned()],
        };
        let packed = pack_checkpoint(&delta);
        assert_eq!(unpack_checkpoint(&packed).unwrap(), delta);
    }

    #[test]
    fn rejects_corrupt_header_and_trailing_bytes() {
        assert!(BinReader::new(b"NOPE\x01\x00\x01").read_header(1).is_err());
        assert!(BinReader::new(b"UOCK\x02\x00\x01").read_header(1).is_err());
        assert!(BinReader::new(b"UOCK\x01\x00\x02").read_header(1).is_err());
        let mut r = BinReader::new(b"UOCK\x01\x00\x01\x99");
        r.read_header(1).unwrap();
        assert!(r.finish().is_err());
    }
}
