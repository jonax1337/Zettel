//! Files of the Zettel Server's data set for a connected desktop app (plan 5.8). The core hands the
//! app the path of a file on the server (a PDF, an attachment, a ZIP it wrote for an export); that
//! path means nothing on this computer, so the app asks the server for the content and puts it in
//! its own cache folder, below `server-files/`, never into the documents root of this computer. From
//! there the file is opened, revealed, attached to a mail or saved where the user chose. The folder is
//! emptied when the app starts and exits, like the PDF previews.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use reqwest::Response;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use zettel_core::files::{self, sanitize_segment};

use crate::core_server::CoreServer;
use crate::local_reads::{allow_resolve, allow_write, will_allow_write};
use crate::paths::context;
use crate::picked_files::SaveTargets;

/// Below the cache folder of the app.
const DOWNLOAD_DIR: &str = "server-files";
/// The largest file taken; the server refuses a larger one as well (`MAX_DOWNLOAD_BYTES` in
/// `server/src/core-files.ts`).
const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
/// Longest file name kept, extension included.
const MAX_NAME_CHARS: usize = 120;
/// What the core returns a path to, and so the only kinds of file taken from the server: PDFs, XML,
/// the ZIPs of an export and the images of a receipt (`RECEIPT_EXTENSIONS` in `core/src/inbox.rs`).
/// The server is not trusted: a name like `RE-1.pdf.lnk` or `a.url` is a program or a link for the
/// file manager, which hides the last extension and runs or follows it on a double click or just by
/// showing the folder, so any other kind is refused before a byte is fetched.
const DOWNLOAD_EXTENSIONS: &[&str] = &[
    "pdf", "xml", "zip", "png", "jpg", "jpeg", "tif", "tiff", "heic", "heif", "webp",
];
/// What the system opens: a PDF and the pictures. Not XML (a browser renders XHTML or SVG as active
/// content) and not a ZIP; those are shown in the folder instead.
const OPENABLE_EXTENSIONS: &[&str] = &[
    "pdf", "png", "jpg", "jpeg", "tif", "tiff", "heic", "heif", "webp",
];
/// The name of a file that is saved at a path of the user's: whatever the server called it does not matter.
const SAVED_FILE_NAME: &str = "download";
/// The same set as `WIN32_DEVICE` in `server/src/core-host.ts`, lower case.
const WINDOWS_DEVICE_NAMES: &[&str] = &[
    "con",
    "prn",
    "aux",
    "nul",
    "conin$",
    "conout$",
    "com1",
    "com2",
    "com3",
    "com4",
    "com5",
    "com6",
    "com7",
    "com8",
    "com9",
    "com\u{b9}",
    "com\u{b2}",
    "com\u{b3}",
    "lpt1",
    "lpt2",
    "lpt3",
    "lpt4",
    "lpt5",
    "lpt6",
    "lpt7",
    "lpt8",
    "lpt9",
    "lpt\u{b9}",
    "lpt\u{b2}",
    "lpt\u{b3}",
];

const TOO_LARGE: &str = "Die Datei ist zu groß, um sie vom Zettel Server zu laden.";
const INCOMPLETE: &str = "Die Datei kam nicht vollständig vom Zettel Server an.";

/// The folder of the downloaded files, which never lies in the documents root.
pub(crate) fn downloads_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let ctx = context(app)?;
    files::cache_subdir(
        &ctx.cache_dir,
        &ctx.documents_root()?,
        DOWNLOAD_DIR,
        "Der Download",
    )
}

/// Removes every downloaded file. Runs when the app starts and exits; a file a viewer still holds
/// open stays until the next start.
pub(crate) fn clear_downloads(app: &AppHandle) {
    if let Ok(dir) = downloads_dir(app) {
        let _ = fs::remove_dir_all(dir);
    }
}

/// Removes the downloaded files and the previews of this computer on request, once the business data
/// they come from is wiped on the server (the server's own previews go with its `discard_pdf_previews`).
#[tauri::command]
pub async fn discard_server_files(app: AppHandle) -> Result<(), String> {
    crate::clear_cache_files(&app);
    Ok(())
}

