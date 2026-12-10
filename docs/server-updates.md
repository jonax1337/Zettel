# Server-Updates: Update-Sperre, Update-Hinweis, Selbst-Update

Stand 2026-12-09, Zielversion 0.32 (`release/v0.32`). Plan; umgesetzte Teile wandern in die Bereichs-`CLAUDE.md` und die Anwender-Doku unter `website/src/content/docs/server/`.

## Ausgangslage
- Die verbundene Desktop-App braucht genau die Version des Servers (`server/src/core-calls.ts`, 409 `VERSION_MISMATCH`). Die App bot trotzdem jedes Update aus dem Feed an; nach dem Klick war der Server weg, bis der Container von Hand aktualisiert war.
- Die Versionsregel bleibt exakt. Ein Fingerabdruck aus Funktionsliste und Schema wäre unsicher: `calls.json` enthält nur Namen, der Vertrag umfasst Kodierung, Uploads, Dateien und Rechenlogik, die Editor und Server beide ausführen (`computeLineTotal`). Ein Hash über den ganzen Kern wäre zwischen 0.27 und 0.31 nur in 3 von 9 Übergängen gleich geblieben. Neu bewerten, wenn Patch-Releases häufig werden.

## 1. Update-Sperre in der App
- Rust (`core_server.rs`) unterscheidet den Zustand `versionMismatch { message, serverVersion }` (nur bei gültigem semver vom Server, sonst `refused`); verbunden fragt die App dann alle 60 s nach.
- `src/lib/device/update-gate.ts` entscheidet für Toast, Einstellungen und Verbindungshinweis: lokal wie bisher (Feed); verbunden mit neuerem Server genau dessen Version; gleiche Version nur Hinweis; älterer oder unbekannter Server nichts installieren.
- Genau eine Version: `check_for_update(channel, version)` lädt `releases/download/v<V>/latest.json` und nimmt nur `remote == pinned && remote > current` an (kein Umlenken durch einen bösartigen Server, kein Downgrade).

## 2. Update-Hinweis in der Verwaltung
- Eigener Feed `server.json` `{ version, image, digest, composeRevision, minSelfUpdateFrom, notes, pubDate }` mit minisign-Signatur (`tauri signer sign --app-version <version>`), geschrieben von `server-image.yml` erst nach dem Push des Images; stabil am Release (`releases/latest/download/server.json`), Beta im Release `beta-feed`.
- Prüfung in Node: Algorithmus `ED` (Ed25519 über BLAKE2b-512), Schlüssel-ID, globale Signatur, im Trusted Comment `file:server.json` und `version:` gleich `server.json.version`. Gegen den Produktionsschlüssel aus `tauri.conf.json` mit dem Installer von v0.31.0 geprüft (Spike S7).
- `server/src/update-check.ts`, Einstellung und Cache in `state/updates.json`. **Standardmäßig aus** (die Datenschutzseite versprach „sucht nicht nach Updates“; ein Upgrade schaltet nichts still ein), Schalter in Einrichtung und Verwaltung. Abruf ohne Kennung (`User-Agent: zettel-server`), Weiterleitungen nur zu GitHub, 16 KB, 10 s, alle 24 h. Kaputte Datei heißt aus.
- Seite „Updates“ in der Verwaltung: installierte und verfügbare Version, Änderungen, Backup, Befehle zum Kopieren, Schalter und Kanal.

## 3. Selbst-Update (opt-in, Compose-Profil `selbst-update`)
Verworfen: Server-Bündel im Daten-Volume (das Image lügt über seine Version, hängt an Debian-Paketen des Images, Code im Volume gehört dem Serverprozess) und Docker-Socket im Server-Container (Root auf dem Host für einen Dienst im Netz). Fremde Auto-Updater tun bei festen Tags nichts und kennen weder Backup noch Zurückrollen.

### Compose und `.env`
```yaml
name: zettel
x-zettel-compose: 2
x-image: &image ghcr.io/jonax1337/zettel-server:${ZETTEL_VERSION:-VERSION}${ZETTEL_DIGEST:-}
services:
  zettel:
    image: *image
    ports: ["8420:8420"]
    volumes:
      - zettel-daten:/data
      - zettel-update-auftrag:/update/request
      - zettel-update-stand:/update/status:ro
    restart: unless-stopped
  selbst-update:
    image: *image
    profiles: ["selbst-update"]
    command: ["update-agent", "--project", "/projekt"]
    user: "0:0"
    network_mode: none
    volumes:
      - ${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock
      - zettel-update-auftrag:/update/request:ro
      - zettel-update-stand:/update/status
      - ./:/projekt
    restart: unless-stopped
```
`.env`: `COMPOSE_PROFILES=selbst-update`, `ZETTEL_VERSION`, `ZETTEL_DIGEST=@sha256:…` (der Digest gewinnt gegen den Tag). Der Updater ändert nur diese zwei Zeilen, atomar; ein `docker compose up -d` von Hand bleibt auf der aktualisierten Version. Dasselbe Image mit Unterbefehl `update-agent`, dazu statische `docker`- und `docker-compose`-Binärdateien mit festem sha256 (+22,7 MB gzip, etwa 9,5 %).

