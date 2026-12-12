//! Component operations. [`apply`] does the ones that change only definitions and the
//! publication, each with an exact reverse; the ones that write frames return what the canvas
//! must then do with the frame tree (see [`Applied`]).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::error::{Error, Issue, code};
use super::library::{Library, Publication, Snapshot};
use super::model::{
    CodeLink, ComponentDef, Components, MAX_COMPONENTS, MAX_DESCRIPTION, Prop, Revise, Source,
    Status, check_code, check_name,
};
use crate::tokens::{Stamp, TokenOp, TokenValue, Tokens};

/// Where a main written from a definition goes: a new frame on the Components page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct MainPlace {
    pub frame: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub page: Option<String>,
}

/// The source workbook and tab of a copy import.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct CopySource {
    pub workbook: String,
    pub tab: String,
}

/// A component operation (CANVAS-COMP-016 to -032).
///
/// `putComponent` and `putPublication` are what reverse batches use: they put a definition (or
/// the publication) back exactly, `null` removing it.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(PartialEq))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ComponentOp {
    CreateComponent {
        id: String,
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        props: Option<Vec<Prop>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        code: Option<CodeLink>,
        #[cfg_attr(feature = "tsify", tsify(type = "Record<string, unknown>"))]
        #[cfg_attr(feature = "schema", schemars(with = "crate::schema::ComponentFrom"))]
        from: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        infer_props: Option<bool>,
    },
    UpdateComponent {
        component: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        description: Option<String>,
        /// `null` clears it.
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            serialize_with = "double_option::serialize"
        )]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "CanvasCodeLink | null"))]
        code: Option<Option<CodeLink>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        props: Option<Vec<Prop>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        html: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        find: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        replace: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        css: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        head: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        expected_rev: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        main: Option<MainPlace>,
    },
    InsertInstance {
        frame: String,
        component: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        props: Option<BTreeMap<String, String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "Record<string, unknown>"))]
        #[cfg_attr(
            feature = "schema",
            schemars(with = "Option<crate::schema::InstanceTo>")
        )]
        to: Option<Value>,
    },
    ChangeInstances {
        frame: String,
        #[cfg_attr(feature = "tsify", tsify(type = "Record<string, unknown>[]"))]
        #[cfg_attr(
            feature = "schema",
            schemars(with = "Vec<super::frame::InstanceChange>")
        )]
        changes: Vec<Value>,
    },
    DetachAllInstances {
        component: String,
    },
    DeleteComponent {
        component: String,
    },
    RestoreComponent {
        component: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        main: Option<MainPlace>,
    },
    RestoreComponentVersion {
        component: String,
        rev: u32,
    },
    PublishLibrary {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        components: Option<Vec<String>>,
    },
    UnpublishLibrary {},
    UseLibraryComponent {
        library: String,
        component: String,
    },
    PullLibrary {
        library: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        components: Option<Vec<String>>,
    },
    ImportComponents {
        source: CopySource,
        components: Vec<Snapshot>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        tokens: Option<Vec<super::library::PublishedToken>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        assets: Option<Vec<String>>,
        /// spec: the new frame (and page) for each copy's main, which the spec says the
        /// operation carries without naming the field.
        #[serde(default)]
        mains: BTreeMap<String, MainPlace>,
    },
    UnlinkComponent {
        component: String,
        main: MainPlace,
    },
    PutComponent {
        component: String,
        value: Option<Box<ComponentDef>>,
        /// Where a definition put back goes in the list; the end when absent.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        index: Option<u32>,
    },
    PutPublication {
        value: Option<Publication>,
    },
}

