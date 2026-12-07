//! What needs the operating system: the adapters, the kind of drive, who the user is, PowerShell, the
//! prompt of the User Account Control. On a system other than Windows every function answers
//! [UNSUPPORTED].

pub const UNSUPPORTED: &str = "Auf diesem System richtet Zettel den Server noch nicht ein.";

/// The user who runs the app, and what Windows will ask for when the app starts something elevated.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserFacts {
    /// The SID of the user, as text.
    pub sid: String,
    /// Whether the prompt asks the user themselves (an administrator with a filtered token, or no
    /// filtering) or another administrator for their password (a standard user). Only the first
    /// can have a task that starts at boot without a stored password (spike S6).
    pub confirms_as_themselves: bool,
}

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

#[cfg(not(windows))]
mod other;
#[cfg(not(windows))]
pub use other::*;
