//! The Jahresarchiv of a tax year: reports and Belege in one ZIP with a SHA-256
//! checksum per file, so a Betriebsprüfung years later can see that nothing changed.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::AppHandle;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

use crate::tenants::active_documents_root_for;

const CHECKSUM_FILE: &str = "Pruefsummen.sha256";
const MISSING_FILE: &str = "Fehlende-Dateien.txt";
const PARTIAL_SUFFIX: &str = ".partial";

/// A file the archive generates, such as a report as CSV.
#[derive(Deserialize)]
pub struct ArchiveText {
    name: String,
    content: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ArchiveSummary {
    written: usize,
    /// Stored paths that were missing or outside the documents root.
    missing: Vec<String>,
}

/// Writes the archive to `target`. `files` are stored paths of Belege and
/// protocols, absolute or relative to the documents root; only files below that
/// root are taken, under their path relative to it.
#[tauri::command]
pub async fn write_year_archive(
    app: AppHandle,
    target: String,
    texts: Vec<ArchiveText>,
    files: Vec<String>,
) -> Result<ArchiveSummary, String> {
    let documents_root = active_documents_root_for(&app)?;
    write_archive(Path::new(&target), &documents_root, &texts, &files)
}

fn write_archive(
    target: &Path,
    documents_root: &Path,
    texts: &[ArchiveText],
    files: &[String],
) -> Result<ArchiveSummary, String> {
    let partial = PathBuf::from(format!("{}{PARTIAL_SUFFIX}", target.display()));
    let result = write_entries(&partial, documents_root, texts, files);
    match result {
        Ok(summary) => {
            fs::rename(&partial, target).map_err(|e| e.to_string())?;
            Ok(summary)
        }
        Err(e) => {
            let _ = fs::remove_file(&partial);
            Err(e)
        }
    }
}

fn write_entries(
    partial: &Path,
    documents_root: &Path,
    texts: &[ArchiveText],
    files: &[String],
) -> Result<ArchiveSummary, String> {
    let mut zip = ZipWriter::new(File::create(partial).map_err(|e| e.to_string())?);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut checksums = String::new();
    let mut add = |zip: &mut ZipWriter<File>, name: &str, bytes: &[u8]| -> Result<(), String> {
        zip.start_file(name, options).map_err(|e| e.to_string())?;
        zip.write_all(bytes).map_err(|e| e.to_string())?;
        checksums.push_str(&format!("{:x}  {name}\n", Sha256::digest(bytes)));
        Ok(())
    };

    for text in texts {
        add(&mut zip, &entry_name(&text.name)?, text.content.as_bytes())?;
    }
    let root = documents_root.canonicalize().map_err(|e| e.to_string())?;
    let mut missing = Vec::new();
    let mut written = texts.len();
    for stored in files {
        match read_below_root(&root, stored) {
            Some((name, bytes)) => {
                add(&mut zip, &name, &bytes)?;
                written += 1;
            }
            None => missing.push(stored.clone()),
        }
    }
    if !missing.is_empty() {
        add(&mut zip, MISSING_FILE, missing.join("\r\n").as_bytes())?;
    }
    zip.start_file(CHECKSUM_FILE, options)
        .map_err(|e| e.to_string())?;
    zip.write_all(checksums.as_bytes())
        .map_err(|e| e.to_string())?;
    zip.finish().map_err(|e| e.to_string())?;
    Ok(ArchiveSummary { written, missing })
}

/// A generated entry's name: relative, with forward slashes and no `..`.
fn entry_name(name: &str) -> Result<String, String> {
    let path = Path::new(name);
    let normal = path.components().all(|c| matches!(c, Component::Normal(_)));
    if name.is_empty() || !normal {
        return Err(format!("Ungültiger Name im Archiv: {name}"));
    }
    Ok(name.replace('\\', "/"))
}

/// The file's name relative to the root and its bytes; None when it is
/// missing or lies outside the root (a stored path is data, not a permission).
fn read_below_root(root: &Path, stored: &str) -> Option<(String, Vec<u8>)> {
    let path = Path::new(stored);
    let joined = if path.is_absolute() {
        path.to_path_buf()
    } else {
        root.join(path)
    };
    let resolved = joined.canonicalize().ok()?;
    let relative = resolved.strip_prefix(root).ok()?;
    let name = relative.to_string_lossy().replace('\\', "/");
    let mut bytes = Vec::new();
    File::open(&resolved)
        .and_then(|mut f| f.read_to_end(&mut bytes))
        .ok()?;
    Some((name, bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use zip::ZipArchive;

    fn text(name: &str, content: &str) -> ArchiveText {
        ArchiveText {
            name: name.to_string(),
            content: content.to_string(),
        }
    }

    fn entries(zip_path: &Path) -> Vec<(String, String)> {
        let mut archive = ZipArchive::new(File::open(zip_path).unwrap()).unwrap();
        (0..archive.len())
            .map(|i| {
                let mut entry = archive.by_index(i).unwrap();
                let mut content = String::new();
                entry.read_to_string(&mut content).unwrap();
                (entry.name().unwrap().to_string(), content)
            })
            .collect()
    }

    #[test]
    fn packs_texts_and_belege_below_the_root_with_checksums() {
        let dir = TempDir::new("year-archive");
        let root = dir.path().join("Zettel");
        fs::create_dir_all(root.join("Rechnungen/2025")).unwrap();
        fs::create_dir_all(root.join("Steuer/EUER/2025")).unwrap();
        let invoice = root.join("Rechnungen/2025/RE-2025-0001.pdf");
        fs::write(&invoice, b"%PDF-1").unwrap();
        fs::write(root.join("Steuer/EUER/2025/protokoll.pdf"), b"%PDF-2").unwrap();
        let target = dir.path().join("archiv.zip");

        let summary = write_archive(
            &target,
            &root,
            &[text("Anlage-EUER_2025.csv", "abc")],
            &[
                invoice.to_string_lossy().into_owned(),
                "Steuer/EUER/2025/protokoll.pdf".to_string(),
            ],
        )
        .unwrap();

        assert_eq!(
            summary,
            ArchiveSummary {
                written: 3,
                missing: vec![]
            }
        );
        let entries = entries(&target);
        let names: Vec<&str> = entries.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(
            names,
            [
                "Anlage-EUER_2025.csv",
                "Rechnungen/2025/RE-2025-0001.pdf",
                "Steuer/EUER/2025/protokoll.pdf",
                CHECKSUM_FILE
            ]
        );
        assert_eq!(
            entries[3].1.lines().next().unwrap(),
            // sha256("abc")
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  Anlage-EUER_2025.csv"
        );
        assert!(!dir.path().join("archiv.zip.partial").exists());
    }

    #[test]
    fn lists_missing_files_and_files_outside_the_root_instead_of_packing_them() {
        let dir = TempDir::new("year-archive-missing");
        let root = dir.path().join("Zettel");
        fs::create_dir_all(&root).unwrap();
        let outside = dir.path().join("geheim.txt");
        fs::write(&outside, b"nope").unwrap();
        let target = dir.path().join("archiv.zip");
        let escaping = "../geheim.txt".to_string();
        let gone = root.join("fehlt.pdf").to_string_lossy().into_owned();

        let summary = write_archive(
            &target,
            &root,
            &[],
            &[
                outside.to_string_lossy().into_owned(),
                escaping.clone(),
                gone.clone(),
            ],
        )
        .unwrap();

        assert_eq!(summary.written, 0);
        assert_eq!(summary.missing.len(), 3);
        let names: Vec<String> = entries(&target).into_iter().map(|(n, _)| n).collect();
        assert_eq!(names, [MISSING_FILE, CHECKSUM_FILE]);
    }

    #[test]
    fn rejects_a_generated_name_that_leaves_the_archive() {
        let dir = TempDir::new("year-archive-name");
        let target = dir.path().join("archiv.zip");

        let err = write_archive(&target, dir.path(), &[text("../x.csv", "")], &[]).unwrap_err();

        assert!(err.contains("Ungültiger Name"), "{err}");
        assert!(!target.exists());
        assert!(!dir.path().join("archiv.zip.partial").exists());
    }
}
