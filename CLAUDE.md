# Zettel — Claude Code Context

Offline-first invoice generator for German freelancers / Kleinunternehmer. **Tauri 2 + Svelte 5 + Python sidecar.** ZUGFeRD/Factur-X PDF/A-3 und XRechnung. Release-Historie in `CHANGELOG.md` — hier nicht duplizieren. Zahlen (Tests, Schema-Version, Release-Stand) stehen hier bewusst nicht; sie veralten. Schema-Version: `src/lib/utils/schema-version.ts` ist die Quelle, jede Migration hebt sie an.

## Karte
- **Frontend** `src/`: `routes/` (ein Screen pro Route, Teile in Unterordnern: `routes/time/`, `routes/settings/`, `routes/invoice/` mit `invoice/detail/` für die Beleg-Seiten, `routes/parts/` mit `list/` (Listenmuster, Rechnungs-Reiter), `editor/` (Blatt-Editoren), `customer/`, `dashboard/`, `expense/`, `bank/`, `reports/`, `entity/`), `lib/ui/` (Wrapper über Bits UI), `lib/components/` (u. a. `DocumentSheet.svelte`, Charts), `lib/db/` (SQLite-Queries, Migrationen, Audit/Siegel), Fachlogik in `lib/{tax,reports,elster,export,dashboard,time,mail,xrechnung,bank,sidecar,transactions,flat-rates,assets,utils}`. Seitenleiste, Befehlspalette und Einstellungsseiten leiten sich aus `src/lib/navigation.ts` ab; neue Seiten dort eintragen, nicht an mehreren Stellen.
- **Rust** `src-tauri/src/`: `lib.rs` (Plugin-Init, Migrations-Registry, Command-Registrierung), `sidecar.rs`, `validator.rs` (KoSIT/Java), `backup.rs` + `crypto.rs`, `tenants.rs` + `sandbox.rs` + `paths.rs`, `mail.rs`, `updates.rs`, `exchange.rs`, `fs_export.rs`, `year_archive.rs` (Jahresarchiv-ZIP), `eric/` (ELSTER-Versand über ERiC, per `libloading`; Aufbau, Testmerker und Abnahmetest in `docs/elster-eric.md`).
- **Sidecar** `sidecar/`: `main.py` (JSON-RPC über stdin/stdout), `invoice/` (PDF, ZUGFeRD/XRechnung-XML, Extraktion), `templates/`, `bank/` (CAMT/MT940).
- **CLI** `cli/zettel.py`: headless-DB-Steuerung (Details `cli/README.md`).
- **Docs**: `COMPLIANCE.md`, `PRIVACY.md`, `SECURITY.md`, `docs/` (Verfahrensdokumentation, DATEV, Auto-Update). Ändert sich Verhalten, das dort beschrieben ist, die Doku mitziehen.
- Genauere Orientierung: Code lesen, nicht hier nachschlagen.

## Stack & Commands
| Layer | Tech |
|---|---|
| Frontend | Svelte 5 (runes), TypeScript strict, Vite, Tailwind v4, Bits UI 2 (Node ≥ 22.12), `svelte-spa-router` (hash) |
| Persistenz | `@tauri-apps/plugin-sql` (SQLite); Drizzle nur als Type-Source (`schema.ts`) |
| PDF/XML | WeasyPrint + Jinja2 oder Typst (`typst`-Paket, Wahl `settings.pdf_renderer`), `factur-x` + `lxml` (Sidecar) |
| E-Rechnung-Validierung | KoSIT-Validator (`validator.jar`, **Java**) auf gebundelter jlink-JRE, von Rust als CLI gespawnt |
| Tests | Vitest (inkl. echte SQLite-DB via `src/lib/db/sqlite-test-db.ts`; Zeitzone in `vite.config.ts` auf Europe/Berlin gepinnt), Pytest (`sidecar/tests/`), `cargo test` |

`pnpm tauri:dev` (App) · `pnpm dev` (nur Frontend, DB-Calls schlagen fehl) · `pnpm check` · `pnpm test` · `pnpm tauri:build` (mit `tauri.bundle.conf.json`-Overlay) · `cd sidecar && pytest`.

