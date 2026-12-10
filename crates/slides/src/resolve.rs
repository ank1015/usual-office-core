//! Inheritance (SLIDES-MODEL-008, SLIDES-TEXT-012, SLIDES-THEME-003): what an object shows, from
//! the object, its layout's and master's placeholders, the master's text styles, the theme and
//! the deck's defaults; and a slide resolved whole, for the display list.

use crate::model::{Deck, Owner, Theme, walk};
use crate::pml::{Background, ColorMap, ShapeChoice, TextStyles};
use serde::Serialize;
use usual_drawingml::color::{Color, ColorContext, Rgba};
use usual_drawingml::geometry::Geometry;
use usual_drawingml::props::{Effects, Fill, Line, ShapeStyle, StyleRef, Transform};
use usual_drawingml::text::{BodyProps, ListStyle, ParaProps, RunProps, TextBody, TextRun};

/// Colours as an owner shows them: its theme, through its colour map.
#[derive(Debug, Clone, Copy)]
pub struct Scope<'a> {
    pub theme: Option<&'a Theme>,
    pub map: &'a ColorMap,
    /// What `phClr` stands for: the colour of the style reference being drawn.
    pub placeholder: Option<Rgba>,
}

static DEFAULT_MAP: std::sync::LazyLock<ColorMap> = std::sync::LazyLock::new(ColorMap::default);

impl ColorContext for Scope<'_> {
    fn scheme(&self, name: &str) -> Option<Rgba> {
        let colors = self.theme?.xml.colors()?;
        colors.get(self.map.map(name))
    }
    fn placeholder(&self) -> Option<Rgba> {
        self.placeholder
    }
}

impl Scope<'_> {
    /// A colour worked out, as `#rrggbbaa`.
    pub fn color(&self, color: &Color) -> String {
        color.resolve(self).to_hex()
    }

    /// The same scope with `phClr` standing for a style reference's colour.
    #[must_use]
    pub fn with_placeholder(&self, color: Option<&Color>) -> Self {
        let mut s = *self;
        s.placeholder = color.map(|c| c.resolve(self));
        s
    }
}

/// A fill, line or effect taken from a theme's style lists through a style reference, with the
/// reference's colour for `phClr`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Styled<T> {
    pub value: T,
    /// Where it comes from: `own`, a layout or master object id, `theme` or `default`.
    pub from: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placeholder_color: Option<Color>,
}

/// A slide, layout or master's background.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedBackground {
    /// The slide, layout or master whose background it is.
    pub from: String,
    pub fill: Option<Fill>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placeholder_color: Option<Color>,
}

/// A run with every property worked out.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedRun {
    pub text: String,
    /// `run`, `break` or a field's type (`slidenum`, `datetime1`, …).
    pub kind: String,
    pub props: RunProps,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedParagraph {
    pub level: u8,
    /// Its paragraph properties (without `defRPr`).
    pub props: ParaProps,
    pub runs: Vec<ResolvedRun>,
    /// The end mark's character properties, which give an empty paragraph its height.
    pub end: RunProps,
    /// The part its bullet is set in, for a picture bullet's relationships: `own` (the
    /// object's), a placeholder's id, or a master's (`master:<id>:…`), `theme` or `deck`.
    #[serde(skip)]
    pub bullet_from: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedText {
    pub body: BodyProps,
    pub paragraphs: Vec<ResolvedParagraph>,
}

/// An object with what it shows worked out.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedShape {
    pub id: String,
    /// The slide, layout or master it is on.
    pub owner: String,
    /// `shape`, `group`, `frame`, `connector`, `picture`, `contentPart` or `other`.
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
    pub transform: Option<Transform>,
    pub geometry: Option<Geometry>,
    pub fill: Option<Styled<Fill>>,
    pub line: Option<Styled<Line>>,
    pub effects: Option<Styled<Effects>>,
    pub text: Option<ResolvedText>,
    pub children: Vec<ResolvedShape>,
}

/// A slide as it shows: its background and colours, then the master's objects, the layout's,
/// and its own, back to front.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedSlide {
    pub id: String,
    pub theme: Option<String>,
    pub color_map: ColorMap,
    pub background: Option<ResolvedBackground>,
    pub shapes: Vec<ResolvedShape>,
}

/// Which of the master's text styles text takes (SLIDES-MODEL-008).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum StyleKind {
    Title,
    Body,
    Other,
}

