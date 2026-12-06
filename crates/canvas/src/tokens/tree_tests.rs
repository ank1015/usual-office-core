//! Themes and hard-coded values on real frame documents.

#![allow(clippy::format_push_string)]

use super::*;
use crate::components::frame_tests::{attr_of, doc, find_all, page, pass, stamp, view};

fn tab() -> Tokens {
    let mut tokens = Tokens::default();
    for op in [
        serde_json::json!({ "type": "createTheme", "id": "th-dark", "name": "dark" }),
        serde_json::json!({ "type": "createToken", "id": "t-blue", "name": "--blue", "kind": "color", "value": "#2743EE" }),
        serde_json::json!({ "type": "createToken", "id": "t-red", "name": "--red", "kind": "color", "value": "#f00" }),
        serde_json::json!({ "type": "createToken", "id": "t-gap", "name": "--gap", "kind": "spacing", "value": "8px" }),
    ] {
        let op: TokenOp = serde_json::from_value(op).expect("an operation");
        apply(&mut tokens, &op, &stamp()).expect("applies");
    }
    tokens
}

fn resolve(tokens: &Tokens, element: Option<&str>, theme: Option<&str>) -> ThemeWrite {
    let op = TokenOp::SetTheme {
        frame: "f".into(),
        element: element.map(str::to_owned),
        theme: theme.map(str::to_owned),
    };
    let mut copy = tokens.clone();
    apply(&mut copy, &op, &stamp())
        .expect("resolves")
        .set_theme
        .expect("a theme write")
}

#[test]
fn canvas_token_005_set_theme_on_the_frame_and_an_element() {
    let tokens = tab();
    let mut d = page(r#"<div class="card">x</div>"#);
    let html = d.id_of(
        d.tree()
            .elements()
            .find(|&n| d.tree().el(n).name == "html")
            .unwrap(),
    );
    let (set, _) = pass(&mut d, false, |t| {
        set_theme(t, &resolve(&tokens, None, Some("th-dark"))).unwrap()
    });
    assert_eq!(set.element, html);
    assert_eq!(set.before, None);
    assert!(set.changed);
    assert!(
        d.source().contains(r#"<html data-uo-theme="dark">"#),
        "{}",
        d.source()
    );
    assert_eq!(
        view(&mut d, |t| frame_theme(t, &tokens)).as_deref(),
        Some("th-dark")
    );
    // The same again changes nothing; null removes it.
    let (set, applied) = pass(&mut d, false, |t| {
        set_theme(t, &resolve(&tokens, None, Some("th-dark"))).unwrap()
    });
    assert!(!set.changed && !applied.changed);
    let (set, _) = pass(&mut d, false, |t| {
        set_theme(t, &resolve(&tokens, None, None)).unwrap()
    });
    assert_eq!(set.before.as_deref(), Some("dark"));
    assert!(!d.source().contains("data-uo-theme"));
    assert_eq!(view(&mut d, |t| frame_theme(t, &tokens)), None);

    // On one element: its subtree.
    let card = find_all(&d, "class", "card")[0].clone();
    pass(&mut d, false, |t| {
        set_theme(t, &resolve(&tokens, Some(&card), Some("th-dark"))).unwrap()
    });
    assert_eq!(attr_of(&d, &card, THEME_ATTRIBUTE).as_deref(), Some("dark"));
    assert_eq!(view(&mut d, |t| frame_theme(t, &tokens)), None);
    pass(&mut d, false, |t| {
        assert_eq!(
            set_theme(t, &resolve(&tokens, Some("e999"), Some("th-dark")))
                .unwrap_err()
                .code(),
            "not_found"
        );
    });
}

#[test]
fn canvas_token_005_frame_theme_falls_back_to_body_and_ignores_unknown_names() {
    let tokens = tab();
    let mut d = doc(r#"<html><body data-uo-theme="dark"><p>x</p></body></html>"#);
    assert_eq!(
        view(&mut d, |t| frame_theme(t, &tokens)).as_deref(),
        Some("th-dark")
    );
    let mut d = doc(r#"<html data-uo-theme="nope"><body></body></html>"#);
    assert_eq!(view(&mut d, |t| frame_theme(t, &tokens)), None);
}

#[test]
fn canvas_agent_024_hardcoded_token_value() {
    let tokens = tab();
    let found = hardcoded_token_values(
        &tokens,
        &[
            (
                "f1",
                r#"<p style="color:#2743ee">a</p><i style="color:#2743EE"></i>"#,
            ),
            (
                "f2",
                r#"<b style="color:#F00;background:#00f;margin:8px"></b>"#,
            ),
        ],
    );
    let ids: Vec<(&str, &str, &str)> = found
        .iter()
        .map(|h| (h.frame.as_str(), h.token.as_str(), h.literal.as_str()))
        .collect();
    assert_eq!(ids, [("f1", "t-blue", "#2743ee"), ("f2", "t-red", "#F00")]);
    assert!(
        found[0].message.contains("var(--blue)"),
        "{}",
        found[0].message
    );
    assert_eq!(HardcodedValue::CODE, "hardcoded_token_value");

    // At most 10 per batch.
    let mut many = Tokens::default();
    for i in 0..12 {
        let op: TokenOp = serde_json::from_value(serde_json::json!({
            "type": "createToken", "id": format!("c{i}"), "name": format!("--c{i}"),
            "kind": "color", "value": format!("#00000{i:x}")
        }))
        .unwrap();
        apply(&mut many, &op, &stamp()).unwrap();
    }
    let mut text = String::new();
    for i in 0..12 {
        text.push_str(&format!("#00000{i:x} "));
    }
    assert_eq!(hardcoded_token_values(&many, &[("f", &text)]).len(), 10);
}
