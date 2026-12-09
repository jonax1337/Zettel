//! Tauri commands for backup and restore; the logic lives in `zettel_core::backup`.

use std::path::PathBuf;

use tauri::AppHandle;
use zettel_core::backup::{self, PartialRestoreSections};
use zettel_core::paths::{app_config_dir_of, app_data_dir_of};

use crate::local_reads::allow_resolve;
use crate::paths::{context, documents_dir};

/// The SQL plugin opens the database after this, so it must run before the Tauri
/// builder (see `zettel_core::backup::apply_pending_full_restore`). It applies the
/// restore of the app with `identifier`, which `stage_restore` staged in that app's
/// folders (a development build has an identifier of its own).
pub fn apply_pending_restore_blocking(identifier: &str) {
    let Some((data_dir, config_dir)) = restore_folders(identifier) else {
        eprintln!("[backup] could not resolve app data/config dir");
        return;
    };
    backup::apply_pending_full_restore(&data_dir, &config_dir, documents_dir().as_deref());
}

/// The data and config folders Tauri resolves for the app with `identifier`.
fn restore_folders(identifier: &str) -> Option<(PathBuf, PathBuf)> {
    app_data_dir_of(identifier).zip(app_config_dir_of(identifier))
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
#[cfg(test)]
mod tests {
    use super::*;
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::Manager;
    use zettel_core::paths::APP_IDENTIFIER;

    /// A development build with an identifier of its own applies its own staged restore, not the one of
    /// the installed app: `stage_restore` writes to the folders Tauri resolves for the build.
    #[test]
    fn a_restore_is_applied_from_the_folders_the_build_staged_it_in() {
        let mut context = mock_context(noop_assets());
        context.config_mut().identifier = "digital.laux.zettel.dev".to_owned();
        let app = mock_builder().build(context).unwrap();
        let identifier = &app.config().identifier;
        assert_ne!(identifier, APP_IDENTIFIER);

        assert_eq!(
            restore_folders(identifier),
            Some((
                app.path().app_data_dir().unwrap(),
                app.path().app_config_dir().unwrap()
            ))
        );
    }
}
