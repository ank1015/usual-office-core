//! Reads for editing text in place (SLIDES-EDIT-007, SLIDES-TEXT-008): the formatting a range of
//! a body shows, worked out through placeholders, masters and the theme, for the ribbon's boxes.

#![allow(clippy::cast_precision_loss, clippy::too_many_lines)]

use crate::Error;
use crate::api::{round2, to_px};
use crate::model::Deck;
use crate::resolve::{ResolvedRun, ResolvedText};
use serde::Serialize;
use usual_drawingml::props::Fill;
use usual_drawingml::text::{Autofit, Bullet, RunProps, SpacingKind};

/// Character formatting of a range: each field is `None` where the range's runs differ.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct RunFormat {
    /// The family drawn, a theme font's worked out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    /// `major` or `minor` when the font is the theme's (`+mj-lt`, `+mn-lt`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub theme_font: Option<String>,
    /// Points.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    /// Points as drawn, when `AutoFit` shrinks the text: what `PowerPoint`'s Font Size box shows,
    /// the size scaled and rounded to whole points (28 at 77.5% shows 22).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub shown_size: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    /// `none` or a `DrawingML` underline style.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub underline: Option<String>,
    /// `none`, `single` or `double`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strike: Option<String>,
    /// A fraction of the size: above 0 superscript, below subscript.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub baseline: Option<f64>,
    /// `none`, `small` or `all`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caps: Option<String>,
    /// Character spacing in points.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spacing: Option<f64>,
    /// `#rrggbbaa`, for a solid fill.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// `#rrggbbaa`, or `none`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlight: Option<String>,
    /// The link (SLIDES-TEXT-010): its address, `slide:<id>` for a slide of the deck, `jump:next`
    /// (`first`, `last`, `previous`) for a jump in the show, or `none`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    /// Its proofing language tag (`en-US`, …), when it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// Spelling isn't checked.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub no_proof: Option<bool>,
}

/// Paragraph formatting of the paragraphs a range touches, `None` where they differ.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct ParaFormat {
    /// `l`, `ctr`, `r`, `just` or `dist`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub align: Option<String>,
    /// 1 to 9.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<u8>,
    /// `none`, `char`, `number` or `picture`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bullet: Option<String>,
    /// A `char` bullet's character.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bullet_char: Option<String>,
    /// A `number` bullet's scheme (`arabicPeriod`, …).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub numbering: Option<String>,
    /// A fraction of single spacing (`lines`) or points (`points`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_spacing: Option<SpacingValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub space_before: Option<SpacingValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub space_after: Option<SpacingValue>,
    /// Pixels.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub margin_left: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub indent: Option<f64>,
    /// Tab stops in pixels from the text's left, of the first paragraph.
    pub tabs: Vec<f64>,
    /// Right to left.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rtl: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct SpacingValue {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lines: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub points: Option<f64>,
}

/// A text body's own box properties, as they show.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct BodyFormat {
    /// `none`, `shrink` or `resize`.
    pub autofit: String,
    /// `top`, `middle`, `bottom`, `justified` or `distributed`, as `setBodyProperties` takes.
    pub anchor: String,
    pub wrap: bool,
    /// `horz`, `vert`, `vert270`, …
    pub vertical: String,
    /// Left, top, right, bottom, in px.
    pub insets: [f64; 4],
    pub columns: i32,
}

/// `deck.textFormat(target, from, to)`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct TextFormat {
    pub run: RunFormat,
    pub paragraph: ParaFormat,
    pub body: BodyFormat,
    /// The body's plain text length.
    pub length: usize,
}

/// Each run's place in the plain text: paragraph, start, end.
fn places(text: &ResolvedText) -> Vec<(usize, usize, usize, &ResolvedRun)> {
    let mut out = Vec::new();
    let mut at = 0;
    for (pi, p) in text.paragraphs.iter().enumerate() {
        for r in &p.runs {
            let units = if r.kind == "run" {
                r.text.encode_utf16().count()
            } else {
                1
            };
            out.push((pi, at, at + units, r));
            at += units;
        }
        at += 1;
    }
    out
}

