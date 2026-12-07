//! The admin API of the Zettel Server on this PC, as a client (plan 6.7). The server writes where its admin
//! listener is and its key to `state/admin.json` in its data folder (`server/src/admin.ts`); the folder is
//! the one `server-setup.json` names. The key never leaves Rust: the webview asks the commands of
//! `admin.rs`, which add it. The listener is plain HTTP on loopback, so this client speaks to
//! `127.0.0.1` and to nothing else.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;

use reqwest::{Method, StatusCode};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::Value;
use url::Url;

use super::platform;
use super::setup_file::{self, SetupFile};
use crate::core_server::{body, client_builder, error_detail, server_message, Wording};

/// The only address the admin API is spoken to on, and the one the app pairs itself through.
pub const LOOPBACK: &str = "127.0.0.1";
/// Header of the admin key (`ADMIN_HEADER` in `server/src/admin.ts`).
const ADMIN_HEADER: &str = "x-zettel-admin";
/// The layout of the server's data folder (`dataDirAt` in `server/src/data-dir.ts`).
const STATE_DIR: &str = "state";
const ADMIN_FILE: &str = "admin.json";
/// A server on this PC answers at once or not at all.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// An answer is a short JSON; the report of a restore with warnings is the longest.
const REPLY_LIMIT: usize = 4 * 1024 * 1024;

const NOT_SET_UP: &str = "Auf diesem PC ist kein Zettel Server eingerichtet.";
const NOT_RUNNING: &str = "Der Zettel Server auf diesem PC läuft nicht. Nach dem Start (die Aufgabe startet ihn spätestens nach einer Minute) noch einmal versuchen.";
const BROKEN_ACCESS: &str = "Die Verwaltungsdatei des Zettel Servers (state/admin.json) ist beschädigt. Der Server schreibt sie beim Start neu.";
pub(super) const BAD_ADDRESS: &str =
    "Die Verwaltung des Zettel Servers erreicht diese App nur über http://127.0.0.1:Port.";
const UNREACHABLE: &str = "Der Zettel Server auf diesem PC antwortet nicht. Läuft er?";
pub(super) const KEY_REJECTED: &str = "Der Zettel Server auf diesem PC hat den Verwaltungsschlüssel nicht angenommen. Hat er gerade neu gestartet, hilft ein neuer Versuch.";
const NOT_SENT: &str = "Die Anfrage an den Zettel Server auf diesem PC ließ sich nicht aufbauen.";
const UNEXPECTED: &str = "Der Zettel Server auf diesem PC hat unerwartet geantwortet.";

/// How a request is limited and what its lost answer means.
pub struct Call {
    timeout: Duration,
    wording: Wording,
}

pub const QUICK: Call = Call {
    timeout: Duration::from_secs(30),
    wording: Wording {
        no_answer: "Der Zettel Server auf diesem PC hat nicht geantwortet.",
        too_large: "Die Antwort des Zettel Servers auf diesem PC ist zu groß.",
    },
};

/// A restore copies the whole data set, documents included.
pub const RESTORE: Call = Call {
    timeout: Duration::from_secs(15 * 60),
    wording: Wording {
        no_answer: "Der Zettel Server auf diesem PC hat nicht geantwortet. Ob die Wiederherstellung gelaufen ist, zeigt seine Verwaltung; vorher legt er ein Backup des bisherigen Stands an.",
        too_large: "Die Antwort des Zettel Servers auf diesem PC ist zu groß. Die Wiederherstellung kann trotzdem gelaufen sein.",
    },
};

/// The server this PC was set up with: where its data lives and the port it serves devices on.
pub struct LocalServer {
    data_dir: PathBuf,
    port: u16,
}

impl LocalServer {
    /// From `server-setup.json` in the app's data folder; an error when no server was set up.
    pub fn locate(app_data_dir: &Path) -> Result<Self, String> {
        let file = setup_file::read(app_data_dir)?.ok_or(NOT_SET_UP)?;
        Ok(Self::of(app_data_dir, &file))
    }

    fn of(app_data_dir: &Path, file: &SetupFile) -> Self {
        Self {
            // Like the server's reader: a relative folder counts from the folder of the file.
            data_dir: app_data_dir.join(&file.data_dir),
            port: file.port,
        }
    }

