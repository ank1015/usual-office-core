//! Formula evaluation. Tasks can pause for an upstream cell without recursing into it.
//!
//! A reference is pushed as it is written ([`Operand::Ref`]) and its cells are worked out only
//! when something uses their values ([`Task::Ensure`]): `ROWS(A:A)` or `OFFSET(A1, 1, 0)` do not
//! read the cells they name, and so cannot be a loop with them.

use std::cmp::Ordering;
use std::rc::Rc;

use crate::cell::is_decimal;
use crate::{FormulaError as Code, Value};

use super::engine::Book;
use super::functions::{self, Call, Function, Imp, Lazy, Param, Random};
use super::{Area, Binary, Expr, Formula, Node, Place, Unary};

pub(super) type Result<T> = std::result::Result<T, Code>;

/// A rectangle of values, row by row: an array literal, or what a function gives.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Array {
    pub(crate) rows: usize,
    pub(crate) cols: usize,
    pub(crate) values: Vec<Value>,
}

/// The most values one array may hold. Sheets' own limit is ten million cells in a whole
/// spreadsheet; one result of a million keeps a runaway `SEQUENCE` from exhausting memory.
pub(super) const MAX_ARRAY: usize = 1_000_000;

impl Array {
    pub(super) fn new(rows: usize, cols: usize, values: Vec<Value>) -> Result<Self> {
        debug_assert_eq!(rows * cols, values.len());
        if rows == 0 || cols == 0 {
            return Err(Code::Reference);
        }
        if values.len() > MAX_ARRAY {
            return Err(Code::Number);
        }
        Ok(Self { rows, cols, values })
    }

    pub(super) fn get(&self, row: usize, col: usize) -> &Value {
        &self.values[row * self.cols + col]
    }

    /// The value at a position when this array is stretched to a larger one: a single row or
    /// column repeats, and a position past a longer side is `#N/A`, as in Sheets.
    pub(super) fn stretched(&self, row: usize, col: usize) -> Value {
        let r = if self.rows == 1 { 0 } else { row };
        let c = if self.cols == 1 { 0 } else { col };
        if r < self.rows && c < self.cols {
            self.get(r, c).clone()
        } else {
            Value::Error(Code::NotAvailable)
        }
    }

    pub(super) fn row(&self, row: usize) -> &[Value] {
        &self.values[row * self.cols..(row + 1) * self.cols]
    }

    pub(super) fn transposed(&self) -> Self {
        let mut values = Vec::with_capacity(self.values.len());
        for c in 0..self.cols {
            for r in 0..self.rows {
                values.push(self.get(r, c).clone());
            }
        }
        Self {
            rows: self.cols,
            cols: self.rows,
            values,
        }
    }
}

#[derive(Debug, Clone)]
pub(super) enum Operand {
    Closure(Rc<Closure>),
    Builtin(Function),
    Omitted,
    /// A computed value.
    Value(Value),
    /// The value of a cell a reference names.
    Cell(Value),
    /// A reference whose cells may not be worked out yet.
    Ref(Area),
    /// A reference whose cells are all worked out.
    Range(Area),
    Array(Rc<Array>),
    /// A flat list of areas or values joined by a comma operator.
    Union(Rc<[Operand]>),
}

#[derive(Debug, Clone, Copy)]
enum ReferenceMember {
    Whole,
    Union(usize),
}

impl Operand {
    /// The next unresolved reference, either the operand itself or one member of its union.
    fn pending(&self) -> Option<ReferenceMember> {
        match self {
            Self::Ref(_) => Some(ReferenceMember::Whole),
            Self::Union(items) => items
                .iter()
                .position(|item| matches!(item, Self::Ref(_)))
                .map(ReferenceMember::Union),
            _ => None,
        }
    }
}

/// What a formula gives.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Answer {
    Value(Value),
    Array(Rc<Array>),
}

#[derive(Debug)]
enum Task {
    Bind(Node),
    Restore(Vec<(Node, Operand)>),
    Leave(usize),
    Invoke(usize),
    Omitted,
    Helper(functions::Helper, usize),
    Group(bool, usize),
    GroupResult(Box<grouping::Groups>),
    PivotRead(Function, usize),
    Builtin(Function),
    Advance(Box<iteration::Iteration>),
    Enter(Node),
    /// Works out the cells of the reference at this operand slot, resuming at the cursor.
    Ensure {
        slot: usize,
        member: ReferenceMember,
        cursor: Option<Place>,
    },
    Unary(Unary),
    Binary(Binary),
    Call(Function, usize),
    If(Node),
    /// An array condition chose between both branches, element by element.
    IfSelect(bool),
    /// What a lazy function chose: a one-cell reference gives its value.
    Branch,
    Ifs(Node, usize),
    Switch(Node, usize),
    Choose(Node),
    ChooseArray {
        indices: Rc<Array>,
        base: usize,
    },
    Union(usize),
    IfError(Node, bool),
    IfErrorMerge(bool),
    Array(Node, usize),
    /// Sets whether ranges are arrays: in the arguments of functions
    /// that work on arrays (`SUMPRODUCT(A1:A3*B1:B3)`).
    Mode(bool),
    /// Gives the formula's answer; true when the formula is a written reference.
    Root(bool),
}

pub(super) enum Step {
    /// Waits for this formula cell to be worked out.
    Read(Place),
    Done(Answer),
}

pub(super) struct Evaluation {
    place: Place,
    tasks: Vec<Task>,
    operands: Vec<Operand>,
    /// Cells found to be in a loop with this one: they read as zero.
    cyclic: Vec<Place>,
    bindings: Vec<(Node, Operand)>,
    /// Reusable argument scratch buffer for `finish_call` (zero alloc per call).
    call_args: Vec<Operand>,
    call_depth: usize,
    /// Every reference whose cells were worked out, for formulas whose references are computed.
    read: Option<Vec<Area>>,
    array_mode: bool,
    random: Random,
    /// The address the last `HYPERLINK` worked out gave: the cell is a link to it.
    link: Option<String>,
}

impl Evaluation {
    pub(super) fn new(formula: &Formula, place: Place, seed: u64) -> Self {
        Self::with_written(formula, place, seed, formula.is_written())
    }

    /// Reuses this evaluation's heap buffers for another formula cell.
    pub(super) fn reset(&mut self, formula: &Formula, place: Place, seed: u64) {
        self.place = place;
        self.tasks.clear();
        self.tasks.push(Task::Root(formula.is_written()));
        self.tasks.push(Task::Enter(formula.root));
        self.operands.clear();
        self.cyclic.clear();
        self.bindings.clear();
        self.call_args.clear();
        self.call_depth = 0;
        if formula.computes_references() {
            if let Some(read) = &mut self.read {
                read.clear();
            } else {
                self.read = Some(Vec::new());
            }
        } else {
            self.read = None;
        }
        self.array_mode = false;
        self.random = Random::new(seed, place);
        self.link = None;
    }

