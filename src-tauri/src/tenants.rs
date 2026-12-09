//! Mehr-Mandanten-fähige DB-Auswahl ("Tenants").
//!
//! Erweitert den Sandbox-Mechanismus: statt nur zwischen `zettel.db` und
//! `zettel-sandbox.db` zu schalten, kann der aktive Tenant auf eine beliebige
//! `.db`-Datei zeigen (z. B. in OneDrive für Geräte-Unabhängigkeit).
//!
//! Die Datenbank des aktiven Tenants öffnet und migriert Rust für den Webview
//! (`local_db.rs`); ein Wechsel gilt nach dem Neustart, bis dahin bleibt der
//! ganze Lauf beim Datenbestand seines Starts (`data_set.rs`). Sandbox hat
//! Vorrang vor dem aktiven Tenant.
//!
//! Die Auflösung (aktive DB, Dokumente-Ordner) liegt in `zettel_core::tenants`;
//! hier stehen die Commands und die Verwaltung der Tenants.

use std::path::{is_separator, Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use zettel_core::migrations::is_zettel_database;
use zettel_core::tenants::{
    load_config, load_config_or_default, write_config, ActiveDataSet, TenantConfig, DEFAULT_ID,
};

use crate::data_set;
use crate::eric::pending;
use crate::local_db::holds_nothing;
use crate::local_reads::{reaches_beyond, NOT_CHOSEN};
use crate::paths::app_data_dir;
use crate::picked_files::SaveTargets;

const DEFAULT_LABEL: &str = "Standard";
const RELOCATED_DEFAULT_LABEL: &str = "Cloud-DB";

pub(crate) const SHARED_DATABASE: &str = "Eine Datenbank auf einer Netzwerkfreigabe oder hinter einem Gerätepfad nimmt Zettel nicht als Mandant. Bitte wähle sie über einen Laufwerksbuchstaben.";
const NOT_PLAIN: &str =
    "Zettel braucht den vollständigen Pfad der Datenbank, wie der Dialog ihn liefert.";
const NOT_A_DATABASE: &str =
    "Diese Datei ist keine Datenbank von Zettel. Bitte wähle eine Datenbank, die Zettel angelegt hat.";
const OCCUPIED: &str =
    "An diesem Ort liegt schon eine Datei. Bitte wähle einen Dateinamen, unter dem noch nichts liegt.";
const NEW_DATABASE_TITLE: &str = "Speicherort der Datenbank wählen";
const EXISTING_DATABASE_TITLE: &str = "Vorhandene Datenbank wählen";
const DATABASE_FILTER: &str = "SQLite-Datenbank";
const OPEN_TENANT: &str =
    "Den geöffneten Mandanten kannst du nicht entfernen. Wechsle zuerst zu einem anderen Mandanten.";
const NEXT_TENANT: &str = "Diesen Mandanten öffnet Zettel beim nächsten Start. Wechsle zuerst zu einem anderen Mandanten.";

/// Lädt die Konfiguration, wendet `change` an und speichert sie nur bei Erfolg.
fn update_config<T>(
    app: &AppHandle,
    change: impl FnOnce(&mut TenantConfig) -> Result<T, String>,
) -> Result<T, String> {
    update_config_in(&app_data_dir(app)?, change)
}

fn update_config_in<T>(
    dir: &Path,
    change: impl FnOnce(&mut TenantConfig) -> Result<T, String>,
) -> Result<T, String> {
    let mut cfg = load_config(dir)?;
    let result = change(&mut cfg)?;
    write_config(dir, &cfg)?;
    Ok(result)
}

/// The documents folder of the data set this run opened.
pub fn documents_root_of_run(app: &AppHandle) -> Result<PathBuf, String> {
    data_set::of_run(app)?.documents_root()
}

/// Single source for where the frontend writes PDFs, matching what backups
/// collect: the folder of the data set this run opened.
#[tauri::command]
pub async fn get_documents_root(app: AppHandle) -> Result<String, String> {
    Ok(documents_root_of_run(&app)?.to_string_lossy().into_owned())
}

/// The URL of the database this run opened; the webview keeps what it remembers per data set under it.
#[tauri::command]
pub async fn get_active_db_url(app: AppHandle) -> Result<String, String> {
    Ok(data_set::of_run(&app)?.url())
}

#[derive(Serialize)]
pub struct TenantEntry {
    id: String,
    label: String,
    path: String,
    current: bool,
}

/// The tenants, the one this run opened marked as current.
#[tauri::command]
pub async fn list_tenants(app: AppHandle) -> Result<Vec<TenantEntry>, String> {
    let cfg = load_config_or_default(&app_data_dir(&app)?);
    Ok(tenant_entries(
        cfg,
        data_set::of_run(&app)?.active.tenant_id(),
    ))
}

fn tenant_entries(cfg: TenantConfig, active: &str) -> Vec<TenantEntry> {
    let default_entry = TenantEntry {
        id: DEFAULT_ID.to_string(),
        label: DEFAULT_LABEL.to_string(),
        path: String::new(),
        current: active == DEFAULT_ID,
    };
    let custom_entries = cfg.tenants.into_iter().map(|t| TenantEntry {
        current: active == t.id,
        id: t.id,
        label: t.label,
        path: t.path,
    });
    std::iter::once(default_entry)
        .chain(custom_entries)
        .collect()
}

/// What the user chooses a tenant's database as: a new file in the save dialog (for a new tenant, or
/// the place "Datenbank verschieben" copies the open database to) or an existing database.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DatabaseChoice {
    New,
    Existing,
}

