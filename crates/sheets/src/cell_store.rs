//! Chunked row-block typed cell storage with per-sheet string interning.
//!
//! Each `RowBlock` covers [`BLOCK_ROWS`] consecutive rows (64 rows × up to 16,384 columns),
//! storing sorted row-major packed `(row_off << 14) | col` positions in a `Vec<u32>` (4 bytes)
//! alongside NaN-boxed 8-byte [`CellVal`] entries in a parallel `Vec<CellVal>` (`SoA` = 12 B/cell).
//!
//! Canonical finite numbers and canonical `TRUE`/`FALSE` booleans are stored inline with zero
//! string storage and zero re-parsing on formula reads. Non-canonical numbers/booleans, text,
//! and formulas are deduplicated in [`StringPool`] (`Arc<str>` + cached parsed [`Value`]).

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::sync::Arc;

use usual_base::FxHashMap;

use crate::{CellRef, MAX_COLS, Range, Value};

/// Number of consecutive worksheet rows grouped into one chunk.
pub(crate) const BLOCK_ROWS: u32 = 64;
const COL_SHIFT: u32 = 14;
const COL_MASK: u32 = (1 << COL_SHIFT) - 1;

const _: () = assert!((1u32 << COL_SHIFT) == MAX_COLS);

/// Interned string identifier inside a sheet's [`StringPool`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) struct SymId(pub(crate) u32);

/// NaN-boxed 8-byte cell entry:
/// - Any finite `f64` (bits `(b & QNAN) != QNAN`) is stored directly as its IEEE-754 bits.
/// - Quiet NaN tagged payloads hold `Bool`, `Sym(SymId)` (non-formula), or `Formula(SymId)`.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct CellVal(u64);

const QNAN: u64 = 0x7FF8_0000_0000_0000;
const TAG_MASK: u64 = 0x7FFF_0000_0000_0000;
const TAG_BOOL: u64 = 0x7FF9_0000_0000_0000;
const TAG_SYM: u64 = 0x7FFA_0000_0000_0000;
const TAG_FORMULA: u64 = 0x7FFB_0000_0000_0000;
const PAYLOAD_MASK: u64 = 0x0000_0000_FFFF_FFFF;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum CellDecoded {
    Number(f64),
    Bool(bool),
    Sym(SymId),
    Formula(SymId),
}

impl CellVal {
    #[inline]
    pub(crate) fn number(n: f64) -> Self {
        debug_assert!(n.is_finite());
        Self(n.to_bits())
    }

    #[inline]
    pub(crate) fn bool(b: bool) -> Self {
        Self(TAG_BOOL | u64::from(b))
    }

    #[inline]
    pub(crate) fn sym(id: SymId) -> Self {
        Self(TAG_SYM | u64::from(id.0))
    }

    #[inline]
    pub(crate) fn formula(id: SymId) -> Self {
        Self(TAG_FORMULA | u64::from(id.0))
    }

    #[inline]
    pub(crate) fn is_formula(self) -> bool {
        (self.0 & TAG_MASK) == TAG_FORMULA
    }

    #[inline]
    pub(crate) fn as_formula_sym(self) -> Option<SymId> {
        self.is_formula()
            .then_some(SymId((self.0 & PAYLOAD_MASK) as u32))
    }

    #[inline]
    pub(crate) const fn raw_bits(self) -> u64 {
        self.0
    }

    pub(crate) fn from_raw_bits(bits: u64, pool_len: usize) -> usual_base::Result<Self> {
        if (bits & QNAN) != QNAN {
            let f = f64::from_bits(bits);
            if !f.is_finite() {
                return Err(usual_base::Error::invalid_file("non-finite CellVal number"));
            }
            return Ok(Self(bits));
        }
        match bits & TAG_MASK {
            TAG_BOOL => {
                if (bits & !TAG_MASK) > 1 {
                    return Err(usual_base::Error::invalid_file(
                        "invalid CellVal bool payload",
                    ));
                }
                Ok(Self(bits))
            }
            TAG_SYM | TAG_FORMULA => {
                let payload = bits & !TAG_MASK;
                let id = (bits & PAYLOAD_MASK) as usize;
                if payload != (id as u64) || id >= pool_len {
                    return Err(usual_base::Error::invalid_file(
                        "CellVal symbol id out of range",
                    ));
                }
                Ok(Self(bits))
            }
            _ => Err(usual_base::Error::invalid_file("unknown CellVal tag")),
        }
    }

    #[inline]
    pub(crate) fn decode(self) -> CellDecoded {
        if (self.0 & QNAN) != QNAN {
            return CellDecoded::Number(f64::from_bits(self.0));
        }
        match self.0 & TAG_MASK {
            TAG_BOOL => CellDecoded::Bool((self.0 & 1) != 0),
            TAG_SYM => CellDecoded::Sym(SymId((self.0 & PAYLOAD_MASK) as u32)),
            TAG_FORMULA => CellDecoded::Formula(SymId((self.0 & PAYLOAD_MASK) as u32)),
            _ => unreachable!("invalid CellVal tag"),
        }
    }
}

impl std::fmt::Debug for CellVal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.decode().fmt(f)
    }
}

#[derive(Debug, Clone)]
struct PoolEntry {
    text: Arc<str>,
    parsed: Value,
}

/// Per-sheet deduplicated string table for text, non-canonical literals, and formulas.
#[derive(Debug, Clone, Default)]
pub(crate) struct StringPool {
    entries: Vec<PoolEntry>,
    index: FxHashMap<Arc<str>, SymId>,
    dirty: bool,
}

