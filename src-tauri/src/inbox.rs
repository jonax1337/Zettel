//! Tauri commands for the `Eingang` folder; the logic lives in `zettel_core::inbox`.

use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use zettel_core::inbox::{self, InboxFile};

use crate::local_reads::{allow_read, allow_resolve};
use crate::paths::context;
use crate::picked_files::PickedFiles;

/// Opens the folder, created on first use, in the file manager. Opened from
/// here because a tenant's documents root may lie outside the opener's scope.
#[tauri::command]
pub async fn open_inbox_folder(app: AppHandle) -> Result<(), String> {
    let dir = inbox::created_inbox_dir(&context(&app)?)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_inbox(app: AppHandle) -> Result<Vec<InboxFile>, String> {
    inbox::list_inbox(&context(&app)?)
}

/// Copies dropped files into the folder; returns the new paths. Files Zettel
/// cannot read, and files already lying in the folder, are skipped.
#[tauri::command]
pub async fn add_to_inbox(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    paths: Vec<String>,
) -> Result<Vec<String>, String> {
    let named: Vec<&str> = paths.iter().map(String::as_str).collect();
    allow_read(&app, &picked, &named).await?;
    inbox::add_to_inbox(&context(&app)?, &paths)
}

/// Whether `path` is a receipt lying in the folder, e.g. one dragged from there onto Zettel.
#[tauri::command]
pub async fn inbox_contains(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    path: String,
) -> Result<bool, String> {
    allow_read(&app, &picked, &[&path]).await?;
    inbox::inbox_contains(&context(&app)?, &path)
}

/// Called once an expense holds its own copy of the receipt.
#[tauri::command]
pub async fn remove_inbox_file(app: AppHandle, path: String) -> Result<(), String> {
    allow_resolve(&app, &[&path]).await?;
    inbox::remove_inbox_file(&context(&app)?, &path)
}

/// Nothing is deleted: the user empties `Aussortiert` when they want to.
#[tauri::command]
pub async fn set_aside_inbox_file(app: AppHandle, path: String) -> Result<String, String> {
    allow_resolve(&app, &[&path]).await?;
    inbox::set_aside_inbox_file(&context(&app)?, &path)
}
