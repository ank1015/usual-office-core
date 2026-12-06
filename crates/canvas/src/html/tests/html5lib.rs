//! The html5lib tokenizer and tree-construction tests (CANVAS-EL-002, CANVAS-EL-003), read from
//! `spec/acceptance/fixtures/html5lib/`. Every case runs; the cases this parser answers
//! differently are listed below, each with why, and a listed case that starts passing fails the
//! test as surely as an unlisted one that fails, so the lists only shrink.
//!
//! Tree-construction cases run with the scripting flag on, the parser's only mode: a case
//! marked `#script-off` runs so too, and fails where that matters. The `scripted/` cases need a
//! script engine and are not read. `CANVAS_HTML5LIB_SHOW=1` prints each failing case.

use std::collections::BTreeSet;
use std::fmt::Write;
use std::fs;
use std::path::PathBuf;

use serde_json::{Map, Value, json};

use crate::html::builder::{FragmentContext, parse_document, parse_fragment};
use crate::html::names;
use crate::html::tokenizer::{State, Token, Tokenizer};
use crate::html::tree::{DOCUMENT, Namespace, NodeData, NodeId, Quirks, Tree};

fn fixtures(dir: &str) -> Vec<(String, String)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../spec/acceptance/fixtures/html5lib")
        .join(dir);
    let mut files: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "test" || x == "dat"))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|p| {
            (
                p.file_name().unwrap().to_string_lossy().into_owned(),
                fs::read_to_string(&p).unwrap(),
            )
        })
        .collect()
}

/// Checks the outcome against the list of expected failures: `(passed, total)`.
fn settle(suite: &str, ran: &[(String, bool)], expected: &[&str]) -> (usize, usize) {
    let expected: BTreeSet<&str> = expected.iter().copied().collect();
    let mut wrong = String::new();
    for (id, ok) in ran {
        match (ok, expected.contains(id.as_str())) {
            (false, false) => {
                let _ = writeln!(wrong, "fails, not listed: {id}");
            }
            (true, true) => {
                let _ = writeln!(wrong, "passes, still listed: {id}");
            }
            _ => {}
        }
    }
    let ids: BTreeSet<&str> = ran.iter().map(|(id, _)| id.as_str()).collect();
    for id in &expected {
        if !ids.contains(id) {
            let _ = writeln!(wrong, "listed, not a case: {id}");
        }
    }
    let passed = ran.iter().filter(|(_, ok)| *ok).count();
    assert!(
        wrong.is_empty(),
        "{suite}: {passed}/{} pass\n{wrong}",
        ran.len()
    );
    (passed, ran.len())
}

// ----- the tokenizer -----

/// `\uXXXX` escapes of a `doubleEscaped` test; `None` for a lone surrogate, which a Rust string
/// (the engine's input, CANVAS-EL-004) cannot hold.
fn unescape(s: &str) -> Option<String> {
    let mut out = String::with_capacity(s.len());
    let units: Vec<char> = s.chars().collect();
    let mut i = 0;
    let mut pending: Vec<u16> = Vec::new();
    let flush = |out: &mut String, pending: &mut Vec<u16>| -> Option<()> {
        if !pending.is_empty() {
            out.push_str(&String::from_utf16(pending).ok()?);
            pending.clear();
        }
        Some(())
    };
    while i < units.len() {
        if units[i] == '\\' && units.get(i + 1) == Some(&'u') && i + 6 <= units.len() {
            let hex: String = units[i + 2..i + 6].iter().collect();
            if let Ok(u) = u16::from_str_radix(&hex, 16) {
                pending.push(u);
                i += 6;
                continue;
            }
        }
        flush(&mut out, &mut pending)?;
        out.push(units[i]);
        i += 1;
    }
    flush(&mut out, &mut pending)?;
    Some(out)
}

fn unescape_value(v: &Value) -> Option<Value> {
    Some(match v {
        Value::String(s) => Value::String(unescape(s)?),
        Value::Array(a) => Value::Array(a.iter().map(unescape_value).collect::<Option<_>>()?),
        Value::Object(o) => Value::Object(
            o.iter()
                .map(|(k, v)| Some((unescape(k)?, unescape_value(v)?)))
                .collect::<Option<Map<_, _>>>()?,
        ),
        x => x.clone(),
    })
}

