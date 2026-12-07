//! App-data, app-config and documents locations shared by backup, sandbox
//! and tenants, and the [`Context`] the host commands of `zettel-core` run in.

use std::path::PathBuf;

use tauri::{AppHandle, Manager};
use zettel_core::{Context, Documents};

use crate::data_set;

pub use zettel_core::paths::{app_config_dir_static, app_data_dir_static, documents_dir};

pub fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

/// tauri-plugin-sql resolves relative `sqlite:` URLs against this dir, which
/// differs from the app-data dir on Linux.
pub fn app_config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

/// The directories for a host command of `zettel-core`, with the database and documents folder of
/// the data set this run opened (`data_set.rs`); a missing documents folder fails only the commands
/// that need one.
pub fn context(app: &AppHandle) -> Result<Context, String> {
    let path = app.path();
    let data_set = data_set::of_run(app)?;
    Ok(Context {
        data_dir: app_data_dir(app)?,
        config_dir: app_config_dir(app)?,
        cache_dir: path.app_cache_dir().map_err(|e| e.to_string())?,
        snapshot_dir: app_data_dir(app)?,
        resource_dir: path.resource_dir().ok(),
        database: data_set.database.clone(),
        documents: Documents::DataSetOfRun(data_set.documents_root.clone()),
    })
}
