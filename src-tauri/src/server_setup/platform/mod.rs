//! What needs the operating system: the adapters, the kind of drive, the SID of the user, PowerShell, the
//! prompt of the User Account Control. On a system other than Windows every function answers
//! [UNSUPPORTED].

use std::fmt;
use std::io;
use std::path::{Path, PathBuf};
#[cfg(any(windows, test))]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(test)]
use std::sync::{Arc, Mutex};

use super::adapters::RawAdapter;
use super::folder::DriveKind;
use super::script::Sid;

pub const UNSUPPORTED: &str = "Auf diesem System richtet Zettel den Server noch nicht ein.";

/// How an elevated command ended. Only the Windows part makes one; elsewhere the commands answer
/// [UNSUPPORTED] before any is asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(windows), allow(dead_code))]
pub enum Elevated {
    /// The exit code of the command.
    Exited(u32),
    /// The command was not done when the time for it ran out. It runs on and may still do its work.
    Unfinished,
    /// The command was started, but the wait for it or its exit code could not be had (the text says why).
    /// It may be running or done: what it did is not known.
    Lost(String),
}

/// What the assistant says when an elevated step is asked for while another one has not ended.
#[cfg(any(windows, test))]
pub const ALREADY_RUNNING: &str = "Ein erhöhter Schritt der Einrichtung läuft noch. Bitte warte, bis er fertig ist, und lies danach den Zustand der Einrichtung neu.";

/// The right to run an elevated step: one at a time, as long as the step lives. It is held from before the
/// prompt until the process has ended, also when the app stopped waiting for it, so that a second prompt
/// cannot start a second command over a first that is still at work.
#[cfg(any(windows, test))]
#[derive(Debug)]
pub struct InFlight(&'static AtomicBool);

#[cfg(any(windows, test))]
impl InFlight {
    pub fn take(flag: &'static AtomicBool) -> Result<Self, String> {
        flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| Self(flag))
            .map_err(|_| ALREADY_RUNNING.to_owned())
    }
}

#[cfg(any(windows, test))]
impl Drop for InFlight {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// A file of the server that the app does not read, because another user owns it or may change it: it may
/// not come from the server of this PC. Made by [read_trusted] (Windows only) and told apart by
/// [is_untrusted].
#[derive(Debug)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Untrusted {
    path: PathBuf,
    /// What is wrong with it, as the end of a German sentence that starts with the file.
    why: &'static str,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl Untrusted {
    pub fn new(path: &Path, why: &'static str) -> Self {
        Self {
            path: path.to_owned(),
            why,
        }
    }
}

impl fmt::Display for Untrusted {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "Die Datei {} {}. Zettel liest sie nicht, weil sie dann nicht vom Server dieses PCs stammen muss. Bitte prüfe, wer Zugriff auf den Datenordner des Servers hat.",
            self.path.display(),
            self.why
        )
    }
}

impl std::error::Error for Untrusted {}

/// Whether `error` is the refusal of [read_trusted] for a file that is not trusted.
pub fn is_untrusted(error: &io::Error) -> bool {
    error.get_ref().is_some_and(|inner| inner.is::<Untrusted>())
}

/// What the setup asks of the system. [Real] answers from Windows; the tests of the flow bring their
/// own, so that they run on any system and decide what the system says.
pub trait System: Send + Sync {
    fn drive_kind(&self, path: &Path) -> DriveKind;
    /// The SID of the user who runs the app, as text.
    fn user_sid(&self) -> Result<String, String>;
    /// Runs a PowerShell command without elevation and returns what it printed.
    fn read_script(&self, script: &str) -> Result<String, String>;
    fn raw_adapters(&self) -> Result<Vec<RawAdapter>, String>;
    /// The folders the sync clients of the user have mounted (OneDrive, SharePoint, Teams).
    fn sync_roots(&self) -> Result<Vec<PathBuf>, String>;
    /// Asks the running server to end and waits until it has.
    fn stop_server(&self, executable: &Path, setup_file: &Path) -> Result<(), String>;
    /// Limits who may touch `folder` and everything in it to `user`, the system and the administrators
    /// (see `platform::windows`); an error says, in German, why the user cannot have that folder.
    fn restrict_folder(&self, folder: &Path, user: &Sid) -> Result<(), String>;
    /// Makes a folder that does not exist yet, with those rights from the first moment (no time in which
    /// it inherits what the folder above grants). A folder that is there already is refused.
    fn create_protected_folder(&self, folder: &Path, user: &Sid) -> Result<(), String>;
    /// Refuses a folder below one that other accounts may rename or delete: they could put another folder
    /// in its place, and the server would start in it.
    fn check_parents(&self, folder: &Path, user: &Sid, executable_dir: &Path)
        -> Result<(), String>;
}

pub struct Real;

impl System for Real {
    fn drive_kind(&self, path: &Path) -> DriveKind {
        drive_kind(path)
    }

    fn user_sid(&self) -> Result<String, String> {
        current_user_sid()
    }

