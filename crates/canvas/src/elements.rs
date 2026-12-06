//! The canvas's reads of frame elements and HTML (CANVAS-EL-008 to -010, -032, -033,
//! CANVAS-AGENT-009 to -014, -027): the html module's reads, given the frame's revision, the
//! form the stream shows (CANVAS-AGENT-017) and the blocks the canvas composes.

use crate::doc::{self, Meter};
use crate::error::{Error, Result};
use crate::html::{self, NodeId};
use crate::model::{Frame, State};

impl State {
    /// A parse budget for one read; what it parses is added to `parseCount`.
    pub fn meter(&self) -> Meter {
        Meter::new(&self.parsed)
    }

    /// A frame and its parsed document, for a read.
    pub fn read_doc<'a>(
        &'a self,
        frame: &str,
        meter: &mut Meter,
    ) -> Result<(&'a Frame, &'a html::FrameDoc)> {
        let f = self
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        Ok((f, f.doc.get(&mut meter.budget)?))
    }

    /// The document the agent and render forms are built from: the display document while a
    /// stream is open (CANVAS-AGENT-017), else the frame's own.
    pub fn form_doc<'a>(
        &self,
        frame: &str,
        doc: &'a html::FrameDoc,
    ) -> std::borrow::Cow<'a, html::FrameDoc> {
        if self.streams.contains_key(frame) {
            std::borrow::Cow::Owned(doc.display_doc())
        } else {
            std::borrow::Cow::Borrowed(doc)
        }
    }

    /// An element of a frame.
    pub fn element_node<'a>(
        &'a self,
        frame: &str,
        element: &str,
        meter: &mut Meter,
    ) -> Result<(&'a Frame, &'a html::FrameDoc, NodeId)> {
        let (f, d) = self.read_doc(frame, meter)?;
        let node = d
            .node(element)
            .map_err(|_| Error::not_found("element", element))?;
        Ok((f, d, node))
    }

    /// Whether a frame has an element (parsing it if needed).
    pub fn has_element(&self, frame: &str, element: &str) -> bool {
        let mut meter = self.meter();
        self.element_node(frame, element, &mut meter).is_ok()
    }

    /// An element's label (CANVAS-PROTO-011), or `None` when it is not there.
    pub fn element_label(&self, frame: &str, element: &str) -> Option<String> {
        let mut meter = self.meter();
        let (_, d, node) = self.element_node(frame, element, &mut meter).ok()?;
        Some(doc::label(d, node))
    }
}
