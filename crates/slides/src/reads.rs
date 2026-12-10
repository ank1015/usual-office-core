//! Reads for agents and the outline (SLIDES-MODEL-018, SLIDES-TEXT-008, SLIDES-AGENT-006, -007,
//! -013): what a deck holds, without a measurer.

#![allow(clippy::cast_precision_loss)]

use crate::Error;
use crate::api::{round2, to_px};
use crate::model::{Deck, Owner, walk};
use crate::pml::ShapeChoice;
use crate::resolve::ResolvedShape;
use serde::Serialize;
use serde_json::json;
use std::collections::BTreeSet;
use std::fmt::Write;
use usual_drawingml::props::Fill;
use usual_drawingml::text::TextBody;

/// A slide's line in [`Deck::summary`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct SlideSummary {
    pub id: String,
    pub index: usize,
    pub layout: String,
    pub section: Option<String>,
    pub hidden: bool,
    /// The first title or centre title placeholder's plain text, or `None` when it has none.
    pub title: Option<String>,
    pub objects: usize,
    pub revision: u64,
}

/// [`Deck::summary`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub width: f64,
    pub height: f64,
    pub slide_count: usize,
    /// The first slide's number (`firstSlideNum`, 1 unless set): Slide Sorter numbers the
    /// slides from it (SLIDES-EDIT-009).
    pub first_slide_number: i32,
    pub revision: u64,
    pub slides: Vec<SlideSummary>,
}

/// A paragraph of a slide's body text in [`Deck::outline`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct OutlineParagraph {
    /// 1 to 9.
    pub level: u8,
    pub text: String,
}

/// A slide in [`Deck::outline`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct OutlineSlide {
    pub id: String,
    pub title: Option<String>,
    pub paragraphs: Vec<OutlineParagraph>,
}

/// A placeholder in [`DesignContext`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct DesignPlaceholder {
    pub id: String,
    /// `title`, `body`, `obj`, `dt`, … as `PresentationML` names them.
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub idx: Option<u32>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A layout in [`DesignContext`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct DesignLayout {
    pub id: String,
    pub master: String,
    pub name: String,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    pub placeholders: Vec<DesignPlaceholder>,
}

/// A master's text style sizes in points, by level 1 to 9.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct TextStyleSizes {
    pub master: String,
    pub title: Vec<Option<f64>>,
    pub body: Vec<Option<f64>>,
    pub other: Vec<Option<f64>>,
}

/// A theme with its colours resolved, in [`DesignContext`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct DesignTheme {
    pub id: String,
    pub name: Option<String>,
    /// The twelve scheme colours, `dk1` to `folHlink`, as `#rrggbb`.
    pub colors: Vec<(String, String)>,
    pub major_font: Option<String>,
    pub minor_font: Option<String>,
}

/// [`Deck::design_context`] (SLIDES-AGENT-013).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct DesignContext {
    pub width: f64,
    pub height: f64,
    pub themes: Vec<DesignTheme>,
    pub layouts: Vec<DesignLayout>,
    pub text_styles: Vec<TextStyleSizes>,
    /// Table styles, `(id, name)`, the deck's default first.
    pub table_styles: Vec<(String, String)>,
}

const SCHEME: [&str; 12] = [
    "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
    "hlink", "folHlink",
];

/// The kind an object is, as `addShape` and the change records name it (SLIDES-SHAPE-001):
/// `shape`, `textBox`, `picture`, `table`, `chart`, `group`, `connector`, `smartArt`, `ole`,
/// `ink` or `kept`.
pub fn object_kind(shape: &ShapeChoice) -> &'static str {
    match shape {
        ShapeChoice::Shape(s) => {
            let text_box =
                s.nv.as_deref()
                    .and_then(|n| n.c_nv_sp_pr.as_deref())
                    .and_then(|p| p.tx_box)
                    == Some(true);
            if text_box { "textBox" } else { "shape" }
        }
        ShapeChoice::Group(_) => "group",
        ShapeChoice::Connector(_) => "connector",
        ShapeChoice::Picture(_) => "picture",
        ShapeChoice::ContentPart(_) => "ink",
        ShapeChoice::Frame(f) => {
            let data = f.graphic.as_deref().and_then(|g| g.data.as_deref());
            if data.is_some_and(|d| d.table.is_some()) {
                return "table";
            }
            match data
                .and_then(|d| d.uri.as_deref())
                .and_then(|u| u.rsplit('/').next())
            {
                Some("chart") => "chart",
                Some("diagram") => "smartArt",
                Some("ole") => "ole",
                _ => "kept",
            }
        }
        ShapeChoice::Alternate(a) => a.chosen().first().map_or("kept", object_kind),
        ShapeChoice::Other(_) => "kept",
    }
}

