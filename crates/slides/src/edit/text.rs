//! Text (SLIDES-TEXT-001 to -006): offsets count the body's plain text in UTF-16 code units,
//! paragraphs joined by one `\n`, a line break and a field one unit each.

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    clippy::many_single_char_names,
    clippy::similar_names,
    clippy::too_many_lines
)]

use super::{Loc, at, at_mut, locate};
use crate::Error;
use crate::api::{ParaSet, RunSet, in_range, size};
use crate::model::Deck;
use crate::ops::BodySet;
use crate::pml::ShapeChoice;
use usual_drawingml::Kept;
use usual_drawingml::text::{
    Autofit, BodyProps, FIELD, FieldElement, LINE_BREAK, NormalAutofit, Paragraph, RunElement,
    RunProps, TextBody, TextRun,
};
use usual_drawingml::xml::{Empty, Text};

/// The most a body holds.
const MAX_UNITS: usize = 100_000;
const MAX_PARAGRAPHS: usize = 10_000;

/// What a text operation names.
enum Target {
    Shape(Loc),
    Notes(usize),
    Cell(Loc, usize, usize),
}

fn target(deck: &mut Deck, name: &str) -> Result<Target, Error> {
    if let Some(slide) = name.strip_suffix(":notes") {
        let i = deck
            .slides
            .iter()
            .position(|s| s.id == slide)
            .ok_or_else(|| Error::not_found("slide", slide))?;
        super::notes::ensure_notes(deck, i)?;
        return Ok(Target::Notes(i));
    }
    let mut parts = name.split(':');
    if let (Some(table), Some(row), Some(col), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    {
        let loc = locate(deck, table)?;
        let (r, c) = super::tables::cell_index(at(deck, &loc), row, col)?;
        return Ok(Target::Cell(loc, r, c));
    }
    let loc = locate(deck, name)?;
    let s = at(deck, &loc);
    match s {
        ShapeChoice::Shape(_) => {}
        ShapeChoice::Alternate(_) | ShapeChoice::Other(_) => return Err(Error::kept(name)),
        _ => return Err(Error::invalid(format!("{name:?} has no text"))),
    }
    if super::shapes::locked(s, "text") {
        return Err(crate::error::locked_against(name, "editing its text"));
    }
    Ok(Target::Shape(loc))
}

fn empty_body() -> TextBody {
    TextBody {
        body_pr: Some(Box::default()),
        lst_style: Some(Box::default()),
        paragraphs: vec![Paragraph::default()],
        ..TextBody::default()
    }
}

fn body<'a>(deck: &'a mut Deck, t: &Target) -> &'a mut TextBody {
    match t {
        Target::Shape(loc) => match at_mut(deck, loc) {
            ShapeChoice::Shape(sp) => sp.tx_body.get_or_insert_with(|| Box::new(empty_body())),
            _ => unreachable!("checked"),
        },
        Target::Notes(i) => super::notes::notes_body(deck, *i),
        Target::Cell(loc, r, c) => {
            let table = super::tables::table_mut(at_mut(deck, loc)).expect("a table");
            table.rows[*r].cells[*c]
                .tx_body
                .get_or_insert_with(|| Box::new(empty_body()))
        }
    }
}

fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

fn run_len(r: &TextRun) -> usize {
    match r {
        TextRun::Run(x) => x.t.as_deref().map_or(0, |t| units(&t.text)),
        TextRun::Break(_) | TextRun::Field(_) => 1,
        TextRun::Other(_) => 0,
    }
}

fn para_len(p: &Paragraph) -> usize {
    p.runs.iter().map(run_len).sum()
}

fn body_len(b: &TextBody) -> usize {
    b.paragraphs.iter().map(para_len).sum::<usize>() + b.paragraphs.len().saturating_sub(1)
}

/// The paragraph and offset in it of a body offset.
fn position(b: &TextBody, at: usize) -> (usize, usize) {
    let mut start = 0;
    for (i, p) in b.paragraphs.iter().enumerate() {
        let len = para_len(p);
        if at <= start + len {
            return (i, at - start);
        }
        start += len + 1;
    }
    let last = b.paragraphs.len().saturating_sub(1);
    (last, b.paragraphs.last().map_or(0, para_len))
}

