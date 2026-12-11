//! Versioned chunked binary checkpointing for [`Canvas`].
//!
//! Layout:
//! - **Manifest** (`kind::CANVAS_MANIFEST`): canvas kind, revision, pages + frame stacks, guides,
//!   assets metadata (ID, name, MIME, font, dimensions, optional SHA-256 ref — no raw bytes),
//!   comments, links, anchors, removed anchors, tokens/themes, components/publication, storybook,
//!   and per-frame metadata.
//! - **Per-frame chunks** (`c:f:{frame_id}`, `kind::CANVAS_FRAME`): raw UTF-8 HTML source bytes,
//!   packed `[u32; 2]` `id_runs`, `next_element_id`, `next_version`, and frame versions.
//!   Zero JSON escaping, zero HTML parsing on load (preserves lazy parse!).

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use usual_base::bin::{BinReader, BinWriter, kind};
use usual_base::{
    Assets, CheckpointDelta, ChunkedCheckpoint, Error as BaseError, Result as BaseResult,
};

use crate::Canvas;
use crate::comments::Thread;
use crate::components::Components;
use crate::context::{Author, AuthorKind};
use crate::doc::FrameDoc;
use crate::links::{Anchor, Link};
use crate::model::{
    Approval, ApprovalStatus, Asset, Axis, FontFace, FontStyle, Frame, Guide, Kind, Page, PageSlot,
    State, Version, VersionReason,
};
use crate::tokens::Tokens;

fn frame_key(id: &str) -> String {
    format!("c:f:{id}")
}

impl Canvas {
    /// Returns whether the canvas has unsaved mutations since creation or the last `checkpoint_dirty`.
    #[must_use]
    pub fn is_dirty(&self) -> bool {
        <Self as ChunkedCheckpoint>::is_dirty(self)
    }
}

impl ChunkedCheckpoint for Canvas {
    fn is_dirty(&self) -> bool {
        self.manifest_dirty
            || self.dirty_frames.as_ref().is_none_or(|f| !f.is_empty())
            || !self.deleted_frames.is_empty()
    }

    fn checkpoint_full(&self) -> CheckpointDelta {
        let state = self.state();
        let manifest = encode_manifest(state);
        let mut dirty = Vec::with_capacity(state.frames.len());
        for (id, frame) in &state.frames {
            dirty.push((frame_key(id), encode_frame_chunk(frame)));
        }
        CheckpointDelta {
            manifest,
            dirty,
            deleted: Vec::new(),
        }
    }

    fn checkpoint_dirty(&mut self) -> CheckpointDelta {
        let manifest = encode_manifest(self.state());
        let dirty_ids: Vec<String> = match self.dirty_frames.take() {
            None => self.state().frames.keys().cloned().collect(),
            Some(set) => set.into_iter().collect(),
        };
        let mut dirty = Vec::with_capacity(dirty_ids.len());
        for id in dirty_ids {
            if let Some(frame) = self.state().frames.get(&id) {
                dirty.push((frame_key(&id), encode_frame_chunk(frame)));
            }
        }
        let mut deleted_set = std::mem::take(&mut self.deleted_frames);
        deleted_set.retain(|id| !self.state().frames.contains_key(id));
        let deleted = deleted_set.into_iter().map(|id| frame_key(&id)).collect();
        self.dirty_frames = Some(BTreeSet::new());
        self.manifest_dirty = false;
        CheckpointDelta {
            manifest,
            dirty,
            deleted,
        }
    }

    fn from_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> BaseResult<Self> {
        Self::from_checkpoint_with_assets(manifest, chunks, None)
    }
}

