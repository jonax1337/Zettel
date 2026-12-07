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

    /// The host commands whose path argument `src/lib/host-path-origins.ts` marks as `upload`: run
    /// locally, they read a file the webview names. With them the text recognition of this computer.
    const GATED: &[&str] = &[
        "extract_zugferd",
        "extract_text_pdf",
        "extract_einvoice_xml",
        "parse_bank_statement",
        "inbox_contains",
        "add_to_inbox",
        "import_expense_pdf",
        "import_transaction_document",
        "import_filing_protocol",
        "validate_einvoice_xml",
        "validate_einvoice_pdf",
        "recognize_document_text",
    ];

    /// Commands with a path the data set stores (`server` in `host-path-origins.ts`) that read or move
    /// the file it names, so they ask `allow_read` too.
    const GATED_STORED: &[&str] = &[
        "archive_pdf_version",
        "restore_pdf_version",
        "list_pdf_versions",
    ];

    /// Commands that `zettel_core` confines to a folder by resolving the path (`checked_inbox_file`
    /// in `inbox.rs`, `below_root` in `year_archive.rs`); they only refuse a share by its text.
    const CONFINED: &[&str] = &[
        "remove_inbox_file",
        "set_aside_inbox_file",
        "write_year_archive",
    ];

    /// Commands that write where the webview names: only to a place the user chose in Rust's dialog.
    const WRITES: &[&str] = &[
        "save_text_file",
        "save_binary_file",
        "save_server_file",
        "write_year_archive",
    ];

    /// The backup's files come from the dialog; a named exception in SECURITY.md.
    const EXCEPTED: &[&str] = &["bundle_backup", "stage_restore"];

    #[test]
    fn every_command_that_reads_a_file_the_webview_names_asks_here_first() {
        let origins = include_str!("../../src/lib/host-path-origins.ts");
        let table = &origins[origins.find("HOST_PATH_ORIGINS = {").unwrap()..];
        let uploads: BTreeSet<&str> = table
            .lines()
            .filter(|line| line.contains("\"upload\""))
            .filter_map(|line| line.trim().split(':').next())
            .collect();
        let host_commands: BTreeSet<&str> = GATED
            .iter()
            .copied()
            .filter(|command| *command != "recognize_document_text")
            .collect();
        assert_eq!(uploads, host_commands);
        let others: BTreeSet<&str> = table
            .lines()
            .filter(|line| line.contains("{ ") && !line.contains("\"upload\""))
            .filter_map(|line| line.trim().split(':').next())
            .collect();
        let classified: BTreeSet<&str> = GATED_STORED
            .iter()
            .chain(CONFINED)
            .chain(EXCEPTED)
            .copied()
            .collect();
        assert_eq!(
            others, classified,
            "every path command is gated or named here"
        );

        let sources = [
            include_str!("sidecar.rs"),
            include_str!("inbox.rs"),
            include_str!("fs_export.rs"),
            include_str!("validator.rs"),
            include_str!("ocr.rs"),
            include_str!("year_archive.rs"),
            include_str!("core_download.rs"),
        ]
        .concat();
        for command in GATED.iter().chain(GATED_STORED) {
            let start = sources
                .find(&format!("pub async fn {command}("))
                .unwrap_or_else(|| panic!("{command} is no command of these modules"));
            let body = &sources[start..];
            let body = &body[..body.find("\n}\n").unwrap()];
            assert!(
                body.contains("allow_read("),
                "{command} reads without asking"
            );
        }
        for command in CONFINED {
            let start = sources
                .find(&format!("pub async fn {command}("))
                .unwrap_or_else(|| panic!("{command} is no command of these modules"));
            let body = &sources[start..];
            let body = &body[..body.find("\n}\n").unwrap()];
            assert!(
                body.contains("allow_resolve(") || body.contains("unresolvable("),
                "{command} resolves a share"
            );
        }
        for command in WRITES {
            let start = sources
                .find(&format!("pub async fn {command}("))
                .unwrap_or_else(|| panic!("{command} is no command of these modules"));
            let body = &sources[start..];
            let body = &body[..body.find("\n}\n").unwrap()];
            assert!(
                body.contains("allow_write("),
                "{command} writes where it is told"
            );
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
