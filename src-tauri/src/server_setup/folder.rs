//! The data folder of the server: where the assistant lets it keep the database. The server runs as
//! a task of the user without a stored password, so it reaches local disks only; a synchronized
//! folder would sync a database that is open, and the folders of the desktop app are the app's own.

use std::fs;
use std::io::ErrorKind;
use std::path::{is_separator, Component, Path, PathBuf};

use serde::Serialize;
use zettel_core::paths::simplify;

use crate::local_reads::reaches_beyond;

/// The longest data folder the setup takes, in UTF-16 units. The server makes folders and files below it
/// (`documents/<year>/...`, the uploads of the phones in `state/`, the temporary files of the sidecar), and
/// the longest of those paths must still be under `MAX_PATH` (260), which a lot of what runs on Windows
/// (and the sidecar's PDF libraries) does not go beyond. The path is also what the elevated command line carries.
pub const MAX_DATA_PATH_UNITS: usize = 200;

/// What only a server writes into its data folder: files of its `state/` folder (`setup.json` of a
/// start that made the database, `devices.json` of older ones). A `zettel.db` alone proves nothing: the
/// desktop app's databases are called the same, and a folder with one is not for the server.
const SERVER_MARKERS: [[&str; 2]; 2] = [["state", "setup.json"], ["state", "devices.json"]];
/// Folder names of the sync clients that matter to home users, compared in lower case.
const SYNCED_PREFIXES: [&str; 7] = [
    "onedrive",
    "dropbox",
    "google drive",
    "googledrive",
    "icloud",
    "nextcloud",
    "pcloud",
];

/// Constructed by `platform` on Windows; elsewhere nothing asks for a drive.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(windows), allow(dead_code))]
pub enum DriveKind {
    Fixed,
    Removable,
    Remote,
    Other,
}

/// What the folder must stay out of, from the app and the environment.
pub struct Surroundings {
    /// The folders of the desktop app (its data, its documents), and everything below them.
    pub app_folders: Vec<PathBuf>,
    /// The roots of synchronized folders the system names (OneDrive's environment variables).
    pub synced_roots: Vec<PathBuf>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderState {
    /// The folder does not exist; the assistant creates it.
    New,
    Empty,
    /// A data folder of a Zettel Server (the setup is changed, not started anew).
    ExistingServerData,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderProblem {
    NotAbsolute,
    Unclean,
    DriveRoot,
    NotOnLocalDisk,
    NotOnFixedDisk,
    InsideAppFolder,
    Synchronized,
    NotAFolder,
    NotCreatable,
    NotEmpty,
    TooLong,
    OtherDrive,
    Linked,
}

impl FolderProblem {
    pub fn message(self) -> &'static str {
        match self {
            Self::NotAbsolute => {
                "Bitte gib den vollständigen Pfad eines Ordners an, zum Beispiel C:\\Zettel-Server."
            }
            Self::Unclean => "Der Pfad enthält Zeichen oder Teile, die Windows nicht als Ordnername nimmt (.. , . , Sonderzeichen wie % : * ? oder $(, reservierte Namen wie CON, NUL oder COM1 oder einen Namen, der mit Punkt oder Leerzeichen endet).",
            Self::DriveRoot => "Bitte wähle einen Ordner auf der Platte, nicht die Platte selbst.",
            Self::NotOnLocalDisk => "Der Server läuft ohne gespeichertes Kennwort und erreicht Netzlaufwerke und Freigaben nicht. Bitte wähle einen Ordner auf einer lokalen Festplatte.",
            Self::NotOnFixedDisk => "Bitte wähle einen Ordner auf einer fest eingebauten Platte: Ein Wechseldatenträger kann beim Start des Rechners fehlen.",
            Self::InsideAppFolder => "Dieser Ordner gehört zu den Daten oder Dokumenten der Desktop-App. Bitte wähle einen eigenen Ordner für den Server.",
            Self::Synchronized => "Dieser Ordner liegt in einem synchronisierten Ordner (OneDrive, Dropbox und ähnliche). Die Datenbank des Servers ist ständig geöffnet, die Synchronisierung kann sie beschädigen.",
            Self::NotAFolder => "An diesem Ort liegt eine Datei, kein Ordner.",
            Self::NotCreatable => "Dieser Ordner lässt sich nicht anlegen: Ein übergeordneter Ordner fehlt oder ist eine Datei.",
            Self::OtherDrive => "Dieser Ordner liegt über ein Laufwerk, das auf einen anderen Ort zeigt (subst). Bitte wähle den Ordner über den Laufwerksbuchstaben der Platte, auf der er liegt.",
            Self::Linked => "Der Pfad enthält eine Verknüpfung (Junction oder symbolischer Link). Der Server legt seine Daten nicht über eine Verknüpfung ab: Zugriffsrechte und Prüfungen träfen sonst einen anderen Ordner als den, den die Aufgabe startet. Bitte wähle den Ordner über seinen echten Pfad.",
            Self::TooLong => "Der Pfad ist länger als 200 Zeichen. Der Server legt darunter weitere Ordner und Dateien an, und Windows kommt in vielen Programmen nicht über 260 Zeichen im ganzen Pfad hinaus. Bitte wähle einen kürzeren Pfad.",
            Self::NotEmpty => "Der Ordner ist nicht leer und enthält keine Daten eines Zettel-Servers. Bitte wähle einen leeren oder einen neuen Ordner.",
        }
    }
}

/// A folder the checks passed. Only [check_folder] makes one, so the places that use a folder as the
/// data folder of the server (the elevated command, the setup file) can rely on it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckedFolder {
    path: PathBuf,
    state: FolderState,
}