## Frontend-Konventionen
- **Svelte 5 runes only** (`$state`, `$derived`, `$effect`, `$props`). Kein `export let`, keine Legacy-Stores in Components, kein SvelteKit.
- **Alle Form-/Edit-Screens via `push("/...")`** — niemals ein neues Tauri-`WebviewWindow` öffnen (`capabilities/default.json:windows` bleibt `["main"]`).
- UI aus `src/lib/ui/` (shadcn-Stil über Bits UI), Theme-Tokens in `theme.svelte.ts`, Icons aus `$lib/brand-icons` (Phosphor `regular`, Gewicht `fill` per `filled` für aktive Zustände; `nodes.ts` erzeugt `scripts/gen-brand-icons.mjs`). Wrapper erweitern, nicht umgehen.
- **Deutsche UI-Strings**, englische Identifier/Code/Comments. Kommentare nur, wenn das WARUM nicht offensichtlich ist.
- DB-Naming: snake_case in SQL, camelCase in TS über `mapXxx()`-Helper; Queries sind raw parameterized SQL via `client.ts`. `client.ts` kennt kein Tauri: Es leitet an einen eingehängten Treiber weiter (`setDbDriver`); die Desktop-App hängt `driver-tauri.ts` als ersten Import in `main.ts` ein (`use-tauri-driver.ts`), Tests ersetzen weiter `./client`.
- Settings ist eine Shell mit Unternavigation (`SettingsShell.svelte`, Seiten in `navigation.ts` unter `SETTINGS_PAGES`): `/settings/{company,tax,categories,documents,einvoice,mail,appearance,data,updates,advanced}`, sichtbar als Unternehmen, Steuern, Ausgabenkategorien, Belege und Nummern, E-Rechnung und PDF, E-Mail-Vorlagen, Darstellung, Daten und Backup, Updates, Gefahrenbereich. Formularseiten speichern über eine feste Leiste (`SettingsFormPage`, `SaveBar`); `saveSettings` schreibt alle Spalten und verlangt deshalb den ganzen Datensatz.
- **Gestaltungsregeln (0.26):** pro Ansicht genau eine gefüllte Primärschaltfläche (die anderen Varianten sind ruhig); Listen sind `data-list`-Tabellen direkt auf der Seite mit `ListToolbar`/`ListSummary` aus `routes/parts/list/`, keine Cards mit Lift-Animation; Status über die Töne von `StatusBadge`/`status-meta.ts`, nicht mit eigenen Farben. Bausteine in `src/lib/ui`: `Tabs`, `Segmented`, `SaveBar`, `StatRow`/`Stat`, `PageHeader` (Zurück-Link mit `ArrowLeft`-Slide, Badges), `Panel` (`src/lib/ui/Panel.svelte`) für Seitenspalten und die Formularbausteine `FormSection`, `Field`, `FieldGrid`, `CheckField`. Formulare nutzen diese Bausteine (sie verknüpfen Hinweis und Fehler mit dem Feld), schlagen mit Fehler am Feld plus Fokus fehl und bauen keine eigenen Label-/Fehlerzeilen. Animierte `ArrowRight` statt „→".
- **Routen und Query-Parameter:** `src/lib/route-lint.test.ts` prüft jede literale Route und ihre Query-Parameter gegen die Routentabelle; eine neue Route oder ein neuer Parameter muss dort passen und Parameter werden über `queryParam`/`intQueryParam` gelesen.
- **Überfällig-Zähler der Seitenleiste:** `src/lib/overdue-count.svelte.ts` hält die Zahl (gleiche Definition wie der Reiter „Überfällig und Mahnungen“); Aktionen, die den Überfällig-Zustand ändern (Zahlung, Storno, Mahnung, Versenden), müssen ihn neu laden, sonst bleibt die Zahl bis zum nächsten Seitenwechsel falsch.
- **Host-Commands** (Sidecar, Dokumente-Ordner, Backup, Validator, Wechselkurs; Liste in `src/lib/host.ts`) laufen nur über `host.call("…", args)`, nie über `invoke`. Ein neuer Host-Command bekommt dort Argumente und Ergebnis; `host-commands.test.ts` prüft die Argumentnamen gegen die Rust-Signatur und hält `src/lib/host-commands.json` (Liste für `zettel-host`) aktuell (`pnpm test -- -u host-commands`).
- **Geräte-Teil** `src/lib/device/`: Was auf dem Rechner der App bleibt (Dialoge, Öffnen im Betriebssystem, Fenster, Mail-Programm, Texterkennung, ERiC, Updater, Neustart, Sandbox, Mandanten, CLI-Pfad). Geräte- und nur-lokale Commands laufen über `device.call` (`device/commands.ts`); `@tauri-apps/*` importieren nur `src/lib/device/`, `src/lib/host.ts` und `src/lib/db/driver-tauri.ts`. `device-commands.test.ts` prüft Argumentnamen, dass jeder registrierte Command genau einer von Host, Gerät oder nur lokal ist, und die Importgrenze. Pfade auf dem Host verbindet `joinHostPath` aus `host.ts`.
- **Fehlertexte für Nutzer** gehen durch `errorMessage()` (`lib/utils/error-message.ts`), nie `String(e)` oder `e.message` direkt; sonst erscheint ein rohes „Error: …".
- Mahnungen (`/reminders`) und wiederkehrende Rechnungen (`/recurring`) sind Reiter im Bereich Rechnungen (`match` in `navigation.ts`), keine Seitenleisteneinträge. Die Kundenseite ist `/customers/:id`, das Formular `/customers/:id/edit`. In der UI heißen Eingangsrechnungen „Ausgaben“ (Tabelle `expenses`, Ordner `Eingangsrechnungen/` auf der Platte bleiben); Dashboard heißt „Übersicht“, „E-Rechnung validieren“ heißt „E-Rechnung prüfen“ (unter Auswertungen).