impl Canvas {
    /// Restores a [`Canvas`] from a binary checkpoint, optionally hydrating asset bytes by their
    /// SHA-256 reference from `assets`.
    pub fn from_checkpoint_with_assets<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        asset_store: Option<&Assets>,
    ) -> BaseResult<Self> {
        let mut r = BinReader::new(manifest);
        r.read_header(kind::CANVAS_MANIFEST)?;

        let canvas_kind = match r.read_u8()? {
            0 => Kind::Canvas,
            1 => Kind::Html,
            other => {
                return Err(BaseError::invalid_file(format!(
                    "invalid canvas kind {other}"
                )));
            }
        };
        let revision = r.read_u64_var()?;

        let pages = r.read_vec(|r| {
            let page = Page {
                id: r.read_string()?,
                name: r.read_string()?,
                background: r.read_opt(BinReader::read_string)?,
                flow_start: r.read_opt(BinReader::read_string)?,
            };
            let stack = r.read_vec(BinReader::read_string)?;
            Ok(PageSlot { page, stack })
        })?;

        let guides = r.read_vec(read_guide)?;

        let assets = r.read_vec(|r| {
            let id = r.read_string()?;
            let name = r.read_string()?;
            let mime = r.read_string()?;
            let font = r.read_opt(read_font_face)?;
            let width = r.read_opt(BinReader::read_u32_var)?;
            let height = r.read_opt(BinReader::read_u32_var)?;
            let sha256 = r.read_opt(BinReader::read_string)?;
            let bytes: Arc<[u8]> = sha256
                .as_deref()
                .and_then(|sha| asset_store.and_then(|s| s.get(sha)))
                .map_or_else(|| Arc::from([]), Arc::from);
            Ok(Arc::new(Asset {
                id,
                name,
                mime,
                font,
                bytes,
                width,
                height,
            }))
        })?;

        let components = Components {
            components: read_vec_json(&mut r)?,
            publication: read_opt_json(&mut r)?,
        };
        let tokens = Tokens {
            tokens: read_vec_json(&mut r)?,
            themes: read_vec_json(&mut r)?,
        };
        let comments: Vec<Arc<Thread>> = read_vec_json::<Thread>(&mut r)?
            .into_iter()
            .map(Arc::new)
            .collect();
        let links: Vec<Link> = read_vec_json(&mut r)?;
        let anchors = r.read_vec(read_anchor)?;
        let removed_anchors: BTreeSet<String> =
            r.read_vec(BinReader::read_string)?.into_iter().collect();
        let storybook: Vec<serde_json::Value> = read_vec_json(&mut r)?;

        let frame_count = r.read_usize()?;
        let mut frames = BTreeMap::new();
        for _ in 0..frame_count {
            let id = r.read_string()?;
            let page = r.read_string()?;
            let name = r.read_string()?;
            let x = r.read_f64()?;
            let y = r.read_f64()?;
            let width = r.read_f64()?;
            let height = r.read_f64()?;
            let rotation = r.read_f64()?;
            let hidden = r.read_bool()?;
            let locked = r.read_bool()?;
            let standalone = r.read_bool()?;
            let frame_rev = r.read_u64_var()?;
            let created_at = r.read_u64_var()?;
            let created_by = read_author(&mut r)?;
            let updated_at = r.read_u64_var()?;
            let updated_by = read_author(&mut r)?;
            let approval = r.read_opt(read_approval)?;

            let key = frame_key(&id);
            let chunk_bytes = chunks(&key).ok_or_else(|| {
                BaseError::invalid_file(format!("missing canvas frame chunk {key:?}"))
            })?;
            let (doc, versions, next_version) = decode_frame_chunk(chunk_bytes)?;

            frames.insert(
                id.clone(),
                Arc::new(Frame {
                    id,
                    page,
                    name,
                    x,
                    y,
                    width,
                    height,
                    rotation,
                    hidden,
                    locked,
                    standalone,
                    doc,
                    revision: frame_rev,
                    created_at,
                    created_by,
                    updated_at,
                    updated_by,
                    approval,
                    versions,
                    next_version,
                }),
            );
        }
        r.finish()?;

        let state = State {
            kind: canvas_kind,
            revision,
            pages,
            frames,
            guides,
            assets,
            components: Arc::new(components),
            tokens: Arc::new(tokens),
            libraries: Arc::new(Vec::new()),
            library_assets: Arc::new(Vec::new()),
            comments,
            links,
            anchors,
            removed_anchors,
            storybook,
            streams: BTreeMap::new(),
            parsed: Arc::default(),
            memory: BTreeMap::new(),
            retired: crate::model::Retired::default(),
        };
        Ok(Self::from_clean_state(state))
    }
}