/// Downloads a file of the server (by the path the core returned for it) and returns where it is now.
#[tauri::command]
pub async fn download_server_file(
    app: AppHandle,
    server: State<'_, CoreServer>,
    path: String,
) -> Result<String, String> {
    fetch_to_cache(&app, &server, &path).await.map(into_text)
}

/// Downloads a file of the server into a folder of its own in the cache and returns where it is;
/// `discard_folder_of` removes it again.
pub(crate) async fn fetch_to_cache(
    app: &AppHandle,
    server: &CoreServer,
    path: &str,
) -> Result<PathBuf, String> {
    fetch(app, server, path, &cache_name(path)?).await
}

/// Downloads a draft preview PDF of the server into the preview folder, where the viewer's command
/// (`open_pdf_preview`) takes it from.
#[tauri::command]
pub async fn download_server_preview(
    app: AppHandle,
    server: State<'_, CoreServer>,
    path: String,
) -> Result<String, String> {
    let name = local_name(&path)?;
    let target = files::downloaded_preview_path(&context(&app)?, &name)?;
    // The partial file lives in the downloads folder, which is cleared at start: a crash must not
    // leave a `Vorschau-….pdf.part` in the preview folder, whose clearing only knows `.pdf`.
    let downloaded = fetch(&app, &server, &path, &name).await?;
    let placed = place_preview(&downloaded, &target);
    discard_folder_of(&downloaded);
    placed?;
    Ok(into_text(target))
}

/// Downloads a file and opens it with the system's program for it; a kind that is not safe to open
/// (XML, ZIP) is shown in the file manager instead.
#[tauri::command]
pub async fn open_server_file(
    app: AppHandle,
    server: State<'_, CoreServer>,
    path: String,
) -> Result<(), String> {
    let name = cache_name(&path)?;
    let openable = is_openable(&name);
    let file = fetch(&app, &server, &path, &name).await?;
    if openable {
        app.opener()
            .open_path(file.to_string_lossy(), None::<&str>)
            .map_err(|e| e.to_string())
    } else {
        app.opener()
            .reveal_item_in_dir(&file)
            .map_err(|e| e.to_string())
    }
}

/// Downloads a file and shows it in the file manager.
#[tauri::command]
pub async fn reveal_server_file(
    app: AppHandle,
    server: State<'_, CoreServer>,
    path: String,
) -> Result<(), String> {
    let file = fetch(&app, &server, &path, &cache_name(&path)?).await?;
    app.opener()
        .reveal_item_in_dir(&file)
        .map_err(|e| e.to_string())
}

/// Shows a file this app downloaded in the file manager. Only inside the downloads folder: the
/// opener plugin's scope does not cover the cache, and the webview must not name any other file.
#[tauri::command]
pub async fn reveal_download(app: AppHandle, path: String) -> Result<(), String> {
    allow_resolve(&app, &[&path]).await?;
    let file = downloaded_file(&downloads_dir(&app)?, Path::new(&path))?;
    app.opener()
        .reveal_item_in_dir(&file)
        .map_err(|e| e.to_string())
}

/// Downloads a file straight to `target`, the path the user chose in the save dialog, and keeps no
/// copy in the cache.
#[tauri::command]
pub async fn save_server_file(
    app: AppHandle,
    server: State<'_, CoreServer>,
    targets: State<'_, SaveTargets>,
    path: String,
    target: String,
) -> Result<String, String> {
    will_allow_write(&targets, &target)?;
    let file = fetch(&app, &server, &path, SAVED_FILE_NAME).await?;
    // Used up once there is something to save: a failed download leaves the choice for a retry.
    let saved = allow_write(&targets, &target).and_then(|()| place_at(&file, Path::new(&target)));
    discard_folder_of(&file);
    saved?;
    Ok(target)
}

/// The file at `path`, when it is a file in `dir` (links and `..` resolved).
fn downloaded_file(dir: &Path, path: &Path) -> Result<PathBuf, String> {
    let file = files::resolved(path);
    if file.starts_with(files::resolved(dir)) && file.is_file() {
        Ok(file)
    } else {
        Err(format!("Das ist keine geladene Datei: {}", path.display()))
    }
}

fn into_text(path: PathBuf) -> String {
    path.to_string_lossy().into_owned()
}

