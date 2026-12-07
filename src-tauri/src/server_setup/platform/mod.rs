//! What needs the operating system: the adapters, the kind of drive, the SID of the user, PowerShell, the
//! prompt of the User Account Control. On a system other than Windows every function answers
//! [UNSUPPORTED].

use std::path::Path;

use super::adapters::RawAdapter;
use super::folder::DriveKind;

pub const UNSUPPORTED: &str = "Auf diesem System richtet Zettel den Server noch nicht ein.";

/// How an elevated command ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Elevated {
    /// The exit code of the command.
    Exited(u32),
    /// The command was not done when the time for it ran out. It runs on and may still do its work.
    Unfinished,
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
