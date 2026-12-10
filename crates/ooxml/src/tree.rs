//! XML read into a tree that keeps what a part says, for engines that write a part back as it
//! came: every element keeps the prefix it was written with, every attribute (namespace
//! declarations too) in its order, and where it sits in the part's text, so that what is not
//! understood can be written back from that text unchanged.
//!
//! Names are also resolved to their namespaces, Strict ones read as Transitional, so that what is
//! understood is found whatever prefix a file gives it. Comments and processing instructions are
//! skipped, and a document type is refused, as in [`crate::xml`].
//!
//! [`Out`] writes a part: it keeps the namespaces in scope, declares a standard prefix where an
//! element or attribute needs one that is not, and gives a kept fragment the declarations it
//! needs where it is put.

use crate::xml::{push_escaped, read_as, unescape};
use std::borrow::Cow;
use std::ops::Range;

/// The namespace of the `xmlns` attributes themselves.
pub const XMLNS: &str = "http://www.w3.org/2000/xmlns/";
/// Internal namespace used only for round-tripping Rust `plain` fields through XML strings.
pub const UO_PLAIN_NS: &str = "urn:usual-office:plain";
const XML: &str = "http://www.w3.org/XML/1998/namespace";
const MAX_DEPTH: usize = 400;
const STRICT_PML: (&str, &str) = (
    "http://purl.oclc.org/ooxml/presentationml/main",
    "http://schemas.openxmlformats.org/presentationml/2006/main",
);

const ALL_STANDARD_PREFIXES: &[(&str, &str)] = &[
    ("a", "http://schemas.openxmlformats.org/drawingml/2006/main"),
    (
        "p",
        "http://schemas.openxmlformats.org/presentationml/2006/main",
    ),
    (
        "r",
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    ),
    (
        "c",
        "http://schemas.openxmlformats.org/drawingml/2006/chart",
    ),
    (
        "dgm",
        "http://schemas.openxmlformats.org/drawingml/2006/diagram",
    ),
    (
        "pic",
        "http://schemas.openxmlformats.org/drawingml/2006/picture",
    ),
    (
        "m",
        "http://schemas.openxmlformats.org/officeDocument/2006/math",
    ),
    (
        "mc",
        "http://schemas.openxmlformats.org/markup-compatibility/2006",
    ),
    (
        "p14",
        "http://schemas.microsoft.com/office/powerpoint/2010/main",
    ),
    (
        "p15",
        "http://schemas.microsoft.com/office/powerpoint/2012/main",
    ),
    (
        "p159",
        "http://schemas.microsoft.com/office/powerpoint/2015/09/main",
    ),
    (
        "p16",
        "http://schemas.microsoft.com/office/powerpoint/2015/main",
    ),
    (
        "p188",
        "http://schemas.microsoft.com/office/powerpoint/2018/8/main",
    ),
    (
        "a14",
        "http://schemas.microsoft.com/office/drawing/2010/main",
    ),
    (
        "a15",
        "http://schemas.microsoft.com/office/drawing/2012/main",
    ),
    (
        "a16",
        "http://schemas.microsoft.com/office/drawing/2014/main",
    ),
    (
        "asvg",
        "http://schemas.microsoft.com/office/drawing/2016/SVG/main",
    ),
    (
        "am3d",
        "http://schemas.microsoft.com/office/drawing/2017/model3d",
    ),
    (
        "adec",
        "http://schemas.microsoft.com/office/drawing/2017/decorative",
    ),
    ("v", "urn:schemas-microsoft-com:vml"),
    ("o", "urn:schemas-microsoft-com:office:office"),
    (
        "cp",
        "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
    ),
    ("dc", "http://purl.org/dc/elements/1.1/"),
    ("dcterms", "http://purl.org/dc/terms/"),
    ("dcmitype", "http://purl.org/dc/dcmitype/"),
    ("xsi", "http://www.w3.org/2001/XMLSchema-instance"),
];