## Money & Numbering
- **Money:** immer Cent (Integer) in der DB, Anzeige via `src/lib/utils/money.ts`. Niemals float.
- **Nummern** (in Settings konfigurierbar): Kunden `K-0001`, Lieferanten `L-0001`, Rechnungen `RE-2026-0001`, Angebote `AN-…`, Ausgaben `EX-…`, Mahnungen `MA-…`.
- **Lazy Invoice Numbering** (nur Rechnungen): Entwürfe tragen `DRAFT-<hex>`; der echte `invoice_number_counter` wird erst in `issueInvoice()` gezogen. `displayInvoiceNumber()` maskiert den Platzhalter als „Entwurf #<4-hex>". Entwürfe löschen → keine Lücken. Angebote/Mahnungen/Ausgaben numerieren eager.
- **Multi-Currency:** `invoice.currency` + `exchange_rate` + eingefrorener `eur_total_cent` (BigInt-Fixed-Point, 8 Dezimalstellen); DATEV nimmt den eingefrorenen Wert. **Storno-Signum:** `eur_total_cent` hat dasselbe Vorzeichen wie `subtotal`/`total`, sonst falsche KPIs. Den EUR-Betrag einer Stornorechnung entscheidet die DB-Schicht (`creditNoteEurTotal`): volle Erstattung = negierter eingefrorener EUR-Betrag der Originalrechnung, Teilstorno zu deren Kurs.
- **Exakte Positionsbeträge:** `computeLineTotal` (`src/lib/utils/totals.ts`) rechnet Menge × Preis exakt (BigInt, Menge ≤ 4 Nachkommastellen, Halbwerte Richtung +∞), USt je Position gerundet. Mengen werden mit ≤ 4 Nachkommastellen gespeichert. Ausgestellte Rechnungen, wieder geöffnete Rechnungsentwürfe mit Nummer, Stornorechnungen dazu und Angebote, zu denen bereits ein PDF erzeugt wurde, behalten ihre gespeicherten Beträge (`fixedLineTotal`; `keepsStoredAmounts`, `offerKeepsStoredAmounts`), bis Menge oder Preis einer Position geändert werden. Die CLI spiegelt nur die exakte Berechnung (`compute_line_total`, `round_quantity`), nicht die „Beträge behalten“-Regel des App-Editors; Parität per `sidecar/tests/fixtures/invoice-parity.json` (Vitest und Pytest prüfen dieselbe Datei).
- `markSent(id, sentAt?)` / `markPaid(id, paidAt?)` akzeptieren einen optionalen Unix-Timestamp (Backdating); die UI warnt nur weich.

## Migrationen (vier Sync-Punkte)
Eine neue Migration `000N_<name>.sql` heißt **immer vier Stellen gleichzeitig anfassen**:
1. `PRAGMA user_version = N+1;` am Ende der Migration (Datei `0031_…` setzt 32).
2. `CURRENT_SCHEMA` in `src-tauri/src/backup.rs` — sonst lehnt der Restore frische Backups ab (`Schema neuer als App-Version`).
3. `CURRENT_DB_SCHEMA_VERSION` in `src/lib/utils/schema-version.ts`.
4. Eine Zeile `(version, "beschreibung", "000N_<name>")` im `up_migrations!`-Makro in `build_migrations()` in `lib.rs` — registriert für `sqlite:zettel.db`, `sqlite:zettel-sandbox.db` und die DB des aktiven eigenen Mandanten (`sql_plugin()` in `lib.rs`). Ein Rust-Test prüft lückenlose Versionen, `user_version` je Datei und `CURRENT_SCHEMA`.

