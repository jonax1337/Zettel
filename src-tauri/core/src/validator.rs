//! E-invoice validation with [Notar](https://github.com/jjjsood/notar): XML schema and business
//! rules of EN 16931, XRechnung (the KoSIT configuration) and Factur-X/ZUGFeRD, all embedded in the
//! binary. Nothing is installed or downloaded for it.
//!
//! Each validation runs in a child process, which is this same program started with
//! [`CHILD_ARGUMENT`]: the XML on stdin, the report on stdout. The release build aborts on a panic
//! (`panic = "abort"`), so a file that crashes the validator, overflows its stack or keeps it busy
//! would otherwise take the app or the server with it.
//!
//! The desktop app's commands and `zettel-host` call these functions with their [`Context`].

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use notar::{Finding, Language, Options, Severity, Stage, Validator, Verdict};
use serde::{Deserialize, Serialize};

use crate::process::{background_command, output_within};
use crate::sidecar::SidecarLaunch;
use crate::Context;

const SEVERITY_ERROR: &str = "error";
const SEVERITY_WARNING: &str = "warning";
const SEVERITY_INFO: &str = "info";
/// The only argument of the child process.
const CHILD_ARGUMENT: &str = "--validate-einvoice-from-stdin";
const CHILD_TIMEOUT: Duration = Duration::from_secs(60);
/// The folder in the cache where validations worked when they ran in a child process;
/// `zettel-host` keeps devices out of it.
pub const WORK_ROOT_DIR: &str = "zettel-validator";

#[derive(Debug, Serialize, Deserialize)]
pub struct ValidationFinding {
    pub severity: String,
    pub code: Option<String>,
    pub message: String,
    pub location: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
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

/// This program, once its `main` has called [`run_as_child`].
static OWN_PROGRAM: OnceLock<PathBuf> = OnceLock::new();

/// The first call in the `main` of each program that validates. In the child process it does the
/// validation and returns the exit code to end with; otherwise it returns `None`, and from then on
/// validations run in a child process. Test programs do not call it: they validate in their own
/// process, since starting them again would run their tests.
pub fn run_as_child() -> Option<ExitCode> {
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|arg| arg == CHILD_ARGUMENT) && args.next().is_none() {
        return Some(match answer(io::stdin().lock(), io::stdout().lock()) {
            Ok(()) => ExitCode::SUCCESS,
            Err(_) => ExitCode::FAILURE,
        });
    }
    // Without a path the start of the child fails, rather than the validation losing its process.
    let _ = OWN_PROGRAM.set(std::env::current_exe().unwrap_or_default());
    None
}

fn answer(mut input: impl Read, mut output: impl Write) -> io::Result<()> {
    let mut xml = Vec::new();
    input.read_to_end(&mut xml)?;
    serde_json::to_writer(&mut output, &validate_here(&xml))?;
    output.flush()
}

fn validate(xml: &[u8]) -> Result<ValidationReport, String> {
    match OWN_PROGRAM.get() {
        Some(program) => validate_in(
            background_command(program).arg(CHILD_ARGUMENT),
            xml,
            CHILD_TIMEOUT,
        ),
        None => validate_here(xml),
    }
}

/// Validates in the child process `command`. However it ends, this process goes on.
fn validate_in(
    command: &mut Command,
    xml: &[u8],
    timeout: Duration,
) -> Result<ValidationReport, String> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Die Prüfung konnte nicht gestartet werden: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        // Fails when the child is already gone; how it ended says more than this error.
        let _ = stdin.write_all(xml);
    }
    let output = output_within(child, timeout)
        .map_err(|e| format!("Auf die Prüfung konnte nicht gewartet werden: {e}"))?
        .ok_or_else(|| {
            format!(
                "Die Prüfung hat nicht innerhalb von {} Sekunden geantwortet und wurde beendet.",
                timeout.as_secs()
            )
        })?;
    if !output.status.success() {
        return Err(format!(
            "Die Prüfung ist abgestürzt ({}). Die Datei wurde nicht geprüft.",
            output.status
        ));
    }
    serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Die Antwort der Prüfung ist nicht lesbar: {e}"))?
}

