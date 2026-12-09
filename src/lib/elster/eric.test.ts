import { describe, expect, it } from "vitest";
import type { Settings } from "$lib/db/schema";
import type { UstvaReport, UstvaRow, UstvaSummary } from "$lib/reports/ustva";
import { ericFindings, passedValidation, serverProblems, ustvaFilingRecord, ustvaSubmission, type EricResult } from "./eric";

/** A made-up Hersteller-ID; the real one is a build secret. */
const ID = "12345";

const SETTINGS = {
  companyName: "Müller IT-Services",
  ownerName: "Jana Müller",
  street: "Testgasse 13",
  postalCode: "10115",
  city: "Berlin",
  phone: "",
  email: "jana@example.de",
  taxNumber: "97/815/08154",
  taxOfficeState: "BE",
} as Settings;

function row(kz: string, amount: number, wholeEuros = true): UstvaRow {
  return { kz, label: "", amount, wholeEuros, computedFrom: "" };
}

const REPORT: UstvaReport = {
  period: { year: 2026, kind: "quarter", index: 4 },
  dateFrom: 0,
  dateTo: 0,
  vatAccounting: "accrual",
  rows: [row("81", 1_000_000), row("66", 12_345, false)],
};
const SUMMARY: UstvaSummary = { kind: "computed", outputVatCent: 190_000, inputVatCent: 12_345, payableCent: 177_655 };
const INPUT = { report: REPORT, summary: SUMMARY, settings: SETTINGS, isCorrection: true, createdOn: new Date(2026, 11, 3) };

/** ERiC 44's answer to a UStVA with Kennzahl 47 but without 46, as returned. */
const PLAUSIBILITY_ERROR = `<?xml version="1.0" encoding="UTF-8"?>
<EricBearbeiteVorgang xmlns="http://www.elster.de/EricXML/1.2/EricBearbeiteVorgang">
	<FehlerRegelpruefung>
		<Nutzdatenticket>1</Nutzdatenticket>
		<Feldidentifikator>/Anmeldungssteuern[1]/Steuerfall[1]/Umsatzsteuervoranmeldung[1]/Kz46[1]</Feldidentifikator>
		<Mehrfachzeilenindex>1</Mehrfachzeilenindex>
		<LfdNrVordruck>1</LfdNrVordruck>
		<VordruckZeilennummer>30</VordruckZeilennummer>
		<RegelName>/Anmeldungssteuern/Steuerfall/Umsatzsteuervoranmeldung/UStVA_Kz46_47_Gemeinsam</RegelName>
		<FachlicheFehlerId>110085066</FachlicheFehlerId>
		<Text>Die Felder '\$/Elster[1]/DatenTeil[1]/Nutzdatenblock[1]/Nutzdaten[1]/Anmeldungssteuern[1]/Steuerfall[1]/Umsatzsteuervoranmeldung[1]/Kz46[1]\$' und '\$/Elster[1]/DatenTeil[1]/Nutzdatenblock[1]/Nutzdaten[1]/Anmeldungssteuern[1]/Steuerfall[1]/Umsatzsteuervoranmeldung[1]/Kz47[1]\$' sind gemeinsam einzugeben.</Text>
	</FehlerRegelpruefung>
</EricBearbeiteVorgang>`;

/** ELSTER's answer to a successful test send, as returned (encrypted fields left out). */
const SERVER_ACCEPTED = `<?xml version="1.0" encoding="UTF-8"?><Elster xmlns="http://www.elster.de/elsterxml/schema/v11"><TransferHeader version="11"><Verfahren>ElsterAnmeldung</Verfahren><DatenArt>UStVA</DatenArt><Vorgang>send-Auth</Vorgang><TransferTicket>eh3374rwww12122jrg9bj611iaeod4vv</TransferTicket><Testmerker>700000004</Testmerker><RC><Rueckgabe><Code>0</Code><Text>Daten wurden erfolgreich angenommen.</Text></Rueckgabe><Stack><Code></Code><Text></Text></Stack></RC></TransferHeader><DatenTeil></DatenTeil></Elster>`;

