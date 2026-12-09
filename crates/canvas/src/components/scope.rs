//! Component CSS (CANVAS-COMP-014): which rules a component keeps, how they are scoped to its
//! instances, and the blocks a frame's render form gets for the components it uses.
//!
//! There is no layout engine here: a selector is matched on what it names (tags, classes, ids,
//! attributes), which may keep a rule too many; scoping makes that harmless. `:where()` adds no
//! specificity, so rules keep their order and weight. Adapted from doop
//! `server/componentCss.ts`.

use std::collections::BTreeSet;
use std::fmt::Write as _;

use super::css::{
    AtBlock, AtRule, Compound, Rule, TokenKind, Wanted, compounds, declarations, parse_stylesheet,
    selector_list, split_pseudo_element, tokenize,
};
use super::error::Issue;
use super::markup::{Fragment, escape_attribute};
use super::model::{Components, attr};

/// Properties an element inherits, carried from `html`, `body` and `:root` onto the root.
const INHERITED: [&str; 18] = [
    "color",
    "cursor",
    "direction",
    "font",
    "font-family",
    "font-feature-settings",
    "font-size",
    "font-style",
    "font-variant",
    "font-weight",
    "letter-spacing",
    "line-height",
    "text-align",
    "text-rendering",
    "text-transform",
    "word-spacing",
    "-webkit-font-smoothing",
    "-moz-osx-font-smoothing",
];

/// An element the main sits in: its tag and attributes.
pub type Ancestor = (String, Vec<(String, String)>);

/// A main as CSS sees it.
#[derive(Debug, Clone, Copy)]
pub struct MainCss<'a> {
    /// The main, read as [`read_fragment`](super::read_fragment) reads it.
    pub fragment: &'a Fragment,
    pub root: usize,
    /// The elements it sits in, nearest first (see [`ancestors`](super::ancestors)).
    pub ancestors: &'a [Ancestor],
    /// Attributes instances wear that the main need not: `data-<enum prop>` on the root.
    pub variant_attrs: &'a [String],
}

/// What a component keeps of the CSS it was given.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ComponentCss {
    /// Scoped to its instances: the component's `css`.
    pub css: String,
    /// The same rules unscoped: its `rawCss`, which its main's frame keeps as source.
    pub raw_css: String,
    /// `css_not_kept`, `css_unmatched` and `css_not_read` (CANVAS-COMP-026).
    pub issues: Vec<Issue>,
}

#[derive(Debug, Default)]
struct Names {
    tags: BTreeSet<String>,
    classes: BTreeSet<String>,
    ids: BTreeSet<String>,
    attrs: BTreeSet<String>,
}

impl Names {
    fn add(&mut self, tag: &str, attrs: &[(String, String)]) {
        self.tags.insert(tag.to_ascii_lowercase());
        for (name, value) in attrs {
            if name == attr::ID {
                continue;
            }
            self.attrs.insert(name.to_ascii_lowercase());
            if name == "class" {
                self.classes
                    .extend(value.split_ascii_whitespace().map(str::to_owned));
            }
            if name == "id" {
                self.ids.insert(value.clone());
            }
        }
    }

    /// Does a compound name only what is here?
    fn has(&self, wanted: &Wanted) -> bool {
        wanted.tag.as_ref().is_none_or(|t| self.tags.contains(t))
            && wanted.classes.iter().all(|c| self.classes.contains(c))
            && wanted.ids.iter().all(|i| self.ids.contains(i))
            && wanted.attrs.iter().all(|a| self.attrs.contains(&a.name))
    }

    /// Does a compound name one of these elements in a state it is not in yet
    /// (`.faq-row[open]`, `details[open]`, `.card.is-on`)?
    fn in_state(&self, wanted: &Wanted) -> bool {
        if !wanted.tag.as_ref().is_none_or(|t| self.tags.contains(t))
            || !wanted.ids.iter().all(|i| self.ids.contains(i))
        {
            return false;
        }
        if wanted.classes.is_empty() {
            wanted.tag.is_some() || !wanted.ids.is_empty()
        } else {
            wanted.classes.iter().any(|c| self.classes.contains(c))
        }
    }
}

