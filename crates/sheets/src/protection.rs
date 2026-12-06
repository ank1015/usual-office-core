//! Worksheet permissions, workbook structure and session-only password grants.
mod permissions;
mod sha512;

use crate::insert::base64;
use crate::sheet::Sheet;
use crate::{Error, Op, Range, Workbook};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PasswordHash {
    pub algorithm_name: String,
    pub salt_value: String,
    pub spin_count: u32,
    pub hash_value: String,
}

impl PasswordHash {
    /// Creates a `SpreadsheetML` verifier with a salt supplied by the caller.
    /// # Errors
    /// The salt or spin count exceeds the supported bounds.
    pub fn new(password: &str, salt: &[u8], spins: u32) -> Result<Self, Error> {
        if salt.is_empty() || salt.len() > 256 || spins > 10_000_000 {
            return Err(Error::InvalidData("Invalid protection salt or spin count."));
        }
        let mut first = salt.to_vec();
        first.extend(password.encode_utf16().flat_map(u16::to_le_bytes));
        let mut digest = sha512::digest(&first);
        let mut block = [0; 68];
        for i in 0..spins {
            block[..64].copy_from_slice(&digest);
            block[64..].copy_from_slice(&i.to_le_bytes());
            digest = sha512::digest(&block);
        }
        Ok(Self {
            algorithm_name: "SHA-512".into(),
            salt_value: base64::encode(salt),
            spin_count: spins,
            hash_value: base64::encode(&digest),
        })
    }

    pub(crate) fn check(&self) -> Result<(), Error> {
        if self.algorithm_name == "XOR"
            && self.salt_value.is_empty()
            && self.spin_count == 0
            && self.hash_value.len() == 4
            && u16::from_str_radix(&self.hash_value, 16).is_ok()
        {
            return Ok(());
        }
        if self.algorithm_name != "SHA-512"
            || self.spin_count > 10_000_000
            || !base64::decode(&self.salt_value).is_some_and(|b| (1..=256).contains(&b.len()))
            || base64::decode(&self.hash_value).is_none_or(|b| b.len() != 64)
        {
            return Err(Error::InvalidData("Invalid protection password hash."));
        }
        Ok(())
    }

