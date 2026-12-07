//! The paths a request may name, checked by `zettel-host` itself before a command opens them.
//!
//! The server checks every path argument before it sends a request (`server/src/core-host.ts`), but it
//! checks text and the host opens it: any difference between the two readings was a way out of the
//! data set. So the host applies the same rules again to what it is about to open, against its own
//! folders: the real path of the file (or of its nearest existing ancestor, for one still to be
//! written) must lie below the documents or the cache folder, a link that points nowhere counts as
//! outside, and on Windows a name that Win32 opens as something else (network share, device, data
//! stream, a trailing dot or space) is refused before the file system sees it.
//!
//! The rules are those of `core-host.ts`, one per argument of each command. `path_rules_tests.rs` holds
//! them against `server/src/host-path-rules.json`, which the server's test writes from its own
//! constants, so the two cannot drift apart. The desktop app runs the same commands without this
//! check: there the user's paths are legitimately anywhere.

use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

use serde::Deserialize;
use serde_json::{Map, Value};
use zettel_core::paths::simplify;
use zettel_core::{backup, files, tenants, validator, Context};

use crate::{code, Failure};

/// Who sends a request (`caller` in the envelope). A device's request is the default: a request
/// that does not say otherwise gets the strictest rules.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Caller {
    /// A connected device's core call, forwarded by the server.
    #[default]
    Device,
    /// The server's own call: it may also name the phones' uploads, and it keeps the backups folder.
    Server,
}

/// Where the file an argument names comes from (`HOST_PATH_ORIGINS` in `src/lib/host-path-origins.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    /// A path the host or the data set gave out.
    Server,
    /// A file the user picked; on the server, an uploaded one.
    Upload,
    /// A file of the desktop app's computer that no upload covers yet (backup and restore).
    Pending,
}

/// What a device may do in the server's backups folder through an argument (`DEVICE_BACKUP_ARGS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackupUse {
    /// Read a backup there (the backup a restore takes).
    Read,
    /// Write a new one, under a name no file has yet.
    New,
}

/// An argument that names a file or folder of the server.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PathRule {
    pub origin: Origin,
    /// A path the server leaves out (null) when it lies outside, instead of refusing the call.
    pub optional: bool,
    /// The path must lie in the archives folder of the cache (`HOST_ARCHIVE_ARGS`).
    pub in_archives: bool,
    pub device_backup: Option<BackupUse>,
}

/// How an argument is checked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rule {
    /// No path and no file name.
    Value,
    /// A bare file name inside a folder the host picks.
    Name,
    /// A path as the data set stored it (the files of a Jahresarchiv): only its text is checked, the
    /// command itself reads nothing outside the documents folder.
    Stored,
    /// The document of a sidecar command, with paths of its own (`outputPath`, `company.logoPath`).
    Document,
    Path(PathRule),
}

const fn plain(origin: Origin) -> PathRule {
    PathRule {
        origin,
        optional: false,
        in_archives: false,
        device_backup: None,
    }
}

const SERVER_PATH: Rule = Rule::Path(plain(Origin::Server));
const UPLOAD_PATH: Rule = Rule::Path(plain(Origin::Upload));
const PREVIOUS_PDF: Rule = Rule::Path(PathRule {
    optional: true,
    ..plain(Origin::Server)
});
const ARCHIVE_TARGET: Rule = Rule::Path(PathRule {
    in_archives: true,
    ..plain(Origin::Server)
});
const RESTORE_SOURCE: Rule = Rule::Path(PathRule {
    device_backup: Some(BackupUse::Read),
    ..plain(Origin::Pending)
});
const BACKUP_TARGET: Rule = Rule::Path(PathRule {
    device_backup: Some(BackupUse::New),
    ..plain(Origin::Pending)
});