**Geshippte Migrationen sind unveränderlich** (Inhalt ändern = neue Migration). `.gitattributes` pinnt LF für `*.sql`, weil `include_str!` byte-stabil über Plattformen sein muss. Eine Migration darf versiegelte Spalten ausgestellter Rechnungen (`SEALED_*_COLUMNS` in `seals.ts`) nie umschreiben, sonst melden alle betroffenen Rechnungen falsch `content_changed`.

## GoBD (Änderungsprotokoll, Siegel)
- `audit_log` und `invoice_seals` sind per Lock-Trigger append-only (Migration 0029); `danger.ts` löscht sie nie. Wer sie über die App ändern kann, hat einen Security-Bug. Das ist Schutz vor Versehen, kein kryptografischer (`chainHashOf` ist einfaches SHA-256, die Trigger sind gewöhnliche SQLite-Trigger).
- **Teil-Restore** (`restore_customers` in `backup.rs`) ersetzt nur die Kunden. Rechnungen, Ausgaben, Bank, Meldungen und Einstellungen kommen nur per Voll-Restore zurück: Sie gehen gemeinsam in vergangene Zeiträume und abgegebene Meldungen ein und verweisen teils ohne FK aufeinander (Roadmap 5.4). Er bricht ab, wenn eine Zeile mit `customer_id` danach auf einen fehlenden oder anderen Kunden (Kundennummer und `created_at`) zeigen würde, entfernt innerhalb seiner Transaktion **alle** Trigger (aus `sqlite_master` gelesen, danach wieder angelegt, ein neuer Trigger ist also automatisch abgedeckt) und hinterlässt einen `restore`-Eintrag im Audit-Log; Siegel bleiben unberührt. Ein beim Start gefundener Teil-Restore ist immer liegen geblieben (die UI wendet ihn in derselben Sitzung an) und wird samt Staging verworfen; eine von einer älteren Version gestagte Auswahl mit Rechnungen oder Einstellungen lehnt `apply_partial_restore` ab, ohne die DB anzufassen. `restore_mode.json` mit ungültigem Inhalt wird verworfen statt voll angewendet, bei einem Lesefehler bleibt das Staging für den nächsten Start liegen, ohne die Datei (0.2.0 bis 0.3.0) gilt Voll-Restore. Lässt sich die DB beim Voll-Restore nicht platzieren, bleiben PDFs und Staging unangetastet.
- Auditierte Tabellen stehen in `tools/gen_audit_triggers.py`. Die Trigger nennen jede Spalte: **eine neue Spalte an einer auditierten Tabelle braucht neu erzeugte Trigger in einer neuen Migration** (`python tools/gen_audit_triggers.py`; Guard-Test `src/lib/db/audit-log.test.ts` schlägt sonst fehl).
- Einzige App-seitige Schreibstelle in `audit_log`: `releaseTimeEntriesOfReversedInvoice` (`time-billing.ts`) protokolliert freigegebene Zeiteinträge selbst (`time_entries` hat keine Trigger), im Format einer Trigger-`update`-Zeile mit der Rechnung als `parent_id`. Neue Einträge dieser Art nur im selben Format und nur mit `INSERT`.
- **Neue Spalten an `invoices`/`invoice_items`:** Trigger neu erzeugen und bewusst entscheiden, ob die Spalte versiegelt wird (dann neue `SEAL_FORMAT_VERSION`). Reine Feature-Verknüpfungen gehören in eine eigene Tabelle (wie `time_entries.invoice_id`).
- **Siegelformat:** `SEAL_FORMAT_VERSION` in `seals.ts` und `cli/zettel.py` muss byte-identisch hashen (auch JS-artige Zahlenformatierung, `js_number`); Änderungen an `SEALED_*_COLUMNS` ändern den Hash jeder alten Rechnung. Format fixiert durch `sidecar/tests/fixtures/invoice-seal.json`; `invoice:issue` hängt ein Siegel an.
- Im normalen Ablauf sind Rechnungen mit echter Nummer nicht löschbar, nur per Stornorechnung korrigierbar (`invoice-lifecycle.ts`); „Daten löschen“ (`danger.ts`) löscht sie dennoch, Protokoll und Siegel bleiben, die Integritätsprüfung meldet `invoice_deleted`.

