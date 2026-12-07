//! The token block of the render form, the exports, and the reads over frame text
//! (CANVAS-TOKEN-008, -011, -012, -015).

use std::collections::BTreeMap;
use std::fmt::Write as _;

use super::model::{
    Token, TokenKind, Tokens, ends_reference, name_at, referenced_names, var_calls,
};

/// The most `unknown_token` and `hardcoded_token_value` issues one batch returns.
pub const MAX_ISSUES: usize = 10;

/// The custom property names a text names in `var(--name)` or `var(--name,`, each once, in
/// order of first use.
pub fn names_used(text: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for (start, _) in var_calls(text) {
        let name = name_at(text, start);
        if name.len() > 2
            && ends_reference(text, start + name.len())
            && !names.iter().any(|n| n == name)
        {
            names.push(name.to_owned());
        }
    }
    names
}

/// The custom properties a source's own CSS declares (`--name:` in a `<style>` or a `style`
/// attribute), each once (CANVAS-TOKEN-015).
pub fn declared_properties(source: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for css in crate::doc::css_texts(source) {
        let bytes = css.as_bytes();
        let mut at = 0;
        while let Some(p) = css[at..].find("--") {
            let start = at + p;
            let name = name_at(&css, start);
            at = start + name.len().max(2);
            let bounded = start == 0
                || !(bytes[start - 1].is_ascii_alphanumeric()
                    || bytes[start - 1] == b'_'
                    || bytes[start - 1] == b'-');
            let declares = css[at..]
                .trim_start_matches(|c: char| c.is_ascii_whitespace())
                .starts_with(':');
            if name.len() > 2 && bounded && declares && !out.iter().any(|n| n == name) {
                out.push(name.to_owned());
            }
        }
    }
    out
}

/// Does the text name `name` in `var(--name)` or `var(--name,`?
pub fn text_uses(text: &str, name: &str) -> bool {
    var_calls(text).into_iter().any(|(start, _)| {
        let found = name_at(text, start);
        found == name && ends_reference(text, start + found.len())
    })
}

