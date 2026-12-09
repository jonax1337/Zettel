//! What needs Tauri's runtime to run child processes; spawning them (`zettel_core::process`) lives in
//! `zettel-core`.

/// Runs blocking work (child processes, file I/O) off the async runtime's
/// worker threads, so a slow child cannot stall other commands.
pub async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))?
}
