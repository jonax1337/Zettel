# Zettel CLI (`cli/zettel.py`)

> **Anwenderdokumentation:** Aufruf, Befehle, `--json`, Idempotenz und das Verhalten mit der verbundenen App stehen in der
> [Zettel-Doku unter „Kommandozeile“](https://jonax1337.github.io/Zettel/daten/kommandozeile/)
> (Quelle: [`website/src/content/docs/daten/kommandozeile.md`](../website/src/content/docs/daten/kommandozeile.md)).
> Diese Datei hat nur, was für die Entwicklung der CLI nötig ist.

Headless-Steuerung der Zettel-Datenbank für Automatisierung (z. B. Agenten, Scripts, Cron). Nur Python-stdlib, keine
Abhängigkeiten.

## Aufruf aus dem Repo

```
python cli/zettel.py <Befehl>          # z. B. status, customers, invoice:create
python cli/zettel.py -h                # GUIDE-Text: Befehle, Formate, Idempotenz
```

Installiert ersetzt `zettel-cli` den Aufruf `python cli/zettel.py`. Die Befehle der CLI stehen im `argparse`-Aufbau am Ende
von `cli/zettel.py` (`main()`) und im `GUIDE`-Text darüber; die Anwenderseite führt sie mit Beispielen auf, bei einem neuen
oder geänderten Befehl beide Stellen mitziehen.

## Build

`python cli/build.py` baut die CLI mit PyInstaller als Ordner `cli/dist/zettel-cli/` (Binary `zettel-cli(.exe)`, Module in
`_internal/`). `src-tauri/tauri.bundle.conf.json` bündelt ihn nach `<install>/cli/`; `pnpm tauri:build` baut ihn über
`scripts/build-bundled-python.mjs` vorher neu. Das `.deb` legt per `src-tauri/deb-postinst.sh` den Verweis `/usr/bin/zettel-cli`
an. Den Pfad für die Einstellungen liefert `cli_path` in `src-tauri/src/sidecar.rs` (kein Pfad in Dev-Builds und im AppImage).
Warum ein Ordner statt einer Einzeldatei, steht im Kopf von `cli/build.py`.

## DB-Auflösung und Idempotenz (Code-Verweise)

- Die DB-Wahl spiegelt `ActiveDataSet` (`src-tauri/core/src/tenants.rs`) und liest `sandbox.flag` und `tenants.json` bei jedem Aufruf. `connected.flag` liest die CLI nicht: Sie öffnet immer eine lokale DB, die nur die App im lokalen Betrieb auf das neue Schema bringt (`open_database`). Eine CLI gegen den Server ist geplant (Phase 6, „CLI als API-Client“, `docs/server-und-mobile.md`).
- Die Idempotenz-Schlüssel stehen in `<AppData>/cli-idempotency.json` (keine Migration). Den Fingerabdruck der Argumente bildet `request_fingerprint` in `cli/zettel.py`; `sidecar/tests/test_cli_commands.py` testet das Verhalten.

## Schema-Schutz

Jeder Befehl außer `status` prüft `PRAGMA user_version` gegen `EXPECTED_SCHEMA` (Test gleicht es mit
`src/lib/utils/schema-version.ts` ab) und bricht bei Abweichung ab, bevor etwas geschrieben wird. Bei jeder
Migration `EXPECTED_SCHEMA` mitziehen, sonst schlägt der Test fehl.

## Konventions-Parität zur App

Der CLI repliziert bewusst die App-Logik aus `src/lib/db/{invoices,offers,reminders,numbering}.ts`:

- **Draft-Placeholder** `DRAFT-<hex>` — kein Nummern-Slot wird verbrannt
- **Lazy Numbering**: echte `RE-{YYYY}-{NNNN}` erst bei `issue`/`pdf`
- **Siegel (GoBD)**: Beim Ausstellen (`invoice:issue`, `invoice:pdf` und `invoice:paid` an einem Entwurf, `invoice:create --issue`) hängt der CLI wie die App ein Siegel an die SHA-256-Hash-Kette `invoice_seals` an (`seal_issued_invoice`); das Format fixiert `sidecar/tests/fixtures/invoice-seal.json`. Das Änderungsprotokoll (`audit_log`) füllen Datenbank-Trigger, es ist also auch für CLI-Änderungen vollständig
- **Positionsbeträge**: exakte Berechnung (`compute_line_total`, Spiegel von `computeLineTotal`; Menge auf höchstens 4 Nachkommastellen gerundet via `round_quantity`, Halbwerte Richtung +∞), pro Position gerundet (`computeTotals`), Cent-Integer überall. Die Regel „gespeicherte Beträge behalten“ (ausgestellte Rechnungen, wieder geöffnete Entwürfe mit Nummer, Stornos dazu, Angebote mit PDF) betrifft nur den App-Editor; die CLI legt neue Rechnungen an und rechnet immer exakt
- **markPaid** protokolliert Restbetrag als `invoice_payments`-Eintrag (`auto`);
  nur bei Status `sent`/`partial` (Entwürfe werden vorher bereitgestellt),
  bei `paid`/`cancelled` bricht `invoice:paid` ohne Änderung mit Fehler ab
- **Fristen** (Fälligkeit, Skonto) zählen Kalendertage in lokaler Zeit (DST-sicher),
  Skonto-Betrag wird kaufmännisch gerundet (half-up); Jahresfilter/-statistik gruppieren nach lokalem Jahr
- **PDF-Versionierung**: existierendes PDF wird vor Regeneration nach
  `Versionen/<stem>__<mtime>.pdf` verschoben (wie `archive_pdf_version`); ein
  bisher in einem anderen Ordner gespeichertes PDF wandert samt Versionen mit.
  Scheitert das Rendern, kommt das verschobene PDF zurück an seinen Platz (wie `restore_pdf_version`)
- **PDF-Validierung**: der CLI validiert nicht (KoSIT läuft über die App); ein neu
  erzeugtes PDF setzt `last_validation_*` zurück, statt den Status des alten PDFs stehen zu lassen
- **Parität**: `sidecar/tests/fixtures/invoice-parity.json` (Summen, Nummern, EUR-Gegenwert,
  Zahlungsziel-Text) prüfen Vitest (`src/lib/utils/invoice-parity.test.ts`) und Pytest
  (`sidecar/tests/test_cli_parity.py`) gemeinsam
- **Sidecar**: JSON-RPC über stdin/stdout (UTF-8). Gesucht wird in dieser Reihenfolge: `ZETTEL_SIDECAR`,
  installierte App, `sidecar/.venv` im Repo. `ZETTEL_SIDECAR` nimmt das Sidecar-Binary oder einen
  Python-Interpreter (Dateiname beginnt mit `python`), der dann `sidecar/main.py` ausführt. Die installierte
  `zettel-cli` nimmt nur `ZETTEL_SIDECAR` (als Binary) oder den Sidecar ihrer Installation (`../sidecar/`),
  nie Repo-Pfade: `__file__` liegt in der gebauten CLI in `cli/_internal/`, Repo-Pfade relativ dazu gibt es dort nicht

Bei Änderungen an der App-Logik (Migrationen, Payload-Format) müssen beide
Stellen angefasst werden.
