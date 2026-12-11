//! Laying text out (SLIDES-RENDER-002): the engine breaks lines and places runs; the app's
//! measurer gives the widths.

#![allow(
    clippy::many_single_char_names,
    clippy::too_many_lines,
    clippy::format_push_string,
    clippy::unnecessary_wraps,
    clippy::similar_names
)]

use super::{GlyphRun, Paint, Stroke, TextLine};
use crate::resolve::{ResolvedParagraph, ResolvedText};
use serde::Serialize;
use std::borrow::Borrow;
use std::hash::{Hash, Hasher};
use std::sync::Mutex;
use usual_base::FxHashMap;
use usual_drawingml::text::{Autofit, Bullet, BulletSize, SpacingKind};

/// What a run is drawn with, as the measurer takes it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct Font {
    pub family: String,
    /// In px.
    pub size: f64,
    pub bold: bool,
    pub italic: bool,
    /// Added after each grapheme cluster, in px.
    pub spacing: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
}

/// A run measured.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Measure {
    /// Each grapheme cluster, in order: its length in bytes of the text and its advance in px,
    /// with the font's spacing.
    pub clusters: Vec<(usize, f64)>,
    /// The font's ascent and descent at its size, in px, both positive.
    pub ascent: f64,
    pub descent: f64,
}

/// Measures text for layout. The app gives one (the browser's canvas, as the docs engine's
/// `lineMetrics` does); [`FixedMeasurer`] is a deterministic one for tests and for hosts with
/// no fonts.
pub trait Measurer {
    /// `text`'s grapheme clusters with their advances, and the font's ascent and descent.
    /// For empty text, no clusters and the font's ascent and descent.
    fn measure(&self, text: &str, font: &Font) -> Measure;
}

/// Every cluster as wide as a share of the font size, by character class: no fonts, the same
/// on every machine.
#[derive(Debug, Clone, Copy, Default)]
pub struct FixedMeasurer;

/// Marks that join the cluster before them.
fn joins(c: char) -> bool {
    matches!(c as u32,
        0x0300..=0x036F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE00..=0xFE0F
        | 0xFE20..=0xFE2F | 0x200D | 0xE0100..=0xE01EF | 0x1F3FB..=0x1F3FF)
}

/// Ideographs, kana, Hangul and full-width forms: wide, and a line may break between any two.
pub(crate) fn wide(c: char) -> bool {
    matches!(c as u32,
        0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0x33FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF
        | 0xA000..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFE30..=0xFE4F | 0xFF00..=0xFF60
        | 0xFFE0..=0xFFE6 | 0x20000..=0x3FFFD)
}

impl Measurer for FixedMeasurer {
    fn measure(&self, text: &str, font: &Font) -> Measure {
        let mut clusters: Vec<(usize, f64)> = Vec::new();
        for c in text.chars() {
            if joins(c) && !clusters.is_empty() {
                clusters.last_mut().expect("a cluster").0 += c.len_utf8();
                continue;
            }
            let share = if wide(c) {
                1.0
            } else if c == ' '
                || matches!(
                    c,
                    'i' | 'j' | 'l' | 'I' | '.' | ',' | ':' | ';' | '\'' | '!' | '|'
                )
            {
                0.25
            } else if c.is_uppercase() || matches!(c, 'm' | 'w') {
                0.65
            } else {
                0.5
            };
            let bold = if font.bold { 1.05 } else { 1.0 };
            clusters.push((c.len_utf8(), font.size * share * bold + font.spacing));
        }
        Measure {
            clusters,
            ascent: font.size * 0.8,
            descent: font.size * 0.2,
        }
    }
}

const MAX_MEASURE_CACHE_ENTRIES: usize = 8192;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct MeasureKey {
    text: String,
    family: String,
    size_bits: u64,
    flags: u8,
    spacing_bits: u64,
    language: Option<String>,
}

/// Zero-allocation borrowed lookup trait for [`MeasureKey`].
trait MeasureKeyRef {
    fn key_parts(&self) -> (&str, &str, u64, u8, u64, Option<&str>);
}

