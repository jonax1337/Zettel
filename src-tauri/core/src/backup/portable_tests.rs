//! A backup moves between the desktop app and the server: one made by either side restores on
//! the other, encrypted or not (docs/server-und-mobile.md, 5.6). These tests use real SQLite files
//! at the current schema and real ZIPs; the two sides differ in where they keep their files (a
//! [`Context`] each), not in the format.

use rusqlite::Connection;

use super::*;
use crate::migrations;
use crate::testutil::TempDir;

/// One side of a backup: its [`Context`], database and documents root.
struct Machine {
    ctx: Context,
    database: PathBuf,
    documents: PathBuf,
    /// Where backups travel between the machines (a USB stick, a cloud drive).
    transfer: PathBuf,
}

impl Machine {
    /// The desktop app as on Linux: app data, app config and the user's documents folder apart.
    fn desktop(root: &Path) -> Self {
        let [data, config, documents_dir] =
            ["AppData", "AppConfig", "Dokumente"].map(|name| root.join(name));
        for dir in [&data, &config] {
            fs::create_dir_all(dir).unwrap();
        }
        Self {
            database: config.join("zettel.db"),
            documents: documents_dir.join("Zettel"),
            transfer: root.join("Austausch"),
            ctx: Context {
                snapshot_dir: data.clone(),
                data_dir: data,
                config_dir: config,
                cache_dir: root.join("AppCache"),
                resource_dir: None,
                documents: Documents::FollowActiveDataSet {
                    documents_dir: Some(documents_dir),
                },
            },
        }
    }

    /// The server as `zettel-host serve --data <dir>` sets it up.
    fn server(root: &Path) -> Self {
        let data = root.join("daten");
        fs::create_dir_all(data.join("state")).unwrap();
        Self {
            database: data.join("zettel.db"),
            documents: data.join("documents"),
            transfer: root.join("Austausch"),
            ctx: Context {
                data_dir: data.join("state"),
                config_dir: data.clone(),
                cache_dir: data.join("cache"),
                snapshot_dir: data.join("cache"),
                resource_dir: None,
                documents: Documents::Fixed(data.join("documents")),
            },
        }
    }

    /// A file below this side's documents root, with the separators of this system.
    fn document(&self, relative: &[&str]) -> PathBuf {
        let mut path = self.documents.clone();
        path.extend(relative);
        path
    }

    /// The machine this side's backup was made on is gone (or another one): its files are not there.
    fn retire(self) {
        fs::remove_dir_all(self.documents).unwrap();
    }

    fn connection(&self) -> Connection {
        Connection::open(&self.database).unwrap()
    }

    /// A real database at the current schema with an invoice `number` whose PDF lies below this
    /// side's documents root.
    fn with_invoice(self, number: &str) -> Self {
        let pdf = self
            .documents
            .join("Rechnungen")
            .join(format!("{number}.pdf"));
        write_file(&pdf, format!("PDF {number}").as_bytes());
        self.with_invoice_row(number, &pdf.to_string_lossy())
    }

    /// The same, with the path the row stores given as text, e.g. one of another system.
    fn with_invoice_row(self, number: &str, stored_pdf_path: &str) -> Self {
        migrations::migrate(&self.database).unwrap();
        let conn = self.connection();
        conn.execute(
            "INSERT OR IGNORE INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO invoices (number, customer_id, issue_date, due_date, status, total, pdf_path)
             VALUES (?1, 1, 1, 1, 'sent', 10000, ?2)",
            [number, stored_pdf_path],
        )
        .unwrap();
        drop(conn);
        self
    }

    /// The backup as the app writes it: a copy of the database by `VACUUM INTO`, then bundled.
    /// Returns the copy that was taken off this machine.
    fn write_backup(&self, name: &str, password: Option<&str>) -> PathBuf {
        let snapshot = snapshot_db_path(&self.ctx).unwrap();
        self.connection()
            .execute("VACUUM INTO ?1", [&snapshot])
            .unwrap();
        let target = auto_backup_target(&self.ctx, name).unwrap();
        bundle_backup(
            &self.ctx,
            &snapshot,
            &target,
            None,
            CURRENT_SCHEMA,
            password.map(str::to_string),
        )
        .unwrap();
        assert!(
            !Path::new(&snapshot).exists(),
            "bundling removes the snapshot"
        );
        let carried = self.transfer.join(name);
        write_file(&carried, &fs::read(target).unwrap());
        carried
    }

