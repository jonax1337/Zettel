//! Spike S3: host logic without Tauri. A `Context` with the directories replaces `AppHandle`.
pub mod inbox;
pub mod migrations;

use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct Context {
    /// `<Dokumente>/Zettel` (or a tenant's / the sandbox's root) on the desktop, `<daten>/documents` on the server.
    pub documents_root: PathBuf,
}
