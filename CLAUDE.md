# Zettel — Claude Code Context

Offline-first invoice generator for German freelancers / Kleinunternehmer. **Tauri 2 + Svelte 5 + Python sidecar.** ZUGFeRD/Factur-X PDF/A-3 und XRechnung, dazu ein selbst betriebener Zettel Server (nur als Container) mit Handy-App. Release-Historie in `CHANGELOG.md` — hier nicht duplizieren. Zahlen (Tests, Schema-Version, Release-Stand) stehen hier bewusst nicht; sie veralten. Schema-Version: `src/lib/utils/schema-version.ts` ist die Quelle, jede Migration hebt sie an.

## Karte
Die Bereichsdatei lädt Claude Code, sobald es in dem Ordner arbeitet. Genauere Orientierung: Code lesen, nicht hier nachschlagen.

| Bereich | Pfad | Zweck | Details |
|---|---|---|---|
| **Frontend** | `src/` | Svelte-Oberfläche (`src/routes/`), Fachlogik (`src/lib/`) | hier (Frontend-Konventionen); Ordnerübersicht in `docs/architecture.md` |
| DB-Schicht | `src/lib/db/` | SQLite-Queries, Migrationen, Audit/Siegel, Restore-Regeln, Zeiterfassung | `src/lib/db/CLAUDE.md` |
| Geräte-Teil | `src/lib/device/` | Dateien zum und vom Server (verbunden) | `src/lib/device/CLAUDE.md` |
| PDF-Vorschau | `src/lib/sidecar/` | Vorschau ohne Schreibzugriff | `src/lib/sidecar/CLAUDE.md` |
| Exporte | `src/lib/export/` | DATEV, Datenüberlassung (Z3) | `src/lib/export/CLAUDE.md` |
| **Rust** | `src-tauri/` | Workspace `core`/`host`/`client`/App, Updater, AppData, Backup | `src-tauri/CLAUDE.md` |
| **Sidecar** | `sidecar/` | PDF, ZUGFeRD/XRechnung, Beleg-Blatt, Bank; Validator (dev) | `sidecar/CLAUDE.md` |
| **CLI** | `cli/` | headless-DB-Steuerung, Parität zur App | `cli/CLAUDE.md` |
| **Server**, **Server-Weboberfläche** | `server/`, `server/web/` | Zettel Server, Einrichtung und Verwaltung im Browser | `server/CLAUDE.md` |
| **Mobile** | `mobile/` | Handy-App (Tauri Mobile), Client des Servers | `mobile/CLAUDE.md` |
| **Docs** | `website/`, `docs/` | Anwender-Handbuch, Entwickler-Doku | `docs/README.md` |

Regeln, die außerhalb ihres Ordners gebrochen werden:
- **Dateien vom Server** und dieses Rechners: Datei des Datenbestands öffnen, zeigen, anhängen, speichern oder wählen lassen nur über `src/lib/device/download.ts` bzw. `pathForCore` (`src/lib/device/CLAUDE.md`).
- Logik in `invoices.ts`, `offers.ts`, `reminders.ts`, `numbering.ts`, Siegel oder XRechnung-Preflight: CLI mitziehen (`cli/CLAUDE.md`).
- PDF-Vorlagen (`sidecar/templates/`) betreffen Blatt, Vorschau und PDF zugleich (`sidecar/CLAUDE.md`).
- Neue Spalte an einer auditierten Tabelle, an `invoices`/`invoice_items` oder mit absolutem Dateipfad: `src/lib/db/CLAUDE.md`.
- Antworten der Mobile-API: Demo der Handy-App zieht nach (`mobile/CLAUDE.md`).

## Stack & Commands
| Layer | Tech |
|---|---|
| Frontend | Svelte 5 (runes), TypeScript strict, Vite, Tailwind v4, Bits UI 2 (Node ≥ 22.12), `svelte-spa-router` (hash) |
| Persistenz | `@tauri-apps/plugin-sql` (SQLite); Drizzle nur als Type-Source (`schema.ts`) |
| PDF/XML | WeasyPrint + Jinja2 oder Typst (`typst`-Paket, Wahl `settings.pdf_renderer`), `factur-x` + `lxml` (Sidecar) |
| E-Rechnung-Validierung | Notar (Rust-Bibliothek, Regeln eingebettet) in `zettel-core`; KoSIT (`validator.jar`, **Java**) ist die Referenz der Tests |
| Tests | Vitest (inkl. echte SQLite-DB via `src/lib/db/sqlite-test-db.ts` über den Server-Treiber `driver-node.ts`; Zeitzone in `vite.config.ts` auf Europe/Berlin gepinnt; drei Projekte: `unit`, `transport`, das die DB-Tests mit kodierten Kern-Aufrufen wiederholt (`src/lib/testing/transport.ts`), und `server` für `server/src`), Pytest (`sidecar/tests/`), `cargo test --workspace` (in `src-tauri/`) |

