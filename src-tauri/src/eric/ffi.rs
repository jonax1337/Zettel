//! Binding to ERiC, the ELSTER library of the tax administration, loaded at
//! runtime from a directory outside the repository (see `docs/elster-eric.md`).
//! Only the single-threaded API is used; callers serialise every call through
//! the mutex in `super`.

use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::Path;

use libloading::Library;

pub const ERIC_OK: c_int = 0;
pub const ERIC_CRYPT_E_PIN_WRONG: c_int = 610_201_106;
pub const ERIC_CRYPT_E_PIN_LOCKED: c_int = 610_201_107;

pub const ERIC_VALIDIERE: u32 = 1 << 1;
pub const ERIC_SENDE: u32 = 1 << 2;
pub const ERIC_DRUCKE: u32 = 1 << 5;
pub const ERIC_PRUEFE_HINWEISE: u32 = 1 << 7;

const PRINT_PARAMS_VERSION: u32 = 4;
const CRYPTO_PARAMS_VERSION: u32 = 3;

type BufferHandle = *mut c_void;
type CertHandle = u32;
type PdfCallback = unsafe extern "system" fn(*const c_char, *const u8, u32, *mut c_void) -> c_int;

#[repr(C)]
struct PrintParams {
    version: u32,
    vorschau: u32,
    duplex_druck: u32,
    pdf_name: *const c_char,
    fuss_text: *const c_char,
    pdf_callback: Option<PdfCallback>,
    pdf_callback_benutzerdaten: *mut c_void,
}

#[repr(C)]
struct CryptoParams {
    version: u32,
    zertifikat_handle: CertHandle,
    pin: *const c_char,
}

type FnInitialisiere = unsafe extern "system" fn(*const c_char, *const c_char) -> c_int;
type FnBeende = unsafe extern "system" fn() -> c_int;
type FnBearbeiteVorgang = unsafe extern "system" fn(
    *const c_char,
    *const c_char,
    u32,
    *const PrintParams,
    *const CryptoParams,
    BufferHandle,
    BufferHandle,
) -> c_int;
type FnPufferErzeugen = unsafe extern "system" fn() -> BufferHandle;
type FnPufferInhalt = unsafe extern "system" fn(BufferHandle) -> *const c_char;
type FnPufferFreigeben = unsafe extern "system" fn(BufferHandle) -> c_int;
type FnHoleFehlerText = unsafe extern "system" fn(c_int, BufferHandle) -> c_int;
type FnZertifikatAusBytes =
    unsafe extern "system" fn(*mut CertHandle, *const u8, u32, *const c_char) -> c_int;
type FnCloseCertificate = unsafe extern "system" fn(CertHandle) -> c_int;

/// An initialised ERiC. The function pointers stay valid while `_library`
/// lives, which is as long as this value.
pub struct Eric {
    initialisiere: FnInitialisiere,
    beende: FnBeende,
    bearbeite_vorgang: FnBearbeiteVorgang,
    puffer_erzeugen: FnPufferErzeugen,
    puffer_inhalt: FnPufferInhalt,
    puffer_freigeben: FnPufferFreigeben,
    hole_fehler_text: FnHoleFehlerText,
    zertifikat_aus_bytes: FnZertifikatAusBytes,
    close_certificate: FnCloseCertificate,
    _library: Library,
}

/// What ERiC answered: its code, the return buffer (plausibility errors and
/// hints as XML) and, after a send, the server's answer.
pub struct Outcome {
    pub code: c_int,
    pub details: String,
    pub server_response: Option<String>,
    pub protocol_pdf: Option<Vec<u8>>,
}

/// Credentials for a send: the PKCS#12 file's bytes and its PIN. The caller
/// owns (and wipes) both; ERiC only borrows them for the call.
pub struct Credentials<'a> {
    pub pkcs12: &'a [u8],
    pub pin: &'a CStr,
}

