# Zettel CLI (`cli/zettel.py`)

Headless-Steuerung der Zettel-Datenbank für Automatisierung (z. B. Agenten,
Scripts, Cron). Nur Python-stdlib, keine Abhängigkeiten.

## Mit der App installiert

Der Installer liefert die CLI als `zettel-cli` (PyInstaller-Binary, baut `python cli/build.py`) mit; sie findet den
PDF-Sidecar der Installation selbst. Einstellungen → Daten und Backup → „Kommandozeile“ zeigt den Pfad zum Kopieren.

| Plattform | Aufruf |
|---|---|
| Linux (`.deb`) | `zettel-cli` (Symlink nach `/usr/bin`, beim Entfernen des Pakets weg) |
| Windows, macOS | voller Pfad aus den Einstellungen; kein PATH-Eintrag |
| Linux (AppImage) | keine Karte in den Einstellungen: das AppImage hängt sich bei jedem Start unter einem neuen `/tmp`-Pfad ein |

Die Beispiele unten laufen aus dem Repo mit `python cli/zettel.py`; installiert ersetzt `zettel-cli` diesen Aufruf.

## DB-Auflösung

Wie die App (`src-tauri/src/tenants.rs`): `sandbox.flag` → Sandbox-DB,
sonst aktiver Tenant aus `tenants.json`, sonst Standard-`zettel.db`.
Unter Linux liegen die eingebauten DBs in `~/.config/digital.laux.zettel/`, `sandbox.flag` und `tenants.json` in `~/.local/share/digital.laux.zettel/`.

**Mit der verbundenen App:** Die CLI öffnet immer eine lokale Datenbank und spricht nie mit einem Zettel Server; welche Betriebsart die App gerade hat, liest sie nicht (die Betriebsart ist die Datei `connected.flag` im App-Datenordner, neben `sandbox.flag`). Arbeitet die App in der Betriebsart „Verbunden“ (Einstellungen → Zettel Server), liegen ihre Daten auf dem Server: Die CLI sieht sie nicht und ändert sie nicht, sondern arbeitet auf dem lokalen Bestand, der verbunden unverändert daliegt. Was sie dort anlegt, erscheint in der verbundenen App nicht, und der lokale Nummernkreis kann Nummern vergeben, die der Server schon hat. Die lokale Datenbank bringt die App nur auf den neuen Stand, wenn sie lokal läuft (`open_database`): Nach einem Update, solange die App verbunden ist, bricht die CLI mit einem Schema-Unterschied ab, bis die App einmal lokal gestartet war. Eine CLI gegen den Server gibt es noch nicht (Plan, Phase 6: „CLI als API-Client“).

**Nicht parallel zur laufenden App schreiben** (SQLite single-writer).
Lesende Befehle sind unproblematisch. Ein Zettel Server im Begleitbetrieb auf derselben Datei
(`docs/server-betrieb.md`) gibt sie nach jedem Aufruf frei; die CLI wartet dann höchstens kurz.

## Befehle

```
python cli/zettel.py status                          # DB, Schema (Ist/Soll), Sandbox, Sidecar
python cli/zettel.py customers                       # Kunden listen
python cli/zettel.py customer:create --name "ACME GmbH" [--city ..] [--leitweg-id ..]  # Nummer K-NNNN
python cli/zettel.py invoices [--status X] [--year N] [--overdue]
python cli/zettel.py invoice:show <id>
python cli/zettel.py invoice:create --customer "ITGG Berlin e.V." \
    --items "IT-Vor-Ort-Service|2|Std|90|0;Remote-Support|1.5|Std|90|0" \
    [--issue-date 2026-08-27] [--issue] [--pdf]
python cli/zettel.py invoice:issue <id>              # Nummer ziehen (lazy) + Rechnung versiegeln
python cli/zettel.py invoice:pdf <id>                # PDF via Sidecar
python cli/zettel.py invoice:xrechnung <id>          # XRechnung (CII) als .xml neben dem PDF
python cli/zettel.py invoice:paid <id>               # bezahlt + Payment-Eintrag
python cli/zettel.py offers [--status X] [--year N]
python cli/zettel.py offer:create --customer K-0001 --items "..." [--valid-until ..] [--pdf]
python cli/zettel.py offer:show|send|accept|reject|pdf <id>
python cli/zettel.py offer:convert <id>              # Rechnungsentwurf (ohne Zahlungsziel-Text, wie die App); zweiter Aufruf liefert denselben
python cli/zettel.py reminders [--invoice <id>]
python cli/zettel.py reminder:create --invoice <id> --level 1|2|3 [--fee 5,00] [--interest ..] [--pdf]
python cli/zettel.py reminder:send|pdf <id>
python cli/zettel.py stats                           # Umsatz / offene Posten
python cli/zettel.py --version                       # erwartetes DB-Schema
```