impl CheckedFolder {
    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn state(&self) -> FolderState {
        self.state
    }
}

/// Checks `text` as the data folder of the server. `drive_of` names the kind of drive a resolved
/// path lies on. A link (junction, symbolic link) in the path or in the folder itself is refused, so
/// the folder the checks judge, the one that gets its rights and the one the task starts are the same.
/// What stays resolved is a `subst` drive.
pub fn check_folder(
    text: &str,
    surroundings: &Surroundings,
    drive_of: &dyn Fn(&Path) -> DriveKind,
) -> Result<CheckedFolder, FolderProblem> {
    let path = plain_path(text.trim())?;
    if has_link(&path) {
        return Err(FolderProblem::Linked);
    }
    let resolved = resolve(&path)?;
    if reaches_beyond(&resolved) {
        return Err(FolderProblem::NotOnLocalDisk);
    }
    // The drive letter says which disk the folder is on; the disk checks below would judge the other one.
    if drive_of_path(&path) != drive_of_path(&resolved) {
        return Err(FolderProblem::OtherDrive);
    }
    match drive_of(&resolved) {
        DriveKind::Fixed => {}
        DriveKind::Removable => return Err(FolderProblem::NotOnFixedDisk),
        DriveKind::Remote | DriveKind::Other => return Err(FolderProblem::NotOnLocalDisk),
    }
    for place in [&path, &resolved] {
        if surroundings
            .app_folders
            .iter()
            .any(|folder| is_inside(place, folder) || is_inside(place, &canonical(folder)))
        {
            return Err(FolderProblem::InsideAppFolder);
        }
        if is_synchronized(place, &surroundings.synced_roots) {
            return Err(FolderProblem::Synchronized);
        }
    }
    let state = state_of(&resolved)?;
    Ok(CheckedFolder { path, state })
}

/// Whether `metadata` (read without following) is that of a link: a symbolic link, or on Windows any
/// reparse point (a junction is one).
pub(super) fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

/// Whether the folder or anything between it and the root of its drive is a link. What does not exist
/// yet is none; the root of the drive is not looked at (a volume may be mounted there).
fn has_link(path: &Path) -> bool {
    path.ancestors()
        .filter(|ancestor| ancestor.parent().is_some())
        .any(|ancestor| fs::symlink_metadata(ancestor).is_ok_and(|metadata| is_link(&metadata)))
}

/// The drive of a path as text, without the case: `c:` for `C:\x`; none for a path without one.
fn drive_of_path(path: &Path) -> Option<String> {
    match path.components().next() {
        Some(Component::Prefix(prefix)) => {
            Some(prefix.as_os_str().to_string_lossy().to_lowercase())
        }
        _ => None,
    }
}

