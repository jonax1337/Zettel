//! What needs the operating system: the adapters, the kind of drive, the SID of the user, PowerShell, the
//! prompt of the User Account Control. On a system other than Windows every function answers
//! [UNSUPPORTED].

pub const UNSUPPORTED: &str = "Auf diesem System richtet Zettel den Server noch nicht ein.";

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

#[cfg(not(windows))]
mod other;
#[cfg(not(windows))]
pub use other::*;