impl ComponentOp {
    pub(crate) fn type_name(&self) -> &'static str {
        match self {
            Self::CreateComponent { .. } => "createComponent",
            Self::UpdateComponent { .. } => "updateComponent",
            Self::InsertInstance { .. } => "insertInstance",
            Self::ChangeInstances { .. } => "changeInstances",
            Self::DetachAllInstances { .. } => "detachAllInstances",
            Self::DeleteComponent { .. } => "deleteComponent",
            Self::RestoreComponent { .. } => "restoreComponent",
            Self::RestoreComponentVersion { .. } => "restoreComponentVersion",
            Self::PublishLibrary { .. } => "publishLibrary",
            Self::UnpublishLibrary {} => "unpublishLibrary",
            Self::UseLibraryComponent { .. } => "useLibraryComponent",
            Self::PullLibrary { .. } => "pullLibrary",
            Self::ImportComponents { .. } => "importComponents",
            Self::UnlinkComponent { .. } => "unlinkComponent",
            Self::PutComponent { .. } => "putComponent",
            Self::PutPublication { .. } => "putPublication",
        }
    }

    pub(crate) fn from_json_kind(
        kind: &str,
        raw: &crate::de::RawObj<'_>,
    ) -> Result<Self, serde_json::Error> {
        use crate::de::de_map;
        match kind {
            "createComponent" => de_map!(raw, Self, allow, {
                req "id" => id: String,
                req "name" => name: String,
                opt "description" => description: String,
                opt "props" => props: Vec<Prop>,
                opt "code" => code: CodeLink,
                req "from" => from: Value,
                opt "inferProps" => infer_props: bool
            }, Self::CreateComponent { id, name, description, props, code, from, infer_props }),
            "updateComponent" => de_map!(raw, Self, allow, {
                req "component" => component: String,
                opt "name" => name: String,
                opt "description" => description: String,
                opt_null "code" => code: CodeLink,
                opt "props" => props: Vec<Prop>,
                opt "html" => html: String,
                opt "find" => find: String,
                opt "replace" => replace: String,
                opt "css" => css: String,
                opt "head" => head: Vec<String>,
                opt "expectedRev" => expected_rev: u32,
                opt "main" => main: MainPlace
            }, Self::UpdateComponent { component, name, description, code, props, html, find, replace, css, head, expected_rev, main }),
            "insertInstance" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "component" => component: String,
                opt "props" => props: BTreeMap<String, String>,
                opt "to" => to: Value
            }, Self::InsertInstance { frame, component, props, to }),
            "changeInstances" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "changes" => changes: Vec<Value>
            }, Self::ChangeInstances { frame, changes }),
            "detachAllInstances" => de_map!(raw, Self, allow, {
                req "component" => component: String
            }, Self::DetachAllInstances { component }),
            "deleteComponent" => de_map!(raw, Self, allow, {
                req "component" => component: String
            }, Self::DeleteComponent { component }),
            "restoreComponent" => de_map!(raw, Self, allow, {
                req "component" => component: String,
                opt "main" => main: MainPlace
            }, Self::RestoreComponent { component, main }),
            "restoreComponentVersion" => de_map!(raw, Self, allow, {
                req "component" => component: String,
                req "rev" => rev: u32
            }, Self::RestoreComponentVersion { component, rev }),
            "publishLibrary" => de_map!(raw, Self, allow, {
                opt "components" => components: Vec<String>
            }, Self::PublishLibrary { components }),
            "unpublishLibrary" => de_map!(raw, Self, allow, {}, Self::UnpublishLibrary {}),
            "useLibraryComponent" => de_map!(raw, Self, allow, {
                req "library" => library: String,
                req "component" => component: String
            }, Self::UseLibraryComponent { library, component }),
            "pullLibrary" => de_map!(raw, Self, allow, {
                req "library" => library: String,
                opt "components" => components: Vec<String>
            }, Self::PullLibrary { library, components }),
            "importComponents" => de_map!(raw, Self, allow, {
                req "source" => source: CopySource,
                req "components" => components: Vec<Snapshot>,
                opt "tokens" => tokens: Vec<super::library::PublishedToken>,
                opt "assets" => assets: Vec<String>,
                def "mains" => mains: BTreeMap<String, MainPlace>
            }, Self::ImportComponents { source, components, tokens, assets, mains }),
            "unlinkComponent" => de_map!(raw, Self, allow, {
                req "component" => component: String,
                req "main" => main: MainPlace
            }, Self::UnlinkComponent { component, main }),
            "putComponent" => de_map!(raw, Self, allow, {
                req "component" => component: String,
                opt "value" => value: Box<ComponentDef>,
                opt "index" => index: u32
            }, Self::PutComponent { component, value, index }),
            "putPublication" => de_map!(raw, Self, allow, {
                opt "value" => value: Publication
            }, Self::PutPublication { value }),
            other => Err(serde::de::Error::unknown_variant(other, &[])),
        }
    }
}

#[cfg(test)]
impl<'de> Deserialize<'de> for ComponentOp {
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

mod double_option {
    use serde::{Serialize, Serializer};

    #[allow(clippy::ref_option, clippy::option_option)]
    pub fn serialize<T: Serialize, S: Serializer>(
        value: &Option<Option<T>>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        match value {
            Some(inner) => inner.serialize(serializer),
            None => serializer.serialize_none(),
        }
    }
}

/// A change record's kind and id; the canvas adds the time and author.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Change {
    pub kind: &'static str,
    pub id: String,
}

/// A main the canvas writes from a definition, in a new frame on the Components page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteMain {
    pub component: String,
    pub place: MainPlace,
}

