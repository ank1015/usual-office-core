//! Per-workbook interned style table (`StyleId(u32)`).
//!
//! Unique [`CellFormat`] values are deduplicated once per workbook in an append-only
//! [`StyleTable`], so [`crate::range::Regions<StyleId>`] stores 4 bytes per formatted region
//! instead of ~400-byte 27-field `CellFormat` structs.

use std::hash::{Hash, Hasher};
use std::sync::Arc;

use usual_base::FxHashMap;

use crate::range::{Region, Regions};
use crate::{Border, CellFormat, GradientFill, GradientStop, Rotation};

/// Interned identifier for a unique non-empty [`CellFormat`] in a workbook's [`StyleTable`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) struct StyleId(pub(crate) u32);

#[derive(Debug, Clone)]
struct StyleKey(Arc<CellFormat>);

#[inline]
fn eq_opt_f64(a: Option<f64>, b: Option<f64>) -> bool {
    match (a, b) {
        (Some(x), Some(y)) => x.to_bits() == y.to_bits(),
        (None, None) => true,
        _ => false,
    }
}

#[inline]
fn hash_opt_f64<H: Hasher>(v: Option<f64>, state: &mut H) {
    v.map(f64::to_bits).hash(state);
}

#[inline]
fn eq_rotation(a: Option<Rotation>, b: Option<Rotation>) -> bool {
    match (a, b) {
        (Some(Rotation::Degrees(x)), Some(Rotation::Degrees(y))) => x.to_bits() == y.to_bits(),
        (Some(Rotation::Stacked(x)), Some(Rotation::Stacked(y))) => x == y,
        (None, None) => true,
        _ => false,
    }
}

#[inline]
fn hash_rotation<H: Hasher>(v: Option<Rotation>, state: &mut H) {
    match v {
        None => 0u8.hash(state),
        Some(Rotation::Degrees(d)) => {
            1u8.hash(state);
            d.to_bits().hash(state);
        }
        Some(Rotation::Stacked(s)) => {
            2u8.hash(state);
            s.hash(state);
        }
    }
}

#[inline]
fn eq_stop(a: &GradientStop, b: &GradientStop) -> bool {
    a.position.to_bits() == b.position.to_bits() && a.color == b.color
}

#[inline]
fn eq_gradient(a: Option<&GradientFill>, b: Option<&GradientFill>) -> bool {
    match (a, b) {
        (Some(x), Some(y)) => {
            x.kind == y.kind
                && x.degree.to_bits() == y.degree.to_bits()
                && x.left.to_bits() == y.left.to_bits()
                && x.right.to_bits() == y.right.to_bits()
                && x.top.to_bits() == y.top.to_bits()
                && x.bottom.to_bits() == y.bottom.to_bits()
                && x.stops.len() == y.stops.len()
                && x.stops.iter().zip(&y.stops).all(|(sa, sb)| eq_stop(sa, sb))
        }
        (None, None) => true,
        _ => false,
    }
}

#[inline]
fn hash_gradient<H: Hasher>(v: Option<&GradientFill>, state: &mut H) {
    match v {
        None => 0u8.hash(state),
        Some(g) => {
            1u8.hash(state);
            g.kind.hash(state);
            g.degree.to_bits().hash(state);
            g.left.to_bits().hash(state);
            g.right.to_bits().hash(state);
            g.top.to_bits().hash(state);
            g.bottom.to_bits().hash(state);
            g.stops.len().hash(state);
            for s in &g.stops {
                s.position.to_bits().hash(state);
                s.color.hash(state);
            }
        }
    }
}

#[inline]
fn hash_border<H: Hasher>(b: Option<&Border>, state: &mut H) {
    match b {
        None => 0u8.hash(state),
        Some(b) => {
            1u8.hash(state);
            (b.style as u8).hash(state);
            b.color.hash(state);
        }
    }
}

impl PartialEq for StyleKey {
    fn eq(&self, other: &Self) -> bool {
        if Arc::ptr_eq(&self.0, &other.0) {
            return true;
        }
        let a = &*self.0;
        let b = &*other.0;
        a.number_format == b.number_format
            && a.font_family == b.font_family
            && a.font_family_class == b.font_family_class
            && eq_opt_f64(a.font_size, b.font_size)
            && a.font_outline == b.font_outline
            && a.font_shadow == b.font_shadow
            && a.bold == b.bold
            && a.italic == b.italic
            && a.strikethrough == b.strikethrough
            && a.underline == b.underline
            && a.double_underline == b.double_underline
            && a.baseline == b.baseline
            && a.indent == b.indent
            && a.checkbox == b.checkbox
            && a.locked == b.locked
            && a.hidden == b.hidden
            && a.text_color == b.text_color
            && a.fill_color == b.fill_color
            && a.fill_pattern == b.fill_pattern
            && eq_gradient(a.fill_gradient.as_ref(), b.fill_gradient.as_ref())
            && a.accounting_underline == b.accounting_underline
            && a.horizontal_align == b.horizontal_align
            && a.vertical_align == b.vertical_align
            && a.wrap == b.wrap
            && eq_rotation(a.rotation, b.rotation)
            && a.diagonal_up == b.diagonal_up
            && a.diagonal_down == b.diagonal_down
    }
}

