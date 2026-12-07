//! The database the webview works on while the app keeps its data itself. Rust opens it, not the
//! webview: the SQL plugin's `load` opens any `sqlite:` URL it is given (a file anywhere, or on a share,
//! which Windows answers with the user's NTLM credentials), so the webview has no `load`
//! (`capabilities/default.json`). It asks `open_database` for the database of this run and sends the key
//! it gets with the plugin's `select` and `execute`. Which database that is Rust settles before the app
//! is built (`DatabaseOfRun`): a data set chosen during the run, by a command of the webview, takes
//! effect at the next start, so the webview cannot have Rust open another file now. A connected app has
//! no SQL plugin at all (`lib.rs`), so this command fails there.
//!
//! Every connection of that pool carries an authorizer that keeps SQL from reaching other files: no
//! `ATTACH` but of an empty place Rust handed out for a copy of the database (`VACUUM INTO` attaches its
//! target underneath, so the backup snapshot and a new tenant database chosen in Rust's dialog stay
//! possible), no
//! pragma that moves SQLite's own files elsewhere, no `load_extension` (sqlx leaves extension loading
//! off anyway). The database itself stays the webview's: arbitrary SQL on it remains possible.

use std::ffi::{c_char, c_int, c_void, CStr};
use std::fs;
use std::io;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::Arc;

use libsqlite3_sys::{
    sqlite3_set_authorizer, SQLITE_ATTACH, SQLITE_DENY, SQLITE_FUNCTION, SQLITE_OK, SQLITE_PRAGMA,
};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection, SqlitePool, SqlitePoolOptions};
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_sql::{DbInstances, DbPool};
use zettel_core::tenants::resolve_active_url;

use crate::paths::{app_config_dir, context};
use crate::tenants::TenantDatabases;

pub(crate) const NO_LOCAL_DATABASE: &str =
    "Verbunden arbeitet Zettel mit den Daten des Zettel Servers und öffnet keine Datenbank auf diesem Rechner.";

/// Pragmas that point SQLite's own files elsewhere: its temporary files, relative database files, and
/// the lock file of a build with `SQLITE_ENABLE_LOCKING_STYLE` (macOS); the authorizer is asked
/// before SQLite looks the pragma up, so it denies the last one in every build.
const MOVES_FILES: &[&str] = &[
    "temp_store_directory",
    "data_store_directory",
    "lock_proxy_file",
];

const NO_DATA_FOLDER: &str = "Kein App-Datenordner ermittelbar.";

/// Whether a copy of the database may be written to a path; asked for every `ATTACH`.
pub(crate) struct CopyTargets(Box<dyn Fn(&Path) -> bool + Send + Sync>);

/// The `sqlite:` URL of the active data set (sandbox, tenant or default) as it stood when the app
/// started; `None` without an app data folder.
pub(crate) struct DatabaseOfRun(Option<String>);

impl DatabaseOfRun {
    /// From the data folder of the app with `identifier`, the one the tenant commands write to.
    pub fn at_start(identifier: &str) -> Self {
        zettel_core::paths::app_data_dir_of(identifier)
            .map_or(Self(None), |dir| Self::resolved_in(&dir))
    }

    pub(crate) fn resolved_in(data_dir: &Path) -> Self {
        Self(Some(resolve_active_url(data_dir)))
    }

    fn url(&self) -> Result<&str, String> {
        self.0.as_deref().ok_or_else(|| NO_DATA_FOLDER.to_owned())
    }
}

/// Opens the database of this run for the webview, once, and returns the key the webview names it by.
#[tauri::command]
pub async fn open_database(app: AppHandle) -> Result<String, String> {
    let instances = webview_pools(&app)?;
    let snapshot = zettel_core::backup::snapshot_file(&context(&app)?);
    let chosen = app.clone();
    let targets = copy_targets(move |path| {
        path == snapshot || chosen.state::<TenantDatabases>().holds_new(path)
    });
    open_once(
        &instances,
        &app.state::<DatabaseOfRun>(),
        &app_config_dir(&app)?,
        targets,
    )
    .await
}

/// The pool of `run`'s database in `instances`, opened on the first call; the plugin resolves a
/// relative `sqlite:` URL against `config_dir`.
pub(crate) async fn open_once(
    instances: &DbInstances,
    run: &DatabaseOfRun,
    config_dir: &Path,
    targets: Arc<CopyTargets>,
) -> Result<String, String> {
    let url = run.url()?;
    let mut pools = instances.0.write().await;
    if !pools.contains_key(url) {
        fs::create_dir_all(config_dir).map_err(|e| e.to_string())?;
        let pool = open(&database_file(config_dir, url)?, targets).await?;
        pools.insert(url.to_owned(), DbPool::Sqlite(pool));
    }
    Ok(url.to_owned())
}