/// The databases the user chose in `choose_tenant_database`, by the path the dialog gave, each choice
/// once and for as long as a save target (`SaveTargets`). Apart from the files picked to read and the
/// places chosen for an export: neither ever becomes a tenant's database, which every start migrates.
#[derive(Default)]
pub struct TenantDatabases {
    new: SaveTargets,
    existing: SaveTargets,
}

impl TenantDatabases {
    fn register(&self, choice: DatabaseChoice, path: PathBuf) {
        match choice {
            DatabaseChoice::New => self.new.register(path),
            DatabaseChoice::Existing => self.existing.register(path),
        }
    }

    /// What the user chose `path` as, using the choice up.
    fn take(&self, path: &Path) -> Option<DatabaseChoice> {
        if self.new.take(path) {
            Some(DatabaseChoice::New)
        } else if self.existing.take(path) {
            Some(DatabaseChoice::Existing)
        } else {
            None
        }
    }

    /// Whether the user chose `path` as a new database, without using the choice up: the one place
    /// besides a backup's snapshot that SQL of the webview may copy the open database to (`local_db.rs`).
    pub(crate) fn holds_new(&self, path: &Path) -> bool {
        self.new.holds(path)
    }

    /// Forgets every choice; a pairing or unpairing changes what the webview shows.
    pub(crate) fn forget(&self) {
        self.new.forget();
        self.existing.forget();
    }
}

/// Opens the save dialog (`new`, with `file_name` suggested) or the file dialog (`existing`) for a
/// tenant's database and keeps what the user chose for `add_tenant` or `relocate_active_tenant`;
/// `None` when the dialog is closed. Title and filter are Rust's. Refused right away: a share or device
/// path, a new place where a file lies already, an existing file that is no database of Zettel's.
#[tauri::command]
pub async fn choose_tenant_database(
    window: WebviewWindow,
    databases: State<'_, TenantDatabases>,
    choice: DatabaseChoice,
    file_name: Option<String>,
) -> Result<Option<String>, String> {
    let dialog = window.dialog().file().set_parent(&window);
    let chosen = match choice {
        DatabaseChoice::New => {
            let mut dialog = dialog
                .set_title(NEW_DATABASE_TITLE)
                .add_filter(DATABASE_FILTER, &["db"]);
            if let Some(name) = file_name
                .as_deref()
                .and_then(|name| Path::new(name).file_name())
            {
                dialog = dialog.set_file_name(name.to_string_lossy());
            }
            tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file()).await
        }
        DatabaseChoice::Existing => {
            let dialog = dialog
                .set_title(EXISTING_DATABASE_TITLE)
                .add_filter(DATABASE_FILTER, &["db", "sqlite"]);
            tauri::async_runtime::spawn_blocking(move || dialog.blocking_pick_file()).await
        }
    }
    .map_err(|e| e.to_string())?;
    let Some(file) = chosen else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    admissible(choice, &path)?;
    let text = path.to_string_lossy().into_owned();
    databases.register(choice, path);
    Ok(Some(text))
}

