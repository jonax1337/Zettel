//! The ElsterXML envelope around the Nutzdaten the frontend builds. The
//! envelope carries the Hersteller-ID and the Testmerker, so both stay in Rust:
//! the ID is a build secret, and whether a send is real is decided by the build.

use serde::Deserialize;

/// Marks a transmission as a test case that ELSTER accepts but never processes.
pub const TEST_MARKER: &str = "700000004";
/// `DatenLieferant` in the TransferHeader schema (th000011_extern.xsd).
const SUPPLIER_MAX_CHARS: usize = 256;
const SUCCESS_RETURN_CODE: &str = "0";

/// The ZM goes to the Bundeszentralamt für Steuern, not to a Finanzamt
/// (ERiC-Entwicklerhandbuch, Datenart ZMDO).
const BZST_RECIPIENT: &str = "BF";

/// A return ERiC can check and send: the Umsatzsteuer-Voranmeldung, the
/// Umsatzsteuererklärung, the Anlage EÜR and the Zusammenfassende Meldung.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Return {
    Ustva { year: i32 },
    Ust { year: i32 },
    Euer { year: i32 },
    Zm { year: i32 },
}

impl Return {
    fn procedure(self) -> &'static str {
        match self {
            Return::Ustva { .. } => "ElsterAnmeldung",
            Return::Ust { .. } | Return::Euer { .. } => "ElsterErklaerung",
            Return::Zm { .. } => "ElsterExtern",
        }
    }

    fn data_type(self) -> &'static str {
        match self {
            Return::Ustva { .. } => "UStVA",
            Return::Ust { .. } => "USt",
            Return::Euer { .. } => "EUER",
            Return::Zm { .. } => "ZMDO",
        }
    }

    /// The root element the Nutzdaten must start with.
    fn payload_root(self) -> &'static str {
        match self {
            Return::Ustva { .. } => "<Anmeldungssteuern ",
            Return::Ust { .. } => "<E50 ",
            Return::Euer { .. } => "<E77 ",
            Return::Zm { .. } => "<zm ",
        }
    }

    pub fn year(self) -> i32 {
        match self {
            Return::Ustva { year }
            | Return::Ust { year }
            | Return::Euer { year }
            | Return::Zm { year } => year,
        }
    }

    /// The `datenartVersion` ERiC expects, e.g. `UStVA_2026` (Datenartversionmatrix of the ERiC
    /// documentation); the ZM has one schema for every year.
    pub fn data_type_version(self) -> String {
        match self {
            Return::Zm { .. } => self.data_type().to_string(),
            _ => format!("{}_{}", self.data_type(), self.year()),
        }
    }
}

/// What the frontend submits: the Nutzdaten without XML declaration, the
/// four-digit Bundesfinanzamtsnummer (none for the ZM) and the name of the
/// data supplier.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Submission {
    #[serde(rename = "return")]
    pub kind: Return,
    pub payload: String,
    pub tax_office: Option<String>,
    pub supplier: String,
}

impl Submission {
    /// The `Empfaenger` of the NutzdatenHeader as its `id` and content.
    fn recipient(&self) -> Result<(&'static str, &str), String> {
        if let Return::Zm { .. } = self.kind {
            return Ok(("L", BZST_RECIPIENT));
        }
        match self.tax_office.as_deref() {
            Some(office) if is_digits(office, 4) => Ok(("F", office)),
            _ => Err("Die Finanzamtsnummer muss vierstellig sein.".into()),
        }
    }
}

