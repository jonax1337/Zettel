//! The admin client and the self-pairing against a real Zettel Server (plan 6.7). The tests are ignored
//! and run when told to, as the on-a-runner tests of `flow.rs` do:
//!
//! - `ZETTEL_ADMIN_TEST_APP_DATA` names the app data folder whose `server-setup.json` points to a server that
//!   runs (`windows-setup.yml`: the one the task of the setup started), or
//! - `ZETTEL_SERVER_BUNDLE` (`server/dist/zettel-server.cjs` from `pnpm --dir server build`) and `ZETTEL_HOST`
//!   (`cargo build -p zettel-host`) let each test start a server of its own on a fresh data folder with
//!   Node (`ZETTEL_NODE` names it when it is not on the PATH).
//!
//! The first mode changes that server (restores a backup, finishes the setup, pairs devices): it runs only
//! with `ZETTEL_ADMIN_TEST_DESTRUCTIVE=1`, which `windows-setup.yml` sets for the runner's own throwaway server,
//! so a developer's app data folder in the variable is never touched by accident.
//!
//! Without either the test fails: a wiring that rotted must not look like a pass.

use std::fs::{self, File};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::admin::{
    change_setup, device_address, finish_setup, phone_code, read_setup, restore, self_pairing_link,
    SetupChange,
};
use super::admin_client::{AdminClient, LocalServer, BAD_ADDRESS, KEY_REJECTED, LOOPBACK, QUICK};
use super::setup_file::{self, SetupFile};
use crate::core_server::tests::FakeStore;
use crate::core_server::{
    client_builder, pair_and_keep, pair_with_local_server, CoreServer, PairingChanges,
};
use crate::testutil::TempDir;

const APP_DATA: &str = "ZETTEL_ADMIN_TEST_APP_DATA";
const DESTRUCTIVE: &str = "ZETTEL_ADMIN_TEST_DESTRUCTIVE";
const BUNDLE: &str = "ZETTEL_SERVER_BUNDLE";
const HOST: &str = "ZETTEL_HOST";
const NODE: &str = "ZETTEL_NODE";
const START_TIMEOUT: Duration = Duration::from_secs(90);

fn block_on<T>(work: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(work)
}

/// The app data folder of the server that already runs, when one is named; only with the consent that the
/// tests change it.
fn existing_server(
    app_data: Option<std::ffi::OsString>,
    destructive: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    match (app_data, destructive) {
        (None, _) => Ok(None),
        (Some(app_data), Some("1")) => Ok(Some(PathBuf::from(app_data))),
        (Some(_), _) => Err(format!(
            "{APP_DATA} names a server these tests would change (restore, finish the setup, pair devices): set {DESTRUCTIVE}=1 only for a throwaway one"
        )),
    }
}

#[test]
fn a_running_server_is_used_only_with_the_consent_to_change_it() {
    let folder = Some(std::ffi::OsString::from(
        "C:/Users/x/AppData/Roaming/digital.laux.zettel",
    ));

    assert_eq!(existing_server(None, None), Ok(None));
    assert_eq!(existing_server(None, Some("1")), Ok(None));
    assert_eq!(
        existing_server(folder.clone(), Some("1")),
        Ok(Some(PathBuf::from(
            "C:/Users/x/AppData/Roaming/digital.laux.zettel"
        )))
    );
    for consent in [None, Some(""), Some("0"), Some("true")] {
        let refused = existing_server(folder.clone(), consent).unwrap_err();
        assert!(refused.contains(DESTRUCTIVE), "{consent:?}: {refused}");
    }
}

/// The server a test talks to: the one the runner started, or one this test started and stops again.
struct Live {
    local: LocalServer,
    _own: Option<OwnServer>,
}

struct OwnServer {
    child: Child,
    _folder: TempDir,
}

impl Drop for OwnServer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Live {
    fn start() -> Self {
        match existing_server(
            std::env::var_os(APP_DATA),
            std::env::var(DESTRUCTIVE).ok().as_deref(),
        ) {
            Ok(Some(app_data)) => Self {
                local: LocalServer::locate(&app_data).unwrap(),
                _own: None,
            },
            Ok(None) => Self::spawn(),
            Err(refusal) => panic!("{refusal}"),
        }
    }

