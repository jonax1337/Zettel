//! Backup / Restore — bundles SQLite + generated PDFs into a single ZIP that
//! the user can stash anywhere (cloud drive, USB stick, ...) and import again
//! on a fresh installation.
//!
//! Flow:
//!   • **Create** — frontend has SQLite emit a consistent snapshot via
//!     `VACUUM INTO`; this command zips the snapshot together with the PDF
//!     folders of the active documents root (see
//!     `tenants::active_documents_root`), in the desktop app also the PDFs the
//!     snapshot references elsewhere (`PdfScope`), and a `manifest.json`, and
//!     deletes the snapshot afterwards.
//!   • **Stage restore** — extract the ZIP into a pending directory and write
//!     a marker file plus the restore mode, the DB file and the documents
//!     root active right now (default, sandbox or custom tenant). The DB is
//!     locked while the app runs, so a full restore is applied on next startup.
//!   • **Apply pending** — called once during `run()` BEFORE the SQL plugin
//!     initializes; if the marker file exists it moves staged files into
//!     place and removes the pending dir.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::OpenFlags;
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::files::{
    first_free_path, pdf_versions, resolved, INCOMING_INVOICES_DIR, LOGO_DIR, TAX_FILINGS_DIR,
    TRANSACTION_DOCUMENTS_DIR,
};
use crate::inbox::INBOX_DIR;
use crate::tenants;
use crate::{crypto, Context, Documents};

/// Newest DB schema this app can restore. Must stay in sync with
/// `CURRENT_DB_SCHEMA_VERSION` in `src/lib/utils/schema-version.ts` and the
/// highest migration version in `crate::migrations` (a test in `migrations.rs`
/// checks the latter).
pub const CURRENT_SCHEMA: u32 = 54;

const MANIFEST_NAME: &str = "manifest.json";
const DB_ENTRY: &str = "zettel.db";

/// A column that holds the absolute path of a document, and the folder of the
/// documents root that holds such documents (the same names serve as ZIP folders).
struct DocumentColumn {
    table: &'static str,
    column: &'static str,
    dir: &'static str,
    /// What the file is, where a restore reports one it cannot reach.
    label: &'static str,
    /// The column that tells the row apart in that report, if the table has one.
    name: Option<&'static str>,
}

const DOCUMENT_COLUMNS: [DocumentColumn; 7] = [
    DocumentColumn {
        table: "invoices",
        column: "pdf_path",
        dir: "Rechnungen",
        label: "PDF einer Rechnung",
        name: Some("number"),
    },
    DocumentColumn {
        table: "offers",
        column: "pdf_path",
        dir: "Angebote",
        label: "PDF eines Angebots",
        name: Some("number"),
    },
    DocumentColumn {
        table: "reminders",
        column: "pdf_path",
        dir: "Mahnungen",
        label: "PDF einer Mahnung",
        name: Some("number"),
    },
    DocumentColumn {
        table: "expenses",
        column: "pdf_path",
        dir: INCOMING_INVOICES_DIR,
        label: "Beleg einer Ausgabe",
        name: Some("internal_number"),
    },
    DocumentColumn {
        table: "recurring_expenses",
        column: "pdf_path",
        dir: INCOMING_INVOICES_DIR,
        label: "Beleg einer wiederkehrenden Ausgabe",
        name: Some("name"),
    },
    DocumentColumn {
        table: "transactions",
        column: "pdf_path",
        dir: TRANSACTION_DOCUMENTS_DIR,
        label: "Beleg eines Vorgangs",
        name: Some("description"),
    },
    DocumentColumn {
        table: "settings",
        column: "logo_path",
        dir: LOGO_DIR,
        label: "Logo",
        name: None,
    },
];
/// Folders of the documents root that a backup carries although no row holds
/// an absolute path into them: vat_filings, annual_filings and zm_filings store their
/// protocols relative to the root, so they need no repointing after a restore, and
/// the receipts in the Eingang wait as files alone until an expense takes them.
const DOCUMENT_ONLY_DIRS: [&str; 2] = [TAX_FILINGS_DIR, INBOX_DIR];
/// The backups folder below the documents root.
pub const BACKUPS_DIR: &str = "Backups";
const PENDING_DIR: &str = "pending_restore";
const PENDING_MARKER: &str = "RESTORE_PENDING";
const RESTORE_MODE_FILE: &str = "restore_mode.json";
const SNAPSHOT_FILE: &str = "zettel.backup.tmp.db";
const DECRYPTED_TMP_FILE: &str = "restore_decrypted.tmp.zip";
/// Appended to the target name while a backup is being written.
const PARTIAL_BACKUP_SUFFIX: &str = ".partial";
/// SQLite's write-ahead log and its shared-memory index, named after the DB
/// file they belong to.
const SQLITE_COMPANION_SUFFIXES: [&str; 2] = ["-wal", "-shm"];
/// Error code the frontend matches on to prompt for a password.
const PASSWORD_REQUIRED: &str = "password_required";

/// The one section a partial restore replaces. Invoices, expenses, bank
/// bookings, filed returns and the settings (Kleinunternehmer periods, VAT
/// basis, filing period, number counters) feed the figures of past periods
/// and point at each other partly without declared references, so they only
/// come back together, with a full restore. Customers stand alone: issued
/// invoices keep the customer snapshot they were issued with, which the ZM and
/// the DATEV export read; only the XRechnung export fills a Leitweg-ID or
/// e-mail address missing from it from the current customer.
const CUSTOMERS_TABLE: &str = "customers";
/// The column through which invoices, offers, recurring invoices and projects
/// point at their customer.
const CUSTOMER_REFERENCE_COLUMN: &str = "customer_id";
const CUSTOMERS_ONLY: &str = "Einzeln wiederherstellen lassen sich nur die Kunden. Rechnungen, Ausgaben, Bankumsätze, Meldungen und Einstellungen hängen steuerlich zusammen und kommen nur mit einer vollständigen Wiederherstellung zurück.";

/// The sections a partial restore asks for. Older versions also offered
/// invoices and settings; the fields stay so that a restore they staged still
/// parses and is refused instead of being read as a different selection.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PartialRestoreSections {
    pub customers: bool,
    pub invoices: bool,
    pub settings: bool,
}

impl PartialRestoreSections {
    fn is_everything(&self) -> bool {
        self.customers && self.invoices && self.settings
    }

    fn ensure_restorable_alone(&self) -> Result<(), String> {
        if self.customers && !self.invoices && !self.settings {
            Ok(())
        } else {
            Err(CUSTOMERS_ONLY.into())
        }
    }
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
enum RestoreMode {
    Full,
    Partial { sections: PartialRestoreSections },
}

impl RestoreMode {
    /// No section selection, or all sections, is a full restore, which
    /// replaces the DB file before the SQL plugin opens it.
    fn from_sections(sections: Option<PartialRestoreSections>) -> Result<Self, String> {
        match sections {
            Some(s) if !s.is_everything() => {
                s.ensure_restorable_alone()?;
                Ok(RestoreMode::Partial { sections: s })
            }
            _ => Ok(RestoreMode::Full),
        }
    }
}

/// Content of `RESTORE_MODE_FILE`, written by `stage_restore`.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct StagedRestore {
    #[serde(flatten)]
    mode: RestoreMode,
    /// The DB active when the restore was staged. Not re-resolved on apply:
    /// switching sandbox or tenant relaunches the app, and that startup would
    /// otherwise overwrite the switched-to DB. Absent in files staged by
    /// older app versions.
    #[serde(default)]
    target_db: Option<PathBuf>,
    /// Where the restored PDFs go: the documents root of that same DB, kept
    /// for the same reason. Absent in older files and when no documents
    /// folder could be resolved at staging.
    #[serde(default)]
    documents_root: Option<PathBuf>,
    /// The documents root of the machine the backup was made on, from its manifest.
    /// Absent in files staged by older versions and for backups made by them.
    #[serde(default)]
    source_documents_root: Option<String>,
}

impl StagedRestore {
    fn resolve_target(&self, data_dir: &Path, config_dir: &Path) -> PathBuf {
        self.target_db
            .clone()
            .unwrap_or_else(|| tenants::active_db_file(data_dir, config_dir))
    }

    /// `current_root`: the documents root of the data set now, for files staged by older versions.
    fn resolve_documents_root(&self, current_root: Option<&Path>) -> Option<PathBuf> {
        self.documents_root
            .clone()
            .or_else(|| current_root.map(Path::to_path_buf))
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct BackupManifest {
    app_version: String,
    created_at: String,
    db_schema_version: u32,
    invoice_count: Option<u32>,
    /// The documents root the backup was made from, so that a restore can tell the rows that
    /// point into it (their files come back below the new root) from those that point
    /// elsewhere. Absent in backups of older versions.
    #[serde(default)]
    documents_root: Option<String>,
}

impl BackupManifest {
    fn new(db_schema_version: u32, invoice_count: Option<u32>) -> Self {
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        Self {
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            created_at: format!("unix:{secs}"),
            db_schema_version,
            invoice_count,
            documents_root: None,
        }
    }

    fn parse_supported(json: &str) -> Result<Self, String> {
        let manifest: Self =
            serde_json::from_str(json).map_err(|e| format!("invalid manifest: {e}"))?;
        ensure_supported_schema(manifest.db_schema_version)?;
        Ok(manifest)
    }
}

/// Refuses a database newer than this version knows: the app would not start on
/// it, and the server's migration would fail.
fn ensure_supported_schema(schema: u32) -> Result<(), String> {
    if schema > CURRENT_SCHEMA {
        return Err(format!(
            "Backup-Schema {schema} ist neuer als die App-Version (Schema {CURRENT_SCHEMA}). Bitte App aktualisieren."
        ));
    }
    Ok(())
}

/// The schema of a backup's database itself: the manifest says what the caller of
/// `bundle_backup` passed, which need not be the same. Read from the file header
/// (the user version at offset 60, https://sqlite.org/fileformat2.html#database_header)
/// instead of through a connection: a read-only connection to a database in WAL mode
/// leaves `-wal` and `-shm` files next to the staged one.
fn database_schema(db: &Path) -> Result<u32, String> {
    const MAGIC: &[u8; 16] = b"SQLite format 3\0";
    let unreadable =
        |reason: String| format!("Die Datenbank im Backup lässt sich nicht lesen: {reason}");
    let mut header = [0u8; 100];
    File::open(db)
        .and_then(|mut file| file.read_exact(&mut header))
        .map_err(|e| unreadable(e.to_string()))?;
    if !header.starts_with(MAGIC) {
        return Err(unreadable("keine SQLite-Datenbank".into()));
    }
    Ok(u32::from_be_bytes([
        header[60], header[61], header[62], header[63],
    ]))
}

/// Which PDFs a backup carries, and which files a row may point at after a restore.
#[derive(Debug, Clone, Copy, PartialEq)]
enum PdfScope {
    /// The PDF folders of the documents root and the PDFs the snapshot
    /// references elsewhere: the desktop app's root moves (another tenant, a
    /// cloud drive), and PDFs written before stay where they were.
    RootAndReferenced,
    /// The PDF folders of the documents root alone: the server's root never
    /// moves, and a `pdf_path` elsewhere, which a connected desktop app can
    /// write, could name any file of the server, its TLS key in `state/` for one.
    RootOnly,
}

impl PdfScope {
    fn of(documents: &Documents) -> Self {
        match documents {
            Documents::DataSetOfRun(_) => PdfScope::RootAndReferenced,
            Documents::Fixed(_) => PdfScope::RootOnly,
        }
    }

    /// Whether this side can use the file at `path`: the server only files below its documents root.
    fn reaches(self, path: &Path, documents_root: &Path) -> bool {
        path.is_file()
            && match self {
                PdfScope::RootAndReferenced => true,
                PdfScope::RootOnly => resolved(path).starts_with(resolved(documents_root)),
            }
    }
}

/// Deletes the file when dropped, so decrypted backup material never outlives
/// a failed restore.
struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub fn auto_backup_target(ctx: &Context, filename: &str) -> Result<String, String> {
    // Bevorzugt <Dokumente-Root der aktiven DB>/Backups/. Wenn Documents nicht
    // erreichbar ist (OneDrive offline, Known-Folder leer, OS error 2 …),
    // fallback in den App-Data-Dir — der existiert immer (App läuft ja daraus).
    let preferred = ctx.documents_root().map(|d| d.join(BACKUPS_DIR));
    let unavailable = match preferred {
        Ok(dir) => match fs::create_dir_all(&dir) {
            Ok(()) => return Ok(path_string(&backup_path_in(&dir, filename))),
            Err(e) => format!("{}: {e}", dir.display()),
        },
        Err(e) => e,
    };
    // The server keeps and lists its backups in its documents folder only; its data dir is state/.
    if let Documents::Fixed(_) = ctx.documents {
        return Err(format!(
            "Der Backup-Ordner lässt sich nicht anlegen ({unavailable})."
        ));
    }
    let fallback = ctx.data_dir.join(BACKUPS_DIR);
    fs::create_dir_all(&fallback).map_err(|e| e.to_string())?;
    Ok(path_string(&backup_path_in(&fallback, filename)))
}

/// The weekday slots of the automatic backup (`src/lib/utils/auto-backup.ts`): each replaces last week's.
const WEEKDAY_BACKUPS: [&str; 7] = [
    "auto-sun.zip",
    "auto-mon.zip",
    "auto-tue.zip",
    "auto-wed.zip",
    "auto-thu.zip",
    "auto-fri.zip",
    "auto-sat.zip",
];

/// Where a backup named `filename` goes in `dir`. A weekday slot is replaced; any other name is a
/// backup of its own (before a restore, before a wipe, by hand), and two of them in the same second
/// both stay: the second gets a counter (`pre-restore-…-2.zip`).
fn backup_path_in(dir: &Path, filename: &str) -> PathBuf {
    match filename.rsplit_once('.') {
        Some((stem, extension)) if !WEEKDAY_BACKUPS.contains(&filename) => {
            first_free_path(dir, stem, extension)
        }
        _ => dir.join(filename),
    }
}

/// The frontend issues `VACUUM INTO ?` against the live SQLite connection to
/// produce a consistent snapshot at the returned path, which must not exist.
pub fn snapshot_db_path(ctx: &Context) -> Result<String, String> {
    fs::create_dir_all(&ctx.snapshot_dir).map_err(|e| e.to_string())?;
    let snapshot = snapshot_file(ctx);
    match fs::remove_file(&snapshot) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => {
            return Err(format!("Alter Snapshot nicht löschbar: {e}"));
        }
        _ => {}
    }
    Ok(path_string(&snapshot))
}

/// Where `snapshot_db_path` puts the snapshot; the only file of the snapshot folder a copy goes to.
pub fn snapshot_file(ctx: &Context) -> PathBuf {
    ctx.snapshot_dir.join(SNAPSHOT_FILE)
}

pub fn bundle_backup(
    ctx: &Context,
    snapshot_path: &str,
    target_zip: &str,
    invoice_count: Option<u32>,
    db_schema_version: u32,
    password: Option<String>,
) -> Result<String, String> {
    let snapshot = PathBuf::from(snapshot_path);
    if !snapshot.is_file() {
        return Err(format!("snapshot missing: {snapshot_path}"));
    }
    let target = PathBuf::from(target_zip);
    let documents_root = ctx.documents_root()?;
    let manifest = BackupManifest {
        documents_root: Some(path_string(&documents_root)),
        ..BackupManifest::new(db_schema_version, invoice_count)
    };
    let scope = PdfScope::of(&ctx.documents);
    let publish = Publish::of(&ctx.documents, &target);

    write_backup_file(
        &target,
        &snapshot,
        &manifest,
        &documents_root,
        scope,
        publish,
        password,
    )?;
    let _ = fs::remove_file(&snapshot);
    Ok(path_string(&target))
}

/// How a finished backup takes its place at the target.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Publish {
    /// Over a file of the same name: a weekday slot of the automatic backup, and in the app a file
    /// the user picked in the save dialog, which asked before.
    Replace,
    /// Only where no file is: on the server, where the desktop app may write into the same folder
    /// (companion mode) between the choice of the name and the write, every backup but a weekday
    /// slot is one of its own.
    New,
}

