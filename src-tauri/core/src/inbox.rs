//! The `Eingang` folder, read without Tauri (spike S3: `list_inbox` only).
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::Serialize;

use crate::Context;

pub const INBOX_DIR: &str = "Eingang";

/// What Zettel can read as a receipt: PDFs, e-invoice XML and images the
/// operating system's text recognition decodes. Mirrors \`RECEIPT_EXTENSIONS\`
/// in src/lib/expense-documents.ts.
pub const RECEIPT_EXTENSIONS: [&str; 10] = [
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

pub fn list_inbox(ctx: &Context) -> Result<Vec<InboxFile>, String> {
    let dir = ctx.documents_root.join(INBOX_DIR);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    list(&dir)
}

pub fn file_mtime(path: &Path) -> u64 {
    path.metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn is_receipt(path: &Path) -> bool {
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

pub fn list(dir: &Path) -> Result<Vec<InboxFile>, String> {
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