### `--json` und Idempotenz

`--json` (vor oder nach dem Befehl) gibt genau ein Objekt auf stdout aus:
`{"ok": true, ...}` bzw. `{"ok": false, "error": "..."}` mit Exit-Code 1. Beträge sind Cent-Integer
(`*Cent`), Daten ISO `YYYY-MM-DD`.

Umgeleitete Ausgabe (Pipe, Datei) ist immer UTF-8, mit und ohne `--json` und auch unter Windows; das gilt
ebenso für Fehlermeldungen auf stderr.

Alle `*:create`-Befehle akzeptieren `--idempotency-key <String>`. Derselbe Schlüssel (pro DB und Typ) mit demselben
Auftrag legt nichts neu an und liefert den vorhandenen Datensatz (`"reused": true`). Mit anderen Angaben bricht
der Befehl ab (Exit-Code 1, `{"ok": false, …}`), statt still den alten Datensatz zu liefern. Verglichen wird ein
Fingerabdruck der übergebenen Argumente ohne `--json`, `--pdf` und `--issue`; der Kunde zählt als aufgelöste id
(`7`, `K-0007` und der Name sind derselbe Auftrag), Positionen geparst (`2` = `2,0`). Vorgaben wie „heute“ oder
Werte aus den Einstellungen gehen nicht ein. Einträge einer älteren CLI ohne Fingerabdruck gelten weiter als
Treffer. Die Schlüssel stehen in
`<AppData>/cli-idempotency.json` (keine Migration); sie merken sich `created_at` des Datensatzes, ein Schlüssel
aus einer anderen DB-Generation (Restore, „Daten löschen“) wird ignoriert. Stirbt der Prozess zwischen Anlegen und
Schreiben der Datei, kann ein Retry ein Duplikat erzeugen. `offer:convert`, `*:send`, `*:accept`, `*:reject`,
`invoice:issue` und `invoice:paid` sind ohnehin wiederholbar.

### Schema-Schutz

Jeder Befehl außer `status` prüft `PRAGMA user_version` gegen `EXPECTED_SCHEMA` (Test gleicht es mit
`src/lib/utils/schema-version.ts` ab) und bricht bei Abweichung ab, bevor etwas geschrieben wird. Bei jeder
Migration `EXPECTED_SCHEMA` mitziehen, sonst schlägt der Test fehl.

PDFs für Rechnungen, Angebote und Mahnungen brauchen vollständige Firmendaten (wie die App) und landen in
`Rechnungen/`, `Angebote/` bzw. `Mahnungen/` des Dokumente-Roots.

Neue Rechnungen übernehmen wie das App-Formular `default_pdf_language` und die
Skonto-Voreinstellung aus den Settings; `--pdf-language`, `--skonto-percent`/`--skonto-days`
überschreiben sie, `--no-skonto` schaltet Skonto ab. Fremdwährung:
`--currency USD --exchange-rate 1.0832` (1 EUR = X USD, Pflicht außer bei EUR; der
EUR-Gegenwert wird wie in der App eingefroren).

`invoice:xrechnung` schreibt `<Rechnungsnummer>.xml` in denselben Ordner wie das PDF und
prüft vorher dieselben Pflichtangaben wie die App (Leitweg-ID, Verkäufer-Kontakt mit Telefon und
E-Mail, Adressen, IBAN, USt-IdNr. oder Steuernummer, E-Mail des Kunden). Fehlt etwas, bricht der Befehl
mit der Liste der fehlenden Angaben ab, statt eine ungültige Datei zu schreiben. Entwürfe werden
abgelehnt (erst `invoice:issue`). `invoice:create` übernimmt die Leitweg-ID des Kunden als
Käuferreferenz der neuen Rechnung.

Positions-Format: `Beschreibung|Menge|Einheit|Einzelpreis-Euro[|MwSt%][|Langtext]`,
mehrere Positionen mit `;`.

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
