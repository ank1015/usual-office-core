//! Locate parts from their owner and relationship ID. A story has its own relationship scope.
use super::{
    A, Archive, Doc, DocBlock, DocNote, DocObject, DocxLeftOut, DocxRead, EMU, Element, Error,
    HashMap, IMAGES, LETTER, NoteKind, Numbering, PACKAGE_RELATIONSHIPS, PIC, Paragraph, R, Reader,
    Styles, W, WP, from_units, hex, invalid, note_name, number, page_of, styles, text, val, xml,
};
use crate::{
    DocBorder, DocBorderDisplay, DocBorderEffect, DocBorderSide, DocBorderStyle, DocMargins,
};

fn part(archive: &Archive, name: &str) -> Result<Option<Element>, Error> {
    archive
        .read(name)
        .map_err(invalid)?
        .map(|bytes| xml::parse(&bytes).map_err(|why| invalid(format!("{name}: {why}"))))
        .transpose()
}

#[derive(Default)]
pub(super) struct Links {
    rels: Vec<Relation>,
    images: HashMap<String, (crate::ImageFormat, Vec<u8>)>,
}
struct Relation {
    id: String,
    kind: String,
    target: String,
    external: bool,
}
impl Links {
    fn read(archive: &Archive, owner: &str) -> Result<Self, Error> {
        let (dir, file) = owner.rsplit_once('/').unwrap_or(("", owner));
        let path = format!("{dir}/_rels/{file}.rels");
        let mut links = Self::default();
        if let Some(root) = part(archive, &path)? {
            for e in root
                .elements()
                .filter(|e| e.is(PACKAGE_RELATIONSHIPS, "Relationship"))
            {
                let (Some(id), Some(kind), Some(target)) = (
                    e.attr("", "Id"),
                    e.attr("", "Type").and_then(|s| s.rsplit('/').next()),
                    e.attr("", "Target"),
                ) else {
                    continue;
                };
                let external = e.attr("", "TargetMode") == Some("External");
                let target = if external {
                    target.into()
                } else {
                    resolve(dir, target)
                };
                if !external
                    && kind == "image"
                    && let Some(bytes) = archive.read(&target).map_err(invalid)?
                    && bytes.len() <= 4 * 1024 * 1024
                    && let Some((format, _, _)) = IMAGES.iter().find(|(f, _, _)| f.accepts(&bytes))
                {
                    links.images.insert(id.into(), (*format, bytes));
                }
                links.rels.push(Relation {
                    id: id.into(),
                    kind: kind.into(),
                    target,
                    external,
                });
            }
        }
        Ok(links)
    }
    fn target(&self, kind: &str, id: Option<&str>) -> Option<&str> {
        self.rels
            .iter()
            .find(|r| r.kind == kind && !r.external && id.is_none_or(|id| id == r.id))
            .map(|r| r.target.as_str())
    }
    pub(super) fn external(&self, e: &Element) -> Option<&str> {
        let id = e.attr(R, "id")?;
        self.rels
            .iter()
            .find(|r| {
                r.id == id
                    && r.kind == "hyperlink"
                    && r.external
                    && !r.target.starts_with('#')
                    && crate::doc::page::check_link(&r.target).is_ok()
            })
            .map(|r| r.target.as_str())
    }
    pub(super) fn picture(&self, e: &Element) -> Option<DocObject> {
        let inline = e.child(WP, "inline")?;
        let pic = inline
            .child(A, "graphic")?
            .child(A, "graphicData")?
            .elements()
            .find(|e| {
                e.is(PIC, "pic") || e.is("http://purl.oclc.org/ooxml/drawingml/picture", "pic")
            })?;
        let fill = pic.child(&pic.ns, "blipFill")?;
        let rel = fill.child(A, "blip")?.attr(R, "embed")?;
        let (format, bytes) = self.images.get(rel)?;
        let extent = inline.child(WP, "extent")?;
        let size = |name| {
            extent
                .attr("", name)?
                .parse::<u32>()
                .ok()
                .filter(|n| *n > 0)
                .map(|n| from_units(f64::from(n), EMU))
        };
        Some(DocObject::Picture {
            format: *format,
            bytes: bytes.clone(),
            width: size("cx")?,
            height: size("cy")?,
            alt: inline
                .child(WP, "docPr")
                .and_then(|p| p.attr("", "descr"))
                .map(str::to_owned),
        })
    }
}
fn resolve(dir: &str, target: &str) -> String {
    let mut path: Vec<_> = dir.split('/').filter(|s| !s.is_empty()).collect();
    if target.starts_with('/') {
        path.clear();
    }
    for s in target.split('/') {
        match s {
            "." | "" => {}
            ".." => {
                path.pop();
            }
            s => path.push(s),
        }
    }
    path.join("/")
}