/// The rule of every argument of every command `zettel-host` offers, named as the payload names them.
pub static RULES: &[(&str, &[(&str, Rule)])] = &[
    ("generate_invoice", &[("payload", Rule::Document)]),
    ("generate_offer", &[("payload", Rule::Document)]),
    ("generate_reminder", &[("payload", Rule::Document)]),
    ("generate_xrechnung", &[("payload", Rule::Document)]),
    (
        "generate_pdf_preview",
        &[
            ("kind", Rule::Value),
            ("id", Rule::Value),
            ("payload", Rule::Document),
        ],
    ),
    ("render_document_html", &[("payload", Rule::Document)]),
    ("extract_zugferd", &[("pdfPath", UPLOAD_PATH)]),
    ("extract_text_pdf", &[("pdfPath", UPLOAD_PATH)]),
    ("extract_einvoice_xml", &[("xmlPath", UPLOAD_PATH)]),
    ("extract_text_fields", &[("text", Rule::Value)]),
    (
        "parse_bank_statement",
        &[("path", UPLOAD_PATH), ("format", Rule::Value)],
    ),
    ("get_documents_root", &[]),
    ("list_inbox", &[]),
    ("inbox_contains", &[("path", UPLOAD_PATH)]),
    ("add_to_inbox", &[("paths", UPLOAD_PATH)]),
    ("remove_inbox_file", &[("path", SERVER_PATH)]),
    ("set_aside_inbox_file", &[("path", SERVER_PATH)]),
    (
        "import_expense_pdf",
        &[("srcPath", UPLOAD_PATH), ("vendorSlug", Rule::Value)],
    ),
    (
        "import_transaction_document",
        &[("srcPath", UPLOAD_PATH), ("year", Rule::Value)],
    ),
    (
        "import_filing_protocol",
        &[
            ("srcPath", UPLOAD_PATH),
            ("form", Rule::Value),
            ("year", Rule::Value),
        ],
    ),
    (
        "archive_pdf_version",
        &[("path", SERVER_PATH), ("previous", PREVIOUS_PDF)],
    ),
    (
        "restore_pdf_version",
        &[("archived", SERVER_PATH), ("path", SERVER_PATH)],
    ),
    ("list_pdf_versions", &[("path", SERVER_PATH)]),
    ("discard_pdf_previews", &[]),
    ("export_target", &[("filename", Rule::Name)]),
    (
        "write_year_archive",
        &[
            ("target", ARCHIVE_TARGET),
            ("texts", Rule::Value),
            ("files", Rule::Stored),
        ],
    ),
    ("validator_status", &[]),
    ("validate_einvoice_xml", &[("xmlPath", UPLOAD_PATH)]),
    ("validate_einvoice_pdf", &[("pdfPath", UPLOAD_PATH)]),
    ("snapshot_db_path", &[]),
    ("auto_backup_target", &[("filename", Rule::Name)]),
    (
        "bundle_backup",
        &[
            ("snapshotPath", SERVER_PATH),
            ("targetZip", BACKUP_TARGET),
            ("invoiceCount", Rule::Value),
            ("dbSchemaVersion", Rule::Value),
            ("password", Rule::Value),
        ],
    ),
    (
        "stage_restore",
        &[
            ("sourceZip", RESTORE_SOURCE),
            ("sections", Rule::Value),
            ("password", Rule::Value),
        ],
    ),
    ("apply_pending_partial_restore", &[]),
    ("discard_pending_restore", &[]),
    ("fetch_ecb_exchange_rate", &[("currency", Rule::Value)]),
];

