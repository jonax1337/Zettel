//! Which database and documents folder are active ("Tenants"): the default
//! `zettel.db`, the sandbox (`sandbox.flag` in the app-data dir) or a custom
//! tenant from `tenants.json`. Sandbox takes precedence over the active tenant.
//!
//! Only reading and resolving lives here; managing tenants is the desktop
//! app's business (`src/tenants.rs`).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::files::sanitize_segment;
use crate::paths::DOCUMENTS_SUBDIR;

pub const CONFIG_FILE: &str = "tenants.json";
/// The sandbox flag in the app-data dir.
pub const SANDBOX_FLAG_FILE: &str = "sandbox.flag";
pub const DEFAULT_DB_URL: &str = "sqlite:zettel.db";
pub const SANDBOX_DB_URL: &str = "sqlite:zettel-sandbox.db";
pub const DEFAULT_ID: &str = "default";
/// Same folder as `cli/zettel.py` uses for sandbox PDFs.
pub const SANDBOX_DOCUMENTS_SUBDIR: &str = "Zettel-Sandbox";
/// The folder below the default documents root that holds the documents of the other tenants.
pub const TENANT_DOCUMENTS_SUBDIR: &str = "Mandanten";

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct TenantConfig {
    #[serde(default)]
    pub active: Option<String>,
    #[serde(default)]
    pub tenants: Vec<Tenant>,
}

impl TenantConfig {
    /// The active tenant if it is a custom one with a usable DB path.
    pub fn active_custom_tenant(&self) -> Option<&Tenant> {
        let active = self.active.as_deref().filter(|id| *id != DEFAULT_ID)?;
        self.tenants
            .iter()
            .find(|t| t.id == active && !t.path.trim().is_empty())
    }

    pub fn push_tenant(&mut self, label: String, path: String) -> String {
        let id = format!("t{}", now_millis());
        self.tenants.push(Tenant {
            id: id.clone(),
            label,
            path,
        });
        id
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Tenant {
    pub id: String,
    pub label: String,
    /// Absoluter Pfad zur `.db`-Datei.
    pub path: String,
}

/// Fehlende Datei = leere Konfiguration. Eine defekte Datei ist ein Fehler,
/// damit ein Schreibvorgang nicht still alle Tenants überschreibt.
pub fn load_config(dir: &Path) -> Result<TenantConfig, String> {
    match fs::read_to_string(dir.join(CONFIG_FILE)) {
        Ok(json) => {
            serde_json::from_str(&json).map_err(|e| format!("{CONFIG_FILE} ist unlesbar: {e}"))
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(TenantConfig::default()),
        Err(e) => Err(format!("{CONFIG_FILE} nicht lesbar: {e}")),
    }
}

/// Für lesende Pfade (DB-Auswahl beim Start), die auch mit defekter
/// Konfiguration auf den Standard zurückfallen müssen.
pub fn load_config_or_default(dir: &Path) -> TenantConfig {
    load_config(dir).unwrap_or_else(|e| {
        eprintln!("[tenants] {e}; using default");
        TenantConfig::default()
    })
}

pub fn write_config(dir: &Path, cfg: &TenantConfig) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(dir.join(CONFIG_FILE), json).map_err(|e| e.to_string())
}

pub fn db_url_for_path(path: &str) -> String {
    format!("sqlite:{path}")
}

pub fn sandbox_active(data_dir: &Path) -> bool {
    data_dir.join(SANDBOX_FLAG_FILE).exists()
}

/// The active data set as the sandbox flag and `tenants.json` in the app-data dir name it, read at
/// once. Sandbox hat Vorrang vor dem aktiven Tenant: it decides database and documents while it is on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActiveDataSet {
    pub sandbox: bool,
    /// The active custom tenant with a usable DB path; `None` for the built-in default.
    pub tenant: Option<Tenant>,
}

impl ActiveDataSet {
    pub fn read(data_dir: &Path) -> Self {
        Self {
            sandbox: sandbox_active(data_dir),
            tenant: load_config_or_default(data_dir)
                .active_custom_tenant()
                .cloned(),
        }
    }

