//! Versioned chunked binary checkpointing for [`Deck`].
//!
//! Layout:
//! - **Manifest** (`kind::SLIDES_MANIFEST`): revision, slide/notes sizes, themes, masters/layouts,
//!   sections, custom shows, notes/handout masters, assets metadata (ID, path, content-type,
//!   SHA-256 ref — no raw bytes), comment/modern authors, show settings, table styles, properties,
//!   presentation, kept parts, charts, package metadata, and ordered list of active slide IDs.
//! - **Per-slide chunks** (`p:s:{slide_id}`, `kind::SLIDES_SLIDE`): compact slide payload
//!   including revision, `SlideXml`, relationships, notes, and comments/threads.
//!   Tracks dirty slide IDs on `apply` so editing 1 slide writes ONLY that 1 slide's chunk!

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};
use usual_base::bin::{BinReader, BinWriter, kind};
use usual_base::{
    Assets, CheckpointDelta, ChunkedCheckpoint, Error as BaseError, FxBuildHasher, FxHashMap,
    FxHashSet, Result as BaseResult,
};
use usual_drawingml::table::TableStyleList;
use usual_drawingml::xml::Kept;

use crate::chart::ChartPart;
use crate::model::{
    Asset, CustomShow, Deck, KeptPart, Master, NotesMaster, NotesSize, Package, Part, Section,
    Slide, SlideSize, Theme,
};
use crate::pml::{
    CommentAuthorListXml, CorePropsXml, ModernAuthorListXml, PresentationPropsXml, PresentationXml,
};

fn slide_key(id: &str) -> String {
    format!("p:s:{id}")
}

impl Deck {
    pub(crate) fn record_slide_dirty_diff(&mut self, before: &Self) {
        let mut prev: FxHashMap<&str, &Arc<Slide>> =
            FxHashMap::with_capacity_and_hasher(before.slides.len(), FxBuildHasher);
        for s in &before.slides {
            prev.insert(s.id.as_str(), s);
        }
        let mut active: FxHashSet<&str> =
            FxHashSet::with_capacity_and_hasher(self.slides.len(), FxBuildHasher);
        for s in &self.slides {
            active.insert(s.id.as_str());
            let unchanged = prev
                .get(s.id.as_str())
                .is_some_and(|old| Arc::ptr_eq(old, s));
            if !unchanged {
                self.deleted_slides.remove(&s.id);
                if let Some(dirty) = &mut self.dirty_slides {
                    dirty.insert(s.id.clone());
                }
            }
        }
        for old in &before.slides {
            if !active.contains(old.id.as_str()) {
                self.deleted_slides.insert(old.id.clone());
                if let Some(dirty) = &mut self.dirty_slides {
                    dirty.remove(&old.id);
                }
            }
        }
    }

    /// Restores a [`Deck`] from a binary checkpoint, optionally hydrating asset bytes by their
    /// SHA-256 reference from `asset_store`.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any referenced slide chunk is missing or corrupt.
    pub fn from_checkpoint_with_assets<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
        asset_store: Option<&Assets>,
    ) -> BaseResult<Self> {
        let mut r = BinReader::new(manifest);
        r.read_header(kind::SLIDES_MANIFEST)?;

        let revision = r.read_u64_var()?;
        let size = SlideSize {
            width: r.read_i64_var()?,
            height: r.read_i64_var()?,
            kind: r.read_opt(BinReader::read_string)?,
        };
        let notes_size = NotesSize {
            width: r.read_i64_var()?,
            height: r.read_i64_var()?,
        };

        let meta_str = r.read_str()?;
        let meta: ManifestMeta =
            serde_json::from_str(meta_str).map_err(|e| BaseError::invalid_file(e.to_string()))?;

        let mut assets = r.read_vec(|r| {
            let id = r.read_string()?;
            let path = r.read_string()?;
            let content_type = r.read_string()?;
            let sha256 = r.read_string()?;
            let bytes: Arc<[u8]> = asset_store
                .and_then(|s| s.get(&sha256))
                .map_or_else(|| Arc::from([]), Arc::from);
            Ok(Asset {
                id,
                path,
                content_type,
                sha256,
                bytes,
            })
        })?;
        assets.shrink_to_fit();

        let slide_ids = r.read_vec(BinReader::read_string)?;
        r.finish()?;

        let mut slides = Vec::with_capacity(slide_ids.len());
        for id in slide_ids {
            let key = slide_key(&id);
            let bytes = chunks(&key)
                .ok_or_else(|| BaseError::invalid_file(format!("missing slides chunk {key:?}")))?;
            slides.push(Arc::new(decode_slide_chunk(bytes)?));
        }

        Ok(Self {
            revision,
            size,
            notes_size,
            themes: meta.themes,
            masters: meta.masters,
            slides,
            sections: meta.sections,
            sections_kept: meta.sections_kept,
            shows: meta.shows,
            notes_master: meta.notes_master,
            handout_master: meta.handout_master,
            assets,
            comment_authors: meta.comment_authors,
            authors: meta.authors,
            show_settings: meta.show_settings,
            table_styles: meta.table_styles,
            properties: meta.properties,
            presentation: meta.presentation,
            kept: meta.kept,
            charts: meta.charts,
            package: meta.package,
            unchanged: BTreeMap::new(),
            index: OnceLock::new(),
            dirty_slides: Some(BTreeSet::new()),
            deleted_slides: BTreeSet::new(),
        })
    }
}