## Beleg-Blatt und PDF-Vorschau
- Die Detailseiten von Rechnung und Angebot (und der Mahnungs-Editor) zeigen das Dokument als **Blatt**: `render_document_html` (`sidecar/invoice/html_preview.py`) rendert aus denselben Jinja-Vorlagen und demselben Stylesheet wie das PDF ein eigenständiges HTML, `DocumentSheet.svelte` skaliert es. Der Pfad liest nur: keine Nummer, keine Aufzeichnung, keine Datei, WeasyPrint wird nicht geladen. Eine Änderung an den PDF-Vorlagen betrifft Blatt, Vorschau und PDF zugleich; Blatt und PDF nie getrennt pflegen.
- **PDF-Vorschau** (`generate_preview` im Sidecar, `src/lib/sidecar/pdf-preview.ts`) gibt es für Rechnungs-, Stornorechnungs- und Angebotsentwürfe. Sie fixiert nichts: keine Nummer (der DRAFT-Platzhalter bleibt), kein Siegel, kein Audit-Eintrag, keine Archivierung oder Versionierung, kein XML, kein PDF/A, kein Zahlungs-QR, „ENTWURF“ auf jeder Seite, Einstellungen werden gelesen, nicht angelegt. Die **No-Write-Garantie** sichert `src/lib/sidecar/pdf-preview.test.ts` gegen eine echte DB (nichts ändert sich, zur Kontrolle ändert das echte Ausstellen sie). Wer die Vorschau erweitert, hält den Test grün und fügt keinen Schreibzugriff hinzu.
- Die Datei liegt im **Cache-Ordner der App** (`fs_export.rs`: `<app_cache_dir>/pdf-preview/Vorschau-<Art>-<id>.pdf`), nie im Dokumente-Root (sonst landet ein Nicht-Beleg in PDF-Ordnern, Versionen und Backups; `preview_dir` lehnt das ab). Pro Dokument eine Datei, beim App-Start und -Ende gelöscht (`clear_pdf_previews`); `open_pdf_preview` öffnet nur Vorschaudateien. „Daten löschen“ räumt die Vorschauen ebenfalls (Command `discard_pdf_previews`). Ein verworfener Entwurf bietet die Vorschau statt PDF-Erzeugung und Mail an. Blatt und Vorschau zeigen die Kundendaten, die das Ausstellen als Snapshot nähme (`shown-document.ts`).

## Datenüberlassung (Z3)
- **Export für die Betriebsprüfung** (`YearEndReport.svelte` → `lib/reports/audit-export.ts`, Generator in `lib/export/gdpdu/`): `index.xml` im Beschreibungsstandard (v1.6) plus eine CSV je Tabelle, gepackt vom Rust-Command `write_year_archive` (nur Texte, keine Belege). Eine Spaltenbeschreibung (`TableSpec` in `standard.ts`) erzeugt CSV und `index.xml` zugleich; eine neue Tabelle oder Spalte steht nur in `tables.ts` (und `load.ts`), nicht in zwei Formaten. Schlüsselspalten stehen vor allen anderen (DTD), Beschreibungen höchstens 255 Zeichen (Test).
- Beträge sind exakte Dezimalwerte aus Cent (`formatScaled`, BigInt), nie float. UTF-8 ohne BOM, `;`, Dezimalkomma, Datum TT.MM.JJJJ; der Standard kennt kein Maskierungszeichen, `"` im Text wird `'`, `;` wird `,`. Auswahl: Rechnungen nach Platzhalternummer (`hasRealNumberSql`, nicht nach Status `draft`: eine wieder geöffnete Rechnung ist ein Entwurf mit Nummer). Änderungsprotokoll nur zu gelieferten Zeilen und zu gelöschten Zeilen der Finanztabellen (nicht Kunden/Lieferanten, nicht Entwürfe), Werte per Allowlist je Tabelle (`LOGGED_TABLES` in `audit-log.ts`: jede Spalte ist `shown` oder `cut`; eine neue Spalte an einer dieser Tabellen einzuordnen erzwingt `audit-log.test.ts`).
- **Die DTD `gdpdu-01-09-2004.dtd` (Audicon GmbH) nie ins Repo und nie in den Export legen**; `index.xml` verweist nur darauf. `sidecar/tests/fixtures/audit-export-index.xml` wird von `audit-export.test.ts` Byte für Byte gegen den Generator geprüft (bei Änderung mit `pnpm test -- -u audit-export` neu erzeugen), `test_audit_export_index.py` prüft sie strukturell und gegen die DTD, wenn `ZETTEL_GDPDU_DTD` oder die git-ignorierte Datei `sidecar/tests/fixtures/gdpdu-01-09-2004.dtd` vorhanden ist.

