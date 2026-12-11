//! The operations of CANVAS-MODEL: pages, frames, stacking, guides, assets and versions.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use crate::apply::Tx;
use crate::change::{Cause, ChangeKind, Issue};
use crate::doc::FrameDoc;
use crate::error::{Error, Result};
use crate::model::{
    Asset, Axis, FontFace, FontFaceInput, Frame, FrameRecord, Guide, MAX_ASSET_BYTES, MAX_ASSETS,
    MAX_FRAMES, MAX_GUIDES, MAX_PAGES, Page, PageSlot, VersionReason,
};
use crate::op::{Bytes, CanvasOp, FrameCopy, Op, StackMove};
use crate::util::{
    check_id, check_name, colour_rgb, coordinate, fit_with_suffix, rotation, round2, same_name,
};

pub const MAX_COORD: f64 = 1_000_000.0;

fn x_or_y(value: f64, what: &str) -> Result<f64> {
    coordinate(value, -MAX_COORD, MAX_COORD, what)
}

pub fn width(value: f64) -> Result<f64> {
    coordinate(value, 1.0, 30_000.0, "width")
}

pub fn height(value: f64) -> Result<f64> {
    coordinate(value, 1.0, 100_000.0, "height")
}

/// The next "<base> N" no name in `names` has, ignoring case. `base` is ASCII, which no other
/// letter lowercases to, so comparing names in ASCII is comparing them as names are compared.
fn next_numbered<'a>(base: &str, names: impl ExactSizeIterator<Item = &'a str>) -> String {
    let skip = base.len() + 1;
    // With n names, one of 1 to n + 1 is free.
    let mut used = vec![false; names.len() + 1];
    for name in names {
        let (Some(head), Some(digits)) = (name.get(..skip), name.get(skip..)) else {
            continue;
        };
        let numbered = head[..base.len()].eq_ignore_ascii_case(base)
            && head.ends_with(' ')
            && !digits.is_empty()
            && !digits.starts_with('0')
            && digits.bytes().all(|b| b.is_ascii_digit());
        if numbered
            && let Ok(n) = digits.parse::<usize>()
            && let Some(slot) = used.get_mut(n - 1)
        {
            *slot = true;
        }
    }
    let n = used.iter().position(|taken| !taken).expect("one is free") + 1;
    format!("{base} {n}")
}

/// "<name> copy", "<name> copy 2", … cut to 100 characters, unique among `names`.
pub fn copy_name(name: &str, names: &[&str]) -> String {
    (1..)
        .map(|n| {
            let suffix = if n == 1 {
                " copy".to_owned()
            } else {
                format!(" copy {n}")
            };
            fit_with_suffix(name, &suffix, 100)
        })
        .find(|candidate| !names.iter().any(|other| same_name(other, candidate)))
        .expect("some number is free")
}

/// The reverse of creating a frame: unlock it first when it is locked.
fn delete_reverse(frame: &str, locked: bool) -> Vec<Op> {
    let mut ops = Vec::new();
    if locked {
        ops.push(Op::from(CanvasOp::UpdateFrame {
            frame: frame.to_owned(),
            name: None,
            x: None,
            y: None,
            width: None,
            height: None,
            rotation: None,
            hidden: None,
            locked: Some(false),
            standalone: None,
        }));
    }
    ops.push(Op::from(CanvasOp::DeleteFrame {
        frame: frame.to_owned(),
    }));
    ops
}

fn update_op(frame: &str) -> CanvasOp {
    CanvasOp::UpdateFrame {
        frame: frame.to_owned(),
        name: None,
        x: None,
        y: None,
        width: None,
        height: None,
        rotation: None,
        hidden: None,
        locked: None,
        standalone: None,
    }
}

