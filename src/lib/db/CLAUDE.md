# DB-Schicht (`src/lib/db/`) — Claude Code Context

Gilt für `src/lib/db/` (SQLite-Queries, Migrationen, Audit/Siegel). Projektweite Regeln, Money & Numbering und Migrationen (vier Sync-Punkte, die CLI als fünfter) stehen in der Root-`CLAUDE.md`. Geshippte Migrationen in `src/lib/db/migrations/` nie ändern.

Eine neue Tabelle braucht ein Thema in `TABLE_TOPICS` (`server/src/changes.ts`, Root-`CLAUDE.md`, Änderungsmeldungen).

## Treiber
`client.ts` kennt kein Tauri: Es leitet an einen eingehängten Treiber weiter (`setDbDriver`); die Desktop-App wählt ihn mit dem ersten Import in `main.ts` (`use-data-source.ts`: lokal `driver-tauri.ts`, verbunden mit einem Zettel Server kein Treiber), Tests ersetzen weiter `./client`. Der Server nutzt `driver-node.ts` (`server/CLAUDE.md`).

## GoBD (Änderungsprotokoll, Siegel)
- `audit_log` und `invoice_seals` sind per Lock-Trigger append-only (Migration 0029); `danger.ts` löscht sie nie. Wer sie über die App ändern kann, hat einen Security-Bug. Das ist Schutz vor Versehen, kein kryptografischer (`chainHashOf` ist einfaches SHA-256, die Trigger sind gewöhnliche SQLite-Trigger).
- Auditierte Tabellen stehen in `tools/gen_audit_triggers.py`. Die Trigger nennen jede Spalte: **eine neue Spalte an einer auditierten Tabelle braucht neu erzeugte Trigger in einer neuen Migration** (`python tools/gen_audit_triggers.py`; Guard-Test `src/lib/db/audit-log.test.ts` schlägt sonst fehl).
- Einzige App-seitige Schreibstelle in `audit_log`: `releaseTimeEntriesOfReversedInvoice` (`time-billing.ts`) protokolliert freigegebene Zeiteinträge selbst (`time_entries` hat keine Trigger), im Format einer Trigger-`update`-Zeile mit der Rechnung als `parent_id`. Neue Einträge dieser Art nur im selben Format und nur mit `INSERT`.
- **Neue Spalten an `invoices`/`invoice_items`:** Trigger neu erzeugen und bewusst entscheiden, ob die Spalte versiegelt wird (dann neue `SEAL_FORMAT_VERSION`). Reine Feature-Verknüpfungen gehören in eine eigene Tabelle (wie `time_entries.invoice_id`).
- **Siegelformat:** `SEAL_FORMAT_VERSION` in `seals.ts` und `cli/zettel.py` muss byte-identisch hashen (auch JS-artige Zahlenformatierung, `js_number`); Änderungen an `SEALED_*_COLUMNS` ändern den Hash jeder alten Rechnung. Format fixiert durch `sidecar/tests/fixtures/invoice-seal.json`; `invoice:issue` hängt ein Siegel an.
- Eine Migration darf versiegelte Spalten ausgestellter Rechnungen (`SEALED_*_COLUMNS` in `seals.ts`) nie umschreiben (Root-`CLAUDE.md`, Migrationen).
- Im normalen Ablauf sind Rechnungen mit echter Nummer nicht löschbar, nur per Stornorechnung korrigierbar (`invoice-lifecycle.ts`); „Daten löschen“ (`danger.ts`) löscht sie dennoch, Protokoll und Siegel bleiben, die Integritätsprüfung meldet `invoice_deleted`.
- Das Änderungsprotokoll im Export für die Betriebsprüfung ordnet jede Spalte als `shown` oder `cut` ein (`LOGGED_TABLES`, `src/lib/export/CLAUDE.md`).

## Restore (Teil-Restore, Staging)
Code in `src-tauri/core/src/backup.rs`; Ablauf des Voll-Restores in `src-tauri/CLAUDE.md`.
- **Teil-Restore** (`restore_customers` in `src-tauri/core/src/backup.rs`) ersetzt nur die Kunden. Rechnungen, Ausgaben, Bank, Meldungen und Einstellungen kommen nur per Voll-Restore zurück: Sie gehen gemeinsam in vergangene Zeiträume und abgegebene Meldungen ein und verweisen teils ohne FK aufeinander (Roadmap 5.4).
- Er bricht ab, wenn eine Zeile mit `customer_id` danach auf einen fehlenden oder anderen Kunden (Kundennummer und `created_at`) zeigen würde, entfernt innerhalb seiner Transaktion **alle** Trigger (aus `sqlite_master` gelesen, danach wieder angelegt, ein neuer Trigger ist also automatisch abgedeckt) und hinterlässt einen `restore`-Eintrag im Audit-Log; Siegel bleiben unberührt.
- Ein beim Start gefundener Teil-Restore ist immer liegen geblieben (die UI wendet ihn in derselben Sitzung an) und wird samt Staging verworfen; eine von einer älteren Version gestagte Auswahl mit Rechnungen oder Einstellungen lehnt `apply_partial_restore` ab, ohne die DB anzufassen.
- `restore_mode.json` mit ungültigem Inhalt wird verworfen statt voll angewendet, bei einem Lesefehler bleibt das Staging für den nächsten Start liegen, ohne die Datei (0.2.0 bis 0.3.0) gilt Voll-Restore. Lässt sich die DB beim Voll-Restore nicht platzieren, bleiben PDFs und Staging unangetastet.

## Dateipfade in der DB
**Dateipfade in der DB:** Jede Spalte mit einem absoluten Dateipfad (`pdf_path`, `settings.logo_path`) steht in `DOCUMENT_COLUMNS` (`src-tauri/core/src/backup.rs`): Das Backup trägt ihre Datei, der Restore hängt die Zeile auf die Kopie um, auch beim Umzug zwischen App und Server auf derselben Maschine (über `documents_root` im Manifest). Eine neue solche Spalte dort eintragen; Ordner ohne Zeile (`Eingang/`, `Steuer/` mit relativen Protokollpfaden) stehen in `DOCUMENT_ONLY_DIRS`.

## Zeiterfassung
Abrechnung legt zuerst den Rechnungsentwurf an und beansprucht die Zeiteinträge dann per **bedingtem UPDATE** (`invoice_id IS NULL`), damit ein Eintrag nicht doppelt abgerechnet wird. Einträge werden nur frei, wenn der Entwurf gelöscht bzw. verworfen wird; ein verworfener Entwurf lässt sich nicht wieder öffnen.

## CLI
`invoices.ts`, `offers.ts`, `reminders.ts` und `numbering.ts` spiegelt `cli/zettel.py`: bei Logik-Änderungen beide Stellen anfassen (`cli/CLAUDE.md`).
