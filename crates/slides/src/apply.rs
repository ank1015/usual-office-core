//! Applying a batch (README, "Operations"; SLIDES-AGENT-002 to -005): every operation or none,
//! the revisions of what changed, change records, and the reverse.
//!
//! The reverse is worked out from what the batch changed, not from each operation: it puts back
//! the slides, masters (or individual modified layouts), themes and deck parts that changed, as
//! they were. So every batch is reversed exactly, whichever operations it holds, and
//! `verify-reverse` checks that it is.

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    clippy::many_single_char_names,
    clippy::similar_names,
    clippy::too_many_lines
)]

use crate::Error;
use crate::model::{Deck, Layout, Master, Owner, Slide, Theme};
use crate::ops::{
    Applied, Change, Context, DeckParts, Issue, Op, Put, Restore, RestoreLayout, RestoreShape,
    RestoreText,
};
use crate::pml::{ShapeChoice, Transition};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use usual_base::hash::FxBuildHasher;
use usual_base::{FxHashMap, FxHashSet};
use usual_drawingml::table::{Table, TableCell, TableRow};

/// Limits (SLIDES-MODEL-001).
pub const MAX_SLIDES: usize = 5000;
pub const MAX_MASTERS: usize = 50;
pub const MAX_LAYOUTS: usize = 1000;
pub const MAX_OBJECTS_PER_OWNER: usize = 5000;
pub const MAX_OBJECTS: usize = 100_000;

impl Deck {
    /// Applies operations as one batch (`deck.apply`).
    ///
    /// # Errors
    ///
    /// The batch's refusal; then the deck is as it was.
    pub fn apply(&mut self, ops: &[Op], context: &Context) -> Result<Applied, Error> {
        self.apply_batch(ops, context, cfg!(feature = "verify-reverse"))
    }

    /// What `apply` would give, changing nothing (SLIDES-AGENT-005).
    ///
    /// # Errors
    ///
    /// The refusal `apply` would give.
    pub fn dry_run(&self, ops: &[Op], context: &Context) -> Result<Applied, Error> {
        self.clone().apply_batch(ops, context, false)
    }

    fn apply_batch(
        &mut self,
        ops: &[Op],
        context: &Context,
        verify: bool,
    ) -> Result<Applied, Error> {
        check_revisions(self, context)?;
        let before = self.clone();
        let mut issues: Vec<Issue> = Vec::new();
        let mut may_add = false;
        let mut may_orphan_chart = false;
        let result = (|| {
            for op in ops {
                if let Op::Restore(r) = op {
                    let preserved = restore(self, r)?;
                    if !preserved {
                        self.invalidate_index();
                        may_add = true;
                        may_orphan_chart = true;
                    }
                } else {
                    may_add |= crate::edit::op_may_add(op);
                    may_orphan_chart |= crate::edit::op_may_orphan_chart(op);
                    crate::edit::apply(self, op, context, &mut issues)?;
                }
            }
            if may_orphan_chart && !self.charts.is_empty() {
                crate::edit::prune_charts(self);
            }
            prune_rels(&before, self);
            if may_add {
                check_limits(self)?;
            }
            Ok(())
        })();
        if let Err(e) = result {
            *self = before;
            return Err(e);
        }
        let Some(diff) = diff(&before, self) else {
            *self = before;
            return Ok(Applied {
                issues,
                ..Applied::default()
            });
        };
        finish(self, &diff, before.revision + 1, context);
        self.record_slide_dirty_diff(&before);
        self.manifest_dirty = true;
        let reverse = vec![Op::Restore(Box::new(diff.restore))];
        if verify {
            let mut undone = self.clone();
            undone
                .apply_batch(&reverse, context, false)
                .expect("a reverse applies");
            assert!(
                decks_plain_eq(&undone, &before),
                "the reverse of {ops:?} puts back exactly what was there"
            );
        }
        Ok(Applied {
            reverse,
            changes: diff.changes,
            issues,
        })
    }

    /// Returns the SHA-256 asset IDs of all assets held by this deck.
    pub fn asset_ids(&self) -> BTreeSet<String> {
        self.assets.iter().map(|a| a.sha256.clone()).collect()
    }
}

impl usual_base::Engine for Deck {
    fn apply_raw_json(
        &mut self,
        ops_json: &str,
        ctx: &usual_base::ApplyCtx<'_>,
    ) -> usual_base::Result<String> {
        let mut ops = Op::list_from_json_str(ops_json)
            .map_err(|e| Error::invalid(usual_base::validate::json_message(&e)))?;
        for op in &mut ops {
            op.take_assets(|id| ctx.assets.get(id).map(<[u8]>::to_vec))?;
        }
        let author = ctx
            .author
            .cloned()
            .ok_or_else(|| Error::invalid("slides apply requires an author"))?;
        author.check()?;
        let time = ctx
            .time
            .ok_or_else(|| Error::invalid("slides apply requires a time"))?;
        time.check()?;
        #[allow(clippy::cast_possible_truncation)]
        let at = time.unix_ms as i64;
        let context = Context {
            author,
            at,
            if_revision: if ctx.accepted {
                None
            } else {
                ctx.if_revision.cloned()
            },
        };
        let applied = self.apply(&ops, &context)?;
        serde_json::to_string(&applied.reverse).map_err(|e| Error::invalid(e.to_string()))
    }

    fn asset_ids(&self) -> BTreeSet<String> {
        Deck::asset_ids(self)
    }
}

/// Compares two decks ignoring revisions, authors/timestamps, and kept unchanged bytes,
/// without cloning anything and short-circuiting unchanged parts via `Arc::ptr_eq`.
fn decks_plain_eq(a: &Deck, b: &Deck) -> bool {
    a.size == b.size
        && a.notes_size == b.notes_size
        && a.themes.len() == b.themes.len()
        && a.themes
            .iter()
            .zip(&b.themes)
            .all(|(x, y)| Arc::ptr_eq(x, y) || **x == **y)
        && a.masters.len() == b.masters.len()
        && a.masters
            .iter()
            .zip(&b.masters)
            .all(|(x, y)| Arc::ptr_eq(x, y) || (x.id == y.id && same_master(x, y)))
        && a.slides.len() == b.slides.len()
        && a.slides
            .iter()
            .zip(&b.slides)
            .all(|(x, y)| Arc::ptr_eq(x, y) || (x.id == y.id && same_slide(x, y)))
        && a.sections == b.sections
        && a.sections_kept == b.sections_kept
        && a.shows == b.shows
        && opt_arc_same(a.notes_master.as_ref(), b.notes_master.as_ref())
        && opt_arc_same(a.handout_master.as_ref(), b.handout_master.as_ref())
        && a.assets == b.assets
        && opt_arc_same(a.comment_authors.as_ref(), b.comment_authors.as_ref())
        && opt_arc_same(a.authors.as_ref(), b.authors.as_ref())
        && opt_arc_same(a.show_settings.as_ref(), b.show_settings.as_ref())
        && opt_arc_same(a.table_styles.as_ref(), b.table_styles.as_ref())
        && opt_arc_same(a.properties.as_ref(), b.properties.as_ref())
        && (Arc::ptr_eq(&a.presentation, &b.presentation) || *a.presentation == *b.presentation)
        && a.kept == b.kept
        && a.charts.len() == b.charts.len()
        && a.charts
            .iter()
            .zip(&b.charts)
            .all(|(x, y)| Arc::ptr_eq(x, y) || **x == **y)
        && (Arc::ptr_eq(&a.package, &b.package) || *a.package == *b.package)
}

fn check_revisions(deck: &Deck, context: &Context) -> Result<(), Error> {
    let Some(wanted) = &context.if_revision else {
        return Ok(());
    };
    let mut differ = Vec::new();
    for (id, revision) in wanted {
        let current = deck
            .slide(id)
            .map(|s| s.revision)
            .or_else(|| deck.layout(id).map(|(_, l)| l.revision))
            .or_else(|| deck.master(id).map(|m| m.revision))
            .ok_or_else(|| Error::not_found("slide, layout or master", id))?;
        if current != *revision {
            differ.push(json!({ "id": id, "revision": current }));
        }
    }
    if differ.is_empty() {
        Ok(())
    } else {
        Err(Error::new("conflict", "The deck changed since it was read")
            .with_details(json!({ "revisions": differ })))
    }
}

fn check_limits(deck: &Deck) -> Result<(), Error> {
    let too =
        |what: &str, n: usize| Error::new("too_large", format!("A deck has at most {n} {what}"));
    if deck.slides.len() > MAX_SLIDES {
        return Err(too("slides", MAX_SLIDES));
    }
    if deck.masters.len() > MAX_MASTERS {
        return Err(too("masters", MAX_MASTERS));
    }
    if deck.masters.iter().map(|m| m.layouts.len()).sum::<usize>() > MAX_LAYOUTS {
        return Err(too("layouts", MAX_LAYOUTS));
    }
    let mut all = 0;
    for owner in deck.owners() {
        let mut n = 0;
        crate::model::walk(owner.shapes(), &mut |_| n += 1);
        if n > MAX_OBJECTS_PER_OWNER {
            return Err(Error::new(
                "too_large",
                format!(
                    "{} has more than {MAX_OBJECTS_PER_OWNER} objects",
                    owner.id()
                ),
            ));
        }
        all += n;
    }
    if all > MAX_OBJECTS {
        return Err(too("objects", MAX_OBJECTS));
    }
    Ok(())
}

