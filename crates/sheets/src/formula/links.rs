//! A document's anchor named in a formula (LINK-SHEET-002): `'Q3 report'#Revenue summary` as
//! people write and read it, kept in the cell as the IDs of the document and the anchor
//! (`'doc-7'#'anchor-3'`), so that renaming either keeps the formula working and undo puts
//! back what was there.

use std::borrow::Cow;

use super::parse::{Kind, quoted_len, tokenize};

/// A document and an anchor in it, by their IDs: where a formula's link points.
pub(crate) type LinkKey = (String, String);

/// What an anchor's name may hold when written bare after `#`; a name with other characters,
/// or with spaces at either end, is written in quotes.
pub(crate) fn anchor_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '.' | ' ' | '\\' | '?')
}

/// The length of an anchor's name written after `#`: quoted, or bare to the first character
/// that cannot be in it, without the spaces before that.
pub(super) fn anchor_len(text: &str) -> Option<usize> {
    if text.starts_with('\'') {
        return quoted_len(text, '\'');
    }
    if text.starts_with(' ') {
        return None;
    }
    let end = text.find(|c| !anchor_char(c)).unwrap_or(text.len());
    let len = text[..end].trim_end().len();
    (len > 0).then_some(len)
}

fn unquote(text: &str) -> String {
    text[1..text.len() - 1].replace("''", "'")
}

fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "''"))
}

/// The part and the anchor a link as written names: their names, or (as kept) their IDs.
pub(crate) fn link_parts(text: &str) -> Option<(String, String)> {
    let (part, rest) = if text.starts_with('\'') {
        let end = quoted_len(text, '\'')?;
        (unquote(&text[..end]), &text[end..])
    } else {
        let end = text.find('#')?;
        (text[..end].to_owned(), &text[end..])
    };
    let anchor = rest.strip_prefix('#')?;
    let anchor = if anchor.starts_with('\'') && anchor.len() > 1 {
        unquote(anchor)
    } else {
        anchor.to_owned()
    };
    (!part.is_empty() && !anchor.is_empty()).then_some((part, anchor))
}

/// A link as it is kept in a cell: the document's and the anchor's IDs, quoted.
pub(crate) fn stored_link(key: &LinkKey) -> String {
    format!("{}#{}", quote(&key.0), quote(&key.1))
}

/// The text form a link shows in a formula, from the reference's `shown` (`'Q3 report'#Revenue
/// summary`): the document's name as it is there, and the anchor's, quoted when it must be.
pub(crate) fn formula_link(shown: &str) -> Option<String> {
    let part_end = if shown.starts_with('\'') {
        quoted_len(shown, '\'')?
    } else {
        shown.find('#')?
    };
    let part = &shown[..part_end];
    if part.is_empty()
        || !part.starts_with('\'') && !part.chars().all(|c| c.is_alphanumeric() || c == '_')
    {
        return None;
    }
    let anchor = shown[part_end..].strip_prefix('#')?;
    if anchor.is_empty() {
        return None;
    }
    let bare =
        !anchor.starts_with(' ') && !anchor.ends_with(' ') && anchor.chars().all(anchor_char);
    Some(if bare {
        format!("{part}#{anchor}")
    } else {
        format!("{part}#{}", quote(anchor))
    })
}

/// The links a formula's text names, as written (by names or by IDs), in order.
pub(crate) fn written_links(input: &str) -> Vec<LinkKey> {
    link_tokens(input).into_iter().map(|(_, key)| key).collect()
}

/// The links a formula's text names, with their spans, in order.
fn link_tokens(input: &str) -> Vec<(std::ops::Range<usize>, LinkKey)> {
    if !input.starts_with('=') || !input.contains('#') {
        return Vec::new();
    }
    tokenize(input)
        .unwrap_or_default()
        .into_iter()
        .filter(|token| token.kind == Kind::Link)
        .filter_map(|token| {
            let key = link_parts(&input[token.span.clone()])?;
            Some((token.span, key))
        })
        .collect()
}

