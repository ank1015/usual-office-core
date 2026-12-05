//! Local document editing, native files and Word interchange.
mod border;
mod comments;
mod doc;
mod document;
mod error;
mod format;
mod image;
mod ooxml;
mod op;
mod validate;
pub use border::{Border, BorderEdge, BorderLines, BorderStyle};
pub use comments::{Comment, CommentThread};
pub use doc::{
    BandRevision, Doc, DocAfter, DocBlock, DocBody, DocBorder, DocBorderStyle, DocCell,
    DocCellChanges, DocColumns, DocMargins, DocNote, DocObject, DocPage, DocPageChanges, DocPart,
    DocPictureSize, DocPlace, DocRange, DocRow, DocStyle, DocTable, DocTableChanges, DocTableStyle,
    DocxLeftOut, DocxRead, FormatProperty, FormatRevision, LETTER, MarkChanges, Marks, NoteKind,
    NumberingFormat, Paragraph, ParagraphAlign, ParagraphChanges, ParagraphList, RevisionCategory,
    Run, SplitCellIds, Suggestion, TableRevision, TextScript, Toc, TocEntry, doc_from_docx,
    doc_styles,
};
pub use document::Document;
pub use error::Error;
pub use format::{Change, VerticalAlign};
pub use image::ImageFormat;
pub use op::Op;
