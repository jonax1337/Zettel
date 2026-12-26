//! `zettel-host serve --data <dir> [--documents <dir>] [--resources <dir>]`
//! `zettel-host migrate <db>`
//! `zettel-host apply-restore --data <dir> [--documents <dir>]`
//! `zettel-host tls-cert <dir>`
//!
//! `serve` answers host commands as JSON lines on stdin/stdout until stdin closes
//! (protocol in `lib.rs`). `--data` is the server's data directory; documents
//! default to `<data>/documents`, the cache to `<data>/cache`, the database
//! is `<data>/zettel.db` and what the server keeps for itself (a staged restore)
//! lies in `<data>/state`. `--documents` points elsewhere, for instance at a
//! desktop app's documents folder. `--resources` names the folder with the bundled
//! `sidecar/`, `kosit-validator/` and `jre/`; by default it is the folder
//! `zettel-host` lies in, where the server archive and image put them.
//!
//! `migrate` brings a database (created if missing) to the current schema with
//! the desktop app's migration registry and prints one JSON line,
//! `{"success": true, "applied": [<versions>], "latest": <version>}`; on failure
//! it prints the error to stderr and exits with 1.
//!
//! `apply-restore` applies the full restore that `stage_restore` staged: it moves the
//! staged database over `<data>/zettel.db` (the previous one stays as `zettel.db.bak`) and
//! restores the documents, and prints one JSON line,
//! `{"success": true, "applied": <bool>, "warnings": [<text>]}`. The server runs it with its
//! database closed, for a restore it runs itself and at startup, to finish one it stopped in the
//! middle of (only the admin's, once the data set as it was is saved: `server/src/backups.ts`);
//! `applied` is false when nothing was staged. A restore that cannot be applied prints
//! the error to stderr and exits with 1.
//!
//! A validation starts `zettel-host` once more, as the child process described in
//! `zettel_core::validator`.
//!
//! `tls-cert` writes a new self-signed certificate as `cert.pem` and `key.pem` into a directory and
//! fails, changing nothing, if one of them exists (`tls.rs`).

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use serde_json::json;
use zettel_core::{backup, migrations, tenants, validator};
use zettel_core::{Context, Documents};

mod tls;

/// The folders of the data directory that `zettel-host` uses (`server/src/data-dir.ts` creates them).
const STATE_DIR: &str = "state";
const CACHE_DIR: &str = "cache";

const USAGE: &str = "usage: zettel-host serve --data <dir> [--documents <dir>] [--resources <dir>]
       zettel-host migrate <db>
       zettel-host apply-restore --data <dir> [--documents <dir>]
       zettel-host tls-cert <dir>
       zettel-host --version";

fn context(args: &[String], beside_executable: Option<PathBuf>) -> Result<Context, String> {
    let mut data = None;
    let mut documents = None;
    let mut resources = None;
    let mut rest = args.iter();
    while let Some(flag) = rest.next() {
        let slot = match flag.as_str() {
            "--data" => &mut data,
            "--documents" => &mut documents,
            "--resources" => &mut resources,
            other => return Err(format!("unknown option {other:?}")),
        };
        let value = rest.next().ok_or_else(|| format!("{flag} needs a value"))?;
        *slot = Some(PathBuf::from(value));
    }
    let data: PathBuf = data.ok_or("--data is required")?;
    let data_dir = data.join(STATE_DIR);
    Ok(Context {
        database: tenants::active_db_file(&data_dir, &data),
        data_dir,
        cache_dir: data.join(CACHE_DIR),
        snapshot_dir: data.join(CACHE_DIR),
        documents: Documents::Fixed(documents.unwrap_or_else(|| data.join("documents"))),
        resource_dir: resources.or(beside_executable),
        config_dir: data,
    })
}

/// The report line of `migrate`; the Zettel server reads it (`server/src/zettel-host.ts`).
fn migrate_report(db: &Path) -> Result<String, String> {
    let applied = migrations::migrate(db)?;
    let latest = migrations::build_migrations().last().map(|m| m.version);
    Ok(json!({ "success": true, "applied": applied, "latest": latest }).to_string())
}

/// The report line of `apply-restore`; the Zettel server reads it (`server/src/zettel-host.ts`).
fn apply_restore_report(ctx: &Context) -> Result<String, String> {
    let outcome = backup::apply_pending_restore(ctx)?;
    Ok(
        json!({ "success": true, "applied": outcome.applied, "warnings": outcome.warnings })
            .to_string(),
    )
}

fn print_report(command: &str, report: Result<String, String>) -> ExitCode {
    match report {
        Ok(line) => {
            println!("{line}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("zettel-host {command}: {e}");
            ExitCode::FAILURE
        }
    }
}

fn executable_folder() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
}

