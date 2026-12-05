//! Inline drawings, links, fields and section decoration.
use super::{Run, Stories, color_value, note_name, run_properties, units, xml};
use crate::doc::docx::names::{EMU, PIC};
use crate::{
    DocBorder, DocBorderDisplay, DocBorderEffect, DocBorderSide, DocBorderStyle, DocObject, Toc,
};

pub(super) fn run<'a>(x: &mut xml::Writer, run: &'a Run, stories: &mut Stories<'a>) {
    let marks = &run.marks;
    if let Some(link) = &marks.link {
        if let Some(anchor) = link.strip_prefix('#') {
            x.open(
                "w:hyperlink",
                &[("w:anchor", &stories.anchor_names[anchor])],
            );
        } else {
            x.open(
                "w:hyperlink",
                &[("r:id", &stories.rels.add("hyperlink", link))],
            );
        }
    }
    let instruction;
    let field = match &marks.object {
        Some(DocObject::Sequence { label, .. }) => {
            instruction = format!(r"SEQ {} \* ARABIC", label.name());
            Some(instruction.as_str())
        }
        Some(DocObject::Reference {
            anchor, display, ..
        }) => {
            let name = stories
                .anchor_names
                .get(anchor.as_str())
                .map_or(anchor.as_str(), String::as_str);
            instruction = match display {
                crate::ReferenceDisplay::Text => format!(r"REF {name} \h"),
                crate::ReferenceDisplay::Page => format!(r"PAGEREF {name} \h"),
                crate::ReferenceDisplay::Position => format!(r"REF {name} \p \h"),
            };
            Some(instruction.as_str())
        }
        Some(DocObject::Page) => Some("PAGE"),
        Some(DocObject::SectionPages) => Some("SECTIONPAGES"),
        Some(DocObject::Pages) => Some("NUMPAGES"),
        _ => None,
    };
    let tracked = marks.inserted.is_some() || marks.deleted.is_some();
    // A revision can contain runs, but cannot contain a simple field or hyperlink.
    if let Some(instr) = field.filter(|_| !tracked) {
        // Word computes these when it paginates. The engine has no page layout.
        x.open("w:fldSimple", &[("w:instr", instr), ("w:dirty", "true")]);
    }
    if let Some(mark) = &marks.inserted {
        stories.revision(x, "w:ins", mark, false);
    }
    if let Some(mark) = &marks.deleted {
        stories.revision(x, "w:del", mark, false);
    }
    if let Some(instr) = field.filter(|_| tracked) {
        field_marker(x, "begin");
        x.open("w:r", &[]);
        x.leaf(
            if marks.deleted.is_some() {
                "w:delInstrText"
            } else {
                "w:instrText"
            },
            &[],
            instr,
        );
        x.close("w:r");
        field_marker(x, "separate");
    }
    content(x, run, stories);
    if field.is_some() && tracked {
        field_marker(x, "end");
    }
    if marks.deleted.is_some() {
        x.close("w:del");
    }
    if marks.inserted.is_some() {
        x.close("w:ins");
    }
    if field.is_some() && !tracked {
        x.close("w:fldSimple");
    }
    if marks.link.is_some() {
        x.close("w:hyperlink");
    }
}

