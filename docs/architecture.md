# Architektur von Zettel

Überblick für Menschen, die am Code mitarbeiten wollen. Regeln und Fallen für die Arbeit in einzelnen Bereichen stehen in der Root-[`CLAUDE.md`](../CLAUDE.md) und den Bereichsdateien, die sie verlinkt; das Handbuch für Anwender:innen liegt unter [`website/`](../website/src/content/docs/). Index der Entwickler-Doku: [`docs/README.md`](./README.md).

Zettel ist eine Offline-first-App für Rechnungen und Steuer deutscher Selbstständiger. Die Desktop-App läuft ohne Server; wer will, betreibt zusätzlich einen eigenen Zettel Server, mit dem die Handy-App und auf Wunsch die Desktop-App sprechen. Einen Dienst des Herstellers gibt es nicht.

## Bausteine

| Baustein | Ordner | Technik | Aufgabe |
|---|---|---|---|
| Oberfläche | `src/routes/`, `src/lib/ui/`, `src/lib/components/` | Svelte 5 (Runes), `svelte-spa-router` (Hash-Routing), Bits UI | alle Seiten der Desktop-App |
| Kern | `src/lib/` (Liste in `src/lib/core/manifest.ts`) | TypeScript | Fachlogik: Rechnungen, Steuer, Auswertungen, Exporte; SQL als parametrisierte Queries in den Modulen unter `src/lib/db/` (`invoices.ts`, `expenses.ts`, …), Schema-Typen in `src/lib/db/schema.ts` (Drizzle, nur zur Übersetzungszeit) |
| Rust | `src-tauri/` | Tauri 2, Cargo-Workspace | Tauri-Commands: Dateien, Backup und Restore, Migrationen, Sidecar und Validator starten, Mail-Übergabe, Updater, ELSTER-Versand über ERiC |
| Python-Sidecar | `sidecar/` | Jinja2, WeasyPrint oder Typst, `factur-x`, `lxml`, `pypdf` | PDF/A-3 mit ZUGFeRD-XML, XRechnung, Extraktion aus eingehenden PDFs (`factur-x.extract`, `pypdf`), Kontoauszüge (CAMT.053, MT940) |
| Validator | `src-tauri/core/src/validator.rs` | Notar (Rust-Bibliothek, Regeln eingebettet) | prüft E-Rechnungen |
| CLI | `cli/` | Python | headless-Zugriff auf dieselbe Datenbank, spiegelt Teile der App-Logik |
| Zettel Server | `server/`, Weboberfläche in `server/web/` | Node, `zettel-host` (Rust), Sidecar und Validator im Container-Image | hält Datenbank und Belege für Handy und verbundene Desktop-App |
| Handy-App | `mobile/` | Tauri Mobile (Android, iOS) | liest Übersicht, Kunden, Rechnungen, Projekte und Zeiten, erfasst Zeiten, lädt Belege hoch |

## Wie sie zusammenhängen

```mermaid
flowchart LR
  subgraph Desktop["Desktop-App (Tauri)"]
    UI["Oberfläche<br/>src/routes"] --> Kern["Kern<br/>src/lib"]
    Kern --> DB[("SQLite<br/>lokal")]
    Kern -->|host.call| Rust["Rust<br/>src-tauri"]
    Rust --> Sidecar["Python-Sidecar"]
    Rust --> Validator["Notar (Bibliothek)"]
  end
  CLI["CLI<br/>cli/zettel.py"] --> DB
  CLI --> Sidecar
  subgraph Server["Zettel Server (Container)"]
    Node["Node: Kern aus src/lib"] --> SDB[("SQLite")]
    Node --> Host["zettel-host (Rust)"]
    Host --> SSidecar["Sidecar und Validator"]
  end
  UI -. "verbunden: Kern-RPC über HTTPS" .-> Node
  Phone["Handy-App<br/>mobile/"] -->|"Mobile-API v1 über HTTPS"| Node
```

- **Lokal** (Standard): Die Oberfläche ruft den Kern als normale Funktionen auf, der Kern liest und schreibt die SQLite-Datenbank auf dem Rechner und ruft Rust für alles, was Dateien, Sidecar oder Validator braucht.
- **Verbunden**: Dieselben Kern-Aufrufe gehen an den Zettel Server und laufen dort; Datenbank und Belege liegen nur auf dem Server. Der Wechsel ist ein Umzug des Datenbestands, kein Schalter im laufenden Betrieb.
- **Handy-App**: liest über eine kleine, stabile API und legt Neues in einen Ausgangskorb, der hochgeladen wird, sobald der Server erreichbar ist.
- Der Sidecar läuft je Anfrage als eigener Prozess (JSON-RPC über stdin/stdout); `zettel-host` läuft auf dem Server dauerhaft und bietet dieselben Befehle unter denselben Namen wie die Tauri-Commands.

## Die drei Grenzen

