//! The \`Eingang\` folder below the documents root. Receipts that land there (put
//! there by hand, synced from a phone, or dropped onto Zettel several at once)
//! wait as "zu erfassen" until an expense is saved from them, which removes
//! them, or until they are set aside into \`Eingang/Aussortiert\`.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use crate::fs_export::{file_mtime, first_free_path, move_file, resolved, sanitize_segment};
use crate::tenants::active_documents_root_for;

pub(crate) const INBOX_DIR: &str = "Eingang";
const SET_ASIDE_DIR: &str = "Aussortiert";
const DEFAULT_STEM: &str = "beleg";

/// What Zettel can read as a receipt: PDFs, e-invoice XML and images the
/// operating system's text recognition decodes. Mirrors \`RECEIPT_EXTENSIONS\`
/// in src/lib/expense-documents.ts.
const RECEIPT_EXTENSIONS: [&str; 10] = [
    "pdf", "xml", "png", "jpg", "jpeg", "tif", "tiff", "heic", "heif", "webp",
];

/// Names sync clients, browsers and Office give files they are still writing.
const UNFINISHED_SUFFIXES: [&str; 4] = [".tmp", ".part", ".crdownload", ".download"];

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InboxFile {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified_unix: u64,
}

fn inbox_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(active_documents_root_for(app)?.join(INBOX_DIR))
}

/// Created only when something goes in or the user opens it, so reading the
/// list leaves no empty folder in every documents root.
fn created_inbox_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = inbox_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Eingangsordner nicht anlegbar: {e}"))?;
    Ok(dir)
}

/// Opens the folder, created on first use, in the file manager. Opened from
/// here because a tenant's documents root may lie outside the opener's scope.
#[tauri::command]
pub async fn open_inbox_folder(app: AppHandle) -> Result<(), String> {
    let dir = created_inbox_dir(&app)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_inbox(app: AppHandle) -> Result<Vec<InboxFile>, String> {
    let dir = inbox_dir(&app)?;
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    list(&dir)
}

/// Copies dropped files into the folder; returns the new paths. Files Zettel
/// cannot read, and files already lying in the folder, are skipped.
#[tauri::command]
pub async fn add_to_inbox(app: AppHandle, paths: Vec<String>) -> Result<Vec<String>, String> {
    add(&created_inbox_dir(&app)?, &paths)
}

/// Whether `path` is a receipt lying in the folder, e.g. one dragged from there onto Zettel.
#[tauri::command]
pub async fn inbox_contains(app: AppHandle, path: String) -> Result<bool, String> {
    Ok(checked_inbox_file(&inbox_dir(&app)?, Path::new(&path)).is_ok())
}

/// Called once an expense holds its own copy of the receipt.
#[tauri::command]
pub async fn remove_inbox_file(app: AppHandle, path: String) -> Result<(), String> {
    let file = checked_inbox_file(&inbox_dir(&app)?, Path::new(&path))?;
    fs::remove_file(&file).map_err(|e| format!("Beleg nicht entfernbar: {e}"))
}

/// Nothing is deleted: the user empties \`Aussortiert\` when they want to.
#[tauri::command]
pub async fn set_aside_inbox_file(app: AppHandle, path: String) -> Result<String, String> {
    set_aside(&inbox_dir(&app)?, Path::new(&path))
}

fn is_receipt(path: &Path) -> bool {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    let lower = name.to_lowercase();
    let unfinished = name.starts_with('.')
        || name.starts_with("~$")
        || UNFINISHED_SUFFIXES.iter().any(|s| lower.ends_with(s));
    let readable = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| RECEIPT_EXTENSIONS.contains(&e.to_lowercase().as_str()));
    readable && !unfinished
}

fn list(dir: &Path) -> Result<Vec<InboxFile>, String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("Eingangsordner nicht lesbar: {e}"))?;
    // `file_type` does not follow links: a link could be listed but never removed or set aside.
    let mut files: Vec<InboxFile> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|t| t.is_file()))
        .map(|entry| entry.path())
        .filter(|path| is_receipt(path))
        .map(|path| InboxFile {
            name: path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            size: path.metadata().map(|m| m.len()).unwrap_or(0),
            modified_unix: file_mtime(&path),
            path: path.to_string_lossy().into_owned(),
        })
        .collect();
    files.sort_by(|a, b| {
        a.modified_unix
            .cmp(&b.modified_unix)
            .then(a.name.cmp(&b.name))
    });
    Ok(files)
}

fn add(dir: &Path, paths: &[String]) -> Result<Vec<String>, String> {
    let mut added = Vec::new();
    let inbox = resolved(dir);
    for source in paths.iter().map(Path::new) {
        let already_inside = resolved(source).parent() == Some(inbox.as_path());
        if !source.is_file() || !is_receipt(source) || already_inside {
            continue;
        }
        let destination = free_name_in(dir, source);
        fs::copy(source, &destination)
            .map_err(|e| format!("{} nicht übernommen: {e}", source.display()))?;
        added.push(destination.to_string_lossy().into_owned());
    }
    Ok(added)
}

