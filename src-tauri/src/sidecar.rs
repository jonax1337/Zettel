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
use crate::local_reads::{allow_read, inside_folders};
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

/// The document as the sidecar may take it: the logo it names stays only where this app may read it
/// (`local_reads`), or the document goes without one; a logo picked before the pairing may lie
/// anywhere, and a missing logo must not stop a PDF. The sidecar reads the logo and returns it in the
/// sheet, so a path the webview made up would otherwise come back as the file's content.
async fn with_readable_logo(app: &AppHandle, picked: &PickedFiles, payload: Value) -> Value {
    let Some(logo) = payload
        .pointer(LOGO_PATH)
        .and_then(Value::as_str)
        .map(str::to_owned)
    else {
        return payload;
    };
    let readable = allow_read(app, picked, &[&logo]).await.is_ok();
    logo_kept(payload, readable)
}

const LOGO_PATH: &str = "/company/logoPath";
const OUTPUT_PATH: &str = "outputPath";

/// Where a document command may write the file its document names: below the documents folder or the
/// app's cache, in every mode (the webview names the path). A share or device path is judged by its
/// text before anything touches it.
fn confined_output(app: &AppHandle, payload: &Value) -> Result<(), String> {
    let ctx = context(app)?;
    let output = payload
        .get(OUTPUT_PATH)
        .and_then(Value::as_str)
        .ok_or("Dem Beleg fehlt der Zielpfad (outputPath).")?;
    output_allowed(Path::new(output), &[ctx.documents_root()?, ctx.cache_dir])
}

fn output_allowed(output: &Path, folders: &[PathBuf]) -> Result<(), String> {
    if inside_folders(output, folders) {
        Ok(())
    } else {
        Err(format!(
            "Zettel schreibt Belege nur in den Dokumente-Ordner, nicht nach {}.",
            output.display()
        ))
    }
}

fn logo_kept(mut payload: Value, readable: bool) -> Value {
    if !readable {
        if let Some(logo) = payload.pointer_mut(LOGO_PATH) {
            *logo = Value::Null;
        }
    }
    payload
}

/// Runs a sidecar request on a blocking thread: the sidecar takes seconds.
async fn on_sidecar(
    app: AppHandle,
    request: impl FnOnce(&SidecarLaunch) -> Result<Value, String> + Send + 'static,
) -> Result<Value, String> {
    run_blocking(move || request(&resolve_launch(&app)?)).await
}

#[tauri::command]
pub async fn generate_invoice(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    payload: Value,
) -> Result<Value, String> {
    confined_output(&app, &payload)?;
    let payload = with_readable_logo(&app, &picked, payload).await;
    on_sidecar(app, |sidecar| sidecar.generate_invoice(payload)).await
}

#[tauri::command]
pub async fn generate_offer(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    payload: Value,
) -> Result<Value, String> {
    confined_output(&app, &payload)?;
    let payload = with_readable_logo(&app, &picked, payload).await;
    on_sidecar(app, |sidecar| sidecar.generate_offer(payload)).await
}

#[tauri::command]
pub async fn generate_reminder(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    payload: Value,
) -> Result<Value, String> {
    confined_output(&app, &payload)?;
    let payload = with_readable_logo(&app, &picked, payload).await;
    on_sidecar(app, |sidecar| sidecar.generate_reminder(payload)).await
}

/// Draft PDF of an invoice or offer, marked as a draft and without e-invoice XML. The file is
/// written to the app's cache folder at a path chosen by `zettel-core`, never to the documents
/// root: the webview names the document, not the path.
#[tauri::command]
pub async fn generate_pdf_preview(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    kind: PreviewKind,
    id: i64,
    payload: Value,
) -> Result<Value, String> {
    let payload = with_readable_logo(&app, &picked, payload).await;
    let ctx = context(&app)?;
    on_sidecar(app, move |sidecar| {
        sidecar.generate_pdf_preview(&ctx, kind, id, payload)
    })
    .await
}

/// The document as one HTML sheet for the on-screen preview; nothing is written to disk.
#[tauri::command]
pub async fn render_document_html(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    payload: Value,
) -> Result<Value, String> {
    let payload = with_readable_logo(&app, &picked, payload).await;
    on_sidecar(app, |sidecar| sidecar.render_document_html(payload)).await
}

#[tauri::command]
pub async fn generate_xrechnung(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    payload: Value,
) -> Result<Value, String> {
    confined_output(&app, &payload)?;
    let payload = with_readable_logo(&app, &picked, payload).await;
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

#[cfg(test)]
mod tests {
    use std::fs;

    use serde_json::json;

    use super::*;
    use crate::local_reads::readable_when_paired;
    use crate::testutil::TempDir;

    #[test]
    fn a_paired_app_hands_the_sidecar_no_logo_it_may_not_read() {
        let dir = TempDir::new("sidecar-logo");
        let documents = dir.path().join("Zettel");
        let logo = documents.join("Logo").join("Logo-00000000000000aa.png");
        let secret = dir.path().join("Privat").join("geheim.txt");
        for file in [&logo, &secret] {
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, b"x").unwrap();
        }
        let picked = PickedFiles::default();
        let folders = [documents];
        let document = |path: &Path| {
            let payload = json!({ "company": { "name": "Firma", "logoPath": path } });
            let readable = readable_when_paired(path, &picked, &folders).is_ok();
            logo_kept(payload, readable)
        };

        assert_eq!(document(&logo).pointer(LOGO_PATH), Some(&json!(logo)));
        assert_eq!(document(&secret).pointer(LOGO_PATH), Some(&Value::Null));
        assert_eq!(document(&secret)["company"]["name"], "Firma");
    }

    #[test]
    fn a_document_is_written_below_the_documents_or_the_cache_and_nowhere_else() {
        let dir = TempDir::new("sidecar-output");
        let documents = dir.path().join("Zettel");
        let cache = dir.path().join("cache");
        let folders = [documents.clone(), cache.clone()];

        for inside in [
            documents.join("Rechnungen").join("RE-2026-0001.pdf"),
            cache.join("pdf-preview").join("Vorschau-Rechnung-1.pdf"),
        ] {
            assert_eq!(
                output_allowed(&inside, &folders),
                Ok(()),
                "{}",
                inside.display()
            );
        }
        for outside in [
            documents.join("..").join("evil.bat"),
            dir.path().join("Autostart").join("evil.bat"),
            PathBuf::from("relative.pdf"),
        ] {
            assert!(
                output_allowed(&outside, &folders).is_err(),
                "{}",
                outside.display()
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_share_is_refused_by_its_text_unless_the_documents_lie_on_it() {
        let folders = [
            PathBuf::from(r"\\nas\home\Zettel"),
            PathBuf::from(r"C:\cache"),
        ];

        assert_eq!(
            output_allowed(Path::new(r"\\nas\home\Zettel\Rechnungen\a.pdf"), &folders),
            Ok(())
        );
        for outside in [
            r"\\attacker\x\a.pdf",
            r"\\?\C:\Windows\evil.bat",
            r"\\nas\home\Zettel\..\evil.bat",
        ] {
            assert!(
                output_allowed(Path::new(outside), &folders).is_err(),
                "{outside}"
            );
        }
    }
}
