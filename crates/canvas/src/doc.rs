//! A frame's document as the canvas keeps it: the html module's [`html::FrameDoc`], opened
//! lazily. A frame read from a file keeps its stored source, element-id runs and counter until
//! something needs its tree; reads that need no HTML never run the parser (README,
//! CANVAS-EL-001). Every parse is counted for `canvas.parseCount()` (CANVAS-EL-035).

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

use crate::error::Result;
use crate::html::{self, Budget};

/// A frame's source, ids and counter as the file stores them.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
struct Stored {
    source: String,
    runs: Vec<[u32; 2]>,
    next: u32,
}

/// A frame's document: stored until first needed, then parsed and kept.
#[derive(Clone)]
pub struct FrameDoc {
    /// What the file gave, while the tree is not made; empty once a write replaced it.
    stored: Arc<Stored>,
    tree: OnceLock<Arc<html::FrameDoc>>,
    /// While a stream is open: the text received, parsed only when something reads it
    /// (CANVAS-AGENT-016). `tree` then caches a parse of it.
    stream: Option<Arc<html::StreamDoc>>,
    /// Cached `display_doc` for an open stream, dropped whenever a chunk arrives.
    display: OnceLock<Arc<html::FrameDoc>>,
}

impl std::fmt::Debug for FrameDoc {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FrameDoc")
            .field("bytes", &self.source().len())
            .field("parsed", &self.is_parsed())
            .field("streaming", &self.stream.is_some())
            .finish_non_exhaustive()
    }
}

impl PartialEq for FrameDoc {
    fn eq(&self, other: &Self) -> bool {
        self.source() == other.source()
            && self.runs() == other.runs()
            && self.next_element_id() == other.next_element_id()
    }
}

pub fn element_id(n: u32) -> String {
    html::element_id(n)
}

/// The ids of runs `[start, count]`, in order.
pub fn from_runs(runs: &[[u32; 2]]) -> Vec<u32> {
    runs.iter()
        .flat_map(|&[start, count]| start..start.saturating_add(count))
        .collect()
}

/// A parse budget for one batch or read that adds what it tokenized to the handle's
/// `parseCount` when dropped (CANVAS-EL-035).
#[derive(Debug)]
pub struct Meter {
    pub budget: Budget,
    counter: Arc<AtomicU64>,
}

impl Meter {
    pub fn new(counter: &Arc<AtomicU64>) -> Self {
        Self {
            budget: Budget::new(),
            counter: Arc::clone(counter),
        }
    }
}

impl Drop for Meter {
    fn drop(&mut self) {
        self.counter
            .fetch_add(self.budget.parsed, Ordering::Relaxed);
    }
}

impl FrameDoc {
    /// An empty document: no source, the implied `html`, `head` and `body` as `e1`–`e3`.
    /// Nothing is parsed until it is needed.
    pub fn empty() -> Self {
        Self::stored(String::new(), vec![[1, 3]], 4)
    }

    /// A document as a file stores it, parsed when first needed. Ids that do not fit the parse
    /// are replaced from the counter then (CANVAS-EL-005).
    pub fn stored(source: String, runs: Vec<[u32; 2]>, next: u32) -> Self {
        Self {
            stored: Arc::new(Stored { source, runs, next }),
            tree: OnceLock::new(),
            stream: None,
            display: OnceLock::new(),
        }
    }

    /// A parsed document.
    pub fn parsed(doc: html::FrameDoc) -> Self {
        let tree = OnceLock::new();
        let _ = tree.set(Arc::new(doc));
        Self {
            stored: Arc::default(),
            tree,
            stream: None,
            display: OnceLock::new(),
        }
    }

    /// A document a stream is writing: `doc` is what `beginStream` wrote, `ids` those of the
    /// change that began it, if one did (CHANGE-ID-001).
    pub fn streaming(doc: html::FrameDoc, ids: Option<html::ChangeIds>) -> Self {
        let stream = html::StreamDoc::new(doc.clone(), ids);
        let tree = OnceLock::new();
        let _ = tree.set(Arc::new(doc));
        Self {
            stored: Arc::default(),
            tree,
            stream: Some(Arc::new(stream)),
            display: OnceLock::new(),
        }
    }

