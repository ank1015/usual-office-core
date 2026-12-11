//! Defined names, of the workbook or of one sheet, as Excel's Name Manager keeps them. Expand
//! expressions before dependency indexing so named references use the same evaluator and
//! invalidation as references written in a cell.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use crate::objects::{check_id, check_table_name};
use crate::sheet::Sheet;
use crate::structure::Move;
use crate::{CellRef, Error, FormulaError, MAX_INPUT_LEN, Op, Value, Workbook};

use super::parse::{Kind, ParseScratch, tokenize};
use super::rewrite::translate_wrapping;
use super::structured::{Rename, rewrite_token};
use super::{Expr, Formula, Node, Place, moved_input, name_char};

const MAX_NAME_DEPTH: usize = 64;
const MAX_EXPANDED_NODES: usize = 100_000;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum CalculationMode {
    #[default]
    Automatic,
    AutomaticExceptForDataTables,
    Manual,
}

/// A named expression, with a stable identity and a sheet for unqualified references.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DefinedName {
    pub id: String,
    /// Unique without case in its scope; Excel's rules (a letter or `_` first, then letters,
    /// digits, `_` and `.`, not a cell's address, up to 255 characters).
    pub name: String,
    /// The sheet unqualified references in `refersTo` are on.
    pub sheet: String,
    pub refers_to: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub comment: Option<String>,
    /// Excel's Scope: the sheet (by ID) whose formulas see this name, before a workbook name
    /// of the same name; other sheets reach it as `Sheet!Name`. Without one, the workbook's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub scope: Option<String>,
    /// The cell `refersTo` is written from: Excel's active cell when the name was defined. A
    /// formula using the name reads its relative references (`A1`, not `$A$1`) moved by as much
    /// as the formula's cell is from this one, wrapping round the sheet's edges as Excel's do.
    /// Without one, they are read as written.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub anchor: Option<CellRef>,
}

/// A name's new `refersTo` and new anchor, each where it changes.
pub(crate) type NameChange = (Option<String>, Option<CellRef>);

/// By the name without case, then the scope's sheet ID (empty for the workbook's).
pub(crate) type NameKey = (String, String);
pub(super) type Names = BTreeMap<NameKey, DefinedName>;

pub(crate) fn key_of(definition: &DefinedName) -> NameKey {
    (
        definition.name.to_lowercase(),
        definition.scope.clone().unwrap_or_default(),
    )
}

/// The definition a name written in a formula on `sheet` means: the sheet's own, or the
/// workbook's. With `qualified`, only that sheet's own.
fn lookup<'a>(
    definitions: &'a Names,
    sheets: &[Sheet],
    name: &str,
    sheet: usize,
    qualified: Option<usize>,
) -> Option<(&'a NameKey, &'a DefinedName)> {
    let name = name.to_lowercase();
    let local = |index: usize| {
        let id = sheets.get(index)?.id.clone();
        definitions.get_key_value(&(name.clone(), id))
    };
    match qualified {
        Some(index) => local(index),
        None => local(sheet).or_else(|| definitions.get_key_value(&(name.clone(), String::new()))),
    }
}

/// Cached parsed ASTs for non-anchored defined names, cleared whenever definitions or sheets change.
pub(super) type NameAstCache = usual_base::FxHashMap<NameKey, Formula>;

struct Expansion<'a> {
    sheets: &'a [Sheet],
    /// The cell of the formula being expanded, which relative names are read from.
    at: CellRef,
    definitions: &'a Names,
    cache: Option<&'a mut NameAstCache>,
    used_names: Option<&'a mut Vec<String>>,
    // None marks a definition already being expanded on this path.
    seen: HashMap<&'a NameKey, Option<Node>>,
    nodes: Vec<Expr>,
    costs: Vec<usize>,
}

