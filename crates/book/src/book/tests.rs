use super::*;

fn tab(id: &str, kind: &str, name: &str) -> Tab {
    Tab {
        id: id.into(),
        kind: kind.into(),
        name: name.into(),
        group: None,
        color: None,
        hidden: false,
        part: (kind == "sheet").then(|| format!("g{id}")),
    }
}

fn book() -> Book {
    Book::new(
        "b1".into(),
        "Budget".into(),
        "Europe/Berlin".into(),
        vec![
            tab("a", "document", "Notes"),
            tab("b", "sheet", "Sheet1"),
            tab("c", "canvas", "Board"),
        ],
    )
}

#[allow(clippy::unnecessary_wraps)]
fn group(id: &str, name: &str) -> Option<Group> {
    Some(Group {
        id: id.into(),
        name: name.into(),
    })
}

fn id(s: &str) -> String {
    s.into()
}

/// Applies a batch, then its reverse, and checks the book is back as it was.
fn round_trip(ops: Vec<BookOp>) -> Book {
    let mut book = book();
    let reverse = book.apply(ops).unwrap();
    let after = book.clone();
    book.apply(reverse).unwrap();
    assert_eq!(book, self::book());
    after
}

#[test]
fn every_operation_has_an_exact_reverse() {
    round_trip(vec![BookOp::RenameBook { name: id("Plan") }]);
    round_trip(vec![BookOp::SetTimezone {
        timezone: id("UTC"),
    }]);
    round_trip(vec![BookOp::AddTab {
        tab: tab("d", "html", "Page"),
        at: 1,
    }]);
    round_trip(vec![BookOp::RemoveTab { id: id("a") }]);
    round_trip(vec![BookOp::RenameTab {
        id: id("a"),
        name: id("Draft"),
    }]);
    round_trip(vec![BookOp::MoveTab { id: id("a"), to: 2 }]);
    round_trip(vec![BookOp::SetTabColor {
        id: id("b"),
        color: Some(id("#ff0000")),
    }]);
    round_trip(vec![
        BookOp::SetTabHidden {
            id: id("b"),
            hidden: true,
        },
        BookOp::SetTabHidden {
            id: id("b"),
            hidden: false,
        },
    ]);
    round_trip(vec![
        BookOp::SetTabGroup {
            id: id("a"),
            group: group("g", "Work"),
        },
        BookOp::SetTabGroup {
            id: id("b"),
            group: group("g", "Work"),
        },
        BookOp::RenameGroup {
            id: id("g"),
            name: id("Home"),
        },
    ]);
}

#[test]
fn a_moved_tab_lands_where_asked() {
    let after = round_trip(vec![BookOp::MoveTab { id: id("c"), to: 0 }]);
    let ids: Vec<&str> = after.tabs.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, ["c", "a", "b"]);
}

#[test]
fn the_rules_are_checked_after_the_batch() {
    let refused = |ops: Vec<BookOp>| {
        let mut book = book();
        let error = book.apply(ops).unwrap_err();
        assert_eq!(
            book,
            self::book(),
            "a refused batch leaves the book as it was"
        );
        error
    };
    assert_eq!(
        refused(vec![BookOp::RenameTab {
            id: id("a"),
            name: id("sheet1")
        }])
        .message,
        "There is already a document named sheet1."
    );
    assert_eq!(
        refused(vec![BookOp::RenameTab {
            id: id("b"),
            name: id("NOTES")
        }])
        .code,
        "name_taken"
    );
    refused(vec![BookOp::RenameTab {
        id: id("a"),
        name: id("  "),
    }]);
    refused(vec![BookOp::SetTabHidden {
        id: id("a"),
        hidden: true,
    }]);
    refused(vec![
        BookOp::RemoveTab { id: id("a") },
        BookOp::RemoveTab { id: id("c") },
        BookOp::SetTabHidden {
            id: id("b"),
            hidden: true,
        },
    ]);
    refused(vec![
        BookOp::RemoveTab { id: id("a") },
        BookOp::RemoveTab { id: id("b") },
        BookOp::RemoveTab { id: id("c") },
    ]);
    refused(vec![BookOp::SetTabColor {
        id: id("a"),
        color: Some(id("red")),
    }]);
    refused(vec![BookOp::SetTimezone {
        timezone: id("Europe Berlin"),
    }]);
    refused(vec![BookOp::AddTab {
        tab: tab("a", "document", "Other"),
        at: 0,
    }]);
    refused(vec![BookOp::AddTab {
        tab: tab("d", "document", "Other"),
        at: 4,
    }]);
    refused(vec![BookOp::RemoveTab { id: id("zz") }]);
    // A group's tabs stay together.
    refused(vec![
        BookOp::SetTabGroup {
            id: id("a"),
            group: group("g", "Work"),
        },
        BookOp::SetTabGroup {
            id: id("c"),
            group: group("g", "Work"),
        },
    ]);
    // A group has one name, and another group's is taken.
    refused(vec![
        BookOp::SetTabGroup {
            id: id("a"),
            group: group("g", "Work"),
        },
        BookOp::SetTabGroup {
            id: id("b"),
            group: group("g", "Other"),
        },
    ]);
    refused(vec![
        BookOp::SetTabGroup {
            id: id("a"),
            group: group("g", "Work"),
        },
        BookOp::SetTabGroup {
            id: id("b"),
            group: group("h", "work"),
        },
    ]);
}