`pnpm tauri:dev` (App) · `pnpm dev` (nur Frontend, DB-Calls schlagen fehl) · `pnpm check` · `pnpm test` · `pnpm tauri:build` (mit `tauri.bundle.conf.json`-Overlay) · `pnpm server:dev` (Server auf `server/.data`, baut vorher `zettel-host`) · `cd sidecar && pytest`.

Versionen nur via `pnpm version:set <semver>`; CI, Runner-Matrix und Publish-Gate des Release: `src-tauri/CLAUDE.md`, Checkliste `docs/auto-update-setup.md`.

## Frontend-Konventionen
- Seitenleiste, Befehlspalette und Einstellungsseiten leiten sich aus `src/lib/navigation.ts` ab; neue Seiten dort eintragen, nicht an mehreren Stellen.
- **Svelte 5 runes only** (`$state`, `$derived`, `$effect`, `$props`). Kein `export let`, keine Legacy-Stores in Components, kein SvelteKit.
- **Alle Form-/Edit-Screens via `push("/...")`** — niemals ein neues Tauri-`WebviewWindow` öffnen (`src-tauri/capabilities/default.json:windows` bleibt `["main"]`).
- UI aus `src/lib/ui/` (shadcn-Stil über Bits UI), Theme-Tokens in `theme.svelte.ts`, Icons aus `$lib/brand-icons` (Phosphor `regular`, Gewicht `fill` per `filled` für aktive Zustände; `nodes.ts` erzeugt `scripts/gen-brand-icons.mjs`). Wrapper erweitern, nicht umgehen.
- **Deutsche UI-Strings**, englische Identifier/Code/Comments. Kommentare nur, wenn das WARUM nicht offensichtlich ist.
- DB-Naming: snake_case in SQL, camelCase in TS über `mapXxx()`-Helper; Queries sind raw parameterized SQL via `client.ts` (Treiber: `src/lib/db/CLAUDE.md`).
- Settings ist eine Shell mit Unternavigation (`SettingsShell.svelte`, Seiten in `navigation.ts` unter `SETTINGS_PAGES`; Routen und sichtbare Namen in `docs/architecture.md`). Formularseiten speichern über eine feste Leiste (`SettingsFormPage`, `SaveBar`); `saveSettings` schreibt alle Spalten und verlangt deshalb den ganzen Datensatz.
- **Gestaltungsregeln (0.26):** pro Ansicht genau eine gefüllte Primärschaltfläche (die anderen Varianten sind ruhig); Listen sind `data-list`-Tabellen direkt auf der Seite mit `ListToolbar`/`ListSummary` aus `src/routes/parts/list/`, keine Cards mit Lift-Animation; Status über die Töne von `StatusBadge`/`status-meta.ts`, nicht mit eigenen Farben. Bausteine in `src/lib/ui`: `Tabs`, `Segmented`, `SaveBar`, `StatRow`/`Stat`, `PageHeader` (Zurück-Link mit `ArrowLeft`-Slide, Badges), `Panel` (`src/lib/ui/Panel.svelte`) für Seitenspalten und die Formularbausteine `FormSection`, `Field`, `FieldGrid`, `CheckField`. Formulare nutzen diese Bausteine (sie verknüpfen Hinweis und Fehler mit dem Feld), schlagen mit Fehler am Feld plus Fokus fehl und bauen keine eigenen Label-/Fehlerzeilen. Animierte `ArrowRight` statt „→".
- **Routen und Query-Parameter:** `src/lib/route-lint.test.ts` prüft jede literale Route und ihre Query-Parameter gegen die Routentabelle; eine neue Route oder ein neuer Parameter muss dort passen und Parameter werden über `queryParam`/`intQueryParam` gelesen.
- **Überfällig-Zähler der Seitenleiste:** `src/lib/overdue-count.svelte.ts` hält die Zahl (gleiche Definition wie der Reiter „Überfällig und Mahnungen“); Aktionen, die den Überfällig-Zustand ändern (Zahlung, Storno, Mahnung, Versenden), müssen ihn neu laden, sonst bleibt die Zahl bis zum nächsten Seitenwechsel falsch. Verbunden mit einem Zettel Server lädt er außerdem neu, wenn der Server eine Änderung an Rechnungen meldet.
- **Änderungsmeldungen (verbunden):** Was seine Daten nicht über `createQueryState` lädt und andere Geräte ändern können, meldet sich mit `reloadOnServerChange` an; eine neue Tabelle braucht ein Thema in `TABLE_TOPICS` (`server/src/changes.ts`, ein Test prüft es). Ablauf in `src/lib/device/CLAUDE.md`.
- **Host-Commands** (Sidecar, Dokumente-Ordner, Backup, Validator, Wechselkurs; Liste in `src/lib/host.ts`) laufen nur über `host.call("…", args)`, nie über `invoke`. Ein neuer Host-Command bekommt dort Argumente und Ergebnis; `host-commands.test.ts` prüft die Argumentnamen gegen die Rust-Signatur und hält `src/lib/host-commands.json` (Liste für `zettel-host`) aktuell (`pnpm test -- -u host-commands`); Verteiler in `src-tauri/host/src/commands.rs`. Routen und Komponenten rufen weder `host.call` noch `device.call` noch `client.ts` selbst, sondern benannte Funktionen aus `src/lib` bzw. `src/lib/device/` (`surface-boundary.test.ts`).
- **Geräte-Teil** `src/lib/device/`: Was auf dem Rechner der App bleibt (Liste in `src/lib/device/CLAUDE.md`). Geräte- und nur-lokale Commands laufen über `device.call` (`src/lib/device/commands.ts`); `@tauri-apps/*` importieren nur `src/lib/device/`, `src/lib/host.ts` und `src/lib/db/driver-tauri.ts`. `device-commands.test.ts` prüft Argumentnamen, dass jeder registrierte Command genau einer von Host, Gerät oder nur lokal ist, und die Importgrenze. Pfade auf dem Host verbindet `joinHostPath` aus `host.ts`. **Dateien dieses Rechners:** Verbunden darf kein Host-Befehl einen Pfad dieses Rechners bekommen (`pathForCore`, `src/lib/device/CLAUDE.md`).
- **Kern** (`src/lib/core/manifest.ts`): die Module, die Datenbank (`src/lib/db/client`) oder Host (`host.call`) erreichen, und die Lader, die sie zusammensetzen; verbunden laufen sie im Zettel Server. Ein neues Modul mit DB- oder Host-Zugriff gehört in `CORE_MODULES`. Der Kern lädt nichts aus Oberfläche und Geräteteil, keine `.svelte`-Datei und keine Browser-Globalen (`localStorage` gehört in `src/lib/components/` oder `src/lib/device/`); Gesendetes wird nach Typ bestimmt (`src/lib/core/exports.ts`, jede exportierte Funktion mit `Promise`-Ergebnis); nimmt oder liefert sie eine Funktion, ist sie kernintern und wird außerhalb des Kerns nicht importiert. `src/lib/core/manifest.test.ts` prüft das.
- **Fehlertexte für Nutzer** gehen durch `errorMessage()` (`src/lib/utils/error-message.ts`), nie `String(e)` oder `e.message` direkt; sonst erscheint ein rohes „Error: …".
- Mahnungen (`/reminders`) und wiederkehrende Rechnungen (`/recurring`) sind Reiter im Bereich Rechnungen (`match` in `navigation.ts`), keine Seitenleisteneinträge. Die Kundenseite ist `/customers/:id`, das Formular `/customers/:id/edit`. In der UI heißen Eingangsrechnungen „Ausgaben“ (Tabelle `expenses`, Ordner `Eingangsrechnungen/` auf der Platte bleiben); Dashboard heißt „Übersicht“, „E-Rechnung validieren“ heißt „E-Rechnung prüfen“ (unter Auswertungen).

