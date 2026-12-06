//! Spawning helpers for the console child processes (`java.exe`, sidecar): the spawning part lives
//! in `zettel-core`; what needs Tauri's runtime stays here.

pub use zettel_core::process::{background_command, output_within};

/// Runs blocking work (child processes, file I/O) off the async runtime's
/// worker threads, so a slow child cannot stall other commands.
pub async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))?
}
