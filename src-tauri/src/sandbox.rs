use std::fs;
use std::io;

use tauri::AppHandle;

use crate::data_set;
use crate::paths::app_data_dir;

pub use zettel_core::tenants::SANDBOX_FLAG_FILE as FLAG_FILE;

/// Whether this run works on the sandbox; switching it takes effect at the next start.
#[tauri::command]
pub async fn is_sandbox(app: AppHandle) -> Result<bool, String> {
    Ok(data_set::of_run(&app)?.active.sandbox)
}

/// Whether the next start works on the sandbox: what `set_sandbox` chose, or this run's state.
#[tauri::command]
pub async fn next_sandbox(app: AppHandle) -> Result<bool, String> {
    Ok(app_data_dir(&app)?.join(FLAG_FILE).exists())
}

/// Takes effect at the next start.
#[tauri::command]
pub async fn set_sandbox(app: AppHandle, enabled: bool) -> Result<(), String> {
    let dir = app_data_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let flag = dir.join(FLAG_FILE);
    if enabled {
        fs::write(&flag, b"1").map_err(|e| e.to_string())
    } else {
        match fs::remove_file(&flag) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}
