//! Tauri commands for backup and restore; the logic lives in `zettel_core::backup`.

use tauri::AppHandle;
use zettel_core::backup::{self, PartialRestoreSections};

use crate::local_reads::allow_resolve;
use crate::paths::{app_config_dir_static, app_data_dir_static, context, documents_dir};

/// The SQL plugin opens the database after this, so it must run before the Tauri
/// builder (see `zettel_core::backup::apply_pending_full_restore`).
pub fn apply_pending_restore_blocking() {
    let (Some(data_dir), Some(config_dir)) = (app_data_dir_static(), app_config_dir_static())
    else {
        eprintln!("[backup] could not resolve app data/config dir");
        return;
    };
    backup::apply_pending_full_restore(&data_dir, &config_dir, documents_dir().as_deref());
}

#[tauri::command]
pub async fn auto_backup_target(app: AppHandle, filename: String) -> Result<String, String> {
    backup::auto_backup_target(&context(&app)?, &filename)
}

/// The frontend issues `VACUUM INTO ?` against the live SQLite connection to
/// produce a consistent snapshot at the returned path, which must not exist.
#[tauri::command]
pub async fn snapshot_db_path(app: AppHandle) -> Result<String, String> {
    backup::snapshot_db_path(&context(&app)?)
}

#[tauri::command]
pub async fn bundle_backup(
    app: AppHandle,
    snapshot_path: String,
    target_zip: String,
    invoice_count: Option<u32>,
    db_schema_version: u32,
    password: Option<String>,
) -> Result<String, String> {
    allow_resolve(&app, &[&snapshot_path, &target_zip]).await?;
    backup::bundle_backup(
        &context(&app)?,
        &snapshot_path,
        &target_zip,
        invoice_count,
        db_schema_version,
        password,
    )
}

#[tauri::command]
pub async fn stage_restore(
    app: AppHandle,
    source_zip: String,
    sections: Option<PartialRestoreSections>,
    password: Option<String>,
) -> Result<String, String> {
    allow_resolve(&app, &[&source_zip]).await?;
    backup::stage_restore(&context(&app)?, &source_zip, sections, password)
}

#[tauri::command]
pub async fn apply_pending_partial_restore(app: AppHandle) -> Result<(), String> {
    backup::apply_pending_partial_restore(&context(&app)?)
}

/// Drops a staged restore that will not be applied, so the (possibly
/// decrypted) backup does not stay behind in the app-data dir.
#[tauri::command]
pub async fn discard_pending_restore(app: AppHandle) -> Result<(), String> {
    backup::discard_pending_restore(&context(&app)?)
}