impl StringPool {
    #[inline]
    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }

    #[inline]
    pub(crate) fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    #[inline]
    pub(crate) fn is_dirty(&self) -> bool {
        self.dirty
    }

    #[inline]
    pub(crate) fn clear_dirty(&mut self) {
        self.dirty = false;
    }

    #[inline]
    pub(crate) fn mark_dirty(&mut self) {
        if !self.entries.is_empty() {
            self.dirty = true;
        }
    }

    pub(crate) fn entries_raw(&self) -> impl Iterator<Item = (&str, bool)> + '_ {
        self.entries
            .iter()
            .map(|e| (e.text.as_ref(), e.text.starts_with('=')))
    }

    pub(crate) fn from_entries(raw: Vec<(&str, bool)>) -> Self {
        let len = raw.len();
        let mut entries = Vec::with_capacity(len);
        let mut index = FxHashMap::with_capacity_and_hasher(len, usual_base::FxBuildHasher);
        for (i, (text, is_formula)) in raw.into_iter().enumerate() {
            let arc: Arc<str> = Arc::from(text);
            let parsed = if is_formula {
                Value::Empty
            } else {
                Value::parse_arc(&arc).unwrap_or(Value::Empty)
            };
            let id = SymId(i as u32);
            entries.push(PoolEntry {
                text: Arc::clone(&arc),
                parsed,
            });
            index.insert(arc, id);
        }
        Self {
            entries,
            index,
            dirty: false,
        }
    }

    #[inline]
    pub(crate) fn intern(&mut self, s: &str, is_formula: bool) -> SymId {
        if let Some(&id) = self.index.get(s) {
            return id;
        }
        let arc: Arc<str> = Arc::from(s);
        let parsed = if is_formula {
            Value::Empty
        } else {
            Value::parse_arc(&arc).unwrap_or(Value::Empty)
        };
        let id = SymId(self.entries.len() as u32);
        self.entries.push(PoolEntry {
            text: Arc::clone(&arc),
            parsed,
        });
        self.index.insert(arc, id);
        self.dirty = true;
        id
    }

    #[inline]
    pub(crate) fn get(&self, id: SymId) -> &str {
        &self.entries[id.0 as usize].text
    }

    #[inline]
    pub(crate) fn parsed(&self, id: SymId) -> &Value {
        &self.entries[id.0 as usize].parsed
    }

    #[inline]
    pub(crate) fn value_of(&self, val: CellVal) -> Value {
        match val.decode() {
            CellDecoded::Number(n) => Value::Number(n),
            CellDecoded::Bool(b) => Value::Bool(b),
            CellDecoded::Sym(id) => self.parsed(id).clone(),
            CellDecoded::Formula(_) => Value::Empty,
        }
    }

    #[inline]
    pub(crate) fn format_val<'a>(&'a self, val: CellVal, buf: &'a mut [u8; 32]) -> &'a str {
        match val.decode() {
            CellDecoded::Number(n) => format_canonical_f64(n, buf),
            CellDecoded::Bool(true) => "TRUE",
            CellDecoded::Bool(false) => "FALSE",
            CellDecoded::Sym(id) | CellDecoded::Formula(id) => self.get(id),
        }
    }

    #[inline]
    pub(crate) fn input_cow(&self, val: CellVal) -> Cow<'_, str> {
        match val.decode() {
            CellDecoded::Number(n) => {
                let mut buf = [0u8; 32];
                Cow::Owned(format_canonical_f64(n, &mut buf).to_owned())
            }
            CellDecoded::Bool(true) => Cow::Borrowed("TRUE"),
            CellDecoded::Bool(false) => Cow::Borrowed("FALSE"),
            CellDecoded::Sym(id) | CellDecoded::Formula(id) => Cow::Borrowed(self.get(id)),
        }
    }

    #[inline]
    pub(crate) fn input_string(&self, val: CellVal) -> String {
        match val.decode() {
            CellDecoded::Number(n) => {
                let mut buf = [0u8; 32];
                format_canonical_f64(n, &mut buf).to_owned()
            }
            CellDecoded::Bool(true) => "TRUE".to_owned(),
            CellDecoded::Bool(false) => "FALSE".to_owned(),
            CellDecoded::Sym(id) | CellDecoded::Formula(id) => self.get(id).to_owned(),
        }
    }

    pub(crate) fn encode(&mut self, input: &str) -> CellVal {
        let bytes = input.as_bytes();
        if bytes.first() == Some(&b'=') {
            return CellVal::formula(self.intern(input, true));
        }
        if let Some(n) = parse_canonical_int(bytes) {
            return CellVal::number(n);
        }
        if input == "TRUE" {
            return CellVal::bool(true);
        }
        if input == "FALSE" {
            return CellVal::bool(false);
        }
        if let Some(n) = parse_canonical_decimal(input) {
            return CellVal::number(n);
        }
        CellVal::sym(self.intern(input, false))
    }
}

/// Fast exact parser for canonical ASCII integers that are guaranteed to round-trip byte-for-byte
/// when formatted back from `f64` (no leading zeros, no `+`, no `-0`, up to 15 digits).
#[inline]
fn parse_canonical_int(bytes: &[u8]) -> Option<f64> {
    if bytes.is_empty() {
        return None;
    }
    if bytes == b"0" {
        return Some(0.0);
    }
    let (neg, digits) = if bytes[0] == b'-' {
        (true, &bytes[1..])
    } else {
        (false, bytes)
    };
    if digits.is_empty() || digits.len() > 15 || digits[0] < b'1' || digits[0] > b'9' {
        return None;
    }
    let mut acc: u64 = u64::from(digits[0] - b'0');
    for &b in &digits[1..] {
        if !b.is_ascii_digit() {
            return None;
        }
        acc = acc * 10 + u64::from(b - b'0');
    }
    #[allow(clippy::cast_precision_loss)]
    let value = acc as f64;
    Some(if neg { -value } else { value })
}

