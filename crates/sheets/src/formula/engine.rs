//! Reverse dependencies and the value cache. These are rebuilt from inputs when sheet
//! names/indices change; ordinary edits only invalidate formulas reachable from the edit.
//!
//! Three things go beyond a formula's written references:
//!
//! - **Computed references** (`INDIRECT`, `OFFSET`): what such a formula read is recorded when
//!   it is evaluated, and counts as a dependency until it is evaluated again.
//! - **Volatile functions** (`TODAY`, `NOW`, `RAND`, `RANDBETWEEN`): their formulas are worked
//!   out again on every edit and every clock change, as Sheets recalculates them on every change.
//! - **Spilled arrays**: a formula whose answer is an array shows it in the cells below and to the
//!   right of it, when those are empty; otherwise it gives `#SPILL!`. A change to what an array
//!   covers makes the formulas that read those cells be worked out again, in another pass.

mod pivot;

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::rc::Rc;

use usual_base::{FxHashMap, FxHashSet};

use crate::sheet::Sheet;
use crate::{
    CellRef, Error, FormulaError, MAX_COLS, MAX_INPUT_LEN, MAX_ROWS, NumberFormat, Range, Value,
};

use super::eval::{Answer, Array, Evaluation, Step};
use super::names::{NameAstCache, Names, compile_into_pool};
use super::parse::{Kind, ParseScratch, tokenize};
use super::structured::{Rename, TableRef, rewrite_token};
use super::{Area, CalculationMode, Expr, Formula, Place, TemplateId, TemplatePool};
use crate::objects::column_names;

/// The time volatile functions see, given by the app: the engine has no clock of its own.
pub type Clock = usual_base::Time;

/// A spill feeding back into itself could otherwise move forever.
const MAX_PASSES: usize = 16;

/// Rare state for a formula cell, kept out-of-line so ordinary formulas stay compact.
#[derive(Debug, Default, Clone, PartialEq)]
struct ComputedExtra {
    /// The formula's array answer, spilled or not.
    array: Option<Rc<Array>>,
    spilled: bool,
    /// Dynamic references indexed beyond what the formula writes (`INDIRECT`, `OFFSET`, tables).
    dynamic_deps: Vec<Area>,
    /// Where it links to, made by `HYPERLINK`.
    link: Option<String>,
    /// Lowercased bare identifiers (potential defined names) referenced by this formula.
    used_names: Vec<String>,
}

impl ComputedExtra {
    fn is_empty(&self) -> bool {
        self.array.is_none()
            && !self.spilled
            && self.dynamic_deps.is_empty()
            && self.link.is_none()
            && self.used_names.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Computed {
    template: TemplateId,
    /// What the cell shows: an array's first value, or `#SPILL!` when it cannot spill.
    value: Value,
    /// Rare formula state (spilled arrays, computed references, `HYPERLINK` URL, used names).
    extra: Option<Box<ComputedExtra>>,
}

impl Computed {
    fn array(&self) -> Option<&Rc<Array>> {
        self.extra.as_deref().and_then(|e| e.array.as_ref())
    }

    fn spilled(&self) -> bool {
        self.extra.as_deref().is_some_and(|e| e.spilled)
    }

    fn link(&self) -> Option<&str> {
        self.extra.as_deref().and_then(|e| e.link.as_deref())
    }

    fn dynamic_deps(&self) -> &[Area] {
        self.extra
            .as_deref()
            .map_or(&[], |e| e.dynamic_deps.as_slice())
    }

    fn extra_mut(&mut self) -> &mut ComputedExtra {
        self.extra.get_or_insert_with(Box::default)
    }

    fn compact_extra(&mut self) {
        if self.extra.as_deref().is_some_and(ComputedExtra::is_empty) {
            self.extra = None;
        }
    }

    fn footprint(&self, anchor: Place) -> Option<Area> {
        self.array().map(|array| footprint(anchor, array))
    }
}

fn range_of(area: Area) -> Range {
    Range {
        start_row: area.first.row,
        start_col: area.first.col,
        end_row: area.last.row,
        end_col: area.last.col,
    }
}

/// The cells an array answer at `anchor` covers, clipped to the sheet.
fn footprint(anchor: Place, array: &Array) -> Area {
    let rows = u32::try_from(array.rows).unwrap_or(u32::MAX);
    let cols = u32::try_from(array.cols).unwrap_or(u32::MAX);
    Area {
        sheet: anchor.sheet,
        first: anchor.at,
        last: CellRef {
            row: anchor.at.row.saturating_add(rows - 1).min(MAX_ROWS - 1),
            col: anchor.at.col.saturating_add(cols - 1).min(MAX_COLS - 1),
        },
    }
}

/// Maximum number of elements stored in a sorted small vector before promoting to a `BTreeSet`.
const PLACE_SET_SMALL_MAX: usize = 8;

/// Compact, canonical set of dependent formula places.
///
/// The overwhelming majority of cells have a single dependent formula; storing `One(Place)` inline
/// avoids allocating a `BTreeSet` node per dependency while preserving exact canonical equality.
#[derive(Debug, Clone, PartialEq, Eq)]
enum PlaceSet {
    One(Place),
    Small(Vec<Place>),
    #[allow(clippy::box_collection)]
    Large(Box<BTreeSet<Place>>),
}

impl PlaceSet {
    fn insert(&mut self, place: Place) {
        match self {
            Self::One(existing) => {
                if place != *existing {
                    let pair = if place < *existing {
                        vec![place, *existing]
                    } else {
                        vec![*existing, place]
                    };
                    *self = Self::Small(pair);
                }
            }
            Self::Small(places) => {
                if let Err(idx) = places.binary_search(&place) {
                    if places.len() < PLACE_SET_SMALL_MAX {
                        places.insert(idx, place);
                    } else {
                        let mut set: BTreeSet<Place> = places.drain(..).collect();
                        set.insert(place);
                        *self = Self::Large(Box::new(set));
                    }
                }
            }
            Self::Large(set) => {
                set.insert(place);
            }
        }
    }

    /// Removes `place`, returning `true` when the set becomes empty.
    fn remove(&mut self, place: &Place) -> bool {
        match self {
            Self::One(existing) => *existing == *place,
            Self::Small(places) => {
                if let Ok(idx) = places.binary_search(place) {
                    places.remove(idx);
                }
                match places.as_slice() {
                    [] => true,
                    [only] => {
                        *self = Self::One(*only);
                        false
                    }
                    _ => false,
                }
            }
            Self::Large(set) => {
                set.remove(place);
                if set.len() <= PLACE_SET_SMALL_MAX {
                    if set.is_empty() {
                        return true;
                    }
                    if set.len() == 1 {
                        if let Some(&only) = set.first() {
                            *self = Self::One(only);
                        }
                    } else {
                        let vec: Vec<Place> = set.iter().copied().collect();
                        *self = Self::Small(vec);
                    }
                }
                false
            }
        }
    }

    fn push_to(&self, out: &mut Vec<Place>) {
        match self {
            Self::One(place) => out.push(*place),
            Self::Small(places) => out.extend_from_slice(places),
            Self::Large(places) => out.extend(places.iter().copied()),
        }
    }
}

fn insert_place<K: Copy + Ord>(map: &mut BTreeMap<K, PlaceSet>, key: K, place: Place) {
    match map.entry(key) {
        std::collections::btree_map::Entry::Vacant(slot) => {
            slot.insert(PlaceSet::One(place));
        }
        std::collections::btree_map::Entry::Occupied(mut slot) => {
            slot.get_mut().insert(place);
        }
    }
}

fn remove_place<K: Copy + Ord>(map: &mut BTreeMap<K, PlaceSet>, key: K, place: &Place) {
    if let std::collections::btree_map::Entry::Occupied(mut slot) = map.entry(key)
        && slot.get_mut().remove(place)
    {
        slot.remove();
    }
}

fn insert_point(map: &mut FxHashMap<Place, PlaceSet>, key: Place, place: Place) {
    match map.entry(key) {
        std::collections::hash_map::Entry::Vacant(slot) => {
            slot.insert(PlaceSet::One(place));
        }
        std::collections::hash_map::Entry::Occupied(mut slot) => {
            slot.get_mut().insert(place);
        }
    }
}

fn remove_point(map: &mut FxHashMap<Place, PlaceSet>, key: Place, place: &Place) {
    if let std::collections::hash_map::Entry::Occupied(mut slot) = map.entry(key)
        && slot.get_mut().remove(place)
    {
        slot.remove();
    }
}

/// Small areas (up to 4 cells) are expanded directly into point dependencies so row-level
/// formulas like `=SUM(A1:B1)` stay out of the range index.
fn is_small_point_area(area: Area) -> bool {
    area.rows() <= 4 && area.cols() <= 4 && area.rows() * area.cols() <= 4
}

/// Key for single-column range buckets, ordered by `last_row` so querying a row `r` only visits
/// ranges with `last_row >= r`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
struct ColRangeKey {
    last_row: u32,
    first_row: u32,
}

/// Key for shallow row-range buckets, ordered by `last_col` so querying a column `c` only visits
/// ranges with `last_col >= c`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
struct RowRangeKey {
    last_col: u32,
    first_col: u32,
}

/// Key for wide+tall range buckets, ordered by `last_row` so querying a row range only visits
/// ranges with `last_row >= start_row`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
struct MultiRangeKey {
    last_row: u32,
    first_row: u32,
    first_col: u32,
    last_col: u32,
}

impl MultiRangeKey {
    fn from_area(area: Area) -> Self {
        Self {
            last_row: area.last.row,
            first_row: area.first.row,
            first_col: area.first.col,
            last_col: area.last.col,
        }
    }

    fn intersects(self, start_row: u32, end_row: u32, start_col: u32, end_col: u32) -> bool {
        self.last_row >= start_row
            && self.first_row <= end_row
            && self.last_col >= start_col
            && self.first_col <= end_col
    }
}

#[derive(Debug, Default, Clone, PartialEq)]
struct RangeIndex {
    /// Shallow horizontal ranges (`rows <= 4 && rows <= cols`) keyed by row, then `(last_col, first_col)`.
    by_row: BTreeMap<u32, BTreeMap<RowRangeKey, PlaceSet>>,
    /// Narrow vertical ranges (`cols <= 4`) keyed by column, then `(last_row, first_row)`.
    by_col: BTreeMap<u32, BTreeMap<ColRangeKey, PlaceSet>>,
    /// Wide and tall ranges (`rows > 4 && cols > 4`), ordered by `last_row`.
    multi: BTreeMap<MultiRangeKey, PlaceSet>,
}

impl RangeIndex {
    fn is_empty(&self) -> bool {
        self.by_row.is_empty() && self.by_col.is_empty() && self.multi.is_empty()
    }

    fn insert(&mut self, area: Area, place: Place) {
        if area.rows() <= 4 && area.rows() <= area.cols() {
            let key = RowRangeKey {
                last_col: area.last.col,
                first_col: area.first.col,
            };
            // Shallow horizontal ranges (e.g. `=SUM(A1:I1)` per row) are indexed by row so an edit
            // in row `r` only inspects row `r` instead of scanning every row in the sheet.
            for row in area.first.row..=area.last.row {
                let row_map = self.by_row.entry(row).or_default();
                insert_place(row_map, key, place);
            }
        } else if area.cols() <= 4 {
            let key = ColRangeKey {
                last_row: area.last.row,
                first_row: area.first.row,
            };
            for col in area.first.col..=area.last.col {
                let col_map = self.by_col.entry(col).or_default();
                insert_place(col_map, key, place);
            }
        } else {
            insert_place(&mut self.multi, MultiRangeKey::from_area(area), place);
        }
    }

    fn remove(&mut self, area: Area, place: Place) {
        if area.rows() <= 4 && area.rows() <= area.cols() {
            let key = RowRangeKey {
                last_col: area.last.col,
                first_col: area.first.col,
            };
            for row in area.first.row..=area.last.row {
                if let Some(row_map) = self.by_row.get_mut(&row) {
                    remove_place(row_map, key, &place);
                    if row_map.is_empty() {
                        self.by_row.remove(&row);
                    }
                }
            }
        } else if area.cols() <= 4 {
            let key = ColRangeKey {
                last_row: area.last.row,
                first_row: area.first.row,
            };
            for col in area.first.col..=area.last.col {
                if let Some(col_map) = self.by_col.get_mut(&col) {
                    remove_place(col_map, key, &place);
                    if col_map.is_empty() {
                        self.by_col.remove(&col);
                    }
                }
            }
        } else {
            remove_place(&mut self.multi, MultiRangeKey::from_area(area), &place);
        }
    }
}

type RowBucket<'a> = Vec<(RowRangeKey, &'a PlaceSet)>;
type ColBucket<'a> = Vec<(ColRangeKey, &'a PlaceSet)>;
type MultiBucket<'a> = Vec<(MultiRangeKey, &'a PlaceSet)>;

enum BucketState<T> {
    Empty,
    ScannedOnce,
    Materialized(T),
}

/// Lazily tracks untriggered range dependencies during one `affected()` traversal, scanning
/// directly on the first hit and materializing a swap-remove bucket only if a row/column/sheet is
/// hit repeatedly.
struct RangeTracker<'a> {
    ranges: &'a BTreeMap<usize, RangeIndex>,
    row: HashMap<(usize, u32), BucketState<RowBucket<'a>>>,
    col: HashMap<(usize, u32), BucketState<ColBucket<'a>>>,
    multi: HashMap<usize, BucketState<MultiBucket<'a>>>,
}

impl<'a> RangeTracker<'a> {
    fn new(ranges: &'a BTreeMap<usize, RangeIndex>) -> Self {
        Self {
            ranges,
            row: HashMap::new(),
            col: HashMap::new(),
            multi: HashMap::new(),
        }
    }

    fn hit_row(
        &mut self,
        sheet: usize,
        row: u32,
        start_col: u32,
        end_col: u32,
        out: &mut Vec<Place>,
    ) {
        let key = (sheet, row);
        if let Some(state) = self.row.get_mut(&key) {
            match state {
                BucketState::Empty => return,
                BucketState::Materialized(bucket) => {
                    if !bucket.is_empty() {
                        drain_row(bucket, start_col, end_col, out);
                    }
                    return;
                }
                BucketState::ScannedOnce => {
                    let Some(row_ranges) =
                        self.ranges.get(&sheet).and_then(|idx| idx.by_row.get(&row))
                    else {
                        *state = BucketState::Empty;
                        return;
                    };
                    let mut bucket: RowBucket<'a> =
                        row_ranges.iter().map(|(&k, v)| (k, v)).collect();
                    drain_row(&mut bucket, start_col, end_col, out);
                    *state = BucketState::Materialized(bucket);
                    return;
                }
            }
        }
        let Some(row_ranges) = self.ranges.get(&sheet).and_then(|idx| idx.by_row.get(&row)) else {
            self.row.insert(key, BucketState::Empty);
            return;
        };
        let min_key = RowRangeKey {
            last_col: start_col,
            first_col: 0,
        };
        for (&rk, dependents) in row_ranges.range(min_key..) {
            if rk.first_col <= end_col {
                dependents.push_to(out);
            }
        }
        self.row.insert(key, BucketState::ScannedOnce);
    }

