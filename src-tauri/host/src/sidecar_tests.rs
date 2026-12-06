//! The sidecar commands through `serve`, against the real sidecar: what a connected desktop app
//! gets from the server is what the desktop app gets from itself.
//!
//! They need the sidecar's Python requirements (the repository venv, `ZETTEL_PYTHON`) or a frozen
//! sidecar (`ZETTEL_SIDECAR`). Without either they say so on stderr and pass, so the Rust job of the
//! CI, which has no Python packages, stays green; `ZETTEL_REQUIRE_SIDECAR=1` turns that into a
//! failure; `server.yml` sets it and runs them against the frozen sidecar of each system. The smoke
//! test of the server archive creates an invoice with the frozen sidecar.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde_json::{json, Value};

use zettel_core::sidecar::{dev_python, prepare_environment};

use crate::dispatch;
use crate::tests::Data;

pub(crate) fn repository() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .unwrap()
        .to_path_buf()
}

/// The request `name` in `sidecar/test-payloads/`: its command and payload.
pub(crate) fn test_payload(name: &str) -> (String, Value) {
    let path = repository().join("sidecar/test-payloads").join(name);
    let request: Value = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    (
        request["command"].as_str().unwrap().to_string(),
        request["payload"].clone(),
    )
}

/// What the desktop app does: one sidecar process, the request on stdin, the answer on stdout.
/// Spawned here by hand, so that the host's path to the sidecar is compared with another one; the
/// interpreter is the one the host picks (`dev_python`), so both sides run the same Python.
fn run_directly(command: &str, payload: &Value) -> Value {
    try_run_directly(command, payload).unwrap_or_else(|why| panic!("sidecar {command}: {why}"))
}

/// `run_directly`, with the reason when the sidecar cannot be started or does not answer in JSON:
/// what it printed on stderr (a failed library load shows up there) and how it ended.
fn try_run_directly(command: &str, payload: &Value) -> Result<Value, String> {
    let request = json!({ "command": command, "payload": payload });
    let mut sidecar = match std::env::var_os("ZETTEL_SIDECAR").filter(|p| !p.is_empty()) {
        Some(frozen) => Command::new(frozen),
        None => {
            let mut python = Command::new(dev_python(&repository()));
            python.arg(repository().join("sidecar/main.py"));
            python
        }
    };
    prepare_environment(&mut sidecar);
    let mut child = sidecar
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not start {:?}: {e}", sidecar.get_program()))?;
    std::io::Write::write_all(
        &mut child.stdin.take().unwrap(),
        request.to_string().as_bytes(),
    )
    .map_err(|e| format!("could not write the request: {e}"))?;
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    serde_json::from_slice(&output.stdout).map_err(|e| {
        format!(
            "{sidecar:?}: no JSON answer ({e}), {}, stdout:\n{}\nstderr:\n{}",
            output.status,
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        )
    })
}

/// Whether the sidecar can render here; says so when it cannot.
pub(crate) fn sidecar_available(test: &str) -> bool {
    let why_not = match try_run_directly("ping", &json!({})) {
        Ok(answer) if answer["pong"] == true => return true,
        Ok(answer) => format!("ping answered {answer}"),
        Err(why) => why,
    };
    assert!(
        std::env::var_os("ZETTEL_REQUIRE_SIDECAR").is_none(),
        "{test}: the sidecar cannot run here and ZETTEL_REQUIRE_SIDECAR is set: {why_not}"
    );
    eprintln!(
        "{test}: SKIPPED, no sidecar that can render (venv, ZETTEL_PYTHON or ZETTEL_SIDECAR): {why_not}"
    );
    false
}

/// The XMP packet and the names of the attached files of a PDF, read with pypdf like
/// `test_typst_renderer.py` does (the packet is a compressed stream).
fn declaration_of(pdf: &Path) -> (String, Vec<String>) {
    let script = "import json, sys\nfrom pypdf import PdfReader\nr = PdfReader(sys.argv[1])\n\
        xmp = r.trailer['/Root']['/Metadata'].get_object().get_data().decode('utf-8')\n\
        print(json.dumps({'xmp': xmp, 'attachments': list(r.attachments)}))";
    let output = Command::new(dev_python(&repository()))
        .args(["-I", "-c", script])
        .arg(pdf)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "pypdf: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let read: Value = serde_json::from_slice(&output.stdout).unwrap();
    let attachments = read["attachments"].as_array().unwrap();
    (
        read["xmp"].as_str().unwrap().to_string(),
        attachments
            .iter()
            .map(|a| a.as_str().unwrap().to_string())
            .collect(),
    )
}

pub(crate) fn with_output(payload: &Value, path: &Path) -> Value {
    let mut payload = payload.clone();
    payload["outputPath"] = json!(path);
    payload
}

pub(crate) fn written(answer: &Value, key: &str) -> PathBuf {
    assert_eq!(answer["success"], true, "{answer}");
    PathBuf::from(answer[key].as_str().unwrap())
}