/// Fast O(S) pointer-eq pre-check: whether any part path present in `before` might be absent in
/// `after`. Returns `false` in nanoseconds for text/shape/table edits so `prune_rels` allocates
/// nothing.
fn may_have_removed_part(before: &Deck, after: &Deck) -> bool {
    if after.slides.len() < before.slides.len()
        || after.masters.len() < before.masters.len()
        || after.themes.len() < before.themes.len()
        || after.assets.len() < before.assets.len()
        || after.charts.len() < before.charts.len()
        || (before.notes_master.is_some() && after.notes_master.is_none())
        || (before.handout_master.is_some() && after.handout_master.is_none())
        || (before.comment_authors.is_some() && after.comment_authors.is_none())
        || (before.authors.is_some() && after.authors.is_none())
    {
        return true;
    }
    if before.slides.len() != after.slides.len() {
        return true;
    }
    for (a, b) in before.slides.iter().zip(&after.slides) {
        if Arc::ptr_eq(a, b) {
            continue;
        }
        if a.path != b.path
            || a.notes.as_ref().map(|p| p.path.as_str())
                != b.notes.as_ref().map(|p| p.path.as_str())
            || a.comments.as_ref().map(|p| p.path.as_str())
                != b.comments.as_ref().map(|p| p.path.as_str())
            || a.threads.as_ref().map(|p| p.path.as_str())
                != b.threads.as_ref().map(|p| p.path.as_str())
        {
            return true;
        }
    }
    if before.masters.len() != after.masters.len() {
        return true;
    }
    for (a, b) in before.masters.iter().zip(&after.masters) {
        if Arc::ptr_eq(a, b) {
            continue;
        }
        if a.path != b.path || a.layouts.len() != b.layouts.len() {
            return true;
        }
        for (la, lb) in a.layouts.iter().zip(&b.layouts) {
            if !Arc::ptr_eq(la, lb) && la.path != lb.path {
                return true;
            }
        }
    }
    for (a, b) in before.themes.iter().zip(&after.themes) {
        if !Arc::ptr_eq(a, b) && a.path != b.path {
            return true;
        }
    }
    for (a, b) in before.charts.iter().zip(&after.charts) {
        if !Arc::ptr_eq(a, b) && a.path != b.path {
            return true;
        }
    }
    if before.assets.len() == after.assets.len()
        && before
            .assets
            .iter()
            .zip(&after.assets)
            .any(|(a, b)| a.path != b.path)
    {
        return true;
    }
    false
}

/// The parts a deck holds by path.
fn part_paths(deck: &Deck) -> FxHashSet<String> {
    let mut out = FxHashSet::default();
    for s in &deck.slides {
        out.insert(s.path.clone());
        out.extend(s.notes.iter().map(|n| n.path.clone()));
        out.extend(s.comments.iter().map(|c| c.path.clone()));
        out.extend(s.threads.iter().map(|c| c.path.clone()));
    }
    for m in &deck.masters {
        out.insert(m.path.clone());
        out.extend(m.layouts.iter().map(|l| l.path.clone()));
    }
    out.extend(deck.themes.iter().map(|t| t.path.clone()));
    out.extend(deck.notes_master.iter().map(|n| n.path.clone()));
    out.extend(deck.handout_master.iter().map(|n| n.path.clone()));
    out.extend(deck.assets.iter().map(|a| a.path.clone()));
    out.extend(deck.comment_authors.iter().map(|p| p.path.clone()));
    out.extend(deck.authors.iter().map(|p| p.path.clone()));
    out.extend(deck.charts.iter().map(|c| c.path.clone()));
    out
}

/// Takes out relationships to parts the batch removed: a deleted slide's from the
/// presentation, a deleted layout's from its master.
fn prune_rels(before: &Deck, after: &mut Deck) {
    if !may_have_removed_part(before, after) {
        return;
    }
    let now = part_paths(after);
    let gone: FxHashSet<String> = part_paths(before).difference(&now).cloned().collect();
    if gone.is_empty() {
        return;
    }
    let keep = |r: &crate::model::Rel| r.external || !gone.contains(&r.target);
    if after.presentation.rels.iter().any(|r| !keep(r)) {
        Arc::make_mut(&mut after.presentation).rels.retain(keep);
    }
    for m in &mut after.masters {
        if m.rels.iter().any(|r| !keep(r)) {
            Arc::make_mut(m).rels.retain(keep);
        }
    }
    for s in &mut after.slides {
        if s.rels.iter().any(|r| !keep(r)) {
            Arc::make_mut(s).rels.retain(keep);
        }
    }
}

pub(crate) struct Diff {
    changes: Vec<Change>,
    restore: Restore,
    /// Changed or created slides mapped to their new revision.
    slides: FxHashMap<String, u64>,
    /// Changed or created layouts mapped to their new revision.
    layouts: FxHashMap<String, u64>,
    /// Changed or created masters mapped to their new revision.
    masters: FxHashMap<String, u64>,
    forget: BTreeSet<String>,
}

fn record(kind: &str, fields: Value) -> Change {
    let Value::Object(fields) = fields else {
        unreachable!("records are objects")
    };
    Change {
        kind: kind.into(),
        fields,
    }
}

fn same_slide(a: &Slide, b: &Slide) -> bool {
    a.path == b.path
        && a.entry == b.entry
        && a.layout == b.layout
        && a.xml == b.xml
        && a.rels == b.rels
        && a.notes == b.notes
        && a.comments == b.comments
        && a.threads == b.threads
}

fn same_layout(a: &Layout, b: &Layout) -> bool {
    a.path == b.path && a.entry == b.entry && a.xml == b.xml && a.rels == b.rels
}

fn same_master_own(a: &Master, b: &Master) -> bool {
    a.path == b.path
        && a.entry == b.entry
        && a.theme == b.theme
        && a.xml == b.xml
        && a.rels == b.rels
        && a.layouts.len() == b.layouts.len()
        && a.layouts
            .iter()
            .map(|l| &l.id)
            .eq(b.layouts.iter().map(|l| &l.id))
}

fn same_master(a: &Master, b: &Master) -> bool {
    same_master_own(a, b)
        && a.layouts
            .iter()
            .zip(&b.layouts)
            .all(|(x, y)| Arc::ptr_eq(x, y) || same_layout(x, y))
}

fn forget_part(forget: &mut BTreeSet<String>, path: &str) {
    forget.insert(path.to_owned());
    forget.insert(usual_ooxml::opc::rels_path(path));
}

/// The slides whose layouts are among `layouts`.
fn slides_on(deck: &Deck, layouts: &FxHashSet<&str>) -> Vec<String> {
    deck.slides
        .iter()
        .filter(|s| layouts.contains(s.layout.as_str()))
        .map(|s| s.id.clone())
        .collect()
}

fn layouts_of(m: &Master) -> FxHashSet<&str> {
    m.layouts.iter().map(|l| l.id.as_str()).collect()
}

/// The slides that are not in the longest run of slides kept in order: those that moved.
///
/// Both slices are permutations of the same unique slide ids, so their longest common
/// subsequence is the longest increasing subsequence of `after` mapped to indices in `before`,
/// computed in O(N log N) time and O(N) memory via patience sorting.
fn moved(before: &[&str], after: &[&str]) -> Vec<String> {
    let m = after.len();
    if m == 0 {
        return Vec::new();
    }
    let mut pos_of: FxHashMap<&str, usize> =
        FxHashMap::with_capacity_and_hasher(before.len(), FxBuildHasher);
    for (i, &id) in before.iter().enumerate() {
        pos_of.insert(id, i);
    }
    // Patience-sorting LIS over mapped indices.
    let mut tails_val: Vec<usize> = Vec::with_capacity(m);
    let mut tails_idx: Vec<usize> = Vec::with_capacity(m);
    let mut prev: Vec<usize> = vec![usize::MAX; m];
    for (j, &id) in after.iter().enumerate() {
        let Some(&p) = pos_of.get(id) else {
            continue;
        };
        let slot = tails_val.partition_point(|&v| v < p);
        if slot > 0 {
            prev[j] = tails_idx[slot - 1];
        }
        if slot == tails_val.len() {
            tails_val.push(p);
            tails_idx.push(j);
        } else {
            tails_val[slot] = p;
            tails_idx[slot] = j;
        }
    }
    let mut kept = vec![false; m];
    if let Some(&mut_last) = tails_idx.last() {
        let mut cur = mut_last;
        while cur != usize::MAX {
            kept[cur] = true;
            cur = prev[cur];
        }
    }
    after
        .iter()
        .enumerate()
        .filter(|&(j, _)| !kept[j])
        .map(|(_, &s)| s.to_owned())
        .collect()
}

