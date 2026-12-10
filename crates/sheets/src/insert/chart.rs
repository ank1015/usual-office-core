use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::objects::{chart::check_data_range, value_text};
use crate::{ChartData, ChartKind, DataRange, Error, SeriesKind, Stacking, Value, Workbook};

use super::unknown;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ChartLine {
    None,
    Straight,
    Smooth,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub overlay_title: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub data_table: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub line: Option<ChartLine>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub markers: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub filled_radar: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bubble_sizes: Option<DataRange>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hierarchy: Vec<DataRange>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bins: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub total_points: Vec<u32>,
}

impl ChartOptions {
    pub(crate) fn normalize(&mut self, workbook: &Workbook) -> Result<(), Error> {
        if self.bins.is_some_and(|n| !(1..=512).contains(&n))
            || self.hierarchy.len() > 12
            || self
                .total_points
                .iter()
                .any(|&index| index >= crate::MAX_ROWS)
        {
            return Err(Error::InvalidChart(
                "invalid bin count, hierarchy depth or waterfall point",
            ));
        }
        for data in self.bubble_sizes.iter().chain(&self.hierarchy) {
            check_data_range(workbook, data)?;
        }
        usual_base::sort::sort(&mut self.total_points);
        self.total_points.dedup();
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct ChartPreset {
    pub label: String,
    pub kind: ChartKind,
    pub stacking: Stacking,
    pub options: ChartOptions,
    pub series_kinds: Vec<SeriesKind>,
    pub secondary_axis: bool,
}

fn preset(label: &str, kind: ChartKind, stacking: Stacking) -> ChartPreset {
    ChartPreset {
        label: label.into(),
        kind,
        stacking,
        options: ChartOptions::default(),
        series_kinds: Vec::new(),
        secondary_axis: false,
    }
}

/// The chart choices in the Insert gallery, with their initial drawing options.
pub fn insert_chart_catalog() -> Vec<ChartPreset> {
    use ChartKind as K;
    use Stacking::{None, Percent, Stacked};
    let lines = |label, kind, stacking, line, markers| ChartPreset {
        options: ChartOptions {
            line: Some(line),
            markers: Some(markers),
            ..ChartOptions::default()
        },
        ..preset(label, kind, stacking)
    };
    let mut presets = vec![
        preset("Clustered Column", K::Column, None),
        preset("Stacked Column", K::Column, Stacked),
        preset("100% Stacked Column", K::Column, Percent),
        preset("Line", K::Line, None),
        preset("Stacked Line", K::Line, Stacked),
        preset("100% Stacked Line", K::Line, Percent),
        lines(
            "Line with Markers",
            K::Line,
            None,
            ChartLine::Straight,
            true,
        ),
        lines(
            "Stacked Line with Markers",
            K::Line,
            Stacked,
            ChartLine::Straight,
            true,
        ),
        lines(
            "100% Stacked Line with Markers",
            K::Line,
            Percent,
            ChartLine::Straight,
            true,
        ),
        lines(
            "Scatter with only Markers",
            K::Scatter,
            None,
            ChartLine::None,
            true,
        ),
        lines(
            "Scatter with Smooth Lines and Markers",
            K::Scatter,
            None,
            ChartLine::Smooth,
            true,
        ),
        lines(
            "Scatter with Smooth Lines",
            K::Scatter,
            None,
            ChartLine::Smooth,
            false,
        ),
        lines(
            "Scatter with Straight Lines and Markers",
            K::Scatter,
            None,
            ChartLine::Straight,
            true,
        ),
        lines(
            "Scatter with Straight Lines",
            K::Scatter,
            None,
            ChartLine::Straight,
            false,
        ),
        preset("Bubble", K::Bubble, None),
        preset("Pie", K::Pie, None),
        preset("Doughnut", K::Doughnut, None),
        preset("Clustered Bar", K::Bar, None),
        preset("Stacked Bar", K::Bar, Stacked),
        preset("100% Stacked Bar", K::Bar, Percent),
        preset("Histogram", K::Histogram, None),
        preset("Pareto", K::Pareto, None),
        preset("Box and Whisker", K::BoxAndWhisker, None),
    ];
    presets.extend(other_presets());
    presets
}

fn other_presets() -> Vec<ChartPreset> {
    use ChartKind as K;
    use Stacking::{None, Percent, Stacked};
    let combo = |label, first, second, secondary_axis, stacking| ChartPreset {
        series_kinds: vec![first, second],
        secondary_axis,
        ..preset(label, K::Combo, stacking)
    };
    let radar = |label, markers, fill| ChartPreset {
        options: ChartOptions {
            markers: Some(markers),
            filled_radar: Some(fill),
            ..ChartOptions::default()
        },
        ..preset(label, K::Radar, None)
    };
    vec![
        combo(
            "Column Clustered - Line",
            SeriesKind::Column,
            SeriesKind::Line,
            false,
            None,
        ),
        combo(
            "Column Clustered - Line on Secondary Axis",
            SeriesKind::Column,
            SeriesKind::Line,
            true,
            None,
        ),
        combo(
            "Stacked Area - Column Clustered",
            SeriesKind::Area,
            SeriesKind::Column,
            false,
            Stacked,
        ),
        preset("Area", K::Area, None),
        preset("Stacked Area", K::Area, Stacked),
        preset("100% Stacked Area", K::Area, Percent),
        preset("Treemap", K::Treemap, None),
        preset("Sunburst", K::Sunburst, None),
        preset("Waterfall", K::Waterfall, None),
        radar("Radar", false, false),
        radar("Radar with Markers", true, false),
        radar("Filled Radar", false, true),
        preset("Funnel", K::Funnel, None),
    ]
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum InsertChartData {
    Standard {
        data: ChartData,
    },
    Bubble {
        data: ChartData,
        sizes: Vec<Option<f64>>,
    },
    Histogram {
        bins: Vec<ChartBin>,
    },
    Pareto {
        points: Vec<ParetoPoint>,
    },
    BoxAndWhisker {
        boxes: Vec<Option<BoxSummary>>,
    },
    Waterfall {
        labels: Vec<String>,
        points: Vec<Option<WaterfallPoint>>,
    },
    Hierarchy {
        nodes: Vec<HierarchyNode>,
    },
}

impl InsertChartData {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "standard" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "data" => data: ChartData },
                Self::Standard { data }
            ),
            "bubble" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "data" => data: ChartData, req "sizes" => sizes: Vec<Option<f64>> },
                Self::Bubble { data, sizes }
            ),
            "histogram" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "bins" => bins: Vec<ChartBin> },
                Self::Histogram { bins }
            ),
            "pareto" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "points" => points: Vec<ParetoPoint> },
                Self::Pareto { points }
            ),
            "boxAndWhisker" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "boxes" => boxes: Vec<Option<BoxSummary>> },
                Self::BoxAndWhisker { boxes }
            ),
            "waterfall" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "labels" => labels: Vec<String>, req "points" => points: Vec<Option<WaterfallPoint>> },
                Self::Waterfall { labels, points }
            ),
            "hierarchy" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "nodes" => nodes: Vec<HierarchyNode> },
                Self::Hierarchy { nodes }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &[
                    "standard",
                    "bubble",
                    "histogram",
                    "pareto",
                    "boxAndWhisker",
                    "waterfall",
                    "hierarchy",
                ],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for InsertChartData {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct ChartBin {
    pub start: f64,
    pub end: f64,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct ParetoPoint {
    pub label: String,
    pub count: f64,
    pub cumulative: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct BoxSummary {
    pub mean: f64,
    pub first_quartile: f64,
    pub median: f64,
    pub third_quartile: f64,
    pub lower_whisker: f64,
    pub upper_whisker: f64,
    pub outliers: Vec<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct WaterfallPoint {
    pub start: f64,
    pub end: f64,
    pub total: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct HierarchyNode {
    pub label: String,
    pub value: f64,
    pub children: Vec<HierarchyNode>,
}

impl Workbook {
    /// Chart data transformed for its Insert gallery chart type.
    ///
    /// # Errors
    ///
    /// When the sheet or chart is unknown, or derived totals are out of numeric range.
    pub fn insert_chart_data(&self, sheet: &str, id: &str) -> Result<InsertChartData, Error> {
        let spec = &self
            .sheet(sheet)?
            .objects
            .charts
            .iter()
            .find(|c| c.id == id)
            .ok_or_else(|| unknown("chart", id))?
            .spec;
        let data = self.chart_data(sheet, id)?;
        let defaults = ChartOptions::default();
        let options = spec.insert_options.as_deref().unwrap_or(&defaults);
        let values = self.insert_series_reader(spec.header, spec.include_hidden);
        let first = data
            .series
            .first()
            .map_or(&[][..], |series| series.values.as_slice());
        match spec.kind {
            ChartKind::Bubble => {
                let mut sizes = options
                    .bubble_sizes
                    .as_ref()
                    .map(|range| {
                        values(range)
                            .into_iter()
                            .map(|value| match value {
                                Value::Number(n) if n.is_finite() && n > 0.0 => Some(n),
                                _ => None,
                            })
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                sizes.resize(data.labels.len(), None);
                Ok(InsertChartData::Bubble { data, sizes })
            }
            ChartKind::Histogram => Ok(InsertChartData::Histogram {
                bins: histogram(
                    data.series
                        .iter()
                        .flat_map(|series| numbers(&series.values)),
                    options.bins,
                ),
            }),
            ChartKind::Pareto => Ok(InsertChartData::Pareto {
                points: pareto(&data.labels, first, spec.labels.is_some(), options.bins)?,
            }),
            ChartKind::BoxAndWhisker => Ok(InsertChartData::BoxAndWhisker {
                boxes: data.series.iter().map(|s| box_summary(&s.values)).collect(),
            }),
            ChartKind::Waterfall => {
                let points = waterfall(first, &options.total_points)?;
                Ok(InsertChartData::Waterfall {
                    labels: data.labels,
                    points,
                })
            }
            ChartKind::Treemap | ChartKind::Sunburst => {
                let levels = options
                    .hierarchy
                    .iter()
                    .map(|range| values(range).iter().map(value_text).collect::<Vec<_>>())
                    .collect::<Vec<_>>();
                Ok(InsertChartData::Hierarchy {
                    nodes: hierarchy(&data.labels, &levels, first)?,
                })
            }
            _ => Ok(InsertChartData::Standard { data }),
        }
    }

    fn insert_series_reader(
        &self,
        header: bool,
        include_hidden: bool,
    ) -> impl Fn(&DataRange) -> Vec<Value> + '_ {
        move |data| {
            let values = self.range_values(data, include_hidden);
            values.into_iter().skip(usize::from(header)).collect()
        }
    }
}

fn numbers(values: &[Option<f64>]) -> impl Iterator<Item = f64> + Clone + '_ {
    values.iter().flatten().copied().filter(|v| v.is_finite())
}

fn histogram(data: impl Iterator<Item = f64> + Clone, bins: Option<u32>) -> Vec<ChartBin> {
    let mut values = data.clone();
    let Some(first) = values.next() else {
        return Vec::new();
    };
    let (min, max, count) = values.fold((first, first, 1_u32), |(min, max, count), n| {
        (min.min(n), max.max(n), count + 1)
    });
    if min >= max {
        return vec![ChartBin {
            start: min,
            end: max,
            count,
        }];
    }

    // Normalize before taking differences so the full range of finite cell values is usable.
    let scale = min.abs().max(max.abs());
    let (low, high) = (min / scale, max / scale);
    let span = high - low;
    if span == 0.0 {
        return vec![ChartBin {
            start: min,
            end: max,
            count,
        }];
    }
    let (count, width) = if let Some(bins) = bins {
        (bins, span / f64::from(bins))
    } else {
        // Excel uses Scott's rule for the automatic width.
        let mean = data.clone().map(|n| n / scale).sum::<f64>() / f64::from(count);
        let spread = (data
            .clone()
            .map(|n| (n / scale - mean).powi(2))
            .sum::<f64>()
            / f64::from(count - 1))
        .sqrt();
        let width = 3.5 * spread / f64::from(count).cbrt();
        let wanted = (span / width).ceil().clamp(1.0, 512.0);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let bins = wanted as u32;
        (bins, width.max(span / f64::from(bins)))
    };
    let point = |index| match index {
        0 => min,
        i if i == count && bins.is_some() => max,
        i => {
            let point = ((low + f64::from(i) * width) * scale).min(f64::MAX);
            if i == count { point.max(max) } else { point }
        }
    };
    let mut bins = (0..count)
        .map(|i| ChartBin {
            start: point(i),
            end: point(i + 1),
            count: 0,
        })
        .collect::<Vec<_>>();
    // Each bin includes its upper bound. The first also includes the minimum.
    for value in data {
        let index = bins
            .partition_point(|bin| bin.end < value)
            .min(bins.len() - 1);
        bins[index].count += 1;
    }
    bins
}

fn pareto(
    labels: &[String],
    values: &[Option<f64>],
    named: bool,
    bins: Option<u32>,
) -> Result<Vec<ParetoPoint>, Error> {
    let mut counts = BTreeMap::new();
    if named {
        for (label, n) in labels.iter().zip(values) {
            if let Some(n) = n
                && *n > 0.0
            {
                *counts.entry(label.clone()).or_insert(0.0) += n;
            }
        }
    }
    let mut list = if named {
        counts.into_iter().collect::<Vec<_>>()
    } else {
        histogram(numbers(values), bins)
            .into_iter()
            .map(|bin| (format!("{}–{}", bin.start, bin.end), f64::from(bin.count)))
            .collect()
    };
    usual_base::sort::sort_by(&mut list, |a, b| {
        b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0))
    });
    let total: f64 = list.iter().map(|(_, n)| n).sum();
    check_total(total)?;
    let mut running = 0.0;
    Ok(list
        .into_iter()
        .map(|(label, count)| {
            running += count;
            ParetoPoint {
                label,
                count,
                cumulative: if total == 0.0 { 0.0 } else { running / total },
            }
        })
        .collect())
}

/// Excel's default box: quartiles by exclusive median, the medians of the values below and
/// above the median (the median itself left out when the count is odd); whiskers reach the
/// furthest values within 1.5 interquartile ranges.
fn box_summary(data: &[Option<f64>]) -> Option<BoxSummary> {
    let mut values = numbers(data).collect::<Vec<_>>();
    if values.is_empty() {
        return None;
    }
    usual_base::sort::sort_by(&mut values, f64::total_cmp);
    let median = |values: &[f64]| {
        let half = values.len() / 2;
        if values.len() % 2 == 1 {
            values[half]
        } else {
            f64::midpoint(values[half - 1], values[half])
        }
    };
    let half = values.len() / 2;
    let (lower, upper) = if values.len() == 1 {
        (&values[..], &values[..])
    } else {
        (&values[..half], &values[values.len() - half..])
    };
    let first = median(lower);
    let third = median(upper);
    let spread = 1.5 * (third - first);
    let below = values.partition_point(|v| *v < first - spread);
    let above = values.partition_point(|v| *v <= third + spread);
    #[allow(clippy::cast_precision_loss)]
    let mean = values.iter().sum::<f64>() / values.len() as f64;
    Some(BoxSummary {
        mean,
        first_quartile: first,
        median: median(&values),
        third_quartile: third,
        lower_whisker: values[below],
        upper_whisker: values[above - 1],
        outliers: values[..below]
            .iter()
            .chain(&values[above..])
            .copied()
            .collect(),
    })
}

fn check_total(total: f64) -> Result<(), Error> {
    if total.is_finite() {
        Ok(())
    } else {
        Err(Error::InvalidChart(
            "the chart's total is outside numeric range",
        ))
    }
}

fn waterfall(
    data: &[Option<f64>],
    total_points: &[u32],
) -> Result<Vec<Option<WaterfallPoint>>, Error> {
    let mut running = 0.0;
    data.iter()
        .enumerate()
        .map(|(i, value)| {
            value
                .map(|n| {
                    let total = total_points.binary_search(&(i as u32)).is_ok();
                    let start = if total { 0.0 } else { running };
                    running = start + n;
                    check_total(running)?;
                    Ok(WaterfallPoint {
                        start,
                        end: running,
                        total,
                    })
                })
                .transpose()
        })
        .collect()
}

#[derive(Default)]
struct Tree {
    value: f64,
    children: BTreeMap<String, Self>,
}

impl Tree {
    fn insert(&mut self, path: &[&str], number: f64) -> Result<(), Error> {
        self.value += number;
        check_total(self.value)?;
        if let Some((name, rest)) = path.split_first() {
            self.children
                .entry((*name).to_owned())
                .or_default()
                .insert(rest, number)?;
        }
        Ok(())
    }

    fn children(self) -> Vec<HierarchyNode> {
        self.children
            .into_iter()
            .map(|(label, tree)| HierarchyNode {
                label,
                value: tree.value,
                children: tree.children(),
            })
            .collect()
    }
}

fn hierarchy(
    labels: &[String],
    levels: &[Vec<String>],
    values: &[Option<f64>],
) -> Result<Vec<HierarchyNode>, Error> {
    let mut tree = Tree::default();
    for (i, n) in values.iter().enumerate() {
        let Some(n) = n.filter(|n| *n > 0.0) else {
            continue;
        };
        let path = if levels.is_empty() {
            vec![labels.get(i).map_or("", String::as_str)]
        } else {
            levels
                .iter()
                .map(|level| level.get(i).map_or("", String::as_str))
                .collect()
        };
        tree.insert(&path, n)?;
    }
    Ok(tree.children())
}
