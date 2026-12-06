//! `SpreadsheetML` flags name restrictions, while the editor lists allowed actions.
use super::{
    SpreadsheetElement,
    write::{Attributes, Xml, bit},
};
use crate::{
    AllowedAction as A, EditRange, Error, PasswordHash, Protection, parse_range, range_a1,
};
use usual_ooxml::xml::{Element, Writer};

// The last value is the restriction when Excel omits the attribute (CT_SheetProtection).
const ACTIONS: [(A, &str, bool); 15] = [
    (A::SelectLockedCells, "selectLockedCells", false),
    (A::SelectUnlockedCells, "selectUnlockedCells", false),
    (A::FormatCells, "formatCells", true),
    (A::FormatColumns, "formatColumns", true),
    (A::FormatRows, "formatRows", true),
    (A::InsertColumns, "insertColumns", true),
    (A::InsertRows, "insertRows", true),
    (A::InsertHyperlinks, "insertHyperlinks", true),
    (A::DeleteColumns, "deleteColumns", true),
    (A::DeleteRows, "deleteRows", true),
    (A::Sort, "sort", true),
    (A::UseAutoFilter, "autoFilter", true),
    (A::UsePivotTable, "pivotTables", true),
    (A::EditObjects, "objects", false),
    (A::EditScenarios, "scenarios", false),
];

struct HashNames {
    legacy: &'static str,
    algorithm: &'static str,
    salt: &'static str,
    spins: &'static str,
    hash: &'static str,
}
const SHEET: HashNames = HashNames {
    legacy: "password",
    algorithm: "algorithmName",
    salt: "saltValue",
    spins: "spinCount",
    hash: "hashValue",
};
const BOOK: HashNames = HashNames {
    legacy: "workbookPassword",
    algorithm: "workbookAlgorithmName",
    salt: "workbookSaltValue",
    spins: "workbookSpinCount",
    hash: "workbookHashValue",
};

fn password(el: &Element, names: &HashNames) -> Result<Option<PasswordHash>, Error> {
    if let Some(legacy) = el.a(names.legacy) {
        return Ok(Some(PasswordHash {
            algorithm_name: "XOR".into(),
            salt_value: String::new(),
            spin_count: 0,
            hash_value: legacy.to_ascii_uppercase(),
        }));
    }
    let Some(algo) = el.a(names.algorithm) else {
        if el.a(names.hash).is_some() {
            return Err(Error::InvalidFile("Missing protection algorithm".into()));
        }
        return Ok(None);
    };
    Ok(Some(PasswordHash {
        algorithm_name: algo.into(),
        salt_value: el.a(names.salt).unwrap_or_default().into(),
        hash_value: el.a(names.hash).unwrap_or_default().into(),
        spin_count: el
            .a(names.spins)
            .and_then(|s| s.parse().ok())
            .ok_or_else(|| Error::InvalidFile("Missing protection spin count".into()))?,
    }))
}

pub(super) fn read(root: &Element) -> Result<Protection, Error> {
    let mut policy = Protection::default();
    if let Some(el) = root.child_s("sheetProtection") {
        policy.enabled = el.flag("sheet");
        policy.password = password(el, &SHEET)?;
        policy.allowed = ACTIONS
            .iter()
            .filter(|(_, name, default)| !el.a(name).map_or(*default, |_| el.flag(name)))
            .map(|(action, _, _)| *action)
            .collect();
    }
    if let Some(ranges) = root.child_s("protectedRanges") {
        for el in ranges.children_s("protectedRange") {
            if el.a("securityDescriptor").is_some() || el.elements().next().is_some() {
                return Err(Error::InvalidFile(
                    "Identity-based edit ranges are unsupported".into(),
                ));
            }
            policy.ranges.push(EditRange {
                name: el.a("name").unwrap_or_default().into(),
                range: parse_range(el.a("sqref").unwrap_or_default())?,
                password: password(el, &SHEET)?,
            });
        }
    }
    policy.check()?;
    Ok(policy)
}

fn hash_attrs(hash: Option<&PasswordHash>, attrs: &mut Attributes, names: &HashNames) {
    if let Some(hash) = hash {
        if hash.algorithm_name == "XOR" {
            attrs.push((names.legacy, hash.hash_value.clone()));
        } else {
            attrs.extend([
                (names.algorithm, hash.algorithm_name.clone()),
                (names.salt, hash.salt_value.clone()),
                (names.spins, hash.spin_count.to_string()),
                (names.hash, hash.hash_value.clone()),
            ]);
        }
    }
}

pub(super) fn write(xml: &mut Writer, policy: &Protection) {
    if policy.is_default() {
        return;
    }
    let mut attrs = vec![("sheet", bit(policy.enabled).into())];
    for (action, name, _) in ACTIONS {
        attrs.push((name, bit(!policy.allowed.contains(&action)).into()));
    }
    hash_attrs(policy.password.as_ref(), &mut attrs, &SHEET);
    xml.empty_attrs("sheetProtection", &attrs);
    if !policy.ranges.is_empty() {
        xml.open("protectedRanges", &[]);
        for entry in &policy.ranges {
            let mut attrs = vec![
                ("name", entry.name.clone()),
                ("sqref", range_a1(entry.range)),
            ];
            hash_attrs(entry.password.as_ref(), &mut attrs, &SHEET);
            xml.empty_attrs("protectedRange", &attrs);
        }
        xml.close("protectedRanges");
    }
}

pub(super) fn read_structure(book: &mut crate::Workbook, root: &Element) -> Result<(), Error> {
    if let Some(el) = root.child_s("workbookProtection")
        && el.flag("lockStructure")
    {
        book.structure_protected = true;
        book.structure_password = password(el, &BOOK)?;
        if let Some(hash) = &book.structure_password {
            hash.check()?;
        }
    }
    Ok(())
}

pub(super) fn write_structure(xml: &mut Writer, book: &crate::Workbook) {
    if book.structure_protected {
        let mut attrs = vec![("lockStructure", "1".to_owned())];
        hash_attrs(book.structure_password.as_ref(), &mut attrs, &BOOK);
        xml.empty_attrs("workbookProtection", &attrs);
    }
}
