use crate::{Error, Op, Workbook};
use std::collections::BTreeSet;

/// Combines imported grids with a destination snapshot. Rename within the source first so
/// references can never bind to an existing destination sheet with the same name.
///
/// # Errors
/// Returns the engine error if the combined workbook cannot be represented.
pub fn append(
    mut dest: Workbook,
    mut source: Workbook,
    reserved: Vec<String>,
) -> Result<Workbook, Error> {
    if dest.structure_protected() {
        return Err(Error::WorkbookProtected);
    }
    let mut occupied: BTreeSet<String> = reserved
        .into_iter()
        .map(|s| s.to_lowercase())
        .chain(dest.sheets.iter().map(|s| s.name.to_lowercase()))
        .collect();
    for sheet in source.sheets() {
        if occupied.contains(&sheet.name.to_lowercase()) {
            let new = unique(&sheet.name, 31, |n| {
                occupied.contains(&n.to_lowercase()) || source.name_taken(n, None)
            });
            source.apply_op(Op::RenameSheet {
                sheet: sheet.id,
                name: new.clone(),
            })?;
            occupied.insert(new.to_lowercase());
        } else {
            occupied.insert(sheet.name.to_lowercase());
        }
    }
    let names: BTreeSet<_> = dest
        .defined_names()
        .into_iter()
        .filter(|d| d.scope.is_none())
        .map(|d| d.name.to_lowercase())
        .collect();
    let existing = |n: &str| dest.table_name_taken(n, None) || names.contains(&n.to_lowercase());
    for s in source.sheets() {
        for t in source.tables(&s.id)? {
            if existing(&t.name) {
                let name = unique_identifier(&t.name, |n| {
                    existing(n)
                        || source.table_name_taken(n, None)
                        || source
                            .defined_names()
                            .iter()
                            .any(|d| d.name.eq_ignore_ascii_case(n))
                });
                source.apply_op(Op::RenameTable { table: t.id, name })?;
            }
        }
    }
    for mut d in source.defined_names() {
        if d.scope.is_none() && existing(&d.name) {
            d.name = unique_identifier(&d.name, |n| {
                existing(n)
                    || source.table_name_taken(n, None)
                    || source
                        .defined_names()
                        .iter()
                        .any(|d| d.name.eq_ignore_ascii_case(n))
            });
            source.apply_op(Op::SetDefinedName {
                definition: Box::new(d),
            })?;
        }
    }
    let names = source.defined_names();
    // The imported file's link cache joins the workbook's; a link kept in both stays as it is.
    let into = std::rc::Rc::make_mut(&mut dest.formulas.links);
    for (key, link) in source.formulas.links.iter() {
        into.entry(key.clone()).or_insert_with(|| link.clone());
    }
    for mut sheet in source.sheets {
        dest.check_new_id(&sheet.id)?;
        dest.styles
            .import_regions(&mut sheet.formats, &source.styles);
        dest.sheets.push(sheet);
    }
    dest.formulas.rebuild(&dest.sheets);
    for definition in names {
        dest.apply_op(Op::SetDefinedName {
            definition: Box::new(definition),
        })?;
    }
    Ok(dest)
}
fn unique(name: &str, limit: usize, taken: impl Fn(&str) -> bool) -> String {
    for i in 2.. {
        let suffix = format!(" ({i})");
        let candidate = format!(
            "{}{suffix}",
            name.chars().take(limit - suffix.len()).collect::<String>()
        );
        if !taken(&candidate) {
            return candidate;
        }
    }
    unreachable!()
}
fn unique_identifier(name: &str, taken: impl Fn(&str) -> bool) -> String {
    for i in 2.. {
        let suffix = format!("_{i}");
        let candidate = format!(
            "{}{suffix}",
            name.chars().take(255 - suffix.len()).collect::<String>()
        );
        if !taken(&candidate) {
            return candidate;
        }
    }
    unreachable!()
}
