//! The HTML side of streams (CANVAS-AGENT-016, -017): appending a chunk with identity by start
//! tag place, and the display document the forms are built from mid-stream. The model's stream
//! state (owner, base, `lastAt`, the escaped-repair decision) is the caller's.

use std::collections::BTreeMap;

use super::doc::{Draft, Env, Finish, FrameDoc, InlineCheck, InlineMode, check_count};
use super::error::{HtmlError, limits};
use super::guard::display_text;
use super::ident;
use super::ops::Applied;
use super::tree::{Namespace, NodeId, Tree};

/// Carries ids from `old` to `new` for elements whose start tag lies wholly before `limit` and
/// sits at the same place in both, and for implied elements made by the same token there; the
/// implied `html`, `head` and `body` keep theirs while they stay implied. Others get 0.
fn carry_by_place(old: &Tree, new: &mut Tree, limit: usize) {
    let mut tags: BTreeMap<(usize, usize), u32> = BTreeMap::new();
    let mut implied: BTreeMap<(usize, u32, &str, String), u32> = BTreeMap::new();
    let mut roots: BTreeMap<String, u32> = BTreeMap::new();
    for n in old.elements() {
        let e = old.el(n);
        match &e.start {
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
        let id = match &e.start {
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
    /// `restoreHtml`.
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
        FrameDoc {
            source: text,
            tree,
            next_id: self.next_id,
            by_id,
        }
    }
}