    fn spawn() -> Self {
        let required = |name: &str| {
            std::env::var(name).unwrap_or_else(|_| {
                panic!("{APP_DATA}, or {BUNDLE} and {HOST}, must be set: this test needs a Zettel Server")
            })
        };
        let (bundle, host) = (required(BUNDLE), required(HOST));
        let folder = TempDir::new("admin-live");
        let data = folder.path().join("data");
        let app_data = folder.path().join("app");
        let port = free_port();
        let log = folder.path().join("server.log");
        let output = File::create(&log).unwrap();
        let mut child = Command::new(std::env::var(NODE).unwrap_or_else(|_| "node".to_owned()))
            .arg(bundle)
            .args(["serve", "--data"])
            .arg(&data)
            .args(["--listen", LOOPBACK, "--port"])
            .arg(port.to_string())
            .args(["--admin-port", "0", "--no-auto-backup", "--zettel-host"])
            .arg(host)
            .stdin(Stdio::null())
            .stdout(output.try_clone().unwrap())
            .stderr(output)
            .spawn()
            .expect("node starts the server");
        setup_file::write(
            &app_data,
            &SetupFile::new(data.to_str().unwrap().to_owned(), port, "Zettel Server"),
        )
        .unwrap();
        let local = LocalServer::locate(&app_data).unwrap();
        let deadline = Instant::now() + START_TIMEOUT;
        while !is_ready(&local, port) {
            let ended = child.try_wait().unwrap();
            let log = fs::read_to_string(&log).unwrap_or_default();
            assert!(
                ended.is_none(),
                "the server ended early ({ended:?}):\n{log}"
            );
            assert!(
                Instant::now() < deadline,
                "the server did not start:\n{log}"
            );
            std::thread::sleep(Duration::from_millis(200));
        }
        Self {
            local,
            _own: Some(OwnServer {
                child,
                _folder: folder,
            }),
        }
    }

    fn admin(&self) -> AdminClient {
        self.local.admin().expect("the admin listener runs")
    }

    /// The port and key of the admin listener, as the server wrote them.
    fn admin_access(&self) -> (u16, String) {
        let text =
            fs::read_to_string(self.local.data_dir().join("state").join("admin.json")).unwrap();
        let access: Value = serde_json::from_str(&text).unwrap();
        (
            access["port"].as_u64().unwrap() as u16,
            access["key"].as_str().unwrap().to_owned(),
        )
    }
}

