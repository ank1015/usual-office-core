//! Reading a .docx into a document (DOCS-FILE-005 to 008): its paragraphs in order, wherever
//! they are (the body, tables, text boxes), each with the nearest of the document's styles and,
//! as its own formatting, what makes it look as it did; its lists; its page. What a document
//! has no place for is left out, and counted.

mod chart;
mod comments;
mod fields;
mod toc_options;
use super::review;
mod parts;
mod table;
use super::R;
use super::names::{A, EMU, IMAGES, PIC, TABLE_STYLES, WP, note_name};
use crate::{DocBlock, DocLineNumbers, DocNote, DocObject, LineNumberRestart, NoteKind, Toc};
use parts::Links;
use std::collections::HashMap;

use super::{
    DocxLeftOut, DocxRead, HALF_POINTS, HIGHLIGHTS, LINES, STYLE_IDS, TWIPS, W, from_units, units,
};
use crate::doc::label::{self, LEVELS};
use crate::doc::model::{
    Doc, DocMargins, DocPage, DocStyle, LETTER, Marks, NumberingFormat, Paragraph, ParagraphAlign,
    ParagraphList, Run, TextScript, UnderlineStyle,
};
use crate::doc::{MAX_FONT_SIZE, is_page, styles, text};
use crate::ooxml::xml::{self, Element, Node};
use crate::ooxml::zip::Archive;
use crate::{
    Error, LineRule, ListLevel, ListNumbering, ParagraphBorders, TabAlignment, TabLeader, TabStop,
};

const MC: &str = "http://schemas.openxmlformats.org/markup-compatibility/2006";
use crate::ooxml::xml::MATH;
const DRAWING: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PACKAGE_RELATIONSHIPS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";

fn invalid(why: impl Into<String>) -> Error {
    Error::InvalidDocx(why.into())
}

/// Reads a .docx.
pub(crate) fn read(bytes: &[u8]) -> Result<DocxRead, Error> {
    let archive = Archive::new(bytes).map_err(invalid)?;
    parts::document(&archive)
}

/// An element's `w:val`.
fn val(element: &Element) -> Option<&str> {
    element.attr(W, "val")
}

fn integer(element: &Element, name: &str) -> Option<u32> {
    element.attr(W, name)?.trim().parse().ok()
}

fn number(element: &Element, name: &str) -> Option<f64> {
    element
        .attr(W, name)?
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
}

/// A toggle's value: on unless its `w:val` turns it off.
fn on(element: &Element) -> bool {
    !matches!(val(element), Some("0" | "false" | "off"))
}

/// A colour as `#RRGGBB`, from Word's `RRGGBB`: `None` for `auto` or what is not one.
fn hex(value: &str) -> Option<String> {
    (value.len() == 6 && value.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| format!("#{}", value.to_ascii_uppercase()))
}

/// The page a section has: its size and margins, when they make a page.
fn page_of(section: &Element) -> Option<DocPage> {
    let size = section.child(W, "pgSz");
    let margins = section.child(W, "pgMar");
    let length = |element: Option<&Element>, name: &str, default: f64| {
        element
            .and_then(|e| number(e, name))
            .map_or(default, |twips| from_units(twips.abs(), TWIPS))
    };
    let mut page = DocPage {
        width: length(size, "w", LETTER.width),
        height: length(size, "h", LETTER.height),
        margins: DocMargins {
            top: length(margins, "top", LETTER.margins.top),
            right: length(margins, "right", LETTER.margins.right),
            bottom: length(margins, "bottom", LETTER.margins.bottom),
            left: length(margins, "left", LETTER.margins.left),
        },
        header_distance: length(margins, "header", LETTER.header_distance),
        footer_distance: length(margins, "footer", LETTER.footer_distance),
        border: parts::border(section),
        line_numbers: section.child(W, "lnNumType").map(line_numbers),
        ..LETTER
    };
    if let Some(cols) = section.child(W, "cols") {
        let unequal = matches!(cols.attr(W, "equalWidth"), Some("0" | "false" | "off"));
        let children: Vec<_> = cols.elements().filter(|e| e.is(W, "col")).collect();
        let count = if unequal {
            u8::try_from(children.len()).ok()
        } else {
            integer(cols, "num").and_then(|n| u8::try_from(n).ok())
        }
        .unwrap_or(1);
        let fallback = length(Some(cols), "space", 36.0);
        let spaces: Vec<_> = children
            .iter()
            .take(children.len().saturating_sub(1))
            .map(|col| length(Some(col), "space", fallback))
            .collect();
        let spacing = if cols.attr(W, "space").is_some() {
            fallback
        } else {
            spaces.first().copied().unwrap_or(fallback)
        };
        let columns = crate::DocColumns {
            count,
            spacing,
            gaps: (unequal
                && spaces
                    .iter()
                    .any(|space| (*space - spacing).abs() > f64::EPSILON))
            .then_some(spaces),
            widths: unequal.then(|| {
                children
                    .iter()
                    .map(|col| length(Some(col), "w", 0.0))
                    .collect()
            }),
            line: matches!(cols.attr(W, "sep"), Some("1" | "true" | "on")).then_some(true),
        };
        if (unequal || cols.attr(W, "num").is_some())
            && columns.fits(page.width - page.margins.left - page.margins.right)
        {
            page.columns = Some(columns);
        }
    }
    is_page(&page).then_some(page)
}

fn line_numbers(e: &Element) -> DocLineNumbers {
    let start = integer(e, "start").unwrap_or(1).clamp(1, 32767);
    let count_by = integer(e, "countBy").unwrap_or(1).clamp(1, 32767);
    DocLineNumbers {
        start,
        count_by,
        distance: number(e, "distance")
            .filter(|v| *v >= 0.0)
            .map(|v| from_units(v, TWIPS).min(1584.0)),
        restart: match e.attr(W, "restart") {
            Some("continuous") => LineNumberRestart::Continuous,
            Some("newSection") => LineNumberRestart::NewSection,
            _ => LineNumberRestart::NewPage,
        },
    }
}

/// Run properties, each as a file sets it (or not). A script and a highlight can also be set to
/// none, over a style's.
#[derive(Debug, Clone, Default)]
#[allow(clippy::option_option)] // Not set, set to none, or set to one.
struct RunProps {
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    caps: Option<bool>,
    small_caps: Option<bool>,
    underline_style: Option<Option<UnderlineStyle>>,
    underline_color: Option<Option<String>>,
    strike: Option<bool>,
    script: Option<Option<TextScript>>,
    font: Option<String>,
    size: Option<f64>,
    color: Option<String>,
    highlight: Option<Option<String>>,
    hidden: Option<bool>,
}

impl RunProps {
    /// These, with what `over` sets in their place.
    fn under(&mut self, over: &Self) {
        macro_rules! take {
            ($($field:ident),*) => {
                $(if over.$field.is_some() {
                    self.$field.clone_from(&over.$field);
                })*
            };
        }
        take!(
            bold,
            italic,
            caps,
            small_caps,
            underline,
            underline_style,
            underline_color,
            strike,
            script,
            font,
            size,
            color,
            highlight,
            hidden
        );
    }
    fn over(self, base: &Marks) -> Marks {
        let mut out = base.clone();
        if let Some(v) = self.bold {
            out.set_bold(Some(v));
        }
        if let Some(v) = self.italic {
            out.set_italic(Some(v));
        }
        if let Some(v) = self.underline {
            out.set_underline(Some(v));
        }
        if let Some(v) = self.caps {
            out.set_caps(Some(v));
        }
        if let Some(v) = self.small_caps {
            out.set_small_caps(Some(v));
        }
        if let Some(v) = self.underline_style {
            out.set_underline_style(v);
        }
        if let Some(v) = self.underline_color {
            out.set_underline_color(v);
        }
        if let Some(v) = self.strike {
            out.set_strike(Some(v));
        }
        if let Some(v) = self.script {
            out.set_script(v);
        }
        if let Some(v) = self.font {
            out.set_font(Some(v));
        }
        if let Some(v) = self.size {
            out.set_size(Some(v));
        }
        if let Some(v) = self.color {
            out.set_color(Some(v));
        }
        if let Some(v) = self.highlight {
            out.set_highlight(v);
        }
        out
    }
}

/// Paragraph properties, each as a file sets it (or not).
#[derive(Debug, Clone, Default)]
struct ParagraphProps {
    align: Option<ParagraphAlign>,
    left: Option<f64>,
    right: Option<f64>,
    first: Option<f64>,
    before: Option<f64>,
    after: Option<f64>,
    line: Option<f64>,
    num: Option<u32>,
    level: Option<u8>,
    /// No space between it and the paragraphs of its style beside it.
    contextual: Option<bool>,
    bidi: Option<bool>,
    keep_next: Option<bool>,
    keep_lines: Option<bool>,
    widow_control: Option<bool>,
    line_rule: Option<LineRule>,
    shading: Option<String>,
    borders: Option<ParagraphBorders>,
    tabs: Vec<(f64, Option<TabStop>)>,
    page_break: Option<bool>,
}

impl ParagraphProps {
    fn under(&mut self, over: &Self) {
        macro_rules! take {
            ($($field:ident),*) => {
                $(if over.$field.is_some() {
                    self.$field.clone_from(&over.$field);
                })*
            };
        }
        take!(
            align,
            left,
            right,
            first,
            before,
            after,
            line,
            num,
            level,
            contextual,
            page_break,
            bidi,
            keep_next,
            keep_lines,
            widow_control,
            shading,
            borders
        );
        if over.line.is_some() {
            self.line_rule = over.line_rule;
        }
        for entry in &over.tabs {
            self.tabs
                .retain(|(position, _)| !same(*position, entry.0, TWIPS));
            self.tabs.push(entry.clone());
        }
        usual_base::sort::sort_by(&mut self.tabs, |a, b| a.0.total_cmp(&b.0));
    }
}

