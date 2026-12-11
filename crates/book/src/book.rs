//! The workbook's structure (CHANGE-BOOK-001 to 004).

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

/// The most UTF-16 units in a workbook's, tab's or group's name.
const MAX_NAME: usize = 255;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Book"))]
#[serde(rename_all = "lowercase")]
pub enum TabKind {
    Document,
    Sheet,
    Canvas,
    Html,
    Slides,
}

/// A named group of tabs (DOCS-BOOK-008).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Book"))]
pub struct Group {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Book"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Tab {
    pub id: String,
    pub kind: TabKind,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub group: Option<Group>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hidden: bool,
    /// A sheet tab's grid sheet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub sheet: Option<String>,
}

/// A grid sheet as the spreadsheet engine has it, to check the sheet tabs against
/// (CHANGE-BOOK-004).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Book"))]
pub struct GridSheet {
    pub id: String,
    pub name: String,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hidden: bool,
}

/// One change to the workbook's structure (CHANGE-BOOK-002).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum BookOp {
    RenameBook {
        name: String,
    },
    SetTimezone {
        timezone: String,
    },
    /// Adds a tab at position `at`, from 0 to the number of tabs.
    AddTab {
        #[cfg_attr(feature = "tsify", tsify(type = "BookTab"))]
        tab: Tab,
        at: usize,
    },
    RemoveTab {
        id: String,
    },
    RenameTab {
        id: String,
        name: String,
    },
    /// Moves a tab to position `to` among the tabs.
    MoveTab {
        id: String,
        to: usize,
    },
    SetTabColor {
        id: String,
        #[cfg_attr(feature = "tsify", tsify(type = "string | null"))]
        color: Option<String>,
    },
    SetTabHidden {
        id: String,
        hidden: bool,
    },
    /// Puts a tab in a group, or in none. It stays where it is: a batch that moves it next to
    /// the group's other tabs moves it with `moveTab`.
    SetTabGroup {
        id: String,
        #[cfg_attr(feature = "tsify", tsify(type = "BookGroup | null"))]
        group: Option<Group>,
    },
    RenameGroup {
        id: String,
        name: String,
    },
}

const BOOK_OP_VARIANTS: &[&str] = &[
    "renameBook",
    "setTimezone",
    "addTab",
    "removeTab",
    "renameTab",
    "moveTab",
    "setTabColor",
    "setTabHidden",
    "setTabGroup",
    "renameGroup",
];

impl BookOp {
    /// Parses a single `BookOp` JSON object without `serde::__private::de::Content` buffering.
    ///
    /// # Errors
    /// Returns any JSON or field validation error.
    pub fn from_json_str(raw: &str) -> std::result::Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "renameBook" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "name" => name: String },
                Self::RenameBook { name }
            ),
            "setTimezone" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "timezone" => timezone: String },
                Self::SetTimezone { timezone }
            ),
            "addTab" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "tab" => tab: Tab, req "at" => at: usize },
                Self::AddTab { tab, at }
            ),
            "removeTab" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "id" => id: String },
                Self::RemoveTab { id }
            ),
            "renameTab" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "id" => id: String, req "name" => name: String },
                Self::RenameTab { id, name }
            ),
            "moveTab" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "id" => id: String, req "to" => to: usize },
                Self::MoveTab { id, to }
            ),
            "setTabColor" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "id" => id: String, opt "color" => color: String },
                Self::SetTabColor { id, color }
            ),
            "setTabHidden" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "id" => id: String, req "hidden" => hidden: bool },
                Self::SetTabHidden { id, hidden }
            ),
            "setTabGroup" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "id" => id: String, opt "group" => group: Group },
                Self::SetTabGroup { id, group }
            ),
            "renameGroup" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "id" => id: String, req "name" => name: String },
                Self::RenameGroup { id, name }
            ),
            other => Err(serde::de::Error::unknown_variant(other, BOOK_OP_VARIANTS)),
        }
    }

    /// Parses a JSON array of `BookOp`s in a single pass.
    ///
    /// # Errors
    /// Returns any JSON or field validation error.
    pub fn list_from_json_str(raw: &str) -> std::result::Result<Vec<Self>, serde_json::Error> {
        usual_base::de::parse_array(raw, Self::from_json_str)
    }
}

