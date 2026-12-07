//! The Python sidecar: PDF, ZUGFeRD and XRechnung XML, extraction and bank statements.
//!
//! One process per request, JSON on stdin and stdout (`sidecar/main.py`). What to start is a
//! [`SidecarLaunch`]; the methods named like the Tauri commands build each command's request, so
//! the desktop app's commands and `zettel-host` send the sidecar the same thing.
//!
//! Where the sidecar is found:
//!   - the desktop app: a debug build runs the repository's `sidecar/main.py` (`ZETTEL_PYTHON`,
//!     else the venv in `sidecar/.venv`, else `python`), a release build the frozen
//!     `<resources>/sidecar/zettel-sidecar` (`src/sidecar.rs`);
//!   - `zettel-host` ([`SidecarLaunch::for_host`]): `ZETTEL_SIDECAR` (a frozen sidecar, as for the
//!     CLI), else `<resources>/sidecar/zettel-sidecar`, which is the folder beside the executable
//!     unless `--resources` says otherwise (the server archive and image ship it there), else in a
//!     debug build the repository's, as above.

use std::ffi::OsString;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::Duration;

use serde_json::{json, Value};

use crate::files::{self, PreviewKind};
use crate::process::{background_command, output_within};
use crate::Context;

/// Rendering a large invoice takes seconds; a frozen bundle's first start
/// unpacks itself, which can take far longer on a slow disk.
pub const SIDECAR_TIMEOUT: Duration = Duration::from_secs(120);

/// How often a request is sent while the sidecar does not answer in time. Every request is
/// repeatable (it renders or reads a file). On Windows the pthread layer of the GTK runtime
/// (`libwinpthread`) can spin forever when a thread of Pango's font loading ends, which hung
/// about one render in a hundred with the CPU at 100 %; a new process does not meet it again.
const SIDECAR_ATTEMPTS: u32 = 2;

/// The folder of the frozen sidecar below the resources.
const BUNDLE_DIR: &str = "sidecar";
/// Points `zettel-host` at a frozen sidecar, wherever it lies.
pub const SIDECAR_ENV: &str = "ZETTEL_SIDECAR";
const PYTHON_ENV: &str = "ZETTEL_PYTHON";

/// Where dyld looks for a library that is loaded by name when no path matches.
const MACOS_LIBRARY_PATH_ENV: &str = "DYLD_FALLBACK_LIBRARY_PATH";
/// Homebrew's prefix on Apple Silicon and on Intel, then the system's own, which dyld searches by
/// default and which setting the variable would otherwise drop.
const MACOS_LIBRARY_FOLDERS: [&str; 3] = ["/opt/homebrew/lib", "/usr/local/lib", "/usr/lib"];

fn bundled_executable() -> &'static str {
    if cfg!(windows) {
        "zettel-sidecar.exe"
    } else {
        "zettel-sidecar"
    }
}

/// What to spawn. `program` is the executable; if `script` is Some, it's passed as the first
/// argument (a dev run is `python main.py`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SidecarLaunch {
    program: PathBuf,
    script: Option<PathBuf>,
}

impl SidecarLaunch {
    /// The frozen sidecar of a release: `<resource_dir>/sidecar/zettel-sidecar`.
    pub fn bundled(resource_dir: &Path) -> Result<Self, String> {
        let exe = resource_dir.join(BUNDLE_DIR).join(bundled_executable());
        if !exe.exists() {
            return Err(format!(
                "Bundled sidecar not found at {}. Was the PyInstaller bundle built before packaging?",
                exe.display()
            ));
        }
        Ok(Self {
            program: exe,
            script: None,
        })
    }

    /// The sidecar of a source checkout: Python on `sidecar/main.py` below `project_root`.
    pub fn in_repository(project_root: &Path) -> Result<Self, String> {
        let script = project_root.join("sidecar/main.py");
        if !script.exists() {
            return Err(format!(
                "Sidecar script not found at {}. Did you set up the sidecar/ directory?",
                script.display()
            ));
        }
        Ok(Self {
            program: dev_python(project_root),
            script: Some(script),
        })
    }

    /// The sidecar `zettel-host` starts (lookup order in the module documentation).
    pub fn for_host(ctx: &Context) -> Result<Self, String> {
        Self::for_host_with(ctx, std::env::var_os(SIDECAR_ENV))
    }

