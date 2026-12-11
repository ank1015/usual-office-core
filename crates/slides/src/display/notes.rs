//! A slide's notes page laid out to draw (SLIDES-RENDER-006, SLIDES-EDIT-011): the page at the
//! deck's notes size, the box its slide picture goes in, and the page's own drawing.

use super::{
    Cache, Ctx, DisplayOptions, IDENTITY, Item, Paint, PathItem, SAME, TextItem, no_measurer,
};
use super::{paint, rect_path, text::Measurer, tidy};
use crate::Error;
use crate::api::{round2, to_px};
use crate::model::{Deck, Owner};
use crate::pml::ShapeChoice;
use serde::Serialize;
use usual_drawingml::props::{Point, Size, Transform};

/// `PowerPoint`'s slide image box on a 720 × 960 notes page, in EMU, when neither the notes page
/// nor a notes master gives one.
const DEFAULT_SLIDE: [i64; 4] = [685_800, 1_143_000, 5_486_400, 3_086_100];
const DEFAULT_PAGE: [i64; 2] = [6_858_000, 9_144_000];

/// A box in px.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct PageBox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A notes page as `deck.notesPage` gives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct NotesPage {
    pub slide: String,
    pub width: f64,
    pub height: f64,
    /// Where the slide's picture goes, in the page's px.
    #[serde(rename = "slideBox")]
    pub slide_box: PageBox,
    /// The page's background, then its objects but the slide image, back to front.
    pub items: Vec<Item>,
}

fn is_slide_image(s: &ShapeChoice) -> bool {
    s.placeholder().is_some_and(|p| p.kind() == "sldImg")
}

impl Deck {
    /// A slide's notes page (`deck.notesPage(slide)`): the slide image's box from the notes
    /// page, else the notes master, else `PowerPoint`'s default; the page's background; and
    /// the notes page's objects but the slide image, its slide number fields showing the
    /// slide's number. A slide without a notes page has only the background.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing slide; `invalid_value` without a measurer.
    pub fn notes_page(
        &self,
        slide: &str,
        options: &DisplayOptions,
        measurer: Option<&dyn Measurer>,
    ) -> Result<NotesPage, Error> {
        let measurer = measurer.ok_or_else(no_measurer)?;
        let (index, s) = self
            .slides
            .iter()
            .enumerate()
            .find(|(_, s)| s.id == slide)
            .ok_or_else(|| Error::not_found("slide", slide))?;
        let (w, h) = (to_px(self.notes_size.width), to_px(self.notes_size.height));
        let owner = if s.notes.is_some() {
            Some(Owner::Notes(s))
        } else {
            self.notes_master.as_deref().map(Owner::NotesMaster)
        };
        let mut items = Vec::new();
        let background = owner.and_then(|o| {
            let b = self.background(o)?;
            let scope = self.scope(o);
            let scope = scope.with_placeholder(b.placeholder_color.as_ref());
            let rels = self.owner_rels(&b.from);
            b.fill.as_ref().and_then(|f| paint(self, &scope, rels, f))
        });
        items.push(Item::Path(PathItem {
            id: format!("{slide}:notes"),
            transform: IDENTITY,
            d: rect_path(w, h),
            fill: Some(background.unwrap_or(Paint::Solid {
                color: "#ffffffff".into(),
            })),
            fill_mode: None,
            fill_slide: None,
            line: None,
            effects: None,
        }));

        // The slide image's box: the page's own placeholder (resolved through the notes
        // master), else the notes master's, else the default scaled to the page.
        let image_box = |o: Owner<'_>| {
            o.shapes()
                .iter()
                .find(|x| is_slide_image(x))
                .and_then(|x| self.resolved_shape(x.id()))
                .and_then(|r| r.transform)
                .map(|t| {
                    let o = t.off.as_deref();
                    let e = t.ext.as_deref();
                    [
                        o.and_then(|o| o.x).unwrap_or(0),
                        o.and_then(|o| o.y).unwrap_or(0),
                        e.and_then(|e| e.cx).unwrap_or(0),
                        e.and_then(|e| e.cy).unwrap_or(0),
                    ]
                })
                .filter(|b| b[2] > 0 && b[3] > 0)
        };
        let emu = owner
            .and_then(image_box)
            .or_else(|| {
                self.notes_master
                    .as_ref()
                    .and_then(|m| image_box(Owner::NotesMaster(m)))
            })
            .map_or_else(
                || {
                    let sx = self.notes_size.width as f64 / DEFAULT_PAGE[0] as f64;
                    let sy = self.notes_size.height as f64 / DEFAULT_PAGE[1] as f64;
                    [
                        DEFAULT_SLIDE[0] as f64 * sx,
                        DEFAULT_SLIDE[1] as f64 * sy,
                        DEFAULT_SLIDE[2] as f64 * sx,
                        DEFAULT_SLIDE[3] as f64 * sy,
                    ]
                },
                |b| b.map(|v| v as f64),
            );
        // The slide keeps its shape, centred in the box.
        let (bx, by, bw, bh) = (
            emu[0] / 9_525.0,
            emu[1] / 9_525.0,
            emu[2] / 9_525.0,
            emu[3] / 9_525.0,
        );
        let ratio = self.size.width as f64 / self.size.height.max(1) as f64;
        let (sw, sh) = if bw / bh.max(1e-9) > ratio {
            (bh * ratio, bh)
        } else {
            (bw, bw / ratio)
        };
        let slide_box = PageBox {
            x: round2(bx + (bw - sw) / 2.0),
            y: round2(by + (bh - sh) / 2.0),
            width: round2(sw),
            height: round2(sh),
        };