fn forget_slide_parts(forget: &mut BTreeSet<String>, s: &Slide, n: &Slide) {
    for path in [&s.path, &n.path] {
        forget_part(forget, path);
    }
    for p in s.notes.iter().chain(&n.notes) {
        forget_part(forget, &p.path);
    }
    for p in s.comments.iter().chain(&n.comments) {
        forget_part(forget, &p.path);
    }
    for p in s.threads.iter().chain(&n.threads) {
        forget_part(forget, &p.path);
    }
}

fn diff_shapes_surgical<'a>(
    old: &'a [ShapeChoice],
    new: &'a [ShapeChoice],
    path: &mut Vec<usize>,
    diffs: &mut Vec<(Vec<usize>, &'a ShapeChoice, &'a ShapeChoice)>,
) -> bool {
    if old.len() != new.len() {
        return false;
    }
    for (i, (a, b)) in old.iter().zip(new).enumerate() {
        if a == b {
            continue;
        }
        if let (ShapeChoice::Group(ga), ShapeChoice::Group(gb)) = (a, b)
            && ga.id == gb.id
            && ga.nv == gb.nv
            && ga.grp_sp_pr == gb.grp_sp_pr
            && ga.kept == gb.kept
            && ga.shapes.len() == gb.shapes.len()
        {
            path.push(i);
            let ok = diff_shapes_surgical(&ga.shapes, &gb.shapes, path, diffs);
            path.pop();
            if !ok {
                return false;
            }
        } else {
            if diffs.len() >= 4 {
                return false;
            }
            let mut full_path = Vec::with_capacity(path.len() + 1);
            full_path.extend_from_slice(path);
            full_path.push(i);
            diffs.push((full_path, a, b));
        }
    }
    true
}

/// Attempts to encode a slide's reverse surgically as shape-level or text-body-level patches
/// instead of cloning and serializing the entire `Slide` XML (20-200 KB -> ~200 B - 2 KB).
fn try_surgical_slide_restore(
    s: &Slide,
    n: &Slide,
    put_shapes: &mut Vec<RestoreShape>,
    put_texts: &mut Vec<RestoreText>,
) -> bool {
    if s.path != n.path
        || s.entry != n.entry
        || s.layout != n.layout
        || s.rels != n.rels
        || s.notes != n.notes
        || s.comments != n.comments
        || s.threads != n.threads
        || s.xml.show != n.xml.show
        || s.xml.show_master_sp != n.xml.show_master_sp
        || s.xml.show_master_ph_anim != n.xml.show_master_ph_anim
        || s.xml.clr_map_ovr != n.xml.clr_map_ovr
        || s.xml.transition != n.xml.transition
        || s.xml.timing != n.xml.timing
        || s.xml.kept != n.xml.kept
    {
        return false;
    }
    let (Some(ca), Some(cb)) = (s.xml.c_sld.as_deref(), n.xml.c_sld.as_deref()) else {
        return false;
    };
    if ca.name != cb.name || ca.bg != cb.bg || ca.kept != cb.kept {
        return false;
    }
    let (Some(ta), Some(tb)) = (ca.sp_tree.as_deref(), cb.sp_tree.as_deref()) else {
        return false;
    };
    if ta.id != tb.id || ta.nv != tb.nv || ta.grp_sp_pr != tb.grp_sp_pr || ta.kept != tb.kept {
        return false;
    }
    let mut path = Vec::new();
    let mut diffs = Vec::new();
    if !diff_shapes_surgical(&ta.shapes, &tb.shapes, &mut path, &mut diffs) || diffs.is_empty() {
        return false;
    }
    for (p, a, b) in diffs {
        if let (ShapeChoice::Shape(sa), ShapeChoice::Shape(sb)) = (a, b)
            && sa.id == sb.id
            && sa.use_bg_fill == sb.use_bg_fill
            && sa.nv == sb.nv
            && sa.sp_pr == sb.sp_pr
            && sa.style == sb.style
            && sa.kept == sb.kept
        {
            put_texts.push(RestoreText {
                slide: s.id.clone(),
                path: p,
                tx_body: sa.tx_body.clone(),
            });
        } else {
            put_shapes.push(RestoreShape {
                slide: s.id.clone(),
                path: p,
                shape: a.clone(),
            });
        }
    }
    true
}

