//! The Jahresarchiv of a tax year: a Tauri command over `zettel_core::year_archive`.

use tauri::AppHandle;
use zettel_core::year_archive::{self, ArchiveSummary, ArchiveText};

use crate::local_reads::allow_resolve;
use crate::paths::context;

#[tauri::command]
pub async fn write_year_archive(
    app: AppHandle,
    target: String,
    texts: Vec<ArchiveText>,
    files: Vec<String>,
) -> Result<ArchiveSummary, String> {
    let named: Vec<&str> = files.iter().map(String::as_str).collect();
    allow_resolve(&app, &named).await?;
    year_archive::write_year_archive(&context(&app)?, &target, &texts, &files)
}
