//! THE SEAM between the canvas and the inside of a frame (CANVAS-EL).
//!
//! Everything the canvas needs from a frame's HTML goes through this file, and nothing else in
//! the crate looks into frame sources. Until the elements builder's `html::FrameDoc` is merged,
//! `FrameDoc` here holds the source as a string with its element-id runs and counter, as the
//! file stores them, and gives elements ids by a rough scan of start tags. The free functions
//! below (display text, escaped-HTML repair, inline data, asset references, CSS text) stand in
//! for the elements builder's; each says what replaces it. Swap this file for `html::FrameDoc`
//! and those functions at integration.

use crate::change::ElementChanges;
use crate::error::{Error, Result};

/// A frame's document: its source, its elements' ids in tree order, and its id counter.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrameDoc {
    source: String,
    ids: Vec<u64>,
    next: u64,
}

/// Element ids as the file writes them: runs `[start, count]`.
pub type IdRuns = Vec<[u64; 2]>;

pub fn to_runs(ids: &[u64]) -> IdRuns {
    let mut runs: IdRuns = Vec::new();
    for &id in ids {
        match runs.last_mut() {
            Some([start, count]) if *start + *count == id => *count += 1,
            _ => runs.push([id, 1]),
        }
    }
    runs
}

pub fn from_runs(runs: &[[u64; 2]]) -> Vec<u64> {
    runs.iter()
        .flat_map(|&[start, count]| start..start.saturating_add(count))
        .collect()
}

pub fn element_id(id: u64) -> String {
    format!("e{id}")
}

/// `eN` as its number, for N ≥ 1 without leading zeros.
pub fn parse_element_id(id: &str) -> Option<u64> {
    let digits = id.strip_prefix('e')?;
    if digits.is_empty() || digits.starts_with('0') || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// SEAM: how many elements the parse of `html` has. The elements builder's tree replaces this
/// rough count: `html`, `head` and `body` (implied or written), plus every other start tag
/// outside comments, scripts and styles.
fn count_elements(html: &str) -> u64 {
    let bytes = html.as_bytes();
    let mut count = 3;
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
        if !matches!(name.as_str(), "html" | "head" | "body") {
            count += 1;
        }
        i += 1 + name_len;
        if name == "script" || name == "style" {
            let close = format!("</{name}");
            let lower = html[i..].to_ascii_lowercase();
            i += lower.find(&close).unwrap_or(lower.len());
        }
    }
    count
}

/// SEAM: a start tag as the rough scan finds it, with the id of its element: `html`, `head` and
/// `body` take the first three ids, every other start tag the next, in source order. The
/// elements builder's tree replaces this.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tag {
    pub id: String,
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

/// SEAM: the start tags of `html` with their elements' ids, as [`count_elements`] counts them.
fn scan_tags(html: &str, ids: &[u64]) -> Vec<Tag> {
    let bytes = html.as_bytes();
    let mut tags = Vec::new();
    let mut next = 3;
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
        let slot = match name.as_str() {
            "html" => 0,
            "head" => 1,
            "body" => 2,
            _ => {
                next += 1;
                next - 1
            }
        };
        let (attrs, end) = read_attrs(html, i + 1 + name_len);
        let text_end = html[end..].find('<').map_or(html.len(), |p| end + p);
        if let Some(&id) = ids.get(slot) {
            tags.push(Tag {
                id: element_id(id),
                name: name.clone(),
                attrs,
                text: crate::components::decode_entities(&html[end..text_end]),
            });
        }
        i = end.max(i + 1);
        if name == "script" || name == "style" {
            let close = format!("</{name}");
            let lower = html[i..].to_ascii_lowercase();
            i += lower.find(&close).unwrap_or(lower.len());
        }
    }
    tags
}

impl FrameDoc {
    /// A new document parsed from `html`, its elements numbered from `next`.
    pub fn parse(html: &str, next: u64) -> Self {
        let count = count_elements(html);
        Self {
            source: html.to_owned(),
            ids: (next..next + count).collect(),
            next: next + count,
        }
    }

    /// A document as a file stores it. Ids that do not fit the parse (CANVAS-EL-005) are
    /// replaced by fresh ones from the counter.
    pub fn open(source: String, runs: &[[u64; 2]], next: u64) -> Self {
        let ids = from_runs(runs);
        let mut seen = std::collections::BTreeSet::new();
        let fits = ids.len() as u64 == count_elements(&source)
            && ids
                .iter()
                .all(|&id| id >= 1 && id < next && seen.insert(id));
        if fits {
            Self { source, ids, next }
        } else {
            let mut doc = Self::parse(&source, next.max(1));
            doc.source = source;
            doc
        }
    }

