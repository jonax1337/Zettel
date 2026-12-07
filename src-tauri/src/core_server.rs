//! Core calls of a connected desktop app (plan 5.2) and its pairing (5.3). `core/transport.ts` hands
//! the calls of a tick to `core_calls`, which sends them to the paired Zettel Server and returns its
//! results unchanged. The pairing lives in the system's key store, so the token never reaches the
//! webview, and TLS trusts the pairing's certificate as the phone app does (`zettel-client`).

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use reqwest::header::RETRY_AFTER;
use reqwest::redirect::Policy;
use reqwest::{Method, Response, StatusCode};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::async_runtime::{self, Mutex};
use tauri::{AppHandle, Manager, Runtime, State};
use url::Url;
use zettel_client::pairing::{normalize_fingerprint, parse_link, server_address, PairingTarget};
use zettel_client::tls::{self, CertificateProblem};

use crate::connection_mode::{self, ConnectionMode};
use crate::core_events::CoreEvents;
use crate::picked_files::{PickedFiles, SaveTargets};
use crate::tenants::TenantDatabases;

/// The key store entry of the pairing; its service is the app's identifier, so a dev build keeps its
/// own.
const PAIRING_ENTRY: &str = "zettel-server";
/// A server out of reach is reported before the whole timeout has passed.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const LIMITS: Limits = Limits {
    // A request runs up to 100 calls one after another, reports over years among them. The
    // transport needs every request to end, so one the server never answers fails after this.
    timeout: Duration::from_secs(5 * 60),
    short_timeout: SHORT_TIMEOUT,
    // Exports and a year's change log are the largest results; a larger reply is not read.
    max_reply_bytes: 256 * 1024 * 1024,
    // The server holds a poll for changes up to 25 s; one that takes longer is taken as lost.
    poll_timeout: Duration::from_secs(60),
};
/// An error body is Zettel's short JSON; a longer one is not read, the status speaks for it. Pairing
/// and the server's description are as short.
const SHORT_BODY_BYTES: usize = 64 * 1024;
/// A file download fails after this much silence from the server; its total time is not limited.
const DOWNLOAD_IDLE_TIMEOUT: Duration = Duration::from_secs(60);
/// Pairing and asking for the server's description are single short exchanges.
const SHORT_TIMEOUT: Duration = Duration::from_secs(30);
/// The role a pairing code has to carry for the desktop app; a phone may not send core calls.
const DESKTOP_ROLE: &str = "desktop";

pub(crate) const NOT_PAIRED: &str = "Die Desktop-App ist mit keinem Zettel Server gekoppelt.";
const UNREADABLE_PAIRING: &str = "Die gespeicherte Kopplung ist unlesbar. Bitte neu koppeln.";
const UNREACHABLE: &str = "Der Zettel Server ist nicht erreichbar.";
const NOT_PINNED: &str = "Das Zertifikat des Servers passt nicht zum Fingerabdruck der Kopplung. Hat der Server ein neues Zertifikat, bitte neu koppeln.";
const UNTRUSTED: &str = "Das Zertifikat des Servers ist nicht vertrauenswürdig.";
const UNKNOWN_DEVICE: &str =
    "Der Zettel Server kennt diese Desktop-App nicht mehr. Bitte neu koppeln.";
const LOCKED: &str = "Diese Desktop-App ist am Zettel Server gesperrt. Entsperren lässt sie sich in der Geräteverwaltung.";
const UNEXPECTED: &str = "Der Zettel Server hat unerwartet geantwortet.";
const NOT_SENT: &str = "Die Anfrage an den Zettel Server ließ sich nicht aufbauen.";
/// The texts that depend on what a request was: after a lost answer, the calls may have run, the
/// pairing code may be used up, or only the description is missing.
pub(crate) struct Wording {
    pub(crate) no_answer: &'static str,
    pub(crate) too_large: &'static str,
}

const UPLOAD: Wording = Wording {
    no_answer: "Der Zettel Server hat nicht geantwortet. Ob die Datei dort angekommen ist, bleibt offen; bitte noch einmal wählen.",
    too_large: "Die Antwort des Zettel Servers ist zu groß.",
};

const CALLS: Wording = Wording {
    no_answer: "Der Zettel Server hat nicht geantwortet. Ob Änderungen dort angekommen sind, zeigt die Seite nach dem Neuladen.",
    too_large: "Die Antwort des Zettel Servers ist zu groß. Die Aufrufe sind dort trotzdem gelaufen.",
};
const PAIRING: Wording = Wording {
    no_answer: "Der Zettel Server hat auf die Kopplung nicht geantwortet. Der Code kann schon verbraucht sein: Dann am Server das neue Gerät in der Geräteverwaltung sperren und einen neuen Code erzeugen.",
    too_large: "Die Antwort des Zettel Servers auf die Kopplung ist zu groß. Der Code kann schon verbraucht sein: Dann am Server das neue Gerät in der Geräteverwaltung sperren und einen neuen Code erzeugen.",
};
const FILES: Wording = Wording {
    no_answer: "Der Zettel Server hat nicht geantwortet.",
    too_large: "Die Antwort des Zettel Servers ist zu groß.",
};
const INFO: Wording = Wording {
    no_answer: "Der Zettel Server hat nicht geantwortet.",
    too_large: "Die Beschreibung des Zettel Servers ist zu groß.",
};
const DEVICES: Wording = Wording {
    no_answer: "Der Zettel Server hat nicht geantwortet.",
    too_large: "Die Geräteliste des Zettel Servers ist zu groß.",
};
const LOCK: Wording = Wording {
    no_answer: "Der Zettel Server hat nicht geantwortet. Ob das Gerät gesperrt oder entsperrt ist, zeigt die Geräteliste nach dem Neuladen.",
    too_large: "Die Antwort des Zettel Servers ist zu groß.",
};
const INVALID_DEVICE_ID: &str = "Das ist keine Gerätekennung des Zettel Servers.";

const CODE_SPENT: &str = "Die Kopplung ist beim Server angelegt, ließ sich aber nicht speichern, und der Code ist verbraucht: Am Server das neue Gerät in der Geräteverwaltung sperren und einen neuen Code erzeugen.";

const PHONE_CODE: &str = "Dieser Code ist für ein Handy. Für die Desktop-App am Server einen Code mit „zettel-server pair --role desktop“ erzeugen; das eben angelegte Handy-Gerät lässt sich dort sperren.";

/// The pairing as the key store holds it.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredPairing {
    server: String,
    fingerprint: Option<String>,
    token: String,
}

/// A stored pairing that passed the checks of pairing itself.
pub struct Pairing {
    server: Url,
    fingerprint: Option<String>,
    token: String,
}

impl Pairing {
    fn checked(stored: StoredPairing) -> Option<Self> {
        let fingerprint = stored.fingerprint.as_deref().map(normalize_fingerprint);
        Some(Self {
            server: server_address(&stored.server).ok()?,
            fingerprint: fingerprint.transpose().ok()?,
            token: stored.token,
        })
    }
}

#[derive(Clone, Copy)]
struct Limits {
    timeout: Duration,
    /// Pairing and the server's description.
    short_timeout: Duration,
    max_reply_bytes: usize,
    /// A poll for changes, which the server holds while nothing changes.
    poll_timeout: Duration,
}

/// The paired server as the settings show it; name, version and time zone are the server's answer.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    address: String,
    name: Option<String>,
    version: Option<String>,
    /// The server computes day boundaries in its own time zone.
    time_zone: Option<String>,
    /// This app's own entry in the server's device list.
    device_id: Option<String>,
}

impl ServerInfo {
    /// A pairing whose server has not described itself (yet).
    fn paired(address: String) -> Self {
        Self {
            address,
            name: None,
            version: None,
            time_zone: None,
            device_id: None,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    name: Option<String>,
    version: Option<String>,
    time_zone: Option<String>,
    device_id: Option<String>,
}

/// What the app can say about its link to the paired server. Only `Unreachable` (also: the server
/// or a proxy in front of it answers with a 5xx while it restarts) is worth asking again by itself:
/// a locked or unknown device is turned away (and counted against the address's failed attempts)
/// each time, and a refusal has to be read first.
#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum ConnectionState {
    Connected {
        info: ServerInfo,
    },
    Unreachable {
        message: String,
    },
    /// The server locked this device; unlocking it there makes the pairing work again.
    Locked {
        message: String,
    },
    /// There is no usable pairing: none stored, or the server does not know the device or its
    /// certificate any more. Only pairing again helps.
    Unpaired {
        message: String,
    },
    /// The server answered, but not with a description of itself.
    Refused {
        message: String,
    },
}

impl ConnectionState {
    /// The state when there is no client to ask with: no pairing, or no key store.
    pub(crate) fn without_client(message: String) -> Self {
        Self::failed(message.into())
    }

    /// Sorts a failed request by what the app does about it.
    fn failed(Failure { message, status }: Failure) -> Self {
        let unpaired = [NOT_PAIRED, UNREADABLE_PAIRING, UNKNOWN_DEVICE, NOT_PINNED];
        if message == LOCKED {
            Self::Locked { message }
        } else if unpaired.contains(&message.as_str()) {
            Self::Unpaired { message }
        } else if message == UNREACHABLE
            || message == INFO.no_answer
            || status.is_some_and(|status| status.is_server_error())
        {
            Self::Unreachable { message }
        } else {
            Self::Refused { message }
        }
    }
}

/// A device of the server's list, as the device management shows it.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    id: String,
    name: String,
    role: String,
    platform: String,
    created: String,
    last_seen: Option<String>,
    locked: bool,
}

/// A failed request: what to tell the user, and the status of the answer when there was one.
struct Failure {
    message: String,
    status: Option<StatusCode>,
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self {
            message,
            status: None,
        }
    }
}

impl From<Failure> for String {
    fn from(failure: Failure) -> Self {
        failure.message
    }
}

#[derive(Deserialize)]
struct DeviceList {
    devices: Vec<DeviceInfo>,
}

#[derive(Deserialize)]
struct LockedDevice {
    device: DeviceInfo,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PairRequest<'a> {
    code: &'a str,
    device_name: &'a str,
    platform: &'a str,
}

#[derive(Deserialize)]
struct Paired {
    token: String,
    role: String,
}

#[derive(Deserialize)]
struct Reply {
    results: Vec<Value>,
}

/// One answer of the server's change feed (`GET /api/core/events`): where the next poll starts, and
/// the topics other devices changed since the last one.
#[derive(Debug, PartialEq, Deserialize)]
pub(crate) struct Changes {
    pub cursor: String,
    pub topics: Vec<String>,
}

/// Why a poll for changes brought none.
#[derive(Debug, PartialEq)]
pub(crate) enum PollFailure {
    /// The server turned the device away (401: unknown or locked), or there is no pairing to poll
    /// with. Asking again would only count as failed attempts against this computer's address. The
    /// state says why, as the connection state would.
    Refused(ConnectionState),
    /// The server, or a proxy in front of it, does not offer the change feed to this app (403, 404 of
    /// an older server, 409 in companion mode, any other refusal). That says nothing about the app's
    /// other requests; asking again would bring the same answer.
    Unavailable(StatusCode),
    /// The server is busy and names when to come back.
    RetryAfter(Duration),
    /// No answer, or not one of Zettel's; worth trying again.
    Failed,
}

#[derive(Deserialize)]
struct ErrorBody {
    error: ErrorDetail,
}

#[derive(Deserialize)]
pub(crate) struct ErrorDetail {
    code: String,
    message: String,
}

/// The client of the paired server, set up on the first call.
#[derive(Default)]
pub struct CoreServer(Mutex<Option<Arc<CoreClient>>>);

/// Pairing, unpairing and choosing the mode of the next start take turns. Choosing "connected" checks the
/// pairing and writes the flag in one turn, so no unpairing falls between the check and the write and
/// leaves a connected start without a pairing. Every write of the flag goes through here, so it also
/// knows whether this run chose a mode yet: a mode carried over from the webview's storage is older than
/// any choice of this run and does not replace it.
#[derive(Default)]
pub struct PairingChanges {
    turn: Mutex<()>,
    /// Whether this run wrote the mode of the next start; held while the flag is written.
    mode_chosen: std::sync::Mutex<bool>,
}

impl PairingChanges {
    fn store_mode(&self, data_dir: &Path, mode: ConnectionMode) -> Result<(), String> {
        let mut chosen = self.mode_chosen.lock().map_err(|e| e.to_string())?;
        connection_mode::store_in(data_dir, mode)?;
        *chosen = true;
        Ok(())
    }

    /// Writes `mode` unless this run chose one already; whether it wrote.
    fn store_mode_unless_chosen(
        &self,
        data_dir: &Path,
        mode: ConnectionMode,
    ) -> Result<bool, String> {
        let mut chosen = self.mode_chosen.lock().map_err(|e| e.to_string())?;
        if *chosen {
            return Ok(false);
        }
        connection_mode::store_in(data_dir, mode)?;
        *chosen = true;
        Ok(true)
    }
}

/// Sends one request of calls (`{module, name, args}`) and returns one result per call.
#[tauri::command]
pub async fn core_calls<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
    calls: Vec<Value>,
) -> Result<Vec<Value>, String> {
    server.client(&app).await?.calls(calls).await
}

