//! The migration registry, shared by the desktop app (tauri-plugin-sql) and
//! `zettel-host migrate`.
//!
//! The app hands these to tauri-plugin-sql 2.6, which turns each into
//! `sqlx::migrate::Migration::new(version, description, ReversibleUp, sql,
//! no_tx = false)` and runs a `Migrator` over a pool. [`migrate`] does the
//! same, so `_sqlx_migrations` (version, description, SHA-384 checksum of the
//! SQL) is identical whichever side migrated a file. That is why `sqlx` is
//! pinned to the version the plugin pulls: a new plugin with a new sqlx must
//! move this crate along (docs/server-und-mobile.md, "Risiken").

use std::borrow::Cow;
use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

use futures_core::future::BoxFuture;
use rusqlite::{OpenFlags, OptionalExtension};
use sqlx::error::BoxDynError;
use sqlx::migrate::{MigrateDatabase, Migration, MigrationSource, MigrationType, Migrator};
use sqlx::sqlite::SqlitePool;
use sqlx::Sqlite;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MigrationDef {
    /// `PRAGMA user_version` the migration sets; the highest must equal
    /// `CURRENT_SCHEMA` in `src-tauri/core/src/backup.rs`.
    pub version: i64,
    pub description: &'static str,
    pub sql: &'static str,
}

/// `(version, description, file name without `.sql` in src/lib/db/migrations)`.
macro_rules! up_migrations {
    ($(($version:expr, $description:expr, $file:expr)),+ $(,)?) => {
        vec![$(MigrationDef {
            version: $version,
            description: $description,
            sql: include_str!(concat!("../../../src/lib/db/migrations/", $file, ".sql")),
        }),+]
    };
}