/// Whether the dialog's choice can become a tenant's database, checked before it is kept.
fn admissible(choice: DatabaseChoice, path: &Path) -> Result<(), String> {
    plain_place(path)?;
    match choice {
        DatabaseChoice::New if holds_nothing(path) => Ok(()),
        DatabaseChoice::New => Err(OCCUPIED.to_owned()),
        DatabaseChoice::Existing => zettel_database(path),
    }
}

/// Where a tenant's database may lie: an absolute path without `.` or `..` (it is compared and stored
/// as text), and never a share or device path: the app opens the database at every start, and Windows
/// answers a share with the user's NTLM credentials.
fn plain_place(path: &Path) -> Result<(), String> {
    if reaches_beyond(path) {
        return Err(SHARED_DATABASE.to_owned());
    }
    let dotted = path
        .to_string_lossy()
        .split(is_separator)
        .any(|part| part == "." || part == "..");
    if path.is_absolute() && !dotted {
        Ok(())
    } else {
        Err(NOT_PLAIN.to_owned())
    }
}

/// Read without writing: a file of another kind or another program's SQLite would be migrated at the next start.
fn zettel_database(path: &Path) -> Result<(), String> {
    match is_zettel_database(path) {
        Ok(true) => Ok(()),
        Ok(false) => Err(NOT_A_DATABASE.to_owned()),
        Err(e) => Err(format!("Die Datenbank ist nicht lesbar: {e}")),
    }
}

#[tauri::command]
pub async fn add_tenant(
    app: AppHandle,
    databases: State<'_, TenantDatabases>,
    label: String,
    path: String,
) -> Result<String, String> {
    chosen_database(&databases, &path)?;
    update_config(&app, |cfg| add(cfg, &label, &path))
}

/// A tenant's database is one the user chose in `choose_tenant_database`, that choice once: a new
/// place that is still empty (the database is made at the next start) or a database of Zettel's.
fn chosen_database(databases: &TenantDatabases, path: &str) -> Result<(), String> {
    let path = Path::new(path);
    plain_place(path)?;
    match databases.take(path) {
        None => Err(NOT_CHOSEN.to_owned()),
        Some(DatabaseChoice::New) if holds_nothing(path) => Ok(()),
        Some(_) => zettel_database(path),
    }
}

/// The place the user chose as a new database, that choice once, holding the copy of the open database
/// `VACUUM INTO` wrote there.
fn chosen_new_database(databases: &TenantDatabases, path: &str) -> Result<(), String> {
    let path = Path::new(path);
    plain_place(path)?;
    if !databases.new.take(path) {
        return Err(NOT_CHOSEN.to_owned());
    }
    zettel_database(path)
}

/// Stores `path` as the dialog gave it, so the start opens exactly the file the user chose.
fn add(cfg: &mut TenantConfig, label: &str, path: &str) -> Result<String, String> {
    let label = label.trim();
    if label.is_empty() {
        return Err("Bezeichnung darf nicht leer sein.".into());
    }
    if path.trim().is_empty() {
        return Err("Kein Datenbank-Pfad gewählt.".into());
    }
    if cfg.tenants.iter().any(|t| t.path == path) {
        return Err("Für diesen Pfad existiert bereits ein Tenant.".into());
    }
    Ok(cfg.push_tenant(label.to_string(), path.to_string()))
}

#[tauri::command]
pub async fn set_active_tenant(app: AppHandle, id: String) -> Result<(), String> {
    update_config(&app, |cfg| set_active(cfg, id))
}

fn set_active(cfg: &mut TenantConfig, id: String) -> Result<(), String> {
    if id == DEFAULT_ID {
        cfg.active = None;
    } else if cfg.tenants.iter().any(|t| t.id == id) {
        cfg.active = Some(id);
    } else {
        return Err("Unbekannter Tenant.".into());
    }
    Ok(())
}