/// Splits a string at a UTF-16 offset, on a character boundary.
fn split_units(s: &str, at: usize) -> (String, String) {
    let mut n = 0;
    for (i, c) in s.char_indices() {
        if n >= at {
            return (s[..i].to_owned(), s[i..].to_owned());
        }
        n += c.len_utf16();
    }
    (s.to_owned(), String::new())
}

/// Makes a run boundary at an offset in a paragraph; gives the index of the first run after it.
fn split_at(p: &mut Paragraph, at: usize) -> usize {
    let mut start = 0;
    for i in 0..p.runs.len() {
        let len = run_len(&p.runs[i]);
        if at == start {
            return i;
        }
        if at < start + len {
            if let TextRun::Run(r) = &mut p.runs[i] {
                let text = r.t.as_deref().map(|t| t.text.clone()).unwrap_or_default();
                let (a, b) = split_units(&text, at - start);
                let mut second = r.clone();
                r.t = Some(Box::new(Text {
                    text: a,
                    kept: Kept::default(),
                }));
                second.t = Some(Box::new(Text {
                    text: b,
                    kept: Kept::default(),
                }));
                p.runs.insert(i + 1, TextRun::Run(second));
            }
            return i + 1;
        }
        start += len;
    }
    p.runs.len()
}

fn props_of(r: &TextRun) -> Option<&RunProps> {
    match r {
        TextRun::Run(x) => x.r_pr.as_deref(),
        TextRun::Break(x) => x.r_pr.as_deref(),
        TextRun::Field(x) => x.r_pr.as_deref(),
        TextRun::Other(_) => None,
    }
}

fn props_mut(r: &mut TextRun) -> Option<&mut RunProps> {
    match r {
        TextRun::Run(x) => Some(x.r_pr.get_or_insert_with(Box::default)),
        TextRun::Break(x) => Some(x.r_pr.get_or_insert_with(Box::default)),
        TextRun::Field(x) => Some(x.r_pr.get_or_insert_with(Box::default)),
        TextRun::Other(_) => None,
    }
}

/// The properties typed text takes at an offset: of the character before it, else after it,
/// else of the paragraph's end.
fn typing_props(p: &Paragraph, at: usize) -> RunProps {
    let mut start = 0;
    let mut before = None;
    let mut after = None;
    for r in &p.runs {
        let len = run_len(r);
        if len > 0 && start < at {
            before = props_of(r);
        }
        if len > 0 && start >= at && after.is_none() {
            after = props_of(r);
        }
        start += len;
    }
    let mut props = before
        .or(after)
        .or(p.end_para_rpr.as_deref())
        .cloned()
        .unwrap_or_default();
    props.err = None;
    props.dirty = None;
    if props.lang.is_none() {
        props.lang = Some("en-US".into());
    }
    props
}

fn run(text: &str, props: &RunProps) -> TextRun {
    TextRun::Run(RunElement {
        r_pr: Some(Box::new(props.clone())),
        t: Some(Box::new(Text {
            text: text.into(),
            kept: Kept::default(),
        })),
        ..RunElement::default()
    })
}

fn line_runs(line: &str, props: &RunProps) -> Vec<TextRun> {
    let mut out = Vec::new();
    for (i, seg) in line.split(LINE_BREAK).enumerate() {
        if i > 0 {
            out.push(TextRun::Break(usual_drawingml::text::BreakElement {
                r_pr: Some(Box::new(props.clone())),
                ..Default::default()
            }));
        }
        if !seg.is_empty() {
            out.push(run(seg, props));
        }
    }
    out
}

