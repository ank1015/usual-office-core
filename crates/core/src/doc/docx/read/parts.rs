//! Locate parts from their owner and relationship ID. A story has its own relationship scope.
use super::descendants;
use super::{
    A, Archive, Doc, DocBlock, DocNote, DocObject, DocxLeftOut, DocxRead, EMU, Element, Error,
    HashMap, IMAGES, LETTER, NoteKind, Numbering, PACKAGE_RELATIONSHIPS, PIC, Paragraph, R, Reader,
    Styles, W, WP, from_units, hex, invalid, note_name, number, page_of, styles, text, val, xml,
};
use crate::doc::drawing::{PictureAppearance, PictureEffect};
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
    embedded: HashMap<String, crate::doc::page::EmbeddedPart>,
    /// Each image's format and asset ID: its bytes are kept with the read (CHANGE-ASSET-002).
    images: HashMap<String, (crate::ImageFormat, String)>,
}
struct Relation {
    id: String,
    kind: String,
    target: String,
    external: bool,
}
impl Links {
    fn read(archive: &Archive, owner: &str, assets: &mut crate::Assets) -> Result<Self, Error> {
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
                    links
                        .images
                        .insert(id.into(), (*format, assets.add(&bytes)));
                }
                if !external
                    && kind == "chart"
                    && let Some(bytes) = archive.read(&target).map_err(invalid)?
                    && let Ok(chart) = xml::parse(&bytes)
                    && let Some(svg) = super::chart::preview(&chart)
                {
                    links
                        .images
                        .insert(id.into(), (crate::ImageFormat::Svg, assets.add(&svg)));
                }
                links.rels.push(Relation {
                    id: id.into(),
                    kind: kind.into(),
                    target,
                    external,
                });
            }
        }
        if links
            .rels
            .iter()
            .any(|r| matches!(r.kind.as_str(), "oleObject" | "package" | "aFChunk"))
        {
            let types = part(archive, "[Content_Types].xml")?;
            for rel in links.rels.iter().filter(|r| {
                !r.external
                    && matches!(
                        r.kind.as_str(),
                        "oleObject" | "package" | "aFChunk" | "image"
                    )
            }) {
                let Some(bytes) = archive.read(&rel.target).map_err(invalid)? else {
                    continue;
                };
                let name = rel.target.rsplit('/').next().unwrap_or("Attachment");
                let mime = types
                    .as_ref()
                    .and_then(|t| {
                        let path = format!("/{}", rel.target);
                        t.elements()
                            .find(|e| e.attr("", "PartName") == Some(&path))
                            .or_else(|| {
                                t.elements().find(|e| {
                                    e.attr("", "Extension").is_some_and(|ext| {
                                        name.rsplit_once('.')
                                            .is_some_and(|(_, n)| n.eq_ignore_ascii_case(ext))
                                    })
                                })
                            })
                            .and_then(|e| e.attr("", "ContentType"))
                    })
                    .unwrap_or("application/octet-stream");
                links.embedded.insert(
                    rel.id.clone(),
                    crate::doc::page::EmbeddedPart {
                        id: rel.id.clone(),
                        relation: rel.kind.clone(),
                        name: name.into(),
                        content_type: mime.into(),
                        asset: assets.add(&bytes),
                    },
                );
            }
        }
        Ok(links)
    }
    pub(super) fn attachment(&self, e: &Element) -> Option<DocObject> {
        let fragment = e.fragment.as_ref()?;
        let markup = xml::standalone(&fragment.source, &fragment.namespaces);
        let mut parts = Vec::new();
        for attr in descendants(e)
            .flat_map(|n| &n.attributes)
            .filter(|a| a.ns == R)
        {
            if let Some(part) = self.embedded.get(&attr.value)
                && !parts.contains(part)
            {
                parts.push(part.clone());
            }
        }
        let name = parts
            .iter()
            .find(|p| p.relation != "image")
            .map(|p| p.name.clone())
            .or_else(|| {
                descendants(e)
                    .find_map(|n| n.attr("", "ProgID"))
                    .map(str::to_owned)
            })
            .unwrap_or_else(|| "Embedded document".into());
        Some(DocObject::Attachment {
            name,
            markup,
            parts,
        })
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
        let Some(frame) = e.child(WP, "inline").or_else(|| e.child(WP, "anchor")) else {
            return self.vml(e);
        };
        let extent = frame.child(WP, "extent")?;
        let size = |key| {
            extent
                .attr("", key)?
                .parse::<u32>()
                .ok()
                .filter(|v| *v > 0)
                .map(|v| from_units(f64::from(v), EMU))
        };
        let (width, height) = (size("cx")?, size("cy")?);
        let anchor = frame
            .is(WP, "anchor")
            .then(|| Box::new(drawing_anchor(frame)));
        let data = frame.child(A, "graphic")?.child(A, "graphicData")?;
        let props = frame.child(WP, "docPr");
        let decorative = props
            .and_then(|p| {
                descendants(p).find(|e| e.name == "decorative" && e.attr("", "val") == Some("1"))
            })
            .map(|_| true);
        let alt = props.and_then(|p| p.attr("", "descr")).map(str::to_owned);
        if let Some(shape) = data.elements().find(|n| n.name == "wsp") {
            return Some(DocObject::Shape(crate::DrawingShape {
                alt,
                decorative,
                preset: descendants(shape)
                    .find(|n| n.is(A, "prstGeom"))
                    .and_then(|n| n.attr("", "prst"))
                    .unwrap_or("rect")
                    .into(),
                width,
                height,
                anchor,
                paragraphs: box_paragraphs(shape),
                story: None,
                fill: descendants(shape)
                    .find(|n| n.is(A, "solidFill"))
                    .and_then(|n| n.child(A, "srgbClr"))
                    .and_then(|n| hex(n.attr("", "val")?)),
            }));
        }
        if let Some(chart) = data.elements().find(|n| n.name == "chart") {
            let (format, asset) = self.images.get(chart.attr(R, "id")?)?;
            return Some(DocObject::Picture {
                format: *format,
                asset: asset.clone(),
                width,
                height,
                anchor,
                alt: props.and_then(|p| p.attr("", "descr")).map(str::to_owned),
                border: None,
                decorative: None,
                original: None,
                appearance: None,
            });
        }
        let pic = data.elements().find(|n| {
            n.is(PIC, "pic") || n.is("http://purl.oclc.org/ooxml/drawingml/picture", "pic")
        })?;
        let rel = descendants(pic)
            .find(|n| n.is(A, "blip"))?
            .attr(R, "embed")?;
        let (format, asset) = self.images.get(rel)?;
        let appearance = picture_appearance(pic);
        let line = pic.child(&pic.ns, "spPr").and_then(|p| p.child(A, "ln"));
        let border = line.and_then(|l| {
            let color = hex(l
                .child(A, "solidFill")?
                .child(A, "srgbClr")?
                .attr("", "val")?)?;
            Some(Box::new(crate::PictureBorder {
                color,
                width: from_units(l.attr("", "w")?.parse().ok()?, EMU),
                style: match l.child(A, "prstDash").and_then(|d| d.attr("", "val")) {
                    Some("dash") => DocBorderStyle::Dashed,
                    Some("dot") => DocBorderStyle::Dotted,
                    _ => DocBorderStyle::Single,
                },
            }))
        });
        Some(DocObject::Picture {
            original: None,
            appearance,
            format: *format,
            asset: asset.clone(),
            width,
            height,
            anchor,
            border,
            decorative,
            alt,
        })
    }

    fn vml(&self, e: &Element) -> Option<DocObject> {
        const V: &str = "urn:schemas-microsoft-com:vml";
        let shape = descendants(e).find(|n| {
            n.ns == V
                && matches!(
                    n.name.as_str(),
                    "shape" | "rect" | "oval" | "line" | "roundrect"
                )
        })?;
        let style = shape.attr("", "style")?;
        let property = |key: &str| {
            style
                .split(';')
                .filter_map(|s| s.trim().split_once(':'))
                .find(|(k, _)| *k == key)
                .map(|(_, v)| v.trim())
        };
        let length = |key| {
            property(key).and_then(|v| {
                for (unit, scale) in [("pt", 1.), ("in", 72.), ("px", 0.75), ("cm", 72. / 2.54)] {
                    if let Some(s) = v.strip_suffix(unit) {
                        return s.parse::<f64>().ok().map(|n| n * scale);
                    }
                }
                v.parse().ok()
            })
        };
        let width = length("width")?.max(0.75);
        let height = length("height")?.max(0.75);
        let anchor = (property("position") == Some("absolute")).then(|| {
            Box::new(crate::DrawingAnchor {
                wrap: crate::PictureWrap::Square,
                horizontal: crate::DrawingAxis {
                    relative_from: "column".into(),
                    offset: length("margin-left").unwrap_or(0.),
                    align: None,
                },
                vertical: crate::DrawingAxis {
                    relative_from: "paragraph".into(),
                    offset: length("margin-top").unwrap_or(0.),
                    align: None,
                },
                layer: 0,
                distance: None,
                wrap_side: None,
            })
        });
        if let Some(rel) = descendants(shape)
            .find(|n| n.is(V, "imagedata"))
            .and_then(|n| n.attr(R, "id"))
        {
            let (format, asset) = self.images.get(rel)?;
            return Some(DocObject::Picture {
                original: None,
                appearance: None,
                format: *format,
                asset: asset.clone(),
                width,
                height,
                anchor,
                border: None,
                decorative: None,
                alt: shape.attr("", "alt").map(str::to_owned),
            });
        }
        Some(DocObject::Shape(crate::DrawingShape {
            width,
            height,
            anchor,
            alt: shape.attr("", "alt").map(str::to_owned),
            decorative: None,
            preset: match shape.name.as_str() {
                "oval" => "ellipse",
                "line" => "line",
                "roundrect" => "roundRect",
                _ => "rect",
            }
            .into(),
            paragraphs: box_paragraphs(shape),
            story: None,
            fill: shape
                .attr("", "fillcolor")
                .and_then(|c| hex(c.trim_start_matches('#'))),
        }))
    }
}
fn picture_appearance(pic: &Element) -> Option<Box<PictureAppearance>> {
    let sp = pic.child(&pic.ns, "spPr");
    let geometry = sp
        .and_then(|s| s.child(A, "prstGeom"))
        .and_then(|n| n.attr("", "prst"))
        .unwrap_or("rect");

    let effect = sp.and_then(|s| {
        descendants(s).find_map(|n| match n.name.as_str() {
            "outerShdw" => Some(PictureEffect::Shadow),
            "softEdge" => Some(PictureEffect::SoftEdge),
            "reflection" => Some(PictureEffect::Reflection),
            "bevelT" => Some(PictureEffect::Bevel),
            _ => None,
        })
    });
    (geometry != "rect" || effect.is_some()).then(|| {
        Box::new(PictureAppearance {
            geometry: geometry.into(),
            effect,
        })
    })
}
fn box_paragraphs(shape: &Element) -> Option<Vec<String>> {
    let content = descendants(shape).find(|e| e.is(W, "txbxContent"))?;
    Some(
        descendants(content)
            .filter(|e| e.is(W, "p"))
            .map(|p| {
                descendants(p)
                    .filter(|t| t.is(W, "t"))
                    .map(Element::text)
                    .collect()
            })
            .collect(),
    )
}

