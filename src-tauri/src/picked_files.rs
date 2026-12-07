//! The files the user picked on this computer (plan 5.7). A connected app sends the content of a
//! file to its server (`core_upload.rs`); which file that is must be the user's choice, never one the
//! webview names, because a webview that was taken over could otherwise read any file the user can
//! read and send it away. So only this module makes a file available for sending: the dialog it opens
//! itself (`pick_files`) and a drop of files on the window (`files_dropped`, from the window event
//! of Rust, not from the webview). Each file gets a random handle; `upload_to_server` takes a handle,
//! not a path, and uses it once.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rand::Rng;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, Runtime, State, Webview, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use zettel_core::files;

use crate::local_reads::{paired, reaches_beyond};

/// What the webview hears when files are dropped: the files with their handles.
pub const DROPPED_EVENT: &str = "zettel://files-dropped";

/// Handles that are kept at once; the oldest give way (a user does not hold hundreds of picks).
/// Also the most a single dialog or drop registers: every handle it returns is one that is kept.
const MAX_PICKED: usize = 256;

/// How long a pick stays usable. A user picks a file to send it now; a handle that is older was
/// forgotten, and a taken-over webview should not be able to use it later.
const PICK_TTL: Duration = Duration::from_secs(15 * 60);

/// A file the user picked: the handle to send it with, and the path and name to show and to read the text from.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct PickedFile {
    pub(crate) handle: String,
    pub(crate) path: String,
    pub(crate) name: String,
}

/// The file behind a handle that was taken, with the time it was picked (to restore it unchanged).
#[derive(Debug, PartialEq, Eq)]
pub struct Taken {
    pub(crate) path: PathBuf,
    picked_at: Instant,
}

/// A pick: its handle, the file and when it was made.
type Pick = (String, PathBuf, Instant);

/// The picked files by handle, oldest first, and every file the user picked or dropped while the app
/// runs (at most `MAX_PICKED`, oldest first).
#[derive(Default)]
pub struct PickedFiles {
    picks: Mutex<Vec<Pick>>,
    /// For reading only, so not bound to `PICK_TTL`: a paired app that works locally reads a receipt
    /// when its form is saved, which can be long after the pick. The user chose the file for Zettel.
    chosen: Mutex<Vec<PathBuf>>,
}

impl PickedFiles {
    fn entries(&self) -> std::sync::MutexGuard<'_, Vec<Pick>> {
        self.picks.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn chosen(&self) -> std::sync::MutexGuard<'_, Vec<PathBuf>> {
        self.chosen.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Makes the files (not folders) available for sending and returns them with their handles.
    pub fn register(&self, paths: &[PathBuf]) -> Vec<PickedFile> {
        self.register_at(paths, Instant::now())
    }

    /// The files dropped on the window; only an app that is paired with a server has any use for
    /// them, so a drop on a local one registers nothing.
    pub fn register_drop(&self, paired: bool, paths: &[PathBuf]) -> Vec<PickedFile> {
        if paired {
            self.register(paths)
        } else {
            Vec::new()
        }
    }

    fn register_at(&self, paths: &[PathBuf], now: Instant) -> Vec<PickedFile> {
        let mut entries = self.entries();
        entries.retain(|(_, _, picked_at)| !expired(*picked_at, now));
        let mut picked = Vec::new();
        for path in paths.iter().filter(|path| path.is_file()).take(MAX_PICKED) {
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
            entries.push((handle, path.clone(), now));
        }
        let surplus = entries.len().saturating_sub(MAX_PICKED);
        entries.drain(..surplus);
        drop(entries);
        let mut chosen = self.chosen();
        for file in &picked {
            let path = PathBuf::from(&file.path);
            chosen.retain(|known| *known != path);
            chosen.push(path);
        }
        let surplus = chosen.len().saturating_sub(MAX_PICKED);
        chosen.drain(..surplus);
        picked
    }

    /// The file behind a handle, which is no longer valid afterwards; `None` for a handle never given out or already used.
    pub fn take(&self, handle: &str) -> Option<Taken> {
        self.take_at(handle, Instant::now())
    }

    fn take_at(&self, handle: &str, now: Instant) -> Option<Taken> {
        let mut entries = self.entries();
        entries.retain(|(_, _, picked_at)| !expired(*picked_at, now));
        let index = entries.iter().position(|(known, _, _)| known == handle)?;
        let (_, path, picked_at) = entries.remove(index);
        Some(Taken { path, picked_at })
    }