/// Parses a non-integer decimal literal only when `f64` Display round-trips it byte-for-byte.
#[inline]
fn parse_canonical_decimal(input: &str) -> Option<f64> {
    let bytes = input.as_bytes();
    if bytes.len() < 3 || bytes.len() > 17 {
        return None;
    }
    // Must not end in '0' (trailing zeros do not round-trip from f64 Display).
    if *bytes.last()? == b'0' {
        return None;
    }
    let mut i = usize::from(bytes[0] == b'-');
    if i >= bytes.len() {
        return None;
    }
    if bytes[i] == b'0' {
        i += 1;
        if bytes.get(i) != Some(&b'.') {
            return None;
        }
    } else if (b'1'..=b'9').contains(&bytes[i]) {
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if bytes.get(i) != Some(&b'.') {
            return None;
        }
    } else {
        return None;
    }
    i += 1; // skip '.'
    if i >= bytes.len() {
        return None;
    }
    while i < bytes.len() {
        if !bytes[i].is_ascii_digit() {
            return None;
        }
        i += 1;
    }
    let n: f64 = input.parse().ok()?;
    if !n.is_finite() || n.fract() == 0.0 {
        return None;
    }
    let mut buf = [0u8; 32];
    let formatted = format_f64_display(n, &mut buf);
    (formatted.as_bytes() == bytes).then_some(n)
}

#[inline]
fn format_f64_display(n: f64, buf: &mut [u8; 32]) -> &str {
    struct SliceWriter<'a> {
        buf: &'a mut [u8],
        pos: usize,
    }
    impl Write for SliceWriter<'_> {
        fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
            let len = data.len().min(self.buf.len() - self.pos);
            self.buf[self.pos..self.pos + len].copy_from_slice(&data[..len]);
            self.pos += len;
            Ok(len)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut w = SliceWriter { buf, pos: 0 };
    let _ = write!(w, "{n}");
    let len = w.pos;
    std::str::from_utf8(&buf[..len]).expect("f64 display is ASCII")
}

#[inline]
fn format_canonical_f64(n: f64, buf: &mut [u8; 32]) -> &str {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        #[allow(clippy::cast_possible_truncation)]
        let v = n as i64;
        if v == 0 {
            return "0";
        }
        let neg = v < 0;
        let mut mag = v.unsigned_abs();
        let mut i = buf.len();
        while mag > 0 {
            i -= 1;
            buf[i] = b'0' + (mag % 10) as u8;
            mag /= 10;
        }
        if neg {
            i -= 1;
            buf[i] = b'-';
        }
        return std::str::from_utf8(&buf[i..]).expect("integer digits are ASCII");
    }
    format_f64_display(n, buf)
}

#[inline]
const fn pack_pos(row_off: u32, col: u32) -> u32 {
    (row_off << COL_SHIFT) | col
}

#[inline]
const fn unpack_pos(block_id: u32, pos: u32) -> CellRef {
    CellRef {
        row: block_id * BLOCK_ROWS + (pos >> COL_SHIFT),
        col: pos & COL_MASK,
    }
}

/// One chunk of up to [`BLOCK_ROWS`] rows stored in sorted row-major order.
#[derive(Debug, Clone, Default)]
pub(crate) struct RowBlock {
    pub(crate) pos: Vec<u32>,
    pub(crate) vals: Vec<CellVal>,
    pub(crate) max_col: u16,
    pub(crate) formula_count: u32,
    pub(crate) dirty: bool,
}

impl RowBlock {
    #[inline]
    fn is_empty(&self) -> bool {
        self.pos.is_empty()
    }

    #[inline]
    fn shrink_to_fit(&mut self) {
        self.pos.shrink_to_fit();
        self.vals.shrink_to_fit();
    }

    fn recompute_max_col(&mut self) {
        self.max_col = self
            .pos
            .iter()
            .map(|&p| (p & COL_MASK) as u16)
            .max()
            .unwrap_or(0);
    }

    fn with_capacity(cap: usize) -> Self {
        Self {
            pos: Vec::with_capacity(cap),
            vals: Vec::with_capacity(cap),
            max_col: 0,
            formula_count: 0,
            dirty: false,
        }
    }

    #[inline]
    fn get(&self, packed: u32) -> Option<CellVal> {
        self.pos
            .binary_search(&packed)
            .ok()
            .map(|idx| self.vals[idx])
    }

    #[inline]
    fn push_tail(&mut self, packed: u32, val: CellVal) {
        let col = (packed & COL_MASK) as u16;
        if col > self.max_col {
            self.max_col = col;
        }
        if val.is_formula() {
            self.formula_count += 1;
        }
        self.pos.push(packed);
        self.vals.push(val);
        self.dirty = true;
    }

    /// Inserts or replaces a cell in this block. Returns `(old_val)`.
    fn insert(&mut self, packed: u32, val: CellVal) -> Option<CellVal> {
        if self.pos.last().is_none_or(|&last| packed > last) {
            self.push_tail(packed, val);
            return None;
        }
        match self.pos.binary_search(&packed) {
            Ok(idx) => {
                let old = self.vals[idx];
                if old.is_formula() != val.is_formula() {
                    if val.is_formula() {
                        self.formula_count += 1;
                    } else {
                        self.formula_count -= 1;
                    }
                }
                self.vals[idx] = val;
                self.dirty = true;
                Some(old)
            }
            Err(idx) => {
                let col = (packed & COL_MASK) as u16;
                if col > self.max_col {
                    self.max_col = col;
                }
                if val.is_formula() {
                    self.formula_count += 1;
                }
                self.pos.insert(idx, packed);
                self.vals.insert(idx, val);
                self.dirty = true;
                None
            }
        }
    }

    fn remove(&mut self, packed: u32) -> Option<CellVal> {
        let idx = self.pos.binary_search(&packed).ok()?;
        let pos = self.pos.remove(idx);
        let old = self.vals.remove(idx);
        if old.is_formula() {
            self.formula_count -= 1;
        }
        if (pos & COL_MASK) as u16 == self.max_col {
            self.recompute_max_col();
        }
        self.dirty = true;
        Some(old)
    }