## Zeiterfassung
Abrechnung legt zuerst den Rechnungsentwurf an und beansprucht die Zeiteinträge dann per **bedingtem UPDATE** (`invoice_id IS NULL`), damit ein Eintrag nicht doppelt abgerechnet wird. Einträge werden nur frei, wenn der Entwurf gelöscht bzw. verworfen wird; ein verworfener Entwurf lässt sich nicht wieder öffnen.

## CLI
Spiegelt App-Logik aus `invoices.ts` (DRAFT-Platzhalter, lazy Numbering, Per-Line-Rundung, Payment-Protokoll, PDF-Versionierung, Siegel, XRechnung-Preflight, Sidecar-RPC) sowie `offers.ts`/`reminders.ts`/`numbering.ts` (Angebote, Mahnungen). **Bei Logik-Änderungen beide Stellen anfassen.** `EXPECTED_SCHEMA` in `cli/zettel.py` bei jeder Migration mitziehen (fünfter Sync-Punkt, ein Test prüft es); die CLI bricht sonst bei jedem Befehl ab. `*:create` nimmt `--idempotency-key` (Schlüsseldatei `cli-idempotency.json` neben der DB, nicht in der DB), `--json` gibt `{ok,…}` aus. Der Installer bündelt die CLI als `zettel-cli` (`cli/build.py`, Resource `cli/` in `tauri.bundle.conf.json`, CI-Schritt in `build.yml`; `.deb`-Symlink via `deb-postinst.sh`/`deb-prerm.sh`; Rust-Command `cli_path`, Karte `CliSection.svelte` (Einstellungen → Daten und Backup), im AppImage ausgeblendet). `pnpm tauri:build` baut Sidecar und CLI vorher neu (`scripts/build-bundled-python.mjs`), der NSIS-Hook `installer-hooks.nsh` leert `cli/` wie `sidecar/` vor jeder Installation. Die gefrorene CLI sucht den Sidecar nur unter `../sidecar/` (oder `ZETTEL_SIDECAR` als Binary), nie über Repo-Pfade: `__file__` liegt im onefile-Entpackordner unter `/tmp`.

## ZUGFeRD / EN-16931 Gotchas
- **BR-CO-26 + Kleinunternehmer:** Fehlt `company.vatId`, emittiert `zugferd-en16931.xml.j2` `<ram:ID>{{ taxNumber }}</ram:ID>` (BT-29) als Fallback **vor** `<ram:Name>` (XSD-Reihenfolge!). Die FC-`SpecifiedTaxRegistration` bleibt zusätzlich (B2B-Portale erwarten sie). Conditional nicht entfernen.
- **Jinja autoescape:** Env nutzt `autoescape=True`, **nicht** `select_autoescape(["html","xml"])` — das prüft nur die letzte Extension, `.xml.j2` matcht nicht, `&`/`<`/`>` in User-Strings würden `xmlParseEntityRef: no name` werfen.
- **Storno-XML** (CII Credit Note): `InvoiceReferencedDocument` gehört in `ApplicableHeaderTradeSettlement` (NICHT `…Agreement`); Beträge durchgängig negativ.
- **Reverse-Charge:** intra-EU = `CategoryCode K` + ExemptionReason „VAT exempt for EEA intra-community supply…"; Drittland = `G` + „Export outside EU". Buyer-USt-IdNr. in `<ram:SpecifiedTaxRegistration schemeID="VA">`.
- **Leistungszeitraum:** Header-Period (BG-14, BT-73/74) gewinnt gegen `delivery_date` (BT-72), wenn beide gesetzt sind; XOR app-seitig erzwungen. Line-Period (BG-26) optional; Einzeltag = `start = end`. Lange Beschreibung in `*_items.long_description` (BT-154) zusätzlich zu `name` (BT-153).
- Profile-URNs und Rendering in `sidecar/invoice/zugferd.py`; Angebot ist PDF/A-3b ohne XML.

## XRechnung
- `render_xrechnung_xml` nutzt **dasselbe** Template `zugferd-en16931.xml.j2` mit `xrechnung`-Schalter; Ausgabe ist eine eigenständige `.xml` neben dem PDF (`generate_xrechnung`).
- Unterschiede zum Factur-X-XML: `BusinessProcess`-ID (BT-23) vor der Guideline; `DefinedTradeContact` (BR-DE-2/5/6/7) **zwischen** `Name` und `PostalTradeAddress`; `URIUniversalCommunication` (BT-34/BT-49) **nach** der Adresse; `ShipToTradeParty` nur bei Reverse Charge intra-EU (BR-IC-12, mit voller Adresse, BR-DE-10/11); Skonto als `#SKONTO#TAGE=n#PROZENT=n.nn#`-Zeile mit abschließendem Zeilenumbruch in `Description` statt `ApplicableTradePaymentDiscountTerms` (BR-DE-18); Stornozeilen mit negativer Menge (PEPPOL-R120).
- Pflichtangaben prüft vorab `src/lib/xrechnung/preflight.ts` (CLI-Spiegel `missing_xrechnung_fields`, geteilte Cases in `invoice-parity.json`). Käuferreferenz (BT-10, Leitweg-ID) wird beim Anlegen vom Kunden kopiert (`resolveBuyerReference`), Stornos erben die der Originalrechnung.