    /// A backup of this side's database at `target`, as `bundle_backup` writes it.
    fn bundle_to(&self, target: &Path) -> Result<String, String> {
        let snapshot = snapshot_db_path(&self.ctx).unwrap();
        self.connection()
            .execute("VACUUM INTO ?1", [&snapshot])
            .unwrap();
        bundle_backup(
            &self.ctx,
            &snapshot,
            &target.to_string_lossy(),
            None,
            CURRENT_SCHEMA,
            None,
        )
    }

    /// Stages and applies `zip` as a full restore.
    fn restore(&self, zip: &Path, password: Option<&str>) -> Result<RestoreOutcome, String> {
        stage_restore(
            &self.ctx,
            &zip.to_string_lossy(),
            None,
            password.map(str::to_string),
        )?;
        apply_pending_restore(&self.ctx)
    }

    /// Number and stored PDF path of every invoice.
    fn invoices(&self) -> Vec<(String, PathBuf)> {
        self.connection()
            .prepare("SELECT number, pdf_path FROM invoices ORDER BY id")
            .unwrap()
            .query_map([], |row| {
                Ok((row.get(0)?, PathBuf::from(row.get::<_, String>(1)?)))
            })
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    fn assert_sound(&self) {
        let conn = self.connection();
        let integrity: String = conn
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        let version: u32 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!((integrity.as_str(), version), ("ok", CURRENT_SCHEMA));
    }
}

fn write_file(path: &Path, content: &[u8]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, content).unwrap();
}

fn applied() -> RestoreOutcome {
    RestoreOutcome {
        applied: true,
        warnings: Vec::new(),
    }
}

#[test]
fn a_backup_of_the_desktop_app_restores_on_the_server() {
    let root = TempDir::new("portable-app-to-server");
    let app = Machine::desktop(root.path()).with_invoice("RE-2026-0001");
    let server = Machine::server(root.path()).with_invoice("RE-2026-0099");
    let zip = app.write_backup("manual.zip", None);
    app.retire();

    assert_eq!(server.restore(&zip, None), Ok(applied()));

    let own_pdf = server.document(&["Rechnungen", "RE-2026-0001.pdf"]);
    assert_eq!(
        server.invoices(),
        [("RE-2026-0001".to_string(), own_pdf.clone())]
    );
    assert_eq!(fs::read(own_pdf).unwrap(), b"PDF RE-2026-0001");
    server.assert_sound();
    // The server's previous database stays beside it, and nothing stays staged.
    let previous = Connection::open(server.database.with_extension("db.bak")).unwrap();
    let number: String = previous
        .query_row("SELECT number FROM invoices", [], |row| row.get(0))
        .unwrap();
    assert_eq!(number, "RE-2026-0099");
    assert!(!server.ctx.data_dir.join(PENDING_MARKER).exists());
    assert!(!server.ctx.data_dir.join(PENDING_DIR).exists());
}

#[test]
fn a_backup_of_the_server_restores_in_the_desktop_app() {
    let root = TempDir::new("portable-server-to-app");
    let server = Machine::server(root.path()).with_invoice("RE-2026-0002");
    let app = Machine::desktop(root.path());
    let zip = server.write_backup("auto-mon.zip", None);
    server.retire();

    assert_eq!(app.restore(&zip, None), Ok(applied()));

    let own_pdf = app.document(&["Rechnungen", "RE-2026-0002.pdf"]);
    assert_eq!(
        app.invoices(),
        [("RE-2026-0002".to_string(), own_pdf.clone())]
    );
    assert_eq!(fs::read(own_pdf).unwrap(), b"PDF RE-2026-0002");
    app.assert_sound();
}

#[test]
fn an_encrypted_backup_restores_either_way_and_only_with_its_password() {
    let root = TempDir::new("portable-encrypted");
    let app = Machine::desktop(root.path()).with_invoice("RE-2026-0003");
    let server = Machine::server(root.path());
    let zip = app.write_backup("manual.zip", Some("geheim"));
    assert!(fs::read(&zip).unwrap().starts_with(crypto::MAGIC));

    assert_eq!(server.restore(&zip, None), Err(PASSWORD_REQUIRED.into()));
    assert!(server
        .restore(&zip, Some("falsch"))
        .unwrap_err()
        .contains("Falsches Passwort"));
    assert!(
        !server.database.exists(),
        "a refused backup changes nothing"
    );
    assert!(!server.ctx.data_dir.join(PENDING_MARKER).exists());
    assert!(!server.ctx.data_dir.join(DECRYPTED_TMP_FILE).exists());
    assert_eq!(server.restore(&zip, Some("geheim")), Ok(applied()));
    assert_eq!(server.invoices()[0].0, "RE-2026-0003");

    let back = server.write_backup("auto-tue.zip", Some("noch geheimer"));
    let other_app = Machine::desktop(&root.path().join("zweiter-rechner"));
    assert_eq!(
        other_app.restore(&back, Some("noch geheimer")),
        Ok(applied())
    );
    assert_eq!(other_app.invoices()[0].0, "RE-2026-0003");
    other_app.assert_sound();
}

