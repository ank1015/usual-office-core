//! Word uses a distinct decimal ID for each revision occurrence. An ignorable attribute
//! carries the engine ID shared by all occurrences of a single review decision.
use super::W;
use crate::ooxml::xml::Element;
use crate::{Doc, Paragraph, Suggestion};

pub(super) const MC: &str = "http://schemas.openxmlformats.org/markup-compatibility/2006";
pub(super) const UO: &str = "urn:usual-office:docx:review";
pub(super) const W14: &str = "http://schemas.microsoft.com/office/word/2010/wordml";
pub(super) const W15: &str = "http://schemas.microsoft.com/office/word/2012/wordml";
pub(super) const COMMENTS_EXTENDED: &str =
    "http://schemas.microsoft.com/office/2011/relationships/commentsExtended";

pub(super) fn breaks(doc: &Doc) -> impl Iterator<Item = (&Paragraph, &Paragraph)> {
    doc.blocks
        .windows(2)
        .filter_map(|pair| Some((pair[0].paragraph()?, pair[1].paragraph()?)))
        .chain(
            doc.lists()
                .flat_map(|(_, list)| list.windows(2).map(|pair| (&pair[0], &pair[1]))),
        )
}

const UNIX_DAY: f64 = 25_569.0;
const DAY_MS: f64 = 86_400_000.0;

pub(super) fn date(ms: f64) -> Option<String> {
    let m = crate::numfmt::date::moment(UNIX_DAY + ms / DAY_MS, 3)?;
    let fraction = if m.sub == 0 {
        String::new()
    } else {
        format!(".{:03}", m.sub)
    };
    Some(format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}{fraction}Z",
        m.year, m.month, m.day, m.hour, m.minute, m.second
    ))
}

fn time(value: &str) -> Option<f64> {
    let (date, clock) = value.split_once('T')?;
    let mut parts = date.split('-');
    let day = crate::numfmt::date::serial(
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
    )?;
    if parts.next().is_some() {
        return None;
    }
    let (clock, offset) = if let Some(at) = clock.find(['-', '+']) {
        let (h, m) = clock[at + 1..].split_once(':')?;
        let (h, m) = (h.parse::<u8>().ok()?, m.parse::<u8>().ok()?);
        if h > 14 || m > 59 || (h == 14 && m != 0) {
            return None;
        }
        let offset = f64::from(h) * 60.0 + f64::from(m);
        (
            &clock[..at],
            if clock.as_bytes()[at] == b'-' {
                -offset
            } else {
                offset
            },
        )
    } else {
        (clock.trim_end_matches('Z'), 0.0)
    };
    let mut parts = clock.split(':');
    let h = parts.next()?.parse::<u8>().ok()?;
    let m = parts.next()?.parse::<u8>().ok()?;
    let s = parts.next()?.parse::<f64>().ok()?;
    if parts.next().is_some() || h > 23 || m > 59 || !(0.0..60.0).contains(&s) {
        return None;
    }
    Some(
        ((f64::from(day) - UNIX_DAY) * DAY_MS
            + (f64::from(h) * 60.0 + f64::from(m) - offset) * 60_000.0
            + s * 1000.0)
            .round()
            .max(0.0),
    )
}

pub(super) fn author(e: &Element) -> &str {
    e.attr(W, "author")
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Unknown")
}
pub(super) fn timestamp(e: &Element) -> f64 {
    e.attr(UO, "time")
        .and_then(|s| s.parse().ok())
        .filter(|n: &f64| n.is_finite() && *n >= 0.0)
        .or_else(|| e.attr(W, "date").and_then(time))
        .unwrap_or(0.0)
}
pub(super) fn id(e: &Element) -> Option<&str> {
    e.attr(UO, "id")
        .filter(|s| crate::objects::is_valid_object_id(s))
        .or_else(|| {
            e.attr(W, "id")
                .filter(|s| crate::objects::is_valid_object_id(s))
        })
}
pub(super) fn suggestion(e: &Element) -> Option<Box<Suggestion>> {
    Some(Box::new(Suggestion {
        id: id(e)?.into(),
        author: author(e).into(),
        time: timestamp(e),
    }))
}

pub(super) fn tracked(base: &crate::Marks, e: &Element, mark: Box<Suggestion>) -> crate::Marks {
    let mut marks = base.clone();
    if e.is(W, "ins") {
        marks.inserted = Some(mark);
    } else {
        marks.deleted = Some(mark);
    }
    marks
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn word_dates_are_utc_instants() {
        assert_eq!(
            time("2024-03-01T00:59:59.123+01:00")
                .and_then(date)
                .as_deref(),
            Some("2024-02-29T23:59:59.123Z")
        );
        assert_eq!(time("2026-01-01T00:00:00Z"), Some(1_767_225_600_000.0));
        assert_eq!(time("2023-02-29T00:00:00Z"), None);
    }
}
