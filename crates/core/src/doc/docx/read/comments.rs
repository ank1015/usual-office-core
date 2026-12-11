//! The comments part holds messages. The extension identifies a message by the last
//! paragraph in it. Neither the part order nor a reply's own range identifies its parent.
use super::{Element, HashMap, Node, W, descendants};
use crate::doc::docx::review::{self, UO, W14, W15};
use crate::{Comment, CommentThread, Doc, DocPlace, DocRange};
use std::collections::HashSet;

#[derive(Default)]
pub(super) struct Anchor {
    start: Option<DocPlace>,
    end: Option<DocPlace>,
    reference: Option<DocPlace>,
    other_story_end: Option<DocPlace>,
}
impl Anchor {
    pub(super) fn move_end(&mut self, removed: &str, end: &DocPlace) {
        for place in [
            &mut self.start,
            &mut self.end,
            &mut self.reference,
            &mut self.other_story_end,
        ]
        .into_iter()
        .flatten()
        {
            if place.paragraph == removed {
                place.clone_from(end);
            }
        }
    }
    pub(super) fn mark(&mut self, name: &str, place: DocPlace) {
        match name {
            "commentRangeStart" => self.start = Some(place),
            "commentRangeEnd" => self.end = Some(place),
            "rangeEnd" => self.other_story_end = Some(place),
            _ => self.reference = Some(place),
        }
    }
    fn range(&self, deleted: bool) -> Option<DocRange> {
        let point = self.reference.as_ref()?;
        let (from, to) = match (
            &self.start,
            self.other_story_end.as_ref().or(self.end.as_ref()),
        ) {
            (Some(from), Some(to)) => (from.clone(), to.clone()),
            _ => (point.clone(), point.clone()),
        };
        Some(DocRange { from, to, deleted })
    }
}

struct Entry<'a> {
    word_id: &'a str,
    para: Option<String>,
    parent: Option<String>,
    resolved: bool,
    deleted: bool,
    message: Comment,
}
fn entry<'a>(e: &'a Element, ex: &HashMap<String, &Element>) -> Option<Entry<'a>> {
    let mut text = String::new();
    let mut last = None;
    for (i, p) in descendants(e).filter(|n| n.is(W, "p")).enumerate() {
        if i > 0 {
            text.push('\n');
        }
        last = p.attr(W14, "paraId").map(str::to_ascii_uppercase);
        for n in descendants(p).filter(|n| n.ns == W) {
            match n.name.as_str() {
                "t" => {
                    for child in &n.children {
                        if let Node::Text(s) = child {
                            text.push_str(s);
                        }
                    }
                }
                "tab" => text.push('\t'),
                "br" | "cr" => text.push('\n'),
                _ => {}
            }
        }
    }
    let extended = last.as_ref().and_then(|id| ex.get(id));
    let message = Comment {
        id: review::id(e)?.into(),
        author: review::author(e).into(),
        at: review::timestamp(e),
        text,
        edited_at: e
            .attr(UO, "editedAt")
            .and_then(|s| s.parse().ok())
            .filter(|v: &f64| v.is_finite() && *v >= 0.0),
    };
    crate::comments::check_comment(&message).ok()?;
    Some(Entry {
        word_id: e.attr(W, "id")?,
        para: last,
        parent: extended
            .and_then(|e| e.attr(W15, "paraIdParent"))
            .map(str::to_ascii_uppercase),
        resolved: extended
            .is_some_and(|e| matches!(e.attr(W15, "done"), Some("1" | "true" | "on"))),
        deleted: e.attr(UO, "deleted") == Some("1"),
        message,
    })
}

pub(super) fn threads(
    doc: &Doc,
    part: Option<&Element>,
    extended: Option<&Element>,
    mut anchors: HashMap<String, Anchor>,
    left: &mut u32,
) -> Vec<CommentThread> {
    let ex = extended
        .into_iter()
        .flat_map(Element::elements)
        .filter(|e| e.is(W15, "commentEx"))
        .filter_map(|e| Some((e.attr(W15, "paraId")?.to_ascii_uppercase(), e)))
        .collect();
    let no_paragraphs = doc.all_paragraphs().next().is_none();
    let mut entries = Vec::new();
    let mut ranges = HashMap::new();
    let mut ids = HashSet::new();
    for e in part
        .into_iter()
        .flat_map(Element::elements)
        .filter(|e| e.is(W, "comment"))
    {
        let anchor = e.attr(W, "id").and_then(|id| anchors.remove(id));
        if let Some(entry) = entry(e, &ex)
            && ids.insert(entry.message.id.clone())
        {
            let former = e
                .attr(UO, "lastParagraph")
                .filter(|_| no_paragraphs && entry.deleted);
            let range = if let Some(paragraph) = former {
                let place = DocPlace {
                    paragraph: paragraph.into(),
                    at: 0,
                };
                Some(DocRange {
                    from: place.clone(),
                    to: place,
                    deleted: true,
                })
            } else {
                anchor.and_then(|a| a.range(entry.deleted))
            };
            if let Some(range) = range
                && crate::doc::review::check_range(doc, &range).is_ok()
            {
                ranges.insert(entry.word_id, range);
            }
            entries.push(entry);
        } else {
            *left += 1;
        }
    }
    *left += u32::try_from(anchors.len()).unwrap_or(u32::MAX);
    group(&entries, ranges, left)
}

fn group(
    entries: &[Entry],
    mut ranges: HashMap<&str, DocRange>,
    left: &mut u32,
) -> Vec<CommentThread> {
    let parents: HashMap<_, _> = entries
        .iter()
        .enumerate()
        .filter_map(|(i, e)| Some((e.para.as_ref()?, i)))
        .collect();
    let mut threads = Vec::new();
    let mut owners = HashMap::new();
    for (i, e) in entries
        .iter()
        .enumerate()
        .filter(|(_, e)| e.parent.is_none())
    {
        if let Some(range) = ranges.remove(e.word_id) {
            owners.insert(i, Some(threads.len()));
            threads.push(CommentThread {
                id: e.message.id.clone(),
                from: Some(range.from),
                to: Some(range.to),
                resolved: e.resolved,
                deleted: range.deleted,
                messages: vec![e.message.clone()],
            });
        } else {
            *left += 1;
        }
    }
    // Memoize ancestry, including broken links and cycles, for threads of arbitrary depth.
    for (i, e) in entries
        .iter()
        .enumerate()
        .filter(|(_, e)| e.parent.is_some())
    {
        let mut at = i;
        let mut visited = HashSet::new();
        let owner = loop {
            if let Some(owner) = owners.get(&at) {
                break *owner;
            }
            if !visited.insert(at) {
                break None;
            }
            let Some(parent) = entries[at].parent.as_ref().and_then(|id| parents.get(id)) else {
                break None;
            };
            at = *parent;
        };
        for at in visited {
            owners.insert(at, owner);
        }
        if let Some(owner) = owner {
            threads[owner].messages.push(e.message.clone());
        } else {
            *left += 1;
        }
    }
    threads
}
