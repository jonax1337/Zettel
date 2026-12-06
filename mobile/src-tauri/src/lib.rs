//! Spike S5: does Tauri Mobile carry the phone app? Pinned TLS to the server, a photo upload,
//! data that survives a restart and a token in the system keystore. Not for merging.
use std::sync::Arc;
use std::time::Duration;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::ipc::{InvokeBody, Request};
use tauri::plugin::TauriPlugin;
use tauri::{Manager, Runtime};

/// Trusts exactly the certificate whose SHA-256 over the DER is the fingerprint from the QR code.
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
        let actual = hex::encode(Sha256::digest(end_entity.as_ref()));
        if actual == self.fingerprint {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::General(format!("Fingerabdruck passt nicht: {actual}")))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

fn pinned_client(fingerprint: &str) -> Result<reqwest::Client, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let verifier = PinnedCertificate { fingerprint: fingerprint.to_lowercase(), provider: provider.clone() };
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(verifier))
        .with_no_client_auth();
    reqwest::Client::builder()
        .use_preconfigured_tls(config)
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct Reply {
    status: u16,
    body: String,
}

async fn send(builder: reqwest::RequestBuilder) -> Result<Reply, String> {
    let res = builder.send().await.map_err(|e| format!("{e:?}"))?;
    let status = res.status().as_u16();
    let body = res.text().await.map_err(|e| e.to_string())?;
    Ok(Reply { status, body })
}

#[tauri::command]
async fn request(
    method: String,
    url: String,
    fingerprint: String,
    token: Option<String>,
    json: Option<serde_json::Value>,
) -> Result<Reply, String> {
    let client = pinned_client(&fingerprint)?;
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let mut builder = client.request(method, &url);
    if let Some(token) = token {
        builder = builder.bearer_auth(token);
    }
    if let Some(json) = json {
        builder = builder.json(&json);
    }
    send(builder).await
}

/// The photo arrives as the raw IPC body; url, fingerprint and token as headers.
#[tauri::command]
async fn upload(request: Request<'_>) -> Result<Reply, String> {
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
            .ok_or(format!("Kopf {name} fehlt"))
    };
    let (url, fingerprint, token) = (header("x-url")?, header("x-fingerprint")?, header("x-token")?);
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Rumpf ist kein Binärinhalt".into());
    };
    let client = pinned_client(&fingerprint)?;
    send(client.post(url).bearer_auth(token).body(bytes.clone())).await
}

/// Uploads a photo the capture plugin put into the app's cache; nothing outside it.
#[tauri::command]
async fn upload_file(
    app: tauri::AppHandle,
    path: String,
    url: String,
    fingerprint: String,
    token: String,
) -> Result<Reply, String> {
    let captures = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("captures");
    let file = std::fs::canonicalize(&path).map_err(|e| e.to_string())?;
    if !file.starts_with(std::fs::canonicalize(&captures).map_err(|e| e.to_string())?) {
        return Err("Datei liegt nicht im Aufnahmeordner der App".into());
    }
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    let client = pinned_client(&fingerprint)?;
    send(client.post(url).bearer_auth(token).body(bytes)).await
}

#[tauri::command]
fn save_note(app: tauri::AppHandle, text: String) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("note.txt");
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[tauri::command]
fn load_note(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = app.path().app_data_dir().map_err(|e| e.to_string())?.join("note.txt");
    Ok(std::fs::read_to_string(path).ok())
}

/// Keystore-backed storage: Kotlin plugin `SecureStorePlugin` on Android.
fn secure_store<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("securestore")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("digital.laux.zettel.mobile", "SecureStorePlugin")?;
            Ok(())
        })
        .build()
}

fn capture<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("capture")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("digital.laux.zettel.mobile", "CapturePlugin")?;
            Ok(())
        })
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(secure_store())
        .plugin(capture())
        .invoke_handler(tauri::generate_handler![request, upload, upload_file, save_note, load_note])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
