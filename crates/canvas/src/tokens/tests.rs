use serde_json::json;

use super::*;

fn stamp() -> Stamp {
    Stamp {
        by: "Ana".into(),
        at: 1000.0,
    }
}

fn op(value: serde_json::Value) -> TokenOp {
    serde_json::from_value(value).expect("operation")
}

/// Applies an operation, checks that its reverse restores the state exactly, then applies it
/// again and returns what it did.
fn run(state: &mut Tokens, value: serde_json::Value) -> Applied {
    let operation = op(value);
    let before = state.clone();
    let applied = apply(state, &operation, &stamp()).expect("applies");
    let after = state.clone();
    let mut undo = state.clone();
    for reverse in &applied.reverse {
        let back = serde_json::to_value(reverse).unwrap();
        apply(&mut undo, &op(back), &stamp()).expect("reverse applies");
    }
    assert_eq!(
        undo, before,
        "the reverse of {operation:?} restores the state"
    );
    *state = after;
    applied
}

fn refused(state: &mut Tokens, value: serde_json::Value) -> Error {
    let before = state.clone();
    let error = apply(state, &op(value), &stamp()).expect_err("refused");
    assert_eq!(*state, before, "a refused operation changes nothing");
    error
}

fn color(state: &mut Tokens, id: &str, name: &str, value: &str) {
    run(
        state,
        json!({ "type": "createToken", "id": id, "name": name, "kind": "color", "value": value }),
    );
}

fn theme(state: &mut Tokens, id: &str, name: &str) {
    run(
        state,
        json!({ "type": "createTheme", "id": id, "name": name }),
    );
}

#[test]
fn canvas_token_001_names_are_normalized() {
    let mut state = Tokens::default();
    color(&mut state, "t1", "color primary", "#2743ee");
    assert_eq!(state.token("t1").unwrap().name, "--color-primary");
    assert_eq!(normalize_name("  a   b "), "--a-b");
    assert_eq!(normalize_name("-x"), "--x");
}

#[test]
fn canvas_token_001_duplicate_names_are_refused_naming_the_holder() {
    let mut state = Tokens::default();
    color(&mut state, "t1", "color primary", "#2743ee");
    let error = refused(
        &mut state,
        json!({ "type": "createToken", "id": "t2", "name": "--color-primary", "kind": "color", "value": "red" }),
    );
    assert_eq!(error.code(), "invalid_value");
    assert!(error.message().contains("t1"));
}

#[test]
fn canvas_token_001_at_most_500_tokens() {
    let mut state = Tokens::default();
    for i in 0..500 {
        apply(
            &mut state,
            &op(json!({ "type": "createToken", "id": format!("t{i}"), "name": format!("--s-{i}"), "kind": "spacing", "value": "1px" })),
            &stamp(),
        )
        .unwrap();
    }
    let error = refused(
        &mut state,
        json!({ "type": "createToken", "id": "t500", "name": "--s-500", "kind": "spacing", "value": "1px" }),
    );
    assert_eq!(error.code(), "too_large");
}

#[test]
fn canvas_token_001_listed_by_kind_then_order_then_name() {
    let mut state = Tokens::default();
    run(
        &mut state,
        json!({ "type": "createToken", "id": "s", "name": "--gap", "kind": "spacing", "value": "4px" }),
    );
    color(&mut state, "b", "--b", "blue");
    color(&mut state, "a", "--a", "red");
    run(
        &mut state,
        json!({ "type": "createToken", "id": "c", "name": "--c", "kind": "color", "value": "green", "order": 0 }),
    );
    let names: Vec<&str> = state
        .list(None, None)
        .iter()
        .map(|t| t.name.as_str())
        .collect();
    assert_eq!(names, ["--c", "--b", "--a", "--gap"]);
    let orders: Vec<u32> = state.tokens.iter().map(|t| t.order).collect();
    assert_eq!(orders, [0, 1, 2, 0]);
}

#[test]
fn canvas_token_002_next_token_name() {
    let mut state = Tokens::default();
    run(
        &mut state,
        json!({ "type": "createToken", "id": "r", "name": "--radius-1", "kind": "radius", "value": "8px" }),
    );
    assert_eq!(state.next_token_name(TokenKind::Radius), "--radius-2");
    assert_eq!(
        state.next_token_name(TokenKind::LineHeight),
        "--line-height-1"
    );
    assert_eq!(TokenKind::Radius.new_value(), "8px");
}