struct Main<'a> {
    own: Names,
    nested: Names,
    root_tag: String,
    ancestors: &'a [Ancestor],
    inline: String,
}

fn read_main<'a>(main: &MainCss<'a>) -> Main<'a> {
    let f = main.fragment;
    let mut own = Names::default();
    let mut nested = Names::default();
    let mut inline = Vec::new();
    let mut stack = vec![(main.root, false)];
    while let Some((el, inside)) = stack.pop() {
        let inside = inside || (el != main.root && f.attr(el, attr::INSTANCE).is_some());
        let names = if inside { &mut nested } else { &mut own };
        names.add(f.tag(el).unwrap_or_default(), f.attrs(el));
        if let Some(style) = f.attr(el, "style") {
            inline.push(style.to_owned());
        }
        for child in f.element_children(el) {
            stack.push((child, inside));
        }
    }
    for name in main.variant_attrs {
        own.attrs.insert(name.to_ascii_lowercase());
    }
    Main {
        own,
        nested,
        root_tag: f.tag(main.root).unwrap_or_default().to_ascii_lowercase(),
        ancestors: main.ancestors,
        inline: inline.join(";"),
    }
}

fn join(pieces: &[Compound]) -> String {
    let mut out = String::new();
    for (i, piece) in pieces.iter().enumerate() {
        if i > 0 {
            if piece.combinator == " " {
                out.push(' ');
            } else {
                out.push(' ');
                out.push_str(&piece.combinator);
                out.push(' ');
            }
        }
        out.push_str(&piece.text);
    }
    out
}

/// Does the complex selector `pieces` match the ancestor at `at` (its subject there, the rest on
/// that ancestor's ancestors)? Sibling combinators are not checked.
fn meets(pieces: &[Compound], ancestors: &[Ancestor], at: usize) -> bool {
    let Some(last) = pieces.last() else {
        return true;
    };
    let matches = |p: &Compound, i: usize| {
        ancestors
            .get(i)
            .is_some_and(|(tag, attrs)| p.wanted.matches(tag, attrs))
    };
    if !matches(last, at) {
        return false;
    }
    // (index of the piece matched, ancestor it matched)
    let mut stack = vec![(pieces.len() - 1, at)];
    while let Some((piece, anc)) = stack.pop() {
        if piece == 0 {
            return true;
        }
        let joiner = pieces[piece].combinator.as_str();
        let before = &pieces[piece - 1];
        match joiner {
            "+" | "~" => return true,
            ">" => {
                if matches(before, anc + 1) {
                    stack.push((piece - 1, anc + 1));
                }
            }
            _ => {
                for next in (anc + 1..ancestors.len()).rev() {
                    if matches(before, next) {
                        stack.push((piece - 1, next));
                    }
                }
            }
        }
    }
    false
}

/// A compound without its `data-uo-theme` conditions; `html`, `body` and `:root` are kept bare
/// (the document is always there, its classes are a theme too).
fn without_theme(compound: &str) -> String {
    let tokens = tokenize(compound);
    let mut out = String::new();
    let mut i = 0;
    while i < tokens.len() {
        let token = &tokens[i];
        if token.kind == TokenKind::OpenSquare {
            let close = tokens[i..]
                .iter()
                .position(|t| t.kind == TokenKind::CloseSquare)
                .map_or(tokens.len() - 1, |p| i + p);
            let name = tokens[i + 1..close]
                .iter()
                .find(|t| t.kind != TokenKind::Whitespace);
            if name.is_some_and(|n| n.value.eq_ignore_ascii_case("data-uo-theme")) {
                i = close + 1;
                continue;
            }
        }
        out.push_str(&compound[token.start..token.end]);
        i += 1;
    }
    let lower = out.to_ascii_lowercase();
    for root in [":root", "html", "body"] {
        if lower.starts_with(root)
            && !lower[root.len()..].starts_with(|c: char| c.is_ascii_alphanumeric() || c == '-')
        {
            return out[..root.len()].to_owned();
        }
    }
    if out.trim().is_empty() {
        "*".into()
    } else {
        out
    }
}

