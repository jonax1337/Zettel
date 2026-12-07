//! Setting up a Zettel Server on this PC (plan 6.5, device part): the steps of the assistant of the
//! desktop app that need Windows: the adapters and their networks, the data folder, the one elevated
//! step (firewall rule, task, start), the state and the removal. Windows only; the commands of other
//! systems answer [platform::UNSUPPORTED]. The server itself is a program of its own
//! (`zettel-server.exe` among the resources of the app); this module never runs it as part of the
//! app, it only sets up the task of the Task Scheduler that does.

mod adapters;
pub(crate) mod admin;
mod admin_client;
#[cfg(test)]
mod admin_live_tests;
mod flow;
mod folder;
mod platform;
mod script;
mod setup_file;
mod state;
mod uninstall;

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};
use zettel_core::paths::{documents_dir, simplify, DOCUMENTS_SUBDIR};
use zettel_core::tenants::{load_config, TenantConfig, SANDBOX_DOCUMENTS_SUBDIR};

use crate::paths::{app_config_dir, app_data_dir};
use crate::process::run_blocking;
use crate::tenants::documents_root_of_run;

use adapters::Adapter;
use flow::{FolderCheck, Place};
use folder::Surroundings;
use platform::System;
use state::SetupState;

pub use uninstall::{is_requested as removal_requested, run as run_removal};

/// The server among the resources of the app (the installer puts it there, plan 6.6).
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

/// `server/zettel-server.exe` below the resource folder. Tauri names that folder with the verbatim prefix
/// (`\\?\`) on Windows; the Task Scheduler, the firewall and the ownership check know the plain path.
fn server_executable_in(resources: PathBuf) -> PathBuf {
    SERVER_RESOURCE
        .iter()
        .fold(simplify(resources), |path, part| path.join(part))
}

/// The folders of the databases of all tenants (`tenants.json`): the folder of a database is the app's,
/// whichever tenant is open.
fn tenant_database_folders(tenants: &TenantConfig) -> Vec<PathBuf> {
    tenants
        .tenants
        .iter()
        .filter_map(|tenant| Path::new(&tenant.path).parent())
        .filter(|folder| !folder.as_os_str().is_empty())
        .map(Path::to_owned)
        .collect()
}

/// The folders of OneDrive: the ones its environment variables name and the ones it registered
/// (every account, and every library of SharePoint and Teams it syncs).
fn synced_roots(system: &dyn System) -> Result<Vec<PathBuf>, String> {
    let mut roots: Vec<PathBuf> = ONEDRIVE_VARIABLES
        .iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect();
    roots.extend(system.sync_roots()?);
    Ok(roots)
}

/// The folders the data folder of the server must stay out of. Read when a folder is judged only: the
/// registry (OneDrive) and `tenants.json` are not what the state and the removal depend on.
fn surroundings_of(app: &AppHandle) -> Result<Surroundings, String> {
    let documents = documents_dir();
    let data_dir = app_data_dir(app)?;
    let mut app_folders = vec![
        data_dir.clone(),
        app_config_dir(app)?,
        documents_root_of_run(app)?,
    ];
    app_folders.extend(tenant_database_folders(&load_config(&data_dir)?));
    // The installer empties `server/` of it at every update (plan 6.6): a data folder there would go with it.
    app_folders.push(simplify(app.path().resource_dir().map_err(|e| {
        format!("Der Ressourcenordner der App ist nicht zu ermitteln: {e}")
    })?));
    if let Some(documents) = documents {
        app_folders.push(documents.join(DOCUMENTS_SUBDIR));
        app_folders.push(documents.join(SANDBOX_DOCUMENTS_SUBDIR));
    }
    Ok(Surroundings {
        app_folders,
        synced_roots: synced_roots(&platform::Real)?,
    })
}

fn place(app: &AppHandle) -> Result<Place, String> {
    let resources = app
        .path()
        .resource_dir()
        .map_err(|e| format!("Der Ressourcenordner der App ist nicht zu ermitteln: {e}"))?;
    let judged = app.clone();
    Ok(Place {
        app_data_dir: app_data_dir(app)?,
        server_executable: server_executable_in(resources),
        surroundings: Box::new(move || surroundings_of(&judged)),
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
    run_blocking(move || flow::check_folder(&place, &path)).await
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

#[cfg(test)]
mod tests {
    use zettel_core::tenants::Tenant;

    use super::*;
    use platform::Fake;

    fn tenant(path: &str) -> Tenant {
        Tenant {
            id: "t1".to_owned(),
            label: "Kunde".to_owned(),
            path: path.to_owned(),
        }
    }

    #[test]
    fn the_folders_of_all_tenant_databases_are_the_apps() {
        let config = TenantConfig {
            active: None,
            tenants: vec![
                tenant(if cfg!(windows) {
                    r"D:\Kunden\A\zettel.db"
                } else {
                    "/kunden/a/zettel.db"
                }),
                tenant(if cfg!(windows) {
                    r"E:\Cloud\b.db"
                } else {
                    "/cloud/b.db"
                }),
            ],
        };

        let folders = tenant_database_folders(&config);

        let expected: Vec<PathBuf> = if cfg!(windows) {
            vec![PathBuf::from(r"D:\Kunden\A"), PathBuf::from(r"E:\Cloud")]
        } else {
            vec![PathBuf::from("/kunden/a"), PathBuf::from("/cloud")]
        };
        assert_eq!(folders, expected);
    }

    #[test]
    fn the_server_is_looked_for_below_the_resources_by_the_plain_path() {
        let plain = |text: &str| PathBuf::from(text).join("server").join("zettel-server.exe");

        assert_eq!(
            server_executable_in(PathBuf::from(r"C:\Program Files\Zettel")),
            plain(r"C:\Program Files\Zettel")
        );
        if cfg!(windows) {
            assert_eq!(
                server_executable_in(PathBuf::from(r"\\?\C:\Program Files\Zettel")),
                plain(r"C:\Program Files\Zettel")
            );
            assert_eq!(
                server_executable_in(PathBuf::from(r"\\?\UNC\pc\share\Zettel")),
                plain(r"\\pc\share\Zettel")
            );
        }
    }

    #[test]
    fn the_synchronized_roots_are_the_environment_and_what_the_registry_names() {
        let mut system = Fake::with_facts(String::new());
        system.sync_roots = vec![
            PathBuf::from(r"C:\Users\x\OneDrive - Firma"),
            PathBuf::from(r"D:\Teams\Projekt"),
        ];

        let roots = synced_roots(&system).unwrap();

        assert!(roots.ends_with(&system.sync_roots));
        for variable in ONEDRIVE_VARIABLES.iter().filter_map(std::env::var_os) {
            assert!(roots.contains(&PathBuf::from(variable)));
        }
    }

    #[test]
    fn a_tenant_without_a_usable_path_names_no_folder() {
        let config = TenantConfig {
            active: None,
            tenants: vec![tenant(""), tenant("zettel.db")],
        };

        assert_eq!(tenant_database_folders(&config), Vec::<PathBuf>::new());
    }
}
