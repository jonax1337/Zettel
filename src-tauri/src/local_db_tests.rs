//! The webview's database as `open_database` opens it (`open`): migrated with the bookkeeping of
//! `zettel-host migrate` and of the SQL plugin that migrated it until now, and guarded so that SQL
//! reaches no other file.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::Connection;
use serde_json::json;
use sqlx::SqlitePool;
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::Manager;
use tauri_plugin_sql::{DbInstances, DbPool, Migration, MigrationKind};
use zettel_core::migrations::build_migrations;

use super::{copy_targets, open, open_once, permits, CopyTargets};
use crate::data_set::DataSet;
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

/// sqlx can put a connection that is just being released back into the pool after close() has
/// emptied it; closing again drops that one too, so the file is free before the TempDir goes.
async fn close(pool: &SqlitePool) {
    while pool.size() > 0 {
        pool.close().await;
    }
}

fn nothing_handed_out() -> Arc<CopyTargets> {
    copy_targets(|_| false)
}

fn handed_out(places: &[PathBuf]) -> Arc<CopyTargets> {
    let places = places.to_vec();
    copy_targets(move |path| places.iter().any(|place| place == path))
}

/// Opens `db` as `open_database` does, runs `check` on the pool and closes it again.
fn with_opened<T>(
    db: &Path,
    targets: Arc<CopyTargets>,
    check: impl AsyncFnOnce(&SqlitePool) -> T,
) -> Result<T, String> {
    tauri::async_runtime::block_on(async {
        let pool = open(db, targets).await?;
        let result = check(&pool).await;
        close(&pool).await;
        Ok(result)
    })
}

fn opened(db: &Path) -> Result<(), String> {
    with_opened(db, nothing_handed_out(), async |_| ())
}

async fn run(pool: &SqlitePool, sql: &str) -> Result<(), String> {
    sqlx::query(sql)
        .execute(pool)
        .await
        .map(drop)
        .map_err(|e| e.to_string())
}

/// What a file migrated by the SQL plugin looks like: every installation before Rust opened the
/// webview's database itself. The plugin's `preload` runs the same connect and `Migrator` as its `load`.
fn migrated_by_the_plugin(db: &Path) {
    let url = format!("sqlite:{}", db.display());
    let migrations = build_migrations()
        .into_iter()
        .map(|m| Migration {
            version: m.version,
            description: m.description,
            sql: m.sql,
            kind: MigrationKind::Up,
        })
        .collect();
    let mut context = mock_context(noop_assets());
    context
        .config_mut()
        .plugins
        .0
        .insert("sql".into(), json!({ "preload": [url.clone()] }));
    let app = mock_builder()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(&url, migrations)
                .build(),
        )
        .build(context)
        .expect("plugin setup (connect and migrate)");
    tauri::async_runtime::block_on(async {
        for pool in app.state::<DbInstances>().0.read().await.values() {
            let DbPool::Sqlite(pool) = pool;
            close(pool).await;
        }
    });
}

fn empty_file(dir: &TempDir) -> PathBuf {
    let db = dir.path().join("zettel.db");
    Connection::open(&db)
        .unwrap()
        .execute_batch("VACUUM;")
        .unwrap();
    db
}

mod migrations {
    use super::*;

    #[test]
    fn a_file_the_plugin_migrated_opens_unchanged() {
        let dir = TempDir::new("plugin-then-app");
        let db = empty_file(&dir);
        migrated_by_the_plugin(&db);
        let before = fingerprint(&db);
        // installed_on has second resolution: a second migration run would show.
        std::thread::sleep(std::time::Duration::from_millis(1100));

        opened(&db).expect("open");

        assert_eq!(fingerprint(&db), before);
    }

    #[test]
    fn a_new_file_is_migrated_like_the_host_and_the_plugin_do_it() {
        let dirs = [
            TempDir::new("by-app"),
            TempDir::new("by-host"),
            TempDir::new("by-plugin"),
        ];
        let [by_app, by_host, by_plugin] = dirs.each_ref().map(|dir| dir.path().join("zettel.db"));
        opened(&by_app).expect("create, migrate and open");
        zettel_core::migrations::migrate(&by_host).unwrap();
        migrated_by_the_plugin(&by_plugin);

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
        assert_eq!(comparable(&by_app), comparable(&by_host));
        assert_eq!(comparable(&by_app), comparable(&by_plugin));
        assert_eq!(
            fingerprint(&by_app).0,
            (latest_version(), "wal".to_string())
        );
    }

    #[test]
    fn the_host_finds_nothing_to_do_on_a_file_the_app_opened() {
        let dir = TempDir::new("app-then-host");
        let db = empty_file(&dir);
        opened(&db).expect("migrate and open");
        let before = fingerprint(&db);

        assert_eq!(zettel_core::migrations::migrate(&db), Ok(Vec::new()));
        assert_eq!(fingerprint(&db), before);
    }

