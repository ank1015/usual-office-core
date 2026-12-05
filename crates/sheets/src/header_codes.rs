//! Excel's header and footer codes, worked out for one printed page: the fields (`&P` the page,
//! `&N` the pages, `&D` the date, `&T` the time, `&F` the file, `&A` the sheet, `&&` an
//! ampersand) and the formatting (`&B` bold, `&I` italic, `&U` underline, `&E` double
//! underline, `&S` strikethrough, `&X` superscript, `&Y` subscript, each turned on and off
//! again; `&"font,style"` the font and its style; `&nn` the size in points; `&Krrggbb` the
//! colour). A section is read into runs of text, each with the formatting it is in.

use serde::{Deserialize, Serialize};

use crate::{HeaderFooterText, PrintFields};

/// A run of a header's or footer's section: its text, and how it is formatted.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HeaderFooterRun {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub strikethrough: bool,
    /// `&U` or `&E`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub underline: Option<RunUnderline>,
    /// `&X` or `&Y`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub script: Option<RunScript>,
    /// `&"font,…"`: the font's name; without one, the page's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub font: Option<String>,
    /// `&nn`: the size in points; without one, the page's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub size: Option<f64>,
    /// `&Krrggbb`: the colour, as `#rrggbb`; without one, the page's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum RunUnderline {
    Single,
    Double,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum RunScript {
    Superscript,
    Subscript,
}

/// Turns a setting on, or off when it is on already: Excel's codes toggle.
fn toggle<T: PartialEq>(now: &mut Option<T>, to: T) {
    *now = if now.as_ref() == Some(&to) {
        None
    } else {
        Some(to)
    };
}

/// A header's or footer's three sections as runs.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct HeaderFooterRuns {
    pub left: Vec<HeaderFooterRun>,
    pub center: Vec<HeaderFooterRun>,
    pub right: Vec<HeaderFooterRun>,
}

impl HeaderFooterRuns {
    /// The sections' text, their formatting left out.
    #[must_use]
    pub fn text(&self) -> HeaderFooterText {
        let join = |runs: &[HeaderFooterRun]| runs.iter().map(|r| r.text.as_str()).collect();
        HeaderFooterText {
            left: join(&self.left),
            center: join(&self.center),
            right: join(&self.right),
        }
    }
}

/// What the codes stand for on one page.
pub(crate) struct Codes<'a> {
    pub page: usize,
    pub pages: usize,
    pub sheet: &'a str,
    pub fields: &'a PrintFields,
}

impl Codes<'_> {
    pub fn runs(&self, text: &HeaderFooterText) -> HeaderFooterRuns {
        HeaderFooterRuns {
            left: self.section(&text.left),
            center: self.section(&text.center),
            right: self.section(&text.right),
        }
    }

    fn section(&self, text: &str) -> Vec<HeaderFooterRun> {
        let mut runs: Vec<HeaderFooterRun> = Vec::new();
        // The formatting the next text is in; its `text` is unused.
        let mut now = HeaderFooterRun::default();
        let push = |runs: &mut Vec<HeaderFooterRun>, now: &HeaderFooterRun, text: &str| {
            if text.is_empty() {
                return;
            }
            match runs.last_mut() {
                Some(last) if same_format(last, now) => last.text.push_str(text),
                _ => runs.push(HeaderFooterRun {
                    text: text.to_string(),
                    ..now.clone()
                }),
            }
        };
        let chars: Vec<char> = text.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            let c = chars[i];
            i += 1;
            if c != '&' {
                push(&mut runs, &now, c.encode_utf8(&mut [0; 4]));
                continue;
            }
            let Some(&code) = chars.get(i) else {
                push(&mut runs, &now, "&");
                break;
            };
            i += 1;
            match code {
                '&' => push(&mut runs, &now, "&"),
                'P' | 'p' => push(&mut runs, &now, &self.page.to_string()),
                'N' | 'n' => push(&mut runs, &now, &self.pages.to_string()),
                'D' | 'd' => push(&mut runs, &now, &self.fields.date),
                'T' | 't' => push(&mut runs, &now, &self.fields.time),
                'F' | 'f' => push(&mut runs, &now, &self.fields.file_name),
                'A' | 'a' => push(&mut runs, &now, self.sheet),
                'B' | 'b' => now.bold = !now.bold,
                'I' | 'i' => now.italic = !now.italic,
                'U' | 'u' => toggle(&mut now.underline, RunUnderline::Single),
                'E' | 'e' => toggle(&mut now.underline, RunUnderline::Double),
                'S' | 's' => now.strikethrough = !now.strikethrough,
                'X' | 'x' => toggle(&mut now.script, RunScript::Superscript),
                'Y' | 'y' => toggle(&mut now.script, RunScript::Subscript),
                '"' => {
                    // `&"font,style"`, to the closing quote; unclosed, the rest is shown.
                    let Some(end) = chars[i..].iter().position(|&c| c == '"') else {
                        let rest: String = chars[i - 2..].iter().collect();
                        push(&mut runs, &now, &rest);
                        break;
                    };
                    let inner: String = chars[i..i + end].iter().collect();
                    i += end + 1;
                    font_and_style(&inner, &mut now);
                }
                '0'..='9' => {
                    // `&nn`: up to three digits, Excel's largest size being 409.
                    let mut digits = code.to_string();
                    while digits.len() < 3 && chars.get(i).is_some_and(char::is_ascii_digit) {
                        digits.push(chars[i]);
                        i += 1;
                    }
                    if let Ok(size) = digits.parse::<u16>()
                        && (1..=409).contains(&size)
                    {
                        now.size = Some(f64::from(size));
                    }
                }
                'K' | 'k' => {
                    let hex: String = chars[i..].iter().take(6).collect();
                    if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
                        now.color = Some(format!("#{}", hex.to_ascii_lowercase()));
                        i += 6;
                    } else {
                        push(&mut runs, &now, "&K");
                    }
                }
                // A picture (`&G`), the file's path (`&Z`) and the sections' own codes have
                // nothing to show here.
                'G' | 'g' | 'Z' | 'z' | 'L' | 'l' | 'C' | 'c' | 'R' | 'r' => {}
                other => {
                    push(&mut runs, &now, "&");
                    push(&mut runs, &now, other.encode_utf8(&mut [0; 4]));
                }
            }
        }
        runs
    }
}

fn same_format(a: &HeaderFooterRun, b: &HeaderFooterRun) -> bool {
    HeaderFooterRun {
        text: String::new(),
        ..a.clone()
    } == HeaderFooterRun {
        text: String::new(),
        ..b.clone()
    }
}

/// `&"font,style"`: `-` keeps the font; the style (Regular, Bold, Italic, Bold Italic) sets bold
/// and italic.
fn font_and_style(inner: &str, now: &mut HeaderFooterRun) {
    let (font, style) = inner.split_once(',').unwrap_or((inner, ""));
    let font = font.trim();
    if !font.is_empty() && font != "-" {
        now.font = Some(font.to_string());
    }
    let style = style.trim().to_ascii_lowercase();
    if style.is_empty() {
        return;
    }
    now.bold = style.contains("bold");
    now.italic = style.contains("italic") || style.contains("oblique");
}