/// Sidecar commands that write the file their document names as `outputPath`. The other sidecar commands
/// write nothing to a path of the caller, and their `outputPath` is left out.
pub const WRITING_DOCUMENT_COMMANDS: &[&str] = &[
    "generate_invoice",
    "generate_offer",
    "generate_reminder",
    "generate_xrechnung",
];
pub const DOCUMENT_OUTPUT_PATH: &str = "outputPath";
const DOCUMENT_COMPANY: &str = "company";
const DOCUMENT_LOGO: &str = "logoPath";
/// The dotted name of the logo field, as the server names it.
pub const DOCUMENT_LOGO_PATH: &str = "company.logoPath";
/// Endings of a field name that say path, file, folder or address; a document field named so is
/// refused unless it is one of the two above, so a field the sidecar learns to read later does not
/// pass unchecked.
pub const PATH_LIKE_ENDINGS: &[&str] = &[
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
pub const NOT_PATH_LIKE_ENDINGS: &[&str] = &["profile"];

/// The phones' uploads below the state folder and a desktop app's below the cache
/// (`server/src/data-dir.ts`).
pub const UPLOADS_DIR: &str = "uploads";

/// The folders of a server's data set, as the host derives them from its context.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folders {
    pub documents: PathBuf,
    pub cache: PathBuf,
    /// What phones uploaded, until the server has put it into the Eingang (`state/uploads`).
    pub uploads: PathBuf,
    /// What a connected desktop app uploaded (`cache/uploads`).
    pub desktop_uploads: PathBuf,
    /// Where exports go, the one folder of the cache a device may name as a target (`cache/archives`).
    pub archives: PathBuf,
    /// Where a validation works: no device may name it (`cache/zettel-validator`).
    pub validator_work: PathBuf,
    /// The server's backups, which a device may add to but not change (`documents/Backups`).
    pub backups: PathBuf,
    /// The server's own state, the devices' tokens among it (`state`): apart from the documents and the
    /// cache, so that no path a device may name reaches it.
    pub state: PathBuf,
    /// The server's database (`zettel.db`), apart from the documents and the cache like `state`.
    pub database: PathBuf,
    /// The documents of the desktop app's other tenants (`documents/Mandanten`) when the documents are its
    /// default ones: no path may lie in it.
    pub tenants: PathBuf,
}

impl Folders {
    pub fn of(ctx: &Context) -> Result<Self, String> {
        let documents = ctx.documents_root()?;
        let folders = Self {
            backups: documents.join(backup::BACKUPS_DIR),
            tenants: documents.join(tenants::TENANT_DOCUMENTS_SUBDIR),
            documents,
            cache: ctx.cache_dir.clone(),
            uploads: ctx.data_dir.join(UPLOADS_DIR),
            desktop_uploads: ctx.cache_dir.join(UPLOADS_DIR),
            archives: ctx.cache_dir.join(files::EXPORT_DIR),
            validator_work: ctx.cache_dir.join(validator::WORK_ROOT_DIR),
            state: ctx.data_dir.clone(),
            database: tenants::active_db_file(&ctx.data_dir, &ctx.config_dir),
        };
        folders.check_layout()?;
        Ok(folders)
    }

    /// Refuses a layout in which the documents or the cache overlap the server's state or hold its
    /// database (`layoutProblem` in `core-host.ts`): the roots admit by real path, so with both apart no
    /// path inside them reaches the tokens or the database.
    fn check_layout(&self) -> Result<(), String> {
        if let Some(folder) = [&self.documents, &self.cache, &self.state]
            .into_iter()
            .find(|folder| real_path(folder).is_err())
        {
            return Err(unresolved_folder(folder));
        }
        let text = |path: &Path| path.to_string_lossy().into_owned();
        for open in [&self.documents, &self.cache] {
            let inside = |inner: &Path, outer: &Path| at_or_below(&text(inner), &Root::new(outer));
            let overlap = [
                (&self.state, open),
                (open, &self.state),
                (&self.database, open),
            ]
            .into_iter()
            .find(|(inner, outer)| inside(inner, outer));
            if let Some((inner, outer)) = overlap {
                return Err(layout_problem(inner, outer));
            }
        }
        Ok(())
    }
}

/// The message for a folder of the server that does not resolve (`unresolvedFolder` in `core-host.ts`).
fn unresolved_folder(folder: &Path) -> String {
    format!(
        "Der Ordner {} lässt sich nicht auflösen (ein Link ins Leere?).",
        folder.display()
    )
}

/// The message for a layout `check_layout` refuses.
fn layout_problem(inner: &Path, outer: &Path) -> String {
    format!(
        "Die Ordner des Servers überschneiden sich: {} liegt in {}. Dokumente und Cache müssen getrennt vom Ordner state und von der Datenbank des Servers liegen.",
        inner.display(),
        outer.display()
    )
}

/// A folder as named and as it really is; `real` is None when it cannot be resolved (a link into
/// nowhere), and such a folder admits nothing.
struct Root {
    given: PathBuf,
    real: Option<PathBuf>,
}

