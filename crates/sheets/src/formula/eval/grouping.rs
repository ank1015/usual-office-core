//! GROUPBY and PIVOTBY share grouping, ordering, and the evaluator's ordinary
//! callback path. A cell's callback can suspend to read another formula.
use super::{
    Array, Book, Code, Evaluation, MAX_ARRAY, Operand, Rc, Result, Task, Value, compare, number,
    truth,
};
use std::cmp::Ordering;

#[derive(Debug)]
struct Group {
    prefix: usize,
    label: Vec<Value>,
    records: Vec<usize>,
}
fn value_order(a: &Value, b: &Value) -> Ordering {
    match (a, b) {
        (Value::Empty, Value::Empty) => Ordering::Equal,
        (Value::Empty, _) => Ordering::Greater,
        (_, Value::Empty) => Ordering::Less,
        (Value::Error(a), Value::Error(b)) => {
            crate::numfmt::error_code(*a).cmp(crate::numfmt::error_code(*b))
        }
        (Value::Error(_), _) => Ordering::Greater,
        (_, Value::Error(_)) => Ordering::Less,
        _ => compare(a, b).unwrap_or(Ordering::Equal),
    }
}

fn axis(
    fields: &Array,
    source: &[usize],
    depth: i32,
    sort: &[(usize, bool)],
    table: bool,
) -> Result<Vec<Group>> {
    let mut indices = source.to_vec();
    let mut order = sort.to_vec();
    for field in 0..fields.cols {
        if !order.iter().any(|&(j, _)| j == field) {
            order.push((field, true));
        }
    }
    usual_base::sort::sort_by(&mut indices, |&a, &b| {
        order
            .iter()
            .map(|&(j, asc)| {
                let o = value_order(fields.get(a, j), fields.get(b, j));
                if asc { o } else { o.reverse() }
            })
            .find(|o| !o.is_eq())
            .unwrap_or(Ordering::Equal)
    });
    let mut groups = Vec::new();
    let levels = if table {
        0
    } else {
        depth.unsigned_abs().saturating_sub(1) as usize
    };
    if levels > fields.cols.saturating_sub(1) {
        return Err(Code::Value);
    }
    let total = |rows: &[usize], prefix: usize| {
        let mut label = fields.row(rows[0])[..prefix].to_vec();
        label.push(Value::Text("Total".into()));
        label.resize(fields.cols, Value::Empty);
        Group {
            prefix,
            label,
            records: rows.to_vec(),
        }
    };
    if depth < 0 {
        groups.push(total(&indices, 0));
    }
    let mut start = 0;
    let mut subtotal_starts = vec![0; levels];
    while start < indices.len() {
        let label = fields.row(indices[start]);
        let mut end = start + 1;
        while end < indices.len()
            && fields
                .row(indices[end])
                .iter()
                .zip(label)
                .all(|(a, b)| value_order(a, b).is_eq())
        {
            end += 1;
        }
        if depth < 0 {
            for (level, first) in subtotal_starts.iter_mut().enumerate() {
                let prefix = level + 1;
                if *first == start {
                    let next = start
                        + indices[start..].partition_point(|&i| {
                            fields.row(i)[..prefix]
                                .iter()
                                .zip(label)
                                .all(|(a, b)| value_order(a, b).is_eq())
                        });
                    groups.push(total(&indices[start..next], prefix));
                    *first = next;
                }
            }
        }
        groups.push(Group {
            prefix: fields.cols,
            label: label.to_vec(),
            records: indices[start..end].to_vec(),
        });
        if depth > 0 {
            for (level, first) in subtotal_starts.iter_mut().enumerate().rev() {
                let prefix = level + 1;
                if end == indices.len()
                    || fields.row(indices[end])[..prefix]
                        .iter()
                        .zip(label)
                        .any(|(a, b)| !value_order(a, b).is_eq())
                {
                    groups.push(total(&indices[*first..end], prefix));
                    *first = end;
                }
            }
        }
        start = end;
    }
    if depth > 0 {
        groups.push(total(&indices, 0));
    }
    Ok(groups)
}
#[derive(Debug)]
struct Relative {
    mode: i32,
    records: Vec<usize>,
    rows: Vec<Group>,
    columns: Vec<Group>,
    row_fields: Rc<Array>,
    column_fields: Option<Rc<Array>>,
}
impl Relative {
    fn values(&self, index: usize, measure: usize, data: &Array) -> Operand {
        let row = &self.rows[index / self.columns.len()];
        let col = &self.columns[index % self.columns.len()];
        let (records, parent) = match self.mode {
            0 => (&col.records, None),
            1 => (&row.records, None),
            3 => (
                &row.records,
                self.column_fields.as_ref().map(|fields| (fields, col)),
            ),
            4 => (&col.records, Some((&self.row_fields, row))),
            _ => (&self.records, None),
        };
        let values: Vec<_> = records
            .iter()
            .copied()
            .filter(|&record| {
                parent.is_none_or(|(fields, group)| {
                    let n = group.prefix.saturating_sub(1);
                    fields.row(record)[..n]
                        .iter()
                        .zip(&group.label)
                        .all(|(a, b)| value_order(a, b).is_eq())
                })
            })
            .map(|r| data.get(r, measure).clone())
            .collect();
        Operand::Array(Rc::new(Array {
            rows: values.len(),
            cols: 1,
            values,
        }))
    }
}
#[derive(Debug)]
pub(super) struct Groups {
    callback: Operand,
    relative: Option<Relative>,
    measures: Rc<Array>,
    buckets: Vec<Vec<usize>>,
    cols: usize,
    label_cols: usize,
    header_rows: usize,
    output: Vec<Value>,
    next: usize,
}
struct Arguments<'a> {
    args: Vec<Operand>,
    eval: &'a Evaluation,
    book: &'a Book<'a>,
}
impl Arguments<'_> {
    fn omitted(&self, i: usize) -> bool {
        matches!(
            self.args.get(i),
            None | Some(Operand::Omitted | Operand::Value(Value::Empty))
        )
    }
    fn array(&self, i: usize) -> Result<Rc<Array>> {
        self.eval.callback_array(self.args[i].clone(), self.book)
    }
    fn int(&self, i: usize, default: i32) -> Result<i32> {
        if self.omitted(i) {
            return Ok(default);
        }
        Ok(number(
            &self.eval.resolve(self.args[i].clone(), self.book),
            self.book.this_year,
        )?
        .trunc() as i32)
    }
    fn source(
        &self,
        pivot: bool,
        values_index: usize,
        measures: &Array,
    ) -> Result<(Vec<usize>, bool, bool)> {
        let n = measures.rows;
        let mode = self.int(values_index + 2, -1)?;
        let (has_header, show) = match mode {
            -1 => (
                n > 1
                    && matches!(measures.get(0, 0), Value::Text(_))
                    && matches!(measures.get(1, 0), Value::Number(_)),
                false,
            ),
            0 => (false, false),
            1 => (true, false),
            2 => (false, true),
            3 => (true, true),
            _ => return Err(Code::Value),
        };
        let filter = if pivot { 9 } else { 6 };
        let mask = if self.omitted(filter) {
            None
        } else {
            Some(self.array(filter)?)
        };
        if mask.as_ref().is_some_and(|m| m.cols != 1 || m.rows != n) {
            return Err(Code::Value);
        }
        let mut source = Vec::new();
        for r in usize::from(has_header)..n {
            if mask
                .as_ref()
                .map(|m| truth(m.get(r, 0)))
                .transpose()?
                .unwrap_or(true)
            {
                source.push(r);
            }
        }
        if source.is_empty() {
            return Err(Code::Calc);
        }
        Ok((source, has_header, show))
    }
    fn column_groups(
        &self,
        pivot: bool,
        row_count: usize,
        source: &[usize],
    ) -> Result<(Option<Rc<Array>>, Vec<Group>)> {
        if pivot {
            let fields = self.array(1)?;
            if fields.rows != row_count {
                return Err(Code::Value);
            }
            let groups = axis(
                &fields,
                source,
                self.int(7, 1)?,
                &self.sort(8, fields.cols)?,
                false,
            )?;
            Ok((Some(fields), groups))
        } else {
            let column = Group {
                prefix: 0,
                label: vec![],
                records: source.to_vec(),
            };
            Ok((None, vec![column]))
        }
    }
    fn sort(&self, i: usize, width: usize) -> Result<Vec<(usize, bool)>> {
        if self.omitted(i) {
            return Ok(Vec::new());
        }
        self.array(i)?
            .values
            .iter()
            .map(|v| {
                let idx = number(v, self.book.this_year)?.trunc() as i32;
                let j = idx.unsigned_abs() as usize;
                if j == 0 || j > width {
                    return Err(Code::Value);
                }
                Ok((j - 1, idx > 0))
            })
            .collect()
    }
}
impl Groups {
    fn new(pivot: bool, a: &Arguments) -> Result<Self> {
        let fields = a.array(0)?;
        let values_index = 1 + usize::from(pivot);
        let measures = a.array(values_index)?;
        let n = fields.rows;
        if n != measures.rows {
            return Err(Code::Value);
        }
        let callback = a.args[values_index + 1].clone();
        if !matches!(callback, Operand::Closure(_) | Operand::Builtin(_)) {
            return Err(Code::Value);
        }
        let (source, has_header, show) = a.source(pivot, values_index, &measures)?;
        let table = !pivot && a.int(7, 0)? == 1;
        let rows = axis(
            &fields,
            &source,
            a.int(values_index + 3, 1)?,
            &a.sort(values_index + 4, fields.cols)?,
            table,
        )?;
        let (column_fields, columns) = a.column_groups(pivot, n, &source)?;
        let label_cols = fields.cols;
        let header_rows = column_fields.as_ref().map_or(0, |cf| cf.cols) + usize::from(show);
        let cols = label_cols + columns.len().saturating_mul(measures.cols);
        let len = (header_rows + rows.len()).saturating_mul(cols);
        if len > MAX_ARRAY {
            return Err(Code::Number);
        }
        let mut output = vec![Value::Empty; len];
        let header = |values: &Array, col: usize, index: usize| {
            if has_header {
                values.get(0, col).clone()
            } else {
                Value::Text(format!("Field{}", index + 1).into())
            }
        };
        if show {
            for (i, slot) in output[(header_rows - 1) * cols..][..label_cols]
                .iter_mut()
                .enumerate()
            {
                *slot = header(&fields, i, i);
            }
        }
        let mut memberships = vec![Vec::new(); n];
        for (col, group) in columns.iter().enumerate() {
            let left = label_cols + col * measures.cols;
            for (i, v) in group.label.iter().enumerate() {
                output[i * cols + left] = v.clone();
            }
            if show {
                for j in 0..measures.cols {
                    output[(header_rows - 1) * cols + left + j] =
                        header(&measures, j, label_cols + j);
                }
            }
            for &i in &group.records {
                memberships[i].push(col);
            }
        }
        let buckets = Self::buckets(
            &rows,
            columns.len(),
            &memberships,
            &mut output,
            header_rows,
            cols,
        )?;
        let relative_mode = if pivot { a.int(10, 0)? } else { 2 };
        if !(0..=4).contains(&relative_mode) {
            return Err(Code::Value);
        }
        let two_args = match &callback {
            Operand::Builtin(f) => f
                .spec()
                .is_some_and(|spec| !spec.accepts(1) && spec.accepts(2)),
            Operand::Closure(f) => f.parameters.len() == 2,
            _ => false,
        };
        let relative = two_args.then_some(Relative {
            mode: relative_mode,
            records: source,
            rows,
            columns,
            row_fields: fields,
            column_fields,
        });
        Ok(Self {
            relative,
            callback,
            measures,
            buckets,
            cols,
            label_cols,
            header_rows,
            output,
            next: 0,
        })
    }
    fn buckets(
        rows: &[Group],
        column_count: usize,
        memberships: &[Vec<usize>],
        output: &mut [Value],
        header_rows: usize,
        cols: usize,
    ) -> Result<Vec<Vec<usize>>> {
        let mut buckets = vec![Vec::new(); rows.len() * column_count];
        let mut entries = 0;
        for (row, group) in rows.iter().enumerate() {
            let start = (row + header_rows) * cols;
            output[start..start + group.label.len()].clone_from_slice(&group.label);
            for &src in &group.records {
                for &column in &memberships[src] {
                    entries += 1;
                    if entries > 4 * MAX_ARRAY {
                        return Err(Code::Number);
                    }
                    buckets[row * column_count + column].push(src);
                }
            }
        }
        Ok(buckets)
    }
    fn slot(&self, index: usize) -> usize {
        let width = self.cols - self.label_cols;
        (self.header_rows + index / width) * self.cols + self.label_cols + index % width
    }
}
impl Evaluation {
    pub(super) fn start_groups(&mut self, pivot: bool, base: usize, book: &Book) {
        if self.demand_top(self.operands.len() - base, Task::Group(pivot, base)) {
            return;
        }
        let args = self.operands.split_off(base);
        match Groups::new(
            pivot,
            &Arguments {
                args,
                eval: self,
                book,
            },
        ) {
            Ok(state) => self.group_result(Box::new(state), book),
            Err(e) => self.push(Err(e)),
        }
    }
    pub(super) fn group_result(&mut self, mut state: Box<Groups>, book: &Book) {
        if state.next > 0 {
            if self
                .operands
                .last()
                .is_some_and(|op| op.pending().is_some())
            {
                self.demand(self.operands.len() - 1, Task::GroupResult(state));
                return;
            }
            let result = self.pop();
            let pos = state.slot(state.next - 1);
            state.output[pos] = match result {
                Operand::Array(ref a) if a.values.len() > 1 => Value::Error(Code::Calc),
                v => self.resolve(v, book),
            };
        }
        while state.next < state.buckets.len() * state.measures.cols {
            let index = state.next;
            state.next += 1;
            let bucket = &state.buckets[index / state.measures.cols];
            if bucket.is_empty() {
                continue;
            }
            let col = index % state.measures.cols;
            let values = bucket
                .iter()
                .map(|&row| state.measures.get(row, col).clone())
                .collect();
            let mut args = vec![Operand::Array(Rc::new(Array {
                rows: bucket.len(),
                cols: 1,
                values,
            }))];
            if let Some(relative) = &state.relative {
                args.push(relative.values(index / state.measures.cols, col, &state.measures));
            }
            let callback = state.callback.clone();
            self.tasks.push(Task::GroupResult(state));
            self.callback(&callback, args);
            return;
        }
        self.operands.push(Operand::Array(Rc::new(Array {
            rows: state.output.len() / state.cols,
            cols: state.cols,
            values: state.output,
        })));
    }
}