/// Loading the rules takes far longer than a validation, so they are loaded once, on first use.
fn validator() -> Result<&'static Validator, String> {
    static VALIDATOR: OnceLock<Result<Validator, String>> = OnceLock::new();
    VALIDATOR
        .get_or_init(|| {
            Validator::embedded()
                .map_err(|e| format!("Prüfregeln konnten nicht geladen werden: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// The validator is part of the binary, so it is always there. `has_java` stays `true` although no
/// Java is involved: the page „E-Rechnung prüfen“ only offers the check when both flags are set.
pub fn validator_status(_ctx: &Context) -> ValidatorStatus {
    ValidatorStatus {
        installed: true,
        validator_dir: String::new(),
        has_java: true,
        java_version: None,
    }
}

pub fn validate_einvoice_xml(ctx: &Context, xml_path: &str) -> Result<ValidationReport, String> {
    let input = Path::new(xml_path);
    if !input.exists() {
        return Err(format!("Eingabedatei nicht gefunden: {xml_path}"));
    }
    remove_old_work_dir(ctx);
    validate(&fs::read(input).map_err(|e| format!("Eingabedatei nicht lesbar: {e}"))?)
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
    remove_old_work_dir(ctx);
    validate(xml.as_bytes())
}

/// Earlier versions worked in this folder, and a crash left the invoice XML of a customer in it.
/// Nothing writes there any more, so nothing else would remove it. Failing to is not an error here.
fn remove_old_work_dir(ctx: &Context) {
    let _ = fs::remove_dir_all(ctx.cache_dir.join(WORK_ROOT_DIR));
}

fn validate_here(xml: &[u8]) -> Result<ValidationReport, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    let mut options = Options::default();
    options.set_clock(now.cast_signed());
    options.language = Language::German;

    // An error is a validation that could not be finished (a limit on size or steps); an invalid
    // document and one that is no XML are reports.
    let report = validator()?
        .validate(xml, &options)
        .map_err(|e| format!("Die E-Rechnung konnte nicht geprüft werden: {e}"))?;

    let mut findings: Vec<ValidationFinding> = report.findings.into_iter().map(finding).collect();
    if report.stage == Stage::Scenario {
        findings.push(ValidationFinding {
            severity: SEVERITY_ERROR.into(),
            code: None,
            message: "Kein Prüfszenario passt zu dieser Datei. Geprüft werden EN 16931, XRechnung 3.0 und Factur-X/ZUGFeRD 2.".into(),
            location: None,
        });
    }
    Ok(ValidationReport {
        valid: report.verdict != Verdict::Invalid,
        scenario: report.scenario,
        findings,
    })
}

fn finding(finding: Finding) -> ValidationFinding {
    ValidationFinding {
        severity: match finding.severity {
            Severity::Fatal | Severity::Error => SEVERITY_ERROR,
            Severity::Warning => SEVERITY_WARNING,
            Severity::Information => SEVERITY_INFO,
        }
        .into(),
        code: finding.rule,
        message: finding.message.trim().to_string(),
        location: Some(without_namespaces(&finding.location)).filter(|l| !l.is_empty()),
    }
}

/// The path without the namespaces that hide it from a reader: the rules write
/// `/Q{urn:…}Invoice[1]`, the XML schema check `/*:Invoice[namespace-uri()='urn:…'][1]`, and both
/// become `/Invoice[1]`.
fn without_namespaces(location: &str) -> String {
    let path = without_each(location, "Q{", "}");
    without_each(&path, "[namespace-uri()='", "']").replace("/*:", "/")
}

/// `text` without each stretch from `open` up to and including the next `close`.
fn without_each(text: &str, open: &str, close: &str) -> String {
    let mut parts = text.split(open);
    let mut kept = parts.next().unwrap_or_default().to_string();
    for part in parts {
        kept.push_str(part.split_once(close).map_or(part, |(_, rest)| rest));
    }
    kept
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::repository_root;
    use crate::testutil::TempDir;

    const BUYER_REFERENCE: &str = "<ram:BuyerReference>";

    fn golden(name: &str) -> String {
        fs::read_to_string(repository_root().join("sidecar/tests/goldens").join(name)).unwrap()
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
    fn an_xrechnung_passes_the_xrechnung_rules() {
        let report = validate(golden("08-xrechnung-standard-19.xml").as_bytes()).unwrap();

        assert!(report.valid, "{report:?}");
        assert_eq!(report.scenario.as_deref(), Some("EN16931 XRechnung (CII)"));
        assert!(report.findings.is_empty(), "{report:?}");
    }

    #[test]
    fn a_broken_rule_is_named_with_its_code_german_text_and_a_readable_place() {
        let xml = golden("08-xrechnung-standard-19.xml");
        let start = xml.find(BUYER_REFERENCE).unwrap();
        let end = xml.find("</ram:BuyerReference>").unwrap() + "</ram:BuyerReference>".len();
        let report = validate(format!("{}{}", &xml[..start], &xml[end..]).as_bytes()).unwrap();

        assert!(!report.valid);
        assert_eq!(report.findings.len(), 1, "{report:?}");
        let finding = &report.findings[0];
        assert_eq!(finding.severity, SEVERITY_ERROR);
        assert_eq!(finding.code.as_deref(), Some("BR-DE-15"));
        assert!(finding.message.contains("muss übermittelt werden"));
        assert_eq!(
            finding.location.as_deref(),
            Some("/CrossIndustryInvoice[1]")
        );
    }

    #[test]
    fn the_en_16931_rules_answer_in_german_too() {
        let xml = golden("01-standard-19.xml")
            .replace("</ram:GrandTotalAmount>", "1</ram:GrandTotalAmount>");
        let report = validate(xml.as_bytes()).unwrap();

        let finding = report
            .findings
            .iter()
            .find(|f| f.code.as_deref() == Some("BR-CO-15"))
            .unwrap_or_else(|| panic!("{report:?}"));
        assert!(finding.message.contains("Rechnung"), "{finding:?}");
    }

    #[test]
    fn the_factur_x_profiles_outside_the_kosit_configuration_have_rules() {
        for name in ["06-basic.xml", "07-extended.xml"] {
            let report = validate(golden(name).as_bytes()).unwrap();
            assert!(report.scenario.is_some(), "{name}: {report:?}");
            assert!(report.valid, "{name}: {report:?}");
        }
    }

    #[test]
    fn what_is_no_e_invoice_is_invalid_and_says_why() {
        for input in ["<a/>", "%PDF-1.7", ""] {
            let report = validate(input.as_bytes()).unwrap();
            assert!(!report.valid, "{input:?}");
            assert_eq!(report.scenario, None, "{input:?}");
            assert!(
                report.findings.iter().any(|f| !f.message.is_empty()),
                "{input:?}: {report:?}"
            );
        }
    }

    #[test]
    fn a_validation_removes_the_invoices_that_earlier_versions_left_behind() {
        let dir = TempDir::new("validator-leftover");
        let ctx = context(dir.path());
        let leftover = ctx
            .cache_dir
            .join(WORK_ROOT_DIR)
            .join("run-0123456789abcdef");
        fs::create_dir_all(&leftover).unwrap();
        fs::write(leftover.join("rechnung.xml"), "<Invoice/>").unwrap();
        let input = dir.path().join("rechnung.xml");
        fs::write(&input, golden("01-standard-19.xml")).unwrap();

        let report = validate_einvoice_xml(&ctx, input.to_str().unwrap()).unwrap();

        assert!(report.valid, "{report:?}");
        assert!(!ctx.cache_dir.join(WORK_ROOT_DIR).exists());
    }

    #[test]
    fn a_missing_input_file_is_refused() {
        let dir = TempDir::new("validator-input");

        let err = validate_einvoice_xml(&context(dir.path()), "fehlt.xml").unwrap_err();

        assert_eq!(err, "Eingabedatei nicht gefunden: fehlt.xml");
    }

    #[test]
    fn the_child_answers_with_the_report() {
        let mut output = Vec::new();

        answer(golden("01-standard-19.xml").as_bytes(), &mut output).unwrap();

        let report: Result<ValidationReport, String> = serde_json::from_slice(&output).unwrap();
        assert_eq!(report.unwrap().scenario.as_deref(), Some("EN16931 (CII)"));
    }

    #[cfg(unix)]
    #[test]
    fn a_child_that_crashes_hangs_or_babbles_is_an_error_of_the_validation_only() {
        // More than a pipe holds, so that writing it meets a child that is gone.
        let xml = vec![b'x'; 1 << 20];
        let run = |script: &str, timeout| {
            validate_in(Command::new("sh").args(["-c", script]), &xml, timeout).unwrap_err()
        };
        let long = Duration::from_secs(20);

        assert!(run("kill -ABRT $$", long).contains("abgestürzt"));
        assert!(run("cat >/dev/null; exit 101", long).contains("abgestürzt"));
        assert!(run("cat >/dev/null; echo hallo", long).contains("nicht lesbar"));
        let hung = run("cat >/dev/null; exec sleep 30", Duration::from_millis(200));
        assert!(hung.contains("nicht innerhalb"), "{hung}");
        let absent = validate_in(&mut Command::new("/gibt/es/nicht"), &xml, long).unwrap_err();
        assert!(absent.contains("nicht gestartet"), "{absent}");
    }

    #[test]
    fn a_location_loses_its_namespaces_only() {
        assert_eq!(
            without_namespaces("/Q{urn:a}Invoice[1]/Q{urn:b}ID[1]/@x"),
            "/Invoice[1]/ID[1]/@x"
        );
        assert_eq!(
            without_namespaces(
                "/*:Invoice[namespace-uri()='urn:a'][1]/*:ID[namespace-uri()='urn:b'][2]"
            ),
            "/Invoice[1]/ID[2]"
        );
        assert_eq!(without_namespaces("/plain[1]"), "/plain[1]");
    }
}