fn free_name_in(dir: &Path, source: &Path) -> PathBuf {
    let stem = source
        .file_stem()
        .and_then(|s| s.to_str())
        .map(sanitize_segment)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_STEM.to_string());
    let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("pdf");
    first_free_path(dir, &stem, ext)
}

/// Only a receipt lying directly in the inbox, never a path the webview made up.
fn checked_inbox_file(dir: &Path, path: &Path) -> Result<PathBuf, String> {
    let file = resolved(path);
    let in_inbox = file.parent() == Some(resolved(dir).as_path());
    if !(in_inbox && file.is_file() && is_receipt(&file)) {
        return Err(format!("Kein Beleg im Eingangsordner: {}", path.display()));
    }
    Ok(file)
}

fn set_aside(dir: &Path, path: &Path) -> Result<String, String> {
    let file = checked_inbox_file(dir, path)?;
    let aside = dir.join(SET_ASIDE_DIR);
    fs::create_dir_all(&aside).map_err(|e| e.to_string())?;
    let destination = free_name_in(&aside, &file);
    move_file(&file, &destination).map_err(|e| format!("Beleg nicht verschiebbar: {e}"))?;
    Ok(destination.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    fn touch(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, b"x").unwrap();
    }

    #[test]
    fn the_list_holds_readable_receipts_and_skips_unfinished_and_other_files() {
        let dir = TempDir::new("inbox-list");
        for name in [
            "Rechnung.PDF",
            "foto.jpg",
            "x.xml",
            "notiz.txt",
            "~$tmp.pdf",
            "laden.pdf.part",
            ".hidden.pdf",
        ] {
            touch(&dir.path().join(name));
        }
        touch(&dir.path().join(SET_ASIDE_DIR).join("alt.pdf"));

        let mut names: Vec<String> = list(dir.path())
            .unwrap()
            .into_iter()
            .map(|f| f.name)
            .collect();
        names.sort();

        assert_eq!(names, ["Rechnung.PDF", "foto.jpg", "x.xml"]);
    }

    #[test]
    fn adding_copies_readable_files_under_free_names() {
        let dir = TempDir::new("inbox-add");
        let inbox = dir.path().join("Eingang");
        fs::create_dir_all(&inbox).unwrap();
        let source = dir.path().join("Download").join("scan.pdf");
        let other = dir.path().join("Download").join("liesmich.txt");
        touch(&source);
        touch(&other);
        let paths = [
            source.to_string_lossy().into_owned(),
            other.to_string_lossy().into_owned(),
        ];

        let first = add(&inbox, &paths).unwrap();
        let second = add(&inbox, &paths[..1]).unwrap();

        assert_eq!(first.len(), 1);
        assert!(first[0].ends_with("scan.pdf"));
        assert!(second[0].ends_with("scan-2.pdf"));
        assert!(source.is_file(), "the original stays where it was");
    }

    #[test]
    fn a_file_already_in_the_inbox_is_not_copied_again() {
        let dir = TempDir::new("inbox-readd");
        let inbox = dir.path().join("Eingang");
        let inside = inbox.join("scan.pdf");
        touch(&inside);

        let added = add(&inbox, &[inside.to_string_lossy().into_owned()]).unwrap();

        assert!(added.is_empty());
        assert_eq!(list(&inbox).unwrap().len(), 1);
    }

    #[test]
    fn only_files_directly_in_the_inbox_can_be_removed_or_set_aside() {
        let dir = TempDir::new("inbox-check");
        let inbox = dir.path().join("Eingang");
        let inside = inbox.join("beleg.pdf");
        let outside = dir.path().join("Rechnungen").join("RE-1.pdf");
        let escape = inbox.join("..").join("Rechnungen").join("RE-1.pdf");
        touch(&inside);
        touch(&outside);

        assert!(checked_inbox_file(&inbox, &outside).is_err());
        assert!(checked_inbox_file(&inbox, &escape).is_err());
        assert!(checked_inbox_file(&inbox, &inbox.join("fehlt.pdf")).is_err());
        assert_eq!(
            checked_inbox_file(&inbox, &inside).unwrap(),
            resolved(&inside)
        );
    }

    #[test]
    fn setting_aside_moves_the_receipt_out_of_the_list() {
        let dir = TempDir::new("inbox-aside");
        let inbox = dir.path().join("Eingang");
        let receipt = inbox.join("beleg.pdf");
        touch(&receipt);

        let moved = set_aside(&inbox, &receipt).unwrap();

        assert!(!receipt.exists());
        assert!(Path::new(&moved).is_file());
        assert!(list(&inbox).unwrap().is_empty());
    }
}
