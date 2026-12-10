//! `createComponent` (CANVAS-COMP-016, -017): a component from an element, marked as the main
//! in place, or from HTML, with its main in a new frame. The definition comes from the
//! component module's fold, CSS and inference; the canvas reads and writes the frames.

use serde_json::Value;

use std::sync::Arc;

use crate::apply::Tx;
use crate::change::{Cause, ChangeKind};
use crate::components::{
    self, ComponentDef, ComponentOp, Fragment, MainCss, MainPlace, MainRef, PropKind, TreeChild,
    WriteMain, attr,
};
use crate::design::MainFrame;
use crate::error::{Error, Result};
use crate::html;
use crate::op::Op;
use crate::systems::one_root;
use crate::trees::{ReadTree, component_error, component_issue};
use crate::util::check_id;

fn str_of<'a>(from: &'a Value, name: &str) -> Option<&'a str> {
    from.get(name).and_then(Value::as_str)
}

fn number_of(from: &Value, name: &str) -> Result<Option<f64>> {
    match from.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_f64()
            .filter(|n| n.is_finite())
            .map(Some)
            .ok_or_else(|| Error::invalid(format!("from.{name} is a number"))),
    }
}

/// The `data-<prop>` attributes instances wear for enum props.
fn variant_attrs(def: &ComponentDef) -> Vec<String> {
    def.props
        .iter()
        .filter(|p| p.kind == PropKind::Enum)
        .map(|p| format!("data-{}", p.name))
        .collect()
}

/// What a new main gives the definition.
struct Made {
    def: ComponentDef,
    /// `(element, name, value)` to write on the main in its frame.
    writes: Vec<(String, &'static str, String)>,
    issues: Vec<components::Issue>,
}

/// The CSS a new main is read against: the elements it sits in, the frame's own stylesheets
/// (from an element) and the CSS written for it (from HTML).
struct Css<'a> {
    above: &'a [components::Ancestor],
    page: &'a str,
    own: &'a str,
}

/// Keys, infers and folds a main read as a fragment into `def`, and takes its CSS.
fn make(
    renderer: &mut components::Renderer<'_>,
    mut def: ComponentDef,
    mut fragment: Fragment,
    root: usize,
    infer: bool,
    from: &Css<'_>,
) -> Made {
    let mut writes = Vec::new();
    if infer {
        for i in components::infer_props(&fragment, root) {
            fragment.set_attr(i.node, attr::PROP, Some(&i.value));
            if let Some(element) = i.element {
                writes.push((element, attr::PROP, i.value));
            }
        }
    }
    let folded = components::fold_main(renderer, &fragment, root, &def);
    for (element, key) in &folded.keys {
        writes.push((element.clone(), attr::PART, key.clone()));
    }
    let mut issues = folded.issues;
    def.template = folded.revise.template.unwrap_or_default();
    def.props = folded.revise.props.unwrap_or_default();
    def.slots = folded.revise.slots.unwrap_or_default();
    def.next_part = folded.next_part;
    // The CSS is read against the main as keyed and bound.
    for (element, name, value) in &writes {
        let node = (0..fragment.nodes.len()).find(|&n| {
            fragment.is_element(n) && fragment.attr(n, attr::ID) == Some(element.as_str())
        });
        if let Some(n) = node {
            fragment.set_attr(n, name, Some(value));
        }
    }
    let variants = variant_attrs(&def);
    let css = components::component_css(
        &def.id,
        &MainCss {
            fragment: &fragment,
            root,
            ancestors: from.above,
            variant_attrs: &variants,
        },
        from.page,
        from.own,
    );
    def.css = css.css;
    def.raw_css = css.raw_css;
    issues.extend(css.issues);
    Made {
        def,
        writes,
        issues,
    }
}

/// The first element child of `parent` (the document when `None`) named `tag`.
fn child_named(tree: ReadTree<'_>, parent: Option<&str>, tag: &str) -> Option<String> {
    use components::ElementTree;
    tree.children(parent).into_iter().find_map(|c| match c {
        TreeChild::Element(id) if tree.tag(&id).as_deref() == Some(tag) => Some(id),
        _ => None,
    })
}