## Money & Numbering
- **Money:** immer Cent (Integer) in der DB, Anzeige via `src/lib/utils/money.ts`. Niemals float.
- **Nummern** (in Settings konfigurierbar): Kunden `K-0001`, Lieferanten `L-0001`, Rechnungen `RE-2026-0001`, Angebote `AN-…`, Ausgaben `EX-…`, Mahnungen `MA-…`.
- **Lazy Invoice Numbering** (nur Rechnungen): Entwürfe tragen `DRAFT-<hex>`; der echte `invoice_number_counter` wird erst in `issueInvoice()` gezogen. `displayInvoiceNumber()` maskiert den Platzhalter als „Entwurf #<4-hex>". Entwürfe löschen → keine Lücken. Angebote/Mahnungen/Ausgaben numerieren eager.
- **Multi-Currency:** `invoice.currency` + `exchange_rate` + eingefrorener `eur_total_cent` (BigInt-Fixed-Point, 8 Dezimalstellen); DATEV nimmt den eingefrorenen Wert. **Storno-Signum:** `eur_total_cent` hat dasselbe Vorzeichen wie `subtotal`/`total`, sonst falsche KPIs. Den EUR-Betrag einer Stornorechnung entscheidet die DB-Schicht (`creditNoteEurTotal`): volle Erstattung = negierter eingefrorener EUR-Betrag der Originalrechnung, Teilstorno zu deren Kurs.
- **Exakte Positionsbeträge:** `computeLineTotal` (`src/lib/utils/totals.ts`) rechnet Menge × Preis exakt (BigInt, Menge ≤ 4 Nachkommastellen, Halbwerte Richtung +∞), USt je Position gerundet. Mengen werden mit ≤ 4 Nachkommastellen gespeichert. Ausgestellte Rechnungen, wieder geöffnete Rechnungsentwürfe mit Nummer, Stornorechnungen dazu und Angebote, zu denen bereits ein PDF erzeugt wurde, behalten ihre gespeicherten Beträge (`fixedLineTotal`; `keepsStoredAmounts`, `offerKeepsStoredAmounts`), bis Menge oder Preis einer Position geändert werden. Die CLI spiegelt nur die exakte Berechnung (`cli/CLAUDE.md`).
- `markSent(id, sentAt?)` / `markPaid(id, paidAt?)` akzeptieren einen optionalen Unix-Timestamp (Backdating); die UI warnt nur weich.

