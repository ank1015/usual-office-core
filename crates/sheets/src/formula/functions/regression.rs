//! Multiple linear and log-linear regression. Centering handles the intercept
//! separately. Column-pivoted QR avoids forming the normal equations.
use super::super::eval::{MAX_ARRAY, count, finite};
use super::{Array, Call, Operand, Result, array};
use crate::{FormulaError as Code, Value};

fn omitted(c: &Call, i: usize) -> bool {
    matches!(c.args.get(i), None | Some(Operand::Value(Value::Empty)))
}
fn numeric(a: &Array) -> Result<Vec<f64>> {
    a.values
        .iter()
        .map(|v| match v {
            Value::Number(n) => Ok(*n),
            Value::Error(e) => Err(*e),
            _ => Err(Code::Value),
        })
        .collect()
}
fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}
fn back_substitute(upper: &[f64], predictors: usize, rank: usize, rhs: &mut [f64]) {
    for i in (0..rank).rev() {
        for j in i + 1..rank {
            rhs[i] -= upper[i * predictors + j] * rhs[j];
        }
        rhs[i] /= upper[i * predictors + i];
    }
}
struct Fit {
    coefficients: Vec<f64>,
    intercept: f64,
    rank: usize,
    means: Vec<f64>,
    variance: Vec<f64>,
    intercept_variance: f64,
    ss_total: f64,
    ss_residual: f64,
}
impl Fit {
    fn new(y: &[f64], x: &[f64], predictors: usize, constant: bool) -> Result<Self> {
        let observations = y.len();
        if predictors.saturating_mul(predictors) > MAX_ARRAY {
            return Err(Code::Number);
        }
        let avg = |v: &[f64]| {
            if constant {
                v.iter().sum::<f64>() / count(observations)
            } else {
                0.0
            }
        };
        let ymean = avg(y);
        let mut residual: Vec<_> = y.iter().map(|v| v - ymean).collect();
        let mut columns: Vec<Vec<f64>> = (0..predictors)
            .map(|j| x.chunks_exact(predictors).map(|row| row[j]).collect())
            .collect();
        let means: Vec<_> = columns.iter().map(|col| avg(col)).collect();
        for (col, m) in columns.iter_mut().zip(&means) {
            for v in col {
                *v -= m;
            }
        }
        let ss_total = dot(&residual, &residual);
        let mut perm: Vec<_> = (0..predictors).collect();
        let mut upper = vec![0.0; predictors * predictors];
        let mut rhs = vec![0.0; predictors];
        let mut rank = 0;
        let mut tolerance = 0.0;
        for i in 0..predictors.min(observations - usize::from(constant)) {
            let (pivot, norm) = (i..predictors)
                .map(|j| (j, dot(&columns[j], &columns[j]).sqrt()))
                .max_by(|a, b| a.1.total_cmp(&b.1))
                .expect("remaining columns");
            if i == 0 {
                tolerance = norm * count(observations.max(predictors)) * f64::EPSILON;
            }
            if norm <= tolerance {
                break;
            }
            columns.swap(i, pivot);
            perm.swap(i, pivot);
            for k in 0..i {
                upper.swap(k * predictors + i, k * predictors + pivot);
            }
            upper[i * predictors + i] = norm;
            let (before, remaining) = columns.split_at_mut(i + 1);
            let basis = &mut before[i];
            for v in basis.iter_mut() {
                *v /= norm;
            }
            rhs[i] = dot(basis, &residual);
            for (v, &qi) in residual.iter_mut().zip(basis.iter()) {
                *v -= rhs[i] * qi;
            }
            for (j, col) in remaining.iter_mut().enumerate() {
                let proj = dot(basis, col);
                upper[i * predictors + i + 1 + j] = proj;
                for (v, &qi) in col.iter_mut().zip(basis.iter()) {
                    *v -= proj * qi;
                }
            }
            rank = i + 1;
        }
        let solve = |rhs: &mut [f64]| back_substitute(&upper, predictors, rank, rhs);
        solve(&mut rhs);
        let mut coefficients = vec![0.0; predictors];
        for i in 0..rank {
            coefficients[perm[i]] = rhs[i];
        }
        let mut variance = vec![0.0; predictors];
        let mut intercept_variance = if constant {
            1.0 / count(observations)
        } else {
            0.0
        };
        for k in 0..rank {
            let mut col = vec![0.0; rank];
            col[k] = 1.0;
            solve(&mut col);
            let mut intercept_part = 0.0;
            for i in 0..rank {
                variance[perm[i]] += col[i] * col[i];
                intercept_part += means[perm[i]] * col[i];
            }
            intercept_variance += intercept_part.powi(2);
        }
        let intercept = ymean - dot(&means, &coefficients);
        Ok(Self {
            coefficients,
            intercept,
            rank,
            means,
            variance,
            intercept_variance,
            ss_total,
            ss_residual: dot(&residual, &residual),
        })
    }
    fn table(&self, n: usize, stats: bool, constant: bool, log: bool) -> Result<Operand> {
        let width = self.means.len() + 1;
        let rows = if stats { 5 } else { 1 };
        let mut values = vec![Value::Error(Code::NotAvailable); width * rows];
        for (v, &coefficient) in values
            .iter_mut()
            .zip(self.coefficients.iter().rev().chain([&self.intercept]))
        {
            *v = finite(if log { coefficient.exp() } else { coefficient })?;
        }
        if stats {
            let df = count(n - self.rank - usize::from(constant));
            let ssr = self.ss_total - self.ss_residual;
            let mse = self.ss_residual / df;
            let stat = |x| finite(x).unwrap_or(Value::Error(Code::Number));
            for (j, &variance) in self.variance.iter().rev().enumerate() {
                values[width + j] = stat((mse * variance).sqrt());
            }
            if constant {
                values[width * 2 - 1] = stat((mse * self.intercept_variance).sqrt());
            }
            values[2 * width] = stat(ssr / self.ss_total);
            values[2 * width + 1] = stat(mse.sqrt());
            values[3 * width] = stat(ssr / (count(self.rank) * mse));
            values[3 * width + 1] = Value::Number(df);
            values[4 * width] = stat(ssr);
            values[4 * width + 1] = stat(self.ss_residual);
        }
        Ok(array(Array::new(rows, width, values)?))
    }
}
fn regression(call: &Call, predict: bool, log: bool) -> Result<Operand> {
    let y = call.grid(0).to_array(call.book)?;
    let mut ys = numeric(&y)?;
    if log {
        for v in &mut ys {
            if *v <= 0.0 {
                return Err(Code::Number);
            }
            *v = v.ln();
        }
    }
    let observations = ys.len();
    let x = if omitted(call, 1) {
        std::rc::Rc::new(Array::new(
            y.rows,
            y.cols,
            (1..=observations)
                .map(|i| Value::Number(count(i)))
                .collect(),
        )?)
    } else {
        call.grid(1).to_array(call.book)?
    };
    let flatten = x.rows == y.rows && x.cols == y.cols;
    let by_row = y.rows == 1 && !flatten;
    let predictors = if flatten {
        1
    } else if y.cols == 1 && x.rows == observations {
        x.cols
    } else if by_row && x.cols == observations {
        x.rows
    } else {
        return Err(Code::Reference);
    };
    let xs = if by_row {
        numeric(&x.transposed())?
    } else {
        numeric(&x)?
    };
    let const_arg = if predict { 3 } else { 2 };
    let constant = omitted(call, const_arg) || call.truth(const_arg)?;
    let fit = Fit::new(&ys, &xs, predictors, constant)?;
    if !predict {
        return fit.table(observations, call.truth_or(3, false)?, constant, log);
    }
    let new = if omitted(call, 2) {
        x
    } else {
        call.grid(2).to_array(call.book)?
    };
    let (rows, cols) = if predictors == 1 {
        (new.rows, new.cols)
    } else if by_row && new.rows == predictors {
        (1, new.cols)
    } else if !by_row && new.cols == predictors {
        (new.rows, 1)
    } else {
        return Err(Code::Reference);
    };
    let inputs = if by_row {
        numeric(&new.transposed())?
    } else {
        numeric(&new)?
    };
    let values = inputs
        .chunks_exact(predictors)
        .map(|x| {
            let y = fit.intercept + dot(x, &fit.coefficients);
            finite(if log { y.exp() } else { y })
        })
        .collect::<Result<_>>()?;
    Ok(array(Array::new(rows, cols, values)?))
}
pub(super) fn linest(c: &mut Call) -> Result<Operand> {
    regression(c, false, false)
}
pub(super) fn logest(c: &mut Call) -> Result<Operand> {
    regression(c, false, true)
}
pub(super) fn trend(c: &mut Call) -> Result<Operand> {
    regression(c, true, false)
}
pub(super) fn growth(c: &mut Call) -> Result<Operand> {
    regression(c, true, true)
}