/// The compounds before `first` name what the main sits in: `Some("")` when its ancestors
/// meet them, `Some(theme)` when only a theme condition fails (kept as the rule's condition),
/// `None` when they do not (the rule is someone else's).
fn kept_ancestors(pieces: &[Compound], first: usize, ancestors: &[Ancestor]) -> Option<String> {
    if first == 0 {
        return Some(String::new());
    }
    let joiner = pieces[first].combinator.as_str();
    if joiner == "+" || joiner == "~" {
        return Some(String::new());
    }
    let candidates = if joiner == ">" {
        ancestors.len().min(1)
    } else {
        ancestors.len()
    };
    let named = &pieces[..first];
    let meet = |named: &[Compound]| (0..candidates).any(|at| meets(named, ancestors, at));
    if meet(named) {
        return Some(String::new());
    }
    let themeless: Vec<Compound> = named
        .iter()
        .map(|p| {
            let text = without_theme(&p.text);
            Compound {
                wanted: compounds(&text)
                    .into_iter()
                    .next()
                    .map(|c| c.wanted)
                    .unwrap_or_default(),
                text,
                combinator: p.combinator.clone(),
            }
        })
        .collect();
    let themes: Vec<usize> = (0..named.len())
        .filter(|&i| named[i].text != themeless[i].text)
        .collect();
    if themes.is_empty() || !meet(&themeless) {
        return None;
    }
    let mut out = String::new();
    for (index, &at) in themes.iter().enumerate() {
        if index > 0 {
            let joiner = if themes[index - 1] + 1 == at {
                named[at].combinator.as_str()
            } else {
                " "
            };
            if joiner == " " {
                out.push(' ');
            } else {
                out.push(' ');
                out.push_str(joiner);
                out.push(' ');
            }
        }
        out.push_str(&named[at].text);
    }
    Some(out)
}

/// The selector as far as it concerns the main, and a theme condition to keep before it; `None`
/// when its subject is not in the main. A subject inside a nested component counts only when
/// the selector reaches it from one of the main's own elements (`.plan .btn`).
fn relevant(selector: &str, main: &Main<'_>) -> Option<(String, String)> {
    let pieces = compounds(selector);
    if pieces.is_empty() {
        return None;
    }
    let own = |i: usize| main.own.has(&pieces[i].wanted);
    let in_state = |i: usize| main.own.in_state(&pieces[i].wanted);
    let nested = |i: usize| main.nested.has(&pieces[i].wanted);
    let mut first = pieces.len() - 1;
    if !own(first) && !in_state(first) {
        if !nested(first) {
            return None;
        }
        while first > 0 && !own(first - 1) && nested(first - 1) {
            first -= 1;
        }
        if first == 0 || !own(first - 1) {
            return None;
        }
    }
    while first > 0 && own(first - 1) {
        first -= 1;
    }
    let mut prefix = kept_ancestors(&pieces, first, main.ancestors);
    while prefix.is_none() && first > 0 && in_state(first - 1) {
        first -= 1;
        while first > 0 && own(first - 1) {
            first -= 1;
        }
        prefix = kept_ancestors(&pieces, first, main.ancestors);
    }
    let prefix = prefix?;
    let mut kept = pieces[first..].to_vec();
    if let Some(head) = kept.first_mut() {
        head.combinator.clear();
    }
    Some((join(&kept), prefix))
}

/// Is a selector about this component: a class or id of the main's own elements, or the root's
/// tag in an attribute state?
fn anchored(selector: &str, main: &Main<'_>) -> bool {
    compounds(selector).iter().any(|c| {
        let w = &c.wanted;
        w.classes.iter().any(|n| main.own.classes.contains(n))
            || w.ids.iter().any(|n| main.own.ids.contains(n))
            || (w.tag.as_deref() == Some(main.root_tag.as_str())
                && !w.attrs.is_empty()
                && w.classes.is_empty())
    })
}

fn is_document_selector(selector: &str) -> bool {
    let s = selector.trim();
    [":root", "html", "body"]
        .iter()
        .any(|d| s.eq_ignore_ascii_case(d))
}

/// `[data-uo-instance="<id>"]`.
pub fn scope_of(component: &str) -> String {
    format!("[{}=\"{}\"]", attr::INSTANCE, escape_attribute(component))
}