impl<'a> Expansion<'a> {
    fn nodes(&mut self, nodes: Box<[Expr]>, root: Node, depth: usize, sheet: usize) -> Node {
        if self.nodes.len() + nodes.len() > MAX_EXPANDED_NODES {
            return 0;
        }
        let mut remap = Vec::with_capacity(nodes.len());
        for node in nodes {
            if self.nodes.len() == MAX_EXPANDED_NODES {
                return 0;
            }
            let prior = |node: Node| remap[node];
            let mapped = match node {
                Expr::Unary(op, inner) => Expr::Unary(op, prior(inner)),
                Expr::Binary(op, a, b) => Expr::Binary(op, prior(a), prior(b)),
                Expr::Array(mut rows) => {
                    for node in rows.iter_mut().flatten() {
                        *node = prior(*node);
                    }
                    Expr::Array(rows)
                }
                Expr::Union(mut areas) => {
                    for area in &mut areas {
                        *area = prior(*area);
                    }
                    Expr::Union(areas)
                }
                Expr::Invoke(callee, mut args) => {
                    for node in args.as_mut_slice() {
                        *node = prior(*node);
                    }
                    Expr::Invoke(prior(callee), args)
                }
                Expr::Call(fun, mut args) => {
                    for node in args.as_mut_slice() {
                        *node = prior(*node);
                    }
                    Expr::Call(fun, args)
                }
                Expr::Table(table) if table.implicit => {
                    if let Some(used) = self.used_names.as_deref_mut() {
                        let lower = table.table.to_lowercase();
                        if !used.contains(&lower) {
                            used.push(lower);
                        }
                    }
                    if let Some((key, definition)) = lookup(
                        self.definitions,
                        self.sheets,
                        &table.table,
                        sheet,
                        table.sheet,
                    ) {
                        let node = self.definition(key, definition, depth);
                        remap.push(node);
                        continue;
                    }
                    if table.sheet.is_some() {
                        // `Sheet!Name` names only a sheet's own name, never a table.
                        Expr::Literal(Value::Error(FormulaError::Name))
                    } else {
                        Expr::Table(table)
                    }
                }
                node => node,
            };
            remap.push(self.nodes.len());
            self.costs.push(self.cost(&mapped));
            self.nodes.push(mapped);
        }
        remap[root]
    }

    fn cost(&self, node: &Expr) -> usize {
        let cap = MAX_EXPANDED_NODES + 1;
        let add = |total: usize, &child: &Node| (total + self.costs[child]).min(cap);
        match node {
            Expr::Unary(_, child) => add(1, child),
            Expr::Binary(_, left, right) => add(add(1, left), right),
            Expr::Array(items) => items.iter().flatten().fold(1, add),
            Expr::Invoke(callee, args) => args.as_slice().iter().fold(add(1, callee), add),
            Expr::Call(_, args) => args.as_slice().iter().fold(1, add),
            Expr::Union(args) => args.iter().fold(1, add),
            _ => 1,
        }
    }

    fn definition(&mut self, key: &'a NameKey, definition: &DefinedName, depth: usize) -> Node {
        if let Some(node) = self.seen.get(key) {
            return node.unwrap_or(0);
        }
        if depth >= MAX_NAME_DEPTH {
            return 0;
        }
        let Some(sheet) = self
            .sheets
            .iter()
            .position(|sheet| sheet.id == definition.sheet)
        else {
            return 0;
        };
        self.seen.insert(key, None);
        let formula = match definition.anchor {
            Some(anchor) => {
                let input = translate_wrapping(
                    &definition.refers_to,
                    i64::from(self.at.row) - i64::from(anchor.row),
                    i64::from(self.at.col) - i64::from(anchor.col),
                );
                Formula::parse(&input, sheet, |name| find_sheet(self.sheets, name))
            }
            None => {
                if let Some(cache) = self.cache.as_deref_mut() {
                    cache
                        .entry(key.clone())
                        .or_insert_with(|| {
                            Formula::parse(&definition.refers_to, sheet, |name| {
                                find_sheet(self.sheets, name)
                            })
                        })
                        .clone()
                } else {
                    Formula::parse(&definition.refers_to, sheet, |name| {
                        find_sheet(self.sheets, name)
                    })
                }
            }
        };
        // A named LAMBDA may invoke itself. Reserve a node before walking
        // its body so recursive calls can refer to it without eager expansion.
        let recursive =
            matches!(formula.nodes[formula.root],Expr::Call(f,_) if f.name()==Some("LAMBDA"));
        let placeholder = if recursive {
            if self.nodes.len() >= MAX_EXPANDED_NODES {
                return 0;
            }
            let slot = self.nodes.len();
            self.nodes
                .push(Expr::Literal(Value::Error(FormulaError::Reference)));
            self.costs.push(1);
            self.seen.insert(key, Some(slot));
            Some(slot)
        } else {
            None
        };
        let node = self.nodes(formula.nodes, formula.root, depth + 1, sheet);
        if let Some(slot) = placeholder {
            self.nodes[slot] = Expr::NamedLambda(node);
        }
        self.seen.insert(key, Some(node));
        node
    }
}