    /// An evaluation whose written range gives its cells' values, as a list's source does.
    pub(super) fn of_values(formula: &Formula, place: Place, seed: u64) -> Self {
        Self::with_written(formula, place, seed, false)
    }

    fn with_written(formula: &Formula, place: Place, seed: u64, written: bool) -> Self {
        Self {
            place,
            tasks: vec![Task::Root(written), Task::Enter(formula.root)],
            operands: Vec::new(),
            cyclic: Vec::new(),
            bindings: Vec::new(),
            call_args: Vec::new(),
            call_depth: 0,
            read: formula.computes_references().then(Vec::new),
            array_mode: false,
            random: Random::new(seed, place),
            link: None,
        }
    }

    /// A cell that is part of a loop with this formula: it is read as `#REF!`.
    pub(super) fn cycle(&mut self, place: Place) {
        self.cyclic.push(place);
    }

    /// What the formula read, when its references are computed.
    pub(super) fn link(&self) -> Option<&str> {
        self.link.as_deref()
    }

    pub(super) fn read_areas(&self) -> &[Area] {
        self.read.as_deref().unwrap_or_default()
    }

    fn push(&mut self, result: Result<Value>) {
        self.operands
            .push(Operand::Value(result.unwrap_or_else(Value::Error)));
    }

    fn pop(&mut self) -> Operand {
        self.operands.pop().expect("operand of a parsed expression")
    }

    /// Asks for the cells of the reference at `slot` to be worked out before `retry` runs
    /// again. False when there is nothing to work out.
    fn demand(&mut self, slot: usize, retry: Task) -> bool {
        if let Some(member) = self.operands[slot].pending() {
            self.tasks.push(retry);
            self.tasks.push(Task::Ensure {
                slot,
                member,
                cursor: None,
            });
            true
        } else {
            false
        }
    }

    fn demand_top(&mut self, count: usize, retry: Task) -> bool {
        let len = self.operands.len();
        let first = (len - count..len).find(|&slot| self.operands[slot].pending().is_some());
        match first {
            Some(slot) => self.demand(slot, retry),
            None => false,
        }
    }

    pub(super) fn run(&mut self, formula: &Formula, book: &Book) -> Step {
        while let Some(task) = self.tasks.pop() {
            match task {
                Task::Restore(bindings) => {
                    self.bindings = bindings;
                    self.call_depth -= 1;
                }
                Task::Bind(node) => {
                    let value = self.pop();
                    self.bindings.push((node, value));
                }
                Task::Leave(depth) => self.bindings.truncate(depth),
                Task::Omitted => self.operands.push(Operand::Omitted),
                Task::Invoke(base) => {
                    let args = self.operands.split_off(base + 1);
                    match self.pop() {
                        Operand::Closure(closure) => self.apply_closure(&closure, args),
                        Operand::Value(Value::Error(e)) => self.push(Err(e)),
                        _ => self.push(Err(Code::Value)),
                    }
                }
                Task::Builtin(function) => self.operands.push(Operand::Builtin(function)),
                Task::Group(pivot, base) => self.start_groups(pivot, base, book),
                Task::GroupResult(groups) => self.group_result(groups, book),
                Task::Helper(kind, base) => self.start_iteration(kind, base, book),
                Task::Advance(state) => self.advance(state, book),
                Task::Enter(node) => self.enter(formula, node, book),
                Task::Ensure {
                    slot,
                    member,
                    cursor,
                } => {
                    let operand = &mut self.operands[slot];
                    let operand = match (member, operand) {
                        (ReferenceMember::Union(i), Operand::Union(items)) => {
                            &mut Rc::make_mut(items)[i]
                        }
                        (_, operand) => operand,
                    };
                    let Operand::Ref(area) = *operand else {
                        continue;
                    };
                    if let Some((cursor, wait)) = book.pending(area, cursor, &self.cyclic) {
                        self.tasks.push(Task::Ensure {
                            slot,
                            member,
                            cursor,
                        });
                        return Step::Read(wait);
                    }
                    *operand = Operand::Range(area);
                    if let Some(read) = &mut self.read {
                        read.push(area);
                    }
                }
                Task::Unary(op) => self.unary(op, book),
                Task::Binary(op) => self.binary_task(op, book),
                Task::PivotRead(function, base) => {
                    let slot = self.operands.len() - 1;
                    if !self.demand(slot, Task::PivotRead(function, base)) {
                        self.pop();
                        self.finish_call(function, base, book);
                    }
                }
                Task::Call(function, base) => self.call_task(function, base, book),
                Task::If(node) => self.choose_if(formula, node, book),
                Task::IfSelect(has_no) => self.if_select(has_no, book),
                Task::Branch => self.branch(book),
                Task::Ifs(node, at) => self.ifs(formula, node, at, book),
                Task::Switch(node, at) => self.switch(formula, node, at, book),
                Task::Choose(node) => self.choose(formula, node, book),
                Task::ChooseArray { indices, base } => {
                    self.choose_array(indices, base, book);
                }
                Task::Union(base) => {
                    let mut items = Vec::new();
                    for operand in self.operands.drain(base..) {
                        match operand {
                            Operand::Union(union) => items.extend(union.iter().cloned()),
                            other => items.push(other),
                        }
                    }
                    self.operands.push(Operand::Union(items.into()));
                }
                Task::IfError(node, na) => self.if_error(formula, node, na, book),
                Task::IfErrorMerge(na) => self.if_error_merge(na, book),
                Task::Array(node, base) => self.array_task(formula, node, base, book),
                Task::Mode(on) => self.array_mode = on,
                Task::Root(written) => {
                    if self.demand_top(1, Task::Root(written)) {
                        continue;
                    }
                    let operand = self.pop();
                    return Step::Done(self.answer(operand, written, book));
                }
            }
        }
        unreachable!("the root task returns")
    }

    fn unary(&mut self, op: Unary, book: &Book) {
        if self.demand_top(1, Task::Unary(op)) {
            return;
        }
        let operand = self.pop();
        let result = if let Some(array) = self.array(&operand, book) {
            map(&[&array], |v| op.apply(&v[0], book.this_year))
        } else {
            let value = self.resolve(operand, book);
            Ok(Operand::Value(lift_error(&value, |v| {
                op.apply(v, book.this_year)
            })))
        };
        self.push_operand(result);
    }

