//! The commands of the webview for the Zettel Server on this PC (plan 6.7): its setup (name, address, done),
//! a restore from a file, a pairing code for a phone, and the pairing of this app itself. They go through
//! the admin API on `127.0.0.1` (`admin_client.rs`); the admin key stays in Rust. Windows only like the
//! rest of the server setup: other systems answer [platform::UNSUPPORTED].

use std::path::Path;

use rustls::pki_types::pem::PemObject;
use rustls::pki_types::CertificateDer;
use serde::de::Deserializer;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, State};
use url::Url;
use zettel_client::pairing::server_address;
use zettel_client::tls::fingerprint;

use super::admin_client::{LocalServer, LOOPBACK, QUICK, RESTORE};
use super::platform;
use super::supported;
use crate::core_server::{check_pinned, pair_local_app, CoreServer, LocalPairing, PairingChanges};
use crate::local_reads::allow_restore;
use crate::paths::app_data_dir;
use crate::picked_files::PickedFiles;

const SETUP: &str = "/api/setup";
const CODES: &str = "/api/codes";

const RELATIVE_BACKUP: &str =
    "Die Sicherung braucht einen vollständigen Pfad, etwa C:\\Sicherungen\\zettel.zip.";
const NO_CERTIFICATE: &str = "Das Zertifikat des Servers liegt nicht in seinem Datenordner (state/tls/cert.pem). Ohne es lässt sich diese App nicht über 127.0.0.1 koppeln.";

/// What a change of the setup asks for; a field that is left out stays as it is. The address is
/// `Some(None)` for "no address" (the webview sends `null`) and `None` for "unchanged".
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SetupChange {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    address: Option<Option<String>>,
}

/// A field that is there, `null` or not, is `Some`; serde's own `Option` cannot tell `null` from a missing field.
fn present<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

/// The code of the one-time pairing code the server issued; the rest of its answer is the server's address, not ours.
#[derive(Deserialize)]
struct IssuedCode {
    code: String,
}

/// Name, address and state of the server's setup.
#[tauri::command]
pub async fn server_admin_setup(app: AppHandle) -> Result<Value, String> {
    read_setup(&local_server(&app)?).await
}

/// Changes the name or the address of the server; the answer is the setup as it is then.
#[tauri::command]
pub async fn server_admin_change_setup(
    app: AppHandle,
    change: SetupChange,
) -> Result<Value, String> {
    change_setup(&local_server(&app)?, change).await
}

/// Ends the setup: the link of the server's start no longer works.
#[tauri::command]
pub async fn server_admin_finish_setup(app: AppHandle) -> Result<Value, String> {
    finish_setup(&local_server(&app)?).await
}

/// Restores the server's data set from a backup file of this PC (`password` for an encrypted one); the
/// answer is the server's report. The server first keeps what it held as a backup of its own. The app, paired or
/// not, takes only a file the user picked or one inside Zettel's own folders, never a share (`allow_restore`),
/// and sends the server the path it checked.
#[tauri::command]
pub async fn server_admin_restore(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    path: String,
    password: Option<String>,
) -> Result<Value, String> {
    let file = allow_restore(&app, &picked, &path).await?;
    restore(&local_server(&app)?, &file, password).await
}

/// A one-time code for a phone, with the link and the QR code (SVG) the server renders for it.
#[tauri::command]
pub async fn server_admin_phone_code(app: AppHandle) -> Result<Value, String> {
    phone_code(&local_server(&app)?).await
}

/// Pairs this app with the server on this PC, as a device of the role "desktop", over `127.0.0.1`. An
/// existing pairing stays: the answer says `alreadyPaired` for one to this server that it still accepts,
/// and another server's is refused (unpairing is the user's step).
#[tauri::command]
pub async fn server_admin_pair_this_app(
    app: AppHandle,
    server: State<'_, CoreServer>,
    changes: State<'_, PairingChanges>,
    device_name: String,
) -> Result<LocalPairing, String> {
    let local = local_server(&app)?;
    let address = device_address(local.device_port())?;
    pair_local_app(&app, &server, &changes, &address, &device_name, || {
        self_pairing_link(&local)
    })
    .await
}

/// The server this PC was set up with; the first step of every command.
fn local_server(app: &AppHandle) -> Result<LocalServer, String> {
    supported()?;
    LocalServer::locate(&app_data_dir(app)?)
}

pub(super) async fn read_setup(local: &LocalServer) -> Result<Value, String> {
    local.admin()?.get(SETUP, &QUICK).await
}

pub(super) async fn change_setup(
    local: &LocalServer,
    change: SetupChange,
) -> Result<Value, String> {
    let body = serde_json::to_value(change).map_err(|e| e.to_string())?;
    local.admin()?.put(SETUP, body, &QUICK).await
}