fn tokens(input: &str, state: State, last_start: Option<&str>) -> Vec<Value> {
    let mut t = Tokenizer::new(input);
    t.state = state;
    if let Some(l) = last_start {
        t.set_last_start(l);
    }
    let mut out: Vec<Value> = Vec::new();
    loop {
        let token = t.next_token();
        let v = match token {
            Token::Eof { .. } => break,
            Token::Doctype(d) => {
                json!(["DOCTYPE", d.name, d.public_id, d.system_id, !d.force_quirks])
            }
            Token::StartTag(tag) => {
                let attrs: Map<String, Value> = tag
                    .attrs
                    .iter()
                    .map(|a| (a.name.clone(), Value::String(a.value.clone())))
                    .collect();
                if tag.self_closing {
                    json!(["StartTag", tag.name, attrs, true])
                } else {
                    json!(["StartTag", tag.name, attrs])
                }
            }
            Token::EndTag(tag) => json!(["EndTag", tag.name]),
            Token::Comment { text, .. } => json!(["Comment", text]),
            Token::Chars { text, .. } => {
                if let Some(Value::Array(last)) = out.last_mut()
                    && last[0] == "Character"
                {
                    let joined = format!("{}{text}", last[1].as_str().unwrap_or(""));
                    last[1] = Value::String(joined);
                    continue;
                }
                json!(["Character", text])
            }
        };
        out.push(v);
    }
    out
}

fn state_named(name: &str) -> State {
    match name {
        "Data state" => State::Data,
        "PLAINTEXT state" => State::Plaintext,
        "RCDATA state" => State::Rcdata,
        "RAWTEXT state" => State::Rawtext,
        "Script data state" => State::ScriptData,
        "CDATA section state" => State::CdataSection,
        _ => panic!("unknown state {name}"),
    }
}

/// Tokenizer cases this tokenizer answers differently (`file#index state`).
const TOKENIZER_EXPECTED: &[&str] = &[
    // Processing instructions (`<?target data?>`), a change to the standard these tests
    // follow and Chromium does not ship: `<?` opens a bogus comment, as in the corpus's
    // Chromium dump of 088-bogus.html.
    "test2.test#31 Data state",
    "test2.test#32 Data state",
    "test2.test#33 Data state",
    "test3.test#1158 Data state",
    "test3.test#1159 Data state",
    "test3.test#1160 Data state",
    "test3.test#1161 Data state",
    "test3.test#1162 Data state",
    "test3.test#1163 Data state",
    "test3.test#1164 Data state",
    "test3.test#1165 Data state",
    "test3.test#1166 Data state",
    "test3.test#1167 Data state",
    "test3.test#1168 Data state",
    "test3.test#1169 Data state",
    "test3.test#1170 Data state",
    "test3.test#1171 Data state",
    "test3.test#1172 Data state",
    "test3.test#1173 Data state",
    "test3.test#1174 Data state",
    "test3.test#1175 Data state",
    "test3.test#1176 Data state",
    "test3.test#1177 Data state",
    "test3.test#1178 Data state",
    "test3.test#1179 Data state",
    "test3.test#1180 Data state",
    "test3.test#1181 Data state",
    "test3.test#1182 Data state",
];

#[test]
fn canvas_el_002_html5lib_tokenizer() {
    let mut ran: Vec<(String, bool)> = Vec::new();
    let mut unrepresentable = 0;
    for (file, text) in fixtures("tokenizer") {
        let json: Value = serde_json::from_str(&text).unwrap();
        // `xmlViolationTests` are for a tokenizer coercing to XML, which this one is not.
        let Some(tests) = json["tests"].as_array() else {
            continue;
        };
        for (i, t) in tests.iter().enumerate() {
            let double = t["doubleEscaped"].as_bool() == Some(true);
            let input = t["input"].as_str().unwrap();
            let (input, want) = if double {
                let (Some(i), Some(o)) = (unescape(input), unescape_value(&t["output"])) else {
                    unrepresentable += 1;
                    continue;
                };
                (i, o)
            } else {
                (input.to_string(), t["output"].clone())
            };
            let states: Vec<String> = t["initialStates"].as_array().map_or_else(
                || vec!["Data state".to_string()],
                |a| a.iter().map(|s| s.as_str().unwrap().to_string()).collect(),
            );
            for state in states {
                let got = tokens(&input, state_named(&state), t["lastStartTag"].as_str());
                if Value::Array(got.clone()) != want
                    && std::env::var("CANVAS_HTML5LIB_SHOW").is_ok()
                {
                    eprintln!(
                        "=== {file}#{i} {state} {input:?}\nours {}\nwant {want}",
                        Value::Array(got.clone())
                    );
                }
                ran.push((format!("{file}#{i} {state}"), Value::Array(got) == want));
            }
        }
    }
    let (passed, total) = settle("tokenizer", &ran, TOKENIZER_EXPECTED);
    eprintln!(
        "html5lib tokenizer: {passed}/{total} pass ({unrepresentable} not run: lone surrogates)"
    );
}