/// Repoint the tenant this run opened to a new DB path and make it the active one.
/// The frontend has already written a consistent copy there via `VACUUM INTO`;
/// this only updates the config. For the built-in default it creates a tenant for
/// the moved DB (the original local `zettel.db` stays as a backup).
#[tauri::command]
pub async fn relocate_active_tenant(
    app: AppHandle,
    databases: State<'_, TenantDatabases>,
    path: String,
    label: String,
) -> Result<(), String> {
    chosen_new_database(&databases, &path)?;
    let run = &data_set::of_run(&app)?.active;
    let Some(id) = relocate_in(&app_data_dir(&app)?, run, &path, &label)? else {
        return Ok(());
    };
    // The default data set moved under a new id: its kept ERiC sends go with it.
    let handed_on = crate::eric::pending_dir(&app).and_then(|dir| {
        pending::move_data_set(
            &dir,
            &pending::tenant_data_set(DEFAULT_ID),
            &pending::tenant_data_set(&id),
        )
    });
    if let Err(e) = handed_on {
        eprintln!("[tenants] the kept ERiC sends stay with the old default data set: {e}");
    }
    Ok(())
}

/// The copy itself (`VACUUM INTO`) only checks that the place was chosen as a new database; the command
/// uses the choice up (`chosen_new_database`) before it points the tenant there.
/// `run`: the data set this run opened, whose database was copied, whatever the next start would open.
fn relocate_in(
    data_dir: &Path,
    run: &ActiveDataSet,
    path: &str,
    label: &str,
) -> Result<Option<String>, String> {
    ensure_sandbox_inactive(run)?;
    update_config_in(data_dir, |cfg| relocate(cfg, run.tenant_id(), path, label))
}

/// In the sandbox the open DB is the sandbox DB, so "moving the active DB"
/// would turn sandbox data into the real tenant.
fn ensure_sandbox_inactive(run: &ActiveDataSet) -> Result<(), String> {
    if run.sandbox {
        return Err(
            "Im Sandbox-Modus kann die Datenbank nicht verschoben werden. Bitte zuerst die Sandbox verlassen."
                .into(),
        );
    }
    Ok(())
}

/// Moves the data set `moved` (a tenant id) and makes it the active one; returns the new id when it
/// was the default one, which gets an entry of its own.
fn relocate(
    cfg: &mut TenantConfig,
    moved: &str,
    path: &str,
    label: &str,
) -> Result<Option<String>, String> {
    if path.trim().is_empty() {
        return Err("Kein Zielpfad.".into());
    }
    let label = label.trim();

    if moved != DEFAULT_ID {
        let tenant = cfg
            .tenants
            .iter_mut()
            .find(|t| t.id == moved)
            .ok_or_else(|| "Aktiver Tenant nicht gefunden.".to_string())?;
        tenant.path = path.to_string();
        if !label.is_empty() {
            tenant.label = label.to_string();
        }
        cfg.active = Some(moved.to_owned());
        return Ok(None);
    }
    let label = if label.is_empty() {
        RELOCATED_DEFAULT_LABEL
    } else {
        label
    };
    let id = cfg.push_tenant(label.to_string(), path.to_string());
    cfg.active = Some(id.clone());
    Ok(Some(id))
}

#[tauri::command]
pub async fn remove_tenant(app: AppHandle, id: String) -> Result<(), String> {
    let open = data_set::of_run(&app)?.active.tenant_id().to_owned();
    update_config(&app, |cfg| remove(cfg, &id, &open))
}

