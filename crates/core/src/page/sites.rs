//! The sites a workbook's pages may reach (decision 0023): host names, or every subdomain of one,
//! public ones only.

use crate::{Error, Workbook};

/// The most sites a workbook allows.
pub const MAX_ALLOWED_DOMAINS: usize = 64;

/// Names of what is on a viewer's own network, not on the internet.
const PRIVATE: &[&str] = &[
    "localhost",
    "local",
    "internal",
    "lan",
    "home.arpa",
    "intranet",
];

/// A site as a workbook keeps it, lowercase: `example.com`, or `*.example.com` for every
/// subdomain of it. Refused: addresses, private names, a bare `*`.
pub(crate) fn checked(domain: &str) -> Result<String, Error> {
    let refused = |why: &'static str| Error::InvalidDomain(domain.to_owned(), why);
    let site = domain.trim().trim_end_matches('.').to_ascii_lowercase();
    let host = site.strip_prefix("*.").unwrap_or(&site);
    let address = |b: u8| b.is_ascii_hexdigit() || matches!(b, b':' | b'[' | b']' | b'.');
    if host.contains(':') && host.bytes().all(address) {
        return Err(refused("an address (IPv6) is not a site's name"));
    }
    if host
        .bytes()
        .any(|b| matches!(b, b':' | b'/' | b'?' | b'#' | b'@' | b'[' | b']'))
    {
        return Err(refused(
            "a site is its name alone, as example.com: without https://, a port or a path",
        ));
    }
    if PRIVATE
        .iter()
        .any(|private| host == *private || host.ends_with(&format!(".{private}")))
    {
        return Err(refused(
            "a site on the viewer's own network may not be reached",
        ));
    }
    let labels: Vec<&str> = host.split('.').collect();
    let label_ok = |label: &&str| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    if host.len() > 253 || labels.len() < 2 || !labels.iter().all(label_ok) {
        return Err(refused(
            "a site is a name such as example.com, or *.example.com for its subdomains",
        ));
    }
    if labels
        .iter()
        .all(|label| label.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(refused("an address (IPv4) is not a site's name"));
    }
    Ok(site)
}

/// Where a site goes in the list: by its name, every subdomain of it after it.
fn order(site: &str) -> (&str, bool) {
    site.strip_prefix("*.")
        .map_or((site, false), |host| (host, true))
}

/// A list a workbook could keep: no more than 64 sites, each as it keeps one, by name, once.
pub(crate) fn is_list(domains: &[String]) -> bool {
    domains.len() <= MAX_ALLOWED_DOMAINS
        && domains
            .iter()
            .all(|domain| checked(domain).is_ok_and(|kept| kept == *domain))
        && domains
            .windows(2)
            .all(|pair| order(&pair[0]) < order(&pair[1]))
}

impl Workbook {
    /// Lets the workbook's pages reach a site; already allowed, nothing changes.
    pub(crate) fn allow_domain(&mut self, domain: &str) -> Result<(), Error> {
        let site = checked(domain)?;
        if self.domains.contains(&site) {
            return Ok(());
        }
        if self.domains.len() >= MAX_ALLOWED_DOMAINS {
            return Err(Error::InvalidDomain(
                site,
                "a workbook allows at most 64 sites",
            ));
        }
        let at = self
            .domains
            .partition_point(|kept| order(kept) < order(&site));
        self.domains.insert(at, site);
        Ok(())
    }

    /// Stops the workbook's pages reaching a site; not allowed, nothing changes.
    pub(crate) fn remove_domain(&mut self, domain: &str) {
        let site = domain.trim().trim_end_matches('.').to_ascii_lowercase();
        self.domains.retain(|kept| *kept != site);
    }

    /// The sites the workbook's pages may reach, by name (`*.example.com` after `example.com`).
    pub fn allowed_domains(&self) -> Vec<String> {
        self.domains.clone()
    }

    /// Makes the list this, as a restore puts it back.
    pub(crate) fn set_domains(&mut self, domains: Vec<String>) {
        self.domains = domains;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_names_are_allowed_and_kept_lowercase() {
        assert_eq!(checked(" CDN.jsdelivr.net. ").unwrap(), "cdn.jsdelivr.net");
        assert_eq!(checked("*.googleapis.com").unwrap(), "*.googleapis.com");
        assert_eq!(checked("api.co-in.example").unwrap(), "api.co-in.example");
    }

    #[test]
    fn addresses_private_names_and_wildcards_are_refused() {
        for refused in [
            "*",
            "*.com",
            "localhost",
            "printer.local",
            "app.localhost",
            "nas.lan",
            "x.internal",
            "router.home.arpa",
            "192.168.1.1",
            "10.0.0.1",
            "[::1]",
            "::1",
            "example",
            "-bad.com",
            "a..b.com",
            "http://example.com",
            "example.com/path",
            "",
        ] {
            assert!(checked(refused).is_err(), "{refused}");
        }
        let why = |domain: &str| match checked(domain) {
            Err(Error::InvalidDomain(_, why)) => why,
            other => panic!("{other:?}"),
        };
        assert!(why("[::1]").contains("IPv6"));
        assert!(why("localhost").contains("own network"));
        assert!(why("fe80::1").contains("IPv6"));
        assert!(why("https://cdn.example.com/npm").contains("without https://"));
        assert!(why("example.com:8080").contains("a port"));
    }

    #[test]
    fn a_list_is_by_name_each_once() {
        let list =
            |sites: &[&str]| is_list(&sites.iter().map(|&s| s.to_owned()).collect::<Vec<_>>());
        assert!(list(&["cdn.jsdelivr.net", "example.com", "*.example.com"]));
        assert!(!list(&["example.com", "cdn.jsdelivr.net"]));
        assert!(!list(&["example.com", "example.com"]));
        assert!(!list(&["Example.com"]));
        assert!(!list(&["localhost"]));
    }
}
