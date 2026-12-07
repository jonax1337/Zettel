//! Which files of this computer the webview may have Rust read while the app is paired with a Zettel
//! Server (plan 5.12). A connected app's webview shows the server's data; were it taken over, it
//! could name any path of the user's here. So a paired app reads only a file the user picked or
//! dropped here (`picked_files.rs`) or one inside Zettel's own folders, and never a path that reaches
//! beyond this computer the user did not pick: a network share (`\\server\share`), a device or a
//! raw Win32 or NT path (`\\.\`, `\\?\`, `\??\`). Windows opens a share through SMB and answers it
//! with the user's NTLM credentials before any check could look at the file, so such a path is
//! judged by its text alone, before anything touches the file system: only inside a folder of
//! Zettel's that lies on a share itself (a redirected documents folder) is it taken. An app that was
//! never paired since it started holds the data of this computer anyway and reads what it is given.
//! Writes go only to a place the user chose in Rust's save dialog, in every mode (`allow_write`).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager, Runtime};
use zettel_core::files;

use crate::core_download::downloads_dir;
use crate::core_server::{core_server_address, CoreServer};
use crate::paths::context;
use crate::picked_files::{PickedFiles, SaveTargets};

pub(crate) const NOT_PICKED: &str =
    "Diese Datei hat Zettel nicht zum Lesen bekommen. Bitte wähle sie noch einmal aus.";
pub(crate) const NOT_LOCAL: &str = "Eine Datei auf einer Netzwerkfreigabe oder hinter einem Gerätepfad liest Zettel nur, wenn du sie hier auswählst oder ablegst, solange die App mit einem Zettel Server gekoppelt ist.";

pub(crate) const NOT_CHOSEN: &str =
    "Diesen Speicherort hat Zettel nicht im Dialog bekommen. Bitte wähle ihn noch einmal.";

/// Fails when `path` is not a place the user chose in the save dialog Rust opened
/// (`choose_save_target`), compared by its text, and uses the choice up. In every mode: the webview
/// can unpair itself, and a webview that was taken over could otherwise write anywhere or name a
/// share, which Windows answers with the user's NTLM credentials.
pub(crate) fn allow_write(targets: &SaveTargets, path: &str) -> Result<(), String> {
    if targets.take(Path::new(path)) {
        Ok(())
    } else {
        Err(NOT_CHOSEN.to_owned())
    }
}

/// `allow_write` without using the choice up: for a command that has work to do before it writes,
/// which calls `allow_write` once that work succeeded.
pub(crate) fn will_allow_write(targets: &SaveTargets, path: &str) -> Result<(), String> {
    if targets.holds(Path::new(path)) {
        Ok(())
    } else {
        Err(NOT_CHOSEN.to_owned())
    }
}

/// Fails with the reason when the app is paired and one of `paths` is neither a pick of the user's
/// nor a file inside Zettel's folders (the documents, the downloads from the server, the kept ERiC
/// sends). The pairing is looked up once for all of them.
pub(crate) async fn allow_read(
    app: &AppHandle,
    picked: &PickedFiles,
    paths: &[&str],
) -> Result<(), String> {
    if paths.is_empty() || !paired(app).await {
        return Ok(());
    }
    let folders = zettel_folders(app)?;
    paths
        .iter()
        .try_for_each(|path| readable_when_paired(Path::new(path), picked, &folders))
        .map_err(str::to_owned)
}

/// The backup a restore sends the server to read, with the rights of the server's user: always a file of
/// this computer's drives, never a share or device path (Windows would answer a share with the user's
/// NTLM credentials), whether the app is paired or not, and only a file the user picked here or one
/// inside Zettel's folders. `path` is trimmed here, once; what comes back is the resolved path that was
/// checked, and that is the one to send.
pub(crate) async fn allow_restore(
    app: &AppHandle,
    picked: &PickedFiles,
    path: &str,
) -> Result<PathBuf, String> {
    restore_source(path, picked, &zettel_folders(app)?).map_err(str::to_owned)
}

fn restore_source(
    path: &str,
    picked: &PickedFiles,
    folders: &[PathBuf],
) -> Result<PathBuf, &'static str> {
    restorable(Path::new(path.trim()), picked, folders)
}

pub(crate) const NOT_RESTORABLE: &str = "Ein Backup auf einer Netzwerkfreigabe oder hinter einem Gerätepfad spielt Zettel nicht ein. Bitte kopiere es auf diesen PC und wähle es dort aus.";

