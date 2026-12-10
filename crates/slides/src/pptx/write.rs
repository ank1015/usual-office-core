//! Saving a `PowerPoint` file (SLIDES-PPTX-004, -005).

use super::{Format, MAIN_TYPES, SECTIONS_URI};
use crate::model::{Deck, Rels, Section, rel_id};
use crate::pml::{CustomShowList, CustomShowXml, IdEntry, IdList, SlideRef, SlideRefList};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use usual_drawingml::xml::{Kept, Out, Raw, XmlElement, write_part};
use usual_ooxml::opc::{self, ContentTypes, Relationship};
use usual_ooxml::zip;

/// How a deck is saved.
#[derive(Debug, Clone, Default)]
pub struct PptxOptions {
    /// The main content type: as opened (or `.pptx`) when none.
    pub format: Option<Format>,
    /// Writes every part from the model, also those no batch has changed, instead of their
    /// bytes as opened. For checking that the model keeps everything.
    pub from_model: bool,
}

const SLIDE: &str = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
const LAYOUT: &str = "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml";
const MASTER: &str = "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml";
const THEME: &str = "application/vnd.openxmlformats-officedocument.theme+xml";
const NOTES: &str = "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml";
const NOTES_MASTER: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml";
const HANDOUT_MASTER: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.handoutMaster+xml";
const MODERN_COMMENTS: &str = "application/vnd.ms-powerpoint.comments+xml";
const MODERN_AUTHORS: &str = "application/vnd.ms-powerpoint.authors+xml";
const COMMENTS: &str = "application/vnd.openxmlformats-officedocument.presentationml.comments+xml";
const AUTHORS: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml";
const PRES_PROPS: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.presProps+xml";
const TABLE_STYLES: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml";
const CORE: &str = "application/vnd.openxmlformats-package.core-properties+xml";

struct Writer<'a> {
    deck: &'a Deck,
    from_model: bool,
    parts: BTreeMap<String, Vec<u8>>,
    types: BTreeMap<String, String>,
}

impl Writer<'_> {
    fn original(&self, path: &str) -> Option<Vec<u8>> {
        if self.from_model {
            return None;
        }
        self.deck.unchanged.get(path).map(|b| b.to_vec())
    }

    fn put(&mut self, path: &str, content_type: Option<&str>, bytes: Vec<u8>) {
        self.parts.insert(path.to_owned(), bytes);
        if let Some(t) = content_type {
            self.types.insert(path.to_owned(), t.to_owned());
        }
    }

    fn put_rels(&mut self, source: &str, rels: &Rels) {
        let path = opc::rels_path(source);
        if rels.is_empty() && !self.deck.package.order.contains(&path) {
            return;
        }
        if let Some(b) = self.original(&path) {
            self.put(&path, None, b);
            return;
        }
        let list: Vec<Relationship> = rels
            .iter()
            .map(|r| Relationship {
                id: r.id.clone(),
                kind: r.kind.clone(),
                target: r.target.clone(),
                external: r.external,
                written: r.written.clone(),
            })
            .collect();
        self.put(&path, None, opc::write_relationships(&list, source));
    }

    fn part<T: XmlElement>(&mut self, path: &str, kind: &str, xml: &T, root: &str, rels: &Rels) {
        let bytes = self.original(path).unwrap_or_else(|| write_part(xml, root));
        let t = self.type_of(path, kind);
        self.put(path, Some(&t), bytes);
        self.put_rels(path, rels);
    }

    /// A part's content type: the file's override for it, or its kind's.
    fn type_of(&self, path: &str, fallback: &str) -> String {
        self.deck
            .package
            .overrides
            .iter()
            .find(|(p, _)| p.eq_ignore_ascii_case(path))
            .map_or(fallback, |(_, t)| t.as_str())
            .to_owned()
    }
}

fn entries(name: &str, list: Option<&IdList>, entries: Vec<IdEntry>) -> Option<Box<IdList>> {
    if entries.is_empty() && list.is_none() {
        return None;
    }
    let mut list = Box::new(list.cloned().unwrap_or_default());
    list.entries = entries
        .into_iter()
        .map(|mut e| {
            name.clone_into(&mut e.name);
            e
        })
        .collect();
    Some(list)
}

fn entry(e: &IdEntry, rel: String) -> IdEntry {
    let mut e = e.clone();
    e.rel = Some(rel);
    e
}

