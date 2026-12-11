//! Opening a `PowerPoint` file (SLIDES-PPTX-001 to -004).

use super::{MAIN_TYPES, SECTIONS_URI, sha256_hex};
use crate::error::Error;
use crate::ids::{assign_object_ids, part_number, stem, unique};
use crate::model::{
    Asset, CustomShow, Deck, KeptPart, Layout, Master, NotesMaster, NotesSize, Package, Part, Rel,
    Rels, Section, Slide, SlideSize, Theme, rel_is, rel_target,
};
use crate::pml::{IdEntry, IdList, PresentationXml};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use usual_drawingml::xml::{Cx, Kept, XmlElement};
use usual_ooxml::opc::{self, ContentTypes};
use usual_ooxml::tree;
use usual_ooxml::zip::Archive;

/// An OLE compound file: an encrypted package or a binary `.ppt`.
const OLE: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

struct Reader {
    parts: BTreeMap<String, Arc<[u8]>>,
    /// Parts' names by their lower case, as Office finds them whatever their case.
    names: BTreeMap<String, String>,
    types: ContentTypes,
    used: BTreeSet<String>,
    unchanged: BTreeMap<String, Arc<[u8]>>,
}

impl Reader {
    fn name(&self, path: &str) -> Option<String> {
        self.names.get(&path.to_ascii_lowercase()).cloned()
    }

    fn rels(&mut self, path: &str) -> Result<Rels, Error> {
        let rels_path = opc::rels_path(path);
        let Some(name) = self.name(&rels_path) else {
            return Ok(Vec::new());
        };
        let bytes = self.parts[&name].clone();
        self.used.insert(name.clone());
        self.unchanged.insert(name, bytes.clone());
        let mut rels = opc::parse_relationships(&bytes, path)
            .map_err(|e| Error::invalid_file(format!("{rels_path}: {e}")))?;
        for r in &mut rels {
            if !r.external
                && let Some(actual) = self.name(&r.target)
            {
                r.target = actual;
            }
        }
        Ok(rels)
    }

    /// Reads a modelled part and its relationships, and keeps its bytes while it is unchanged.
    fn load<T: XmlElement>(&mut self, path: &str) -> Result<Part<T>, Error> {
        let name = self
            .name(path)
            .ok_or_else(|| Error::invalid_file(format!("the part {path} is missing")))?;
        let bytes = self.parts[&name].clone();
        let text =
            tree::text_of(&bytes).map_err(|e| Error::invalid_file(format!("{name}: {e}")))?;
        let root = tree::parse(text).map_err(|e| Error::invalid_file(format!("{name}: {e}")))?;
        let xml = T::read(&root, &Cx::new(text));
        self.used.insert(name.clone());
        self.unchanged.insert(name.clone(), bytes.clone());
        let rels = self.rels(&name)?;
        Ok(Part {
            path: name,
            xml,
            rels,
        })
    }
}

/// The theme a part names, read once however many parts name it.
fn theme_of(
    r: &mut Reader,
    rels: &Rels,
    themes: &mut Vec<Arc<Theme>>,
) -> Result<Option<String>, Error> {
    let Some(path) = first_rel(rels, "theme").map(|t| t.target.clone()) else {
        return Ok(None);
    };
    if let Some(t) = themes.iter().find(|t| t.path == path) {
        return Ok(Some(t.id.clone()));
    }
    let part = r.load(&path)?;
    let id = format!("t{}", part_number(&path).unwrap_or(themes.len() as u32 + 1));
    themes.push(Arc::new(Theme {
        id: id.clone(),
        path: part.path,
        xml: part.xml,
        rels: part.rels,
    }));
    Ok(Some(id))
}

fn first_rel<'a>(rels: &'a Rels, kind: &str) -> Option<&'a Rel> {
    rels.iter().find(|r| !r.external && rel_is(r, kind))
}

/// The entries of an id list, taken out: the deck orders them itself.
fn take_entries(list: &mut Option<Box<IdList>>) -> Vec<IdEntry> {
    list.as_deref_mut()
        .map(|l| std::mem::take(&mut l.entries))
        .unwrap_or_default()
}