impl Tx<'_> {
    fn page_names(&self) -> Vec<&str> {
        self.s.pages.iter().map(|p| p.page.name.as_str()).collect()
    }

    fn check_new_id(&self, id: &str) -> Result<()> {
        check_id(id)?;
        if self.s.id_in_use(id) {
            return Err(Error::duplicate_id(id));
        }
        Ok(())
    }

    fn check_page_name(&self, name: &str, except: Option<&str>) -> Result<String> {
        let name = check_name(name, 100, "page name")?;
        if self
            .s
            .pages
            .iter()
            .any(|p| Some(p.page.id.as_str()) != except && same_name(&p.page.name, &name))
        {
            return Err(Error::new(
                "duplicate_name",
                format!("a page is already named {name:?}"),
            ));
        }
        Ok(name)
    }

    fn page_or_err(&self, page: &str) -> Result<&PageSlot> {
        self.s
            .page(page)
            .ok_or_else(|| Error::not_found("page", page))
    }

    fn frame_or_err(&self, frame: &str) -> Result<&Frame> {
        self.s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))
    }

    fn unlocked(&self, frame: &str) -> Result<&Frame> {
        let f = self.frame_or_err(frame)?;
        if f.locked {
            return Err(crate::error::locked_frame(frame));
        }
        Ok(f)
    }

    fn frames_limit(&self, adding: usize) -> Result<()> {
        if self.s.frames.len() + adding > MAX_FRAMES {
            return Err(Error::too_large(format!(
                "a canvas holds at most {MAX_FRAMES} frames"
            )));
        }
        Ok(())
    }

    // CANVAS-MODEL-003: pages.

    pub fn add_page(&mut self, id: &str, name: Option<String>, index: Option<usize>) -> Result<()> {
        self.check_new_id(id)?;
        if self.s.pages.len() >= MAX_PAGES {
            return Err(Error::too_large(format!(
                "a canvas holds at most {MAX_PAGES} pages"
            )));
        }
        let name = match name {
            Some(name) => self.check_page_name(&name, None)?,
            None => next_numbered("Page", self.s.pages.iter().map(|p| p.page.name.as_str())),
        };
        let index = index.unwrap_or(self.s.pages.len());
        if index > self.s.pages.len() {
            return Err(Error::invalid(format!("there is no page place {index}")));
        }
        self.s.pages.insert(
            index,
            PageSlot {
                page: Page {
                    id: id.to_owned(),
                    name,
                    background: None,
                    flow_start: None,
                },
                stack: Vec::new(),
            },
        );
        let change = self.change(ChangeKind::PageCreated).page(id);
        self.record(change);
        self.undo(CanvasOp::DeletePage { page: id.into() });
        Ok(())
    }

    pub fn rename_page(&mut self, page: &str, name: &str) -> Result<()> {
        let old = self.page_or_err(page)?.page.name.clone();
        let name = self.check_page_name(name, Some(page))?;
        if name == old {
            return Ok(());
        }
        self.s.page_mut(page).expect("found").page.name = name;
        let change = self
            .change(ChangeKind::PageChanged)
            .page(page)
            .fields(vec!["name".into()]);
        self.record(change);
        self.undo(CanvasOp::RenamePage {
            page: page.into(),
            name: old,
        });
        Ok(())
    }

    pub fn move_page(&mut self, page: &str, to: usize) -> Result<()> {
        let from = self
            .s
            .page_index(page)
            .ok_or_else(|| Error::not_found("page", page))?;
        if to >= self.s.pages.len() {
            return Err(Error::invalid(format!("there is no page place {to}")));
        }
        if from == to {
            return Ok(());
        }
        let slot = self.s.pages.remove(from);
        self.s.pages.insert(to, slot);
        let change = self.change(ChangeKind::PageMoved).page(page);
        self.record(change);
        self.undo(CanvasOp::MovePage {
            page: page.into(),
            to: from,
        });
        Ok(())
    }

    pub fn delete_page(&mut self, page: &str) -> Result<()> {
        let index = self
            .s
            .page_index(page)
            .ok_or_else(|| Error::not_found("page", page))?;
        let slot = &self.s.pages[index];
        if !slot.stack.is_empty() {
            return Err(Error::new(
                "page_not_empty",
                format!("page {page:?} still holds frames"),
            ));
        }
        if self.s.pages.len() == 1 {
            return Err(Error::new(
                "last_page",
                "the last page of a canvas cannot be deleted",
            ));
        }
        let removed = self.s.pages.remove(index).page;
        let mut undo = vec![Op::from(CanvasOp::AddPage {
            id: removed.id.clone(),
            name: Some(removed.name.clone()),
            index: Some(index),
        })];
        if removed.background.is_some() {
            undo.push(Op::from(CanvasOp::SetPageBackground {
                page: page.into(),
                color: removed.background.clone(),
            }));
        }
        let (mut i, mut removed) = (0, 0);
        while i < self.s.guides.len() {
            if self.s.guides[i].page == page {
                let guide = self.s.guides.remove(i);
                // The place it had before any of the page's guides went, so that putting them
                // back in this order restores the list.
                let place = i + removed;
                removed += 1;
                let change = self
                    .change(ChangeKind::GuideDeleted)
                    .page(page)
                    .id(&guide.id);
                self.record(change);
                undo.push(Op::from(CanvasOp::AddGuide {
                    id: guide.id,
                    page: guide.page,
                    axis: guide.axis,
                    at: guide.at,
                    index: Some(place),
                }));
            } else {
                i += 1;
            }
        }
        if let Some(restore) = self.remove_threads(|anchor| anchor.page_id() == Some(page)) {
            undo.push(restore);
        }
        let change = self.change(ChangeKind::PageDeleted).page(page);
        self.record(change);
        self.undo_all(undo);
        Ok(())
    }

    // CANVAS-MODEL-004.
    pub fn duplicate_page(
        &mut self,
        page: &str,
        id: &str,
        frames: &BTreeMap<String, String>,
        guides: &BTreeMap<String, String>,
        name: Option<String>,
    ) -> Result<()> {
        let index = self
            .s
            .page_index(page)
            .ok_or_else(|| Error::not_found("page", page))?;
        let source = self.s.pages[index].clone();
        let source_frames: BTreeSet<&String> = source.stack.iter().collect();
        if frames.keys().collect::<BTreeSet<_>>() != source_frames {
            return Err(Error::invalid(
                "frames must map every frame of the page, and only those, to its copy's id",
            ));
        }
        let source_guides: Vec<Guide> = self
            .s
            .guides
            .iter()
            .filter(|g| g.page == page)
            .cloned()
            .collect();
        if guides.keys().collect::<BTreeSet<_>>()
            != source_guides.iter().map(|g| &g.id).collect::<BTreeSet<_>>()
        {
            return Err(Error::invalid(
                "guides must map every guide of the page, and only those, to its copy's id",
            ));
        }
        let mut new_ids = BTreeSet::new();
        for new in std::iter::once(id)
            .chain(frames.values().map(String::as_str))
            .chain(guides.values().map(String::as_str))
        {
            self.check_new_id(new)?;
            if !new_ids.insert(new) {
                return Err(Error::duplicate_id(new));
            }
        }
        if self.s.pages.len() >= MAX_PAGES {
            return Err(Error::too_large(format!(
                "a canvas holds at most {MAX_PAGES} pages"
            )));
        }
        self.frames_limit(frames.len())?;
        if self.s.guides.len() + guides.len() > MAX_GUIDES {
            return Err(Error::too_large(format!(
                "a canvas holds at most {MAX_GUIDES} ruler guides"
            )));
        }
        let name = match name {
            Some(name) => self.check_page_name(&name, None)?,
            None => copy_name(&source.page.name, &self.page_names()),
        };
        let mut stack = Vec::new();
        let mut undo = Vec::new();
        let mut frame_changes = Vec::new();
        for old in &source.stack {
            let new = &frames[old];
            let mut copy = self.copy_frame(old, new);
            id.clone_into(&mut copy.page);
            copy.locked = self.s.frame(old).is_some_and(|f| f.locked);
            undo.splice(0..0, delete_reverse(new, copy.locked));
            stack.push(new.clone());
            self.s.frames.insert(new.clone(), Arc::new(copy));
            self.created(new);
            frame_changes.push(new.clone());
        }
        self.s.pages.insert(
            index + 1,
            PageSlot {
                page: Page {
                    id: id.to_owned(),
                    name,
                    background: source.page.background.clone(),
                    flow_start: source.page.flow_start.as_ref().map(|f| frames[f].clone()),
                },
                stack,
            },
        );
        let change = self.change(ChangeKind::PageCreated).page(id);
        self.record(change);
        for frame in frame_changes {
            let change = self.change(ChangeKind::FrameCreated).page(id).frame(&frame);
            self.record(change);
        }
        for guide in source_guides {
            let new = guides[&guide.id].clone();
            self.s.guides.push(Guide {
                id: new.clone(),
                page: id.to_owned(),
                ..guide
            });
            let change = self.change(ChangeKind::GuideCreated).page(id).id(&new);
            self.record(change);
        }
        undo.push(Op::from(CanvasOp::DeletePage { page: id.into() }));
        self.undo_all(undo);
        // Interactions between the copies point at the copies (CANVAS-PROTO-010).
        let map: std::collections::BTreeMap<String, String> =
            frames.iter().map(|(a, b)| (a.clone(), b.clone())).collect();
        self.remap_targets(&map)
    }

    /// A new frame with `old`'s fields, source, ids and counter: a draft at revision 1, made by
    /// this batch's author, without versions.
    fn copy_frame(&self, old: &str, new: &str) -> Frame {
        let source = self.s.frame(old).expect("checked by the caller");
        Frame {
            id: new.to_owned(),
            revision: 1,
            created_at: self.cx.at,
            created_by: self.cx.author.clone(),
            updated_at: self.cx.at,
            updated_by: self.cx.author.clone(),
            approval: None,
            versions: Vec::new(),
            next_version: 1,
            locked: false,
            ..source.clone()
        }
    }

    // CANVAS-MODEL-005, -006.

    pub fn set_page_background(&mut self, page: &str, color: Option<&str>) -> Result<()> {
        let old = self.page_or_err(page)?.page.background.clone();
        let color = color.map(colour_rgb).transpose()?;
        if color == old {
            return Ok(());
        }
        self.s.page_mut(page).expect("found").page.background = color;
        let change = self
            .change(ChangeKind::PageChanged)
            .page(page)
            .fields(vec!["background".into()]);
        self.record(change);
        self.undo(CanvasOp::SetPageBackground {
            page: page.into(),
            color: old,
        });
        Ok(())
    }

    /// Clears a page's flow start when it is `frame` (CANVAS-MODEL-006), returning its reverse.
    fn clear_flow_start(&mut self, page: &str, frame: &str) -> Option<Op> {
        let slot = self.s.page_mut(page)?;
        if slot.page.flow_start.as_deref() != Some(frame) {
            return None;
        }
        slot.page.flow_start = None;
        let change = self.change(ChangeKind::FlowChanged).page(page);
        self.record(change);
        Some(Op::from(CanvasOp::SetFlowStart {
            page: page.into(),
            frame: Some(frame.into()),
        }))
    }

    // CANVAS-MODEL-008.
    pub fn add_frame(&mut self, op: CanvasOp) -> Result<()> {
        let CanvasOp::AddFrame {
            id,
            page,
            name,
            x,
            y,
            width: wide,
            height: high,
            rotation: turn,
            hidden,
            locked,
            standalone,
            html,
            index,
        } = op
        else {
            unreachable!("called with addFrame");
        };
        self.check_new_id(&id)?;
        let slot = self.page_or_err(&page)?;
        let stack_len = slot.stack.len();
        self.frames_limit(1)?;
        let name = if let Some(name) = name {
            check_name(&name, 100, "frame name")?
        } else {
            next_numbered("Frame", self.s.frames.values().map(|f| f.name.as_str()))
        };
        let wide = width(wide.unwrap_or(640.0))?;
        let high = height(high.unwrap_or(480.0))?;
        let turn = rotation(turn.unwrap_or(0.0))?;
        let auto_x = || {
            self.s
                .page(&page)
                .expect("checked")
                .stack
                .iter()
                .filter_map(|f| self.s.frame(f))
                .map(|f| f.x + f.width)
                .reduce(f64::max)
                .map_or(120.0, |right| right + 80.0)
        };
        let x = x_or_y(x.unwrap_or_else(auto_x), "x")?;
        let y = x_or_y(y.unwrap_or(120.0), "y")?;
        let index = index.unwrap_or(stack_len);
        if index > stack_len {
            return Err(Error::invalid(format!("there is no stack place {index}")));
        }
        let html = html.unwrap_or_default();
        self.written_in(&id, &html)?;
        let doc = if html.is_empty() {
            FrameDoc::empty()
        } else {
            let mut env = crate::html::Env::new(&mut self.meter.budget);
            let (doc, issues) = crate::html::FrameDoc::create(&html, &mut env)?;
            for issue in issues {
                self.issue(Issue {
                    frame: Some(id.clone()),
                    ..issue
                });
            }
            FrameDoc::parsed(doc)
        };
        let locked = locked.unwrap_or(false);
        let frame = Frame {
            id: id.clone(),
            page: page.clone(),
            name,
            x,
            y,
            width: wide,
            height: high,
            rotation: turn,
            hidden: hidden.unwrap_or(false),
            locked,
            standalone: standalone.unwrap_or(false),
            doc,
            revision: 1,
            created_at: self.cx.at,
            created_by: self.cx.author.clone(),
            updated_at: self.cx.at,
            updated_by: self.cx.author.clone(),
            approval: None,
            versions: Vec::new(),
            next_version: 1,
        };
        self.s.frames.insert(id.clone(), Arc::new(frame));
        self.s
            .page_mut(&page)
            .expect("found")
            .stack
            .insert(index, id.clone());
        self.created(&id);
        let change = self.change(ChangeKind::FrameCreated).page(&page).frame(&id);
        self.record(change);
        self.undo_all(delete_reverse(&id, locked));
        // Short forms written into a new frame are expanded (CANVAS-COMP-027).
        self.expand_written(&id)
    }

    // CANVAS-MODEL-009, -010.
    pub fn update_frame(&mut self, op: CanvasOp) -> Result<()> {
        let CanvasOp::UpdateFrame {
            frame: id,
            name,
            x,
            y,
            width: wide,
            height: high,
            rotation: turn,
            hidden,
            locked,
            standalone,
        } = op
        else {
            unreachable!("called with updateFrame");
        };
        let frame = self.frame_or_err(&id)?;
        let others_given = name.is_some()
            || x.is_some()
            || y.is_some()
            || wide.is_some()
            || high.is_some()
            || turn.is_some()
            || standalone.is_some();
        if frame.locked && others_given {
            return Err(crate::error::locked_frame(&id));
        }
        let name = name
            .map(|n| check_name(&n, 100, "frame name"))
            .transpose()?;
        let x = x.map(|v| x_or_y(v, "x")).transpose()?;
        let y = y.map(|v| x_or_y(v, "y")).transpose()?;
        let wide = wide.map(width).transpose()?;
        let high = high.map(height).transpose()?;
        let turn = turn.map(|t| rotation(t.unwrap_or(0.0))).transpose()?;

        let mut fields = Vec::new();
        let mut back = update_op(&id);
        let mut lock_back = update_op(&id);
        let mut has_others = false;
        let mut has_lock = false;
        self.capture_start(&id);
        let page = self.frame_or_err(&id)?.page.clone();
        let new_locked;
        {
            let frame = self.s.frame_mut(&id).expect("found");
            {
                let CanvasOp::UpdateFrame {
                    name: b_name,
                    x: b_x,
                    y: b_y,
                    width: b_w,
                    height: b_h,
                    rotation: b_r,
                    standalone: b_s,
                    ..
                } = &mut back
                else {
                    unreachable!()
                };
                if let Some(v) = name.filter(|v| *v != frame.name) {
                    fields.push("name");
                    *b_name = Some(std::mem::replace(&mut frame.name, v));
                    has_others = true;
                }
                if let Some(v) = x.filter(|v| *v != frame.x) {
                    fields.push("x");
                    *b_x = Some(frame.x);
                    frame.x = v;
                    has_others = true;
                }
                if let Some(v) = y.filter(|v| *v != frame.y) {
                    fields.push("y");
                    *b_y = Some(frame.y);
                    frame.y = v;
                    has_others = true;
                }
                if let Some(v) = wide.filter(|v| *v != frame.width) {
                    fields.push("width");
                    *b_w = Some(frame.width);
                    frame.width = v;
                    has_others = true;
                }
                if let Some(v) = high.filter(|v| *v != frame.height) {
                    fields.push("height");
                    *b_h = Some(frame.height);
                    frame.height = v;
                    has_others = true;
                }
                if let Some(v) = turn.filter(|v| *v != frame.rotation) {
                    fields.push("rotation");
                    *b_r = Some(Some(frame.rotation));
                    frame.rotation = v;
                    has_others = true;
                }
                if let Some(v) = standalone.filter(|v| *v != frame.standalone) {
                    fields.push("standalone");
                    *b_s = Some(frame.standalone);
                    frame.standalone = v;
                    has_others = true;
                }
            }
            {
                let CanvasOp::UpdateFrame {
                    hidden: b_hidden,
                    locked: b_locked,
                    ..
                } = &mut lock_back
                else {
                    unreachable!()
                };
                if let Some(v) = hidden.filter(|v| *v != frame.hidden) {
                    fields.push("hidden");
                    *b_hidden = Some(frame.hidden);
                    frame.hidden = v;
                    has_lock = true;
                }
                if let Some(v) = locked.filter(|v| *v != frame.locked) {
                    fields.push("locked");
                    *b_locked = Some(frame.locked);
                    frame.locked = v;
                    has_lock = true;
                }
            }
            new_locked = frame.locked;
        }
        if fields.is_empty() {
            return Ok(());
        }
        let size = fields.contains(&"width") || fields.contains(&"height");
        self.touch(&id, true);
        if size {
            self.size_changed(&id);
        }
        self.meta(&id, &page, &fields);
        let mut undo = Vec::new();
        if new_locked && has_others {
            undo.extend(has_lock.then_some(Op::from(lock_back)));
            undo.push(Op::from(back));
        } else {
            undo.extend(has_others.then_some(Op::from(back)));
            undo.extend(has_lock.then_some(Op::from(lock_back)));
        }
        self.undo_all(undo);
        Ok(())
    }

    // CANVAS-MODEL-011.
    pub fn delete_frame(&mut self, id: &str) -> Result<()> {
        self.unlocked(id)?;
        if self.s.streams.contains_key(id) {
            self.close_stream(id)?;
        }
        let index = self.s.stack_index(id).unwrap_or(0);
        let frame = self.s.frames.remove(id).expect("found");
        let page = frame.page.clone();
        if let Some(slot) = self.s.page_mut(&page) {
            slot.stack.retain(|f| f != id);
        }
        let mut undo = vec![Op::from(CanvasOp::RestoreFrame {
            frame: Box::new(frame.record()),
            index,
        })];
        let change = self.change(ChangeKind::FrameDeleted).page(&page).frame(id);
        self.record(change);
        if let Some(restore) = self.clear_flow_start(&page, id) {
            undo.push(restore);
        }
        if let Some(restore) = self.remove_threads(|anchor| anchor.frame_id() == Some(id)) {
            undo.push(restore);
        }
        self.undo_all(undo);
        Ok(())
    }

    pub fn restore_frame(&mut self, record: FrameRecord, index: usize) -> Result<()> {
        check_id(&record.id)?;
        if self.s.id_in_use(&record.id) {
            return Err(Error::duplicate_id(&record.id));
        }
        let stack_len = self.page_or_err(&record.page)?.stack.len();
        if index > stack_len {
            return Err(Error::invalid(format!("there is no stack place {index}")));
        }
        self.frames_limit(1)?;
        check_frame_record(&record)?;
        self.written(&record.html)?;
        // A reverse is a write like any other: the inline-data rule (CANVAS-AGENT-021), the
        // applying author as the last editor, and an approval dropped as a source write drops
        // it (CANVAS-AGENT-025).
        // Data the frame held before it was removed this session is held for it again.
        crate::html::check_inline_data(&record.html, self.s.retired.frame(&record.id).as_slice())?;
        let mut frame = Frame::from_record(record);
        frame.revision += 1;
        frame.updated_by = self.cx.author.clone();
        frame.updated_at = self.cx.at;
        if let Some(approval) = frame.approval.as_mut()
            && approval.status == crate::model::ApprovalStatus::ReadyForDev
        {
            approval.status = crate::model::ApprovalStatus::NeedsReview;
        }
        let (id, page, locked) = (frame.id.clone(), frame.page.clone(), frame.locked);
        self.s.frames.insert(id.clone(), Arc::new(frame));
        self.s
            .page_mut(&page)
            .expect("found")
            .stack
            .insert(index, id.clone());
        self.created(&id);
        let change = self
            .change(ChangeKind::FrameRestored)
            .page(&page)
            .frame(&id);
        self.record(change);
        self.undo_all(delete_reverse(&id, locked));
        Ok(())
    }

    // CANVAS-MODEL-012.
    pub fn duplicate_frames(&mut self, copies: &[FrameCopy]) -> Result<()> {
        let mut new_ids = BTreeSet::new();
        let mut planned = Vec::new();
        for copy in copies {
            let source = self.frame_or_err(&copy.frame)?;
            self.check_new_id(&copy.id)?;
            if !new_ids.insert(copy.id.as_str()) {
                return Err(Error::duplicate_id(&copy.id));
            }
            let page = copy.page.clone().unwrap_or_else(|| source.page.clone());
            self.page_or_err(&page)?;
            let name = match &copy.name {
                Some(name) => check_name(name, 100, "frame name")?,
                None => fit_with_suffix(&source.name, " copy", 100),
            };
            let x = x_or_y(copy.x.unwrap_or(source.x + 40.0), "x")?;
            let y = x_or_y(copy.y.unwrap_or(source.y + 40.0), "y")?;
            let order = (
                self.s.page_index(&source.page).unwrap_or(0),
                self.s.stack_index(&copy.frame).unwrap_or(0),
            );
            planned.push((order, copy, page, name, x, y));
        }
        self.frames_limit(copies.len())?;
        let mut undo = Vec::new();
        let mut made = Vec::new();
        for (_, copy, page, name, x, y) in &planned {
            let mut frame = self.copy_frame(&copy.frame, &copy.id);
            frame.page.clone_from(page);
            frame.name.clone_from(name);
            frame.x = *x;
            frame.y = *y;
            self.s.frames.insert(copy.id.clone(), Arc::new(frame));
            self.created(&copy.id);
            made.push((copy.id.clone(), page.clone()));
            undo.splice(0..0, delete_reverse(&copy.id, false));
        }
        crate::de::sort_by_key(&mut planned, |p| p.0);
        for (_, copy, page, ..) in &planned {
            self.s
                .page_mut(page)
                .expect("checked")
                .stack
                .push(copy.id.clone());
        }
        for (id, page) in made {
            let change = self.change(ChangeKind::FrameCreated).page(&page).frame(&id);
            self.record(change);
        }
        self.undo_all(undo);
        // Interactions between the copies point at the copies (CANVAS-PROTO-010).
        let map: std::collections::BTreeMap<String, String> = copies
            .iter()
            .map(|c| (c.frame.clone(), c.id.clone()))
            .collect();
        self.remap_targets(&map)
    }

    // CANVAS-MODEL-013.
    pub fn restack_frames(
        &mut self,
        frames: &[String],
        how: Option<StackMove>,
        index: usize,
    ) -> Result<()> {
        if frames.is_empty() {
            return Err(Error::invalid("name at least one frame"));
        }
        let mut page = None;
        let mut named = BTreeSet::new();
        for id in frames {
            let frame = self.frame_or_err(id)?;
            match &page {
                None => page = Some(frame.page.clone()),
                Some(p) if *p != frame.page => {
                    return Err(Error::invalid("the frames must all be on one page"));
                }
                Some(_) => {}
            }
            if !named.insert(id.as_str()) {
                return Err(Error::invalid(format!("frame {id:?} is named twice")));
            }
        }
        for id in frames {
            self.unlocked(id)?;
        }
        let page = page.expect("at least one frame");
        let old = self.page_or_err(&page)?.stack.clone();
        let moving: Vec<String> = old
            .iter()
            .filter(|f| named.contains(f.as_str()))
            .cloned()
            .collect();
        let others: Vec<String> = old
            .iter()
            .filter(|f| !named.contains(f.as_str()))
            .cloned()
            .collect();
        let new = match how {
            None => {
                if index > others.len() {
                    return Err(Error::invalid(format!("there is no stack place {index}")));
                }
                let mut new = others[..index].to_vec();
                new.extend(moving.iter().cloned());
                new.extend(others[index..].iter().cloned());
                new
            }
            Some(StackMove::Front) => others.iter().chain(&moving).cloned().collect(),
            Some(StackMove::Back) => moving.iter().chain(&others).cloned().collect(),
            Some(StackMove::Forward) => {
                let mut stack = old.clone();
                for i in (0..stack.len()).rev() {
                    if !named.contains(stack[i].as_str()) {
                        continue;
                    }
                    if let Some(j) =
                        (i + 1..stack.len()).find(|&j| !named.contains(stack[j].as_str()))
                    {
                        let f = stack.remove(i);
                        stack.insert(j, f);
                    }
                }
                stack
            }
            Some(StackMove::Backward) => {
                let mut stack = old.clone();
                for i in 0..stack.len() {
                    if !named.contains(stack[i].as_str()) {
                        continue;
                    }
                    if let Some(j) = (0..i).rev().find(|&j| !named.contains(stack[j].as_str())) {
                        let f = stack.remove(i);
                        stack.insert(j, f);
                    }
                }
                stack
            }
        };
        if new == old {
            return Ok(());
        }
        self.s
            .page_mut(&page)
            .expect("found")
            .stack
            .clone_from(&new);
        for id in frames {
            let before = old.iter().position(|f| f == id);
            let after = new.iter().position(|f| f == id);
            // spec: only the named frames whose place changed get a record and a revision.
            if before != after {
                self.touch(id, true);
                let change = self.change(ChangeKind::FrameOrder).page(&page).frame(id);
                self.record(change);
            }
        }
        self.undo_all(restack_reverse(&old, &moving));
        Ok(())
    }

    // CANVAS-MODEL-014.
    pub fn move_frames_to_page(
        &mut self,
        frames: &[String],
        page: &str,
        x: Option<f64>,
        y: Option<f64>,
    ) -> Result<()> {
        if frames.is_empty() {
            return Err(Error::invalid("name at least one frame"));
        }
        self.page_or_err(page)?;
        let mut named = BTreeSet::new();
        let mut order = Vec::new();
        for id in frames {
            let frame = self.unlocked(id)?;
            if frame.page == page {
                return Err(Error::invalid(format!(
                    "frame {id:?} is already on page {page:?}"
                )));
            }
            if !named.insert(id.clone()) {
                return Err(Error::invalid(format!("frame {id:?} is named twice")));
            }
            let key = (
                self.s.page_index(&frame.page).unwrap_or(0),
                self.s.stack_index(id).unwrap_or(0),
            );
            order.push((key, id.clone(), frame.page.clone(), frame.x, frame.y));
        }
        crate::de::sort_by_key(&mut order, |o| o.0);
        let min_x = order.iter().map(|o| o.3).reduce(f64::min).unwrap_or(0.0);
        let min_y = order.iter().map(|o| o.4).reduce(f64::min).unwrap_or(0.0);
        let dx = x.map(|x| x_or_y(x, "x").map(|x| x - min_x)).transpose()?;
        let dy = y.map(|y| y_or(y).map(|y| y - min_y)).transpose()?;
        let mut moved = Vec::new();
        for (_, id, _, fx, fy) in &order {
            let nx = x_or_y(round2(fx + dx.unwrap_or(0.0)), "x")?;
            let ny = x_or_y(round2(fy + dy.unwrap_or(0.0)), "y")?;
            moved.push((nx, ny));
            let _ = id;
        }
        // Old stacks, for the reverse.
        let mut old_pages: Vec<(String, Vec<String>)> = Vec::new();
        for (_, _, old_page, ..) in &order {
            if !old_pages.iter().any(|(p, _)| p == old_page) {
                let stack = self.s.page(old_page).expect("frame's page").stack.clone();
                old_pages.push((old_page.clone(), stack));
            }
        }
        let mut undo = Vec::new();
        let mut positions = Vec::new();
        let mut flows = Vec::new();
        for ((_, id, old_page, fx, fy), (nx, ny)) in order.iter().zip(moved) {
            self.capture_start(id);
            self.s
                .page_mut(old_page)
                .expect("found")
                .stack
                .retain(|f| f != id);
            self.s.page_mut(page).expect("found").stack.push(id.clone());
            let frame = self.s.frame_mut(id).expect("found");
            page.clone_into(&mut frame.page);
            frame.x = nx;
            frame.y = ny;
            let mut fields = vec!["page"];
            let mut back = update_op(id);
            let mut pos_changed = false;
            if let CanvasOp::UpdateFrame { x: bx, y: by, .. } = &mut back {
                if nx != *fx {
                    fields.push("x");
                    *bx = Some(*fx);
                    pos_changed = true;
                }
                if ny != *fy {
                    fields.push("y");
                    *by = Some(*fy);
                    pos_changed = true;
                }
            }
            if pos_changed {
                positions.push(Op::from(back));
            }
            self.touch(id, true);
            self.meta(id, page, &fields);
            let change = self.change(ChangeKind::FrameOrder).page(page).frame(id);
            self.record(change);
            if let Some(flow) = self.clear_flow_start(old_page, id) {
                flows.push(flow);
            }
        }
        for (old_page, stack) in &old_pages {
            let group: Vec<String> = stack
                .iter()
                .filter(|f| named.contains(*f))
                .cloned()
                .collect();
            undo.push(Op::from(CanvasOp::MoveFramesToPage {
                frames: group,
                page: old_page.clone(),
                x: None,
                y: None,
            }));
        }
        undo.extend(positions);
        for (_, stack) in &old_pages {
            let group: Vec<String> = stack
                .iter()
                .filter(|f| named.contains(*f))
                .cloned()
                .collect();
            undo.extend(place_back(stack, &group));
        }
        undo.extend(flows);
        self.undo_all(undo);
        Ok(())
    }

    // CANVAS-MODEL-015.
    pub fn add_guide(
        &mut self,
        id: &str,
        page: &str,
        axis: Axis,
        at: f64,
        index: Option<usize>,
    ) -> Result<()> {
        self.check_new_id(id)?;
        self.page_or_err(page)?;
        if self.s.guides.len() >= MAX_GUIDES {
            return Err(Error::too_large(format!(
                "a canvas holds at most {MAX_GUIDES} ruler guides"
            )));
        }
        let at = x_or_y(at, "a guide's position")?;
        let index = index.unwrap_or(self.s.guides.len());
        if index > self.s.guides.len() {
            return Err(Error::invalid(format!("there is no guide place {index}")));
        }
        self.s.guides.insert(
            index,
            Guide {
                id: id.into(),
                page: page.into(),
                axis,
                at,
            },
        );
        let change = self.change(ChangeKind::GuideCreated).page(page).id(id);
        self.record(change);
        self.undo(CanvasOp::RemoveGuide { guide: id.into() });
        Ok(())
    }

    pub fn move_guide(&mut self, id: &str, at: f64) -> Result<()> {
        let at = x_or_y(at, "a guide's position")?;
        let guide = self
            .s
            .guides
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or_else(|| Error::not_found("guide", id))?;
        if guide.at == at {
            return Ok(());
        }
        let old = guide.at;
        guide.at = at;
        let page = guide.page.clone();
        let change = self
            .change(ChangeKind::GuideChanged)
            .page(&page)
            .id(id)
            .fields(vec!["at".into()]);
        self.record(change);
        self.undo(CanvasOp::MoveGuide {
            guide: id.into(),
            at: old,
        });
        Ok(())
    }

    pub fn remove_guide(&mut self, id: &str) -> Result<()> {
        let index = self
            .s
            .guides
            .iter()
            .position(|g| g.id == id)
            .ok_or_else(|| Error::not_found("guide", id))?;
        let guide = self.s.guides.remove(index);
        let change = self
            .change(ChangeKind::GuideDeleted)
            .page(&guide.page)
            .id(id);
        self.record(change);
        self.undo(CanvasOp::AddGuide {
            id: guide.id,
            page: guide.page,
            axis: guide.axis,
            at: guide.at,
            index: Some(index),
        });
        Ok(())
    }

    // CANVAS-MODEL-016, -017.
    pub fn add_asset(
        &mut self,
        id: &str,
        name: &str,
        mime: &str,
        bytes: &Bytes,
        font: Option<FontFaceInput>,
        index: Option<usize>,
    ) -> Result<()> {
        self.check_new_id(id)?;
        crate::util::check_text_len(name, 255, "file name")?;
        let Bytes::Data(data) = bytes else {
            return Err(Error::invalid("an asset's bytes are missing"));
        };
        let font = face_of(mime, data, font)?;
        let (width, height) = crate::assets::check(mime, data, font.as_ref())?;
        if let Some(face) = &font {
            crate::assets::check_font_unique(&self.s, face, None)?;
        }
        if self.s.assets.len() >= MAX_ASSETS {
            return Err(Error::too_large(format!(
                "a canvas holds at most {MAX_ASSETS} assets"
            )));
        }
        let total: usize = self.s.assets.iter().map(|a| a.bytes.len()).sum();
        if total + data.len() > MAX_ASSET_BYTES {
            return Err(Error::too_large(
                "a canvas's assets are at most 500 MiB together",
            ));
        }
        let index = index.unwrap_or(self.s.assets.len());
        if index > self.s.assets.len() {
            return Err(Error::invalid(format!("there is no asset place {index}")));
        }
        let kind = if font.is_some() {
            ChangeKind::FontCreated
        } else {
            ChangeKind::AssetCreated
        };
        self.s.assets.insert(
            index,
            Arc::new(Asset {
                id: id.into(),
                name: name.into(),
                mime: mime.into(),
                font,
                bytes: data.clone(),
                width,
                height,
            }),
        );
        let change = self.change(kind).id(id);
        self.record(change);
        self.undo(CanvasOp::RemoveAsset { asset: id.into() });
        Ok(())
    }

    pub fn rename_asset(&mut self, id: &str, name: &str) -> Result<()> {
        crate::util::check_text_len(name, 255, "file name")?;
        let asset = self
            .s
            .assets
            .iter_mut()
            .find(|a| a.id == id)
            .ok_or_else(|| Error::not_found("asset", id))?;
        if asset.name == name {
            return Ok(());
        }
        let asset = Arc::make_mut(asset);
        let old = std::mem::replace(&mut asset.name, name.to_owned());
        let kind = if asset.font.is_some() {
            ChangeKind::FontChanged
        } else {
            ChangeKind::AssetChanged
        };
        let change = self.change(kind).id(id).fields(vec!["name".into()]);
        self.record(change);
        self.undo(CanvasOp::RenameAsset {
            asset: id.into(),
            name: old,
        });
        Ok(())
    }

    pub fn remove_asset(&mut self, id: &str) -> Result<()> {
        let index = self
            .s
            .assets
            .iter()
            .position(|a| a.id == id)
            .ok_or_else(|| Error::not_found("asset", id))?;
        if let Some(user) = crate::assets::first_use(&self.s, id) {
            return Err(Error::new(
                "asset_in_use",
                format!("asset {id:?} is used by {user}"),
            ));
        }
        // Its undo adds it back with its bytes: there are none yet.
        if self.s.assets[index].bytes.is_empty() {
            return Err(Error::conflict(format!(
                "asset {id:?}: its bytes are still loading"
            )));
        }
        let asset = self.s.assets.remove(index);
        let kind = if asset.font.is_some() {
            ChangeKind::FontDeleted
        } else {
            ChangeKind::AssetDeleted
        };
        let change = self.change(kind).id(id);
        self.record(change);
        self.undo(CanvasOp::AddAsset {
            id: asset.id.clone(),
            name: asset.name.clone(),
            mime: asset.mime.clone(),
            bytes: Bytes::Data(asset.bytes.clone()),
            font: asset.font.clone().map(Into::into),
            index: Some(index),
        });
        Ok(())
    }

    // CANVAS-MODEL-018, -019.
    pub fn save_version_op(&mut self, frame: &str, label: Option<String>) -> Result<()> {
        self.frame_or_err(frame)?;
        if let Some(label) = &label {
            crate::util::check_text_len(label, 100, "version label")?;
        }
        self.save_version(frame, VersionReason::Saved, label);
        Ok(())
    }

    pub fn restore_version(&mut self, frame_id: &str, version: &str) -> Result<()> {
        let frame = self.unlocked(frame_id)?;
        let saved = frame
            .versions
            .iter()
            .find(|v| v.id == version)
            .cloned()
            .ok_or_else(|| Error::not_found("version", version))?;
        if self.s.streams.contains_key(frame_id) {
            self.close_stream(frame_id)?;
        }
        let frame = self.frame_or_err(frame_id)?;
        let (old_w, old_h, page) = (frame.width, frame.height, frame.page.clone());
        let edit = crate::apply::source_edit(frame.doc.source(), &saved.html);
        self.save_version(frame_id, VersionReason::Restore, None);
        let restore = crate::html::ElementOp::RestoreHtml {
            frame: frame_id.to_owned(),
            edits: vec![edit],
            ids: saved.element_ids.clone(),
        };
        let applied = self.edit_doc(frame_id, Some(Cause::Restore), true, None, |doc, env| {
            doc.apply(&restore, env)
        })?;
        let _ = applied;
        let mut undo = Vec::new();
        if saved.width != old_w || saved.height != old_h {
            self.capture_start(frame_id);
            let frame = self.s.frame_mut(frame_id).expect("found");
            frame.width = saved.width;
            frame.height = saved.height;
            let mut fields = Vec::new();
            let mut back = update_op(frame_id);
            if let CanvasOp::UpdateFrame {
                width: bw,
                height: bh,
                ..
            } = &mut back
            {
                if saved.width != old_w {
                    fields.push("width");
                    *bw = Some(old_w);
                }
                if saved.height != old_h {
                    fields.push("height");
                    *bh = Some(old_h);
                }
            }
            self.size_changed(frame_id);
            self.touch(frame_id, true);
            self.meta(frame_id, &page, &fields);
            undo.push(Op::from(back));
        }
        self.undo_all(undo);
        Ok(())
    }
}

