//! XML, as Office's parts are written in it: written escaped, and read into a tree whose names
//! are their namespaces and local names, whatever prefixes a file gives them.
//!
//! What is read is what XML 1.0 and Office need: elements, attributes, text, CDATA, character and
//! the five named references; comments and processing instructions are skipped. A document type
//! is refused, as Office Open XML has none (and its entities could make a small file huge).

use std::borrow::Cow;

/// The namespace of `xml:space`.
pub const WORD: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
pub const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
pub const MATH: &str = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const XML: &str = "http://www.w3.org/XML/1998/namespace";

/// The deepest elements are nested: far deeper than any document's, and shallow enough to read
/// them back without running out of stack.
const MAX_DEPTH: usize = 400;

/// Office's Strict namespaces, read as their Transitional ones: the same elements, so that a
/// Strict file is read as any other.
const STRICT: [(&str, &str); 6] = [
    (
        "http://purl.oclc.org/ooxml/spreadsheetml/main",
        "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    ),
    (
        "http://purl.oclc.org/ooxml/wordprocessingml/main",
        "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    ),
    (
        "http://purl.oclc.org/ooxml/officeDocument/relationships",
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    ),
    (
        "http://purl.oclc.org/ooxml/drawingml/main",
        "http://schemas.openxmlformats.org/drawingml/2006/main",
    ),
    (
        "http://purl.oclc.org/ooxml/officeDocument/math",
        "http://schemas.openxmlformats.org/officeDocument/2006/math",
    ),
    (
        "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing",
        "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    ),
];

pub type Namespaces = std::collections::BTreeMap<String, String>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fragment {
    pub source: String,
    pub namespaces: Namespaces,
}

pub fn namespace_attr(prefix: &str) -> String {
    if prefix.is_empty() {
        "xmlns".into()
    } else {
        format!("xmlns:{prefix}")
    }
}

pub fn standalone(source: &str, namespaces: &Namespaces) -> String {
    let end = source
        .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
        .unwrap_or(source.len());
    let mut out = source[..end].to_owned();
    for (prefix, uri) in namespaces {
        out.push(' ');
        out.push_str(&namespace_attr(prefix));
        out.push_str("=\"");
        out.push_str(&escape(uri));
        out.push('"');
    }
    out.push_str(&source[end..]);
    out
}

/// An element: its namespace (empty for none), its local name, its attributes and what is in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Element {
    pub fragment: Option<Box<Fragment>>,
    pub ns: Cow<'static, str>,
    pub name: String,
    pub attributes: Vec<Attribute>,
    pub children: Vec<Node>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attribute {
    pub ns: Cow<'static, str>,
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Node {
    Element(Element),
    Text(String),
}

impl Element {
    fn push_child(&mut self, child: Node) {
        // Most cells have a single value element, itself containing just one text node.
        // Start these lists with one slot; rows and other wider elements grow normally.
        if self.children.capacity() == 0 {
            self.children.reserve_exact(1);
        }
        self.children.push(child);
    }

    /// Whether it is this element.
    pub fn is(&self, ns: &str, name: &str) -> bool {
        self.name == name && self.ns == ns
    }

    /// An attribute's value.
    pub fn attr(&self, ns: &str, name: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|a| a.name == name && a.ns == ns)
            .map(|a| a.value.as_str())
    }

    /// The elements in it, in order.
    pub fn elements(&self) -> impl Iterator<Item = &Element> {
        self.children.iter().filter_map(|node| match node {
            Node::Element(element) => Some(element),
            Node::Text(_) => None,
        })
    }

    /// The first element in it of this name.
    pub fn child(&self, ns: &str, name: &str) -> Option<&Element> {
        self.elements().find(|e| e.is(ns, name))
    }

    /// Its text: the text in it, outside the elements in it.
    pub fn text(&self) -> String {
        self.children
            .iter()
            .filter_map(|node| match node {
                Node::Text(text) => Some(text.as_str()),
                Node::Element(_) => None,
            })
            .collect()
    }
}

/// Text as XML writes it between tags. What XML cannot hold at all (control characters but tab
/// and line breaks, and U+FFFE and U+FFFF) is left out.
pub fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    push_escaped(&mut out, text);
    out
}

pub(crate) fn push_escaped(out: &mut String, text: &str) {
    // Text is mostly kept as it is: copy each run of it at once, up to what is escaped or left out.
    let mut kept = 0;
    for (at, c) in text.char_indices() {
        let escaped = match c {
            '&' => "&amp;",
            '<' => "&lt;",
            '>' => "&gt;",
            '"' => "&quot;",
            '\t' => "&#9;",
            '\n' => "&#10;",
            '\r' => "&#13;",
            c if is_char(c) => continue,
            _ => "",
        };
        out.push_str(&text[kept..at]);
        out.push_str(escaped);
        kept = at + c.len_utf8();
    }
    out.push_str(&text[kept..]);
}

/// Whether XML 1.0 can hold a character.
fn is_char(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\r' | '\u{20}'..='\u{D7FF}' | '\u{E000}'..='\u{FFFD}' | '\u{10000}'..)
}

/// A part being written: a declaration, then elements, each closed by the writer.
#[derive(Debug)]
pub struct Writer {
    out: String,
}

impl Default for Writer {
    fn default() -> Self {
        Self::new()
    }
}

impl Writer {
    pub fn new() -> Self {
        Self {
            out: "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n".to_owned(),
        }
    }

    fn tag(&mut self, name: &str, attributes: &[(&str, &str)]) {
        self.out.push('<');
        self.out.push_str(name);
        for (key, value) in attributes {
            self.out.push(' ');
            self.out.push_str(key);
            self.out.push_str("=\"");
            push_escaped(&mut self.out, value);
            self.out.push('"');
        }
    }

    /// Opens an element, to be closed by `close`.
    pub fn open(&mut self, name: &str, attributes: &[(&str, &str)]) {
        self.tag(name, attributes);
        self.out.push('>');
    }

    pub fn close(&mut self, name: &str) {
        self.out.push_str("</");
        self.out.push_str(name);
        self.out.push('>');
    }

    /// An element with nothing in it.
    pub fn empty(&mut self, name: &str, attributes: &[(&str, &str)]) {
        self.tag(name, attributes);
        self.out.push_str("/>");
    }

    /// An element with only text in it.
    pub fn leaf(&mut self, name: &str, attributes: &[(&str, &str)], text: &str) {
        self.open(name, attributes);
        push_escaped(&mut self.out, text);
        self.close(name);
    }

    pub fn fragment(&mut self, xml: &str) {
        self.out.push_str(xml);
    }

    pub fn finish(self) -> Vec<u8> {
        self.out.into_bytes()
    }
}

/// An element as it is read: its name as written, its attributes, the namespaces it declares.
struct Open<'a> {
    element: Element,
    qname: &'a str,
    declared: usize,
    start: usize,
}

/// Reads a part into its root element.
///
/// # Errors
///
/// Why it is not XML this reads.
pub fn parse(bytes: &[u8]) -> Result<Element, String> {
    let text = std::str::from_utf8(bytes)
        .map_err(|_| "a part is not text in UTF-8".to_owned())?
        .trim_start_matches('\u{FEFF}');
    Parser::new(text).document()
}

impl<'a> Parser<'a> {
    fn new(text: &'a str) -> Self {
        Self {
            text,
            relationship_values: None,
            at: 0,
            scopes: vec![
                ("xml".to_owned(), Cow::Borrowed(XML)),
                (String::new(), Cow::Borrowed("")),
            ],
        }
    }
}

/// Replaces relationship attribute values in a parsed XML document.
///
/// # Errors
/// Returns a parse error for malformed XML.
pub fn remap_relationships<S: std::hash::BuildHasher>(
    source: &str,
    ids: &std::collections::HashMap<&str, String, S>,
) -> Result<String, String> {
    let mut parser = Parser::new(source);
    parser.relationship_values = Some(Vec::new());
    parser.document()?;
    let mut out = source.to_owned();
    for (range, id) in parser
        .relationship_values
        .unwrap_or_default()
        .into_iter()
        .rev()
    {
        if let Some(value) = ids.get(id.as_str()) {
            out.replace_range(range, value);
        }
    }
    Ok(out)
}

struct Parser<'a> {
    relationship_values: Option<Vec<(std::ops::Range<usize>, String)>>,
    text: &'a str,
    at: usize,
    /// The namespace prefixes in scope, the latest declared last.
    scopes: Vec<(String, Cow<'static, str>)>,
}

impl<'a> Parser<'a> {
    fn rest(&self) -> &'a str {
        &self.text[self.at..]
    }

    fn skip_past(&mut self, end: &str, what: &str) -> Result<usize, String> {
        let found = self
            .rest()
            .find(end)
            .ok_or_else(|| format!("{what} is not closed"))?;
        let start = self.at;
        self.at += found + end.len();
        Ok(start + found)
    }

    fn document(&mut self) -> Result<Element, String> {
        let mut stack: Vec<Open> = Vec::new();
        let mut root = None;
        while self.at < self.text.len() {
            let rest = self.rest();
            if rest.starts_with("<?") {
                self.skip_past("?>", "a processing instruction")?;
            } else if rest.starts_with("<!--") {
                self.skip_past("-->", "a comment")?;
            } else if rest.starts_with("<![CDATA[") {
                self.at += 9;
                let start = self.at;
                let end = self.skip_past("]]>", "a CDATA section")?;
                let text = self.text[start..end].to_owned();
                let open = stack.last_mut().ok_or("text is outside the root element")?;
                open.element.push_child(Node::Text(text));
            } else if rest.starts_with("<!") {
                return Err("a part has a document type, which Office's parts never have".into());
            } else if rest.starts_with("</") {
                self.at += 2;
                let start = self.at;
                let end = self.skip_past(">", "a closing tag")?;
                let name = self.text[start..end].trim();
                let mut open = stack.pop().ok_or("a tag is closed that was not opened")?;
                if open.qname != name {
                    return Err(format!("<{}> is closed by </{name}>", open.qname));
                }
                self.capture_fragment(&mut open);
                self.scopes.truncate(self.scopes.len() - open.declared);
                match stack.last_mut() {
                    Some(parent) => parent.element.push_child(Node::Element(open.element)),
                    None => root = Some(open.element),
                }
            } else if rest.starts_with('<') {
                if root.is_some() {
                    return Err("a part has more than one root element".into());
                }
                let (mut open, closed) = self.start_tag()?;
                if closed {
                    self.capture_fragment(&mut open);
                    self.scopes.truncate(self.scopes.len() - open.declared);
                    match stack.last_mut() {
                        Some(parent) => parent.element.push_child(Node::Element(open.element)),
                        None => root = Some(open.element),
                    }
                } else {
                    if stack.len() == MAX_DEPTH {
                        return Err("a part's elements are nested too deep".into());
                    }
                    stack.push(open);
                }
            } else {
                let end = rest.find('<').unwrap_or(rest.len());
                let raw = &rest[..end];
                self.at += end;
                match stack.last_mut() {
                    Some(open) => open.element.push_child(Node::Text(unescape(raw)?)),
                    None if raw.trim().is_empty() => {}
                    None => return Err("text is outside the root element".into()),
                }
            }
        }
        if let Some(open) = stack.last() {
            return Err(format!("<{}> is not closed", open.qname));
        }
        root.ok_or_else(|| "a part has no root element".to_owned())
    }

    // Preserve the original markup, including vendor extensions and whitespace. Add only
    // inherited namespace declarations needed to make the equation portable between stories.
    fn capture_fragment(&self, open: &mut Open) {
        let e = &open.element;
        if !(e.ns == MATH && matches!(e.name.as_str(), "oMath" | "oMathPara")
            || e.ns == WORD && matches!(e.name.as_str(), "object" | "altChunk"))
        {
            return;
        }
        let source = &self.text[open.start..self.at];
        let mut namespaces = Namespaces::new();
        let mut seen = std::collections::HashSet::new();
        for (i, (prefix, uri)) in self.scopes.iter().enumerate().rev() {
            if !seen.insert(prefix)
                || i >= self.scopes.len() - open.declared
                || prefix == "xml"
                || uri.is_empty()
            {
                continue;
            }
            if prefix.is_empty() || source.contains(&format!("{prefix}:")) {
                namespaces.insert(prefix.clone(), uri.to_string());
            }
        }
        open.element.fragment = Some(Box::new(Fragment {
            source: source.into(),
            namespaces,
        }));
    }

    /// A start tag, from its `<`: the element it opens, and whether it closes itself (`/>`).
    fn start_tag(&mut self) -> Result<(Open<'a>, bool), String> {
        let start = self.at;
        self.at += 1;
        let qname = self.name()?;
        let mut raw: Vec<(&str, String, std::ops::Range<usize>)> = Vec::new();
        let closed = loop {
            self.skip_space();
            let rest = self.rest();
            if rest.starts_with("/>") {
                self.at += 2;
                break true;
            }
            if rest.starts_with('>') {
                self.at += 1;
                break false;
            }
            if rest.is_empty() {
                return Err(format!("<{qname}> is not closed"));
            }
            let key = self.name()?;
            self.skip_space();
            if !self.rest().starts_with('=') {
                return Err(format!("the attribute {key} of <{qname}> has no value"));
            }
            self.at += 1;
            self.skip_space();
            let Some(quote @ ('"' | '\'')) = self.rest().chars().next() else {
                return Err(format!("the attribute {key} of <{qname}> is not quoted"));
            };
            self.at += 1;
            let end = self
                .rest()
                .find(quote)
                .ok_or_else(|| format!("the attribute {key} of <{qname}> is not closed"))?;
            let range = self.at..self.at + end;
            let value = unescape(&self.rest()[..end])?;
            self.at += end + 1;
            if raw.iter().any(|(k, _, _)| *k == key) {
                return Err(format!("<{qname}> has the attribute {key} twice"));
            }
            raw.push((key, value, range));
        };
        let mut declared = 0;
        for (key, value, _) in &raw {
            let prefix = if *key == "xmlns" {
                Some("")
            } else {
                key.strip_prefix("xmlns:")
            };
            if let Some(prefix) = prefix {
                self.scopes.push((prefix.to_owned(), read_as(value)));
                declared += 1;
            }
        }
        let (ns, name) = self.resolve(qname, true)?;
        let mut attributes = Vec::with_capacity(raw.len());
        for (key, value, range) in raw {
            if key == "xmlns" || key.starts_with("xmlns:") {
                continue;
            }
            let (ns, name) = self.resolve(key, false)?;
            if ns == REL
                && let Some(ranges) = &mut self.relationship_values
            {
                ranges.push((range, value.clone()));
            }
            attributes.push(Attribute { ns, name, value });
        }
        let element = Element {
            fragment: None,
            ns,
            name,
            attributes,
            children: Vec::new(),
        };
        Ok((
            Open {
                element,
                qname,
                declared,
                start,
            },
            closed,
        ))
    }

    /// A name's namespace and local name. An attribute without a prefix is in none.
    fn resolve(&self, qname: &str, element: bool) -> Result<(Cow<'static, str>, String), String> {
        let (prefix, local) = match qname.split_once(':') {
            Some((prefix, local)) => (prefix, local),
            None if element => ("", qname),
            None => return Ok((Cow::Borrowed(""), qname.to_owned())),
        };
        let ns = self
            .scopes
            .iter()
            .rev()
            .find(|(p, _)| p == prefix)
            .map(|(_, ns)| ns.clone())
            .ok_or_else(|| format!("the prefix {prefix:?} of {qname} is not declared"))?;
        Ok((ns, local.to_owned()))
    }

    fn name(&mut self) -> Result<&'a str, String> {
        let rest = self.rest();
        let end = rest
            .find(|c: char| c.is_whitespace() || matches!(c, '=' | '>' | '/' | '<' | '"' | '\''))
            .unwrap_or(rest.len());
        if end == 0 {
            return Err("a tag has no name".into());
        }
        let name = &rest[..end];
        self.at += end;
        Ok(name)
    }

    fn skip_space(&mut self) {
        let rest = self.rest();
        self.at += rest.len() - rest.trim_start().len();
    }
}