### Kanal: ein Schreiber je Volume, erzwungen durch Mounts
- `zettel-update-auftrag` (Server schreibt, Updater `:ro`): `request.json`, `server.json`, `server.json.sig`, `server-status.json`, für den Updater nicht vertrauenswürdig.
- `zettel-update-stand` (Updater schreibt, Server `:ro`): `journal.json` (Phase, Versionen, Digest zum Zurückrollen, Zähler), `agent.json` (Heartbeat).
- Ein `:ro`-Mount allein schützt nicht: Ein Symlink im Auftrags-Volume löst sich im Dateisystem des Lesers auf (im Spike schrieb ein Root-Prozess so in seine eigene `.env`). Der Updater liest nur feste Namen in der Wurzel, `O_RDONLY|O_NOFOLLOW|O_NONBLOCK`, `fstat` nur reguläre Dateien, höchstens 64 KB, über den Deskriptor; Werte nur nach Regex (semver, `^@sha256:[0-9a-f]{64}$`); Befehle nur als `execFile` mit Argumentliste.

### Ablauf
- **Auslösen:** Verwaltung (Passwort erneut, Sitzung, CSRF wie beim Restore), Kommandozeile `zettel-server update --to X`, optional Zeitplan (Zeitfenster, frühestens N Tage nach Veröffentlichung).
- **Vorprüfung im Server:** Heartbeat < 2 min, Feed signiert und neuer, `minSelfUpdateFrom` und `composeRevision` passen, kein Restore/Import/Begleitbetrieb, Einrichtung fertig, genug Platz.
- **Phasen:** `requested → pulled` (Updater prüft Signatur mit dem Schlüssel aus seinem eigenen Image, zieht per Digest, vergleicht danach das Label `org.opencontainers.image.version`; Server läuft weiter) → `draining` (Wartung: alle Geräte-Routen 503 `UPDATING` mit `Retry-After`, Pflicht-Backup `pre-update-<von>-<zeit>.zip` außerhalb der Rotation, Roh-Snapshot von `zettel.db` und `state/` unter `/data/update-snapshots/pre-<von>/`, Datenbank zu) → `switching` (Weg zurück ins Journal, `.env` atomar, `docker compose up -d --no-deps --wait --wait-timeout <Frist> zettel`) → `verifying` → `done`.
- **Zurückrollen automatisch**, solange der neue Server nicht gesund gemeldet hat (Exit von `--wait`, Absturz, Frist): Stop, `.env` zurück, `compose run --rm --no-deps zettel update-rollback --data /data` mit dem alten Image als uid 10001 (gescheiterte DB nach `failed-…`, Snapshot zurück), `up -d --wait`. Nach `done` nur von Hand (Doku), Änderungen seit dem Update gingen verloren. `failed` sperrt weitere Läufe bis zur Bestätigung; höchstens 3 Läufe je 24 h.
- **Neustart mitten im Lauf:** jede Phase idempotent; `draining` ohne Fortschritt heißt `aborted`, nichts geändert. Abbrechen nach `update-prepare` heißt: den alten Container neu starten (die Wartung lebt nur im Speicher, die Datenbank ist sauber geschlossen). Ein Server, der normal hochkommt, entwertet den Snapshot seiner eigenen Version, damit kein späteres `update-rollback` auf einen veralteten Stand zurückspringt. Vor dem Stoppen fragt der Updater den Steuerkanal (`GET /api/update/status`), ob der Server noch gehalten wird.
- **Verwaltung in der Wartung:** Lesen, Anmelden und Abmelden bleiben offen; alles, was `state/` schreibt (Geräte sperren, entfernen, umbenennen, Passwort, Einrichtung), antwortet 503 `UPDATING`. Sonst machte ein Zurückrollen eine Sperre oder ein neues Passwort still rückgängig.
- **Neue Version bis zur Bestätigung gesperrt:** Der neue Server weist Geräte mit 503 `UPDATING` ab, bis der Updater im Journal `done` geschrieben hat. Sonst könnte er eine Rechnung ausstellen, die ein Zurückrollen nach `failed-…` schiebt, während das PDF bleibt und der alte Zähler die Nummer erneut vergibt.
- **`health`** reiht sich nicht in die Aufrufschlange ein (ein Backup hält sie minutenlang): lauscht, Datenbank offen, nicht `UPDATING`; `RESTORING` gilt als gesund. Der Dienst `selbst-update` nutzt dasselbe Image und braucht `healthcheck: disable: true`.
- **Updater aktualisiert sich selbst** nur über einen Übergabe-Container (`compose run -d --rm --no-deps selbst-update update-agent handoff`); direkt aus sich heraus stirbt er mitten im Neuerstellen (Spike: Exit 137).
- **Geräte:** Desktop sieht 503 als „nicht erreichbar“, danach `versionMismatch` mit neuerem Server und bietet genau dieses Update an (Teil 1); die Handy-App versucht es mit Backoff erneut.
- **Projektordner** für Compose im Container: Quelle des `/projekt`-Mounts aus `docker inspect` als `--project-directory`, dazu `-f /projekt/compose.yml --env-file /projekt/.env`.

