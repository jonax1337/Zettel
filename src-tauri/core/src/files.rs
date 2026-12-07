//! Files of the data set below the documents root: imported receipts and
//! filing protocols, the version chain of generated PDFs, and the draft PDF
//! previews in the cache directory. Paths come from a [`Context`], never from
//! Tauri, so the desktop app and `zettel-host` share this code.

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::paths::simplify;
use crate::Context;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const INCOMING_INVOICES_DIR: &str = "Eingangsrechnungen";
/// Receipts of Vorgänge (other income and expenses, private movements, tax payments), one folder per year of payment.
pub const TRANSACTION_DOCUMENTS_DIR: &str = "Vorgaenge";
/// Protocols of filed tax returns, below the documents root.
pub const TAX_FILINGS_DIR: &str = "Steuer";
/// The company logo, below the documents root; a server keeps the logos uploaded to it there too.
pub const LOGO_DIR: &str = "Logo";
const LOGO_STEM: &str = "Logo";
const LOGO_HASH_DIGITS: usize = 16;
/// What `logo_extension` names a logo.
const LOGO_EXTENSIONS: [&str; 3] = ["png", "jpg", "svg"];
/// How far into a file the root element of an SVG may start (comments, a doctype or an XML
/// declaration can come first); `invoice/logo.py` in the sidecar takes the same rule.
const SVG_SNIFF_BYTES: usize = 64 * 1024;
const VAT_RETURNS_DIR: &str = "UStVA";
const EUER_RETURNS_DIR: &str = "EUER";
const ANNUAL_VAT_RETURNS_DIR: &str = "USt";
const RECAPITULATIVE_STATEMENTS_DIR: &str = "ZM";
const DEFAULT_PROTOCOL_STEM: &str = "protokoll";
const VERSIONS_DIR: &str = "Versionen";
/// Separates the PDF's own name from the mtime in archived file names.
const VERSION_SEPARATOR: &str = "__";
const DEFAULT_IMPORT_STEM: &str = "eingangsrechnung";
const DEFAULT_TRANSACTION_DOCUMENT_STEM: &str = "beleg";
const DEFAULT_ARCHIVE_STEM: &str = "rechnung";
const DEFAULT_EXTENSION: &str = "pdf";

/// The return a filing protocol belongs to; each has its folder below `Steuer/`.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FilingForm {
    Ustva,
    Euer,
    /// The Umsatzsteuererklärung for a year.
    Ust,
    /// A Zusammenfassende Meldung; its protocols go by the year of the period.
    Zm,
}

impl FilingForm {
    fn dir(self) -> &'static str {
        match self {
            FilingForm::Ustva => VAT_RETURNS_DIR,
            FilingForm::Euer => EUER_RETURNS_DIR,
            FilingForm::Ust => ANNUAL_VAT_RETURNS_DIR,
            FilingForm::Zm => RECAPITULATIVE_STATEMENTS_DIR,
        }
    }
}

/// Copies the protocol of a filed return to `Steuer/<form>/<year>/` below the
/// documents root and returns its path relative to that root, with forward
/// slashes: the filing row keeps it relative, so a moved root or a restore
/// does not break it, and the append-only row never needs repointing.
pub fn import_filing_protocol(
    ctx: &Context,
    src_path: &str,
    form: FilingForm,
    year: i32,
) -> Result<String, String> {
    let documents_root = ctx.documents_root()?;
    import_protocol(Path::new(src_path), &documents_root, form, year)
}

fn import_protocol(
    src: &Path,
    documents_root: &Path,
    form: FilingForm,
    year: i32,
) -> Result<String, String> {
    if !src.is_file() {
        return Err(format!("Quelldatei nicht gefunden: {}", src.display()));
    }
    let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    let destination = new_protocol_path(documents_root, form, year, stem, extension_of(src))?;
    fs::copy(src, &destination).map_err(|e| e.to_string())?;
    relative_to_root(&destination, documents_root)
}

/// A free path for a filing protocol in `Steuer/<form>/<year>/`, with that
/// folder created.
pub fn new_protocol_path(
    documents_root: &Path,
    form: FilingForm,
    year: i32,
    stem: &str,
    ext: &str,
) -> Result<PathBuf, String> {
    let dest_dir = documents_root
        .join(TAX_FILINGS_DIR)
        .join(form.dir())
        .join(year.to_string());
    fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
    let stem = Some(sanitize_segment(stem))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_PROTOCOL_STEM.to_string());
    Ok(first_free_path(&dest_dir, &stem, ext))
}

/// The path below the documents root with forward slashes, as filing rows keep it.
pub fn relative_to_root(path: &Path, documents_root: &Path) -> Result<String, String> {
    let relative = path
        .strip_prefix(documents_root)
        .map_err(|e| e.to_string())?;
    Ok(relative.to_string_lossy().replace('\\', "/"))
}

/// Copy an incoming receipt (PDF, e-invoice XML or image) into the active DB's
/// Eingangsrechnungen/ folder, keeping its extension.
/// Returns the final destination path. On filename collisions, appends `-2`,
/// `-3`, etc. — never overwrites an existing file. `vendor_slug` is an
/// optional sub-folder for organization.
pub fn import_expense_pdf(
    ctx: &Context,
    src_path: &str,
    vendor_slug: Option<&str>,
) -> Result<String, String> {
    let incoming_root = ctx.documents_root()?.join(INCOMING_INVOICES_DIR);
    let destination = import_pdf(Path::new(src_path), &incoming_root, vendor_slug)?;
    Ok(path_string(&destination))
}

fn import_pdf(
    src: &Path,
    incoming_root: &Path,
    vendor_slug: Option<&str>,
) -> Result<PathBuf, String> {
    let vendor_dir = vendor_slug.map(sanitize_segment).filter(|s| !s.is_empty());
    let dest_dir = match vendor_dir {
        Some(vendor) => incoming_root.join(vendor),
        None => incoming_root.to_path_buf(),
    };
    copy_receipt(src, &dest_dir, DEFAULT_IMPORT_STEM)
}

/// Copy the receipt of a Vorgang (PDF, e-invoice XML or image) into
/// `Vorgaenge/<year>/`, `year` being the year of its payment, keeping its
/// extension. Returns the final destination path; never overwrites.
pub fn import_transaction_document(
    ctx: &Context,
    src_path: &str,
    year: i32,
) -> Result<String, String> {
    let documents_root = ctx.documents_root()?;
    let destination = import_transaction_receipt(Path::new(src_path), &documents_root, year)?;
    Ok(path_string(&destination))
}

fn import_transaction_receipt(
    src: &Path,
    documents_root: &Path,
    year: i32,
) -> Result<PathBuf, String> {
    let dest_dir = documents_root
        .join(TRANSACTION_DOCUMENTS_DIR)
        .join(year.to_string());
    copy_receipt(src, &dest_dir, DEFAULT_TRANSACTION_DOCUMENT_STEM)
}

/// Copies `src` into `dest_dir` under a name that is still free there.
fn copy_receipt(src: &Path, dest_dir: &Path, default_stem: &str) -> Result<PathBuf, String> {
    if !src.is_file() {
        return Err(format!("Quelldatei nicht gefunden: {}", src.display()));
    }
    fs::create_dir_all(dest_dir).map_err(|e| e.to_string())?;
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .map(sanitize_segment)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_stem.to_string());
    let destination = first_free_receipt_path(dest_dir, &stem, extension_of(src));
    fs::copy(src, &destination).map_err(|e| e.to_string())?;
    Ok(destination)
}

