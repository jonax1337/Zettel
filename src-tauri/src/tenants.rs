//! Mehr-Mandanten-fähige DB-Auswahl ("Tenants").
//!
//! Erweitert den Sandbox-Mechanismus: statt nur zwischen `zettel.db` und
//! `zettel-sandbox.db` zu schalten, kann der aktive Tenant auf eine beliebige
//! `.db`-Datei zeigen (z. B. in OneDrive für Geräte-Unabhängigkeit).
//!
//! Die Datenbank des aktiven Tenants öffnet und migriert Rust für den Webview
//! (`local_db.rs`, über `resolve_active_url`); ein Wechsel gilt nach dem
//! Neustart. Sandbox hat Vorrang vor dem aktiven Tenant.
//!
//! Die Auflösung (aktive DB, Dokumente-Ordner) liegt in `zettel_core::tenants`;
//! hier stehen die Commands und die Verwaltung der Tenants.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, State};
pub use zettel_core::tenants::active_documents_root;
use zettel_core::tenants::{
    load_config, load_config_or_default, resolve_active_url, sandbox_active, write_config,
    TenantConfig, DEFAULT_ID,
};

use crate::eric::pending;
use crate::local_reads::{allow_resolve, allow_write, reaches_beyond, NOT_CHOSEN};
use crate::paths::{app_data_dir, documents_dir};
use crate::picked_files::{PickedFiles, SaveTargets};

const DEFAULT_LABEL: &str = "Standard";
const RELOCATED_DEFAULT_LABEL: &str = "Cloud-DB";

pub(crate) const SHARED_DATABASE: &str = "Eine Datenbank auf einer Netzwerkfreigabe oder hinter einem Gerätepfad nimmt Zettel nicht als Mandant. Bitte wähle sie über einen Laufwerksbuchstaben.";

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

pub fn active_documents_root_for(app: &AppHandle) -> Result<PathBuf, String> {
    let documents = documents_dir().ok_or("Kein Dokumente-Ordner ermittelbar.")?;
    Ok(active_documents_root(&app_data_dir(app)?, &documents))
}

/// Single source for where the frontend writes PDFs, matching what backups
/// collect.
#[tauri::command]
pub async fn get_documents_root(app: AppHandle) -> Result<String, String> {
    Ok(active_documents_root_for(&app)?
        .to_string_lossy()
        .into_owned())
}

#[tauri::command]
pub async fn get_active_db_url(app: AppHandle) -> Result<String, String> {
    Ok(resolve_active_url(&app_data_dir(&app)?))
}

#[derive(Serialize)]
pub struct TenantEntry {
    id: String,
    label: String,
    path: String,
    current: bool,
}

#[tauri::command]
pub async fn list_tenants(app: AppHandle) -> Result<Vec<TenantEntry>, String> {
    let cfg = load_config_or_default(&app_data_dir(&app)?);
    Ok(tenant_entries(cfg))
}

