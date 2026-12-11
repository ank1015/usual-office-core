use super::{
    Omissions, SpreadsheetElement,
    grid::rgb,
    styles::{Style, Styles},
};
use crate::{
    ColorStop, Condition, ConditionalEffect as Effect, ConditionalRule, DataValidation,
    FormatPatch, IconSet, Op, Threshold, ValidationAlert, ValidationAlertStyle, ValidationBound,
    ValidationComparison, ValidationCriteria, ValidationList, ValidationMessage,
    ValidationOperator, Workbook, parse_range,
};
use std::collections::BTreeMap;
use usual_ooxml::xml::Element;

pub(super) use super::table_totals::X14;
pub(super) const XM: &str = "http://schemas.microsoft.com/office/excel/2006/main";
pub(super) const CF_EXT: &str = "{78C0D931-6437-407D-A8EE-F0AAD7539E65}";
pub(super) const BAR_ID_EXT: &str = "{B025F937-C7B1-47D3-B67F-A62EFF666E3E}";

pub(super) const OPERATORS: &[(&str, ValidationOperator)] = &[
    ("between", ValidationOperator::Between),
    ("notBetween", ValidationOperator::Outside),
    ("equal", ValidationOperator::Equal),
    ("notEqual", ValidationOperator::NotEqual),
    ("lessThan", ValidationOperator::Less),
    ("lessThanOrEqual", ValidationOperator::LessOrEqual),
    ("greaterThan", ValidationOperator::Greater),
    ("greaterThanOrEqual", ValidationOperator::GreaterOrEqual),
];
pub(super) const ICONS: &[(&str, IconSet)] = &[
    ("3Arrows", IconSet::ThreeArrows),
    ("3ArrowsGray", IconSet::ThreeArrowsGray),
    ("3Flags", IconSet::ThreeFlags),
    ("3TrafficLights1", IconSet::ThreeTrafficLights),
    ("3TrafficLights2", IconSet::ThreeTrafficLightsRimmed),
    ("3Signs", IconSet::ThreeSigns),
    ("3Symbols", IconSet::ThreeSymbolsCircled),
    ("3Symbols2", IconSet::ThreeSymbols),
    ("4Arrows", IconSet::FourArrows),
    ("4ArrowsGray", IconSet::FourArrowsGray),
    ("4TrafficLights", IconSet::FourTrafficLights),
    ("4Rating", IconSet::FourRatings),
    ("4RedToBlack", IconSet::FourRedToBlack),
    ("5Arrows", IconSet::FiveArrows),
    ("5ArrowsGray", IconSet::FiveArrowsGray),
    ("5Rating", IconSet::FiveRatings),
    ("5Quarters", IconSet::FiveQuarters),
];
fn operator(e: &Element) -> Option<ValidationOperator> {
    OPERATORS
        .iter()
        .find(|(n, _)| Some(*n) == e.a("operator").or(Some("between")))
        .map(|(_, v)| *v)
}
fn validation(e: &Element) -> Option<DataValidation> {
    let formula = |name| e.child_s(name).map(Element::text);
    let bound = |name| {
        formula(name).map(|s| {
            s.parse().map_or_else(
                |_| ValidationBound::Formula {
                    formula: format!("={s}"),
                },
                |value| ValidationBound::Value { value },
            )
        })
    };
    let criteria = match e.a("type").unwrap_or("none") {
        "none" => ValidationCriteria::Any,
        "custom" => ValidationCriteria::Custom {
            formula: format!("={}", formula("formula1")?),
        },
        "list" => {
            let text = formula("formula1")?;
            let source = if let Some(s) = text.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
                ValidationList::Values {
                    values: s
                        .replace("\"\"", "\"")
                        .split(',')
                        .map(str::to_owned)
                        .collect(),
                }
            } else {
                ValidationList::Formula {
                    formula: format!("={text}"),
                }
            };
            ValidationCriteria::List { source }
        }
        kind => {
            let comparison = ValidationComparison {
                operator: operator(e)?,
                first: bound("formula1")?,
                second: bound("formula2"),
            };
            match kind {
                "whole" => ValidationCriteria::WholeNumber { comparison },
                "decimal" => ValidationCriteria::Decimal { comparison },
                "date" => ValidationCriteria::Date { comparison },
                "time" => ValidationCriteria::Time { comparison },
                "textLength" => ValidationCriteria::TextLength { comparison },
                _ => return None,
            }
        }
    };
    let message = |title, text| ValidationMessage {
        title: e.a(title).map(str::to_owned),
        text: e.a(text).map(str::to_owned),
    };
    Some(DataValidation {
        criteria,
        ignore_blank: e.flag("allowBlank"),
        in_cell_dropdown: !e.flag("showDropDown"),
        input_message: e
            .flag("showInputMessage")
            .then(|| message("promptTitle", "prompt")),
        error_alert: e.flag("showErrorMessage").then(|| ValidationAlert {
            style: match e.a("errorStyle") {
                Some("warning") => ValidationAlertStyle::Warning,
                Some("information") => ValidationAlertStyle::Information,
                _ => ValidationAlertStyle::Blocking,
            },
            message: (e.a("errorTitle").is_some() || e.a("error").is_some())
                .then(|| message("errorTitle", "error")),
        }),
    })
}

