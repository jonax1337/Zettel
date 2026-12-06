//! Calling, writing to and driving to a customer, through the phone's own apps. The webview names
//! the action and the value; the link is built here, so it can only ever start one of these three.

use serde::Deserialize;
use tauri::{AppHandle, Runtime};
use tauri_plugin_zettel_device::DeviceExt;
use url::form_urlencoded;

use crate::error::{AppError, ErrorCode};

/// Apple Maps opens its own links; Android hands `geo:` to the map app the user chose.
#[cfg(target_os = "ios")]
const MAP_SEARCH: &str = "https://maps.apple.com/?q=";
#[cfg(not(target_os = "ios"))]
const MAP_SEARCH: &str = "geo:0,0?q=";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Contact {
    Call { phone: String },
    Mail { address: String },
    Route { address: String },
}

impl Contact {
    fn uri(&self) -> Result<String, AppError> {
        match self {
            Self::Call { phone } => {
                let number: String = phone
                    .chars()
                    .filter(|c| c.is_ascii_digit() || *c == '+')
                    .collect();
                if !number.chars().any(|c| c.is_ascii_digit()) {
                    return Err(invalid("Die Telefonnummer ist leer."));
                }
                Ok(format!("tel:{number}"))
            }
            Self::Mail { address } => {
                let address = address.trim();
                if !is_plain_address(address) {
                    return Err(invalid("Die E-Mail-Adresse ist ungültig."));
                }
                Ok(format!("mailto:{address}"))
            }
            Self::Route { address } => {
                let query: String =
                    form_urlencoded::byte_serialize(address.trim().as_bytes()).collect();
                if query.is_empty() {
                    return Err(invalid("Die Adresse ist leer."));
                }
                Ok(format!("{MAP_SEARCH}{query}"))
            }
        }
    }
}

/// One address and nothing a mail app could read as more recipients or headers: no percent escapes,
/// separators or query. Letters of any script pass, so umlaut domains do too.
fn is_plain_address(address: &str) -> bool {
    let Some((local, domain)) = address.split_once('@') else {
        return false;
    };
    let local_ok = !local.is_empty()
        && local
            .chars()
            .all(|c| c.is_alphanumeric() || "._+-'".contains(c));
    let domain_ok = domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && domain
            .chars()
            .all(|c| c.is_alphanumeric() || ".-".contains(c));
    local_ok && domain_ok
}

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidInput, message)
}

#[tauri::command]
pub async fn open_contact<R: Runtime>(app: AppHandle<R>, contact: Contact) -> Result<(), AppError> {
    let uri = contact.uri()?;
    // The phone answers through its main thread; the call blocks until it has.
    tauri::async_runtime::spawn_blocking(move || app.device().open_uri(&uri))
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::Device,
                format!("Das Telefon antwortet nicht: {e}"),
            )
        })?
        .map_err(|e| AppError::new(ErrorCode::Device, e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn uri(contact: Contact) -> Result<String, AppError> {
        contact.uri()
    }

    #[test]
    fn a_call_dials_only_the_digits() {
        assert_eq!(
            uri(Contact::Call {
                phone: "+49 (30) 123-45 67".into()
            })
            .unwrap(),
            "tel:+49301234567"
        );
        assert!(uri(Contact::Call {
            phone: " - ".into()
        })
        .is_err());
    }

    #[test]
    fn a_mail_goes_to_one_plain_address() {
        assert_eq!(
            uri(Contact::Mail {
                address: " info@acme.test ".into()
            })
            .unwrap(),
            "mailto:info@acme.test"
        );
        assert!(uri(Contact::Mail {
            address: "o'brien+zettel@müller-bau.de".into()
        })
        .is_ok());
        for address in [
            "info@acme.test?bcc=x@evil.test",
            "a@b.test,c@d.test",
            "a@b.test%2Cx@evil.test",
            "info@acme.test%3Fbcc=x@evil.test",
            "a@b.test%0Abcc:x@evil.test",
            "a@b@c.test",
            "a<b>@c.test",
            "kein-at",
            "@acme.test",
            "a@localhost",
            "",
        ] {
            assert!(
                uri(Contact::Mail {
                    address: address.into()
                })
                .is_err(),
                "{address}"
            );
        }
    }

    #[test]
    fn a_route_searches_the_address_in_the_map_app() {
        let route = uri(Contact::Route {
            address: "Hauptstraße 12, 10115 Berlin".into(),
        })
        .unwrap();
        assert_eq!(
            route,
            format!("{MAP_SEARCH}Hauptstra%C3%9Fe+12%2C+10115+Berlin")
        );
        assert!(uri(Contact::Route {
            address: "  ".into()
        })
        .is_err());
    }
}