#[test]
fn a_restore_for_the_server_is_staged_in_its_state_folder_and_applied_to_its_database() {
    let root = TempDir::new("portable-server-staging");
    let app = Machine::desktop(root.path()).with_invoice("RE-2026-0004");
    let server = Machine::server(root.path());
    let zip = app.write_backup("manual.zip", None);

    stage_restore(&server.ctx, &zip.to_string_lossy(), None, None).unwrap();

    let state = server.database.parent().unwrap().join("state");
    assert!(state.join(PENDING_MARKER).is_file());
    assert!(state.join(PENDING_DIR).join(DB_ENTRY).is_file());
    assert!(
        !server.database.exists(),
        "staging leaves the database alone"
    );

    apply_pending_restore(&server.ctx).unwrap();

    assert!(server.database.is_file());
    assert!(!state.join(PENDING_MARKER).exists());
}

#[test]
fn rows_with_the_pdf_path_of_another_system_point_at_the_restored_files() {
    let root = TempDir::new("portable-foreign-paths");
    let app = Machine::desktop(root.path())
        .with_invoice_row(
            "RE-2026-0005",
            r"C:\Users\Jonas\Documents\Zettel\Rechnungen\2026\RE-5.pdf",
        )
        .with_invoice_row(
            "RE-2026-0006",
            "/home/jonas/Zettel/Rechnungen/2026/RE-6.pdf",
        );
    write_file(&app.documents.join("Rechnungen/2026/RE-5.pdf"), b"five");
    write_file(&app.documents.join("Rechnungen/2026/RE-6.pdf"), b"six");
    let server = Machine::server(root.path());
    let zip = app.write_backup("manual.zip", None);
    app.retire();

    server.restore(&zip, None).unwrap();

    let restored = |name: &str| server.document(&["Rechnungen", "2026", name]);
    assert_eq!(
        server.invoices(),
        [
            ("RE-2026-0005".to_string(), restored("RE-5.pdf")),
            ("RE-2026-0006".to_string(), restored("RE-6.pdf")),
        ]
    );
    assert_eq!(fs::read(restored("RE-5.pdf")).unwrap(), b"five");
}

fn stored(path: &str) -> StoredPdf {
    StoredPdf {
        table: "invoices",
        rowid: 1,
        path: PathBuf::from(path),
        dir: "Rechnungen",
    }
}

#[test]
fn a_stored_path_never_leads_out_of_the_documents_folder() {
    let root = Path::new("neuer-root");
    // On Windows a segment with a drive ("C:", "C:RE.pdf") would replace the whole path when joined.
    for stored_path in [
        r"C:\x\Rechnungen\C:\RE-7.pdf",
        r"C:\x\Rechnungen\C:RE-8.pdf",
        "/a/Rechnungen/D:/RE-9.pdf",
        "/a/Rechnungen/../RE-10.pdf",
    ] {
        let restored = stored(stored_path).restored_path(root);
        assert!(
            restored
                .as_ref()
                .is_none_or(|path| path.starts_with(root.join("Rechnungen"))),
            "{stored_path}: {restored:?}"
        );
    }
}

