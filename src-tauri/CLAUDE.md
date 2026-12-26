# Rust-Workspace (`src-tauri/`) — Claude Code Context

Gilt für `src-tauri/`. Pfade mit Ordner sind relativ zum Repo-Root; bloße Dateinamen unter einer Überschrift liegen in deren Ordner. Projektweite Regeln und Migrationen (vier Sync-Punkte, die CLI als fünfter) stehen in der Root-`CLAUDE.md`.

## Workspace
Cargo-Workspace in `src-tauri/` (`Cargo.lock` dort, Mitglieder `.`, `core`, `host`, `client`; Versionen zieht `pnpm version:set` mit).

### `src-tauri/core/` (`zettel-core`, ohne Tauri)
Host-Logik mit `Context` (Verzeichnisse) statt `AppHandle`:
- `src-tauri/core/src/files.rs` (Belege importieren, PDF-Versionen, Vorschau-Pfade, Dateihelfer), `src-tauri/core/src/inbox.rs`, `src-tauri/core/src/tenants.rs` (Auflösung von aktiver DB und Dokumente-Root), `src-tauri/core/src/paths.rs`, `src-tauri/core/src/exchange.rs`.
- `src-tauri/core/src/migrations.rs` (Migrations-Registry, `migrate`).
- `src-tauri/core/src/process.rs` (Kindprozesse ohne Konsolenfenster, mit Zeitlimit).
- `src-tauri/core/src/sidecar.rs` (`SidecarLaunch`: Start und Aufruf des Python-Sidecars, ein Prozess je Anfrage; Methoden heißen wie die Tauri-Commands).
- `src-tauri/core/src/validator.rs` (E-Rechnungen mit der Rust-Bibliothek Notar prüfen, je Prüfung in einem Kindprozess desselben Programms, weil `panic = "abort"` sonst App oder Server beendet: `run_as_child` steht als Erstes in jedem `main`; der Vergleich mit KoSIT steht in `sidecar/CLAUDE.md`, Validator (dev)).
- `src-tauri/core/src/year_archive.rs` (Jahresarchiv-ZIP).
- `src-tauri/core/src/backup.rs` + `src-tauri/core/src/crypto.rs` (Backup und Restore, verschlüsselte Backups; die Schnappschuss-Ablage legt `Context::snapshot_dir` fest).

### `src-tauri/host/` (`zettel-host`)
- `zettel-host serve --data <dir>`, `zettel-host migrate <db>`, `zettel-host apply-restore --data <dir>`, `zettel-host tls-cert <dir>`: dieselben Host-Commands für den Server, dauerhaft eine JSON-Zeile je Anfrage und Antwort.
- Verteiler `src-tauri/host/src/commands.rs` (gleiche Namen und Argumente wie die Tauri-Commands, noch fehlende in `PENDING`), ein Test prüft ihn gegen `src/lib/host-commands.json`. Ein neuer Host-Command braucht dort einen Eintrag. Alle Befehle liegen in `COMMANDS`, `PENDING` ist leer (ein Befehl, den `zettel-host` noch nicht bietet, steht dort mit dem Schritt, der ihn bringt).
- Die Nutzdaten der Sidecar-Befehle (`payload`) prüft der Server vorher (`checkedDocument`, `server/CLAUDE.md`).

### `src-tauri/client/` (`zettel-client`)
Was Desktop- und Handy-App für den Server teilen: TLS mit gepinntem Zertifikat (`src-tauri/client/src/tls.rs`) und die Prüfung von Kopplungslink, Adresse, Code und Fingerabdruck (`src-tauri/client/src/pairing.rs`); die Handy-App bindet die Crate per Pfad ein, `mobile.yml` baut bei Änderungen mit.