/// Downloads into a folder of its own below the downloads folder, so two files of the same name
/// from different server folders do not meet.
async fn fetch(
    app: &AppHandle,
    server: &CoreServer,
    reference: &str,
    name: &str,
) -> Result<PathBuf, String> {
    let base = downloads_dir(app)?;
    let response = server.client(app).await?.file(reference).await?;
    download_into(response, &base, name).await
}

/// Writes `response` as `name` in a new folder of `base`; a failed download leaves no folder behind.
async fn download_into(response: Response, base: &Path, name: &str) -> Result<PathBuf, String> {
    let dir = files::unique_dir(base)?;
    let target = dir.join(name);
    if let Err(e) = save_body(response, &target, MAX_FILE_BYTES).await {
        discard_folder_of(&target);
        return Err(e);
    }
    Ok(target)
}

/// Marks a downloaded file as coming from the internet (zone 3, "Mark of the Web"), so that PDF
/// viewers open it in protected view and SmartScreen checks it. Windows keeps the mark in an
/// alternate data stream, which follows the file through a rename or copy, so it is written onto the
/// partial file before the rename that makes it whole. A file system without streams (FAT, exFAT)
/// cannot carry it; the file is handed on all the same, and the failure is logged. macOS has no such
/// mark here: `com.apple.quarantine` needs an extended-attribute crate this app does not depend on.
#[cfg(windows)]
fn mark_as_from_the_internet(file: &Path) {
    let mut stream = file.as_os_str().to_owned();
    stream.push(":Zone.Identifier");
    if let Err(e) = fs::write(&stream, "[ZoneTransfer]\r\nZoneId=3\r\n") {
        eprintln!("[download] could not mark {file:?} as coming from the internet: {e}");
    }
}

#[cfg(not(windows))]
fn mark_as_from_the_internet(_file: &Path) {}

/// Removes the folder a download was made in (it holds nothing else).
pub(crate) fn discard_folder_of(file: &Path) {
    if let Some(dir) = file.parent() {
        let _ = fs::remove_dir_all(dir);
    }
}

/// Moves a downloaded file to `target`; both lie in the app's cache folder, but a copy takes over
/// where the rename cannot (another volume through a link).
fn place_preview(file: &Path, target: &Path) -> Result<(), String> {
    fs::rename(file, target)
        .or_else(|_| fs::copy(file, target).map(|_| ()))
        .map_err(|e| e.to_string())
}

fn place_at(file: &Path, target: &Path) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::copy(file, target)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Writes the body of `response` to `target`: at most `limit` bytes, to a partial file first, so a
/// file that stops half way never looks like a whole one.
async fn save_body(mut response: Response, target: &Path, limit: u64) -> Result<(), String> {
    if response
        .content_length()
        .is_some_and(|length| length > limit)
    {
        return Err(TOO_LARGE.to_owned());
    }
    let partial = partial_path(target);
    let written = write_chunks(&mut response, &partial, limit).await;
    let moved = written.and_then(|()| {
        mark_as_from_the_internet(&partial);
        fs::rename(&partial, target).map_err(|e| e.to_string())
    });
    if moved.is_err() {
        let _ = fs::remove_file(&partial);
    }
    moved
}

async fn write_chunks(response: &mut Response, partial: &Path, limit: u64) -> Result<(), String> {
    let mut file = File::create(partial).map_err(|e| e.to_string())?;
    let mut size = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|_| INCOMPLETE.to_owned())? {
        size += chunk.len() as u64;
        if size > limit {
            return Err(TOO_LARGE.to_owned());
        }
        file.write_all(&chunk).map_err(|e| e.to_string())?;
    }
    file.flush().map_err(|e| e.to_string())
}

fn partial_path(target: &Path) -> PathBuf {
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    name.push(".part");
    target.with_file_name(name)
}

/// The name a downloaded file gets in the cache: `local_name`, of a kind in `DOWNLOAD_EXTENSIONS`.
fn cache_name(reference: &str) -> Result<String, String> {
    let name = local_name(reference)?;
    if has_extension_in(&name, DOWNLOAD_EXTENSIONS) {
        Ok(name)
    } else {
        Err(format!(
            "Diese Dateiart lädt Zettel nicht vom Server: {name}"
        ))
    }
}

