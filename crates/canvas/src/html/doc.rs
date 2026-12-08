//! The frame document: its source, its tree and its element ids (CANVAS-EL-005, -008), and the
//! write pipeline every operation ends in: limits, parse stability (CANVAS-EL-014), locks
//! (CANVAS-EL-012), inline data (CANVAS-AGENT-021), change records and the exact reverse.

use std::collections::{BTreeMap, BTreeSet};

use super::builder::{FragmentContext, parse_document};
use super::error::{Budget, HtmlError, Issue, limits};
use super::forms::FormContext;
use super::guard::{check_inline_data, repair_escaped};
use super::ident::{self, Region, parse_element_id};
use super::ops::{Applied, ElementChanges, ElementOp, ElementRef, RenamedId, SourceEdit};
use super::tree::{DOCUMENT, NodeData, NodeId, Tree};

/// One frame's HTML: the stored source (byte-exact), its element tree, and its element ids.
#[derive(Debug, Clone)]
pub struct FrameDoc {
    pub(crate) source: String,
    pub(crate) tree: Tree,
    pub(crate) next_id: u32,
    pub(crate) by_id: BTreeMap<u32, NodeId>,
}

/// What an operation is applied with, from the batch around it.
pub struct Env<'a> {
    /// The batch's parse and write budget.
    pub budget: &'a mut Budget,
    /// Ids the batch created so far, in order: what `{ new: n }` names.
    pub created: &'a [String],
    /// The frame is locked (CANVAS-MODEL): every element is locked.
    pub frame_locked: bool,
    /// A consequential rewrite (CANVAS-AGENT-001): locks do not refuse it.
    pub consequential: bool,
    /// Further text the frame held before the batch (its render form's composed blocks), for
    /// the inline-data rule; the source before the operation is always held.
    pub held: &'a [&'a str],
    /// Lazy supplier for composed held blocks, called only when the edit could add inline data.
    pub held_extra: Option<&'a dyn Fn() -> Vec<String>>,
    /// Data the frame held and lost earlier in the session (its retired data, CANVAS-AGENT-021):
    /// held as well, but for a reverse only (`restoreRegion`, `restoreAttributes`, `setDocument`
    /// with `ids`), so that undo is never refused for data the frame had.
    pub retired: &'a [&'a str],
    /// The context of the render form, for `replaceText` (CANVAS-AGENT-015).
    pub forms: Option<&'a FormContext<'a>>,
    /// The ids of the change the batch is part of (CHANGE-ID-001); without one, new elements
    /// take the frame's counter.
    pub fresh: Option<&'a mut ChangeIds>,
}

impl std::fmt::Debug for Env<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Env")
            .field("budget", &self.budget)
            .field("created", &self.created)
            .field("frame_locked", &self.frame_locked)
            .field("consequential", &self.consequential)
            .finish_non_exhaustive()
    }
}

impl<'a> Env<'a> {
    pub fn new(budget: &'a mut Budget) -> Self {
        Env {
            budget,
            created: &[],
            frame_locked: false,
            consequential: false,
            held: &[],
            held_extra: None,
            retired: &[],
            forms: None,
            fresh: None,
        }
    }
}

/// How a whole-document write is checked for inline data.
#[derive(Debug, Clone, Copy)]
pub enum InlineCheck<'a> {
    /// Not checked (a restoring write).
    Skip,
    /// The new document against the frame's forms before it.
    Whole,
    /// A stream chunk: `submitted` (the stream's last 4,096 characters and the chunk) against
    /// `held` (the stream base's forms).
    Stream {
        submitted: &'a str,
        held: &'a [&'a str],
    },
}

/// Options of a whole-document write ([`FrameDoc::write_document`]).
#[derive(Debug, Clone, Copy)]
pub struct WriteOptions<'a> {
    /// Decode wholly escaped markup (CANVAS-AGENT-023).
    pub repair_escaped: bool,
    /// Refuse changes to locked elements (CANVAS-EL-012).
    pub check_locks: bool,
    pub inline: InlineCheck<'a>,
    /// Say how many elements got new ids when the write carried no `data-uo-id`
    /// (`element_ids_assigned`, CANVAS-EL-007).
    pub report_fresh: bool,
}

impl Default for WriteOptions<'_> {
    fn default() -> Self {
        WriteOptions {
            repair_escaped: true,
            check_locks: true,
            inline: InlineCheck::Whole,
            report_fresh: true,
        }
    }
}

/// A parsed result waiting for the checks.
pub(crate) struct Draft {
    pub source: String,
    /// The parse of `source`, element ids set (0 for a fresh one).
    pub tree: Tree,
    pub issues: Vec<Issue>,
    pub renamed: Vec<RenamedId>,
}

