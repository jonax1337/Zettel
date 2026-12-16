mod backend;
mod connection;
mod contact;
mod day;
mod demo;
mod error;
mod files;
mod outbox;
mod phone;
mod reads;
mod receipts;
mod server;
mod tab_bar;
mod timer;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_zettel_device::init())
        .manage(reads::Readings::default())
        .manage(outbox::Outbox::default())
        .manage(receipts::ReceiptParts::default())
        .manage(timer::TimerLock::default())
        .manage(demo::DemoLock::default())
        .manage(connection::PairingLock::default());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .invoke_handler(tauri::generate_handler![
            connection::pair_from_link,
            connection::pair_by_hand,
            connection::connection,
            connection::check_connection,
            connection::unpair,
            connection::start_demo,
            demo::demo_time_zone,
            reads::cached_reading,
            reads::read,
            contact::open_contact,
            outbox::outbox,
            outbox::queue_entry,
            outbox::requeue_entry,
            outbox::discard_op,
            outbox::send_outbox,
            outbox::apply_now,
            receipts::append_receipt_part,
            receipts::queue_receipt,
            files::damaged_files,
            files::drop_damaged_files,
            tab_bar::show_tab_bar,
            tab_bar::update_tab_bar,
            timer::phone_timer,
            timer::start_timer,
            timer::stop_timer,
            timer::discard_timer,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Zettel");
}