/// Like `first_free_path`, but a PDF and an XML of the same stem count as one
/// name: an XML next to a PDF reads as that PDF's XRechnung (year archive), so
/// two receipts must never pair up by accident.
fn first_free_receipt_path(dir: &Path, base: &str, ext: &str) -> PathBuf {
    let partner = match ext.to_ascii_lowercase().as_str() {
        "pdf" => Some("xml"),
        "xml" => Some("pdf"),
        _ => None,
    };
    let taken = |candidate: &Path| {
        candidate.exists() || partner.is_some_and(|other| candidate.with_extension(other).exists())
    };
    let mut candidate = dir.join(format!("{base}.{ext}"));
    let mut n = 2u32;
    while taken(&candidate) {
        candidate = dir.join(format!("{base}-{n}.{ext}"));
        n += 1;
    }
    candidate
}

#[derive(Serialize)]
pub struct PdfVersion {
    pub path: String,
    #[serde(rename = "modifiedUnix")]
    pub modified_unix: u64,
    pub current: bool,
}

/// Archive an existing generated PDF before it gets overwritten, so every
/// generation is preserved (audit trail for invoices paid in steps). Moves
/// `<dir>/<name>.pdf` to `<dir>/Versionen/<name>__<mtime_epoch>.pdf`. Returns
/// the archived path, or None if there was nothing to archive.
///
/// `previous` is the PDF path the document stored so far. When it lies in
/// another folder (written before the documents root moved), that PDF and
/// its archived versions move into `path`'s `Versionen/` as well; left
/// behind, nothing would reference them any more, so they would drop out of
/// the version list and out of every later backup.
pub fn archive_pdf_version(path: &str, previous: Option<&str>) -> Result<Option<String>, String> {
    let target = Path::new(path);
    let archived = archive_pdf(target)?;
    if let Some(previous) = previous.filter(|p| !p.is_empty()) {
        adopt_pdf_versions(Path::new(previous), target)?;
    }
    Ok(archived.map(|p| path_string(&p)))
}

fn archive_pdf(src: &Path) -> Result<Option<PathBuf>, String> {
    if !src.is_file() {
        return Ok(None);
    }
    let versions_dir = parent_dir(src)?.join(VERSIONS_DIR);
    fs::create_dir_all(&versions_dir).map_err(|e| e.to_string())?;

    let stem = file_stem(src).unwrap_or(DEFAULT_ARCHIVE_STEM);
    let archived_stem = format!("{stem}{VERSION_SEPARATOR}{}", file_mtime(src));
    let destination = first_free_path(&versions_dir, &archived_stem, extension_of(src));
    fs::rename(src, &destination).map_err(|e| e.to_string())?;
    Ok(Some(destination))
}

/// Puts an archived PDF back in place after the generation that was to
/// replace it failed, so the path the document stores keeps pointing at a
/// file. Whatever the failed generation left at `path` is replaced.
pub fn restore_pdf_version(archived: &str, path: &str) -> Result<(), String> {
    move_file(Path::new(archived), Path::new(path)).map_err(|e| e.to_string())
}

/// Moves `previous` and its archived versions into the `Versionen/` folder
/// next to `target`, named after `target` and keeping their mtime suffix.
/// Every file is attempted; the ones that fail stay where they are.
fn adopt_pdf_versions(previous: &Path, target: &Path) -> Result<(), String> {
    if is_same_dir(parent_dir(previous)?, parent_dir(target)?) {
        return Ok(());
    }
    let versions_dir = parent_dir(target)?.join(VERSIONS_DIR);
    let target_stem = file_stem(target).unwrap_or(DEFAULT_ARCHIVE_STEM);
    let previous_stem = file_stem(previous).unwrap_or_default();
    let mut failures = Vec::new();
    for version in pdf_versions(previous)? {
        let source = PathBuf::from(&version.path);
        let suffix = if version.current {
            format!("{VERSION_SEPARATOR}{}", version.modified_unix)
        } else {
            file_stem(&source)
                .and_then(|stem| stem.strip_prefix(previous_stem))
                .unwrap_or_default()
                .to_string()
        };
        let moved = fs::create_dir_all(&versions_dir).and_then(|()| {
            let destination = first_free_path(
                &versions_dir,
                &format!("{target_stem}{suffix}"),
                extension_of(&source),
            );
            move_file(&source, &destination)
        });
        if let Err(e) = moved {
            failures.push(format!("{}: {e}", source.display()));
        }
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(failures.join("; "))
    }
}

/// Paths that do not exist (yet) are compared as written.
fn is_same_dir(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

/// Renames, or copies and deletes when `destination` is on another volume.
pub fn move_file(source: &Path, destination: &Path) -> io::Result<()> {
    if fs::rename(source, destination).is_ok() {
        return Ok(());
    }
    fs::copy(source, destination)?;
    fs::remove_file(source)
}

/// List all preserved versions of a generated PDF (current + archived),
/// newest first. `path` is the canonical `<dir>/<name>.pdf`.
pub fn list_pdf_versions(path: &str) -> Result<Vec<PdfVersion>, String> {
    pdf_versions(Path::new(path))
}

pub fn pdf_versions(src: &Path) -> Result<Vec<PdfVersion>, String> {
    let dir = parent_dir(src)?;
    let mut versions = Vec::new();
    if src.is_file() {
        versions.push(pdf_version(src, true));
    }
    if let Some(stem) = file_stem(src).filter(|s| !s.is_empty()) {
        versions.extend(archived_versions(&dir.join(VERSIONS_DIR), stem)?);
    }
    versions.sort_by_key(|v| std::cmp::Reverse(v.modified_unix));
    Ok(versions)
}

fn archived_versions(versions_dir: &Path, stem: &str) -> Result<Vec<PdfVersion>, String> {
    let entries = match fs::read_dir(versions_dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let prefix = format!("{stem}{VERSION_SEPARATOR}");
    let versions = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file())
        .filter(|path| is_archived_version(path, &prefix))
        .map(|path| pdf_version(&path, false))
        .collect();
    Ok(versions)
}

fn is_archived_version(path: &Path, prefix: &str) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with(prefix) && name.to_lowercase().ends_with(".pdf"))
}

fn pdf_version(path: &Path, current: bool) -> PdfVersion {
    PdfVersion {
        path: path_string(path),
        modified_unix: file_mtime(path),
        current,
    }
}

pub fn file_mtime(path: &Path) -> u64 {
    path.metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Copies the logo the user picked to `Logo/Logo-<hash>.<ext>` below the documents root and returns
/// that path, as a server does with an uploaded logo: the settings then name a file Zettel keeps, and
/// the sidecar is never handed a path elsewhere for it. Only a PNG, JPEG or SVG by its content. No
/// other logo goes here: until the settings are saved, the logo they name is still the one in use.
pub fn import_logo(ctx: &Context, src_path: &str) -> Result<String, String> {
    let data = fs::read(src_path).map_err(|e| format!("Logo nicht lesbar: {src_path}: {e}"))?;
    let ext = logo_extension(&data).ok_or("Das Logo ist kein PNG-, JPG- oder SVG-Bild.")?;
    let dir = ctx.documents_root()?.join(LOGO_DIR);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let hash = format!("{:x}", Sha256::digest(&data));
    let logo = dir.join(format!("{LOGO_STEM}-{}.{ext}", &hash[..LOGO_HASH_DIGITS]));
    if !logo.is_file() {
        fs::write(&logo, &data).map_err(|e| format!("Logo nicht gespeichert: {e}"))?;
    }
    Ok(path_string(&logo))
}

/// Deletes the logo the settings named before a save replaced it, when `import_logo` made it:
/// `Logo/Logo-<hash>.<ext>` below this documents root. `replaced` is compared by its text and never
/// resolved or opened (a share path would contact the share); what goes is the file of that name in
/// this root's `Logo/`. No other logo goes: one there may be the logo of another machine that syncs
/// the documents folder with data of its own, or one picked and not saved.
pub fn remove_replaced_logo(ctx: &Context, replaced: &str) -> Result<(), String> {
    let logos = ctx.documents_root()?.join(LOGO_DIR);
    let Some(name) = replaced_logo_name(&logos, Path::new(replaced)) else {
        return Ok(());
    };
    match fs::remove_file(logos.join(name)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            eprintln!("[files] the replaced logo stays: {replaced}: {e}");
        }
        _ => {}
    }
    Ok(())
}