fn open_reader(
    archive: &Archive,
    links: Links,
    settings: Option<&Element>,
) -> Result<Reader, Error> {
    let related = |kind| {
        links
            .target(kind, None)
            .map(|name| part(archive, name))
            .transpose()
            .map(Option::flatten)
    };
    let styles = Styles::new(related("styles")?.as_ref(), related("theme")?.as_ref());
    let default_tab_stop = settings
        .and_then(|s| s.child(W, "defaultTabStop").and_then(|e| number(e, "val")))
        .filter(|v| *v > 0.0 && (*v - 720.).abs() >= 0.5)
        .map(|v| from_units(v, super::TWIPS));
    let numbering = Numbering::new(related("numbering")?.as_ref());
    Ok(Reader {
        in_margin: false,
        sections: Vec::new(),
        in_cell: false,
        styles,
        comment_anchors: HashMap::new(),
        pending_starts: Vec::new(),
        last_place: None,
        inserted_breaks: HashMap::new(),
        numbering,
        default_tab_stop,
        ours: styles::all(),
        paragraphs: vec![],
        left_out: DocxLeftOut::default(),
        fields: vec![],

        links,
        note_ids: HashMap::new(),
        note_order: HashMap::new(),
        bookmarks: HashMap::new(),
        named_ranges: Vec::new(),
        open_bookmarks: HashMap::new(),
        pending_bookmarks: Vec::new(),
        anchors: HashMap::new(),
        next_paragraph: 0,
        next_block: 0,
    })
}

pub(super) fn document(archive: &Archive) -> Result<DocxRead, Error> {
    let root = Links::read(archive, "")?;
    let main = root
        .target("officeDocument", None)
        .unwrap_or("word/document.xml");
    let xml = part(archive, main)?.ok_or_else(|| invalid("it has no document part"))?;
    let body = xml
        .child(W, "body")
        .ok_or_else(|| invalid("its document part has no body"))?;
    let links = Links::read(archive, main)?;
    let related = |kind| {
        links
            .target(kind, None)
            .map(|path| part(archive, path))
            .transpose()
            .map(Option::flatten)
    };
    let settings = related("settings")?;
    let even = settings
        .as_ref()
        .and_then(|s| s.child(W, "evenAndOddHeaders"))
        .is_some_and(super::on);
    let comments = related("comments")?;
    let extended = related("commentsExtended")?;
    let mut reader = open_reader(archive, links, settings.as_ref())?;
    let mut note_parts = Vec::new();
    for (kind, rel) in [(NoteKind::Foot, "footnotes"), (NoteKind::End, "endnotes")] {
        if let Some(path) = reader.links.target(rel, None)
            && let Some(xml) = part(archive, path)?
        {
            let notes = note_elements(&xml, kind).map(|(id, _)| {
                (
                    (note_name(kind).into(), id),
                    format!("{}{id}", note_name(kind)),
                )
            });
            reader.note_ids.extend(notes);
            note_parts.push((kind, path.to_owned(), xml));
        }
    }
    let mut doc = Doc {
        footnote_options: note_options(settings.as_ref(), body.child(W, "sectPr"), NoteKind::Foot),
        endnote_options: note_options(settings.as_ref(), body.child(W, "sectPr"), NoteKind::End),
        blocks: Vec::new(),
        ..Doc::default()
    };
    reader.body(body, &mut doc.blocks);
    doc.blocks.extend(
        reader
            .take_paragraphs()
            .into_iter()
            .map(DocBlock::Paragraph),
    );
    if doc.blocks.is_empty() {
        doc.blocks.push(DocBlock::Paragraph(Paragraph::new(
            reader.paragraph_id(),
            "Normal".into(),
        )));
    }
    read_sections(archive, &mut reader, &mut doc, body, even)?;
    doc.page.color = xml
        .child(W, "background")
        .and_then(|e| e.attr(W, "color"))
        .and_then(hex);
    doc.page.default_tab_stop = reader.default_tab_stop;
    for (kind, path, xml) in note_parts {
        reader.links = Links::read(archive, &path)?;
        for (id, e) in note_elements(&xml, kind) {
            let id = reader.note_ids[&(note_name(kind).into(), id)].clone();
            doc.notes.push(DocNote {
                id,
                kind,
                label: None,
                paragraphs: reader.story(e),
            });
        }
    }
    doc.notes
        .sort_by_key(|n| reader.note_order.get(&n.id).copied().unwrap_or(usize::MAX));
    reader.finish_bookmarks(&mut doc);
    reader.resolve_anchors(&mut doc);
    let comments = super::comments::threads(
        &doc,
        comments.as_ref(),
        extended.as_ref(),
        reader.comment_anchors,
        &mut reader.left_out.comments,
    );
    Ok(DocxRead {
        comments,
        doc,
        left_out: reader.left_out,
    })
}