/// The presentation's `p:extLst` with its section list written again from the deck's sections.
fn sections_ext(deck: &Deck, ext_lst: Option<&Raw>) -> Option<Raw> {
    let section_xml = (!deck.sections.is_empty()).then(|| write_sections(deck));
    let Some(raw) = ext_lst else {
        let s = section_xml?;
        return Some(Raw {
            xml: format!("<p:extLst><p:ext uri=\"{SECTIONS_URI}\">{s}</p:ext></p:extLst>"),
            ns: vec![(
                "p".into(),
                "http://schemas.openxmlformats.org/presentationml/2006/main".into(),
            )],
        });
    };
    let has_sections = |t: &str| t.contains(SECTIONS_URI);
    if section_xml.is_none() && !has_sections(&raw.xml) {
        return Some(raw.clone());
    }
    // Spans are in the standalone text, which has the namespaces declared on its root: the
    // children are as far on as those declarations are long.
    let text = raw.standalone();
    let node = usual_ooxml::tree::parse(&text).ok()?;
    let shift = text.len().saturating_sub(raw.xml.len());
    let open_end = raw.xml.find('>').map_or(0, |e| e + 1);
    let mut out = String::new();
    let mut written = false;
    if raw.xml[..open_end].ends_with("/>") {
        out.push_str(raw.xml[..open_end - 2].trim_end());
        out.push('>');
    } else {
        out.push_str(&raw.xml[..open_end]);
    }
    for e in node.elements() {
        let child = &raw.xml[e.span.start - shift..e.span.end - shift];
        if e.attr("uri") == Some(SECTIONS_URI) {
            if let Some(s) = &section_xml {
                let start = child.find('>').map_or(0, |i| i + 1);
                out.push_str(&child[..start]);
                out.push_str(s);
                let _ = write!(out, "</{}>", e.qname());
                written = true;
            }
        } else {
            out.push_str(child);
        }
    }
    if !written && let Some(s) = &section_xml {
        let _ = write!(out, "<p:ext uri=\"{SECTIONS_URI}\">{s}</p:ext>");
    }
    let _ = write!(out, "</{}>", node.qname());
    Some(Raw {
        xml: out,
        ns: raw.ns.clone(),
    })
}

