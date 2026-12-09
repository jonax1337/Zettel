# CLI — Claude Code Context

Gilt für `cli/` (`cli/zettel.py`, headless-DB-Steuerung; Anwenderdoku unter `website/src/content/docs/daten/kommandozeile.md`, Entwicklerteil in `cli/README.md`). Projektweite Regeln stehen in der Root-`CLAUDE.md`.

## Parität mit der App
- Die CLI spiegelt App-Logik aus `src/lib/db/invoices.ts` (DRAFT-Platzhalter, lazy Numbering, Per-Line-Rundung, Payment-Protokoll, PDF-Versionierung, Siegel, XRechnung-Preflight, Sidecar-RPC) sowie `offers.ts`/`reminders.ts`/`numbering.ts` (Angebote, Mahnungen). **Bei Logik-Änderungen beide Stellen anfassen.**
- Exakte Positionsbeträge: Die CLI spiegelt nur die exakte Berechnung (`compute_line_total`, `round_quantity`), nicht die „Beträge behalten“-Regel des App-Editors; Parität per `sidecar/tests/fixtures/invoice-parity.json` (Vitest und Pytest prüfen dieselbe Datei). Regel in der Root-`CLAUDE.md`, Money & Numbering.
- Siegelformat: `SEAL_FORMAT_VERSION` in `seals.ts` und `cli/zettel.py` muss byte-identisch hashen (`src/lib/db/CLAUDE.md`, GoBD).
- XRechnung-Preflight: `missing_xrechnung_fields` spiegelt `src/lib/xrechnung/preflight.ts` (`sidecar/CLAUDE.md`).
- Datenbestand: Die CLI spiegelt die Auflösung von `zettel_core::tenants` und kennt für den Restore beim Start nur `digital.laux.zettel` (`src-tauri/CLAUDE.md`).

## Schema
`EXPECTED_SCHEMA` in `cli/zettel.py` bei jeder Migration mitziehen (fünfter Sync-Punkt, ein Test prüft es); die CLI bricht sonst bei jedem Befehl ab. Die anderen vier stehen in der Root-`CLAUDE.md`, Migrationen.

## Aufruf
`*:create` nimmt `--idempotency-key` (Schlüsseldatei `cli-idempotency.json` neben der DB, nicht in der DB), `--json` gibt `{ok,…}` aus.

## Bündelung im Installer
- Der Installer bündelt die CLI als `zettel-cli` (`cli/build.py`, Resource `cli/` in `tauri.bundle.conf.json`, CI-Schritt in `build.yml`; `.deb`-Symlink via `deb-postinst.sh`/`deb-prerm.sh`; Rust-Command `cli_path`, Karte `CliSection.svelte` (Einstellungen → Daten und Backup), im AppImage ausgeblendet).
- `pnpm tauri:build` baut Sidecar und CLI vorher neu (`scripts/build-bundled-python.mjs`), der NSIS-Hook `installer-hooks.nsh` leert `cli/` wie `sidecar/` vor jeder Installation.
- Die gefrorene CLI sucht den Sidecar nur unter `../sidecar/` (oder `ZETTEL_SIDECAR` als Binary), nie über Repo-Pfade: `__file__` liegt im Bundle (`cli/_internal/`).
- Sidecar und CLI sind PyInstaller-Ordner mit Modulen als `.pyc` (`--debug noarchive`): Mit dem Archiv in der exe prüft Windows die exe bei jedem Import neu, ein Aufruf dauerte so 13 bis 40 s.