// ----- tree construction -----

struct TreeCase {
    data: String,
    fragment: Option<String>,
    script: Option<bool>,
    document: String,
}

fn tree_cases(text: &str) -> Vec<TreeCase> {
    let mut cases = Vec::new();
    let mut section = "";
    let mut data: Vec<&str> = Vec::new();
    let mut fragment = None;
    let mut script = None;
    let mut document: Vec<&str> = Vec::new();
    let mut finish = |data: &mut Vec<&str>,
                      fragment: &mut Option<String>,
                      script: &mut Option<bool>,
                      document: &mut Vec<&str>| {
        while document.last() == Some(&"") {
            document.pop();
        }
        let mut doc = document.join("\n");
        doc.push('\n');
        cases.push(TreeCase {
            data: data.join("\n"),
            fragment: fragment.take(),
            script: script.take(),
            document: doc,
        });
        data.clear();
        document.clear();
    };
    for line in text.split('\n') {
        match line {
            "#data" if section.is_empty() || section == "#document" => {
                if section == "#document" {
                    finish(&mut data, &mut fragment, &mut script, &mut document);
                }
                section = "#data";
                continue;
            }
            "#errors" | "#new-errors" | "#document-fragment" | "#document"
                if section != "#document" =>
            {
                section = line;
                continue;
            }
            "#script-off" if section != "#document" => {
                script = Some(false);
                continue;
            }
            "#script-on" if section != "#document" => {
                script = Some(true);
                continue;
            }
            _ => {}
        }
        match section {
            "#data" => data.push(line),
            "#document-fragment" => fragment = Some(line.to_string()),
            "#document" => document.push(line),
            _ => {}
        }
    }
    if section == "#document" {
        finish(&mut data, &mut fragment, &mut script, &mut document);
    }
    cases
}

/// The html5lib dump: attributes sorted, foreign ones with their namespace's designator.
fn dump_nodes(tree: &Tree, roots: &[NodeId]) -> String {
    let mut out = String::new();
    let mut stack: Vec<(NodeId, usize, bool)> =
        roots.iter().rev().map(|&c| (c, 0, false)).collect();
    // Adjacent text nodes read as one, as in a DOM.
    let mut pending: Option<(String, usize)> = None;
    let flush = |out: &mut String, pending: &mut Option<(String, usize)>| {
        if let Some((text, depth)) = pending.take() {
            let _ = writeln!(out, "| {}\"{text}\"", "  ".repeat(depth));
        }
    };
    while let Some((n, depth, content)) = stack.pop() {
        if let NodeData::Text { text, .. } = &tree.node(n).data
            && !content
        {
            match &mut pending {
                Some((t, d)) if *d == depth => t.push_str(text),
                _ => {
                    flush(&mut out, &mut pending);
                    pending = Some((text.clone(), depth));
                }
            }
            continue;
        }
        flush(&mut out, &mut pending);
        let indent = "  ".repeat(depth);
        if content {
            let _ = writeln!(out, "| {indent}content");
            continue;
        }
        match &tree.node(n).data {
            NodeData::Comment { text, .. } => {
                let _ = writeln!(out, "| {indent}<!-- {text} -->");
            }
            NodeData::Doctype {
                name,
                public_id,
                system_id,
                ..
            } => {
                if public_id.is_empty() && system_id.is_empty() {
                    let _ = writeln!(out, "| {indent}<!DOCTYPE {name}>");
                } else {
                    let _ = writeln!(
                        out,
                        "| {indent}<!DOCTYPE {name} \"{public_id}\" \"{system_id}\">"
                    );
                }
            }
            NodeData::Element(e) => {
                let prefix = match e.ns {
                    Namespace::Html => "",
                    Namespace::Svg => "svg ",
                    Namespace::Mathml => "math ",
                };
                let _ = writeln!(out, "| {indent}<{prefix}{}>", e.name);
                let mut attrs: Vec<(String, &str)> = e
                    .attrs
                    .iter()
                    .map(|a| {
                        let foreign =
                            e.ns != Namespace::Html && names::foreign_attr_prefix(&a.name).0;
                        let name = match (foreign, a.name.split_once(':')) {
                            (true, Some((p, l))) => format!("{p} {l}"),
                            (true, None) => format!("xmlns {}", a.name),
                            _ => a.name.clone(),
                        };
                        (name, a.value.as_str())
                    })
                    .collect();
                attrs.sort();
                for (name, value) in attrs {
                    let _ = writeln!(out, "| {indent}  {name}=\"{value}\"");
                }
                let children = &tree.node(n).children;
                if e.is("template") {
                    for &c in children.iter().rev() {
                        stack.push((c, depth + 2, false));
                    }
                    stack.push((n, depth + 1, true));
                } else {
                    for &c in children.iter().rev() {
                        stack.push((c, depth + 1, false));
                    }
                }
            }
            NodeData::Text { .. } | NodeData::Document => {}
        }
    }
    flush(&mut out, &mut pending);
    out
}