/// The pools of the SQL plugin, which only a local app has.
pub(crate) fn webview_pools<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<State<'_, DbInstances>, String> {
    app.try_state::<DbInstances>()
        .ok_or_else(|| NO_LOCAL_DATABASE.to_owned())
}

/// Where the plugin put the file of a `sqlite:` URL: relative to the app's config folder.
fn database_file(config_dir: &Path, url: &str) -> Result<PathBuf, String> {
    let name = url
        .strip_prefix("sqlite:")
        .ok_or_else(|| format!("Keine SQLite-Datenbank: {url}"))?;
    Ok(config_dir.join(name))
}

/// A copy goes to a place Rust handed out (the backup snapshot, a place the user chose as a new tenant
/// database in Rust's dialog), and only while nothing is there: `VACUUM INTO` needs an empty target, and an `ATTACH` of
/// such a place reads nothing.
pub(crate) fn copy_targets(
    handed_out: impl Fn(&Path) -> bool + Send + Sync + 'static,
) -> Arc<CopyTargets> {
    Arc::new(CopyTargets(Box::new(move |path| {
        handed_out(path) && holds_nothing(path)
    })))
}

/// Whether nothing is at `path` yet: no file, or an empty one.
pub(crate) fn holds_nothing(path: &Path) -> bool {
    match fs::metadata(path) {
        Ok(meta) => meta.len() == 0,
        Err(e) => e.kind() == io::ErrorKind::NotFound,
    }
}

/// Brings the file to the current schema like `zettel-host migrate` (and the plugin before), then opens
/// it with the plugin's connect options, each connection guarded.
pub(crate) async fn open(file: &Path, targets: Arc<CopyTargets>) -> Result<SqlitePool, String> {
    let migrated = file.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || zettel_core::migrations::migrate(&migrated))
        .await
        .map_err(|e| e.to_string())??;
    let options = SqliteConnectOptions::from_str(&format!("sqlite:{}", file.display()))
        .map_err(|e| e.to_string())?;
    SqlitePoolOptions::new()
        .after_connect(move |conn, _| {
            let targets = Arc::clone(&targets);
            Box::pin(async move { guard(conn, targets).await })
        })
        .connect_with(options)
        .await
        .map_err(|e| e.to_string())
}

async fn guard(conn: &mut SqliteConnection, targets: Arc<CopyTargets>) -> Result<(), sqlx::Error> {
    let mut handle = conn.lock_handle().await?;
    // The authorizer keeps its own reference for as long as the connection lives; SQLite has no hook to
    // release it, so it stays counted after the connection closes, which costs no memory beyond the
    // one shared `CopyTargets`.
    let data = Arc::into_raw(targets) as *mut c_void;
    // SAFETY: the handle is a live connection locked for this call; `data` points to a `CopyTargets`
    // that is never freed.
    let status =
        unsafe { sqlite3_set_authorizer(handle.as_raw_handle().as_ptr(), Some(authorize), data) };
    if status == SQLITE_OK {
        Ok(())
    } else {
        Err(sqlx::Error::Protocol(format!(
            "SQLite did not take the authorizer (code {status})"
        )))
    }
}

unsafe extern "C" fn authorize(
    data: *mut c_void,
    action: c_int,
    first: *const c_char,
    second: *const c_char,
    _database: *const c_char,
    _trigger: *const c_char,
) -> c_int {
    // SAFETY: `data` is the `CopyTargets` `guard` installed; the arguments are NUL-terminated or null.
    let targets = unsafe { &*(data as *const CopyTargets) };
    let text = |arg: *const c_char| {
        (!arg.is_null()).then(|| unsafe { CStr::from_ptr(arg) }.to_string_lossy())
    };
    let permitted = catch_unwind(AssertUnwindSafe(|| {
        permits(
            targets,
            action,
            text(first).as_deref(),
            text(second).as_deref(),
        )
    }));
    if permitted.unwrap_or(false) {
        SQLITE_OK
    } else {
        SQLITE_DENY
    }
}

/// An `ATTACH` of a file named only by a bound value comes with no name and is refused; `""` is the
/// private temporary database of a plain `VACUUM`.
fn permits(
    targets: &CopyTargets,
    action: c_int,
    first: Option<&str>,
    second: Option<&str>,
) -> bool {
    match action {
        SQLITE_ATTACH => first.is_some_and(|file| file.is_empty() || (targets.0)(Path::new(file))),
        SQLITE_PRAGMA => !first.is_some_and(|name| {
            MOVES_FILES
                .iter()
                .any(|pragma| name.eq_ignore_ascii_case(pragma))
        }),
        SQLITE_FUNCTION => !second.is_some_and(|name| name.eq_ignore_ascii_case("load_extension")),
        _ => true,
    }
}

#[cfg(test)]
#[path = "local_db_tests.rs"]
mod tests;
