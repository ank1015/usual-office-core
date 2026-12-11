//! Versioned chunked binary checkpointing for [`Deck`].
//!
//! Pure binary (`usual_base::bin`) + compact internal XML (`XmlElement::write` / `read`) with
//! ZERO `serde_json` calls.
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

use usual_base::bin::{BinReader, BinWriter, kind};
use usual_base::{
    Assets, Author, AuthorKind, CheckpointDelta, ChunkedCheckpoint, Error as BaseError,
    FxBuildHasher, FxHashMap, FxHashSet, Result as BaseResult,
};
use usual_drawingml::table::TableStyleList;
use usual_drawingml::theme::ThemeXml;
use usual_drawingml::xml::{read_internal, read_kept_bin, write_internal, write_kept_bin};

use crate::chart::{ChartLink, ChartPart};
use crate::model::{
    Asset, CustomShow, Deck, KeptPart, Layout, Master, NotesMaster, NotesSize, Package, Part, Rel,
    Rels, Section, Slide, SlideSize, Theme,
};
use crate::pml::{
    CommentAuthorListXml, CommentListXml, CorePropsXml, IdEntry, LayoutXml, MasterXml,
    ModernAuthorListXml, ModernCommentListXml, NotesMasterXml, NotesXml, PresentationPropsXml,
    PresentationXml, SlideXml,
};
use crate::xml_serde::XmlRoot;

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

        let themes = r.read_vec(|r| Ok(Arc::new(read_theme(r)?)))?;
        let masters = r.read_vec(|r| Ok(Arc::new(read_master(r)?)))?;
        let sections = r.read_vec(read_section)?;
        let sections_kept = read_kept_bin(&mut r)?;
        let shows = r.read_vec(read_custom_show)?;
        let notes_master = r.read_opt(|r| Ok(Arc::new(read_notes_master(r)?)))?;
        let handout_master = r.read_opt(|r| Ok(Arc::new(read_notes_master(r)?)))?;
        let comment_authors =
            r.read_opt(|r| Ok(Arc::new(read_part::<CommentAuthorListXml>(r)?)))?;
        let authors = r.read_opt(|r| Ok(Arc::new(read_part::<ModernAuthorListXml>(r)?)))?;
        let show_settings = r.read_opt(|r| Ok(Arc::new(read_part::<PresentationPropsXml>(r)?)))?;
        let table_styles = r.read_opt(|r| Ok(Arc::new(read_part::<TableStyleList>(r)?)))?;
        let properties = r.read_opt(|r| Ok(Arc::new(read_part::<CorePropsXml>(r)?)))?;
        let presentation = Arc::new(read_part::<PresentationXml>(&mut r)?);
        let kept = r.read_vec(read_kept_part)?;
        let charts = r.read_vec(|r| Ok(Arc::new(read_chart_part(r)?)))?;
        let package = Arc::new(read_package(&mut r)?);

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
            themes,
            masters,
            slides,
            sections,
            sections_kept,
            shows,
            notes_master,
            handout_master,
            assets,
            comment_authors,
            authors,
            show_settings,
            table_styles,
            properties,
            presentation,
            kept,
            charts,
            package,
            unchanged: BTreeMap::new(),
            index: OnceLock::new(),
            dirty_slides: Some(BTreeSet::new()),
            deleted_slides: BTreeSet::new(),
            manifest_dirty: false,
            #[cfg(feature = "views")]
            measure_cache: std::sync::Mutex::new(crate::display::text::MeasureCache::default()),
        })
    }

    /// Returns whether the deck has unsaved mutations since creation or the last `checkpoint_dirty`.
    #[must_use]
    pub fn is_dirty(&self) -> bool {
        <Self as ChunkedCheckpoint>::is_dirty(self)
    }
}