pub(crate) enum InlineMode<'a> {
    Skip,
    Source,
    /// As `Source`, with the retired data held too: a reverse's check.
    Restore,
    Given(&'a str, &'a [&'a str]),
}

pub(crate) struct Finish<'a> {
    pub inline: InlineMode<'a>,
    pub locks: bool,
    /// The replaced region's old ids, for the region rule of locks.
    pub region: Option<BTreeSet<u32>>,
    /// The reverse, when not the default restoring edit.
    pub reverse: Option<Vec<ElementOp>>,
    /// Elements whose own `data-uo-locked` may change although they are locked.
    pub lock_attr_exempt: bool,
    /// Put a guard of the whole frame as written before the given reverse.
    pub state_guard: bool,
}

impl Default for Finish<'_> {
    fn default() -> Self {
        Finish {
            inline: InlineMode::Source,
            locks: true,
            region: None,
            reverse: None,
            lock_attr_exempt: false,
            state_guard: false,
        }
    }
}

/// Formats an element id.
pub fn element_id(n: u32) -> String {
    format!("e{n}")
}

/// The first element id a change works out (CHANGE-ID-001). A frame's counter gives the ids
/// below it, changes those from it up, so the two never meet.
pub const CHANGE_IDS: u32 = 1 << 31;

/// Where the element ids a change creates in one frame come from (CHANGE-ID-001): a place in
/// `e2147483648`–`e4294967295` worked out from the change's ID and the frame's, and the ids
/// after it, one by one, passing any an element of the frame has. The same change gives the
/// same ids on every copy; two changes start about two billion ids apart on average, so their
/// ids meet only by a chance too small to count, and runs of them stay short to store.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChangeIds {
    start: u32,
    /// How many ids from `start` were given or passed.
    used: u32,
}