/// Pairs the app with the server of a pairing link, as a device of the role "desktop", and keeps the
/// pairing in the key store. The next core call uses it.
#[tauri::command]
pub async fn pair_core_server<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
    changes: State<'_, PairingChanges>,
    link: String,
    device_name: String,
) -> Result<ServerInfo, String> {
    forget_choices(&app);
    let store = KeyStore::of(&app);
    let version = app.package_info().version.to_string();
    pair_and_keep(&changes, &server, store, version, &link, &device_name).await
}

/// A pairing or unpairing changes what the webview shows: what the user picked or chose before does not carry over.
fn forget_choices<R: Runtime>(app: &AppHandle<R>) {
    app.state::<PickedFiles>().forget_reads();
    app.state::<SaveTargets>().forget();
    app.state::<TenantDatabases>().forget();
}

/// A malformed link is refused before the key store is touched. Without a key store there is
/// nowhere to keep the token, so the code is not redeemed. Once the pairing is stored it holds,
/// even if the server does not describe itself right away: the caller then asks again, and the
/// code is spent.
pub(crate) async fn pair_and_keep(
    changes: &PairingChanges,
    server: &CoreServer,
    store: impl PairingStore,
    version: String,
    link: &str,
    device_name: &str,
) -> Result<ServerInfo, String> {
    let target = parse_link(link).map_err(|e| e.to_string())?;
    let turn = changes.turn.lock().await;
    let checked = store.clone();
    off_runtime(move || checked.check()).await?;
    keep_pairing(turn, server, store, version, &target, device_name).await
}

/// The part of `pair_and_keep` that runs in the turn of the pairing, once the key store is known to work.
async fn keep_pairing(
    turn: tokio::sync::MutexGuard<'_, ()>,
    server: &CoreServer,
    store: impl PairingStore,
    version: String,
    target: &PairingTarget,
    device_name: &str,
) -> Result<ServerInfo, String> {
    let stored = pair(target, device_name, LIMITS.short_timeout).await?;
    let json = serde_json::to_string(&stored).map_err(|e| e.to_string())?;
    let kept = store.clone();
    off_runtime(move || kept.save(&json))
        .await
        .map_err(|e| format!("{CODE_SPENT} {e}"))?;
    // The pairing is kept: asking the server about it is no change, and an unreachable one must not hold up the others.
    drop(turn);
    server.forget().await;
    let described = match server.client_from(store, version).await {
        Ok(client) => client.info().await,
        Err(e) => Err(e),
    };
    Ok(described.unwrap_or_else(|_| ServerInfo::paired(stored.server)))
}

/// How pairing with the server on this PC ended: with a pairing this app already had to it, or a new one.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalPairing {
    pub(crate) info: ServerInfo,
    pub(crate) already_paired: bool,
}

/// Pairs this app with the server on this PC, whose address is `local_address`; `new_link` has the server
/// issue a code and builds the link. Everything happens in the turn of the pairing, so two calls do not
/// both issue a code, and the key store is checked and the current pairing read before any code exists:
/// a pairing to another server stays as it is (unpairing is the user's step), one to this server that its
/// server still accepts is kept, and only one that the server no longer knows is replaced. A pairing
/// that is stored is always a desktop's, `pair` refuses the code of a phone.
pub(crate) async fn pair_with_local_server<Link, Issued>(
    changes: &PairingChanges,
    server: &CoreServer,
    store: impl PairingStore,
    version: String,
    local_address: &Url,
    device_name: &str,
    new_link: Link,
) -> Result<LocalPairing, String>
where
    Link: FnOnce() -> Issued,
    Issued: std::future::Future<Output = Result<String, String>>,
{
    let turn = changes.turn.lock().await;
    let checked = store.clone();
    off_runtime(move || checked.check()).await?;
    let loaded = store.clone();
    let current = match off_runtime(move || loaded.load()).await {
        Ok(current) => current,
        // An entry this version cannot read is what a pairing replaces, as for any code.
        Err(e) if e == UNREADABLE_PAIRING => None,
        Err(e) => return Err(e),
    };
    if let Some(pairing) = current {
        if pairing.server != *local_address {
            return Err(format!(
                "Diese App ist schon mit einem anderen Zettel Server gekoppelt ({}). Zum Koppeln mit dem Server auf diesem PC zuerst die bestehende Kopplung lösen.",
                pairing.server
            ));
        }
        match CoreClient::new(&pairing, version.clone(), LIMITS)?
            .state()
            .await
        {
            ConnectionState::Connected { info } => {
                return Ok(LocalPairing {
                    info,
                    already_paired: true,
                })
            }
            // The server no longer knows this device: the pairing is replaced below.
            ConnectionState::Unpaired { .. } => {}
            ConnectionState::Locked { message }
            | ConnectionState::Unreachable { message }
            | ConnectionState::Refused { message } => return Err(message),
        }
    }
    let target = parse_link(&new_link().await?).map_err(|e| e.to_string())?;
    let info = keep_pairing(turn, server, store, version, &target, device_name).await?;
    Ok(LocalPairing {
        info,
        already_paired: false,
    })
}

/// `pair_with_local_server` with this app's key store.
pub(crate) async fn pair_local_app<R, Link, Issued>(
    app: &AppHandle<R>,
    server: &CoreServer,
    changes: &PairingChanges,
    local_address: &Url,
    device_name: &str,
    new_link: Link,
) -> Result<LocalPairing, String>
where
    R: Runtime,
    Link: FnOnce() -> Issued,
    Issued: std::future::Future<Output = Result<String, String>>,
{
    let store = KeyStore::of(app);
    let version = app.package_info().version.to_string();
    let paired = pair_with_local_server(
        changes,
        server,
        store,
        version,
        local_address,
        device_name,
        new_link,
    )
    .await?;
    // A pairing that stays as it was changes nothing the webview shows.
    if !paired.already_paired {
        forget_choices(app);
    }
    Ok(paired)
}

/// Chooses the mode of the next start (`set_connection_mode`); connected only with a pairing.
pub(crate) async fn choose_mode<R: Runtime>(
    app: &AppHandle<R>,
    changes: &PairingChanges,
    data_dir: &Path,
    mode: ConnectionMode,
) -> Result<(), String> {
    choose_mode_in(changes, KeyStore::of(app), data_dir, mode).await
}

/// Takes the mode the webview kept before Rust did (`carry_over_connection_mode`) unless this run chose
/// one already; whether it did.
pub(crate) async fn carry_over_mode<R: Runtime>(
    app: &AppHandle<R>,
    changes: &PairingChanges,
    data_dir: &Path,
    mode: ConnectionMode,
) -> Result<bool, String> {
    carry_over_mode_in(changes, KeyStore::of(app), data_dir, mode).await
}

async fn choose_mode_in(
    changes: &PairingChanges,
    store: impl PairingStore,
    data_dir: &Path,
    mode: ConnectionMode,
) -> Result<(), String> {
    write_allowed_mode(changes, store, mode, || changes.store_mode(data_dir, mode)).await
}

async fn carry_over_mode_in(
    changes: &PairingChanges,
    store: impl PairingStore,
    data_dir: &Path,
    mode: ConnectionMode,
) -> Result<bool, String> {
    write_allowed_mode(changes, store, mode, || {
        changes.store_mode_unless_chosen(data_dir, mode)
    })
    .await
}

/// Runs `write` for `mode`: local at once (it never connects a start, so it needs neither the pairing
/// nor a turn, which a locked key store can hold), connected only with a pairing, in one turn.
async fn write_allowed_mode<T>(
    changes: &PairingChanges,
    store: impl PairingStore,
    mode: ConnectionMode,
    write: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    if mode == ConnectionMode::Local {
        return write();
    }
    let _turn = changes.turn.lock().await;
    if off_runtime(move || store.load()).await?.is_none() {
        return Err(connection_mode::NOT_PAIRED.to_owned());
    }
    write()
}

/// The paired server's address, read from the key store without asking the server; `None` when the
/// app is not paired.
#[tauri::command]
pub async fn core_server_address<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, String> {
    let store = KeyStore::of(&app);
    let pairing = off_runtime(move || store.load()).await?;
    Ok(pairing.map(|pairing| pairing.server.to_string()))
}

/// Name, version and time zone of the paired server, asked with the pairing's token.
#[tauri::command]
pub async fn core_server_info<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
) -> Result<ServerInfo, String> {
    server.client(&app).await?.info().await
}

/// How the paired server is doing; the reason it is not reachable, locked or usable is part of the
/// answer, so this never fails.
#[tauri::command]
pub async fn core_server_state<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
) -> Result<ConnectionState, String> {
    let version = app.package_info().version.to_string();
    Ok(server_state(&server, KeyStore::of(&app), version).await)
}

async fn server_state(
    server: &CoreServer,
    store: impl PairingStore,
    version: String,
) -> ConnectionState {
    match server.client_from(store, version).await {
        Ok(client) => client.state().await,
        Err(message) => ConnectionState::failed(message.into()),
    }
}

/// The server's devices with role and lock, for the device management (role "desktop" only).
#[tauri::command]
pub async fn core_server_devices<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
) -> Result<Vec<DeviceInfo>, String> {
    server.client(&app).await?.devices().await
}

/// Locks or unlocks a device of the server. The server refuses to lock the calling device itself.
#[tauri::command]
pub async fn core_server_set_device_locked<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
    id: String,
    locked: bool,
) -> Result<DeviceInfo, String> {
    server
        .client(&app)
        .await?
        .set_device_locked(&id, locked)
        .await
}

/// Removes the pairing from the key store and stops following the server's changes; the next start is
/// local. The server keeps the device until it is locked there.
#[tauri::command]
pub async fn unpair_core_server<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
    events: State<'_, CoreEvents>,
    changes: State<'_, PairingChanges>,
) -> Result<(), String> {
    forget_choices(&app);
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    unpair(&changes, &server, &events, KeyStore::of(&app), &data_dir).await
}

/// The mode goes to local first, so no start is ever connected without a pairing, also when removing
/// the pairing fails; when the mode cannot be stored, the pairing stays.
async fn unpair(
    changes: &PairingChanges,
    server: &CoreServer,
    events: &CoreEvents,
    store: impl PairingStore,
    data_dir: &Path,
) -> Result<(), String> {
    let _turn = changes.turn.lock().await;
    changes.store_mode(data_dir, ConnectionMode::Local)?;
    off_runtime(move || store.remove()).await?;
    server.forget().await;
    events.stop();
    Ok(())
}

impl CoreServer {
    /// Whether this app made a client for its pairing since it started (it stays until `forget`).
    pub(crate) async fn holds_client(&self) -> bool {
        self.0.lock().await.is_some()
    }

    pub(crate) async fn client<R: Runtime>(
        &self,
        app: &AppHandle<R>,
    ) -> Result<Arc<CoreClient>, String> {
        let version = app.package_info().version.to_string();
        self.client_from(KeyStore::of(app), version).await
    }

    /// The client of the pairing `store` holds; it is read once and kept until `forget`.
    async fn client_from(
        &self,
        store: impl PairingStore,
        version: String,
    ) -> Result<Arc<CoreClient>, String> {
        let mut client = self.0.lock().await;
        if let Some(client) = client.as_ref() {
            return Ok(client.clone());
        }
        let pairing = off_runtime(move || store.load())
            .await?
            .ok_or_else(|| NOT_PAIRED.to_owned())?;
        let created = Arc::new(CoreClient::new(&pairing, version, LIMITS)?);
        *client = Some(created.clone());
        Ok(created)
    }

    /// Drops the client, so the next call reads the pairing again.
    async fn forget(&self) {
        *self.0.lock().await = None;
    }
}

/// The Secret Service store talks D-Bus synchronously; it must not block the async runtime.
async fn off_runtime<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

/// Where the pairing is kept: the system's key store, a stand-in in tests.
pub(crate) trait PairingStore: Clone + Send + 'static {
    /// The stored pairing; `None` when the app is not paired.
    fn load(&self) -> Result<Option<Pairing>, String>;
    /// Fails when the store cannot keep a pairing; an entry that is missing or unreadable is no failure.
    fn check(&self) -> Result<(), String>;
    fn save(&self, json: &str) -> Result<(), String>;
    /// A missing entry is no failure.
    fn remove(&self) -> Result<(), String>;
}

#[derive(Clone)]
struct KeyStore {
    service: String,
}

impl KeyStore {
    fn of<R: Runtime>(app: &AppHandle<R>) -> Self {
        Self {
            service: app.config().identifier.clone(),
        }
    }
}

impl PairingStore for KeyStore {
    fn load(&self) -> Result<Option<Pairing>, String> {
        stored_pairing(&self.service)
    }

    fn check(&self) -> Result<(), String> {
        key_store_usable(pairing_entry(&self.service).and_then(|entry| entry.get_password()))
    }

    fn save(&self, json: &str) -> Result<(), String> {
        store_pairing(&self.service, json)
    }

    fn remove(&self) -> Result<(), String> {
        remove_pairing(&self.service)
    }
}

fn pairing_entry(service: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(service, PAIRING_ENTRY)
}

fn stored_pairing(service: &str) -> Result<Option<Pairing>, String> {
    pairing_from(pairing_entry(service).and_then(|entry| entry.get_password()))
}

fn store_pairing(service: &str, json: &str) -> Result<(), String> {
    pairing_entry(service)
        .and_then(|entry| entry.set_password(json))
        .map_err(|e| key_store_error(&e))
}