    fn hit_col(
        &mut self,
        sheet: usize,
        col: u32,
        start_row: u32,
        end_row: u32,
        out: &mut Vec<Place>,
    ) {
        let key = (sheet, col);
        if let Some(state) = self.col.get_mut(&key) {
            match state {
                BucketState::Empty => return,
                BucketState::Materialized(bucket) => {
                    if !bucket.is_empty() {
                        drain_col(bucket, start_row, end_row, out);
                    }
                    return;
                }
                BucketState::ScannedOnce => {
                    let Some(col_ranges) =
                        self.ranges.get(&sheet).and_then(|idx| idx.by_col.get(&col))
                    else {
                        *state = BucketState::Empty;
                        return;
                    };
                    let mut bucket: ColBucket<'a> =
                        col_ranges.iter().map(|(&k, v)| (k, v)).collect();
                    drain_col(&mut bucket, start_row, end_row, out);
                    *state = BucketState::Materialized(bucket);
                    return;
                }
            }
        }
        let Some(col_ranges) = self.ranges.get(&sheet).and_then(|idx| idx.by_col.get(&col)) else {
            self.col.insert(key, BucketState::Empty);
            return;
        };
        let min_key = ColRangeKey {
            last_row: start_row,
            first_row: 0,
        };
        for (&rk, dependents) in col_ranges.range(min_key..) {
            if rk.first_row <= end_row {
                dependents.push_to(out);
            }
        }
        self.col.insert(key, BucketState::ScannedOnce);
    }

    fn hit_multi(
        &mut self,
        sheet: usize,
        start_row: u32,
        end_row: u32,
        start_col: u32,
        end_col: u32,
        out: &mut Vec<Place>,
    ) {
        if let Some(state) = self.multi.get_mut(&sheet) {
            match state {
                BucketState::Empty => return,
                BucketState::Materialized(bucket) => {
                    if !bucket.is_empty() {
                        drain_multi(bucket, start_row, end_row, start_col, end_col, out);
                    }
                    return;
                }
                BucketState::ScannedOnce => {
                    let Some(index) = self.ranges.get(&sheet) else {
                        *state = BucketState::Empty;
                        return;
                    };
                    let mut bucket: MultiBucket<'a> =
                        index.multi.iter().map(|(&k, v)| (k, v)).collect();
                    drain_multi(&mut bucket, start_row, end_row, start_col, end_col, out);
                    *state = BucketState::Materialized(bucket);
                    return;
                }
            }
        }
        let Some(index) = self.ranges.get(&sheet) else {
            self.multi.insert(sheet, BucketState::Empty);
            return;
        };
        if index.multi.is_empty() {
            self.multi.insert(sheet, BucketState::Empty);
            return;
        }
        let min_key = MultiRangeKey {
            last_row: start_row,
            first_row: 0,
            first_col: 0,
            last_col: 0,
        };
        for (&mk, dependents) in index.multi.range(min_key..) {
            if mk.intersects(start_row, end_row, start_col, end_col) {
                dependents.push_to(out);
            }
        }
        self.multi.insert(sheet, BucketState::ScannedOnce);
    }

    fn hit_area(&mut self, area: Area, out: &mut Vec<Place>) {
        let Some(idx) = self.ranges.get(&area.sheet) else {
            return;
        };
        if !idx.by_row.is_empty() {
            let rows: Vec<u32> = idx
                .by_row
                .range(area.first.row..=area.last.row)
                .map(|(&r, _)| r)
                .collect();
            for row in rows {
                self.hit_row(area.sheet, row, area.first.col, area.last.col, out);
            }
        }
        if !idx.by_col.is_empty() {
            let cols: Vec<u32> = idx
                .by_col
                .range(area.first.col..=area.last.col)
                .map(|(&c, _)| c)
                .collect();
            for col in cols {
                self.hit_col(area.sheet, col, area.first.row, area.last.row, out);
            }
        }
        if !idx.multi.is_empty() {
            self.hit_multi(
                area.sheet,
                area.first.row,
                area.last.row,
                area.first.col,
                area.last.col,
                out,
            );
        }
    }

    fn hit_cell(&mut self, place: Place, out: &mut Vec<Place>) {
        let Some(idx) = self.ranges.get(&place.sheet) else {
            return;
        };
        if !idx.by_row.is_empty() {
            self.hit_row(place.sheet, place.at.row, place.at.col, place.at.col, out);
        }
        if !idx.by_col.is_empty() {
            self.hit_col(place.sheet, place.at.col, place.at.row, place.at.row, out);
        }
        if !idx.multi.is_empty() {
            self.hit_multi(
                place.sheet,
                place.at.row,
                place.at.row,
                place.at.col,
                place.at.col,
                out,
            );
        }
    }
}

fn drain_row(bucket: &mut RowBucket<'_>, start_col: u32, end_col: u32, out: &mut Vec<Place>) {
    let mut i = 0;
    while i < bucket.len() {
        let key = bucket[i].0;
        if key.last_col >= start_col && key.first_col <= end_col {
            let (_, dependents) = bucket.swap_remove(i);
            dependents.push_to(out);
        } else {
            i += 1;
        }
    }
}

fn drain_col(bucket: &mut ColBucket<'_>, start_row: u32, end_row: u32, out: &mut Vec<Place>) {
    let mut i = 0;
    while i < bucket.len() {
        let key = bucket[i].0;
        if key.last_row >= start_row && key.first_row <= end_row {
            let (_, dependents) = bucket.swap_remove(i);
            dependents.push_to(out);
        } else {
            i += 1;
        }
    }
}

fn drain_multi(
    bucket: &mut MultiBucket<'_>,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    out: &mut Vec<Place>,
) {
    let mut i = 0;
    while i < bucket.len() {
        if bucket[i]
            .0
            .intersects(start_row, end_row, start_col, end_col)
        {
            let (_, dependents) = bucket.swap_remove(i);
            dependents.push_to(out);
        } else {
            i += 1;
        }
    }
}

/// Formula/spill changes recorded since the last drain, for incremental editor updates.
#[derive(Debug, Default, Clone)]
pub(crate) struct RecalcLog {
    pub(crate) all: bool,
    pub(crate) places: Vec<Place>,
    pub(crate) spills: Vec<Area>,
    pub(crate) format_areas: Vec<(usize, Range)>,
}

/// Optional recalc log; ignored in equality. A clone keeps it: a refused batch puts back the
/// formulas as they were, and with them what was logged and not yet read.
#[derive(Debug, Default, Clone)]
struct RecalcTracker(Option<RecalcLog>);

impl RecalcTracker {
    fn enable(&mut self) {
        self.0 = Some(RecalcLog::default());
    }

    fn disable(&mut self) {
        self.0 = None;
    }

    fn take(&mut self) -> Option<RecalcLog> {
        self.0.as_mut().map(std::mem::take)
    }

    fn mark_all(&mut self) {
        if let Some(log) = &mut self.0 {
            log.all = true;
            log.places.clear();
            log.spills.clear();
            log.format_areas.clear();
        }
    }

    fn note_place(&mut self, place: Place) {
        if let Some(log) = &mut self.0
            && !log.all
        {
            log.places.push(place);
        }
    }

    fn note_spill(&mut self, area: Area) {
        if let Some(log) = &mut self.0
            && !log.all
        {
            log.spills.push(area);
        }
    }

    fn note_format_change(&mut self, sheet: usize, range: Range) {
        if let Some(log) = &mut self.0
            && !log.all
        {
            if log.format_areas.len() >= 64 {
                self.mark_all();
            } else {
                log.format_areas.push((sheet, range));
            }
        }
    }

    #[cfg_attr(
        not(any(feature = "views", feature = "json-snapshots")),
        allow(dead_code)
    )]
    fn is_enabled(&self) -> bool {
        self.0.is_some()
    }
}

fn same_value(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.to_bits() == y.to_bits(),
        _ => a == b,
    }
}

#[derive(Debug, Default, Clone)]
pub(crate) struct Formulas {
    cells: FxHashMap<Place, Computed>,
    templates: TemplatePool,
    pub(crate) names: Names,
    /// Reverse index from lowercased bare identifier -> formulas referencing it.
    name_users: FxHashMap<String, FxHashSet<Place>>,
    /// Cached parsed ASTs for non-anchored defined names (cleared on name/sheet changes).
    name_cache: NameAstCache,
    pub(crate) mode: CalculationMode,
    /// The documents' anchors formulas name, with their last values (LINK-SHEET-002).
    pub(crate) links: crate::data_links::Links,
    points: FxHashMap<Place, PlaceSet>,
    ranges: BTreeMap<usize, RangeIndex>,
    volatile: BTreeSet<Place>,
    subtotals: BTreeSet<Place>,
    filtered: Vec<Vec<u32>>,
    /// Formulas whose answer is an array, spilled or not.
    anchors: BTreeSet<Place>,
    circular: BTreeSet<Place>,
    clock: Option<Clock>,
    /// The local day volatile formulas were last worked out on.
    volatile_day: Option<f64>,
    /// What random numbers start from (CHANGE-SAME-002): the latest change applied, by its ID,
    /// which the workbook's file keeps.
    random: RandomStart,
    /// While loading a workbook file, defer formula indexing/recalculation until all cells are in.
    defer_recalc: bool,
    /// Optional change log for incremental open-sheet cell sync.
    recalc: RecalcTracker,
}

#[derive(Debug)]
pub(crate) struct FormulaCacheSnapshot {
    clock: Option<Clock>,
    volatile_day: Option<f64>,
    random: RandomStart,
    filtered: Vec<Vec<u32>>,
    circular: BTreeSet<Place>,
    entries: Vec<(Place, Value, Option<Box<ComputedExtra>>)>,
}

/// Where random numbers start: from the ID of the latest change applied to the grids, the same
/// on every copy that applied it, and how many edits without an ID this copy applied since.
/// Recalculating does not move it, so that two copies show the same numbers whatever either
/// worked out again in between.
#[derive(Debug, Default, Clone, PartialEq)]
pub(crate) struct RandomStart {
    pub(crate) change: Option<String>,
    unnamed: u64,
    seed: u64,
}

impl RandomStart {
    fn new(change: Option<String>, unnamed: u64) -> Self {
        // FNV-1a over the ID's bytes, then SplitMix64's finalizer, so that IDs alike in all but
        // one character start far apart.
        let hash = usual_base::hash::fnv1a64(change.as_deref().unwrap_or_default().as_bytes());
        let seed = usual_base::hash::splitmix64(hash ^ unnamed.wrapping_mul(0xD1B5_4A32_D192_ED03));
        Self {
            change,
            unnamed,
            seed,
        }
    }
}

/// Two workbooks are the same whatever the clock they were last given and however many times
/// their volatile formulas were worked out: those are the app's, not the workbook's. The
/// latest change applied to them is the workbook's.
impl PartialEq for Formulas {
    fn eq(&self, other: &Self) -> bool {
        self.cells.len() == other.cells.len()
            && self.names == other.names
            && self.links == other.links
            && self.random.change == other.random.change
            && self.mode == other.mode
            && self.points == other.points
            && self.ranges == other.ranges
            && self.volatile == other.volatile
            && self.anchors == other.anchors
            && self.circular == other.circular
            && self.cells.iter().all(|(place, a)| {
                other.cells.get(place).is_some_and(|b| {
                    a.value == b.value
                        && a.extra == b.extra
                        && self.templates.get(a.template) == other.templates.get(b.template)
                })
            })
    }
}

/// The cells of a range that are not empty, row by row.
pub(super) type Cells = Rc<[(CellRef, Value)]>;

/// Normalized key for O(1) exact lookups (`VLOOKUP`/`HLOOKUP`/`MATCH`/`XLOOKUP`) and exact
/// `COUNTIF`/`SUMIF` grouping within a recalculation pass.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(super) enum LookupKey {
    Number(u64),
    Bool(bool),
    Text(String),
}

impl LookupKey {
    pub(super) fn from_value(value: &Value) -> Option<Self> {
        match value {
            Value::Number(n) if !n.is_nan() => {
                let bits = if *n == 0.0 {
                    0.0_f64.to_bits()
                } else {
                    n.to_bits()
                };
                Some(Self::Number(bits))
            }
            Value::Bool(b) => Some(Self::Bool(*b)),
            Value::Text(s) => Some(Self::Text(s.to_lowercase())),
            _ => None,
        }
    }

    pub(super) fn from_lower_text(lower: &str) -> Self {
        Self::Text(lower.to_owned())
    }
}

/// Result of an indexed O(1) exact lookup over a 1D range.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum IndexedLookup {
    Hit(usize),
    Miss,
    Unindexed,
}

/// First and last 0-based position of each distinct key in a 1D range.
type LookupMap = Rc<HashMap<LookupKey, (usize, usize)>>;
/// Exact frequency count of each distinct key in a range (plus total empty cells).
struct CountIndex {
    counts: HashMap<LookupKey, usize>,
    empty: usize,
    total: usize,
}
/// Exact sum (or first error) per key for `(criteria_area, sum_area)`.
type SumMap = Rc<HashMap<LookupKey, Result<f64, FormulaError>>>;

/// What a pass of recalculation has read, kept for the rest of the pass: a cell worked out in
/// a pass does not change again in it, so neither does a range whose cells all are.
#[derive(Default)]
pub(super) struct Reads {
    cells: RefCell<HashMap<Area, Cells>>,
    /// Exact ranges of more than one cell whose cells are all worked out, none in a loop.
    ready: RefCell<HashSet<Area>>,
    /// Covering ready areas per sheet for fast containment checks (subsumed prefixes collapsed).
    ready_covers: RefCell<HashMap<usize, Vec<Area>>>,
    /// Per-pass exact-lookup hash indices built lazily for ready 1D ranges.
    lookups: RefCell<HashMap<Area, LookupMap>>,
    /// Per-pass exact-count indices built lazily for ready criteria ranges.
    counts: RefCell<HashMap<Area, Rc<CountIndex>>>,
    /// Per-pass exact-sum indices built lazily for ready `(criteria, sum)` range pairs.
    sums: RefCell<HashMap<(Area, Area), SumMap>>,
    /// Each sheet's last row and column with an input, once read: inputs do not change in a pass.
    inputs_end: RefCell<HashMap<usize, CellRef>>,
}

/// Maximum number of covering ready areas tracked per sheet in a recalculation pass.
const READY_COVERS_CAP: usize = 32;
/// Maximum number of exact ready areas cached in a recalculation pass.
const READY_EXACT_CAP: usize = 16_384;