/// The path as the server and the task get it: absolute, without `.` and `..`, without a separator
/// at the end (it would escape the quote around it in the task's arguments), below a drive's root.
fn plain_path(text: &str) -> Result<PathBuf, FolderProblem> {
    let given = Path::new(text);
    if reaches_beyond(given) {
        return Err(FolderProblem::NotOnLocalDisk);
    }
    if !given.is_absolute() {
        return Err(FolderProblem::NotAbsolute);
    }
    if text.encode_utf16().count() > MAX_DATA_PATH_UNITS {
        return Err(FolderProblem::TooLong);
    }
    // Not by the components: Path drops a "." in the middle of a path.
    if text
        .split(is_separator)
        .any(|part| part == "." || part == "..")
    {
        return Err(FolderProblem::Unclean);
    }
    let mut named_parts = 0;
    for component in given.components() {
        match component {
            Component::CurDir | Component::ParentDir => return Err(FolderProblem::Unclean),
            Component::Normal(name) => {
                if !is_plain_name(&name.to_string_lossy()) {
                    return Err(FolderProblem::Unclean);
                }
                named_parts += 1;
            }
            Component::Prefix(_) | Component::RootDir => {}
        }
    }
    if named_parts == 0 {
        return Err(FolderProblem::DriveRoot);
    }
    Ok(given.components().collect())
}

/// A name Windows takes for a folder: none of the characters it forbids (also the colon of an NTFS
/// stream), no `%` (the Task Scheduler and `cmd` expand a variable between two) and no `$(` (a
/// subexpression, where a path ends up in a PowerShell text), no dot or space at the end and no name of a
/// device.
fn is_plain_name(name: &str) -> bool {
    !name
        .chars()
        .any(|c| c.is_control() || "<>:\"|?*%".contains(c))
        && !name.contains("$(")
        && !name.ends_with(['.', ' '])
        && !is_device_name(name)
}

/// Names Win32 opens as a device whatever the folder (`CON`, `NUL`, `COM1`), also with an extension
/// (`nul.txt`) and spaces before it. The rule of `is_win32_device` in `zettel-host` (`path_rules.rs`),
/// which the app does not depend on.
fn is_device_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    let stem = lower.split('.').next().unwrap_or_default().trim_end();
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix).is_some_and(|n| {
            matches!(
                n,
                "1" | "2"
                    | "3"
                    | "4"
                    | "5"
                    | "6"
                    | "7"
                    | "8"
                    | "9"
                    | "\u{b9}"
                    | "\u{b2}"
                    | "\u{b3}"
            )
        })
    };
    matches!(stem, "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
        || numbered("com")
        || numbered("lpt")
}

/// `path` with the nearest folder that exists replaced by its real place.
fn resolve(path: &Path) -> Result<PathBuf, FolderProblem> {
    for ancestor in path.ancestors() {
        match fs::metadata(ancestor) {
            Ok(meta) if !meta.is_dir() && ancestor == path => {
                return Err(FolderProblem::NotAFolder)
            }
            Ok(meta) if !meta.is_dir() => return Err(FolderProblem::NotCreatable),
            Ok(_) => {
                let real = fs::canonicalize(ancestor).map_err(|_| FolderProblem::NotCreatable)?;
                let rest = path.strip_prefix(ancestor).unwrap_or(Path::new(""));
                return Ok(simplify(real).join(rest));
            }
            Err(_) => {}
        }
    }
    Err(FolderProblem::NotCreatable)
}

fn canonical(path: &Path) -> PathBuf {
    fs::canonicalize(path).map_or_else(|_| path.to_owned(), simplify)
}

/// Whether `path` is `root` or lies below it. Windows compares names without regard to case.
fn is_inside(path: &Path, root: &Path) -> bool {
    // A root that names nothing (an empty variable, a key without a value) is no folder everything is in.
    if root.as_os_str().is_empty() {
        return false;
    }
    let mut parts = path.components();
    root.components().all(|expected| {
        parts.next().is_some_and(|part| {
            part.as_os_str()
                .to_string_lossy()
                .eq_ignore_ascii_case(&expected.as_os_str().to_string_lossy())
        })
    })
}

fn is_synchronized(path: &Path, synced_roots: &[PathBuf]) -> bool {
    synced_roots
        .iter()
        .any(|root| is_inside(path, root) || is_inside(path, &canonical(root)))
        || path.components().any(|part| {
            let name = part.as_os_str().to_string_lossy().to_lowercase();
            SYNCED_PREFIXES
                .iter()
                .any(|prefix| name.starts_with(prefix))
        })
}

fn state_of(resolved: &Path) -> Result<FolderState, FolderProblem> {
    let mut entries = match fs::read_dir(resolved) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(FolderState::New),
        Err(_) => return Err(FolderProblem::NotCreatable),
    };
    if entries.next().is_none() {
        return Ok(FolderState::Empty);
    }
    let has_marker = SERVER_MARKERS
        .iter()
        .any(|marker| is_plain_file(resolved, marker));
    if has_marker {
        Ok(FolderState::ExistingServerData)
    } else {
        Err(FolderProblem::NotEmpty)
    }
}