impl MeasureKeyRef for MeasureKey {
    fn key_parts(&self) -> (&str, &str, u64, u8, u64, Option<&str>) {
        (
            self.text.as_str(),
            self.family.as_str(),
            self.size_bits,
            self.flags,
            self.spacing_bits,
            self.language.as_deref(),
        )
    }
}

struct BorrowedMeasureKey<'a>(&'a str, &'a str, u64, u8, u64, Option<&'a str>);

impl MeasureKeyRef for BorrowedMeasureKey<'_> {
    fn key_parts(&self) -> (&str, &str, u64, u8, u64, Option<&str>) {
        (self.0, self.1, self.2, self.3, self.4, self.5)
    }
}

impl<'a> Borrow<dyn MeasureKeyRef + 'a> for MeasureKey {
    fn borrow(&self) -> &(dyn MeasureKeyRef + 'a) {
        self
    }
}

impl PartialEq for dyn MeasureKeyRef + '_ {
    fn eq(&self, other: &Self) -> bool {
        self.key_parts() == other.key_parts()
    }
}

impl Eq for dyn MeasureKeyRef + '_ {}

impl Hash for dyn MeasureKeyRef + '_ {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.key_parts().hash(state);
    }
}

/// Persistent run-measurement cache owned by a [`crate::Deck`] across `display_list()` calls.
/// Cleared via [`crate::Deck::clear_measure_cache`] when fonts load or change.
#[derive(Debug, Default)]
pub(crate) struct MeasureCache {
    seen: FxHashMap<MeasureKey, Measure>,
}

impl MeasureCache {
    pub(crate) fn clear(&mut self) {
        self.seen.clear();
    }
}

/// Measures once per run's text and font (SLIDES-RENDER-002), backed by a persistent [`MeasureCache`].
pub(crate) struct Cache<'a> {
    measurer: &'a dyn Measurer,
    store: &'a Mutex<MeasureCache>,
}

impl<'a> Cache<'a> {
    pub(crate) fn new(measurer: &'a dyn Measurer, store: &'a Mutex<MeasureCache>) -> Self {
        Self { measurer, store }
    }

    fn measure(&self, text: &str, font: &Font) -> Measure {
        let size_bits = font.size.to_bits();
        let flags = u8::from(font.bold) | (u8::from(font.italic) << 1);
        let spacing_bits = font.spacing.to_bits();
        let lookup = BorrowedMeasureKey(
            text,
            font.family.as_str(),
            size_bits,
            flags,
            spacing_bits,
            font.language.as_deref(),
        );
        if let Ok(guard) = self.store.lock()
            && let Some(m) = guard.seen.get(&lookup as &dyn MeasureKeyRef)
        {
            return m.clone();
        }
        let m = self.measurer.measure(text, font);
        if let Ok(mut guard) = self.store.lock() {
            if guard.seen.len() >= MAX_MEASURE_CACHE_ENTRIES {
                guard.seen.clear();
            }
            guard.seen.insert(
                MeasureKey {
                    text: text.to_owned(),
                    family: font.family.clone(),
                    size_bits,
                    flags,
                    spacing_bits,
                    language: font.language.clone(),
                },
                m.clone(),
            );
        }
        m
    }
}

/// A run ready to lay out: its text as drawn and what it is drawn with.
#[derive(Debug, Clone)]
pub(crate) struct Piece {
    pub text: String,
    /// Its UTF-16 offsets into the body's plain text.
    pub from: usize,
    pub to: usize,
    pub font: Font,
    pub fill: Option<Paint>,
    pub outline: Option<Stroke>,
    pub underline: Option<String>,
    pub strike: Option<String>,
    pub highlight: Option<String>,
    pub underline_color: Option<String>,
    pub effects: Option<super::EffectsView>,
    /// Up from the baseline, in px.
    pub shift: f64,
    pub line_break: bool,
    /// A picture bullet's asset, drawn before its text (`a:buBlip`).
    pub picture: Option<String>,
}

