//! Edits to one element of a page (decision 0022): each changes only that element's text in the
//! page's HTML, found by its ID, and has an exact undo where one can be said by element.

use std::collections::{BTreeMap, BTreeSet};

use super::ID;
use super::html::{Document, escape_attribute, escape_text};
use crate::{Error, MAX_PAGE_HTML_BYTES, Op};

/// Properties of an element's style: a value sets one, `null` takes it out.
pub type StyleChanges = BTreeMap<String, Option<String>>;

/// An edit to a page, as its operation says.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Edit<'a> {
    Style {
        element: &'a str,
        styles: &'a StyleChanges,
    },
    Text {
        element: &'a str,
        text: &'a str,
    },
    Content {
        element: &'a str,
        html: &'a str,
    },
    Attribute {
        element: &'a str,
        name: &'a str,
        value: Option<&'a str>,
    },
    Tag {
        element: &'a str,
        tag: &'a str,
    },
    Insert {
        id: &'a str,
        parent: Option<&'a str>,
        before: Option<&'a str>,
        html: &'a str,
    },
    Remove {
        element: &'a str,
    },
    Move {
        element: &'a str,
        parent: Option<&'a str>,
        before: Option<&'a str>,
    },
    PageStyle {
        styles: &'a StyleChanges,
    },
}

impl<'a> Edit<'a> {
    /// The page an operation edits, and the edit: `None` for one that is not an element's.
    pub(crate) fn of(op: &'a Op) -> Option<(&'a str, Self)> {
        Some(match op {
            Op::SetElementStyle {
                sheet,
                element,
                styles,
            } => (sheet, Self::Style { element, styles }),
            Op::SetElementText {
                sheet,
                element,
                text,
            } => (sheet, Self::Text { element, text }),
            Op::SetElementContent {
                sheet,
                element,
                html,
            } => (sheet, Self::Content { element, html }),
            Op::SetElementAttribute {
                sheet,
                element,
                name,
                value,
            } => (
                sheet,
                Self::Attribute {
                    element,
                    name,
                    value: value.as_deref(),
                },
            ),
            Op::SetElementTag {
                sheet,
                element,
                tag,
            } => (sheet, Self::Tag { element, tag }),
            Op::InsertElement {
                sheet,
                id,
                parent,
                before,
                html,
            } => (
                sheet,
                Self::Insert {
                    id,
                    parent: parent.as_deref(),
                    before: before.as_deref(),
                    html,
                },
            ),
            Op::RemoveElement { sheet, element } => (sheet, Self::Remove { element }),
            Op::MoveElement {
                sheet,
                element,
                parent,
                before,
            } => (
                sheet,
                Self::Move {
                    element,
                    parent: parent.as_deref(),
                    before: before.as_deref(),
                },
            ),
            Op::SetPageStyle { sheet, styles } => (sheet, Self::PageStyle { styles }),
            _ => return None,
        })
    }

    /// The element it names first, if it names one.
    pub(crate) fn element(self) -> Option<&'a str> {
        match self {
            Self::Style { element, .. }
            | Self::Text { element, .. }
            | Self::Content { element, .. }
            | Self::Attribute { element, .. }
            | Self::Tag { element, .. }
            | Self::Remove { element }
            | Self::Move { element, .. } => Some(element),
            Self::Insert { .. } | Self::PageStyle { .. } => None,
        }
    }
}

fn unknown(id: &str) -> Error {
    Error::UnknownElement(id.to_owned())
}

fn invalid(why: &'static str) -> Error {
    Error::InvalidPage(why)
}

/// An ID an element may have: 1 to 64 letters, digits, `-` and `_`.
pub(crate) fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The IDs of the elements in `html`.
pub(crate) fn ids_in(html: &str) -> BTreeSet<String> {
    let document = Document::read(html);
    document
        .elements
        .iter()
        .filter_map(|e| e.attribute(ID).map(|a| a.value.clone()))
        .collect()
}

/// Replaces spans of `text`, given in any order and not overlapping.
fn replaced(text: &str, mut edits: Vec<(std::ops::Range<usize>, String)>) -> String {
    edits.sort_by_key(|(span, _)| span.start);
    let mut out =
        String::with_capacity(text.len() + edits.iter().map(|(_, s)| s.len()).sum::<usize>());
    let mut at = 0;
    for (span, with) in edits {
        out.push_str(&text[at..span.start]);
        out.push_str(&with);
        at = span.end;
    }
    out.push_str(&text[at..]);
    out
}

