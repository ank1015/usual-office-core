//! Reads for the editor's views (SLIDES-MODEL-018, SLIDES-EDIT-009, -013, SLIDES-PPTX-006): the
//! masters with their layouts, the sections, a slide, layout or master by id, and what a file
//! had that the deck cannot keep or show.

use crate::model::{Deck, Owner, walk};
use crate::pml::ShapeChoice;
use serde::Serialize;
use usual_drawingml::props::Effects;

/// A layout as `deck.masters()` gives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct MasterLayoutView {
    pub id: String,
    pub name: String,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    pub preserve: bool,
    pub show_master_shapes: bool,
    /// The indexes of the slides on it.
    pub slides: Vec<usize>,
}

/// A master as `deck.masters()` gives it, with its layouts in order.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct MasterView {
    pub id: String,
    pub name: String,
    pub theme: String,
    pub preserve: bool,
    pub layouts: Vec<MasterLayoutView>,
}

/// A section as `deck.sections()` gives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct SectionView {
    pub id: String,
    pub name: String,
    /// The index of its first slide.
    pub start: usize,
    /// How many slides it has.
    pub count: usize,
}

/// Something a file had that the deck cannot keep or show (SLIDES-PPTX-006).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct Finding {
    /// `external_media`, `external_link`, `macros`, `font_not_read` or `approximated`.
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slide: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape: Option<String>,
    pub message: String,
}

fn rel_kind(kind: &str) -> &str {
    kind.rsplit('/').next().unwrap_or(kind)
}

/// Whether an object is drawn approximately: 3D, effects the painter approximates, or a chart
/// or `SmartArt` drawn as its box.
fn approximated(s: &ShapeChoice) -> bool {
    if matches!(crate::reads::object_kind(s), "chart" | "smartArt") {
        return true;
    }
    let Some(p) = s.shape_props() else {
        return false;
    };
    if p.sp3d.is_some() {
        return true;
    }
    match p.effects.as_deref() {
        Some(Effects::List(l)) => {
            l.reflection.is_some() || l.preset_shadow.is_some() || l.blur.is_some()
        }
        Some(_) => true,
        None => false,
    }
}

