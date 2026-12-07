//! What needs the operating system: the adapters, the kind of drive, the SID of the user, PowerShell, the
//! prompt of the User Account Control. On a system other than Windows every function answers
//! [UNSUPPORTED].

use std::path::{Path, PathBuf};
#[cfg(any(windows, test))]
use std::sync::atomic::{AtomicBool, Ordering};

use super::adapters::RawAdapter;
use super::folder::DriveKind;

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
}

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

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
}

#[cfg(test)]
impl Fake {
    pub const USER: &'static str = "S-1-5-21-1004336348-1177238915-682003330-1001";

    pub fn with_facts(facts: String) -> Self {
        Self {
            facts,
            sync_roots: vec![],
            adapters_error: None,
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
