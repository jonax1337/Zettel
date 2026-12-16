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

use std::fs::{self, File};
use std::io::{self, Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::sync::OnceLock;
use std::thread;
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
/// The scenarios of the Factur-X profiles that are no full invoice in the sense of EN 16931.
const INCOMPLETE_PROFILES: [&str; 2] = ["Factur-X 1.09.2 MINIMUM", "Factur-X 1.09.2 BASIC-WL"];
/// The folder in the cache where earlier versions, which ran KoSIT, put the invoice and its report;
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
        // Ends the process before the abort, whose core dump would hold the customer's invoice. The
        // panic message may quote the invoice too, so only the place in the code is told.
        std::panic::set_hook(Box::new(|panic| {
            if let Some(place) = panic.location() {
                eprintln!("{place}");
            }
            std::process::exit(101);
        }));
        return Some(match answer(io::stdin().lock(), io::stdout().lock()) {
            Ok(()) => ExitCode::SUCCESS,
            Err(_) => ExitCode::FAILURE,
        });
    }
    // Without a path the start of the child fails, rather than the validation losing its process.
    let _ = OWN_PROGRAM.set(std::env::current_exe().unwrap_or_default());
    None
}

fn answer(input: impl Read, mut output: impl Write) -> io::Result<()> {
    serde_json::to_writer(&mut output, &validate_here(input))?;
    output.flush()
}

fn validate(xml: impl Read + Send + 'static) -> Result<ValidationReport, String> {
    match OWN_PROGRAM.get() {
        Some(program) => validate_in(
            background_command(program).arg(CHILD_ARGUMENT),
            xml,
            CHILD_TIMEOUT,
        ),
        None if cfg!(panic = "abort") => {
            Err("Die Prüfung ist in diesem Programm nicht eingerichtet (run_as_child).".into())
        }
        None => validate_here(xml),
    }
}

/// Validates in the child process `command`. However it ends, this process goes on.
fn validate_in(
    command: &mut Command,
    mut xml: impl Read + Send + 'static,
    timeout: Duration,
) -> Result<ValidationReport, String> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Die Prüfung konnte nicht gestartet werden: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        // On a thread, so that the timeout also ends a child that does not read. Writing fails when
        // the child is gone; how it ended says more than that error.
        thread::spawn(move || io::copy(&mut xml, &mut stdin));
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
        let cause: String = String::from_utf8_lossy(&output.stderr)
            .trim()
            .chars()
            .take(200)
            .collect();
        return Err(format!(
            "Die Prüfung ist abgestürzt ({}). Die Datei wurde nicht geprüft. {cause}",
            output.status
        )
        .trim_end()
        .to_string());
    }
    serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Die Antwort der Prüfung ist nicht lesbar: {e}"))?
}

/// The rules, loaded on first use. A child process validates once; the tests share them.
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
    validate(File::open(input).map_err(|e| format!("Eingabedatei nicht lesbar: {e}"))?)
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
    validate(Cursor::new(xml.to_string()))
}

/// Earlier versions worked in this folder, and a crash left the invoice XML of a customer in it.
/// Nothing writes there any more, so nothing else would remove it. Failing to is not an error here.
fn remove_old_work_dir(ctx: &Context) {
    let _ = fs::remove_dir_all(ctx.cache_dir.join(WORK_ROOT_DIR));
}

