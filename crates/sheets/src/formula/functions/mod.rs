//! The function library: what each function computes, how its arguments are taken, and the
//! catalogue the app shows.

mod array;
mod bessel;
mod bond;
mod criteria;
mod database;
pub(super) mod date;
mod distribution;
mod engineering;
mod financial;
mod info;
mod logic;
mod lookup;
mod math;
mod matrix;
mod pivot;
mod regex;
mod regression;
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
    Let,
    Lambda,
    Helper(Helper),
    Group(bool),
    If,
    Ifs,
    IfError,
    IfNa,
    Switch,
    Choose,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Helper {
    Map,
    Scan,
    Reduce,
    ByRow,
    ByCol,
    MakeArray,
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
    Database,
}

/// A function as listed in the app's Excel catalog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct FunctionInfo {
    pub name: String,
    pub category: FunctionCategory,
    /// How a call is written, optional arguments in brackets: `SUM(number1, [number2], …)`.
    pub syntax: String,
    pub description: String,
}

/// The functions shown in the Excel catalog, in library order.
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
    /// Its arguments are evaluated as arrays.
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
    pub(super) const UNKNOWN: Self = Self(u16::MAX);

    pub(super) fn named(name: &str) -> Self {
        static INDEX: std::sync::OnceLock<Box<[(&'static str, u16)]>> = std::sync::OnceLock::new();
        if !name.is_ascii() {
            return Self::UNKNOWN;
        }
        let table = INDEX.get_or_init(|| {
            let mut entries: Vec<(&'static str, u16)> = SPECS
                .iter()
                .enumerate()
                .filter_map(|(i, spec)| Some((spec.name, u16::try_from(i).ok()?)))
                .collect();
            usual_ooxml::sort::sort_by(&mut entries, |a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
            entries.into_boxed_slice()
        });
        let target = name.as_bytes();
        table
            .binary_search_by(|&(spec_name, _)| {
                let a = spec_name.as_bytes();
                let len = a.len().min(target.len());
                for i in 0..len {
                    let cmp = a[i].cmp(&target[i].to_ascii_uppercase());
                    if cmp != std::cmp::Ordering::Equal {
                        return cmp;
                    }
                }
                a.len().cmp(&target.len())
            })
            .map_or(Self::UNKNOWN, |pos| Self(table[pos].1))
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
            Operand::Closure(_) | Operand::Builtin(_) => Value::Error(Code::Calc),
            Operand::Omitted => Value::Empty,
            Operand::Union(_) => Value::Error(Code::Value),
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
        self.grid_of(&self.args[i])
    }

    pub(super) fn grid_of(&self, operand: &Operand) -> Grid {
        match operand {
            Operand::Value(value) => Grid::Value(value.clone()),
            Operand::Cell(value) => Grid::Cell(value.clone()),
            // A whole row or column stops where the sheet's contents do.
            Operand::Range(area) | Operand::Ref(area) => Grid::Range(self.book.limit(*area)),
            Operand::Array(array) => Grid::Array(array.clone()),
            Operand::Closure(_) | Operand::Builtin(_) => Grid::Value(Value::Error(Code::Calc)),
            Operand::Omitted => Grid::Value(Value::Empty),
            Operand::Union(_) => Grid::Value(Value::Error(Code::Value)),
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
        self.args
            .get(from..)
            .unwrap_or_default()
            .iter()
            .flat_map(|arg| match arg {
                Operand::Union(items) => items.as_ref(),
                other => std::slice::from_ref(other),
            })
            .map(|arg| self.grid_of(arg))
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
    spec(FunctionCategory::Database, "DSUM", 3, 3, "rrr", database::dsum, "DSUM(database, field, criteria)", "Adds the numbers in the field (column) of records in the database that match the conditions you specify."),
    spec(FunctionCategory::Database, "DAVERAGE", 3, 3, "rrr", database::daverage, "DAVERAGE(database, field, criteria)", "Averages the values in a column in a list or database that match conditions you specify."),
    spec(FunctionCategory::Database, "DCOUNT", 3, 3, "rrr", database::dcount, "DCOUNT(database, field, criteria)", "Counts the cells containing numbers in the field (column) of records in the database that match the conditions you specify."),
    spec(FunctionCategory::Database, "DCOUNTA", 3, 3, "rrr", database::dcounta, "DCOUNTA(database, field, criteria)", "Counts nonblank cells in the field (column) of records in the database that match the conditions you specify."),
    spec(FunctionCategory::Database, "DMAX", 3, 3, "rrr", database::dmax, "DMAX(database, field, criteria)", "Returns the largest number in the field (column) of records in the database that match the conditions you specify."),
    spec(FunctionCategory::Database, "DMIN", 3, 3, "rrr", database::dmin, "DMIN(database, field, criteria)", "Returns the smallest number in the field (column) of records in the database that match the conditions you specify."),
    spec(FunctionCategory::Database, "DPRODUCT", 3, 3, "rrr", database::dproduct, "DPRODUCT(database, field, criteria)", "Multiplies the values in the field (column) of records in the database that match the conditions you specify."),
    spec(FunctionCategory::Database, "DSTDEV", 3, 3, "rrr", database::dstdev, "DSTDEV(database, field, criteria)", "Estimates the standard deviation based on a sample from selected database entries."),
    spec(FunctionCategory::Database, "DSTDEVP", 3, 3, "rrr", database::dstdevp, "DSTDEVP(database, field, criteria)", "Calculates the standard deviation based on the entire population of selected database entries."),
    spec(FunctionCategory::Database, "DVAR", 3, 3, "rrr", database::dvar, "DVAR(database, field, criteria)", "Estimates variance based on a sample from selected database entries."),
    spec(FunctionCategory::Database, "DVARP", 3, 3, "rrr", database::dvarp, "DVARP(database, field, criteria)", "Calculates variance based on the entire population of selected database entries."),
    spec(FunctionCategory::Database, "DGET", 3, 3, "rrr", database::dget, "DGET(database, field, criteria)", "Extracts from a database a single record that matches the conditions you specify."),
    // Math
    spec(Math, "SUBTOTAL", 2, MANY, "s|r", stats::subtotal, "SUBTOTAL(function_num, ref1, [ref2], …)", "Returns a subtotal in a list or database, ignoring other subtotals."),
    spec(Math, "SUM", 1, MANY, "|r", math::sum, "SUM(number1, [number2], …)", "Adds all the numbers in a range of cells."),
    spec(Math, "SUMIF", 2, 3, "rsr", math::sumif, "SUMIF(range, criteria, [sum_range])", "Adds cells that meet one criterion."),
    spec(Math, "SUMIFS", 3, MANY, "rrs|rs", math::sumifs, "SUMIFS(sum_range, criteria_range1, criteria1, [criteria_range2, criteria2, …])", "Adds cells that meet multiple criteria."),
    spec(Math, "SUMPRODUCT", 1, MANY, "|r", math::sumproduct, "SUMPRODUCT(array1, [array2], …)", "Calculates the sum of the products of corresponding entries in two equal-sized arrays or ranges.").arrays(),
    spec(Math, "PRODUCT", 1, MANY, "|r", math::product, "PRODUCT(number1, [number2], …)", "Multiplies the numbers supplied as arguments."),
    spec(Math, "ROUND", 1, 2, "ss", math::round, "ROUND(number, num_digits)", "Rounds a number to the specified number of digits."),
    spec(Math, "ROUNDUP", 1, 2, "ss", math::roundup, "ROUNDUP(number, num_digits)", "Rounds a number away from zero."),
    spec(Math, "ROUNDDOWN", 1, 2, "ss", math::rounddown, "ROUNDDOWN(number, num_digits)", "Rounds a number toward zero."),
    spec(Math, "INT", 1, 1, "s", math::int, "INT(number)", "Rounds a number down to the nearest integer that is less than or equal to it."),
    spec(Math, "TRUNC", 1, 2, "ss", math::trunc, "TRUNC(number, [num_digits])", "Truncates a number to a certain number of significant digits by omitting less significant digits."),
    spec(Math, "MOD", 2, 2, "ss", math::modulo, "MOD(number, divisor)", "Returns the result of the modulo operator, the remainder after a division operation."),
    spec(Math, "POWER", 2, 2, "ss", math::power, "POWER(number, power)", "Returns a number raised to a power."),
    spec(Math, "SQRT", 1, 1, "s", math::sqrt, "SQRT(number)", "Returns the positive square root of a positive number."),
    spec(Math, "ABS", 1, 1, "s", math::abs, "ABS(number)", "Returns the absolute value of a number."),
    spec(Math, "SIGN", 1, 1, "s", math::sign, "SIGN(number)", "Given an input number, returns -1 if it is negative, 1 if positive, and 0 if it is zero."),
    spec(Math, "MROUND", 2, 2, "ss", math::mround, "MROUND(number, multiple)", "Rounds one number to the nearest integer multiple of another."),
    spec(Math, "EXP", 1, 1, "s", math::exp, "EXP(number)", "Returns Euler's number, e (~2.718) raised to a power."),
    spec(Math, "LN", 1, 1, "s", math::ln, "LN(number)", "Returns the logarithm of a number, base e (Euler's number)."),
    spec(Math, "LOG", 1, 2, "ss", math::log, "LOG(number, [base])", "Returns the logarithm of a number given a base."),
    spec(Math, "LOG10", 1, 1, "s", math::log10, "LOG10(number)", "Returns the logarithm of a number, base 10."),
    spec(Math, "PI", 0, 0, "", math::pi, "PI()", "Returns the value of Pi to 14 decimal places."),
    spec(Math, "RAND", 0, 0, "", math::rand, "RAND()", "Returns a random number between 0 inclusive and 1 exclusive.").volatile(),
    spec(Math, "RANDBETWEEN", 2, 2, "ss", math::randbetween, "RANDBETWEEN(bottom, top)", "Returns a uniformly random integer between two values, inclusive.").volatile(),
    spec(Math, "QUOTIENT", 2, 2, "ss", math::quotient, "QUOTIENT(numerator, denominator)", "Returns one number divided by another, without the remainder."),
    spec(Math, "GCD", 1, MANY, "|r", math::gcd, "GCD(number1, [number2], …)", "Returns the greatest common divisor of one or more integers."),
    spec(Math, "LCM", 1, MANY, "|r", math::lcm, "LCM(number1, [number2], …)", "Returns the least common multiple of one or more integers."),
    spec(Math, "FACT", 1, 1, "s", math::fact, "FACT(number)", "Returns the factorial of a number."),
    spec(Math, "SIN", 1, 1, "s", math::sin, "SIN(number)", "Returns the sine of an angle provided in radians."),
    spec(Math, "COS", 1, 1, "s", math::cos, "COS(number)", "Returns the cosine of an angle provided in radians."),
    spec(Math, "TAN", 1, 1, "s", math::tan, "TAN(number)", "Returns the tangent of an angle provided in radians."),
    spec(Math, "ASIN", 1, 1, "s", math::asin, "ASIN(number)", "Returns the inverse sine of a value, in radians."),
    spec(Math, "ACOS", 1, 1, "s", math::acos, "ACOS(number)", "Returns the inverse cosine of a value, in radians."),
    spec(Math, "ATAN", 1, 1, "s", math::atan, "ATAN(number)", "Returns the inverse tangent of a value, in radians."),
    spec(Math, "ATAN2", 2, 2, "ss", math::atan2, "ATAN2(x_num, y_num)", "Returns the angle between the x-axis and a line segment from the origin (0,0) to specified coordinate pair (x,y), in radians."),
    spec(Math, "DEGREES", 1, 1, "s", math::degrees, "DEGREES(angle)", "Converts an angle value in radians to degrees."),
    spec(Math, "RADIANS", 1, 1, "s", math::radians, "RADIANS(angle)", "Converts an angle value in degrees to radians."),
    spec(Math, "EVEN", 1, 1, "s", math::even, "EVEN(number)", "Rounds a number up to the nearest even integer."),
    spec(Math, "ODD", 1, 1, "s", math::odd, "ODD(number)", "Rounds a number up to the nearest odd integer."),
    spec(Math, "SEQUENCE", 1, 4, "ssss", array::sequence, "SEQUENCE(rows, [columns], [start], [step])", "Returns an array of sequential numbers, such as 1, 2, 3, 4."),
    spec(Math, "SINH", 1, 1, "s", math::sinh, "SINH(number)", "Returns the hyperbolic sine of a number."),
    spec(Math, "COSH", 1, 1, "s", math::cosh, "COSH(number)", "Returns the hyperbolic cosine of a number."),
    spec(Math, "TANH", 1, 1, "s", math::tanh, "TANH(number)", "Returns the hyperbolic tangent of a number."),
    spec(Math, "ASINH", 1, 1, "s", math::asinh, "ASINH(number)", "Returns the inverse hyperbolic sine of a number."),
    spec(Math, "ACOSH", 1, 1, "s", math::acosh, "ACOSH(number)", "Returns the inverse hyperbolic cosine of a number."),
    spec(Math, "ATANH", 1, 1, "s", math::atanh, "ATANH(number)", "Returns the inverse hyperbolic tangent of a number."),
    spec(Math, "SEC", 1, 1, "s", math::sec, "SEC(number)", "Returns the secant of an angle."),
    spec(Math, "CSC", 1, 1, "s", math::csc, "CSC(number)", "Returns the cosecant of an angle."),
    spec(Math, "COT", 1, 1, "s", math::cot, "COT(number)", "Returns the cotangent of an angle."),
    spec(Math, "SECH", 1, 1, "s", math::sech, "SECH(number)", "Returns the hyperbolic secant of an angle."),
    spec(Math, "CSCH", 1, 1, "s", math::csch, "CSCH(number)", "Returns the hyperbolic cosecant of an angle."),
    spec(Math, "COTH", 1, 1, "s", math::coth, "COTH(number)", "Returns the hyperbolic cotangent of a number."),
    spec(Math, "ACOT", 1, 1, "s", math::acot, "ACOT(number)", "Returns the arccotangent of a number, in radians in the range 0 to Pi."),
    spec(Math, "ACOTH", 1, 1, "s", math::acoth, "ACOTH(number)", "Returns the inverse hyperbolic cotangent of a number."),
    spec(Math, "SUMSQ", 1, 255, "|r", math::sumsq, "SUMSQ(number1, [number2], …)", "Returns the sum of the squares of the arguments. The arguments can be numbers, arrays, names, or references to cells that contain numbers."),
    spec(Math, "SUMX2MY2", 2, 2, "rr", math::sumx2my2, "SUMX2MY2(array_x, array_y)", "Sums the differences between the squares of two corresponding ranges or arrays."),
    spec(Math, "SUMX2PY2", 2, 2, "rr", math::sumx2py2, "SUMX2PY2(array_x, array_y)", "Returns the sum total of the sums of squares of numbers in two corresponding ranges or arrays."),
    spec(Math, "SUMXMY2", 2, 2, "rr", math::sumxmy2, "SUMXMY2(array_x, array_y)", "Sums the squares of the differences in two corresponding ranges or arrays."),
    spec(Math, "SQRTPI", 1, 1, "s", math::sqrtpi, "SQRTPI(number)", "Returns the square root of (number * Pi)."),
    spec(Math, "FACTDOUBLE", 1, 1, "s", math::factdouble, "FACTDOUBLE(number)", "Returns the double factorial of a number."),
    spec(Math, "COMBIN", 2, 2, "ss", math::combin, "COMBIN(number, number_chosen)", "Returns the number of combinations for a given number of items."),
    spec(Math, "COMBINA", 2, 2, "ss", math::combina, "COMBINA(number, number_chosen)", "Returns the number of combinations with repetitions for a given number of items."),
    spec(Math, "MULTINOMIAL", 1, 255, "|r", math::multinomial, "MULTINOMIAL(number1, [number2], …)", "Returns the multinomial of a set of numbers."),
    spec(Math, "SERIESSUM", 4, 4, "sssr", math::seriessum, "SERIESSUM(x, n, m, coefficients)", "Returns the sum of a power series based on the formula."),
    spec(Math, "CEILING.MATH", 1, 3, "sss", math::ceiling_math, "CEILING.MATH(number, [significance], [mode])", "Rounds a number up, to the nearest integer or to the nearest multiple of significance."),
    spec(Math, "FLOOR.MATH", 1, 3, "sss", math::floor_math, "FLOOR.MATH(number, [significance], [mode])", "Rounds a number down, to the nearest integer or to the nearest multiple of significance."),
    spec(Math, "CEILING.PRECISE", 1, 2, "ss", math::ceiling_math, "CEILING.PRECISE(number, [significance])", "Rounds a number up, to the nearest integer or to the nearest multiple of significance."),
    spec(Math, "FLOOR.PRECISE", 1, 2, "ss", math::floor_math, "FLOOR.PRECISE(number, [significance])", "Rounds a number down, to the nearest integer or to the nearest multiple of significance."),
    spec(Math, "ISO.CEILING", 1, 2, "ss", math::ceiling_math, "ISO.CEILING(number, [significance])", "Rounds a number up, to the nearest integer or to the nearest multiple of significance."),
    spec(Math, "BASE", 2, 3, "sss", math::base, "BASE(number, radix, [min_length])", "Converts a number into a text representation with the given radix (base)."),
    spec(Math, "DECIMAL", 2, 2, "ss", math::decimal, "DECIMAL(number, radix)", "Converts a text representation of a number in a given base into a decimal number."),
    spec(Math, "ROMAN", 1, 2, "ss", math::roman, "ROMAN(number, [form])", "Converts an Arabic numeral to Roman, as text."),
    spec(Math, "ARABIC", 1, 1, "s", math::arabic, "ARABIC(text)", "Converts a Roman numeral to Arabic."),
    spec(Math, "MMULT", 2, 2, "rr", matrix::mmult, "MMULT(array1, array2)", "Returns the matrix product of two arrays, an array with the same number of rows as array1 and columns as array2."),
    spec(Math, "MDETERM", 1, 1, "r", matrix::mdeterm, "MDETERM(array)", "Returns the matrix determinant of an array."),
    spec(Math, "MINVERSE", 1, 1, "r", matrix::minverse, "MINVERSE(array)", "Returns the inverse matrix for the matrix stored in an array."),
    spec(Math, "MUNIT", 1, 1, "s", matrix::munit, "MUNIT(dimension)", "Returns the unit matrix for the specified dimension."),
    spec(Math, "RANDARRAY", 0, 5, "sssss", array::randarray, "RANDARRAY([rows], [columns], [min], [max], [integer])", "Returns an array of random numbers.").volatile(),
    spec(Math, "AGGREGATE", 3, 255, "ss|r", stats::aggregate, "AGGREGATE(function_num, options, ref1, [ref2], …)", "Returns an aggregate in a list or database."),
    spec(Math, "PERCENTOF", 2, 2, "rr", math::percentof, "PERCENTOF(data_subset, data_all)", "Returns the percentage of a subset of a given data set."),
    // Statistical
    spec(Statistical, "AVERAGE", 1, MANY, "|r", stats::average, "AVERAGE(number1, [number2], …)", "Returns the arithmetic mean of the numbers."),
    spec(Statistical, "AVERAGEA", 1, MANY, "|r", stats::averagea, "AVERAGEA(value1, [value2], …)", "Averages values, including text and logical values."),
    spec(Statistical, "AVERAGEIF", 2, 3, "rsr", stats::averageif, "AVERAGEIF(range, criteria, [average_range])", "Averages cells that meet one criterion."),
    spec(Statistical, "AVERAGEIFS", 3, MANY, "rrs|rs", stats::averageifs, "AVERAGEIFS(average_range, criteria_range1, criteria1, [criteria_range2, criteria2, …])", "Averages cells that meet multiple criteria."),
    spec(Statistical, "COUNT", 1, MANY, "|r", stats::count, "COUNT(value1, [value2], …)", "Counts cells and arguments that contain numbers."),
    spec(Statistical, "COUNTA", 1, MANY, "|r", stats::counta, "COUNTA(value1, [value2], …)", "Counts cells that contain a value."),
    spec(Statistical, "COUNTBLANK", 1, 1, "r", stats::countblank, "COUNTBLANK(range)", "Returns the number of empty cells in a given range."),
    spec(Statistical, "COUNTIF", 2, 2, "rs", stats::countif, "COUNTIF(range, criteria)", "Counts cells that meet one criterion."),
    spec(Statistical, "COUNTIFS", 2, MANY, "|rs", stats::countifs, "COUNTIFS(criteria_range1, criteria1, [criteria_range2, criteria2, …])", "Counts cells that meet multiple criteria."),
    spec(Statistical, "MAX", 1, MANY, "|r", stats::max, "MAX(number1, [number2], …)", "Returns the largest number."),
    spec(Statistical, "MAXA", 1, MANY, "|r", stats::maxa, "MAXA(value1, [value2], …)", "Returns the largest value, including text and logical values."),
    spec(Statistical, "MAXIFS", 3, MANY, "rrs|rs", stats::maxifs, "MAXIFS(max_range, criteria_range1, criteria1, [criteria_range2, criteria2, …])", "Returns the largest value among cells that meet multiple criteria."),
    spec(Statistical, "MIN", 1, MANY, "|r", stats::min, "MIN(number1, [number2], …)", "Returns the smallest number."),
    spec(Statistical, "MINA", 1, MANY, "|r", stats::mina, "MINA(value1, [value2], …)", "Returns the smallest value, including text and logical values."),
    spec(Statistical, "MINIFS", 3, MANY, "rrs|rs", stats::minifs, "MINIFS(min_range, criteria_range1, criteria1, [criteria_range2, criteria2, …])", "Returns the smallest value among cells that meet multiple criteria."),
    spec(Statistical, "MEDIAN", 1, MANY, "|r", stats::median, "MEDIAN(number1, [number2], …)", "Returns the middle value of a set of numbers."),
    spec(Statistical, "LARGE", 2, 2, "rs", stats::large, "LARGE(array, k)", "Returns the kth largest value in an array."),
    spec(Statistical, "SMALL", 2, 2, "rs", stats::small, "SMALL(array, k)", "Returns the kth smallest value in an array."),
    spec(Statistical, "CORREL", 2, 2, "rr", stats::correl, "CORREL(array1, array2)", "Calculates r, the Pearson product-moment correlation coefficient of a dataset."),
    spec(Statistical, "STDEV.S", 1, 255, "|r", stats::stdev, "STDEV.S(number1, [number2], …)", "Estimates standard deviation based on a sample (ignores logical values and text in the sample)."),
    spec(Statistical, "STDEV.P", 1, 255, "|r", stats::stdevp, "STDEV.P(number1, [number2], …)", "Calculates standard deviation based on the entire population given as arguments (ignores logical values and text)."),
    spec(Statistical, "VAR.S", 1, 255, "|r", stats::var, "VAR.S(number1, [number2], …)", "Estimates variance based on a sample (ignores logical values and text in the sample)."),
    spec(Statistical, "VAR.P", 1, 255, "|r", stats::varp, "VAR.P(number1, [number2], …)", "Calculates variance based on the entire population (ignores logical values and text in the population)."),
    spec(Statistical, "MODE.SNGL", 1, 255, "|r", stats::mode, "MODE.SNGL(number1, [number2], …)", "Returns the most frequently occurring, or repetitive, value in an array or range of data."),
    spec(Statistical, "MODE.MULT", 1, 255, "|r", stats::mode_mult, "MODE.MULT(number1, [number2], …)", "Returns a vertical array of the most frequently occurring, or repetitive, values in an array or range of data.  For a horizontal array, use =TRANSPOSE(MODE.MULT(number1,number2,...))."),
    spec(Statistical, "PERCENTILE.INC", 2, 2, "rs", stats::percentile, "PERCENTILE.INC(array, k)", "Returns the k-th percentile of values in a range, where k is in the range 0..1, inclusive."),
    spec(Statistical, "QUARTILE.INC", 2, 2, "rs", stats::quartile, "QUARTILE.INC(array, quart)", "Returns the quartile of a data set, based on percentile values from 0..1, inclusive."),
    spec(Statistical, "PERCENTILE.EXC", 2, 2, "rs", stats::percentile_exc, "PERCENTILE.EXC(array, k)", "Returns the k-th percentile of values in a range, where k is in the range 0..1, exclusive."),
    spec(Statistical, "QUARTILE.EXC", 2, 2, "rs", stats::quartile_exc, "QUARTILE.EXC(array, quart)", "Returns the quartile of a data set, based on percentile values from 0..1, exclusive."),
    spec(Statistical, "RANK.EQ", 2, 3, "srs", stats::rank, "RANK.EQ(number, ref, [order])", "Returns the rank of a number in a list of numbers: its size relative to other values in the list; if more than one value has the same rank, the top rank of that set of values is returned."),
    spec(Statistical, "RANK.AVG", 2, 3, "srs", stats::rank_avg, "RANK.AVG(number, ref, [order])", "Returns the rank of a number in a list of numbers: its size relative to other values in the list; if more than one value has the same rank, the average rank is returned."),
    spec(Statistical, "GEOMEAN", 1, 255, "|r", stats::geomean, "GEOMEAN(number1, [number2], …)", "Returns the geometric mean of an array or range of positive numeric data."),
    spec(Statistical, "HARMEAN", 1, 255, "|r", stats::harmean, "HARMEAN(number1, [number2], …)", "Returns the harmonic mean of a data set of positive numbers: the reciprocal of the arithmetic mean of reciprocals."),
    spec(Statistical, "SKEW", 1, 255, "|r", stats::skew, "SKEW(number1, [number2], …)", "Returns the skewness of a distribution: a characterization of the degree of asymmetry of a distribution around its mean."),
    spec(Statistical, "SKEW.P", 1, 255, "|r", stats::skew_p, "SKEW.P(number1, [number2], …)", "Returns the skewness of a distribution based on a population: a characterization of the degree of asymmetry of a distribution around its mean."),
    spec(Statistical, "KURT", 1, 255, "|r", stats::kurt, "KURT(number1, [number2], …)", "Returns the kurtosis of a data set."),
    spec(Statistical, "DEVSQ", 1, 255, "|r", stats::devsq, "DEVSQ(number1, [number2], …)", "Returns the sum of squares of deviations of data points from their sample mean."),
    spec(Statistical, "AVEDEV", 1, 255, "|r", stats::avedev, "AVEDEV(number1, [number2], …)", "Returns the average of the absolute deviations of data points from their mean. Arguments can be numbers or names, arrays, or references that contain numbers."),
    spec(Statistical, "PEARSON", 2, 2, "rr", stats::correl, "PEARSON(array1, array2)", "Returns the Pearson product moment correlation coefficient, r."),
    spec(Statistical, "RSQ", 2, 2, "rr", stats::rsq, "RSQ(known_ys, known_xs)", "Returns the square of the Pearson product moment correlation coefficient through the given data points."),
    spec(Statistical, "SLOPE", 2, 2, "rr", stats::slope, "SLOPE(known_ys, known_xs)", "Returns the slope of the linear regression line through the given data points."),
    spec(Statistical, "INTERCEPT", 2, 2, "rr", stats::intercept, "INTERCEPT(known_ys, known_xs)", "Calculates the point at which a line will intersect the y-axis by using a best-fit regression line plotted through the known x-values and y-values."),
    spec(Statistical, "COVARIANCE.S", 2, 2, "rr", stats::covariance_s, "COVARIANCE.S(array1, array2)", "Returns sample covariance, the average of the products of deviations for each data point pair in two data sets."),
    spec(Statistical, "COVARIANCE.P", 2, 2, "rr", stats::covariance_p, "COVARIANCE.P(array1, array2)", "Returns population covariance, the average of the products of deviations for each data point pair in two data sets."),
    spec(Statistical, "STEYX", 2, 2, "rr", stats::steyx, "STEYX(known_ys, known_xs)", "Returns the standard error of the predicted y-value for each x in a regression."),
    spec(Statistical, "FORECAST.LINEAR", 3, 3, "srr", stats::forecast, "FORECAST.LINEAR(x, known_ys, known_xs)", "Calculates, or predicts, a future value along a linear trend by using existing values."),
    spec(Statistical, "FORECAST", 3, 3, "srr", stats::forecast, "FORECAST(x, known_ys, known_xs)", "Calculates, or predicts, a future value along a linear trend by using existing values."),
    spec(Statistical, "FREQUENCY", 2, 2, "rr", stats::frequency, "FREQUENCY(data_array, bins_array)", "Calculates how often values occur within a range of values and then returns a vertical array of numbers having one more element than Bins_array."),
    spec(Statistical, "PROB", 3, 4, "rrss", stats::prob, "PROB(x_range, prob_range, lower_limit, [upper_limit])", "Returns the probability that values in a range are between two limits or equal to a lower limit."),
    spec(Statistical, "VARA", 1, 255, "|r", stats::vara, "VARA(value1, [value2], …)", "Estimates variance based on a sample, including logical values and text. Text and the logical value FALSE have the value 0; the logical value TRUE has the value 1."),
    spec(Statistical, "VARPA", 1, 255, "|r", stats::varpa, "VARPA(value1, [value2], …)", "Calculates variance based on the entire population, including logical values and text. Text and the logical value FALSE have the value 0; the logical value TRUE has the value 1."),
    spec(Statistical, "STDEVA", 1, 255, "|r", stats::stdeva, "STDEVA(value1, [value2], …)", "Estimates standard deviation based on a sample, including logical values and text. Text and the logical value FALSE have the value 0; the logical value TRUE has the value 1."),
    spec(Statistical, "STDEVPA", 1, 255, "|r", stats::stdevpa, "STDEVPA(value1, [value2], …)", "Calculates standard deviation based on an entire population, including logical values and text. Text and the logical value FALSE have the value 0; the logical value TRUE has the value 1."),
    spec(Statistical, "NORM.DIST", 4, 4, "ssss", distribution::norm_dist, "NORM.DIST(x, mean, standard_dev, cumulative)", "Returns the normal distribution for the specified mean and standard deviation."),
    spec(Statistical, "NORM.INV", 3, 3, "sss", distribution::norm_inv, "NORM.INV(probability, mean, standard_dev)", "Returns the inverse of the normal cumulative distribution for the specified mean and standard deviation."),
    spec(Statistical, "NORM.S.DIST", 2, 2, "ss", distribution::norm_s_dist, "NORM.S.DIST(z, cumulative)", "Returns the standard normal distribution (has a mean of zero and a standard deviation of one)."),
    spec(Statistical, "NORM.S.INV", 1, 1, "s", distribution::norm_s_inv, "NORM.S.INV(probability)", "Returns the inverse of the standard normal cumulative distribution (has a mean of zero and a standard deviation of one)."),
    spec(Statistical, "PHI", 1, 1, "s", distribution::phi, "PHI(x)", "Returns the value of the density function for a standard normal distribution."),
    spec(Statistical, "GAUSS", 1, 1, "s", distribution::gauss, "GAUSS(x)", "Returns 0.5 less than the standard normal cumulative distribution."),
    spec(Statistical, "STANDARDIZE", 3, 3, "sss", distribution::standardize, "STANDARDIZE(x, mean, standard_dev)", "Returns a normalized value from a distribution characterized by a mean and standard deviation."),
    spec(Statistical, "FISHER", 1, 1, "s", distribution::fisher, "FISHER(x)", "Returns the Fisher transformation."),
    spec(Statistical, "FISHERINV", 1, 1, "s", distribution::fisherinv, "FISHERINV(y)", "Returns the inverse of the Fisher transformation: if y = FISHER(x), then FISHERINV(y) = x."),
    spec(Statistical, "LOGNORM.DIST", 4, 4, "ssss", distribution::lognorm_dist, "LOGNORM.DIST(x, mean, standard_dev, cumulative)", "Returns the lognormal distribution of x, where ln(x) is normally distributed with parameters Mean and Standard_dev."),
    spec(Statistical, "LOGNORM.INV", 3, 3, "sss", distribution::lognorm_inv, "LOGNORM.INV(probability, mean, standard_dev)", "Returns the inverse of the lognormal cumulative distribution function of x, where ln(x) is normally distributed with parameters Mean and Standard_dev."),
    spec(Statistical, "EXPON.DIST", 3, 3, "sss", distribution::expon_dist, "EXPON.DIST(x, lambda, cumulative)", "Returns the exponential distribution."),
    spec(Statistical, "WEIBULL.DIST", 4, 4, "ssss", distribution::weibull_dist, "WEIBULL.DIST(x, alpha, beta, cumulative)", "Returns the Weibull distribution."),
    spec(Statistical, "GAMMA", 1, 1, "s", distribution::gamma, "GAMMA(x)", "Returns the Gamma function value."),
    spec(Statistical, "GAMMALN", 1, 1, "s", distribution::gammaln, "GAMMALN(x)", "Returns the natural logarithm of the gamma function."),
    spec(Statistical, "GAMMALN.PRECISE", 1, 1, "s", distribution::gammaln, "GAMMALN.PRECISE(x)", "Returns the natural logarithm of the gamma function."),
    spec(Statistical, "GAMMA.DIST", 4, 4, "ssss", distribution::gamma_dist, "GAMMA.DIST(x, alpha, beta, cumulative)", "Returns the gamma distribution."),
    spec(Statistical, "GAMMA.INV", 3, 3, "sss", distribution::gamma_inv, "GAMMA.INV(probability, alpha, beta)", "Returns the inverse of the gamma cumulative distribution: if p = GAMMA.DIST(x,...), then GAMMA.INV(p,...) = x."),
    spec(Statistical, "BETA.DIST", 4, 6, "ssssss", distribution::beta_dist, "BETA.DIST(x, alpha, beta, cumulative, [A], [B])", "Returns the beta probability distribution function."),
    spec(Statistical, "BETA.INV", 3, 5, "sssss", distribution::beta_inv, "BETA.INV(probability, alpha, beta, [A], [B])", "Returns the inverse of the cumulative beta probability density function (BETA.DIST)."),
    spec(Statistical, "T.DIST", 3, 3, "sss", distribution::t_dist, "T.DIST(x, deg_freedom, cumulative)", "Returns the left-tailed Student's t-distribution."),
    spec(Statistical, "T.DIST.RT", 2, 2, "ss", distribution::t_dist_rt, "T.DIST.RT(x, deg_freedom)", "Returns the right-tailed Student's t-distribution."),
    spec(Statistical, "T.DIST.2T", 2, 2, "ss", distribution::t_dist_2t, "T.DIST.2T(x, deg_freedom)", "Returns the two-tailed Student's t-distribution."),
    spec(Statistical, "T.INV", 2, 2, "ss", distribution::t_inv, "T.INV(probability, deg_freedom)", "Returns the left-tailed inverse of the Student's t-distribution."),
    spec(Statistical, "T.INV.2T", 2, 2, "ss", distribution::t_inv_2t, "T.INV.2T(probability, deg_freedom)", "Returns the two-tailed inverse of the Student's t-distribution."),
    spec(Statistical, "CHISQ.DIST", 3, 3, "sss", distribution::chisq_dist, "CHISQ.DIST(x, deg_freedom, cumulative)", "Returns the left-tailed probability of the chi-squared distribution."),
    spec(Statistical, "CHISQ.DIST.RT", 2, 2, "ss", distribution::chisq_dist_rt, "CHISQ.DIST.RT(x, deg_freedom)", "Returns the right-tailed probability of the chi-squared distribution."),
    spec(Statistical, "CHISQ.INV", 2, 2, "ss", distribution::chisq_inv, "CHISQ.INV(probability, deg_freedom)", "Returns the inverse of the left-tailed probability of the chi-squared distribution."),
    spec(Statistical, "CHISQ.INV.RT", 2, 2, "ss", distribution::chisq_inv_rt, "CHISQ.INV.RT(probability, deg_freedom)", "Returns the inverse of the right-tailed probability of the chi-squared distribution."),
    spec(Statistical, "F.DIST", 4, 4, "ssss", distribution::f_dist, "F.DIST(x, deg_freedom1, deg_freedom2, cumulative)", "Returns the (left-tailed) F probability distribution (degree of diversity) for two data sets."),
    spec(Statistical, "F.DIST.RT", 3, 3, "sss", distribution::f_dist_rt, "F.DIST.RT(x, deg_freedom1, deg_freedom2)", "Returns the (right-tailed) F probability distribution (degree of diversity) for two data sets."),
    spec(Statistical, "F.INV", 3, 3, "sss", distribution::f_inv, "F.INV(probability, deg_freedom1, deg_freedom2)", "Returns the inverse of the (left-tailed) F probability distribution: if p = F.DIST(x,...), then F.INV(p,...) = x."),
    spec(Statistical, "F.INV.RT", 3, 3, "sss", distribution::f_inv_rt, "F.INV.RT(probability, deg_freedom1, deg_freedom2)", "Returns the inverse of the (right-tailed) F probability distribution: if p = F.DIST.RT(x,...), then F.INV.RT(p,...) = x."),
    spec(Statistical, "BINOM.DIST", 4, 4, "ssss", distribution::binom_dist, "BINOM.DIST(number_s, trials, probability_s, cumulative)", "Returns the individual term binomial distribution probability."),
    spec(Statistical, "BINOM.DIST.RANGE", 3, 4, "ssss", distribution::binom_dist_range, "BINOM.DIST.RANGE(trials, probability_s, number_s, [number_s2])", "Returns the probability of a trial result using a binomial distribution."),
    spec(Statistical, "BINOM.INV", 3, 3, "sss", distribution::binom_inv, "BINOM.INV(trials, probability_s, alpha)", "Returns the smallest value for which the cumulative binomial distribution is greater than or equal to a criterion value."),
    spec(Statistical, "POISSON.DIST", 3, 3, "sss", distribution::poisson_dist, "POISSON.DIST(x, mean, cumulative)", "Returns the Poisson distribution."),
    spec(Statistical, "CONFIDENCE.NORM", 3, 3, "sss", distribution::confidence_norm, "CONFIDENCE.NORM(alpha, standard_dev, size)", "Returns the confidence interval for a population mean, using a normal distribution."),
    spec(Statistical, "CONFIDENCE.T", 3, 3, "sss", distribution::confidence_t, "CONFIDENCE.T(alpha, standard_dev, size)", "Returns the confidence interval for a population mean, using a Student's T distribution."),
    spec(Statistical, "LINEST", 1, 4, "rrss", regression::linest, "LINEST(known_ys, [known_xs], [const], [stats])", "Returns statistics that describe a linear trend matching known data points, by fitting a straight line using the least squares method."),
    spec(Statistical, "LOGEST", 1, 4, "rrss", regression::logest, "LOGEST(known_ys, [known_xs], [const], [stats])", "Returns statistics that describe an exponential curve matching known data points."),
    spec(Statistical, "TREND", 1, 4, "rrrs", regression::trend, "TREND(known_ys, [known_xs], [new_xs], [const])", "Returns numbers in a linear trend matching known data points, using the least squares method."),
    spec(Statistical, "GROWTH", 1, 4, "rrrs", regression::growth, "GROWTH(known_ys, [known_xs], [new_xs], [const])", "Returns numbers in an exponential growth trend matching known data points."),
    spec(Statistical, "T.TEST", 4, 4, "rrss", distribution::t_test, "T.TEST(array1, array2, tails, type)", "Returns the probability associated with a Student's t-Test."),
    spec(Statistical, "F.TEST", 2, 2, "rr", distribution::f_test, "F.TEST(array1, array2)", "Returns the result of an F-test, the two-tailed probability that the variances in Array1 and Array2 are not significantly different."),
    spec(Statistical, "CHISQ.TEST", 2, 2, "rr", distribution::chisq_test, "CHISQ.TEST(actual_range, expected_range)", "Returns the test for independence: the value from the chi-squared distribution for the statistic and the appropriate degrees of freedom."),
    spec(Statistical, "Z.TEST", 2, 3, "rss", distribution::z_test, "Z.TEST(array, x, [sigma])", "Returns the one-tailed P-value of a z-test."),
    spec(Statistical, "NEGBINOM.DIST", 4, 4, "ssss", distribution::negbinom_dist, "NEGBINOM.DIST(number_f, number_s, probability_s, cumulative)", "Returns the negative binomial distribution, the probability that there will be Number_f failures before the Number_s-th success, with Probability_s probability of a success."),
    spec(Statistical, "HYPGEOM.DIST", 5, 5, "sssss", distribution::hypgeom_dist, "HYPGEOM.DIST(sample_s, number_sample, population_s, number_pop, cumulative)", "Returns the hypergeometric distribution."),
    spec(Statistical, "PERMUT", 2, 2, "ss", distribution::permut, "PERMUT(number, number_chosen)", "Returns the number of permutations for a given number of objects that can be selected from the total objects."),
    spec(Statistical, "PERMUTATIONA", 2, 2, "ss", distribution::permutationa, "PERMUTATIONA(number, number_chosen)", "Returns the number of permutations for a given number of objects (with repetitions) that can be selected from the total objects."),
    spec(Statistical, "TRIMMEAN", 2, 2, "rs", stats::trimmean, "TRIMMEAN(array, percent)", "Returns the mean of the interior portion of a set of data values."),
    spec(Statistical, "PERCENTRANK.INC", 2, 3, "rss", stats::percentrank_inc, "PERCENTRANK.INC(array, x, [significance])", "Returns the rank of a value in a data set as a percentage (0..1, inclusive) of the data set."),
    spec(Statistical, "PERCENTRANK.EXC", 2, 3, "rss", stats::percentrank_exc, "PERCENTRANK.EXC(array, x, [significance])", "Returns the rank of a value in a data set as a percentage (0..1, exclusive) of the data set."),
    // Logical
    lazy(Logical, "IF", 2, 3, Lazy::If, "IF(logical_test, value_if_true, [value_if_false])", "Returns one value when a test is true and another when it is false."),
    lazy(Logical, "IFS", 2, MANY, Lazy::Ifs, "IFS(logical_test1, value_if_true1, [logical_test2, value_if_true2, …])", "Evaluates multiple conditions and returns a value that corresponds to the first true condition."),
    lazy(Logical, "IFERROR", 1, 2, Lazy::IfError, "IFERROR(value, value_if_error)", "Returns the first argument if it is not an error value, otherwise returns the second argument if present, or a blank if the second argument is absent."),
    lazy(Logical, "IFNA", 2, 2, Lazy::IfNa, "IFNA(value, value_if_na)", "Evaluates a value. If the value is an #N/A error, returns the specified value."),
    spec(Logical, "AND", 1, MANY, "|r", logic::and, "AND(logical1, [logical2], …)", "Returns TRUE when all arguments are true."),
    spec(Logical, "OR", 1, MANY, "|r", logic::or, "OR(logical1, [logical2], …)", "Returns TRUE when at least one argument is true."),
    spec(Logical, "NOT", 1, 1, "s", logic::not, "NOT(logical)", "Reverses the logical value of its argument."),
    spec(Logical, "XOR", 1, MANY, "|r", logic::xor, "XOR(logical1, [logical2], …)", "Returns TRUE if an odd number of the provided arguments are logically true, and FALSE otherwise."),
    lazy(Logical, "SWITCH", 3, MANY, Lazy::Switch, "SWITCH(expression, value1, result1, [default_or_value2, result2], …)", "Tests an expression against a list of cases and returns the corresponding value of the first matching case, with an optional default value if nothing else is met."),
    spec(Logical, "TRUE", 0, 0, "", logic::true_, "TRUE()", "Returns the logical value TRUE."),
    spec(Logical, "FALSE", 0, 0, "", logic::false_, "FALSE()", "Returns the logical value FALSE."),
    lazy(Logical, "LET", 3, 253, Lazy::Let, "LET(name1, name_value1, calculation_or_name2, [name_value2, …])", "Assigns calculation results to names. Useful for storing intermediate calculations and values by defining names inside a formula. These names only apply within the scope of the LET function."),
    lazy(Logical, "LAMBDA", 1, 254, Lazy::Lambda, "LAMBDA([parameter1, …], calculation)", "Creates a function value, which can be called within formulas."),
    lazy(Logical, "MAP", 2, 255, Lazy::Helper(Helper::Map), "MAP(array, lambda_or_array2, …)", "Returns an array formed by 'mapping' each value in the array(s) to a new value by applying a lambda to create a new value."),
    lazy(Logical, "REDUCE", 3, 3, Lazy::Helper(Helper::Reduce), "REDUCE([initial_value], array, function)", "Reduces an array to an accumulated value by applying a LAMBDA function to each value and returning the total value in the accumulator."),
    lazy(Logical, "SCAN", 3, 3, Lazy::Helper(Helper::Scan), "SCAN([initial_value], array, function)", "Scans an array by applying a LAMBDA function to each value and returns an array that has each intermediate value."),
    lazy(Logical, "BYROW", 2, 2, Lazy::Helper(Helper::ByRow), "BYROW(array, function)", "Applies a LAMBDA function to each row and returns an array of the results."),
    lazy(Logical, "BYCOL", 2, 2, Lazy::Helper(Helper::ByCol), "BYCOL(array, function)", "Applies a LAMBDA function to each column and returns an array of the results."),
    lazy(Logical, "MAKEARRAY", 3, 3, Lazy::Helper(Helper::MakeArray), "MAKEARRAY(rows, columns, function)", "Returns a calculated array of a specified row and column size, by applying a LAMBDA function."),
    // Text
    spec(Text, "CONCATENATE", 1, MANY, "|r", text::concatenate, "CONCATENATE(text1, [text2], …)", "Joins several text strings into one."),
    spec(Text, "CONCAT", 2, 2, "ss", text::concat, "CONCAT(text1, [text2], …)", "Joins text from ranges or individual strings."),
    spec(Text, "TEXTJOIN", 3, MANY, "ss|r", text::textjoin, "TEXTJOIN(delimiter, ignore_empty, text1, [text2], …)", "Combines the text from multiple strings and/or arrays, with a specifiable delimiter separating the different texts."),
    spec(Text, "LEFT", 1, 2, "ss", text::left, "LEFT(text, [num_chars])", "Returns characters from the beginning of a text string."),
    spec(Text, "RIGHT", 1, 2, "ss", text::right, "RIGHT(text, [num_chars])", "Returns characters from the end of a text string."),
    spec(Text, "MID", 3, 3, "sss", text::mid, "MID(text, start_num, num_chars)", "Returns characters from a specified position in a text string."),
    spec(Text, "LEN", 1, 1, "s", text::len, "LEN(text)", "Returns the length of a string."),
    spec(Text, "LOWER", 1, 1, "s", text::lower, "LOWER(text)", "Converts a specified string to lowercase."),
    spec(Text, "UPPER", 1, 1, "s", text::upper, "UPPER(text)", "Converts a specified string to uppercase."),
    spec(Text, "PROPER", 1, 1, "s", text::proper, "PROPER(text)", "Capitalizes each word in a specified string."),
    spec(Text, "TRIM", 1, 1, "s", text::trim, "TRIM(text)", "Removes leading, trailing, and repeated spaces in text."),
    spec(Text, "CLEAN", 1, 1, "s", text::clean, "CLEAN(text)", "Returns the text with the non-printable ASCII characters removed."),
    spec(Text, "SUBSTITUTE", 3, 4, "ssss", text::substitute, "SUBSTITUTE(text, old_text, new_text, [instance_num])", "Replaces existing text with new text in a string."),
    spec(Text, "REPLACE", 4, 4, "ssss", text::replace, "REPLACE(old_text, start_num, num_chars, new_text)", "Replaces part of a text string with a different text string."),
    spec(Text, "FIND", 2, 3, "sss", text::find, "FIND(find_text, within_text, [start_num])", "Returns the position at which a string is first found within text, case-sensitive."),
    spec(Text, "SEARCH", 2, 3, "sss", text::search, "SEARCH(find_text, within_text, [start_num])", "Returns the position at which a string is first found within text, ignoring case."),
    spec(Text, "REPT", 2, 2, "ss", text::rept, "REPT(text, number_times)", "Returns specified text repeated a number of times."),
    spec(Text, "EXACT", 2, 2, "ss", text::exact, "EXACT(text1, text2)", "Tests whether two strings are identical."),
    spec(Text, "VALUE", 1, 1, "s", text::value, "VALUE(text)", "Converts a string in any of the date, time or number formats that Google Sheets understands into a number."),
    spec(Text, "TEXT", 2, 2, "ss", text::text, "TEXT(value, format_text)", "Converts a number into text according to a specified format."),
    spec(Text, "CHAR", 1, 1, "s", text::char, "CHAR(number)", "Converts a number into a character according to the current Unicode table."),
    spec(Text, "CODE", 1, 1, "s", text::code, "CODE(text)", "Returns the numeric Unicode map value of the first character in the string provided."),
    spec(Text, "T", 1, 1, "s", info::t, "T(value)", "Returns string arguments as text."),
    spec(Text, "TEXTBEFORE", 2, 6, "ssssse", text::textbefore, "TEXTBEFORE(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found])", "Returns text that's before delimiting characters."),
    spec(Text, "TEXTAFTER", 2, 6, "ssssse", text::textafter, "TEXTAFTER(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found])", "Returns text that's after delimiting characters."),
    spec(Text, "TEXTSPLIT", 2, 6, "srrsse", text::textsplit, "TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty], [match_mode], [pad_with])", "Splits text into rows or columns using delimiters."),
    spec(Text, "FIXED", 1, 3, "sss", text::fixed, "FIXED(number, [decimals], [no_commas])", "Rounds a number to the specified number of decimals and returns the result as text with or without commas."),
    spec(Text, "DOLLAR", 1, 2, "ss", text::dollar, "DOLLAR(number, [decimals])", "Converts a number to text, using currency format."),
    spec(Text, "NUMBERVALUE", 1, 3, "sss", text::numbervalue, "NUMBERVALUE(text, [decimal_separator], [group_separator])", "Converts text to number in a locale-independent manner."),
    spec(Text, "UNICODE", 1, 1, "s", text::code, "UNICODE(text)", "Returns the number (code point) corresponding to the first character of the text."),
    spec(Text, "UNICHAR", 1, 1, "s", text::char, "UNICHAR(number)", "Returns the Unicode character referenced by the given numeric value."),
    spec(Text, "VALUETOTEXT", 1, 2, "es", text::valuetotext, "VALUETOTEXT(value, [format])", "Returns a text representation of a value."),
    spec(Text, "ARRAYTOTEXT", 1, 2, "rs", text::arraytotext, "ARRAYTOTEXT(array, [format])", "Returns a text representation of an array."),
    spec(Text, "REGEXTEST", 2, 3, "sss", regex::regextest, "REGEXTEST(text, pattern, [case_sensitivity])", "Checks whether the input matches the pattern, and returns TRUE or FALSE."),
    spec(Text, "REGEXEXTRACT", 2, 4, "ssss", regex::regexextract, "REGEXEXTRACT(text, pattern, [return_mode], [case_sensitivity])", "Extracts substrings of 'text' based on the provided REGEX 'pattern'."),
    spec(Text, "REGEXREPLACE", 3, 5, "sssss", regex::regexreplace, "REGEXREPLACE(text, pattern, replacement, [occurrence], [case_sensitivity])", "Returns 'text', with 'replacement' in place of matches with 'pattern'."),
    spec(Text, "LENB", 1, 1, "s", text::len, "LENB(text)", "Returns the number of characters in a text string. Use with double-byte character sets (DBCS)."),
    spec(Text, "LEFTB", 1, 2, "ss", text::left, "LEFTB(text, [num_bytes])", "Returns the specified number of characters from the start of a text string. Use with double-byte character sets (DBCS)."),
    spec(Text, "RIGHTB", 1, 2, "ss", text::right, "RIGHTB(text, [num_bytes])", "Returns the specified number of characters from the end of a text string. Use with double-byte character sets (DBCS)."),
    spec(Text, "MIDB", 3, 3, "sss", text::mid, "MIDB(text, start_num, num_bytes)", "Returns characters from the middle of a text string, given a starting position and length. Use with double-byte character sets (DBCS)."),
    spec(Text, "REPLACEB", 4, 4, "ssss", text::replace, "REPLACEB(old_text, start_num, num_bytes, new_text)", "Replaces part of a text string with a different text string. Use with double-byte character sets (DBCS)."),
    spec(Text, "FINDB", 2, 3, "sss", text::find, "FINDB(find_text, within_text, [start_num])", "Finds the starting position of one text string within another text string. FINDB is case-sensitive. Use with double-byte character sets (DBCS)."),
    spec(Text, "SEARCHB", 2, 3, "sss", text::search, "SEARCHB(find_text, within_text, [start_num])", "Returns the number of the character at which a specific character or text string is first found, reading left to right (not case-sensitive). Use with double-byte character sets (DBCS)."),
    spec(Text, "ASC", 1, 1, "s", text::character_width, "ASC(text)", "Changes full-width (double-byte) characters to half-width (single-byte) characters. Use with double-byte character sets (DBCS)."),
    spec(Text, "DBCS", 1, 1, "s", text::character_width, "DBCS(text)", "Changes half-width (single-byte) characters within a character string to full-width (double-byte) characters. Use with double-byte character sets (DBCS)."),
    spec(Text, "BAHTTEXT", 1, 1, "s", text::bahttext, "BAHTTEXT(number)", "Converts a number to text (baht)."),
    // Lookup
    spec(Lookup, "VLOOKUP", 3, 4, "srss", lookup::vlookup, "VLOOKUP(lookup_value, table_array, col_index_num, [range_lookup])", "Searches the first column of a table and returns a value from the matching row."),
    spec(Lookup, "HLOOKUP", 3, 4, "srss", lookup::hlookup, "HLOOKUP(lookup_value, table_array, row_index_num, [range_lookup])", "Searches the top row of a table and returns a value from the matching column."),
    spec(Lookup, "LOOKUP", 2, 3, "srr", lookup::lookup, "LOOKUP(lookup_value, lookup_vector, [result_vector])", "Finds a value in a row or column and returns the corresponding value."),
    spec(Lookup, "INDEX", 1, 4, "Rsss", lookup::index, "INDEX(reference, row_num, [column_num], [area_num])", "Returns the value or reference at a position within a range or array."),
    spec(Lookup, "MATCH", 2, 3, "srs", lookup::match_, "MATCH(lookup_value, lookup_array, [match_type])", "Returns the relative position of a match in an array."),
    spec(Lookup, "XLOOKUP", 3, 6, "srrrss", lookup::xlookup, "XLOOKUP(lookup_value, lookup_array, return_array, [if_not_found], [match_mode], [search_mode])", "Looks up a value and returns the corresponding item from a return array."),
    spec(Lookup, "XMATCH", 2, 4, "srss", lookup::xmatch, "XMATCH(lookup_value, lookup_array, [match_mode], [search_mode])", "Returns the relative position of a matching item in an array."),
    lazy(Lookup, "CHOOSE", 2, MANY, Lazy::Choose, "CHOOSE(index_num, value1, [value2], …)", "Returns an element from a list of choices based on index."),
    spec(Lookup, "ROW", 0, 1, "R", lookup::row, "ROW([reference])", "Returns the row numbers of a reference."),
    spec(Lookup, "COLUMN", 0, 1, "R", lookup::column, "COLUMN([reference])", "Returns the column numbers of a reference."),
    spec(Lookup, "ROWS", 1, 1, "R", lookup::rows, "ROWS(array)", "Returns the number of rows in a specified array or range."),
    spec(Lookup, "COLUMNS", 1, 1, "R", lookup::columns, "COLUMNS(array)", "Returns the number of columns in a specified array or range."),
    spec(Lookup, "ADDRESS", 2, 5, "sssss", lookup::address, "ADDRESS(row_num, column_num, [abs_num], [a1], [sheet_text])", "Returns a cell reference as a string."),
    spec(Lookup, "INDIRECT", 1, 2, "ss", lookup::indirect, "INDIRECT(ref_text, [a1])", "Returns a cell reference specified by a string.").dynamic(),
    spec(Lookup, "OFFSET", 3, 5, "Rssss", lookup::offset, "OFFSET(reference, rows, cols, [height], [width])", "Returns a range reference shifted a specified number of rows and columns from a starting cell reference.").dynamic(),
    spec(Lookup, "HYPERLINK", 1, 2, "ss", text::hyperlink, "HYPERLINK(link_location, [friendly_name])", "Creates a hyperlink inside a cell."),
    spec(Lookup, "UNIQUE", 1, 3, "rss", array::unique, "UNIQUE(array, [by_col], [exactly_once])", "Returns unique rows or columns from a range or array.").arrays(),
    spec(Lookup, "SORT", 1, 4, "rsss", array::sort, "SORT(array, [sort_index], [sort_order], [by_col])", "Sorts a range or array by row or column.").arrays(),
    spec(Lookup, "FILTER", 2, 3, "|r", array::filter, "FILTER(array, include, [if_empty])", "Returns the rows or columns that meet the given criteria.").arrays(),
    spec(Lookup, "TRANSPOSE", 1, 1, "r", array::transpose, "TRANSPOSE(array)", "Transposes the rows and columns of an array or range of cells.").arrays(),
    spec(Lookup, "TAKE", 2, 3, "rss", array::take, "TAKE(array, rows, [columns])", "Returns rows or columns from array start or end."),
    spec(Lookup, "DROP", 2, 3, "rss", array::drop, "DROP(array, rows, [columns])", "Drops rows or columns from array start or end."),
    spec(Lookup, "CHOOSECOLS", 2, 254, "|r", array::choosecols, "CHOOSECOLS(array, col_num1, [col_num2], …)", "Returns columns from an array or reference."),
    spec(Lookup, "CHOOSEROWS", 2, 254, "|r", array::chooserows, "CHOOSEROWS(array, row_num1, [row_num2], …)", "Returns rows from an array or reference."),
    spec(Lookup, "HSTACK", 1, 254, "|r", array::hstack, "HSTACK(array1, [array2], …)", "Horizontally stacks arrays into one array."),
    spec(Lookup, "VSTACK", 1, 254, "|r", array::vstack, "VSTACK(array1, [array2], …)", "Vertically stacks arrays into one array."),
    spec(Lookup, "TOCOL", 1, 3, "rss", array::tocol, "TOCOL(array, [ignore], [scan_by_column])", "Returns the array as one column."),
    spec(Lookup, "TOROW", 1, 3, "rss", array::torow, "TOROW(array, [ignore], [scan_by_column])", "Returns the array as one row."),
    spec(Lookup, "WRAPROWS", 2, 3, "rse", array::wraprows, "WRAPROWS(vector, wrap_count, [pad_with])", "Wraps a row or column vector after a specified number of values."),
    spec(Lookup, "WRAPCOLS", 2, 3, "rse", array::wrapcols, "WRAPCOLS(vector, wrap_count, [pad_with])", "Wraps a row or column vector after a specified number of values."),
    spec(Lookup, "EXPAND", 2, 4, "rsse", array::expand, "EXPAND(array, rows, [columns], [pad_with])", "Expands an array to the specified dimensions."),
    spec(Lookup, "SORTBY", 2, 255, "rr|sr", array::sortby, "SORTBY(array, by_array1, [sort_order1], [by_array2, sort_order2], …)", "Sorts a range or array based on the values in a corresponding range or array."),
    spec(Lookup, "AREAS", 1, 1, "R", info::areas, "AREAS(reference)", "Returns the number of areas in a reference. An area is a range of contiguous cells or a single cell."),
    spec(Lookup, "FORMULATEXT", 1, 1, "R", info::formulatext, "FORMULATEXT(reference)", "Returns a formula as a string."),
    lazy(Lookup, "GROUPBY", 3, 8, Lazy::Group(false), "GROUPBY(row_fields, values, function, [field_headers], [total_depth], [sort_order], [filter_array], [field_relationship])", "Aggregate values by row fields."),
    lazy(Lookup, "PIVOTBY", 4, 11, Lazy::Group(true), "PIVOTBY(row_fields, col_fields, values, function, [field_headers], [row_total_depth], [row_sort_order], [col_total_depth], [col_sort_order], [filter_array], [relative_to])", "Aggregate values by rows and columns."),
    spec(Lookup, "GETPIVOTDATA", 2, 254, "sR|s", pivot::getpivotdata, "GETPIVOTDATA(data_field, pivot_table, [field, item, …])", "Extracts data stored in a PivotTable.").dynamic(),
    spec(Lookup, "TRIMRANGE", 1, 3, "rss", array::trimrange, "TRIMRANGE(range, [row_trim_mode], [col_trim_mode])", "Trims a range to the last used cell in any direction."),
    // Date
    spec(Date, "DATE", 3, 3, "sss", date::date, "DATE(year, month, day)", "Converts a provided year, month, and day into a date."),
    spec(Date, "TIME", 3, 3, "sss", date::time, "TIME(hour, minute, second)", "Converts a provided hour, minute, and second into a time."),
    spec(Date, "TODAY", 0, 0, "", date::today, "TODAY()", "Returns the current date as a date value.").volatile(),
    spec(Date, "NOW", 0, 0, "", date::now, "NOW()", "Returns the current date and time as a date value.").volatile(),
    spec(Date, "YEAR", 1, 1, "s", date::year, "YEAR(serial_number)", "Returns the year specified by a given date."),
    spec(Date, "MONTH", 1, 1, "s", date::month, "MONTH(serial_number)", "Returns the month of the year a specific date falls in, in numeric format."),
    spec(Date, "DAY", 1, 1, "s", date::day, "DAY(serial_number)", "Returns the day of the month that a specific date falls on, in numeric format."),
    spec(Date, "HOUR", 1, 1, "s", date::hour, "HOUR(serial_number)", "Returns the hour component of a specific time, in numeric format."),
    spec(Date, "MINUTE", 1, 1, "s", date::minute, "MINUTE(serial_number)", "Returns the minute component of a specific time, in numeric format."),
    spec(Date, "SECOND", 1, 1, "s", date::second, "SECOND(serial_number)", "Returns the second component of a specific time, in numeric format."),
    spec(Date, "WEEKDAY", 1, 2, "ss", date::weekday, "WEEKDAY(serial_number, [return_type])", "Returns a number representing the day of the week of the date provided."),
    spec(Date, "WEEKNUM", 1, 2, "ss", date::weeknum, "WEEKNUM(serial_number, [return_type])", "Returns a number representing the week of the year where the provided date falls."),
    spec(Date, "EDATE", 2, 2, "ss", date::edate, "EDATE(start_date, months)", "Returns a date a specified number of months before or after another date."),
    spec(Date, "EOMONTH", 2, 2, "ss", date::eomonth, "EOMONTH(start_date, months)", "Returns a date representing the last day of a month which falls a specified number of months before or after another date."),
    spec(Date, "DATEDIF", 3, 3, "sss", date::datedif, "DATEDIF(start_date, end_date, unit)", "Calculates the number of days, months, or years between two dates."),
    spec(Date, "DAYS", 2, 2, "ss", date::days, "DAYS(end_date, start_date)", "Returns the number of days between two dates."),
    spec(Date, "NETWORKDAYS", 2, 3, "ssr", date::networkdays, "NETWORKDAYS(start_date, end_date, [holidays])", "Returns the number of net working days between two provided days."),
    spec(Date, "WORKDAY", 2, 3, "ssr", date::workday, "WORKDAY(start_date, days, [holidays])", "Calculates the end date after a specified number of working days."),
    spec(Date, "DATEVALUE", 1, 1, "s", date::datevalue, "DATEVALUE(date_text)", "Converts a provided date string in a known format to a date value."),
    spec(Date, "TIMEVALUE", 1, 1, "s", date::timevalue, "TIMEVALUE(time_text)", "Returns the fraction of a 24-hour day the time represents."),
    spec(Date, "YEARFRAC", 2, 3, "sss", date::yearfrac, "YEARFRAC(start_date, end_date, [basis])", "Returns the year fraction representing the number of whole days between start_date and end_date."),
    spec(Date, "DAYS360", 2, 3, "sss", date::days360, "DAYS360(start_date, end_date, [method])", "Returns the number of days between two dates based on a 360-day year (twelve 30-day months)."),
    spec(Date, "ISOWEEKNUM", 1, 1, "s", date::isoweeknum, "ISOWEEKNUM(date)", "Returns the ISO week number in the year for a given date."),
    spec(Date, "NETWORKDAYS.INTL", 2, 4, "sssr", date::networkdays_intl, "NETWORKDAYS.INTL(start_date, end_date, [weekend], [holidays])", "Returns the number of whole workdays between two dates with custom weekend parameters."),
    spec(Date, "WORKDAY.INTL", 2, 4, "sssr", date::workday_intl, "WORKDAY.INTL(start_date, days, [weekend], [holidays])", "Returns the serial number of the date before or after a specified number of workdays with custom weekend parameters."),
    // Info
    spec(Info, "ISBLANK", 1, 1, "e", info::isblank, "ISBLANK(value)", "Checks whether the referenced cell is empty."),
    spec(Info, "ISNUMBER", 1, 1, "e", info::isnumber, "ISNUMBER(value)", "Checks whether a value is a number."),
    spec(Info, "ISTEXT", 1, 1, "e", info::istext, "ISTEXT(value)", "Checks whether a value is text."),
    spec(Info, "ISLOGICAL", 1, 1, "e", info::islogical, "ISLOGICAL(value)", "Checks whether a value is TRUE or FALSE."),
    spec(Info, "ISERROR", 1, 1, "e", info::iserror, "ISERROR(value)", "Checks whether a value is an error."),
    spec(Info, "ISERR", 1, 1, "e", info::iserr, "ISERR(value)", "Checks whether a value is an error other than #N/A."),
    spec(Info, "ISNA", 1, 1, "e", info::isna, "ISNA(value)", "Checks whether a value is the error #N/A."),
    spec(Info, "ISEVEN", 1, 1, "s", info::iseven, "ISEVEN(number)", "Checks whether the provided value is even."),
    spec(Info, "ISODD", 1, 1, "s", info::isodd, "ISODD(number)", "Checks whether the provided value is odd."),
    spec(Info, "N", 1, 1, "s", info::n, "N(value)", "Returns the argument provided as a number."),
    spec(Info, "NA", 0, 0, "", info::na, "NA()", "Returns the \"value not available\" error, #N/A."),
    spec(Info, "TYPE", 1, 1, "r", info::type_, "TYPE(value)", "Returns a number associated with the type of data passed into the function."),
    spec(Info, "ERROR.TYPE", 1, 1, "e", info::error_type, "ERROR.TYPE(error_val)", "Returns a number corresponding to the error value in a different cell."),
    spec(Info, "ISOMITTED", 1, 1, "r", info::isomitted, "ISOMITTED(argument)", "Checks whether the value is omitted, and returns TRUE or FALSE."),
    spec(Info, "ISFORMULA", 1, 1, "R", info::isformula, "ISFORMULA(reference)", "Checks whether a reference is to a cell containing a formula, and returns TRUE or FALSE."),
    spec(Info, "ISREF", 1, 1, "R", info::isref, "ISREF(value)", "Checks whether a value is a reference, and returns TRUE or FALSE."),
    spec(Info, "ISNONTEXT", 1, 1, "e", info::isnontext, "ISNONTEXT(value)", "Checks whether a value is not text (blank cells are not text), and returns TRUE or FALSE."),
    spec(Info, "SHEET", 0, 1, "R", info::sheet, "SHEET([value])", "Returns the sheet number of the referenced sheet."),
    spec(Info, "SHEETS", 0, 1, "R", info::sheets, "SHEETS([reference])", "Returns the number of sheets in a reference."),
    spec(Info, "CELL", 1, 2, "sR", info::cell, "CELL(info_type, [reference])", "Returns information about the formatting, location, or contents of the first cell, according to the sheet's reading order, in a reference."),
    // Financial
    spec(Financial, "PMT", 3, 5, "sssss", financial::pmt, "PMT(rate, nper, pv, [fv], [type])", "Calculates the periodic payment for an annuity investment based on constant-amount periodic payments and a constant interest rate."),
    spec(Financial, "FV", 3, 5, "sssss", financial::fv, "FV(rate, nper, pmt, [pv], [type])", "Calculates the future value of an annuity investment based on constant-amount periodic payments and a constant interest rate."),
    spec(Financial, "PV", 3, 5, "sssss", financial::pv, "PV(rate, nper, pmt, [fv], [type])", "Calculates the present value of an annuity investment based on constant-amount periodic payments and a constant interest rate."),
    spec(Financial, "NPV", 2, MANY, "s|r", financial::npv, "NPV(rate, value1, [value2], …)", "Calculates the net present value of an investment based on a series of periodic cash flows and a discount rate."),
    spec(Financial, "IRR", 1, 2, "rs", financial::irr, "IRR(values, [guess])", "Calculates the internal rate of return on an investment based on a series of periodic cash flows."),
    spec(Financial, "RATE", 3, 6, "ssssss", financial::rate, "RATE(nper, pmt, pv, [fv], [type], [guess])", "Calculates the interest rate of an annuity investment based on constant-amount periodic payments and the assumption of a constant interest rate."),
    spec(Financial, "NPER", 3, 5, "sssss", financial::nper, "NPER(rate, pmt, pv, [fv], [type])", "Calculates the number of payment periods for an investment based on constant-amount periodic payments and a constant interest rate."),
    spec(Financial, "IPMT", 4, 6, "ssssss", financial::ipmt, "IPMT(rate, per, nper, pv, [fv], [type])", "Returns the interest payment for a given period for an investment, based on periodic, constant payments and a constant interest rate."),
    spec(Financial, "PPMT", 4, 6, "ssssss", financial::ppmt, "PPMT(rate, per, nper, pv, [fv], [type])", "Returns the payment on the principal for a given investment based on periodic, constant payments and a constant interest rate."),
    spec(Financial, "CUMIPMT", 6, 6, "ssssss", financial::cumipmt, "CUMIPMT(rate, nper, pv, start_period, end_period, type)", "Returns the cumulative interest paid between two periods."),
    spec(Financial, "CUMPRINC", 6, 6, "ssssss", financial::cumprinc, "CUMPRINC(rate, nper, pv, start_period, end_period, type)", "Returns the cumulative principal paid on a loan between two periods."),
    spec(Financial, "SLN", 3, 3, "sss", financial::sln, "SLN(cost, salvage, life)", "Returns the straight-line depreciation of an asset for one period."),
    spec(Financial, "SYD", 4, 4, "ssss", financial::syd, "SYD(cost, salvage, life, per)", "Returns the sum-of-years' digits depreciation of an asset for a specified period."),
    spec(Financial, "DB", 4, 5, "sssss", financial::db, "DB(cost, salvage, life, period, [month])", "Returns the depreciation of an asset for a specified period using the fixed-declining balance method."),
    spec(Financial, "DDB", 4, 5, "sssss", financial::ddb, "DDB(cost, salvage, life, period, [factor])", "Returns the depreciation of an asset for a specified period using the double-declining balance method or some other method you specify."),
    spec(Financial, "VDB", 5, 7, "sssssss", financial::vdb, "VDB(cost, salvage, life, start_period, end_period, [factor], [no_switch])", "Returns the depreciation of an asset for any period you specify, including partial periods, using the double-declining balance method or some other method you specify."),
    spec(Financial, "EFFECT", 2, 2, "ss", financial::effect, "EFFECT(nominal_rate, npery)", "Returns the effective annual interest rate."),
    spec(Financial, "NOMINAL", 2, 2, "ss", financial::nominal, "NOMINAL(effect_rate, npery)", "Returns the annual nominal interest rate."),
    spec(Financial, "XNPV", 3, 3, "srr", financial::xnpv, "XNPV(rate, values, dates)", "Returns the net present value for a schedule of cash flows."),
    spec(Financial, "XIRR", 2, 3, "rrs", financial::xirr, "XIRR(values, dates, [guess])", "Returns the internal rate of return for a schedule of cash flows."),
    spec(Financial, "MIRR", 3, 3, "rss", financial::mirr, "MIRR(values, finance_rate, reinvest_rate)", "Returns the internal rate of return for a series of periodic cash flows, considering both cost of investment and interest on reinvestment of cash."),
    spec(Financial, "FVSCHEDULE", 2, 2, "sr", financial::fvschedule, "FVSCHEDULE(principal, schedule)", "Returns the future value of an initial principal after applying a series of compound interest rates."),
    spec(Financial, "RRI", 3, 3, "sss", financial::rri, "RRI(nper, pv, fv)", "Returns an equivalent interest rate for the growth of an investment."),
    spec(Financial, "PDURATION", 3, 3, "sss", financial::pduration, "PDURATION(rate, pv, fv)", "Returns the number of periods required by an investment to reach a specified value."),
    spec(Financial, "DOLLARDE", 2, 2, "ss", financial::dollarde, "DOLLARDE(fractional_dollar, fraction)", "Converts a dollar price, expressed as a fraction, into a dollar price, expressed as a decimal number."),
    spec(Financial, "DOLLARFR", 2, 2, "ss", financial::dollarfr, "DOLLARFR(decimal_dollar, fraction)", "Converts a dollar price, expressed as a decimal number, into a dollar price, expressed as a fraction."),
    spec(Financial, "COUPDAYBS", 3, 4, "ssss", bond::coupdaybs, "COUPDAYBS(settlement, maturity, frequency, [basis])", "Returns the number of days from the beginning of the coupon period to the settlement date."),
    spec(Financial, "COUPDAYS", 3, 4, "ssss", bond::coupdays, "COUPDAYS(settlement, maturity, frequency, [basis])", "Returns the number of days in the coupon period that contains the settlement date."),
    spec(Financial, "COUPDAYSNC", 3, 4, "ssss", bond::coupdaysnc, "COUPDAYSNC(settlement, maturity, frequency, [basis])", "Returns the number of days from the settlement date to the next coupon date."),
    spec(Financial, "COUPNCD", 3, 4, "ssss", bond::coupncd, "COUPNCD(settlement, maturity, frequency, [basis])", "Returns the next coupon date after the settlement date."),
    spec(Financial, "COUPNUM", 3, 4, "ssss", bond::coupnum, "COUPNUM(settlement, maturity, frequency, [basis])", "Returns the number of coupons payable between the settlement date and maturity date."),
    spec(Financial, "COUPPCD", 3, 4, "ssss", bond::couppcd, "COUPPCD(settlement, maturity, frequency, [basis])", "Returns the previous coupon date before the settlement date."),
    spec(Financial, "PRICE", 6, 7, "sssssss", bond::price, "PRICE(settlement, maturity, rate, yld, redemption, frequency, [basis])", "Returns the price per $100 face value of a security that pays periodic interest."),
    spec(Financial, "YIELD", 6, 7, "sssssss", bond::yield_, "YIELD(settlement, maturity, rate, pr, redemption, frequency, [basis])", "Returns the yield on a security that pays periodic interest."),
    spec(Financial, "DURATION", 5, 6, "ssssss", bond::duration, "DURATION(settlement, maturity, coupon, yld, frequency, [basis])", "Returns the annual duration of a security with periodic interest payments."),
    spec(Financial, "MDURATION", 5, 6, "ssssss", bond::mduration, "MDURATION(settlement, maturity, coupon, yld, frequency, [basis])", "Returns the Macauley modified duration for a security with an assumed par value of $100."),
    spec(Financial, "DISC", 4, 5, "sssss", bond::disc, "DISC(settlement, maturity, pr, redemption, [basis])", "Returns the discount rate for a security."),
    spec(Financial, "INTRATE", 4, 5, "sssss", bond::intrate, "INTRATE(settlement, maturity, investment, redemption, [basis])", "Returns the interest rate for a fully invested security."),
    spec(Financial, "RECEIVED", 4, 5, "sssss", bond::received, "RECEIVED(settlement, maturity, investment, discount, [basis])", "Returns the amount received at maturity for a fully invested security."),
    spec(Financial, "PRICEDISC", 4, 5, "sssss", bond::pricedisc, "PRICEDISC(settlement, maturity, discount, redemption, [basis])", "Returns the price per $100 face value of a discounted security."),
    spec(Financial, "YIELDDISC", 4, 5, "sssss", bond::yielddisc, "YIELDDISC(settlement, maturity, pr, redemption, [basis])", "Returns the annual yield for a discounted security. For example, a treasury bill."),
    spec(Financial, "ACCRINTM", 4, 5, "sssss", bond::accrintm, "ACCRINTM(issue, settlement, rate, par, [basis])", "Returns the accrued interest for a security that pays interest at maturity."),
    spec(Financial, "ACCRINT", 6, 8, "ssssssss", bond::accrint, "ACCRINT(issue, first_interest, settlement, rate, par, frequency, [basis], [calc_method])", "Returns the accrued interest for a security that pays periodic interest."),
    spec(Financial, "PRICEMAT", 5, 6, "ssssss", bond::pricemat, "PRICEMAT(settlement, maturity, issue, rate, yld, [basis])", "Returns the price per $100 face value of a security that pays interest at maturity."),
    spec(Financial, "YIELDMAT", 5, 6, "ssssss", bond::yieldmat, "YIELDMAT(settlement, maturity, issue, rate, pr, [basis])", "Returns the annual yield of a security that pays interest at maturity."),
    spec(Financial, "TBILLPRICE", 3, 3, "sss", bond::tbillprice, "TBILLPRICE(settlement, maturity, discount)", "Returns the price per $100 face value for a treasury bill."),
    spec(Financial, "TBILLYIELD", 3, 3, "sss", bond::tbillyield, "TBILLYIELD(settlement, maturity, pr)", "Returns the yield for a treasury bill."),
    spec(Financial, "TBILLEQ", 3, 3, "sss", bond::tbilleq, "TBILLEQ(settlement, maturity, discount)", "Returns the bond-equivalent yield for a treasury bill."),
    spec(Financial, "AMORLINC", 6, 7, "sssssss", bond::amorlinc, "AMORLINC(cost, date_purchased, first_period, salvage, period, rate, [basis])", "Returns the prorated linear depreciation of an asset for each accounting period."),
    spec(Financial, "ISPMT", 4, 4, "ssss", bond::ispmt, "ISPMT(rate, per, nper, pv)", "Returns the interest paid during a specific period of an investment."),
    spec(Financial, "ODDFPRICE", 8, 9, "sssssssss", bond::oddfprice, "ODDFPRICE(settlement, maturity, issue, first_coupon, rate, yld, redemption, frequency, [basis])", "Returns the price per $100 face value of a security with an odd first period."),
    spec(Financial, "ODDFYIELD", 8, 9, "sssssssss", bond::oddfyield, "ODDFYIELD(settlement, maturity, issue, first_coupon, rate, pr, redemption, frequency, [basis])", "Returns the yield of a security with an odd first period."),
    spec(Financial, "ODDLPRICE", 7, 8, "ssssssss", bond::oddlprice, "ODDLPRICE(settlement, maturity, last_interest, rate, yld, redemption, frequency, [basis])", "Returns the price per $100 face value of a security with an odd last period."),
    spec(Financial, "ODDLYIELD", 7, 8, "ssssssss", bond::oddlyield, "ODDLYIELD(settlement, maturity, last_interest, rate, pr, redemption, frequency, [basis])", "Returns the yield of a security with an odd last period."),
    // Engineering
    spec(Engineering, "BIN2DEC", 1, 1, "s", engineering::bin2dec, "BIN2DEC(number)", "Converts a binary number to decimal."),
    spec(Engineering, "BIN2HEX", 1, 2, "ss", engineering::bin2hex, "BIN2HEX(number, [places])", "Converts a binary number to hexadecimal."),
    spec(Engineering, "BIN2OCT", 1, 2, "ss", engineering::bin2oct, "BIN2OCT(number, [places])", "Converts a binary number to octal."),
    spec(Engineering, "BITAND", 2, 2, "ss", engineering::bitand, "BITAND(number1, number2)", "Applies bitwise AND to two nonnegative integers."),
    spec(Engineering, "BITLSHIFT", 2, 2, "ss", engineering::bitlshift, "BITLSHIFT(number, shift_amount)", "Shifts the bits of an integer to the left."),
    spec(Engineering, "BITOR", 2, 2, "ss", engineering::bitor, "BITOR(number1, number2)", "Applies bitwise OR to two nonnegative integers."),
    spec(Engineering, "BITRSHIFT", 2, 2, "ss", engineering::bitrshift, "BITRSHIFT(number, shift_amount)", "Shifts the bits of an integer to the right."),
    spec(Engineering, "BITXOR", 2, 2, "ss", engineering::bitxor, "BITXOR(number1, number2)", "Applies bitwise XOR to two nonnegative integers."),
    spec(Engineering, "COMPLEX", 2, 3, "sss", engineering::complex, "COMPLEX(real_num, i_num, [suffix])", "Combines real and imaginary components into a complex number."),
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
    spec(Engineering, "IMABS", 1, 1, "s", engineering::imabs, "IMABS(inumber)", "Finds the magnitude of a complex number."),
    spec(Engineering, "IMAGINARY", 1, 1, "s", engineering::imaginary, "IMAGINARY(inumber)", "Finds the imaginary component of a complex number."),
    spec(Engineering, "IMARGUMENT", 1, 1, "s", engineering::imargument, "IMARGUMENT(inumber)", "Finds the angle in radians of a complex number."),
    spec(Engineering, "IMCONJUGATE", 1, 1, "s", engineering::imconjugate, "IMCONJUGATE(inumber)", "Finds the conjugate of a complex number."),
    spec(Engineering, "IMCOS", 1, 1, "s", engineering::imcos, "IMCOS(inumber)", "Finds the cosine of a complex number."),
    spec(Engineering, "IMCOSH", 1, 1, "s", engineering::imcosh, "IMCOSH(inumber)", "Finds the hyperbolic cosine of a complex number."),
    spec(Engineering, "IMCOT", 1, 1, "s", engineering::imcot, "IMCOT(inumber)", "Finds the cotangent of a complex number."),
    spec(Engineering, "IMCSC", 1, 1, "s", engineering::imcsc, "IMCSC(inumber)", "Finds the cosecant of a complex number."),
    spec(Engineering, "IMCSCH", 1, 1, "s", engineering::imcsch, "IMCSCH(inumber)", "Finds the hyperbolic cosecant of a complex number."),
    spec(Engineering, "IMDIV", 2, 2, "ss", engineering::imdiv, "IMDIV(inumber1, inumber2)", "Divides two complex numbers."),
    spec(Engineering, "IMEXP", 1, 1, "s", engineering::imexp, "IMEXP(inumber)", "Finds the exponential of a complex number."),
    spec(Engineering, "IMLN", 1, 1, "s", engineering::imln, "IMLN(inumber)", "Finds the natural logarithm of a complex number."),
    spec(Engineering, "IMLOG10", 1, 1, "s", engineering::imlog10, "IMLOG10(number)", "Finds the base-10 logarithm of a complex number."),
    spec(Engineering, "IMLOG2", 1, 1, "s", engineering::imlog2, "IMLOG2(number)", "Finds the base-2 logarithm of a complex number."),
    spec(Engineering, "IMPOWER", 2, 2, "ss", engineering::impower, "IMPOWER(inumber, number)", "Raises a complex number to a real power."),
    spec(Engineering, "IMPRODUCT", 1, 255, "|r", engineering::improduct, "IMPRODUCT(inumber1, [inumber2], …)", "Multiplies a series of complex numbers."),
    spec(Engineering, "IMREAL", 1, 1, "s", engineering::imreal, "IMREAL(inumber)", "Finds the real component of a complex number."),
    spec(Engineering, "IMSEC", 1, 1, "s", engineering::imsec, "IMSEC(inumber)", "Finds the secant of a complex number."),
    spec(Engineering, "IMSECH", 1, 1, "s", engineering::imsech, "IMSECH(inumber)", "Finds the hyperbolic secant of a complex number."),
    spec(Engineering, "IMSIN", 1, 1, "s", engineering::imsin, "IMSIN(inumber)", "Finds the sine of a complex number."),
    spec(Engineering, "IMSINH", 1, 1, "s", engineering::imsinh, "IMSINH(inumber)", "Finds the hyperbolic sine of a complex number."),
    spec(Engineering, "IMSQRT", 1, 1, "s", engineering::imsqrt, "IMSQRT(inumber)", "Finds the principal square root of a complex number."),
    spec(Engineering, "IMSUB", 2, 2, "ss", engineering::imsub, "IMSUB(inumber1, inumber2)", "Subtracts one complex number from another."),
    spec(Engineering, "IMSUM", 1, 255, "|r", engineering::imsum, "IMSUM(inumber1, [inumber2], …)", "Adds a series of complex numbers."),
    spec(Engineering, "IMTAN", 1, 1, "s", engineering::imtan, "IMTAN(inumber)", "Finds the tangent of a complex number."),
    spec(Engineering, "OCT2BIN", 1, 2, "ss", engineering::oct2bin, "OCT2BIN(number, [places])", "Converts a octal number to binary."),
    spec(Engineering, "OCT2DEC", 1, 1, "s", engineering::oct2dec, "OCT2DEC(number)", "Converts a octal number to decimal."),
    spec(Engineering, "OCT2HEX", 1, 2, "ss", engineering::oct2hex, "OCT2HEX(number, [places])", "Converts a octal number to hexadecimal."),
    spec(Engineering, "BESSELJ", 2, 2, "ss", bessel::besselj, "BESSELJ(x, n)", "Returns the Bessel function Jn(x)."),
    spec(Engineering, "BESSELY", 2, 2, "ss", bessel::bessely, "BESSELY(x, n)", "Returns the Bessel function Yn(x)."),
    spec(Engineering, "BESSELI", 2, 2, "ss", bessel::besseli, "BESSELI(x, n)", "Returns the modified Bessel function In(x)."),
    spec(Engineering, "BESSELK", 2, 2, "ss", bessel::besselk, "BESSELK(x, n)", "Returns the modified Bessel function Kn(x)."),
    // Compatibility
    spec(Compatibility, "CEILING", 1, 2, "ss", math::ceiling, "CEILING(number, significance)", "Rounds a number up to the nearest integer multiple of specified significance."),
    spec(Compatibility, "FLOOR", 1, 2, "ss", math::floor, "FLOOR(number, significance)", "Rounds a number down to the nearest integer multiple of specified significance."),
    spec(Compatibility, "MODE", 1, MANY, "|r", stats::mode, "MODE(number1, [number2], …)", "Returns the most frequently occurring number."),
    spec(Compatibility, "RANK", 2, 3, "srs", stats::rank, "RANK(number, ref, [order])", "Returns the rank of a number in a list of numbers."),
    spec(Compatibility, "STDEV", 1, MANY, "|r", stats::stdev, "STDEV(number1, [number2], …)", "Calculates the standard deviation based on a sample."),
    spec(Compatibility, "STDEVP", 1, MANY, "|r", stats::stdevp, "STDEVP(number1, [number2], …)", "Calculates the standard deviation based on an entire population."),
    spec(Compatibility, "VAR", 1, MANY, "|r", stats::var, "VAR(number1, [number2], …)", "Calculates the variance based on a sample."),
    spec(Compatibility, "VARP", 1, MANY, "|r", stats::varp, "VARP(number1, [number2], …)", "Calculates the variance based on an entire population."),
    spec(Compatibility, "PERCENTILE", 2, 2, "rs", stats::percentile, "PERCENTILE(array, k)", "Returns the value at the kth percentile of an array."),
    spec(Compatibility, "QUARTILE", 2, 2, "rs", stats::quartile, "QUARTILE(array, quart)", "Returns the requested quartile of a data set."),
    spec(Compatibility, "NORMDIST", 4, 4, "ssss", distribution::norm_dist, "NORMDIST(x, mean, standard_dev, cumulative)", "Returns the normal cumulative distribution for the specified mean and standard deviation."),
    spec(Compatibility, "NORMINV", 3, 3, "sss", distribution::norm_inv, "NORMINV(probability, mean, standard_dev)", "Returns the inverse of the normal cumulative distribution for the specified mean and standard deviation."),
    spec(Compatibility, "NORMSINV", 1, 1, "s", distribution::norm_s_inv, "NORMSINV(probability)", "Returns the inverse of the standard normal cumulative distribution (has a mean of zero and a standard deviation of one)."),
    spec(Compatibility, "LOGINV", 3, 3, "sss", distribution::lognorm_inv, "LOGINV(probability, mean, standard_dev)", "Returns the inverse of the lognormal cumulative distribution function of x, where ln(x) is normally distributed with parameters Mean and Standard_dev."),
    spec(Compatibility, "EXPONDIST", 3, 3, "sss", distribution::expon_dist, "EXPONDIST(x, lambda, cumulative)", "Returns the exponential distribution."),
    spec(Compatibility, "WEIBULL", 4, 4, "ssss", distribution::weibull_dist, "WEIBULL(x, alpha, beta, cumulative)", "Returns the Weibull distribution."),
    spec(Compatibility, "GAMMADIST", 4, 4, "ssss", distribution::gamma_dist, "GAMMADIST(x, alpha, beta, cumulative)", "Returns the gamma distribution."),
    spec(Compatibility, "GAMMAINV", 3, 3, "sss", distribution::gamma_inv, "GAMMAINV(probability, alpha, beta)", "Returns the inverse of the gamma cumulative distribution: if p = GAMMADIST(x,...), then GAMMAINV(p,...) = x."),
    spec(Compatibility, "BETAINV", 3, 5, "sssss", distribution::beta_inv, "BETAINV(probability, alpha, beta, [A], [B])", "Returns the inverse of the cumulative beta probability density function (BETADIST)."),
    spec(Compatibility, "TINV", 2, 2, "ss", distribution::t_inv_2t, "TINV(probability, deg_freedom)", "Returns the two-tailed inverse of the Student's t-distribution."),
    spec(Compatibility, "CHIDIST", 2, 2, "ss", distribution::chisq_dist_rt, "CHIDIST(x, deg_freedom)", "Returns the right-tailed probability of the chi-squared distribution."),
    spec(Compatibility, "CHIINV", 2, 2, "ss", distribution::chisq_inv_rt, "CHIINV(probability, deg_freedom)", "Returns the inverse of the right-tailed probability of the chi-squared distribution."),
    spec(Compatibility, "FDIST", 3, 3, "sss", distribution::f_dist_rt, "FDIST(x, deg_freedom1, deg_freedom2)", "Returns the (right-tailed) F probability distribution (degree of diversity) for two data sets."),
    spec(Compatibility, "FINV", 3, 3, "sss", distribution::f_inv_rt, "FINV(probability, deg_freedom1, deg_freedom2)", "Returns the inverse of the (right-tailed) F probability distribution: if p = FDIST(x,...), then FINV(p,...) = x."),
    spec(Compatibility, "BINOMDIST", 4, 4, "ssss", distribution::binom_dist, "BINOMDIST(number_s, trials, probability_s, cumulative)", "Returns the individual term binomial distribution probability."),
    spec(Compatibility, "CRITBINOM", 3, 3, "sss", distribution::binom_inv, "CRITBINOM(trials, probability_s, alpha)", "Returns the smallest value for which the cumulative binomial distribution is greater than or equal to a criterion value."),
    spec(Compatibility, "POISSON", 3, 3, "sss", distribution::poisson_dist, "POISSON(x, mean, cumulative)", "Returns the Poisson distribution."),
    spec(Compatibility, "CONFIDENCE", 3, 3, "sss", distribution::confidence_norm, "CONFIDENCE(alpha, standard_dev, size)", "Returns the confidence interval for a population mean, using a normal distribution."),
    spec(Compatibility, "TTEST", 4, 4, "rrss", distribution::t_test, "TTEST(array1, array2, tails, type)", "Returns the probability associated with a Student's t-Test."),
    spec(Compatibility, "FTEST", 2, 2, "rr", distribution::f_test, "FTEST(array1, array2)", "Returns the result of an F-test, the two-tailed probability that the variances in Array1 and Array2 are not significantly different."),
    spec(Compatibility, "CHITEST", 2, 2, "rr", distribution::chisq_test, "CHITEST(actual_range, expected_range)", "Returns the test for independence: the value from the chi-squared distribution for the statistic and the appropriate degrees of freedom."),
    spec(Compatibility, "ZTEST", 2, 3, "rss", distribution::z_test, "ZTEST(array, x, [sigma])", "Returns the one-tailed P-value of a z-test."),
    spec(Compatibility, "COVAR", 2, 2, "rr", stats::covariance_p, "COVAR(array1, array2)", "Returns covariance, the average of the products of deviations for each data point pair in two data sets."),
    spec(Compatibility, "PERCENTRANK", 2, 3, "rss", stats::percentrank_inc, "PERCENTRANK(array, x, [significance])", "Returns the rank of a value in a data set as a percentage of the data set."),
    spec(Compatibility, "NORMSDIST", 1, 1, "s", distribution::normsdist, "NORMSDIST(z)", "Returns the standard normal cumulative distribution (has a mean of zero and a standard deviation of one)."),
    spec(Compatibility, "LOGNORMDIST", 3, 3, "sss", distribution::lognormdist, "LOGNORMDIST(x, mean, standard_dev)", "Returns the cumulative lognormal distribution of x, where ln(x) is normally distributed with parameters Mean and Standard_dev."),
    spec(Compatibility, "BETADIST", 3, 5, "sssss", distribution::betadist, "BETADIST(x, alpha, beta, [A], [B])", "Returns the cumulative beta probability density function."),
    spec(Compatibility, "TDIST", 3, 3, "sss", distribution::tdist, "TDIST(x, deg_freedom, tails)", "Returns the Student's t-distribution."),
    spec(Compatibility, "NEGBINOMDIST", 3, 3, "sss", distribution::negbinomdist, "NEGBINOMDIST(number_f, number_s, probability_s)", "Returns the negative binomial distribution, the probability that there will be Number_f failures before the Number_s-th success, with Probability_s probability of a success."),
    spec(Compatibility, "HYPGEOMDIST", 4, 4, "ssss", distribution::hypgeomdist, "HYPGEOMDIST(sample_s, number_sample, population_s, number_pop)", "Returns the hypergeometric distribution."),
];