/// FNV-1a over the parts, each ended by a byte no UTF-8 text has, then `SplitMix64`'s finalizer.
pub(crate) fn hash_parts(parts: &[&[u8]]) -> u64 {
    let mut hash: u64 = 0xCBF2_9CE4_8422_2325;
    for part in parts {
        for &byte in part.iter().chain(&[0xFF]) {
            hash = (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01B3);
        }
    }
    let mut z = hash;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// The change id at `offset` past `start`, going round within the changes' ids.
fn change_id_at(start: u32, offset: u32) -> u32 {
    CHANGE_IDS | (start.wrapping_add(offset) & (CHANGE_IDS - 1))
}

impl ChangeIds {
    pub fn new(change: &str, frame: &str) -> Self {
        Self::from_hash(hash_parts(&[change.as_bytes(), frame.as_bytes()]))
    }

    /// The ids of the elements a stream's chunks make in a frame, `change` the change that
    /// began the stream: apart from the ids that change gives itself.
    pub fn stream(change: &str, frame: &str) -> Self {
        Self::from_hash(hash_parts(&[
            b"stream",
            change.as_bytes(),
            frame.as_bytes(),
        ]))
    }

    fn from_hash(hash: u64) -> Self {
        #[allow(clippy::cast_possible_truncation)]
        let start = (hash as u32) & (CHANGE_IDS - 1);
        Self { start, used: 0 }
    }

    /// Gives each element of `tree` with no id the next of the change's ids no element has.
    pub(crate) fn assign(&mut self, tree: &mut Tree) -> Result<(), HtmlError> {
        let elements: Vec<NodeId> = tree.elements().collect();
        let taken: BTreeSet<u32> = elements
            .iter()
            .map(|&n| tree.el(n).id)
            .filter(|&id| id >= CHANGE_IDS)
            .collect();
        for n in elements {
            if tree.el(n).id != 0 {
                continue;
            }
            loop {
                if self.used == CHANGE_IDS {
                    return Err(HtmlError::too_large(
                        "this change has used up the element ids it can give",
                    ));
                }
                let id = change_id_at(self.start, self.used);
                self.used += 1;
                if !taken.contains(&id) {
                    tree.el_mut(n).id = id;
                    break;
                }
            }
        }
        Ok(())
    }
}

/// Gives each element with no id the next from the counter `from`; the counter after. The
/// counter never wraps: when it would reach the changes' ids ([`CHANGE_IDS`]), nothing is
/// given and `too_large` says so.
pub(crate) fn assign_fresh(tree: &mut Tree, from: u32) -> Result<u32, HtmlError> {
    let elements: Vec<NodeId> = tree.elements().collect();
    let fresh = elements.iter().filter(|&&n| tree.el(n).id == 0).count();
    if u64::from(from) + fresh as u64 > u64::from(CHANGE_IDS) {
        return Err(HtmlError::too_large(
            "this frame has used up its element ids (nextElementId)",
        ));
    }
    let mut next = from;
    for n in elements {
        let e = tree.el_mut(n);
        if e.id == 0 {
            e.id = next;
            next += 1;
        }
    }
    Ok(next)
}

pub(crate) fn index_ids(tree: &Tree) -> BTreeMap<u32, NodeId> {
    tree.elements().map(|n| (tree.el(n).id, n)).collect()
}

impl FrameDoc {
    /// An empty frame: no source, the implied `html`, `head` and `body` as `e1`–`e3`.
    pub fn empty() -> FrameDoc {
        let mut tree = parse_document("");
        // Three elements from 1 always fit.
        let next = assign_fresh(&mut tree, 1).unwrap_or(4);
        let by_id = index_ids(&tree);
        FrameDoc {
            source: String::new(),
            tree,
            next_id: next,
            by_id,
        }
    }

    /// A new frame from HTML (frame creation): the write rules of a whole-document write, ids
    /// from `e1`, nothing held before it.
    ///
    /// # Errors
    ///
    /// `too_large` past the limits, `inline_data` when the HTML embeds base64 data.
    pub fn create(html: &str, env: &mut Env) -> Result<(FrameDoc, Vec<Issue>), HtmlError> {
        if html.len() > limits::OP_HTML_BYTES {
            return Err(HtmlError::too_large(
                "the HTML is over 3,000,000 bytes; a frame's source may be at most 3,000,000 bytes",
            ));
        }
        let mut issues = Vec::new();
        let (text, repaired) = repair_escaped(html);
        if repaired {
            issues.push(escaped_issue());
        }
        let stripped = ident::strip(&text, None, env.budget)?;
        issues.extend(stripped.issues);
        for claim in stripped.claims.values() {
            issues.push(ident::dropped_issue(claim));
        }
        let source = stripped.text;
        check_source_size(&source)?;
        let mut tree = match stripped.tree {
            Some(tree) => tree,
            None => ident::parse(&source, None, env.budget)?,
        };
        check_count(&tree)?;
        if super::guard::may_have_inline_data(&source) {
            let extra = env.held_extra.map(|f| f());
            if let Some(extra) = &extra {
                let mut held: Vec<&str> = env.held.to_vec();
                held.extend(extra.iter().map(String::as_str));
                check_inline_data(&source, held.as_slice())?;
            } else {
                check_inline_data(&source, env.held)?;
            }
        }
        env.budget.write(source.len())?;
        let next = assign_fresh(&mut tree, 1)?;
        let by_id = index_ids(&tree);
        Ok((
            FrameDoc {
                source,
                tree,
                next_id: next,
                by_id,
            },
            issues,
        ))
    }

    /// Opens a stored frame: its source, its `elementIds` runs and `nextElementId`. A side list
    /// that does not fit the tree gives fresh ids from the counter; the second value says so.
    ///
    /// # Errors
    ///
    /// `too_large` when the budget cannot parse it.
    pub fn open(
        source: String,
        element_ids: &[[u32; 2]],
        next_element_id: u32,
        budget: &mut Budget,
    ) -> Result<(FrameDoc, bool), HtmlError> {
        let mut tree = ident::parse_uncapped(&source, budget)?;
        let elements: Vec<NodeId> = tree.elements().collect();
        let next = next_element_id.max(1);
        let ids = expand_runs(element_ids, elements.len(), next);
        let reset = ids.is_none();
        let next = match ids {
            Some(ids) => {
                for (&n, id) in elements.iter().zip(ids) {
                    tree.el_mut(n).id = id;
                }
                next
            }
            // A stored counter too high for the elements to number: the file is refused.
            None => assign_fresh(&mut tree, next)
                .map_err(|e| HtmlError::new("invalid_file", e.message().to_string()))?,
        };
        let by_id = index_ids(&tree);
        Ok((
            FrameDoc {
                source,
                tree,
                next_id: next,
                by_id,
            },
            reset,
        ))
    }

    /// The source form: the stored bytes (CANVAS-EL-008).
    pub fn source(&self) -> &str {
        &self.source
    }

    /// The element tree.
    pub fn tree(&self) -> &Tree {
        &self.tree
    }

    /// `nextElementId`.
    pub fn next_element_id(&self) -> u32 {
        self.next_id
    }

    /// Whether the frame ever gave an id: below its counter, or worked out by a change
    /// (CHANGE-ID-001), which is not counted.
    pub(crate) fn issued(&self, id: u32) -> bool {
        issued(id, self.next_id)
    }

    /// `elementIds`: the ids in tree order as runs `[[start, count], …]`.
    pub fn element_id_runs(&self) -> Vec<[u32; 2]> {
        runs_of(self.tree.elements().map(|n| self.tree.el(n).id))
    }

    /// The number of elements.
    pub fn element_count(&self) -> usize {
        self.by_id.len()
    }

    /// The node of an element id.
    ///
    /// # Errors
    ///
    /// `not_found` when it is not an element of this frame.
    pub fn node(&self, id: &str) -> Result<NodeId, HtmlError> {
        parse_element_id(id)
            .and_then(|n| self.by_id.get(&n).copied())
            .ok_or_else(|| HtmlError::not_found(format!("{id} is not an element of this frame")))
    }

    /// The node an element reference names.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown id or a `{ new: n }` past what the batch created.
    pub fn resolve(&self, r: &ElementRef, created: &[String]) -> Result<NodeId, HtmlError> {
        match r {
            ElementRef::Id(id) => self.node(id),
            ElementRef::New { new } => match created.get(*new) {
                Some(id) => self.node(id),
                None => Err(HtmlError::not_found(format!(
                    "{{ new: {new} }} names no element this batch created"
                ))),
            },
        }
    }

    /// The id of an element node (`e12`).
    pub fn id_of(&self, node: NodeId) -> String {
        element_id(self.tree.el(node).id)
    }

    pub(crate) fn fragment_context(&self, node: NodeId) -> FragmentContext {
        let e = self.tree.el(node);
        let mut in_form = false;
        let mut n = Some(node);
        while let Some(x) = n {
            if self.tree.is_html(x, "form") {
                in_form = true;
                break;
            }
            n = self.tree.parent_element(x);
        }
        FragmentContext {
            ns: e.ns,
            name: e.name.clone(),
            html_integration: e.html_integration,
            in_form,
            quirks: self.tree.quirks,
        }
    }

    /// Replaces the whole document (`setDocument`, CANVAS-EL-031): the parse of the written
    /// text is the tree, identity follows CANVAS-EL-007, and `ids` restores given ids. Streams
    /// and find and replace use it with their own options.
    ///
    /// # Errors
    ///
    /// `too_large`, `invalid_value` (bad `ids`), `locked`, `inline_data`.
    pub fn write_document(
        &mut self,
        frame: &str,
        html: &str,
        ids: Option<&[String]>,
        env: &mut Env,
        opts: &WriteOptions,
    ) -> Result<Applied, HtmlError> {
        self.write_document_sized(frame, html, ids, env, opts, true)
    }

    /// The reverse of a whole-document write (CANVAS-EL-031): a `restoreRegion` that changes
    /// nothing but is refused with `conflict` unless the whole frame is as the write left it,
    /// then `setDocument` with the old source and ids.
    // spec: the guard first, so that a `setDocument` reverse never undoes later writes too.
    fn document_reverse(&self, frame: &str) -> ElementOp {
        ElementOp::SetDocument {
            frame: frame.to_string(),
            html: self.source.clone(),
            ids: Some(
                self.tree
                    .elements()
                    .map(|n| element_id(self.tree.el(n).id))
                    .collect(),
            ),
        }
    }

    /// [`write_document`](Self::write_document); `check_size` off for a text that is a form
    /// of the frame (find and replace), whose stored result the source limit checks, and then
    /// the reverse is a `restoreRegion` rather than `setDocument`.
    pub(crate) fn write_document_sized(
        &mut self,
        frame: &str,
        html: &str,
        ids: Option<&[String]>,
        env: &mut Env,
        opts: &WriteOptions,
        check_size: bool,
    ) -> Result<Applied, HtmlError> {
        if check_size && html.len() > limits::OP_HTML_BYTES {
            return Err(HtmlError::too_large(
                "the HTML is over 3,000,000 bytes; write it in smaller steps",
            ));
        }
        let mut issues = Vec::new();
        let text = if opts.repair_escaped && ids.is_none() {
            let (text, repaired) = repair_escaped(html);
            if repaired {
                issues.push(escaped_issue());
            }
            text
        } else {
            html.to_string()
        };
        let stripped = ident::strip(&text, None, env.budget)?;
        issues.extend(stripped.issues);
        let source = stripped.text;
        check_source_size(&source)?;
        let mut tree = match stripped.tree {
            Some(tree) => tree,
            None => ident::parse(&source, None, env.budget)?,
        };
        check_count(&tree)?;
        let elements: Vec<NodeId> = tree.elements().collect();
        if let Some(ids) = ids {
            let all: BTreeSet<u32> = self.by_id.keys().copied().collect();
            let given = self.restoring_ids(ids, elements.len(), Some(&all))?;
            for (&n, id) in elements.iter().zip(given) {
                tree.el_mut(n).id = id;
            }
        } else {
            let old: Vec<NodeId> = self.tree.elements().collect();
            let region = Region::new(
                &self.tree,
                &self.source,
                0..self.source.len(),
                &old,
                &source,
            );
            let (mut found, more) = ident::identify(
                &tree,
                &elements,
                &stripped.claims,
                source.len(),
                &region,
                None,
            );
            issues.extend(more);
            if stripped.claims.is_empty() && !old.is_empty() {
                ident::match_structure(&self.tree, &tree, &elements, &mut found, &region.ids);
                let fresh = found.iter().filter(|&&id| id == 0).count();
                if opts.report_fresh && fresh > 0 {
                    issues.push(Issue::new(
                        "element_ids_assigned",
                        format!(
                            "{fresh} of {} written elements got new ids: the HTML carried no data-uo-id and they matched no element of the frame. Write the agent form back (readHtml) to keep every id",
                            elements.len()
                        ),
                    ));
                }
            }
            for (&n, id) in elements.iter().zip(found) {
                tree.el_mut(n).id = id;
            }
        }
        // Every setDocument is checked, `ids` or not (CANVAS-AGENT-021); `Skip` is the engine's own.
        let inline = match opts.inline {
            InlineCheck::Skip => InlineMode::Skip,
            InlineCheck::Whole if ids.is_some() => InlineMode::Restore,
            InlineCheck::Whole => InlineMode::Source,
            InlineCheck::Stream { submitted, held } => InlineMode::Given(submitted, held),
        };
        let region: BTreeSet<u32> = self.by_id.keys().copied().collect();
        self.finish(
            frame,
            Draft {
                source,
                tree,
                issues,
                renamed: Vec::new(),
            },
            env,
            Finish {
                inline,
                locks: opts.check_locks,
                region: Some(region),
                reverse: check_size.then(|| vec![self.document_reverse(frame)]),
                lock_attr_exempt: false,
                state_guard: check_size,
            },
        )
    }

    /// Ids given to restore elements (`ids` of `setDocument` and `insertElements`): each issued
    /// and not used now (outside `freed`, the ids the write removes).
    pub(crate) fn restoring_ids(
        &self,
        ids: &[String],
        count: usize,
        freed: Option<&BTreeSet<u32>>,
    ) -> Result<Vec<u32>, HtmlError> {
        if ids.len() != count {
            return Err(HtmlError::invalid_value(format!(
                "ids lists {} ids for {count} new elements",
                ids.len()
            )));
        }
        let mut seen = BTreeSet::new();
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            let Some(n) = parse_element_id(id) else {
                return Err(HtmlError::invalid_value(format!(
                    "{id} is not an element id"
                )));
            };
            let used = self.by_id.contains_key(&n) && freed.is_none_or(|f| !f.contains(&n));
            if !self.issued(n) || used || !seen.insert(n) {
                return Err(HtmlError::invalid_value(format!(
                    "{id} cannot be restored: it was never issued in this frame, or an element has it"
                )));
            }
            out.push(n);
        }
        Ok(out)
    }

    /// Applies `restoreHtml`: the edits, then the given ids.
    pub(crate) fn restore(
        &mut self,
        frame: &str,
        edits: &[SourceEdit],
        runs: &[[u32; 2]],
        checked: bool,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        let mut source = self.source.clone();
        for e in edits {
            let end = e.offset.checked_add(e.length);
            match end {
                Some(end)
                    if end <= source.len()
                        && source.is_char_boundary(e.offset)
                        && source.is_char_boundary(end) =>
                {
                    source.replace_range(e.offset..end, &e.text);
                }
                _ => {
                    return Err(HtmlError::invalid_value(
                        "restoreHtml edits do not fit this frame's source",
                    ));
                }
            }
        }
        check_source_size(&source)?;
        let mut tree = ident::parse(&source, None, env.budget)?;
        check_count(&tree)?;
        let elements: Vec<NodeId> = tree.elements().collect();
        let Some(ids) = expand_runs(runs, elements.len(), u32::MAX) else {
            return Err(HtmlError::invalid_value(
                "restoreHtml ids do not fit the restored tree",
            ));
        };
        if ids.iter().any(|&id| !self.issued(id)) {
            return Err(HtmlError::invalid_value(
                "restoreHtml names ids this frame never issued",
            ));
        }
        for (&n, id) in elements.iter().zip(ids) {
            tree.el_mut(n).id = id;
        }
        self.finish(
            frame,
            Draft {
                source,
                tree,
                issues: Vec::new(),
                renamed: Vec::new(),
            },
            env,
            Finish {
                // A routable restore (restoreRegion's fast path) is checked like any write
                // (CANVAS-AGENT-021); only the engine's own restoreHtml is not.
                inline: if checked {
                    InlineMode::Restore
                } else {
                    InlineMode::Skip
                },
                lock_attr_exempt: true,
                ..Finish::default()
            },
        )
    }

    /// Tries each candidate source in turn: the first whose parse is the intended tree wins,
    /// and its elements take the intended tree's ids.
    #[allow(clippy::unused_self)]
    pub(crate) fn settle(
        &self,
        attempts: Vec<String>,
        intended: &Tree,
        env: &mut Env,
        what: &str,
    ) -> Result<Draft, HtmlError> {
        let mut too_large = None;
        for source in attempts {
            if source.len() > limits::SOURCE_BYTES {
                too_large = Some(size_error());
                continue;
            }
            let mut tree = ident::parse(&source, None, env.budget)?;
            if carry_ids(intended, &mut tree) {
                return Ok(Draft {
                    source,
                    tree,
                    issues: Vec::new(),
                    renamed: Vec::new(),
                });
            }
        }
        Err(too_large.unwrap_or_else(|| {
            HtmlError::invalid_structure(format!(
                "{what}: the HTML would not parse back to the tree this operation makes"
            ))
        }))
    }

    /// The checks every write ends in, then the commit.
    pub(crate) fn finish(
        &mut self,
        frame: &str,
        mut draft: Draft,
        env: &mut Env,
        opts: Finish,
    ) -> Result<Applied, HtmlError> {
        if draft.source == self.source {
            let same = self
                .tree
                .elements()
                .map(|n| self.tree.el(n).id)
                .eq(draft.tree.elements().map(|n| draft.tree.el(n).id));
            if same {
                return Ok(Applied {
                    issues: draft.issues,
                    ..Applied::default()
                });
            }
        }
        check_source_size(&draft.source)?;
        check_count(&draft.tree)?;
        let next = match env.fresh.as_deref_mut() {
            Some(ids) => {
                ids.assign(&mut draft.tree)?;
                self.next_id
            }
            None => assign_fresh(&mut draft.tree, self.next_id)?,
        };
        let by_id = index_ids(&draft.tree);
        if by_id.len() != draft.tree.elements().count() {
            return Err(HtmlError::invalid_value(
                "an element id would be used twice in this frame",
            ));
        }
        if opts.locks && !env.consequential {
            self.check_locks(&draft, &by_id, env.frame_locked, &opts)?;
        }
        match opts.inline {
            InlineMode::Skip => {}
            InlineMode::Source | InlineMode::Restore => {
                if super::guard::may_add_inline_data_delta(&self.source, &draft.source) {
                    let extra = env.held_extra.map(|f| f());
                    let mut held: Vec<&str> = vec![&self.source];
                    held.extend_from_slice(env.held);
                    if let Some(extra) = &extra {
                        held.extend(extra.iter().map(String::as_str));
                    }
                    if matches!(opts.inline, InlineMode::Restore) {
                        held.extend_from_slice(env.retired);
                    }
                    check_inline_data(&draft.source, held.as_slice())?;
                }
            }
            InlineMode::Given(submitted, held) => check_inline_data(submitted, held)?,
        }
        let (prefix, suffix) = common_ends(&self.source, &draft.source);
        env.budget.write(draft.source.len() - prefix - suffix)?;
        let new = FrameDoc {
            source: draft.source,
            tree: draft.tree,
            next_id: next,
            by_id,
        };
        let mut reverse = opts
            .reverse
            .unwrap_or_else(|| vec![super::undo::reverse_of(frame, self, &new)]);
        if opts.state_guard {
            reverse.insert(0, super::undo::state_guard(frame, &new));
        }
        let mut changes = element_changes(self, &new);
        changes.renamed_html_ids = draft.renamed;
        let created = changes.added.clone();
        *self = new;
        Ok(Applied {
            reverse,
            created,
            changes,
            issues: draft.issues,
            changed: true,
        })
    }

    fn check_locks(
        &self,
        draft: &Draft,
        by_id: &BTreeMap<u32, NodeId>,
        frame_locked: bool,
        opts: &Finish,
    ) -> Result<(), HtmlError> {
        let locked = locked_flags(&self.tree, frame_locked);
        for n in self.tree.elements() {
            if !locked[n as usize] {
                continue;
            }
            let id = self.tree.el(n).id;
            let Some(&m) = by_id.get(&id) else {
                return Err(locked_error(id, "removes"));
            };
            if element_changed(&self.tree, n, &draft.tree, m, opts.lock_attr_exempt) {
                return Err(locked_error(id, "changes"));
            }
            if let Some(region) = &opts.region
                && region.contains(&id)
            {
                let old_parent = self.tree.parent_element(n).map(|p| self.tree.el(p).id);
                let new_parent = draft.tree.parent_element(m).map(|p| draft.tree.el(p).id);
                let old_src = &self.source[self.tree.outer_range(n)];
                let new_src = &draft.source[draft.tree.outer_range(m)];
                if old_parent != new_parent || old_src != new_src {
                    return Err(locked_error(id, "changes"));
                }
            }
        }
        Ok(())
    }
}

