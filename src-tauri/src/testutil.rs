//! Shared helpers for unit tests that need real files.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

static NEXT_ID: AtomicU32 = AtomicU32::new(0);

/// Fresh, empty directory below the OS temp dir, removed on drop.
pub struct TempDir(PathBuf);

impl TempDir {
    pub fn new(label: &str) -> Self {
        Self(create_unused(&std::env::temp_dir(), label, &NEXT_ID))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

/// Creates `parent/zettel-test-<label>-<pid>-<id>` for the first id that is free. A process
/// with a reused PID finds the leftovers of an earlier run and must not open their files.
fn create_unused(parent: &Path, label: &str, ids: &AtomicU32) -> PathBuf {
    loop {
        let id = ids.fetch_add(1, Ordering::Relaxed);
        let path = parent.join(format!("zettel-test-{label}-{}-{id}", std::process::id()));
        match std::fs::create_dir(&path) {
            Ok(()) => return path,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => panic!("create temp dir {}: {e}", path.display()),
        }
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        if let Err(e) = std::fs::remove_dir_all(&self.0) {
            if e.kind() != ErrorKind::NotFound {
                eprintln!("could not remove temp dir {}: {e}", self.0.display());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_a_directory_left_behind_by_an_earlier_process() {
        let parent = TempDir::new("testutil-leftover");
        let ids = AtomicU32::new(0);
        let leftover = create_unused(parent.path(), "leftover", &ids);
        std::fs::write(leftover.join("zettel.db"), "stale").unwrap();
        ids.store(0, Ordering::Relaxed);

        let fresh = create_unused(parent.path(), "leftover", &ids);

        assert_ne!(fresh, leftover);
        assert_eq!(std::fs::read_dir(&fresh).unwrap().count(), 0);
        assert!(leftover.join("zettel.db").exists());
    }
}