impl Publish {
    fn of(documents: &Documents, target: &Path) -> Self {
        let weekday_slot = target
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| WEEKDAY_BACKUPS.contains(&name));
        match documents {
            Documents::Fixed(_) if !weekday_slot => Publish::New,
            _ => Publish::Replace,
        }
    }
}

/// Writes the backup next to `target` and moves it into place only once it
/// is complete, so a failed run leaves an existing backup at `target` intact
/// (auto-backups reuse one file per weekday).
fn write_backup_file(
    target: &Path,
    snapshot: &Path,
    manifest: &BackupManifest,
    documents_root: &Path,
    scope: PdfScope,
    publish: Publish,
    password: Option<String>,
) -> Result<(), String> {
    let partial = with_suffix(target, PARTIAL_BACKUP_SUFFIX);
    let written = write_backup_zip(&partial, snapshot, manifest, documents_root, scope)
        .and_then(|()| match password {
            Some(pw) => encrypt_file_in_place(&partial, pw),
            None => Ok(()),
        })
        .and_then(|()| match publish {
            Publish::Replace => fs::rename(&partial, target).map_err(|e| e.to_string()),
            Publish::New => publish_new(&partial, target),
        });
    if written.is_err() {
        let _ = fs::remove_file(&partial);
    }
    written
}

/// Gives the finished `partial` the name `target` unless a file has it: a hard link fails where
/// one exists, where `rename` would replace it. A file system without hard links (a network share)
/// gets a copy instead.
fn publish_new(partial: &Path, target: &Path) -> Result<(), String> {
    match fs::hard_link(partial, target) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => return Err(backup_exists(target)),
        Err(_) => copy_new(partial, target)?,
    }
    let _ = fs::remove_file(partial);
    Ok(())
}

/// Copies `source` into a file `target` created only if none is there; a failed copy leaves none.
fn copy_new(source: &Path, target: &Path) -> Result<(), String> {
    let mut copy = File::options()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(|e| match e.kind() {
            io::ErrorKind::AlreadyExists => backup_exists(target),
            _ => e.to_string(),
        })?;
    let copied = File::open(source)
        .and_then(|mut source| io::copy(&mut source, &mut copy))
        .and_then(|_| copy.sync_all());
    if let Err(e) = copied {
        drop(copy);
        let _ = fs::remove_file(target);
        return Err(e.to_string());
    }
    Ok(())
}

fn backup_exists(target: &Path) -> String {
    format!(
        "Ein Backup {} gibt es schon; es wird nicht ersetzt.",
        target.display()
    )
}

/// `path` with `suffix` appended to its file name (`a.db` → `a.db-wal`).
fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

fn write_backup_zip(
    target: &Path,
    snapshot: &Path,
    manifest: &BackupManifest,
    documents_root: &Path,
    scope: PdfScope,
) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut zip = ZipWriter::new(File::create(target).map_err(|e| e.to_string())?);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    let manifest_json = serde_json::to_string_pretty(manifest).map_err(|e| e.to_string())?;
    zip.start_file(MANIFEST_NAME, options)
        .map_err(|e| e.to_string())?;
    zip.write_all(manifest_json.as_bytes())
        .map_err(|e| e.to_string())?;

    add_file(&mut zip, DB_ENTRY, snapshot, options)?;
    for (entry_name, path) in backup_pdf_entries(snapshot, documents_root, scope)? {
        add_file(&mut zip, &entry_name, &path, options)?;
    }

    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

/// Each folder once: expenses and their templates share one.
fn document_dirs() -> Vec<&'static str> {
    let mut dirs = Vec::new();
    for dir in DOCUMENT_COLUMNS
        .iter()
        .map(|column| column.dir)
        .chain(DOCUMENT_ONLY_DIRS)
    {
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    dirs
}

/// Every document the backup carries, as (ZIP entry, file): the document folders
/// of `documents_root`, then, for `PdfScope::RootAndReferenced`, the documents
/// (with their archived versions) that the snapshot references elsewhere, e.g.
/// PDFs written before the documents root moved or the logo. Those keep their
/// layout below their folder, so a restore puts them into the documents root.
/// On a name clash the documents root wins.
fn backup_pdf_entries(
    snapshot: &Path,
    documents_root: &Path,
    scope: PdfScope,
) -> Result<Vec<(String, PathBuf)>, String> {
    let mut entries = Vec::new();
    let mut entry_names = HashSet::new();
    let mut push = |entry_name: String, path: PathBuf| {
        if entry_names.insert(entry_name.clone()) {
            entries.push((entry_name, path));
        }
    };

    for dir in document_dirs() {
        let pdf_root = documents_root.join(dir);
        if !pdf_root.is_dir() {
            continue;
        }
        for (path, relative) in files_below(&pdf_root)? {
            push(zip_entry_name(dir, &relative), path);
        }
    }
    if scope == PdfScope::RootOnly {
        return Ok(entries);
    }
    let carried: Vec<PathBuf> = document_dirs()
        .into_iter()
        .map(|dir| documents_root.join(dir))
        .collect();
    for stored in referenced_documents(snapshot)? {
        if carried.iter().any(|folder| stored.path.starts_with(folder)) {
            continue;
        }
        let base = stored.folder_base();
        for path in readable_versions_elsewhere(&stored.path) {
            if let Ok(relative) = path.strip_prefix(&base) {
                push(zip_entry_name(stored.source.dir, relative), path.clone());
            }
        }
    }
    Ok(entries)
}

/// A document outside the document folders and its archived versions. Those
/// are mostly left-overs of an older root, possibly on an offline cloud drive,
/// so an unreadable one is skipped instead of failing the whole backup.
fn readable_versions_elsewhere(pdf: &Path) -> Vec<PathBuf> {
    let versions = match pdf_versions(pdf) {
        Ok(versions) => versions
            .into_iter()
            .map(|v| PathBuf::from(v.path))
            .collect(),
        Err(e) => {
            eprintln!(
                "[backup] archived versions of {} unreadable, skipped: {e}",
                pdf.display()
            );
            vec![pdf.to_path_buf()]
        }
    };
    versions
        .into_iter()
        .filter(|path| match File::open(path) {
            Ok(_) => true,
            Err(e) => {
                if e.kind() != io::ErrorKind::NotFound {
                    eprintln!("[backup] {} unreadable, skipped: {e}", path.display());
                }
                false
            }
        })
        .collect()
}

fn zip_entry_name(dir: &str, relative: &Path) -> String {
    format!("{dir}/{}", relative.to_string_lossy().replace('\\', "/"))
}

/// A document path stored in a row, with its column.
struct StoredDocument {
    source: &'static DocumentColumn,
    rowid: i64,
    path: PathBuf,
    /// The value of [`DocumentColumn::name`].
    name: Option<String>,
}

impl StoredDocument {
    /// The folder the document's layout is kept relative to in a backup: the
    /// nearest folder above it named like its document folder, else its parent.
    fn folder_base(&self) -> PathBuf {
        self.path
            .ancestors()
            .skip(1)
            .find(|ancestor| {
                ancestor
                    .file_name()
                    .is_some_and(|name| name == self.source.dir)
            })
            .or_else(|| self.path.parent())
            .unwrap_or(&self.path)
            .to_path_buf()
    }

    /// Where a backup restores this PDF to below `documents_root`: the layout
    /// below the nearest folder above it named like its PDF folder, else the
    /// file name. The stored path can come from another system (the backup of a
    /// Windows app restored on a Linux server, or the other way round), where
    /// `Path` would take `C:\Users\…\RE-1.pdf` for one file name, so it is split
    /// at both separators by hand.
    fn restored_path(&self, documents_root: &Path) -> Option<PathBuf> {
        let stored = self.path.to_string_lossy();
        let segments = path_segments(&stored);
        let (_, folders) = segments.split_last()?;
        let relative = match folders
            .iter()
            .rposition(|folder| *folder == self.source.dir)
        {
            Some(layout_folder) => &segments[layout_folder + 1..],
            None => &segments[segments.len() - 1..],
        };
        joined_below(&documents_root.join(self.source.dir), relative)
    }

    /// Where the restore put this document if the row points below `source_root`,
    /// the documents root the backup was made from: the same place below
    /// `documents_root`. Split by hand like [`Self::restored_path`].
    fn below_new_root(&self, source_root: &str, documents_root: &Path) -> Option<PathBuf> {
        let stored = self.path.to_string_lossy();
        let segments = path_segments(&stored);
        let relative = below_root(&segments, source_root)?;
        joined_below(documents_root, relative)
    }

    /// The restored copy this row should point at, if any. A row pointing below
    /// the documents root of the backup takes its copy below the new root, so a
    /// move to a server or back on the same machine leaves no row pointing at the
    /// other side's files. Any other row takes the copy that its layout names
    /// only when this side cannot reach its file: the copy of that name may be
    /// another file, as the documents root wins a clash in the backup.
    fn restored_copy(
        &self,
        documents_root: &Path,
        source_root: Option<&str>,
        reach: PdfScope,
    ) -> Option<PathBuf> {
        let below_source = source_root
            .and_then(|root| self.below_new_root(root, documents_root))
            .filter(|copy| copy.is_file());
        if below_source.is_some() || reach.reaches(&self.path, documents_root) {
            return below_source;
        }
        self.restored_path(documents_root)
            .filter(|copy| copy.is_file())
    }
}

/// The segments of `segments` below `root`, a path stored as text. A Windows root (with a
/// drive letter or backslashes) matches without regard to case, as Windows does.
fn below_root<'a>(segments: &'a [&'a str], root: &str) -> Option<&'a [&'a str]> {
    let root_segments = path_segments(root);
    let windows = root.contains('\\')
        || root_segments.first().is_some_and(|first| {
            let first = first.as_bytes();
            first.len() == 2 && first[0].is_ascii_alphabetic() && first[1] == b':'
        });
    if segments.len() < root_segments.len() {
        return None;
    }
    let (head, rest) = segments.split_at(root_segments.len());
    let same = |(segment, root): (&&str, &&str)| {
        if windows {
            segment.to_lowercase() == root.to_lowercase()
        } else {
            segment == root
        }
    };
    head.iter().zip(&root_segments).all(same).then_some(rest)
}

/// The segments of a path stored as text, split at both separators.
fn path_segments(path: &str) -> Vec<&str> {
    path.split(['/', '\\'])
        .filter(|segment| !segment.is_empty())
        .collect()
}

/// `relative` below `folder`, or none if it is empty or a segment is no plain name.
fn joined_below(folder: &Path, relative: &[&str]) -> Option<PathBuf> {
    // On Windows a segment such as `C:` would replace the whole path when joined.
    let is_name = |segment: &&str| {
        matches!(
            Path::new(segment).components().collect::<Vec<_>>()[..],
            [Component::Normal(_)]
        )
    };
    if relative.is_empty() || !relative.iter().all(is_name) {
        return None;
    }
    let mut joined = folder.to_path_buf();
    joined.extend(relative);
    Some(joined)
}

/// Every document path stored in the snapshot.
fn referenced_documents(snapshot: &Path) -> Result<Vec<StoredDocument>, String> {
    let conn = rusqlite::Connection::open_with_flags(snapshot, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("{}: {e}", snapshot.display()))?;
    stored_documents(&conn)
}

fn stored_documents(conn: &rusqlite::Connection) -> Result<Vec<StoredDocument>, String> {
    let mut documents = Vec::new();
    for source in &DOCUMENT_COLUMNS {
        let DocumentColumn {
            table,
            column,
            name,
            ..
        } = source;
        let columns = table_columns(conn, "main", table)?;
        if !columns.iter().any(|c| c == column) {
            continue;
        }
        let name = name.filter(|name| columns.iter().any(|c| c == name));
        let rows = conn
            .prepare(&format!(
                "SELECT rowid, {column}, {} FROM {table} WHERE {column} IS NOT NULL AND {column} <> ''",
                name.unwrap_or("NULL")
            ))
            .and_then(|mut statement| {
                statement
                    .query_map([], |row| {
                        Ok((
                            row.get::<_, i64>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, Option<String>>(2)?,
                        ))
                    })?
                    .collect::<rusqlite::Result<Vec<_>>>()
            })
            .map_err(|e| format!("{table}.{column}: {e}"))?;
        documents.extend(rows.into_iter().map(|(rowid, path, name)| StoredDocument {
            source,
            rowid,
            path: PathBuf::from(path),
            name,
        }));
    }
    Ok(documents)
}

/// Restored rows still name the absolute paths of the machine or the documents
/// root the backup was made on, while the restore put the files below
/// `documents_root`. Points each row at its restored copy
/// ([`StoredDocument::restored_copy`]) and returns a line for every row whose
/// file this side still cannot reach.
fn repoint_restored_documents(
    db: &Path,
    documents_root: &Path,
    source_root: Option<&str>,
    reach: PdfScope,
) -> Result<Vec<String>, String> {
    if !db.is_file() {
        return Ok(Vec::new());
    }
    let mut conn = rusqlite::Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|e| format!("{}: {e}", db.display()))?;
    // One transaction: every update fires the audit triggers, which take seconds for thousands of
    // rows one by one, and a failure must not leave the rows half moved.
    let tx = conn
        .transaction()
        .map_err(|e| format!("{}: {e}", db.display()))?;
    let mut unreachable = Vec::new();
    for stored in stored_documents(&tx)? {
        let DocumentColumn {
            table,
            column,
            label,
            ..
        } = stored.source;
        let what = match &stored.name {
            Some(name) => format!("{label} ({name})"),
            None => label.to_string(),
        };
        let current = match stored.restored_copy(documents_root, source_root, reach) {
            Some(copy) if copy != stored.path => {
                tx.execute(
                    &format!("UPDATE {table} SET {column} = ?1 WHERE rowid = ?2"),
                    rusqlite::params![path_string(&copy), stored.rowid],
                )
                .map_err(|e| format!("{table}.{column}: {e}"))?;
                copy
            }
            _ => stored.path,
        };
        if !reach.reaches(&current, documents_root) {
            unreachable.push(if current.is_file() {
                format!(
                    "{what} liegt außerhalb des Dokumente-Ordners: {}",
                    current.display()
                )
            } else {
                format!("{what} fehlt: {}", current.display())
            });
        }
    }
    tx.commit().map_err(|e| format!("{}: {e}", db.display()))?;
    Ok(unreachable)
}