impl Root {
    fn new(given: &Path) -> Self {
        Self {
            given: given.to_path_buf(),
            real: real_path(given).ok(),
        }
    }
}

/// The folders of one request, resolved when it arrives: a folder may appear (or be replaced) while
/// the host runs.
struct Resolved {
    documents: Root,
    cache: Root,
    uploads: Root,
    desktop_uploads: Root,
    archives: Root,
    validator_work: Root,
    backups: Root,
    tenants: Root,
}

impl Resolved {
    fn new(folders: &Folders) -> Self {
        Self {
            documents: Root::new(&folders.documents),
            cache: Root::new(&folders.cache),
            uploads: Root::new(&folders.uploads),
            desktop_uploads: Root::new(&folders.desktop_uploads),
            archives: Root::new(&folders.archives),
            validator_work: Root::new(&folders.validator_work),
            backups: Root::new(&folders.backups),
            tenants: Root::new(&folders.tenants),
        }
    }

    /// The folders a caller's paths may lie in.
    fn roots(&self, caller: Caller) -> Vec<&Root> {
        match caller {
            Caller::Device => vec![&self.documents, &self.cache],
            Caller::Server => vec![&self.documents, &self.uploads, &self.cache],
        }
    }
}

/// The payload of `command` as the command may get it, or the refusal of a path in it.
///
/// A command `zettel-host` does not offer passes unchanged: `dispatch` refuses it.
pub fn checked_payload(
    ctx: &Context,
    caller: Caller,
    command: &str,
    payload: Value,
) -> Result<Value, Failure> {
    let Some((_, rules)) = RULES.iter().find(|(name, _)| *name == command) else {
        return Ok(payload);
    };
    let mut args = match payload {
        Value::Null => Map::new(),
        Value::Object(args) => args,
        // serde reads the arguments of a command from a list too, by position, which no name
        // checked here: anything but the object of the arguments is refused.
        _ => return Err(refused(not_an_object(command))),
    };
    let folders = Folders::of(ctx).map_err(|e| Failure::new(code::PATH_REFUSED, e))?;
    let check = Check {
        command,
        caller,
        folders: Resolved::new(&folders),
    };
    for (name, value) in args.iter_mut() {
        let rule = rules
            .iter()
            .find(|(arg, _)| arg == name)
            .map(|(_, rule)| *rule)
            .ok_or_else(|| format!("Unbekanntes Argument eines Host-Befehls: {name}"))
            .map_err(refused)?;
        check.argument(name, rule, value).map_err(refused)?;
    }
    Ok(Value::Object(args))
}

/// The message for arguments that are not one object of named values.
pub(crate) fn not_an_object(command: &str) -> String {
    format!("Die Argumente von {command} müssen ein Objekt mit Namen sein.")
}

fn refused(message: String) -> Failure {
    Failure::new(code::PATH_REFUSED, message)
}

struct Check<'a> {
    command: &'a str,
    caller: Caller,
    folders: Resolved,
}

