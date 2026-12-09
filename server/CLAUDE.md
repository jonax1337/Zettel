# Zettel Server — Claude Code Context

Gilt für `server/`. Projektweite Regeln (Konventionen, Migrationen, Don't) stehen in der Root-`CLAUDE.md`; Plan und Entscheidungen in `docs/server-und-mobile.md`, Betriebsanleitung für Anwender unter `website/src/content/docs/server/` ([Zettel Server und Handy](https://jonax1337.github.io/Zettel/server/ueberblick/)).

## Aufbau
- Zettel Server (Node ≥ 24.12, eigenes Paket im pnpm-Workspace). `server/vite.config.ts` bündelt ihn mit dem Kern aus `src/lib` zu einer Datei und tauscht `$lib/host` gegen `server/src/core-host.ts` (`host.call` an `zettel-host serve`).
- Die Datenbank migriert `zettel-host migrate`, das eigene TLS-Zertifikat erzeugt `zettel-host tls-cert` beim ersten Start (nie neu: gekoppelte Geräte hängen am Fingerabdruck; `--behind-proxy` spricht stattdessen HTTP auf `127.0.0.1`).
- **Nutzdaten der Sidecar-Befehle** (`payload`) prüft `server/src/core-host.ts` (`checkedDocument`): `outputPath` schreibender Befehle muss im Dokumente- oder Cache-Ordner liegen, `company.logoPath` außerhalb wird weggelassen, jedes andere Feld, das nach Pfad klingt, wird abgelehnt, und ein Test liest die Python-Quellen und scheitert, sobald der Sidecar ein weiteres Pfadfeld liest.
- Geräte, Tokens und Rollen in `devices.ts`/`http.ts` (Routentabelle: jede Route nennt ihre Rollen oder eine der Zugangsarten der Einrichtung und der Verwaltung, `setup-entry`, `setup`, `admin-entry` und `admin`).
- Die lesende Mobile-API in `mobile-read.ts` (jede Antwort zählt ihre Felder einzeln auf; Kern-Aufrufe über `createCallQueue` aus `driver-node.ts`, Lesen ohne Schreibsperre und mit `query_only`), die schreibende in `mobile-write.ts` (Vorgänge genau einmal über `client_ops` in derselben Transaktion; Ablehnung des Kerns als 409, Belege nach Dateisignatur, Namen vergibt der Server). Ändert sich eine Antwort der Mobile-API, zieht die Demo der Handy-App nach (`mobile/CLAUDE.md`).
- Begleitbetrieb (Vorschau) mit `--db`/`--documents` auf den Dateien einer Desktop-App: keine Migration, nur Schemaprüfung, auch in jedem Aufruf; nach jedem Aufruf `YIELD_PAUSE_MS` Pause, sonst verhungert die App an der Schreibsperre; „database is locked“ wird 503 mit `Retry-After`.
- Einmal-Codes in `pairing.ts`, Fehlversuche in `attempts.ts`, Steuerkanal der Kommandozeile auf `127.0.0.1` (nur API) in `admin.ts`.
- Einrichtung im Browser in `setup-link.ts` (Token, Sitzung, Protokollzeile); ihre Routen in `http.ts` gibt es nur, solange die Einrichtung offen ist (sonst 404 vor der Methodenprüfung), nie auf dem Steuerkanal und nie im Begleitbetrieb.
- Verwaltung im Browser (`/admin`: scrypt-Passwort, Sitzungen, CSRF, Ereignisprotokoll, Adressbeschränkung) in `server/src/admin-web/`; ihre Routen unter `/api/admin/` ruft kein Geräte-Token auf. `zettel-server pair`/`devices`/`backups`/`backup`/`restore`/`admin-password` (`admin-client.ts`) fragen den laufenden Server über `state/admin.json`.
- Uploads der Desktop-App (`server/src/desktop-upload.ts`) und Dateien für die Desktop-App (`server/src/core-files.ts`): Regeln in `src/lib/device/CLAUDE.md`. Eine neue Tabelle braucht ein Thema in `TABLE_TOPICS` (`server/src/changes.ts`, Root-`CLAUDE.md`, Änderungsmeldungen).

## Backups und Restore
- Backups (`backups.ts`): im Format der App, Ordner `documents/Backups`.
- Ein Voll-Restore ist Sache der Verwaltung (`POST /api/restore`), nie eines Geräts (`core-calls.ts` lässt `stageRestore` nur mit der Auswahl „nur Kunden“ als schlichtes Objekt durch, jede andere Form nicht), und läuft ganz in `ServerDatabase.replace` (`database.ts`): neue Anfragen 503 `RESTORING`, Backup prüfen und migrieren, Stand davor als `pre-restore-…zip` sichern, Auftrag in `state/restore-request.json`, Datenbank zu, `zettel-host apply-restore`, wieder auf. Ein beim Start gefundener Voll-Restore wird nur mit diesem Auftrag und vorhandener Sicherung fertig eingespielt, sonst verworfen.
- Ein Backup des Servers enthält nur Dateien unter `documents/` (`PdfScope` in `src-tauri/core/src/backup.rs`), nie etwas aus `state/`, auch wenn ein `pdf_path` dorthin zeigt; `auto_backup_target` weicht beim Server nicht wie in der App ins Datenverzeichnis (`state/`) aus.
- Geräte dürfen in `documents/Backups` nur neue Backups anlegen (`keptOutOfBackups` in `core-host.ts`), `maybeRunAutoBackup` nicht aufrufen.
- Was SQLite in keiner Transaktion macht (`VACUUM INTO`, ein Teil-Restore auf zweiter Verbindung), läuft über die Spur `exclusive` von `createCallQueue` (`OUTSIDE_TRANSACTION` in `core-calls.ts`).
- Das Auto-Backup ist `maybeRunAutoBackup` der App mit Uhr und Ersatz-Intervall (1 Tag bei Einstellung 0).
- Restore-Ablauf in Rust (`apply_pending_restore`, `restored_path`) und Teil-Restore: `src-tauri/CLAUDE.md` und `src/lib/db/CLAUDE.md`.

## Auslieferung
- Auslieferung nur als Container (entschieden 2026-12-08: keine Server-Archive, kein Server im Installer).
- `server/scripts/package.mjs` (nur Linux) packt den Server als Node-Einzeldatei (Node aus `server/.node-version`, andere Versionen bricht das Skript ab) mit `zettel-host`, dem gefrorenen Sidecar (`--sidecar sidecar/dist/zettel-sidecar`, Ordner `sidecar/` neben `zettel-host`, dort sucht ihn `zettel-host`; `ZETTEL_SIDECAR` überschreibt), dem KoSIT-Validator (`--validator tools/kosit-validator`) und der JRE (`--jre tools/jre`), beide ebenfalls neben `zettel-host`, in einen Ordner und schreibt die Compose-Datei des Release; `server/Dockerfile` baut daraus das Image.
- Der Job `image` in `server.yml` (aus `build.yml` für den Draft und auf PRs, die den Server anfassen) baut beides und prüft den Container (`smoke-host.mjs`: Rechnung, XRechnung mit dem gebündelten Validator, Jahresarchiv; `smoke-setup.mjs`: Einrichtung im Browser), `server-image.yml` schiebt das Image erst beim Veröffentlichen eines Release nach GHCR.
- Der Update-Feed (`server.json` und `server.json.sig`, Plan in `docs/server-updates.md`, 2) entsteht in `server-image.yml` erst nach dem Push, mit dem Digest, den GHCR meldet, und liegt am Release und, wenn neuer, im Release `beta-feed` (Ablauf und Prüfliste: `docs/auto-update-setup.md`). Signiert wird mit dem Schlüssel des App-Updaters (`tauri signer sign --app-version <version>`, minisign, Algorithmus `ED`); `server/src/minisign.ts` prüft das in Node ohne Abhängigkeit und ist die einzige Implementierung, die auch `server/scripts/server-feed.mjs` (`build`, `verify`) lädt (Node ≥ 22.18 liest die Datei als TypeScript). Der Test mit echter Signatur liegt in `server/src/testing/minisign-test-only/` (eigener Wegwerf-Schlüssel); `server.yml` (Job `feed`) signiert und prüft einen Feed mit einem frischen Schlüssel, ein geänderter Feed oder eine Signatur für eine andere Version muss scheitern.

## Tests
- Die Tests ersetzen `zettel-host` durch `server/src/testing/fake-zettel-host.mjs` (Zertifikat aus `server/src/testing/tls-test-only/`, nur für Tests), die Ausgabe von `migrate` legt ein Rust-Test in `src-tauri/host/src/main.rs` fest.
- `server/src/restore-real-host.test.ts` und `move-real-host.test.ts` (Umzug App ↔ Server mit Siegelprüfung) brauchen das echte `zettel-host` (`ZETTEL_HOST`, in CI Pflicht, sonst übersprungen).
- Server-Tests laufen im Vitest-Projekt `server` des Wurzel-Vitest (Root-`CLAUDE.md`, Stack).

## Weboberfläche (`server/web/`)
- Einrichtung (`/setup`) und Verwaltung (`/admin`) des Servers als Svelte-5-App, gebaut aus `src/lib/ui`, `src/app.css`, `$lib/theme.svelte.ts` und `$lib/brand-icons` (zwei Einstiege, `setup` und `admin`; Vite bettet sie als virtuelles Modul in die Server-Datei ein).
- Nie Markup aus Servertext (`source.test.ts`); Kopfzeilen und CSP in `server/src/web-headers.ts`; `pnpm --filter zettel-server build:web` und `check:web`.
