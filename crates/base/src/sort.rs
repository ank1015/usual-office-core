//! Compact stable sort without closure monomorphization bloat.
//!
//! `slice::sort_by` instantiates Rust's multi-function `driftsort` per closure type, adding
//! hundreds of kilobytes to the WebAssembly binary. Erasing the comparator to `&mut dyn FnMut`
//! and sorting indices via a single bottom-up merge sort keeps binary size tiny while remaining
//! stable and `O(n log n)`.

use std::cmp::Ordering;

/// Sorts `slice` stably using `cmp`, without monomorphizing a full sort per closure type.
#[inline]
pub fn sort_by<T>(slice: &mut [T], mut cmp: impl FnMut(&T, &T) -> Ordering) {
    sort_by_dyn(slice, &mut cmp);
}

/// Sorts `slice` stably by a key extracted from each element.
#[inline]
pub fn sort_by_key<T, K: Ord>(slice: &mut [T], mut key: impl FnMut(&T) -> K) {
    sort_by_dyn(slice, &mut |a, b| key(a).cmp(&key(b)));
}

/// Sorts `slice` stably in ascending order.
#[inline]
pub fn sort<T: Ord>(slice: &mut [T]) {
    sort_by_dyn(slice, &mut Ord::cmp);
}

#[inline(never)]
fn sort_by_dyn<T>(slice: &mut [T], cmp: &mut dyn FnMut(&T, &T) -> Ordering) {
    let len = slice.len();
    if len <= 1 {
        return;
    }
    if len <= 24 {
        for i in 1..len {
            let mut j = i;
            while j > 0 && cmp(&slice[j], &slice[j - 1]) == Ordering::Less {
                slice.swap(j - 1, j);
                j -= 1;
            }
        }
        return;
    }
    let mut order: Vec<usize> = (0..len).collect();
    merge_sort_indices(&mut order, &mut |a, b| cmp(&slice[a], &slice[b]));
    for i in 0..len {
        let mut cur = i;
        while order[cur] != cur {
            let target = order[cur];
            if target == i {
                order[cur] = cur;
                break;
            }
            slice.swap(cur, target);
            order[cur] = cur;
            cur = target;
        }
    }
}

/// Bottom-up stable merge sort over `usize` indices, compiled once for the whole crate graph.
#[inline(never)]
fn merge_sort_indices(indices: &mut [usize], cmp: &mut dyn FnMut(usize, usize) -> Ordering) {
    let len = indices.len();
    let run = 16;
    let mut start = 0;
    while start < len {
        let end = (start + run).min(len);
        for i in (start + 1)..end {
            let val = indices[i];
            let mut j = i;
            while j > start && cmp(val, indices[j - 1]) == Ordering::Less {
                indices[j] = indices[j - 1];
                j -= 1;
            }
            indices[j] = val;
        }
        start = end;
    }
    let mut scratch = vec![0usize; len];
    let mut width = run;
    let mut from_indices = true;
    while width < len {
        let (src, dst) = if from_indices {
            (&*indices, &mut scratch[..])
        } else {
            (&scratch[..], &mut *indices)
        };
        let mut left = 0;
        while left < len {
            let mid = (left + width).min(len);
            let right = (mid + width).min(len);
            let mut i = left;
            let mut j = mid;
            let mut out = left;
            while i < mid && j < right {
                if cmp(src[j], src[i]) == Ordering::Less {
                    dst[out] = src[j];
                    j += 1;
                } else {
                    dst[out] = src[i];
                    i += 1;
                }
                out += 1;
            }
            if i < mid {
                dst[out..out + (mid - i)].copy_from_slice(&src[i..mid]);
            } else if j < right {
                dst[out..out + (right - j)].copy_from_slice(&src[j..right]);
            }
            left = right;
        }
        from_indices = !from_indices;
        width *= 2;
    }
    if !from_indices {
        indices.copy_from_slice(&scratch);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_stably_across_small_and_large_inputs() {
        for n in [0, 1, 2, 5, 16, 24, 25, 32, 33, 64, 100, 500] {
            let mut items: Vec<(u32, usize)> =
                (0..n).map(|i| (((i * 37 + 13) % 17) as u32, i)).collect();
            let mut expected = items.clone();
            expected.sort_by_key(|&(k, _)| k);
            sort_by_key(&mut items, |&(k, _)| k);
            assert_eq!(items, expected, "failed at n={n}");
        }
    }
}