    /// The id of the active tenant (`default` for the built-in one), also while the sandbox is on.
    pub fn tenant_id(&self) -> &str {
        self.tenant.as_ref().map_or(DEFAULT_ID, |tenant| &tenant.id)
    }

    /// Aktive DB-URL inkl. Sandbox-Vorrang — Quelle der Wahrheit für `client.ts`.
    pub fn url(&self) -> String {
        match (&self.tenant, self.sandbox) {
            (_, true) => SANDBOX_DB_URL.to_string(),
            (Some(tenant), false) => db_url_for_path(&tenant.path),
            (None, false) => DEFAULT_DB_URL.to_string(),
        }
    }

    /// Folder below `documents_dir` for the DB's PDFs and backups. Every DB
    /// numbers its documents independently, so sandbox and custom tenants get
    /// folders of their own; a shared one would let them overwrite each other's
    /// PDFs (and archive them as versions of the wrong document).
    pub fn documents_root(&self, documents_dir: &Path) -> PathBuf {
        let production_root = documents_dir.join(DOCUMENTS_SUBDIR);
        match (&self.tenant, self.sandbox) {
            (_, true) => documents_dir.join(SANDBOX_DOCUMENTS_SUBDIR),
            (Some(tenant), false) => production_root
                .join(TENANT_DOCUMENTS_SUBDIR)
                .join(sanitize_segment(&tenant.id)),
            (None, false) => production_root,
        }
    }

