# Entwickler-Doku

Dieser Ordner enthält die Doku für Entwicklung und Maintainer: Architektur, Pläne, Release-Abläufe, Referenzrechnungen und Vorlagen, die der Code liest. Das Handbuch für Anwender:innen liegt in [`website/`](../website/README.md) und erscheint unter <https://jonax1337.github.io/Zettel/>.

## Eine Zielgruppe pro Ort

| Ort | Zielgruppe | Inhalt |
|---|---|---|
| `website/` | Anwender:innen (Selbstständige, nicht technisch) | Handbuch: Installation, Bedienung jeder App-Seite, Steuer, Server und Handy, Recht, Hilfe. Deutsch. |
| `docs/` | Entwicklung und Maintainer | Architektur, Pläne, Release-Abläufe, Referenzrechnungen, Vorlagen, die der Code liest. Index: diese Datei. |
| `CLAUDE.md` (Root) + Bereichs-`CLAUDE.md` | Coding-Agents | Regeln und Fallen, die man aus dem Code nicht sieht. Kurz, mit Verweisen. |
| Root-Dateien | GitHub-Konventionen | README (Schaufenster), CONTRIBUTING, SECURITY (Meldeweg), CODE_OF_CONDUCT, CHANGELOG, LICENSE, THIRD_PARTY_LICENSES. |

Jeder Inhalt hat genau ein Zuhause. Anderswo steht ein Link, nie eine Kopie.

## Dateien in `docs/`

