use std::time::Duration;

use tauri::{plugin::TauriPlugin, AppHandle, Manager, Runtime};
use tauri_plugin_window_state::StateFlags;

use connection_mode::ConnectionMode;
use data_set::DataSetOfRun;

mod backup;
mod connection_mode;
mod core_download;
mod core_events;
mod core_server;
mod core_upload;
mod data_set;
mod eric;
mod exchange;
mod fs_export;
mod inbox;
mod local_db;
mod local_reads;
mod mail;
mod ocr;
mod paths;
mod picked_files;
mod process;
mod sandbox;
mod server_setup;
mod sidecar;
mod tenants;
#[cfg(test)]
mod testutil;
mod updates;
mod validator;
mod year_archive;

/// Locally the webview works on this computer's database through the SQL plugin, which Rust opens and
/// migrates for it (`local_db.rs`); connected, the plugin is not there, so the webview has no SQL. The
/// data set of the run is there in both modes: it also names the documents folder.
fn with_data_source<R: Runtime>(
    builder: tauri::Builder<R>,
    mode: ConnectionMode,
    data_set: DataSetOfRun,
) -> tauri::Builder<R> {
    let builder = builder
        .plugin(connection_mode::plugin(mode))
        .manage(data_set);
    match mode {
        ConnectionMode::Local => builder.plugin(tauri_plugin_sql::Builder::default().build()),
        ConnectionMode::Connected => builder,
    }
}

const MAIN_WINDOW: &str = "main";
const MAIN_WINDOW_REVEAL_TIMEOUT: Duration = Duration::from_secs(5);

/// The main window starts hidden (`tauri.conf.json`) so the saved size is
/// restored and the first frame painted before anyone sees it. Showing it is
/// the frontend's job (`main.ts`), so window-state must not show it.
fn window_state_plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_window_state::Builder::default()
        .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
        .build()
}

/// Safety net: show the main window even if the frontend never does (e.g. it
/// failed to load), so the app cannot keep running invisibly.
fn reveal_main_window_after_timeout(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(MAIN_WINDOW_REVEAL_TIMEOUT);
        let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
            return;
        };
        if window.is_visible().unwrap_or(true) {
            return;
        }
        if let Err(e) = window.show() {
            eprintln!("Could not show main window: {e}");
        }
    });
}