/// A namespace as it is read: a Strict one as its Transitional one.
pub(crate) fn read_as(ns: &str) -> Cow<'static, str> {
    // Most elements and attributes share one of these schema URIs. Keep it once.
    for &(strict, transitional) in &STRICT {
        if ns == strict || ns == transitional {
            return Cow::Borrowed(transitional);
        }
    }
    Cow::Owned(ns.to_owned())
}

/// Text with its references put back as the characters they stand for.
pub(crate) fn unescape(raw: &str) -> Result<String, String> {
    if !raw.contains('&') {
        return Ok(raw.to_owned());
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let end = rest[at..]
            .find(';')
            .ok_or("a reference (&…;) is not closed")?;
        let name = &rest[at + 1..at + end];
        let c = match name {
            "lt" => '<',
            "gt" => '>',
            "amp" => '&',
            "quot" => '"',
            "apos" => '\'',
            _ => {
                let code = if let Some(hex) = name.strip_prefix("#x") {
                    u32::from_str_radix(hex, 16).ok()
                } else if let Some(decimal) = name.strip_prefix('#') {
                    decimal.parse().ok()
                } else {
                    None
                };
                code.and_then(char::from_u32)
                    .filter(|c| is_char(*c))
                    .ok_or_else(|| format!("&{name}; is not a character XML has"))?
            }
        };
        out.push(c);
        rest = &rest[at + end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

    #[test]
    fn names_are_read_by_their_namespace_whatever_their_prefix() {
        let xml = br#"<?xml version="1.0"?>
            <!-- a comment -->
            <x:document xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
              <x:body><x:t xml:space="preserve"> a &amp; b &#x263A;&#65;</x:t><![CDATA[<c>]]></x:body>
              <p xmlns="http://purl.oclc.org/ooxml/wordprocessingml/main" val='1'/>
            </x:document>"#;
        let root = parse(xml).unwrap();
        assert!(root.is(W, "document"));
        let body = root.child(W, "body").unwrap();
        let t = body.child(W, "t").unwrap();
        assert_eq!(t.text(), " a & b ☺A");
        assert_eq!(t.attr(XML, "space"), Some("preserve"));
        assert_eq!(body.text(), "<c>");
        let p = root.child(W, "p").unwrap();
        assert_eq!(
            p.attr("", "val"),
            Some("1"),
            "an attribute without a prefix is in none"
        );
    }

    #[test]
    fn what_is_not_xml_is_refused() {
        for bad in [
            &b"<a><b></a>"[..],
            b"<a>",
            b"<a x=1/>",
            b"<a x='1' x='2'/>",
            b"<p:a/>",
            b"<a>&nbsp;</a>",
            b"<!DOCTYPE a [<!ENTITY x \"y\">]><a/>",
            b"<a/><b/>",
            b"",
        ] {
            assert!(parse(bad).is_err(), "{}", String::from_utf8_lossy(bad));
        }
    }

    #[test]
    fn written_text_is_escaped_and_reads_back_the_same() {
        let mut writer = Writer::new();
        let text = "a < b && c > \"d\" 'e' \u{1} \u{FFFF} é😀";
        writer.open("w:document", &[("xmlns:w", W), ("w:val", text)]);
        writer.leaf("w:t", &[], text);
        writer.close("w:document");
        let bytes = writer.finish();
        let root = parse(&bytes).unwrap();
        let kept = "a < b && c > \"d\" 'e'   é😀";
        assert_eq!(root.attr(W, "val"), Some(kept));
        assert_eq!(root.child(W, "t").unwrap().text(), kept);
    }

    #[test]
    fn text_is_escaped_in_place_and_what_xml_cannot_hold_is_left_out() {
        let mut out = String::from("<");
        push_escaped(&mut out, "a&b\t\u{1}é<\"\r\n>😀\u{FFFE}z");
        assert_eq!(out, "<a&amp;b&#9;é&lt;&quot;&#13;&#10;&gt;😀z");
    }

    #[test]
    fn elements_nested_too_deep_are_refused() {
        let deep = "<a>".repeat(MAX_DEPTH + 1) + &"</a>".repeat(MAX_DEPTH + 1);
        assert!(parse(deep.as_bytes()).is_err());
        let fine = "<a>".repeat(MAX_DEPTH) + &"</a>".repeat(MAX_DEPTH);
        assert!(parse(fine.as_bytes()).is_ok());
    }
}
