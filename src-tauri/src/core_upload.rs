//! Files of a connected desktop app (plan 5.7). A host command takes a path of the machine it runs
//! on, and the Zettel Server is another machine: so the webview, which has no access to files,
//! hands over the handle of a file the user picked (`picked_files.rs`: the webview never names a path)
//! and this module reads that file and sends the content to the server's upload route
//! (`server/src/desktop-upload.ts`), over the pinned connection of `core_server`. What comes back is
//! the path the server keeps the file under; the core call gets that instead.

use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime, State};
use zettel_core::inbox::RECEIPT_EXTENSIONS;

use crate::core_server::{CoreClient, CoreServer};
use crate::picked_files::{PickedFiles, Taken, UploadedPicks};

/// As the server takes it (`MAX_RECEIPT_BYTES`): larger files are not read.
const MAX_UPLOAD_BYTES: u64 = 25 * 1024 * 1024;
const UPLOAD_ROUTE: &str = "api/desktop/uploads";
const UNEXPECTED: &str = "Der Zettel Server hat unerwartet geantwortet.";
const UNKNOWN_PICK: &str = "Diese Auswahl gibt es nicht mehr; bitte die Datei noch einmal wählen.";

/// What the file is for; the server decides by it what it accepts (`PURPOSES` in `desktop-upload.ts`).
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UploadPurpose {
    /// A receipt, a document to read or to check.
    Document,
    /// The protocol of a filed return.
    Protocol,
    /// A bank statement (CAMT or MT940).
    Statement,
    /// The company logo.
    Logo,
}

impl UploadPurpose {
    fn name(self) -> &'static str {
        match self {
            Self::Document => "document",
            Self::Protocol => "protocol",
            Self::Statement => "statement",
            Self::Logo => "logo",
        }
    }

    /// The extensions of the files the places that pick for this purpose offer.
    fn extensions(self) -> &'static [&'static str] {
        match self {
            Self::Document => &RECEIPT_EXTENSIONS,
            Self::Protocol => &["pdf"],
            Self::Statement => &["xml", "sta", "txt"],
            Self::Logo => &["png", "jpg", "jpeg", "svg"],
        }
    }
}

/// The file on the server: its path there and the name it kept.
#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct UploadedFile {
    path: String,
    name: String,
}

/// A file read for sending: the name the user knows it by, and its content.
#[derive(Debug)]
struct FileToSend {
    name: String,
    content: Vec<u8>,
}

/// Reads the file at `path`, which must be a file of at most `max` bytes; a larger one is not read.
fn read_file_to_send(path: &Path, max: u64) -> Result<FileToSend, String> {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .ok_or_else(|| format!("{} ist keine Datei.", path.display()))?;
    // The real file, so that what is read is what was checked, not a name that points elsewhere.
    let path =
        fs::canonicalize(path).map_err(|e| format!("{name} lässt sich nicht öffnen: {e}"))?;
    let metadata =
        fs::metadata(&path).map_err(|e| format!("{name} lässt sich nicht öffnen: {e}"))?;
    if !metadata.is_file() {
        return Err(format!("{name} ist keine Datei."));
    }
    let too_large = || {
        format!(
            "{name} ist größer als {} MB.",
            MAX_UPLOAD_BYTES / 1024 / 1024
        )
    };
    if metadata.len() > max {
        return Err(too_large());
    }
    // A file that grows while it is read is read only up to the limit, too.
    let file = File::open(&path).map_err(|e| format!("{name} lässt sich nicht öffnen: {e}"))?;
    let mut content = Vec::new();
    file.take(max + 1)
        .read_to_end(&mut content)
        .map_err(|e| format!("{name} lässt sich nicht lesen: {e}"))?;
    if content.len() as u64 > max {
        return Err(too_large());
    }
    Ok(FileToSend { name, content })
}

/// The file the handle stands for, if the user picked it and it is of a kind `purpose` takes. Reads nothing.
/// A handle that was refused for its kind stays valid for another purpose; an unknown one is refused.
fn picked_for(picked: &PickedFiles, handle: &str, purpose: UploadPurpose) -> Result<Taken, String> {
    let taken = picked.take(handle).ok_or(UNKNOWN_PICK)?;
    let extension = taken
        .path
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if purpose.extensions().contains(&extension.as_str()) {
        return Ok(taken);
    }
    let name = taken
        .path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    picked.restore(handle, taken);
    Err(format!("{name} ist hier keine passende Datei."))
}

