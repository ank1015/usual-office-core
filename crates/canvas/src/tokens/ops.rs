//! Token and theme operations, each with an exact reverse (CANVAS-TOKEN-005 to -007, -009, -010).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::error::{Error, code};
use super::model::{
    MAX_DESCRIPTION, MAX_THEMES, MAX_TOKENS, Stamp, Theme, Token, TokenKind, TokenValue, Tokens,
    alias_of, is_id, is_theme_name, is_token_name, normalize_name, normalize_value,
    referenced_names,
};
use super::rename::{Rewrite, rename_token_refs};

/// Where a theme stands: what `restoreTheme` puts back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct ThemePlace {
    pub name: String,
    pub index: u32,
}

/// One token exactly as `restoreTokens` puts it back: `value: null` removes it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct TokenRestore {
    pub token: String,
    pub value: Option<Token>,
}

/// An operation on a tab's tokens and themes.
///
/// `restoreTokens` and `restoreTheme` are what reverse batches use: they put tokens and themes
/// back exactly, and rewrite no frame (a rename's frame rewrites are reversed by the frames'
/// own reverses).
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(PartialEq))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum TokenOp {
    CreateToken {
        id: String,
        name: String,
        kind: TokenKind,
        #[cfg_attr(feature = "tsify", tsify(type = "string | number"))]
        value: TokenValue,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(
            feature = "tsify",
            tsify(optional, type = "Record<string, string | number>")
        )]
        themes: Option<BTreeMap<String, TokenValue>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        order: Option<u32>,
    },
    SetToken {
        token: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        kind: Option<TokenKind>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "string | number"))]
        value: Option<TokenValue>,
        /// Merged: a value sets that theme's, `null` removes it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(
            feature = "tsify",
            tsify(optional, type = "Record<string, string | number | null>")
        )]
        themes: Option<BTreeMap<String, Option<TokenValue>>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        order: Option<u32>,
    },
    DeleteToken {
        token: String,
    },
    CreateTheme {
        id: String,
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        index: Option<u32>,
    },
    RenameTheme {
        theme: String,
        name: String,
    },
    MoveTheme {
        theme: String,
        index: u32,
    },
    DeleteTheme {
        theme: String,
    },
    /// Writes `data-uo-theme` on an element, or on the frame's `<html>` (else `<body>`). This is
    /// a write to the frame's tree: [`apply`] resolves the value, the canvas writes it.
    SetTheme {
        frame: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        element: Option<String>,
        theme: Option<String>,
    },
    RestoreTokens {
        tokens: Vec<TokenRestore>,
    },
    RestoreTheme {
        theme: String,
        value: Option<ThemePlace>,
    },
}

