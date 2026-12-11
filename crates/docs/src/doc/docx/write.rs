//! Writing a document as a .docx: the parts Word writes for one, each as Word would write it,
//! so that Word, Google Docs and `LibreOffice` show it as the app does (DOCS-FILE-001 to 004).

mod objects;
mod parts;
mod review;
pub(crate) use review::Anchors;
mod table;
use super::names::{note_name, note_style};
use crate::{DocBlock, DocPage, DocTableStyle, LineNumberRestart, NoteKind};
pub(crate) use parts::write;
use parts::{Stories, open_story};
use std::collections::{BTreeMap, BTreeSet};

use super::{HALF_POINTS, HIGHLIGHTS, LINES, R, STYLE_IDS, TWIPS, W, units};
use crate::doc::label::{self, LEVELS};
use crate::doc::model::{
    Doc, DocStyle, Marks, NumberingFormat, Paragraph, ParagraphAlign, ParagraphList, Run,
    TextScript, UnderlineStyle,
};
use crate::doc::styles;
use crate::ooxml::{xml, zip};

const RELATIONSHIPS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const RELATIONSHIP: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MAIN: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml";

fn content_types(
    numbering: bool,
    extra: &[(String, String)],
    images: &BTreeSet<(&str, &str)>,
) -> Vec<u8> {
    let mut x = xml::Writer::new();
    x.open(
        "Types",
        &[(
            "xmlns",
            "http://schemas.openxmlformats.org/package/2006/content-types",
        )],
    );
    x.empty(
        "Default",
        &[
            ("Extension", "rels"),
            (
                "ContentType",
                "application/vnd.openxmlformats-package.relationships+xml",
            ),
        ],
    );
    x.empty(
        "Default",
        &[("Extension", "xml"), ("ContentType", "application/xml")],
    );
    for (ext, mime) in images {
        x.empty("Default", &[("Extension", ext), ("ContentType", mime)]);
    }
    let mut overrides = vec![
        ("/word/document.xml", format!("{MAIN}.document.main+xml")),
        ("/word/styles.xml", format!("{MAIN}.styles+xml")),
        ("/word/settings.xml", format!("{MAIN}.settings+xml")),
        ("/word/fontTable.xml", format!("{MAIN}.fontTable+xml")),
        (
            "/docProps/core.xml",
            "application/vnd.openxmlformats-package.core-properties+xml".to_owned(),
        ),
        (
            "/docProps/app.xml",
            "application/vnd.openxmlformats-officedocument.extended-properties+xml".to_owned(),
        ),
    ];
    if numbering {
        overrides.push(("/word/numbering.xml", format!("{MAIN}.numbering+xml")));
    }
    for (part, kind) in extra {
        x.empty("Override", &[("PartName", part), ("ContentType", kind)]);
    }
    for (part, kind) in &overrides {
        x.empty("Override", &[("PartName", part), ("ContentType", kind)]);
    }
    x.close("Types");
    x.finish()
}

fn relationships(list: &[(&str, &str, &str)]) -> Vec<u8> {
    let mut x = xml::Writer::new();
    x.open("Relationships", &[("xmlns", RELATIONSHIPS)]);
    for (id, kind, target) in list {
        x.empty(
            "Relationship",
            &[("Id", id), ("Type", kind), ("Target", target)],
        );
    }
    x.close("Relationships");
    x.finish()
}

fn package_relationships() -> Vec<u8> {
    let document = format!("{RELATIONSHIP}/officeDocument");
    let app = format!("{RELATIONSHIP}/extended-properties");
    relationships(&[
        ("rId1", &document, "word/document.xml"),
        (
            "rId2",
            "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
            "docProps/core.xml",
        ),
        ("rId3", &app, "docProps/app.xml"),
    ])
}

/// The document's properties: its title, the tab's name. No dates: the engine has no clock.
fn core(title: &str) -> Vec<u8> {
    let mut x = xml::Writer::new();
    x.open(
        "cp:coreProperties",
        &[
            (
                "xmlns:cp",
                "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
            ),
            ("xmlns:dc", "http://purl.org/dc/elements/1.1/"),
            ("xmlns:dcterms", "http://purl.org/dc/terms/"),
            ("xmlns:dcmitype", "http://purl.org/dc/dcmitype/"),
            ("xmlns:xsi", "http://www.w3.org/2001/XMLSchema-instance"),
        ],
    );
    x.leaf("dc:title", &[], title);
    x.close("cp:coreProperties");
    x.finish()
}

fn app() -> Vec<u8> {
    let mut x = xml::Writer::new();
    x.open(
        "Properties",
        &[
            (
                "xmlns",
                "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties",
            ),
            (
                "xmlns:vt",
                "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes",
            ),
        ],
    );
    x.leaf("Application", &[], "Usual Office");
    x.close("Properties");
    x.finish()
}

/// Word 2013 and later's layout, not a compatibility mode for an older Word's.
fn settings(doc: &Doc) -> Vec<u8> {
    let mut x = xml::Writer::new();
    x.open("w:settings", &[("xmlns:w", W)]);
    x.empty("w:zoom", &[("w:percent", "100")]);
    if doc.page.color.is_some() {
        x.empty("w:displayBackgroundShape", &[]);
    }
    x.empty(
        "w:defaultTabStop",
        &[("w:val", &twips(doc.page.default_tab_stop.unwrap_or(36.0)))],
    );
    if doc
        .paragraphs()
        .filter_map(|p| p.props().section_end.as_deref())
        .chain(std::iter::once(&doc.page))
        .any(|p| p.section.as_ref().and_then(|s| s.different_even) == Some(true))
    {
        x.empty("w:evenAndOddHeaders", &[]);
    }
    x.empty("w:characterSpacingControl", &[("w:val", "doNotCompress")]);
    for (kind, tag, fmt, options) in [
        (
            NoteKind::Foot,
            "w:footnotePr",
            "decimal",
            doc.footnote_options,
        ),
        (
            NoteKind::End,
            "w:endnotePr",
            "lowerRoman",
            doc.endnote_options,
        ),
    ] {
        if options.is_some() || doc.notes.iter().any(|n| n.kind == kind) {
            x.open(tag, &[]);
            if let Some(o) = options {
                use crate::{NoteFormat, NotePlacement, NoteRestart};
                let pos = match o.placement {
                    NotePlacement::PageBottom => "pageBottom",
                    NotePlacement::BeneathText => "beneathText",
                    NotePlacement::SectEnd => "sectEnd",
                    NotePlacement::DocEnd => "docEnd",
                };
                let format = match o.format {
                    NoteFormat::Decimal => "decimal",
                    NoteFormat::LowerLetter => "lowerLetter",
                    NoteFormat::LowerRoman => "lowerRoman",
                    NoteFormat::Symbol => "chicago",
                };
                let restart = match o.restart {
                    NoteRestart::Continuous => "continuous",
                    NoteRestart::EachSect => "eachSect",
                    NoteRestart::EachPage => "eachPage",
                };
                x.empty("w:pos", &[("w:val", pos)]);
                x.empty("w:numFmt", &[("w:val", format)]);
                x.empty("w:numStart", &[("w:val", &o.start.to_string())]);
                x.empty("w:numRestart", &[("w:val", restart)]);
            } else {
                x.empty("w:numFmt", &[("w:val", fmt)]);
            }
            for id in ["-1", "0"] {
                x.empty(&format!("w:{}", note_name(kind)), &[("w:id", id)]);
            }
            x.close(tag);
        }
    }
    x.open("w:compat", &[]);
    x.empty(
        "w:compatSetting",
        &[
            ("w:name", "compatibilityMode"),
            ("w:uri", "http://schemas.microsoft.com/office/word"),
            ("w:val", "15"),
        ],
    );
    x.close("w:compat");
    x.close("w:settings");
    x.finish()
}

