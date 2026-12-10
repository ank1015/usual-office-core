//! `setShapeStyle` (SLIDES-SHAPE-010).

use super::{at_mut, locate};
use crate::Error;
use crate::api::StyleSpec;
use crate::model::Deck;
use crate::pml::ShapeChoice;

pub(crate) fn set_shape_style(
    deck: &mut Deck,
    shapes: &[String],
    style: &StyleSpec,
) -> Result<(), Error> {
    let model = style.to_model()?;
    for id in shapes {
        let loc = locate(deck, id)?;
        match at_mut(deck, &loc) {
            ShapeChoice::Shape(sp) => {
                sp.style = Some(Box::new(model.clone()));
                sp.use_bg_fill = None;
                if let Some(p) = sp.sp_pr.as_deref_mut() {
                    p.fill = None;
                    p.ln = None;
                    p.effects = None;
                }
            }
            ShapeChoice::Connector(c) => {
                c.style = Some(Box::new(model.clone()));
                if let Some(p) = c.sp_pr.as_deref_mut() {
                    p.fill = None;
                    p.ln = None;
                    p.effects = None;
                }
            }
            _ => {
                return Err(Error::invalid(format!(
                    "{id} is not a shape or connector, which have styles"
                )));
            }
        }
    }
    Ok(())
}