## Build, CI, Release
- **CI** (`ci.yml`): Frontend check/test/build, Sidecar pytest, Rust fmt/clippy `-D warnings`/test, Sammel-Check „CI ok". `build.yml`: Installer + Release. `update-feed.yml`: Beta-Feed.
- **Runner-Matrix** `build.yml`: windows-latest / macos-15 (arm64) / ubuntu-22.04; macOS Intel ist deaktiviert (Queue-Zeiten). GitHub zieht Runner-Images zurück: scheitert ein Tag-Build mit „configuration … not supported", das Image anheben.
- **Resources-Split:** Production-Resources (`sidecar/dist`, `cli/dist`, `tools/jre`, `kosit-validator`) leben in `tauri.bundle.conf.json`, **nicht** in `tauri.conf.json` — sonst emittiert `cargo:rerun-if-changed` tausende Files und der Dev-Build crasht auf Windows mit `Zugriff verweigert (os error 5)`.
- **Updater:** Ed25519-signiert, statisches `latest.json` bei GitHub Releases. Tauri-2-Quirk: NSIS-Setup-Signatur ist `-setup.exe.sig`; `bundle.createUpdaterArtifacts: true` muss gesetzt sein. Check läuft über den Rust-Command `updates::check_for_update(channel)` (JS-`check()` kann keine Endpoints wechseln): `stable` = `releases/latest` (nie Pre-Releases), `beta` = Rolling-Release `beta-feed`. Kanalwahl in `localStorage` (`zettel.update_channel`).
- **Versionen:** nur via `pnpm version:set <semver>` (package.json, tauri.conf.json, Cargo.toml, Cargo.lock; CI prüft Gleichheit). RC = Tag `vX.Y.Z-rc.N` auf einem Commit in `release/vX.Y` → Draft-Pre-Release (Windows nur NSIS, MSI kann keine `-rc`).
- **Publish-Gate:** Ein Tag baut nur einen **Draft**. Assets und `latest.json` prüfen, dann veröffentlichen (`gh release edit <tag> --draft=false`; RC: `--draft=false --prerelease --latest=false`) — erst das löst `update-feed.yml` aus und erreicht Clients. Checkliste: `docs/auto-update-setup.md`.
- **Linux/macOS:** WeasyPrint lädt Pango/Cairo dynamisch (`libpango1.0-0 libcairo2 libgdk-pixbuf2.0-0` bzw. `brew install pango cairo gdk-pixbuf`).