fn tenant_entries(cfg: TenantConfig) -> Vec<TenantEntry> {
    let active = cfg.active.unwrap_or_else(|| DEFAULT_ID.to_string());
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

#[tauri::command]
pub async fn add_tenant(
    app: AppHandle,
    targets: State<'_, SaveTargets>,
    picked: State<'_, PickedFiles>,
    label: String,
    path: String,
) -> Result<String, String> {
    chosen_database(&targets, &picked, &path)?;
    update_config(&app, |cfg| add(cfg, &label, &path))
}

/// A tenant's database is one the user chose here: a new file in Rust's save dialog (that choice
/// once) or an existing one in Rust's file dialog. Never a share or device path, even a chosen one:
/// the app opens the database at every start, and Windows answers a share with the user's NTLM
/// credentials.
fn chosen_database(targets: &SaveTargets, picked: &PickedFiles, path: &str) -> Result<(), String> {
    let path = Path::new(path);
    if reaches_beyond(path) {
        return Err(SHARED_DATABASE.to_owned());
    }
    if picked.holds(path) || targets.take(path) {
        Ok(())
    } else {
        Err(NOT_CHOSEN.to_owned())
    }
}

fn add(cfg: &mut TenantConfig, label: &str, path: &str) -> Result<String, String> {
    let label = label.trim();
    let path = path.trim();
    if label.is_empty() {
        return Err("Bezeichnung darf nicht leer sein.".into());
    }
    if path.is_empty() {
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

/// Repoint the **active** tenant to a new DB path. The frontend has already
/// written a consistent copy there via `VACUUM INTO`; this only updates the
/// config. For the built-in default it creates a tenant for the moved DB and
/// activates it (the original local `zettel.db` stays as a backup).
#[tauri::command]
pub async fn relocate_active_tenant(
    app: AppHandle,
    targets: State<'_, SaveTargets>,
    path: String,
    label: String,
) -> Result<(), String> {
    allow_resolve(&app, &[&path]).await?;
    let Some(id) = relocate_in(&app_data_dir(&app)?, &targets, &path, &label)? else {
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

/// Only to the place the user chose in Rust's save dialog for the copy, and that choice once: the copy
/// itself (`VACUUM INTO`) only checks that the place was chosen, here it is used up.
fn relocate_in(
    data_dir: &Path,
    targets: &SaveTargets,
    path: &str,
    label: &str,
) -> Result<Option<String>, String> {
    ensure_sandbox_inactive(data_dir)?;
    allow_write(targets, path)?;
    update_config_in(data_dir, |cfg| relocate(cfg, path, label))
}

/// In the sandbox the open DB is the sandbox DB, so "moving the active DB"
/// would turn sandbox data into the real tenant.
fn ensure_sandbox_inactive(data_dir: &Path) -> Result<(), String> {
    if sandbox_active(data_dir) {
        return Err(
            "Im Sandbox-Modus kann die Datenbank nicht verschoben werden. Bitte zuerst die Sandbox verlassen."
                .into(),
        );
    }
    Ok(())
}

/// Moves the active data set; returns the new id when it was the default one, which gets an entry of its own.
fn relocate(cfg: &mut TenantConfig, path: &str, label: &str) -> Result<Option<String>, String> {
    let path = path.trim();
    if path.is_empty() {
        return Err("Kein Zielpfad.".into());
    }
    let label = label.trim();

    match cfg.active.clone().filter(|id| id != DEFAULT_ID) {
        Some(active) => {
            let tenant = cfg
                .tenants
                .iter_mut()
                .find(|t| t.id == active)
                .ok_or_else(|| "Aktiver Tenant nicht gefunden.".to_string())?;
            tenant.path = path.to_string();
            if !label.is_empty() {
                tenant.label = label.to_string();
            }
            Ok(None)
        }
        None => {
            let label = if label.is_empty() {
                RELOCATED_DEFAULT_LABEL
            } else {
                label
            };
            let id = cfg.push_tenant(label.to_string(), path.to_string());
            cfg.active = Some(id.clone());
            Ok(Some(id))
        }
    }
}

#[tauri::command]
pub async fn remove_tenant(app: AppHandle, id: String) -> Result<(), String> {
    update_config(&app, |cfg| remove(cfg, &id))
}

fn remove(cfg: &mut TenantConfig, id: &str) -> Result<(), String> {
    if id == DEFAULT_ID {
        return Err("Standard-Tenant kann nicht entfernt werden.".into());
    }
    cfg.tenants.retain(|t| t.id != id);
    if cfg.active.as_deref() == Some(id) {
        cfg.active = None;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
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
        assert!(add(&mut cfg, "B", " D:/a.db ").is_err());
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

    #[test]
    fn relocating_is_refused_while_the_sandbox_is_active() {
        let dir = TempDir::new("tenants-relocate-sandbox");
        assert!(ensure_sandbox_inactive(dir.path()).is_ok());
        fs::write(dir.path().join(sandbox::FLAG_FILE), b"1").unwrap();
        let err = ensure_sandbox_inactive(dir.path()).unwrap_err();
        assert!(err.contains("Sandbox"), "{err}");
    }

    #[test]
    fn relocating_needs_the_place_chosen_in_rusts_save_dialog_and_uses_it_up() {
        let dir = TempDir::new("tenants-relocate-chosen");
        let target = dir.path().join("Cloud").join("zettel.db");
        let path = target.to_string_lossy().into_owned();
        let targets = SaveTargets::default();

        assert_eq!(
            relocate_in(dir.path(), &targets, &path, "Cloud"),
            Err(NOT_CHOSEN.to_owned())
        );
        assert!(load_config_or_default(dir.path()).tenants.is_empty());

        targets.register(target.clone());
        assert!(relocate_in(dir.path(), &targets, &path, "Cloud")
            .unwrap()
            .is_some());
        assert_eq!(load_config_or_default(dir.path()).tenants[0].path, path);

        assert_eq!(
            relocate_in(dir.path(), &targets, &path, "Cloud"),
            Err(NOT_CHOSEN.to_owned())
        );
    }

    #[test]
    fn a_tenant_database_is_one_the_user_chose_in_rusts_dialogs() {
        let dir = TempDir::new("tenants-add-chosen");
        let existing = dir.path().join("vorhanden.db");
        fs::write(&existing, b"").unwrap();
        let new = dir.path().join("neu.db");
        let (existing_text, new_text) = (
            existing.to_string_lossy().into_owned(),
            new.to_string_lossy().into_owned(),
        );
        let targets = SaveTargets::default();
        let picked = PickedFiles::default();
        let chosen = |path: &str| chosen_database(&targets, &picked, path);

        assert_eq!(chosen(&existing_text), Err(NOT_CHOSEN.to_owned()));
        assert_eq!(chosen(&new_text), Err(NOT_CHOSEN.to_owned()));

        picked.register(std::slice::from_ref(&existing));
        targets.register(new.clone());
        assert_eq!(chosen(&existing_text), Ok(()));
        assert_eq!(chosen(&new_text), Ok(()));
        assert_eq!(chosen(&new_text), Err(NOT_CHOSEN.to_owned()));
    }

    #[cfg(windows)]
    #[test]
    fn a_tenant_database_on_a_share_or_behind_a_device_path_is_refused_even_when_chosen() {
        let targets = SaveTargets::default();
        let picked = PickedFiles::default();
        for path in [
            r"\\server\share\zettel.db",
            "//server/share/zettel.db",
            r"\\?\C:\zettel.db",
            r"\??\C:\zettel.db",
        ] {
            targets.register(PathBuf::from(path));
            assert_eq!(
                chosen_database(&targets, &picked, path),
                Err(SHARED_DATABASE.to_owned()),
                "{path}"
            );
        }
    }

    #[test]
    fn relocate_from_default_creates_and_activates_a_tenant() {
        let mut cfg = TenantConfig::default();
        let moved = relocate(&mut cfg, "D:/moved.db", " ").unwrap();
        let tenant = &cfg.tenants[0];
        assert_eq!(tenant.label, RELOCATED_DEFAULT_LABEL);
        assert_eq!(cfg.active.as_deref(), Some(tenant.id.as_str()));
        assert_eq!(moved.as_deref(), Some(tenant.id.as_str()));
    }

    #[test]
    fn relocate_repoints_the_active_tenant_and_keeps_label_when_blank() {
        let mut cfg = config_with_active_custom_tenant();
        assert_eq!(relocate(&mut cfg, "E:/new.db", ""), Ok(None));
        assert_eq!(cfg.tenants.len(), 1);
        assert_eq!(cfg.tenants[0].path, "E:/new.db");
        assert_eq!(cfg.tenants[0].label, "Cloud");
    }

    #[test]
    fn removing_the_active_tenant_falls_back_to_default() {
        let mut cfg = config_with_active_custom_tenant();
        let id = cfg.tenants[0].id.clone();
        remove(&mut cfg, &id).unwrap();
        assert!(cfg.tenants.is_empty());
        assert_eq!(cfg.active, None);
        assert!(remove(&mut cfg, DEFAULT_ID).is_err());
    }

    #[test]
    fn entries_list_default_first_and_mark_the_active_one() {
        let cfg = config_with_active_custom_tenant();
        let entries = tenant_entries(cfg);
        assert_eq!(entries[0].id, DEFAULT_ID);
        assert!(!entries[0].current);
        assert!(entries[1].current);
    }
}