fn entry_kept(mut e: IdEntry) -> IdEntry {
    e.rel = None;
    e
}

fn is_rels(name: &str) -> bool {
    std::path::Path::new(name)
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("rels"))
}

/// Opens a .pptx, .pptm, .potx, .potm, .ppsx or .ppsm file.
///
/// # Errors
///
/// `invalid_file`, with a message that says why: protected with a password, a binary .ppt, or
/// not a presentation this reads.
#[allow(clippy::too_many_lines)]
pub fn read(bytes: &[u8]) -> Result<Deck, Error> {
    if bytes.starts_with(&OLE) {
        let encrypted: Vec<u8> = "EncryptedPackage"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        if bytes.windows(encrypted.len()).any(|w| w == encrypted) {
            return Err(Error::invalid_file(
                "This file is protected with a password",
            ));
        }
        return Err(Error::invalid_file(
            "PowerPoint 97–2003 files can't be opened. Save it as .pptx first",
        ));
    }
    let not = |why: String| Error::invalid_file(format!("This is not a presentation: {why}"));
    let zip = Archive::new(bytes).map_err(not)?;
    let mut parts = BTreeMap::new();
    let mut names = BTreeMap::new();
    let order: Vec<String> = zip.names().iter().map(|n| (*n).to_owned()).collect();
    for name in &order {
        if name.ends_with('/') {
            continue;
        }
        let data = zip
            .read(name)
            .map_err(not)?
            .ok_or_else(|| not(format!("{name} cannot be read")))?;
        names.insert(name.to_ascii_lowercase(), name.clone());
        parts.insert(name.clone(), Arc::from(data));
    }
    let mut r = Reader {
        parts,
        names,
        types: ContentTypes::default(),
        used: BTreeSet::new(),
        unchanged: BTreeMap::new(),
    };
    let ct_name = r
        .name("[Content_Types].xml")
        .ok_or_else(|| not("it has no content types".into()))?;
    let ct_bytes = r.parts[&ct_name].clone();
    r.types = ContentTypes::parse(&ct_bytes).map_err(not)?;
    r.used.insert(ct_name.clone());
    r.unchanged.insert(ct_name, ct_bytes);
    let package_rels = r.rels("")?;
    let pres_path = package_rels
        .iter()
        .find(|rel| rel.kind.ends_with("/officeDocument") && !rel.external)
        .map(|rel| rel.target.clone())
        .ok_or_else(|| not("it has no main part".into()))?;
    let main_type = r.types.type_of(&pres_path).unwrap_or_default().to_owned();
    if !MAIN_TYPES.iter().any(|(_, t)| *t == main_type) {
        return Err(not(format!("its main part is {main_type:?}")));
    }
    let mut presentation: Part<PresentationXml> = r.load(&pres_path)?;
    let pres = &mut presentation.xml;

    let size = pres.sld_sz.as_deref_mut().map_or(
        SlideSize {
            width: 12_192_000,
            height: 6_858_000,
            kind: None,
        },
        |s| SlideSize {
            width: s.cx.take().unwrap_or(12_192_000),
            height: s.cy.take().unwrap_or(6_858_000),
            kind: s.kind.take(),
        },
    );
    let notes_size = pres.notes_sz.as_deref_mut().map_or(
        NotesSize {
            width: 6_858_000,
            height: 9_144_000,
        },
        |s| NotesSize {
            width: s.cx.take().unwrap_or(6_858_000),
            height: s.cy.take().unwrap_or(9_144_000),
        },
    );

    let mut themes: Vec<Arc<Theme>> = Vec::new();
    let mut masters = Vec::new();
    for entry in take_entries(&mut pres.sld_master_id_lst) {
        let Some(path) = entry
            .rel
            .as_deref()
            .and_then(|id| rel_target(&presentation.rels, id))
            .map(str::to_owned)
        else {
            continue;
        };
        let mut part = r.load::<crate::pml::MasterXml>(&path)?;
        let theme = theme_of(&mut r, &part.rels, &mut themes)?.unwrap_or_default();
        let mut layouts = Vec::new();
        for le in take_entries(&mut part.xml.sld_layout_id_lst) {
            let Some(lpath) = le
                .rel
                .as_deref()
                .and_then(|id| rel_target(&part.rels, id))
                .map(str::to_owned)
            else {
                continue;
            };
            let lp = r.load::<crate::pml::LayoutXml>(&lpath)?;
            layouts.push(Arc::new(Layout {
                id: format!("l{}", part_number(&lpath).unwrap_or(0)),
                path: lp.path,
                entry: entry_kept(le),
                revision: 1,
                updated_by: None,
                updated_at: None,
                xml: lp.xml,
                rels: lp.rels,
            }));
        }
        masters.push(Arc::new(Master {
            id: format!(
                "m{}",
                part_number(&path).unwrap_or(masters.len() as u32 + 1)
            ),
            path: part.path,
            entry: entry_kept(entry),
            theme,
            revision: 1,
            updated_by: None,
            updated_at: None,
            xml: part.xml,
            rels: part.rels,
            layouts,
        }));
    }
    if masters.is_empty() {
        return Err(not("it has no slide master".into()));
    }
    let layout_by_path: BTreeMap<String, String> = masters
        .iter()
        .flat_map(|m| m.layouts.iter().map(|l| (l.path.clone(), l.id.clone())))
        .collect();

    let mut notes_master = None;
    if let Some(entry) = take_entries(&mut pres.notes_master_id_lst)
        .into_iter()
        .next()
        && let Some(path) = entry
            .rel
            .as_deref()
            .and_then(|id| rel_target(&presentation.rels, id))
            .map(str::to_owned)
    {
        let part = r.load::<crate::pml::NotesMasterXml>(&path)?;
        let theme = theme_of(&mut r, &part.rels, &mut themes)?;
        notes_master = Some(Arc::new(NotesMaster {
            id: format!("nm{}", part_number(&path).unwrap_or(1)),
            path: part.path,
            entry: entry_kept(entry),
            theme,
            xml: part.xml,
            rels: part.rels,
        }));
    }
    let mut handout_master = None;
    if let Some(entry) = take_entries(&mut pres.handout_master_id_lst)
        .into_iter()
        .next()
        && let Some(path) = entry
            .rel
            .as_deref()
            .and_then(|id| rel_target(&presentation.rels, id))
            .map(str::to_owned)
    {
        let part = r.load::<crate::pml::NotesMasterXml>(&path)?;
        let theme = theme_of(&mut r, &part.rels, &mut themes)?;
        handout_master = Some(Arc::new(NotesMaster {
            id: format!("hm{}", part_number(&path).unwrap_or(1)),
            path: part.path,
            entry: entry_kept(entry),
            theme,
            xml: part.xml,
            rels: part.rels,
        }));
    }

    let mut slides = Vec::new();
    let mut slide_by_rel = BTreeMap::new();
    let mut slide_by_number = BTreeMap::new();
    for entry in take_entries(&mut pres.sld_id_lst) {
        let Some(rel) = entry.rel.clone() else {
            continue;
        };
        let Some(path) = rel_target(&presentation.rels, &rel).map(str::to_owned) else {
            continue;
        };
        let part = r.load::<crate::pml::SlideXml>(&path)?;
        let layout = first_rel(&part.rels, "slideLayout")
            .and_then(|l| layout_by_path.get(&l.target))
            .cloned()
            .ok_or_else(|| not(format!("the slide {path} has no layout")))?;
        let notes = match first_rel(&part.rels, "notesSlide").map(|n| n.target.clone()) {
            Some(p) => Some(r.load::<crate::pml::NotesXml>(&p)?),
            None => None,
        };
        let comments = match first_rel(&part.rels, "comments").map(|n| n.target.clone()) {
            Some(p) => Some(r.load::<crate::pml::CommentListXml>(&p)?),
            None => None,
        };
        let threads = match part
            .rels
            .iter()
            .find(|r| !r.external && r.kind == crate::model::MODERN_COMMENTS)
            .map(|n| n.target.clone())
        {
            Some(p) if r.name(&p).is_some() => {
                Some(r.load::<crate::pml::ModernCommentListXml>(&p)?)
            }
            _ => None,
        };
        let number = entry.id.unwrap_or(256 + slides.len() as u32);
        let id = format!("s{number}");
        slide_by_rel.insert(rel, id.clone());
        slide_by_number.insert(number, slides.len());
        slides.push(Arc::new(Slide {
            id,
            path: part.path,
            entry: entry_kept(entry),
            layout,
            revision: 1,
            updated_by: None,
            updated_at: None,
            xml: part.xml,
            rels: part.rels,
            notes,
            comments,
            threads,
        }));
    }

    let mut shows = Vec::new();
    if let Some(list) = &mut pres.cust_show_lst {
        for s in std::mem::take(&mut list.shows) {
            let refs = s.sld_lst.map(|l| l.slides).unwrap_or_default();
            let number = s.id.unwrap_or(shows.len() as u32);
            shows.push(CustomShow {
                id: format!("show{number}"),
                name: s.name.unwrap_or_default(),
                number,
                slides: refs
                    .iter()
                    .filter_map(|r| {
                        r.rel
                            .as_deref()
                            .and_then(|id| slide_by_rel.get(id))
                            .cloned()
                    })
                    .collect(),
                kept: s.kept,
            });
        }
    }

    let (sections, sections_kept) = read_sections(pres.ext_lst.as_deref(), &slide_by_number);

    let pres_rel = |kind: &str| first_rel(&presentation.rels, kind).map(|r| r.target.clone());
    let show_settings = match pres_rel("presProps") {
        Some(p) => Some(r.load(&p)?),
        None => None,
    };
    let table_styles = match pres_rel("tableStyles") {
        Some(p) => Some(r.load(&p)?),
        None => None,
    };
    let comment_authors = match pres_rel("commentAuthors") {
        Some(p) => Some(r.load(&p)?),
        None => None,
    };
    let authors = match presentation
        .rels
        .iter()
        .find(|rel| !rel.external && rel.kind == crate::model::MODERN_AUTHORS)
        .map(|rel| rel.target.clone())
    {
        Some(p) if r.name(&p).is_some() => Some(r.load(&p)?),
        _ => None,
    };
    let properties = match package_rels
        .iter()
        .find(|rel| rel.kind.ends_with("/core-properties") && !rel.external)
    {
        Some(rel) if r.name(&rel.target).is_some() => Some(r.load(&rel.target.clone())?),
        _ => None,
    };

    // Every other part: media as assets, the rest kept with their relationships.
    let mut assets = Vec::new();
    let mut kept = Vec::new();
    let mut charts = Vec::new();
    let mut taken: BTreeSet<String> = BTreeSet::new();
    let others: Vec<String> = order
        .iter()
        .filter(|n| !n.ends_with('/') && !r.used.contains(*n) && !is_rels(n))
        .cloned()
        .collect();
    for name in others {
        let bytes = r.parts[&name].clone();
        let content_type = r.types.type_of(&name).unwrap_or_default().to_owned();
        let rels = r.rels(&name)?;
        // Charts are held as their XML (SLIDES-CHART-001).
        if content_type == crate::chart::CHART_TYPE
            && let Ok(xml) = std::str::from_utf8(&bytes)
        {
            charts.push(Arc::new(crate::chart::ChartPart {
                path: name,
                xml: xml.to_owned(),
                rels,
                link: None,
            }));
            continue;
        }
        let id = unique(stem(&name), &mut taken);
        let media = name.starts_with("ppt/media/") || name.starts_with("ppt/fonts/");
        assets.push(Asset {
            id: id.clone(),
            path: name.clone(),
            content_type: content_type.clone(),
            sha256: sha256_hex(&bytes),
            bytes,
        });
        if !media || !rels.is_empty() {
            kept.push(KeptPart {
                path: name,
                content_type,
                asset: id,
                rels,
            });
        }
    }
    // Relationship parts whose part is not there are kept as they are.
    let orphans: Vec<String> = order
        .iter()
        .filter(|n| is_rels(n) && !r.used.contains(*n))
        .cloned()
        .collect();
    for name in orphans {
        let bytes = r.parts[&name].clone();
        let id = unique(stem(&name), &mut taken);
        assets.push(Asset {
            id: id.clone(),
            path: name.clone(),
            content_type: opc::RELATIONSHIPS_TYPE.to_owned(),
            sha256: sha256_hex(&bytes),
            bytes,
        });
        kept.push(KeptPart {
            path: name,
            content_type: opc::RELATIONSHIPS_TYPE.to_owned(),
            asset: id,
            rels: Vec::new(),
        });
    }

    let mut deck = Deck {
        revision: 0,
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
        comment_authors: comment_authors.map(Arc::new),
        authors: authors.map(Arc::new),
        show_settings: show_settings.map(Arc::new),
        table_styles: table_styles.map(Arc::new),
        properties: properties.map(Arc::new),
        presentation: Arc::new(presentation),
        kept,
        charts,
        package: Arc::new(Package {
            defaults: r.types.defaults.clone(),
            overrides: r.types.overrides.clone(),
            rels: package_rels,
            order: order.into_iter().filter(|n| !n.ends_with('/')).collect(),
        }),
        unchanged: r.unchanged,
        index: std::sync::OnceLock::new(),
        dirty_slides: None,
        deleted_slides: std::collections::BTreeSet::new(),
        manifest_dirty: false,
        #[cfg(feature = "views")]
        measure_cache: std::sync::Mutex::new(crate::display::text::MeasureCache::default()),
    };
    assign_object_ids(&mut deck);
    Ok(deck)
}

