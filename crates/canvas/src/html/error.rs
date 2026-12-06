//! Refusals, issues, the limits of CANVAS-EL-035 and CANVAS-AGENT-022, and the parse and write
//! budget of one batch or read.

use serde::{Deserialize, Serialize};

/// A refusal: the spec's code and a message saying what was wrong.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HtmlError {
    pub code: &'static str,
    pub message: String,
    /// Structured details: `items` for `inline_data`, `count` for `text_ambiguous`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
}

impl HtmlError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        HtmlError {
            code,
            message: message.into(),
            details: None,
        }
    }

    /// The spec's code string (`not_found`, `invalid_value`, …).
    pub fn code(&self) -> &'static str {
        self.code
    }

    pub fn message(&self) -> &str {
        &self.message
    }

    #[must_use]
    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new("not_found", message)
    }

    pub fn invalid_value(message: impl Into<String>) -> Self {
        Self::new("invalid_value", message)
    }

    pub fn invalid_structure(message: impl Into<String>) -> Self {
        Self::new("invalid_structure", message)
    }

    pub fn locked(message: impl Into<String>) -> Self {
        Self::new("locked", message)
    }

    pub fn too_large(message: impl Into<String>) -> Self {
        Self::new("too_large", message)
    }
}

impl std::fmt::Display for HtmlError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for HtmlError {}

/// A warning that did not refuse the write (CANVAS-AGENT-024).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub frame: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub element: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub id: Option<String>,
}

impl Issue {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Issue {
            code: code.to_string(),
            message: message.into(),
            frame: None,
            element: None,
            id: None,
        }
    }
}

/// The limits (CANVAS-EL-035, CANVAS-AGENT-022).
pub mod limits {
    /// A frame's source, in UTF-8 bytes.
    pub const SOURCE_BYTES: usize = 3_000_000;
    /// Elements in a frame.
    pub const ELEMENTS: usize = 100_000;
    /// HTML given to one operation, in bytes.
    pub const OP_HTML_BYTES: usize = 3_000_000;
    /// HTML written by one batch, all operations together.
    pub const BATCH_WRITTEN_BYTES: u64 = 16_000_000;
    /// HTML tokenized by one batch or read.
    pub const PARSE_BYTES: u64 = 96_000_000;
    /// Elements listed in one operation.
    pub const LISTED_ELEMENTS: usize = 10_000;
    /// Attribute names, in characters.
    pub const ATTR_NAME_CHARS: usize = 256;
    /// One style value, in characters.
    pub const STYLE_VALUE_CHARS: usize = 10_000;
    /// `data-uo-name`, in characters.
    pub const LAYER_NAME_CHARS: usize = 100;
    /// A hyperlink's `href`, in characters.
    pub const HREF_CHARS: usize = 2_048;
    /// One stream chunk, in bytes.
    pub const STREAM_CHUNK_BYTES: usize = 1_000_000;
    /// `replaceText` `find` and `replace`, in characters.
    pub const REPLACE_TEXT_CHARS: usize = 1_000_000;
    /// A bounded read's `limit`, in characters.
    pub const READ_LIMIT: usize = 30_000;
    pub const READ_LIMIT_DEFAULT: usize = 20_000;
    /// Outline `maxNodes`.
    pub const OUTLINE_MAX_NODES: usize = 2_000;
    pub const OUTLINE_DEFAULT_NODES: usize = 400;
    pub const OUTLINE_MAX_DEPTH: usize = 64;
    /// Search query characters and results.
    pub const SEARCH_QUERY_CHARS: usize = 1_000;
    pub const SEARCH_MAX_RESULTS: usize = 1_000;
    pub const SEARCH_DEFAULT_RESULTS: usize = 100;
    /// `select` `limit`.
    pub const SELECT_LIMIT: usize = 10_000;
    pub const SELECT_DEFAULT_LIMIT: usize = 1_000;
    /// A selector, in characters.
    pub const SELECTOR_CHARS: usize = 1_000;
}

/// What one batch or read may tokenize and write. The caller makes one per batch or read and
/// passes it to every call; `parsed` is what `canvas.parseCount()` adds up.
#[derive(Debug, Clone, Default)]
pub struct Budget {
    /// UTF-8 bytes tokenized so far.
    pub parsed: u64,
    /// UTF-8 bytes written into sources so far.
    pub written: u64,
}

impl Budget {
    pub fn new() -> Self {
        Self::default()
    }

    /// Counts `bytes` about to be tokenized; refuses past the parse limit.
    ///
    /// # Errors
    ///
    /// `too_large` when the batch or read would tokenize more than 96,000,000 bytes.
    pub fn parse(&mut self, bytes: usize) -> Result<(), HtmlError> {
        let total = self.parsed + bytes as u64;
        if total > limits::PARSE_BYTES {
            return Err(HtmlError::too_large(
                "this would parse more than 96,000,000 bytes of HTML in one batch or read; make the change in smaller steps",
            ));
        }
        self.parsed = total;
        Ok(())
    }

    /// Counts `bytes` written into a source; refuses past the batch write limit.
    ///
    /// # Errors
    ///
    /// `too_large` past 16,000,000 bytes in one batch.
    pub fn write(&mut self, bytes: usize) -> Result<(), HtmlError> {
        let total = self.written + bytes as u64;
        if total > limits::BATCH_WRITTEN_BYTES {
            return Err(HtmlError::too_large(
                "this batch would write more than 16,000,000 bytes of HTML; make the change in smaller steps",
            ));
        }
        self.written = total;
        Ok(())
    }
}