impl TokenOp {
    pub(crate) fn type_name(&self) -> &'static str {
        match self {
            Self::CreateToken { .. } => "createToken",
            Self::SetToken { .. } => "setToken",
            Self::DeleteToken { .. } => "deleteToken",
            Self::CreateTheme { .. } => "createTheme",
            Self::RenameTheme { .. } => "renameTheme",
            Self::MoveTheme { .. } => "moveTheme",
            Self::DeleteTheme { .. } => "deleteTheme",
            Self::SetTheme { .. } => "setTheme",
            Self::RestoreTokens { .. } => "restoreTokens",
            Self::RestoreTheme { .. } => "restoreTheme",
        }
    }

    pub(crate) fn from_json_kind(
        kind: &str,
        raw: &crate::de::RawObj<'_>,
    ) -> Result<Self, serde_json::Error> {
        use crate::de::de_map;
        match kind {
            "createToken" => de_map!(raw, Self, deny, {
                req "id" => id: String,
                req "name" => name: String,
                req "kind" => kind: TokenKind,
                req "value" => value: TokenValue,
                opt "themes" => themes: BTreeMap<String, TokenValue>,
                opt "description" => description: String,
                opt "order" => order: u32
            }, Self::CreateToken { id, name, kind, value, themes, description, order }),
            "setToken" => de_map!(raw, Self, deny, {
                req "token" => token: String,
                opt "name" => name: String,
                opt "kind" => kind: TokenKind,
                opt "value" => value: TokenValue,
                opt "themes" => themes: BTreeMap<String, Option<TokenValue>>,
                opt "description" => description: String,
                opt "order" => order: u32
            }, Self::SetToken { token, name, kind, value, themes, description, order }),
            "deleteToken" => de_map!(raw, Self, deny, {
                req "token" => token: String
            }, Self::DeleteToken { token }),
            "createTheme" => de_map!(raw, Self, deny, {
                req "id" => id: String,
                req "name" => name: String,
                opt "index" => index: u32
            }, Self::CreateTheme { id, name, index }),
            "renameTheme" => de_map!(raw, Self, deny, {
                req "theme" => theme: String,
                req "name" => name: String
            }, Self::RenameTheme { theme, name }),
            "moveTheme" => de_map!(raw, Self, deny, {
                req "theme" => theme: String,
                req "index" => index: u32
            }, Self::MoveTheme { theme, index }),
            "deleteTheme" => de_map!(raw, Self, deny, {
                req "theme" => theme: String
            }, Self::DeleteTheme { theme }),
            "setTheme" => de_map!(raw, Self, deny, {
                req "frame" => frame: String,
                opt "element" => element: String,
                opt "theme" => theme: String
            }, Self::SetTheme { frame, element, theme }),
            "restoreTokens" => de_map!(raw, Self, deny, {
                req "tokens" => tokens: Vec<TokenRestore>
            }, Self::RestoreTokens { tokens }),
            "restoreTheme" => de_map!(raw, Self, deny, {
                req "theme" => theme: String,
                opt "value" => value: ThemePlace
            }, Self::RestoreTheme { theme, value }),
            other => Err(serde::de::Error::unknown_variant(other, &[])),
        }
    }
}

#[cfg(test)]
impl<'de> Deserialize<'de> for TokenOp {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let v = serde_json::Value::deserialize(d)?;
        let raw = v.to_string();
        let obj = crate::de::scan_object(&raw).map_err(serde::de::Error::custom)?;
        let kind = obj
            .kind()
            .ok_or_else(|| serde::de::Error::missing_field("type"))?;
        Self::from_json_kind(&kind, &obj).map_err(serde::de::Error::custom)
    }
}

/// A change record's kind, id and changed fields (CANVAS-AGENT-002); the canvas adds the time,
/// author and frame.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Change {
    pub kind: &'static str,
    pub id: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<&'static str>,
}

/// `setTheme` resolved: the attribute value to write (`None` removes it).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThemeWrite {
    pub frame: String,
    pub element: Option<String>,
    pub value: Option<String>,
}

/// What applying one operation did.
#[derive(Debug, Clone, Default)]
#[cfg_attr(test, derive(PartialEq))]
pub struct Applied {
    /// The operations that undo it, in the order to apply them.
    pub reverse: Vec<TokenOp>,
    /// Its change records, in order.
    pub changes: Vec<Change>,
    /// A rename to carry through every frame's source and every own active component's
    /// template and CSS, in the same batch, with `cause: 'token'` or `'theme'`.
    pub rewrite: Option<Rewrite>,
    /// The names of the tokens whose values changed under some theme; frames using any of these,
    /// or any token whose value reaches one (see [`Tokens::dependents`]), get a new render form.
    pub values_changed: Vec<String>,
    /// The theme list changed: every frame using a token gets a new render form.
    pub themes_changed: bool,
    /// For `setTheme`: the attribute to write.
    pub set_theme: Option<ThemeWrite>,
}

