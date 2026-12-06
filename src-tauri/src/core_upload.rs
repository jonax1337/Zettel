//! Files of a connected desktop app (plan 5.7). A host command takes a path of the machine it runs
//! on, and the Zettel Server is another machine: so the webview, which has no access to files,
//! names a file it picked and this module reads it and sends the content to the server's upload route
//! (`server/src/desktop-upload.ts`), over the pinned connection of `core_server`. What comes back is
//! the path the server keeps the file under; the core call gets that instead.

use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime, State};

use crate::core_server::CoreServer;

/// As the server takes it (`MAX_RECEIPT_BYTES`): larger files are not read.
const MAX_UPLOAD_BYTES: u64 = 25 * 1024 * 1024;
const UPLOAD_ROUTE: &str = "api/desktop/uploads";
const UNEXPECTED: &str = "Der Zettel Server hat unerwartet geantwortet.";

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
    let metadata =
        fs::metadata(path).map_err(|e| format!("{name} lässt sich nicht öffnen: {e}"))?;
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
    let file = File::open(path).map_err(|e| format!("{name} lässt sich nicht öffnen: {e}"))?;
    let mut content = Vec::new();
    file.take(max + 1)
        .read_to_end(&mut content)
        .map_err(|e| format!("{name} lässt sich nicht lesen: {e}"))?;
    if content.len() as u64 > max {
        return Err(too_large());
    }
    Ok(FileToSend { name, content })
}

fn uploaded(reply: &[u8]) -> Result<UploadedFile, String> {
    serde_json::from_slice(reply).map_err(|_| UNEXPECTED.to_owned())
}

/// Sends the file at `path` (a path of this computer) to the paired server and returns the path
/// the server keeps it under. The server checks the content against `purpose`.
#[tauri::command]
pub async fn upload_to_server<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
    path: String,
    purpose: UploadPurpose,
) -> Result<UploadedFile, String> {
    let client = server.client(&app).await?;
    let file = tauri::async_runtime::spawn_blocking(move || {
        read_file_to_send(Path::new(&path), MAX_UPLOAD_BYTES)
    })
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