/// Tiny ranges (up to 4 cells) are cheaper to read directly than to hash and cache.
fn track_ready(area: Area) -> bool {
    u64::from(area.rows()) * u64::from(area.cols()) > 4
}

fn area_size(area: Area) -> u64 {
    u64::from(area.rows()) * u64::from(area.cols())
}

/// The cells, as formulas read them during a recalculation.
pub(super) struct Book<'a> {
    sheets: &'a [Sheet],
    subtotals: &'a BTreeSet<Place>,
    filtered: &'a [Vec<u32>],
    cells: &'a FxHashMap<Place, Computed>,
    anchors: &'a BTreeSet<Place>,
    pending: &'a FxHashSet<Place>,
    open: &'a FxHashMap<Place, usize>,
    reads: &'a Reads,
    links: &'a BTreeMap<super::LinkKey, crate::data_links::DataLink>,
    overrides: Option<&'a FxHashMap<Place, Value>>,
    override_formula: Option<(Place, Option<&'a str>)>,
    /// The date and time as a serial number (days since 1899-12-30), local time.
    pub(super) now: f64,
    /// The clock's local year, for text coerced to dates without a year.
    pub(super) this_year: i32,
}

impl Book<'_> {
    pub(super) fn formula_text(&self, place: Place) -> Option<&str> {
        if let Some((ov_place, ov_text)) = self.override_formula
            && ov_place == place
        {
            return ov_text;
        }
        self.sheets.get(place.sheet)?.cells.get_formula(place.at)
    }
    pub(super) fn sheet_count(&self) -> usize {
        self.sheets.len()
    }

    /// What a document's anchor named in a formula gives: its cached value.
    pub(super) fn link(&self, key: &super::LinkKey) -> crate::data_links::LinkAnswer {
        crate::data_links::link_answer(self.links.get(key))
    }

    pub(super) fn subtotal_includes(&self, place: Place, ignore_hidden: bool) -> bool {
        self.aggregate_includes(place, ignore_hidden, true)
    }

    pub(super) fn aggregate_includes(
        &self,
        place: Place,
        ignore_hidden: bool,
        ignore_nested: bool,
    ) -> bool {
        let filtered = self
            .filtered
            .get(place.sheet)
            .is_some_and(|rows| rows.binary_search(&place.at.row).is_ok());
        !(ignore_nested && self.subtotals.contains(&place)
            || filtered
            || ignore_hidden && self.sheets[place.sheet].rows.is_hidden(place.at.row))
    }

    fn busy(&self, place: Place) -> bool {
        self.pending.contains(&place) || self.open.contains_key(&place)
    }

    /// A cell's value, once worked out. One still waiting for its formula is in a loop with the
    /// formula reading it: 0.
    pub(super) fn value(&self, place: Place) -> Value {
        let circular = Value::Number(0.0);
        if let Some(overrides) = self.overrides
            && let Some(val) = overrides.get(&place)
        {
            return if self.busy(place) {
                circular
            } else {
                val.clone()
            };
        }
        // Check formula cache first (small BTreeMap) before raw inputs (up to millions of cells).
        if let Some(computed) = self.cells.get(&place) {
            return if self.busy(place) {
                circular
            } else {
                computed.value.clone()
            };
        }
        if let Some(value) = self.sheets[place.sheet].cells.get_literal_value(place.at) {
            return value;
        }
        if self.anchors.is_empty() {
            return Value::Empty;
        }
        match spill_at(self.cells, self.anchors, place) {
            Some((anchor, _)) if self.busy(anchor) => circular,
            Some((_, value)) => value,
            None => Value::Empty,
        }
    }

    /// The first formula cell an area depends on that is not worked out yet, skipping those in
    /// a loop, with where to resume looking.
    #[allow(clippy::too_many_lines)]
    pub(super) fn pending(
        &self,
        area: Area,
        from: Option<Place>,
        skip: &[Place],
    ) -> Option<(Option<Place>, Place)> {
        if let Some(place) = area.single() {
            if from.is_none_or(|cursor| cursor <= place)
                && self.busy(place)
                && !skip.contains(&place)
            {
                return Some((Some(place), place));
            }
            if self.anchors.is_empty() {
                return None;
            }
            let done = Some(Place {
                sheet: area.sheet,
                at: CellRef {
                    row: area.last.row,
                    col: u32::MAX,
                },
            });
            let sheet_first = Place {
                sheet: area.sheet,
                at: CellRef { row: 0, col: 0 },
            };
            return self
                .anchors
                .range(sheet_first..=place)
                .find(|&&anchor| {
                    self.busy(anchor)
                        && !skip.contains(&anchor)
                        && self.cells[&anchor]
                            .footprint(anchor)
                            .is_some_and(|f| f.intersects(area))
                })
                .map(|&anchor| (done, anchor));
        }
        let cacheable = track_ready(area);
        if cacheable && self.ready(area) {
            return None;
        }
        let start = from.unwrap_or(Place {
            sheet: area.sheet,
            at: area.first,
        });
        let end = Place {
            sheet: area.sheet,
            at: area.last,
        };
        if start <= end && (!self.pending.is_empty() || !self.open.is_empty()) {
            let area_cells = u64::from(area.rows()) * u64::from(area.cols());
            let busy_count = (self.pending.len() + self.open.len()) as u64;
            let earliest = if area_cells <= busy_count.saturating_mul(2) {
                let mut found = None;
                'probe: for row in start.at.row..=area.last.row {
                    let col_start = if row == start.at.row {
                        start.at.col.max(area.first.col)
                    } else {
                        area.first.col
                    };
                    for col in col_start..=area.last.col {
                        let place = Place {
                            sheet: area.sheet,
                            at: CellRef { row, col },
                        };
                        if self.busy(place) && !skip.contains(&place) {
                            found = Some(place);
                            break 'probe;
                        }
                    }
                }
                found
            } else {
                self.pending
                    .iter()
                    .copied()
                    .chain(self.open.keys().copied())
                    .filter(|&place| {
                        place.sheet == area.sheet
                            && place >= start
                            && place <= end
                            && area.contains(place.at)
                            && !skip.contains(&place)
                    })
                    .min()
            };
            if let Some(place) = earliest {
                return Some((Some(place), place));
            }
        }
        let done = Some(Place {
            sheet: area.sheet,
            at: CellRef {
                row: area.last.row,
                col: u32::MAX,
            },
        });
        let waiting = if self.anchors.is_empty() {
            None
        } else {
            let sheet_first = Place {
                sheet: area.sheet,
                at: CellRef { row: 0, col: 0 },
            };
            let sheet_last = Place {
                sheet: area.sheet,
                at: area.last,
            };
            self.anchors
                .range(sheet_first..=sheet_last)
                .find(|&&anchor| {
                    self.busy(anchor)
                        && !skip.contains(&anchor)
                        && self.cells[&anchor]
                            .footprint(anchor)
                            .is_some_and(|f| f.intersects(area))
                })
                .map(|&anchor| (done, anchor))
        };
        // Tiny ranges are quicker to check directly than to hash and cache.
        if waiting.is_none() && skip.is_empty() && cacheable {
            self.mark_ready(area);
        }
        waiting
    }

    fn mark_ready(&self, area: Area) {
        {
            let mut exact = self.reads.ready.borrow_mut();
            if exact.contains(&area) {
                return;
            }
            if exact.len() < READY_EXACT_CAP {
                exact.insert(area);
            }
        }
        let mut covers = self.reads.ready_covers.borrow_mut();
        let list = covers.entry(area.sheet).or_default();
        if list
            .iter()
            .any(|existing| existing.contains(area.first) && existing.contains(area.last))
        {
            return;
        }
        // Collapse any smaller existing covers subsumed by `area` (e.g. expanding `$A$1:A{r}`).
        let mut replaced = false;
        let mut i = 0;
        while i < list.len() {
            let existing = list[i];
            if area.contains(existing.first) && area.contains(existing.last) {
                if replaced {
                    list.swap_remove(i);
                } else {
                    list[i] = area;
                    replaced = true;
                    i += 1;
                }
            } else {
                i += 1;
            }
        }
        if replaced {
            return;
        }
        if list.len() < READY_COVERS_CAP {
            list.push(area);
            return;
        }
        // Evict the smallest cover only when `area` covers strictly more cells, keeping large
        // lookup tables (e.g. VLOOKUP/SUMIF ranges) resident.
        let new_size = area_size(area);
        if let Some((min_idx, &min_area)) = list
            .iter()
            .enumerate()
            .min_by_key(|(_, existing)| area_size(**existing))
            && new_size > area_size(min_area)
        {
            list[min_idx] = area;
        }
    }

    /// The cells of an area that are not empty, row by row, spilled values included. Read once
    /// a range's cells are worked out, they are kept for the rest of the pass.
    pub(super) fn cells_in(&self, area: Area) -> Cells {
        let cacheable = track_ready(area);
        if cacheable && let Some(cells) = self.reads.cells.borrow().get(&area) {
            return cells.clone();
        }
        let cells: Cells = self.read_cells(area).into();
        if cacheable && self.ready(area) {
            self.reads.cells.borrow_mut().insert(area, cells.clone());
        }
        cells
    }

    /// Streams non-empty values in `area` without allocating intermediate `Vec`/`Rc` buffers.
    /// Uses the pass cache if already populated; otherwise scans the sheet directly.
    #[allow(clippy::too_many_lines)]
    pub(super) fn visit_values<E>(
        &self,
        area: Area,
        mut f: impl FnMut(&Value) -> Result<(), E>,
    ) -> Result<(), E> {
        let cacheable = track_ready(area);
        if cacheable && let Some(cached) = self.reads.cells.borrow().get(&area).cloned() {
            for (_, value) in cached.iter() {
                f(value)?;
            }
            return Ok(());
        }
        let sheet = &self.sheets[area.sheet];
        let circular = Value::Number(0.0);
        let mut all_ready: Option<bool> = None;
        let range = Range {
            start_row: area.first.row,
            start_col: area.first.col,
            end_row: area.last.row,
            end_col: area.last.col,
        };
        if let Some(overrides) = self.overrides {
            let mut seen = FxHashSet::default();
            for (at, val) in sheet.cells.range(range) {
                let place = Place {
                    sheet: area.sheet,
                    at,
                };
                if let Some(ov) = overrides.get(&place) {
                    seen.insert(place);
                    if !matches!(ov, Value::Empty) {
                        f(ov)?;
                    }
                    continue;
                }
                if val.is_formula() {
                    if let Some(computed) = self.cells.get(&place) {
                        let ready = *all_ready.get_or_insert_with(|| {
                            (self.pending.is_empty() && self.open.is_empty())
                                || (cacheable && self.ready(area))
                        });
                        if !ready && self.busy(place) {
                            f(&circular)?;
                        } else if !matches!(computed.value, Value::Empty) {
                            f(&computed.value)?;
                        }
                    }
                } else {
                    let value = sheet.cells.value_of(val);
                    if !matches!(value, Value::Empty) {
                        f(&value)?;
                    }
                }
            }
            for (&place, ov) in overrides {
                if place.sheet == area.sheet
                    && area.contains(place.at)
                    && !seen.contains(&place)
                    && !matches!(ov, Value::Empty)
                {
                    f(ov)?;
                }
            }
        } else {
            for (at, val) in sheet.cells.range(range) {
                if val.is_formula() {
                    let place = Place {
                        sheet: area.sheet,
                        at,
                    };
                    if let Some(computed) = self.cells.get(&place) {
                        let ready = *all_ready.get_or_insert_with(|| {
                            (self.pending.is_empty() && self.open.is_empty())
                                || (cacheable && self.ready(area))
                        });
                        if !ready && self.busy(place) {
                            f(&circular)?;
                        } else if !matches!(computed.value, Value::Empty) {
                            f(&computed.value)?;
                        }
                    }
                } else {
                    let value = sheet.cells.value_of(val);
                    if !matches!(value, Value::Empty) {
                        f(&value)?;
                    }
                }
            }
        }
        if !self.anchors.is_empty() {
            let sheet_first = Place {
                sheet: area.sheet,
                at: CellRef { row: 0, col: 0 },
            };
            let sheet_last = Place {
                sheet: area.sheet,
                at: area.last,
            };
            for &anchor in self.anchors.range(sheet_first..=sheet_last) {
                let computed = &self.cells[&anchor];
                let (Some(array), true) = (computed.array(), computed.spilled()) else {
                    continue;
                };
                let region = footprint(anchor, array);
                if !region.intersects(area) {
                    continue;
                }
                let busy = self.busy(anchor);
                for row in region.first.row.max(area.first.row)..=region.last.row.min(area.last.row)
                {
                    for col in
                        region.first.col.max(area.first.col)..=region.last.col.min(area.last.col)
                    {
                        let at = CellRef { row, col };
                        if at == anchor.at {
                            continue;
                        }
                        if busy {
                            f(&circular)?;
                        } else {
                            let value = array.get(
                                (row - anchor.at.row) as usize,
                                (col - anchor.at.col) as usize,
                            );
                            if !matches!(value, Value::Empty) {
                                f(value)?;
                            }
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// O(1) exact lookup (without wildcards) on a 1D range (`1×N` or `N×1`), using a lazy
    /// per-pass hash index whenever `area` is ready.
    pub(super) fn lookup_exact_1d(&self, area: Area, key: &Value, reverse: bool) -> IndexedLookup {
        let used = self.limit(area);
        let vertical = used.first.col == used.last.col;
        let horizontal = used.first.row == used.last.row;
        if (!vertical && !horizontal) || !self.ready(used) {
            return IndexedLookup::Unindexed;
        }
        let Some(lookup_key) = LookupKey::from_value(key) else {
            return IndexedLookup::Miss;
        };
        let index = if let Some(existing) = self.reads.lookups.borrow().get(&used) {
            Rc::clone(existing)
        } else {
            let cells = self.cells_in(used);
            let mut map: HashMap<LookupKey, (usize, usize)> = HashMap::with_capacity(cells.len());
            for (at, value) in cells.iter() {
                let Some(k) = LookupKey::from_value(value) else {
                    continue;
                };
                let pos = if vertical {
                    (at.row - used.first.row) as usize
                } else {
                    (at.col - used.first.col) as usize
                };
                map.entry(k)
                    .and_modify(|(_, last)| *last = pos)
                    .or_insert((pos, pos));
            }
            let built = Rc::new(map);
            self.reads
                .lookups
                .borrow_mut()
                .insert(used, Rc::clone(&built));
            built
        };
        match index.get(&lookup_key) {
            Some(&(first, last)) => IndexedLookup::Hit(if reverse { last } else { first }),
            None => IndexedLookup::Miss,
        }
    }

    /// O(1) exact `COUNTIF` on a ready range for equality or inequality against a non-wildcard key.
    pub(super) fn count_exact(&self, area: Area, key: &LookupKey, negated: bool) -> Option<usize> {
        if !self.ready(area) {
            return None;
        }
        let index = if let Some(existing) = self.reads.counts.borrow().get(&area) {
            Rc::clone(existing)
        } else {
            let cells = self.cells_in(area);
            let mut counts: HashMap<LookupKey, usize> = HashMap::new();
            for (_, value) in cells.iter() {
                if let Some(k) = LookupKey::from_value(value) {
                    *counts.entry(k).or_insert(0) += 1;
                }
            }
            let total = (area.rows() as usize).saturating_mul(area.cols() as usize);
            let empty = total.saturating_sub(cells.len());
            let built = Rc::new(CountIndex {
                counts,
                empty,
                total,
            });
            self.reads
                .counts
                .borrow_mut()
                .insert(area, Rc::clone(&built));
            built
        };
        let mut matched = index.counts.get(key).copied().unwrap_or(0);
        if matches!(key, LookupKey::Text(s) if s.is_empty()) {
            matched += index.empty;
        }
        Some(if negated {
            index.total.saturating_sub(matched)
        } else {
            matched
        })
    }

    /// O(1) exact `SUMIF` on ready `(criteria, sum)` ranges of identical shape for equality.
    pub(super) fn sum_exact(
        &self,
        criteria: Area,
        values: Area,
        key: &LookupKey,
    ) -> Option<Result<f64, FormulaError>> {
        if criteria.rows() != values.rows()
            || criteria.cols() != values.cols()
            || !self.ready(criteria)
            || !self.ready(values)
        {
            return None;
        }
        // Empty-text criterion matches empty cells in `criteria`, which sparse cells_in skips.
        if matches!(key, LookupKey::Text(s) if s.is_empty()) {
            return None;
        }
        let pair = (criteria, values);
        let index = if let Some(existing) = self.reads.sums.borrow().get(&pair) {
            Rc::clone(existing)
        } else {
            let crit_cells = self.cells_in(criteria);
            let val_cells = self.cells_in(values);
            let mut sums: HashMap<LookupKey, Result<f64, FormulaError>> = HashMap::new();
            let (mut ci, mut vi) = (0, 0);
            while ci < crit_cells.len() && vi < val_cells.len() {
                let (cat, cval) = &crit_cells[ci];
                let (vat, vval) = &val_cells[vi];
                let cr = (cat.row - criteria.first.row, cat.col - criteria.first.col);
                let vr = (vat.row - values.first.row, vat.col - values.first.col);
                match cr.cmp(&vr) {
                    std::cmp::Ordering::Less => ci += 1,
                    std::cmp::Ordering::Greater => vi += 1,
                    std::cmp::Ordering::Equal => {
                        if let Some(k) = LookupKey::from_value(cval) {
                            match vval {
                                Value::Number(n) => {
                                    sums.entry(k)
                                        .and_modify(|acc| {
                                            if let Ok(sum) = acc {
                                                *sum += *n;
                                            }
                                        })
                                        .or_insert(Ok(*n));
                                }
                                Value::Error(code) => {
                                    sums.entry(k).or_insert(Err(*code));
                                }
                                _ => {}
                            }
                        }
                        ci += 1;
                        vi += 1;
                    }
                }
            }
            let built = Rc::new(sums);
            self.reads.sums.borrow_mut().insert(pair, Rc::clone(&built));
            built
        };
        Some(index.get(key).copied().unwrap_or(Ok(0.0)))
    }

    /// Whether an area is inside one whose cells are all worked out in this pass.
    fn ready(&self, area: Area) -> bool {
        if self.reads.ready.borrow().contains(&area) {
            return true;
        }
        self.reads
            .ready_covers
            .borrow()
            .get(&area.sheet)
            .is_some_and(|list| {
                list.iter()
                    .rev()
                    .any(|ready| ready.contains(area.first) && ready.contains(area.last))
            })
    }

    fn read_cells(&self, area: Area) -> Vec<(CellRef, Value)> {
        let sheet = &self.sheets[area.sheet];
        let circular = Value::Number(0.0);
        let mut cells: Vec<(CellRef, Value)> = Vec::new();
        let range = Range {
            start_row: area.first.row,
            start_col: area.first.col,
            end_row: area.last.row,
            end_col: area.last.col,
        };
        for (at, val) in sheet.cells.range(range) {
            let value = if val.is_formula() {
                let place = Place {
                    sheet: area.sheet,
                    at,
                };
                match self.cells.get(&place) {
                    Some(_) if self.busy(place) => circular.clone(),
                    Some(computed) => computed.value.clone(),
                    None => Value::Empty,
                }
            } else {
                sheet.cells.value_of(val)
            };
            if !matches!(value, Value::Empty) {
                cells.push((at, value));
            }
        }
        if !self.anchors.is_empty() {
            let mut spilled = false;
            let sheet_first = Place {
                sheet: area.sheet,
                at: CellRef { row: 0, col: 0 },
            };
            let sheet_last = Place {
                sheet: area.sheet,
                at: area.last,
            };
            for &anchor in self.anchors.range(sheet_first..=sheet_last) {
                let computed = &self.cells[&anchor];
                let (Some(array), true) = (computed.array(), computed.spilled()) else {
                    continue;
                };
                let region = footprint(anchor, array);
                if !region.intersects(area) {
                    continue;
                }
                let busy = self.busy(anchor);
                for row in region.first.row.max(area.first.row)..=region.last.row.min(area.last.row)
                {
                    for col in
                        region.first.col.max(area.first.col)..=region.last.col.min(area.last.col)
                    {
                        let at = CellRef { row, col };
                        if at == anchor.at {
                            continue;
                        }
                        let value = if busy {
                            Value::Number(0.0)
                        } else {
                            array
                                .get(
                                    (row - anchor.at.row) as usize,
                                    (col - anchor.at.col) as usize,
                                )
                                .clone()
                        };
                        if !matches!(value, Value::Empty) {
                            cells.push((at, value));
                            spilled = true;
                        }
                    }
                }
            }
            if spilled {
                usual_base::sort::sort_by_key(&mut cells, |(at, _)| *at);
            }
        }
        cells
    }

    /// An area, without the part of a whole row or column past the sheet's contents: a sheet
    /// has a million rows, and `A:A` reads only as far as anything is in it.
    pub(super) fn limit(&self, area: Area) -> Area {
        let whole_rows = area.last.row == MAX_ROWS - 1;
        let whole_cols = area.last.col == MAX_COLS - 1;
        if !whole_rows && !whole_cols {
            return area;
        }
        let end = self.contents_end(area.sheet);
        let mut last = area.last;
        if whole_rows {
            last.row = end.row.max(area.first.row);
        }
        if whole_cols {
            last.col = end.col.max(area.first.col);
        }
        Area { last, ..area }
    }

    /// The last row and the last column of a sheet that hold an input or a spilled value.
    fn contents_end(&self, sheet: usize) -> CellRef {
        let inputs = *self
            .reads
            .inputs_end
            .borrow_mut()
            .entry(sheet)
            .or_insert_with(|| {
                self.sheets[sheet]
                    .cells
                    .used_end()
                    .unwrap_or(CellRef { row: 0, col: 0 })
            });
        let from = Place {
            sheet,
            at: CellRef { row: 0, col: 0 },
        };
        self.anchors
            .range(from..)
            .take_while(|anchor| anchor.sheet == sheet)
            .filter(|&&anchor| !self.busy(anchor))
            .filter_map(|anchor| {
                let computed = &self.cells[anchor];
                computed
                    .spilled()
                    .then(|| computed.footprint(*anchor))
                    .flatten()
            })
            .fold(inputs, |end, area| CellRef {
                row: end.row.max(area.last.row),
                col: end.col.max(area.last.col),
            })
    }

    /// The cells a table reference names for a formula at `place`, and all of its table.
    /// No table of the name is `#NAME?`.
    pub(super) fn table_area(
        &self,
        reference: &TableRef,
        place: Place,
    ) -> Result<(Area, Area), FormulaError> {
        let (sheet, table) = if reference.table.is_empty() {
            // `[@Column]`, written in a table: that table.
            let table = self.sheets[place.sheet]
                .objects
                .tables
                .iter()
                .find(|t| t.range.has(place.at))
                .ok_or(FormulaError::Reference)?;
            (place.sheet, table)
        } else {
            self.sheets
                .iter()
                .enumerate()
                .find_map(|(i, s)| {
                    s.objects
                        .tables
                        .iter()
                        .find(|t| t.name.eq_ignore_ascii_case(&reference.table))
                        .map(|t| (i, t))
                })
                .ok_or(FormulaError::Name)?
        };
        let names = column_names(table, &self.sheets[sheet], |at| {
            self.value(Place { sheet, at })
        });
        let area = reference.area(sheet, table, &names, place.at)?;
        let range = table.range;
        let whole = Area {
            sheet,
            first: CellRef {
                row: range.start_row,
                col: range.start_col,
            },
            last: CellRef {
                row: range.end_row,
                col: range.end_col,
            },
        };
        Ok((area, whole))
    }

    pub(super) fn sheet_named(&self, name: &str) -> Option<usize> {
        self.sheets
            .iter()
            .position(|s| crate::cell::eq_lower(&s.name, name))
    }
}

/// The value spilled into a cell with no input, and the formula it comes from.
fn spill_at(
    cells: &FxHashMap<Place, Computed>,
    anchors: &BTreeSet<Place>,
    place: Place,
) -> Option<(Place, Value)> {
    let anchor = spill_anchor(cells, anchors, place)?;
    let array = cells[&anchor].array()?;
    let value = array.get(
        (place.at.row - anchor.at.row) as usize,
        (place.at.col - anchor.at.col) as usize,
    );
    Some((anchor, value.clone()))
}

fn spill_anchor(
    cells: &FxHashMap<Place, Computed>,
    anchors: &BTreeSet<Place>,
    place: Place,
) -> Option<Place> {
    let first = Place {
        sheet: place.sheet,
        at: CellRef { row: 0, col: 0 },
    };
    anchors.range(first..place).copied().find(|&anchor| {
        let computed = &cells[&anchor];
        computed.spilled()
            && computed
                .footprint(anchor)
                .is_some_and(|area| area.contains(place.at))
    })
}

impl Formulas {
    /// The ranges a cell's formula names as written, on its own sheet (Auto Outline's).
    pub(crate) fn written_references(&self, place: Place) -> Vec<crate::Range> {
        self.cells.get(&place).map_or_else(Vec::new, |computed| {
            self.templates
                .get(computed.template)
                .references(place)
                .filter(|area| area.sheet == place.sheet)
                .map(|area| crate::Range {
                    start_row: area.first.row,
                    start_col: area.first.col,
                    end_row: area.last.row,
                    end_col: area.last.col,
                })
                .collect()
        })
    }

    pub(crate) fn seed_cache(&mut self, place: Place, value: &Value) {
        if let Some(c) = self.cells.get_mut(&place) {
            c.value = value.clone();
            self.recalc.note_place(place);
        }
    }

    pub(crate) fn track_recalc(&mut self, enabled: bool) {
        if enabled {
            self.recalc.enable();
        } else {
            self.recalc.disable();
        }
    }

    #[cfg_attr(
        not(any(feature = "views", feature = "json-snapshots")),
        allow(dead_code)
    )]
    pub(crate) fn is_tracking_recalc(&self) -> bool {
        self.recalc.is_enabled()
    }

    /// Anything may show something new: what follows the log reads everything again.
    #[cfg_attr(
        not(any(feature = "views", feature = "json-snapshots")),
        allow(dead_code)
    )]
    pub(crate) fn note_all_recalculated(&mut self) {
        self.recalc.mark_all();
    }

    pub(crate) fn note_format_change(&mut self, sheet: usize, range: Range) {
        self.recalc.note_format_change(sheet, range);
    }

    pub(crate) fn take_recalc_log(&mut self) -> Option<RecalcLog> {
        self.recalc.take()
    }

    /// Formulas on `target_sheet` that directly or transitively depend on any `(sheet, range)`.
    pub(crate) fn dependents_on_sheet(
        &self,
        target_sheet: usize,
        sources: &[(usize, Range)],
    ) -> Vec<CellRef> {
        if self.cells.is_empty() || sources.is_empty() {
            return Vec::new();
        }
        let areas: Vec<Area> = sources
            .iter()
            .map(|&(sheet, r)| Area {
                sheet,
                first: CellRef {
                    row: r.start_row,
                    col: r.start_col,
                },
                last: CellRef {
                    row: r.end_row,
                    col: r.end_col,
                },
            })
            .collect();
        self.affected(&[], &areas)
            .into_iter()
            .filter(|p| p.sheet == target_sheet)
            .map(|p| p.at)
            .collect()
    }

    pub(crate) fn needs_imported_result(&self, place: Place, result: &Value) -> bool {
        self.cells.get(&place).is_some_and(|computed| {
            self.templates
                .get(computed.template)
                .needs_imported_result(result)
        })
    }

    pub(crate) fn has_anchors(&self) -> bool {
        !self.anchors.is_empty()
    }

    pub(crate) fn formula_value(&self, place: Place) -> Value {
        self.cells
            .get(&place)
            .map_or(Value::Empty, |computed| computed.value.clone())
    }

    pub(crate) fn value(&self, place: Place, input: &str) -> Value {
        if input.starts_with('=')
            && let Some(computed) = self.cells.get(&place)
        {
            return computed.value.clone();
        }
        Value::parse(input).unwrap_or(Value::Empty)
    }

    /// The number format a formula's answer takes when its cell has none (`=A1+1` of a date is a
    /// date).
    pub(crate) fn inherited_format(
        &self,
        sheets: &[Sheet],
        styles: &crate::style_table::StyleTable,
        place: Place,
    ) -> Option<NumberFormat> {
        let computed = self.cells.get(&place)?;
        super::auto_format::inherited(
            self.templates.get(computed.template),
            place,
            sheets,
            styles,
            &self.links,
        )
    }

    /// The formula cells that name documents' anchors, with the anchors each names, in cell order.
    pub(crate) fn link_uses(&self) -> impl Iterator<Item = (Place, Vec<&super::LinkKey>)> + '_ {
        let mut found: Vec<(Place, Vec<&super::LinkKey>)> = self
            .cells
            .iter()
            .filter_map(|(&place, computed)| {
                let formula = self.templates.get(computed.template);
                if !formula.has_links() {
                    return None;
                }
                let keys: Vec<&super::LinkKey> = formula
                    .nodes
                    .iter()
                    .filter_map(|node| match node {
                        Expr::Link(key) => Some(&**key),
                        _ => None,
                    })
                    .collect();
                (!keys.is_empty()).then_some((place, keys))
            })
            .collect();
        usual_base::sort::sort_by_key(&mut found, |(place, _)| *place);
        found.into_iter()
    }

    /// The links the formulas of one sheet name, each once, in the order first named.
    pub(crate) fn sheet_link_keys(&self, sheet: usize) -> Vec<&super::LinkKey> {
        let mut linked: Vec<(Place, &Formula)> = self
            .cells
            .iter()
            .filter_map(|(&place, computed)| {
                if place.sheet != sheet {
                    return None;
                }
                let formula = self.templates.get(computed.template);
                formula.has_links().then_some((place, formula))
            })
            .collect();
        usual_base::sort::sort_by_key(&mut linked, |(place, _)| *place);
        let mut keys: Vec<&super::LinkKey> = Vec::new();
        for (_, formula) in linked {
            for node in &formula.nodes {
                if let Expr::Link(key) = node
                    && !keys.contains(&&**key)
                {
                    keys.push(key);
                }
            }
        }
        keys
    }

    /// The links one cell's formula names, each once.
    pub(crate) fn cell_link_keys(&self, place: Place) -> Vec<&super::LinkKey> {
        let mut keys: Vec<&super::LinkKey> = Vec::new();
        if let Some(computed) = self.cells.get(&place) {
            let formula = self.templates.get(computed.template);
            if formula.has_links() {
                for node in &formula.nodes {
                    if let Expr::Link(key) = node
                        && !keys.contains(&&**key)
                    {
                        keys.push(key);
                    }
                }
            }
        }
        keys
    }

    /// Whether a cell's formula names a document's anchor.
    #[cfg(feature = "files")]
    pub(crate) fn names_links(&self, place: Place) -> bool {
        self.cells
            .get(&place)
            .is_some_and(|computed| self.templates.get(computed.template).has_links())
    }

    /// After the cached values of these links changed: the formulas that name them, and what
    /// depends on those, are worked out again (in Manual mode, only the formulas themselves).
    pub(crate) fn links_changed(&mut self, sheets: &[Sheet], keys: &[super::LinkKey]) {
        if self.defer_recalc {
            return;
        }
        let seeds: Vec<Place> = self
            .link_uses()
            .filter(|(_, named)| named.iter().any(|key| keys.contains(key)))
            .map(|(place, _)| place)
            .collect();
        if seeds.is_empty() {
            return;
        }
        // A formula naming the link shows the names the link has now, and its number may take
        // the link's format, whether or not what it gives changed.
        let dirty = if self.mode == CalculationMode::Manual {
            seeds.into_iter().collect()
        } else {
            self.affected(&seeds, &[])
        };
        for &place in &dirty {
            self.recalc.note_place(place);
        }
        if self.mode == CalculationMode::Manual {
            self.pass(sheets, dirty);
        } else {
            self.recalculate(sheets, dirty);
        }
    }

    /// The cells of a sheet whose formulas link somewhere (`HYPERLINK`), with the address.
    pub(crate) fn links(&self, sheet: usize) -> Vec<(CellRef, String)> {
        let mut out: Vec<(CellRef, String)> = self
            .cells
            .iter()
            .filter_map(|(place, computed)| {
                (place.sheet == sheet)
                    .then(|| computed.link().map(|url| (place.at, url.to_owned())))
                    .flatten()
            })
            .collect();
        usual_base::sort::sort_by_key(&mut out, |(at, _)| *at);
        out
    }

    /// A spill containing this cell, or the intended range of a blocked anchor.
    pub(crate) fn spill_range(&self, place: Place) -> Option<(crate::Range, bool)> {
        let anchor = if self.anchors.contains(&place) {
            place
        } else {
            spill_anchor(&self.cells, &self.anchors, place)?
        };
        let computed = &self.cells[&anchor];
        Some((range_of(computed.footprint(anchor)?), !computed.spilled()))
    }

    /// A circular cell of the current sheet, falling back to the first in the workbook.
    pub(crate) fn circular_reference(&self, sheet: usize) -> Option<Place> {
        let first = Place {
            sheet,
            at: CellRef { row: 0, col: 0 },
        };
        self.circular
            .range(first..)
            .next()
            .filter(|place| place.sheet == sheet)
            .or_else(|| self.circular.first())
            .copied()
    }

    /// The value an array spills into a cell with no input.
    pub(crate) fn spilled(&self, place: Place) -> Option<Value> {
        spill_at(&self.cells, &self.anchors, place).map(|(_, value)| value)
    }

    #[cfg(feature = "files")]
    pub(crate) fn spill_last(&self, place: Place) -> Option<CellRef> {
        let cell = self.cells.get(&place)?;
        cell.spilled()
            .then(|| cell.footprint(place))
            .flatten()
            .map(|area| area.last)
    }

    #[cfg(feature = "files")]
    pub(crate) fn has_spills(&self) -> bool {
        self.anchors
            .iter()
            .any(|place| self.spill_last(*place).is_some())
    }

    /// The cells of a sheet that show a spilled value, not empty, in row and column order.
    pub(crate) fn spill_end(&self, sheet: usize) -> Option<(u32, u32)> {
        self.anchors
            .iter()
            .filter(|anchor| anchor.sheet == sheet)
            .filter_map(|&anchor| {
                let computed = &self.cells[&anchor];
                computed
                    .spilled()
                    .then(|| computed.footprint(anchor))
                    .flatten()
            })
            .map(|area| (area.last.row, area.last.col))
            .reduce(|(row, col), (r, c)| (row.max(r), col.max(c)))
    }

    pub(crate) fn has_spills_on(&self, sheet: usize) -> bool {
        self.anchors.iter().any(|anchor| {
            anchor.sheet == sheet && self.cells.get(anchor).is_some_and(Computed::spilled)
        })
    }

    pub(crate) fn spilled_cells(&self, sheet: usize) -> Vec<(CellRef, Value)> {
        let mut cells = Vec::new();
        for &anchor in self.anchors.iter().filter(|a| a.sheet == sheet) {
            let computed = &self.cells[&anchor];
            let (Some(array), true) = (computed.array(), computed.spilled()) else {
                continue;
            };
            let region = footprint(anchor, array);
            for row in region.first.row..=region.last.row {
                for col in region.first.col..=region.last.col {
                    let value = array.get(
                        (row - anchor.at.row) as usize,
                        (col - anchor.at.col) as usize,
                    );
                    let at = CellRef { row, col };
                    if at != anchor.at && !matches!(value, Value::Empty) {
                        cells.push((at, value.clone()));
                    }
                }
            }
        }
        usual_base::sort::sort_by_key(&mut cells, |(at, _)| *at);
        cells
    }

    /// The time volatile functions see.
    pub(crate) fn clock(&self) -> Option<Clock> {
        self.clock
    }

    /// Sets the time volatile functions see when they are next worked out, without working
    /// them out now.
    pub(crate) fn keep_clock(&mut self, clock: Option<Clock>) {
        self.clock = clock;
    }

    /// Sets the time volatile functions see, and works them out again.
    pub(crate) fn set_clock(&mut self, sheets: &[Sheet], clock: Clock) {
        self.clock = Some(clock);
        self.recalculate_volatile(sheets);
    }

    /// Works out again the formulas that use the time or random numbers, and what depends on
    /// them, unless calculation is manual.
    pub(crate) fn recalculate_volatile(&mut self, sheets: &[Sheet]) {
        if self.mode != CalculationMode::Manual && !self.volatile.is_empty() && !self.defer_recalc {
            let seeds: Vec<Place> = self.volatile.iter().copied().collect();
            let dirty = self.affected(&seeds, &[]);
            self.recalculate(sheets, dirty);
        }
    }

    /// The ID of the latest change applied to the grids.
    pub(crate) fn last_change(&self) -> Option<&str> {
        self.random.change.as_deref()
    }

    /// Where random numbers start, as a file keeps it: from the latest change it names.
    pub(crate) fn set_last_change(&mut self, change: Option<String>) {
        self.random = RandomStart::new(change, 0);
    }

    /// Starts applying a change: formulas see its time and start random numbers from its ID
    /// (CHANGE-SAME-001, CHANGE-SAME-002). The volatile formulas are worked out again with them
    /// first, so that every value the change reads or keeps depends on the change and the
    /// workbook alone, not on what this copy last worked out or the time its device gave.
    pub(crate) fn begin_change(&mut self, sheets: &[Sheet], clock: Clock, change: String) {
        self.clock = Some(clock);
        self.random = RandomStart::new(Some(change), 0);
        self.recalculate_volatile(sheets);
    }

    /// An edit applied without a change ID: random numbers move on, as they do on every edit,
    /// on this copy alone. The latest change applied stays the same.
    pub(crate) fn unnamed_edit(&mut self) {
        self.random = RandomStart::new(self.random.change.take(), self.random.unnamed + 1);
    }

    /// Where random numbers start, to put back when what was applied is refused.
    pub(crate) fn random_start(&self) -> RandomStart {
        self.random.clone()
    }

    pub(crate) fn set_random_start(&mut self, random: RandomStart) {
        self.random = random;
    }

    /// Moves the clock on, as the app does while a workbook is open. Volatile formulas are worked
    /// out again only when the local date has changed since they last were, so that `TODAY()`
    /// follows the date, while `NOW()` and `RAND()` change on edits, as Sheets recalculates "on
    /// change". Cheap when the date is the same, or there are no volatile formulas. Says
    /// whether the date changed: what depends on today (filters too) may then show otherwise.
    pub(crate) fn tick(&mut self, sheets: &[Sheet], clock: Clock) -> bool {
        let new_day = self.clock.map(Clock::day) != Some(clock.day());
        if self.mode != CalculationMode::Manual
            && !self.volatile.is_empty()
            && self.volatile_day != Some(clock.day())
        {
            self.set_clock(sheets, clock);
            return true;
        }
        self.clock = Some(clock);
        new_day
    }

    /// The same names, mode and clock, and nothing worked out, now or later: for a copy of a
    /// workbook to try an operation on.
    pub(crate) fn shadow(&self) -> Self {
        Self {
            names: self.names.clone(),
            links: self.links.clone(),
            mode: self.mode,
            clock: self.clock,
            random: self.random.clone(),
            defer_recalc: true,
            ..Self::default()
        }
    }

    /// Whether any formula uses the time or random numbers.
    pub(crate) fn has_volatile(&self) -> bool {
        !self.volatile.is_empty()
    }

    /// Whether a file is being read, its formulas worked out only once it is in.
    #[cfg(feature = "verify-reverse")]
    pub(crate) fn deferring(&self) -> bool {
        self.defer_recalc
    }

    pub(crate) fn set_defer_recalc(&mut self, defer: bool) {
        self.defer_recalc = defer;
    }

    pub(crate) fn edit(&mut self, sheets: &[Sheet], place: Place) {
        if self.defer_recalc {
            return;
        }
        let formula_input = sheets[place.sheet].cells.get_formula(place.at);
        if self.cells.is_empty() && formula_input.is_none() {
            return;
        }
        let old = self.cells.remove(&place);
        let mut spilled_area = None;
        if let Some(old) = &old {
            self.recalc.note_place(place);
            let old_refs: Vec<Area> = self.templates.get(old.template).references(place).collect();
            for area in old_refs {
                self.unindex_area(area, place);
            }
            for &area in old.dynamic_deps() {
                self.unindex_area(area, place);
            }
            if let Some(extra) = old.extra.as_deref() {
                for name in &extra.used_names {
                    if let Some(users) = self.name_users.get_mut(name) {
                        users.remove(&place);
                        if users.is_empty() {
                            self.name_users.remove(name);
                        }
                    }
                }
            }
            self.volatile.remove(&place);
            self.subtotals.remove(&place);
            self.anchors.remove(&place);
            self.circular.remove(&place);
            if old.spilled() {
                spilled_area = old.footprint(place);
                if let Some(area) = spilled_area {
                    self.recalc.note_spill(area);
                }
            }
        }
        if let Some(input) = formula_input {
            self.insert(place, input, sheets);
            self.recalc.note_place(place);
            if self.mode == CalculationMode::Manual {
                // As in Excel, the formula just entered is worked out; what depends on it
                // waits for Calculate Now.
                let mut single = FxHashSet::default();
                single.insert(place);
                self.pass(sheets, single);
            }
        }
        if self.mode == CalculationMode::Manual {
            if sheets[place.sheet].cells.contains_key(place.at)
                && !self.anchors.is_empty()
                && let Some((anchor, _)) = spill_at(&self.cells, &self.anchors, place)
                && let Some(computed) = self.cells.get_mut(&anchor)
            {
                // A cached spill cannot cover a cell the person just populated.
                if let Some(fp) = computed.footprint(anchor) {
                    self.recalc.note_spill(fp);
                }
                self.recalc.note_place(anchor);
                if let Some(extra) = computed.extra.as_deref_mut() {
                    extra.spilled = false;
                }
                computed.value = Value::Error(FormulaError::Spill);
            }
            return;
        }
        // Fast path: editing a non-formula cell with no dependents and no volatile/spill effects.
        if formula_input.is_none()
            && spilled_area.is_none()
            && self.volatile.is_empty()
            && self.anchors.is_empty()
            && !self.points.contains_key(&place)
            && !self.ranges.contains_key(&place.sheet)
        {
            return;
        }
        let edited = Area {
            sheet: place.sheet,
            first: place.at,
            last: place.at,
        };
        let areas_arr = [edited, spilled_area.unwrap_or(edited)];
        let areas = if spilled_area.is_some() {
            &areas_arr[..]
        } else {
            &areas_arr[..1]
        };
        if self.volatile.is_empty() {
            let graph = self.affected_graph(&[place], areas);
            if !graph.dirty.is_empty() {
                self.recalculate_graph(sheets, graph, None);
            }
        } else {
            let mut seeds: Vec<Place> = self.volatile.iter().copied().collect();
            seeds.push(place);
            let graph = self.affected_graph(&seeds, areas);
            self.recalculate_graph(sheets, graph, None);
        }
    }

    /// Lightweight rollback snapshot of cached formula values & engine clock/random state,
    /// avoiding a full clone of `Formulas` (ASTs, `points`, `ranges`, `names`).
    pub(crate) fn snapshot_cache(&self, all_cells: bool) -> FormulaCacheSnapshot {
        let entries = if all_cells {
            self.cells
                .iter()
                .map(|(&place, c)| (place, c.value.clone(), c.extra.clone()))
                .collect()
        } else {
            let mut seeds: Vec<Place> =
                Vec::with_capacity(self.volatile.len() + self.subtotals.len());
            seeds.extend(self.volatile.iter().copied());
            seeds.extend(self.subtotals.iter().copied());
            let affected = self.affected(&seeds, &[]);
            affected
                .into_iter()
                .filter_map(|place| {
                    let c = self.cells.get(&place)?;
                    Some((place, c.value.clone(), c.extra.clone()))
                })
                .collect()
        };
        FormulaCacheSnapshot {
            clock: self.clock,
            volatile_day: self.volatile_day,
            random: self.random.clone(),
            filtered: self.filtered.clone(),
            circular: self.circular.clone(),
            entries,
        }
    }

    pub(crate) fn restore_cache(&mut self, snapshot: FormulaCacheSnapshot) {
        self.clock = snapshot.clock;
        self.volatile_day = snapshot.volatile_day;
        self.random = snapshot.random;
        self.filtered = snapshot.filtered;
        self.circular = snapshot.circular;
        for (place, value, extra) in snapshot.entries {
            if let Some(c) = self.cells.get_mut(&place) {
                c.value = value;
                c.extra = extra;
                if c.array().is_some() {
                    self.anchors.insert(place);
                } else {
                    self.anchors.remove(&place);
                }
            }
        }
        self.recalc.mark_all();
    }

    /// Applies a batch of cell edits (added, modified, or cleared cells across `places` and
    /// `touched_areas`) and runs a single formula recalculation.
    pub(crate) fn batch_edit(
        &mut self,
        sheets: &[Sheet],
        places: &[Place],
        touched_areas: &[Area],
    ) {
        if self.defer_recalc {
            return;
        }
        let mut scratch = ParseScratch::default();
        let mut seeds: Vec<Place> = Vec::with_capacity(places.len() + self.volatile.len());
        let mut areas: Vec<Area> = Vec::with_capacity(touched_areas.len() + 4);
        areas.extend_from_slice(touched_areas);
        let mut manual_new = FxHashSet::default();

        for &place in places {
            let formula_input = sheets
                .get(place.sheet)
                .and_then(|s| s.cells.get_formula(place.at));
            let old = self.cells.remove(&place);
            if let Some(old) = &old {
                self.recalc.note_place(place);
                let old_refs: Vec<Area> =
                    self.templates.get(old.template).references(place).collect();
                for area in old_refs {
                    self.unindex_area(area, place);
                }
                for &area in old.dynamic_deps() {
                    self.unindex_area(area, place);
                }
                self.volatile.remove(&place);
                self.subtotals.remove(&place);
                self.anchors.remove(&place);
                self.circular.remove(&place);
                if old.spilled()
                    && let Some(area) = old.footprint(place)
                {
                    self.recalc.note_spill(area);
                    areas.push(area);
                }
            }
            if let Some(input) = formula_input {
                self.insert_with(place, input, sheets, &mut scratch);
                self.recalc.note_place(place);
                if self.mode == CalculationMode::Manual {
                    manual_new.insert(place);
                } else {
                    seeds.push(place);
                }
            } else if old.is_some() {
                seeds.push(place);
            }
        }

        if self.mode == CalculationMode::Manual {
            if !manual_new.is_empty() {
                self.pass(sheets, manual_new);
            }
            if !self.anchors.is_empty() {
                for &place in places {
                    if sheets[place.sheet].cells.contains_key(place.at)
                        && let Some((anchor, _)) = spill_at(&self.cells, &self.anchors, place)
                        && let Some(computed) = self.cells.get_mut(&anchor)
                    {
                        if let Some(fp) = computed.footprint(anchor) {
                            self.recalc.note_spill(fp);
                        }
                        self.recalc.note_place(anchor);
                        if let Some(extra) = computed.extra.as_deref_mut() {
                            extra.spilled = false;
                        }
                        computed.value = Value::Error(FormulaError::Spill);
                    }
                }
            }
            return;
        }

        if self.cells.is_empty() && areas.is_empty() && seeds.is_empty() {
            return;
        }
        seeds.extend(self.volatile.iter().copied());
        let graph = self.affected_graph(&seeds, &areas);
        if !graph.dirty.is_empty() {
            self.recalculate_graph(sheets, graph, None);
        }
    }

    /// After many cells that hold no formula, before or after, got new inputs: what depends
    /// on them is worked out once.
    pub(crate) fn values_set(&mut self, sheets: &[Sheet], sheet: usize, ranges: &[crate::Range]) {
        if self.defer_recalc || self.mode == CalculationMode::Manual || ranges.is_empty() {
            return;
        }
        let areas: Vec<Area> = ranges
            .iter()
            .map(|range| Area {
                sheet,
                first: CellRef {
                    row: range.start_row,
                    col: range.start_col,
                },
                last: CellRef {
                    row: range.end_row,
                    col: range.end_col,
                },
            })
            .collect();
        let seeds: Vec<Place> = self.volatile.iter().copied().collect();
        let graph = self.affected_graph(&seeds, &areas);
        self.recalculate_graph(sheets, graph, None);
    }

    /// Invalidates and recalculates ONLY formulas referencing any of `changed_names` (or in
    /// `extra_places`) instead of rebuilding every formula in the workbook.
    pub(crate) fn defined_names_changed(
        &mut self,
        sheets: &[Sheet],
        changed_names: &[String],
        extra_places: &[Place],
    ) {
        self.name_cache.clear();
        if self.defer_recalc {
            return;
        }
        let mut places: Vec<Place> = extra_places.to_vec();
        for name in changed_names {
            if let Some(users) = self.name_users.get(name) {
                places.extend(users.iter().copied());
            }
        }
        if places.is_empty() {
            return;
        }
        usual_base::sort::sort(&mut places);
        places.dedup();
        if self.mode == CalculationMode::Manual {
            let mut scratch = ParseScratch::default();
            for &place in &places {
                if let Some(old) = self.cells.remove(&place) {
                    self.recalc.note_place(place);
                    let old_refs: Vec<Area> =
                        self.templates.get(old.template).references(place).collect();
                    for area in old_refs {
                        self.unindex_area(area, place);
                    }
                    for &area in old.dynamic_deps() {
                        self.unindex_area(area, place);
                    }
                    if let Some(extra) = old.extra.as_deref() {
                        for name in &extra.used_names {
                            if let Some(users) = self.name_users.get_mut(name) {
                                users.remove(&place);
                                if users.is_empty() {
                                    self.name_users.remove(name);
                                }
                            }
                        }
                    }
                    self.volatile.remove(&place);
                    self.subtotals.remove(&place);
                    self.anchors.remove(&place);
                    self.circular.remove(&place);
                }
                if let Some(input) = sheets[place.sheet].cells.get_formula(place.at) {
                    self.insert_with(place, input, sheets, &mut scratch);
                    self.recalc.note_place(place);
                }
            }
            let dirty = self.affected(&places, &[]);
            if !dirty.is_empty() {
                self.recalculate(sheets, dirty);
            }
            return;
        }
        self.batch_edit(sheets, &places, &[]);
    }

    pub(crate) fn sheets_changed(&mut self, sheets: &[Sheet]) {
        if !self.defer_recalc && !self.cells.is_empty() {
            self.rebuild(sheets);
        }
    }

    /// Rebuilds even from an empty formula index, as when pasting a sheet with formulas.
    pub(crate) fn rebuild(&mut self, sheets: &[Sheet]) {
        if self.defer_recalc {
            return;
        }
        self.rebuild_index(sheets, false);
        let all: FxHashSet<Place> = self.cells.keys().copied().collect();
        if all.is_empty() {
            return;
        }
        let changed = self.pass_early_cutoff(sheets, all, None);
        if !changed.is_empty() {
            let next = self.affected(&[], &changed);
            if !next.is_empty() {
                self.recalculate_scoped(sheets, next, None);
            }
        }
    }

    /// Renaming a table or header rewrites expressions in place. Keep the old
    /// values in Manual mode, since the inputs remain at the same coordinates.
    pub(crate) fn reindex(&mut self, sheets: &[Sheet]) {
        if self.defer_recalc {
            return;
        }
        if self.mode == CalculationMode::Manual {
            self.rebuild_index(sheets, true);
        } else {
            self.rebuild(sheets);
        }
    }

    fn rebuild_index(&mut self, sheets: &[Sheet], keep_cache: bool) {
        let mut recalc = std::mem::take(&mut self.recalc);
        recalc.mark_all();
        let circular = keep_cache.then(|| std::mem::take(&mut self.circular));
        let mut previous = if keep_cache {
            std::mem::take(&mut self.cells)
        } else {
            FxHashMap::default()
        };
        *self = Self {
            clock: self.clock,
            random: std::mem::take(&mut self.random),
            mode: self.mode,
            names: std::mem::take(&mut self.names),
            links: std::mem::take(&mut self.links),
            filtered: std::mem::take(&mut self.filtered),
            recalc,
            ..Self::default()
        };
        let mut scratch = ParseScratch::default();
        for (sheet, data) in sheets.iter().enumerate() {
            for (at, input) in data.cells.formulas_iter() {
                let place = Place { sheet, at };
                self.insert_with(place, input, sheets, &mut scratch);
                if let Some(old) = previous.remove(&place) {
                    self.keep_cached_value(place, old);
                    if circular
                        .as_ref()
                        .is_some_and(|cells| cells.contains(&place))
                    {
                        self.circular.insert(place);
                    }
                }
            }
        }
    }

    fn keep_cached_value(&mut self, place: Place, old: Computed) {
        let current = self.cells.get_mut(&place).expect("formula was inserted");
        current.value = old.value;
        if let Some(old_extra) = old.extra {
            let has_array = old_extra.array.is_some();
            if old_extra.array.is_some() || old_extra.spilled || old_extra.link.is_some() {
                let extra = current.extra_mut();
                extra.array = old_extra.array;
                extra.spilled = old_extra.spilled;
                extra.link = old_extra.link;
            }
            if has_array {
                self.anchors.insert(place);
            }
        }
    }

    pub(crate) fn renamed_inputs(
        &self,
        sheets: &[Sheet],
        old: &str,
        new: &str,
    ) -> Result<Vec<(Place, String)>, Error> {
        let mut changes = Vec::new();
        for (&place, computed) in &self.cells {
            if !self.templates.get(computed.template).has_sheet_qualifier() {
                continue;
            }
            let Some(input) = sheets[place.sheet].cells.get_formula(place.at) else {
                continue;
            };
            if let Some(rewritten) = super::names::renamed_qualifiers(input, sheets, old, new) {
                let len = rewritten.chars().count();
                if len > MAX_INPUT_LEN {
                    return Err(Error::InputTooLong { len });
                }
                changes.push((place, rewritten));
            }
        }
        Ok(changes)
    }

    /// The inputs of formulas that refer to a renamed table or column, rewritten to the new
    /// name. One that would grow past what a cell holds is left as it is.
    pub(crate) fn renamed_table_inputs(
        &self,
        sheets: &[Sheet],
        change: &Rename,
    ) -> Vec<(Place, String)> {
        let mut changes = Vec::new();
        for (&place, computed) in &self.cells {
            if !self.templates.get(computed.template).names_tables() {
                continue;
            }
            let Some(input) = sheets[place.sheet].cells.get_formula(place.at) else {
                continue;
            };
            let Some(tokens) = tokenize(input) else {
                continue;
            };
            let mut rewritten = String::new();
            let mut start = 0;
            for (i, token) in tokens.iter().enumerate() {
                let bare = token.kind == Kind::Word
                    && !tokens.get(i + 1).is_some_and(|t| t.kind == Kind::Open);
                if token.kind != Kind::Structured && !bare {
                    continue;
                }
                let own = || {
                    sheets[place.sheet]
                        .objects
                        .tables
                        .iter()
                        .find(|t| t.range.has(place.at))
                        .map(|t| t.name.as_str())
                };
                if let Some(text) = rewrite_token(&input[token.span.clone()], change, own) {
                    rewritten.push_str(&input[start..token.span.start]);
                    rewritten.push_str(&text);
                    start = token.span.end;
                }
            }
            if start != 0 {
                rewritten.push_str(&input[start..]);
                if rewritten.chars().count() <= MAX_INPUT_LEN {
                    changes.push((place, rewritten));
                }
            }
        }
        changes
    }

    pub(crate) fn has_subtotals(&self) -> bool {
        !self.subtotals.is_empty()
    }

    pub(crate) fn update_visibility(
        &mut self,
        sheets: &[Sheet],
        filtered: Vec<Vec<u32>>,
        layout_changed: bool,
    ) {
        if filtered == self.filtered && !layout_changed {
            return;
        }
        self.filtered = filtered;
        if self.mode != CalculationMode::Manual {
            let seeds: Vec<_> = self.subtotals.iter().copied().collect();
            let dirty = self.affected(&seeds, &[]);
            self.recalculate(sheets, dirty);
        }
    }

    /// A changed table can affect structured references and obstruct or free a spill.
    pub(crate) fn tables_changed(&mut self, sheets: &[Sheet]) {
        if self.defer_recalc || self.mode == CalculationMode::Manual {
            return;
        }
        let seeds: Vec<Place> = self
            .cells
            .iter()
            .filter(|(place, computed)| {
                self.templates.get(computed.template).names_tables() || self.anchors.contains(place)
            })
            .map(|(&place, _)| place)
            .collect();
        if !seeds.is_empty() {
            let dirty = self.affected(&seeds, &[]);
            self.recalculate(sheets, dirty);
        }
    }

    pub(crate) fn merges_changed(&mut self, sheets: &[Sheet], sheet: usize, range: Range) {
        if self.defer_recalc || self.mode == CalculationMode::Manual || self.anchors.is_empty() {
            return;
        }
        let seeds: Vec<_> = self
            .anchors
            .iter()
            .copied()
            .filter(|&anchor| {
                anchor.sheet == sheet
                    && self.cells[&anchor]
                        .footprint(anchor)
                        .is_some_and(|area| range_of(area).intersection(range).is_some())
            })
            .collect();
        if !seeds.is_empty() {
            let dirty = self.affected(&seeds, &[]);
            self.recalculate(sheets, dirty);
        }
    }

    fn insert(&mut self, place: Place, input: &str, sheets: &[Sheet]) {
        let mut scratch = ParseScratch::default();
        self.insert_with(place, input, sheets, &mut scratch);
    }

    fn insert_with(
        &mut self,
        place: Place,
        input: &str,
        sheets: &[Sheet],
        scratch: &mut ParseScratch,
    ) {
        let (template, used_names) = compile_into_pool(
            input,
            place,
            sheets,
            &self.names,
            scratch,
            Some(&mut self.name_cache),
            &mut self.templates,
        );
        self.insert_compiled(place, template, used_names);
    }

    fn insert_compiled(&mut self, place: Place, template: TemplateId, used_names: Vec<String>) {
        let formula = self.templates.get(template);
        if formula.is_subtotal() {
            self.subtotals.insert(place);
        }
        if formula.is_volatile() {
            self.volatile.insert(place);
        }
        let refs: Vec<Area> = formula.references(place).collect();
        for area in refs {
            self.index_area(area, place);
        }
        let extra = if used_names.is_empty() {
            None
        } else {
            for name in &used_names {
                self.name_users
                    .entry(name.clone())
                    .or_default()
                    .insert(place);
            }
            Some(Box::new(ComputedExtra {
                array: None,
                spilled: false,
                dynamic_deps: Vec::new(),
                link: None,
                used_names,
            }))
        };
        self.cells.insert(
            place,
            Computed {
                template,
                value: Value::Empty,
                extra,
            },
        );
    }

    fn index_area(&mut self, area: Area, place: Place) {
        if let Some(target) = area.single() {
            insert_point(&mut self.points, target, place);
        } else if is_small_point_area(area) {
            for row in area.first.row..=area.last.row {
                for col in area.first.col..=area.last.col {
                    insert_point(
                        &mut self.points,
                        Place {
                            sheet: area.sheet,
                            at: CellRef { row, col },
                        },
                        place,
                    );
                }
            }
        } else {
            self.ranges
                .entry(area.sheet)
                .or_default()
                .insert(area, place);
        }
    }

    fn unindex_area(&mut self, area: Area, place: Place) {
        if let Some(target) = area.single() {
            remove_point(&mut self.points, target, &place);
        } else if is_small_point_area(area) {
            for row in area.first.row..=area.last.row {
                for col in area.first.col..=area.last.col {
                    remove_point(
                        &mut self.points,
                        Place {
                            sheet: area.sheet,
                            at: CellRef { row, col },
                        },
                        &place,
                    );
                }
            }
        } else if let Some(index) = self.ranges.get_mut(&area.sheet) {
            index.remove(area, place);
            if index.is_empty() {
                self.ranges.remove(&area.sheet);
            }
        }
    }

    /// Dirty formulas reachable from `seeds` and `areas`, plus direct seeds and whether any
    /// multi-cell range bucket fired (enabling sound Kahn topological early-cutoff when false).
    fn affected_graph(&self, seeds: &[Place], areas: &[Area]) -> DirtyGraph {
        let mut dirty = FxHashSet::default();
        let mut direct = FxHashSet::default();
        let mut pending: Vec<Place> = Vec::with_capacity(seeds.len() + areas.len() * 2);
        for &seed in seeds {
            if self.cells.contains_key(&seed) {
                direct.insert(seed);
                pending.push(seed);
            }
        }
        let has_ranges = !self.ranges.is_empty();
        let mut any_range_hit = false;
        let mut tracker = RangeTracker::new(&self.ranges);
        for &area in areas {
            let before_direct = pending.len();
            if let Some(target) = area.single() {
                if let Some(dependents) = self.points.get(&target) {
                    dependents.push_to(&mut pending);
                }
            } else {
                let area_cells = u64::from(area.rows()) * u64::from(area.cols());
                if area_cells <= self.points.len() as u64 {
                    for row in area.first.row..=area.last.row {
                        for col in area.first.col..=area.last.col {
                            let target = Place {
                                sheet: area.sheet,
                                at: CellRef { row, col },
                            };
                            if let Some(dependents) = self.points.get(&target) {
                                dependents.push_to(&mut pending);
                            }
                        }
                    }
                } else {
                    for (&target, dependents) in &self.points {
                        if target.sheet == area.sheet && area.contains(target.at) {
                            dependents.push_to(&mut pending);
                        }
                    }
                }
            }
            if has_ranges {
                let before_range = pending.len();
                tracker.hit_area(area, &mut pending);
                if pending.len() > before_range {
                    any_range_hit = true;
                }
            }
            if !self.anchors.is_empty() {
                pending.extend(self.anchors.iter().filter(|&&anchor| {
                    anchor.sheet == area.sheet
                        && self.cells[&anchor]
                            .footprint(anchor)
                            .is_some_and(|f| f.intersects(area) && f.first != area.first)
                }));
            }
            for &p in &pending[before_direct..] {
                if self.cells.contains_key(&p) {
                    direct.insert(p);
                }
            }
        }
        // Potential references (including untaken IF branches) only invalidate the cache.
        // Which references are actually read, and the presence of cycles, are decided by evaluation.
        while let Some(source) = pending.pop() {
            if !self.cells.contains_key(&source) || !dirty.insert(source) {
                continue;
            }
            if let Some(dependents) = self.points.get(&source) {
                dependents.push_to(&mut pending);
            }
            if has_ranges {
                let before_range = pending.len();
                tracker.hit_cell(source, &mut pending);
                if pending.len() > before_range {
                    any_range_hit = true;
                }
            }
        }
        DirtyGraph {
            dirty,
            direct,
            any_range_hit,
        }
    }

    /// The formulas to work out again: `seeds` and what depends on them, and what depends on
    /// any cell of `areas`, including arrays that would spill over them.
    fn affected(&self, seeds: &[Place], areas: &[Area]) -> FxHashSet<Place> {
        self.affected_graph(seeds, areas).dirty
    }

    pub(crate) fn calculate(&mut self, sheets: &[Sheet], scope: Option<usize>) {
        let cells: FxHashSet<Place> = self
            .cells
            .keys()
            .copied()
            .filter(|place| scope.is_none_or(|sheet| place.sheet == sheet))
            .collect();
        self.recalculate_scoped(sheets, cells, scope);
    }

    fn recalculate(&mut self, sheets: &[Sheet], dirty: FxHashSet<Place>) {
        self.recalculate_scoped(sheets, dirty, None);
    }

    fn recalculate_graph(&mut self, sheets: &[Sheet], graph: DirtyGraph, scope: Option<usize>) {
        if graph.dirty.is_empty() {
            return;
        }
        let changed = if !graph.any_range_hit && graph.dirty.len() > 1 {
            self.pass_early_cutoff(sheets, graph.dirty, Some(graph.direct))
        } else {
            self.pass(sheets, graph.dirty)
        };
        if changed.is_empty() {
            return;
        }
        let mut next = self.affected_graph(&[], &changed);
        if let Some(sheet) = scope {
            next.dirty.retain(|place| place.sheet == sheet);
            next.direct.retain(|place| place.sheet == sheet);
        }
        if !next.dirty.is_empty() {
            self.recalculate_scoped(sheets, next.dirty, scope);
        }
    }

    fn recalculate_scoped(
        &mut self,
        sheets: &[Sheet],
        mut dirty: FxHashSet<Place>,
        scope: Option<usize>,
    ) {
        for _ in 0..MAX_PASSES {
            let changed = self.pass(sheets, dirty);
            if changed.is_empty() {
                return;
            }
            dirty = self.affected(&[], &changed);
            if let Some(sheet) = scope {
                dirty.retain(|place| place.sheet == sheet);
            }
            if dirty.is_empty() {
                return;
            }
        }
    }

    /// The clock's time as a serial number, local time; day 0 without a clock.
    pub(crate) fn now(&self) -> f64 {
        self.clock.map_or(0.0, Clock::serial)
    }

    /// The clock's year, local time: what a date typed without one is in.
    pub(crate) fn this_year(&self) -> i32 {
        crate::numfmt::date_of(self.now()).0
    }

    /// What random numbers start from: the latest change's ID (and the edits without one since),
    /// never the clock or how often formulas were worked out. Each formula's numbers then
    /// start from its place too.
    fn seed(&self) -> u64 {
        self.random.seed
    }

    /// The value of a formula kept in no cell, as if it were at `place`, from the cells' current
    /// values. Every kept formula is worked out already, so it waits for none.
    pub(super) fn evaluate_alone(
        &self,
        sheets: &[Sheet],
        place: Place,
        formula: &Formula,
    ) -> Value {
        self.evaluate_alone_with_overrides(sheets, place, formula, None, None)
    }

    pub(super) fn evaluate_alone_with_overrides(
        &self,
        sheets: &[Sheet],
        place: Place,
        formula: &Formula,
        overrides: Option<&usual_base::FxHashMap<Place, Value>>,
        override_formula: Option<(Place, Option<&str>)>,
    ) -> Value {
        match self.answer_alone_with_overrides(
            sheets,
            place,
            formula,
            false,
            &self.filtered,
            overrides,
            override_formula,
            false,
        ) {
            Answer::Value(value) => value,
            Answer::Array(array) => array.values[0].clone(),
        }
    }

    /// Every value a formula gives, row by row: one, or an array's (a range's) all.
    pub(super) fn evaluate_alone_values(
        &self,
        sheets: &[Sheet],
        place: Place,
        formula: &Formula,
        filtered: Option<&[Vec<u32>]>,
    ) -> Vec<Value> {
        self.evaluate_alone_values_with_overrides(sheets, place, formula, filtered, None, None)
    }

    pub(super) fn evaluate_alone_values_with_overrides(
        &self,
        sheets: &[Sheet],
        place: Place,
        formula: &Formula,
        filtered: Option<&[Vec<u32>]>,
        overrides: Option<&usual_base::FxHashMap<Place, Value>>,
        override_formula: Option<(Place, Option<&str>)>,
    ) -> Vec<Value> {
        match self.answer_alone_with_overrides(
            sheets,
            place,
            formula,
            true,
            filtered.unwrap_or(&self.filtered),
            overrides,
            override_formula,
            false,
        ) {
            Answer::Value(value) => vec![value],
            Answer::Array(array) => array.values.clone(),
        }
    }

    /// Previews the value of a proposed single-cell edit at `place` and any downstream
    /// dependent formulas without cloning `Workbook`.
    pub(crate) fn preview_cell_overrides(
        &self,
        sheets: &[Sheet],
        place: Place,
        entry: &str,
    ) -> (Value, usual_base::FxHashMap<Place, Value>) {
        let mut overrides = usual_base::FxHashMap::default();
        let override_formula = if entry.starts_with('=') {
            (place, Some(entry))
        } else {
            (place, None)
        };
        let proposed = if entry.starts_with('=') {
            let formula = super::names::compile(entry, place, sheets, &self.names);
            match self.answer_alone_with_overrides(
                sheets,
                place,
                &formula,
                false,
                &self.filtered,
                None,
                Some(override_formula),
                true,
            ) {
                Answer::Value(v) => v,
                Answer::Array(a) => a.values[0].clone(),
            }
        } else if entry.trim().is_empty() {
            Value::Empty
        } else {
            Value::parse(entry).unwrap_or(Value::Empty)
        };
        overrides.insert(place, proposed.clone());

        if self.mode != CalculationMode::Manual {
            let edited = Area {
                sheet: place.sheet,
                first: place.at,
                last: place.at,
            };
            let mut dirty = self.affected(&[place], &[edited]);
            dirty.remove(&place);
            if !dirty.is_empty() {
                let (now, this_year, seed) = (self.now(), self.this_year(), self.seed());
                let mut walk = Walk::default();
                let reads = Reads::default();
                while let Some(&root) = dirty.iter().next() {
                    dirty.remove(&root);
                    walk.enter(root, self.templates.get(self.cells[&root].template), seed);
                    loop {
                        let Walk { frames, open, .. } = &mut walk;
                        let Some(frame) = frames.last_mut() else {
                            break;
                        };
                        let book = Book {
                            sheets,
                            cells: &self.cells,
                            anchors: &self.anchors,
                            subtotals: &self.subtotals,
                            filtered: &self.filtered,
                            pending: &dirty,
                            open,
                            reads: &reads,
                            links: &self.links,
                            overrides: Some(&overrides),
                            override_formula: Some(override_formula),
                            now,
                            this_year,
                        };
                        match frame
                            .eval
                            .run(self.templates.get(self.cells[&frame.place].template), &book)
                        {
                            Step::Read(source) => {
                                if let Some(&index) = open.get(&source) {
                                    frame.reaches(index);
                                    frame.eval.cycle(source);
                                } else if dirty.remove(&source) {
                                    walk.enter(
                                        source,
                                        self.templates.get(self.cells[&source].template),
                                        seed,
                                    );
                                }
                            }
                            Step::Done(answer) => {
                                let p = frame.place;
                                let cyclic = walk.finish();
                                let val = if cyclic {
                                    Value::Number(0.0)
                                } else {
                                    match answer {
                                        Answer::Value(v) => v,
                                        Answer::Array(a) => a.values[0].clone(),
                                    }
                                };
                                overrides.insert(p, val);
                            }
                        }
                    }
                }
            }
        }
        (proposed, overrides)
    }

    #[allow(clippy::too_many_arguments)]
    fn answer_alone_with_overrides(
        &self,
        sheets: &[Sheet],
        place: Place,
        formula: &Formula,
        values: bool,
        filtered: &[Vec<u32>],
        overrides: Option<&usual_base::FxHashMap<Place, Value>>,
        override_formula: Option<(Place, Option<&str>)>,
        mark_self_open: bool,
    ) -> Answer {
        let pending = FxHashSet::default();
        let mut open = FxHashMap::default();
        if mark_self_open {
            open.insert(place, 0);
        }
        let reads = Reads::default();
        let book = Book {
            sheets,
            cells: &self.cells,
            anchors: &self.anchors,
            subtotals: &self.subtotals,
            filtered,
            pending: &pending,
            open: &open,
            reads: &reads,
            links: &self.links,
            overrides,
            override_formula,
            now: self.now(),
            this_year: self.this_year(),
        };
        let mut evaluation = if values {
            Evaluation::of_values(formula, place, self.seed())
        } else {
            Evaluation::new(formula, place, self.seed())
        };
        let mut hit_self = false;
        loop {
            match evaluation.run(formula, &book) {
                Step::Read(source) => {
                    if mark_self_open && source == place {
                        hit_self = true;
                    }
                    evaluation.cycle(source);
                }
                Step::Done(answer) => {
                    return if hit_self {
                        Answer::Value(Value::Number(0.0))
                    } else {
                        answer
                    };
                }
            }
        }
    }

    /// Topological early-cutoff pass: evaluates DAG nodes in dependency order reusing a single
    /// `Evaluation` (preventing deep DFS stack growth on long chains). When `needs_eval` is
    /// `Some`, skips downstream nodes whose inputs did not change. Falls back to Tarjan `Walk`
    /// only for cycles or dynamic/range reads into unfinished nodes.
    #[allow(clippy::too_many_lines)]
    fn pass_early_cutoff(
        &mut self,
        sheets: &[Sheet],
        mut remaining: FxHashSet<Place>,
        mut needs_eval: Option<FxHashSet<Place>>,
    ) -> Vec<Area> {
        let mut changed = Vec::new();
        let (now, this_year, seed) = (self.now(), self.this_year(), self.seed());
        if !self.volatile.is_empty() && remaining.iter().any(|p| self.volatile.contains(p)) {
            self.volatile_day = Some(now.floor());
        }

        // Build induced DAG adjacency & in-degrees over `remaining`.
        let mut in_degree: FxHashMap<Place, u32> = FxHashMap::default();
        in_degree.reserve(remaining.len());
        for &p in &remaining {
            in_degree.insert(p, 0);
        }
        let mut out_edges: FxHashMap<Place, Vec<Place>> = FxHashMap::default();
        let mut scratch_deps = Vec::new();
        for &u in &remaining {
            if let Some(dependents) = self.points.get(&u) {
                scratch_deps.clear();
                dependents.push_to(&mut scratch_deps);
                for &v in &scratch_deps {
                    if let Some(deg) = in_degree.get_mut(&v) {
                        *deg += 1;
                        out_edges.entry(u).or_default().push(v);
                    }
                }
            }
        }

        let mut ready: Vec<Place> = in_degree
            .iter()
            .filter_map(|(&p, &deg)| (deg == 0).then_some(p))
            .collect();
        let empty_open: FxHashMap<Place, usize> = FxHashMap::default();
        let area_reads = Reads::default();
        let mut reusable_eval: Option<Evaluation> = None;

        while let Some(u) = ready.pop() {
            remaining.remove(&u);
            let template = self.templates.get(self.cells[&u].template);
            let dynamic = template.computes_references();
            let must_eval = needs_eval.as_ref().is_none_or(|set| set.contains(&u))
                || dynamic
                || self.volatile.contains(&u)
                || self.circular.contains(&u)
                || self.anchors.contains(&u);

            let mut propagated = false;
            if must_eval {
                let eval = match &mut reusable_eval {
                    Some(e) => {
                        e.reset(template, u, seed);
                        e
                    }
                    None => reusable_eval.insert(Evaluation::new(template, u, seed)),
                };
                let book = Book {
                    sheets,
                    cells: &self.cells,
                    anchors: &self.anchors,
                    subtotals: &self.subtotals,
                    filtered: &self.filtered,
                    pending: &remaining,
                    open: &empty_open,
                    reads: &area_reads,
                    links: &self.links,
                    overrides: None,
                    override_formula: None,
                    now,
                    this_year,
                };
                match eval.run(template, &book) {
                    Step::Read(_) => {
                        remaining.insert(u);
                        continue;
                    }
                    Step::Done(answer) => {
                        let read = if dynamic {
                            eval.read_areas().to_vec()
                        } else {
                            Vec::new()
                        };
                        let link = eval.link().map(str::to_owned);
                        let was_circular = !self.circular.is_empty() && self.circular.remove(&u);
                        let (val_changed, spill_area) =
                            self.store(sheets, u, answer, dynamic, read, link);
                        if let Some(region) = spill_area {
                            changed.push(region);
                        }
                        propagated = val_changed || was_circular;
                    }
                }
            }

            if let Some(deps) = out_edges.get(&u) {
                for &v in deps {
                    if propagated && let Some(set) = needs_eval.as_mut() {
                        set.insert(v);
                    }
                    if let Some(deg) = in_degree.get_mut(&v) {
                        *deg -= 1;
                        if *deg == 0 {
                            ready.push(v);
                        }
                    }
                }
            }
        }

        // Any leftover nodes belong to cycles or had dynamic reads into unfinished nodes.
        if !remaining.is_empty() {
            changed.extend(self.pass(sheets, remaining));
        }
        changed
    }

    /// Works out the dirty formulas. Gives the regions whose spilled values changed.
    fn pass(&mut self, sheets: &[Sheet], mut dirty: FxHashSet<Place>) -> Vec<Area> {
        let mut changed = Vec::new();
        let (now, this_year, seed) = (self.now(), self.this_year(), self.seed());
        if !self.volatile.is_empty() && dirty.iter().any(|place| self.volatile.contains(place)) {
            self.volatile_day = Some(now.floor());
        }
        let mut walk = Walk::default();
        let reads = Reads::default();
        while let Some(&root) = dirty.iter().next() {
            dirty.remove(&root);
            walk.enter(root, self.templates.get(self.cells[&root].template), seed);
            loop {
                let Walk { frames, open, .. } = &mut walk;
                let Some(frame) = frames.last_mut() else {
                    break;
                };
                let book = Book {
                    sheets,
                    cells: &self.cells,
                    anchors: &self.anchors,
                    subtotals: &self.subtotals,
                    filtered: &self.filtered,
                    pending: &dirty,
                    open,
                    reads: &reads,
                    links: &self.links,
                    overrides: None,
                    override_formula: None,
                    now,
                    this_year,
                };
                match frame
                    .eval
                    .run(self.templates.get(self.cells[&frame.place].template), &book)
                {
                    Step::Read(source) => {
                        if let Some(&index) = open.get(&source) {
                            frame.reaches(index);
                            frame.eval.cycle(source);
                        } else if dirty.remove(&source) {
                            walk.enter(
                                source,
                                self.templates.get(self.cells[&source].template),
                                seed,
                            );
                        }
                    }
                    Step::Done(answer) => {
                        let place = frame.place;
                        let dynamic = self
                            .templates
                            .get(self.cells[&place].template)
                            .computes_references();
                        let read = if dynamic {
                            frame.eval.read_areas().to_vec()
                        } else {
                            Vec::new()
                        };
                        let link = frame.eval.link().map(str::to_owned);
                        let cyclic = walk.finish();
                        let (answer, link) = if cyclic {
                            self.circular.insert(place);
                            (Answer::Value(Value::Number(0.0)), None)
                        } else {
                            if !self.circular.is_empty() {
                                self.circular.remove(&place);
                            }
                            (answer, link)
                        };
                        let (_, spill_area) =
                            self.store(sheets, place, answer, dynamic, read, link);
                        if let Some(region) = spill_area {
                            changed.push(region);
                        }
                    }
                }
            }
        }
        changed
    }

    fn update_dynamic_deps(&mut self, place: Place, mut read: Vec<Area>) {
        let computed = &self.cells[&place];
        usual_base::sort::sort(&mut read);
        read.dedup();
        // Exclude areas already covered identically by the formula's static references.
        let static_refs: Vec<Area> = self
            .templates
            .get(computed.template)
            .references(place)
            .collect();
        read.retain(|area| !static_refs.contains(area));
        if read.as_slice() == computed.dynamic_deps() {
            return;
        }
        let old_dynamic = computed.dynamic_deps().to_vec();
        for area in old_dynamic {
            self.unindex_area(area, place);
        }
        // Re-index static references in case an old dynamic area overlapped a static one.
        for area in static_refs {
            self.index_area(area, place);
        }
        for &area in &read {
            self.index_area(area, place);
        }
        let computed = self.cells.get_mut(&place).expect("evaluated formula");
        if read.is_empty() {
            if let Some(extra) = computed.extra.as_deref_mut() {
                extra.dynamic_deps.clear();
            }
            computed.compact_extra();
        } else {
            computed.extra_mut().dynamic_deps = read;
        }
    }

    /// Keeps a formula's answer. Returns `(value_or_link_or_spill_changed, changed_spill_area)`.
    fn store(
        &mut self,
        sheets: &[Sheet],
        place: Place,
        answer: Answer,
        dynamic: bool,
        read: Vec<Area>,
        link: Option<String>,
    ) -> (bool, Option<Area>) {
        if dynamic {
            self.update_dynamic_deps(place, read);
        }
        let (value, array) = match answer {
            Answer::Value(value) => (value, None),
            Answer::Array(array) => (array.values[0].clone(), Some(array)),
        };
        if array.is_none() {
            let computed = self.cells.get_mut(&place).expect("evaluated formula");
            if computed.array().is_none() {
                let next_value = if self
                    .templates
                    .get(computed.template)
                    .needs_imported_result(&value)
                {
                    sheets[place.sheet]
                        .cached
                        .get(&place.at)
                        .cloned()
                        .unwrap_or(value)
                } else {
                    value
                };
                let link_changed = computed.link() != link.as_deref();
                let changed = !same_value(&computed.value, &next_value) || link_changed;
                computed.value = next_value;
                if link_changed {
                    if link.is_some() {
                        computed.extra_mut().link = link;
                    } else if let Some(extra) = computed.extra.as_deref_mut() {
                        extra.link = None;
                        computed.compact_extra();
                    }
                }
                if changed {
                    self.recalc.note_place(place);
                }
                return (changed, None);
            }
        }
        let spilled = array
            .as_ref()
            .is_some_and(|array| self.can_spill(sheets, place, array));
        let value = if array.is_some() && !spilled {
            Value::Error(FormulaError::Spill)
        } else {
            value
        };
        let computed = self.cells.get_mut(&place).expect("evaluated formula");
        let before = computed
            .footprint(place)
            .filter(|_| computed.spilled())
            .zip(computed.array().cloned());
        let val_changed =
            !same_value(&computed.value, &value) || computed.link() != link.as_deref();
        computed.value = value;
        let has_array = array.is_some();
        if has_array || spilled || link.is_some() || computed.extra.is_some() {
            let extra = computed.extra_mut();
            extra.link = link;
            extra.array = array;
            extra.spilled = spilled;
            computed.compact_extra();
        }
        let after = computed
            .footprint(place)
            .filter(|_| computed.spilled())
            .zip(computed.array().cloned());
        if has_array {
            self.anchors.insert(place);
        } else {
            self.anchors.remove(&place);
        }
        if val_changed {
            self.recalc.note_place(place);
        }
        if before == after {
            return (val_changed, None);
        }
        let region = match (before, after) {
            (Some((a, _)), Some((b, _))) => Area {
                sheet: place.sheet,
                first: place.at,
                last: CellRef {
                    row: a.last.row.max(b.last.row),
                    col: a.last.col.max(b.last.col),
                },
            },
            (Some((a, _)), None) | (None, Some((a, _))) => a,
            (None, None) => return (val_changed, None),
        };
        self.recalc.note_spill(region);
        (true, Some(region))
    }

    /// Whether an array at `anchor` has room to spill.
    fn can_spill(&self, sheets: &[Sheet], anchor: Place, array: &Array) -> bool {
        let fits = |start: u32, len: usize, max: u32| {
            u32::try_from(len).is_ok_and(|len| u64::from(start) + u64::from(len) <= u64::from(max))
        };
        if !fits(anchor.at.row, array.rows, MAX_ROWS) || !fits(anchor.at.col, array.cols, MAX_COLS)
        {
            return false;
        }
        let region = footprint(anchor, array);
        let sheet = &sheets[anchor.sheet];
        let range = range_of(region);
        if sheet
            .merges
            .iter()
            .chain(sheet.objects.tables.iter().map(|table| &table.range))
            .any(|other| range.intersection(*other).is_some())
        {
            return false;
        }
        let inputs = sheet.cells.range(range).any(|(at, _)| at != anchor.at);
        if inputs {
            return false;
        }
        !self.anchors.iter().any(|&other| {
            other != anchor
                && other.sheet == anchor.sheet
                && self.cells[&other].spilled()
                && self.cells[&other]
                    .footprint(other)
                    .is_some_and(|f| f.intersects(region))
        })
    }
}