/// The name a downloaded file gets here: the last segment of the server's path, whichever separators
/// the server's system uses, made safe as a single name on every system (no separators, no
/// characters that reverse the text direction, no device name of Windows, not too long).
fn local_name(reference: &str) -> Result<String, String> {
    let last = reference.rsplit(['/', '\\']).next().unwrap_or_default();
    let name: String = sanitize_segment(last)
        .chars()
        .map(|c| match c {
            '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' => '_',
            c => c,
        })
        .collect();
    if name.is_empty() {
        return Err(format!("Der Pfad nennt keine Datei: {reference}"));
    }
    Ok(shortened(&avoiding_device_name(name)))
}

fn avoiding_device_name(name: String) -> String {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    if WINDOWS_DEVICE_NAMES.contains(&stem.as_str()) {
        format!("_{name}")
    } else {
        name
    }
}

/// `name` cut to `MAX_NAME_CHARS`, the extension kept.
fn shortened(name: &str) -> String {
    if name.chars().count() <= MAX_NAME_CHARS {
        return name.to_owned();
    }
    let extension = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| e.chars().count() <= 10);
    let keep = MAX_NAME_CHARS - extension.map_or(0, |e| e.chars().count() + 1);
    let stem: String = name.chars().take(keep).collect();
    match extension {
        Some(e) => format!("{stem}.{e}"),
        None => stem,
    }
}

fn is_openable(name: &str) -> bool {
    has_extension_in(name, OPENABLE_EXTENSIONS)
}

