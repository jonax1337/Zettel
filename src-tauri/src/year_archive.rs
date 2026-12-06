//! The Jahresarchiv of a tax year: a Tauri command over `zettel_core::year_archive`.

use tauri::AppHandle;
use zettel_core::year_archive::{self, ArchiveSummary, ArchiveText};

use crate::paths::context;

#[tauri::command]
pub async fn write_year_archive(
    app: AppHandle,
    target: String,
    texts: Vec<ArchiveText>,
    files: Vec<String>,
) -> Result<ArchiveSummary, String> {
    year_archive::write_year_archive(&context(&app)?, &target, &texts, &files)
}