impl<'de> Deserialize<'de> for BookOp {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

fn default_dirty() -> bool {
    true
}

/// A workbook's name, timezone and tabs in order.
#[derive(Debug, Clone, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Book {
    pub id: String,
    pub name: String,
    /// An IANA timezone name, as `Europe/Berlin`: what the sheets' dates are in
    /// (CHANGE-SAME-001).
    pub timezone: String,
    #[cfg_attr(feature = "tsify", tsify(type = "BookTab[]"))]
    pub tabs: Vec<Tab>,
    /// Whether the book has unsaved mutations since creation or the last checkpoint flush.
    #[serde(skip, default = "default_dirty")]
    pub(crate) dirty: bool,
}

impl PartialEq for Book {
    fn eq(&self, other: &Self) -> bool {
        self.id == other.id
            && self.name == other.name
            && self.timezone == other.timezone
            && self.tabs == other.tabs
    }
}

impl Book {
    /// Constructs a new `Book` (marked dirty until checkpointed).
    #[must_use]
    pub fn new(id: String, name: String, timezone: String, tabs: Vec<Tab>) -> Self {
        Self {
            id,
            name,
            timezone,
            tabs,
            dirty: true,
        }
    }

    /// Returns whether this `Book` has unsaved mutations since creation or the last checkpoint.
    #[must_use]
    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    /// Marks this `Book` as clean (persisted).
    pub fn clear_dirty(&mut self) {
        self.dirty = false;
    }
    /// A checked workbook from its JSON.
    ///
    /// # Errors
    /// When the JSON is not a workbook's structure or breaks one of its rules.
    pub fn from_json(json: &str) -> Result<Self> {
        let book: Self = serde_json::from_str(json).map_err(|e| Error::invalid(e.to_string()))?;
        book.check()?;
        Ok(book)
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }

    /// The tab with an ID.
    pub fn tab(&self, id: &str) -> Option<&Tab> {
        self.tabs.iter().find(|t| t.id == id)
    }

    /// Applies a batch atomically, then checks the rules; returns its reverse, to apply in the
    /// order given.
    ///
    /// # Errors
    /// When an operation names what is not there, or the batch leaves a rule broken. The book
    /// is then as it was.
    pub fn apply(&mut self, ops: Vec<BookOp>) -> Result<Vec<BookOp>> {
        let non_empty = !ops.is_empty();
        let before = self.clone();
        let mut reverse = Vec::with_capacity(ops.len());
        for op in ops {
            match self.apply_one(op) {
                Ok(undo) => reverse.push(undo),
                Err(e) => {
                    *self = before;
                    return Err(e);
                }
            }
        }
        if let Err(e) = self.check() {
            *self = before;
            return Err(e);
        }
        if non_empty {
            self.dirty = true;
        }
        reverse.reverse();
        Ok(reverse)
    }

    fn index(&self, id: &str) -> Result<usize> {
        self.tabs
            .iter()
            .position(|t| t.id == id)
            .ok_or_else(|| crate::error::missing(format!("There is no tab {id}.")))
    }

