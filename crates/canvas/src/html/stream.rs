//! The HTML side of streams (CANVAS-AGENT-016, -017): appending a chunk with identity by start
//! tag place, and the display document the forms are built from mid-stream. The model's stream
//! state (owner, base, `lastAt`, the escaped-repair decision) is the caller's.

use std::collections::BTreeMap;

use super::doc::{ChangeIds, Draft, Env, Finish, FrameDoc, InlineCheck, InlineMode, check_count};
use super::error::{Budget, HtmlError, limits};
use super::guard::{check_inline_data, display_text};
use super::ident;
use super::ops::Applied;
use super::tree::{Namespace, NodeId, Tree};

/// Carries ids from `old` to `new` for elements whose start tag lies wholly before `limit` and
/// sits at the same place in both, and for implied elements made by the same token there; the
/// implied `html`, `head` and `body` keep theirs while they stay implied. Others get 0.
fn carry_by_place(old: &Tree, new: &mut Tree, limit: usize) {
    let limit = limit as u32;
    let mut tags: BTreeMap<(u32, u32), u32> = BTreeMap::new();
    let mut implied: BTreeMap<(u32, u32, &str, String), u32> = BTreeMap::new();
    let mut roots: BTreeMap<String, u32> = BTreeMap::new();
    for n in old.elements() {
        let e = old.el(n);
        match e.start {
            Some(t) if t.span.end <= limit => {
                tags.insert((t.span.start, t.span.end), e.id);
            }
            Some(_) => {}
            None => {
                if e.anchor < limit {
                    implied.insert((e.anchor, e.seq, e.ns.as_str(), e.name.clone()), e.id);
                }
                if e.ns == Namespace::Html && matches!(e.name.as_str(), "html" | "head" | "body") {
                    roots.insert(e.name.clone(), e.id);
                }
            }
        }
    }
    let elements: Vec<NodeId> = new.elements().collect();
    for n in elements {
        let e = new.el(n);
        let id = match e.start {
            Some(t) => tags.remove(&(t.span.start, t.span.end)),
            None => implied
                .remove(&(e.anchor, e.seq, e.ns.as_str(), e.name.clone()))
                .or_else(|| {
                    (e.ns == Namespace::Html)
                        .then(|| roots.remove(&e.name))
                        .flatten()
                }),
        };
        new.el_mut(n).id = id.unwrap_or(0);
    }
    // An id taken by an anchor match is not given again by the root rule.
    let mut seen = std::collections::BTreeSet::new();
    let elements: Vec<NodeId> = new.elements().collect();
    for n in elements {
        let id = new.el(n).id;
        if id != 0 && !seen.insert(id) {
            new.el_mut(n).id = 0;
        }
    }
}