/// The complete ElsterXML document for `submission`. `test_marker` is
/// `Some(TEST_MARKER)` for a test transmission and `None` for a real one.
pub fn elster_document(
    submission: &Submission,
    manufacturer_id: &str,
    test_marker: Option<&str>,
    product_version: &str,
) -> Result<String, String> {
    let kind = submission.kind;
    let payload = submission.payload.trim();
    if !payload.starts_with(kind.payload_root()) {
        return Err("Die Nutzdaten passen nicht zur Steuerart.".into());
    }
    let (recipient_kind, recipient) = submission.recipient()?;
    let supplier = submission.supplier.trim();
    if supplier.is_empty() {
        return Err("Der Datenlieferant fehlt.".into());
    }
    if supplier.chars().count() > SUPPLIER_MAX_CHARS {
        return Err(format!(
            "Name und Anschrift sind für ELSTER zu lang (höchstens {SUPPLIER_MAX_CHARS} Zeichen)."
        ));
    }
    let test_marker_line = test_marker
        .map(|marker| format!("\n    <Testmerker>{}</Testmerker>", escape(marker)))
        .unwrap_or_default();
    Ok(format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<Elster xmlns="http://www.elster.de/elsterxml/schema/v11">
  <TransferHeader version="11">
    <Verfahren>{procedure}</Verfahren>
    <DatenArt>{data_type}</DatenArt>
    <Vorgang>send-Auth</Vorgang>{test_marker_line}
    <HerstellerID>{manufacturer_id}</HerstellerID>
    <DatenLieferant>{supplier}</DatenLieferant>
    <Datei>
      <Verschluesselung>CMSEncryptedData</Verschluesselung>
      <Kompression>GZIP</Kompression>
    </Datei>
  </TransferHeader>
  <DatenTeil>
    <Nutzdatenblock>
      <NutzdatenHeader version="11">
        <NutzdatenTicket>1</NutzdatenTicket>
        <Empfaenger id="{recipient_kind}">{recipient}</Empfaenger>
        <Hersteller>
          <ProduktName>Zettel</ProduktName>
          <ProduktVersion>{product_version}</ProduktVersion>
        </Hersteller>
      </NutzdatenHeader>
      <Nutzdaten>
{payload}
      </Nutzdaten>
    </Nutzdatenblock>
  </DatenTeil>
</Elster>
"#,
        procedure = kind.procedure(),
        data_type = kind.data_type(),
        manufacturer_id = escape(manufacturer_id),
        supplier = escape(supplier),
        product_version = escape(product_version),
    ))
}

/// The TransferTicket from ELSTER's answer to a send, if it names one.
pub fn transfer_ticket(server_response: &str) -> Option<String> {
    let start = server_response.find("<TransferTicket>")? + "<TransferTicket>".len();
    let end = start + server_response[start..].find("</TransferTicket>")?;
    Some(server_response[start..end].trim().to_string()).filter(|ticket| !ticket.is_empty())
}

/// Whether ELSTER's answer confirms that it received the data: it names a
/// TransferTicket and every return code in it is 0.
pub fn accepted(server_response: &str) -> bool {
    let codes: Vec<&str> = elements(server_response, "Rueckgabe")
        .filter_map(|block| elements(block, "Code").next())
        .collect();
    transfer_ticket(server_response).is_some()
        && !codes.is_empty()
        && codes.iter().all(|code| code.trim() == SUCCESS_RETURN_CODE)
}

/// The contents of every `<tag>…</tag>` in `xml`, in order; no nesting of the same tag.
fn elements<'a>(xml: &'a str, tag: &str) -> impl Iterator<Item = &'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let mut rest = xml;
    std::iter::from_fn(move || {
        let start = rest.find(&open)? + open.len();
        let end = start + rest[start..].find(&close)?;
        let content = &rest[start..end];
        rest = &rest[end + close.len()..];
        Some(content)
    })
}

