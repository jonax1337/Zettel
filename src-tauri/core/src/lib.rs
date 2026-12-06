//! Zettel's host logic without Tauri.
//!
//! What belongs to the data set (files below the documents root, the inbox,
//! backups and migrations) lives here and takes a [`Context`] with the
//! directories instead of a Tauri `AppHandle`. The desktop app wraps these
//! functions in Tauri commands of the same name; `zettel-host` offers them on
//! stdin/stdout to the server.

pub mod backup;
mod context;
mod crypto;
pub mod exchange;
pub mod files;
pub mod inbox;
pub mod migrations;
pub mod paths;
pub mod process;
pub mod sidecar;
pub mod tenants;
#[cfg(test)]
mod testutil;
pub mod validator;
pub mod year_archive;

pub use context::{Context, Documents};
