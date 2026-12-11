//! A story owns its relationships. Media and drawing IDs belong to the package.
use super::{
    BTreeMap, BTreeSet, Doc, Lists, MAIN, R, RELATIONSHIPS, W, app, content_types, core, document,
    font_table, numbering, package_relationships, paragraph_element, settings, styles_part, xml,
    zip,
};
use crate::doc::docx::names::{IMAGES, note_name};
use crate::{DocBlock, DocTableStyle, NoteKind};

#[derive(Default)]
pub(super) struct Relationships(Vec<(&'static str, String)>);
impl Relationships {
    pub(super) fn add(&mut self, kind: &'static str, target: &str) -> String {
        let index = self
            .0
            .iter()
            .position(|(k, t)| *k == kind && t == target)
            .unwrap_or_else(|| {
                self.0.push((kind, target.into()));
                self.0.len() - 1
            });
        format!("rId{}", index + 1)
    }
    fn xml(&self) -> Vec<u8> {
        let mut x = xml::Writer::new();
        x.open("Relationships", &[("xmlns", RELATIONSHIPS)]);
        for (i, (kind, target)) in self.0.iter().enumerate() {
            let id = format!("rId{}", i + 1);
            let ty = if *kind == crate::doc::docx::review::COMMENTS_EXTENDED {
                (*kind).to_owned()
            } else {
                format!("{R}/{kind}")
            };
            let mut attrs = vec![
                ("Id", id.as_str()),
                ("Type", ty.as_str()),
                ("Target", target.as_str()),
            ];
            if *kind == "hyperlink" {
                attrs.push(("TargetMode", "External"));
            }
            x.empty("Relationship", &attrs);
        }
        x.close("Relationships");
        x.finish()
    }
}

pub(super) struct MarginReference {
    pub kind: &'static str,
    pub variant: &'static str,
    pub rel: String,
    pub original_even: Option<String>,
}

pub(super) struct Stories<'a> {
    pub(super) mixed_even: bool,
    pub(super) section_refs: BTreeMap<&'a str, Vec<MarginReference>>,
    pub(super) rels: Relationships,
    pub(super) anchors: super::Anchors,
    pub(super) drawing_count: usize,
    pub(super) next_revision: usize,
    pub(super) inserted_breaks: BTreeMap<&'a str, &'a crate::Suggestion>,
    pub(super) first_insertions: BTreeSet<&'a str>,
    pub(super) notes: BTreeMap<&'a str, (NoteKind, usize)>,
    pub(super) bookmarks: BTreeMap<&'a str, usize>,
    pub(super) anchor_names: BTreeMap<&'a str, String>,
    pub(super) lists: BTreeMap<String, (usize, u8)>,
    pub(super) embedded_types: Vec<(String, String)>,
    pub(super) media: Vec<(String, &'a [u8])>,
    /// The bytes pictures and embedded parts name (CHANGE-ASSET-002).
    pub(super) assets: &'a crate::Assets,
    pub(super) image_types: BTreeSet<(&'static str, &'static str)>,
}
fn toc_targets(doc: &Doc) -> impl Iterator<Item = &str> {
    doc.blocks
        .iter()
        .filter_map(|b| match b {
            DocBlock::Toc(t) => t.entries.as_ref(),
            _ => None,
        })
        .flatten()
        .map(|e| e.paragraph.as_str())
        .filter(|id| !id.is_empty())
}
impl<'a> Stories<'a> {
    fn new(
        doc: &'a Doc,
        lists: BTreeMap<String, (usize, u8)>,
        anchors: super::Anchors,
        assets: &'a crate::Assets,
    ) -> Self {
        let mut bookmarks = BTreeMap::new();
        let mut anchor_names: BTreeMap<_, _> = doc
            .bookmarks
            .iter()
            .map(|b| (b.id.as_str(), b.name.clone()))
            .collect();
        let mut used: BTreeSet<_> = anchor_names.values().map(|s| s.to_lowercase()).collect();
        let mut n = doc.bookmarks.len();
        let paragraphs = || {
            doc.paragraphs()
                .chain(doc.lists().flat_map(|(_, ps)| ps))
                .chain(
                    doc.blocks
                        .iter()
                        .filter_map(|b| match b {
                            DocBlock::Table(t) => t.revision.as_ref()?.original.as_ref(),
                            _ => None,
                        })
                        .flat_map(|t| &t.rows)
                        .flat_map(|r| &r.cells)
                        .flat_map(|c| &c.paragraphs),
                )
        };
        for link in paragraphs()
            .filter(|p| p.style.starts_with("Heading "))
            .map(|p| p.id.as_str())
            .chain(toc_targets(doc))
            .chain(paragraphs().flat_map(|p| &p.runs).flat_map(|r| {
                r.marks
                    .link()
                    .map(String::as_str)
                    .and_then(|l| l.strip_prefix('#'))
                    .into_iter()
                    .chain(match r.marks.object() {
                        Some(crate::DocObject::Reference { anchor, .. }) => Some(anchor.as_str()),
                        _ => None,
                    })
            }))
        {
            if anchor_names.contains_key(link) {
                continue;
            }
            loop {
                n += 1;
                let name = format!("_Toc{n}");
                if used.insert(name.to_lowercase()) {
                    anchor_names.insert(link, name);
                    bookmarks.insert(link, n);
                    break;
                }
            }
        }
        let mut first_insertions: BTreeSet<_> = doc
            .all_paragraphs()
            .filter(|p| p.props().inserted.is_some())
            .map(|p| p.id.as_str())
            .collect();
        let inserted_breaks = crate::doc::docx::review::breaks(doc)
            .filter_map(|(before, after)| {
                let mark = after.props().inserted.as_deref()?;
                first_insertions.remove(after.id.as_str());
                Some((before.id.as_str(), mark))
            })
            .collect();
        Self {
            mixed_even: false,
            section_refs: BTreeMap::new(),
            anchors,
            drawing_count: 0,
            next_revision: 0,
            inserted_breaks,
            first_insertions,
            rels: Relationships::default(),
            lists,
            embedded_types: Vec::new(),
            media: Vec::new(),
            assets,
            image_types: BTreeSet::new(),
            bookmarks,
            anchor_names,
            notes: [NoteKind::Foot, NoteKind::End]
                .into_iter()
                .flat_map(|kind| {
                    doc.notes
                        .iter()
                        .filter(move |n| n.kind == kind)
                        .enumerate()
                        .map(move |(i, n)| (n.id.as_str(), (kind, i + 1)))
                })
                .collect(),
        }
    }
    pub(super) fn attachment(
        &mut self,
        markup: &str,
        parts: &'a [crate::doc::page::EmbeddedPart],
    ) -> String {
        let mut ids = std::collections::HashMap::new();
        for part in parts {
            let kind = match part.relation.as_str() {
                "package" => "package",
                "oleObject" => "oleObject",
                "aFChunk" => "aFChunk",
                "image" => "image",
                _ => continue,
            };
            let target = format!("embeddings/part{}/{}", self.media.len() + 1, part.name);
            self.embedded_types
                .push((format!("/word/{target}"), part.content_type.clone()));
            self.media
                .push((format!("word/{target}"), self.asset(&part.asset)));
            ids.insert(part.id.as_str(), self.rels.add(kind, &target));
        }
        xml::remap_relationships(markup, &ids).expect("validated embedded object")
    }

    /// The bytes of an asset; `Document::docx` checked that every one named is held.
    fn asset(&self, id: &str) -> &'a [u8] {
        self.assets.get(id).unwrap_or_default()
    }

    pub(super) fn image(&mut self, format: crate::ImageFormat, asset: &str) -> (String, String) {
        let bytes = self.asset(asset);
        let (_, ext, mime) = IMAGES
            .iter()
            .find(|(f, _, _)| *f == format)
            .expect("every picture format");
        self.image_types.insert((ext, mime));
        let n = self.media.len() + 1;
        let target = format!("media/image{n}.{ext}");
        let id = self.rels.add("image", &target);
        self.media.push((format!("word/{target}"), bytes));
        (n.to_string(), id)
    }
}

/// Older native documents recorded a continuous boundary for restarting line numbers.
fn expand_line_number_sections(doc: &Doc) -> Option<Doc> {
    if !doc
        .paragraphs()
        .any(|p| p.props().section_end.is_none() && p.props().section_break_after == Some(true))
    {
        return None;
    }
    let mut doc = doc.clone();
    let mut following = &mut doc.page;
    for block in doc.blocks.iter_mut().rev() {
        let crate::DocBlock::Paragraph(p) = block else {
            continue;
        };
        if p.props().section_end.is_none() && p.props().section_break_after == Some(true) {
            p.props_mut().section_end = Some(Box::new(following.clone()));
            let options = following.section.get_or_insert_with(Default::default);
            options.start = Some(crate::SectionStart::Continuous);
            options.number_start = None;
            options.stories.clear();
        }
        if let Some(end) = p
            .props
            .as_deref_mut()
            .and_then(|pr| pr.section_end.as_deref_mut())
        {
            following = end;
        }
    }
    Some(doc)
}

pub(crate) fn write(
    doc: &Doc,
    title: &str,
    styles: &[DocTableStyle],
    threads: &[crate::CommentThread],
    anchors: super::Anchors,
    assets: &crate::Assets,
) -> Vec<u8> {
    let expanded = expand_line_number_sections(doc);
    let doc = expanded.as_ref().unwrap_or(doc);
    let (lists, by_id) = Lists::document(doc);
    let mut stories = Stories::new(doc, by_id, anchors, assets);
    for (kind, name) in [
        ("styles", "styles.xml"),
        ("settings", "settings.xml"),
        ("fontTable", "fontTable.xml"),
    ] {
        stories.rels.add(kind, name);
    }
    let numbered = !lists.nums.is_empty();
    if numbered {
        stories.rels.add("numbering", "numbering.xml");
    }
    let mut extra = Vec::new();
    let mut overrides = Vec::new();
    add_comments(threads, &mut stories.rels, &mut extra, &mut overrides);
    margin_parts(doc, &mut stories, &mut extra, &mut overrides);
    even_margins(doc, &mut stories, &mut extra, &mut overrides);
    for kind in [NoteKind::Foot, NoteKind::End] {
        if !doc.notes.iter().any(|n| n.kind == kind) {
            continue;
        }
        let (part, name) = match kind {
            NoteKind::Foot => ("footnotes", "footnotes.xml"),
            NoteKind::End => ("endnotes", "endnotes.xml"),
        };
        stories.rels.add(part, name);
        let document_rels = std::mem::take(&mut stories.rels);
        let x = notes_part(doc, kind, part, &mut stories);
        finish_story(
            &mut extra,
            &mut overrides,
            part,
            name,
            x,
            &mut stories,
            document_rels,
        );
    }
    let main = document(doc, &mut stories);
    overrides.append(&mut stories.embedded_types);
    let mut out = zip::Writer::default();
    out.add(
        "[Content_Types].xml",
        &content_types(numbered, &overrides, &stories.image_types),
    );
    out.add("_rels/.rels", &package_relationships());
    out.add("docProps/core.xml", &core(title));
    out.add("docProps/app.xml", &app());
    out.add("word/document.xml", &main);
    out.add("word/styles.xml", &styles_part(doc, styles, &lists));
    if numbered {
        out.add("word/numbering.xml", &numbering(&lists));
    }
    out.add("word/settings.xml", &settings(doc));
    out.add("word/fontTable.xml", &font_table(doc));
    out.add("word/_rels/document.xml.rels", &stories.rels.xml());
    for (name, data) in extra {
        out.add(&name, &data);
    }
    for (name, data) in stories.media {
        out.add(&name, data);
    }
    out.finish()
}

fn margin_parts<'a>(
    doc: &'a Doc,
    stories: &mut Stories<'a>,
    extra: &mut Vec<(String, Vec<u8>)>,
    overrides: &mut Vec<(String, String)>,
) {
    let mut counts = [0; 2];
    let sections = doc
        .paragraphs()
        .filter_map(|p| Some((p.id.as_str(), p.props().section_end.as_deref()?)))
        .chain(std::iter::once(("", &doc.page)));
    for (i, (key, page)) in sections.enumerate() {
        let base = [
            (crate::DocPart::Header, &doc.header),
            (crate::DocPart::Footer, &doc.footer),
        ]
        .into_iter()
        .filter(|(part, ps)| {
            i == 0
                && !ps.is_empty()
                && !page
                    .section
                    .iter()
                    .flat_map(|s| &s.stories)
                    .any(|s| s.part == *part && s.variant == crate::MarginVariant::Default)
        })
        .map(|(p, ps)| (p, crate::MarginVariant::Default, ps));
        let local = page
            .section
            .iter()
            .flat_map(|s| &s.stories)
            .map(|s| (s.part, s.variant, &s.paragraphs));
        for (part, variant, ps) in base.chain(local) {
            let (kind, root, index) = match part {
                crate::DocPart::Header => ("header", "w:hdr", 0),
                crate::DocPart::Footer => ("footer", "w:ftr", 1),
            };
            counts[index] += 1;
            let name = format!("{kind}{}.xml", counts[index]);
            let rel = stories.rels.add(kind, &name);
            let variant = match variant {
                crate::MarginVariant::Default => "default",
                crate::MarginVariant::First => "first",
                crate::MarginVariant::Even => "even",
            };
            stories
                .section_refs
                .entry(key)
                .or_default()
                .push(MarginReference {
                    kind,
                    variant,
                    rel,
                    original_even: None,
                });
            let document_rels = std::mem::take(&mut stories.rels);
            let mut x = xml::Writer::new();
            open_story(&mut x, root);
            for p in ps {
                paragraph_element(&mut x, p, stories, None);
            }
            x.close(root);
            finish_story(extra, overrides, kind, &name, x, stories, document_rels);
        }
    }
}