/// Every font the document uses: its styles' and its text's.
fn font_table(doc: &Doc) -> Vec<u8> {
    let mut fonts: BTreeSet<&str> = BTreeSet::new();
    let all = styles::resolved(doc);
    for style in &all {
        fonts.insert(&style.font);
    }
    for paragraph in doc.paragraphs().chain(doc.lists().flat_map(|(_, ps)| ps)) {
        for marks in paragraph
            .props()
            .mark
            .as_deref()
            .into_iter()
            .chain(paragraph.runs.iter().map(|run| &run.marks))
        {
            if let Some(font) = marks.font() {
                fonts.insert(font);
            }
        }
    }
    let mut x = xml::Writer::new();
    x.open("w:fonts", &[("xmlns:w", W)]);
    for font in fonts {
        x.empty("w:font", &[("w:name", font)]);
    }
    x.close("w:fonts");
    x.finish()
}

pub(super) fn style_id(name: &str) -> &str {
    STYLE_IDS
        .iter()
        .find(|(ours, _, _)| *ours == name)
        .map_or(name, |(_, id, _)| id)
}

fn twips(points: f64) -> String {
    units(points, TWIPS).to_string()
}

fn jc(align: ParagraphAlign) -> &'static str {
    match align {
        ParagraphAlign::Left => "left",
        ParagraphAlign::Center => "center",
        ParagraphAlign::Right => "right",
        ParagraphAlign::Justify => "both",
    }
}

/// A font on every script's text, so that each app shows it whatever it takes the text to be.
fn fonts(x: &mut xml::Writer, font: &str) {
    x.empty(
        "w:rFonts",
        &[
            ("w:ascii", font),
            ("w:hAnsi", font),
            ("w:eastAsia", font),
            ("w:cs", font),
        ],
    );
}

fn size(x: &mut xml::Writer, points: f64) {
    let half = units(points, HALF_POINTS).max(1).to_string();
    x.empty("w:sz", &[("w:val", &half)]);
    x.empty("w:szCs", &[("w:val", &half)]);
}

fn color_value(color: &str) -> &str {
    color.trim_start_matches('#')
}

fn spacing(
    x: &mut xml::Writer,
    before: Option<f64>,
    after: Option<f64>,
    line: Option<f64>,
    rule: Option<crate::LineRule>,
) {
    let before = before.map(|v| twips(v.max(0.0)));
    let after = after.map(|v| twips(v.max(0.0)));
    let line = line.map(|v| {
        units(v, if rule.is_some() { TWIPS } else { LINES })
            .max(1)
            .to_string()
    });
    let mut attributes = Vec::new();
    if let Some(before) = &before {
        attributes.push(("w:before", before.as_str()));
    }
    if let Some(after) = &after {
        attributes.push(("w:after", after.as_str()));
    }
    if let Some(line) = &line {
        attributes.push(("w:line", line.as_str()));
        attributes.push((
            "w:lineRule",
            match rule {
                Some(crate::LineRule::Exact) => "exact",
                Some(crate::LineRule::AtLeast) => "atLeast",
                None => "auto",
            },
        ));
    }
    if !attributes.is_empty() {
        x.empty("w:spacing", &attributes);
    }
}

fn indent(x: &mut xml::Writer, left: Option<f64>, right: Option<f64>, first: Option<f64>) {
    let left = left.map(twips);
    let right = right.map(twips);
    let first = first.map(|v| (v < 0.0, twips(v.abs())));
    let mut attributes = Vec::new();
    if let Some(left) = &left {
        attributes.push(("w:left", left.as_str()));
    }
    if let Some(right) = &right {
        attributes.push(("w:right", right.as_str()));
    }
    if let Some((hangs, first)) = &first {
        attributes.push((if *hangs { "w:hanging" } else { "w:firstLine" }, first));
    }
    if !attributes.is_empty() {
        x.empty("w:ind", &attributes);
    }
}

/// The styles, each with every part of its look given, so that an app reading it needs no
/// defaults of its own; and the defaults, as Word's before 2023 (Calibri 11, 8 points after,
/// 1.08 lines).
fn styles_part(doc: &Doc, table_styles: &[DocTableStyle], lists: &Lists) -> Vec<u8> {
    let all = styles::all();
    let normal = &all[0];
    let mut x = xml::Writer::new();
    x.open("w:styles", &[("xmlns:w", W)]);
    x.open("w:docDefaults", &[]);
    if let Some(defaults) = &doc.style_defaults {
        x.open("w:rPrDefault", &[]);
        x.open("w:rPr", &[]);
        write_marks(&mut x, &defaults.run.given());
        x.close("w:rPr");
        x.close("w:rPrDefault");
        x.open("w:pPrDefault", &[]);
        named_paragraph(
            &mut x,
            &defaults.paragraph.given(),
            None,
            None,
            None,
            &defaults.cleared_tabs,
        );
        x.close("w:pPrDefault");
    } else {
        x.open("w:rPrDefault", &[]);
        x.open("w:rPr", &[]);
        fonts(&mut x, &normal.font);
        size(&mut x, normal.size);
        x.empty(
            "w:lang",
            &[
                ("w:val", "en-US"),
                ("w:eastAsia", "en-US"),
                ("w:bidi", "ar-SA"),
            ],
        );
        x.close("w:rPr");
        x.close("w:rPrDefault");
        x.open("w:pPrDefault", &[]);
        x.open("w:pPr", &[]);
        spacing(
            &mut x,
            None,
            Some(normal.space_after),
            Some(normal.line_spacing),
            None,
        );
        x.close("w:pPr");
        x.close("w:pPrDefault");
    }
    x.close("w:docDefaults");
    for (key, definition) in &doc.styles {
        named_style(
            &mut x,
            key,
            definition,
            lists.style_numbers.get(key).copied(),
        );
    }
    for style in &all {
        if doc.styles.contains_key(&style.name) {
            continue;
        }
        let linked = lists.nums.iter().enumerate().find_map(|(i, n)| {
            n.definition
                .as_ref()?
                .levels
                .iter()
                .find(|l| l.style.as_deref() == Some(style_id(&style.name)))
                .map(|_| i + 1)
        });
        style_element(
            &mut x,
            style,
            lists.style_numbers.get(&style.name).copied().or(linked),
        );
    }
    reference_styles(&mut x, doc);
    table::styles(&mut x, doc, table_styles);
    x.close("w:styles");
    x.finish()
}

fn reference_styles(x: &mut xml::Writer, doc: &Doc) {
    if !doc.styles.contains_key("DefaultParagraphFont") {
        x.open(
            "w:style",
            &[
                ("w:type", "character"),
                ("w:default", "1"),
                ("w:styleId", "DefaultParagraphFont"),
            ],
        );
        x.empty("w:name", &[("w:val", "Default Paragraph Font")]);
        x.empty("w:uiPriority", &[("w:val", "1")]);
        x.empty("w:semiHidden", &[]);
        x.empty("w:unhideWhenUsed", &[]);
        x.close("w:style");
    }
}

pub(super) fn standard_styles() -> &'static xml::Element {
    static STYLES: std::sync::OnceLock<xml::Element> = std::sync::OnceLock::new();
    STYLES.get_or_init(|| {
        let doc = Doc {
            notes: [NoteKind::Foot, NoteKind::End]
                .map(|kind| crate::DocNote {
                    id: String::new(),
                    kind,
                    label: None,
                    paragraphs: vec![],
                })
                .into(),
            ..Doc::default()
        };
        xml::parse(&styles_part(&doc, &[], &Lists::default())).expect("valid built-in style sheet")
    })
}

fn named_paragraph(
    x: &mut xml::Writer,
    p: &Paragraph,
    level: Option<u8>,
    number: Option<usize>,
    extra: Option<&xml::Element>,
    cleared_tabs: &[f64],
) {
    let pp = p.props();
    x.open("w:pPr", &[]);
    toggle(x, "w:keepNext", pp.keep_next);
    toggle(x, "w:keepLines", pp.keep_lines);
    toggle(x, "w:pageBreakBefore", pp.page_break_before);
    toggle(x, "w:widowControl", pp.widow_control);
    if let Some(n) = number {
        x.open("w:numPr", &[]);
        if let Some(list) = &pp.list {
            x.empty("w:ilvl", &[("w:val", &list.level().to_string())]);
        }
        x.empty("w:numId", &[("w:val", &n.to_string())]);
        x.close("w:numPr");
    }
    paragraph_decoration(x, p, cleared_tabs);
    toggle(x, "w:bidi", pp.bidi);
    spacing(
        x,
        pp.space_before,
        pp.space_after,
        pp.line_spacing,
        pp.line_rule,
    );
    indent(x, pp.indent_left, pp.indent_right, pp.indent_first);
    toggle(x, "w:contextualSpacing", pp.contextual_spacing);
    if let Some(a) = pp.align {
        x.empty("w:jc", &[("w:val", jc(a))]);
    }
    if let Some(level) = level {
        x.empty("w:outlineLvl", &[("w:val", &level.to_string())]);
    }
    for child in extra.into_iter().flat_map(xml::Element::elements) {
        super::write_style_element(x, child, false);
    }
    x.close("w:pPr");
}

