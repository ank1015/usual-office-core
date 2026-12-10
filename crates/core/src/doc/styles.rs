//! The styles every document has: Word's built-in ones, with their looks as Word's before 2023
//! (Calibri), so that the app, agents and a .docx written later agree (decision 0029).

use super::model::{DocStyle, ParagraphAlign};

/// A style, as the table in `spec/docs/engine.md` (DOCS-MODEL-003) has it.
struct Built {
    name: &'static str,
    font: &'static str,
    size: f64,
    color: &'static str,
    italic: bool,
    centred: bool,
    indent: Option<f64>,
    letter_spacing: Option<f64>,
    before: f64,
    after: f64,
    line: f64,
    next: Option<&'static str>,
}

const BODY: &str = "Calibri";
const HEADINGS: &str = "Calibri Light";

const fn style(name: &'static str, font: &'static str, size: f64, color: &'static str) -> Built {
    Built {
        name,
        font,
        size,
        color,
        italic: false,
        centred: false,
        indent: None,
        letter_spacing: None,
        before: 0.0,
        after: 0.0,
        line: 1.08,
        next: None,
    }
}

const fn heading(name: &'static str, size: f64, color: &'static str, before: f64) -> Built {
    Built {
        before,
        next: Some(NORMAL),
        ..style(name, HEADINGS, size, color)
    }
}

/// The style a paragraph has unless it is given another.
pub(crate) const NORMAL: &str = "Normal";

