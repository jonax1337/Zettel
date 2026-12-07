//! KoSIT Validator integration. Spawns `java -jar` against the bundled validator and its
//! XRechnung scenarios, parses the report XML and returns a structured result the UI can render.
//!
//! The desktop app's commands and `zettel-host` call these functions with their [`Context`].
//!
//! Where the tools are found (the validator in `kosit-validator/`, the jlink-minimized JRE in
//! `jre/`), first match wins:
//!   1. a debug build: the repository's `tools/` (`tools/download-validator.sh`, `tools/build-jre.sh`);
//!   2. the bundled resources: the desktop app's resource folder, or the folder `zettel-host`
//!      runs from (the server archive and image put the two folders beside it).
//!
//! Without a bundled JRE a `java` on the PATH is used; without a validator the status says that
//! it is not installed and a validation fails with the place where it was expected.
//!
//! NOTE: on Windows `resource_dir()` returns a *verbatim* path (`\\?\C:\…`). The JVM cannot open a
//! JAR handed to it as a `\\?\`-prefixed argument, so the paths found are run through `simplify()`
//! before they reach the `java` process.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;

use crate::paths::simplify;
use crate::process::{background_command, output_within};
use crate::sidecar::{repository_root, SidecarLaunch};
use crate::Context;

const VALIDATOR_FOLDER: &str = "kosit-validator";
const JRE_FOLDER: &str = "jre";
const VALIDATOR_JAR: &str = "validator.jar";
const SCENARIOS_FILE: &str = "scenarios.xml";
const REPORT_SUFFIX: &str = "-report.xml";
const SEVERITY_ERROR: &str = "error";
const SEVERITY_WARNING: &str = "warning";
const SEVERITY_INFO: &str = "info";
/// The folder in the cache where a validation works; `zettel-host` keeps devices out of it.
pub const WORK_ROOT_DIR: &str = "zettel-validator";
const RUN_DIR_PREFIX: &str = "run-";
/// A crashed run's dir stays this long before the next run removes it.
const STALE_RUN_AGE: Duration = Duration::from_secs(60 * 60);
const EXTRACTED_XML_FILE: &str = "rechnung.xml";
/// Where a validator that is not installed is expected: below the app data.
const FALLBACK_VALIDATOR_FOLDER: &str = "validator";
/// The JVM start plus the Schematron run take a few seconds; far longer
/// means the validator hangs.
const VALIDATOR_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Serialize)]
pub struct ValidationFinding {
    pub severity: String,
    pub code: Option<String>,
    pub message: String,
    pub location: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ValidationReport {
    pub valid: bool,
    pub scenario: Option<String>,
    pub findings: Vec<ValidationFinding>,
}

#[derive(Debug, Serialize)]
pub struct ValidatorStatus {
    pub installed: bool,
    pub validator_dir: String,
    pub has_java: bool,
    pub java_version: Option<String>,
}

/// The folders that may hold `kosit-validator/` and `jre/`, best first.
fn tool_roots(ctx: &Context) -> Vec<PathBuf> {
    let repository_tools = cfg!(debug_assertions).then(|| repository_root().join("tools"));
    repository_tools
        .into_iter()
        .chain(ctx.resource_dir.clone())
        .collect()
}

fn find_validator_dir(roots: &[PathBuf]) -> Option<PathBuf> {
    roots
        .iter()
        .map(|root| root.join(VALIDATOR_FOLDER))
        .find(|dir| dir.join(VALIDATOR_JAR).exists())
        .map(simplify)
}

fn find_java(roots: &[PathBuf]) -> Option<PathBuf> {
    let exe = if cfg!(windows) { "java.exe" } else { "java" };
    roots
        .iter()
        .map(|root| root.join(JRE_FOLDER).join("bin").join(exe))
        .find(|java| java.exists())
        .map(simplify)
}

fn resolve_validator_dir(ctx: &Context) -> PathBuf {
    find_validator_dir(&tool_roots(ctx))
        .unwrap_or_else(|| ctx.data_dir.join(FALLBACK_VALIDATOR_FOLDER))
}

/// The bundled JRE's Java, else the `java` on the PATH.
fn resolve_java(ctx: &Context) -> PathBuf {
    find_java(&tool_roots(ctx)).unwrap_or_else(|| PathBuf::from("java"))
}

fn detect_java_at(java: &Path) -> Option<String> {
    let out = background_command(java).arg("-version").output().ok()?;
    // `java -version` writes to stderr.
    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    combined.lines().next().map(|s| s.trim().to_string())
}

pub fn validator_status(ctx: &Context) -> ValidatorStatus {
    let dir = resolve_validator_dir(ctx);
    let installed = dir.join(VALIDATOR_JAR).exists() && dir.join(SCENARIOS_FILE).exists();
    let java = detect_java_at(&resolve_java(ctx));
    ValidatorStatus {
        installed,
        validator_dir: dir.to_string_lossy().into_owned(),
        has_java: java.is_some(),
        java_version: java,
    }
}

pub fn validate_einvoice_xml(ctx: &Context, xml_path: &str) -> Result<ValidationReport, String> {
    let input = Path::new(xml_path);
    if !input.exists() {
        return Err(format!("Eingabedatei nicht gefunden: {xml_path}"));
    }
    validate_in(ctx, input, &RunDir::create(ctx)?)
}

/// Validates the XML embedded in a PDF; `sidecar` reads it out.
pub fn validate_einvoice_pdf(
    ctx: &Context,
    sidecar: &SidecarLaunch,
    pdf_path: &str,
) -> Result<ValidationReport, String> {
    let extract = sidecar.extract_xml_only(pdf_path)?;
    let found = extract
        .get("found")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !found {
        return Err("PDF enthält kein Factur-X/ZUGFeRD-XML — Validierung nicht möglich.".into());
    }
    let xml = extract
        .get("xml")
        .and_then(|v| v.as_str())
        .ok_or("Sidecar lieferte kein XML zurück.")?;

    let run_dir = RunDir::create(ctx)?;
    let input = run_dir.0.join(EXTRACTED_XML_FILE);
    fs::write(&input, xml).map_err(|e| format!("tmp write: {e}"))?;
    validate_in(ctx, &input, &run_dir)
}

/// Runs the validator on `input`, writing its report into `run_dir`.
fn validate_in(ctx: &Context, input: &Path, run_dir: &RunDir) -> Result<ValidationReport, String> {
    let dir = resolve_validator_dir(ctx);
    let jar = dir.join(VALIDATOR_JAR);
    let scenarios = dir.join(SCENARIOS_FILE);
    if !jar.exists() || !scenarios.exists() {
        return Err(format!(
            "Validator nicht installiert. Erwartet: {}",
            dir.display()
        ));
    }

    let run = ValidatorRun {
        java: resolve_java(ctx),
        jar,
        scenarios,
        repository: dir,
        work_dir: run_dir.0.clone(),
    };
    let stderr = run.execute(input)?;

    // Validator returns non-zero on rejected input but still writes a report.
    let report_path = find_report(&run.work_dir, input)
        .ok_or_else(|| format!("Kein Report gefunden. stderr: {stderr}"))?;
    let xml = fs::read_to_string(&report_path).map_err(|e| format!("read report: {e}"))?;
    Ok(parse_report(&xml))
}

/// A work dir of its own per validation, so parallel runs never read each
/// other's input or report. Removed with everything in it when dropped.
///
/// It lies in the app's cache folder, not in the shared temp folder: the invoice XML is
/// customer data, and in `/tmp` another user could read it or create the folder first.
struct RunDir(PathBuf);

impl RunDir {
    fn create(ctx: &Context) -> Result<Self, String> {
        Self::create_in(&ctx.cache_dir.join(WORK_ROOT_DIR), STALE_RUN_AGE)
    }