struct Frame {
    place: Place,
    index: usize,
    earliest: Option<usize>,
    eval: Evaluation,
}

impl Frame {
    fn reaches(&mut self, index: usize) {
        if index <= self.index {
            self.earliest = Some(self.earliest.map_or(index, |earliest| earliest.min(index)));
        }
    }
}

/// Iterative depth-first evaluation over the references actually read. Tarjan's open
/// component stack also keeps finished cells whose loop goes through an unfinished
/// ancestor: a later reference to one of those can add another cell to the same loop.
struct DirtyGraph {
    dirty: FxHashSet<Place>,
    direct: FxHashSet<Place>,
    any_range_hit: bool,
}

#[derive(Default)]
struct Walk {
    frames: Vec<Frame>,
    pool: Vec<Evaluation>,
    open: FxHashMap<Place, usize>,
    component: Vec<Place>,
    next_index: usize,
}

impl Walk {
    fn enter(&mut self, place: Place, formula: &Formula, seed: u64) {
        let index = self.next_index;
        self.next_index += 1;
        self.open.insert(place, index);
        self.component.push(place);
        let eval = if let Some(mut recycled) = self.pool.pop() {
            recycled.reset(formula, place, seed);
            recycled
        } else {
            Evaluation::new(formula, place, seed)
        };
        self.frames.push(Frame {
            place,
            index,
            earliest: None,
            eval,
        });
    }

