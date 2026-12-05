//! Field instructions may span runs. The cached result of an unknown field is ordinary text.
use super::{DocObject, Element, Marks, Node, W, descendants, review};

/// The cached run of a simple field and the revision wrappers enclosing it.
pub(super) fn cached_run<'a>(e: &'a Element, base: &Marks) -> Option<(&'a Element, Marks)> {
    if e.is(W, "r") {
        return Some((e, base.clone()));
    }
    let revised = if e.is(W, "ins") || e.is(W, "del") {
        review::suggestion(e).map(|mark| review::tracked(base, e, mark))
    } else {
        None
    };
    e.elements()
        .find_map(|child| cached_run(child, revised.as_ref().unwrap_or(base)))
}

pub(super) fn page(code: &str) -> Option<DocObject> {
    let mut words = code.split_whitespace();
    match words.next()?.to_ascii_uppercase().as_str() {
        "REF" | "PAGEREF" => {
            let anchor = words.next()?.trim_matches('"').to_owned();
            let display = if words.any(|w| w.eq_ignore_ascii_case(r"\p")) {
                crate::ReferenceDisplay::Position
            } else if code
                .trim_start()
                .to_ascii_uppercase()
                .starts_with("PAGEREF")
            {
                crate::ReferenceDisplay::Page
            } else {
                crate::ReferenceDisplay::Text
            };
            Some(DocObject::Reference {
                anchor,
                display,
                value: String::new(),
            })
        }
        "SEQ" => {
            let label = match words
                .next()?
                .trim_matches('"')
                .to_ascii_lowercase()
                .as_str()
            {
                "figure" => crate::CaptionLabel::Figure,
                "table" => crate::CaptionLabel::Table,
                "equation" => crate::CaptionLabel::Equation,
                _ => return None,
            };
            Some(DocObject::Sequence {
                label,
                value: String::new(),
            })
        }
        "PAGE" => Some(DocObject::Page),
        "SECTIONPAGES" => Some(DocObject::SectionPages),
        "NUMPAGES" => Some(DocObject::Pages),
        _ => None,
    }
}
pub(super) fn cache_result(object: &mut DocObject, e: &Element) {
    if let DocObject::Reference { value, .. } | DocObject::Sequence { value, .. } = object {
        value.extend(
            descendants(e)
                .filter(|n| n.is(W, "t") || n.is(W, "delText"))
                .flat_map(text_of),
        );
    }
}
fn levels(code: &str) -> Option<u8> {
    let mut words = code.split_whitespace();
    if !words.next()?.eq_ignore_ascii_case("TOC") {
        return None;
    }
    // A caption index has its own cached entries, distinct from a heading TOC.
    if words
        .clone()
        .any(|w| w.eq_ignore_ascii_case("\\c") || w.eq_ignore_ascii_case("\\a"))
    {
        return None;
    }
    while let Some(word) = words.next() {
        if word.eq_ignore_ascii_case("\\o") {
            return Some(
                words
                    .next()
                    .and_then(|s| s.trim_matches('"').strip_prefix("1-"))
                    .and_then(|s| s.parse().ok())
                    .filter(|n| (1..=9).contains(n))
                    .unwrap_or(3),
            );
        }
    }
    Some(3)
}
fn text_of(e: &Element) -> impl Iterator<Item = &str> {
    e.children.iter().filter_map(|n| match n {
        Node::Text(s) => Some(s.as_str()),
        Node::Element(_) => None,
    })
}

pub(super) struct Contents<'a> {
    pub(super) levels: u8,
    pub(super) following: usize,
    pub(super) start: &'a Element,
    pub(super) end: &'a Element,
}