## Umsetzung von PR 5: Abweichungen vom Plan
Stand 2026-12-09, Zweig `feat/self-update` (gebaut auf den Grundlagen und dem Feed). Wo die Umsetzung vom Text oben abweicht:
- **Wartung über die Volumes statt über den Steuerkanal.** Der Updater hat `network_mode: none` und erreicht `127.0.0.1:8421` des Servers nicht. Statt `GET /api/update/status` zu fragen, schreibt er `draining` ins Journal; der Server liest es (alle 2 s), führt sein `update-prepare` aus und antwortet mit `server-status.json` im Auftrags-Volume (`runId`, `held`, `from`, `snapshot`, `error`, `at`, alle 4 s erneuert). Der Updater schaltet nur auf eine Antwort um, die zu seinem Lauf gehört und höchstens 20 s alt ist; bleibt sie aus, kommt ein Fehler oder ist sie veraltet, wird der Lauf `aborted` und der Server mit `docker restart` wieder geöffnet. Ein neu gestarteter Updater in `draining` bricht genauso ab.
- **Gesund, aber gesperrt.** `Maintenance` kennt zwei Gründe: `preparing` (Server wird ersetzt, `health` ungesund) und `unconfirmed` (neue Version wartet auf `done`, Geräte 503 `UPDATING`, `health` gesund, weil der Updater genau darauf wartet). Ein Restore und ein neuer Update-Auftrag sind während `unconfirmed` gesperrt (`changesState`, `STATE_WRITES`).
- **`confirmFailed` ist die Kennung des fehlgeschlagenen Laufs**, nicht ein Wahrheitswert: Der Server schreibt sie aus dem Journal in den Auftrag, der Updater akzeptiert nur genau diese. Die Kommandozeile und die Verwaltungsroute nehmen `--confirm-failed` bzw. `confirmFailed: true`.
- **Der Feed kommt aus dem Update-Hinweis** (`FeedSource` in `update-feed-source.ts`, im Server `UpdateChecker.latest()`): die Bytes von `server.json` und `.sig`, wie der Hinweis sie geholt und geprüft hat, nie ein neu serialisiertes Objekt. Ohne Schalter oder ohne gültigen Feed antwortet die Verwaltungsroute mit 409 `FEED_UNAVAILABLE`; die Kommandozeile gibt den Feed mit `--feed` selbst mit.
- **Schlüssel und Repository sind beim Bau einkompiliert** (`__ZETTEL_UPDATE_TRUST__`); der End-to-End-Test baut Images mit einem Wegwerfschlüssel und der lokalen Registry (`package.mjs --update-trust`, nur mit `ZETTEL_TEST_TRUST=1`). Damit ist es kein Release-Weg, und der Schlüssel des Updaters ist nicht per Umgebung oder Datei zu überschreiben.
- **E2E-Job `self-update-e2e`** nutzt für Sidecar, Validator und JRE Attrappen (das Update braucht sie nicht, sie bauen am längsten), Versionen `0.99.x` im Runner-Checkout und prüft zusätzlich Obergrenze (3 Läufe) und Rechte frischer Volumes. Lokal lief er am 2026-12-10 grün, auf einem GitHub-Runner noch nicht; deshalb läuft er weiter nur auf Pull Requests und von Hand, nicht auf Tags (`server.yml`: `if`), bis er dort einmal grün war. Ein übersprungener Job lässt das Ergebnis des aufgerufenen Workflows auf `success`, die Schranke `needs.server.result` in `build.yml` bleibt also heil.
  - **Lokal** (Docker Desktop): in einem Linux-Container mit den Werkzeugen des Jobs (ubuntu:22.04, Node aus `server/.node-version`, pnpm 9, Rust, jq, Docker-CLI mit Compose), dem Socket des Hosts, `--network host` (Registry und Server auf `localhost`) und als Benutzer ohne Root mit der Gruppe des Sockets, sonst prüft der Besitzer der `.env` nichts. `RUNNER_TEMP` muss ein Pfad sein, den Runner und Daemon gleich sehen, weil Compose und der Updater (`/projekt`) ihn als Quelle eines Bind-Mounts nennen: in Docker Desktop ein Ordner unter `/var/lib/` der VM, beidseitig gleich eingebunden, nicht `/tmp` (dort ein kleines `tmpfs` mit `noexec`). Der Quelltext kommt per `git clone` in den Container, nie über das `node_modules` des Windows-Checkouts.