/// What the app keeps in its cache for a while: the PDF previews and what a connected app downloaded.
pub(crate) fn clear_cache_files(app: &tauri::AppHandle) {
    fs_export::clear_pdf_previews(app);
    core_download::clear_downloads(app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    let identifier = &context.config().identifier;
    // The uninstaller's hook takes the server away (plan 6.6) before anything of the app is built or shown.
    if server_setup::removal_requested(std::env::args_os()) {
        std::process::exit(server_setup::run_removal(identifier));
    }
    // Apply any pending restore BEFORE the SQL plugin opens the DB and the data set of the run is read.
    backup::apply_pending_restore_blocking(identifier);
    let mode = connection_mode::at_start(identifier);
    let data_set = DataSetOfRun::at_start(identifier);
    with_data_source(tauri::Builder::default(), mode, data_set)
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(window_state_plugin())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(core_server::CoreServer::default())
        .manage(core_server::PairingChanges::default())
        .manage(picked_files::PickedFiles::default())
        .manage(picked_files::SaveTargets::default())
        .manage(tenants::TenantDatabases::default())
        .manage(picked_files::UploadedPicks::default())
        .on_webview_event(|webview, event| {
            // Files dropped on the window are registered here, in Rust, not from what the webview reports.
            if let tauri::WebviewEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                picked_files::files_dropped(webview, paths);
            }
        })
        .manage(core_events::CoreEvents::default())
        .setup(|app| {
            reveal_main_window_after_timeout(app.handle().clone());
            clear_cache_files(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            sidecar::generate_invoice,
            sidecar::generate_offer,
            sidecar::extract_zugferd,
            sidecar::extract_text_pdf,
            sidecar::extract_einvoice_xml,
            sidecar::extract_text_fields,
            ocr::recognize_document_text,
            ocr::recognize_server_file,
            inbox::open_inbox_folder,
            inbox::inbox_contains,
            inbox::list_inbox,
            inbox::add_to_inbox,
            inbox::remove_inbox_file,
            inbox::set_aside_inbox_file,
            sidecar::generate_reminder,
            sidecar::render_document_html,
            sidecar::generate_pdf_preview,
            sidecar::generate_xrechnung,
            sidecar::parse_bank_statement,
            sidecar::cli_path,
            fs_export::save_text_file,
            fs_export::save_binary_file,
            fs_export::import_filing_protocol,
            year_archive::write_year_archive,
            fs_export::import_expense_pdf,
            fs_export::import_transaction_document,
            fs_export::import_logo,
            fs_export::archive_pdf_version,
            fs_export::restore_pdf_version,
            fs_export::list_pdf_versions,
            fs_export::open_pdf_preview,
            fs_export::discard_pdf_previews,
            fs_export::export_target,
            backup::snapshot_db_path,
            backup::auto_backup_target,
            backup::bundle_backup,
            backup::stage_restore,
            backup::apply_pending_partial_restore,
            backup::discard_pending_restore,
            validator::validator_status,
            validator::validate_einvoice_xml,
            validator::validate_einvoice_pdf,
            sandbox::is_sandbox,
            sandbox::next_sandbox,
            sandbox::set_sandbox,
            tenants::get_active_db_url,
            local_db::open_database,
            connection_mode::next_connection_mode,
            connection_mode::set_connection_mode,
            connection_mode::carry_over_connection_mode,
            tenants::get_documents_root,
            tenants::list_tenants,
            tenants::choose_tenant_database,
            tenants::add_tenant,
            tenants::set_active_tenant,
            tenants::relocate_active_tenant,
            tenants::remove_tenant,
            exchange::fetch_ecb_exchange_rate,
            mail::compose_mail,
            updates::check_for_update,
            eric::eric_status,
            eric::eric_record_consent,
            eric::eric_open_privacy_notice,
            eric::eric_validate,
            eric::eric_send,
            eric::eric_pending_filings,
            eric::eric_upload_protocol,
            eric::eric_save_protocol,
            eric::eric_claim_filing,
            eric::eric_release_filing,
            eric::eric_forget_filing,
            core_server::core_calls,
            core_download::download_server_file,
            core_download::download_server_preview,
            core_download::open_server_file,
            core_download::reveal_server_file,
            core_download::reveal_download,
            core_download::save_server_file,
            core_download::discard_server_files,
            core_server::pair_core_server,
            core_server::core_server_address,
            core_server::core_server_info,
            core_server::core_server_state,
            core_server::core_server_devices,
            core_server::core_server_set_device_locked,
            core_server::unpair_core_server,
            core_upload::upload_to_server,
            picked_files::pick_files,
            picked_files::choose_save_target,
            core_events::watch_core_server,
            server_setup::server_setup_adapters,
            server_setup::server_setup_default_folder,
            server_setup::server_setup_check_folder,
            server_setup::server_setup_state,
            server_setup::server_setup_install,
            server_setup::server_setup_remove,
            server_setup::admin::server_admin_setup,
            server_setup::admin::server_admin_change_setup,
            server_setup::admin::server_admin_finish_setup,
            server_setup::admin::server_admin_restore,
            server_setup::admin::server_admin_phone_code,
            server_setup::admin::server_admin_pair_this_app,
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                clear_cache_files(app);
                eric::shutdown();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri_plugin_sql::DbInstances;

    fn started(mode: ConnectionMode) -> tauri::App<MockRuntime> {
        let data = crate::testutil::TempDir::new("started");
        with_data_source(
            mock_builder(),
            mode,
            DataSetOfRun::of(data_set::DataSet::resolved_in(
                data.path(),
                data.path(),
                None,
            )),
        )
        .build(mock_context(noop_assets()))
        .unwrap()
    }

    #[test]
    fn a_connected_start_has_no_sql() {
        let app = started(ConnectionMode::Connected);

        assert!(app.try_state::<DbInstances>().is_none());
        assert_eq!(
            local_db::webview_pools(app.handle()).err().as_deref(),
            Some(local_db::NO_LOCAL_DATABASE)
        );
    }

    #[test]
    fn control_a_local_start_has_the_sql_plugin() {
        let app = started(ConnectionMode::Local);

        assert!(local_db::webview_pools(app.handle()).is_ok());
    }

    /// The webview runs SQL on the database Rust opened for it, and opens none itself.
    #[test]
    fn the_webview_may_select_and_execute_but_not_load_or_close() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let sql: Vec<&str> = capability["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|permission| permission.as_str())
            .filter(|permission| permission.starts_with("sql:"))
            .collect();
        assert_eq!(sql, ["sql:allow-execute", "sql:allow-select"]);

        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(
            config["plugins"].get("sql").is_none(),
            "the plugin would open a database on its own"
        );
    }

    /// The restore folders, `DataSetOfRun` and `connection_mode::at_start` resolve their folders through
    /// `dirs::*` and the identifier and ignore this override, which Tauri's path resolver honours.
    #[test]
    fn no_config_overrides_the_app_directories() {
        for (name, source) in [
            ("tauri.conf.json", include_str!("../tauri.conf.json")),
            (
                "tauri.bundle.conf.json",
                include_str!("../tauri.bundle.conf.json"),
            ),
        ] {
            let config: serde_json::Value = serde_json::from_str(source).unwrap();
            assert!(
                config["app"].get("appDirectoriesOverride").is_none(),
                "{name} sets app.appDirectoriesOverride"
            );
        }
    }

    /// The CLI mirrors `APP_IDENTIFIER` to find the same folders as the app.
    #[test]
    fn the_identifier_is_the_same_in_the_config_core_and_cli() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let cli = include_str!("../../cli/zettel.py")
            .lines()
            .find_map(|line| line.strip_prefix("APP_IDENTIFIER = "))
            .map(|value| value.trim_matches('"'));

        assert_eq!(config["identifier"], zettel_core::paths::APP_IDENTIFIER);
        assert_eq!(cli, Some(zettel_core::paths::APP_IDENTIFIER));
    }

    mod lifecycle_migration {
        use crate::testutil::TempDir;
        use rusqlite::Connection;
        use zettel_core::migrations::build_migrations;

        const LIFECYCLE_VERSION: i64 = 28;

        fn open(path: &std::path::Path) -> Connection {
            let conn = Connection::open(path).unwrap();
            conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
            conn
        }

        /// Mirrors sqlx: each migration in its own transaction, foreign keys enforced.
        fn migrate(conn: &mut Connection, versions: std::ops::RangeInclusive<i64>) {
            for migration in build_migrations() {
                if !versions.contains(&migration.version) {
                    continue;
                }
                let tx = conn.transaction().unwrap();
                tx.execute_batch(migration.sql)
                    .unwrap_or_else(|e| panic!("migration {}: {e}", migration.version));
                tx.commit().unwrap();
            }
        }

        fn seed_version_27(conn: &Connection) {
            conn.execute_batch(
                "INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme');
                 INSERT INTO invoices (id, number, customer_id, issue_date, due_date, status, total)
                   VALUES (1, 'RE-2026-0001', 1, 1, 1, 'sent', 10000),
                          (2, 'RE-2026-0002', 1, 1, 1, 'paid', 5000);
                 INSERT INTO invoices (id, number, customer_id, issue_date, due_date, status, total,
                                       is_credit_note, corrects_invoice_id)
                   VALUES (3, 'RE-2026-0003', 1, 1, 1, 'sent', -5000, 1, 2);
                 INSERT INTO invoice_items (invoice_id, position, unit_price, line_total)
                   VALUES (1, 1, 10000, 10000), (2, 1, 5000, 5000), (3, 1, -5000, -5000);
                 INSERT INTO invoice_payments (invoice_id, paid_at, amount_cent)
                   VALUES (2, 1, 5000), (1, 1, 4000);
                 INSERT INTO reminders (number, invoice_id, issue_date, due_date) VALUES ('MA-1', 1, 1, 1);
                 INSERT INTO offers (id, number, customer_id, issue_date, valid_until,
                                     is_reverse_charge, converted_invoice_id)
                   VALUES (1, 'AN-1', 1, 1, 1, 1, 1);
                 INSERT INTO recurring_invoices (id, name, customer_id, interval, start_date,
                                                 next_due_date, is_reverse_charge)
                   VALUES (1, 'Wartung', 1, 'monthly', 1, 1, 0);",
            )
            .unwrap();
        }

        fn count(conn: &Connection, sql: &str) -> i64 {
            conn.query_row(sql, [], |row| row.get(0)).unwrap()
        }

        fn row_counts(conn: &Connection) -> Vec<i64> {
            [
                "SELECT COUNT(*) FROM invoices",
                "SELECT COUNT(*) FROM invoice_items",
                "SELECT COUNT(*) FROM invoice_payments",
                "SELECT COUNT(*) FROM reminders",
                "SELECT COUNT(*) FROM offers WHERE converted_invoice_id = 1",
                "SELECT COUNT(*) FROM invoices WHERE corrects_invoice_id = 2",
            ]
            .iter()
            .map(|sql| count(conn, sql))
            .collect()
        }

        struct Migrated {
            conn: Connection,
            other_pool_connection: Connection,
            counts_before: Vec<i64>,
            // Last: the connections close first, or Windows cannot remove the open db file.
            _dir: TempDir,
        }

        fn migrated_from_version_27() -> Migrated {
            let dir = TempDir::new("lifecycle-migration");
            let path = dir.path().join("zettel.db");
            let mut conn = open(&path);
            migrate(&mut conn, 1..=LIFECYCLE_VERSION - 1);
            seed_version_27(&conn);
            let counts_before = row_counts(&conn);
            // A second pooled connection that cached the old schema before the migration.
            let other_pool_connection = open(&path);
            count(&other_pool_connection, "SELECT COUNT(*) FROM invoices");

            migrate(&mut conn, LIFECYCLE_VERSION..=LIFECYCLE_VERSION);
            Migrated {
                conn,
                other_pool_connection,
                counts_before,
                _dir: dir,
            }
        }

        #[test]
        fn keeps_every_invoice_and_dependent_row() {
            let m = migrated_from_version_27();
            assert_eq!(row_counts(&m.conn), m.counts_before);
            assert_eq!(count(&m.conn, "PRAGMA user_version"), LIFECYCLE_VERSION);
        }

        #[test]
        fn aborts_when_the_check_text_differs_from_the_expected_one() {
            let dir = TempDir::new("lifecycle-migration-guard");
            let mut conn = open(&dir.path().join("zettel.db"));
            migrate(&mut conn, 1..=LIFECYCLE_VERSION - 1);
            conn.execute_batch(
                "PRAGMA writable_schema = ON;
                 UPDATE sqlite_master SET sql = replace(sql, 'CHECK (status IN', 'CHECK  (status IN')
                  WHERE type = 'table' AND name = 'invoices';
                 PRAGMA writable_schema = RESET;",
            )
            .unwrap();
            let lifecycle = build_migrations()
                .into_iter()
                .find(|m| m.version == LIFECYCLE_VERSION)
                .unwrap();

            let tx = conn.transaction().unwrap();
            assert!(tx.execute_batch(lifecycle.sql).is_err());
        }

        #[test]
        fn passes_integrity_and_foreign_key_checks() {
            let m = migrated_from_version_27();
            let integrity: String = m
                .conn
                .query_row("PRAGMA integrity_check", [], |row| row.get(0))
                .unwrap();
            assert_eq!(integrity, "ok");
            let violations = m
                .conn
                .prepare("PRAGMA foreign_key_check")
                .unwrap()
                .query_map([], |_| Ok(()))
                .unwrap()
                .count();
            assert_eq!(violations, 0);
        }

        #[test]
        fn accepts_partial_status_on_every_connection_but_still_rejects_unknown_ones() {
            let m = migrated_from_version_27();
            for conn in [&m.conn, &m.other_pool_connection] {
                conn.execute("UPDATE invoices SET status = 'partial' WHERE id = 1", [])
                    .expect("'partial' must be accepted");
                assert!(conn
                    .execute("UPDATE invoices SET status = 'bogus' WHERE id = 1", [])
                    .is_err());
            }
        }

        #[test]
        fn repairs_sent_invoices_whose_partial_payment_was_recorded() {
            let m = migrated_from_version_27();
            let state = |id: i64| -> (String, i64) {
                m.conn
                    .query_row(
                        "SELECT status, amount_paid_cent FROM invoices WHERE id = ?1",
                        [id],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .unwrap()
            };
            assert_eq!(state(1), ("partial".to_string(), 4000));
            assert_eq!(state(2), ("paid".to_string(), 0));
            assert_eq!(state(3), ("sent".to_string(), 0));
        }

        #[test]
        fn backfills_the_reverse_charge_type_of_offers_and_recurring_templates() {
            let m = migrated_from_version_27();
            let offer: String = m
                .conn
                .query_row(
                    "SELECT reverse_charge_type FROM offers WHERE id = 1",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            let recurring: String = m
                .conn
                .query_row(
                    "SELECT reverse_charge_type FROM recurring_invoices WHERE id = 1",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!((offer.as_str(), recurring.as_str()), ("intra_eu", "none"));
        }

        #[test]
        fn rejects_a_second_payment_for_the_same_bank_transaction() {
            let m = migrated_from_version_27();
            let book = |tx: Option<&str>| {
                m.conn.execute(
                    "INSERT INTO invoice_payments (invoice_id, paid_at, amount_cent, bank_transaction_id)
                     VALUES (1, 1, 100, ?1)",
                    [tx],
                )
            };
            book(Some("TX-1")).unwrap();
            assert!(book(Some("TX-1")).is_err());
            book(None).unwrap();
            book(None).unwrap();
        }
    }
}