impl FrameDoc {
    /// `appendStream` on the HTML (CANVAS-AGENT-016): the source becomes the source and `chunk`
    /// (exactly; nothing stripped or repaired: apply [`super::decode_escaped`] to the chunk first
    /// when the stream decided on repair), the tree its parse, and every element whose start tag
    /// had arrived keeps its id. Checks the chunk size, the frame source limit, the frame lock
    /// and inline data (`inline`, normally [`InlineCheck::Stream`]). The reverse is one
    /// `restoreRegion`.
    ///
    /// # Errors
    ///
    /// `invalid_value` for an empty chunk, `too_large`, `locked`, `inline_data`.
    pub fn append_stream(
        &mut self,
        frame: &str,
        chunk: &str,
        env: &mut Env,
        inline: InlineCheck,
    ) -> Result<Applied, HtmlError> {
        if chunk.is_empty() {
            return Err(HtmlError::invalid_value(
                "a stream chunk is 1–1,000,000 bytes",
            ));
        }
        if chunk.len() > limits::STREAM_CHUNK_BYTES {
            return Err(HtmlError::too_large(
                "a stream chunk is at most 1,000,000 bytes; send it in smaller chunks",
            ));
        }
        // spec: "locks on the frame" read as the frame lock; element locks would refuse every
        // chunk that grows a locked element.
        if env.frame_locked && !env.consequential {
            return Err(HtmlError::locked("the frame is locked"));
        }
        let source = format!("{}{chunk}", self.source);
        super::doc::check_source_size(&source)?;
        let mut tree = ident::parse(&source, None, env.budget)?;
        check_count(&tree)?;
        carry_by_place(&self.tree, &mut tree, self.source.len());
        let inline = match inline {
            InlineCheck::Skip => InlineMode::Skip,
            InlineCheck::Whole => InlineMode::Source,
            InlineCheck::Stream { submitted, held } => InlineMode::Given(submitted, held),
        };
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
                inline,
                locks: false,
                ..Finish::default()
            },
        )
    }

    /// The display document of a frame mid-stream (CANVAS-AGENT-017): the display text, its
    /// parse, and the ids of the elements it shares with the stream's document (an element only
    /// the display text has, such as a `</style>`-closed style's implied parts, has no id and
    /// is written without one). Build the agent and render forms from it while the stream is
    /// open.
    #[must_use]
    pub fn display_doc(&self) -> FrameDoc {
        let text = display_text(&self.source);
        let mut tree = super::builder::parse_document(&text);
        let limit = text.len().min(self.source.len());
        carry_by_place(&self.tree, &mut tree, limit);
        let by_id = tree
            .elements()
            .map(|n| (tree.el(n).id, n))
            .filter(|&(id, _)| id != 0)
            .collect();
        let flags = super::doc::SourceFlags::scan(&text);
        let id_runs = super::doc::runs_of(tree.elements().map(|n| tree.el(n).id));
        FrameDoc {
            source: text,
            flags,
            tree,
            next_id: self.next_id,
            by_id,
            id_runs,
        }
    }
}

/// Where the display repairs' markers stand in a stream's text: every start of each pattern,
/// in order, kept up to date chunk by chunk.
#[derive(Debug, Clone, Default)]
struct Marks {
    last_lt: Option<usize>,
    last_gt: Option<usize>,
    /// `<script`, `</script`, `<style`, `</style` (ASCII case-insensitive), `<!--`, `-->`.
    found: [Vec<usize>; 6],
}

const PATTERNS: [(&[u8], bool); 6] = [
    (b"<script", true),
    (b"</script", true),
    (b"<style", true),
    (b"</style", true),
    (b"<!--", false),
    (b"-->", false),
];

impl Marks {
    /// Adds what `text[old..]` completes.
    fn extend(&mut self, text: &str, old: usize) {
        let b = text.as_bytes();
        if let Some(i) = b[old..].iter().rposition(|&c| c == b'<') {
            self.last_lt = Some(old + i);
        }
        if let Some(i) = b[old..].iter().rposition(|&c| c == b'>') {
            self.last_gt = Some(old + i);
        }
        for (k, (pat, fold)) in PATTERNS.iter().enumerate() {
            let n = pat.len();
            if b.len() < n {
                continue;
            }
            let from = (old + 1).saturating_sub(n);
            for p in from..=b.len() - n {
                let w = &b[p..p + n];
                if (*fold && w.eq_ignore_ascii_case(pat)) || (!fold && w == *pat) {
                    self.found[k].push(p);
                }
            }
        }
    }

    /// The last start of pattern `k` that ends by `len`.
    fn last_by(&self, k: usize, len: usize) -> Option<usize> {
        let n = PATTERNS[k].0.len();
        let v = &self.found[k];
        v.partition_point(|&p| p + n <= len)
            .checked_sub(1)
            .map(|i| v[i])
    }

    /// Whether pattern `k` occurs at or after `from`, ending by `len`.
    fn any_in(&self, k: usize, from: usize, len: usize) -> bool {
        let n = PATTERNS[k].0.len();
        let v = &self.found[k];
        v.get(v.partition_point(|&p| p < from))
            .is_some_and(|&p| p + n <= len)
    }

