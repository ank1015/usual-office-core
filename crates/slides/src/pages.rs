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

/// Whether an object names a relationship (a media file's `r:link`, an OLE object's `r:id`):
/// its kept XML holds the id as an attribute's whole value.
fn names_rel(s: &ShapeChoice, id: &str) -> bool {
    let Ok(json) = serde_json::to_string(s) else {
        return false;
    };
    json.contains(&format!("\\\"{id}\\\"")) || json.contains(&format!("\"{id}\""))
}