fn write_sections(deck: &Deck) -> String {
    let mut out = Out::new();
    let mut attrs: Vec<(&str, std::borrow::Cow<'_, str>)> = Vec::new();
    let mut kept = deck.sections_kept.clone();
    if !kept.attrs.iter().any(|a| a.name == "xmlns:p14") {
        kept.attrs.push(usual_drawingml::xml::KeptAttr {
            name: "xmlns:p14".into(),
            value: "http://schemas.microsoft.com/office/powerpoint/2010/main".into(),
        });
    }
    usual_drawingml::xml::write_start(&mut out, "p14:sectionLst", &attrs, &kept);
    for (i, s) in deck.sections.iter().enumerate() {
        let end = deck
            .sections
            .get(i + 1)
            .map_or(deck.slides.len(), |n: &Section| n.start)
            .max(s.start);
        attrs.clear();
        attrs.push(("name", s.name.as_str().into()));
        if let Some(g) = &s.guid {
            attrs.push(("id", g.as_str().into()));
        }
        usual_drawingml::xml::write_start(&mut out, "p14:section", &attrs, &s.kept);
        s.kept.write_slot(0, &mut out);
        out.start("p14:sldIdLst", &[]);
        for slide in deck.slides.get(s.start..end).unwrap_or(&[]) {
            let id = slide.entry.id.unwrap_or_default().to_string();
            out.start("p14:sldId", &[("id", id.as_str())]);
            out.end("p14:sldId");
        }
        out.end("p14:sldIdLst");
        s.kept.write_slot(1, &mut out);
        out.end("p14:section");
    }
    kept.write_slot(0, &mut out);
    out.end("p14:sectionLst");
    let bytes = out.finish();
    let text = String::from_utf8(bytes).unwrap_or_default();
    text.split_once("?>\r\n")
        .map_or(text.clone(), |(_, x)| x.to_owned())
}

/// Saves a deck as a `PowerPoint` file.
#[allow(clippy::too_many_lines)]
pub fn write(deck: &Deck, options: &PptxOptions) -> Vec<u8> {
    let mut w = Writer {
        deck,
        from_model: options.from_model,
        parts: BTreeMap::new(),
        types: BTreeMap::new(),
    };
    let mut pres = deck.presentation.clone();
    let pres_path = pres.path.clone();

    // Masters, their layouts and themes.
    let mut master_entries = Vec::new();
    for m in &deck.masters {
        master_entries.push(entry(
            &m.entry,
            rel_id(&mut pres.rels, "slideMaster", &m.path),
        ));
        let mut rels = m.rels.clone();
        let mut layout_entries = Vec::new();
        for l in &m.layouts {
            layout_entries.push(entry(&l.entry, rel_id(&mut rels, "slideLayout", &l.path)));
            let mut lrels = l.rels.clone();
            rel_id(&mut lrels, "slideMaster", &m.path);
            w.part(&l.path, LAYOUT, &l.xml, "p:sldLayout", &lrels);
        }
        if let Some(t) = deck.theme(&m.theme) {
            rel_id(&mut rels, "theme", &t.path);
        }
        let mut xml = m.xml.clone();
        xml.sld_layout_id_lst = entries(
            "sldLayoutId",
            xml.sld_layout_id_lst.as_deref(),
            layout_entries,
        );
        w.part(&m.path, MASTER, &xml, "p:sldMaster", &rels);
    }
    for t in &deck.themes {
        w.part(&t.path, THEME, &t.xml, "a:theme", &t.rels);
    }

    // Notes and handout masters.
    let mut notes_entries = Vec::new();
    if let Some(nm) = &deck.notes_master {
        notes_entries.push(entry(
            &nm.entry,
            rel_id(&mut pres.rels, "notesMaster", &nm.path),
        ));
        let mut rels = nm.rels.clone();
        if let Some(t) = nm.theme.as_deref().and_then(|t| deck.theme(t)) {
            rel_id(&mut rels, "theme", &t.path);
        }
        w.part(&nm.path, NOTES_MASTER, &nm.xml, "p:notesMaster", &rels);
    }
    let mut handout_entries = Vec::new();
    if let Some(hm) = &deck.handout_master {
        handout_entries.push(entry(
            &hm.entry,
            rel_id(&mut pres.rels, "handoutMaster", &hm.path),
        ));
        let mut rels = hm.rels.clone();
        if let Some(t) = hm.theme.as_deref().and_then(|t| deck.theme(t)) {
            rel_id(&mut rels, "theme", &t.path);
        }
        w.part(&hm.path, HANDOUT_MASTER, &hm.xml, "p:handoutMaster", &rels);
    }

    // Slides, with their notes and comments.
    let mut slide_entries = Vec::new();
    let mut slide_rel = BTreeMap::new();
    for s in &deck.slides {
        let rel = rel_id(&mut pres.rels, "slide", &s.path);
        slide_rel.insert(s.id.clone(), rel.clone());
        slide_entries.push(entry(&s.entry, rel));
        let mut rels = s.rels.clone();
        if let Some((_, l)) = deck.layout(&s.layout) {
            rel_id(&mut rels, "slideLayout", &l.path);
        }
        if let Some(n) = &s.notes {
            rel_id(&mut rels, "notesSlide", &n.path);
            let mut nrels = n.rels.clone();
            if let Some(nm) = &deck.notes_master {
                rel_id(&mut nrels, "notesMaster", &nm.path);
            }
            rel_id(&mut nrels, "slide", &s.path);
            w.part(&n.path, NOTES, &n.xml, "p:notes", &nrels);
        }
        if let Some(c) = &s.comments {
            rel_id(&mut rels, "comments", &c.path);
            w.part(&c.path, COMMENTS, &c.xml, "p:cmLst", &c.rels);
        }
        if let Some(c) = &s.threads {
            crate::model::rel_id_uri(&mut rels, crate::model::MODERN_COMMENTS, &c.path);
            w.part(&c.path, MODERN_COMMENTS, &c.xml, "p188:cmLst", &c.rels);
        }
        w.part(&s.path, SLIDE, &s.xml, "p:sld", &rels);
    }

    // The presentation itself.
    let x = &mut pres.xml;
    x.sld_master_id_lst = entries(
        "sldMasterId",
        x.sld_master_id_lst.as_deref(),
        master_entries,
    );
    x.notes_master_id_lst = entries(
        "notesMasterId",
        x.notes_master_id_lst.as_deref(),
        notes_entries,
    );
    x.handout_master_id_lst = entries(
        "handoutMasterId",
        x.handout_master_id_lst.as_deref(),
        handout_entries,
    );
    x.sld_id_lst = entries("sldId", x.sld_id_lst.as_deref(), slide_entries);
    let sz = x.sld_sz.get_or_insert_with(Default::default);
    sz.cx = Some(deck.size.width);
    sz.cy = Some(deck.size.height);
    sz.kind.clone_from(&deck.size.kind);
    let nsz = x.notes_sz.get_or_insert_with(Default::default);
    nsz.cx = Some(deck.notes_size.width);
    nsz.cy = Some(deck.notes_size.height);
    if !deck.shows.is_empty() || x.cust_show_lst.is_some() {
        let mut list = x
            .cust_show_lst
            .clone()
            .unwrap_or_else(|| Box::new(CustomShowList::default()));
        list.shows = deck
            .shows
            .iter()
            .map(|s| CustomShowXml {
                name: Some(s.name.clone()),
                id: Some(s.number),
                sld_lst: Some(Box::new(SlideRefList {
                    slides: s
                        .slides
                        .iter()
                        .map(|id| SlideRef {
                            rel: slide_rel.get(id).cloned(),
                            kept: Kept::default(),
                        })
                        .collect(),
                    kept: Kept::default(),
                })),
                kept: s.kept.clone(),
            })
            .collect();
        x.cust_show_lst = (!list.shows.is_empty() || !list.kept.is_empty()).then_some(list);
    }
    x.ext_lst = sections_ext(deck, x.ext_lst.as_deref()).map(Box::new);
    let main_type = options.format.map_or_else(
        || w.type_of(&pres_path, MAIN_TYPES[0].1),
        |f| {
            MAIN_TYPES
                .iter()
                .find(|(n, _)| *n == f.name())
                .map_or(MAIN_TYPES[0].1, |(_, t)| t)
                .to_owned()
        },
    );
    let pres_bytes = if options.format.is_some() {
        None
    } else {
        w.original(&pres_path)
    }
    .unwrap_or_else(|| write_part(&pres.xml, "p:presentation"));
    w.put(&pres_path, Some(&main_type), pres_bytes);
    w.put_rels(&pres_path, &pres.rels);

    // The presentation's other parts.
    if let Some(p) = &deck.show_settings {
        w.part(&p.path, PRES_PROPS, &p.xml, "p:presentationPr", &p.rels);
    }
    if let Some(p) = &deck.table_styles {
        w.part(&p.path, TABLE_STYLES, &p.xml, "a:tblStyleLst", &p.rels);
    }
    if let Some(p) = &deck.comment_authors {
        w.part(&p.path, AUTHORS, &p.xml, "p:cmAuthorLst", &p.rels);
    }
    if let Some(p) = &deck.authors {
        w.part(&p.path, MODERN_AUTHORS, &p.xml, "p188:authorLst", &p.rels);
    }
    if let Some(p) = &deck.properties {
        w.part(&p.path, CORE, &p.xml, "cp:coreProperties", &p.rels);
    }

    // Assets and kept parts.
    for a in &deck.assets {
        w.put(&a.path, Some(&a.content_type), a.bytes.to_vec());
    }
    for k in &deck.kept {
        w.types.insert(k.path.clone(), k.content_type.clone());
        w.put_rels(&k.path, &k.rels);
    }
    for c in &deck.charts {
        let t = w.type_of(&c.path, crate::chart::CHART_TYPE);
        w.put(&c.path, Some(&t), c.xml.clone().into_bytes());
        w.put_rels(&c.path, &c.rels);
    }
    w.put_rels("", &deck.package.rels);

    // Content types.
    let ct_path = "[Content_Types].xml";
    let original_set: BTreeSet<&str> = deck.package.order.iter().map(String::as_str).collect();
    let mut written_set: BTreeSet<&str> = w.parts.keys().map(String::as_str).collect();
    written_set.insert(ct_path);
    let ct = match w.original(ct_path) {
        Some(b) if original_set == written_set && options.format.is_none() => b,
        _ => content_types(deck, &w.parts, &w.types),
    };
    w.put(ct_path, None, ct);

    // The zip, in the order the file had, then what is new.
    let mut zip = zip::Writer::default();
    let mut done = BTreeSet::new();
    for name in std::iter::once(ct_path).chain(deck.package.order.iter().map(String::as_str)) {
        if let Some(bytes) = w.parts.get(name)
            && done.insert(name.to_owned())
        {
            zip.add(name, bytes);
        }
    }
    for (name, bytes) in &w.parts {
        if done.insert(name.clone()) {
            zip.add(name, bytes);
        }
    }
    zip.finish()
}

fn content_types(
    deck: &Deck,
    parts: &BTreeMap<String, Vec<u8>>,
    types: &BTreeMap<String, String>,
) -> Vec<u8> {
    let mut ct = ContentTypes {
        defaults: deck.package.defaults.clone(),
        overrides: Vec::new(),
    };
    for (ext, t) in [
        ("rels", opc::RELATIONSHIPS_TYPE),
        ("xml", "application/xml"),
    ] {
        if !ct.defaults.iter().any(|(e, _)| e == ext) {
            ct.defaults.push((ext.into(), t.into()));
        }
    }
    let by_default = |path: &str, t: &str| {
        let ext = path.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
        ct.defaults
            .iter()
            .any(|(e, d)| Some(e) == ext.as_ref() && d == t)
    };
    let mut overrides = Vec::new();
    let original: BTreeSet<&str> = deck
        .package
        .overrides
        .iter()
        .map(|(p, _)| p.as_str())
        .collect();
    for (path, _) in &deck.package.overrides {
        if let Some(t) = types.get(path)
            && parts.contains_key(path)
        {
            overrides.push((path.clone(), t.clone()));
        }
    }
    for (path, t) in types {
        if !original.contains(path.as_str()) && parts.contains_key(path) && !by_default(path, t) {
            overrides.push((path.clone(), t.clone()));
        }
    }
    ct.overrides = overrides;
    ct.write()
}