fn replaced_logo_name<'a>(logos: &Path, replaced: &'a Path) -> Option<&'a std::ffi::OsStr> {
    let name = replaced.file_name()?;
    let hash = file_stem(Path::new(name))?.strip_prefix(&format!("{LOGO_STEM}-"))?;
    let made_here = hash.len() == LOGO_HASH_DIGITS
        && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        && Path::new(name)
            .extension()
            .is_some_and(|ext| LOGO_EXTENSIONS.iter().any(|known| ext == *known));
    (made_here && replaced.parent() == Some(logos)).then_some(name)
}

fn logo_extension(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("png");
    }
    if data.starts_with(b"\xff\xd8\xff") {
        return Some("jpg");
    }
    is_svg(data).then_some("svg")
}

/// Whether the first element of `data`, after an optional BOM, XML declaration, comments and
/// doctype, is `<svg`, starting within the first [`SVG_SNIFF_BYTES`]. The sidecar's `is_svg`
/// decides the same; both run the cases of `sidecar/tests/fixtures/svg-sniff.json`.
fn is_svg(data: &[u8]) -> bool {
    let head = &data[..data.len().min(SVG_SNIFF_BYTES)];
    let mut rest = head.strip_prefix(b"\xef\xbb\xbf").unwrap_or(head);
    loop {
        let text = rest.iter().position(|b| !b.is_ascii_whitespace());
        rest = &rest[text.unwrap_or(rest.len())..];
        let skipped = if rest.starts_with(b"<?") {
            after(rest, 2, b"?>")
        } else if rest.starts_with(b"<!--") {
            after(rest, 4, b"-->")
        } else if rest.starts_with(b"<!DOCTYPE") {
            after_doctype(rest)
        } else {
            return rest.starts_with(b"<svg")
                && rest
                    .get(4)
                    .is_some_and(|&b| b.is_ascii_whitespace() || b == b'>' || b == b'/');
        };
        match skipped {
            Some(next) => rest = next,
            None => return false,
        }
    }
}

/// What follows the first `end` at or after `start`.
fn after<'a>(data: &'a [u8], start: usize, end: &[u8]) -> Option<&'a [u8]> {
    let at = data
        .get(start..)?
        .windows(end.len())
        .position(|window| window == end)?;
    Some(&data[start + at + end.len()..])
}

/// What follows the doctype at the start of `data`; one with an internal subset ends after its `]`.
fn after_doctype(data: &[u8]) -> Option<&[u8]> {
    let close = data.iter().position(|&b| b == b'>' || b == b'[')?;
    if data[close] == b'>' {
        return Some(&data[close + 1..]);
    }
    after(after(data, close, b"]")?, 0, b">")
}

/// `<dir>/<base>.<ext>`, or `<dir>/<base>-<n>.<ext>` for the first free `n >= 2`.
pub fn first_free_path(dir: &Path, base: &str, ext: &str) -> PathBuf {
    let mut candidate = dir.join(format!("{base}.{ext}"));
    let mut n = 2u32;
    while candidate.exists() {
        candidate = dir.join(format!("{base}-{n}.{ext}"));
        n += 1;
    }
    candidate
}

fn parent_dir(path: &Path) -> Result<&Path, String> {
    path.parent()
        .ok_or_else(|| format!("Kein übergeordneter Ordner: {}", path.display()))
}

fn file_stem(path: &Path) -> Option<&str> {
    path.file_stem().and_then(|s| s.to_str())
}

fn extension_of(path: &Path) -> &str {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or(DEFAULT_EXTENSION)
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// The documents a draft PDF preview can be made of.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewKind {
    Invoice,
    Offer,
}

impl PreviewKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Invoice => "invoice",
            Self::Offer => "offer",
        }
    }

    fn file_label(self) -> &'static str {
        match self {
            Self::Invoice => "Rechnung",
            Self::Offer => "Angebot",
        }
    }
}

/// Where the previews live below the app's cache directory.
const PREVIEW_DIR: &str = "pdf-preview";
const PREVIEW_FILE_PREFIX: &str = "Vorschau";

/// The file a preview of the document is written to, `<cache>/pdf-preview/Vorschau-Rechnung-<id>.pdf`.
/// Never inside the documents root: a preview is not a document of the books and must not
/// end up in the PDF folders, their versions or a backup. The previews are removed when the
/// app starts and when it exits (`clear_pdf_previews`).
pub fn preview_pdf_path(ctx: &Context, kind: PreviewKind, id: i64) -> Result<PathBuf, String> {
    let dir = preview_dir(&ctx.cache_dir, &ctx.documents_root()?)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(fresh_preview_path(&dir, kind, id))
}

fn preview_dir(cache_dir: &Path, documents_root: &Path) -> Result<PathBuf, String> {
    cache_subdir(cache_dir, documents_root, PREVIEW_DIR, "Die Vorschau")
}

/// `name` below the cache directory, which must not lie in the documents root: what the cache
/// holds is no document of the books and must not reach their folders, versions or a backup.
pub fn cache_subdir(
    cache_dir: &Path,
    documents_root: &Path,
    name: &str,
    what: &str,
) -> Result<PathBuf, String> {
    let dir = cache_dir.join(name);
    if resolved(&dir).starts_with(resolved(documents_root)) {
        return Err(format!(
            "{what} kann nicht angelegt werden: der Cache-Ordner {} liegt im Dokumente-Ordner.",
            cache_dir.display()
        ));
    }
    Ok(dir)
}

/// `resolved` for a check whose answer decides where something is read or written: `None` for a
/// path that is relative or has `.` or `..` in it (in a part that does not exist yet they would stay
/// as written and only be applied by whoever uses the path), or of which nothing exists. What it
/// returns is the path to use, so the check and the use see the same one.
pub fn resolved_checked(path: &Path) -> Option<PathBuf> {
    let plain = path.is_absolute()
        && !path
            .components()
            .any(|part| matches!(part, Component::ParentDir | Component::CurDir));
    if !plain {
        return None;
    }
    let mut missing = Vec::new();
    let mut existing = path;
    let base = loop {
        match fs::canonicalize(existing) {
            Ok(canonical) => break simplify(canonical),
            Err(_) => {
                missing.push(existing.file_name()?);
                existing = existing.parent()?;
            }
        }
    };
    Some(missing.iter().rev().fold(base, |acc, name| acc.join(name)))
}

/// `path` with symlinks and `..` resolved as far as it exists; the rest is kept as written.
pub fn resolved(path: &Path) -> PathBuf {
    let mut missing = Vec::new();
    let mut existing = path;
    let base = loop {
        match fs::canonicalize(existing) {
            Ok(canonical) => break simplify(canonical),
            Err(_) => match (existing.parent(), existing.file_name()) {
                (Some(parent), Some(name)) => {
                    missing.push(name);
                    existing = parent;
                }
                _ => return path.to_path_buf(),
            },
        }
    };
    missing.iter().rev().fold(base, |acc, name| acc.join(name))
}