/// Applies one operation to the tokens and themes, or refuses it and changes nothing.
#[allow(clippy::too_many_lines)] // one arm per operation
pub fn apply(state: &mut Tokens, op: &TokenOp, stamp: &Stamp) -> Result<Applied, Error> {
    let mut next = state.clone();
    let mut applied = Applied::default();
    let mut theme_reverse: Option<TokenOp> = None;
    let mut primary: Option<String> = None;
    match op {
        TokenOp::CreateToken {
            id,
            name,
            kind,
            value,
            themes,
            description,
            order,
        } => {
            check_new_id(&next, id)?;
            if next.tokens.len() >= MAX_TOKENS {
                return Err(Error::new(
                    code::TOO_LARGE,
                    "a canvas tab holds at most 500 tokens",
                ));
            }
            let name = checked_name(&next, name, None)?;
            let value = checked_value(&value.0)?;
            let mut map = BTreeMap::new();
            for (theme, v) in themes.iter().flatten() {
                check_theme_exists(&next, theme)?;
                map.insert(theme.clone(), checked_value(&v.0)?);
            }
            let description = checked_description(description.as_deref().unwrap_or(""))?;
            let token = Token {
                id: id.clone(),
                name,
                kind: *kind,
                value,
                themes: map,
                description,
                order: 0,
                updated: stamp.clone(),
            };
            insert_at(&mut next, token, *order);
            primary = Some(id.clone());
            check_aliases(&next, id)?;
        }
        TokenOp::SetToken {
            token,
            name,
            kind,
            value,
            themes,
            description,
            order,
        } => {
            let Some(old) = next.token(token).cloned() else {
                return Err(Error::not_found_msg(format!("no token {token}")));
            };
            let mut updated = old.clone();
            if let Some(name) = name {
                updated.name = checked_name(&next, name, Some(token))?;
            }
            if let Some(value) = value {
                updated.value = checked_value(&value.0)?;
            }
            for (theme, v) in themes.iter().flatten() {
                check_theme_exists(&next, theme)?;
                match v {
                    Some(v) => {
                        updated.themes.insert(theme.clone(), checked_value(&v.0)?);
                    }
                    None => {
                        updated.themes.remove(theme);
                    }
                }
            }
            if let Some(description) = description {
                updated.description = checked_description(description)?;
            }
            if let Some(kind) = kind {
                updated.kind = *kind;
            }
            let moved = updated.kind != old.kind || order.is_some_and(|o| o != old.order);
            let renamed = updated.name != old.name;
            if updated != old {
                updated.updated = stamp.clone();
            }
            if moved {
                remove_token(&mut next, token);
                let place = if updated.kind == old.kind || order.is_some() {
                    *order
                } else {
                    None
                };
                insert_at(&mut next, updated, place.or(Some(u32::MAX)));
            } else {
                replace_token(&mut next, updated);
            }
            if renamed {
                let (from, to) = (
                    old.name.clone(),
                    checked_name(state, name.as_deref().unwrap_or(""), Some(token))?,
                );
                for other in &mut next.tokens {
                    if other.id == *token {
                        continue;
                    }
                    let mut changed = false;
                    if let Some(v) = rename_token_refs(&other.value, &from, &to) {
                        other.value = v;
                        changed = true;
                    }
                    for v in other.themes.values_mut() {
                        if let Some(nv) = rename_token_refs(v, &from, &to) {
                            *v = nv;
                            changed = true;
                        }
                    }
                    if changed {
                        other.updated = stamp.clone();
                    }
                }
                applied.rewrite = Some(Rewrite::Token { from, to });
            }
            primary = Some(token.clone());
            check_aliases(&next, token)?;
        }
        TokenOp::DeleteToken { token } => {
            let Some(old) = next.token(token).cloned() else {
                return Err(Error::not_found_msg(format!("no token {token}")));
            };
            if let Some(other) = next.naming(&old.name).first() {
                return Err(Error::new(
                    code::ALIASED,
                    format!(
                        "{} names {} in its value; change that value first",
                        other.name, old.name
                    ),
                ));
            }
            remove_token(&mut next, token);
            primary = Some(token.clone());
        }
        TokenOp::CreateTheme { id, name, index } => {
            check_new_id(&next, id)?;
            if next.themes.len() >= MAX_THEMES {
                return Err(Error::new(
                    code::TOO_LARGE,
                    "a canvas tab holds at most 8 themes besides the default",
                ));
            }
            check_theme_name(&next, name, None)?;
            let at = place(*index, next.themes.len());
            next.themes.insert(
                at,
                Theme {
                    id: id.clone(),
                    name: name.clone(),
                },
            );
            theme_reverse = Some(TokenOp::RestoreTheme {
                theme: id.clone(),
                value: None,
            });
            applied.changes.push(theme_changed(id));
        }
        TokenOp::RenameTheme { theme, name } => {
            let (at, old) = theme_at(&next, theme)?;
            check_theme_name(&next, name, Some(theme))?;
            if old.name != *name {
                next.themes[at].name.clone_from(name);
                theme_reverse = Some(restore_theme(&old, at));
                applied.changes.push(theme_changed(theme));
                applied.rewrite = Some(Rewrite::Theme {
                    from: old.name,
                    to: name.clone(),
                });
            }
        }
        TokenOp::MoveTheme { theme, index } => {
            let (at, old) = theme_at(&next, theme)?;
            next.themes.remove(at);
            let to = place(Some(*index), next.themes.len());
            next.themes.insert(to, old.clone());
            if to != at {
                theme_reverse = Some(restore_theme(&old, at));
                applied.changes.push(theme_changed(theme));
            }
        }
        TokenOp::DeleteTheme { theme } => {
            let (at, old) = theme_at(&next, theme)?;
            next.themes.remove(at);
            for token in &mut next.tokens {
                token.themes.remove(theme);
            }
            theme_reverse = Some(restore_theme(&old, at));
            applied.changes.push(theme_changed(theme));
        }
        TokenOp::SetTheme {
            frame,
            element,
            theme,
        } => {
            applied.set_theme = Some(ThemeWrite {
                frame: frame.clone(),
                element: element.clone(),
                value: next.theme_attribute(theme.as_deref())?,
            });
            return Ok(applied);
        }
        TokenOp::RestoreTokens { tokens } => {
            for entry in tokens {
                next.tokens.retain(|t| t.id != entry.token);
                if let Some(value) = &entry.value {
                    if value.id != entry.token {
                        return Err(Error::invalid(format!(
                            "restoreTokens: the token {} has the id {}",
                            entry.token, value.id
                        )));
                    }
                    next.tokens.push(value.clone());
                }
            }
            next = Tokens::from_parts(next.tokens, next.themes)?;
        }
        TokenOp::RestoreTheme { theme, value } => {
            let current = next.themes.iter().position(|t| t.id == *theme);
            if let Some(at) = current {
                let old = next.themes.remove(at);
                theme_reverse = Some(restore_theme(&old, at));
            } else {
                check_new_id(&next, theme)?;
                theme_reverse = Some(TokenOp::RestoreTheme {
                    theme: theme.clone(),
                    value: None,
                });
            }
            match value {
                Some(value) => {
                    check_theme_name(&next, &value.name, Some(theme))?;
                    if next.themes.len() >= MAX_THEMES {
                        return Err(Error::new(code::TOO_LARGE, "more than 8 themes"));
                    }
                    let at = place(Some(value.index), next.themes.len());
                    next.themes.insert(
                        at,
                        Theme {
                            id: theme.clone(),
                            name: value.name.clone(),
                        },
                    );
                }
                None => {
                    for token in &mut next.tokens {
                        token.themes.remove(theme);
                    }
                }
            }
            if next.themes == state.themes {
                theme_reverse = None;
            } else {
                applied.changes.push(theme_changed(theme));
            }
            // No rewrite: a reverse batch restores the frames' sources itself, so renaming
            // them here would rename them twice.
        }
    }
    for token in &mut next.tokens {
        let value = token.value.clone();
        token.themes.retain(|_, v| *v != value);
    }
    next.sort();

    applied.themes_changed = next.themes != state.themes;
    let restores = token_diff(state, &next, primary.as_deref(), &mut applied);
    // Reverse order: put a removed theme back first so restored values may name it; remove a
    // created theme last, once no restored value names it.
    let theme_first = matches!(
        theme_reverse,
        Some(TokenOp::RestoreTheme { value: Some(_), .. })
    );
    if theme_first {
        applied.reverse.extend(theme_reverse.take());
    }
    if !restores.is_empty() {
        applied
            .reverse
            .push(TokenOp::RestoreTokens { tokens: restores });
    }
    applied.reverse.extend(theme_reverse);
    *state = next;
    Ok(applied)
}