fn remove_pairing(service: &str) -> Result<(), String> {
    match pairing_entry(service).and_then(|entry| entry.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(key_store_error(&e)),
    }
}

/// Only a missing entry means "not paired". Any other failure of the key store refuses to connect,
/// so the token is never kept anywhere else.
fn pairing_from(stored: keyring::Result<String>) -> Result<Option<Pairing>, String> {
    match stored {
        Ok(json) => serde_json::from_str(&json)
            .ok()
            .and_then(Pairing::checked)
            .map(Some)
            .ok_or_else(|| UNREADABLE_PAIRING.to_owned()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) if is_unreadable(&e) => Err(UNREADABLE_PAIRING.to_owned()),
        Err(e) => Err(key_store_error(&e)),
    }
}

fn is_unreadable(error: &keyring::Error) -> bool {
    matches!(
        error,
        keyring::Error::BadEncoding(_) | keyring::Error::BadDataFormat(..)
    )
}

/// What reading the entry says about the store: a missing or unreadable entry still means a
/// working store that a new pairing replaces.
fn key_store_usable(read: keyring::Result<String>) -> Result<(), String> {
    match read {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) if is_unreadable(&e) => Ok(()),
        Err(e) => Err(key_store_error(&e)),
    }
}

/// keyring sets its store up once per process, so a store started later needs a restart.
fn key_store_error(error: &keyring::Error) -> String {
    format!(
        "Ohne den Schlüsselspeicher des Betriebssystems verbindet Zettel nicht mit einem Server (unter Linux: Secret Service, etwa GNOME Keyring oder KWallet; danach Zettel neu starten). Er meldet: {error}"
    )
}

/// Redeems the code of a pairing link at its server. Only a code for the role "desktop" gives a
/// pairing; the pairing to store.
async fn pair(
    target: &PairingTarget,
    device_name: &str,
    timeout: Duration,
) -> Result<StoredPairing, String> {
    let client = http_client(target.fingerprint.as_deref(), timeout)?;
    let url = target
        .server
        .join("api/v1/pair")
        .map_err(|_| UNEXPECTED.to_owned())?;
    let request = PairRequest {
        code: &target.code,
        device_name: device_name.trim(),
        platform: std::env::consts::OS,
    };
    let response = client
        .post(url)
        .json(&request)
        .send()
        .await
        .map_err(|e| request_error(e, &PAIRING))?;
    let status = response.status();
    let body = body(response, SHORT_BODY_BYTES, &PAIRING).await?;
    if !status.is_success() {
        // A refused code is no unknown device: the server's own message says why.
        return Err(server_message(status, error_detail(&body)));
    }
    let paired: Paired = serde_json::from_slice(&body).map_err(|_| UNEXPECTED.to_owned())?;
    if paired.role != DESKTOP_ROLE {
        return Err(PHONE_CODE.to_owned());
    }
    Ok(StoredPairing {
        server: target.server.to_string(),
        fingerprint: target.fingerprint.clone(),
        token: paired.token,
    })
}

/// A client that trusts only the pinned certificate (without a fingerprint, the web PKI), never
/// follows a redirect and never speaks plain HTTP; the whole of a request is limited to `timeout`.
/// Whether the server at `address` shows the certificate that `fingerprint` names, asked with a request that
/// needs no token: any answer will do, only the connection has to hold. Used before a code is issued for a
/// link with that fingerprint, which a certificate that is not the server's would waste.
pub(crate) async fn check_pinned(address: &Url, fingerprint: &str) -> Result<(), String> {
    let url = address
        .join("api/v1/meta")
        .map_err(|_| UNEXPECTED.to_owned())?;
    http_client(Some(fingerprint), LIMITS.short_timeout)?
        .get(url)
        .send()
        .await
        .map(|_| ())
        .map_err(|e| request_error(e, &INFO))
}

fn http_client(fingerprint: Option<&str>, timeout: Duration) -> Result<reqwest::Client, String> {
    built(client_builder(fingerprint)?.timeout(timeout))
}

/// The client for files, which can be as large as 512 MiB: a slow line must not end a download that
/// is still coming in, so only the silence between two reads is limited, not the whole transfer.
fn download_client(fingerprint: Option<&str>, idle: Duration) -> Result<reqwest::Client, String> {
    built(client_builder(fingerprint)?.read_timeout(idle))
}

fn built(builder: reqwest::ClientBuilder) -> Result<reqwest::Client, String> {
    builder
        .build()
        .map_err(|e| format!("Die Verbindung ließ sich nicht einrichten: {e}"))
}

pub(crate) fn client_builder(fingerprint: Option<&str>) -> Result<reqwest::ClientBuilder, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = tls::client_config(fingerprint, provider)
        .map_err(|e| format!("TLS ließ sich nicht einrichten: {e}"))?;
    Ok(reqwest::Client::builder()
        .tls_backend_preconfigured(config)
        // A redirect could carry the token or the code to plain HTTP or another host.
        .redirect(Policy::none())
        .https_only(true)
        .connect_timeout(CONNECT_TIMEOUT))
}

pub struct CoreClient {
    server: Url,
    calls_url: Url,
    events_url: Url,
    token: String,
    version: String,
    client: reqwest::Client,
    /// For `file`: limits the silence, not the whole transfer.
    file_client: reqwest::Client,
    short_timeout: Duration,
    max_reply_bytes: usize,
    poll_timeout: Duration,
}

impl CoreClient {
    /// `version` is the app's: the server runs the calls only for its own version.
    fn new(pairing: &Pairing, version: String, limits: Limits) -> Result<Self, String> {
        let client = http_client(pairing.fingerprint.as_deref(), limits.timeout)?;
        let file_client = download_client(pairing.fingerprint.as_deref(), DOWNLOAD_IDLE_TIMEOUT)?;
        let calls_url = pairing
            .server
            .join("api/core/calls")
            .map_err(|_| UNREADABLE_PAIRING.to_owned())?;
        let events_url = pairing
            .server
            .join("api/core/events")
            .map_err(|_| UNREADABLE_PAIRING.to_owned())?;
        Ok(Self {
            server: pairing.server.clone(),
            calls_url,
            events_url,
            token: pairing.token.clone(),
            version,
            client,
            file_client,
            short_timeout: limits.short_timeout,
            max_reply_bytes: limits.max_reply_bytes,
            poll_timeout: limits.poll_timeout,
        })
    }

    /// The server's address as `core_server_address` gives it.
    pub(crate) fn address(&self) -> String {
        self.server.to_string()
    }

    async fn calls(&self, calls: Vec<Value>) -> Result<Vec<Value>, String> {
        let response = self
            .client
            .post(self.calls_url.clone())
            .bearer_auth(&self.token)
            .json(&json!({ "version": self.version, "calls": calls }))
            .send()
            .await
            .map_err(|e| request_error(e, &CALLS))?;
        let body = success_body(response, self.max_reply_bytes, &CALLS).await?;
        serde_json::from_slice::<Reply>(&body)
            .map(|reply| reply.results)
            .map_err(|_| UNEXPECTED.to_owned())
    }

    /// Asks for a file of the server's data set by the path the core returned for it. The response
    /// comes back with its body unread: a file can be larger than any reply to the calls.
    pub(crate) async fn file(&self, path: &str) -> Result<Response, String> {
        let url = self
            .server
            .join("api/core/files")
            .map_err(|_| UNREADABLE_PAIRING.to_owned())?;
        let response = self
            .file_client
            .post(url)
            .bearer_auth(&self.token)
            .json(&json!({ "path": path }))
            .send()
            .await
            .map_err(|e| request_error(e, &FILES))?;
        let status = response.status();
        if status.is_success() {
            return Ok(response);
        }
        let body = body(response, SHORT_BODY_BYTES, &FILES)
            .await
            .unwrap_or_default();
        Err(refusal(status, &body))
    }

    /// A short request with the pairing's token whose answer is a short JSON document.
    async fn short_json<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        wording: &Wording,
    ) -> Result<T, Failure> {
        let url = self
            .server
            .join(path)
            .map_err(|_| Failure::from(UNREADABLE_PAIRING.to_owned()))?;
        let response = self
            .client
            .request(method, url)
            .bearer_auth(&self.token)
            .timeout(self.short_timeout)
            .send()
            .await
            .map_err(|e| request_error(e, wording))?;
        let body = success_body(response, SHORT_BODY_BYTES, wording).await?;
        serde_json::from_slice(&body).map_err(|_| UNEXPECTED.to_owned().into())
    }

    async fn info(&self) -> Result<ServerInfo, String> {
        Ok(self.described().await?)
    }

    async fn described(&self) -> Result<ServerInfo, Failure> {
        let meta: Meta = self.short_json(Method::GET, "api/v1/meta", &INFO).await?;
        Ok(ServerInfo {
            address: self.server.to_string(),
            name: meta.name,
            version: meta.version,
            time_zone: meta.time_zone,
            device_id: meta.device_id,
        })
    }

    /// The server runs core calls only for the version of this app, so another version is no
    /// working link, however well it answers.
    async fn state(&self) -> ConnectionState {
        match self.described().await {
            Ok(info) => match info.version.as_deref() {
                Some(server) if server != self.version => ConnectionState::Refused {
                    message: format!(
                        "Der Zettel Server hat Version {server}, diese Desktop-App Version {}. Beide müssen aus demselben Release stammen.",
                        self.version
                    ),
                },
                _ => ConnectionState::Connected { info },
            },
            Err(failure) => ConnectionState::failed(failure),
        }
    }

    async fn devices(&self) -> Result<Vec<DeviceInfo>, String> {
        let list: DeviceList = self
            .short_json(Method::GET, "api/v1/devices", &DEVICES)
            .await?;
        Ok(list.devices)
    }

    async fn set_device_locked(&self, id: &str, locked: bool) -> Result<DeviceInfo, String> {
        // The id becomes a path segment: only what the server hands out as an id may pass.
        if id.is_empty()
            || !id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(INVALID_DEVICE_ID.to_owned());
        }
        let action = if locked { "lock" } else { "unlock" };
        let path = format!("api/v1/devices/{id}/{action}");
        let answer: LockedDevice = self.short_json(Method::POST, &path, &LOCK).await?;
        Ok(answer.device)
    }

    /// The topics changed after `after` (the cursor of the last answer); without one, where to start.
    /// The server holds the poll until something changes or its time is up.
    pub(crate) async fn changes(&self, after: Option<&str>) -> Result<Changes, PollFailure> {
        let mut url = self.events_url.clone();
        if let Some(after) = after {
            url.query_pairs_mut().append_pair("after", after);
        }
        let response = self
            .client
            .get(url)
            .bearer_auth(&self.token)
            .timeout(self.poll_timeout)
            .send()
            .await
            .map_err(|_| PollFailure::Failed)?;
        let status = response.status();
        if !status.is_success() {
            return Err(poll_failure(response).await);
        }
        let body = body(response, SHORT_BODY_BYTES, &INFO)
            .await
            .map_err(|_| PollFailure::Failed)?;
        serde_json::from_slice(&body).map_err(|_| PollFailure::Failed)
    }
}

/// A refusal does not change by asking again; a busy server says when to come back. A 408 is a proxy
/// in between that gave up waiting for the held poll: asking again is right. Only a 401 is about the
/// device itself.
async fn poll_failure(response: Response) -> PollFailure {
    let status = response.status();
    let busy = matches!(
        status,
        StatusCode::TOO_MANY_REQUESTS | StatusCode::SERVICE_UNAVAILABLE
    );
    let timed_out = status == StatusCode::REQUEST_TIMEOUT;
    match retry_after(&response) {
        Some(wait) if busy => PollFailure::RetryAfter(wait),
        _ if status == StatusCode::UNAUTHORIZED => {
            let body = body(response, SHORT_BODY_BYTES, &INFO)
                .await
                .unwrap_or_default();
            PollFailure::Refused(ConnectionState::failed(Failure {
                message: refusal(status, &body),
                status: Some(status),
            }))
        }
        _ if status.is_client_error() && !busy && !timed_out => PollFailure::Unavailable(status),
        _ => PollFailure::Failed,
    }
}

/// `Retry-After` in seconds, the form the Zettel Server sends.
fn retry_after(response: &Response) -> Option<Duration> {
    let seconds = response.headers().get(RETRY_AFTER)?.to_str().ok()?;
    seconds.trim().parse().ok().map(Duration::from_secs)
}

impl CoreClient {
    /// Sends `file` as the body of a POST to `route` (`query` after the question mark) and returns
    /// the body of the answer. The file is one request: the token goes along as for the calls, the
    /// answer is a short JSON.
    pub(crate) async fn post_file(
        &self,
        route: &str,
        query: &[(&str, &str)],
        file: Vec<u8>,
    ) -> Result<Vec<u8>, String> {
        let mut url = self
            .server
            .join(route)
            .map_err(|_| UNREADABLE_PAIRING.to_owned())?;
        url.query_pairs_mut().extend_pairs(query);
        let response = self
            .client
            .post(url)
            .bearer_auth(&self.token)
            .header(reqwest::header::CONTENT_TYPE, "application/octet-stream")
            .body(file)
            .send()
            .await
            .map_err(|e| request_error(e, &UPLOAD))?;
        success_body(response, SHORT_BODY_BYTES, &UPLOAD)
            .await
            .map_err(String::from)
    }
}