/// The prefixes Office writes for its namespaces: what a writer declares when it needs one.
pub fn standard_namespace(prefix: &str) -> Option<&'static str> {
    Some(match prefix {
        "a" => "http://schemas.openxmlformats.org/drawingml/2006/main",
        "p" => "http://schemas.openxmlformats.org/presentationml/2006/main",
        "r" => "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "c" => "http://schemas.openxmlformats.org/drawingml/2006/chart",
        "dgm" => "http://schemas.openxmlformats.org/drawingml/2006/diagram",
        "pic" => "http://schemas.openxmlformats.org/drawingml/2006/picture",
        "m" => "http://schemas.openxmlformats.org/officeDocument/2006/math",
        "mc" => "http://schemas.openxmlformats.org/markup-compatibility/2006",
        "p14" => "http://schemas.microsoft.com/office/powerpoint/2010/main",
        "p15" => "http://schemas.microsoft.com/office/powerpoint/2012/main",
        "p159" => "http://schemas.microsoft.com/office/powerpoint/2015/09/main",
        "p16" => "http://schemas.microsoft.com/office/powerpoint/2015/main",
        "p188" => "http://schemas.microsoft.com/office/powerpoint/2018/8/main",
        "a14" => "http://schemas.microsoft.com/office/drawing/2010/main",
        "a15" => "http://schemas.microsoft.com/office/drawing/2012/main",
        "a16" => "http://schemas.microsoft.com/office/drawing/2014/main",
        "asvg" => "http://schemas.microsoft.com/office/drawing/2016/SVG/main",
        "am3d" => "http://schemas.microsoft.com/office/drawing/2017/model3d",
        "adec" => "http://schemas.microsoft.com/office/drawing/2017/decorative",
        "v" => "urn:schemas-microsoft-com:vml",
        "o" => "urn:schemas-microsoft-com:office:office",
        "cp" => "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
        "dc" => "http://purl.org/dc/elements/1.1/",
        "dcterms" => "http://purl.org/dc/terms/",
        "dcmitype" => "http://purl.org/dc/dcmitype/",
        "xsi" => "http://www.w3.org/2001/XMLSchema-instance",
        "xml" => XML,
        _ => return None,
    })
}

/// An element as written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Node {
    /// The prefix it is written with, empty for none.
    pub prefix: String,
    pub local: String,
    /// Its namespace, empty for none.
    pub ns: Cow<'static, str>,
    /// Its attributes in order, namespace declarations included (in [`XMLNS`]).
    pub attrs: Vec<Attr>,
    pub children: Vec<Child>,
    /// Where it is in the part's text, from its `<` to the end of its closing tag.
    pub span: Range<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attr {
    pub prefix: String,
    pub local: String,
    pub ns: Cow<'static, str>,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Child {
    Element(Node),
    Text(String),
}

impl Attr {
    /// Its name as written.
    pub fn qname(&self) -> String {
        if self.prefix.is_empty() {
            self.local.clone()
        } else {
            format!("{}:{}", self.prefix, self.local)
        }
    }

    /// Whether it declares a namespace.
    pub fn is_declaration(&self) -> bool {
        self.ns == XMLNS
    }
}

/// Whether a resolved name is the one a standard qualified name (`a:off`, `r:id`, `name`) means.
pub fn names(ns: &str, local: &str, qname: &str) -> bool {
    match qname.split_once(':') {
        Some((prefix, name)) => {
            name == local && standard_namespace(prefix).is_some_and(|uri| uri == ns)
        }
        None => qname == local && ns.is_empty(),
    }
}

impl Node {
    /// Its name as written.
    pub fn qname(&self) -> String {
        if self.prefix.is_empty() {
            self.local.clone()
        } else {
            format!("{}:{}", self.prefix, self.local)
        }
    }

