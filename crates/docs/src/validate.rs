use crate::Error;

const MAX_ID_LEN: usize = 256;

/// Whether an ID can name a paragraph or document object.
pub fn is_valid_object_id(id: &str) -> bool {
    !id.is_empty() && id.chars().nth(MAX_ID_LEN).is_none()
}

pub(crate) fn check_id(id: &str) -> Result<(), Error> {
    if !is_valid_object_id(id) {
        return Err(Error::InvalidId(id.to_owned()));
    }
    Ok(())
}

pub(crate) fn check_time(at: f64) -> bool {
    usual_base::validate::check_time(at)
}