fn is_title(shape: &ShapeChoice) -> bool {
    shape
        .placeholder()
        .is_some_and(|p| matches!(p.kind(), "title" | "ctrTitle"))
}

fn text_of(shape: &ShapeChoice) -> Option<String> {
    shape.text_body().map(TextBody::plain_text)
}

fn some_text(t: Option<String>) -> Option<String> {
    t.filter(|t| !t.is_empty())
}

/// The object a comment's moniker names (`spMk id`, its cNvPr id), by the object's own id.
fn moniker_object(slide: &crate::model::Slide, xml: &str) -> Option<String> {
    let at = xml.find("spMk ")?;
    let rest = &xml[at..];
    let a = rest.find("id=\"")? + 4;
    let n: u32 = rest[a..a + rest[a..].find('"')?].parse().ok()?;
    let mut found = None;
    crate::model::walk(Owner::Slide(slide).shapes(), &mut |o| {
        if found.is_none() && o.non_visual().and_then(|nv| nv.id) == Some(n) {
            found = Some(o.id().to_owned());
        }
    });
    found
}

fn flat(shapes: &[ShapeChoice]) -> Vec<&ShapeChoice> {
    let mut out = Vec::new();
    walk(shapes, &mut |s| out.push(s));
    out
}

fn px(emu: Option<i64>) -> f64 {
    round2(to_px(emu.unwrap_or(0)))
}

/// A comment's author, as the file names them.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct CommentAuthor {
    pub name: String,
    pub initials: String,
    /// The user id (modern comments) or the author's number (legacy ones).
    pub id: String,
}

/// A message in a thread: its first one or a reply.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct CommentMessage {
    pub id: String,
    pub author: Option<CommentAuthor>,
    /// As the file writes it (ISO 8601, without a zone).
    pub at: Option<String>,
    pub text: String,
}

/// A comment thread of [`Deck::comments`] (SLIDES-AGENT-012).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct CommentThread {
    pub id: String,
    pub slide: String,
    /// The object it is on, when it is on one.
    pub shape: Option<String>,
    /// The point it is pinned to, in px.
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub resolved: bool,
    /// A legacy comment: one message, never resolved, no replies.
    pub legacy: bool,
    /// The first message, then the replies.
    pub messages: Vec<CommentMessage>,
}

/// A link field (SLIDES-TAB-006): where it is, its reference (LINK-REF-001) and what it shows.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct LinkField {
    /// The body: an object, or a slide's notes `<slide>:notes`.
    pub target: String,
    /// Its offset in the body's plain text.
    pub at: usize,
    #[cfg_attr(feature = "tsify", tsify(type = "LinkReference"))]
    pub link: serde_json::Value,
    pub text: String,
}

/// A field in a body (SLIDES-TEXT-009): where it is, its kind, a link field's reference and the
/// text it shows.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct TextField {
    /// Its offset in the body's plain text.
    pub at: usize,
    /// `slidenum`, `datetime…`, `link` or another `DrawingML` field type.
    pub field: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(type = "LinkReference", optional))]
    pub link: Option<serde_json::Value>,
    pub text: String,
}

impl Deck {
    /// A body's fields, in order (`deck.fields(target)`, SLIDES-TEXT-009): what copying its text
    /// carries, so that pasting puts the same fields in.
    ///
    /// # Errors
    ///
    /// As `text`.
    pub fn fields(&self, target: &str) -> Result<Vec<TextField>, Error> {
        let Some(b) = self.text(target)? else {
            return Ok(Vec::new());
        };
        Ok(crate::edit::text::fields(b)
            .into_iter()
            .map(|(at, kind, text)| {
                let (field, link) = crate::edit::text::field_kind(&kind);
                TextField {
                    at,
                    field,
                    link,
                    text,
                }
            })
            .collect())
    }

    /// The slides' link fields, in their objects and their notes, slide by slide
    /// (`deck.linkFields()`, SLIDES-TAB-006).
    pub fn link_fields(&self) -> Vec<LinkField> {
        let mut out = Vec::new();
        let mut add = |target: &str, body: &TextBody| {
            for (at, kind, text) in crate::edit::text::fields(body) {
                if let (_, Some(link)) = crate::edit::text::field_kind(&kind) {
                    out.push(LinkField {
                        target: target.to_owned(),
                        at,
                        link,
                        text,
                    });
                }
            }
        };
        for s in &self.slides {
            walk(Owner::Slide(s).shapes(), &mut |x| {
                if let Some(b) = x.text_body() {
                    add(x.id(), b);
                }
            });
            if let Ok(Some(b)) = self.text(&format!("{}:notes", s.id)) {
                add(&format!("{}:notes", s.id), b);
            }
        }
        out
    }

