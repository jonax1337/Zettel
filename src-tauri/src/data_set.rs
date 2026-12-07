//! The data set this run of the app works on. Rust settles it once, before the app is built, from the
//! sandbox flag and `tenants.json` (`zettel_core::tenants::ActiveDataSet`): the database the webview's
//! SQL gets (`local_db.rs`), the documents folder of every command (`paths::context`), the database a
//! restore staged now replaces, and the names the webview keeps what it remembers per data set under. A
//! tenant or the sandbox chosen during the run takes effect at the next start; until then nothing of this
//! run moves to it, also when the restart that should apply it fails.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Runtime};
use zettel_core::paths::{app_config_dir_of, app_data_dir_of, documents_dir};
use zettel_core::tenants::ActiveDataSet;

const NO_DATA_FOLDER: &str = "Kein App-Datenordner ermittelbar.";
const NO_DOCUMENTS_FOLDER: &str = "Kein Dokumente-Ordner ermittelbar.";

/// The data set of this run; `None` without an app data folder.
pub(crate) struct DataSetOfRun(Option<DataSet>);

/// What the run settled at its start.
#[derive(Debug)]
pub(crate) struct DataSet {
    pub(crate) active: ActiveDataSet,
    /// The file the database of the data set is (`ActiveDataSet::db_file`).
    pub(crate) database: PathBuf,
    /// Its documents folder; `None` if the system names no documents folder.
    pub(crate) documents_root: Option<PathBuf>,
}

impl DataSetOfRun {
    /// From the folders of the app with `identifier`, the ones the tenant commands write to (also for a
    /// development build with an identifier of its own).
    pub fn at_start(identifier: &str) -> Self {
        let documents = documents_dir();
        Self(
            app_data_dir_of(identifier)
                .zip(app_config_dir_of(identifier))
                .map(|(data, config)| DataSet::resolved_in(&data, &config, documents.as_deref())),
        )
    }

    #[cfg(test)]
    pub(crate) fn of(data_set: DataSet) -> Self {
        Self(Some(data_set))
    }

    pub(crate) fn get(&self) -> Result<&DataSet, String> {
        self.0.as_ref().ok_or_else(|| NO_DATA_FOLDER.to_owned())
    }
}

impl DataSet {
    /// The data set active in `data_dir`; the SQL plugin put relative database URLs into `config_dir`.
    pub(crate) fn resolved_in(
        data_dir: &Path,
        config_dir: &Path,
        documents_dir: Option<&Path>,
    ) -> Self {
        let active = ActiveDataSet::read(data_dir);
        Self {
            database: active.db_file(config_dir),
            documents_root: documents_dir.map(|documents| active.documents_root(documents)),
            active,
        }
    }

    /// The `sqlite:` URL the webview names the database by, and keeps what it remembers per data set under.
    pub(crate) fn url(&self) -> String {
        self.active.url()
    }

    pub(crate) fn documents_root(&self) -> Result<PathBuf, String> {
        self.documents_root
            .clone()
            .ok_or_else(|| NO_DOCUMENTS_FOLDER.to_owned())
    }
}

/// The data set of this run of `app`.
pub(crate) fn of_run<R: Runtime>(app: &AppHandle<R>) -> Result<&DataSet, String> {
    app.try_state::<DataSetOfRun>()
        .ok_or_else(|| NO_DATA_FOLDER.to_owned())?
        .inner()
        .get()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use std::fs;
    use zettel_core::tenants::{write_config, TenantConfig, SANDBOX_FLAG_FILE};

    #[test]
    fn a_run_keeps_database_documents_and_names_of_the_data_set_it_started_with() {
        let dir = TempDir::new("data-set-of-run");
        let [data, config, documents] =
            ["data", "config", "Dokumente"].map(|name| dir.path().join(name));
        let mut cfg = TenantConfig::default();
        let tenant_db = dir.path().join("cloud").join("zettel.db");
        let id = cfg.push_tenant("Cloud".into(), tenant_db.to_string_lossy().into_owned());
        cfg.active = Some(id.clone());
        write_config(&data, &cfg).unwrap();

        let run = DataSet::resolved_in(&data, &config, Some(&documents));
        // During the run: the active tenant is removed and the sandbox chosen for the next start.
        write_config(&data, &TenantConfig::default()).unwrap();
        fs::write(data.join(SANDBOX_FLAG_FILE), b"1").unwrap();

        assert_eq!(run.database, tenant_db);
        assert_eq!(
            run.documents_root(),
            Ok(documents.join("Zettel").join("Mandanten").join(&id))
        );
        assert_eq!(run.url(), format!("sqlite:{}", tenant_db.display()));
        assert_eq!(run.active.tenant_id(), id);
        assert!(!run.active.sandbox);
        // Control: a start now would open the sandbox.
        assert!(
            DataSet::resolved_in(&data, &config, Some(&documents))
                .active
                .sandbox
        );
    }

    #[test]
    fn without_a_documents_folder_only_the_documents_fail() {
        let dir = TempDir::new("data-set-no-documents");
        let run = DataSet::resolved_in(dir.path(), dir.path(), None);

        assert_eq!(run.documents_root(), Err(NO_DOCUMENTS_FOLDER.to_owned()));
        assert_eq!(run.database, dir.path().join("zettel.db"));
    }
}