/// The theme's fonts: its headings' (major) and its body's (minor).
#[derive(Debug, Default)]
struct ThemeFonts {
    major: Option<String>,
    minor: Option<String>,
}

fn run_props(rpr: &Element, theme: &ThemeFonts) -> RunProps {
    let mut props = RunProps::default();
    for e in rpr.elements() {
        if e.ns != W {
            continue;
        }
        match e.name.as_str() {
            "b" => props.bold = Some(on(e)),
            "i" => props.italic = Some(on(e)),
            "strike" => props.strike = Some(on(e)),
            "dstrike" if on(e) => props.strike = Some(true),
            "caps" => props.caps = Some(on(e)),
            "smallCaps" => props.small_caps = Some(on(e)),
            "u" => {
                props.underline = Some(val(e) != Some("none"));
                props.underline_style = Some(match val(e) {
                    Some("double") => Some(UnderlineStyle::Double),
                    Some("words") => Some(UnderlineStyle::Words),
                    _ => None,
                });
                props.underline_color = Some(e.attr(W, "color").and_then(hex));
            }
            "vertAlign" => {
                props.script = Some(match val(e) {
                    Some("subscript") => Some(TextScript::Sub),
                    Some("superscript") => Some(TextScript::Super),
                    _ => None,
                });
            }
            "rFonts" => {
                let themed = e
                    .attr(W, "asciiTheme")
                    .or_else(|| e.attr(W, "hAnsiTheme"))
                    .and_then(|t| {
                        if t.starts_with("major") {
                            theme.major.clone()
                        } else if t.starts_with("minor") {
                            theme.minor.clone()
                        } else {
                            None
                        }
                    });
                let font = themed.or_else(|| {
                    e.attr(W, "ascii")
                        .or_else(|| e.attr(W, "hAnsi"))
                        .map(str::to_owned)
                });
                if let Some(font) = font.filter(|f| !f.trim().is_empty()) {
                    props.font = Some(font.trim().to_owned());
                }
            }
            "sz" => {
                if let Some(half) = number(e, "val") {
                    props.size = Some(from_units(half, HALF_POINTS).clamp(1.0, MAX_FONT_SIZE));
                }
            }
            "color" => {
                if let Some(value) = val(e) {
                    // `auto` is the text's colour where none is given: black, on white.
                    props.color = Some(hex(value).unwrap_or_else(|| "#000000".to_owned()));
                }
            }
            "highlight" => {
                props.highlight = Some(val(e).and_then(|name| {
                    HIGHLIGHTS
                        .iter()
                        .find(|(word, _)| *word == name)
                        .map(|(_, color)| (*color).to_owned())
                }));
            }
            // Shading behind text is shown as its highlight, unless it has one of Word's.
            "shd" if props.highlight.is_none() => {
                if let Some(fill) = e.attr(W, "fill") {
                    props.highlight = Some(hex(fill));
                }
            }
            "vanish" => props.hidden = Some(on(e)),
            _ => {}
        }
    }
    props
}

fn tab_stops(e: &Element) -> Vec<(f64, Option<TabStop>)> {
    let mut tabs = Vec::new();
    for stop in e.elements().filter(|e| e.is(W, "tab")) {
        let Some(position) = number(stop, "pos").map(|n| from_units(n, TWIPS)) else {
            continue;
        };
        let alignment = match val(stop) {
            Some("clear") => {
                tabs.push((position, None));
                continue;
            }
            Some("right" | "end") => TabAlignment::Right,
            Some("center") => TabAlignment::Center,
            Some("decimal") => TabAlignment::Decimal,
            Some("bar") => TabAlignment::Bar,
            _ => TabAlignment::Left,
        };
        let leader = match stop.attr(W, "leader") {
            Some("dot" | "middleDot") => TabLeader::Dot,
            Some("hyphen") => TabLeader::Hyphen,
            Some("underscore" | "heavy") => TabLeader::Underscore,
            _ => TabLeader::None,
        };
        tabs.push((
            position,
            Some(TabStop {
                position,
                alignment,
                leader,
            }),
        ));
    }
    tabs
}

fn paragraph_props(ppr: &Element) -> ParagraphProps {
    let mut props = ParagraphProps::default();
    for e in ppr.elements() {
        if e.ns != W {
            continue;
        }
        match e.name.as_str() {
            "jc" => {
                props.align = match val(e) {
                    Some("left" | "start") => Some(ParagraphAlign::Left),
                    Some("center") => Some(ParagraphAlign::Center),
                    Some("right" | "end") => Some(ParagraphAlign::Right),
                    Some(
                        "both" | "distribute" | "lowKashida" | "mediumKashida" | "highKashida"
                        | "thaiDistribute",
                    ) => Some(ParagraphAlign::Justify),
                    _ => None,
                };
            }
            "ind" => {
                let twips = |names: &[&str]| {
                    names
                        .iter()
                        .find_map(|name| number(e, name))
                        .map(|v| from_units(v, TWIPS))
                };
                props.left = twips(&["left", "start"]);
                props.right = twips(&["right", "end"]);
                props.first = match (twips(&["hanging"]), twips(&["firstLine"])) {
                    (Some(hanging), _) => Some(-hanging),
                    (None, first) => first,
                };
            }
            "spacing" => {
                props.before = number(e, "before")
                    .filter(|v| *v >= 0.0)
                    .map(|v| from_units(v, TWIPS));
                props.after = number(e, "after")
                    .filter(|v| *v >= 0.0)
                    .map(|v| from_units(v, TWIPS));
                props.line_rule = match e.attr(W, "lineRule") {
                    Some("exact") => Some(LineRule::Exact),
                    Some("atLeast") => Some(LineRule::AtLeast),
                    _ => None,
                };
                let unit = if props.line_rule.is_some() {
                    TWIPS
                } else {
                    LINES
                };
                props.line = number(e, "line")
                    .filter(|n| *n > 0.0)
                    .map(|n| from_units(n, unit));
            }
            "bidi" => props.bidi = Some(on(e)),
            "keepNext" => props.keep_next = Some(on(e)),
            "keepLines" => props.keep_lines = Some(on(e)),
            "widowControl" => props.widow_control = Some(on(e)),
            "shd" => props.shading = e.attr(W, "fill").and_then(hex),
            "pBdr" => {
                let side = |name| e.child(W, name).and_then(parts::border_edge);
                props.borders = Some(ParagraphBorders {
                    top: side("top"),
                    bottom: side("bottom"),
                    left: side("left"),
                    right: side("right"),
                    between: side("between"),
                });
            }
            "tabs" => props.tabs = tab_stops(e),
            "pageBreakBefore" => props.page_break = Some(on(e)),
            "contextualSpacing" => props.contextual = Some(on(e)),
            "numPr" => {
                if let Some(id) = e.child(W, "numId").and_then(|n| integer(n, "val")) {
                    props.num = Some(id);
                }
                if let Some(level) = e.child(W, "ilvl").and_then(|n| integer(n, "val")) {
                    props.level = Some(u8::try_from(level.min(u32::from(LEVELS - 1))).unwrap_or(0));
                }
            }
            _ => {}
        }
    }
    props
}

/// A style of the file's: its name, what it is based on, and what it sets.
#[derive(Debug)]
struct StyleDef {
    name: String,
    based_on: Option<String>,
    paragraph: bool,
    run: RunProps,
    para: ParagraphProps,
}

/// The file's styles, and its defaults.
#[derive(Debug, Default)]
struct Styles {
    named: std::collections::BTreeMap<String, crate::NamedStyle>,
    defaults: Option<crate::NamedStyle>,
    by_id: HashMap<String, StyleDef>,
    table_parents: HashMap<String, String>,
    table_formats: HashMap<String, crate::doc::WordTableStyle>,
    table_names: HashMap<String, String>,
    default_paragraph: Option<String>,
    run_defaults: RunProps,
    paragraph_defaults: ParagraphProps,
    theme: ThemeFonts,
}

impl Styles {
    fn new(part: Option<&Element>, theme: Option<&Element>) -> Self {
        let mut styles = Self {
            theme: theme.map(theme_fonts).unwrap_or_default(),
            ..Self::default()
        };
        let Some(part) = part else {
            return styles;
        };
        if let Some(defaults) = part.child(W, "docDefaults") {
            if let Some(rpr) = defaults
                .child(W, "rPrDefault")
                .and_then(|d| d.child(W, "rPr"))
            {
                styles.run_defaults = run_props(rpr, &styles.theme);
            }
            if let Some(ppr) = defaults
                .child(W, "pPrDefault")
                .and_then(|d| d.child(W, "pPr"))
            {
                styles.paragraph_defaults = paragraph_props(ppr);
            }
        }
        for style in part.elements().filter(|e| e.is(W, "style")) {
            let Some(id) = style.attr(W, "styleId") else {
                continue;
            };
            let kind = style.attr(W, "type").unwrap_or("paragraph");
            if kind == "table"
                && let Some(name) = style.child(W, "name").and_then(val)
            {
                if let Some(base) = style.child(W, "basedOn").and_then(val) {
                    styles.table_parents.insert(id.into(), base.into());
                }
                styles.table_names.insert(id.into(), name.into());
                styles
                    .table_formats
                    .insert(id.into(), table::style(style, id));
            }
            if kind != "paragraph" && kind != "character" {
                continue;
            }
            let paragraph = kind == "paragraph";
            if paragraph && on_default(style) {
                styles.default_paragraph = Some(id.to_owned());
            }
            let def = StyleDef {
                name: style
                    .child(W, "name")
                    .and_then(val)
                    .unwrap_or(id)
                    .to_owned(),
                based_on: style.child(W, "basedOn").and_then(val).map(str::to_owned),
                paragraph,
                run: style
                    .child(W, "rPr")
                    .map(|rpr| run_props(rpr, &styles.theme))
                    .unwrap_or_default(),
                para: style
                    .child(W, "pPr")
                    .map(paragraph_props)
                    .unwrap_or_default(),
            };
            if let Some(named) = document_style(style, id, &def) {
                styles.named.insert(style_key(id).into(), named);
            }
            styles.by_id.insert(id.to_owned(), def);
        }
        if part.child(W, "docDefaults") != super::write::standard_styles().child(W, "docDefaults") {
            styles.defaults = Some(named_properties(
                &styles.run_defaults,
                &styles.paragraph_defaults,
            ));
        }
        styles
    }