#[test]
fn canvas_token_003_values_are_checked() {
    let mut state = Tokens::default();
    let error = refused(
        &mut state,
        json!({ "type": "createToken", "id": "t", "name": "--x", "kind": "color", "value": "red; color: blue" }),
    );
    assert_eq!(error.code(), "invalid_value");
    for bad in ["", "a{", "a}", "<b>", "a\\b", "a\nb", &"x".repeat(513)] {
        assert_eq!(normalize_value(bad), None, "{bad:?}");
    }
    // Review regression: a value that would not close inside the token block.
    for bad in [
        "\"Inter",
        "'a",
        "calc(1px",
        "a)",
        "[a",
        "1px /* x */",
        "url(a",
        "f(a]",
    ] {
        assert_eq!(normalize_value(bad), None, "{bad:?}");
    }
    for good in [
        "\"Inter\", sans-serif",
        "calc(100% - (2 * 8px))",
        "url(\"a(b).png\")",
        "'/*'",
        "1px / 2px",
    ] {
        assert_eq!(normalize_value(good).as_deref(), Some(good), "{good:?}");
    }
    assert_eq!(
        refused(
            &mut state,
            json!({ "type": "createToken", "id": "q", "name": "--q", "kind": "fontFamily", "value": "\"Inter" }),
        )
        .code(),
        "invalid_value"
    );
    run(
        &mut state,
        json!({ "type": "createToken", "id": "o", "name": "--o", "kind": "opacity", "value": 0.5 }),
    );
    run(
        &mut state,
        json!({ "type": "createToken", "id": "w", "name": "--w", "kind": "fontWeight", "value": 400 }),
    );
    assert_eq!(state.token("o").unwrap().value, "0.5");
    assert_eq!(state.token("w").unwrap().value, "400");
}

#[test]
fn canvas_token_003_alias_loops_are_refused() {
    let mut state = Tokens::default();
    color(&mut state, "b", "--b", "red");
    color(&mut state, "a", "--a", "var(--b)");
    let error = refused(
        &mut state,
        json!({ "type": "setToken", "token": "b", "value": "var(--a)" }),
    );
    assert_eq!(error.code(), "alias_loop");
    let error = refused(
        &mut state,
        json!({ "type": "createToken", "id": "c", "name": "--c", "kind": "color", "value": "var(--nope)" }),
    );
    assert_eq!(error.code(), "not_found");
}

#[test]
fn canvas_token_003_aliases_resolve_under_every_theme() {
    let mut state = Tokens::default();
    theme(&mut state, "th-dark", "dark");
    color(&mut state, "b", "--b", "red");
    color(&mut state, "a", "--a", "blue");
    run(
        &mut state,
        json!({ "type": "setToken", "token": "b", "themes": { "th-dark": "var(--a)" } }),
    );
    let error = refused(
        &mut state,
        json!({ "type": "setToken", "token": "a", "themes": { "th-dark": "var(--b)" } }),
    );
    assert_eq!(error.code(), "alias_loop");
}

#[test]
fn canvas_token_003_resolve_follows_aliases_under_a_theme() {
    let mut state = Tokens::default();
    theme(&mut state, "th-dark", "dark");
    run(
        &mut state,
        json!({ "type": "createToken", "id": "ink", "name": "--ink", "kind": "color", "value": "#000000", "themes": { "th-dark": "#ffffff" } }),
    );
    color(&mut state, "s", "--surface", "var(--ink)");
    assert_eq!(
        state.resolve("--surface", Some("dark")).as_deref(),
        Some("#ffffff")
    );
    assert_eq!(
        state.resolve("--surface", Some("th-dark")).as_deref(),
        Some("#ffffff")
    );
    assert_eq!(state.resolve("--surface", None).as_deref(), Some("#000000"));
    assert_eq!(state.resolve("--nope", None), None);
    assert_eq!(state.resolve("--surface", Some("nope")), None);
}