/// A paragraph ready to lay out.
#[derive(Debug, Clone)]
pub(crate) struct Para {
    pub pieces: Vec<Piece>,
    /// The offset of its first unit in the body's plain text.
    pub start: usize,
    /// What an empty paragraph, or the end of one, is measured with.
    pub end: Font,
    pub margin_left: f64,
    /// `marR`: room kept free on the right.
    pub margin_right: f64,
    pub indent: f64,
    /// `l`, `ctr`, `r`, `just`, `dist`.
    pub align: String,
    /// A fraction of single spacing, or exact px.
    pub line: Spacing,
    pub before: Spacing,
    pub after: Spacing,
    pub bullet: Option<Piece>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Spacing {
    Lines(f64),
    Px(f64),
}

/// The box text is laid out in, in its object's px.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Frame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Lines laid out, and whether they are taller than the box.
pub(crate) struct Laid {
    pub lines: Vec<TextLine>,
    pub overflow: bool,
}

/// One cluster on a line.
#[derive(Debug, Clone, Copy)]
struct Atom {
    piece: usize,
    /// Byte range in the piece's text.
    start: usize,
    end: usize,
    advance: f64,
    space: bool,
    /// A line may break after it.
    breaks: bool,
}

fn utf16(s: &str) -> usize {
    s.encode_utf16().count()
}

fn atoms(cache: &Cache<'_>, p: &Para) -> (Vec<Atom>, Vec<Measure>) {
    let mut out = Vec::new();
    let mut measures = Vec::new();
    for (i, piece) in p.pieces.iter().enumerate() {
        let m = cache.measure(if piece.line_break { "" } else { &piece.text }, &piece.font);
        if piece.line_break {
            out.push(Atom {
                piece: i,
                start: 0,
                end: 0,
                advance: 0.0,
                space: false,
                breaks: true,
            });
        } else {
            let mut at = 0;
            for &(len, advance) in &m.clusters {
                let text = &piece.text[at..(at + len).min(piece.text.len())];
                let first = text.chars().next().unwrap_or(' ');
                out.push(Atom {
                    piece: i,
                    start: at,
                    end: at + len,
                    advance,
                    space: first.is_whitespace(),
                    breaks: matches!(first, '-' | '\u{2010}' | '\u{2013}' | '/') || wide(first),
                });
                at += len;
            }
        }
        measures.push(m);
    }
    // After a run of spaces, and before a wide character.
    for i in 0..out.len() {
        let next = out.get(i + 1).copied();
        if out[i].space && next.is_some_and(|n| !n.space) {
            out[i].breaks = true;
        }
        if let Some(n) = next {
            let first = p.pieces[n.piece].text[n.start..]
                .chars()
                .next()
                .unwrap_or(' ');
            if wide(first) {
                out[i].breaks = true;
            }
        }
        if out[i].space && next.is_some_and(|n| n.space) {
            out[i].breaks = false;
        }
    }
    (out, measures)
}

/// Splits atoms into lines no wider than `width` after the first line's `first` and the
/// others' `rest`.
fn break_lines(p: &Para, atoms: &[Atom], first: f64, rest: f64) -> Vec<(usize, usize)> {
    let mut lines = Vec::new();
    let mut start = 0;
    while start < atoms.len() {
        let avail = if lines.is_empty() { first } else { rest };
        let mut width = 0.0;
        let mut last_break: Option<usize> = None;
        let mut end = start;
        let mut forced = false;
        while end < atoms.len() {
            let a = atoms[end];
            if p.pieces[a.piece].line_break {
                end += 1;
                forced = true;
                break;
            }
            width += a.advance;
            if !a.space && width > avail + 1e-6 && end > start {
                break;
            }
            if a.breaks {
                last_break = Some(end);
            }
            end += 1;
        }
        if !forced && end < atoms.len() {
            // Break after the last chance, or where it overflowed.
            if let Some(b) = last_break {
                end = b + 1;
            }
        }
        lines.push((start, end));
        start = end;
    }
    if lines.is_empty() || atoms.last().is_some_and(|a| p.pieces[a.piece].line_break) {
        lines.push((atoms.len(), atoms.len()));
    }
    lines
}

/// Lays out paragraphs in a frame (SLIDES-RENDER-002). `columns` and `gap` split it into
/// columns; `wrap` false keeps each line whole; `anchor` is `t`, `ctr`, `b`, `just` or `dist`
/// (both drawn at the bottom, as `PowerPoint` draws them: 05-text slide 10); `centred`
/// (`anchorCtr`) centres the block of lines across the frame, each line kept where its
/// alignment put it in the block.
#[allow(clippy::too_many_arguments, clippy::too_many_lines)]
pub(crate) fn lay_out(
    cache: &Cache<'_>,
    paras: &[Para],
    frame: Frame,
    wrap: bool,
    anchor: &str,
    centred: bool,
    columns: usize,
    gap: f64,
    line_scale: f64,
) -> Laid {
    let columns = columns.max(1);
    let col_width = ((frame.width - gap * (columns - 1) as f64) / columns as f64).max(1.0);
    let mut lines: Vec<TextLine> = Vec::new();
    let mut y = 0.0;
    for (pi, p) in paras.iter().enumerate() {
        let (atoms, _) = atoms(cache, p);
        let bullet_m = p.bullet.as_ref().map(|b| cache.measure(&b.text, &b.font));
        let bullet_w: f64 = bullet_m
            .as_ref()
            .map_or(0.0, |m| m.clusters.iter().map(|c| c.1).sum::<f64>())
            + p.bullet
                .as_ref()
                .filter(|b| b.picture.is_some())
                .map_or(0.0, |b| picture_side(b.font.size));
        let bullet_x = p.margin_left + p.indent;
        let first_x = if p.bullet.is_some() && !p.pieces.is_empty() {
            if p.indent < 0.0 {
                p.margin_left.max(bullet_x + bullet_w)
            } else {
                bullet_x + bullet_w
            }
        } else {
            bullet_x
        };
        let wide = if wrap {
            (col_width - p.margin_right).max(1.0)
        } else {
            f64::INFINITY
        };
        let spans = break_lines(p, &atoms, wide - first_x, wide - p.margin_left);
        // PowerPoint's single line is 1.2 em of the line's largest font, whatever the font's own
        // ascent and descent, with the baseline 0.9 em down: its pictures of Calibri, Arial,
        // Times New Roman and Courier New text in the corpus (05-text) all space lines so.
        let single = |asc: f64, desc: f64| asc + desc;
        let first_size = p.pieces.first().map_or(p.end.size, |x| x.font.size);
        let space = |s: Spacing| match s {
            Spacing::Lines(f) => f * first_size * 1.2,
            Spacing::Px(px) => px,
        };
        if pi > 0 {
            y += space(p.before);
        }
        let count = spans.len();
        // The offset where a line starts: a cluster's, a field's, or after the line before.
        let unit = |a: &Atom, end: bool| {
            let piece = &p.pieces[a.piece];
            if piece.to - piece.from == utf16(&piece.text) {
                piece.from + utf16(&piece.text[..if end { a.end } else { a.start }])
            } else if end {
                piece.to
            } else {
                piece.from
            }
        };
        let mut next_from = p.start;
        for (li, (s, e)) in spans.into_iter().enumerate() {
            let on = &atoms[s..e];
            let line_from = on.first().map_or(next_from, |a| unit(a, false));
            let line_to = on
                .iter()
                .rev()
                .find(|a| !p.pieces[a.piece].line_break)
                .map_or(line_from, |a| unit(a, true));
            next_from = on.last().map_or(line_from, |a| unit(a, true));
            let (mut asc, mut desc) = (0.0f64, 0.0f64);
            for a in on {
                let size = p.pieces[a.piece].font.size;
                asc = asc.max(size * 0.9);
                desc = desc.max(size * 0.3);
            }
            if on.iter().all(|a| p.pieces[a.piece].line_break) {
                asc = asc.max(p.end.size * 0.9);
                desc = desc.max(p.end.size * 0.3);
            }
            let height = match p.line {
                Spacing::Lines(f) => single(asc, desc) * f * line_scale,
                Spacing::Px(px) => px,
            };
            let x0 = if li == 0 { first_x } else { p.margin_left };
            // Trailing spaces hang past the edge.
            let visible = on
                .iter()
                .rposition(|a| !a.space && !p.pieces[a.piece].line_break)
                .map_or(0, |i| i + 1);
            let width: f64 = on[..visible].iter().map(|a| a.advance).sum();
            // Without wrapping, a line is placed in the box and may stick out of both sides.
            let room = if wrap {
                (wide - x0 - width).max(0.0)
            } else {
                col_width - p.margin_right - x0 - width
            };
            let last = li + 1 == count;
            let justify = wrap && ((p.align == "just" && !last) || p.align == "dist");
            let offset = match p.align.as_str() {
                "ctr" => room / 2.0,
                "r" => room,
                _ => 0.0,
            };
            let gaps = if justify && room.is_finite() {
                on[..visible]
                    .windows(2)
                    .filter(|w| w[0].space && !w[1].space)
                    .count()
            } else {
                0
            };
            let per_gap = if gaps > 0 { room / gaps as f64 } else { 0.0 };
            // Runs: whole pieces, split at word gaps when justified.
            let mut runs: Vec<GlyphRun> = Vec::new();
            let mut x = x0 + offset;
            let mut i = 0;
            while i < visible {
                let a = on[i];
                let mut j = i + 1;
                while j < visible
                    && on[j].piece == a.piece
                    && !(gaps > 0 && on[j - 1].space && !on[j].space)
                {
                    j += 1;
                }
                let piece = &p.pieces[a.piece];
                let text = &piece.text[a.start..on[j - 1].end];
                let before = utf16(&piece.text[..a.start]);
                let w: f64 = on[i..j].iter().map(|a| a.advance).sum();
                let (from, to) = if piece.to - piece.from == utf16(&piece.text) {
                    (piece.from + before, piece.from + before + utf16(text))
                } else {
                    // A field: one unit for all its text.
                    (piece.from, piece.to)
                };
                runs.push(run_of(piece, text.to_owned(), from, to, x, w));
                x += w;
                if j < visible && gaps > 0 && on[j - 1].space && !on[j].space {
                    x += per_gap;
                }
                i = j;
            }
            let bullet = (li == 0 && !p.pieces.is_empty())
                .then_some(())
                .and(p.bullet.as_ref())
                .map(|b| {
                    run_of(
                        b,
                        b.text.clone(),
                        0,
                        0,
                        bullet_x + offset.min(0.0).max(-bullet_x),
                        bullet_w,
                    )
                });
            lines.push(TextLine {
                from: line_from,
                to: line_to,
                x: x0 + offset,
                y,
                width,
                height,
                baseline: y + height - desc,
                runs,
                bullet,
            });
            y += height;
        }
        if pi + 1 < paras.len() {
            y += space(p.after);
        }
    }
    // Columns: lines past a column's height go on to the next.
    let mut column = 0;
    let mut shift = 0.0;
    if columns > 1 {
        for l in &mut lines {
            if l.y + l.height - shift > frame.height + 1e-6
                && column + 1 < columns
                && l.y - shift > 0.0
            {
                column += 1;
                shift = l.y;
            }
            l.y -= shift;
            l.baseline -= shift;
            let dx = column as f64 * (col_width + gap);
            l.x += dx;
            for r in &mut l.runs {
                r.x += dx;
            }
            if let Some(b) = &mut l.bullet {
                b.x += dx;
            }
        }
    }
    let used = lines.iter().map(|l| l.y + l.height).fold(0.0, f64::max);
    let overflow = used > frame.height + 0.5;
    let dy = match anchor {
        "ctr" => (frame.height - used) / 2.0,
        "b" | "just" | "dist" => frame.height - used,
        _ => 0.0,
    };
    let dx = if centred && columns == 1 && !lines.is_empty() {
        let left = lines
            .iter()
            .map(|l| l.bullet.as_ref().map_or(l.x, |b| b.x.min(l.x)))
            .fold(f64::INFINITY, f64::min);
        let right = lines
            .iter()
            .map(|l| l.x + l.width)
            .fold(f64::NEG_INFINITY, f64::max);
        (frame.width - (right - left)) / 2.0 - left
    } else {
        0.0
    };
    for l in &mut lines {
        l.y += frame.y + dy;
        l.baseline += frame.y + dy;
        l.x += frame.x + dx;
        for r in &mut l.runs {
            r.x += frame.x + dx;
        }
        if let Some(b) = &mut l.bullet {
            b.x += frame.x + dx;
        }
    }
    Laid { lines, overflow }
}

fn run_of(piece: &Piece, text: String, from: usize, to: usize, x: f64, width: f64) -> GlyphRun {
    GlyphRun {
        text,
        from,
        to,
        x,
        width,
        font: piece.font.clone(),
        fill: piece.fill.clone(),
        outline: piece.outline.clone(),
        underline: piece.underline.clone(),
        strike: piece.strike.clone(),
        highlight: piece.highlight.clone(),
        underline_color: piece.underline_color.clone(),
        effects: piece.effects.clone(),
        shift: piece.shift,
        picture: piece.picture.clone(),
    }
}

/// A picture bullet's side for its text size: `PowerPoint` draws one 0.55 em square, standing on
/// the baseline (its render of 05-text slide 7).
pub(crate) fn picture_side(size: f64) -> f64 {
    size * 0.55
}

/// What a paragraph's bullet shows.
pub(crate) enum Shown<'a> {
    Text(String),
    Picture(&'a usual_drawingml::props::Blip),
}

/// A body's `AutoFit` scales: the font scale and the line spacing's.
pub(crate) fn autofit(text: &ResolvedText) -> (f64, f64, bool) {
    match text.body.autofit.as_deref() {
        Some(Autofit::Normal(n)) => (
            n.font_scale.map_or(1.0, |s| s as f64 / 100_000.0),
            1.0 - n.ln_spc_reduction.map_or(0.0, |s| s as f64 / 100_000.0),
            true,
        ),
        Some(Autofit::Shape(_)) => (1.0, 1.0, true),
        _ => (1.0, 1.0, false),
    }
}

pub(crate) fn spacing(
    s: Option<&usual_drawingml::text::Spacing>,
    default: Spacing,
    scale: f64,
) -> Spacing {
    match s.and_then(|s| s.value.as_deref()) {
        Some(SpacingKind::Percent(v)) => {
            Spacing::Lines(v.val.unwrap_or(100_000) as f64 / 100_000.0)
        }
        Some(SpacingKind::Points(v)) => {
            Spacing::Px(v.val.unwrap_or(0) as f64 / 100.0 * 4.0 / 3.0 * scale)
        }
        None => default,
    }
}

/// What a paragraph's bullet shows, counting numbered paragraphs as SLIDES-TEXT-005 says.
pub(crate) struct Numbering {
    counters: [Option<(String, i64)>; 9],
}

impl Numbering {
    pub(crate) fn new() -> Self {
        Self {
            counters: Default::default(),
        }
    }

