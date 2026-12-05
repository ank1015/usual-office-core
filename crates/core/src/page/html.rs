//! A page's HTML, read as a browser reads it as far as an edit needs (decision 0022): where each
//! element begins and ends, what it holds, and its attributes, with the spans of each in the
//! text, so that an edit changes only the element's own text.
//!
//! Its tags are read as HTML's are: names without case, attributes quoted or not, comments and
//! doctypes skipped, raw text in `<script>`, `<style>`, `<textarea>` and `<title>` up to their end
//! tag. Elements are nested as they open and close, with the rules that matter for what is
//! written by hand: void elements (`<img>`, `<br>`…) hold nothing; `<p>` closes before a block,
//! `<li>`, `<dt>`/`<dd>`, `<tr>`, `<td>`/`<th>` and `<option>` before another of theirs; an end
//! tag closes what is open inside the element it ends; an end tag with nothing open of its name
//! is left; what is open at the end of the text ends there.

use std::ops::Range;

/// The elements that hold nothing and have no end tag.
const VOID: &[&str] = &[
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];

/// Elements whose content is text, up to their end tag.
const RAW: &[&str] = &[
    "script", "style", "textarea", "title", "xmp", "noembed", "noframes",
];

/// What closes an open `<p>` (the blocks of HTML's list).
const CLOSES_P: &[&str] = &[
    "address",
    "article",
    "aside",
    "blockquote",
    "details",
    "dialog",
    "div",
    "dl",
    "fieldset",
    "figcaption",
    "figure",
    "footer",
    "form",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hgroup",
    "hr",
    "main",
    "menu",
    "nav",
    "ol",
    "p",
    "pre",
    "section",
    "table",
    "ul",
];

/// An attribute of a start tag.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Attribute {
    /// Lowercased.
    pub(crate) name: String,
    /// Its value, its character references decoded; empty for one written without.
    pub(crate) value: String,
    /// The whole attribute, `name="value"`, in the text.
    pub(crate) span: Range<usize>,
}

/// An element of the HTML.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Element {
    /// Lowercased.
    pub(crate) name: String,
    pub(crate) attributes: Vec<Attribute>,
    /// Its start tag, `<div …>`.
    pub(crate) start: Range<usize>,
    /// Where the name in the start tag ends: where an attribute is added.
    pub(crate) name_end: usize,
    /// What it holds, between its start tag and its end (empty for a void element).
    pub(crate) content: Range<usize>,
    /// All of it: its start tag to its end tag, or to where it was closed.
    pub(crate) outer: Range<usize>,
    /// The element it is in, by its place in [`Document::elements`].
    pub(crate) parent: Option<usize>,
    /// The elements in it, in order.
    pub(crate) children: Vec<usize>,
    /// Its end tag was written (`</div>`), not left to be closed by another.
    pub(crate) ended: bool,
}

impl Element {
    pub(crate) fn attribute(&self, name: &str) -> Option<&Attribute> {
        self.attributes.iter().find(|a| a.name == name)
    }

    pub(crate) fn is_void(&self) -> bool {
        VOID.contains(&self.name.as_str())
    }
}

/// The elements of an HTML text, in the order they begin.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct Document {
    pub(crate) elements: Vec<Element>,
}

fn is_name_char(c: u8) -> bool {
    !(c.is_ascii_whitespace() || c == b'/' || c == b'>' || c == b'<')
}

fn starts_with_ignore_case(text: &[u8], at: usize, wanted: &str) -> bool {
    text.len() >= at + wanted.len()
        && text[at..at + wanted.len()].eq_ignore_ascii_case(wanted.as_bytes())
}

/// Finds `needle` (ASCII, any case) in `text` from `from`.
fn find_ignore_case(text: &[u8], from: usize, needle: &str) -> Option<usize> {
    (from..=text.len().saturating_sub(needle.len()))
        .find(|&i| starts_with_ignore_case(text, i, needle))
}

