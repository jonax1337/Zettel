use std::path::Path;

use super::{UserFacts, UNSUPPORTED};
use crate::server_setup::adapters::RawAdapter;
use crate::server_setup::folder::DriveKind;

pub fn raw_adapters() -> Result<Vec<RawAdapter>, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn drive_kind(_: &Path) -> DriveKind {
    DriveKind::Other
}

pub fn current_user() -> Result<UserFacts, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn run_elevated(_: &str) -> Result<u32, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn read_script(_: &str) -> Result<String, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn stop_server(_: &Path, _: &Path) -> Result<(), String> {
    Err(UNSUPPORTED.to_owned())
}