    /// The bullet's text or picture, or `None` for none.
    pub(crate) fn next<'a>(&mut self, p: &'a ResolvedParagraph, empty: bool) -> Option<Shown<'a>> {
        let level = usize::from(p.level.clamp(1, 9)) - 1;
        for c in &mut self.counters[level + 1..] {
            *c = None;
        }
        if empty {
            return None;
        }
        match p.props.bullet.as_deref() {
            Some(Bullet::Char(c)) => {
                self.counters[level] = None;
                c.char.clone().map(Shown::Text)
            }
            Some(Bullet::Picture(b)) => {
                self.counters[level] = None;
                b.blip.as_deref().map(Shown::Picture)
            }
            Some(Bullet::Number(n)) => {
                let scheme = n.kind.clone().unwrap_or_else(|| "arabicPeriod".into());
                let start = i64::from(n.start_at.unwrap_or(1));
                let k = match &self.counters[level] {
                    Some((s, k)) if *s == scheme => k + 1,
                    _ => start,
                };
                self.counters[level] = Some((scheme.clone(), k));
                Some(Shown::Text(number(&scheme, k)))
            }
            _ => {
                self.counters[level] = None;
                None
            }
        }
    }
}

/// A bullet's size as a share of its paragraph's first run.
pub(crate) fn bullet_scale(p: &ResolvedParagraph) -> Option<f64> {
    match p.props.bu_size.as_deref() {
        Some(BulletSize::Percent(v)) => v.val.map(|v| v as f64 / 100_000.0),
        _ => None,
    }
}

