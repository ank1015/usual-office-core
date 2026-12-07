//! What the canvas composes into a frame's render form (CANVAS-EL-009): the token block
//! (CANVAS-TOKEN-008), the font block (CANVAS-MODEL-017) and the component CSS and head tags
//! (CANVAS-COMP-014), handed to the html module as its form context.

use std::collections::BTreeMap;

use crate::doc;
use crate::html::FormContext;
use crate::model::{FontStyle, State};
use crate::reads::{css_families, custom_property_items};

/// The blocks composed into one frame's render form.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Composed {
    /// The token block's CSS, without its `<style>` element.
    pub tokens_css: Option<String>,
    /// The font block's `@font-face` rules, without its `<style>` element.
    pub fonts_css: Option<String>,
    /// The component stylesheets and head tags, as written last in the head.
    pub component_head: Option<String>,
}

impl Composed {
    /// The composed text, for the inline-data rule's held text (CANVAS-AGENT-021).
    pub fn held(&self) -> Vec<String> {
        [&self.tokens_css, &self.fonts_css, &self.component_head]
            .into_iter()
            .flatten()
            .cloned()
            .collect()
    }

    /// The html module's form context for these blocks.
    pub fn context<'a>(
        &'a self,
        asset_urls: Option<&'a BTreeMap<String, String>>,
        runtime: Option<&'a str>,
        font_faces: Option<&'a str>,
    ) -> FormContext<'a> {
        FormContext {
            asset_urls,
            runtime,
            font_faces,
            tokens_css: self.tokens_css.as_deref(),
            fonts_css: self.fonts_css.as_deref(),
            component_head: self.component_head.as_deref(),
            hook: None,
        }
    }
}

fn css_string(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '\n' | '\r' => out.push(' '),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn font_format(mime: &str) -> Option<&'static str> {
    Some(match mime {
        "font/woff2" => "woff2",
        "font/woff" => "woff",
        "font/ttf" | "font/sfnt" => "truetype",
        "font/otf" => "opentype",
        _ => return None,
    })
}

impl State {
    /// The components a frame's instances name, in the order met, by the marker scan (no parse).
    pub fn instance_components(&self, frame: &str) -> Vec<String> {
        let Some(f) = self.frame(frame) else {
            return Vec::new();
        };
        Self::instance_components_of(f.doc.source())
    }

    /// [`State::instance_components`] of a given source.
    fn instance_components_of(source: &str) -> Vec<String> {
        if !crate::trees::has_instances(source) {
            return Vec::new();
        }
        let mut used: Vec<String> = Vec::new();
        for tag in doc::scan_tags(source) {
            if let Some(id) = tag.attr(crate::components::attr::INSTANCE)
                && !used.iter().any(|u| u == id)
            {
                used.push(id.to_owned());
            }
        }
        used
    }

    /// The blocks a frame's render form composes. A frame that is not there composes nothing.
    pub fn composed(&self, frame: &str) -> Composed {
        let Some(f) = self.frame(frame) else {
            return Composed::default();
        };
        self.composed_of(f.doc.source())
    }

    /// [`State::composed`] for a frame holding `source` (its source before a batch, say).
    pub(crate) fn composed_of(&self, source: &str) -> Composed {
        let used = Self::instance_components_of(source);
        let mut order: Vec<String> = Vec::new();
        for id in &used {
            for dep in self.components.closure(id) {
                if !order.contains(&dep) {
                    order.push(dep);
                }
            }
        }
        let mut texts: Vec<&str> = vec![source];
        for id in &order {
            if let Some(def) = self.components.get(id) {
                texts.push(&def.css);
            }
        }
        let tokens = self.tokens.used_by(&texts);
        let tokens_css = (!tokens.is_empty()).then(|| self.tokens.css_for(&tokens));
        let head = crate::components::component_blocks(&self.components, &used);
        Composed {
            tokens_css,
            fonts_css: self.font_block(source),
            component_head: (!head.is_empty()).then_some(head),
        }
    }

    /// `@font-face` rules for each face of each canvas family the source names
    /// (CANVAS-MODEL-017), or `None` when it names none.
    fn font_block(&self, source: &str) -> Option<String> {
        if !self.assets.iter().any(|a| a.font.is_some()) {
            return None;
        }
        let mut named: Vec<String> = Vec::new();
        for css in doc::css_texts(source) {
            // A family named through a variable of any name counts too (`--sans: Brand`);
            // the loop below keeps only the canvas's own families.
            for family in css_families(&css, false)
                .into_iter()
                .chain(custom_property_items(&css))
            {
                let lower = family.to_lowercase();
                if !named.contains(&lower) {
                    named.push(lower);
                }
            }
        }
        let mut css = String::new();
        for family in self.fonts_read() {
            if !named.contains(&family.family.to_lowercase()) {
                continue;
            }
            for face in &family.faces {
                css.push_str("@font-face{font-family:");
                css.push_str(&css_string(&family.family));
                css.push_str(";src:url(asset:");
                css.push_str(&face.asset);
                css.push(')');
                if let Some(format) = font_format(&face.mime) {
                    css.push_str(" format(\"");
                    css.push_str(format);
                    css.push_str("\")");
                }
                css.push_str(";font-weight:");
                css.push_str(&face.weight);
                css.push_str(";font-style:");
                css.push_str(match face.style {
                    FontStyle::Normal => "normal",
                    FontStyle::Italic => "italic",
                });
                if let Some(settings) = &face.variation_settings {
                    css.push_str(";font-variation-settings:");
                    css.push_str(settings);
                }
                css.push_str(";font-display:swap}");
            }
        }
        (!css.is_empty()).then_some(css)
    }
}