pub(super) async fn finish_setup(local: &LocalServer) -> Result<Value, String> {
    local
        .admin()?
        .post("/api/setup/done", json!({}), &QUICK)
        .await
}

pub(super) async fn restore(
    local: &LocalServer,
    path: &Path,
    password: Option<String>,
) -> Result<Value, String> {
    let file = backup_file(path)?;
    local
        .admin()?
        .post(
            "/api/restore",
            json!({ "file": file, "password": password }),
            &RESTORE,
        )
        .await
}

pub(super) async fn phone_code(local: &LocalServer) -> Result<Value, String> {
    local
        .admin()?
        .post(CODES, json!({ "role": "phone" }), &QUICK)
        .await
}

/// The path of a backup file as the server takes it, as it is: `allow_restore` has trimmed and checked it. The
/// server also takes the name of a backup in its own folder; here the file is always a path.
fn backup_file(path: &Path) -> Result<&str, String> {
    path.to_str()
        .filter(|_| path.is_absolute())
        .ok_or_else(|| RELATIVE_BACKUP.to_owned())
}

/// The link that pairs this app with the server on this PC: its address is `127.0.0.1` and the port of the
/// devices, the fingerprint is the one of the certificate in the server's data folder. The pin checks no
/// name, so a new address of the PC in the Wi-Fi leaves the pairing as it is. The certificate is read, and the
/// server asked for it, before the code is issued: a missing or foreign one must not use up a code.
pub(super) async fn self_pairing_link(local: &LocalServer) -> Result<String, String> {
    let fingerprint = certificate_fingerprint(&local.certificate_file())?;
    // A certificate file that is not the one the server shows would fail the pairing, with its code issued.
    check_pinned(&device_address(local.device_port())?, &fingerprint).await?;
    let admin = local.admin()?;
    let issued: IssuedCode = admin
        .post(CODES, json!({ "role": "desktop" }), &QUICK)
        .await?;
    Ok(pairing_link(
        local.device_port(),
        &issued.code,
        &fingerprint,
    ))
}

fn certificate_fingerprint(path: &Path) -> Result<String, String> {
    let pem = platform::read_trusted(path).map_err(|e| {
        if platform::is_untrusted(&e) {
            e.to_string()
        } else {
            NO_CERTIFICATE.to_owned()
        }
    })?;
    let certificate = CertificateDer::from_pem_slice(&pem)
        .map_err(|_| format!("{} enthält kein Zertifikat.", path.display()))?;
    Ok(fingerprint(certificate.as_ref()))
}

/// Where devices reach the server from this PC.
fn device_origin(port: u16) -> String {
    format!("https://{LOOPBACK}:{port}")
}

/// `device_origin` as the pairing stores a server's address.
pub(super) fn device_address(port: u16) -> Result<Url, String> {
    server_address(&device_origin(port)).map_err(|e| e.to_string())
}

/// `zettel://pair?u=…&c=…&f=…`, the link of the QR code that `zettel-server pair` shows.
fn pairing_link(port: u16, code: &str, fingerprint: &str) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("u", &device_origin(port))
        .append_pair("c", code)
        .append_pair("f", fingerprint)
        .finish();
    format!("zettel://pair?{query}")
}

#[cfg(test)]
mod tests {
    use zettel_client::pairing::parse_link;

    use super::super::setup_file::{self, SetupFile};
    use super::*;

    const FINGERPRINT: &str = "7a1dd22a9f30aa76f90dd046d0f08a9c82aae1f5159964980c413643adcaa82e";

