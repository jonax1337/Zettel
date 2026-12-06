//! The validator commands through `dispatch`, against the real KoSIT validator and a JRE: what a
//! connected desktop app gets from the server is what the desktop app gets from itself.
//!
//! They need `tools/kosit-validator` and `tools/jre` in the repository (`tools/download-validator.sh`,
//! `tools/build-jre.sh`) or a `kosit-validator/` and `jre/` beside the executable. Without them they
//! say so on stderr and pass, so the Rust job of the CI, which has neither, stays green;
//! `ZETTEL_REQUIRE_VALIDATOR=1` turns that into a failure, which `server.yml` sets. The PDF test also
//! needs the sidecar (`sidecar_tests.rs`).

use std::fs;

use serde_json::{json, Value};

use crate::dispatch;
use crate::sidecar_tests::{repository, sidecar_available, test_payload, with_output, written};
use crate::tests::Data;

/// Whether the validator and a Java run here; says so when they do not.
fn validator_available(test: &str, data: &Data) -> bool {
    let status = dispatch(&data.ctx(), "validator_status", json!({})).unwrap();
    if status["installed"] == true && status["has_java"] == true {
        return true;
    }
    assert!(
        std::env::var_os("ZETTEL_REQUIRE_VALIDATOR").is_none(),
        "{test}: no validator that can run here and ZETTEL_REQUIRE_VALIDATOR is set: {status}"
    );
    eprintln!("{test}: SKIPPED, no KoSIT validator with a Java (tools/ or beside the executable): {status}");
    false
}

fn golden_xrechnung() -> String {
    fs::read_to_string(repository().join("sidecar/tests/goldens/08-xrechnung-standard-19.xml"))
        .unwrap()
}

fn report_of(data: &Data, command: &str, arg: &str, path: &str) -> Value {
    dispatch(&data.ctx(), command, json!({ arg: path })).unwrap()
}

#[test]
fn the_status_names_the_validator_and_the_java_it_runs_with() {
    let data = Data::new("validator-status");
    if !validator_available("status", &data) {
        return;
    }

    let status = dispatch(&data.ctx(), "validator_status", json!({})).unwrap();

    assert!(status["java_version"].as_str().unwrap().contains("version"));
    assert!(
        std::path::Path::new(status["validator_dir"].as_str().unwrap())
            .join("validator.jar")
            .is_file()
    );
}

#[test]
fn an_xrechnung_is_valid_and_one_without_its_total_is_not() {
    let data = Data::new("validator-xml");
    if !validator_available("xml", &data) {
        return;
    }
    let good = data.root.join("documents/Rechnungen/gut.xml");
    let broken = data.root.join("documents/Rechnungen/kaputt.xml");
    fs::create_dir_all(good.parent().unwrap()).unwrap();
    let xml = golden_xrechnung();
    fs::write(&good, &xml).unwrap();
    let total = xml.find("<ram:GrandTotalAmount>").unwrap();
    let total_end = total
        + xml[total..].find("</ram:GrandTotalAmount>").unwrap()
        + "</ram:GrandTotalAmount>".len();
    fs::write(&broken, format!("{}{}", &xml[..total], &xml[total_end..])).unwrap();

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
    assert!(valid["scenario"].as_str().is_some(), "{valid}");
    assert_eq!(invalid["valid"], false, "{invalid}");
    assert!(
        !invalid["findings"].as_array().unwrap().is_empty(),
        "{invalid}"
    );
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
    if !validator_available("pdf", &data) || !sidecar_available("validator-pdf") {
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