    fn for_host_with(ctx: &Context, from_env: Option<OsString>) -> Result<Self, String> {
        if let Some(program) = from_env.filter(|p| !p.is_empty()) {
            return Self::frozen_at(PathBuf::from(program));
        }
        let bundled = match ctx.resource_dir.as_deref() {
            Some(resources) => Self::bundled(resources),
            None => Err(format!(
                "Kein Sidecar gefunden: weder {SIDECAR_ENV} noch ein Ressourcen-Ordner ist gesetzt."
            )),
        };
        match bundled {
            Err(_) if cfg!(debug_assertions) => Self::in_repository(&repository_root()),
            found => found,
        }
    }

    fn frozen_at(program: PathBuf) -> Result<Self, String> {
        if !program.is_file() {
            return Err(format!(
                "{SIDECAR_ENV} zeigt auf {}, das keine Datei ist.",
                program.display()
            ));
        }
        Ok(Self {
            program,
            script: None,
        })
    }

    /// Sends one request and returns the sidecar's answer, which holds `success: false` and an
    /// error when the sidecar could not serve it. Blocks until the answer is in or
    /// [`SIDECAR_TIMEOUT`] has passed; a sidecar that stays silent is ended and the request goes
    /// to a new one once, then it fails with a message. Call it from a blocking thread.
    pub fn call(&self, command: &str, payload: Option<Value>) -> Result<Value, String> {
        self.run(&build_request(command, payload), SIDECAR_TIMEOUT)
    }

    fn run(&self, request: &Value, timeout: Duration) -> Result<Value, String> {
        for _ in 0..SIDECAR_ATTEMPTS {
            if let Some(out) = self.attempt(request, timeout)? {
                return parse_response(
                    &String::from_utf8_lossy(&out.stdout),
                    &String::from_utf8_lossy(&out.stderr),
                    out.status.code(),
                );
            }
        }
        Err(format!(
            "Der PDF-Dienst hat nicht innerhalb von {} Sekunden geantwortet und wurde beendet, auch beim zweiten Versuch.",
            timeout.as_secs()
        ))
    }

    /// One sidecar process for the request; `None` when it was ended for not answering in time.
    fn attempt(&self, request: &Value, timeout: Duration) -> Result<Option<Output>, String> {
        let mut cmd = background_command(&self.program);
        if let Some(script) = &self.script {
            cmd.arg(script);
        }
        prepare_environment(&mut cmd);
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| {
                format!(
                    "Failed to spawn sidecar ({}): {}",
                    self.program.display(),
                    e
                )
            })?;

        // Taking the handle closes stdin once the request is written, which is
        // what tells the sidecar the request is complete.
        let mut stdin = child.stdin.take().ok_or("No stdin handle for sidecar")?;
        let bytes =
            serde_json::to_vec(request).map_err(|e| format!("Could not serialize request: {e}"))?;
        stdin
            .write_all(&bytes)
            .map_err(|e| format!("Could not write to sidecar stdin: {e}"))?;
        drop(stdin);

