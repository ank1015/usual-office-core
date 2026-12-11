//! Libraries: publications, the links that follow them, and copies between workbooks
//! (CANVAS-COMP-028 to -032).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::model::{CodeLink, ComponentDef, Components, Prop, Slot, Source, Status};
use crate::tokens::{Stamp, TokenKind, Tokens};

/// A component as its library published it (CANVAS-COMP-028).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub name: String,
    pub description: String,
    pub template: String,
    pub css: String,
    pub raw_css: String,
    pub head: Vec<String>,
    pub props: Vec<Prop>,
    pub slots: Vec<Slot>,
    pub code: Option<CodeLink>,
    /// The publication version at which this snapshot last changed.
    pub version: u32,
    /// The components it is built from, with the library tab for ones its tab itself uses from
    /// another library.
    pub nested: Vec<NestedRef>,
    /// In a copy import only: a component it is built from that is deleted at its source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub status: Option<Status>,
}

/// A component a snapshot is built from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct NestedRef {
    pub component: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub library: Option<String>,
}

/// A token as a publication carries it: its values under each theme by theme name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct PublishedToken {
    pub name: String,
    pub kind: TokenKind,
    pub value: String,
    pub themes: BTreeMap<String, String>,
    pub description: String,
}

/// A tab's publication as a library.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct Publication {
    pub version: u32,
    pub published: Stamp,
    pub components: Vec<Snapshot>,
    pub tokens: Vec<PublishedToken>,
    pub assets: Vec<String>,
}

/// Another canvas tab's publication, as `canvas.setLibraries` supplies it. Not stored.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Library {
    pub tab: String,
    pub name: String,
    pub publication: Publication,
}

/// What publishing does to one component.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum LibraryChange {
    New,
    Changed,
    Unchanged,
    Removed,
}

/// One entry of `canvas.publishPreview()`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct PublishEntry {
    pub component: String,
    pub name: String,
    pub change: LibraryChange,
}

/// One entry of `canvas.libraryLinks()`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct LibraryLink {
    pub component: String,
    pub library: String,
    pub version: u32,
}

/// One entry of `canvas.libraryUpdates()`: a link behind its library, or a library that is not
/// supplied any more.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(untagged)]
pub enum LibraryUpdate {
    #[serde(rename_all = "camelCase")]
    Behind {
        component: String,
        name: String,
        library: String,
        from: u32,
        to: u32,
    },
    Missing {
        library: String,
        missing: bool,
    },
}

/// Every `asset:<id>` a text names, in order, each once.
pub fn assets_named(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find("asset:") {
        let after = &rest[at + 6..];
        let end = after
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
            .unwrap_or(after.len());
        let id = &after[..end];
        if (1..=64).contains(&id.len()) && !out.iter().any(|o| o == id) {
            out.push(id.to_owned());
        }
        rest = &after[end..];
    }
    out
}

impl Snapshot {
    /// The snapshot of a definition at a publication version.
    pub fn of(def: &ComponentDef, version: u32, nested: Vec<NestedRef>) -> Self {
        Snapshot {
            id: def.id.clone(),
            name: def.name.clone(),
            description: def.description.clone(),
            template: def.template.clone(),
            css: def.css.clone(),
            raw_css: def.raw_css.clone(),
            head: def.head.clone(),
            props: def.props.clone(),
            slots: def.slots.clone(),
            code: def.code.clone(),
            version,
            nested,
            status: None,
        }
    }

    /// Equal in every field but `version`?
    pub fn same_as(&self, other: &Snapshot) -> bool {
        Snapshot {
            version: 0,
            ..self.clone()
        } == Snapshot {
            version: 0,
            ..other.clone()
        }
    }

    /// The texts it names tokens and assets in.
    pub fn texts(&self) -> Vec<&str> {
        let mut texts = vec![
            self.template.as_str(),
            self.css.as_str(),
            self.raw_css.as_str(),
        ];
        texts.extend(self.head.iter().map(String::as_str));
        texts
    }
}

/// The tokens published snapshots name, alias targets included, with their theme values by
/// theme name (CANVAS-COMP-028).
fn published_tokens(tokens: &Tokens, snapshots: &[Snapshot]) -> Vec<PublishedToken> {
    let texts: Vec<&str> = snapshots.iter().flat_map(Snapshot::texts).collect();
    tokens
        .used_by(&texts)
        .into_iter()
        .map(|t| PublishedToken {
            name: t.name.clone(),
            kind: t.kind,
            value: t.value.clone(),
            themes: t
                .themes
                .iter()
                .filter_map(|(id, v)| tokens.theme(id).map(|th| (th.name.clone(), v.clone())))
                .collect(),
            description: t.description.clone(),
        })
        .collect()
}

