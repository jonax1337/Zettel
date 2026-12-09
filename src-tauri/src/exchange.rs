/// Async so the blocking HTTP request does not run on the main thread, which
/// would freeze the window for up to the request timeout.
#[tauri::command]
pub async fn fetch_ecb_exchange_rate(currency: String) -> Result<String, String> {
    zettel_core::exchange::fetch_ecb_exchange_rate(&currency)
}
