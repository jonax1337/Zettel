use crate::error::{AppError, ErrorCode};

/// Runs a call into the device plugin, which answers through the phone's main thread; the call
/// blocks until it has.
pub async fn ask_phone<T: Send + 'static>(
    call: impl FnOnce() -> tauri_plugin_zettel_device::Result<T> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(call)
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::Device,
                format!("Das Telefon antwortet nicht: {e}"),
            )
        })?
        .map_err(|e| AppError::new(ErrorCode::Device, e.to_string()))
}
