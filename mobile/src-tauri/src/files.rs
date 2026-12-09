//! The app's own files in its data folder, which Android leaves out of backups and device transfers.

use std::fs::{self, File};
use std::io::{self, Write};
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

/// Replaces the file as a whole, so a crash or power loss leaves the old content or the new one: the
/// new content reaches the disk before the rename, and the rename before the call returns.
pub fn write_atomically(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let dir = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let partial = path.with_extension("partial");
    let mut file = File::create(&partial)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(partial, path)?;
    sync_dir(dir)
}

#[cfg(unix)]
pub fn sync_dir(dir: &Path) -> io::Result<()> {
    File::open(dir)?.sync_all()
}

/// Windows has no handle on a folder to sync; its rename is durable once it returns.
#[cfg(not(unix))]
pub fn sync_dir(_dir: &Path) -> io::Result<()> {
    Ok(())
}

/// Marks the name of a set-aside file; the app shows a notice while one is there.
const SET_ASIDE_MARK: &str = ".corrupt-";

/// Moves an unreadable file out of the way under a name of its own, so the app goes on and the
/// content stays for a look.
pub fn set_aside(path: &Path) -> io::Result<()> {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let name = format!("{stem}{SET_ASIDE_MARK}{}.json", now());
    fs::rename(path, path.with_file_name(name))?;
    sync_dir(path.parent().unwrap_or(Path::new(".")))
}

fn set_aside_files(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let entries = match fs::read_dir(dir) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries?,
    };
    let mut found = Vec::new();
    for entry in entries {
        let entry = entry?;
        if entry.file_name().to_string_lossy().contains(SET_ASIDE_MARK) {
            found.push(entry.path());
        }
    }
    found.sort();
    Ok(found)
}

/// The names of set-aside files, for the notice that what they held is lost.
#[tauri::command]
pub fn damaged_files<R: Runtime>(app: AppHandle<R>) -> Result<Vec<String>, AppError> {
    let found = set_aside_files(&data_dir(&app)?).map_err(storage_error)?;
    Ok(found
        .iter()
        .filter_map(|path| path.file_name())
        .map(|name| name.to_string_lossy().into_owned())
        .collect())
}

/// Removes the set-aside files once the user has read the notice.
#[tauri::command]
pub fn drop_damaged_files<R: Runtime>(app: AppHandle<R>) -> Result<(), AppError> {
    let dir = data_dir(&app)?;
    for path in set_aside_files(&dir).map_err(storage_error)? {
        ignore_missing(fs::remove_file(path)).map_err(storage_error)?;
    }
    sync_dir(&dir).map_err(storage_error)
}

/// Removes `<stem>.json` with everything named after it (a half-written copy, set-aside copies), for
/// good: a power loss right after does not bring them back.
pub fn remove_family(dir: &Path, stem: &str) -> io::Result<()> {
    let prefix = format!("{stem}.");
    let entries = match fs::read_dir(dir) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    for entry in entries {
        let entry = entry?;
        if entry.file_name().to_string_lossy().starts_with(&prefix) {
            ignore_missing(fs::remove_file(entry.path()))?;
        }
    }
    sync_dir(dir)
}

/// Removes the file for good: a power loss right after does not bring it back.
pub fn remove_durably(path: &Path) -> io::Result<()> {
    ignore_missing(fs::remove_file(path))?;
    sync_dir(path.parent().unwrap_or(Path::new(".")))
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

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("zettel-files-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn a_written_file_replaces_the_old_one_without_leftovers() {
        let dir = temp_dir("write");
        let path = dir.join("outbox.json");
        write_atomically(&path, b"[1]").unwrap();
        write_atomically(&path, b"[2]").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"[2]");
        assert!(!dir.join("outbox.partial").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_family_goes_with_its_partial_and_set_aside_copies_only() {
        let dir = temp_dir("family");
        fs::create_dir_all(&dir).unwrap();
        for name in [
            "outbox.json",
            "outbox.partial",
            "outbox.corrupt-1.json",
            "outboxes.json",
            "phone-timer.json",
        ] {
            fs::write(dir.join(name), b"x").unwrap();
        }
        set_aside(&dir.join("phone-timer.json")).unwrap();
        assert_eq!(set_aside_files(&dir).unwrap().len(), 2);
        remove_family(&dir, "outbox").unwrap();
        let aside = set_aside_files(&dir).unwrap()[0]
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        assert!(aside.starts_with("phone-timer.corrupt-"));
        let mut left: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(left, vec!["outboxes.json".to_owned(), aside]);
        remove_family(&dir.join("missing"), "outbox").unwrap();
        fs::remove_dir_all(dir).unwrap();
    }
}