    /// The deck at a glance (SLIDES-MODEL-018).
    pub fn summary(&self) -> Summary {
        let slides = self
            .slides
            .iter()
            .enumerate()
            .map(|(index, s)| {
                let shapes = Owner::Slide(s).shapes();
                SlideSummary {
                    id: s.id.clone(),
                    index,
                    layout: s.layout.clone(),
                    section: self.section_of(index).map(|x| x.id.clone()),
                    hidden: s.xml.show == Some(false),
                    title: some_text(
                        flat(shapes)
                            .into_iter()
                            .find(|s| is_title(s))
                            .and_then(text_of),
                    ),
                    objects: shapes.len(),
                    revision: s.revision,
                }
            })
            .collect();
        Summary {
            width: px(Some(self.size.width)),
            height: px(Some(self.size.height)),
            slide_count: self.slides.len(),
            first_slide_number: self.first_slide_number(),
            revision: self.revision,
            slides,
        }
    }

    /// Each slide's title and the text of its body placeholders by paragraph, as `PowerPoint`'s
    /// Outline view shows them (SLIDES-TEXT-008).
    pub fn outline(&self) -> Vec<OutlineSlide> {
        self.slides
            .iter()
            .map(|s| {
                let shapes = flat(Owner::Slide(s).shapes());
                let title = shapes.iter().find(|s| is_title(s)).and_then(|s| text_of(s));
                let paragraphs = shapes
                    .iter()
                    .filter(|s| {
                        s.placeholder()
                            .is_some_and(|p| matches!(p.kind(), "body" | "obj" | "subTitle"))
                    })
                    .filter_map(|s| s.text_body())
                    .flat_map(|b| &b.paragraphs)
                    .map(|p| OutlineParagraph {
                        level: p.level(),
                        text: p.plain_text(),
                    })
                    .filter(|p| !p.text.is_empty())
                    .collect();
                OutlineSlide {
                    id: s.id.clone(),
                    title: some_text(title),
                    paragraphs,
                }
            })
            .collect()
    }