    fn binary_task(&mut self, op: Binary, book: &Book) {
        if self.demand_top(2, Task::Binary(op)) {
            return;
        }
        let right = self.pop();
        let left = self.pop();
        let result = match (self.array(&left, book), self.array(&right, book)) {
            (None, None) => {
                let left = self.resolve(left, book);
                let right = self.resolve(right, book);
                Ok(Operand::Value(binary(op, left, right, book.this_year)))
            }
            (l, r) => {
                let l = l.unwrap_or_else(|| single(self.resolve(left, book)));
                let r = r.unwrap_or_else(|| single(self.resolve(right, book)));
                map(&[&l, &r], |v| {
                    binary(op, v[0].clone(), v[1].clone(), book.this_year).into_result()
                })
            }
        };
        self.push_operand(result);
    }

    fn call_task(&mut self, function: Function, base: usize, book: &Book) {
        let pending = (base..self.operands.len()).find(|&slot| {
            self.operands[slot].pending().is_some() && (
                function.param(slot-base) != Param::Reference ||
                (function.name()==Some("CELL") && slot == base+1
                && matches!(self.resolve(self.operands[base].clone(), book), Value::Text(kind) if kind.eq_ignore_ascii_case("type") || kind.eq_ignore_ascii_case("contents")))
            )
        });
        if let Some(slot) = pending {
            self.demand(slot, Task::Call(function, base));
            return;
        }
        if function.name() == Some("GETPIVOTDATA")
            && let Some(Operand::Ref(area) | Operand::Range(area)) = self.operands.get(base + 1)
        {
            let sources = book
                .pivot_sources(Place {
                    sheet: area.sheet,
                    at: area.first,
                })
                .map(Operand::Ref)
                .collect();
            self.operands.push(Operand::Union(sources));
            self.tasks.push(Task::PivotRead(function, base));
        } else {
            self.finish_call(function, base, book);
        }
    }

    fn finish_call(&mut self, function: Function, base: usize, book: &Book) {
        let mut args = std::mem::take(&mut self.call_args);
        args.clear();
        args.extend(self.operands.drain(base..));
        let (result, mut recycled) = self.call(function, args, book);
        recycled.clear();
        self.call_args = recycled;
        self.push_operand(result);
    }

    fn if_select(&mut self, has_no: bool, book: &Book) {
        let count = 2 + usize::from(has_no);
        if self.demand_top(count, Task::IfSelect(has_no)) {
            return;
        }
        let no = if has_no {
            let operand = self.pop();
            self.stretchable(operand, book)
        } else {
            single(Value::Bool(false))
        };
        let yes = self.pop();
        let yes = self.stretchable(yes, book);
        let test = self.pop();
        let test = self.stretchable(test, book);
        let result = map(&[&test, &yes, &no], |v| match truth(&v[0]) {
            Ok(true) => Ok(v[1].clone()),
            Ok(false) => Ok(v[2].clone()),
            Err(code) => Err(code),
        });
        self.push_operand(result);
    }

    fn branch(&mut self, book: &Book) {
        let top = self.operands.len() - 1;
        if let Operand::Ref(area) = self.operands[top]
            && area.single().is_some()
        {
            self.demand(top, Task::Branch);
            return;
        }
        let operand = self.pop();
        let operand = match operand {
            Operand::Range(area) if area.single().is_some() => {
                Operand::Value(self.resolve(operand, book))
            }
            Operand::Cell(value) => Operand::Value(value),
            other => other,
        };
        self.operands.push(operand);
    }

    fn ifs(&mut self, formula: &Formula, node: Node, at: usize, book: &Book) {
        if self.demand_top(1, Task::Ifs(node, at)) {
            return;
        }
        let args = call_args(formula, node);
        let test = self.pop();
        match truth(&self.resolve(test, book)) {
            Ok(true) => {
                self.tasks.push(Task::Branch);
                self.tasks.push(Task::Enter(args[at + 1]));
            }
            Ok(false) if at + 2 < args.len() => {
                self.tasks.push(Task::Ifs(node, at + 2));
                self.tasks.push(Task::Enter(args[at + 2]));
            }
            Ok(false) => self.push(Err(Code::NotAvailable)),
            Err(code) => self.push(Err(code)),
        }
    }

    fn switch(&mut self, formula: &Formula, node: Node, at: usize, book: &Book) {
        if self.demand_top(2, Task::Switch(node, at)) {
            return;
        }
        let args = call_args(formula, node);
        let case = self.pop();
        let case = self.resolve(case, book);
        let subject = self.pop();
        let subject = self.resolve(subject, book);
        if let Value::Error(code) = subject {
            self.push(Err(code));
            return;
        }
        if let Value::Error(code) = case {
            self.push(Err(code));
            return;
        }
        if compare(&subject, &case).is_ok_and(Ordering::is_eq) {
            self.tasks.push(Task::Branch);
            self.tasks.push(Task::Enter(args[at + 1]));
        } else if at + 3 < args.len() {
            self.operands.push(Operand::Value(subject));
            self.tasks.push(Task::Switch(node, at + 2));
            self.tasks.push(Task::Enter(args[at + 2]));
        } else if at + 3 == args.len() {
            self.tasks.push(Task::Branch);
            self.tasks.push(Task::Enter(args[at + 2]));
        } else {
            self.push(Err(Code::NotAvailable));
        }
    }

    fn choose(&mut self, formula: &Formula, node: Node, book: &Book) {
        if self.demand_top(1, Task::Choose(node)) {
            return;
        }
        let args = call_args(formula, node);
        let index = self.pop();
        let indices = match &index {
            Operand::Array(array) => Some(array.clone()),
            Operand::Range(area) if area.single().is_none() => {
                match functions::materialize(*area, book) {
                    Ok(array) => Some(Rc::new(array)),
                    Err(code) => return self.push(Err(code)),
                }
            }
            _ => None,
        };
        if let Some(indices) = indices {
            self.tasks.push(Task::ChooseArray {
                indices,
                base: self.operands.len(),
            });
            // With an array index, Excel evaluates every value argument once.
            for &arg in args.iter().skip(1).rev() {
                self.enter_as_array(arg);
            }
            return;
        }
        match choose_index(&self.resolve(index, book), args.len(), book.this_year) {
            Ok(index) => {
                self.tasks.push(Task::Branch);
                self.tasks.push(Task::Enter(args[index]));
            }
            Err(code) => self.push(Err(code)),
        }
    }