#[test]
fn a_stored_path_is_split_at_both_separators_wherever_it_comes_from() {
    let root = Path::new("neuer-root");
    let below = |relative: &[&str]| {
        let mut path = root.join("Rechnungen");
        path.extend(relative);
        Some(path)
    };
    let cases = [
        (
            r"C:\Users\x\Zettel\Rechnungen\2026\RE-1.pdf",
            below(&["2026", "RE-1.pdf"]),
        ),
        (
            "/srv/zettel/documents/Rechnungen/2026/RE-2.pdf",
            below(&["2026", "RE-2.pdf"]),
        ),
        (r"D:\alt/Rechnungen\RE-3.pdf", below(&["RE-3.pdf"])),
        // The nearest folder of that name counts, as it does for a path of this system.
        (
            "/a/Rechnungen/Archiv/Rechnungen/RE-4.pdf",
            below(&["RE-4.pdf"]),
        ),
        // No folder of that name: the layout is lost, the file name is kept.
        (r"E:\Belege\RE-5.pdf", below(&["RE-5.pdf"])),
        // A path that climbs out of the documents root is not followed.
        ("/a/Rechnungen/../../etc/RE-6.pdf", None),
        ("", None),
    ];
    for (stored_path, expected) in cases {
        assert_eq!(
            stored(stored_path).restored_path(root),
            expected,
            "{stored_path}"
        );
    }
}

#[test]
fn applying_with_nothing_staged_changes_nothing() {
    let root = TempDir::new("portable-nothing-staged");
    let server = Machine::server(root.path()).with_invoice("RE-2026-0007");

    assert_eq!(
        apply_pending_restore(&server.ctx),
        Ok(RestoreOutcome::default())
    );

    assert_eq!(server.invoices()[0].0, "RE-2026-0007");
}

#[test]
fn a_restore_without_a_documents_folder_still_replaces_the_database_and_says_so() {
    let root = TempDir::new("portable-no-documents");
    let app = Machine::desktop(root.path()).with_invoice("RE-2026-0008");
    let mut other = Machine::desktop(&root.path().join("ohne-dokumente"));
    other.ctx.documents = Documents::FollowActiveDataSet {
        documents_dir: None,
    };
    let zip = app.write_backup("manual.zip", None);

    let outcome = other.restore(&zip, None).unwrap();

    assert!(outcome.applied);
    assert_eq!(
        outcome.warnings,
        ["documents dir unavailable, PDFs not restored"]
    );
    assert_eq!(other.invoices()[0].0, "RE-2026-0008");
}

#[test]
fn a_restore_that_cannot_place_the_database_is_an_error_that_keeps_the_staging() {
    let root = TempDir::new("portable-unplaceable");
    let app = Machine::desktop(root.path()).with_invoice("RE-2026-0009");
    let server = Machine::server(root.path());
    let zip = app.write_backup("manual.zip", None);
    // The database of the server lies below a file, so nothing can be created there.
    let blocker = root.path().join("keine-datei");
    fs::write(&blocker, b"x").unwrap();
    let mut broken = Machine::server(root.path());
    broken.ctx.config_dir = blocker;

    let error = broken.restore(&zip, None).unwrap_err();

    assert!(error.contains("keeping the staged restore"), "{error}");
    assert!(server.ctx.data_dir.join(PENDING_MARKER).exists());
    assert!(!server.database.exists());
}

#[test]
fn a_staged_restore_nobody_can_read_is_dropped_and_reported() {
    let root = TempDir::new("portable-unreadable");
    let server = Machine::server(root.path());
    fs::create_dir_all(server.ctx.data_dir.join(PENDING_DIR)).unwrap();
    fs::write(server.ctx.data_dir.join(PENDING_MARKER), b"pending").unwrap();
    fs::write(server.ctx.data_dir.join(RESTORE_MODE_FILE), b"{ not json").unwrap();

    let error = apply_pending_restore(&server.ctx).unwrap_err();

    assert!(
        error.starts_with("discarding the staged restore"),
        "{error}"
    );
    assert!(!server.ctx.data_dir.join(PENDING_MARKER).exists());
}

fn zip_entry_names(zip: &Path) -> Vec<String> {
    let mut archive = ZipArchive::new(File::open(zip).unwrap()).unwrap();
    let mut names: Vec<String> = (0..archive.len())
        .map(|i| archive.by_index(i).unwrap().name().unwrap().to_string())
        .collect();
    names.sort();
    names
}

#[test]
fn a_backup_of_the_server_carries_no_file_outside_its_documents_folder() {
    let dir = TempDir::new("portable-server-outside");
    // A connected desktop app can store any path in a row, here the server's TLS key.
    let key = dir.path().join("daten/state/tls/key.pem");
    write_file(&key, b"PRIVATE KEY");
    let server = Machine::server(dir.path())
        .with_invoice("RE-2026-0001")
        .with_invoice_row("RE-2026-0002", &key.to_string_lossy());

    let zip = server.write_backup("server.zip", None);

    assert_eq!(
        zip_entry_names(&zip),
        ["Rechnungen/RE-2026-0001.pdf", "manifest.json", "zettel.db"]
    );
}