    /// The body a text target names: an object, a table cell `<table>:<row>:<col>`, or a slide's
    /// notes `<slide>:notes` (SLIDES-TEXT-001).
    ///
    /// # Errors
    ///
    /// `not_found` for a missing object, slide, row or column; `invalid_value` for an object
    /// with no text.
    pub fn text(&self, target: &str) -> Result<Option<&TextBody>, Error> {
        if let Some(slide) = target.strip_suffix(":notes") {
            let s = self
                .slide(slide)
                .ok_or_else(|| Error::not_found("slide", slide))?;
            let Some(n) = &s.notes else { return Ok(None) };
            let shapes = n
                .xml
                .c_sld
                .as_deref()
                .and_then(|c| c.sp_tree.as_deref())
                .map_or(&[][..], |t| &t.shapes);
            return Ok(shapes
                .iter()
                .find(|s| s.placeholder().is_some_and(|p| p.kind() == "body"))
                .and_then(ShapeChoice::text_body));
        }
        let mut parts = target.split(':');
        if let (Some(table), Some(row), Some(col), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        {
            let (_, s) = self
                .shape(table)
                .ok_or_else(|| Error::not_found("object", table))?;
            let (r, c) = crate::edit::cell_index(s, row, col)?;
            return Ok(crate::edit::table_of(s).and_then(|t| t.rows[r].cells[c].tx_body.as_deref()));
        }
        let (_, s) = self
            .shape(target)
            .ok_or_else(|| Error::not_found("object", target))?;
        match s {
            ShapeChoice::Shape(sp) => Ok(sp.tx_body.as_deref()),
            _ => Err(Error::invalid(format!("{target:?} has no text"))),
        }
    }

    /// What Copy takes for `pasteFrom` in another deck (SLIDES-EDIT-012): slides, or objects
    /// from one slide, layout or master, with the layouts, pictures and charts they use.
    ///
    /// # Errors
    ///
    /// `not_found` for an id that is neither; `kept` for what is kept as the file has it.
    pub fn clip(&self, ids: &[String]) -> Result<crate::ops::Clip, Error> {
        crate::edit::paste::clip(self, ids)
    }

    /// A text target's plain text (SLIDES-TEXT-001).
    ///
    /// # Errors
    ///
    /// As [`Deck::text`].
    pub fn plain_text(&self, target: &str) -> Result<String, Error> {
        Ok(self
            .text(target)?
            .map(TextBody::plain_text)
            .unwrap_or_default())
    }

    /// The comment threads of a slide, or of the deck (SLIDES-AGENT-012): legacy comments first,
    /// then modern threads, each in the file's order.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing slide.
    pub fn comments(&self, slide: Option<&str>) -> Result<Vec<CommentThread>, Error> {
        if let Some(id) = slide
            && self.slide(id).is_none()
        {
            return Err(Error::not_found("slide", id));
        }
        let modern = |id: Option<&str>| -> Option<CommentAuthor> {
            let a = self
                .authors
                .as_ref()?
                .xml
                .authors
                .iter()
                .find(|a| a.id.as_deref() == id)?;
            Some(CommentAuthor {
                name: a.name.clone().unwrap_or_default(),
                initials: a.initials.clone().unwrap_or_default(),
                id: a.user_id.clone().unwrap_or_default(),
            })
        };
        let legacy = |id: Option<u32>| -> Option<CommentAuthor> {
            let a = self
                .comment_authors
                .as_ref()?
                .xml
                .authors
                .iter()
                .find(|a| a.id == id)?;
            Some(CommentAuthor {
                name: a.name.clone().unwrap_or_default(),
                initials: a.initials.clone().unwrap_or_default(),
                id: a.id.map(|n| n.to_string()).unwrap_or_default(),
            })
        };
        let text = |t: Option<&TextBody>| t.map(TextBody::plain_text).unwrap_or_default();
        let mut out = Vec::new();
        for s in self
            .slides
            .iter()
            .filter(|s| slide.is_none_or(|id| s.id == id))
        {
            for c in s.comments.iter().flat_map(|c| c.xml.comments.iter()) {
                let pos = c.pos.as_deref();
                out.push(CommentThread {
                    id: c.id.clone(),
                    slide: s.id.clone(),
                    shape: None,
                    // Legacy positions are in px already.
                    x: pos.and_then(|p| p.x).map(|v| v as f64),
                    y: pos.and_then(|p| p.y).map(|v| v as f64),
                    resolved: false,
                    legacy: true,
                    messages: vec![CommentMessage {
                        id: c.id.clone(),
                        author: legacy(c.author_id),
                        at: c.dt.clone(),
                        text: c.text.as_ref().map(|t| t.text.clone()).unwrap_or_default(),
                    }],
                });
            }
            for c in s.threads.iter().flat_map(|t| t.xml.comments.iter()) {
                let pos = c.pos.as_deref();
                // An object moniker names the object by its cNvPr id.
                let shape = c
                    .kept
                    .children
                    .iter()
                    .find_map(|k| moniker_object(s, &k.raw.xml));
                let mut messages = vec![CommentMessage {
                    id: c.id.clone(),
                    author: modern(c.author_id.as_deref()),
                    at: c.created.clone(),
                    text: text(c.tx_body.as_deref()),
                }];
                for r in c.reply_lst.iter().flat_map(|l| l.replies.iter()) {
                    messages.push(CommentMessage {
                        id: r.id.clone(),
                        author: modern(r.author_id.as_deref()),
                        at: r.created.clone(),
                        text: text(r.tx_body.as_deref()),
                    });
                }
                out.push(CommentThread {
                    id: c.id.clone(),
                    slide: s.id.clone(),
                    shape,
                    x: pos.and_then(|p| p.x).map(to_px),
                    y: pos.and_then(|p| p.y).map(to_px),
                    resolved: c.status.as_deref() == Some("resolved"),
                    legacy: false,
                    messages,
                });
            }
        }
        Ok(out)
    }

    /// A compact view of a slide for an agent's context, or of the deck when `slide` is `None`
    /// (SLIDES-AGENT-006). `full_text` gives all of each object's text, not its first 200
    /// characters.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing slide.
    #[allow(clippy::too_many_lines)]
    pub fn describe(&self, slide: Option<&str>, full_text: bool) -> Result<String, Error> {
        let mut out = String::new();
        let Some(id) = slide else {
            let sum = self.summary();
            let _ = writeln!(
                out,
                "deck {} x {} px, {} slides, revision {}",
                sum.width, sum.height, sum.slide_count, sum.revision
            );
            for s in &sum.slides {
                let _ = writeln!(
                    out,
                    "{} #{} layout {}{}{} objects {} title {}",
                    s.id,
                    s.index + 1,
                    s.layout,
                    s.section
                        .as_ref()
                        .map(|x| format!(" section {x}"))
                        .unwrap_or_default(),
                    if s.hidden { " hidden" } else { "" },
                    s.objects,
                    s.title.as_ref().map_or("none".to_owned(), |t| quote(t, 80)),
                );
            }
            for t in self.design_context().themes {
                let colors: Vec<String> =
                    t.colors.iter().map(|(n, c)| format!("{n}={c}")).collect();
                let _ = writeln!(
                    out,
                    "theme {} colors {} fonts {} / {}",
                    t.id,
                    colors.join(" "),
                    t.major_font.unwrap_or_default(),
                    t.minor_font.unwrap_or_default()
                );
            }
            return Ok(out);
        };
        let s = self
            .slide(id)
            .ok_or_else(|| Error::not_found("slide", id))?;
        let index = self.slides.iter().position(|x| x.id == id).unwrap_or(0);
        let Some(r) = self.resolved_slide(id) else {
            return Err(Error::not_found("slide", id));
        };
        let scope = self.scope(Owner::Slide(s));
        let _ = write!(
            out,
            "slide {} #{} layout {} revision {}",
            s.id,
            index + 1,
            s.layout,
            s.revision
        );
        if s.xml.show == Some(false) {
            out.push_str(" hidden");
        }
        if let Some(bg) = &r.background {
            let scope = scope.with_placeholder(bg.placeholder_color.as_ref());
            let _ = write!(out, " background {}", fill_text(bg.fill.as_ref(), &scope));
        }
        if let Some(t) = s.xml.transition.as_deref().and_then(|t| t.transition()) {
            let effect = t.effect.as_deref().map_or("none", |e| e.effect.as_str());
            let _ = write!(out, " transition {effect}");
            if let Some(d) = t.dur {
                let _ = write!(out, " {d}ms");
            }
        }
        out.push_str(
            "\nobjects front to back: id kind \"name\" ph=type x,y widthxheight fill= \"text\"\n",
        );
        let limit = if full_text { usize::MAX } else { 200 };
        // Front to back.
        let own: BTreeSet<&str> = flat(Owner::Slide(s).shapes())
            .iter()
            .map(|s| s.id())
            .collect();
        let mut lines = Vec::new();
        for shape in r.shapes.iter().filter(|x| own.contains(x.id.as_str())) {
            describe_shape(self, shape, &scope, limit, 0, &mut lines);
        }
        for l in lines.into_iter().rev() {
            out.push_str(&l);
        }
        for e in crate::motion::effects(s) {
            let _ = writeln!(
                out,
                "effect {} {} {}{} on {} {} delay {}ms duration {}ms",
                e.id,
                e.class,
                e.preset,
                e.direction.map(|d| format!(" {d}")).unwrap_or_default(),
                e.shape.unwrap_or_default(),
                serde_json::to_value(e.start)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_owned))
                    .unwrap_or_default(),
                e.delay,
                e.duration
            );
        }
        Ok(out)
    }

    /// The ids of the objects a selector matches, in slide and stacking order (SLIDES-AGENT-007).
    ///
    /// # Errors
    ///
    /// `invalid_value` with `details.position` for a selector that does not parse.
    pub fn select(&self, selector: &str) -> Result<Vec<String>, Error> {
        let groups = Parser { s: selector, at: 0 }.selector()?;
        let mut out = Vec::new();
        let mut seen = BTreeSet::new();
        // Every object of every owner, in the order slides, layouts, masters.
        let mut owners: Vec<(Owner<'_>, Option<usize>)> = self
            .slides
            .iter()
            .enumerate()
            .map(|(i, s)| (Owner::Slide(s), Some(i)))
            .collect();
        for m in &self.masters {
            for l in &m.layouts {
                owners.push((Owner::Layout(m, l), None));
            }
        }
        for m in &self.masters {
            owners.push((Owner::Master(m), None));
        }
        for (owner, index) in owners {
            for shape in flat(owner.shapes()) {
                let hit = groups.iter().any(|g| {
                    scoped(g, &owner) && g.iter().all(|p| matches(p, &owner, index, shape))
                });
                if hit && seen.insert(shape.id()) {
                    out.push(shape.id().to_owned());
                }
            }
        }
        Ok(out)
    }

    /// The deck's themes: their colours and fonts (`deck.themes()`), what `designContext` gives
    /// in `themes`, read alone for the editor's controls and thumbnails.
    pub fn themes(&self) -> Vec<DesignTheme> {
        self.themes
            .iter()
            .map(|t| {
                let colors = t.xml.colors();
                let fonts = t.xml.fonts();
                let face = |c: Option<&usual_drawingml::theme::FontCollection>| {
                    c.and_then(|c| c.latin.as_deref())
                        .and_then(|f| f.typeface.clone())
                };
                DesignTheme {
                    id: t.id.clone(),
                    name: t.xml.name.clone(),
                    colors: SCHEME
                        .iter()
                        .filter_map(|n| {
                            let c = colors?.get(n)?;
                            Some(((*n).to_owned(), c.to_hex()[..7].to_owned()))
                        })
                        .collect(),
                    major_font: face(fonts.and_then(|f| f.major.as_deref())),
                    minor_font: face(fonts.and_then(|f| f.minor.as_deref())),
                }
            })
            .collect()
    }

    /// What an agent needs to build on the deck's design (SLIDES-AGENT-013).
    #[allow(clippy::too_many_lines)]
    pub fn design_context(&self) -> DesignContext {
        let themes = self.themes();
        let mut layouts = Vec::new();
        let mut text_styles = Vec::new();
        for m in &self.masters {
            for l in &m.layouts {
                let placeholders = flat(Owner::Layout(m, l).shapes())
                    .into_iter()
                    .filter_map(|s| {
                        let p = s.placeholder()?;
                        let t = self.resolved_shape(s.id()).and_then(|r| r.transform);
                        let (off, ext) = t
                            .as_ref()
                            .map_or((None, None), |t| (t.off.as_deref(), t.ext.as_deref()));
                        Some(DesignPlaceholder {
                            id: s.id().to_owned(),
                            kind: p.kind().to_owned(),
                            idx: p.idx,
                            x: px(off.and_then(|o| o.x)),
                            y: px(off.and_then(|o| o.y)),
                            width: px(ext.and_then(|e| e.cx)),
                            height: px(ext.and_then(|e| e.cy)),
                        })
                    })
                    .collect();
                layouts.push(DesignLayout {
                    id: l.id.clone(),
                    master: m.id.clone(),
                    name: l
                        .xml
                        .c_sld
                        .as_deref()
                        .and_then(|c| c.name.clone())
                        .unwrap_or_default(),
                    kind: l.xml.kind.clone(),
                    placeholders,
                });
            }
            let styles = m.xml.tx_styles.as_deref();
            let sizes = |l: Option<&usual_drawingml::text::ListStyle>| -> Vec<Option<f64>> {
                (1..=9u8)
                    .map(|i| {
                        l.and_then(|l| l.level(i))
                            .and_then(|p| p.def_rpr.as_deref())
                            .and_then(|r| r.sz)
                            .map(|sz| sz as f64 / 100.0)
                    })
                    .collect()
            };
            text_styles.push(TextStyleSizes {
                master: m.id.clone(),
                title: sizes(styles.and_then(|s| s.title.as_deref())),
                body: sizes(styles.and_then(|s| s.body.as_deref())),
                other: sizes(styles.and_then(|s| s.other.as_deref())),
            });
        }
        let mut table_styles: Vec<(String, String)> = self
            .table_styles
            .iter()
            .flat_map(|p| &p.xml.styles)
            .map(|s| {
                (
                    s.style_id.clone().unwrap_or_default(),
                    s.style_name.clone().unwrap_or_default(),
                )
            })
            .collect();
        let def = self
            .table_styles
            .as_ref()
            .and_then(|p| p.xml.def.as_deref());
        if let Some(i) = def.and_then(|def| table_styles.iter().position(|(id, _)| id == def)) {
            let d = table_styles.remove(i);
            table_styles.insert(0, d);
        }
        DesignContext {
            width: px(Some(self.size.width)),
            height: px(Some(self.size.height)),
            themes,
            layouts,
            text_styles,
            table_styles,
        }
    }
}