fn has_extension_in(name: &str, extensions: &[&str]) -> bool {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| extensions.contains(&e.to_ascii_lowercase().as_str()))
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;
    use std::thread;

    use tauri::async_runtime;

    use super::*;
    use crate::testutil::TempDir;

    /// The response of a one-shot HTTP server that sends `raw` as it is and closes the connection.
    fn response_with(raw: Vec<u8>) -> Response {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0u8; 1024];
            let _ = socket.read(&mut request);
            let _ = socket.write_all(&raw);
        });
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let config = zettel_client::tls::client_config(None, provider).unwrap();
        let client = reqwest::Client::builder()
            .tls_backend_preconfigured(config)
            .build()
            .unwrap();
        async_runtime::block_on(client.get(format!("http://127.0.0.1:{port}/")).send()).unwrap()
    }

    fn http(headers: &str, body: &[u8]) -> Response {
        let mut raw = format!("HTTP/1.1 200 OK\r\n{headers}connection: close\r\n\r\n").into_bytes();
        raw.extend_from_slice(body);
        response_with(raw)
    }

    fn left_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_file_is_written_whole_and_its_partial_file_is_gone() {
        let dir = TempDir::new("download-whole");
        let target = dir.path().join("RE-1.pdf");

        let response = http("content-length: 9\r\n", b"%PDF-1.7\n");
        async_runtime::block_on(save_body(response, &target, 100)).unwrap();

        assert_eq!(fs::read(&target).unwrap(), b"%PDF-1.7\n");
        assert_eq!(left_in(dir.path()), ["RE-1.pdf"]);
    }

    #[test]
    fn a_file_that_says_it_is_too_large_is_not_read() {
        let dir = TempDir::new("download-length");
        let target = dir.path().join("gross.zip");

        let response = http("content-length: 11\r\n", b"0123456789A");
        let error = async_runtime::block_on(save_body(response, &target, 10)).unwrap_err();

        assert_eq!(error, TOO_LARGE);
        assert!(left_in(dir.path()).is_empty());
    }

    #[test]
    fn a_file_that_grows_past_the_limit_without_saying_so_is_stopped_and_removed() {
        let dir = TempDir::new("download-counted");
        let target = dir.path().join("gross.zip");

        // No Content-Length: the body runs until the connection closes.
        let response = http("", b"0123456789A");
        let error = async_runtime::block_on(save_body(response, &target, 10)).unwrap_err();

        assert_eq!(error, TOO_LARGE);
        assert!(left_in(dir.path()).is_empty());
    }

    #[test]
    fn a_file_the_server_stops_sending_half_way_leaves_nothing() {
        let dir = TempDir::new("download-cut");
        let target = dir.path().join("halb.pdf");

        let response = http("content-length: 20\r\n", b"%PDF");
        let error = async_runtime::block_on(save_body(response, &target, 100)).unwrap_err();

        assert_eq!(error, INCOMPLETE);
        assert!(left_in(dir.path()).is_empty());
    }

    #[test]
    fn a_file_of_exactly_the_limit_is_taken() {
        let dir = TempDir::new("download-limit");
        let target = dir.path().join("genau.zip");

        let response = http("", b"0123456789");
        async_runtime::block_on(save_body(response, &target, 10)).unwrap();

        assert_eq!(fs::read(&target).unwrap().len(), 10);
    }

    #[test]
    fn the_name_is_the_last_segment_of_the_server_path_on_any_system() {
        for (reference, name) in [
            (
                "/daten/documents/Rechnungen/RE-2026-0001.pdf",
                "RE-2026-0001.pdf",
            ),
            ("C:\\Dokumente\\Zettel\\Rechnungen\\RE-1.pdf", "RE-1.pdf"),
            (
                "C:\\Dokumente/Zettel\\x/Mahnung MA-3.pdf",
                "Mahnung MA-3.pdf",
            ),
            ("Steuer/UStVA/2026/protokoll.pdf", "protokoll.pdf"),
        ] {
            assert_eq!(local_name(reference).unwrap(), name, "{reference}");
        }
    }

    #[test]
    fn a_name_is_safe_here_whatever_the_server_sends() {
        assert!(local_name("/daten/").is_err());
        assert!(local_name("").is_err());
        assert!(local_name("/daten/..").is_err());
        assert_eq!(local_name("/d/a:b*c?.pdf").unwrap(), "a_b_c_.pdf");
        assert_eq!(local_name("/d/nul.pdf").unwrap(), "_nul.pdf");
        assert_eq!(local_name("/d/COM1").unwrap(), "_COM1");
        for device in [
            "CON .pdf",
            "COM\u{b9}",
            "CONOUT$",
            "conin$.pdf",
            "LPT\u{b3} .zip",
        ] {
            assert_eq!(
                local_name(&format!("/d/{device}")).unwrap(),
                format!("_{device}")
            );
        }
        assert_eq!(local_name("/d/console.pdf").unwrap(), "console.pdf");
        assert_eq!(
            local_name("/d/Rechnung\u{202e}fdp.exe").unwrap(),
            "Rechnung_fdp.exe"
        );
        let long = format!("/d/{}.pdf", "x".repeat(300));
        let name = local_name(&long).unwrap();
        assert_eq!(name.chars().count(), MAX_NAME_CHARS);
        assert!(name.ends_with(".pdf"));
    }

    #[test]
    fn only_the_kinds_the_core_returns_are_taken_from_the_server() {
        for reference in [
            "/d/Rechnungen/RE-1.pdf",
            "/d/Eingang/Beleg.JPG",
            "/d/Eingang/Beleg.heif",
            "/d/RE-1.xml",
            "/d/cache/archives/Jahresarchiv_2025.zip",
            "/d/a.pdf.",
        ] {
            assert!(cache_name(reference).is_ok(), "{reference}");
        }
        // A hidden second extension, a link, a program, and names Windows trims into one.
        for reference in [
            "/x/RE-2026-0001.pdf.lnk",
            "/x/a.url",
            "/x/a.library-ms",
            "/x/a.searchConnector-ms",
            "/x/a.exe .",
            "/x/a.exe. .",
            "/x/a.scr",
            "/x/RE-1",
            "/x/",
        ] {
            assert!(cache_name(reference).is_err(), "{reference}");
        }
    }

    #[test]
    fn only_documents_and_pictures_are_opened() {
        for name in ["a.pdf", "A.PDF", "foto.JPG", "beleg.png", "beleg.heif"] {
            assert!(is_openable(name), "{name}");
        }
        for name in [
            "x.xml",
            "liste.csv",
            "notiz.txt",
            "a.gif",
            "a.exe",
            "a.bat",
            "a.lnk",
            "a.zip",
            "a.pdf.exe",
            "pdf",
            "",
            "a.html",
            "a.svg",
        ] {
            assert!(!is_openable(name), "{name}");
        }
    }

    #[test]
    fn only_a_file_in_the_downloads_folder_is_shown_as_a_download() {
        let dir = TempDir::new("download-reveal");
        let downloads = dir.path().join("server-files");
        let inside = downloads.join("1").join("RE-1.pdf");
        fs::create_dir_all(inside.parent().unwrap()).unwrap();
        fs::write(&inside, b"%PDF").unwrap();
        let sibling = dir.path().join("server-files-other").join("x.pdf");
        fs::create_dir_all(sibling.parent().unwrap()).unwrap();
        fs::write(&sibling, b"x").unwrap();

        assert_eq!(
            downloaded_file(&downloads, &inside).unwrap(),
            files::resolved(&inside)
        );
        for outside in [
            sibling,
            downloads.join("1").join("..").join("..").join("x.pdf"),
            downloads.join("1"),
            downloads.join("fehlt.pdf"),
        ] {
            assert!(
                downloaded_file(&downloads, &outside).is_err(),
                "{outside:?}"
            );
        }
    }

    #[test]
    fn a_download_that_fails_leaves_neither_a_folder_nor_a_partial_file() {
        let dir = TempDir::new("download-into-failed");
        let downloads = dir.path().join("server-files");
        let previews = dir.path().join("pdf-preview");
        fs::create_dir_all(&previews).unwrap();

        let response = http("content-length: 20\r\n", b"%PDF");
        let error = async_runtime::block_on(download_into(
            response,
            &downloads,
            "Vorschau-Rechnung-1.pdf",
        ))
        .unwrap_err();

        assert_eq!(error, INCOMPLETE);
        assert!(left_in(&downloads).is_empty());
        assert!(
            left_in(&previews).is_empty(),
            "no `.part` in the preview folder"
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_download_is_marked_as_coming_from_the_internet_and_keeps_the_mark_when_moved() {
        let dir = TempDir::new("download-motw");
        let response = http("content-length: 9\r\n", b"%PDF-1.7\n");
        let downloaded = async_runtime::block_on(download_into(
            response,
            &dir.path().join("server-files"),
            "RE-1.pdf",
        ))
        .unwrap();
        let stream = |file: &Path| {
            let mut name = file.as_os_str().to_owned();
            name.push(":Zone.Identifier");
            fs::read_to_string(name)
        };
        assert_eq!(
            stream(&downloaded).unwrap(),
            "[ZoneTransfer]\r\nZoneId=3\r\n"
        );

        let moved = dir.path().join("RE-1-moved.pdf");
        place_preview(&downloaded, &moved).unwrap();

        assert!(stream(&moved).unwrap().contains("ZoneId=3"));
        assert_eq!(fs::read(&moved).unwrap(), b"%PDF-1.7\n");

        // Saving where the user chose copies the file, and the copy carries the mark as well.
        let saved = dir.path().join("Ablage").join("RE-1.pdf");
        place_at(&moved, &saved).unwrap();
        assert!(stream(&saved).unwrap().contains("ZoneId=3"));
    }

    #[test]
    fn a_preview_comes_into_the_preview_folder_whole_and_its_download_folder_goes() {
        let dir = TempDir::new("download-preview");
        let downloads = dir.path().join("server-files");
        let previews = dir.path().join("pdf-preview");
        fs::create_dir_all(&previews).unwrap();
        let target = previews.join("Vorschau-Rechnung-1.pdf");

        let response = http("content-length: 9\r\n", b"%PDF-1.7\n");
        let downloaded = async_runtime::block_on(download_into(
            response,
            &downloads,
            "Vorschau-Rechnung-1.pdf",
        ))
        .unwrap();
        place_preview(&downloaded, &target).unwrap();
        discard_folder_of(&downloaded);

        assert_eq!(fs::read(&target).unwrap(), b"%PDF-1.7\n");
        assert_eq!(left_in(&previews), ["Vorschau-Rechnung-1.pdf"]);
        assert!(left_in(&downloads).is_empty());
    }

    #[test]
    fn saving_copies_to_the_chosen_path_and_creates_its_folders() {
        let dir = TempDir::new("download-save");
        let source = dir.path().join("quelle.zip");
        fs::write(&source, b"PK").unwrap();
        let target = dir.path().join("Ablage/2025/archiv.zip");

        place_at(&source, &target).unwrap();

        assert_eq!(fs::read(&target).unwrap(), b"PK");
    }
}
