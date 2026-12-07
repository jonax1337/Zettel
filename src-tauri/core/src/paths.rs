//! App-data, app-config and documents locations of the desktop app, resolved
//! without Tauri (backup applies a staged restore before the Tauri builder
//! runs, and the SQL plugin's registry is built before it too).

use std::path::PathBuf;

/// Must match `tauri.conf.json:identifier`.
pub const APP_IDENTIFIER: &str = "digital.laux.zettel";

pub const DOCUMENTS_SUBDIR: &str = "Zettel";
const FALLBACK_DOCUMENTS_DIR: &str = "Documents";

/// The desktop app's data dir, as Tauri's `app_data_dir` resolves it.
pub fn app_data_dir_static() -> Option<PathBuf> {
    app_data_dir_of(APP_IDENTIFIER)
}

/// The data dir Tauri's `app_data_dir` resolves for an app with `identifier`.
pub fn app_data_dir_of(identifier: &str) -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join(identifier))
}

/// The desktop app's config dir, as Tauri's `app_config_dir` resolves it.
pub fn app_config_dir_static() -> Option<PathBuf> {
    app_config_dir_of(APP_IDENTIFIER)
}

/// The config dir Tauri's `app_config_dir` resolves for an app with `identifier`.
pub fn app_config_dir_of(identifier: &str) -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join(identifier))
}

/// The user's documents folder. On Windows this is the Known Folder, which
/// follows a OneDrive redirection that `~/Documents` would miss. Linux
/// without XDG user dirs has none, so `~/Documents` stands in.
pub fn documents_dir() -> Option<PathBuf> {
    dirs::document_dir().or_else(|| dirs::home_dir().map(|home| home.join(FALLBACK_DOCUMENTS_DIR)))
}

/// Strip the Windows verbatim prefix (`\\?\`) from a path. `resource_dir()`
/// and `canonicalize` return verbatim paths, which the JVM rejects when they
/// appear as a `-jar` argument. No-op on non-Windows and on already-simple paths.
pub fn simplify(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{}", rest));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest.to_string());
        }
    }
    p
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[test]
    fn simplify_strips_verbatim_prefix() {
        use super::simplify;
        use std::path::PathBuf;
        assert_eq!(
            simplify(PathBuf::from(
                r"\\?\C:\Users\x\zettel\kosit-validator\validator.jar"
            )),
            PathBuf::from(r"C:\Users\x\zettel\kosit-validator\validator.jar")
        );
        // Already-simple paths pass through unchanged.
        assert_eq!(
            simplify(PathBuf::from(r"C:\Users\x\validator.jar")),
            PathBuf::from(r"C:\Users\x\validator.jar")
        );
    }
}
