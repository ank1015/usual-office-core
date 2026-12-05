use std::fmt;
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    InvalidFormat(&'static str),
    Bounds(&'static str),
    InvalidFile(String),
    NewerFile {
        version: u32,
    },
    InvalidId(String),
    DuplicateId {
        kind: &'static str,
        id: String,
    },
    UnknownObject {
        kind: &'static str,
        id: String,
    },
    InvalidLink(&'static str),
    InvalidComment(&'static str),
    UnknownParagraph(String),
    InvalidOffset {
        paragraph: String,
        at: u32,
        len: u32,
    },
    UnknownStyle(String),
    InvalidDoc(String),
    InvalidDocx(String),
    InvalidRestore(&'static str),
}
impl Error {
    /// A short name for the kind of error, which does not change between versions.
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidFormat(_) => "invalid_format",
            Self::Bounds(_) => "out_of_bounds",
            Self::InvalidFile(_) => "invalid_file",
            Self::NewerFile { .. } => "newer_file",
            Self::InvalidId(_) => "invalid_id",
            Self::DuplicateId { .. } => "duplicate_id",
            Self::UnknownObject { .. } => "unknown_object",
            Self::InvalidLink(_) => "invalid_link",
            Self::InvalidComment(_) => "invalid_comment",
            Self::UnknownParagraph(_) => "unknown_paragraph",
            Self::InvalidOffset { .. } => "invalid_offset",
            Self::UnknownStyle(_) => "unknown_style",
            Self::InvalidDoc(_) => "invalid_doc",
            Self::InvalidDocx(_) => "invalid_docx",
            Self::InvalidRestore(_) => "invalid_restore",
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownParagraph(id) => {
                write!(f, "no paragraph of the document has the ID {id:?}")
            }
            Self::InvalidOffset { paragraph, at, len } if at > len => write!(
                f,
                "offset {at} is past the end of the paragraph {paragraph:?}, whose text is {len} long"
            ),
            Self::InvalidOffset { paragraph, at, .. } => write!(
                f,
                "offset {at} of the paragraph {paragraph:?} is inside a character (between the two halves of a pair of UTF-16 code units)"
            ),
            Self::UnknownStyle(name) => write!(
                f,
                "a document has no style {name:?}: its styles are Normal, No Spacing, Heading 1 to Heading 9, Title, Subtitle, Quote, Header, Footer, Caption, Footnote Text, Endnote Text and Hyperlink"
            ),
            Self::InvalidDoc(why) => f.write_str(why),
            Self::InvalidDocx(why) => write!(f, "not a Word document (.docx) this opens: {why}"),
            Self::InvalidFormat(why)
            | Self::Bounds(why)
            | Self::InvalidLink(why)
            | Self::InvalidComment(why)
            | Self::InvalidRestore(why) => f.write_str(why),
            Self::InvalidFile(why) => write!(f, "Invalid document file: {why}"),
            Self::NewerFile { version } => {
                write!(f, "Document version {version} is newer than version 1")
            }
            Self::InvalidId(id) => write!(f, "{id:?} is not an ID: one is 1 to 256 characters"),
            Self::DuplicateId { kind, id } => write!(f, "a {kind} has the ID {id:?} already"),
            Self::UnknownObject { kind, id } => write!(f, "no {kind} has the ID {id:?}"),
        }
    }
}
impl std::error::Error for Error {}