/// Look up a sheet name without regard to case.
impl Workbook {
    /// The cells a defined name refers to, when it is one rectangle of a sheet
    /// (`=Summary!$B$4:$D$20`): the sheet's index and the range.
    pub(crate) fn name_area(&self, definition: &DefinedName) -> Option<(usize, crate::Range)> {
        let sheet = self.sheet_index(&definition.sheet).ok()?;
        let formula = Formula::try_parse(&definition.refers_to, sheet, |name| {
            find_sheet(&self.sheets, name)
        })?;
        match formula.nodes.get(formula.root)? {
            Expr::Reference(rel) => {
                let area = rel.resolve(Place {
                    sheet,
                    at: CellRef { row: 0, col: 0 },
                });
                Some((
                    area.sheet,
                    crate::Range {
                        start_row: area.first.row,
                        start_col: area.first.col,
                        end_row: area.last.row,
                        end_col: area.last.col,
                    },
                ))
            }
            _ => None,
        }
    }
}

fn find_sheet(sheets: &[Sheet], name: &str) -> Option<usize> {
    sheets
        .iter()
        .position(|sheet| crate::cell::eq_lower(&sheet.name, name))
}

/// A formula in the cell at `place`, its names expanded as they mean there.
pub(super) fn compile(input: &str, place: Place, sheets: &[Sheet], definitions: &Names) -> Formula {
    let mut scratch = ParseScratch::default();
    let mut pool = super::TemplatePool::default();
    let (id, _) = compile_into_pool(
        input,
        place,
        sheets,
        definitions,
        &mut scratch,
        None,
        &mut pool,
    );
    pool.get(id).clone()
}

/// Parses and compiles `input` at `place` directly into `pool`, normalizing relative cell/range
/// references into R1C1 offsets so dragged formulas share a single `Arc<Formula>` template with
/// ZERO heap AST allocation on template cache hit!
pub(super) fn compile_into_pool(
    input: &str,
    place: Place,
    sheets: &[Sheet],
    definitions: &Names,
    scratch: &mut ParseScratch,
    cache: Option<&mut NameAstCache>,
    pool: &mut super::TemplatePool,
) -> (super::TemplateId, Vec<String>) {
    let Place { sheet, at } = place;
    let Some((root, has_sheet_qual)) = Formula::parse_into_scratch(
        input,
        sheet,
        Some(at),
        |name| find_sheet(sheets, name),
        scratch,
    ) else {
        scratch.nodes.clear();
        scratch.nodes.push(Expr::Invalid);
        return (
            pool.intern_from_scratch(&mut scratch.nodes, 0, false),
            Vec::new(),
        );
    };
    let mut has_implicit = false;
    let mut needs_expand = false;
    for node in &scratch.nodes {
        if let Expr::Table(table) = node
            && table.implicit
        {
            has_implicit = true;
            if !definitions.is_empty() || table.sheet.is_some() {
                needs_expand = true;
            }
        }
    }
    if !has_implicit {
        // Hot path (99.9% of formulas): zero-alloc lookup directly from `scratch.nodes`!
        let id = pool.intern_from_scratch(&mut scratch.nodes, root, has_sheet_qual);
        return (id, Vec::new());
    }
    if !needs_expand {
        let mut used = Vec::new();
        for node in &scratch.nodes {
            if let Expr::Table(table) = node
                && table.implicit
            {
                let lower = table.table.to_lowercase();
                if !used.contains(&lower) {
                    used.push(lower);
                }
            }
        }
        let id = pool.intern_from_scratch(&mut scratch.nodes, root, has_sheet_qual);
        return (id, used);
    }
    let parsed_nodes = scratch
        .nodes
        .drain(..)
        .collect::<Vec<_>>()
        .into_boxed_slice();
    let mut used = Vec::new();
    let mut expansion = Expansion {
        sheets,
        at,
        definitions,
        cache,
        used_names: Some(&mut used),
        seen: HashMap::new(),
        nodes: vec![Expr::Literal(Value::Error(FormulaError::Reference))],
        costs: vec![1],
    };
    let expanded_root = expansion.nodes(parsed_nodes, root, 0, sheet);
    // Indexed nodes can be shared by many references. Bound the actual evaluation
    // work as well, even when the same name appears twice in each nested definition.
    if expansion.costs[expanded_root] > MAX_EXPANDED_NODES {
        let mut err_nodes = vec![expansion.nodes.swap_remove(0)];
        let id = pool.intern_from_scratch(&mut err_nodes, 0, has_sheet_qual);
        return (id, used);
    }
    let id = pool.intern_from_scratch(&mut expansion.nodes, expanded_root, has_sheet_qual);
    (id, used)
}