/// What applying one operation did, and what the canvas does next in the same batch.
#[derive(Debug, Clone, Default)]
#[cfg_attr(test, derive(PartialEq))]
pub struct Applied {
    /// The operations that undo the definition and publication changes, in order. The frames'
    /// own reverses come from their writes.
    pub reverse: Vec<ComponentOp>,
    pub changes: Vec<Change>,
    pub issues: Vec<Issue>,
    /// Components whose instances render differently now: every instance of these, and of the
    /// components built from them, is rendered again (CANVAS-COMP-015).
    pub propagate: Vec<String>,
    /// Components whose stylesheet or head changed only: render forms change, sources do not.
    pub restyle: Vec<String>,
    /// Tokens and themes that travel with a library component or an import, to apply to the
    /// tab's tokens in the same batch.
    pub token_ops: Vec<TokenOp>,
    /// Assets to copy from a library tab (`library`) or that an import names.
    pub assets: Vec<(String, String)>,
    /// Mains to write from definitions.
    pub write_mains: Vec<WriteMain>,
}

/// What the definition-level operations read besides the tab's components.
#[derive(Debug, Clone, Copy)]
pub struct Context<'a> {
    pub stamp: &'a Stamp,
    /// The tab's tokens and themes, for tokens that travel.
    pub tokens: &'a Tokens,
    /// The publications `canvas.setLibraries` supplied.
    pub libraries: &'a [Library],
}