/// Decodes the character references an attribute's value has: the named ones HTML pages use
/// most, and numeric ones; any other is left as it is written.
pub(crate) fn decode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest[1..].find(';').map(|e| e + 1);
        let decoded = end.and_then(|end| {
            let name = &rest[1..end];
            let c = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" | "#39" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                _ => name
                    .strip_prefix("#x")
                    .or_else(|| name.strip_prefix("#X"))
                    .and_then(|hex| u32::from_str_radix(hex, 16).ok())
                    .or_else(|| name.strip_prefix('#').and_then(|d| d.parse().ok()))
                    .and_then(char::from_u32),
            };
            c.map(|c| (c, end))
        });
        if let Some((c, end)) = decoded {
            out.push(c);
            rest = &rest[end + 1..];
        } else {
            out.push('&');
            rest = &rest[1..];
        }
    }
    out.push_str(rest);
    out
}

/// An attribute's value, as it is written between double quotes.
pub(crate) fn escape_attribute(value: &str) -> String {
    value.replace('&', "&amp;").replace('"', "&quot;")
}

/// Text, as it is written as an element's content.
pub(crate) fn escape_text(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// A start tag's attributes, from just after its name to its `>`; and where the tag ends, and
/// whether it ends with `/>`.
fn read_attributes(text: &str, from: usize) -> (Vec<Attribute>, usize, bool) {
    let bytes = text.as_bytes();
    let mut i = from;
    let mut attributes = Vec::new();
    loop {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            if bytes[i] == b'/' && bytes.get(i + 1) == Some(&b'>') {
                return (attributes, i + 2, true);
            }
            i += 1;
        }
        if i >= bytes.len() {
            return (attributes, bytes.len(), false);
        }
        if bytes[i] == b'>' {
            return (attributes, i + 1, false);
        }
        let start = i;
        // A name: up to whitespace, `/`, `>` or `=` (an `=` first is part of it, as HTML has).
        i += 1;
        while i < bytes.len() && is_name_char(bytes[i]) && bytes[i] != b'=' {
            i += 1;
        }
        let name = text[start..i].to_ascii_lowercase();
        let mut j = i;
        while j < bytes.len() && bytes[j].is_ascii_whitespace() {
            j += 1;
        }
        let mut value = String::new();
        if bytes.get(j) == Some(&b'=') {
            j += 1;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if let Some(&quote @ (b'"' | b'\'')) = bytes.get(j) {
                let end = text[j + 1..]
                    .find(quote as char)
                    .map_or(bytes.len(), |e| j + 1 + e);
                value = decode(&text[j + 1..end]);
                i = (end + 1).min(bytes.len());
            } else {
                let mut end = j;
                while end < bytes.len() && !bytes[end].is_ascii_whitespace() && bytes[end] != b'>' {
                    end += 1;
                }
                value = decode(&text[j..end]);
                i = end;
            }
        }
        attributes.push(Attribute {
            name,
            value,
            span: start..i,
        });
    }
}