impl Check<'_> {
    fn argument(&self, name: &str, rule: Rule, value: &mut Value) -> Result<(), String> {
        // A missing value is the command's to refuse; an optional path that is absent names nothing.
        if value.is_null() {
            return Ok(());
        }
        match rule {
            Rule::Value => Ok(()),
            Rule::Name => match value.as_str() {
                Some(name) if is_bare_name(name) => Ok(()),
                _ => Err(format!("{} ist kein Dateiname.", shown(value))),
            },
            Rule::Stored => each_path(value, |path| {
                is_stored_path(path)
                    .then_some(())
                    .ok_or_else(|| outside(path))
            }),
            Rule::Path(rule) => each_path(value, |path| self.path(name, rule, path)),
            Rule::Document => self.document(value),
        }
    }

    fn path(&self, name: &str, rule: PathRule, path: &str) -> Result<(), String> {
        let roots = self.folders.roots(self.caller);
        if self.inside(path, &roots).is_none() {
            return Err(outside(path));
        }
        if rule.origin != Origin::Upload && at_or_below(path, &self.folders.desktop_uploads) {
            return Err(format!(
                "Der Pfad {path} ist eine hochgeladene Datei; {} nimmt sie nicht als {name}.",
                self.command
            ));
        }
        if rule.in_archives && self.inside(path, &[&self.folders.archives]).is_none() {
            return Err(format!(
                "Der Pfad {path} liegt nicht im Archiv-Ordner des Servers, wohin {} schreibt.",
                self.command
            ));
        }
        let backup_allowed = match rule.device_backup {
            Some(BackupUse::Read) => true,
            Some(BackupUse::New) => is_free(path),
            None => false,
        };
        if !backup_allowed {
            self.kept_out_of_backups(path)?;
        }
        Ok(())
    }

    /// A device may add to the server's backups folder but never replace, move or delete a backup.
    fn kept_out_of_backups(&self, path: &str) -> Result<(), String> {
        if self.caller == Caller::Device && at_or_below(path, &self.folders.backups) {
            return Err(format!(
                "Im Backup-Ordner des Servers darf ein Gerät nur neue Backups anlegen: {path}"
            ));
        }
        Ok(())
    }

    /// The real path of `path` when it lies below one of `roots` and outside the validator's work
    /// folder; None otherwise.
    fn inside(&self, path: &str, roots: &[&Root]) -> Option<PathBuf> {
        if !is_plain_absolute(path) {
            return None;
        }
        let given = Path::new(path);
        // The text first: a path that names no folder of the data set never reaches the file system.
        let named = roots.iter().any(|root| {
            below(&root.given, given) || root.real.as_deref().is_some_and(|real| below(real, given))
        });
        if !named {
            return None;
        }
        let real = real_path(given).ok()?;
        let admitted = roots
            .iter()
            .any(|root| root.real.as_deref().is_some_and(|r| below(r, &real)));
        let closed = [&self.folders.validator_work, &self.folders.tenants];
        (admitted && !closed.iter().any(|zone| at_or_below(path, zone))).then_some(real)
    }

    /// The document of a sidecar command (`checkedDocument` in `core-host.ts`): the output of a writing
    /// command inside the data set, none for any other, the logo inside it, no other path field.
    fn document(&self, value: &mut Value) -> Result<(), String> {
        let command = self.command;
        let Value::Object(document) = value else {
            return Err(format!(
                "Die Nutzdaten von {command} müssen ein Objekt sein."
            ));
        };
        if let Some(stray) = path_like_fields(document, "")
            .into_iter()
            .find(|field| field != DOCUMENT_OUTPUT_PATH && field != DOCUMENT_LOGO_PATH)
        {
            return Err(format!(
                "Unbekanntes Pfadfeld in den Nutzdaten von {command}: {stray}"
            ));
        }
        if WRITING_DOCUMENT_COMMANDS.contains(&command) {
            let output = document.get(DOCUMENT_OUTPUT_PATH).unwrap_or(&Value::Null);
            match output.as_str() {
                Some(path) => self.document_path(path)?,
                None => return Err(outside(&shown(output))),
            }
        } else {
            document.remove(DOCUMENT_OUTPUT_PATH);
        }
        match document.get(DOCUMENT_COMPANY) {
            None => Ok(()),
            Some(Value::Object(company)) => match company.get(DOCUMENT_LOGO) {
                None | Some(Value::Null) => Ok(()),
                // The server leaves out a logo it cannot place; one that arrives here anyway is refused.
                Some(Value::String(logo)) => self.document_path(logo),
                Some(other) => Err(outside(&shown(other))),
            },
            Some(_) => Err(format!(
                "Die Firmendaten in den Nutzdaten von {command} müssen ein Objekt sein."
            )),
        }
    }

    /// A file of a document: inside the data set, not uploaded by a desktop app, not in the backups.
    fn document_path(&self, path: &str) -> Result<(), String> {
        let roots = self.folders.roots(self.caller);
        if self.inside(path, &roots).is_none() || at_or_below(path, &self.folders.desktop_uploads) {
            return Err(outside(path));
        }
        self.kept_out_of_backups(path)
    }
}

