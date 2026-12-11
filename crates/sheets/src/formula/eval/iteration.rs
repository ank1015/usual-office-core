//! Each helper suspends while its LAMBDA body is evaluated by the ordinary task stack.
use super::{
    Array, Book, Code, Evaluation, MAX_ARRAY, Operand, Rc, Result, Task, Value, functions, number,
    single,
};
use functions::Helper;

#[derive(Debug)]
pub(super) struct Iteration {
    kind: Helper,
    closure: Operand,
    arrays: Vec<Rc<Array>>,
    rows: usize,
    cols: usize,
    next: usize,
    accumulator: Operand,
    values: Vec<Value>,
}

impl Iteration {
    fn new(kind: Helper, mut args: Vec<Operand>, book: &Book, eval: &Evaluation) -> Result<Self> {
        let Some(closure @ (Operand::Closure(_) | Operand::Builtin(_))) = args.pop() else {
            return Err(Code::Value);
        };
        let mut accumulator = Operand::Value(Value::Empty);
        let mut arrays = Vec::new();
        let (rows, cols, arity) = if kind == Helper::MakeArray {
            let dimension = |i: usize| {
                functions::whole(number(
                    &eval.resolve(args[i].clone(), book),
                    book.this_year,
                )?)
                .filter(|&n| n > 0)
                .ok_or(Code::Value)
            };
            (dimension(0)?, dimension(1)?, 2)
        } else {
            if matches!(kind, Helper::Scan | Helper::Reduce) {
                accumulator = args.remove(0);
            }
            for arg in args {
                arrays.push(match arg {
                    Operand::Range(area) => Rc::new(functions::materialize(area, book)?),
                    Operand::Array(array) => array,
                    other => single(eval.resolve(other, book)),
                });
            }
            let (rows, cols) = (arrays[0].rows, arrays[0].cols);
            match kind {
                Helper::ByRow => (rows, 1, 1),
                Helper::ByCol => (1, cols, 1),
                Helper::Map => (
                    arrays.iter().map(|a| a.rows).max().unwrap_or(1),
                    arrays.iter().map(|a| a.cols).max().unwrap_or(1),
                    arrays.len(),
                ),
                _ => (rows, cols, 2),
            }
        };
        if !match &closure {
            Operand::Closure(f) => f.parameters.len() == arity,
            Operand::Builtin(f) => f.spec().is_some_and(|spec| spec.accepts(arity)),
            _ => false,
        } {
            return Err(Code::Value);
        }
        if rows.saturating_mul(cols) > MAX_ARRAY {
            return Err(Code::Number);
        }
        Ok(Self {
            kind,
            closure,
            arrays,
            rows,
            cols,
            next: 0,
            accumulator,
            values: Vec::new(),
        })
    }

    fn arguments(&self) -> Vec<Operand> {
        let (row, col) = (self.next / self.cols, self.next % self.cols);
        let val = |value: &Value| Operand::Value(value.clone());
        match self.kind {
            Helper::MakeArray => vec![
                Operand::Value(Value::Number(super::count(row + 1))),
                Operand::Value(Value::Number(super::count(col + 1))),
            ],
            Helper::Map => self
                .arrays
                .iter()
                .map(|a| {
                    if row < a.rows && col < a.cols {
                        val(a.get(row, col))
                    } else {
                        Operand::Value(Value::Error(Code::NotAvailable))
                    }
                })
                .collect(),
            Helper::Scan | Helper::Reduce => {
                vec![self.accumulator.clone(), val(self.arrays[0].get(row, col))]
            }
            Helper::ByRow | Helper::ByCol => {
                let a = &self.arrays[0];
                let slice = if self.kind == Helper::ByRow {
                    Array {
                        rows: 1,
                        cols: a.cols,
                        values: a.row(row).to_vec(),
                    }
                } else {
                    Array {
                        rows: a.rows,
                        cols: 1,
                        values: (0..a.rows).map(|r| a.get(r, col).clone()).collect(),
                    }
                };
                vec![Operand::Array(Rc::new(slice))]
            }
        }
    }
}
impl Evaluation {
    pub(super) fn start_iteration(&mut self, kind: Helper, base: usize, book: &Book) {
        if self.demand_top(self.operands.len() - base, Task::Helper(kind, base)) {
            return;
        }
        let args = self.operands.split_off(base);
        match Iteration::new(kind, args, book, self) {
            Ok(state) => self.advance(Box::new(state), book),
            Err(code) => self.push(Err(code)),
        }
    }

    pub(super) fn advance(&mut self, mut state: Box<Iteration>, book: &Book) {
        if state.next > 0 {
            if self
                .operands
                .last()
                .is_some_and(|op| op.pending().is_some())
            {
                self.demand(self.operands.len() - 1, Task::Advance(state));
                return;
            }
            let result = self.pop();
            if matches!(state.kind, Helper::Reduce | Helper::Scan) {
                state.accumulator = result.clone();
            }
            if state.kind != Helper::Reduce {
                let value = match result {
                    Operand::Array(ref a) if a.values.len() > 1 => Value::Error(Code::Calc),
                    Operand::Range(area) if area.single().is_none() => Value::Error(Code::Calc),
                    other => self.resolve(other, book),
                };
                state.values.push(value);
            }
        }
        if state.next == state.rows * state.cols {
            if state.kind == Helper::Reduce {
                self.operands.push(state.accumulator);
            } else {
                self.operands.push(Operand::Array(Rc::new(Array {
                    rows: state.rows,
                    cols: state.cols,
                    values: state.values,
                })));
            }
            return;
        }
        let args = state.arguments();
        let closure = state.closure.clone();
        state.next += 1;
        self.tasks.push(Task::Advance(state));
        self.callback(&closure, args);
    }
}