impl Document {
    /// Reads `text`, in one pass: what each tag does to what is open is clearest in one place.
    #[allow(clippy::too_many_lines)]
    pub(crate) fn read(text: &str) -> Self {
        let bytes = text.as_bytes();
        let mut elements: Vec<Element> = Vec::new();
        let mut open: Vec<usize> = Vec::new();
        let mut i = 0;
        while let Some(lt) = text[i..].find('<').map(|at| i + at) {
            i = lt;
            if starts_with_ignore_case(bytes, i, "<!--") {
                i = text[i + 4..]
                    .find("-->")
                    .map_or(bytes.len(), |end| i + 4 + end + 3);
                continue;
            }
            if bytes.get(i + 1) == Some(&b'!') || bytes.get(i + 1) == Some(&b'?') {
                i = text[i..].find('>').map_or(bytes.len(), |end| i + end + 1);
                continue;
            }
            if bytes.get(i + 1) == Some(&b'/') {
                let start = i + 2;
                let mut end = start;
                while end < bytes.len() && is_name_char(bytes[end]) {
                    end += 1;
                }
                if end == start {
                    i += 2;
                    continue;
                }
                let name = text[start..end].to_ascii_lowercase();
                let close = text[end..].find('>').map_or(bytes.len(), |e| end + e + 1);
                if let Some(depth) = open.iter().rposition(|&e| elements[e].name == name) {
                    // What is open inside it ends where its end tag begins.
                    for &inner in &open[depth + 1..] {
                        elements[inner].content.end = i;
                        elements[inner].outer.end = i;
                    }
                    let ended = open[depth];
                    elements[ended].content.end = i;
                    elements[ended].outer.end = close;
                    elements[ended].ended = true;
                    open.truncate(depth);
                }
                i = close;
                continue;
            }
            let start = i + 1;
            if !bytes.get(start).is_some_and(u8::is_ascii_alphabetic) {
                i += 1;
                continue;
            }
            let mut name_end = start;
            while name_end < bytes.len() && is_name_char(bytes[name_end]) {
                name_end += 1;
            }
            let name = text[start..name_end].to_ascii_lowercase();
            let (attributes, tag_end, self_closing) = read_attributes(text, name_end);
            // What this start tag closes first.
            let closes = |open_name: &str| match name.as_str() {
                "li" => open_name == "li",
                "dt" | "dd" => open_name == "dt" || open_name == "dd",
                "tr" => matches!(open_name, "tr" | "td" | "th"),
                "td" | "th" => open_name == "td" || open_name == "th",
                "option" => open_name == "option",
                _ => open_name == "p" && CLOSES_P.contains(&name.as_str()),
            };
            while let Some(&top) = open.last() {
                if !closes(&elements[top].name) {
                    break;
                }
                elements[top].content.end = i;
                elements[top].outer.end = i;
                open.pop();
            }
            let index = elements.len();
            let parent = open.last().copied();
            if let Some(parent) = parent {
                elements[parent].children.push(index);
            }
            // In SVG and MathML, `/>` ends an element; in HTML only a void one has no end.
            let in_foreign = open
                .iter()
                .any(|&e| elements[e].name == "svg" || elements[e].name == "math");
            let empty = VOID.contains(&name.as_str())
                || (self_closing && (in_foreign || name == "svg" || name == "math"));
            elements.push(Element {
                name: name.clone(),
                attributes,
                start: i..tag_end,
                name_end,
                content: tag_end..tag_end,
                outer: i..tag_end,
                parent,
                children: Vec::new(),
                ended: empty,
            });
            i = tag_end;
            if empty {
                continue;
            }
            if RAW.contains(&name.as_str()) {
                let end = find_ignore_case(bytes, i, &format!("</{name}")).unwrap_or(bytes.len());
                let close = text[end..].find('>').map_or(bytes.len(), |e| end + e + 1);
                elements[index].content = i..end;
                elements[index].outer = elements[index].start.start..close;
                elements[index].ended = end < bytes.len();
                i = close;
                continue;
            }
            open.push(index);
        }
        for &left in &open {
            elements[left].content.end = bytes.len();
            elements[left].outer.end = bytes.len();
        }
        Self { elements }
    }

    /// The element with this ID.
    pub(crate) fn by_id(&self, id: &str) -> Option<usize> {
        self.elements
            .iter()
            .position(|e| e.attribute(super::ID).is_some_and(|a| a.value == id))
    }

    /// Whether `inner` is `outer` or in it.
    pub(crate) fn within(&self, mut inner: usize, outer: usize) -> bool {
        loop {
            if inner == outer {
                return true;
            }
            match self.elements[inner].parent {
                Some(parent) => inner = parent,
                None => return false,
            }
        }
    }

    /// The `<body>` written in it, if there is one.
    pub(crate) fn body(&self) -> Option<usize> {
        self.elements.iter().position(|e| e.name == "body")
    }