/// The paragraphs a range touches: their indices.
fn paragraphs_of(text: &ResolvedText, from: usize, to: usize) -> Vec<usize> {
    let mut out = Vec::new();
    let mut at = 0;
    for (pi, p) in text.paragraphs.iter().enumerate() {
        let len: usize = p
            .runs
            .iter()
            .map(|r| {
                if r.kind == "run" {
                    r.text.encode_utf16().count()
                } else {
                    1
                }
            })
            .sum();
        let end = at + len;
        if from <= end && to >= at {
            out.push(pi);
        }
        at = end + 1;
    }
    out
}

fn same<T: PartialEq + Clone>(values: impl IntoIterator<Item = Option<T>>) -> Option<T> {
    let mut it = values.into_iter();
    let first = it.next()??;
    it.all(|v| v.as_ref() == Some(&first)).then_some(first)
}

fn spacing_value(s: Option<&usual_drawingml::text::Spacing>) -> Option<SpacingValue> {
    match s?.value.as_deref()? {
        SpacingKind::Percent(v) => Some(SpacingValue {
            lines: Some(round2(v.val.unwrap_or(100_000) as f64 / 100_000.0)),
            points: None,
        }),
        SpacingKind::Points(v) => Some(SpacingValue {
            lines: None,
            points: Some(round2(v.val.unwrap_or(0) as f64 / 100.0)),
        }),
    }
}