fn y_or(value: f64) -> Result<f64> {
    x_or_y(value, "y")
}

/// The reverse of a restack: the named frames to the front, then each put back at its old
/// place, lowest first. The other frames keep their order throughout, so this is exact.
fn restack_reverse(old: &[String], moving: &[String]) -> Vec<Op> {
    let mut ops = vec![Op::from(CanvasOp::RestackFrames {
        frames: moving.to_vec(),
        r#move: StackMove::Front,
    })];
    ops.extend(place_back(old, moving));
    ops
}

/// With `moving` at the front of the stack and the others in their old order, puts each back at
/// its place in `old`.
fn place_back(old: &[String], moving: &[String]) -> Vec<Op> {
    let mut places: Vec<(usize, &String)> = moving
        .iter()
        .filter_map(|f| old.iter().position(|o| o == f).map(|i| (i, f)))
        .collect();
    crate::de::sort(&mut places);
    places
        .into_iter()
        .map(|(index, frame)| {
            Op::from(CanvasOp::PlaceFrames {
                frames: vec![frame.clone()],
                index,
            })
        })
        .collect()
}

/// A font asset's face (CANVAS-MODEL-017): the parts given, the rest read from the file. A
/// picture or video keeps `font` as given, for `assets::check` to refuse.
fn face_of(mime: &str, bytes: &[u8], given: Option<FontFaceInput>) -> Result<Option<FontFace>> {
    if !crate::assets::is_font_mime(mime) {
        return Ok(given.map(|g| FontFace {
            family: g.family.unwrap_or_default(),
            weight: g.weight.unwrap_or_default(),
            style: g.style.unwrap_or(crate::model::FontStyle::Normal),
            variation_settings: g.variation_settings,
        }));
    }
    let given = given.unwrap_or_default();
    if let (Some(family), Some(weight), Some(style)) =
        (given.family.clone(), given.weight.clone(), given.style)
    {
        return Ok(Some(FontFace {
            family,
            weight,
            style,
            variation_settings: given.variation_settings,
        }));
    }
    let read = crate::fontfile::read(mime, bytes).unwrap_or_default();
    let missing = |what: &str| {
        Error::invalid(format!(
            "a font asset names its font face: the file's {what} was not read{}, so give it in \
             font {{ family, weight, style }}",
            if mime == "font/woff2" {
                " (a WOFF2 file is not read for its face)"
            } else {
                ""
            }
        ))
    };
    Ok(Some(FontFace {
        family: given
            .family
            .or(read.family)
            .ok_or_else(|| missing("family"))?,
        weight: given
            .weight
            .or(read.weight)
            .ok_or_else(|| missing("weight"))?,
        style: given.style.or(read.style).ok_or_else(|| missing("style"))?,
        variation_settings: given.variation_settings,
    }))
}