pub fn build_migrations() -> Vec<MigrationDef> {
    up_migrations![
        (1, "initial_schema", "0000_initial"),
        (2, "invoices", "0001_invoices"),
        (3, "zugferd_profile", "0002_zugferd_profile"),
        (4, "reverse_charge", "0003_reverse_charge"),
        (5, "recurring_invoices", "0004_recurring_invoices"),
        (6, "offers", "0005_offers"),
        (7, "credit_notes", "0006_credit_notes"),
        (8, "pdf_theme", "0007_pdf_theme"),
        (9, "reverse_charge_type", "0008_reverse_charge_type"),
        (10, "expenses", "0009_expenses"),
        (11, "reminders", "0010_reminders"),
        (12, "validation_status", "0011_validation_status"),
        (13, "v0.10_flexibility", "0012_v0.10_flexibility"),
        (14, "v0.10_cleanup", "0013_v0.10_cleanup"),
        (15, "v0.11_tax_profile", "0014_v0.11_tax_profile"),
        (16, "v0.11_pauschal_mode", "0015_v0.11_pauschal_mode"),
        (17, "v0.11_tax_prepayments", "0016_v0.11_tax_prepayments"),
        (18, "v0.11_other_income", "0017_v0.11_other_income"),
        (
            19,
            "v0.11_fix_storno_eur_total",
            "0018_v0.11_fix_storno_eur_total"
        ),
        (20, "v0.12_service_periods", "0019_v0.12_service_periods"),
        (21, "v0.14_catalog", "0020_v0.14_catalog"),
        (22, "v0.14_skonto", "0021_v0.14_skonto"),
        (23, "v0.15_partial_payments", "0022_v0.15_partial_payments"),
        (24, "v0.15_auto_backup", "0023_v0.15_auto_backup"),
        (25, "v0.16_pdf_language", "0024_v0.16_pdf_language"),
        (
            26,
            "v0.16_expense_categories",
            "0025_v0.16_expense_categories"
        ),
        (27, "v0.22_tax_options", "0026_v0.22_tax_options"),
        (28, "v0.23_lifecycle", "0027_v0.23_lifecycle"),
        (29, "v0.24_mail_xrechnung", "0028_v0.24_mail_xrechnung"),
        (30, "v0.24_gobd_audit", "0029_v0.24_gobd_audit"),
        (31, "v0.24_euer_mapping", "0030_v0.24_euer_mapping"),
        (32, "v0.24_time_tracking", "0031_v0.24_time_tracking"),
        (33, "v0.24_pdf_renderer", "0032_v0.24_pdf_renderer"),
        (
            34,
            "v0.27_kleinunternehmer_periods",
            "0033_v0.27_kleinunternehmer_periods"
        ),
        (
            35,
            "v0.27_expense_category_audit",
            "0034_v0.27_expense_category_audit"
        ),
        (36, "v0.27_transactions", "0035_v0.27_transactions"),
        (37, "v0.27_flat_rates", "0036_v0.27_flat_rates"),
        (
            38,
            "v0.27_builtin_category_accounts",
            "0037_v0.27_builtin_category_accounts"
        ),
        (39, "v0.27_assets", "0038_v0.27_assets"),
        (40, "v0.27_bank", "0039_v0.27_bank"),
        (41, "v0.27_vat_filings", "0040_v0.27_vat_filings"),
        (42, "v0.27_annual_filings", "0041_v0.27_annual_filings"),
        (
            43,
            "v0.27_expense_supply_kind",
            "0042_v0.27_expense_supply_kind"
        ),
        (
            44,
            "v0.27_vat_deadline_extension",
            "0043_v0.27_vat_deadline_extension"
        ),
        (45, "v0.27_zm_filings", "0044_v0.27_zm_filings"),
        (
            46,
            "v0.27_recurring_expenses",
            "0045_v0.27_recurring_expenses"
        ),
        (
            47,
            "v0.27_transaction_documents",
            "0046_v0.27_transaction_documents"
        ),
        (48, "v0.27_bank_statements", "0047_v0.27_bank_statements"),
        (
            49,
            "v0.27_expense_discounts",
            "0048_v0.27_expense_discounts"
        ),
        (50, "v0.28_audit_offers", "0049_v0.28_audit_offers"),
        (
            51,
            "v0.28_reverse_charge_rate",
            "0050_v0.28_reverse_charge_rate"
        ),
        (
            52,
            "v0.29_asset_private_use",
            "0051_v0.29_asset_private_use"
        ),
        (53, "v0.29_elster_company", "0052_v0.29_elster_company"),
        (54, "v0.30_client_ops", "0053_v0.30_client_ops"),
    ]
}

/// The conversion tauri-plugin-sql 2.6 does in `MigrationSource for MigrationList`.
#[derive(Debug)]
struct Registry;

impl MigrationSource<'static> for Registry {
    fn resolve(self) -> BoxFuture<'static, Result<Vec<Migration>, BoxDynError>> {
        Box::pin(async move { Ok(build_migrations().into_iter().map(sqlx_migration).collect()) })
    }
}

fn sqlx_migration(m: MigrationDef) -> Migration {
    Migration::new(
        m.version,
        Cow::Borrowed(m.description),
        MigrationType::ReversibleUp,
        Cow::Borrowed(m.sql),
        false,
    )
}

/// Brings the database at `db` to the current schema and returns the versions
/// applied now. Creates and connects like the plugin's `DbPool::connect`: a
/// missing file is made by sqlx's `create_database`, which puts a new file in
/// journal mode `wal`; an existing file keeps its mode. The pool has sqlx's
/// defaults (foreign keys on, 5 s busy timeout).
pub fn migrate(db: &Path) -> Result<Vec<i64>, String> {
    let url = format!("sqlite:{}", db.display());
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    runtime.block_on(async {
        // As the plugin's `ensure_database`: when the check fails, creating reports the error.
        if !Sqlite::database_exists(&url).await.unwrap_or(false) {
            Sqlite::create_database(&url)
                .await
                .map_err(|e| e.to_string())?;
        }
        let pool = SqlitePool::connect(&url).await.map_err(|e| e.to_string())?;
        let result = async {
            let before = applied(&pool).await?;
            let migrator = Migrator::new(Registry).await.map_err(|e| e.to_string())?;
            migrator.run(&pool).await.map_err(|e| e.to_string())?;
            let after = applied(&pool).await?;
            Ok(after.into_iter().filter(|v| !before.contains(v)).collect())
        }
        .await;
        pool.close().await;
        result
    })
}