    fn read_script(&self, script: &str) -> Result<String, String> {
        read_script(script)
    }

    fn raw_adapters(&self) -> Result<Vec<RawAdapter>, String> {
        raw_adapters()
    }

    fn sync_roots(&self) -> Result<Vec<PathBuf>, String> {
        sync_roots()
    }

    fn stop_server(&self, executable: &Path, setup_file: &Path) -> Result<(), String> {
        stop_server(executable, setup_file)
    }

    fn create_protected_folder(&self, folder: &Path, user: &Sid) -> Result<(), String> {
        create_protected_folder(folder, user)
    }

    fn restrict_folder(&self, folder: &Path, user: &Sid) -> Result<(), String> {
        restrict_folder(folder, user)
    }

    fn check_parents(
        &self,
        folder: &Path,
        user: &Sid,
        executable_dir: &Path,
    ) -> Result<(), String> {
        check_parents(folder, user, executable_dir)
    }
}

#[cfg(windows)]
mod acl;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

/// A fresh temp folder that only the user, the system and the administrators reach, like a data folder.
/// A test that lets the app read files from one needs it: the temp folder of a PC may grant other accounts
/// the right to write (a sandbox adds its own), and the app refuses files that others may change.
#[cfg(test)]
pub fn closed_temp_dir(label: &str) -> crate::testutil::TempDir {
    let dir = crate::testutil::TempDir::new(label);
    #[cfg(windows)]
    {
        let user = Sid::parse(&current_user_sid().unwrap()).unwrap();
        restrict_folder(dir.path(), &user).unwrap();
    }
    dir
}

#[cfg(not(windows))]
mod other;
#[cfg(not(windows))]
pub use other::*;

/// A system that answers from what it is given: fixed disks, this SID, the facts PowerShell would
/// print, no adapters.
#[cfg(test)]
pub struct Fake {
    pub facts: String,
    pub sync_roots: Vec<PathBuf>,
    /// What reading the adapters answers instead of none, when set.
    pub adapters_error: Option<String>,
    /// The folders that were restricted, in the order they were asked for.
    pub restricted: Arc<Mutex<Vec<PathBuf>>>,
    /// The folders that were made with those rights, in the order they were asked for.
    pub created: Arc<Mutex<Vec<PathBuf>>>,
    /// What restricting a folder answers instead of success, when set.
    pub restrict_error: Option<String>,
    /// What checking the folders above a data folder answers instead of success, when set.
    pub parents_error: Option<String>,
}

#[cfg(test)]
impl Fake {
    pub const USER: &'static str = "S-1-5-21-1004336348-1177238915-682003330-1001";

    pub fn with_facts(facts: String) -> Self {
        Self {
            facts,
            sync_roots: vec![],
            adapters_error: None,
            restricted: Arc::default(),
            created: Arc::default(),
            restrict_error: None,
            parents_error: None,
        }
    }
}

#[cfg(test)]
impl System for Fake {
    fn drive_kind(&self, _: &Path) -> DriveKind {
        DriveKind::Fixed
    }

    fn user_sid(&self) -> Result<String, String> {
        Ok(Self::USER.to_owned())
    }

    fn read_script(&self, _: &str) -> Result<String, String> {
        use base64::engine::general_purpose::STANDARD;
        use base64::Engine;

        Ok(STANDARD.encode(&self.facts))
    }

    fn raw_adapters(&self) -> Result<Vec<RawAdapter>, String> {
        self.adapters_error.clone().map_or(Ok(vec![]), Err)
    }

    fn sync_roots(&self) -> Result<Vec<PathBuf>, String> {
        Ok(self.sync_roots.clone())
    }

    fn stop_server(&self, _: &Path, _: &Path) -> Result<(), String> {
        Ok(())
    }

    fn restrict_folder(&self, folder: &Path, _: &Sid) -> Result<(), String> {
        if let Some(message) = &self.restrict_error {
            return Err(message.clone());
        }
        self.restricted.lock().unwrap().push(folder.to_owned());
        Ok(())
    }

    fn create_protected_folder(&self, folder: &Path, _: &Sid) -> Result<(), String> {
        if let Some(message) = &self.restrict_error {
            return Err(message.clone());
        }
        std::fs::create_dir(folder).map_err(|e| e.to_string())?;
        self.created.lock().unwrap().push(folder.to_owned());
        Ok(())
    }

    fn check_parents(&self, _: &Path, _: &Sid, _: &Path) -> Result<(), String> {
        self.parents_error.clone().map_or(Ok(()), Err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_elevated_step_at_a_time_and_the_next_when_the_first_has_ended() {
        static FLAG: AtomicBool = AtomicBool::new(false);

        let first = InFlight::take(&FLAG).unwrap();
        assert_eq!(InFlight::take(&FLAG).unwrap_err(), ALREADY_RUNNING);
        assert_eq!(InFlight::take(&FLAG).unwrap_err(), ALREADY_RUNNING);
        drop(first);

        assert!(InFlight::take(&FLAG).is_ok());
    }
}
