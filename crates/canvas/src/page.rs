//! Page canvases: the one page and one frame of an HTML tab (spec/html, HTML-MODEL-001, -002,
//! HTML-TAB-002).

use std::collections::BTreeSet;
use std::sync::Arc;

use crate::canvas::Canvas;
use crate::components::ComponentOp;
use crate::context::Context;
use crate::error::{Error, Result};
use crate::model::{Frame, Kind, State};
use crate::op::{CanvasOp, Op};
use crate::prototypes::ProtoOp;

/// The page's frame id and page id.
pub const FRAME: &str = "f1";
pub const PAGE: &str = "p1";
/// A new page's source.
pub const EMPTY_SOURCE: &str =
    "<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>";
/// The page's viewport where there is no window: the frame's `width` and `height` ranges.
pub const WIDTH: (f64, f64) = (320.0, 30_000.0);
pub const HEIGHT: (f64, f64) = (200.0, 100_000.0);

fn refused(what: &str) -> Error {
    Error::invalid(format!("an HTML page has one page and one frame: {what}"))
}

fn check_size(width: Option<f64>, height: Option<f64>) -> Result<()> {
    if let Some(w) = width
        && !(WIDTH.0..=WIDTH.1).contains(&w)
    {
        return Err(Error::invalid(format!(
            "an HTML page's width is {} to {}",
            WIDTH.0, WIDTH.1
        )));
    }
    if let Some(h) = height
        && !(HEIGHT.0..=HEIGHT.1).contains(&h)
    {
        return Err(Error::invalid(format!(
            "an HTML page's height is {} to {}",
            HEIGHT.0, HEIGHT.1
        )));
    }
    Ok(())
}

/// Refuses an operation a page canvas cannot take (HTML-MODEL-001).
pub(crate) fn check_op(state: &State, op: &Op) -> Result<()> {
    if state.kind.is_canvas() {
        return Ok(());
    }
    match op {
        Op::Canvas(op) => match op.as_ref() {
            CanvasOp::AddPage { .. } => Err(refused("no page can be added")),
            CanvasOp::DeletePage { .. } => Err(refused("its page cannot be deleted")),
            CanvasOp::DuplicatePage { .. } => Err(refused("its page cannot be duplicated")),
            CanvasOp::AddFrame { .. } | CanvasOp::DuplicateFrames { .. } => {
                Err(refused("no frame can be added"))
            }
            CanvasOp::DeleteFrame { .. } => Err(refused("its frame cannot be deleted")),
            CanvasOp::MoveFramesToPage { .. } => Err(refused("its frame stays on its page")),
            CanvasOp::AddGuide { .. } => Err(refused("it has no ruler guides")),
            CanvasOp::SetFlowStart { frame: Some(_), .. } => {
                Err(refused("it has no prototype flow"))
            }
            CanvasOp::UpdateFrame {
                x,
                y,
                width,
                height,
                rotation,
                hidden,
                standalone,
                ..
            } => {
                if x.is_some()
                    || y.is_some()
                    || rotation.is_some()
                    || hidden.is_some()
                    || standalone.is_some()
                {
                    return Err(refused(
                        "its frame has no place, rotation, hiding or standalone",
                    ));
                }
                check_size(*width, *height)
            }
            _ => Ok(()),
        },
        Op::Prototypes(op) => match op.as_ref() {
            ProtoOp::SetInteractions { interactions, .. } if interactions.is_empty() => Ok(()),
            ProtoOp::SetInteractions { .. }
            | ProtoOp::AddInteraction { .. }
            | ProtoOp::ChangeInteraction { .. }
            | ProtoOp::Connect { .. }
            | ProtoOp::SetFlowStart { frame: Some(_), .. } => {
                Err(refused("it has no prototype interactions"))
            }
            _ => Ok(()),
        },
        Op::Components(op) => match op.as_ref() {
            ComponentOp::CreateComponent { .. }
            | ComponentOp::ImportComponents { .. }
            | ComponentOp::UseLibraryComponent { .. } => {
                Err(refused("it has no component definitions"))
            }
            ComponentOp::PublishLibrary { .. } => Err(refused("it publishes no library")),
            _ => Ok(()),
        },
        Op::Html(_) | Op::Tokens(_) => Ok(()),
    }
}

/// What makes a file's page canvas invalid (HTML-MODEL-002), for `invalid_file`'s message.
#[cfg(feature = "json-snapshots")]
pub(crate) fn check_file(state: &State) -> std::result::Result<(), String> {
    if state.kind.is_canvas() {
        return Ok(());
    }
    if state.pages.len() != 1 || state.frames.len() != 1 {
        return Err("an HTML page has exactly one page and one frame".into());
    }
    let Some(frame) = state.frames.values().next() else {
        return Err("an HTML page has exactly one page and one frame".into());
    };
    if frame.x != 0.0 || frame.y != 0.0 || frame.rotation != 0.0 || frame.hidden || frame.standalone
    {
        return Err(format!(
            "frame {:?}: an HTML page's frame is at 0, 0, unrotated, shown and not standalone",
            frame.id
        ));
    }
    check_size(Some(frame.width), Some(frame.height))
        .map_err(|e| format!("frame {:?}: {}", frame.id, e.message()))?;
    if !state.guides.is_empty() {
        return Err("an HTML page has no ruler guides".into());
    }
    if !state.components.components.is_empty() || state.components.publication.is_some() {
        return Err("an HTML page has no components and no publication".into());
    }
    if state.pages.iter().any(|p| p.page.flow_start.is_some())
        || crate::systems::has_interactions(frame.doc.source())
            && frame
                .doc
                .tags()
                .iter()
                .any(|t| !crate::prototypes::parse_attributes(&t.attrs).is_empty())
    {
        return Err("an HTML page has no prototype interactions".into());
    }
    Ok(())
}