/// Excel's rules for a defined name: a table's, or a backslash then letters, digits, `_` and
/// `.` (which no address or boolean looks like).
fn check_name(name: &str) -> Result<(), Error> {
    if let Some(rest) = name.strip_prefix('\\') {
        if name.chars().count() > 255 {
            return Err(Error::InvalidDefinedName(
                "it is longer than 255 characters",
            ));
        }
        if rest.is_empty() || !rest.chars().all(|c| name_char(c) || c == '.') {
            return Err(Error::InvalidDefinedName(
                "after its backslash, it has a character other than letters, digits, _ and .",
            ));
        }
        return Ok(());
    }
    match check_table_name(name) {
        Err(Error::InvalidTableName { reason, .. }) => Err(Error::InvalidDefinedName(reason)),
        _ => Ok(()),
    }
}

fn checked_length(input: &str) -> Result<(), Error> {
    let len = input.chars().count();
    if len > MAX_INPUT_LEN {
        return Err(Error::InputTooLong { len });
    }
    Ok(())
}

/// A name renamed in `input`: written alone when `bare`, and written `Sheet!Name` when
/// `qualifier` is that sheet's name (without case).
fn rename_tokens(
    input: &str,
    old: &str,
    new: &str,
    bare: bool,
    qualifier: Option<&str>,
) -> Option<String> {
    let tokens = tokenize(input)?;
    let mut rewritten = String::new();
    let mut start = 0;
    for (index, token) in tokens.iter().enumerate() {
        let follows_qualifier = index
            .checked_sub(1)
            .is_some_and(|prior| tokens[prior].kind == Kind::Bang);
        let followed_by_syntax = tokens
            .get(index + 1)
            .is_some_and(|next| matches!(next.kind, Kind::Open | Kind::Bang | Kind::Colon));
        let wanted = if follows_qualifier {
            qualifier.is_some_and(|wanted| {
                index.checked_sub(2).is_some_and(|at| {
                    let sheet = &tokens[at];
                    let text = &input[sheet.span.clone()];
                    let name = if sheet.kind == Kind::QuotedSheet {
                        text[1..text.len() - 1].replace("''", "'")
                    } else {
                        text.to_owned()
                    };
                    matches!(sheet.kind, Kind::SheetName | Kind::QuotedSheet)
                        && name.to_lowercase() == wanted
                })
            })
        } else {
            bare
        };
        if token.kind == Kind::Word
            && wanted
            && !followed_by_syntax
            && input[token.span.clone()].to_lowercase() == old
        {
            rewritten.push_str(&input[start..token.span.start]);
            rewritten.push_str(new);
            start = token.span.end;
        }
    }
    if start == 0 {
        return None;
    }
    rewritten.push_str(&input[start..]);
    Some(rewritten)
}

impl Workbook {
    /// All named expressions in the workbook, ordered by case-insensitive name.
    pub fn defined_names(&self) -> Vec<DefinedName> {
        self.formulas.names.values().cloned().collect()
    }

    /// When formula caches are automatically refreshed.
    pub fn calculation_mode(&self) -> CalculationMode {
        self.formulas.mode
    }

    /// What `input` (a formula, `=...`) gives in the cell `at` of `sheet`, without putting it
    /// there: its values row by row, one for a single value. Excel's Function Arguments shows
    /// each argument's value and the function's result so.
    ///
    /// # Errors
    ///
    /// When the sheet does not exist or the cell is outside it.
    pub fn evaluate_formula(
        &self,
        sheet: &str,
        at: CellRef,
        input: &str,
    ) -> Result<Vec<Value>, Error> {
        let index = self.sheet_index(sheet)?;
        CellRef::new(at.row, at.col)?;
        Ok(super::evaluate_values(self, index, at, input))
    }