Damit dieselbe Logik lokal und im Server laufen kann, trennen drei Grenzen den Code (ausführlich in [`docs/server-und-mobile.md`](./server-und-mobile.md#die-drei-grenzen)):

1. **Kern-API: Oberfläche ruft Fachlogik.** Die Oberfläche ruft nur exportierte asynchrone Funktionen des Kerns, nie die Datenbank und nie Tauri direkt. Verbunden werden genau diese Aufrufe zum Server geschickt; SQL geht nie über das Netz.
2. **Host-API: Fachlogik ruft Dateien, Sidecar, Validator.** Der Kern ruft `host.call`. In der Desktop-App ist das ein Tauri-Command, im Server `zettel-host`: gleicher Name, gleiche Argumente, derselbe Rust-Code aus `zettel-core`.
3. **Geräte-API: was immer auf dem Gerät bleibt.** Dateidialoge, Öffnen im Betrachter, Übergabe an das Mail-Programm, Texterkennung des Betriebssystems, ELSTER-Versand, Updater. Dateien überqueren die Grenze als Inhalt, nie als Pfad.

Tests erzwingen die Grenzen (`src/lib/surface-boundary.test.ts`, `src/lib/core/manifest.test.ts`, `src/lib/device/device-commands.test.ts`).

## Datenhaltung

- **Datenbank:** SQLite. Lokal liegt sie im App-Datenordner des Betriebssystems, Sandbox und Mandanten haben eigene Datenbanken ([Speicherorte](https://jonax1337.github.io/Zettel/daten/speicherorte/)). Beträge stehen als Cent-Integer in der Datenbank, nie als Gleitkommazahl.
- **Migrationen:** `src/lib/db/migrations/*.sql`, zur Übersetzungszeit in `src-tauri/core/src/migrations.rs` eingebettet; Desktop-App und `zettel-host` nutzen dieselbe Liste, damit Backups zwischen App und Server wandern können.
- **Dateien:** PDFs, Belege und Backups liegen unter dem Dokumente-Root (`<Dokumente>/Zettel`), nicht in der Datenbank; die Datenbank speichert ihre Pfade.
- **Nachvollziehbarkeit:** Änderungsprotokoll (`audit_log`) und Rechnungssiegel (`invoice_seals`) sind per Trigger nur erweiterbar; ausgestellte Rechnungen werden nur per Stornorechnung korrigiert. Was das für Anwender heißt: [GoBD](https://jonax1337.github.io/Zettel/recht/gobd/).
- **Server:** Datenbank und Belege liegen im Datenordner des Servers; Nummern, Siegel und Änderungsprotokoll entstehen nur dort. Kein Gerät hält eine Kopie, die abgeglichen werden müsste.
- **Backups:** ein ZIP im selben Format für App und Server, optional verschlüsselt ([Backup](https://jonax1337.github.io/Zettel/daten/backup/)).

## Wo man im Code anfängt

| Vorhaben | Einstieg |
|---|---|
| Neue Seite oder Menüeintrag | `src/lib/navigation.ts`, dann `src/routes/` |
| Rechnungslogik, Nummern, Storno | `src/lib/db/invoices.ts`, `src/lib/db/invoice-lifecycle.ts`, `src/lib/db/numbering.ts` |
| Beträge und Steuer | `src/lib/utils/money.ts`, `src/lib/utils/totals.ts`, `src/lib/tax/` |
| PDF und E-Rechnung | `sidecar/templates/`, `sidecar/invoice/zugferd.py` |
| Neue Spalte oder Tabelle | `src/lib/db/migrations/` und die Sync-Punkte in der Root-`CLAUDE.md` |
| Neuer Rust-Command | `src-tauri/core/src/` (Logik eines Host-Commands), `src-tauri/src/lib.rs` (Registrierung), Aufruf über `src/lib/host.ts` (Host-Command) oder `src/lib/device/commands.ts` (Geräte-Command) |
| Server-Route | `server/src/http.ts` |
| Handy-App | `mobile/src/`, Rust-Seite in `mobile/src-tauri/src/` |

### Ordner des Frontends
- `src/routes/`: ein Screen pro Route, Teile in Unterordnern: `src/routes/time/`, `src/routes/settings/`, `src/routes/invoice/` mit `src/routes/invoice/detail/` für die Beleg-Seiten, `src/routes/parts/` mit `src/routes/parts/list/` (Listenmuster, Rechnungs-Reiter), `src/routes/parts/editor/` (Blatt-Editoren), `src/routes/parts/customer/`, `src/routes/parts/dashboard/`, `src/routes/parts/expense/`, `src/routes/parts/bank/`, `src/routes/parts/reports/`, `src/routes/parts/entity/`.
- `src/lib/ui/` (Wrapper über Bits UI), `src/lib/components/` (u. a. `DocumentSheet.svelte`, Charts), `src/lib/db/` (SQLite-Queries, Migrationen, Audit/Siegel), Fachlogik in `src/lib/{tax,reports,elster,export,dashboard,time,mail,xrechnung,bank,sidecar,transactions,flat-rates,assets,utils}`.
- Einstellungen: `/settings/{company,tax,categories,documents,einvoice,mail,appearance,data,server,updates,advanced}`, sichtbar als Unternehmen, Steuern, Ausgabenkategorien, Belege und Nummern, E-Rechnung und PDF, E-Mail-Vorlagen, Darstellung, Daten und Backup, Zettel Server (Koppeln, Betriebsart lokal oder verbunden), Updates, Gefahrenbereich.

## Weiterlesen
- [`docs/server-und-mobile.md`](./server-und-mobile.md): Plan und Entscheidungen zu Server, verbundener Desktop-App und Handy-App.
- [`docs/roadmap-1.0.md`](./roadmap-1.0.md): Weg bis 1.0, Zettel schließt die Steuer ab.
- [`docs/elster-eric.md`](./elster-eric.md): ELSTER-Versand über ERiC.
- [`CONTRIBUTING.md`](../CONTRIBUTING.md): Setup, Tests, Pull Requests.