fn drawing_anchor(frame: &Element) -> crate::DrawingAnchor {
    use crate::{DrawingAnchor, DrawingAxis, PictureWrap};
    let axis = |tag, base: &str| {
        let pos = frame.child(WP, tag);
        DrawingAxis {
            relative_from: pos
                .and_then(|p| p.attr("", "relativeFrom"))
                .unwrap_or(base)
                .into(),
            offset: pos
                .and_then(|p| p.child(WP, "posOffset"))
                .and_then(|n| n.text().parse::<i32>().ok())
                .map_or(0., |v| from_units(f64::from(v), EMU)),
            align: pos.and_then(|p| p.child(WP, "align")).map(Element::text),
        }
    };
    let wrap = if frame.child(WP, "wrapSquare").is_some() {
        PictureWrap::Square
    } else if frame.child(WP, "wrapTopAndBottom").is_some() {
        PictureWrap::TopAndBottom
    } else if frame.child(WP, "wrapThrough").is_some() {
        PictureWrap::Through
    } else if frame.child(WP, "wrapTight").is_some() {
        PictureWrap::Tight
    } else if matches!(frame.attr("", "behindDoc"), Some("true" | "1")) {
        PictureWrap::BehindText
    } else {
        PictureWrap::InFrontOfText
    };
    let gap = |name| {
        frame
            .attr("", name)
            .and_then(|s| s.parse::<u32>().ok())
            .map_or(0., |v| from_units(f64::from(v), EMU))
    };
    let distance = DocMargins {
        left: gap("distL"),
        right: gap("distR"),
        top: gap("distT"),
        bottom: gap("distB"),
    };
    DrawingAnchor {
        distance: [distance.left, distance.right, distance.top, distance.bottom]
            .iter()
            .any(|v| *v > 0.)
            .then_some(distance),
        wrap_side: frame
            .elements()
            .find_map(|n| n.attr("", "wrapText"))
            .filter(|v| *v != "bothSides")
            .map(str::to_owned),
        wrap,
        horizontal: axis("positionH", "column"),
        vertical: axis("positionV", "paragraph"),
        layer: frame
            .attr("", "relativeHeight")
            .and_then(|s| s.parse().ok())
            .unwrap_or(0),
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
    assets: crate::Assets,
) -> Result<Reader, Error> {
    let related = |kind| {
        links
            .target(kind, None)
            .map(|name| part(archive, name))
            .transpose()
            .map(Option::flatten)
    };
    let mut styles = Styles::new(related("styles")?.as_ref(), related("theme")?.as_ref());
    let default_tab_stop = settings
        .and_then(|s| s.child(W, "defaultTabStop").and_then(|e| number(e, "val")))
        .filter(|v| *v > 0.0 && (*v - 720.).abs() >= 0.5)
        .map(|v| from_units(v, super::TWIPS));
    let numbering = Numbering::new(related("numbering")?.as_ref());
    for (id, def) in &styles.by_id {
        if let Some(named) = styles.named.get_mut(super::style_key(id))
            && def.para.num.is_some()
        {
            let mut p = named.paragraph.given();
            numbering.apply(
                &mut p,
                Some(id),
                &def.para,
                &super::ParagraphProps::default(),
            );
            let pr = p.props();
            named.paragraph.list = pr
                .list
                .clone()
                .map_or(crate::Change::Clear, crate::Change::Set);
            named.paragraph.numbering = pr
                .numbering
                .clone()
                .map_or(crate::Change::Keep, crate::Change::Set);
        }
    }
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
        assets,
    })
}