/// The sections in the presentation's extensions (`p14:sectionLst`), each from its first
/// slide's index, and what the list keeps besides them.
fn read_sections(
    ext_lst: Option<&usual_drawingml::xml::Raw>,
    slide_by_number: &BTreeMap<u32, usize>,
) -> (Vec<Section>, Kept) {
    let src = ext_lst
        .map(usual_drawingml::xml::Raw::standalone)
        .unwrap_or_default();
    let Ok(node) = tree::parse(&src) else {
        return (Vec::new(), Kept::default());
    };
    let Some(list) = node
        .elements()
        .filter(|e| e.attr("uri") == Some(SECTIONS_URI))
        .find_map(|e| e.child("p14:sectionLst"))
    else {
        return (Vec::new(), Kept::default());
    };
    let cx = Cx::new(&src);
    let mut kept = Kept::default();
    for a in &list.attrs {
        kept.attr(a);
    }
    let mut sections = Vec::new();
    let mut next = 0;
    for (i, child) in list.elements().enumerate() {
        if !child.is("p14:section") {
            kept.child(0, child, &cx);
            continue;
        }
        let mut sk = Kept::default();
        let mut name = String::new();
        let mut guid = None;
        for a in &child.attrs {
            match (a.prefix.is_empty() && !a.is_declaration(), a.local.as_str()) {
                (true, "name") => name.clone_from(&a.value),
                (true, "id") => guid = Some(a.value.clone()),
                _ => sk.attr(a),
            }
        }
        let mut first = None;
        let mut count = 0;
        for e in child.elements() {
            if e.is("p14:sldIdLst") {
                for s in e.elements() {
                    if let Some(index) = s
                        .attr("id")
                        .and_then(|v| v.parse::<u32>().ok())
                        .and_then(|n| slide_by_number.get(&n))
                    {
                        first = Some(first.map_or(*index, |f: usize| f.min(*index)));
                        count += 1;
                    }
                }
            } else {
                sk.child(1, e, &cx);
            }
        }
        let start = first.unwrap_or(next);
        next = start + count;
        sections.push(Section {
            id: format!("sec{}", i + 1),
            name,
            start,
            guid,
            kept: sk,
        });
    }
    (sections, kept)
}