fn validate_here(input: impl Read) -> Result<ValidationReport, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    let mut options = Options::default();
    options.set_clock(now.cast_signed());
    options.language = Language::German;
    // Invoices with thousands of lines need more than the default; `CHILD_TIMEOUT` is the limit.
    options.step_budget = u64::MAX;

    // One byte more than Notar takes, so that it refuses a larger file instead of reading a part.
    let mut xml = Vec::new();
    input
        .take(u64::from(options.parse.max_input_bytes) + 1)
        .read_to_end(&mut xml)
        .map_err(|e| format!("Eingabedatei nicht lesbar: {e}"))?;

    // An error is a validation that could not be finished (a limit on size or steps); an invalid
    // document and one that is no XML are reports.
    let report = validator()?
        .validate(&xml, &options)
        .map_err(|e| format!("Die E-Rechnung konnte nicht geprüft werden: {e}"))?;

    // Notar does not read windows-1252, for instance. That is no fault of the invoice.
    if let Some(unread) = report
        .findings
        .iter()
        .find(|f| report.stage == Stage::WellFormedness && f.text.contains("unsupported encoding"))
    {
        return Err(format!(
            "Die Zeichenkodierung der E-Rechnung wird nicht unterstützt: {}",
            unread.text
        ));
    }

    let mut findings: Vec<ValidationFinding> = report.findings.into_iter().map(finding).collect();
    if report.stage == Stage::Scenario {
        findings.push(ValidationFinding {
            severity: SEVERITY_ERROR.into(),
            code: None,
            message: "Kein Prüfszenario passt zu dieser Datei. Geprüft werden EN 16931, XRechnung 3.0 und Factur-X/ZUGFeRD 2.".into(),
            location: None,
        });
    }
    let incomplete = report
        .scenario
        .as_deref()
        .is_some_and(|scenario| INCOMPLETE_PROFILES.contains(&scenario));
    if incomplete {
        findings.push(ValidationFinding {
            severity: SEVERITY_ERROR.into(),
            code: None,
            message: "Die Profile MINIMUM und BASIC WL enthalten keine vollständige Rechnung nach EN 16931.".into(),
            location: None,
        });
    }
    Ok(ValidationReport {
        valid: report.verdict != Verdict::Invalid && !incomplete,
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
    use std::time::Instant;

    use crate::sidecar::repository_root;
    use crate::testutil::TempDir;

    const BUYER_REFERENCE: &str = "<ram:BuyerReference>";

    fn golden(name: &str) -> String {
        fs::read_to_string(repository_root().join("sidecar/tests/goldens").join(name)).unwrap()
    }

    fn check(xml: &str) -> Result<ValidationReport, String> {
        validate(Cursor::new(xml.to_string()))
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
        let report = check(&golden("08-xrechnung-standard-19.xml")).unwrap();

        assert!(report.valid, "{report:?}");
        assert_eq!(report.scenario.as_deref(), Some("EN16931 XRechnung (CII)"));
        assert!(report.findings.is_empty(), "{report:?}");
    }

    #[test]
    fn a_broken_rule_is_named_with_its_code_german_text_and_a_readable_place() {
        let xml = golden("08-xrechnung-standard-19.xml");
        let start = xml.find(BUYER_REFERENCE).unwrap();
        let end = xml.find("</ram:BuyerReference>").unwrap() + "</ram:BuyerReference>".len();
        let report = check(&format!("{}{}", &xml[..start], &xml[end..])).unwrap();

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
        let report = check(&xml).unwrap();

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
            let report = check(&golden(name)).unwrap();
            assert!(report.scenario.is_some(), "{name}: {report:?}");
            assert!(report.valid, "{name}: {report:?}");

            let wrong = golden(name).replace("</ram:GrandTotalAmount>", "1</ram:GrandTotalAmount>");
            let report = check(&wrong).unwrap();
            assert!(!report.valid, "{name}: {report:?}");
            assert!(
                report.findings.iter().any(|f| f.code.is_some()),
                "{report:?}"
            );
        }
    }

    #[test]
    fn the_profiles_without_a_full_invoice_are_not_valid() {
        for profile in ["minimum", "basicwl"] {
            let xml = golden("06-basic.xml").replace(
                "urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic",
                &format!("urn:factur-x.eu:1p0:{profile}"),
            );
            let report = check(&xml).unwrap();
            assert!(!report.valid, "{profile}");
            let last = report.findings.last().unwrap();
            assert!(
                last.message.contains("keine vollständige Rechnung"),
                "{report:?}"
            );
        }
    }

    #[test]
    fn an_encoding_notar_cannot_read_is_no_verdict_on_the_invoice() {
        let xml = golden("01-standard-19.xml");
        let (_, document) = xml.split_once("?>").unwrap();
        let xml = format!("<?xml version=\"1.0\" encoding=\"windows-1252\"?>{document}");

        let err = check(&xml).unwrap_err();

        assert!(err.contains("Zeichenkodierung"), "{err}");
    }

    #[test]
    fn what_is_no_e_invoice_is_invalid_and_says_why() {
        for input in ["<a/>", "%PDF-1.7", ""] {
            let report = check(input).unwrap();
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
            let xml = Cursor::new(xml.clone());
            validate_in(Command::new("sh").args(["-c", script]), xml, timeout).unwrap_err()
        };
        let long = Duration::from_secs(20);

        assert!(run("kill -ABRT $$", long).contains("abgestürzt"));
        assert!(run("echo parse.rs:7 >&2; exit 101", long).contains("parse.rs:7"));
        assert!(run("cat >/dev/null; echo hallo", long).contains("nicht lesbar"));
        // This one does not read either, so the pipe stays full.
        let started = Instant::now();
        let hung = run("exec sleep 30", Duration::from_millis(200));
        assert!(hung.contains("nicht innerhalb"), "{hung}");
        assert!(started.elapsed() < Duration::from_secs(10));
        let absent =
            validate_in(&mut Command::new("/gibt/es/nicht"), io::empty(), long).unwrap_err();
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
