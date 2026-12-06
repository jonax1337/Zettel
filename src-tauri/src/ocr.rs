//! Text recognition for photographed or scanned receipts, done by the
//! operating system: Windows.Media.Ocr on Windows, Apple's Vision framework
//! (called through \`osascript\`) on macOS. Zettel ships no OCR engine of its
//! own; on Linux there is none, and the user types the values.
//!
//! A paired app reads the text of a file of this computer only when the user picked or dropped it
//! here, or when it lies in Zettel's own folders (the documents of this computer, the files it
//! downloaded): the webview never makes it read an arbitrary path. A connected app names a file of
//! the server by the path the core gave it (`recognize_server_file`); Rust reads the original a pick
//! was sent from, or downloads the server's copy into its cache and removes it once it is read.

use std::future::Future;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, State};
use zettel_core::files;

use crate::core_download::{discard_folder_of, downloads_dir, fetch_to_cache};
use crate::core_server::{core_server_address, CoreServer};
use crate::paths::context;
use crate::picked_files::{PickedFiles, UploadedPicks};
use crate::process::run_blocking;

/// Whether the operating system offers text recognition at all.
const SUPPORTED: bool = cfg!(any(windows, target_os = "macos"));

const NOT_PICKED: &str =
    "Diese Datei hat Zettel nicht zum Lesen bekommen. Bitte wähle sie noch einmal aus.";

/// Scans of long contracts carry the amounts on the first pages; recognizing
/// every page would only cost time.
#[cfg(any(windows, target_os = "macos"))]
const MAX_PDF_PAGES: u32 = 3;
/// Width a PDF page is rendered at before recognition (about 200 dpi for A4).
#[cfg(any(windows, target_os = "macos"))]
const PDF_RENDER_WIDTH: u32 = 1700;

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecognizedText {
    /// False where the operating system offers no text recognition (Linux).
    pub supported: bool,
    pub text: String,
}

/// Recognizes the text of an image or of the first pages of a PDF on this computer.
#[tauri::command]
pub async fn recognize_document_text(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    path: String,
) -> Result<RecognizedText, String> {
    // Where the system has no text recognition, nothing of the file is read (`recognize` only checks
    // that it exists), so no rule applies. A key store that cannot be read (Linux without Secret
    // Service) would otherwise count as paired and refuse every dropped scan.
    if SUPPORTED && paired(&app).await {
        let ctx = context(&app)?;
        let folders = [ctx.documents_root()?, downloads_dir(&app)?];
        if !readable_when_paired(Path::new(&path), &picked, &folders) {
            return Err(NOT_PICKED.to_owned());
        }
    }
    run_blocking(move || recognize(&path)).await
}

/// Whether the app is paired with a server; a key store that cannot be read counts as paired, so the
/// stricter rule applies.
async fn paired(app: &AppHandle) -> bool {
    core_server_address(app.clone())
        .await
        .map_or(true, |address| address.is_some())
}

/// Recognizes the text of a file of the server, named by the path the core returned for it.
#[tauri::command]
pub async fn recognize_server_file(
    app: AppHandle,
    server: State<'_, CoreServer>,
    uploaded: State<'_, UploadedPicks>,
    path: String,
) -> Result<RecognizedText, String> {
    recognize_from_server(
        uploaded.original_of(&path),
        || fetch_to_cache(&app, &server, &path),
        recognize,
    )
    .await
}

/// What a paired app reads: a file picked or dropped here, or one inside `folders` (links and
/// `..` resolved). Unpaired, the app holds the data of this computer anyway and reads what it is given.
fn readable_when_paired(path: &Path, picked: &PickedFiles, folders: &[PathBuf]) -> bool {
    let file = files::resolved(path);
    picked.holds(path)
        || folders
            .iter()
            .any(|folder| file.starts_with(files::resolved(folder)))
}