impl ChunkedCheckpoint for Deck {
    fn is_dirty(&self) -> bool {
        self.manifest_dirty
            || self.dirty_slides.as_ref().is_none_or(|s| !s.is_empty())
            || !self.deleted_slides.is_empty()
    }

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

fn encode_manifest(deck: &Deck) -> Vec<u8> {
    let mut w = BinWriter::with_capacity(2048);
    w.write_header(kind::SLIDES_MANIFEST);
    w.write_u64_var(deck.revision);
    w.write_i64_var(deck.size.width);
    w.write_i64_var(deck.size.height);
    w.write_opt(deck.size.kind.as_ref(), |w, s| w.write_str(s));
    w.write_i64_var(deck.notes_size.width);
    w.write_i64_var(deck.notes_size.height);

    w.write_slice(&deck.themes, |w, t| write_theme(w, t));
    w.write_slice(&deck.masters, |w, m| write_master(w, m));
    w.write_slice(&deck.sections, write_section);
    write_kept_bin(&mut w, &deck.sections_kept);
    w.write_slice(&deck.shows, write_custom_show);
    w.write_opt(deck.notes_master.as_deref(), write_notes_master);
    w.write_opt(deck.handout_master.as_deref(), write_notes_master);
    w.write_opt(deck.comment_authors.as_deref(), write_part);
    w.write_opt(deck.authors.as_deref(), write_part);
    w.write_opt(deck.show_settings.as_deref(), write_part);
    w.write_opt(deck.table_styles.as_deref(), write_part);
    w.write_opt(deck.properties.as_deref(), write_part);
    write_part(&mut w, &deck.presentation);
    w.write_slice(&deck.kept, write_kept_part);
    w.write_slice(&deck.charts, |w, c| write_chart_part(w, c));
    write_package(&mut w, &deck.package);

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
    let mut w = BinWriter::with_capacity(512);
    w.write_header(kind::SLIDES_SLIDE);
    w.write_u64_var(slide.revision);
    w.write_str(&slide.id);
    w.write_str(&slide.path);
    write_xml(&mut w, &slide.entry);
    w.write_str(&slide.layout);
    w.write_opt(slide.updated_by.as_ref(), write_author);
    w.write_opt(slide.updated_at.as_ref(), |w, &t| w.write_i64_var(t));
    write_xml(&mut w, &slide.xml);
    write_rels(&mut w, &slide.rels);
    w.write_opt(slide.notes.as_ref(), write_part);
    w.write_opt(slide.comments.as_ref(), write_part);
    w.write_opt(slide.threads.as_ref(), write_part);
    w.into_bytes()
}

fn decode_slide_chunk(bytes: &[u8]) -> BaseResult<Slide> {
    let mut r = BinReader::new(bytes);
    r.read_header(kind::SLIDES_SLIDE)?;
    let revision = r.read_u64_var()?;
    let id = r.read_string()?;
    let path = r.read_string()?;
    let entry: IdEntry = read_xml(&mut r)?;
    let layout = r.read_string()?;
    let updated_by = r.read_opt(read_author)?;
    let updated_at = r.read_opt(BinReader::read_i64_var)?;
    let xml: SlideXml = read_xml(&mut r)?;
    let rels = read_rels(&mut r)?;
    let notes = r.read_opt(read_part::<NotesXml>)?;
    let comments = r.read_opt(read_part::<CommentListXml>)?;
    let threads = r.read_opt(read_part::<ModernCommentListXml>)?;
    r.finish()?;
    Ok(Slide {
        id,
        path,
        entry,
        layout,
        revision,
        updated_by,
        updated_at,
        xml,
        rels,
        notes,
        comments,
        threads,
    })
}

fn write_xml<T: XmlRoot>(w: &mut BinWriter, value: &T) {
    let xml = write_internal(value, T::ROOT);
    w.write_str(&xml);
}

fn read_xml<T: XmlRoot>(r: &mut BinReader<'_>) -> BaseResult<T> {
    let xml = r.read_str()?;
    read_internal::<T>(xml).map_err(BaseError::invalid_file)
}

fn write_rels(w: &mut BinWriter, rels: &Rels) {
    w.write_slice(rels, |w, rel| {
        w.write_str(&rel.id);
        w.write_str(&rel.kind);
        w.write_str(&rel.target);
        w.write_bool(rel.external);
        w.write_str(&rel.written);
    });
}

fn read_rels(r: &mut BinReader<'_>) -> BaseResult<Rels> {
    r.read_vec(|r| {
        Ok(Rel {
            id: r.read_string()?,
            kind: r.read_string()?,
            target: r.read_string()?,
            external: r.read_bool()?,
            written: r.read_string()?,
        })
    })
}

fn write_part<T: XmlRoot>(w: &mut BinWriter, part: &Part<T>) {
    w.write_str(&part.path);
    write_xml(w, &part.xml);
    write_rels(w, &part.rels);
}

fn read_part<T: XmlRoot>(r: &mut BinReader<'_>) -> BaseResult<Part<T>> {
    Ok(Part {
        path: r.read_string()?,
        xml: read_xml(r)?,
        rels: read_rels(r)?,
    })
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

fn write_theme(w: &mut BinWriter, t: &Theme) {
    w.write_str(&t.id);
    w.write_str(&t.path);
    write_xml(w, &t.xml);
    write_rels(w, &t.rels);
}

fn read_theme(r: &mut BinReader<'_>) -> BaseResult<Theme> {
    Ok(Theme {
        id: r.read_string()?,
        path: r.read_string()?,
        xml: read_xml::<ThemeXml>(r)?,
        rels: read_rels(r)?,
    })
}

fn write_layout(w: &mut BinWriter, l: &Layout) {
    w.write_str(&l.id);
    w.write_str(&l.path);
    write_xml(w, &l.entry);
    w.write_u64_var(l.revision);
    w.write_opt(l.updated_by.as_ref(), write_author);
    w.write_opt(l.updated_at.as_ref(), |w, &t| w.write_i64_var(t));
    write_xml(w, &l.xml);
    write_rels(w, &l.rels);
}

fn read_layout(r: &mut BinReader<'_>) -> BaseResult<Layout> {
    Ok(Layout {
        id: r.read_string()?,
        path: r.read_string()?,
        entry: read_xml::<IdEntry>(r)?,
        revision: r.read_u64_var()?,
        updated_by: r.read_opt(read_author)?,
        updated_at: r.read_opt(BinReader::read_i64_var)?,
        xml: read_xml::<LayoutXml>(r)?,
        rels: read_rels(r)?,
    })
}

fn write_master(w: &mut BinWriter, m: &Master) {
    w.write_str(&m.id);
    w.write_str(&m.path);
    write_xml(w, &m.entry);
    w.write_str(&m.theme);
    w.write_u64_var(m.revision);
    w.write_opt(m.updated_by.as_ref(), write_author);
    w.write_opt(m.updated_at.as_ref(), |w, &t| w.write_i64_var(t));
    write_xml(w, &m.xml);
    write_rels(w, &m.rels);
    w.write_slice(&m.layouts, |w, l| write_layout(w, l));
}

fn read_master(r: &mut BinReader<'_>) -> BaseResult<Master> {
    Ok(Master {
        id: r.read_string()?,
        path: r.read_string()?,
        entry: read_xml::<IdEntry>(r)?,
        theme: r.read_string()?,
        revision: r.read_u64_var()?,
        updated_by: r.read_opt(read_author)?,
        updated_at: r.read_opt(BinReader::read_i64_var)?,
        xml: read_xml::<MasterXml>(r)?,
        rels: read_rels(r)?,
        layouts: r.read_vec(|r| Ok(Arc::new(read_layout(r)?)))?,
    })
}

fn write_notes_master(w: &mut BinWriter, m: &NotesMaster) {
    w.write_str(&m.id);
    w.write_str(&m.path);
    write_xml(w, &m.entry);
    w.write_opt(m.theme.as_ref(), |w, s| w.write_str(s));
    write_xml(w, &m.xml);
    write_rels(w, &m.rels);
}

fn read_notes_master(r: &mut BinReader<'_>) -> BaseResult<NotesMaster> {
    Ok(NotesMaster {
        id: r.read_string()?,
        path: r.read_string()?,
        entry: read_xml::<IdEntry>(r)?,
        theme: r.read_opt(BinReader::read_string)?,
        xml: read_xml::<NotesMasterXml>(r)?,
        rels: read_rels(r)?,
    })
}

fn write_section(w: &mut BinWriter, s: &Section) {
    w.write_str(&s.id);
    w.write_str(&s.name);
    w.write_usize(s.start);
    w.write_opt(s.guid.as_ref(), |w, g| w.write_str(g));
    write_kept_bin(w, &s.kept);
}

fn read_section(r: &mut BinReader<'_>) -> BaseResult<Section> {
    Ok(Section {
        id: r.read_string()?,
        name: r.read_string()?,
        start: r.read_usize()?,
        guid: r.read_opt(BinReader::read_string)?,
        kept: read_kept_bin(r)?,
    })
}

fn write_custom_show(w: &mut BinWriter, s: &CustomShow) {
    w.write_str(&s.id);
    w.write_str(&s.name);
    w.write_u32_var(s.number);
    w.write_slice(&s.slides, |w, id| w.write_str(id));
    write_kept_bin(w, &s.kept);
}

fn read_custom_show(r: &mut BinReader<'_>) -> BaseResult<CustomShow> {
    Ok(CustomShow {
        id: r.read_string()?,
        name: r.read_string()?,
        number: r.read_u32_var()?,
        slides: r.read_vec(BinReader::read_string)?,
        kept: read_kept_bin(r)?,
    })
}

fn write_kept_part(w: &mut BinWriter, k: &KeptPart) {
    w.write_str(&k.path);
    w.write_str(&k.content_type);
    w.write_str(&k.asset);
    write_rels(w, &k.rels);
}

fn read_kept_part(r: &mut BinReader<'_>) -> BaseResult<KeptPart> {
    Ok(KeptPart {
        path: r.read_string()?,
        content_type: r.read_string()?,
        asset: r.read_string()?,
        rels: read_rels(r)?,
    })
}

fn write_chart_part(w: &mut BinWriter, c: &ChartPart) {
    w.write_str(&c.path);
    w.write_str(&c.xml);
    write_rels(w, &c.rels);
    w.write_opt(c.link.as_ref(), |w, l| {
        w.write_str(&l.tab);
        w.write_str(&l.range);
    });
}

fn read_chart_part(r: &mut BinReader<'_>) -> BaseResult<ChartPart> {
    Ok(ChartPart {
        path: r.read_string()?,
        xml: r.read_string()?,
        rels: read_rels(r)?,
        link: r.read_opt(|r| {
            Ok(ChartLink {
                tab: r.read_string()?,
                range: r.read_string()?,
            })
        })?,
    })
}

fn write_package(w: &mut BinWriter, p: &Package) {
    w.write_slice(&p.defaults, |w, (a, b)| {
        w.write_str(a);
        w.write_str(b);
    });
    w.write_slice(&p.overrides, |w, (a, b)| {
        w.write_str(a);
        w.write_str(b);
    });
    write_rels(w, &p.rels);
    w.write_slice(&p.order, |w, s| w.write_str(s));
}

fn read_package(r: &mut BinReader<'_>) -> BaseResult<Package> {
    let defaults = r.read_vec(|r| Ok((r.read_string()?, r.read_string()?)))?;
    let overrides = r.read_vec(|r| Ok((r.read_string()?, r.read_string()?)))?;
    let rels = read_rels(r)?;
    let order = r.read_vec(BinReader::read_string)?;
    Ok(Package {
        defaults,
        overrides,
        rels,
        order,
    })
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