fn roman(mut n: i64) -> String {
    let mut out = String::new();
    for (v, s) in [
        (1000, "m"),
        (900, "cm"),
        (500, "d"),
        (400, "cd"),
        (100, "c"),
        (90, "xc"),
        (50, "l"),
        (40, "xl"),
        (10, "x"),
        (9, "ix"),
        (5, "v"),
        (4, "iv"),
        (1, "i"),
    ] {
        while n >= v {
            out.push_str(s);
            n -= v;
        }
    }
    out
}

fn alpha(n: i64) -> String {
    // a … z, then aa … zz, as PowerPoint counts.
    let n = n.max(1) - 1;
    let letter = char::from(b'a' + u8::try_from(n % 26).unwrap_or(0));
    std::iter::repeat_n(letter, usize::try_from(n / 26 + 1).unwrap_or(1)).collect()
}

/// A number in a numbering scheme (`arabicPeriod`, `romanUcParenR`, `alphaLcParenBoth`, …).
pub(crate) fn number(scheme: &str, n: i64) -> String {
    let (body, wrap): (&str, fn(String) -> String) =
        if let Some(b) = scheme.strip_suffix("ParenBoth") {
            (b, |s| format!("({s})"))
        } else if let Some(b) = scheme.strip_suffix("ParenR") {
            (b, |s| format!("{s})"))
        } else if let Some(b) = scheme.strip_suffix("Period") {
            (b, |s| format!("{s}."))
        } else if let Some(b) = scheme.strip_suffix("Minus") {
            (b, |s| format!("- {s} -"))
        } else {
            (scheme.strip_suffix("Plain").unwrap_or(scheme), |s| s)
        };
    let digits = if body.starts_with("alphaLc") {
        alpha(n)
    } else if body.starts_with("alphaUc") {
        alpha(n).to_uppercase()
    } else if body.starts_with("romanLc") {
        roman(n)
    } else if body.starts_with("romanUc") {
        roman(n).to_uppercase()
    } else if body.starts_with("circleNum") && (1..=20).contains(&n) {
        char::from_u32(0x2460 + u32::try_from(n - 1).unwrap_or(0))
            .map(String::from)
            .unwrap_or_default()
    } else {
        n.to_string()
    };
    wrap(digits)
}