/// `html` with an ID on every element shown as itself: kept where it is valid and the first of
/// its value, `fresh` where it is not.
fn with_ids(html: &str, mut fresh: impl FnMut(&BTreeSet<String>) -> String) -> String {
    let document = Document::read(html);
    let mut taken = BTreeSet::new();
    let mut edits = Vec::new();
    for (index, element) in document.elements.iter().enumerate() {
        if !document.takes_id(index) {
            continue;
        }
        let given = element.attribute(ID);
        if let Some(given) = given
            && is_valid_id(&given.value)
            && taken.insert(given.value.clone())
        {
            continue;
        }
        let id = fresh(&taken);
        taken.insert(id.clone());
        let attribute = format!("{ID}=\"{id}\"");
        match given {
            Some(given) => edits.push((given.span.clone(), attribute)),
            None => edits.push((element.name_end..element.name_end, format!(" {attribute}"))),
        }
    }
    if edits.is_empty() {
        return html.to_owned();
    }
    replaced(html, edits)
}

/// `html` with an ID on every element shown as itself, new ones `u<N>` after the highest there.
pub(crate) fn numbered(html: &str) -> String {
    let highest = ids_in(html)
        .iter()
        .filter_map(|id| id.strip_prefix('u').and_then(|n| n.parse::<u64>().ok()))
        .max()
        .unwrap_or(0);
    let mut next = highest;
    with_ids(html, |taken| {
        loop {
            next += 1;
            let id = format!("u{next}");
            if !taken.contains(&id) {
                return id;
            }
        }
    })
}