fn theme_changed(id: &str) -> Change {
    Change {
        kind: "theme.changed",
        id: id.to_owned(),
        fields: Vec::new(),
    }
}

fn restore_theme(old: &Theme, at: usize) -> TokenOp {
    TokenOp::RestoreTheme {
        theme: old.id.clone(),
        value: Some(ThemePlace {
            name: old.name.clone(),
            index: u32::try_from(at).unwrap_or(u32::MAX),
        }),
    }
}

/// The records for every token that differs, the operation's own first, and the restores that
/// put the differing tokens back.
fn token_diff(
    old: &Tokens,
    new: &Tokens,
    primary: Option<&str>,
    applied: &mut Applied,
) -> Vec<TokenRestore> {
    let mut ids: Vec<&str> = Vec::new();
    if let Some(primary) = primary {
        ids.push(primary);
    }
    for token in old.tokens.iter().chain(&new.tokens) {
        if !ids.contains(&token.id.as_str()) {
            ids.push(&token.id);
        }
    }
    let mut restores = Vec::new();
    for id in ids {
        let (before, after) = (old.token(id), new.token(id));
        if before == after {
            continue;
        }
        restores.push(TokenRestore {
            token: id.to_owned(),
            value: before.cloned(),
        });
        match (before, after) {
            (None, Some(_)) => applied.changes.push(Change {
                kind: "token.created",
                id: id.to_owned(),
                fields: Vec::new(),
            }),
            (Some(b), None) => {
                applied.changes.push(Change {
                    kind: "token.deleted",
                    id: id.to_owned(),
                    fields: Vec::new(),
                });
                applied.values_changed.push(b.name.clone());
            }
            (Some(b), Some(a)) => {
                if a.name != b.name {
                    applied.changes.push(Change {
                        kind: "token.renamed",
                        id: id.to_owned(),
                        fields: Vec::new(),
                    });
                }
                let mut fields = Vec::new();
                if a.kind != b.kind {
                    fields.push("kind");
                }
                if a.value != b.value {
                    fields.push("value");
                }
                if a.themes != b.themes {
                    fields.push("themes");
                }
                if a.description != b.description {
                    fields.push("description");
                }
                if a.order != b.order {
                    fields.push("order");
                }
                if a.value != b.value || a.themes != b.themes {
                    applied.values_changed.push(a.name.clone());
                }
                if !fields.is_empty() {
                    applied.changes.push(Change {
                        kind: "token.changed",
                        id: id.to_owned(),
                        fields,
                    });
                }
            }
            (None, None) => {}
        }
        if let (None, Some(a)) = (before, after) {
            applied.values_changed.push(a.name.clone());
        }
    }
    // Restoring the old token set: removals of created tokens and returns of deleted ones are
    // all in one `restoreTokens`, applied at once and checked as a whole.
    restores
}

