use super::{Catalog, Xml, bit, styles::argb};
use crate::{
    CellFormat, Condition, ConditionalEffect as E, FormatPatch, Threshold, ValidationAlertStyle,
    ValidationBound, ValidationCriteria as V, ValidationList, ValidationMessage,
    ValidationOperator, Workbook, range_a1,
    sheet::Sheet,
    xlsx::{
        Omissions,
        rules::{ICONS, OPERATORS},
    },
};
use usual_ooxml::xml::Writer;

fn operator(op: ValidationOperator) -> &'static str {
    OPERATORS
        .iter()
        .find(|(_, v)| *v == op)
        .map_or("between", |(n, _)| *n)
}
fn raw(f: &str) -> &str {
    f.strip_prefix('=').unwrap_or(f)
}
fn bound(b: &ValidationBound) -> String {
    match b {
        ValidationBound::Value { value } => value.to_string(),
        ValidationBound::Formula { formula } => raw(formula).into(),
    }
}
fn point(w: &mut Writer, t: &Threshold) {
    let (kind, val) = match t {
        Threshold::Min => ("min", None),
        Threshold::Max => ("max", None),
        Threshold::Number { value } => ("num", Some(value.to_string())),
        Threshold::Percent { value } => ("percent", Some(value.to_string())),
        Threshold::Percentile { value } => ("percentile", Some(value.to_string())),
        Threshold::Formula { formula } => ("formula", Some(raw(formula).into())),
    };
    let mut a = vec![("type", kind.into())];
    if let Some(v) = val {
        a.push(("val", v));
    }
    w.empty_attrs("cfvo", &a);
}
pub(super) fn write(
    w: &mut Writer,
    book: &Workbook,
    s: &Sheet,
    catalog: &mut Catalog,
    omitted: &mut Omissions,
) {
    for (i, rule) in s.objects.conditional_rules.iter().enumerate() {
        let mut a = vec![
            ("priority", (i + 1).to_string()),
            ("stopIfTrue", bit(rule.stop_if_true).into()),
        ];
        let mapped = cell_comparison(&rule.effect);
        let effect = mapped.as_ref().unwrap_or(&rule.effect);
        let Some(kind) = rule_type(effect, catalog, &mut a) else {
            omitted.insert("conditional formatting rule".into());
            continue;
        };
        a.push(("type", kind.into()));
        w.open(
            "conditionalFormatting",
            &[(
                "sqref",
                &rule
                    .ranges
                    .iter()
                    .copied()
                    .map(range_a1)
                    .collect::<Vec<_>>()
                    .join(" "),
            )],
        );
        w.open_attrs("cfRule", &a);
        effect_body(w, effect, omitted);
        w.close("cfRule");
        w.close("conditionalFormatting");
    }
    validations(w, book, s);
}
fn validations(w: &mut Writer, book: &Workbook, s: &Sheet) {
    if s.validation.0.is_empty() {
        return;
    }
    w.open(
        "dataValidations",
        &[("count", &s.validation.0.len().to_string())],
    );
    for r in &s.validation.0 {
        let v = &r.value;
        let mut a = vec![
            ("sqref", range_a1(r.range)),
            ("allowBlank", bit(v.ignore_blank).into()),
            ("showDropDown", bit(!v.in_cell_dropdown).into()),
        ];
        let mut formulas = Vec::new();
        let kind = match &v.criteria {
            V::Any => "none",
            V::Custom { formula } => {
                formulas.push(raw(formula).into());
                "custom"
            }
            V::List { source } => {
                formulas.push(match source {
                    ValidationList::Values { values } => {
                        format!("\"{}\"", values.join(",").replace('"', "\"\""))
                    }
                    ValidationList::Formula { formula } => raw(formula).into(),
                    ValidationList::Unavailable => "#REF!".into(),
                    ValidationList::Range { source } => book.sheet(&source.sheet).map_or_else(
                        |_| "#REF!".into(),
                        |s| super::print::qualified(&s.name, &super::print::absolute(source.range)),
                    ),
                });
                "list"
            }
            V::WholeNumber { comparison }
            | V::Decimal { comparison }
            | V::Date { comparison }
            | V::Time { comparison }
            | V::TextLength { comparison } => {
                a.push(("operator", operator(comparison.operator).into()));
                formulas.push(bound(&comparison.first));
                if let Some(v) = &comparison.second {
                    formulas.push(bound(v));
                }
                match &v.criteria {
                    V::WholeNumber { .. } => "whole",
                    V::Decimal { .. } => "decimal",
                    V::Date { .. } => "date",
                    V::Time { .. } => "time",
                    _ => "textLength",
                }
            }
        };
        a.push(("type", kind.into()));
        let mut message = |key, title, text, m: &ValidationMessage| {
            a.push((key, "1".into()));
            if let Some(v) = &m.title {
                a.push((title, v.clone()));
            }
            if let Some(v) = &m.text {
                a.push((text, v.clone()));
            }
        };
        if let Some(m) = &v.input_message {
            message("showInputMessage", "promptTitle", "prompt", m);
        }
        if let Some(alert) = &v.error_alert {
            message(
                "showErrorMessage",
                "errorTitle",
                "error",
                alert
                    .message
                    .as_ref()
                    .unwrap_or(&ValidationMessage::default()),
            );
            a.push((
                "errorStyle",
                match alert.style {
                    ValidationAlertStyle::Blocking => "stop",
                    ValidationAlertStyle::Warning => "warning",
                    ValidationAlertStyle::Information => "information",
                }
                .into(),
            ));
        }
        w.open_attrs("dataValidation", &a);
        for (n, f) in formulas.iter().enumerate() {
            w.leaf(if n == 0 { "formula1" } else { "formula2" }, &[], f);
        }
        w.close("dataValidation");
    }
    w.close("dataValidations");
}

