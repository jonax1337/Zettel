//! `server-setup.json` in the app's data folder: where the server that this app set up on this PC
//! keeps its data. `zettel-server stop --setup-file` reads it (`server/src/setup-file.ts`), the
//! installer's hook hands it that path before an update (plan 6.6). The server reads `version`,
//! `dataDir` and `port` and ignores the rest, so fields the assistant needs are added to version 1.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const FILE_NAME: &str = "server-setup.json";
/// The only version `readServerSetupFile` accepts; a change of the fields it reads is a new one.
const VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupFile {
    pub version: u32,
    /// The `--data` folder of the server; absolute.
    pub data_dir: String,
    /// The `--port` of the server for devices.
    pub port: u16,
    /// The name of the task of the Task Scheduler that runs it.
    pub task: String,
}

impl SetupFile {
    pub fn new(data_dir: String, port: u16, task: &str) -> Self {
        Self {
            version: VERSION,
            data_dir,
            port,
            task: task.to_owned(),
        }
    }
}

pub fn path_in(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(FILE_NAME)
}

/// The file; `None` when no server was set up.
pub fn read(app_data_dir: &Path) -> Result<Option<SetupFile>, String> {
    let path = path_in(app_data_dir);
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("{} ist nicht lesbar: {e}", path.display())),
    };
    serde_json::from_str(&text).map(Some).map_err(|e| {
        format!(
            "{} ist keine gültige Einrichtungsdatei: {e}",
            path.display()
        )
    })
}

/// Writes the file whole or not at all: a half-written file would make `stop` fail.
pub fn write(app_data_dir: &Path, file: &SetupFile) -> Result<(), String> {
    let path = path_in(app_data_dir);
    let partial = path.with_extension("json.part");
    let text = serde_json::to_string_pretty(file).map_err(|e| e.to_string())?;
    fs::create_dir_all(app_data_dir)
        .and_then(|()| fs::write(&partial, text + "\n"))
        .and_then(|()| fs::rename(&partial, &path))
        .map_err(|e| format!("{} lässt sich nicht schreiben: {e}", path.display()))
}

/// Removes the file; no file is no error.
pub fn remove(app_data_dir: &Path) -> Result<(), String> {
    let path = path_in(app_data_dir);
    match fs::remove_file(&path) {
        Err(e) if e.kind() != ErrorKind::NotFound => {
            Err(format!("{} lässt sich nicht löschen: {e}", path.display()))
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    fn file() -> SetupFile {
        SetupFile::new(r"D:\Zettel-Server".to_owned(), 8420, "Zettel Server")
    }

    #[test]
    fn what_is_written_is_read_back() {
        let dir = TempDir::new("setup-file");

        write(dir.path(), &file()).unwrap();

        assert_eq!(read(dir.path()).unwrap(), Some(file()));
        assert!(!dir.path().join("server-setup.json.part").exists());
    }

    /// The server's reader (`server/src/setup-file.ts`) accepts version 1 and takes `dataDir` and `port` by these names.
    #[test]
    fn the_file_has_the_fields_the_server_reads() {
        let dir = TempDir::new("setup-file-format");

        write(dir.path(), &file()).unwrap();

        let text = fs::read_to_string(path_in(dir.path())).unwrap();
        let json: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(json["version"], 1);
        assert_eq!(json["dataDir"], r"D:\Zettel-Server");
        assert_eq!(json["port"], 8420);
        assert_eq!(json["task"], "Zettel Server");
    }

    #[test]
    fn a_second_write_replaces_the_first() {
        let dir = TempDir::new("setup-file-replace");
        write(dir.path(), &file()).unwrap();
        let other = SetupFile::new(r"E:\Daten".to_owned(), 9443, "Zettel Server");

        write(dir.path(), &other).unwrap();

        assert_eq!(read(dir.path()).unwrap(), Some(other));
    }

    #[test]
    fn no_file_is_no_server_and_removing_it_twice_is_fine() {
        let dir = TempDir::new("setup-file-none");

        assert_eq!(read(dir.path()).unwrap(), None);
        write(dir.path(), &file()).unwrap();
        remove(dir.path()).unwrap();
        remove(dir.path()).unwrap();
        assert_eq!(read(dir.path()).unwrap(), None);
    }

    #[test]
    fn a_file_that_is_not_json_is_an_error_naming_it() {
        let dir = TempDir::new("setup-file-broken");
        fs::write(path_in(dir.path()), "kein JSON").unwrap();

        let error = read(dir.path()).unwrap_err();

        assert!(error.contains("server-setup.json"), "{error}");
    }
}
