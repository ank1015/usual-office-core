//! Keep the richer Word spelling of a property while its editable projection is unchanged.
//! For example, Word's double underline and coloured underline both appear as underline in the editor.
use super::{W, write_style_element};
use crate::ooxml::xml::{self, Element, Node};
use std::collections::BTreeMap;

fn encoded(node: &Element) -> String {
    let mut xml = xml::Writer::new();
    write_style_element(&mut xml, node, true);
    String::from_utf8(xml.finish()).expect("XML is UTF-8")
}

pub(super) fn capture(original: &Element, projection: &Element) -> BTreeMap<String, [String; 2]> {
    let mut saved = BTreeMap::new();
    for group in ["pPr", "rPr"] {
        let Some(properties) = projection.child(W, group) else {
            continue;
        };
        let Some(source) = original.child(W, group) else {
            continue;
        };
        for property in source.elements().filter(|p| p.ns == W && p.name != "numPr") {
            let canonical_name = if property.is(W, "dstrike") {
                "strike"
            } else {
                &property.name
            };
            let Some(current) = properties.child(W, canonical_name) else {
                continue;
            };
            if current == property {
                continue;
            }
            let mut source = property.clone();
            if property.is(W, "rFonts")
                && let Some(font) = current.attr(W, "ascii")
            {
                // The exported document has its own theme. Keep the resolved Latin family.
                for (script, theme) in [("ascii", "asciiTheme"), ("hAnsi", "hAnsiTheme")] {
                    if source.attr(W, theme).is_some() {
                        source
                            .attributes
                            .retain(|a| a.ns != W || (a.name != theme && a.name != script));
                        source.attributes.push(xml::Attribute {
                            ns: W.into(),
                            name: script.into(),
                            value: font.into(),
                        });
                    }
                }
            }
            let expected = encoded(current);
            let original = encoded(&source);
            if expected != original {
                saved.insert(format!("{group}/{canonical_name}"), [expected, original]);
            }
        }
    }
    saved
}

pub(super) fn restore(style: &mut Element, saved: &BTreeMap<String, [String; 2]>) {
    for node in &mut style.children {
        let Node::Element(group) = node else { continue };
        if !group.is(W, "rPr") && !group.is(W, "pPr") {
            continue;
        }
        for node in &mut group.children {
            let Node::Element(property) = node else {
                continue;
            };
            let Some([expected, original]) =
                saved.get(&format!("{}/{}", group.name, property.name))
            else {
                continue;
            };
            if encoded(property) == *expected
                && let Ok(source) = xml::parse(original.as_bytes())
                && (source.is(W, &property.name)
                    || (property.is(W, "strike") && source.is(W, "dstrike")))
            {
                *property = source;
            }
        }
    }
}