    fn create_in(root: &Path, stale_after: Duration) -> Result<Self, String> {
        private_dir_builder(true)
            .create(root)
            .map_err(|e| format!("tmpdir: {e}"))?;
        remove_stale_runs(root, stale_after);
        let dir = root.join(format!("{RUN_DIR_PREFIX}{:016x}", random_u64()));
        make_private_dir(&dir)?;
        Ok(Self(dir))
    }
}

/// Removes the run dirs in `root` that are older than `max_age`: a crash or a kill leaves its dir
/// behind, and it holds the invoice XML of a customer. A run lasts `VALIDATOR_TIMEOUT` at most, so
/// no dir of a running validation is that old. Failing to remove one is not an error of this run.
fn remove_stale_runs(root: &Path, max_age: Duration) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let is_run = entry
            .file_name()
            .to_string_lossy()
            .starts_with(RUN_DIR_PREFIX);
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        let age = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok());
        if is_run && is_dir && age.is_some_and(|age| age >= max_age) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// Creates `dir` for this process alone and fails when it already exists, so a folder
/// somebody else made beforehand is never used.
fn make_private_dir(dir: &Path) -> Result<(), String> {
    private_dir_builder(false)
        .create(dir)
        .map_err(|e| format!("tmpdir: {e}"))
}