/// Applies an operation that changes only definitions or the publication, or refuses it and
/// changes nothing. Operations that write frames (`createComponent`, `insertInstance`,
/// `changeInstances`, `detachAllInstances`, and `updateComponent` with `html`, `find`, `css`,
/// `head`, `props` or `main`) are refused here with `invalid_value`: the canvas applies them with
/// the frame tree.
#[allow(clippy::too_many_lines, clippy::missing_panics_doc)] // one arm per operation; ids are found before `expect`
pub fn apply(
    state: &mut Components,
    op: &ComponentOp,
    ctx: &Context<'_>,
) -> Result<Applied, Error> {
    let before = state.clone();
    let mut next = state.clone();
    let mut applied = Applied::default();
    match op {
        ComponentOp::UpdateComponent {
            component,
            name,
            description,
            code,
            props,
            html,
            find,
            replace,
            css,
            head,
            expected_rev,
            main,
        } => {
            let def = editable(&next, component)?;
            if let Some(expected) = expected_rev
                && *expected != def.rev
            {
                return Err(Error::new(
                    code::CONFLICT,
                    format!("{} is at revision {}, not {expected}", def.name, def.rev),
                ));
            }
            if props.is_some()
                || html.is_some()
                || find.is_some()
                || replace.is_some()
                || css.is_some()
                || head.is_some()
                || main.is_some()
            {
                return Err(Error::invalid(
                    "updateComponent with html, find, replace, css, head, props or main is applied \
                     by the canvas with the frame tree",
                ));
            }
            let id = def.id.clone();
            if let Some(name) = name {
                check_name(name)?;
                if let Some(other) = next.active_named(name)
                    && other.id != id
                {
                    return Err(Error::invalid(format!(
                        "the component {} is already named {}",
                        other.id, other.name
                    )));
                }
            }
            if let Some(description) = description
                && description.chars().count() > MAX_DESCRIPTION
            {
                return Err(Error::invalid("a description is at most 1000 characters"));
            }
            if let Some(Some(code)) = code {
                check_code(code)?;
            }
            let def = next.get_mut(&id).expect("checked above");
            let mut changed = false;
            if let Some(name) = name
                && def.name != *name
            {
                name.clone_into(&mut def.name);
                changed = true;
            }
            if let Some(description) = description
                && def.description != *description
            {
                description.clone_into(&mut def.description);
                changed = true;
            }
            if let Some(code) = code
                && def.code != *code
            {
                def.code.clone_from(code);
                changed = true;
            }
            if changed {
                def.updated = ctx.stamp.clone();
                applied.changes.push(changed_record(&id));
            }
        }
        ComponentOp::DeleteComponent { component } => {
            let def = found(&next, component)?;
            if def.is_deleted() {
                return Err(Error::new(
                    code::DELETED,
                    format!("{} is already deleted", def.name),
                ));
            }
            let id = def.id.clone();
            let def = next.get_mut(&id).expect("found");
            def.status = Status::Deleted;
            def.deleted = Some(ctx.stamp.clone());
            applied.changes.push(Change {
                kind: "component.deleted",
                id,
            });
        }
        ComponentOp::RestoreComponent { component, main } => {
            let def = found(&next, component)?;
            if !def.is_deleted() {
                return Err(Error::invalid(format!("{} is not deleted", def.name)));
            }
            if next.active().count() >= MAX_COMPONENTS {
                return Err(too_many());
            }
            let id = def.id.clone();
            let name = next.free_name(&def.name, "restored", Some(&id));
            let library = def.is_library();
            let has_main = def.main.is_some();
            let def = next.get_mut(&id).expect("found");
            def.status = Status::Active;
            def.deleted = None;
            def.name = name;
            def.updated = ctx.stamp.clone();
            if !library && !has_main {
                let Some(place) = main else {
                    return Err(Error::invalid(format!(
                        "{} has no main left; restoring it needs main: {{ frame, page? }} for a \
                         main written from its definition",
                        def.name
                    )));
                };
                applied.write_mains.push(WriteMain {
                    component: id.clone(),
                    place: place.clone(),
                });
            }
            applied.propagate.push(id.clone());
            applied.changes.push(Change {
                kind: "component.restored",
                id,
            });
        }
        ComponentOp::RestoreComponentVersion { component, rev } => {
            let def = editable(&next, component)?;
            let Some(kept) = def.revisions.iter().find(|r| r.rev == *rev).cloned() else {
                return Err(Error::not_found_msg(format!(
                    "{} keeps no revision {rev}; it keeps {}",
                    def.name,
                    def.revisions
                        .iter()
                        .map(|r| r.rev.to_string())
                        .collect::<Vec<_>>()
                        .join(", ")
                )));
            };
            let id = def.id.clone();
            let def = next.get_mut(&id).expect("found");
            let render_rev = def.render_rev;
            // spec: a revision keeps `rawCss`, not the scoped `css`; the canvas scopes it again
            // (CANVAS-COMP-014) when `restyle` names the component.
            def.revise(
                Revise {
                    template: Some(kept.template),
                    raw_css: Some(kept.raw_css),
                    head: Some(kept.head),
                    props: Some(kept.props),
                    slots: Some(kept.slots),
                    css: None,
                },
                ctx.stamp,
            );
            if def.render_rev == render_rev {
                applied.restyle.push(id.clone());
            } else {
                applied.propagate.push(id.clone());
                applied.restyle.push(id.clone());
            }
            applied.changes.push(changed_record(&id));
        }
        ComponentOp::PublishLibrary { components } => {
            if let Some(publication) = next.publish(ctx.tokens, components.as_deref(), ctx.stamp) {
                next.publication = Some(publication);
                applied.changes.push(Change {
                    kind: "library.published",
                    id: String::new(),
                });
            }
        }
        ComponentOp::UnpublishLibrary {} => {
            if next.publication.take().is_some() {
                applied.changes.push(Change {
                    kind: "library.published",
                    id: String::new(),
                });
            }
        }
        ComponentOp::UseLibraryComponent { library, component } => {
            adopt(&mut next, library, component, ctx, &mut applied)?;
        }
        ComponentOp::PullLibrary {
            library,
            components,
        } => {
            pull(&mut next, library, components.as_deref(), ctx, &mut applied)?;
        }
        ComponentOp::ImportComponents {
            source,
            components,
            tokens,
            assets,
            mains,
        } => {
            import(
                &mut next,
                source,
                components,
                tokens.as_deref().unwrap_or_default(),
                ctx,
                mains,
                &mut applied,
            )?;
            for asset in assets.iter().flatten() {
                applied.assets.push((String::new(), asset.clone()));
            }
        }
        ComponentOp::UnlinkComponent { component, main } => {
            let def = found(&next, component)?;
            let Some(Source::Library { tab, .. }) = &def.source else {
                return Err(Error::invalid(format!(
                    "{} is not a library component",
                    def.name
                )));
            };
            let tab_name = ctx
                .libraries
                .iter()
                .find(|l| l.tab == *tab)
                .map_or(tab.clone(), |l| l.name.clone());
            let id = def.id.clone();
            let def = next.get_mut(&id).expect("found");
            // spec: the copy record names the library tab; the workbook is this one, written as
            // an empty name since the engine does not know the workbook's.
            def.source = Some(Source::Copy {
                workbook: String::new(),
                tab: tab_name,
                at: ctx.stamp.at,
            });
            def.updated = ctx.stamp.clone();
            applied.write_mains.push(WriteMain {
                component: id.clone(),
                place: main.clone(),
            });
            applied.changes.push(changed_record(&id));
        }
        ComponentOp::PutComponent {
            component,
            value,
            index,
        } => {
            if let Some(value) = value
                && value.id != *component
            {
                return Err(Error::invalid("putComponent: the value has another id"));
            }
            let at = next.components.iter().position(|c| c.id == *component);
            match (at, value) {
                (Some(at), Some(value)) => next.components[at] = (**value).clone(),
                (Some(at), None) => {
                    next.components.remove(at);
                }
                (None, Some(value)) => {
                    let at = index.map_or(next.components.len(), |i| {
                        (i as usize).min(next.components.len())
                    });
                    next.components.insert(at, (**value).clone());
                }
                (None, None) => {}
            }
            next.check()?;
            let old = before.get(component);
            let new = next.get(component);
            if old != new {
                applied.changes.push(Change {
                    kind: match (old, new) {
                        (None, _) => "component.created",
                        (_, None) => "component.deleted",
                        (Some(o), Some(n)) if o.is_deleted() && !n.is_deleted() => {
                            "component.restored"
                        }
                        (Some(o), Some(n)) if !o.is_deleted() && n.is_deleted() => {
                            "component.deleted"
                        }
                        _ => "component.changed",
                    },
                    id: component.clone(),
                });
                let renders =
                    |d: Option<&ComponentDef>| d.map(|d| (d.render_rev, d.rev, d.template.clone()));
                if renders(old) != renders(new) {
                    applied.propagate.push(component.clone());
                }
                applied.restyle.push(component.clone());
            }
        }
        ComponentOp::PutPublication { value } => {
            if next.publication != *value {
                next.publication.clone_from(value);
                applied.changes.push(Change {
                    kind: "library.published",
                    id: String::new(),
                });
            }
        }
        ComponentOp::CreateComponent { .. }
        | ComponentOp::InsertInstance { .. }
        | ComponentOp::ChangeInstances { .. }
        | ComponentOp::DetachAllInstances { .. } => {
            return Err(Error::invalid(
                "this component operation is applied by the canvas with the frame tree",
            ));
        }
    }
    // Reverses: every definition that differs, put back; then the publication.
    let mut ids: Vec<String> = Vec::new();
    for def in before.components.iter().chain(&next.components) {
        if !ids.contains(&def.id) {
            ids.push(def.id.clone());
        }
    }
    for id in ids {
        let (old, new) = (before.get(&id), next.get(&id));
        if old != new {
            let index = old
                .and_then(|_| before.components.iter().position(|c| c.id == id))
                .and_then(|i| u32::try_from(i).ok());
            applied.reverse.push(ComponentOp::PutComponent {
                component: id,
                value: old.cloned().map(Box::new),
                index,
            });
        }
    }
    if before.publication != next.publication {
        applied.reverse.push(ComponentOp::PutPublication {
            value: before.publication.clone(),
        });
    }
    *state = next;
    Ok(applied)
}