    /// Gives a handle back after the file could not be sent, so that the user need not pick it
    /// again. It keeps the time of the pick: taking and putting back does not renew the handle.
    pub fn restore(&self, handle: &str, taken: Taken) {
        self.entries()
            .push((handle.to_owned(), taken.path, taken.picked_at));
    }

    /// Whether the user picked or dropped the file at `path` here while the app runs, whether its
    /// handle ran out or was used or not. A paired app reads nothing else of this computer that lies
    /// outside Zettel's folders (`local_reads.rs`).
    pub fn holds(&self, path: &Path) -> bool {
        let chosen = self.chosen();
        // A path beyond this computer counts only as it was picked: resolving it would open it.
        if reaches_beyond(path) {
            return chosen.iter().any(|picked| picked == path);
        }
        let wanted = files::resolved(path);
        chosen
            .iter()
            .any(|picked| files::resolved(picked) == wanted)
    }
}

/// The files of this computer a connected app sent to its server, by the path the server keeps the
/// copy under (`upload_to_server`): the text recognition reads the original here instead of
/// downloading the copy it just sent. Kept as long and as many as the picks.
#[derive(Default)]
pub struct UploadedPicks(Mutex<Vec<(String, PathBuf, Instant)>>);

impl UploadedPicks {
    fn entries(&self) -> std::sync::MutexGuard<'_, Vec<(String, PathBuf, Instant)>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn remember(&self, on_server: &str, original: PathBuf) {
        self.remember_at(on_server, original, Instant::now());
    }

    fn remember_at(&self, on_server: &str, original: PathBuf, now: Instant) {
        let mut entries = self.entries();
        entries.retain(|(_, _, sent_at)| !expired(*sent_at, now));
        entries.push((on_server.to_owned(), original, now));
        let surplus = entries.len().saturating_sub(MAX_PICKED);
        entries.drain(..surplus);
    }

    /// The file on this computer the server's copy at `on_server` was sent from, while it is remembered.
    pub fn original_of(&self, on_server: &str) -> Option<PathBuf> {
        self.original_at(on_server, Instant::now())
    }

    fn original_at(&self, on_server: &str, now: Instant) -> Option<PathBuf> {
        self.entries()
            .iter()
            .rev()
            .find(|(path, _, sent_at)| path == on_server && !expired(*sent_at, now))
            .map(|(_, original, _)| original.clone())
    }
}

