mod connection;
mod contact;
mod error;
mod pairing_link;
mod reads;
mod server;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_zettel_device::init())
        .manage(reads::Readings::default());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .invoke_handler(tauri::generate_handler![
            connection::pair_from_link,
            connection::pair_by_hand,
            connection::connection,
            connection::check_connection,
            connection::unpair,
            reads::cached_reading,
            reads::read,
            contact::open_contact,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Zettel");
}
