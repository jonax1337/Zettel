//! Core calls of a connected desktop app (plan 5.2). `core/transport.ts` hands the calls of a tick to
//! `core_calls`, which sends them to the paired Zettel Server and returns its results unchanged. The
//! pairing lives in the system's key store, so the token never reaches the webview, and TLS trusts
//! the pairing's certificate as the phone app does (`zettel-client`).

use std::sync::Arc;
use std::time::Duration;

use reqwest::redirect::Policy;
use reqwest::{Response, StatusCode};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::async_runtime::{self, Mutex};
use tauri::{AppHandle, Runtime, State};
use url::Url;
use zettel_client::pairing::{normalize_fingerprint, server_address};
use zettel_client::tls::{self, CertificateProblem};

/// The key store entry of the pairing; its service is the app's identifier, so a dev build keeps its
/// own.
const PAIRING_ENTRY: &str = "zettel-server";
/// A server out of reach is reported before the whole timeout has passed.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const LIMITS: Limits = Limits {
    // A request runs up to 100 calls one after another, reports over years among them. The
    // transport needs every request to end, so one the server never answers fails after this.
    timeout: Duration::from_secs(5 * 60),
    // Exports and a year's change log are the largest results; a larger reply is not read.
    max_reply_bytes: 256 * 1024 * 1024,
};
/// An error body is Zettel's short JSON; a longer one is not read, the status speaks for it.
const ERROR_BODY_BYTES: usize = 64 * 1024;

const NOT_PAIRED: &str = "Die Desktop-App ist mit keinem Zettel Server gekoppelt.";
const UNREADABLE_PAIRING: &str = "Die gespeicherte Kopplung ist unlesbar. Bitte neu koppeln.";
const UNREACHABLE: &str = "Der Zettel Server ist nicht erreichbar.";
const NO_ANSWER: &str = "Der Zettel Server hat nicht geantwortet. Ob Änderungen dort angekommen sind, zeigt die Seite nach dem Neuladen.";
const NOT_PINNED: &str = "Das Zertifikat des Servers passt nicht zum Fingerabdruck der Kopplung. Hat der Server ein neues Zertifikat, bitte neu koppeln.";
const UNTRUSTED: &str = "Das Zertifikat des Servers ist nicht vertrauenswürdig.";
const UNKNOWN_DEVICE: &str =
    "Der Zettel Server kennt diese Desktop-App nicht mehr. Bitte neu koppeln.";
const LOCKED: &str = "Diese Desktop-App ist am Zettel Server gesperrt. Entsperren lässt sie sich in der Geräteverwaltung.";
const TOO_LARGE: &str =
    "Die Antwort des Zettel Servers ist zu groß. Die Aufrufe sind dort trotzdem gelaufen.";
const UNEXPECTED: &str = "Der Zettel Server hat unerwartet geantwortet.";
const NOT_SENT: &str = "Die Anfrage an den Zettel Server ließ sich nicht aufbauen.";

/// The pairing as the key store holds it.
#[derive(Deserialize)]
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
    max_reply_bytes: usize,
}

#[derive(Deserialize)]
struct Reply {
    results: Vec<Value>,
}

#[derive(Deserialize)]
struct ErrorBody {
    error: ErrorDetail,
}

#[derive(Deserialize)]
struct ErrorDetail {
    code: String,
    message: String,
}

/// The client of the paired server, set up on the first call.
#[derive(Default)]
pub struct CoreServer(Mutex<Option<Arc<CoreClient>>>);

/// Sends one request of calls (`{module, name, args}`) and returns one result per call.
#[tauri::command]
pub async fn core_calls<R: Runtime>(
    app: AppHandle<R>,
    server: State<'_, CoreServer>,
    calls: Vec<Value>,
) -> Result<Vec<Value>, String> {
    server.client(&app).await?.calls(calls).await
}

impl CoreServer {
    async fn client<R: Runtime>(&self, app: &AppHandle<R>) -> Result<Arc<CoreClient>, String> {
        let mut client = self.0.lock().await;
        if let Some(client) = client.as_ref() {
            return Ok(client.clone());
        }
        let service = app.config().identifier.clone();
        // The Secret Service store talks D-Bus synchronously; it must not block the async runtime.
        let pairing = async_runtime::spawn_blocking(move || stored_pairing(&service))
            .await
            .map_err(|e| e.to_string())??;
        let version = app.package_info().version.to_string();
        let created = Arc::new(CoreClient::new(&pairing, version, LIMITS)?);
        *client = Some(created.clone());
        Ok(created)
    }
}

fn stored_pairing(service: &str) -> Result<Pairing, String> {
    pairing_from(keyring::Entry::new(service, PAIRING_ENTRY).and_then(|entry| entry.get_password()))
}

/// Only a missing entry means "not paired". Any other failure of the key store refuses to connect,
/// so the token is never kept anywhere else.
fn pairing_from(stored: keyring::Result<String>) -> Result<Pairing, String> {
    match stored {
        Ok(json) => serde_json::from_str(&json)
            .ok()
            .and_then(Pairing::checked)
            .ok_or_else(|| UNREADABLE_PAIRING.to_owned()),
        Err(keyring::Error::NoEntry) => Err(NOT_PAIRED.to_owned()),
        Err(keyring::Error::BadEncoding(_) | keyring::Error::BadDataFormat(..)) => {
            Err(UNREADABLE_PAIRING.to_owned())
        }
        // keyring sets its store up once per process, so a store started later needs a restart.
        Err(e) => Err(format!(
            "Ohne den Schlüsselspeicher des Betriebssystems verbindet Zettel nicht mit einem Server (unter Linux: Secret Service, etwa GNOME Keyring oder KWallet; danach Zettel neu starten). Er meldet: {e}"
        )),
    }
}

