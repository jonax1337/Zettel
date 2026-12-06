//! Talks to the Zettel Server. TLS trusts exactly the certificate whose fingerprint came with the
//! pairing; without a fingerprint (a server behind a reverse proxy) the certificate is checked against
//! the public root certificates.

use std::error::Error as StdError;
use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{CONTENT_TYPE, RETRY_AFTER};
use reqwest::redirect::Policy;
use reqwest::{RequestBuilder, Response, StatusCode};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{verify_tls12_signature, verify_tls13_signature, CryptoProvider};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{
    CertificateError, ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use url::Url;

use crate::error::{AppError, ErrorCode};

/// The Mobile API version this app speaks.
pub const API_VERSION: u32 = 1;
const TIMEOUT: Duration = Duration::from_secs(20);
/// A server out of reach (another network) is reported before the whole timeout has passed.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
/// A receipt of 25 MB at about 1 Mbit/s takes some 200 seconds.
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// More than any reply of the Mobile API; a larger one is not read, so a hostile server cannot fill
/// the phone's memory.
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub api_versions: Vec<u32>,
    pub name: Option<String>,
    pub version: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Paired {
    pub token: String,
    pub device_id: String,
    pub role: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PairRequest<'a> {
    code: &'a str,
    device_name: &'a str,
    platform: &'a str,
}

/// `applied` or `duplicate`; either way the result is what the server holds.
/// A failed operation, and whether the server may have applied it all the same.
#[derive(Debug)]
pub struct OpFailure {
    pub error: AppError,
    pub may_have_arrived: bool,
}

#[derive(Deserialize)]
struct OpReply {
    result: Value,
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

pub struct Server {
    base: Url,
    client: reqwest::Client,
}

impl Server {
    pub fn new(base: &Url, fingerprint: Option<&str>) -> Result<Self, AppError> {
        let client = reqwest::Client::builder()
            .tls_backend_preconfigured(tls_config(fingerprint)?)
            // A redirect could lead the pairing code to plain HTTP or another host.
            .redirect(Policy::none())
            .https_only(true)
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(TIMEOUT)
            .build()
            .map_err(|e| {
                AppError::new(
                    ErrorCode::Unreachable,
                    format!("Die Verbindung ließ sich nicht aufbauen: {e}"),
                )
            })?;
        Ok(Self {
            base: base.clone(),
            client,
        })
    }

    /// Without a token only the API versions; with one also name, version and the device's role.
    pub async fn meta(&self, token: Option<&str>) -> Result<Meta, AppError> {
        let mut request = self.client.get(self.url("api/v1/meta"));
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        read(request.send().await.map_err(request_error)?).await
    }

    pub async fn pair(
        &self,
        code: &str,
        device_name: &str,
        platform: &str,
    ) -> Result<Paired, AppError> {
        let body = PairRequest {
            code,
            device_name,
            platform,
        };
        let request = self.client.post(self.url("api/v1/pair")).json(&body);
        read(request.send().await.map_err(request_error)?).await
    }

    /// A reading endpoint of the Mobile API; `path` is relative to the server and may carry a query.
    pub async fn get(&self, path: &str, token: &str) -> Result<Value, AppError> {
        let request = self.client.get(self.url(path)).bearer_auth(token);
        read(request.send().await.map_err(request_error)?).await
    }

    /// Sends one operation of the outbox; the result the server applied, or applied before.
    pub async fn post_op(&self, op: &impl Serialize, token: &str) -> Result<Value, OpFailure> {
        let request = self
            .client
            .post(self.url("api/v1/ops"))
            .bearer_auth(token)
            .json(op);
        send_op(request, |_| false).await
    }

    /// Uploads a receipt of the outbox, with time for a large file on a slow connection.
    pub async fn post_receipt(
        &self,
        op_id: &str,
        captured_at: u64,
        bytes: Vec<u8>,
        token: &str,
    ) -> Result<Value, OpFailure> {
        let mut url = self.url("api/v1/receipts");
        url.query_pairs_mut()
            .append_pair("opId", op_id)
            .append_pair("capturedAt", &captured_at.to_string());
        let request = self
            .client
            .post(url)
            .bearer_auth(token)
            .timeout(UPLOAD_TIMEOUT)
            .header(CONTENT_TYPE, "application/octet-stream")
            .body(bytes);
        // Another upload of the same receipt still running may yet apply it.
        send_op(request, |code| code == "IN_PROGRESS").await
    }

    fn url(&self, path: &str) -> Url {
        self.base
            .join(path)
            .expect("API paths are relative and valid")
    }
}

/// Sends an operation and tells, should it fail, whether the server may have applied it all the
/// same; `still_open` names Zettel's error codes that leave this open.
async fn send_op(
    request: RequestBuilder,
    still_open: impl Fn(&str) -> bool,
) -> Result<Value, OpFailure> {
    let response = request.send().await.map_err(|error| OpFailure {
        // Without a connection nothing went out; a timeout after it may have cost the answer only.
        may_have_arrived: !error.is_connect(),
        error: request_error(error),
    })?;
    if !response.status().is_success() {
        // Zettel rolls an operation back before it answers with its own error body. A status
        // without one comes from something in between (a proxy's 502 while the server
        // restarted), which may have passed the operation on.
        let (error, code) = refusal(response).await;
        return Err(OpFailure {
            error,
            may_have_arrived: code.is_none_or(|code| still_open(&code)),
        });
    }
    // A success whose body is lost did record.
    let reply: OpReply = read(response).await.map_err(|error| OpFailure {
        error,
        may_have_arrived: true,
    })?;
    Ok(reply.result)
}

/// Refuses a server that does not speak this app's API version, saying which side to update.
pub fn check_api_version(meta: &Meta) -> Result<(), AppError> {
    if meta.api_versions.contains(&API_VERSION) {
        return Ok(());
    }
    let message = if meta
        .api_versions
        .iter()
        .all(|&version| version > API_VERSION)
    {
        "Der Server ist neuer als diese App. Bitte die App aktualisieren."
    } else {
        "Der Server ist älter als diese App. Bitte den Zettel Server aktualisieren."
    };
    Err(AppError::new(ErrorCode::ApiVersion, message))
}

fn tls_config(fingerprint: Option<&str>) -> Result<ClientConfig, AppError> {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let builder = ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .map_err(|e| {
            AppError::new(
                ErrorCode::Certificate,
                format!("TLS ließ sich nicht einrichten: {e}"),
            )
        })?;
    let config = match fingerprint {
        Some(fingerprint) => builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(PinnedCertificate {
                fingerprint: fingerprint.to_owned(),
                provider,
            })),
        None => builder.with_root_certificates(RootCertStore {
            roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
        }),
    };
    Ok(config.with_no_client_auth())
}

/// Trusts exactly the certificate whose SHA-256 over the DER is the pairing's fingerprint. Name and
/// validity period are not checked: the server's certificate is self-signed and the pin says more
/// than either. The handshake signature still proves the server holds the certificate's key.
#[derive(Debug)]
struct PinnedCertificate {
    fingerprint: String,
    provider: Arc<CryptoProvider>,
}

impl ServerCertVerifier for PinnedCertificate {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        if hex::encode(Sha256::digest(end_entity.as_ref())) == self.fingerprint {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::InvalidCertificate(
                CertificateError::ApplicationVerificationFailure,
            ))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls12_signature(
            message,
            cert,
            dss,
            &self.provider.signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(
            message,
            cert,
            dss,
            &self.provider.signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider
            .signature_verification_algorithms
            .supported_schemes()
    }
}

async fn read<T: DeserializeOwned>(response: Response) -> Result<T, AppError> {
    let status = response.status();
    if status.is_success() {
        return serde_json::from_slice(&body(response).await?).map_err(|_| {
            AppError::new(ErrorCode::Server, "Der Server hat unerwartet geantwortet.")
        });
    }
    Err(refusal(response).await.0)
}

/// The error of a response with an error status, and the code of Zettel's own error body if it came
/// with one.
async fn refusal(response: Response) -> (AppError, Option<String>) {
    let status = response.status();
    let retry_after = response
        .headers()
        .get(RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse().ok());
    let detail = body(response)
        .await
        .ok()
        .and_then(|bytes| serde_json::from_slice::<ErrorBody>(&bytes).ok())
        .map(|body| body.error);
    let code = detail.as_ref().map(|detail| detail.code.clone());
    (server_error(status, detail, retry_after), code)
}

/// The body, at most MAX_RESPONSE_BYTES.
async fn body(mut response: Response) -> Result<Vec<u8>, AppError> {
    let too_large = || AppError::new(ErrorCode::Server, "Die Antwort des Servers ist zu groß.");
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(request_error)? {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn server_error(
    status: StatusCode,
    detail: Option<ErrorDetail>,
    retry_after: Option<u64>,
) -> AppError {
    let code = detail.as_ref().map(|d| d.code.as_str());
    let (kind, message) = match (status, code) {
        (StatusCode::UNAUTHORIZED, Some("PAIRING_FAILED")) => {
            (ErrorCode::PairingFailed, "Der Code ist ungültig, abgelaufen oder schon verwendet. Bitte am Server einen neuen erzeugen.".to_owned())
        }
        (StatusCode::UNAUTHORIZED, Some("DEVICE_LOCKED")) => {
            (ErrorCode::DeviceLocked, "Dieses Telefon ist am Server gesperrt. Entsperren lässt es sich in der Geräteverwaltung.".to_owned())
        }
        (StatusCode::UNAUTHORIZED, _) => {
            (ErrorCode::Unauthorized, "Der Server kennt dieses Telefon nicht mehr. Bitte neu koppeln.".to_owned())
        }
        (StatusCode::TOO_MANY_REQUESTS, _) => (ErrorCode::TooManyAttempts, too_many_attempts(retry_after)),
        (StatusCode::NOT_FOUND, Some(_)) => (ErrorCode::NotFound, detail.map(|d| d.message).unwrap_or_default()),
        // Another upload of the same receipt is still running: try again later, not a refusal.
        (StatusCode::CONFLICT, Some("IN_PROGRESS")) => (ErrorCode::Server, detail.map(|d| d.message).unwrap_or_default()),
        (
            StatusCode::BAD_REQUEST
            | StatusCode::CONFLICT
            | StatusCode::PAYLOAD_TOO_LARGE
            | StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Some(_),
        ) => (ErrorCode::Rejected, detail.map(|d| d.message).unwrap_or_default()),
        (_, _) => (
            ErrorCode::Server,
            detail.map_or_else(|| format!("Der Server hat mit Fehler {} geantwortet.", status.as_u16()), |d| d.message),
        ),
    };
    AppError::new(kind, message)
}

fn too_many_attempts(retry_after: Option<u64>) -> String {
    match retry_after {
        Some(seconds) => match seconds.div_ceil(60) {
            0 | 1 => "Zu viele Fehlversuche. In einer Minute erneut versuchen.".to_owned(),
            minutes => format!("Zu viele Fehlversuche. In {minutes} Minuten erneut versuchen."),
        },
        None => "Zu viele Fehlversuche. Später erneut versuchen.".to_owned(),
    }
}

fn request_error(error: reqwest::Error) -> AppError {
    match tls_error(&error) {
        Some(rustls::Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure)) => AppError::new(
            ErrorCode::FingerprintMismatch,
            "Das Zertifikat des Servers passt nicht zum Fingerabdruck. Ist das die richtige Adresse? Hat der Server ein neues Zertifikat, bitte neu koppeln.",
        ),
        Some(rustls::Error::InvalidCertificate(_)) => AppError::new(
            ErrorCode::Certificate,
            "Das Zertifikat des Servers ist nicht vertrauenswürdig. Ohne Reverse-Proxy braucht die Kopplung den Fingerabdruck.",
        ),
        _ if error.is_timeout() => AppError::new(ErrorCode::Unreachable, "Der Server antwortet nicht."),
        _ => AppError::new(ErrorCode::Unreachable, "Der Server ist nicht erreichbar. Sind Telefon und Server im selben Netz?"),
    }
}

/// The TLS error behind a failed request. An `io::Error` hides the error it wraps from `source()`,
/// so the walk looks inside it explicitly.
fn tls_error<'a>(error: &'a (dyn StdError + 'static)) -> Option<&'a rustls::Error> {
    let mut current = Some(error);
    while let Some(error) = current {
        if let Some(tls) = error.downcast_ref::<rustls::Error>() {
            return Some(tls);
        }
        current = match error
            .downcast_ref::<std::io::Error>()
            .and_then(std::io::Error::get_ref)
        {
            Some(inner) => Some(inner),
            None => error.source(),
        };
    }
    None
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::thread;

    use rustls::pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};
    use rustls::{ServerConfig, ServerConnection, StreamOwned};

    use super::*;

    /// A one-request HTTPS server with a fresh self-signed certificate; answers `body` with `status`.
    fn serve_once(status: &'static str, body: &str) -> (Url, String) {
        serve_reply(status, "", body.to_owned())
    }

    /// Like serve_once, with extra header lines (each ending in `\r\n`).
    fn serve_reply(status: &'static str, headers: &'static str, body: String) -> (Url, String) {
        let certified = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
        let cert = certified.cert.der().clone();
        let fingerprint = hex::encode(Sha256::digest(cert.as_ref()));
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(
            certified.signing_key.serialize_der(),
        ));
        let config = ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::aws_lc_rs::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![cert], key)
        .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            let (socket, _) = listener.accept().unwrap();
            let connection = ServerConnection::new(Arc::new(config)).unwrap();
            let mut stream = StreamOwned::new(connection, socket);
            let mut reader = BufReader::new(&mut stream);
            let mut line = String::new();
            // A rejected handshake ends here; the client reports why.
            while reader.read_line(&mut line).is_ok_and(|n| n > 0) && line != "\r\n" {
                line.clear();
            }
            let reply = format!(
                "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\n{headers}connection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(reply.as_bytes());
            let _ = stream.flush();
        });
        (
            Url::parse(&format!("https://127.0.0.1:{port}")).unwrap(),
            fingerprint,
        )
    }

    #[tokio::test]
    async fn the_pinned_certificate_is_trusted() {
        let (url, fingerprint) = serve_once("200 OK", r#"{"apiVersions":[1]}"#);
        let meta = Server::new(&url, Some(&fingerprint))
            .unwrap()
            .meta(None)
            .await
            .unwrap();
        assert_eq!(meta.api_versions, vec![1]);
    }

    #[tokio::test]
    async fn a_wrong_fingerprint_gets_no_connection() {
        let (url, _) = serve_once("200 OK", r#"{"apiVersions":[1]}"#);
        let other = "0".repeat(64);
        let error = Server::new(&url, Some(&other))
            .unwrap()
            .meta(None)
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::FingerprintMismatch);
    }

    #[tokio::test]
    async fn without_a_fingerprint_a_self_signed_certificate_is_refused() {
        let (url, _) = serve_once("200 OK", r#"{"apiVersions":[1]}"#);
        let error = Server::new(&url, None)
            .unwrap()
            .meta(None)
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Certificate);
    }

    #[tokio::test]
    async fn a_server_error_reaches_the_app_with_its_code() {
        let (url, fingerprint) = serve_once(
            "401 Unauthorized",
            r#"{"error":{"code":"PAIRING_FAILED","message":"Der Code ist ungültig."}}"#,
        );
        let error = Server::new(&url, Some(&fingerprint))
            .unwrap()
            .pair("ABCD2345", "Telefon", "android")
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::PairingFailed);
    }

    #[tokio::test]
    async fn a_redirect_is_not_followed() {
        let (url, fingerprint) = serve_reply(
            "307 Temporary Redirect",
            "location: http://127.0.0.1:9/api/v1/pair\r\n",
            String::new(),
        );
        let error = Server::new(&url, Some(&fingerprint))
            .unwrap()
            .pair("ABCD2345", "Telefon", "android")
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Server);
        assert!(error.message.contains("307"), "{}", error.message);
    }

    #[tokio::test]
    async fn a_reply_over_the_limit_is_not_read() {
        let (url, fingerprint) = serve_reply("200 OK", "", "x".repeat(MAX_RESPONSE_BYTES + 1));
        let error = Server::new(&url, Some(&fingerprint))
            .unwrap()
            .meta(None)
            .await
            .unwrap_err();
        assert_eq!(error.message, "Die Antwort des Servers ist zu groß.");
    }

    #[tokio::test]
    async fn nobody_listening_is_unreachable() {
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let url = Url::parse(&format!("https://127.0.0.1:{port}")).unwrap();
        let error = Server::new(&url, None)
            .unwrap()
            .meta(None)
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Unreachable);
    }

    #[tokio::test]
    async fn an_operation_tells_whether_it_may_have_arrived() {
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let url = Url::parse(&format!("https://127.0.0.1:{port}")).unwrap();
        let unconnected = Server::new(&url, None)
            .unwrap()
            .post_op(&serde_json::json!({}), "token")
            .await
            .unwrap_err();
        assert!(!unconnected.may_have_arrived);

        let refused_body = r#"{"error":{"code":"REJECTED","message":"Projekt archiviert"}}"#;
        let (url, fingerprint) = serve_reply(
            "409 Conflict",
            "content-type: application/json\r\n",
            refused_body.into(),
        );
        let refused = Server::new(&url, Some(&fingerprint))
            .unwrap()
            .post_op(&serde_json::json!({}), "token")
            .await
            .unwrap_err();
        assert_eq!(refused.error.code, ErrorCode::Rejected);
        assert!(!refused.may_have_arrived);

        let (url, fingerprint) = serve_reply("200 OK", "", "kein JSON".into());
        let unreadable = Server::new(&url, Some(&fingerprint))
            .unwrap()
            .post_op(&serde_json::json!({}), "token")
            .await
            .unwrap_err();
        assert!(unreadable.may_have_arrived);

        let (url, fingerprint) = serve_reply("502 Bad Gateway", "", "<html>nginx</html>".into());
        let from_a_proxy = Server::new(&url, Some(&fingerprint))
            .unwrap()
            .post_op(&serde_json::json!({}), "token")
            .await
            .unwrap_err();
        assert!(from_a_proxy.may_have_arrived);
    }

    fn detail(code: &str, message: &str) -> Option<ErrorDetail> {
        Some(ErrorDetail {
            code: code.to_owned(),
            message: message.to_owned(),
        })
    }

    #[test]
    fn server_errors_map_to_codes() {
        let cases = [
            (
                StatusCode::UNAUTHORIZED,
                detail("DEVICE_LOCKED", "x"),
                ErrorCode::DeviceLocked,
            ),
            (
                StatusCode::UNAUTHORIZED,
                detail("UNAUTHORIZED", "x"),
                ErrorCode::Unauthorized,
            ),
            (StatusCode::UNAUTHORIZED, None, ErrorCode::Unauthorized),
            (
                StatusCode::TOO_MANY_REQUESTS,
                detail("TOO_MANY_ATTEMPTS", "x"),
                ErrorCode::TooManyAttempts,
            ),
            (
                StatusCode::SERVICE_UNAVAILABLE,
                detail("BUSY", "Der Server ist beschäftigt."),
                ErrorCode::Server,
            ),
            (
                StatusCode::NOT_FOUND,
                detail("CUSTOMER_NOT_FOUND", "Diesen Kunden gibt es nicht."),
                ErrorCode::NotFound,
            ),
            // A 404 without the API's error body is a wrong address, not a missing record.
            (StatusCode::NOT_FOUND, None, ErrorCode::Server),
            (
                StatusCode::CONFLICT,
                detail("REJECTED", "Das Projekt ist archiviert."),
                ErrorCode::Rejected,
            ),
            (
                StatusCode::BAD_REQUEST,
                detail("BAD_REQUEST", "date muss ein Kalendertag sein."),
                ErrorCode::Rejected,
            ),
            (
                StatusCode::CONFLICT,
                detail("IN_PROGRESS", "Wird gerade hochgeladen."),
                ErrorCode::Server,
            ),
            (StatusCode::CONFLICT, None, ErrorCode::Server),
        ];
        for (status, detail, expected) in cases {
            assert_eq!(
                server_error(status, detail, None).code,
                expected,
                "{status}"
            );
        }
        assert_eq!(
            server_error(
                StatusCode::SERVICE_UNAVAILABLE,
                detail("BUSY", "Beschäftigt."),
                None
            )
            .message,
            "Beschäftigt."
        );
        assert_eq!(
            server_error(StatusCode::BAD_GATEWAY, None, None).message,
            "Der Server hat mit Fehler 502 geantwortet."
        );
    }

    #[test]
    fn the_wait_is_shown_in_whole_minutes() {
        assert_eq!(
            too_many_attempts(Some(30)),
            "Zu viele Fehlversuche. In einer Minute erneut versuchen."
        );
        assert_eq!(
            too_many_attempts(Some(600)),
            "Zu viele Fehlversuche. In 10 Minuten erneut versuchen."
        );
    }

    #[test]
    fn the_api_version_hint_names_the_side_to_update() {
        let meta = |versions: Vec<u32>| Meta {
            api_versions: versions,
            name: None,
            version: None,
        };
        assert!(check_api_version(&meta(vec![1, 2])).is_ok());
        assert!(check_api_version(&meta(vec![2]))
            .unwrap_err()
            .message
            .contains("App aktualisieren"));
        assert!(check_api_version(&meta(vec![0]))
            .unwrap_err()
            .message
            .contains("Server aktualisieren"));
    }
}
