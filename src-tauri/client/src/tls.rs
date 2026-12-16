//! TLS of the apps. With the pairing's fingerprint a connection trusts exactly that certificate; without one (a server behind a
//! reverse proxy) the certificate is checked against the public root certificates.

use std::error::Error as StdError;
use std::sync::Arc;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{verify_tls12_signature, verify_tls13_signature, CryptoProvider};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{
    CertificateError, ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme,
};
use sha2::{Digest, Sha256};

/// Why a connection refused the server's certificate.
#[derive(Debug, PartialEq, Eq)]
pub enum CertificateProblem {
    /// Not the certificate the pairing's fingerprint names.
    NotPinned,
    /// No fingerprint, and no public root vouches for it.
    Untrusted,
}

/// The client configuration for a server paired with `fingerprint`, or for one with a public
/// certificate when there is none.
pub fn client_config(
    fingerprint: Option<&str>,
    provider: Arc<CryptoProvider>,
) -> Result<ClientConfig, rustls::Error> {
    let builder = ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()?;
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

/// A certificate's fingerprint as a pairing carries it: SHA-256 over the DER, lowercase hex.
pub fn fingerprint(certificate: &[u8]) -> String {
    hex::encode(Sha256::digest(certificate))
}

/// The certificate problem behind a failed connection or request, if that is why it failed.
pub fn certificate_problem(error: &(dyn StdError + 'static)) -> Option<CertificateProblem> {
    match tls_error(error)? {
        rustls::Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure) => {
            Some(CertificateProblem::NotPinned)
        }
        rustls::Error::InvalidCertificate(_) => Some(CertificateProblem::Untrusted),
        _ => None,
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

/// Trusts exactly the certificate whose fingerprint the pairing carries. Name and validity period are
/// not checked: the server's certificate is self-signed and the pin says more than either. The
/// handshake signature still proves the server holds the certificate's key.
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
        if fingerprint(end_entity.as_ref()) == self.fingerprint {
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

#[cfg(test)]
mod tests {
    use std::io::{self, Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::thread;

    use rustls::pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};
    use rustls::server::{ClientHello, ResolvesServerCert};
    use rustls::sign::CertifiedKey;
    use rustls::{
        ClientConnection, ServerConfig, ServerConnection, StreamOwned, SupportedProtocolVersion,
    };

    use super::*;

    fn provider() -> Arc<CryptoProvider> {
        Arc::new(rustls::crypto::aws_lc_rs::default_provider())
    }

    /// Hands out one certificate with whatever key it was given.
    #[derive(Debug)]
    struct Fixed(Arc<CertifiedKey>);

    impl ResolvesServerCert for Fixed {
        fn resolve(&self, _: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
            Some(self.0.clone())
        }
    }

    /// Accepts one connection on `listener` and runs the handshake; a rejected one ends here.
    fn accept_once(listener: TcpListener, config: ServerConfig) {
        thread::spawn(move || {
            let (socket, _) = listener.accept().unwrap();
            let connection = ServerConnection::new(Arc::new(config)).unwrap();
            let _ = StreamOwned::new(connection, socket).read(&mut [0; 1]);
        });
    }

    /// A server that shows `certificate` but signs the handshake with another key, as anyone could
    /// who copied the (public) certificate; its port.
    fn serve_without_the_key(
        certificate: CertificateDer<'static>,
        version: &'static SupportedProtocolVersion,
    ) -> u16 {
        let other = rcgen::KeyPair::generate().unwrap();
        let other = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(other.serialize_der()));
        let key = provider().key_provider.load_private_key(other).unwrap();
        let config = ServerConfig::builder_with_provider(provider())
            .with_protocol_versions(&[version])
            .unwrap()
            .with_no_client_auth()
            .with_cert_resolver(Arc::new(Fixed(Arc::new(CertifiedKey::new(
                vec![certificate],
                key,
            )))));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        accept_once(listener, config);
        port
    }

    /// A TLS server with a fresh self-signed certificate that takes one connection; its port and the
    /// certificate's fingerprint.
    fn serve_once() -> (u16, String) {
        let certified = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
        let cert = certified.cert.der().clone();
        let pin = fingerprint(cert.as_ref());
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(
            certified.signing_key.serialize_der(),
        ));
        let config = ServerConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![cert], key)
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        accept_once(listener, config);
        (port, pin)
    }

    /// Connects with `fingerprint` and writes a byte, which completes the handshake.
    fn connect(port: u16, fingerprint: Option<&str>) -> io::Result<()> {
        let config = client_config(fingerprint, provider()).unwrap();
        let name = ServerName::try_from("localhost").unwrap();
        let connection = ClientConnection::new(Arc::new(config), name).unwrap();
        let socket = TcpStream::connect(("127.0.0.1", port))?;
        let mut stream = StreamOwned::new(connection, socket);
        stream.write_all(b"x")?;
        stream.flush()
    }

    #[test]
    fn the_pinned_certificate_is_trusted() {
        let (port, pin) = serve_once();
        connect(port, Some(&pin)).unwrap();
    }

    #[test]
    fn another_certificate_is_not_pinned() {
        let (port, _) = serve_once();
        let error = connect(port, Some(&"0".repeat(64))).unwrap_err();
        assert_eq!(
            certificate_problem(&error),
            Some(CertificateProblem::NotPinned)
        );
    }

    #[test]
    fn the_pinned_certificate_without_its_key_is_refused() {
        let certified = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()]).unwrap();
        let certificate = certified.cert.der().clone();
        let pin = fingerprint(certificate.as_ref());
        for version in [&rustls::version::TLS12, &rustls::version::TLS13] {
            let port = serve_without_the_key(certificate.clone(), version);
            let error = connect(port, Some(&pin)).unwrap_err();
            assert_eq!(
                certificate_problem(&error),
                Some(CertificateProblem::Untrusted),
                "{version:?}: {error}"
            );
        }
    }

    #[test]
    fn without_a_fingerprint_a_self_signed_certificate_is_untrusted() {
        let (port, _) = serve_once();
        let error = connect(port, None).unwrap_err();
        assert_eq!(
            certificate_problem(&error),
            Some(CertificateProblem::Untrusted)
        );
    }

    #[test]
    fn a_refused_connection_is_no_certificate_problem() {
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let error = connect(port, None).unwrap_err();
        assert_eq!(certificate_problem(&error), None);
    }

    #[test]
    fn a_fingerprint_is_lowercase_hex_of_sha256() {
        assert_eq!(
            fingerprint(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }
}