#[test]
fn a_backup_of_the_desktop_app_carries_a_pdf_it_references_outside_its_documents_root() {
    let dir = TempDir::new("portable-desktop-outside");
    // Written before the documents root moved (another tenant, a cloud drive).
    let earlier = dir.path().join("Alt/Zettel/Rechnungen/RE-2026-0002.pdf");
    write_file(&earlier, b"PDF RE-2026-0002");
    let desktop = Machine::desktop(dir.path())
        .with_invoice("RE-2026-0001")
        .with_invoice_row("RE-2026-0002", &earlier.to_string_lossy());

    let zip = desktop.write_backup("desktop.zip", None);

    assert_eq!(
        zip_entry_names(&zip),
        [
            "Rechnungen/RE-2026-0001.pdf",
            "Rechnungen/RE-2026-0002.pdf",
            "manifest.json",
            "zettel.db"
        ]
    );
}

#[test]
fn the_server_puts_its_backups_into_its_documents_folder_or_nowhere() {
    let dir = TempDir::new("portable-server-backups-folder");
    let server = Machine::server(dir.path());
    // A file where the folder belongs: the server cannot create it.
    write_file(&server.document(&[BACKUPS_DIR]), b"kein Ordner");

    let err = auto_backup_target(&server.ctx, "pre-wipe.zip").unwrap_err();

    assert!(err.contains("Backup-Ordner"), "{err}");
    assert!(!server.ctx.data_dir.join(BACKUPS_DIR).exists());
}

#[test]
fn the_desktop_app_falls_back_to_its_data_folder_when_its_backups_folder_cannot_be_made() {
    let dir = TempDir::new("portable-desktop-backups-folder");
    let desktop = Machine::desktop(dir.path());
    write_file(&desktop.document(&[BACKUPS_DIR]), b"kein Ordner");

    let target = auto_backup_target(&desktop.ctx, "pre-wipe.zip").unwrap();

    assert_eq!(
        PathBuf::from(target),
        desktop.ctx.data_dir.join(BACKUPS_DIR).join("pre-wipe.zip")
    );
}

#[test]
fn a_backup_of_its_own_never_replaces_one_of_the_same_name_but_a_weekday_slot_does() {
    let dir = TempDir::new("portable-backup-names");
    let server = Machine::server(dir.path());
    for name in ["pre-restore-2026-12-07_12-00-00.zip", "auto-mon.zip"] {
        write_file(&server.document(&[BACKUPS_DIR, name]), b"vorhanden");
    }
    let target = |name| PathBuf::from(auto_backup_target(&server.ctx, name).unwrap());

    assert_eq!(
        target("pre-restore-2026-12-07_12-00-00.zip"),
        server.document(&[BACKUPS_DIR, "pre-restore-2026-12-07_12-00-00-2.zip"])
    );
    assert_eq!(
        target("auto-mon.zip"),
        server.document(&[BACKUPS_DIR, "auto-mon.zip"])
    );
}

#[test]
fn the_server_never_replaces_a_backup_that_appeared_while_it_wrote_its_own() {
    let dir = TempDir::new("portable-server-publish");
    let server = Machine::server(dir.path());
    let target = server.document(&[BACKUPS_DIR, "manual-2026-12-07_12-00-00.zip"]);
    // The desktop app (companion mode) wrote a file of that name after the name was chosen.
    write_file(&target, b"von der App");

    let err = server.bundle_to(&target).unwrap_err();

    assert!(err.contains("gibt es schon"), "{err}");
    assert_eq!(fs::read(&target).unwrap(), b"von der App");
    assert!(!with_suffix(&target, PARTIAL_BACKUP_SUFFIX).exists());
}

#[test]
fn the_weekday_slot_and_a_file_picked_in_the_app_are_replaced() {
    let dir = TempDir::new("portable-replace");
    let server = Machine::server(dir.path().join("server").as_path());
    let desktop = Machine::desktop(dir.path().join("app").as_path());
    let slot = server.document(&[BACKUPS_DIR, "auto-mon.zip"]);
    let picked = desktop.transfer.join("mein-backup.zip");
    for old in [&slot, &picked] {
        write_file(old, b"alt");
    }

    server.bundle_to(&slot).unwrap();
    desktop.bundle_to(&picked).unwrap();

    for replaced in [&slot, &picked] {
        assert_eq!(&fs::read(replaced).unwrap()[..2], b"PK");
    }
}