/// A matched selector scoped on its subject: `<selector>:where(S, S *)`, a pseudo-element kept
/// last, the theme condition `prefix` before it.
///
/// spec: "`<selector>:where([data-uo-instance="<id>"])` on its subject" is read as the subject
/// being an instance root or inside one, as the anchored form says, since a subject below the
/// root carries no marker.
pub fn scope_matched(selector: &str, prefix: &str, scope: &str) -> String {
    let (base, pseudo) = split_pseudo_element(selector);
    let base = if base.is_empty() { "*" } else { base };
    let before = if prefix.is_empty() {
        String::new()
    } else {
        format!("{prefix} ")
    };
    format!("{before}{base}:where({scope}, {scope} *){pseudo}")
}

/// An anchored selector that matches nothing yet: `:is(<selector>):where(S, S *)`.
pub fn scope_anchored(selector: &str, scope: &str) -> String {
    let (base, pseudo) = split_pseudo_element(selector);
    let base = if base.is_empty() { "*" } else { base };
    format!(":is({base}):where({scope}, {scope} *){pseudo}")
}

/// One step through a sheet's rules, in order.
enum Step<'a> {
    Open(&'a AtRule),
    Style(&'a str, &'a str),
    Other(&'a AtRule),
    Close,
}

fn steps(rules: &[Rule]) -> Vec<Step<'_>> {
    let mut out = Vec::new();
    // (rules, next index)
    let mut stack: Vec<(&[Rule], usize)> = vec![(rules, 0)];
    while let Some((list, at)) = stack.pop() {
        let Some(rule) = list.get(at) else {
            if !stack.is_empty() {
                out.push(Step::Close);
            }
            continue;
        };
        stack.push((list, at + 1));
        match rule {
            Rule::Style { selector, body } => out.push(Step::Style(selector, body)),
            Rule::At(at_rule) => match &at_rule.block {
                Some(AtBlock::Rules(inner)) => {
                    out.push(Step::Open(at_rule));
                    stack.push((inner, 0));
                }
                _ => out.push(Step::Other(at_rule)),
            },
        }
    }
    out
}

/// Style rules kept from one sheet, scoped and raw, groups kept around them.
struct Kept {
    scoped: Vec<String>,
    raw: Vec<String>,
    /// Declarations of kept rules, for the names they use.
    used: Vec<String>,
}

fn keep_rules(
    rules: &[Rule],
    main: &Main<'_>,
    scope: &str,
    trusted: bool,
    issues: &mut Vec<Issue>,
) -> Kept {
    // One open group per level: (prelude, scoped rules, raw rules).
    let mut levels: Vec<(String, Vec<String>, Vec<String>)> =
        vec![(String::new(), Vec::new(), Vec::new())];
    let mut used = Vec::new();
    for step in steps(rules) {
        match step {
            Step::Open(at) => levels.push((at.prelude.clone(), Vec::new(), Vec::new())),
            Step::Close => {
                if levels.len() > 1
                    && let Some((prelude, scoped, raw)) = levels.pop()
                    && let Some(parent) = levels.last_mut()
                    && !scoped.is_empty()
                {
                    parent
                        .1
                        .push(format!("{prelude} {{\n{}\n}}", scoped.join("\n")));
                    parent
                        .2
                        .push(format!("{prelude} {{\n{}\n}}", raw.join("\n")));
                }
            }
            Step::Other(_) => {}
            Step::Style(selector, body) => {
                let mut scoped = Vec::new();
                let mut raw = Vec::new();
                for one in selector_list(selector) {
                    if is_document_selector(&one) {
                        continue;
                    }
                    if let Some((kept, prefix)) = relevant(&one, main) {
                        scoped.push(scope_matched(&kept, &prefix, scope));
                        raw.push(if prefix.is_empty() {
                            kept
                        } else {
                            format!("{prefix} {kept}")
                        });
                    } else if trusted && anchored(&one, main) {
                        issues.push(Issue::new(
                            "css_unmatched",
                            format!(
                                "{one} matches nothing in the main as it stands; it was kept for \
                                 a state or an element added later. Check it is not a typo"
                            ),
                        ));
                        scoped.push(scope_anchored(&one, scope));
                        raw.push(one.clone());
                    } else if trusted {
                        issues.push(Issue::new(
                            "css_not_kept",
                            format!(
                                "{one} names nothing of this component (no class or id of its \
                                 elements), so it was left out; write it with one of its classes"
                            ),
                        ));
                    }
                }
                if !scoped.is_empty() {
                    used.push(body.to_owned());
                    let level = levels.last_mut().expect("the sheet level");
                    level.1.push(format!("{} {{{body}}}", scoped.join(", ")));
                    level.2.push(format!("{} {{{body}}}", raw.join(", ")));
                }
            }
        }
    }
    let (_, scoped, raw) = levels.swap_remove(0);
    Kept { scoped, raw, used }
}