impl StyleKind {
    fn of(shape: &ShapeChoice) -> Self {
        match shape.placeholder().map(crate::pml::Placeholder::kind) {
            Some("title" | "ctrTitle") => Self::Title,
            Some("dt" | "ftr" | "sldNum") | None => Self::Other,
            Some(_) => Self::Body,
        }
    }
    fn name(self) -> &'static str {
        match self {
            Self::Title => "title",
            Self::Body => "body",
            Self::Other => "other",
        }
    }
}

fn is_title(kind: &str) -> bool {
    kind == "title" || kind == "ctrTitle"
}

fn placeholders(shapes: &[ShapeChoice]) -> Vec<&ShapeChoice> {
    let mut out = Vec::new();
    walk(shapes, &mut |s| {
        if s.placeholder().is_some() {
            out.push(s);
        }
    });
    out
}

/// A slide's placeholder's on its layout: by index, or by type for the title (SLIDES-MODEL-007).
fn on_layout<'a>(shape: &ShapeChoice, layout: &'a [ShapeChoice]) -> Option<&'a ShapeChoice> {
    let ph = shape.placeholder()?;
    let candidates = placeholders(layout);
    let kind = ph.kind();
    if is_title(kind)
        && let Some(t) = candidates
            .iter()
            .find(|c| c.placeholder().is_some_and(|p| is_title(p.kind())))
    {
        return Some(t);
    }
    if let Some(idx) = ph.idx
        && let Some(c) = candidates
            .iter()
            .find(|c| c.placeholder().is_some_and(|p| p.idx == Some(idx)))
    {
        return Some(c);
    }
    candidates
        .into_iter()
        .find(|c| c.placeholder().is_some_and(|p| p.kind() == kind))
}

/// A layout's placeholder's on its master: `title` for titles; dates, footers, slide numbers
/// and headers themselves; `body` for the rest.
fn on_master<'a>(shape: &ShapeChoice, master: &'a [ShapeChoice]) -> Option<&'a ShapeChoice> {
    let kind = shape.placeholder()?.kind();
    let want = match kind {
        k if is_title(k) => "title",
        k @ ("dt" | "ftr" | "sldNum" | "hdr" | "sldImg") => k,
        _ => "body",
    };
    placeholders(master)
        .into_iter()
        .find(|c| c.placeholder().is_some_and(|p| p.kind() == want))
}

fn style_of(shape: &ShapeChoice) -> Option<&ShapeStyle> {
    match shape {
        ShapeChoice::Shape(s) => s.style.as_deref(),
        ShapeChoice::Picture(s) => s.style.as_deref(),
        ShapeChoice::Connector(s) => s.style.as_deref(),
        ShapeChoice::Alternate(a) => a.chosen().iter().find_map(style_of),
        _ => None,
    }
}

pub(crate) fn kind_name(shape: &ShapeChoice) -> &'static str {
    match shape {
        ShapeChoice::Shape(_) => "shape",
        ShapeChoice::Group(_) => "group",
        ShapeChoice::Frame(_) => "frame",
        ShapeChoice::Connector(_) => "connector",
        ShapeChoice::Picture(_) => "picture",
        ShapeChoice::ContentPart(_) => "contentPart",
        ShapeChoice::Alternate(a) => a.chosen().first().map_or("other", kind_name),
        ShapeChoice::Other(_) => "other",
    }
}

