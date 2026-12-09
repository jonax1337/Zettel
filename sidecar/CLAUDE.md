# Python-Sidecar — Claude Code Context

Gilt für `sidecar/`. Projektweite Regeln stehen in der Root-`CLAUDE.md`.

## Aufbau
- `sidecar/main.py` (JSON-RPC über stdin/stdout), `sidecar/invoice/` (PDF, ZUGFeRD/XRechnung-XML, Extraktion), `sidecar/templates/`, `sidecar/bank/` (CAMT/MT940).
- Rust startet den Sidecar je Anfrage als eigenen Prozess (`SidecarLaunch` in `src-tauri/core/src/sidecar.rs`, Methoden heißen wie die Tauri-Commands).
- Liest der Sidecar ein weiteres Pfadfeld aus den Nutzdaten, scheitert ein Server-Test, der die Python-Quellen liest (`checkedDocument`, `server/CLAUDE.md`).
- Die CLI (`cli/zettel.py`) ruft den Sidecar ebenfalls auf und spiegelt Logik der App (`cli/CLAUDE.md`).

## Sidecar (dev)
```bash
cd sidecar
python -m venv .venv
.venv/Scripts/activate     # Win — bash: source .venv/bin/activate
pip install -r requirements.txt
pytest                     # einige Tests brauchen den lokalen KoSIT-Validator (tools/download-validator.sh)
python build.py            # PyInstaller-Bundle nach sidecar/dist/ (pyinstaller==6.22.3 im venv, gleicher Pin in build.yml)
```
- Dev-Python-Lookup: `ZETTEL_PYTHON` → `sidecar/.venv` → `python` im PATH.
- **GTK3-Runtime (Windows):** `_add_gtk_dll_path` in `main.py` sucht frozen → exe-dir → `C:\Program Files\GTK3-Runtime Win64\` → msys64; Override `ZETTEL_GTK_PATH`. Der Windows-Build kopiert **jede** `.dll` aus dem GTK-Dir neben die exe (keine Allowlist, die GTK-Varianten shippen verschiedene Lib-Versionen).
- **Linux/macOS:** WeasyPrint lädt Pango/Cairo dynamisch (`libpango1.0-0 libcairo2 libgdk-pixbuf2.0-0` bzw. `brew install pango cairo gdk-pixbuf`).
- Sidecar und CLI sind PyInstaller-Ordner mit Modulen als `.pyc` (`--debug noarchive`); Begründung und Bündelung im Installer in `cli/CLAUDE.md`.

**Validator (dev):** `src-tauri/core/src/validator.rs` sucht Validator und Java in dieser Reihenfolge: dev `tools/` (nur Debug-Build) → Release-Resources `kosit-validator/`, `jre/bin/java` (bei `zettel-host` der Ordner neben der Datei oder `--resources`) → System-`java`. Die Tests dazu (`src-tauri/host/src/validator_tests.rs`) melden fehlende Werkzeuge auf stderr und bestehen, `ZETTEL_REQUIRE_VALIDATOR=1` macht das zum Fehler (`server.yml`). Im Dev-Build braucht der Validator `tools/jre` (`tools/build-jre.sh`, jlink-JRE) und `tools/kosit-validator` (`tools/download-validator.sh`).

## Beleg-Blatt
Die Detailseiten von Rechnung und Angebot (und der Mahnungs-Editor) zeigen das Dokument als **Blatt**: `render_document_html` (`sidecar/invoice/html_preview.py`) rendert aus denselben Jinja-Vorlagen und demselben Stylesheet wie das PDF ein eigenständiges HTML, `DocumentSheet.svelte` skaliert es. Der Pfad liest nur: keine Nummer, keine Aufzeichnung, keine Datei, WeasyPrint wird nicht geladen. Eine Änderung an den PDF-Vorlagen betrifft Blatt, Vorschau und PDF zugleich; Blatt und PDF nie getrennt pflegen. PDF-Vorschau (`generate_preview`, No-Write-Garantie): `src/lib/sidecar/CLAUDE.md`.

## ZUGFeRD / EN-16931 Gotchas
- **BR-CO-26 + Kleinunternehmer:** Fehlt `company.vatId`, emittiert `zugferd-en16931.xml.j2` `<ram:ID>{{ taxNumber }}</ram:ID>` (BT-29) als Fallback **vor** `<ram:Name>` (XSD-Reihenfolge!). Die FC-`SpecifiedTaxRegistration` bleibt zusätzlich (B2B-Portale erwarten sie). Conditional nicht entfernen.
- **Jinja autoescape:** Env nutzt `autoescape=True`, **nicht** `select_autoescape(["html","xml"])` — das prüft nur die letzte Extension, `.xml.j2` matcht nicht, `&`/`<`/`>` in User-Strings würden `xmlParseEntityRef: no name` werfen.
- **Storno-XML** (CII Credit Note): `InvoiceReferencedDocument` gehört in `ApplicableHeaderTradeSettlement` (NICHT `…Agreement`); Beträge durchgängig negativ.
- **Reverse-Charge:** intra-EU = `CategoryCode K` + ExemptionReason „VAT exempt for EEA intra-community supply…"; Drittland = `G` + „Export outside EU". Buyer-USt-IdNr. in `<ram:SpecifiedTaxRegistration schemeID="VA">`.
- **Leistungszeitraum:** Header-Period (BG-14, BT-73/74) gewinnt gegen `delivery_date` (BT-72), wenn beide gesetzt sind; XOR app-seitig erzwungen. Line-Period (BG-26) optional; Einzeltag = `start = end`. Lange Beschreibung in `*_items.long_description` (BT-154) zusätzlich zu `name` (BT-153).
- Profile-URNs und Rendering in `sidecar/invoice/zugferd.py`; Angebot ist PDF/A-3b ohne XML.
- Beim Ändern von `sidecar/templates/zugferd-en16931.xml.j2` mindestens eine erzeugte PDF gegen einen Validator prüfen (`CONTRIBUTING.md`, Tests).

## XRechnung
- `render_xrechnung_xml` nutzt **dasselbe** Template `zugferd-en16931.xml.j2` mit `xrechnung`-Schalter; Ausgabe ist eine eigenständige `.xml` neben dem PDF (`generate_xrechnung`).
- Unterschiede zum Factur-X-XML: `BusinessProcess`-ID (BT-23) vor der Guideline; `DefinedTradeContact` (BR-DE-2/5/6/7) **zwischen** `Name` und `PostalTradeAddress`; `URIUniversalCommunication` (BT-34/BT-49) **nach** der Adresse; `ShipToTradeParty` nur bei Reverse Charge intra-EU (BR-IC-12, mit voller Adresse, BR-DE-10/11); Skonto als `#SKONTO#TAGE=n#PROZENT=n.nn#`-Zeile mit abschließendem Zeilenumbruch in `Description` statt `ApplicableTradePaymentDiscountTerms` (BR-DE-18); Stornozeilen mit negativer Menge (PEPPOL-R120).
- Pflichtangaben prüft vorab `src/lib/xrechnung/preflight.ts` (CLI-Spiegel `missing_xrechnung_fields`, geteilte Cases in `invoice-parity.json`). Käuferreferenz (BT-10, Leitweg-ID) wird beim Anlegen vom Kunden kopiert (`resolveBuyerReference`), Stornos erben die der Originalrechnung.
