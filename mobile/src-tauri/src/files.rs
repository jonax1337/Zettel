//! The app's own files in its data folder, which Android leaves out of backups and device transfers.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, Runtime};

use crate::error::{AppError, ErrorCode};

pub fn data_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    app.path().app_data_dir().map_err(|e| {
        AppError::new(
            ErrorCode::Storage,
            format!("Den Datenordner der App gibt es nicht: {e}"),
        )
    })
}

/// Replaces the file as a whole, so a crash leaves the old content or the new one.
pub fn write_atomically(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let partial = path.with_extension("partial");
    fs::write(&partial, bytes)?;
    fs::rename(partial, path)
}

/// Removing what is not there counts as done.
pub fn ignore_missing(result: io::Result<()>) -> io::Result<()> {
    match result {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

pub fn storage_error(error: io::Error) -> AppError {
    AppError::new(
        ErrorCode::Storage,
        format!("Die App konnte ihre Daten nicht speichern: {error}"),
    )
}

/// Unix seconds; a clock before 1970 counts as 0.
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}