        output_within(child, timeout).map_err(|e| format!("Sidecar wait failed: {e}"))
    }

    pub fn generate_invoice(&self, payload: Value) -> Result<Value, String> {
        self.call("generate_invoice", Some(payload))
    }

    pub fn generate_offer(&self, payload: Value) -> Result<Value, String> {
        self.call("generate_offer", Some(payload))
    }

    pub fn generate_reminder(&self, payload: Value) -> Result<Value, String> {
        self.call("generate_reminder", Some(payload))
    }

    pub fn generate_xrechnung(&self, payload: Value) -> Result<Value, String> {
        self.call("generate_xrechnung", Some(payload))
    }

    /// Draft PDF of an invoice or offer, marked as a draft and without e-invoice XML. The file is
    /// written to the cache folder at a path chosen here, never to the documents root: the caller
    /// names the document, not the path.
    pub fn generate_pdf_preview(
        &self,
        ctx: &Context,
        kind: PreviewKind,
        id: i64,
        payload: Value,
    ) -> Result<Value, String> {
        self.call(
            "generate_preview",
            Some(preview_payload(ctx, kind, id, payload)?),
        )
    }

    /// The document as one HTML sheet for the on-screen preview; nothing is written to disk.
    pub fn render_document_html(&self, payload: Value) -> Result<Value, String> {
        self.call("render_document_html", Some(payload))
    }

    pub fn extract_zugferd(&self, pdf_path: &str) -> Result<Value, String> {
        self.call("extract_zugferd", Some(json!({ "pdfPath": pdf_path })))
    }

    pub fn extract_text_pdf(&self, pdf_path: &str) -> Result<Value, String> {
        self.call("extract_text_pdf", Some(json!({ "pdfPath": pdf_path })))
    }

    /// A standalone e-invoice XML file (CII or UBL) mapped like an embedded one.
    pub fn extract_einvoice_xml(&self, xml_path: &str) -> Result<Value, String> {
        self.call("extract_einvoice_xml", Some(json!({ "xmlPath": xml_path })))
    }

    /// Invoice fields read from text the operating system recognized in a photo or scan.
    pub fn extract_text_fields(&self, text: &str) -> Result<Value, String> {
        self.call("extract_text_fields", Some(json!({ "text": text })))
    }

    /// The raw Factur-X XML of a PDF, or `{found: false}`; feeds the KoSIT validator.
    pub fn extract_xml_only(&self, pdf_path: &str) -> Result<Value, String> {
        self.call("extract_xml_only", Some(json!({ "pdfPath": pdf_path })))
    }

    pub fn parse_bank_statement(&self, path: &str, format: &str) -> Result<Value, String> {
        self.call(
            "parse_bank_statement",
            Some(json!({ "path": path, "format": format })),
        )
    }
}

/// The environment a sidecar process needs, for the one `run` starts and for a test that starts the
/// sidecar by hand.
pub fn prepare_environment(cmd: &mut Command) {
    if cfg!(target_os = "macos") {
        let current = match std::env::var(MACOS_LIBRARY_PATH_ENV) {
            Ok(path) => Some(path),
            Err(std::env::VarError::NotPresent) => None,
            // Entries that are no text cannot be kept in a text; leave the variable as it is.
            Err(std::env::VarError::NotUnicode(_)) => return,
        };
        cmd.env(
            MACOS_LIBRARY_PATH_ENV,
            macos_library_path(current.as_deref()),
        );
    }
}

/// The `DYLD_FALLBACK_LIBRARY_PATH` a sidecar on macOS is started with: the entries of the
/// environment's value first, then each of Homebrew's and the system's folders that it lacks.
/// WeasyPrint loads Pango, Cairo and gdk-pixbuf by name at run time, which PyInstaller does not
/// bundle, and dyld does not search Homebrew's folder by itself: from a launchd job or a
/// Finder-started app (the desktop app uses this launcher too) the load fails with "cannot load
/// library 'libgobject-2.0-0'". A value that is set is no reason to leave the folder out: `cargo
/// test` sets one of its own, which names the build folders only.
fn macos_library_path(current: Option<&str>) -> String {
    let mut folders: Vec<&str> = current
        .unwrap_or_default()
        .split(':')
        .filter(|folder| !folder.is_empty())
        .collect();
    for folder in MACOS_LIBRARY_FOLDERS {
        if !folders.contains(&folder) {
            folders.push(folder);
        }
    }
    folders.join(":")
}

/// The Python of a source checkout: `ZETTEL_PYTHON`, else the venv in `sidecar/.venv`, else `python`.
pub fn dev_python(project_root: &Path) -> PathBuf {
    if let Ok(p) = std::env::var(PYTHON_ENV) {
        if !p.is_empty() {
            return PathBuf::from(p);
        }
    }
    let venv = if cfg!(windows) {
        project_root.join("sidecar/.venv/Scripts/python.exe")
    } else {
        project_root.join("sidecar/.venv/bin/python")
    };
    if venv.exists() {
        return venv;
    }
    PathBuf::from("python")
}

/// The repository this crate was built from: `src-tauri/core` is two levels below it.
pub(crate) fn repository_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .map_or_else(|| PathBuf::from("."), Path::to_path_buf)
}