impl ChunkedCheckpoint for Deck {
    fn checkpoint_full(&self) -> CheckpointDelta {
        let manifest = encode_manifest(self);
        let mut dirty = Vec::with_capacity(self.slides.len());
        for slide in &self.slides {
            dirty.push((slide_key(&slide.id), encode_slide_chunk(slide)));
        }
        CheckpointDelta {
            manifest,
            dirty,
            deleted: Vec::new(),
        }
    }

    fn checkpoint_dirty(&mut self) -> CheckpointDelta {
        let manifest = encode_manifest(self);
        let dirty_set = self.dirty_slides.take();
        let mut dirty = Vec::new();
        match dirty_set {
            None => {
                dirty.reserve(self.slides.len());
                for slide in &self.slides {
                    dirty.push((slide_key(&slide.id), encode_slide_chunk(slide)));
                }
            }
            Some(ids) => {
                if !ids.is_empty() {
                    for slide in &self.slides {
                        if ids.contains(&slide.id) {
                            dirty.push((slide_key(&slide.id), encode_slide_chunk(slide)));
                        }
                    }
                }
            }
        }
        let mut deleted_set = std::mem::take(&mut self.deleted_slides);
        for slide in &self.slides {
            deleted_set.remove(&slide.id);
        }
        let deleted = deleted_set.into_iter().map(|id| slide_key(&id)).collect();
        self.dirty_slides = Some(BTreeSet::new());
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

#[derive(Serialize)]
struct ManifestMetaRef<'a> {
    themes: &'a [Arc<Theme>],
    masters: &'a [Arc<Master>],
    sections: &'a [Section],
    sections_kept: &'a Kept,
    shows: &'a [CustomShow],
    notes_master: Option<&'a Arc<NotesMaster>>,
    handout_master: Option<&'a Arc<NotesMaster>>,
    comment_authors: Option<&'a Arc<Part<CommentAuthorListXml>>>,
    authors: Option<&'a Arc<Part<ModernAuthorListXml>>>,
    show_settings: Option<&'a Arc<Part<PresentationPropsXml>>>,
    table_styles: Option<&'a Arc<Part<TableStyleList>>>,
    properties: Option<&'a Arc<Part<CorePropsXml>>>,
    presentation: &'a Arc<Part<PresentationXml>>,
    kept: &'a [KeptPart],
    charts: &'a [Arc<ChartPart>],
    package: &'a Arc<Package>,
}

#[derive(Deserialize)]
struct ManifestMeta {
    themes: Vec<Arc<Theme>>,
    masters: Vec<Arc<Master>>,
    sections: Vec<Section>,
    sections_kept: Kept,
    shows: Vec<CustomShow>,
    notes_master: Option<Arc<NotesMaster>>,
    handout_master: Option<Arc<NotesMaster>>,
    comment_authors: Option<Arc<Part<CommentAuthorListXml>>>,
    authors: Option<Arc<Part<ModernAuthorListXml>>>,
    show_settings: Option<Arc<Part<PresentationPropsXml>>>,
    table_styles: Option<Arc<Part<TableStyleList>>>,
    properties: Option<Arc<Part<CorePropsXml>>>,
    presentation: Arc<Part<PresentationXml>>,
    kept: Vec<KeptPart>,
    charts: Vec<Arc<ChartPart>>,
    package: Arc<Package>,
}

fn encode_manifest(deck: &Deck) -> Vec<u8> {
    let mut w = BinWriter::with_capacity(2048);
    w.write_header(kind::SLIDES_MANIFEST);
    w.write_u64_var(deck.revision);
    w.write_i64_var(deck.size.width);
    w.write_i64_var(deck.size.height);
    w.write_opt(deck.size.kind.as_ref(), |w, s| w.write_str(s));
    w.write_i64_var(deck.notes_size.width);
    w.write_i64_var(deck.notes_size.height);

    let meta = ManifestMetaRef {
        themes: &deck.themes,
        masters: &deck.masters,
        sections: &deck.sections,
        sections_kept: &deck.sections_kept,
        shows: &deck.shows,
        notes_master: deck.notes_master.as_ref(),
        handout_master: deck.handout_master.as_ref(),
        comment_authors: deck.comment_authors.as_ref(),
        authors: deck.authors.as_ref(),
        show_settings: deck.show_settings.as_ref(),
        table_styles: deck.table_styles.as_ref(),
        properties: deck.properties.as_ref(),
        presentation: &deck.presentation,
        kept: &deck.kept,
        charts: &deck.charts,
        package: &deck.package,
    };
    let meta_json = serde_json::to_string(&meta).expect("slides manifest always serializes");
    w.write_str(&meta_json);

    w.write_slice(&deck.assets, |w, a| {
        w.write_str(&a.id);
        w.write_str(&a.path);
        w.write_str(&a.content_type);
        w.write_str(&a.sha256);
    });

    w.write_usize(deck.slides.len());
    for slide in &deck.slides {
        w.write_str(&slide.id);
    }

    w.into_bytes()
}

fn encode_slide_chunk(slide: &Slide) -> Vec<u8> {
    let payload = serde_json::to_string(slide).expect("slide always serializes");
    let mut w = BinWriter::with_capacity(24 + payload.len());
    w.write_header(kind::SLIDES_SLIDE);
    w.write_u64_var(slide.revision);
    w.write_str(&payload);
    w.into_bytes()
}

fn decode_slide_chunk(bytes: &[u8]) -> BaseResult<Slide> {
    let mut r = BinReader::new(bytes);
    r.read_header(kind::SLIDES_SLIDE)?;
    let _rev = r.read_u64_var()?;
    let payload = r.read_str()?;
    r.finish()?;
    serde_json::from_str(payload).map_err(|e| BaseError::invalid_file(e.to_string()))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use usual_base::{ChunkedCheckpoint, decode_checkpoint, encode_checkpoint};

    use crate::model::{Author, AuthorKind, Deck};
    use crate::ops::{Context, Op, SlideSet};
    use crate::template::NewSize;

    fn cx() -> Context {
        Context {
            author: Author {
                id: "u1".into(),
                kind: AuthorKind::Person,
                name: "Ada".into(),
            },
            at: 1_700_000_000_000,
            if_revision: None,
        }
    }

    #[test]
    fn full_and_incremental_per_slide_checkpoint_roundtrip() {
        let mut deck = Deck::create(NewSize::Widescreen).unwrap();
        let layout_id = deck.masters[0].layouts[0].id.clone();
        deck.apply(
            &[
                Op::AddSlide {
                    id: "s2".into(),
                    layout: layout_id.clone(),
                    at: None,
                },
                Op::AddSlide {
                    id: "s3".into(),
                    layout: layout_id,
                    at: None,
                },
            ],
            &cx(),
        )
        .unwrap();

        let packed = encode_checkpoint(&deck);
        let restored: Deck = decode_checkpoint(&packed).unwrap();
        assert_eq!(deck, restored);

        let mut store = BTreeMap::new();
        let d0 = deck.checkpoint_dirty();
        assert_eq!(d0.dirty.len(), 3);
        for (k, v) in d0.dirty {
            store.insert(k, v);
        }

        // Edit ONLY slide s2: must dirty ONLY p:s:s2!
        deck.apply(
            &[Op::UpdateSlide {
                slide: "s2".into(),
                set: SlideSet {
                    hidden: Some(true),
                    show_master_shapes: None,
                },
            }],
            &cx(),
        )
        .unwrap();
        let d1 = deck.checkpoint_dirty();
        assert_eq!(d1.dirty.len(), 1);
        assert_eq!(d1.dirty[0].0, "p:s:s2");
        assert!(d1.deleted.is_empty());
        for (k, v) in d1.dirty {
            store.insert(k, v);
        }
        let r1 = Deck::from_checkpoint(&d1.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(deck, r1);

        // Delete slide s3 and undo: must emit deleted then re-emit dirty.
        let del = deck
            .apply(
                &[Op::DeleteSlides {
                    slides: vec!["s3".into()],
                }],
                &cx(),
            )
            .unwrap();
        let d2 = deck.checkpoint_dirty();
        assert_eq!(d2.deleted, vec!["p:s:s3".to_owned()]);
        for k in &d2.deleted {
            store.remove(k);
        }
        let r2 = Deck::from_checkpoint(&d2.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(deck, r2);

        deck.apply(&del.reverse, &cx()).unwrap();
        let d3 = deck.checkpoint_dirty();
        assert!(d3.dirty.iter().any(|(k, _)| k == "p:s:s3"));
        assert!(d3.deleted.is_empty());
        for (k, v) in d3.dirty {
            store.insert(k, v);
        }
        let r3 = Deck::from_checkpoint(&d3.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(deck, r3);
    }
}
