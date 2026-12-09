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
    assert_eq!(undo, before);
    *state = after;
    applied
}

#[test]
fn tokens_themes_aliases_exports_and_undo() {
    let mut state = Tokens::default();
    run(
        &mut state,
        json!({ "type": "createToken", "id": "t1", "name": "color primary", "kind": "color", "value": "#2743ee" }),
    );
    assert_eq!(state.token("t1").unwrap().name, "--color-primary");

    run(
        &mut state,
        json!({ "type": "createTheme", "id": "th1", "name": "dark" }),
    );
    run(
        &mut state,
        json!({ "type": "setToken", "token": "t1", "themes": { "th1": "#60a5fa" } }),
    );
    run(
        &mut state,
        json!({ "type": "createToken", "id": "t2", "name": "accent", "kind": "color", "value": "var(--color-primary)" }),
    );
    assert_eq!(
        state.resolve("--accent", Some("th1")).as_deref(),
        Some("#60a5fa")
    );

    let css = state.css_for(&[state.token("t1").unwrap(), state.token("t2").unwrap()]);
    assert!(
        css.contains("--color-primary:") && css.contains("#2743ee"),
        "{css}"
    );
    assert!(
        css.contains("--accent:") && css.contains("var(--color-primary)"),
        "{css}"
    );

    // Duplicate name and alias loop are refused.
    assert!(
        apply(
            &mut state,
            &op(json!({ "type": "createToken", "id": "t3", "name": "--accent", "kind": "color", "value": "red" })),
            &stamp(),
        )
        .is_err()
    );
    assert!(
        apply(
            &mut state,
            &op(json!({ "type": "setToken", "token": "t1", "value": "var(--accent)" })),
            &stamp(),
        )
        .is_err()
    );
}
