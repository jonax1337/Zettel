//! The migration registry, shared by the desktop app (tauri-plugin-sql) and `zettel-host migrate`.
//!
//! The app hands these to tauri-plugin-sql 2.6, which builds sqlx migrations with
//! `Migration::new(version, description, ReversibleUp, sql, no_tx = false)` and runs
//! `Migrator::run`. `migrate` does exactly the same, so `_sqlx_migrations` (version,
//! SHA-384 checksum of the SQL) is identical whichever side migrated the file.
use std::borrow::Cow;
use std::path::Path;

use sqlx::error::BoxDynError;
use sqlx::migrate::{Migration as SqlxMigration, MigrationSource, MigrationType, Migrator};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};

#[derive(Debug, Clone, Copy)]
pub struct MigrationDef {
    pub version: i64,
    pub description: &'static str,
    pub sql: &'static str,
}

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
    ]
}

/// The same conversion tauri-plugin-sql 2.6 does in its `MigrationSource for MigrationList`.
#[derive(Debug)]
struct Registry;

impl MigrationSource<'static> for Registry {
    fn resolve(
        self,
    ) -> futures_core::future::BoxFuture<'static, Result<Vec<SqlxMigration>, BoxDynError>> {
        Box::pin(async move {
            Ok(build_migrations()
                .into_iter()
                .map(|m| {
                    SqlxMigration::new(
                        m.version,
                        Cow::Borrowed(m.description),
                        MigrationType::ReversibleUp,
                        Cow::Borrowed(m.sql),
                        false,
                    )
                })
                .collect())
        })
    }
}

/// Brings `db` (created if missing) to the current schema. Returns the versions applied now.
pub fn migrate(db: &Path) -> Result<Vec<i64>, String> {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    rt.block_on(async {
        let mut conn = SqliteConnectOptions::new()
            .filename(db)
            .create_if_missing(true)
            .connect()
            .await
            .map_err(|e| e.to_string())?;
        let before: Vec<i64> = applied(&mut conn).await;
        let migrator = Migrator::new(Registry).await.map_err(|e| e.to_string())?;
        migrator.run(&mut conn).await.map_err(|e| e.to_string())?;
        let after = applied(&mut conn).await;
        conn.close().await.map_err(|e| e.to_string())?;
        Ok(after.into_iter().filter(|v| !before.contains(v)).collect())
    })
}

async fn applied(conn: &mut sqlx::SqliteConnection) -> Vec<i64> {
    sqlx::query_scalar("SELECT version FROM _sqlx_migrations WHERE success = 1 ORDER BY version")
        .fetch_all(conn)
        .await
        .unwrap_or_default()
}