    pub fn source(&self) -> &str {
        &self.source
    }

    pub fn ids(&self) -> &[u64] {
        &self.ids
    }

    pub fn runs(&self) -> IdRuns {
        to_runs(&self.ids)
    }

    pub fn next_element_id(&self) -> u64 {
        self.next
    }

    pub fn element_count(&self) -> usize {
        self.ids.len()
    }

    pub fn has_element(&self, id: &str) -> bool {
        parse_element_id(id).is_some_and(|n| self.ids.contains(&n))
    }

    /// SEAM: whether an element is in the body (comments and anchors must be). The rough scan
    /// knows only that the first three are `html`, `head` and `body`.
    pub fn in_body(&self, id: &str) -> bool {
        let Some(n) = parse_element_id(id) else {
            return false;
        };
        self.ids
            .iter()
            .position(|&x| x == n)
            .is_some_and(|i| i >= 3)
    }

    /// SEAM: the start tags written in the source, with their elements' ids (the rough scan).
    pub fn tags(&self) -> Vec<Tag> {
        scan_tags(&self.source, &self.ids)
    }

    /// SEAM: an element's outer HTML in the stored source (a comment's snippet). Needs the tree.
    pub fn outer_html(&self, _id: &str) -> Option<String> {
        None
    }

    /// SEAM: an element's label (CANVAS-PROTO-011). Needs the tree.
    pub fn label(&self, _id: &str) -> Option<String> {
        None
    }

    /// Replaces the whole document (CANVAS-EL-031). `ids`, when restoring, gives one id per
    /// element; they must have been issued before.
    pub fn set_document(&mut self, html: &str, ids: Option<&[String]>) -> Result<()> {
        let Some(ids) = ids else {
            if html != self.source {
                *self = Self::parse(html, self.next);
            }
            return Ok(());
        };
        let mut numbers = Vec::with_capacity(ids.len());
        for id in ids {
            match parse_element_id(id) {
                Some(n) if n < self.next && !numbers.contains(&n) => numbers.push(n),
                _ => {
                    return Err(Error::invalid(format!(
                        "{id} is not an element id this frame issued"
                    )));
                }
            }
        }
        html.clone_into(&mut self.source);
        self.ids = numbers;
        Ok(())
    }

    /// Appends a stream chunk. Elements whose start tags arrived earlier keep their ids.
    pub fn append(&mut self, chunk: &str) {
        let before = count_elements(&self.source);
        self.source.push_str(chunk);
        let after = count_elements(&self.source);
        for _ in before..after {
            self.ids.push(self.next);
            self.next += 1;
        }
    }

    /// Puts back a document exactly, ids and all, keeping the counter where it is (it is never
    /// lowered).
    pub fn restore(&mut self, source: &str, runs: &[[u64; 2]]) {
        let ids = from_runs(runs);
        let top = ids.iter().copied().max().unwrap_or(0);
        source.clone_into(&mut self.source);
        self.ids = ids;
        self.next = self.next.max(top + 1);
    }
}

/// SEAM: the elements a batch added, removed and changed, from the ids before and after. The
/// tree diff replaces this (`changed` needs it).
pub fn element_changes(before: &[u64], after: &[u64]) -> ElementChanges {
    let old: std::collections::BTreeSet<u64> = before.iter().copied().collect();
    let new: std::collections::BTreeSet<u64> = after.iter().copied().collect();
    ElementChanges {
        added: after
            .iter()
            .filter(|id| !old.contains(id))
            .map(|&id| element_id(id))
            .collect(),
        removed: before
            .iter()
            .filter(|id| !new.contains(id))
            .map(|&id| element_id(id))
            .collect(),
        changed: Vec::new(),
        renamed_html_ids: Vec::new(),
    }
}

/// The stream's display text (CANVAS-AGENT-017). SEAM: the elements builder's repair
/// function replaces this.
pub fn display_text(source: &str) -> String {
    let mut text = source.to_owned();
    if let Some(lt) = text.rfind('<')
        && text.rfind('>').is_none_or(|gt| lt > gt)
    {
        text.truncate(lt);
    }
    let lower = text.to_ascii_lowercase();
    if let Some(open) = lower.rfind("<script")
        && !lower[open..].contains("</script")
    {
        // The last unclosed one: every earlier `<script` is closed or before this one.
        let mut cut = open;
        while let Some(earlier) = lower[..cut].rfind("<script") {
            if lower[earlier..].contains("</script") {
                break;
            }
            cut = earlier;
        }
        text.truncate(cut);
    }
    let lower = text.to_ascii_lowercase();
    if let Some(open) = lower.rfind("<style")
        && !lower[open..].contains("</style")
    {
        text.push_str("</style>");
    }
    if let Some(open) = text.rfind("<!--")
        && !text[open..].contains("-->")
    {
        text.truncate(open);
    }
    text
}