impl Components {
    /// What publishing would do (CANVAS-COMP-028): the snapshots to publish, and the change
    /// each makes. `components` names some (with what they are built from); `None` is every
    /// active own component, and then published components the tab no longer offers are
    /// `removed`.
    pub fn publish_plan(
        &self,
        components: Option<&[String]>,
    ) -> (Vec<Snapshot>, Vec<PublishEntry>) {
        let own = |def: &ComponentDef| !def.is_deleted() && !def.is_library();
        let mut chosen: Vec<String> = Vec::new();
        match components {
            None => chosen.extend(self.active().filter(|d| own(d)).map(|d| d.id.clone())),
            Some(names) => {
                for reference in names {
                    if let Some(def) = self.find(reference) {
                        for id in self.closure(&def.id) {
                            if self.get(&id).is_some_and(own) && !chosen.contains(&id) {
                                chosen.push(id);
                            }
                        }
                    }
                }
            }
        }
        // In definition order.
        let chosen: Vec<&ComponentDef> = self
            .components
            .iter()
            .filter(|d| chosen.contains(&d.id))
            .collect();
        let previous = self.publication.as_ref();
        let next_version = previous.map_or(1, |p| p.version + 1);
        let mut snapshots = Vec::new();
        let mut entries = Vec::new();
        for def in chosen {
            let nested = Components::nested_of(def)
                .into_iter()
                .map(|reference| {
                    let nested = self.find(&reference);
                    let library = nested.and_then(|n| match &n.source {
                        Some(Source::Library { tab, .. }) => Some(tab.clone()),
                        _ => None,
                    });
                    NestedRef {
                        component: nested.map_or(reference, |n| n.id.clone()),
                        library,
                    }
                })
                .collect();
            let fresh = Snapshot::of(def, next_version, nested);
            let old = previous.and_then(|p| p.components.iter().find(|s| s.id == def.id));
            let (snapshot, change) = match old {
                None => (fresh, LibraryChange::New),
                Some(old) if old.same_as(&fresh) => (old.clone(), LibraryChange::Unchanged),
                Some(_) => (fresh, LibraryChange::Changed),
            };
            entries.push(PublishEntry {
                component: def.id.clone(),
                name: def.name.clone(),
                change,
            });
            snapshots.push(snapshot);
        }
        if let Some(previous) = previous {
            for old in &previous.components {
                if snapshots.iter().any(|s| s.id == old.id) {
                    continue;
                }
                let gone = components.is_none() || !self.get(&old.id).is_some_and(own);
                if gone {
                    entries.push(PublishEntry {
                        component: old.id.clone(),
                        name: old.name.clone(),
                        change: LibraryChange::Removed,
                    });
                } else {
                    snapshots.push(old.clone());
                }
            }
        }
        (snapshots, entries)
    }

    /// The publication publishing would make, or `None` when nothing would change. A change
    /// of the published tokens alone (a value, a theme value, a rename of a token the
    /// components name) is a change too: the publication goes up a version with the same
    /// snapshots and the tokens as they are now.
    pub fn publish(
        &self,
        tokens: &Tokens,
        components: Option<&[String]>,
        stamp: &Stamp,
    ) -> Option<Publication> {
        let (snapshots, entries) = self.publish_plan(components);
        let published_tokens = published_tokens(tokens, &snapshots);
        let components_changed = entries.iter().any(|e| e.change != LibraryChange::Unchanged);
        let tokens_changed = self
            .publication
            .as_ref()
            .is_some_and(|p| p.tokens != published_tokens);
        if !components_changed && !tokens_changed {
            return None;
        }
        let version = self.publication.as_ref().map_or(1, |p| p.version + 1);
        let texts: Vec<&str> = snapshots.iter().flat_map(Snapshot::texts).collect();
        let mut assets: Vec<String> = Vec::new();
        for text in &texts {
            for id in assets_named(text) {
                if !assets.contains(&id) {
                    assets.push(id);
                }
            }
        }
        Some(Publication {
            version,
            published: stamp.clone(),
            components: snapshots,
            tokens: published_tokens,
            assets,
        })
    }

    /// The tokens a republish of everything published would carry, when they differ from the
    /// publication's (a token the published components name changed since): what the canvas
    /// shows beside `publishPreview` and why `publishLibrary` makes a new version with no
    /// component changed. `None` when nothing is published or the tokens are the same.
    pub fn token_republish(&self, tokens: &Tokens) -> Option<Vec<PublishedToken>> {
        let publication = self.publication.as_ref()?;
        let fresh = published_tokens(tokens, &publication.components);
        (fresh != publication.tokens).then_some(fresh)
    }

    /// `canvas.libraryLinks()`.
    pub fn library_links(&self) -> Vec<LibraryLink> {
        self.components
            .iter()
            .filter_map(|d| match &d.source {
                Some(Source::Library { tab, version, .. }) => Some(LibraryLink {
                    component: d.id.clone(),
                    library: tab.clone(),
                    version: *version,
                }),
                _ => None,
            })
            .collect()
    }

    /// `canvas.libraryUpdates()` against the supplied libraries.
    pub fn library_updates(&self, libraries: &[Library]) -> Vec<LibraryUpdate> {
        let mut out = Vec::new();
        let mut missing: Vec<String> = Vec::new();
        for def in &self.components {
            let Some(Source::Library {
                tab,
                component,
                version,
            }) = &def.source
            else {
                continue;
            };
            if def.is_deleted() {
                continue;
            }
            match libraries.iter().find(|l| l.tab == *tab) {
                None => {
                    if !missing.contains(tab) {
                        missing.push(tab.clone());
                    }
                }
                Some(library) => {
                    if let Some(snapshot) = library
                        .publication
                        .components
                        .iter()
                        .find(|s| s.id == *component)
                        && snapshot.version > *version
                    {
                        out.push(LibraryUpdate::Behind {
                            component: def.id.clone(),
                            name: def.name.clone(),
                            library: tab.clone(),
                            from: *version,
                            to: snapshot.version,
                        });
                    }
                }
            }
        }
        out.extend(missing.into_iter().map(|library| LibraryUpdate::Missing {
            library,
            missing: true,
        }));
        out
    }
}