/// The file of this document's preview. Its earlier previews are removed; one that a viewer
/// still holds open (Windows locks the file) stays, and the new preview takes a free name
/// (`…-2.pdf`), so the leftovers of a locked file go with the next preview once it is closed.
fn fresh_preview_path(dir: &Path, kind: PreviewKind, id: i64) -> PathBuf {
    let stem = format!("{PREVIEW_FILE_PREFIX}-{}-{id}", kind.file_label());
    remove_previews_of(dir, &stem);
    first_free_path(dir, &stem, DEFAULT_EXTENSION)
}

/// Removes `<stem>.pdf` and the numbered `<stem>-<n>.pdf` that locked files left behind.
fn remove_previews_of(dir: &Path, stem: &str) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for path in entries.flatten().map(|entry| entry.path()) {
        if is_preview_of(&path, stem) {
            let _ = fs::remove_file(path);
        }
    }
}

fn is_preview_of(path: &Path, stem: &str) -> bool {
    let is_pdf = path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case(DEFAULT_EXTENSION));
    let Some(own_stem) = file_stem(path).filter(|_| is_pdf) else {
        return false;
    };
    own_stem == stem
        || own_stem
            .strip_prefix(stem)
            .and_then(|rest| rest.strip_prefix('-'))
            .is_some_and(|number| !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()))
}

/// Removes every preview. Runs when the app starts and exits, so no customer PDF stays in
/// the cache folder; a file a viewer still holds open stays until the next start.
pub fn clear_pdf_previews(ctx: &Context) {
    let cache_dir = &ctx.cache_dir;
    let dir = match ctx.documents_root() {
        Ok(documents_root) => match preview_dir(cache_dir, &documents_root) {
            Ok(dir) => dir,
            Err(_) => return,
        },
        Err(_) => cache_dir.join(PREVIEW_DIR),
    };
    clear_previews(&dir);
}

/// Removes every preview on request, for example once the business data they were made from
/// is wiped. A switch of tenant or sandbox restarts the app, whose start clears them.
pub fn discard_pdf_previews(ctx: &Context) {
    clear_pdf_previews(ctx);
}

fn clear_previews(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for path in entries.flatten().map(|entry| entry.path()) {
        if is_preview_file(&path) {
            let _ = fs::remove_file(path);
        }
    }
}

fn is_preview_file(path: &Path) -> bool {
    let named_like_a_preview = path
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with(PREVIEW_FILE_PREFIX));
    named_like_a_preview
        && path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case(DEFAULT_EXTENSION))
}

/// The file a preview that a connected app downloaded from its server is written to: in the
/// preview directory under the name the server gave it, so that opening, replacing and clearing it
/// are those of any preview. Only a name that is a preview's is taken (`open_pdf_preview` opens
/// nothing else), and an earlier download of the same preview is replaced like a new preview.
pub fn downloaded_preview_path(ctx: &Context, name: &str) -> Result<PathBuf, String> {
    let name = sanitize_segment(name);
    let named = Path::new(&name);
    let stem = file_stem(named).filter(|_| is_preview_file(named));
    let Some(stem) = stem else {
        return Err(format!("Das ist keine Vorschau-Datei: {name}"));
    };
    let dir = preview_dir(&ctx.cache_dir, &ctx.documents_root()?)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    remove_previews_of(&dir, stem);
    Ok(first_free_path(&dir, stem, DEFAULT_EXTENSION))
}

/// Where the host writes what an export (the year archive, the audit export) packs for a connected
/// app to download, below the cache directory: the one folder of the cache a device may name as the
/// target of `write_year_archive` (`archives` of the server's data directory).
pub const EXPORT_DIR: &str = "archives";

/// The file an export is written to, `<cache>/archives/<unique folder>/<filename>`. Each export gets a
/// folder of its own, so two apps exporting at once do not take each other's file. The server deletes
/// the folder once the app has fetched the file (`core-files.ts`, which relies on this layout), and
/// whatever is left is removed when the server starts and stops and on `discard_pdf_previews`.
pub fn export_target(ctx: &Context, filename: &str) -> Result<PathBuf, String> {
    let name = sanitize_segment(filename);
    if name.is_empty() {
        return Err(format!("Ungültiger Dateiname für den Export: {filename}"));
    }
    Ok(unique_dir(&export_dir(ctx)?)?.join(name))
}