#[test]
fn a_batch_may_pass_through_a_broken_state() {
    // Moving a whole group: in between, its tabs are apart.
    let mut book = book();
    book.apply(vec![
        BookOp::SetTabGroup {
            id: id("a"),
            group: group("g", "Work"),
        },
        BookOp::SetTabGroup {
            id: id("b"),
            group: group("g", "Work"),
        },
    ])
    .unwrap();
    book.apply(vec![
        BookOp::MoveTab { id: id("a"), to: 2 },
        BookOp::MoveTab { id: id("b"), to: 2 },
    ])
    .unwrap();
    let ids: Vec<&str> = book.tabs.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, ["c", "a", "b"]);
}

#[test]
fn sheet_tabs_match_the_grids() {
    let book = book();
    let sheet = |id: &str, name: &str| SharedPart {
        id: id.into(),
        name: name.into(),
        color: None,
        hidden: false,
    };
    book.check_parts(&["sheet"], &[sheet("gb", "Sheet1")])
        .unwrap();
    assert!(
        book.check_parts(&["sheet"], &[sheet("gb", "Sheet2")])
            .is_err()
    );
    assert!(
        book.check_parts(&["sheet"], &[sheet("gx", "Sheet1")])
            .is_err()
    );
    assert!(book.check_parts(&["sheet"], &[]).is_err());
    let hidden = SharedPart {
        hidden: true,
        ..sheet("gb", "Sheet1")
    };
    assert!(book.check_parts(&["sheet"], &[hidden]).is_err());
}

#[test]
fn json_round_trips() {
    let book = book();
    let json = book.to_json();
    assert_eq!(Book::from_json(&json).unwrap(), book);
    assert!(json.contains(r#""kind":"sheet""#));
    assert!(!json.contains("hidden"));
    assert!(Book::from_json(r#"{"id":"b","name":"B","timezone":"UTC","tabs":[]}"#).is_err());
}

#[test]
fn a_tab_kind_is_open_and_a_part_is_any_shared_engine_s() {
    let mut book = book();
    // A kind the book has never heard of is kept as it is.
    book.apply(vec![BookOp::AddTab {
        tab: tab("k", "kanban", "Board 2"),
        at: 3,
    }])
    .unwrap();
    assert_eq!(book.tab("k").unwrap().kind, "kanban");
    // A tab of another shared engine names its part, and may be hidden.
    let mut lane = tab("l", "lane", "Lane");
    lane.part = Some("p1".into());
    lane.hidden = true;
    book.apply(vec![BookOp::AddTab { tab: lane, at: 0 }])
        .unwrap();
    let part = |id: &str, name: &str, hidden: bool| SharedPart {
        id: id.into(),
        name: name.into(),
        color: None,
        hidden,
    };
    book.check_parts(&["lane"], &[part("p1", "Lane", true)])
        .unwrap();
    assert!(
        book.check_parts(&["lane"], &[part("p1", "Lane", false)])
            .is_err()
    );
    // A tab without a part is not hidden.
    assert!(
        book.apply(vec![BookOp::SetTabHidden {
            id: "k".into(),
            hidden: true
        }])
        .is_err()
    );
    assert!(
        Book::from_json(
            r#"{"id":"b","name":"B","timezone":"UTC","tabs":[{"id":"t","kind":"","name":"T"}]}"#
        )
        .is_err()
    );
}