/// Restores the document folders staged in `pending_root` into `documents_root`
/// and points the rows of `db` at them. Best-effort: the DB part of the
/// restore already happened, so failures come back as warnings, as does every
/// row whose file this side cannot reach afterwards.
fn restore_documents(
    pending_root: &Path,
    documents_root: Option<&Path>,
    db: &Path,
    source_root: Option<&str>,
    reach: PdfScope,
) -> Vec<String> {
    let Some(documents_root) = documents_root else {
        return vec![
            "Kein Dokumente-Ordner verfügbar: Belege und Dokumente wurden nicht wiederhergestellt."
                .into(),
        ];
    };
    let mut warnings = Vec::new();
    if let Err(e) = copy_document_dirs(pending_root, documents_root) {
        warnings.push(format!(
            "Belege und Dokumente ließen sich nicht wiederherstellen: {e}"
        ));
    }
    match repoint_restored_documents(db, documents_root, source_root, reach) {
        Ok(unreachable) => warnings.extend(unreachable),
        Err(e) => warnings.push(format!(
            "Die Zeilen ließen sich nicht auf die wiederhergestellten Belege und Dokumente umstellen: {e}"
        )),
    }
    warnings
}

fn add_file(
    zip: &mut ZipWriter<File>,
    entry_name: &str,
    source: &Path,
    options: SimpleFileOptions,
) -> Result<(), String> {
    zip.start_file(entry_name, options)
        .map_err(|e| e.to_string())?;
    let mut file = File::open(source).map_err(|e| format!("{}: {e}", source.display()))?;
    io::copy(&mut file, zip).map_err(|e| format!("{}: {e}", source.display()))?;
    Ok(())
}

fn encrypt_file_in_place(path: &Path, mut password: String) -> Result<(), String> {
    let plain = fs::read(path).map_err(|e| e.to_string())?;
    let encrypted = crypto::encrypt(&plain, &mut password)?;
    fs::write(path, encrypted).map_err(|e| e.to_string())
}

/// Every file below `root` as (absolute path, path relative to `root`).
/// Unreadable entries are an error: a backup must not silently miss PDFs.
fn files_below(root: &Path) -> Result<Vec<(PathBuf, PathBuf)>, String> {
    let mut files = Vec::new();
    for entry in WalkDir::new(root) {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().is_file() {
            continue;
        }
        let relative = entry
            .path()
            .strip_prefix(root)
            .map_err(|e| e.to_string())?
            .to_path_buf();
        files.push((entry.into_path(), relative));
    }
    Ok(files)
}

/// Copies the PDF folders from `from_root` into `to_root`, overwriting files
/// that already exist. A file that cannot be copied (e.g. locked by a PDF
/// viewer) does not stop the others: the staged copies are deleted
/// afterwards, so every skipped file would be lost.
fn copy_document_dirs(from_root: &Path, to_root: &Path) -> Result<(), String> {
    let mut failures = Vec::new();
    for sub in document_dirs() {
        let source_root = from_root.join(sub);
        if !source_root.is_dir() {
            continue;
        }
        for (path, relative) in files_below(&source_root)? {
            let destination = to_root.join(sub).join(relative);
            if let Err(e) = copy_file(&path, &destination) {
                failures.push(format!("{}: {e}", destination.display()));
            }
        }
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(failures.join("; "))
    }
}

fn copy_file(source: &Path, destination: &Path) -> io::Result<()> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(source, destination).map(|_| ())
}

pub fn stage_restore(
    ctx: &Context,
    source_zip: &str,
    sections: Option<PartialRestoreSections>,
    password: Option<String>,
) -> Result<String, String> {
    let source = PathBuf::from(source_zip);
    if !source.is_file() {
        return Err(format!("ZIP missing: {source_zip}"));
    }
    let data_dir = ctx.data_dir.clone();
    fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    let mut staged = StagedRestore {
        mode: RestoreMode::from_sections(sections)?,
        target_db: Some(ctx.database.clone()),
        documents_root: ctx
            .documents_root()
            .inspect_err(|e| eprintln!("[backup] documents dir unavailable at staging: {e}"))
            .ok(),
        source_documents_root: None,
    };

    let decrypted = if is_encrypted_file(&source)? {
        Some(decrypt_to_temp(&source, password, &data_dir)?)
    } else {
        None
    };
    let zip_path = decrypted
        .as_ref()
        .map_or(source.as_path(), |tmp| tmp.0.as_path());

    let pending_root = data_dir.join(PENDING_DIR);
    if pending_root.exists() {
        fs::remove_dir_all(&pending_root).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(&pending_root).map_err(|e| e.to_string())?;

    match extract_backup(zip_path, &pending_root) {
        Ok(manifest) => staged.source_documents_root = manifest.documents_root,
        Err(e) => {
            let _ = fs::remove_dir_all(&pending_root);
            return Err(e);
        }
    }

    if let Err(e) = write_staged_restore(&data_dir, &staged) {
        clear_pending(&data_dir);
        return Err(e);
    }
    Ok(path_string(&pending_root))
}

fn write_staged_restore(data_dir: &Path, staged: &StagedRestore) -> Result<(), String> {
    let json = serde_json::to_string_pretty(staged).map_err(|e| e.to_string())?;
    fs::write(data_dir.join(RESTORE_MODE_FILE), json).map_err(|e| e.to_string())?;
    fs::write(data_dir.join(PENDING_MARKER), b"pending").map_err(|e| e.to_string())
}

/// Plain ZIPs never start with our magic header, so the prefix check is
/// unambiguous.
fn is_encrypted_file(path: &Path) -> Result<bool, String> {
    let mut head = Vec::new();
    File::open(path)
        .map_err(|e| e.to_string())?
        .take(crypto::MAGIC.len() as u64)
        .read_to_end(&mut head)
        .map_err(|e| e.to_string())?;
    Ok(crypto::is_encrypted(&head))
}

fn decrypt_to_temp(
    source: &Path,
    password: Option<String>,
    data_dir: &Path,
) -> Result<TempFile, String> {
    let mut password = password
        .filter(|p| !p.is_empty())
        .ok_or_else(|| PASSWORD_REQUIRED.to_string())?;
    let blob = fs::read(source).map_err(|e| e.to_string())?;
    let plain = crypto::decrypt(&blob, &mut password)?;
    let tmp = TempFile(data_dir.join(DECRYPTED_TMP_FILE));
    fs::write(&tmp.0, plain).map_err(|e| e.to_string())?;
    Ok(tmp)
}

/// Extracts a backup ZIP into `pending_root` after checking that it carries a
/// manifest and a database, both of a supported schema; returns the manifest.
fn extract_backup(zip_path: &Path, pending_root: &Path) -> Result<BackupManifest, String> {
    let file = File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;

    let mut manifest = None;
    let mut found_db = false;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let relative = entry.enclosed_name().ok_or_else(|| {
            format!(
                "Unsicherer Pfad im Backup: {}",
                String::from_utf8_lossy(entry.name_raw())
            )
        })?;

        if relative == Path::new(MANIFEST_NAME) {
            let mut content = String::new();
            entry
                .read_to_string(&mut content)
                .map_err(|e| e.to_string())?;
            manifest = Some(BackupManifest::parse_supported(&content)?);
            continue;
        }

        let target = pending_root.join(&relative);
        if entry.is_dir() {
            fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = File::create(&target).map_err(|e| e.to_string())?;
        io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        found_db |= relative == Path::new(DB_ENTRY);
    }

    let manifest = manifest.ok_or("Kein manifest.json im Backup gefunden.")?;
    if !found_db {
        return Err("Keine zettel.db im Backup gefunden.".into());
    }
    ensure_supported_schema(database_schema(&pending_root.join(DB_ENTRY))?)?;
    Ok(manifest)
}

/// Why the mode file of a staged restore cannot be used.
#[derive(Debug)]
enum StagedRestoreError {
    /// Reading the file failed; it may well succeed at the next start.
    Unreadable(String),
    /// The file holds no restore this version understands. It is not guessed
    /// at: restoring more or less than the user chose is worse than restoring
    /// nothing, so the caller discards it.
    Invalid(String),
}

/// A missing mode file comes from a version that only knew full restores
/// (0.2.0 to 0.3.0).
fn read_staged_restore(data_dir: &Path) -> Result<StagedRestore, StagedRestoreError> {
    let json = match fs::read(data_dir.join(RESTORE_MODE_FILE)) {
        Ok(json) => json,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Ok(StagedRestore {
                mode: RestoreMode::Full,
                target_db: None,
                documents_root: None,
                source_documents_root: None,
            })
        }
        Err(e) => {
            return Err(StagedRestoreError::Unreadable(format!(
                "{RESTORE_MODE_FILE}: {e}"
            )))
        }
    };
    serde_json::from_slice(&json)
        .map_err(|e| StagedRestoreError::Invalid(format!("{RESTORE_MODE_FILE}: {e}")))
}

/// Drops a staged restore that will not be applied, so the (possibly
/// decrypted) backup does not stay behind in the app-data dir.
pub fn discard_pending_restore(ctx: &Context) -> Result<(), String> {
    clear_pending(&ctx.data_dir);
    Ok(())
}

/// Removes the staged restore and its marker files.
fn clear_pending(data_dir: &Path) {
    let results = [
        fs::remove_dir_all(data_dir.join(PENDING_DIR)),
        fs::remove_file(data_dir.join(PENDING_MARKER)),
        fs::remove_file(data_dir.join(RESTORE_MODE_FILE)),
    ];
    for error in results.into_iter().filter_map(Result::err) {
        if error.kind() != io::ErrorKind::NotFound {
            eprintln!("[backup] could not clear pending restore: {error}");
        }
    }
}

/// What applying a staged full restore did.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct RestoreOutcome {
    /// False when nothing was staged to apply: no restore waiting, or a partial
    /// one left over from an earlier session, which is discarded.
    pub applied: bool,
    /// Documents that could not be restored, and rows whose file this side cannot
    /// reach after the restore. The database was replaced all the same: the
    /// previous PDFs stay where they were, and the staged copies of the ones
    /// that could not be restored are gone.
    pub warnings: Vec<String>,
}

/// Applies a staged full restore. The desktop app calls it at startup, BEFORE
/// the SQL plugin opens the DB, so it takes the directories instead of a
/// [`Context`] (the builder hasn't initialized yet). Best-effort: errors are
/// logged to stderr, and a restore that cannot be applied is dropped or kept
/// for the next start as [`apply_pending_restore`] describes, so the app can
/// still boot. `documents_dir` is the user's documents folder, only consulted
/// when the staged restore did not record a documents root.
pub fn apply_pending_full_restore(
    data_dir: &Path,
    config_dir: &Path,
    documents_dir: Option<&Path>,
) {
    let current_root =
        documents_dir.map(|documents| tenants::active_documents_root(data_dir, documents));
    match apply_full_restore(
        data_dir,
        config_dir,
        current_root.as_deref(),
        PdfScope::RootAndReferenced,
    ) {
        Ok(outcome) => {
            for warning in outcome.warnings {
                eprintln!("[backup] {warning}");
            }
        }
        Err(e) => eprintln!("[backup] {e}"),
    }
}

/// Applies a staged full restore to the database and documents of `ctx` and
/// says what happened; the server calls it (`zettel-host apply-restore`) at
/// startup and for a restore it runs itself, with its database closed.
///
/// An error means the database was not replaced, and the staged restore is
/// dropped if it cannot be read at all (it is not guessed at) and kept
/// otherwise, for the next try. The previous database stays in place and points
/// at the previous PDFs, so they are not overwritten.
pub fn apply_pending_restore(ctx: &Context) -> Result<RestoreOutcome, String> {
    let current_root = match &ctx.documents {
        Documents::DataSetOfRun(root) => root.as_deref(),
        Documents::Fixed(_) => None,
    };
    apply_full_restore(
        &ctx.data_dir,
        &ctx.config_dir,
        current_root,
        PdfScope::of(&ctx.documents),
    )
}

/// `reach` says which files the restored rows may point at on this side; `current_root` is where
/// the PDFs of a restore staged by an older version go, which did not record that.
fn apply_full_restore(
    data_dir: &Path,
    config_dir: &Path,
    current_root: Option<&Path>,
    reach: PdfScope,
) -> Result<RestoreOutcome, String> {
    if !data_dir.join(PENDING_MARKER).exists() {
        return Ok(RestoreOutcome::default());
    }
    let pending_root = data_dir.join(PENDING_DIR);
    if !pending_root.is_dir() {
        clear_pending(data_dir);
        return Ok(RestoreOutcome::default());
    }
    let staged = match read_staged_restore(data_dir) {
        Ok(staged) => staged,
        Err(StagedRestoreError::Unreadable(e)) => {
            return Err(format!("staged restore kept for the next start: {e}"));
        }
        Err(StagedRestoreError::Invalid(e)) => {
            clear_pending(data_dir);
            return Err(format!("discarding the staged restore: {e}"));
        }
    };
    // The frontend applies a partial restore right after staging it, in the
    // same session. One found at startup is left over from a session that
    // ended in between, or from an older version whose selection this one
    // refuses; it goes together with the (possibly decrypted) backup.
    if matches!(staged.mode, RestoreMode::Partial { .. }) {
        clear_pending(data_dir);
        return Ok(RestoreOutcome::default());
    }

    let target = staged.resolve_target(data_dir, config_dir);
    let pending_db = pending_root.join(DB_ENTRY);
    if pending_db.is_file() {
        place_restored_db(&pending_db, &target).map_err(|e| {
            format!(
                "could not place restored DB at {}, keeping the staged restore: {e}",
                target.display()
            )
        })?;
    }
    let documents_root = staged.resolve_documents_root(current_root);
    let warnings = restore_documents(
        &pending_root,
        documents_root.as_deref(),
        &target,
        staged.source_documents_root.as_deref(),
        reach,
    );
    clear_pending(data_dir);
    Ok(RestoreOutcome {
        applied: true,
        warnings,
    })
}

