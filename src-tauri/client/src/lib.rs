//! What the apps that talk to a Zettel Server share, the desktop app and the phone app: TLS that
//! trusts the pairing's certificate (`tls`), and the checks of a pairing's address, code and
//! fingerprint (`pairing`).

pub mod pairing;
pub mod tls;