/// Number of following cached paragraphs to consume, including the matching end marker.
/// Only scan beyond the opening paragraph after recognizing the TOC instruction.
pub(super) fn toc<'a>(p: &'a Element, following: &[&'a Element]) -> Option<Contents<'a>> {
    let mut start = None;
    let mut depth = 0usize;
    let mut instr = String::new();
    let mut limit = None;
    for (i, p) in std::iter::once(p)
        .chain(following.iter().copied())
        .enumerate()
    {
        if !p.is(W, "p") {
            return None;
        }
        for e in descendants(p) {
            if e.is(W, "fldSimple")
                && let Some(n) = e.attr(W, "instr").and_then(levels)
            {
                return Some(Contents {
                    levels: n,
                    following: 0,
                    start: e,
                    end: e,
                });
            }
            if e.is(W, "instrText") && depth == 1 && limit.is_none() {
                instr.extend(text_of(e));
            }
            if !e.is(W, "fldChar") {
                continue;
            }
            match e.attr(W, "fldCharType") {
                Some("begin") => {
                    if depth == 0 {
                        start = Some(e);
                    }
                    depth += 1;
                }
                Some("separate") if depth == 1 => {
                    limit = levels(&instr);
                    if limit.is_none() {
                        instr.clear();
                    }
                }
                Some("end") => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        if let Some(n) = limit.or_else(|| levels(&instr)) {
                            return Some(Contents {
                                levels: n,
                                following: i,
                                start: start?,
                                end: e,
                            });
                        }
                        instr.clear();
                    }
                }
                _ => {}
            }
        }
        limit?;
    }
    None
}

/// Keep the content on one side of a field boundary, including the run and paragraph
/// properties that apply there. The end marker can share a run with ordinary text.
pub(super) fn beside(p: &Element, marker: &Element, before: bool) -> Option<Element> {
    fn slice(e: &Element, marker: &Element, before: bool) -> Option<Element> {
        for (i, node) in e.children.iter().enumerate() {
            let Node::Element(child) = node else {
                continue;
            };
            let partial = if std::ptr::eq(child, marker) {
                None
            } else {
                let Some(part) = slice(child, marker, before) else {
                    continue;
                };
                Some(part)
            };
            let mut result = Element {
                ns: e.ns.clone(),
                name: e.name.clone(),
                attributes: e.attributes.clone(),
                children: vec![],
            };
            if before {
                result.children.extend_from_slice(&e.children[..i]);
            } else {
                let properties = e.children[..i].iter().filter(|node| match node {
                    Node::Element(pr) => pr.is(W, "pPr") || pr.is(W, "rPr"),
                    Node::Text(_) => false,
                });
                result.children.extend(properties.cloned());
            }
            result.children.extend(partial.map(Node::Element));
            if !before {
                result.children.extend_from_slice(&e.children[i + 1..]);
            }
            return Some(result);
        }
        None
    }
    let result = slice(p, marker, before)?;
    let has_content = result
        .elements()
        .filter(|e| !e.is(W, "pPr"))
        .flat_map(|e| std::iter::once(e).chain(descendants(e)))
        .any(|e| {
            e.ns == W
                && matches!(
                    e.name.as_str(),
                    "t" | "delText"
                        | "tab"
                        | "br"
                        | "drawing"
                        | "pict"
                        | "sym"
                        | "fldSimple"
                        | "fldChar"
                        | "footnoteReference"
                        | "endnoteReference"
                )
        });
    has_content.then_some(result)
}

#[derive(Default)]
pub(super) struct Field {
    code: String,
    result: bool,
    emitted: bool,
    cached: String,
}
impl Field {
    pub(super) fn shown(&self) -> bool {
        self.result && page(&self.code).is_none()
    }
    pub(super) fn instruction(&mut self, e: &Element) {
        if !self.result {
            self.code.extend(text_of(e));
        }
    }
    fn object(&mut self) -> Option<DocObject> {
        if self.emitted {
            return None;
        }
        self.emitted = true;
        let mut object = page(&self.code)?;
        if let DocObject::Reference { value, .. } | DocObject::Sequence { value, .. } = &mut object
        {
            *value = std::mem::take(&mut self.cached);
        }
        Some(object)
    }
}
pub(super) fn cached_object(fields: &mut [Field], text: &Element) -> Option<DocObject> {
    let (last, parents) = fields.split_last_mut()?;
    if last.result && parents.iter().all(Field::shown) {
        if matches!(
            page(&last.code),
            Some(DocObject::Reference { .. } | DocObject::Sequence { .. })
        ) {
            last.cached.extend(text_of(text));
            return None;
        }
        last.object()
    } else {
        None
    }
}
pub(super) fn marker(fields: &mut Vec<Field>, e: &Element) -> Option<DocObject> {
    match e.attr(W, "fldCharType") {
        Some("begin") => fields.push(Field::default()),
        Some("separate") => {
            if let Some(last) = fields.last_mut() {
                last.result = true;
            }
        }
        Some("end") => {
            let mut last = fields.pop()?;
            if fields.iter().all(Field::shown) {
                return last.object();
            }
        }
        _ => {}
    }
    None
}