impl Deck {
    /// A slide, layout or master by id: what `deck.slide` and `deck.displayList` take.
    pub fn page(&self, id: &str) -> Option<Owner<'_>> {
        if let Some(s) = self.slide(id) {
            return Some(Owner::Slide(s));
        }
        if let Some((m, l)) = self.layout(id) {
            return Some(Owner::Layout(m, l));
        }
        self.master(id).map(Owner::Master)
    }

    /// The masters with their layouts, in order (`deck.masters()`).
    pub fn master_views(&self) -> Vec<MasterView> {
        let name = |c: Option<&crate::pml::CommonSlideData>| {
            c.and_then(|c| c.name.clone()).unwrap_or_default()
        };
        self.masters
            .iter()
            .map(|m| MasterView {
                id: m.id.clone(),
                name: name(m.xml.c_sld.as_deref()),
                theme: m.theme.clone(),
                preserve: m.xml.preserve == Some(true),
                layouts: m
                    .layouts
                    .iter()
                    .map(|l| MasterLayoutView {
                        id: l.id.clone(),
                        name: name(l.xml.c_sld.as_deref()),
                        kind: l.xml.kind.clone(),
                        preserve: l.xml.preserve == Some(true),
                        show_master_shapes: l.xml.show_master_sp != Some(false),
                        slides: self
                            .slides
                            .iter()
                            .enumerate()
                            .filter(|(_, s)| s.layout == l.id)
                            .map(|(i, _)| i)
                            .collect(),
                    })
                    .collect(),
            })
            .collect()
    }

    /// The sections in order (`deck.sections()`).
    pub fn section_views(&self) -> Vec<SectionView> {
        self.sections
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let end = self
                    .sections
                    .get(i + 1)
                    .map_or(self.slides.len(), |n| n.start)
                    .max(s.start);
                SectionView {
                    id: s.id.clone(),
                    name: s.name.clone(),
                    start: s.start,
                    count: end.min(self.slides.len()).saturating_sub(s.start),
                }
            })
            .collect()
    }

    /// What the file had that the deck cannot keep or show (`deck.importReport()`,
    /// SLIDES-PPTX-006), in the table's order of codes: linked media, linked objects, macros,
    /// embedded fonts, then what is drawn approximately.
    pub fn import_report(&self) -> Vec<Finding> {
        let mut out = Vec::new();
        let linked = |code: &str, kinds: &[&str], message: &str, out: &mut Vec<Finding>| {
            for s in &self.slides {
                for rel in s
                    .rels
                    .iter()
                    .filter(|r| r.external && kinds.contains(&rel_kind(&r.kind)))
                {
                    let mut shape = None;
                    walk(Owner::Slide(s).shapes(), &mut |x| {
                        if shape.is_none() && names_rel(x, &rel.id) {
                            shape = Some(x.id().to_owned());
                        }
                    });
                    out.push(Finding {
                        code: code.into(),
                        slide: Some(s.id.clone()),
                        shape,
                        message: message.into(),
                    });
                }
            }
        };
        linked(
            "external_media",
            &["video", "audio", "media"],
            "A video or audio linked to a file outside the package: kept as a link, not playable",
            &mut out,
        );
        linked(
            "external_link",
            &["oleObject", "package"],
            "An object linked to an outside file: drawn from its picture, not updated",
            &mut out,
        );
        for k in &self.kept {
            if k.rels
                .iter()
                .any(|r| r.external && matches!(rel_kind(&r.kind), "oleObject" | "package"))
                || (k.content_type.contains("drawingml.chart") && k.rels.iter().any(|r| r.external))
            {
                out.push(Finding {
                    code: "external_link".into(),
                    slide: None,
                    shape: None,
                    message: format!(
                        "{} is linked to an outside file: drawn from its picture, not updated",
                        k.path
                    ),
                });
            }
        }
        let macro_type = |t: &str| t.contains("vbaProject") || t.contains("macroEnabled");
        if self.kept.iter().any(|k| {
            k.path.to_ascii_lowercase().ends_with("vbaproject.bin") || macro_type(&k.content_type)
        }) || self.package.overrides.iter().any(|(_, t)| macro_type(t))
        {
            out.push(Finding {
                code: "macros".into(),
                slide: None,
                shape: None,
                message: "Macros: kept, not run".into(),
            });
        }
        // Embedded fonts the deck cannot draw with (SLIDES-MODEL-016): compressed or unknown.
        let parts = self
            .kept
            .iter()
            .map(|k| (&k.path, &k.content_type, &k.asset))
            .chain(
                self.assets
                    .iter()
                    .map(|a| (&a.path, &a.content_type, &a.id)),
            );
        for (path, content_type, asset) in parts {
            let t = content_type.to_ascii_lowercase();
            let font = t.contains("font") || path.to_ascii_lowercase().ends_with(".fntdata");
            if font && self.font_data(asset).is_none() {
                out.push(Finding {
                    code: "font_not_read".into(),
                    slide: None,
                    shape: None,
                    message: format!("{path}: kept, and a substitute drawn"),
                });
            }
        }
        for s in &self.slides {
            walk(Owner::Slide(s).shapes(), &mut |x| {
                if approximated(x) {
                    out.push(Finding {
                        code: "approximated".into(),
                        slide: Some(s.id.clone()),
                        shape: Some(x.id().to_owned()),
                        message: "Drawn approximately".into(),
                    });
                }
            });
        }
        out
    }
}

fn xml_names_rel(xml: &str, id: &str) -> bool {
    let bytes = xml.as_bytes();
    let needle = id.as_bytes();
    let nlen = needle.len();
    if nlen == 0 || bytes.len() < nlen + 2 {
        return false;
    }
    let mut start = 0;
    while let Some(pos) = xml[start..].find(id) {
        let abs = start + pos;
        if abs > 0 && abs + nlen < bytes.len() {
            let before = bytes[abs - 1];
            let after = bytes[abs + nlen];
            if (before == b'"' && after == b'"') || (before == b'\'' && after == b'\'') {
                return true;
            }
        }
        start = abs + 1;
    }
    false
}

fn kept_names_rel(kept: &usual_drawingml::xml::Kept, id: &str) -> bool {
    kept.attrs().iter().any(|a| a.value == id)
        || kept
            .children()
            .iter()
            .any(|c| xml_names_rel(&c.raw.xml, id))
}