#[allow(clippy::too_many_lines)]
fn diff(before: &Deck, after: &Deck) -> Option<Diff> {
    let mut d = Diff {
        changes: Vec::new(),
        restore: Restore::default(),
        slides: FxHashMap::default(),
        layouts: FxHashMap::default(),
        masters: FxHashMap::default(),
        forget: BTreeSet::new(),
    };

    // Slides.
    let slides_same_list = before.slides.len() == after.slides.len()
        && before
            .slides
            .iter()
            .zip(&after.slides)
            .all(|(a, b)| Arc::ptr_eq(a, b) || a.id == b.id);
    let slide_set_changed;
    let mut put_slides: Vec<Arc<Slide>> = Vec::new();
    let mut put_shapes: Vec<RestoreShape> = Vec::new();
    let mut put_texts: Vec<RestoreText> = Vec::new();
    if slides_same_list {
        slide_set_changed = false;
        for (s, n) in before.slides.iter().zip(&after.slides) {
            if Arc::ptr_eq(s, n) {
                continue;
            }
            if !same_slide(s, n) {
                if !try_surgical_slide_restore(s, n, &mut put_shapes, &mut put_texts) {
                    put_slides.push(Arc::clone(s));
                }
                d.slides.insert(s.id.clone(), s.revision + 1);
                forget_slide_parts(&mut d.forget, s, n);
                slide_records((before, after), s, n, &mut d.changes);
            }
        }
    } else {
        let old: FxHashMap<&str, (usize, &Arc<Slide>)> = before
            .slides
            .iter()
            .enumerate()
            .map(|(i, s)| (s.id.as_str(), (i, s)))
            .collect();
        let new: FxHashMap<&str, &Arc<Slide>> =
            after.slides.iter().map(|s| (s.id.as_str(), s)).collect();
        for (i, s) in before.slides.iter().enumerate() {
            match new.get(s.id.as_str()) {
                None => {
                    d.changes.push(record(
                        "slide.removed",
                        json!({ "slide": s.id, "index": i }),
                    ));
                    put_slides.push(Arc::clone(s));
                }
                Some(n) if Arc::ptr_eq(s, n) => {}
                Some(n) if !same_slide(s, n) => {
                    if !try_surgical_slide_restore(s, n, &mut put_shapes, &mut put_texts) {
                        put_slides.push(Arc::clone(s));
                    }
                    d.slides.insert(s.id.clone(), s.revision + 1);
                    forget_slide_parts(&mut d.forget, s, n);
                    slide_records((before, after), s, n, &mut d.changes);
                }
                Some(_) => {}
            }
        }
        for (i, s) in after.slides.iter().enumerate() {
            if !old.contains_key(s.id.as_str()) {
                d.slides.insert(s.id.clone(), 1);
                d.changes.push(record(
                    "slide.created",
                    json!({ "slide": s.id, "index": i }),
                ));
            }
        }
        let common_before: Vec<&str> = before
            .slides
            .iter()
            .map(|s| s.id.as_str())
            .filter(|id| new.contains_key(id))
            .collect();
        let common_after: Vec<&str> = after
            .slides
            .iter()
            .map(|s| s.id.as_str())
            .filter(|id| old.contains_key(id))
            .collect();
        let mut order_changed = false;
        if common_before != common_after {
            order_changed = true;
            let slides = moved(&common_before, &common_after);
            let to = after
                .slides
                .iter()
                .position(|s| slides.first() == Some(&s.id))
                .unwrap_or(0);
            d.changes
                .push(record("slide.moved", json!({ "slides": slides, "to": to })));
        }
        slide_set_changed = before.slides.len() != after.slides.len()
            || order_changed
            || after
                .slides
                .iter()
                .any(|s| !old.contains_key(s.id.as_str()))
            || before
                .slides
                .iter()
                .any(|s| !new.contains_key(s.id.as_str()));
    }
    if slide_set_changed || !put_slides.is_empty() {
        d.restore.slides = Some(Put {
            order: before.slides.iter().map(|s| s.id.clone()).collect(),
            put: put_slides,
        });
    }
    if !put_shapes.is_empty() {
        d.restore.shapes = Some(put_shapes);
    }
    if !put_texts.is_empty() {
        d.restore.texts = Some(put_texts);
    }

    // Masters and layouts (with layout-only scoped undo).
    let masters_same_list = before.masters.len() == after.masters.len()
        && before
            .masters
            .iter()
            .zip(&after.masters)
            .all(|(a, b)| Arc::ptr_eq(a, b) || a.id == b.id);
    let mut put_masters: Vec<Arc<Master>> = Vec::new();
    let mut put_layouts: Vec<RestoreLayout> = Vec::new();
    let masters_order_changed = !masters_same_list;
    if masters_same_list {
        for (m, n) in before.masters.iter().zip(&after.masters) {
            if Arc::ptr_eq(m, n) {
                continue;
            }
            diff_master_pair(m, n, after, &mut d, &mut put_masters, &mut put_layouts);
        }
    } else {
        let old_m: FxHashMap<&str, &Arc<Master>> =
            before.masters.iter().map(|m| (m.id.as_str(), m)).collect();
        let new_m: FxHashMap<&str, &Arc<Master>> =
            after.masters.iter().map(|m| (m.id.as_str(), m)).collect();
        for m in &before.masters {
            match new_m.get(m.id.as_str()) {
                None => {
                    d.changes
                        .push(record("master.removed", json!({ "master": m.id })));
                    put_masters.push(Arc::clone(m));
                }
                Some(n) if Arc::ptr_eq(m, n) => {}
                Some(n) => {
                    diff_master_pair(m, n, after, &mut d, &mut put_masters, &mut put_layouts);
                }
            }
        }
        for m in &after.masters {
            if !old_m.contains_key(m.id.as_str()) {
                d.masters.insert(m.id.clone(), 1);
                for l in &m.layouts {
                    d.layouts.insert(l.id.clone(), 1);
                }
                d.changes
                    .push(record("master.created", json!({ "master": m.id })));
            }
        }
    }
    if masters_order_changed || !put_masters.is_empty() {
        d.restore.masters = Some(Put {
            order: before.masters.iter().map(|m| m.id.clone()).collect(),
            put: put_masters,
        });
    }
    if !put_layouts.is_empty() {
        d.restore.layouts = Some(put_layouts);
    }

    // Themes.
    let themes_same_list = before.themes.len() == after.themes.len()
        && before
            .themes
            .iter()
            .zip(&after.themes)
            .all(|(a, b)| Arc::ptr_eq(a, b) || a.id == b.id);
    let mut put_themes: Vec<Arc<Theme>> = Vec::new();
    if themes_same_list {
        for (t, n) in before.themes.iter().zip(&after.themes) {
            if Arc::ptr_eq(t, n) || **t == **n {
                continue;
            }
            put_themes.push(Arc::clone(t));
            forget_part(&mut d.forget, &t.path);
            let layouts: FxHashSet<&str> = after
                .masters
                .iter()
                .filter(|m| m.theme == t.id)
                .flat_map(|m| m.layouts.iter().map(|l| l.id.as_str()))
                .collect();
            d.changes.push(record(
                "theme.changed",
                json!({ "theme": t.id, "affects": slides_on(after, &layouts) }),
            ));
        }
    } else {
        let new_t: FxHashMap<&str, &Arc<Theme>> =
            after.themes.iter().map(|t| (t.id.as_str(), t)).collect();
        for t in &before.themes {
            match new_t.get(t.id.as_str()) {
                Some(&n) if Arc::ptr_eq(t, n) || **n == **t => {}
                n => {
                    put_themes.push(Arc::clone(t));
                    forget_part(&mut d.forget, &t.path);
                    if n.is_some() {
                        let layouts: FxHashSet<&str> = after
                            .masters
                            .iter()
                            .filter(|m| m.theme == t.id)
                            .flat_map(|m| m.layouts.iter().map(|l| l.id.as_str()))
                            .collect();
                        d.changes.push(record(
                            "theme.changed",
                            json!({ "theme": t.id, "affects": slides_on(after, &layouts) }),
                        ));
                    }
                }
            }
        }
    }
    if !themes_same_list || !put_themes.is_empty() {
        d.restore.themes = Some(Put {
            order: before.themes.iter().map(|t| t.id.clone()).collect(),
            put: put_themes,
        });
    }

    // The deck's other parts.
    let (parts, fields) = deck_parts(before, after, &mut d.forget);
    if !fields.is_empty() {
        d.changes
            .push(record("deck.meta", json!({ "fields": fields })));
    }
    if before.assets != after.assets {
        for a in &after.assets {
            if !before.assets.iter().any(|b| b.id == a.id) {
                d.changes
                    .push(record("asset.added", json!({ "asset": a.id })));
            }
        }
        for a in &before.assets {
            if !after.assets.iter().any(|b| b.id == a.id) {
                d.changes
                    .push(record("asset.removed", json!({ "asset": a.id })));
            }
        }
    }
    // What presentation.xml and its relationships are written from.
    let presentation_changed = slide_set_changed
        || masters_order_changed
        || !(Arc::ptr_eq(&before.presentation, &after.presentation)
            || *before.presentation == *after.presentation)
        || before.size != after.size
        || before.notes_size != after.notes_size
        || before.sections != after.sections
        || before.sections_kept != after.sections_kept
        || before.shows != after.shows
        || before.notes_master.as_ref().map(|n| &n.id)
            != after.notes_master.as_ref().map(|n| &n.id)
        || before.handout_master.as_ref().map(|n| &n.id)
            != after.handout_master.as_ref().map(|n| &n.id);
    if presentation_changed {
        forget_part(&mut d.forget, &after.presentation.path);
    }
    d.restore.deck = parts;

    let nothing = d.restore.slides.is_none()
        && d.restore.shapes.is_none()
        && d.restore.texts.is_none()
        && d.restore.masters.is_none()
        && d.restore.layouts.is_none()
        && d.restore.themes.is_none()
        && d.restore.deck.is_none();
    (!nothing).then_some(d)
}

fn diff_master_pair(
    m: &Arc<Master>,
    n: &Arc<Master>,
    after: &Deck,
    d: &mut Diff,
    put_masters: &mut Vec<Arc<Master>>,
    put_layouts: &mut Vec<RestoreLayout>,
) {
    let own_changed = !same_master_own(m, n);
    if !own_changed {
        // Layout-only edit: restore ONLY the modified layout(s), not the whole master!
        for (o, l) in m.layouts.iter().zip(&n.layouts) {
            if Arc::ptr_eq(o, l) || same_layout(o, l) {
                continue;
            }
            d.layouts.insert(l.id.clone(), o.revision + 1);
            forget_part(&mut d.forget, &o.path);
            forget_part(&mut d.forget, &l.path);
            let affects = slides_on(after, &FxHashSet::from_iter([l.id.as_str()]));
            d.changes.push(record(
                "layout.changed",
                json!({ "layout": l.id, "affects": affects }),
            ));
            put_layouts.push(RestoreLayout {
                master: m.id.clone(),
                layout: Arc::clone(o),
            });
        }
        return;
    }

    put_masters.push(Arc::clone(m));
    d.masters.insert(m.id.clone(), m.revision + 1);
    forget_part(&mut d.forget, &m.path);
    forget_part(&mut d.forget, &n.path);
    d.changes.push(record(
        "master.changed",
        json!({ "master": m.id, "affects": slides_on(after, &layouts_of(n)) }),
    ));

    let olds: FxHashMap<&str, &Arc<Layout>> =
        m.layouts.iter().map(|l| (l.id.as_str(), l)).collect();
    for l in &n.layouts {
        match olds.get(l.id.as_str()) {
            None => {
                d.layouts.insert(l.id.clone(), 1);
                d.changes.push(record(
                    "layout.created",
                    json!({ "layout": l.id, "master": n.id }),
                ));
            }
            Some(o) if Arc::ptr_eq(o, l) => {}
            Some(o) if !same_layout(o, l) => {
                d.layouts.insert(l.id.clone(), o.revision + 1);
                forget_part(&mut d.forget, &o.path);
                forget_part(&mut d.forget, &l.path);
                let affects = slides_on(after, &FxHashSet::from_iter([l.id.as_str()]));
                d.changes.push(record(
                    "layout.changed",
                    json!({ "layout": l.id, "affects": affects }),
                ));
            }
            Some(_) => {}
        }
    }
    for l in &m.layouts {
        if !n.layouts.iter().any(|x| x.id == l.id) {
            d.changes
                .push(record("layout.removed", json!({ "layout": l.id })));
        }
    }
}

fn opt_arc_same<T: PartialEq>(a: Option<&Arc<T>>, b: Option<&Arc<T>>) -> bool {
    match (a, b) {
        (Some(x), Some(y)) => Arc::ptr_eq(x, y) || **x == **y,
        (None, None) => true,
        _ => false,
    }
}

fn vec_arc_same<T: PartialEq>(a: &[Arc<T>], b: &[Arc<T>]) -> bool {
    a.len() == b.len()
        && a.iter()
            .zip(b)
            .all(|(x, y)| Arc::ptr_eq(x, y) || **x == **y)
}