/// The civil date and time of a time in ms since 1970, UTC.
fn civil(ms: i64) -> (i64, i64, i64, i64, i64, i64, i64) {
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = usual_base::date::civil_from_days_i64(days);
    let weekday = (days + 4).rem_euclid(7);
    (y, m, d, rem / 3600, rem / 60 % 60, rem % 60, weekday)
}

const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];
const DAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

/// A date field's text in US English, `PowerPoint`'s 13 formats (SLIDES-MODEL-013).
pub(crate) fn date(kind: &str, ms: i64) -> String {
    let (y, m, d, h, min, s, wd) = civil(ms);
    let month = MONTHS[usize::try_from(m - 1).unwrap_or(0)];
    let h12 = if h % 12 == 0 { 12 } else { h % 12 };
    let ampm = if h < 12 { "AM" } else { "PM" };
    match kind {
        "datetime2" => format!(
            "{}, {month} {d}, {y}",
            DAYS[usize::try_from(wd).unwrap_or(0)]
        ),
        "datetime3" => format!("{d} {month} {y}"),
        "datetime4" => format!("{month} {d}, {y}"),
        "datetime5" => format!("{d}-{}-{:02}", &month[..3], y % 100),
        "datetime6" => format!("{month} {:02}", y % 100),
        "datetime7" => format!("{}-{:02}", &month[..3], y % 100),
        "datetime8" => format!("{m}/{d}/{y} {h12}:{min:02} {ampm}"),
        "datetime9" => format!("{m}/{d}/{y} {h12}:{min:02}:{s:02} {ampm}"),
        "datetime10" => format!("{h}:{min:02}"),
        "datetime11" => format!("{h}:{min:02}:{s:02}"),
        "datetime12" => format!("{h12}:{min:02} {ampm}"),
        "datetime13" => format!("{h12}:{min:02}:{s:02} {ampm}"),
        _ => format!("{m}/{d}/{y}"),
    }
}