fn note_options(
    settings: Option<&Element>,
    section: Option<&Element>,
    kind: NoteKind,
) -> Option<crate::NoteOptions> {
    use crate::{NoteFormat, NoteOptions, NotePlacement, NoteRestart};
    let foot = kind == NoteKind::Foot;
    let tag = if foot { "footnotePr" } else { "endnotePr" };
    let val = |name| {
        [section, settings]
            .into_iter()
            .flatten()
            .find_map(|e| e.child(W, tag)?.child(W, name)?.attr(W, "val"))
    };
    let format = match val("numFmt") {
        Some("decimal") => NoteFormat::Decimal,
        Some("lowerLetter") => NoteFormat::LowerLetter,
        Some("chicago" | "symbol") => NoteFormat::Symbol,
        Some("lowerRoman") => NoteFormat::LowerRoman,
        _ if foot => NoteFormat::Decimal,
        _ => NoteFormat::LowerRoman,
    };
    if val("pos").is_none()
        && val("numStart").is_none()
        && val("numRestart").is_none()
        && format
            == if foot {
                NoteFormat::Decimal
            } else {
                NoteFormat::LowerRoman
            }
    {
        return None;
    }
    Some(NoteOptions {
        format,
        start: val("numStart")
            .and_then(|s| s.parse().ok())
            .filter(|n| *n > 0)
            .unwrap_or(1),
        restart: match val("numRestart") {
            Some("eachSect") => NoteRestart::EachSect,
            Some("eachPage") => NoteRestart::EachPage,
            _ => NoteRestart::Continuous,
        },
        placement: match (foot, val("pos")) {
            (true, Some("beneathText")) => NotePlacement::BeneathText,
            (true, _) => NotePlacement::PageBottom,
            (false, Some("sectEnd")) => NotePlacement::SectEnd,
            _ => NotePlacement::DocEnd,
        },
    })
}

fn read_sections(
    archive: &Archive,
    reader: &mut Reader,
    doc: &mut Doc,
    body: &Element,
    even: bool,
) -> Result<(), Error> {
    let mut first = true;
    let mut sections = std::mem::take(&mut reader.sections).into_iter().peekable();
    for block in &mut doc.blocks {
        if let DocBlock::Paragraph(p) = block
            && sections.peek().is_some_and(|(id, _)| id == &p.id)
        {
            let (_, section) = sections.next().unwrap();
            p.section_break_after = Some(true);
            p.section_end = Some(Box::new(read_section(
                archive,
                reader,
                &section,
                even,
                first,
                &mut doc.header,
                &mut doc.footer,
            )?));
            first = false;
        }
    }
    if let Some(section) = body.child(W, "sectPr") {
        doc.page = read_section(
            archive,
            reader,
            section,
            even,
            first,
            &mut doc.header,
            &mut doc.footer,
        )?;
    }
    Ok(())
}

