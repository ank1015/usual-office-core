//! Read display settings after the field reader identifies the extent of a heading TOC.
use super::{Element, Node, W, descendants, review};
use crate::{TabLeader, TocOptions};

pub(super) fn read(rows: &[&Element], start: &Element) -> Option<TocOptions> {
    let first = rows.first()?;
    let saved = first
        .attr(review::UO, "tocOptions")
        .and_then(|s| serde_json::from_str::<TocOptions>(s).ok());
    let mut options = saved.clone().unwrap_or_default();
    let code = start.attr(W, "instr").map_or_else(
        || {
            rows.iter()
                .flat_map(|p| descendants(p))
                .skip_while(|e| !std::ptr::eq(*e, start))
                .skip(1)
                .take_while(|e| !e.is(W, "fldChar"))
                .filter(|e| e.is(W, "instrText"))
                .flat_map(|e| &e.children)
                .filter_map(|n| {
                    if let Node::Text(s) = n {
                        Some(s.as_str())
                    } else {
                        None
                    }
                })
                .collect()
        },
        str::to_owned,
    );
    let has = |switch: &str| {
        code.split_whitespace()
            .any(|s| s.eq_ignore_ascii_case(switch))
    };
    options.hyperlinks = has(r"\h");
    options.page_numbers = !has(r"\n");
    options.right_align = !has(r"\p");
    if options.page_numbers
        && options.right_align
        && let Some(tab) = rows
            .iter()
            .filter_map(|p| p.child(W, "pPr")?.child(W, "tabs"))
            .flat_map(Element::elements)
            .find(|tab| tab.attr(W, "val") == Some("right"))
    {
        options.leader = match tab.attr(W, "leader") {
            Some("dot") => TabLeader::Dot,
            Some("hyphen") => TabLeader::Hyphen,
            Some("underscore") => TabLeader::Underscore,
            _ => TabLeader::None,
        };
    }
    (saved.is_some() || options != TocOptions::default()).then_some(options)
}