    /// A style and the ones it is based on, with their IDs, the furthest first.
    fn chain<'a>(&'a self, id: &'a str) -> Vec<(&'a str, &'a StyleDef)> {
        let mut chain: Vec<(&str, &StyleDef)> = Vec::new();
        let mut next = Some(id);
        while let Some(id) = next {
            let Some((id, def)) = self.by_id.get_key_value(id) else {
                break;
            };
            // A style based on itself, round about, is read once.
            if chain.iter().any(|(seen, _)| seen == id) {
                break;
            }
            chain.push((id, def));
            next = def.based_on.as_deref();
        }
        chain.reverse();
        chain
    }

    /// What a paragraph style sets, with what it is based on and the defaults.
    fn paragraph_style(&self, id: Option<&str>) -> (RunProps, ParagraphProps) {
        let mut run = self.run_defaults.clone();
        let mut para = self.paragraph_defaults.clone();
        if let Some(id) = id.or(self.default_paragraph.as_deref()) {
            for (_, def) in self.chain(id).into_iter().filter(|(_, d)| d.paragraph) {
                run.under(&def.run);
                para.under(&def.para);
            }
        }
        (run, para)
    }

    /// What a character style sets, with what it is based on.
    fn character_style(&self, id: &str) -> RunProps {
        let mut run = RunProps::default();
        for (_, def) in self.chain(id).into_iter().filter(|(_, d)| !d.paragraph) {
            run.under(&def.run);
        }
        run
    }

    fn ours(&self, id: Option<&str>) -> (String, bool) {
        let id = id.or(self.default_paragraph.as_deref()).unwrap_or("Normal");
        let key = style_key(id);
        if self.by_id.contains_key(id) || styles::is_style(key) {
            (key.to_owned(), true)
        } else {
            ("Normal".into(), false)
        }
    }
}

fn document_style(style: &Element, id: &str, def: &StyleDef) -> Option<crate::NamedStyle> {
    let standard = super::write::standard_styles()
        .elements()
        .find(|s| s.attr(W, "styleId") == Some(id));
    // Numbering instances are allocated at export for heading-linked lists.
    let mut comparable = style.clone();
    for n in &mut comparable.children {
        if let Node::Element(pr) = n
            && pr.is(W, "pPr")
        {
            pr.children
                .retain(|n| !matches!(n,Node::Element(el) if el.is(W,"numPr")));
        }
    }
    if standard == Some(&comparable) {
        return None;
    }
    let relation = |tag| {
        style
            .child(W, tag)
            .and_then(val)
            .map(|id| style_key(id).to_owned())
    };
    let mut named = named_properties(&def.run, &def.para);
    named.name.clone_from(&def.name);
    named.based_on = relation("basedOn");
    named.next = relation("next");
    named.linked = relation("link");
    named.character = (!def.paragraph).then_some(true);
    named.recommended = style
        .child(W, "qFormat")
        .filter(|e| on(e))
        .map(|_| !style.child(W, "semiHidden").is_some_and(on));
    named.letter_spacing = style
        .child(W, "rPr")
        .and_then(|p| p.child(W, "spacing"))
        .and_then(|e| number(e, "val"))
        .map(|n| from_units(n, TWIPS));
    named.outline_level = style
        .child(W, "pPr")
        .and_then(|p| p.child(W, "outlineLvl"))
        .and_then(|e| integer(e, "val"))
        .and_then(|n| u8::try_from(n).ok());
    named.extra = style_extras(style);
    named.word_properties =
        super::style_properties::capture(style, &super::write::projected_style(id, &named, None));
    Some(named)
}

fn style_key(id: &str) -> &str {
    STYLE_IDS
        .iter()
        .find(|(_, word, _)| *word == id)
        .map_or(id, |(name, _, _)| name)
}

fn named_properties(run: &RunProps, para: &ParagraphProps) -> crate::NamedStyle {
    let empty = Paragraph::new(String::new(), String::new());
    let mut p = empty.clone();
    {
        let pp = p.props_mut();
        pp.align = para.align;
        pp.indent_left = para.left;
        pp.indent_right = para.right;
        pp.indent_first = para.first;
        pp.space_before = para.before;
        pp.space_after = para.after;
        pp.line_spacing = para.line;
        pp.line_rule = para.line_rule;
        pp.bidi = para.bidi;
        pp.keep_next = para.keep_next;
        pp.keep_lines = para.keep_lines;
        pp.widow_control = para.widow_control;
        pp.contextual_spacing = para.contextual;
        pp.page_break_before = para.page_break;
        pp.shading.clone_from(&para.shading);
        pp.borders = para.borders.clone().map(Box::new);
        if !para.tabs.is_empty() {
            pp.tab_stops = Some(para.tabs.iter().filter_map(|(_, s)| s.clone()).collect());
        }
    }
    p.compact_props();
    crate::NamedStyle {
        run: crate::MarkChanges::from_marks(run.clone().over(&Marks::default())),
        paragraph: crate::ParagraphChanges::between(&empty, &p),
        cleared_tabs: para
            .tabs
            .iter()
            .filter_map(|(pos, stop)| stop.is_none().then_some(*pos))
            .collect(),
        ..Default::default()
    }
}

// Preserve Word properties that the editor cannot edit, including outline/list metadata and language.
fn style_extras(style: &Element) -> Option<String> {
    let mut rest = style.clone();
    rest.attributes.clear();
    rest.children.retain_mut(|n| {
        let Node::Element(e) = n else { return false };
        if e.ns != W {
            return false;
        }
        let handled = match e.name.as_str() {
            "name" | "basedOn" | "link" | "next" | "qFormat" => return false,
            "pPr" => &[
                "jc",
                "ind",
                "spacing",
                "tabs",
                "pBdr",
                "shd",
                "bidi",
                "keepNext",
                "keepLines",
                "widowControl",
                "contextualSpacing",
                "pageBreakBefore",
                "outlineLvl",
                "numPr",
            ][..],
            "rPr" => &[
                "caps",
                "smallCaps",
                "b",
                "i",
                "strike",
                "dstrike",
                "sz",
                "color",
                "rFonts",
                "u",
                "vertAlign",
                "highlight",
                "shd",
                "spacing",
            ][..],
            _ => return true,
        };
        e.children.retain(
            |n| matches!(n,Node::Element(el) if el.ns==W && !handled.contains(&el.name.as_str())),
        );
        !e.children.is_empty()
    });
    if rest.children.is_empty() {
        return None;
    }
    let mut out = xml::Writer::new();
    super::write_style_element(&mut out, &rest, true);
    String::from_utf8(out.finish()).ok()
}

fn on_default(style: &Element) -> bool {
    matches!(style.attr(W, "default"), Some("1" | "true" | "on"))
}

fn theme_fonts(theme: &Element) -> ThemeFonts {
    let find = |name: &str| {
        let mut stack = vec![theme];
        while let Some(e) = stack.pop() {
            if e.is(DRAWING, name) {
                return e
                    .child(DRAWING, "latin")
                    .and_then(|l| l.attr("", "typeface"))
                    .filter(|f| !f.is_empty())
                    .map(str::to_owned);
            }
            stack.extend(e.elements());
        }
        None
    };
    ThemeFonts {
        major: find("majorFont"),
        minor: find("minorFont"),
    }
}

/// A list's level, as the file's numbering has it.
#[derive(Debug, Clone, Default)]
struct Level {
    start: u32,
    start_override: Option<u32>,
    restart: Option<u8>,
    style: Option<String>,
    format: String,
    text: String,
    font: Option<String>,
    para: ParagraphProps,
}

/// The file's lists: each `w:num`'s levels, its abstract list's with the ones it overrides.
#[derive(Debug, Default)]
struct Numbering {
    nums: HashMap<u32, Vec<Option<Level>>>,
    definitions: std::collections::BTreeMap<u32, std::sync::Arc<ListNumbering>>,
}

fn level_of(lvl: &Element) -> Level {
    Level {
        start_override: None,
        start: lvl
            .child(W, "start")
            .and_then(|e| integer(e, "val"))
            .unwrap_or(1),
        restart: lvl
            .child(W, "lvlRestart")
            .and_then(|e| integer(e, "val"))
            .and_then(|v| u8::try_from(v).ok()),
        style: lvl.child(W, "pStyle").and_then(val).map(str::to_owned),
        format: lvl
            .child(W, "numFmt")
            .and_then(val)
            .unwrap_or("decimal")
            .to_owned(),
        text: lvl
            .child(W, "lvlText")
            .and_then(val)
            .unwrap_or_default()
            .to_owned(),
        font: lvl
            .child(W, "rPr")
            .and_then(|r| r.child(W, "rFonts"))
            .and_then(|f| f.attr(W, "ascii").or_else(|| f.attr(W, "hAnsi")))
            .map(str::to_owned),
        para: lvl.child(W, "pPr").map(paragraph_props).unwrap_or_default(),
    }
}

fn levels_of(parent: &Element, levels: &mut [Option<Level>]) {
    for lvl in parent.elements().filter(|e| e.is(W, "lvl")) {
        let index = integer(lvl, "ilvl").unwrap_or(0) as usize;
        if let Some(slot) = levels.get_mut(index) {
            *slot = Some(level_of(lvl));
        }
    }
}