    /// Clears all cells in `[row_start_off..=row_end_off] × [start_col..=end_col]`.
    /// Returns `(removed_total, removed_formulas)`.
    fn clear_rect(
        &mut self,
        row_start_off: u32,
        row_end_off: u32,
        start_col: u32,
        end_col: u32,
    ) -> (usize, usize) {
        let lo_pos = pack_pos(row_start_off, start_col);
        let hi_pos = pack_pos(row_end_off, end_col);
        let start_idx = self.pos.partition_point(|&p| p < lo_pos);
        let end_idx = self.pos.partition_point(|&p| p <= hi_pos);
        if start_idx == end_idx {
            return (0, 0);
        }
        let mut removed = 0usize;
        let mut removed_formulas = 0usize;
        let mut write = start_idx;
        let mut max_col_hit = false;
        for read in start_idx..end_idx {
            let p = self.pos[read];
            let col = p & COL_MASK;
            if col >= start_col && col <= end_col {
                removed += 1;
                if self.vals[read].is_formula() {
                    removed_formulas += 1;
                }
                if col as u16 == self.max_col {
                    max_col_hit = true;
                }
            } else {
                if write != read {
                    self.pos[write] = p;
                    self.vals[write] = self.vals[read];
                }
                write += 1;
            }
        }
        if removed > 0 {
            let tail = self.pos.len() - end_idx;
            if tail > 0 && write != end_idx {
                self.pos.copy_within(end_idx.., write);
                self.vals.copy_within(end_idx.., write);
            }
            let new_len = write + tail;
            self.pos.truncate(new_len);
            self.vals.truncate(new_len);
            self.formula_count -= removed_formulas as u32;
            if max_col_hit {
                self.recompute_max_col();
            }
            self.dirty = true;
        }
        (removed, removed_formulas)
    }
}

/// Chunked typed cell store for one worksheet.
#[derive(Debug, Clone, Default)]
pub(crate) struct CellStore {
    blocks: BTreeMap<u32, RowBlock>,
    pool: StringPool,
    len: usize,
    formula_count: usize,
    deleted_blocks: BTreeSet<u32>,
}

impl PartialEq for CellStore {
    fn eq(&self, other: &Self) -> bool {
        if self.len != other.len || self.formula_count != other.formula_count {
            return false;
        }
        if self.blocks.len() != other.blocks.len() {
            return false;
        }
        for ((&bid_a, ba), (&bid_b, bb)) in self.blocks.iter().zip(other.blocks.iter()) {
            if bid_a != bid_b || ba.pos != bb.pos {
                return false;
            }
            for (&va, &vb) in ba.vals.iter().zip(bb.vals.iter()) {
                match (va.decode(), vb.decode()) {
                    (CellDecoded::Number(x), CellDecoded::Number(y)) => {
                        if x.to_bits() != y.to_bits() {
                            return false;
                        }
                    }
                    (CellDecoded::Bool(x), CellDecoded::Bool(y)) => {
                        if x != y {
                            return false;
                        }
                    }
                    (CellDecoded::Sym(a), CellDecoded::Sym(b))
                    | (CellDecoded::Formula(a), CellDecoded::Formula(b)) => {
                        if self.pool.get(a) != other.pool.get(b) {
                            return false;
                        }
                    }
                    _ => return false,
                }
            }
        }
        true
    }
}

impl CellStore {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn from_parts(pool: StringPool, blocks: BTreeMap<u32, RowBlock>) -> Self {
        let mut len = 0usize;
        let mut formula_count = 0usize;
        for block in blocks.values() {
            len += block.pos.len();
            formula_count += block.formula_count as usize;
        }
        Self {
            blocks,
            pool,
            len,
            formula_count,
            deleted_blocks: BTreeSet::new(),
        }
    }

    pub(crate) fn blocks(&self) -> &BTreeMap<u32, RowBlock> {
        &self.blocks
    }

    pub(crate) fn blocks_mut(&mut self) -> &mut BTreeMap<u32, RowBlock> {
        &mut self.blocks
    }

    pub(crate) fn pool(&self) -> &StringPool {
        &self.pool
    }

    pub(crate) fn pool_mut(&mut self) -> &mut StringPool {
        &mut self.pool
    }

    pub(crate) fn has_deleted_blocks(&self) -> bool {
        !self.deleted_blocks.is_empty()
    }

    pub(crate) fn take_deleted_blocks(&mut self) -> BTreeSet<u32> {
        std::mem::take(&mut self.deleted_blocks)
    }

    pub(crate) fn mark_all_dirty(&mut self) {
        self.pool.mark_dirty();
        for block in self.blocks.values_mut() {
            block.dirty = true;
        }
    }

    #[inline]
    pub(crate) fn len(&self) -> usize {
        self.len
    }

    #[inline]
    pub(crate) fn is_empty(&self) -> bool {
        self.len == 0
    }

    #[inline]
    pub(crate) fn formula_count(&self) -> usize {
        self.formula_count
    }

    /// Last occupied `(row, col)` across the store in O(blocks) instead of O(cells).
    pub(crate) fn used_end(&self) -> Option<CellRef> {
        let (&last_bid, last_block) = self.blocks.last_key_value()?;
        let last_pos = *last_block.pos.last()?;
        let max_row = last_bid * BLOCK_ROWS + (last_pos >> COL_SHIFT);
        let max_col = self
            .blocks
            .values()
            .map(|b| u32::from(b.max_col))
            .max()
            .unwrap_or(0);
        Some(CellRef {
            row: max_row,
            col: max_col,
        })
    }