pub(crate) fn locked_error(id: u32, verb: &str) -> HtmlError {
    HtmlError::locked(format!(
        "this {verb} e{id}, which is locked; unlock it first (setLocked)"
    ))
}

fn escaped_issue() -> Issue {
    Issue::new(
        "escaped_html_repaired",
        "the HTML arrived escaped (&lt;div&gt; where <div> belongs) and was decoded; send raw markup",
    )
}

fn size_error() -> HtmlError {
    HtmlError::too_large("a frame's source may be at most 3,000,000 bytes")
}

pub(crate) fn check_source_size(source: &str) -> Result<(), HtmlError> {
    if source.len() > limits::SOURCE_BYTES {
        Err(size_error())
    } else {
        Ok(())
    }
}

pub(crate) fn check_count(tree: &Tree) -> Result<(), HtmlError> {
    if tree.elements().count() > limits::ELEMENTS {
        Err(ident::too_many())
    } else {
        Ok(())
    }
}

/// The common prefix and suffix of two strings, in bytes, on character boundaries.
#[allow(clippy::many_single_char_names)]
pub(crate) fn common_ends(a: &str, b: &str) -> (usize, usize) {
    let (x, y) = (a.as_bytes(), b.as_bytes());
    let mut p = x.iter().zip(y).take_while(|(i, j)| i == j).count();
    while !a.is_char_boundary(p) || !b.is_char_boundary(p) {
        p -= 1;
    }
    let max = x.len().min(y.len()) - p;
    let mut s = x
        .iter()
        .rev()
        .zip(y.iter().rev())
        .take(max)
        .take_while(|(i, j)| i == j)
        .count();
    while !a.is_char_boundary(a.len() - s) || !b.is_char_boundary(b.len() - s) {
        s -= 1;
    }
    (p, s)
}

