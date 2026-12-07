//! The steps of the setup, in the order the assistant takes them. The system is reached through
//! `platform`; the elevated step comes in as a function, so that the workflow can run it in a
//! process that already is elevated.

use std::fs;
use std::num::NonZeroU16;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::adapters::{self, Adapter};
use super::folder::{self, DriveKind, FolderProblem, FolderState, Surroundings};
use super::platform;
use super::script::{self, ServerExecutable, Sid};
use super::setup_file::{self, SetupFile};
use super::state::{self, SetupState};

/// How the elevated command is run: the script in, the exit code of the PowerShell out.
pub type RunElevated<'a> = &'a dyn Fn(&str) -> Result<u32, String>;

/// Where things are on this PC.
pub struct Place {
    /// The app's data folder, where `server-setup.json` goes.
    pub app_data_dir: PathBuf,
    /// `server/zettel-server.exe` of the installed app's resources.
    pub server_executable: PathBuf,
    pub surroundings: Surroundings,
    /// The kind of drive a path is on (`platform::drive_kind`).
    pub drive_of: fn(&Path) -> DriveKind,
}

/// The verdict on a folder as the assistant shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum FolderCheck {
    Ok {
        path: String,
        state: FolderState,
    },
    Refused {
        problem: FolderProblem,
        message: String,
    },
}

pub fn check_folder(place: &Place, text: &str) -> FolderCheck {
    match folder::check_folder(text, &place.surroundings, &place.drive_of) {
        Ok(checked) => FolderCheck::Ok {
            path: checked.path().to_string_lossy().into_owned(),
            state: checked.state(),
        },
        Err(problem) => FolderCheck::Refused {
            problem,
            message: problem.message().to_owned(),
        },
    }
}

pub fn adapters() -> Result<Vec<Adapter>, String> {
    let raw = platform::raw_adapters()?;
    Ok(adapters::offered(&raw, &read_facts()?.profiles))
}

fn read_facts() -> Result<state::Facts, String> {
    state::parse_facts(&platform::read_script(&script::read_script())?)
}

/// What is set up now.
pub fn state(place: &Place) -> Result<SetupState, String> {
    let facts = read_facts()?;
    let home = adapters::home_profile(&adapters::offered(
        &platform::raw_adapters()?,
        &facts.profiles,
    ));
    Ok(facts.into_state(home, setup_file::read(&place.app_data_dir)?))
}

/// Sets the server up: the data folder (made by the user, so that it is theirs), then the one elevated
/// step (firewall rule, task, start), then `server-setup.json`.
pub fn install(
    place: &Place,
    data_dir: &str,
    port: u16,
    run_elevated: RunElevated,
) -> Result<SetupState, String> {
    let data = folder::check_folder(data_dir, &place.surroundings, &place.drive_of)
        .map_err(|problem| problem.message().to_owned())?;
    let executable = ServerExecutable::new(&place.server_executable)?;
    let port = NonZeroU16::new(port).ok_or("Der Port muss eine Zahl von 1 bis 65535 sein.")?;
    let user = Sid::parse(&platform::current_user_sid()?)?;
    let script = script::install_script(&executable, &data, port, &user)?;
    fs::create_dir_all(data.path()).map_err(|e| {
        format!(
            "Der Ordner {} lässt sich nicht anlegen: {e}",
            data.path().display()
        )
    })?;

    let exit_code = run_elevated(&script)?;
    if exit_code != 0 {
        return Err(script::failure_message(exit_code));
    }
    let mut now = state(place)?;
    if now.task.is_none() || now.rule.is_none() {
        return Err("Die Einrichtung ist unvollständig: Aufgabe oder Firewall-Regel fehlen nach dem erhöhten Schritt.".to_owned());
    }
    let file = SetupFile::new(
        data.path().to_string_lossy().into_owned(),
        port.get(),
        script::TASK_NAME,
    );
    setup_file::write(&place.app_data_dir, &file).map_err(|e| {
        format!("Der Server ist eingerichtet, die Datei dazu ließ sich nicht schreiben: {e}")
    })?;
    now.setup = Some(file);
    Ok(now)
}