    pub fn is_streaming(&self) -> bool {
        self.stream.is_some()
    }

    /// The open stream's document, to append to. Drops the cached parse.
    pub fn stream_mut(&mut self) -> Option<&mut html::StreamDoc> {
        let stream = self.stream.as_mut()?;
        self.tree = OnceLock::new();
        self.display = OnceLock::new();
        Some(Arc::make_mut(stream))
    }

    /// The display document of an open stream (CANVAS-AGENT-017), cached per chunk.
    /// Returns `(doc, newly_parsed)`.
    pub fn stream_display(&self) -> Option<(&html::FrameDoc, bool)> {
        let stream = self.stream.as_ref()?;
        let mut newly = false;
        let doc = self.display.get_or_init(|| {
            newly = true;
            Arc::new((**stream).clone().display_doc())
        });
        Some((doc, newly))
    }

    /// Ends the stream: the document of everything received, parsed once.
    pub fn settle(&mut self) {
        if let Some(stream) = self.stream.take() {
            let doc = Arc::try_unwrap(stream)
                .unwrap_or_else(|s| (*s).clone())
                .end();
            *self = Self::parsed(doc);
        }
    }

    pub fn is_parsed(&self) -> bool {
        self.tree.get().is_some()
    }

    /// The stored source (the source form).
    pub fn source(&self) -> &str {
        if let Some(stream) = &self.stream {
            return stream.source();
        }
        match self.tree.get() {
            Some(doc) => doc.source(),
            None => &self.stored.source,
        }
    }

    /// `elementIds`, as runs.
    pub fn runs(&self) -> Vec<[u32; 2]> {
        if self.stream.is_some() {
            return self.streamed().element_id_runs();
        }
        match self.tree.get() {
            Some(doc) => doc.element_id_runs(),
            None => self.stored.runs.clone(),
        }
    }

    pub fn next_element_id(&self) -> u32 {
        if self.stream.is_some() {
            return self.streamed().next_element_id();
        }
        match self.tree.get() {
            Some(doc) => doc.next_element_id(),
            None => self.stored.next,
        }
    }

    /// The number of elements, from the stored ids when not parsed.
    pub fn element_count(&self) -> usize {
        if self.stream.is_some() {
            return self.streamed().element_count();
        }
        match self.tree.get() {
            Some(doc) => doc.element_count(),
            None => self.stored.runs.iter().map(|r| r[1] as usize).sum(),
        }
    }

    /// The parsed document, parsing it now if needed (counted in `budget`).
    pub fn get(&self, budget: &mut Budget) -> Result<&html::FrameDoc> {
        if let Some(doc) = self.tree.get() {
            return Ok(doc);
        }
        if let Some(stream) = &self.stream {
            // The stream's parse counts in the batch's budget, refused past it (CANVAS-EL-035).
            budget.parse(stream.source().len())?;
            let _ = self.tree.set(Arc::new((**stream).clone().end()));
            return Ok(self.tree.get().expect("set above"));
        }
        let (doc, _) = html::FrameDoc::open(
            self.stored.source.clone(),
            &self.stored.runs,
            self.stored.next,
            budget,
        )?;
        let _ = self.tree.set(Arc::new(doc));
        Ok(self.tree.get().expect("set above"))
    }

    /// A streaming document's parse, uncounted (for its ids and counter).
    fn streamed(&self) -> &html::FrameDoc {
        self.get(&mut Budget::new())
            .expect("a stream's text parses")
    }

    /// The parsed document to change.
    pub fn get_mut(&mut self, budget: &mut Budget) -> Result<&mut html::FrameDoc> {
        self.get(budget)?;
        self.stored = Arc::default();
        self.stream = None;
        Ok(Arc::make_mut(self.tree.get_mut().expect("parsed above")))
    }

    /// Whether the parsed document is uniquely owned (so `get_mut` mutates in place without cloning).
    pub fn is_unique(&mut self) -> bool {
        self.stream.is_none()
            && self
                .tree
                .get_mut()
                .is_some_and(|arc| Arc::strong_count(arc) == 1)
    }