fn content<'a>(x: &mut xml::Writer, run: &'a Run, stories: &mut Stories<'a>) {
    let marks = &run.marks;
    let text = if marks.deleted.is_some() {
        "w:delText"
    } else {
        "w:t"
    };
    x.open("w:r", &[]);
    let style = if marks.link.is_some() {
        Some("Hyperlink")
    } else if let Some(DocObject::Note { note }) = &marks.object {
        stories
            .notes
            .get(note.as_str())
            .map(|(kind, _)| super::note_style(*kind))
    } else {
        None
    };
    run_properties(x, marks, style);
    match &marks.object {
        Some(DocObject::Picture {
            format,
            bytes,
            width,
            height,
            alt,
        }) => {
            let (id, rel) = stories.image(*format, bytes);
            drawing(x, &id, &rel, *width, *height, alt.as_deref());
        }
        Some(DocObject::Note { note }) => {
            if let Some(&(kind, id)) = stories.notes.get(note.as_str()) {
                x.empty(
                    &format!("w:{}Reference", note_name(kind)),
                    &[("w:id", &id.to_string())],
                );
            }
        }
        Some(DocObject::Reference { value, .. } | DocObject::Sequence { value, .. }) => {
            x.leaf(text, &[("xml:space", "preserve")], value);
        }
        Some(DocObject::Tab) => x.empty("w:tab", &[]),
        Some(DocObject::Page | DocObject::Pages | DocObject::SectionPages) => {
            x.leaf(text, &[], "1");
        }
        None => {
            for (i, part) in run.text.split('\t').enumerate() {
                if i > 0 {
                    x.empty("w:tab", &[]);
                }
                for (j, line) in part.split('\u{2028}').enumerate() {
                    if j > 0 {
                        x.empty("w:br", &[]);
                    }
                    if !line.is_empty() {
                        x.leaf(text, &[("xml:space", "preserve")], line);
                    }
                }
            }
        }
    }
    x.close("w:r");
}

fn drawing(x: &mut xml::Writer, id: &str, rel: &str, width: f64, height: f64, alt: Option<&str>) {
    let (cx, cy) = (
        units(width, EMU).max(1).to_string(),
        units(height, EMU).max(1).to_string(),
    );
    let extent = [("cx", cx.as_str()), ("cy", cy.as_str())];
    let name = format!("Picture {id}");
    x.open("w:drawing", &[]);
    x.open("wp:inline", &[]);
    x.empty("wp:extent", &extent);
    let mut attrs = vec![("id", id), ("name", &name)];
    if let Some(alt) = alt {
        attrs.push(("descr", alt));
    }
    x.empty("wp:docPr", &attrs);
    x.open("a:graphic", &[]);
    x.open("a:graphicData", &[("uri", PIC)]);
    x.open("pic:pic", &[]);
    x.open("pic:nvPicPr", &[]);
    x.empty("pic:cNvPr", &[("id", "0"), ("name", &name)]);
    x.empty("pic:cNvPicPr", &[]);
    x.close("pic:nvPicPr");
    x.open("pic:blipFill", &[]);
    x.empty("a:blip", &[("r:embed", rel)]);
    x.open("a:stretch", &[]);
    x.empty("a:fillRect", &[]);
    x.close("a:stretch");
    x.close("pic:blipFill");
    x.open("pic:spPr", &[]);
    x.open("a:xfrm", &[]);
    x.empty("a:off", &[("x", "0"), ("y", "0")]);
    x.empty("a:ext", &extent);
    x.close("a:xfrm");
    x.open("a:prstGeom", &[("prst", "rect")]);
    x.empty("a:avLst", &[]);
    x.close("a:prstGeom");
    for tag in [
        "pic:spPr",
        "pic:pic",
        "a:graphicData",
        "a:graphic",
        "wp:inline",
        "w:drawing",
    ] {
        x.close(tag);
    }
}

fn field_marker(x: &mut xml::Writer, kind: &str) {
    x.open("w:r", &[]);
    x.empty("w:fldChar", &[("w:fldCharType", kind)]);
    x.close("w:r");
}