impl Numbering {
    fn new(part: Option<&Element>) -> Self {
        let Some(part) = part else {
            return Self::default();
        };
        let mut abstracts: HashMap<String, Vec<Option<Level>>> = HashMap::new();
        for abstract_num in part.elements().filter(|e| e.is(W, "abstractNum")) {
            let mut levels = vec![None; usize::from(LEVELS)];
            levels_of(abstract_num, &mut levels);
            if let Some(id) = abstract_num.attr(W, "abstractNumId") {
                abstracts.insert(id.to_owned(), levels);
            }
        }
        let mut nums = HashMap::new();
        let mut definitions = std::collections::BTreeMap::new();
        let names: HashMap<_, _> = part
            .elements()
            .filter(|e| e.is(W, "abstractNum"))
            .filter_map(|e| {
                Some((
                    e.attr(W, "abstractNumId")?,
                    e.child(W, "name").and_then(val)?,
                ))
            })
            .collect();
        for num in part.elements().filter(|e| e.is(W, "num")) {
            let Some(id) = integer(num, "numId") else {
                continue;
            };
            let mut levels = num
                .child(W, "abstractNumId")
                .and_then(val)
                .and_then(|a| abstracts.get(a))
                .cloned()
                .unwrap_or_else(|| vec![None; usize::from(LEVELS)]);
            for over in num.elements().filter(|e| e.is(W, "lvlOverride")) {
                levels_of(over, &mut levels);
                if let Some(index) = integer(over, "ilvl")
                    && let Some(Some(l)) = levels.get_mut(index as usize)
                    && let Some(start) = over
                        .child(W, "startOverride")
                        .and_then(|e| integer(e, "val"))
                {
                    l.start_override = Some(start);
                }
            }
            let name = num
                .child(W, "abstractNumId")
                .and_then(val)
                .and_then(|s| names.get(s))
                .copied();
            if name != Some("Usual Office implicit list") {
                let definitions_for_levels = (0..LEVELS)
                    .filter_map(|i| {
                        let l = levels[usize::from(i)].as_ref()?;
                        Some(ListLevel {
                            list: list_of(i, Some(l)),
                            font: l.font.clone(),
                            word_format: (!matches!(
                                l.format.as_str(),
                                "bullet"
                                    | "decimal"
                                    | "lowerLetter"
                                    | "upperLetter"
                                    | "lowerRoman"
                                    | "upperRoman"
                            ))
                            .then(|| l.format.clone()),
                            pattern: l.text.clone(),
                            start: l.start,
                            start_override: l.start_override,
                            restart: l.restart,
                            style: l.style.clone(),
                            indent_left: l.para.left,
                            indent_first: l.para.first,
                        })
                    })
                    .collect();
                definitions.insert(
                    id,
                    std::sync::Arc::new(ListNumbering {
                        values: Vec::new(),
                        id: name
                            .and_then(|s| s.strip_prefix("Usual Office list "))
                            .map_or_else(|| format!("num{id}"), str::to_owned),
                        levels: definitions_for_levels,
                    }),
                );
            }
            nums.insert(id, levels);
        }
        Self { nums, definitions }
    }

    fn apply(
        &self,
        paragraph: &mut Paragraph,
        style_id: Option<&str>,
        direct: &ParagraphProps,
        style_para: &ParagraphProps,
    ) -> (u8, ParagraphProps) {
        let requested = direct.num.or(style_para.num);
        let linked = style_id.and_then(|style| {
            self.definitions
                .iter()
                .filter(|(id, _)| requested.is_none_or(|n| n == **id))
                .find_map(|(id, def)| {
                    def.levels
                        .iter()
                        .find(|l| l.style.as_deref() == Some(style))
                        .map(|l| (*id, l.list.level()))
                })
        });
        let num = requested.or(linked.map(|(id, _)| id)).filter(|n| *n != 0);
        let level = direct
            .level
            .or(linked.map(|(_, i)| i))
            .or(style_para.level)
            .unwrap_or(0);
        let mut level_para = ParagraphProps::default();
        if let Some(num) = num {
            let found = self.level(num, level);
            if let Some(found) = found {
                level_para = found.para.clone();
            }
            let pr = paragraph.props_mut();
            pr.list = Some(list_of(level, found));
            pr.numbering = self.definitions.get(&num).cloned();
        }
        (level, level_para)
    }
    fn level(&self, num: u32, level: u8) -> Option<&Level> {
        self.nums.get(&num)?.get(usize::from(level))?.as_ref()
    }
}

/// What a list's level shows, as the document's list: a bullet, or a number in the nearest of
/// the document's formats. One that is its level's own (`•` at the first) is left out.
fn list_of(level: u8, found: Option<&Level>) -> ParagraphList {
    use NumberingFormat as F;
    let Some(found) = found else {
        return ParagraphList::Bullet {
            level,
            bullet: None,
        };
    };
    if found.format == "bullet" || found.format == "none" {
        let bullet = found
            .text
            .chars()
            .next()
            .map(|c| bullet_char(c, found.font.as_deref()))
            .filter(|c| !c.is_control() && !c.is_whitespace())
            .map(String::from)
            .filter(|b| *b != label::bullet_of(level, None));
        return ParagraphList::Bullet { level, bullet };
    }
    // How the level's own number is written: `%2.`, `%2)` or `(%2)`.
    let own = format!("%{}", level + 1);
    let at = found
        .text
        .find(&own)
        .or_else(|| found.text.rfind('%'))
        .unwrap_or(0);
    let before = found.text[..at].ends_with('(');
    let after = found.text[at..]
        .chars()
        .skip(2)
        .find(|c| !c.is_ascii_digit())
        .unwrap_or('.');
    let (paren, parens) = (after == ')', before && after == ')');
    let format = match found.format.as_str() {
        "lowerLetter" if parens => F::LowerParens,
        "lowerLetter" if paren => F::LowerParen,
        "lowerLetter" => F::Lower,
        "upperLetter" if parens => F::UpperParens,
        "upperLetter" if paren => F::UpperParen,
        "upperLetter" => F::Upper,
        "lowerRoman" if parens => F::LowerRomanParens,
        "lowerRoman" if paren => F::LowerRomanParen,
        "lowerRoman" => F::LowerRoman,
        "upperRoman" if parens => F::UpperRomanParens,
        "upperRoman" if paren => F::UpperRomanParen,
        "upperRoman" => F::UpperRoman,
        _ if parens => F::DecimalParens,
        _ if paren => F::DecimalParen,
        _ => F::Decimal,
    };
    ParagraphList::Number {
        level,
        format: (format != label::format_of(level, None)).then_some(format),
    }
}

/// The characters of the symbol fonts that bullets are written in (Word's, and those
/// `LibreOffice` writes for Unicode's), by font and code, as the Unicode characters they show.
const SYMBOLS: [(&str, u32, char); 12] = [
    ("symbol", 0xB7, '•'),
    ("wingdings", 0xA7, '▪'),
    ("wingdings", 0x6E, '■'),
    ("wingdings", 0x75, '◆'),
    ("wingdings", 0x76, '❖'),
    ("wingdings", 0xD8, '➢'),
    ("wingdings", 0xFC, '✓'),
    ("wingdings", 0xAB, '★'),
    ("wingdings", 0x71, '□'),
    ("wingdings", 0xA8, '□'),
    ("wingdings 2", 0x81, '○'),
    ("wingdings 2", 0x97, '●'),
];

/// A bullet as Unicode: Word's own bullets are characters of its symbol fonts (in Unicode's
/// private area, or `o` in Courier New), read as the characters they look like; one not known
/// is read as `•`.
fn bullet_char(c: char, font: Option<&str>) -> char {
    let font = font.map(str::to_ascii_lowercase).unwrap_or_default();
    let symbol_font = ["symbol", "wingdings", "webdings"]
        .iter()
        .any(|s| font.starts_with(s));
    let code = u32::from(c);
    let low = if (0xF000..=0xF0FF).contains(&code) {
        code - 0xF000
    } else if symbol_font && code <= 0xFF {
        code
    } else {
        return if c == 'o' && font == "courier new" {
            '○'
        } else {
            c
        };
    };
    SYMBOLS
        .iter()
        .find(|(name, at, _)| *name == font && *at == low)
        .map_or('•', |(_, _, shown)| *shown)
}

/// How one of the document's styles looks, every part of it a value: to compare a file's
/// style with.
#[derive(Debug, Clone, PartialEq)]
#[allow(clippy::struct_excessive_bools)] // A style's every mark, as `Marks` has them.
struct Look {
    font: String,
    size: f64,
    color: String,
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    align: ParagraphAlign,
    before: f64,
    after: f64,
    line: f64,
    left: f64,
    right: f64,
    first: f64,
}

impl Look {
    fn of(style: &DocStyle) -> Self {
        Self {
            font: style.font.clone(),
            size: style.size,
            color: style.color.to_ascii_uppercase(),
            bold: style.bold.unwrap_or(false),
            italic: style.italic.unwrap_or(false),
            underline: false,
            strike: false,
            align: style.align.unwrap_or(ParagraphAlign::Left),
            before: style.space_before,
            after: style.space_after,
            line: style.line_spacing,
            left: style.indent_left.unwrap_or(0.0),
            right: style.indent_right.unwrap_or(0.0),
            first: 0.0,
        }
    }