fn restorable(
    path: &Path,
    picked: &PickedFiles,
    folders: &[PathBuf],
) -> Result<PathBuf, &'static str> {
    if reaches_beyond(path) {
        return Err(NOT_RESTORABLE);
    }
    checked_inside(path, folders)
        .or_else(|| {
            picked
                .holds(path)
                .then(|| files::resolved_checked(path))
                .flatten()
        })
        .ok_or(NOT_PICKED)
}

/// For commands whose core confines their paths to a folder of Zettel's by resolving them: resolving
/// a share already contacts it, so a paired app refuses such a path by its text first, unless it lies
/// inside one of Zettel's folders by its text (a documents folder on a share).
pub(crate) async fn allow_resolve(app: &AppHandle, paths: &[&str]) -> Result<(), String> {
    if unresolvable(app, paths).await?.is_empty() {
        Ok(())
    } else {
        Err(NOT_LOCAL.to_owned())
    }
}

/// The paths of `paths` that `allow_resolve` refuses, for a command that leaves them out instead.
pub(crate) async fn unresolvable<'a>(
    app: &AppHandle,
    paths: &[&'a str],
) -> Result<Vec<&'a str>, String> {
    if !paths.iter().any(|path| reaches_beyond(Path::new(path))) || !paired(app).await {
        return Ok(Vec::new());
    }
    Ok(beyond_folders(paths, &zettel_folders(app)?))
}

fn beyond_folders<'a>(paths: &[&'a str], folders: &[PathBuf]) -> Vec<&'a str> {
    paths
        .iter()
        .copied()
        .filter(|path| {
            let path = Path::new(path);
            reaches_beyond(path) && !inside_by_text(path, folders)
        })
        .collect()
}

/// The documents, the downloads from the server and the kept ERiC sends.
fn zettel_folders(app: &AppHandle) -> Result<[PathBuf; 3], String> {
    Ok([
        context(app)?.documents_root()?,
        downloads_dir(app)?,
        crate::eric::pending_dir(app)?,
    ])
}

/// Whether `path` lies inside one of `folders` by its text alone, with no `.` or `..` in it.
fn inside_by_text(path: &Path, folders: &[PathBuf]) -> bool {
    !path.components().any(|part| {
        matches!(
            part,
            std::path::Component::ParentDir | std::path::Component::CurDir
        )
    }) && folders.iter().any(|folder| path.starts_with(folder))
}

/// Whether the app is paired with a server: it holds a client for one, or the key store has a pairing.
/// A key store that cannot be read (Linux without Secret Service) gives no token, so such an app
/// reaches no server and its webview shows no server's data; it counts as unpaired, or every file
/// dropped on it would be refused. A client made before the key store failed still counts.
pub(crate) async fn paired<R: Runtime>(app: &AppHandle<R>) -> bool {
    if WAS_PAIRED.load(Ordering::Relaxed) {
        return true;
    }
    let now = app.state::<CoreServer>().holds_client().await
        || paired_by(core_server_address(app.clone()).await);
    latched(&WAS_PAIRED, now)
}

/// Whether this process was ever paired.
static WAS_PAIRED: AtomicBool = AtomicBool::new(false);

/// Once paired, paired until the app restarts: unpairing is a command of the webview, so it must not
/// lift the rule for a webview that was taken over.
fn latched(was_paired: &AtomicBool, now: bool) -> bool {
    if now {
        was_paired.store(true, Ordering::Relaxed);
    }
    now || was_paired.load(Ordering::Relaxed)
}

fn paired_by(stored: Result<Option<String>, String>) -> bool {
    match stored {
        Ok(address) => address.is_some(),
        Err(reason) => {
            eprintln!("[local_reads] the key store cannot be read, so the app counts as unpaired: {reason}");
            false
        }
    }
}

/// What a paired app reads: a file picked or dropped here, or one inside `folders` (links and `..`
/// resolved), and no path beyond this computer the user did not pick.
pub(crate) fn readable_when_paired(
    path: &Path,
    picked: &PickedFiles,
    folders: &[PathBuf],
) -> Result<(), &'static str> {
    if picked.holds(path) || inside_folders(path, folders) {
        Ok(())
    } else if reaches_beyond(path) {
        Err(NOT_LOCAL)
    } else {
        Err(NOT_PICKED)
    }
}

/// Whether `path` lies inside one of `folders`; see `checked_inside`.
pub(crate) fn inside_folders(path: &Path, folders: &[PathBuf]) -> bool {
    checked_inside(path, folders).is_some()
}

