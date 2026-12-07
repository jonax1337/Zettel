//! Direct filing with ELSTER through ERiC (roadmap Stufe 2).
//!
//! ERiC is not in the repository: the licence allows shipping it inside the
//! installer but no sublicence. Builds without ERiC or without the
//! Hersteller-ID (a build secret) report the feature as unavailable instead of
//! failing. Debug builds always send with the Testmerker, so only a release
//! build can file for real.

mod document;
mod ffi;
pub(crate) mod pending;

use std::ffi::CStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

use crate::core_server::{CoreClient, CoreServer};
use crate::core_upload::{send_file, UploadPurpose, UploadedFile};
use document::{accepted, elster_document, is_digits, transfer_ticket, Submission, TEST_MARKER};
use pending::{Claim, Kept, PendingFiling, Receipt, Sent};

/// The Hersteller-ID of the official builds, from the build environment.
const MANUFACTURER_ID: Option<&str> = option_env!("ERIC_HERSTELLER_ID");
const MANUFACTURER_ID_DIGITS: usize = 5;
/// Overrides the ERiC directory in debug builds and the ERiC tests.
const ERIC_DIR_ENV: &str = "ZETTEL_ERIC_DIR";
/// Where `scripts/prepare-eric.mjs` puts ERiC; debug builds load it from there.
const REPO_ERIC_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../tools/eric");
/// Below the resources of an installed app.
const BUNDLED_ERIC_DIR: &str = "eric";
/// ERiC's privacy information (Anhang 2 of the licence), shipped beside ERiC.
const PRIVACY_NOTICE_FILE: &str = "ERiC-Datenschutzhinweise.pdf";
const LOG_SUBDIR: &str = "eric";
const CONSENT_FILE: &str = "eric-consent.json";
const TEST_TRANSMISSION: bool = cfg!(debug_assertions);
/// Transfer errors after which the data may have reached ELSTER anyway.
const UNCERTAIN_TRANSFER_CODES: [i32; 5] = [
    610_101_200, // ERIC_TRANSFER_COM_ERROR
    610_101_271, // ERIC_TRANSFER_ERR_SEND
    610_101_279, // ERIC_TRANSFER_ERR_NORESPONSE
    610_101_283, // ERIC_TRANSFER_ERR_TIMEOUT
    610_101_291, // ERIC_TRANSFER_ERR_OTHER
];

static ERIC: Mutex<Option<ffi::Eric>> = Mutex::new(None);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EricStatus {
    available: bool,
    /// Why filing through ERiC is not possible in this build or installation.
    problem: Option<String>,
    /// Kennzahl 09 of the UStVA carries it.
    manufacturer_id: Option<String>,
    /// Debug builds only send test cases that ELSTER does not process.
    test_transmission: bool,
    /// When the user acknowledged ERiC's privacy information (Unix seconds).
    consented_at: Option<i64>,
    log_dir: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Consent {
    acknowledged_at: i64,
}

/// Whether a send reached ELSTER, judged by ELSTER's answer and not by ERiC's
/// code: ERiC prints the protocol only after ELSTER accepted the data, so a
/// failed print still means the return was filed.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
enum Delivery {
    Accepted,
    NotAccepted,
    /// The connection broke off; only Mein ELSTER can tell whether it arrived.
    Unknown,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EricResult {
    /// ERiC's return code, 0 for success.
    code: i32,
    /// ERiC's text for a non-zero code.
    message: String,
    /// Plausibility errors and hints as ERiC's XML.
    details: String,
    server_response: Option<String>,
    transfer_ticket: Option<String>,
    /// Only for a send.
    delivery: Option<Delivery>,
    /// A real send ELSTER accepted, to be recorded as a filing.
    pending: Option<PendingFiling>,
    /// Set when ELSTER accepted a real send but the protocol is missing.
    protocol_error: Option<String>,
    /// Set when this computer could not keep the accepted send (`pending` then has no id).
    keep_error: Option<String>,
    test_transmission: bool,
}

/// What a send leaves to be recorded (`EricResult`'s fields of the same names).
#[derive(Default)]
struct Filed {
    pending: Option<PendingFiling>,
    protocol_error: Option<String>,
    keep_error: Option<String>,
}

fn manufacturer_id() -> Option<&'static str> {
    MANUFACTURER_ID.filter(|id| is_digits(id, MANUFACTURER_ID_DIGITS))
}

fn eric_dir(app: &AppHandle) -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        let dir =
            std::env::var_os(ERIC_DIR_ENV).map_or(PathBuf::from(REPO_ERIC_DIR), PathBuf::from);
        return Some(dir);
    }
    app.path()
        .resource_dir()
        .ok()
        .map(|dir| dir.join(BUNDLED_ERIC_DIR))
}