fn named_style(x: &mut xml::Writer, key: &str, s: &crate::NamedStyle, number: Option<usize>) {
    if s.word_properties.is_empty() {
        write_named_style(x, key, s, number);
    } else {
        let mut element = projected_style(key, s, number);
        super::style_properties::restore(&mut element, &s.word_properties);
        super::write_style_element(x, &element, false);
    }
}

pub(super) fn projected_style(
    key: &str,
    s: &crate::NamedStyle,
    number: Option<usize>,
) -> xml::Element {
    let mut xml = xml::Writer::new();
    xml.open("w:styles", &[("xmlns:w", W)]);
    write_named_style(&mut xml, key, s, number);
    xml.close("w:styles");
    xml::parse(&xml.finish())
        .expect("well-formed styles")
        .child(W, "style")
        .expect("one style")
        .clone()
}

fn write_named_style(x: &mut xml::Writer, key: &str, s: &crate::NamedStyle, number: Option<usize>) {
    let extra = s
        .extra
        .as_ref()
        .and_then(|xml| xml::parse(xml.as_bytes()).ok());
    let extra = extra.as_ref();
    let kind = if s.character == Some(true) {
        "character"
    } else {
        "paragraph"
    };
    let mut attrs = vec![("w:type", kind), ("w:styleId", style_id(key))];
    if key == "Normal" || key == "DefaultParagraphFont" {
        attrs.push(("w:default", "1"));
    }
    x.open("w:style", &attrs);
    x.empty("w:name", &[("w:val", &s.name)]);
    for (tag, reference) in [
        ("w:basedOn", &s.based_on),
        ("w:next", &s.next),
        ("w:link", &s.linked),
    ] {
        if let Some(reference) = reference {
            x.empty(tag, &[("w:val", style_id(reference))]);
        }
    }
    for child in extra
        .into_iter()
        .flat_map(xml::Element::elements)
        .filter(|e| !e.is(W, "pPr") && !e.is(W, "rPr"))
    {
        super::write_style_element(x, child, false);
    }
    if s.recommended == Some(true)
        || (s.recommended == Some(false)
            && extra.is_some_and(|e| e.child(W, "semiHidden").is_some()))
    {
        x.empty("w:qFormat", &[]);
    }
    if kind == "paragraph" {
        named_paragraph(
            x,
            &s.paragraph.given(),
            s.outline_level,
            number.or_else(|| matches!(s.paragraph.list, crate::Change::Clear).then_some(0)),
            extra.and_then(|e| e.child(W, "pPr")),
            &s.cleared_tabs,
        );
    }
    x.open("w:rPr", &[]);
    write_script_marks(x, &s.run.given(), false);
    if let Some(v) = s.letter_spacing {
        x.empty("w:spacing", &[("w:val", &twips(v))]);
    }
    for child in extra
        .and_then(|e| e.child(W, "rPr"))
        .into_iter()
        .flat_map(xml::Element::elements)
    {
        super::write_style_element(x, child, false);
    }
    x.close("w:rPr");
    x.close("w:style");
}

fn character_element(x: &mut xml::Writer, style: &DocStyle, id: &str, word_name: &str) {
    x.open("w:style", &[("w:type", "character"), ("w:styleId", id)]);
    x.empty("w:name", &[("w:val", word_name)]);
    x.empty("w:basedOn", &[("w:val", "DefaultParagraphFont")]);
    x.open("w:rPr", &[]);
    if let Some(run) = &style.run {
        write_marks(x, run);
    }
    if style.color != "#000000" {
        x.empty("w:color", &[("w:val", color_value(&style.color))]);
    }
    toggle(x, "w:b", style.bold);
    toggle(x, "w:i", style.italic);
    if style.underline == Some(true) {
        x.empty("w:u", &[("w:val", "single")]);
    }
    x.close("w:rPr");
    x.close("w:style");
}

fn style_element(x: &mut xml::Writer, style: &DocStyle, num: Option<usize>) {
    let id = style_id(&style.name);
    let (_, _, word_name) = STYLE_IDS
        .iter()
        .find(|(ours, _, _)| *ours == style.name)
        .expect("every style has Word's name");
    if style.character == Some(true) {
        character_element(x, style, id, word_name);
        return;
    }
    let normal = id == "Normal";
    let mut attributes = vec![("w:type", "paragraph")];
    if normal {
        attributes.push(("w:default", "1"));
    }
    attributes.push(("w:styleId", id));
    x.open("w:style", &attributes);
    x.empty("w:name", &[("w:val", word_name)]);
    if !normal {
        x.empty("w:basedOn", &[("w:val", "Normal")]);
    }
    if let Some(next) = &style.next {
        x.empty("w:next", &[("w:val", style_id(next))]);
    }
    let priority = match id {
        "Normal" => "0",
        "NoSpacing" => "1",
        "Title" => "10",
        "Subtitle" => "11",
        "Quote" => "29",
        _ => "9",
    };
    x.empty("w:uiPriority", &[("w:val", priority)]);
    x.empty("w:qFormat", &[]);
    x.open("w:pPr", &[]);
    if let Some(settings) = &style.settings {
        let p = settings.given();
        let pp = p.props();
        toggle(x, "w:keepNext", pp.keep_next);
        toggle(x, "w:keepLines", pp.keep_lines);
        paragraph_decoration(x, &p, &[]);
    }
    if let Some(id) = num {
        x.open("w:numPr", &[]);
        x.empty("w:numId", &[("w:val", &id.to_string())]);
        x.close("w:numPr");
    }
    if id.starts_with("List") {
        toggle(x, "w:contextualSpacing", Some(true));
    }
    if matches!(id, "Header" | "Footer") {
        write_margin_tabs(x);
    }
    spacing(
        x,
        Some(style.space_before),
        Some(style.space_after),
        Some(style.line_spacing),
        None,
    );
    indent(x, style.indent_left, style.indent_right, None);
    if let Some(align) = style.align {
        x.empty("w:jc", &[("w:val", jc(align))]);
    }
    if let Some(level) = style.name.strip_prefix("Heading ") {
        let outline = level.parse::<u8>().map_or(0, |n| n - 1).to_string();
        x.empty("w:outlineLvl", &[("w:val", &outline)]);
    }
    x.close("w:pPr");
    x.open("w:rPr", &[]);
    fonts(x, &style.font);
    if style.underline == Some(true) {
        x.empty("w:u", &[("w:val", "single")]);
    }
    if style.bold == Some(true) {
        x.empty("w:b", &[]);
        x.empty("w:bCs", &[]);
    }
    if style.italic == Some(true) {
        x.empty("w:i", &[]);
        x.empty("w:iCs", &[]);
    }
    x.empty("w:color", &[("w:val", color_value(&style.color))]);
    if let Some(letters) = style.letter_spacing {
        x.empty("w:spacing", &[("w:val", &twips(letters))]);
    }
    size(x, style.size);
    x.close("w:rPr");
    x.close("w:style");
}

/// What a list's level shows: a bullet, or a number in a format.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Shows {
    Bullet(String),
    Number(NumberingFormat),
}

/// One of Word's lists (`w:num`, with an `w:abstractNum` of its own): what each level shows,
/// where it starts, and where its count is as the document is read.
#[derive(Debug, Default)]
struct Num {
    definition: Option<crate::ListNumbering>,
    levels: [Option<(Shows, u64)>; LEVELS as usize],
    /// Each level's last number, `None` when it starts again at the next.
    counts: [Option<u64>; LEVELS as usize],
}