#[test]
fn an_xrechnung_through_the_host_is_the_file_the_sidecar_writes_on_its_own() {
    if !sidecar_available("xrechnung") {
        return;
    }
    let data = Data::new("xrechnung");
    let ctx = data.ctx();
    for name in [
        "08-xrechnung-standard-19.json",
        "09-xrechnung-storno.json",
        "10-xrechnung-reverse-charge.json",
        "11-xrechnung-skonto.json",
        "12-xrechnung-kleinunternehmer.json",
    ] {
        let (command, payload) = test_payload(name);
        let hosted_path = data
            .root
            .join("documents/Rechnungen")
            .join(name)
            .with_extension("xml");
        let own_path = data.root.join("own").join(name).with_extension("xml");

        let hosted = dispatch(
            &ctx,
            &command,
            json!({ "payload": with_output(&payload, &hosted_path) }),
        )
        .unwrap();
        let own = run_directly(&command, &with_output(&payload, &own_path));

        let hosted_xml = fs::read_to_string(written(&hosted, "xmlPath")).unwrap();
        let own_xml = fs::read_to_string(written(&own, "xmlPath")).unwrap();
        assert!(hosted_xml.contains("<rsm:CrossIndustryInvoice"), "{name}");
        assert_eq!(hosted_xml, own_xml, "{name}");
    }
}

#[test]
fn an_invoice_through_the_host_embeds_the_xml_the_sidecar_makes_on_its_own_in_a_pdf_a_3() {
    if !sidecar_available("invoice") {
        return;
    }
    let data = Data::new("invoice");
    let ctx = data.ctx();
    for name in ["01-standard-19.json", "05-reverse-charge.json"] {
        let (command, payload) = test_payload(name);
        let hosted_path = data
            .root
            .join("documents/Rechnungen")
            .join(name)
            .with_extension("pdf");
        let own_path = data.root.join("own").join(name).with_extension("pdf");

        let hosted = dispatch(
            &ctx,
            &command,
            json!({ "payload": with_output(&payload, &hosted_path) }),
        )
        .unwrap();
        let own = run_directly(&command, &with_output(&payload, &own_path));

        let hosted_pdf = written(&hosted, "pdfPath");
        let own_pdf = written(&own, "pdfPath");
        let xml_of = |pdf: &Path| {
            let answer = run_directly("extract_xml_only", &json!({ "pdfPath": pdf }));
            assert_eq!(answer["found"], true, "{name}: no XML attached: {answer}");
            answer["xml"].as_str().unwrap().to_string()
        };
        assert_eq!(xml_of(&hosted_pdf), xml_of(&own_pdf), "{name}");

        // What the repository checks of a PDF/A-3 (`test_typst_renderer.py`): the identification in
        // the XMP packet and the attached XML; the XML itself is what KoSIT validates.
        let (xmp, attachments) = declaration_of(&hosted_pdf);
        assert!(
            xmp.contains("pdfaid:part>3<") || xmp.contains("pdfaid:part=\"3\""),
            "{name}: PDF/A part 3"
        );
        assert!(
            xmp.contains("pdfaid:conformance>B<") || xmp.contains("pdfaid:conformance=\"B\""),
            "{name}: PDF/A conformance B"
        );
        assert!(
            attachments.iter().any(|a| a == "factur-x.xml"),
            "{name}: {attachments:?}"
        );
    }
}

#[test]
fn the_hosts_reading_of_a_pdf_is_the_sidecars() {
    if !sidecar_available("extract") {
        return;
    }
    let data = Data::new("extract");
    let ctx = data.ctx();
    let (command, payload) = test_payload("01-standard-19.json");
    let pdf = data.root.join("documents/Rechnungen/RE.pdf");
    let made = dispatch(
        &ctx,
        &command,
        json!({ "payload": with_output(&payload, &pdf) }),
    )
    .unwrap();
    assert_eq!(made["success"], true, "{made}");

    let hosted = dispatch(&ctx, "extract_zugferd", json!({ "pdfPath": pdf })).unwrap();

    assert_eq!(
        hosted,
        run_directly("extract_zugferd", &json!({ "pdfPath": pdf }))
    );
    assert_eq!(hosted["success"], true);
}

#[test]
fn a_preview_lands_in_the_cache_whatever_the_payload_names() {
    if !sidecar_available("preview") {
        return;
    }
    let data = Data::new("preview");
    let ctx = data.ctx();
    let (_, payload) = test_payload("01-standard-19.json");
    let elsewhere = data.root.join("documents/Rechnungen/RE-1.pdf");

    let answer = dispatch(
        &ctx,
        "generate_pdf_preview",
        json!({ "kind": "invoice", "id": 5, "payload": with_output(&payload, &elsewhere) }),
    )
    .unwrap();

    // The sidecar answers with the resolved path, which on Windows is the long form of a short
    // temp folder name (`RUNNER~1`); the same folder is meant.
    let preview = written(&answer, "pdfPath");
    assert_eq!(
        fs::canonicalize(preview.parent().unwrap()).unwrap(),
        fs::canonicalize(data.root.join("cache/pdf-preview")).unwrap()
    );
    assert!(!elsewhere.exists());
}

#[test]
fn the_sheet_and_the_text_fields_come_back_as_the_sidecar_answers_them() {
    if !sidecar_available("sheet") {
        return;
    }
    let data = Data::new("sheet");
    let ctx = data.ctx();
    let (_, mut payload) = test_payload("01-standard-19.json");
    payload["kind"] = json!("invoice");

    let sheet = dispatch(&ctx, "render_document_html", json!({ "payload": payload })).unwrap();
    let fields = dispatch(
        &ctx,
        "extract_text_fields",
        json!({ "text": "Rechnung RE-2026-0042\nGesamt 119,00 EUR" }),
    )
    .unwrap();

    assert_eq!(sheet["success"], true, "{sheet}");
    assert!(sheet["html"].as_str().unwrap().contains("RE-2026-TEST-01"));
    assert_eq!(fields["success"], true, "{fields}");
}