fn cell_comparison(effect: &E) -> Option<E> {
    use ValidationOperator as Op;
    let E::Condition { condition, format } = effect else {
        return None;
    };
    let (operator, formulas) = match condition {
        Condition::GreaterThan { value } => (Op::Greater, vec![value.to_string()]),
        Condition::GreaterThanOrEqualTo { value } => (Op::GreaterOrEqual, vec![value.to_string()]),
        Condition::LessThan { value } => (Op::Less, vec![value.to_string()]),
        Condition::LessThanOrEqualTo { value } => (Op::LessOrEqual, vec![value.to_string()]),
        Condition::EqualTo { value } => (Op::Equal, vec![value.to_string()]),
        Condition::NotEqualTo { value } => (Op::NotEqual, vec![value.to_string()]),
        Condition::Between { low, high } => (Op::Between, vec![low.to_string(), high.to_string()]),
        Condition::NotBetween { low, high } => {
            (Op::Outside, vec![low.to_string(), high.to_string()])
        }
        Condition::TextIsExactly { value } => (
            Op::Equal,
            vec![format!("\"{}\"", value.replace('"', "\"\""))],
        ),
        _ => return None,
    };
    Some(E::CellValue {
        operator,
        formulas,
        format: format.clone(),
    })
}

fn rule_type(effect: &E, catalog: &mut Catalog, a: &mut super::Attributes) -> Option<&'static str> {
    let mut differential = |format: &FormatPatch| {
        let format = format.patched(&CellFormat::default()).unwrap_or_default();
        a.push(("dxfId", catalog.differential(&format).to_string()));
    };
    Some(match effect {
        E::CellValue {
            operator: op,
            format,
            ..
        } => {
            differential(format);
            a.push(("operator", operator(*op).into()));
            "cellIs"
        }
        E::Condition {
            condition: Condition::CustomFormula { .. },
            format,
        } => {
            differential(format);
            "expression"
        }
        E::Rank {
            bottom,
            percent,
            count,
            format,
        } => {
            differential(format);
            a.extend([
                ("bottom", bit(*bottom).into()),
                ("percent", bit(*percent).into()),
                ("rank", count.to_string()),
            ]);
            "top10"
        }
        E::Errors { errors, format } => {
            differential(format);
            if *errors {
                "containsErrors"
            } else {
                "notContainsErrors"
            }
        }
        E::Duplicate { unique, format } => {
            differential(format);
            if *unique {
                "uniqueValues"
            } else {
                "duplicateValues"
            }
        }
        E::Average {
            below,
            equal,
            std_dev,
            format,
        } => {
            differential(format);
            a.extend([
                ("aboveAverage", bit(!*below).into()),
                ("equalAverage", bit(*equal).into()),
                ("stdDev", std_dev.to_string()),
            ]);
            "aboveAverage"
        }
        E::DataBar { .. } => "dataBar",
        E::ColorScale { .. } => "colorScale",
        E::Icons { set, .. } if ICONS.iter().any(|(_, key)| key == set) => "iconSet",
        _ => {
            return None;
        }
    })
}

fn effect_body(w: &mut Writer, effect: &E, omitted: &mut Omissions) {
    match effect {
        E::CellValue { formulas, .. } => {
            for f in formulas {
                w.leaf("formula", &[], raw(f));
            }
        }
        E::Condition {
            condition: Condition::CustomFormula { formula },
            ..
        } => w.leaf("formula", &[], raw(formula)),
        E::DataBar {
            color,
            min,
            max,
            bar_only,
            negative_color,
        } => {
            w.open("dataBar", &[("showValue", bit(!*bar_only))]);
            point(w, min.as_ref().unwrap_or(&Threshold::Min));
            point(w, max.as_ref().unwrap_or(&Threshold::Max));
            w.empty("color", &[("rgb", &argb(color))]);
            w.close("dataBar");
            if negative_color.is_some() {
                omitted.insert("negative data bar colour".into());
            }
        }
        E::ColorScale { stops } => {
            w.open("colorScale", &[]);
            for stop in stops {
                point(w, &stop.at);
            }
            for stop in stops {
                w.empty("color", &[("rgb", &argb(&stop.color))]);
            }
            w.close("colorScale");
        }
        E::Icons {
            set,
            thresholds,
            reverse,
            icon_only,
        } => {
            let name = ICONS
                .iter()
                .find(|(_, v)| v == set)
                .map_or("3Arrows", |(n, _)| *n);
            w.open(
                "iconSet",
                &[
                    ("iconSet", name),
                    ("reverse", bit(*reverse)),
                    ("showValue", bit(!*icon_only)),
                ],
            );
            point(w, &Threshold::Percent { value: 0. });
            for t in thresholds {
                point(w, t);
            }
            w.close("iconSet");
        }
        _ => (),
    }
}