/// The lists the document's list paragraphs are in, and each one's list (`numId`, from 1).
#[derive(Debug, Default)]
struct Lists {
    nums: Vec<Num>,
    style_numbers: BTreeMap<String, usize>,
    of: Vec<Option<(usize, u8)>>,
}

impl Lists {
    fn document(doc: &Doc) -> (Self, BTreeMap<String, (usize, u8)>) {
        let mut lists = Self::default();
        let mut by_id = BTreeMap::new();
        let body = doc.paragraphs().cloned().collect::<Vec<_>>();
        for ps in std::iter::once(body.as_slice()).chain(doc.lists().map(|(_, ps)| ps)) {
            let group = Self::of(ps);
            let offset = lists.nums.len();
            for (p, list) in ps.iter().zip(group.of) {
                if let Some((id, level)) = list {
                    by_id.insert(p.id.clone(), (offset + id, level));
                }
            }
            lists.nums.extend(group.nums);
        }
        let used: BTreeSet<_> = doc.all_paragraphs().map(|p| p.style.as_str()).collect();
        let styles = styles::resolved(doc);
        for s in styles {
            if let Some(named) = doc.styles.get(&s.name) {
                if !matches!(named.paragraph.list, crate::Change::Set(_)) {
                    continue;
                }
            } else if !used.contains(s.name.as_str()) {
                continue;
            }
            let Some(p) = s
                .settings
                .map(|settings| settings.given())
                .filter(|p| p.props().list.is_some())
            else {
                continue;
            };
            let group = Self::of(&[p]);
            let id = lists.nums.len() + 1;
            lists.nums.extend(group.nums);
            lists.style_numbers.insert(s.name, id);
        }
        for p in doc
            .all_paragraphs()
            .filter(|p| p.props().formatted.is_some())
        {
            let previous = p.original_properties();
            let group = Self::of(&[previous]);
            if let Some(Some((id, level))) = group.of.first() {
                by_id.insert(
                    format!("original/{}", p.id),
                    (lists.nums.len() + id, *level),
                );
                lists.nums.extend(group.nums);
            }
        }
        (lists, by_id)
    }

    /// Puts each list paragraph in a list of Word's whose count gives it the number the
    /// document's rule gives it (DOCS-MODEL-002): Word counts on through paragraphs in no list
    /// and between lists, where the document starts again. A paragraph goes in the latest list
    /// that shows at its level what it shows and counts to its number there; else in a new one.
    fn of(paragraphs: &[Paragraph]) -> Self {
        let numbers = label::numbers(paragraphs);
        let mut lists = Self::default();
        for (paragraph, number) in paragraphs.iter().zip(numbers) {
            let pp = paragraph.props();
            let Some(list) = &pp.list else {
                lists.of.push(None);
                continue;
            };
            if let Some(def) = &pp.numbering {
                let index = if let Some(i) = lists
                    .nums
                    .iter()
                    .position(|n| n.definition.as_ref() == Some(def.as_ref()))
                {
                    i
                } else {
                    lists.nums.push(Num {
                        definition: Some((**def).clone()),
                        ..Num::default()
                    });
                    lists.nums.len() - 1
                };
                lists.of.push(Some((index + 1, list.level())));
                continue;
            }
            let (level, shows) = match list {
                ParagraphList::Bullet { level, bullet } => (
                    *level,
                    Shows::Bullet(label::bullet_of(*level, bullet.as_deref())),
                ),
                ParagraphList::Number { level, format } => {
                    (*level, Shows::Number(label::format_of(*level, *format)))
                }
            };
            let at = usize::from(level.min(LEVELS - 1));
            let wanted = number.unwrap_or(1);
            let fits = |num: &Num| match &num.levels[at] {
                None => true,
                Some((there, start)) => {
                    *there == shows
                        && (number.is_none() || num.counts[at].map_or(*start, |n| n + 1) == wanted)
                }
            };
            let index = if let Some(index) = lists
                .nums
                .iter()
                .rposition(|n| n.definition.is_none() && fits(n))
            {
                index
            } else {
                lists.nums.push(Num::default());
                lists.nums.len() - 1
            };
            let num = &mut lists.nums[index];
            let start = num.levels[at].get_or_insert((shows, wanted)).1;
            num.counts[at] = Some(num.counts[at].map_or(start, |n| n + 1));
            for count in &mut num.counts[at + 1..] {
                *count = None;
            }
            lists.of.push(Some((index + 1, level)));
        }
        lists
    }
}

fn numbering(lists: &Lists) -> Vec<u8> {
    let mut x = xml::Writer::new();
    x.open("w:numbering", &[("xmlns:w", W)]);
    for (index, num) in lists.nums.iter().enumerate() {
        let id = index.to_string();
        x.open("w:abstractNum", &[("w:abstractNumId", &id)]);
        x.empty("w:multiLevelType", &[("w:val", "hybridMultilevel")]);
        let name = num.definition.as_ref().map_or_else(
            || "Usual Office implicit list".into(),
            |d| format!("Usual Office list {}", d.id),
        );
        x.empty("w:name", &[("w:val", &name)]);
        if let Some(def) = &num.definition {
            for l in &def.levels {
                let level = l.list.level();
                let shows = match &l.list {
                    ParagraphList::Bullet { bullet, .. } => {
                        Shows::Bullet(label::bullet_of(level, bullet.as_deref()))
                    }
                    ParagraphList::Number { format, .. } => {
                        Shows::Number(label::format_of(level, *format))
                    }
                };
                level_element(&mut x, level, &shows, u64::from(l.start), Some(l));
            }
            x.close("w:abstractNum");
            continue;
        }
        // The levels no paragraph is at show what the list's first level used does, by level.
        let bullets = num
            .levels
            .iter()
            .flatten()
            .next()
            .is_some_and(|(shows, _)| matches!(shows, Shows::Bullet(_)));
        for level in 0..LEVELS {
            let (shows, start) = num.levels[usize::from(level)].clone().unwrap_or_else(|| {
                if bullets {
                    (Shows::Bullet(label::bullet_of(level, None)), 1)
                } else {
                    (Shows::Number(label::format_of(level, None)), 1)
                }
            });
            level_element(&mut x, level, &shows, start, None);
        }
        x.close("w:abstractNum");
    }
    for (index, num) in lists.nums.iter().enumerate() {
        let num_id = (index + 1).to_string();
        x.open("w:num", &[("w:numId", &num_id)]);
        x.empty("w:abstractNumId", &[("w:val", &index.to_string())]);
        if let Some(def) = &num.definition {
            for l in &def.levels {
                if let Some(start) = l.start_override {
                    x.open("w:lvlOverride", &[("w:ilvl", &l.list.level().to_string())]);
                    x.empty("w:startOverride", &[("w:val", &start.to_string())]);
                    x.close("w:lvlOverride");
                }
            }
        }
        x.close("w:num");
    }
    x.close("w:numbering");
    x.finish()
}