/// Takes the task and the rule away (one prompt, none when there is nothing to take) and the file;
/// the data folder stays. A server that runs is asked to end first, so that it closes its database.
pub fn remove(place: &Place, run_elevated: RunElevated) -> Result<SetupState, String> {
    let before = state(place)?;
    if before.task.is_some() || before.rule.is_some() {
        if before.setup.is_some() {
            // The task is ended by the elevated step in any case; this is for a clean shutdown, so a failure is no reason to stop.
            let _ = platform::stop_server(
                &place.server_executable,
                &setup_file::path_in(&place.app_data_dir),
            );
        }
        let exit_code = run_elevated(&script::remove_script())?;
        if exit_code != 0 {
            return Err(script::failure_message(exit_code));
        }
    }
    setup_file::remove(&place.app_data_dir)?;
    state(place)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    fn place_in(dir: &TempDir) -> Place {
        Place {
            app_data_dir: dir.path().join("appdata"),
            server_executable: dir
                .path()
                .join("resources")
                .join("server")
                .join(script::SERVER_EXECUTABLE_NAME),
            surroundings: Surroundings {
                app_folders: vec![dir.path().join("appdata")],
                synced_roots: vec![],
            },
            drive_of: |_| DriveKind::Fixed,
        }
    }

    fn must_not_run(_: &str) -> Result<u32, String> {
        panic!("the elevated step must not run");
    }

    #[test]
    fn a_folder_the_check_refuses_stops_the_setup_before_anything_is_asked() {
        let dir = TempDir::new("flow-refused");
        let inside_app = dir.path().join("appdata").join("server");

        let error = install(
            &place_in(&dir),
            &inside_app.to_string_lossy(),
            8420,
            &must_not_run,
        )
        .unwrap_err();

        assert_eq!(error, FolderProblem::InsideAppFolder.message());
        assert!(!inside_app.exists());
    }

    #[test]
    fn without_the_server_among_the_resources_nothing_is_asked_and_no_folder_is_made() {
        let dir = TempDir::new("flow-not-bundled");
        let data = dir.path().join("Zettel Server");

        let error = install(
            &place_in(&dir),
            &data.to_string_lossy(),
            8420,
            &must_not_run,
        )
        .unwrap_err();

        assert_eq!(error, script::NOT_BUNDLED);
        assert!(!data.exists());
    }

    #[test]
    fn port_zero_is_no_port() {
        let dir = TempDir::new("flow-port");
        let place = place_in(&dir);
        fs::create_dir_all(place.server_executable.parent().unwrap()).unwrap();
        fs::write(&place.server_executable, b"MZ").unwrap();
        let data = dir.path().join("Zettel Server");

        let error = install(&place, &data.to_string_lossy(), 0, &must_not_run).unwrap_err();

        assert!(error.contains("Port"), "{error}");
        assert!(!data.exists());
    }

    /// Reads the real PC (the answer of PowerShell and the adapters), changes nothing; what is set up is
    /// not assumed, a PC that has the server set up passes as well.
    #[cfg(windows)]
    #[test]
    fn the_state_and_the_adapters_of_this_pc_are_read() {
        let dir = TempDir::new("flow-read");

        let state = state(&place_in(&dir)).unwrap();
        let adapters = adapters().unwrap();

        assert_eq!(state.setup, None);
        assert!(adapters.iter().all(|adapter| !adapter.addresses.is_empty()));
    }

    #[test]
    fn the_verdict_on_a_folder_carries_the_message_for_the_user() {
        let dir = TempDir::new("flow-check");
        let place = place_in(&dir);

        let refused = check_folder(&place, "Zettel");
        let fine = check_folder(&place, &dir.path().join("Server").to_string_lossy());

        assert_eq!(
            refused,
            FolderCheck::Refused {
                problem: FolderProblem::NotAbsolute,
                message: FolderProblem::NotAbsolute.message().to_owned()
            }
        );
        assert!(matches!(
            fine,
            FolderCheck::Ok {
                state: FolderState::New,
                ..
            }
        ));
    }
}

/// The steps against the real system, in a process that already is elevated: the runner of the
/// workflow `windows-setup.yml`, which runs them one after the other with its own checks in between.
/// They change tasks and firewall rules, so they run only when told to by `ZETTEL_SETUP_TEST_*` and
/// with `--ignored`; a local `cargo test` never gets here.
#[cfg(all(test, windows))]
mod on_a_runner {
    use super::*;
    use crate::server_setup::state::Autostart;

    fn from_environment() -> Option<(Place, String, u16)> {
        let variable = |name: &str| std::env::var(format!("ZETTEL_SETUP_TEST_{name}")).ok();
        let executable = variable("EXE")?;
        Some((
            Place {
                app_data_dir: PathBuf::from(variable("APP_DATA")?),
                server_executable: PathBuf::from(executable),
                surroundings: Surroundings {
                    app_folders: vec![],
                    synced_roots: vec![],
                },
                drive_of: platform::drive_kind,
            },
            variable("DATA")?,
            variable("PORT")?.parse().unwrap(),
        ))
    }

    #[test]
    #[ignore = "changes the tasks and the firewall of the machine; run by windows-setup.yml"]
    fn install() {
        let Some((place, data, port)) = from_environment() else {
            println!("ZETTEL_SETUP_TEST_* is not set: nothing is done.");
            return;
        };

        let state =
            super::install(&place, &data, port, &platform::run_in_elevated_process).unwrap();

        println!("{state:#?}");
        let task = state.task.expect("task");
        // The runner confirms as the user themselves (a filtered or no token), so the task is the one for boot.
        assert_eq!(task.autostart, Autostart::Boot);
        assert!(task.restarts);
        let rule = state.rule.expect("rule");
        assert!(rule.enabled && rule.private_only, "{rule:?}");
        assert_eq!(rule.port, Some(port));
        assert_eq!(
            rule.program.to_lowercase(),
            place.server_executable.to_string_lossy().to_lowercase()
        );
        let file = state.setup.expect("server-setup.json");
        assert_eq!((file.version, file.port), (1, port));
        assert!(PathBuf::from(&file.data_dir).is_dir());
    }

    #[test]
    #[ignore = "changes the tasks and the firewall of the machine; run by windows-setup.yml"]
    fn remove() {
        let Some((place, data, _)) = from_environment() else {
            println!("ZETTEL_SETUP_TEST_* is not set: nothing is done.");
            return;
        };

        let state = super::remove(&place, &platform::run_in_elevated_process).unwrap();

        println!("{state:#?}");
        assert_eq!((state.task, state.rule, state.setup), (None, None, None));
        assert!(!state.running);
        assert!(PathBuf::from(data).is_dir(), "the data folder stays");
    }
}