pub fn is_digits(text: &str, len: usize) -> bool {
    text.len() == len && text.bytes().all(|b| b.is_ascii_digit())
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAYLOAD: &str = r#"<Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/ustva/v2026" version="2026"></Anmeldungssteuern>"#;
    /// A made-up ID; the real one is a build secret and never in the repository.
    const ID: &str = "12345";

    fn submission() -> Submission {
        Submission {
            kind: Return::Ustva { year: 2026 },
            payload: PAYLOAD.into(),
            tax_office: Some("1096".into()),
            supplier: "Müller & Söhne".into(),
        }
    }

    #[test]
    fn wraps_the_payload_with_the_test_marker_of_a_test_transmission() {
        let doc = elster_document(&submission(), ID, Some(TEST_MARKER), "0.29.0").unwrap();
        assert!(
            doc.contains("<Verfahren>ElsterAnmeldung</Verfahren>\n    <DatenArt>UStVA</DatenArt>")
        );
        assert!(doc.contains(
            "<Testmerker>700000004</Testmerker>\n    <HerstellerID>12345</HerstellerID>"
        ));
        assert!(doc.contains("<DatenLieferant>Müller &amp; Söhne</DatenLieferant>"));
        assert!(doc.contains(r#"<Empfaenger id="F">1096</Empfaenger>"#));
        assert!(doc.contains(&format!("<Nutzdaten>\n{PAYLOAD}\n      </Nutzdaten>")));
    }

    #[test]
    fn a_real_transmission_has_no_test_marker() {
        let doc = elster_document(&submission(), ID, None, "0.29.0").unwrap();
        assert!(!doc.contains("Testmerker"));
    }

    #[test]
    fn rejects_a_payload_of_another_return_and_a_malformed_tax_office() {
        let mut other = submission();
        other.payload = "<E10 version=\"2025\"/>".into();
        assert!(elster_document(&other, ID, None, "0.29.0").is_err());
        let mut office = submission();
        office.tax_office = Some("109".into());
        assert!(elster_document(&office, ID, None, "0.29.0").is_err());
    }

    #[test]
    fn names_the_data_type_version_by_year() {
        assert_eq!(
            Return::Ustva { year: 2025 }.data_type_version(),
            "UStVA_2025"
        );
        assert_eq!(Return::Ust { year: 2026 }.data_type_version(), "USt_2026");
        assert_eq!(Return::Euer { year: 2025 }.data_type_version(), "EUER_2025");
        assert_eq!(Return::Zm { year: 2025 }.data_type_version(), "ZMDO");
    }

    #[test]
    fn a_zm_goes_to_the_bzst_without_a_tax_office() {
        let zm = Submission {
            kind: Return::Zm { year: 2025 },
            payload:
                r#"<zm xmlns="http://www.elster.de/elsterxml/schema/v11" version="000005"></zm>"#
                    .into(),
            tax_office: None,
            ..submission()
        };
        let doc = elster_document(&zm, ID, Some(TEST_MARKER), "0.29.0").unwrap();
        assert!(doc.contains("<Verfahren>ElsterExtern</Verfahren>\n    <DatenArt>ZMDO</DatenArt>"));
        assert!(doc.contains(r#"<Empfaenger id="L">BF</Empfaenger>"#));
    }

    #[test]
    fn an_anmeldung_without_tax_office_is_refused() {
        let mut without = submission();
        without.tax_office = None;
        assert!(elster_document(&without, ID, None, "0.29.0").is_err());
    }

    #[test]
    fn an_erklaerung_goes_by_the_procedure_elster_erklaerung() {
        let ust = Submission {
            kind: Return::Ust { year: 2025 },
            payload: r#"<E50 xmlns="http://finkonsens.de/elster/elstererklaerung/ust/e50/v2025" version="2025"></E50>"#.into(),
            ..submission()
        };
        let doc = elster_document(&ust, ID, Some(TEST_MARKER), "0.29.0").unwrap();
        assert!(
            doc.contains("<Verfahren>ElsterErklaerung</Verfahren>\n    <DatenArt>USt</DatenArt>")
        );
        let wrong_root = Submission {
            kind: Return::Euer { year: 2025 },
            ..ust
        };
        assert!(elster_document(&wrong_root, ID, None, "0.29.0").is_err());
    }

    #[test]
    fn reads_the_transfer_ticket_from_the_server_answer() {
        let answer = "<Elster><TransferHeader><TransferTicket>abc123</TransferTicket></TransferHeader></Elster>";
        assert_eq!(transfer_ticket(answer).as_deref(), Some("abc123"));
        assert_eq!(transfer_ticket("<Elster/>"), None);
    }

    #[test]
    fn limits_the_data_supplier_to_the_schema_length() {
        let mut long = submission();
        long.supplier = "x".repeat(SUPPLIER_MAX_CHARS);
        assert!(elster_document(&long, ID, None, "0.29.0").is_ok());
        long.supplier.push('x');
        assert!(elster_document(&long, ID, None, "0.29.0").is_err());
    }

    /// ELSTER's answer to a successful test send, as returned (DatenTeil left out).
    const SERVER_ACCEPTED: &str = "<Elster><TransferHeader version=\"11\"><TransferTicket>eh3374rwww12122jrg9bj611iaeod4vv</TransferTicket><Testmerker>700000004</Testmerker><RC><Rueckgabe><Code>0</Code><Text>Daten wurden erfolgreich angenommen.</Text></Rueckgabe><Stack><Code></Code><Text></Text></Stack></RC></TransferHeader><DatenTeil></DatenTeil></Elster>";

    #[test]
    fn an_answer_with_ticket_and_only_code_0_confirms_receipt() {
        assert!(accepted(SERVER_ACCEPTED));
    }

    #[test]
    fn an_answer_with_an_error_code_or_without_ticket_does_not() {
        let rejected = SERVER_ACCEPTED.replace(
            "<Code>0</Code><Text>Daten wurden erfolgreich angenommen.</Text></Rueckgabe>",
            "<Code>0</Code><Text>ok</Text></Rueckgabe><Rueckgabe><Code>610101292</Code><Text>Nutzdatenheader fehlerhaft</Text></Rueckgabe>",
        );
        assert!(!accepted(&rejected));
        assert!(!accepted(
            &SERVER_ACCEPTED.replace("eh3374rwww12122jrg9bj611iaeod4vv", "")
        ));
        assert!(!accepted(
            "<Elster><TransferTicket>abc</TransferTicket></Elster>"
        ));
        assert!(!accepted(""));
    }
}