    /// Whether it is the element a standard qualified name means.
    pub fn is(&self, qname: &str) -> bool {
        match qname.split_once(':') {
            Some((prefix, name)) => {
                name == self.local && standard_namespace(prefix).is_some_and(|uri| uri == self.ns)
            }
            None => qname == self.local,
        }
    }

    /// The value of an attribute, by its standard qualified name (no prefix: in no namespace).
    pub fn attr(&self, qname: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|a| !a.is_declaration() && names(&a.ns, &a.local, qname))
            .map(|a| a.value.as_str())
    }

    /// The elements in it, in order.
    pub fn elements(&self) -> impl Iterator<Item = &Node> {
        self.children.iter().filter_map(|c| match c {
            Child::Element(e) => Some(e),
            Child::Text(_) => None,
        })
    }

    /// The first element in it of a standard qualified name.
    pub fn child(&self, qname: &str) -> Option<&Node> {
        self.elements().find(|e| e.is(qname))
    }

    /// The text in it, outside its elements.
    pub fn text(&self) -> String {
        self.children
            .iter()
            .filter_map(|c| match c {
                Child::Text(t) => Some(t.as_str()),
                Child::Element(_) => None,
            })
            .collect()
    }

    /// The prefixes it and what is in it use that it does not declare itself, with their
    /// namespaces: what a copy of its text needs declared where it is put.
    pub fn needed_namespaces(&self) -> Vec<(String, String)> {
        let mut used = Vec::new();
        let mut declared = Vec::new();
        self.collect_prefixes(&mut used, &mut declared);
        used.retain(|(p, _): &(String, String)| p != "xml" && !declared.contains(p));
        used
    }

    fn collect_prefixes(&self, used: &mut Vec<(String, String)>, declared: &mut Vec<String>) {
        let mut add = |prefix: &str, ns: &str| {
            if !used.iter().any(|(p, _)| p == prefix) && (!prefix.is_empty() || !ns.is_empty()) {
                used.push((prefix.to_owned(), ns.to_owned()));
            }
        };
        add(&self.prefix, &self.ns);
        for a in &self.attrs {
            if a.is_declaration() {
                let p = if a.prefix.is_empty() { "" } else { &a.local };
                declared.push(p.to_owned());
            } else if !a.prefix.is_empty() {
                add(&a.prefix, &a.ns);
            }
        }
        for e in self.elements() {
            e.collect_prefixes(used, declared);
        }
    }
}

/// Reads a part into its root element, keeping where each element is in `text`.
///
/// # Errors
///
/// Why it is not XML this reads.
pub fn parse(text: &str) -> Result<Node, String> {
    Parser {
        text,
        at: 0,
        scopes: vec![
            ("xml".to_owned(), Cow::Borrowed(XML)),
            (String::new(), Cow::Borrowed("")),
        ],
    }
    .document()
}

/// Reads an internal XML fragment produced by [`Out::internal`], with all standard Office
/// prefixes and the internal `uo` prefix pre-populated in scope.
///
/// # Errors
///
/// Why it is not XML this reads.
pub fn parse_internal(text: &str) -> Result<Node, String> {
    let mut scopes = Vec::with_capacity(ALL_STANDARD_PREFIXES.len() + 3);
    scopes.push(("xml".to_owned(), Cow::Borrowed(XML)));
    scopes.push((String::new(), Cow::Borrowed("")));
    for &(p, uri) in ALL_STANDARD_PREFIXES {
        scopes.push((p.to_owned(), Cow::Borrowed(uri)));
    }
    scopes.push(("uo".to_owned(), Cow::Borrowed(UO_PLAIN_NS)));
    Parser {
        text,
        at: 0,
        scopes,
    }
    .document()
}

/// A part's bytes as text: UTF-8, its byte order mark skipped.
///
/// # Errors
///
/// When it is not UTF-8.
pub fn text_of(bytes: &[u8]) -> Result<&str, String> {
    std::str::from_utf8(bytes)
        .map(|t| t.strip_prefix('\u{FEFF}').unwrap_or(t))
        .map_err(|_| "a part is not text in UTF-8".to_owned())
}

