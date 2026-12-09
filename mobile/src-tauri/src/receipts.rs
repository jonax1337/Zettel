//! Receipts wait as files in the app's data folder (`receipts/<opId>.<ext>`) until the outbox has
//! sent them. The webview hands a photo or file over in pieces, Base64 in JSON (Android passes every
//! IPC argument as JSON, where raw bytes would become a number per byte), and then queues it.

use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{self, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_zettel_device::DeviceExt;

use crate::connection;
use crate::error::{AppError, ErrorCode};
use crate::files::{self, storage_error};
use crate::outbox::{self, Op, OpState, Operation, Outbox};

const DIR: &str = "receipts";
/// The extension of a file still being handed over.
const PART: &str = "part";
/// As the server takes it.
pub const MAX_RECEIPT_BYTES: u64 = 25 * 1024 * 1024;
/// What the server recognises as a receipt, by the extension the webview names.
const EXTENSIONS: [&str; 7] = ["jpg", "png", "webp", "heic", "tif", "pdf", "xml"];
/// One piece as Base64; the webview sends 3 MB pieces, 4 MB as Base64.
const MAX_PIECE_CHARS: usize = 8 * 1024 * 1024;
/// A part this old belongs to a capture the app did not finish.
const STALE_PART: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub ext: String,
    pub size: u64,
    /// Unix seconds; the server names the file after it.
    pub captured_at: u64,
}

impl Receipt {
    pub fn check(&self) -> Result<(), AppError> {
        if !EXTENSIONS.contains(&self.ext.as_str()) {
            return Err(invalid(
                "Als Beleg gehen PDF, JPEG, PNG, HEIC, WebP, TIFF und E-Rechnungen (XML).",
            ));
        }
        if self.size == 0 {
            return Err(invalid("Der Beleg ist leer."));
        }
        if self.size > MAX_RECEIPT_BYTES {
            return Err(too_large());
        }
        Ok(())
    }
}

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidInput, message)
}

fn too_large() -> AppError {
    invalid("Ein Beleg darf höchstens 25 MB groß sein.")
}

fn incomplete() -> AppError {
    invalid("Der Beleg ist nicht vollständig angekommen. Bitte noch einmal aufnehmen oder wählen.")
}

pub fn dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    Ok(files::data_dir(app)?.join(DIR))
}

fn file_of(dir: &Path, op_id: &str, receipt: &Receipt) -> PathBuf {
    dir.join(format!("{op_id}.{}", receipt.ext))
}

/// The pairing generation (`Outbox::generation`) each handed-over part began under: a part begun
/// before an unpairing is not queued for the server paired since.
#[derive(Default)]
pub struct ReceiptParts(Mutex<HashMap<String, u64>>);

fn part_of(dir: &Path, op_id: &str) -> PathBuf {
    dir.join(format!("{op_id}.{PART}"))
}

/// Writes one piece at `offset`. A piece sent again after an error replaces itself and what came
/// after it; a gap is refused.
#[tauri::command]
pub async fn append_receipt_part<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
    parts: State<'_, ReceiptParts>,
    op_id: String,
    offset: u64,
    data: String,
) -> Result<(), AppError> {
    outbox::check_op_id(&op_id)?;
    if data.len() > MAX_PIECE_CHARS {
        return Err(too_large());
    }
    if offset == 0 {
        let generation = outbox.generation().await;
        parts.0.lock().await.insert(op_id.clone(), generation);
    } else if !parts.0.lock().await.contains_key(&op_id) {
        return Err(incomplete());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| incomplete())?;
    if offset.saturating_add(bytes.len() as u64) > MAX_RECEIPT_BYTES {
        return Err(too_large());
    }
    let dir = dir(&app)?;
    fs::create_dir_all(&dir).map_err(storage_error)?;
    write_part(&part_of(&dir, &op_id), offset, &bytes)
}

fn write_part(path: &Path, offset: u64, bytes: &[u8]) -> Result<(), AppError> {
    let mut file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path)
        .map_err(storage_error)?;
    if offset > file.metadata().map_err(storage_error)?.len() {
        return Err(incomplete());
    }
    file.set_len(offset)
        .and_then(|()| file.seek(SeekFrom::Start(offset)))
        .and_then(|_| file.write_all(bytes))
        .map_err(storage_error)
}

/// Puts the handed-over file into the outbox. Queuing the same id again adds nothing.
#[tauri::command]
pub async fn queue_receipt<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
    parts: State<'_, ReceiptParts>,
    op_id: String,
    receipt: Receipt,
) -> Result<Op, AppError> {
    outbox::check_op_id(&op_id)?;
    let op = Op::new(
        op_id,
        Operation::ReceiptUpload {
            receipt: receipt.clone(),
        },
        files::now(),
    )?;
    let generation = parts
        .0
        .lock()
        .await
        .remove(&op.op_id)
        .ok_or_else(incomplete)?;
    connection::require(&app).await?;
    let dir = dir(&app)?;
    let queued = outbox
        .change_within(&app, Some(generation), |ops| {
            if let Some(present) = ops.iter().find(|present| present.op_id == op.op_id) {
                return Ok(present.clone());
            }
            take_part(&dir, &op.op_id, &receipt)?;
            ops.push(op.clone());
            Ok(op)
        })
        .await?;
    // The camera's own copy is not needed once the app holds the photo. Should removing it fail,
    // it goes with the next receipt or the next unpairing.
    let _ = app.device().discard_camera_photos();
    Ok(queued)
}