fn place(index: Option<u32>, len: usize) -> usize {
    index.map_or(len, |i| (i as usize).min(len))
}

fn theme_at(state: &Tokens, id: &str) -> Result<(usize, Theme), Error> {
    state
        .themes
        .iter()
        .position(|t| t.id == id)
        .map(|at| (at, state.themes[at].clone()))
        .ok_or_else(|| Error::not_found_msg(format!("no theme {id}")))
}

fn check_new_id(state: &Tokens, id: &str) -> Result<(), Error> {
    if !is_id(id) {
        return Err(Error::invalid(format!(
            "{id:?} is not an id: 1 to 64 characters of A-Z a-z 0-9 _ -"
        )));
    }
    if state.token(id).is_some() || state.theme(id).is_some() {
        return Err(Error::new(
            code::DUPLICATE_ID,
            format!("the id {id} is already used"),
        ));
    }
    Ok(())
}

fn check_theme_exists(state: &Tokens, id: &str) -> Result<(), Error> {
    if state.theme(id).is_none() {
        return Err(Error::not_found_msg(format!("no theme {id}")));
    }
    Ok(())
}

fn check_theme_name(state: &Tokens, name: &str, own: Option<&str>) -> Result<(), Error> {
    if !is_theme_name(name) {
        return Err(Error::invalid(format!(
            "{name:?} is not a theme name: 1 to 32 characters of a-z 0-9 and -, starting with a \
             letter or digit, and not \"default\""
        )));
    }
    if let Some(other) = state.theme_named(name)
        && Some(other.id.as_str()) != own
    {
        return Err(Error::invalid(format!(
            "the theme {} is already named {name}",
            other.id
        )));
    }
    Ok(())
}

