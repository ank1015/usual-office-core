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
#[derive(Default)]
pub(super) struct TocOptions {
    pub(super) first_level: Option<u8>,
    pub(super) word_switches: Option<Vec<String>>,
    pub(super) levels: u8,
    pub(super) styles: std::collections::BTreeMap<String, u8>,
    pub(super) mapped_only: Option<bool>,
}
fn levels(code: &str) -> Option<TocOptions> {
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
    let mut options = TocOptions::default();
    let mut extra = Vec::new();
    let mut switches = code.split('\\').skip(1);
    for switch in &mut switches {
        let switch = switch.trim();
        let (name, value) = switch
            .split_once(char::is_whitespace)
            .unwrap_or((switch, ""));
        let value = value.trim().trim_matches('"');
        if name.eq_ignore_ascii_case("t") {
            let mut pairs = value.split(',').map(str::trim);
            while let (Some(style), Some(n)) = (pairs.next(), pairs.next()) {
                if let Ok(n @ 1..=9) = n.parse::<u8>() {
                    options.styles.insert(style.to_owned(), n);
                }
            }
        } else if name.eq_ignore_ascii_case("o") {
            options.first_level = value
                .split_once('-')
                .and_then(|(first, _)| first.parse().ok())
                .filter(|n| (2..=9).contains(n));
            options.levels = value
                .split('-')
                .next_back()
                .and_then(|s| s.parse().ok())
                .filter(|n| (1..=9).contains(n))
                .unwrap_or(3);
        } else if !["h", "p", "n"].iter().any(|s| name.eq_ignore_ascii_case(s)) {
            extra.push(format!("\\{switch}"));
        }
    }
    if !options.styles.is_empty() {
        options.mapped_only =
            (options.levels == 0 && !words.any(|w| w.eq_ignore_ascii_case("\\u"))).then_some(true);
        options.levels = options.levels.max(*options.styles.values().max().unwrap());
    }
    let default_switches = if options.mapped_only == Some(true) {
        &[r"\z"][..]
    } else {
        &[r"\z", r"\u"][..]
    };
    options.word_switches = (extra != default_switches).then_some(extra);
    if options.levels == 0 {
        options.levels = 3;
    }
    Some(options)
}
fn text_of(e: &Element) -> impl Iterator<Item = &str> {
    e.children.iter().filter_map(|n| match n {
        Node::Text(s) => Some(s.as_str()),
        Node::Element(_) => None,
    })
}

pub(super) fn gallery_options(content: &Element) -> (TocOptions, Option<crate::TocOptions>) {
    let children: Vec<_> = content.elements().collect();
    children
        .iter()
        .enumerate()
        .find_map(|(i, p)| {
            p.is(W, "p")
                .then(|| toc(p, &children[i + 1..]))
                .flatten()
                .map(|t| {
                    (
                        t.options,
                        super::toc_options::read(&children[i..=i + t.following], t.start),
                    )
                })
        })
        .unwrap_or_else(|| {
            (
                TocOptions {
                    levels: 3,
                    ..Default::default()
                },
                None,
            )
        })
}

/// Empty separator or hand-formatted "label [tabs] page" using a contents style.
/// Ordinary prose adjacent to the field stays outside it.
pub(super) enum ManualRow {
    Blank,
    Entry(crate::TocEntry),
}
impl ManualRow {
    pub(super) fn entry(self) -> Option<crate::TocEntry> {
        match self {
            Self::Blank => None,
            Self::Entry(row) => Some(row),
        }
    }
}
pub(super) fn manual_row(p: &Element) -> Option<ManualRow> {
    let style = p
        .child(W, "pPr")?
        .child(W, "pStyle")
        .and_then(super::val)?
        .to_ascii_lowercase()
        .replace(' ', "");
    let level = style
        .strip_prefix("toc")
        .and_then(|s| s.parse::<u8>().ok())
        .filter(|n| (1..=9).contains(n));
    if level.is_none() && style != "tableofcontents" {
        return None;
    }
    let target = || {
        descendants(p)
            .find(|e| e.is(W, "hyperlink"))
            .and_then(|e| e.attr(W, "anchor"))
            .unwrap_or_default()
            .to_owned()
    };
    if let Some((run, page)) =
        descendants(p).find_map(|r| r.attr(review::UO, "authoredPage").map(|page| (r, page)))
    {
        let text = run
            .elements()
            .filter(|e| e.is(W, "t"))
            .flat_map(text_of)
            .collect::<String>();
        return Some(ManualRow::Entry(crate::TocEntry {
            text,
            level: level.unwrap_or(1),
            paragraph: target(),
            cached_page: Some(page.to_owned()),
        }));
    }
    let mut text = String::new();
    for el in descendants(p)
        .filter(|r| r.is(W, "r"))
        .flat_map(Element::elements)
    {
        if el.is(W, "tab") {
            text.push('\t');
        }
        if el.is(W, "t") {
            text.extend(text_of(el));
        }
    }
    if text.trim().is_empty() {
        return Some(ManualRow::Blank);
    }
    let (label, page) = text.rsplit_once('\t')?;
    let page = page.trim();
    if page.is_empty()
        || !page
            .chars()
            .all(|c| c.is_ascii_digit() || "ivxlcdmIVXLCDM".contains(c))
    {
        return None;
    }
    let label_text = label.split_whitespace().collect::<Vec<_>>().join(" ");
    if label_text.is_empty() {
        return None;
    }
    let level = level.unwrap_or_else(|| if label.starts_with('\t') { 2 } else { 1 });
    Some(ManualRow::Entry(crate::TocEntry {
        text: label_text,
        level,
        paragraph: target(),
        cached_page: Some(page.to_owned()),
    }))
}

