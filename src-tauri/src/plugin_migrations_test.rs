//! The real tauri-plugin-sql, started in Tauri's mock runtime with `preload`
//! (the same connect and `Migrator` as `Database.load` from the window), and
//! `zettel_core::migrations::migrate` (what `zettel-host migrate` runs) keep
//! the same migration bookkeeping: a file one side migrated is left alone by
//! the other.

use std::path::Path;

use rusqlite::Connection;
use serde_json::json;
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::Manager;
use tauri_plugin_sql::{DbInstances, DbPool};

use crate::build_migrations;
use crate::testutil::TempDir;

/// `_sqlx_migrations` row: version, description, installed_on, success, checksum.
type Bookkeeping = Vec<(i64, String, String, i64, Vec<u8>)>;

/// `user_version`, journal mode, the migration bookkeeping and the schema of a file.
fn fingerprint(db: &Path) -> ((i64, String), Bookkeeping, String) {
    let conn = Connection::open(db).unwrap();
    let user_version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    let journal_mode: String = conn
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .unwrap();
    let mut rows = conn
        .prepare(
            "SELECT version, description, installed_on, success, checksum
             FROM _sqlx_migrations ORDER BY version",
        )
        .unwrap();
    let bookkeeping = rows
        .query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let schema: String = conn
        .query_row(
            "SELECT group_concat(sql, ';') FROM
               (SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    ((user_version, journal_mode), bookkeeping, schema)
}

fn latest_version() -> i64 {
    build_migrations().last().unwrap().version
}

/// Starts a mock app whose SQL plugin preloads `db` with the app's registry.
fn open_with_plugin(db: &Path) -> tauri::Result<()> {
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
                .add_migrations(&url, build_migrations())
                .build(),
        )
        .build(context)?;
    // The plugin closes its pools only on the exit event of a real run. Closed here, the db file
    // is released before the test's TempDir is removed.
    tauri::async_runtime::block_on(async {
        for pool in app.state::<DbInstances>().0.read().await.values() {
            let DbPool::Sqlite(pool) = pool;
            // sqlx can put a connection that is just being released back into the pool after
            // close() has emptied it; closing again drops that one too.
            while pool.size() > 0 {
                pool.close().await;
            }
        }
    });
    Ok(())
}

fn empty_file(dir: &TempDir) -> std::path::PathBuf {
    let db = dir.path().join("zettel.db");
    Connection::open(&db)
        .unwrap()
        .execute_batch("VACUUM;")
        .unwrap();
    db
}

#[test]
fn the_plugin_leaves_a_file_the_host_migrated_unchanged() {
    let dir = TempDir::new("host-then-plugin");
    let db = dir.path().join("zettel.db");
    let applied = zettel_core::migrations::migrate(&db).unwrap();
    assert_eq!(applied.len(), build_migrations().len());
    let before = fingerprint(&db);
    // installed_on has second resolution: a second migration run would show.
    std::thread::sleep(std::time::Duration::from_millis(1100));

    open_with_plugin(&db).expect("plugin setup (connect and migrate)");

    assert_eq!(fingerprint(&db), before);
    assert_eq!(before.0, (latest_version(), "wal".to_string()));
}

#[test]
fn control_the_plugin_migrates_an_empty_file() {
    let dir = TempDir::new("plugin-empty");
    let db = empty_file(&dir);

    open_with_plugin(&db).expect("plugin setup (connect and migrate)");

    let ((user_version, _), bookkeeping, _) = fingerprint(&db);
    assert_eq!(bookkeeping.len(), build_migrations().len());
    assert_eq!(user_version, latest_version());
}

#[test]
fn the_host_finds_nothing_to_do_on_a_file_the_plugin_migrated() {
    let dir = TempDir::new("plugin-then-host");
    let db = empty_file(&dir);
    open_with_plugin(&db).expect("plugin setup (connect and migrate)");
    let before = fingerprint(&db);

    assert_eq!(zettel_core::migrations::migrate(&db), Ok(Vec::new()));
    assert_eq!(fingerprint(&db), before);
}

#[test]
fn a_diverging_checksum_stops_the_plugin() {
    let dir = TempDir::new("tampered");
    let db = dir.path().join("zettel.db");
    zettel_core::migrations::migrate(&db).unwrap();
    Connection::open(&db)
        .unwrap()
        .execute(
            "UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 7",
            [],
        )
        .unwrap();

    let message = open_with_plugin(&db)
        .expect_err("setup must fail")
        .to_string();

    assert!(
        message.contains("migration 7 was previously applied but has been modified"),
        "{message}"
    );
}

#[test]
fn host_and_plugin_write_the_same_bookkeeping_and_schema() {
    let (host_dir, plugin_dir) = (TempDir::new("by-host"), TempDir::new("by-plugin"));
    let by_host = host_dir.path().join("zettel.db");
    zettel_core::migrations::migrate(&by_host).unwrap();
    // The plugin creates the file itself, as on a fresh install.
    let by_plugin = plugin_dir.path().join("zettel.db");
    open_with_plugin(&by_plugin).expect("plugin setup (create, connect and migrate)");

    // Everything but the time of installation, journal mode included.
    let comparable = |db: &Path| {
        let (user_version, bookkeeping, schema) = fingerprint(db);
        let rows: Vec<_> = bookkeeping
            .into_iter()
            .map(|(version, description, _, success, checksum)| {
                (version, description, success, checksum)
            })
            .collect();
        (user_version, rows, schema)
    };
    assert_eq!(comparable(&by_host), comparable(&by_plugin));
}