/// Runs of consecutive ids.
pub(crate) fn runs_of(ids: impl Iterator<Item = u32>) -> Vec<[u32; 2]> {
    let mut runs: Vec<[u32; 2]> = Vec::new();
    for id in ids {
        match runs.last_mut() {
            Some(r) if r[0].checked_add(r[1]) == Some(id) => r[1] += 1,
            _ => runs.push([id, 1]),
        }
    }
    runs
}

/// Whether a frame whose counter is at `next` ever gave `id`.
pub(crate) fn issued(id: u32, next: u32) -> bool {
    id != 0 && (id < next || id >= CHANGE_IDS)
}

/// The ids of runs, when there are exactly `count`, all issued under the counter `next`, none
/// twice.
pub(crate) fn expand_runs(runs: &[[u32; 2]], count: usize, next: u32) -> Option<Vec<u32>> {
    let total: u64 = runs.iter().map(|r| u64::from(r[1])).sum();
    if total != count as u64 {
        return None;
    }
    let mut out = Vec::with_capacity(count);
    let mut seen = BTreeSet::new();
    for &[start, n] in runs {
        for i in 0..n {
            let id = start.checked_add(i)?;
            if !issued(id, next) || !seen.insert(id) {
                return None;
            }
            out.push(id);
        }
    }
    Some(out)
}

