//! A document operation's JSON reads as it always has: keys it does not know are passed over,
//! the flattened page settings' too, and a repeated key is refused.

use usual_core::Op;

fn both(json: &str) -> [Result<Op, String>; 2] {
    [
        Op::from_json_str(json).map_err(|e| e.to_string()),
        serde_json::from_str::<Op>(json).map_err(|e| e.to_string()),
    ]
}

#[test]
fn page_settings_pass_over_keys_they_do_not_know() {
    let plain = r#"{"type":"setDocPage","width":600}"#;
    let extra = r#"{"type":"setDocPage","width":600,"later":1}"#;
    let [expected, _] = both(plain);
    let expected = expected.unwrap();
    for read in both(extra).into_iter().chain(both(plain)) {
        assert_eq!(read.unwrap(), expected);
    }
}

#[test]
fn a_repeated_key_is_refused() {
    let types = r#"{"type":"insertText","type":"insertText","paragraph":"p","at":0,"text":"x"}"#;
    let ats = r#"{"type":"insertText","paragraph":"p","at":0,"at":1,"text":"x"}"#;
    for json in [types, ats] {
        for read in both(json) {
            let error = read.unwrap_err();
            assert!(error.contains("duplicate field"), "{json}: {error}");
        }
    }
}
