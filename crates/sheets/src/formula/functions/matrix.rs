//! Matrix products and pivoted elimination.
use super::super::eval::{MAX_ARRAY, finite};
use super::{Array, Call, Operand, Result, array, num, whole};
use crate::{FormulaError as Code, Value};

fn matrix(c: &Call, i: usize) -> Result<(usize, usize, Vec<f64>)> {
    let a = c.grid(i).to_array(c.book)?;
    let values = a
        .values
        .iter()
        .map(|v| match v {
            Value::Number(n) => Ok(*n),
            Value::Error(e) => Err(*e),
            _ => Err(Code::Value),
        })
        .collect::<Result<_>>()?;
    Ok((a.rows, a.cols, values))
}
pub(super) fn mmult(c: &mut Call) -> Result<Operand> {
    let (rows, shared, a) = matrix(c, 0)?;
    let (other, cols, b) = matrix(c, 1)?;
    if shared != other {
        return Err(Code::Value);
    }
    if rows.saturating_mul(cols) > MAX_ARRAY {
        return Err(Code::Number);
    }
    let mut values = Vec::with_capacity(rows * cols);
    for row in a.chunks_exact(shared) {
        for col in 0..cols {
            let sum = row
                .iter()
                .enumerate()
                .map(|(k, v)| v * b[k * cols + col])
                .sum();
            values.push(finite(sum)?);
        }
    }
    Ok(array(Array::new(rows, cols, values)?))
}
fn identity(n: usize) -> Vec<f64> {
    let mut a = vec![0.0; n * n];
    for i in 0..n {
        a[i * n + i] = 1.0;
    }
    a
}
pub(super) fn munit(c: &mut Call) -> Result<Operand> {
    let n = whole(c.num(0)?).filter(|n| *n > 0).ok_or(Code::Value)?;
    if n.saturating_mul(n) > MAX_ARRAY {
        return Err(Code::Number);
    }
    Ok(array(Array::new(
        n,
        n,
        identity(n).into_iter().map(Value::Number).collect(),
    )?))
}
fn eliminate(c: &Call, inverse: bool) -> Result<Operand> {
    let (n, cols, mut a) = matrix(c, 0)?;
    if n != cols {
        return Err(Code::Value);
    }
    let mut right = inverse.then(|| identity(n));
    let mut determinant = 1.0;
    for i in 0..n {
        let pivot = (i..n)
            .max_by(|&l, &r| a[l * n + i].abs().total_cmp(&a[r * n + i].abs()))
            .expect("has row");
        let diagonal = a[pivot * n + i];
        if diagonal == 0.0 {
            return if inverse { Err(Code::Number) } else { num(0.0) };
        }
        if pivot != i {
            for j in 0..n {
                a.swap(i * n + j, pivot * n + j);
                if let Some(b) = &mut right {
                    b.swap(i * n + j, pivot * n + j);
                }
            }
            determinant = -determinant;
        }
        determinant *= diagonal;
        for j in i..n {
            a[i * n + j] /= diagonal;
        }
        if let Some(b) = &mut right {
            for j in 0..n {
                b[i * n + j] /= diagonal;
            }
        }
        for r in 0..n {
            if r == i || !inverse && r < i {
                continue;
            }
            let factor = a[r * n + i];
            for j in i..n {
                a[r * n + j] -= factor * a[i * n + j];
            }
            if let Some(b) = &mut right {
                for j in 0..n {
                    b[r * n + j] -= factor * b[i * n + j];
                }
            }
        }
    }
    if let Some(b) = right {
        Ok(array(Array::new(
            n,
            n,
            b.into_iter().map(finite).collect::<Result<_>>()?,
        )?))
    } else {
        num(determinant)
    }
}
pub(super) fn mdeterm(c: &mut Call) -> Result<Operand> {
    eliminate(c, false)
}
pub(super) fn minverse(c: &mut Call) -> Result<Operand> {
    eliminate(c, true)
}
