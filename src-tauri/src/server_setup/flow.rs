//! The steps of the setup, in the order the assistant takes them. The system is reached through
//! `platform::System`; the elevated step comes in as a function, so that the workflow can run it in a
//! process that already is elevated.

use std::fs;
use std::num::NonZeroU16;
use std::path::PathBuf;

use serde::Serialize;

use super::adapters::{self, Adapter};
use super::folder::{self, FolderProblem, FolderState, Surroundings};
use super::platform::System;
use super::script::{self, ServerExecutable, Sid};
use super::setup_file::{self, SetupFile};
use super::state::{self, Facts, SetupState};

/// How the elevated command is run: the script in, the exit code of the PowerShell out.
pub type RunElevated<'a> = &'a dyn Fn(&str) -> Result<u32, String>;

/// Where things are on this PC.
pub struct Place {
    /// The app's data folder, where `server-setup.json` goes.
    pub app_data_dir: PathBuf,
    /// `server/zettel-server.exe` of the installed app's resources.
    pub server_executable: PathBuf,
    pub surroundings: Surroundings,
    pub system: Box<dyn System>,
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
    match folder::check_folder(text, &place.surroundings, &|path| {
        place.system.drive_kind(path)
    }) {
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

/// What the assistant answers when the task at the place of its own is somebody else's. The setup
/// neither changes nor removes it.
fn foreign_task_message(user: &Sid) -> String {
    format!(
        "In der Aufgabenplanung liegt unter {} schon die Aufgabe „{}“, die nicht den Server dieser Zettel-Installation startet oder nicht als dein Benutzer läuft. Zettel ändert und entfernt keine fremde Aufgabe. Bitte lösche oder verschiebe sie in der Aufgabenplanung, wenn sie nicht gebraucht wird.",
        script::TASK_FOLDER,
        script::task_name(user)
    )
}

fn user_of(system: &dyn System) -> Result<Sid, String> {
    Sid::parse(&system.user_sid()?)
}

fn read_facts(system: &dyn System, user: &Sid) -> Result<Facts, String> {
    state::parse_facts(&system.read_script(&script::read_script(user))?)
}

/// The facts, and the user they are about; refuses a task at the place of ours that is not ours.
fn read_own_facts(place: &Place) -> Result<(Sid, Facts), String> {
    let user = user_of(place.system.as_ref())?;
    let facts = read_facts(place.system.as_ref(), &user)?;
    if facts.task_is_ours(&place.server_executable, &user) == Some(false) {
        return Err(foreign_task_message(&user));
    }
    Ok((user, facts))
}

pub fn adapters(system: &dyn System) -> Result<Vec<Adapter>, String> {
    let user = user_of(system)?;
    let profiles = read_facts(system, &user)?.profiles;
    Ok(adapters::offered(&system.raw_adapters()?, &profiles))
}

/// What is set up now. A task that is not ours is shown as such (`ours: false`), not refused.
pub fn state(place: &Place) -> Result<SetupState, String> {
    let user = user_of(place.system.as_ref())?;
    let facts = read_facts(place.system.as_ref(), &user)?;
    let home = adapters::home_profile(&adapters::offered(
        &place.system.raw_adapters()?,
        &facts.profiles,
    ));
    Ok(facts.into_state(
        &place.server_executable,
        &user,
        home,
        setup_file::read(&place.app_data_dir)?,
    ))
}

/// Sets the server up: the data folder (made by the user, so that it is theirs), then the one elevated
/// step (firewall rule, task, start), then `server-setup.json`.
pub fn install(
    place: &Place,
    data_dir: &str,
    port: u16,
    run_elevated: RunElevated,
) -> Result<SetupState, String> {
    let data = folder::check_folder(data_dir, &place.surroundings, &|path| {
        place.system.drive_kind(path)
    })
    .map_err(|problem| problem.message().to_owned())?;
    let executable = ServerExecutable::new(&place.server_executable)?;
    let port = NonZeroU16::new(port).ok_or("Der Port muss eine Zahl von 1 bis 65535 sein.")?;
    let (user, _) = read_own_facts(place)?;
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
        &script::task_full_name(&user),
    );
    setup_file::write(&place.app_data_dir, &file).map_err(|e| {
        format!("Der Server ist eingerichtet, die Datei dazu ließ sich nicht schreiben: {e}")
    })?;
    now.setup = Some(file);
    Ok(now)
}

/// Takes the task of this app and the rule away (one prompt, none when there is no task of ours: a
/// rule alone is no reason to ask) and the file; the data folder stays. A server that runs is asked
/// to end first, so that it closes its database. A task at the place of ours that is not ours stops it.
pub fn remove(place: &Place, run_elevated: RunElevated) -> Result<SetupState, String> {
    let (user, facts) = read_own_facts(place)?;
    if facts.task_is_ours(&place.server_executable, &user) == Some(true) {
        if setup_file::read(&place.app_data_dir)?.is_some() {
            // The task is ended by the elevated step in any case; this is for a clean shutdown, so a failure is no reason to stop.
            let _ = place.system.stop_server(
                &place.server_executable,
                &setup_file::path_in(&place.app_data_dir),
            );
        }
        let exit_code = run_elevated(&script::remove_script(&place.server_executable, &user)?)?;
        if exit_code != 0 {
            return Err(script::failure_message(exit_code));
        }
    }
    setup_file::remove(&place.app_data_dir)?;
    state(place)
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::path::Path;

    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use serde_json::json;

    use super::*;
    use crate::server_setup::adapters::RawAdapter;
    use crate::server_setup::folder::DriveKind;
    use crate::testutil::TempDir;

    const USER: &str = "S-1-5-21-1004336348-1177238915-682003330-1001";

    /// A system that answers with the facts it is given: no disk but a fixed one, no adapters.
    struct Fake {
        facts: String,
    }

    impl System for Fake {
        fn drive_kind(&self, _: &Path) -> DriveKind {
            DriveKind::Fixed
        }

        fn user_sid(&self) -> Result<String, String> {
            Ok(USER.to_owned())
        }

        fn read_script(&self, _: &str) -> Result<String, String> {
            Ok(STANDARD.encode(&self.facts))
        }

        fn raw_adapters(&self) -> Result<Vec<RawAdapter>, String> {
            Ok(vec![])
        }

        fn stop_server(&self, _: &Path, _: &Path) -> Result<(), String> {
            Ok(())
        }
    }

    /// What `read.ps1` answers: a task that runs `action` as `user` and/or a rule.
    fn facts(task: Option<(&str, &str)>, rule: bool) -> String {
        json!({
            "task": task.map(|(action, user)| json!({
                "state": "Running",
                "triggers": ["MSFT_TaskBootTrigger", "MSFT_TaskTimeTrigger"],
                "actions": [action],
                "userId": user,
            })),
            "rule": rule.then(|| json!({
                "enabled": "True", "profile": "Private", "program": "x", "localPort": "8420"
            })),
            "profiles": [],
        })
        .to_string()
    }

    fn place_with(dir: &TempDir, facts: String) -> Place {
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
            system: Box::new(Fake { facts }),
        }
    }