/// The declarations of a `style` attribute, in order: split at `;`, but not in parentheses or
/// quotes (`url("a;b")`).
fn declarations(style: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut depth = 0_i32;
    let mut quote: Option<char> = None;
    let mut start = 0;
    let mut push = |part: &str| {
        if let Some((name, value)) = part.split_once(':') {
            let (name, value) = (name.trim(), value.trim());
            if !name.is_empty() {
                out.push((name.to_owned(), value.to_owned()));
            }
        }
    };
    for (i, c) in style.char_indices() {
        match (quote, c) {
            (Some(q), _) if c == q => quote = None,
            (None, '"' | '\'') => quote = Some(c),
            (None, '(') => depth += 1,
            (None, ')') => depth -= 1,
            (None, ';') if depth <= 0 => {
                push(&style[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    push(&style[start..]);
    out
}

fn check_styles(styles: &StyleChanges) -> Result<(), Error> {
    for (name, value) in styles {
        let name_ok = !name.is_empty()
            && name.len() <= 64
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
        if !name_ok {
            return Err(invalid("a style's property is letters, digits, - and _"));
        }
        if let Some(value) = value
            && (value.trim().is_empty() || value.len() > 4096 || value.contains([';', '{', '}']))
        {
            return Err(invalid(
                "a style's value is 1 to 4096 characters, with no ; { or }",
            ));
        }
    }
    Ok(())
}

/// A `style` attribute's value with `changes` made: properties kept in their order, a changed
/// one where it was, new ones after.
fn restyled(old: &str, changes: &StyleChanges) -> String {
    let mut kept: Vec<(String, String)> = Vec::new();
    for (name, value) in declarations(old) {
        let change = changes
            .iter()
            .find(|(changed, _)| changed.eq_ignore_ascii_case(&name));
        match change {
            Some((_, None)) => {}
            Some((property, Some(value))) => kept.push((property.clone(), value.trim().to_owned())),
            None => kept.push((name, value)),
        }
    }
    for (name, value) in changes {
        if let Some(value) = value
            && !kept.iter().any(|(had, _)| had.eq_ignore_ascii_case(name))
        {
            kept.push((name.clone(), value.trim().to_owned()));
        }
    }
    kept.iter()
        .map(|(name, value)| format!("{name}: {value}"))
        .collect::<Vec<_>>()
        .join("; ")
}

fn is_attribute_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes
        .next()
        .is_some_and(|b| b.is_ascii_alphabetic() || b == b'_' || b == b':')
        && bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b':' | b'.'))
        && name.len() <= 64
}

/// `html` with an attribute of element `index` set, or (`None`) taken out.
fn with_attribute(
    html: &str,
    document: &Document,
    index: usize,
    name: &str,
    value: Option<&str>,
) -> String {
    let element = &document.elements[index];
    let written = value.map(|value| format!("{name}=\"{}\"", escape_attribute(value)));
    match (element.attribute(name), written) {
        (Some(had), Some(written)) => replaced(html, vec![(had.span.clone(), written)]),
        (Some(had), None) => {
            // With the space before it.
            let mut start = had.span.start;
            while start > element.name_end && html.as_bytes()[start - 1].is_ascii_whitespace() {
                start -= 1;
            }
            replaced(html, vec![(start..had.span.end, String::new())])
        }
        (None, Some(written)) => {
            // After the others: an element's ID, given first, stays first.
            let tag = &html[element.start.clone()];
            let end = element.start.end
                - if tag.ends_with("/>") {
                    2
                } else {
                    usize::from(tag.ends_with('>'))
                };
            let mut at = end;
            while at > element.name_end && html.as_bytes()[at - 1].is_ascii_whitespace() {
                at -= 1;
            }
            replaced(html, vec![(at..at, format!(" {written}"))])
        }
        (None, None) => html.to_owned(),
    }
}

/// Where an element goes: before `before`, or at the end of `parent`, or at the end of the page's
/// body.
fn place(
    html: &str,
    document: &Document,
    parent: Option<&str>,
    before: Option<&str>,
) -> Result<usize, Error> {
    let parent = match parent {
        Some(id) => Some(document.by_id(id).ok_or_else(|| unknown(id))?),
        None => None,
    };
    if let Some(parent) = parent {
        let element = &document.elements[parent];
        if element.is_void() {
            return Err(invalid("an element is put in an element that holds others"));
        }
    }
    if let Some(id) = before {
        let sibling = document.by_id(id).ok_or_else(|| unknown(id))?;
        if parent.is_some() && document.elements[sibling].parent != parent {
            return Err(invalid(
                "the element it goes before is not in the element it goes in",
            ));
        }
        return Ok(document.elements[sibling].outer.start);
    }
    if let Some(parent) = parent.or_else(|| document.body()) {
        return Ok(document.elements[parent].content.end);
    }
    // No body written: the end of the page, inside its `</html>` if it has one.
    Ok(document
        .elements
        .iter()
        .find(|e| e.name == "html" && e.parent.is_none())
        .map_or(html.len(), |e| e.content.end))
}

/// The one element an inserted HTML is, with its ID and those in it numbered from it.
fn inserted(id: &str, html: &str, page: &BTreeSet<String>) -> Result<String, Error> {
    if !is_valid_id(id) || page.contains(id) {
        return Err(invalid(
            "an element inserted has an ID of its own: 1 to 64 letters, digits, - and _",
        ));
    }
    let html = html.trim();
    let document = Document::read(html);
    let root = document
        .elements
        .first()
        .ok_or_else(|| invalid("insert one element"))?;
    if root.outer != (0..html.len()) || !document.takes_id(0) {
        return Err(invalid(
            "insert one element, its HTML all of it (not a script or style)",
        ));
    }
    let rooted = with_attribute(html, &document, 0, ID, Some(id));
    let mut n = 0;
    let mut first = true;
    Ok(with_ids(&rooted, |taken| {
        if first {
            first = false;
            if !taken.contains(id) {
                return id.to_owned();
            }
        }
        loop {
            n += 1;
            let next = format!("{id}-{n}");
            if !taken.contains(&next) && !page.contains(&next) {
                return next;
            }
        }
    }))
}

/// `html` with `edit` made.
pub(crate) fn apply(html: &str, edit: Edit) -> Result<String, Error> {
    let document = Document::read(html);
    let find = |id: &str| document.by_id(id).ok_or_else(|| unknown(id));
    let changed = match edit {
        Edit::Style { element, styles } => {
            check_styles(styles)?;
            let index = find(element)?;
            let old = document.elements[index]
                .attribute("style")
                .map_or("", |a| a.value.as_str());
            let style = restyled(old, styles);
            let value = (!style.is_empty()).then_some(style.as_str());
            with_attribute(html, &document, index, "style", value)
        }
        Edit::PageStyle { styles } => page_styled(html, &document, styles)?,
        Edit::Text { element, text } => {
            let index = find(element)?;
            let found = &document.elements[index];
            if !found.children.is_empty() || found.is_void() {
                return Err(invalid(
                    "only an element with no elements in it has its text set: set its content",
                ));
            }
            replaced(html, vec![(found.content.clone(), escape_text(text))])
        }
        Edit::Content {
            element,
            html: content,
        } => {
            let index = find(element)?;
            let found = &document.elements[index];
            if found.is_void() {
                return Err(invalid("a void element (img, br…) has no content"));
            }
            replaced(html, vec![(found.content.clone(), content.to_owned())])
        }
        Edit::Attribute {
            element,
            name,
            value,
        } => {
            let name = name.to_ascii_lowercase();
            if !is_attribute_name(&name) || name == ID {
                return Err(invalid(
                    "an attribute's name is letters, digits, - _ : and ., and not data-uid",
                ));
            }
            let index = find(element)?;
            with_attribute(html, &document, index, &name, value)
        }
        Edit::Tag { element, tag } => {
            let index = find(element)?;
            let found = &document.elements[index];
            let read = Document::read(tag);
            let same = read.elements.len() == 1
                && read.elements[0].start == (0..tag.len())
                && read.elements[0].name == found.name
                && read.elements[0].attribute(ID).map(|a| a.value.as_str()) == Some(element);
            if !same {
                return Err(invalid(
                    "an element's start tag is put back as one of its name and ID",
                ));
            }
            replaced(html, vec![(found.start.clone(), tag.to_owned())])
        }
        Edit::Insert {
            id,
            parent,
            before,
            html: given,
        } => {
            let element = inserted(id, given, &ids_in(html))?;
            let at = place(html, &document, parent, before)?;
            replaced(html, vec![(at..at, element)])
        }
        Edit::Remove { element } => {
            let index = find(element)?;
            if matches!(
                document.elements[index].name.as_str(),
                "body" | "html" | "head"
            ) {
                return Err(invalid("a page's body is not removed"));
            }
            replaced(
                html,
                vec![(document.elements[index].outer.clone(), String::new())],
            )
        }
        Edit::Move {
            element,
            parent,
            before,
        } => moved(html, &document, element, parent, before)?,
    };
    let numbered = numbered(&changed);
    if numbered.len() > MAX_PAGE_HTML_BYTES {
        return Err(invalid("a page's HTML must fit in 1 MiB"));
    }
    Ok(numbered)
}

/// `html` with its body's style changed: the body written in it, or one added.
fn page_styled(html: &str, document: &Document, styles: &StyleChanges) -> Result<String, Error> {
    check_styles(styles)?;
    if let Some(body) = document.body() {
        let old = document.elements[body]
            .attribute("style")
            .map_or("", |a| a.value.as_str());
        let style = restyled(old, styles);
        let value = (!style.is_empty()).then_some(style.as_str());
        return Ok(with_attribute(html, document, body, "style", value));
    }
    let style = restyled("", styles);
    if style.is_empty() {
        return Ok(html.to_owned());
    }
    let at = body_place(html, document);
    let tag = format!("<body style=\"{}\">", escape_attribute(&style));
    Ok(replaced(html, vec![(at..at, tag)]))
}

/// `html` with an element moved.
fn moved(
    html: &str,
    document: &Document,
    element: &str,
    parent: Option<&str>,
    before: Option<&str>,
) -> Result<String, Error> {
    let find = |id: &str| document.by_id(id).ok_or_else(|| unknown(id));
    let index = find(element)?;
    for into in [parent, before].into_iter().flatten() {
        if document.within(find(into)?, index) {
            return Err(invalid("an element is not moved into itself"));
        }
    }
    if matches!(
        document.elements[index].name.as_str(),
        "body" | "html" | "head"
    ) {
        return Err(invalid("a page's body is not moved"));
    }
    let outer = document.elements[index].outer.clone();
    let moving = html[outer.clone()].to_owned();
    let without = replaced(html, vec![(outer, String::new())]);
    let rest = Document::read(&without);
    let at = place(&without, &rest, parent, before)?;
    Ok(replaced(&without, vec![(at..at, moving)]))
}

/// Where a `<body>` tag goes in a page that has none: after its head, or its `<html>`, or what
/// comes before everything (a doctype, comments).
fn body_place(html: &str, document: &Document) -> usize {
    if let Some(head) = document.elements.iter().find(|e| e.name == "head") {
        return head.outer.end;
    }
    if let Some(root) = document.elements.iter().find(|e| e.name == "html") {
        return root.start.end;
    }
    let bytes = html.as_bytes();
    let mut at = 0;
    loop {
        while at < bytes.len() && bytes[at].is_ascii_whitespace() {
            at += 1;
        }
        if html[at..].starts_with("<!") {
            let end = if html[at..].starts_with("<!--") {
                html[at..].find("-->").map(|e| at + e + 3)
            } else {
                html[at..].find('>').map(|e| at + e + 1)
            };
            match end {
                Some(end) => at = end,
                None => return at,
            }
        } else {
            return at;
        }
    }
}

/// The operation that puts back exactly what `edit` changes in `html`, made before it, when one
/// can be said by element: `None` when the page is put back whole.
pub(crate) fn inverse(sheet: &str, html: &str, edit: Edit) -> Option<Op> {
    let document = Document::read(html);
    let tag = |index: usize| {
        let element = &document.elements[index];
        let id = element.attribute(ID)?.value.clone();
        Some(Op::SetElementTag {
            sheet: sheet.to_owned(),
            element: id,
            tag: html[element.start.clone()].to_owned(),
        })
    };
    let content = |index: usize| {
        let element = &document.elements[index];
        let id = element.attribute(ID)?.value.clone();
        Some(Op::SetElementContent {
            sheet: sheet.to_owned(),
            element: id,
            html: html[element.content.clone()].to_owned(),
        })
    };
    match edit {
        Edit::Style { element, .. }
        | Edit::Attribute { element, .. }
        | Edit::Tag { element, .. } => tag(document.by_id(element)?),
        Edit::PageStyle { .. } => tag(document.body()?),
        Edit::Text { element, .. } | Edit::Content { element, .. } => {
            content(document.by_id(element)?)
        }
        Edit::Insert { id, .. } => Some(Op::RemoveElement {
            sheet: sheet.to_owned(),
            element: id.to_owned(),
        }),
        Edit::Remove { element } => content(document.elements[document.by_id(element)?].parent?),
        Edit::Move { .. } => None,
    }
}

/// `html` (a page's, or an element's content) with `edit` made in it too, as a change written
/// without seeing the edit is moved past it: unchanged when the edit does not fit it.
pub(crate) fn apply_onto(html: &str, edit: Edit) -> String {
    apply(html, edit).unwrap_or_else(|_| html.to_owned())
}

/// The IDs of the elements in `html` that `edit` takes away.
pub(crate) fn gone_ids(html: &str, edit: Edit) -> Vec<String> {
    let Ok(after) = apply(html, edit) else {
        return Vec::new();
    };
    let kept = ids_in(&after);
    ids_in(html)
        .into_iter()
        .filter(|id| !kept.contains(id))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn styles(pairs: &[(&str, Option<&str>)]) -> StyleChanges {
        pairs
            .iter()
            .map(|(name, value)| ((*name).to_owned(), value.map(str::to_owned)))
            .collect()
    }

    #[test]
    fn every_element_shown_gets_an_id_once() {
        let html = "<!doctype html><html><head><title>T</title><style>p{}</style></head><body><h1>A</h1><p data-uid=\"u7\">B</p><p data-uid=\"u7\">C</p><svg><circle/></svg><script>x</script></body></html>";
        let numbered = numbered(html);
        assert_eq!(
            numbered,
            "<!doctype html><html><head><title>T</title><style>p{}</style></head><body data-uid=\"u8\"><h1 data-uid=\"u9\">A</h1><p data-uid=\"u7\">B</p><p data-uid=\"u10\">C</p><svg data-uid=\"u11\"><circle/></svg><script>x</script></body></html>"
        );
        assert_eq!(super::numbered(&numbered), numbered);
    }

    #[test]
    fn a_style_changes_only_its_properties() {
        let html = numbered("<h1 style=\"color: red; margin: 0\">A</h1>");
        let edit = Edit::Style {
            element: "u1",
            styles: &styles(&[
                ("color", Some("#0f7c41")),
                ("font-size", Some("32px")),
                ("margin", None),
            ]),
        };
        assert_eq!(
            apply(&html, edit).unwrap(),
            "<h1 data-uid=\"u1\" style=\"color: #0f7c41; font-size: 32px\">A</h1>"
        );
        // Put back exactly.
        let back = inverse("p", &html, edit).unwrap();
        let Op::SetElementTag { tag, .. } = &back else {
            panic!()
        };
        let after = apply(&html, edit).unwrap();
        assert_eq!(
            apply(&after, Edit::Tag { element: "u1", tag }).unwrap(),
            html
        );
    }

    #[test]
    fn text_content_insert_remove_and_move() {
        let html = numbered("<main><h1>Title</h1><p>One</p></main>");
        assert_eq!(
            apply(
                &html,
                Edit::Text {
                    element: "u2",
                    text: "A & <b>"
                }
            )
            .unwrap(),
            "<main data-uid=\"u1\"><h1 data-uid=\"u2\">A &amp; &lt;b&gt;</h1><p data-uid=\"u3\">One</p></main>"
        );
        assert!(
            apply(
                &html,
                Edit::Text {
                    element: "u1",
                    text: "x"
                }
            )
            .is_err()
        );
        let inserted = apply(
            &html,
            Edit::Insert {
                id: "k1",
                parent: Some("u1"),
                before: Some("u3"),
                html: " <section><p>New</p></section> ",
            },
        )
        .unwrap();
        assert_eq!(
            inserted,
            "<main data-uid=\"u1\"><h1 data-uid=\"u2\">Title</h1><section data-uid=\"k1\"><p data-uid=\"k1-1\">New</p></section><p data-uid=\"u3\">One</p></main>"
        );
        assert_eq!(
            apply(&inserted, Edit::Remove { element: "k1" }).unwrap(),
            html
        );
        let moved = apply(
            &html,
            Edit::Move {
                element: "u3",
                parent: Some("u1"),
                before: Some("u2"),
            },
        )
        .unwrap();
        assert_eq!(
            moved,
            "<main data-uid=\"u1\"><p data-uid=\"u3\">One</p><h1 data-uid=\"u2\">Title</h1></main>"
        );
        assert!(
            apply(
                &html,
                Edit::Move {
                    element: "u1",
                    parent: Some("u2"),
                    before: None
                }
            )
            .is_err()
        );
        assert!(
            apply(
                &html,
                Edit::Insert {
                    id: "u2",
                    parent: None,
                    before: None,
                    html: "<p></p>"
                }
            )
            .is_err()
        );
        assert!(
            apply(
                &html,
                Edit::Insert {
                    id: "k",
                    parent: None,
                    before: None,
                    html: "<p></p><p></p>"
                }
            )
            .is_err()
        );
    }

    #[test]
    fn the_page_style_is_the_body_s_or_a_body_added() {
        let fragment = "<!doctype html><h1>A</h1>";
        let styled = apply(
            &numbered(fragment),
            Edit::PageStyle {
                styles: &styles(&[("background", Some("#f6f7f9"))]),
            },
        )
        .unwrap();
        assert_eq!(
            styled,
            "<!doctype html><body data-uid=\"u2\" style=\"background: #f6f7f9\"><h1 data-uid=\"u1\">A</h1>"
        );
    }

    #[test]
    fn an_edit_made_onto_a_page_written_without_it() {
        let mine = numbered("<h1>A</h1><p>B</p>");
        // An agent wrote the page again, keeping u1 and adding a paragraph.
        let theirs = "<h1 data-uid=\"u1\">A!</h1><p data-uid=\"u2\">B</p><p>C</p>";
        let edit = Edit::Style {
            element: "u1",
            styles: &styles(&[("color", Some("red"))]),
        };
        assert_eq!(
            apply_onto(theirs, edit),
            "<h1 data-uid=\"u1\" style=\"color: red\">A!</h1><p data-uid=\"u2\">B</p><p data-uid=\"u3\">C</p>"
        );
        // An element it does not have: left as it is.
        let gone = Edit::Style {
            element: "u9",
            styles: &styles(&[("color", Some("red"))]),
        };
        assert_eq!(apply_onto(&mine, gone), mine);
        assert_eq!(gone_ids(&mine, Edit::Remove { element: "u2" }), ["u2"]);
    }
}