fn privacy_notice(app: &AppHandle) -> Option<PathBuf> {
    eric_dir(app)
        .map(|dir| dir.join(PRIVACY_NOTICE_FILE))
        .filter(|path| path.is_file())
}

fn log_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_log_dir()
        .map_err(|e| e.to_string())?
        .join(LOG_SUBDIR);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Where accepted sends wait to be recorded (`pending.rs`).
pub(crate) fn pending_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join(pending::PENDING_DIR))
}

fn consent_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join(CONSENT_FILE))
}

fn consented_at(app: &AppHandle) -> Option<i64> {
    let text = fs::read_to_string(consent_path(app).ok()?).ok()?;
    serde_json::from_str::<Consent>(&text)
        .ok()
        .map(|c| c.acknowledged_at)
}

fn unavailable_reason(app: &AppHandle) -> Option<String> {
    if manufacturer_id().is_none() {
        return Some(
            "Dieser Build hat keine Hersteller-ID; direkt an ELSTER senden die offiziellen Builds."
                .into(),
        );
    }
    let library_present =
        eric_dir(app).is_some_and(|dir| dir.join(ffi::library_file_name()).is_file());
    if !library_present {
        return Some(
            "ERiC, die Schnittstelle zu ELSTER, ist in dieser Installation nicht enthalten.".into(),
        );
    }
    if privacy_notice(app).is_none() {
        return Some("Die Datenschutzhinweise zu ERiC fehlen in dieser Installation.".into());
    }
    None
}

#[tauri::command]
pub fn eric_status(app: AppHandle) -> EricStatus {
    let problem = unavailable_reason(&app);
    EricStatus {
        available: problem.is_none(),
        problem,
        manufacturer_id: manufacturer_id().map(str::to_string),
        test_transmission: TEST_TRANSMISSION,
        consented_at: consented_at(&app),
        log_dir: log_dir(&app)
            .ok()
            .map(|dir| dir.to_string_lossy().into_owned()),
    }
}