fn encode_manifest(state: &State) -> Vec<u8> {
    let mut w = BinWriter::with_capacity(512 + state.frames.len() * 128);
    w.write_header(kind::CANVAS_MANIFEST);

    w.write_u8(match state.kind {
        Kind::Canvas => 0,
        Kind::Html => 1,
    });
    w.write_u64_var(state.revision);

    w.write_slice(&state.pages, |w, slot| {
        w.write_str(&slot.page.id);
        w.write_str(&slot.page.name);
        w.write_opt(slot.page.background.as_ref(), |w, s| w.write_str(s));
        w.write_opt(slot.page.flow_start.as_ref(), |w, s| w.write_str(s));
        w.write_slice(&slot.stack, |w, id| w.write_str(id));
    });

    w.write_slice(&state.guides, write_guide);

    w.write_slice(&state.assets, |w, a| {
        w.write_str(&a.id);
        w.write_str(&a.name);
        w.write_str(&a.mime);
        w.write_opt(a.font.as_ref(), write_font_face);
        w.write_opt(a.width.as_ref(), |w, &v| w.write_u32_var(v));
        w.write_opt(a.height.as_ref(), |w, &v| w.write_u32_var(v));
        let sha = (!a.bytes.is_empty()).then(|| usual_base::asset::id(&a.bytes));
        w.write_opt(sha.as_ref(), |w, s| w.write_str(s));
    });

    write_vec_json(&mut w, &state.components.components);
    write_opt_json(&mut w, state.components.publication.as_ref());
    write_vec_json(&mut w, &state.tokens.tokens);
    write_vec_json(&mut w, &state.tokens.themes);
    let comments_ref: Vec<&Thread> = state.comments.iter().map(AsRef::as_ref).collect();
    write_vec_json(&mut w, &comments_ref);
    write_vec_json(&mut w, &state.links);
    w.write_slice(&state.anchors, write_anchor);
    w.write_usize(state.removed_anchors.len());
    for id in &state.removed_anchors {
        w.write_str(id);
    }
    write_vec_json(&mut w, &state.storybook);

    w.write_usize(state.frames.len());
    for frame in state.frames.values() {
        w.write_str(&frame.id);
        w.write_str(&frame.page);
        w.write_str(&frame.name);
        w.write_f64(frame.x);
        w.write_f64(frame.y);
        w.write_f64(frame.width);
        w.write_f64(frame.height);
        w.write_f64(frame.rotation);
        w.write_bool(frame.hidden);
        w.write_bool(frame.locked);
        w.write_bool(frame.standalone);
        w.write_u64_var(frame.revision);
        w.write_u64_var(frame.created_at);
        write_author(&mut w, &frame.created_by);
        w.write_u64_var(frame.updated_at);
        write_author(&mut w, &frame.updated_by);
        w.write_opt(frame.approval.as_ref(), write_approval);
    }

    w.into_bytes()
}

fn encode_frame_chunk(frame: &Frame) -> Vec<u8> {
    let source = frame.doc.source();
    let runs = frame.doc.runs();
    let mut w = BinWriter::with_capacity(32 + source.len() + runs.len() * 6);
    w.write_header(kind::CANVAS_FRAME);
    w.write_str(source);
    write_runs(&mut w, &runs);
    w.write_u32_var(frame.doc.next_element_id());
    w.write_u64_var(frame.next_version);
    w.write_slice(&frame.versions, |w, v| {
        w.write_str(&v.id);
        w.write_u64_var(v.saved_at);
        write_author(w, &v.saved_by);
        w.write_u8(match v.reason {
            VersionReason::Replace => 0,
            VersionReason::Stream => 1,
            VersionReason::Restore => 2,
            VersionReason::Saved => 3,
        });
        w.write_opt(v.label.as_ref(), |w, s| w.write_str(s));
        w.write_f64(v.width);
        w.write_f64(v.height);
        w.write_str(&v.html);
        write_runs(w, &v.element_ids);
    });
    w.into_bytes()
}