    fn choose_array(&mut self, indices: Rc<Array>, base: usize, book: &Book) {
        if let Some(slot) =
            (base..self.operands.len()).find(|&slot| self.operands[slot].pending().is_some())
        {
            self.demand(slot, Task::ChooseArray { indices, base });
            return;
        }
        let choices = self
            .operands
            .split_off(base)
            .into_iter()
            .map(|operand| match operand {
                Operand::Range(area) => match functions::materialize(area, book) {
                    Ok(array) => Rc::new(array),
                    Err(code) => single(Value::Error(code)),
                },
                other => self.stretchable(other, book),
            })
            .collect::<Vec<_>>();
        let rows = choices
            .iter()
            .fold(indices.rows, |rows, choice| rows.max(choice.rows));
        let cols = choices
            .iter()
            .fold(indices.cols, |cols, choice| cols.max(choice.cols));
        if rows.saturating_mul(cols) > MAX_ARRAY {
            return self.push(Err(Code::Number));
        }
        let mut values = Vec::with_capacity(rows * cols);
        for row in 0..rows {
            for col in 0..cols {
                values.push(
                    match choose_index(
                        &indices.stretched(row, col),
                        choices.len() + 1,
                        book.this_year,
                    ) {
                        Ok(index) => choices[index - 1].stretched(row, col),
                        Err(code) => Value::Error(code),
                    },
                );
            }
        }
        self.push_operand(
            Array::new(rows, cols, values).map(|array| Operand::Array(Rc::new(array))),
        );
    }

    fn enter_as_array(&mut self, node: Node) {
        self.tasks.push(Task::Mode(self.array_mode));
        self.tasks.push(Task::Enter(node));
        self.tasks.push(Task::Mode(true));
    }

    fn if_error_merge(&mut self, na: bool, book: &Book) {
        if self.demand_top(1, Task::IfErrorMerge(na)) {
            return;
        }
        let alternative = self.pop();
        let alternative = self.stretchable(alternative, book);
        let Operand::Array(value) = self.pop() else {
            unreachable!("IFERROR merges into an array")
        };
        let result = map(&[&value, &alternative], |v| {
            Ok(if catches(&v[0], na) {
                v[1].clone()
            } else {
                v[0].clone()
            })
        });
        self.push_operand(result);
    }

    fn array_task(&mut self, formula: &Formula, node: Node, base: usize, book: &Book) {
        if (base..self.operands.len())
            .find(|&slot| self.operands[slot].pending().is_some())
            .is_some_and(|slot| self.demand(slot, Task::Array(node, base)))
        {
            return;
        }
        let Expr::Array(rows) = &formula.nodes[node] else {
            unreachable!("array literal")
        };
        let items: Vec<Operand> = self.operands.drain(base..).collect();
        let result = self.literal(rows, items, book);
        self.push_operand(result);
    }

    fn enter(&mut self, formula: &Formula, node: Node, book: &Book) {
        match &formula.nodes[node] {
            Expr::NamedLambda(target) => self.tasks.push(Task::Enter(*target)),
            Expr::Local(local) => {
                let value = self
                    .bindings
                    .iter()
                    .rev()
                    .find(|(binding, _)| {
                        matches!(&formula.nodes[*binding], Expr::Local(b) if b.name == local.name)
                    })
                    .map_or(Operand::Value(Value::Error(Code::Name)), |(_, v)| v.clone());
                self.operands.push(value);
            }
            Expr::Invoke(callee, args) => {
                self.tasks.push(Task::Invoke(self.operands.len()));
                for &arg in args.as_slice().iter().rev() {
                    if matches!(formula.nodes[arg], Expr::Literal(Value::Empty)) {
                        self.tasks.push(Task::Omitted);
                    } else {
                        self.enter_as_array(arg);
                    }
                }
                self.tasks.push(Task::Enter(*callee));
            }
            Expr::Invalid => self.push(Err(Code::Value)),
            Expr::InvalidRef => self.push(Err(Code::Reference)),
            Expr::Literal(value) => self.push(Ok(value.clone())),
            Expr::Link(key) => match book.link(key) {
                crate::data_links::LinkAnswer::Value(value) => self.push(Ok(value)),
                crate::data_links::LinkAnswer::Array(rows, cols, values) => self.push_operand(
                    Array::new(rows, cols, values).map(|array| Operand::Array(Rc::new(array))),
                ),
            },
            Expr::Reference(rel) => self.operands.push(Operand::Ref(rel.resolve(self.place))),
            Expr::Table(reference) => match book.table_area(reference, self.place) {
                Ok((area, table)) => {
                    // The whole table counts as read: its header names the columns.
                    if let Some(read) = &mut self.read {
                        read.push(table);
                    }
                    self.operands.push(Operand::Ref(area));
                }
                Err(code) => self.push(Err(code)),
            },
            Expr::Array(rows) => {
                self.tasks.push(Task::Array(node, self.operands.len()));
                for &item in rows.iter().flatten().rev() {
                    self.tasks.push(Task::Enter(item));
                }
            }
            Expr::Union(items) => {
                self.tasks.push(Task::Union(self.operands.len()));
                for &item in items.iter().rev() {
                    self.tasks.push(Task::Enter(item));
                }
            }
            Expr::Unary(op, node) => {
                self.tasks.push(Task::Unary(*op));
                self.tasks.push(Task::Enter(*node));
            }
            Expr::Binary(op, left, right) => {
                self.tasks.push(Task::Binary(*op));
                self.tasks.push(Task::Enter(*right));
                self.tasks.push(Task::Enter(*left));
            }
            Expr::Call(function, args) => {
                let args = args.as_slice();
                let Some(spec) = function.spec() else {
                    return self.push(Err(Code::Name));
                };
                if !spec.accepts(args.len()) {
                    return self.push(Err(Code::NotAvailable));
                }
                match spec.imp {
                    Imp::Lazy(lazy) => self.enter_lazy(formula, lazy, node, args),
                    Imp::Eager(_) => {
                        self.tasks.push(Task::Call(*function, self.operands.len()));
                        let arrays = spec.arrays && !self.array_mode;
                        for (i, &arg) in args.iter().enumerate().rev() {
                            let bracket = arrays && function.param(i) != Param::Reference;
                            if bracket {
                                self.tasks.push(Task::Mode(false));
                            }
                            self.tasks.push(Task::Enter(arg));
                            if bracket {
                                self.tasks.push(Task::Mode(true));
                            }
                        }
                    }
                }
            }
        }
    }