## Migrationen (vier Sync-Punkte)
Eine neue Migration `000N_<name>.sql` heißt **immer vier Stellen gleichzeitig anfassen**, die CLI ist der fünfte Sync-Punkt:
1. `PRAGMA user_version = N+1;` am Ende der Migration (Datei `0031_…` setzt 32).
2. `CURRENT_SCHEMA` in `src-tauri/core/src/backup.rs` — sonst lehnt der Restore frische Backups ab (`Schema neuer als App-Version`).
3. `CURRENT_DB_SCHEMA_VERSION` in `src/lib/utils/schema-version.ts` (`schema-version.test.ts` vergleicht mit der neuesten Datei).
4. Eine Zeile `(version, "beschreibung", "000N_<name>")` im `up_migrations!`-Makro in `build_migrations()` in `src-tauri/core/src/migrations.rs` — die App wendet die Liste auf die DB des aktiven Datenbestands an, wenn der Webview sie öffnet (`open_database` in `src-tauri/src/local_db.rs`, über `zettel_core::migrations::migrate`), `zettel-host migrate <db>` wendet dieselbe an. Rust-Tests prüfen lückenlose Versionen, `user_version` je Datei, dass jede Datei registriert ist und dass `CURRENT_SCHEMA` die neueste Migration ist (`src-tauri/core/src/migrations.rs`), und dass App, `zettel-host` und das Plugin, das bis 0.29 migrierte, dieselbe Buchführung in `_sqlx_migrations` schreiben (`local_db_tests.rs`, echtes Plugin in Tauris Mock-Laufzeit). `zettel-core` und die App pinnen sqlx auf genau die Version, die `tauri-plugin-sql` zieht (Prüfsumme SHA-384 des SQL-Texts; die App übergibt dem Plugin ihren Pool); ein Update des Plugins mit neuer sqlx-Version zieht beide Pins mit.
5. `EXPECTED_SCHEMA` in `cli/zettel.py` (ein Test prüft es; die CLI bricht sonst bei jedem Befehl ab).

**Geshippte Migrationen sind unveränderlich** (Inhalt ändern = neue Migration). `.gitattributes` pinnt LF für `*.sql`, weil `include_str!` byte-stabil über Plattformen sein muss. Eine Migration darf versiegelte Spalten ausgestellter Rechnungen (`SEALED_*_COLUMNS` in `seals.ts`) nie umschreiben, sonst melden alle betroffenen Rechnungen falsch `content_changed`. Neue Spalten an auditierten Tabellen brauchen neu erzeugte Trigger (`src/lib/db/CLAUDE.md`).