    fn verify(&self, password: &str) -> Result<(), Error> {
        if self.algorithm_name == "XOR" {
            // Legacy SpreadsheetML verifier (15-bit rotation, UTF-16 code units).
            let chars: Vec<_> = password.encode_utf16().collect();
            let rotate = |value: u16| ((value << 1) & 0x7fff) | ((value >> 14) & 1);
            let value = chars.iter().rev().fold(0, |hash, ch| rotate(hash) ^ ch);
            let result = rotate(value)
                ^ u16::try_from(chars.len()).map_err(|_| Error::ProtectionPassword)?
                ^ 0xce4b;
            return if u16::from_str_radix(&self.hash_value, 16) == Ok(result) {
                Ok(())
            } else {
                Err(Error::ProtectionPassword)
            };
        }
        let salt = base64::decode(&self.salt_value).ok_or(Error::ProtectionPassword)?;
        if Self::new(password, &salt, self.spin_count)?.hash_value != self.hash_value {
            return Err(Error::ProtectionPassword);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum AllowedAction {
    SelectLockedCells,
    SelectUnlockedCells,
    FormatCells,
    FormatColumns,
    FormatRows,
    InsertColumns,
    InsertRows,
    InsertHyperlinks,
    DeleteColumns,
    DeleteRows,
    Sort,
    UseAutoFilter,
    UsePivotTable,
    EditObjects,
    EditScenarios,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EditRange {
    pub name: String,
    pub range: Range,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<PasswordHash>,
}

fn selection_actions() -> Vec<AllowedAction> {
    vec![
        AllowedAction::SelectLockedCells,
        AllowedAction::SelectUnlockedCells,
    ]
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Protection {
    pub enabled: bool,
    #[serde(default = "selection_actions")]
    pub allowed: Vec<AllowedAction>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ranges: Vec<EditRange>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<PasswordHash>,
}

impl Default for Protection {
    fn default() -> Self {
        Self {
            enabled: false,
            allowed: selection_actions(),
            ranges: Vec::new(),
            password: None,
        }
    }
}

impl Protection {
    pub(crate) fn is_default(&self) -> bool {
        self == &Self::default()
    }
    pub(crate) fn check(&self) -> Result<(), Error> {
        if let Some(hash) = &self.password {
            hash.check()?;
        }
        let mut names = BTreeSet::new();
        for entry in &self.ranges {
            entry.range.check()?;
            if entry.name.trim().is_empty()
                || entry.name.len() > 255
                || !names.insert(entry.name.to_lowercase())
            {
                return Err(Error::InvalidData(
                    "Each unlocked range needs a unique name of up to 255 characters.",
                ));
            }
            if let Some(hash) = &entry.password {
                hash.check()?;
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Grants {
    pub(crate) structure_access: bool,
    paused: BTreeSet<String>,
    ranges: BTreeMap<String, BTreeSet<String>>,
    // Only inverses issued under the current permissions may bypass normal edit checks.
    inverses: VecDeque<Inverse>,
    revision: u64,
    sequence: u64,
}

#[derive(Debug, Clone, PartialEq)]
struct Inverse {
    len: usize,
    from: u64,
    to: u64,
    key: [u8; 64],
}

impl Grants {
    pub(crate) fn advance(&mut self) {
        if !self.inverses.is_empty() {
            self.sequence += 1;
            self.revision = self.sequence;
        }
    }
    pub(crate) fn clear_inverses(&mut self) {
        self.inverses.clear();
    }
    pub(crate) fn forget(&mut self, sheet: &str) {
        self.paused.remove(sheet);
        self.ranges.remove(sheet);
        self.inverses.clear();
    }
    pub(crate) fn revision(&self) -> u64 {
        self.revision
    }
    /// Grouped undo can contain several issued reverses. Paste Options can also follow
    /// its reverse with a fresh edit, which must go through the usual permission checks.
    pub(crate) fn inverse_prefix(&self, ops: &[Op]) -> (usize, Option<u64>) {
        let mut offset = 0;
        let mut revision = self.revision;
        while matches!(ops.get(offset), Some(Op::Restore(_))) {
            let found = self.inverses.iter().rev().find(|inverse| {
                inverse.from == revision
                    && ops
                        .get(offset..offset + inverse.len)
                        .is_some_and(|part| Self::key(part) == inverse.key)
            });
            let Some(inverse) = found else { break };
            offset += inverse.len;
            revision = inverse.to;
        }
        (
            offset,
            (offset > 0 && offset == ops.len()).then_some(revision),
        )
    }
    fn key(ops: &[Op]) -> [u8; 64] {
        sha512::digest(&serde_json::to_vec(ops).expect("operations serialize"))
    }
    pub(crate) fn remember(&mut self, ops: &[Op], previous: u64, target: Option<u64>) {
        if !ops.is_empty() {
            self.sequence += 1;
            self.revision = target.unwrap_or(self.sequence);
            self.inverses.push_back(Inverse {
                len: ops.len(),
                from: self.revision,
                to: previous,
                key: Self::key(ops),
            });
            if self.inverses.len() > 200 {
                self.inverses.pop_front();
            }
        }
    }
}

impl Workbook {
    pub(crate) fn set_sheet_protection(
        &mut self,
        sheet: &str,
        protection: Protection,
    ) -> Result<(), Error> {
        protection.check()?;
        self.sheet_mut(sheet)?.protection = protection;
        self.grants.forget(sheet);
        Ok(())
    }

    pub(crate) fn set_structure_protection(&mut self, enabled: bool) {
        if !enabled {
            self.structure_password = None;
        }
        self.grants.structure_access = false;
        self.structure_protected = enabled;
        self.grants.clear_inverses();
    }
    pub fn structure_protected(&self) -> bool {
        self.structure_protected
    }
    pub fn structure_password_required(&self) -> bool {
        self.structure_protected
            && self.structure_password.is_some()
            && !self.grants.structure_access
    }
    /// Authorizes one change to password-protected workbook structure settings.
    /// # Errors
    /// The workbook password does not match.
    pub fn authorize_structure(&mut self, password: &str) -> Result<(), Error> {
        if let Some(hash) = &self.structure_password {
            hash.verify(password)?;
        }
        self.grants.structure_access = true;
        Ok(())
    }
    /// Whether a committed edit may rely on authority absent from a reopened snapshot.
    pub fn has_session_protection_access(&self, restoring: bool) -> bool {
        self.grants.structure_access
            || !self.grants.paused.is_empty()
            || !self.grants.ranges.is_empty()
            || (restoring && !self.grants.inverses.is_empty())
    }
    pub fn protection_paused(&self, sheet: &str) -> bool {
        self.grants.paused.contains(sheet)
    }
    pub(crate) fn guarded(&self, sheet: &Sheet) -> bool {
        sheet.protection.enabled && !self.protection_paused(&sheet.id)
    }
    /// Pauses/resumes a sheet, or unlocks one named range, for this handle alone.
    /// # Errors
    /// An unknown sheet/range, or a password that does not match.
    pub fn access_protection(
        &mut self,
        sheet: &str,
        range: Option<&str>,
        password: &str,
        resume: bool,
    ) -> Result<(), Error> {
        let policy = &self.sheet(sheet)?.protection;
        if !policy.enabled {
            return Err(Error::InvalidData("Protect the sheet first."));
        }
        if resume {
            self.grants.forget(sheet);
        } else if let Some(name) = range {
            let entry = policy
                .ranges
                .iter()
                .find(|r| r.name == name)
                .ok_or(Error::InvalidData("Unknown unlocked range."))?;
            if let Some(hash) = &entry.password {
                hash.verify(password)?;
            }
            self.grants
                .ranges
                .entry(sheet.to_owned())
                .or_default()
                .insert(name.to_owned());
        } else {
            if let Some(hash) = &policy.password {
                hash.verify(password)?;
            }
            self.grants.paused.insert(sheet.to_owned());
        }
        self.grants.inverses.clear();
        Ok(())
    }

    /// The rectangles editable under protection in this session, for selection and navigation.
    /// # Errors
    /// The sheet is unknown.
    pub fn unlocked_areas(&self, id: &str) -> Result<Vec<Range>, Error> {
        let sheet = self.sheet(id)?;
        Ok(if self.guarded(sheet) {
            self.unlocked(sheet).collect()
        } else {
            Vec::new()
        })
    }
    fn unlocked<'a>(&'a self, sheet: &'a Sheet) -> impl Iterator<Item = Range> + 'a {
        let formats = sheet
            .formats
            .0
            .iter()
            .filter(|f| f.value.locked == Some(false))
            .map(|f| f.range);
        let ranges = sheet
            .protection
            .ranges
            .iter()
            .filter(|r| {
                r.password.is_none()
                    || self
                        .grants
                        .ranges
                        .get(&sheet.id)
                        .is_some_and(|names| names.contains(&r.name))
            })
            .map(|r| r.range);
        formats.chain(ranges)
    }

    /// Whether every cell in a rectangle can receive input. Subtract rectangles of unlocked
    /// cells, so testing a whole column or sheet never enumerates its cells.
    /// # Errors
    /// The sheet or rectangle is invalid.
    pub fn editable_range(&self, id: &str, range: Range) -> Result<bool, Error> {
        range.check()?;
        let sheet = self.sheet(id)?;
        if !self.guarded(sheet) {
            return Ok(true);
        }
        let mut remaining = vec![range];
        for unlocked in self.unlocked(sheet) {
            let mut next = Vec::new();
            for area in remaining {
                if let Some(inside) = area.intersection(unlocked) {
                    next.extend(area.around(inside));
                } else {
                    next.push(area);
                }
            }
            if next.is_empty() {
                return Ok(true);
            }
            remaining = next;
        }
        Ok(false)
    }
}