    /// Fast conservative check for `var(` in the document source (O(1) when parsed).
    pub fn may_have_var(&self) -> bool {
        if self.stream.is_none()
            && let Some(doc) = self.tree.get()
        {
            return doc.source_flags().may_have_var();
        }
        true
    }

    /// The parsed document as shared, for keeping a copy (the state before a batch).
    pub fn shared(&self, budget: &mut Budget) -> Result<Arc<html::FrameDoc>> {
        self.get(budget)?;
        Ok(Arc::clone(self.tree.get().expect("parsed above")))
    }

    /// The start tags the marker scan finds, without parsing.
    pub fn tags(&self) -> Vec<Tag> {
        scan_tags(self.source())
    }
}

/// A start tag as the marker scan finds it: a quick look at a source for marker attributes
/// (component instances), which CANVAS-COMP-027 asks for without running the parser.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tag {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    /// The text right after the start tag, up to the next tag (for labels).
    pub text: String,
}

impl Tag {
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }
}

/// The attributes of a start tag from just after its name, and where the tag ends.
fn read_attrs(html: &str, mut i: usize) -> (Vec<(String, String)>, usize) {
    let bytes = html.as_bytes();
    let mut attrs = Vec::new();
    loop {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= bytes.len() {
            return (attrs, i);
        }
        if bytes[i] == b'>' {
            return (attrs, i + 1);
        }
        let start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && !matches!(bytes[i], b'=' | b'>' | b'/')
        {
            i += 1;
        }
        let name = html[start..i].to_ascii_lowercase();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut value = "";
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let quote = bytes[i];
                let end = html[i + 1..]
                    .bytes()
                    .position(|b| b == quote)
                    .map_or(bytes.len(), |p| i + 1 + p);
                value = &html[i + 1..end];
                i = (end + 1).min(bytes.len());
            } else {
                let start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                    i += 1;
                }
                value = &html[start..i];
            }
        }
        if !name.is_empty() && !attrs.iter().any(|(n, _): &(String, String)| *n == name) {
            attrs.push((name, crate::components::decode_entities(value)));
        }
    }
}

/// The start tags of `html` outside comments, scripts and styles, in source order.
pub fn scan_tags(html: &str) -> Vec<Tag> {
    let bytes = html.as_bytes();
    let mut tags = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        let rest = &html[i..];
        if rest.starts_with("<!--") {
            i += rest.find("-->").map_or(rest.len(), |end| end + 3);
            continue;
        }
        let name_len = rest[1..]
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || *b == b'-')
            .count();
        if name_len == 0 || !bytes[i + 1].is_ascii_alphabetic() {
            i += 1;
            continue;
        }
        let name = rest[1..=name_len].to_ascii_lowercase();
        let (attrs, end) = read_attrs(html, i + 1 + name_len);
        let text_end = html[end..].find('<').map_or(html.len(), |p| end + p);
        tags.push(Tag {
            name: name.clone(),
            attrs,
            text: crate::components::decode_entities(&html[end..text_end]),
        });
        i = end.max(i + 1);
        if name == "script" || name == "style" {
            let needle: &[u8] = if name == "script" {
                b"</script"
            } else {
                b"</style"
            };
            let rest = &bytes[i..];
            let found = rest
                .windows(needle.len())
                .position(|w| w.eq_ignore_ascii_case(needle));
            i += found.unwrap_or(rest.len());
        }
    }
    tags
}

/// The asset ids a source names as `asset:<id>`, by a text scan that needs no parse (for
/// `removeAsset`'s check over every frame and version).
pub fn asset_refs(source: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut from = 0;
    while let Some(pos) = source[from..].find("asset:") {
        let start = from + pos + 6;
        let len = source[start..]
            .bytes()
            .take_while(|&b| crate::util::is_id_byte(b))
            .count();
        let id = &source[start..start + len];
        if !id.is_empty() && !out.iter().any(|x| x == id) {
            out.push(id.to_owned());
        }
        from = start;
    }
    out
}