    /// A file's style, as it looks: what it sets, else what Word takes when nothing is set
    /// (Times New Roman 10, black, single spacing).
    fn from(run: &RunProps, para: &ParagraphProps) -> Self {
        Self {
            font: run
                .font
                .clone()
                .unwrap_or_else(|| "Times New Roman".to_owned()),
            size: run.size.unwrap_or(10.0),
            color: run.color.clone().unwrap_or_else(|| "#000000".to_owned()),
            bold: run.bold.unwrap_or(false),
            italic: run.italic.unwrap_or(false),
            underline: run.underline.unwrap_or(false),
            strike: run.strike.unwrap_or(false),
            align: para.align.unwrap_or(ParagraphAlign::Left),
            before: para.before.unwrap_or(0.0),
            after: para.after.unwrap_or(0.0),
            line: para.line.unwrap_or(1.0),
            left: para.left.unwrap_or(0.0),
            right: para.right.unwrap_or(0.0),
            first: para.first.unwrap_or(0.0),
        }
    }
}

/// Reconcile Word defaults with native defaults when there is no document-specific definition.
fn fallback_format(
    paragraph: &mut Paragraph,
    direct: &ParagraphProps,
    (style_run, style_para): (&RunProps, &ParagraphProps),
    our_look: &Look,
    (level, level_para): (u8, &ParagraphProps),
    anonymous_cell: bool,
    has_tabs: bool,
) -> Marks {
    let look = Look::from(style_run, style_para);
    let mut effective = style_para.clone();
    effective.under(direct);
    {
        let pr = paragraph.props_mut();
        pr.bidi = effective.bidi;
        pr.keep_next = effective.keep_next;
        pr.keep_lines = effective.keep_lines;
        pr.widow_control = effective.widow_control;
        pr.contextual_spacing = effective.contextual;
        pr.shading = effective.shading;
        pr.borders = effective.borders.map(Box::new);
        pr.line_rule = effective.line_rule;
        if !effective.tabs.is_empty() || has_tabs {
            pr.tab_stops = Some(effective.tabs.into_iter().filter_map(|(_, s)| s).collect());
        }
        pr.page_break_before = direct.page_break.or(style_para.page_break);
        pr.align = direct.align.or_else(|| unless(look.align, &our_look.align));
        pr.space_before = direct
            .before
            .or_else(|| unless_length(look.before, our_look.before, TWIPS));
        pr.space_after = direct
            .after
            .or_else(|| unless_length(look.after, our_look.after, TWIPS));
        pr.line_spacing = if pr.line_rule.is_some() {
            effective.line
        } else {
            direct
                .line
                .or_else(|| unless_length(look.line, our_look.line, LINES))
        };
        if anonymous_cell {
            pr.space_after = direct.after;
            pr.line_spacing = direct.line;
        }
        pr.indent_right = direct
            .right
            .or(level_para.right)
            .or_else(|| unless_length(look.right, our_look.right, TWIPS));
        if pr.list.is_some() {
            // A list paragraph is where its level puts it, unless it sets otherwise
            // (DOCS-MODEL-003): 36 points a level, hanging 18.
            let at = 36.0 * f64::from(level + 1);
            pr.indent_left = direct
                .left
                .or_else(|| unless_length(level_para.left.unwrap_or(look.left), at, TWIPS));
            pr.indent_first = direct
                .first
                .or_else(|| unless_length(level_para.first.unwrap_or(look.first), -18.0, TWIPS));
        } else {
            pr.indent_left = direct
                .left
                .or_else(|| unless_length(look.left, our_look.left, TWIPS));
            pr.indent_first = direct
                .first
                .or_else(|| unless_length(look.first, our_look.first, TWIPS));
        }
    }
    paragraph.compact_props();

    let mut marks = Marks::default();
    marks.set_bold(unless(look.bold, &our_look.bold));
    marks.set_italic(unless(look.italic, &our_look.italic));
    marks.set_underline(unless(look.underline, &our_look.underline));
    marks.set_strike(unless(look.strike, &our_look.strike));
    marks.set_font((!look.font.eq_ignore_ascii_case(&our_look.font)).then(|| look.font.clone()));
    marks.set_size(unless_length(look.size, our_look.size, HALF_POINTS));
    marks.set_color(unless(look.color.clone(), &our_look.color));
    marks.set_script(style_run.script.flatten());
    marks.set_caps(style_run.caps);
    marks.set_small_caps(style_run.small_caps);
    marks.set_underline_style(style_run.underline_style.flatten());
    marks.set_underline_color(style_run.underline_color.clone().flatten());
    marks.set_highlight(style_run.highlight.clone().flatten());
    marks
}

/// Whether two lengths are written as the same in a unit of Word's.
fn same(a: f64, b: f64, unit: f64) -> bool {
    units(a, unit) == units(b, unit)
}

/// `value`, where it is not what the document's style gives already.
fn unless<T: PartialEq>(value: T, ours: &T) -> Option<T> {
    (value != *ours).then_some(value)
}

fn unless_length(value: f64, ours: f64, unit: f64) -> Option<f64> {
    (!same(value, ours, unit)).then_some(value)
}

fn symbol(e: &Element) -> Option<char> {
    e.attr(W, "char")
        .and_then(|h| u32::from_str_radix(h, 16).ok())
        .and_then(char::from_u32)
        .map(|c| bullet_char(c, e.attr(W, "font")))
        .filter(|c| !c.is_control())
}

struct Reader {
    default_tab_stop: Option<f64>,
    in_margin: bool,
    sections: Vec<(String, Element)>,
    in_cell: bool,
    comment_anchors: HashMap<String, comments::Anchor>,
    pending_starts: Vec<String>,
    last_place: Option<crate::DocPlace>,
    inserted_breaks: HashMap<String, Box<crate::Suggestion>>,
    styles: Styles,
    numbering: Numbering,
    ours: Vec<DocStyle>,
    paragraphs: Vec<Paragraph>,
    left_out: DocxLeftOut,
    /// The fields open, each whether its instructions are being read (not shown).
    fields: Vec<fields::Field>,
    links: Links,
    note_ids: HashMap<(String, i32), String>,
    note_order: HashMap<String, usize>,
    bookmarks: HashMap<String, String>,
    named_ranges: Vec<crate::Bookmark>,
    open_bookmarks: HashMap<String, usize>,
    pending_bookmarks: Vec<Element>,
    anchors: HashMap<String, u32>,
    next_paragraph: usize,
    next_block: usize,
    assets: crate::Assets,
}

/// A run's text and marks, as it is read.
struct Building<'a> {
    place: crate::DocPlace,
    runs: Vec<Run>,
    boxes: Vec<&'a Element>,
    preceding: Vec<(String, Vec<Run>, Option<Break>)>,
    boundary: Option<Break>,
}

#[derive(Clone, Copy, PartialEq)]
enum Break {
    Column,
    Page,
}

impl Reader {
    fn id(&mut self, kind: &str) -> String {
        self.next_block += 1;
        format!("{kind}{}", self.next_block)
    }
    fn paragraph_id(&mut self) -> String {
        self.next_paragraph += 1;
        format!("p{}", self.next_paragraph)
    }
    fn take_paragraphs(&mut self) -> Vec<Paragraph> {
        std::mem::take(&mut self.paragraphs)
    }
    fn paragraph_list(&mut self, parent: &Element) -> Vec<Paragraph> {
        self.fields.clear();
        self.blocks(parent);
        let mut ps = self.take_paragraphs();
        if ps.is_empty() {
            ps.push(Paragraph::new(self.paragraph_id(), "Normal".into()));
        }
        ps
    }
    fn read_contents(
        &mut self,
        children: &[&Element],
        first: usize,
        at: &mut usize,
        toc: &fields::Contents<'_>,
        blocks: &mut Vec<DocBlock>,
    ) {
        if let Some(before) = fields::beside(children[first], toc.start, true) {
            self.paragraph(&before);
        }
        blocks.extend(self.take_paragraphs().into_iter().map(DocBlock::Paragraph));
        *at += toc.following;
        let last = *at - 1;
        let after = fields::beside(children[last], toc.end, false);
        let after_row = after.as_ref().and_then(fields::manual_row);
        let is_row = after_row.is_some();
        let mut manual_rows: Vec<_> = after_row
            .and_then(fields::ManualRow::entry)
            .into_iter()
            .collect();
        if after.is_none() || is_row {
            // Some templates end the field before the displayed entries. Consume only consecutive
            // contents-style rows with page numbers and the blank separators between them.
            for (i, p) in children[*at..].iter().enumerate() {
                match fields::manual_row(p) {
                    Some(fields::ManualRow::Entry(row)) => {
                        manual_rows.push(row);
                        *at = last + 2 + i;
                    }
                    Some(fields::ManualRow::Blank) => (),
                    None => break,
                }
            }
        }
        if manual_rows.is_empty() {
            // A previously exported authored list is wholly inside the field.
            manual_rows = fields::static_rows(&children[first..=last]);
        }
        let id = self.id("toc");
        let include_tail = is_row || *at > last + 1;
        let covered = children[first..*at]
            .iter()
            .flat_map(|p| descendants(p))
            .skip_while(|e| !std::ptr::eq(*e, toc.start))
            .take_while(|e| include_tail || !std::ptr::eq(*e, toc.end));
        self.contents_comments(covered, &id);
        blocks.push(DocBlock::Toc(Box::new(Toc {
            id,
            levels: toc.options.levels,
            first_level: toc.options.first_level,
            word_switches: toc.options.word_switches.clone(),
            options: toc_options::read(&children[first..*at], toc.start),
            style_levels: toc.options.styles.clone(),
            mapped_only: toc.options.mapped_only,
            manual_rows,
            entries: None,
        })));
        if !is_row && let Some(after) = after {
            self.paragraph(&after);
        }
        if (*at > last + 1 || is_row)
            && descendants(children[*at - 1])
                .any(|e| e.is(W, "br") && e.attr(W, "type") == Some("page"))
        {
            let mut boundary = Paragraph::new(self.paragraph_id(), "Normal".into());
            boundary.props_mut().page_break_after = Some(true);
            self.paragraphs.push(boundary);
        }
    }