/// The deck-level parts that differ, as they were, and the `deck.meta` fields they are.
fn deck_parts(
    before: &Deck,
    after: &Deck,
    forget: &mut BTreeSet<String>,
) -> (Option<Box<DeckParts>>, Vec<&'static str>) {
    let mut p = DeckParts::default();
    let mut fields = Vec::new();
    let mut any = false;
    macro_rules! part {
        ($field:ident, $name:expr) => {
            if before.$field != after.$field {
                p.$field = Some(before.$field.clone());
                any = true;
                if let Some(n) = $name
                    && !fields.contains(&n)
                {
                    fields.push(n);
                }
            }
        };
    }
    macro_rules! opt_arc_part {
        ($field:ident, $name:expr) => {
            if !opt_arc_same(before.$field.as_ref(), after.$field.as_ref()) {
                p.$field = Some(before.$field.clone());
                any = true;
                if let Some(n) = $name
                    && !fields.contains(&n)
                {
                    fields.push(n);
                }
            }
        };
    }
    part!(size, Some("size"));
    part!(notes_size, Some("size"));
    part!(sections, Some("sections"));
    part!(sections_kept, Some("sections"));
    part!(shows, Some("shows"));
    opt_arc_part!(properties, Some("properties"));
    opt_arc_part!(show_settings, Some("showSettings"));
    if !(Arc::ptr_eq(&before.presentation, &after.presentation)
        || *before.presentation == *after.presentation)
    {
        p.presentation = Some(Arc::clone(&before.presentation));
        any = true;
    }
    if !opt_arc_same(before.notes_master.as_ref(), after.notes_master.as_ref()) {
        p.notes_master = Some(before.notes_master.clone());
        any = true;
        if let Some(nm) = &after.notes_master {
            forget_part(forget, &nm.path);
        }
    }
    if !opt_arc_same(
        before.handout_master.as_ref(),
        after.handout_master.as_ref(),
    ) {
        p.handout_master = Some(before.handout_master.clone());
        any = true;
    }
    part!(assets, None::<&'static str>);
    opt_arc_part!(comment_authors, None::<&'static str>);
    opt_arc_part!(authors, None::<&'static str>);
    opt_arc_part!(table_styles, None::<&'static str>);
    part!(kept, None::<&'static str>);
    if !vec_arc_same(&before.charts, &after.charts) {
        p.charts = Some(before.charts.clone());
        any = true;
        for c in &after.charts {
            if !before
                .charts
                .iter()
                .any(|bc| Arc::ptr_eq(bc, c) || **bc == **c)
            {
                forget_part(forget, &c.path);
            }
        }
    }
    if !(Arc::ptr_eq(&before.package, &after.package) || *before.package == *after.package) {
        p.package = Some(Arc::clone(&before.package));
        any = true;
    }
    if p.properties.is_some()
        && let Some(prop) = &after.properties
    {
        forget_part(forget, &prop.path);
    }
    if p.show_settings.is_some()
        && let Some(ss) = &after.show_settings
    {
        forget_part(forget, &ss.path);
    }
    if p.comment_authors.is_some()
        && let Some(ca) = &after.comment_authors
    {
        forget_part(forget, &ca.path);
    }
    if p.authors.is_some()
        && let Some(au) = &after.authors
    {
        forget_part(forget, &au.path);
    }
    if p.table_styles.is_some()
        && let Some(ts) = &after.table_styles
    {
        forget_part(forget, &ts.path);
    }
    (any.then(|| Box::new(p)), fields)
}

/// An object with its place: the group it is in and its index there.
struct Placed<'a> {
    shape: &'a ShapeChoice,
    parent: &'a str,
    index: usize,
}

fn flatten<'a>(
    shapes: &'a [ShapeChoice],
    parent: &'a str,
    out: &mut BTreeMap<&'a str, Placed<'a>>,
) {
    for (index, s) in shapes.iter().enumerate() {
        let id = s.id();
        if !id.is_empty() {
            out.insert(
                id,
                Placed {
                    shape: s,
                    parent,
                    index,
                },
            );
        }
        flatten(s.children(), id, out);
    }
}

fn table_of_frame(f: &crate::pml::GraphicFrame) -> Option<&Table> {
    f.graphic
        .as_deref()
        .and_then(|g| g.data.as_deref())
        .and_then(|d| d.table.as_deref())
}

fn cell_non_text_eq(a: &TableCell, b: &TableCell) -> bool {
    a.row_span == b.row_span
        && a.grid_span == b.grid_span
        && a.h_merge == b.h_merge
        && a.v_merge == b.v_merge
        && a.id == b.id
        && a.tc_pr == b.tc_pr
        && a.kept == b.kept
}

fn row_non_text_eq(a: &TableRow, b: &TableRow) -> bool {
    a.id == b.id
        && a.h == b.h
        && a.kept == b.kept
        && a.cells.len() == b.cells.len()
        && a.cells
            .iter()
            .zip(&b.cells)
            .all(|(x, y)| cell_non_text_eq(x, y))
}

fn table_non_text_eq(a: Option<&Table>, b: Option<&Table>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => {
            a.tbl_pr == b.tbl_pr
                && a.tbl_grid == b.tbl_grid
                && a.kept == b.kept
                && a.rows.len() == b.rows.len()
                && a.rows
                    .iter()
                    .zip(&b.rows)
                    .all(|(x, y)| row_non_text_eq(x, y))
        }
        (None, None) => true,
        _ => false,
    }
}

fn nv_alt(nv: Option<&usual_drawingml::props::NonVisual>) -> Option<(Option<&str>, Option<&str>)> {
    nv.map(|n| (n.title.as_deref(), n.descr.as_deref()))
}

/// Compares the fields of an object a change record names via direct Rust `PartialEq`
/// (zero `serde_json::to_value` serialization and zero deck scanning).
fn diff_shape_fields(
    decks: (&Deck, &Deck),
    owners: (Owner<'_>, Owner<'_>),
    old: &ShapeChoice,
    new: &ShapeChoice,
    fields: &mut Vec<&'static str>,
) {
    let mut push = |name: &'static str| {
        if !fields.contains(&name) {
            fields.push(name);
        }
    };
    let nv_a = old.non_visual();
    let nv_b = new.non_visual();
    if nv_a.and_then(|n| n.name.as_deref()) != nv_b.and_then(|n| n.name.as_deref()) {
        push("name");
    }
    if nv_a.and_then(|n| n.hidden) != nv_b.and_then(|n| n.hidden) {
        push("hidden");
    }
    if nv_alt(nv_a) != nv_alt(nv_b) {
        push("altText");
    }
    let masters_same_ptrs = decks.0.masters.len() == decks.1.masters.len()
        && decks
            .0
            .masters
            .iter()
            .zip(&decks.1.masters)
            .all(|(a, b)| Arc::ptr_eq(a, b));
    let same_layout_chain = masters_same_ptrs
        && match (owners.0, owners.1) {
            (Owner::Slide(a), Owner::Slide(b)) => a.layout == b.layout,
            _ => false,
        };
    let (t_a, t_b) = if same_layout_chain
        && old.transform() == new.transform()
        && old.placeholder() == new.placeholder()
    {
        (None, None)
    } else {
        (
            decks
                .0
                .resolved_transform_in(owners.0, old)
                .or_else(|| old.transform()),
            decks
                .1
                .resolved_transform_in(owners.1, new)
                .or_else(|| new.transform()),
        )
    };
    if t_a.and_then(|t| t.off.as_deref()).and_then(|o| o.x)
        != t_b.and_then(|t| t.off.as_deref()).and_then(|o| o.x)
    {
        push("x");
    }
    if t_a.and_then(|t| t.off.as_deref()).and_then(|o| o.y)
        != t_b.and_then(|t| t.off.as_deref()).and_then(|o| o.y)
    {
        push("y");
    }
    if t_a.and_then(|t| t.ext.as_deref()).and_then(|e| e.cx)
        != t_b.and_then(|t| t.ext.as_deref()).and_then(|e| e.cx)
    {
        push("width");
    }
    if t_a.and_then(|t| t.ext.as_deref()).and_then(|e| e.cy)
        != t_b.and_then(|t| t.ext.as_deref()).and_then(|e| e.cy)
    {
        push("height");
    }
    if t_a.and_then(|t| t.rot) != t_b.and_then(|t| t.rot) {
        push("rotation");
    }
    if t_a.and_then(|t| t.flip_h) != t_b.and_then(|t| t.flip_h) {
        push("flipH");
    }
    if t_a.and_then(|t| t.flip_v) != t_b.and_then(|t| t.flip_v) {
        push("flipV");
    }
    if old.placeholder() != new.placeholder() {
        push("placeholder");
    }
    match (old.shape_props(), new.shape_props()) {
        (Some(pa), Some(pb)) => {
            if pa.geometry != pb.geometry {
                push("geometry");
            }
            if pa.fill != pb.fill {
                push("fill");
            }
            if pa.ln != pb.ln {
                push("line");
            }
            if pa.effects != pb.effects {
                push("effects");
            }
        }
        (None, None) => {}
        (Some(p), None) | (None, Some(p)) => {
            if p.geometry.is_some() {
                push("geometry");
            }
            if p.fill.is_some() {
                push("fill");
            }
            if p.ln.is_some() {
                push("line");
            }
            if p.effects.is_some() {
                push("effects");
            }
        }
    }
    match (old, new) {
        (ShapeChoice::Shape(a), ShapeChoice::Shape(b)) => {
            if a.style != b.style {
                push("style");
            }
            if a.nv.as_deref().and_then(|n| n.c_nv_sp_pr.as_deref())
                != b.nv.as_deref().and_then(|n| n.c_nv_sp_pr.as_deref())
            {
                push("locks");
            }
            if a.use_bg_fill.is_some() != b.use_bg_fill.is_some() {
                push("fill");
            }
        }
        (ShapeChoice::Picture(a), ShapeChoice::Picture(b)) => {
            if a.blip_fill != b.blip_fill {
                push("picture");
            }
            if a.nv.as_deref().and_then(|n| n.c_nv_pic_pr.as_deref())
                != b.nv.as_deref().and_then(|n| n.c_nv_pic_pr.as_deref())
            {
                push("locks");
            }
        }
        (ShapeChoice::Group(a), ShapeChoice::Group(b)) => {
            if a.grp_sp_pr.as_deref().map(|p| &p.fill) != b.grp_sp_pr.as_deref().map(|p| &p.fill) {
                push("fill");
            }
            if a.nv.as_deref().and_then(|n| n.c_nv_grp_sp_pr.as_deref())
                != b.nv.as_deref().and_then(|n| n.c_nv_grp_sp_pr.as_deref())
            {
                push("locks");
            }
        }
        (ShapeChoice::Frame(a), ShapeChoice::Frame(b)) => {
            if !table_non_text_eq(table_of_frame(a), table_of_frame(b)) {
                push("table");
            }
        }
        (ShapeChoice::Shape(_), ShapeChoice::Picture(_))
        | (ShapeChoice::Picture(_), ShapeChoice::Shape(_)) => {
            push("picture");
            push("style");
            push("locks");
        }
        (ShapeChoice::Shape(_), ShapeChoice::Frame(_))
        | (ShapeChoice::Frame(_), ShapeChoice::Shape(_)) => {
            push("table");
            push("style");
            push("locks");
        }
        _ => {}
    }
}

/// Whether two shapes have identical text (body or table cell bodies), compared directly
/// without JSON serialization.
fn shape_text_eq(a: &ShapeChoice, b: &ShapeChoice) -> bool {
    match (a, b) {
        (ShapeChoice::Shape(x), ShapeChoice::Shape(y)) => x.tx_body == y.tx_body,
        (ShapeChoice::Frame(x), ShapeChoice::Frame(y)) => {
            let mut ca = table_of_frame(x).into_iter().flat_map(|t| {
                t.rows
                    .iter()
                    .flat_map(|r| r.cells.iter().map(|c| &c.tx_body))
            });
            let mut cb = table_of_frame(y).into_iter().flat_map(|t| {
                t.rows
                    .iter()
                    .flat_map(|r| r.cells.iter().map(|c| &c.tx_body))
            });
            loop {
                match (ca.next(), cb.next()) {
                    (Some(x), Some(y)) if x == y => {}
                    (None, None) => return true,
                    _ => return false,
                }
            }
        }
        (ShapeChoice::Shape(x), _) | (_, ShapeChoice::Shape(x)) => x.tx_body.is_none(),
        (ShapeChoice::Frame(x), _) | (_, ShapeChoice::Frame(x)) => table_of_frame(x).is_none(),
        _ => true,
    }
}

/// The records of an owner's objects: created, removed, changed (with fields) and text.
fn object_records(
    decks: (&Deck, &Deck),
    owners: (Owner<'_>, Owner<'_>),
    on: &str,
    old: &[ShapeChoice],
    new: &[ShapeChoice],
    out: &mut Vec<Change>,
) {
    let mut a = BTreeMap::new();
    let mut b = BTreeMap::new();
    flatten(old, "", &mut a);
    flatten(new, "", &mut b);
    for (id, p) in &a {
        if !b.contains_key(id) {
            out.push(record(
                "shape.removed",
                json!({ "shape": id, "on": on, "kind": crate::model::object_kind(p.shape) }),
            ));
        }
    }
    for (id, p) in &b {
        let Some(o) = a.get(id) else {
            out.push(record(
                "shape.created",
                json!({ "shape": id, "on": on, "kind": crate::model::object_kind(p.shape) }),
            ));
            continue;
        };
        if o.shape == p.shape && o.parent == p.parent && o.index == p.index {
            continue;
        }
        let mut fields: Vec<&'static str> = Vec::new();
        diff_shape_fields(decks, owners, o.shape, p.shape, &mut fields);
        if o.parent != p.parent {
            fields.push("group");
        }
        let text_changed = !shape_text_eq(o.shape, p.shape);
        if text_changed {
            out.push(record("text.changed", json!({ "target": id, "on": on })));
        }
        if o.index != p.index && o.parent == p.parent {
            // Moving in the stack moves others too: only the one whose neighbours changed.
            fn neighbours<'a>(
                list: &BTreeMap<&'a str, Placed<'a>>,
                pl: &Placed<'a>,
            ) -> (Option<&'a str>, Option<&'a str>) {
                let mut ids: Vec<(usize, &'a str)> = list
                    .iter()
                    .filter(|(_, q)| q.parent == pl.parent)
                    .map(|(&i, q)| (q.index, i))
                    .collect();
                ids.sort_unstable();
                let at = ids.iter().position(|(i, _)| *i == pl.index).unwrap_or(0);
                (
                    at.checked_sub(1).and_then(|i| ids.get(i)).map(|x| x.1),
                    ids.get(at + 1).map(|x| x.1),
                )
            }
            if neighbours(&a, o) != neighbours(&b, p) {
                fields.push("order");
            }
        }
        if fields.is_empty() && !text_changed && o.shape != p.shape {
            fields.push("other");
        }
        if !fields.is_empty() {
            out.push(record(
                "shape.changed",
                json!({ "shape": id, "on": on, "fields": fields }),
            ));
        }
    }
}

fn transition_effect_eq(a: Option<&Transition>, b: Option<&Transition>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => {
            a.spd == b.spd && a.dur == b.dur && a.effect == b.effect && a.kept == b.kept
        }
        (None, None) => true,
        _ => false,
    }
}