/// Reads the text of `original`, the file a pick of this computer was sent from, or else of the copy
/// `download` fetches, whose folder goes again whether the recognition worked or not. Where the
/// system has no text recognition nothing is fetched.
async fn recognize_from_server<F, D>(
    original: Option<PathBuf>,
    download: D,
    read: fn(&str) -> Result<RecognizedText, String>,
) -> Result<RecognizedText, String>
where
    D: FnOnce() -> F,
    F: Future<Output = Result<PathBuf, String>>,
{
    if !SUPPORTED {
        return Ok(RecognizedText {
            supported: false,
            text: String::new(),
        });
    }
    if let Some(original) = original {
        return run_blocking(move || read(&original.to_string_lossy())).await;
    }
    let file = download().await?;
    let target = file.clone();
    let recognized = run_blocking(move || read(&target.to_string_lossy())).await;
    discard_folder_of(&file);
    recognized
}

#[cfg(windows)]
fn is_pdf(path: &str) -> bool {
    std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
}

fn ensure_file(path: &str) -> Result<(), String> {
    if std::path::Path::new(path).is_file() {
        Ok(())
    } else {
        Err(format!("Datei nicht gefunden: {path}"))
    }
}

#[cfg(windows)]
fn recognize(path: &str) -> Result<RecognizedText, String> {
    ensure_file(path)?;
    // StorageFile accepts only plain absolute paths: no "/" separators, no "\\?\" prefix.
    let plain = std::fs::canonicalize(path)
        .map(zettel_core::paths::simplify)
        .map_err(|e| format!("Datei nicht lesbar: {path}: {e}"))?;
    let text = windows_ocr::recognize(&plain.to_string_lossy(), is_pdf(path)).map_err(|e| {
        format!(
            "Die Texterkennung von Windows ist fehlgeschlagen: {}",
            e.message()
        )
    })?;
    Ok(RecognizedText {
        supported: true,
        text,
    })
}

#[cfg(target_os = "macos")]
fn recognize(path: &str) -> Result<RecognizedText, String> {
    ensure_file(path)?;
    // Absolute, so osascript can never read the path as one of its options.
    let absolute =
        std::fs::canonicalize(path).map_err(|e| format!("Datei nicht lesbar: {path}: {e}"))?;
    Ok(RecognizedText {
        supported: true,
        text: vision_ocr::recognize(&absolute.to_string_lossy())?,
    })
}

#[cfg(not(any(windows, target_os = "macos")))]
fn recognize(path: &str) -> Result<RecognizedText, String> {
    ensure_file(path)?;
    Ok(RecognizedText {
        supported: false,
        text: String::new(),
    })
}

