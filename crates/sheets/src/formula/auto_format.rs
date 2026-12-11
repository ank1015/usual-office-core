//! The number format a formula's answer takes when its cell has none, as Sheets gives one: from
//! the cells it uses (`=A1+1` of a date is a date, `=SUM(B1:B9)` of currency is currency), or
//! from what its function gives (`=TODAY()` is a date).

use crate::sheet::Sheet;
use crate::style_table::StyleTable;
use crate::{NumberFormat, NumberFormatKind};

use super::{Binary, Expr, Formula, Unary};

fn kind(kind: NumberFormatKind) -> NumberFormat {
    NumberFormat {
        kind,
        pattern: None,
    }
}

/// Whether a format shows numbers as dates or times.
fn moment(format: &NumberFormat) -> bool {
    matches!(
        format.kind,
        NumberFormatKind::Date | NumberFormatKind::DateTime | NumberFormatKind::Time
    )
}

/// The format a formula's answer takes from its parts. Nodes come after their children, so one
/// walk in order sees every child before its parent, without recursion.
pub(super) fn inherited(
    formula: &Formula,
    place: super::Place,
    sheets: &[Sheet],
    styles: &StyleTable,
    links: &std::collections::BTreeMap<super::LinkKey, crate::data_links::DataLink>,
) -> Option<NumberFormat> {
    let mut formats: Vec<Option<NumberFormat>> = Vec::with_capacity(formula.nodes.len());
    for node in &formula.nodes {
        let of = |i: usize| formats.get(i).cloned().flatten();
        let format = match node {
            Expr::Reference(rel) => {
                let area = rel.resolve(place);
                sheets[area.sheet]
                    .formats
                    .get(area.first)
                    .and_then(|&id| styles.get(id).number_format.clone())
                    .filter(|f| {
                        !matches!(f.kind, NumberFormatKind::Automatic | NumberFormatKind::Text)
                    })
            }
            Expr::Link(key) => links.get(&**key).and_then(crate::data_links::link_format),
            Expr::Unary(Unary::Negate | Unary::Positive, child) => of(*child),
            Expr::Binary(op, left, right) => {
                let (l, r) = (of(*left), of(*right));
                match op {
                    // Days between two dates are a number.
                    Binary::Subtract
                        if l.as_ref().is_some_and(moment) && r.as_ref().is_some_and(moment) =>
                    {
                        None
                    }
                    Binary::Add
                    | Binary::Subtract
                    | Binary::Multiply
                    | Binary::Divide
                    | Binary::Power => l.or(r),
                    _ => None,
                }
            }
            Expr::Call(function, args) => {
                let args = args.as_slice();
                match function.name().unwrap_or("") {
                    "DATE" | "TODAY" | "EDATE" | "EOMONTH" | "WORKDAY" | "DATEVALUE" => {
                        Some(kind(NumberFormatKind::Date))
                    }
                    "NOW" => Some(kind(NumberFormatKind::DateTime)),
                    "TIME" | "TIMEVALUE" => Some(kind(NumberFormatKind::Time)),
                    "SUM" | "AVERAGE" | "AVERAGEA" | "MIN" | "MAX" | "MINA" | "MAXA" | "MEDIAN"
                    | "MODE" | "LARGE" | "SMALL" | "PERCENTILE" | "QUARTILE" | "ROUND"
                    | "ROUNDUP" | "ROUNDDOWN" | "INT" | "TRUNC" | "ABS" | "CEILING" | "FLOOR"
                    | "MROUND" | "SUMIFS" | "AVERAGEIFS" | "MAXIFS" | "MINIFS" | "INDEX"
                    | "IFERROR" | "IFNA" => args.iter().find_map(|&i| of(i)),
                    "SUMIF" | "AVERAGEIF" => args.get(2).or(args.first()).and_then(|&i| of(i)),
                    "IF" | "CHOOSE" | "IFS" | "SWITCH" => args.iter().skip(1).find_map(|&i| of(i)),
                    _ => None,
                }
            }
            _ => None,
        };
        formats.push(format);
    }
    formats.get(formula.root).cloned().flatten()
}