fn private_dir_builder(recursive: bool) -> fs::DirBuilder {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(recursive);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder
}

/// 64 random bits from the standard library's per-instance hasher seed, which is why
/// the name of a run dir cannot be guessed.
fn random_u64() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    std::collections::hash_map::RandomState::new()
        .build_hasher()
        .finish()
}

impl Drop for RunDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct ValidatorRun {
    java: PathBuf,
    jar: PathBuf,
    scenarios: PathBuf,
    repository: PathBuf,
    work_dir: PathBuf,
}

impl ValidatorRun {
    /// Runs the validator on `input` and returns its stderr.
    fn execute(&self, input: &Path) -> Result<String, String> {
        // KoSIT prüft `FileInputStream.available()` um stdin-Pipe-Mode zu erkennen.
        // Auf Windows wirft `available()` für character devices (Console-Handle,
        // NUL) eine `IOException: Unzulässige Funktion` — `Stdio::null()` reicht
        // also nicht. Wir reichen eine leere reguläre Datei rein: disk-type ist
        // pollbar, `available()` liefert sauber 0, `isPiped()` wird false.
        let empty_stdin = self.work_dir.join("empty-stdin");
        fs::write(&empty_stdin, b"").map_err(|e| format!("empty stdin write: {e}"))?;
        let stdin_file =
            fs::File::open(&empty_stdin).map_err(|e| format!("empty stdin open: {e}"))?;

        let child = background_command(&self.java)
            .arg("-jar")
            .arg(&self.jar)
            .arg("-s")
            .arg(&self.scenarios)
            .arg("-r")
            .arg(&self.repository)
            .arg("-o")
            .arg(&self.work_dir)
            .arg(input)
            .stdin(Stdio::from(stdin_file))
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Konnte Java nicht starten ({e}). Ist eine JRE installiert?"))?;
        let output = output_within(child, VALIDATOR_TIMEOUT)
            .map_err(|e| format!("Validator wait failed: {e}"))?
            .ok_or_else(|| {
                format!(
                    "Die E-Rechnungs-Validierung hat nicht innerhalb von {} Sekunden geantwortet und wurde abgebrochen.",
                    VALIDATOR_TIMEOUT.as_secs()
                )
            })?;
        Ok(String::from_utf8_lossy(&output.stderr).into_owned())
    }
}

fn is_report_file(path: &Path) -> bool {
    path.to_string_lossy().ends_with(REPORT_SUFFIX)
}