#[cfg(windows)]
mod windows_ocr {
    use super::{MAX_PDF_PAGES, PDF_RENDER_WIDTH};
    use windows::core::{Error, Interface, Result, HRESULT, HSTRING};
    use windows::Data::Pdf::{PdfDocument, PdfPageRenderOptions};
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapInterpolationMode, BitmapPixelFormat,
        BitmapTransform, ColorManagementMode, ExifOrientationMode, SoftwareBitmap,
    };
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{IRandomAccessStream, InMemoryRandomAccessStream};
    use windows::Storage::{FileAccessMode, StorageFile};
    use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};

    const E_FAIL: HRESULT = HRESULT(0x8000_4005_u32 as i32);
    const NO_LANGUAGE: &str = "Keine Sprache für die Texterkennung installiert (Windows-Einstellungen, Zeit und Sprache, Sprache).";

    /// The blocking pool's threads start without a COM apartment.
    struct Apartment(bool);

    impl Apartment {
        fn enter() -> Self {
            // S_FALSE (already initialized) still needs the matching uninitialize.
            Apartment(unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok())
        }
    }

    impl Drop for Apartment {
        fn drop(&mut self) {
            if self.0 {
                unsafe { RoUninitialize() };
            }
        }
    }

    pub fn recognize(path: &str, is_pdf: bool) -> Result<String> {
        let _apartment = Apartment::enter();
        let engine = engine()?;
        let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path))?.join()?;
        let pages = if is_pdf {
            pdf_pages(&file)?
        } else {
            vec![file.OpenAsync(FileAccessMode::Read)?.join()?]
        };
        let mut texts = Vec::with_capacity(pages.len());
        for stream in pages {
            let bitmap = decode(&stream, OcrEngine::MaxImageDimension()?)?;
            texts.push(lines_of(&engine, &bitmap)?);
        }
        Ok(texts.join("\n"))
    }

    /// The user's display languages first; a system without a German or
    /// English profile language still gets German, the language of receipts here.
    fn engine() -> Result<OcrEngine> {
        OcrEngine::TryCreateFromUserProfileLanguages()
            .or_else(|_| {
                OcrEngine::TryCreateFromLanguage(&Language::CreateLanguage(&HSTRING::from(
                    "de-DE",
                ))?)
            })
            // Without any OCR language Windows answers with an empty error.
            .map_err(|_| Error::new(E_FAIL, NO_LANGUAGE))
    }

    fn pdf_pages(file: &StorageFile) -> Result<Vec<IRandomAccessStream>> {
        let document = PdfDocument::LoadFromFileAsync(file)?.join()?;
        let options = PdfPageRenderOptions::new()?;
        options.SetDestinationWidth(PDF_RENDER_WIDTH)?;
        let count = document.PageCount()?.min(MAX_PDF_PAGES);
        let mut pages = Vec::with_capacity(count as usize);
        for index in 0..count {
            let stream = InMemoryRandomAccessStream::new()?;
            document
                .GetPage(index)?
                .RenderWithOptionsToStreamAsync(&stream, &options)?
                .join()?;
            pages.push(stream.cast()?);
        }
        Ok(pages)
    }

    /// Phone photos store their rotation in EXIF; recognition needs the upright
    /// image, scaled into the largest size the engine accepts.
    fn decode(stream: &IRandomAccessStream, max_dimension: u32) -> Result<SoftwareBitmap> {
        let decoder = BitmapDecoder::CreateAsync(stream)?.join()?;
        let transform = BitmapTransform::new()?;
        let (width, height) = (
            decoder.OrientedPixelWidth()?,
            decoder.OrientedPixelHeight()?,
        );
        let longest = width.max(height);
        if longest > max_dimension {
            let scale = f64::from(max_dimension) / f64::from(longest);
            transform.SetInterpolationMode(BitmapInterpolationMode::Fant)?;
            transform.SetScaledWidth(scaled(decoder.PixelWidth()?, scale))?;
            transform.SetScaledHeight(scaled(decoder.PixelHeight()?, scale))?;
        }
        decoder
            .GetSoftwareBitmapTransformedAsync(
                BitmapPixelFormat::Bgra8,
                BitmapAlphaMode::Premultiplied,
                &transform,
                ExifOrientationMode::RespectExifOrientation,
                ColorManagementMode::DoNotColorManage,
            )?
            .join()
    }

    fn scaled(pixels: u32, scale: f64) -> u32 {
        ((f64::from(pixels) * scale).floor() as u32).max(1)
    }

    fn lines_of(engine: &OcrEngine, bitmap: &SoftwareBitmap) -> Result<String> {
        let result = engine.RecognizeAsync(bitmap)?.join()?;
        let mut lines = Vec::new();
        for line in result.Lines()? {
            lines.push(line.Text()?.to_string());
        }
        Ok(lines.join("\n"))
    }
}

#[cfg(target_os = "macos")]
mod vision_ocr {
    use std::process::Stdio;
    use std::time::Duration;

    use super::{MAX_PDF_PAGES, PDF_RENDER_WIDTH};
    use zettel_core::process::{background_command, output_within};

    const OSASCRIPT: &str = "/usr/bin/osascript";
    const TIMEOUT: Duration = Duration::from_secs(60);