    fn place_in(dir: &TempDir) -> Place {
        place_with(dir, facts(None, false))
    }

    /// The same place with the server among the resources and the facts of a task that is ours.
    fn bundled_place(dir: &TempDir, task: Option<(&str, &str)>, rule: bool) -> Place {
        let mut place = place_in(dir);
        fs::create_dir_all(place.server_executable.parent().unwrap()).unwrap();
        fs::write(&place.server_executable, b"MZ").unwrap();
        let task = task.map(|(action, user)| {
            let action = if action.is_empty() {
                place.server_executable.to_string_lossy().into_owned()
            } else {
                action.to_owned()
            };
            (action, user.to_owned())
        });
        place.system = Box::new(Fake {
            facts: facts(task.as_ref().map(|(a, u)| (a.as_str(), u.as_str())), rule),
        });
        place
    }

    fn must_not_run(_: &str) -> Result<u32, String> {
        panic!("the elevated step must not run");
    }

    /// An elevated step that succeeds and notes the script it was given.
    fn recording<'a>(
        runs: &'a Cell<u32>,
        script: &'a std::cell::RefCell<String>,
    ) -> impl Fn(&str) -> Result<u32, String> + 'a {
        move |text| {
            runs.set(runs.get() + 1);
            *script.borrow_mut() = text.to_owned();
            Ok(0)
        }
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
        let place = bundled_place(&dir, None, false);
        let data = dir.path().join("Zettel Server");

        let error = install(&place, &data.to_string_lossy(), 0, &must_not_run).unwrap_err();

        assert!(error.contains("Port"), "{error}");
        assert!(!data.exists());
    }

    #[test]
    fn a_task_of_our_name_that_starts_something_else_stops_the_install_before_anything_is_asked() {
        let dir = TempDir::new("flow-foreign-install");
        let data = dir.path().join("Zettel Server");
        let foreign = [(r"C:\Tools\other.exe", USER), ("", "S-1-5-21-1-2-3-500")];

        for (action, user) in foreign {
            let place = bundled_place(&dir, Some((action, user)), true);

            let error = install(&place, &data.to_string_lossy(), 8420, &must_not_run).unwrap_err();

            assert_eq!(error, foreign_task_message(&Sid::parse(USER).unwrap()));
            assert!(error.contains(r"\Zettel\"), "{error}");
            assert!(!data.exists());
        }
    }

    #[test]
    fn a_task_of_our_name_that_starts_something_else_stops_the_removal_and_keeps_the_file() {
        let dir = TempDir::new("flow-foreign-remove");
        let place = bundled_place(&dir, Some((r"C:\Tools\other.exe", USER)), true);
        let file = SetupFile::new("D:\\Server".to_owned(), 8420, "x");
        setup_file::write(&place.app_data_dir, &file).unwrap();

        let error = remove(&place, &must_not_run).unwrap_err();

        assert!(
            error.contains("nicht den Server dieser Zettel-Installation"),
            "{error}"
        );
        assert_eq!(setup_file::read(&place.app_data_dir).unwrap(), Some(file));
    }

    #[test]
    fn a_rule_alone_does_not_start_the_elevated_removal() {
        let dir = TempDir::new("flow-rule-only");
        let place = bundled_place(&dir, None, true);
        setup_file::write(
            &place.app_data_dir,
            &SetupFile::new("D:\\Server".to_owned(), 8420, "x"),
        )
        .unwrap();

        let state = remove(&place, &must_not_run).unwrap();

        assert_eq!(state.setup, None);
        assert!(
            state.rule.is_some(),
            "the rule is not ours to remove without a task"
        );
    }

    #[test]
    fn our_own_task_is_removed_by_one_elevated_step_that_names_the_server_it_expects() {
        let dir = TempDir::new("flow-own-remove");
        let place = bundled_place(&dir, Some(("", USER)), true);
        let (runs, script) = (Cell::new(0), std::cell::RefCell::new(String::new()));

        remove(&place, &recording(&runs, &script)).unwrap();

        assert_eq!(runs.get(), 1);
        assert!(script.borrow().contains("Remove-Setup"));
        assert!(script
            .borrow()
            .contains(&STANDARD.encode(place.server_executable.to_str().unwrap())));
    }

    #[test]
    fn our_own_task_is_replaced_by_a_new_install() {
        let dir = TempDir::new("flow-own-install");
        let place = bundled_place(&dir, Some(("", USER)), true);
        let data = dir.path().join("Zettel Server");
        let (runs, script) = (Cell::new(0), std::cell::RefCell::new(String::new()));

        let state = install(
            &place,
            &data.to_string_lossy(),
            8420,
            &recording(&runs, &script),
        )
        .unwrap();

        assert_eq!(runs.get(), 1);
        assert!(script.borrow().contains("Register-ScheduledTask"));
        assert!(state.task.unwrap().ours);
        assert_eq!(
            state.setup.unwrap().task,
            script::task_full_name(&Sid::parse(USER).unwrap())
        );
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

    /// Reads the real PC (the answer of PowerShell and the adapters), changes nothing; what is set up is
    /// not assumed, a PC that has the server set up passes as well.
    #[cfg(windows)]
    #[test]
    fn the_state_and_the_adapters_of_this_pc_are_read() {
        use crate::server_setup::platform::Real;

        let dir = TempDir::new("flow-read");
        let mut place = place_in(&dir);
        place.system = Box::new(Real);

        let state = state(&place).unwrap();
        let adapters = adapters(&Real).unwrap();

        assert_eq!(state.setup, None);
        assert!(adapters.iter().all(|adapter| !adapter.addresses.is_empty()));
    }
}

/// The steps against the real system, in a process that already is elevated: the runner of the
/// workflow `windows-setup.yml`, which runs them one after the other with its own checks in between.
/// They change tasks and firewall rules, so they run only when told to by `ZETTEL_SETUP_TEST_*` and
/// with `--ignored`; a local `cargo test` never gets here.
#[cfg(all(test, windows))]
mod on_a_runner {
    use super::*;
    use crate::server_setup::platform::{self, Real};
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
                system: Box::new(Real),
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
        assert!(task.ours);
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

    /// The workflow made a task of our name that starts something else: the app refuses before the
    /// prompt, and the elevated texts stop by themselves at step 25 when they are run all the same.
    #[test]
    #[ignore = "runs the elevated scripts of the app on the machine; run by windows-setup.yml"]
    fn a_foreign_task_of_our_name_is_refused_and_survives() {
        let Some((place, data, port)) = from_environment() else {
            println!("ZETTEL_SETUP_TEST_* is not set: nothing is done.");
            return;
        };
        let user = Sid::parse(&platform::current_user_sid().unwrap()).unwrap();

        let install_error =
            super::install(&place, &data, port, &platform::run_in_elevated_process).unwrap_err();
        let remove_error = super::remove(&place, &platform::run_in_elevated_process).unwrap_err();
        assert_eq!(install_error, foreign_task_message(&user));
        assert_eq!(remove_error, install_error);

        let executable = ServerExecutable::new(&place.server_executable).unwrap();
        let checked = folder::check_folder(&data, &place.surroundings, &|path| {
            place.system.drive_kind(path)
        })
        .unwrap();
        let install_script = script::install_script(
            &executable,
            &checked,
            std::num::NonZeroU16::new(port).unwrap(),
            &user,
        )
        .unwrap();
        let remove_script = script::remove_script(&place.server_executable, &user).unwrap();
        assert_eq!(platform::run_in_elevated_process(&install_script), Ok(25));
        assert_eq!(platform::run_in_elevated_process(&remove_script), Ok(25));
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