pub(super) fn static_rows(paragraphs: &[&Element]) -> Vec<crate::TocEntry> {
    if paragraphs
        .first()
        .is_none_or(|p| p.attr(review::UO, "authoredRows") != Some("1"))
        && paragraphs.iter().any(|p| {
            descendants(p).any(|e| {
                e.is(W, "hyperlink")
                    || e.is(W, "fldSimple")
                        && e.attr(W, "instr")
                            .is_some_and(|i| i.trim_start().starts_with("PAGEREF"))
            })
        })
    {
        return vec![];
    }
    paragraphs
        .iter()
        .filter_map(|p| manual_row(p).and_then(ManualRow::entry))
        .collect()
}

pub(super) struct Contents<'a> {
    pub(super) options: TocOptions,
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
                    options: n,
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
                        if let Some(n) = limit.take().or_else(|| levels(&instr)) {
                            return Some(Contents {
                                options: n,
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
        limit.as_ref()?;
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
                fragment: None,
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
        .flat_map(descendants)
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
pub(super) fn marker(
    fields: &mut Vec<Field>,
    e: &Element,
    left_out: &mut u32,
) -> Option<DocObject> {
    match e.attr(W, "fldCharType") {
        Some("begin") => fields.push(Field::default()),
        Some("separate") => {
            if let Some(last) = fields.last_mut() {
                last.result = true;
            }
        }
        Some("end") => {
            let mut last = fields.pop()?;
            *left_out += u32::from(external(&last.code));
            if fields.iter().all(Field::shown) {
                return last.object();
            }
        }
        _ => {}
    }
    None
}
pub(super) fn external(code: &str) -> bool {
    code.split_whitespace()
        .next()
        .is_some_and(|s| s.eq_ignore_ascii_case("LINK") || s.eq_ignore_ascii_case("INCLUDETEXT"))
}
pub(super) fn link(e: &Element) -> Option<crate::LinkState> {
    let tag = super::val(e.child(W, "sdtPr")?.child(W, "tag")?)?;
    let link: crate::LinkReference =
        serde_json::from_str(tag.strip_prefix("usual-office-link:")?).ok()?;
    let mut state = e
        .attr(review::UO, "linkState")
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_else(|| {
            let content = e.child(W, "sdtContent");
            let text = |e: &Element| {
                descendants(e)
                    .filter(|n| n.is(W, "t"))
                    .flat_map(text_of)
                    .collect::<String>()
            };
            let cached = content.map(|c| {
                if let Some(t) = c.child(W, "tbl") {
                    // The first row is the names when it is Word's repeated header row.
                    let header = t
                        .elements()
                        .find(|e| e.is(W, "tr"))
                        .and_then(|r| r.child(W, "trPr"))
                        .is_some_and(|pr| pr.child(W, "tblHeader").is_some());
                    let mut rows = t
                        .elements()
                        .filter(|e| e.is(W, "tr"))
                        .map(|r| {
                            r.elements()
                                .filter(|e| e.is(W, "tc"))
                                .map(|cell| crate::LinkCell {
                                    text: text(cell),
                                    value: None,
                                })
                                .collect::<Vec<_>>()
                        })
                        .collect::<Vec<_>>();
                    let generated = |n: usize| {
                        (1..=n)
                            .map(|i| crate::LinkColumn {
                                name: format!("Column {i}"),
                            })
                            .collect::<Vec<_>>()
                    };
                    let width = rows.first().map_or(0, Vec::len);
                    // Files written before the header row was marked wrote the made-up names
                    // as a plain first row.
                    let made_up = rows.first().is_some_and(|r| {
                        r.iter()
                            .map(|c| crate::LinkColumn {
                                name: c.text.clone(),
                            })
                            .collect::<Vec<_>>()
                            == generated(width)
                    });
                    let columns = if rows.is_empty() {
                        vec![]
                    } else if header || made_up {
                        let names = rows.remove(0);
                        if header {
                            names
                                .into_iter()
                                .map(|c| crate::LinkColumn { name: c.text })
                                .collect()
                        } else {
                            generated(width)
                        }
                    } else {
                        generated(width)
                    };
                    crate::LinkValue::Table {
                        header: Some(header),
                        columns,
                        rows,
                    }
                } else {
                    let mut paragraphs = c
                        .elements()
                        .filter(|p| p.is(W, "p"))
                        .map(|p| crate::LinkParagraph {
                            text: text(p),
                            style: None,
                        })
                        .collect::<Vec<_>>();
                    if paragraphs.is_empty() {
                        paragraphs.push(crate::LinkParagraph {
                            text: text(c),
                            style: None,
                        });
                    }
                    crate::LinkValue::Text { paragraphs }
                }
            });
            crate::LinkState {
                link: link.clone(),
                cached,
                checked: 0.,
                error: None,
            }
        });
    state.link = link;
    Some(state)
}