pub(super) fn toc(x: &mut xml::Writer, t: &Toc, stories: &Stories, width: f64) {
    let opts = t.options.clone().unwrap_or_default();
    let saved = t
        .options
        .as_ref()
        .map(|o| serde_json::to_string(o).expect("TOC options"));
    let attrs: Vec<_> = saved
        .as_deref()
        .map(|s| ("uo:tocOptions", s))
        .into_iter()
        .collect();
    let row = |x: &mut xml::Writer, attrs: &[(&str, &str)]| {
        x.open("w:p", attrs);
        if opts.right_align && opts.page_numbers {
            let leader = match opts.leader {
                crate::TabLeader::Dot => "dot",
                crate::TabLeader::None => "none",
                crate::TabLeader::Hyphen => "hyphen",
                crate::TabLeader::Underscore => "underscore",
            };
            x.open("w:pPr", &[]);
            x.open("w:tabs", &[]);
            x.empty(
                "w:tab",
                &[
                    ("w:val", "right"),
                    ("w:pos", &super::twips(width)),
                    ("w:leader", leader),
                ],
            );
            x.close("w:tabs");
            x.close("w:pPr");
        }
    };
    row(x, &attrs);
    let mut instruction = format!(r#" TOC \o "1-{}""#, t.levels);
    if opts.hyperlinks {
        instruction.push_str(r" \h");
    }
    instruction.push_str(r" \z \u");
    if !opts.page_numbers {
        instruction.push_str(r" \n");
    }
    if !opts.right_align {
        instruction.push_str(r#" \p " ""#);
    }
    instruction.push(' ');
    x.open("w:r", &[]);
    x.empty(
        "w:fldChar",
        &[("w:fldCharType", "begin"), ("w:dirty", "true")],
    );
    x.close("w:r");
    x.open("w:r", &[]);
    x.leaf("w:instrText", &[("xml:space", "preserve")], &instruction);
    x.close("w:r");
    field_marker(x, "separate");
    for (i, entry) in t.entries.iter().flatten().enumerate() {
        if i > 0 {
            x.close("w:p");
            row(x, &[]);
        }
        let name = &stories.anchor_names[entry.paragraph.as_str()];
        if opts.hyperlinks {
            x.open("w:hyperlink", &[("w:anchor", name)]);
        }
        x.open("w:r", &[]);
        x.leaf("w:t", &[("xml:space", "preserve")], &entry.text);
        x.close("w:r");
        if opts.page_numbers {
            x.open("w:r", &[]);
            if opts.right_align {
                x.empty("w:tab", &[]);
            } else {
                x.leaf("w:t", &[("xml:space", "preserve")], " ");
            }
            x.close("w:r");
            x.open(
                "w:fldSimple",
                &[("w:instr", &format!("PAGEREF {name}")), ("w:dirty", "true")],
            );
            x.open("w:r", &[]);
            x.leaf("w:t", &[], "1");
            x.close("w:r");
            x.close("w:fldSimple");
        }
        if opts.hyperlinks {
            x.close("w:hyperlink");
        }
    }
    stories.anchors.write(x, &t.id, 0);
    field_marker(x, "end");
    x.close("w:p");
}

pub(super) fn page_border(x: &mut xml::Writer, b: &DocBorder) {
    let style = match b.style {
        DocBorderStyle::Single => "single",
        DocBorderStyle::Double => "double",
        DocBorderStyle::Dotted => "dotted",
        DocBorderStyle::Dashed => "dashed",
    };
    let style = if b.effect == Some(DocBorderEffect::ThreeD) {
        "threeDEmboss"
    } else {
        style
    };
    let mut attributes = vec![(
        "w:offsetFrom",
        if b.from_text == Some(true) {
            "text"
        } else {
            "page"
        },
    )];
    if let Some(display) = b.display {
        attributes.push((
            "w:display",
            match display {
                DocBorderDisplay::FirstPage => "firstPage",
                DocBorderDisplay::NotFirstPage => "notFirstPage",
            },
        ));
    }
    x.open("w:pgBorders", &attributes);
    for (side, tag, distance) in [
        (DocBorderSide::Top, "w:top", b.offsets.map(|m| m.top)),
        (DocBorderSide::Left, "w:left", b.offsets.map(|m| m.left)),
        (
            DocBorderSide::Bottom,
            "w:bottom",
            b.offsets.map(|m| m.bottom),
        ),
        (DocBorderSide::Right, "w:right", b.offsets.map(|m| m.right)),
    ] {
        if b.sides.as_ref().is_some_and(|sides| !sides.contains(&side)) {
            continue;
        }
        let width = units(b.width, 8.).clamp(2, 96).to_string();
        let space = units(distance.unwrap_or(b.offset), 1.)
            .clamp(0, 31)
            .to_string();
        let mut attributes = vec![
            ("w:val", style),
            ("w:sz", width.as_str()),
            ("w:color", color_value(&b.color)),
            ("w:space", space.as_str()),
        ];
        if b.effect == Some(DocBorderEffect::Shadow) {
            attributes.push(("w:shadow", "1"));
        }
        x.empty(tag, &attributes);
    }
    x.close("w:pgBorders");
}