/// The path to use when `path` lies inside one of `folders`: resolved through links as far as it
/// exists (`files::resolved_checked`; a relative path or one with `.` or `..` is refused). A path
/// beyond this computer is judged by its text alone, since resolving it would contact the share; one
/// inside a folder of Zettel's by its text is a documents folder that lies on a share anyway.
pub(crate) fn checked_inside(path: &Path, folders: &[PathBuf]) -> Option<PathBuf> {
    if reaches_beyond(path) {
        return inside_by_text(path, folders).then(|| path.to_path_buf());
    }
    let file = files::resolved_checked(path)?;
    folders
        .iter()
        .any(|folder| file.starts_with(files::resolved(folder)))
        .then_some(file)
}

/// Whether `path`, by its text alone, names a share of another machine, a device or a raw Win32 or
/// NT path instead of a file of this computer's drives: two leading separators of either kind, or
/// `\??\`. Only Windows opens such paths differently; elsewhere they are ordinary local paths.
pub(crate) fn reaches_beyond(path: &Path) -> bool {
    if !cfg!(windows) {
        return false;
    }
    let text = path.as_os_str().to_string_lossy();
    let mut chars = text.chars();
    let separator = |c: Option<char>| matches!(c, Some('\\' | '/'));
    (separator(chars.next()) && separator(chars.next())) || text.starts_with(r"\??\")
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::fs;

    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn a_paired_app_reads_a_picked_file_or_one_in_its_folders_and_nothing_else() {
        let dir = TempDir::new("reads-paired");
        let documents = dir.path().join("Zettel");
        let downloads = dir.path().join("cache").join("server-files");
        let elsewhere = dir.path().join("Privat");
        for folder in [&documents, &downloads, &elsewhere] {
            fs::create_dir_all(folder).unwrap();
        }
        let picked_file = elsewhere.join("scan.png");
        let secret = elsewhere.join("geheim.pdf");
        fs::write(&picked_file, b"x").unwrap();
        fs::write(&secret, b"x").unwrap();
        let picked = PickedFiles::default();
        picked.register(std::slice::from_ref(&picked_file));
        let folders = [documents.clone(), downloads.clone()];
        let readable = |path: &Path| readable_when_paired(path, &picked, &folders);

        assert_eq!(readable(&picked_file), Ok(()));
        assert_eq!(readable(&documents.join("Eingang").join("a.pdf")), Ok(()));
        assert_eq!(readable(&downloads.join("1").join("a.png")), Ok(()));
        assert_eq!(readable(&secret), Err(NOT_PICKED));
        assert_eq!(
            readable(&documents.join("..").join("Privat").join("geheim.pdf")),
            Err(NOT_PICKED)
        );
    }

    #[test]
    fn a_restore_takes_a_picked_file_or_one_in_zettels_folders_and_sends_the_checked_path() {
        let dir = TempDir::new("restore-source");
        let documents = dir.path().join("Zettel");
        let elsewhere = dir.path().join("Privat");
        for folder in [&documents, &elsewhere] {
            fs::create_dir_all(folder).unwrap();
        }
        let picked_file = elsewhere.join("zettel.zip");
        let other = elsewhere.join("anderes.zip");
        let inside = documents.join("zettel.zip");
        for file in [&picked_file, &other, &inside] {
            fs::write(file, b"x").unwrap();
        }
        let picked = PickedFiles::default();
        picked.register(std::slice::from_ref(&picked_file));
        let folders = [documents.clone()];
        let restorable = |path: &Path| restorable(path, &picked, &folders);

        assert_eq!(restorable(&picked_file), Ok(files::resolved(&picked_file)));
        assert_eq!(restorable(&inside), Ok(files::resolved(&inside)));
        assert_eq!(restorable(&other), Err(NOT_PICKED));
        assert_eq!(
            restorable(&documents.join("..").join("Privat").join("anderes.zip")),
            Err(NOT_PICKED)
        );
        assert_eq!(restorable(Path::new("zettel.zip")), Err(NOT_PICKED));
    }

    #[test]
    fn a_restore_checks_and_sends_the_trimmed_path_once() {
        let dir = TempDir::new("restore-trim");
        let file = dir.path().join("zettel.zip");
        fs::write(&file, b"x").unwrap();
        let picked = PickedFiles::default();
        picked.register(std::slice::from_ref(&file));
        let padded = format!("  {} \n", file.display());

        let sent = restore_source(&padded, &picked, &[]).unwrap();

        assert_eq!(sent, files::resolved(&file));
        assert_eq!(sent.to_str(), Some(file.to_str().unwrap()));
        // The untrimmed text is no pick, so a check on one string and a use of another cannot happen.
        assert_eq!(
            restorable(Path::new(&padded), &picked, &[]),
            Err(NOT_PICKED)
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_picked_file_is_sent_as_the_path_that_resolves_not_as_it_was_typed() {
        let dir = TempDir::new("restore-resolved");
        let file = dir.path().join("zettel.zip");
        fs::write(&file, b"x").unwrap();
        let picked = PickedFiles::default();
        picked.register(std::slice::from_ref(&file));
        let shouted = PathBuf::from(file.to_string_lossy().to_uppercase());

        let sent = restorable(&shouted, &picked, &[]).unwrap();

        assert_eq!(sent, files::resolved(&file));
        assert_ne!(sent, shouted);
    }

    #[cfg(windows)]
    #[test]
    fn a_restore_refuses_a_share_even_inside_a_folder_of_zettels() {
        let picked = PickedFiles::default();
        let folders = [PathBuf::from(r"\\zettel-nas\belege")];

        for path in [
            r"\\zettel-nas\belege\zettel.zip",
            r"\\attacker\x\zettel.zip",
            "//attacker/x/zettel.zip",
            r"\\?\C:\Users\x\zettel.zip",
            r"\\.\PhysicalDrive0",
        ] {
            assert_eq!(
                restorable(Path::new(path), &picked, &folders),
                Err(NOT_RESTORABLE),
                "{path}"
            );
        }
    }

    #[test]
    fn only_a_pairing_in_the_key_store_makes_the_app_paired() {
        assert!(paired_by(Ok(Some("https://zettel.local:8420/".to_owned()))));
        assert!(!paired_by(Ok(None)));
        assert!(!paired_by(Err(
            "Der Schlüsselspeicher antwortet nicht.".to_owned()
        )));
    }

    #[test]
    fn an_app_that_made_a_client_is_paired_whatever_the_key_store_says_now() {
        use crate::core_server::tests::{json_response, server_answering};

        assert!(!tauri::async_runtime::block_on(
            CoreServer::default().holds_client()
        ));
        assert!(tauri::async_runtime::block_on(
            server_answering(json_response("200 OK", "{}")).holds_client()
        ));
    }

    /// How a command treats an argument that is or holds a path.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Rule {
        /// `allow_read` before the argument is used.
        Read,
        /// `allow_restore` before it is used: the backup a restore hands the server, in every mode.
        Restore,
        /// `allow_resolve` or `unresolvable` before it is used: the core confines it by resolving it,
        /// which would contact a share.
        Resolve,
        /// `allow_write` or `will_allow_write` before it is used: a place chosen in Rust's dialog.
        Write,
        /// `checked_document` before it is used: `outputPath` and `company.logoPath` (`sidecar.rs`).
        Document,
        /// `chosen_database` or `chosen_new_database` before it is used: a database chosen in
        /// `choose_tenant_database`, never a share or device path (`tenants.rs`).
        Chosen,
        /// Nothing the webview could aim at a file of this computer, for the reason given.
        NoPath(&'static str),
    }

    impl Rule {
        fn gates(self) -> &'static [&'static str] {
            match self {
                Rule::Read => &["allow_read("],
                Rule::Restore => &["allow_restore("],
                Rule::Resolve => &["allow_resolve(", "unresolvable("],
                Rule::Write => &["allow_write(", "will_allow_write("],
                Rule::Document => &["checked_document("],
                Rule::Chosen => &["chosen_database(", "chosen_new_database("],
                Rule::NoPath(_) => &[],
            }
        }
    }

    const TEXT: Rule = Rule::NoPath("text, a name or an id, never used as a path");
    const SERVER_PATH: Rule =
        Rule::NoPath("a path of the server, fetched over the link into this app's downloads");
    const KEPT_SEND: Rule = Rule::NoPath("the id of a kept send (is_id); the folder is Rust's");
    const SERVER_FOLDER: Rule = Rule::NoPath(
        "the data folder of the server: server_setup::folder judges it (a folder of a local fixed disk outside the app's and synchronized folders, empty or a server's); Rust lists it for emptiness and creates it, no file is read, and the elevated step still needs a prompt",
    );

    /// Every argument of a command that is or holds text, with its rule. A new command or argument
    /// fails `every_path_argument_of_every_command_has_a_rule` until it is listed here.
    const RULES: &[(&str, &str, Rule)] = &[
        (
            "auto_backup_target",
            "filename",
            Rule::NoPath("a file name below Backups/; only returned"),
        ),
        ("bundle_backup", "snapshot_path", Rule::Resolve),
        ("bundle_backup", "target_zip", Rule::Resolve),
        ("bundle_backup", "password", TEXT),
        ("stage_restore", "source_zip", Rule::Resolve),
        ("stage_restore", "password", TEXT),
        (
            "core_calls",
            "calls",
            Rule::NoPath("calls of the server's core; core-host.ts checks their paths"),
        ),
        ("pair_core_server", "link", TEXT),
        ("pair_core_server", "device_name", TEXT),
        ("core_server_set_device_locked", "id", TEXT),
        ("download_server_file", "path", SERVER_PATH),
        ("download_server_preview", "path", SERVER_PATH),
        ("open_server_file", "path", SERVER_PATH),
        ("reveal_server_file", "path", SERVER_PATH),
        ("reveal_download", "path", Rule::Resolve),
        ("save_server_file", "path", SERVER_PATH),
        ("save_server_file", "target", Rule::Write),
        ("save_text_file", "path", Rule::Write),
        ("save_text_file", "content", TEXT),
        ("save_binary_file", "path", Rule::Write),
        ("import_filing_protocol", "src_path", Rule::Read),
        ("import_expense_pdf", "src_path", Rule::Read),
        (
            "import_expense_pdf",
            "vendor_slug",
            Rule::NoPath("a folder name, sanitized by the core"),
        ),
        ("import_logo", "src_path", Rule::Read),
        ("import_transaction_document", "src_path", Rule::Read),
        ("archive_pdf_version", "path", Rule::Read),
        ("archive_pdf_version", "previous", Rule::Read),
        ("restore_pdf_version", "archived", Rule::Read),
        ("restore_pdf_version", "path", Rule::Read),
        ("list_pdf_versions", "path", Rule::Read),
        (
            "export_target",
            "filename",
            Rule::NoPath("a file name, sanitized by the core"),
        ),
        ("open_pdf_preview", "path", Rule::Resolve),
        ("add_to_inbox", "paths", Rule::Read),
        ("inbox_contains", "path", Rule::Read),
        ("remove_inbox_file", "path", Rule::Resolve),
        ("set_aside_inbox_file", "path", Rule::Resolve),
        ("fetch_ecb_exchange_rate", "currency", TEXT),
        ("recognize_document_text", "path", Rule::Read),
        ("recognize_server_file", "path", SERVER_PATH),
        ("compose_mail", "request", Rule::Resolve),
        (
            "upload_to_server",
            "handle",
            Rule::NoPath("the handle of a pick, not a path"),
        ),
        ("pick_files", "title", TEXT),
        (
            "choose_save_target",
            "default_path",
            Rule::NoPath("suggests the dialog's folder; a share falls back to the documents"),
        ),
        (
            "eric_validate",
            "submission",
            Rule::NoPath("the return; Rust reads no file of it"),
        ),
        (
            "eric_send",
            "submission",
            Rule::NoPath("the return; Rust reads no file of it"),
        ),
        ("eric_send", "certificate_path", Rule::Resolve),
        ("eric_send", "pin", TEXT),
        (
            "eric_send",
            "protocol_stem",
            Rule::NoPath("a file name, sanitized when kept"),
        ),
        ("eric_send", "data_set", TEXT),
        (
            "eric_send",
            "record",
            Rule::NoPath("kept as data for the webview; Rust does not read it"),
        ),
        ("eric_upload_protocol", "id", KEPT_SEND),
        ("eric_save_protocol", "id", KEPT_SEND),
        ("eric_claim_filing", "id", KEPT_SEND),
        ("eric_release_filing", "id", KEPT_SEND),
        ("eric_forget_filing", "id", KEPT_SEND),
        ("generate_invoice", "payload", Rule::Document),
        ("generate_offer", "payload", Rule::Document),
        ("generate_reminder", "payload", Rule::Document),
        ("generate_pdf_preview", "payload", Rule::Document),
        ("render_document_html", "payload", Rule::Document),
        ("generate_xrechnung", "payload", Rule::Document),
        ("extract_zugferd", "pdf_path", Rule::Read),
        ("extract_text_pdf", "pdf_path", Rule::Read),
        ("extract_einvoice_xml", "xml_path", Rule::Read),
        ("extract_text_fields", "text", TEXT),
        ("parse_bank_statement", "path", Rule::Read),
        ("parse_bank_statement", "format", TEXT),
        (
            "choose_tenant_database",
            "file_name",
            Rule::NoPath("a file name the save dialog suggests; only its last part is used"),
        ),
        ("server_setup_check_folder", "path", SERVER_FOLDER),
        ("server_setup_install", "data_dir", SERVER_FOLDER),
        (
            "server_admin_change_setup",
            "change",
            Rule::NoPath("the name and the address of the server, text for its admin API"),
        ),
        ("server_admin_restore", "path", Rule::Restore),
        ("server_admin_restore", "password", TEXT),
        ("server_admin_pair_this_app", "device_name", TEXT),
        ("add_tenant", "label", TEXT),
        ("add_tenant", "path", Rule::Chosen),
        ("set_active_tenant", "id", TEXT),
        ("relocate_active_tenant", "path", Rule::Chosen),
        ("relocate_active_tenant", "label", TEXT),
        ("remove_tenant", "id", TEXT),
        ("write_year_archive", "target", Rule::Write),
        (
            "write_year_archive",
            "texts",
            Rule::NoPath("entry names, checked by entry_name"),
        ),
        ("write_year_archive", "files", Rule::Resolve),
        ("validate_einvoice_pdf", "pdf_path", Rule::Read),
        ("validate_einvoice_xml", "xml_path", Rule::Read),
    ];

    /// Types that are or hold text a command could take as a path.
    const TEXT_TYPES: &[&str] = &[
        "String",
        "PathBuf",
        "Value",
        "MailRequest",
        "Submission",
        "ArchiveText",
        "SetupChange",
    ];
    /// Before its gate, an argument may only be bound to another name, not used.
    const USES: &[&str] = &[
        "fs::",
        "files::",
        "File::",
        "canonicalize",
        "is_file",
        "is_dir",
        "exists(",
        "metadata",
        "read",
        "open",
        "write",
        "on_sidecar",
        "fetch(",
        "backup::",
        "inbox::",
        "year_archive::",
        "validator::",
    ];

    struct Command {
        name: String,
        args: Vec<(String, String)>,
        body: String,
    }

    /// Every Tauri command of this crate, read from its sources.
    fn commands() -> Vec<Command> {
        let marker = concat!("#[tauri::", "command]");
        let mut sources = Vec::new();
        collect_sources(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut sources,
        );
        sources
            .iter()
            .flat_map(|source| source.split(marker).skip(1).map(command_of))
            .collect()
    }

    fn collect_sources(dir: &Path, sources: &mut Vec<String>) {
        for entry in fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                collect_sources(&path, sources);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                sources.push(fs::read_to_string(&path).unwrap());
            }
        }
    }

    fn command_of(text: &str) -> Command {
        let after_fn = &text[text.find("fn ").unwrap() + 3..];
        let name = after_fn[..after_fn.find(['<', '(']).unwrap()].to_owned();
        let open = after_fn.find('(').unwrap();
        let close = open + matching(&after_fn[open..], '(', ')');
        let args = split_top_level(&after_fn[open + 1..close])
            .into_iter()
            .filter_map(|arg| {
                let (name, ty) = arg.split_once(':')?;
                Some((
                    name.trim().trim_start_matches("mut ").to_owned(),
                    ty.trim().to_owned(),
                ))
            })
            .collect();
        let body_open = close + after_fn[close..].find('{').unwrap();
        let body_close = body_open + matching(&after_fn[body_open..], '{', '}');
        Command {
            name,
            args,
            body: after_fn[body_open + 1..body_close].to_owned(),
        }
    }

    /// The offset of the bracket that closes the one `text` starts with.
    fn matching(text: &str, open: char, close: char) -> usize {
        let mut depth = 0;
        for (i, c) in text.char_indices() {
            if c == open {
                depth += 1;
            } else if c == close {
                depth -= 1;
                if depth == 0 {
                    return i;
                }
            }
        }
        panic!("no closing {close}");
    }

    fn split_top_level(params: &str) -> Vec<&str> {
        let (mut depth, mut start, mut parts) = (0i32, 0, Vec::new());
        for (i, c) in params.char_indices() {
            match c {
                '<' | '(' | '[' => depth += 1,
                '>' | ')' | ']' => depth -= 1,
                ',' if depth == 0 => {
                    parts.push(&params[start..i]);
                    start = i + 1;
                }
                _ => {}
            }
        }
        parts.push(&params[start..]);
        parts
            .into_iter()
            .filter(|part| !part.trim().is_empty())
            .collect()
    }

    /// Whether `body` calls one of `gates` in the first statement that uses `arg`; a statement before it
    /// may only bind `arg` (or a name bound from it) to another name.
    fn gated_before_use(body: &str, arg: &str, gates: &[&str]) -> bool {
        let mut names = vec![arg.to_owned()];
        let mut from = 0;
        while let Some(at) = names
            .iter()
            .filter_map(|name| mention(&body[from..], name))
            .min()
        {
            let at = from + at;
            let start = body[..at].rfind([';', '{', '}']).map_or(0, |i| i + 1);
            let end = body[at..].find([';', '{']).map_or(body.len(), |i| at + i);
            let statement = &body[start..end];
            if gates.iter().any(|gate| statement.contains(gate)) {
                return true;
            }
            let Some(bound) = statement.trim_start().strip_prefix("let ") else {
                return false;
            };
            if USES.iter().any(|used| statement.contains(used)) {
                return false;
            }
            let bound = bound.trim_start_matches("mut ");
            names.push(bound[..bound.find([':', ' ', '=']).unwrap()].to_owned());
            from = end;
        }
        false
    }

    /// The offset of `name` as a whole word in `text`.
    fn mention(text: &str, name: &str) -> Option<usize> {
        let word = |c: char| c.is_alphanumeric() || c == '_';
        text.match_indices(name)
            .map(|(i, _)| i)
            .find(|&i| !text[..i].ends_with(word) && !text[i + name.len()..].starts_with(word))
    }

    #[test]
    fn every_path_argument_of_every_command_has_a_rule() {
        let commands = commands();
        let found: BTreeSet<(&str, &str)> = commands
            .iter()
            .flat_map(|command| {
                command
                    .args
                    .iter()
                    .filter(|(_, ty)| TEXT_TYPES.iter().any(|text| ty.contains(text)))
                    .map(|(arg, _)| (command.name.as_str(), arg.as_str()))
            })
            .collect();
        let listed: BTreeSet<(&str, &str)> = RULES
            .iter()
            .map(|(command, arg, _)| (*command, *arg))
            .collect();
        assert_eq!(
            found, listed,
            "every text argument of a command is listed in RULES, and nothing else"
        );

        for (name, arg, rule) in RULES {
            let command = commands
                .iter()
                .find(|command| command.name == *name)
                .unwrap();
            if !rule.gates().is_empty() {
                assert!(
                    gated_before_use(&command.body, arg, rule.gates()),
                    "{name}: {arg} is used before {:?}",
                    rule.gates()
                );
            }
        }
    }

    #[test]
    fn a_use_before_the_gate_is_found() {
        let gates = Rule::Read.gates();
        assert!(gated_before_use(
            "allow_read(&app, &picked, &[&path]).await?; fs::read(&path)",
            "path",
            gates
        ));
        assert!(gated_before_use(
            "let named: Vec<&str> = paths.iter().map(String::as_str).collect();\n allow_read(&app, &picked, &named).await?;",
            "paths",
            gates
        ));
        assert!(!gated_before_use(
            "let file = files::resolved(&path); allow_read(&app, &picked, &[&path])",
            "path",
            gates
        ));
        assert!(!gated_before_use(
            "fs::read(&path)?; allow_read(&app, &picked, &[&path])",
            "path",
            gates
        ));
        assert!(!gated_before_use(
            "allow_read(&app, &picked, &[&other]).await?; fs::read(&path)",
            "path",
            gates
        ));
    }

    #[test]
    fn every_host_command_with_a_path_of_the_webview_has_a_rule_here() {
        let origins = include_str!("../../src/lib/host-path-origins.ts");
        let table = &origins[origins.find("HOST_PATH_ORIGINS = {").unwrap()..];
        let ruled = |command: &str, wanted: &dyn Fn(Rule) -> bool| {
            RULES
                .iter()
                .any(|(name, _, rule)| *name == command && wanted(*rule))
        };
        for line in table.lines().filter(|line| line.contains("{ ")) {
            let command = line.trim().split(':').next().unwrap();
            if line.contains("\"upload\"") {
                assert!(
                    ruled(command, &|rule| rule == Rule::Read),
                    "{command} reads an upload unasked"
                );
            } else {
                assert!(
                    ruled(command, &|rule| !matches!(rule, Rule::NoPath(_))),
                    "{command} takes a path the data set stores without a rule"
                );
            }
        }
    }

    #[test]
    fn an_app_that_was_paired_stays_paired_after_unpairing_until_it_restarts() {
        let was_paired = AtomicBool::new(false);
        assert!(!latched(&was_paired, false));
        assert!(latched(&was_paired, true));
        assert!(latched(&was_paired, false), "unpaired by the webview");
    }

    #[test]
    fn a_write_needs_a_place_chosen_in_the_dialog_once_in_every_mode() {
        let targets = SaveTargets::default();
        let chosen = PathBuf::from("C:/Users/x/Export/EUER_2025.csv");
        assert_eq!(
            allow_write(&targets, "C:/Users/x/Export/EUER_2025.csv"),
            Err(NOT_CHOSEN.to_owned())
        );

        targets.register(chosen);
        assert_eq!(
            allow_write(&targets, "C:/Users/x/Export/EUER_2025.csv"),
            Ok(())
        );
        assert_eq!(
            allow_write(&targets, "C:/Users/x/Export/EUER_2025.csv"),
            Err(NOT_CHOSEN.to_owned())
        );
        assert_eq!(
            allow_write(&targets, r"\\zettel-nas\x\EUER_2025.csv"),
            Err(NOT_CHOSEN.to_owned())
        );
    }

    #[test]
    fn a_write_can_be_looked_up_before_the_work_and_used_up_after_it() {
        let targets = SaveTargets::default();
        targets.register(PathBuf::from("C:/Users/x/Archiv.zip"));

        assert_eq!(will_allow_write(&targets, "C:/Users/x/Archiv.zip"), Ok(()));
        assert_eq!(will_allow_write(&targets, "C:/Users/x/Archiv.zip"), Ok(()));
        assert_eq!(allow_write(&targets, "C:/Users/x/Archiv.zip"), Ok(()));
        assert_eq!(
            will_allow_write(&targets, "C:/Users/x/Archiv.zip"),
            Err(NOT_CHOSEN.to_owned())
        );
    }

    #[cfg(windows)]
    #[test]
    fn only_the_paths_beyond_this_computer_outside_zettels_folders_are_left_out() {
        let folders = [PathBuf::from(r"\\zettel-nas\belege")];
        let paths = [
            r"C:\Users\x\Zettel\a.pdf",
            r"\\zettel-nas\belege\b.pdf",
            r"\\attacker\x\c.pdf",
            r"\\?\C:\Windows\d.pdf",
        ];

        assert_eq!(
            beyond_folders(&paths, &folders),
            [r"\\attacker\x\c.pdf", r"\\?\C:\Windows\d.pdf"]
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_share_is_known_by_its_text_inside_a_folder_of_zettels_only() {
        let folders = [
            PathBuf::from(r"\\zettel-nas\belege"),
            PathBuf::from(r"C:\Zettel"),
        ];

        assert!(inside_by_text(
            Path::new(r"\\zettel-nas\belege\Eingang\a.pdf"),
            &folders
        ));
        assert!(!inside_by_text(
            Path::new(r"\\zettel-nas\belege\..\privat\a.pdf"),
            &folders
        ));
        assert!(!inside_by_text(
            Path::new(r"\\zettel-nas\privat\a.pdf"),
            &folders
        ));
        assert!(!inside_by_text(
            Path::new(r"\\?\UNC\zettel-nas\belege\a.pdf"),
            &folders
        ));
    }

    #[cfg(windows)]
    #[test]
    fn a_path_beyond_this_computer_is_refused_by_its_text() {
        let picked = PickedFiles::default();
        // A documents folder on a share: what lies inside it by its text is read, nothing else there.
        let folders = [PathBuf::from(r"\\zettel-nas\belege")];
        assert_eq!(
            readable_when_paired(Path::new(r"\\zettel-nas\belege\a.pdf"), &picked, &folders),
            Ok(())
        );

        for path in [
            r"\\zettel-nas\belege\..\privat\a.pdf",
            r"\\zettel-nas\privat\a.pdf",
            "//zettel-nas/privat/a.pdf",
            r"/\zettel-nas\privat\a.pdf",
            r"\\?\UNC\zettel-nas\belege\a.pdf",
            r"\\?\C:\Users\x\geheim.pdf",
            r"\\.\PhysicalDrive0",
            r"\??\C:\Users\x\geheim.pdf",
        ] {
            assert!(reaches_beyond(Path::new(path)), "{path}");
            assert_eq!(
                readable_when_paired(Path::new(path), &picked, &folders),
                Err(NOT_LOCAL),
                "{path}"
            );
        }
        for path in [
            r"C:\Users\x\a.pdf",
            "C:/Users/x/a.pdf",
            r"\Users\x\a.pdf",
            "a.pdf",
        ] {
            assert!(!reaches_beyond(Path::new(path)), "{path}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_picked_file_is_read_by_the_path_it_was_picked_under() {
        let dir = TempDir::new("reads-verbatim");
        let file = dir.path().join("scan.png");
        fs::write(&file, b"x").unwrap();
        let verbatim = PathBuf::from(format!(r"\\?\{}", file.display()));
        let other = PathBuf::from(format!(r"\\?\{}", dir.path().join("geheim.pdf").display()));
        let picked = PickedFiles::default();
        picked.register(std::slice::from_ref(&verbatim));

        assert_eq!(readable_when_paired(&verbatim, &picked, &[]), Ok(()));
        assert_eq!(readable_when_paired(&other, &picked, &[]), Err(NOT_LOCAL));
    }
}
