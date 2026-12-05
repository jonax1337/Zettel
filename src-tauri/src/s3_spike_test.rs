//! Spike S3: the real tauri-plugin-sql (preload path = same connect + Migrator as `load`)
//! opens a file that `zettel-core` migrated, and must not migrate it again.
use std::path::Path;

use rusqlite::Connection;
use serde_json::json;
use tauri::test::{mock_builder, mock_context, noop_assets};

use crate::testutil::TempDir;

type Bookkeeping = Vec<(i64, String, i64, Vec<u8>)>;

/// What the plugin's migration bookkeeping and the schema look like.
fn fingerprint(db: &Path) -> (i64, Bookkeeping, String) {
    let conn = Connection::open(db).unwrap();
    let user_version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    let mut st = conn
        .prepare("SELECT version, installed_on, success, checksum FROM _sqlx_migrations ORDER BY version")
        .unwrap();
    let rows = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let schema: String = conn
        .query_row(
            "SELECT group_concat(sql, ';') FROM (SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    (user_version, rows, schema)
}

/// Starts a mock app whose sql plugin preloads `db` with the app's own migration registry.
fn open_with_plugin(db: &Path) {
    let url = format!("sqlite:{}", db.display());
    let mut context = mock_context(noop_assets());
    context
        .config_mut()
        .plugins
        .0
        .insert("sql".into(), json!({ "preload": [url.clone()] }));
    let app = mock_builder()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(&url, crate::build_migrations())
                .build(),
        )
        .build(context)
        .expect("plugin setup (connect + migrate) failed");
    drop(app);
}

#[test]
fn the_plugin_opens_a_host_migrated_file_without_migrating_again() {
    let dir = TempDir::new("s3-host-then-plugin");
    let db = dir.path().join("zettel.db");
    let applied = zettel_core::migrations::migrate(&db).unwrap();
    assert_eq!(applied.len(), crate::build_migrations().len());
    let before = fingerprint(&db);
    std::thread::sleep(std::time::Duration::from_millis(1100)); // installed_on has second resolution
    open_with_plugin(&db);
    let after = fingerprint(&db);
    assert_eq!(before, after);
    assert_eq!(after.0, crate::build_migrations().last().unwrap().version);
}

#[test]
fn control_the_plugin_does_migrate_an_empty_file() {
    let dir = TempDir::new("s3-plugin-empty");
    let db = dir.path().join("zettel.db");
    Connection::open(&db)
        .unwrap()
        .execute_batch("VACUUM;")
        .unwrap();
    open_with_plugin(&db);
    let (user_version, rows, _) = fingerprint(&db);
    assert_eq!(rows.len(), crate::build_migrations().len());
    assert_eq!(
        user_version,
        crate::build_migrations().last().unwrap().version
    );
}

#[test]
fn the_host_finds_nothing_to_do_on_a_plugin_migrated_file() {
    let dir = TempDir::new("s3-plugin-then-host");
    let db = dir.path().join("zettel.db");
    Connection::open(&db)
        .unwrap()
        .execute_batch("VACUUM;")
        .unwrap();
    open_with_plugin(&db);
    let before = fingerprint(&db);
    assert!(zettel_core::migrations::migrate(&db).unwrap().is_empty());
    assert_eq!(before, fingerprint(&db));
}

#[test]
fn a_diverging_checksum_stops_the_plugin() {
    let dir = TempDir::new("s3-tampered");
    let db = dir.path().join("zettel.db");
    zettel_core::migrations::migrate(&db).unwrap();
    Connection::open(&db)
        .unwrap()
        .execute(
            "UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 7",
            [],
        )
        .unwrap();
    let url = format!("sqlite:{}", db.display());
    let mut context = mock_context(noop_assets());
    context
        .config_mut()
        .plugins
        .0
        .insert("sql".into(), json!({ "preload": [url.clone()] }));
    let result = mock_builder()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(&url, crate::build_migrations())
                .build(),
        )
        .build(context);
    let message = result.map(|_| ()).expect_err("setup must fail").to_string();
    assert!(message.contains("7"), "{message}");
    eprintln!("plugin refuses: {message}");
}