fn quote(text: &str, limit: usize) -> String {
    let cut: String = text.chars().take(limit).collect();
    let more = if text.chars().count() > limit {
        "…"
    } else {
        ""
    };
    format!("{}{more}", serde_json::to_string(&cut).unwrap_or_default())
}

fn fill_text(fill: Option<&Fill>, scope: &crate::resolve::Scope<'_>) -> String {
    match fill {
        None | Some(Fill::None(_)) => "none".to_owned(),
        Some(Fill::Solid(s)) => s
            .color
            .as_deref()
            .map_or("none".to_owned(), |c| scope.color(c)[..7].to_owned()),
        Some(Fill::Gradient(_)) => "gradient".to_owned(),
        Some(Fill::Picture(_)) => "picture".to_owned(),
        Some(Fill::Pattern(_)) => "pattern".to_owned(),
        Some(Fill::Group(_)) => "group".to_owned(),
    }
}

/// Whether a solid fill names a theme colour.
fn themed(fill: Option<&Fill>) -> bool {
    match fill {
        Some(Fill::Solid(s)) => s
            .color
            .as_deref()
            .is_none_or(|c| matches!(c.value, usual_drawingml::color::ColorValue::Scheme(_))),
        _ => true,
    }
}

fn describe_shape(
    deck: &Deck,
    r: &ResolvedShape,
    scope: &crate::resolve::Scope<'_>,
    limit: usize,
    depth: usize,
    lines: &mut Vec<String>,
) {
    let mut line = "  ".repeat(depth);
    let shape = deck.shape(&r.id).map(|(_, s)| s);
    let kind = shape.map_or(r.kind, object_kind);
    let _ = write!(line, "{} {kind}", r.id);
    if let Some(name) = shape
        .and_then(|s| s.non_visual())
        .and_then(|n| n.name.as_deref())
    {
        let _ = write!(line, " {}", quote(name, 60));
    }
    if let Some(alt) = shape
        .and_then(|s| s.non_visual())
        .and_then(|n| n.descr.as_deref())
    {
        let _ = write!(line, " alt={}", quote(alt, 80));
    }
    if let Some(p) = shape.and_then(ShapeChoice::placeholder) {
        let _ = write!(line, " ph={}", p.kind());
    }
    if let Some(t) = &r.transform {
        let (off, ext) = (t.off.as_deref(), t.ext.as_deref());
        let _ = write!(
            line,
            " {},{} {}x{}",
            px(off.and_then(|o| o.x)),
            px(off.and_then(|o| o.y)),
            px(ext.and_then(|e| e.cx)),
            px(ext.and_then(|e| e.cy))
        );
        if let Some(rot) = t.rot.filter(|r| *r != 0) {
            let _ = write!(line, " rot={}", round2(rot as f64 / 60_000.0));
        }
    }
    let fill = r.fill.as_ref().map(|f| &f.value);
    if let Some(f) = &r.fill {
        let scope = scope.with_placeholder(f.placeholder_color.as_ref());
        let _ = write!(line, " fill={}", fill_text(fill, &scope));
    }
    if shape.is_some_and(|s| s.placeholder().is_none()) && !themed(fill) {
        line.push_str(" ownColors");
    }
    match shape.and_then(text_of).filter(|t| !t.is_empty()) {
        Some(text) => {
            let _ = write!(line, " {}", quote(&text, limit));
        }
        None if shape.and_then(ShapeChoice::placeholder).is_some() => line.push_str(" empty"),
        None => {}
    }
    line.push('\n');
    // Children are listed under their group, so they come out after it when reversed.
    for c in &r.children {
        describe_shape(deck, c, scope, limit, depth + 1, lines);
    }
    lines.push(line);
}

