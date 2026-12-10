//! Applying a batch (README, "Operations"; SLIDES-AGENT-002 to -005): every operation or none,
//! the revisions of what changed, change records, and the reverse.
//!
//! The reverse is worked out from what the batch changed, not from each operation: it puts back
//! the slides, masters (with their layouts), themes and deck parts that changed, as they were.
//! So every batch is reversed exactly, whichever operations it holds, and `verify-reverse`
//! checks that it is.

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    clippy::many_single_char_names,
    clippy::similar_names,
    clippy::too_many_lines
)]

use crate::Error;
use crate::model::{Deck, Layout, Master, Owner, Slide, Theme};
use crate::ops::{Applied, Change, Context, DeckParts, Issue, Op, Put, Restore};
use crate::pml::ShapeChoice;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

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
        let result = (|| {
            for op in ops {
                crate::edit::apply(self, op, context, &mut issues)?;
            }
            prune_rels(&before, self);
            check_limits(self)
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
        finish(&before, self, &diff, context);
        let reverse = vec![Op::Restore(Box::new(diff.restore))];
        if verify {
            let mut undone = self.clone();
            undone
                .apply_batch(&reverse, context, false)
                .expect("a reverse applies");
            assert!(
                plain(&undone) == plain(&before),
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

/// The deck without what batches move by themselves: revisions, authors, kept bytes.
fn plain(deck: &Deck) -> Deck {
    let mut d = deck.clone();
    d.revision = 0;
    d.unchanged.clear();
    for s in &mut d.slides {
        s.revision = 0;
        s.updated_by = None;
        s.updated_at = None;
    }
    for m in &mut d.masters {
        m.revision = 0;
        m.updated_by = None;
        m.updated_at = None;
        for l in &mut m.layouts {
            l.revision = 0;
            l.updated_by = None;
            l.updated_at = None;
        }
    }
    d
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

/// The parts a deck holds by path.
fn part_paths(deck: &Deck) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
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
    let now = part_paths(after);
    let gone: BTreeSet<String> = part_paths(before).difference(&now).cloned().collect();
    if gone.is_empty() {
        return;
    }
    let keep = |r: &crate::model::Rel| r.external || !gone.contains(&r.target);
    after.presentation.rels.retain(keep);
    for m in &mut after.masters {
        m.rels.retain(keep);
    }
    for s in &mut after.slides {
        s.rels.retain(keep);
    }
}

pub(crate) struct Diff {
    changes: Vec<Change>,
    restore: Restore,
    slides: BTreeSet<String>,
    layouts: BTreeSet<String>,
    masters: BTreeSet<String>,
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
        && a.layouts
            .iter()
            .map(|l| &l.id)
            .eq(b.layouts.iter().map(|l| &l.id))
}

fn same_master(a: &Master, b: &Master) -> bool {
    same_master_own(a, b)
        && a.layouts.len() == b.layouts.len()
        && a.layouts
            .iter()
            .zip(&b.layouts)
            .all(|(x, y)| same_layout(x, y))
}

fn forget_part(forget: &mut BTreeSet<String>, path: &str) {
    forget.insert(path.to_owned());
    forget.insert(usual_ooxml::opc::rels_path(path));
}

/// The slides whose layouts are among `layouts`.
fn slides_on(deck: &Deck, layouts: &BTreeSet<&str>) -> Vec<String> {
    deck.slides
        .iter()
        .filter(|s| layouts.contains(s.layout.as_str()))
        .map(|s| s.id.clone())
        .collect()
}

fn layouts_of(m: &Master) -> BTreeSet<&str> {
    m.layouts.iter().map(|l| l.id.as_str()).collect()
}

/// The slides that are not in the longest run of slides kept in order: those that moved.
fn moved(before: &[&str], after: &[&str]) -> Vec<String> {
    let (n, m) = (before.len(), after.len());
    let mut t = vec![vec![0u32; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            t[i][j] = if before[i] == after[j] {
                t[i + 1][j + 1] + 1
            } else {
                t[i + 1][j].max(t[i][j + 1])
            };
        }
    }
    let (mut i, mut j) = (0, 0);
    let mut kept = BTreeSet::new();
    while i < n && j < m {
        if before[i] == after[j] {
            kept.insert(before[i]);
            i += 1;
            j += 1;
        } else if t[i + 1][j] >= t[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    after
        .iter()
        .filter(|s| !kept.contains(*s))
        .map(|s| (*s).to_owned())
        .collect()
}

#[allow(clippy::too_many_lines)]
fn diff(before: &Deck, after: &Deck) -> Option<Diff> {
    let mut d = Diff {
        changes: Vec::new(),
        restore: Restore::default(),
        slides: BTreeSet::new(),
        layouts: BTreeSet::new(),
        masters: BTreeSet::new(),
        forget: BTreeSet::new(),
    };

    // Slides.
    let old: BTreeMap<&str, (usize, &Slide)> = before
        .slides
        .iter()
        .enumerate()
        .map(|(i, s)| (s.id.as_str(), (i, s)))
        .collect();
    let new: BTreeMap<&str, &Slide> = after.slides.iter().map(|s| (s.id.as_str(), s)).collect();
    let mut put = Vec::new();
    for (i, s) in before.slides.iter().enumerate() {
        match new.get(s.id.as_str()) {
            None => {
                d.changes.push(record(
                    "slide.removed",
                    json!({ "slide": s.id, "index": i }),
                ));
                put.push(s.clone());
            }
            Some(n) if !same_slide(s, n) => {
                put.push(s.clone());
                d.slides.insert(s.id.clone());
                for path in [&s.path, &n.path] {
                    forget_part(&mut d.forget, path);
                }
                for p in s.notes.iter().chain(&n.notes) {
                    forget_part(&mut d.forget, &p.path);
                }
                for p in s.comments.iter().chain(&n.comments) {
                    forget_part(&mut d.forget, &p.path);
                }
                for p in s.threads.iter().chain(&n.threads) {
                    forget_part(&mut d.forget, &p.path);
                }
                slide_records((before, after), s, n, &mut d.changes);
            }
            Some(_) => {}
        }
    }
    for (i, s) in after.slides.iter().enumerate() {
        if !old.contains_key(s.id.as_str()) {
            d.slides.insert(s.id.clone());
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
    // The list itself: what the presentation's slide list writes.
    let slide_set_changed = before.slides.len() != after.slides.len()
        || order_changed
        || after
            .slides
            .iter()
            .any(|s| !old.contains_key(s.id.as_str()))
        || before
            .slides
            .iter()
            .any(|s| !new.contains_key(s.id.as_str()));
    if slide_set_changed || !put.is_empty() {
        d.restore.slides = Some(Put {
            order: before.slides.iter().map(|s| s.id.clone()).collect(),
            put,
        });
    }

    // Masters and layouts.
    let old_m: BTreeMap<&str, &Master> =
        before.masters.iter().map(|m| (m.id.as_str(), m)).collect();
    let new_m: BTreeMap<&str, &Master> = after.masters.iter().map(|m| (m.id.as_str(), m)).collect();
    let mut put = Vec::new();
    for m in &before.masters {
        match new_m.get(m.id.as_str()) {
            None => {
                d.changes
                    .push(record("master.removed", json!({ "master": m.id })));
                put.push(m.clone());
            }
            Some(n) if !same_master(m, n) => {
                put.push(m.clone());
                if !same_master_own(m, n) {
                    d.masters.insert(m.id.clone());
                    forget_part(&mut d.forget, &m.path);
                    forget_part(&mut d.forget, &n.path);
                    d.changes.push(record(
                        "master.changed",
                        json!({ "master": m.id, "affects": slides_on(after, &layouts_of(n)) }),
                    ));
                }
                let olds: BTreeMap<&str, &Layout> =
                    m.layouts.iter().map(|l| (l.id.as_str(), l)).collect();
                for l in &n.layouts {
                    match olds.get(l.id.as_str()) {
                        None => {
                            d.layouts.insert(l.id.clone());
                            d.changes.push(record(
                                "layout.created",
                                json!({ "layout": l.id, "master": n.id }),
                            ));
                        }
                        Some(o) if !same_layout(o, l) => {
                            d.layouts.insert(l.id.clone());
                            forget_part(&mut d.forget, &o.path);
                            forget_part(&mut d.forget, &l.path);
                            let affects = slides_on(after, &BTreeSet::from([l.id.as_str()]));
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
            Some(_) => {}
        }
    }
    for m in &after.masters {
        if !old_m.contains_key(m.id.as_str()) {
            d.masters.insert(m.id.clone());
            d.layouts.extend(m.layouts.iter().map(|l| l.id.clone()));
            d.changes
                .push(record("master.created", json!({ "master": m.id })));
        }
    }
    let masters_order_changed = before
        .masters
        .iter()
        .map(|m| &m.id)
        .ne(after.masters.iter().map(|m| &m.id));
    if masters_order_changed || !put.is_empty() {
        d.restore.masters = Some(Put {
            order: before.masters.iter().map(|m| m.id.clone()).collect(),
            put,
        });
    }

    // Themes.
    let new_t: BTreeMap<&str, &Theme> = after.themes.iter().map(|t| (t.id.as_str(), t)).collect();
    let mut put = Vec::new();
    for t in &before.themes {
        match new_t.get(t.id.as_str()) {
            Some(n) if *n == t => {}
            n => {
                put.push(t.clone());
                forget_part(&mut d.forget, &t.path);
                if n.is_some() {
                    let layouts: BTreeSet<&str> = after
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
    let themes_order_changed = before
        .themes
        .iter()
        .map(|t| &t.id)
        .ne(after.themes.iter().map(|t| &t.id));
    if themes_order_changed || !put.is_empty() {
        d.restore.themes = Some(Put {
            order: before.themes.iter().map(|t| t.id.clone()).collect(),
            put,
        });
    }

    // The deck's other parts.
    let (parts, fields) = deck_parts(before, after, &mut d.forget);
    if !fields.is_empty() {
        d.changes
            .push(record("deck.meta", json!({ "fields": fields })));
    }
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
    // What presentation.xml and its relationships are written from.
    let presentation_changed = slide_set_changed
        || masters_order_changed
        || before.presentation != after.presentation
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
        && d.restore.masters.is_none()
        && d.restore.themes.is_none()
        && d.restore.deck.is_none();
    (!nothing).then_some(d)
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
    part!(size, Some("size"));
    part!(notes_size, Some("size"));
    part!(sections, Some("sections"));
    part!(sections_kept, Some("sections"));
    part!(shows, Some("shows"));
    part!(properties, Some("properties"));
    part!(show_settings, Some("showSettings"));
    part!(presentation, None::<&'static str>);
    part!(notes_master, None::<&'static str>);
    part!(handout_master, None::<&'static str>);
    part!(assets, None::<&'static str>);
    part!(comment_authors, None::<&'static str>);
    part!(authors, None::<&'static str>);
    part!(table_styles, None::<&'static str>);
    part!(kept, None::<&'static str>);
    part!(charts, None::<&'static str>);
    part!(package, None::<&'static str>);
    if before.properties != after.properties
        && let Some(p) = &after.properties
    {
        forget_part(forget, &p.path);
    }
    if before.show_settings != after.show_settings
        && let Some(p) = &after.show_settings
    {
        forget_part(forget, &p.path);
    }
    if before.comment_authors != after.comment_authors
        && let Some(p) = &after.comment_authors
    {
        forget_part(forget, &p.path);
    }
    if before.authors != after.authors
        && let Some(p) = &after.authors
    {
        forget_part(forget, &p.path);
    }
    if before.notes_master != after.notes_master
        && let Some(p) = &after.notes_master
    {
        forget_part(forget, &p.path);
    }
    if before.table_styles != after.table_styles
        && let Some(p) = &after.table_styles
    {
        forget_part(forget, &p.path);
    }
    for c in &after.charts {
        if !before.charts.contains(c) {
            forget_part(forget, &c.path);
        }
    }
    (any.then(|| Box::new(p)), fields)
}

/// An object with its place: the group it is in and its index there.
struct Placed<'a> {
    shape: &'a ShapeChoice,
    parent: String,
    index: usize,
}

fn flatten<'a>(shapes: &'a [ShapeChoice], parent: &str, out: &mut BTreeMap<String, Placed<'a>>) {
    for (index, s) in shapes.iter().enumerate() {
        if !s.id().is_empty() {
            out.insert(
                s.id().to_owned(),
                Placed {
                    shape: s,
                    parent: parent.to_owned(),
                    index,
                },
            );
        }
        flatten(s.children(), s.id(), out);
    }
}

/// The fields of an object a change record names, as values to compare.
fn shape_fields(deck: &Deck, s: &ShapeChoice) -> Vec<(&'static str, Value)> {
    let v = |x: Option<Value>| x.unwrap_or(Value::Null);
    let nv = s.non_visual();
    // Where it shows: its own box, or the one it inherits.
    let resolved = deck.resolved_shape(s.id()).and_then(|r| r.transform);
    let t = resolved.as_ref().or(s.transform());
    let mut out = vec![
        ("name", v(nv.and_then(|n| n.name.clone()).map(Value::from))),
        ("hidden", v(nv.and_then(|n| n.hidden).map(Value::from))),
        ("altText", v(nv.map(|n| json!([n.title, n.descr])))),
        (
            "x",
            v(t.and_then(|t| t.off.as_deref())
                .and_then(|o| o.x)
                .map(Value::from)),
        ),
        (
            "y",
            v(t.and_then(|t| t.off.as_deref())
                .and_then(|o| o.y)
                .map(Value::from)),
        ),
        (
            "width",
            v(t.and_then(|t| t.ext.as_deref())
                .and_then(|e| e.cx)
                .map(Value::from)),
        ),
        (
            "height",
            v(t.and_then(|t| t.ext.as_deref())
                .and_then(|e| e.cy)
                .map(Value::from)),
        ),
        ("rotation", v(t.and_then(|t| t.rot).map(Value::from))),
        ("flipH", v(t.and_then(|t| t.flip_h).map(Value::from))),
        ("flipV", v(t.and_then(|t| t.flip_v).map(Value::from))),
        (
            "placeholder",
            serde_json::to_value(s.placeholder()).unwrap_or_default(),
        ),
    ];
    if let Some(p) = s.shape_props() {
        out.push((
            "geometry",
            serde_json::to_value(&p.geometry).unwrap_or_default(),
        ));
        out.push(("fill", serde_json::to_value(&p.fill).unwrap_or_default()));
        out.push(("line", serde_json::to_value(&p.ln).unwrap_or_default()));
        out.push((
            "effects",
            serde_json::to_value(&p.effects).unwrap_or_default(),
        ));
    }
    match s {
        ShapeChoice::Shape(sp) => {
            out.push(("style", serde_json::to_value(&sp.style).unwrap_or_default()));
            out.push((
                "locks",
                serde_json::to_value(sp.nv.as_deref().and_then(|n| n.c_nv_sp_pr.as_deref()))
                    .unwrap_or_default(),
            ));
            if sp.use_bg_fill.is_some() {
                out.push(("fill", json!("background")));
            }
        }
        ShapeChoice::Picture(p) => {
            out.push((
                "picture",
                serde_json::to_value(&p.blip_fill).unwrap_or_default(),
            ));
            out.push((
                "locks",
                serde_json::to_value(p.nv.as_deref().and_then(|n| n.c_nv_pic_pr.as_deref()))
                    .unwrap_or_default(),
            ));
        }
        ShapeChoice::Group(g) => {
            out.push((
                "fill",
                serde_json::to_value(g.grp_sp_pr.as_deref().map(|p| &p.fill)).unwrap_or_default(),
            ));
            out.push((
                "locks",
                serde_json::to_value(g.nv.as_deref().and_then(|n| n.c_nv_grp_sp_pr.as_deref()))
                    .unwrap_or_default(),
            ));
        }
        ShapeChoice::Frame(f) => {
            let table = f
                .graphic
                .as_deref()
                .and_then(|g| g.data.as_deref())
                .and_then(|d| d.table.as_deref())
                .map(|t| {
                    let mut t = t.clone();
                    for r in &mut t.rows {
                        for c in &mut r.cells {
                            c.tx_body = None;
                        }
                    }
                    t
                });
            out.push(("table", serde_json::to_value(table).unwrap_or_default()));
        }
        _ => {}
    }
    out
}

/// The text of an object: its body, or its table's cells' bodies.
fn shape_text(s: &ShapeChoice) -> Value {
    match s {
        ShapeChoice::Shape(sp) => serde_json::to_value(&sp.tx_body).unwrap_or_default(),
        ShapeChoice::Frame(f) => {
            let cells: Vec<Value> = f
                .graphic
                .as_deref()
                .and_then(|g| g.data.as_deref())
                .and_then(|d| d.table.as_deref())
                .map(|t| {
                    t.rows
                        .iter()
                        .flat_map(|r| {
                            r.cells
                                .iter()
                                .map(|c| serde_json::to_value(&c.tx_body).unwrap_or_default())
                        })
                        .collect()
                })
                .unwrap_or_default();
            Value::Array(cells)
        }
        _ => Value::Null,
    }
}

/// The records of an owner's objects: created, removed, changed (with fields) and text.
fn object_records(
    decks: (&Deck, &Deck),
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
                json!({ "shape": id, "on": on, "kind": crate::reads::object_kind(p.shape) }),
            ));
        }
    }
    for (id, p) in &b {
        let Some(o) = a.get(id) else {
            out.push(record(
                "shape.created",
                json!({ "shape": id, "on": on, "kind": crate::reads::object_kind(p.shape) }),
            ));
            continue;
        };
        if o.shape == p.shape && o.parent == p.parent && o.index == p.index {
            continue;
        }
        let mut fields: Vec<&str> = Vec::new();
        for ((name, x), (_, y)) in shape_fields(decks.0, o.shape)
            .into_iter()
            .zip(shape_fields(decks.1, p.shape))
        {
            if x != y && !fields.contains(&name) {
                fields.push(name);
            }
        }
        if o.parent != p.parent {
            fields.push("group");
        }
        let text_changed = shape_text(o.shape) != shape_text(p.shape);
        if text_changed {
            out.push(record("text.changed", json!({ "target": id, "on": on })));
        }
        if o.index != p.index && o.parent == p.parent {
            // Moving in the stack moves others too: only the one whose neighbours changed.
            let neighbours = |list: &BTreeMap<String, Placed<'_>>, pl: &Placed<'_>| {
                let mut ids: Vec<(&usize, &String)> = list
                    .iter()
                    .filter(|(_, q)| q.parent == pl.parent)
                    .map(|(i, q)| (&q.index, i))
                    .collect();
                ids.sort();
                let at = ids.iter().position(|(i, _)| **i == pl.index).unwrap_or(0);
                (
                    at.checked_sub(1)
                        .and_then(|i| ids.get(i))
                        .map(|x| x.1.clone()),
                    ids.get(at + 1).map(|x| x.1.clone()),
                )
            };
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
    let bg = |x: &Slide| x.xml.c_sld.as_deref().and_then(|c| c.bg.clone());
    if bg(s) != bg(n) {
        fields.push("background");
    }
    let effect = |x: &Slide| {
        x.xml
            .transition
            .as_deref()
            .and_then(|t| t.transition())
            .map(|t| {
                let mut t = t.clone();
                t.adv_click = None;
                t.adv_tm = None;
                t
            })
    };
    let advance = |x: &Slide| {
        x.xml
            .transition
            .as_deref()
            .and_then(|t| t.transition())
            .map(|t| (t.adv_click, t.adv_tm))
    };
    if effect(s) != effect(n) {
        fields.push("transition");
    }
    if advance(s) != advance(n) {
        fields.push("advance");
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
        // A thread changes with its replies.
        let ids = |x: &Slide| -> Vec<(String, Value)> {
            let legacy = x
                .comments
                .iter()
                .flat_map(|c| c.xml.comments.iter())
                .map(|c| (c.id.clone(), serde_json::to_value(c).unwrap_or_default()));
            let modern = x
                .threads
                .iter()
                .flat_map(|c| c.xml.comments.iter())
                .map(|c| (c.id.clone(), serde_json::to_value(c).unwrap_or_default()));
            legacy.chain(modern).collect()
        };
        let (a, b) = (ids(s), ids(n));
        for (id, v) in &b {
            match a.iter().find(|(i, _)| i == id) {
                None => out.push(record(
                    "comment.created",
                    json!({ "comment": id, "on": s.id }),
                )),
                Some((_, w)) if w != v => out.push(record(
                    "comment.changed",
                    json!({ "comment": id, "on": s.id }),
                )),
                Some(_) => {}
            }
        }
        for (id, _) in &a {
            if !b.iter().any(|(i, _)| i == id) {
                out.push(record(
                    "comment.removed",
                    json!({ "comment": id, "on": s.id }),
                ));
            }
        }
    }
}

/// Revisions, authors and the kept bytes of what changed.
fn finish(before: &Deck, after: &mut Deck, d: &Diff, context: &Context) {
    for s in &mut after.slides {
        if d.slides.contains(&s.id) {
            s.revision = before.slide(&s.id).map_or(1, |b| b.revision + 1);
            s.updated_by = Some(context.author.clone());
            s.updated_at = Some(context.at);
        }
    }
    for m in &mut after.masters {
        if d.masters.contains(&m.id) {
            m.revision = before.master(&m.id).map_or(1, |b| b.revision + 1);
            m.updated_by = Some(context.author.clone());
            m.updated_at = Some(context.at);
        }
        for l in &mut m.layouts {
            if d.layouts.contains(&l.id) {
                l.revision = before.layout(&l.id).map_or(1, |(_, b)| b.revision + 1);
                l.updated_by = Some(context.author.clone());
                l.updated_at = Some(context.at);
            }
        }
    }
    after.revision = before.revision + 1;
    for path in &d.forget {
        after.unchanged.remove(path);
    }
}

/// Applies a reverse: puts back what it holds.
pub(crate) fn restore(deck: &mut Deck, r: &Restore) -> Result<(), Error> {
    if let Some(p) = &r.slides {
        deck.slides = put_back(&p.order, &p.put, std::mem::take(&mut deck.slides), |s| {
            &s.id
        })?;
    }
    if let Some(p) = &r.masters {
        deck.masters = put_back(&p.order, &p.put, std::mem::take(&mut deck.masters), |m| {
            &m.id
        })?;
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
    Ok(())
}

fn put_back<T: Clone>(
    order: &[String],
    put: &[T],
    current: Vec<T>,
    id: impl Fn(&T) -> &String,
) -> Result<Vec<T>, Error> {
    let mut current: BTreeMap<String, T> =
        current.into_iter().map(|t| (id(&t).clone(), t)).collect();
    let put: BTreeMap<&String, &T> = put.iter().map(|t| (id(t), t)).collect();
    order
        .iter()
        .map(|i| {
            put.get(i)
                .map(|t| (*t).clone())
                .or_else(|| current.remove(i))
                .ok_or_else(|| Error::not_found("item to restore", i))
        })
        .collect()
}