/// Opens ERiC's privacy information, which ships beside ERiC (outside the
/// opener scope of the frontend).
#[tauri::command]
pub fn eric_open_privacy_notice(app: AppHandle) -> Result<(), String> {
    let path = privacy_notice(&app)
        .ok_or("Die Datenschutzhinweise zu ERiC fehlen in dieser Installation.")?;
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Records that the user read ERiC's privacy information; required before the
/// first use (§ 5 of the ERiC licence).
#[tauri::command]
pub fn eric_record_consent(app: AppHandle) -> Result<i64, String> {
    let acknowledged_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_secs() as i64;
    let path = consent_path(&app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string(&Consent { acknowledged_at }).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(acknowledged_at)
}

/// Checks a return with ERiC's plausibility rules; nothing leaves the machine.
#[tauri::command]
pub async fn eric_validate(app: AppHandle, submission: Submission) -> Result<EricResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (document, version) = prepare(&app, &submission)?;
        with_eric(&app, |eric| {
            let outcome = eric.process(&document, &version, None)?;
            Ok(result(eric, outcome, None, Filed::default()))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Sends a return to ELSTER, signed with the user's certificate file. A real send ELSTER accepted is
/// kept on this computer with `record` (what its filing records, built by the webview for the data
/// set `data_set`) and ERiC's transmission protocol, named `<protocol_stem>.pdf`, until the
/// webview has recorded the filing (`pending.rs`). Nothing goes to the documents folder here: the
/// core files the protocol where the data lives, which for a connected app is the server.
#[tauri::command]
pub async fn eric_send(
    app: AppHandle,
    submission: Submission,
    certificate_path: String,
    pin: String,
    protocol_stem: String,
    data_set: String,
    record: Value,
) -> Result<EricResult, String> {
    crate::local_reads::allow_resolve(&app, &[&certificate_path]).await?;
    let pin = Zeroizing::new(pin);
    let sent = Sent {
        data_set,
        record,
        protocol_stem,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let (document, version) = prepare(&app, &submission)?;
        let pin = nul_terminated(&pin);
        let pin = CStr::from_bytes_with_nul(&pin)
            .map_err(|_| "Die PIN enthält ein unzulässiges Zeichen.".to_string())?;
        let pkcs12 = Zeroizing::new(
            fs::read(&certificate_path)
                .map_err(|e| format!("Zertifikatsdatei nicht lesbar: {e}"))?,
        );
        let credentials = ffi::Credentials {
            pkcs12: &pkcs12,
            pin,
        };
        with_eric(&app, |eric| {
            let outcome = eric.process(&document, &version, Some(credentials))?;
            let delivery = delivery_of(&outcome);
            let filed = file_accepted(
                &outcome,
                delivery,
                TEST_TRANSMISSION,
                &Accepted {
                    sent,
                    at: unix_now(),
                    dir: pending_dir(&app),
                },
                || eric.error_text(outcome.code),
            );
            Ok(result(eric, outcome, Some(delivery), filed))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The sends ELSTER accepted whose filing is not recorded yet, of every data set.
#[tauri::command]
pub fn eric_pending_filings(app: AppHandle) -> Result<Kept, String> {
    pending::list(&pending_dir(&app)?)
}

/// Sends the protocol kept for the accepted send `id` to the paired server, where a connected
/// app's core files it; the path the server keeps the copy under. The webview names the send, never
/// a file.
#[tauri::command]
pub async fn eric_upload_protocol<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
    id: String,
) -> Result<UploadedFile, String> {
    let client = server.client(&app).await?;
    upload_protocol(&pending_dir(&app)?, &id, &client).await
}

const NO_PROTOCOL: &str = "Zu dieser Abgabe gibt es kein Übermittlungsprotokoll.";
const OTHER_DATA_SET: &str =
    "Diese Abgabe stammt aus einem anderen Datenbestand; ihr Protokoll geht nicht an diesen Zettel Server.";

/// Sends the protocol of the send `id` to `client`'s server, only when the send was made from that
/// server's data (`server:<address>`, as `dataSetKey` names it): the protocol of a send of another
/// data set (a local one, a server paired before) must not end up in this one.
async fn upload_protocol(
    dir: &Path,
    id: &str,
    client: &CoreClient,
) -> Result<UploadedFile, String> {
    let kept = pending::protocol_of(dir, id)?;
    if kept.data_set != format!("server:{}", client.address()) {
        return Err(OTHER_DATA_SET.to_owned());
    }
    send_file(
        client,
        kept.path.ok_or(NO_PROTOCOL)?,
        UploadPurpose::Protocol,
    )
    .await
}

/// Saves the protocol kept for the send `id` where the user chooses in a dialog Rust opens, so the
/// webview names no file; the path, or `None` when the dialog was closed. For a send of another data
/// set, whose filing the user records there by hand.
#[tauri::command]
pub async fn eric_save_protocol<R: Runtime>(
    window: WebviewWindow<R>,
    id: String,
) -> Result<Option<String>, String> {
    let protocol = pending::protocol_of(&pending_dir(window.app_handle())?, &id)?
        .path
        .ok_or(NO_PROTOCOL)?;
    let name = protocol
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(name)
        .add_filter("PDF", &["pdf"]);
    let chosen = tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file())
        .await
        .map_err(|e| e.to_string())?;
    let Some(target) = chosen else {
        return Ok(None);
    };
    let target = target.into_path().map_err(|e| e.to_string())?;
    fs::copy(&protocol, &target).map_err(|e| e.to_string())?;
    Ok(Some(target.to_string_lossy().into_owned()))
}

/// Claims the accepted send `id` for one round of recording (`pending::claim`).
#[tauri::command]
pub fn eric_claim_filing(app: AppHandle, id: String) -> Result<Claim, String> {
    pending::claim(&pending_dir(&app)?, &id)
}

/// Ends a round that could not record the send `id`.
#[tauri::command]
pub fn eric_release_filing(app: AppHandle, id: String) -> Result<(), String> {
    pending::release(&pending_dir(&app)?, &id)
}

/// Removes the accepted send `id` once its filing is recorded.
#[tauri::command]
pub fn eric_forget_filing(app: AppHandle, id: String) -> Result<(), String> {
    pending::forget(&pending_dir(&app)?, &id)
}

/// Ends ERiC before the app exits, as the ERiC manual asks.
pub fn shutdown() {
    if let Ok(mut eric) = ERIC.lock() {
        if let Some(eric) = eric.take() {
            eric.shutdown();
        }
    }
}

/// Checks that ERiC may be used (also for a local check, since that loads ERiC
/// too) and builds the document.
fn prepare(app: &AppHandle, submission: &Submission) -> Result<(String, String), String> {
    if let Some(problem) = unavailable_reason(app) {
        return Err(problem);
    }
    if consented_at(app).is_none() {
        return Err("Bestätige zuerst die Datenschutzhinweise zu ERiC.".into());
    }
    let id = manufacturer_id().expect("checked by unavailable_reason");
    let test_marker = TEST_TRANSMISSION.then_some(TEST_MARKER);
    let document = elster_document(submission, id, test_marker, env!("CARGO_PKG_VERSION"))?;
    Ok((document, submission.kind.data_type_version()))
}

fn with_eric<T>(
    app: &AppHandle,
    run: impl FnOnce(&ffi::Eric) -> Result<T, String>,
) -> Result<T, String> {
    let mut slot = ERIC
        .lock()
        .map_err(|_| "ERiC ist nach einem Fehler blockiert; starte Zettel neu.".to_string())?;
    if slot.is_none() {
        let dir = eric_dir(app).ok_or("ERiC ist in dieser Installation nicht enthalten.")?;
        *slot = Some(ffi::Eric::load(&dir, &log_dir(app)?)?);
    }
    run(slot.as_ref().expect("loaded above"))
}

/// The PIN as C string in a buffer that is wiped when dropped.
fn nul_terminated(text: &str) -> Zeroizing<Vec<u8>> {
    let mut bytes = Zeroizing::new(Vec::with_capacity(text.len() + 1));
    bytes.extend_from_slice(text.as_bytes());
    bytes.push(0);
    bytes
}

fn delivery_of(outcome: &ffi::Outcome) -> Delivery {
    match outcome.server_response.as_deref() {
        Some(answer) if accepted(answer) => Delivery::Accepted,
        Some(_) => Delivery::NotAccepted,
        None if outcome.code == ffi::ERIC_OK
            || UNCERTAIN_TRANSFER_CODES.contains(&outcome.code) =>
        {
            Delivery::Unknown
        }
        None => Delivery::NotAccepted,
    }
}

/// An accepted send as `eric_send` keeps it: what the webview handed over, when ELSTER accepted it
/// and where it is kept.
struct Accepted {
    sent: Sent,
    at: i64,
    dir: Result<PathBuf, String>,
}

/// What a send leaves to be recorded. Only a real send ELSTER accepted is a filing; it is kept on
/// this computer before the webview hears of it, and when that fails, the dialog holds it while it is
/// open. Never an error: ELSTER has the return either way.
fn file_accepted(
    outcome: &ffi::Outcome,
    delivery: Delivery,
    test_transmission: bool,
    accepted: &Accepted,
    error_text: impl FnOnce() -> String,
) -> Filed {
    let ticket = outcome.server_response.as_deref().and_then(transfer_ticket);
    let (Delivery::Accepted, false, Some(transfer_ticket)) = (delivery, test_transmission, ticket)
    else {
        return Filed::default();
    };
    let receipt = Receipt {
        transfer_ticket,
        accepted_at: accepted.at,
        protocol: outcome.protocol_pdf.as_deref(),
    };
    let protocol_error = receipt.protocol.is_none().then(|| {
        format!(
            "ERiC hat kein Übermittlungsprotokoll erzeugt: {}",
            error_text()
        )
    });
    let kept = accepted
        .dir
        .as_ref()
        .map_err(String::clone)
        .and_then(|dir| pending::keep(dir, &accepted.sent, &receipt));
    match kept {
        Ok(pending) => Filed {
            pending: Some(pending),
            protocol_error,
            keep_error: None,
        },
        Err(e) => Filed {
            pending: Some(PendingFiling::unkept(&accepted.sent, &receipt)),
            protocol_error,
            keep_error: Some(format!(
                "Zettel konnte die Abgabe auf diesem Rechner nicht zwischenspeichern: {e}"
            )),
        },
    }
}

/// Unix seconds; a clock before 1970 does not undo a send ELSTER accepted.
fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or_default()
}

fn result(
    eric: &ffi::Eric,
    outcome: ffi::Outcome,
    delivery: Option<Delivery>,
    filed: Filed,
) -> EricResult {
    let message = if outcome.code == ffi::ERIC_OK {
        String::new()
    } else {
        eric.error_text(outcome.code)
    };
    EricResult {
        code: outcome.code,
        message,
        transfer_ticket: outcome.server_response.as_deref().and_then(transfer_ticket),
        details: outcome.details,
        server_response: outcome.server_response,
        delivery,
        pending: filed.pending,
        protocol_error: filed.protocol_error,
        keep_error: filed.keep_error,
        test_transmission: TEST_TRANSMISSION,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core_server::tests::{client_answering, json_response};
    use crate::testutil::TempDir;

    const UPLOADED: &str =
        r#"{"path":"/srv/cache/uploads/a1/UStVA_Protokoll.pdf","name":"UStVA_Protokoll.pdf"}"#;

    fn kept_for(dir: &Path, data_set: String) -> String {
        let sent = Sent {
            data_set,
            record: serde_json::json!({ "table": "vat" }),
            protocol_stem: "UStVA_Protokoll".to_owned(),
        };
        let receipt = Receipt {
            transfer_ticket: "et9z8y7x".to_owned(),
            accepted_at: 1_796_000_000,
            protocol: Some(b"%PDF-1.7"),
        };
        let kept = serde_json::to_value(pending::keep(dir, &sent, &receipt).unwrap()).unwrap();
        kept["id"].as_str().unwrap().to_owned()
    }

    #[test]
    fn the_protocol_of_a_send_goes_to_the_server_whose_data_it_was_made_from() {
        let dir = TempDir::new("eric-upload-own");
        let (client, received) = client_answering(json_response("201 Created", UPLOADED));
        let id = kept_for(dir.path(), format!("server:{}", client.address()));

        let uploaded =
            tauri::async_runtime::block_on(upload_protocol(dir.path(), &id, &client)).unwrap();

        assert_eq!(
            serde_json::to_value(uploaded).unwrap()["path"],
            "/srv/cache/uploads/a1/UStVA_Protokoll.pdf"
        );
        let request = received.recv().unwrap();
        assert!(
            request.head.starts_with(
                "POST /api/desktop/uploads?purpose=protocol&name=UStVA_Protokoll.pdf HTTP/1.1\r\n"
            ),
            "{}",
            request.head
        );
        assert_eq!(request.raw, b"%PDF-1.7");
    }

    #[test]
    fn the_protocol_of_a_send_of_another_data_set_goes_nowhere() {
        let dir = TempDir::new("eric-upload-other");
        let (client, received) = client_answering(json_response("201 Created", UPLOADED));

        for data_set in [
            "tenant:default".to_owned(),
            "server:https://other.example:8420/".to_owned(),
        ] {
            let id = kept_for(dir.path(), data_set);
            let sent = tauri::async_runtime::block_on(upload_protocol(dir.path(), &id, &client));
            assert_eq!(sent.err().as_deref(), Some(OTHER_DATA_SET));
        }
        assert!(received
            .recv_timeout(std::time::Duration::from_millis(200))
            .is_err());
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        expect_valid: bool,
        submission: Submission,
    }

    /// Runs ERiC's plausibility check over the returns that
    /// `src/lib/elster/eric-cases.test.ts` writes; see docs/elster-eric.md.
    #[test]
    #[ignore = "needs a local ERiC and the Hersteller-ID, see docs/elster-eric.md"]
    fn eric_accepts_the_returns_zettel_builds() {
        let eric_dir = PathBuf::from(
            std::env::var(ERIC_DIR_ENV).expect("ZETTEL_ERIC_DIR names the ERiC folder"),
        );
        let cases_dir = PathBuf::from(
            std::env::var("ZETTEL_ERIC_CASES").expect("ZETTEL_ERIC_CASES names the cases"),
        );
        let id = manufacturer_id().expect("built with ERIC_HERSTELLER_ID");
        let log_dir = std::env::temp_dir().join("zettel-eric-test-log");
        fs::create_dir_all(&log_dir).unwrap();
        let eric = ffi::Eric::load(&eric_dir, &log_dir).unwrap();

        let mut checked = Vec::new();
        let mut failures = Vec::new();
        for entry in fs::read_dir(&cases_dir).unwrap() {
            let path = entry.unwrap().path();
            let case: Case = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
            let document =
                elster_document(&case.submission, id, Some(TEST_MARKER), "test").unwrap();
            let outcome = eric
                .process(&document, &case.submission.kind.data_type_version(), None)
                .unwrap();
            let valid = outcome.code == ffi::ERIC_OK || outcome.code == ERIC_HINTS_ONLY;
            if valid != case.expect_valid {
                failures.push(format!(
                    "{}: ERiC code {} {}",
                    path.display(),
                    outcome.code,
                    outcome.details
                ));
            }
            checked.push(path);
        }
        eric.shutdown();
        assert!(failures.is_empty(), "{}", failures.join("\n\n"));
        assert!(
            checked.len() >= 5,
            "only {} cases in {}",
            checked.len(),
            cases_dir.display()
        );
    }

    const ERIC_HINTS_ONLY: i32 = 610_001_003;
    const ERIC_PRINT_PDFCALLBACK: i32 = 610_501_015;
    const ERIC_GLOBAL_PRUEF_FEHLER: i32 = 610_001_002;

    fn outcome(code: i32, server_response: Option<&str>) -> ffi::Outcome {
        ffi::Outcome {
            code,
            details: String::new(),
            server_response: server_response.map(str::to_string),
            protocol_pdf: None,
        }
    }

    const ACCEPTED: &str = "<Elster><TransferTicket>t1</TransferTicket><RC><Rueckgabe><Code>0</Code><Text>ok</Text></Rueckgabe></RC></Elster>";

    #[test]
    fn a_failed_print_after_acceptance_still_counts_as_filed() {
        assert_eq!(
            delivery_of(&outcome(ERIC_PRINT_PDFCALLBACK, Some(ACCEPTED))),
            Delivery::Accepted
        );
        assert_eq!(
            delivery_of(&outcome(ffi::ERIC_OK, Some(ACCEPTED))),
            Delivery::Accepted
        );
    }

    #[test]
    fn a_broken_connection_leaves_the_delivery_open() {
        for code in UNCERTAIN_TRANSFER_CODES {
            assert_eq!(delivery_of(&outcome(code, None)), Delivery::Unknown);
        }
    }

    #[test]
    fn a_local_error_or_a_rejection_is_not_filed() {
        assert_eq!(
            delivery_of(&outcome(ERIC_GLOBAL_PRUEF_FEHLER, None)),
            Delivery::NotAccepted
        );
        let rejected = "<Elster><TransferTicket>t1</TransferTicket><RC><Rueckgabe><Code>610101292</Code><Text>x</Text></Rueckgabe></RC></Elster>";
        assert_eq!(
            delivery_of(&outcome(610_101_292, Some(rejected))),
            Delivery::NotAccepted
        );
    }

    fn accepted_in(dir: &std::path::Path) -> Accepted {
        Accepted {
            sent: Sent {
                data_set: "sqlite:zettel.db".to_owned(),
                record: serde_json::json!({ "table": "vat" }),
                protocol_stem: "UStVA_2026-11_Protokoll".to_owned(),
            },
            at: 1_796_000_000,
            dir: Ok(dir.to_path_buf()),
        }
    }

    fn printed(mut outcome: ffi::Outcome) -> ffi::Outcome {
        outcome.protocol_pdf = Some(b"%PDF-1.7".to_vec());
        outcome
    }

    fn no_text() -> String {
        unreachable!("only asked for a missing protocol")
    }

    #[test]
    fn a_real_send_elster_accepted_is_kept_with_its_protocol_before_anything_else() {
        let dir = crate::testutil::TempDir::new("eric-file-accepted");

        let filed = file_accepted(
            &printed(outcome(ffi::ERIC_OK, Some(ACCEPTED))),
            Delivery::Accepted,
            false,
            &accepted_in(dir.path()),
            no_text,
        );

        let kept = pending::list(dir.path()).unwrap().filings;
        assert_eq!(filed.pending.as_ref(), kept.first());
        let json = serde_json::to_value(&kept[0]).unwrap();
        assert_eq!(json["transferTicket"], "t1");
        assert_eq!(json["acceptedAt"], 1_796_000_000);
        assert_eq!(json["dataSet"], "sqlite:zettel.db");
        assert!(json["protocolPath"]
            .as_str()
            .unwrap()
            .ends_with("UStVA_2026-11_Protokoll.pdf"));
        assert_eq!(filed.protocol_error, None);
        assert_eq!(filed.keep_error, None);
    }

    #[test]
    fn an_accepted_send_without_protocol_is_kept_and_says_why_the_protocol_is_missing() {
        let dir = crate::testutil::TempDir::new("eric-file-no-protocol");

        let filed = file_accepted(
            &outcome(ERIC_PRINT_PDFCALLBACK, Some(ACCEPTED)),
            Delivery::Accepted,
            false,
            &accepted_in(dir.path()),
            || "Druck fehlgeschlagen".to_owned(),
        );

        assert_eq!(pending::list(dir.path()).unwrap().filings.len(), 1);
        assert_eq!(
            filed.protocol_error.as_deref(),
            Some("ERiC hat kein Übermittlungsprotokoll erzeugt: Druck fehlgeschlagen")
        );
    }

    #[test]
    fn a_test_case_a_rejection_or_an_open_delivery_leaves_nothing_to_record() {
        let dir = crate::testutil::TempDir::new("eric-file-nothing");
        let rejected = "<Elster><TransferTicket>t1</TransferTicket><RC><Rueckgabe><Code>610101292</Code><Text>x</Text></Rueckgabe></RC></Elster>";

        for (outcome, delivery, test_transmission) in [
            (
                printed(outcome(ffi::ERIC_OK, Some(ACCEPTED))),
                Delivery::Accepted,
                true,
            ),
            (
                printed(outcome(610_101_292, Some(rejected))),
                Delivery::NotAccepted,
                false,
            ),
            (
                outcome(UNCERTAIN_TRANSFER_CODES[0], None),
                Delivery::Unknown,
                false,
            ),
        ] {
            let filed = file_accepted(
                &outcome,
                delivery,
                test_transmission,
                &accepted_in(dir.path()),
                no_text,
            );
            assert!(
                filed.pending.is_none()
                    && filed.protocol_error.is_none()
                    && filed.keep_error.is_none()
            );
        }
        assert_eq!(pending::list(dir.path()).unwrap().filings, vec![]);
    }

    #[test]
    fn an_accepted_send_this_computer_cannot_keep_stays_with_the_dialog() {
        let mut accepted = accepted_in(std::path::Path::new("unused"));
        accepted.dir = Err("kein Datenordner".to_owned());

        let filed = file_accepted(
            &printed(outcome(ffi::ERIC_OK, Some(ACCEPTED))),
            Delivery::Accepted,
            false,
            &accepted,
            no_text,
        );

        let json = serde_json::to_value(filed.pending.unwrap()).unwrap();
        assert_eq!(json["id"], serde_json::Value::Null);
        assert_eq!(json["transferTicket"], "t1");
        assert_eq!(
            filed.keep_error.as_deref(),
            Some("Zettel konnte die Abgabe auf diesem Rechner nicht zwischenspeichern: kein Datenordner")
        );
    }

    #[test]
    fn the_pin_goes_to_eric_as_c_string() {
        let pin = nul_terminated("123456");
        assert_eq!(
            CStr::from_bytes_with_nul(&pin).unwrap().to_bytes(),
            b"123456"
        );
        assert!(CStr::from_bytes_with_nul(&nul_terminated("12\u{0}34")).is_err());
    }
}