fn find_report(out_dir: &Path, input: &Path) -> Option<PathBuf> {
    let stem = input.file_stem()?.to_string_lossy().into_owned();
    let candidate = out_dir.join(format!("{stem}{REPORT_SUFFIX}"));
    if candidate.exists() {
        return Some(candidate);
    }
    // Fallback: newest *-report.xml in dir.
    fs::read_dir(out_dir)
        .ok()?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| is_report_file(p))
        .max_by_key(|p| p.metadata().and_then(|m| m.modified()).ok())
}

/// Naive but sufficient parser for the KoSIT VARL report.
/// Extracts overall validity, matched scenario, and any svrl:failed-assert messages.
/// We avoid pulling in a full XML crate — string scans are enough for this shape.
fn parse_report(xml: &str) -> ValidationReport {
    let valid = start_tag(xml, "<rep:report")
        .and_then(|tag| attribute(tag, "valid"))
        .as_deref()
        == Some("true");

    let scenario = between(xml, "<s:name>", "</s:name>");

    let mut findings: Vec<ValidationFinding> = split_after(xml, "<svrl:failed-assert")
        .into_iter()
        .filter_map(parse_failed_assert)
        .collect();

    // Failed XSD/Schematron steps without explicit failed-assert payload still
    // need surfacing — if no findings but report says invalid, emit a generic.
    if !valid && findings.is_empty() {
        findings.push(ValidationFinding {
            severity: SEVERITY_ERROR.into(),
            code: None,
            message: "Validierung fehlgeschlagen — Details siehe Report-XML.".into(),
            location: None,
        });
    }

    ValidationReport {
        valid,
        scenario,
        findings,
    }
}

/// `chunk` is the text following `<svrl:failed-assert`, starting with its
/// attributes.
fn parse_failed_assert(chunk: &str) -> Option<ValidationFinding> {
    let tag = &chunk[..chunk.find('>').unwrap_or(chunk.len())];
    let message = between(chunk, "<svrl:text>", "</svrl:text>")
        .map(|s| s.trim().to_string())
        .or_else(|| attribute(tag, "test"))
        .filter(|m| !m.is_empty())?;
    Some(ValidationFinding {
        severity: severity_of(attribute(tag, "flag").as_deref()).into(),
        code: attribute(tag, "id"),
        message,
        location: attribute(tag, "location"),
    })
}

/// The rule sets flag a failed assert as `fatal`, `warning` or `information`.
/// Anything else, and a missing flag, counts as an error so nothing is played down.
fn severity_of(flag: Option<&str>) -> &'static str {
    match flag {
        Some("warning") => SEVERITY_WARNING,
        Some("information") => SEVERITY_INFO,
        _ => SEVERITY_ERROR,
    }
}

/// The opening tag starting at the first `tag_prefix`, up to its closing `>`.
fn start_tag<'a>(haystack: &'a str, tag_prefix: &str) -> Option<&'a str> {
    let rest = &haystack[haystack.find(tag_prefix)?..];
    Some(&rest[..rest.find('>').unwrap_or(rest.len())])
}