fn blip_names_rel(blip: &usual_drawingml::props::Blip, id: &str) -> bool {
    blip.embed.as_deref() == Some(id)
        || blip.link.as_deref() == Some(id)
        || kept_names_rel(&blip.kept, id)
}

fn fill_names_rel(fill: &usual_drawingml::props::Fill, id: &str) -> bool {
    match fill {
        usual_drawingml::props::Fill::Picture(bf) => {
            bf.blip.as_deref().is_some_and(|b| blip_names_rel(b, id))
                || kept_names_rel(&bf.kept, id)
        }
        usual_drawingml::props::Fill::Solid(h) => kept_names_rel(&h.kept, id),
        usual_drawingml::props::Fill::Gradient(g) => kept_names_rel(&g.kept, id),
        usual_drawingml::props::Fill::Pattern(p) => kept_names_rel(&p.kept, id),
        usual_drawingml::props::Fill::None(e) | usual_drawingml::props::Fill::Group(e) => {
            kept_names_rel(&e.kept, id)
        }
    }
}

fn nv_names_rel(nv: &usual_drawingml::props::NonVisual, id: &str) -> bool {
    nv.hlink_click
        .as_deref()
        .is_some_and(|h| h.id.as_deref() == Some(id) || kept_names_rel(&h.kept, id))
        || nv
            .hlink_hover
            .as_deref()
            .is_some_and(|h| h.id.as_deref() == Some(id) || kept_names_rel(&h.kept, id))
        || kept_names_rel(&nv.kept, id)
}

fn sp_pr_names_rel(p: &usual_drawingml::props::ShapeProps, id: &str) -> bool {
    p.fill.as_deref().is_some_and(|f| fill_names_rel(f, id))
        || p.ln.as_deref().is_some_and(|l| {
            l.fill.as_deref().is_some_and(|f| fill_names_rel(f, id)) || kept_names_rel(&l.kept, id)
        })
        || kept_names_rel(&p.kept, id)
}

fn text_body_names_rel(body: &usual_drawingml::text::TextBody, id: &str) -> bool {
    if kept_names_rel(&body.kept, id) {
        return true;
    }
    let rpr_hit = |r: &usual_drawingml::text::RunProps| {
        r.hlink_click
            .as_deref()
            .is_some_and(|h| h.id.as_deref() == Some(id) || kept_names_rel(&h.kept, id))
            || r.hlink_mouse_over
                .as_deref()
                .is_some_and(|h| h.id.as_deref() == Some(id) || kept_names_rel(&h.kept, id))
            || r.fill.as_deref().is_some_and(|f| fill_names_rel(f, id))
            || kept_names_rel(&r.kept, id)
    };
    body.paragraphs.iter().any(|p| {
        kept_names_rel(&p.kept, id)
            || p.p_pr.as_deref().is_some_and(|pp| {
                kept_names_rel(&pp.kept, id)
                    || matches!(
                        pp.bullet.as_deref(),
                        Some(usual_drawingml::text::Bullet::Picture(bp))
                            if bp.blip.as_deref().is_some_and(|b| blip_names_rel(b, id))
                                || kept_names_rel(&bp.kept, id)
                    )
            })
            || p.end_para_rpr.as_deref().is_some_and(rpr_hit)
            || p.runs.iter().any(|run| match run {
                usual_drawingml::text::TextRun::Run(r) => {
                    r.r_pr.as_deref().is_some_and(rpr_hit) || kept_names_rel(&r.kept, id)
                }
                usual_drawingml::text::TextRun::Break(b) => {
                    b.r_pr.as_deref().is_some_and(rpr_hit) || kept_names_rel(&b.kept, id)
                }
                usual_drawingml::text::TextRun::Field(f) => {
                    f.r_pr.as_deref().is_some_and(rpr_hit) || kept_names_rel(&f.kept, id)
                }
                usual_drawingml::text::TextRun::Other(raw) => xml_names_rel(&raw.xml, id),
            })
    })
}

fn nv_parts_names_rel(
    kept: &usual_drawingml::xml::Kept,
    c_nv_pr: Option<&usual_drawingml::props::NonVisual>,
    nv_pr: Option<&crate::pml::AppProps>,
    id: &str,
) -> bool {
    kept_names_rel(kept, id)
        || c_nv_pr.is_some_and(|n| nv_names_rel(n, id))
        || nv_pr.is_some_and(|a| kept_names_rel(&a.kept, id))
}

