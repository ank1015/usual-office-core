use super::{Omissions, SpreadsheetElement};
use crate::{Condition, FilterCriteria, Op, Range, Workbook, parse_range};
use std::collections::BTreeSet;
use usual_ooxml::xml::Element;

pub(super) fn values(book: &Workbook, id: &str, range: Range, col: u32) -> BTreeSet<String> {
    let mut values = BTreeSet::new();
    if let Ok(s) = book.sheet(id) {
        let mut count = 0;
        if range.start_row < range.end_row {
            let area = Range {
                start_row: range.start_row + 1,
                end_row: range.end_row,
                start_col: col,
                end_col: col,
            };
            for (at, _) in s.cells.range(area) {
                if let Ok(Some(c)) = book.cell(id, at.row, at.col) {
                    values.insert(c.display);
                    count += 1;
                }
            }
        }
        if count < range.end_row - range.start_row {
            values.insert(String::new());
        }
    }
    values
}
fn custom(e: &Element) -> Option<Condition> {
    let val = e.a("val")?;
    let number = || val.parse().ok();
    Some(match e.a("operator").unwrap_or("equal") {
        "equal" if val.is_empty() => Condition::IsEmpty,
        "notEqual" if val.is_empty() => Condition::IsNotEmpty,
        "equal" if number().is_none() => Condition::TextIsExactly { value: val.into() },
        "equal" => Condition::EqualTo { value: number()? },
        "notEqual" => Condition::NotEqualTo { value: number()? },
        "lessThan" => Condition::LessThan { value: number()? },
        "lessThanOrEqual" => Condition::LessThanOrEqualTo { value: number()? },
        "greaterThan" => Condition::GreaterThan { value: number()? },
        "greaterThanOrEqual" => Condition::GreaterThanOrEqualTo { value: number()? },
        _ => return None,
    })
}
pub(super) fn read(book: &mut Workbook, id: &str, f: &Element, omitted: &mut Omissions) {
    let Some(range) = f.a("ref").and_then(|r| parse_range(r).ok()) else {
        return;
    };
    if book
        .apply_op(Op::SetFilter {
            sheet: id.into(),
            range: Some(range),
        })
        .is_err()
    {
        omitted.insert("filter range".into());
        return;
    }
    for e in f.children_s("filterColumn") {
        let Some(col) = e
            .a("colId")
            .and_then(|v| v.parse::<u32>().ok())
            .and_then(|n| n.checked_add(range.start_col))
            .filter(|&n| n <= range.end_col)
        else {
            continue;
        };
        if e.elements().next().is_none() {
            continue;
        }
        let mut criteria = FilterCriteria::default();
        if let Some(list) = e.child_s("filters") {
            let mut shown: BTreeSet<_> = list
                .children_s("filter")
                .filter_map(|e| e.a("val"))
                .collect();
            if list.flag("blank") {
                shown.insert("");
            }
            criteria.hidden_values = values(book, id, range, col)
                .into_iter()
                .filter(|v| !shown.contains(v.as_str()))
                .collect();
        } else if let Some(customs) = e.child_s("customFilters") {
            let mut conditions = customs.children_s("customFilter").filter_map(custom);
            criteria.condition = match (conditions.next(), conditions.next()) {
                (
                    Some(Condition::GreaterThanOrEqualTo { value: low }),
                    Some(Condition::LessThanOrEqualTo { value: high }),
                ) if customs.flag("and") => Some(Condition::Between { low, high }),
                (c, None) => c,
                _ => None,
            };
            if criteria.condition.is_none() {
                omitted.insert("compound filter condition".into());
            }
        } else {
            omitted.insert("filter condition".into());
        }
        if book
            .apply_op(Op::SetFilterCriteria {
                sheet: id.into(),
                column: col,
                criteria: Some(criteria),
            })
            .is_err()
        {
            omitted.insert("filter criteria".into());
        }
    }
}