#[test]
fn canvas_token_003_var_inside_a_value_counts_as_naming() {
    let mut state = Tokens::default();
    color(&mut state, "ink", "--ink", "#000");
    color(
        &mut state,
        "mix",
        "--mix",
        "color-mix(in srgb, var(--ink) 50%, white)",
    );
    assert_eq!(
        refused(&mut state, json!({ "type": "deleteToken", "token": "ink" })).code(),
        "aliased"
    );
    let used: Vec<&str> = state
        .used_by(&["a{color:var(--mix)}"])
        .iter()
        .map(|t| t.name.as_str())
        .collect();
    assert_eq!(used, ["--ink", "--mix"]);
}

#[test]
fn canvas_token_004_themes_are_limited_and_named() {
    let mut state = Tokens::default();
    for i in 0..8 {
        theme(&mut state, &format!("th{i}"), &format!("t{i}"));
    }
    let error = refused(
        &mut state,
        json!({ "type": "createTheme", "id": "th8", "name": "t8" }),
    );
    assert_eq!(error.code(), "too_large");
    let mut state = Tokens::default();
    let error = refused(
        &mut state,
        json!({ "type": "createTheme", "id": "x", "name": "default" }),
    );
    assert_eq!(error.code(), "invalid_value");
    for bad in ["Dark", "-a", "", &"a".repeat(33), "a b"] {
        assert!(!is_theme_name(bad), "{bad:?}");
    }
    theme(&mut state, "a", "dark");
    assert_eq!(
        refused(
            &mut state,
            json!({ "type": "createTheme", "id": "b", "name": "dark" })
        )
        .code(),
        "invalid_value"
    );
}

#[test]
fn canvas_token_005_set_theme_resolves_the_attribute() {
    let mut state = Tokens::default();
    theme(&mut state, "th-dark", "dark");
    let applied = apply(
        &mut state,
        &op(json!({ "type": "setTheme", "frame": "f1", "theme": "th-dark" })),
        &stamp(),
    )
    .unwrap();
    assert_eq!(
        applied.set_theme,
        Some(ThemeWrite {
            frame: "f1".into(),
            element: None,
            value: Some("dark".into())
        })
    );
    let applied = apply(
        &mut state,
        &op(json!({ "type": "setTheme", "frame": "f1", "element": "e4", "theme": null })),
        &stamp(),
    )
    .unwrap();
    assert_eq!(applied.set_theme.unwrap().value, None);
    assert_eq!(
        refused(
            &mut state,
            json!({ "type": "setTheme", "frame": "f1", "theme": "nope" })
        )
        .code(),
        "not_found"
    );
    assert_eq!(state.theme_for_attribute("dark"), Some("th-dark"));
    assert_eq!(state.theme_for_attribute("light"), None);
}

#[test]
fn canvas_token_006_delete_refused_while_aliased_under_a_theme() {
    let mut state = Tokens::default();
    theme(&mut state, "th-dark", "dark");
    color(&mut state, "ink", "--ink", "#000");
    run(
        &mut state,
        json!({ "type": "createToken", "id": "text", "name": "--text", "kind": "color", "value": "#111", "themes": { "th-dark": "var(--ink)" } }),
    );
    let error = refused(&mut state, json!({ "type": "deleteToken", "token": "ink" }));
    assert_eq!(error.code(), "aliased");
    assert!(error.message().contains("--text"));
}

#[test]
fn canvas_token_006_null_theme_value_follows_the_default() {
    let mut state = Tokens::default();
    theme(&mut state, "th-dark", "dark");
    run(
        &mut state,
        json!({ "type": "createToken", "id": "t", "name": "--t", "kind": "color", "value": "#000", "themes": { "th-dark": "#fff" } }),
    );
    assert_eq!(state.resolve("--t", Some("dark")).as_deref(), Some("#fff"));
    let applied = run(
        &mut state,
        json!({ "type": "setToken", "token": "t", "themes": { "th-dark": null } }),
    );
    assert_eq!(state.resolve("--t", Some("dark")).as_deref(), Some("#000"));
    assert!(state.token("t").unwrap().themes.is_empty());
    assert_eq!(applied.changes[0].kind, "token.changed");
    assert_eq!(applied.changes[0].fields, ["themes"]);
}