    /// [`display_text`] as a length of the text kept and whether `</style>` is appended.
    fn display(&self, len: usize) -> (usize, bool) {
        let mut len = len;
        if let Some(lt) = self.last_lt
            && self.last_gt.is_none_or(|gt| lt > gt)
        {
            len = lt;
        }
        if let Some(open) = self.last_by(0, len)
            && !self.any_in(1, open, len)
        {
            len = open;
        }
        let mut style = self
            .last_by(2, len)
            .is_some_and(|open| !self.any_in(3, open, len));
        if let Some(open) = self.last_by(4, len)
            && !self.any_in(5, open, len)
        {
            len = open;
            style = false;
        }
        (len, style)
    }
}

/// A frame while a stream is open (CANVAS-AGENT-016, -017): the text received so far, kept as
/// it arrives, and its element tree, parsed only when something reads it. Appending costs
/// about the chunk's size: the chunk is checked with the tail of the text (inline data), the
/// limits are counted in bytes, and the display repairs are tracked incrementally.
///
/// Identity is as with [`FrameDoc::append_stream`]: every element whose start tag has arrived
/// keeps the id it was given, and elements are identified by their start tag's place. The
/// difference is when ids are given: at each parse (a read, [`StreamDoc::doc`],
/// [`StreamDoc::display_doc`] or [`StreamDoc::end`]) rather than at each chunk, so elements a
/// parse of a shorter text implied and a longer one does not (an implied `body` before its
/// start tag arrives) take no id when nothing read the tree in between. Parsing after every
/// append gives exactly what `append_stream` gives.
#[derive(Debug, Clone)]
pub struct StreamDoc {
    /// The text received so far.
    text: String,
    /// The last parse: of `text[..doc.source.len()]`.
    doc: FrameDoc,
    marks: Marks,
    /// The ids of the change that began the stream (CHANGE-ID-001), which the elements its
    /// chunks make take in turn, as they would the frame's counter without one.
    ids: Option<ChangeIds>,
}

impl StreamDoc {
    /// Opens a stream on a frame whose source is what `beginStream` wrote, `ids` those of the
    /// change that began it, if one did.
    pub fn new(doc: FrameDoc, ids: Option<ChangeIds>) -> StreamDoc {
        let mut marks = Marks::default();
        marks.extend(&doc.source, 0);
        StreamDoc {
            text: doc.source.clone(),
            doc,
            marks,
            ids,
        }
    }

    /// The source: every byte received.
    pub fn source(&self) -> &str {
        &self.text
    }

    /// `appendStream` (CANVAS-AGENT-016): appends `chunk` exactly (apply
    /// [`super::decode_escaped`] first when the stream decided on repair). Checks the chunk
    /// (1–1,000,000 bytes), the frame source limit, the frame lock and, unless `held` is `None`,
    /// inline data in the stream's last 4,096 characters and the chunk against `held` (the
    /// stream base's forms). Nothing is parsed.
    ///
    /// # Errors
    ///
    /// `invalid_value` for an empty chunk, `too_large`, `locked`, `inline_data`. A refused chunk
    /// changes nothing.
    pub fn append(
        &mut self,
        chunk: &str,
        frame_locked: bool,
        held: Option<&[&str]>,
    ) -> Result<(), HtmlError> {
        if chunk.is_empty() {
            return Err(HtmlError::invalid_value(
                "a stream chunk is 1–1,000,000 bytes",
            ));
        }
        if chunk.len() > limits::STREAM_CHUNK_BYTES {
            return Err(HtmlError::too_large(
                "a stream chunk is at most 1,000,000 bytes; send it in smaller chunks",
            ));
        }
        if frame_locked {
            return Err(HtmlError::locked("the frame is locked"));
        }
        // spec: a chunk is checked by CANVAS-AGENT-016's list (bytes, lock, inline data); the
        // 100,000-element limit needs a parse, so it is not checked per chunk (append_stream
        // checks it) and a frame streamed past it refuses the next write instead.
        if self.text.len() + chunk.len() > limits::SOURCE_BYTES {
            return Err(HtmlError::too_large(
                "a frame's source may be at most 3,000,000 bytes",
            ));
        }
        if let Some(held) = held {
            let tail = self
                .text
                .char_indices()
                .rev()
                .nth(4095)
                .map_or(0, |(i, _)| i);
            let submitted = format!("{}{chunk}", &self.text[tail..]);
            check_inline_data(&submitted, held)?;
        }
        let old = self.text.len();
        self.text.push_str(chunk);
        self.marks.extend(&self.text, old);
        Ok(())
    }

