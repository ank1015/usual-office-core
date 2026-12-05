//! The function library: what each function computes, how its arguments are taken, and the
//! catalogue the app shows. Behaviour follows Google Sheets (en-US).

mod array;
mod criteria;
pub(super) mod date;
mod engineering;
mod financial;
mod info;
mod logic;
mod lookup;
mod math;
mod stats;
mod text;

use std::rc::Rc;

use serde::{Deserialize, Serialize};

use crate::{CellRef, FormulaError as Code, Value};

use super::engine::Book;
use super::eval::{Array, Operand, Result, number, text as to_text, truth};
use super::{Area, Place};

/// A function a formula calls: an entry of the table, or one there is no such.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Function(u16);

/// How a function takes one argument.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Param {
    /// One value: a range gives the cell in the formula's row or column, an array applies the
    /// function to each element. An error given is the function's answer.
    Scalar,
    /// As `Scalar`, but an error is given to the function (`ISERROR`).
    Errors,
    /// A range, array or value, taken whole, its cells worked out.
    Range,
    /// A reference, whose cells are not read (`ROWS`, `OFFSET`).
    Reference,
}

#[derive(Clone, Copy)]
pub(super) enum Imp {
    Eager(fn(&mut Call) -> Result<Operand>),
    /// Works out only the arguments it needs: done by the evaluator's tasks.
    Lazy(Lazy),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Lazy {
    If,
    Ifs,
    IfError,
    IfNa,
    Switch,
    Choose,
}

/// The category a function is listed under, as Excel's Insert Function lists it: array
/// functions are Lookup & Reference's (SEQUENCE Math & Trig's), and the functions Excel keeps
/// only for older workbooks (STDEV, RANK, CEILING…) are Compatibility's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub enum FunctionCategory {
    Math,
    Statistical,
    Logical,
    Text,
    Lookup,
    Date,
    Info,
    Financial,
    Engineering,
    Compatibility,
}

/// A function, as the app lists it: as Google Sheets' help describes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct FunctionInfo {
    pub name: String,
    pub category: FunctionCategory,
    /// How a call is written, optional arguments in brackets: `SUM(value1, [value2, …])`.
    pub syntax: String,
    pub description: String,
}

/// Every function formulas can call, by category and then name as the table lists them.
pub fn function_catalog() -> Vec<FunctionInfo> {
    SPECS
        .iter()
        .map(|spec| FunctionInfo {
            name: spec.name.to_owned(),
            category: spec.category,
            syntax: spec.syntax.to_owned(),
            description: spec.description.to_owned(),
        })
        .collect()
}

pub(super) struct Spec {
    name: &'static str,
    category: FunctionCategory,
    min: usize,
    max: usize,
    /// The arguments, one letter each (`s` scalar, `e` scalar with errors, `r` range,
    /// `R` reference), then after `|` those that repeat.
    params: &'static str,
    pub(super) imp: Imp,
    syntax: &'static str,
    description: &'static str,
    pub(super) volatile: bool,
    /// Its references are computed, so what it reads is known only by evaluating it.
    pub(super) dynamic: bool,
    /// Its arguments are evaluated as arrays, as inside `ARRAYFORMULA`.
    pub(super) arrays: bool,
}

const MANY: usize = usize::MAX;

impl Spec {
    pub(super) fn accepts(&self, n: usize) -> bool {
        (self.min..=self.max).contains(&n)
    }

    const fn volatile(mut self) -> Self {
        self.volatile = true;
        self
    }

    const fn dynamic(mut self) -> Self {
        self.dynamic = true;
        self
    }

    const fn arrays(mut self) -> Self {
        self.arrays = true;
        self
    }
}

#[allow(clippy::too_many_arguments)]
const fn spec(
    category: FunctionCategory,
    name: &'static str,
    min: usize,
    max: usize,
    params: &'static str,
    imp: fn(&mut Call) -> Result<Operand>,
    syntax: &'static str,
    description: &'static str,
) -> Spec {
    Spec {
        name,
        category,
        min,
        max,
        params,
        imp: Imp::Eager(imp),
        syntax,
        description,
        volatile: false,
        dynamic: false,
        arrays: false,
    }
}

const fn lazy(
    category: FunctionCategory,
    name: &'static str,
    min: usize,
    max: usize,
    imp: Lazy,
    syntax: &'static str,
    description: &'static str,
) -> Spec {
    Spec {
        name,
        category,
        min,
        max,
        params: "|e",
        imp: Imp::Lazy(imp),
        syntax,
        description,
        volatile: false,
        dynamic: false,
        arrays: false,
    }
}

impl Function {
    const UNKNOWN: Self = Self(u16::MAX);

    pub(super) fn named(name: &str) -> Self {
        SPECS
            .iter()
            .position(|spec| spec.name.eq_ignore_ascii_case(name))
            .and_then(|i| u16::try_from(i).ok())
            .map_or(Self::UNKNOWN, Self)
    }

    pub(super) fn name(self) -> Option<&'static str> {
        self.spec().map(|spec| spec.name)
    }

    pub(super) fn spec(self) -> Option<&'static Spec> {
        SPECS.get(usize::from(self.0))
    }

    pub(super) fn param(self, i: usize) -> Param {
        let Some(spec) = self.spec() else {
            return Param::Range;
        };
        let (fixed, repeat) = spec.params.split_once('|').unwrap_or((spec.params, ""));
        let letter = if i < fixed.len() {
            fixed.as_bytes()[i]
        } else if repeat.is_empty() {
            b'r'
        } else {
            repeat.as_bytes()[(i - fixed.len()) % repeat.len()]
        };
        match letter {
            b's' => Param::Scalar,
            b'e' => Param::Errors,
            b'R' => Param::Reference,
            _ => Param::Range,
        }
    }
}

/// A function's arguments, with what it may read.
pub(super) struct Call<'a, 'b> {
    pub(super) args: Vec<Operand>,
    pub(super) book: &'a Book<'b>,
    /// The formula's own cell.
    pub(super) place: Place,
    pub(super) array_mode: bool,
    pub(super) random: &'a mut Random,
    /// Where the cell links to, set by `HYPERLINK`.
    pub(super) link: &'a mut Option<String>,
}

impl Call<'_, '_> {
    pub(super) fn len(&self) -> usize {
        self.args.len()
    }

    pub(super) fn has(&self, i: usize) -> bool {
        i < self.args.len()
    }