## Git workflow
- Feature-Arbeit auf `release/vX.Y`-Branches via PR (Squash-Merge); `main` = letztes shipped Release; konsolidierender PR `release/vX.Y → main` beim Release. Conventional Commits.
- **Alle `git`/`pnpm`/`gh`/`cargo`/`tauri`-Commands via PowerShell.** WSL-bash ist OK für Read/Edit/Write und read-only `git`/`grep`, aber nicht für `pnpm install` (Linux-native rollup-Binaries im `node_modules` brechen den Windows-Build).

## Richtung bis 1.0
Zettel soll die Steuer abschließen können, nicht nur vorbereiten. Lücken, Reihenfolge und Arbeitsannahmen stehen in `docs/roadmap-1.0.md`; schließt eine Änderung dort eine Lücke oder kippt eine Annahme, die Roadmap mitziehen. Die Tabelle „Entscheidungen“ dort trennt Entschiedenes von Arbeitsannahmen; Arbeitsannahmen nicht als Regel behandeln. Bis eine Abgabe gebaut ist, sagen UI und Doku weiter „bereitet vor“.

## Don't
- Keine Backend-HTTP-Server in der Desktop-App — dort ist alles Tauri-Commands oder direkt SQLite. Einziger HTTP-Dienst ist der Zettel Server (`server/`, nur als Container-Image, in keinem Installer), dessen Client die Desktop-App und die Handy-App werden; Plan in `docs/server-und-mobile.md`. Neuer Code ruft Tauri und `client.ts` nicht mehr direkt aus Routen und Komponenten, sondern über `src/lib`. Keine Telemetrie.
- Kein React, kein SvelteKit, kein styled-components.
- Money niemals als float.
- Kein Tesseract und kein anderes mitgeliefertes OCR; Texterkennung für Belege nur über das Betriebssystem (Roadmap 2.4).
- ERiC (ELSTER-Bibliothek) und Material aus seinem Doku-Paket (Schemas, Beispiele, Finanzamtsliste) nie ins Repo: Der Lizenzvertrag erlaubt die Auslieferung im Installer, aber keine Unterlizenz (`docs/roadmap-1.0.md`, Abschnitt ELSTER). Die Hersteller-ID kommt als Build-Secret (`ERIC_HERSTELLER_ID`), nicht in Code, Tests, Doku oder Commits. Lokal liegt ERiC gitignored in `tools/eric/` (`scripts/prepare-eric.mjs`), die Release-Builds holen es aus dem privaten Repo `jonax1337/zettel-eric` (Deploy-Key-Secret `ERIC_DEPLOY_KEY`); Debug-Builds senden immer mit Testmerker.
- Kein SMTP; Versand nur per Übergabe an das Mail-Programm (`mail.rs`).
- Die DTD des Beschreibungsstandards (`gdpdu-01-09-2004.dtd`) nie committen oder in den Export legen.
- Inhalt einer geshippten Migration niemals nachträglich ändern.
- Kein Server im Installer der Desktop-App und keine Server-Archive: Der Server kommt nur als Container-Image (`server/Dockerfile`); keine Ressourcen des Servers in `tauri.conf.json` oder `tauri.bundle.conf.json`.
- Niemals ein neues `WebviewWindow` für Formulare öffnen.

## Doku pflegen
Jeder Inhalt hat genau ein Zuhause, anderswo steht ein Link. Was welche Änderung nachzieht:
- Geändertes Verhalten für Anwender (Menüs, Buttons, Abläufe, Grenzen) → Seite unter `website/src/content/docs/`, z. B. `website/src/content/docs/server/` (Betrieb des Servers), `website/src/content/docs/export/datev.md`, `website/src/content/docs/recht/compliance.md`, `website/src/content/docs/recht/datenschutz.md`, `website/src/content/docs/recht/sicherheit.md`. `SECURITY.md` bleibt der Meldeweg.
- Geänderte Konventionen, Fallen, Architektur → diese Datei bzw. die Bereichs-`CLAUDE.md`, Pläne und Abläufe in `docs/`.
- Release-Historie → `CHANGELOG.md`, Block Unreleased.
- Die Verfahrensdokumentation (`docs/verfahrensdokumentation.md`) nur über ihren Generator `src/lib/reports/procedure-doc.ts` ändern.
Index, Zielgruppen und Schreibregeln: `docs/README.md` (Abschnitt „Dokumentation schreiben“).

## Further reading
`CHANGELOG.md` · `docs/README.md` · `docs/architecture.md` · `docs/roadmap-1.0.md` · `docs/server-und-mobile.md` · `website/src/content/docs/export/datev.md` · `docs/auto-update-setup.md` · `docs/verfahrensdokumentation.md` · `CONTRIBUTING.md`