fn expired(picked_at: Instant, now: Instant) -> bool {
    now.saturating_duration_since(picked_at) >= PICK_TTL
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

/// Registers the files dropped on the window and tells the webview which handles they got, when the
/// app is paired with a server (the pairing is what makes an upload possible at all). A paired app
/// that works locally registers its drops too: the handles are only used by an upload, expire after
/// `PICK_TTL` and are never sent unasked. Without a pairing (`local_reads::paired`, the same rule
/// that decides what a paired app reads) the drop is not registered.
pub fn files_dropped<R: Runtime>(webview: &Webview<R>, paths: &[PathBuf]) {
    let webview = webview.clone();
    let paths = paths.to_vec();
    tauri::async_runtime::spawn(async move {
        let app = webview.app_handle();
        let paired = paired(app).await;
        let files = app.state::<PickedFiles>().register_drop(paired, &paths);
        if !files.is_empty() {
            let _ = webview.emit_to(webview.label().to_owned(), DROPPED_EVENT, files);
        }
    });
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

        assert_eq!(
            first.map(|taken| taken.path),
            Some(dir.path().join("a.pdf"))
        );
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
        let taken = registry.take(&picked[0].handle).unwrap();
        let path = taken.path.clone();

        registry.restore(&picked[0].handle, taken);

        assert_eq!(
            registry.take(&picked[0].handle).map(|taken| taken.path),
            Some(path)
        );
    }

    #[test]
    fn a_restored_handle_keeps_its_age_and_runs_out_when_it_would_have() {
        let dir = TempDir::new("picked-restore-ttl");
        let registry = PickedFiles::default();
        let start = Instant::now();
        let picked = registry.register_at(&files(&dir, &["a.pdf"]), start);
        let taken = registry
            .take_at(&picked[0].handle, start + PICK_TTL - Duration::from_secs(1))
            .unwrap();

        registry.restore(&picked[0].handle, taken);

        assert_eq!(registry.take_at(&picked[0].handle, start + PICK_TTL), None);
    }

    #[test]
    fn a_handle_runs_out_after_the_time_to_live_and_not_before() {
        let dir = TempDir::new("picked-ttl");
        let registry = PickedFiles::default();
        let start = Instant::now();
        let path = files(&dir, &["a.pdf"]);
        let early = registry.register_at(&path, start);
        let late = registry.register_at(&path, start);

        let just_before = start + PICK_TTL - Duration::from_secs(1);
        let at = start + PICK_TTL;

        assert_eq!(
            registry
                .take_at(&early[0].handle, just_before)
                .map(|taken| taken.path),
            Some(path[0].clone())
        );
        assert_eq!(registry.take_at(&late[0].handle, at), None);
        assert_eq!(registry.entries().len(), 0);
    }

    #[test]
    fn a_new_pick_clears_the_expired_ones() {
        let dir = TempDir::new("picked-ttl-sweep");
        let registry = PickedFiles::default();
        let start = Instant::now();
        let path = files(&dir, &["a.pdf"]);
        registry.register_at(&path, start);

        registry.register_at(&path, start + PICK_TTL);

        assert_eq!(registry.entries().len(), 1);
    }

    #[test]
    fn a_drop_on_an_app_that_is_not_paired_registers_nothing() {
        let dir = TempDir::new("picked-drop");
        let registry = PickedFiles::default();
        let paths = files(&dir, &["a.pdf"]);

        assert!(registry.register_drop(false, &paths).is_empty());
        assert_eq!(registry.entries().len(), 0);
        assert_eq!(registry.register_drop(true, &paths).len(), 1);
    }

    #[test]
    fn every_handle_one_call_returns_is_still_valid_even_when_it_brought_more_files_than_are_kept()
    {
        let dir = TempDir::new("picked-many");
        let registry = PickedFiles::default();
        let names: Vec<String> = (0..MAX_PICKED + 44).map(|n| format!("{n}.pdf")).collect();
        let paths = files(&dir, &names.iter().map(String::as_str).collect::<Vec<_>>());

        let picked = registry.register(&paths);

        assert_eq!(picked.len(), MAX_PICKED);
        for file in &picked {
            assert!(
                registry.take(&file.handle).is_some(),
                "{} is dead",
                file.name
            );
        }
    }

    #[test]
    fn a_pick_stays_readable_while_the_app_runs_after_its_handle_ran_out_or_was_used() {
        let dir = TempDir::new("picked-holds");
        let registry = PickedFiles::default();
        let start = Instant::now();
        let paths = files(&dir, &["a.pdf", "anderer.pdf", "neu.pdf"]);
        let picked = registry.register_at(&paths[..1], start);

        assert!(registry.holds(&paths[0]));
        assert!(registry.holds(&dir.path().join("x").join("..").join("a.pdf")));
        assert!(!registry.holds(&paths[1]));

        registry.register_at(&paths[2..], start + PICK_TTL);
        assert_eq!(registry.take(&picked[0].handle), None);
        assert!(registry.holds(&paths[0]));
    }

    #[test]
    fn only_the_latest_picks_stay_readable() {
        let dir = TempDir::new("picked-holds-bounded");
        let registry = PickedFiles::default();
        let first = files(&dir, &["erste.pdf"]);
        registry.register(&first);
        let names: Vec<String> = (0..MAX_PICKED).map(|n| format!("{n}.pdf")).collect();
        let later = files(&dir, &names.iter().map(String::as_str).collect::<Vec<_>>());
        registry.register(&later);

        assert!(!registry.holds(&first[0]));
        assert!(registry.holds(&later[0]));
    }

    #[test]
    fn an_uploaded_pick_names_its_original_until_it_runs_out() {
        let uploads = UploadedPicks::default();
        let start = Instant::now();
        uploads.remember_at(
            "/srv/cache/uploads/1/scan.png",
            PathBuf::from("C:/Scans/scan.png"),
            start,
        );

        assert_eq!(
            uploads.original_at("/srv/cache/uploads/1/scan.png", start),
            Some(PathBuf::from("C:/Scans/scan.png"))
        );
        assert_eq!(
            uploads.original_at("/srv/documents/Eingang/scan.png", start),
            None
        );
        assert_eq!(
            uploads.original_at("/srv/cache/uploads/1/scan.png", start + PICK_TTL),
            None
        );
    }

    #[test]
    fn the_oldest_uploads_give_way_after_the_limit() {
        let uploads = UploadedPicks::default();
        for n in 0..=MAX_PICKED {
            uploads.remember(
                &format!("/srv/{n}"),
                PathBuf::from(format!("/lokal/{n}.pdf")),
            );
        }

        assert_eq!(uploads.original_of("/srv/0"), None);
        assert_eq!(
            uploads.original_of("/srv/1"),
            Some(PathBuf::from("/lokal/1.pdf"))
        );
        assert_eq!(uploads.entries().len(), MAX_PICKED);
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