struct Parser<'a> {
    text: &'a str,
    at: usize,
    scopes: Vec<(String, Cow<'static, str>)>,
}

struct Open {
    node: Node,
    qname: String,
    declared: usize,
}

fn read_ns(uri: &str) -> Cow<'static, str> {
    if uri == STRICT_PML.0 {
        Cow::Borrowed(STRICT_PML.1)
    } else {
        read_as(uri)
    }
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

    fn finish(&mut self, mut open: Open, stack: &mut [Open], root: &mut Option<Node>) {
        open.node.span.end = self.at;
        self.scopes.truncate(self.scopes.len() - open.declared);
        match stack.last_mut() {
            Some(parent) => parent.node.children.push(Child::Element(open.node)),
            None => *root = Some(open.node),
        }
    }

    fn document(&mut self) -> Result<Node, String> {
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
                open.node.children.push(Child::Text(text));
            } else if rest.starts_with("<!") {
                return Err("a part has a document type, which Office's parts never have".into());
            } else if rest.starts_with("</") {
                self.at += 2;
                let start = self.at;
                let end = self.skip_past(">", "a closing tag")?;
                let name = self.text[start..end].trim();
                let open = stack.pop().ok_or("a tag is closed that was not opened")?;
                if open.qname != name {
                    return Err(format!("<{}> is closed by </{name}>", open.qname));
                }
                self.finish(open, &mut stack, &mut root);
            } else if rest.starts_with('<') {
                if root.is_some() {
                    return Err("a part has more than one root element".into());
                }
                let (open, closed) = self.start_tag()?;
                if closed {
                    self.finish(open, &mut stack, &mut root);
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
                    Some(open) => open.node.children.push(Child::Text(unescape(raw)?)),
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

    fn start_tag(&mut self) -> Result<(Open, bool), String> {
        let start = self.at;
        self.at += 1;
        let qname = self.name()?.to_owned();
        let mut raw: Vec<(String, String)> = Vec::new();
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
            let key = self.name()?.to_owned();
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
            let value = unescape(&self.rest()[..end])?;
            self.at += end + 1;
            if raw.iter().any(|(k, _)| *k == key) {
                return Err(format!("<{qname}> has the attribute {key} twice"));
            }
            raw.push((key, value));
        };
        let mut declared = 0;
        for (key, value) in &raw {
            let prefix = if key == "xmlns" {
                Some("")
            } else {
                key.strip_prefix("xmlns:")
            };
            if let Some(prefix) = prefix {
                self.scopes.push((prefix.to_owned(), read_ns(value)));
                declared += 1;
            }
        }
        let (prefix, local, ns) = self.resolve(&qname, true)?;
        let mut attrs = Vec::with_capacity(raw.len());
        for (key, value) in raw {
            if key == "xmlns" {
                attrs.push(Attr {
                    prefix: String::new(),
                    local: "xmlns".into(),
                    ns: Cow::Borrowed(XMLNS),
                    value,
                });
            } else if let Some(p) = key.strip_prefix("xmlns:") {
                attrs.push(Attr {
                    prefix: "xmlns".into(),
                    local: p.to_owned(),
                    ns: Cow::Borrowed(XMLNS),
                    value,
                });
            } else {
                let (prefix, local, ns) = self.resolve(&key, false)?;
                attrs.push(Attr {
                    prefix,
                    local,
                    ns,
                    value,
                });
            }
        }
        let node = Node {
            prefix,
            local,
            ns,
            attrs,
            children: Vec::new(),
            span: start..start,
        };
        Ok((
            Open {
                node,
                qname,
                declared,
            },
            closed,
        ))
    }

    fn resolve(
        &self,
        qname: &str,
        element: bool,
    ) -> Result<(String, String, Cow<'static, str>), String> {
        let (prefix, local) = match qname.split_once(':') {
            Some((prefix, local)) => (prefix, local),
            None if element => ("", qname),
            None => return Ok((String::new(), qname.to_owned(), Cow::Borrowed(""))),
        };
        let ns = self
            .scopes
            .iter()
            .rev()
            .find(|(p, _)| p == prefix)
            .map(|(_, ns)| ns.clone())
            .ok_or_else(|| format!("the prefix {prefix:?} of {qname} is not declared"))?;
        Ok((prefix.to_owned(), local.to_owned(), ns))
    }

    fn name(&mut self) -> Result<&'a str, String> {
        let rest = self.rest();
        let end = rest
            .find(|c: char| c.is_whitespace() || matches!(c, '=' | '>' | '/' | '<' | '"' | '\''))
            .unwrap_or(rest.len());
        if end == 0 {
            return Err("a tag has no name".into());
        }
        self.at += end;
        Ok(&rest[..end])
    }

    fn skip_space(&mut self) {
        let rest = self.rest();
        self.at += rest.len() - rest.trim_start().len();
    }
}

