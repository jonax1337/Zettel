//! Setting up a Zettel Server on this PC (plan 6.5, device part): the steps of the assistant of the
//! desktop app that need Windows: the adapters and their networks, the data folder, the one elevated
//! step (firewall rule, task, start), the state and the removal. Windows only; the commands of other
//! systems answer [platform::UNSUPPORTED]. The server itself is a program of its own
//! (`zettel-server.exe` among the resources of the app); this module never runs it as part of the
//! app, it only sets up the task of the Task Scheduler that does.

mod adapters;
mod flow;
mod folder;
mod platform;
mod script;
mod setup_file;
mod state;

use std::path::PathBuf;

use tauri::{AppHandle, Manager};
use zettel_core::paths::{documents_dir, DOCUMENTS_SUBDIR};
use zettel_core::tenants::SANDBOX_DOCUMENTS_SUBDIR;

use crate::paths::{app_config_dir, app_data_dir};
use crate::process::run_blocking;
use crate::tenants::documents_root_of_run;

use adapters::Adapter;
use flow::{FolderCheck, Place};
use folder::Surroundings;
use state::SetupState;

/// The server among the resources of the app (installed by plan 6.6).
const SERVER_RESOURCE: [&str; 2] = ["server", script::SERVER_EXECUTABLE_NAME];
/// The environment variables that name the folders of OneDrive.
const ONEDRIVE_VARIABLES: [&str; 3] = ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"];
/// The suggested data folder below `%LOCALAPPDATA%`.
const SUGGESTED_FOLDER: &str = "Zettel Server";

fn supported() -> Result<(), String> {
    if cfg!(windows) {
        Ok(())
    } else {
        Err(platform::UNSUPPORTED.to_owned())
    }
}

fn place(app: &AppHandle) -> Result<Place, String> {
    let documents = documents_dir();
    let mut app_folders = vec![app_data_dir(app)?, app_config_dir(app)?];
    app_folders.extend(documents_root_of_run(app));
    if let Some(documents) = documents {
        app_folders.push(documents.join(DOCUMENTS_SUBDIR));
        app_folders.push(documents.join(SANDBOX_DOCUMENTS_SUBDIR));
    }
    let resources = app
        .path()
        .resource_dir()
        .map_err(|e| format!("Der Ressourcenordner der App ist nicht zu ermitteln: {e}"))?;
    Ok(Place {
        app_data_dir: app_data_dir(app)?,
        server_executable: SERVER_RESOURCE
            .iter()
            .fold(resources, |path, part| path.join(part)),
        surroundings: Surroundings {
            app_folders,
            synced_roots: ONEDRIVE_VARIABLES
                .iter()
                .filter_map(std::env::var_os)
                .map(PathBuf::from)
                .collect(),
        },
        system: Box::new(platform::Real),
    })
}

/// The adapters of this PC for the address of the server, the home network first.
#[tauri::command]
pub async fn server_setup_adapters() -> Result<Vec<Adapter>, String> {
    supported()?;
    run_blocking(|| flow::adapters(&platform::Real)).await
}

/// The folder the assistant suggests for the data of the server.
#[tauri::command]
pub async fn server_setup_default_folder() -> Result<String, String> {
    supported()?;
    let local = std::env::var_os("LOCALAPPDATA")
        .ok_or("Der lokale Datenordner des Benutzers ist nicht zu ermitteln.")?;
    Ok(PathBuf::from(local)
        .join(SUGGESTED_FOLDER)
        .to_string_lossy()
        .into_owned())
}

/// Whether `path` may be the data folder of the server.
#[tauri::command]
pub async fn server_setup_check_folder(
    app: AppHandle,
    path: String,
) -> Result<FolderCheck, String> {
    supported()?;
    let place = place(&app)?;
    run_blocking(move || Ok(flow::check_folder(&place, &path))).await
}

/// What is set up: the task, the rule, the profile of the home network, whether the server runs.
#[tauri::command]
pub async fn server_setup_state(app: AppHandle) -> Result<SetupState, String> {
    supported()?;
    let place = place(&app)?;
    run_blocking(move || flow::state(&place)).await
}

/// Sets the server up for `data_dir` and `port`; Windows asks once for the permission of an administrator.
#[tauri::command]
pub async fn server_setup_install(
    app: AppHandle,
    data_dir: String,
    port: u16,
) -> Result<SetupState, String> {
    supported()?;
    let place = place(&app)?;
    run_blocking(move || flow::install(&place, &data_dir, port, &platform::run_elevated)).await
}

/// Removes the task, the rule and the file; the data folder stays.
#[tauri::command]
pub async fn server_setup_remove(app: AppHandle) -> Result<SetupState, String> {
    supported()?;
    let place = place(&app)?;
    run_blocking(move || flow::remove(&place, &platform::run_elevated)).await
}
