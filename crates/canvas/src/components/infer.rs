//! Inferred props (CANVAS-COMP-018), and aligning a rewritten main with its template
//! (CANVAS-COMP-013 step 3).

use std::collections::BTreeSet;

use super::error::Issue;
use super::markup::Fragment;
use super::model::{Prop, Target, USE_TAG, attr, is_prop_name, parse_bindings, to_prop_name};

/// The most props a main is given by inference.
pub const MAX_INFERRED: usize = 12;

/// A binding inference gives one element of a main.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Inferred {
    /// The element's node in the fragment.
    pub node: usize,
    /// Its id (its `data-uo-id`), when the fragment was read from a tree.
    pub element: Option<String>,
    /// The `data-uo-prop` to write on it.
    pub value: String,
}

/// Stems of utility classes (`text-`, `p-`, `flex`…): a class that is one, or starts with one and
/// `-`, is no name.
const UTILITY_STEMS: [&str; 64] = [
    "text",
    "bg",
    "p",
    "px",
    "py",
    "pt",
    "pb",
    "pl",
    "pr",
    "ps",
    "pe",
    "m",
    "mx",
    "my",
    "mt",
    "mb",
    "ml",
    "mr",
    "ms",
    "me",
    "w",
    "h",
    "min",
    "max",
    "size",
    "flex",
    "grid",
    "gap",
    "space",
    "rounded",
    "border",
    "shadow",
    "font",
    "leading",
    "tracking",
    "items",
    "justify",
    "self",
    "content",
    "place",
    "inset",
    "top",
    "left",
    "right",
    "bottom",
    "z",
    "opacity",
    "overflow",
    "col",
    "row",
    "order",
    "block",
    "inline",
    "hidden",
    "absolute",
    "relative",
    "fixed",
    "sticky",
    "ring",
    "outline",
    "transition",
    "duration",
    "translate",
    "container",
];

pub(crate) fn is_utility(class: &str) -> bool {
    class.contains([':', '[', ']', '/', '.'])
        || class.starts_with('-')
        || UTILITY_STEMS.iter().any(|stem| {
            class == *stem || class.strip_prefix(stem).is_some_and(|r| r.starts_with('-'))
        })
}

/// An element's own name: `data-name`, else its last class that is no utility class, shorter
/// than 30 characters; as a prop name.
pub(crate) fn own_name(f: &Fragment, el: usize) -> Option<String> {
    if let Some(name) = f.attr(el, "data-name")
        && !name.trim().is_empty()
    {
        return Some(to_prop_name(name));
    }
    f.attr(el, "class")?
        .split_ascii_whitespace()
        .rev()
        .find(|c| !is_utility(c) && c.chars().count() < 30)
        .map(to_prop_name)
}

/// The role a text takes from the nearest element up to the main.
fn role(f: &Fragment, chain: &[usize], main: usize) -> &'static str {
    for &el in chain.iter().rev() {
        let tag = f.tag(el).unwrap_or_default();
        let role = match tag {
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => "title",
            "button" | "a" | "label" | "summary" => "label",
            "li" => "item",
            "figcaption" | "caption" | "small" => "caption",
            "blockquote" => "quote",
            "time" => "date",
            "th" => "heading",
            "td" => "cell",
            _ => "",
        };
        if !role.is_empty() {
            return role;
        }
    }
    if chain.last() == Some(&main) {
        "label"
    } else {
        "text"
    }
}

/// The bindings a main with none is given (CANVAS-COMP-018): in document order, skipping
/// `style`, `script`, `svg`, nested instances and slots, for each element that binds nothing:
/// `img[src]` binds `src`, `a[href]` binds `href`, and an element with text and no child
/// elements binds its text; at most 12 props, repeated names numbered `-2`, `-3`…. Nothing
/// when any element of the main binds a prop already.
pub fn infer_props(f: &Fragment, main: usize) -> Vec<Inferred> {
    if f.descendants(main)
        .iter()
        .any(|&el| f.attr(el, attr::PROP).is_some())
    {
        return Vec::new();
    }
    let mut taken: BTreeSet<String> = BTreeSet::new();
    let mut count = 0;
    let mut take = |base: String, taken: &mut BTreeSet<String>| -> Option<String> {
        if count >= MAX_INFERRED {
            return None;
        }
        let base = if is_prop_name(&base) {
            base
        } else {
            "value".into()
        };
        let mut name = base.clone();
        let mut n = 2;
        while taken.contains(&name) {
            name = format!("{base}-{n}");
            n += 1;
        }
        taken.insert(name.clone());
        count += 1;
        Some(name)
    };
    let mut out = Vec::new();
    // (element, the chain from the main down to it)
    let mut stack: Vec<(usize, Vec<usize>)> = vec![(main, vec![main])];
    while let Some((el, chain)) = stack.pop() {
        let tag = f.tag(el).unwrap_or_default();
        if matches!(tag, "style" | "script" | "svg" | USE_TAG)
            || (el != main && f.attr(el, attr::INSTANCE).is_some())
            || f.attr(el, attr::SLOT).is_some()
        {
            continue;
        }
        let mut bindings: Vec<String> = Vec::new();
        let name = own_name(f, el);
        if tag == "img" && f.attr(el, "src").is_some() {
            let base = name.clone().unwrap_or_else(|| "image".into());
            if let Some(prop) = take(base, &mut taken) {
                bindings.push(format!("src:{prop}"));
            }
        }
        if tag == "a" && f.attr(el, "href").is_some() {
            let base = name
                .as_ref()
                .map_or_else(|| "link".into(), |n| format!("{n}-link"));
            if let Some(prop) = take(base, &mut taken) {
                bindings.push(format!("href:{prop}"));
            }
        }
        let children = f.element_children(el);
        if children.is_empty() && !f.direct_text(el).trim().is_empty() {
            let base = name.unwrap_or_else(|| role(f, &chain, main).to_owned());
            if let Some(prop) = take(base, &mut taken) {
                bindings.push(prop);
            }
        }
        if !bindings.is_empty() {
            out.push(Inferred {
                node: el,
                element: f.attr(el, attr::ID).map(str::to_owned),
                value: bindings.join(","),
            });
        }
        for &child in children.iter().rev() {
            let mut longer = chain.clone();
            longer.push(child);
            stack.push((child, longer));
        }
    }
    out
}