    fn enter_lazy(&mut self, formula: &Formula, lazy: Lazy, node: Node, args: &[Node]) {
        match lazy {
            Lazy::Let | Lazy::Lambda => {
                let stride = if lazy == Lazy::Let { 2 } else { 1 };
                let (body, bindings) = args.split_last().expect("has body");
                if !bindings.len().is_multiple_of(stride)
                    || bindings
                        .iter()
                        .step_by(stride)
                        .any(|&n| !matches!(formula.nodes[n], Expr::Local(_)))
                {
                    return self.push(Err(Code::Value));
                }
                if lazy == Lazy::Lambda {
                    let required = bindings
                        .iter()
                        .take_while(|&&n| {
                            !matches!(&formula.nodes[n], Expr::Local(local) if local.optional)
                        })
                        .count();
                    if bindings[required..].iter().any(
                        |&n| matches!(&formula.nodes[n], Expr::Local(local) if !local.optional),
                    ) {
                        return self.push(Err(Code::Value));
                    }
                    self.operands.push(Operand::Closure(Rc::new(Closure {
                        parameters: bindings.to_vec(),
                        required,
                        body: *body,
                        captured: self.bindings.clone(),
                    })));
                } else {
                    self.tasks.push(Task::Leave(self.bindings.len()));
                    self.enter_as_array(*body);
                    for pair in bindings.chunks_exact(2).rev() {
                        self.tasks.push(Task::Bind(pair[0]));
                        self.enter_as_array(pair[1]);
                    }
                }
            }
            Lazy::Group(pivot) => {
                self.tasks.push(Task::Group(pivot, self.operands.len()));
                let callback = 2 + usize::from(pivot);
                for (i, &arg) in args.iter().enumerate().rev() {
                    if i == callback {
                        self.enter_callback(formula, arg);
                    } else {
                        self.enter_as_array(arg);
                    }
                }
            }
            Lazy::Helper(kind) => {
                self.tasks.push(Task::Helper(kind, self.operands.len()));
                self.enter_callback(formula, *args.last().expect("helper callback"));
                for &arg in args[..args.len() - 1].iter().rev() {
                    self.enter_as_array(arg);
                }
            }
            Lazy::If => {
                self.tasks.push(Task::If(node));
                self.tasks.push(Task::Enter(args[0]));
            }
            Lazy::Ifs => {
                if !args.len().is_multiple_of(2) {
                    return self.push(Err(Code::NotAvailable));
                }
                self.tasks.push(Task::Ifs(node, 0));
                self.tasks.push(Task::Enter(args[0]));
            }
            Lazy::Switch => {
                self.tasks.push(Task::Switch(node, 1));
                self.tasks.push(Task::Enter(args[1]));
                self.tasks.push(Task::Enter(args[0]));
            }
            Lazy::Choose => {
                self.tasks.push(Task::Choose(node));
                self.enter_as_array(args[0]);
            }
            Lazy::IfError | Lazy::IfNa => {
                self.tasks.push(Task::IfError(node, lazy == Lazy::IfNa));
                self.tasks.push(Task::Enter(args[0]));
            }
        }
    }

    fn choose_if(&mut self, formula: &Formula, node: Node, book: &Book) {
        if self.demand_top(1, Task::If(node)) {
            return;
        }
        let args = call_args(formula, node);
        let test = self.pop();
        if let Some(array) = self.array(&test, book) {
            self.operands.push(Operand::Array(array));
            self.tasks.push(Task::IfSelect(args.len() > 2));
            if let Some(&no) = args.get(2) {
                self.tasks.push(Task::Enter(no));
            }
            self.tasks.push(Task::Enter(args[1]));
            return;
        }
        match truth(&self.resolve(test, book)) {
            Ok(true) => {
                self.tasks.push(Task::Branch);
                self.tasks.push(Task::Enter(args[1]));
            }
            Ok(false) => match args.get(2) {
                Some(&no) => {
                    self.tasks.push(Task::Branch);
                    self.tasks.push(Task::Enter(no));
                }
                None => self.push(Ok(Value::Bool(false))),
            },
            Err(code) => self.push(Err(code)),
        }
    }

    fn if_error(&mut self, formula: &Formula, node: Node, na: bool, book: &Book) {
        let top = self.operands.len() - 1;
        if self.demand(top, Task::IfError(node, na)) {
            return;
        }
        let args = call_args(formula, node);
        let operand = self.pop();
        let operand = match self.array(&operand, book) {
            Some(array) => Operand::Array(array),
            None => match operand {
                Operand::Range(area) if area.single().is_none() => operand,
                other => Operand::Value(self.resolve(other, book)),
            },
        };
        let caught = match &operand {
            Operand::Value(value) => catches(value, na),
            Operand::Array(array) => {
                if array.values.iter().any(|v| catches(v, na)) {
                    self.operands.push(operand);
                    self.tasks.push(Task::IfErrorMerge(na));
                    match args.get(1) {
                        Some(&alternative) => self.tasks.push(Task::Enter(alternative)),
                        None => self.push(Ok(Value::Empty)),
                    }
                    return;
                }
                false
            }
            _ => false,
        };
        if caught {
            match args.get(1) {
                Some(&alternative) => {
                    self.tasks.push(Task::Branch);
                    self.tasks.push(Task::Enter(alternative));
                }
                None => self.push(Ok(Value::Empty)),
            }
        } else {
            self.operands.push(operand);
        }
    }

    fn push_operand(&mut self, result: Result<Operand>) {
        match result {
            Ok(operand) => self.operands.push(operand),
            Err(code) => self.push(Err(code)),
        }
    }

    /// The value an operand stands for where one value is wanted. A range gives the cell in
    /// the formula's own row or column ("implicit intersection"); an array its first value.
    fn resolve(&self, operand: Operand, book: &Book) -> Value {
        match operand {
            Operand::Value(value) | Operand::Cell(value) => value,
            Operand::Range(area) | Operand::Ref(area) => match intersect(area, self.place) {
                Some(place) => book.value(place),
                None => Value::Error(Code::Value),
            },
            Operand::Array(array) => array.values[0].clone(),
            Operand::Closure(_) | Operand::Builtin(_) => Value::Error(Code::Calc),
            Operand::Omitted => Value::Empty,
            Operand::Union(_) => Value::Error(Code::Value),
        }
    }

    /// The operand as an array, when it is one: always for an array, and for a range of more
    /// than one cell in array mode.
    fn array(&self, operand: &Operand, book: &Book) -> Option<Rc<Array>> {
        match operand {
            Operand::Array(array) if array.values.len() > 1 => Some(array.clone()),
            Operand::Range(area) if self.array_mode && area.single().is_none() => Some(Rc::new(
                functions::materialize(*area, book)
                    .unwrap_or_else(|code| single(Value::Error(code)).as_ref().clone()),
            )),
            _ => None,
        }
    }

    fn stretchable(&self, operand: Operand, book: &Book) -> Rc<Array> {
        self.array(&operand, book)
            .unwrap_or_else(|| single(self.resolve(operand, book)))
    }