impl Eric {
    /// Loads `ericapi` from `dir` the way the ERiC manual (ch. 4.2) asks and
    /// initialises it with the plugins below `dir` and the log in `log_dir`.
    pub fn load(dir: &Path, log_dir: &Path) -> Result<Self, String> {
        let library = open_library(&dir.join(library_file_name()))?;
        // SAFETY: the symbols are the documented ERiC API functions with the
        // signatures declared above (ericapi.h, ERiC 44).
        let eric = unsafe {
            Eric {
                initialisiere: symbol(&library, b"EricInitialisiere\0")?,
                beende: symbol(&library, b"EricBeende\0")?,
                bearbeite_vorgang: symbol(&library, b"EricBearbeiteVorgang\0")?,
                puffer_erzeugen: symbol(&library, b"EricRueckgabepufferErzeugen\0")?,
                puffer_inhalt: symbol(&library, b"EricRueckgabepufferInhalt\0")?,
                puffer_freigeben: symbol(&library, b"EricRueckgabepufferFreigeben\0")?,
                hole_fehler_text: symbol(&library, b"EricHoleFehlerText\0")?,
                zertifikat_aus_bytes: symbol(&library, b"EricZertifikatOeffnenAusBytes\0")?,
                close_certificate: symbol(&library, b"EricCloseHandleToCertificate\0")?,
                _library: library,
            }
        };
        let plugin_dir = native_path(dir)?;
        let log_dir = native_path(log_dir)?;
        // SAFETY: both arguments are NUL-terminated paths that outlive the call.
        let code = unsafe { (eric.initialisiere)(plugin_dir.as_ptr(), log_dir.as_ptr()) };
        if code != ERIC_OK {
            return Err(format!("ERiC ließ sich nicht starten (Fehler {code})."));
        }
        Ok(eric)
    }

    /// Ends ERiC; the manual asks for this before the library is unloaded.
    pub fn shutdown(self) {
        // SAFETY: ERiC was initialised in `load` and is not used afterwards.
        unsafe { (self.beende)() };
    }

    /// The text ERiC gives for one of its codes.
    pub fn error_text(&self, code: c_int) -> String {
        let Ok(buffer) = Buffer::new(self) else {
            return format!("ERiC-Fehler {code}");
        };
        // SAFETY: the buffer handle is valid until `buffer` drops.
        unsafe { (self.hole_fehler_text)(code, buffer.handle) };
        buffer.text()
    }

    /// Runs `EricBearbeiteVorgang`. With credentials it validates, sends and
    /// prints the transmission protocol, without only validates (with hints).
    pub fn process(
        &self,
        document: &str,
        data_type_version: &str,
        credentials: Option<Credentials>,
    ) -> Result<Outcome, String> {
        let document = CString::new(document).map_err(|_| "Datensatz enthält ein NUL-Zeichen.")?;
        let version = CString::new(data_type_version).map_err(|_| "Ungültige Datenartversion.")?;
        let details = Buffer::new(self)?;
        let Some(credentials) = credentials else {
            // SAFETY: all pointers are valid for the call; no print or crypto parameters.
            let code = unsafe {
                (self.bearbeite_vorgang)(
                    document.as_ptr(),
                    version.as_ptr(),
                    ERIC_VALIDIERE | ERIC_PRUEFE_HINWEISE,
                    std::ptr::null(),
                    std::ptr::null(),
                    details.handle,
                    std::ptr::null_mut(),
                )
            };
            return Ok(Outcome {
                code,
                details: details.text(),
                server_response: None,
                protocol_pdf: None,
            });
        };

        let certificate = Certificate::open(self, credentials.pkcs12, credentials.pin)?;
        let server_response = Buffer::new(self)?;
        let mut pdf: Option<Vec<u8>> = None;
        let pdf_name = CString::new("protokoll.pdf").expect("literal without NUL");
        let print = PrintParams {
            version: PRINT_PARAMS_VERSION,
            vorschau: 0,
            duplex_druck: 0,
            pdf_name: pdf_name.as_ptr(),
            fuss_text: std::ptr::null(),
            pdf_callback: Some(collect_pdf),
            pdf_callback_benutzerdaten: (&mut pdf as *mut Option<Vec<u8>>).cast(),
        };
        let crypto = CryptoParams {
            version: CRYPTO_PARAMS_VERSION,
            zertifikat_handle: certificate.handle,
            pin: credentials.pin.as_ptr(),
        };
        // SAFETY: every pointer outlives the call; `collect_pdf` writes only
        // into `pdf`, which the callback data points to.
        let code = unsafe {
            (self.bearbeite_vorgang)(
                document.as_ptr(),
                version.as_ptr(),
                ERIC_VALIDIERE | ERIC_SENDE | ERIC_DRUCKE,
                &print,
                &crypto,
                details.handle,
                server_response.handle,
            )
        };
        Ok(Outcome {
            code,
            details: details.text(),
            server_response: Some(server_response.text()).filter(|text| !text.is_empty()),
            protocol_pdf: pdf,
        })
    }
}