/// Drops empty runs and joins neighbours with the same properties.
fn tidy(p: &mut Paragraph) {
    p.runs.retain(
        |r| !matches!(r, TextRun::Run(x) if x.t.as_deref().is_none_or(|t| t.text.is_empty())),
    );
    let mut out: Vec<TextRun> = Vec::with_capacity(p.runs.len());
    for r in std::mem::take(&mut p.runs) {
        if let (Some(TextRun::Run(prev)), TextRun::Run(cur)) = (out.last_mut(), &r)
            && prev.r_pr == cur.r_pr
            && prev.kept.is_empty()
            && cur.kept.is_empty()
            && prev.t.as_deref().is_some_and(|t| t.kept.is_empty())
            && cur.t.as_deref().is_some_and(|t| t.kept.is_empty())
        {
            let add = cur.t.as_deref().map(|t| t.text.clone()).unwrap_or_default();
            if let Some(t) = prev.t.as_deref_mut() {
                t.text.push_str(&add);
            }
            continue;
        }
        out.push(r);
    }
    p.runs = out;
}

pub(crate) fn length(deck: &mut Deck, name: &str) -> Result<usize, Error> {
    let t = target(deck, name)?;
    Ok(body_len(body(deck, &t)))
}

fn check_range(b: &TextBody, from: usize, to: usize) -> Result<(), Error> {
    let len = body_len(b);
    if from > to || to > len {
        return Err(Error::invalid(format!(
            "{from} to {to} is not a range of 0 to {len}"
        )));
    }
    Ok(())
}

/// Replaces `from..to` with text (insert, delete and replace).
pub(crate) fn replace(
    deck: &mut Deck,
    name: &str,
    from: usize,
    to: usize,
    text: &str,
    properties: Option<&RunSet>,
) -> Result<(), Error> {
    if text.contains(FIELD) {
        return Err(Error::invalid(
            "A field is inserted with insertField, not as text",
        ));
    }
    let t = target(deck, name)?;
    let b = body(deck, &t);
    if b.paragraphs.is_empty() {
        b.paragraphs.push(Paragraph::default());
    }
    check_range(b, from, to)?;
    let (pa, oa) = position(b, from);
    let (pb, ob) = position(b, to);
    let mut props = typing_props(&b.paragraphs[pa], oa);
    if let Some(set) = properties {
        set.apply(&mut props)?;
    }
    // Delete: the start of pa, then the end of pb, joined.
    let mut first = b.paragraphs[pa].clone();
    let cut = split_at(&mut first, oa);
    first.runs.truncate(cut);
    let mut last = b.paragraphs[pb].clone();
    let cut = split_at(&mut last, ob);
    let tail: Vec<TextRun> = last.runs.split_off(cut);
    // Insert, line by line.
    let lines: Vec<&str> = text.split('\n').collect();
    let mut made = Vec::new();
    let mut current = first;
    current
        .end_para_rpr
        .clone_from(&b.paragraphs[pb].end_para_rpr);
    for (i, line) in lines.iter().enumerate() {
        if i > 0 {
            let mut next = Paragraph {
                p_pr: current.p_pr.clone(),
                end_para_rpr: current.end_para_rpr.clone(),
                ..Paragraph::default()
            };
            std::mem::swap(&mut next, &mut current);
            made.push(next);
        }
        current.runs.extend(line_runs(line, &props));
    }
    current.runs.extend(tail);
    // A paragraph begun by the text and still empty types on as the text before it did.
    if lines.len() > 1 && current.runs.is_empty() {
        current.end_para_rpr = Some(Box::new(props.clone()));
    }
    made.push(current);
    for p in &mut made {
        tidy(p);
    }
    b.paragraphs.splice(pa..=pb, made);
    if body_len(b) > MAX_UNITS || b.paragraphs.len() > MAX_PARAGRAPHS {
        return Err(Error::new(
            "too_large",
            "A body holds at most 100,000 code units and 10,000 paragraphs",
        ));
    }
    Ok(())
}