/// Moves the staged DB over the live one. The previous DB moves to `.db.bak`
/// together with its WAL and shared-memory files: left behind, SQLite would
/// replay the old WAL onto the restored DB, and without it the `.bak` would
/// miss the last committed changes. If the staged DB cannot be placed, the
/// previous files are moved back so the app does not start on an empty
/// database.
fn place_restored_db(pending_db: &Path, live_db: &Path) -> Result<(), String> {
    if let Some(parent) = live_db.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let live_files = sqlite_files(live_db);
    let backup_files = sqlite_files(&live_db.with_extension("db.bak"));
    // Without a live DB (a run that stopped between moving it away and placing the restored one),
    // the `.bak` is the only copy of the previous data: it stays.
    if live_db.exists() {
        for stale in &backup_files {
            remove_if_present(stale).map_err(|e| format!("{}: {e}", stale.display()))?;
        }
        move_present_files(&live_files, &backup_files)?;
    }

    let placed = fs::rename(pending_db, live_db)
        .or_else(|_| fs::copy(pending_db, live_db).map(|_| ()))
        .map_err(|e| e.to_string());
    if placed.is_err() {
        if let Err(e) = move_present_files(&backup_files, &live_files) {
            eprintln!("[backup] could not move previous DB back: {e}");
        }
    }
    placed
}

/// The DB file followed by its companion files.
fn sqlite_files(db: &Path) -> Vec<PathBuf> {
    std::iter::once(db.to_path_buf())
        .chain(SQLITE_COMPANION_SUFFIXES.map(|suffix| with_suffix(db, suffix)))
        .collect()
}

/// Renames each existing `from[i]` to `to[i]`. All-or-nothing: on failure the
/// files moved so far go back.
fn move_present_files(from: &[PathBuf], to: &[PathBuf]) -> Result<(), String> {
    let mut moved = Vec::new();
    for (source, destination) in from.iter().zip(to) {
        if !source.exists() {
            continue;
        }
        if let Err(e) = fs::rename(source, destination) {
            for (source, destination) in moved {
                let _ = fs::rename(destination, source);
            }
            return Err(format!(
                "{} → {}: {e}",
                source.display(),
                destination.display()
            ));
        }
        moved.push((source, destination));
    }
    Ok(())
}