fn changed_record(id: &str) -> Change {
    Change {
        kind: "component.changed",
        id: id.to_owned(),
    }
}

fn too_many() -> Error {
    Error::new(
        code::TOO_LARGE,
        "a canvas tab holds at most 500 active components",
    )
}

fn found<'a>(state: &'a Components, reference: &str) -> Result<&'a ComponentDef, Error> {
    state
        .find(reference)
        .ok_or_else(|| Error::not_found_msg(format!("no component {reference}")))
}

/// A component this tab may change: found, active, and its own.
fn editable<'a>(state: &'a Components, reference: &str) -> Result<&'a ComponentDef, Error> {
    let def = found(state, reference)?;
    if def.is_deleted() {
        return Err(Error::new(
            code::DELETED,
            format!("{} is deleted; restore it first", def.name),
        ));
    }
    if def.is_library() {
        return Err(Error::new(
            code::LINKED,
            format!(
                "{} comes from a library; change it on its library tab, or unlink it",
                def.name
            ),
        ));
    }
    Ok(def)
}

/// A snapshot as a definition of this tab.
fn definition_of(snapshot: &Snapshot, name: &str, source: Source, stamp: &Stamp) -> ComponentDef {
    let mut def = ComponentDef::new(&snapshot.id, name, stamp);
    def.description.clone_from(&snapshot.description);
    def.template = super::write::key_template(&snapshot.template);
    def.css.clone_from(&snapshot.css);
    def.raw_css.clone_from(&snapshot.raw_css);
    def.head.clone_from(&snapshot.head);
    def.props.clone_from(&snapshot.props);
    def.slots.clone_from(&snapshot.slots);
    def.code.clone_from(&snapshot.code);
    def.source = Some(source);
    // Part keys the template already uses are not handed out again.
    def.next_part = max_part_key(&def.template) + 1;
    def
}

/// The largest `kN` part key a template uses.
pub fn max_part_key(template: &str) -> u32 {
    let mut max = 0;
    let needle = "data-uo-part=\"k";
    let mut rest = template;
    while let Some(at) = rest.find(needle) {
        let after = &rest[at + needle.len()..];
        let end = after
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(after.len());
        if let Ok(n) = after[..end].parse::<u32>() {
            max = max.max(n);
        }
        rest = &after[end..];
    }
    max
}