fn slide_bg(x: &Slide) -> Option<&crate::pml::Background> {
    x.xml.c_sld.as_deref().and_then(|c| c.bg.as_deref())
}

fn slide_transition(x: &Slide) -> Option<&Transition> {
    x.xml.transition.as_deref().and_then(|t| t.transition())
}

fn slide_records(decks: (&Deck, &Deck), s: &Slide, n: &Slide, out: &mut Vec<Change>) {
    let mut fields = Vec::new();
    if s.xml.show != n.xml.show {
        fields.push("hidden");
    }
    if s.xml.show_master_sp != n.xml.show_master_sp {
        fields.push("showMasterShapes");
    }
    if s.layout != n.layout {
        fields.push("layout");
    }
    if slide_bg(s) != slide_bg(n) {
        fields.push("background");
    }
    if s.xml.transition != n.xml.transition {
        let (ta, tb) = (slide_transition(s), slide_transition(n));
        if !transition_effect_eq(ta, tb) {
            fields.push("transition");
        }
        if ta.map(|t| (t.adv_click, t.adv_tm)) != tb.map(|t| (t.adv_click, t.adv_tm)) {
            fields.push("advance");
        }
    }
    if s.xml.clr_map_ovr != n.xml.clr_map_ovr {
        fields.push("colorMap");
    }
    if !fields.is_empty() {
        out.push(record(
            "slide.meta",
            json!({ "slide": s.id, "fields": fields }),
        ));
    }
    object_records(
        decks,
        (Owner::Slide(s), Owner::Slide(n)),
        &s.id,
        Owner::Slide(s).shapes(),
        Owner::Slide(n).shapes(),
        out,
    );
    if s.notes != n.notes {
        out.push(record(
            "text.changed",
            json!({ "target": format!("{}:notes", s.id), "on": s.id }),
        ));
    }
    if s.xml.timing != n.xml.timing {
        let a = crate::motion::effects(s);
        let b = crate::motion::effects(n);
        let mut effects: Vec<String> = Vec::new();
        for e in &b {
            if !a.contains(e) {
                effects.push(e.id.clone());
            }
        }
        for e in &a {
            if !b.iter().any(|x| x.id == e.id) {
                effects.push(e.id.clone());
            }
        }
        out.push(record(
            "animation.changed",
            json!({ "slide": s.id, "effects": effects }),
        ));
    }
    if s.comments != n.comments || s.threads != n.threads {
        // Legacy comments compared directly via PartialEq.
        let legacy_a: &[crate::pml::CommentXml] = s
            .comments
            .as_ref()
            .map_or(&[], |c| c.xml.comments.as_slice());
        let legacy_b: &[crate::pml::CommentXml] = n
            .comments
            .as_ref()
            .map_or(&[], |c| c.xml.comments.as_slice());
        for c in legacy_b {
            match legacy_a.iter().find(|x| x.id == c.id) {
                None => out.push(record(
                    "comment.created",
                    json!({ "comment": c.id, "on": s.id }),
                )),
                Some(old_c) if old_c != c => out.push(record(
                    "comment.changed",
                    json!({ "comment": c.id, "on": s.id }),
                )),
                Some(_) => {}
            }
        }
        for c in legacy_a {
            if !legacy_b.iter().any(|x| x.id == c.id) {
                out.push(record(
                    "comment.removed",
                    json!({ "comment": c.id, "on": s.id }),
                ));
            }
        }
        // Modern comment threads compared directly via PartialEq.
        let mod_a: &[crate::pml::ModernCommentXml] = s
            .threads
            .as_ref()
            .map_or(&[], |c| c.xml.comments.as_slice());
        let mod_b: &[crate::pml::ModernCommentXml] = n
            .threads
            .as_ref()
            .map_or(&[], |c| c.xml.comments.as_slice());
        for c in mod_b {
            match mod_a.iter().find(|x| x.id == c.id) {
                None => out.push(record(
                    "comment.created",
                    json!({ "comment": c.id, "on": s.id }),
                )),
                Some(old_c) if old_c != c => out.push(record(
                    "comment.changed",
                    json!({ "comment": c.id, "on": s.id }),
                )),
                Some(_) => {}
            }
        }
        for c in mod_a {
            if !mod_b.iter().any(|x| x.id == c.id) {
                out.push(record(
                    "comment.removed",
                    json!({ "comment": c.id, "on": s.id }),
                ));
            }
        }
    }
}