impl Canvas {
    /// A new page canvas (HTML-MODEL-001): page `p1`, and frame `f1`, "Page", 1280 × 800 at 0, 0
    /// with an empty document, made by `cx`'s author.
    pub fn new_html(cx: &Context) -> Result<Self> {
        let mut canvas = Self::new();
        canvas.apply(
            vec![Op::from(CanvasOp::AddFrame {
                id: FRAME.into(),
                page: PAGE.into(),
                name: Some("Page".into()),
                x: Some(0.0),
                y: Some(0.0),
                width: Some(1280.0),
                height: Some(800.0),
                rotation: None,
                hidden: None,
                locked: None,
                standalone: None,
                html: Some(EMPTY_SOURCE.into()),
                index: None,
            })],
            cx,
        )?;
        canvas.state_mut().kind = Kind::Html;
        Ok(canvas)
    }

    /// What the canvas is: `Canvas` or `Html`.
    pub fn kind(&self) -> Kind {
        self.state().kind
    }

    /// A page canvas made from a copy of `frame` (HTML-TAB-002). Component instances are
    /// detached and interactions removed in the copy; this canvas is unchanged.
    pub fn html_page(&self, frame: &str, cx: &Context) -> Result<Self> {
        let state = self.state();
        let original = state
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if original.standalone {
            return Err(Error::invalid(
                "a standalone frame (a lone picture or shape) cannot become an HTML page",
            ));
        }
        // The detaching and unwiring run on a copy of this canvas, with the frame unlocked.
        let mut scratch = Self::from_state(state.clone());
        if original.locked {
            let mut unlocked = (*scratch.state().frames[frame]).clone();
            unlocked.locked = false;
            scratch
                .state_mut()
                .frames
                .insert(frame.to_owned(), Arc::new(unlocked));
        }
        let components: Vec<String> = crate::components::instance_counts(original.doc.source())
            .into_keys()
            .filter(|id| scratch.state().components.find(id).is_some())
            .collect();
        for component in components {
            scratch.apply(
                vec![Op::from(ComponentOp::DetachAllInstances { component })],
                cx,
            )?;
        }
        let wired = scratch.state().wired_elements(frame);
        if !wired.is_empty() {
            let ops = wired
                .into_iter()
                .map(|element| {
                    Op::from(ProtoOp::SetInteractions {
                        frame: frame.to_owned(),
                        element,
                        interactions: Vec::new(),
                    })
                })
                .collect();
            scratch.apply(ops, cx)?;
        }
        let from = scratch.state();
        let copied = &from.frames[frame];
        let source = copied.doc.source();

        let mut page = State {
            kind: Kind::Html,
            revision: 1,
            ..State::default()
        };
        page.pages[0].stack.push(FRAME.into());
        let frame_copy = Frame {
            id: FRAME.into(),
            page: PAGE.into(),
            name: copied.name.clone(),
            x: 0.0,
            y: 0.0,
            width: copied.width.clamp(WIDTH.0, WIDTH.1),
            height: copied.height.clamp(HEIGHT.0, HEIGHT.1),
            rotation: 0.0,
            hidden: false,
            locked: false,
            standalone: false,
            doc: copied.doc.clone(),
            revision: 1,
            created_at: cx.at,
            created_by: cx.author.clone(),
            updated_at: cx.at,
            updated_by: cx.author.clone(),
            approval: None,
            versions: Vec::new(),
            next_version: 1,
        };
        page.frames.insert(FRAME.into(), Arc::new(frame_copy));
        page.tokens = Arc::clone(&from.tokens);
        let lowered = source.to_ascii_lowercase();
        let token_text: String = from
            .tokens
            .tokens
            .iter()
            .flat_map(|t| std::iter::once(&t.value).chain(t.themes.values()))
            .map(|v| v.to_ascii_lowercase())
            .collect::<Vec<_>>()
            .join("\n");
        page.assets = from
            .assets
            .iter()
            .filter(|a| match &a.font {
                Some(face) => {
                    let family = face.family.to_ascii_lowercase();
                    lowered.contains(&family) || token_text.contains(&family)
                }
                None => crate::assets::names_asset(source, &a.id),
            })
            .cloned()
            .collect();
        let named: BTreeSet<String> = from
            .link_uses(Some(frame))
            .into_iter()
            .map(|(link, _)| link)
            .collect();
        page.links = from
            .links
            .iter()
            .filter(|l| named.contains(&l.id))
            .cloned()
            .collect();
        Ok(Self::from_state(page))
    }
}