/// A part being written.
#[derive(Debug)]
pub struct Out {
    buf: String,
    scopes: Vec<(String, String)>,
    frames: Vec<usize>,
    open_tag: bool,
    with_plain: bool,
}

impl Default for Out {
    fn default() -> Self {
        Self::new()
    }
}

impl Out {
    /// A part, after the XML declaration Office writes.
    pub fn new() -> Self {
        Self {
            buf: "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n".to_owned(),
            scopes: vec![("xml".into(), XML.into())],
            frames: Vec::new(),
            open_tag: false,
            with_plain: false,
        }
    }

    /// Text without an XML declaration: for a fragment.
    pub fn bare() -> Self {
        Self {
            buf: String::new(),
            scopes: vec![("xml".into(), XML.into())],
            frames: Vec::new(),
            open_tag: false,
            with_plain: false,
        }
    }

    /// Internal round-trip writer: no XML declaration, all standard Office prefixes and `uo`
    /// already in scope so no synthetic `xmlns:*` declarations are injected, and Rust `plain`
    /// fields are serialized as `uo:*` attributes.
    pub fn internal() -> Self {
        let mut scopes = Vec::with_capacity(ALL_STANDARD_PREFIXES.len() + 2);
        scopes.push(("xml".into(), XML.into()));
        for &(p, uri) in ALL_STANDARD_PREFIXES {
            scopes.push((p.to_owned(), uri.to_owned()));
        }
        scopes.push(("uo".into(), UO_PLAIN_NS.into()));
        Self {
            buf: String::new(),
            scopes,
            frames: Vec::new(),
            open_tag: false,
            with_plain: true,
        }
    }

    /// Whether this writer serializes internal `plain` fields (`uo:*` attributes).
    #[inline]
    pub fn with_plain(&self) -> bool {
        self.with_plain
    }

    /// Returns the written XML as a UTF-8 `String`.
    pub fn finish_string(self) -> String {
        self.buf
    }

    fn in_scope(&self, prefix: &str) -> Option<&str> {
        self.scopes
            .iter()
            .rev()
            .find(|(p, _)| p == prefix)
            .map(|(_, uri)| uri.as_str())
    }

    fn close_tag(&mut self) {
        if self.open_tag {
            self.buf.push('>');
            self.open_tag = false;
        }
    }

    fn push_attr(&mut self, name: &str, value: &str) {
        self.buf.push(' ');
        self.buf.push_str(name);
        self.buf.push_str("=\"");
        push_escaped(&mut self.buf, value);
        self.buf.push('"');
    }