    fn body(&mut self, parent: &Element, blocks: &mut Vec<DocBlock>) {
        let children: Vec<_> = parent.elements().collect();
        let mut at = 0;
        while let Some(&e) = children.get(at) {
            at += 1;
            if e.is(W, "p") {
                if let Some(toc) = fields::toc(e, &children[at..]) {
                    self.read_contents(&children, at - 1, &mut at, &toc, blocks);
                } else {
                    self.paragraph(e);
                }
                if let Some(section) = children[at - 1]
                    .child(W, "pPr")
                    .and_then(|pr| pr.child(W, "sectPr"))
                {
                    if self.paragraphs.is_empty() {
                        let id = self.paragraph_id();
                        self.paragraphs.push(Paragraph::new(id, "Normal".into()));
                    }
                    let id = self.paragraphs.last().unwrap().id.clone();
                    self.sections.push((id, section.clone()));
                }
            } else if e.is(W, "altChunk") || e.ns == MATH && e.fragment.is_some() {
                self.block_object(e);
            } else if e.is(W, "tbl") {
                blocks.extend(self.take_paragraphs().into_iter().map(DocBlock::Paragraph));
                if let Some((t, pair)) = table::reviewed(self, e, children.get(at).copied()) {
                    at += usize::from(pair);
                    blocks.push(DocBlock::Table(Box::new(t)));
                } else {
                    self.flat_table(e);
                }
            } else if e.is(W, "sdt") {
                if let Some(c) = e.child(W, "sdtContent") {
                    if let Some(state) = fields::link(e).filter(|_| !self.in_cell) {
                        blocks.extend(self.take_paragraphs().into_iter().map(DocBlock::Paragraph));
                        blocks.push(DocBlock::Linked(Box::new(crate::LinkedBlock {
                            id: self.id("linked"),
                            state,
                            style: e
                                .attr(review::UO, "tableStyle")
                                .filter(|s| !s.is_empty())
                                .map(str::to_owned),
                            look: e.attr(review::UO, "tableLook").and_then(|s| s.parse().ok()),
                        })));
                    } else if e.child(W, "sdtPr").is_some_and(|pr| {
                        descendants(pr).any(|el| {
                            el.is(W, "docPartGallery")
                                && val(el)
                                    .is_some_and(|v| v.eq_ignore_ascii_case("Table of Contents"))
                        })
                    }) {
                        let (options, display) = fields::gallery_options(c);
                        blocks.extend(self.take_paragraphs().into_iter().map(DocBlock::Paragraph));
                        let id = self.id("toc");
                        self.contents_comments(descendants(c), &id);
                        blocks.push(DocBlock::Toc(Box::new(Toc {
                            id,
                            manual_rows: fields::static_rows(&c.elements().collect::<Vec<_>>()),
                            levels: options.levels,
                            first_level: options.first_level,
                            word_switches: options.word_switches,
                            options: display,
                            style_levels: options.styles,
                            mapped_only: options.mapped_only,
                            entries: None,
                        })));
                    } else {
                        self.body(c, blocks);
                    }
                }
            } else if e.is(MC, "AlternateContent") {
                if let Some(c) = e.child(MC, "Choice") {
                    self.body(c, blocks);
                }
            } else if e.is(W, "customXml") || e.is(W, "ins") || e.is(W, "moveTo") {
                if !e.is(W, "customXml") {
                    self.left_out.tracked_changes += 1;
                }
                self.body(e, blocks);
            } else if e.is(W, "del") || e.is(W, "moveFrom") {
                self.left_out.tracked_changes += 1;
            } else if e.is(W, "bookmarkStart") || e.is(W, "bookmarkEnd") {
                self.block_bookmark(e);
            } else if e.is(W, "commentRangeStart") || e.is(W, "commentRangeEnd") {
                self.block_comment_marker(e);
            } else if e.is(W, "sectPr") {
                self.section(e);
            }
        }
    }
    fn inline_object(&self, e: &Element) -> Option<DocObject> {
        let fragment = e.fragment.as_ref()?;
        if e.ns == MATH {
            Some(DocObject::Equation {
                omml: fragment.source.clone(),
                namespaces: fragment.namespaces.clone(),
                linear: None,
            })
        } else {
            self.links.attachment(e)
        }
    }

    fn block_object(&mut self, e: &Element) {
        let object = self.inline_object(e);
        if let Some(object) = object {
            let paragraph = Paragraph::new(self.paragraph_id(), "Normal".into());
            let mut building = self.start_paragraph(&paragraph.id);
            building.object(object, &Marks::default());
            self.finish_paragraph(&paragraph, building);
        }
    }
    fn flat_table(&mut self, e: &Element) {
        self.left_out.tables += 1;
        for row in e.elements().filter(|r| r.is(W, "tr")) {
            for cell in row.elements().filter(|c| c.is(W, "tc")) {
                self.blocks(cell);
            }
        }
    }

    /// The paragraphs of a body, a table's cell or a text box, in order.
    fn blocks(&mut self, parent: &Element) {
        for e in parent.elements() {
            if e.ns == MC && e.name == "AlternateContent" {
                if let Some(choice) = e.child(MC, "Choice") {
                    self.blocks(choice);
                }
                continue;
            }
            if e.ns == MATH && e.fragment.is_some() {
                self.block_object(e);
                continue;
            }
            if e.ns != W {
                continue;
            }
            match e.name.as_str() {
                "bookmarkStart" | "bookmarkEnd" => self.block_bookmark(e),
                "commentRangeStart" | "commentRangeEnd" => self.block_comment_marker(e),
                "p" => self.paragraph(e),
                "altChunk" => self.block_object(e),
                "tbl" => self.flat_table(e),
                "sdt" => {
                    if let Some(content) = e.child(W, "sdtContent") {
                        self.blocks(content);
                    }
                }
                "customXml" | "ins" | "moveTo" => self.blocks(e),
                "del" | "moveFrom" => self.left_out.tracked_changes += 1,
                "sectPr" => self.section(e),
                _ => {}
            }
        }
    }

    fn section(&mut self, section: &Element) {
        let parts = section
            .elements()
            .filter(|e| e.is(W, "headerReference") || e.is(W, "footerReference"))
            .count();
        self.left_out.headers_and_footers += u32::try_from(parts).unwrap_or(u32::MAX);
    }

    fn paragraph_mark(&mut self, p: &Element, ppr: Option<&Element>, paragraph: &mut Paragraph) {
        if let Some(ins) = p
            .attr(review::UO, "inserted")
            .and_then(|s| serde_json::from_str(s).ok())
            .filter(|mark| crate::doc::review::check_suggestions([Some(mark), None]).is_ok())
        {
            paragraph.props_mut().inserted = Some(Box::new(ins));
        }
        if let Some(rpr) = ppr.and_then(|p| p.child(W, "rPr")) {
            if let Some(ins) = rpr.child(W, "ins").and_then(review::suggestion) {
                self.inserted_breaks.insert(paragraph.id.clone(), ins);
            }
            if let Some(del) = rpr.child(W, "del").and_then(review::suggestion) {
                paragraph.props_mut().joined = Some(del);
            }
        }
    }

    fn start_paragraph<'a>(&mut self, id: &str) -> Building<'a> {
        let building = Building {
            place: crate::DocPlace {
                paragraph: id.to_owned(),
                at: 0,
            },
            runs: Vec::new(),
            boxes: Vec::new(),
            preceding: Vec::new(),
            boundary: None,
        };
        for marker in std::mem::take(&mut self.pending_bookmarks) {
            self.bookmark_marker(&marker, &building.place);
        }
        for id in self.pending_starts.drain(..) {
            self.comment_anchors
                .entry(id)
                .or_default()
                .mark("commentRangeStart", building.place.clone());
        }
        building
    }

    fn paragraph_properties(&mut self, ppr: Option<&Element>, id: String) -> (Paragraph, Marks) {
        let direct = ppr.map(paragraph_props).unwrap_or_default();
        let style_id = ppr.and_then(|ppr| ppr.child(W, "pStyle")).and_then(val);
        let (style_run, style_para) = self.styles.paragraph_style(style_id);
        let (name, kept) = self.styles.ours(style_id);
        if !kept {
            self.left_out.styles += 1;
        }
        let mut paragraph = Paragraph::new(id, name);
        if let Some(v) = ppr.and_then(|p| p.child(W, "suppressLineNumbers")).map(on) {
            paragraph.props_mut().suppress_line_numbers = Some(v);
        }
        let (level, level_para) =
            self.numbering
                .apply(&mut paragraph, style_id, &direct, &style_para);
        let defined = self.styles.named.contains_key(&paragraph.style);
        let standard = style_id.is_some_and(|id| self.styles.by_id.contains_key(id));
        let base = if defined || standard {
            named_properties(&RunProps::default(), &direct)
                .paragraph
                .apply(&mut paragraph);

            Marks::default()
        } else {
            let ours = self
                .ours
                .iter()
                .find(|s| s.name == paragraph.style)
                .unwrap_or(&self.ours[0]);
            fallback_format(
                &mut paragraph,
                &direct,
                (&style_run, &style_para),
                &Look::of(ours),
                (level, &level_para),
                self.in_cell && style_id.is_none(),
                ppr.is_some_and(|pr| pr.child(W, "tabs").is_some()),
            )
        };
        if self.styles.named.contains_key(&paragraph.style)
            || matches!(paragraph.style.as_str(), "List Bullet" | "List Number")
        {
            if style_para.num.is_some()
                && direct.num.is_none()
                && direct.level.is_none()
                && let Some(pr) = paragraph.props.as_deref_mut()
            {
                pr.list = None;
                pr.numbering = None;
            }
            if direct.num == Some(0) {
                paragraph.props_mut().suppress_style_list = Some(true);
            }
        }
        let mark = ppr.and_then(|p| p.child(W, "rPr")).map_or_else(
            || base.clone(),
            |rpr| {
                let mut marks = run_props(rpr, &self.styles.theme).over(&base);
                marks.set_character_style(
                    rpr.child(W, "rStyle")
                        .and_then(val)
                        .filter(|id| self.styles.by_id.get(*id).is_some_and(|s| !s.paragraph))
                        .map(|id| style_key(id).to_owned()),
                );
                marks
            },
        );
        if mark != Marks::default() {
            paragraph.props_mut().mark = Some(Box::new(mark));
        }
        paragraph.compact_props();
        (paragraph, base)
    }
    fn paragraph(&mut self, p: &Element) {
        let ppr = p.child(W, "pPr");
        if let Some(section) = ppr.and_then(|ppr| ppr.child(W, "sectPr")) {
            self.section(section);
        }
        let id = self.paragraph_id();
        let (mut paragraph, base) = self.paragraph_properties(ppr, id);
        self.paragraph_mark(p, ppr, &mut paragraph);
        if let Some(change) = ppr.and_then(|pr| pr.child(W, "pPrChange"))
            && let Some(mark) = review::suggestion(change)
        {
            let history = p
                .attr(review::UO, "formatted")
                .and_then(|v| serde_json::from_str(v).ok())
                .unwrap_or_else(|| {
                    let (old, _) =
                        self.paragraph_properties(change.child(W, "pPr"), paragraph.id.clone());
                    paragraph.revisions_from(&old, &mark)
                });
            if !history.is_empty() {
                paragraph.props_mut().formatted = Some(history);
            }
        }
        let mut building = self.start_paragraph(&paragraph.id);
        self.content(p, &base, &mut building);
        self.finish_paragraph(&paragraph, building);
    }