/// Changes the case of a range in place: each character keeps its run, so its formatting. A
/// character whose other case is not one character of the same length stays as it is.
pub(crate) fn change_case(
    deck: &mut Deck,
    name: &str,
    from: usize,
    to: usize,
    case: &str,
) -> Result<(), Error> {
    if !matches!(
        case,
        "sentence" | "lower" | "upper" | "capitalize" | "toggle"
    ) {
        return Err(Error::invalid(format!("{case} is not a case")));
    }
    let t = target(deck, name)?;
    let b = body(deck, &t);
    check_range(b, from, to)?;
    let one = |s: String, c: char| {
        let mut it = s.chars();
        match (it.next(), it.next()) {
            (Some(x), None) if x.len_utf16() == c.len_utf16() => x,
            _ => c,
        }
    };
    let lower = |c: char| one(c.to_lowercase().collect(), c);
    let upper = |c: char| one(c.to_uppercase().collect(), c);
    // Where a sentence or a word starts: at the range's start, after an end mark and space, or
    // after a space.
    let mut sentence_start = true;
    let mut word_start = true;
    let mut start = 0;
    for (pi, p) in b.paragraphs.iter_mut().enumerate() {
        if pi > 0 {
            start += 1;
            sentence_start = true;
            word_start = true;
        }
        let mut ended = false;
        for r in &mut p.runs {
            let len = run_len(r);
            if let TextRun::Run(run) = r {
                if let Some(text) = run.t.as_deref_mut() {
                    let mut at = start;
                    let mut out = String::with_capacity(text.text.len());
                    for c in text.text.chars() {
                        let inside = at >= from && at < to;
                        let mapped = if inside {
                            match case {
                                "upper" => upper(c),
                                "toggle" if c.is_lowercase() => upper(c),
                                "capitalize" if word_start => upper(c),
                                "sentence" if sentence_start && c.is_alphabetic() => upper(c),
                                _ => lower(c),
                            }
                        } else {
                            c
                        };
                        out.push(mapped);
                        if c.is_whitespace() {
                            word_start = true;
                            if ended {
                                sentence_start = true;
                            }
                        } else {
                            word_start = false;
                            if c.is_alphanumeric() {
                                sentence_start = false;
                            }
                            ended = matches!(c, '.' | '!' | '?');
                        }
                        at += c.len_utf16();
                    }
                    text.text = out;
                }
            } else {
                word_start = true;
            }
            start += len;
        }
    }
    Ok(())
}

/// A link field's `DrawingML` type: this prefix, then its reference as JSON (SLIDES-TAB-006).
/// `PowerPoint` keeps a field type it does not know and shows its stored text.
pub const LINK_FIELD: &str = "usual-office-link:";

/// A field's `DrawingML` type for `insertField`'s `field`, and the text it starts with.
fn field_type(field: &str, link: Option<&serde_json::Value>) -> Result<(String, String), Error> {
    let date = field == "datetime"
        || field
            .strip_prefix("datetime")
            .and_then(|n| n.parse::<u8>().ok())
            .is_some_and(|n| (1..=13).contains(&n));
    match (field, link) {
        ("link", Some(link)) if link.is_object() => Ok((
            format!("{LINK_FIELD}{link}"),
            link.get("shown")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_owned(),
        )),
        ("link", _) => Err(Error::invalid("A link field needs its link")),
        (_, Some(_)) => Err(Error::invalid("Only a link field has a link")),
        ("slidenum", None) => Ok(("slidenum".into(), "\u{2039}#\u{203a}".into())),
        (_, None) if date => Ok((field.to_owned(), String::new())),
        _ => Err(Error::invalid(format!("{field:?} is not a field"))),
    }
}

/// A field's id, a GUID as `PowerPoint` writes one, from where it goes.
fn field_id(name: &str, at: usize, count: usize) -> String {
    let h = usual_base::hash::fnv1a64(name.as_bytes());
    let h = usual_base::hash::fnv1a64_extend(h, &at.to_le_bytes());
    let h = usual_base::hash::fnv1a64_extend(h, &count.to_le_bytes());
    format!(
        "{{{:08X}-{:04X}-4{:03X}-8{:03X}-{:012X}}}",
        h >> 32,
        (h >> 16) & 0xffff,
        h & 0xfff,
        (h >> 4) & 0xfff,
        h & 0xffff_ffff_ffff
    )
}

