use std::path::PathBuf;

/// The directories and the database a host command works on. The desktop app builds one from
/// Tauri's path resolver and the data set it opened at its start for each command; `zettel-host`
/// builds one from the server's data directory.
#[derive(Debug, Clone)]
pub struct Context {
    /// App data: `tenants.json`, `sandbox.flag`, `pending_restore/`.
    pub data_dir: PathBuf,
    /// Where tauri-plugin-sql resolves relative `sqlite:` URLs (differs from
    /// `data_dir` on Linux).
    pub config_dir: PathBuf,
    /// The app's cache: PDF previews.
    pub cache_dir: PathBuf,
    /// Where the snapshot of a backup is written before it is bundled. The
    /// desktop app keeps it in its data dir; the server in its cache folder,
    /// the one place besides the documents where a host command may write.
    pub snapshot_dir: PathBuf,
    /// Bundled resources (sidecar, validator, JRE); `None` where there are none.
    pub resource_dir: Option<PathBuf>,
    /// The database file of the data set (`tenants::ActiveDataSet::db_file`): what a restore staged
    /// now replaces.
    pub database: PathBuf,
    pub documents: Documents,
}

/// Where the documents of the data set (PDFs, receipts, backups) live.
#[derive(Debug, Clone)]
pub enum Documents {
    /// A fixed folder, as on the server (`<daten>/documents`).
    Fixed(PathBuf),
    /// The desktop app's: the folder of the data set it opened at its start, below the
    /// user's documents folder (`tenants::ActiveDataSet::documents_root`). It stays that
    /// folder for the whole run, as the database does, also when the webview chooses another
    /// tenant or the sandbox for the next start. `None` if the system names no documents folder.
    DataSetOfRun(Option<PathBuf>),
}

impl Context {
    /// The documents root of the data set.
    pub fn documents_root(&self) -> Result<PathBuf, String> {
        match &self.documents {
            Documents::Fixed(root) => Ok(root.clone()),
            Documents::DataSetOfRun(root) => root
                .clone()
                .ok_or_else(|| "Kein Dokumente-Ordner ermittelbar.".to_owned()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::DOCUMENTS_SUBDIR;
    use crate::tenants::{write_config, TenantConfig, SANDBOX_FLAG_FILE};
    use crate::testutil::TempDir;
    use std::fs;

    fn context(documents: Documents, data_dir: PathBuf) -> Context {
        Context {
            config_dir: data_dir.clone(),
            cache_dir: data_dir.join("cache"),
            snapshot_dir: data_dir.clone(),
            database: data_dir.join("zettel.db"),
            data_dir,
            resource_dir: None,
            documents,
        }
    }

    #[test]
    fn a_fixed_documents_root_is_used_as_it_is() {
        let dir = TempDir::new("context-fixed");
        let root = dir.path().join("documents");
        let ctx = context(Documents::Fixed(root.clone()), dir.path().to_path_buf());
        assert_eq!(ctx.documents_root().unwrap(), root);
    }

    #[test]
    fn the_desktop_documents_root_stays_the_one_of_the_run_when_another_data_set_is_chosen() {
        let dir = TempDir::new("context-desktop");
        let data_dir = dir.path().join("data");
        let root = dir.path().join("Documents").join(DOCUMENTS_SUBDIR);
        let ctx = context(
            Documents::DataSetOfRun(Some(root.clone())),
            data_dir.clone(),
        );

        let mut cfg = TenantConfig::default();
        cfg.active = Some(cfg.push_tenant("Cloud".into(), "D:/cloud/zettel.db".into()));
        write_config(&data_dir, &cfg).unwrap();
        fs::write(data_dir.join(SANDBOX_FLAG_FILE), b"1").unwrap();

        assert_eq!(ctx.documents_root().unwrap(), root);
    }

    #[test]
    fn without_a_documents_folder_the_root_is_an_error() {
        let dir = TempDir::new("context-no-documents");
        let ctx = context(Documents::DataSetOfRun(None), dir.path().to_path_buf());
        assert_eq!(
            ctx.documents_root().unwrap_err(),
            "Kein Dokumente-Ordner ermittelbar."
        );
    }
}