fn main() -> ExitCode {
    if let Some(code) = validator::run_as_child() {
        return code;
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("--version") => {
            println!("zettel-host {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        Some("migrate") if args.len() == 2 => {
            print_report("migrate", migrate_report(Path::new(&args[1])))
        }
        Some("apply-restore") => match context(&args[1..], None) {
            Ok(ctx) => print_report("apply-restore", apply_restore_report(&ctx)),
            Err(e) => {
                eprintln!("zettel-host: {e}\n{USAGE}");
                ExitCode::from(2)
            }
        },
        Some("tls-cert") if args.len() == 2 => match tls::create_certificate(Path::new(&args[1])) {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => {
                eprintln!("zettel-host tls-cert: {e}");
                ExitCode::FAILURE
            }
        },
        Some("serve") => match context(&args[1..], executable_folder()) {
            Ok(ctx) => {
                let stdin = std::io::stdin().lock();
                let stdout = std::io::stdout().lock();
                match zettel_host::serve(&ctx, stdin, stdout) {
                    Ok(()) => ExitCode::SUCCESS,
                    Err(e) => {
                        eprintln!("zettel-host: {e}");
                        ExitCode::FAILURE
                    }
                }
            }
            Err(e) => {
                eprintln!("zettel-host: {e}\n{USAGE}");
                ExitCode::from(2)
            }
        },
        _ => {
            eprintln!("{USAGE}");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// sqlx releases a closed SQLite file on its worker thread, a moment after `close()` returned,
    /// and Windows refuses to remove the directory until then.
    fn remove_dir_all_retrying(dir: &Path) {
        for _ in 0..40 {
            if std::fs::remove_dir_all(dir).is_ok() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        eprintln!("could not remove temp dir {}", dir.display());
    }

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn the_data_directory_holds_documents_and_cache_unless_documents_point_elsewhere() {
        // The server keeps a staged restore in state/, its database next to it.
        let ctx = context(&args(&["--data", "/srv/zettel"]), None).unwrap();
        assert_eq!(ctx.data_dir, PathBuf::from("/srv/zettel/state"));
        assert_eq!(ctx.config_dir, PathBuf::from("/srv/zettel"));
        assert_eq!(ctx.snapshot_dir, PathBuf::from("/srv/zettel/cache"));
        assert_eq!(
            ctx.documents_root().unwrap(),
            PathBuf::from("/srv/zettel/documents")
        );
        assert_eq!(ctx.cache_dir, PathBuf::from("/srv/zettel/cache"));
        assert_eq!(ctx.resource_dir, None);

        let ctx = context(
            &args(&["--documents", "/home/a/Zettel", "--data", "/srv/z"]),
            None,
        )
        .unwrap();
        assert_eq!(
            ctx.documents_root().unwrap(),
            PathBuf::from("/home/a/Zettel")
        );
    }

    #[test]
    fn the_resources_are_the_folder_of_the_executable_unless_named() {
        let beside = Some(PathBuf::from("/opt/zettel"));

        let default = context(&args(&["--data", "/srv/z"]), beside.clone()).unwrap();
        let named = context(
            &args(&["--data", "/srv/z", "--resources", "/usr/share/zettel"]),
            beside,
        )
        .unwrap();

        assert_eq!(default.resource_dir, Some(PathBuf::from("/opt/zettel")));
        assert_eq!(named.resource_dir, Some(PathBuf::from("/usr/share/zettel")));
    }

    #[test]
    fn migrate_reports_the_applied_versions_and_the_latest_as_the_server_reads_them() {
        let dir = std::env::temp_dir().join(format!("zettel-host-migrate-{}", std::process::id()));
        // A leftover of an earlier process with the same PID must not be reused.
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir(&dir).unwrap();
        let db = dir.join("zettel.db");
        let latest = migrations::build_migrations().last().unwrap().version;

        let first: serde_json::Value = serde_json::from_str(&migrate_report(&db).unwrap()).unwrap();
        let again: serde_json::Value = serde_json::from_str(&migrate_report(&db).unwrap()).unwrap();
        remove_dir_all_retrying(&dir);

        assert_eq!(
            first,
            json!({ "success": true, "applied": (1..=latest).collect::<Vec<_>>(), "latest": latest })
        );
        assert_eq!(
            again,
            json!({ "success": true, "applied": [], "latest": latest })
        );
    }

    #[test]
    fn apply_restore_reports_what_it_did_as_the_server_reads_it() {
        let dir = std::env::temp_dir().join(format!("zettel-host-apply-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("state")).unwrap();
        let ctx = context(&args(&["--data", &dir.to_string_lossy()]), None).unwrap();

        let nothing_staged: serde_json::Value =
            serde_json::from_str(&apply_restore_report(&ctx).unwrap()).unwrap();
        // A restore that is staged but unreadable is an error, not a report.
        std::fs::create_dir_all(dir.join("state/pending_restore")).unwrap();
        std::fs::write(dir.join("state/RESTORE_PENDING"), b"pending").unwrap();
        std::fs::write(dir.join("state/restore_mode.json"), b"{ not json").unwrap();
        let unreadable = apply_restore_report(&ctx);
        let _ = std::fs::remove_dir_all(&dir);

        assert_eq!(
            nothing_staged,
            json!({ "success": true, "applied": false, "warnings": [] })
        );
        assert!(unreadable
            .unwrap_err()
            .starts_with("discarding the staged restore"));
    }

    #[test]
    fn the_folders_paths_are_checked_against_are_the_servers() {
        const RULES: &str = include_str!("../../../server/src/host-path-rules.json");
        let rules: serde_json::Value = serde_json::from_str(RULES).unwrap();
        let data = PathBuf::from("/srv/zettel");
        let named = |key: &str| data.join(rules["folders"][key].as_str().unwrap());

        let ctx = context(&args(&["--data", "/srv/zettel"]), None).unwrap();
        let folders = zettel_host::Folders::of(&ctx).unwrap();

        assert_eq!(folders.documents, named("documents"));
        assert_eq!(folders.cache, named("cache"));
        assert_eq!(folders.uploads, named("uploads"));
        assert_eq!(folders.desktop_uploads, named("desktopUploads"));
        assert_eq!(folders.archives, named("archives"));
        assert_eq!(folders.validator_work, named("validatorWork"));
        assert_eq!(folders.backups, named("backups"));
        assert_eq!(folders.state, named("state"));
        assert_eq!(folders.database, named("database"));
        assert_eq!(folders.tenants, named("tenants"));
    }

    #[test]
    fn missing_or_unknown_options_are_refused() {
        assert!(context(&args(&[]), None).is_err());
        assert!(context(&args(&["--data"]), None).is_err());
        assert!(context(&args(&["--data", "/x", "--db", "/y"]), None).is_err());
    }
}
