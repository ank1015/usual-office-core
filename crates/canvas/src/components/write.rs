//! What the canvas checks and prepares around a write of markup: `<uo-use>` tags closed before
//! the parse (CANVAS-COMP-010), components a write names adopted from the supplied libraries
//! (CANVAS-COMP-029), head tags (CANVAS-COMP-001), and what a marked element is
//! (CANVAS-COMP-002).

use super::error::{Error, Issue};
use super::library::Library;
use super::markup::scan_tags;
use super::model::{Components, MAX_HEAD, MainRef, USE_TAG, attr};
use super::ops::ComponentOp;

/// The most characters a head tag has (CANVAS-COMP-001).
pub const MAX_HEAD_TAG: usize = 2000;

/// A write's markup with its `<uo-use>` tags closed, and what that reported.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClosedUses {
    pub html: String,
    /// `unclosed_use` for each `<uo-use>` the write never closed.
    pub issues: Vec<Issue>,
}

/// Closes a write's `<uo-use>` tags before it is parsed (CANVAS-COMP-010): `<uo-use … />` is
/// complete, so it becomes `<uo-use …></uo-use>`; a `<uo-use>` never closed in the whole write is
/// taken as empty, closed right after its start tag, and reported (`unclosed_use`). End tags pair
/// with the nearest open `<uo-use>`. Markup with no `<uo-use>` comes back unchanged. One pass.
///
/// The canvas calls it on the markup of every write (an element operation's `html`, a
/// `replaceText` replacement, `updateComponent { html }`) before the parse.
pub fn close_uses(html: &str) -> ClosedUses {
    if !html.contains(USE_TAG)
        && !html
            .as_bytes()
            .windows(USE_TAG.len())
            .any(|w| w.eq_ignore_ascii_case(USE_TAG.as_bytes()))
    {
        return ClosedUses {
            html: html.to_owned(),
            issues: Vec::new(),
        };
    }
    let tags = scan_tags(html);
    if !tags.iter().any(|t| t.name == USE_TAG) {
        return ClosedUses {
            html: html.to_owned(),
            issues: Vec::new(),
        };
    }
    // (byte index, text to put there, bytes it replaces)
    let mut edits: Vec<(usize, &'static str, usize)> = Vec::new();
    let mut open: Vec<usize> = Vec::new();
    for (index, tag) in tags.iter().enumerate() {
        if tag.name != USE_TAG {
            continue;
        }
        if tag.closing {
            open.pop();
        } else if tag.self_closing {
            edits.push((tag.end - 2, "></uo-use>", 2));
        } else {
            open.push(index);
        }
    }
    let mut issues = Vec::new();
    for &index in &open {
        let tag = &tags[index];
        edits.push((tag.end, "</uo-use>", 0));
        let named = tag.attr("component").unwrap_or_default();
        issues.push(Issue::new(
            "unclosed_use",
            format!(
                "<uo-use component=\"{named}\"> is never closed; it was taken as empty (write \
                 <uo-use … /> or close it with </uo-use>)"
            ),
        ));
    }
    crate::de::sort_by_key(&mut edits, |e| e.0);
    let mut out = String::with_capacity(html.len() + edits.len() * 10);
    let mut at = 0;
    for (index, text, replaces) in edits {
        out.push_str(&html[at..index]);
        out.push_str(text);
        at = index + replaces;
    }
    out.push_str(&html[at..]);
    ClosedUses { html: out, issues }
}

/// The components markup names as `<uo-use component>`, instance markers (`data-uo-instance`)
/// and main markers (`data-uo-component`), each once, in order.
pub fn components_named(markup: &str) -> Vec<String> {
    named_in(markup, true)
}

/// The components markup nests: `<uo-use component>` and instance markers, each once, in
/// order (what [`Components::check_nesting`] reads of a template or a main's markup).
pub(crate) fn nested_in(markup: &str) -> Vec<String> {
    named_in(markup, false)
}

fn named_in(markup: &str, mains: bool) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tag in scan_tags(markup) {
        if tag.closing {
            continue;
        }
        let named = if tag.name == USE_TAG {
            tag.attr("component")
        } else if mains {
            tag.attr(attr::INSTANCE)
                .or_else(|| tag.attr(attr::COMPONENT))
        } else {
            tag.attr(attr::INSTANCE)
        };
        if let Some(named) = named
            && !out.iter().any(|o| o == named)
        {
            out.push(named.to_owned());
        }
    }
    out
}

/// What resolving a write against the supplied libraries gives.
#[derive(Debug, Clone, Default)]
#[cfg_attr(test, derive(PartialEq))]
pub struct Resolved {
    /// `useLibraryComponent` operations to apply (through [`apply`](super::apply)) in the same
    /// batch, before the write's uses are expanded.
    pub adopt: Vec<ComponentOp>,
    /// `library_ambiguous` for a name two libraries publish.
    pub issues: Vec<Issue>,
}