/// Adopts a library component and what it is built from, as linked definitions with no main
/// (CANVAS-COMP-029).
fn adopt(
    next: &mut Components,
    library: &str,
    component: &str,
    ctx: &Context<'_>,
    applied: &mut Applied,
) -> Result<(), Error> {
    let Some(lib) = ctx.libraries.iter().find(|l| l.tab == library) else {
        return Err(Error::not_found_msg(format!(
            "no library tab {library} is supplied"
        )));
    };
    let Some(top) = lib
        .publication
        .components
        .iter()
        .find(|s| s.id == component || s.name.eq_ignore_ascii_case(component))
    else {
        return Err(Error::not_found_msg(format!(
            "library {} publishes no component {component}",
            lib.name
        )));
    };
    // The closure, dependencies first, each from its own library.
    let mut order: Vec<(&Library, &Snapshot)> = Vec::new();
    let mut stack: Vec<(&Library, &Snapshot, bool)> = vec![(lib, top, false)];
    while let Some((l, s, done)) = stack.pop() {
        if done {
            if !order.iter().any(|(_, o)| o.id == s.id) {
                order.push((l, s));
            }
            continue;
        }
        if order.iter().any(|(_, o)| o.id == s.id)
            || stack.iter().any(|(_, o, d)| *d && o.id == s.id)
        {
            continue;
        }
        stack.push((l, s, true));
        for nested in &s.nested {
            let from = nested
                .library
                .as_deref()
                .and_then(|tab| ctx.libraries.iter().find(|x| x.tab == tab))
                .unwrap_or(l);
            if let Some(snapshot) = from
                .publication
                .components
                .iter()
                .find(|x| x.id == nested.component)
            {
                stack.push((from, snapshot, false));
            }
        }
    }
    // Checked whole before anything is written.
    for (l, s) in &order {
        if let Some(existing) = next.get(&s.id) {
            let same_link = matches!(&existing.source, Some(Source::Library { tab, component, .. }) if *tab == l.tab && *component == s.id);
            if !same_link {
                return Err(Error::new(
                    code::ID_CLASH,
                    format!(
                        "this tab's component {} has the id {} of library component {}",
                        existing.name, s.id, s.name
                    ),
                ));
            }
        }
    }
    let new_count = order
        .iter()
        .filter(|(_, s)| next.get(&s.id).is_none())
        .count();
    if next.active().count() + new_count > MAX_COMPONENTS {
        return Err(too_many());
    }
    for (l, s) in &order {
        if next.get(&s.id).is_some() {
            continue;
        }
        let name = next.free_name(&s.name, "library", None);
        let source = Source::Library {
            tab: l.tab.clone(),
            component: s.id.clone(),
            version: s.version,
        };
        next.components
            .push(definition_of(s, &name, source, ctx.stamp));
        applied.changes.push(Change {
            kind: "component.created",
            id: s.id.clone(),
        });
        travel(l, s, ctx, applied, next);
    }
    Ok(())
}

/// Tokens, themes and assets a library snapshot names that this tab lacks.
fn travel(l: &Library, s: &Snapshot, ctx: &Context<'_>, applied: &mut Applied, _next: &Components) {
    carry_tokens(&l.publication.tokens, &s.texts(), ctx, applied);
    for asset in super::library::assets_named(&s.texts().join("\n")) {
        if !applied.assets.iter().any(|(_, a)| *a == asset) {
            applied.assets.push((l.tab.clone(), asset));
        }
    }
}

/// Token and theme creations for what `texts` name from `published` that the tab lacks; theme
/// values past the theme limit are left out with `theme_not_added`.
fn carry_tokens(
    published: &[super::library::PublishedToken],
    texts: &[&str],
    ctx: &Context<'_>,
    applied: &mut Applied,
) {
    // The names the texts use, then what their values name, through the published tokens.
    let mut wanted: Vec<String> = Vec::new();
    for text in texts {
        for name in crate::tokens::names_used(text) {
            if !wanted.contains(&name) {
                wanted.push(name);
            }
        }
    }
    let mut at = 0;
    while at < wanted.len() {
        if let Some(token) = published.iter().find(|t| t.name == wanted[at]) {
            for value in std::iter::once(&token.value).chain(token.themes.values()) {
                for name in crate::tokens::referenced_names(value) {
                    if !wanted.iter().any(|w| w == name) {
                        wanted.push(name.to_owned());
                    }
                }
            }
        }
        at += 1;
    }
    // What this tab will have once the operations already planned are applied.
    let mut tokens = ctx.tokens.clone();
    for op in &applied.token_ops {
        let _ = crate::tokens::apply(&mut tokens, op, ctx.stamp);
    }
    for token in published.iter().filter(|t| wanted.contains(&t.name)) {
        if tokens.named(&token.name).is_some() {
            continue;
        }
        let mut themes = BTreeMap::new();
        for (theme_name, value) in &token.themes {
            let theme_id = if let Some(theme) = tokens.theme_named(theme_name) {
                theme.id.clone()
            } else if tokens.themes.len() < crate::tokens::MAX_THEMES {
                let id = free_id(&format!("theme-{theme_name}"), &tokens);
                let op = TokenOp::CreateTheme {
                    id: id.clone(),
                    name: theme_name.clone(),
                    index: None,
                };
                if crate::tokens::apply(&mut tokens, &op, ctx.stamp).is_err() {
                    continue;
                }
                applied.token_ops.push(op);
                id
            } else {
                applied.issues.push(Issue::new(
                    "theme_not_added",
                    format!(
                        "the theme {theme_name} was not added (a tab holds at most 8), so {}'s \
                         value under it was left out",
                        token.name
                    ),
                ));
                continue;
            };
            themes.insert(theme_id, TokenValue(value.clone()));
        }
        let op = TokenOp::CreateToken {
            id: free_id(
                &format!("token-{}", token.name.trim_start_matches('-')),
                &tokens,
            ),
            name: token.name.clone(),
            kind: token.kind,
            value: TokenValue(token.value.clone()),
            themes: (!themes.is_empty()).then_some(themes),
            description: (!token.description.is_empty()).then(|| token.description.clone()),
            order: None,
        };
        if crate::tokens::apply(&mut tokens, &op, ctx.stamp).is_ok() {
            applied.token_ops.push(op);
        }
    }
}