/// A list's level: what it shows, and where its paragraphs are, as DOCS-MODEL-003 has them
/// (indented 36 points a level, the first line hanging 18).
fn level_element(
    x: &mut xml::Writer,
    level: u8,
    shows: &Shows,
    start: u64,
    definition: Option<&crate::ListLevel>,
) {
    x.open("w:lvl", &[("w:ilvl", &level.to_string())]);
    x.empty("w:start", &[("w:val", &start.to_string())]);
    let (format, text) = match shows {
        Shows::Bullet(bullet) => ("bullet", bullet.clone()),
        Shows::Number(format) => {
            use NumberingFormat as F;
            let n = format!("%{}", level + 1);
            let (kind, before, after) = match format {
                F::Decimal => ("decimal", "", "."),
                F::DecimalParen => ("decimal", "", ")"),
                F::DecimalParens => ("decimal", "(", ")"),
                F::Lower => ("lowerLetter", "", "."),
                F::LowerParen => ("lowerLetter", "", ")"),
                F::LowerParens => ("lowerLetter", "(", ")"),
                F::Upper => ("upperLetter", "", "."),
                F::UpperParens => ("upperLetter", "(", ")"),
                F::UpperParen => ("upperLetter", "", ")"),
                F::LowerRoman => ("lowerRoman", "", "."),
                F::LowerRomanParens => ("lowerRoman", "(", ")"),
                F::LowerRomanParen => ("lowerRoman", "", ")"),
                F::UpperRoman => ("upperRoman", "", "."),
                F::UpperRomanParens => ("upperRoman", "(", ")"),
                F::UpperRomanParen => ("upperRoman", "", ")"),
            };
            (kind, format!("{before}{n}{after}"))
        }
    };
    let format = definition
        .and_then(|l| l.word_format.as_deref())
        .unwrap_or(format);
    x.empty("w:numFmt", &[("w:val", format)]);
    if let Some(restart) = definition.and_then(|l| l.restart) {
        x.empty("w:lvlRestart", &[("w:val", &restart.to_string())]);
    }
    if let Some(style) = definition.and_then(|l| l.style.as_deref()) {
        x.empty("w:pStyle", &[("w:val", style)]);
    }
    let pattern = definition.map_or(text.as_str(), |l| l.pattern.as_str());
    x.empty("w:lvlText", &[("w:val", pattern)]);
    // Roman numerals end on the right, as Word's, so that their dots line up.
    let roman = matches!(
        shows,
        Shows::Number(
            NumberingFormat::LowerRoman
                | NumberingFormat::LowerRomanParen
                | NumberingFormat::UpperRoman
                | NumberingFormat::UpperRomanParen
        )
    );
    x.empty(
        "w:lvlJc",
        &[("w:val", if roman { "right" } else { "left" })],
    );
    x.open("w:pPr", &[]);
    indent(
        x,
        definition.map_or(Some(36.0 * f64::from(level + 1)), |l| l.indent_left),
        None,
        definition.map_or(Some(-18.0), |l| l.indent_first),
    );
    x.close("w:pPr");
    if let Some(font) = definition.and_then(|l| l.font.as_deref()) {
        x.open("w:rPr", &[]);
        fonts(x, font);
        x.close("w:rPr");
    }
    x.close("w:lvl");
}

fn document<'a>(doc: &'a Doc, stories: &mut Stories<'a>) -> Vec<u8> {
    let mut x = xml::Writer::new();
    open_story(&mut x, "w:document");
    let page = &doc.page;
    if let Some(color) = &page.color {
        x.empty("w:background", &[("w:color", color_value(color))]);
    }
    x.open("w:body", &[]);
    for block in &doc.blocks {
        match block {
            DocBlock::Paragraph(p) => paragraph_element(&mut x, p, stories, None),
            DocBlock::Table(t) => table::write(&mut x, t, stories),
            DocBlock::Linked(l) => objects::linked_block(&mut x, l),
            DocBlock::Toc(t) => objects::toc(
                &mut x,
                t,
                stories,
                page.width - page.margins.left - page.margins.right,
            ),
        }
    }
    write_section(&mut x, page, "", stories);
    x.close("w:body");
    x.close("w:document");
    x.finish()
}

fn write_section(x: &mut xml::Writer, page: &crate::DocPage, key: &str, stories: &Stories) {
    use crate::SectionStart;
    let options = page.section.as_deref();
    let even = options.and_then(|s| s.different_even);
    let attrs = even
        .map(|v| if v { "1" } else { "0" })
        .or(stories.mixed_even.then_some("absent"))
        .map(|v| [("uo:differentEven", v)]);
    x.open("w:sectPr", attrs.as_slice().as_flattened());
    for r in stories.section_refs.get(key).into_iter().flatten() {
        let mut attrs = vec![("w:type", r.variant), ("r:id", r.rel.as_str())];
        if let Some(original) = &r.original_even {
            attrs.push(("uo:originalEven", original));
        }
        x.empty(
            if r.kind == "header" {
                "w:headerReference"
            } else {
                "w:footerReference"
            },
            &attrs,
        );
    }
    if let Some(kind) = options.and_then(|s| s.start) {
        x.empty(
            "w:type",
            &[(
                "w:val",
                match kind {
                    SectionStart::NextPage => "nextPage",
                    SectionStart::OddPage => "oddPage",
                    SectionStart::EvenPage => "evenPage",
                    SectionStart::Continuous => "continuous",
                },
            )],
        );
    }
    section_layout(x, page);
    x.close("w:sectPr");
}

fn section_layout(x: &mut xml::Writer, page: &DocPage) {
    use crate::PageNumberFormat;
    let options = page.section.as_deref();
    let mut size = vec![("w:w", twips(page.width)), ("w:h", twips(page.height))];
    if page.width > page.height {
        size.push(("w:orient", "landscape".to_owned()));
    }
    let size: Vec<(&str, &str)> = size.iter().map(|(k, v)| (*k, v.as_str())).collect();
    x.empty("w:pgSz", &size);
    let margins = &page.margins;
    let margins = [
        ("w:top", twips(margins.top)),
        ("w:right", twips(margins.right)),
        ("w:bottom", twips(margins.bottom)),
        ("w:left", twips(margins.left)),
        ("w:header", twips(page.header_distance)),
        ("w:footer", twips(page.footer_distance)),
        ("w:gutter", "0".to_owned()),
    ];
    let margins: Vec<(&str, &str)> = margins.iter().map(|(k, v)| (*k, v.as_str())).collect();
    x.empty("w:pgMar", &margins);
    if let Some(border) = &page.border {
        objects::page_border(x, border);
    }
    if let Some(numbers) = page.line_numbers {
        let count = numbers.count_by.to_string();
        let start = numbers.start.to_string();
        let restart = match numbers.restart {
            LineNumberRestart::Continuous => "continuous",
            LineNumberRestart::NewPage => "newPage",
            LineNumberRestart::NewSection => "newSection",
        };
        let mut attributes = vec![
            ("w:countBy", count.as_str()),
            ("w:start", start.as_str()),
            ("w:restart", restart),
        ];
        let distance = numbers.distance.map(twips);
        if let Some(distance) = &distance {
            attributes.push(("w:distance", distance.as_str()));
        }
        x.empty("w:lnNumType", &attributes);
    }
    if let Some(s) = options {
        let mut attrs = Vec::new();
        let start = s.number_start.map(|n| n.to_string());
        if let Some(start) = &start {
            attrs.push(("w:start", start.as_str()));
        }
        if let Some(fmt) = s.number_format {
            attrs.push((
                "w:fmt",
                match fmt {
                    PageNumberFormat::Decimal => "decimal",
                    PageNumberFormat::LowerRoman => "lowerRoman",
                    PageNumberFormat::UpperRoman => "upperRoman",
                    PageNumberFormat::LowerLetter => "lowerLetter",
                    PageNumberFormat::UpperLetter => "upperLetter",
                },
            ));
        }
        if !attrs.is_empty() {
            x.empty("w:pgNumType", &attrs);
        }
    }
    write_columns(x, page);
    toggle(x, "w:titlePg", options.and_then(|s| s.different_first));
    x.empty("w:docGrid", &[("w:linePitch", "360")]);
}

fn write_columns(x: &mut xml::Writer, page: &crate::DocPage) {
    if let Some(cols) = &page.columns {
        let count = cols.count.to_string();
        let space = twips(cols.spacing);
        let attrs = [
            ("w:num", count.as_str()),
            ("w:space", &space),
            ("w:sep", if cols.line == Some(true) { "1" } else { "0" }),
            (
                "w:equalWidth",
                if cols.widths.is_some() { "0" } else { "1" },
            ),
        ];
        if let Some(widths) = &cols.widths {
            let available =
                page.width - page.margins.left - page.margins.right - cols.total_spacing();
            let total: f64 = widths.iter().sum();
            x.open("w:cols", &attrs);
            for (i, width) in widths.iter().enumerate() {
                let gap = cols
                    .gaps
                    .as_ref()
                    .and_then(|gs| gs.get(i))
                    .copied()
                    .unwrap_or(cols.spacing);
                x.empty(
                    "w:col",
                    &[
                        ("w:w", &twips(width / total * available)),
                        ("w:space", &twips(gap)),
                    ],
                );
            }
            x.close("w:cols");
        } else {
            x.empty("w:cols", &attrs);
        }
    } else {
        x.empty("w:cols", &[("w:space", "720")]);
    }
}