/// Neither the tenant this run opened (`open`) nor the one the next start opens: removing it would part
/// the open database from the documents folder, which belongs to the tenant by its id.
fn remove(cfg: &mut TenantConfig, id: &str, open: &str) -> Result<(), String> {
    if id == DEFAULT_ID {
        return Err("Standard-Tenant kann nicht entfernt werden.".into());
    }
    if id == open {
        return Err(OPEN_TENANT.to_owned());
    }
    if cfg.active.as_deref() == Some(id) {
        return Err(NEXT_TENANT.to_owned());
    }
    cfg.tenants.retain(|t| t.id != id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::picked_files::PickedFiles;
    use crate::sandbox;
    use crate::testutil::TempDir;
    use std::fs;

    fn config_with_active_custom_tenant() -> TenantConfig {
        let mut cfg = TenantConfig::default();
        let id = add(&mut cfg, "Cloud", "D:/cloud/zettel.db").unwrap();
        cfg.active = Some(id);
        cfg
    }

    #[test]
    fn add_rejects_blank_input_and_duplicate_paths() {
        let mut cfg = TenantConfig::default();
        assert!(add(&mut cfg, " ", "D:/a.db").is_err());
        assert!(add(&mut cfg, "A", " ").is_err());
        add(&mut cfg, "A", "D:/a.db").unwrap();
        assert!(add(&mut cfg, "B", "D:/a.db").is_err());
    }

    #[test]
    fn add_stores_the_path_exactly_as_the_dialog_gave_it() {
        let mut cfg = TenantConfig::default();
        add(&mut cfg, " A ", "D:/Daten/a.db").unwrap();
        assert_eq!(
            (cfg.tenants[0].label.as_str(), cfg.tenants[0].path.as_str()),
            ("A", "D:/Daten/a.db")
        );
    }

    #[test]
    fn set_active_switches_between_default_and_known_tenants() {
        let mut cfg = TenantConfig::default();
        let id = add(&mut cfg, "A", "D:/a.db").unwrap();
        set_active(&mut cfg, id.clone()).unwrap();
        assert_eq!(cfg.active.as_deref(), Some(id.as_str()));
        set_active(&mut cfg, DEFAULT_ID.into()).unwrap();
        assert_eq!(cfg.active, None);
        assert!(set_active(&mut cfg, "missing".into()).is_err());
    }

    fn run(sandbox: bool, tenant: Option<&zettel_core::tenants::Tenant>) -> ActiveDataSet {
        ActiveDataSet {
            sandbox,
            tenant: tenant.cloned(),
        }
    }

    #[test]
    fn relocating_is_refused_while_this_run_works_on_the_sandbox() {
        let dir = TempDir::new("tenants-relocate-sandbox");
        assert!(ensure_sandbox_inactive(&run(false, None)).is_ok());
        let err = ensure_sandbox_inactive(&run(true, None)).unwrap_err();
        assert!(err.contains("Sandbox"), "{err}");

        // The sandbox chosen for the next start does not count: this run copied its real database.
        fs::write(dir.path().join(sandbox::FLAG_FILE), b"1").unwrap();
        assert!(relocate_in(dir.path(), &run(false, None), "D:/neu.db", "")
            .unwrap()
            .is_some());
    }

    fn text(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    /// A database as Zettel leaves it: migrated, closed.
    fn zettel_database_at(path: &Path) -> String {
        zettel_core::migrations::migrate(path).unwrap();
        text(path)
    }

    #[test]
    fn relocating_needs_the_place_chosen_as_a_new_database_and_uses_it_up() {
        let dir = TempDir::new("tenants-relocate-chosen");
        fs::create_dir(dir.path().join("Cloud")).unwrap();
        let target = dir.path().join("Cloud").join("zettel.db");
        let databases = TenantDatabases::default();
        databases.register(DatabaseChoice::New, target.clone());
        // What `VACUUM INTO` leaves there: a copy of the open database.
        let path = zettel_database_at(&target);

        assert_eq!(chosen_new_database(&databases, &path), Ok(()));
        assert!(relocate_in(dir.path(), &run(false, None), &path, "Cloud")
            .unwrap()
            .is_some());
        assert_eq!(load_config_or_default(dir.path()).tenants[0].path, path);

        assert_eq!(
            chosen_new_database(&databases, &path),
            Err(NOT_CHOSEN.to_owned())
        );
    }

    #[test]
    fn relocating_takes_no_existing_database_save_target_or_pick() {
        let dir = TempDir::new("tenants-relocate-other-choices");
        let path = zettel_database_at(&dir.path().join("vorhanden.db"));
        let databases = TenantDatabases::default();
        databases.register(DatabaseChoice::Existing, PathBuf::from(&path));
        let targets = SaveTargets::default();
        targets.register(PathBuf::from(&path));

        assert_eq!(
            chosen_new_database(&databases, &path),
            Err(NOT_CHOSEN.to_owned())
        );
    }

    #[test]
    fn a_new_database_chosen_in_the_dialog_is_taken_once() {
        let dir = TempDir::new("tenants-add-new");
        let new = dir.path().join("neu.db");
        let databases = TenantDatabases::default();
        assert_eq!(admissible(DatabaseChoice::New, &new), Ok(()));
        databases.register(DatabaseChoice::New, new.clone());

        assert_eq!(chosen_database(&databases, &text(&new)), Ok(()));
        assert_eq!(
            chosen_database(&databases, &text(&new)),
            Err(NOT_CHOSEN.to_owned())
        );
    }

    #[test]
    fn an_existing_database_of_zettels_chosen_in_the_dialog_is_taken() {
        let dir = TempDir::new("tenants-add-existing");
        let existing = dir.path().join("vorhanden.db");
        let path = zettel_database_at(&existing);
        let databases = TenantDatabases::default();
        assert_eq!(admissible(DatabaseChoice::Existing, &existing), Ok(()));
        databases.register(DatabaseChoice::Existing, existing);

        assert_eq!(chosen_database(&databases, &path), Ok(()));
    }

    #[test]
    fn a_picked_receipt_or_an_export_target_is_no_tenant_database() {
        let dir = TempDir::new("tenants-add-other-choices");
        let receipt = dir.path().join("beleg.pdf");
        fs::write(&receipt, b"%PDF-1.7").unwrap();
        let export = dir.path().join("EUER_2026.csv");
        let picked = PickedFiles::default();
        picked.register(std::slice::from_ref(&receipt));
        let targets = SaveTargets::default();
        targets.register(export.clone());
        let databases = TenantDatabases::default();

        assert!(picked.holds(&receipt), "control: the receipt is readable");
        assert_eq!(
            chosen_database(&databases, &text(&receipt)),
            Err(NOT_CHOSEN.to_owned())
        );
        assert_eq!(
            chosen_database(&databases, &text(&export)),
            Err(NOT_CHOSEN.to_owned())
        );
    }

    #[test]
    fn another_programs_sqlite_or_a_file_of_another_kind_is_refused() {
        let dir = TempDir::new("tenants-add-foreign");
        let foreign = dir.path().join("fremd.db");
        rusqlite::Connection::open(&foreign)
            .unwrap()
            .execute_batch("CREATE TABLE notes (text TEXT);")
            .unwrap();
        let receipt = dir.path().join("beleg.db");
        fs::write(&receipt, b"%PDF-1.7").unwrap();

        for file in [&foreign, &receipt] {
            assert_eq!(
                admissible(DatabaseChoice::Existing, file),
                Err(NOT_A_DATABASE.to_owned())
            );
            // Kept by a dialog of an older version or replaced after the choice: refused when it is taken.
            let databases = TenantDatabases::default();
            databases.register(DatabaseChoice::Existing, file.clone());
            assert_eq!(
                chosen_database(&databases, &text(file)),
                Err(NOT_A_DATABASE.to_owned())
            );
        }
    }

    #[test]
    fn a_new_place_where_a_file_lies_is_refused_and_one_filled_later_must_be_zettels() {
        let dir = TempDir::new("tenants-add-occupied");
        let occupied = dir.path().join("belegt.db");
        fs::write(&occupied, b"%PDF-1.7").unwrap();

        assert_eq!(
            admissible(DatabaseChoice::New, &occupied),
            Err(OCCUPIED.to_owned())
        );
        let databases = TenantDatabases::default();
        databases.register(DatabaseChoice::New, occupied.clone());
        assert_eq!(
            chosen_database(&databases, &text(&occupied)),
            Err(NOT_A_DATABASE.to_owned())
        );
    }

    #[test]
    fn a_relative_or_dotted_path_is_refused_before_the_choice_is_looked_up() {
        let dir = TempDir::new("tenants-add-plain");
        fs::create_dir(dir.path().join("x")).unwrap();
        let dotted = dir.path().join("x").join("..").join("neu.db");
        let databases = TenantDatabases::default();
        for path in [PathBuf::from("neu.db"), PathBuf::from("./neu.db"), dotted] {
            databases.register(DatabaseChoice::New, path.clone());
            assert_eq!(
                chosen_database(&databases, &text(&path)),
                Err(NOT_PLAIN.to_owned()),
                "{}",
                path.display()
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_tenant_database_on_a_share_or_behind_a_device_path_is_refused_even_when_chosen() {
        let databases = TenantDatabases::default();
        for path in [
            r"\\server\share\zettel.db",
            "//server/share/zettel.db",
            r"\\?\C:\zettel.db",
            r"\??\C:\zettel.db",
        ] {
            assert_eq!(
                admissible(DatabaseChoice::New, Path::new(path)),
                Err(SHARED_DATABASE.to_owned()),
                "{path}"
            );
            databases.register(DatabaseChoice::New, PathBuf::from(path));
            assert_eq!(
                chosen_database(&databases, path),
                Err(SHARED_DATABASE.to_owned()),
                "{path}"
            );
            databases.register(DatabaseChoice::New, PathBuf::from(path));
            assert_eq!(
                chosen_new_database(&databases, path),
                Err(SHARED_DATABASE.to_owned()),
                "relocate to {path}"
            );
        }
    }

    #[test]
    fn relocate_from_default_creates_and_activates_a_tenant() {
        let mut cfg = TenantConfig::default();
        let moved = relocate(&mut cfg, DEFAULT_ID, "D:/moved.db", " ").unwrap();
        let tenant = &cfg.tenants[0];
        assert_eq!(tenant.label, RELOCATED_DEFAULT_LABEL);
        assert_eq!(cfg.active.as_deref(), Some(tenant.id.as_str()));
        assert_eq!(moved.as_deref(), Some(tenant.id.as_str()));
    }

    #[test]
    fn relocate_repoints_the_active_tenant_and_keeps_label_when_blank() {
        let mut cfg = config_with_active_custom_tenant();
        let id = cfg.tenants[0].id.clone();
        assert_eq!(relocate(&mut cfg, &id, "E:/new.db", ""), Ok(None));
        assert_eq!(cfg.tenants.len(), 1);
        assert_eq!(cfg.tenants[0].path, "E:/new.db");
        assert_eq!(cfg.tenants[0].label, "Cloud");
    }

    /// Tenants with ids of their own (`push_tenant` takes the time in milliseconds).
    fn config_with(ids: &[&str], active: &str) -> TenantConfig {
        TenantConfig {
            active: Some(active.to_owned()),
            tenants: ids
                .iter()
                .map(|id| zettel_core::tenants::Tenant {
                    id: (*id).to_owned(),
                    label: format!("Mandant {id}"),
                    path: format!("D:/{id}.db"),
                })
                .collect(),
        }
    }

    #[test]
    fn relocate_moves_the_tenant_of_this_run_even_when_another_was_chosen_for_the_next_start() {
        let mut cfg = config_with(&["offen", "andere"], "andere");

        assert_eq!(relocate(&mut cfg, "offen", "E:/new.db", ""), Ok(None));

        assert_eq!(cfg.tenants[0].path, "E:/new.db");
        assert_eq!(cfg.tenants[1].path, "D:/andere.db");
        assert_eq!(cfg.active.as_deref(), Some("offen"));
    }

    #[test]
    fn the_open_tenant_and_the_one_of_the_next_start_cannot_be_removed() {
        let mut cfg = config_with(&["aktiv", "offen", "andere"], "aktiv");

        assert_eq!(
            remove(&mut cfg, "offen", "offen"),
            Err(OPEN_TENANT.to_owned())
        );
        assert_eq!(
            remove(&mut cfg, "aktiv", "offen"),
            Err(NEXT_TENANT.to_owned())
        );
        assert!(remove(&mut cfg, DEFAULT_ID, "offen").is_err());
        assert_eq!(cfg.tenants.len(), 3);

        remove(&mut cfg, "andere", "offen").unwrap();
        assert_eq!(cfg.tenants.len(), 2);
        assert_eq!(cfg.active.as_deref(), Some("aktiv"));
    }

    #[test]
    fn entries_mark_the_tenant_this_run_opened() {
        let cfg = config_with_active_custom_tenant();
        let open = cfg.tenants[0].id.clone();

        let entries = tenant_entries(cfg.clone(), &open);
        assert_eq!(entries[0].id, DEFAULT_ID);
        assert!(!entries[0].current);
        assert!(entries[1].current);

        // Chosen for the next start, not opened yet: the default stays current.
        let entries = tenant_entries(cfg, DEFAULT_ID);
        assert!(entries[0].current);
        assert!(!entries[1].current);
    }
}