fn graphic_names_rel(g: &crate::pml::Graphic, id: &str) -> bool {
    kept_names_rel(&g.kept, id)
        || g.data.as_deref().is_some_and(|d| {
            kept_names_rel(&d.kept, id)
                || d.table.as_deref().is_some_and(|t| {
                    kept_names_rel(&t.kept, id)
                        || t.rows.iter().any(|r| {
                            r.cells.iter().any(|c| {
                                kept_names_rel(&c.kept, id)
                                    || c.tx_body
                                        .as_deref()
                                        .is_some_and(|tb| text_body_names_rel(tb, id))
                            })
                        })
                })
        })
}

/// Whether an object names a relationship (a media file's `r:link`, an OLE object's `r:id`):
/// walked directly over the shape AST without JSON serialization.
fn names_rel(s: &ShapeChoice, id: &str) -> bool {
    match s {
        ShapeChoice::Shape(sp) => {
            kept_names_rel(&sp.kept, id)
                || sp.nv.as_deref().is_some_and(|nv| {
                    nv_parts_names_rel(&nv.kept, nv.c_nv_pr.as_deref(), nv.nv_pr.as_deref(), id)
                })
                || sp.sp_pr.as_deref().is_some_and(|p| sp_pr_names_rel(p, id))
                || sp
                    .tx_body
                    .as_deref()
                    .is_some_and(|t| text_body_names_rel(t, id))
        }
        ShapeChoice::Picture(p) => {
            kept_names_rel(&p.kept, id)
                || p.nv.as_deref().is_some_and(|nv| {
                    nv_parts_names_rel(&nv.kept, nv.c_nv_pr.as_deref(), nv.nv_pr.as_deref(), id)
                })
                || p.blip_fill.as_deref().is_some_and(|bf| {
                    bf.blip.as_deref().is_some_and(|b| blip_names_rel(b, id))
                        || kept_names_rel(&bf.kept, id)
                })
                || p.sp_pr.as_deref().is_some_and(|sp| sp_pr_names_rel(sp, id))
        }
        ShapeChoice::Connector(c) => {
            kept_names_rel(&c.kept, id)
                || c.nv.as_deref().is_some_and(|nv| {
                    nv_parts_names_rel(&nv.kept, nv.c_nv_pr.as_deref(), nv.nv_pr.as_deref(), id)
                })
                || c.sp_pr.as_deref().is_some_and(|p| sp_pr_names_rel(p, id))
        }
        ShapeChoice::Frame(f) => {
            kept_names_rel(&f.kept, id)
                || f.nv.as_deref().is_some_and(|nv| {
                    nv_parts_names_rel(&nv.kept, nv.c_nv_pr.as_deref(), nv.nv_pr.as_deref(), id)
                })
                || f.graphic
                    .as_deref()
                    .is_some_and(|g| graphic_names_rel(g, id))
        }
        ShapeChoice::ContentPart(cp) => {
            cp.rel.as_deref() == Some(id)
                || kept_names_rel(&cp.kept, id)
                || cp.nv.as_deref().is_some_and(|nv| {
                    kept_names_rel(&nv.kept, id)
                        || nv.c_nv_pr.as_deref().is_some_and(|n| nv_names_rel(n, id))
                })
        }
        ShapeChoice::Group(g) => {
            kept_names_rel(&g.kept, id)
                || g.nv.as_deref().is_some_and(|nv| {
                    nv_parts_names_rel(&nv.kept, nv.c_nv_pr.as_deref(), nv.nv_pr.as_deref(), id)
                })
                || g.grp_sp_pr.as_deref().is_some_and(|gp| {
                    gp.fill.as_deref().is_some_and(|f| fill_names_rel(f, id))
                        || kept_names_rel(&gp.kept, id)
                })
                || g.shapes.iter().any(|child| names_rel(child, id))
        }
        ShapeChoice::Alternate(alt) => {
            kept_names_rel(&alt.kept, id)
                || alt.choices.iter().chain(alt.fallback.iter()).any(|b| {
                    kept_names_rel(&b.kept, id) || b.items.iter().any(|x| names_rel(x, id))
                })
        }
        ShapeChoice::Other(raw) => xml_names_rel(&raw.xml, id),
    }
}