    /// The server's data folder.
    #[cfg(test)]
    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// The port devices connect to.
    pub fn device_port(&self) -> u16 {
        self.port
    }

    /// The server's certificate, which every paired device pins.
    pub fn certificate_file(&self) -> PathBuf {
        self.data_dir.join(STATE_DIR).join("tls").join("cert.pem")
    }

    /// A client for the admin listener of the running server. `admin.json` is read for every client: its
    /// key is new on every start of the server, so a kept one would turn into a 401 at the next restart.
    pub fn admin(&self) -> Result<AdminClient, String> {
        let access = read_access(&self.data_dir.join(STATE_DIR).join(ADMIN_FILE))?;
        AdminClient::connect(&format!("http://{LOOPBACK}:{}", access.port), access.key)
    }
}

/// `state/admin.json`; the server's `pid` in it is for `stop`, not for this app. No `Debug`: the key.
#[derive(Deserialize)]
struct AdminAccess {
    port: u16,
    key: String,
}

fn read_access(path: &Path) -> Result<AdminAccess, String> {
    let bytes = match platform::read_trusted(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Err(NOT_RUNNING.to_owned()),
        Err(e) if platform::is_untrusted(&e) => return Err(e.to_string()),
        Err(e) => return Err(format!("{} ist nicht lesbar: {e}", path.display())),
    };
    let text = String::from_utf8(bytes).map_err(|_| BROKEN_ACCESS.to_owned())?;
    // The parser's own message may quote the content, and the content is the key.
    let access: AdminAccess = serde_json::from_str(&text).map_err(|_| BROKEN_ACCESS.to_owned())?;
    if access.port == 0 || access.key.is_empty() {
        return Err(BROKEN_ACCESS.to_owned());
    }
    Ok(access)
}

/// The admin listener, with its key. No `Debug`: the key.
pub struct AdminClient {
    origin: Url,
    key: String,
    client: reqwest::Client,
}

impl AdminClient {
    /// Refuses every address but `http://127.0.0.1:<port>`: the key must not go anywhere else, whatever a file
    /// or a caller says. `localhost` is refused too, which the server would answer: a name is looked up.
    pub fn connect(address: &str, key: String) -> Result<Self, String> {
        let origin = loopback_origin(address)?;
        let client = client_builder(None)?
            // The listener speaks plain HTTP; only the address above is ever used with it.
            .https_only(false)
            // No proxy may take the key off this computer; the builder follows no redirect either.
            .no_proxy()
            .connect_timeout(CONNECT_TIMEOUT)
            .build()
            .map_err(|e| format!("Die Verbindung ließ sich nicht einrichten: {e}"))?;
        Ok(Self {
            origin,
            key,
            client,
        })
    }

    pub async fn get<T: DeserializeOwned>(&self, path: &str, call: &Call) -> Result<T, String> {
        self.call(Method::GET, path, None, call).await
    }

    pub async fn put<T: DeserializeOwned>(
        &self,
        path: &str,
        body: Value,
        call: &Call,
    ) -> Result<T, String> {
        self.call(Method::PUT, path, Some(body), call).await
    }

    pub async fn post<T: DeserializeOwned>(
        &self,
        path: &str,
        body: Value,
        call: &Call,
    ) -> Result<T, String> {
        self.call(Method::POST, path, Some(body), call).await
    }

    async fn call<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        payload: Option<Value>,
        call: &Call,
    ) -> Result<T, String> {
        let url = self.origin.join(path).map_err(|_| NOT_SENT.to_owned())?;
        let mut request = self
            .client
            .request(method, url)
            .header(ADMIN_HEADER, &self.key)
            .timeout(call.timeout);
        if let Some(payload) = payload {
            request = request.json(&payload);
        }
        let response = request
            .send()
            .await
            .map_err(|e| transport_error(&e, call))?;
        let status = response.status();
        let bytes = body(response, REPLY_LIMIT, &call.wording).await?;
        if !status.is_success() {
            return Err(refusal(status, &bytes));
        }
        serde_json::from_slice(&bytes).map_err(|_| UNEXPECTED.to_owned())
    }
}