/// ERiC hands the protocol PDF to this callback instead of writing a file, so
/// no path in the ANSI codepage is needed for it.
unsafe extern "system" fn collect_pdf(
    _name: *const c_char,
    data: *const u8,
    size: u32,
    user_data: *mut c_void,
) -> c_int {
    if data.is_null() || user_data.is_null() {
        return 1;
    }
    let target = &mut *user_data.cast::<Option<Vec<u8>>>();
    *target = Some(std::slice::from_raw_parts(data, size as usize).to_vec());
    0
}

struct Buffer<'a> {
    eric: &'a Eric,
    handle: BufferHandle,
}

impl<'a> Buffer<'a> {
    fn new(eric: &'a Eric) -> Result<Self, String> {
        // SAFETY: plain constructor of the ERiC API.
        let handle = unsafe { (eric.puffer_erzeugen)() };
        if handle.is_null() {
            return Err("ERiC konnte keinen Rückgabepuffer anlegen.".into());
        }
        Ok(Buffer { eric, handle })
    }

    fn text(&self) -> String {
        // SAFETY: the handle is valid; ERiC returns a NUL-terminated UTF-8 string.
        let content = unsafe { (self.eric.puffer_inhalt)(self.handle) };
        if content.is_null() {
            return String::new();
        }
        unsafe { CStr::from_ptr(content) }
            .to_string_lossy()
            .into_owned()
    }
}

impl Drop for Buffer<'_> {
    fn drop(&mut self) {
        // SAFETY: the handle came from EricRueckgabepufferErzeugen and is freed once.
        unsafe { (self.eric.puffer_freigeben)(self.handle) };
    }
}

struct Certificate<'a> {
    eric: &'a Eric,
    handle: CertHandle,
}

impl<'a> Certificate<'a> {
    fn open(eric: &'a Eric, pkcs12: &[u8], pin: &CStr) -> Result<Self, String> {
        let size = u32::try_from(pkcs12.len()).map_err(|_| "Die Zertifikatsdatei ist zu groß.")?;
        let mut handle: CertHandle = 0;
        // SAFETY: `pkcs12` and `pin` are valid for the call; `handle` is written by ERiC.
        let code = unsafe {
            (eric.zertifikat_aus_bytes)(&mut handle, pkcs12.as_ptr(), size, pin.as_ptr())
        };
        match code {
            ERIC_OK => Ok(Certificate { eric, handle }),
            ERIC_CRYPT_E_PIN_WRONG => Err("Die PIN passt nicht zur Zertifikatsdatei.".into()),
            ERIC_CRYPT_E_PIN_LOCKED => Err("Die Zertifikatsdatei ist gesperrt.".into()),
            other => Err(format!(
                "Die Zertifikatsdatei ließ sich nicht öffnen: {}",
                eric.error_text(other)
            )),
        }
    }
}