fn tree_of(case: &TreeCase) -> String {
    match &case.fragment {
        None => {
            let t = parse_document(&case.data);
            let roots = t.node(DOCUMENT).children.clone();
            dump_nodes(&t, &roots)
        }
        Some(ctx) => {
            let (ns, name) = match ctx.split_once(' ') {
                Some(("svg", n)) => (Namespace::Svg, n),
                Some(("math", n)) => (Namespace::Mathml, n),
                _ => (Namespace::Html, ctx.as_str()),
            };
            let t = parse_fragment(
                &case.data,
                &FragmentContext {
                    ns,
                    name: name.to_string(),
                    html_integration: false,
                    in_form: false,
                    quirks: Quirks::NoQuirks,
                },
            );
            let roots = t
                .root()
                .map(|r| t.node(r).children.clone())
                .unwrap_or_default();
            dump_nodes(&t, &roots)
        }
    }
}

/// Tree-construction cases this parser answers differently (`file#index`).
const TREE_EXPECTED: &[&str] = &[
    // Scripting off: the parser has the scripting flag on (CANVAS-EL-003), so `noscript` is
    // raw text; these cases give its content as markup.
    "noscript01.dat#0 script-off",
    "noscript01.dat#1 script-off",
    "noscript01.dat#4 script-off",
    "noscript01.dat#5 script-off",
    "noscript01.dat#6 script-off",
    "noscript01.dat#7 script-off",
    "noscript01.dat#8 script-off",
    "noscript01.dat#9 script-off",
    "noscript01.dat#10 script-off",
    "noscript01.dat#11 script-off",
    "noscript01.dat#12 script-off",
    "noscript01.dat#13 script-off",
    "noscript01.dat#14 script-off",
    "noscript01.dat#15 script-off",
    "noscript01.dat#16 script-off",
    "tests16.dat#84 script-off",
    "tests16.dat#86 script-off",
    "tests16.dat#88 script-off",
    "tests16.dat#181 script-off",
    "tests16.dat#183 script-off",
    "tests16.dat#185 script-off",
    "tests18.dat#4 script-off",
    "tests5.dat#16 script-off",
    "webkit02.dat#2 script-off",
    // The selected option is not cloned into `selectedcontent` (CANVAS-EL-004: a DOM step,
    // its copies would have no source).
    "webkit02.dat#44",
    "webkit02.dat#45",
    "webkit02.dat#46",
    "webkit02.dat#47",
];

#[test]
fn canvas_el_003_html5lib_tree_construction() {
    let mut ran: Vec<(String, bool)> = Vec::new();
    for (file, text) in fixtures("tree-construction") {
        for (i, case) in tree_cases(&text).iter().enumerate() {
            let mode = match case.script {
                Some(false) => " script-off",
                Some(true) => " script-on",
                None => "",
            };
            let id = format!("{file}#{i}{mode}");
            let got = tree_of(case);
            if got != case.document && std::env::var("CANVAS_HTML5LIB_SHOW").is_ok() {
                eprintln!(
                    "=== {id} {:?} {:?}\n{}--- ours\n{got}--- want\n{}",
                    case.fragment, case.script, case.data, case.document
                );
            }
            ran.push((id, got == case.document));
        }
    }
    let (passed, total) = settle("tree construction", &ran, TREE_EXPECTED);
    eprintln!("html5lib tree construction: {passed}/{total} pass");
}