    fn apply_one(&mut self, op: BookOp) -> Result<BookOp> {
        Ok(match op {
            BookOp::RenameBook { name } => BookOp::RenameBook {
                name: std::mem::replace(&mut self.name, name),
            },
            BookOp::SetTimezone { timezone } => BookOp::SetTimezone {
                timezone: std::mem::replace(&mut self.timezone, timezone),
            },
            BookOp::AddTab { tab, at } => {
                if at > self.tabs.len() {
                    return Err(Error::invalid(format!(
                        "A tab is added at 0 to {}, not {at}.",
                        self.tabs.len()
                    )));
                }
                if self.tab(&tab.id).is_some() {
                    return Err(crate::error::taken(format!(
                        "There is already a tab {}.",
                        tab.id
                    )));
                }
                self.free_name(&tab.id, &tab.name, tab.kind)?;
                let id = tab.id.clone();
                self.tabs.insert(at, tab);
                BookOp::RemoveTab { id }
            }
            BookOp::RemoveTab { id } => {
                let at = self.index(&id)?;
                let tab = self.tabs.remove(at);
                BookOp::AddTab { tab, at }
            }
            BookOp::RenameTab { id, name } => {
                let at = self.index(&id)?;
                self.free_name(&id, &name, self.tabs[at].kind)?;
                BookOp::RenameTab {
                    name: std::mem::replace(&mut self.tabs[at].name, name),
                    id,
                }
            }
            BookOp::MoveTab { id, to } => {
                let from = self.index(&id)?;
                if to >= self.tabs.len() {
                    return Err(Error::invalid(format!(
                        "A tab moves to 0 to {}, not {to}.",
                        self.tabs.len() - 1
                    )));
                }
                let tab = self.tabs.remove(from);
                self.tabs.insert(to, tab);
                BookOp::MoveTab { id, to: from }
            }
            BookOp::SetTabColor { id, color } => {
                let at = self.index(&id)?;
                BookOp::SetTabColor {
                    color: std::mem::replace(&mut self.tabs[at].color, color),
                    id,
                }
            }
            BookOp::SetTabHidden { id, hidden } => {
                let at = self.index(&id)?;
                BookOp::SetTabHidden {
                    hidden: std::mem::replace(&mut self.tabs[at].hidden, hidden),
                    id,
                }
            }
            BookOp::SetTabGroup { id, group } => {
                let at = self.index(&id)?;
                if let Some(group) = &group
                    && let Some(other) = self.group(&group.id)
                    && other.name != group.name
                {
                    return Err(Error::invalid(format!(
                        "The group {} is named {}; rename it with renameGroup.",
                        group.id, other.name
                    )));
                }
                BookOp::SetTabGroup {
                    group: std::mem::replace(&mut self.tabs[at].group, group),
                    id,
                }
            }
            BookOp::RenameGroup { id, name } => {
                let old = self
                    .group(&id)
                    .ok_or_else(|| crate::error::missing(format!("There is no group {id}.")))?
                    .name
                    .clone();
                for tab in &mut self.tabs {
                    if let Some(group) = &mut tab.group
                        && group.id == id
                    {
                        group.name.clone_from(&name);
                    }
                }
                BookOp::RenameGroup { id, name: old }
            }
        })
    }

    /// Refuses a name another tab has, as the app says it for the kind being named.
    fn free_name(&self, id: &str, name: &str, kind: TabKind) -> Result<()> {
        if self
            .tabs
            .iter()
            .any(|t| t.id != id && same_name(&t.name, name))
        {
            return Err(taken_name(kind, name));
        }
        Ok(())
    }

    fn group(&self, id: &str) -> Option<&Group> {
        self.tabs
            .iter()
            .filter_map(|t| t.group.as_ref())
            .find(|g| g.id == id)
    }