    fn call(
        &mut self,
        function: Function,
        mut args: Vec<Operand>,
        book: &Book,
    ) -> (Result<Operand>, Vec<Operand>) {
        let mut lifted = Vec::new();
        for (i, arg) in args.iter_mut().enumerate() {
            if !matches!(function.param(i), Param::Scalar | Param::Errors) {
                continue;
            }
            if let Some(array) = self.array(arg, book) {
                lifted.push(i);
                *arg = Operand::Array(array);
            } else if !matches!(arg, Operand::Value(_) | Operand::Cell(_)) {
                let referenced = matches!(arg, Operand::Range(_));
                let value =
                    self.resolve(std::mem::replace(arg, Operand::Value(Value::Empty)), book);
                *arg = if referenced {
                    Operand::Cell(value)
                } else {
                    Operand::Value(value)
                };
            }
        }
        if lifted.is_empty() {
            return self.invoke(function, args, book);
        }
        // A function of single values given arrays applies to each of their elements.
        let arrays: Vec<Rc<Array>> = lifted
            .iter()
            .map(|&i| match &args[i] {
                Operand::Array(array) => array.clone(),
                _ => unreachable!("lifted argument"),
            })
            .collect();
        let rows = arrays.iter().map(|a| a.rows).max().unwrap_or(1);
        let cols = arrays.iter().map(|a| a.cols).max().unwrap_or(1);
        if rows.saturating_mul(cols) > MAX_ARRAY {
            return (Err(Code::Number), args);
        }
        let mut values = Vec::with_capacity(rows * cols);
        let mut each = Vec::with_capacity(args.len());
        for r in 0..rows {
            for c in 0..cols {
                each.clear();
                each.extend(args.iter().cloned());
                for (&i, array) in lifted.iter().zip(&arrays) {
                    each[i] = Operand::Value(array.stretched(r, c));
                }
                let (result, recycled) = self.invoke(function, each, book);
                each = recycled;
                values.push(match result {
                    Ok(operand) => self.resolve_answer(operand, book),
                    Err(code) => Value::Error(code),
                });
            }
        }
        let res = Array::new(rows, cols, values).map(|a| Operand::Array(Rc::new(a)));
        (res, args)
    }

    /// One element of a lifted call: a reference it gives is read now.
    fn resolve_answer(&self, operand: Operand, book: &Book) -> Value {
        match operand {
            Operand::Ref(area) | Operand::Range(area) => match area.single() {
                Some(place) => book.value(place),
                None => book.value(Place {
                    sheet: area.sheet,
                    at: area.first,
                }),
            },
            other => self.resolve(other, book),
        }
    }

    fn invoke(
        &mut self,
        function: Function,
        args: Vec<Operand>,
        book: &Book,
    ) -> (Result<Operand>, Vec<Operand>) {
        for (i, arg) in args.iter().enumerate() {
            if function.param(i) == Param::Scalar
                && let Operand::Value(Value::Error(code)) | Operand::Cell(Value::Error(code)) = arg
            {
                return (Err(*code), args);
            }
        }
        let Some(spec) = function.spec() else {
            return (Err(Code::Name), args);
        };
        let Imp::Eager(imp) = spec.imp else {
            unreachable!("lazy functions are evaluated by tasks")
        };
        let mut call = Call {
            args,
            book,
            place: self.place,
            random: &mut self.random,
            link: &mut self.link,
        };
        let result = imp(&mut call);
        (result, call.args)
    }

    fn literal(&self, rows: &[Vec<Node>], items: Vec<Operand>, book: &Book) -> Result<Operand> {
        let mut items = items.into_iter();
        let mut blocks: Vec<Rc<Array>> = Vec::new();
        for row in rows {
            let parts: Vec<Rc<Array>> = row
                .iter()
                .map(|_| {
                    let item = items.next().expect("array item");
                    match item {
                        Operand::Range(area) => functions::materialize(area, book).map(Rc::new),
                        Operand::Array(array) => Ok(array),
                        other => Ok(single(self.resolve(other, book))),
                    }
                })
                .collect::<Result<_>>()?;
            let height = parts[0].rows;
            if parts.iter().any(|p| p.rows != height) {
                return Err(Code::Value);
            }
            let width: usize = parts.iter().map(|p| p.cols).sum();
            let mut values = Vec::with_capacity(height * width);
            for r in 0..height {
                for part in &parts {
                    values.extend_from_slice(part.row(r));
                }
            }
            blocks.push(Rc::new(Array::new(height, width, values)?));
        }
        let width = blocks[0].cols;
        if blocks.iter().any(|b| b.cols != width) {
            return Err(Code::Value);
        }
        let height = blocks.iter().map(|b| b.rows).sum();
        let values = blocks
            .iter()
            .flat_map(|b| b.values.iter().cloned())
            .collect();
        let array = Array::new(height, width, values)?;
        Ok(Operand::Array(Rc::new(array)))
    }

    fn answer(&self, operand: Operand, written: bool, book: &Book) -> Answer {
        match operand {
            // Spilling a written range (`=A1:A2`) is a later change of the spec
            // (SHEETS-FORMULA-003); a range a function gives spills, as in Sheets.
            Operand::Range(area) if area.single().is_none() && written => {
                Answer::Value(Value::Error(Code::Value))
            }
            Operand::Range(area) if area.single().is_none() => {
                match functions::materialize(area, book) {
                    Ok(array) => Answer::Array(Rc::new(array)),
                    Err(code) => Answer::Value(Value::Error(code)),
                }
            }
            Operand::Array(array) if array.values.len() > 1 => Answer::Array(array),
            // An empty cell a formula gives is 0, as in Excel (`=Summary!B4`).
            Operand::Range(area) => Answer::Value(
                match book.value(Place {
                    sheet: area.sheet,
                    at: area.first,
                }) {
                    Value::Empty => Value::Number(0.0),
                    value => value,
                },
            ),
            other => Answer::Value(self.resolve(other, book)),
        }
    }
}

/// Whether a formula's answer can be a range as written: a reference, or one that `IF` or
/// another function choosing among its arguments gives.
pub(super) fn is_written_ast(nodes: &[Expr], root: Node) -> bool {
    match nodes.get(root) {
        Some(Expr::Reference(_) | Expr::InvalidRef) => true,
        Some(Expr::Call(function, args)) => {
            let mut pending: Vec<Node> = match function.spec().map(|spec| spec.imp) {
                Some(Imp::Lazy(Lazy::IfError | Lazy::IfNa)) => args.as_slice().to_vec(),
                Some(Imp::Lazy(Lazy::Let | Lazy::Lambda | Lazy::Helper(_) | Lazy::Group(_))) => {
                    return false;
                }
                Some(Imp::Lazy(_)) => args.as_slice().iter().skip(1).copied().collect(),
                _ => return false,
            };
            while let Some(node) = pending.pop() {
                match &nodes[node] {
                    Expr::Reference(_) | Expr::InvalidRef => return true,
                    Expr::Call(function, args) => match function.spec().map(|spec| spec.imp) {
                        Some(Imp::Lazy(Lazy::IfError | Lazy::IfNa)) => {
                            pending.extend(args.as_slice());
                        }
                        Some(Imp::Lazy(
                            Lazy::Let | Lazy::Lambda | Lazy::Helper(_) | Lazy::Group(_),
                        )) => {}
                        Some(Imp::Lazy(_)) => pending.extend(args.as_slice().iter().skip(1)),
                        _ => {}
                    },
                    _ => {}
                }
            }
            false
        }
        _ => false,
    }
}