fn decode_frame_chunk(bytes: &[u8]) -> BaseResult<(FrameDoc, Vec<Arc<Version>>, u64)> {
    let mut r = BinReader::new(bytes);
    r.read_header(kind::CANVAS_FRAME)?;
    let html = r.read_string()?;
    let runs = read_runs(&mut r)?;
    let next_element_id = r.read_u32_var()?;
    let next_version = r.read_u64_var()?;
    let versions = r.read_vec(|r| {
        let id = r.read_string()?;
        let saved_at = r.read_u64_var()?;
        let saved_by = read_author(r)?;
        let reason = match r.read_u8()? {
            0 => VersionReason::Replace,
            1 => VersionReason::Stream,
            2 => VersionReason::Restore,
            3 => VersionReason::Saved,
            other => {
                return Err(BaseError::invalid_file(format!(
                    "invalid VersionReason {other}"
                )));
            }
        };
        let label = r.read_opt(BinReader::read_string)?;
        let width = r.read_f64()?;
        let height = r.read_f64()?;
        let v_html = r.read_string()?;
        let element_ids = read_runs(r)?;
        Ok(Arc::new(Version {
            id,
            saved_at,
            saved_by,
            reason,
            label,
            width,
            height,
            html: v_html,
            element_ids,
        }))
    })?;
    r.finish()?;
    Ok((
        FrameDoc::stored(html, runs, next_element_id),
        versions,
        next_version,
    ))
}

fn write_runs(w: &mut BinWriter, runs: &[[u32; 2]]) {
    w.write_usize(runs.len());
    for &[start, len] in runs {
        w.write_u32_var(start);
        w.write_u32_var(len);
    }
}

fn read_runs(r: &mut BinReader<'_>) -> BaseResult<Vec<[u32; 2]>> {
    r.read_vec(|r| Ok([r.read_u32_var()?, r.read_u32_var()?]))
}

fn write_author(w: &mut BinWriter, a: &Author) {
    w.write_str(&a.id);
    w.write_u8(match a.kind {
        AuthorKind::Person => 0,
        AuthorKind::Agent => 1,
    });
    w.write_str(&a.name);
}

fn read_author(r: &mut BinReader<'_>) -> BaseResult<Author> {
    let id = r.read_string()?;
    let kind = match r.read_u8()? {
        0 => AuthorKind::Person,
        1 => AuthorKind::Agent,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid AuthorKind {other}"
            )));
        }
    };
    let name = r.read_string()?;
    Ok(Author { id, kind, name })
}

fn write_approval(w: &mut BinWriter, a: &Approval) {
    w.write_u8(match a.status {
        ApprovalStatus::ReadyForDev => 0,
        ApprovalStatus::NeedsReview => 1,
    });
    write_author(w, &a.by);
    w.write_opt(a.via.as_ref(), write_author);
    w.write_u64_var(a.at);
    w.write_u64_var(a.revision);
}

fn read_approval(r: &mut BinReader<'_>) -> BaseResult<Approval> {
    let status = match r.read_u8()? {
        0 => ApprovalStatus::ReadyForDev,
        1 => ApprovalStatus::NeedsReview,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid ApprovalStatus {other}"
            )));
        }
    };
    let by = read_author(r)?;
    let via = r.read_opt(read_author)?;
    let at = r.read_u64_var()?;
    let revision = r.read_u64_var()?;
    Ok(Approval {
        status,
        by,
        via,
        at,
        revision,
    })
}

