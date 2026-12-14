//! The Jahresarchiv of a tax year: reports and Belege in one ZIP with a SHA-256
//! checksum per file, so a Betriebsprüfung years later can see that nothing changed.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

use crate::paths::simplify;
use crate::Context;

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
pub fn write_year_archive(
    ctx: &Context,
    target: &str,
    texts: &[ArchiveText],
    files: &[String],
) -> Result<ArchiveSummary, String> {
    write_year_archive_leaving_out(ctx, target, texts, files, &[])
}

/// `write_year_archive`, with `unread`: stored paths the caller may not read, listed as missing
/// without being touched.
pub fn write_year_archive_leaving_out(
    ctx: &Context,
    target: &str,
    texts: &[ArchiveText],
    files: &[String],
    unread: &[String],
) -> Result<ArchiveSummary, String> {
    write_archive(
        Path::new(target),
        &ctx.documents_root()?,
        texts,
        files,
        unread,
    )
}

fn write_archive(
    target: &Path,
    documents_root: &Path,
    texts: &[ArchiveText],
    files: &[String],
    unread: &[String],
) -> Result<ArchiveSummary, String> {
    let partial = PathBuf::from(format!("{}{PARTIAL_SUFFIX}", target.display()));
    let result = write_entries(&partial, documents_root, texts, files, unread);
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
    unread: &[String],
) -> Result<ArchiveSummary, String> {
    let mut zip = ZipWriter::new(File::create(partial).map_err(|e| e.to_string())?);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut checksums = String::new();
    let mut add = |zip: &mut ZipWriter<File>, name: &str, bytes: &[u8]| -> Result<(), String> {
        zip.start_file(name, options).map_err(|e| e.to_string())?;
        zip.write_all(bytes).map_err(|e| e.to_string())?;
        checksums.push_str(&format!("{}  {name}\n", hex::encode(Sha256::digest(bytes))));
        Ok(())
    };

    for text in texts {
        add(&mut zip, &entry_name(&text.name)?, text.content.as_bytes())?;
    }
    // A documents root that does not exist yet holds no Belege; the generated files still go in.
    let root = documents_root.canonicalize().ok();
    let mut missing = unread.to_vec();
    let mut written = texts.len();
    // A Beleg stored as XML may also be the XRechnung next to a PDF; a ZIP holds each name once.
    let mut belege = HashSet::new();
    for stored in files {
        let found = root
            .as_deref()
            .and_then(|root| Some((root, below_root(root, Path::new(stored))?)));
        let Some((root, (name, path))) = found else {
            missing.push(stored.clone());
            continue;
        };
        let Ok(bytes) = fs::read(&path) else {
            missing.push(stored.clone());
            continue;
        };
        if belege.insert(name.clone()) {
            add(&mut zip, &name, &bytes)?;
            written += 1;
        }
        match xrechnung_next_to(root, &name, &path) {
            NextXml::Taken(xml_name, xml) => {
                if belege.insert(xml_name.clone()) {
                    add(&mut zip, &xml_name, &xml)?;
                    written += 1;
                }
            }
            NextXml::Outside(xml_path) => missing.push(xml_path.to_string_lossy().into_owned()),
            NextXml::None => {}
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
    // Checked as it is written to the ZIP: on Unix a backslash is no separator, so `a\..\b` would
    // pass as one name and still become `a/../b`.
    let entry = name.replace('\\', "/");
    let normal = Path::new(&entry)
        .components()
        .all(|c| matches!(c, Component::Normal(_)));
    if entry.is_empty() || !normal {
        return Err(format!("Ungültiger Name im Archiv: {name}"));
    }
    Ok(entry)
}

/// The file's name relative to the root and its resolved path; None when it is
/// missing or lies outside the root (a stored path is data, not a permission).
fn below_root(root: &Path, stored: &Path) -> Option<(String, PathBuf)> {
    let joined = if stored.is_absolute() {
        stored.to_path_buf()
    } else {
        root.join(stored)
    };
    let resolved = joined.canonicalize().ok()?;
    let name = resolved
        .strip_prefix(root)
        .ok()?
        .to_string_lossy()
        .replace('\\', "/");
    resolved.is_file().then_some((name, resolved))
}

/// What lies next to a PDF Beleg as its XRechnung.
#[derive(Debug, PartialEq)]
enum NextXml {
    /// No XML file there, or the PDF is none.
    None,
    /// The archive name of the XML and its content.
    Taken(String, Vec<u8>),
    /// An XML file that is there but lies outside the root (a link out of it): not read, but
    /// listed as missing, as the archive's contents note promises for every file it leaves out.
    Outside(PathBuf),
}

/// An XRechnung is the XML file next to its PDF; Zettel stores only the PDF's path. The XML is a
/// stored path in its own right: a link to a file outside the root is not followed.
fn xrechnung_next_to(root: &Path, name: &str, pdf: &Path) -> NextXml {
    let is_pdf = pdf
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"));
    if !is_pdf {
        return NextXml::None;
    }
    let xml = pdf.with_extension("xml");
    let Some((_, xml_path)) = below_root(root, &xml) else {
        return if xml.is_file() {
            NextXml::Outside(simplify(xml))
        } else {
            NextXml::None
        };
    };
    let Ok(bytes) = fs::read(xml_path) else {
        return NextXml::None;
    };
    let stem = &name[..name.len() - ".pdf".len()];
    NextXml::Taken(format!("{stem}.xml"), bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use std::io::Read;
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
            &[],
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
    fn an_xml_beleg_next_to_a_pdf_beleg_goes_in_once() {
        let dir = TempDir::new("year-archive-pair");
        let root = dir.path().join("Zettel");
        fs::create_dir_all(root.join("Eingangsrechnungen")).unwrap();
        let pdf = root.join("Eingangsrechnungen/rechnung.pdf");
        let xml = root.join("Eingangsrechnungen/rechnung.xml");
        fs::write(&pdf, b"%PDF").unwrap();
        fs::write(&xml, b"<Invoice/>").unwrap();
        let target = dir.path().join("archiv.zip");

        let summary = write_archive(
            &target,
            &root,
            &[],
            &[
                pdf.to_string_lossy().into_owned(),
                xml.to_string_lossy().into_owned(),
            ],
            &[],
        )
        .unwrap();

        assert_eq!(summary.written, 2);
        let names: Vec<String> = entries(&target).into_iter().map(|(n, _)| n).collect();
        assert_eq!(
            names,
            [
                "Eingangsrechnungen/rechnung.pdf",
                "Eingangsrechnungen/rechnung.xml",
                CHECKSUM_FILE
            ]
        );
    }

    #[test]
    fn a_path_left_out_by_the_caller_is_listed_as_missing_and_not_read() {
        let dir = TempDir::new("year-archive-unread");
        let root = dir.path().join("Zettel");
        fs::create_dir_all(&root).unwrap();
        let target = dir.path().join("archiv.zip");
        let unread = [r"\\attacker\x\a.pdf".to_owned()];

        let summary = write_archive(&target, &root, &[], &[], &unread).unwrap();

        assert_eq!(summary.missing, unread);
        assert_eq!(summary.written, 0);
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
            &[],
        )
        .unwrap();

        assert_eq!(summary.written, 0);
        assert_eq!(summary.missing.len(), 3);
        let names: Vec<String> = entries(&target).into_iter().map(|(n, _)| n).collect();
        assert_eq!(names, [MISSING_FILE, CHECKSUM_FILE]);
    }

    #[test]
    fn packs_the_xrechnung_next_to_its_pdf() {
        let dir = TempDir::new("year-archive-xrechnung");
        let root = dir.path().join("Zettel");
        fs::create_dir_all(root.join("Rechnungen")).unwrap();
        let pdf = root.join("Rechnungen/RE-2025-0002.pdf");
        fs::write(&pdf, b"%PDF").unwrap();
        fs::write(root.join("Rechnungen/RE-2025-0002.xml"), b"<Invoice/>").unwrap();
        let target = dir.path().join("archiv.zip");

        let summary = write_archive(
            &target,
            &root,
            &[],
            &[pdf.to_string_lossy().into_owned()],
            &[],
        )
        .unwrap();

        assert_eq!(summary.written, 2);
        let names: Vec<String> = entries(&target).into_iter().map(|(n, _)| n).collect();
        assert_eq!(
            names,
            [
                "Rechnungen/RE-2025-0002.pdf",
                "Rechnungen/RE-2025-0002.xml",
                CHECKSUM_FILE
            ]
        );
    }

    #[test]
    fn writes_the_generated_files_when_the_documents_root_does_not_exist_yet() {
        let dir = TempDir::new("year-archive-no-root");
        let target = dir.path().join("archiv.zip");

        let summary = write_archive(
            &target,
            &dir.path().join("fehlt"),
            &[text("Inhalt.txt", "x")],
            &["Steuer/EUER/2025/p.pdf".to_string()],
            &[],
        )
        .unwrap();

        assert_eq!(summary.written, 1);
        assert_eq!(summary.missing, ["Steuer/EUER/2025/p.pdf"]);
    }

    #[test]
    fn a_generated_name_is_checked_as_it_is_written_into_the_zip() {
        for leaving in [
            "a\\..\\b",
            "..\\x.csv",
            "\\x.csv",
            "a/..\\b",
            "../x.csv",
            "/x.csv",
            "",
        ] {
            assert!(entry_name(leaving).is_err(), "{leaving}");
        }
        assert_eq!(
            entry_name("UStVA\\2025\\a.csv").unwrap(),
            "UStVA/2025/a.csv"
        );
        assert_eq!(entry_name("UStVA/a.csv").unwrap(), "UStVA/a.csv");
    }

    #[test]
    fn rejects_a_generated_name_that_leaves_the_archive() {
        let dir = TempDir::new("year-archive-name");
        let target = dir.path().join("archiv.zip");

        let err =
            write_archive(&target, dir.path(), &[text("../x.csv", "")], &[], &[]).unwrap_err();

        assert!(err.contains("Ungültiger Name"), "{err}");
        assert!(!target.exists());
        assert!(!dir.path().join("archiv.zip.partial").exists());
    }

    fn context(root: &Path) -> Context {
        Context {
            data_dir: root.to_path_buf(),
            config_dir: root.to_path_buf(),
            cache_dir: root.join("cache"),
            snapshot_dir: root.to_path_buf(),
            resource_dir: None,
            database: root.join("zettel.db"),
            documents: crate::Documents::Fixed(root.join("documents")),
        }
    }

    #[test]
    fn a_relative_stored_path_is_read_from_the_documents_root_and_a_missing_one_is_listed_as_stored(
    ) {
        let dir = TempDir::new("year-archive-ctx");
        let root = dir.path().join("documents");
        fs::create_dir_all(root.join("Steuer/UStVA/2025")).unwrap();
        fs::write(root.join("Steuer/UStVA/2025/protokoll.pdf"), b"%PDF").unwrap();
        let target = dir.path().join("archiv.zip");

        let summary = write_year_archive(
            &context(dir.path()),
            target.to_str().unwrap(),
            &[text("Inhalt.txt", "x")],
            &[
                "Steuer/UStVA/2025/protokoll.pdf".to_string(),
                "Steuer/UStVA/2025/fehlt.pdf".to_string(),
            ],
        )
        .unwrap();

        assert_eq!(summary.written, 2);
        assert_eq!(summary.missing, ["Steuer/UStVA/2025/fehlt.pdf"]);
        let names: Vec<String> = entries(&target).into_iter().map(|(n, _)| n).collect();
        assert_eq!(
            names,
            [
                "Inhalt.txt",
                "Steuer/UStVA/2025/protokoll.pdf",
                MISSING_FILE,
                CHECKSUM_FILE
            ]
        );
    }

    /// A link needs a privilege on Windows that a developer machine may lack: the test says so
    /// and passes there; the CI runners have it.
    fn link_file(link: &Path, to: &Path) -> bool {
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(to, link);
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(to, link);
        if let Err(e) = &linked {
            eprintln!("SKIPPED, cannot create a link here: {e}");
        }
        linked.is_ok()
    }

    /// A folder link: a junction on Windows, which needs no privilege.
    fn link_dir(link: &Path, to: &Path) -> bool {
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(to, link);
        #[cfg(windows)]
        let linked = {
            // mklink wants backslashes in both paths.
            let backslashed = |p: &Path| p.to_string_lossy().replace('/', "\\");
            let output = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(backslashed(link))
                .arg(backslashed(to))
                .output();
            output.and_then(|o| {
                if o.status.success() {
                    Ok(())
                } else {
                    Err(std::io::Error::other(
                        String::from_utf8_lossy(&[o.stdout, o.stderr].concat()).into_owned(),
                    ))
                }
            })
        };
        if let Err(e) = &linked {
            eprintln!("SKIPPED, cannot create a folder link here: {e}");
        }
        linked.is_ok()
    }

    #[test]
    fn a_stored_path_through_a_linked_folder_that_leaves_the_root_is_listed_as_missing() {
        let dir = TempDir::new("year-archive-folder-link");
        let root = dir.path().join("Zettel");
        fs::create_dir_all(root.join("Eingangsrechnungen")).unwrap();
        let outside = dir.path().join("fremd");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("beleg.pdf"), b"%PDF-geheim").unwrap();
        if !link_dir(&root.join("Eingangsrechnungen/Abkuerzung"), &outside) {
            return;
        }
        let target = dir.path().join("archiv.zip");
        let stored = ["Eingangsrechnungen/Abkuerzung/beleg.pdf".to_string()];

        let summary = write_archive(&target, &root, &[], &stored, &[]).unwrap();

        assert_eq!(summary.written, 0);
        assert_eq!(summary.missing, stored);
        let names: Vec<String> = entries(&target).into_iter().map(|(n, _)| n).collect();
        assert_eq!(names, [MISSING_FILE, CHECKSUM_FILE]);
    }

    #[test]
    fn a_stored_path_that_is_a_link_out_of_the_root_is_listed_as_missing_and_not_read() {
        let dir = TempDir::new("year-archive-beleg-link");
        let root = dir.path().join("Zettel");
        fs::create_dir_all(root.join("Eingangsrechnungen")).unwrap();
        let secret = dir.path().join("geheim.pdf");
        fs::write(&secret, b"%PDF-geheim").unwrap();
        let link = root.join("Eingangsrechnungen/beleg.pdf");
        if !link_file(&link, &secret) {
            return;
        }
        let target = dir.path().join("archiv.zip");
        let stored = ["Eingangsrechnungen/beleg.pdf".to_string()];

        let summary = write_archive(&target, &root, &[], &stored, &[]).unwrap();

        assert_eq!(summary.written, 0);
        assert_eq!(summary.missing, stored);
        let names: Vec<String> = entries(&target).into_iter().map(|(n, _)| n).collect();
        assert_eq!(names, [MISSING_FILE, CHECKSUM_FILE]);
    }

    #[test]
    fn an_xrechnung_that_lies_outside_the_root_is_not_taken() {
        let dir = TempDir::new("year-archive-xml-outside");
        let root = dir.path().join("Zettel");
        fs::create_dir_all(&root).unwrap();
        let pdf = dir.path().join("RE-2025-0004.pdf");
        fs::write(&pdf, b"%PDF").unwrap();
        fs::write(dir.path().join("RE-2025-0004.xml"), b"<Invoice/>").unwrap();

        assert_eq!(
            xrechnung_next_to(&root, "RE-2025-0004.pdf", &pdf),
            NextXml::Outside(dir.path().join("RE-2025-0004.xml"))
        );
        assert_eq!(
            xrechnung_next_to(
                &root,
                "RE-2025-0005.pdf",
                &dir.path().join("RE-2025-0005.pdf")
            ),
            NextXml::None
        );
    }

    #[test]
    fn the_xrechnung_next_to_a_pdf_is_not_taken_through_a_link_that_leaves_the_root() {
        let dir = TempDir::new("year-archive-xml-link");
        let root = dir.path().join("Zettel");
        fs::create_dir_all(root.join("Rechnungen")).unwrap();
        let pdf = root.join("Rechnungen/RE-2025-0003.pdf");
        fs::write(&pdf, b"%PDF").unwrap();
        let secret = dir.path().join("geheim.xml");
        fs::write(&secret, b"<Secret/>").unwrap();
        if !link_file(&root.join("Rechnungen/RE-2025-0003.xml"), &secret) {
            return;
        }
        let target = dir.path().join("archiv.zip");

        let summary = write_archive(
            &target,
            &root,
            &[],
            &[pdf.to_string_lossy().into_owned()],
            &[],
        )
        .unwrap();

        assert_eq!(summary.written, 1);
        assert_eq!(summary.missing.len(), 1);
        assert!(
            summary.missing[0].ends_with("RE-2025-0003.xml"),
            "{:?}",
            summary.missing
        );
        let names: Vec<String> = entries(&target).into_iter().map(|(n, _)| n).collect();
        assert_eq!(
            names,
            ["Rechnungen/RE-2025-0003.pdf", MISSING_FILE, CHECKSUM_FILE]
        );
    }
}