/// `insertField`: a field at an offset, in the formatting typing there takes (SLIDES-TEXT-009).
pub(crate) fn insert_field(
    deck: &mut Deck,
    name: &str,
    at: usize,
    field: &str,
    link: Option<&serde_json::Value>,
    properties: Option<&RunSet>,
) -> Result<(), Error> {
    let (kind, text) = field_type(field, link)?;
    let t = target(deck, name)?;
    let b = body(deck, &t);
    if b.paragraphs.is_empty() {
        b.paragraphs.push(Paragraph::default());
    }
    check_range(b, at, at)?;
    if body_len(b) + 1 > MAX_UNITS {
        return Err(Error::invalid("The text is too long"));
    }
    let fields = b
        .paragraphs
        .iter()
        .flat_map(|p| &p.runs)
        .filter(|r| matches!(r, TextRun::Field(_)))
        .count();
    let (pi, off) = position(b, at);
    let mut props = typing_props(&b.paragraphs[pi], off);
    if let Some(set) = properties {
        set.apply(&mut props)?;
    }
    let p = &mut b.paragraphs[pi];
    let i = split_at(p, off);
    p.runs.insert(
        i,
        TextRun::Field(Box::new(FieldElement {
            id: Some(field_id(name, at, fields)),
            kind: Some(kind),
            r_pr: Some(Box::new(props)),
            t: Some(Box::new(Text {
                text,
                kept: Kept::default(),
            })),
            ..FieldElement::default()
        })),
    );
    tidy(p);
    Ok(())
}

/// `refreshField`: the text a field shows, as its source gives it now (SLIDES-TAB-006).
pub(crate) fn refresh_field(
    deck: &mut Deck,
    name: &str,
    at: usize,
    text: &str,
) -> Result<(), Error> {
    let t = target(deck, name)?;
    let b = body(deck, &t);
    check_range(b, at, at)?;
    let (pi, off) = position(b, at);
    let mut start = 0;
    for r in &mut b.paragraphs[pi].runs {
        if start == off
            && let TextRun::Field(f) = r
        {
            f.t = Some(Box::new(Text {
                text: text.to_owned(),
                kept: Kept::default(),
            }));
            return Ok(());
        }
        start += run_len(r);
        if start > off {
            break;
        }
    }
    Err(Error::invalid(format!("{name:?} has no field at {at}")))
}

/// A body's fields: the offset of each, its `DrawingML` type, and the text it shows.
#[cfg(feature = "views")]
pub(crate) fn fields(b: &TextBody) -> Vec<(usize, String, String)> {
    let mut out = Vec::new();
    let mut start = 0;
    for p in &b.paragraphs {
        for r in &p.runs {
            if let TextRun::Field(f) = r {
                let text = f.t.as_deref().map(|t| t.text.clone()).unwrap_or_default();
                out.push((start, f.kind.clone().unwrap_or_default(), text));
            }
            start += run_len(r);
        }
        start += 1;
    }
    out
}

/// A field's kind as `insertField` names it, and a link field's reference.
#[cfg(feature = "views")]
pub(crate) fn field_kind(kind: &str) -> (String, Option<serde_json::Value>) {
    match kind
        .strip_prefix(LINK_FIELD)
        .and_then(|json| serde_json::from_str::<serde_json::Value>(json).ok())
    {
        Some(link) => ("link".into(), Some(link)),
        None => (kind.to_owned(), None),
    }
}

pub(crate) fn format(
    deck: &mut Deck,
    name: &str,
    from: usize,
    to: usize,
    set: &RunSet,
) -> Result<(), Error> {
    let t = target(deck, name)?;
    let b = body(deck, &t);
    check_range(b, from, to)?;
    // Check the set once on nothing, so a bad value refuses before any change.
    set.apply(&mut RunProps::default())?;
    let mut start = 0;
    for p in &mut b.paragraphs {
        let len = para_len(p);
        let end = start + len;
        let (lo, hi) = (from.max(start), to.min(end));
        if lo < hi {
            let i = split_at(p, lo - start);
            let j = split_at(p, hi - start);
            for r in &mut p.runs[i..j] {
                if let Some(props) = props_mut(r) {
                    set.apply(props)?;
                }
            }
        }
        // The end mark takes it when the range reaches past the paragraph's end, or covers an
        // empty paragraph.
        if (from <= start && to > end)
            || (len == 0 && from <= start && to >= end && from < to)
            || (len == 0 && from == to && from == start)
        {
            set.apply(p.end_para_rpr.get_or_insert_with(Box::default))?;
        }
        tidy(p);
        start = end + 1;
    }
    Ok(())
}