/// Word selects odd/even margins for the entire document. Supply an effective even
/// reference where neighbouring sections use different policies, retaining the native link.
fn even_margins<'a>(
    doc: &'a Doc,
    stories: &mut Stories<'a>,
    extra: &mut Vec<(String, Vec<u8>)>,
    overrides: &mut Vec<(String, String)>,
) {
    let sections: Vec<_> = doc
        .paragraphs()
        .filter_map(|p| {
            Some((
                p.id.as_str(),
                p.props()
                    .section_end
                    .as_ref()?
                    .section
                    .as_ref()
                    .and_then(|s| s.different_even)
                    == Some(true),
            ))
        })
        .chain(std::iter::once((
            "",
            doc.page.section.as_ref().and_then(|s| s.different_even) == Some(true),
        )))
        .collect();
    if !sections.iter().any(|(_, on)| *on) || sections.iter().all(|(_, on)| *on) {
        return;
    }
    stories.mixed_even = true;
    for (kind, root) in [("header", "w:hdr"), ("footer", "w:ftr")] {
        let (mut default, mut even, mut written) = (None, None, None);
        let mut blank = None;
        for &(key, enabled) in &sections {
            let refs = stories.section_refs.entry(key).or_default();
            if let Some(r) = refs
                .iter()
                .find(|r| r.kind == kind && r.variant == "default")
            {
                default = Some(r.rel.clone());
            }
            let own = refs
                .iter()
                .position(|r| r.kind == kind && r.variant == "even");
            let original = own.map(|at| refs[at].rel.clone());
            if original.is_some() {
                even.clone_from(&original);
            }
            let effective = if enabled { &even } else { &default };
            if effective == &original && original.is_some() {
                written.clone_from(effective);
                continue;
            }
            if original.is_none() && &written == effective {
                continue;
            }
            let rel = effective.clone().unwrap_or_else(|| {
                blank
                    .get_or_insert_with(|| {
                        let name = format!("{kind}Empty.xml");
                        let mut x = xml::Writer::new();
                        open_story(&mut x, root);
                        x.empty("w:p", &[]);
                        x.close(root);
                        extra.push((format!("word/{name}"), x.finish()));
                        overrides.push((format!("/word/{name}"), format!("{MAIN}.{kind}+xml")));
                        stories.rels.add(kind, &name)
                    })
                    .clone()
            });
            if let Some(at) = own {
                refs.remove(at);
            }
            refs.push(MarginReference {
                kind,
                variant: "even",
                rel,
                original_even: Some(original.unwrap_or_default()),
            });
            written.clone_from(effective);
        }
    }
}

