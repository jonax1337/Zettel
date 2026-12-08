//! The steps of the setup, in the order the assistant takes them. The system is reached through
//! `platform::System`; the elevated step comes in as a function, so that the workflow can run it in a
//! process that already is elevated.

use std::fs;
use std::num::NonZeroU16;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::adapters::{self, Adapter};
use super::folder::{self, FolderProblem, FolderState, Surroundings};
use super::platform::{Elevated, System};
use super::script::{self, ServerExecutable, Sid};
use super::setup_file::{self, SetupFile};
use super::state::{self, Facts, SetupState};

/// How the elevated command is run: the script in, how the PowerShell ended out.
pub type RunElevated<'a> = &'a dyn Fn(&str) -> Result<Elevated, String>;

/// What the assistant says when the elevated step is not done after the time it is given. It is not
/// stopped, so what it did and what it did not do is what the state shows.
const UNFINISHED: &str = "Der erhöhte Schritt war nach fünf Minuten noch nicht fertig. Er läuft weiter und kann noch abschließen. Bitte lies den Zustand der Einrichtung neu: Er zeigt, was eingerichtet ist.";

/// What the assistant says when the elevated step was started but its outcome is not known (the wait for it
/// failed): as with [UNFINISHED] it may be done, and the state shows what is.
fn lost_message(detail: &str) -> String {
    format!("Der Ausgang des erhöhten Schritts ist nicht bekannt: {detail} Er kann trotzdem fertig geworden sein. Bitte lies den Zustand der Einrichtung neu: Er zeigt, was eingerichtet ist.")
}

/// The folders a path needed made, so that an aborted setup takes back exactly those and leaves no
/// folder of the user's that was there before. Outermost first, as they were made.
struct MadeFolders(Vec<PathBuf>);

impl MadeFolders {
    /// Makes the data folder and each folder missing on the way to it, the outermost first, each with the
    /// rights of a data folder from the first moment (the user, the system and the administrators, nothing
    /// from the folder above: below the root of a drive that would be "Modify" for every authenticated user).
    /// A data folder that was there before gets the rights instead, and so does what is in it. A folder
    /// above that others may rename or delete refuses it first. A refusal takes back what was made so far.
    fn create(
        system: &dyn System,
        user: &Sid,
        path: &Path,
        executable_dir: &Path,
    ) -> Result<Self, String> {
        system.check_parents(path, user, executable_dir)?;
        let mut missing: Vec<PathBuf> = path
            .ancestors()
            .take_while(|ancestor| !ancestor.exists())
            .map(Path::to_owned)
            .collect();
        missing.reverse();
        if missing.is_empty() {
            system.restrict_folder(path, user)?;
        }
        let mut made = Self(Vec::new());
        for folder in missing {
            if let Err(message) = system.create_protected_folder(&folder, user) {
                made.take_back();
                return Err(message);
            }
            made.0.push(folder);
        }
        Ok(made)
    }

    /// Removes what was made, the innermost first. A folder that holds something by now stays: `remove_dir`
    /// refuses to remove it.
    fn take_back(self) {
        for folder in self.0.into_iter().rev() {
            let _ = fs::remove_dir(folder);
        }
    }
}