impl Deck {
    /// The formatting a range of an object's text shows (`deck.textFormat`): the runs it covers,
    /// or with `from` equal to `to` the run typing there takes (the one before the caret, or at
    /// a paragraph's start the one after it, or an empty paragraph's end mark), the paragraphs
    /// it touches, and the body's box properties.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing object; `invalid_value` for an object without text or a range
    /// past the text's end.
    pub fn text_format(&self, target: &str, from: usize, to: usize) -> Result<TextFormat, Error> {
        // A slide's notes `<slide>:notes` are its notes page's body.
        let body_id = target.strip_suffix(":notes").and_then(|slide| {
            let notes = self.slide(slide)?.notes.as_ref()?;
            notes
                .xml
                .c_sld
                .as_deref()?
                .sp_tree
                .as_deref()?
                .shapes
                .iter()
                .find(|s| s.placeholder().is_some_and(|p| p.kind() == "body"))
                .map(|s| s.id().to_owned())
        });
        let id = body_id.as_deref().unwrap_or(target);
        let (owner, shape) = self
            .shape(id)
            .ok_or_else(|| Error::not_found("object", target))?;
        let own = self.text(target)?;
        let empty = usual_drawingml::text::TextBody {
            paragraphs: vec![usual_drawingml::text::Paragraph::default()],
            ..Default::default()
        };
        let text = self
            .resolved_body(id, own.unwrap_or(&empty))
            .ok_or_else(|| Error::invalid(format!("{target:?} has no text")))?;
        let length = own.map_or(0, |b| b.plain_text().encode_utf16().count());
        let (from, to) = (from.min(to), from.max(to));
        if to > length {
            return Err(Error::invalid(format!(
                "{to} is past the text's end ({length})"
            )));
        }
        let scope = self.scope(owner);
        let theme = scope.theme.map(|t| &t.xml);
        let runs = places(&text);
        let chosen: Vec<&RunProps> = if from == to {
            let in_para = paragraphs_of(&text, from, from);
            let pi = in_para.last().copied().unwrap_or(0);
            let before = runs
                .iter()
                .find(|(p, s, e, _)| *p == pi && *s < from && from <= *e);
            let after = runs.iter().find(|(p, s, _, _)| *p == pi && *s == from);
            match (before, after) {
                (Some(r), _) | (None, Some(r)) => vec![&r.3.props],
                _ => text
                    .paragraphs
                    .get(pi)
                    .map(|p| &p.end)
                    .into_iter()
                    .collect(),
            }
        } else {
            runs.iter()
                .filter(|(_, s, e, r)| *s < to && *e > from && r.kind != "break")
                .map(|r| &r.3.props)
                .collect()
        };
        let face = |r: &RunProps| {
            let t = r.latin.as_deref().and_then(|f| f.typeface.clone())?;
            Some(theme.map_or(t.clone(), |th| th.font_family(&t).to_owned()))
        };
        let theme_font = |r: &RunProps| {
            let t = r.latin.as_deref().and_then(|f| f.typeface.as_deref())?;
            match t.get(..3) {
                Some("+mj") => Some("major".to_owned()),
                Some("+mn") => Some("minor".to_owned()),
                _ => None,
            }
        };
        let color = |r: &RunProps| match r.fill.as_deref() {
            Some(Fill::Solid(c)) => c.color.as_deref().map(|c| scope.color(c)),
            None => {
                let style = match shape {
                    crate::pml::ShapeChoice::Shape(s) => s.style.as_deref(),
                    _ => None,
                };
                let c = style
                    .and_then(|s| s.font_ref.as_deref())
                    .and_then(|f| f.color.as_deref())
                    .cloned()
                    .unwrap_or_else(|| usual_drawingml::color::Color::scheme("tx1"));
                Some(scope.color(&c))
            }
            _ => None,
        };
        let shrink = match text.body.autofit.as_deref() {
            Some(Autofit::Normal(n)) => n.font_scale.filter(|s| *s < 100_000),
            _ => None,
        };
        let run = RunFormat {
            shown_size: shrink.and_then(|scale| {
                same(chosen.iter().map(|r| {
                    Some(
                        (r.sz.unwrap_or(1800) as f64 * scale as f64 / 1e7)
                            .round()
                            .to_bits(),
                    )
                }))
                .map(f64::from_bits)
            }),
            font: same(chosen.iter().map(|r| face(r))),
            theme_font: same(chosen.iter().map(|r| Some(theme_font(r)))).flatten(),
            size: same(
                chosen
                    .iter()
                    .map(|r| Some(round2(r.sz.unwrap_or(1800) as f64 / 100.0).to_bits())),
            )
            .map(f64::from_bits),
            bold: same(chosen.iter().map(|r| Some(r.b.unwrap_or(false)))),
            italic: same(chosen.iter().map(|r| Some(r.i.unwrap_or(false)))),
            underline: same(
                chosen
                    .iter()
                    .map(|r| Some(r.u.clone().unwrap_or_else(|| "none".into()))),
            ),
            strike: same(chosen.iter().map(|r| {
                Some(match r.strike.as_deref() {
                    Some("sngStrike") => "single".to_owned(),
                    Some("dblStrike") => "double".to_owned(),
                    _ => "none".to_owned(),
                })
            })),
            baseline: same(
                chosen
                    .iter()
                    .map(|r| Some((r.baseline.unwrap_or(0) as f64 / 100_000.0).to_bits())),
            )
            .map(f64::from_bits),
            caps: same(
                chosen
                    .iter()
                    .map(|r| Some(r.cap.clone().unwrap_or_else(|| "none".into()))),
            ),
            spacing: same(
                chosen
                    .iter()
                    .map(|r| Some((r.spc.unwrap_or(0) as f64 / 100.0).to_bits())),
            )
            .map(f64::from_bits),
            color: same(chosen.iter().map(|r| color(r))),
            highlight: same(chosen.iter().map(|r| {
                Some(
                    r.highlight
                        .as_deref()
                        .and_then(|h| h.color.as_deref())
                        .map_or_else(|| "none".to_owned(), |c| scope.color(c)),
                )
            })),
            link: same(chosen.iter().map(|r| {
                let jump = r
                    .hlink_click
                    .as_deref()
                    .and_then(|h| h.action.as_deref())
                    .and_then(|a| a.strip_prefix("ppaction://hlinkshowjump?jump="))
                    .map(|j| j.trim_end_matches("slide"));
                if let Some(j) = jump {
                    return Some(format!("jump:{j}"));
                }
                let rels = crate::insert::owner_rels(&owner);
                let rid = r.hlink_click.as_deref().and_then(|h| h.id.as_deref());
                let rel = rid.and_then(|id| rels?.iter().find(|x| x.id == id));
                Some(match rel {
                    Some(x) if x.external => x.target.clone(),
                    Some(x) => self
                        .slides
                        .iter()
                        .find(|s| s.path == x.target)
                        .map_or_else(|| "none".to_owned(), |s| format!("slide:{}", s.id)),
                    None => "none".to_owned(),
                })
            })),
            language: same(chosen.iter().map(|r| r.lang.clone())),
            no_proof: same(chosen.iter().map(|r| Some(r.no_proof.unwrap_or(false)))),
        };
        let paras: Vec<_> = paragraphs_of(&text, from, to)
            .into_iter()
            .filter_map(|i| text.paragraphs.get(i))
            .collect();
        let bullet_kind = |p: &crate::resolve::ResolvedParagraph| match p.props.bullet.as_deref() {
            Some(Bullet::Char(_)) => "char",
            Some(Bullet::Number(_)) => "number",
            Some(Bullet::Picture(_)) => "picture",
            _ => "none",
        };
        let paragraph = ParaFormat {
            align: same(
                paras
                    .iter()
                    .map(|p| Some(p.props.algn.clone().unwrap_or_else(|| "l".into()))),
            ),
            level: same(paras.iter().map(|p| Some(p.level))),
            bullet: same(paras.iter().map(|p| Some(bullet_kind(p).to_owned()))),
            bullet_char: same(paras.iter().map(|p| match p.props.bullet.as_deref() {
                Some(Bullet::Char(c)) => c.char.clone(),
                _ => None,
            })),
            numbering: same(paras.iter().map(|p| match p.props.bullet.as_deref() {
                Some(Bullet::Number(n)) => n.kind.clone(),
                _ => None,
            })),
            line_spacing: same(
                paras
                    .iter()
                    .map(|p| spacing_value(p.props.ln_spc.as_deref())),
            ),
            space_before: same(
                paras
                    .iter()
                    .map(|p| spacing_value(p.props.spc_bef.as_deref())),
            ),
            space_after: same(
                paras
                    .iter()
                    .map(|p| spacing_value(p.props.spc_aft.as_deref())),
            ),
            margin_left: same(
                paras
                    .iter()
                    .map(|p| Some(to_px(p.props.mar_l.unwrap_or(0)).to_bits())),
            )
            .map(f64::from_bits),
            indent: same(
                paras
                    .iter()
                    .map(|p| Some(to_px(p.props.indent.unwrap_or(0)).to_bits())),
            )
            .map(f64::from_bits),
            tabs: paras
                .first()
                .and_then(|p| p.props.tab_lst.as_deref())
                .map(|t| t.tabs.iter().map(|t| to_px(t.pos.unwrap_or(0))).collect())
                .unwrap_or_default(),
            rtl: same(paras.iter().map(|p| Some(p.props.rtl.unwrap_or(false)))),
        };
        let b = &text.body;
        let ins = |v: Option<i64>, d: i64| to_px(v.unwrap_or(d));
        let body = BodyFormat {
            autofit: match b.autofit.as_deref() {
                Some(Autofit::Normal(_)) => "shrink",
                Some(Autofit::Shape(_)) => "resize",
                _ => "none",
            }
            .to_owned(),
            anchor: crate::edit::text::ANCHORS
                .iter()
                .find(|(_, code)| Some(*code) == b.anchor.as_deref())
                .map_or("top", |(name, _)| name)
                .to_owned(),
            wrap: b.wrap.as_deref() != Some("none"),
            vertical: b.vert.clone().unwrap_or_else(|| "horz".into()),
            insets: [
                ins(b.l_ins, 91_440),
                ins(b.t_ins, 45_720),
                ins(b.r_ins, 91_440),
                ins(b.b_ins, 45_720),
            ],
            columns: b.num_col.unwrap_or(1),
        };
        Ok(TextFormat {
            run,
            paragraph,
            body,
            length,
        })
    }
}