/// Revisions, authors and the kept bytes of what changed.
fn finish(after: &mut Deck, d: &Diff, next_revision: u64, context: &Context) {
    if !d.slides.is_empty() {
        for s in &mut after.slides {
            if let Some(&rev) = d.slides.get(&s.id) {
                let s = Arc::make_mut(s);
                s.revision = rev;
                s.updated_by = Some(context.author.clone());
                s.updated_at = Some(context.at);
            }
        }
    }
    if !d.masters.is_empty() || !d.layouts.is_empty() {
        for m in &mut after.masters {
            let m_rev = d.masters.get(&m.id).copied();
            let has_layout_change =
                !d.layouts.is_empty() && m.layouts.iter().any(|l| d.layouts.contains_key(&l.id));
            if m_rev.is_none() && !has_layout_change {
                continue;
            }
            let m = Arc::make_mut(m);
            if let Some(rev) = m_rev {
                m.revision = rev;
                m.updated_by = Some(context.author.clone());
                m.updated_at = Some(context.at);
            }
            if has_layout_change {
                for l in &mut m.layouts {
                    if let Some(&rev) = d.layouts.get(&l.id) {
                        let l = Arc::make_mut(l);
                        l.revision = rev;
                        l.updated_by = Some(context.author.clone());
                        l.updated_at = Some(context.at);
                    }
                }
            }
        }
    }
    after.revision = next_revision;
    if !after.unchanged.is_empty() {
        for path in &d.forget {
            after.unchanged.remove(path);
        }
    }
}

fn same_shape_ids(a: &[ShapeChoice], b: &[ShapeChoice]) -> bool {
    a.len() == b.len()
        && a.iter()
            .zip(b)
            .all(|(x, y)| x.id() == y.id() && same_shape_ids(x.children(), y.children()))
}

fn slide_keeps_index(old: &Slide, new: &Slide) -> bool {
    old.id == new.id
        && old.notes.is_some() == new.notes.is_some()
        && old.comments.is_none()
        && new.comments.is_none()
        && old.threads.is_none()
        && new.threads.is_none()
        && old.xml.timing.is_none()
        && new.xml.timing.is_none()
        && same_shape_ids(Owner::Slide(old).shapes(), Owner::Slide(new).shapes())
        && (old.notes.is_none()
            || same_shape_ids(Owner::Notes(old).shapes(), Owner::Notes(new).shapes()))
}

fn shape_slot_mut<'a>(
    shapes: &'a mut [ShapeChoice],
    path: &[usize],
) -> Option<&'a mut ShapeChoice> {
    let (&first, rest) = path.split_first()?;
    let slot = shapes.get_mut(first)?;
    if rest.is_empty() {
        Some(slot)
    } else if let ShapeChoice::Group(g) = slot {
        shape_slot_mut(&mut g.shapes, rest)
    } else {
        None
    }
}

/// Applies a reverse: puts back what it holds. Returns `true` when the deck's `DeckIndex`
/// remains valid (in-place slide content restore without structural/id changes).
pub(crate) fn restore(deck: &mut Deck, r: &Restore) -> Result<bool, Error> {
    let mut index_preserved =
        r.masters.is_none() && r.layouts.is_none() && r.themes.is_none() && r.deck.is_none();
    if let Some(p) = &r.slides {
        let same_order = p.order.len() == deck.slides.len()
            && p.order.iter().zip(&deck.slides).all(|(o, c)| &c.id == o);
        if same_order && index_preserved {
            for item in &p.put {
                let idx = deck
                    .slides
                    .iter()
                    .position(|c| c.id == item.id)
                    .ok_or_else(|| Error::not_found("item to restore", &item.id))?;
                if !slide_keeps_index(&deck.slides[idx], item) {
                    index_preserved = false;
                }
                deck.slides[idx] = Arc::clone(item);
            }
        } else {
            index_preserved = false;
            deck.slides = put_back(&p.order, &p.put, std::mem::take(&mut deck.slides), |s| {
                &s.id
            })?;
        }
    }
    if let Some(shapes) = &r.shapes {
        for rs in shapes {
            let idx = deck
                .slides
                .iter()
                .position(|s| s.id == rs.slide)
                .ok_or_else(|| Error::not_found("slide to restore shape", &rs.slide))?;
            let slide = Arc::make_mut(&mut deck.slides[idx]);
            let root_shapes = slide
                .xml
                .c_sld
                .as_deref_mut()
                .and_then(|c| c.sp_tree.as_deref_mut())
                .map(|t| t.shapes.as_mut_slice())
                .ok_or_else(|| Error::not_found("shape tree to restore", &rs.slide))?;
            let slot = shape_slot_mut(root_shapes, &rs.path)
                .ok_or_else(|| Error::not_found("shape path to restore", &rs.slide))?;
            if !same_shape_ids(std::slice::from_ref(slot), std::slice::from_ref(&rs.shape)) {
                index_preserved = false;
            }
            *slot = rs.shape.clone();
        }
    }
    if let Some(texts) = &r.texts {
        for rt in texts {
            let idx = deck
                .slides
                .iter()
                .position(|s| s.id == rt.slide)
                .ok_or_else(|| Error::not_found("slide to restore text", &rt.slide))?;
            let slide = Arc::make_mut(&mut deck.slides[idx]);
            let root_shapes = slide
                .xml
                .c_sld
                .as_deref_mut()
                .and_then(|c| c.sp_tree.as_deref_mut())
                .map(|t| t.shapes.as_mut_slice())
                .ok_or_else(|| Error::not_found("shape tree to restore", &rt.slide))?;
            let slot = shape_slot_mut(root_shapes, &rt.path)
                .ok_or_else(|| Error::not_found("shape text path to restore", &rt.slide))?;
            let ShapeChoice::Shape(sp) = slot else {
                return Err(Error::not_found("shape to restore text", &rt.slide));
            };
            sp.tx_body.clone_from(&rt.tx_body);
        }
    }
    if let Some(p) = &r.masters {
        deck.masters = put_back(&p.order, &p.put, std::mem::take(&mut deck.masters), |m| {
            &m.id
        })?;
    }
    if let Some(layouts) = &r.layouts {
        for rl in layouts {
            let m_idx = deck
                .masters
                .iter()
                .position(|m| m.id == rl.master)
                .ok_or_else(|| Error::not_found("master to restore layout", &rl.master))?;
            let m = Arc::make_mut(&mut deck.masters[m_idx]);
            let l_idx = m
                .layouts
                .iter()
                .position(|l| l.id == rl.layout.id)
                .ok_or_else(|| Error::not_found("layout to restore", &rl.layout.id))?;
            m.layouts[l_idx] = Arc::clone(&rl.layout);
        }
    }
    if let Some(p) = &r.themes {
        deck.themes = put_back(&p.order, &p.put, std::mem::take(&mut deck.themes), |t| {
            &t.id
        })?;
    }
    if let Some(p) = &r.deck {
        let p = (**p).clone();
        // A reverse that crossed as JSON has its assets without their bytes: the deck still has
        // them, or the caller gives them by SHA-256 first.
        let held = deck.assets.clone();
        macro_rules! put {
            ($($field:ident),*) => {
                $(if let Some(v) = p.$field {
                    deck.$field = v;
                })*
            };
        }
        put!(
            size,
            notes_size,
            sections,
            sections_kept,
            shows,
            properties,
            show_settings,
            presentation,
            notes_master,
            handout_master,
            assets,
            comment_authors,
            authors,
            table_styles,
            kept,
            charts,
            package
        );
        for a in &mut deck.assets {
            if a.bytes.is_empty()
                && let Some(b) = held
                    .iter()
                    .find(|h| h.sha256 == a.sha256 && !h.bytes.is_empty())
            {
                a.bytes = b.bytes.clone();
            }
        }
    }
    Ok(index_preserved)
}