fn unique(list: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for item in list {
        if !out.contains(&item) {
            out.push(item);
        }
    }
    out
}

/// Every `var(--name)` a text names.
fn vars_in(text: &str) -> Vec<String> {
    let tokens = tokenize(text);
    let mut out = Vec::new();
    for (i, token) in tokens.iter().enumerate() {
        if token.kind == TokenKind::Function
            && token.value.eq_ignore_ascii_case("var")
            && let Some(name) = tokens[i + 1..]
                .iter()
                .find(|t| t.kind != TokenKind::Whitespace)
            && name.kind == TokenKind::Ident
            && name.value.starts_with("--")
        {
            out.push(name.value.clone());
        }
    }
    out
}

/// The font families `font` and `font-family` declarations name, lower case.
fn fonts_in(bodies: &[String]) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    for body in bodies {
        for d in declarations(body) {
            let name = d.name.to_ascii_lowercase();
            if name == "font-family" || name == "font" {
                for family in d.value.split(',') {
                    let family = family.trim().trim_matches(['"', '\'']).trim();
                    // `font: 12px Inter` names Inter last.
                    let family = if name == "font" {
                        family.rsplit(' ').next().unwrap_or(family)
                    } else {
                        family
                    };
                    out.insert(family.to_ascii_lowercase());
                }
            }
        }
    }
    out
}

/// The animation names declarations use.
fn animations_in(bodies: &[String]) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    for body in bodies {
        for d in declarations(body) {
            if d.name.eq_ignore_ascii_case("animation")
                || d.name.eq_ignore_ascii_case("animation-name")
            {
                for token in tokenize(&d.value) {
                    if matches!(token.kind, TokenKind::Ident | TokenKind::String { .. }) {
                        out.insert(token.value);
                    }
                }
            }
        }
    }
    out
}