    fn finish_paragraph(&mut self, paragraph: &Paragraph, mut building: Building<'_>) {
        let trailing_page = building.boundary == Some(Break::Page)
            && building.runs.is_empty()
            && !building.preceding.is_empty();
        if trailing_page {
            let (id, runs, boundary) = building.preceding.pop().unwrap();
            let at = runs.iter().map(|r| text::length(&r.text)).sum();
            let end = crate::DocPlace { paragraph: id, at };
            for anchor in self.comment_anchors.values_mut() {
                anchor.move_end(&building.place.paragraph, &end);
            }
            for target in self.bookmarks.values_mut() {
                if target == &building.place.paragraph {
                    target.clone_from(&end.paragraph);
                }
            }
            for b in &mut self.named_ranges {
                for place in [&mut b.range.from, &mut b.range.to] {
                    if place.paragraph == building.place.paragraph {
                        place.clone_from(&end);
                    }
                }
            }
            building.place = end;
            building.runs = runs;
            building.boundary = boundary;
        }
        self.last_place = Some(building.place.clone());
        // Word stores a tracked paragraph mark at the end of the entire paragraph.
        if building.place.paragraph != paragraph.id
            && let Some(mark) = self.inserted_breaks.remove(&paragraph.id)
        {
            self.inserted_breaks
                .insert(building.place.paragraph.clone(), mark);
        }
        let last = building.place.paragraph.clone();
        building
            .preceding
            .push((building.place.paragraph, building.runs, building.boundary));
        for (id, mut runs, boundary) in building.preceding {
            let mut part = paragraph.clone();
            if id != paragraph.id
                && let Some(pr) = part.props.as_deref_mut()
            {
                pr.page_break_before = None;
                pr.inserted = None;
            }
            if id != last {
                if let Some(pr) = part.props.as_deref_mut() {
                    pr.joined = None;
                }
            } else if trailing_page {
                part.props_mut().page_break_after = Some(true);
            }
            part.id = id;
            if boundary == Some(Break::Column) {
                part.props_mut().column_break_before = Some(true);
            } else if let Some(pr) = part.props.as_deref_mut() {
                pr.column_break_before = None;
            }
            if boundary == Some(Break::Page) {
                part.props_mut().page_break_before = Some(true);
            }
            part.compact_props();
            text::normalize(&mut runs);
            part.runs = runs;
            crate::doc::blocks::upgrade_literal_runs(&mut part);
            self.paragraphs.push(part);
        }
        for text_box in building.boxes {
            self.left_out.text_boxes += 1;
            self.blocks(text_box);
        }
    }