fn read_section(
    archive: &Archive,
    reader: &mut Reader,
    section: &Element,
    even: bool,
    first: bool,
    header: &mut Vec<Paragraph>,
    footer: &mut Vec<Paragraph>,
) -> Result<crate::DocPage, Error> {
    use crate::{
        DocPart, MarginStory, MarginVariant, PageNumberFormat, SectionOptions, SectionStart,
    };
    let mut page = page_of(section).unwrap_or(LETTER);
    let numbering = section.child(W, "pgNumType");
    let mut options = SectionOptions {
        start: section
            .child(W, "type")
            .and_then(val)
            .and_then(|v| match v {
                "nextPage" => Some(SectionStart::NextPage),
                "continuous" => Some(SectionStart::Continuous),
                "oddPage" => Some(SectionStart::OddPage),
                "evenPage" => Some(SectionStart::EvenPage),
                _ => None,
            }),
        different_first: section.child(W, "titlePg").map(super::on),
        different_even: match section.attr(super::review::UO, "differentEven") {
            Some("absent") => None,
            Some(v) => Some(v == "1"),
            None => even.then_some(true),
        },
        number_start: numbering.and_then(|n| super::integer(n, "start")),
        number_format: numbering
            .and_then(|n| n.attr(W, "fmt"))
            .and_then(|v| match v {
                "decimal" => Some(PageNumberFormat::Decimal),
                "lowerRoman" => Some(PageNumberFormat::LowerRoman),
                "upperRoman" => Some(PageNumberFormat::UpperRoman),
                "lowerLetter" => Some(PageNumberFormat::LowerLetter),
                "upperLetter" => Some(PageNumberFormat::UpperLetter),
                _ => None,
            }),
        stories: Vec::new(),
    };
    for e in section.elements() {
        let (part, kind) = if e.is(W, "headerReference") {
            (DocPart::Header, "header")
        } else if e.is(W, "footerReference") {
            (DocPart::Footer, "footer")
        } else {
            continue;
        };
        let variant = match e.attr(W, "type") {
            Some("default") => MarginVariant::Default,
            Some("first") => MarginVariant::First,
            Some("even") => MarginVariant::Even,
            _ => continue,
        };
        let original = e.attr(super::review::UO, "originalEven");
        if original == Some("") {
            reader.left_out.headers_and_footers =
                reader.left_out.headers_and_footers.saturating_sub(1);
            continue;
        }
        let Some(path) = original
            .or_else(|| e.attr(R, "id"))
            .and_then(|id| reader.links.target(kind, Some(id)))
        else {
            continue;
        };
        let Some(story) = self::part(archive, path)? else {
            continue;
        };
        let links = Links::read(archive, path)?;
        let main = std::mem::replace(&mut reader.links, links);
        reader.in_margin = true;
        let paragraphs = reader.story(&story);
        reader.in_margin = false;
        reader.links = main;
        if first && variant == MarginVariant::Default {
            *if part == DocPart::Header {
                &mut *header
            } else {
                &mut *footer
            } = paragraphs;
        } else {
            options.stories.push(MarginStory {
                id: reader.id(kind),
                part,
                variant,
                paragraphs,
            });
        }
        reader.left_out.headers_and_footers = reader.left_out.headers_and_footers.saturating_sub(1);
    }
    page.section = (options != SectionOptions::default()).then(|| Box::new(options));
    Ok(page)
}

fn note_elements(xml: &Element, kind: NoteKind) -> impl Iterator<Item = (i32, &Element)> {
    xml.elements()
        .filter(move |e| {
            e.is(W, note_name(kind)) && matches!(e.attr(W, "type"), None | Some("normal"))
        })
        .filter_map(|e| Some((e.attr(W, "id")?.parse().ok()?, e)))
}

impl Reader {
    fn story(&mut self, root: &Element) -> Vec<Paragraph> {
        self.last_place = None;
        self.pending_starts.clear();
        self.pending_bookmarks.clear();
        self.open_bookmarks.clear();
        self.paragraph_list(root)
    }

    fn finish_bookmarks(&mut self, doc: &mut Doc) {
        // Stories can share a Word part. Retain its first valid destination and avoid
        // collisions between extension IDs and local paragraph IDs assigned during import.
        let mut used: std::collections::HashSet<_> =
            doc.ids().into_iter().map(str::to_owned).collect();
        let mut names = std::collections::HashSet::new();
        for mut bookmark in std::mem::take(&mut self.named_ranges) {
            if bookmark.name.trim().is_empty()
                || crate::doc::review::check_range(doc, &bookmark.range).is_err()
                || !names.insert(bookmark.name.to_lowercase())
            {
                continue;
            }
            while !crate::validate::is_valid_object_id(&bookmark.id)
                || !used.insert(bookmark.id.clone())
            {
                bookmark.id = self.id("bookmark");
            }
            self.bookmarks
                .insert(bookmark.name.clone(), bookmark.id.clone());
            doc.bookmarks.push(bookmark);
        }
    }
    fn resolve_anchors(&mut self, doc: &mut Doc) {
        for (name, count) in &self.anchors {
            if !self.bookmarks.contains_key(name) {
                self.left_out.links += count;
            }
        }
        let mut insertions: HashMap<_, _> = super::review::breaks(doc)
            .filter_map(|(before, after)| {
                Some((after.id.clone(), self.inserted_breaks.remove(&before.id)?))
            })
            .collect();
        self.left_out.tracked_changes +=
            u32::try_from(self.inserted_breaks.len()).unwrap_or(u32::MAX);
        let mut resolve = |p: &mut Paragraph| {
            if let Some(mark) = insertions.remove(&p.id) {
                p.inserted = Some(mark);
            }
            for r in &mut p.runs {
                if let Some(DocObject::Reference { anchor, .. }) = &mut r.marks.object
                    && let Some(id) = self.bookmarks.get(anchor)
                {
                    anchor.clone_from(id);
                }
                if let Some(name) = r.marks.link.as_deref().and_then(|l| l.strip_prefix('#')) {
                    r.marks.link = self.bookmarks.get(name).map(|id| format!("#{id}"));
                }
            }
            text::normalize(&mut p.runs);
        };
        for b in &mut doc.blocks {
            if let DocBlock::Paragraph(p) = b {
                resolve(p);
            }
        }
        for (_, ps) in doc.lists_mut() {
            for p in ps {
                resolve(p);
            }
        }
    }
}