/// The body of a successful response, at most `limit` bytes; an error status becomes its message.
async fn success_body(
    response: Response,
    limit: usize,
    wording: &Wording,
) -> Result<Vec<u8>, Failure> {
    let status = response.status();
    if !status.is_success() {
        let body = body(response, SHORT_BODY_BYTES, wording)
            .await
            .unwrap_or_default();
        return Err(Failure {
            message: refusal(status, &body),
            status: Some(status),
        });
    }
    Ok(body(response, limit, wording).await?)
}

/// The body, at most `limit` bytes.
pub(crate) async fn body(
    mut response: Response,
    limit: usize,
    wording: &Wording,
) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(wording.too_large.to_owned());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| request_error(e, wording))?
    {
        if bytes.len() + chunk.len() > limit {
            return Err(wording.too_large.to_owned());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

/// Without a connection nothing went out. After it, a lost answer may hide calls that ran, so that
/// case gets its own message.
fn request_error(error: reqwest::Error, wording: &Wording) -> String {
    match tls::certificate_problem(&error) {
        Some(CertificateProblem::NotPinned) => NOT_PINNED,
        Some(CertificateProblem::Untrusted) => UNTRUSTED,
        None if error.is_builder() => NOT_SENT,
        None if error.is_connect() => UNREACHABLE,
        None => wording.no_answer,
    }
    .to_owned()
}

/// The message of an error status to a paired device: Zettel's own where the server sent one.
fn refusal(status: StatusCode, body: &[u8]) -> String {
    match (status, error_detail(body)) {
        (StatusCode::UNAUTHORIZED, Some(detail)) if detail.code == "DEVICE_LOCKED" => {
            LOCKED.to_owned()
        }
        (StatusCode::UNAUTHORIZED, _) => UNKNOWN_DEVICE.to_owned(),
        (status, detail) => server_message(status, detail),
    }
}

pub(crate) fn error_detail(body: &[u8]) -> Option<ErrorDetail> {
    serde_json::from_slice::<ErrorBody>(body)
        .ok()
        .map(|body| body.error)
}

pub(crate) fn server_message(status: StatusCode, detail: Option<ErrorDetail>) -> String {
    detail.map(|detail| detail.message).unwrap_or_else(|| {
        format!(
            "Der Zettel Server hat mit Fehler {} geantwortet.",
            status.as_u16()
        )
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use std::io::ErrorKind;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;
    use std::time::Instant;

    use rustls::pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};
    use rustls::{ServerConfig, ServerConnection, StreamOwned};

    use super::*;

    const TOKEN: &str = "secret-token";
    const SHORT: Limits = Limits {
        timeout: Duration::from_secs(1),
        max_reply_bytes: 64,
        short_timeout: Duration::from_secs(1),
        poll_timeout: Duration::from_secs(1),
    };

    /// SHORT's reply limit with the real timeouts: a test that gets an answer must not lose it to a
    /// second's timeout on a loaded machine (that reads as "no answer" instead of the case under test).
    const SMALL_REPLIES: Limits = Limits {
        timeout: LIMITS.timeout,
        short_timeout: LIMITS.short_timeout,
        poll_timeout: LIMITS.poll_timeout,
        ..SHORT
    };

    /// A request as the fake server got it: the request and header lines, and the body.
    pub(crate) struct Received {
        pub(crate) head: String,
        body: Value,
        /// The body as it came, for a request that is no JSON.
        pub(crate) raw: Vec<u8>,
    }

    /// The port of a one-request HTTPS server that answers nothing, and what it got.
    pub(crate) fn silent_tls_server() -> (u16, mpsc::Receiver<Received>) {
        let (pairing, received) = serve(None);
        (pairing.server.port().unwrap(), received)
    }

    /// A one-request HTTPS server with a fresh self-signed certificate. It answers with `reply`
    /// (from the status line on), or not at all. The pairing with it, and the request it got.
    fn serve(reply: Option<String>) -> (Pairing, mpsc::Receiver<Received>) {
        serve_paced(reply.map(|reply| vec![(Duration::ZERO, reply)]))
    }

    /// Like `serve`, but the reply comes in parts, each after its pause.
    fn serve_paced(reply: Option<Vec<(Duration, String)>>) -> (Pairing, mpsc::Receiver<Received>) {
        let certified = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
        let cert = certified.cert.der().clone();
        let fingerprint = tls::fingerprint(cert.as_ref());
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(
            certified.signing_key.serialize_der(),
        ));
        let config =
            ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
                .with_safe_default_protocol_versions()
                .unwrap()
                .with_no_client_auth()
                .with_single_cert(vec![cert], key)
                .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (sent, received) = mpsc::channel();
        thread::spawn(move || {
            let (socket, _) = listener.accept().unwrap();
            let connection = ServerConnection::new(Arc::new(config)).unwrap();
            let mut stream = StreamOwned::new(connection, socket);
            let request = read_request(&mut stream);
            let _ = sent.send(request);
            match reply {
                Some(parts) => {
                    for (pause, part) in parts {
                        thread::sleep(pause);
                        let _ = stream.write_all(part.as_bytes());
                        let _ = stream.flush();
                    }
                }
                None => thread::sleep(Duration::from_secs(10)),
            }
        });
        let pairing = Pairing {
            server: Url::parse(&format!("https://127.0.0.1:{port}")).unwrap(),
            fingerprint: Some(fingerprint),
            token: TOKEN.to_owned(),
        };
        (pairing, received)
    }

    /// Reads one request; a failed handshake leaves both parts empty.
    fn read_request(stream: &mut impl Read) -> Received {
        let mut reader = BufReader::new(stream);
        let mut head = String::new();
        let mut length = 0;
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                break;
            }
            if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                length = value.trim().parse().unwrap();
            }
            head.push_str(&line);
        }
        let mut body = vec![0; length];
        let _ = reader.read_exact(&mut body);
        Received {
            head,
            body: serde_json::from_slice(&body).unwrap_or(Value::Null),
            raw: body,
        }
    }

    fn response(status: &str, headers: &str, body: &str) -> Option<String> {
        Some(format!(
            "HTTP/1.1 {status}\r\ncontent-type: application/json\r\n{headers}connection: close\r\n\r\n{body}"
        ))
    }

    pub(crate) fn json_response(status: &str, body: &str) -> Option<String> {
        response(status, &format!("content-length: {}\r\n", body.len()), body)
    }

    /// The client of a pairing with a one-request server answering `reply`, and the request it got.
    pub(crate) fn client_answering(
        reply: Option<String>,
    ) -> (CoreClient, mpsc::Receiver<Received>) {
        let (pairing, received) = serve(reply);
        let client = CoreClient::new(&pairing, "9.9.9".to_owned(), LIMITS).unwrap();
        (client, received)
    }

    /// The app's state of a paired app whose client asks a one-request server answering `reply`.
    pub(crate) fn server_answering(reply: Option<String>) -> CoreServer {
        let (pairing, _) = serve(reply);
        let client = CoreClient::new(&pairing, "9.9.9".to_owned(), LIMITS).unwrap();
        CoreServer(Mutex::new(Some(Arc::new(client))))
    }

    /// A plain TCP listener that should never see a connection; its port.
    fn untouched_listener() -> (TcpListener, u16) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        (listener, port)
    }

    fn nobody_connected(listener: &TcpListener) -> bool {
        listener.set_nonblocking(true).unwrap();
        matches!(listener.accept(), Err(e) if e.kind() == ErrorKind::WouldBlock)
    }

    fn list_customers() -> Value {
        json!({ "module": "db/queries", "name": "listCustomers", "args": "[[]]" })
    }

    fn call(pairing: &Pairing, limits: Limits) -> Result<Vec<Value>, String> {
        let client = CoreClient::new(pairing, "9.9.9".to_owned(), limits)?;
        async_runtime::block_on(client.calls(vec![list_customers()]))
    }

    #[test]
    fn the_calls_go_to_the_server_with_token_and_version() {
        let reply = r#"{"results":[{"ok":true,"value":"[[]]"}]}"#;
        let (pairing, received) = serve(json_response("200 OK", reply));

        let results = call(&pairing, LIMITS).unwrap();

        assert_eq!(results, vec![json!({ "ok": true, "value": "[[]]" })]);
        let request = received.recv().unwrap();
        assert!(
            request
                .head
                .starts_with("POST /api/core/calls HTTP/1.1\r\n"),
            "{}",
            request.head
        );
        assert!(
            request
                .head
                .contains(&format!("authorization: Bearer {TOKEN}\r\n")),
            "{}",
            request.head
        );
        assert_eq!(
            request.body,
            json!({ "version": "9.9.9", "calls": [list_customers()] })
        );
    }

    fn post(pairing: &Pairing, file: &[u8]) -> Result<Vec<u8>, String> {
        let client = CoreClient::new(pairing, "9.9.9".to_owned(), LIMITS)?;
        let query = [("purpose", "document"), ("name", "Rechnung März & Co.pdf")];
        async_runtime::block_on(client.post_file("api/desktop/uploads", &query, file.to_vec()))
    }

    #[test]
    fn a_file_goes_to_the_server_as_the_body_with_token_purpose_and_name() {
        let reply = r#"{"path":"/srv/cache/uploads/1/a.pdf","name":"a.pdf"}"#;
        let (pairing, received) = serve(json_response("201 Created", reply));
        let file = [0u8, 159, 146, 150, b'%', b'P', b'D', b'F'];

        let answer = post(&pairing, &file).unwrap();

        assert_eq!(answer, reply.as_bytes());
        let request = received.recv().unwrap();
        assert!(
            request.head.starts_with(
                "POST /api/desktop/uploads?purpose=document&name=Rechnung+M%C3%A4rz+%26+Co.pdf HTTP/1.1\r\n"
            ),
            "{}",
            request.head
        );
        assert!(
            request
                .head
                .contains(&format!("authorization: Bearer {TOKEN}\r\n")),
            "{}",
            request.head
        );
        assert!(
            request
                .head
                .contains("content-type: application/octet-stream\r\n"),
            "{}",
            request.head
        );
        assert_eq!(request.raw, file);
    }

    #[test]
    fn a_file_of_another_certificate_is_not_sent_and_the_token_stays_home() {
        let (mut pairing, received) = serve(json_response("201 Created", "{}"));
        pairing.fingerprint = Some("0".repeat(64));

        assert_eq!(post(&pairing, b"%PDF-").unwrap_err(), NOT_PINNED);
        assert_eq!(received.recv().unwrap().head, "");
    }

    #[test]
    fn a_file_the_server_refuses_shows_its_message() {
        let body = r#"{"error":{"code":"UNSUPPORTED_FILE","message":"Diese Datei ist hier nicht zulässig."}}"#;
        let (pairing, _) = serve(json_response("415 Unsupported Media Type", body));

        assert_eq!(
            post(&pairing, b"hallo").unwrap_err(),
            "Diese Datei ist hier nicht zulässig."
        );
    }

    #[test]
    fn a_file_without_an_answer_says_it_may_have_arrived() {
        let (pairing, _) = serve(None);
        let client = CoreClient::new(&pairing, "9.9.9".to_owned(), SHORT).unwrap();

        let lost = async_runtime::block_on(client.post_file(
            "api/desktop/uploads",
            &[],
            b"%PDF-".to_vec(),
        ))
        .unwrap_err();

        assert_eq!(lost, UPLOAD.no_answer);
    }

    #[test]
    fn another_certificate_gets_neither_calls_nor_token() {
        let (mut pairing, received) = serve(json_response("200 OK", r#"{"results":[]}"#));
        pairing.fingerprint = Some("0".repeat(64));

        assert_eq!(call(&pairing, LIMITS).unwrap_err(), NOT_PINNED);
        assert_eq!(received.recv().unwrap().head, "");
    }

    #[test]
    fn without_a_fingerprint_a_self_signed_certificate_is_refused() {
        let (mut pairing, _) = serve(json_response("200 OK", r#"{"results":[]}"#));
        pairing.fingerprint = None;

        assert_eq!(call(&pairing, LIMITS).unwrap_err(), UNTRUSTED);
    }

    #[test]
    fn a_server_that_never_answers_fails_the_request_after_the_timeout() {
        let (pairing, _) = serve(None);
        let started = Instant::now();

        assert_eq!(call(&pairing, SHORT).unwrap_err(), CALLS.no_answer);
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn nobody_listening_is_unreachable() {
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let pairing = Pairing {
            server: Url::parse(&format!("https://127.0.0.1:{port}")).unwrap(),
            fingerprint: Some("0".repeat(64)),
            token: TOKEN.to_owned(),
        };

        assert_eq!(call(&pairing, LIMITS).unwrap_err(), UNREACHABLE);
    }

    #[test]
    fn an_unknown_or_locked_device_is_told_so() {
        let unknown = r#"{"error":{"code":"UNAUTHORIZED","message":"Das Token ist ungültig."}}"#;
        let (pairing, _) = serve(json_response("401 Unauthorized", unknown));
        assert_eq!(call(&pairing, LIMITS).unwrap_err(), UNKNOWN_DEVICE);

        let locked = r#"{"error":{"code":"DEVICE_LOCKED","message":"Dieses Gerät ist gesperrt."}}"#;
        let (pairing, _) = serve(json_response("401 Unauthorized", locked));
        assert_eq!(call(&pairing, LIMITS).unwrap_err(), LOCKED);
    }

    #[test]
    fn a_refusal_of_the_server_shows_its_message() {
        let mismatch =
            r#"{"error":{"code":"VERSION_MISMATCH","message":"Verschiedene Versionen."}}"#;
        let (pairing, _) = serve(json_response("409 Conflict", mismatch));

        assert_eq!(
            call(&pairing, LIMITS).unwrap_err(),
            "Verschiedene Versionen."
        );
    }

    #[test]
    fn a_status_from_something_in_between_is_named() {
        let (pairing, _) = serve(json_response("502 Bad Gateway", ""));

        assert_eq!(
            call(&pairing, LIMITS).unwrap_err(),
            "Der Zettel Server hat mit Fehler 502 geantwortet."
        );
    }

    #[test]
    fn a_reply_over_the_limit_is_not_read() {
        let large = "x".repeat(SMALL_REPLIES.max_reply_bytes + 1);
        let (pairing, _) = serve(json_response("200 OK", &large));
        assert_eq!(call(&pairing, SMALL_REPLIES).unwrap_err(), CALLS.too_large);

        let chunked = format!("{:x}\r\n{large}\r\n0\r\n\r\n", large.len());
        let (pairing, _) = serve(response(
            "200 OK",
            "transfer-encoding: chunked\r\n",
            &chunked,
        ));
        assert_eq!(call(&pairing, SMALL_REPLIES).unwrap_err(), CALLS.too_large);
    }

    #[test]
    fn a_redirect_is_not_followed() {
        let (elsewhere, port) = untouched_listener();
        let location =
            format!("location: https://127.0.0.1:{port}/api/core/calls\r\ncontent-length: 0\r\n");
        let (pairing, _) = serve(response("307 Temporary Redirect", &location, ""));

        assert_eq!(
            call(&pairing, LIMITS).unwrap_err(),
            "Der Zettel Server hat mit Fehler 307 geantwortet."
        );
        assert!(nobody_connected(&elsewhere));
    }

    #[test]
    fn plain_http_is_never_sent() {
        let (listener, port) = untouched_listener();
        let pairing = Pairing {
            server: Url::parse(&format!("http://127.0.0.1:{port}")).unwrap(),
            fingerprint: None,
            token: TOKEN.to_owned(),
        };

        assert_eq!(call(&pairing, LIMITS).unwrap_err(), NOT_SENT);
        assert!(nobody_connected(&listener));
    }

    #[test]
    fn a_long_error_body_is_not_read() {
        let message = "x".repeat(SHORT_BODY_BYTES);
        let long = json!({ "error": { "code": "BAD_REQUEST", "message": message } }).to_string();
        let (pairing, _) = serve(json_response("400 Bad Request", &long));

        assert_eq!(
            call(&pairing, LIMITS).unwrap_err(),
            "Der Zettel Server hat mit Fehler 400 geantwortet."
        );
    }

    #[test]
    fn a_reply_without_results_is_unexpected() {
        let (pairing, _) = serve(json_response("200 OK", r#"{"result":1}"#));

        assert_eq!(call(&pairing, LIMITS).unwrap_err(), UNEXPECTED);
    }

    #[test]
    fn only_a_missing_entry_means_not_paired() {
        let stored = r#"{"server":"https://zettel.example:8443/","fingerprint":null,"token":"t","deviceId":"d"}"#;
        let pairing = pairing_from(Ok(stored.to_owned())).unwrap().unwrap();
        assert_eq!(pairing.server.as_str(), "https://zettel.example:8443/");
        assert_eq!(pairing.token, "t");

        assert!(pairing_from(Err(keyring::Error::NoEntry))
            .unwrap()
            .is_none());
        for unreadable in [
            pairing_from(Ok("{".to_owned())),
            pairing_from(Err(keyring::Error::BadEncoding(vec![0xff]))),
        ] {
            assert_eq!(unreadable.err().unwrap(), UNREADABLE_PAIRING);
        }
        for refused in [
            keyring::Error::NoDefaultStore,
            keyring::Error::NoStorageAccess("gesperrt".into()),
        ] {
            let message = pairing_from(Err(refused)).err().unwrap();
            assert!(
                message.starts_with("Ohne den Schlüsselspeicher"),
                "{message}"
            );
        }
    }

    #[test]
    fn a_stored_pairing_is_checked_like_a_new_one() {
        let fingerprint = "7a1dd22a9f30aa76f90dd046d0f08a9c82aae1f5159964980c413643adcaa82e";
        let stored = |server: &str, fingerprint: &str| {
            json!({ "server": server, "fingerprint": fingerprint, "token": "t" }).to_string()
        };

        let pairing = pairing_from(Ok(stored(
            "https://zettel.example:8443",
            &fingerprint.to_uppercase(),
        )))
        .unwrap()
        .unwrap();
        assert_eq!(pairing.fingerprint.as_deref(), Some(fingerprint));

        for (server, pin) in [
            ("http://zettel.example:8443", fingerprint),
            ("https://zettel.example/zettel", fingerprint),
            ("https://user:secret@zettel.example", fingerprint),
            ("https://zettel.example:8443", "abc"),
        ] {
            assert_eq!(
                pairing_from(Ok(stored(server, pin))).err().unwrap(),
                UNREADABLE_PAIRING,
                "{server} {pin}"
            );
        }
    }

    /// Writes and reads a pairing in the real key store under a scratch service, then deletes it.
    #[test]
    #[ignore = "uses the system's key store"]
    fn a_pairing_round_trips_through_the_key_store() {
        let service = format!("digital.laux.zettel.test-{}", std::process::id());
        let entry = keyring::Entry::new(&service, PAIRING_ENTRY).unwrap();
        let stored = json!({
            "server": "https://zettel.example:8443/",
            "fingerprint": "a".repeat(64),
            "token": "t".repeat(64),
            "deviceId": "0f3c2e9a-6b1d-4c8e-9a7f-2d5b8e1c4a6f",
        });
        entry.set_password(&stored.to_string()).unwrap();

        let pairing = stored_pairing(&service);
        entry.delete_credential().unwrap();

        assert_eq!(pairing.unwrap().unwrap().token, "t".repeat(64));
        assert!(stored_pairing(&service).unwrap().is_none());
    }

    /// Stores, reads and removes a pairing in the real key store as the commands do.
    #[test]
    #[ignore = "uses the system's key store"]
    fn pairing_and_unpairing_use_the_key_store() {
        let service = format!("digital.laux.zettel.test-pair-{}", std::process::id());
        let stored = StoredPairing {
            server: "https://zettel.example:8443/".to_owned(),
            fingerprint: Some("b".repeat(64)),
            token: "u".repeat(64),
        };

        store_pairing(&service, &serde_json::to_string(&stored).unwrap()).unwrap();
        let read = stored_pairing(&service);
        remove_pairing(&service).unwrap();

        assert_eq!(read.unwrap().unwrap().token, "u".repeat(64));
        assert!(stored_pairing(&service).unwrap().is_none());
        assert_eq!(remove_pairing(&service), Ok(()));
    }

    /// A pairing to a port where nobody answers, and the listener to check that nobody was asked.
    fn unreachable_pairing() -> (TcpListener, Pairing) {
        let (listener, port) = untouched_listener();
        let pairing = Pairing {
            server: Url::parse(&format!("https://127.0.0.1:{port}")).unwrap(),
            fingerprint: Some(tls::fingerprint(b"unused")),
            token: TOKEN.to_owned(),
        };
        (listener, pairing)
    }

    fn link_to(pairing: &Pairing) -> String {
        let fingerprint = pairing.fingerprint.as_deref().unwrap();
        format!(
            "zettel://pair?u=https%3A%2F%2F{}&c=abcd-2345&f={fingerprint}",
            pairing.server.authority().replace(':', "%3A")
        )
    }

    fn pair_with(link: &str, name: &str) -> Result<StoredPairing, String> {
        let target = parse_link(link).map_err(|e| e.to_string())?;
        async_runtime::block_on(pair(&target, name, LIMITS.short_timeout))
    }

    fn pair_with_timeout(link: &str, timeout: Duration) -> Result<StoredPairing, String> {
        let target = parse_link(link).map_err(|e| e.to_string())?;
        async_runtime::block_on(pair(&target, "Büro-PC", timeout))
    }

    const SERVER_VERSION: &str = "9.9.9";
    const PAIRED_REPLY: &str = r#"{"token":"new-token","deviceId":"d1","role":"desktop"}"#;

    /// A key store in memory that counts how often the pairing was read.
    #[derive(Clone, Default)]
    pub(crate) struct FakeStore {
        kept: Arc<std::sync::Mutex<Option<String>>>,
        loads: Arc<std::sync::atomic::AtomicUsize>,
        without_key_store: bool,
        save_fails: bool,
        /// Each load, having read the pairing, meets the test here twice: once to say so, once to go on.
        paused_loads: Option<Arc<std::sync::Barrier>>,
    }

    impl FakeStore {
        fn without_key_store() -> Self {
            Self {
                without_key_store: true,
                ..Self::default()
            }
        }

        fn failing_to_save() -> Self {
            Self {
                save_fails: true,
                ..Self::default()
            }
        }

        fn holding(pairing: &Pairing, token: &str) -> Self {
            let store = Self::default();
            store.keep(pairing, token);
            store
        }

        fn keep(&self, pairing: &Pairing, token: &str) {
            let stored = json!({ "server": pairing.server.as_str(), "fingerprint": pairing.fingerprint, "token": token });
            *self.kept.lock().unwrap() = Some(stored.to_string());
        }

        pub(crate) fn kept(&self) -> Option<String> {
            self.kept.lock().unwrap().clone()
        }

        fn loads(&self) -> usize {
            self.loads.load(std::sync::atomic::Ordering::SeqCst)
        }
    }

    impl PairingStore for FakeStore {
        fn load(&self) -> Result<Option<Pairing>, String> {
            self.loads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.check()?;
            let loaded = self
                .kept()
                .map(|json| pairing_from(Ok(json)))
                .transpose()
                .map(Option::flatten);
            if let Some(pause) = &self.paused_loads {
                pause.wait();
                pause.wait();
            }
            loaded
        }

        fn check(&self) -> Result<(), String> {
            let read = if self.without_key_store {
                Err(keyring::Error::NoDefaultStore)
            } else {
                Err(keyring::Error::NoEntry)
            };
            key_store_usable(read)
        }

        fn save(&self, json: &str) -> Result<(), String> {
            self.check()?;
            if self.save_fails {
                return Err("Der Schlüsselspeicher ist voll.".to_owned());
            }
            *self.kept.lock().unwrap() = Some(json.to_owned());
            Ok(())
        }

        fn remove(&self) -> Result<(), String> {
            *self.kept.lock().unwrap() = None;
            Ok(())
        }
    }

    fn pair_local(
        changes: &PairingChanges,
        store: &FakeStore,
        local_address: &Url,
        link: &str,
        issued: &Arc<std::sync::atomic::AtomicUsize>,
    ) -> Result<LocalPairing, String> {
        async_runtime::block_on(pair_local_async(
            changes,
            store.clone(),
            local_address.clone(),
            link.to_owned(),
            issued.clone(),
        ))
    }

    async fn pair_local_async(
        changes: &PairingChanges,
        store: FakeStore,
        local_address: Url,
        link: String,
        issued: Arc<std::sync::atomic::AtomicUsize>,
    ) -> Result<LocalPairing, String> {
        pair_with_local_server(
            changes,
            &CoreServer::default(),
            store,
            SERVER_VERSION.to_owned(),
            &local_address,
            "Büro-PC",
            move || async move {
                issued.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                Ok(link)
            },
        )
        .await
    }

    fn no_codes() -> Arc<std::sync::atomic::AtomicUsize> {
        Arc::default()
    }

    fn codes(issued: &Arc<std::sync::atomic::AtomicUsize>) -> usize {
        issued.load(std::sync::atomic::Ordering::SeqCst)
    }

    #[test]
    fn a_pairing_to_another_server_stays_and_no_code_is_issued() {
        let (other, _) = serve(None);
        let store = FakeStore::holding(&other, "old-token");
        let before = store.kept();
        let issued = no_codes();
        let local = Url::parse("https://127.0.0.1:1/").unwrap();

        let refused = pair_local(&PairingChanges::default(), &store, &local, "x", &issued)
            .err()
            .unwrap();

        assert!(
            refused.contains("mit einem anderen Zettel Server gekoppelt"),
            "{refused}"
        );
        assert!(refused.contains(other.server.as_str()), "{refused}");
        assert_eq!(codes(&issued), 0);
        assert_eq!(store.kept(), before);
    }

    #[test]
    fn a_pairing_to_this_server_that_it_accepts_stays_without_a_code() {
        let meta = r#"{"name":"Büro-PC","role":"desktop","deviceId":"d1"}"#;
        let (pairing, _) = serve(json_response("200 OK", meta));
        let store = FakeStore::holding(&pairing, "old-token");
        let before = store.kept();
        let issued = no_codes();

        let paired = pair_local(
            &PairingChanges::default(),
            &store,
            &pairing.server,
            "x",
            &issued,
        )
        .unwrap();

        assert!(paired.already_paired);
        assert_eq!(paired.info.device_id.as_deref(), Some("d1"));
        assert_eq!(codes(&issued), 0);
        assert_eq!(store.kept(), before);
    }

    #[test]
    fn a_pairing_this_server_no_longer_knows_is_replaced() {
        let unknown = r#"{"error":{"code":"UNAUTHORIZED","message":"Unbekanntes Gerät."}}"#;
        let (old, _) = serve(json_response("401 Unauthorized", unknown));
        let (new, _) = serve(json_response("201 Created", PAIRED_REPLY));
        let store = FakeStore::holding(&old, "old-token");
        let issued = no_codes();

        let paired = pair_local(
            &PairingChanges::default(),
            &store,
            &old.server,
            &link_to(&new),
            &issued,
        )
        .unwrap();

        assert!(!paired.already_paired);
        assert_eq!(codes(&issued), 1);
        let kept = store.kept().unwrap();
        assert!(
            kept.contains("new-token") && kept.contains(new.server.as_str()),
            "{kept}"
        );
    }

    #[test]
    fn a_pairing_that_cannot_be_read_is_replaced() {
        let (new, _) = serve(json_response("201 Created", PAIRED_REPLY));
        let store = FakeStore::default();
        *store.kept.lock().unwrap() = Some("not a pairing".to_owned());
        let issued = no_codes();

        let paired = pair_local(
            &PairingChanges::default(),
            &store,
            &new.server,
            &link_to(&new),
            &issued,
        )
        .unwrap();

        assert!(!paired.already_paired);
        assert_eq!(codes(&issued), 1);
    }

    #[test]
    fn without_a_key_store_no_code_is_issued() {
        let issued = no_codes();
        let local = Url::parse("https://127.0.0.1:1/").unwrap();

        let refused = pair_local(
            &PairingChanges::default(),
            &FakeStore::without_key_store(),
            &local,
            "x",
            &issued,
        );

        assert!(refused.is_err());
        assert_eq!(codes(&issued), 0);
    }

    #[test]
    fn calls_at_the_same_time_issue_one_code() {
        let (new, _) = serve(json_response("201 Created", PAIRED_REPLY));
        let changes = Arc::new(PairingChanges::default());
        let store = FakeStore::default();
        let issued = no_codes();
        let call = || {
            let (changes, store, issued) = (changes.clone(), store.clone(), issued.clone());
            let (local, link) = (new.server.clone(), link_to(&new));
            async_runtime::spawn(async move {
                pair_local_async(&changes, store, local, link, issued).await
            })
        };

        let (first, second) = (call(), call());
        let results =
            async_runtime::block_on(async { (first.await.unwrap(), second.await.unwrap()) });

        assert_eq!(codes(&issued), 1);
        assert_eq!(
            [&results.0, &results.1]
                .iter()
                .filter(|r| r.is_ok())
                .count(),
            1
        );
    }

    fn keep_pairing(store: &FakeStore, pairing: &Pairing) -> Result<ServerInfo, String> {
        keep_pairing_at(&CoreServer::default(), store, pairing)
    }

    fn keep_pairing_at(
        server: &CoreServer,
        store: &FakeStore,
        pairing: &Pairing,
    ) -> Result<ServerInfo, String> {
        async_runtime::block_on(pair_and_keep(
            &PairingChanges::default(),
            server,
            store.clone(),
            SERVER_VERSION.to_owned(),
            &link_to(pairing),
            "Büro-PC",
        ))
    }

    #[test]
    fn without_a_key_store_the_code_is_not_redeemed() {
        let (listener, pairing) = unreachable_pairing();
        let store = FakeStore::without_key_store();

        let refused = keep_pairing(&store, &pairing).err().unwrap();

        assert!(
            refused.starts_with("Ohne den Schlüsselspeicher"),
            "{refused}"
        );
        assert!(nobody_connected(&listener));
        assert_eq!(store.kept(), None);
    }

    #[test]
    fn a_malformed_link_is_refused_before_the_key_store_is_read() {
        let store = FakeStore::without_key_store();
        let server = CoreServer::default();

        let refused = async_runtime::block_on(pair_and_keep(
            &PairingChanges::default(),
            &server,
            store.clone(),
            SERVER_VERSION.to_owned(),
            "https://zettel.example/?c=ABCD2345",
            "Büro-PC",
        ));

        assert_eq!(
            refused.err().unwrap(),
            "Das ist kein Kopplungslink von Zettel."
        );
    }

    #[test]
    fn a_pairing_that_cannot_be_saved_says_the_code_is_spent() {
        let (pairing, _) = serve(json_response("201 Created", PAIRED_REPLY));
        let store = FakeStore::failing_to_save();

        let refused = keep_pairing(&store, &pairing).err().unwrap();

        assert_eq!(
            refused,
            format!("{CODE_SPENT} Der Schlüsselspeicher ist voll.")
        );
        assert_eq!(store.kept(), None);
    }

    #[test]
    fn pairing_gives_up_its_turn_before_it_asks_the_server_about_itself() {
        let (pairing, _) = serve(json_response("201 Created", PAIRED_REPLY));
        let pause = Arc::new(std::sync::Barrier::new(2));
        let store = FakeStore {
            paused_loads: Some(pause.clone()),
            ..FakeStore::default()
        };
        let changes = Arc::new(PairingChanges::default());
        let link = link_to(&pairing);

        let pairing_task = async_runtime::spawn({
            let (changes, store) = (changes.clone(), store.clone());
            async move {
                let server = CoreServer::default();
                pair_and_keep(
                    &changes,
                    &server,
                    store,
                    SERVER_VERSION.to_owned(),
                    &link,
                    "Büro-PC",
                )
                .await
            }
        });
        pause.wait(); // Saved; the client for asking the server reads it now.
        let turn_free = changes.turn.try_lock().is_ok();
        pause.wait();

        async_runtime::block_on(pairing_task).unwrap().unwrap();
        assert!(turn_free);
        assert!(store.kept().is_some());
    }

    #[test]
    fn a_stored_pairing_holds_when_the_server_does_not_describe_itself() {
        // The fake server answers the pairing once and is gone for the request after it.
        let (pairing, _) = serve(json_response("201 Created", PAIRED_REPLY));
        let store = FakeStore::default();

        let info = keep_pairing(&store, &pairing).unwrap();

        assert_eq!(
            serde_json::to_value(info).unwrap(),
            json!({ "address": pairing.server.as_str(), "name": null, "version": null, "timeZone": null, "deviceId": null })
        );
        let kept = store.kept().expect("the pairing is stored");
        assert!(kept.contains("new-token"), "{kept}");
    }

    #[test]
    fn the_client_reads_the_pairing_again_after_forget() {
        let (pairing, _) = serve(None);
        let store = FakeStore::holding(&pairing, "old-token");
        let server = CoreServer::default();
        let token = |client: Arc<CoreClient>| client.token.clone();
        async_runtime::block_on(async {
            let client = server
                .client_from(store.clone(), SERVER_VERSION.to_owned())
                .await;
            assert_eq!(token(client.unwrap()), "old-token");

            store.keep(&pairing, "new-token");
            let client = server
                .client_from(store.clone(), SERVER_VERSION.to_owned())
                .await;
            assert_eq!(token(client.unwrap()), "old-token");
            assert_eq!(store.loads(), 1);

            server.forget().await;
            let client = server
                .client_from(store.clone(), SERVER_VERSION.to_owned())
                .await;
            assert_eq!(token(client.unwrap()), "new-token");
            assert_eq!(store.loads(), 2);
        });
    }

    #[test]
    fn pairing_again_replaces_the_client_of_the_old_pairing() {
        let (pairing, _) = serve(json_response("201 Created", PAIRED_REPLY));
        let store = FakeStore::holding(&pairing, "old-token");
        let server = CoreServer::default();
        let token = || {
            let client = server.client_from(store.clone(), SERVER_VERSION.to_owned());
            async_runtime::block_on(client).unwrap().token.clone()
        };
        assert_eq!(token(), "old-token");

        keep_pairing_at(&server, &store, &pairing).unwrap();

        assert_eq!(token(), "new-token");
    }

    #[test]
    fn unpairing_removes_the_pairing_and_the_client_of_it_and_stops_following() {
        let (pairing, _) = serve(None);
        let store = FakeStore::holding(&pairing, "old-token");
        let server = CoreServer::default();
        let events = CoreEvents::default();
        let data = crate::testutil::TempDir::new("unpair");
        connection_mode::store_in(data.path(), ConnectionMode::Connected).unwrap();
        events.start(|| async_runtime::spawn(std::future::pending()));
        async_runtime::block_on(async {
            server
                .client_from(store.clone(), SERVER_VERSION.to_owned())
                .await
                .unwrap();

            unpair(
                &PairingChanges::default(),
                &server,
                &events,
                store.clone(),
                data.path(),
            )
            .await
            .unwrap();

            assert_eq!(
                connection_mode::stored_in(data.path()),
                ConnectionMode::Local
            );
            assert!(!events.is_running());
            assert_eq!(store.kept(), None);
            let client = server
                .client_from(store.clone(), SERVER_VERSION.to_owned())
                .await;
            assert_eq!(client.err().unwrap(), NOT_PAIRED);
        });
    }

    #[test]
    fn connected_is_chosen_only_with_a_pairing() {
        let (pairing, _) = serve(None);
        let data = crate::testutil::TempDir::new("choose-mode");
        let changes = PairingChanges::default();
        let choose = |store: &FakeStore, mode| {
            async_runtime::block_on(choose_mode_in(&changes, store.clone(), data.path(), mode))
        };

        assert_eq!(
            choose(&FakeStore::default(), ConnectionMode::Connected),
            Err(connection_mode::NOT_PAIRED.to_owned())
        );
        assert_eq!(
            connection_mode::stored_in(data.path()),
            ConnectionMode::Local
        );

        let paired = FakeStore::holding(&pairing, "token");
        assert_eq!(choose(&paired, ConnectionMode::Connected), Ok(()));
        assert_eq!(
            connection_mode::stored_in(data.path()),
            ConnectionMode::Connected
        );
        assert_eq!(choose(&FakeStore::default(), ConnectionMode::Local), Ok(()));
        assert_eq!(
            connection_mode::stored_in(data.path()),
            ConnectionMode::Local
        );
    }

    #[test]
    fn a_carried_over_mode_does_not_replace_one_chosen_in_this_run() {
        let (pairing, _) = serve(None);
        let paired = FakeStore::holding(&pairing, "token");
        let data = crate::testutil::TempDir::new("carry-over-mode");
        let carry_over = |changes: &PairingChanges, mode| {
            async_runtime::block_on(carry_over_mode_in(
                changes,
                paired.clone(),
                data.path(),
                mode,
            ))
        };

        // Nothing chosen yet: the stored mode is taken.
        let fresh = PairingChanges::default();
        assert_eq!(carry_over(&fresh, ConnectionMode::Connected), Ok(true));
        assert_eq!(
            connection_mode::stored_in(data.path()),
            ConnectionMode::Connected
        );

        // The user chose local while the carry-over waited: it comes too late, also with the same mode.
        for late in [ConnectionMode::Connected, ConnectionMode::Local] {
            let changes = PairingChanges::default();
            async_runtime::block_on(choose_mode_in(
                &changes,
                paired.clone(),
                data.path(),
                ConnectionMode::Local,
            ))
            .unwrap();
            assert_eq!(carry_over(&changes, late), Ok(false));
            assert_eq!(
                connection_mode::stored_in(data.path()),
                ConnectionMode::Local
            );
        }

        // Unpairing chose local too.
        let changes = PairingChanges::default();
        async_runtime::block_on(unpair(
            &changes,
            &CoreServer::default(),
            &CoreEvents::default(),
            paired.clone(),
            data.path(),
        ))
        .unwrap();
        assert_eq!(carry_over(&changes, ConnectionMode::Local), Ok(false));
    }

    #[test]
    fn an_unpairing_waits_for_a_choice_of_connected_that_has_found_the_pairing() {
        let (pairing, _) = serve(None);
        let pause = Arc::new(std::sync::Barrier::new(2));
        let store = FakeStore {
            paused_loads: Some(pause.clone()),
            ..FakeStore::holding(&pairing, "token")
        };
        let data = crate::testutil::TempDir::new("choose-mode-unpair");
        let dir = data.path().to_path_buf();
        let changes = Arc::new(PairingChanges::default());

        let choosing = async_runtime::spawn({
            let (changes, store, dir) = (changes.clone(), store.clone(), dir.clone());
            async move { choose_mode_in(&changes, store, &dir, ConnectionMode::Connected).await }
        });
        pause.wait(); // The choice has the pairing in hand.
        let unpairing = async_runtime::spawn({
            let (changes, store, dir) = (changes.clone(), store.clone(), dir.clone());
            async move {
                let events = CoreEvents::default();
                unpair(&changes, &CoreServer::default(), &events, store, &dir).await
            }
        });
        // An unpairing that did not wait for its turn would be done by now.
        std::thread::sleep(Duration::from_millis(300));
        pause.wait();

        async_runtime::block_on(async {
            choosing.await.unwrap().unwrap();
            unpairing.await.unwrap().unwrap();
        });
        assert_eq!(store.kept(), None);
        assert_eq!(connection_mode::stored_in(&dir), ConnectionMode::Local);
    }

    #[test]
    fn unpairing_keeps_the_pairing_when_the_next_start_cannot_be_made_local() {
        let (pairing, _) = serve(None);
        let store = FakeStore::holding(&pairing, "old-token");
        let data = crate::testutil::TempDir::new("unpair-mode-fails");
        let flag = data.path().join(connection_mode::CONNECTED_FLAG_FILE);
        std::fs::create_dir_all(flag.join("in-the-way")).unwrap();

        let result = async_runtime::block_on(unpair(
            &PairingChanges::default(),
            &CoreServer::default(),
            &CoreEvents::default(),
            store.clone(),
            data.path(),
        ));

        assert!(result.is_err());
        assert!(store.kept().is_some());
    }

    #[test]
    fn an_entry_that_is_missing_or_unreadable_leaves_the_key_store_usable() {
        assert_eq!(key_store_usable(Ok("{}".to_owned())), Ok(()));
        assert_eq!(key_store_usable(Err(keyring::Error::NoEntry)), Ok(()));
        assert_eq!(
            key_store_usable(Err(keyring::Error::BadEncoding(vec![0xff]))),
            Ok(())
        );
        for refused in [
            keyring::Error::NoDefaultStore,
            keyring::Error::NoStorageAccess("gesperrt".into()),
        ] {
            let message = key_store_usable(Err(refused)).unwrap_err();
            assert!(
                message.starts_with("Ohne den Schlüsselspeicher"),
                "{message}"
            );
        }
    }

    #[test]
    fn pairing_and_the_description_have_their_own_words_for_a_lost_or_large_answer() {
        // A silent server is waited for only SHORT's second; a large answer is read with the real
        // timeouts, or a slow machine reports it as a lost one.
        let link_and_pair = |reply: Option<String>, timeout: Duration| {
            let (pairing, _) = serve(reply);
            pair_with_timeout(&link_to(&pairing), timeout)
                .err()
                .unwrap()
        };
        assert_eq!(link_and_pair(None, SHORT.short_timeout), PAIRING.no_answer);
        let large = "x".repeat(SHORT_BODY_BYTES + 1);
        assert_eq!(
            link_and_pair(
                json_response("201 Created", &large),
                SMALL_REPLIES.short_timeout
            ),
            PAIRING.too_large
        );

        let describe = |reply: Option<String>, limits: Limits| {
            let (pairing, _) = serve(reply);
            let client = CoreClient::new(&pairing, SERVER_VERSION.to_owned(), limits).unwrap();
            async_runtime::block_on(client.info()).err().unwrap()
        };
        assert_eq!(describe(None, SHORT), INFO.no_answer);
        assert_eq!(
            describe(json_response("200 OK", &large), SMALL_REPLIES),
            INFO.too_large
        );
    }

    #[test]
    fn pairing_redeems_the_code_with_name_and_platform_and_keeps_the_token() {
        let reply = r#"{"token":"new-token","deviceId":"d1","role":"desktop"}"#;
        let (pairing, received) = serve(json_response("201 Created", reply));

        let stored = pair_with(&link_to(&pairing), "  Büro-PC ").unwrap();

        let request = received.recv().unwrap();
        assert!(
            request.head.starts_with("POST /api/v1/pair HTTP/1.1\r\n"),
            "{}",
            request.head
        );
        assert!(!request.head.contains("authorization"), "{}", request.head);
        assert_eq!(
            request.body,
            json!({ "code": "ABCD2345", "deviceName": "Büro-PC", "platform": std::env::consts::OS })
        );
        assert_eq!(stored.token, "new-token");
        let checked = Pairing::checked(stored).unwrap();
        assert_eq!(checked.server, pairing.server);
        assert_eq!(checked.fingerprint, pairing.fingerprint);
    }

    #[test]
    fn a_code_for_a_phone_gives_no_pairing() {
        let reply = r#"{"token":"phone-token","deviceId":"d1","role":"phone"}"#;
        let (pairing, _) = serve(json_response("201 Created", reply));

        assert_eq!(
            pair_with(&link_to(&pairing), "Büro-PC").err().unwrap(),
            PHONE_CODE
        );
    }

    #[test]
    fn a_refused_code_shows_the_message_of_the_server() {
        let reply = r#"{"error":{"code":"PAIRING_FAILED","message":"Der Code ist ungültig, abgelaufen oder schon verwendet."}}"#;
        let (pairing, _) = serve(json_response("401 Unauthorized", reply));

        assert_eq!(
            pair_with(&link_to(&pairing), "Büro-PC").err().unwrap(),
            "Der Code ist ungültig, abgelaufen oder schon verwendet."
        );
    }

    #[test]
    fn another_certificate_gets_no_pairing_code() {
        let (mut pairing, received) = serve(json_response("201 Created", "{}"));
        pairing.fingerprint = Some("0".repeat(64));

        assert_eq!(
            pair_with(&link_to(&pairing), "Büro-PC").err().unwrap(),
            NOT_PINNED
        );
        assert_eq!(received.recv().unwrap().head, "");
    }

    #[test]
    fn a_link_that_is_none_is_refused_before_anything_is_sent() {
        assert_eq!(
            pair_with("https://zettel.example/?c=ABCD2345", "Büro-PC")
                .err()
                .unwrap(),
            "Das ist kein Kopplungslink von Zettel."
        );
    }

    #[test]
    fn the_server_describes_itself_with_its_time_zone() {
        let reply = r#"{"apiVersions":[1],"name":"nas","version":"9.9.9","role":"desktop","timeZone":"Europe/Berlin","deviceId":"d1"}"#;
        let (pairing, received) = serve(json_response("200 OK", reply));
        let client = CoreClient::new(&pairing, "9.9.9".to_owned(), LIMITS).unwrap();

        let info = async_runtime::block_on(client.info()).unwrap();

        let request = received.recv().unwrap();
        assert!(
            request.head.starts_with("GET /api/v1/meta HTTP/1.1\r\n"),
            "{}",
            request.head
        );
        assert!(
            request
                .head
                .contains(&format!("authorization: Bearer {TOKEN}\r\n")),
            "{}",
            request.head
        );
        assert_eq!(
            serde_json::to_value(info).unwrap(),
            json!({ "address": pairing.server.as_str(), "name": "nas", "version": "9.9.9", "timeZone": "Europe/Berlin", "deviceId": "d1" })
        );
    }

    #[test]
    fn a_locked_device_learns_so_when_asking_for_the_server() {
        let reply = r#"{"error":{"code":"DEVICE_LOCKED","message":"gesperrt"}}"#;
        let (pairing, _) = serve(json_response("401 Unauthorized", reply));
        let client = CoreClient::new(&pairing, "9.9.9".to_owned(), LIMITS).unwrap();

        assert_eq!(
            async_runtime::block_on(client.info()).err().unwrap(),
            LOCKED
        );
    }

    fn state_of(pairing: &Pairing, limits: Limits) -> ConnectionState {
        let client = CoreClient::new(pairing, SERVER_VERSION.to_owned(), limits).unwrap();
        async_runtime::block_on(client.state())
    }

    fn state_after(status: &str, body: &str) -> ConnectionState {
        let (pairing, _) = serve(json_response(status, body));
        state_of(&pairing, LIMITS)
    }

    fn device_json(id: &str, locked: bool) -> String {
        format!(
            r#"{{"id":"{id}","name":"Büro-PC","role":"desktop","platform":"windows","created":"2026-12-01T10:00:00.000Z","lastSeen":null,"locked":{locked}}}"#
        )
    }

    #[test]
    fn a_server_that_describes_itself_is_connected() {
        let reply = r#"{"apiVersions":[1],"name":"nas","version":"9.9.9","role":"desktop","timeZone":"Europe/Berlin","deviceId":"d1"}"#;

        let state = state_after("200 OK", reply);

        let ConnectionState::Connected { info } = state else {
            panic!("{state:?}");
        };
        assert_eq!(info.name.as_deref(), Some("nas"));
        assert_eq!(info.device_id.as_deref(), Some("d1"));
    }

    #[test]
    fn a_server_of_another_version_is_no_working_link() {
        let reply = r#"{"apiVersions":[1],"name":"nas","version":"1.0.0","role":"desktop","timeZone":"Europe/Berlin","deviceId":"d1"}"#;

        assert_eq!(
            state_after("200 OK", reply),
            ConnectionState::Refused {
                message: "Der Zettel Server hat Version 1.0.0, diese Desktop-App Version 9.9.9. Beide müssen aus demselben Release stammen.".to_owned()
            }
        );
    }

    #[test]
    fn a_locked_device_is_locked_and_an_unknown_one_must_pair_again() {
        let locked = r#"{"error":{"code":"DEVICE_LOCKED","message":"Dieses Gerät ist gesperrt."}}"#;
        assert_eq!(
            state_after("401 Unauthorized", locked),
            ConnectionState::Locked {
                message: LOCKED.to_owned()
            }
        );

        let unknown = r#"{"error":{"code":"UNAUTHORIZED","message":"Das Token ist ungültig."}}"#;
        assert_eq!(
            state_after("401 Unauthorized", unknown),
            ConnectionState::Unpaired {
                message: UNKNOWN_DEVICE.to_owned()
            }
        );
    }

    #[test]
    fn a_server_out_of_reach_is_unreachable_and_asked_again_by_the_app() {
        let (_listener, nobody_home) = unreachable_pairing();
        assert_eq!(
            state_of(&nobody_home, LIMITS),
            ConnectionState::Unreachable {
                message: UNREACHABLE.to_owned()
            }
        );

        let (silent, _) = serve(None);
        assert_eq!(
            state_of(&silent, SHORT),
            ConnectionState::Unreachable {
                message: INFO.no_answer.to_owned()
            }
        );
    }

    #[test]
    fn another_certificate_means_pairing_again() {
        let (mut pairing, _) = serve(json_response("200 OK", "{}"));
        pairing.fingerprint = Some("0".repeat(64));

        assert_eq!(
            state_of(&pairing, LIMITS),
            ConnectionState::Unpaired {
                message: NOT_PINNED.to_owned()
            }
        );
    }

    #[test]
    fn an_answer_that_is_none_of_these_is_a_refusal_and_not_asked_again() {
        let too_many = r#"{"error":{"code":"TOO_MANY_ATTEMPTS","message":"Zu viele Fehlversuche. Später erneut versuchen."}}"#;
        assert_eq!(
            state_after("429 Too Many Requests", too_many),
            ConnectionState::Refused {
                message: "Zu viele Fehlversuche. Später erneut versuchen.".to_owned()
            }
        );
        assert_eq!(
            state_after("404 Not Found", ""),
            ConnectionState::Refused {
                message: "Der Zettel Server hat mit Fehler 404 geantwortet.".to_owned()
            }
        );
        let companion = r#"{"error":{"code":"COMPANION_MODE","message":"Im Begleitbetrieb arbeitet die Desktop-App direkt auf der Datenbank; verbinden kann sie sich nicht."}}"#;
        assert_eq!(
            state_after("409 Conflict", companion),
            ConnectionState::Refused {
                message: "Im Begleitbetrieb arbeitet die Desktop-App direkt auf der Datenbank; verbinden kann sie sich nicht.".to_owned()
            }
        );
    }

    #[test]
    fn a_server_that_is_restarting_is_asked_again_by_the_app() {
        assert_eq!(
            state_after("502 Bad Gateway", ""),
            ConnectionState::Unreachable {
                message: "Der Zettel Server hat mit Fehler 502 geantwortet.".to_owned()
            }
        );
        let busy = r#"{"error":{"code":"BUSY","message":"Die Datenbank ist belegt."}}"#;
        assert_eq!(
            state_after("503 Service Unavailable", busy),
            ConnectionState::Unreachable {
                message: "Die Datenbank ist belegt.".to_owned()
            }
        );
    }

    #[test]
    fn without_a_pairing_the_state_is_unpaired_and_a_broken_key_store_a_refusal() {
        let server = CoreServer::default();
        let state = |store: FakeStore| {
            async_runtime::block_on(server_state(&server, store, SERVER_VERSION.to_owned()))
        };

        assert_eq!(
            state(FakeStore::default()),
            ConnectionState::Unpaired {
                message: NOT_PAIRED.to_owned()
            }
        );
        let ConnectionState::Refused { message } = state(FakeStore::without_key_store()) else {
            panic!("a key store that cannot be used is no missing pairing");
        };
        assert!(
            message.starts_with("Ohne den Schlüsselspeicher"),
            "{message}"
        );
    }

    #[test]
    fn the_state_goes_to_the_webview_as_a_tagged_object() {
        let refused = ConnectionState::Locked {
            message: "gesperrt".to_owned(),
        };

        assert_eq!(
            serde_json::to_value(refused).unwrap(),
            json!({ "state": "locked", "message": "gesperrt" })
        );
    }

    #[test]
    fn the_device_list_is_asked_with_the_token_and_read() {
        let reply = format!(r#"{{"devices":[{}]}}"#, device_json("d1", false));
        let (pairing, received) = serve(json_response("200 OK", &reply));
        let client = CoreClient::new(&pairing, SERVER_VERSION.to_owned(), LIMITS).unwrap();

        let devices = async_runtime::block_on(client.devices()).unwrap();

        let request = received.recv().unwrap();
        assert!(
            request.head.starts_with("GET /api/v1/devices HTTP/1.1\r\n"),
            "{}",
            request.head
        );
        assert!(
            request
                .head
                .contains(&format!("authorization: Bearer {TOKEN}\r\n")),
            "{}",
            request.head
        );
        assert_eq!(
            serde_json::to_value(devices).unwrap(),
            json!([{ "id": "d1", "name": "Büro-PC", "role": "desktop", "platform": "windows", "created": "2026-12-01T10:00:00.000Z", "lastSeen": null, "locked": false }])
        );
    }

    #[test]
    fn locking_and_unlocking_post_to_the_device() {
        for (locked, action) in [(true, "lock"), (false, "unlock")] {
            let reply = format!(r#"{{"device":{}}}"#, device_json("d1", locked));
            let (pairing, received) = serve(json_response("200 OK", &reply));
            let client = CoreClient::new(&pairing, SERVER_VERSION.to_owned(), LIMITS).unwrap();

            let device = async_runtime::block_on(client.set_device_locked("d1", locked)).unwrap();

            let request = received.recv().unwrap();
            assert!(
                request
                    .head
                    .starts_with(&format!("POST /api/v1/devices/d1/{action} HTTP/1.1\r\n")),
                "{}",
                request.head
            );
            assert!(
                request
                    .head
                    .contains(&format!("authorization: Bearer {TOKEN}\r\n")),
                "{}",
                request.head
            );
            assert_eq!(device.locked, locked);
        }
    }

    #[test]
    fn the_message_of_the_server_shows_when_the_own_device_cannot_be_locked() {
        let refusal = r#"{"error":{"code":"OWN_DEVICE","message":"Das eigene Gerät lässt sich nicht sperren."}}"#;
        let (pairing, _) = serve(json_response("409 Conflict", refusal));
        let client = CoreClient::new(&pairing, SERVER_VERSION.to_owned(), LIMITS).unwrap();

        assert_eq!(
            async_runtime::block_on(client.set_device_locked("d1", true))
                .err()
                .unwrap(),
            "Das eigene Gerät lässt sich nicht sperren."
        );
    }

    #[test]
    fn an_id_that_is_no_device_id_sends_nothing() {
        let (listener, pairing) = unreachable_pairing();
        let client = CoreClient::new(&pairing, SERVER_VERSION.to_owned(), LIMITS).unwrap();

        for id in ["", "../pairing-codes", "d1/lock", "d1?x", "d 1"] {
            assert_eq!(
                async_runtime::block_on(client.set_device_locked(id, true))
                    .err()
                    .unwrap(),
                INVALID_DEVICE_ID,
                "{id:?}"
            );
        }
        assert!(nobody_connected(&listener));
    }

    #[test]
    fn a_device_list_and_a_lock_have_their_own_words_for_a_lost_answer() {
        let (silent, _) = serve(None);
        let client = CoreClient::new(&silent, SERVER_VERSION.to_owned(), SHORT).unwrap();
        assert_eq!(
            async_runtime::block_on(client.devices()).err().unwrap(),
            DEVICES.no_answer
        );

        let (silent, _) = serve(None);
        let client = CoreClient::new(&silent, SERVER_VERSION.to_owned(), SHORT).unwrap();
        assert_eq!(
            async_runtime::block_on(client.set_device_locked("d1", true))
                .err()
                .unwrap(),
            LOCK.no_answer
        );
    }

    fn poll_with(
        pairing: &Pairing,
        limits: Limits,
        after: Option<&str>,
    ) -> Result<Changes, PollFailure> {
        let client = CoreClient::new(pairing, "9.9.9".to_owned(), limits).unwrap();
        async_runtime::block_on(client.changes(after))
    }

    fn poll(pairing: &Pairing, after: Option<&str>) -> Result<Changes, PollFailure> {
        poll_with(pairing, SMALL_REPLIES, after)
    }

    #[test]
    fn a_poll_for_changes_names_the_cursor_and_carries_the_token() {
        let reply = r#"{"cursor":"ab.4","topics":["invoices","inbox"]}"#;
        let (pairing, received) = serve(json_response("200 OK", reply));

        let changes = poll(&pairing, Some("ab.3")).unwrap();

        assert_eq!(
            changes,
            Changes {
                cursor: "ab.4".to_owned(),
                topics: vec!["invoices".to_owned(), "inbox".to_owned()],
            }
        );
        let request = received.recv().unwrap();
        assert!(
            request
                .head
                .starts_with("GET /api/core/events?after=ab.3 HTTP/1.1\r\n"),
            "{}",
            request.head
        );
        assert!(
            request
                .head
                .contains(&format!("authorization: Bearer {TOKEN}\r\n")),
            "{}",
            request.head
        );
    }

    #[test]
    fn the_first_poll_names_no_cursor() {
        let (pairing, received) =
            serve(json_response("200 OK", r#"{"cursor":"ab.0","topics":[]}"#));

        assert!(poll(&pairing, None).is_ok());
        let request = received.recv().unwrap();
        assert!(
            request
                .head
                .starts_with("GET /api/core/events HTTP/1.1\r\n"),
            "{}",
            request.head
        );
    }

    #[test]
    fn a_poll_the_server_refuses_is_not_tried_again() {
        let (pairing, _) = serve(json_response("401 Unauthorized", "{}"));
        assert!(matches!(poll(&pairing, None), Err(PollFailure::Refused(_))));

        for (status, code) in [
            ("403 Forbidden", StatusCode::FORBIDDEN),
            ("404 Not Found", StatusCode::NOT_FOUND),
            ("409 Conflict", StatusCode::CONFLICT),
        ] {
            let (pairing, _) = serve(json_response(status, "{}"));
            assert_eq!(
                poll(&pairing, None),
                Err(PollFailure::Unavailable(code)),
                "{status}"
            );
        }
    }

    #[test]
    fn a_refused_poll_says_why_as_the_connection_state_would() {
        let locked = r#"{"error":{"code":"DEVICE_LOCKED","message":"Dieses Gerät ist gesperrt."}}"#;
        let (pairing, _) = serve(json_response("401 Unauthorized", locked));
        assert_eq!(
            poll(&pairing, None),
            Err(PollFailure::Refused(ConnectionState::Locked {
                message: LOCKED.to_owned()
            }))
        );

        let (pairing, _) = serve(json_response("401 Unauthorized", "{}"));
        assert_eq!(
            poll(&pairing, None),
            Err(PollFailure::Refused(ConnectionState::Unpaired {
                message: UNKNOWN_DEVICE.to_owned()
            }))
        );
    }

    #[test]
    fn a_proxy_that_gave_up_waiting_is_asked_again() {
        let (pairing, _) = serve(json_response("408 Request Timeout", "{}"));
        assert_eq!(poll(&pairing, None), Err(PollFailure::Failed));
    }

    #[test]
    fn a_busy_server_names_when_to_poll_again() {
        let busy = |status: &str, wait: &str| {
            let (pairing, _) = serve(response(
                status,
                &format!("{wait}content-length: 2\r\n"),
                "{}",
            ));
            poll(&pairing, None)
        };

        assert_eq!(
            busy("503 Service Unavailable", "retry-after: 2\r\n"),
            Err(PollFailure::RetryAfter(Duration::from_secs(2)))
        );
        assert_eq!(
            busy("429 Too Many Requests", "retry-after: 30\r\n"),
            Err(PollFailure::RetryAfter(Duration::from_secs(30)))
        );
        assert_eq!(
            busy("503 Service Unavailable", ""),
            Err(PollFailure::Failed)
        );
        assert_eq!(busy("429 Too Many Requests", ""), Err(PollFailure::Failed));
        assert_eq!(busy("502 Bad Gateway", ""), Err(PollFailure::Failed));
    }

    #[test]
    fn a_poll_without_an_answer_of_zettel_fails_to_be_tried_again() {
        let (silent, _) = serve(None);
        assert_eq!(poll_with(&silent, SHORT, None), Err(PollFailure::Failed));

        let (foreign, _) = serve(json_response("200 OK", "<html></html>"));
        assert_eq!(poll(&foreign, None), Err(PollFailure::Failed));
    }

    #[test]
    fn another_certificate_gets_no_poll_and_no_token() {
        let (mut pairing, received) = serve(json_response("200 OK", "{}"));
        pairing.fingerprint = Some("0".repeat(64));

        assert_eq!(poll(&pairing, None), Err(PollFailure::Failed));
        assert_eq!(received.recv().unwrap().head, "");
    }

    fn file_client(pairing: &Pairing, idle: Duration) -> CoreClient {
        let mut client = CoreClient::new(pairing, "9.9.9".to_owned(), SHORT).unwrap();
        client.file_client = download_client(pairing.fingerprint.as_deref(), idle).unwrap();
        client
    }

    fn head(length: usize) -> String {
        format!("HTTP/1.1 200 OK\r\ncontent-length: {length}\r\nconnection: close\r\n\r\n")
    }

    #[test]
    fn a_file_is_asked_for_by_its_path_in_the_body_with_the_token() {
        let (pairing, received) = serve(response("200 OK", "content-length: 4\r\n", "%PDF"));
        let client = CoreClient::new(&pairing, "9.9.9".to_owned(), LIMITS).unwrap();

        let reply = async_runtime::block_on(client.file("/daten/documents/RE-1.pdf")).unwrap();

        let request = received.recv().unwrap();
        assert!(
            request
                .head
                .starts_with("POST /api/core/files HTTP/1.1\r\n"),
            "{}",
            request.head
        );
        assert!(
            request
                .head
                .contains(&format!("authorization: Bearer {TOKEN}\r\n")),
            "{}",
            request.head
        );
        assert_eq!(request.body, json!({ "path": "/daten/documents/RE-1.pdf" }));
        assert_eq!(
            &async_runtime::block_on(reply.bytes()).unwrap()[..],
            b"%PDF"
        );
    }

    #[test]
    fn a_file_the_server_refuses_gives_its_message() {
        let reply = r#"{"error":{"code":"FORBIDDEN","message":"Der Pfad liegt nicht im Datenbestand des Servers."}}"#;
        let (pairing, _) = serve(json_response("403 Forbidden", reply));
        let client = CoreClient::new(&pairing, "9.9.9".to_owned(), LIMITS).unwrap();

        assert_eq!(
            async_runtime::block_on(client.file("/etc/passwd"))
                .err()
                .unwrap(),
            "Der Pfad liegt nicht im Datenbestand des Servers."
        );
    }

    #[test]
    fn a_file_from_another_certificate_is_not_asked_for() {
        let (mut pairing, received) = serve(json_response("200 OK", "{}"));
        pairing.fingerprint = Some("0".repeat(64));
        let client = CoreClient::new(&pairing, "9.9.9".to_owned(), LIMITS).unwrap();

        assert_eq!(
            async_runtime::block_on(client.file("/a.pdf"))
                .err()
                .unwrap(),
            NOT_PINNED
        );
        assert_eq!(received.recv().unwrap().head, "");
    }

    #[test]
    fn a_file_that_takes_longer_than_a_call_may_is_not_cut_off_while_it_keeps_coming() {
        // The calls' timeout is one second here; the file takes 1.8 s, but is never silent for long.
        let pause = Duration::from_millis(600);
        let (pairing, _) = serve_paced(Some(vec![
            (Duration::ZERO, format!("{}ab", head(6))),
            (pause, "cd".to_owned()),
            (pause, "ef".to_owned()),
        ]));
        let client = file_client(&pairing, Duration::from_millis(1500));

        let bytes = async_runtime::block_on(async {
            client.file("/a.zip").await.unwrap().bytes().await.unwrap()
        });

        assert_eq!(&bytes[..], b"abcdef");
    }

    #[test]
    fn a_file_that_goes_silent_fails_after_the_idle_timeout() {
        let (pairing, _) = serve_paced(Some(vec![
            (Duration::ZERO, format!("{}ab", head(6))),
            (Duration::from_secs(5), "cdef".to_owned()),
        ]));
        let client = file_client(&pairing, Duration::from_millis(300));
        let started = Instant::now();

        let result =
            async_runtime::block_on(async { client.file("/a.zip").await.unwrap().bytes().await });

        assert!(result.is_err());
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    /// Calls a running Zettel Server of this version. `ZETTEL_LIVE_URL`, `ZETTEL_LIVE_FINGERPRINT`
    /// and `ZETTEL_LIVE_TOKEN` (a desktop pairing) name it.
    #[test]
    #[ignore = "needs a running Zettel Server"]
    fn a_running_server_answers_the_calls() {
        let env = |name: &str| std::env::var(name).unwrap();
        let pairing = Pairing {
            server: Url::parse(&env("ZETTEL_LIVE_URL")).unwrap(),
            fingerprint: Some(env("ZETTEL_LIVE_FINGERPRINT")),
            token: env("ZETTEL_LIVE_TOKEN"),
        };
        let this_version =
            CoreClient::new(&pairing, env!("CARGO_PKG_VERSION").to_owned(), LIMITS).unwrap();
        let results = async_runtime::block_on(this_version.calls(vec![list_customers()])).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0]["ok"], json!(true), "{}", results[0]);

        let unknown = json!({ "module": "db/queries", "name": "nope", "args": "[[]]" });
        let refused = async_runtime::block_on(this_version.calls(vec![unknown])).unwrap_err();
        assert!(refused.contains("Unbekannter Kern-Aufruf"), "{refused}");

        let other_version = CoreClient::new(&pairing, "0.0.0".to_owned(), LIMITS).unwrap();
        let refused =
            async_runtime::block_on(other_version.calls(vec![list_customers()])).unwrap_err();
        assert!(refused.contains("verschiedene Versionen"), "{refused}");
    }
}