/// Child items with adjacent text joined and empty text left out.
enum Item {
    Node(NodeId),
    Text(String),
}

fn items(tree: &Tree, node: NodeId) -> Vec<Item> {
    let mut out: Vec<Item> = Vec::new();
    for &c in &tree.node(node).children {
        if let NodeData::Text { text, .. } = &tree.node(c).data {
            if text.is_empty() {
                continue;
            }
            if let Some(Item::Text(t)) = out.last_mut() {
                t.push_str(text);
            } else {
                out.push(Item::Text(text.clone()));
            }
        } else {
            out.push(Item::Node(c));
        }
    }
    out
}

#[allow(clippy::many_single_char_names)]
fn shallow_eq(a: &Tree, x: NodeId, b: &Tree, y: NodeId) -> bool {
    match (&a.node(x).data, &b.node(y).data) {
        (NodeData::Element(e), NodeData::Element(f)) => {
            e.ns == f.ns
                && e.name == f.name
                && e.attrs.len() == f.attrs.len()
                && e.attrs
                    .iter()
                    .zip(&f.attrs)
                    .all(|(p, q)| p.name == q.name && p.value == q.value)
        }
        (NodeData::Comment { text: s, .. }, NodeData::Comment { text: t, .. }) => s == t,
        (
            NodeData::Doctype {
                name,
                public_id,
                system_id,
                ..
            },
            NodeData::Doctype {
                name: n2,
                public_id: p2,
                system_id: s2,
                ..
            },
        ) => name == n2 && public_id == p2 && system_id == s2,
        _ => false,
    }
}