fn free_port() -> u16 {
    TcpListener::bind((LOOPBACK, 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// Both listeners answer: the admin API and the one for devices.
fn is_ready(local: &LocalServer, device_port: u16) -> bool {
    let admin_answers = local
        .admin()
        .is_ok_and(|admin| block_on(admin.get::<Value>("/api/setup", &QUICK)).is_ok());
    admin_answers && TcpStream::connect((LOOPBACK, device_port)).is_ok()
}

#[test]
#[ignore = "needs a running Zettel Server; run by windows-setup.yml"]
fn this_app_pairs_itself_over_loopback_as_a_desktop() {
    let live = Live::start();
    let (changes, server, store) = (
        PairingChanges::default(),
        CoreServer::default(),
        FakeStore::default(),
    );

    let link = block_on(self_pairing_link(&live.local)).unwrap();
    let info = block_on(pair_and_keep(
        &changes,
        &server,
        store.clone(),
        env!("CARGO_PKG_VERSION").to_owned(),
        &link,
        "Dieser PC",
    ))
    .unwrap();

    let info = serde_json::to_value(info).unwrap();
    let port = live.local.device_port();
    assert_eq!(
        info["address"],
        json!(format!("https://{LOOPBACK}:{port}/"))
    );
    let kept: Value = serde_json::from_str(&store.kept().expect("the pairing is kept")).unwrap();
    // What the app asks the server about itself, with the token it holds and the certificate it pinned.
    let client = client_builder(kept["fingerprint"].as_str())
        .unwrap()
        .build()
        .unwrap();
    let meta: Value = block_on(async {
        client
            .get(format!("https://{LOOPBACK}:{port}/api/v1/meta"))
            .bearer_auth(kept["token"].as_str().unwrap())
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap()
    });
    assert_eq!(meta["role"], json!("desktop"), "{meta}");
    assert_eq!(meta["deviceId"], info["deviceId"], "{meta}");
}

#[test]
#[ignore = "needs a running Zettel Server; run by windows-setup.yml"]
fn pairing_again_keeps_the_pairing_and_asks_for_no_second_device() {
    let live = Live::start();
    let (changes, server, store) = (
        PairingChanges::default(),
        CoreServer::default(),
        FakeStore::default(),
    );
    let address = device_address(live.local.device_port()).unwrap();
    let devices = || {
        let list: Value = block_on(live.admin().get("/api/devices", &QUICK)).unwrap();
        list["devices"].as_array().unwrap().len()
    };
    let pair = || {
        block_on(pair_with_local_server(
            &changes,
            &server,
            store.clone(),
            env!("CARGO_PKG_VERSION").to_owned(),
            &address,
            "Dieser PC",
            || self_pairing_link(&live.local),
        ))
        .unwrap()
    };
    let before = devices();

    let first = pair();
    let kept = store.kept();
    let second = pair();

    assert!(!first.already_paired);
    assert!(second.already_paired);
    assert_eq!(devices(), before + 1);
    assert_eq!(store.kept(), kept);
}

#[test]
#[ignore = "needs a running Zettel Server; run by windows-setup.yml"]
fn a_wrong_key_gets_a_401() {
    let live = Live::start();
    let (port, key) = live.admin_access();
    let origin = format!("http://{LOOPBACK}:{port}");
    let raw = client_builder(None)
        .unwrap()
        .https_only(false)
        .build()
        .unwrap();
    let status = |key: &str| {
        block_on(async {
            raw.get(format!("{origin}/api/setup"))
                .header("x-zettel-admin", key)
                .send()
                .await
                .unwrap()
                .status()
                .as_u16()
        })
    };

    assert_eq!(status(&key), 200, "the right key");
    assert_eq!(status("wrong-key"), 401);
    let wrong = AdminClient::connect(&origin, "wrong-key".to_owned()).unwrap();
    let refused = block_on(wrong.get::<Value>("/api/setup", &QUICK));
    assert_eq!(refused.err().as_deref(), Some(KEY_REJECTED));
}

#[test]
#[ignore = "needs a running Zettel Server; run by windows-setup.yml"]
fn the_client_takes_no_address_but_loopback_even_with_the_right_key() {
    let live = Live::start();
    let (port, key) = live.admin_access();

    for address in [
        format!("http://localhost:{port}"),
        format!("http://127.0.0.2:{port}"),
        format!("http://[::1]:{port}"),
        format!("http://192.0.2.1:{port}"),
    ] {
        let refused = AdminClient::connect(&address, key.clone()).err();
        assert_eq!(refused.as_deref(), Some(BAD_ADDRESS), "{address}");
    }
    assert!(AdminClient::connect(&format!("http://{LOOPBACK}:{port}"), key).is_ok());
}

#[test]
#[ignore = "needs a running Zettel Server; run by windows-setup.yml"]
fn the_setup_is_read_changed_and_finished() {
    let live = Live::start();
    let change = |value: Value| serde_json::from_value::<SetupChange>(value).unwrap();

    let read = block_on(read_setup(&live.local)).unwrap();
    assert!(read["name"].is_string(), "{read}");
    assert!(read["state"].is_string(), "{read}");

    let named = block_on(change_setup(
        &live.local,
        change(json!({ "name": "Büro-PC", "address": "https://zettel.example.test:8420" })),
    ))
    .unwrap();
    assert_eq!(named["name"], json!("Büro-PC"));
    assert_eq!(named["address"], json!("https://zettel.example.test:8420"));

    let cleared = block_on(change_setup(
        &live.local,
        change(json!({ "address": null })),
    ))
    .unwrap();
    assert_eq!(cleared["address"], Value::Null);
    assert_eq!(cleared["name"], json!("Büro-PC"));

    let nothing = block_on(change_setup(&live.local, change(json!({})))).err();
    assert_eq!(nothing.as_deref(), Some("name oder address fehlt."));

    let done = block_on(finish_setup(&live.local)).unwrap();
    assert_eq!(done["state"], json!("done"));
}

#[test]
#[ignore = "needs a running Zettel Server; run by windows-setup.yml"]
fn a_phone_gets_a_code_with_a_qr_code() {
    let live = Live::start();

    let issued = block_on(phone_code(&live.local)).unwrap();

    assert_eq!(issued["role"], json!("phone"), "{issued}");
    assert!(
        issued["link"]
            .as_str()
            .unwrap()
            .starts_with("zettel://pair?"),
        "{issued}"
    );
    assert!(
        issued["qrSvg"].as_str().unwrap().starts_with("<svg"),
        "{issued}"
    );
    assert_eq!(issued["code"].as_str().unwrap().len(), 9, "{issued}");
}

#[test]
#[ignore = "needs a running Zettel Server; run by windows-setup.yml"]
fn a_backup_is_restored_by_its_path() {
    let live = Live::start();
    let backup: Value = block_on(live.admin().post("/api/backups", json!({}), &QUICK)).unwrap();
    let name = backup["backup"]["name"].as_str().unwrap();
    let path = live
        .local
        .data_dir()
        .join("documents")
        .join("Backups")
        .join(name);

    let report = block_on(restore(&live.local, &path, None)).unwrap();
    let nowhere = live.local.data_dir().join("none.zip");
    let missing = block_on(restore(&live.local, &nowhere, None)).err();

    assert!(report["safetyBackup"].is_string(), "{report}");
    assert!(report["schema"]["current"].is_number(), "{report}");
    assert!(missing.unwrap().contains("gibt es nicht"));
    assert!(block_on(read_setup(&live.local)).is_ok());
}