    fn change(json: Value) -> SetupChange {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn a_missing_certificate_is_found_before_a_code_is_issued() {
        let app_data = platform::closed_temp_dir("admin-order");
        setup_file::write(
            app_data.path(),
            &SetupFile::new("data".to_owned(), 8420, "Zettel Server"),
        )
        .unwrap();
        let listener = std::net::TcpListener::bind((LOOPBACK, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let state = app_data.path().join("data").join("state");
        std::fs::create_dir_all(&state).unwrap();
        let access = json!({ "port": listener.local_addr().unwrap().port(), "key": "k", "pid": 1 });
        std::fs::write(state.join("admin.json"), access.to_string()).unwrap();
        let local = LocalServer::locate(app_data.path()).unwrap();

        let result = tauri::async_runtime::block_on(self_pairing_link(&local));

        assert_eq!(result.err().as_deref(), Some(NO_CERTIFICATE));
        assert_eq!(
            listener.accept().err().map(|e| e.kind()),
            Some(std::io::ErrorKind::WouldBlock)
        );
    }

    #[test]
    fn a_certificate_file_that_is_not_the_servers_is_found_before_a_code_is_issued() {
        let (device_port, _) = crate::core_server::tests::silent_tls_server();
        let app_data = platform::closed_temp_dir("admin-foreign-cert");
        setup_file::write(
            app_data.path(),
            &SetupFile::new("data".to_owned(), device_port, "Zettel Server"),
        )
        .unwrap();
        let admin = std::net::TcpListener::bind((LOOPBACK, 0)).unwrap();
        admin.set_nonblocking(true).unwrap();
        let state = app_data.path().join("data").join("state");
        std::fs::create_dir_all(state.join("tls")).unwrap();
        let access = json!({ "port": admin.local_addr().unwrap().port(), "key": "k", "pid": 1 });
        std::fs::write(state.join("admin.json"), access.to_string()).unwrap();
        let foreign = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
        std::fs::write(state.join("tls").join("cert.pem"), foreign.cert.pem()).unwrap();
        let local = LocalServer::locate(app_data.path()).unwrap();

        let result = tauri::async_runtime::block_on(self_pairing_link(&local));

        assert!(
            result
                .as_deref()
                .unwrap_err()
                .contains("passt nicht zum Fingerabdruck"),
            "{result:?}"
        );
        assert_eq!(
            admin.accept().err().map(|e| e.kind()),
            Some(std::io::ErrorKind::WouldBlock),
            "a code was asked for"
        );
    }

    #[test]
    fn the_link_is_one_the_pairing_reads_back() {
        let link = pairing_link(8420, "ABCD-2345", FINGERPRINT);

        let target = parse_link(&link).unwrap();

        assert_eq!(target.server.as_str(), "https://127.0.0.1:8420/");
        assert_eq!(target.code, "ABCD2345");
        assert_eq!(target.fingerprint.as_deref(), Some(FINGERPRINT));
    }

    #[test]
    fn the_fingerprint_is_the_one_of_the_certificate_in_the_pem_file() {
        let certified = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
        let folder = platform::closed_temp_dir("admin-cert");
        let path = folder.path().join("cert.pem");
        std::fs::write(&path, certified.cert.pem()).unwrap();

        let found = certificate_fingerprint(&path).unwrap();

        assert_eq!(found, fingerprint(certified.cert.der().as_ref()));
    }

    #[test]
    fn a_missing_or_foreign_certificate_file_is_reported() {
        let folder = platform::closed_temp_dir("admin-no-cert");
        let text = folder.path().join("cert.pem");
        std::fs::write(&text, "not a certificate").unwrap();

        assert_eq!(
            certificate_fingerprint(&folder.path().join("none.pem"))
                .err()
                .as_deref(),
            Some(NO_CERTIFICATE)
        );
        assert!(certificate_fingerprint(&text)
            .unwrap_err()
            .ends_with("enthält kein Zertifikat."));
    }

    /// An elevated process can give a file to another owner: run by windows-setup.yml.
    #[cfg(windows)]
    #[test]
    #[ignore = "gives a file to another owner, which needs an elevated process; run by windows-setup.yml"]
    fn a_certificate_file_of_another_owner_is_refused() {
        let certified = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
        let folder = platform::closed_temp_dir("admin-cert-owner");
        let path = folder.path().join("cert.pem");
        std::fs::write(&path, certified.cert.pem()).unwrap();
        assert!(
            certificate_fingerprint(&path).is_ok(),
            "control: the file is the user's"
        );

        platform::set_owner(&path, "S-1-1-0").unwrap();
        let error = certificate_fingerprint(&path).unwrap_err();

        assert!(error.contains("gehört einem anderen Benutzer"), "{error}");
    }

    #[test]
    fn a_backup_is_named_by_its_full_path() {
        let absolute = std::env::temp_dir().join("zettel.zip");
        let absolute = absolute.to_str().unwrap();

        assert_eq!(backup_file(Path::new(absolute)), Ok(absolute));
        // Not trimmed here: what was checked is what is sent.
        for relative in ["zettel.zip", "Backups/zettel.zip", "", "  "] {
            assert_eq!(
                backup_file(Path::new(relative)),
                Err(RELATIVE_BACKUP.to_owned()),
                "{relative}"
            );
        }
    }

    #[test]
    fn a_change_tells_an_address_to_clear_from_one_left_alone() {
        let to_clear = change(json!({ "address": null }));
        let to_set = change(json!({ "name": "Büro", "address": "https://zettel.example.org" }));
        let left = change(json!({ "name": "Büro" }));

        assert_eq!(
            serde_json::to_value(to_clear).unwrap(),
            json!({ "address": null })
        );
        assert_eq!(
            serde_json::to_value(to_set).unwrap(),
            json!({ "name": "Büro", "address": "https://zettel.example.org" })
        );
        assert_eq!(
            serde_json::to_value(left).unwrap(),
            json!({ "name": "Büro" })
        );
    }
}
