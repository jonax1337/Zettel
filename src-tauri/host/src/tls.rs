//! The server's own TLS certificate: self-signed, ECDSA P-256, valid as long as rcgen allows
//! (the apps pin its fingerprint instead of checking dates or names).

use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;

use rcgen::{CertificateParams, DistinguishedName, DnType, KeyPair};

pub const CERT_FILE: &str = "cert.pem";
pub const KEY_FILE: &str = "key.pem";

/// Writes `cert.pem` and `key.pem` into `dir` (created if missing). Never replaces an existing
/// file: every paired device trusts exactly this certificate's fingerprint.
pub fn create_certificate(dir: &Path) -> Result<(), String> {
    let key = KeyPair::generate().map_err(|e| format!("key: {e}"))?;
    let mut params = CertificateParams::new(vec!["localhost".to_string()])
        .map_err(|e| format!("certificate: {e}"))?;
    let mut name = DistinguishedName::new();
    name.push(DnType::CommonName, "Zettel Server");
    params.distinguished_name = name;
    let cert = params
        .self_signed(&key)
        .map_err(|e| format!("certificate: {e}"))?;

    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    write_new(&dir.join(KEY_FILE), &key.serialize_pem(), true)?;
    write_new(&dir.join(CERT_FILE), &cert.pem(), false)
}

/// Creates `path` and fails if it exists; `private` makes it readable by the owner only (Unix).
fn write_new(path: &Path, content: &str, private: bool) -> Result<(), String> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(if private { 0o600 } else { 0o644 });
    }
    #[cfg(not(unix))]
    let _ = private;
    let mut file = options
        .open(path)
        .map_err(|e| format!("{}: {e}", path.display()))?;
    file.write_all(content.as_bytes())
        .map_err(|e| format!("{}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("zettel-host-tls-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn writes_a_self_signed_certificate_and_its_key() {
        let dir = temp_dir("new");
        create_certificate(&dir).unwrap();
        let cert = std::fs::read_to_string(dir.join(CERT_FILE)).unwrap();
        let key = std::fs::read_to_string(dir.join(KEY_FILE)).unwrap();
        #[cfg(unix)]
        let key_mode = {
            use std::os::unix::fs::PermissionsExt;
            std::fs::metadata(dir.join(KEY_FILE))
                .unwrap()
                .permissions()
                .mode()
                & 0o777
        };
        let _ = std::fs::remove_dir_all(&dir);

        assert!(cert.starts_with("-----BEGIN CERTIFICATE-----"));
        assert!(key.starts_with("-----BEGIN PRIVATE KEY-----"));
        #[cfg(unix)]
        assert_eq!(key_mode, 0o600);
    }

    #[test]
    fn never_replaces_an_existing_certificate() {
        let dir = temp_dir("existing");
        create_certificate(&dir).unwrap();
        let before = std::fs::read(dir.join(CERT_FILE)).unwrap();

        let again = create_certificate(&dir);
        let after = std::fs::read(dir.join(CERT_FILE)).unwrap();
        let _ = std::fs::remove_dir_all(&dir);

        assert!(again.is_err());
        assert_eq!(before, after);
    }
}
