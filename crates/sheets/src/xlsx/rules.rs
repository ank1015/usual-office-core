use super::{Omissions, SpreadsheetElement, grid::rgb, styles::Styles};
use crate::{
    CellFormat, ColorStop, Condition, ConditionalEffect as Effect, ConditionalRule, DataValidation,
    FormatPatch, IconSet, Op, Threshold, ValidationAlert, ValidationAlertStyle, ValidationBound,
    ValidationComparison, ValidationCriteria, ValidationList, ValidationMessage,
    ValidationOperator, Workbook, parse_range,
};
use usual_ooxml::xml::Element;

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
    let number = || e.a("val")?.parse().ok();
    Some(match e.a("type")? {
        "min" => Threshold::Min,
        "max" => Threshold::Max,
        "num" => Threshold::Number { value: number()? },
        "percent" => Threshold::Percent { value: number()? },
        "percentile" => Threshold::Percentile { value: number()? },
        "formula" => Threshold::Formula {
            formula: format!("={}", e.a("val")?),
        },
        _ => return None,
    })
}
fn effect(e: &Element, styles: &Styles) -> Option<Effect> {
    let format: FormatPatch = e
        .a("dxfId")
        .and_then(|s| s.parse::<usize>().ok())
        .and_then(|i| styles.differential.get(i))
        .cloned()
        .unwrap_or_else(CellFormat::default)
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
        "dataBar" => {
            let bar = e.child_s("dataBar")?;
            let mut points = bar.children_s("cfvo").map(threshold);
            Effect::DataBar {
                color: rgb(bar.child_s("color")?)?,
                negative_color: None,
                min: points.next()?,
                max: points.next()?,
                bar_only: bar.a("showValue") == Some("0"),
            }
        }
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
                        rule: Some(rule),
                    })
                    .is_ok()
            {
                continue;
            }
            omitted.insert("data validation rule".into());
        }
    }
    let mut rules = Vec::new();
    for group in root.children_s("conditionalFormatting") {
        let ranges = group
            .a("sqref")
            .unwrap_or("")
            .split_whitespace()
            .map(parse_range)
            .collect::<Result<Vec<_>, _>>();
        for e in group.children_s("cfRule") {
            if let (Ok(ranges), Some(effect)) = (&ranges, effect(e, styles)) {
                rules.push((
                    e.a("priority")
                        .and_then(|p| p.parse::<u32>().ok())
                        .unwrap_or(u32::MAX),
                    ConditionalRule {
                        id: String::new(),
                        ranges: ranges.clone(),
                        anchor: None,
                        stop_if_true: e.flag("stopIfTrue"),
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
    rules.sort_by_key(|(p, _)| *p);
    let mut count = 0;
    for (_, mut rule) in rules {
        rule.id = format!("{id}-rule-{}", count + 1);
        if book
            .apply_op(Op::SetConditionalRule {
                sheet: id.into(),
                rule,
            })
            .is_err()
        {
            omitted.insert("conditional formatting rule".into());
        } else {
            count += 1;
        }
    }
}