/// `address` as the admin origin, when it names the loopback address and nothing besides scheme and port.
fn loopback_origin(address: &str) -> Result<Url, String> {
    let url = Url::parse(address.trim()).map_err(|_| BAD_ADDRESS.to_owned())?;
    let plain = url.scheme() == "http"
        && url.host_str() == Some(LOOPBACK)
        && url.port().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none();
    if plain {
        Ok(url)
    } else {
        Err(BAD_ADDRESS.to_owned())
    }
}

fn transport_error(error: &reqwest::Error, call: &Call) -> String {
    match error {
        e if e.is_builder() => NOT_SENT,
        e if e.is_connect() => UNREACHABLE,
        _ => call.wording.no_answer,
    }
    .to_owned()
}

/// The message of an error status: the key's own, else the server's German text.
fn refusal(status: StatusCode, body: &[u8]) -> String {
    match status {
        StatusCode::UNAUTHORIZED => KEY_REJECTED.to_owned(),
        _ => server_message(status, error_detail(body)),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    use serde_json::json;

    use super::*;

    fn setup_in(app_data: &Path, data_dir: &str, port: u16) {
        setup_file::write(
            app_data,
            &SetupFile::new(data_dir.to_owned(), port, "Zettel Server"),
        )
        .unwrap();
    }

    fn write_admin_json(data_dir: &Path, text: &str) {
        let state = data_dir.join(STATE_DIR);
        fs::create_dir_all(&state).unwrap();
        fs::write(state.join(ADMIN_FILE), text).unwrap();
    }

    /// A plain HTTP server that answers one request with `reply` and hands over what it received.
    fn serve_once(reply: String) -> (u16, thread::JoinHandle<String>) {
        let listener = TcpListener::bind((LOOPBACK, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            let mut chunk = [0_u8; 1024];
            while !received.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = stream.read(&mut chunk).unwrap();
                if n == 0 {
                    break;
                }
                received.extend_from_slice(&chunk[..n]);
            }
            stream.write_all(reply.as_bytes()).unwrap();
            String::from_utf8_lossy(&received).into_owned()
        });
        (port, handle)
    }

    fn json_reply(status: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
            body.len()
        )
    }

    fn client_for(port: u16) -> AdminClient {
        AdminClient::connect(&format!("http://{LOOPBACK}:{port}"), "the-key".to_owned()).unwrap()
    }

    fn block_on<T>(work: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(work)
    }

    #[test]
    fn the_loopback_address_is_accepted() {
        assert!(AdminClient::connect("http://127.0.0.1:8421", "k".to_owned()).is_ok());
        assert!(AdminClient::connect(" http://127.0.0.1:8421/ ", "k".to_owned()).is_ok());
    }

    #[test]
    fn every_other_address_is_refused() {
        for address in [
            "http://localhost:8421",
            "http://127.0.0.2:8421",
            "http://[::1]:8421",
            "http://192.168.1.20:8421",
            "http://127.0.0.1.example.org:8421",
            "http://zettel.example.org:8421",
            "http://127.0.0.1@evil.example:8421",
            "http://user@127.0.0.1:8421",
            "http://127.0.0.1",
            "https://127.0.0.1:8421",
            "http://127.0.0.1:8421/api",
            "http://127.0.0.1:8421/?x=1",
            "http://127.0.0.1:8421/#key",
            "127.0.0.1:8421",
            "",
        ] {
            let refused = AdminClient::connect(address, "k".to_owned()).err();
            assert_eq!(refused.as_deref(), Some(BAD_ADDRESS), "{address}");
        }
    }

    #[test]
    fn a_refused_address_is_never_connected_to() {
        let listener = TcpListener::bind((LOOPBACK, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();

        let refused = AdminClient::connect(&format!("http://localhost:{port}"), "k".to_owned());

        assert!(refused.is_err());
        assert_eq!(
            listener.accept().err().map(|e| e.kind()),
            Some(ErrorKind::WouldBlock)
        );
    }

    #[test]
    fn no_setup_file_means_no_server_was_set_up() {
        let app_data = platform::closed_temp_dir("admin-none");

        let error = LocalServer::locate(app_data.path()).err();

        assert_eq!(error.as_deref(), Some(NOT_SET_UP));
    }

    #[test]
    fn a_relative_data_folder_counts_from_the_setup_file() {
        let app_data = platform::closed_temp_dir("admin-relative");
        setup_in(app_data.path(), "server-data", 8420);

        let local = LocalServer::locate(app_data.path()).unwrap();

        assert_eq!(local.device_port(), 8420);
        assert_eq!(
            local.certificate_file(),
            app_data
                .path()
                .join("server-data")
                .join("state")
                .join("tls")
                .join("cert.pem")
        );
    }

    #[test]
    fn a_missing_admin_file_says_the_server_does_not_run() {
        let app_data = platform::closed_temp_dir("admin-missing");
        setup_in(app_data.path(), "data", 8420);

        let error = LocalServer::locate(app_data.path()).unwrap().admin().err();

        assert_eq!(error.as_deref(), Some(NOT_RUNNING));
    }

    #[test]
    fn a_broken_admin_file_is_reported_without_quoting_it() {
        let app_data = platform::closed_temp_dir("admin-broken");
        setup_in(app_data.path(), "data", 8420);
        let local = LocalServer::locate(app_data.path()).unwrap();
        for text in [
            "",
            "not json",
            r#"{"port":8421}"#,
            r#"{"port":"secret-key","key":"k"}"#,
            r#"{"port":0,"key":"k"}"#,
            r#"{"port":8421,"key":""}"#,
            "[]",
        ] {
            write_admin_json(&app_data.path().join("data"), text);

            let error = local.admin().err();

            assert_eq!(error.as_deref(), Some(BROKEN_ACCESS), "{text}");
        }
    }

    /// An elevated process can give a file to another owner: run by windows-setup.yml.
    #[cfg(windows)]
    #[test]
    #[ignore = "gives a file to another owner, which needs an elevated process; run by windows-setup.yml"]
    fn an_admin_file_of_another_owner_is_refused_and_does_not_leak_its_key() {
        let app_data = platform::closed_temp_dir("admin-foreign-owner");
        setup_in(app_data.path(), "data", 8420);
        let data = app_data.path().join("data");
        write_admin_json(
            &data,
            &json!({ "port": 8421, "key": "the-secret-key" }).to_string(),
        );
        let local = LocalServer::locate(app_data.path()).unwrap();
        assert!(local.admin().is_ok(), "control: the file is the user's");

        platform::set_owner(&data.join(STATE_DIR).join(ADMIN_FILE), "S-1-1-0").unwrap();
        let error = local.admin().err().unwrap();

        assert!(error.contains("gehört einem anderen Benutzer"), "{error}");
        assert!(!error.contains("the-secret-key"), "{error}");
    }

    #[test]
    fn the_admin_file_gives_the_client_of_its_port_and_key() {
        let app_data = platform::closed_temp_dir("admin-file");
        setup_in(app_data.path(), "data", 8420);
        let (port, received) = serve_once(json_reply("200 OK", "{}"));
        write_admin_json(
            &app_data.path().join("data"),
            &json!({ "port": port, "key": "key-from-file", "pid": 4 }).to_string(),
        );

        let admin = LocalServer::locate(app_data.path())
            .unwrap()
            .admin()
            .unwrap();
        let answer: Value = block_on(admin.get("/api/setup", &QUICK)).unwrap();

        assert_eq!(answer, json!({}));
        let request = received.join().unwrap().to_lowercase();
        assert!(request.starts_with("get /api/setup "), "{request}");
        assert!(
            request.contains("x-zettel-admin: key-from-file"),
            "{request}"
        );
        assert!(
            request.contains(&format!("host: {LOOPBACK}:{port}")),
            "{request}"
        );
    }

    #[test]
    fn a_401_says_the_key_was_not_accepted() {
        let body = r#"{"error":{"code":"UNAUTHORIZED","message":"Der Verwaltungsschlüssel fehlt oder ist falsch."}}"#;
        let (port, _) = serve_once(json_reply("401 Unauthorized", body));

        let result = block_on(client_for(port).get::<Value>("/api/setup", &QUICK));

        assert_eq!(result.err().as_deref(), Some(KEY_REJECTED));
    }

    #[test]
    fn another_error_status_gives_the_servers_own_text() {
        let body = r#"{"error":{"code":"COMPANION","message":"Im Begleitbetrieb macht die App die Backups."}}"#;
        let (port, _) = serve_once(json_reply("409 Conflict", body));

        let result = block_on(client_for(port).get::<Value>("/api/backups", &QUICK));

        assert_eq!(
            result.err().as_deref(),
            Some("Im Begleitbetrieb macht die App die Backups.")
        );
    }

    #[test]
    fn an_error_without_zettels_body_names_the_status() {
        let (port, _) = serve_once(json_reply("500 Internal Server Error", ""));

        let result = block_on(client_for(port).get::<Value>("/api/setup", &QUICK));

        assert_eq!(
            result.err().as_deref(),
            Some("Der Zettel Server hat mit Fehler 500 geantwortet.")
        );
    }

    #[test]
    fn a_server_that_is_gone_is_unreachable() {
        let port = {
            let listener = TcpListener::bind((LOOPBACK, 0)).unwrap();
            listener.local_addr().unwrap().port()
        };

        let result = block_on(client_for(port).get::<Value>("/api/setup", &QUICK));

        assert_eq!(result.err().as_deref(), Some(UNREACHABLE));
    }

    #[test]
    fn a_redirect_is_not_followed() {
        let reply =
            "HTTP/1.1 302 Found\r\nlocation: http://192.0.2.1:9/\r\ncontent-length: 0\r\n\r\n";
        let (port, _) = serve_once(reply.to_owned());

        let result = block_on(client_for(port).get::<Value>("/api/setup", &QUICK));

        assert_eq!(
            result.err().as_deref(),
            Some("Der Zettel Server hat mit Fehler 302 geantwortet.")
        );
    }

    /// The environment variables with which a child process meets a proxy that would be wrong to use.
    const PROXY_VARIABLES: [&str; 6] = [
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
        "HTTPS_PROXY",
        "https_proxy",
    ];

    /// Runs in a child process of `the_client_uses_no_proxy_whatever_the_environment_says`, which sets the
    /// proxy variables for it: a test that set them itself would reach every other test of this process.
    #[test]
    #[ignore = "runs in a child process of the_client_uses_no_proxy_whatever_the_environment_says"]
    fn answer_with_proxy_variables_set() {
        assert!(
            PROXY_VARIABLES
                .iter()
                .all(|name| std::env::var(name).is_ok()),
            "the proxy variables are not set: run the test that starts this one"
        );
        let (port, received) = serve_once(json_reply("200 OK", r#"{"ok":true}"#));

        let answer = block_on(client_for(port).get::<Value>("/api/setup", &QUICK));

        assert_eq!(answer.unwrap(), json!({ "ok": true }));
        assert!(received
            .join()
            .unwrap()
            .starts_with("GET /api/setup HTTP/1.1"));
    }

    #[test]
    fn the_client_uses_no_proxy_whatever_the_environment_says() {
        let proxy = TcpListener::bind((LOOPBACK, 0)).unwrap();
        proxy.set_nonblocking(true).unwrap();
        let address = format!("http://{LOOPBACK}:{}", proxy.local_addr().unwrap().port());
        let mut child = std::process::Command::new(std::env::current_exe().unwrap());
        child.args([
            "server_setup::admin_client::tests::answer_with_proxy_variables_set",
            "--exact",
            "--ignored",
            "--test-threads=1",
        ]);
        child.env_remove("NO_PROXY").env_remove("no_proxy");
        for name in PROXY_VARIABLES {
            child.env(name, &address);
        }

        let output = child.output().unwrap();

        assert!(
            output.status.success(),
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(
            String::from_utf8_lossy(&output.stdout).contains("1 passed"),
            "the child test did not run"
        );
        assert_eq!(
            proxy.accept().err().map(|e| e.kind()),
            Some(std::io::ErrorKind::WouldBlock),
            "the request went to the proxy"
        );
    }
}
