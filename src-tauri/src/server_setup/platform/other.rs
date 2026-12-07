use std::path::{Path, PathBuf};

use super::{Elevated, UNSUPPORTED};
use crate::server_setup::adapters::RawAdapter;
use crate::server_setup::folder::DriveKind;

pub fn raw_adapters() -> Result<Vec<RawAdapter>, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn drive_kind(_: &Path) -> DriveKind {
    DriveKind::Other
}

pub fn current_user_sid() -> Result<String, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn sync_roots() -> Result<Vec<PathBuf>, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn run_elevated(_: &str) -> Result<Elevated, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn read_script(_: &str) -> Result<String, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn stop_server(_: &Path, _: &Path) -> Result<(), String> {
    Err(UNSUPPORTED.to_owned())
}