fn write_guide(w: &mut BinWriter, g: &Guide) {
    w.write_str(&g.id);
    w.write_str(&g.page);
    w.write_u8(match g.axis {
        Axis::Vertical => 0,
        Axis::Horizontal => 1,
    });
    w.write_f64(g.at);
}

fn read_guide(r: &mut BinReader<'_>) -> BaseResult<Guide> {
    let id = r.read_string()?;
    let page = r.read_string()?;
    let axis = match r.read_u8()? {
        0 => Axis::Vertical,
        1 => Axis::Horizontal,
        other => return Err(BaseError::invalid_file(format!("invalid Axis {other}"))),
    };
    let at = r.read_f64()?;
    Ok(Guide { id, page, axis, at })
}

fn write_font_face(w: &mut BinWriter, f: &FontFace) {
    w.write_str(&f.family);
    w.write_str(&f.weight);
    w.write_u8(match f.style {
        FontStyle::Normal => 0,
        FontStyle::Italic => 1,
    });
    w.write_opt(f.variation_settings.as_ref(), |w, s| w.write_str(s));
}

fn read_font_face(r: &mut BinReader<'_>) -> BaseResult<FontFace> {
    let family = r.read_string()?;
    let weight = r.read_string()?;
    let style = match r.read_u8()? {
        0 => FontStyle::Normal,
        1 => FontStyle::Italic,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid FontStyle {other}"
            )));
        }
    };
    let variation_settings = r.read_opt(BinReader::read_string)?;
    Ok(FontFace {
        family,
        weight,
        style,
        variation_settings,
    })
}

fn write_anchor(w: &mut BinWriter, a: &Anchor) {
    w.write_str(&a.id);
    w.write_str(&a.name);
    w.write_str(&a.frame);
    w.write_str(&a.element);
}

fn read_anchor(r: &mut BinReader<'_>) -> BaseResult<Anchor> {
    Ok(Anchor {
        id: r.read_string()?,
        name: r.read_string()?,
        frame: r.read_string()?,
        element: r.read_string()?,
    })
}

fn write_opt_json<T: serde::Serialize>(w: &mut BinWriter, opt: Option<&T>) {
    match opt {
        None => w.write_u8(0),
        Some(v) => {
            w.write_u8(1);
            let json = serde_json::to_string(v).expect("canvas manifest field always serializes");
            w.write_str(&json);
        }
    }
}

fn read_opt_json<T: for<'de> serde::Deserialize<'de>>(
    r: &mut BinReader<'_>,
) -> BaseResult<Option<T>> {
    match r.read_u8()? {
        0 => Ok(None),
        1 => {
            let s = r.read_str()?;
            let v = serde_json::from_str(s).map_err(|e| BaseError::invalid_file(e.to_string()))?;
            Ok(Some(v))
        }
        other => Err(BaseError::invalid_file(format!(
            "invalid optional JSON tag {other}"
        ))),
    }
}

fn write_vec_json<T: serde::Serialize>(w: &mut BinWriter, items: &[T]) {
    if items.is_empty() {
        w.write_u8(0);
    } else {
        w.write_u8(1);
        let json = serde_json::to_string(items).expect("canvas manifest list always serializes");
        w.write_str(&json);
    }
}