/// What a component keeps of `page` (its frame's own stylesheets, when it is created from an
/// element; empty otherwise) and of `own` (the CSS written for it), scoped to `component`'s
/// instances (CANVAS-COMP-014).
///
/// From `page`, a rule is taken when one of its selectors matches the main; from `own`, also
/// when it is anchored to the component, with `css_unmatched`, and else it is left out with
/// `css_not_kept`. `own` that does not read is reported with `css_not_read`. `@charset`,
/// `@import` and `@layer` statements come first; `@keyframes` and `@font-face` stay unscoped
/// (from the page, only those the kept rules use); then the custom properties and inherited
/// declarations the main takes from `html`, `body` and `:root` on the root; then the rules in
/// order, `@media`, `@supports`, `@container` and `@layer` blocks around them.
#[allow(clippy::too_many_lines)] // read, keep, then write in order
pub fn component_css(component: &str, main: &MainCss<'_>, page: &str, own: &str) -> ComponentCss {
    let scope = scope_of(component);
    let m = read_main(main);
    let page_sheet = parse_stylesheet(page);
    let own_sheet = parse_stylesheet(own);
    let mut issues = Vec::new();
    if let Some(excerpt) = own_sheet.unread_excerpt() {
        issues.push(Issue::new(
            "css_not_read",
            format!("the CSS stops reading as a stylesheet here, and what follows may be lost: {excerpt}"),
        ));
    }
    let page_kept = keep_rules(&page_sheet.rules, &m, &scope, false, &mut Vec::new());
    let own_kept = keep_rules(&own_sheet.rules, &m, &scope, true, &mut issues);
    let mut scoped_rules = unique([page_kept.scoped, own_kept.scoped].concat());
    let mut raw_rules = unique([page_kept.raw, own_kept.raw].concat());
    let used: Vec<String> = [page_kept.used, own_kept.used].concat();

    // Custom properties and inherited declarations from the document's rules.
    let mut custom: Vec<(String, String)> = Vec::new();
    let mut inherited: Vec<String> = Vec::new();
    for sheet in [&page_sheet, &own_sheet] {
        for step in steps(&sheet.rules) {
            let Step::Style(selector, body) = step else {
                continue;
            };
            if !selector_list(selector)
                .iter()
                .any(|s| is_document_selector(s))
            {
                continue;
            }
            for d in declarations(body) {
                if d.name.starts_with("--") {
                    custom.retain(|(n, _)| *n != d.name);
                    custom.push((d.name, d.value));
                } else if INHERITED.contains(&d.name.to_ascii_lowercase().as_str()) {
                    let line = format!("{}: {}", d.name, d.value);
                    if !inherited.contains(&line) {
                        inherited.push(line);
                    }
                }
            }
        }
    }
    let mut wanted: Vec<String> = Vec::new();
    let mut queue: Vec<String> = vars_in(&format!(
        "{} {} {}",
        used.join(";"),
        inherited.join(";"),
        m.inline
    ));
    while let Some(name) = queue.pop() {
        if wanted.contains(&name) {
            continue;
        }
        if let Some((_, value)) = custom.iter().find(|(n, _)| *n == name) {
            queue.extend(vars_in(value));
        }
        wanted.push(name);
    }
    let mut root_decls: Vec<String> = custom
        .iter()
        .filter(|(n, _)| wanted.contains(n))
        .map(|(n, v)| format!("{n}: {v}"))
        .collect();
    root_decls.extend(inherited.iter().cloned());

    // At-rules that are no groups.
    let mut with_root = used.clone();
    with_root.push(root_decls.join(";"));
    with_root.push(m.inline.clone());
    let fonts = fonts_in(&with_root);
    let animations = animations_in(&with_root);
    let mut statements: Vec<String> = Vec::new();
    let mut atomics: Vec<String> = Vec::new();
    for (sheet, trusted) in [(&page_sheet, false), (&own_sheet, true)] {
        for step in steps(&sheet.rules) {
            let Step::Other(at) = step else { continue };
            let bare = at.name.rsplit('-').next().unwrap_or(&at.name).to_owned();
            let text = at.text("");
            let keep = match at.name.as_str() {
                "charset" | "import" | "layer" | "namespace" => {
                    if !statements.contains(&text) {
                        statements.push(text);
                    }
                    continue;
                }
                _ if bare == "keyframes" => {
                    let name = at.prelude.split_whitespace().nth(1).unwrap_or_default();
                    let name = name.trim_matches(['"', '\'']);
                    trusted || animations.contains(name)
                }
                "font-face" => {
                    let body = match &at.block {
                        Some(AtBlock::Text(body)) => body.as_str(),
                        _ => "",
                    };
                    let family = fonts_in(&[body.to_owned()]);
                    trusted || family.iter().any(|f| fonts.contains(f))
                }
                // Rules that style no element: kept as written.
                name if SAFE_AT_RULES.contains(&name) => trusted,
                // Anything else could reach elements outside the component (`@scope (body)`,
                // `@starting-style`, `@page`, rules the reader does not know): left out.
                name => {
                    if trusted {
                        issues.push(Issue::new(
                            "css_not_kept",
                            format!(
                                "@{name} was not kept: only @media, @supports, @container and \
                                 @layer blocks of rules (scoped to the component), and @keyframes, \
                                 @font-face, @property, @counter-style, @font-feature-values and \
                                 @font-palette-values are; write its rules without it"
                            ),
                        ));
                    }
                    false
                }
            };
            if keep && !atomics.contains(&text) {
                atomics.push(text);
            }
        }
    }
    let charset_first = |list: &mut Vec<String>| {
        crate::de::sort_by_key(list, |s| !s.to_ascii_lowercase().starts_with("@charset"));
    };
    charset_first(&mut statements);
    let mut css = statements.clone();
    css.extend(atomics.iter().cloned());
    let mut raw = statements;
    raw.extend(atomics);
    if !root_decls.is_empty() {
        let decls = root_decls.join("; ");
        css.push(format!(":where({scope}) {{{decls}}}"));
        raw.push(format!(":root {{{decls}}}"));
    }
    css.append(&mut scoped_rules);
    raw.append(&mut raw_rules);
    ComponentCss {
        css: css.join("\n"),
        raw_css: raw.join("\n"),
        issues: issues.into_iter().map(|i| i.about(component)).collect(),
    }
}