fn outside(path: &str) -> String {
    format!("Der Pfad {path} liegt nicht im Datenbestand des Servers.")
}

/// A value as a message names it: a string without quotes, anything else as JSON.
fn shown(value: &Value) -> String {
    value
        .as_str()
        .map_or_else(|| value.to_string(), str::to_string)
}

/// Runs `check` on the path or on each path of a list; anything but a string is refused.
fn each_path(value: &Value, check: impl Fn(&str) -> Result<(), String>) -> Result<(), String> {
    let single = std::slice::from_ref(value);
    let paths = value.as_array().map_or(single, Vec::as_slice);
    paths.iter().try_for_each(|path| match path.as_str() {
        Some(path) => check(path),
        None => Err(outside(&shown(path))),
    })
}

/// Dotted names of the fields below `document` that are named like a path.
fn path_like_fields(document: &Map<String, Value>, parent: &str) -> Vec<String> {
    document
        .iter()
        .flat_map(|(name, child)| {
            let dotted = if parent.is_empty() {
                name.clone()
            } else {
                format!("{parent}.{name}")
            };
            let mut found = Vec::new();
            if is_path_like_field(name) {
                found.push(dotted.clone());
            }
            found.extend(path_like_fields_of(child, &dotted));
            found
        })
        .collect()
}

fn path_like_fields_of(value: &Value, parent: &str) -> Vec<String> {
    match value {
        Value::Object(fields) => path_like_fields(fields, parent),
        Value::Array(items) => items
            .iter()
            .flat_map(|item| path_like_fields_of(item, parent))
            .collect(),
        _ => Vec::new(),
    }
}

/// Whether a field name ends in a word that says path, file, folder or address, in any spelling:
/// `logoPath`, `LOGO_PATH`, `logo-path`, `logoURL`; not `profile`.
pub fn is_path_like_field(name: &str) -> bool {
    let lower = name.to_lowercase();
    !NOT_PATH_LIKE_ENDINGS
        .iter()
        .any(|ending| lower.ends_with(ending))
        && PATH_LIKE_ENDINGS
            .iter()
            .any(|ending| lower.ends_with(ending))
}

/// The real path of `path`; for a file still to be written, through its nearest existing ancestor.
/// Fails for anything it cannot resolve, a link that points nowhere included: a write would follow it.
fn real_path(path: &Path) -> std::io::Result<PathBuf> {
    match fs::symlink_metadata(path) {
        Ok(_) => fs::canonicalize(path).map(simplify),
        Err(e) if e.kind() == ErrorKind::NotFound => match (path.parent(), path.file_name()) {
            (Some(parent), Some(name)) => Ok(real_path(parent)?.join(name)),
            _ => Err(e),
        },
        Err(e) => Err(e),
    }
}

/// Whether nothing lies at `path` yet; anything but "not found" (no access, an I/O error) counts as taken.
fn is_free(path: &str) -> bool {
    matches!(fs::symlink_metadata(path), Err(e) if e.kind() == ErrorKind::NotFound)
}

/// Whether a root admits names without regard to case: on Windows, where the file system compares them so.
/// Not on macOS: on a case-sensitive volume a fold would admit a sibling folder.
const ROOTS_FOLD_CASE: bool = cfg!(windows);
/// Whether a zone covers names without regard to case: also on macOS, whose APFS ignores it by default, so
/// that a zone misses no other spelling (`ZONES_FOLD_CASE` in `core-host.ts`).
const ZONES_FOLD_CASE: bool = cfg!(any(windows, target_os = "macos"));

/// Whether `path` is `zone` or lies below it, by its text and by its real path. What cannot be
/// resolved counts as inside: this check lets nothing through that it cannot place.
fn at_or_below(path: &str, zone: &Root) -> bool {
    let given = Path::new(path);
    let Ok(real) = real_path(given) else {
        return true;
    };
    let zone_real = zone.real.as_deref();
    let inside = |zone: &Path, path: &Path| at_or_below_one(zone, path, ZONES_FOLD_CASE);
    inside(&zone.given, given) || zone_real.is_some_and(|z| inside(z, given) || inside(z, &real))
}

