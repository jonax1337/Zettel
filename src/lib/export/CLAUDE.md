# Export für die Betriebsprüfung (`src/lib/export/`) — Claude Code Context

Gilt für `src/lib/export/` (DATEV, Datenüberlassung Z3). Projektweite Regeln stehen in der Root-`CLAUDE.md`; das DATEV-Mapping für Anwender in `website/src/content/docs/export/datev.md`.

## Datenüberlassung (Z3)
- **Export für die Betriebsprüfung** (`src/routes/YearEndReport.svelte` → `src/lib/reports/audit-export.ts`, Generator in `src/lib/export/gdpdu/`): `index.xml` im Beschreibungsstandard (v1.6) plus eine CSV je Tabelle, gepackt vom Rust-Command `write_year_archive` (nur Texte, keine Belege). Eine Spaltenbeschreibung (`TableSpec` in `standard.ts`) erzeugt CSV und `index.xml` zugleich; eine neue Tabelle oder Spalte steht nur in `tables.ts` (und `load.ts`), nicht in zwei Formaten. Schlüsselspalten stehen vor allen anderen (DTD), Beschreibungen höchstens 255 Zeichen (Test).
- Beträge sind exakte Dezimalwerte aus Cent (`formatScaled`, BigInt), nie float. UTF-8 ohne BOM, `;`, Dezimalkomma, Datum TT.MM.JJJJ; der Standard kennt kein Maskierungszeichen, `"` im Text wird `'`, `;` wird `,`.
- Auswahl: Rechnungen nach Platzhalternummer (`hasRealNumberSql`, nicht nach Status `draft`: eine wieder geöffnete Rechnung ist ein Entwurf mit Nummer).
- Änderungsprotokoll nur zu gelieferten Zeilen und zu gelöschten Zeilen der Finanztabellen (nicht Kunden/Lieferanten, nicht Entwürfe), Werte per Allowlist je Tabelle (`LOGGED_TABLES` in `audit-log.ts`: jede Spalte ist `shown` oder `cut`; eine neue Spalte an einer dieser Tabellen einzuordnen erzwingt `audit-log.test.ts`).
- **Die DTD `gdpdu-01-09-2004.dtd` (Audicon GmbH) nie ins Repo und nie in den Export legen**; `index.xml` verweist nur darauf.
- `sidecar/tests/fixtures/audit-export-index.xml` wird von `audit-export.test.ts` Byte für Byte gegen den Generator geprüft (bei Änderung mit `pnpm test -- -u audit-export` neu erzeugen), `test_audit_export_index.py` prüft sie strukturell und gegen die DTD, wenn `ZETTEL_GDPDU_DTD` oder die git-ignorierte Datei `sidecar/tests/fixtures/gdpdu-01-09-2004.dtd` vorhanden ist.
- Exporte, die der Host als Datei schreibt (Jahresarchiv, Betriebsprüfung), landen verbunden im Cache des Servers: `src/lib/device/CLAUDE.md`.