- **Nach der Sicherheitsprüfung (2026-12-09):** `.env` behält Besitzer und Rechte (der Updater ist Root; `writeFileAtomic` mit `owner` setzt sie am offenen Deskriptor vor dem Rename). Jeder Schritt des Rückwegs wird mit Pausen (5 s, 15 s) bis zu dreimal versucht, bevor `failed` gilt; solange der Lauf `failed` ist und `to` die Version des laufenden Servers, bleibt dieser für Geräte gesperrt (kein Ausweg über den Server selbst: der Administrator stellt den Zustand von Hand her, `aktualisieren.md`). Der Container des Servers wird über Compose-Labels gefunden (ohne `oneoff=True`), der Rückweg-Container heißt `zettel-update-rollback` und ein vorhandener wird abgewartet statt ein zweiter gestartet; einer, der nie gestartet wurde (Updater zwischen Anlegen und Start beendet), wird entfernt und der Rückweg läuft neu, denn `docker wait` meldet für ihn sofort 0. Der Digest des Rückwegs kommt aus den `RepoDigests` des Images des laufenden Containers, nicht aus der `.env`. Der Übergabe-Container nur für einen neueren Updater. `compose.override.yml` oder `COMPOSE_FILE` in der `.env` lehnt der Updater ab. `update-status` meldet „Updater fehlt, Lauf unvollständig“ (`updaterMissing`). Der Docker-Client kommt aus `docker-cli_<Version>.tgz` (nur der Client), die Prüfsummen sind die von Docker veröffentlichten `.sha256`.

## PRs auf `release/v0.32`
1. Update-Sperre in der App.
2. Feed `server.json` in der Release-CI (Signatur, Prüfskript, Versionsvergleich).
3. Update-Hinweis in der Verwaltung (braucht 2).
4. Grundlagen im Server: Wartungsmodus, Backup-Art `pre-update`, Snapshot, `update-rollback`, `health`, `HEALTHCHECK`, Versions-Label, `/update/request`, Ereignisse.
5. `update-agent`, Compose-Profil, `.env`, Docker-Binärdateien im Image, E2E-Job mit lokaler Registry auf einem Linux-Runner (inkl. Rechte frischer Volumes, Neustart des Daemons).
6. Optional: Zeitplan.

**Stand der Umsetzung (2026-12-09), Zweig je Teil:** 1 `feat/app-update-gate`; 2 `feat/server-feed`; 3 `feat/server-update-notice`; 4 `feat/server-update-foundations`; 5 `feat/self-update`; Seite **Updates** der Verwaltung für das Selbst-Update (Knopf, Lauf, Zurückgerollt, Fehlgeschlagen, Updater fehlt, Ablehnungsgründe) und der Feed aus dem Update-Hinweis (`FeedSource`) in `feat/self-update-ui` (enthält 2 bis 5). Offen: Zeitplan (6), ein erster Lauf des E2E-Jobs in CI.

PR 4 und 5 müssen in 0.32.0, sonst ist das erste Selbst-Update erst 0.33 → 0.34 möglich. 0.31-Apps haben die Sperre nicht; der Schritt auf 0.32 bleibt ungeschützt. Bestehende Installationen tauschen `compose.yml` einmal von Hand und legen `.env` an.

## Offen
- Rootless Docker, Podman, Synology Container Manager: nicht geprüft.
- Installation einer festen App-Version: erst mit zwei veröffentlichten 0.32.x-Releases von Hand prüfbar.