/// Makes the handed-over part the receipt's file, on disk for good before the outbox names it.
fn take_part(dir: &Path, op_id: &str, receipt: &Receipt) -> Result<(), AppError> {
    let part = part_of(dir, op_id);
    // Writable, since Windows syncs no file opened only for reading.
    let file = match OpenOptions::new().write(true).open(&part) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(incomplete()),
        Err(error) => return Err(storage_error(error)),
    };
    if file.metadata().map_err(storage_error)?.len() != receipt.size {
        return Err(incomplete());
    }
    file.sync_all().map_err(storage_error)?;
    // Closed first: Windows renames no open file.
    drop(file);
    fs::rename(&part, file_of(dir, op_id, receipt)).map_err(storage_error)?;
    files::sync_dir(dir).map_err(storage_error)
}

/// The bytes of a waiting receipt. A missing file is a refusal: the user can only discard it.
pub fn read(dir: &Path, op_id: &str, receipt: &Receipt) -> Result<Vec<u8>, AppError> {
    fs::read(file_of(dir, op_id, receipt)).map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => AppError::new(
            ErrorCode::Rejected,
            "Die Datei des Belegs fehlt auf dem Telefon. Bitte verwerfen und neu aufnehmen.",
        ),
        _ => storage_error(error),
    })
}

/// Removes the file of a receipt that was sent or discarded.
pub fn remove(dir: &Path, op_id: &str, receipt: &Receipt) -> io::Result<()> {
    files::remove_durably(&file_of(dir, op_id, receipt))
}

/// Removes files no unsent receipt needs: those whose removal after sending or discarding failed,
/// and parts of captures the app did not finish. The caller holds the outbox lock.
pub fn sweep(dir: &Path, ops: &[Op], now: SystemTime) -> io::Result<()> {
    let entries = match fs::read_dir(dir) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let (op_id, ext) = name.split_once('.').unwrap_or((&name, ""));
        let keep = if ext == PART {
            let modified = entry.metadata()?.modified()?;
            now.duration_since(modified).unwrap_or_default() < STALE_PART
        } else {
            ops.iter().any(|op| {
                op.op_id == op_id
                    && op.state != OpState::Sent
                    && matches!(op.operation, Operation::ReceiptUpload { .. })
            })
        };
        if !keep {
            files::ignore_missing(fs::remove_file(entry.path()))?;
        }
    }
    files::sync_dir(dir)
}

/// Removes every receipt, on pairing and unpairing. The caller holds the outbox lock.
pub fn remove_all<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    match fs::remove_dir_all(dir(app)?) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(storage_error(error)),
        _ => files::sync_dir(&files::data_dir(app)?).map_err(storage_error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("zettel-receipts-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn receipt(size: u64) -> Receipt {
        Receipt {
            ext: "jpg".into(),
            size,
            captured_at: 1,
        }
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn pieces_make_the_file_and_a_repeated_piece_replaces_itself() {
        let dir = temp_dir("pieces");
        let part = part_of(&dir, "op");
        write_part(&part, 0, b"abc").unwrap();
        write_part(&part, 3, b"def").unwrap();
        write_part(&part, 3, b"DEF").unwrap();
        assert_eq!(fs::read(&part).unwrap(), b"abcDEF");
        assert!(write_part(&part, 9, b"x").is_err(), "a gap");

        assert!(take_part(&dir, "op", &receipt(5)).is_err(), "wrong size");
        take_part(&dir, "op", &receipt(6)).unwrap();
        assert_eq!(names(&dir), vec!["op.jpg"]);
        assert_eq!(read(&dir, "op", &receipt(6)).unwrap(), b"abcDEF");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_missing_file_is_a_refusal() {
        let dir = temp_dir("missing");
        assert_eq!(
            read(&dir, "gone", &receipt(1)).unwrap_err().code,
            ErrorCode::Rejected
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_the_files_of_unsent_receipts_and_fresh_parts_stay() {
        let dir = temp_dir("sweep");
        for name in [
            "waiting.jpg",
            "sent.jpg",
            "orphan.pdf",
            "fresh.part",
            "old.part",
        ] {
            fs::write(dir.join(name), b"x").unwrap();
        }
        let op = |op_id: &str, state| {
            let mut op = Op::new(
                op_id.into(),
                Operation::ReceiptUpload {
                    receipt: receipt(1),
                },
                1,
            )
            .unwrap();
            op.state = state;
            op
        };
        let ops = [op("waiting", OpState::Waiting), op("sent", OpState::Sent)];
        let later = SystemTime::now() + Duration::from_secs(60);
        fs::File::options()
            .write(true)
            .open(dir.join("old.part"))
            .unwrap()
            .set_modified(SystemTime::now() - STALE_PART - Duration::from_secs(60))
            .unwrap();

        sweep(&dir, &ops, later).unwrap();

        assert_eq!(names(&dir), vec!["fresh.part", "waiting.jpg"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_known_kinds_within_the_limit_are_receipts() {
        assert!(receipt(1).check().is_ok());
        assert!(receipt(0).check().is_err());
        assert!(receipt(MAX_RECEIPT_BYTES + 1).check().is_err());
        let exe = Receipt {
            ext: "exe".into(),
            ..receipt(1)
        };
        assert!(exe.check().is_err());
    }
}
