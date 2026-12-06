//! What pairing needs: the server's address, the one-time code and, unless the server sits behind a
//! reverse proxy, the SHA-256 fingerprint of its certificate. From the pairing link
//! (`zettel://pair?u=<address>&c=<code>&f=<fingerprint>`, also as QR code) or typed in. A stored
//! pairing is checked with the same rules.

use std::fmt;

use url::Url;

const CODE_ALPHABET: &str = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH: usize = 8;
const FINGERPRINT_LENGTH: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairingTarget {
    pub server: Url,
    pub code: String,
    pub fingerprint: Option<String>,
}

/// Why a pairing's address, code or fingerprint was refused, as German text to show.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InvalidPairing(pub &'static str);

impl fmt::Display for InvalidPairing {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.0)
    }
}

impl std::error::Error for InvalidPairing {}

fn invalid(message: &'static str) -> InvalidPairing {
    InvalidPairing(message)
}

pub fn parse_link(link: &str) -> Result<PairingTarget, InvalidPairing> {
    let not_a_link = || invalid("Das ist kein Kopplungslink von Zettel.");
    let url = Url::parse(link.trim()).map_err(|_| not_a_link())?;
    if url.scheme() != "zettel" || url.host_str() != Some("pair") {
        return Err(not_a_link());
    }
    let param = |name: &str| {
        url.query_pairs()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.into_owned())
    };
    pairing_target(
        &param("u").ok_or_else(not_a_link)?,
        &param("c").ok_or_else(not_a_link)?,
        param("f").as_deref(),
    )
}

/// Checks and normalises what the QR code carried or the user typed.
pub fn pairing_target(
    server: &str,
    code: &str,
    fingerprint: Option<&str>,
) -> Result<PairingTarget, InvalidPairing> {
    Ok(PairingTarget {
        server: server_address(server)?,
        code: normalize_code(code)?,
        fingerprint: fingerprint
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(normalize_fingerprint)
            .transpose()?,
    })
}

/// `https://host[:port]` without a path; a typed address without scheme gets `https://`.
pub fn server_address(input: &str) -> Result<Url, InvalidPairing> {
    let input = input.trim();
    let with_scheme = if input.contains("://") {
        input.to_owned()
    } else {
        format!("https://{input}")
    };
    let url =
        Url::parse(&with_scheme).map_err(|_| invalid("Die Adresse des Servers ist ungültig."))?;
    if url.scheme() != "https" {
        return Err(invalid("Die Adresse muss mit https:// beginnen."));
    }
    if url.host_str().is_none_or(str::is_empty)
        || !matches!(url.path(), "" | "/")
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(invalid(
            "Die Adresse des Servers ist ungültig (nur https://Rechner:Port, ohne Pfad).",
        ));
    }
    Ok(url)
}

/// Upper case, without spaces and dashes, as the server compares it.
fn normalize_code(input: &str) -> Result<String, InvalidPairing> {
    let code: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if code.chars().count() != CODE_LENGTH || !code.chars().all(|c| CODE_ALPHABET.contains(c)) {
        return Err(invalid("Der Code hat acht Zeichen, etwa ABCD-2345."));
    }
    Ok(code)
}

/// 64 lower-case hex digits; colons and spaces as some tools show them are dropped.
pub fn normalize_fingerprint(input: &str) -> Result<String, InvalidPairing> {
    let hex: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != ':')
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if hex.len() != FINGERPRINT_LENGTH || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(invalid("Der Fingerabdruck hat 64 Hex-Zeichen (SHA-256)."));
    }
    Ok(hex)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FINGERPRINT: &str = "7a1dd22a9f30aa76f90dd046d0f08a9c82aae1f5159964980c413643adcaa82e";

    #[test]
    fn reads_the_link_of_the_qr_code() {
        let link =
            format!("zettel://pair?u=https%3A%2F%2F192.168.1.10%3A8420&c=ABCD2345&f={FINGERPRINT}");
        let target = parse_link(&link).unwrap();
        assert_eq!(target.server.as_str(), "https://192.168.1.10:8420/");
        assert_eq!(target.code, "ABCD2345");
        assert_eq!(target.fingerprint.as_deref(), Some(FINGERPRINT));
    }

    #[test]
    fn a_link_without_fingerprint_is_for_a_server_behind_a_proxy() {
        let target =
            parse_link("zettel://pair?u=https%3A%2F%2Fzettel.example.org&c=ABCD2345").unwrap();
        assert_eq!(target.fingerprint, None);
    }

    #[test]
    fn rejects_other_links() {
        for link in [
            "https://example.org/?u=x&c=y",
            "zettel://open?u=https%3A%2F%2Fa&c=ABCD2345",
            "zettel://pair?c=ABCD2345",
            "Hallo",
        ] {
            assert!(parse_link(link).is_err(), "{link}");
        }
    }

    #[test]
    fn typed_input_is_normalised() {
        let target = pairing_target(
            " 192.168.1.10:8420 ",
            "abcd-2345",
            Some(&FINGERPRINT.to_uppercase()),
        )
        .unwrap();
        assert_eq!(target.server.as_str(), "https://192.168.1.10:8420/");
        assert_eq!(target.code, "ABCD2345");
        assert_eq!(target.fingerprint.as_deref(), Some(FINGERPRINT));

        let with_colons: String = FINGERPRINT
            .as_bytes()
            .chunks(2)
            .map(|pair| std::str::from_utf8(pair).unwrap())
            .collect::<Vec<_>>()
            .join(":");
        assert_eq!(normalize_fingerprint(&with_colons).unwrap(), FINGERPRINT);
        assert_eq!(
            pairing_target("https://a.example", "ABCD2345", Some("  "))
                .unwrap()
                .fingerprint,
            None
        );
    }

    #[test]
    fn rejects_plain_http_paths_and_bad_codes() {
        assert!(pairing_target("http://192.168.1.10:8420", "ABCD2345", None).is_err());
        assert!(pairing_target("https://a.example/zettel", "ABCD2345", None).is_err());
        // An address that would show one host and connect to another, or carry credentials.
        for address in [
            "https://zettel.example.org@evil.example",
            "https://user:secret@a.example",
            "https://a.example#x",
        ] {
            assert!(
                pairing_target(address, "ABCD2345", None).is_err(),
                "{address}"
            );
        }
        // 0, 1, I, L and O are not in the alphabet; seven characters are too few.
        for code in ["ABCD234O", "ABCD2341", "ABCD234"] {
            assert!(
                pairing_target("https://a.example", code, None).is_err(),
                "{code}"
            );
        }
        assert!(normalize_fingerprint(&FINGERPRINT[1..]).is_err());
        assert!(normalize_fingerprint(&FINGERPRINT.replace('a', "g")).is_err());
    }
}