fn read_vec_json<T: for<'de> serde::Deserialize<'de>>(r: &mut BinReader<'_>) -> BaseResult<Vec<T>> {
    match r.read_u8()? {
        0 => Ok(Vec::new()),
        1 => {
            let s = r.read_str()?;
            serde_json::from_str(s).map_err(|e| BaseError::invalid_file(e.to_string()))
        }
        other => Err(BaseError::invalid_file(format!(
            "invalid list JSON tag {other}"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use usual_base::{ChunkedCheckpoint, decode_checkpoint, encode_checkpoint};

    use crate::html::{ElementOp, ElementRef};
    use crate::{Author, AuthorKind, Canvas, CanvasOp, Context, Op};

    fn cx() -> Context {
        Context::new(
            Author {
                id: "u1".into(),
                kind: AuthorKind::Person,
                name: "Ada".into(),
            },
            1_700_000_000_000,
        )
    }

    #[test]
    fn full_incremental_dirty_and_lazy_parse_roundtrip() {
        let mut canvas = Canvas::new();
        canvas
            .apply(
                vec![
                    Op::from(CanvasOp::AddFrame {
                        id: "f1".into(),
                        page: "p1".into(),
                        name: Some("Hero".into()),
                        x: Some(0.0),
                        y: Some(0.0),
                        width: Some(800.0),
                        height: Some(600.0),
                        rotation: None,
                        hidden: None,
                        locked: None,
                        standalone: None,
                        html: Some("<div id=\"a\">Hello</div>".into()),
                        index: None,
                    }),
                    Op::from(CanvasOp::AddFrame {
                        id: "f2".into(),
                        page: "p1".into(),
                        name: Some("Footer".into()),
                        x: Some(900.0),
                        y: Some(0.0),
                        width: Some(800.0),
                        height: Some(200.0),
                        rotation: None,
                        hidden: None,
                        locked: None,
                        standalone: None,
                        html: Some("<footer>Bottom</footer>".into()),
                        index: None,
                    }),
                ],
                &cx(),
            )
            .unwrap();

        let packed = encode_checkpoint(&canvas);
        let restored: Canvas = decode_checkpoint(&packed).unwrap();
        assert_eq!(
            restored.parse_count(),
            0,
            "cold restore must preserve lazy parse"
        );
        assert_eq!(
            canvas.to_json(false).unwrap(),
            restored.to_json(false).unwrap()
        );

        let mut store = BTreeMap::new();
        let d0 = canvas.checkpoint_dirty();
        assert_eq!(d0.dirty.len(), 2);
        for (k, v) in d0.dirty {
            store.insert(k, v);
        }

        // Fast-path single HTML edit on f1: must dirty ONLY c:f:f1!
        canvas
            .apply(
                vec![Op::from(ElementOp::SetAttribute {
                    frame: "f1".into(),
                    element: ElementRef::Id("e1".into()),
                    name: "data-v".into(),
                    value: Some("42".into()),
                })],
                &cx(),
            )
            .unwrap();
        let d1 = canvas.checkpoint_dirty();
        assert_eq!(d1.dirty.len(), 1);
        assert_eq!(d1.dirty[0].0, "c:f:f1");
        assert!(d1.deleted.is_empty());
        for (k, v) in d1.dirty {
            store.insert(k, v);
        }

        let r1 =
            Canvas::from_checkpoint(&d1.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(r1.parse_count(), 0);
        assert_eq!(canvas.to_json(false).unwrap(), r1.to_json(false).unwrap());

        // Delete f2 and undo: must emit deleted then re-emit dirty.
        let del = canvas
            .apply(
                vec![Op::from(CanvasOp::DeleteFrame { frame: "f2".into() })],
                &cx(),
            )
            .unwrap();
        let d2 = canvas.checkpoint_dirty();
        assert_eq!(d2.deleted, vec!["c:f:f2".to_owned()]);
        for k in &d2.deleted {
            store.remove(k);
        }
        let r2 =
            Canvas::from_checkpoint(&d2.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(canvas.to_json(false).unwrap(), r2.to_json(false).unwrap());

        canvas.apply(del.reverse, &cx()).unwrap();
        let d3 = canvas.checkpoint_dirty();
        assert!(d3.dirty.iter().any(|(k, _)| k == "c:f:f2"));
        assert!(d3.deleted.is_empty());
        for (k, v) in d3.dirty {
            store.insert(k, v);
        }
        let r3 =
            Canvas::from_checkpoint(&d3.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(canvas.to_json(false).unwrap(), r3.to_json(false).unwrap());
    }
}
