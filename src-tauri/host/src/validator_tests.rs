//! The validator commands through `dispatch`: what a connected desktop app gets from the server is
//! what the desktop app gets from itself.
//!
//! `notar_and_kosit_agree` compares them with the KoSIT validator, the reference. It needs a Java and
//! `tools/kosit-validator` in the repository (`tools/download-validator.sh`; `tools/build-jre.sh` for
//! the Java, else the one on the PATH). Without them it says so on stderr and passes, so the Rust job
//! of the CI, which has no validator, stays green; `ZETTEL_REQUIRE_VALIDATOR=1` turns that into a
//! failure, which `server.yml` sets. The PDF test needs the sidecar (`sidecar_tests.rs`).

use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde_json::{json, Value};

use crate::dispatch;
use crate::sidecar_tests::{repository, sidecar_available, test_payload, with_output, written};
use crate::tests::Data;

fn golden(name: &str) -> String {
    fs::read_to_string(repository().join("sidecar/tests/goldens").join(name)).unwrap()
}

/// `xml` without its first element `name`, which must be there.
fn without(xml: &str, name: &str) -> String {
    let start = xml
        .find(&format!("<{name}>"))
        .unwrap_or_else(|| panic!("no {name} to remove"));
    let close = format!("</{name}>");
    let end = start + xml[start..].find(&close).unwrap() + close.len();
    format!("{}{}", &xml[..start], &xml[end..])
}

/// `xml` with every `from` as `to`; `from` must be there.
fn replaced(xml: &str, from: &str, to: &str) -> String {
    assert!(xml.contains(from), "no {from} to replace");
    xml.replace(from, to)
}

fn report_of(data: &Data, command: &str, arg: &str, path: &str) -> Value {
    dispatch(&data.ctx(), command, json!({ arg: path })).unwrap()
}

#[test]
fn the_validator_is_ready_without_anything_installed() {
    let data = Data::new("validator-status");

    let status = dispatch(&data.ctx(), "validator_status", json!({})).unwrap();

    // The app offers the check only when both are set (`src/routes/Validate.svelte`).
    assert_eq!(status["installed"], true, "{status}");
    assert_eq!(status["has_java"], true, "{status}");
}

#[test]
fn an_xrechnung_is_valid_and_one_without_its_total_is_not() {
    let data = Data::new("validator-xml");
    let good = data.root.join("documents/Rechnungen/gut.xml");
    let broken = data.root.join("documents/Rechnungen/kaputt.xml");
    fs::create_dir_all(good.parent().unwrap()).unwrap();
    let xml = golden("08-xrechnung-standard-19.xml");
    fs::write(&good, &xml).unwrap();
    fs::write(&broken, without(&xml, "ram:GrandTotalAmount")).unwrap();

    let valid = report_of(
        &data,
        "validate_einvoice_xml",
        "xmlPath",
        good.to_str().unwrap(),
    );
    let invalid = report_of(
        &data,
        "validate_einvoice_xml",
        "xmlPath",
        broken.to_str().unwrap(),
    );

    assert_eq!(valid["valid"], true, "{valid}");
    assert_eq!(valid["scenario"], "EN16931 XRechnung (CII)", "{valid}");
    assert_eq!(invalid["valid"], false, "{invalid}");
    let codes: Vec<_> = invalid["findings"]
        .as_array()
        .unwrap()
        .iter()
        .map(|finding| finding["code"].as_str().unwrap())
        .collect();
    assert!(codes.contains(&"BR-14"), "{invalid}");
}

#[test]
fn a_missing_input_file_is_named() {
    let data = Data::new("validator-refused");
    let ctx = data.ctx();
    let missing = data.root.join("documents/fehlt.xml");

    let failure =
        dispatch(&ctx, "validate_einvoice_xml", json!({ "xmlPath": missing })).unwrap_err();

    assert_eq!(
        failure.message,
        format!("Eingabedatei nicht gefunden: {}", missing.display())
    );
}

#[test]
fn the_xml_inside_an_invoice_pdf_is_validated() {
    let data = Data::new("validator-pdf");
    if !sidecar_available("validator-pdf") {
        return;
    }
    let (command, payload) = test_payload("01-standard-19.json");
    let pdf = data.root.join("documents/Rechnungen/RE-1.pdf");
    let made = dispatch(
        &data.ctx(),
        &command,
        json!({ "payload": with_output(&payload, &pdf) }),
    )
    .unwrap();
    written(&made, "pdfPath");

    let report = report_of(
        &data,
        "validate_einvoice_pdf",
        "pdfPath",
        pdf.to_str().unwrap(),
    );

    assert_eq!(report["valid"], true, "{report}");
}