fn put_back<T: Clone>(
    order: &[String],
    put: &[T],
    current: Vec<T>,
    id: impl Fn(&T) -> &String,
) -> Result<Vec<T>, Error> {
    // Fast path: exact same order (99% of single-slide/master/theme undo).
    if order.len() == current.len() && order.iter().zip(&current).all(|(o, c)| id(c) == o) {
        let mut out = current;
        if put.len() <= 4 {
            for item in put {
                let target_id = id(item);
                let idx = out
                    .iter()
                    .position(|c| id(c) == target_id)
                    .ok_or_else(|| Error::not_found("item to restore", target_id))?;
                out[idx] = item.clone();
            }
        } else {
            let put_map: FxHashMap<&str, &T> = put.iter().map(|t| (id(t).as_str(), t)).collect();
            for slot in &mut out {
                if let Some(&item) = put_map.get(id(slot).as_str()) {
                    *slot = item.clone();
                }
            }
        }
        return Ok(out);
    }
    let mut current_map: FxHashMap<String, T> =
        current.into_iter().map(|t| (id(&t).clone(), t)).collect();
    let put_map: FxHashMap<&str, &T> = put.iter().map(|t| (id(t).as_str(), t)).collect();
    order
        .iter()
        .map(|i| {
            put_map
                .get(i.as_str())
                .map(|t| (*t).clone())
                .or_else(|| current_map.remove(i))
                .ok_or_else(|| Error::not_found("item to restore", i))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::template::NewSize;

    #[test]
    fn layout_only_edit_uses_scoped_layout_restore() {
        let mut deck = Deck::create(NewSize::Widescreen).expect("create");
        let ops = Op::list_from_json_str(
            r#"[{"type":"updateLayout","layout":"l2","set":{"name":"Renamed Layout"}}]"#,
        )
        .expect("ops");
        let applied = deck.apply(&ops, &Context::default()).expect("apply");
        let [Op::Restore(r)] = applied.reverse.as_slice() else {
            panic!("expected single restore op");
        };
        assert!(
            r.masters.is_none(),
            "layout-only edit should not clone/restore the entire master"
        );
        let layouts = r.layouts.as_ref().expect("scoped layout restore");
        assert_eq!(layouts.len(), 1);
        assert_eq!(layouts[0].master, "m1");
        assert_eq!(layouts[0].layout.id, "l2");
    }

    #[test]
    fn moved_handles_5000_slides_in_linear_memory() {
        let ids: Vec<String> = (0..5000).map(|i| format!("s{i}")).collect();
        let before: Vec<&str> = ids.iter().map(String::as_str).collect();
        let mut after = before.clone();
        // Move s4999 to front and s100 to end.
        let last = after.pop().unwrap();
        after.insert(0, last);
        let moved_item = after.remove(101);
        after.push(moved_item);
        let result = moved(&before, &after);
        assert_eq!(result.len(), 2);
        assert!(result.contains(&"s4999".to_owned()));
        assert!(result.contains(&"s100".to_owned()));
    }

    #[test]
    fn surgical_text_and_shape_restore_slashes_reverse_bytes_and_roundtrips() {
        let mut deck = Deck::create(NewSize::Widescreen).expect("create");
        let slide_id = deck.slides[0].id.clone();
        // Populate slide with 25 shapes so a full-slide restore would be large.
        let mut add_ops = Vec::new();
        for i in 1..=25 {
            add_ops.push(format!(
                r#"{{"type":"addShape","id":"sh-{i}","on":"{slide_id}","kind":"shape","geometry":"rect","x":{},"y":{},"width":120,"height":60,"text":"Shape number {i} with sample body text"}}"#,
                (i % 5) * 140,
                (i / 5) * 80
            ));
        }
        let add_json = format!("[{}]", add_ops.join(","));
        let ops = Op::list_from_json_str(&add_json).expect("add ops");
        deck.apply(&ops, &Context::default())
            .expect("populate 25 shapes");

        let full_slide_bytes = serde_json::to_string(&deck.slides[0])
            .expect("full slide")
            .len();

        // 1. Single-character text edit -> must produce surgical RestoreText, NOT full Slide!
        let before_text = deck.clone();
        let text_ops =
            Op::list_from_json_str(r#"[{"type":"insertText","target":"sh-5","at":0,"text":"X"}]"#)
                .expect("text op");
        let text_applied = deck
            .apply(&text_ops, &Context::default())
            .expect("text apply");
        let [Op::Restore(r_text)] = text_applied.reverse.as_slice() else {
            panic!("expected single restore op");
        };
        assert!(
            r_text.slides.is_none(),
            "text edit must not serialize whole slide"
        );
        assert!(
            r_text.shapes.is_none(),
            "text-only edit must use RestoreText"
        );
        assert_eq!(r_text.texts.as_ref().map(Vec::len), Some(1));
        let text_rev_json = serde_json::to_string(&text_applied.reverse).expect("rev json");
        assert!(
            text_rev_json.len() * 5 < full_slide_bytes,
            "RestoreText ({} B) should be <20% of full slide ({full_slide_bytes} B)",
            text_rev_json.len()
        );
        // Round-trip reverse through JSON serialization and verify exact deck restoration.
        let parsed_rev = Op::list_from_json_str(&text_rev_json).expect("parse rev");
        deck.apply(&parsed_rev, &Context::default())
            .expect("undo text");
        assert!(decks_plain_eq(&deck, &before_text));

        // 2. Single-shape move/fill edit -> must produce surgical RestoreShape, NOT full Slide!
        let before_move = deck.clone();
        let move_ops = Op::list_from_json_str(
            r#"[{"type":"updateShape","shape":"sh-12","set":{"x":333,"y":222}}]"#,
        )
        .expect("move op");
        let move_applied = deck
            .apply(&move_ops, &Context::default())
            .expect("move apply");
        let [Op::Restore(r_shape)] = move_applied.reverse.as_slice() else {
            panic!("expected single restore op");
        };
        assert!(
            r_shape.slides.is_none(),
            "shape move must not serialize whole slide"
        );
        assert_eq!(r_shape.shapes.as_ref().map(Vec::len), Some(1));
        let shape_rev_json = serde_json::to_string(&move_applied.reverse).expect("shape rev json");
        assert!(
            shape_rev_json.len() * 5 < full_slide_bytes,
            "RestoreShape ({} B) should be <20% of full slide ({full_slide_bytes} B)",
            shape_rev_json.len()
        );
        let parsed_shape_rev = Op::list_from_json_str(&shape_rev_json).expect("parse shape rev");
        deck.apply(&parsed_shape_rev, &Context::default())
            .expect("undo move");
        assert!(decks_plain_eq(&deck, &before_move));
    }

    #[cfg(feature = "views")]
    #[test]
    fn persistent_measure_cache_and_next_id() {
        use crate::display::DisplayOptions;
        use crate::display::text::{FixedMeasurer, Font, Measure, Measurer};
        use std::sync::atomic::{AtomicUsize, Ordering};

        struct CountingMeasurer(AtomicUsize);
        impl Measurer for CountingMeasurer {
            fn measure(&self, text: &str, font: &Font) -> Measure {
                self.0.fetch_add(1, Ordering::Relaxed);
                FixedMeasurer.measure(text, font)
            }
        }

        let mut deck = Deck::create(NewSize::Widescreen).expect("create");
        let slide_id = deck.slides[0].id.clone();
        assert_eq!(deck.next_id("s"), "s2");
        let next_obj = deck.next_id(&format!("{slide_id}-"));
        assert!(next_obj.starts_with(&format!("{slide_id}-")));

        // Add 10 shapes with distinct text.
        let mut adds = Vec::new();
        for i in 1..=10 {
            adds.push(format!(
                r#"{{"type":"addShape","id":"m-{i}","on":"{slide_id}","kind":"shape","geometry":"rect","x":10,"y":{},"width":200,"height":40,"text":"Paragraph {i}"}}"#,
                i * 45
            ));
        }
        let ops = Op::list_from_json_str(&format!("[{}]", adds.join(","))).expect("ops");
        deck.apply(&ops, &Context::default()).expect("apply");

        let counter = CountingMeasurer(AtomicUsize::new(0));
        let opts = DisplayOptions::default();
        deck.display_list(&slide_id, &opts, Some(&counter))
            .expect("first");
        let first_calls = counter.0.load(Ordering::Relaxed);
        assert!(
            first_calls >= 10,
            "expected >=10 measure calls, got {first_calls}"
        );

        // Second call with zero edits: 0 measure calls!
        counter.0.store(0, Ordering::Relaxed);
        deck.display_list(&slide_id, &opts, Some(&counter))
            .expect("second");
        assert_eq!(counter.0.load(Ordering::Relaxed), 0);

        // Edit 1 shape: only the 1 edited run misses the persistent cache!
        let edit = Op::list_from_json_str(
            r#"[{"type":"insertText","target":"m-3","at":0,"text":"Edited "}]"#,
        )
        .expect("edit");
        deck.apply(&edit, &Context::default()).expect("apply edit");
        counter.0.store(0, Ordering::Relaxed);
        deck.display_list(&slide_id, &opts, Some(&counter))
            .expect("after edit");
        let edit_calls = counter.0.load(Ordering::Relaxed);
        assert!(
            edit_calls <= 2,
            "expected <=2 measure calls after 1-shape edit, got {edit_calls}"
        );

        // clear_measure_cache forces re-measurement (e.g. when web fonts load).
        deck.clear_measure_cache();
        counter.0.store(0, Ordering::Relaxed);
        deck.display_list(&slide_id, &opts, Some(&counter))
            .expect("after clear");
        assert!(counter.0.load(Ordering::Relaxed) >= 10);
    }
}
