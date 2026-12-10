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

use std::hash::{Hash, Hasher};
use std::sync::Arc;

use crate::{CellRef, FormulaError, Value};

pub(crate) use detached::{
    evaluate, evaluate_values, evaluate_values_with_overrides, evaluate_with_overrides,
};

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
pub(crate) use names::{NameChange, key_of as name_key, renamed_qualifiers};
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

/// One coordinate of a normalized R1C1 reference: either a signed offset from the formula's
/// cell (`relative == true`) or an absolute 0-based index (`relative == false`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct RelCoord {
    pub(crate) val: i32,
    pub(crate) relative: bool,
}

impl RelCoord {
    #[inline]
    pub(crate) fn abs(index: u32) -> Self {
        Self {
            val: index.cast_signed(),
            relative: false,
        }
    }

    #[inline]
    pub(crate) fn rel(index: u32, origin: u32) -> Self {
        Self {
            val: index.cast_signed() - origin.cast_signed(),
            relative: true,
        }
    }

    #[inline]
    pub(crate) fn resolve(self, origin: u32) -> u32 {
        if self.relative {
            (origin.cast_signed() + self.val).cast_unsigned()
        } else {
            self.val.cast_unsigned()
        }
    }
}

/// A normalized R1C1 area stored in shared formula templates so dragged formulas like
/// `=A2+1`..`=A10000+1` or `=SUM(B2:E2)`..`=SUM(B501:E501)` compile into a single shared AST.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct RelArea {
    /// `None` means the formula's own sheet (`place.sheet`); `Some(idx)` is an explicit sheet.
    pub(crate) sheet: Option<usize>,
    pub(crate) first_row: RelCoord,
    pub(crate) first_col: RelCoord,
    pub(crate) last_row: RelCoord,
    pub(crate) last_col: RelCoord,
}

impl RelArea {
    #[inline]
    pub(crate) fn resolve(self, place: Place) -> Area {
        Area {
            sheet: self.sheet.unwrap_or(place.sheet),
            first: CellRef {
                row: self.first_row.resolve(place.at.row),
                col: self.first_col.resolve(place.at.col),
            },
            last: CellRef {
                row: self.last_row.resolve(place.at.row),
                col: self.last_col.resolve(place.at.col),
            },
        }
    }
}

type Node = usize;

/// Compact call argument list: 0, 1, or 2 arguments live inline inside `Expr` without heap
/// allocation (covering `SUM(A1:B1)`, `TODAY()`, `ROUND(A1, 2)`, etc.).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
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

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct LocalVar {
    name: String,
    optional: bool,
}

#[derive(Debug, Clone, PartialEq)]
enum Expr {
    Invalid,
    InvalidRef,
    Literal(Value),
    Reference(RelArea),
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

fn value_eq_bits(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Empty, Value::Empty) => true,
        (Value::Number(x), Value::Number(y)) => x.to_bits() == y.to_bits(),
        (Value::Text(x), Value::Text(y)) => x == y,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Error(x), Value::Error(y)) => x == y,
        _ => false,
    }
}

fn hash_value_bits<H: Hasher>(v: &Value, state: &mut H) {
    std::mem::discriminant(v).hash(state);
    match v {
        Value::Empty => {}
        Value::Number(n) => n.to_bits().hash(state),
        Value::Text(s) => s.hash(state),
        Value::Bool(b) => b.hash(state),
        Value::Error(e) => e.hash(state),
    }
}

fn expr_eq_bits(a: &Expr, b: &Expr) -> bool {
    match (a, b) {
        (Expr::Invalid, Expr::Invalid) | (Expr::InvalidRef, Expr::InvalidRef) => true,
        (Expr::Literal(x), Expr::Literal(y)) => value_eq_bits(x, y),
        (Expr::Reference(x), Expr::Reference(y)) => x == y,
        (Expr::Array(x), Expr::Array(y)) => x == y,
        (Expr::Union(x), Expr::Union(y)) => x == y,
        (Expr::Unary(op1, i1), Expr::Unary(op2, i2)) => op1 == op2 && i1 == i2,
        (Expr::Binary(op1, l1, r1), Expr::Binary(op2, l2, r2)) => {
            op1 == op2 && l1 == l2 && r1 == r2
        }
        (Expr::Call(f1, a1), Expr::Call(f2, a2)) => f1 == f2 && a1 == a2,
        (Expr::Invoke(c1, a1), Expr::Invoke(c2, a2)) => c1 == c2 && a1 == a2,
        (Expr::Local(x), Expr::Local(y)) => x == y,
        (Expr::NamedLambda(x), Expr::NamedLambda(y)) => x == y,
        (Expr::Table(x), Expr::Table(y)) => x == y,
        (Expr::Link(x), Expr::Link(y)) => x == y,
        _ => false,
    }
}