/// The arguments of the call at `node`.
fn choose_index(value: &Value, limit: usize, year: i32) -> Result<usize> {
    functions::whole(number(value, year)?)
        .filter(|&i| (1..limit).contains(&i))
        .ok_or(Code::Value)
}

fn call_args(formula: &Formula, node: Node) -> &[Node] {
    match &formula.nodes[node] {
        Expr::Call(_, args) => args.as_slice(),
        _ => unreachable!("a lazy function's node is its call"),
    }
}

/// The cell of a range in the formula's row (for a column) or column (for a row).
fn intersect(area: Area, place: Place) -> Option<Place> {
    if let Some(single) = area.single() {
        return Some(single);
    }
    let at = if area.first.col == area.last.col
        && (area.first.row..=area.last.row).contains(&place.at.row)
    {
        crate::CellRef {
            row: place.at.row,
            col: area.first.col,
        }
    } else if area.first.row == area.last.row
        && (area.first.col..=area.last.col).contains(&place.at.col)
    {
        crate::CellRef {
            row: area.first.row,
            col: place.at.col,
        }
    } else {
        return None;
    };
    Some(Place {
        sheet: area.sheet,
        at,
    })
}

fn catches(value: &Value, na_only: bool) -> bool {
    match value {
        Value::Error(code) => !na_only || *code == Code::NotAvailable,
        _ => false,
    }
}

pub(super) fn single(value: Value) -> Rc<Array> {
    Rc::new(Array {
        rows: 1,
        cols: 1,
        values: vec![value],
    })
}

/// Applies `f` to the elements of arrays stretched to the largest's size.
pub(super) fn map(arrays: &[&Rc<Array>], f: impl Fn(&[Value]) -> Result<Value>) -> Result<Operand> {
    let rows = arrays.iter().map(|a| a.rows).max().unwrap_or(1);
    let cols = arrays.iter().map(|a| a.cols).max().unwrap_or(1);
    if rows.saturating_mul(cols) > MAX_ARRAY {
        return Err(Code::Number);
    }
    let mut values = Vec::with_capacity(rows * cols);
    let mut each = Vec::with_capacity(arrays.len());
    for r in 0..rows {
        for c in 0..cols {
            each.clear();
            each.extend(arrays.iter().map(|a| a.stretched(r, c)));
            values.push(f(&each).unwrap_or_else(Value::Error));
        }
    }
    Ok(Operand::Array(Rc::new(Array::new(rows, cols, values)?)))
}

fn lift_error(value: &Value, f: impl Fn(&Value) -> Result<Value>) -> Value {
    f(value).unwrap_or_else(Value::Error)
}

trait IntoResult {
    fn into_result(self) -> Result<Value>;
}

impl IntoResult for Value {
    fn into_result(self) -> Result<Value> {
        match self {
            Value::Error(code) => Err(code),
            value => Ok(value),
        }
    }
}

fn binary(op: Binary, left: Value, right: Value, year: i32) -> Value {
    let result = left.into_result().and_then(|left| {
        let right = right.into_result()?;
        op.apply(left, right, year)
    });
    result.unwrap_or_else(Value::Error)
}

/// A count as a number. Counts in a sheet are far below 2^53, where `f64` is exact.
#[allow(clippy::cast_precision_loss)]
pub(super) fn count(n: usize) -> f64 {
    n as f64
}

pub(super) fn finite(n: f64) -> Result<Value> {
    if n.is_finite() {
        Ok(Value::Number(n))
    } else {
        Err(Code::Number)
    }
}

pub(super) fn number(value: &Value, year: i32) -> Result<f64> {
    match value {
        Value::Number(n) => Ok(*n),
        Value::Bool(b) => Ok(f64::from(*b)),
        // An empty text is 0, as an empty cell is: `=""+1` is 1 in Sheets (not Excel's #VALUE!).
        Value::Empty => Ok(0.0),
        Value::Text(text) if text.is_empty() => Ok(0.0),
        Value::Text(text) => numeric_text(text, year),
        Value::Error(code) => Err(*code),
    }
}

/// A text used as a number: a decimal, or what Sheets reads as a number when typed: an amount
/// (`$1,234.50`), a percentage, a date or a time (`"1/2/2020"+0` is 43832).
pub(super) fn numeric_text(text: &str, year: i32) -> Result<f64> {
    let text = text.trim();
    let n = if is_decimal(text) {
        text.parse().map_err(|_| Code::Value)?
    } else {
        crate::numfmt::read_typed(text, year)
            .ok_or(Code::Value)?
            .number
    };
    if n.is_finite() {
        Ok(n)
    } else {
        Err(Code::Number)
    }
}

pub(super) fn text(value: Value) -> Result<String> {
    match value {
        Value::Text(s) => Ok(s.to_string()),
        Value::Number(n) => Ok(number_text(n)),
        Value::Bool(b) => Ok(if b { "TRUE" } else { "FALSE" }.into()),
        Value::Empty => Ok(String::new()),
        Value::Error(code) => Err(code),
    }
}

/// A number written as Sheets writes one into text: at most 15 significant digits, so that
/// `0.1+0.2` reads `0.3`, and in scientific notation when very large or small.
pub(super) fn number_text(n: f64) -> String {
    if n == 0.0 {
        return "0".into();
    }
    let scientific = format!("{:.14e}", n.abs());
    let (mantissa, exponent) = scientific.split_once('e').expect("scientific notation");
    let exponent: i32 = exponent.parse().expect("scientific exponent");
    let digits = mantissa.replace('.', "");
    let digits = digits.trim_end_matches('0');
    let sign = if n < 0.0 { "-" } else { "" };
    if !(-10..15).contains(&exponent) {
        let (first, rest) = digits.split_at(1);
        let point = if rest.is_empty() { "" } else { "." };
        let e_sign = if exponent < 0 { "-" } else { "+" };
        return format!("{sign}{first}{point}{rest}E{e_sign}{:02}", exponent.abs());
    }
    let mut out = String::from(sign);
    if exponent < 0 {
        out.push_str("0.");
        for _ in 0..(-exponent - 1) {
            out.push('0');
        }
        out.push_str(digits);
    } else {
        let whole = usize::try_from(exponent).expect("non-negative exponent") + 1;
        if digits.len() <= whole {
            out.push_str(digits);
            for _ in digits.len()..whole {
                out.push('0');
            }
        } else {
            out.push_str(&digits[..whole]);
            out.push('.');
            out.push_str(&digits[whole..]);
        }
    }
    out
}