    /// The frame document of the text so far, parsed now if chunks arrived since the last
    /// parse; new elements take fresh ids.
    pub fn doc(&mut self) -> &FrameDoc {
        if self.doc.source.len() < self.text.len() {
            let mut tree = super::builder::parse_document(&self.text);
            carry_by_place(&self.doc.tree, &mut tree, self.doc.source.len());
            // Ids given in tree order are the same however often the stream was parsed. Ids that
            // run out (a counter that would pass its top never wraps) give nothing: the new
            // elements stay unnumbered, and the frame's next write is refused with `too_large`.
            let next = match self.ids.as_mut() {
                Some(ids) => {
                    let _ = ids.assign(&mut tree);
                    self.doc.next_id
                }
                None => super::doc::assign_fresh(&mut tree, self.doc.next_id)
                    .unwrap_or(self.doc.next_id),
            };
            let by_id = super::doc::index_ids(&tree);
            let flags = super::doc::SourceFlags::scan(&self.text);
            let id_runs = super::doc::runs_of(tree.elements().map(|n| tree.el(n).id));
            self.doc = FrameDoc {
                source: self.text.clone(),
                flags,
                tree,
                next_id: next,
                by_id,
                id_runs,
            };
        }
        &self.doc
    }

    /// The display text (CANVAS-AGENT-017), from the tracked markers: the same string as
    /// [`display_text`] of the source.
    pub fn display_text(&self) -> String {
        let (len, style) = self.marks.display(self.text.len());
        let mut out = String::with_capacity(len + 8);
        out.push_str(&self.text[..len]);
        if style {
            out.push_str("</style>");
        }
        match super::guard::open_script(&out) {
            Some(cut) => display_text(&self.text[..cut]),
            None => out,
        }
    }

    /// The document the forms are built from while the stream is open, as
    /// [`FrameDoc::display_doc`] of [`doc`](Self::doc).
    pub fn display_doc(&mut self) -> FrameDoc {
        let text = self.display_text();
        let doc = self.doc();
        if text == doc.source {
            return doc.clone();
        }
        let mut tree = super::builder::parse_document(&text);
        carry_by_place(&doc.tree, &mut tree, text.len().min(doc.source.len()));
        let by_id = tree
            .elements()
            .map(|n| (tree.el(n).id, n))
            .filter(|&(id, _)| id != 0)
            .collect();
        let flags = super::doc::SourceFlags::scan(&text);
        let id_runs = super::doc::runs_of(tree.elements().map(|n| tree.el(n).id));
        FrameDoc {
            source: text,
            flags,
            tree,
            next_id: doc.next_id,
            by_id,
            id_runs,
        }
    }

    /// Ends the stream: the frame document of everything received, parsed once.
    pub fn end(mut self) -> FrameDoc {
        self.doc();
        self.doc
    }

    /// [`doc`](Self::doc), its parse counted in `budget` (CANVAS-EL-035).
    ///
    /// # Errors
    ///
    /// `too_large` past the parse budget; nothing is parsed.
    pub fn doc_in(&mut self, budget: &mut Budget) -> Result<&FrameDoc, HtmlError> {
        if self.doc.source.len() < self.text.len() {
            budget.parse(self.text.len())?;
        }
        Ok(self.doc())
    }

    /// [`end`](Self::end), its parse counted in `budget`, with the element limit checked
    /// (CANVAS-EL-035): past 100,000 elements the second value is `too_large`. The stream
    /// has happened, so the document is given either way; the frame's next write refuses.
    ///
    /// # Errors
    ///
    /// `too_large` past the parse budget.
    pub fn end_in(
        mut self,
        budget: &mut Budget,
    ) -> Result<(FrameDoc, Option<HtmlError>), HtmlError> {
        self.doc_in(budget)?;
        let over = check_count(&self.doc.tree).err();
        Ok((self.doc, over))
    }
}