impl Drop for Certificate<'_> {
    fn drop(&mut self) {
        // SAFETY: the handle came from EricZertifikatOeffnenAusBytes and is closed once.
        unsafe { (self.eric.close_certificate)(self.handle) };
    }
}

/// SAFETY: `T` must be the function pointer type of the symbol `name`.
unsafe fn symbol<T: Copy>(library: &Library, name: &[u8]) -> Result<T, String> {
    library
        .get::<T>(name)
        .map(|symbol| *symbol)
        .map_err(|e| format!("ERiC-Funktion fehlt: {e}"))
}

#[cfg(windows)]
pub fn library_file_name() -> &'static str {
    "ericapi.dll"
}

#[cfg(target_os = "macos")]
pub fn library_file_name() -> &'static str {
    "libericapi.dylib"
}

#[cfg(all(unix, not(target_os = "macos")))]
pub fn library_file_name() -> &'static str {
    "libericapi.so"
}

/// Windows: absolute path, dependencies searched only beside `ericapi.dll`
/// and in System32 (manual ch. 4.2.1).
#[cfg(windows)]
fn open_library(path: &Path) -> Result<Library, String> {
    use libloading::os::windows::{
        Library as WindowsLibrary, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32,
    };
    // SAFETY: loading ERiC runs its initialisers, which have no preconditions.
    unsafe {
        WindowsLibrary::load_with_flags(
            path,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
        )
    }
    .map(Library::from)
    .map_err(|e| format!("ERiC ließ sich nicht laden: {e}"))
}

/// Linux and macOS: `RTLD_GLOBAL` is mandatory, without it ERiC can crash
/// (manual ch. 4.2.2 and 4.2.3).
#[cfg(unix)]
fn open_library(path: &Path) -> Result<Library, String> {
    use libloading::os::unix::{Library as UnixLibrary, RTLD_GLOBAL, RTLD_NOW};
    // SAFETY: loading ERiC runs its initialisers, which have no preconditions.
    unsafe { UnixLibrary::open(Some(path), RTLD_NOW | RTLD_GLOBAL) }
        .map(Library::from)
        .map_err(|e| format!("ERiC ließ sich nicht laden: {e}"))
}

/// Paths go to ERiC in the ANSI codepage on Windows (manual ch. 5.3.3.1).
#[cfg(windows)]
pub fn native_path(path: &Path) -> Result<CString, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::Globalization::{WideCharToMultiByte, CP_ACP, WC_NO_BEST_FIT_CHARS};

    let wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    let unsupported = || format!("ERiC kann den Pfad nicht verarbeiten: {}", path.display());
    let mut used_default = windows::core::BOOL::default();
    // SAFETY: `wide` is a valid UTF-16 slice; the first call only measures.
    let len = unsafe {
        WideCharToMultiByte(
            CP_ACP,
            WC_NO_BEST_FIT_CHARS,
            &wide,
            None,
            windows::core::PCSTR::null(),
            Some(&mut used_default),
        )
    };
    if len <= 0 || used_default.as_bool() {
        return Err(unsupported());
    }
    let mut bytes = vec![0u8; len as usize];
    // SAFETY: `bytes` has the measured length.
    let written = unsafe {
        WideCharToMultiByte(
            CP_ACP,
            WC_NO_BEST_FIT_CHARS,
            &wide,
            Some(&mut bytes),
            windows::core::PCSTR::null(),
            None,
        )
    };
    if written != len {
        return Err(unsupported());
    }
    CString::new(bytes).map_err(|_| unsupported())
}

/// Linux uses the file system's locale, normally UTF-8. macOS wants the
/// decomposed form of UTF-8; Zettel's own paths are ASCII there.
#[cfg(unix)]
pub fn native_path(path: &Path) -> Result<CString, String> {
    use std::os::unix::ffi::OsStrExt;
    CString::new(path.as_os_str().as_bytes())
        .map_err(|_| format!("ERiC kann den Pfad nicht verarbeiten: {}", path.display()))
}