pub(super) fn border(section: &Element) -> Option<DocBorder> {
    let edges = section.child(W, "pgBorders")?;
    let sides = [
        (DocBorderSide::Top, "top"),
        (DocBorderSide::Left, "left"),
        (DocBorderSide::Bottom, "bottom"),
        (DocBorderSide::Right, "right"),
    ];
    let found: Vec<_> = sides
        .into_iter()
        .filter_map(|(side, name)| {
            let edge = edges.child(W, name)?;
            let style = match val(edge)? {
                "single" | "threeDEmboss" | "threeDEngrave" => DocBorderStyle::Single,
                "double" => DocBorderStyle::Double,
                "dashed" => DocBorderStyle::Dashed,
                "dotted" => DocBorderStyle::Dotted,
                _ => return None,
            };
            Some((side, edge, style))
        })
        .collect();
    let (_, edge, style) = found.first()?;
    let space = |e| number(e, "space").unwrap_or(0.).max(0.);
    let offset = space(edge);
    let offset_of = |side| {
        found
            .iter()
            .find(|(s, _, _)| *s == side)
            .map_or(offset, |(_, e, _)| space(e))
    };
    let offsets = DocMargins {
        top: offset_of(DocBorderSide::Top),
        left: offset_of(DocBorderSide::Left),
        bottom: offset_of(DocBorderSide::Bottom),
        right: offset_of(DocBorderSide::Right),
    };
    let effect = if matches!(val(edge), Some("threeDEmboss" | "threeDEngrave")) {
        Some(DocBorderEffect::ThreeD)
    } else if found
        .iter()
        .any(|(_, e, _)| matches!(e.attr(W, "shadow"), Some("1" | "true" | "on")))
    {
        Some(DocBorderEffect::Shadow)
    } else {
        None
    };
    Some(DocBorder {
        style: style.clone(),
        width: from_units(number(edge, "sz").unwrap_or(4.).max(2.), 8.),
        offset,
        color: edge
            .attr(W, "color")
            .and_then(hex)
            .unwrap_or_else(|| "#000000".into()),
        from_text: (edges.attr(W, "offsetFrom") == Some("text")).then_some(true),
        sides: (found.len() < 4).then(|| found.iter().map(|(side, _, _)| *side).collect()),
        offsets: ([offsets.top, offsets.left, offsets.bottom, offsets.right]
            .iter()
            .any(|v| (*v - offset).abs() > f64::EPSILON))
        .then_some(offsets),
        effect,
        display: match edges.attr(W, "display") {
            Some("firstPage") => Some(DocBorderDisplay::FirstPage),
            Some("notFirstPage") => Some(DocBorderDisplay::NotFirstPage),
            _ => None,
        },
    })
}

pub(super) fn border_edge(edge: &Element) -> Option<DocBorder> {
    let style = match val(edge)? {
        "single" => DocBorderStyle::Single,
        "double" => DocBorderStyle::Double,
        "dashed" => DocBorderStyle::Dashed,
        "dotted" => DocBorderStyle::Dotted,
        _ => return None,
    };
    Some(DocBorder {
        style,
        sides: None,
        offsets: None,
        from_text: None,
        effect: None,
        display: None,
        width: number(edge, "sz").unwrap_or(4.).max(2.) / 8.,
        offset: number(edge, "space").unwrap_or(0.).max(0.),
        color: edge
            .attr(W, "color")
            .and_then(hex)
            .unwrap_or_else(|| "#000000".into()),
    })
}