impl Tx<'_> {
    /// `createComponent` (CANVAS-COMP-016, -017).
    #[allow(clippy::too_many_lines)] // the checks, then the two sources
    pub(crate) fn create_component(&mut self, op: &ComponentOp) -> Result<()> {
        let ComponentOp::CreateComponent {
            id,
            name,
            description,
            props,
            code,
            from,
            infer_props,
        } = op
        else {
            return Err(Error::invalid("not createComponent"));
        };
        check_id(id)?;
        if self.s.id_in_use(id) || self.s.components.get(id).is_some() {
            return Err(Error::duplicate_id(id));
        }
        components::check_name(name).map_err(|e| component_error(&e))?;
        if let Some(other) = self.s.components.active_named(name) {
            return Err(Error::invalid(format!(
                "the component {} is already named {}",
                other.id, other.name
            )));
        }
        if self.s.components.active().count() >= components::MAX_COMPONENTS {
            return Err(Error::too_large(format!(
                "a tab holds at most {} components",
                components::MAX_COMPONENTS
            )));
        }
        let description = description.clone().unwrap_or_default();
        if description.chars().count() > components::MAX_DESCRIPTION {
            return Err(Error::invalid("a description is at most 1000 characters"));
        }
        for prop in props.iter().flatten() {
            components::check_prop(prop).map_err(|e| component_error(&e))?;
        }
        if let Some(code) = code {
            components::check_code(code).map_err(|e| component_error(&e))?;
        }
        let frame = str_of(from, "frame")
            .ok_or_else(|| Error::invalid("from.frame names the frame"))?
            .to_owned();
        let stamp = self.stamp();
        let mut def = ComponentDef::new(id, name, &stamp);
        def.description = description;
        def.props = props.clone().unwrap_or_default();
        def.code.clone_from(code);
        let infer = *infer_props != Some(false);
        if let Some(markup) = str_of(from, "html") {
            let own = str_of(from, "css").unwrap_or("").to_owned();
            let at = MainFrame {
                x: number_of(from, "x")?,
                y: number_of(from, "y")?,
                width: number_of(from, "width")?,
                height: number_of(from, "height")?,
            };
            let page = str_of(from, "page").map(str::to_owned);
            let made = {
                let mut renderer = components::Renderer::new(&self.s.components, &html::HtmlParser);
                let parsed = renderer.template(markup);
                let (fragment, root) = one_root(&parsed);
                let from = Css {
                    above: &[],
                    page: "",
                    own: &own,
                };
                make(&mut renderer, def, fragment, root, infer, &from)
            };
            self.s
                .components
                .check_nesting(id, &made.def.template)
                .map_err(|e| component_error(&e))?;
            for i in &made.issues {
                self.issue(component_issue(i, None));
            }
            Arc::make_mut(&mut self.s.components)
                .components
                .push(made.def);
            self.record(self.change(ChangeKind::ComponentCreated).id(id));
            self.undo(Op::Components(ComponentOp::PutComponent {
                component: id.clone(),
                value: None,
                index: None,
            }));
            return self.write_main_at(
                &WriteMain {
                    component: id.clone(),
                    place: MainPlace { frame, page },
                },
                &at,
            );
        }
        let element = str_of(from, "element")
            .ok_or_else(|| Error::invalid("from names an element, or gives html"))?
            .to_owned();
        let f = self
            .s
            .frame(&frame)
            .ok_or_else(|| Error::not_found("frame", &frame))?;
        if f.locked {
            return Err(crate::error::locked_frame(&frame));
        }
        let made = {
            let mut meter = self.s.meter();
            let (_, d) = self.s.read_doc(&frame, &mut meter)?;
            let tree = ReadTree(d);
            let node = d.node(&element)?;
            let t = d.tree();
            if t.is_html(node, "html") || t.is_html(node, "head") || t.is_html(node, "body") {
                return Err(Error::invalid(
                    "the html, head and body elements cannot be a component",
                ));
            }
            let e = t.el(node);
            if e.attr(attr::COMPONENT).is_some() {
                return Err(Error::invalid("the element is already a main"));
            }
            if e.attr(attr::INSTANCE).is_some() {
                return Err(Error::invalid(
                    "the element is an instance: detach it first",
                ));
            }
            let mut up = t.parent_element(node);
            while let Some(p) = up {
                if t.el(p).attr(attr::INSTANCE).is_some() {
                    return Err(Error::invalid(
                        "the element is inside an instance: edit its main, or detach",
                    ));
                }
                up = t.parent_element(p);
            }
            let above = components::ancestors(&tree, &element);
            let fragment = components::read_fragment(&tree, &element);
            let root = *fragment
                .roots
                .first()
                .ok_or_else(|| Error::not_found("element", &element))?;
            let document = child_named(tree, None, "html");
            let page = document
                .as_deref()
                .map(|h| components::frame_stylesheets(&components::read_fragment(&tree, h)))
                .unwrap_or_default();
            let head = document
                .as_deref()
                .and_then(|h| child_named(tree, Some(h), "head"))
                .map(|h| components::frame_head_tags(&components::read_fragment(&tree, &h)))
                .unwrap_or_default();
            let mut renderer = components::Renderer::new(&self.s.components, &html::HtmlParser);
            let from = Css {
                above: &above,
                page: &page,
                own: "",
            };
            let mut made = make(&mut renderer, def, fragment, root, infer, &from);
            made.def.head = head;
            made
        };
        self.s
            .components
            .check_nesting(id, &made.def.template)
            .map_err(|e| component_error(&e))?;
        for i in &made.issues {
            self.issue(component_issue(i, Some(&frame)));
        }
        let mut def = made.def;
        def.main = Some(MainRef {
            frame: frame.clone(),
            element: element.clone(),
        });
        let components = self.s.components.clone();
        let writes = made.writes;
        self.tree_pass(&frame, None, true, &components, |tree, _, _| {
            use components::ElementTree;
            tree.set_attribute(&element, attr::COMPONENT, Some(id));
            for (el, name, value) in &writes {
                tree.set_attribute(el, name, Some(value));
            }
        })?;
        Arc::make_mut(&mut self.s.components).components.push(def);
        self.record(self.change(ChangeKind::ComponentCreated).id(id));
        self.undo(Op::Components(ComponentOp::PutComponent {
            component: id.clone(),
            value: None,
            index: None,
        }));
        // The main keeps the component's own CSS as source (CANVAS-COMP-014).
        self.follow_components(&[], std::slice::from_ref(id), Cause::Component)
    }
}