/// A paragraph: its style, list and settings (in the order Word's schema has them), then its
/// runs.
fn paragraph_decoration(x: &mut xml::Writer, p: &Paragraph, cleared_tabs: &[f64]) {
    use crate::{DocBorderStyle as B, TabAlignment as A, TabLeader as L};
    let pp = p.props();
    if let Some(b) = &pp.borders {
        x.open("w:pBdr", &[]);
        for (tag, edge) in [
            ("w:top", &b.top),
            ("w:left", &b.left),
            ("w:bottom", &b.bottom),
            ("w:right", &b.right),
            ("w:between", &b.between),
        ] {
            if let Some(e) = edge {
                let style = match e.style {
                    B::Single => "single",
                    B::Wave => "wave",
                    B::ThinThickThinSmallGap => "thinThickThinSmallGap",
                    B::Double => "double",
                    B::Dashed => "dashed",
                    B::Dotted => "dotted",
                };
                x.empty(
                    tag,
                    &[
                        ("w:val", style),
                        ("w:sz", &units(e.width, 8.).to_string()),
                        ("w:space", &units(e.offset, 1.).to_string()),
                        ("w:color", color_value(&e.color)),
                    ],
                );
            }
        }
        x.close("w:pBdr");
    }
    if let Some(color) = &pp.shading {
        x.empty(
            "w:shd",
            &[("w:val", "clear"), ("w:fill", color_value(color))],
        );
    }
    if pp.tab_stops.is_some() || !cleared_tabs.is_empty() {
        let stops = pp.tab_stops.as_deref().unwrap_or_default();
        x.open("w:tabs", &[]);
        for pos in cleared_tabs {
            x.empty("w:tab", &[("w:val", "clear"), ("w:pos", &twips(*pos))]);
        }
        if matches!(p.style.as_str(), "Header" | "Footer") {
            for (_, pos) in MARGIN_TABS {
                if !stops.iter().any(|s| units(s.position, TWIPS) == pos) {
                    x.empty("w:tab", &[("w:val", "clear"), ("w:pos", &pos.to_string())]);
                }
            }
        }
        for s in stops {
            let align = match s.alignment {
                A::Left => "left",
                A::Right => "right",
                A::Center => "center",
                A::Decimal => "decimal",
                A::Bar => "bar",
            };
            let leader = match s.leader {
                L::None => "none",
                L::Dot => "dot",
                L::Hyphen => "hyphen",
                L::Underscore => "underscore",
            };
            x.empty(
                "w:tab",
                &[
                    ("w:val", align),
                    ("w:pos", &twips(s.position)),
                    ("w:leader", leader),
                ],
            );
        }
        x.close("w:tabs");
    }
}

fn has_paragraph_format(paragraph: &Paragraph) -> bool {
    let Some(pp) = paragraph.props.as_deref() else {
        return false;
    };
    pp.page_break_before.is_some()
        || pp.space_before.is_some()
        || pp.space_after.is_some()
        || pp.line_spacing.is_some()
        || pp.indent_left.is_some()
        || pp.indent_right.is_some()
        || pp.indent_first.is_some()
        || pp.align.is_some()
        || pp.bidi.is_some()
        || pp.keep_lines.is_some()
        || pp.keep_next.is_some()
        || pp.widow_control.is_some()
        || pp.contextual_spacing.is_some()
        || pp.borders.is_some()
        || pp.shading.is_some()
        || pp.tab_stops.is_some()
}

fn paragraph_bookmark(
    x: &mut xml::Writer,
    paragraph: &Paragraph,
    stories: &Stories,
) -> Option<String> {
    let bookmark = stories
        .bookmarks
        .get(paragraph.id.as_str())
        .map(ToString::to_string);
    if let Some(id) = &bookmark {
        x.empty(
            "w:bookmarkStart",
            &[
                ("w:id", id),
                ("w:name", &stories.anchor_names[paragraph.id.as_str()]),
                ("uo:automatic", "1"),
            ],
        );
    }
    bookmark
}

fn paragraph_element<'a>(
    x: &mut xml::Writer,
    paragraph: &'a Paragraph,
    stories: &mut Stories<'a>,
    note: Option<NoteKind>,
) {
    // altChunk is a block in Word. In the editor its placeholder can also be typed around.
    let chunk = |r: &'a Run| match r.marks.object() {
        Some(crate::DocObject::Attachment { markup, parts, .. })
            if parts.iter().any(|p| p.relation == "aFChunk")
                || xml::parse(markup.as_bytes()).is_ok_and(|r| r.name == "altChunk") =>
        {
            Some((markup, parts))
        }
        _ => None,
    };
    if let [run] = paragraph.runs.as_slice()
        && let Some((markup, parts)) = chunk(run)
    {
        let bookmark = paragraph_bookmark(x, paragraph, stories);
        stories.anchors.write(x, &paragraph.id, 0);
        x.fragment(&stories.attachment(markup, parts));
        stories.anchors.write(x, &paragraph.id, 1);
        if let Some(id) = bookmark {
            x.empty("w:bookmarkEnd", &[("w:id", &id)]);
        }
        return;
    }
    let pp = paragraph.props();
    // A suggestion on the first paragraph has no preceding Word paragraph mark.
    let first = pp
        .inserted
        .as_ref()
        .filter(|_| stories.first_insertions.contains(paragraph.id.as_str()))
        .map(|mark| serde_json::to_string(mark).expect("a checked suggestion"));
    let formatted = pp
        .formatted
        .as_ref()
        .map(|r| serde_json::to_string(r).expect("checked revision"));
    let scope = objects::equation_namespaces(&paragraph.runs);
    let declarations: Vec<_> = scope
        .iter()
        .map(|(prefix, uri)| (xml::namespace_attr(prefix), uri.as_str()))
        .collect();
    let mut attrs: Vec<_> = declarations
        .iter()
        .map(|(attr, uri)| (attr.as_str(), *uri))
        .collect();
    if let Some(first) = &first {
        attrs.push(("uo:inserted", first.as_str()));
    }
    if let Some(formatted) = &formatted {
        attrs.push(("uo:formatted", formatted.as_str()));
    }
    x.open("w:p", &attrs);
    paragraph_properties(x, paragraph, stories);
    if pp.column_break_before == Some(true) {
        x.open("w:r", &[]);
        x.empty("w:br", &[("w:type", "column")]);
        x.close("w:r");
    }
    let bookmark = paragraph_bookmark(x, paragraph, stories);
    if let Some(kind) = note {
        x.open("w:r", &[]);
        run_properties(x, &Marks::default(), Some(note_style(kind)), stories);
        x.empty(&format!("w:{}Ref", note_name(kind)), &[]);
        x.close("w:r");
    }
    for (i, run) in paragraph.runs.iter().enumerate() {
        stories.anchors.write(x, &paragraph.id, i);
        if let Some((markup, parts)) = chunk(run) {
            x.close("w:p");
            x.fragment(&stories.attachment(markup, parts));
            x.open("w:p", &attrs);
            paragraph_properties(x, paragraph, stories);
        } else {
            objects::run(x, run, stories, &scope);
        }
    }
    stories
        .anchors
        .write(x, &paragraph.id, paragraph.runs.len());
    if pp.page_break_after == Some(true) {
        x.open("w:r", &[]);
        x.empty("w:br", &[("w:type", "page")]);
        x.close("w:r");
    }
    if let Some(id) = &bookmark {
        x.empty("w:bookmarkEnd", &[("w:id", id)]);
    }
    x.close("w:p");
}