#[test]
fn canvas_token_006_every_operation_reverses_exactly() {
    let mut state = Tokens::default();
    theme(&mut state, "th-dark", "dark");
    theme(&mut state, "th-c", "compact");
    color(&mut state, "a", "--a", "#000");
    color(&mut state, "b", "--b", "var(--a)");
    run(
        &mut state,
        json!({ "type": "createToken", "id": "s", "name": "--s", "kind": "spacing", "value": "4px", "themes": { "th-c": "2px" }, "description": "gap" }),
    );
    run(
        &mut state,
        json!({ "type": "setToken", "token": "a", "kind": "spacing", "order": 0 }),
    );
    run(
        &mut state,
        json!({ "type": "setToken", "token": "a", "kind": "color", "description": "ink", "value": "#111" }),
    );
    run(
        &mut state,
        json!({ "type": "setToken", "token": "b", "order": 0 }),
    );
    run(
        &mut state,
        json!({ "type": "moveTheme", "theme": "th-c", "index": 0 }),
    );
    run(
        &mut state,
        json!({ "type": "renameTheme", "theme": "th-c", "name": "dense" }),
    );
    run(
        &mut state,
        json!({ "type": "deleteTheme", "theme": "th-c" }),
    );
    run(&mut state, json!({ "type": "deleteToken", "token": "s" }));
    run(
        &mut state,
        json!({ "type": "createTheme", "id": "th-x", "name": "x", "index": 0 }),
    );
    let applied = run(
        &mut state,
        json!({ "type": "setToken", "token": "b", "value": "var(--a)" }),
    );
    assert!(
        applied.changes.is_empty(),
        "setting a value to what it is changes nothing"
    );
    assert!(applied.reverse.is_empty());
}