/// The request of a preview: the document's payload plus its kind and the file the preview is
/// written to. Both replace what the payload says, so a caller cannot choose where the sidecar
/// writes.
fn preview_payload(
    ctx: &Context,
    kind: PreviewKind,
    id: i64,
    mut payload: Value,
) -> Result<Value, String> {
    let fields = payload
        .as_object_mut()
        .ok_or("The preview payload must be an object.")?;
    let output_path = files::preview_pdf_path(ctx, kind, id)?;
    fields.insert("kind".into(), json!(kind.as_str()));
    fields.insert("outputPath".into(), json!(output_path));
    Ok(payload)
}

fn parse_response(stdout: &str, stderr: &str, exit_code: Option<i32>) -> Result<Value, String> {
    if stdout.trim().is_empty() {
        return Err(format!(
            "Sidecar produced no output. exit={exit_code:?}, stderr=\n{stderr}"
        ));
    }
    serde_json::from_str(stdout.trim()).map_err(|e| {
        format!("Sidecar returned non-JSON. parse_error={e}, stdout=\n{stdout}\nstderr=\n{stderr}")
    })
}

fn build_request(command: &str, payload: Option<Value>) -> Value {
    let mut request = json!({ "command": command });
    if let Some(payload) = payload {
        request["payload"] = payload;
    }
    request
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use crate::Documents;
    use std::fs;

    fn context(root: &Path) -> Context {
        Context {
            data_dir: root.to_path_buf(),
            config_dir: root.to_path_buf(),
            cache_dir: root.join("cache"),
            snapshot_dir: root.join("cache"),
            resource_dir: None,
            database: root.join("zettel.db"),
            documents: Documents::Fixed(root.join("documents")),
        }
    }

    /// A sidecar that answers every request with the request it got.
    fn echoing_sidecar(dir: &Path) -> SidecarLaunch {
        let program = dir.join(if cfg!(windows) { "echo.cmd" } else { "echo.sh" });
        fs::write(
            &program,
            if cfg!(windows) {
                "@more\r\n"
            } else {
                "#!/bin/sh\ncat\n"
            },
        )
        .unwrap();
        make_executable(&program);
        SidecarLaunch {
            program,
            script: None,
        }
    }

    /// A sidecar that outlasts any test.
    fn stalling_sidecar(dir: &Path) -> SidecarLaunch {
        let program = dir.join(if cfg!(windows) {
            "stall.cmd"
        } else {
            "stall.sh"
        });
        let body = if cfg!(windows) {
            "@ping -n 30 127.0.0.1 >nul\r\n"
        } else {
            "#!/bin/sh\nsleep 30\n"
        };
        fs::write(&program, body).unwrap();
        make_executable(&program);
        SidecarLaunch {
            program,
            script: None,
        }
    }

    /// A sidecar that does not answer the first time it is started and echoes after that.
    fn sidecar_that_stalls_once(dir: &Path) -> SidecarLaunch {
        let program = dir.join(if cfg!(windows) { "once.cmd" } else { "once.sh" });
        let body = if cfg!(windows) {
            "@if exist \"%~dp0asked\" (more) else (type nul > \"%~dp0asked\" & ping -n 30 127.0.0.1 >nul)\r\n"
        } else {
            "#!/bin/sh\nmarker=\"$(dirname \"$0\")/asked\"\nif [ -e \"$marker\" ]; then cat; else : > \"$marker\"; sleep 30; fi\n"
        };
        fs::write(&program, body).unwrap();
        make_executable(&program);
        SidecarLaunch {
            program,
            script: None,
        }
    }

    #[cfg(unix)]
    fn make_executable(path: &Path) {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(not(unix))]
    fn make_executable(_path: &Path) {}

    fn frozen_sidecar_in(resources: &Path) -> PathBuf {
        let exe = resources.join("sidecar").join(bundled_executable());
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::write(&exe, b"").unwrap();
        exe
    }

    #[test]
    fn request_carries_command_and_payload() {
        let request = build_request("generate_invoice", Some(json!({ "id": 1 })));
        assert_eq!(
            request,
            json!({ "command": "generate_invoice", "payload": { "id": 1 } })
        );
    }

    #[test]
    fn ping_request_has_no_payload() {
        assert_eq!(build_request("ping", None), json!({ "command": "ping" }));
    }

    #[test]
    fn response_is_parsed_from_trimmed_stdout() {
        let response = parse_response("  {\"ok\": true}\n", "warning", Some(0)).unwrap();
        assert_eq!(response, json!({ "ok": true }));
    }

    #[test]
    fn empty_stdout_reports_exit_code_and_stderr() {
        let err = parse_response("\n", "boom", Some(3)).unwrap_err();
        assert!(
            err.contains("exit=Some(3)") && err.contains("boom"),
            "{err}"
        );
    }

    #[test]
    fn non_json_stdout_reports_stdout_and_stderr() {
        let err = parse_response("Traceback", "oops", Some(1)).unwrap_err();
        assert!(
            err.contains("non-JSON") && err.contains("Traceback") && err.contains("oops"),
            "{err}"
        );
    }

    #[test]
    fn each_command_sends_the_request_the_sidecar_reads() {
        let dir = TempDir::new("sidecar-requests");
        let sidecar = echoing_sidecar(dir.path());
        let payload = json!({ "invoice": { "number": "RE-1" } });
        let sent = |response: Result<Value, String>| response.unwrap();

        assert_eq!(
            sent(sidecar.generate_invoice(payload.clone())),
            json!({ "command": "generate_invoice", "payload": payload })
        );
        assert_eq!(
            sent(sidecar.generate_offer(payload.clone()))["command"],
            "generate_offer"
        );
        assert_eq!(
            sent(sidecar.generate_reminder(payload.clone()))["command"],
            "generate_reminder"
        );
        assert_eq!(
            sent(sidecar.generate_xrechnung(payload.clone()))["command"],
            "generate_xrechnung"
        );
        assert_eq!(
            sent(sidecar.render_document_html(payload.clone()))["command"],
            "render_document_html"
        );
        assert_eq!(
            sent(sidecar.extract_zugferd("a.pdf")),
            json!({ "command": "extract_zugferd", "payload": { "pdfPath": "a.pdf" } })
        );
        assert_eq!(
            sent(sidecar.extract_text_pdf("a.pdf")),
            json!({ "command": "extract_text_pdf", "payload": { "pdfPath": "a.pdf" } })
        );
        assert_eq!(
            sent(sidecar.extract_xml_only("a.pdf")),
            json!({ "command": "extract_xml_only", "payload": { "pdfPath": "a.pdf" } })
        );
        assert_eq!(
            sent(sidecar.extract_einvoice_xml("a.xml")),
            json!({ "command": "extract_einvoice_xml", "payload": { "xmlPath": "a.xml" } })
        );
        assert_eq!(
            sent(sidecar.extract_text_fields("Rechnung 1")),
            json!({ "command": "extract_text_fields", "payload": { "text": "Rechnung 1" } })
        );
        assert_eq!(
            sent(sidecar.parse_bank_statement("k.xml", "auto")),
            json!({ "command": "parse_bank_statement", "payload": { "path": "k.xml", "format": "auto" } })
        );
    }

    #[test]
    fn a_preview_is_written_where_the_host_says_whatever_the_payload_asks() {
        let dir = TempDir::new("sidecar-preview");
        let ctx = context(dir.path());
        let payload = json!({ "invoice": {}, "outputPath": "/etc/cron.d/x", "kind": "offer" });

        let request = preview_payload(&ctx, PreviewKind::Invoice, 7, payload).unwrap();

        let output = PathBuf::from(request["outputPath"].as_str().unwrap());
        assert_eq!(request["kind"], "invoice");
        assert_eq!(output.parent().unwrap(), ctx.cache_dir.join("pdf-preview"));
        assert!(output
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("Vorschau-Rechnung-7"));
        assert!(request["invoice"].is_object());
    }

    #[test]
    fn a_preview_payload_must_be_an_object() {
        let dir = TempDir::new("sidecar-preview-shape");
        let err =
            preview_payload(&context(dir.path()), PreviewKind::Offer, 1, json!([1])).unwrap_err();
        assert_eq!(err, "The preview payload must be an object.");
    }

    #[test]
    fn a_sidecar_that_does_not_answer_in_time_is_ended_with_a_message() {
        let dir = TempDir::new("sidecar-timeout");
        let sidecar = stalling_sidecar(dir.path());

        let err = sidecar
            .run(&build_request("ping", None), Duration::from_millis(300))
            .unwrap_err();

        assert!(
            err.starts_with("Der PDF-Dienst hat nicht innerhalb von"),
            "{err}"
        );
    }

    #[test]
    fn a_sidecar_that_stays_silent_twice_fails_after_the_second_attempt() {
        let dir = TempDir::new("sidecar-timeout-twice");
        let sidecar = stalling_sidecar(dir.path());

        let err = sidecar
            .run(&build_request("ping", None), Duration::from_millis(300))
            .unwrap_err();

        assert!(err.ends_with("auch beim zweiten Versuch."), "{err}");
    }

    #[test]
    fn a_request_the_sidecar_left_unanswered_goes_to_a_new_process() {
        let dir = TempDir::new("sidecar-timeout-once");
        let sidecar = sidecar_that_stalls_once(dir.path());

        let answer = sidecar
            .run(&build_request("ping", None), Duration::from_secs(3))
            .unwrap();

        assert_eq!(answer, json!({ "command": "ping" }));
    }

    #[test]
    fn a_sidecar_that_cannot_start_names_its_program() {
        let sidecar = SidecarLaunch {
            program: PathBuf::from("/no/such/zettel-sidecar"),
            script: None,
        };
        let err = sidecar.call("ping", None).unwrap_err();
        assert!(
            err.contains("Failed to spawn sidecar (/no/such/zettel-sidecar)"),
            "{err}"
        );
    }

    #[test]
    fn the_host_takes_the_environment_first_then_the_sidecar_beside_it() {
        let dir = TempDir::new("sidecar-lookup");
        let frozen = frozen_sidecar_in(dir.path());
        let elsewhere = dir.path().join("elsewhere-sidecar");
        fs::write(&elsewhere, b"").unwrap();
        let mut ctx = context(dir.path());
        ctx.resource_dir = Some(dir.path().to_path_buf());

        let beside = SidecarLaunch::for_host_with(&ctx, None).unwrap();
        let from_env =
            SidecarLaunch::for_host_with(&ctx, Some(elsewhere.clone().into_os_string())).unwrap();

        assert_eq!(beside.program, frozen);
        assert_eq!(from_env.program, elsewhere);
        assert_eq!(beside.script, None);
    }

    #[test]
    fn an_environment_value_that_is_no_file_is_refused() {
        let dir = TempDir::new("sidecar-lookup-env");
        let missing = dir.path().join("nowhere");
        let err =
            SidecarLaunch::for_host_with(&context(dir.path()), Some(missing.into_os_string()))
                .unwrap_err();
        assert!(err.contains("ZETTEL_SIDECAR zeigt auf"), "{err}");
    }

    #[test]
    fn a_release_host_without_a_sidecar_says_where_it_looked() {
        let dir = TempDir::new("sidecar-lookup-missing");
        let mut ctx = context(dir.path());
        ctx.resource_dir = Some(dir.path().to_path_buf());

        let err = SidecarLaunch::bundled(ctx.resource_dir.as_deref().unwrap()).unwrap_err();

        assert!(err.contains("Bundled sidecar not found at"), "{err}");
        assert!(err.contains(bundled_executable()), "{err}");
    }

    #[test]
    fn a_sidecar_on_macos_finds_homebrews_libraries_whatever_the_environment_sets() {
        let fallback = "/opt/homebrew/lib:/usr/local/lib:/usr/lib";
        assert_eq!(macos_library_path(None), fallback);
        assert_eq!(macos_library_path(Some("")), fallback);
        // What `cargo test` sets on macOS: its own folders, Homebrew's missing.
        assert_eq!(
            macos_library_path(Some(
                "/work/target/debug:/Users/x/lib:/usr/local/lib:/usr/lib"
            )),
            "/work/target/debug:/Users/x/lib:/usr/local/lib:/usr/lib:/opt/homebrew/lib"
        );
        assert_eq!(
            macos_library_path(Some("/custom/lib")),
            "/custom/lib:/opt/homebrew/lib:/usr/local/lib:/usr/lib"
        );
        assert_eq!(
            macos_library_path(Some("/usr/lib:/opt/homebrew/lib:/usr/local/lib")),
            "/usr/lib:/opt/homebrew/lib:/usr/local/lib"
        );
    }

    #[test]
    fn the_repository_sidecar_is_the_one_in_the_checkout() {
        let launch = SidecarLaunch::in_repository(&repository_root()).unwrap();
        assert!(launch.script.unwrap().ends_with("sidecar/main.py"));
    }
}