/// At-rules besides `@keyframes` and `@font-face` that style no element, kept unscoped.
const SAFE_AT_RULES: [&str; 4] = [
    "property",
    "counter-style",
    "font-feature-values",
    "font-palette-values",
];

/// Style elements a frame's own CSS is not in: blocks the canvas composes or keeps itself.
const MANAGED_STYLES: [&str; 5] = [
    "data-uo-component-css",
    attr::DETACHED_CSS,
    "data-uo-tokens",
    "data-uo-fonts",
    attr::COMPONENT_SOURCE,
];

/// A frame document's own stylesheets, in document order (no component's source block, no
/// block the canvas composes).
pub fn frame_stylesheets(document: &Fragment) -> String {
    let mut out = Vec::new();
    for &root in &document.roots {
        for el in document.descendants(root) {
            if document.tag(el) != Some("style")
                || document
                    .attrs(el)
                    .iter()
                    .any(|(n, _)| MANAGED_STYLES.contains(&n.as_str()))
            {
                continue;
            }
            out.push(document.inner_html(el));
        }
    }
    out.join("\n")
}

/// The stylesheet links and framework scripts in a frame's head that a main relies on: they
/// become the component's `head` (CANVAS-COMP-014). Tags another component brought are not.
pub fn frame_head_tags(head: &Fragment) -> Vec<String> {
    let mut out = Vec::new();
    for &root in &head.roots {
        for el in head.descendants(root) {
            if head.attr(el, "data-uo-component-head").is_some() {
                continue;
            }
            let tag = head.tag(el).unwrap_or_default();
            let stylesheet = tag == "link"
                && head
                    .attr(el, "rel")
                    .is_some_and(|r| r.eq_ignore_ascii_case("stylesheet"))
                && head.attr(el, "href").is_some();
            let framework = tag == "script"
                && head
                    .attr(el, "src")
                    .is_some_and(|s| s.to_ascii_lowercase().contains("tailwindcss"));
            if stylesheet || framework {
                let mut copy = Fragment::default();
                let c = copy.copy_from(head, el, None);
                copy.set_attr(c, attr::ID, None);
                out.push(copy.html());
            }
        }
    }
    out
}

/// The blocks a frame's render form ends its head with for the components its instances use
/// (`used`, in the order met): each with every component it is built from, dependencies first,
/// deleted ones included, as `<style data-uo-component-css="<id>">` and its `head` tags marked
/// `data-uo-component-head="<id>"` (CANVAS-COMP-014).
pub fn component_blocks(components: &Components, used: &[String]) -> String {
    let mut order: Vec<String> = Vec::new();
    for id in used {
        for dep in components.closure(id) {
            if !order.contains(&dep) {
                order.push(dep);
            }
        }
    }
    let mut out = String::new();
    for id in order {
        let Some(def) = components.get(&id) else {
            continue;
        };
        let mark = escape_attribute(&def.id);
        if !def.css.trim().is_empty() {
            let _ = write!(
                out,
                "<style data-uo-component-css=\"{mark}\">{}</style>",
                super::markup::escape_style_text(&def.css)
            );
        }
        for tag in &def.head {
            let name_end = tag
                .char_indices()
                .skip(1)
                .find(|&(_, c)| !(c.is_ascii_alphanumeric() || c == '-'))
                .map_or(tag.len(), |(i, _)| i);
            if tag.starts_with('<') && name_end > 1 {
                out.push_str(&tag[..name_end]);
                let _ = write!(out, " data-uo-component-head=\"{mark}\"");
                out.push_str(&tag[name_end..]);
            }
        }
    }
    out
}