    /// Opens an element with its attributes, `xmlns` ones included, to be closed by [`Out::end`].
    /// A standard prefix that the element or an attribute uses and that is not in scope is
    /// declared on it.
    pub fn start(&mut self, qname: &str, attrs: &[(&str, &str)]) {
        self.close_tag();
        self.frames.push(self.scopes.len());
        self.buf.push('<');
        self.buf.push_str(qname);
        for (name, value) in attrs {
            if *name == "xmlns" {
                self.scopes.push((String::new(), (*value).to_owned()));
            } else if let Some(p) = name.strip_prefix("xmlns:") {
                self.scopes.push((p.to_owned(), (*value).to_owned()));
            }
            self.push_attr(name, value);
        }
        let mut needed: Vec<&str> = Vec::new();
        if let Some((p, _)) = qname.split_once(':') {
            needed.push(p);
        }
        for (name, _) in attrs {
            if let Some((p, _)) = name.split_once(':')
                && p != "xmlns"
                && !needed.contains(&p)
            {
                needed.push(p);
            }
        }
        for p in needed {
            if self.in_scope(p).is_none()
                && let Some(uri) = standard_namespace(p)
            {
                self.push_attr(&format!("xmlns:{p}"), uri);
                self.scopes.push((p.to_owned(), uri.to_owned()));
            }
        }
        self.open_tag = true;
    }

    /// Closes the element last opened.
    pub fn end(&mut self, qname: &str) {
        if self.open_tag {
            self.buf.push_str("/>");
            self.open_tag = false;
        } else {
            self.buf.push_str("</");
            self.buf.push_str(qname);
            self.buf.push('>');
        }
        if let Some(len) = self.frames.pop() {
            self.scopes.truncate(len);
        }
    }

    /// An element with only text in it, or nothing.
    pub fn leaf(&mut self, qname: &str, attrs: &[(&str, &str)], text: &str) {
        self.start(qname, attrs);
        self.text(text);
        self.end(qname);
    }

    /// Text, escaped.
    pub fn text(&mut self, text: &str) {
        if text.is_empty() {
            return;
        }
        self.close_tag();
        push_escaped(&mut self.buf, text);
    }

    /// A kept fragment, as it was written. Each of `needs`'s prefixes that is not in scope with
    /// its namespace is declared on the fragment's first element.
    pub fn raw(&mut self, xml: &str, needs: &[(String, String)]) {
        self.close_tag();
        let missing: Vec<&(String, String)> = needs
            .iter()
            .filter(|(p, uri)| self.in_scope(p) != Some(uri.as_str()))
            .collect();
        if missing.is_empty() || !xml.starts_with('<') {
            self.buf.push_str(xml);
            return;
        }
        let end = xml[1..]
            .find(|c: char| c.is_whitespace() || c == '/' || c == '>')
            .map_or(xml.len(), |e| e + 1);
        self.buf.push_str(&xml[..end]);
        for (p, uri) in missing {
            let name = if p.is_empty() {
                "xmlns".to_owned()
            } else {
                format!("xmlns:{p}")
            };
            self.push_attr(&name, uri);
        }
        self.buf.push_str(&xml[end..]);
    }

    pub fn finish(self) -> Vec<u8> {
        self.buf.into_bytes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_part_keeps_its_prefixes_and_spans_and_a_kept_fragment_gets_its_declarations() {
        let text = r#"<?xml version="1.0"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:ext uri="x"><a:b/></a:ext></p:sld>"#;
        let root = parse(text).unwrap();
        assert!(root.is("p:sld"));
        let ext = root.child("a:ext").unwrap();
        assert_eq!(&text[ext.span.clone()], r#"<a:ext uri="x"><a:b/></a:ext>"#);
        let needs = ext.needed_namespaces();
        assert_eq!(needs.len(), 1);
        let mut out = Out::new();
        out.start("p:x", &[]);
        out.raw(&text[ext.span.clone()], &needs);
        out.end("p:x");
        let written = String::from_utf8(out.finish()).unwrap();
        assert!(written.ends_with(r#"<p:x xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><a:ext xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" uri="x"><a:b/></a:ext></p:x>"#), "{written}");
    }
}