### `src-tauri/src/` (App)
- `lib.rs` (Plugin-Init, Command-Registrierung); `local_db.rs` öffnet und migriert die Datenbank des Laufs über `zettel_core::migrations::migrate`.
- Tauri-Commands als dünne Hüllen über `zettel-core` (`inbox.rs`, `fs_export.rs`, `tenants.rs`, `exchange.rs`, `backup.rs`; `paths::context` baut den `Context`).
- `sidecar.rs` (dünne Hüllen über `SidecarLaunch` aus `zettel-core`, sucht Dev-Venv oder gefrorenen Sidecar in den Ressourcen), `validator.rs` und `year_archive.rs` (dünne Hüllen über `zettel-core`), `sandbox.rs`, `mail.rs`, `updates.rs`.
- `core_server.rs`: Kopplung und Kern-Aufrufe einer verbundenen App an den Server; Kopplung nur im Schlüsselspeicher des Systems, der Webview sieht kein Token. Lokal oder verbunden wählt `src/lib/db/use-data-source.ts` beim Start, verbunden ohne Datenbanktreiber. Verbunden hält `src/lib/device/connection-watch.svelte.ts` den Zustand der Verbindung (Rust sortiert ihn in `core_server_state`), `guardCoreSend` schickt keinen Kern-Aufruf, solange sie unbrauchbar ist, und ein Hinweis über den Seiten nennt den Grund; ein gesperrtes oder unbekanntes Gerät fragt nicht von selbst nach, weil das am Server als Fehlversuch zählt. Verbunden gibt es weder Mandanten noch Sandbox: `isSandboxActive()` ist `false`, die Seitenleiste zeigt `ServerStatus` statt `TenantSwitcher`.
- `src-tauri/src/eric/` (ELSTER-Versand über ERiC, per `libloading`; Aufbau, Testmerker und Abnahmetest in `docs/elster-eric.md`). Lizenz und Hersteller-ID: Root-`CLAUDE.md`, Don't.
- Dateien vom Server (`core_download.rs`) und gewählte Dateien (`picked_files.rs`): Regeln in `src/lib/device/CLAUDE.md`.

## Build, CI, Release
Gilt für das ganze Repo; hier, weil `build.yml` vor allem die Desktop-App baut.
- **CI** (`ci.yml`): Frontend check/test/build, Sidecar pytest, Rust fmt/clippy `-D warnings`/test, Sammel-Check „CI ok". `build.yml`: Installer + Release. `update-feed.yml`: Beta-Feed.
- **Runner-Matrix** `build.yml`: windows-latest / macos-15 (arm64) / ubuntu-22.04; macOS Intel ist deaktiviert (Queue-Zeiten). GitHub zieht Runner-Images zurück: scheitert ein Tag-Build mit „configuration … not supported", das Image anheben.
- **Versionen:** nur via `pnpm version:set <semver>` (package.json, tauri.conf.json, Cargo.toml, Cargo.lock; CI prüft Gleichheit). RC = Tag `vX.Y.Z-rc.N` auf einem Commit in `release/vX.Y` → Draft-Pre-Release (Windows nur NSIS, MSI kann keine `-rc`).
- **Publish-Gate:** Ein Tag baut nur einen **Draft**. Assets und `latest.json` prüfen, dann veröffentlichen (`gh release edit <tag> --draft=false`; RC: `--draft=false --prerelease --latest=false`) — erst das löst `update-feed.yml` aus und erreicht Clients. Checkliste: `docs/auto-update-setup.md`; Handy-App: `docs/mobile-release.md`; Server-Image: `server/CLAUDE.md`.

## Build-Resources und Updater
- **Resources-Split:** Production-Resources (`sidecar/dist`, `cli/dist`, `tools/jre`, `kosit-validator`) leben in `tauri.bundle.conf.json`, **nicht** in `tauri.conf.json` — sonst emittiert `cargo:rerun-if-changed` tausende Files und der Dev-Build crasht auf Windows mit `Zugriff verweigert (os error 5)`. Die CLI im Installer: `cli/CLAUDE.md`.
- **Updater:** Ed25519-signiert, statisches `latest.json` bei GitHub Releases. Tauri-2-Quirk: NSIS-Setup-Signatur ist `-setup.exe.sig`; `bundle.createUpdaterArtifacts: true` muss gesetzt sein. Check läuft über den Rust-Command `updates::check_for_update(channel, version)` (JS-`check()` kann keine Endpoints wechseln): `stable` = `releases/latest` (nie Pre-Releases), `beta` = Rolling-Release `beta-feed`; mit `version` (verbunden, Server neuer als die App, `src/lib/device/update-gate.ts`) die `latest.json` genau dieses Releases, angenommen nur diese Version und nur, wenn sie neuer ist als die installierte (`pinned_feed`, `accepts`; die Version kommt vom Server und gilt als unvertraut). Kanalwahl in `localStorage` (`zettel.update_channel`). Schlüssel und Checkliste: `docs/auto-update-setup.md`.