/// What both validators must say alike about a document.
#[derive(Debug, PartialEq)]
struct Judgement {
    valid: bool,
    scenario: Option<String>,
    /// Severity, rule and place of each finding, sorted. A schema error (`cvc-…`) has no place here:
    /// KoSIT names none.
    findings: Vec<(String, String, String)>,
}

fn notar_judgement(data: &Data, input: &Path) -> Judgement {
    let report = report_of(
        data,
        "validate_einvoice_xml",
        "xmlPath",
        input.to_str().unwrap(),
    );
    let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
    let mut findings: Vec<_> = report["findings"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| (text(&f["severity"]), text(&f["code"]), text(&f["location"])))
        // The app's own sentence for a file no scenario matches; KoSIT says it outside its messages.
        .filter(|(_, code, _)| !code.is_empty())
        .map(|(severity, code, place)| {
            let place = if code.starts_with("cvc-") {
                String::new()
            } else {
                place
            };
            (severity, code, place)
        })
        .collect();
    findings.sort();
    Judgement {
        valid: report["valid"] == true,
        scenario: report["scenario"].as_str().map(str::to_string),
        findings,
    }
}

struct Kosit {
    java: PathBuf,
    dir: PathBuf,
}

impl Kosit {
    /// The validator of the repository, or why it cannot run here.
    fn find() -> Result<Self, String> {
        let tools = repository().join("tools");
        let bundled = tools
            .join("jre/bin")
            .join(if cfg!(windows) { "java.exe" } else { "java" });
        let java = if bundled.exists() {
            bundled
        } else {
            PathBuf::from("java")
        };
        let dir = tools.join("kosit-validator");
        for file in ["validator.jar", "scenarios.xml"] {
            if !dir.join(file).is_file() {
                return Err(format!("{file} missing in {}", dir.display()));
            }
        }
        match Command::new(&java).arg("-version").output() {
            Ok(out) if out.status.success() => Ok(Self { java, dir }),
            Ok(out) => Err(format!("{}: {}", java.display(), out.status)),
            Err(e) => Err(format!("{}: {e}", java.display())),
        }
    }

    /// One run over all `inputs`, since starting the JVM is what takes long.
    fn judgements(&self, inputs: &[PathBuf], out: &Path) -> Vec<Judgement> {
        fs::create_dir_all(out).unwrap();
        // KoSIT asks stdin whether something is piped in; an empty file answers that on every system.
        let stdin = out.join("empty-stdin");
        fs::write(&stdin, "").unwrap();
        let run = Command::new(&self.java)
            .arg("-jar")
            .arg(self.dir.join("validator.jar"))
            .arg("-s")
            .arg(self.dir.join("scenarios.xml"))
            .arg("-r")
            .arg(&self.dir)
            .arg("-o")
            .arg(out)
            .args(inputs)
            .stdin(Stdio::from(File::open(&stdin).unwrap()))
            .output()
            .unwrap();
        inputs
            .iter()
            .map(|input| {
                let name = input.file_stem().unwrap().to_str().unwrap();
                let report = fs::read_to_string(out.join(format!("{name}-report.xml")))
                    .unwrap_or_else(|e| {
                        panic!(
                            "{name}: no KoSIT report ({e}): {}",
                            String::from_utf8_lossy(&run.stderr)
                        )
                    });
                kosit_judgement(&report)
            })
            .collect()
    }
}

/// Reads the report of KoSIT 1.6.3: `rep:report/@valid`, the first `s:name` (the matched scenario)
/// and each `rep:message`.
fn kosit_judgement(report: &str) -> Judgement {
    let tag = |from: &str| {
        let start = report.find(from).unwrap_or_else(|| panic!("no {from}"));
        report[start..].split('>').next().unwrap().to_string()
    };
    let mut findings: Vec<_> = report
        .split("<rep:message ")
        .skip(1)
        .map(|message| {
            let tag = message.split('>').next().unwrap();
            let location = attribute(tag, "xpathLocation");
            // The place without its namespaces, as the app shows it.
            let mut place = String::new();
            for part in location.split("Q{") {
                place.push_str(part.split_once('}').map_or(part, |(_, name)| name));
            }
            let level = attribute(tag, "level").replace("information", "info");
            (level, attribute(tag, "code"), place)
        })
        .collect();
    findings.sort();
    Judgement {
        valid: attribute(&tag("<rep:report"), "valid") == "true",
        scenario: report
            .split_once("<s:name>")
            .map(|(_, rest)| rest.split('<').next().unwrap().to_string()),
        findings,
    }
}

/// The value of the attribute `name` in `tag`, empty without one.
fn attribute(tag: &str, name: &str) -> String {
    tag.split_once(&format!(" {name}=\""))
        .or_else(|| {
            tag.strip_prefix(&format!("{name}=\""))
                .map(|rest| ("", rest))
        })
        .map_or(String::new(), |(_, rest)| {
            rest.split('"').next().unwrap().to_string()
        })
}