/// Value of the double-quoted attribute `name` in `tag`, with XML entities
/// resolved. Matches whole attribute names only (`valid`, not `invalid`).
fn attribute(tag: &str, name: &str) -> Option<String> {
    let needle = format!(r#"{name}=""#);
    let mut search_from = 0;
    while let Some(offset) = tag[search_from..].find(&needle) {
        let start = search_from + offset;
        let value_start = start + needle.len();
        if tag[..start].ends_with(char::is_whitespace) {
            let value_len = tag[value_start..].find('"')?;
            return Some(unescape_xml(&tag[value_start..value_start + value_len]));
        }
        search_from = value_start;
    }
    None
}

fn between(haystack: &str, open: &str, close: &str) -> Option<String> {
    let s = haystack.find(open)? + open.len();
    let e = haystack[s..].find(close)?;
    Some(unescape_xml(&haystack[s..s + e]))
}

/// `&amp;` goes last so that `&amp;lt;` decodes to the text `&lt;`.
fn unescape_xml(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn split_after<'a>(haystack: &'a str, marker: &str) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut rest = haystack;
    while let Some(pos) = rest.find(marker) {
        rest = &rest[pos + marker.len()..];
        let end = rest.find("</svrl:failed-assert>").unwrap_or(rest.len());
        out.push(&rest[..end]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    const VALID_REPORT: &str = r#"<?xml version="1.0"?>
<rep:report xmlns:rep="http://www.xoev.de/de/validator/varl/1"
            xmlns:s="http://www.xoev.de/de/validator/framework/1/scenarios"
            valid="true">
  <rep:scenarioMatched>
    <s:scenario><s:name>EN16931 (CII)</s:name></s:scenario>
  </rep:scenarioMatched>
</rep:report>"#;

    const INVALID_REPORT: &str = r#"<?xml version="1.0"?>
<rep:report xmlns:rep="http://www.xoev.de/de/validator/varl/1"
            xmlns:s="http://www.xoev.de/de/validator/framework/1/scenarios"
            xmlns:svrl="http://purl.oclc.org/dsdl/svrl"
            valid="false">
  <rep:scenarioMatched>
    <s:scenario><s:name>EN16931 (CII)</s:name></s:scenario>
  </rep:scenarioMatched>
  <svrl:failed-assert id="BR-CO-26" test="exists(...)" location="/rsm:CrossIndustryInvoice[1]">
    <svrl:text>Seller must be identifiable.</svrl:text>
  </svrl:failed-assert>
</rep:report>"#;

    #[test]
    fn parses_valid_report() {
        let r = parse_report(VALID_REPORT);
        assert!(r.valid);
        assert_eq!(r.scenario.as_deref(), Some("EN16931 (CII)"));
        assert!(r.findings.is_empty());
    }

    #[test]
    fn parses_invalid_report_with_failed_assert() {
        let r = parse_report(INVALID_REPORT);
        assert!(!r.valid);
        assert_eq!(r.findings.len(), 1);
        let f = &r.findings[0];
        assert_eq!(f.code.as_deref(), Some("BR-CO-26"));
        assert_eq!(f.message, "Seller must be identifiable.");
        assert_eq!(f.location.as_deref(), Some("/rsm:CrossIndustryInvoice[1]"));
    }

    #[test]
    fn finding_severity_follows_the_schematron_flag() {
        let severity_for = |flag_attribute: &str| {
            let xml = format!(
                r#"<rep:report valid="true"><svrl:failed-assert id="BR-X" {flag_attribute}><svrl:text>m</svrl:text></svrl:failed-assert></rep:report>"#
            );
            parse_report(&xml).findings[0].severity.clone()
        };
        assert_eq!(severity_for(r#"flag="fatal""#), "error");
        assert_eq!(severity_for(r#"flag="warning""#), "warning");
        assert_eq!(severity_for(r#"flag="information""#), "info");
        assert_eq!(severity_for(r#"flag="something-new""#), "error");
        assert_eq!(severity_for(""), "error");
    }

    #[test]
    fn invalid_without_findings_emits_generic() {
        let xml = r#"<rep:report xmlns:rep="urn:x" valid="false"></rep:report>"#;
        let r = parse_report(xml);
        assert!(!r.valid);
        assert_eq!(r.findings.len(), 1);
        assert_eq!(r.findings[0].severity, "error");
    }

    #[test]
    fn message_and_attributes_are_xml_unescaped() {
        let xml = r#"<rep:report valid="false">
  <svrl:failed-assert id="BR-1" location="/a[@x=&quot;1&quot;]">
    <svrl:text>Betrag &lt; 0 &amp; kein Rabatt</svrl:text>
  </svrl:failed-assert></rep:report>"#;
        let f = &parse_report(xml).findings[0];
        assert_eq!(f.message, "Betrag < 0 & kein Rabatt");
        assert_eq!(f.location.as_deref(), Some(r#"/a[@x="1"]"#));
    }

    #[test]
    fn ampersand_is_unescaped_last() {
        assert_eq!(unescape_xml("&amp;lt;"), "&lt;");
    }

    #[test]
    fn report_without_valid_attribute_is_not_valid() {
        let xml = r#"<rep:report xmlns:rep="urn:x"><rep:step valid="true"/></rep:report>"#;
        assert!(!parse_report(xml).valid);
    }

    #[test]
    fn attribute_matches_whole_names_only() {
        assert_eq!(
            attribute(r#"<a invalid="true" valid="false""#, "valid").as_deref(),
            Some("false")
        );
        assert_eq!(attribute(r#"<a invalid="true""#, "valid"), None);
    }

    #[test]
    fn failed_assert_without_text_falls_back_to_its_test_expression() {
        let xml = r#"<rep:report valid="false"><svrl:failed-assert id="BR-2" test="count(x) = 1"></svrl:failed-assert></rep:report>"#;
        let f = &parse_report(xml).findings[0];
        assert_eq!(f.message, "count(x) = 1");
    }

    #[test]
    fn failed_assert_does_not_borrow_attributes_from_its_body() {
        let xml = r#"<rep:report valid="false"><svrl:failed-assert location="/x"><svrl:text>id="NOT-MINE"</svrl:text></svrl:failed-assert></rep:report>"#;
        assert_eq!(parse_report(xml).findings[0].code, None);
    }

    #[test]
    fn every_run_gets_a_fresh_work_dir_that_is_removed_afterwards() {
        let root = TempDir::new("validator-runs");
        let first = RunDir::create_in(root.path(), STALE_RUN_AGE).unwrap();
        let second = RunDir::create_in(root.path(), STALE_RUN_AGE).unwrap();
        assert_ne!(first.0, second.0);
        fs::write(first.0.join("rechnung-report.xml"), "<first/>").unwrap();
        assert!(find_report(&second.0, Path::new("rechnung.xml")).is_none());

        let first_path = first.0.clone();
        drop(first);

        assert!(!first_path.exists());
        assert!(second.0.is_dir());
    }

    #[test]
    fn a_run_dir_lies_in_the_cache_folder_not_in_the_shared_temp_folder() {
        let dir = TempDir::new("validator-cache");
        let ctx = context(dir.path(), None);

        let run = RunDir::create(&ctx).unwrap();

        assert_eq!(run.0.parent().unwrap(), ctx.cache_dir.join(WORK_ROOT_DIR));
        assert!(!run.0.starts_with(std::env::temp_dir().join(WORK_ROOT_DIR)));
    }

    #[test]
    fn creating_a_run_dir_removes_the_stale_ones_of_a_crash_and_nothing_else() {
        let root = TempDir::new("validator-stale");
        let leftover = root.path().join("run-0123456789abcdef");
        fs::create_dir_all(&leftover).unwrap();
        fs::write(leftover.join("rechnung.xml"), "<Invoice/>").unwrap();
        let foreign_dir = root.path().join("anderer-ordner");
        fs::create_dir(&foreign_dir).unwrap();
        let foreign_file = root.path().join("run-datei");
        fs::write(&foreign_file, "x").unwrap();

        let young = RunDir::create_in(root.path(), STALE_RUN_AGE).unwrap();
        assert!(
            leftover.exists(),
            "a young run dir may be a running validation's"
        );

        let current = RunDir::create_in(root.path(), Duration::ZERO).unwrap();
        assert!(!leftover.exists());
        assert!(
            !young.0.exists(),
            "with no age allowed, every earlier run dir is stale"
        );
        assert!(current.0.is_dir() && foreign_dir.is_dir() && foreign_file.is_file());
    }

    #[test]
    fn a_dir_that_exists_already_is_never_taken_over() {
        let root = TempDir::new("validator-precreated");
        let theirs = root.path().join("run-theirs");
        fs::create_dir(&theirs).unwrap();

        assert!(make_private_dir(&theirs).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_run_dir_and_the_folder_above_it_belong_to_the_owner_alone() {
        use std::os::unix::fs::PermissionsExt;
        let root = TempDir::new("validator-mode");
        let ctx = context(root.path(), None);

        let run = RunDir::create(&ctx).unwrap();

        let mode = |path: &Path| path.metadata().unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&run.0), 0o700);
        assert_eq!(mode(run.0.parent().unwrap()), 0o700);
    }

    #[test]
    fn report_named_after_the_input_is_preferred() {
        let dir = TempDir::new("report-by-stem");
        fs::write(dir.path().join("other-report.xml"), "<other/>").unwrap();
        fs::write(dir.path().join("invoice-report.xml"), "<mine/>").unwrap();
        let found = find_report(dir.path(), Path::new("C:/x/invoice.xml")).unwrap();
        assert_eq!(found, dir.path().join("invoice-report.xml"));
    }

    fn context(root: &Path, resource_dir: Option<PathBuf>) -> Context {
        Context {
            data_dir: root.to_path_buf(),
            config_dir: root.to_path_buf(),
            cache_dir: root.join("cache"),
            snapshot_dir: root.to_path_buf(),
            resource_dir,
            database: root.join("zettel.db"),
            documents: crate::Documents::Fixed(root.join("documents")),
        }
    }

    fn install_validator(root: &Path) {
        let dir = root.join(VALIDATOR_FOLDER);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(VALIDATOR_JAR), b"jar").unwrap();
    }

    fn install_jre(root: &Path) -> PathBuf {
        let java =
            root.join(JRE_FOLDER)
                .join("bin")
                .join(if cfg!(windows) { "java.exe" } else { "java" });
        fs::create_dir_all(java.parent().unwrap()).unwrap();
        fs::write(&java, b"java").unwrap();
        java
    }

    #[test]
    fn the_first_root_that_holds_the_validator_wins() {
        let dir = TempDir::new("validator-roots");
        let (without, first, second) = (
            dir.path().join("without"),
            dir.path().join("first"),
            dir.path().join("second"),
        );
        fs::create_dir_all(&without).unwrap();
        install_validator(&first);
        install_validator(&second);

        assert_eq!(
            find_validator_dir(&[without.clone(), first.clone(), second]),
            Some(first.join(VALIDATOR_FOLDER))
        );
        assert_eq!(find_validator_dir(&[without]), None);
    }

    #[test]
    fn the_bundled_jre_is_the_first_java_found_and_none_is_found_without_it() {
        let dir = TempDir::new("jre-roots");
        let (without, bundled) = (dir.path().join("without"), dir.path().join("bundled"));
        fs::create_dir_all(&without).unwrap();
        let java = install_jre(&bundled);

        assert_eq!(find_java(&[without.clone(), bundled]), Some(java.clone()));
        assert_eq!(find_java(&[without]), None);
    }

    #[test]
    fn the_resources_come_after_the_repository_tools_that_only_a_debug_build_has() {
        let dir = TempDir::new("tool-roots");
        let ctx = context(dir.path(), Some(dir.path().join("resources")));

        let roots = tool_roots(&ctx);

        assert_eq!(roots.last(), Some(&dir.path().join("resources")));
        assert_eq!(roots.len(), if cfg!(debug_assertions) { 2 } else { 1 });
    }

    #[test]
    fn a_missing_input_file_is_refused_before_anything_starts() {
        let dir = TempDir::new("validator-input");
        let ctx = context(dir.path(), None);

        let err = validate_einvoice_xml(&ctx, "fehlt.xml").unwrap_err();

        assert_eq!(err, "Eingabedatei nicht gefunden: fehlt.xml");
    }
}