pub(super) fn document(archive: &Archive) -> Result<DocxRead, Error> {
    let mut assets = crate::Assets::default();
    let root = Links::read(archive, "", &mut assets)?;
    let main = root
        .target("officeDocument", None)
        .unwrap_or("word/document.xml");
    let xml = part(archive, main)?.ok_or_else(|| invalid("it has no document part"))?;
    let body = xml
        .child(W, "body")
        .ok_or_else(|| invalid("its document part has no body"))?;
    let links = Links::read(archive, main, &mut assets)?;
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
    let mut reader = open_reader(archive, links, settings.as_ref(), assets)?;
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
    doc.styles.clone_from(&reader.styles.named);
    doc.style_defaults.clone_from(&reader.styles.defaults);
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
        reader.links = Links::read(archive, &path, &mut reader.assets)?;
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
    usual_base::sort::sort_by_key(&mut doc.notes, |n| {
        reader.note_order.get(&n.id).copied().unwrap_or(usize::MAX)
    });
    reader.finish_bookmarks(&mut doc);
    reader.bind_contents(&mut doc);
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
        assets: reader.assets,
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
            let pr = p.props_mut();
            pr.section_break_after = Some(true);
            pr.section_end = Some(Box::new(read_section(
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
        let links = Links::read(archive, path, &mut reader.assets)?;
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
    fn bind_contents(&self, doc: &mut Doc) {
        for block in &mut doc.blocks {
            if let DocBlock::Toc(t) = block {
                for row in &mut t.manual_rows {
                    if let Some(id) = self.bookmarks.get(&row.paragraph) {
                        row.paragraph = doc
                            .bookmarks
                            .iter()
                            .find(|b| b.id == *id)
                            .map_or(id, |b| &b.range.from.paragraph)
                            .clone();
                    } else {
                        row.paragraph.clear();
                    }
                }
            }
        }
        crate::doc::references::bind_contents(doc);
    }

    fn resolve_anchors(&mut self, doc: &mut Doc) {
        // Keep a field-result comment at the nearest editable position beside the contents.
        for (i, b) in doc.blocks.iter().enumerate() {
            if let DocBlock::Toc(t) = b {
                let place = doc.blocks[..i]
                    .iter()
                    .rev()
                    .find_map(DocBlock::paragraph)
                    .map(|p| crate::DocPlace {
                        paragraph: p.id.clone(),
                        at: text::paragraph_length(p),
                    })
                    .or_else(|| {
                        doc.blocks[i + 1..]
                            .iter()
                            .find_map(DocBlock::paragraph)
                            .map(|p| crate::DocPlace {
                                paragraph: p.id.clone(),
                                at: 0,
                            })
                    });
                if let Some(place) = place {
                    for anchor in self.comment_anchors.values_mut() {
                        anchor.move_end(&t.id, &place);
                    }
                }
            }
        }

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
                p.props_mut().inserted = Some(mark);
            }
            for r in &mut p.runs {
                if let Some(DocObject::Reference { anchor, .. }) = r.marks.object_mut()
                    && let Some(id) = self.bookmarks.get(anchor)
                {
                    anchor.clone_from(id);
                }
                if let Some(name) = r
                    .marks
                    .link()
                    .and_then(|l| l.strip_prefix('#'))
                    .map(str::to_owned)
                {
                    r.marks
                        .set_link(self.bookmarks.get(&name).map(|id| format!("#{id}")));
                }
            }
            text::normalize(&mut p.runs);
        };
        for b in &mut doc.blocks {
            if let DocBlock::Paragraph(p) = b {
                resolve(p);
            }
        }
        for boxes in [false, true] {
            for (_, ps) in doc.lists_mut(boxes) {
                for p in ps {
                    resolve(p);
                }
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
        "wave" => DocBorderStyle::Wave,
        "thinThickThinSmallGap" => DocBorderStyle::ThinThickThinSmallGap,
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