/// A new, empty folder in `base` (made with its parents) that no other call of this process gets.
pub fn unique_dir(base: &Path) -> Result<PathBuf, String> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = base.join(format!(
        "{stamp:x}-{:x}-{:x}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Removes the exports left in the cache directory.
pub fn clear_exports(ctx: &Context) {
    if let Ok(dir) = export_dir(ctx) {
        clear_dir(&dir);
    }
}

fn export_dir(ctx: &Context) -> Result<PathBuf, String> {
    cache_subdir(
        &ctx.cache_dir,
        &ctx.documents_root()?,
        EXPORT_DIR,
        "Der Export",
    )
}

/// Removes the folder with everything in it; a file a program still holds open stays.
fn clear_dir(dir: &Path) {
    let _ = fs::remove_dir_all(dir);
}

/// The preview file at `path`, for the device to open: only a preview in the preview
/// directory of this data set, never another file the webview names.
pub fn preview_file(ctx: &Context, path: &str) -> Result<PathBuf, String> {
    let dir = preview_dir(&ctx.cache_dir, &ctx.documents_root()?)?;
    checked_preview_file(&dir, Path::new(path))
}

fn checked_preview_file(dir: &Path, path: &Path) -> Result<PathBuf, String> {
    let file = resolved(path);
    let in_preview_dir = file.parent() == Some(resolved(dir).as_path());
    if !(in_preview_dir && is_preview_file(&file) && file.is_file()) {
        return Err(format!("Das ist keine Vorschau-Datei: {}", path.display()));
    }
    Ok(file)
}

/// `s` made safe as a single path segment.
pub fn sanitize_segment(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect::<String>()
        .trim_matches(|c: char| c == '.' || c.is_whitespace())
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    fn a_day_old(path: &Path) {
        let a_day_ago = SystemTime::now() - std::time::Duration::from_secs(24 * 60 * 60);
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(a_day_ago)
            .unwrap();
    }

    #[test]
    fn a_picked_logo_is_copied_below_the_documents_root_by_its_content() {
        let dir = TempDir::new("logo-import");
        let ctx = context(&dir);
        let picked = dir.path().join("Bilder").join("firmenlogo.dat");
        fs::create_dir_all(picked.parent().unwrap()).unwrap();
        fs::write(&picked, PNG).unwrap();

        let logo = PathBuf::from(import_logo(&ctx, &picked.to_string_lossy()).unwrap());

        assert_eq!(
            logo.parent(),
            Some(ctx.documents_root().unwrap().join(LOGO_DIR).as_path())
        );
        assert_eq!(logo.extension().unwrap(), "png");
        assert_eq!(fs::read(&logo).unwrap(), PNG);
        let again = import_logo(&ctx, &picked.to_string_lossy()).unwrap();
        assert_eq!(PathBuf::from(again), logo);
    }

    #[test]
    fn a_file_that_is_no_image_is_no_logo() {
        let dir = TempDir::new("logo-import-text");
        let ctx = context(&dir);
        let text = dir.path().join("geheim.png");
        fs::write(&text, "Passwort hunter2").unwrap();

        assert!(import_logo(&ctx, &text.to_string_lossy()).is_err());
        assert!(!ctx
            .documents_root()
            .unwrap()
            .join(LOGO_DIR)
            .join("geheim.png")
            .exists());
        let svg = dir.path().join("logo.svg");
        fs::write(
            &svg,
            "\u{feff}\n<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"/>",
        )
        .unwrap();
        assert!(import_logo(&ctx, &svg.to_string_lossy())
            .unwrap()
            .ends_with(".svg"));
    }

    #[test]
    fn a_picked_logo_deletes_no_other_logo() {
        let dir = TempDir::new("logo-import-others");
        let ctx = context(&dir);
        let logos = ctx.documents_root().unwrap().join(LOGO_DIR);
        fs::create_dir_all(&logos).unwrap();
        // The saved settings' logo, one a second machine syncing this folder uses, and the user's own file.
        let saved = logos.join("Logo-00000000000000aa.png");
        let other_machine = logos.join("Logo-00000000000000bb.png");
        let own = logos.join("Firmenlogo.png");
        for path in [&saved, &other_machine, &own] {
            fs::write(path, PNG).unwrap();
            a_day_old(path);
        }
        let picked = dir.path().join("neu.png");
        fs::write(&picked, b"\x89PNG\r\n\x1a\nneu").unwrap();

        let logo = import_logo(&ctx, &picked.to_string_lossy()).unwrap();

        assert!(Path::new(&logo).is_file());
        assert!(saved.is_file() && other_machine.is_file() && own.is_file());
    }

    #[test]
    fn an_svg_is_known_by_its_root_element_as_the_sidecar_knows_it() {
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../sidecar/tests/fixtures/svg-sniff.json");
        let fixture: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(fixture).unwrap()).unwrap();
        let cases = fixture["cases"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let pad = usize::try_from(case["pad"].as_u64().unwrap()).unwrap();
            let content = format!(
                "{}{}{}",
                case["before"].as_str().unwrap(),
                "x".repeat(pad),
                case["after"].as_str().unwrap()
            );
            let svg = case["svg"].as_bool().unwrap();

            assert_eq!(is_svg(content.as_bytes()), svg, "{}", case["name"]);
            assert_eq!(
                logo_extension(content.as_bytes()) == Some("svg"),
                svg,
                "{}",
                case["name"]
            );
        }
    }

    #[test]
    fn a_save_deletes_the_logo_it_replaced_and_no_other() {
        let dir = TempDir::new("logo-replaced");
        let ctx = context(&dir);
        let logos = ctx.documents_root().unwrap().join(LOGO_DIR);
        fs::create_dir_all(&logos).unwrap();
        let replaced = logos.join("Logo-00000000000000aa.png");
        let other_machine = logos.join("Logo-00000000000000bb.png");
        let own = logos.join("Firmenlogo.png");
        let elsewhere = dir.path().join("Logo-00000000000000bb.png");
        for path in [&replaced, &other_machine, &own, &elsewhere] {
            fs::write(path, PNG).unwrap();
        }

        for kept in [
            path_string(&own),
            path_string(&elsewhere),
            format!(
                "{}/../{LOGO_DIR}/Logo-00000000000000bb.png",
                path_string(&logos)
            ),
            r"\\nas\zettel\Logo\Logo-00000000000000bb.png".to_string(),
            path_string(&logos.join("Logo-00000000000000cc.png")),
        ] {
            remove_replaced_logo(&ctx, &kept).unwrap();
        }
        assert!(
            replaced.is_file() && other_machine.is_file() && own.is_file() && elsewhere.is_file()
        );

        remove_replaced_logo(&ctx, &path_string(&replaced)).unwrap();

        assert!(!replaced.exists());
        assert!(other_machine.is_file() && own.is_file() && elsewhere.is_file());
    }

    #[test]
    fn a_replaced_logo_on_a_share_or_mapped_drive_is_known_by_its_text() {
        for root in [r"\\srv\home\jonas\Documents\Zettel", r"Z:\Zettel"] {
            let logos = Path::new(root).join(LOGO_DIR);
            let replaced = path_string(&logos.join("Logo-0123456789abcdef.svg"));

            assert_eq!(
                replaced_logo_name(&logos, Path::new(&replaced)),
                Some(std::ffi::OsStr::new("Logo-0123456789abcdef.svg"))
            );
            for not_made_here in [
                "Logo-0123456789ABCDEF.svg",
                "Logo-0123.png",
                "Logo-0123456789abcdef.gif",
            ] {
                let named = path_string(&logos.join(not_made_here));
                assert_eq!(
                    replaced_logo_name(&logos, Path::new(&named)),
                    None,
                    "{named}"
                );
            }
        }
    }

    #[test]
    fn a_checked_path_has_no_dots_and_is_resolved_through_what_exists() {
        let dir = TempDir::new("resolved-checked");
        let documents = dir.path().join("Zettel");
        fs::create_dir_all(&documents).unwrap();
        let real = resolved(&documents);

        assert_eq!(
            resolved_checked(&documents.join("Rechnungen").join("2026").join("a.pdf")),
            Some(real.join("Rechnungen").join("2026").join("a.pdf"))
        );
        // A `.` inside a path is no component in Rust; what comes back, and is used, has none.
        assert_eq!(
            resolved_checked(&documents.join(".").join("a.pdf")),
            Some(real.join("a.pdf"))
        );
        for unchecked in [
            documents
                .join("fehlt")
                .join("..")
                .join("..")
                .join("evil.bat"),
            PathBuf::from("Zettel/a.pdf"),
            PathBuf::from("./Zettel/a.pdf"),
        ] {
            assert_eq!(
                resolved_checked(&unchecked),
                None,
                "{}",
                unchecked.display()
            );
        }
    }

    #[test]
    fn sanitize_replaces_path_separators_and_trims_dots() {
        assert_eq!(sanitize_segment(" ../Müller: GmbH? "), "_Müller_ GmbH_");
        assert_eq!(sanitize_segment(".."), "");
    }

    #[test]
    fn sanitize_strips_dots_and_spaces_at_the_ends_in_any_order() {
        // Windows drops them at the end of a name, so what is left must not end in either.
        for (name, safe) in [
            ("a.exe .", "a.exe"),
            ("a.exe . .", "a.exe"),
            ("a.exe. ", "a.exe"),
            (" . a.pdf. . ", "a.pdf"),
            ("...", ""),
            (" . ", ""),
        ] {
            assert_eq!(sanitize_segment(name), safe, "{name:?}");
        }
    }

    #[test]
    fn import_protocol_copies_below_the_tax_folder_and_returns_a_relative_path() {
        let dir = TempDir::new("vat-protocol");
        let source = dir
            .path()
            .join("Download")
            .join("Übermittlungsprotokoll.pdf");
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::write(&source, b"%PDF").unwrap();
        let root = dir.path().join("Zettel");

        let first = import_protocol(&source, &root, FilingForm::Ustva, 2026).unwrap();
        let second = import_protocol(&source, &root, FilingForm::Ustva, 2026).unwrap();
        let euer = import_protocol(&source, &root, FilingForm::Euer, 2025).unwrap();
        let ust = import_protocol(&source, &root, FilingForm::Ust, 2025).unwrap();
        let zm = import_protocol(&source, &root, FilingForm::Zm, 2026).unwrap();

        assert_eq!(first, "Steuer/UStVA/2026/Übermittlungsprotokoll.pdf");
        assert_eq!(second, "Steuer/UStVA/2026/Übermittlungsprotokoll-2.pdf");
        assert_eq!(euer, "Steuer/EUER/2025/Übermittlungsprotokoll.pdf");
        assert_eq!(ust, "Steuer/USt/2025/Übermittlungsprotokoll.pdf");
        assert_eq!(zm, "Steuer/ZM/2026/Übermittlungsprotokoll.pdf");
        assert_eq!(fs::read(root.join(&first)).unwrap(), b"%PDF");
    }

    #[test]
    fn import_protocol_rejects_a_missing_source() {
        let dir = TempDir::new("vat-protocol-missing");
        let err = import_protocol(
            &dir.path().join("fehlt.pdf"),
            dir.path(),
            FilingForm::Ustva,
            2026,
        )
        .unwrap_err();
        assert!(err.contains("Quelldatei nicht gefunden"), "{err}");
    }

    #[test]
    fn first_free_path_counts_up_from_two() {
        let dir = TempDir::new("free-path");
        assert_eq!(
            first_free_path(dir.path(), "a", "pdf"),
            dir.path().join("a.pdf")
        );
        fs::write(dir.path().join("a.pdf"), b"").unwrap();
        fs::write(dir.path().join("a-2.pdf"), b"").unwrap();
        assert_eq!(
            first_free_path(dir.path(), "a", "pdf"),
            dir.path().join("a-3.pdf")
        );
    }

    #[test]
    fn import_never_overwrites_and_files_under_the_vendor() {
        let dir = TempDir::new("import");
        let src = dir.path().join("Rechnung 1.pdf");
        fs::write(&src, b"first").unwrap();
        let root = dir.path().join("incoming");

        let first = import_pdf(&src, &root, Some("Acme/GmbH")).unwrap();
        let second = import_pdf(&src, &root, Some("Acme/GmbH")).unwrap();

        assert_eq!(first, root.join("Acme_GmbH").join("Rechnung 1.pdf"));
        assert_eq!(second, root.join("Acme_GmbH").join("Rechnung 1-2.pdf"));
        assert_eq!(fs::read(first).unwrap(), b"first");
    }

    #[test]
    fn a_transaction_receipt_goes_to_the_folder_of_its_year_and_never_overwrites() {
        let dir = TempDir::new("import-transaction");
        let src = dir.path().join("Kassenbon.JPG");
        fs::write(&src, b"first").unwrap();
        let root = dir.path().join("Zettel");

        let first = import_transaction_receipt(&src, &root, 2025).unwrap();
        fs::write(&src, b"second").unwrap();
        let second = import_transaction_receipt(&src, &root, 2025).unwrap();
        let other_year = import_transaction_receipt(&src, &root, 2026).unwrap();

        let folder = root.join(TRANSACTION_DOCUMENTS_DIR);
        assert_eq!(first, folder.join("2025").join("Kassenbon.JPG"));
        assert_eq!(second, folder.join("2025").join("Kassenbon-2.JPG"));
        assert_eq!(other_year, folder.join("2026").join("Kassenbon.JPG"));
        assert_eq!(fs::read(first).unwrap(), b"first");
        assert_eq!(fs::read(second).unwrap(), b"second");
    }

    #[test]
    fn a_transaction_receipt_keeps_a_safe_name_and_its_xml_never_pairs_with_a_pdf() {
        let dir = TempDir::new("import-transaction-names");
        let pdf = dir.path().join("Bescheid.pdf");
        let xml = dir.path().join("Bescheid.xml");
        let unnamed = dir.path().join("...pdf");
        for file in [&pdf, &xml, &unnamed] {
            fs::write(file, b"x").unwrap();
        }
        let root = dir.path().join("Zettel");
        let folder = root.join(TRANSACTION_DOCUMENTS_DIR).join("2025");

        assert_eq!(
            import_transaction_receipt(&pdf, &root, 2025).unwrap(),
            folder.join("Bescheid.pdf")
        );
        assert_eq!(
            import_transaction_receipt(&xml, &root, 2025).unwrap(),
            folder.join("Bescheid-2.xml")
        );
        assert_eq!(
            import_transaction_receipt(&unnamed, &root, 2025).unwrap(),
            folder.join("beleg.pdf")
        );
    }

    #[test]
    fn a_transaction_receipt_needs_an_existing_source() {
        let dir = TempDir::new("import-transaction-missing");
        let err = import_transaction_receipt(&dir.path().join("fehlt.pdf"), dir.path(), 2025)
            .unwrap_err();
        assert!(err.contains("Quelldatei nicht gefunden"), "{err}");
        assert!(!dir.path().join(TRANSACTION_DOCUMENTS_DIR).exists());
    }

    #[test]
    fn an_xml_receipt_never_takes_the_stem_of_a_pdf_receipt() {
        let dir = TempDir::new("import-pair");
        let pdf = dir.path().join("Rechnung.pdf");
        let xml = dir.path().join("Rechnung.xml");
        fs::write(&pdf, b"pdf").unwrap();
        fs::write(&xml, b"xml").unwrap();
        let root = dir.path().join("incoming");

        let stored_pdf = import_pdf(&pdf, &root, None).unwrap();
        let stored_xml = import_pdf(&xml, &root, None).unwrap();

        assert_eq!(stored_pdf, root.join("Rechnung.pdf"));
        assert_eq!(stored_xml, root.join("Rechnung-2.xml"));
    }

    #[test]
    fn import_ignores_vendor_and_stem_that_sanitize_to_nothing() {
        let dir = TempDir::new("import-empty-names");
        let src = dir.path().join("...pdf");
        fs::write(&src, b"x").unwrap();
        let root = dir.path().join("incoming");

        let destination = import_pdf(&src, &root, Some("..")).unwrap();

        assert_eq!(destination, root.join("eingangsrechnung.pdf"));
    }

    #[test]
    fn import_reports_a_missing_source() {
        let dir = TempDir::new("import-missing");
        let err = import_pdf(&dir.path().join("none.pdf"), dir.path(), None).unwrap_err();
        assert!(err.contains("Quelldatei nicht gefunden"), "{err}");
    }

    #[test]
    fn archive_moves_the_pdf_into_versions_and_numbers_collisions() {
        let dir = TempDir::new("archive");
        let pdf = dir.path().join("RE-1.pdf");

        assert_eq!(archive_pdf(&pdf).unwrap(), None);

        fs::write(&pdf, b"v1").unwrap();
        let first = archive_pdf(&pdf).unwrap().unwrap();
        assert!(!pdf.exists());
        assert_eq!(fs::read(&first).unwrap(), b"v1");
        assert_eq!(first.parent().unwrap(), dir.path().join(VERSIONS_DIR));

        fs::write(&pdf, b"v2").unwrap();
        let second = archive_pdf(&pdf).unwrap().unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read(&second).unwrap(), b"v2");
    }

    #[test]
    fn restore_puts_the_archived_pdf_back_over_what_a_failed_generation_left() {
        let dir = TempDir::new("restore");
        let pdf = dir.path().join("RE-1.pdf");
        fs::write(&pdf, b"issued").unwrap();
        let archived = archive_pdf(&pdf).unwrap().unwrap();
        fs::write(&pdf, b"half written").unwrap();

        restore_pdf_version(&path_string(&archived), &path_string(&pdf)).unwrap();

        assert_eq!(fs::read(&pdf).unwrap(), b"issued");
        let versions = pdf_versions(&pdf).unwrap();
        assert_eq!(versions.len(), 1);
        assert!(versions[0].current);
    }

    #[test]
    fn a_pdf_stored_in_a_previous_root_joins_the_version_chain_of_the_new_path() {
        let dir = TempDir::new("adopt-legacy");
        let legacy = dir.path().join("home/Documents/Zettel/Rechnungen/RE-1.pdf");
        let legacy_versions = dir
            .path()
            .join("home/Documents/Zettel/Rechnungen")
            .join(VERSIONS_DIR);
        fs::create_dir_all(&legacy_versions).unwrap();
        fs::write(&legacy, b"issued").unwrap();
        fs::write(legacy_versions.join("RE-1__100.pdf"), b"first").unwrap();
        fs::write(legacy_versions.join("RE-2__100.pdf"), b"other invoice").unwrap();
        let target = dir
            .path()
            .join("onedrive/Dokumente/Zettel/Rechnungen/RE-1.pdf");

        archive_pdf_version(&path_string(&target), Some(&path_string(&legacy))).unwrap();

        let versions = pdf_versions(&target).unwrap();
        let contents: Vec<Vec<u8>> = versions
            .iter()
            .map(|v| fs::read(&v.path).unwrap())
            .collect();
        assert_eq!(versions.len(), 2);
        assert!(contents.contains(&b"issued".to_vec()));
        assert!(contents.contains(&b"first".to_vec()));
        assert!(versions.iter().all(|v| !v.current));
        assert!(!legacy.exists());
        assert!(legacy_versions.join("RE-2__100.pdf").exists());
    }

    #[test]
    fn a_previous_pdf_in_the_same_folder_is_archived_once() {
        let dir = TempDir::new("adopt-same-dir");
        let pdf = dir.path().join("RE-1.pdf");
        fs::write(&pdf, b"v1").unwrap();

        archive_pdf_version(&path_string(&pdf), Some(&path_string(&pdf))).unwrap();

        let versions = pdf_versions(&pdf).unwrap();
        assert_eq!(versions.len(), 1);
        assert_eq!(fs::read(&versions[0].path).unwrap(), b"v1");
        assert!(
            !versions[0].path.ends_with("-2.pdf"),
            "{}",
            versions[0].path
        );
    }

    #[test]
    fn versions_list_current_and_only_matching_archived_pdfs() {
        let dir = TempDir::new("versions");
        let pdf = dir.path().join("RE-1.pdf");
        fs::write(&pdf, b"current").unwrap();
        let versions_dir = dir.path().join(VERSIONS_DIR);
        fs::create_dir_all(&versions_dir).unwrap();
        fs::write(versions_dir.join("RE-1__100.pdf"), b"old").unwrap();
        fs::write(versions_dir.join("RE-1__100.txt"), b"not a pdf").unwrap();
        fs::write(versions_dir.join("RE-2__100.pdf"), b"other invoice").unwrap();

        let versions = pdf_versions(&pdf).unwrap();

        assert_eq!(versions.len(), 2);
        assert_eq!(versions.iter().filter(|v| v.current).count(), 1);
        assert!(versions
            .iter()
            .any(|v| v.path.ends_with("RE-1__100.pdf") && !v.current));
    }

    #[test]
    fn versions_are_empty_without_versions_dir_or_current_file() {
        let dir = TempDir::new("versions-empty");
        assert!(pdf_versions(&dir.path().join("RE-1.pdf"))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn previews_live_below_the_cache_dir_outside_the_documents_root() {
        let dir = TempDir::new("preview-dir");
        let cache = dir.path().join("cache/app");
        let documents = dir.path().join("Documents/Zettel");

        assert_eq!(
            preview_dir(&cache, &documents).unwrap(),
            cache.join(PREVIEW_DIR)
        );
    }

    #[test]
    fn a_preview_is_refused_where_it_would_land_inside_the_documents_root() {
        let dir = TempDir::new("preview-in-root");
        let cache = dir.path().join("cache/app");
        fs::create_dir_all(&cache).unwrap();

        for documents_root in [
            cache.clone(),
            cache.join(PREVIEW_DIR),
            dir.path().join("cache"),
            dir.path().to_path_buf(),
            // spelled differently, same folder
            cache.join("../app"),
        ] {
            let err = preview_dir(&cache, &documents_root).unwrap_err();
            assert!(err.contains("liegt im Dokumente-Ordner"), "{err}");
        }
    }

    #[test]
    fn a_documents_root_next_to_the_cache_dir_is_not_mistaken_for_a_parent() {
        let dir = TempDir::new("preview-sibling-root");
        let cache = dir.path().join("cache/app");
        let documents = dir.path().join("cache/app-documents");
        fs::create_dir_all(&documents).unwrap();

        assert!(preview_dir(&cache, &documents).is_ok());
    }

    #[test]
    fn the_preview_of_a_document_replaces_its_predecessor() {
        let dir = TempDir::new("preview-replace");

        let first = fresh_preview_path(dir.path(), PreviewKind::Invoice, 7);
        fs::write(&first, b"first").unwrap();
        let second = fresh_preview_path(dir.path(), PreviewKind::Invoice, 7);

        assert_eq!(first, dir.path().join("Vorschau-Rechnung-7.pdf"));
        assert_eq!(second, first);
        assert!(!second.exists());
    }

    #[test]
    fn previews_of_an_invoice_and_an_offer_with_the_same_id_stay_apart() {
        let dir = TempDir::new("preview-kinds");

        assert_ne!(
            fresh_preview_path(dir.path(), PreviewKind::Invoice, 1),
            fresh_preview_path(dir.path(), PreviewKind::Offer, 1)
        );
    }

    #[test]
    fn a_preview_that_cannot_be_replaced_gets_a_name_of_its_own() {
        let dir = TempDir::new("preview-locked");
        // A directory cannot be removed as a file, like a PDF a viewer holds open.
        fs::create_dir(dir.path().join("Vorschau-Angebot-3.pdf")).unwrap();

        assert_eq!(
            fresh_preview_path(dir.path(), PreviewKind::Offer, 3),
            dir.path().join("Vorschau-Angebot-3-2.pdf")
        );
    }

    #[test]
    fn clearing_removes_previews_and_nothing_else() {
        let dir = TempDir::new("preview-clear");
        fs::write(dir.path().join("Vorschau-Rechnung-1.pdf"), b"x").unwrap();
        fs::write(dir.path().join("Vorschau-Angebot-2-2.PDF"), b"x").unwrap();
        fs::write(dir.path().join("Rechnung.pdf"), b"x").unwrap();
        fs::write(dir.path().join("Vorschau-notes.txt"), b"x").unwrap();

        clear_previews(dir.path());

        let mut left: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(left, ["Rechnung.pdf", "Vorschau-notes.txt"]);
    }

    fn context(dir: &TempDir) -> Context {
        Context {
            data_dir: dir.path().join("data"),
            config_dir: dir.path().join("data"),
            snapshot_dir: dir.path().join("data"),
            cache_dir: dir.path().join("cache"),
            resource_dir: None,
            documents: crate::Documents::Fixed(dir.path().join("documents")),
        }
    }

    #[test]
    fn a_downloaded_preview_lands_in_the_preview_dir_under_its_own_name() {
        let dir = TempDir::new("preview-download");
        let ctx = context(&dir);

        let first = downloaded_preview_path(&ctx, "Vorschau-Rechnung-12.pdf").unwrap();
        fs::write(&first, b"first").unwrap();
        let second = downloaded_preview_path(&ctx, "Vorschau-Rechnung-12.pdf").unwrap();

        assert_eq!(
            first,
            dir.path()
                .join("cache")
                .join(PREVIEW_DIR)
                .join("Vorschau-Rechnung-12.pdf")
        );
        assert_eq!(second, first);
        assert!(!second.exists(), "the earlier download is replaced");
        assert!(preview_file(&ctx, &first.to_string_lossy()).is_err());
        fs::write(&second, b"second").unwrap();
        assert!(preview_file(&ctx, &second.to_string_lossy()).is_ok());
    }

    #[test]
    fn a_downloaded_preview_takes_a_name_of_a_preview_only_and_only_its_last_segment() {
        let dir = TempDir::new("preview-download-names");
        let ctx = context(&dir);

        for name in [
            "Rechnung.pdf",
            "Vorschau-Rechnung-1.exe",
            "Vorschau.txt",
            "",
            "../x.pdf",
        ] {
            let err = downloaded_preview_path(&ctx, name).unwrap_err();
            assert!(err.contains("keine Vorschau-Datei"), "{name}: {err}");
        }
        let flattened = downloaded_preview_path(&ctx, "..\\..\\Vorschau-Angebot-3.pdf");
        assert!(
            flattened.is_err(),
            "a path is no preview name: {flattened:?}"
        );
    }

    #[test]
    fn each_export_gets_a_folder_of_its_own_and_leaves_the_others_alone() {
        let dir = TempDir::new("export-target");
        let ctx = context(&dir);

        let first = export_target(&ctx, "Jahresarchiv_2025.zip").unwrap();
        fs::write(&first, b"zip of the first app").unwrap();
        // The same name again, as two apps exporting the same year would ask.
        let second = export_target(&ctx, "Jahresarchiv_2025.zip").unwrap();
        fs::write(&second, b"zip of the second app").unwrap();

        let exports = dir.path().join("cache").join(EXPORT_DIR);
        assert_ne!(first, second);
        for file in [&first, &second] {
            assert_eq!(file.parent().unwrap().parent().unwrap(), exports);
            assert_eq!(file.file_name().unwrap(), "Jahresarchiv_2025.zip");
        }
        assert_eq!(fs::read(&first).unwrap(), b"zip of the first app");
        assert_eq!(fs::read(&second).unwrap(), b"zip of the second app");
    }

    #[test]
    fn each_call_gets_a_new_empty_folder() {
        let dir = TempDir::new("unique-dirs");

        let first = unique_dir(dir.path()).unwrap();
        let second = unique_dir(dir.path()).unwrap();

        assert_ne!(first, second);
        assert!(first.is_dir() && second.is_dir());
        assert_eq!(first.parent(), Some(dir.path()));
    }

    #[test]
    fn an_export_takes_a_file_name_and_never_a_path() {
        let dir = TempDir::new("export-names");
        let ctx = context(&dir);

        let flattened = export_target(&ctx, "../../etc/passwd").unwrap();

        assert_eq!(flattened.file_name().unwrap(), "_.._etc_passwd");
        assert_eq!(
            flattened.parent().unwrap().parent().unwrap(),
            dir.path().join("cache").join(EXPORT_DIR)
        );
        assert!(export_target(&ctx, "  ").is_err());
    }

    #[test]
    fn an_export_is_refused_where_the_cache_lies_in_the_documents_root() {
        let dir = TempDir::new("export-in-root");
        let mut ctx = context(&dir);
        ctx.documents = crate::Documents::Fixed(dir.path().to_path_buf());

        let err = export_target(&ctx, "a.zip").unwrap_err();

        assert!(err.contains("liegt im Dokumente-Ordner"), "{err}");
    }

    #[test]
    fn clearing_the_exports_leaves_the_rest_of_the_cache() {
        let dir = TempDir::new("export-clear");
        let ctx = context(&dir);
        let export = export_target(&ctx, "a.zip").unwrap();
        fs::write(&export, b"zip").unwrap();
        let preview = ctx
            .cache_dir
            .join(PREVIEW_DIR)
            .join("Vorschau-Rechnung-1.pdf");
        fs::create_dir_all(preview.parent().unwrap()).unwrap();
        fs::write(&preview, b"x").unwrap();

        clear_exports(&ctx);

        assert!(!export.exists());
        assert!(preview.exists());
    }

    #[test]
    fn only_a_preview_file_in_the_preview_dir_is_opened() {
        let dir = TempDir::new("preview-open");
        let previews = dir.path().join("cache").join(PREVIEW_DIR);
        fs::create_dir_all(&previews).unwrap();
        let preview = previews.join("Vorschau-Rechnung-1.pdf");
        fs::write(&preview, b"x").unwrap();
        let invoice = dir.path().join("Zettel/Rechnungen/RE-1.pdf");
        fs::create_dir_all(invoice.parent().unwrap()).unwrap();
        fs::write(&invoice, b"x").unwrap();
        let sneaky = previews.join("../../Zettel/Rechnungen/RE-1.pdf");
        let wrong_name = previews.join("Rechnung.pdf");
        fs::write(&wrong_name, b"x").unwrap();

        assert!(checked_preview_file(&previews, &preview).is_ok());
        assert!(checked_preview_file(&previews, &invoice).is_err());
        assert!(checked_preview_file(&previews, &sneaky).is_err());
        assert!(checked_preview_file(&previews, &wrong_name).is_err());
        assert!(
            checked_preview_file(&previews, &previews.join("Vorschau-Rechnung-2.pdf")).is_err()
        );
    }

    #[test]
    fn a_file_named_like_a_preview_but_outside_the_preview_dir_is_not_opened() {
        let dir = TempDir::new("preview-open-outside");
        let previews = dir.path().join(PREVIEW_DIR);
        fs::create_dir_all(&previews).unwrap();
        fs::write(dir.path().join("Vorschau-Rechnung-1.pdf"), b"x").unwrap();

        assert!(
            checked_preview_file(&previews, &dir.path().join("Vorschau-Rechnung-1.pdf")).is_err()
        );
    }

    #[test]
    fn a_directory_named_like_a_preview_is_not_opened() {
        let dir = TempDir::new("preview-open-directory");
        let previews = dir.path().join(PREVIEW_DIR);
        let lookalike = previews.join("Vorschau-Rechnung-1.pdf");
        fs::create_dir_all(&lookalike).unwrap();

        assert!(checked_preview_file(&previews, &lookalike).is_err());
    }

    #[test]
    fn a_link_in_the_preview_dir_that_leads_to_another_file_is_not_opened() {
        let dir = TempDir::new("preview-open-link");
        let previews = dir.path().join(PREVIEW_DIR);
        fs::create_dir_all(&previews).unwrap();
        let invoice = dir.path().join("RE-1.pdf");
        fs::write(&invoice, b"x").unwrap();
        let link = previews.join("Vorschau-Rechnung-1.pdf");
        if make_file_link(&invoice, &link).is_err() {
            // Windows only lets a privileged user or developer mode create links.
            eprintln!("skipped: this platform did not allow a symbolic link");
            return;
        }

        assert!(checked_preview_file(&previews, &link).is_err());
    }

    #[cfg(unix)]
    fn make_file_link(target: &Path, link: &Path) -> io::Result<()> {
        std::os::unix::fs::symlink(target, link)
    }

    #[cfg(windows)]
    fn make_file_link(target: &Path, link: &Path) -> io::Result<()> {
        std::os::windows::fs::symlink_file(target, link)
    }

    #[test]
    fn a_new_preview_removes_the_numbered_leftovers_of_the_same_document_only() {
        let dir = TempDir::new("preview-leftovers");
        for name in [
            "Vorschau-Rechnung-1.pdf",
            "Vorschau-Rechnung-1-2.pdf",
            "Vorschau-Rechnung-1-3.pdf",
            "Vorschau-Rechnung-12.pdf",
            "Vorschau-Rechnung-12-2.pdf",
            "Vorschau-Angebot-1-2.pdf",
            "Vorschau-Rechnung-1-notes.pdf",
        ] {
            fs::write(dir.path().join(name), b"x").unwrap();
        }

        let path = fresh_preview_path(dir.path(), PreviewKind::Invoice, 1);

        assert_eq!(path, dir.path().join("Vorschau-Rechnung-1.pdf"));
        let mut left: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(
            left,
            [
                "Vorschau-Angebot-1-2.pdf",
                "Vorschau-Rechnung-1-notes.pdf",
                "Vorschau-Rechnung-12-2.pdf",
                "Vorschau-Rechnung-12.pdf",
            ]
        );
    }
}
