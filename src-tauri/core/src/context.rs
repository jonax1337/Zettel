use std::path::PathBuf;

use crate::tenants;

/// The directories a host command works in. The desktop app builds one from
/// Tauri's path resolver for each command; `zettel-host` builds one from the
/// server's data directory.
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
    pub documents: Documents,
}

/// Where the documents of the data set (PDFs, receipts, backups) live.
#[derive(Debug, Clone)]
pub enum Documents {
    /// A fixed folder, as on the server (`<daten>/documents`).
    Fixed(PathBuf),
    /// The desktop app's: below the user's documents folder, in the folder of
    /// the active tenant or the sandbox (`tenants::active_documents_root`).
    /// `None` if the system names no documents folder.
    FollowActiveDataSet { documents_dir: Option<PathBuf> },
}

impl Context {
    /// The documents root of the active data set.
    pub fn documents_root(&self) -> Result<PathBuf, String> {
        match &self.documents {
            Documents::Fixed(root) => Ok(root.clone()),
            Documents::FollowActiveDataSet { documents_dir } => {
                let documents = documents_dir
                    .as_deref()
                    .ok_or("Kein Dokumente-Ordner ermittelbar.")?;
                Ok(tenants::active_documents_root(&self.data_dir, documents))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::DOCUMENTS_SUBDIR;
    use crate::testutil::TempDir;

    fn context(documents: Documents, data_dir: PathBuf) -> Context {
        Context {
            config_dir: data_dir.clone(),
            cache_dir: data_dir.join("cache"),
            snapshot_dir: data_dir.clone(),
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
    fn the_desktop_documents_root_follows_the_active_data_set() {
        let dir = TempDir::new("context-desktop");
        let documents = dir.path().join("Documents");
        let ctx = context(
            Documents::FollowActiveDataSet {
                documents_dir: Some(documents.clone()),
            },
            dir.path().join("data"),
        );
        assert_eq!(
            ctx.documents_root().unwrap(),
            documents.join(DOCUMENTS_SUBDIR)
        );
    }

    #[test]
    fn without_a_documents_folder_the_root_is_an_error() {
        let dir = TempDir::new("context-no-documents");
        let ctx = context(
            Documents::FollowActiveDataSet {
                documents_dir: None,
            },
            dir.path().to_path_buf(),
        );
        assert_eq!(
            ctx.documents_root().unwrap_err(),
            "Kein Dokumente-Ordner ermittelbar."
        );
    }
}