/// One part of a selector.
#[derive(Debug, Clone, PartialEq)]
enum Part {
    Id(String),
    SlideIndex(usize),
    Slide(String),
    Layout(String),
    Master(String),
    Field {
        field: String,
        op: String,
        value: String,
    },
    Text(String),
}

fn scoped(group: &[Part], owner: &Owner<'_>) -> bool {
    let scope = group.iter().find(|p| {
        matches!(
            p,
            Part::Layout(_) | Part::Master(_) | Part::Slide(_) | Part::SlideIndex(_)
        )
    });
    match (scope, owner) {
        (Some(Part::Layout(_)), Owner::Layout(..))
        | (Some(Part::Master(_)), Owner::Master(_))
        | (Some(Part::Slide(_) | Part::SlideIndex(_)) | None, Owner::Slide(_)) => true,
        // An id alone finds the object wherever it is.
        (None, _) => group.iter().any(|p| matches!(p, Part::Id(_))),
        _ => false,
    }
}

fn matches(part: &Part, owner: &Owner<'_>, index: Option<usize>, shape: &ShapeChoice) -> bool {
    match part {
        Part::Id(id) => shape.id() == id,
        Part::SlideIndex(n) => index == Some(n - 1),
        Part::Slide(id) | Part::Layout(id) | Part::Master(id) => owner.id() == *id,
        Part::Text(t) => {
            let lower = t.to_lowercase();
            text_of(shape).is_some_and(|x| x.to_lowercase().contains(&lower))
        }
        Part::Field { field, op, value } => {
            let got: Option<String> = match field.as_str() {
                "id" => Some(shape.id().to_owned()),
                "kind" => Some(object_kind(shape).to_owned()),
                "name" => shape.non_visual().and_then(|n| n.name.clone()),
                "placeholder" => shape.placeholder().map(|p| p.kind().to_owned()),
                _ => None,
            };
            got.is_some_and(|g| match op.as_str() {
                "^=" => g.starts_with(value.as_str()),
                "$=" => g.ends_with(value.as_str()),
                "*=" => g.contains(value.as_str()),
                // A centre title is a title.
                _ if field == "placeholder" && value == "title" => g == "title" || g == "ctrTitle",
                _ => g == *value,
            })
        }
    }
}