/// Whether `root`/`parts` is a file whose folders are folders and itself a file, judged without following
/// a link (`symlink_metadata` reports a link as neither): a link `state` that leads to the folder of a
/// server does not make this the folder of one.
fn is_plain_file(root: &Path, parts: &[&str]) -> bool {
    let mut path = root.to_owned();
    for (index, part) in parts.iter().enumerate() {
        path.push(part);
        let Ok(metadata) = fs::symlink_metadata(&path) else {
            return false;
        };
        let is_last = index + 1 == parts.len();
        if (is_last && !metadata.is_file()) || (!is_last && !metadata.is_dir()) {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    fn fixed(_: &Path) -> DriveKind {
        DriveKind::Fixed
    }

    fn nothing_around() -> Surroundings {
        Surroundings {
            app_folders: vec![],
            synced_roots: vec![],
        }
    }

    fn check(path: &Path) -> Result<CheckedFolder, FolderProblem> {
        check_folder(&path.to_string_lossy(), &nothing_around(), &fixed)
    }

    #[test]
    fn a_folder_that_does_not_exist_yet_is_new() {
        let dir = TempDir::new("folder-new");

        let checked = check(&dir.path().join("Zettel Server")).unwrap();

        assert_eq!(checked.state(), FolderState::New);
    }

    #[test]
    fn an_empty_folder_is_taken() {
        let dir = TempDir::new("folder-empty");

        assert_eq!(check(dir.path()).unwrap().state(), FolderState::Empty);
    }

    #[test]
    fn the_data_folder_of_a_server_is_known_by_its_state_folder() {
        for marker in ["setup.json", "devices.json"] {
            let dir = TempDir::new("folder-marker");
            fs::create_dir(dir.path().join("state")).unwrap();
            fs::write(dir.path().join("state").join(marker), b"{}").unwrap();

            assert_eq!(
                check(dir.path()).unwrap().state(),
                FolderState::ExistingServerData,
                "{marker}"
            );
        }
    }

    #[test]
    fn a_database_alone_does_not_make_a_folder_a_server_folder() {
        let dir = TempDir::new("folder-db-alone");
        fs::write(dir.path().join("zettel.db"), b"x").unwrap();
        let in_state = TempDir::new("folder-state-without-marker");
        fs::create_dir(in_state.path().join("state")).unwrap();
        fs::write(in_state.path().join("state").join("admin.json"), b"{}").unwrap();

        assert_eq!(check(dir.path()), Err(FolderProblem::NotEmpty));
        assert_eq!(check(in_state.path()), Err(FolderProblem::NotEmpty));
    }

    #[test]
    fn a_folder_with_other_files_is_refused() {
        let dir = TempDir::new("folder-not-empty");
        fs::write(dir.path().join("Rechnung.pdf"), b"x").unwrap();

        assert_eq!(check(dir.path()), Err(FolderProblem::NotEmpty));
    }

    #[test]
    fn a_file_is_no_folder_and_nothing_can_be_created_below_one() {
        let dir = TempDir::new("folder-file");
        let file = dir.path().join("datei.txt");
        fs::write(&file, b"x").unwrap();

        assert_eq!(check(&file), Err(FolderProblem::NotAFolder));
        assert_eq!(check(&file.join("unter")), Err(FolderProblem::NotCreatable));
    }

    #[test]
    fn a_synchronized_root_that_names_nothing_refuses_nothing() {
        let dir = TempDir::new("folder-empty-root");
        let around = Surroundings {
            app_folders: vec![PathBuf::new()],
            synced_roots: vec![PathBuf::new()],
        };

        assert!(check_folder(
            &dir.path().join("Server").to_string_lossy(),
            &around,
            &fixed
        )
        .is_ok());
    }

    #[test]
    fn a_drive_is_told_by_its_prefix_without_the_case() {
        assert_eq!(
            drive_of_path(Path::new("C:\\a")),
            drive_of_path(Path::new("c:\\b\\c"))
        );
        assert_eq!(drive_of_path(Path::new("/a/b")), None);
    }

    /// A drive made by `subst` is a folder of another disk: the folder check follows it, so that the
    /// disk it is judged on is the real one.
    #[cfg(windows)]
    #[test]
    fn a_substituted_drive_is_refused() {
        use std::process::Command;

        struct Substituted(String);
        impl Drop for Substituted {
            fn drop(&mut self) {
                let _ = Command::new("subst").args([&self.0, "/d"]).status();
            }
        }

        let dir = TempDir::new("folder-subst");
        let letter = ('D'..='Z')
            .rev()
            .map(|letter| format!("{letter}:"))
            .find(|drive| !Path::new(&format!("{drive}\\")).exists())
            .expect("a free drive letter");
        assert!(Command::new("subst")
            .arg(&letter)
            .arg(dir.path())
            .status()
            .unwrap()
            .success());
        let _undo = Substituted(letter.clone());

        assert_eq!(
            check_folder(&format!("{letter}\\Server"), &nothing_around(), &fixed),
            Err(FolderProblem::OtherDrive)
        );
        assert!(check(&dir.path().join("Server")).is_ok());
    }

    /// `base` and folders of `filler` below it, as many as it takes for the path to be exactly `target`
    /// UTF-16 units long (a name of 40 characters at most: a name too long for the disk fails differently).
    fn path_of_units(base: &str, filler: &str, target: usize) -> String {
        let units = |text: &str| text.encode_utf16().count();
        let sep = std::path::MAIN_SEPARATOR;
        let mut path = base.to_owned();
        loop {
            let left = target - units(&path);
            let name = left.saturating_sub(1);
            let chars = (name / units(filler)).min(40);
            if chars == 0 {
                path.push_str(&"a".repeat(left));
                return path;
            }
            path.push(sep);
            path.push_str(&filler.repeat(chars));
        }
    }

    #[test]
    fn a_path_is_at_most_200_utf_16_units_long() {
        let dir = TempDir::new("folder-long");
        let base = dir.path().to_string_lossy().into_owned();
        // A character of the BMP is one unit, one beyond it (an emoji) two.
        for filler in ["a", "\u{4e2d}", "ü", "\u{1F600}"] {
            let longest = path_of_units(&base, filler, MAX_DATA_PATH_UNITS);
            let too_long = path_of_units(&base, filler, MAX_DATA_PATH_UNITS + 1);

            assert_eq!(longest.encode_utf16().count(), MAX_DATA_PATH_UNITS);
            assert!(
                check_folder(&longest, &nothing_around(), &fixed).is_ok(),
                "{filler}"
            );
            assert_eq!(
                check_folder(&too_long, &nothing_around(), &fixed),
                Err(FolderProblem::TooLong),
                "{filler}"
            );
        }
    }

    #[test]
    fn a_relative_path_and_dots_are_refused() {
        let dir = TempDir::new("folder-dots");
        let dotted = format!("{}/a/../b", dir.path().display());
        let current = format!("{}/./b", dir.path().display());

        assert_eq!(
            check_folder("Zettel", &nothing_around(), &fixed),
            Err(FolderProblem::NotAbsolute)
        );
        assert_eq!(
            check_folder("", &nothing_around(), &fixed),
            Err(FolderProblem::NotAbsolute)
        );
        assert_eq!(
            check_folder(&dotted, &nothing_around(), &fixed),
            Err(FolderProblem::Unclean)
        );
        assert_eq!(
            check_folder(&current, &nothing_around(), &fixed),
            Err(FolderProblem::Unclean)
        );
    }

    #[test]
    fn names_windows_does_not_take_are_refused() {
        let dir = TempDir::new("folder-names");
        for name in [
            "Server.", "Server ", "a:stream", "a|b", "a\"b", "a?b", "a*b", "a<b", "a\nb",
        ] {
            // Not joined: "a:stream" would parse as a drive on Windows and replace the path. The name
            // is inside the path, since the end of the whole text is trimmed.
            let text = format!(
                "{0}{1}{name}{1}sub",
                dir.path().display(),
                std::path::MAIN_SEPARATOR
            );

            assert_eq!(
                check_folder(&text, &nothing_around(), &fixed),
                Err(FolderProblem::Unclean),
                "{name:?}"
            );
        }
    }

    #[test]
    fn a_percent_sign_and_the_names_of_devices_are_refused() {
        let dir = TempDir::new("folder-devices");
        for name in [
            "%",
            "100%",
            "%TEMP%",
            "CON",
            "nul",
            "Aux",
            "PRN",
            "Aux.txt",
            "COM1",
            "com9.x",
            "LPT3",
            "lpt1 .dir",
            "CONIN$",
            "conout$",
            "COM\u{b9}",
            "LPT\u{b3}",
        ] {
            let text = format!(
                "{0}{1}{name}{1}sub",
                dir.path().display(),
                std::path::MAIN_SEPARATOR
            );

            assert_eq!(
                check_folder(&text, &nothing_around(), &fixed),
                Err(FolderProblem::Unclean),
                "{name:?}"
            );
        }
    }

    #[test]
    fn a_subexpression_in_a_name_is_refused_but_a_dollar_sign_is_not() {
        let dir = TempDir::new("folder-subexpression");
        for name in ["$(calc)", "a$(b", "x$(", "$(Get-Date).txt"] {
            assert_eq!(
                check_folder(
                    &format!(
                        "{}{}{name}",
                        dir.path().display(),
                        std::path::MAIN_SEPARATOR
                    ),
                    &nothing_around(),
                    &fixed
                ),
                Err(FolderProblem::Unclean),
                "{name:?}"
            );
        }
        for name in ["$calc", "a$", "$ (x)", "(a)", "a$b", "$"] {
            assert!(check(&dir.path().join(name)).is_ok(), "{name:?}");
        }
    }

    #[test]
    fn names_that_only_look_like_a_device_are_taken() {
        let dir = TempDir::new("folder-lookalikes");
        for name in [
            "COM0",
            "COM10",
            "CONSOLE",
            "Auxiliary",
            "LPT",
            "nulled",
            "com",
            "COMx",
            "Zettel Server",
            "Server 5",
        ] {
            let path = dir.path().join(name);

            assert!(check(&path).is_ok(), "{name:?}");
        }
    }

    #[test]
    fn a_separator_at_the_end_is_dropped_because_it_would_escape_the_quote_of_the_task() {
        let dir = TempDir::new("folder-trailing");
        let text = format!("{}{}", dir.path().display(), std::path::MAIN_SEPARATOR);

        let checked = check_folder(&text, &nothing_around(), &fixed).unwrap();

        // Path equality ignores a trailing separator; the text the task gets must not have one.
        assert_eq!(
            checked.path().to_string_lossy(),
            dir.path().to_string_lossy()
        );
    }

    #[test]
    fn the_root_of_a_drive_is_refused() {
        let root = std::env::temp_dir().ancestors().last().unwrap().to_owned();

        assert_eq!(check(&root), Err(FolderProblem::DriveRoot));
    }

    #[test]
    fn only_a_fixed_disk_is_taken() {
        let dir = TempDir::new("folder-drive");
        let on = |kind: DriveKind| move |_: &Path| kind;
        let text = dir.path().to_string_lossy().into_owned();

        assert_eq!(
            check_folder(&text, &nothing_around(), &on(DriveKind::Removable)),
            Err(FolderProblem::NotOnFixedDisk)
        );
        assert_eq!(
            check_folder(&text, &nothing_around(), &on(DriveKind::Remote)),
            Err(FolderProblem::NotOnLocalDisk)
        );
        assert_eq!(
            check_folder(&text, &nothing_around(), &on(DriveKind::Other)),
            Err(FolderProblem::NotOnLocalDisk)
        );
    }

    #[test]
    fn the_folders_of_the_app_and_everything_below_them_are_refused() {
        let dir = TempDir::new("folder-app");
        let documents = dir.path().join("Dokumente").join("Zettel");
        let data = dir.path().join("AppData").join("digital.laux.zettel");
        fs::create_dir_all(&documents).unwrap();
        let around = Surroundings {
            app_folders: vec![documents.clone(), data.clone()],
            synced_roots: vec![],
        };

        for inside in [
            documents.clone(),
            documents.join("Mandanten").join("x"),
            data.join("server"),
        ] {
            assert_eq!(
                check_folder(&inside.to_string_lossy(), &around, &fixed),
                Err(FolderProblem::InsideAppFolder),
                "{}",
                inside.display()
            );
        }
        assert!(check_folder(
            &dir.path()
                .join("Dokumente")
                .join("Zettel Server")
                .to_string_lossy(),
            &around,
            &fixed
        )
        .is_ok());
    }

    #[test]
    fn an_app_folder_is_found_regardless_of_the_case_of_its_name() {
        let dir = TempDir::new("folder-case");
        let around = Surroundings {
            app_folders: vec![dir.path().join("Zettel")],
            synced_roots: vec![],
        };
        let shouting = dir.path().join("ZETTEL").join("x");

        assert_eq!(
            check_folder(&shouting.to_string_lossy(), &around, &fixed),
            Err(FolderProblem::InsideAppFolder)
        );
    }

    #[test]
    fn synchronized_folders_are_refused_by_their_root_and_by_the_name_of_the_client() {
        let dir = TempDir::new("folder-synced");
        let root = dir.path().join("Cloud");
        let around = Surroundings {
            app_folders: vec![],
            synced_roots: vec![root.clone()],
        };

        assert_eq!(
            check_folder(&root.join("Server").to_string_lossy(), &around, &fixed),
            Err(FolderProblem::Synchronized)
        );
        for name in [
            "OneDrive",
            "OneDrive - Firma GmbH",
            "Dropbox",
            "Google Drive",
            "iCloudDrive",
            "Nextcloud",
            "pCloudDrive",
        ] {
            let path = dir.path().join(name).join("Server");

            assert_eq!(check(&path), Err(FolderProblem::Synchronized), "{name}");
        }
    }

    /// A link to a folder, made the way the system allows without a privilege: a junction on Windows,
    /// a symbolic link elsewhere.
    fn link(link: &Path, target: &Path) {
        #[cfg(windows)]
        {
            let made = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(link)
                .arg(target)
                .output()
                .unwrap();
            assert!(made.status.success(), "{made:?}");
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
    }

    #[test]
    fn a_link_in_the_path_or_as_the_folder_is_refused_whatever_it_leads_to() {
        let dir = TempDir::new("folder-link");
        let target = dir.path().join("target");
        fs::create_dir(&target).unwrap();
        let harmless = dir.path().join("harmless");
        link(&harmless, &target);

        for path in [
            harmless.clone(),
            harmless.join("Server"),
            harmless.join("a").join("b"),
        ] {
            assert_eq!(check(&path), Err(FolderProblem::Linked), "{path:?}");
        }
        assert_eq!(
            check(&target.join("Server")).map(|folder| folder.state()),
            Ok(FolderState::New),
            "control: the same folder by its real path is fine"
        );
    }

    #[test]
    fn a_state_folder_that_is_a_link_to_the_folder_of_a_server_does_not_make_a_server_folder() {
        let dir = TempDir::new("folder-link-state");
        let real = dir.path().join("real");
        fs::create_dir_all(real.join("state")).unwrap();
        fs::write(real.join("state").join("setup.json"), b"{}").unwrap();
        let foreign = dir.path().join("foreign");
        fs::create_dir(&foreign).unwrap();
        fs::write(foreign.join("zettel.db"), b"x").unwrap();
        link(&foreign.join("state"), &real.join("state"));
        assert_eq!(
            check(&real).unwrap().state(),
            FolderState::ExistingServerData,
            "control: the folder with its own state folder is one"
        );

        assert_eq!(check(&foreign), Err(FolderProblem::NotEmpty));
    }

    #[cfg(windows)]
    #[test]
    fn a_share_and_a_device_path_are_refused() {
        for text in [
            r"\\server\share\Zettel",
            r"//server/share/Zettel",
            r"\\?\C:\Zettel",
            r"\\.\C:\Zettel",
            r"\??\C:\Zettel",
        ] {
            assert_eq!(
                check_folder(text, &nothing_around(), &fixed),
                Err(FolderProblem::NotOnLocalDisk),
                "{text}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn the_drive_letter_and_case_of_a_windows_path_do_not_matter_to_the_app_folders() {
        let around = Surroundings {
            app_folders: vec![PathBuf::from(r"C:\Users\Anna\Documents\Zettel")],
            synced_roots: vec![PathBuf::from(r"C:\Users\Anna\OneDrive")],
        };

        assert_eq!(
            check_folder(r"c:\users\anna\documents\zettel\Server", &around, &fixed),
            Err(FolderProblem::InsideAppFolder)
        );
        assert_eq!(
            check_folder(r"c:\users\ANNA\onedrive\Server", &around, &fixed),
            Err(FolderProblem::Synchronized)
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_drive_root_with_and_without_a_separator_is_refused() {
        for text in [r"C:\", "C:/", r"D:\"] {
            assert_eq!(
                check_folder(text, &nothing_around(), &fixed),
                Err(FolderProblem::DriveRoot),
                "{text}"
            );
        }
    }
}
