//! A change as it is made, kept and (later) sent: its operations in an envelope that says who
//! made it, where, and when (`docs/decisions/0009-collaboration.md`).

use serde::{Deserialize, Serialize};

use crate::reverse::joined;
use crate::{Applied, Clock, Error, Op, Workbook};

/// The engine's version, which every envelope it makes carries.
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");

/// One change: operations applied as one, all or none, at the time it was made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Envelope {
    /// Unique to this change (a UUID).
    pub id: String,
    /// The device that made it: unique to the device, kept by it.
    pub device: String,
    /// How many changes the device had made before this one.
    pub count: u64,
    /// When it was made: the time `TODAY`, `NOW` and the random functions see when it is
    /// applied, wherever it is.
    pub time: Clock,
    /// Who made it.
    pub author: Author,
    /// The version of the engine that made it.
    pub engine: String,
    pub ops: Vec<Op>,
    /// Made by undo: the reverse of an earlier change, applied as a change of its own. Said so
    /// that a file's history can mark it; left out of every other change (and of those made
    /// before it was said).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub undo: bool,
}

/// Who made a change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Author {
    /// Unique to them: on a device with no account, the same for every change it makes.
    pub id: String,
    /// As others see it.
    pub name: String,
}

/// A hash of text the same on every machine (FNV-1a, 64 bits).
pub(crate) fn fnv1a(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

/// The longest ID an envelope, its device or its author may have.
const MAX_ID_LEN: usize = 256;

impl Envelope {
    fn check(&self) -> Result<(), Error> {
        let id = |id: &str| !id.is_empty() && id.chars().count() <= MAX_ID_LEN;
        if !id(&self.id) || !id(&self.device) || !id(&self.author.id) {
            return Err(Error::InvalidEnvelope(
                "a change's ID, its device's and its author's are 1 to 256 characters",
            ));
        }
        if !self.time.unix_ms.is_finite() || !self.time.utc_offset_minutes.is_finite() {
            return Err(Error::InvalidEnvelope("a change's time is a finite number"));
        }
        Ok(())
    }
}

impl Workbook {
    /// Applies a change: all its operations or, one refused, none, at the time it was made
    /// (never the time now), and gives back the operations that reverse it and what it
    /// changed. Refused, it changes nothing, the time formulas see included.
    ///
    /// # Errors
    ///
    /// Why the envelope or one of its operations was refused.
    pub fn apply_envelope(&mut self, envelope: Envelope) -> Result<Applied, Error> {
        self.apply_envelope_in_parts(envelope, &mut |_, _| {})
            .map(joined)
    }

    /// Applies a change as [`Workbook::apply_envelope`] does, giving back each of its parts
    /// (see `apply_in_parts`), each shown to `observe` as it leaves the workbook.
    pub(crate) fn apply_envelope_in_parts(
        &mut self,
        envelope: Envelope,
        observe: &mut dyn FnMut(&Workbook, &Applied),
    ) -> Result<Vec<Applied>, Error> {
        envelope.check()?;
        let clock = self.formulas.clock();
        self.formulas.keep_clock(Some(envelope.time));
        // The random functions start from the change itself, as they do on every copy.
        self.formulas.reseed(fnv1a(&envelope.id));
        let applied = self.apply_in_parts(envelope.ops, observe);
        if applied.is_err() {
            self.formulas.keep_clock(clock);
        }
        applied
    }
}