fn paragraph_properties(x: &mut xml::Writer, paragraph: &Paragraph, stories: &mut Stories) {
    let list = stories.lists.get(&paragraph.id).copied();
    let inserted = stories.inserted_breaks.get(paragraph.id.as_str()).copied();
    let style = style_id(&paragraph.style);
    let margin_tabs = paragraph
        .runs
        .iter()
        .any(|r| matches!(r.marks.object(), Some(crate::DocObject::Tab)));
    let pp = paragraph.props();
    let sets = pp.formatted.is_some()
        || margin_tabs
        || pp.section_end.is_some()
        || inserted.is_some()
        || pp.joined.is_some()
        || pp.mark.is_some()
        || style != "Normal"
        || list.is_some()
        || pp.suppress_style_list == Some(true)
        || pp.suppress_line_numbers.is_some()
        || has_paragraph_format(paragraph);
    if sets {
        x.open("w:pPr", &[]);
        paragraph_values(x, paragraph, list, margin_tabs);
        if inserted.is_some() || pp.joined.is_some() || pp.mark.is_some() {
            x.open("w:rPr", &[]);
            if let Some(mark) = &pp.mark {
                write_marks(x, mark);
            }
            if let Some(mark) = inserted {
                stories.revision(x, "w:ins", mark, true);
            }
            if let Some(mark) = &pp.joined {
                stories.revision(x, "w:del", mark, true);
            }
            x.close("w:rPr");
        }
        if let Some(page) = &pp.section_end {
            write_section(x, page, &paragraph.id, stories);
        }
        if let Some(last) = pp.formatted.as_ref().and_then(|v| v.last()) {
            stories.revision(x, "w:pPrChange", &last.mark, false);
            let old = paragraph.original_properties();
            let list = stories
                .lists
                .get(&format!("original/{}", paragraph.id))
                .copied();
            x.open("w:pPr", &[]);
            paragraph_values(x, &old, list, false);
            if let Some(mark) = &old.props().mark {
                x.open("w:rPr", &[]);
                write_marks(x, mark);
                x.close("w:rPr");
            }
            if let Some(page) = &old.props().section_end {
                write_section(x, page, &old.id, stories);
            }
            x.close("w:pPr");
            x.close("w:pPrChange");
        }
        x.close("w:pPr");
    }
}

fn paragraph_values(
    x: &mut xml::Writer,
    paragraph: &Paragraph,
    list: Option<(usize, u8)>,
    margin_tabs: bool,
) {
    let style = style_id(&paragraph.style);
    if style != "Normal" {
        x.empty("w:pStyle", &[("w:val", style)]);
    }
    let pp = paragraph.props();
    toggle(x, "w:keepNext", pp.keep_next);
    toggle(x, "w:keepLines", pp.keep_lines);
    toggle(x, "w:pageBreakBefore", pp.page_break_before);
    toggle(x, "w:widowControl", pp.widow_control);
    if let Some((num, level)) = list {
        x.open("w:numPr", &[]);
        x.empty("w:ilvl", &[("w:val", &level.to_string())]);
        x.empty("w:numId", &[("w:val", &num.to_string())]);
        x.close("w:numPr");
    }
    if pp.suppress_style_list == Some(true) && list.is_none() {
        x.open("w:numPr", &[]);
        x.empty("w:numId", &[("w:val", "0")]);
        x.close("w:numPr");
    }
    if let Some(suppressed) = pp.suppress_line_numbers {
        x.empty(
            "w:suppressLineNumbers",
            &[("w:val", if suppressed { "1" } else { "0" })],
        );
    }
    paragraph_decoration(x, paragraph, &[]);
    if margin_tabs && pp.tab_stops.is_none() {
        write_margin_tabs(x);
    }
    toggle(x, "w:bidi", pp.bidi);
    spacing(
        x,
        pp.space_before,
        pp.space_after,
        pp.line_spacing,
        pp.line_rule,
    );
    indent(x, pp.indent_left, pp.indent_right, pp.indent_first);
    toggle(x, "w:contextualSpacing", pp.contextual_spacing);
    if let Some(align) = pp.align {
        x.empty("w:jc", &[("w:val", jc(align))]);
    }
}

const MARGIN_TABS: [(&str, i64); 2] = [("center", 4680), ("right", 9360)];

fn write_margin_tabs(x: &mut xml::Writer) {
    x.open("w:tabs", &[]);
    for (alignment, pos) in MARGIN_TABS {
        x.empty(
            "w:tab",
            &[("w:val", alignment), ("w:pos", &pos.to_string())],
        );
    }
    x.close("w:tabs");
}

/// A toggle (bold, italic, strikethrough): on, or off where the style's is on.
fn toggle(x: &mut xml::Writer, name: &str, on: Option<bool>) {
    match on {
        Some(true) => x.empty(name, &[]),
        Some(false) => x.empty(name, &[("w:val", "0")]),
        None => {}
    }
}

/// A run, its marks in the order Word's schema has them. A highlight that is one of Word's
/// colours is Word's highlight; any other is shading of that exact colour, which every app
/// shows behind the text as a highlight is.
fn run_properties(x: &mut xml::Writer, marks: &Marks, style: Option<&str>, stories: &mut Stories) {
    if !marks.is_empty() || style.is_some() {
        x.open("w:rPr", &[]);
        run_property_values(x, marks, style);
        if let Some(revisions) = marks.formatted()
            && let Some(last) = revisions.last()
        {
            stories.revision(x, "w:rPrChange", &last.mark, false);
            x.open("w:rPr", &[]);
            run_property_values(x, &marks.original(), style);
            x.close("w:rPr");
            x.close("w:rPrChange");
        }
        x.close("w:rPr");
    }
}
fn run_property_values(x: &mut xml::Writer, marks: &Marks, style: Option<&str>) {
    if let Some(style) = style.filter(|_| marks.character_style().is_none()) {
        x.empty("w:rStyle", &[("w:val", style)]);
    }
    write_marks(x, marks);
}

fn write_marks(x: &mut xml::Writer, marks: &Marks) {
    write_script_marks(x, marks, true);
}