/// CANVAS-AGENT-023: `html` decoded one level when it is wholly escaped. SEAM: the elements
/// builder's repair function replaces this.
pub fn repair_escaped(html: &str) -> Option<String> {
    if html.contains('<') || !wholly_escaped(html) {
        return None;
    }
    Some(decode_escaped(html))
}

/// Whether text has an escaped `<` followed by a letter, `/` or `!`.
pub fn wholly_escaped(html: &str) -> bool {
    let bytes = html.as_bytes();
    let mut i = 0;
    while let Some(pos) = html[i..].find('&') {
        let start = i + pos;
        if let Some((ch, len)) = entity_at(&html[start..])
            && ch == '<'
            && bytes
                .get(start + len)
                .is_some_and(|b| b.is_ascii_alphabetic() || *b == b'/' || *b == b'!')
        {
            return true;
        }
        i = start + 1;
    }
    false
}

/// The character an entity of the repair's set stands for, and the entity's length.
fn entity_at(text: &str) -> Option<(char, usize)> {
    let semi = text[..text.len().min(16)].find(';')?;
    let body = &text[1..semi];
    let ch = match body {
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "amp" => '&',
        _ => {
            let n = if let Some(hex) = body.strip_prefix("#x").or_else(|| body.strip_prefix("#X")) {
                u32::from_str_radix(hex, 16).ok()?
            } else {
                body.strip_prefix('#')?.parse::<u32>().ok()?
            };
            match n {
                60 => '<',
                62 => '>',
                34 => '"',
                39 => '\'',
                38 => '&',
                _ => return None,
            }
        }
    };
    Some((ch, semi + 1))
}

pub fn decode_escaped(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    while i < html.len() {
        let rest = &html[i..];
        if rest.starts_with('&')
            && let Some((ch, len)) = entity_at(rest)
        {
            out.push(ch);
            i += len;
            continue;
        }
        let c = rest.chars().next().unwrap_or('\0');
        out.push(c);
        i += c.len_utf8();
    }
    out
}

/// One item of inline data a write adds (CANVAS-AGENT-021).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct InlineItem {
    pub kind: &'static str,
    pub mime: String,
    pub bytes: usize,
}

/// CANVAS-AGENT-021: refuses `submitted` when it adds base64 data URIs that `held` does not
/// have. SEAM: the elements builder's check (with base64 blocks) replaces this; this one finds
/// data URIs only.
pub fn check_inline_data(submitted: &str, held: &str) -> Result<()> {
    let mut items = Vec::new();
    let lower = submitted.to_ascii_lowercase();
    let mut from = 0;
    while let Some(pos) = lower[from..].find("data:") {
        let start = from + pos;
        from = start + 5;
        let Some(semi) = lower[start..].find(";base64,") else {
            continue;
        };
        let header = &lower[start + 5..start + semi];
        if header
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, ',' | '"' | '\'' | '(' | ')' | '<' | '>'))
        {
            continue;
        }
        let payload_start = start + semi + 8;
        let payload = submitted[payload_start..]
            .bytes()
            .take_while(|b| {
                b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'_' | b'-')
            })
            .count();
        let whole = &submitted[start..payload_start + payload];
        if held.contains(whole) {
            continue;
        }
        let mime = header.split(';').next().unwrap_or("");
        let mime = if mime.contains('/') {
            mime.to_owned()
        } else {
            "application/octet-stream".to_owned()
        };
        items.push(InlineItem {
            kind: inline_kind(&mime),
            mime,
            bytes: payload * 3 / 4,
        });
    }
    if items.is_empty() {
        return Ok(());
    }
    Err(Error::new(
        "inline_data",
        "the write adds base64 data to HTML: add the file as an asset and refer to it as \
         asset:<id>, and write an SVG as markup",
    )
    .with_details(serde_json::json!({ "items": items })))
}

fn inline_kind(mime: &str) -> &'static str {
    if mime.starts_with("font/")
        || ["font", "woff", "truetype", "opentype", "fontobject"]
            .iter()
            .any(|w| mime.contains(w))
    {
        "font"
    } else if mime == "image/svg+xml" {
        "svg"
    } else if mime.starts_with("image/") {
        "image"
    } else if mime.starts_with("video/") || mime.starts_with("audio/") {
        "media"
    } else {
        "other"
    }
}