impl Eq for StyleKey {}

impl Hash for StyleKey {
    fn hash<H: Hasher>(&self, state: &mut H) {
        let f = &*self.0;
        f.number_format.hash(state);
        f.font_family.hash(state);
        f.font_family_class.hash(state);
        hash_opt_f64(f.font_size, state);
        f.font_outline.hash(state);
        f.font_shadow.hash(state);
        f.bold.hash(state);
        f.italic.hash(state);
        f.strikethrough.hash(state);
        f.underline.hash(state);
        f.double_underline.hash(state);
        f.baseline.hash(state);
        f.indent.hash(state);
        f.checkbox.hash(state);
        f.locked.hash(state);
        f.hidden.hash(state);
        f.text_color.hash(state);
        f.fill_color.hash(state);
        f.fill_pattern.hash(state);
        hash_gradient(f.fill_gradient.as_ref(), state);
        f.accounting_underline.hash(state);
        f.horizontal_align.hash(state);
        f.vertical_align.hash(state);
        f.wrap.hash(state);
        hash_rotation(f.rotation, state);
        hash_border(f.diagonal_up.as_ref(), state);
        hash_border(f.diagonal_down.as_ref(), state);
    }
}

/// Append-only deduplicated table of unique [`CellFormat`] values for a workbook.
#[derive(Debug, Clone, Default)]
pub(crate) struct StyleTable {
    styles: Vec<Arc<CellFormat>>,
    index: FxHashMap<StyleKey, StyleId>,
}

impl StyleTable {
    pub(crate) fn intern(&mut self, format: CellFormat) -> StyleId {
        let key = StyleKey(Arc::new(format));
        if let Some(&id) = self.index.get(&key) {
            return id;
        }
        let id = StyleId(self.styles.len() as u32);
        self.styles.push(Arc::clone(&key.0));
        self.index.insert(key, id);
        id
    }

    pub(crate) fn intern_arc(&mut self, format: Arc<CellFormat>) -> StyleId {
        let key = StyleKey(format);
        if let Some(&id) = self.index.get(&key) {
            return id;
        }
        let id = StyleId(self.styles.len() as u32);
        self.styles.push(Arc::clone(&key.0));
        self.index.insert(key, id);
        id
    }

    #[inline]
    pub(crate) fn get(&self, id: StyleId) -> &CellFormat {
        &self.styles[id.0 as usize]
    }

    #[inline]
    pub(crate) fn get_arc(&self, id: StyleId) -> &Arc<CellFormat> {
        &self.styles[id.0 as usize]
    }

    #[inline]
    pub(crate) fn as_slice(&self) -> &[Arc<CellFormat>] {
        &self.styles
    }

    pub(crate) fn from_vec(raw: Vec<CellFormat>) -> Self {
        let len = raw.len();
        let mut styles = Vec::with_capacity(len);
        let mut index = FxHashMap::with_capacity_and_hasher(len, usual_base::FxBuildHasher);
        for (i, fmt) in raw.into_iter().enumerate() {
            let arc = Arc::new(fmt);
            let id = StyleId(i as u32);
            styles.push(Arc::clone(&arc));
            index.insert(StyleKey(arc), id);
        }
        Self { styles, index }
    }

    /// Compares two sheets' format regions semantically regardless of `StyleId` assignment order.
    pub(crate) fn eq_regions(
        a: &Regions<StyleId>,
        styles_a: &Self,
        b: &Regions<StyleId>,
        styles_b: &Self,
    ) -> bool {
        if a.len() != b.len() {
            return false;
        }
        a.iter().zip(b.iter()).all(|(ra, rb)| {
            ra.range == rb.range && styles_a.get(ra.value) == styles_b.get(rb.value)
        })
    }

    /// Re-interns a sheet's `Regions<StyleId>` from `source` table into `self`.
    pub(crate) fn import_regions(&mut self, regions: &mut Regions<StyleId>, source: &Self) {
        let remapped: Vec<Region<StyleId>> = regions
            .iter()
            .map(|r| Region {
                range: r.range,
                value: self.intern_arc(Arc::clone(source.get_arc(r.value))),
            })
            .collect();
        regions.replace_sorted(remapped);
    }
}