    /// A one-value argument, errors included.
    pub(super) fn value(&self, i: usize) -> Value {
        match &self.args[i] {
            Operand::Value(value) | Operand::Cell(value) => value.clone(),
            Operand::Array(array) => array.values[0].clone(),
            Operand::Range(area) | Operand::Ref(area) => self.book.value(Place {
                sheet: area.sheet,
                at: area.first,
            }),
        }
    }

    pub(super) fn num(&self, i: usize) -> Result<f64> {
        number(&self.value(i))
    }

    pub(super) fn num_or(&self, i: usize, default: f64) -> Result<f64> {
        if self.has(i) {
            self.num(i)
        } else {
            Ok(default)
        }
    }

    pub(super) fn text(&self, i: usize) -> Result<String> {
        to_text(self.value(i))
    }

    pub(super) fn truth(&self, i: usize) -> Result<bool> {
        truth(&self.value(i))
    }

    pub(super) fn truth_or(&self, i: usize, default: bool) -> Result<bool> {
        if self.has(i) {
            self.truth(i)
        } else {
            Ok(default)
        }
    }

    pub(super) fn grid(&self, i: usize) -> Grid {
        match &self.args[i] {
            Operand::Value(value) => Grid::Value(value.clone()),
            Operand::Cell(value) => Grid::Cell(value.clone()),
            // A whole row or column stops where the sheet's contents do.
            Operand::Range(area) | Operand::Ref(area) => Grid::Range(self.book.limit(*area)),
            Operand::Array(array) => Grid::Array(array.clone()),
        }
    }

    /// The range an argument refers to, as written: a whole column has all the sheet's rows.
    pub(super) fn written_area(&self, i: usize) -> Option<Area> {
        match &self.args[i] {
            Operand::Range(area) | Operand::Ref(area) => Some(*area),
            _ => None,
        }
    }

    pub(super) fn grids(&self, from: usize) -> impl Iterator<Item = Grid> + '_ {
        (from..self.len()).map(|i| self.grid(i))
    }
}

/// A function's answer of one value.
pub(super) fn val(result: Result<Value>) -> Result<Operand> {
    result.map(Operand::Value)
}

pub(super) fn num(n: f64) -> Result<Operand> {
    val(super::eval::finite(n))
}

pub(super) fn array(array: Array) -> Operand {
    if array.values.len() == 1 {
        Operand::Value(array.values.into_iter().next().expect("one value"))
    } else {
        Operand::Array(Rc::new(array))
    }
}

/// A range, array or value a function takes whole.
#[derive(Debug, Clone)]
pub(super) enum Grid {
    Range(Area),
    Array(Rc<Array>),
    /// A value given directly.
    Value(Value),
    /// A value read through a one-cell reference.
    Cell(Value),
}

impl Grid {
    pub(super) fn rows(&self) -> usize {
        match self {
            Self::Range(area) => area.rows() as usize,
            Self::Array(array) => array.rows,
            _ => 1,
        }
    }

    pub(super) fn cols(&self) -> usize {
        match self {
            Self::Range(area) => area.cols() as usize,
            Self::Array(array) => array.cols,
            _ => 1,
        }
    }

    pub(super) fn size(&self) -> usize {
        self.rows().saturating_mul(self.cols())
    }

    pub(super) fn get(&self, book: &Book, row: usize, col: usize) -> Value {
        match self {
            Self::Range(area) => book.value(Place {
                sheet: area.sheet,
                at: CellRef {
                    row: area.first.row + row as u32,
                    col: area.first.col + col as u32,
                },
            }),
            Self::Array(array) => array.get(row, col).clone(),
            Self::Value(value) | Self::Cell(value) => value.clone(),
        }
    }

    /// Streams non-empty values without allocating intermediate `Vec<Item>` buffers.
    pub(super) fn visit_values<E>(
        &self,
        book: &Book,
        mut f: impl FnMut(&Value) -> std::result::Result<(), E>,
    ) -> std::result::Result<(), E> {
        match self {
            Self::Range(area) => book.visit_values(*area, f),
            Self::Array(array) => {
                for value in &array.values {
                    if !matches!(value, Value::Empty) {
                        f(value)?;
                    }
                }
                Ok(())
            }
            Self::Value(Value::Empty) | Self::Cell(Value::Empty) => Ok(()),
            Self::Value(value) | Self::Cell(value) => f(value),
        }
    }

    /// The values that are not empty.
    pub(super) fn values(&self, book: &Book) -> Vec<Value> {
        let mut out = Vec::new();
        let _ = self.visit_values(book, |value| {
            out.push(value.clone());
            Ok::<(), ()>(())
        });
        out
    }

    /// Its rows and columns that can hold anything: a whole column stops at the sheet's end.
    pub(super) fn used(&self, book: &Book) -> (usize, usize) {
        match self {
            Self::Range(area) => {
                let used = book.limit(*area);
                (used.rows() as usize, used.cols() as usize)
            }
            _ => (self.rows(), self.cols()),
        }
    }

    /// All its values, as an array: a whole column stops at the sheet's end.
    pub(super) fn to_array(&self, book: &Book) -> Result<Rc<Array>> {
        match self {
            Self::Range(area) => materialize(*area, book).map(Rc::new),
            Self::Array(array) => Ok(array.clone()),
            Self::Value(value) | Self::Cell(value) => {
                if let Value::Error(code) = value {
                    return Err(*code);
                }
                Ok(super::eval::single(value.clone()))
            }
        }
    }
}

/// The values of a range, as an array. A range that reaches the sheet's last row or column
/// stops at the sheet's size, as Sheets' `A2:A` stops at the grid's end.
pub(super) fn materialize(area: Area, book: &Book) -> Result<Array> {
    let used = book.limit(area);
    let (rows, cols) = (used.rows() as usize, used.cols() as usize);
    if rows.saturating_mul(cols) > super::eval::MAX_ARRAY {
        return Err(Code::Number);
    }
    let mut values = vec![Value::Empty; rows * cols];
    for (at, value) in book.cells_in(used).iter() {
        let r = (at.row - used.first.row) as usize;
        let c = (at.col - used.first.col) as usize;
        values[r * cols + c] = value.clone();
    }
    Array::new(rows, cols, values)
}

/// Random numbers for `RAND`: the same workbook, clock and edits give the same numbers.
#[derive(Debug)]
pub(super) struct Random {
    state: u64,
}