    /// Ends the top frame. True when its cell is in a loop.
    fn finish(&mut self) -> bool {
        let frame = self.frames.pop().expect("evaluated frame");
        let ancestor = frame.earliest.filter(|&index| index < frame.index);
        if ancestor.is_none() {
            while let Some(place) = self.component.pop() {
                self.open.remove(&place);
                if place == frame.place {
                    break;
                }
            }
        }
        if let Some(parent) = self.frames.last_mut()
            && let Some(index) = ancestor
        {
            parent.reaches(index);
        }
        let cyclic = frame.earliest.is_some();
        self.pool.push(frame.eval);
        cyclic
    }
}

impl Formula {
    fn references(&self, place: Place) -> impl Iterator<Item = Area> + '_ {
        self.nodes.iter().filter_map(move |node| match node {
            Expr::Reference(rel) => Some(rel.resolve(place)),
            _ => None,
        })
    }
}

#[cfg(test)]
mod tests {
    use crate::{Op, Value, Workbook};

    #[test]
    fn template_pool_deduplicates_dragged_formulas_and_early_cutoff_diamond() {
        let mut book = Workbook::new();
        let mut ops = Vec::new();
        ops.push(Op::SetCell {
            sheet: "sheet-1".into(),
            row: 0,
            col: 0,
            input: "1".into(),
        });
        for r in 1..=200 {
            ops.push(Op::SetCell {
                sheet: "sheet-1".into(),
                row: r,
                col: 0,
                input: format!("=A{r}+1"),
            });
        }
        book.apply_ops_with_reverse(ops).unwrap();
        assert_eq!(book.formulas.templates.templates.len(), 1);
        assert_eq!(
            book.cell("sheet-1", 200, 0).unwrap().unwrap().value,
            Value::Number(201.0)
        );

        // Diamond with early cutoff on left branch (B1 = IF(A1>0, 10, 0) stays 10)
        // and change on right branch (C1 = A1*2 changes 2 -> 4).
        book.apply_ops_with_reverse(vec![
            Op::SetCell {
                sheet: "sheet-1".into(),
                row: 0,
                col: 1,
                input: "=IF(A1>0,10,0)".into(),
            },
            Op::SetCell {
                sheet: "sheet-1".into(),
                row: 1,
                col: 1,
                input: "=B1*3".into(),
            },
            Op::SetCell {
                sheet: "sheet-1".into(),
                row: 0,
                col: 2,
                input: "=A1*2".into(),
            },
            Op::SetCell {
                sheet: "sheet-1".into(),
                row: 1,
                col: 2,
                input: "=B2+C1".into(),
            },
        ])
        .unwrap();
        assert_eq!(
            book.cell("sheet-1", 1, 2).unwrap().unwrap().value,
            Value::Number(32.0)
        );

        book.apply_with_reverse(Op::SetCell {
            sheet: "sheet-1".into(),
            row: 0,
            col: 0,
            input: "5".into(),
        })
        .unwrap();
        assert_eq!(
            book.cell("sheet-1", 1, 1).unwrap().unwrap().value,
            Value::Number(30.0)
        );
        assert_eq!(
            book.cell("sheet-1", 1, 2).unwrap().unwrap().value,
            Value::Number(40.0)
        );
        assert_eq!(
            book.cell("sheet-1", 200, 0).unwrap().unwrap().value,
            Value::Number(205.0)
        );
    }
}