    /// What is in a paragraph, or in what holds runs in it (a link, an insertion, a field).
    fn content<'a>(&mut self, parent: &'a Element, base: &Marks, building: &mut Building<'a>) {
        for e in parent.elements() {
            if e.ns == MC && e.name == "AlternateContent" {
                if let Some(choice) = e.child(MC, "Choice") {
                    self.content(choice, base, building);
                }
                continue;
            }
            if let Some(object) = self.inline_object(e) {
                building.object(object, base);
                continue;
            }
            if e.is(review::UO, "rangeEnd") {
                self.comment_marker(e, building);
                continue;
            }
            if e.ns != W {
                continue;
            }
            match e.name.as_str() {
                "pPr" | "rPr" | "sdtPr" | "sdtEndPr" => {}
                "r" => self.run(e, base, building),
                "bookmarkStart" | "bookmarkEnd" => self.bookmark_marker(e, &building.place),
                "commentRangeStart" | "commentRangeEnd" => self.comment_marker(e, building),
                "ins" | "del" => {
                    if let Some(mark) = review::suggestion(e) {
                        self.content(e, &review::tracked(base, e, mark), building);
                    } else {
                        self.left_out.tracked_changes += 1;
                        if e.name == "ins" {
                            self.content(e, base, building);
                        }
                    }
                }
                "moveFrom" => self.left_out.tracked_changes += 1,
                "moveTo" => {
                    self.left_out.tracked_changes += 1;
                    self.content(e, base, building);
                }
                "hyperlink" => {
                    let mut linked = base.clone();
                    if let Some(link) = self.links.external(e) {
                        linked.set_link(Some(link.to_owned()));
                    } else if let Some(anchor) =
                        e.attr(W, "anchor").filter(|_| e.attr(R, "id").is_none())
                    {
                        *self.anchors.entry(anchor.into()).or_default() += 1;
                        linked.set_link(Some(format!("#{anchor}")));
                    } else {
                        self.left_out.links += 1;
                    }
                    self.content(e, &linked, building);
                }
                "fldSimple" => {
                    self.left_out.links +=
                        u32::from(e.attr(W, "instr").is_some_and(fields::external));
                    if let Some(mut object) = e.attr(W, "instr").and_then(fields::page) {
                        fields::cache_result(&mut object, e);
                        let marks = fields::cached_run(e, base)
                            .map_or_else(|| Some(base.clone()), |(r, marks)| self.marks(r, &marks));
                        if let Some(marks) = marks
                            && self.fields.iter().all(fields::Field::shown)
                        {
                            building.object(object, &marks);
                        }
                    } else {
                        self.content(e, base, building);
                    }
                }
                "sdt" => {
                    if let Some(state) = fields::link(e) {
                        let marks = fields::cached_run(e, base)
                            .and_then(|(r, m)| self.marks(r, &m))
                            .unwrap_or_else(|| base.clone());
                        building.object(DocObject::Link(Box::new(state)), &marks);
                    } else if let Some(inner) = e.child(W, "sdtContent") {
                        self.content(inner, base, building);
                    }
                }
                _ => self.content(e, base, building),
            }
        }
    }

    fn contents_comments<'a>(&mut self, nodes: impl Iterator<Item = &'a Element>, toc: &str) {
        for e in nodes.filter(|e| {
            e.ns == W
                && matches!(
                    e.name.as_str(),
                    "commentRangeStart" | "commentRangeEnd" | "commentReference"
                )
        }) {
            if let Some(id) = e.attr(W, "id") {
                self.comment_anchors.entry(id.into()).or_default().mark(
                    &e.name,
                    crate::DocPlace {
                        paragraph: toc.into(),
                        at: 0,
                    },
                );
            }
        }
    }

    fn block_comment_marker(&mut self, e: &Element) {
        let Some(id) = e.attr(W, "id") else {
            return;
        };
        if e.name == "commentRangeStart" {
            self.pending_starts.push(id.into());
        } else if let Some(place) = &self.last_place {
            self.comment_anchors
                .entry(id.into())
                .or_default()
                .mark(&e.name, place.clone());
        }
    }

    fn block_bookmark(&mut self, e: &Element) {
        if e.name == "bookmarkStart"
            || self.last_place.is_none()
            || self
                .pending_bookmarks
                .iter()
                .any(|b| b.attr(W, "id") == e.attr(W, "id"))
        {
            self.pending_bookmarks.push(e.clone());
        } else if let Some(place) = self.last_place.clone() {
            self.bookmark_marker(e, &place);
        }
    }

    fn bookmark_marker(&mut self, e: &Element, place: &crate::DocPlace) {
        let Some(key) = e.attr(W, "id") else {
            return;
        };
        if e.name == "bookmarkEnd" {
            if let Some(i) = self.open_bookmarks.remove(key) {
                let range = &mut self.named_ranges[i].range;
                range.to.clone_from(place);
                range.deleted &= range.from == range.to;
            }
        } else if let Some(name) = e.attr(W, "name") {
            if e.attr(review::UO, "automatic") == Some("1") {
                self.bookmarks.insert(name.into(), place.paragraph.clone());
                return;
            }
            let id = e
                .attr(review::UO, "id")
                .map_or_else(|| self.id("bookmark"), str::to_owned);
            self.bookmarks.insert(name.into(), id.clone());
            self.open_bookmarks
                .insert(key.into(), self.named_ranges.len());
            self.named_ranges.push(crate::Bookmark {
                id,
                name: name.into(),
                range: crate::DocRange {
                    from: place.clone(),
                    to: place.clone(),
                    deleted: e.attr(review::UO, "deleted") == Some("1"),
                },
            });
        }
    }

    fn comment_marker(&mut self, e: &Element, building: &Building) {
        if let Some(id) = e.attr(W, "id") {
            self.comment_anchors
                .entry(id.into())
                .or_default()
                .mark(&e.name, building.place.clone());
        }
    }

    fn marks(&self, r: &Element, base: &Marks) -> Option<Marks> {
        let rpr = r.child(W, "rPr");
        let mut marks = self.run_marks(r, rpr, base)?;
        if let Some(change) = rpr.and_then(|pr| pr.child(W, "rPrChange"))
            && let Some(mark) = review::suggestion(change)
        {
            let history = r
                .attr(review::UO, "formatted")
                .and_then(|v| serde_json::from_str(v).ok())
                .unwrap_or_else(|| {
                    let old = self
                        .run_marks(r, change.child(W, "rPr"), base)
                        .unwrap_or_else(|| base.clone());
                    marks.revisions_from(&old, &mark)
                });
            if !history.is_empty() {
                marks.set_formatted(Some(history));
            }
        }
        Some(marks)
    }
    fn run_marks(&self, r: &Element, rpr: Option<&Element>, base: &Marks) -> Option<Marks> {
        let mut props = RunProps::default();
        let mut character_style = None;
        if let Some(style) = rpr.and_then(|rpr| rpr.child(W, "rStyle")).and_then(val) {
            props = self.styles.character_style(style);
            let semantic = match style {
                "Hyperlink" => base.link().is_some(),
                "FootnoteReference" => {
                    r.child(W, "footnoteReference").is_some() || r.child(W, "footnoteRef").is_some()
                }
                "EndnoteReference" => {
                    r.child(W, "endnoteReference").is_some() || r.child(W, "endnoteRef").is_some()
                }
                _ => false,
            };
            if self.styles.by_id.get(style).is_some_and(|s| !s.paragraph) {
                if !semantic || self.styles.named.contains_key(style_key(style)) {
                    character_style = Some(style_key(style).to_owned());
                }
                props = RunProps {
                    hidden: props.hidden,
                    ..Default::default()
                };
            }
        }
        if let Some(rpr) = rpr {
            props.under(&run_props(rpr, &self.styles.theme));
        }
        if props.hidden == Some(true) {
            return None;
        }
        let mut out = props.over(base);
        out.set_character_style(character_style);
        Some(out)
    }
    fn run<'a>(&mut self, r: &'a Element, base: &Marks, building: &mut Building<'a>) {
        let Some(marks) = self.marks(r, base) else {
            return;
        };
        let mut text = String::new();
        self.run_content(r, &mut text, &marks, building);
        building.flush(&mut text, &marks);
    }

    fn run_break(
        &mut self,
        e: &Element,
        text: &mut String,
        marks: &Marks,
        building: &mut Building,
    ) {
        match e.attr(W, "type") {
            Some(kind @ ("column" | "page")) => {
                building.flush(text, marks);
                building.break_before(
                    if kind == "page" {
                        Break::Page
                    } else {
                        Break::Column
                    },
                    || self.paragraph_id(),
                );
            }
            _ => text.push('\u{2028}'),
        }
    }

    fn drawing(&mut self, e: &Element) -> Option<DocObject> {
        let mut object = self.links.picture(e)?;
        if let DocObject::Shape(shape) = &mut object
            && let Some(content) = text_boxes(e).into_iter().next()
            && (content.attr(review::UO, "story").is_some()
                || descendants(content).any(|n| {
                    n.fragment.is_some()
                        || n.is(W, "bookmarkStart")
                        || n.is(W, "fldSimple")
                        || n.is(W, "fldChar")
                        || (n.is(W, "pStyle")
                            && val(n).is_some_and(|style| {
                                style == "Caption" || style.starts_with("Heading")
                            }))
                }))
        {
            let paragraphs = self.take_paragraphs();
            let fields = std::mem::take(&mut self.fields);
            let place = self.last_place.take();
            let starts = std::mem::take(&mut self.pending_starts);
            let pending = std::mem::take(&mut self.pending_bookmarks);
            let bookmarks = std::mem::take(&mut self.open_bookmarks);
            let ps = self.paragraph_list(content);
            self.open_bookmarks = bookmarks;
            self.pending_bookmarks = pending;
            self.pending_starts = starts;
            self.last_place = place;
            self.fields = fields;
            self.paragraphs = paragraphs;
            shape.story = Some(Box::new(crate::TextBoxStory {
                id: content
                    .attr(review::UO, "story")
                    .filter(|v| crate::validate::is_valid_object_id(v))
                    .map_or_else(|| self.id("textBox"), str::to_owned),
                paragraphs: ps,
            }));
            shape.paragraphs = None;
        }
        Some(object)
    }

    fn run_content<'a>(
        &mut self,
        parent: &'a Element,
        text: &mut String,
        marks: &Marks,
        building: &mut Building<'a>,
    ) {
        for e in parent.elements() {
            if e.ns == MC && e.name == "AlternateContent" {
                if let Some(choice) = e.child(MC, "Choice") {
                    self.run_content(choice, text, marks, building);
                }
                continue;
            }
            let shown = self.fields.iter().all(fields::Field::shown);
            if shown && let Some(object) = self.inline_object(e) {
                building.flush(text, marks);
                building.object(object, marks);
                continue;
            }
            if e.ns != W {
                continue;
            }
            if (e.is(W, "t") || e.is(W, "delText"))
                && !shown
                && let Some(object) = fields::cached_object(&mut self.fields, e)
            {
                building.flush(text, marks);
                building.object(object, marks);
            }
            match e.name.as_str() {
                "t" | "delText" if shown => {
                    for node in &e.children {
                        if let Node::Text(t) = node {
                            text.extend(t.chars().map(|c| match c {
                                '\n' | '\r' => ' ',
                                c => c,
                            }));
                        }
                    }
                }
                "tab" | "ptab" if shown && self.in_margin => {
                    building.flush(text, marks);
                    building.object(DocObject::Tab, marks);
                }
                "tab" | "ptab" if shown => text.push('\t'),
                "cr" if shown => text.push('\u{2028}'),
                "br" if shown => self.run_break(e, text, marks, building),
                "noBreakHyphen" if shown => text.push('-'),
                "sym" if shown => text.extend(symbol(e)),
                "instrText" | "delInstrText" => {
                    if let Some(f) = self.fields.last_mut() {
                        f.instruction(e);
                    }
                }
                "fldChar" => {
                    if let Some(object) =
                        fields::marker(&mut self.fields, e, &mut self.left_out.links)
                    {
                        building.flush(text, marks);
                        building.object(object, marks);
                    }
                }
                "drawing" | "pict" if shown => {
                    if let Some(object) = self.drawing(e) {
                        building.flush(text, marks);
                        building.object(object, marks);
                    } else {
                        let boxes = text_boxes(e);
                        if boxes.is_empty() {
                            self.left_out.pictures += 1;
                        } else {
                            building.boxes.extend(boxes);
                        }
                    }
                }
                "footnoteReference" | "endnoteReference" if shown => {
                    let key = e.name.trim_end_matches("Reference");
                    if let Some(note) = e
                        .attr(W, "id")
                        .and_then(|s| s.parse().ok())
                        .and_then(|i| self.note_ids.get(&(key.into(), i)))
                    {
                        building.flush(text, marks);
                        let next = self.note_order.len();
                        self.note_order.entry(note.clone()).or_insert(next);
                        building.object(DocObject::Note { note: note.clone() }, marks);
                    } else {
                        self.left_out.notes += 1;
                    }
                }
                "commentReference" => {
                    building.flush(text, marks);
                    self.comment_marker(e, building);
                }
                "ruby" => {
                    if let Some(base) = e.child(W, "rubyBase") {
                        self.run_content(base, text, marks, building);
                    }
                }
                _ => {}
            }
        }
    }
}

impl Building<'_> {
    fn break_before(&mut self, boundary: Break, next_id: impl FnOnce() -> String) {
        if self.place.at > 0 || self.boundary.is_some() || boundary == Break::Page {
            let id = std::mem::replace(&mut self.place.paragraph, next_id());
            self.preceding
                .push((id, std::mem::take(&mut self.runs), self.boundary));
            self.place.at = 0;
        }
        self.boundary = Some(boundary);
    }

    fn flush(&mut self, text: &mut String, marks: &Marks) {
        if !text.is_empty() {
            self.place.at += text::length(text);
            self.runs.push(Run {
                text: std::mem::take(text),
                marks: marks.clone(),
            });
        }
    }
    fn object(&mut self, object: DocObject, marks: &Marks) {
        self.place.at += 1;
        let mut m = marks.clone();
        m.set_object(Some(object));
        self.runs.push(Run {
            text: "￼".into(),
            marks: m,
        });
    }
}

fn descendants(root: &Element) -> impl Iterator<Item = &Element> {
    let mut stack = vec![root];
    std::iter::from_fn(move || {
        let e = stack.pop()?;
        stack.extend(e.elements().collect::<Vec<_>>().into_iter().rev());
        Some(e)
    })
}

/// The text boxes in a drawing: their content, each once (a drawing's fallback for older apps
/// is not read).
fn text_boxes(drawing: &Element) -> Vec<&Element> {
    let mut found = Vec::new();
    let mut stack = vec![drawing];
    while let Some(e) = stack.pop() {
        if e.is(W, "txbxContent") {
            found.push(e);
            continue;
        }
        if e.ns == MC && e.name == "AlternateContent" {
            if let Some(choice) = e.child(MC, "Choice") {
                stack.push(choice);
            }
            continue;
        }
        stack.extend(e.elements().collect::<Vec<_>>().into_iter().rev());
    }
    found
}

#[cfg(test)]
mod tests;
