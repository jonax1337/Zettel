//! The Jahresarchiv of a tax year: a Tauri command over `zettel_core::year_archive`.

use tauri::{AppHandle, State};
use zettel_core::year_archive::{self, ArchiveSummary, ArchiveText};

use crate::local_reads::{allow_write, unresolvable};
use crate::paths::context;
use crate::picked_files::SaveTargets;

/// A stored path a paired app may not resolve (a share outside Zettel's folders) is not read; it is
/// listed in `Fehlende-Dateien.txt` like any Beleg outside the documents. The save choice is used up
/// only once the inputs are checked.
#[tauri::command]
pub async fn write_year_archive(
    app: AppHandle,
    targets: State<'_, SaveTargets>,
    target: String,
    texts: Vec<ArchiveText>,
    files: Vec<String>,
) -> Result<ArchiveSummary, String> {
    let named: Vec<&str> = files.iter().map(String::as_str).collect();
    let refused = unresolvable(&app, &named).await?;
    let (unread, read): (Vec<String>, Vec<String>) = files
        .iter()
        .cloned()
        .partition(|file| refused.contains(&file.as_str()));
    let ctx = context(&app)?;
    allow_write(&targets, &target)?;
    year_archive::write_year_archive_leaving_out(&ctx, &target, &texts, &read, &unread)
}