    /// Whether an element is shown as itself, and so has an ID: not the document's frame or head,
    /// nor a script, style or template, nor what is in an `<svg>` or `<math>`.
    pub(crate) fn takes_id(&self, index: usize) -> bool {
        let element = &self.elements[index];
        if matches!(
            element.name.as_str(),
            "html"
                | "head"
                | "script"
                | "style"
                | "template"
                | "title"
                | "meta"
                | "link"
                | "base"
                | "noscript"
        ) {
            return false;
        }
        let mut up = element.parent;
        while let Some(parent) = up {
            if matches!(
                self.elements[parent].name.as_str(),
                "head" | "template" | "svg" | "math" | "noscript"
            ) {
                return false;
            }
            up = self.elements[parent].parent;
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(text: &str) -> Vec<(String, Option<usize>)> {
        let document = Document::read(text);
        document
            .elements
            .iter()
            .map(|e| (e.name.clone(), e.parent))
            .collect()
    }

    fn content<'a>(text: &'a str, document: &Document, index: usize) -> &'a str {
        &text[document.elements[index].content.clone()]
    }

    #[test]
    fn elements_nest_as_they_open_and_close() {
        let text = "<div class=a><p>One <b>two</b></p><img src=x.png alt='a > b'><br/></div>";
        let document = Document::read(text);
        let names: Vec<_> = document.elements.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["div", "p", "b", "img", "br"]);
        assert_eq!(document.elements[0].children, [1, 3, 4]);
        assert_eq!(content(text, &document, 1), "One <b>two</b>");
        assert_eq!(
            &text[document.elements[1].outer.clone()],
            "<p>One <b>two</b></p>"
        );
        assert_eq!(
            document.elements[3].attribute("alt").unwrap().value,
            "a > b"
        );
        assert_eq!(
            document.elements[3].attribute("src").unwrap().value,
            "x.png"
        );
        assert!(document.elements[0].ended);
    }

    #[test]
    fn script_style_and_comments_are_text() {
        let text = "<style>p > a { color: red }</style><!-- <div> --><script>if (a < b) document.write('<p>')</script><p>x";
        assert_eq!(
            names(text),
            [
                ("style".into(), None),
                ("script".into(), None),
                ("p".into(), None)
            ]
        );
        let document = Document::read(text);
        assert_eq!(
            content(text, &document, 1),
            "if (a < b) document.write('<p>')"
        );
        // What is open at the end ends there.
        assert_eq!(content(text, &document, 2), "x");
        assert!(!document.elements[2].ended);
    }

    #[test]
    fn some_elements_close_by_themselves() {
        let text = "<ul><li>a<li>b</ul><p>one<div>two</div><table><tr><td>1<td>2<tr><td>3</table>";
        let document = Document::read(text);
        let parent = |i: usize| document.elements[i].parent;
        // ul, li, li, p, div, table, tr, td, td, tr, td
        assert_eq!(parent(1), Some(0));
        assert_eq!(parent(2), Some(0));
        assert_eq!(content(text, &document, 1), "a");
        assert_eq!(content(text, &document, 3), "one");
        assert_eq!(parent(4), None);
        assert_eq!(parent(9), Some(5));
        assert_eq!(content(text, &document, 8), "2");
    }

    #[test]
    fn an_end_tag_closes_what_is_open_inside() {
        let text = "<section><div><span>a</section><p>b</p>";
        let document = Document::read(text);
        assert_eq!(content(text, &document, 0), "<div><span>a");
        assert_eq!(content(text, &document, 2), "a");
        assert_eq!(document.elements[3].parent, None);
        // A stray end tag is left.
        let stray = Document::read("<p>a</div>b</p>");
        assert_eq!(stray.elements.len(), 1);
        assert_eq!(
            &"<p>a</div>b</p>"[stray.elements[0].content.clone()],
            "a</div>b"
        );
    }

    #[test]
    fn svg_children_end_with_a_slash() {
        let text = "<svg><circle r=1 /><path d='M0'/></svg><span>x</span>";
        let document = Document::read(text);
        assert_eq!(document.elements[1].parent, Some(0));
        assert_eq!(document.elements[2].parent, Some(0));
        assert_eq!(document.elements[3].parent, None);
        assert!(!document.takes_id(1));
        assert!(document.takes_id(0));
    }

    #[test]
    fn references_in_values_are_decoded() {
        assert_eq!(
            decode("a &amp; b &quot;c&quot; &#39;d&#x27; &lt;"),
            "a & b \"c\" 'd' <"
        );
        assert_eq!(decode("& &unknown; &"), "& &unknown; &");
    }
}
