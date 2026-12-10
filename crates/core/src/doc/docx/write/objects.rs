//! Inline drawings, links, fields and section decoration.
use super::{Run, Stories, color_value, note_name, run_properties, units, xml};
use crate::doc::docx::names::{EMU, PIC};
use crate::doc::drawing::PictureEffect;
use crate::{
    DocBorder, DocBorderDisplay, DocBorderEffect, DocBorderSide, DocBorderStyle, DocObject, Toc,
};

/// Lift inherited prefixes onto the paragraph so imported math can be emitted verbatim.
pub(super) fn equation_namespaces(runs: &[Run]) -> xml::Namespaces {
    let mut scope = xml::Namespaces::new();
    for run in runs {
        if let Some(DocObject::Equation { namespaces, .. }) = run.marks.object() {
            for (prefix, uri) in namespaces {
                let attr = xml::namespace_attr(prefix);
                if super::parts::story_attributes()
                    .iter()
                    .any(|(name, known)| *name == attr && *known != uri)
                {
                    continue;
                }
                scope.entry(prefix.clone()).or_insert_with(|| uri.clone());
            }
        }
    }
    scope
}

pub(super) fn run<'a>(
    x: &mut xml::Writer,
    run: &'a Run,
    stories: &mut Stories<'a>,
    scope: &xml::Namespaces,
) {
    let marks = &run.marks;
    if let Some(link) = marks.link() {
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
    if let Some(DocObject::Link(s)) = marks.object() {
        open_link(x, s, None);
    }
    let instruction;
    let field = match marks.object() {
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
    let tracked = marks.inserted().is_some() || marks.deleted().is_some();
    // A revision can contain runs, but cannot contain a simple field or hyperlink.
    if let Some(instr) = field.filter(|_| !tracked) {
        // Word computes these when it paginates. The engine has no page layout.
        x.open("w:fldSimple", &[("w:instr", instr), ("w:dirty", "true")]);
    }
    if let Some(mark) = marks.inserted() {
        stories.revision(x, "w:ins", mark, false);
    }
    if let Some(mark) = marks.deleted() {
        stories.revision(x, "w:del", mark, false);
    }
    if let Some(instr) = field.filter(|_| tracked) {
        field_marker(x, "begin");
        x.open("w:r", &[]);
        x.leaf(
            if marks.deleted().is_some() {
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
    if let Some(DocObject::Equation {
        omml, namespaces, ..
    }) = marks.object()
    {
        if namespaces
            .iter()
            .all(|(prefix, uri)| scope.get(prefix) == Some(uri))
        {
            x.fragment(omml);
        } else {
            // Equations pasted from different sources can use one prefix for different URIs.
            x.fragment(&xml::standalone(omml, namespaces));
        }
    } else {
        content(x, run, stories);
    }
    if field.is_some() && tracked {
        field_marker(x, "end");
    }
    if marks.deleted().is_some() {
        x.close("w:del");
    }
    if marks.inserted().is_some() {
        x.close("w:ins");
    }
    if field.is_some() && !tracked {
        x.close("w:fldSimple");
    }
    if matches!(marks.object(), Some(DocObject::Link(_))) {
        close_link(x);
    }
    if marks.link().is_some() {
        x.close("w:hyperlink");
    }
}

fn content<'a>(x: &mut xml::Writer, run: &'a Run, stories: &mut Stories<'a>) {
    let marks = &run.marks;
    let text = if marks.deleted().is_some() {
        "w:delText"
    } else {
        "w:t"
    };
    if let Some(history) = marks.formatted() {
        let data = serde_json::to_string(history).expect("checked format revisions");
        x.open("w:r", &[("uo:formatted", &data)]);
    } else {
        x.open("w:r", &[]);
    }
    let style = if marks.link().is_some() {
        Some("Hyperlink")
    } else if let Some(DocObject::Note { note }) = marks.object() {
        stories
            .notes
            .get(note.as_str())
            .map(|(kind, _)| super::note_style(*kind))
    } else {
        None
    };
    run_properties(x, marks, style, stories);
    match marks.object() {
        Some(object @ (DocObject::Picture { .. } | DocObject::Shape(_))) => {
            stories.drawing_count += 1;
            let id = stories.drawing_count.to_string();
            drawing(x, &id, object, stories);
        }
        Some(DocObject::Note { note }) => {
            if let Some(&(kind, id)) = stories.notes.get(note.as_str()) {
                x.empty(
                    &format!("w:{}Reference", note_name(kind)),
                    &[("w:id", &id.to_string())],
                );
            }
        }
        Some(DocObject::Attachment { markup, parts, .. }) => {
            x.fragment(&stories.attachment(markup, parts));
        }
        Some(DocObject::Equation { .. }) => unreachable!("math is a paragraph child"),
        Some(DocObject::Reference { value, .. } | DocObject::Sequence { value, .. }) => {
            x.leaf(text, &[("xml:space", "preserve")], value);
        }
        Some(DocObject::Link(s)) => {
            for (i, line) in s
                .display()
                .lines()
                .flat_map(|s| s.split('\u{2028}'))
                .enumerate()
            {
                if i > 0 {
                    x.empty("w:br", &[]);
                }
                x.leaf(text, &[("xml:space", "preserve")], line);
            }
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

fn drawing<'a>(x: &mut xml::Writer, id: &str, object: &'a DocObject, stories: &mut Stories<'a>) {
    let (width, height, anchor, alt, decorative) = match object {
        DocObject::Picture {
            width,
            height,
            anchor,
            alt,
            decorative,
            ..
        } => (
            *width,
            *height,
            anchor,
            alt.as_deref(),
            *decorative == Some(true),
        ),
        DocObject::Shape(shape) => (
            shape.width,
            shape.height,
            &shape.anchor,
            shape.alt.as_deref(),
            shape.decorative == Some(true),
        ),
        _ => return,
    };
    let (cx, cy) = (
        units(width, EMU).max(1).to_string(),
        units(height, EMU).max(1).to_string(),
    );
    let extent = [("cx", cx.as_str()), ("cy", cy.as_str())];
    let name = format!("Picture {id}");
    x.open("w:drawing", &[]);
    let container = drawing_frame(x, anchor.as_deref(), &extent);
    let mut attrs = vec![("id", id), ("name", &name)];
    if let Some(alt) = alt {
        attrs.push(("descr", alt));
    }
    if decorative {
        x.open("wp:docPr", &attrs);
        x.open("a:extLst", &[]);
        x.open(
            "a:ext",
            &[("uri", "{C183D7F6-B498-43B3-948B-1728B52AA6E4}")],
        );
        x.empty(
            "adec:decorative",
            &[
                (
                    "xmlns:adec",
                    "http://schemas.microsoft.com/office/drawing/2017/decorative",
                ),
                ("val", "1"),
            ],
        );
        x.close("a:ext");
        x.close("a:extLst");
        x.close("wp:docPr");
    } else {
        x.empty("wp:docPr", &attrs);
    }
    x.open("wp:cNvGraphicFramePr", &[]);
    x.empty("a:graphicFrameLocks", &[("noChangeAspect", "1")]);
    x.close("wp:cNvGraphicFramePr");
    x.open("a:graphic", &[]);
    match object {
        DocObject::Picture {
            format,
            asset,
            border,
            appearance,
            ..
        } => {
            let (_, rel) = stories.image(*format, asset);
            picture_graphic(
                x,
                id,
                &rel,
                &name,
                &extent,
                border.as_deref(),
                appearance.as_deref(),
            );
        }
        DocObject::Shape(shape) => shape_graphic(x, shape, &extent, stories),
        _ => unreachable!(),
    }
    x.close("a:graphic");
    x.close(container);
    x.close("w:drawing");
}

fn drawing_frame(
    x: &mut xml::Writer,
    anchor: Option<&crate::DrawingAnchor>,
    extent: &[(&str, &str)],
) -> &'static str {
    let container = if let Some(anchor) = anchor {
        let gap = anchor.distance;
        x.open(
            "wp:anchor",
            &[
                ("distL", &units(gap.map_or(0., |m| m.left), EMU).to_string()),
                (
                    "distR",
                    &units(gap.map_or(0., |m| m.right), EMU).to_string(),
                ),
                ("distT", &units(gap.map_or(0., |m| m.top), EMU).to_string()),
                (
                    "distB",
                    &units(gap.map_or(0., |m| m.bottom), EMU).to_string(),
                ),
                ("simplePos", "0"),
                ("relativeHeight", &anchor.layer.to_string()),
                (
                    "behindDoc",
                    if anchor.wrap == crate::PictureWrap::BehindText {
                        "1"
                    } else {
                        "0"
                    },
                ),
                ("locked", "0"),
                ("layoutInCell", "1"),
                ("allowOverlap", "1"),
            ],
        );
        x.empty("wp:simplePos", &[("x", "0"), ("y", "0")]);
        for (tag, axis) in [
            ("wp:positionH", &anchor.horizontal),
            ("wp:positionV", &anchor.vertical),
        ] {
            x.open(tag, &[("relativeFrom", &axis.relative_from)]);
            if let Some(align) = &axis.align {
                x.leaf("wp:align", &[], align);
            } else {
                x.leaf("wp:posOffset", &[], &units(axis.offset, EMU).to_string());
            }
            x.close(tag);
        }
        "wp:anchor"
    } else {
        x.open(
            "wp:inline",
            &[
                ("distT", "0"),
                ("distB", "0"),
                ("distL", "0"),
                ("distR", "0"),
            ],
        );
        "wp:inline"
    };
    x.empty("wp:extent", extent);
    if let Some(anchor) = anchor {
        use crate::PictureWrap;
        let side = anchor.wrap_side.as_deref().unwrap_or("bothSides");
        match anchor.wrap {
            PictureWrap::Square => x.empty("wp:wrapSquare", &[("wrapText", side)]),
            PictureWrap::TopAndBottom => x.empty("wp:wrapTopAndBottom", &[]),
            PictureWrap::BehindText | PictureWrap::InFrontOfText => x.empty("wp:wrapNone", &[]),
            PictureWrap::Tight | PictureWrap::Through => {
                let tag = if anchor.wrap == PictureWrap::Tight {
                    "wp:wrapTight"
                } else {
                    "wp:wrapThrough"
                };
                x.open(tag, &[("wrapText", side)]);
                x.open("wp:wrapPolygon", &[("edited", "0")]);
                x.empty("wp:start", &[("x", "0"), ("y", "0")]);
                for (px, py) in [
                    ("21600", "0"),
                    ("21600", "21600"),
                    ("0", "21600"),
                    ("0", "0"),
                ] {
                    x.empty("wp:lineTo", &[("x", px), ("y", py)]);
                }
                x.close("wp:wrapPolygon");
                x.close(tag);
            }
        }
    }
    container
}

fn shape_graphic<'a>(
    x: &mut xml::Writer,
    shape: &'a crate::DrawingShape,
    extent: &[(&str, &str)],
    stories: &mut Stories<'a>,
) {
    const WPS: &str = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
    x.open("a:graphicData", &[("uri", WPS)]);
    x.open("wps:wsp", &[("xmlns:wps", WPS)]);
    x.empty(
        "wps:cNvSpPr",
        &[(
            "txBox",
            if shape.paragraphs.is_some() || shape.story.is_some() {
                "1"
            } else {
                "0"
            },
        )],
    );
    x.open("wps:spPr", &[]);
    x.open("a:xfrm", &[]);
    x.empty("a:off", &[("x", "0"), ("y", "0")]);
    x.empty("a:ext", extent);
    x.close("a:xfrm");
    x.open("a:prstGeom", &[("prst", &shape.preset)]);
    x.empty("a:avLst", &[]);
    x.close("a:prstGeom");
    if let Some(fill) = &shape.fill {
        x.open("a:solidFill", &[]);
        x.empty("a:srgbClr", &[("val", color_value(fill))]);
        x.close("a:solidFill");
    }
    x.open("a:ln", &[("w", "12700")]);
    x.open("a:solidFill", &[]);
    x.empty("a:srgbClr", &[("val", "305780")]);
    x.close("a:solidFill");
    x.close("a:ln");
    x.close("wps:spPr");
    if let Some(story) = &shape.story {
        x.open("wps:txbx", &[]);
        x.open("w:txbxContent", &[("uo:story", &story.id)]);
        for p in &story.paragraphs {
            super::paragraph_element(x, p, stories, None);
        }
        x.close("w:txbxContent");
        x.close("wps:txbx");
    } else if let Some(ps) = &shape.paragraphs {
        x.open("wps:txbx", &[]);
        x.open("w:txbxContent", &[]);
        for p in ps {
            x.open("w:p", &[]);
            x.open("w:r", &[]);
            x.leaf("w:t", &[("xml:space", "preserve")], p);
            x.close("w:r");
            x.close("w:p");
        }
        x.close("w:txbxContent");
        x.close("wps:txbx");
    }
    x.empty("wps:bodyPr", &[]);
    x.close("wps:wsp");
    x.close("a:graphicData");
}

fn picture_graphic(
    x: &mut xml::Writer,
    id: &str,
    rel: &str,
    name: &str,
    extent: &[(&str, &str)],
    border: Option<&crate::PictureBorder>,
    appearance: Option<&crate::doc::drawing::PictureAppearance>,
) {
    x.open("a:graphicData", &[("uri", PIC)]);
    x.open("pic:pic", &[]);
    x.open("pic:nvPicPr", &[]);
    x.empty("pic:cNvPr", &[("id", id), ("name", name)]);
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
    x.empty("a:ext", extent);
    x.close("a:xfrm");
    x.open(
        "a:prstGeom",
        &[("prst", appearance.map_or("rect", |a| a.geometry.as_str()))],
    );
    x.empty("a:avLst", &[]);
    x.close("a:prstGeom");
    if let Some(border) = border {
        x.open("a:ln", &[("w", &units(border.width, EMU).to_string())]);
        x.open("a:solidFill", &[]);
        x.empty("a:srgbClr", &[("val", color_value(&border.color))]);
        x.close("a:solidFill");
        x.empty(
            "a:prstDash",
            &[(
                "val",
                match border.style {
                    DocBorderStyle::Dotted => "dot",
                    DocBorderStyle::Dashed => "dash",
                    _ => "solid",
                },
            )],
        );
        x.close("a:ln");
    }
    if let Some(effect) = appearance.and_then(|a| a.effect) {
        if effect == PictureEffect::Bevel {
            x.open("a:sp3d", &[]);
            x.empty("a:bevelT", &[("w", "50800"), ("h", "38100")]);
            x.close("a:sp3d");
        } else {
            x.open("a:effectLst", &[]);
            match effect {
                PictureEffect::Shadow => {
                    x.open(
                        "a:outerShdw",
                        &[("blurRad", "38100"), ("dist", "25400"), ("dir", "2700000")],
                    );
                    x.open("a:srgbClr", &[("val", "000000")]);
                    x.empty("a:alpha", &[("val", "45000")]);
                    x.close("a:srgbClr");
                    x.close("a:outerShdw");
                }
                PictureEffect::Reflection => x.empty(
                    "a:reflection",
                    &[
                        ("stA", "35000"),
                        ("endPos", "45000"),
                        ("sy", "-100000"),
                        ("algn", "bl"),
                    ],
                ),
                PictureEffect::SoftEdge => x.empty("a:softEdge", &[("rad", "50800")]),
                PictureEffect::Bevel => unreachable!(),
            }
            x.close("a:effectLst");
        }
    }
    for tag in ["pic:spPr", "pic:pic", "a:graphicData"] {
        x.close(tag);
    }
}

fn field_marker(x: &mut xml::Writer, kind: &str) {
    x.open("w:r", &[]);
    x.empty("w:fldChar", &[("w:fldCharType", kind)]);
    x.close("w:r");
}

fn toc_instruction(t: &Toc, opts: &crate::TocOptions) -> String {
    use std::fmt::Write as _;
    let mut instruction = String::from(" TOC");
    if t.mapped_only != Some(true) {
        write!(
            instruction,
            r#" \o "{}-{}""#,
            t.first_level.unwrap_or(1).min(t.levels),
            t.levels
        )
        .unwrap();
    }
    if !t.style_levels.is_empty() {
        let pairs = t
            .style_levels
            .iter()
            .filter(|(_, level)| **level <= t.levels)
            .map(|(style, n)| format!("{style},{n}"))
            .collect::<Vec<_>>()
            .join(",");
        write!(instruction, r#" \t "{pairs}""#).unwrap();
    }
    if opts.hyperlinks {
        instruction.push_str(r" \h");
    }
    if let Some(switches) = &t.word_switches {
        for switch in switches {
            instruction.push(' ');
            instruction.push_str(switch);
        }
    } else {
        instruction.push_str(r" \z");
        if t.mapped_only != Some(true) {
            instruction.push_str(r" \u");
        }
    }
    if !opts.page_numbers {
        instruction.push_str(r" \n");
    } else if let Some([first, last]) = opts.omit_page_levels {
        write!(instruction, r#" \n "{first}-{last}""#).unwrap();
    }
    if !opts.right_align {
        write!(
            instruction,
            r#" \p "{}""#,
            opts.separator.as_deref().unwrap_or(" ")
        )
        .unwrap();
    }
    instruction.push(' ');
    instruction
}

fn toc_row(
    x: &mut xml::Writer,
    opts: &crate::TocOptions,
    width: f64,
    attrs: &[(&str, &str)],
    level: Option<u8>,
) {
    x.open("w:p", attrs);
    x.open("w:pPr", &[]);
    if let Some(level) = level {
        x.empty("w:pStyle", &[("w:val", &format!("TOC{level}"))]);
    }
    if opts.right_align && opts.page_numbers {
        let leader = match opts.leader {
            crate::TabLeader::Dot => "dot",
            crate::TabLeader::None => "none",
            crate::TabLeader::Hyphen => "hyphen",
            crate::TabLeader::Underscore => "underscore",
        };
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
    }
    x.close("w:pPr");
}

pub(super) fn toc(x: &mut xml::Writer, t: &Toc, stories: &Stories, width: f64) {
    let opts = t.options.clone().unwrap_or_default();
    let saved = t
        .options
        .as_ref()
        .map(|o| serde_json::to_string(o).expect("TOC options"));
    let mut attrs: Vec<_> = saved
        .as_deref()
        .map(|s| ("uo:tocOptions", s))
        .into_iter()
        .collect();
    if !t.manual_rows.is_empty() {
        attrs.push(("uo:authoredRows", "1"));
    }
    toc_row(
        x,
        &opts,
        width,
        &attrs,
        t.entries.iter().flatten().next().map(|e| e.level),
    );
    x.open("w:r", &[]);
    x.empty(
        "w:fldChar",
        &[("w:fldCharType", "begin"), ("w:dirty", "true")],
    );
    x.close("w:r");
    x.open("w:r", &[]);
    x.leaf(
        "w:instrText",
        &[("xml:space", "preserve")],
        &toc_instruction(t, &opts),
    );
    x.close("w:r");
    field_marker(x, "separate");
    for (i, entry) in t.entries.iter().flatten().enumerate() {
        if i > 0 {
            x.close("w:p");
            toc_row(x, &opts, width, &[], Some(entry.level));
        }
        let name = stories.anchor_names.get(entry.paragraph.as_str());
        if let Some(name) = name.filter(|_| opts.hyperlinks) {
            x.open("w:hyperlink", &[("w:anchor", name)]);
        }
        let cache: Vec<_> = entry
            .cached_page
            .as_deref()
            .map(|page| ("uo:authoredPage", page))
            .into_iter()
            .collect();
        x.open("w:r", &cache);
        x.leaf("w:t", &[("xml:space", "preserve")], &entry.text);
        x.close("w:r");
        if opts.page_numbers
            && !opts
                .omit_page_levels
                .is_some_and(|[first, last]| (first..=last).contains(&entry.level))
        {
            x.open("w:r", &[]);
            if opts.right_align {
                x.empty("w:tab", &[]);
            } else {
                x.leaf(
                    "w:t",
                    &[("xml:space", "preserve")],
                    opts.separator.as_deref().unwrap_or(" "),
                );
            }
            x.close("w:r");
            if let Some(name) = name {
                x.open(
                    "w:fldSimple",
                    &[("w:instr", &format!("PAGEREF {name}")), ("w:dirty", "true")],
                );
            }
            x.open("w:r", &[]);
            x.leaf("w:t", &[], entry.cached_page.as_deref().unwrap_or("1"));
            x.close("w:r");
            if name.is_some() {
                x.close("w:fldSimple");
            }
        }
        if opts.hyperlinks && name.is_some() {
            x.close("w:hyperlink");
        }
    }
    stories.anchors.write(x, &t.id, 0);
    field_marker(x, "end");
    x.close("w:p");
}

pub(super) fn page_border(x: &mut xml::Writer, b: &DocBorder) {
    let style = match b.style {
        DocBorderStyle::Wave => "wave",
        DocBorderStyle::ThinThickThinSmallGap => "thinThickThinSmallGap",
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
fn open_link(x: &mut xml::Writer, state: &crate::LinkState, block: Option<&crate::LinkedBlock>) {
    let data = serde_json::to_string(state).expect("native link");
    let style = block.and_then(|b| b.style.as_deref()).unwrap_or_default();
    let look = block
        .and_then(|b| b.look)
        .map(|l| l.to_string())
        .unwrap_or_default();
    x.open(
        "w:sdt",
        &[
            ("uo:linkState", &data),
            ("uo:tableStyle", style),
            ("uo:tableLook", &look),
        ],
    );
    x.open("w:sdtPr", &[]);
    x.empty(
        "w:tag",
        &[(
            "w:val",
            &format!(
                "usual-office-link:{}",
                serde_json::to_string(&state.link).expect("reference")
            ),
        )],
    );
    x.empty("w:lock", &[("w:val", "sdtContentLocked")]);
    x.close("w:sdtPr");
    x.open("w:sdtContent", &[]);
}
fn close_link(x: &mut xml::Writer) {
    x.close("w:sdtContent");
    x.close("w:sdt");
}
pub(super) fn linked_block(x: &mut xml::Writer, b: &crate::LinkedBlock) {
    open_link(x, &b.state, Some(b));
    let paragraph = |x: &mut xml::Writer, s: &str, style: Option<&str>| {
        x.open("w:p", &[]);
        if let Some(style) = style {
            x.open("w:pPr", &[]);
            x.empty("w:pStyle", &[("w:val", super::style_id(style))]);
            x.close("w:pPr");
        }
        x.open("w:r", &[]);
        for (i, line) in s.split(['\n', '\u{2028}']).enumerate() {
            if i > 0 {
                x.empty("w:br", &[]);
            }
            x.leaf("w:t", &[("xml:space", "preserve")], line);
        }
        x.close("w:r");
        x.close("w:p");
    };
    match &b.state.cached {
        Some(value @ crate::LinkValue::Table { columns, rows, .. }) => {
            x.open("w:tbl", &[]);
            x.open("w:tblPr", &[]);
            let id = crate::doc::docx::names::TABLE_STYLES
                .iter()
                .find(|(name, _)| Some(*name) == b.style.as_deref())
                .map_or("TableGrid", |(_, id)| *id);
            x.empty("w:tblStyle", &[("w:val", id)]);
            x.empty(
                "w:tblLook",
                &[("w:val", &format!("{:04X}", b.look.unwrap_or(0x420)))],
            );
            x.close("w:tblPr");
            x.open("w:tblGrid", &[]);
            for _ in columns {
                x.empty("w:gridCol", &[]);
            }
            x.close("w:tblGrid");
            // A header row only when the names are one: Word's repeated header row.
            let header = value.header();
            let names = columns.iter().map(|c| c.name.as_str()).collect::<Vec<_>>();
            for (i, row) in header
                .then_some(names)
                .into_iter()
                .chain(
                    rows.iter()
                        .map(|r| r.iter().map(|c| c.text.as_str()).collect()),
                )
                .enumerate()
            {
                x.open("w:tr", &[]);
                if header && i == 0 {
                    x.open("w:trPr", &[]);
                    x.empty("w:tblHeader", &[]);
                    x.close("w:trPr");
                }
                for cell in row {
                    x.open("w:tc", &[]);
                    paragraph(x, cell, None);
                    x.close("w:tc");
                }
                x.close("w:tr");
            }
            x.close("w:tbl");
        }
        Some(crate::LinkValue::Text { paragraphs }) => {
            for p in paragraphs {
                paragraph(x, &p.text, p.style.as_deref());
            }
        }
        _ => paragraph(x, &b.state.display(), None),
    }
    close_link(x);
}