    #[test]
    fn a_diverging_checksum_stops_the_open() {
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

        let message = opened(&db).expect_err("the open must fail");

        assert!(
            message.contains("migration 7 was previously applied but has been modified"),
            "{message}"
        );
    }
}

mod guard {
    use super::*;

    /// SQLite's answers to what the authorizer denies: SQLITE_AUTH, "not authorized" for a statement and
    /// "authorization denied" for `VACUUM`'s own `ATTACH`; a denied function fails as an error of its call.
    fn denied(message: &str) -> bool {
        message.contains("(code: 23)") || message.contains("not authorized to use function")
    }

    /// A database of the user's elsewhere on this computer.
    fn other_database(dir: &TempDir) -> PathBuf {
        let other = dir.path().join("privat.db");
        Connection::open(&other)
            .unwrap()
            .execute_batch("CREATE TABLE geheim (x); INSERT INTO geheim VALUES ('x');")
            .unwrap();
        other
    }

    fn quoted(path: &Path) -> String {
        format!("'{}'", path.display().to_string().replace('\'', "''"))
    }

    #[test]
    fn no_other_file_is_attached() {
        let dir = TempDir::new("guard-attach");
        let db = dir.path().join("zettel.db");
        let other = other_database(&dir);

        let (by_name, by_value) = with_opened(&db, nothing_handed_out(), async |pool| {
            let by_name = run(pool, &format!("ATTACH {} AS other", quoted(&other))).await;
            let by_value = sqlx::query("ATTACH ? AS other")
                .bind(other.display().to_string())
                .execute(pool)
                .await
                .map(drop)
                .map_err(|e| e.to_string());
            (by_name, by_value)
        })
        .unwrap();

        let message = by_name.unwrap_err();
        assert!(denied(&message), "{message}");
        let message = by_value.unwrap_err();
        assert!(denied(&message), "{message}");
    }

    #[test]
    fn a_copy_goes_only_to_a_place_rust_handed_out_and_only_while_it_is_empty() {
        let dir = TempDir::new("guard-vacuum");
        let db = dir.path().join("zettel.db");
        // A quote in the name: SQLite hands the authorizer the name VACUUM INTO quoted for its ATTACH.
        let handed = dir.path().join("Kopie von O'Brien.db");
        let elsewhere = dir.path().join("elsewhere.db");

        let (refused, copied, again) = with_opened(
            &db,
            handed_out(std::slice::from_ref(&handed)),
            async |pool| {
                let into = |path: &Path| {
                    sqlx::query("VACUUM INTO ?")
                        .bind(path.display().to_string())
                        .execute(pool)
                };
                let refused = into(&elsewhere).await.map(drop).map_err(|e| e.to_string());
                let copied = into(&handed).await.map(drop).map_err(|e| e.to_string());
                let again = into(&handed).await.map(drop).map_err(|e| e.to_string());
                (refused, copied, again)
            },
        )
        .unwrap();

        let message = refused.unwrap_err();
        assert!(denied(&message), "{message}");
        assert!(!elsewhere.exists());
        copied.expect("the copy to the place handed out");
        assert_eq!(fingerprint(&handed).0 .0, latest_version());
        let message = again.unwrap_err();
        assert!(denied(&message), "{message}");
    }

    #[test]
    fn a_place_handed_out_that_holds_a_database_is_not_attached() {
        let dir = TempDir::new("guard-full-target");
        let db = dir.path().join("zettel.db");
        let other = other_database(&dir);

        let attached = with_opened(
            &db,
            handed_out(std::slice::from_ref(&other)),
            async |pool| run(pool, &format!("ATTACH {} AS other", quoted(&other))).await,
        )
        .unwrap();

        let message = attached.unwrap_err();
        assert!(denied(&message), "{message}");
    }

    #[test]
    fn sqlites_own_files_stay_where_they_are_and_no_extension_is_loaded() {
        let dir = TempDir::new("guard-pragma");
        let db = dir.path().join("zettel.db");
        let elsewhere = dir.path().display().to_string();

        let results = with_opened(&db, nothing_handed_out(), async |pool| {
            vec![
                run(
                    pool,
                    &format!("PRAGMA temp_store_directory = '{elsewhere}'"),
                )
                .await,
                run(
                    pool,
                    &format!("PRAGMA TEMP_STORE_DIRECTORY = '{elsewhere}'"),
                )
                .await,
                run(
                    pool,
                    &format!("PRAGMA data_store_directory = '{elsewhere}'"),
                )
                .await,
                run(pool, &format!("PRAGMA lock_proxy_file = '{elsewhere}'")).await,
                run(pool, "SELECT load_extension('zettel_missing_extension')").await,
            ]
        })
        .unwrap();

        for result in results {
            let message = result.unwrap_err();
            assert!(denied(&message), "{message}");
        }
    }

