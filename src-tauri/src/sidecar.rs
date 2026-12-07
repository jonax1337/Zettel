//! Sidecar bridge: Tauri commands over `zettel_core::sidecar`, which starts the Python invoice
//! renderer (JSON over stdin/stdout) and builds each command's request.
//!
//! Two resolution modes:
//!   - **Debug builds** spawn the Python interpreter against `sidecar/main.py`
//!     in the project tree (uses the venv at `sidecar/.venv/` by default).
//!   - **Release builds** spawn the PyInstaller-frozen `zettel-sidecar(.exe)`
//!     that ships as a bundled resource at `<resource_dir>/sidecar/`.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use zettel_core::sidecar::SidecarLaunch;

use crate::fs_export::PreviewKind;
use crate::local_reads::allow_read;
use crate::paths::context;
use crate::picked_files::PickedFiles;
use crate::process::run_blocking;

fn dev_project_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map_or_else(|| PathBuf::from("."), Path::to_path_buf)
}

pub(crate) fn resolve_launch(app: &AppHandle) -> Result<SidecarLaunch, String> {
    if cfg!(debug_assertions) {
        return SidecarLaunch::in_repository(&dev_project_root());
    }
    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|e| format!("Could not resolve resource dir: {}", e))?;
    SidecarLaunch::bundled(&resource_dir)
}

/// Path of the bundled CLI (`<resource_dir>/cli/zettel-cli[.exe]`), or `None` in dev builds, in an
/// AppImage or when the bundle was built without it. Shown in Settings so users can call it from a terminal.
#[tauri::command]
pub fn cli_path(app: AppHandle) -> Option<String> {
    // An AppImage mounts its resources under a per-run `/tmp/.mount_*` dir: the path dies with the app.
    if cfg!(debug_assertions) || std::env::var_os("APPIMAGE").is_some() {
        return None;
    }
    let exe_name = if cfg!(windows) {
        "zettel-cli.exe"
    } else {
        "zettel-cli"
    };
    let exe = app.path().resource_dir().ok()?.join("cli").join(exe_name);
    exe.exists().then(|| {
        zettel_core::paths::simplify(exe)
            .to_string_lossy()
            .into_owned()
    })
}

/// Runs a sidecar request on a blocking thread: the sidecar takes seconds.
async fn on_sidecar(
    app: AppHandle,
    request: impl FnOnce(&SidecarLaunch) -> Result<Value, String> + Send + 'static,
) -> Result<Value, String> {
    run_blocking(move || request(&resolve_launch(&app)?)).await
}

#[tauri::command]
pub async fn generate_invoice(app: AppHandle, payload: Value) -> Result<Value, String> {
    on_sidecar(app, |sidecar| sidecar.generate_invoice(payload)).await
}

#[tauri::command]
pub async fn generate_offer(app: AppHandle, payload: Value) -> Result<Value, String> {
    on_sidecar(app, |sidecar| sidecar.generate_offer(payload)).await
}

#[tauri::command]
pub async fn generate_reminder(app: AppHandle, payload: Value) -> Result<Value, String> {
    on_sidecar(app, |sidecar| sidecar.generate_reminder(payload)).await
}

/// Draft PDF of an invoice or offer, marked as a draft and without e-invoice XML. The file is
/// written to the app's cache folder at a path chosen by `zettel-core`, never to the documents
/// root: the webview names the document, not the path.
#[tauri::command]
pub async fn generate_pdf_preview(
    app: AppHandle,
    kind: PreviewKind,
    id: i64,
    payload: Value,
) -> Result<Value, String> {
    let ctx = context(&app)?;
    on_sidecar(app, move |sidecar| {
        sidecar.generate_pdf_preview(&ctx, kind, id, payload)
    })
    .await
}

/// The document as one HTML sheet for the on-screen preview; nothing is written to disk.
#[tauri::command]
pub async fn render_document_html(app: AppHandle, payload: Value) -> Result<Value, String> {
    on_sidecar(app, |sidecar| sidecar.render_document_html(payload)).await
}

#[tauri::command]
pub async fn generate_xrechnung(app: AppHandle, payload: Value) -> Result<Value, String> {
    on_sidecar(app, |sidecar| sidecar.generate_xrechnung(payload)).await
}

#[tauri::command]
pub async fn extract_zugferd(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    pdf_path: String,
) -> Result<Value, String> {
    allow_read(&app, &picked, &[&pdf_path]).await?;
    on_sidecar(app, move |sidecar| sidecar.extract_zugferd(&pdf_path)).await
}

#[tauri::command]
pub async fn extract_text_pdf(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    pdf_path: String,
) -> Result<Value, String> {
    allow_read(&app, &picked, &[&pdf_path]).await?;
    on_sidecar(app, move |sidecar| sidecar.extract_text_pdf(&pdf_path)).await
}

/// A standalone e-invoice XML file (CII or UBL) mapped like an embedded one.
#[tauri::command]
pub async fn extract_einvoice_xml(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    xml_path: String,
) -> Result<Value, String> {
    allow_read(&app, &picked, &[&xml_path]).await?;
    on_sidecar(app, move |sidecar| sidecar.extract_einvoice_xml(&xml_path)).await
}

/// Invoice fields read from text the operating system recognized in a photo or scan.
#[tauri::command]
pub async fn extract_text_fields(app: AppHandle, text: String) -> Result<Value, String> {
    on_sidecar(app, move |sidecar| sidecar.extract_text_fields(&text)).await
}

#[tauri::command]
pub async fn parse_bank_statement(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    path: String,
    format: String,
) -> Result<Value, String> {
    allow_read(&app, &picked, &[&path]).await?;
    on_sidecar(app, move |sidecar| {
        sidecar.parse_bank_statement(&path, &format)
    })
    .await
}