    /// Datei, die das SQL-Plugin für die DB öffnete. Spiegelt dessen
    /// `path_mapper`: der Teil nach `sqlite:` wird an `config_dir` angehängt,
    /// ein absoluter Tenant-Pfad ersetzt ihn also.
    pub fn db_file(&self, config_dir: &Path) -> PathBuf {
        let url = self.url();
        let file = url.split_once(':').map_or(url.as_str(), |(_, file)| file);
        config_dir.join(file)
    }
}

/// See [`ActiveDataSet::url`].
pub fn resolve_active_url(dir: &Path) -> String {
    ActiveDataSet::read(dir).url()
}

/// See [`ActiveDataSet::documents_root`].
pub fn active_documents_root(data_dir: &Path, documents_dir: &Path) -> PathBuf {
    ActiveDataSet::read(data_dir).documents_root(documents_dir)
}

/// See [`ActiveDataSet::db_file`].
pub fn active_db_file(data_dir: &Path, config_dir: &Path) -> PathBuf {
    ActiveDataSet::read(data_dir).db_file(config_dir)
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    fn config_with_active_custom_tenant() -> TenantConfig {
        let mut cfg = TenantConfig::default();
        let id = cfg.push_tenant("Cloud".into(), "D:/cloud/zettel.db".into());
        cfg.active = Some(id);
        cfg
    }

    #[test]
    fn active_url_is_default_without_config() {
        let dir = TempDir::new("tenants-default");
        assert_eq!(resolve_active_url(dir.path()), DEFAULT_DB_URL);
    }

    #[test]
    fn active_url_uses_the_active_custom_tenant() {
        let dir = TempDir::new("tenants-custom");
        write_config(dir.path(), &config_with_active_custom_tenant()).unwrap();
        assert_eq!(resolve_active_url(dir.path()), "sqlite:D:/cloud/zettel.db");
    }

    #[test]
    fn sandbox_takes_precedence_over_the_active_tenant() {
        let dir = TempDir::new("tenants-sandbox");
        write_config(dir.path(), &config_with_active_custom_tenant()).unwrap();
        fs::write(dir.path().join(SANDBOX_FLAG_FILE), b"1").unwrap();
        assert_eq!(resolve_active_url(dir.path()), SANDBOX_DB_URL);
    }

    #[test]
    fn active_db_file_resolves_built_in_dbs_against_the_config_dir() {
        let (data, config) = (TempDir::new("tenants-data"), TempDir::new("tenants-config"));
        assert_eq!(
            active_db_file(data.path(), config.path()),
            config.path().join("zettel.db")
        );
        fs::write(data.path().join(SANDBOX_FLAG_FILE), b"1").unwrap();
        assert_eq!(
            active_db_file(data.path(), config.path()),
            config.path().join("zettel-sandbox.db")
        );
    }

    #[test]
    fn active_db_file_is_the_absolute_path_of_a_custom_tenant() {
        let (data, config) = (TempDir::new("tenants-data"), TempDir::new("tenants-config"));
        let tenant_db = data.path().join("cloud").join("zettel.db");
        let mut cfg = TenantConfig::default();
        let id = cfg.push_tenant("Cloud".into(), tenant_db.to_string_lossy().into_owned());
        cfg.active = Some(id);
        write_config(data.path(), &cfg).unwrap();

        assert_eq!(active_db_file(data.path(), config.path()), tenant_db);
    }

    #[test]
    fn documents_root_is_zettel_for_the_default_db() {
        let (data, documents) = (TempDir::new("docs-default"), TempDir::new("docs"));
        assert_eq!(
            active_documents_root(data.path(), documents.path()),
            documents.path().join("Zettel")
        );
    }

    #[test]
    fn documents_root_of_the_sandbox_is_separate_from_production() {
        let (data, documents) = (TempDir::new("docs-sandbox"), TempDir::new("docs"));
        write_config(data.path(), &config_with_active_custom_tenant()).unwrap();
        fs::write(data.path().join(SANDBOX_FLAG_FILE), b"1").unwrap();
        assert_eq!(
            active_documents_root(data.path(), documents.path()),
            documents.path().join("Zettel-Sandbox")
        );
    }

    #[test]
    fn documents_root_of_a_custom_tenant_is_its_own_folder() {
        let (data, documents) = (TempDir::new("docs-tenant"), TempDir::new("docs"));
        let cfg = config_with_active_custom_tenant();
        let id = cfg.tenants[0].id.clone();
        write_config(data.path(), &cfg).unwrap();
        assert_eq!(
            active_documents_root(data.path(), documents.path()),
            documents.path().join("Zettel").join("Mandanten").join(id)
        );
    }

    #[test]
    fn the_sandbox_keeps_the_tenant_it_stands_in_for() {
        let dir = TempDir::new("tenants-sandbox-tenant");
        let cfg = config_with_active_custom_tenant();
        write_config(dir.path(), &cfg).unwrap();
        fs::write(dir.path().join(SANDBOX_FLAG_FILE), b"1").unwrap();

        let active = ActiveDataSet::read(dir.path());

        assert_eq!(active.url(), SANDBOX_DB_URL);
        assert_eq!(active.tenant_id(), cfg.tenants[0].id);
    }

    #[test]
    fn tenant_with_blank_path_falls_back_to_default() {
        let mut cfg = config_with_active_custom_tenant();
        cfg.tenants[0].path = "  ".into();
        assert!(cfg.active_custom_tenant().is_none());
    }

    #[test]
    fn corrupt_config_still_resolves_to_default_url() {
        let dir = TempDir::new("tenants-corrupt-read");
        fs::write(dir.path().join(CONFIG_FILE), "{ not json").unwrap();
        assert_eq!(resolve_active_url(dir.path()), DEFAULT_DB_URL);
    }

    #[test]
    fn corrupt_config_is_an_error_instead_of_an_empty_config() {
        let dir = TempDir::new("tenants-corrupt-write");
        fs::write(dir.path().join(CONFIG_FILE), "{ not json").unwrap();
        assert!(load_config(dir.path()).is_err());
    }
}