/// Resolve on write (CANVAS-COMP-029): each component the write's markup names (a `<uo-use>`, a
/// pasted instance or main) that this tab lacks is looked up in the supplied publications, by id
/// first, then by name ignoring case. Found in exactly one library, it is adopted; published by
/// two, it is `library_ambiguous` (settled by `useLibraryComponent` naming the library) and the
/// use stays unknown. A component of this tab, deleted or not, always wins the name.
pub fn resolve_uses(components: &Components, libraries: &[Library], markup: &str) -> Resolved {
    let mut out = Resolved::default();
    if libraries.is_empty() {
        return out;
    }
    let mut adopted: Vec<(String, String)> = Vec::new();
    for reference in components_named(markup) {
        if components.find(&reference).is_some() {
            continue;
        }
        let wanted = reference.trim().to_lowercase();
        let by_id: Vec<(&Library, &str)> = libraries
            .iter()
            .filter_map(|l| {
                l.publication
                    .components
                    .iter()
                    .find(|s| s.id == reference)
                    .map(|s| (l, s.id.as_str()))
            })
            .collect();
        let found = if by_id.is_empty() {
            libraries
                .iter()
                .filter_map(|l| {
                    l.publication
                        .components
                        .iter()
                        .find(|s| s.name.to_lowercase() == wanted)
                        .map(|s| (l, s.id.as_str()))
                })
                .collect()
        } else {
            by_id
        };
        match found.as_slice() {
            [] => {}
            [(library, id)] => {
                let pair = (library.tab.clone(), (*id).to_owned());
                if !adopted.contains(&pair) {
                    out.adopt.push(ComponentOp::UseLibraryComponent {
                        library: pair.0.clone(),
                        component: pair.1.clone(),
                    });
                    adopted.push(pair);
                }
            }
            several => {
                let names: Vec<&str> = several.iter().map(|(l, _)| l.name.as_str()).collect();
                out.issues.push(Issue::new(
                    "library_ambiguous",
                    format!(
                        "{reference} is published by {}; use useLibraryComponent naming the \
                         library",
                        names.join(" and ")
                    ),
                ));
            }
        }
    }
    out
}

/// Checks a component's `head` (CANVAS-COMP-001): at most 20 tags, each at most 2000
/// characters, each one `<link rel="stylesheet" href=…>` or one `<script src=…></script>` (an
/// empty script) and nothing else. Refused with `invalid_value` or `too_large`.
pub fn check_head(head: &[String]) -> Result<(), Error> {
    if head.len() > MAX_HEAD {
        return Err(Error::invalid(format!(
            "a component has at most {MAX_HEAD} head tags"
        )));
    }
    for (index, tag) in head.iter().enumerate() {
        if tag.chars().count() > MAX_HEAD_TAG {
            return Err(Error::invalid(format!(
                "head tag {} is longer than {MAX_HEAD_TAG} characters",
                index + 1
            )));
        }
        if !is_head_tag(tag.trim()) {
            return Err(Error::invalid(format!(
                "head tag {} is not a <link rel=\"stylesheet\" href=…> or a <script \
                 src=…></script>",
                index + 1
            )));
        }
    }
    Ok(())
}

fn is_head_tag(markup: &str) -> bool {
    let tags = scan_tags(markup);
    let Some(first) = tags.first() else {
        return false;
    };
    if first.start != 0 || first.closing {
        return false;
    }
    let between_blank = |from: usize, to: usize| markup[from..to].trim().is_empty();
    match (first.name.as_str(), tags.as_slice()) {
        ("link", [link]) => {
            between_blank(link.end, markup.len())
                && link.attr("rel").is_some_and(|r| {
                    r.split_ascii_whitespace()
                        .any(|w| w.eq_ignore_ascii_case("stylesheet"))
                })
                && link.attr("href").is_some_and(|h| !h.trim().is_empty())
        }
        ("script", [open, close]) => {
            close.closing
                && close.name == "script"
                && between_blank(open.end, close.start)
                && between_blank(close.end, markup.len())
                && open.attr("src").is_some_and(|s| !s.trim().is_empty())
        }
        _ => false,
    }
}

/// What an element carrying a component's main marker (`data-uo-component`) is (CANVAS-COMP-002).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MarkerFate {
    /// The component's main: the one it records, or the first marked element while it has none.
    Main,
    /// A copy of a main, or a main of a library component pasted here: made an instance.
    Instance,
    /// Ordinary markup: the component is unknown or deleted.
    Plain,
}

/// What the element `at` carrying `component`'s main marker is: the canvas asks this of a pasted
/// or duplicated element (CANVAS-COMP-002). [`reconcile_after_write`](super::reconcile_after_write)
/// asks it of every marked element of a frame it reconciles.
pub fn marker_fate(components: &Components, component: &str, at: &MainRef) -> MarkerFate {
    let Some(def) = components.get(component) else {
        return MarkerFate::Plain;
    };
    if def.is_deleted() {
        return MarkerFate::Plain;
    }
    if def.is_library() {
        return MarkerFate::Instance;
    }
    match &def.main {
        None => MarkerFate::Main,
        Some(main) if main == at => MarkerFate::Main,
        Some(_) => MarkerFate::Instance,
    }
}

/// A template from outside this tab (a library snapshot used or pulled, a copy imported) with
/// a part key on every element that has none (CANVAS-COMP-013 step 1), so that its instances'
/// element edits can be told apart and kept as overrides (CANVAS-COMP-011). Keys continue from
/// the largest the template names, in document order, so the same template is keyed the same
/// way each time; elements that have keys keep them, and everything else stays as written.
pub fn key_template(template: &str) -> String {
    let tags = scan_tags(template);
    let mut next = super::ops::max_part_key(template) + 1;
    let mut out = String::with_capacity(template.len() + tags.len() * 20);
    let mut at = 0;
    for tag in &tags {
        if tag.closing || tag.attr(attr::PART).is_some() {
            continue;
        }
        // Just before `>`, or before `/>`.
        let mut end = tag.end;
        if template.as_bytes().get(end.wrapping_sub(1)) != Some(&b'>') {
            continue;
        }
        end -= 1;
        if tag.self_closing {
            end -= 1;
        }
        out.push_str(&template[at..end]);
        out.push(' ');
        out.push_str(attr::PART);
        out.push_str("=\"k");
        out.push_str(&next.to_string());
        out.push('"');
        next += 1;
        at = end;
    }
    out.push_str(&template[at..]);
    out
}