/// What an owner inherits from: its theme, colour map, the placeholders behind it and the text
/// styles it takes.
struct Chain<'a> {
    owner_id: String,
    theme: Option<&'a Theme>,
    map: &'a ColorMap,
    /// The layout's objects, then the master's, as far as the owner has them.
    behind: Vec<(String, &'a [ShapeChoice])>,
    master_id: Option<&'a str>,
    styles: Option<&'a TextStyles>,
    notes_style: Option<&'a ListStyle>,
    backgrounds: Vec<(String, Option<&'a Background>)>,
}

impl Deck {
    fn chain<'a>(&'a self, owner: Owner<'a>) -> Chain<'a> {
        let bg = |c: Option<&'a crate::pml::CommonSlideData>| c.and_then(|c| c.bg.as_deref());
        let master_map =
            |m: &'a crate::model::Master| m.xml.clr_map.as_deref().unwrap_or(&DEFAULT_MAP);
        let over = |o: Option<&'a crate::pml::ColorMapOverride>| o.and_then(|o| o.over.as_deref());
        match owner {
            Owner::Master(m) => Chain {
                owner_id: m.id.clone(),
                theme: self.theme(&m.theme),
                map: master_map(m),
                behind: Vec::new(),
                master_id: Some(&m.id),
                styles: m.xml.tx_styles.as_deref(),
                notes_style: None,
                backgrounds: vec![(m.id.clone(), bg(m.xml.c_sld.as_deref()))],
            },
            Owner::Layout(m, l) => Chain {
                owner_id: l.id.clone(),
                theme: self.theme(&m.theme),
                map: over(l.xml.clr_map_ovr.as_deref()).unwrap_or_else(|| master_map(m)),
                behind: vec![(m.id.clone(), Owner::Master(m).shapes())],
                master_id: Some(&m.id),
                styles: m.xml.tx_styles.as_deref(),
                notes_style: None,
                backgrounds: vec![
                    (l.id.clone(), bg(l.xml.c_sld.as_deref())),
                    (m.id.clone(), bg(m.xml.c_sld.as_deref())),
                ],
            },
            Owner::Slide(s) => {
                let Some((m, l)) = self.layout(&s.layout) else {
                    return Chain {
                        owner_id: s.id.clone(),
                        theme: self.themes.first().map(std::sync::Arc::as_ref),
                        map: &DEFAULT_MAP,
                        behind: Vec::new(),
                        master_id: None,
                        styles: None,
                        notes_style: None,
                        backgrounds: vec![(s.id.clone(), bg(s.xml.c_sld.as_deref()))],
                    };
                };
                Chain {
                    owner_id: s.id.clone(),
                    theme: self.theme(&m.theme),
                    map: over(s.xml.clr_map_ovr.as_deref())
                        .or_else(|| over(l.xml.clr_map_ovr.as_deref()))
                        .unwrap_or_else(|| master_map(m)),
                    behind: vec![
                        (l.id.clone(), Owner::Layout(m, l).shapes()),
                        (m.id.clone(), Owner::Master(m).shapes()),
                    ],
                    master_id: Some(&m.id),
                    styles: m.xml.tx_styles.as_deref(),
                    notes_style: None,
                    backgrounds: vec![
                        (s.id.clone(), bg(s.xml.c_sld.as_deref())),
                        (l.id.clone(), bg(l.xml.c_sld.as_deref())),
                        (m.id.clone(), bg(m.xml.c_sld.as_deref())),
                    ],
                }
            }
            Owner::Notes(s) => {
                let nm = self.notes_master.as_deref();
                let notes = s.notes.as_ref();
                Chain {
                    owner_id: owner.id(),
                    theme: nm
                        .and_then(|m| m.theme.as_deref())
                        .and_then(|t| self.theme(t)),
                    map: notes
                        .and_then(|n| over(n.xml.clr_map_ovr.as_deref()))
                        .or_else(|| nm.and_then(|m| m.xml.clr_map.as_deref()))
                        .unwrap_or(&DEFAULT_MAP),
                    behind: nm
                        .map(|m| (m.id.clone(), Owner::NotesMaster(m).shapes()))
                        .into_iter()
                        .collect(),
                    master_id: nm.map(|m| m.id.as_str()),
                    styles: None,
                    notes_style: nm.and_then(|m| m.xml.notes_style.as_deref()),
                    backgrounds: vec![
                        (owner.id(), bg(notes.and_then(|n| n.xml.c_sld.as_deref()))),
                        nm.map_or((String::new(), None), |m| {
                            (m.id.clone(), bg(m.xml.c_sld.as_deref()))
                        }),
                    ],
                }
            }
            Owner::NotesMaster(m) | Owner::HandoutMaster(m) => Chain {
                owner_id: m.id.clone(),
                theme: m.theme.as_deref().and_then(|t| self.theme(t)),
                map: m.xml.clr_map.as_deref().unwrap_or(&DEFAULT_MAP),
                behind: Vec::new(),
                master_id: Some(&m.id),
                styles: None,
                notes_style: m.xml.notes_style.as_deref(),
                backgrounds: vec![(m.id.clone(), bg(m.xml.c_sld.as_deref()))],
            },
        }
    }

    /// The colours of a slide, layout, master or notes page: its theme through its colour map.
    pub fn scope<'a>(&'a self, owner: Owner<'a>) -> Scope<'a> {
        let c = self.chain(owner);
        Scope {
            theme: c.theme,
            map: c.map,
            placeholder: None,
        }
    }

    /// The placeholders an object inherits from, nearest first, with their owners' ids.
    #[allow(clippy::unused_self)]
    fn behind<'a>(
        &'a self,
        chain: &Chain<'a>,
        shape: &'a ShapeChoice,
    ) -> Vec<(String, &'a ShapeChoice)> {
        let mut out = Vec::new();
        if shape.placeholder().is_none() {
            return out;
        }
        let mut current = shape;
        for (i, (_, shapes)) in chain.behind.iter().enumerate() {
            // A slide's placeholder finds its layout's by index; a layout's its master's by type.
            let last = i + 1 == chain.behind.len();
            let found = if chain.behind.len() == 2 && i == 0 {
                on_layout(current, shapes)
            } else if last && chain.styles.is_none() {
                // Notes pages: the notes master's placeholder of the same type.
                let kind = current.placeholder().map(crate::pml::Placeholder::kind);
                placeholders(shapes)
                    .into_iter()
                    .find(|c| c.placeholder().map(crate::pml::Placeholder::kind) == kind)
            } else {
                on_master(current, shapes)
            };
            let Some(found) = found else { break };
            out.push((found.id().to_owned(), found));
            current = found;
        }
        out
    }

    /// The text levels a paragraph takes, nearest first, each with where it comes from.
    fn levels<'a>(
        &'a self,
        chain: &Chain<'a>,
        shape: &'a ShapeChoice,
        body: &'a TextBody,
        level: u8,
    ) -> Vec<(String, &'a ParaProps)> {
        let mut out: Vec<(String, &ParaProps)> = Vec::new();
        let lst = |b: Option<&'a TextBody>| {
            b.and_then(|b| b.lst_style.as_deref())
                .and_then(|l| l.level(level))
        };
        if let Some(p) = lst(Some(body)) {
            out.push(("own".into(), p));
        }
        for (id, s) in self.behind(chain, shape) {
            if let Some(p) = lst(s.text_body()) {
                out.push((id, p));
            }
        }
        let kind = StyleKind::of(shape);
        let style = chain.notes_style.or_else(|| {
            chain.styles.and_then(|t| match kind {
                StyleKind::Title => t.title.as_deref(),
                StyleKind::Body => t.body.as_deref(),
                StyleKind::Other => t.other.as_deref(),
            })
        });
        if let Some(p) = style.and_then(|s| s.level(level)) {
            let name = if chain.notes_style.is_some() {
                "notes"
            } else {
                kind.name()
            };
            out.push((
                format!("master:{}:{name}:{level}", chain.master_id.unwrap_or("")),
                p,
            ));
        }
        if shape.placeholder().is_none()
            && let Some(p) = chain
                .theme
                .and_then(|t| t.xml.object_defaults.as_deref())
                .and_then(|d| d.tx_def.as_deref().or(d.sp_def.as_deref()))
                .and_then(|d| d.lst_style.as_deref())
                .and_then(|l| l.level(level))
        {
            out.push(("theme".into(), p));
        }
        if let Some(p) = self
            .presentation
            .xml
            .default_text_style
            .as_deref()
            .and_then(|l| l.level(level))
        {
            out.push(("deck".into(), p));
        }
        out
    }

    /// `DrawingML`'s defaults for text the deck sets nothing for: 18 pt, the theme's minor font,
    /// left aligned (SLIDES-TEXT-012).
    fn text_defaults(chain: &Chain<'_>) -> ParaProps {
        let mut run = RunProps {
            sz: Some(1800),
            ..RunProps::default()
        };
        run.latin = Some(Box::new(usual_drawingml::text::TextFont {
            typeface: Some("+mn-lt".into()),
            ..Default::default()
        }));
        let _ = chain;
        ParaProps {
            algn: Some("l".into()),
            def_rpr: Some(Box::new(run)),
            ..ParaProps::default()
        }
    }

    fn resolve_text(&self, chain: &Chain<'_>, shape: &ShapeChoice) -> Option<ResolvedText> {
        Some(self.resolve_body(chain, shape, shape.text_body()?))
    }

    /// A body that is not its object's own, such as a table cell's, resolved as the object's
    /// text would be.
    pub fn resolved_body(&self, shape_id: &str, body: &TextBody) -> Option<ResolvedText> {
        let (owner, shape) = self.shape(shape_id)?;
        let chain = self.chain(owner);
        Some(self.resolve_body(&chain, shape, body))
    }

    fn resolve_body(
        &self,
        chain: &Chain<'_>,
        shape: &ShapeChoice,
        body: &TextBody,
    ) -> ResolvedText {
        let mut body_pr = body.body_pr.as_deref().cloned().unwrap_or_default();
        for (_, s) in self.behind(chain, shape) {
            if let Some(b) = s.text_body().and_then(|b| b.body_pr.as_deref()) {
                body_pr.inherit(b);
            }
        }
        if shape.placeholder().is_none()
            && let Some(b) = chain
                .theme
                .and_then(|t| t.xml.object_defaults.as_deref())
                .and_then(|d| d.tx_def.as_deref().or(d.sp_def.as_deref()))
                .and_then(|d| d.body_pr.as_deref())
        {
            body_pr.inherit(b);
        }
        let paragraphs = body
            .paragraphs
            .iter()
            .map(|p| {
                let level = p.level();
                let mut props = p.p_pr.as_deref().cloned().unwrap_or_default();
                let mut bullet_from = props.bullet.is_some().then(|| "own".to_owned());
                for (from, l) in self.levels(chain, shape, body, level) {
                    if bullet_from.is_none() && l.bullet.is_some() {
                        bullet_from = Some(from);
                    }
                    props.inherit_deep(l);
                }
                props.inherit_deep(&Self::text_defaults(chain));
                let base = props.def_rpr.take().map(|b| *b).unwrap_or_default();
                let with = |own: Option<&RunProps>| {
                    let mut r = own.cloned().unwrap_or_default();
                    r.inherit(&base);
                    r
                };
                let runs = p
                    .runs
                    .iter()
                    .filter_map(|r| match r {
                        TextRun::Run(r) => Some(ResolvedRun {
                            text: r.t.as_deref().map(|t| t.text.clone()).unwrap_or_default(),
                            kind: "run".into(),
                            props: with(r.r_pr.as_deref()),
                        }),
                        TextRun::Break(b) => Some(ResolvedRun {
                            text: usual_drawingml::text::LINE_BREAK.to_string(),
                            kind: "break".into(),
                            props: with(b.r_pr.as_deref()),
                        }),
                        TextRun::Field(f) => Some(ResolvedRun {
                            text: f.t.as_deref().map(|t| t.text.clone()).unwrap_or_default(),
                            kind: f.kind.clone().unwrap_or_else(|| "field".into()),
                            props: with(f.r_pr.as_deref()),
                        }),
                        TextRun::Other(_) => None,
                    })
                    .collect();
                ResolvedParagraph {
                    level,
                    props,
                    runs,
                    end: with(p.end_para_rpr.as_deref()),
                    bullet_from,
                }
            })
            .collect();
        ResolvedText {
            body: body_pr,
            paragraphs,
        }
    }

    /// A property from the object, the placeholders behind it, then the theme's style through
    /// the object's style reference.
    fn styled<T: Clone>(
        &self,
        chain: &Chain<'_>,
        shape: &ShapeChoice,
        own: impl Fn(&ShapeChoice) -> Option<T>,
        reference: impl Fn(&ShapeStyle) -> Option<&StyleRef>,
        list: impl Fn(&usual_drawingml::theme::FormatScheme, usize) -> Option<T>,
    ) -> Option<Styled<T>> {
        if let Some(v) = own(shape) {
            return Some(Styled {
                value: v,
                from: "own".into(),
                placeholder_color: None,
            });
        }
        for (id, s) in self.behind(chain, shape) {
            if let Some(v) = own(s) {
                return Some(Styled {
                    value: v,
                    from: id,
                    placeholder_color: None,
                });
            }
        }
        let r = style_of(shape).and_then(reference)?;
        let idx = r.idx.unwrap_or(0) as usize;
        let format = chain.theme.and_then(|t| t.xml.format())?;
        Some(Styled {
            value: list(format, idx)?,
            from: "theme".into(),
            placeholder_color: r.color.as_deref().cloned(),
        })
    }

    /// The line, as `PowerPoint` draws it: the object's own `a:ln` over the placeholders' behind
    /// it, then over the theme's line style, each giving what the one above leaves out. A width
    /// or arrowheads alone keep the style's colour.
    fn resolve_line(&self, chain: &Chain<'_>, shape: &ShapeChoice) -> Option<Styled<Line>> {
        let own = |s: &ShapeChoice| s.shape_props()?.ln.as_deref().cloned();
        let mut layers: Vec<(String, Line)> = own(shape)
            .map(|l| ("own".to_owned(), l))
            .into_iter()
            .collect();
        for (id, s) in self.behind(chain, shape) {
            if let Some(l) = own(s) {
                layers.push((id, l));
            }
        }
        let reference = style_of(shape).and_then(|st| st.ln_ref.as_deref());
        let theme = reference.and_then(|r| {
            let idx = (r.idx.unwrap_or(0) as usize).checked_sub(1)?;
            let format = chain.theme.and_then(|t| t.xml.format())?;
            format.line_styles.as_deref()?.lines.get(idx).cloned()
        });
        if let Some(t) = theme {
            layers.push(("theme".to_owned(), t));
        }
        let mut layers = layers.into_iter();
        let (from, mut line) = layers.next()?;
        // The style's colour stands for its placeholder colour when its fill is the one drawn.
        let mut themed = from == "theme";
        for (id, under) in layers {
            if id == "theme" && line.fill.is_none() && under.fill.is_some() {
                themed = true;
            }
            line = Line {
                w: line.w.or(under.w),
                cap: line.cap.or(under.cap),
                cmpd: line.cmpd.or(under.cmpd),
                algn: line.algn.or(under.algn),
                fill: line.fill.or(under.fill),
                dash: line.dash.or(under.dash),
                join: line.join.or(under.join),
                head_end: line.head_end.or(under.head_end),
                tail_end: line.tail_end.or(under.tail_end),
                ..line
            };
        }
        Some(Styled {
            value: line,
            from,
            placeholder_color: if themed {
                reference.and_then(|r| r.color.as_deref().cloned())
            } else {
                None
            },
        })
    }

    fn resolve_shape(&self, chain: &Chain<'_>, shape: &ShapeChoice) -> ResolvedShape {
        let transform = shape.transform().cloned().or_else(|| {
            self.behind(chain, shape)
                .into_iter()
                .find_map(|(_, s)| s.transform().cloned())
        });
        let geometry = shape
            .shape_props()
            .and_then(|p| p.geometry.as_deref().cloned())
            .or_else(|| {
                self.behind(chain, shape)
                    .into_iter()
                    .find_map(|(_, s)| s.shape_props()?.geometry.as_deref().cloned())
            });
        let fill = self.styled(
            chain,
            shape,
            |s| s.shape_props()?.fill.as_deref().cloned(),
            |st| st.fill_ref.as_deref(),
            |f, idx| {
                let (list, i) = if idx >= 1001 {
                    (f.bg_fill_styles.as_deref()?, idx - 1001)
                } else {
                    (f.fill_styles.as_deref()?, idx.checked_sub(1)?)
                };
                list.fills.get(i).cloned()
            },
        );
        let line = self.resolve_line(chain, shape);
        let effects = self.styled(
            chain,
            shape,
            |s| s.shape_props()?.effects.as_deref().cloned(),
            |st| st.effect_ref.as_deref(),
            |f, idx| {
                f.effect_styles
                    .as_deref()?
                    .styles
                    .get(idx.checked_sub(1)?)?
                    .effects
                    .as_deref()
                    .cloned()
            },
        );
        ResolvedShape {
            id: shape.id().to_owned(),
            owner: chain.owner_id.clone(),
            kind: kind_name(shape),
            placeholder: shape.placeholder().map(|p| p.kind().to_owned()),
            transform,
            geometry,
            fill,
            line,
            effects,
            text: self.resolve_text(chain, shape),
            children: shape
                .children()
                .iter()
                .map(|c| self.resolve_shape(chain, c))
                .collect(),
        }
    }

    /// The background a slide, layout or master shows: its own, its layout's, or its master's
    /// (SLIDES-MODEL-008, -010).
    pub fn background(&self, owner: Owner<'_>) -> Option<ResolvedBackground> {
        let chain = self.chain(owner);
        let (from, bg) = chain
            .backgrounds
            .iter()
            .find_map(|(id, b)| b.map(|b| (id.clone(), b)))?;
        if let Some(p) = bg.bg_pr.as_deref() {
            return Some(ResolvedBackground {
                from,
                fill: p.fill.as_deref().cloned(),
                placeholder_color: None,
            });
        }
        let r = bg.bg_ref.as_deref()?;
        let idx = r.idx.unwrap_or(0) as usize;
        let format = chain.theme.and_then(|t| t.xml.format());
        let fill = format.and_then(|f| {
            if idx >= 1001 {
                f.bg_fill_styles.as_deref()?.fills.get(idx - 1001).cloned()
            } else {
                f.fill_styles
                    .as_deref()?
                    .fills
                    .get(idx.checked_sub(1)?)
                    .cloned()
            }
        });
        Some(ResolvedBackground {
            from,
            fill,
            placeholder_color: r.color.as_deref().cloned(),
        })
    }

    /// An object with what it shows worked out (SLIDES-MODEL-008).
    pub fn resolved_shape(&self, id: &str) -> Option<ResolvedShape> {
        let (owner, shape) = self.shape(id)?;
        let chain = self.chain(owner);
        Some(self.resolve_shape(&chain, shape))
    }

    /// Resolves only an object's transform directly from `(owner, shape)`, without scanning the
    /// deck or resolving text, fill, line, or effects.
    pub(crate) fn resolved_transform_in<'a>(
        &'a self,
        owner: Owner<'a>,
        shape: &'a ShapeChoice,
    ) -> Option<&'a Transform> {
        if let Some(t) = shape.transform() {
            return Some(t);
        }
        shape.placeholder()?;
        let chain = self.chain(owner);
        self.behind(&chain, shape)
            .into_iter()
            .find_map(|(_, s)| s.transform())
    }

    /// Resolves only an object's geometry directly from `(owner, shape)`.
    pub(crate) fn resolved_geometry_in<'a>(
        &'a self,
        owner: Owner<'a>,
        shape: &'a ShapeChoice,
    ) -> Option<&'a Geometry> {
        if let Some(g) = shape.shape_props().and_then(|p| p.geometry.as_deref()) {
            return Some(g);
        }
        shape.placeholder()?;
        let chain = self.chain(owner);
        self.behind(&chain, shape)
            .into_iter()
            .find_map(|(_, s)| s.shape_props()?.geometry.as_deref())
    }

    /// A slide as it shows (`deck.slide(id, { resolved: true })`): what the display list
    /// draws from.
    pub fn resolved_slide(&self, id: &str) -> Option<ResolvedSlide> {
        let Some(slide) = self.slide(id) else {
            return self.resolved_layer(id);
        };
        let owner = Owner::Slide(slide);
        let chain = self.chain(owner);
        let mut shapes = Vec::new();
        if let Some((m, l)) = self.layout(&slide.layout) {
            let slide_shows = slide.xml.show_master_sp != Some(false);
            let layout_shows = l.xml.show_master_sp != Some(false);
            let not_ph = |s: &&ShapeChoice| s.placeholder().is_none();
            if slide_shows && layout_shows {
                let mc = self.chain(Owner::Master(m));
                for s in Owner::Master(m).shapes().iter().filter(not_ph) {
                    let mut r = self.resolve_shape(&mc, s);
                    r.owner.clone_from(&m.id);
                    shapes.push(r);
                }
            }
            if slide_shows {
                let lc = self.chain(Owner::Layout(m, l));
                for s in Owner::Layout(m, l).shapes().iter().filter(not_ph) {
                    shapes.push(self.resolve_shape(&lc, s));
                }
            }
        }
        for s in owner.shapes() {
            shapes.push(self.resolve_shape(&chain, s));
        }
        Some(ResolvedSlide {
            id: slide.id.clone(),
            theme: chain.theme.map(|t| t.id.clone()),
            color_map: chain.map.clone(),
            background: self.background(owner),
            shapes,
        })
    }

    /// A layout or master as Slide Master view shows it (SLIDES-EDIT-013): a layout's master
    /// objects when it shows them, then all its own objects, placeholders too; a master's own
    /// objects.
    fn resolved_layer(&self, id: &str) -> Option<ResolvedSlide> {
        let mut shapes = Vec::new();
        let owner = if let Some((m, l)) = self.layout(id) {
            if l.xml.show_master_sp != Some(false) {
                let mc = self.chain(Owner::Master(m));
                for s in Owner::Master(m)
                    .shapes()
                    .iter()
                    .filter(|s| s.placeholder().is_none())
                {
                    let mut r = self.resolve_shape(&mc, s);
                    r.owner.clone_from(&m.id);
                    shapes.push(r);
                }
            }
            Owner::Layout(m, l)
        } else {
            Owner::Master(self.master(id)?)
        };
        let chain = self.chain(owner);
        for s in owner.shapes() {
            shapes.push(self.resolve_shape(&chain, s));
        }
        Some(ResolvedSlide {
            id: id.to_owned(),
            theme: chain.theme.map(|t| t.id.clone()),
            color_map: chain.map.clone(),
            background: self.background(owner),
            shapes,
        })
    }

    /// Where an object's property comes from (`deck.inherits(shape, property)`): `own`, a
    /// layout or master object's id, a text style (`master:m1:title:1`), `theme`, `deck` (the
    /// deck's default text style) or `default`.
    ///
    /// Text properties are of the first run of the first paragraph: `fontSize`, `bold`,
    /// `italic`, `font`, `color`, `align`, `indent`, `marginLeft`, `lineSpacing`. The others:
    /// `position`, `size`, `geometry`, `fill`, `line`, `effects`, `bodyProps`, `background`.
    pub fn inherits(&self, shape_id: &str, property: &str) -> Option<String> {
        let (owner, shape) = self.shape(shape_id)?;
        let chain = self.chain(owner);
        let behind = self.behind(&chain, shape);
        let from_chain = |f: &dyn Fn(&ShapeChoice) -> bool| {
            if f(shape) {
                return Some("own".to_owned());
            }
            behind.iter().find(|(_, s)| f(s)).map(|(id, _)| id.clone())
        };
        let found = match property {
            "position" | "size" => from_chain(&|s| s.transform().is_some()),
            "geometry" => from_chain(&|s| s.shape_props().is_some_and(|p| p.geometry.is_some())),
            "fill" | "line" | "effects" => {
                let r = self.resolve_shape(&chain, shape);

                match property {
                    "fill" => r.fill.map(|s| s.from),
                    "line" => r.line.map(|s| s.from),
                    _ => r.effects.map(|s| s.from),
                }
            }
            "bodyProps" => from_chain(&|s| s.text_body().is_some_and(|b| b.body_pr.is_some())),
            "background" => {
                return self
                    .background(owner)
                    .map(|b| b.from)
                    .or(Some("default".into()));
            }
            _ => self.text_inherits(&chain, shape, property),
        };
        Some(found.unwrap_or_else(|| "default".into()))
    }

    fn text_inherits(
        &self,
        chain: &Chain<'_>,
        shape: &ShapeChoice,
        property: &str,
    ) -> Option<String> {
        let body = shape.text_body();
        let para = body.and_then(|b| b.paragraphs.first());
        let level = para.map_or(1, usual_drawingml::text::Paragraph::level);
        let run = para.and_then(|p| {
            p.runs.iter().find_map(|r| match r {
                TextRun::Run(r) => r.r_pr.as_deref(),
                TextRun::Field(f) => f.r_pr.as_deref(),
                _ => None,
            })
        });
        let run_has = |r: &RunProps| match property {
            "fontSize" => r.sz.is_some(),
            "bold" => r.b.is_some(),
            "italic" => r.i.is_some(),
            "font" => r.latin.is_some(),
            "color" => r.fill.is_some(),
            _ => false,
        };
        let para_has = |p: &ParaProps| match property {
            "align" => p.algn.is_some(),
            "indent" => p.indent.is_some(),
            "marginLeft" => p.mar_l.is_some(),
            "lineSpacing" => p.ln_spc.is_some(),
            _ => p.def_rpr.as_deref().is_some_and(run_has),
        };
        if run.is_some_and(run_has) || para.and_then(|p| p.p_pr.as_deref()).is_some_and(para_has) {
            return Some("own".into());
        }
        let empty = TextBody::default();
        self.levels(chain, shape, shape.text_body().unwrap_or(&empty), level)
            .into_iter()
            .find(|(_, p)| para_has(p))
            .map(|(from, _)| from)
    }
}
