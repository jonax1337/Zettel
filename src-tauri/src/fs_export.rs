//! Schmale File-Write-Befehle für Exporte (CSV als UTF-8, die UStVA-XML für
//! Mein ELSTER als ISO-8859-15-Bytes) sowie die Tauri-Hüllen um die
//! Dateiverwaltung aus `zettel_core::files` (erzeugte PDFs und ihre Versionen,
//! importierte Belege, Protokolle abgegebener Meldungen, PDF-Vorschauen).
//!
//! Der vom Save-Dialog gewählte Pfad wird hier in einem Tauri-Command
//! validiert und die Datei geschrieben — wir vermeiden so
//! `@tauri-apps/plugin-fs` plus zusätzliche Permission-Allowlist im
//! `capabilities/default.json`.

use std::fs;
use std::path::PathBuf;

use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use zettel_core::files::{self, PdfVersion};
pub(crate) use zettel_core::files::{FilingForm, PreviewKind};

use crate::local_reads::{allow_read, allow_resolve, allow_write};
use crate::paths::context;
use crate::picked_files::{PickedFiles, SaveTargets};

#[tauri::command]
pub async fn save_text_file(
    targets: State<'_, SaveTargets>,
    path: String,
    content: String,
) -> Result<String, String> {
    allow_write(&targets, &path)?;
    write_creating_parent(&path, content.as_bytes())
}

/// Writes bytes as they are, for files that must not be UTF-8 (the UStVA XML).
#[tauri::command]
pub async fn save_binary_file(
    targets: State<'_, SaveTargets>,
    path: String,
    content: Vec<u8>,
) -> Result<String, String> {
    allow_write(&targets, &path)?;
    write_creating_parent(&path, &content)
}

fn write_creating_parent(path: &str, content: &[u8]) -> Result<String, String> {
    let target = PathBuf::from(path);
    let parent = target
        .parent()
        .ok_or_else(|| format!("Invalid path (no parent): {path}"))?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    fs::write(&target, content).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

/// Copies the protocol of a filed return to `Steuer/<form>/<year>/` below the
/// documents root and returns its path relative to that root, with forward
/// slashes: the filing row keeps it relative, so a moved root or a restore
/// does not break it, and the append-only row never needs repointing.
#[tauri::command]
pub async fn import_filing_protocol(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    src_path: String,
    form: FilingForm,
    year: i32,
) -> Result<String, String> {
    allow_read(&app, &picked, &[&src_path]).await?;
    files::import_filing_protocol(&context(&app)?, &src_path, form, year)
}

/// Copy an incoming receipt (PDF, e-invoice XML or image) into the active DB's
/// Eingangsrechnungen/ folder, keeping its extension. Never overwrites.
#[tauri::command]
pub async fn import_expense_pdf(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    src_path: String,
    vendor_slug: Option<String>,
) -> Result<String, String> {
    allow_read(&app, &picked, &[&src_path]).await?;
    files::import_expense_pdf(&context(&app)?, &src_path, vendor_slug.as_deref())
}

/// Copies the logo the user picked into `Logo/` below the documents root and returns its path there;
/// see `zettel_core::files::import_logo`. A connected app uploads it instead (`upload_to_server`).
#[tauri::command]
pub async fn import_logo(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    src_path: String,
) -> Result<String, String> {
    allow_read(&app, &picked, &[&src_path]).await?;
    files::import_logo(&context(&app)?, &src_path)
}

/// Deletes the logo a save of the settings replaced; see `zettel_core::files::remove_replaced_logo`.
#[tauri::command]
pub async fn remove_replaced_logo(app: AppHandle, replaced: String) -> Result<(), String> {
    files::remove_replaced_logo(&context(&app)?, &replaced)
}

/// Copy the receipt of a Vorgang into `Vorgaenge/<year>/`. Never overwrites.
#[tauri::command]
pub async fn import_transaction_document(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    src_path: String,
    year: i32,
) -> Result<String, String> {
    allow_read(&app, &picked, &[&src_path]).await?;
    files::import_transaction_document(&context(&app)?, &src_path, year)
}

/// Archive an existing generated PDF before it gets overwritten; see
/// `zettel_core::files::archive_pdf_version`.
/// Both paths are read and moved, so a paired app asks `allow_read` first: a named file moved into
/// the documents folder would be readable from there.
#[tauri::command]
pub async fn archive_pdf_version(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    path: String,
    previous: Option<String>,
) -> Result<Option<String>, String> {
    let named: Vec<&str> = std::iter::once(path.as_str())
        .chain(previous.as_deref().filter(|p| !p.is_empty()))
        .collect();
    allow_read(&app, &picked, &named).await?;
    files::archive_pdf_version(&path, previous.as_deref())
}

/// Puts an archived PDF back in place after the generation that was to
/// replace it failed.
#[tauri::command]
pub async fn restore_pdf_version(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    archived: String,
    path: String,
) -> Result<(), String> {
    allow_read(&app, &picked, &[&archived, &path]).await?;
    files::restore_pdf_version(&archived, &path)
}

/// List all preserved versions of a generated PDF (current + archived),
/// newest first. `path` is the canonical `<dir>/<name>.pdf`.
#[tauri::command]
pub async fn list_pdf_versions(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    path: String,
) -> Result<Vec<PdfVersion>, String> {
    allow_read(&app, &picked, &[&path]).await?;
    files::list_pdf_versions(&path)
}

/// Removes every preview. Runs when the app starts and exits, so no customer PDF stays in
/// the cache folder; a file a viewer still holds open stays until the next start.
pub(crate) fn clear_pdf_previews(app: &AppHandle) {
    if let Ok(ctx) = context(app) {
        files::clear_pdf_previews(&ctx);
    }
}

/// Removes every preview on request, for example once the business data they were made from
/// is wiped. A switch of tenant or sandbox restarts the app, whose start clears them.
#[tauri::command]
pub async fn discard_pdf_previews(app: AppHandle) -> Result<(), String> {
    clear_pdf_previews(&app);
    Ok(())
}

/// Where an export for a connected app is written; the server's host offers the same command
/// (`zettel_core::files::export_target`).
#[tauri::command]
pub async fn export_target(app: AppHandle, filename: String) -> Result<String, String> {
    files::export_target(&context(&app)?, &filename).map(|path| path.to_string_lossy().into_owned())
}

/// Opens a preview with the system's PDF viewer. The opener plugin's own command only
/// reaches the documents folders, so this one opens previews and nothing else.
#[tauri::command]
pub async fn open_pdf_preview(app: AppHandle, path: String) -> Result<(), String> {
    allow_resolve(&app, &[&path]).await?;
    let file = files::preview_file(&context(&app)?, &path)?;
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn save_text_file_creates_missing_parent_directories() {
        let dir = TempDir::new("save-text");
        let target = dir.path().join("a/b/export.csv");

        let saved = write_creating_parent(&target.to_string_lossy(), b"x;y").unwrap();

        assert_eq!(saved, target.to_string_lossy().into_owned());
        assert_eq!(fs::read_to_string(&target).unwrap(), "x;y");
    }
}