#[inline]
fn find_ci(haystack: &[u8], needle_lower: &[u8]) -> Option<usize> {
    let first = *needle_lower.first()?;
    let n = needle_lower.len();
    if haystack.len() < n {
        return None;
    }
    let end = haystack.len() - n + 1;
    let mut i = 0;
    while i < end {
        if (haystack[i] | 0x20) == first && haystack[i..i + n].eq_ignore_ascii_case(needle_lower) {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// The authored CSS of a source: its `style` attribute values and `<style>` elements' text, in
/// source order, by a scan that needs no parse (CANVAS-MODEL-017 reads the stored source).
pub fn css_texts(source: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = source.as_bytes();
    let mut i = 0;
    while let Some(pos) = source[i..].find('<') {
        let tag_start = i + pos;
        let Some(end) = source[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + end;
        let tag = &source[tag_start..tag_end];
        let tag_bytes = tag.as_bytes();
        let mut search = 0;
        while let Some(p) = find_ci(&tag_bytes[search..], b"style") {
            let at = search + p;
            search = at + 5;
            let before_ok = at > 0 && tag_bytes[at - 1].is_ascii_whitespace();
            let rest = tag[at + 5..].trim_start();
            if !before_ok || !rest.starts_with('=') {
                continue;
            }
            let value_start = tag.len() - rest.len() + 1;
            let value = tag[value_start..].trim_start();
            let text = match value.as_bytes().first() {
                Some(&b'"') => value[1..].split('"').next().unwrap_or(""),
                Some(&b'\'') => value[1..].split('\'').next().unwrap_or(""),
                _ => value.split(char::is_whitespace).next().unwrap_or(""),
            };
            out.push(decode_basic(text));
        }
        i = tag_end + 1;
        if tag_bytes.len() >= 6
            && tag_bytes[..6].eq_ignore_ascii_case(b"<style")
            && bytes
                .get(tag_start + 6)
                .is_some_and(|b| b.is_ascii_whitespace() || *b == b'>')
        {
            let close = find_ci(&bytes[i..], b"</style").map_or(bytes.len(), |c| i + c);
            out.push(source[i..close].to_owned());
            i = close;
        }
    }
    out
}

fn decode_basic(text: &str) -> String {
    crate::html::decode_entities(text)
}

/// Whether an element lies inside the `<body>` (comments and anchors go on such elements).
pub fn in_body(doc: &html::FrameDoc, node: html::NodeId) -> bool {
    let tree = doc.tree();
    let mut p = tree.parent_element(node);
    while let Some(x) = p {
        if tree.is_html(x, "body") {
            return true;
        }
        p = tree.parent_element(x);
    }
    false
}

/// An element's text: its text nodes, outside `script`, `style` and `template`.
pub fn text_of(doc: &html::FrameDoc, node: html::NodeId) -> String {
    let tree = doc.tree();
    let mut out = String::new();
    for n in tree.descendants(node) {
        if let Some(td) = tree.text(n) {
            let skipped = {
                let mut p = tree.parent_element(n);
                let mut skip = false;
                while let Some(x) = p {
                    if ["script", "style", "template"]
                        .iter()
                        .any(|t| tree.is_html(x, t))
                    {
                        skip = true;
                        break;
                    }
                    if x == node {
                        break;
                    }
                    p = tree.parent_element(x);
                }
                skip
            };
            if !skipped {
                out.push_str(&td.text);
            }
        }
    }
    out
}

/// An element's label (CANVAS-PROTO-011): `#<html id>`, else its first 40 characters of text in
/// quotes, else `.<first class>`, else its tag.
pub fn label(doc: &html::FrameDoc, node: html::NodeId) -> String {
    let tree = doc.tree();
    let e = tree.el(node);
    crate::prototypes::label(
        &e.name,
        tree.attr(node, "id"),
        &text_of(doc, node),
        tree.attr(node, "class"),
    )
}

/// An element's attributes as name and value pairs.
pub fn attrs(doc: &html::FrameDoc, node: html::NodeId) -> Vec<(String, String)> {
    doc.tree()
        .attrs(node)
        .iter()
        .map(|a| (a.name.clone(), a.value.clone()))
        .collect()
}
