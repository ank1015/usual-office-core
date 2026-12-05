//! Excel stores a total twice: in the worksheet cell and in the table column.
//! The column also remembers its calculation when the totals row is hidden.
use super::SpreadsheetElement;
use crate::{CellRef, Range};
use usual_ooxml::xml::{Element, Writer};

pub(super) const X14: &str = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
const FUNCTIONS: &[(&str, u8)] = &[
    ("average", 101),
    ("countNums", 102),
    ("count", 103),
    ("max", 104),
    ("min", 105),
    ("stdDev", 107),
    ("sum", 109),
    ("var", 110),
];

fn reference(data: Range, header: bool, col: u32, name: &str) -> String {
    let start = data.start_row + u32::from(header);
    if start <= data.end_row {
        let first = CellRef { row: start, col }.to_a1();
        let last = CellRef {
            row: data.end_row,
            col,
        }
        .to_a1();
        format!("{first}:{last}")
    } else {
        column_ref(name)
    }
}

fn column_ref(name: &str) -> String {
    let mut out = String::from("[");
    for ch in name.chars() {
        if matches!(ch, '[' | ']' | '#' | '@' | '\'') {
            out.push('\'');
        }
        out.push(ch);
    }
    out.push(']');
    out
}

pub(super) fn read(column: &Element, data: Range, header: bool, col: u32) -> String {
    if let Some(formula) = column.child_s("totalsRowFormula") {
        return format!("={}", formula.text().trim_start_matches('='));
    }
    if let Some((_, code)) = FUNCTIONS
        .iter()
        .find(|(name, _)| Some(*name) == column.a("totalsRowFunction"))
    {
        return format!(
            "=SUBTOTAL({code},{})",
            reference(data, header, col, column.a("name").unwrap_or(""))
        );
    }
    column.a("totalsRowLabel").unwrap_or("").to_owned()
}

pub(super) fn write(xml: &mut Writer, t: &crate::TableView, index: usize, input: &str) {
    let name = &t.columns[index].name;
    let id = (index + 1).to_string();
    let mut attrs = vec![("id", id.as_str()), ("name", name.as_str())];
    if let Some(formula) = input.strip_prefix('=') {
        let col = t.range.start_col + index as u32;
        let range = reference(t.style.filter_range(t.range), t.has_header, col, name);
        let column = column_ref(name);
        let code = formula.split_once('(').and_then(|(fun, args)| {
            if !fun.eq_ignore_ascii_case("SUBTOTAL") {
                return None;
            }
            let (code, arg) = args.strip_suffix(')')?.split_once(',')?;
            if !(arg.eq_ignore_ascii_case(&range)
                || arg.eq_ignore_ascii_case(&column)
                || arg.eq_ignore_ascii_case(&format!("{}{column}", t.name)))
            {
                return None;
            }
            code.parse::<u8>().ok()
        });
        if let Some((function, _)) = FUNCTIONS.iter().find(|(_, n)| Some(*n) == code) {
            attrs.push(("totalsRowFunction", function));
        } else {
            attrs.push(("totalsRowFunction", "custom"));
            xml.open("tableColumn", &attrs);
            xml.leaf("totalsRowFormula", &[], formula);
            xml.close("tableColumn");
            return;
        }
    } else if !input.is_empty() {
        attrs.push(("totalsRowLabel", input));
    } else if t.style.saved_totals.is_some() {
        attrs.push(("totalsRowFunction", "none"));
    }
    xml.empty("tableColumn", &attrs);
}
