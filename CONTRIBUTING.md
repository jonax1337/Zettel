# Contributing to Zettel

Danke fürs Interesse! Zettel ist ein kleines OSS-Projekt — Patches, Bug-Reports und Vorschläge sind willkommen.

## Setup

### Voraussetzungen

- **Node.js ≥ 22.12** + **pnpm**
- **Rust stable** (`rustup default stable`)
- **Tauri-System-Deps** für deine Plattform: <https://tauri.app/start/prerequisites/>
- **Python 3.12** (für den PDF-Sidecar)
- **GTK3-Runtime** (nur Windows): <https://github.com/tschoonj/GTK-for-Windows-Runtime-Environment-Installer/releases/latest>
- **Pango / Cairo / gdk-pixbuf** (Linux/macOS):
  - `sudo apt install libpango1.0-0 libcairo2 libgdk-pixbuf2.0-0`
  - `brew install pango cairo gdk-pixbuf`

### Erstes Setup

```bash
git clone https://github.com/jonax1337/zettel
cd zettel
pnpm install

# Python-Sidecar
cd sidecar
python -m venv .venv
# Windows:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
source .venv/bin/activate
pip install -r requirements.txt
cd ..

pnpm tauri:dev
```

Beim ersten Start wird die SQLite-DB im OS-AppData-Verzeichnis angelegt (`%APPDATA%\digital.laux.zettel\` auf Windows, `~/Library/Application Support/digital.laux.zettel/` auf macOS, `~/.config/digital.laux.zettel/` auf Linux). Unter Linux liegen `sandbox.flag`, `tenants.json` und `pending_restore/` getrennt davon in `~/.local/share/digital.laux.zettel/`. PDFs und Backups landen unter `<Dokumente>/Zettel`.

### Sandbox-Modus

Zum Ausprobieren ohne Echtdaten: unter Einstellungen → Daten und Backup den Sandbox-Modus aktivieren. Eine separate DB (`zettel-sandbox.db`) wird verwendet, ein Banner ist in der App sichtbar.

## Architektur

Die Desktop-App besteht aus einer Svelte-5-Oberfläche (`src/routes/`), der Fachlogik in `src/lib/` (SQLite über `src/lib/db/`), einem Rust-Workspace mit den Tauri-Commands (`src-tauri/`) und einem Python-Sidecar für PDF, ZUGFeRD und XRechnung (`sidecar/`). Dazu kommen die CLI (`cli/`, siehe [`cli/README.md`](./cli/README.md)), der selbst betriebene Zettel Server (`server/`) und die Handy-App (`mobile/`).

Überblick mit Grafik, Datenhaltung und Einstiegspunkten: [`docs/architecture.md`](./docs/architecture.md). Regeln und Fallen je Bereich: [`CLAUDE.md`](./CLAUDE.md) und die `CLAUDE.md` in den Bereichsordnern.

## Konventionen

- **Svelte 5 Runes only** — keine `export let`, keine Legacy-Stores in Komponenten.
- **TypeScript strict** — keine `any` ohne sehr guten Grund.
- **UI-Wrapper unter `src/lib/ui/`** nicht umgehen — erweitern statt parallele Components bauen.
- **Deutsche UI-Strings**, englischer Code/Identifier/Comments.
- **Geld immer als Cent-Integer** in der DB. Konvertierung via `src/lib/utils/money.ts`.
- **DB-Naming:** `snake_case` in SQL, `camelCase` in TS via `mapXxx()`-Helper in den Query-Modulen.
- **Kommentare nur, wenn das WARUM nicht offensichtlich ist** — keine Was-Erklärungen.
- **Conventional Commits** (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`).
- **Keine zusätzlichen Webview-Windows** — alle Form-/Edit-Screens via `push("/...")` In-App-Routing.

### Migrationen

Eine neue Migration `000N_<name>.sql` braucht **vier** synchrone Änderungen — sonst bricht der Restore-Pfad:

1. `PRAGMA user_version = <N+1>;` am Ende der neuen Migration.
2. `CURRENT_SCHEMA` in `src-tauri/core/src/backup.rs` bumpen.
3. `CURRENT_DB_SCHEMA_VERSION` in `src/lib/utils/schema-version.ts`.
4. Eine Zeile `(version, "beschreibung", "000N_<name>")` im `up_migrations!`-Makro in `build_migrations()` in `src-tauri/core/src/migrations.rs`.

Dazu kommt `EXPECTED_SCHEMA` in `cli/zettel.py`; sonst bricht die CLI bei jedem Befehl ab.

Fügt eine Migration eine Spalte zu einer auditierten Tabelle hinzu (Liste in `tools/gen_audit_triggers.py`), müssen die Audit-Trigger dieser Tabelle in derselben Migration neu erzeugt werden; der Test `src/lib/db/audit-log.test.ts` schlägt sonst fehl.

**Migrationen sind nach Shipping unveränderlich** — Inhalt ändern = neue Migration. `.gitattributes` pinnt LF für `*.sql`, weil `include_str!` byte-stabil über Plattformen sein muss.

## Tests