fn add_comments(
    threads: &[crate::CommentThread],
    rels: &mut Relationships,
    extra: &mut Vec<(String, Vec<u8>)>,
    overrides: &mut Vec<(String, String)>,
) {
    if !threads.is_empty() {
        let (comments, extended) = super::review::comments(threads);
        for (rel, name, ty, data) in [
            (
                "comments",
                "comments.xml",
                format!("{MAIN}.comments+xml"),
                comments,
            ),
            (
                crate::doc::docx::review::COMMENTS_EXTENDED,
                "commentsExtended.xml",
                format!("{MAIN}.commentsExtended+xml"),
                extended,
            ),
        ] {
            rels.add(rel, name);
            extra.push((format!("word/{name}"), data));
            overrides.push((format!("/word/{name}"), ty));
        }
    }
}

fn notes_part<'a>(
    doc: &'a Doc,
    kind: NoteKind,
    part: &str,
    stories: &mut Stories<'a>,
) -> xml::Writer {
    let mut x = xml::Writer::new();
    let root = format!("w:{part}");
    open_story(&mut x, &root);
    let tag = format!("w:{}", note_name(kind));
    for (ty, id) in [("separator", "-1"), ("continuationSeparator", "0")] {
        x.open(&tag, &[("w:type", ty), ("w:id", id)]);
        x.open("w:p", &[]);
        x.open("w:r", &[]);
        x.empty(&format!("w:{ty}"), &[]);
        x.close("w:r");
        x.close("w:p");
        x.close(&tag);
    }
    for n in doc.notes.iter().filter(|n| n.kind == kind) {
        let id = stories.notes[n.id.as_str()].1.to_string();
        x.open(&tag, &[("w:id", &id)]);
        for (i, p) in n.paragraphs.iter().enumerate() {
            paragraph_element(&mut x, p, stories, (i == 0).then_some(kind));
        }
        x.close(&tag);
    }
    x.close(&root);
    x
}

fn finish_story(
    parts: &mut Vec<(String, Vec<u8>)>,
    types: &mut Vec<(String, String)>,
    kind: &str,
    name: &str,
    x: xml::Writer,
    stories: &mut Stories,
    document: Relationships,
) {
    let rels = std::mem::replace(&mut stories.rels, document);
    parts.push((format!("word/{name}"), x.finish()));
    types.push((format!("/word/{name}"), format!("{MAIN}.{kind}+xml")));
    if !rels.0.is_empty() {
        parts.push((format!("word/_rels/{name}.rels"), rels.xml()));
    }
}

pub(super) fn story_attributes() -> [(&'static str, &'static str); 8] {
    use crate::doc::docx::names::{A, PIC, WP};
    [
        ("xmlns:w", W),
        ("xmlns:r", R),
        ("xmlns:wp", WP),
        ("xmlns:a", A),
        ("xmlns:pic", PIC),
        ("xmlns:mc", crate::doc::docx::review::MC),
        ("xmlns:uo", crate::doc::docx::review::UO),
        ("mc:Ignorable", "uo"),
    ]
}

pub(super) fn open_story(x: &mut xml::Writer, root: &str) {
    x.open(root, &story_attributes());
}