| Datei | Status | Zweck |
|---|---|---|
| [`architecture.md`](./architecture.md) | Referenz | Bausteine, wie sie zusammenhängen, Datenhaltung, wo man im Code anfängt. |
| [`server-und-mobile.md`](./server-und-mobile.md) | Plan | Zettel Server, Desktop-App als Client und Handy-App: Entscheidungen, die drei Grenzen, Phasen, Arbeitspakete. |
| [`server-updates.md`](./server-updates.md) | Plan | Update-Sperre der verbundenen App, Update-Hinweis und Selbst-Update des Servers (0.32). |
| [`roadmap-1.0.md`](./roadmap-1.0.md) | Plan | Weg bis 1.0 (Zettel schließt die Steuer ab): Lücken, Reihenfolge, Entscheidungen und Arbeitsannahmen. |
| [`reference-years.md`](./reference-years.md) | Referenz | Zwei von Hand gerechnete Testmandanten für 2025, Maßstab für das 1.0-Kriterium; maschinenlesbar in `src/lib/reference-years/`. |
| [`elster-eric.md`](./elster-eric.md) | Referenz | Direktversand an ELSTER über ERiC: Aufbau, Testmerker, Hersteller-ID, Bündelung, Tests. |
| [`auto-update-setup.md`](./auto-update-setup.md) | Ablauf | Signaturschlüssel des Updaters, Release Candidates, Prüfen und Veröffentlichen des Drafts, Kanäle. |
| [`mobile-release.md`](./mobile-release.md) | Ablauf | Schlüssel, Store-Konten und Release-Schritte der Handy-App. |
| [`verfahrensdokumentation.md`](./verfahrensdokumentation.md) | Vorlage | Vorlage der Verfahrensdokumentation nach GoBD; die Website bindet sie ein, die App erzeugt sie vorausgefüllt. |
| [`datev-export.md`](./datev-export.md) | Stub | Verweis auf [DATEV-Export](https://jonax1337.github.io/Zettel/export/datev/) (`website/src/content/docs/export/datev.md`). |
| [`server-betrieb.md`](./server-betrieb.md) | Stub | Verweis auf [Zettel Server und Handy](https://jonax1337.github.io/Zettel/server/ueberblick/) (`website/src/content/docs/server/`). |

Ohne Stub umgezogen: die Beispieldatei des DATEV-Exports nach `website/public/beispiele/datev-export-sample.csv`, die Screenshots nach `website/src/assets/screenshots/`.

## Dokumentation schreiben

### Wohin gehört was?
- **Verhalten der App für Anwender:innen** (Menüs, Buttons, Abläufe, Grenzen, Speicherorte, Server-Betrieb) → Seite unter `website/src/content/docs/<bereich>/<seite>.md`. Ändert ein PR Verhalten, zieht er die Seite im selben PR nach.
- **Architektur, Pläne, Release-Abläufe, Referenzen** → `docs/`, mit einer Zeile in der Tabelle oben.
- **Konventionen und Fallen für die Arbeit am Code** → Root-[`CLAUDE.md`](../CLAUDE.md), wenn sie mehrere Bereiche betreffen, sonst die `CLAUDE.md` des Bereichsordners (Liste in der Karte der Root-`CLAUDE.md`).
- **Release-Historie** → `CHANGELOG.md`, Block Unreleased. Die Website zeigt die Datei unter Hilfe → Versionshinweise.
- **Sicherheitslücken melden** → `SECURITY.md`; die Sicherheitsarchitektur steht in `website/src/content/docs/recht/sicherheit.md`.

### Website lokal starten
```bash
pnpm -C website install
pnpm -C website dev      # http://localhost:4321/Zettel/
pnpm -C website build    # baut die Seiten und prüft interne Links
```
Die Website ist ein eigenes pnpm-Projekt, nicht Teil des Workspaces im Root (Details in [`website/README.md`](../website/README.md)). Der Build bricht bei einem kaputten internen Link ab.

### Schreibregeln für Handbuch-Seiten
- **Frontmatter:** `title`, `description` (ein Satz, für Suche und Vorschau), `sidebar: { order: <n> }`.
- **Zielgruppe:** Selbstständige ohne Technikwissen. Du-Form, aktiv, kurze Sätze, ein Gedanke pro Absatz. Fachbegriffe beim ersten Auftreten in einem Halbsatz erklären. Keine Marketingfloskeln, keine Emojis.
- **Aufbau einer Anleitung:** 1–2 Sätze „Wofür“, dann Abschnitte nach Aufgaben mit nummerierten Schritten, dann Hinweise und Grenzen, dann „Siehe auch“.
- **UI-Namen exakt wie in der App** (Quelle: `src/lib/navigation.ts` und die Svelte-Dateien unter `src/routes/`). Menüpfade als **Einstellungen → Daten und Backup**, Buttons und Felder einheitlich pro Seite in „…“ oder fett.
- **Nichts erfinden:** Jede Aussage über Verhalten, Menüs und Grenzen ist im Code oder in vorhandener Doku belegt. Was Zettel nicht selbst abgibt, heißt „bereitet vor“. Keine Zahlen, die veralten (Testanzahl, Schema-Version); Versionsangaben nur, wo nötig, belegt durch `CHANGELOG.md`.
- **Links** innerhalb der Website absolut mit Base und Schrägstrich am Ende, z. B. `/Zettel/daten/backup/` oder `/Zettel/daten/backup/#automatisches-backup`. Links ins Repository: `https://github.com/jonax1337/zettel/blob/main/<pfad>`.
- **Hinweisboxen** `:::note`, `:::tip`, `:::caution`, `:::danger`; Starlight-Komponenten (`Steps`, `Tabs`, `Card` …) nur in `.mdx`.
- **Screenshots** aus `website/src/assets/screenshots/`, per relativem Pfad eingebunden, mit Alternativtext. Keine Entwickler-Details (Dateinamen im Code, Rust-Module, Tests) auf Anwenderseiten, außer wo Anwender sie brauchen (Speicherorte, Docker-Befehle).

### Stubs bei Umzügen
Zieht ein Inhalt um und nennt jemand den alten Pfad (Code, ausgelieferte Versionen, externe Links), bleibt an der alten Stelle ein kurzer Stub:
```
# <Titel>

Dieser Inhalt ist umgezogen: **[<Titel> in der Zettel-Doku](https://jonax1337.github.io/Zettel/<pfad>/)**.
Quelle im Repository: [`website/src/content/docs/<pfad>.md`](website/src/content/docs/<pfad>.md) (relativer Link passend zum Ort des Stubs).
```

### Pfade, die der Code liest: nicht verschieben
- `docs/verfahrensdokumentation.md`: Der Test `src/lib/reports/procedure-doc.test.ts` pinnt den Inhalt gegen den Generator `src/lib/reports/procedure-doc.ts`; ändern nur über den Generator. Die Website bindet die Datei ein.
- `docs/datev-export.md` und `docs/server-und-mobile.md`: Ausgelieferte Migrationen zitieren die Pfade (`src/lib/db/migrations/0025_v0.16_expense_categories.sql`, `src/lib/db/migrations/0053_v0.30_client_ops.sql`), und Migrationen ändert man nie. Deshalb bleibt `docs/datev-export.md` als Stub.
- `docs/server-betrieb.md`: Ausgelieferte App-Versionen nennen den Pfad in der erzeugten Verfahrensdokumentation; deshalb bleibt ein Stub.
- `CHANGELOG.md`: Die Website bindet die Datei als Versionshinweise ein.