/// spec: tokens and themes that travel need ids the caller did not supply; they are made from
/// the name (`token-color-primary`, `theme-dark`), with `-2`, `-3`… when taken.
fn free_id(base: &str, tokens: &Tokens) -> String {
    let clean: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '-'
            }
        })
        .take(56)
        .collect();
    let taken = |id: &str| tokens.token(id).is_some() || tokens.theme(id).is_some();
    if !taken(&clean) {
        return clean;
    }
    // Tokens and themes together are fewer than this, so one is free.
    (2..=crate::tokens::MAX_TOKENS + crate::tokens::MAX_THEMES + 2)
        .map(|n| format!("{clean}-{n}"))
        .find(|id| !taken(id))
        .unwrap_or(clean)
}

/// Brings links up to their library's publication (CANVAS-COMP-030).
fn pull(
    next: &mut Components,
    library: &str,
    components: Option<&[String]>,
    ctx: &Context<'_>,
    applied: &mut Applied,
) -> Result<(), Error> {
    let Some(lib) = ctx.libraries.iter().find(|l| l.tab == library) else {
        return Err(Error::not_found_msg(format!(
            "no library tab {library} is supplied"
        )));
    };
    let links: Vec<(String, u32)> = next
        .components
        .iter()
        .filter(|d| !d.is_deleted())
        .filter_map(|d| match &d.source {
            Some(Source::Library {
                tab,
                component,
                version,
            }) if tab == library => Some((component.clone(), *version)),
            _ => None,
        })
        .filter(|(id, _)| components.is_none_or(|names| names.iter().any(|n| n == id)))
        .collect();
    // New dependencies of the newer snapshots are adopted first, checked as a whole.
    for (id, _) in &links {
        if let Some(snapshot) = lib.publication.components.iter().find(|s| s.id == *id) {
            for nested in &snapshot.nested {
                if next.get(&nested.component).is_none() {
                    let from = nested.library.as_deref().unwrap_or(library);
                    adopt(next, from, &nested.component, ctx, applied)?;
                }
            }
        }
    }
    let mut pulled = false;
    for (id, version) in links {
        let Some(snapshot) = lib.publication.components.iter().find(|s| s.id == id) else {
            continue;
        };
        if snapshot.version <= version {
            continue;
        }
        let def = next.get_mut(&id).expect("listed");
        let render_rev = def.render_rev;
        def.revise(
            Revise {
                template: Some(super::write::key_template(&snapshot.template)),
                css: Some(snapshot.css.clone()),
                raw_css: Some(snapshot.raw_css.clone()),
                head: Some(snapshot.head.clone()),
                props: Some(snapshot.props.clone()),
                slots: Some(snapshot.slots.clone()),
            },
            ctx.stamp,
        );
        def.description.clone_from(&snapshot.description);
        def.code.clone_from(&snapshot.code);
        def.next_part = def.next_part.max(max_part_key(&def.template) + 1);
        def.source = Some(Source::Library {
            tab: library.to_owned(),
            component: id.clone(),
            version: snapshot.version,
        });
        def.updated = ctx.stamp.clone();
        if def.render_rev == render_rev {
            applied.restyle.push(id.clone());
        } else {
            applied.propagate.push(id.clone());
        }
        applied.changes.push(changed_record(&id));
        travel(lib, snapshot, ctx, applied, next);
        pulled = true;
    }
    if pulled {
        applied.changes.push(Change {
            kind: "library.pulled",
            id: library.to_owned(),
        });
    }
    Ok(())
}

