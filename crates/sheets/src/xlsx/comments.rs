use super::{Omissions, SpreadsheetElement};
use crate::{CellRef, Op, Workbook};
use std::collections::BTreeMap;
use usual_ooxml::xml::Element;

pub(super) const NS: &str =
    "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";
pub(super) const REL: &str = "http://schemas.microsoft.com/office/2017/10/relationships";
pub(super) fn people(el: &Element) -> BTreeMap<String, String> {
    el.elements()
        .filter(|p| p.is(NS, "person"))
        .filter_map(|p| Some((p.a("id")?.into(), p.a("displayName")?.into())))
        .collect()
}
fn timestamp(text: &str) -> Option<f64> {
    let (date, time) = text.split_once('T')?;
    let mut fields = date.split('-').map(str::parse::<i32>);
    let days = crate::numfmt::serial(
        fields.next()?.ok()?,
        fields.next()?.ok()?,
        fields.next()?.ok()?,
    )? - 25569;
    let mut fields = time.trim_end_matches('Z').split(':');
    let h = fields.next()?.parse::<u8>().ok()?;
    let m = fields.next()?.parse::<u8>().ok()?;
    let sec = fields.next()?.parse::<f64>().ok()?;
    Some(
        f64::from(days) * 86_400_000.
            + f64::from(h) * 3_600_000.
            + f64::from(m) * 60_000.
            + (sec * 1000.).round(),
    )
}
pub(super) fn read(
    book: &mut Workbook,
    sheet: &str,
    root: &Element,
    authors: &BTreeMap<String, String>,
    omitted: &mut Omissions,
) {
    let comments: Vec<_> = root
        .elements()
        .filter(|e| e.is(NS, "threadedComment"))
        .collect();
    let mut resolved = Vec::new();
    let mut ids = BTreeMap::<String, String>::new();
    for reply in [false, true] {
        for e in comments
            .iter()
            .filter(|c| c.a("parentId").is_some() == reply)
        {
            let (Some(at), Some(guid), Some(text)) = (
                e.a("ref").and_then(|r| CellRef::from_a1(r).ok()),
                e.a("id"),
                e.child(NS, "text").map(Element::text),
            ) else {
                omitted.insert("invalid threaded comment".into());
                continue;
            };
            let author = e
                .a("personId")
                .and_then(|id| authors.get(id))
                .cloned()
                .unwrap_or_else(|| "Unknown author".into());
            let id = format!("{sheet}-comment-{}", ids.len() + 1);
            let time = e.a("dT").and_then(timestamp).unwrap_or_default();
            let op = if let Some(parent) = e.a("parentId") {
                let Some(thread) = ids.get(parent).cloned() else {
                    omitted.insert("orphaned comment reply".into());
                    continue;
                };
                ids.insert(guid.to_owned(), thread.clone());
                Op::ReplyComment {
                    thread,
                    id,
                    author,
                    text,
                    at: time,
                }
            } else {
                if e.flag("done") {
                    resolved.push(id.clone());
                }
                ids.insert(guid.to_owned(), id.clone());
                Op::AddComment {
                    sheet: sheet.into(),
                    row: at.row,
                    col: at.col,
                    id,
                    author,
                    text,
                    at: time,
                }
            };
            if book.apply_op(op).is_err() {
                omitted.insert("threaded comment".into());
            }
        }
    }
    for thread in resolved {
        let _ = book.apply_op(Op::ResolveThread {
            thread,
            resolved: true,
        });
    }
}
