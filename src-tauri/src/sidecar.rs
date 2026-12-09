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
use crate::local_reads::{allow_read, checked_inside};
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

/// How a sidecar command treats the `outputPath` of its document.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Output {
    /// It writes the PDF or XML there.
    Written,
    /// It writes nowhere the document names (a preview goes where `zettel-core` decides).
    Ignored,
}

const OUTPUT_FIELD: &str = "outputPath";
const COMPANY_FIELD: &str = "company";
const LOGO_FIELD: &str = "logoPath";
const LOGO_PATH: &str = "/company/logoPath";
/// The fields of a document that may name a file; any other field named like a path is refused.
const PATH_FIELDS: &[&str] = &["outputPath", "company.logoPath"];
const PATH_LIKE_ENDINGS: &[&str] = &[
    "path",
    "pathname",
    "file",
    "filename",
    "dir",
    "directory",
    "folder",
    "uri",
    "url",
    "href",
    "src",
];
/// Words that end like a path word and are none.
const NOT_PATH_LIKE_ENDINGS: &[&str] = &["profile"];

/// The document as the sidecar may take it, by the rule the server's `checkedDocument` applies:
/// - `outputPath` of a command that writes must lie below the documents folder or the app's cache,
///   in every mode; of one that writes nowhere it is left out;
/// - the logo stays only where this app may read it (`local_reads`), else the document goes without
///   one (a logo picked before the pairing may lie anywhere; a missing logo must not stop a PDF);
/// - `company` must be an object and its `logoPath` text or null, and no other field may be named
///   like a path, so nothing the sidecar might read passes unchecked.
async fn checked_document(
    app: &AppHandle,
    picked: &PickedFiles,
    output: Output,
    payload: Value,
) -> Result<Value, String> {
    let logo_readable = match payload.pointer(LOGO_PATH).and_then(Value::as_str) {
        Some(logo) => allow_read(app, picked, &[logo]).await.is_ok(),
        None => true,
    };
    let ctx = context(app)?;
    checked_payload(
        payload,
        output,
        &[ctx.documents_root()?, ctx.cache_dir],
        logo_readable,
    )
}

fn checked_payload(
    mut payload: Value,
    output: Output,
    folders: &[PathBuf],
    logo_readable: bool,
) -> Result<Value, String> {
    if let Some(stray) = path_like_fields(&payload, "")
        .into_iter()
        .find(|field| !PATH_FIELDS.contains(&field.as_str()))
    {
        return Err(format!("Unbekanntes Pfadfeld in den Nutzdaten: {stray}"));
    }
    let Value::Object(fields) = &mut payload else {
        return Err("Die Nutzdaten des Belegs müssen ein Objekt sein.".to_owned());
    };
    match output {
        Output::Written => {
            let path = fields
                .get(OUTPUT_FIELD)
                .and_then(Value::as_str)
                .ok_or("Dem Beleg fehlt der Zielpfad (outputPath).")?;
            let checked = output_allowed(Path::new(path), folders)?;
            // The sidecar writes exactly the path that was checked.
            fields.insert(
                OUTPUT_FIELD.to_owned(),
                Value::String(checked.to_string_lossy().into_owned()),
            );
        }
        Output::Ignored => {
            fields.remove(OUTPUT_FIELD);
        }
    }
    match fields.get_mut(COMPANY_FIELD) {
        None => {}
        Some(Value::Object(company)) => match company.get_mut(LOGO_FIELD) {
            None | Some(Value::Null) => {}
            Some(logo @ Value::String(_)) => {
                if !logo_readable {
                    *logo = Value::Null;
                }
            }
            Some(_) => return Err("Der Logo-Pfad in den Nutzdaten muss Text sein.".to_owned()),
        },
        Some(_) => {
            return Err("Die Firmendaten in den Nutzdaten müssen ein Objekt sein.".to_owned())
        }
    }
    Ok(payload)
}

/// The dotted names of the fields of `value` (in objects and lists) whose name says path or file.
fn path_like_fields(value: &Value, parent: &str) -> Vec<String> {
    let children: Vec<(String, &Value)> = match value {
        Value::Object(fields) => fields
            .iter()
            .map(|(name, child)| (name.clone(), child))
            .collect(),
        Value::Array(items) => items
            .iter()
            .enumerate()
            .map(|(i, child)| (i.to_string(), child))
            .collect(),
        _ => return Vec::new(),
    };
    children
        .into_iter()
        .flat_map(|(name, child)| {
            let dotted = if parent.is_empty() {
                name.clone()
            } else {
                format!("{parent}.{name}")
            };
            let own = is_path_like(&name).then(|| dotted.clone());
            own.into_iter().chain(path_like_fields(child, &dotted))
        })
        .collect()
}

fn is_path_like(name: &str) -> bool {
    let lower = name.to_lowercase();
    !NOT_PATH_LIKE_ENDINGS
        .iter()
        .any(|ending| lower.ends_with(ending))
        && PATH_LIKE_ENDINGS
            .iter()
            .any(|ending| lower.ends_with(ending))
}

/// The path the sidecar writes: `output` as written, made of the parts that were checked (no `.` or
/// `..`; `checked_inside` resolves it only to decide). Not the resolved path: a documents folder on a
/// mapped drive would come back as a share, which paired gates refuse by its text, and the stored
/// `pdf_path` would change its spelling.
fn output_allowed(output: &Path, folders: &[PathBuf]) -> Result<PathBuf, String> {
    if checked_inside(output, folders).is_none() {
        return Err(format!(
            "Zettel schreibt Belege nur in den Dokumente-Ordner, nicht nach {}.",
            output.display()
        ));
    }
    Ok(output.components().collect())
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
    let payload = checked_document(&app, &picked, Output::Written, payload).await?;
    on_sidecar(app, |sidecar| sidecar.generate_invoice(payload)).await
}