fn threshold(e: &Element) -> Option<Threshold> {
    read_point(e.a("type")?, e.a("val"))
}

fn read_point(kind: &str, value: Option<&str>) -> Option<Threshold> {
    let number = || value?.parse().ok();
    Some(match kind {
        "min" => Threshold::Min,
        "max" => Threshold::Max,
        "num" => Threshold::Number { value: number()? },
        "percent" => Threshold::Percent { value: number()? },
        "percentile" => Threshold::Percentile { value: number()? },
        "formula" => Threshold::Formula {
            formula: format!("={}", value?.trim_start_matches('=')),
        },
        _ => return None,
    })
}

fn extension<'a>(element: &'a Element, uri: &str) -> Option<&'a Element> {
    element.child_s("extLst")?.children_s("ext").find(|ext| {
        ext.a("uri")
            .is_some_and(|value| value.eq_ignore_ascii_case(uri))
    })
}

pub(super) fn is_bar_extension(extension: &Element) -> bool {
    extension
        .a("uri")
        .is_some_and(|uri| uri.eq_ignore_ascii_case(CF_EXT))
        && extension
            .child(X14, "conditionalFormattings")
            .is_some_and(|groups| {
                groups.elements().all(|group| {
                    group.is(X14, "conditionalFormatting")
                        && group.elements().all(|rule| {
                            rule.is(XM, "sqref")
                                || rule.is(X14, "cfRule")
                                    && rule.a("priority").is_none()
                                    && rule.a("id").is_some()
                                    && rule.child(X14, "dataBar").is_some()
                        })
                })
            })
}

fn linked_bars(root: &Element) -> BTreeMap<String, &Element> {
    extension(root, CF_EXT)
        .and_then(|ext| ext.child(X14, "conditionalFormattings"))
        .into_iter()
        .flat_map(Element::elements)
        .filter(|group| group.is(X14, "conditionalFormatting"))
        .flat_map(Element::elements)
        .filter(|rule| rule.is(X14, "cfRule") && rule.a("priority").is_none())
        .filter_map(|rule| {
            Some((
                rule.a("id")?.to_ascii_uppercase(),
                rule.child(X14, "dataBar")?,
            ))
        })
        .collect()
}

fn data_bar(e: &Element, bars: &BTreeMap<String, &Element>) -> Option<Effect> {
    let bar = e.child_s("dataBar")?;
    let extended = extension(e, BAR_ID_EXT)
        .and_then(|ext| ext.child(X14, "id"))
        .and_then(|id| bars.get(&id.text().trim().to_ascii_uppercase()))
        .copied();
    let color = extended
        .and_then(|x| x.child(X14, "fillColor"))
        .and_then(rgb)
        .or_else(|| bar.child_s("color").and_then(rgb))?;
    let point = |i, automatic| {
        if let Some(ext) = extended.and_then(|x| x.elements().filter(|p| p.is(X14, "cfvo")).nth(i))
        {
            let kind = ext.a("type")?;
            if kind == automatic {
                return None;
            }
            let formula = ext.child(XM, "f").map(Element::text);
            if let Some(point) = read_point(kind, formula.as_deref()) {
                return Some(point);
            }
        }
        bar.children_s("cfvo").nth(i).and_then(threshold)
    };
    let negative_color = extended.and_then(|x| {
        if x.flag("negativeBarColorSameAsPositive") {
            Some(color.clone())
        } else {
            x.child(X14, "negativeFillColor").and_then(rgb)
        }
    });
    let show_value = extended
        .and_then(|x| x.a("showValue"))
        .or_else(|| bar.a("showValue"));
    Some(Effect::DataBar {
        color,
        negative_color,
        gradient: !extended.is_some_and(|x| matches!(x.a("gradient"), Some("0" | "false"))),
        min: point(0, "autoMin"),
        max: point(1, "autoMax"),
        bar_only: matches!(show_value, Some("0" | "false")),
        legacy: extended.is_none(),
    })
}

fn differential<'a>(e: &Element, styles: &'a Styles) -> Option<&'a Style> {
    e.a("dxfId")
        .and_then(|s| s.parse::<usize>().ok())
        .and_then(|i| styles.differential.get(i))
}

