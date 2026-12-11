//! Folding a main into its definition (CANVAS-COMP-013 steps 1, 2 and 4), and changing an
//! instance's state (CANVAS-COMP-021).

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use super::error::Issue;
use super::markup::Fragment;
use super::merge::strip_ids;
use super::model::{ComponentDef, Revise, attr, derive_props_and_slots};
use super::render::{InstanceState, PartOverride, Renderer};

/// What folding a main gives: the part keys to write on the main's elements, and the change to
/// open as one new revision.
#[derive(Debug, Clone, PartialEq)]
pub struct Folded {
    /// `(element id, key)` for each element of the main that gets a new `data-uo-part`.
    pub keys: Vec<(String, String)>,
    /// The template, props and slots; give it to [`ComponentDef::revise`].
    pub revise: Revise,
    /// The part key counter after the keys handed out.
    pub next_part: u32,
    /// `prop_unbound` for declared props nothing binds any more.
    pub issues: Vec<Issue>,
}

/// Folds a main, read as a fragment whose elements carry their ids as `data-uo-id` (as
/// [`read_fragment`](super::read_fragment) reads it), into `def`: keys every element that has no
/// key or shares one with an earlier element (instances nested in it keep their own elements'
/// keys), takes the template (no main marker, no ids, nested instances in short form), and
/// derives props and slots. Keys come from the component's counter and are never reused.
///
/// spec: the key alignment and binding carry of a rewritten main (step 3) are not done here.
pub fn fold_main(
    renderer: &mut Renderer<'_>,
    fragment: &Fragment,
    root: usize,
    def: &ComponentDef,
) -> Folded {
    let mut copy = Fragment::default();
    let wrapper = copy.element(None, "div", Vec::new());
    let main = copy.copy_from(fragment, root, Some(wrapper));
    copy.set_attr(main, attr::COMPONENT, None);
    copy.set_attr(main, attr::INSTANCE, None);
    // Keys named anywhere in the main are not handed out again.
    let mut next = def.next_part.max(1);
    for el in copy.descendants(main) {
        if let Some(n) = copy
            .attr(el, attr::PART)
            .and_then(|k| k.strip_prefix('k'))
            .and_then(|n| n.parse::<u32>().ok())
        {
            next = next.max(n.saturating_add(1));
        }
    }
    let mut keys = Vec::new();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut stack = vec![main];
    while let Some(el) = stack.pop() {
        let fresh = match copy.attr(el, attr::PART) {
            Some(key) if seen.insert(key.to_owned()) => None,
            _ => {
                let key = format!("k{next}");
                next += 1;
                seen.insert(key.clone());
                Some(key)
            }
        };
        if let Some(key) = fresh {
            copy.set_attr(el, attr::PART, Some(&key));
            if let Some(id) = copy.attr(el, attr::ID) {
                keys.push((id.to_owned(), key));
            }
        }
        // A nested instance's own elements are its component's.
        if el != main && copy.attr(el, attr::INSTANCE).is_some() {
            continue;
        }
        let children = copy.element_children(el);
        stack.extend(children.into_iter().rev());
    }
    let template = strip_ids(&renderer.compact_children(&copy, wrapper, false, 0));
    let parsed = renderer.template(&template);
    let (props, slots, issues) = derive_props_and_slots(&parsed, &def.props);
    Folded {
        keys,
        revise: Revise {
            template: Some(template),
            props: Some(props),
            slots: Some(slots),
            ..Revise::default()
        },
        next_part: next,
        issues: issues.into_iter().map(|i| i.about(&def.id)).collect(),
    }
}

/// Which parts a reset clears: all of the instance's state, or the named parts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(untagged)]
pub enum Reset {
    All(bool),
    Parts(Vec<String>),
}

impl<'de> Deserialize<'de> for Reset {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Reset;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a boolean or array of part keys")
            }
            fn visit_bool<E: serde::de::Error>(self, v: bool) -> std::result::Result<Reset, E> {
                Ok(Reset::All(v))
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(
                self,
                mut seq: A,
            ) -> std::result::Result<Reset, A::Error> {
                let mut out = Vec::with_capacity(seq.size_hint().unwrap_or(0));
                while let Some(item) = seq.next_element()? {
                    out.push(item);
                }
                Ok(Reset::Parts(out))
            }
        }
        d.deserialize_any(V)
    }
}

impl InstanceState {
    /// One `changeInstances` change (CANVAS-COMP-021): `reset` first, then `props` merged
    /// (`''` clears one back to the component's value), then `overrides` merged per part key
    /// over the part's override.
    pub fn change(
        &mut self,
        props: Option<&BTreeMap<String, String>>,
        overrides: Option<&BTreeMap<String, PartOverride>>,
        reset: Option<&Reset>,
    ) {
        match reset {
            Some(Reset::All(true)) => {
                self.props.clear();
                self.parts.clear();
            }
            Some(Reset::Parts(keys)) => {
                for key in keys {
                    self.parts.remove(key);
                }
            }
            Some(Reset::All(false)) | None => {}
        }
        for (name, value) in props.into_iter().flatten() {
            if value.is_empty() {
                self.props.remove(name);
            } else {
                self.props.insert(name.clone(), value.clone());
            }
        }
        for (key, part) in overrides.into_iter().flatten() {
            let into = self.parts.entry(key.clone()).or_default();
            into.attrs
                .extend(part.attrs.iter().map(|(k, v)| (k.clone(), v.clone())));
            into.style
                .extend(part.style.iter().map(|(k, v)| (k.clone(), v.clone())));
            for (field, value) in [
                (&mut into.tag, &part.tag),
                (&mut into.text, &part.text),
                (&mut into.html, &part.html),
                (&mut into.slot, &part.slot),
            ] {
                if value.is_some() {
                    field.clone_from(value);
                }
            }
            if part.hidden.is_some() {
                into.hidden = part.hidden;
            }
            if part.use_.is_some() {
                into.use_.clone_from(&part.use_);
            }
        }
        let parts = std::mem::take(&mut self.parts);
        self.parts = parts.into_iter().filter(|(_, p)| !p.is_empty()).collect();
    }
}
