use super::SpreadsheetElement;
use crate::{DataAxis, OutlineGroup, sheet::Sheet};
use usual_ooxml::xml::Element;

pub(super) fn read(sheet: &mut Sheet, root: &Element) {
    for (axis, container, tag) in [
        (DataAxis::Rows, "sheetData", "row"),
        (DataAxis::Columns, "cols", "col"),
    ] {
        let mut spans = Vec::new();
        let mut next = 0;
        for el in root
            .child_s(container)
            .into_iter()
            .flat_map(|c| c.children_s(tag))
        {
            let index = |key| {
                el.a(key)
                    .and_then(|s| s.parse::<u32>().ok())
                    .and_then(|n| n.checked_sub(1))
            };
            let start = index(if axis == DataAxis::Rows { "r" } else { "min" }).unwrap_or(next);
            let end = if axis == DataAxis::Columns {
                index("max").unwrap_or(start)
            } else {
                start
            };
            next = end.saturating_add(1);
            let level = el
                .a("outlineLevel")
                .and_then(|s| s.parse::<u8>().ok())
                .unwrap_or(0)
                .min(7);
            if level > 0 {
                spans.push((start, end, level, el.flag("hidden")));
            }
        }
        for depth in 1..=7 {
            let mut groups: Vec<(u32, u32, bool)> = Vec::new();
            for &(start, end, _, hidden) in spans.iter().filter(|(_, _, level, _)| *level >= depth)
            {
                if let Some(last) = groups.last_mut()
                    && last.1 + 1 == start
                {
                    last.1 = end;
                    last.2 &= hidden;
                } else {
                    groups.push((start, end, hidden));
                }
            }
            for (start, end, collapsed) in groups {
                sheet.outlines.push(OutlineGroup {
                    id: format!("{}-outline-{}", sheet.id, sheet.outlines.len() + 1),
                    axis,
                    start,
                    end,
                    collapsed,
                });
                if collapsed {
                    let dim = if axis == DataAxis::Rows {
                        &mut sheet.rows
                    } else {
                        &mut sheet.columns
                    };
                    let _ = dim.edit(start, end, dim.count, crate::layout::AxisEdit::Show);
                }
            }
        }
    }
    sheet.refresh_outline();
}
pub(super) fn level(s: &Sheet, axis: DataAxis, n: u32) -> usize {
    s.outlines
        .iter()
        .filter(|g| g.axis == axis && (g.start..=g.end).contains(&n))
        .count()
        .min(7)
}