fn write_script_marks(x: &mut xml::Writer, marks: &Marks, mirror_script: bool) {
    if let Some(id) = marks.character_style() {
        x.empty("w:rStyle", &[("w:val", style_id(id))]);
    }
    if let Some(font) = marks.font() {
        fonts(x, font);
    }
    toggle(x, "w:b", marks.bold());
    if mirror_script {
        toggle(x, "w:bCs", marks.bold());
    }
    toggle(x, "w:i", marks.italic());
    if mirror_script {
        toggle(x, "w:iCs", marks.italic());
    }
    toggle(x, "w:caps", marks.caps());
    toggle(x, "w:smallCaps", marks.small_caps());
    toggle(x, "w:strike", marks.strike());
    if let Some(color) = marks.color() {
        x.empty("w:color", &[("w:val", color_value(color))]);
    }
    if let Some(points) = marks.size() {
        if mirror_script {
            size(x, points);
        } else {
            x.empty(
                "w:sz",
                &[("w:val", &units(points, HALF_POINTS).max(1).to_string())],
            );
        }
    }
    let named = marks.highlight().and_then(|color| {
        HIGHLIGHTS
            .iter()
            .find(|(_, hex)| hex.eq_ignore_ascii_case(color))
            .map(|(name, _)| *name)
    });
    if let Some(name) = named {
        x.empty("w:highlight", &[("w:val", name)]);
    }
    match marks.underline() {
        Some(true) => {
            let style = match marks.underline_style() {
                Some(UnderlineStyle::Double) => "double",
                Some(UnderlineStyle::Words) => "words",
                None => "single",
            };
            if let Some(color) = marks.underline_color() {
                x.empty("w:u", &[("w:val", style), ("w:color", color_value(color))]);
            } else {
                x.empty("w:u", &[("w:val", style)]);
            }
        }
        Some(false) => x.empty("w:u", &[("w:val", "none")]),
        None => {}
    }
    if let (Some(color), None) = (marks.highlight(), named) {
        x.empty(
            "w:shd",
            &[
                ("w:val", "clear"),
                ("w:color", "auto"),
                ("w:fill", color_value(color)),
            ],
        );
    }
    if let Some(script) = marks.script() {
        let value = match script {
            TextScript::Sub => "subscript",
            TextScript::Super => "superscript",
        };
        x.empty("w:vertAlign", &[("w:val", value)]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::LETTER;
    use crate::ooxml::xml::Element;
    use crate::ooxml::zip::Archive;

    fn paragraph(list: Option<ParagraphList>) -> Paragraph {
        let mut p = Paragraph::new("p".into(), "Normal".into());
        if let Some(list) = list {
            p.props_mut().list = Some(list);
        }
        p
    }

    fn bullet(level: u8, bullet: Option<&str>) -> ParagraphList {
        ParagraphList::Bullet {
            level,
            bullet: bullet.map(str::to_owned),
        }
    }

    fn number(level: u8, format: Option<NumberingFormat>) -> ParagraphList {
        ParagraphList::Number { level, format }
    }

    /// The labels Word shows for paragraphs in these lists: each list counts its own levels,
    /// from its levels' starts, a level starting again after one below it.
    fn word_labels(lists: &Lists) -> Vec<Option<String>> {
        let mut counts = vec![[None::<u64>; LEVELS as usize]; lists.nums.len()];
        lists
            .of
            .iter()
            .map(|at| {
                let (num, level) = (*at)?;
                let level = usize::from(level);
                let (shows, start) = lists.nums[num - 1].levels[level].clone().unwrap();
                let counts = &mut counts[num - 1];
                let n = counts[level].map_or(start, |n| n + 1);
                counts[level] = Some(n);
                counts[level + 1..].fill(None);
                Some(match shows {
                    Shows::Bullet(bullet) => bullet,
                    Shows::Number(format) => label::numbered(n, format),
                })
            })
            .collect()
    }

    #[test]
    fn word_numbers_each_list_paragraph_as_the_document_does() {
        use NumberingFormat as F;
        let sequences: Vec<Vec<Option<ParagraphList>>> = vec![
            vec![
                Some(number(0, None)),
                Some(number(0, None)),
                None,
                Some(number(0, None)),
            ],
            vec![
                Some(number(0, None)),
                Some(number(1, None)),
                Some(number(1, None)),
                Some(number(0, None)),
                Some(number(1, None)),
            ],
            vec![
                Some(number(0, None)),
                Some(bullet(0, None)),
                Some(number(0, None)),
                Some(bullet(1, Some("✓"))),
            ],
            vec![
                Some(number(0, None)),
                Some(number(0, Some(F::LowerParen))),
                Some(number(0, None)),
            ],
            vec![
                Some(bullet(0, None)),
                Some(number(1, None)),
                Some(bullet(0, Some("■"))),
                Some(number(1, None)),
            ],
            vec![
                Some(number(2, None)),
                Some(number(0, None)),
                Some(number(2, Some(F::UpperRoman))),
                None,
                Some(number(2, None)),
            ],
            vec![
                Some(number(1, None)),
                Some(number(0, Some(F::DecimalParens))),
                Some(number(1, None)),
                Some(number(1, None)),
            ],
        ];
        for sequence in sequences {
            let mut paragraphs: Vec<Paragraph> = sequence.into_iter().map(paragraph).collect();
            let lists = Lists::of(&paragraphs);
            label::label(&mut paragraphs);
            let ours: Vec<_> = paragraphs.iter().map(|p| p.props().label.clone()).collect();
            assert_eq!(word_labels(&lists), ours);
        }
    }

    #[test]
    fn list_paragraphs_together_are_one_of_word_s_lists() {
        let in_lists = |lists: Vec<Option<ParagraphList>>| {
            let paragraphs: Vec<Paragraph> = lists.into_iter().map(paragraph).collect();
            Lists::of(&paragraphs).nums.len()
        };
        assert_eq!(
            in_lists(vec![
                Some(number(0, None)),
                Some(number(1, None)),
                Some(number(0, None))
            ]),
            1
        );
        assert_eq!(
            in_lists(vec![
                Some(number(0, None)),
                Some(number(1, None)),
                Some(bullet(1, None))
            ]),
            2,
            "a bullet at a numbered level is in a list of its own"
        );
    }

    fn value(e: Option<&Element>) -> Option<&str> {
        e.and_then(|e| e.attr(W, "val"))
    }

    fn parts(doc: &Doc) -> Vec<(String, Element)> {
        let bytes = write(
            doc,
            "Memo & co",
            &[],
            &[],
            Anchors::default(),
            &crate::Assets::default(),
        );
        let archive = Archive::new(&bytes).unwrap();
        archive
            .names()
            .into_iter()
            .map(|name| {
                let xml = archive.read(name).unwrap().unwrap();
                let root = xml::parse(&xml).unwrap_or_else(|e| panic!("{name}: {e}"));
                (name.to_owned(), root)
            })
            .collect()
    }

    #[test]
    fn a_docx_has_the_parts_word_writes_each_well_formed_and_typed() {
        let mut doc = Doc::default();
        let crate::DocBlock::Paragraph(p) = &mut doc.blocks[0] else {
            unreachable!()
        };
        p.props_mut().list = Some(number(0, None));
        doc.page = LETTER;
        let parts = parts(&doc);
        let names: Vec<&str> = parts.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(
            names,
            [
                "[Content_Types].xml",
                "_rels/.rels",
                "docProps/core.xml",
                "docProps/app.xml",
                "word/document.xml",
                "word/styles.xml",
                "word/numbering.xml",
                "word/settings.xml",
                "word/fontTable.xml",
                "word/_rels/document.xml.rels",
            ]
        );
        // Every part but the relationships has its content type.
        let content_types = &parts[0].1;
        for name in &names[2..9] {
            let part = format!("/{name}");
            let typed = content_types
                .elements()
                .any(|e| e.attr("", "PartName") == Some(part.as_str()));
            assert!(typed, "{name} has no content type");
        }
        // Every part the document's relationships name is there.
        for rel in parts[9].1.elements() {
            let target = format!("word/{}", rel.attr("", "Target").unwrap());
            assert!(names.contains(&target.as_str()), "{target}");
        }
        let title = parts[2]
            .1
            .child("http://purl.org/dc/elements/1.1/", "title")
            .unwrap()
            .text();
        assert_eq!(title, "Memo & co");
        let document = &parts[4].1;
        assert!(document.is(W, "document"));
        let section = document
            .child(W, "body")
            .and_then(|body| body.child(W, "sectPr"))
            .unwrap();
        let size = section.child(W, "pgSz").unwrap();
        assert_eq!(
            (size.attr(W, "w"), size.attr(W, "h")),
            (Some("12240"), Some("15840"))
        );
    }

    #[test]
    fn a_document_without_lists_has_no_numbering() {
        let parts = parts(&Doc::default());
        assert!(!parts.iter().any(|(name, _)| name == "word/numbering.xml"));
    }

    #[test]
    fn its_styles_are_word_s_with_their_ids_and_looks() {
        let parts = parts(&Doc::default());
        let styles = &parts
            .iter()
            .find(|(name, _)| name == "word/styles.xml")
            .unwrap()
            .1;
        let ids: Vec<&str> = styles
            .elements()
            .filter(|e| e.is(W, "style"))
            .filter_map(|e| e.attr(W, "styleId"))
            .collect();
        assert_eq!(
            ids,
            [
                "Normal",
                "NoSpacing",
                "Heading1",
                "Heading2",
                "Heading3",
                "Heading4",
                "Heading5",
                "Heading6",
                "Title",
                "Subtitle",
                "Quote",
                "Header",
                "Footer",
                "Hyperlink",
                "Heading7",
                "Heading8",
                "Heading9",
                "IntenseQuote",
                "ListParagraph",
                "ListBullet",
                "ListNumber",
                "Caption",
                "Emphasis",
                "SubtleEmphasis",
                "IntenseEmphasis",
                "Strong",
                "BookTitle",
                "FootnoteText",
                "TOCHeading",
                "TOC1",
                "TOC2",
                "TOC3",
                "TOC4",
                "TOC5",
                "TOC6",
                "TOC7",
                "TOC8",
                "TOC9",
                "EndnoteText",
                "FootnoteReference",
                "EndnoteReference",
                "DefaultParagraphFont"
            ]
        );
        let heading = styles
            .elements()
            .find(|e| e.attr(W, "styleId") == Some("Heading1"))
            .unwrap();
        assert_eq!(value(heading.child(W, "name")), Some("heading 1"));
        let rpr = heading.child(W, "rPr").unwrap();
        assert_eq!(value(rpr.child(W, "sz")), Some("32"));
        assert_eq!(value(rpr.child(W, "color")), Some("2F5496"));
        let spacing = heading
            .child(W, "pPr")
            .and_then(|p| p.child(W, "spacing"))
            .unwrap();
        assert_eq!(spacing.attr(W, "before"), Some("240"));
        assert_eq!(spacing.attr(W, "line"), Some("259"));
    }
}
