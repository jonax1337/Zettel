// Prevent additional console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::process::ExitCode;

fn main() -> ExitCode {
    // Before anything else: the child process of a validation must not touch the app's data.
    if let Some(code) = zettel_core::validator::run_as_child() {
        return code;
    }
    zettel_lib::run();
    ExitCode::SUCCESS
}