/// The first bytes of every SQLite database file.
const SQLITE_HEADER: &[u8; 16] = b"SQLite format 3\0";

/// Whether the file at `db` is a database of Zettel's: an SQLite file by its header whose bookkeeping
/// records Zettel's first migration (version 1 with its checksum), read without writing to it. Every
/// sqlx program keeps `_sqlx_migrations` and many set `user_version`, so neither alone says Zettel.
/// [`migrate`] writes every migration into any SQLite file it is given, so a file the desktop app is
/// to migrate at every start is checked with this first.
pub fn is_zettel_database(db: &Path) -> Result<bool, String> {
    let mut header = [0u8; SQLITE_HEADER.len()];
    match File::open(db).and_then(|mut file| file.read_exact(&mut header)) {
        Ok(()) if &header == SQLITE_HEADER => {}
        Ok(()) => return Ok(false),
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(false),
        Err(e) => return Err(e.to_string()),
    }
    let conn = rusqlite::Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    let bookkeeping: bool = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !bookkeeping {
        return Ok(false);
    }
    let first: Option<Vec<u8>> = conn
        .query_row(
            "SELECT checksum FROM _sqlx_migrations WHERE version = 1 AND success = 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(first.as_deref() == Some(first_migration_checksum().as_ref()))
}

fn first_migration_checksum() -> Cow<'static, [u8]> {
    let first = build_migrations()
        .into_iter()
        .next()
        .expect("the registry starts with migration 1");
    sqlx_migration(first).checksum
}