    /// JavaScript for Automation with the Objective-C bridge: Vision recognizes,
    /// PDFKit renders PDF pages. Arguments: path, page limit, render width.
    const SCRIPT: &str = r#"
ObjC.import('Vision');
ObjC.import('AppKit');
ObjC.import('Quartz');

function recognize(cgImage) {
  const handler = $.VNImageRequestHandler.alloc.initWithCGImageOptions(cgImage, $());
  const request = $.VNRecognizeTextRequest.alloc.init;
  request.recognitionLevel = $.VNRequestTextRecognitionLevelAccurate;
  request.usesLanguageCorrection = true;
  request.recognitionLanguages = $(['de-DE', 'en-US']);
  if (!handler.performRequestsError($([request]), null)) throw new Error('Vision request failed');
  const results = request.results;
  const lines = [];
  for (let i = 0; i < results.count; i++) {
    lines.push(results.objectAtIndex(i).topCandidates(1).objectAtIndex(0).string.js);
  }
  return lines.join('\n');
}

function cgImageOf(nsImage) {
  return nsImage.CGImageForProposedRectContextHints(null, $(), $());
}

function run(argv) {
  const path = argv[0];
  const url = $.NSURL.fileURLWithPath(path);
  const texts = [];
  if (path.toLowerCase().endsWith('.pdf')) {
    const doc = $.PDFDocument.alloc.initWithURL(url);
    if (doc.isNil()) throw new Error('PDF could not be opened');
    const count = Math.min(doc.pageCount, parseInt(argv[1], 10));
    const width = parseInt(argv[2], 10);
    for (let i = 0; i < count; i++) {
      const page = doc.pageAtIndex(i);
      const bounds = page.boundsForBox($.kPDFDisplayBoxMediaBox);
      const height = Math.round(width * bounds.size.height / bounds.size.width);
      const image = page.thumbnailOfSizeForBox($.NSMakeSize(width, height), $.kPDFDisplayBoxMediaBox);
      texts.push(recognize(cgImageOf(image)));
    }
  } else {
    const image = $.NSImage.alloc.initWithContentsOfURL(url);
    if (image.isNil()) throw new Error('Image could not be opened');
    texts.push(recognize(cgImageOf(image)));
  }
  return texts.join('\n');
}
"#;