    #[inline]
    pub(crate) fn get_val(&self, at: CellRef) -> Option<CellVal> {
        let bid = at.row / BLOCK_ROWS;
        let block = self.blocks.get(&bid)?;
        block.get(pack_pos(at.row % BLOCK_ROWS, at.col))
    }

    #[inline]
    pub(crate) fn contains_key(&self, at: CellRef) -> bool {
        self.get_val(at).is_some()
    }

    /// Returns the raw formula string if `at` holds a formula (starting with `'='`), zero alloc.
    #[inline]
    pub(crate) fn get_formula(&self, at: CellRef) -> Option<&str> {
        let sym = self.get_val(at)?.as_formula_sym()?;
        Some(self.pool.get(sym))
    }

    /// Returns the parsed literal [`Value`] for a non-formula cell, or `None` if empty or formula.
    #[inline]
    pub(crate) fn get_literal_value(&self, at: CellRef) -> Option<Value> {
        let val = self.get_val(at)?;
        if val.is_formula() {
            return None;
        }
        Some(self.pool.value_of(val))
    }

    #[inline]
    pub(crate) fn get_input_cow(&self, at: CellRef) -> Option<Cow<'_, str>> {
        let val = self.get_val(at)?;
        Some(self.pool.input_cow(val))
    }

    #[inline]
    pub(crate) fn get_input_string(&self, at: CellRef) -> Option<String> {
        let val = self.get_val(at)?;
        Some(self.pool.input_string(val))
    }

    #[inline]
    pub(crate) fn format_val<'a>(&'a self, val: CellVal, buf: &'a mut [u8; 32]) -> &'a str {
        self.pool.format_val(val, buf)
    }

    #[inline]
    pub(crate) fn input_string(&self, val: CellVal) -> String {
        self.pool.input_string(val)
    }

    #[inline]
    pub(crate) fn value_of(&self, val: CellVal) -> Value {
        self.pool.value_of(val)
    }

    #[inline]
    pub(crate) fn formula_str(&self, val: CellVal) -> Option<&str> {
        val.as_formula_sym().map(|id| self.pool.get(id))
    }

    pub(crate) fn insert(&mut self, at: CellRef, input: &str) -> Option<CellVal> {
        let val = self.pool.encode(input);
        self.insert_val(at, val)
    }

    pub(crate) fn insert_val(&mut self, at: CellRef, val: CellVal) -> Option<CellVal> {
        let bid = at.row / BLOCK_ROWS;
        let packed = pack_pos(at.row % BLOCK_ROWS, at.col);
        self.deleted_blocks.remove(&bid);
        let block = self.blocks.entry(bid).or_default();
        let old = block.insert(packed, val);
        match old {
            None => {
                self.len += 1;
                if val.is_formula() {
                    self.formula_count += 1;
                }
            }
            Some(prev) => {
                if prev.is_formula() != val.is_formula() {
                    if val.is_formula() {
                        self.formula_count += 1;
                    } else {
                        self.formula_count -= 1;
                    }
                }
            }
        }
        old
    }

    /// Appends a cell known to be strictly greater than all previously inserted cells.
    /// Automatically shrinks completed blocks to exact fit for minimal peak memory.
    pub(crate) fn push_sorted(&mut self, at: CellRef, input: &str) {
        let val = self.pool.encode(input);
        self.push_sorted_val(at, val);
    }

    pub(crate) fn push_sorted_val(&mut self, at: CellRef, val: CellVal) {
        let bid = at.row / BLOCK_ROWS;
        let packed = pack_pos(at.row % BLOCK_ROWS, at.col);
        let prev_len = if let Some((last_bid, last_block)) = self.blocks.last_entry().map(|e| {
            let k = *e.key();
            (k, e.into_mut())
        }) {
            if last_bid == bid {
                last_block.push_tail(packed, val);
                self.len += 1;
                if val.is_formula() {
                    self.formula_count += 1;
                }
                return;
            }
            last_block.shrink_to_fit();
            last_block.pos.len()
        } else {
            0
        };
        let mut block = RowBlock::with_capacity(prev_len);
        block.push_tail(packed, val);
        self.deleted_blocks.remove(&bid);
        self.blocks.insert(bid, block);
        self.len += 1;
        if val.is_formula() {
            self.formula_count += 1;
        }
    }

    pub(crate) fn finish_bulk_load(&mut self) {
        if let Some(last) = self.blocks.last_entry() {
            last.into_mut().shrink_to_fit();
        }
        self.pool.entries.shrink_to_fit();
        self.pool.index.shrink_to_fit();
    }

    pub(crate) fn remove(&mut self, at: CellRef) -> Option<CellVal> {
        let bid = at.row / BLOCK_ROWS;
        let packed = pack_pos(at.row % BLOCK_ROWS, at.col);
        let block = self.blocks.get_mut(&bid)?;
        let old = block.remove(packed)?;
        self.len -= 1;
        if old.is_formula() {
            self.formula_count -= 1;
        }
        if block.is_empty() {
            self.blocks.remove(&bid);
            self.deleted_blocks.insert(bid);
        }
        Some(old)
    }

    /// Removes all cells inside `range`, returning how many cells were removed.
    pub(crate) fn clear_range(&mut self, range: Range) -> usize {
        if self.blocks.is_empty() {
            return 0;
        }
        let first_bid = range.start_row / BLOCK_ROWS;
        let last_bid = range.end_row / BLOCK_ROWS;
        let mut total_removed = 0usize;
        let mut total_formulas = 0usize;
        let mut empty_bids = Vec::new();
        for (&bid, block) in self.blocks.range_mut(first_bid..=last_bid) {
            let block_first_row = bid * BLOCK_ROWS;
            let row_start_off = range.start_row.saturating_sub(block_first_row);
            let row_end_off = (range.end_row - block_first_row).min(BLOCK_ROWS - 1);
            let (removed, formulas) =
                block.clear_rect(row_start_off, row_end_off, range.start_col, range.end_col);
            total_removed += removed;
            total_formulas += formulas;
            if block.is_empty() {
                empty_bids.push(bid);
            }
        }
        for bid in empty_bids {
            self.blocks.remove(&bid);
            self.deleted_blocks.insert(bid);
        }
        self.len -= total_removed;
        self.formula_count -= total_formulas;
        total_removed
    }

    pub(crate) fn retain(&mut self, mut keep: impl FnMut(CellRef, CellVal, &StringPool) -> bool) {
        let pool = &self.pool;
        let mut total_removed = 0usize;
        let mut total_formulas = 0usize;
        let mut empty_bids = Vec::new();
        for (&bid, block) in &mut self.blocks {
            let mut write = 0usize;
            let mut max_col_hit = false;
            let mut block_removed_formulas = 0u32;
            for read in 0..block.pos.len() {
                let p = block.pos[read];
                let v = block.vals[read];
                let at = unpack_pos(bid, p);
                if keep(at, v, pool) {
                    if write != read {
                        block.pos[write] = p;
                        block.vals[write] = v;
                    }
                    write += 1;
                } else {
                    total_removed += 1;
                    if v.is_formula() {
                        block_removed_formulas += 1;
                        total_formulas += 1;
                    }
                    if (p & COL_MASK) as u16 == block.max_col {
                        max_col_hit = true;
                    }
                }
            }
            if write != block.pos.len() {
                block.pos.truncate(write);
                block.vals.truncate(write);
                block.formula_count -= block_removed_formulas;
                if max_col_hit {
                    block.recompute_max_col();
                }
                block.dirty = true;
                if block.is_empty() {
                    empty_bids.push(bid);
                }
            }
        }
        for bid in empty_bids {
            self.blocks.remove(&bid);
            self.deleted_blocks.insert(bid);
        }
        self.len -= total_removed;
        self.formula_count -= total_formulas;
    }

    /// Rebuilds the store by mapping every cell's position/value while keeping the existing
    /// `StringPool` intact (avoiding re-interning all strings on structural shifts or sorts!).
    pub(crate) fn remap_all(
        &mut self,
        mut map: impl FnMut(CellRef, CellVal, &mut StringPool) -> Option<(CellRef, CellVal)>,
    ) {
        let old_blocks = std::mem::take(&mut self.blocks);
        self.deleted_blocks.extend(old_blocks.keys().copied());
        let mut items: Vec<(CellRef, CellVal)> = Vec::with_capacity(self.len);
        for (bid, block) in old_blocks {
            for (p, v) in block.pos.into_iter().zip(block.vals) {
                let at = unpack_pos(bid, p);
                if let Some(next) = map(at, v, &mut self.pool) {
                    items.push(next);
                }
            }
        }
        self.len = 0;
        self.formula_count = 0;
        // Fast check if already strictly sorted (e.g. InsertRows/DeleteRows preserves order!).
        let sorted = items.windows(2).all(|w| w[0].0 < w[1].0);
        if !sorted {
            usual_base::sort::sort_by_key(&mut items, |(at, _)| *at);
        }
        for (at, val) in items {
            self.push_sorted_val(at, val);
        }
        self.finish_bulk_load();
    }

    /// Relocates cells inside `area` according to `moved` and optional formula rewrites, keeping
    /// cells outside `area` untouched and avoiding re-interning unchanged strings!
    #[allow(clippy::too_many_lines)]
    pub(crate) fn relocate_in_range(
        &mut self,
        area: Range,
        moved: impl Fn(CellRef) -> Option<CellRef>,
        mut rewritten: BTreeMap<CellRef, String>,
    ) {
        if self.blocks.is_empty() {
            return;
        }
        let first_bid = area.start_row / BLOCK_ROWS;
        let last_bid = area.end_row / BLOCK_ROWS;
        let mut extracted: Vec<(CellRef, CellVal)> = Vec::new();
        let mut total_removed = 0usize;
        let mut total_formulas = 0usize;
        let mut empty_bids = Vec::new();
        for (&bid, block) in self.blocks.range_mut(first_bid..=last_bid) {
            let block_first_row = bid * BLOCK_ROWS;
            let row_start_off = area.start_row.saturating_sub(block_first_row);
            let row_end_off = (area.end_row - block_first_row).min(BLOCK_ROWS - 1);
            let lo_pos = pack_pos(row_start_off, area.start_col);
            let hi_pos = pack_pos(row_end_off, area.end_col);
            let start_idx = block.pos.partition_point(|&p| p < lo_pos);
            let end_idx = block.pos.partition_point(|&p| p <= hi_pos);
            if start_idx == end_idx {
                continue;
            }
            let mut write = start_idx;
            let mut block_removed = 0usize;
            let mut block_removed_formulas = 0u32;
            let mut max_col_hit = false;
            for read in start_idx..end_idx {
                let p = block.pos[read];
                let col = p & COL_MASK;
                if col >= area.start_col && col <= area.end_col {
                    let v = block.vals[read];
                    let at = unpack_pos(bid, p);
                    block_removed += 1;
                    if v.is_formula() {
                        block_removed_formulas += 1;
                    }
                    if col as u16 == block.max_col {
                        max_col_hit = true;
                    }
                    if let Some(dest) = moved(at) {
                        let new_val = if v.is_formula() {
                            if let Some(s) = rewritten.remove(&at) {
                                self.pool.encode(&s)
                            } else {
                                v
                            }
                        } else {
                            v
                        };
                        extracted.push((dest, new_val));
                    }
                } else {
                    if write != read {
                        block.pos[write] = p;
                        block.vals[write] = block.vals[read];
                    }
                    write += 1;
                }
            }
            if block_removed > 0 {
                let tail = block.pos.len() - end_idx;
                if tail > 0 && write != end_idx {
                    block.pos.copy_within(end_idx.., write);
                    block.vals.copy_within(end_idx.., write);
                }
                let new_len = write + tail;
                block.pos.truncate(new_len);
                block.vals.truncate(new_len);
                block.formula_count -= block_removed_formulas;
                if max_col_hit {
                    block.recompute_max_col();
                }
                block.dirty = true;
                total_removed += block_removed;
                total_formulas += block_removed_formulas as usize;
                if block.is_empty() {
                    empty_bids.push(bid);
                }
            }
        }
        for bid in empty_bids {
            self.blocks.remove(&bid);
            self.deleted_blocks.insert(bid);
        }
        self.len -= total_removed;
        self.formula_count -= total_formulas;

        // Sort extracted cells into row-major order and merge/insert block-by-block.
        usual_base::sort::sort_by_key(&mut extracted, |(at, _)| *at);
        if self.blocks.is_empty() {
            for (at, val) in extracted {
                self.push_sorted_val(at, val);
            }
            self.finish_bulk_load();
            return;
        }
        // Group extracted cells by block_id and merge into each block in linear time!
        let mut i = 0;
        while i < extracted.len() {
            let bid = extracted[i].0.row / BLOCK_ROWS;
            let mut j = i + 1;
            while j < extracted.len() && extracted[j].0.row / BLOCK_ROWS == bid {
                j += 1;
            }
            let slice = &extracted[i..j];
            self.deleted_blocks.remove(&bid);
            let block = self.blocks.entry(bid).or_default();
            if block.is_empty() {
                block.pos.reserve_exact(slice.len());
                block.vals.reserve_exact(slice.len());
                for &(at, val) in slice {
                    block.push_tail(pack_pos(at.row % BLOCK_ROWS, at.col), val);
                    self.len += 1;
                    if val.is_formula() {
                        self.formula_count += 1;
                    }
                }
            } else {
                let old_pos = std::mem::take(&mut block.pos);
                let old_vals = std::mem::take(&mut block.vals);
                let total = old_pos.len() + slice.len();
                block.pos = Vec::with_capacity(total);
                block.vals = Vec::with_capacity(total);
                let (mut a, mut b) = (0usize, 0usize);
                while a < old_pos.len() && b < slice.len() {
                    let pa = old_pos[a];
                    let pb = pack_pos(slice[b].0.row % BLOCK_ROWS, slice[b].0.col);
                    if pa < pb {
                        block.pos.push(pa);
                        block.vals.push(old_vals[a]);
                        a += 1;
                    } else {
                        let val = slice[b].1;
                        let col = (pb & COL_MASK) as u16;
                        if col > block.max_col {
                            block.max_col = col;
                        }
                        if val.is_formula() {
                            block.formula_count += 1;
                            self.formula_count += 1;
                        }
                        self.len += 1;
                        block.pos.push(pb);
                        block.vals.push(val);
                        b += 1;
                    }
                }
                if a < old_pos.len() {
                    block.pos.extend_from_slice(&old_pos[a..]);
                    block.vals.extend_from_slice(&old_vals[a..]);
                }
                while b < slice.len() {
                    let (at, val) = slice[b];
                    block.push_tail(pack_pos(at.row % BLOCK_ROWS, at.col), val);
                    self.len += 1;
                    if val.is_formula() {
                        self.formula_count += 1;
                    }
                    b += 1;
                }
                block.dirty = true;
            }
            i = j;
        }
    }

    /// Iterates all cells in row-major `(row, col)` order.
    pub(crate) fn iter(&self) -> impl Iterator<Item = (CellRef, CellVal)> + '_ {
        self.blocks.iter().flat_map(|(&bid, block)| {
            block
                .pos
                .iter()
                .zip(block.vals.iter())
                .map(move |(&p, &v)| (unpack_pos(bid, p), v))
        })
    }

    /// Iterates all cells strictly within rectangle `area` in row-major order.
    pub(crate) fn range(
        &self,
        area: Range,
    ) -> impl DoubleEndedIterator<Item = (CellRef, CellVal)> + '_ {
        let first_bid = area.start_row / BLOCK_ROWS;
        let last_bid = area.end_row / BLOCK_ROWS;
        self.blocks
            .range(first_bid..=last_bid)
            .flat_map(move |(&bid, block)| {
                let block_first_row = bid * BLOCK_ROWS;
                let row_start_off = area.start_row.saturating_sub(block_first_row);
                let row_end_off = (area.end_row - block_first_row).min(BLOCK_ROWS - 1);
                let lo = pack_pos(row_start_off, area.start_col);
                let hi = pack_pos(row_end_off, area.end_col);
                let start_idx = block.pos.partition_point(|&p| p < lo);
                let end_idx = block.pos.partition_point(|&p| p <= hi);
                block.pos[start_idx..end_idx]
                    .iter()
                    .zip(&block.vals[start_idx..end_idx])
                    .filter_map(move |(&p, &v)| {
                        let col = p & COL_MASK;
                        (col >= area.start_col && col <= area.end_col)
                            .then(|| (unpack_pos(bid, p), v))
                    })
            })
    }

    /// Iterates all formula cells across the sheet, skipping blocks with zero formulas in O(1).
    pub(crate) fn formulas_iter(&self) -> impl Iterator<Item = (CellRef, &str)> + '_ {
        let pool = &self.pool;
        self.blocks
            .iter()
            .filter(|(_, block)| block.formula_count > 0)
            .flat_map(move |(&bid, block)| {
                block
                    .pos
                    .iter()
                    .zip(block.vals.iter())
                    .filter_map(move |(&p, &v)| {
                        v.as_formula_sym()
                            .map(|sym| (unpack_pos(bid, p), pool.get(sym)))
                    })
            })
    }

    /// Iterates all formula cells inside `area`, skipping blocks with zero formulas in O(1).
    pub(crate) fn formulas_in_range(
        &self,
        area: Range,
    ) -> impl Iterator<Item = (CellRef, &str)> + '_ {
        let pool = &self.pool;
        let first_bid = area.start_row / BLOCK_ROWS;
        let last_bid = area.end_row / BLOCK_ROWS;
        self.blocks
            .range(first_bid..=last_bid)
            .filter(|&(_, block)| block.formula_count > 0)
            .flat_map(move |(&bid, block)| {
                let block_first_row = bid * BLOCK_ROWS;
                let row_start_off = area.start_row.saturating_sub(block_first_row);
                let row_end_off = (area.end_row - block_first_row).min(BLOCK_ROWS - 1);
                let lo = pack_pos(row_start_off, area.start_col);
                let hi = pack_pos(row_end_off, area.end_col);
                let start_idx = block.pos.partition_point(|&p| p < lo);
                let end_idx = block.pos.partition_point(|&p| p <= hi);
                block.pos[start_idx..end_idx]
                    .iter()
                    .zip(&block.vals[start_idx..end_idx])
                    .filter_map(move |(&p, &v)| {
                        let col = p & COL_MASK;
                        if col >= area.start_col && col <= area.end_col {
                            v.as_formula_sym()
                                .map(|sym| (unpack_pos(bid, p), pool.get(sym)))
                        } else {
                            None
                        }
                    })
            })
    }

    /// Extracts all cells within `areas` into a `BTreeMap<CellRef, String>` for undo snapshots.
    pub(crate) fn extract_areas(&self, areas: &[Range]) -> BTreeMap<CellRef, String> {
        let mut out = BTreeMap::new();
        for &range in areas {
            for (at, val) in self.range(range) {
                out.insert(at, self.input_string(val));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_round_trips_exact_strings() {
        let mut store = CellStore::new();
        let cases = [
            "0",
            "-0",
            "+0",
            "00123",
            "42",
            "-42",
            "999999999999999",
            "1234567890123456",
            "123.45",
            "-0.25",
            "0.5",
            ".5",
            "1.00",
            "10.10",
            "1e5",
            " 42 ",
            "'42",
            "TRUE",
            "FALSE",
            "true",
            "false",
            "True",
            "Item1",
            "=SUM(A1:B1)",
        ];
        for (i, &input) in cases.iter().enumerate() {
            let at = CellRef {
                row: i as u32,
                col: 0,
            };
            store.insert(at, input);
            assert_eq!(
                store.get_input_string(at).as_deref(),
                Some(input),
                "{input}"
            );
            let mut buf = [0u8; 32];
            let val = store.get_val(at).unwrap();
            assert_eq!(store.format_val(val, &mut buf), input, "buf {input}");
            if !input.starts_with('=') {
                assert_eq!(
                    store.value_of(val),
                    Value::parse(input).unwrap_or(Value::Empty),
                    "value {input}"
                );
            }
        }
        // Verify canonical integers & decimals did NOT intern into StringPool!
        assert!(matches!(
            store.get_val(CellRef { row: 0, col: 0 }).unwrap().decode(),
            CellDecoded::Number(_)
        )); // "0"
        assert!(matches!(
            store.get_val(CellRef { row: 1, col: 0 }).unwrap().decode(),
            CellDecoded::Sym(_)
        )); // "-0"
        assert!(matches!(
            store.get_val(CellRef { row: 8, col: 0 }).unwrap().decode(),
            CellDecoded::Number(_)
        )); // "123.45"
        assert!(matches!(
            store.get_val(CellRef { row: 12, col: 0 }).unwrap().decode(),
            CellDecoded::Sym(_)
        )); // "1.00"
        assert!(matches!(
            store.get_val(CellRef { row: 13, col: 0 }).unwrap().decode(),
            CellDecoded::Sym(_)
        )); // "10.10"
        assert!(matches!(
            store.get_val(CellRef { row: 17, col: 0 }).unwrap().decode(),
            CellDecoded::Bool(true)
        )); // "TRUE"
        assert!(matches!(
            store.get_val(CellRef { row: 19, col: 0 }).unwrap().decode(),
            CellDecoded::Sym(_)
        )); // "true"
    }

    #[test]
    fn equality_ignores_sym_id_order() {
        let mut a = CellStore::new();
        a.insert(CellRef { row: 0, col: 0 }, "alpha");
        a.insert(CellRef { row: 0, col: 1 }, "beta");

        let mut b = CellStore::new();
        b.insert(CellRef { row: 0, col: 1 }, "beta");
        b.insert(CellRef { row: 0, col: 0 }, "alpha");

        assert_eq!(a, b);
    }

    #[test]
    fn clear_range_and_used_end() {
        let mut store = CellStore::new();
        for r in 0..200 {
            for c in 0..5 {
                let s = if c == 4 {
                    format!("=A{}", r + 1)
                } else {
                    (r * 5 + c).to_string()
                };
                store.push_sorted(CellRef { row: r, col: c }, &s);
            }
        }
        store.finish_bulk_load();
        assert_eq!(store.len(), 1000);
        assert_eq!(store.formula_count(), 200);
        assert_eq!(store.used_end(), Some(CellRef { row: 199, col: 4 }));

        let removed = store.clear_range(Range {
            start_row: 50,
            end_row: 199,
            start_col: 4,
            end_col: 4,
        });
        assert_eq!(removed, 150);
        assert_eq!(store.len(), 850);
        assert_eq!(store.formula_count(), 50);
        assert_eq!(store.used_end(), Some(CellRef { row: 199, col: 4 }));

        store.clear_range(Range {
            start_row: 0,
            end_row: 49,
            start_col: 4,
            end_col: 4,
        });
        assert_eq!(store.formula_count(), 0);
        assert_eq!(store.used_end(), Some(CellRef { row: 199, col: 3 }));
    }
}
