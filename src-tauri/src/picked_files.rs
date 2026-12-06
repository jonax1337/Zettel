//! The files the user picked on this computer (plan 5.7). A connected app sends the content of a
//! file to its server (`core_upload.rs`); which file that is must be the user's choice, never one the
//! webview names, because a webview that was taken over could otherwise read any file the user can
//! read and send it away. So only this module makes a file available for sending: the dialog it opens
//! itself (`pick_files`) and a drop of files on the window (`files_dropped`, from the window event
//! of Rust, not from the webview). Each file gets a random handle; `upload_to_server` takes a handle,
//! not a path, and uses it once.

use std::path::PathBuf;
use std::sync::Mutex;

use rand::Rng;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, Runtime, State, Webview, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// What the webview hears when files are dropped: the files with their handles.
pub const DROPPED_EVENT: &str = "zettel://files-dropped";

/// Handles that are kept at once; the oldest give way (a user does not hold hundreds of picks).
const MAX_PICKED: usize = 256;

/// A file the user picked: the handle to send it with, and the path and name to show and to read the text from.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct PickedFile {
    pub(crate) handle: String,
    pub(crate) path: String,
    pub(crate) name: String,
}

/// The picked files by handle, oldest first.
#[derive(Default)]
pub struct PickedFiles(Mutex<Vec<(String, PathBuf)>>);

impl PickedFiles {
    fn entries(&self) -> std::sync::MutexGuard<'_, Vec<(String, PathBuf)>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Makes the files (not folders) available for sending and returns them with their handles.
    pub fn register(&self, paths: &[PathBuf]) -> Vec<PickedFile> {
        let mut entries = self.entries();
        let mut picked = Vec::new();
        for path in paths.iter().filter(|path| path.is_file()) {
            let handle = random_handle();
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
            picked.push(PickedFile {
                handle: handle.clone(),
                path: path.to_string_lossy().into_owned(),
                name,
            });
            entries.push((handle, path.clone()));
        }
        let surplus = entries.len().saturating_sub(MAX_PICKED);
        entries.drain(..surplus);
        picked
    }

    /// The file behind a handle, which is no longer valid afterwards; `None` for a handle never given out or already used.
    pub fn take(&self, handle: &str) -> Option<PathBuf> {
        let mut entries = self.entries();
        let index = entries.iter().position(|(known, _)| known == handle)?;
        Some(entries.remove(index).1)
    }

    /// Gives a handle back after the file could not be sent, so that the user need not pick it again.
    pub fn restore(&self, handle: &str, path: PathBuf) {
        self.entries().push((handle.to_owned(), path));
    }
}

fn random_handle() -> String {
    let mut bytes = [0u8; 16];
    rand::rng().fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// A filter of the file dialog, as the webview names it.
#[derive(Debug, Deserialize)]
pub struct DialogFilter {
    name: String,
    extensions: Vec<String>,
}

/// Opens the file dialog of the operating system and returns the files the user chose (none when the dialog is closed).
#[tauri::command]
pub async fn pick_files<R: Runtime>(
    window: WebviewWindow<R>,
    picked: State<'_, PickedFiles>,
    title: Option<String>,
    filters: Vec<DialogFilter>,
    multiple: bool,
) -> Result<Vec<PickedFile>, String> {
    let mut dialog = window.dialog().file().set_parent(&window);
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    for filter in &filters {
        let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(&filter.name, &extensions);
    }
    let chosen = tauri::async_runtime::spawn_blocking(move || {
        if multiple {
            dialog.blocking_pick_files()
        } else {
            dialog.blocking_pick_file().map(|file| vec![file])
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    let paths = chosen
        .unwrap_or_default()
        .into_iter()
        .map(|file| file.into_path().map_err(|e| e.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(picked.register(&paths))
}

/// Registers the files dropped on the window and tells the webview which handles they got.
pub fn files_dropped<R: Runtime>(webview: &Webview<R>, paths: &[PathBuf]) {
    let files = webview.state::<PickedFiles>().register(paths);
    if !files.is_empty() {
        let _ = webview.emit_to(webview.label().to_owned(), DROPPED_EVENT, files);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use std::fs;

    fn files(dir: &TempDir, names: &[&str]) -> Vec<PathBuf> {
        names
            .iter()
            .map(|name| {
                let path = dir.path().join(name);
                fs::write(&path, b"x").unwrap();
                path
            })
            .collect()
    }

    #[test]
    fn each_file_gets_its_own_handle_with_the_name_and_path_it_has() {
        let dir = TempDir::new("picked-register");
        let paths = files(&dir, &["Rechnung März.pdf", "b.xml"]);

        let picked = PickedFiles::default().register(&paths);

        assert_eq!(picked.len(), 2);
        assert_eq!(picked[0].name, "Rechnung März.pdf");
        assert_eq!(picked[0].path, paths[0].to_string_lossy());
        assert_ne!(picked[0].handle, picked[1].handle);
        assert_eq!(picked[0].handle.len(), 32);
        assert!(picked[0].handle.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn a_folder_or_a_missing_file_gets_no_handle() {
        let dir = TempDir::new("picked-kinds");

        let picked = PickedFiles::default()
            .register(&[dir.path().to_path_buf(), dir.path().join("fehlt.pdf")]);

        assert!(picked.is_empty());
    }

    #[test]
    fn a_handle_is_used_once() {
        let dir = TempDir::new("picked-once");
        let registry = PickedFiles::default();
        let picked = registry.register(&files(&dir, &["a.pdf"]));

        let first = registry.take(&picked[0].handle);
        let second = registry.take(&picked[0].handle);

        assert_eq!(first, Some(dir.path().join("a.pdf")));
        assert_eq!(second, None);
    }

    #[test]
    fn a_handle_that_was_never_given_out_is_unknown_even_when_it_names_a_file() {
        let dir = TempDir::new("picked-forged");
        let registry = PickedFiles::default();
        let real = files(&dir, &["geheim.pdf"]);
        registry.register(&files(&dir, &["a.pdf"]));

        assert_eq!(registry.take(&real[0].to_string_lossy()), None);
        assert_eq!(registry.take("0123456789abcdef0123456789abcdef"), None);
    }

    #[test]
    fn a_restored_handle_works_again() {
        let dir = TempDir::new("picked-restore");
        let registry = PickedFiles::default();
        let picked = registry.register(&files(&dir, &["a.pdf"]));
        let path = registry.take(&picked[0].handle).unwrap();

        registry.restore(&picked[0].handle, path.clone());

        assert_eq!(registry.take(&picked[0].handle), Some(path));
    }

    #[test]
    fn the_oldest_picks_give_way_after_the_limit() {
        let dir = TempDir::new("picked-limit");
        let registry = PickedFiles::default();
        let path = files(&dir, &["a.pdf"]).remove(0);
        let first = registry.register(std::slice::from_ref(&path));
        for _ in 0..MAX_PICKED {
            registry.register(std::slice::from_ref(&path));
        }

        assert_eq!(registry.take(&first[0].handle), None);
        assert_eq!(registry.entries().len(), MAX_PICKED);
    }
}