const STYLES: &[Built] = &[
    Built {
        after: 8.0,
        ..style(NORMAL, BODY, 11.0, "#000000")
    },
    Built {
        line: 1.0,
        ..style("No Spacing", BODY, 11.0, "#000000")
    },
    heading("Heading 1", 16.0, "#2F5496", 12.0),
    heading("Heading 2", 13.0, "#2F5496", 2.0),
    heading("Heading 3", 12.0, "#1F3763", 2.0),
    Built {
        italic: true,
        ..heading("Heading 4", 11.0, "#2F5496", 2.0)
    },
    heading("Heading 5", 11.0, "#2F5496", 2.0),
    heading("Heading 6", 11.0, "#1F3763", 2.0),
    Built {
        letter_spacing: Some(-0.5),
        line: 1.0,
        next: Some(NORMAL),
        ..style("Title", HEADINGS, 28.0, "#000000")
    },
    Built {
        letter_spacing: Some(0.75),
        after: 8.0,
        next: Some(NORMAL),
        ..style("Subtitle", BODY, 11.0, "#5A5A5A")
    },
    Built {
        italic: true,
        centred: true,
        indent: Some(43.2),
        before: 10.0,
        after: 8.0,
        ..style("Quote", BODY, 11.0, "#404040")
    },
    Built {
        line: 1.0,
        ..style("Header", BODY, 11.0, "#000000")
    },
    Built {
        line: 1.0,
        ..style("Footer", BODY, 11.0, "#000000")
    },
    style("Hyperlink", BODY, 11.0, "#0563C1"),
    Built {
        italic: true,
        ..heading("Heading 7", 11.0, "#404040", 2.0)
    },
    heading("Heading 8", 10.5, "#2F5496", 2.0),
    Built {
        italic: true,
        ..heading("Heading 9", 10.5, "#404040", 2.0)
    },
    Built {
        italic: true,
        centred: true,
        before: 10.0,
        after: 14.0,
        indent: Some(43.2),
        next: Some(NORMAL),
        ..style("Intense Quote", BODY, 11.0, "#4472C4")
    },
    Built {
        indent: Some(36.0),
        after: 8.0,
        ..style("List Paragraph", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(36.0),
        after: 8.0,
        ..style("List Bullet", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(36.0),
        after: 8.0,
        ..style("List Number", BODY, 11.0, "#000000")
    },
    Built {
        italic: true,
        before: 6.0,
        next: Some(NORMAL),
        line: 1.0,
        ..style("Caption", BODY, 9.0, "#44546A")
    },
    Built {
        italic: true,
        ..style("Emphasis", BODY, 11.0, "#000000")
    },
    Built {
        italic: true,
        ..style("Subtle Emphasis", BODY, 11.0, "#595959")
    },
    Built {
        italic: true,
        ..style("Intense Emphasis", BODY, 11.0, "#4472C4")
    },
    style("Strong", BODY, 11.0, "#000000"),
    Built {
        letter_spacing: Some(0.25),
        ..style("Book Title", BODY, 11.0, "#000000")
    },
    Built {
        line: 1.0,
        ..style("Footnote Text", BODY, 10.0, "#000000")
    },
    heading("TOC Heading", 16.0, "#2F5496", 12.0),
    Built {
        indent: Some(0.0),
        after: 5.0,
        line: 1.0,
        ..style("TOC 1", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(11.0),
        after: 5.0,
        line: 1.0,
        ..style("TOC 2", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(22.0),
        after: 5.0,
        line: 1.0,
        ..style("TOC 3", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(33.0),
        after: 5.0,
        line: 1.0,
        ..style("TOC 4", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(44.0),
        after: 5.0,
        line: 1.0,
        ..style("TOC 5", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(55.0),
        after: 5.0,
        line: 1.0,
        ..style("TOC 6", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(66.0),
        after: 5.0,
        line: 1.0,
        ..style("TOC 7", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(77.0),
        after: 5.0,
        line: 1.0,
        ..style("TOC 8", BODY, 11.0, "#000000")
    },
    Built {
        indent: Some(88.0),
        after: 5.0,
        line: 1.0,
        ..style("TOC 9", BODY, 11.0, "#000000")
    },
    style("Endnote Text", BODY, 10.0, "#000000"),
    style("Footnote Reference", BODY, 10.0, "#000000"),
    style("Endnote Reference", BODY, 10.0, "#000000"),
];

fn builtin_settings(name: &str) -> Option<super::ParagraphChanges> {
    use crate::{Change, ParagraphChanges, ParagraphList};
    if name.starts_with("Heading ") || name == "TOC Heading" {
        return Some(ParagraphChanges {
            keep_next: Change::Set(true),
            keep_lines: Change::Set(true),
            ..Default::default()
        });
    }
    if name == "Intense Quote" {
        let edge = crate::DocBorder {
            style: crate::DocBorderStyle::Single,
            width: 0.5,
            color: "#4472C4".into(),
            offset: 4.,
            offsets: None,
            sides: None,
            from_text: None,
            effect: None,
            display: None,
        };
        return Some(ParagraphChanges {
            borders: Change::Set(Box::new(crate::ParagraphBorders {
                top: Some(edge.clone()),
                bottom: Some(edge),
                ..Default::default()
            })),
            ..Default::default()
        });
    }
    let list = match name {
        "List Bullet" => Some(ParagraphList::Bullet {
            level: 0,
            bullet: None,
        }),
        "List Number" => Some(ParagraphList::Number {
            level: 0,
            format: None,
        }),
        "List Paragraph" => None,
        _ => return None,
    };
    Some(ParagraphChanges {
        contextual_spacing: Change::Set(true),
        list: list.map_or(Change::Keep, Change::Set),
        ..Default::default()
    })
}

static BUILTINS: std::sync::OnceLock<Vec<DocStyle>> = std::sync::OnceLock::new();

/// Cached built-in Word styles, allocated once per process.
pub(crate) fn builtins() -> &'static [DocStyle] {
    BUILTINS.get_or_init(build_all)
}

/// Every style a document has, in the order Word lists them.
pub(crate) fn all() -> Vec<DocStyle> {
    builtins().to_vec()
}

fn build_all() -> Vec<DocStyle> {
    STYLES
        .iter()
        .map(|built| DocStyle {
            name: built.name.to_owned(),
            font: built.font.to_owned(),
            size: built.size,
            color: built.color.to_owned(),
            bold: matches!(
                built.name,
                "Strong" | "Book Title" | "Intense Quote" | "Intense Emphasis" | "Caption"
            )
            .then_some(true),
            display_name: None,
            recommended: None,
            settings: builtin_settings(built.name),
            run: matches!(built.name, "Footnote Reference" | "Endnote Reference").then(|| {
                let mut m = super::Marks::default();
                m.set_script(Some(super::TextScript::Super));
                m.set_size(Some(10.));
                m
            }),
            character: matches!(
                built.name,
                "Hyperlink"
                    | "Footnote Reference"
                    | "Endnote Reference"
                    | "Strong"
                    | "Book Title"
                    | "Emphasis"
                    | "Intense Emphasis"
                    | "Subtle Emphasis"
            )
            .then_some(true),
            underline: (built.name == "Hyperlink").then_some(true),
            italic: built.italic.then_some(true),
            align: built.centred.then_some(ParagraphAlign::Center),
            space_before: built.before,
            space_after: built.after,
            line_spacing: built.line,
            indent_left: built.indent,
            indent_right: built.indent,
            letter_spacing: built.letter_spacing,
            next: built.next.map(str::to_owned),
        })
        .collect()
}

/// Whether a document has a style of this name.
pub(crate) fn is_style(name: &str) -> bool {
    STYLES.iter().any(|built| built.name == name)
}

/// The style of the paragraph Enter makes at the end of one of this style.
pub(crate) fn next_of(name: &str) -> Option<&'static str> {
    STYLES
        .iter()
        .find(|built| built.name == name)
        .and_then(|built| built.next)
}

pub(super) fn following<'a>(doc: &'a super::Doc, key: &str) -> Option<&'a str> {
    doc.styles
        .get(key)
        .map_or_else(|| next_of(key), |s| s.next.as_deref())
}

/// Resolve only for display. Native files and operations keep the sparse definitions.
pub(super) fn resolved(doc: &super::Doc) -> Vec<DocStyle> {
    let builtins = builtins();
    if doc.styles.is_empty() {
        return builtins.to_vec();
    }
    resolve_custom(doc, builtins)
}

/// Style-inherited `(ParagraphList, Option<Arc<ListNumbering>>)` keyed by style name.
/// Avoids cloning all 41 `DocStyle` structs on every `Document::view()` call.
pub(super) fn list_styles(
    doc: &super::Doc,
) -> std::collections::BTreeMap<
    String,
    (
        super::ParagraphList,
        Option<std::sync::Arc<super::ListNumbering>>,
    ),
> {
    if doc.styles.is_empty() {
        let mut out = std::collections::BTreeMap::new();
        for s in builtins() {
            if let Some(settings) = &s.settings
                && let crate::Change::Set(list) = &settings.list
            {
                let numbering = match &settings.numbering {
                    crate::Change::Set(n) => Some(n.clone()),
                    _ => None,
                };
                out.insert(s.name.clone(), (list.clone(), numbering));
            }
        }
        return out;
    }
    resolved(doc)
        .into_iter()
        .filter_map(|s| {
            let p = s.settings?.given();
            let props = p.props();
            props
                .list
                .clone()
                .map(|list| (s.name, (list, props.numbering.clone())))
        })
        .collect()
}

#[allow(clippy::too_many_lines)]
fn resolve_custom(doc: &super::Doc, builtins: &[DocStyle]) -> Vec<DocStyle> {
    use super::{Marks, Paragraph, ParagraphChanges};
    let mut result = builtins.to_vec();
    for (key, definition) in &doc.styles {
        let mut chain: Vec<&super::NamedStyle> = Vec::new();
        let mut parent = Some(key.as_str());
        while let Some(id) = parent {
            let Some(s) = doc.styles.get(id) else { break };
            if chain.iter().any(|seen| std::ptr::eq(*seen, s)) {
                break;
            }
            chain.push(s);
            parent = s.based_on.as_deref();
        }
        let character = definition.character == Some(true);
        let inherited = parent.and_then(|id| builtins.iter().find(|b| b.name == id));
        let mut look = inherited.unwrap_or(&builtins[0]).clone();
        let empty = Paragraph::new(String::new(), String::new());
        let mut p = empty.clone();
        if let Some(settings) = &look.settings {
            settings.apply(&mut p);
        }
        let mut run = if character && look.character == Some(true) {
            let mut m = look.run.clone().unwrap_or_default();
            m.set_bold(look.bold);
            m.set_italic(look.italic);
            m.set_underline(look.underline);
            m.set_color((look.color != "#000000").then(|| look.color.clone()));
            m
        } else {
            Marks::default()
        };
        if !character && inherited.is_none() && doc.style_defaults.is_some() {
            look.font = "Times New Roman".into();
            look.size = 10.;
            look.space_after = 0.;
            look.line_spacing = 1.;
        }
        for s in doc
            .style_defaults
            .iter()
            .filter(|_| !character && inherited.is_none())
            .chain(chain.into_iter().rev())
        {
            if !s.paragraph.line_spacing.is_keep()
                && let Some(pr) = p.props.as_deref_mut()
            {
                pr.line_rule = None;
            }
            let inherited_tabs = p.props.as_deref_mut().and_then(|pr| pr.tab_stops.take());
            s.paragraph.apply(&mut p);
            if let Some(mut tabs) = inherited_tabs {
                let own = p
                    .props
                    .as_deref_mut()
                    .and_then(|pr| pr.tab_stops.take())
                    .unwrap_or_default();
                let twips = |pos: f64| (pos * 20.).round() as i64;
                tabs.retain(|t| {
                    !own.iter()
                        .any(|stop| twips(stop.position) == twips(t.position))
                        && !s
                            .cleared_tabs
                            .iter()
                            .any(|pos| twips(*pos) == twips(t.position))
                });
                tabs.extend(own);
                usual_base::sort::sort_by(&mut tabs, |a, b| a.position.total_cmp(&b.position));
                p.props_mut().tab_stops = Some(tabs);
            }
            s.run.apply(&mut run);
            if s.letter_spacing.is_some() {
                look.letter_spacing = s.letter_spacing;
            }
        }
        look.name.clone_from(key);
        look.display_name = Some(definition.name.clone());
        look.character = definition.character;
        look.recommended = definition.recommended;
        look.next.clone_from(&definition.next);
        if let Some(value) = run.font() {
            look.font.clone_from(value);
        }
        if let Some(value) = run.color() {
            look.color.clone_from(value);
        }
        look.size = run.size().unwrap_or(look.size);
        look.bold = run.bold().or(look.bold);
        look.italic = run.italic().or(look.italic);
        look.underline = run.underline().or(look.underline);
        let pp = p.props();
        look.align = pp.align.or(look.align);
        look.space_before = pp.space_before.unwrap_or(look.space_before);
        look.space_after = pp.space_after.unwrap_or(look.space_after);
        look.line_spacing = pp.line_spacing.unwrap_or(look.line_spacing);
        look.indent_left = pp.indent_left.or(look.indent_left);
        look.indent_right = pp.indent_right.or(look.indent_right);
        look.settings = Some(ParagraphChanges::between(&empty, &p));
        look.run = Some(run);
        if let Some(old) = result.iter_mut().find(|s| s.name == *key) {
            *old = look;
        } else {
            result.push(look);
        }
    }
    result
}