/// Invoices Zettel writes and reads, and broken variants of them: a name and the XML.
fn documents() -> Vec<(String, String)> {
    let mut documents = Vec::new();
    for folder in ["sidecar/tests/goldens", "sidecar/tests/fixtures/xrechnung"] {
        for entry in fs::read_dir(repository().join(folder)).unwrap() {
            let path = entry.unwrap().path();
            // KoSIT has no scenario for BASIC and EXTENDED, so there is nothing to compare.
            let outside = ["06-basic", "07-extended"];
            let name = path.file_stem().unwrap().to_str().unwrap().to_string();
            if path.extension().is_some_and(|e| e == "xml") && !outside.contains(&name.as_str()) {
                documents.push((name, fs::read_to_string(&path).unwrap()));
            }
        }
    }

    let xrechnung = golden("08-xrechnung-standard-19.xml");
    let plain = golden("01-standard-19.xml");
    let reverse_charge = golden("05-reverse-charge.xml");
    let ubl = fs::read_to_string(
        repository().join("sidecar/tests/fixtures/xrechnung/01.01a-INVOICE_ubl.xml"),
    )
    .unwrap();
    // The guideline has the first `ram:ID`, the invoice number the one after it.
    let (context, document) = plain.split_at(plain.find("<rsm:ExchangedDocument>").unwrap());
    let broken = [
        (
            "no-buyer-reference",
            without(&xrechnung, "ram:BuyerReference"),
        ),
        ("no-contact", without(&xrechnung, "ram:DefinedTradeContact")),
        ("no-total", without(&xrechnung, "ram:GrandTotalAmount")),
        ("no-due-amount", without(&plain, "ram:DuePayableAmount")),
        (
            "wrong-total",
            replaced(
                &plain,
                "</ram:GrandTotalAmount>",
                "1</ram:GrandTotalAmount>",
            ),
        ),
        (
            "wrong-country",
            replaced(&plain, "<ram:CountryID>DE<", "<ram:CountryID>XX<"),
        ),
        (
            "wrong-tax-category",
            replaced(&plain, "<ram:CategoryCode>S<", "<ram:CategoryCode>Z<"),
        ),
        (
            "no-exemption-reason",
            without(&reverse_charge, "ram:ExemptionReason"),
        ),
        ("no-guideline", without(&plain, "ram:ID")),
        (
            "no-invoice-number",
            format!("{context}{}", without(document, "ram:ID")),
        ),
        (
            "unknown-element",
            replaced(&plain, "ram:LineTotalAmount", "ram:Quatsch"),
        ),
        (
            "ubl-no-buyer-reference",
            without(&ubl, "cbc:BuyerReference"),
        ),
        ("ubl-no-date", without(&ubl, "cbc:IssueDate")),
    ];
    documents.extend(broken.map(|(name, xml)| (format!("broken-{name}"), xml)));
    documents
}

#[test]
fn notar_and_kosit_agree() {
    let kosit = match Kosit::find() {
        Ok(kosit) => kosit,
        Err(why) => {
            assert!(
                std::env::var_os("ZETTEL_REQUIRE_VALIDATOR").is_none(),
                "no KoSIT validator that can run here and ZETTEL_REQUIRE_VALIDATOR is set: {why}"
            );
            eprintln!("notar_and_kosit_agree: SKIPPED, {why}");
            return;
        }
    };
    let data = Data::new("validator-parity");
    let folder = data.root.join("documents/Rechnungen");
    fs::create_dir_all(&folder).unwrap();
    let inputs: Vec<PathBuf> = documents()
        .into_iter()
        .map(|(name, xml)| {
            let path = folder.join(format!("{name}.xml"));
            fs::write(&path, xml).unwrap();
            path
        })
        .collect();

    let mut differences = Vec::new();
    for (input, kosit) in inputs
        .iter()
        .zip(kosit.judgements(&inputs, &data.root.join("kosit")))
    {
        let notar = notar_judgement(&data, input);
        let name = input.file_stem().unwrap().to_str().unwrap();
        let rules: Vec<_> = kosit.findings.iter().map(|f| f.1.as_str()).collect();
        eprintln!("{name}: valid={} {rules:?}", kosit.valid);
        // A broken variant that passes tests nothing.
        assert_eq!(kosit.valid, !name.starts_with("broken-"), "{name}");
        if notar != kosit {
            differences.push(format!("{name}\n  KoSIT {kosit:?}\n  Notar {notar:?}"));
        }
    }
    assert!(differences.is_empty(), "{}", differences.join("\n"));
}