- **Vitest:** `pnpm test` — pure TypeScript-Logik (`src/lib/tax/`, `src/lib/utils/money.ts`, `src/lib/utils/invoice-number.ts`, `src/lib/export/datev.ts`, …) und DB-Tests gegen eine echte, migrierte SQLite-DB (`src/lib/db/sqlite-test-db.ts`, z. B. Migrationen, Audit-Trigger, Siegel, Restore).
- **svelte-check:** `pnpm check` vor jedem PR.
- **Sidecar:** `cd sidecar && pytest` — ZUGFeRD-/XRechnung-XML-Goldens, KoSIT-Validator-Roundtrip (braucht `tools/kosit-validator`, siehe `tools/download-validator.sh`; ohne ihn werden diese Tests übersprungen), i18n, Extraktions-Heuristiken und die CLI (inkl. Parität zur App über `sidecar/tests/fixtures/invoice-parity.json` und Siegel-Format über `invoice-seal.json`, beide auch von Vitest geprüft).
- **Rust:** in `src-tauri/`: `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace --lib --bins`.
- **ZUGFeRD-Validierung:** Beim Ändern von `sidecar/templates/zugferd-en16931.xml.j2` immer mindestens eine erzeugte PDF gegen [erechnungs-validator.de](https://erechnungs-validator.de) oder den lokal gebundelten KoSIT-Validator prüfen und das Ergebnis im PR posten.

## Pull Requests

1. Fork & Branch (`feat/short-name` oder `fix/short-name`), Ziel ist der aktuelle `release/vX.Y`-Branch, nicht `main`.
2. Kleine, fokussierte Commits — Conventional-Commits-Style.
3. PR-Beschreibung: Was, Warum, ggf. Screenshots bei UI-Änderungen.
4. Bei XML-/PDF-Änderungen: Validator-Ergebnis als Screenshot oder Text im PR posten.
5. CI muss grün sein (Check „CI ok", siehe `.github/workflows/ci.yml`).
6. Doku nachziehen: geändertes Verhalten im Handbuch unter `website/`, neue Konventionen in [`CLAUDE.md`](./CLAUDE.md) bzw. der Bereichs-`CLAUDE.md` und in `docs/` (siehe [Dokumentation](#dokumentation)).

## Dokumentation

Jeder Inhalt hat genau ein Zuhause, anderswo steht ein Link:

- **Handbuch für Anwender:innen** (`website/`, veröffentlicht unter <https://jonax1337.github.io/Zettel/>): Ändert dein PR Verhalten, Menüs oder Beschriftungen, zieh die passende Seite unter `website/src/content/docs/` nach.
- **Entwickler-Doku** (`docs/`): Architektur, Pläne, Release-Abläufe, Referenzrechnungen.
- **Regeln für Coding-Agents** ([`CLAUDE.md`](./CLAUDE.md) und Bereichs-`CLAUDE.md`): Konventionen und Fallen, die man aus dem Code nicht sieht.
- **Release-Historie:** `CHANGELOG.md`, Block Unreleased.

Wohin neue Doku gehört, wie du die Website lokal startest und welche Schreibregeln gelten: [`docs/README.md`](./docs/README.md#dokumentation-schreiben).

## Releases (Maintainer)

Versionen nie von Hand ändern, sondern `pnpm version:set <version>` (`package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`; CI prüft, dass alle übereinstimmen und zum Tag passen). Ein Tag baut nur einen Draft, der erst nach dem Veröffentlichen von Hand Clients erreicht. Ablauf für Release Candidates und stabile Releases, Prüfung des Drafts und Checkliste: [`docs/auto-update-setup.md`](./docs/auto-update-setup.md); Handy-App: [`docs/mobile-release.md`](./docs/mobile-release.md).

## Was wir aktuell suchen

Issues mit Label [`good first issue`](https://github.com/jonax1337/zettel/issues?q=is%3Aopen+label%3A%22good+first+issue%22) und [`help wanted`](https://github.com/jonax1337/zettel/issues?q=is%3Aopen+label%3A%22help+wanted%22). Größere Roadmap-Themen werden in [Discussions](https://github.com/jonax1337/zettel/discussions) vorbesprochen — vor dem PR bitte dort melden, damit wir nicht aneinander vorbeiarbeiten.

## Non-Goals

Bitte vor Feature-Requests checken, dass dein Vorschlag kein explizites Non-Goal ist (siehe Abschnitt „Was Zettel nicht ist" in der [README](./README.md#was-zettel-nicht-ist)):

- Vollständige Buchhaltung / Konten-Plan / Jahresabschluss
- Online-Banking-Anbindung (der lokale Import von CAMT.053-/MT940-Dateien existiert bereits)
- Cloud-Dienst oder Sync des Herstellers (der Zettel Server läuft beim Nutzer, siehe [Zettel Server und Handy](https://jonax1337.github.io/Zettel/server/ueberblick/))
- SMTP-Versand der Rechnungen (Zettel übergibt PDF und Empfänger an das lokale Mail-Programm, siehe `mail.rs`; ein eigener Mailversand ist ein Non-Goal)
- Mitgeliefertes OCR (Tesseract); Belege als Bild mit der Texterkennung des Betriebssystems stehen in der Roadmap
- Telemetrie

Kein Non-Goal mehr: die Abgabe an ELSTER, das Ziel für 1.0 (Stand und Reihenfolge in [`docs/roadmap-1.0.md`](./docs/roadmap-1.0.md)), und die Handy-App mit dem selbst betriebenen Zettel Server ([`docs/server-und-mobile.md`](./docs/server-und-mobile.md)).

## Code of Conduct

Sei freundlich. Siehe [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).

## Lizenz

Mit deinem Beitrag stimmst du zu, dass deine Änderungen unter MIT lizenziert werden.
