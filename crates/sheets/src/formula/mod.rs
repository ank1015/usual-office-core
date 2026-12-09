//! Parsed formulas and their derived values. Nothing here is part of a workbook's file.

mod auto_format;
mod detached;
mod engine;
mod eval;
mod functions;
mod links;
mod names;
mod parse;
mod rewrite;
mod structured;

use std::ops::Range;

use crate::{CellRef, FormulaError, Value};

pub(crate) use detached::{evaluate, evaluate_values};

/// Two values in Excel's order (numbers, then text without case, then booleans; empty as 0,
/// empty text or FALSE), `None` when either is an error.
pub(crate) fn compare_values(
    left: &crate::Value,
    right: &crate::Value,
) -> Option<std::cmp::Ordering> {
    eval::compare(left, right).ok()
}
pub use engine::Clock;
pub(crate) use engine::Formulas;
use functions::Function;
pub use functions::{FunctionCategory, FunctionInfo, function_catalog};
pub(crate) use links::{LinkKey, shown_input, shown_names, stored_input, written_links};
pub use names::{CalculationMode, DefinedName};
pub(crate) use names::{key_of as name_key, renamed_qualifiers};
pub(crate) use rewrite::{
    moved_input, removed_sheet, retarget_moved_input, same_but_references, translate_sorted,
};
pub use rewrite::{translate_formula, transpose_formula};
use structured::TableRef;
pub(crate) use structured::{Rename, converted_input};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) struct Place {
    pub sheet: usize,
    pub at: CellRef,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) struct Area {
    pub(crate) sheet: usize,
    pub(crate) first: CellRef,
    pub(crate) last: CellRef,
}

impl Area {
    fn contains(self, at: CellRef) -> bool {
        (self.first.row..=self.last.row).contains(&at.row)
            && (self.first.col..=self.last.col).contains(&at.col)
    }

    fn rows(self) -> u32 {
        self.last.row - self.first.row + 1
    }

    fn cols(self) -> u32 {
        self.last.col - self.first.col + 1
    }

    fn intersects(self, other: Self) -> bool {
        self.sheet == other.sheet
            && self.first.row <= other.last.row
            && other.first.row <= self.last.row
            && self.first.col <= other.last.col
            && other.first.col <= self.last.col
    }

    fn single(self) -> Option<Place> {
        (self.first == self.last).then_some(Place {
            sheet: self.sheet,
            at: self.first,
        })
    }
}

type Node = usize;

/// Compact call argument list: 0, 1, or 2 arguments live inline inside `Expr` without heap
/// allocation (covering `SUM(A1:B1)`, `TODAY()`, `ROUND(A1, 2)`, etc.).
#[derive(Debug, Clone, PartialEq)]
enum CallArgs {
    Empty,
    One(Node),
    Two([Node; 2]),
    Many(Box<[Node]>),
}

impl CallArgs {
    fn from_vec(args: Vec<Node>) -> Self {
        match args.len() {
            0 => Self::Empty,
            1 => Self::One(args[0]),
            2 => Self::Two([args[0], args[1]]),
            _ => Self::Many(args.into_boxed_slice()),
        }
    }

    fn as_slice(&self) -> &[Node] {
        match self {
            Self::Empty => &[],
            Self::One(a) => std::slice::from_ref(a),
            Self::Two(pair) => pair.as_slice(),
            Self::Many(many) => many,
        }
    }

    fn as_mut_slice(&mut self) -> &mut [Node] {
        match self {
            Self::Empty => &mut [],
            Self::One(a) => std::slice::from_mut(a),
            Self::Two(pair) => pair.as_mut_slice(),
            Self::Many(many) => many,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
struct LocalVar {
    name: String,
    optional: bool,
}

#[derive(Debug, Clone, PartialEq)]
enum Expr {
    Invalid,
    InvalidRef,
    Literal(Value),
    Reference(Area),
    /// An array literal, such as `{1, 2; 3, 4}`: its rows of items.
    Array(Box<[Vec<Node>]>),
    Union(Box<[Node]>),
    Unary(Unary, Node),
    Binary(Binary, Node, Node),
    Call(Function, CallArgs),
    Invoke(Node, CallArgs),
    Local(Box<LocalVar>),
    NamedLambda(Node),
    /// A table reference (`Table1[Column]`), found by the table's name when worked out.
    Table(Box<TableRef>),
    /// A document's anchor, by the IDs of both: its value is the workbook's cached one.
    Link(Box<LinkKey>),
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Unary {
    Negate,
    Positive,
    Percent,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Binary {
    Power,
    Multiply,
    Divide,
    Add,
    Subtract,
    Join,
    Equal,
    NotEqual,
    Less,
    Greater,
    LessEqual,
    GreaterEqual,
}

type NameSpans = Box<[(Range<usize>, String)]>;

#[derive(Debug, Clone, PartialEq)]
struct Formula {
    nodes: Box<[Expr]>,
    root: Node,
    /// Byte spans of sheet qualifiers, including quotes but not `!`, in the original input.
    names: Option<NameSpans>,
}

impl Formula {
    fn names_slice(&self) -> &[(Range<usize>, String)] {
        self.names.as_deref().unwrap_or(&[])
    }

    /// Imported Excel results can stand in for syntax and names the engine cannot resolve.
    fn needs_imported_result(&self, result: &Value) -> bool {
        matches!(result, Value::Error(FormulaError::Name))
            || matches!(self.nodes[self.root], Expr::Invalid)
    }

    /// Whether what it reads is known only by working it out: it computes references
    /// (`INDIRECT`, `OFFSET`) or names tables, which can move.
    fn computes_references(&self) -> bool {
        self.nodes.iter().any(|node| match node {
            Expr::Call(function, _) => function.spec().is_some_and(|spec| spec.dynamic),
            Expr::Table(_) => true,
            _ => false,
        })
    }

    /// Whether it names a table.
    fn names_tables(&self) -> bool {
        self.nodes.iter().any(|node| {
            matches!(node, Expr::Table(_))
                || matches!(node, Expr::Call(f,_) if f.name()==Some("GETPIVOTDATA"))
        })
    }

    /// The functions the formula calls, in any branch.
    fn calls(&self) -> impl Iterator<Item = Function> + '_ {
        self.nodes.iter().filter_map(|node| match node {
            Expr::Call(function, _) => Some(*function),
            _ => None,
        })
    }
}

fn name_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

#[cfg(feature = "files")]
pub(crate) fn catalogued(name: &str) -> bool {
    functions::Function::named(name) != functions::Function::UNKNOWN
}