    pub fn recognize(path: &str) -> Result<String, String> {
        let child = background_command(OSASCRIPT)
            .args(["-l", "JavaScript", "-e", SCRIPT, path])
            .arg(MAX_PDF_PAGES.to_string())
            .arg(PDF_RENDER_WIDTH.to_string())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Die Texterkennung von macOS ließ sich nicht starten: {e}"))?;
        let output = output_within(child, TIMEOUT)
            .map_err(|e| format!("Die Texterkennung von macOS ist fehlgeschlagen: {e}"))?
            .ok_or("Die Texterkennung von macOS hat nicht rechtzeitig geantwortet.")?;
        if !output.status.success() {
            return Err(format!(
                "Die Texterkennung von macOS ist fehlgeschlagen: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        Ok(String::from_utf8_lossy(&output.stdout)
            .trim_end()
            .to_string())
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::atomic::{AtomicBool, Ordering};

    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn a_paired_app_reads_a_picked_file_or_one_in_its_folders_and_nothing_else() {
        let dir = TempDir::new("ocr-paired");
        let documents = dir.path().join("Zettel");
        let downloads = dir.path().join("cache").join("server-files");
        let elsewhere = dir.path().join("Privat");
        for folder in [&documents, &downloads, &elsewhere] {
            fs::create_dir_all(folder).unwrap();
        }
        let picked_file = elsewhere.join("scan.png");
        let secret = elsewhere.join("geheim.pdf");
        fs::write(&picked_file, b"x").unwrap();
        fs::write(&secret, b"x").unwrap();
        let picked = PickedFiles::default();
        picked.register(std::slice::from_ref(&picked_file));
        let folders = [documents.clone(), downloads.clone()];

        assert!(readable_when_paired(&picked_file, &picked, &folders));
        assert!(readable_when_paired(
            &documents.join("Eingang").join("a.pdf"),
            &picked,
            &folders
        ));
        assert!(readable_when_paired(
            &downloads.join("1").join("a.png"),
            &picked,
            &folders
        ));
        assert!(!readable_when_paired(&secret, &picked, &folders));
        assert!(!readable_when_paired(
            &documents.join("..").join("Privat").join("geheim.pdf"),
            &picked,
            &folders
        ));
    }

    fn read_as_text(path: &str) -> Result<RecognizedText, String> {
        Ok(RecognizedText {
            supported: true,
            text: fs::read_to_string(path).map_err(|e| e.to_string())?,
        })
    }

    fn fail_to_read(_path: &str) -> Result<RecognizedText, String> {
        Err("Die Texterkennung ist fehlgeschlagen.".to_owned())
    }

    /// A download as `core_download` makes it: a file in a folder of its own.
    fn downloaded(dir: &TempDir, text: &str) -> PathBuf {
        let folder = dir.path().join("server-files").join("1");
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("Eingang-Beleg.png");
        fs::write(&file, text).unwrap();
        file
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn a_pick_that_was_sent_is_read_here_without_a_download() {
        let dir = TempDir::new("ocr-original");
        let original = dir.path().join("scan.png");
        fs::write(&original, "vom Rechner").unwrap();
        let fetched = AtomicBool::new(false);

        let recognized = tauri::async_runtime::block_on(recognize_from_server(
            Some(original),
            || async {
                fetched.store(true, Ordering::SeqCst);
                Err("kein Download".to_owned())
            },
            read_as_text,
        ))
        .unwrap();

        assert_eq!(recognized.text, "vom Rechner");
        assert!(!fetched.load(Ordering::SeqCst));
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn a_file_of_the_server_is_read_from_a_download_that_is_gone_afterwards() {
        let dir = TempDir::new("ocr-download");
        let file = downloaded(&dir, "vom Server");

        let recognized = tauri::async_runtime::block_on(recognize_from_server(
            None,
            || async { Ok(file.clone()) },
            read_as_text,
        ))
        .unwrap();

        assert_eq!(recognized.text, "vom Server");
        assert!(!file.parent().unwrap().exists());
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn a_download_whose_recognition_failed_is_gone_too() {
        let dir = TempDir::new("ocr-download-failed");
        let file = downloaded(&dir, "vom Server");

        let err = tauri::async_runtime::block_on(recognize_from_server(
            None,
            || async { Ok(file.clone()) },
            fail_to_read,
        ))
        .unwrap_err();

        assert!(err.contains("fehlgeschlagen"), "{err}");
        assert!(!file.parent().unwrap().exists());
    }

    #[test]
    fn a_failed_download_is_the_error() {
        let err = tauri::async_runtime::block_on(recognize_from_server(
            None,
            || async { Err("Der Zettel Server ist nicht erreichbar.".to_owned()) },
            read_as_text,
        ));

        if SUPPORTED {
            assert_eq!(err.unwrap_err(), "Der Zettel Server ist nicht erreichbar.");
        } else {
            assert!(!err.unwrap().supported);
        }
    }

    #[test]
    fn a_missing_file_is_an_error_not_an_empty_result() {
        let err = recognize("Z:/does/not/exist.png").unwrap_err();
        assert!(err.contains("nicht gefunden"), "{err}");
    }

    #[cfg(windows)]
    #[test]
    fn pdf_is_detected_by_extension_in_any_case() {
        assert!(is_pdf("C:/Belege/Scan.PDF"));
        assert!(!is_pdf("C:/Belege/Foto.jpg"));
    }

    #[cfg(windows)]
    fn recognize_fixture(name: &str) -> RecognizedText {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("test-fixtures/ocr")
            .join(name);
        recognize(path.to_str().unwrap()).unwrap()
    }

    /// End to end through the OCR engine; needs a German or English OCR
    /// language, which a Windows installation in either language has.
    #[cfg(windows)]
    #[test]
    fn windows_recognizes_a_scanned_pdf_without_text_layer() {
        let recognized = recognize_fixture("rechnung-scan.pdf");
        assert!(recognized.supported);
        assert!(
            recognized.text.contains("Gesamtbetrag"),
            "{}",
            recognized.text
        );
        assert!(
            recognized.text.contains("RE-2026-077"),
            "{}",
            recognized.text
        );
    }

    /// The photo's pixels lie on their side; only its EXIF orientation makes it upright.
    #[cfg(windows)]
    #[test]
    fn windows_recognizes_a_photo_upright_by_its_exif_orientation() {
        let recognized = recognize_fixture("beleg-foto.jpg");
        assert!(
            recognized.text.contains("Gesamtbetrag"),
            "{}",
            recognized.text
        );
    }
}