    fn calculate_and_refresh_imported_cache(&mut self, scope: Option<usize>) {
        self.formulas.calculate(&self.sheets, scope);
        for (index, sheet) in self.sheets.iter_mut().enumerate() {
            if scope.is_none_or(|i| i == index) {
                sheet.cached.retain(|&at, value| {
                    sheet.cells.get_val(at).is_some_and(|val| {
                        let actual = if val.is_formula() {
                            self.formulas
                                .formula_value(super::Place { sheet: index, at })
                        } else {
                            sheet.cells.value_of(val)
                        };
                        actual == *value
                    })
                });
            }
        }
    }

    pub(crate) fn apply_formula_options(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::SetDefinedName { definition } => self.set_defined_name(*definition),
            Op::RemoveDefinedName { id } => self.remove_defined_name(&id),
            Op::SetDataLink { link } => self.set_data_link(*link),
            Op::RemoveDataLink { part, anchor } => {
                self.remove_data_link(crate::LinkPlace { part, anchor });
                Ok(())
            }
            Op::SetCalculationMode { mode } => {
                let calculate = self.formulas.mode == CalculationMode::Manual
                    && mode != CalculationMode::Manual;
                self.formulas.mode = mode;
                if calculate {
                    self.calculate_and_refresh_imported_cache(None);
                }
                Ok(())
            }
            Op::CalculateWorkbook => {
                self.calculate_and_refresh_imported_cache(None);
                Ok(())
            }
            Op::CalculateSheet { sheet } => {
                let index = self.sheet_index(&sheet)?;
                self.calculate_and_refresh_imported_cache(Some(index));
                Ok(())
            }
            op => self.apply_data(op),
        }
    }

    fn set_defined_name(&mut self, mut definition: DefinedName) -> Result<(), Error> {
        check_id(&definition.id)?;
        let sheet = self.sheet_index(&definition.sheet)?;
        if let Some(scope) = &definition.scope {
            self.sheet_index(scope)?;
        }
        if let Some(anchor) = definition.anchor {
            CellRef::new(anchor.row, anchor.col)?;
        }
        check_name(&definition.name)?;
        let key = key_of(&definition);
        if self
            .formulas
            .names
            .get(&key)
            .is_some_and(|other| other.id != definition.id)
            || self
                .sheets
                .iter()
                .flat_map(|sheet| &sheet.objects.tables)
                .any(|table| table.name.to_lowercase() == key.0)
        {
            return Err(Error::DuplicateDefinedName(definition.name));
        }
        if definition
            .comment
            .as_ref()
            .is_some_and(|text| text.chars().count() > 255)
        {
            return Err(Error::InvalidDefinedName(
                "a name's comment can have up to 255 characters",
            ));
        }
        checked_length(&definition.refers_to)?;
        if !definition.refers_to.starts_with('=')
            || Formula::try_parse(&definition.refers_to, sheet, |name| {
                find_sheet(&self.sheets, name)
            })
            .is_none()
        {
            return Err(Error::InvalidDefinedName(
                "a name must refer to a formula starting with =",
            ));
        }
        let previous = self
            .formulas
            .names
            .iter()
            .find(|(_, old)| old.id == definition.id)
            .map(|(key, old)| (key.clone(), old.clone()));
        let mut changed_names = vec![key.0.clone()];
        let mut renamed_places = Vec::new();
        if let Some((old_key, original)) = previous {
            if old_key.0 != key.0 {
                changed_names.push(old_key.0.clone());
            }
            if original.name != definition.name && original.scope == definition.scope {
                let sheet = self.local_sheet_name(definition.scope.as_deref());
                if let Some(rewritten) = rename_tokens(
                    &definition.refers_to,
                    &old_key.0,
                    &definition.name,
                    true,
                    sheet.as_deref(),
                ) {
                    checked_length(&rewritten)?;
                    definition.refers_to = rewritten;
                }
                renamed_places = self.rename_defined_name(&old_key, &definition.name)?;
            }
            self.formulas.names.remove(&old_key);
        }
        self.formulas.names.insert(key, definition);
        self.formulas
            .defined_names_changed(&self.sheets, &changed_names, &renamed_places);
        Ok(())
    }

    /// A duplicated sheet's own names, as Excel copies them: scoped to the copy, with derived
    /// IDs, and unqualified references on the copy.
    pub(crate) fn duplicated_names(
        &self,
        source: &str,
        copy: &str,
    ) -> Result<Vec<DefinedName>, Error> {
        let mut names = Vec::new();
        for definition in self.formulas.names.values() {
            if definition.scope.as_deref() != Some(source) {
                continue;
            }
            let id = crate::objects::derive_id(source, copy, &definition.id);
            check_id(&id)?;
            if self.formulas.names.values().any(|other| other.id == id) {
                return Err(Error::DuplicateId {
                    kind: "defined name",
                    id,
                });
            }
            let sheet = if definition.sheet == source {
                copy.to_owned()
            } else {
                definition.sheet.clone()
            };
            names.push(DefinedName {
                id,
                sheet,
                scope: Some(copy.to_owned()),
                ..definition.clone()
            });
        }
        Ok(names)
    }

    pub(crate) fn add_duplicated_names(&mut self, names: Vec<DefinedName>) {
        for definition in names {
            self.formulas.names.insert(key_of(&definition), definition);
        }
    }

    fn local_sheet_name(&self, scope: Option<&str>) -> Option<String> {
        let scope = scope?;
        self.sheets
            .iter()
            .find(|sheet| sheet.id == scope)
            .map(|sheet| sheet.name.to_lowercase())
    }

    /// Rewrites the formulas that mean the name `old` (by its key) to say `new`: for a
    /// workbook name, those on sheets without a name of their own of that name; for a sheet's
    /// name, those on that sheet, and `Sheet!Name` anywhere.
    fn rename_defined_name(&mut self, old: &NameKey, new: &str) -> Result<Vec<Place>, Error> {
        let (name, scope) = old;
        let qualifier = self.local_sheet_name(Some(scope.as_str()).filter(|s| !s.is_empty()));
        let shadowed: Vec<bool> = self
            .sheets
            .iter()
            .map(|sheet| {
                if scope.is_empty() {
                    self.formulas
                        .names
                        .contains_key(&(name.clone(), sheet.id.clone()))
                } else {
                    sheet.id != *scope
                }
            })
            .collect();
        let rename = |sheet: usize, input: &str| {
            rename_tokens(input, name, new, !shadowed[sheet], qualifier.as_deref())
        };
        let validation = self.validations_after_reference_rewrite(rename)?;
        let rules = self.rule_formulas_rewritten(rename)?;
        let filters = self.filter_formulas_rewritten(rename)?;
        let mut edits = Vec::new();
        for (index, data) in self.sheets.iter().enumerate() {
            for (at, input) in data.cells.formulas_iter() {
                if let Some(next) = rename(index, input) {
                    checked_length(&next)?;
                    edits.push((index, at, next));
                }
            }
        }
        let mut definitions = Vec::new();
        for (key, definition) in &self.formulas.names {
            let context = self
                .sheets
                .iter()
                .position(|sheet| sheet.id == definition.sheet)
                .unwrap_or(0);
            if key != old
                && let Some(next) = rename(context, &definition.refers_to)
            {
                checked_length(&next)?;
                definitions.push((key.clone(), next));
            }
        }
        let mut places = Vec::with_capacity(edits.len());
        for (sheet, at, next) in edits {
            self.sheets[sheet].cells.insert(at, &next);
            places.push(Place { sheet, at });
        }
        for (key, next) in definitions {
            if let Some(definition) = self.formulas.names.get_mut(&key) {
                definition.refers_to = next;
            }
        }
        self.set_rule_formulas(rules);
        self.set_filter_formulas(filters);
        self.restore_moved_validations(validation);
        Ok(places)
    }

    pub(crate) fn follow_table_names(&mut self, change: &Rename) -> bool {
        let mut changed = false;
        for definition in self.formulas.names.values_mut() {
            let input = &mut definition.refers_to;
            let Some(tokens) = tokenize(input) else {
                continue;
            };
            let mut rewritten = String::new();
            let mut start = 0;
            for (index, token) in tokens.iter().enumerate() {
                let bare = token.kind == Kind::Word
                    && !tokens.get(index + 1).is_some_and(|next| {
                        matches!(next.kind, Kind::Open | Kind::Bang | Kind::Colon)
                    })
                    && !index
                        .checked_sub(1)
                        .is_some_and(|prior| tokens[prior].kind == Kind::Bang);
                if (bare || token.kind == Kind::Structured)
                    && let Some(text) = rewrite_token(&input[token.span.clone()], change, || None)
                {
                    rewritten.push_str(&input[start..token.span.start]);
                    rewritten.push_str(&text);
                    start = token.span.end;
                }
            }
            if start != 0 {
                rewritten.push_str(&input[start..]);
                if checked_length(&rewritten).is_ok() {
                    *input = rewritten;
                    changed = true;
                }
            }
        }
        changed
    }

    fn remove_defined_name(&mut self, id: &str) -> Result<(), Error> {
        let Some(key) = self
            .formulas
            .names
            .iter()
            .find(|(_, name)| name.id == id)
            .map(|(key, _)| key.clone())
        else {
            return Err(Error::UnknownObject {
                kind: "defined name",
                id: id.to_owned(),
            });
        };
        let removed_name = key.0.clone();
        self.formulas.names.remove(&key);
        self.formulas
            .defined_names_changed(&self.sheets, &[removed_name], &[]);
        Ok(())
    }

    /// Each name's `refersTo` and anchor after rows or columns of the sheet `id` moved, where
    /// they change. The anchor moves as a cell would, so relative references keep reading the
    /// cells they did.
    pub(crate) fn names_after_move(
        &self,
        id: &str,
        name: &str,
        change: Move,
    ) -> Result<Vec<NameChange>, Error> {
        self.names_after_reference_move(
            id,
            |definition| {
                moved_input(&definition.refers_to, change, |qualified| {
                    qualified.map_or(definition.sheet == id, |s| s == name)
                })
            },
            |at| change.cell(at),
        )
    }

    pub(crate) fn names_after_reference_move(
        &self,
        id: &str,
        rewrite: impl Fn(&DefinedName) -> Option<String>,
        place: impl Fn(CellRef) -> Option<CellRef>,
    ) -> Result<Vec<NameChange>, Error> {
        self.formulas
            .names
            .values()
            .map(|definition| {
                let input = rewrite(definition)
                    .map(|input| checked_length(&input).map(|()| input))
                    .transpose()?;
                let anchor = definition
                    .anchor
                    .filter(|_| definition.sheet == id)
                    .and_then(&place)
                    .filter(|&at| Some(at) != definition.anchor);
                Ok((input, anchor))
            })
            .collect()
    }

    pub(crate) fn names_after_sheet_rename(
        &self,
        old: &str,
        new: &str,
    ) -> Result<Vec<NameChange>, Error> {
        self.formulas
            .names
            .values()
            .map(|definition| {
                let change = renamed_qualifiers(&definition.refers_to, &self.sheets, old, new);
                if let Some(input) = &change {
                    checked_length(input)?;
                }
                Ok((change, None))
            })
            .collect()
    }

    pub(crate) fn update_name_references(&mut self, changes: Vec<NameChange>) {
        for (definition, (input, anchor)) in self.formulas.names.values_mut().zip(changes) {
            if let Some(input) = input {
                definition.refers_to = input;
            }
            if anchor.is_some() {
                definition.anchor = anchor;
            }
        }
    }

    pub(crate) fn update_names_for_removed_sheet(&mut self, id: &str, name: &str) {
        let fallback = self
            .sheets
            .iter()
            .find(|sheet| !sheet.hidden)
            .expect("a workbook has a visible sheet");
        // Excel deletes a sheet's own names with it.
        self.formulas
            .names
            .retain(|_, definition| definition.scope.as_deref() != Some(id));
        for definition in self.formulas.names.values_mut() {
            let local = definition.sheet == id;
            if local {
                definition.sheet.clone_from(&fallback.id);
            }
            if let Some(input) = super::rewrite::removed_sheet(&definition.refers_to, name, local) {
                definition.refers_to = input;
            }
        }
    }
}

pub(crate) fn renamed_qualifiers(
    input: &str,
    sheets: &[Sheet],
    old: &str,
    new: &str,
) -> Option<String> {
    let old = old.to_lowercase();
    let written = if new.chars().all(name_char) {
        new.to_owned()
    } else {
        format!("'{}'", new.replace('\'', "''"))
    };
    let qualifiers = Formula::parse_sheet_qualifiers(input, |name| find_sheet(sheets, name));
    let mut rewritten = String::new();
    let mut start = 0;
    for (span, name) in qualifiers {
        if name == old {
            rewritten.push_str(&input[start..span.start]);
            rewritten.push_str(&written);
            start = span.end;
        }
    }
    if start == 0 {
        return None;
    }
    rewritten.push_str(&input[start..]);
    Some(rewritten)
}
