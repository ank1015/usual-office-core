//! A sheet's one stack of floating objects, as Excel keeps it: charts and drawings (shapes,
//! text boxes, pictures and ink) share a single order, bottom to top. Each object's `z` is its
//! place in it; a new object goes on top, and Bring Forward, Send Backward, Bring to Front and
//! Send to Back move an object among all the others, whatever their kinds.
//!
//! Workbooks made before the shared order have every `z` at 0; their stack is then the charts,
//! in the order they were added, under the drawings, in theirs, which is how they were drawn.

use serde::{Deserialize, Serialize};

use crate::{Error, Workbook};

/// The kinds of object in a sheet's stack.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ObjectKind {
    Chart,
    /// A shape, text box, picture or ink stroke.
    Drawing,
}

/// An object in a sheet's stack.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ObjectRef {
    pub kind: ObjectKind,
    pub id: String,
}

/// A `z` the file leaves out: an object of a workbook from before the shared order.
#[allow(clippy::trivially_copy_pass_by_ref)]
pub(crate) fn is_ground(z: &u32) -> bool {
    *z == 0
}

impl Workbook {
    /// The floating objects of a sheet, bottom to top: by `z`, then charts under drawings, each
    /// in its list's order.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn object_order(&self, sheet: &str) -> Result<Vec<ObjectRef>, Error> {
        let index = self.sheet_index(sheet)?;
        Ok(self.stack(index))
    }

    fn stack(&self, index: usize) -> Vec<ObjectRef> {
        let objects = &self.sheets[index].objects;
        let mut all: Vec<(u32, ObjectKind, usize, &str)> = objects
            .charts
            .iter()
            .enumerate()
            .map(|(i, c)| (c.z, ObjectKind::Chart, i, c.id.as_str()))
            .chain(
                objects
                    .insert
                    .drawings
                    .iter()
                    .enumerate()
                    .map(|(i, d)| (d.z, ObjectKind::Drawing, i, d.id.as_str())),
            )
            .collect();
        usual_ooxml::sort::sort_by_key(&mut all, |&(z, kind, i, _)| (z, kind, i));
        all.into_iter()
            .map(|(_, kind, _, id)| ObjectRef {
                kind,
                id: id.to_owned(),
            })
            .collect()
    }

    /// The `z` of an object put on top of the sheet's stack.
    pub(crate) fn top_z(&self, index: usize) -> u32 {
        let objects = &self.sheets[index].objects;
        objects
            .charts
            .iter()
            .map(|c| c.z)
            .chain(objects.insert.drawings.iter().map(|d| d.z))
            .max()
            .map_or(1, |z| z.saturating_add(1))
    }

    /// Moves an object to a zero-based place in its sheet's stack (the last on top). Every
    /// object's `z` becomes its place, counted from 1, and each list is kept in stack order.
    pub(crate) fn reorder_object(
        &mut self,
        sheet: &str,
        object: &ObjectRef,
        to: u32,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let mut stack = self.stack(index);
        let from = stack
            .iter()
            .position(|o| o == object)
            .ok_or_else(|| Error::UnknownObject {
                kind: match object.kind {
                    ObjectKind::Chart => "chart",
                    ObjectKind::Drawing => "drawing",
                },
                id: object.id.clone(),
            })?;
        let to = to as usize;
        if to >= stack.len() {
            return Err(Error::Bounds(
                "an object's place in the stacking order is past the last",
            ));
        }
        let moved = stack.remove(from);
        stack.insert(to, moved);
        self.restack(index, &stack);
        Ok(())
    }

    /// Gives each object its place in `stack` as its `z`, and sorts the lists by it.
    fn restack(&mut self, index: usize, stack: &[ObjectRef]) {
        let objects = &mut self.sheets[index].objects;
        for (z, object) in (1..).zip(stack) {
            match object.kind {
                ObjectKind::Chart => {
                    if let Some(c) = objects.charts.iter_mut().find(|c| c.id == object.id) {
                        c.z = z;
                    }
                }
                ObjectKind::Drawing => {
                    if let Some(d) = objects
                        .insert
                        .drawings
                        .iter_mut()
                        .find(|d| d.id == object.id)
                    {
                        d.z = z;
                    }
                }
            }
        }
        usual_ooxml::sort::sort_by_key(&mut objects.charts, |c| c.z);
        usual_ooxml::sort::sort_by_key(&mut objects.insert.drawings, |d| d.z);
    }

    /// Moves a drawing to the place in the stack of the drawing now `to`th among the sheet's
    /// drawings: `ReorderDrawing`, which counts drawings only.
    pub(crate) fn reorder_drawing(&mut self, sheet: &str, id: &str, to: u32) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let stack = self.stack(index);
        let drawings: Vec<usize> = stack
            .iter()
            .enumerate()
            .filter(|(_, o)| o.kind == ObjectKind::Drawing)
            .map(|(i, _)| i)
            .collect();
        let object = ObjectRef {
            kind: ObjectKind::Drawing,
            id: id.to_owned(),
        };
        if !stack.contains(&object) {
            return Err(super::unknown("drawing", id));
        }
        let Some(&place) = drawings.get(to as usize) else {
            return Err(Error::Bounds(
                "a drawing's place in the stacking order is past the last",
            ));
        };
        #[allow(clippy::cast_possible_truncation)]
        self.reorder_object(sheet, &object, place as u32)
    }
}