fn checked_name(state: &Tokens, name: &str, own: Option<&str>) -> Result<String, Error> {
    let name = normalize_name(name);
    if !is_token_name(&name) {
        return Err(Error::invalid(format!(
            "{name:?} is not a token name: -- then letters, digits, _ and -, at most 128 characters"
        )));
    }
    if let Some(other) = state.named(&name)
        && Some(other.id.as_str()) != own
    {
        return Err(Error::invalid(format!(
            "the token {} is already named {name}",
            other.id
        )));
    }
    Ok(name)
}

fn checked_value(value: &str) -> Result<String, Error> {
    normalize_value(value).ok_or_else(|| {
        Error::invalid(format!(
            "{value:?} is not a token value: one CSS value of 1 to 512 characters, without ; {{ }} \
             < > \\ or a line break"
        ))
    })
}

fn checked_description(value: &str) -> Result<String, Error> {
    if value.chars().count() > MAX_DESCRIPTION {
        return Err(Error::invalid(
            "a token's description is at most 1024 characters",
        ));
    }
    Ok(value.to_owned())
}

/// Puts a token among its kind at `order` (the end when `None` or past it), shifting the
/// tokens from there on.
fn insert_at(state: &mut Tokens, mut token: Token, order: Option<u32>) {
    let count = state.tokens.iter().filter(|t| t.kind == token.kind).count();
    let count = u32::try_from(count).unwrap_or(u32::MAX);
    let order = order.map_or(count, |o| o.min(count));
    for other in &mut state.tokens {
        if other.kind == token.kind && other.order >= order {
            other.order += 1;
        }
    }
    token.order = order;
    state.tokens.push(token);
}

/// Takes a token out, closing the gap in its kind's orders.
fn remove_token(state: &mut Tokens, id: &str) {
    let Some(at) = state.tokens.iter().position(|t| t.id == id) else {
        return;
    };
    let token = state.tokens.remove(at);
    for other in &mut state.tokens {
        if other.kind == token.kind && other.order > token.order {
            other.order -= 1;
        }
    }
}

fn replace_token(state: &mut Tokens, token: Token) {
    if let Some(slot) = state.tokens.iter_mut().find(|t| t.id == token.id) {
        *slot = token;
    }
}

/// An alias must resolve under the default theme and every theme: the chain from the token ends
/// at a value (CANVAS-TOKEN-003).
fn check_aliases(state: &Tokens, id: &str) -> Result<(), Error> {
    let Some(start) = state.token(id) else {
        return Ok(());
    };
    let themes: Vec<Option<&str>> = std::iter::once(None)
        .chain(state.themes.iter().map(|t| Some(t.id.as_str())))
        .collect();
    for theme in themes {
        let mut chain: Vec<&str> = vec![&start.name];
        let mut token = start;
        loop {
            let value = Tokens::effective_value(token, theme);
            let Some(next) = alias_of(value) else { break };
            if chain.contains(&next) {
                chain.push(next);
                return Err(Error::new(
                    code::ALIAS_LOOP,
                    format!("the aliases loop: {}", chain.join(" -> ")),
                ));
            }
            let Some(found) = state.named(next) else {
                return Err(Error::not_found_msg(format!(
                    "{} aliases {next}, which is not a token of this tab",
                    token.name
                )));
            };
            chain.push(&found.name);
            token = found;
        }
    }
    Ok(())
}

impl Tokens {
    /// The token `name` and every token whose value, under any theme, reaches it through
    /// `var()`, directly or through others: the tokens whose render-form values change with it.
    pub fn dependents(&self, name: &str) -> Vec<String> {
        let mut found = vec![name.to_owned()];
        let mut at = 0;
        while at < found.len() {
            let current = found[at].clone();
            for token in &self.tokens {
                if found.contains(&token.name) {
                    continue;
                }
                let names = std::iter::once(&token.value)
                    .chain(token.themes.values())
                    .any(|v| referenced_names(v).contains(&current.as_str()));
                if names {
                    found.push(token.name.clone());
                }
            }
            at += 1;
        }
        found
    }
}