/// Checks a frame record's fields (CANVAS-MODEL-007), as `restoreFrame` and the file need.
pub fn check_frame_record(r: &FrameRecord) -> Result<()> {
    use crate::model::{MAX_SOURCE_BYTES, MAX_VERSIONS};
    let at = |what: &str, e: Error| {
        Error::new(
            e.code(),
            format!("frame {:?}: {what}: {}", r.id, e.message()),
        )
    };
    check_id(&r.id).map_err(|e| at("id", e))?;
    if check_name(&r.name, 100, "frame name").map_err(|e| at("name", e))? != r.name {
        return Err(Error::invalid(format!(
            "frame {:?}: its name has white space around it",
            r.id
        )));
    }
    let range = |value: f64, min: f64, max: f64, what: &str| {
        if value.is_finite() && value >= min && value <= max {
            Ok(())
        } else {
            Err(Error::invalid(format!(
                "frame {:?}: {what} is out of its range",
                r.id
            )))
        }
    };
    range(r.x, -1e6, 1e6, "x")?;
    range(r.y, -1e6, 1e6, "y")?;
    range(r.width, 1.0, 30_000.0, "width")?;
    range(r.height, 1.0, 100_000.0, "height")?;
    if !(r.rotation.is_finite() && r.rotation > -180.0 && r.rotation <= 180.0) {
        return Err(Error::invalid(format!(
            "frame {:?}: rotation is out of its range",
            r.id
        )));
    }
    if r.html.len() > MAX_SOURCE_BYTES {
        return Err(Error::too_large(format!(
            "frame {:?}: its source is over {MAX_SOURCE_BYTES} bytes",
            r.id
        )));
    }
    if r.next_element_id == 0 || r.revision == 0 || r.next_version == 0 {
        return Err(Error::invalid(format!("frame {:?}: a counter is 0", r.id)));
    }
    r.created_by.check().map_err(|e| at("createdBy", e))?;
    r.updated_by.check().map_err(|e| at("updatedBy", e))?;
    if let Some(approval) = &r.approval {
        approval.by.check().map_err(|e| at("approval", e))?;
        if let Some(via) = &approval.via {
            via.check().map_err(|e| at("approval", e))?;
        }
    }
    if r.versions.len() > MAX_VERSIONS {
        return Err(Error::invalid(format!(
            "frame {:?} keeps more than {MAX_VERSIONS} versions",
            r.id
        )));
    }
    let mut ids = std::collections::BTreeSet::new();
    let mut total = 0usize;
    for v in &r.versions {
        total = total.saturating_add(v.html.len());
        if v.html.len() > MAX_SOURCE_BYTES || total > crate::model::MAX_VERSION_BYTES {
            return Err(Error::too_large(format!(
                "frame {:?}: its versions are over {} bytes of source together",
                r.id,
                crate::model::MAX_VERSION_BYTES
            )));
        }
        let fits = (1.0..=30_000.0).contains(&v.width) && (1.0..=100_000.0).contains(&v.height);
        if !fits {
            return Err(Error::invalid(format!(
                "frame {:?}: version {:?}'s size is out of its range",
                r.id, v.id
            )));
        }
        let n =
            v.id.strip_prefix('v')
                .filter(|d| !d.starts_with('0'))
                .and_then(|d| d.parse::<u64>().ok())
                .filter(|&n| n >= 1 && n < r.next_version);
        if n.is_none() || !ids.insert(v.id.clone()) {
            return Err(Error::invalid(format!(
                "frame {:?}: {:?} is not a version id it issued",
                r.id, v.id
            )));
        }
        v.saved_by.check().map_err(|e| at("version", e))?;
        if let Some(label) = &v.label {
            crate::util::check_text_len(label, 100, "version label")
                .map_err(|e| at("version", e))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_model_004_copy_names() {
        assert_eq!(copy_name("Home", &["Home"]), "Home copy");
        assert_eq!(copy_name("Home", &["Home", "home COPY"]), "Home copy 2");
        let long = "x".repeat(100);
        let name = copy_name(&long, &[&long]);
        assert_eq!(name.len(), 100);
        assert!(name.ends_with(" copy"));
    }
}