fn hash_expr_bits<H: Hasher>(e: &Expr, state: &mut H) {
    std::mem::discriminant(e).hash(state);
    match e {
        Expr::Invalid | Expr::InvalidRef => {}
        Expr::Literal(v) => hash_value_bits(v, state),
        Expr::Reference(r) => r.hash(state),
        Expr::Array(rows) => rows.hash(state),
        Expr::Union(items) => items.hash(state),
        Expr::Unary(op, inner) => {
            op.hash(state);
            inner.hash(state);
        }
        Expr::Binary(op, l, r) => {
            op.hash(state);
            l.hash(state);
            r.hash(state);
        }
        Expr::Call(f, args) => {
            f.hash(state);
            args.hash(state);
        }
        Expr::Invoke(c, args) => {
            c.hash(state);
            args.hash(state);
        }
        Expr::Local(v) => v.hash(state),
        Expr::NamedLambda(n) => n.hash(state),
        Expr::Table(t) => t.hash(state),
        Expr::Link(k) => k.hash(state),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Unary {
    Negate,
    Positive,
    Percent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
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

const FLAG_COMPUTES_REFS: u8 = 1 << 0;
const FLAG_NAMES_TABLES: u8 = 1 << 1;
const FLAG_VOLATILE: u8 = 1 << 2;
const FLAG_SUBTOTAL: u8 = 1 << 3;
const FLAG_HAS_SHEET_QUAL: u8 = 1 << 4;
const FLAG_HAS_LINKS: u8 = 1 << 5;
const FLAG_WRITTEN: u8 = 1 << 6;
const FLAG_INVALID_ROOT: u8 = 1 << 7;

#[derive(Debug, Clone, PartialEq)]
struct Formula {
    nodes: Box<[Expr]>,
    root: Node,
    flags: u8,
}

impl Formula {
    fn from_parts(nodes: Box<[Expr]>, root: Node, has_sheet_qual: bool) -> Self {
        let flags = compute_formula_flags(&nodes, root, has_sheet_qual);
        Self { nodes, root, flags }
    }

    /// Imported Excel results can stand in for syntax and names the engine cannot resolve.
    #[inline]
    fn needs_imported_result(&self, result: &Value) -> bool {
        matches!(result, Value::Error(FormulaError::Name)) || (self.flags & FLAG_INVALID_ROOT) != 0
    }

    /// Whether what it reads is known only by working it out: it computes references
    /// (`INDIRECT`, `OFFSET`) or names tables, which can move.
    #[inline]
    fn computes_references(&self) -> bool {
        (self.flags & FLAG_COMPUTES_REFS) != 0
    }

    /// Whether it names a table or `GETPIVOTDATA`.
    #[inline]
    fn names_tables(&self) -> bool {
        (self.flags & FLAG_NAMES_TABLES) != 0
    }

    #[inline]
    fn is_volatile(&self) -> bool {
        (self.flags & FLAG_VOLATILE) != 0
    }

    #[inline]
    fn is_subtotal(&self) -> bool {
        (self.flags & FLAG_SUBTOTAL) != 0
    }

    #[inline]
    fn has_sheet_qualifier(&self) -> bool {
        (self.flags & FLAG_HAS_SHEET_QUAL) != 0
    }

    #[inline]
    fn has_links(&self) -> bool {
        (self.flags & FLAG_HAS_LINKS) != 0
    }

    #[inline]
    fn is_written(&self) -> bool {
        (self.flags & FLAG_WRITTEN) != 0
    }

    /// The functions the formula calls, in any branch.
    fn calls(&self) -> impl Iterator<Item = Function> + '_ {
        self.nodes.iter().filter_map(|node| match node {
            Expr::Call(function, _) => Some(*function),
            _ => None,
        })
    }
}

fn compute_formula_flags(nodes: &[Expr], root: Node, has_sheet_qual: bool) -> u8 {
    let mut flags = 0_u8;
    if has_sheet_qual {
        flags |= FLAG_HAS_SHEET_QUAL;
    }
    if matches!(nodes.get(root), Some(Expr::Invalid)) {
        flags |= FLAG_INVALID_ROOT;
    }
    for node in nodes {
        match node {
            Expr::Call(function, _) => {
                if let Some(spec) = function.spec() {
                    if spec.dynamic {
                        flags |= FLAG_COMPUTES_REFS;
                    }
                    if spec.volatile {
                        flags |= FLAG_VOLATILE;
                    }
                }
                match function.name() {
                    Some("SUBTOTAL" | "AGGREGATE") => flags |= FLAG_SUBTOTAL,
                    Some("GETPIVOTDATA") => flags |= FLAG_NAMES_TABLES,
                    _ => {}
                }
            }
            Expr::Table(_) => {
                flags |= FLAG_COMPUTES_REFS | FLAG_NAMES_TABLES;
            }
            Expr::Link(_) => {
                flags |= FLAG_HAS_LINKS;
            }
            _ => {}
        }
    }
    if eval::is_written_ast(nodes, root) {
        flags |= FLAG_WRITTEN;
    }
    flags
}

/// Compact handle into [`TemplatePool`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
struct TemplateId(u32);

/// Per-workbook pool of deduplicated R1C1 formula AST templates.
/// Dragged formulas like `=A2+1`..`=A10000+1` share a single `Arc<Formula>`.
#[derive(Debug, Default, Clone)]
struct TemplatePool {
    templates: Vec<Arc<Formula>>,
    /// Hash bucket -> candidate `TemplateId`s (allows zero-alloc lookup from `&[Expr]` slice!).
    buckets: usual_base::FxHashMap<u64, Vec<TemplateId>>,
}

impl TemplatePool {
    #[inline]
    fn get(&self, id: TemplateId) -> &Formula {
        &self.templates[id.0 as usize]
    }

    fn hash_slice(&self, nodes: &[Expr], root: Node, flags: u8) -> u64 {
        use std::hash::BuildHasher;
        let mut h = self.buckets.hasher().build_hasher();
        root.hash(&mut h);
        flags.hash(&mut h);
        nodes.len().hash(&mut h);
        for node in nodes {
            hash_expr_bits(node, &mut h);
        }
        h.finish()
    }

    fn slice_matches(template: &Formula, nodes: &[Expr], root: Node, flags: u8) -> bool {
        template.root == root
            && template.flags == flags
            && template.nodes.len() == nodes.len()
            && template
                .nodes
                .iter()
                .zip(nodes.iter())
                .all(|(a, b)| expr_eq_bits(a, b))
    }

    /// Looks up a template by borrowed AST slice (ZERO heap allocations on hit!).
    fn lookup_slice(&self, nodes: &[Expr], root: Node, flags: u8) -> Option<TemplateId> {
        let hash = self.hash_slice(nodes, root, flags);
        let bucket = self.buckets.get(&hash)?;
        bucket
            .iter()
            .copied()
            .find(|&id| Self::slice_matches(&self.templates[id.0 as usize], nodes, root, flags))
    }

    /// Interns an owned `Formula` (or returns an existing matching `TemplateId`).
    fn intern(&mut self, formula: Formula) -> TemplateId {
        let hash = self.hash_slice(&formula.nodes, formula.root, formula.flags);
        if let Some(bucket) = self.buckets.get(&hash)
            && let Some(&id) = bucket.iter().find(|&&id| {
                Self::slice_matches(
                    &self.templates[id.0 as usize],
                    &formula.nodes,
                    formula.root,
                    formula.flags,
                )
            })
        {
            return id;
        }
        let id = TemplateId(self.templates.len() as u32);
        self.templates.push(Arc::new(formula));
        self.buckets.entry(hash).or_default().push(id);
        id
    }

    /// Interns directly from a borrowed slice, allocating `Box<[Expr]>` ONLY on cache miss!
    fn intern_from_scratch(
        &mut self,
        nodes: &mut Vec<Expr>,
        root: Node,
        has_sheet_qual: bool,
    ) -> TemplateId {
        let flags = compute_formula_flags(nodes, root, has_sheet_qual);
        if let Some(id) = self.lookup_slice(nodes, root, flags) {
            nodes.clear();
            return id;
        }
        let boxed = std::mem::take(nodes).into_boxed_slice();
        self.intern(Formula {
            nodes: boxed,
            root,
            flags,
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
