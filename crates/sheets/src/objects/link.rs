//! Links: a whole cell opens a URL, as Sheets' Insert link makes one.

use serde::{Deserialize, Serialize};

use crate::Error;

/// A cell that is a link, as `links(sheet)` lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct CellLink {
    pub row: u32,
    pub col: u32,
    /// What the link opens: a web or mail address as it was given, or `#...` for a place in
    /// this workbook (as Sheets' `#gid=...` links). An address without a scheme, such as
    /// `example.com`, is opened as `https://`.
    pub url: String,
}

/// Excel keeps a hyperlink's address up to this long, so that every link can be saved as one.
pub(crate) const MAX_URL_LEN: usize = 2079;

/// Schemes a link may open. Others (`javascript:`, `data:`, `file:`) could run code or reach
/// the person's files when the link is opened, so they are refused.
const SCHEMES: [&str; 5] = ["http", "https", "mailto", "tel", "ftp"];

pub(crate) fn check_url(url: &str) -> Result<(), Error> {
    if url.trim().is_empty() {
        return Err(Error::InvalidLink("a link's URL is empty"));
    }
    if url.chars().count() > MAX_URL_LEN {
        return Err(Error::InvalidLink(
            "a link's URL is longer than 2079 characters",
        ));
    }
    if url.chars().any(char::is_control) {
        return Err(Error::InvalidLink("a link's URL has a control character"));
    }
    let head = url.split(['/', '?', '#']).next().unwrap_or_default();
    if let Some((scheme, _)) = head.split_once(':')
        && !scheme.is_empty()
        && scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
        // `localhost:8080` and `example.com:443/x` are hosts with ports, not schemes.
        && !head[scheme.len() + 1..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_digit())
        && !SCHEMES.contains(&scheme.to_ascii_lowercase().as_str())
    {
        return Err(Error::InvalidLink(
            "a link opens only http, https, mailto, tel and ftp addresses, or a place in the workbook",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_mail_and_workbook_links_are_taken() {
        for url in [
            "https://example.com/a?b#c",
            "HTTP://EXAMPLE.COM",
            "example.com",
            "localhost:8080/x",
            "mailto:someone@example.com",
            "tel:+1-555-0100",
            "#gid=0",
            "#gid=0&range=A1:B2",
        ] {
            assert_eq!(check_url(url), Ok(()), "{url}");
        }
    }

    #[test]
    fn links_that_could_run_code_are_refused() {
        for url in [
            "",
            "  ",
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            "data:text/html,<b>x</b>",
            "file:///etc/passwd",
            "vbscript:x",
            "https://example.com/\n",
        ] {
            assert!(
                matches!(check_url(url), Err(Error::InvalidLink(_))),
                "{url:?}"
            );
        }
        assert!(check_url(&format!("https://{}", "a".repeat(MAX_URL_LEN))).is_err());
    }
}