/// SEAM: the asset ids a source names as `asset:<id>`. The elements builder's list of places
/// (CANVAS-EL-009) replaces this text scan.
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

/// SEAM: the authored CSS of a source: its `style` attribute values and `<style>` elements'
/// text, in source order. The tree replaces this scan.
pub fn css_texts(source: &str) -> Vec<String> {
    let mut out = Vec::new();
    let lower = source.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut i = 0;
    while let Some(pos) = lower[i..].find('<') {
        let tag_start = i + pos;
        let Some(end) = lower[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + end;
        let tag = &source[tag_start..tag_end];
        let tag_lower = &lower[tag_start..tag_end];
        let mut search = 0;
        while let Some(p) = tag_lower[search..].find("style") {
            let at = search + p;
            search = at + 5;
            let before_ok = at > 0 && tag_lower.as_bytes()[at - 1].is_ascii_whitespace();
            let rest = tag_lower[at + 5..].trim_start();
            if !before_ok || !rest.starts_with('=') {
                continue;
            }
            let value_start = tag.len() - rest.len() + 1;
            let value = tag[value_start..].trim_start();
            let text = match value.chars().next() {
                Some(q @ ('"' | '\'')) => value[1..].split(q).next().unwrap_or(""),
                _ => value.split(char::is_whitespace).next().unwrap_or(""),
            };
            out.push(decode_basic(text));
        }
        i = tag_end + 1;
        if tag_lower.starts_with("<style")
            && bytes
                .get(tag_start + 6)
                .is_some_and(|b| b.is_ascii_whitespace() || *b == b'>')
        {
            let close = lower[i..].find("</style").map_or(lower.len(), |c| i + c);
            out.push(source[i..close].to_owned());
            i = close;
        }
    }
    out
}

fn decode_basic(text: &str) -> String {
    if text.contains('&') {
        decode_escaped(text)
    } else {
        text.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_agent_017_display_text() {
        assert_eq!(display_text("<p>a</p><div cla"), "<p>a</p>");
        assert_eq!(display_text("<p>a</p><script>let a ="), "<p>a</p>");
        assert_eq!(
            display_text("<style>.a{color:red"),
            "<style>.a{color:red</style>"
        );
        assert_eq!(display_text("<p>a</p><!-- note"), "<p>a</p>");
        assert_eq!(
            display_text("<script>1</script><p>x</p>"),
            "<script>1</script><p>x</p>"
        );
    }

    #[test]
    fn canvas_agent_023_escaped_repair() {
        assert_eq!(
            repair_escaped("&lt;!doctype html&gt;&lt;p&gt;Hi&lt;/p&gt;").as_deref(),
            Some("<!doctype html><p>Hi</p>")
        );
        assert_eq!(repair_escaped("widths under &lt; 600px"), None);
        assert_eq!(repair_escaped("<p>&lt;div&gt;</p>"), None);
        assert_eq!(
            repair_escaped("&#x003C;b&#62;&amp;amp;").as_deref(),
            Some("<b>&amp;")
        );
    }

    #[test]
    fn canvas_agent_021_data_uris() {
        let err =
            check_inline_data("<img src=\"data:image/png;base64,iVBORw0KGgo=\">", "").unwrap_err();
        assert_eq!(err.code(), "inline_data");
        let uri = "data:font/woff2;base64,d09GMgABAAAA";
        assert!(check_inline_data(&format!("a {uri} b {uri}"), uri).is_ok());
        assert!(check_inline_data("data:image/svg+xml,%3Csvg%3E", "").is_ok());
    }

    #[test]
    fn ids_round_trip_as_runs() {
        let ids = [1, 2, 3, 5, 6, 9];
        assert_eq!(to_runs(&ids), vec![[1, 3], [5, 2], [9, 1]]);
        assert_eq!(from_runs(&to_runs(&ids)), ids);
        assert_eq!(parse_element_id("e12"), Some(12));
        assert_eq!(parse_element_id("e012"), None);
    }

    #[test]
    fn css_is_found() {
        let css = css_texts(
            "<p style=\"font: 600 14px 'Brand Sans'\">x</p><style>h1{font-family:Inter}</style>",
        );
        assert_eq!(
            css,
            vec!["font: 600 14px 'Brand Sans'", "h1{font-family:Inter}"]
        );
    }
}