/// Where things are on this PC.
pub struct Place {
    /// The app's data folder, where `server-setup.json` goes.
    pub app_data_dir: PathBuf,
    /// `server/zettel-server.exe` of the installed app's resources.
    pub server_executable: PathBuf,
    /// Builds what the data folder must stay out of: it reads the registry and `tenants.json`, so it runs
    /// when a folder is judged (the check and the install) and for nothing else; the state and the removal
    /// do not depend on those reads.
    pub surroundings: Box<dyn Fn() -> Result<Surroundings, String> + Send + Sync>,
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

pub fn check_folder(place: &Place, text: &str) -> Result<FolderCheck, String> {
    let surroundings = (place.surroundings)()?;
    Ok(
        match folder::check_folder(text, &surroundings, &|path| place.system.drive_kind(path)) {
            Ok(checked) => FolderCheck::Ok {
                path: checked.path().to_string_lossy().into_owned(),
                state: checked.state(),
            },
            Err(problem) => FolderCheck::Refused {
                problem,
                message: problem.message().to_owned(),
            },
        },
    )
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

/// What the assistant answers when the firewall rule of our name is somebody else's. The setup
/// neither changes nor removes it.
fn foreign_rule_message(user: &Sid) -> String {
    format!(
        "In der Windows-Firewall liegt unter dem Namen „{}“ schon eine Regel, die nicht zum Server von Zettel gehört. Zettel ändert und entfernt keine fremde Regel. Bitte lösche sie oder gib ihr einen anderen Namen, wenn sie nicht gebraucht wird.",
        script::rule_name(user)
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
    if facts.task_is_ours(&user) == Some(false) {
        return Err(foreign_task_message(&user));
    }
    Ok((user, facts))
}

pub fn adapters(system: &dyn System) -> Result<Vec<Adapter>, String> {
    let user = user_of(system)?;
    let profiles = read_facts(system, &user)?.profiles;
    Ok(adapters::offered(&system.raw_adapters()?, &profiles))
}

/// The state from the facts. The profile of the home network is a hint, not a fact of the setup: when the
/// adapters cannot be read it is left out (and said on the error output) instead of failing the call.
fn state_from(place: &Place, user: &Sid, facts: Facts, setup: Option<SetupFile>) -> SetupState {
    let home = match place.system.raw_adapters() {
        Ok(raw) => adapters::home_profile(&adapters::offered(&raw, &facts.profiles)),
        Err(e) => {
            eprintln!("[server_setup] the profile of the home network is left out: {e}");
            None
        }
    };
    facts.into_state(user, home, setup)
}

/// What is set up now. A task that is not ours is shown as such (`ours: false`), not refused.
pub fn state(place: &Place) -> Result<SetupState, String> {
    let user = user_of(place.system.as_ref())?;
    let facts = read_facts(place.system.as_ref(), &user)?;
    Ok(state_from(
        place,
        &user,
        facts,
        setup_file::read(&place.app_data_dir)?,
    ))
}

/// Sets the server up: the data folder (made by the user, so that it is theirs, and closed to everyone but the
/// user, the system and the administrators; a refusal here changes nothing), then the one elevated step
/// (firewall rule, task, start), then `server-setup.json`.
pub fn install(
    place: &Place,
    data_dir: &str,
    port: u16,
    run_elevated: RunElevated,
) -> Result<SetupState, String> {
    let data = folder::check_folder(data_dir, &(place.surroundings)()?, &|path| {
        place.system.drive_kind(path)
    })
    .map_err(|problem| problem.message().to_owned())?;
    let executable = ServerExecutable::new(&place.server_executable)?;
    let executable_dir = place
        .server_executable
        .parent()
        .map_or_else(PathBuf::new, Path::to_owned);
    let port = NonZeroU16::new(port).ok_or("Der Port muss eine Zahl von 1 bis 65535 sein.")?;
    let (user, facts) = read_own_facts(place)?;
    if facts.rule_is_ours() == Some(false) {
        return Err(foreign_rule_message(&user));
    }
    // An earlier install of this very setup went through, but its step ran past the time it was given
    // (UNFINISHED): task and rule are there and only the file is missing. Another elevated step would
    // only replace what is already right.
    if let Some((folder, finished_port)) = facts.finished_install(&user) {
        let this_setup = finished_port == port.get()
            && folder.eq_ignore_ascii_case(&data.path().to_string_lossy());
        if this_setup && setup_file_if_readable(&place.app_data_dir).is_none() {
            // The folder may be one an older version of the setup left open.
            place
                .system
                .check_parents(data.path(), &user, &executable_dir)?;
            place.system.restrict_folder(data.path(), &user)?;
            return finish(place, &user, facts, &folder, finished_port);
        }
    }
    let script = script::install_script(&executable, &data, port, &user)?;
    // As the user and before the prompt: the folder is the user's, and nobody else may have rights to it.
    let made = MadeFolders::create(place.system.as_ref(), &user, data.path(), &executable_dir)?;

    match run_elevated(&script) {
        Ok(Elevated::Exited(0)) => {}
        Ok(Elevated::Exited(code)) => {
            made.take_back();
            return Err(script::failure_message(code));
        }
        // The command may still make the task (or has made it): the folder stays for it.
        Ok(Elevated::Unfinished) => return Err(UNFINISHED.to_owned()),
        Ok(Elevated::Lost(detail)) => return Err(lost_message(&detail)),
        Err(message) => {
            made.take_back();
            return Err(message);
        }
    }
    // The step is done: what is read now only confirms it.
    let facts = read_facts(place.system.as_ref(), &user)?;
    finish(
        place,
        &user,
        facts,
        &data.path().to_string_lossy(),
        port.get(),
    )
}

/// The end of an install: task and rule are there (`facts`), so `server-setup.json` is written, whatever
/// the file held (a file that cannot be read is no reason to fail an install that went through).
fn finish(
    place: &Place,
    user: &Sid,
    facts: Facts,
    data_dir: &str,
    port: u16,
) -> Result<SetupState, String> {
    let mut now = state_from(place, user, facts, None);
    if now.task.is_none() || now.rule.is_none() {
        return Err("Die Einrichtung ist unvollständig: Aufgabe oder Firewall-Regel fehlen nach dem erhöhten Schritt.".to_owned());
    }
    let file = SetupFile::new(data_dir.to_owned(), port, &script::task_full_name(user));
    setup_file::write(&place.app_data_dir, &file).map_err(|e| {
        format!("Der Server ist eingerichtet, die Datei dazu ließ sich nicht schreiben: {e}")
    })?;
    now.setup = Some(file);
    Ok(now)
}

/// The setup file when it can be read. One that cannot be (it is not JSON) counts as none, with a line on the
/// error output: it must not keep the removal from removing it.
fn setup_file_if_readable(app_data_dir: &Path) -> Option<SetupFile> {
    setup_file::read(app_data_dir).unwrap_or_else(|e| {
        eprintln!("[server_setup] the setup file counts as absent: {e}");
        None
    })
}

/// Takes the task of this app and the rule away (one prompt, none when there is neither a task nor a
/// rule of ours) and the file; the data folder stays. A server that runs is asked
/// to end first, so that it closes its database. A task at the place of ours that is not ours stops it.
pub fn remove(place: &Place, run_elevated: RunElevated) -> Result<SetupState, String> {
    let (user, facts) = read_own_facts(place)?;
    if facts.task_is_ours(&user) == Some(true) || facts.rule_is_ours() == Some(true) {
        if setup_file_if_readable(&place.app_data_dir).is_some() {
            // The task is ended by the elevated step in any case; this is for a clean shutdown, so a failure is no reason to stop.
            let _ = place.system.stop_server(
                &place.server_executable,
                &setup_file::path_in(&place.app_data_dir),
            );
        }
        match run_elevated(&script::remove_script(&user))? {
            Elevated::Exited(0) => {}
            Elevated::Exited(code) => return Err(script::failure_message(code)),
            Elevated::Unfinished => return Err(UNFINISHED.to_owned()),
            Elevated::Lost(detail) => return Err(lost_message(&detail)),
        }
    }
    setup_file::remove(&place.app_data_dir)?;
    state(place)
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::path::Path;

    use serde_json::json;

    use super::*;
    use crate::server_setup::platform::Fake;
    use crate::testutil::TempDir;

    const USER: &str = Fake::USER;
    /// A rule of ours: it names the server of the place as its program.
    const OUR_RULE: Option<&str> = Some("");

    /// What `read.ps1` answers: a task that runs `action` as `user` and/or a rule.
    fn facts(task: Option<(&str, &str)>, rule: Option<&str>) -> String {
        json!({
            "task": task.map(|(action, user)| json!({
                "state": "Running",
                "triggers": ["MSFT_TaskBootTrigger", "MSFT_TaskTimeTrigger"],
                "actions": [action],
                "userId": user,
            })),
            "rule": rule.map(|program| json!({
                "enabled": "True", "profile": "Private", "program": program, "localPort": "8420"
            })),
            "profiles": [],
        })
        .to_string()
    }

    /// The surroundings of a place: the folders of the app it names, no synchronized folder.
    fn around(
        app_folders: Vec<PathBuf>,
    ) -> Box<dyn Fn() -> Result<Surroundings, String> + Send + Sync> {
        Box::new(move || {
            Ok(Surroundings {
                app_folders: app_folders.clone(),
                synced_roots: vec![],
            })
        })
    }

    fn place_with(dir: &TempDir, facts: String) -> Place {
        Place {
            app_data_dir: dir.path().join("appdata"),
            server_executable: dir
                .path()
                .join("resources")
                .join("server")
                .join(script::SERVER_EXECUTABLE_NAME),
            surroundings: around(vec![dir.path().join("appdata")]),
            system: Box::new(Fake::with_facts(facts)),
        }
    }

    fn place_in(dir: &TempDir) -> Place {
        place_with(dir, facts(None, None))
    }

    /// The same place with the server among the resources and the facts of a task that is ours.
    fn bundled_place(dir: &TempDir, task: Option<(&str, &str)>, rule: Option<&str>) -> Place {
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
        let rule = rule.map(|program| {
            if program.is_empty() {
                place.server_executable.to_string_lossy().into_owned()
            } else {
                program.to_owned()
            }
        });
        place.system = Box::new(Fake::with_facts(facts(
            task.as_ref().map(|(a, u)| (a.as_str(), u.as_str())),
            rule.as_deref(),
        )));
        place
    }

    fn must_not_run(_: &str) -> Result<Elevated, String> {
        panic!("the elevated step must not run");
    }

    /// An elevated step that succeeds and notes the script it was given.
    fn recording<'a>(
        runs: &'a Cell<u32>,
        script: &'a std::cell::RefCell<String>,
    ) -> impl Fn(&str) -> Result<Elevated, String> + 'a {
        move |text| {
            runs.set(runs.get() + 1);
            *script.borrow_mut() = text.to_owned();
            Ok(Elevated::Exited(0))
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
        let place = bundled_place(&dir, None, None);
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
            let place = bundled_place(&dir, Some((action, user)), OUR_RULE);

            let error = install(&place, &data.to_string_lossy(), 8420, &must_not_run).unwrap_err();

            assert_eq!(error, foreign_task_message(&Sid::parse(USER).unwrap()));
            assert!(error.contains(r"\Zettel\"), "{error}");
            assert!(!data.exists());
        }
    }

    #[test]
    fn a_rule_of_our_name_for_another_program_stops_the_install_before_anything_is_asked() {
        let dir = TempDir::new("flow-foreign-rule");
        let data = dir.path().join("Zettel Server");
        let place = bundled_place(&dir, None, Some(r"C:\Windows\System32\whoami.exe"));

        let error = install(&place, &data.to_string_lossy(), 8420, &must_not_run).unwrap_err();

        assert_eq!(error, foreign_rule_message(&Sid::parse(USER).unwrap()));
        assert!(error.contains(&format!("ZettelServer-{USER}")), "{error}");
        assert!(!data.exists());
    }

    #[test]
    fn a_task_of_our_name_that_starts_something_else_stops_the_removal_and_keeps_the_file() {
        let dir = TempDir::new("flow-foreign-remove");
        let place = bundled_place(&dir, Some((r"C:\Tools\other.exe", USER)), OUR_RULE);
        let file = SetupFile::new("D:\\Server".to_owned(), 8420, "x");
        setup_file::write(&place.app_data_dir, &file).unwrap();

        let error = remove(&place, &must_not_run).unwrap_err();

        assert!(
            error.contains("nicht den Server dieser Zettel-Installation"),
            "{error}"
        );
        assert_eq!(setup_file::read(&place.app_data_dir).unwrap(), Some(file));
    }

    /// What a failed install may leave behind: its rule, and no task (it made none, or removed it again).
    #[test]
    fn a_rule_of_ours_without_a_task_is_removed_by_the_elevated_step() {
        let dir = TempDir::new("flow-rule-ours-only");
        let place = bundled_place(&dir, None, OUR_RULE);
        setup_file::write(
            &place.app_data_dir,
            &SetupFile::new("D:\\Server".to_owned(), 8420, "x"),
        )
        .unwrap();
        let (runs, script) = (Cell::new(0), std::cell::RefCell::new(String::new()));

        let state = remove(&place, &recording(&runs, &script)).unwrap();

        assert_eq!(runs.get(), 1);
        assert!(script.borrow().contains("Remove-Setup"));
        assert_eq!(state.setup, None);
    }

    #[test]
    fn a_rule_that_is_not_ours_stays_and_asks_for_nothing() {
        let dir = TempDir::new("flow-rule-foreign-only");
        let place = bundled_place(&dir, None, Some(r"C:\Windows\System32\whoami.exe"));

        let state = remove(&place, &must_not_run).unwrap();

        assert!(
            state.rule.is_some(),
            "a rule of another program is not ours to remove"
        );
    }

    #[test]
    fn our_own_task_is_removed_by_one_elevated_step() {
        let dir = TempDir::new("flow-own-remove");
        let place = bundled_place(&dir, Some(("", USER)), OUR_RULE);
        let (runs, script) = (Cell::new(0), std::cell::RefCell::new(String::new()));

        remove(&place, &recording(&runs, &script)).unwrap();

        assert_eq!(runs.get(), 1);
        assert!(script.borrow().contains("Remove-Setup"));
    }

    /// The server of an app that was installed in another place before.
    const OLD_PLACE: &str = r"D:\Alter Ort\server\Zettel-Server.exe";

    #[test]
    fn a_task_of_ours_from_another_place_is_replaced_by_an_install_and_taken_away_by_a_removal() {
        let dir = TempDir::new("flow-other-place");
        let place = bundled_place(&dir, Some((OLD_PLACE, USER)), OUR_RULE);
        let data = dir.path().join("Zettel Server");
        let (runs, script) = (Cell::new(0), std::cell::RefCell::new(String::new()));

        let state = install(
            &place,
            &data.to_string_lossy(),
            8420,
            &recording(&runs, &script),
        )
        .unwrap();
        remove(&place, &recording(&runs, &script)).unwrap();

        assert!(state.task.unwrap().ours);
        assert_eq!(runs.get(), 2);
    }

    #[test]
    fn a_removal_that_failed_or_is_not_done_says_so_and_keeps_the_file() {
        let dir = TempDir::new("flow-remove-ends");
        let place = bundled_place(&dir, Some(("", USER)), OUR_RULE);
        let file = SetupFile::new("D:\\Server".to_owned(), 8420, "x");
        setup_file::write(&place.app_data_dir, &file).unwrap();

        let unfinished = remove(&place, &|_| Ok(Elevated::Unfinished)).unwrap_err();
        let failed = remove(&place, &|_| Ok(Elevated::Exited(30))).unwrap_err();

        assert_eq!(unfinished, UNFINISHED);
        assert_eq!(failed, script::failure_message(30));
        assert_eq!(setup_file::read(&place.app_data_dir).unwrap(), Some(file));
    }

    #[test]
    fn our_own_task_is_replaced_by_a_new_install() {
        let dir = TempDir::new("flow-own-install");
        let place = bundled_place(&dir, Some(("", USER)), OUR_RULE);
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
        assert!(data.is_dir());
        assert!(script.borrow().contains("Register-ScheduledTask"));
        assert!(state.task.unwrap().ours);
        assert_eq!(
            state.setup.unwrap().task,
            script::task_full_name(&Sid::parse(USER).unwrap())
        );
    }

    /// Installs into `data` with an elevated step that ends as `outcome`.
    fn install_ending_as(
        dir: &TempDir,
        data: &Path,
        outcome: Result<Elevated, String>,
    ) -> Result<SetupState, String> {
        let place = bundled_place(dir, None, None);
        install(&place, &data.to_string_lossy(), 8420, &|_| outcome.clone())
    }

    #[test]
    fn a_cancelled_or_failed_elevated_step_takes_back_the_folders_it_made_and_only_those() {
        let dir = TempDir::new("flow-take-back");
        let parent = dir.path().join("neu");
        let data = parent.join("Zettel Server");

        for outcome in [
            Err("abgebrochen".to_owned()),
            Ok(Elevated::Exited(23)),
            Ok(Elevated::Exited(25)),
        ] {
            let error = install_ending_as(&dir, &data, outcome.clone()).unwrap_err();

            match outcome {
                Err(message) => assert_eq!(error, message),
                Ok(Elevated::Exited(code)) => assert_eq!(error, script::failure_message(code)),
                Ok(Elevated::Unfinished | Elevated::Lost(_)) => unreachable!(),
            }
            assert!(!data.exists() && !parent.exists(), "{error}");
            assert!(dir.path().exists());
        }
    }

    #[test]
    fn a_folder_that_was_there_before_stays_when_the_elevated_step_fails() {
        let dir = TempDir::new("flow-keep-existing");
        let data = dir.path().join("Zettel Server");
        fs::create_dir(&data).unwrap();

        install_ending_as(&dir, &data, Ok(Elevated::Exited(22))).unwrap_err();

        assert!(data.is_dir());
    }

    type Folders = std::sync::Arc<std::sync::Mutex<Vec<PathBuf>>>;

    /// A place whose system notes the folders it is asked to make closed and to restrict (the second and
    /// the third value), and refuses them when `refusal` is set.
    fn restricting(dir: &TempDir, refusal: Option<&str>) -> (Place, Folders, Folders) {
        let mut place = bundled_place(dir, None, None);
        let exe = place.server_executable.to_string_lossy().into_owned();
        let mut system = Fake::with_facts(facts(Some((&exe, USER)), Some(&exe)));
        system.restrict_error = refusal.map(str::to_owned);
        let (restricted, created) = (system.restricted.clone(), system.created.clone());
        place.system = Box::new(system);
        (place, restricted, created)
    }

    #[test]
    fn every_folder_the_install_makes_is_made_closed_before_the_prompt_the_outermost_first() {
        let dir = TempDir::new("flow-restrict-new");
        let parent = dir.path().join("neu");
        let data = parent.join("Zettel Server");
        let (place, restricted, created) = restricting(&dir, None);

        install(&place, &data.to_string_lossy(), 8420, &|_| {
            assert_eq!(
                *created.lock().unwrap(),
                [parent.clone(), data.clone()],
                "the folders are made closed when the prompt comes"
            );
            Ok(Elevated::Exited(0))
        })
        .unwrap();

        assert!(
            restricted.lock().unwrap().is_empty(),
            "nothing is changed after it was made"
        );
    }

    #[test]
    fn a_data_folder_that_was_there_is_restricted_too() {
        let dir = TempDir::new("flow-restrict-existing");
        let data = dir.path().join("Zettel Server");
        fs::create_dir(&data).unwrap();
        let (place, restricted, created) = restricting(&dir, None);

        install(&place, &data.to_string_lossy(), 8420, &|_| {
            Ok(Elevated::Exited(0))
        })
        .unwrap();

        assert_eq!(*restricted.lock().unwrap(), [data]);
        assert!(created.lock().unwrap().is_empty());
    }

    #[test]
    fn a_folder_that_cannot_be_restricted_is_refused_before_the_prompt_and_the_folders_made_go() {
        let dir = TempDir::new("flow-restrict-refused");
        let parent = dir.path().join("neu");
        let made = parent.join("Zettel Server");
        let there = dir.path().join("Vorhanden");
        fs::create_dir(&there).unwrap();
        let (place, _, _) = restricting(&dir, Some("gehört dir nicht"));

        for (folder, left) in [(&made, false), (&there, true)] {
            let error =
                install(&place, &folder.to_string_lossy(), 8420, &must_not_run).unwrap_err();

            assert_eq!(error, "gehört dir nicht");
            assert_eq!(folder.exists(), left, "{folder:?}");
        }
        assert!(!parent.exists());
        assert_eq!(setup_file::read(&place.app_data_dir).unwrap(), None);
    }

    #[test]
    fn a_folder_below_one_that_others_may_replace_is_refused_before_anything_is_made() {
        let dir = TempDir::new("flow-parents");
        let parent = dir.path().join("neu");
        let made = parent.join("Zettel Server");
        let there = dir.path().join("Vorhanden");
        fs::create_dir(&there).unwrap();
        let mut place = bundled_place(&dir, None, None);
        let exe = place.server_executable.to_string_lossy().into_owned();
        let mut system = Fake::with_facts(facts(Some((&exe, USER)), Some(&exe)));
        system.parents_error = Some("ein anderes Konto darf den Ordner ersetzen".to_owned());
        let (restricted, created) = (system.restricted.clone(), system.created.clone());
        place.system = Box::new(system);

        for folder in [&made, &there] {
            let error =
                install(&place, &folder.to_string_lossy(), 8420, &must_not_run).unwrap_err();

            assert_eq!(error, "ein anderes Konto darf den Ordner ersetzen");
        }

        assert!(created.lock().unwrap().is_empty());
        assert!(restricted.lock().unwrap().is_empty());
        assert!(!parent.exists());
    }

    #[test]
    fn a_step_that_is_not_done_keeps_the_folder_because_it_may_still_make_the_task() {
        let dir = TempDir::new("flow-unfinished");
        let data = dir.path().join("Zettel Server");

        let error = install_ending_as(&dir, &data, Ok(Elevated::Unfinished)).unwrap_err();

        assert_eq!(error, UNFINISHED);
        assert!(data.is_dir());
        assert_eq!(setup_file::read(&dir.path().join("appdata")).unwrap(), None);
    }

    /// What the facts of a PC show after an install whose step outran its time: our task (started with
    /// the arguments the install gives it) and our rule, but no setup file.
    fn finished_but_unfiled(dir: &TempDir, data: &Path, port: u16) -> Place {
        let mut place = bundled_place(dir, Some(("", USER)), OUR_RULE);
        place.system = Box::new(Fake::with_facts(finished_facts(&place, data, port)));
        place
    }

    fn finished_facts(place: &Place, data: &Path, port: u16) -> String {
        let exe = place.server_executable.to_string_lossy().into_owned();
        json!({
            "task": {
                "state": "Running",
                "triggers": ["MSFT_TaskBootTrigger", "MSFT_TaskTimeTrigger"],
                "actions": [exe],
                "arguments": [format!("serve --data \"{}\" --port {port} --resources \"C:\\Zettel\" --log-file \"{}\"", data.display(), data.join("state").join("server.log").display())],
                "userId": USER,
            },
            "rule": {"enabled": "True", "profile": "Private", "program": exe, "localPort": port.to_string()},
            "profiles": [],
        })
        .to_string()
    }

    #[test]
    fn an_install_that_only_writes_the_file_closes_the_data_folder_first() {
        let dir = TempDir::new("flow-complete-restrict");
        let data = dir.path().join("Zettel Server");
        fs::create_dir(&data).unwrap();
        for (refusal, filed) in [(None, true), (Some("gehört dir nicht"), false)] {
            let mut place = bundled_place(&dir, Some(("", USER)), OUR_RULE);
            let mut system = Fake::with_facts(finished_facts(&place, &data, 8420));
            system.restrict_error = refusal.map(str::to_owned);
            let restricted = system.restricted.clone();
            place.system = Box::new(system);

            let result = install(&place, &data.to_string_lossy(), 8420, &must_not_run);

            assert_eq!(result.is_ok(), refusal.is_none(), "{result:?}");
            assert_eq!(
                *restricted.lock().unwrap(),
                if filed { vec![data.clone()] } else { vec![] }
            );
            assert_eq!(
                setup_file::read(&place.app_data_dir).unwrap().is_some(),
                filed
            );
            fs::remove_dir_all(&place.app_data_dir).ok();
        }
    }

    #[test]
    fn an_install_after_an_unfinished_one_that_did_go_through_only_writes_the_file() {
        let dir = TempDir::new("flow-complete");
        let data = dir.path().join("Zettel Server");
        let place = finished_but_unfiled(&dir, &data, 8420);

        let state = install(&place, &data.to_string_lossy(), 8420, &must_not_run).unwrap();

        let file = state.setup.unwrap();
        assert_eq!(
            (file.port, file.data_dir.as_str()),
            (8420, &*data.to_string_lossy())
        );
        assert_eq!(setup_file::read(&place.app_data_dir).unwrap(), Some(file));
    }

    #[test]
    fn an_install_for_another_folder_or_port_or_over_a_file_runs_the_step_again() {
        let dir = TempDir::new("flow-complete-else");
        let data = dir.path().join("Zettel Server");
        let other = dir.path().join("Anderer Ordner");
        // (folder, port, a setup file is there already)
        for (folder, port, filed) in [
            (&other, 8420, false),
            (&data, 9443, false),
            (&data, 8420, true),
        ] {
            let place = finished_but_unfiled(&dir, &data, 8420);
            if filed {
                setup_file::write(&place.app_data_dir, &SetupFile::new("x".to_owned(), 1, "x"))
                    .unwrap();
            }
            let runs = Cell::new(0);

            install(&place, &folder.to_string_lossy(), port, &|_| {
                runs.set(runs.get() + 1);
                Ok(Elevated::Exited(0))
            })
            .unwrap();

            assert_eq!(runs.get(), 1, "{folder:?} {port} {filed}");
            fs::remove_dir_all(&place.app_data_dir).ok();
        }
    }

    /// The elevated step went through: nothing unrelated may turn that into a failure.
    #[test]
    fn an_install_that_went_through_does_not_fail_on_the_adapters_or_an_old_setup_file() {
        let dir = TempDir::new("flow-after-success");
        let mut place = bundled_place(&dir, Some(("", USER)), OUR_RULE);
        let mut system = Fake::with_facts(facts(
            Some((place.server_executable.to_str().unwrap(), USER)),
            Some(place.server_executable.to_str().unwrap()),
        ));
        system.adapters_error = Some("GetAdaptersAddresses: Fehler 5".to_owned());
        place.system = Box::new(system);
        fs::create_dir_all(&place.app_data_dir).unwrap();
        fs::write(
            setup_file::path_in(&place.app_data_dir),
            "{ das ist kein JSON",
        )
        .unwrap();
        let data = dir.path().join("Zettel Server");

        let state = install(&place, &data.to_string_lossy(), 8420, &|_| {
            Ok(Elevated::Exited(0))
        })
        .unwrap();

        assert_eq!(state.home_profile, None);
        let file = state.setup.unwrap();
        assert_eq!(setup_file::read(&place.app_data_dir).unwrap(), Some(file));
    }

    #[test]
    fn a_removal_does_not_fail_on_a_setup_file_that_is_not_json() {
        let dir = TempDir::new("flow-remove-broken-file");
        let place = bundled_place(&dir, Some(("", USER)), OUR_RULE);
        fs::create_dir_all(&place.app_data_dir).unwrap();
        fs::write(
            setup_file::path_in(&place.app_data_dir),
            "{ das ist kein JSON",
        )
        .unwrap();
        let runs = Cell::new(0);

        let state = remove(&place, &|_| {
            runs.set(runs.get() + 1);
            Ok(Elevated::Exited(0))
        })
        .unwrap();

        assert_eq!(runs.get(), 1);
        assert_eq!(state.setup, None);
        assert!(!setup_file::path_in(&place.app_data_dir).exists());
    }

    #[test]
    fn a_step_whose_outcome_is_lost_keeps_the_folder_and_the_file_and_says_so() {
        let dir = TempDir::new("flow-lost");
        let data = dir.path().join("Zettel Server");
        let lost = || Ok(Elevated::Lost("Fehler 6.".to_owned()));

        let error = install_ending_as(&dir, &data, lost()).unwrap_err();
        let place = bundled_place(&dir, Some(("", USER)), OUR_RULE);
        let file = SetupFile::new("D:\\Server".to_owned(), 8420, "x");
        setup_file::write(&place.app_data_dir, &file).unwrap();
        let removal = remove(&place, &|_| lost()).unwrap_err();

        assert_eq!(error, lost_message("Fehler 6."));
        assert_eq!(removal, error);
        assert!(error.contains("Fehler 6."));
        assert!(data.is_dir(), "the step may still have used the folder");
        assert_eq!(setup_file::read(&place.app_data_dir).unwrap(), Some(file));
    }

    /// The registry and `tenants.json` are read to judge a folder, and for nothing else: a value of the
    /// registry or a file that cannot be read must not keep the state and the removal from working.
    #[test]
    fn broken_surroundings_stop_the_judging_of_a_folder_and_nothing_else() {
        let dir = TempDir::new("flow-surroundings");
        let removals = Cell::new(0);
        let mut place = bundled_place(&dir, Some(("", USER)), OUR_RULE);
        let reads = std::sync::Arc::new(std::sync::atomic::AtomicU32::new(0));
        let counter = reads.clone();
        place.surroundings = Box::new(move || {
            counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Err("tenants.json ist kaputt".to_owned())
        });
        let data = dir.path().join("Zettel Server");

        assert!(state(&place).is_ok());
        assert!(remove(&place, &|_| {
            removals.set(removals.get() + 1);
            Ok(Elevated::Exited(0))
        })
        .is_ok());
        assert_eq!(removals.get(), 1);
        assert_eq!(reads.load(std::sync::atomic::Ordering::SeqCst), 0);
        assert_eq!(
            check_folder(&place, &data.to_string_lossy()),
            Err("tenants.json ist kaputt".to_owned())
        );
        assert_eq!(
            install(&place, &data.to_string_lossy(), 8420, &must_not_run),
            Err("tenants.json ist kaputt".to_owned())
        );
        assert!(!data.exists());
    }

    #[test]
    fn the_verdict_on_a_folder_carries_the_message_for_the_user() {
        let dir = TempDir::new("flow-check");
        let place = place_in(&dir);

        let refused = check_folder(&place, "Zettel").unwrap();
        let fine = check_folder(&place, &dir.path().join("Server").to_string_lossy()).unwrap();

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
    use crate::server_setup::platform::{self, Elevated, Real};
    use crate::server_setup::state::Autostart;

    fn from_environment() -> Option<(Place, String, u16)> {
        let variable = |name: &str| std::env::var(format!("ZETTEL_SETUP_TEST_{name}")).ok();
        let executable = variable("EXE")?;
        Some((
            Place {
                app_data_dir: PathBuf::from(variable("APP_DATA")?),
                server_executable: PathBuf::from(executable),
                surroundings: Box::new(|| {
                    Ok(Surroundings {
                        app_folders: vec![],
                        synced_roots: vec![],
                    })
                }),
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

        assert_eq!(
            platform::run_in_elevated_process(&install_script(&place, &data, port, &user)),
            Ok(Elevated::Exited(25))
        );
        assert_eq!(
            platform::run_in_elevated_process(&script::remove_script(&user)),
            Ok(Elevated::Exited(25))
        );
    }

    /// The workflow made a rule of our name for another program: the app refuses before the prompt, the
    /// install text stops at step 26, and the removal text leaves it alone.
    #[test]
    #[ignore = "runs the elevated scripts of the app on the machine; run by windows-setup.yml"]
    fn a_foreign_rule_of_our_name_is_refused_and_survives() {
        let Some((place, data, port)) = from_environment() else {
            println!("ZETTEL_SETUP_TEST_* is not set: nothing is done.");
            return;
        };
        let user = Sid::parse(&platform::current_user_sid().unwrap()).unwrap();

        let install_error =
            super::install(&place, &data, port, &platform::run_in_elevated_process).unwrap_err();
        assert_eq!(install_error, foreign_rule_message(&user));
        assert!(super::remove(&place, &platform::run_in_elevated_process).is_ok());

        assert_eq!(
            platform::run_in_elevated_process(&install_script(&place, &data, port, &user)),
            Ok(Elevated::Exited(26))
        );
        assert_eq!(
            platform::run_in_elevated_process(&script::remove_script(&user)),
            Ok(Elevated::Exited(0))
        );
    }

    /// The elevated install text for `data`, as the app would send it.
    fn install_script(place: &Place, data: &str, port: u16, user: &Sid) -> String {
        let executable = ServerExecutable::new(&place.server_executable).unwrap();
        let checked = folder::check_folder(data, &(place.surroundings)().unwrap(), &|path| {
            place.system.drive_kind(path)
        })
        .unwrap();
        script::install_script(
            &executable,
            &checked,
            std::num::NonZeroU16::new(port).unwrap(),
            user,
        )
        .unwrap()
    }

    /// The install text with a failure injected after the rule and the task are made (the start does not
    /// work): it ends at step 24, and the run takes back the rule and the task it made.
    #[test]
    #[ignore = "changes the tasks and the firewall of the machine; run by windows-setup.yml"]
    fn a_failed_install_leaves_neither_a_rule_nor_a_task() {
        let Some((place, data, port)) = from_environment() else {
            println!("ZETTEL_SETUP_TEST_* is not set: nothing is done.");
            return;
        };
        let user = Sid::parse(&platform::current_user_sid().unwrap()).unwrap();
        const START: &str = "Start-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName";
        let script = install_script(&place, &data, port, &user);
        assert!(script.contains(START));

        let outcome = platform::run_in_elevated_process(&script.replace(START, "throw 'injected'"));

        assert_eq!(outcome, Ok(Elevated::Exited(24)));
        let state = super::state(&place).unwrap();
        assert_eq!((state.task, state.rule), (None, None));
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