pub struct CoreClient {
    calls_url: Url,
    token: String,
    version: String,
    client: reqwest::Client,
    max_reply_bytes: usize,
}

impl CoreClient {
    /// `version` is the app's: the server runs the calls only for its own version.
    fn new(pairing: &Pairing, version: String, limits: Limits) -> Result<Self, String> {
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = tls::client_config(pairing.fingerprint.as_deref(), provider)
            .map_err(|e| format!("TLS ließ sich nicht einrichten: {e}"))?;
        let client = reqwest::Client::builder()
            .tls_backend_preconfigured(config)
            // A redirect could carry the token to plain HTTP or another host.
            .redirect(Policy::none())
            .https_only(true)
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(limits.timeout)
            .build()
            .map_err(|e| format!("Die Verbindung ließ sich nicht einrichten: {e}"))?;
        let calls_url = pairing
            .server
            .join("api/core/calls")
            .map_err(|_| UNREADABLE_PAIRING.to_owned())?;
        Ok(Self {
            calls_url,
            token: pairing.token.clone(),
            version,
            client,
            max_reply_bytes: limits.max_reply_bytes,
        })
    }

    async fn calls(&self, calls: Vec<Value>) -> Result<Vec<Value>, String> {
        let response = self
            .client
            .post(self.calls_url.clone())
            .bearer_auth(&self.token)
            .json(&json!({ "version": self.version, "calls": calls }))
            .send()
            .await
            .map_err(request_error)?;
        let status = response.status();
        if !status.is_success() {
            let body = body(response, ERROR_BODY_BYTES).await.unwrap_or_default();
            return Err(refusal(status, &body));
        }
        let body = body(response, self.max_reply_bytes).await?;
        serde_json::from_slice::<Reply>(&body)
            .map(|reply| reply.results)
            .map_err(|_| UNEXPECTED.to_owned())
    }
}

/// The body, at most `limit` bytes.
async fn body(mut response: Response, limit: usize) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(TOO_LARGE.to_owned());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(request_error)? {
        if bytes.len() + chunk.len() > limit {
            return Err(TOO_LARGE.to_owned());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

/// Without a connection nothing went out. After it, a lost answer may hide calls that ran, so that
/// case gets its own message.
fn request_error(error: reqwest::Error) -> String {
    match tls::certificate_problem(&error) {
        Some(CertificateProblem::NotPinned) => NOT_PINNED,
        Some(CertificateProblem::Untrusted) => UNTRUSTED,
        None if error.is_builder() => NOT_SENT,
        None if error.is_connect() => UNREACHABLE,
        None => NO_ANSWER,
    }
    .to_owned()
}

/// The message of an error status: Zettel's own where the server sent one.
fn refusal(status: StatusCode, body: &[u8]) -> String {
    let detail = serde_json::from_slice::<ErrorBody>(body)
        .ok()
        .map(|body| body.error);
    match (status, detail) {
        (StatusCode::UNAUTHORIZED, Some(detail)) if detail.code == "DEVICE_LOCKED" => {
            LOCKED.to_owned()
        }
        (StatusCode::UNAUTHORIZED, _) => UNKNOWN_DEVICE.to_owned(),
        (_, Some(detail)) => detail.message,
        (_, None) => format!(
            "Der Zettel Server hat mit Fehler {} geantwortet.",
            status.as_u16()
        ),
    }
}

#[cfg(test)]
mod tests {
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
    };

    /// A request as the fake server got it: the request and header lines, and the body.
    struct Received {
        head: String,
        body: Value,
    }

    /// A one-request HTTPS server with a fresh self-signed certificate. It answers with `reply`
    /// (from the status line on), or not at all. The pairing with it, and the request it got.
    fn serve(reply: Option<String>) -> (Pairing, mpsc::Receiver<Received>) {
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
                Some(reply) => {
                    let _ = stream.write_all(reply.as_bytes());
                    let _ = stream.flush();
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
        }
    }

    fn response(status: &str, headers: &str, body: &str) -> Option<String> {
        Some(format!(
            "HTTP/1.1 {status}\r\ncontent-type: application/json\r\n{headers}connection: close\r\n\r\n{body}"
        ))
    }

    fn json_response(status: &str, body: &str) -> Option<String> {
        response(status, &format!("content-length: {}\r\n", body.len()), body)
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

        assert_eq!(call(&pairing, SHORT).unwrap_err(), NO_ANSWER);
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
        let large = "x".repeat(SHORT.max_reply_bytes + 1);
        let (pairing, _) = serve(json_response("200 OK", &large));
        assert_eq!(call(&pairing, SHORT).unwrap_err(), TOO_LARGE);

        let chunked = format!("{:x}\r\n{large}\r\n0\r\n\r\n", large.len());
        let (pairing, _) = serve(response(
            "200 OK",
            "transfer-encoding: chunked\r\n",
            &chunked,
        ));
        assert_eq!(call(&pairing, SHORT).unwrap_err(), TOO_LARGE);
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
        let message = "x".repeat(ERROR_BODY_BYTES);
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
        let pairing = pairing_from(Ok(stored.to_owned())).unwrap();
        assert_eq!(pairing.server.as_str(), "https://zettel.example:8443/");
        assert_eq!(pairing.token, "t");

        assert_eq!(
            pairing_from(Err(keyring::Error::NoEntry)).err().unwrap(),
            NOT_PAIRED
        );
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

        assert_eq!(pairing.unwrap().token, "t".repeat(64));
        assert_eq!(stored_pairing(&service).err().unwrap(), NOT_PAIRED);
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
