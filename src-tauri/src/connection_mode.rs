//! Whether this run of the app keeps its data itself or works on a paired Zettel Server (plan 5.3).
//! Rust decides it once, before the app is built, from a flag file in the app data folder that only
//! `set_connection_mode`, `carry_over_connection_mode` and unpairing write (`core_server::PairingChanges`),
//! and builds the app for it: connected, without the SQL plugin, so a
//! connected app's webview has no SQL at all (`lib.rs`). A choice takes effect at the next start, so the
//! webview cannot change what the running process allows; the running mode reaches it as a global set
//! before its first script.

use std::fs;
use std::io;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Runtime, State};

use crate::core_server::{carry_over_mode, choose_mode, PairingChanges};
use crate::paths::app_data_dir;

pub(crate) const CONNECTED_FLAG_FILE: &str = "connected.flag";

/// The global the webview reads the running mode from (`src/lib/device/connection-mode.ts`).
const MODE_GLOBAL: &str = "__ZETTEL_CONNECTION_MODE__";

pub(crate) const NOT_PAIRED: &str =
    "Verbunden geht erst, wenn die App mit einem Zettel Server gekoppelt ist.";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ConnectionMode {
    Local,
    Connected,
}

impl ConnectionMode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::Connected => "connected",
        }
    }
}

/// The mode of this start, from the data folder of the app with `identifier` (the one
/// `set_connection_mode` writes to, also for a development build with an identifier of its own);
/// local when there is none, which holds no flag then either.
pub fn at_start(identifier: &str) -> ConnectionMode {
    zettel_core::paths::app_data_dir_of(identifier)
        .map_or(ConnectionMode::Local, |dir| stored_in(&dir))
}

pub(crate) fn stored_in(data_dir: &Path) -> ConnectionMode {
    if data_dir.join(CONNECTED_FLAG_FILE).is_file() {
        ConnectionMode::Connected
    } else {
        ConnectionMode::Local
    }
}

pub(crate) fn store_in(data_dir: &Path, mode: ConnectionMode) -> Result<(), String> {
    let flag = data_dir.join(CONNECTED_FLAG_FILE);
    match mode {
        ConnectionMode::Connected => {
            fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
            fs::write(&flag, b"1").map_err(|e| e.to_string())
        }
        ConnectionMode::Local => match fs::remove_file(&flag) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        },
    }
}

/// Publishes `mode` to the webview before any of its scripts runs.
pub fn plugin<R: Runtime>(mode: ConnectionMode) -> TauriPlugin<R> {
    tauri::plugin::Builder::new("connection-mode")
        .js_init_script(init_script(mode))
        .build()
}

fn init_script(mode: ConnectionMode) -> String {
    format!(
        "Object.defineProperty(window, \"{MODE_GLOBAL}\", {{ value: \"{}\" }});",
        mode.as_str()
    )
}

/// The mode the next start uses.
#[tauri::command]
pub async fn next_connection_mode(app: AppHandle) -> Result<ConnectionMode, String> {
    Ok(stored_in(&app_data_dir(&app)?))
}

/// Chooses the mode of the next start; connected only with a pairing, in turn with pairing and unpairing.
#[tauri::command]
pub async fn set_connection_mode(
    app: AppHandle,
    changes: State<'_, PairingChanges>,
    mode: ConnectionMode,
) -> Result<(), String> {
    choose_mode(&app, &changes, &app_data_dir(&app)?, mode).await
}

/// Takes the mode the webview kept before Rust did, once, unless this run chose one already: that choice
/// is newer. Whether it took it.
#[tauri::command]
pub async fn carry_over_connection_mode(
    app: AppHandle,
    changes: State<'_, PairingChanges>,
    mode: ConnectionMode,
) -> Result<bool, String> {
    carry_over_mode(&app, &changes, &app_data_dir(&app)?, mode).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn a_start_is_local_until_connected_is_stored() {
        let dir = TempDir::new("mode-default");
        assert_eq!(stored_in(dir.path()), ConnectionMode::Local);

        store_in(dir.path(), ConnectionMode::Connected).unwrap();
        assert_eq!(stored_in(dir.path()), ConnectionMode::Connected);

        store_in(dir.path(), ConnectionMode::Local).unwrap();
        assert_eq!(stored_in(dir.path()), ConnectionMode::Local);
        store_in(dir.path(), ConnectionMode::Local).expect("local twice");
    }

    #[test]
    fn connected_is_stored_even_before_the_data_folder_exists() {
        let dir = TempDir::new("mode-fresh");
        let data_dir = dir.path().join("digital.laux.zettel");

        store_in(&data_dir, ConnectionMode::Connected).unwrap();

        assert_eq!(stored_in(&data_dir), ConnectionMode::Connected);
    }

    #[test]
    fn only_the_flag_file_makes_a_start_connected() {
        let dir = TempDir::new("mode-folder");
        fs::create_dir(dir.path().join(CONNECTED_FLAG_FILE)).unwrap();

        assert_eq!(stored_in(dir.path()), ConnectionMode::Local);
    }

    #[test]
    fn the_webview_reads_the_mode_from_a_constant_global() {
        assert_eq!(
            init_script(ConnectionMode::Connected),
            r#"Object.defineProperty(window, "__ZETTEL_CONNECTION_MODE__", { value: "connected" });"#
        );
        assert_eq!(
            serde_json::to_string(&ConnectionMode::Local).unwrap(),
            r#""local""#
        );
    }
}