        if let Some(o @ Owner::Notes(_)) = owner {
            let cx = Ctx {
                deck: self,
                scope: self.scope(o),
                cache: Cache::new(measurer, &self.measure_cache),
                options,
                number: Some(
                    i64::from(self.first_slide_number()) + i64::try_from(index).unwrap_or(0),
                ),
                background: None,
            };
            for x in o.shapes().iter().filter(|x| !is_slide_image(x)) {
                if let Some(r) = self.resolved_shape(x.id()) {
                    cx.shape(&r, IDENTITY, SAME, None, &mut items);
                }
            }
        }
        tidy(&mut items);
        Ok(NotesPage {
            slide: slide.to_owned(),
            width: w,
            height: h,
            slide_box,
            items,
        })
    }
}

/// How tall the notes pane's text may run, in EMU: far past any notes.
const NOTES_DEPTH: i64 = 9_525 * 1_000_000;

impl Deck {
    /// A slide's notes as the notes pane shows them (`deck.notesText(slide, width)`,
    /// SLIDES-EDIT-001): its notes body's text laid out at `width` px from the top, as tall as
    /// it runs, named `<slide>:notes` as the text operations name it. `None` while the slide has
    /// no notes body.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing slide; `invalid_value` without a measurer.
    pub fn notes_text(
        &self,
        slide: &str,
        width: f64,
        options: &DisplayOptions,
        measurer: Option<&dyn Measurer>,
    ) -> Result<Option<TextItem>, Error> {
        let measurer = measurer.ok_or_else(no_measurer)?;
        let (index, s) = self
            .slides
            .iter()
            .enumerate()
            .find(|(_, s)| s.id == slide)
            .ok_or_else(|| Error::not_found("slide", slide))?;
        if s.notes.is_none() {
            return Ok(None);
        }
        let owner = Owner::Notes(s);
        let Some(mut r) = owner
            .shapes()
            .iter()
            .find(|x| x.placeholder().is_some_and(|p| p.kind() == "body"))
            .and_then(|x| self.resolved_shape(x.id()))
        else {
            return Ok(None);
        };
        r.transform = Some(Transform {
            off: Some(Box::new(Point {
                x: Some(0),
                y: Some(0),
                ..Point::default()
            })),
            ext: Some(Box::new(Size {
                cx: Some((width.max(1.0) * 9_525.0).round() as i64),
                cy: Some(NOTES_DEPTH),
                ..Size::default()
            })),
            ..Transform::default()
        });
        if let Some(t) = r.text.as_mut() {
            t.body.anchor = None;
        }
        // As if edited, so empty notes still give a line for the caret.
        let options = DisplayOptions {
            editing: Some(r.id.clone()),
            ..options.clone()
        };
        let cx = Ctx {
            deck: self,
            scope: self.scope(owner),
            cache: Cache::new(measurer, &self.measure_cache),
            options: &options,
            number: Some(i64::from(self.first_slide_number()) + i64::try_from(index).unwrap_or(0)),
            background: None,
        };
        let mut items = Vec::new();
        cx.shape(&r, IDENTITY, SAME, None, &mut items);
        tidy(&mut items);
        Ok(items.into_iter().find_map(|i| match i {
            Item::Text(mut t) => {
                t.id = format!("{slide}:notes");
                t.overflow = false;
                Some(t)
            }
            _ => None,
        }))
    }
}