    /// The rules of CHANGE-BOOK-003.
    ///
    /// # Errors
    /// The first rule broken.
    pub fn check(&self) -> Result<()> {
        check_name(&self.name, "A workbook")?;
        check_timezone(&self.timezone)?;
        check_id(&self.id, "A workbook")?;
        if self.tabs.is_empty() {
            return Err(Error::invalid("A workbook keeps at least one tab."));
        }
        if self.tabs.iter().all(|t| t.hidden) {
            return Err(Error::invalid("A workbook keeps at least one tab showing."));
        }
        let mut ids = BTreeSet::new();
        let mut names: Vec<&str> = Vec::with_capacity(self.tabs.len());
        let mut sheets = BTreeSet::new();
        // Each group's name, and where its tabs end so far.
        let mut groups: BTreeMap<&str, (&str, usize)> = BTreeMap::new();
        for (at, tab) in self.tabs.iter().enumerate() {
            check_id(&tab.id, "A tab")?;
            if !ids.insert(tab.id.as_str()) {
                return Err(crate::error::taken(format!(
                    "There is already a tab {}.",
                    tab.id
                )));
            }
            check_name(&tab.name, "A tab")?;
            if names.iter().any(|n| same_name(n, &tab.name)) {
                return Err(taken_name(tab.kind, &tab.name));
            }
            names.push(&tab.name);
            match (&tab.kind, &tab.sheet) {
                (TabKind::Sheet, Some(sheet)) => {
                    if !sheets.insert(sheet.as_str()) {
                        return Err(crate::error::taken(format!(
                            "Two tabs show the sheet {sheet}."
                        )));
                    }
                }
                (TabKind::Sheet, None) => {
                    return Err(Error::invalid(format!(
                        "The sheet tab {} names no sheet.",
                        tab.id
                    )));
                }
                (_, Some(_)) => {
                    return Err(Error::invalid(format!(
                        "Only a sheet tab names a sheet, not {}.",
                        tab.id
                    )));
                }
                (_, None) => {}
            }
            if tab.hidden && tab.kind != TabKind::Sheet {
                return Err(Error::invalid(format!(
                    "Only a sheet is hidden, not {}.",
                    tab.name
                )));
            }
            if let Some(color) = &tab.color {
                check_color(color)?;
            }
            if let Some(group) = &tab.group {
                check_id(&group.id, "A group")?;
                check_name(&group.name, "A group")?;
                if let Some((name, end)) = groups.get_mut(group.id.as_str()) {
                    if *name != group.name {
                        return Err(Error::invalid(format!(
                            "The group {} has two names.",
                            group.id
                        )));
                    }
                    if *end + 1 != at {
                        return Err(Error::invalid(format!(
                            "The tabs of the group {} are kept together.",
                            group.name
                        )));
                    }
                    *end = at;
                } else {
                    if groups
                        .values()
                        .any(|(name, _)| same_name(name, &group.name))
                    {
                        return Err(crate::error::taken(format!(
                            "There is already a group named {}.",
                            group.name
                        )));
                    }
                    groups.insert(&group.id, (&group.name, at));
                }
            }
        }
        Ok(())
    }

    /// Checks the sheet tabs against the grids (CHANGE-BOOK-004): each grid sheet has one tab,
    /// with its name, colour and hidden state, in the grids' order.
    ///
    /// # Errors
    /// The first difference.
    pub fn check_grids(&self, grids: &[GridSheet]) -> Result<()> {
        let tabs: Vec<&Tab> = self
            .tabs
            .iter()
            .filter(|t| t.kind == TabKind::Sheet)
            .collect();
        if tabs.len() != grids.len() {
            return Err(Error::invalid(format!(
                "The workbook has {} sheet tabs and {} grid sheets.",
                tabs.len(),
                grids.len()
            )));
        }
        for (tab, sheet) in tabs.iter().zip(grids) {
            if tab.sheet.as_deref() != Some(sheet.id.as_str()) {
                return Err(Error::invalid(format!(
                    "The sheet tabs are not in the grids' order at {}.",
                    tab.name
                )));
            }
            if tab.name != sheet.name || tab.color != sheet.color || tab.hidden != sheet.hidden {
                return Err(Error::invalid(format!(
                    "The tab {} and its sheet {} differ.",
                    tab.name, sheet.name
                )));
            }
        }
        Ok(())
    }
}

fn taken_name(kind: TabKind, name: &str) -> Error {
    crate::error::taken(match kind {
        TabKind::Sheet => "That name is already taken. Try a different one.".into(),
        _ => format!("There is already a document named {name}."),
    })
}

use usual_base::validate::{same_name, utf16_len};

fn check_name(name: &str, what: &str) -> Result<()> {
    if name.trim().is_empty() || utf16_len(name) > MAX_NAME {
        return Err(Error::invalid(format!(
            "{what}'s name is 1 to {MAX_NAME} characters, not all spaces."
        )));
    }
    Ok(())
}

fn check_id(id: &str, what: &str) -> Result<()> {
    if id.is_empty() || id.len() > 128 || id.chars().any(char::is_control) {
        return Err(Error::invalid(format!(
            "{what}'s ID is 1 to 128 characters."
        )));
    }
    Ok(())
}

fn check_color(color: &str) -> Result<()> {
    if !usual_base::color::valid_color(color) {
        return Err(Error::invalid(format!("{color} is not a colour: #RRGGBB.")));
    }
    Ok(())
}

fn check_timezone(timezone: &str) -> Result<()> {
    if timezone.is_empty()
        || timezone.len() > 64
        || !timezone
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/_+-".contains(&b))
    {
        return Err(Error::invalid(format!(
            "{timezone:?} is not a timezone: an IANA name, as Europe/Berlin."
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