pub(crate) fn format_paragraphs(
    deck: &mut Deck,
    name: &str,
    from: usize,
    to: usize,
    set: &ParaSet,
) -> Result<(), Error> {
    let t = target(deck, name)?;
    let b = body(deck, &t);
    check_range(b, from, to)?;
    let mut start = 0;
    for p in &mut b.paragraphs {
        let end = start + para_len(p);
        if from <= end && to >= start {
            set.apply(p.p_pr.get_or_insert_with(Box::default))?;
        }
        start = end + 1;
    }
    Ok(())
}

/// The anchors' names in operations and views, with their `DrawingML` values.
pub(crate) const ANCHORS: [(&str, &str); 5] = [
    ("top", "t"),
    ("middle", "ctr"),
    ("bottom", "b"),
    ("justified", "just"),
    ("distributed", "dist"),
];
const VERTICAL: [&str; 7] = [
    "horz",
    "vert",
    "vert270",
    "wordArtVert",
    "eaVert",
    "mongolianVert",
    "wordArtVertRtl",
];

pub(crate) fn set_body(deck: &mut Deck, name: &str, set: &BodySet) -> Result<(), Error> {
    let t = target(deck, name)?;
    let b = body(deck, &t);
    let p: &mut BodyProps = b.body_pr.get_or_insert_with(Box::default);
    if let Some(a) = &set.anchor {
        p.anchor = a
            .as_deref()
            .map(|a| {
                ANCHORS
                    .iter()
                    .find(|(k, _)| *k == a)
                    .map(|(_, v)| (*v).to_owned())
                    .ok_or_else(|| Error::invalid(format!("{a:?} is not an anchor")))
            })
            .transpose()?;
    }
    if let Some(c) = set.anchor_center {
        p.anchor_ctr = c;
    }
    if let Some(w) = set.wrap {
        p.wrap = w.map(|w| if w { "square" } else { "none" }.to_owned());
    }
    if let Some(i) = &set.insets {
        match i {
            None => {
                p.l_ins = None;
                p.t_ins = None;
                p.r_ins = None;
                p.b_ins = None;
            }
            Some(i) => {
                for (v, f) in [
                    (i.left, &mut p.l_ins),
                    (i.top, &mut p.t_ins),
                    (i.right, &mut p.r_ins),
                    (i.bottom, &mut p.b_ins),
                ] {
                    if let Some(v) = v {
                        *f = Some(size(v, "An inset")?);
                    }
                }
            }
        }
    }
    if let Some(v) = &set.vertical {
        if let Some(x) = v
            && !VERTICAL.contains(&x.as_str())
        {
            return Err(Error::invalid(format!("{x:?} is not a text direction")));
        }
        p.vert.clone_from(v);
    }
    if let Some(r) = set.rotation {
        p.rot = r
            .map(|r| {
                in_range(r, -360.0, 360.0, "A text rotation").map(|r| (r * 60_000.0).round() as i64)
            })
            .transpose()?;
    }
    if let Some(c) = &set.columns {
        match c {
            None => {
                p.num_col = None;
                p.spc_col = None;
            }
            Some(c) => {
                if !(1..=16).contains(&c.count) {
                    return Err(Error::invalid("A body has 1 to 16 columns"));
                }
                p.num_col = Some(i32::from(c.count));
                p.spc_col = c.spacing.map(|s| size(s, "Column spacing")).transpose()?;
            }
        }
    }
    if let Some(a) = &set.autofit {
        p.autofit = match a {
            None => None,
            Some(serde_json::Value::String(s)) if s == "none" => {
                Some(Box::new(Autofit::None(Empty::default())))
            }
            Some(serde_json::Value::String(s)) if s == "resize" => {
                Some(Box::new(Autofit::Shape(Empty::default())))
            }
            Some(serde_json::Value::Object(o)) if o.contains_key("shrink") => {
                let s = &o["shrink"];
                let frac = |k: &str| -> Result<Option<i64>, Error> {
                    s.get(k)
                        .map(|v| {
                            let f = v
                                .as_f64()
                                .ok_or_else(|| Error::invalid(format!("{k} is a number")))?;
                            in_range(f, 0.0, 1.0, k).map(|f| (f * 100_000.0).round() as i64)
                        })
                        .transpose()
                };
                Some(Box::new(Autofit::Normal(NormalAutofit {
                    font_scale: frac("fontScale")?,
                    ln_spc_reduction: frac("lineSpacingReduction")?,
                    ..NormalAutofit::default()
                })))
            }
            Some(other) => return Err(Error::invalid(format!("{other} is not an autofit"))),
        };
    }
    Ok(())
}