fn remove_if_present(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Post-init partial restore. Runs after the SQL plugin opened the DB — opens a
/// second `rusqlite` connection to the same file (SQLite handles concurrent
/// connections via locks), attaches the staged backup DB, and replaces the
/// customers inside a single transaction.
pub fn apply_pending_partial_restore(ctx: &Context) -> Result<(), String> {
    apply_partial_restore(&ctx.data_dir, &ctx.config_dir)
}

/// Clears the staged files after every attempt, failed ones included: the
/// frontend stages again for each attempt, and a failed one must not leave
/// the (possibly decrypted) backup behind in the app-data dir. A selection
/// staged by an older version that this one no longer restores on its own is
/// refused the same way, before the DB is touched. Only a mode file that
/// cannot be read at all stays, for the next start to deal with.
fn apply_partial_restore(data_dir: &Path, config_dir: &Path) -> Result<(), String> {
    let pending_root = data_dir.join(PENDING_DIR);
    if !data_dir.join(PENDING_MARKER).exists() || !pending_root.is_dir() {
        return Err("Keine ausstehende Wiederherstellung gefunden.".into());
    }
    let staged = match read_staged_restore(data_dir) {
        Ok(staged) => staged,
        Err(StagedRestoreError::Unreadable(e)) => {
            return Err(format!(
                "Die vorbereitete Wiederherstellung ließ sich nicht lesen ({e})."
            ));
        }
        Err(StagedRestoreError::Invalid(e)) => {
            clear_pending(data_dir);
            return Err(format!(
                "Die vorbereitete Wiederherstellung war unlesbar und wurde verworfen ({e})."
            ));
        }
    };
    let RestoreMode::Partial { sections } = staged.mode else {
        return Err("Volle Wiederherstellung — bitte App neu starten.".into());
    };

    let target = staged.resolve_target(data_dir, config_dir);
    let restored = sections
        .ensure_restorable_alone()
        .and_then(|()| restore_staged_customers(&pending_root, &target));
    clear_pending(data_dir);
    restored
}

fn restore_staged_customers(pending_root: &Path, live_db: &Path) -> Result<(), String> {
    let staged_db = pending_root.join(DB_ENTRY);
    if !staged_db.is_file() {
        return Err("Backup-Datenbank fehlt im pending-Ordner.".into());
    }
    restore_customers(live_db, &staged_db)
}

/// Replaces the customers of `live_db` with those of `staged_db`.
/// All-or-nothing: the transaction rolls back when a live row would point at
/// a customer the backup lacks or holds as a different one, or when a
/// declared reference would dangle.
///
/// The audit and seal-lock triggers are dropped for the copy and recreated
/// from their stored SQL before the commit, so the audit triggers do not log
/// every copied row. The restore leaves one `restore` row in `audit_log`
/// instead.
fn restore_customers(live_db: &Path, staged_db: &Path) -> Result<(), String> {
    let mut conn = rusqlite::Connection::open(live_db).map_err(|e| e.to_string())?;
    // Both must run outside the transaction: `PRAGMA foreign_keys` is a no-op
    // inside one and ATTACH is rejected. Dropping the connection detaches.
    conn.execute_batch("PRAGMA foreign_keys=OFF;")
        .map_err(|e| e.to_string())?;
    conn.execute(
        "ATTACH DATABASE ?1 AS bak",
        [staged_db.to_string_lossy().as_ref()],
    )
    .map_err(|e| e.to_string())?;

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let columns =
        shared_columns(&tx, CUSTOMERS_TABLE).map_err(|e| format!("{CUSTOMERS_TABLE}: {e}"))?;
    ensure_references_keep_their_customers(&tx)?;
    let violations_before = foreign_key_violations(&tx)?;
    let triggers = drop_triggers(&tx)?;
    tx.execute_batch(&format!(
        "DELETE FROM main.{CUSTOMERS_TABLE};
         INSERT INTO main.{CUSTOMERS_TABLE} ({columns}) SELECT {columns} FROM bak.{CUSTOMERS_TABLE};"
    ))
    .map_err(|e| format!("{CUSTOMERS_TABLE}: {e}"))?;
    ensure_no_new_dangling_references(&tx, &violations_before)?;
    record_restore(&tx)?;
    recreate_triggers(&tx, &triggers)?;
    tx.commit().map_err(|e| e.to_string())
}

/// Live rows that would point at a different customer, or at none, once the
/// backup's customers replace the live ones: the backup lacks their customer
/// or holds another one under its id (a backup of another database). The
/// customer number and creation time tell them apart; neither changes after a
/// customer is created. Rows that already point at nothing are left alone.
fn ensure_references_keep_their_customers(conn: &rusqlite::Connection) -> Result<(), String> {
    let referencing_tables: Vec<String> = conn
        .prepare(
            "SELECT m.name FROM main.sqlite_master m, pragma_table_info(m.name, 'main') c
             WHERE m.type = 'table' AND c.name = ?1",
        )
        .and_then(|mut statement| {
            statement
                .query_map([CUSTOMER_REFERENCE_COLUMN], |row| row.get(0))?
                .collect()
        })
        .map_err(|e| format!("{CUSTOMER_REFERENCE_COLUMN}: {e}"))?;
    let mut repointed: i64 = 0;
    for table in &referencing_tables {
        repointed += conn
            .query_row(
                &format!(
                    "SELECT COUNT(*) FROM main.\"{table}\" r
                     JOIN main.{CUSTOMERS_TABLE} live ON live.id = r.{CUSTOMER_REFERENCE_COLUMN}
                     WHERE NOT EXISTS (
                       SELECT 1 FROM bak.{CUSTOMERS_TABLE} b
                       WHERE b.id = live.id AND b.customer_number = live.customer_number
                         AND b.created_at = live.created_at)"
                ),
                [],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|e| format!("{table}: {e}"))?;
    }
    if repointed == 0 {
        return Ok(());
    }
    Err(format!(
        "Teil-Wiederherstellung abgebrochen: {repointed} Rechnungen, Angebote, Vorlagen oder Projekte gehören zu Kunden, die in dieser Sicherung fehlen oder dort ein anderer Kunde sind. Bitte das Backup vollständig wiederherstellen."
    ))
}

/// `(name, CREATE TRIGGER sql)` of every trigger in `main`.
type TriggerDefinition = (String, String);

/// Drops every trigger of `main` and returns their definitions.
fn drop_triggers(conn: &rusqlite::Connection) -> Result<Vec<TriggerDefinition>, String> {
    let triggers: Vec<TriggerDefinition> = conn
        .prepare("SELECT name, sql FROM main.sqlite_master WHERE type = 'trigger'")
        .and_then(|mut statement| {
            statement
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect()
        })
        .map_err(|e| format!("Trigger lesen: {e}"))?;
    for (name, _) in &triggers {
        conn.execute_batch(&format!(
            "DROP TRIGGER main.\"{}\";",
            name.replace('"', "\"\"")
        ))
        .map_err(|e| format!("Trigger {name} entfernen: {e}"))?;
    }
    Ok(triggers)
}

fn recreate_triggers(
    conn: &rusqlite::Connection,
    triggers: &[TriggerDefinition],
) -> Result<(), String> {
    for (name, sql) in triggers {
        conn.execute_batch(sql)
            .map_err(|e| format!("Trigger {name} wiederherstellen: {e}"))?;
    }
    Ok(())
}

/// The one `audit_log` entry a partial restore leaves; the replaced rows
/// themselves are not logged.
fn record_restore(conn: &rusqlite::Connection) -> Result<(), String> {
    let details = serde_json::json!({ "sections": [CUSTOMERS_TABLE] });
    conn.execute(
        "INSERT INTO main.audit_log (table_name, row_id, action, new_values)
         VALUES ('backup', 0, 'restore', ?1)",
        [details.to_string()],
    )
    .map_err(|e| format!("audit_log: {e}"))?;
    Ok(())
}

/// One row of `PRAGMA foreign_key_check`: table, rowid, parent table, FK id.
type ForeignKeyViolation = (String, Option<i64>, String, i64);

fn foreign_key_violations(
    conn: &rusqlite::Connection,
) -> Result<HashSet<ForeignKeyViolation>, String> {
    let mut statement = conn
        .prepare("PRAGMA main.foreign_key_check")
        .map_err(|e| e.to_string())?;
    let violations = statement
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<_>>()
        .map_err(|e| e.to_string())?;
    Ok(violations)
}

/// Violations that existed before the restore are the live DB's own and do
/// not block it; a new one means a row points at a customer the backup lacks.
/// The customers themselves declare no references, so none of their rows can
/// hide behind an old violation.
fn ensure_no_new_dangling_references(
    conn: &rusqlite::Connection,
    before: &HashSet<ForeignKeyViolation>,
) -> Result<(), String> {
    let after = foreign_key_violations(conn)?;
    let mut new = after.iter().filter(|v| !before.contains(*v));
    let Some((table, _, parent, _)) = new.next() else {
        return Ok(());
    };
    Err(format!(
        "Teil-Wiederherstellung abgebrochen: {} Verweise würden ins Leere zeigen (z. B. {table} → {parent}). Bitte das Backup vollständig wiederherstellen.",
        new.count() + 1
    ))
}

/// Quoted, comma-separated columns present in both `main.table` and
/// `bak.table`. A backup from an older schema lacks newer columns; those fall
/// back to their DB defaults instead of failing the column-count match.
fn shared_columns(conn: &rusqlite::Connection, table: &str) -> Result<String, String> {
    let backup_columns = table_columns(conn, "bak", table)?;
    let shared: Vec<String> = table_columns(conn, "main", table)?
        .into_iter()
        .filter(|column| backup_columns.contains(column))
        .map(|column| format!("\"{}\"", column.replace('"', "\"\"")))
        .collect();
    if shared.is_empty() {
        return Err("Tabelle fehlt im Backup.".into());
    }
    Ok(shared.join(", "))
}

/// Column names of `schema.table`; empty when the table does not exist.
fn table_columns(
    conn: &rusqlite::Connection,
    schema: &str,
    table: &str,
) -> Result<Vec<String>, String> {
    let read = || -> rusqlite::Result<Vec<String>> {
        conn.prepare("SELECT name FROM pragma_table_info(?1, ?2)")?
            .query_map([table, schema], |row| row.get(0))?
            .collect()
    };
    read().map_err(|e| format!("{schema}.{table}: {e}"))
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(test)]
mod portable_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::migrations::build_migrations;
    use crate::tenants::SANDBOX_FLAG_FILE;
    use crate::testutil::TempDir;
    use rusqlite::Connection;
    use std::collections::BTreeMap;

    fn sections(customers: bool, invoices: bool, settings: bool) -> PartialRestoreSections {
        PartialRestoreSections {
            customers,
            invoices,
            settings,
        }
    }

    fn partial(sections: PartialRestoreSections) -> RestoreMode {
        RestoreMode::Partial { sections }
    }

    /// DB at the current schema version, as a backup snapshot would be.
    fn open_current_db(path: &Path) -> Connection {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(&format!("PRAGMA user_version = {CURRENT_SCHEMA};"))
            .unwrap();
        conn
    }

    /// The columns of the real `audit_log` that the restore touches.
    const AUDIT_LOG_DDL: &str = "CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT NOT NULL,
        row_id INTEGER NOT NULL,
        action TEXT NOT NULL,
        new_values TEXT
    );";

    /// DB with customer 1, an invoice of it and a seal, each tagged `tag`.
    /// Customer 1 has the same number and creation time in every such DB, as
    /// in backups of one database.
    fn create_db(path: &Path, tag: &str) {
        open_current_db(path)
            .execute_batch(&format!(
                "{AUDIT_LOG_DDL}
                 CREATE TABLE customers (id INTEGER PRIMARY KEY, tag TEXT,
                   customer_number TEXT NOT NULL DEFAULT 'K-0001', created_at INTEGER NOT NULL DEFAULT 1);
                 CREATE TABLE invoices (id INTEGER PRIMARY KEY, tag TEXT,
                   customer_id INTEGER NOT NULL REFERENCES customers(id));
                 CREATE TABLE invoice_seals (id INTEGER PRIMARY KEY AUTOINCREMENT, tag TEXT, hash TEXT);
                 INSERT INTO customers (id, tag) VALUES (1, '{tag}');
                 INSERT INTO invoices (tag, customer_id) VALUES ('{tag}', 1);
                 INSERT INTO invoice_seals (tag, hash) VALUES ('{tag}', '{tag}-1');"
            ))
            .unwrap();
    }

    /// DB built by the first `count` real migrations.
    fn migrated_db(path: &Path, count: usize) -> Connection {
        let conn = Connection::open(path).unwrap();
        for migration in build_migrations().into_iter().take(count) {
            conn.execute_batch(migration.sql).unwrap();
        }
        conn
    }

    fn tag_of(path: &Path, table: &str) -> String {
        Connection::open(path)
            .unwrap()
            .query_row(&format!("SELECT tag FROM {table}"), [], |row| row.get(0))
            .unwrap()
    }

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut zip = ZipWriter::new(File::create(path).unwrap());
        for (name, content) in entries {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(content).unwrap();
        }
        zip.finish().unwrap();
    }

    fn manifest_json(schema: u32) -> String {
        serde_json::to_string(&BackupManifest::new(schema, Some(3))).unwrap()
    }

    /// Separate app-data, app-config and documents dirs, as on Linux.
    struct AppDirs {
        root: TempDir,
        data: PathBuf,
        config: PathBuf,
        documents: PathBuf,
    }

    impl AppDirs {
        fn new(label: &str) -> Self {
            let root = TempDir::new(label);
            let [data, config, documents] =
                ["data", "config", "documents"].map(|name| root.path().join(name));
            for dir in [&data, &config] {
                fs::create_dir_all(dir).unwrap();
            }
            Self {
                root,
                data,
                config,
                documents,
            }
        }

        /// Writes what `stage_restore` leaves behind and returns the pending dir.
        fn stage(&self, mode: RestoreMode, target_db: Option<PathBuf>) -> PathBuf {
            let pending = self.data.join(PENDING_DIR);
            fs::create_dir_all(&pending).unwrap();
            let staged = StagedRestore {
                mode,
                target_db,
                documents_root: None,
                source_documents_root: None,
            };
            write_staged_restore(&self.data, &staged).unwrap();
            pending
        }
    }

    #[test]
    fn only_the_customers_restore_on_their_own() {
        assert_eq!(RestoreMode::from_sections(None), Ok(RestoreMode::Full));
        assert_eq!(
            RestoreMode::from_sections(Some(sections(true, true, true))),
            Ok(RestoreMode::Full)
        );
        assert_eq!(
            RestoreMode::from_sections(Some(sections(true, false, false))),
            Ok(partial(sections(true, false, false)))
        );
        for refused in [
            sections(false, true, false),
            sections(false, false, true),
            sections(true, true, false),
            sections(true, false, true),
            sections(false, true, true),
            sections(false, false, false),
        ] {
            assert_eq!(
                RestoreMode::from_sections(Some(refused)),
                Err(CUSTOMERS_ONLY.to_string()),
                "{refused:?}"
            );
        }
    }

    fn kleinunternehmer_state(path: &Path) -> (Vec<(i64, i64)>, i64) {
        let conn = Connection::open(path).unwrap();
        let periods = conn
            .prepare("SELECT valid_from, is_kleinunternehmer FROM kleinunternehmer_periods ORDER BY valid_from")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        let flag = conn
            .query_row("SELECT is_kleinunternehmer FROM settings", [], |row| {
                row.get(0)
            })
            .unwrap();
        (periods, flag)
    }

    /// The migrations before the one that adds `kleinunternehmer_periods` (schema 34).
    const MIGRATIONS_BEFORE_KLEINUNTERNEHMER_PERIODS: usize = 33;

    #[test]
    fn the_kleinunternehmer_migration_starts_the_periods_from_the_current_flag() {
        let dir = TempDir::new("migrate-ku-periods");
        let path = dir.path().join("zettel.db");
        let migrations = build_migrations();
        let conn = migrated_db(&path, MIGRATIONS_BEFORE_KLEINUNTERNEHMER_PERIODS);
        conn.execute_batch(
            "INSERT OR IGNORE INTO settings (id) VALUES (1);
             UPDATE settings SET is_kleinunternehmer = 0;",
        )
        .unwrap();
        conn.execute_batch(migrations[MIGRATIONS_BEFORE_KLEINUNTERNEHMER_PERIODS].sql)
            .unwrap();
        drop(conn);

        assert_eq!(kleinunternehmer_state(&path), (vec![(0, 0)], 0));
    }

    /// Audit triggers on a few tables and the lock triggers of the real schema.
    fn add_audit_and_lock_triggers(path: &Path) {
        let mut ddl = String::new();
        for table in ["customers", "invoices"] {
            for (event, row) in [("INSERT", "NEW"), ("UPDATE", "NEW"), ("DELETE", "OLD")] {
                ddl.push_str(&format!(
                    "CREATE TRIGGER audit_{table}_{event} AFTER {event} ON {table}
                     BEGIN
                       INSERT INTO audit_log (table_name, row_id, action)
                       VALUES ('{table}', {row}.id, lower('{event}'));
                     END;"
                ));
            }
        }
        for table in ["audit_log", "invoice_seals"] {
            for event in ["UPDATE", "DELETE"] {
                ddl.push_str(&format!(
                    "CREATE TRIGGER {table}_no_{event} BEFORE {event} ON {table}
                     BEGIN SELECT RAISE(ABORT, 'locked'); END;"
                ));
            }
        }
        Connection::open(path).unwrap().execute_batch(&ddl).unwrap();
    }

    fn trigger_sql(path: &Path) -> BTreeMap<String, String> {
        let conn = Connection::open(path).unwrap();
        let mut statement = conn
            .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'")
            .unwrap();
        let triggers = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        triggers
    }

    /// `(table_name, row_id, action, new_values)` of every `audit_log` row.
    fn audit_rows(path: &Path) -> Vec<(String, i64, String, Option<String>)> {
        let conn = Connection::open(path).unwrap();
        let mut statement = conn
            .prepare("SELECT table_name, row_id, action, new_values FROM audit_log ORDER BY id")
            .unwrap();
        let rows = statement
            .query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        rows
    }

    fn row_count(path: &Path, table: &str) -> i64 {
        Connection::open(path)
            .unwrap()
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap()
    }

    fn restore_details(path: &Path) -> serde_json::Value {
        let (.., details) = audit_rows(path).remove(0);
        serde_json::from_str(&details.unwrap()).unwrap()
    }

    #[test]
    fn restoring_customers_replaces_only_the_customers() {
        let dir = TempDir::new("restore-customers");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        create_db(&live, "live");
        create_db(&staged, "backup");

        restore_customers(&live, &staged).unwrap();

        assert_eq!(tag_of(&live, "customers"), "backup");
        assert_eq!(tag_of(&live, "invoices"), "live");
        assert_eq!(tag_of(&live, "invoice_seals"), "live");
    }

    #[test]
    fn restore_passes_the_audit_and_lock_triggers_and_logs_one_restore_row() {
        let dir = TempDir::new("restore-triggers");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        create_db(&live, "live");
        create_db(&staged, "backup");
        add_audit_and_lock_triggers(&live);
        let triggers_before = trigger_sql(&live);

        restore_customers(&live, &staged).unwrap();

        assert_eq!(trigger_sql(&live), triggers_before);
        let rows = audit_rows(&live);
        assert_eq!(rows.len(), 1, "{rows:?}");
        assert_eq!(
            (rows[0].0.as_str(), rows[0].1, rows[0].2.as_str()),
            ("backup", 0, "restore")
        );
        assert_eq!(
            restore_details(&live),
            serde_json::json!({ "sections": ["customers"] })
        );
    }

    #[test]
    fn the_recreated_triggers_log_and_lock_again() {
        let dir = TempDir::new("restore-triggers-active");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        create_db(&live, "live");
        create_db(&staged, "backup");
        add_audit_and_lock_triggers(&live);
        restore_customers(&live, &staged).unwrap();

        let conn = Connection::open(&live).unwrap();
        conn.execute(
            "INSERT INTO customers (tag, customer_number) VALUES ('later', 'K-0002')",
            [],
        )
        .unwrap();
        let lock = conn.execute("DELETE FROM invoice_seals", []);

        assert!(lock.is_err());
        assert_eq!(audit_rows(&live).last().unwrap().2, "insert");
    }

    #[test]
    fn a_failed_restore_keeps_the_triggers_and_logs_nothing() {
        let dir = TempDir::new("restore-triggers-rollback");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        create_db(&live, "live");
        open_current_db(&staged)
            .execute_batch("CREATE TABLE invoices (id INTEGER PRIMARY KEY, tag TEXT);")
            .unwrap();
        add_audit_and_lock_triggers(&live);
        let triggers_before = trigger_sql(&live);

        let err = restore_customers(&live, &staged).unwrap_err();

        assert!(err.contains("Tabelle fehlt im Backup"), "{err}");
        assert_eq!(trigger_sql(&live), triggers_before);
        assert!(audit_rows(&live).is_empty());
        assert_eq!(tag_of(&live, "customers"), "live");
    }

    #[test]
    fn dangling_references_the_live_db_already_had_do_not_block_a_restore() {
        let dir = TempDir::new("restore-old-dangling");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        create_db(&live, "live");
        create_db(&staged, "backup");
        Connection::open(&live)
            .unwrap()
            .execute_batch(
                "PRAGMA foreign_keys=OFF;
                 INSERT INTO invoices (tag, customer_id) VALUES ('orphan', 7);",
            )
            .unwrap();

        restore_customers(&live, &staged).unwrap();

        assert_eq!(tag_of(&live, "customers"), "backup");
    }

    #[test]
    fn restore_fills_customer_columns_missing_in_an_older_backup_with_defaults() {
        let dir = TempDir::new("restore-older-schema");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        create_db(&live, "live");
        Connection::open(&live)
            .unwrap()
            .execute_batch(
                "ALTER TABLE customers ADD COLUMN \"leitweg id\" TEXT NOT NULL DEFAULT 'keine';",
            )
            .unwrap();
        create_db(&staged, "backup");

        restore_customers(&live, &staged).unwrap();

        let leitweg_id: String = Connection::open(&live)
            .unwrap()
            .query_row("SELECT \"leitweg id\" FROM customers", [], |row| row.get(0))
            .unwrap();
        assert_eq!(tag_of(&live, "customers"), "backup");
        assert_eq!(leitweg_id, "keine");
    }

    #[test]
    fn restore_ignores_customer_columns_the_live_schema_does_not_have() {
        let dir = TempDir::new("restore-newer-columns");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        create_db(&live, "live");
        create_db(&staged, "backup");
        Connection::open(&staged)
            .unwrap()
            .execute_batch("ALTER TABLE customers ADD COLUMN extra TEXT;")
            .unwrap();

        restore_customers(&live, &staged).unwrap();

        assert_eq!(tag_of(&live, "customers"), "backup");
    }

    const JAN_15: i64 = 1_768_435_200;
    const FEB_02: i64 = 1_769_990_400;
    const MAR_10: i64 = 1_773_100_800;
    const APR_05: i64 = 1_775_347_200;
    const APR_10: i64 = 1_775_779_200;
    const JUL_01: i64 = 1_782_864_000;
    const BOOKING_KEY: &str = "camt053:REF-1";

    /// The state a backup and the live DB share: customer K-0001 with invoice
    /// RE-2026-0001 (Q1 2026, 100 € + 19 € VAT, sent), regular taxation on the
    /// accrual basis, quarterly returns.
    fn seed_business_at_backup(conn: &Connection) {
        conn.execute_batch(&format!(
            "UPDATE settings SET is_kleinunternehmer = 0, vat_accounting = 'accrual',
                                 vat_filing_period = 'quarter', invoice_number_counter = 1;
             UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0;
             INSERT INTO customers (id, customer_number, name, created_at) VALUES (1, 'K-0001', 'Acme', {JAN_15});
             INSERT INTO invoices (id, number, customer_id, issue_date, due_date, status, subtotal, vat_amount, total)
               VALUES (1, 'RE-2026-0001', 1, {JAN_15}, {FEB_02}, 'sent', 10000, 1900, 11900);"
        ))
        .unwrap();
    }

    /// What happened live after the backup: the invoice was paid by a matched
    /// bank booking, a second invoice was issued, Q1 was filed, an expense was
    /// paid, the business became Kleinunternehmer from 1 July and switched to
    /// the cash basis and monthly returns.
    fn seed_business_after_backup(conn: &Connection) {
        conn.execute_batch(&format!(
            "INSERT INTO bank_accounts (id, iban, name) VALUES (1, 'DE02120300000000202051', 'Giro');
             INSERT INTO bank_transactions (booking_key, account_id, booked_on, amount_cent, source)
               VALUES ('{BOOKING_KEY}', 1, {FEB_02}, 11900, 'camt053');
             INSERT INTO invoice_payments (invoice_id, paid_at, amount_cent, source, bank_transaction_id)
               VALUES (1, {FEB_02}, 11900, 'camt053', '{BOOKING_KEY}');
             UPDATE invoices SET status = 'paid', amount_paid_cent = 11900, paid_at = {FEB_02} WHERE id = 1;
             INSERT INTO invoices (id, number, customer_id, issue_date, due_date, status, subtotal, vat_amount, total)
               VALUES (2, 'RE-2026-0002', 1, {MAR_10}, {APR_10}, 'sent', 5000, 950, 5950);
             UPDATE settings SET invoice_number_counter = 2;
             INSERT INTO vat_filings (year, period, filed_at, channel, payable_cent, kennzahlen)
               VALUES (2026, '41', {APR_10}, 'elster', 2850, '{{}}');
             INSERT INTO expenses (id, internal_number, vendor_id, issue_date, status, subtotal, vat_amount, total)
               VALUES (1, 'EX-2026-0001', 1, {APR_05}, 'paid', 1000, 190, 1190);
             INSERT INTO expense_payments (expense_id, paid_at, amount_cent) VALUES (1, {APR_05}, 1190);
             INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES ({JUL_01}, 1);
             UPDATE settings SET is_kleinunternehmer = 1, vat_accounting = 'cash', vat_filing_period = 'month';"
        ))
        .unwrap();
    }

    /// An older backup at `staged` and the live DB at `live` that went on
    /// from it, both built by the real migrations.
    fn create_backup_and_later_live_db(live: &Path, staged: &Path) {
        let all_migrations = build_migrations().len();
        seed_business_at_backup(&migrated_db(staged, all_migrations));
        let live_db = migrated_db(live, all_migrations);
        seed_business_at_backup(&live_db);
        seed_business_after_backup(&live_db);
    }

    /// Every row of every table except the restore's own bookkeeping, for
    /// comparing a DB before and after a restore.
    fn rows_outside(path: &Path, excluded: &[&str]) -> BTreeMap<String, Vec<String>> {
        let conn = Connection::open(path).unwrap();
        let tables: Vec<String> = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        let mut dump = BTreeMap::new();
        for table in tables
            .into_iter()
            .filter(|t| !excluded.contains(&t.as_str()))
        {
            let mut statement = conn
                .prepare(&format!("SELECT * FROM \"{table}\" ORDER BY rowid"))
                .unwrap();
            let width = statement.column_count();
            let rows = statement
                .query_map([], |row| {
                    (0..width)
                        .map(|i| row.get_ref(i).map(|value| format!("{value:?}")))
                        .collect::<rusqlite::Result<Vec<_>>>()
                        .map(|values| values.join("|"))
                })
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap();
            dump.insert(table, rows);
        }
        dump
    }

    const RESTORE_BOOKKEEPING: [&str; 3] = ["customers", "audit_log", "sqlite_sequence"];

    fn query_text(path: &Path, sql: &str) -> String {
        Connection::open(path)
            .unwrap()
            .query_row(sql, [], |row| row.get(0))
            .unwrap()
    }

    /// Stages `mode_json` as an older version wrote it, with `backup_db` as
    /// the staged backup, and returns the pending dir.
    fn stage_as_written(dirs: &AppDirs, mode_json: &str, backup_db: &Path) -> PathBuf {
        let pending = dirs.data.join(PENDING_DIR);
        fs::create_dir_all(&pending).unwrap();
        fs::copy(backup_db, pending.join(DB_ENTRY)).unwrap();
        fs::write(dirs.data.join(RESTORE_MODE_FILE), mode_json).unwrap();
        fs::write(dirs.data.join(PENDING_MARKER), b"pending").unwrap();
        pending
    }

    /// Restoring the invoices alone used to leave the matched bank booking
    /// unassigned and change the figures of the filed first quarter; restoring
    /// the settings alone took back the cash basis, the monthly returns and the
    /// Kleinunternehmer change under periods already filed.
    #[test]
    fn a_staged_restore_of_invoices_or_settings_from_an_older_version_is_refused_untouched() {
        let dirs = AppDirs::new("legacy-tax-sections");
        let (live, backup) = (
            dirs.config.join("zettel.db"),
            dirs.root.path().join("backup.db"),
        );
        create_backup_and_later_live_db(&live, &backup);
        let before = rows_outside(&live, &[]);
        let legacy_selections = [
            r#"{"customers":false,"invoices":true,"settings":false}"#,
            r#"{"customers":false,"invoices":false,"settings":true}"#,
            r#"{"customers":true,"invoices":true,"settings":false}"#,
            r#"{"customers":true,"invoices":false,"settings":true}"#,
            r#"{"customers":false,"invoices":true,"settings":true}"#,
        ];

        for selection in legacy_selections {
            let mode = format!(r#"{{"mode":"partial","sections":{selection}}}"#);
            let pending = stage_as_written(&dirs, &mode, &backup);
            let err = apply_partial_restore(&dirs.data, &dirs.config).unwrap_err();
            assert_eq!(err, CUSTOMERS_ONLY, "{selection}");
            assert!(!pending.exists(), "{selection}");

            let pending = stage_as_written(&dirs, &mode, &backup);
            apply_pending_full_restore(&dirs.data, &dirs.config, None);
            assert!(!pending.exists(), "{selection}");
            assert!(!dirs.data.join(PENDING_MARKER).exists(), "{selection}");
            assert_eq!(rows_outside(&live, &[]), before, "{selection}");
        }
    }

    #[test]
    fn an_unreadable_staged_restore_is_discarded_instead_of_applied_in_full() {
        let dirs = AppDirs::new("unreadable-mode-file");
        let live = dirs.config.join("zettel.db");
        create_db(&live, "live");
        let backup = dirs.root.path().join("backup.db");
        create_db(&backup, "backup");

        let pending = stage_as_written(&dirs, r#"{"mode":"partial","sections":"#, &backup);
        apply_pending_full_restore(&dirs.data, &dirs.config, None);
        assert_eq!(tag_of(&live, "customers"), "live");
        assert!(!pending.exists());
        assert!(!dirs.data.join(PENDING_MARKER).exists());

        let pending = stage_as_written(&dirs, "{}", &backup);
        let err = apply_partial_restore(&dirs.data, &dirs.config).unwrap_err();
        assert!(err.contains("verworfen"), "{err}");
        assert_eq!(tag_of(&live, "customers"), "live");
        assert!(!pending.exists());
    }

    #[test]
    fn restoring_customers_reverts_their_edits_and_leaves_every_other_table_alone() {
        let dirs = AppDirs::new("restore-customers-safe");
        let (live, backup) = (
            dirs.config.join("zettel.db"),
            dirs.root.path().join("backup.db"),
        );
        create_backup_and_later_live_db(&live, &backup);
        Connection::open(&live)
            .unwrap()
            .execute_batch(
                "UPDATE customers SET name = 'Acme AG', vat_id = 'DE123456789' WHERE id = 1;",
            )
            .unwrap();
        let before = rows_outside(&live, &RESTORE_BOOKKEEPING);
        let audit_rows_before = row_count(&live, "audit_log");
        let mode =
            r#"{"mode":"partial","sections":{"customers":true,"invoices":false,"settings":false}}"#;
        stage_as_written(&dirs, mode, &backup);

        apply_partial_restore(&dirs.data, &dirs.config).unwrap();

        assert_eq!(
            query_text(&live, "SELECT name FROM customers WHERE id = 1"),
            "Acme"
        );
        assert_eq!(rows_outside(&live, &RESTORE_BOOKKEEPING), before);
        assert_eq!(row_count(&live, "audit_log"), audit_rows_before + 1);
    }

    #[test]
    fn restoring_customers_is_refused_while_live_rows_belong_to_customers_the_backup_lacks() {
        let dir = TempDir::new("restore-customers-missing");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        create_backup_and_later_live_db(&live, &staged);
        Connection::open(&live)
            .unwrap()
            .execute_batch(&format!(
                "INSERT INTO customers (id, customer_number, name, created_at) VALUES (2, 'K-0002', 'Neu', {APR_05});
                 INSERT INTO offers (number, customer_id, issue_date, valid_until) VALUES ('AN-2026-0001', 2, {APR_05}, {APR_10});
                 INSERT INTO recurring_invoices (name, customer_id, interval, start_date, next_due_date)
                   VALUES ('Wartung', 2, 'monthly', {APR_05}, {APR_10});
                 INSERT INTO projects (customer_id, name) VALUES (2, 'Projekt');"
            ))
            .unwrap();
        let before = rows_outside(&live, &[]);

        let err = restore_customers(&live, &staged).unwrap_err();

        assert!(
            err.starts_with("Teil-Wiederherstellung abgebrochen: 3 "),
            "{err}"
        );
        assert_eq!(rows_outside(&live, &[]), before);
    }

    #[test]
    fn restoring_customers_from_another_database_is_refused() {
        let dir = TempDir::new("restore-customers-foreign");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        create_backup_and_later_live_db(&live, &staged);
        Connection::open(&staged)
            .unwrap()
            .execute_batch(&format!(
                "UPDATE customers SET name = 'Fremd GmbH', created_at = {MAR_10} WHERE id = 1;"
            ))
            .unwrap();

        let err = restore_customers(&live, &staged).unwrap_err();

        assert!(
            err.starts_with("Teil-Wiederherstellung abgebrochen: 2 "),
            "{err}"
        );
        assert_eq!(
            query_text(&live, "SELECT name FROM customers WHERE id = 1"),
            "Acme"
        );
    }

    /// The migrations before the one that adds `leitweg_id` to the customers (schema 28).
    const MIGRATIONS_BEFORE_LEITWEG_ID: usize = 28;

    #[test]
    fn restoring_customers_from_an_older_schema_fills_their_newer_columns_with_defaults() {
        let dir = TempDir::new("restore-customers-old-schema");
        let (live, staged) = (dir.path().join("live.db"), dir.path().join("staged.db"));
        migrated_db(&staged, MIGRATIONS_BEFORE_LEITWEG_ID)
            .execute_batch(&format!(
                "INSERT INTO customers (id, customer_number, name, created_at) VALUES (1, 'K-0001', 'Acme', {JAN_15});"
            ))
            .unwrap();
        let live_db = migrated_db(&live, build_migrations().len());
        seed_business_at_backup(&live_db);
        live_db
            .execute_batch(
                "UPDATE customers SET leitweg_id = '991-12345-67', receives_xrechnung = 1;",
            )
            .unwrap();
        drop(live_db);

        restore_customers(&live, &staged).unwrap();

        let (leitweg_id, receives_xrechnung): (Option<String>, i64) = Connection::open(&live)
            .unwrap()
            .query_row(
                "SELECT leitweg_id, receives_xrechnung FROM customers",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!((leitweg_id, receives_xrechnung), (None, 0));
    }

    #[test]
    fn manifest_accepts_older_schemas_and_rejects_newer_ones() {
        assert!(BackupManifest::parse_supported(&manifest_json(CURRENT_SCHEMA - 1)).is_ok());
        assert!(BackupManifest::parse_supported(&manifest_json(CURRENT_SCHEMA)).is_ok());
        assert!(BackupManifest::parse_supported(&manifest_json(CURRENT_SCHEMA + 1)).is_err());
    }

    #[test]
    fn backup_roundtrip_preserves_db_and_pdfs() {
        let dir = TempDir::new("roundtrip");
        let documents = dir.path().join("documents");
        fs::create_dir_all(documents.join("Rechnungen/2026")).unwrap();
        fs::write(documents.join("Rechnungen/2026/RE-1.pdf"), b"pdf-bytes").unwrap();
        let snapshot = dir.path().join("snapshot.db");
        create_snapshot(&snapshot, &[]);
        let zip_path = dir.path().join("backup.zip");

        let manifest = BackupManifest::new(CURRENT_SCHEMA, Some(1));
        write_backup_zip(
            &zip_path,
            &snapshot,
            &manifest,
            &documents,
            PdfScope::RootAndReferenced,
        )
        .unwrap();
        let pending = dir.path().join("pending");
        extract_backup(&zip_path, &pending).unwrap();

        assert_eq!(
            fs::read(pending.join(DB_ENTRY)).unwrap(),
            fs::read(&snapshot).unwrap()
        );
        assert_eq!(
            fs::read(pending.join("Rechnungen/2026/RE-1.pdf")).unwrap(),
            b"pdf-bytes"
        );
    }

    /// Snapshot DB whose tables reference the given PDFs as (table, pdf_path).
    fn create_snapshot(path: &Path, pdf_paths: &[(&str, &Path)]) {
        let conn = open_current_db(path);
        for DocumentColumn { table, column, .. } in &DOCUMENT_COLUMNS {
            if *column == "pdf_path" {
                conn.execute_batch(&format!(
                    "CREATE TABLE {table} (id INTEGER PRIMARY KEY, pdf_path TEXT);"
                ))
                .unwrap();
            }
        }
        for (table, pdf) in pdf_paths {
            conn.execute(
                &format!("INSERT INTO {table} (pdf_path) VALUES (?1)"),
                [pdf.to_string_lossy()],
            )
            .unwrap();
        }
    }

    fn write_file(path: &Path, content: &[u8]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn zip_entries(zip_path: &Path) -> Vec<String> {
        let mut archive = ZipArchive::new(File::open(zip_path).unwrap()).unwrap();
        (0..archive.len())
            .map(|i| archive.by_index(i).unwrap().name().unwrap().to_string())
            .collect()
    }

    #[test]
    fn backup_and_restore_cover_every_document_folder() {
        let dir = TempDir::new("all-pdf-folders");
        let documents = dir.path().join("documents");
        for (folder, file) in [
            ("Rechnungen", "RE-1.pdf"),
            ("Angebote", "AN-1.pdf"),
            ("Mahnungen", "MA-1.pdf"),
            ("Eingangsrechnungen", "Acme/ER-1.pdf"),
            ("Vorgaenge", "2026/Kassenbon.jpg"),
            ("Steuer", "UStVA/2026/protokoll.pdf"),
        ] {
            write_file(&documents.join(folder).join(file), folder.as_bytes());
        }
        let snapshot = dir.path().join("snapshot.db");
        create_snapshot(&snapshot, &[]);
        let zip_path = dir.path().join("backup.zip");
        let manifest = BackupManifest::new(CURRENT_SCHEMA, None);

        write_backup_zip(
            &zip_path,
            &snapshot,
            &manifest,
            &documents,
            PdfScope::RootAndReferenced,
        )
        .unwrap();
        let pending = dir.path().join("pending");
        extract_backup(&zip_path, &pending).unwrap();
        let restored = dir.path().join("restored");
        copy_document_dirs(&pending, &restored).unwrap();

        assert_eq!(
            fs::read(restored.join("Mahnungen/MA-1.pdf")).unwrap(),
            b"Mahnungen"
        );
        assert_eq!(
            fs::read(restored.join("Eingangsrechnungen/Acme/ER-1.pdf")).unwrap(),
            b"Eingangsrechnungen"
        );
        assert_eq!(
            fs::read(restored.join("Vorgaenge/2026/Kassenbon.jpg")).unwrap(),
            b"Vorgaenge"
        );
        assert_eq!(
            fs::read(restored.join("Steuer/UStVA/2026/protokoll.pdf")).unwrap(),
            b"Steuer"
        );
    }

    #[test]
    fn backup_includes_referenced_pdfs_outside_the_documents_root_with_their_versions() {
        let dir = TempDir::new("legacy-pdfs");
        let legacy_invoice = dir.path().join("home/Documents/Zettel/Rechnungen/RE-1.pdf");
        write_file(&legacy_invoice, b"legacy");
        write_file(
            &dir.path()
                .join("home/Documents/Zettel/Rechnungen/Versionen/RE-1__100.pdf"),
            b"legacy-v1",
        );
        let loose_expense = dir.path().join("downloads/beleg.pdf");
        write_file(&loose_expense, b"expense");
        let snapshot = dir.path().join("snapshot.db");
        create_snapshot(
            &snapshot,
            &[("invoices", &legacy_invoice), ("expenses", &loose_expense)],
        );
        let documents_root = dir.path().join("onedrive/Dokumente/Zettel");
        let zip_path = dir.path().join("backup.zip");
        let manifest = BackupManifest::new(CURRENT_SCHEMA, None);

        write_backup_zip(
            &zip_path,
            &snapshot,
            &manifest,
            &documents_root,
            PdfScope::RootAndReferenced,
        )
        .unwrap();
        let pending = dir.path().join("pending");
        extract_backup(&zip_path, &pending).unwrap();

        assert_eq!(
            fs::read(pending.join("Rechnungen/RE-1.pdf")).unwrap(),
            b"legacy"
        );
        assert_eq!(
            fs::read(pending.join("Rechnungen/Versionen/RE-1__100.pdf")).unwrap(),
            b"legacy-v1"
        );
        assert_eq!(
            fs::read(pending.join("Eingangsrechnungen/beleg.pdf")).unwrap(),
            b"expense"
        );
    }

    #[test]
    fn a_referenced_pdf_inside_the_documents_root_is_stored_once() {
        let dir = TempDir::new("pdf-dedup");
        let documents_root = dir.path().join("Zettel");
        let invoice = documents_root.join("Rechnungen/RE-1.pdf");
        write_file(&invoice, b"current");
        let legacy = dir.path().join("old/Zettel/Rechnungen/RE-1.pdf");
        write_file(&legacy, b"stale");
        let snapshot = dir.path().join("snapshot.db");
        create_snapshot(&snapshot, &[("invoices", &invoice), ("offers", &legacy)]);
        let zip_path = dir.path().join("backup.zip");
        let manifest = BackupManifest::new(CURRENT_SCHEMA, None);

        write_backup_zip(
            &zip_path,
            &snapshot,
            &manifest,
            &documents_root,
            PdfScope::RootAndReferenced,
        )
        .unwrap();

        let entries = zip_entries(&zip_path);
        assert_eq!(
            entries
                .iter()
                .filter(|e| *e == "Rechnungen/RE-1.pdf")
                .count(),
            1
        );
        let pending = dir.path().join("pending");
        extract_backup(&zip_path, &pending).unwrap();
        assert_eq!(
            fs::read(pending.join("Rechnungen/RE-1.pdf")).unwrap(),
            b"current"
        );
    }

    #[test]
    fn full_restore_puts_pdfs_into_the_documents_root_recorded_at_staging() {
        let dirs = AppDirs::new("full-restore-docs-root");
        let sandbox_root = dirs.documents.join("Zettel-Sandbox");
        let pending = dirs.data.join(PENDING_DIR);
        fs::create_dir_all(pending.join("Rechnungen")).unwrap();
        fs::write(pending.join("Rechnungen/RE-1.pdf"), b"sandbox").unwrap();
        let staged = StagedRestore {
            mode: RestoreMode::Full,
            target_db: Some(dirs.config.join("zettel-sandbox.db")),
            documents_root: Some(sandbox_root.clone()),
            source_documents_root: None,
        };
        write_staged_restore(&dirs.data, &staged).unwrap();

        apply_pending_full_restore(&dirs.data, &dirs.config, Some(&dirs.documents));

        assert_eq!(
            fs::read(sandbox_root.join("Rechnungen/RE-1.pdf")).unwrap(),
            b"sandbox"
        );
        assert!(!dirs.documents.join("Zettel/Rechnungen/RE-1.pdf").exists());
    }

    fn pdf_path_of(db: &Path, table: &str) -> PathBuf {
        Connection::open(db)
            .unwrap()
            .query_row(&format!("SELECT pdf_path FROM {table}"), [], |row| {
                row.get::<_, String>(0)
            })
            .map(PathBuf::from)
            .unwrap()
    }

    #[test]
    fn full_restore_points_rows_at_pdfs_restored_from_another_root() {
        let dirs = AppDirs::new("full-restore-repoint");
        let documents_root = dirs.documents.join("Zettel");
        let elsewhere = dirs
            .root
            .path()
            .join("old-machine/Zettel/Rechnungen/2026/RE-1.pdf");
        let still_there = dirs.root.path().join("kept/AN-1.pdf");
        write_file(&still_there, b"offer");
        let pending = dirs.stage(RestoreMode::Full, Some(dirs.config.join("zettel.db")));
        create_snapshot(
            &pending.join(DB_ENTRY),
            &[("invoices", &elsewhere), ("offers", &still_there)],
        );
        write_file(&pending.join("Rechnungen/2026/RE-1.pdf"), b"invoice");
        write_file(&pending.join("Angebote/AN-1.pdf"), b"offer");

        apply_pending_full_restore(&dirs.data, &dirs.config, Some(&dirs.documents));

        let live = dirs.config.join("zettel.db");
        let restored_invoice = documents_root.join("Rechnungen/2026/RE-1.pdf");
        assert_eq!(pdf_path_of(&live, "invoices"), restored_invoice);
        assert_eq!(fs::read(&restored_invoice).unwrap(), b"invoice");
        assert_eq!(pdf_path_of(&live, "offers"), still_there);
    }

    #[test]
    fn full_restore_points_a_recurring_expense_at_its_restored_beleg() {
        let dirs = AppDirs::new("full-restore-recurring-expense");
        let elsewhere = dirs
            .root
            .path()
            .join("old-machine/Zettel/Eingangsrechnungen/l-0001-vermieter/mietvertrag.pdf");
        let pending = dirs.stage(RestoreMode::Full, Some(dirs.config.join("zettel.db")));
        create_snapshot(
            &pending.join(DB_ENTRY),
            &[("recurring_expenses", &elsewhere)],
        );
        write_file(
            &pending.join("Eingangsrechnungen/l-0001-vermieter/mietvertrag.pdf"),
            b"contract",
        );

        apply_pending_full_restore(&dirs.data, &dirs.config, Some(&dirs.documents));

        let restored = dirs
            .documents
            .join("Zettel/Eingangsrechnungen/l-0001-vermieter/mietvertrag.pdf");
        assert_eq!(
            pdf_path_of(&dirs.config.join("zettel.db"), "recurring_expenses"),
            restored
        );
        assert_eq!(fs::read(&restored).unwrap(), b"contract");
    }

    #[test]
    fn full_restore_points_a_transaction_at_its_restored_beleg() {
        let dirs = AppDirs::new("full-restore-transaction");
        let elsewhere = dirs
            .root
            .path()
            .join("old-machine/Zettel/Vorgaenge/2026/Kassenbon.jpg");
        let pending = dirs.stage(RestoreMode::Full, Some(dirs.config.join("zettel.db")));
        create_snapshot(&pending.join(DB_ENTRY), &[("transactions", &elsewhere)]);
        write_file(&pending.join("Vorgaenge/2026/Kassenbon.jpg"), b"receipt");

        apply_pending_full_restore(&dirs.data, &dirs.config, Some(&dirs.documents));

        let restored = dirs.documents.join("Zettel/Vorgaenge/2026/Kassenbon.jpg");
        assert_eq!(
            pdf_path_of(&dirs.config.join("zettel.db"), "transactions"),
            restored
        );
        assert_eq!(fs::read(&restored).unwrap(), b"receipt");
    }

    #[test]
    fn a_backup_from_before_transactions_had_a_beleg_lists_no_stored_pdf_for_them() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE transactions (id INTEGER PRIMARY KEY, description TEXT);
             INSERT INTO transactions (description) VALUES ('Porto');",
        )
        .unwrap();

        assert!(stored_documents(&conn).unwrap().is_empty());
    }

    #[test]
    fn each_document_folder_is_listed_once_although_expenses_and_templates_share_one() {
        let dirs = document_dirs();

        assert_eq!(
            dirs.iter()
                .filter(|dir| **dir == INCOMING_INVOICES_DIR)
                .count(),
            1
        );
        assert!(DOCUMENT_COLUMNS
            .iter()
            .any(|column| column.table == "recurring_expenses"));
        assert!(dirs.contains(&TRANSACTION_DOCUMENTS_DIR));
    }

    #[test]
    fn extract_rejects_entries_escaping_the_pending_dir() {
        let dir = TempDir::new("zip-slip");
        let zip_path = dir.path().join("evil.zip");
        let manifest = manifest_json(CURRENT_SCHEMA);
        write_zip(
            &zip_path,
            &[
                (MANIFEST_NAME, manifest.as_bytes()),
                (DB_ENTRY, b"db"),
                ("../escaped.txt", b"gotcha"),
            ],
        );
        let pending = dir.path().join("pending");

        let err = extract_backup(&zip_path, &pending).unwrap_err();

        assert!(err.contains("Unsicherer Pfad"), "{err}");
        assert!(!dir.path().join("escaped.txt").exists());
    }

    #[test]
    fn extract_rejects_schema_newer_than_the_app() {
        let dir = TempDir::new("schema-too-new");
        let zip_path = dir.path().join("new.zip");
        let manifest = manifest_json(CURRENT_SCHEMA + 1);
        write_zip(
            &zip_path,
            &[(MANIFEST_NAME, manifest.as_bytes()), (DB_ENTRY, b"db")],
        );

        let err = extract_backup(&zip_path, &dir.path().join("pending")).unwrap_err();

        assert!(err.contains("neuer als die App-Version"), "{err}");
    }

    #[test]
    fn extract_requires_manifest_and_database() {
        let dir = TempDir::new("incomplete");
        let manifest = manifest_json(CURRENT_SCHEMA);

        let without_manifest = dir.path().join("a.zip");
        write_zip(&without_manifest, &[(DB_ENTRY, b"db")]);
        let err = extract_backup(&without_manifest, &dir.path().join("p1")).unwrap_err();
        assert!(err.contains("manifest.json"), "{err}");

        let without_db = dir.path().join("b.zip");
        write_zip(&without_db, &[(MANIFEST_NAME, manifest.as_bytes())]);
        let err = extract_backup(&without_db, &dir.path().join("p2")).unwrap_err();
        assert!(err.contains("zettel.db"), "{err}");
    }

    #[test]
    fn decrypt_requires_a_password() {
        let dir = TempDir::new("password-required");
        let encrypted = dir.path().join("enc.zip");
        fs::write(&encrypted, b"plain zip").unwrap();
        encrypt_file_in_place(&encrypted, "secret".to_string()).unwrap();
        assert!(is_encrypted_file(&encrypted).unwrap());

        for missing in [None, Some(String::new())] {
            let err = decrypt_to_temp(&encrypted, missing, dir.path())
                .err()
                .unwrap();
            assert_eq!(err, PASSWORD_REQUIRED);
        }
    }

    #[test]
    fn decrypted_temp_file_is_removed_on_drop() {
        let dir = TempDir::new("temp-file");
        let encrypted = dir.path().join("enc.zip");
        fs::write(&encrypted, b"plain zip").unwrap();
        encrypt_file_in_place(&encrypted, "secret".to_string()).unwrap();

        let tmp = decrypt_to_temp(&encrypted, Some("secret".into()), dir.path()).unwrap();
        let tmp_path = tmp.0.clone();
        assert_eq!(fs::read(&tmp_path).unwrap(), b"plain zip");
        drop(tmp);

        assert!(!tmp_path.exists());
    }

    #[test]
    fn full_restore_replaces_db_keeps_previous_one_and_restores_pdfs() {
        let dirs = AppDirs::new("full-restore");
        let live = dirs.config.join("zettel.db");
        fs::write(&live, b"old").unwrap();
        let pending = dirs.stage(RestoreMode::Full, Some(live.clone()));
        fs::write(pending.join(DB_ENTRY), b"restored").unwrap();
        fs::create_dir_all(pending.join("Angebote")).unwrap();
        fs::write(pending.join("Angebote/AN-1.pdf"), b"offer").unwrap();

        apply_pending_full_restore(&dirs.data, &dirs.config, Some(&dirs.documents));

        assert_eq!(fs::read(&live).unwrap(), b"restored");
        assert_eq!(fs::read(dirs.config.join("zettel.db.bak")).unwrap(), b"old");
        assert_eq!(
            fs::read(dirs.documents.join("Zettel/Angebote/AN-1.pdf")).unwrap(),
            b"offer"
        );
        assert!(!pending.exists());
        assert!(!dirs.data.join(PENDING_MARKER).exists());
        assert!(!dirs.data.join(RESTORE_MODE_FILE).exists());
    }

    #[test]
    fn full_restore_replaces_the_custom_tenant_db_instead_of_the_default_one() {
        let dirs = AppDirs::new("full-restore-tenant");
        let default_db = dirs.config.join("zettel.db");
        fs::write(&default_db, b"default").unwrap();
        let tenant_db = dirs.root.path().join("cloud").join("tenant.db");
        fs::create_dir_all(tenant_db.parent().unwrap()).unwrap();
        fs::write(&tenant_db, b"tenant-old").unwrap();
        let pending = dirs.stage(RestoreMode::Full, Some(tenant_db.clone()));
        fs::write(pending.join(DB_ENTRY), b"restored").unwrap();

        apply_pending_full_restore(&dirs.data, &dirs.config, None);

        assert_eq!(fs::read(&tenant_db).unwrap(), b"restored");
        assert_eq!(
            fs::read(tenant_db.with_extension("db.bak")).unwrap(),
            b"tenant-old"
        );
        assert_eq!(fs::read(&default_db).unwrap(), b"default");
    }

    #[test]
    fn full_restore_targets_the_db_recorded_at_staging_even_after_a_sandbox_switch() {
        let dirs = AppDirs::new("full-restore-switch");
        let pending = dirs.stage(RestoreMode::Full, Some(dirs.config.join("zettel.db")));
        fs::write(pending.join(DB_ENTRY), b"restored").unwrap();
        fs::write(dirs.data.join(SANDBOX_FLAG_FILE), b"1").unwrap();

        apply_pending_full_restore(&dirs.data, &dirs.config, None);

        assert_eq!(
            fs::read(dirs.config.join("zettel.db")).unwrap(),
            b"restored"
        );
        assert!(!dirs.config.join("zettel-sandbox.db").exists());
    }

    #[test]
    fn full_restore_staged_without_a_target_replaces_the_active_db() {
        let dirs = AppDirs::new("full-restore-legacy");
        let pending = dirs.data.join(PENDING_DIR);
        fs::create_dir_all(&pending).unwrap();
        fs::write(pending.join(DB_ENTRY), b"restored").unwrap();
        fs::write(dirs.data.join(RESTORE_MODE_FILE), r#"{"mode":"full"}"#).unwrap();
        fs::write(dirs.data.join(PENDING_MARKER), b"pending").unwrap();
        fs::write(dirs.data.join(SANDBOX_FLAG_FILE), b"1").unwrap();

        apply_pending_full_restore(&dirs.data, &dirs.config, None);

        assert_eq!(
            fs::read(dirs.config.join("zettel-sandbox.db")).unwrap(),
            b"restored"
        );
        assert!(!dirs.config.join("zettel.db").exists());
    }

    #[test]
    fn mode_file_staged_without_a_target_keeps_its_partial_mode() {
        let dirs = AppDirs::new("legacy-mode-file");
        let legacy =
            r#"{"mode":"partial","sections":{"customers":true,"invoices":false,"settings":false}}"#;
        fs::write(dirs.data.join(RESTORE_MODE_FILE), legacy).unwrap();

        let staged = read_staged_restore(&dirs.data).unwrap();

        let expected = StagedRestore {
            mode: partial(sections(true, false, false)),
            target_db: None,
            documents_root: None,
            source_documents_root: None,
        };
        assert_eq!(staged, expected);
    }

    #[test]
    fn a_full_restore_staged_by_an_older_version_stays_a_full_restore() {
        let dirs = AppDirs::new("legacy-full-mode-file");
        fs::write(dirs.data.join(RESTORE_MODE_FILE), r#"{"mode":"full"}"#).unwrap();

        let staged = read_staged_restore(&dirs.data).unwrap();

        assert_eq!(staged.mode, RestoreMode::Full);
    }

    #[test]
    fn placing_a_missing_staged_db_keeps_the_live_db_in_place() {
        let dir = TempDir::new("place-db-failure");
        let live = dir.path().join("zettel.db");
        fs::write(&live, b"live").unwrap();

        let result = place_restored_db(&dir.path().join("missing.db"), &live);

        assert!(result.is_err());
        assert_eq!(fs::read(&live).unwrap(), b"live");
        assert!(!live.with_extension("db.bak").exists());
    }

    #[test]
    fn placing_a_restored_db_moves_the_old_wal_into_the_backup_set() {
        let dir = TempDir::new("place-db-wal");
        let live = dir.path().join("zettel.db");
        let pending = dir.path().join("pending.db");
        fs::write(&live, b"live").unwrap();
        fs::write(with_suffix(&live, "-wal"), b"live-wal").unwrap();
        fs::write(with_suffix(&live, "-shm"), b"live-shm").unwrap();
        fs::write(&pending, b"restored").unwrap();

        place_restored_db(&pending, &live).unwrap();

        let backup = live.with_extension("db.bak");
        assert_eq!(fs::read(&live).unwrap(), b"restored");
        assert!(!with_suffix(&live, "-wal").exists());
        assert!(!with_suffix(&live, "-shm").exists());
        assert_eq!(fs::read(&backup).unwrap(), b"live");
        assert_eq!(fs::read(with_suffix(&backup, "-wal")).unwrap(), b"live-wal");
    }

    #[test]
    fn placing_a_restored_db_drops_the_wal_of_an_older_backup() {
        let dir = TempDir::new("place-db-stale-bak");
        let live = dir.path().join("zettel.db");
        let pending = dir.path().join("pending.db");
        let backup = live.with_extension("db.bak");
        fs::write(&live, b"live").unwrap();
        fs::write(&backup, b"older").unwrap();
        fs::write(with_suffix(&backup, "-wal"), b"older-wal").unwrap();
        fs::write(&pending, b"restored").unwrap();

        place_restored_db(&pending, &live).unwrap();

        assert_eq!(fs::read(&backup).unwrap(), b"live");
        assert!(!with_suffix(&backup, "-wal").exists());
    }

    #[test]
    fn placing_a_restored_db_keeps_the_backup_when_no_live_db_is_left() {
        let dir = TempDir::new("place-db-only-bak");
        let live = dir.path().join("zettel.db");
        let pending = dir.path().join("pending.db");
        let backup = live.with_extension("db.bak");
        // A run that moved the live DB away and stopped before it placed the restored one.
        fs::write(&backup, b"previous").unwrap();
        fs::write(&pending, b"restored").unwrap();

        place_restored_db(&pending, &live).unwrap();

        assert_eq!(fs::read(&live).unwrap(), b"restored");
        assert_eq!(fs::read(&backup).unwrap(), b"previous");
    }

    #[test]
    fn a_failed_placement_without_a_live_db_puts_the_previous_one_back() {
        let dir = TempDir::new("place-db-only-bak-failure");
        let live = dir.path().join("zettel.db");
        let backup = live.with_extension("db.bak");
        fs::write(&backup, b"previous").unwrap();

        let result = place_restored_db(&dir.path().join("missing.db"), &live);

        assert!(result.is_err());
        assert_eq!(fs::read(&live).unwrap(), b"previous");
        assert!(!backup.exists());
    }

    #[test]
    fn a_restored_sqlite_db_reads_its_own_data_not_the_previous_wal() {
        let dir = TempDir::new("place-db-sqlite");
        let original = dir.path().join("original.db");
        let live = dir.path().join("zettel.db");
        let pending = dir.path().join("pending.db");
        let original_conn = Connection::open(&original).unwrap();
        original_conn
            .execute_batch(
                "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
                 CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('live');",
            )
            .unwrap();
        // Copied while the connection is open: what a killed app leaves behind.
        fs::copy(&original, &live).unwrap();
        fs::copy(with_suffix(&original, "-wal"), with_suffix(&live, "-wal")).unwrap();
        drop(original_conn);
        Connection::open(&pending)
            .unwrap()
            .execute_batch("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('restored');")
            .unwrap();

        place_restored_db(&pending, &live).unwrap();

        let value: String = Connection::open(&live)
            .unwrap()
            .query_row("SELECT v FROM t", [], |row| row.get(0))
            .unwrap();
        assert_eq!(value, "restored");
    }

    #[test]
    fn the_weekday_slots_are_the_names_the_app_gives_its_automatic_backups() {
        let source = include_str!("../../../src/lib/utils/auto-backup.ts");
        let slugs = source
            .lines()
            .find_map(|line| line.strip_prefix("const WEEKDAY_SLUGS = ["))
            .and_then(|rest| rest.split_once(']'))
            .map(|(list, _)| list)
            .expect("WEEKDAY_SLUGS in auto-backup.ts");
        let names: Vec<String> = slugs
            .split(',')
            .map(|slug| format!("auto-{}.zip", slug.trim().trim_matches('"')))
            .collect();

        assert_eq!(names, WEEKDAY_BACKUPS);
        assert!(source.contains("`auto-${WEEKDAY_SLUGS[date.getDay()]}.zip`"));
    }

    #[test]
    fn copying_a_backup_into_place_never_replaces_a_file() {
        let dir = TempDir::new("copy-new");
        let source = dir.path().join("backup.zip.partial");
        let taken = dir.path().join("taken.zip");
        let free = dir.path().join("free.zip");
        fs::write(&source, b"neu").unwrap();
        fs::write(&taken, b"alt").unwrap();

        let err = copy_new(&source, &taken).unwrap_err();
        copy_new(&source, &free).unwrap();
        let failed = copy_new(&dir.path().join("missing"), &dir.path().join("none.zip"));

        assert!(err.contains("gibt es schon"), "{err}");
        assert_eq!(fs::read(&taken).unwrap(), b"alt");
        assert_eq!(fs::read(&free).unwrap(), b"neu");
        assert!(failed.is_err());
        assert!(!dir.path().join("none.zip").exists());
    }

    #[test]
    fn a_failed_backup_keeps_the_previous_file_at_the_target() {
        let dir = TempDir::new("backup-atomic");
        let target = dir.path().join("auto-mon.zip");
        fs::write(&target, b"last week").unwrap();
        let manifest = BackupManifest::new(CURRENT_SCHEMA, None);

        let result = write_backup_file(
            &target,
            &dir.path().join("missing.db"),
            &manifest,
            dir.path(),
            PdfScope::RootAndReferenced,
            Publish::Replace,
            None,
        );

        assert!(result.is_err());
        assert_eq!(fs::read(&target).unwrap(), b"last week");
        assert!(!with_suffix(&target, PARTIAL_BACKUP_SUFFIX).exists());
    }

    #[test]
    fn a_successful_backup_replaces_the_previous_file() {
        let dir = TempDir::new("backup-replace");
        let target = dir.path().join("auto-mon.zip");
        fs::write(&target, b"last week").unwrap();
        let snapshot = dir.path().join("snapshot.db");
        create_snapshot(&snapshot, &[]);
        let manifest = BackupManifest::new(CURRENT_SCHEMA, None);

        write_backup_file(
            &target,
            &snapshot,
            &manifest,
            dir.path(),
            PdfScope::RootAndReferenced,
            Publish::Replace,
            None,
        )
        .unwrap();

        extract_backup(&target, &dir.path().join("pending")).unwrap();
        assert!(!with_suffix(&target, PARTIAL_BACKUP_SUFFIX).exists());
    }

    #[test]
    fn partial_restore_writes_into_the_db_recorded_at_staging() {
        let dirs = AppDirs::new("partial-tenant");
        let default_db = dirs.config.join("zettel.db");
        create_db(&default_db, "default");
        let tenant_db = dirs.root.path().join("tenant.db");
        create_db(&tenant_db, "live");
        let pending = dirs.stage(
            partial(sections(true, false, false)),
            Some(tenant_db.clone()),
        );
        create_db(&pending.join(DB_ENTRY), "backup");

        apply_partial_restore(&dirs.data, &dirs.config).unwrap();

        assert_eq!(tag_of(&tenant_db, "customers"), "backup");
        assert_eq!(tag_of(&tenant_db, "invoices"), "live");
        assert_eq!(tag_of(&default_db, "customers"), "default");
        assert!(!pending.exists());
    }

    #[test]
    fn failed_partial_restore_removes_the_staged_files() {
        let dirs = AppDirs::new("partial-failure");
        let live = dirs.config.join("zettel.db");
        create_db(&live, "live");
        let pending = dirs.stage(partial(sections(true, false, false)), Some(live.clone()));
        open_current_db(&pending.join(DB_ENTRY))
            .execute_batch("CREATE TABLE invoices (id INTEGER PRIMARY KEY, tag TEXT);")
            .unwrap();

        let result = apply_partial_restore(&dirs.data, &dirs.config);

        assert!(result.is_err());
        assert_eq!(tag_of(&live, "customers"), "live");
        assert!(!pending.exists());
        assert!(!dirs.data.join(PENDING_MARKER).exists());
        assert!(!dirs.data.join(RESTORE_MODE_FILE).exists());
    }

    #[test]
    fn partial_restore_refuses_and_keeps_a_staged_full_restore() {
        let dirs = AppDirs::new("partial-on-full");
        let pending = dirs.stage(RestoreMode::Full, Some(dirs.config.join("zettel.db")));

        let err = apply_partial_restore(&dirs.data, &dirs.config).unwrap_err();

        assert!(err.contains("App neu starten"), "{err}");
        assert!(pending.is_dir());
        assert!(dirs.data.join(PENDING_MARKER).exists());
    }

    #[test]
    fn pdf_copy_continues_past_a_file_that_cannot_be_written() {
        let dir = TempDir::new("pdf-copy-failure");
        let (staged, documents) = (dir.path().join("staged"), dir.path().join("documents"));
        fs::create_dir_all(staged.join("Rechnungen")).unwrap();
        fs::write(staged.join("Rechnungen/a.pdf"), b"blocked").unwrap();
        fs::write(staged.join("Rechnungen/b.pdf"), b"copied").unwrap();
        fs::create_dir_all(documents.join("Rechnungen/a.pdf")).unwrap();

        let err = copy_document_dirs(&staged, &documents).unwrap_err();

        assert!(err.contains("a.pdf"), "{err}");
        assert_eq!(
            fs::read(documents.join("Rechnungen/b.pdf")).unwrap(),
            b"copied"
        );
    }

    #[test]
    fn a_partial_restore_found_at_startup_is_stale_and_cleared() {
        let dirs = AppDirs::new("partial-pending");
        let live = dirs.config.join("zettel.db");
        create_db(&live, "live");
        let pending = dirs.stage(partial(sections(true, false, false)), Some(live.clone()));
        create_db(&pending.join(DB_ENTRY), "backup");

        apply_pending_full_restore(&dirs.data, &dirs.config, None);

        assert_eq!(tag_of(&live, "customers"), "live");
        assert!(!pending.exists());
        assert!(!dirs.data.join(PENDING_MARKER).exists());
        assert!(!dirs.data.join(RESTORE_MODE_FILE).exists());
    }

    #[test]
    fn a_mode_file_that_cannot_be_read_keeps_the_staged_restore_for_the_next_start() {
        let dirs = AppDirs::new("mode-file-io-error");
        let live = dirs.config.join("zettel.db");
        fs::write(&live, b"live").unwrap();
        let pending = dirs.stage(RestoreMode::Full, Some(live.clone()));
        fs::write(pending.join(DB_ENTRY), b"restored").unwrap();
        fs::remove_file(dirs.data.join(RESTORE_MODE_FILE)).unwrap();
        fs::create_dir(dirs.data.join(RESTORE_MODE_FILE)).unwrap();

        apply_pending_full_restore(&dirs.data, &dirs.config, None);
        let err = apply_partial_restore(&dirs.data, &dirs.config).unwrap_err();

        assert!(err.contains("nicht lesen"), "{err}");
        assert_eq!(fs::read(&live).unwrap(), b"live");
        assert!(pending.join(DB_ENTRY).is_file());
        assert!(dirs.data.join(PENDING_MARKER).exists());
    }

    #[test]
    fn a_full_restore_whose_db_cannot_be_placed_keeps_the_pdfs_and_the_staging() {
        let dirs = AppDirs::new("full-restore-unplaceable");
        let blocker = dirs.root.path().join("not-a-dir");
        fs::write(&blocker, b"file").unwrap();
        let pending = dirs.stage(RestoreMode::Full, Some(blocker.join("zettel.db")));
        fs::write(pending.join(DB_ENTRY), b"restored").unwrap();
        write_file(&pending.join("Angebote/AN-1.pdf"), b"restored offer");
        write_file(
            &dirs.documents.join("Zettel/Angebote/AN-1.pdf"),
            b"live offer",
        );

        apply_pending_full_restore(&dirs.data, &dirs.config, Some(&dirs.documents));

        assert_eq!(
            fs::read(dirs.documents.join("Zettel/Angebote/AN-1.pdf")).unwrap(),
            b"live offer"
        );
        assert!(pending.join(DB_ENTRY).is_file());
        assert!(dirs.data.join(PENDING_MARKER).exists());
    }

    #[test]
    fn a_restore_staged_without_a_mode_file_is_applied_in_full() {
        let dirs = AppDirs::new("restore-without-mode-file");
        let live = dirs.config.join("zettel.db");
        fs::write(&live, b"old").unwrap();
        let pending = dirs.data.join(PENDING_DIR);
        fs::create_dir_all(&pending).unwrap();
        fs::write(pending.join(DB_ENTRY), b"restored").unwrap();
        fs::write(dirs.data.join(PENDING_MARKER), b"pending").unwrap();

        apply_pending_full_restore(&dirs.data, &dirs.config, None);

        assert_eq!(fs::read(&live).unwrap(), b"restored");
        assert!(!pending.exists());
        assert!(!dirs.data.join(PENDING_MARKER).exists());
    }
}
