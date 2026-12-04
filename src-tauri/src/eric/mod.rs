//! Direct filing with ELSTER through ERiC (roadmap Stufe 2).
//!
//! ERiC is not in the repository: the licence allows shipping it inside the
//! installer but no sublicence. Builds without ERiC or without the
//! Hersteller-ID (a build secret) report the feature as unavailable instead of
//! failing. Debug builds always send with the Testmerker, so only a release
//! build can file for real.

mod document;
mod ffi;

use std::ffi::CStr;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

use crate::fs_export::{new_protocol_path, relative_to_root, FilingForm};
use crate::tenants::active_documents_root_for;
use document::{
    accepted, elster_document, is_digits, transfer_ticket, Return, Submission, TEST_MARKER,
};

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
const PROTOCOL_EXTENSION: &str = "pdf";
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
    /// The transmission protocol below the documents root (real sends only).
    protocol_path: Option<String>,
    /// Set when ELSTER accepted a real send but the protocol is missing.
    protocol_error: Option<String>,
    test_transmission: bool,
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
            Ok(result(eric, outcome, None, None, None))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Sends a return to ELSTER, signed with the user's certificate file, and
/// stores ERiC's transmission protocol as `Steuer/<form>/<year>/<stem>.pdf`.
#[tauri::command]
pub async fn eric_send(
    app: AppHandle,
    submission: Submission,
    certificate_path: String,
    pin: String,
    protocol_stem: String,
) -> Result<EricResult, String> {
    let pin = Zeroizing::new(pin);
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
            let (protocol_path, protocol_error) = if delivery == Delivery::Accepted
                && !TEST_TRANSMISSION
            {
                match &outcome.protocol_pdf {
                    Some(pdf) => match store_protocol(&app, submission.kind, &protocol_stem, pdf) {
                        Ok(path) => (Some(path), None),
                        Err(e) => (None, Some(e)),
                    },
                    None => (
                        None,
                        Some(format!(
                            "ERiC hat kein Übermittlungsprotokoll erzeugt: {}",
                            eric.error_text(outcome.code)
                        )),
                    ),
                }
            } else {
                (None, None)
            };
            Ok(result(
                eric,
                outcome,
                Some(delivery),
                protocol_path,
                protocol_error,
            ))
        })
    })
    .await
    .map_err(|e| e.to_string())?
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

fn result(
    eric: &ffi::Eric,
    outcome: ffi::Outcome,
    delivery: Option<Delivery>,
    protocol_path: Option<String>,
    protocol_error: Option<String>,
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
        protocol_path,
        protocol_error,
        test_transmission: TEST_TRANSMISSION,
    }
}

fn store_protocol(app: &AppHandle, kind: Return, stem: &str, pdf: &[u8]) -> Result<String, String> {
    let documents_root = active_documents_root_for(app)?;
    let (form, year) = match kind {
        Return::Ustva { year } => (FilingForm::Ustva, year),
        Return::Ust { year } => (FilingForm::Ust, year),
        Return::Euer { year } => (FilingForm::Euer, year),
        Return::Zm { year } => (FilingForm::Zm, year),
    };
    let path = new_protocol_path(&documents_root, form, year, stem, PROTOCOL_EXTENSION)?;
    fs::write(&path, pdf).map_err(|e| format!("Protokoll nicht gespeichert: {e}"))?;
    relative_to_root(&path, &documents_root)
}

#[cfg(test)]
mod tests {
    use super::*;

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