/// Aligns a rewritten main (`new`, its root `new_root`) with the template it replaces
/// (CANVAS-COMP-013 step 3), writing on `new`:
///
/// - keys: a new element that names a key keeps it (matching the old element with that key,
///   never by place); one that names none takes the key of the old element in its place among
///   its parent's children, with the same tag, that nothing claimed. Keys named anywhere in the
///   new markup are claimed. Elements left without a key get new ones when the main is folded.
/// - bindings: an element that took an old element's key and has no `data-uo-prop` gets that
///   element's bindings back, each when its prop is still declared in `props`, bound nowhere in
///   the new markup, and (for text) the element holds no elements; reported as
///   `binding_carried`. `data-uo-prop=""` binds nothing there, and is then removed.
#[allow(clippy::too_many_lines)] // keys, then bindings
pub fn align_rewrite(
    old: &Fragment,
    new: &mut Fragment,
    new_root: usize,
    props: &[Prop],
) -> Vec<Issue> {
    let Some(&old_root) = old.roots.first() else {
        return Vec::new();
    };
    let old_elements = old.descendants(old_root);
    let by_key = |key: &str| {
        old_elements
            .iter()
            .copied()
            .find(|&el| old.attr(el, attr::PART) == Some(key))
    };
    let mut claimed: BTreeSet<String> = new
        .descendants(new_root)
        .iter()
        .filter_map(|&el| new.attr(el, attr::PART).map(str::to_owned))
        .collect();
    let named_props: BTreeSet<String> = new
        .descendants(new_root)
        .iter()
        .filter_map(|&el| new.attr(el, attr::PROP))
        .flat_map(|v| {
            parse_bindings(v, "div")
                .into_iter()
                .map(|b| b.prop)
                .collect::<Vec<_>>()
        })
        .collect();
    // Pairs of (new element, the old element it stands for).
    let mut pairs: Vec<(usize, usize)> = Vec::new();
    let root_match = match new.attr(new_root, attr::PART) {
        Some(key) => by_key(key),
        None => (new.tag(new_root) == old.tag(old_root)
            && old
                .attr(old_root, attr::PART)
                .is_some_and(|k| !claimed.contains(k)))
        .then_some(old_root),
    };
    if let Some(o) = root_match {
        if new.attr(new_root, attr::PART).is_none()
            && let Some(key) = old.attr(o, attr::PART)
        {
            claimed.insert(key.to_owned());
            new.set_attr(new_root, attr::PART, Some(key));
        }
        pairs.push((new_root, o));
    }
    let mut work: Vec<(usize, usize)> = pairs.clone();
    while let Some((n, o)) = work.pop() {
        let old_children = old.element_children(o);
        for (index, child) in new.element_children(n).into_iter().enumerate() {
            let matched = match new.attr(child, attr::PART) {
                Some(key) => by_key(key),
                None => old_children.get(index).copied().filter(|&oc| {
                    old.tag(oc) == new.tag(child)
                        && old
                            .attr(oc, attr::PART)
                            .is_some_and(|k| !claimed.contains(k))
                }),
            };
            let Some(oc) = matched else {
                continue;
            };
            if new.attr(child, attr::PART).is_none()
                && let Some(key) = old.attr(oc, attr::PART)
            {
                claimed.insert(key.to_owned());
                new.set_attr(child, attr::PART, Some(key));
            }
            pairs.push((child, oc));
            work.push((child, oc));
        }
    }
    let mut issues = Vec::new();
    let mut bound: BTreeSet<String> = named_props;
    for (n, o) in pairs {
        if new.attr(n, attr::PROP).is_some() {
            continue;
        }
        let Some(old_value) = old.attr(o, attr::PROP) else {
            continue;
        };
        let tag = new.tag(n).unwrap_or_default().to_owned();
        let holds_elements = !new.element_children(n).is_empty();
        let mut carried: Vec<String> = Vec::new();
        for piece in old_value
            .split(',')
            .map(str::trim)
            .filter(|p| !p.is_empty())
        {
            let Some(binding) = parse_bindings(piece, &tag).into_iter().next() else {
                continue;
            };
            let wanted = props.iter().any(|p| p.name == binding.prop);
            let text = binding.target == Target::Text;
            if wanted && !bound.contains(&binding.prop) && !(text && holds_elements) {
                bound.insert(binding.prop.clone());
                carried.push(piece.to_owned());
            }
        }
        if !carried.is_empty() {
            let value = carried.join(",");
            issues.push(Issue::new(
                "binding_carried",
                format!(
                    "<{tag} data-uo-part=\"{}\"> took the place of an element that bound {value}, \
                     so it binds it again; write data-uo-prop=\"\" on it to bind nothing there",
                    new.attr(n, attr::PART).unwrap_or_default()
                ),
            ));
            new.set_attr(n, attr::PROP, Some(&value));
        }
    }
    for el in new.descendants(new_root) {
        if new
            .attr(el, attr::PROP)
            .is_some_and(|v| v.trim().is_empty())
        {
            new.set_attr(el, attr::PROP, None);
        }
    }
    issues
}