/// Is `parsed` the `intended` tree? On success its elements take the intended ids.
pub(crate) fn carry_ids(intended: &Tree, parsed: &mut Tree) -> bool {
    let mut assign: Vec<(NodeId, u32)> = Vec::new();
    let mut stack = vec![(DOCUMENT, DOCUMENT)];
    while let Some((a, b)) = stack.pop() {
        let ia = items(intended, a);
        let ib = items(parsed, b);
        if ia.len() != ib.len() {
            return false;
        }
        for (p, q) in ia.iter().zip(&ib) {
            match (p, q) {
                (Item::Text(s), Item::Text(t)) if s == t => {}
                (Item::Node(x), Item::Node(y)) if shallow_eq(intended, *x, parsed, *y) => {
                    if let Some(e) = intended.element(*x) {
                        assign.push((*y, e.id));
                        stack.push((*x, *y));
                    }
                }
                _ => return false,
            }
        }
    }
    for (n, id) in assign {
        parsed.el_mut(n).id = id;
    }
    true
}

#[derive(PartialEq)]
enum Sig<'a> {
    El(u32),
    Text(String),
    Comment(&'a str),
}

fn child_sig(tree: &Tree, node: NodeId) -> Vec<Sig<'_>> {
    items(tree, node)
        .into_iter()
        .filter_map(|i| match i {
            Item::Text(t) => Some(Sig::Text(t)),
            Item::Node(n) => match &tree.node(n).data {
                NodeData::Element(e) => Some(Sig::El(e.id)),
                NodeData::Comment { text, .. } => Some(Sig::Comment(text)),
                _ => None,
            },
        })
        .collect()
}

