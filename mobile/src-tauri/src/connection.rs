//! The pairing with one Zettel Server, kept in the system's key store. The token never reaches the
//! webview: the commands return what the app shows and keep the rest here.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_zettel_device::DeviceExt;
use url::Url;

use crate::error::{AppError, ErrorCode};
use crate::outbox::Outbox;
use crate::pairing_link::{self, PairingTarget};
use crate::reads;
use crate::server::{self, Server};
use crate::timer::{self, TimerLock};

const STORE_KEY: &str = "connection";
const PHONE_ROLE: &str = "phone";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub server: Url,
    pub fingerprint: Option<String>,
    pub token: String,
    device_id: String,
    server_name: Option<String>,
}

/// What the app shows about the pairing.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInfo {
    server: String,
    fingerprint: Option<String>,
    device_id: String,
    server_name: Option<String>,
}

impl From<&Connection> for ConnectionInfo {
    fn from(connection: &Connection) -> Self {
        Self {
            server: connection.server.as_str().trim_end_matches('/').to_owned(),
            fingerprint: connection.fingerprint.clone(),
            device_id: connection.device_id.clone(),
            server_name: connection.server_name.clone(),
        }
    }
}

/// The server as the paired device sees it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    name: Option<String>,
    version: Option<String>,
}

#[tauri::command]
pub async fn pair_from_link<R: Runtime>(
    app: AppHandle<R>,
    link: String,
    device_name: String,
) -> Result<ConnectionInfo, AppError> {
    pair(&app, pairing_link::parse_link(&link)?, &device_name).await
}

#[tauri::command]
pub async fn pair_by_hand<R: Runtime>(
    app: AppHandle<R>,
    server: String,
    code: String,
    fingerprint: Option<String>,
    device_name: String,
) -> Result<ConnectionInfo, AppError> {
    let target = pairing_link::pairing_target(&server, &code, fingerprint.as_deref())?;
    pair(&app, target, &device_name).await
}

#[tauri::command]
pub async fn connection<R: Runtime>(app: AppHandle<R>) -> Result<Option<ConnectionInfo>, AppError> {
    Ok(load(&app).await?.as_ref().map(ConnectionInfo::from))
}

/// Asks the server who it is, with the device's token: proves address, certificate and token.
#[tauri::command]
pub async fn check_connection<R: Runtime>(app: AppHandle<R>) -> Result<ServerStatus, AppError> {
    let connection = require(&app).await?;
    let meta = Server::new(&connection.server, connection.fingerprint.as_deref())?
        .meta(Some(&connection.token))
        .await?;
    server::check_api_version(&meta)?;
    Ok(ServerStatus {
        name: meta.name,
        version: meta.version,
    })
}

/// Forgets the pairing on this phone. The server keeps the device; it can be locked there.
/// What waited for this server goes with the pairing: readings, the outbox and a phone timer.
#[tauri::command]
pub async fn unpair<R: Runtime>(app: AppHandle<R>) -> Result<(), AppError> {
    forget_pairing_data(&app).await?;
    blocking(move || app.device().delete_secret(STORE_KEY)).await
}

/// Readings, the outbox and a phone timer belong to one pairing. The timer stays locked until the
/// outbox is empty too, so a timer stopped meanwhile cannot put its entry into the emptied outbox.
async fn forget_pairing_data<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    let timer_lock = app.state::<TimerLock>();
    let _timer = timer_lock.0.lock().await;
    reads::forget(app).await?;
    app.state::<Outbox>().clear(app).await?;
    timer::remove_with_copies(app)?;
    // A camera copy left behind goes with the next receipt; it does not hold up the pairing.
    let _ = app.device().discard_camera_photos();
    Ok(())
}

/// The pairing, or the error that says there is none.
pub async fn require<R: Runtime>(app: &AppHandle<R>) -> Result<Connection, AppError> {
    load(app).await?.ok_or_else(|| {
        AppError::new(
            ErrorCode::NotPaired,
            "Dieses Telefon ist mit keinem Server gekoppelt.",
        )
    })
}

async fn pair<R: Runtime>(
    app: &AppHandle<R>,
    target: PairingTarget,
    device_name: &str,
) -> Result<ConnectionInfo, AppError> {
    // The outbox and readings belong to the server paired now.
    if load(app).await?.is_some() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Dieses Telefon ist schon gekoppelt. Bitte zuerst entkoppeln.",
        ));
    }
    let server = Server::new(&target.server, target.fingerprint.as_deref())?;
    server::check_api_version(&server.meta(None).await?)?;
    let paired = server
        .pair(&target.code, device_name, std::env::consts::OS)
        .await?;
    if paired.role != PHONE_ROLE {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Der Code war für eine Desktop-App. Am Server steht jetzt ein Gerät mit dieser Rolle; bitte dort sperren und einen Code für ein Telefon erzeugen.",
        ));
    }
    let server_name = server
        .meta(Some(&paired.token))
        .await
        .ok()
        .and_then(|meta| meta.name);
    let connection = Connection {
        server: target.server,
        fingerprint: target.fingerprint,
        token: paired.token,
        device_id: paired.device_id,
        server_name,
    };
    let info = ConnectionInfo::from(&connection);
    let stored = serde_json::to_string(&connection).expect("a connection serialises");
    // Unpairing empties these; what is left came through a restore or reinstall and belongs to an
    // earlier pairing. Dropped first: should that fail, nothing is paired.
    forget_pairing_data(app).await?;
    let handle = app.clone();
    blocking(move || handle.device().set_secret(STORE_KEY, &stored)).await?;
    Ok(info)
}

async fn load<R: Runtime>(app: &AppHandle<R>) -> Result<Option<Connection>, AppError> {
    let handle = app.clone();
    let stored = blocking(move || handle.device().secret(STORE_KEY)).await?;
    // An entry an older app wrote in another shape counts as no pairing rather than a dead end.
    Ok(stored.and_then(|json| serde_json::from_str(&json).ok()))
}

/// The key store answers through the platform's main thread; its calls block.
async fn blocking<T: Send + 'static>(
    call: impl FnOnce() -> tauri_plugin_zettel_device::Result<T> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(call)
        .await
        .map_err(|e| {
            AppError::new(
                ErrorCode::Storage,
                format!("Der Schlüsselspeicher antwortet nicht: {e}"),
            )
        })?
        .map_err(|e| AppError::new(ErrorCode::Storage, format!("Schlüsselspeicher: {e}")))
}