const FIELDS: [&str; 4] = ["id", "kind", "name", "placeholder"];

struct Parser<'a> {
    s: &'a str,
    at: usize,
}

impl Parser<'_> {
    fn fail(&self, what: &str) -> Error {
        Error::invalid(format!("The selector has {what} at {}", self.at))
            .with_details(json!({ "position": self.at }))
    }

    fn rest(&self) -> &str {
        &self.s[self.at..]
    }

    fn spaces(&mut self) -> bool {
        let n = self.rest().len() - self.rest().trim_start().len();
        self.at += n;
        n > 0
    }

    fn eat(&mut self, token: &str) -> bool {
        if self.rest().starts_with(token) {
            self.at += token.len();
            true
        } else {
            false
        }
    }

    fn expect(&mut self, token: &str) -> Result<(), Error> {
        if self.eat(token) {
            Ok(())
        } else {
            Err(self.fail(&format!("no {token:?}")))
        }
    }

    fn word(&mut self) -> Result<String, Error> {
        let n = self
            .rest()
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
            .unwrap_or(self.rest().len());
        if n == 0 {
            return Err(self.fail("no name"));
        }
        let w = self.rest()[..n].to_owned();
        self.at += n;
        Ok(w)
    }

    fn string(&mut self) -> Result<String, Error> {
        let Some(quote) = self
            .rest()
            .chars()
            .next()
            .filter(|c| matches!(c, '"' | '\''))
        else {
            return self.word();
        };
        self.at += 1;
        let mut out = String::new();
        let mut chars = self.rest().char_indices();
        while let Some((i, c)) = chars.next() {
            match c {
                '\\' => {
                    if let Some((_, n)) = chars.next() {
                        out.push(n);
                    }
                }
                c if c == quote => {
                    self.at += i + 1;
                    return Ok(out);
                }
                c => out.push(c),
            }
        }
        Err(self.fail("an unclosed string"))
    }

    fn selector(mut self) -> Result<Vec<Vec<Part>>, Error> {
        let mut groups = vec![Vec::new()];
        self.spaces();
        while !self.rest().is_empty() {
            let part = self.part()?;
            groups.last_mut().expect("a group").push(part);
            self.spaces();
            if self.eat(",") {
                if groups.last().is_some_and(Vec::is_empty) {
                    return Err(self.fail("an empty part"));
                }
                groups.push(Vec::new());
                self.spaces();
            }
        }
        if groups.iter().any(Vec::is_empty) {
            return Err(self.fail("an empty part"));
        }
        Ok(groups)
    }

    fn part(&mut self) -> Result<Part, Error> {
        if self.eat("#") {
            return Ok(Part::Id(self.word()?));
        }
        if self.eat("[") {
            let start = self.at;
            let field = self.word()?;
            if !FIELDS.contains(&field.as_str()) {
                self.at = start;
                return Err(self.fail(&format!("the unknown field {field:?}")));
            }
            let op = ["^=", "$=", "*=", "="]
                .into_iter()
                .find(|op| self.eat(op))
                .ok_or_else(|| self.fail("no comparison"))?;
            let value = self.string()?;
            self.expect("]")?;
            return Ok(Part::Field {
                field,
                op: op.to_owned(),
                value,
            });
        }
        if self.eat(":text(") {
            let t = self.string()?;
            self.expect(")")?;
            return Ok(Part::Text(t));
        }
        for (name, make) in [
            ("slide(", Part::Slide as fn(String) -> Part),
            ("layout(", Part::Layout),
            ("master(", Part::Master),
        ] {
            if self.eat(name) {
                let part = if self.eat("#") {
                    make(self.word()?)
                } else if name == "slide(" {
                    let start = self.at;
                    let n: usize = self.word()?.parse().map_err(|_| {
                        self.at = start;
                        self.fail("no slide number")
                    })?;
                    if n == 0 {
                        self.at = start;
                        return Err(self.fail("slide 0 (they count from 1)"));
                    }
                    Part::SlideIndex(n)
                } else {
                    return Err(self.fail("no \"#\""));
                };
                self.expect(")")?;
                return Ok(part);
            }
        }
        Err(self.fail("something it does not know"))
    }
}