#[tauri::command]
pub async fn generate_offer(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    payload: Value,
) -> Result<Value, String> {
    let payload = checked_document(&app, &picked, Output::Written, payload).await?;
    on_sidecar(app, |sidecar| sidecar.generate_offer(payload)).await
}

#[tauri::command]
pub async fn generate_reminder(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    payload: Value,
) -> Result<Value, String> {
    let payload = checked_document(&app, &picked, Output::Written, payload).await?;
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
    let payload = checked_document(&app, &picked, Output::Ignored, payload).await?;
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
    let payload = checked_document(&app, &picked, Output::Ignored, payload).await?;
    on_sidecar(app, |sidecar| sidecar.render_document_html(payload)).await
}

#[tauri::command]
pub async fn generate_xrechnung(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    payload: Value,
) -> Result<Value, String> {
    let payload = checked_document(&app, &picked, Output::Written, payload).await?;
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
            checked_payload(payload, Output::Ignored, &folders, readable).unwrap()
        };

        assert_eq!(document(&logo).pointer(LOGO_PATH), Some(&json!(logo)));
        assert_eq!(document(&secret).pointer(LOGO_PATH), Some(&Value::Null));
        assert_eq!(document(&secret)["company"]["name"], "Firma");
    }

    #[test]
    fn a_document_whose_paths_hide_in_other_shapes_or_fields_is_refused() {
        let folders = [PathBuf::from("C:/Zettel")];
        let refused =
            |payload: Value| checked_payload(payload, Output::Ignored, &folders, true).is_err();

        assert!(refused(json!(["C:/geheim.txt"])));
        assert!(refused(
            json!({ "company": [["logoPath", "C:/geheim.txt"]] })
        ));
        assert!(refused(json!({ "company": { "logoPath": 1 } })));
        assert!(refused(
            json!({ "company": { "logoPath": ["C:/geheim.txt"] } })
        ));
        assert!(refused(
            json!({ "company": { "logoPath": { "path": "C:/geheim.txt" } } })
        ));
        assert!(refused(
            json!({ "invoice": { "attachmentFile": "C:/geheim.txt" } })
        ));
        assert!(refused(
            json!({ "items": [{ "imageUrl": "file:///C:/geheim.png" }] })
        ));
        assert!(!refused(
            json!({ "company": { "logoPath": null }, "settings": { "pdf_profile": "x" } })
        ));
    }

    #[test]
    fn the_sidecar_writes_the_path_that_was_checked_as_it_was_written() {
        let dir = TempDir::new("sidecar-output-checked");
        let documents = dir.path().join("Zettel");
        fs::create_dir_all(&documents).unwrap();
        let folders = [documents.clone()];
        // Written as the webview might, with a `.` the checked path no longer has.
        let wanted = documents
            .join(".")
            .join("Rechnungen")
            .join("RE-2026-0001.pdf");

        let checked = checked_payload(
            json!({ "outputPath": wanted }),
            Output::Written,
            &folders,
            true,
        )
        .unwrap();

        assert_eq!(
            checked[OUTPUT_FIELD],
            json!(documents.join("Rechnungen").join("RE-2026-0001.pdf"))
        );
    }

    #[test]
    fn every_command_that_writes_its_document_checks_the_output_path() {
        let source = include_str!("sidecar.rs");
        for (command, output) in [
            ("generate_invoice", "Output::Written"),
            ("generate_offer", "Output::Written"),
            ("generate_reminder", "Output::Written"),
            ("generate_xrechnung", "Output::Written"),
            ("generate_pdf_preview", "Output::Ignored"),
            ("render_document_html", "Output::Ignored"),
        ] {
            let body = &source[source.find(&format!("pub async fn {command}(")).unwrap()..];
            let body = &body[..body.find("\n}\n").unwrap()];
            assert!(
                body.contains(output),
                "{command} takes its document as {output}"
            );
        }
    }

    #[test]
    fn a_path_field_is_named_as_zettel_host_names_it() {
        let host = include_str!("../host/src/path_rules.rs");
        let list = |name: &str| {
            let start = host
                .find(&format!("pub const {name}: &[&str] = &["))
                .unwrap();
            let list = &host[start..start + host[start..].find("];").unwrap()];
            list.split('"')
                .skip(1)
                .step_by(2)
                .map(str::to_owned)
                .collect::<Vec<_>>()
        };
        assert_eq!(list("PATH_LIKE_ENDINGS"), PATH_LIKE_ENDINGS);
        assert_eq!(list("NOT_PATH_LIKE_ENDINGS"), NOT_PATH_LIKE_ENDINGS);
    }

    #[test]
    fn only_a_writing_command_keeps_the_output_path() {
        let folders = [PathBuf::from("C:/Zettel")];
        let document = json!({ "outputPath": "C:/Windows/evil.bat", "invoice": {} });

        let read = checked_payload(document.clone(), Output::Ignored, &folders, true).unwrap();
        assert_eq!(read.get(OUTPUT_FIELD), None);
        assert!(checked_payload(document, Output::Written, &folders, true).is_err());
        assert!(
            checked_payload(json!({ "invoice": {} }), Output::Written, &folders, true).is_err()
        );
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
            assert!(
                output_allowed(&inside, &folders).is_ok(),
                "{}",
                inside.display()
            );
        }
        for outside in [
            documents.join("..").join("evil.bat"),
            documents
                .join("fehlt")
                .join("..")
                .join("..")
                .join("evil.bat"),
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

        assert!(output_allowed(Path::new(r"\\nas\home\Zettel\Rechnungen\a.pdf"), &folders).is_ok());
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