impl Random {
    pub(super) fn new(seed: u64, place: Place) -> Self {
        let place =
            (place.sheet as u64) << 52 ^ u64::from(place.at.row) << 20 ^ u64::from(place.at.col);
        Self {
            state: seed ^ place.wrapping_mul(0x9E37_79B9_7F4A_7C15),
        }
    }

    /// A number in [0, 1), by `SplitMix64`.
    pub(super) fn next(&mut self) -> f64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        // The top 53 bits are exactly representable.
        #[allow(clippy::cast_precision_loss)]
        let fraction = (z >> 11) as f64 / (1u64 << 53) as f64;
        fraction
    }
}

/// A whole number argument as an index or count, when it is one that fits.
#[allow(clippy::cast_sign_loss)]
pub(super) fn whole(n: f64) -> Option<usize> {
    let n = n.trunc();
    (0.0..4_294_967_296.0).contains(&n).then_some(n as usize)
}

/// A whole number, already checked to be within the sheet, as a row or column.
#[allow(clippy::cast_sign_loss)]
pub(super) fn coordinate(n: f64) -> u32 {
    n.max(0.0) as u32
}

use FunctionCategory::{
    Compatibility, Date, Engineering, Financial, Info, Logical, Lookup, Math, Statistical, Text,
};

static SPECS: &[Spec] = &[
    // Math
    spec(Math, "SUBTOTAL", 2, MANY, "s|r", stats::subtotal, "SUBTOTAL(function_num, ref1, [ref2, …])", "Aggregates visible cells, excluding nested subtotals."),
    spec(Math, "SUM", 1, MANY, "|r", math::sum, "SUM(value1, [value2, …])", "Returns the sum of a series of numbers and/or cells."),
    spec(Math, "SUMIF", 2, 3, "rsr", math::sumif, "SUMIF(range, criterion, [sum_range])", "Returns a conditional sum across a range."),
    spec(Math, "SUMIFS", 3, MANY, "rrs|rs", math::sumifs, "SUMIFS(sum_range, criteria_range1, criterion1, [criteria_range2, criterion2, …])", "Returns the sum of a range depending on multiple criteria."),
    spec(Math, "SUMPRODUCT", 1, MANY, "|r", math::sumproduct, "SUMPRODUCT(array1, [array2, …])", "Calculates the sum of the products of corresponding entries in two equal-sized arrays or ranges.").arrays(),
    spec(Math, "PRODUCT", 1, MANY, "|r", math::product, "PRODUCT(factor1, [factor2, …])", "Returns the result of multiplying a series of numbers together."),
    spec(Math, "ROUND", 1, 2, "ss", math::round, "ROUND(value, [places])", "Rounds a number to a certain number of decimal places according to standard rules."),
    spec(Math, "ROUNDUP", 1, 2, "ss", math::roundup, "ROUNDUP(value, [places])", "Rounds a number to a certain number of decimal places, always rounding up to the next valid increment."),
    spec(Math, "ROUNDDOWN", 1, 2, "ss", math::rounddown, "ROUNDDOWN(value, [places])", "Rounds a number to a certain number of decimal places, always rounding down to the next valid increment."),
    spec(Math, "INT", 1, 1, "s", math::int, "INT(value)", "Rounds a number down to the nearest integer that is less than or equal to it."),
    spec(Math, "TRUNC", 1, 2, "ss", math::trunc, "TRUNC(value, [places])", "Truncates a number to a certain number of significant digits by omitting less significant digits."),
    spec(Math, "MOD", 2, 2, "ss", math::modulo, "MOD(dividend, divisor)", "Returns the result of the modulo operator, the remainder after a division operation."),
    spec(Math, "POWER", 2, 2, "ss", math::power, "POWER(base, exponent)", "Returns a number raised to a power."),
    spec(Math, "SQRT", 1, 1, "s", math::sqrt, "SQRT(value)", "Returns the positive square root of a positive number."),
    spec(Math, "ABS", 1, 1, "s", math::abs, "ABS(value)", "Returns the absolute value of a number."),
    spec(Math, "SIGN", 1, 1, "s", math::sign, "SIGN(value)", "Given an input number, returns -1 if it is negative, 1 if positive, and 0 if it is zero."),
    spec(Math, "MROUND", 2, 2, "ss", math::mround, "MROUND(value, factor)", "Rounds one number to the nearest integer multiple of another."),
    spec(Math, "EXP", 1, 1, "s", math::exp, "EXP(exponent)", "Returns Euler's number, e (~2.718) raised to a power."),
    spec(Math, "LN", 1, 1, "s", math::ln, "LN(value)", "Returns the logarithm of a number, base e (Euler's number)."),
    spec(Math, "LOG", 1, 2, "ss", math::log, "LOG(value, [base])", "Returns the logarithm of a number given a base."),
    spec(Math, "LOG10", 1, 1, "s", math::log10, "LOG10(value)", "Returns the logarithm of a number, base 10."),
    spec(Math, "PI", 0, 0, "", math::pi, "PI()", "Returns the value of Pi to 14 decimal places."),
    spec(Math, "RAND", 0, 0, "", math::rand, "RAND()", "Returns a random number between 0 inclusive and 1 exclusive.").volatile(),
    spec(Math, "RANDBETWEEN", 2, 2, "ss", math::randbetween, "RANDBETWEEN(low, high)", "Returns a uniformly random integer between two values, inclusive.").volatile(),
    spec(Math, "QUOTIENT", 2, 2, "ss", math::quotient, "QUOTIENT(dividend, divisor)", "Returns one number divided by another, without the remainder."),
    spec(Math, "GCD", 1, MANY, "|r", math::gcd, "GCD(value1, [value2, …])", "Returns the greatest common divisor of one or more integers."),
    spec(Math, "LCM", 1, MANY, "|r", math::lcm, "LCM(value1, [value2, …])", "Returns the least common multiple of one or more integers."),
    spec(Math, "FACT", 1, 1, "s", math::fact, "FACT(value)", "Returns the factorial of a number."),
    spec(Math, "SIN", 1, 1, "s", math::sin, "SIN(angle)", "Returns the sine of an angle provided in radians."),
    spec(Math, "COS", 1, 1, "s", math::cos, "COS(angle)", "Returns the cosine of an angle provided in radians."),
    spec(Math, "TAN", 1, 1, "s", math::tan, "TAN(angle)", "Returns the tangent of an angle provided in radians."),
    spec(Math, "ASIN", 1, 1, "s", math::asin, "ASIN(value)", "Returns the inverse sine of a value, in radians."),
    spec(Math, "ACOS", 1, 1, "s", math::acos, "ACOS(value)", "Returns the inverse cosine of a value, in radians."),
    spec(Math, "ATAN", 1, 1, "s", math::atan, "ATAN(value)", "Returns the inverse tangent of a value, in radians."),
    spec(Math, "ATAN2", 2, 2, "ss", math::atan2, "ATAN2(x, y)", "Returns the angle between the x-axis and a line segment from the origin (0,0) to specified coordinate pair (x,y), in radians."),
    spec(Math, "DEGREES", 1, 1, "s", math::degrees, "DEGREES(angle)", "Converts an angle value in radians to degrees."),
    spec(Math, "RADIANS", 1, 1, "s", math::radians, "RADIANS(angle)", "Converts an angle value in degrees to radians."),
    spec(Math, "EVEN", 1, 1, "s", math::even, "EVEN(value)", "Rounds a number up to the nearest even integer."),
    spec(Math, "ODD", 1, 1, "s", math::odd, "ODD(value)", "Rounds a number up to the nearest odd integer."),
    spec(Math, "SEQUENCE", 1, 4, "ssss", array::sequence, "SEQUENCE(rows, [columns], [start], [step])", "Returns an array of sequential numbers, such as 1, 2, 3, 4."),
    // Statistical
    spec(Statistical, "AVERAGE", 1, MANY, "|r", stats::average, "AVERAGE(value1, [value2, …])", "Returns the numerical average value in a dataset, ignoring text."),
    spec(Statistical, "AVERAGEA", 1, MANY, "|r", stats::averagea, "AVERAGEA(value1, [value2, …])", "Returns the numerical average value in a dataset."),
    spec(Statistical, "AVERAGEIF", 2, 3, "rsr", stats::averageif, "AVERAGEIF(criteria_range, criterion, [average_range])", "Returns the average of a range depending on criteria."),
    spec(Statistical, "AVERAGEIFS", 3, MANY, "rrs|rs", stats::averageifs, "AVERAGEIFS(average_range, criteria_range1, criterion1, [criteria_range2, criterion2, …])", "Returns the average of a range depending on multiple criteria."),
    spec(Statistical, "COUNT", 1, MANY, "|r", stats::count, "COUNT(value1, [value2, …])", "Returns a count of the number of numeric values in a dataset."),
    spec(Statistical, "COUNTA", 1, MANY, "|r", stats::counta, "COUNTA(value1, [value2, …])", "Returns a count of the number of values in a dataset."),
    spec(Statistical, "COUNTBLANK", 1, 1, "r", stats::countblank, "COUNTBLANK(range)", "Returns the number of empty cells in a given range."),
    spec(Statistical, "COUNTIF", 2, 2, "rs", stats::countif, "COUNTIF(range, criterion)", "Returns a conditional count across a range."),
    spec(Statistical, "COUNTIFS", 2, MANY, "|rs", stats::countifs, "COUNTIFS(criteria_range1, criterion1, [criteria_range2, criterion2, …])", "Returns the count of a range depending on multiple criteria."),
    spec(Statistical, "MAX", 1, MANY, "|r", stats::max, "MAX(value1, [value2, …])", "Returns the maximum value in a numeric dataset."),
    spec(Statistical, "MAXA", 1, MANY, "|r", stats::maxa, "MAXA(value1, [value2, …])", "Returns the maximum numeric value in a dataset."),
    spec(Statistical, "MAXIFS", 3, MANY, "rrs|rs", stats::maxifs, "MAXIFS(range, criteria_range1, criterion1, [criteria_range2, criterion2, …])", "Returns the maximum value in a range of cells, filtered by a set of criteria."),
    spec(Statistical, "MIN", 1, MANY, "|r", stats::min, "MIN(value1, [value2, …])", "Returns the minimum value in a numeric dataset."),
    spec(Statistical, "MINA", 1, MANY, "|r", stats::mina, "MINA(value1, [value2, …])", "Returns the minimum numeric value in a dataset."),
    spec(Statistical, "MINIFS", 3, MANY, "rrs|rs", stats::minifs, "MINIFS(range, criteria_range1, criterion1, [criteria_range2, criterion2, …])", "Returns the minimum value in a range of cells, filtered by a set of criteria."),
    spec(Statistical, "MEDIAN", 1, MANY, "|r", stats::median, "MEDIAN(value1, [value2, …])", "Returns the median value in a numeric dataset."),
    spec(Statistical, "LARGE", 2, 2, "rs", stats::large, "LARGE(data, n)", "Returns the nth largest element from a data set, where n is user-defined."),
    spec(Statistical, "SMALL", 2, 2, "rs", stats::small, "SMALL(data, n)", "Returns the nth smallest element from a data set, where n is user-defined."),
    spec(Statistical, "CORREL", 2, 2, "rr", stats::correl, "CORREL(data_y, data_x)", "Calculates r, the Pearson product-moment correlation coefficient of a dataset."),
    // Logical
    lazy(Logical, "IF", 2, 3, Lazy::If, "IF(logical_expression, value_if_true, [value_if_false])", "Returns one value if a logical expression is TRUE and another if it is FALSE."),
    lazy(Logical, "IFS", 2, MANY, Lazy::Ifs, "IFS(condition1, value1, [condition2, value2, …])", "Evaluates multiple conditions and returns a value that corresponds to the first true condition."),
    lazy(Logical, "IFERROR", 1, 2, Lazy::IfError, "IFERROR(value, [value_if_error])", "Returns the first argument if it is not an error value, otherwise returns the second argument if present, or a blank if the second argument is absent."),
    lazy(Logical, "IFNA", 2, 2, Lazy::IfNa, "IFNA(value, value_if_na)", "Evaluates a value. If the value is an #N/A error, returns the specified value."),
    spec(Logical, "AND", 1, MANY, "|r", logic::and, "AND(logical_expression1, [logical_expression2, …])", "Returns true if all of the provided arguments are logically true, and false if any of the provided arguments are logically false."),
    spec(Logical, "OR", 1, MANY, "|r", logic::or, "OR(logical_expression1, [logical_expression2, …])", "Returns true if any of the provided arguments are logically true, and false if all of the provided arguments are logically false."),
    spec(Logical, "NOT", 1, 1, "s", logic::not, "NOT(logical_expression)", "Returns the opposite of a logical value: NOT(TRUE) returns FALSE; NOT(FALSE) returns TRUE."),
    spec(Logical, "XOR", 1, MANY, "|r", logic::xor, "XOR(logical_expression1, [logical_expression2, …])", "Returns TRUE if an odd number of the provided arguments are logically true, and FALSE otherwise."),
    lazy(Logical, "SWITCH", 3, MANY, Lazy::Switch, "SWITCH(expression, case1, value1, [default or case2, value2], …)", "Tests an expression against a list of cases and returns the corresponding value of the first matching case, with an optional default value if nothing else is met."),
    spec(Logical, "TRUE", 0, 0, "", logic::true_, "TRUE()", "Returns the logical value TRUE."),
    spec(Logical, "FALSE", 0, 0, "", logic::false_, "FALSE()", "Returns the logical value FALSE."),
    // Text
    spec(Text, "CONCATENATE", 1, MANY, "|r", text::concatenate, "CONCATENATE(string1, [string2, …])", "Appends strings to one another."),
    spec(Text, "CONCAT", 2, 2, "ss", text::concat, "CONCAT(value1, value2)", "Returns the concatenation of two values."),
    spec(Text, "TEXTJOIN", 3, MANY, "ss|r", text::textjoin, "TEXTJOIN(delimiter, ignore_empty, text1, [text2, …])", "Combines the text from multiple strings and/or arrays, with a specifiable delimiter separating the different texts."),
    spec(Text, "LEFT", 1, 2, "ss", text::left, "LEFT(string, [number_of_characters])", "Returns a substring from the beginning of a specified string."),
    spec(Text, "RIGHT", 1, 2, "ss", text::right, "RIGHT(string, [number_of_characters])", "Returns a substring from the end of a specified string."),
    spec(Text, "MID", 3, 3, "sss", text::mid, "MID(string, starting_at, extract_length)", "Returns a segment of a string."),
    spec(Text, "LEN", 1, 1, "s", text::len, "LEN(text)", "Returns the length of a string."),
    spec(Text, "LOWER", 1, 1, "s", text::lower, "LOWER(text)", "Converts a specified string to lowercase."),
    spec(Text, "UPPER", 1, 1, "s", text::upper, "UPPER(text)", "Converts a specified string to uppercase."),
    spec(Text, "PROPER", 1, 1, "s", text::proper, "PROPER(text_to_capitalize)", "Capitalizes each word in a specified string."),
    spec(Text, "TRIM", 1, 1, "s", text::trim, "TRIM(text)", "Removes leading, trailing, and repeated spaces in text."),
    spec(Text, "CLEAN", 1, 1, "s", text::clean, "CLEAN(text)", "Returns the text with the non-printable ASCII characters removed."),
    spec(Text, "SUBSTITUTE", 3, 4, "ssss", text::substitute, "SUBSTITUTE(text_to_search, search_for, replace_with, [occurrence_number])", "Replaces existing text with new text in a string."),
    spec(Text, "REPLACE", 4, 4, "ssss", text::replace, "REPLACE(text, position, length, new_text)", "Replaces part of a text string with a different text string."),
    spec(Text, "FIND", 2, 3, "sss", text::find, "FIND(search_for, text_to_search, [starting_at])", "Returns the position at which a string is first found within text, case-sensitive."),
    spec(Text, "SEARCH", 2, 3, "sss", text::search, "SEARCH(search_for, text_to_search, [starting_at])", "Returns the position at which a string is first found within text, ignoring case."),
    spec(Text, "REPT", 2, 2, "ss", text::rept, "REPT(text_to_repeat, number_of_repetitions)", "Returns specified text repeated a number of times."),
    spec(Text, "EXACT", 2, 2, "ss", text::exact, "EXACT(string1, string2)", "Tests whether two strings are identical."),
    spec(Text, "VALUE", 1, 1, "s", text::value, "VALUE(text)", "Converts a string in any of the date, time or number formats that Google Sheets understands into a number."),
    spec(Text, "TEXT", 2, 2, "ss", text::text, "TEXT(number, format)", "Converts a number into text according to a specified format."),
    spec(Text, "CHAR", 1, 1, "s", text::char, "CHAR(table_number)", "Converts a number into a character according to the current Unicode table."),
    spec(Text, "CODE", 1, 1, "s", text::code, "CODE(string)", "Returns the numeric Unicode map value of the first character in the string provided."),
    spec(Text, "SPLIT", 2, 4, "ssss", text::split, "SPLIT(text, delimiter, [split_by_each], [remove_empty_text])", "Divides text around a specified character or string, and puts each fragment into a separate cell in the row."),
    spec(Text, "T", 1, 1, "s", info::t, "T(value)", "Returns string arguments as text."),
    // Lookup
    spec(Lookup, "VLOOKUP", 3, 4, "srss", lookup::vlookup, "VLOOKUP(search_key, range, index, [is_sorted])", "Vertical lookup. Searches down the first column of a range for a key and returns the value of a specified cell in the row found."),
    spec(Lookup, "HLOOKUP", 3, 4, "srss", lookup::hlookup, "HLOOKUP(search_key, range, index, [is_sorted])", "Horizontal lookup. Searches across the first row of a range for a key and returns the value of a specified cell in the column found."),
    spec(Lookup, "LOOKUP", 2, 3, "srr", lookup::lookup, "LOOKUP(search_key, search_range|search_result_array, [result_range])", "Looks through a sorted row or column for a key and returns the value of the cell in a result range located in the same position as the search row or column."),
    spec(Lookup, "INDEX", 1, 3, "Rss", lookup::index, "INDEX(reference, [row], [column])", "Returns the content of a cell, specified by row and column offset."),
    spec(Lookup, "MATCH", 2, 3, "srs", lookup::match_, "MATCH(search_key, range, [search_type])", "Returns the relative position of an item in a range that matches a specified value."),
    spec(Lookup, "XLOOKUP", 3, 6, "srrrss", lookup::xlookup, "XLOOKUP(search_key, lookup_range, result_range, [missing_value], [match_mode], [search_mode])", "Returns the values in the result range based on the position where a match was found in the lookup range. If no match is found, it returns the closest match."),
    spec(Lookup, "XMATCH", 2, 4, "srss", lookup::xmatch, "XMATCH(search_key, lookup_range, [match_mode], [search_mode])", "Returns the relative position of an item in an array or range that matches a specified value."),
    lazy(Lookup, "CHOOSE", 2, MANY, Lazy::Choose, "CHOOSE(index, choice1, [choice2, …])", "Returns an element from a list of choices based on index."),
    spec(Lookup, "ROW", 0, 1, "R", lookup::row, "ROW([cell_reference])", "Returns the row number of a specified cell."),
    spec(Lookup, "COLUMN", 0, 1, "R", lookup::column, "COLUMN([cell_reference])", "Returns the column number of a specified cell, with A=1."),
    spec(Lookup, "ROWS", 1, 1, "R", lookup::rows, "ROWS(range)", "Returns the number of rows in a specified array or range."),
    spec(Lookup, "COLUMNS", 1, 1, "R", lookup::columns, "COLUMNS(range)", "Returns the number of columns in a specified array or range."),
    spec(Lookup, "ADDRESS", 2, 5, "sssss", lookup::address, "ADDRESS(row, column, [absolute_relative_mode], [use_a1_notation], [sheet])", "Returns a cell reference as a string."),
    spec(Lookup, "INDIRECT", 1, 2, "ss", lookup::indirect, "INDIRECT(cell_reference_as_string, [is_A1_notation])", "Returns a cell reference specified by a string.").dynamic(),
    spec(Lookup, "OFFSET", 3, 5, "Rssss", lookup::offset, "OFFSET(cell_reference, offset_rows, offset_columns, [height], [width])", "Returns a range reference shifted a specified number of rows and columns from a starting cell reference.").dynamic(),
    spec(Lookup, "HYPERLINK", 1, 2, "ss", text::hyperlink, "HYPERLINK(url, [link_label])", "Creates a hyperlink inside a cell."),
    spec(Lookup, "UNIQUE", 1, 3, "rss", array::unique, "UNIQUE(range, [by_column], [exactly_once])", "Returns unique rows in the provided source range, discarding duplicates. Rows are returned in the order in which they first appear in the source range.").arrays(),
    spec(Lookup, "SORT", 1, MANY, "r|rs", array::sort, "SORT(range, sort_column, is_ascending, [sort_column2, is_ascending2, …])", "Sorts the rows of a given array or range by the values in one or more columns.").arrays(),
    spec(Lookup, "FILTER", 2, MANY, "|r", array::filter, "FILTER(range, condition1, [condition2, …])", "Returns a filtered version of the source range, returning only rows or columns that meet the specified conditions.").arrays(),
    spec(Lookup, "TRANSPOSE", 1, 1, "r", array::transpose, "TRANSPOSE(array_or_range)", "Transposes the rows and columns of an array or range of cells.").arrays(),
    spec(Lookup, "ARRAYFORMULA", 1, 1, "r", array::arrayformula, "ARRAYFORMULA(array_formula)", "Enables the display of values returned from an array formula into multiple rows and/or columns and the use of non-array functions with arrays.").arrays(),
    // Date
    spec(Date, "DATE", 3, 3, "sss", date::date, "DATE(year, month, day)", "Converts a provided year, month, and day into a date."),
    spec(Date, "TIME", 3, 3, "sss", date::time, "TIME(hour, minute, second)", "Converts a provided hour, minute, and second into a time."),
    spec(Date, "TODAY", 0, 0, "", date::today, "TODAY()", "Returns the current date as a date value.").volatile(),
    spec(Date, "NOW", 0, 0, "", date::now, "NOW()", "Returns the current date and time as a date value.").volatile(),
    spec(Date, "YEAR", 1, 1, "s", date::year, "YEAR(date)", "Returns the year specified by a given date."),
    spec(Date, "MONTH", 1, 1, "s", date::month, "MONTH(date)", "Returns the month of the year a specific date falls in, in numeric format."),
    spec(Date, "DAY", 1, 1, "s", date::day, "DAY(date)", "Returns the day of the month that a specific date falls on, in numeric format."),
    spec(Date, "HOUR", 1, 1, "s", date::hour, "HOUR(time)", "Returns the hour component of a specific time, in numeric format."),
    spec(Date, "MINUTE", 1, 1, "s", date::minute, "MINUTE(time)", "Returns the minute component of a specific time, in numeric format."),
    spec(Date, "SECOND", 1, 1, "s", date::second, "SECOND(time)", "Returns the second component of a specific time, in numeric format."),
    spec(Date, "WEEKDAY", 1, 2, "ss", date::weekday, "WEEKDAY(date, [type])", "Returns a number representing the day of the week of the date provided."),
    spec(Date, "WEEKNUM", 1, 2, "ss", date::weeknum, "WEEKNUM(date, [type])", "Returns a number representing the week of the year where the provided date falls."),
    spec(Date, "EDATE", 2, 2, "ss", date::edate, "EDATE(start_date, months)", "Returns a date a specified number of months before or after another date."),
    spec(Date, "EOMONTH", 2, 2, "ss", date::eomonth, "EOMONTH(start_date, months)", "Returns a date representing the last day of a month which falls a specified number of months before or after another date."),
    spec(Date, "DATEDIF", 3, 3, "sss", date::datedif, "DATEDIF(start_date, end_date, unit)", "Calculates the number of days, months, or years between two dates."),
    spec(Date, "DAYS", 2, 2, "ss", date::days, "DAYS(end_date, start_date)", "Returns the number of days between two dates."),
    spec(Date, "NETWORKDAYS", 2, 3, "ssr", date::networkdays, "NETWORKDAYS(start_date, end_date, [holidays])", "Returns the number of net working days between two provided days."),
    spec(Date, "WORKDAY", 2, 3, "ssr", date::workday, "WORKDAY(start_date, num_days, [holidays])", "Calculates the end date after a specified number of working days."),
    spec(Date, "DATEVALUE", 1, 1, "s", date::datevalue, "DATEVALUE(date_string)", "Converts a provided date string in a known format to a date value."),
    spec(Date, "TIMEVALUE", 1, 1, "s", date::timevalue, "TIMEVALUE(time_string)", "Returns the fraction of a 24-hour day the time represents."),
    // Info
    spec(Info, "ISBLANK", 1, 1, "e", info::isblank, "ISBLANK(value)", "Checks whether the referenced cell is empty."),
    spec(Info, "ISNUMBER", 1, 1, "e", info::isnumber, "ISNUMBER(value)", "Checks whether a value is a number."),
    spec(Info, "ISTEXT", 1, 1, "e", info::istext, "ISTEXT(value)", "Checks whether a value is text."),
    spec(Info, "ISLOGICAL", 1, 1, "e", info::islogical, "ISLOGICAL(value)", "Checks whether a value is TRUE or FALSE."),
    spec(Info, "ISERROR", 1, 1, "e", info::iserror, "ISERROR(value)", "Checks whether a value is an error."),
    spec(Info, "ISERR", 1, 1, "e", info::iserr, "ISERR(value)", "Checks whether a value is an error other than #N/A."),
    spec(Info, "ISNA", 1, 1, "e", info::isna, "ISNA(value)", "Checks whether a value is the error #N/A."),
    spec(Info, "ISEVEN", 1, 1, "s", info::iseven, "ISEVEN(value)", "Checks whether the provided value is even."),
    spec(Info, "ISODD", 1, 1, "s", info::isodd, "ISODD(value)", "Checks whether the provided value is odd."),
    spec(Info, "N", 1, 1, "s", info::n, "N(value)", "Returns the argument provided as a number."),
    spec(Info, "NA", 0, 0, "", info::na, "NA()", "Returns the \"value not available\" error, #N/A."),
    spec(Info, "TYPE", 1, 1, "r", info::type_, "TYPE(value)", "Returns a number associated with the type of data passed into the function."),
    spec(Info, "ERROR.TYPE", 1, 1, "e", info::error_type, "ERROR.TYPE(reference)", "Returns a number corresponding to the error value in a different cell."),
    // Financial
    spec(Financial, "PMT", 3, 5, "sssss", financial::pmt, "PMT(rate, number_of_periods, present_value, [future_value], [end_or_beginning])", "Calculates the periodic payment for an annuity investment based on constant-amount periodic payments and a constant interest rate."),
    spec(Financial, "FV", 3, 5, "sssss", financial::fv, "FV(rate, number_of_periods, payment_amount, [present_value], [end_or_beginning])", "Calculates the future value of an annuity investment based on constant-amount periodic payments and a constant interest rate."),
    spec(Financial, "PV", 3, 5, "sssss", financial::pv, "PV(rate, number_of_periods, payment_amount, [future_value], [end_or_beginning])", "Calculates the present value of an annuity investment based on constant-amount periodic payments and a constant interest rate."),
    spec(Financial, "NPV", 2, MANY, "s|r", financial::npv, "NPV(discount, cashflow1, [cashflow2, …])", "Calculates the net present value of an investment based on a series of periodic cash flows and a discount rate."),
    spec(Financial, "IRR", 1, 2, "rs", financial::irr, "IRR(cashflow_amounts, [rate_guess])", "Calculates the internal rate of return on an investment based on a series of periodic cash flows."),
    spec(Financial, "RATE", 3, 6, "ssssss", financial::rate, "RATE(number_of_periods, payment_per_period, present_value, [future_value], [end_or_beginning], [rate_guess])", "Calculates the interest rate of an annuity investment based on constant-amount periodic payments and the assumption of a constant interest rate."),
    spec(Financial, "NPER", 3, 5, "sssss", financial::nper, "NPER(rate, payment_amount, present_value, [future_value], [end_or_beginning])", "Calculates the number of payment periods for an investment based on constant-amount periodic payments and a constant interest rate."),
    // Engineering
    spec(Engineering, "BIN2DEC", 1, 1, "s", engineering::bin2dec, "BIN2DEC(number)", "Converts a binary number to decimal."),
    spec(Engineering, "BIN2HEX", 1, 2, "ss", engineering::bin2hex, "BIN2HEX(number, [places])", "Converts a binary number to hexadecimal."),
    spec(Engineering, "BIN2OCT", 1, 2, "ss", engineering::bin2oct, "BIN2OCT(number, [places])", "Converts a binary number to octal."),
    spec(Engineering, "BITAND", 2, 2, "ss", engineering::bitand, "BITAND(number1, number2)", "Applies bitwise AND to two nonnegative integers."),
    spec(Engineering, "BITLSHIFT", 2, 2, "ss", engineering::bitlshift, "BITLSHIFT(number, shift_amount)", "Shifts the bits of an integer to the left."),
    spec(Engineering, "BITOR", 2, 2, "ss", engineering::bitor, "BITOR(number1, number2)", "Applies bitwise OR to two nonnegative integers."),
    spec(Engineering, "BITRSHIFT", 2, 2, "ss", engineering::bitrshift, "BITRSHIFT(number, shift_amount)", "Shifts the bits of an integer to the right."),
    spec(Engineering, "BITXOR", 2, 2, "ss", engineering::bitxor, "BITXOR(number1, number2)", "Applies bitwise XOR to two nonnegative integers."),
    spec(Engineering, "COMPLEX", 2, 3, "sss", engineering::complex, "COMPLEX(real, imaginary, [suffix])", "Combines real and imaginary components into a complex number."),
    spec(Engineering, "CONVERT", 3, 3, "sss", engineering::convert, "CONVERT(number, from_unit, to_unit)", "Converts a quantity between units of the same kind."),
    spec(Engineering, "DEC2BIN", 1, 2, "ss", engineering::dec2bin, "DEC2BIN(number, [places])", "Converts a decimal number to binary."),
    spec(Engineering, "DEC2HEX", 1, 2, "ss", engineering::dec2hex, "DEC2HEX(number, [places])", "Converts a decimal number to hexadecimal."),
    spec(Engineering, "DEC2OCT", 1, 2, "ss", engineering::dec2oct, "DEC2OCT(number, [places])", "Converts a decimal number to octal."),
    spec(Engineering, "DELTA", 1, 2, "ss", engineering::delta, "DELTA(number1, [number2])", "Tests whether two numbers are equal."),
    spec(Engineering, "ERF", 1, 2, "ss", engineering::erf, "ERF(lower_limit, [upper_limit])", "Integrates the error function over an interval."),
    spec(Engineering, "ERF.PRECISE", 1, 1, "s", engineering::erf, "ERF.PRECISE(x)", "Evaluates the error function."),
    spec(Engineering, "ERFC", 1, 1, "s", engineering::erfc, "ERFC(x)", "Evaluates the complementary error function."),
    spec(Engineering, "ERFC.PRECISE", 1, 1, "s", engineering::erfc, "ERFC.PRECISE(x)", "Evaluates the complementary error function."),
    spec(Engineering, "GESTEP", 1, 2, "ss", engineering::gestep, "GESTEP(number, [step])", "Tests whether a number meets or exceeds a threshold."),
    spec(Engineering, "HEX2BIN", 1, 2, "ss", engineering::hex2bin, "HEX2BIN(number, [places])", "Converts a hexadecimal number to binary."),
    spec(Engineering, "HEX2DEC", 1, 1, "s", engineering::hex2dec, "HEX2DEC(number)", "Converts a hexadecimal number to decimal."),
    spec(Engineering, "HEX2OCT", 1, 2, "ss", engineering::hex2oct, "HEX2OCT(number, [places])", "Converts a hexadecimal number to octal."),
    spec(Engineering, "IMABS", 1, 1, "s", engineering::imabs, "IMABS(number)", "Finds the magnitude of a complex number."),
    spec(Engineering, "IMAGINARY", 1, 1, "s", engineering::imaginary, "IMAGINARY(number)", "Finds the imaginary component of a complex number."),
    spec(Engineering, "IMARGUMENT", 1, 1, "s", engineering::imargument, "IMARGUMENT(number)", "Finds the angle in radians of a complex number."),
    spec(Engineering, "IMCONJUGATE", 1, 1, "s", engineering::imconjugate, "IMCONJUGATE(number)", "Finds the conjugate of a complex number."),
    spec(Engineering, "IMCOS", 1, 1, "s", engineering::imcos, "IMCOS(number)", "Finds the cosine of a complex number."),
    spec(Engineering, "IMCOSH", 1, 1, "s", engineering::imcosh, "IMCOSH(number)", "Finds the hyperbolic cosine of a complex number."),
    spec(Engineering, "IMCOT", 1, 1, "s", engineering::imcot, "IMCOT(number)", "Finds the cotangent of a complex number."),
    spec(Engineering, "IMCSC", 1, 1, "s", engineering::imcsc, "IMCSC(number)", "Finds the cosecant of a complex number."),
    spec(Engineering, "IMCSCH", 1, 1, "s", engineering::imcsch, "IMCSCH(number)", "Finds the hyperbolic cosecant of a complex number."),
    spec(Engineering, "IMDIV", 2, 2, "ss", engineering::imdiv, "IMDIV(numerator, denominator)", "Divides two complex numbers."),
    spec(Engineering, "IMEXP", 1, 1, "s", engineering::imexp, "IMEXP(number)", "Finds the exponential of a complex number."),
    spec(Engineering, "IMLN", 1, 1, "s", engineering::imln, "IMLN(number)", "Finds the natural logarithm of a complex number."),
    spec(Engineering, "IMLOG10", 1, 1, "s", engineering::imlog10, "IMLOG10(number)", "Finds the base-10 logarithm of a complex number."),
    spec(Engineering, "IMLOG2", 1, 1, "s", engineering::imlog2, "IMLOG2(number)", "Finds the base-2 logarithm of a complex number."),
    spec(Engineering, "IMPOWER", 2, 2, "ss", engineering::impower, "IMPOWER(number, power)", "Raises a complex number to a real power."),
    spec(Engineering, "IMPRODUCT", 1, 255, "|r", engineering::improduct, "IMPRODUCT(number1, [number2, …])", "Multiplies a series of complex numbers."),
    spec(Engineering, "IMREAL", 1, 1, "s", engineering::imreal, "IMREAL(number)", "Finds the real component of a complex number."),
    spec(Engineering, "IMSEC", 1, 1, "s", engineering::imsec, "IMSEC(number)", "Finds the secant of a complex number."),
    spec(Engineering, "IMSECH", 1, 1, "s", engineering::imsech, "IMSECH(number)", "Finds the hyperbolic secant of a complex number."),
    spec(Engineering, "IMSIN", 1, 1, "s", engineering::imsin, "IMSIN(number)", "Finds the sine of a complex number."),
    spec(Engineering, "IMSINH", 1, 1, "s", engineering::imsinh, "IMSINH(number)", "Finds the hyperbolic sine of a complex number."),
    spec(Engineering, "IMSQRT", 1, 1, "s", engineering::imsqrt, "IMSQRT(number)", "Finds the principal square root of a complex number."),
    spec(Engineering, "IMSUB", 2, 2, "ss", engineering::imsub, "IMSUB(number1, number2)", "Subtracts one complex number from another."),
    spec(Engineering, "IMSUM", 1, 255, "|r", engineering::imsum, "IMSUM(number1, [number2, …])", "Adds a series of complex numbers."),
    spec(Engineering, "IMTAN", 1, 1, "s", engineering::imtan, "IMTAN(number)", "Finds the tangent of a complex number."),
    spec(Engineering, "OCT2BIN", 1, 2, "ss", engineering::oct2bin, "OCT2BIN(number, [places])", "Converts a octal number to binary."),
    spec(Engineering, "OCT2DEC", 1, 1, "s", engineering::oct2dec, "OCT2DEC(number)", "Converts a octal number to decimal."),
    spec(Engineering, "OCT2HEX", 1, 2, "ss", engineering::oct2hex, "OCT2HEX(number, [places])", "Converts a octal number to hexadecimal."),
    // Compatibility
    spec(Compatibility, "CEILING", 1, 2, "ss", math::ceiling, "CEILING(value, [factor])", "Rounds a number up to the nearest integer multiple of specified significance."),
    spec(Compatibility, "FLOOR", 1, 2, "ss", math::floor, "FLOOR(value, [factor])", "Rounds a number down to the nearest integer multiple of specified significance."),
    spec(Compatibility, "MODE", 1, MANY, "|r", stats::mode, "MODE(value1, [value2, …])", "Returns the most commonly occurring value in a dataset."),
    spec(Compatibility, "RANK", 2, 3, "srs", stats::rank, "RANK(value, data, [is_ascending])", "Returns the rank of a specified value in a dataset."),
    spec(Compatibility, "STDEV", 1, MANY, "|r", stats::stdev, "STDEV(value1, [value2, …])", "Calculates the standard deviation based on a sample."),
    spec(Compatibility, "STDEVP", 1, MANY, "|r", stats::stdevp, "STDEVP(value1, [value2, …])", "Calculates the standard deviation based on an entire population."),
    spec(Compatibility, "VAR", 1, MANY, "|r", stats::var, "VAR(value1, [value2, …])", "Calculates the variance based on a sample."),
    spec(Compatibility, "VARP", 1, MANY, "|r", stats::varp, "VARP(value1, [value2, …])", "Calculates the variance based on an entire population."),
    spec(Compatibility, "PERCENTILE", 2, 2, "rs", stats::percentile, "PERCENTILE(data, percentile)", "Returns the value at a given percentile of a dataset."),
    spec(Compatibility, "QUARTILE", 2, 2, "rs", stats::quartile, "QUARTILE(data, quartile_number)", "Returns a value nearest to a specified quartile of a dataset."),
];