// Excel's cell text limit also bounds intermediate formula text.
pub(super) const MAX_TEXT_RESULT: usize = crate::MAX_INPUT_LEN;

#[derive(Default)]
pub(super) struct TextOutput {
    pub(super) value: String,
    chars: usize,
}

impl TextOutput {
    pub(super) fn append(&mut self, part: &str) -> Result<()> {
        self.chars += part.chars().count();
        if self.chars > MAX_TEXT_RESULT {
            return Err(Code::Value);
        }
        self.value.push_str(part);
        Ok(())
    }
}

pub(super) fn bounded_text(value: String) -> Result<Value> {
    if value.chars().count() > MAX_TEXT_RESULT {
        Err(Code::Value)
    } else {
        Ok(Value::Text(std::sync::Arc::from(value)))
    }
}

pub(super) fn truth(value: &Value) -> Result<bool> {
    match value {
        Value::Bool(b) => Ok(*b),
        Value::Number(n) => Ok(*n != 0.0),
        Value::Empty => Ok(false),
        Value::Text(t) if t.eq_ignore_ascii_case("true") => Ok(true),
        Value::Text(t) if t.eq_ignore_ascii_case("false") => Ok(false),
        Value::Text(_) => Err(Code::Value),
        Value::Error(code) => Err(*code),
    }
}

pub(super) fn compare(left: &Value, right: &Value) -> Result<Ordering> {
    use Ordering::{Equal, Greater, Less};
    use Value as V;
    match (left, right) {
        (V::Error(code), _) | (_, V::Error(code)) => Err(*code),
        (V::Number(a), V::Number(b)) => a.partial_cmp(b).ok_or(Code::Number),
        (V::Text(a), V::Text(b)) => Ok(crate::cell::cmp_lower(a, b)),
        (V::Bool(a), V::Bool(b)) => Ok(a.cmp(b)),
        (V::Empty, V::Number(_)) => compare(&V::Number(0.0), right),
        (V::Empty, V::Bool(_)) => compare(&V::Bool(false), right),
        (V::Empty, V::Text(b)) => Ok(if b.is_empty() { Equal } else { Less }),
        (V::Empty, V::Empty) => Ok(Equal),
        (_, V::Empty) => Ok(compare(right, left)?.reverse()),
        (V::Number(_), _) | (V::Text(_), V::Bool(_)) => Ok(Less),
        (V::Bool(_), _) | (V::Text(_), V::Number(_)) => Ok(Greater),
    }
}

impl Unary {
    fn apply(self, value: &Value, year: i32) -> Result<Value> {
        let n = number(value, year)?;
        finite(match self {
            Self::Negate => -n,
            Self::Positive => n,
            Self::Percent => n / 100.0,
        })
    }
}

impl Binary {
    fn apply(self, left: Value, right: Value, year: i32) -> Result<Value> {
        match self {
            Self::Join => bounded_text(text(left)? + &text(right)?),
            Self::Equal
            | Self::NotEqual
            | Self::Less
            | Self::Greater
            | Self::LessEqual
            | Self::GreaterEqual => {
                let order = compare(&left, &right)?;
                Ok(Value::Bool(match self {
                    Self::Equal => order.is_eq(),
                    Self::NotEqual => order.is_ne(),
                    Self::Less => order.is_lt(),
                    Self::Greater => order.is_gt(),
                    Self::LessEqual => order.is_le(),
                    Self::GreaterEqual => order.is_ge(),
                    _ => unreachable!(),
                }))
            }
            _ => {
                let (a, b) = (number(&left, year)?, number(&right, year)?);
                finite(match self {
                    Self::Add => a + b,
                    Self::Subtract => a - b,
                    Self::Multiply => a * b,
                    Self::Divide if b == 0.0 => return Err(Code::DivideByZero),
                    Self::Divide => a / b,
                    Self::Power if a == 0.0 && b == 0.0 => return Err(Code::Number),
                    Self::Power if a == 0.0 && b < 0.0 => return Err(Code::DivideByZero),
                    Self::Power => a.powf(b),
                    _ => unreachable!(),
                })
            }
        }
    }
}

mod grouping;
mod iteration;

#[derive(Clone, Debug)]
pub(super) struct Closure {
    parameters: Vec<Node>,
    required: usize,
    body: Node,
    captured: Vec<(Node, Operand)>,
}

impl Evaluation {
    fn apply_closure(&mut self, closure: &Closure, args: Vec<Operand>) {
        if !(closure.required..=closure.parameters.len()).contains(&args.len()) {
            return self.push(Err(Code::Value));
        }
        if self.call_depth >= 253 {
            return self.push(Err(Code::Number));
        }
        self.call_depth += 1;
        self.tasks.push(Task::Restore(std::mem::replace(
            &mut self.bindings,
            closure.captured.clone(),
        )));
        self.bindings.extend(
            closure
                .parameters
                .iter()
                .copied()
                .zip(args.into_iter().chain(std::iter::repeat(Operand::Omitted))),
        );
        self.enter_as_array(closure.body);
    }
}

impl Evaluation {
    fn enter_callback(&mut self, formula: &Formula, node: Node) {
        if let Expr::Table(name) = &formula.nodes[node]
            && name.implicit
            && name.sheet.is_none()
        {
            let fun = Function::named(&name.table);
            if fun
                .spec()
                .is_some_and(|spec| matches!(spec.imp, Imp::Eager(_)))
            {
                self.tasks.push(Task::Builtin(fun));
                return;
            }
        }
        self.enter_as_array(node);
    }
    fn callback(&mut self, callback: &Operand, args: Vec<Operand>) {
        match callback {
            Operand::Closure(closure) => self.apply_closure(closure, args),
            Operand::Builtin(f) if f.spec().is_some_and(|spec| spec.accepts(args.len())) => {
                self.tasks.push(Task::Call(*f, self.operands.len()));
                self.operands.extend(args);
            }
            _ => self.push(Err(Code::Value)),
        }
    }
    fn callback_array(&self, op: Operand, book: &Book) -> Result<Rc<Array>> {
        match op {
            Operand::Range(area) => functions::materialize(area, book).map(Rc::new),
            Operand::Array(a) => Ok(a),
            v => Ok(single(self.resolve(v, book))),
        }
    }
}