fn effect(e: &Element, style: Option<&Style>, bars: &BTreeMap<String, &Element>) -> Option<Effect> {
    let format: FormatPatch = style
        .map(|style| style.format.clone())
        .unwrap_or_default()
        .into();
    let formulas = || {
        e.children_s("formula")
            .map(|f| format!("={}", f.text()))
            .collect::<Vec<_>>()
    };
    Some(match e.a("type")? {
        "cellIs" => Effect::CellValue {
            operator: operator(e)?,
            formulas: formulas(),
            format,
        },
        "expression" => Effect::Condition {
            condition: Condition::CustomFormula {
                formula: formulas().into_iter().next()?,
            },
            format,
        },
        "duplicateValues" | "uniqueValues" => Effect::Duplicate {
            unique: e.a("type") == Some("uniqueValues"),
            format,
        },
        "containsErrors" | "notContainsErrors" => Effect::Errors {
            errors: e.a("type") == Some("containsErrors"),
            format,
        },
        "top10" => Effect::Rank {
            bottom: e.flag("bottom"),
            percent: e.flag("percent"),
            count: e.a("rank")?.parse().ok()?,
            format,
        },
        "aboveAverage" => Effect::Average {
            below: e.a("aboveAverage") == Some("0"),
            equal: e.flag("equalAverage"),
            std_dev: e.a("stdDev").and_then(|n| n.parse().ok()).unwrap_or(0),
            format,
        },
        "dataBar" => data_bar(e, bars)?,
        "colorScale" => {
            let scale = e.child_s("colorScale")?;
            let stops = scale
                .children_s("cfvo")
                .zip(scale.children_s("color"))
                .map(|(at, color)| {
                    Some(ColorStop {
                        at: threshold(at)?,
                        color: rgb(color)?,
                    })
                })
                .collect::<Option<Vec<_>>>()?;
            Effect::ColorScale { stops }
        }
        "iconSet" => {
            let icons = e.child_s("iconSet")?;
            let set = ICONS
                .iter()
                .find(|(s, _)| *s == icons.a("iconSet").unwrap_or("3TrafficLights1"))?
                .1;
            Effect::Icons {
                set,
                thresholds: icons
                    .children_s("cfvo")
                    .skip(1)
                    .map(threshold)
                    .collect::<Option<Vec<_>>>()?,
                reverse: icons.flag("reverse"),
                icon_only: icons.a("showValue") == Some("0"),
            }
        }
        _ => return None,
    })
}
pub(super) fn read(
    book: &mut Workbook,
    id: &str,
    root: &Element,
    styles: &Styles,
    omitted: &mut Omissions,
) {
    for e in root
        .child_s("dataValidations")
        .into_iter()
        .flat_map(|d| d.children_s("dataValidation"))
    {
        for addr in e.a("sqref").unwrap_or("").split_whitespace() {
            if let (Ok(range), Some(rule)) = (parse_range(addr), validation(e))
                && book
                    .apply_op(Op::SetDataValidation {
                        sheet: id.into(),
                        range,
                        rule: Some(Box::new(rule)),
                    })
                    .is_ok()
            {
                continue;
            }
            omitted.insert("data validation rule".into());
        }
    }
    let mut rules = Vec::new();
    let bars = linked_bars(root);
    for group in root.children_s("conditionalFormatting") {
        let ranges = group
            .a("sqref")
            .unwrap_or("")
            .split_whitespace()
            .map(parse_range)
            .collect::<Result<Vec<_>, _>>();
        for e in group.children_s("cfRule") {
            let style = differential(e, styles);
            if let (Ok(ranges), Some(effect)) = (&ranges, effect(e, style, &bars)) {
                let border = style.and_then(|style| {
                    let b = &style.borders;
                    let crate::Change::Set(border) = &b.top else {
                        return None;
                    };
                    (b.top == b.left && b.top == b.bottom && b.top == b.right)
                        .then(|| border.clone())
                });
                rules.push((
                    e.a("priority")
                        .and_then(|p| p.parse::<u32>().ok())
                        .unwrap_or(u32::MAX),
                    ConditionalRule {
                        id: String::new(),
                        ranges: ranges.clone(),
                        anchor: None,
                        stop_if_true: e.flag("stopIfTrue"),
                        border,
                        effect,
                    },
                ));
            } else {
                omitted.insert(format!(
                    "conditional formatting ({})",
                    e.a("type").unwrap_or("unknown")
                ));
            }
        }
    }
    usual_base::sort::sort_by_key(&mut rules, |(p, _)| *p);
    // The engine inserts new rules at the front.
    for (index, (_, mut rule)) in rules.into_iter().enumerate().rev() {
        rule.id = format!("{id}-rule-{}", index + 1);
        if book
            .apply_op(Op::SetConditionalRule {
                sheet: id.into(),
                rule: Box::new(rule),
            })
            .is_err()
        {
            omitted.insert("conditional formatting rule".into());
        }
    }
}