/// Did the element's start tag (name or attributes) or its direct children change?
#[allow(clippy::many_single_char_names)]
fn element_changed(a: &Tree, x: NodeId, b: &Tree, y: NodeId, skip_lock_attr: bool) -> bool {
    let (e, f) = (a.el(x), b.el(y));
    if e.ns != f.ns || e.name != f.name {
        return true;
    }
    let keep = |n: &&super::tree::Attr| !(skip_lock_attr && n.name == "data-uo-locked");
    let ea = e.attrs.iter().filter(keep);
    let fa = f.attrs.iter().filter(keep);
    if !ea
        .map(|p| (&p.name, &p.value))
        .eq(fa.map(|q| (&q.name, &q.value)))
    {
        return true;
    }
    child_sig(a, x) != child_sig(b, y)
}

/// Which elements are locked: by their own or an ancestor's `data-uo-locked="true"`, or all
/// of them in a locked frame. Indexed by node.
pub(crate) fn locked_flags(tree: &Tree, frame_locked: bool) -> Vec<bool> {
    let mut flags = vec![frame_locked; tree.nodes.len()];
    if frame_locked {
        return flags;
    }
    for n in tree.elements() {
        let own = tree.el(n).attr("data-uo-locked") == Some("true");
        let inherited = tree.parent_element(n).is_some_and(|p| flags[p as usize]);
        flags[n as usize] = own || inherited;
    }
    flags
}

/// The element changes from `before` to `after`, by id (CANVAS-EL-034).
pub fn element_changes(before: &FrameDoc, after: &FrameDoc) -> ElementChanges {
    let mut out = ElementChanges::default();
    for n in before.tree.elements() {
        let id = before.tree.el(n).id;
        if !after.by_id.contains_key(&id) {
            out.removed.push(element_id(id));
        }
    }
    for m in after.tree.elements() {
        let id = after.tree.el(m).id;
        match before.by_id.get(&id) {
            None => out.added.push(element_id(id)),
            Some(&n) => {
                if element_changed(&before.tree, n, &after.tree, m, false) {
                    out.changed.push(element_id(id));
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_el_005_runs_and_open() {
        assert_eq!(
            runs_of([1, 2, 3, 7, 8, 5].into_iter()),
            vec![[1, 3], [7, 2], [5, 1]]
        );
        let mut b = Budget::new();
        let (doc, reset) = FrameDoc::open("<p>a</p>".into(), &[[1, 4]], 5, &mut b).unwrap();
        assert!(!reset);
        assert_eq!(doc.element_id_runs(), vec![[1, 4]]);
        // One id too few: fresh ids from the counter.
        let (doc, reset) = FrameDoc::open("<p>a</p>".into(), &[[1, 3]], 9, &mut b).unwrap();
        assert!(reset);
        assert_eq!(doc.element_id_runs(), vec![[9, 4]]);
        assert_eq!(doc.next_element_id(), 13);
        // An id at the counter: fresh ids.
        let (_, reset) = FrameDoc::open("<p>a</p>".into(), &[[2, 4]], 5, &mut b).unwrap();
        assert!(reset);
        // A duplicate: fresh ids.
        let (_, reset) = FrameDoc::open("<p>a</p>".into(), &[[1, 2], [1, 2]], 5, &mut b).unwrap();
        assert!(reset);
    }

    #[test]
    fn canvas_el_005_fresh_frame_ids() {
        let mut b = Budget::new();
        let mut env = Env::new(&mut b);
        let (doc, _) = FrameDoc::create("<p>a</p>", &mut env).unwrap();
        assert_eq!(doc.element_id_runs(), vec![[1, 4]]);
        assert_eq!(doc.next_element_id(), 5);
        assert_eq!(FrameDoc::empty().element_id_runs(), vec![[1, 3]]);
    }

    #[test]
    fn canvas_el_008_common_ends_on_char_boundaries() {
        assert_eq!(common_ends("aéb", "aèb"), (1, 1));
        assert_eq!(common_ends("abc", "abc"), (3, 0));
    }
}
