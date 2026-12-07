//! The part of the uninstaller (plan 6.6): `zettel.exe --remove-server`, which the NSIS hook runs before the
//! files are deleted. It does what "Entfernen" on the settings page does (`flow::remove`: the server is asked to
//! end, one prompt of the User Account Control takes the task and the rule away, none when nothing is set up;
//! the data folder stays), so the uninstaller needs no PowerShell of its own. It runs before the app is built and
//! shows nothing: the exit code is all the hook reads.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use super::flow::{self, Place, RunElevated};
use super::platform::System;
use super::server_executable_in;

/// The argument of the app that removes the server instead of starting the app.
pub const SWITCH: &str = "--remove-server";

/// The exit codes the hook reads.
pub const REMOVED: i32 = 0;
pub const FAILED: i32 = 2;

/// What is said when something wants the folders of a data folder judged: the removal never does.
const NO_SURROUNDINGS: &str = "Die Umgebung eines Ordners wird beim Entfernen nicht gebraucht.";

/// Whether the app was started to remove the server: the switch is the only argument (the first is the program).
pub fn is_requested(args: impl IntoIterator<Item = OsString>) -> bool {
    let mut args = args.into_iter().skip(1);
    args.next().is_some_and(|arg| arg == SWITCH) && args.next().is_none()
}

/// Where things are for a run without the app: its data folder, and the folder it is installed in, whose
/// `server/` holds the server.
fn place(app_data_dir: PathBuf, app_folder: &Path, system: Box<dyn System>) -> Place {
    Place {
        app_data_dir,
        server_executable: server_executable_in(app_folder.to_owned()),
        surroundings: Box::new(|| Err(NO_SURROUNDINGS.to_owned())),
        system,
    }
}

/// Takes the server of this PC away; nothing set up is no error.
pub fn remove_server(
    app_data_dir: PathBuf,
    app_folder: &Path,
    system: Box<dyn System>,
    run_elevated: RunElevated,
) -> Result<(), String> {
    flow::remove(&place(app_data_dir, app_folder, system), run_elevated).map(|_| ())
}

/// The switch of the app: the exit code, which is all the hook reads. The error goes to the error output; the app is a
/// program without a console (`windows_subsystem = "windows"`), so that output goes nowhere unless the caller redirects
/// it (`zettel.exe --remove-server 2> fehler.txt`), a terminal does not show it either.
pub fn run(identifier: &str) -> i32 {
    let run = || -> Result<(), String> {
        let app_data_dir = zettel_core::paths::app_data_dir_of(identifier)
            .ok_or("Der Datenordner der App ist nicht zu ermitteln.")?;
        let exe = std::env::current_exe()
            .map_err(|e| format!("Der Ordner der App ist nicht zu ermitteln: {e}"))?;
        let app_folder = exe
            .parent()
            .ok_or("Der Ordner der App ist nicht zu ermitteln.")?;
        remove_server(
            app_data_dir,
            app_folder,
            Box::new(super::platform::Real),
            &super::platform::run_elevated,
        )
    };
    match run() {
        Ok(()) => REMOVED,
        Err(message) => {
            eprintln!("{message}");
            FAILED
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::fs;

    use serde_json::json;

    use super::*;
    use crate::server_setup::platform::{Elevated, Fake};
    use crate::server_setup::script::SERVER_EXECUTABLE_NAME;
    use crate::server_setup::setup_file::{self, SetupFile};
    use crate::testutil::TempDir;

    fn args(list: &[&str]) -> Vec<OsString> {
        list.iter().map(OsString::from).collect()
    }

    /// What `read.ps1` answers for a task and a rule of ours.
    fn set_up(app_folder: &Path) -> Fake {
        let exe = server_executable_in(app_folder.to_owned())
            .to_string_lossy()
            .into_owned();
        Fake::with_facts(
            json!({
                "task": {"state": "Running", "triggers": ["MSFT_TaskBootTrigger"], "actions": [exe], "userId": Fake::USER},
                "rule": {"enabled": "True", "profile": "Private", "program": exe, "localPort": "8420"},
                "profiles": [],
            })
            .to_string(),
        )
    }

    fn nothing_set_up() -> Fake {
        Fake::with_facts(json!({"task": null, "rule": null, "profiles": []}).to_string())
    }

    #[test]
    fn only_the_switch_alone_removes_the_server() {
        assert!(is_requested(args(&["zettel.exe", SWITCH])));
        for other in [
            vec!["zettel.exe"],
            vec!["zettel.exe", "--remove-servers"],
            vec!["zettel.exe", SWITCH, "--other"],
            vec!["zettel.exe", "--other", SWITCH],
            vec![],
        ] {
            assert!(!is_requested(args(&other)), "{other:?}");
        }
    }

    #[test]
    fn the_server_is_in_the_server_folder_of_the_app() {
        let place = place(
            PathBuf::from("appdata"),
            Path::new("app"),
            Box::new(nothing_set_up()),
        );

        assert_eq!(
            place.server_executable,
            Path::new("app").join("server").join(SERVER_EXECUTABLE_NAME)
        );
    }

    #[test]
    fn a_server_that_is_set_up_is_taken_away_by_one_elevated_step_and_its_file_goes() {
        let dir = TempDir::new("uninstall-set-up");
        let (app, data) = (dir.path().join("app"), dir.path().join("appdata"));
        setup_file::write(&data, &SetupFile::new("D:\\Server".to_owned(), 8420, "x")).unwrap();
        let runs = Cell::new(0);

        remove_server(data.clone(), &app, Box::new(set_up(&app)), &|script| {
            runs.set(runs.get() + 1);
            assert!(script.contains("Remove-Setup"));
            Ok(Elevated::Exited(0))
        })
        .unwrap();

        assert_eq!(runs.get(), 1);
        assert!(!setup_file::path_in(&data).exists());
    }

    #[test]
    fn nothing_set_up_asks_for_nothing() {
        let dir = TempDir::new("uninstall-nothing");

        remove_server(
            dir.path().join("appdata"),
            &dir.path().join("app"),
            Box::new(nothing_set_up()),
            &|_| panic!("no prompt for nothing"),
        )
        .unwrap();
    }

    #[test]
    fn a_prompt_that_is_declined_or_fails_is_an_error_and_the_file_stays() {
        let dir = TempDir::new("uninstall-declined");
        let (app, data) = (dir.path().join("app"), dir.path().join("appdata"));
        setup_file::write(&data, &SetupFile::new("D:\\Server".to_owned(), 8420, "x")).unwrap();

        let declined = remove_server(data.clone(), &app, Box::new(set_up(&app)), &|_| {
            Err("Die Abfrage wurde abgebrochen.".to_owned())
        });
        let failed = remove_server(data.clone(), &app, Box::new(set_up(&app)), &|_| {
            Ok(Elevated::Exited(30))
        });

        assert_eq!(declined.unwrap_err(), "Die Abfrage wurde abgebrochen.");
        assert!(failed.unwrap_err().contains("Entfernen"));
        assert!(fs::metadata(setup_file::path_in(&data)).is_ok());
    }
}