## Sidecar (dev)
```bash
cd sidecar
python -m venv .venv
.venv/Scripts/activate     # Win — bash: source .venv/bin/activate
pip install -r requirements.txt
pytest                     # einige Tests brauchen den lokalen KoSIT-Validator (tools/download-validator.sh)
python build.py            # PyInstaller-Bundle nach sidecar/dist/ (pyinstaller==6.22.3 im venv, gleicher Pin in build.yml)
```
**Validator (dev):** `validator.rs::resolve_java` sucht Java in dieser Reihenfolge: dev `tools/jre/bin/java` → Release-Resources `jre/bin/java` → System-`java`. Im Dev-Build braucht der Validator `tools/jre` (`tools/build-jre.sh`, jlink-JRE) und `tools/kosit-validator` (`tools/download-validator.sh`).
Dev-Python-Lookup: `ZETTEL_PYTHON` → `sidecar/.venv` → `python` im PATH. **GTK3-Runtime (Windows):** `_add_gtk_dll_path` in `main.py` sucht frozen → exe-dir → `C:\Program Files\GTK3-Runtime Win64\` → msys64; Override `ZETTEL_GTK_PATH`. Der Windows-Build kopiert **jede** `.dll` aus dem GTK-Dir neben die exe (keine Allowlist, die GTK-Varianten shippen verschiedene Lib-Versionen).

## AppData & Pfade
- **App-Daten** (DB, `sandbox.flag`, `tenants.json`, `pending_restore/`): Windows `%APPDATA%\digital.laux.zettel\`, macOS `~/Library/Application Support/digital.laux.zettel/`, Linux `~/.local/share/digital.laux.zettel/` — die eingebauten DBs liegen unter Linux in `~/.config/digital.laux.zettel/`.
- **PDFs + Backups** unter dem Dokumente-Root: `<Dokumente>/Zettel` (Standard), `<Dokumente>/Zettel-Sandbox`, `<Dokumente>/Zettel/Mandanten/<tenant-id>`; Unterordner `{Rechnungen,Angebote,Mahnungen,Eingangsrechnungen/<vendor>,Backups}`. `<Dokumente>` ist der Windows-Known-Folder (folgt OneDrive). Einzige Quelle: `tenants::active_documents_root` (Command `get_documents_root`); die CLI spiegelt es.
- `backup.rs`: staged Restore nach `pending_restore/`, läuft **vor** dem SQL-Plugin-Init (`apply_pending_restore_blocking()`); die vorherige DB bleibt als `zettel.db.bak` liegen; App-Identifier ist hardcoded `digital.laux.zettel`. Verschlüsselte Backups tragen den Magic-Header `ZETTEL-ENC-1` (`crypto.rs`).
- **Sandbox:** `sandbox.flag` im AppData-Dir; `driver-tauri.ts` öffnet danach `sqlite:zettel-sandbox.db` (Auflösung über `get_active_db_url` in `src/lib/device/data-set.ts`, dort auch `isSandboxActive`), `Layout.svelte` zeigt das Banner. CSV-Export läuft über `save_text_file` (`fs_export.rs`, kein `plugin-fs`).

## Git workflow
- Feature-Arbeit auf `release/vX.Y`-Branches via PR (Squash-Merge); `main` = letztes shipped Release; konsolidierender PR `release/vX.Y → main` beim Release. Conventional Commits.
- **Alle `git`/`pnpm`/`gh`/`cargo`/`tauri`-Commands via PowerShell.** WSL-bash ist OK für Read/Edit/Write und read-only `git`/`grep`, aber nicht für `pnpm install` (Linux-native rollup-Binaries im `node_modules` brechen den Windows-Build).

## Richtung bis 1.0
Zettel soll die Steuer abschließen können, nicht nur vorbereiten. Lücken, Reihenfolge und Arbeitsannahmen stehen in `docs/roadmap-1.0.md`; schließt eine Änderung dort eine Lücke oder kippt eine Annahme, die Roadmap mitziehen. Die Tabelle „Entscheidungen“ dort trennt Entschiedenes von Arbeitsannahmen; Arbeitsannahmen nicht als Regel behandeln. Bis eine Abgabe gebaut ist, sagen UI und Doku weiter „bereitet vor“.

## Don't
- Keine Backend-HTTP-Server — alles ist Tauri-Commands oder direkt SQLite. Keine Telemetrie.
- Kein React, kein SvelteKit, kein styled-components.
- Money niemals als float.
- Kein Tesseract und kein anderes mitgeliefertes OCR; Texterkennung für Belege nur über das Betriebssystem (Roadmap 2.4).
- ERiC (ELSTER-Bibliothek) und Material aus seinem Doku-Paket (Schemas, Beispiele, Finanzamtsliste) nie ins Repo: Der Lizenzvertrag erlaubt die Auslieferung im Installer, aber keine Unterlizenz (`docs/roadmap-1.0.md`, Abschnitt ELSTER). Die Hersteller-ID kommt als Build-Secret (`ERIC_HERSTELLER_ID`), nicht in Code, Tests, Doku oder Commits. Lokal liegt ERiC gitignored in `tools/eric/` (`scripts/prepare-eric.mjs`), die Release-Builds holen es aus dem privaten Repo `jonax1337/zettel-eric` (Deploy-Key-Secret `ERIC_DEPLOY_KEY`); Debug-Builds senden immer mit Testmerker.
- Kein SMTP; Versand nur per Übergabe an das Mail-Programm (`mail.rs`).
- Die DTD des Beschreibungsstandards (`gdpdu-01-09-2004.dtd`) nie committen oder in den Export legen.
- Inhalt einer geshippten Migration niemals nachträglich ändern.
- Niemals ein neues `WebviewWindow` für Formulare öffnen.

## Further reading
`CHANGELOG.md` · `docs/roadmap-1.0.md` · `docs/datev-export.md` · `docs/auto-update-setup.md` · `docs/verfahrensdokumentation.md` · `CONTRIBUTING.md`
