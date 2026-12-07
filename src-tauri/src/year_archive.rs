//! The Jahresarchiv of a tax year: a Tauri command over `zettel_core::year_archive`.

use tauri::{AppHandle, State};
use zettel_core::year_archive::{self, ArchiveSummary, ArchiveText};

use crate::local_reads::{allow_resolve, allow_write};
use crate::paths::context;
use crate::picked_files::SaveTargets;

#[tauri::command]
pub async fn write_year_archive(
    app: AppHandle,
    targets: State<'_, SaveTargets>,
    target: String,
    texts: Vec<ArchiveText>,
    files: Vec<String>,
) -> Result<ArchiveSummary, String> {
    allow_write(&app, &targets, &target).await?;
    let named: Vec<&str> = files.iter().map(String::as_str).collect();
    allow_resolve(&app, &named).await?;
    year_archive::write_year_archive(&context(&app)?, &target, &texts, &files)
}