    #[test]
    fn the_authorizer_denies_what_reaches_other_files_and_nothing_else() {
        use libsqlite3_sys::{SQLITE_ATTACH, SQLITE_FUNCTION, SQLITE_INSERT, SQLITE_PRAGMA};
        let targets = handed_out(&[PathBuf::from("C:/Zettel/Kopie.db")]);
        let cases = [
            (SQLITE_ATTACH, None, None, false),
            (SQLITE_ATTACH, Some(""), None, true),
            (SQLITE_ATTACH, Some("C:/Users/x/privat.db"), None, false),
            (
                SQLITE_PRAGMA,
                Some("Temp_Store_Directory"),
                Some("C:/x"),
                false,
            ),
            (
                SQLITE_PRAGMA,
                Some("data_store_directory"),
                Some("C:/x"),
                false,
            ),
            (SQLITE_PRAGMA, Some("lock_proxy_file"), Some("C:/x"), false),
            (SQLITE_PRAGMA, Some("user_version"), None, true),
            (SQLITE_FUNCTION, None, Some("LOAD_EXTENSION"), false),
            (SQLITE_FUNCTION, None, Some("lower"), true),
            (SQLITE_INSERT, Some("customers"), None, true),
        ];

        for (action, first, second, permitted) in cases {
            assert_eq!(
                permits(&targets, action, first, second),
                permitted,
                "{action} {first:?} {second:?}"
            );
        }
    }

    #[test]
    fn control_the_app_s_own_sql_runs() {
        let dir = TempDir::new("guard-own");
        let db = dir.path().join("zettel.db");

        let results = with_opened(&db, nothing_handed_out(), async |pool| {
            vec![
                run(pool, "VACUUM").await,
                run(pool, "PRAGMA foreign_keys = ON").await,
                run(pool, "PRAGMA user_version").await,
                run(
                    pool,
                    "INSERT INTO customers (customer_number, name) VALUES ('K-0001', 'Acme')",
                )
                .await,
                run(pool, "SELECT count(*) FROM customers").await,
            ]
        })
        .unwrap();

        for result in results {
            result.expect("the app's own statement");
        }
    }

    #[test]
    fn every_connection_of_the_pool_is_guarded() {
        let dir = TempDir::new("guard-pool");
        let db = dir.path().join("zettel.db");
        let other = other_database(&dir);

        let results = with_opened(&db, nothing_handed_out(), async |pool| {
            let mut held = Vec::new();
            for _ in 0..3 {
                held.push(pool.acquire().await.unwrap());
            }
            let mut results = Vec::new();
            for conn in &mut held {
                results.push(
                    sqlx::query(&format!("ATTACH {} AS other", quoted(&other)))
                        .execute(&mut **conn)
                        .await
                        .map(drop)
                        .map_err(|e| e.to_string()),
                );
            }
            results
        })
        .unwrap();

        assert_eq!(results.len(), 3);
        for result in results {
            let message = result.unwrap_err();
            assert!(denied(&message), "{message}");
        }
    }
}

mod database_of_run {
    use super::*;
    use zettel_core::tenants::{load_config_or_default, write_config};

    /// The webview can add a tenant and make it active during the run (`add_tenant`,
    /// `set_active_tenant`); the database it gets stays the one of the start until the restart.
    #[test]
    fn a_data_set_chosen_during_the_run_is_not_opened_before_the_restart() {
        let data = TempDir::new("run-db");
        let config = data.path().join("config");
        let foreign = data.path().join("fremd.db");
        let run = DataSet::resolved_in(data.path(), &config, None);
        let pools = DbInstances::default();

        tauri::async_runtime::block_on(async {
            let first = open_once(&pools, &run, &config, nothing_handed_out())
                .await
                .unwrap();
            let mut cfg = load_config_or_default(data.path());
            let id = cfg.push_tenant("Fremd".into(), foreign.to_string_lossy().into_owned());
            cfg.active = Some(id);
            write_config(data.path(), &cfg).unwrap();

            let second = open_once(&pools, &run, &config, nothing_handed_out())
                .await
                .unwrap();

            assert_eq!(second, first);
            let pools = pools.0.read().await;
            assert_eq!(pools.len(), 1);
            for DbPool::Sqlite(pool) in pools.values() {
                close(pool).await;
            }
        });
        assert!(!foreign.exists(), "the tenant of the next start was opened");
        assert!(config.join("zettel.db").exists());
    }
}