## AppData und Pfade
- **App-Daten** (DB, `sandbox.flag`, `tenants.json`, `pending_restore/`): Windows `%APPDATA%\digital.laux.zettel\`, macOS `~/Library/Application Support/digital.laux.zettel/`, Linux `~/.local/share/digital.laux.zettel/` — die eingebauten DBs liegen unter Linux in `~/.config/digital.laux.zettel/`.
- **PDFs + Backups** unter dem Dokumente-Root: `<Dokumente>/Zettel` (Standard), `<Dokumente>/Zettel-Sandbox`, `<Dokumente>/Zettel/Mandanten/<tenant-id>`; Unterordner `{Rechnungen,Angebote,Mahnungen,Eingangsrechnungen/<vendor>,Backups}`. `<Dokumente>` ist der Windows-Known-Folder (folgt OneDrive).
- Die App legt Dokumente-Root, Datenbank und Datenbestand beim Start für den ganzen Lauf fest (`DataSetOfRun` in `src-tauri/src/data_set.rs`, Command `get_documents_root`); ein Wechsel von Mandant oder Sandbox gilt erst nach dem Neustart. Die Auflösung steht in `zettel_core::tenants` (`ActiveDataSet`); die CLI spiegelt sie und liest dabei den Datenbestand des nächsten Starts (`tenants.json` und `sandbox.flag` zum Zeitpunkt des Aufrufs).
- **Sandbox:** `sandbox.flag` im AppData-Dir; `driver-tauri.ts` öffnet danach `sqlite:zettel-sandbox.db` (Auflösung über `get_active_db_url` in `src/lib/device/data-set.ts`, dort auch `isSandboxActive`), `Layout.svelte` zeigt das Banner. CSV-Export läuft über `save_text_file` (`fs_export.rs`, kein `plugin-fs`).

## Backup und Restore
- `src-tauri/core/src/backup.rs` (Tauri-Hüllen in `src-tauri/src/backup.rs`): staged Restore nach `pending_restore/`, läuft **vor** dem SQL-Plugin-Init (`apply_pending_restore_blocking()`; der Server ruft `apply_pending_restore` über `zettel-host apply-restore` bei geschlossener Datenbank); die vorherige DB bleibt als `zettel.db.bak` liegen.
- Ein gespeicherter `pdf_path` wird an `/` und `\` geteilt (`restored_path`, nur normale Pfadsegmente, unter Windows ersetzte `C:` sonst den ganzen Pfad), weil ein Backup einer Windows-App auf einem Linux-Server sonst auf den alten Rechner zeigt; referenzierte PDFs außerhalb des Dokumente-Roots bündelt nur die App (ihr Root wandert), der Server nicht.
- Den Restore beim Start wendet die App für den Identifier aus ihrer Tauri-Konfiguration an (ein Dev-Build mit eigenem Identifier also seinen eigenen); die CLI kennt nur `digital.laux.zettel`.
- Verschlüsselte Backups tragen den Magic-Header `ZETTEL-ENC-1` (`src-tauri/core/src/crypto.rs`).
- Teil-Restore (`restore_customers`), `restore_mode.json` und Dateipfade in der DB (`DOCUMENT_COLUMNS`): `src/lib/db/CLAUDE.md`. Server-Seite (`PdfScope`, Restore über die Verwaltung): `server/CLAUDE.md`.