/// Copies components from another workbook (CANVAS-COMP-031).
fn import(
    next: &mut Components,
    source: &CopySource,
    snapshots: &[Snapshot],
    tokens: &[super::library::PublishedToken],
    ctx: &Context<'_>,
    mains: &BTreeMap<String, MainPlace>,
    applied: &mut Applied,
) -> Result<(), Error> {
    let same_source = |def: &ComponentDef| matches!(&def.source, Some(Source::Copy { workbook, tab, .. }) if *workbook == source.workbook && *tab == source.tab);
    for snapshot in snapshots {
        if let Some(existing) = next.get(&snapshot.id)
            && !same_source(existing)
        {
            return Err(Error::new(
                code::ID_CLASH,
                format!(
                    "this tab's component {} has the id {} of the imported {}",
                    existing.name, snapshot.id, snapshot.name
                ),
            ));
        }
        let deleted = snapshot.status == Some(Status::Deleted);
        if !deleted && next.get(&snapshot.id).is_none() && !mains.contains_key(&snapshot.id) {
            return Err(Error::invalid(format!(
                "importing {} needs a frame for its main: mains: {{ \"{}\": {{ frame, page? }} }}",
                snapshot.name, snapshot.id
            )));
        }
    }
    let new_active = snapshots
        .iter()
        .filter(|s| s.status != Some(Status::Deleted) && next.get(&s.id).is_none())
        .count();
    if next.active().count() + new_active > MAX_COMPONENTS {
        return Err(too_many());
    }
    let record = Source::Copy {
        workbook: source.workbook.clone(),
        tab: source.tab.clone(),
        at: ctx.stamp.at,
    };
    for snapshot in snapshots {
        next.check_nesting(&snapshot.id, &snapshot.template)
            .or_else(|e| {
                // A cycle among copies whose ids are not here yet is still a cycle.
                if e.code == code::NESTING {
                    Err(e)
                } else {
                    Ok(())
                }
            })?;
        let deleted = snapshot.status == Some(Status::Deleted);
        if let Some(existing) = next.get_mut(&snapshot.id) {
            let render_rev = existing.render_rev;
            existing.revise(
                Revise {
                    template: Some(super::write::key_template(&snapshot.template)),
                    css: Some(snapshot.css.clone()),
                    raw_css: Some(snapshot.raw_css.clone()),
                    head: Some(snapshot.head.clone()),
                    props: Some(snapshot.props.clone()),
                    slots: Some(snapshot.slots.clone()),
                },
                ctx.stamp,
            );
            existing.description.clone_from(&snapshot.description);
            existing.next_part = existing.next_part.max(max_part_key(&existing.template) + 1);
            existing.source = Some(record.clone());
            if existing.render_rev != render_rev {
                applied.propagate.push(snapshot.id.clone());
            }
            applied.restyle.push(snapshot.id.clone());
            applied.changes.push(changed_record(&snapshot.id));
            continue;
        }
        let name = if deleted {
            snapshot.name.clone()
        } else {
            next.free_name(&snapshot.name, "imported", None)
        };
        let mut def = definition_of(snapshot, &name, record.clone(), ctx.stamp);
        if deleted {
            def.status = Status::Deleted;
            def.deleted = Some(ctx.stamp.clone());
        } else if let Some(place) = mains.get(&snapshot.id) {
            applied.write_mains.push(WriteMain {
                component: snapshot.id.clone(),
                place: place.clone(),
            });
        }
        next.components.push(def);
        applied.changes.push(Change {
            kind: "component.created",
            id: snapshot.id.clone(),
        });
    }
    let texts: Vec<&str> = snapshots.iter().flat_map(Snapshot::texts).collect();
    carry_tokens(tokens, &texts, ctx, applied);
    Ok(())
}

impl Components {
    /// Checks the definition-level rules of a new component before the canvas creates it
    /// (CANVAS-COMP-001, -016): the id, the name, the count.
    pub fn check_new(&self, id: &str, name: &str) -> Result<(), Error> {
        if !crate::tokens::is_id(id) {
            return Err(Error::invalid(format!(
                "{id:?} is not an id: 1 to 64 characters of A-Z a-z 0-9 _ -"
            )));
        }
        if self.get(id).is_some() {
            return Err(Error::new(
                code::DUPLICATE_ID,
                format!("the id {id} is already a component's"),
            ));
        }
        check_name(name)?;
        if let Some(other) = self.active_named(name) {
            return Err(Error::invalid(format!(
                "the component {} is already named {}",
                other.id, other.name
            )));
        }
        if self.active().count() >= MAX_COMPONENTS {
            return Err(too_many());
        }
        Ok(())
    }
}

/// The definitions that use the props this way: kept for the canvas's `createComponent`.
pub fn declared_props(props: Option<&[Prop]>) -> Result<Vec<Prop>, Error> {
    let props = props.unwrap_or_default().to_vec();
    for (i, prop) in props.iter().enumerate() {
        super::model::check_prop(prop)?;
        if props[..i].iter().any(|p| p.name == prop.name) {
            return Err(Error::invalid(format!(
                "the prop {} is declared twice",
                prop.name
            )));
        }
    }
    Ok(props)
}