fn uploaded(reply: &[u8]) -> Result<UploadedFile, String> {
    serde_json::from_slice(reply).map_err(|_| UNEXPECTED.to_owned())
}

/// Sends the file the user picked (`handle`, from `picked_files`) to the paired server and returns the
/// path the server keeps it under. The server checks the content against `purpose`. The handle is
/// used up; it only stays valid when the file could not be sent. The original is remembered by the
/// server's path, for the text recognition (`ocr::recognize_server_file`).
#[tauri::command]
pub async fn upload_to_server<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
    picked: State<'_, PickedFiles>,
    uploaded: State<'_, UploadedPicks>,
    handle: String,
    purpose: UploadPurpose,
) -> Result<UploadedFile, String> {
    let taken = picked_for(&picked, &handle, purpose)?;
    let sent = async {
        let client = server.client(&app).await?;
        send_file(&client, taken.path.clone(), purpose).await
    }
    .await;
    match &sent {
        Ok(file) => uploaded.remember(&file.path, taken.path),
        Err(_) => picked.restore(&handle, taken),
    }
    sent
}

/// Reads the file at `path`, a file this app chose (picked by the user, or kept by Rust itself),
/// sends it to the server for `purpose` and returns the path the server keeps it under.
pub(crate) async fn send_file(
    client: &CoreClient,
    path: PathBuf,
    purpose: UploadPurpose,
) -> Result<UploadedFile, String> {
    let file =
        tauri::async_runtime::spawn_blocking(move || read_file_to_send(&path, MAX_UPLOAD_BYTES))
            .await
            .map_err(|e| e.to_string())??;
    let reply = client
        .post_file(
            UPLOAD_ROUTE,
            &[("purpose", purpose.name()), ("name", &file.name)],
            file.content,
        )
        .await?;
    uploaded(&reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core_server::tests::{client_answering, json_response};
    use crate::testutil::TempDir;

    #[test]
    fn a_file_is_read_with_the_name_the_user_knows() {
        let dir = TempDir::new("upload-read");
        let file = dir.path().join("Rechnung März.pdf");
        fs::write(&file, b"%PDF-1.7").unwrap();

        let read = read_file_to_send(&file, 100).unwrap();

        assert_eq!(read.name, "Rechnung März.pdf");
        assert_eq!(read.content, b"%PDF-1.7");
    }

    #[test]
    fn a_file_of_exactly_the_limit_is_read_and_a_larger_one_is_not() {
        let dir = TempDir::new("upload-limit");
        let at_limit = dir.path().join("a.pdf");
        let over = dir.path().join("b.pdf");
        fs::write(&at_limit, [0u8; 10]).unwrap();
        fs::write(&over, [0u8; 11]).unwrap();

        assert_eq!(read_file_to_send(&at_limit, 10).unwrap().content.len(), 10);
        assert_eq!(
            read_file_to_send(&over, 10).unwrap_err(),
            "b.pdf ist größer als 25 MB."
        );
    }

    #[test]
    fn a_folder_and_a_missing_file_are_no_files_to_send() {
        let dir = TempDir::new("upload-kinds");

        let folder = read_file_to_send(dir.path(), 100).unwrap_err();
        let missing = read_file_to_send(&dir.path().join("fehlt.pdf"), 100).unwrap_err();

        assert!(folder.ends_with("ist keine Datei."), "{folder}");
        assert!(
            missing.starts_with("fehlt.pdf lässt sich nicht öffnen"),
            "{missing}"
        );
    }

    #[test]
    fn a_file_is_read_through_its_real_path() {
        let dir = TempDir::new("upload-real");
        fs::create_dir(dir.path().join("unter")).unwrap();
        fs::write(dir.path().join("a.pdf"), b"%PDF-1.7").unwrap();

        let read =
            read_file_to_send(&dir.path().join("unter").join("..").join("a.pdf"), 100).unwrap();

        assert_eq!(read.content, b"%PDF-1.7");
    }

    fn picked_file(dir: &TempDir, name: &str) -> (PickedFiles, String) {
        let path = dir.path().join(name);
        fs::write(&path, b"x").unwrap();
        let registry = PickedFiles::default();
        let handle = registry.register(&[path]).remove(0).handle;
        (registry, handle)
    }

    #[test]
    fn a_handle_that_was_not_given_out_is_refused_whatever_file_it_names() {
        let dir = TempDir::new("upload-forged");
        let (registry, _) = picked_file(&dir, "a.pdf");
        let secret = dir.path().join("geheim.pdf");
        fs::write(&secret, b"geheim").unwrap();

        let by_path = picked_for(
            &registry,
            &secret.to_string_lossy(),
            UploadPurpose::Document,
        );
        let by_guess = picked_for(
            &registry,
            "00000000000000000000000000000000",
            UploadPurpose::Document,
        );

        assert_eq!(by_path.unwrap_err(), UNKNOWN_PICK);
        assert_eq!(by_guess.unwrap_err(), UNKNOWN_PICK);
    }

    #[test]
    fn a_handle_cannot_be_used_twice() {
        let dir = TempDir::new("upload-twice");
        let (registry, handle) = picked_file(&dir, "a.pdf");

        let first = picked_for(&registry, &handle, UploadPurpose::Document);
        let second = picked_for(&registry, &handle, UploadPurpose::Document);

        assert_eq!(first.unwrap().path, dir.path().join("a.pdf"));
        assert_eq!(second.unwrap_err(), UNKNOWN_PICK);
    }

    #[test]
    fn a_file_of_another_kind_is_refused_and_stays_available_for_what_it_fits() {
        let dir = TempDir::new("upload-kind");
        let (registry, handle) = picked_file(&dir, "Umsatz.STA");

        let as_logo = picked_for(&registry, &handle, UploadPurpose::Logo);
        let as_statement = picked_for(&registry, &handle, UploadPurpose::Statement);

        assert_eq!(
            as_logo.unwrap_err(),
            "Umsatz.STA ist hier keine passende Datei."
        );
        assert_eq!(as_statement.unwrap().path, dir.path().join("Umsatz.STA"));
    }

    #[test]
    fn every_purpose_takes_what_its_places_offer() {
        for (purpose, extension) in [
            (UploadPurpose::Document, "heic"),
            (UploadPurpose::Document, "xml"),
            (UploadPurpose::Protocol, "pdf"),
            (UploadPurpose::Statement, "txt"),
            (UploadPurpose::Logo, "svg"),
        ] {
            assert!(
                purpose.extensions().contains(&extension),
                "{purpose:?} {extension}"
            );
        }
        assert!(!UploadPurpose::Protocol.extensions().contains(&"xml"));
    }

    #[test]
    fn a_file_this_app_kept_goes_to_the_server_for_its_purpose() {
        let dir = TempDir::new("upload-kept");
        let protocol = dir.path().join("UStVA_2026-11_Protokoll.pdf");
        fs::write(&protocol, b"%PDF-1.7").unwrap();
        let reply = r#"{"path":"/srv/cache/uploads/1/p.pdf","name":"p.pdf"}"#;
        let (client, received) = client_answering(json_response("201 Created", reply));

        let sent =
            tauri::async_runtime::block_on(send_file(&client, protocol, UploadPurpose::Protocol));

        assert_eq!(sent.unwrap(), uploaded(reply.as_bytes()).unwrap());
        let request = received.recv().unwrap();
        assert!(
            request.head.starts_with(
                "POST /api/desktop/uploads?purpose=protocol&name=UStVA_2026-11_Protokoll.pdf HTTP/1.1\r\n"
            ),
            "{}",
            request.head
        );
        assert_eq!(request.raw, b"%PDF-1.7");
    }

    #[test]
    fn the_answer_of_the_server_is_its_path_and_name() {
        let reply = br#"{"path":"/srv/cache/uploads/1/a.pdf","name":"a.pdf"}"#;

        assert_eq!(
            uploaded(reply).unwrap(),
            UploadedFile {
                path: "/srv/cache/uploads/1/a.pdf".to_owned(),
                name: "a.pdf".to_owned()
            }
        );
        assert_eq!(uploaded(b"<html>").unwrap_err(), UNEXPECTED);
    }

    #[test]
    fn the_purposes_are_the_words_the_server_knows() {
        for (purpose, name) in [
            (UploadPurpose::Document, "document"),
            (UploadPurpose::Protocol, "protocol"),
            (UploadPurpose::Statement, "statement"),
            (UploadPurpose::Logo, "logo"),
        ] {
            assert_eq!(purpose.name(), name);
            let sent: UploadPurpose = serde_json::from_str(&format!("\"{name}\"")).unwrap();
            assert_eq!(sent.name(), name);
        }
    }
}