/// Versions recorded as applied; none before the first migration created the table.
async fn applied(pool: &SqlitePool) -> Result<Vec<i64>, String> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations')",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;
    if !exists {
        return Ok(Vec::new());
    }
    sqlx::query_scalar("SELECT version FROM _sqlx_migrations WHERE success = 1 ORDER BY version")
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use sqlx::sqlite::SqliteConnectOptions;

    #[test]
    fn a_migrated_file_is_a_zettel_database() {
        let dir = TempDir::new("zettel-database-migrated");
        let db = dir.path().join("zettel.db");
        migrate(&db).unwrap();

        assert_eq!(is_zettel_database(&db), Ok(true));
    }

    #[test]
    fn another_sqlite_file_or_a_file_of_another_kind_is_none_and_stays_unchanged() {
        let dir = TempDir::new("zettel-database-foreign");
        let foreign = dir.path().join("fremd.sqlite");
        rusqlite::Connection::open(&foreign)
            .unwrap()
            .execute_batch("CREATE TABLE notes (text TEXT); INSERT INTO notes VALUES ('x');")
            .unwrap();
        let before = std::fs::read(&foreign).unwrap();
        let receipt = dir.path().join("beleg.pdf");
        std::fs::write(&receipt, b"%PDF-1.7 ein Beleg").unwrap();
        let empty = dir.path().join("leer.db");
        std::fs::write(&empty, b"").unwrap();

        assert_eq!(is_zettel_database(&foreign), Ok(false));
        assert_eq!(std::fs::read(&foreign).unwrap(), before);
        assert_eq!(is_zettel_database(&receipt), Ok(false));
        assert_eq!(is_zettel_database(&empty), Ok(false));
        assert!(is_zettel_database(&dir.path().join("fehlt.db")).is_err());
    }

    #[test]
    fn another_programs_database_with_a_schema_version_or_sqlx_bookkeeping_is_none() {
        let dir = TempDir::new("zettel-database-other-program");
        let versioned = dir.path().join("versioniert.sqlite");
        rusqlite::Connection::open(&versioned)
            .unwrap()
            .execute_batch("CREATE TABLE notes (text TEXT); PRAGMA user_version = 3;")
            .unwrap();
        // What another sqlx program leaves: the same bookkeeping, its own first migration.
        let other_sqlx = dir.path().join("sqlx.sqlite");
        let first = &build_migrations()[0];
        rusqlite::Connection::open(&other_sqlx)
            .unwrap()
            .execute_batch(
                "CREATE TABLE _sqlx_migrations (version BIGINT PRIMARY KEY, description TEXT NOT NULL,
                     installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, success BOOLEAN NOT NULL,
                     checksum BLOB NOT NULL, execution_time BIGINT NOT NULL);
                 INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
                     VALUES (1, 'initial_schema', 1, x'00ff', 0);
                 PRAGMA user_version = 1;",
            )
            .unwrap();
        // Control: the same bookkeeping with Zettel's checksum.
        let zettels = dir.path().join("zettel.sqlite");
        std::fs::copy(&other_sqlx, &zettels).unwrap();
        rusqlite::Connection::open(&zettels)
            .unwrap()
            .execute(
                "UPDATE _sqlx_migrations SET checksum = ?1 WHERE version = ?2",
                (first_migration_checksum().as_ref(), first.version),
            )
            .unwrap();

        assert_eq!(is_zettel_database(&versioned), Ok(false));
        assert_eq!(is_zettel_database(&other_sqlx), Ok(false));
        assert_eq!(is_zettel_database(&zettels), Ok(true));
    }

    #[test]
    fn migration_versions_are_contiguous_from_one() {
        let versions: Vec<i64> = build_migrations().iter().map(|m| m.version).collect();
        let expected: Vec<i64> = (1..=versions.len() as i64).collect();
        assert_eq!(versions, expected);
    }

    /// What a backup may carry: the newest migration is the newest schema the restore accepts.
    #[test]
    fn the_newest_migration_is_the_backup_schema() {
        assert_eq!(
            build_migrations().last().map(|m| m.version),
            Some(i64::from(crate::backup::CURRENT_SCHEMA))
        );
    }

    /// A file without its line in `build_migrations()` would never run, and the
    /// checks above, which start from the registry, could not see it.
    #[test]
    fn every_migration_file_is_registered() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/lib/db/migrations");
        let files = std::fs::read_dir(&dir)
            .unwrap()
            .filter(|entry| {
                let path = entry.as_ref().unwrap().path();
                path.extension().is_some_and(|ext| ext == "sql")
            })
            .count();
        assert_eq!(
            files,
            build_migrations().len(),
            "a migration in {} is missing from build_migrations()",
            dir.display()
        );
    }

    #[test]
    fn migrations_set_the_user_version_matching_their_registry_version() {
        for migration in build_migrations() {
            let pragma = format!("PRAGMA user_version = {};", migration.version);
            let sets_other_version =
                migration.sql.contains("PRAGMA user_version") && !migration.sql.contains(&pragma);
            assert!(
                !sets_other_version,
                "migration {} ({}) sets a different user_version",
                migration.version, migration.description
            );
        }
    }

    fn pragma(db: &Path, name: &str) -> String {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let pool = SqlitePool::connect_with(SqliteConnectOptions::new().filename(db))
                .await
                .unwrap();
            let row: (String,) = sqlx::query_as(&format!("SELECT CAST(({}) AS TEXT)", name))
                .fetch_one(&pool)
                .await
                .unwrap();
            pool.close().await;
            row.0
        })
    }

    #[test]
    fn migrate_brings_a_new_file_to_the_latest_schema_and_then_finds_nothing_to_do() {
        let dir = TempDir::new("migrate");
        let db = dir.path().join("zettel.db");
        let latest = build_migrations().last().unwrap().version;

        let applied = migrate(&db).unwrap();
        assert_eq!(applied, (1..=latest).collect::<Vec<_>>());
        assert_eq!(
            pragma(&db, "SELECT user_version FROM pragma_user_version"),
            latest.to_string()
        );
        assert_eq!(
            pragma(&db, "SELECT journal_mode FROM pragma_journal_mode"),
            "wal"
        );

        assert!(migrate(&db).unwrap().is_empty());
    }
}
