mod connection;
mod error;
mod pairing_link;
mod server;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_zettel_device::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .invoke_handler(tauri::generate_handler![
            connection::pair_from_link,
            connection::pair_by_hand,
            connection::connection,
            connection::check_connection,
            connection::unpair,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Zettel");
}