/// `setLink` (SLIDES-TEXT-010): a range's runs get the link, or lose theirs. A URL is an external
/// relationship of the place the text is in; a slide, a relationship to its part.
pub(crate) fn set_link(
    deck: &mut Deck,
    name: &str,
    from: usize,
    to: usize,
    link: Option<&crate::ops::LinkSpec>,
) -> Result<(), Error> {
    use usual_drawingml::props::Hyperlink;
    let t = target(deck, name)?;
    let place = match &t {
        Target::Shape(l) | Target::Cell(l, _, _) => l.place,
        Target::Notes(i) => super::Place::Notes(*i),
    };
    check_range(body(deck, &t), from, to)?;
    let link = match link {
        None => None,
        Some(l) => {
            let tooltip = l.tooltip.clone().filter(|t| !t.is_empty());
            if let Some(url) = l.url.as_deref().filter(|u| !u.trim().is_empty()) {
                let rels = super::rels_mut(deck, place);
                let mut n = rels.len() + 1;
                while rels.iter().any(|r| r.id == format!("rId{n}")) {
                    n += 1;
                }
                let id = format!("rId{n}");
                rels.push(crate::model::Rel {
                    id: id.clone(),
                    kind: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink".into(),
                    target: url.trim().to_owned(),
                    external: true,
                    written: String::new(),
                });
                Some(Hyperlink {
                    id: Some(id),
                    tooltip,
                    ..Hyperlink::default()
                })
            } else if let Some(slide) = &l.slide {
                let path = deck
                    .slides
                    .iter()
                    .find(|s| &s.id == slide)
                    .ok_or_else(|| Error::not_found("slide", slide))?
                    .path
                    .clone();
                let id = crate::model::rel_id(super::rels_mut(deck, place), "slide", &path);
                Some(Hyperlink {
                    id: Some(id),
                    action: Some("ppaction://hlinksldjump".into()),
                    tooltip,
                    ..Hyperlink::default()
                })
            } else if let Some(jump) = &l.jump {
                if !["first", "last", "next", "previous"].contains(&jump.as_str()) {
                    return Err(Error::invalid(format!("{jump:?} is not a jump")));
                }
                Some(Hyperlink {
                    id: Some(String::new()),
                    action: Some(format!("ppaction://hlinkshowjump?jump={jump}slide")),
                    tooltip,
                    ..Hyperlink::default()
                })
            } else {
                return Err(Error::invalid("A link gives a url, a slide or a jump"));
            }
        }
    };
    let b = body(deck, &t);
    let mut start = 0;
    for p in &mut b.paragraphs {
        let len = para_len(p);
        let end = start + len;
        let (lo, hi) = (from.max(start), to.min(end));
        if lo < hi {
            let i = split_at(p, lo - start);
            let j = split_at(p, hi - start);
            for r in &mut p.runs[i..j] {
                if let Some(props) = props_mut(r) {
                    props.hlink_click = link.clone().map(Box::new);
                }
            }
        }
        tidy(p);
        start = end + 1;
    }
    Ok(())
}