/// Rewrites the links a formula names, each by `replace`, which gives a link's new text or
/// `None` to leave it as it is.
fn rewrite_links(input: &str, mut replace: impl FnMut(&LinkKey) -> Option<String>) -> Cow<'_, str> {
    let tokens = link_tokens(input);
    if tokens.is_empty() {
        return Cow::Borrowed(input);
    }
    let mut out = String::with_capacity(input.len());
    let mut last = 0;
    let mut changed = false;
    for (span, key) in tokens {
        if let Some(text) = replace(&key) {
            out.push_str(&input[last..span.start]);
            out.push_str(&text);
            last = span.end;
            changed = true;
        }
    }
    if !changed {
        return Cow::Borrowed(input);
    }
    out.push_str(&input[last..]);
    Cow::Owned(out)
}

/// A formula as people read it: each kept link (by IDs) in its text form, with the names as the
/// cache last saw them. `shown` gives a link's `shown`, when the workbook has it.
pub(crate) fn shown_input<'a, 'b>(
    input: &'a str,
    shown: impl Fn(&LinkKey) -> Option<&'b str>,
) -> Cow<'a, str> {
    rewrite_links(input, |key| shown(key).and_then(formula_link))
}

/// A formula as it is kept: each link written by its names (as `shown` has them, without case)
/// rewritten as the IDs it stands for. `known` says whether IDs are a link the workbook has;
/// `named` finds the IDs a link's names stand for.
pub(crate) fn stored_input(
    input: &str,
    known: impl Fn(&LinkKey) -> bool,
    named: impl Fn(&str, &str) -> Option<LinkKey>,
) -> Cow<'_, str> {
    rewrite_links(input, |key| {
        if known(key) {
            return None;
        }
        named(&key.0, &key.1).map(|ids| stored_link(&ids))
    })
}

/// The document's and the anchor's names in a reference's `shown`, for matching what is typed.
pub(crate) fn shown_names(shown: &str) -> Option<(String, String)> {
    let part_end = if shown.starts_with('\'') {
        quoted_len(shown, '\'')?
    } else {
        shown.find('#')?
    };
    let part = &shown[..part_end];
    let part = if part.starts_with('\'') {
        unquote(part)
    } else {
        part.to_owned()
    };
    let anchor = shown[part_end..].strip_prefix('#')?;
    Some((part, anchor.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_links_written_by_names_and_by_ids() {
        assert_eq!(
            link_parts("'Q3 report'#Revenue summary"),
            Some(("Q3 report".into(), "Revenue summary".into()))
        );
        assert_eq!(
            link_parts("'d''1'#'a 1'"),
            Some(("d'1".into(), "a 1".into()))
        );
        assert_eq!(
            link_parts("Notes#Intro"),
            Some(("Notes".into(), "Intro".into()))
        );
        let keys: Vec<LinkKey> = link_tokens("=LEN(Notes#Intro)&'Q3 report'#Revenue summary")
            .into_iter()
            .map(|(_, key)| key)
            .collect();
        assert_eq!(
            keys,
            vec![
                ("Notes".into(), "Intro".into()),
                ("Q3 report".into(), "Revenue summary".into())
            ]
        );
    }

    #[test]
    fn shows_names_quoted_where_they_must_be() {
        assert_eq!(
            formula_link("'Q3 report'#Revenue summary").as_deref(),
            Some("'Q3 report'#Revenue summary")
        );
        assert_eq!(
            formula_link("Notes#Results (2026)").as_deref(),
            Some("Notes#'Results (2026)'")
        );
        let key = ("d-1".to_owned(), "a-1".to_owned());
        let input = format!("={}*2", stored_link(&key));
        assert_eq!(
            shown_input(&input, |k| (k == &key).then_some("Notes#Results (2026)")),
            "=Notes#'Results (2026)'*2"
        );
        assert_eq!(
            stored_input(
                "=Notes#'Results (2026)'*2",
                |_| false,
                |part, anchor| (part.eq_ignore_ascii_case("notes") && anchor == "Results (2026)")
                    .then(|| key.clone())
            ),
            input
        );
    }
}