impl Tokens {
    /// The tokens the texts name, then, transitively, every token their values name under every
    /// theme, in listing order (CANVAS-TOKEN-008 step 1). The texts are a frame's source and the
    /// stylesheets and templates of the components it uses.
    pub fn used_by<'a>(&'a self, texts: &[&str]) -> Vec<&'a Token> {
        let mut wanted: Vec<String> = Vec::new();
        for text in texts {
            for name in names_used(text) {
                if !wanted.contains(&name) {
                    wanted.push(name);
                }
            }
        }
        self.closure(wanted)
    }

    fn closure(&self, mut wanted: Vec<String>) -> Vec<&Token> {
        let mut at = 0;
        while at < wanted.len() {
            if let Some(token) = self.named(&wanted[at]) {
                for value in std::iter::once(&token.value).chain(token.themes.values()) {
                    for name in referenced_names(value) {
                        if !wanted.iter().any(|w| w == name) {
                            wanted.push(name.to_owned());
                        }
                    }
                }
            }
            at += 1;
        }
        self.tokens
            .iter()
            .filter(|t| wanted.contains(&t.name))
            .collect()
    }

    /// The CSS of the token block for these tokens: `:root{…}` with their defaults, then for
    /// each theme in display order a rule with every one's value under it. Empty for no tokens.
    pub fn css_for(&self, tokens: &[&Token]) -> String {
        if tokens.is_empty() {
            return String::new();
        }
        let mut css = String::from(":root{");
        declarations(&mut css, tokens, None);
        css.push('}');
        for theme in &self.themes {
            let _ = write!(
                css,
                "\n:root[data-uo-theme=\"{0}\"],[data-uo-theme=\"{0}\"]{{",
                theme.name
            );
            declarations(&mut css, tokens, Some(&theme.id));
            css.push('}');
        }
        css
    }

    /// The `<style data-uo-tokens>` element a frame's render form starts its head with, for the
    /// texts it is made of (see [`Tokens::used_by`]), or `None` when they name no token.
    pub fn token_block(&self, texts: &[&str]) -> Option<String> {
        let used = self.used_by(texts);
        if used.is_empty() {
            return None;
        }
        Some(format!(
            "<style data-uo-tokens>{}</style>",
            crate::components::escape_style_text(&self.css_for(&used))
        ))
    }

    /// `canvas.tokensCss()`: the block's CSS for every token.
    pub fn tokens_css(&self) -> String {
        let all: Vec<&Token> = self.tokens.iter().collect();
        self.css_for(&all)
    }

    /// `canvas.tokensTailwind()`: a Tailwind v4 `@theme { … }`, each token under its kind's
    /// namespace (keeping its own name on a collision), every `var()` naming a token rewritten,
    /// then a `[data-uo-theme="<name>"] { … }` block per theme.
    pub fn tokens_tailwind(&self) -> String {
        if self.tokens.is_empty() {
            return String::new();
        }
        let renamed = self.tailwind_names();
        let rewrite = |value: &str| -> String {
            let mut out = String::new();
            let mut copied = 0;
            for (start, _) in var_calls(value) {
                let name = name_at(value, start);
                if let Some(new) = renamed.get(name)
                    && ends_reference(value, start + name.len())
                {
                    out.push_str(&value[copied..start]);
                    out.push_str(new);
                    copied = start + name.len();
                }
            }
            out.push_str(&value[copied..]);
            out
        };
        let mut text = String::from("@theme {\n");
        for token in &self.tokens {
            let _ = writeln!(
                text,
                "  {}: {};",
                renamed[&token.name],
                rewrite(&token.value)
            );
        }
        text.push('}');
        for theme in &self.themes {
            let _ = write!(text, "\n\n[data-uo-theme=\"{}\"] {{\n", theme.name);
            for token in &self.tokens {
                let value = Tokens::effective_value(token, Some(&theme.id));
                let _ = writeln!(text, "  {}: {};", renamed[&token.name], rewrite(value));
            }
            text.push('}');
        }
        text
    }

    /// Each token's exported name: its kind's namespace, unless that collides with another
    /// token's name or exported name, when it keeps its own.
    fn tailwind_names(&self) -> BTreeMap<String, String> {
        let wanted = |token: &Token| -> String {
            let prefix = token.kind.namespace();
            if token.name.starts_with(prefix) {
                token.name.clone()
            } else {
                format!("{prefix}{}", &token.name[2..])
            }
        };
        let mut counts: BTreeMap<String, usize> = BTreeMap::new();
        for token in &self.tokens {
            *counts.entry(wanted(token)).or_default() += 1;
        }
        self.tokens
            .iter()
            .map(|token| {
                let name = wanted(token);
                let collides =
                    counts[&name] > 1 || (name != token.name && self.named(&name).is_some());
                let exported = if collides { token.name.clone() } else { name };
                (token.name.clone(), exported)
            })
            .collect()
    }

    /// `canvas.tokensMarkdown()`: a `### <Kind label>` section per kind with tokens, each a
    /// table `| Token | Value | <theme…> | Use |`.
    pub fn tokens_markdown(&self) -> String {
        let mut head = String::from("| Token | Value |");
        let mut rule = String::from("| --- | --- |");
        for theme in &self.themes {
            let _ = write!(head, " {} |", theme.name);
            rule.push_str(" --- |");
        }
        head.push_str(" Use |");
        rule.push_str(" --- |");
        let mut sections: Vec<String> = Vec::new();
        for kind in TokenKind::ALL {
            let rows: Vec<&Token> = self.tokens.iter().filter(|t| t.kind == kind).collect();
            if rows.is_empty() {
                continue;
            }
            let mut section = format!("### {}\n\n{head}\n{rule}", kind.label());
            for token in rows {
                let _ = write!(section, "\n| `{}` | `{}` |", token.name, cell(&token.value));
                for theme in &self.themes {
                    match token.themes.get(&theme.id) {
                        Some(value) => {
                            let _ = write!(section, " `{}` |", cell(value));
                        }
                        None => section.push_str(" |"),
                    }
                }
                if token.description.is_empty() {
                    section.push_str(" |");
                } else {
                    let _ = write!(section, " {} |", cell(&token.description));
                }
            }
            sections.push(section);
        }
        sections.join("\n\n")
    }

    /// `canvas.tokensBrief()`: one paragraph telling an agent how to use the tab's tokens.
    pub fn tokens_brief(&self) -> String {
        if self.tokens.is_empty() {
            return String::from(
                "This canvas has no design tokens yet. Before the first frame, make the palette, \
                 fonts, type scale, radii and spacing the design settles on into tokens \
                 (createToken), and write var(--name) in frames, so every frame shares one set of \
                 values.",
            );
        }
        let list: Vec<String> = self
            .tokens
            .iter()
            .map(|t| format!("{} ({}: {})", t.name, t.kind.as_str(), t.value))
            .collect();
        let mut text = format!(
            "Design tokens: {}. Use one by writing var(--name) in CSS, for example \
             background: var({}), never its literal value, so a token change restyles every \
             frame at once. The canvas supplies the values to every frame itself (a <style \
             data-uo-tokens> block in what is rendered): never define that block. ",
            list.join(", "),
            self.tokens[0].name
        );
        if !self.themes.is_empty() {
            let names: Vec<&str> = self.themes.iter().map(|t| t.name.as_str()).collect();
            let _ = write!(
                text,
                "Themes ({}) give tokens other values: put data-uo-theme=\"{}\" on a frame's \
                 <html> (or on one element, for its subtree) to switch it. ",
                names.join(", "),
                names[0]
            );
        }
        text.push_str(
            "Breakpoint tokens describe responsive variants, which on a canvas are separate \
             frames. A value the design needs that no token holds belongs in a new token \
             (createToken), not written into a frame.",
        );
        text
    }

    /// The names a written text uses in `var()` that are no token of the tab and that the text's
    /// own CSS declares nowhere (a `:root { --x: … }` of the page), at most 10, for the issue
    /// `unknown_token` (CANVAS-TOKEN-015).
    pub fn unknown_tokens(&self, text: &str) -> Vec<String> {
        let used: Vec<String> = names_used(text)
            .into_iter()
            .filter(|name| self.named(name).is_none())
            .collect();
        if used.is_empty() {
            return used;
        }
        let declared = declared_properties(text);
        used.into_iter()
            .filter(|name| !declared.contains(name))
            .take(MAX_ISSUES)
            .collect()
    }

    /// The colour tokens whose value a hex colour literal in the text equals (compared in
    /// lowercase), for the issue `hardcoded_token_value` (CANVAS-AGENT-024): `(token id,
    /// literal)`, at most 10, each token once.
    pub fn hardcoded_colours(&self, text: &str) -> Vec<(String, String)> {
        let mut found: Vec<(String, String)> = Vec::new();
        let bytes = text.as_bytes();
        let mut at = 0;
        while at < bytes.len() && found.len() < MAX_ISSUES {
            if bytes[at] != b'#' {
                at += 1;
                continue;
            }
            let start = at + 1;
            let mut end = start;
            while end < bytes.len() && bytes[end].is_ascii_hexdigit() {
                end += 1;
            }
            let bounded = end == bytes.len()
                || !(bytes[end].is_ascii_alphanumeric()
                    || bytes[end] == b'_'
                    || bytes[end] == b'-');
            if bounded && matches!(end - start, 3 | 4 | 6 | 8) {
                let literal = text[at..end].to_ascii_lowercase();
                for token in &self.tokens {
                    if token.kind == TokenKind::Color
                        && token.value.to_ascii_lowercase() == literal
                        && !found.iter().any(|(id, _)| *id == token.id)
                    {
                        found.push((token.id.clone(), text[at..end].to_owned()));
                    }
                }
            }
            at = end.max(start);
        }
        found
    }
}

fn declarations(css: &mut String, tokens: &[&Token], theme: Option<&str>) {
    for (i, token) in tokens.iter().enumerate() {
        if i > 0 {
            css.push(';');
        }
        css.push_str(&token.name);
        css.push(':');
        css.push_str(Tokens::effective_value(token, theme));
    }
}

/// Text fit for a Markdown table cell: `|` escaped, line breaks made spaces.
fn cell(text: &str) -> String {
    text.replace('|', "\\|").replace(['\n', '\r'], " ")
}