fn below(parent: &Path, path: &Path) -> bool {
    at_or_below_one(parent, path, ROOTS_FOLD_CASE)
        && path.components().count() > parent.components().count()
}

/// Compared by component, with `fold_case` without regard to case.
fn at_or_below_one(parent: &Path, path: &Path, fold_case: bool) -> bool {
    let mut inside = path.components();
    parent.components().all(|segment| {
        inside
            .next()
            .is_some_and(|other| same_segment(segment, other, fold_case))
    })
}

fn same_segment(a: Component, b: Component, fold_case: bool) -> bool {
    if fold_case {
        a.as_os_str().to_string_lossy().to_lowercase()
            == b.as_os_str().to_string_lossy().to_lowercase()
    } else {
        a == b
    }
}

/// An absolute path in plain text: no `.` or `..` segment (the text could name one folder and the file
/// system, after a link, another) and on Windows nothing that Win32 opens as something else.
fn is_plain_absolute(path: &str) -> bool {
    Path::new(path).is_absolute()
        && !has_dot_segment(path)
        && !(cfg!(windows) && is_win32_ambiguous(path))
}

/// A path as the data set stores it, absolute or relative, in plain text: not empty, no `.` or `..`
/// segment, on Windows no share, device, stream or other name Win32 opens as something else.
fn is_stored_path(path: &str) -> bool {
    !path.is_empty() && !has_dot_segment(path) && !(cfg!(windows) && !is_plain_stored_win32(path))
}

/// A stored path that Win32 opens as it reads: an absolute one with drive letter and plain names, a
/// relative one without drive, stream or such a name.
pub fn is_plain_stored_win32(path: &str) -> bool {
    if is_win32_absolute(path) {
        !is_win32_ambiguous(path)
    } else {
        !path.contains(':') && !has_win32_segment(path)
    }
}

/// What Node's `path.win32.isAbsolute` calls absolute: a separator first, or a drive letter and one.
fn is_win32_absolute(path: &str) -> bool {
    path.starts_with(['/', '\\']) || has_drive_root(path)
}

fn has_drive_root(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && matches!(bytes[2], b'\\' | b'/')
}

pub fn has_dot_segment(path: &str) -> bool {
    path.split(['/', '\\'])
        .any(|segment| segment == "." || segment == "..")
}

/// Text that Win32 opens as something other than what it names (`isWin32Ambiguous` in `core-host.ts`):
/// a path without drive letter (`\\server\share`, `\\?\…`, `\x`, `C:x`), a data stream
/// (`name:stream`), a device name (`NUL`, `com1.pdf`) and a name with a trailing dot or space,
/// which Win32 trims (`Link.` opens `Link`).
pub fn is_win32_ambiguous(path: &str) -> bool {
    !has_drive_root(path) || path[2..].contains(':') || has_win32_segment(&path[3..])
}

fn has_win32_segment(path: &str) -> bool {
    path.split(['/', '\\'])
        .any(|segment| segment.ends_with(['.', ' ']) || is_win32_device(segment))
}

/// Device names of Win32, also with an extension (`nul.pdf`) and spaces before it (`WIN32_DEVICE`).
pub fn is_win32_device(segment: &str) -> bool {
    let lower = segment.to_lowercase();
    let stem = lower.split('.').next().unwrap_or_default().trim_end();
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix).is_some_and(|n| {
            matches!(
                n,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    };
    matches!(stem, "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
        || numbered("com")
        || numbered("lpt")
}

/// A name for a file in a folder `zettel-host` picks (`isBareName` in `core-host.ts`): no folder, drive or
/// data stream, no NUL, nothing Win32 trims (a dot or space at the end, so neither `.` nor `..`) and no
/// device name, on every system alike.
fn is_bare_name(name: &str) -> bool {
    !name.is_empty()
        && !name.contains(['\\', '/', ':', '\0'])
        && !name.ends_with(['.', ' '])
        && !is_win32_device(name)
}

#[cfg(test)]
#[path = "path_rules_tests.rs"]
mod tests;