function result(overrides: Partial<EricResult>): EricResult {
  return {
    code: 0,
    message: "",
    details: "",
    serverResponse: null,
    transferTicket: null,
    delivery: null,
    pending: null,
    protocolError: null,
    keepError: null,
    testTransmission: false,
    ...overrides,
  };
}

describe("ustvaSubmission", () => {
  it("sends the Anmeldung with the own Hersteller-ID to the Finanzamt of the tax number", () => {
    const submission = ustvaSubmission(INPUT, ID);

    expect(submission.return).toEqual({ kind: "ustva", year: 2026 });
    expect(submission.taxOffice).toBe("1197");
    expect(submission.supplier).toBe("Müller IT-Services");
    expect(submission.payload.startsWith('<Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/ustva/v2026"')).toBe(true);
    expect(submission.payload).toContain("<Zeitraum>44</Zeitraum>");
    expect(submission.payload).toContain("<Kz09>12345</Kz09>\n      <Kz10>1</Kz10>");
    expect(submission.payload).not.toContain("<?xml");
  });

  it("refuses a tax number ELSTER cannot read", () => {
    expect(() => ustvaSubmission({ ...INPUT, settings: { ...SETTINGS, taxNumber: "" } }, ID)).toThrow();
  });
});

describe("ericFindings", () => {
  it("names the field and the rule text, with ERiC's paths shortened to the Kennzahl", () => {
    expect(ericFindings(PLAUSIBILITY_ERROR)).toEqual([
      { kind: "error", field: "Kennzahl 46", text: "Die Felder Kennzahl 46 und Kennzahl 47 sind gemeinsam einzugeben." },
    ]);
  });

  it("reads hints apart from errors", () => {
    const details = "<EricBearbeiteVorgang><Hinweis><Feldidentifikator>/A[1]/Kz83[1]</Feldidentifikator><Text>Bitte pr&#252;fen &amp; best&#228;tigen</Text></Hinweis></EricBearbeiteVorgang>";
    expect(ericFindings(details)).toEqual([{ kind: "hint", field: "Kennzahl 83", text: "Bitte pr&#252;fen & best&#228;tigen" }]);
  });

  it("names the fields of the ZM as the report does", () => {
    const details =
      "<EricBearbeiteVorgang><Hinweis><Feldidentifikator>knre_UstIdNr_Erwerber</Feldidentifikator><Text>unschlüssig</Text></Hinweis></EricBearbeiteVorgang>";
    expect(ericFindings(details)).toEqual([{ kind: "hint", field: "USt-IdNr. des Kunden", text: "unschlüssig" }]);
  });

  it("finds nothing in a success", () => {
    expect(ericFindings('<EricBearbeiteVorgang xmlns="x"><Erfolg/></EricBearbeiteVorgang>')).toEqual([]);
  });
});

describe("serverProblems", () => {
  it("reports nothing when ELSTER accepted the data", () => {
    expect(serverProblems(SERVER_ACCEPTED)).toEqual([]);
    expect(serverProblems(null)).toEqual([]);
  });

  it("lists the texts of return codes other than 0", () => {
    const answer = "<Elster><RC><Rueckgabe><Code>610101292</Code><Text>Nutzdatenheader fehlerhaft</Text></Rueckgabe></RC></Elster>";
    expect(serverProblems(answer)).toEqual(["Nutzdatenheader fehlerhaft"]);
  });
});

describe("passedValidation", () => {
  it("accepts success and hints, nothing else", () => {
    expect(passedValidation(result({ code: 0 }))).toBe(true);
    expect(passedValidation(result({ code: 610_001_003 }))).toBe(true);
    expect(passedValidation(result({ code: 610_001_002 }))).toBe(false);
  });
});

describe("ustvaFilingRecord", () => {
  it("records the declared values of the period", () => {
    expect(ustvaFilingRecord(INPUT)).toEqual({
      table: "vat",
      filing: { kennzahlen: { "66": 12_345, "81": 1_000_000 }, payableCent: 177_655, period: REPORT.period, isCorrection: true },
    });
  });

  it("refuses a period without a Voranmeldung before anything is sent", () => {
    expect(() => ustvaFilingRecord({ ...INPUT, summary: { kind: "kleinunternehmer" } })).toThrow(
      "Für diesen Zeitraum ist keine Voranmeldung abzugeben.",
    );
  });
});