#[test]
fn canvas_token_007_rename_theme_returns_the_rewrite() {
    let mut state = Tokens::default();
    theme(&mut state, "th-dark", "dark");
    let applied = run(
        &mut state,
        json!({ "type": "renameTheme", "theme": "th-dark", "name": "night" }),
    );
    let rewrite = applied.rewrite.unwrap();
    assert_eq!(
        rewrite
            .apply(r#"<html data-uo-theme="dark"><div data-uo-theme='dark'>"#)
            .as_deref(),
        Some(r#"<html data-uo-theme="night"><div data-uo-theme='night'>"#)
    );
    assert_eq!(
        rewrite
            .apply(".a[data-uo-theme=dark] .b, [data-uo-theme=\"dark\"]{}")
            .as_deref(),
        Some(".a[data-uo-theme=\"night\"] .b, [data-uo-theme=\"night\"]{}")
    );
    assert_eq!(rewrite.apply(r#"<p data-uo-theme="darker">"#), None);
    assert_eq!(rewrite.apply(r#"<p xdata-uo-theme="dark">"#), None);
    assert_eq!(applied.changes[0].kind, "theme.changed");
    // The reverse puts the name back without rewriting anything itself.
    assert_eq!(applied.reverse.len(), 1);
    let mut undo = state.clone();
    let back = apply(&mut undo, &applied.reverse[0], &stamp()).expect("reverse applies");
    assert_eq!(undo.theme("th-dark").unwrap().name, "dark");
    assert!(
        back.rewrite.is_none(),
        "restoreTheme renames no frame: the reverse batch restores their sources"
    );
}

#[test]
fn canvas_token_007_delete_theme_removes_values_and_reverse_restores() {
    let mut state = Tokens::default();
    theme(&mut state, "th-dark", "dark");
    run(
        &mut state,
        json!({ "type": "createToken", "id": "t", "name": "--t", "kind": "color", "value": "#000", "themes": { "th-dark": "#fff" } }),
    );
    let applied = run(
        &mut state,
        json!({ "type": "deleteTheme", "theme": "th-dark" }),
    );
    assert!(state.token("t").unwrap().themes.is_empty());
    assert!(state.themes.is_empty());
    assert!(applied.themes_changed);
}

#[test]
fn canvas_token_008_block_holds_used_tokens_and_aliases() {
    let mut state = Tokens::default();
    color(&mut state, "blue", "--blue-500", "#2743ee");
    color(&mut state, "p", "--color-primary", "var(--blue-500)");
    color(&mut state, "x", "--unused", "red");
    let block = state
        .token_block(&["<p style=\"color: var( --color-primary )\">"])
        .unwrap();
    assert_eq!(
        block,
        "<style data-uo-tokens>:root{--blue-500:#2743ee;--color-primary:var(--blue-500)}</style>"
    );
    assert_eq!(state.token_block(&["<p>no tokens</p>"]), None);
    assert_eq!(state.token_block(&["var(--unknown)"]), None);
    assert!(state.token_block(&["var(--unused, red)"]).is_some());
    assert!(state.token_block(&["var(--unused-2)"]).is_none());
}

#[test]
fn canvas_token_008_block_has_a_rule_per_theme_in_order() {
    let mut state = Tokens::default();
    theme(&mut state, "d", "dark");
    theme(&mut state, "c", "compact");
    run(
        &mut state,
        json!({ "type": "createToken", "id": "a", "name": "--a", "kind": "color", "value": "#000", "themes": { "d": "#fff" } }),
    );
    let block = state.token_block(&["var(--a)"]).unwrap();
    assert_eq!(
        block,
        "<style data-uo-tokens>:root{--a:#000}\n\
         :root[data-uo-theme=\"dark\"],[data-uo-theme=\"dark\"]{--a:#fff}\n\
         :root[data-uo-theme=\"compact\"],[data-uo-theme=\"compact\"]{--a:#000}</style>"
    );
}

#[test]
fn canvas_token_009_rename_rewrites_aliases_and_returns_the_rewrite() {
    let mut state = Tokens::default();
    color(&mut state, "brand", "--brand", "#f00");
    color(&mut state, "alias", "--accent", "var(--brand)");
    let applied = run(
        &mut state,
        json!({ "type": "setToken", "token": "brand", "name": "--color-brand" }),
    );
    assert_eq!(state.token("alias").unwrap().value, "var(--color-brand)");
    let rewrite = applied.rewrite.unwrap();
    assert_eq!(
        rewrite.apply("a{background: var(--brand)} b{c: VAR( --brand , red)} d{e: var(--brandx)}"),
        Some(
            "a{background: var(--color-brand)} b{c: VAR( --color-brand , red)} d{e: var(--brandx)}"
                .into()
        )
    );
    assert_eq!(rewrite.apply("var(--brand-2)"), None);
    let kinds: Vec<&str> = applied.changes.iter().map(|c| c.kind).collect();
    assert_eq!(kinds, ["token.renamed", "token.changed"]);
}

#[test]
fn canvas_token_010_value_change_reports_affected_tokens() {
    let mut state = Tokens::default();
    color(&mut state, "a", "--a", "#000");
    color(&mut state, "b", "--b", "var(--a)");
    let applied = run(
        &mut state,
        json!({ "type": "setToken", "token": "a", "value": "#111" }),
    );
    assert!(
        applied.rewrite.is_none(),
        "a value change rewrites no frame"
    );
    assert_eq!(applied.values_changed, ["--a"]);
    assert_eq!(state.dependents("--a"), ["--a", "--b"]);
    assert_eq!(applied.changes[0].kind, "token.changed");
    assert_eq!(applied.changes[0].fields, ["value"]);
}

#[test]
fn canvas_token_011_name_pattern() {
    let mut state = Tokens::default();
    color(&mut state, "a", "--blue-500", "#00f");
    color(&mut state, "b", "--red-500", "#f00");
    color(&mut state, "c", "--red-400", "#f11");
    let names: Vec<&str> = state
        .list(None, Some("*-500"))
        .iter()
        .map(|t| t.name.as_str())
        .collect();
    assert_eq!(names, ["--blue-500", "--red-500"]);
    assert!(glob_matches("*BRAND*", "--color-brand-x"));
    assert!(!glob_matches("--color-*", "--colour"));
    assert_eq!(state.list(Some(&[TokenKind::Spacing]), None).len(), 0);
}

#[test]
fn canvas_token_011_brief() {
    let empty = Tokens::default();
    assert!(
        empty
            .tokens_brief()
            .contains("palette, fonts, type scale, radii and spacing")
    );
    let mut state = Tokens::default();
    theme(&mut state, "d", "dark");
    color(&mut state, "a", "--ink", "#000");
    let brief = state.tokens_brief();
    assert!(brief.contains("--ink (color: #000)"));
    assert!(brief.contains("var(--name)"));
    assert!(brief.contains("data-uo-theme=\"dark\""));
}

#[test]
fn canvas_token_012_tailwind_keeps_names_that_collide() {
    let mut state = Tokens::default();
    color(&mut state, "a", "--primary", "#000");
    color(&mut state, "b", "--color-primary", "#111");
    color(&mut state, "c", "--accent", "var(--primary)");
    let text = state.tokens_tailwind();
    assert!(text.contains("  --primary: #000;"), "{text}");
    assert!(text.contains("  --color-primary: #111;"));
    assert!(text.contains("  --color-accent: var(--primary);"));
    let mut state = Tokens::default();
    theme(&mut state, "d", "dark");
    color(&mut state, "a", "--ink", "#000");
    color(&mut state, "c", "--text", "var(--ink)");
    assert_eq!(
        state.tokens_tailwind(),
        "@theme {\n  --color-ink: #000;\n  --color-text: var(--color-ink);\n}\n\n\
         [data-uo-theme=\"dark\"] {\n  --color-ink: #000;\n  --color-text: var(--color-ink);\n}"
    );
}

#[test]
fn canvas_token_012_markdown_has_a_table_per_kind_with_theme_columns() {
    let mut state = Tokens::default();
    theme(&mut state, "d", "dark");
    run(
        &mut state,
        json!({ "type": "createToken", "id": "a", "name": "--ink", "kind": "color", "value": "#000", "themes": { "d": "#fff" }, "description": "Body text" }),
    );
    color(&mut state, "b", "--paper", "#fff");
    assert_eq!(
        state.tokens_markdown(),
        "### Colour\n\n| Token | Value | dark | Use |\n| --- | --- | --- | --- |\n\
         | `--ink` | `#000` | `#fff` | Body text |\n| `--paper` | `#fff` | |"
            .to_owned()
            + " |"
    );
    assert_eq!(state.tokens_markdown().matches("###").count(), 1);
}

#[test]
fn canvas_token_012_css_export_is_the_block_for_all_tokens() {
    let mut state = Tokens::default();
    color(&mut state, "a", "--a", "#000");
    color(&mut state, "b", "--b", "#111");
    assert_eq!(state.tokens_css(), ":root{--a:#000;--b:#111}");
}

#[test]
fn canvas_token_015_round_trips_through_json() {
    let mut state = Tokens::default();
    theme(&mut state, "d", "dark");
    theme(&mut state, "c", "compact");
    color(&mut state, "a", "--ink", "#000");
    run(
        &mut state,
        json!({ "type": "createToken", "id": "b", "name": "--text", "kind": "color", "value": "var(--ink)", "themes": { "d": "#fff" } }),
    );
    let text = serde_json::to_string(&state).unwrap();
    let read: Tokens = serde_json::from_str(&text).unwrap();
    let read = Tokens::from_parts(read.tokens, read.themes).unwrap();
    assert_eq!(read, state);
    assert_eq!(serde_json::to_string(&read).unwrap(), text);
}

#[test]
fn canvas_token_015_unknown_tokens_and_hardcoded_colours() {
    let mut state = Tokens::default();
    color(&mut state, "blue", "--blue", "#2743EE");
    let unknown = state.unknown_tokens("a{b:var(--blue);c:var(--x);d:var(--x);e:var(--y,red)}");
    assert_eq!(unknown, ["--x", "--y"]);
    let many = (0..20).fold(String::new(), |text, i| {
        text + "var(--n" + &i.to_string() + ")"
    });
    assert_eq!(state.unknown_tokens(&many).len(), 10);
    let found = state.hardcoded_colours("<p style=\"color:#2743ee\">#2743eef</p>");
    assert_eq!(found, [("blue".to_owned(), "#2743ee".to_owned())]);
}

#[test]
fn canvas_token_015_files_breaking_rules_are_refused() {
    let token = |id: &str, name: &str, order: u32| Token {
        id: id.into(),
        name: name.into(),
        kind: TokenKind::Color,
        value: "#000".into(),
        themes: std::collections::BTreeMap::default(),
        description: String::new(),
        order,
        updated: stamp(),
    };
    assert!(Tokens::from_parts(vec![token("a", "--a", 0), token("b", "--a", 1)], vec![]).is_err());
    assert!(Tokens::from_parts(vec![token("a", "--a", 0), token("b", "--b", 2)], vec![]).is_err());
    assert!(Tokens::from_parts(vec![token("a", "--a", 0), token("a", "--b", 1)], vec![]).is_err());
    let mut themed = token("a", "--a", 0);
    themed.themes.insert("nope".into(), "#fff".into());
    assert_eq!(
        Tokens::from_parts(vec![themed], vec![]).unwrap_err().code(),
        "not_found"
    );
}
