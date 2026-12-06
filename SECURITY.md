# Security Policy

Zettel verarbeitet sensible Geschäfts- und Steuerdaten lokal auf deinem Rechner. Wir nehmen Security-Reports ernst und bitten dich, verantwortungsvoll offenzulegen.

## Unterstützte Versionen

Sicherheits-Fixes erhält ausschließlich die **neueste Release-Version** auf `main`. Ältere Versionen werden nicht rückportiert. Updates kommen via Auto-Updater (Ed25519-signiert) — auf der aktuellen Version zu bleiben ist Teil der Sicherheitsstrategie.

| Version | Sicherheits-Fixes |
|---|---|
| Neueste stabile Version (GitHub „Latest") | ✅ |
| Release Candidates (`-rc.N`, Beta-Kanal) | ✅ bis zum zugehörigen stabilen Release |
| Ältere Versionen | ❌ — bitte updaten |

## Schwachstelle melden

**Bitte keine öffentlichen GitHub Issues für Security-Bugs.** Stattdessen ein privates **GitHub Security Advisory** öffnen:

<https://github.com/jonax1337/zettel/security/advisories/new>

Bitte enthalten:
- Betroffene Version (steht oben auf der Seite „Einstellungen“ sowie im Footer des Mandanten-Menüs links unten; einen Commit zeigt die App nicht an)
- Reproduktions-Schritte oder Proof-of-Concept
- Geschätzte Auswirkung (Datenzugriff, Code-Execution, Bypass)
- Plattform (Windows/macOS/Linux) und ggf. Konfiguration

**Antwort-Zeiten (Best Effort, Indie-Projekt):**
- Erste Bestätigung: innerhalb **3 Werktage**
- Erstbewertung: innerhalb **10 Werktage**
- Fix oder Coordinated-Disclosure-Plan: innerhalb **90 Tage**, je nach Schwere früher

## In Scope

- Backup-Verschlüsselung (AES-256-GCM + Argon2id, `src-tauri/core/src/crypto.rs`)
- Sidecar-IPC (JSON über stdin/stdout, `src-tauri/core/src/sidecar.rs`)
- SQL-Injection im Query-Layer (`src/lib/db/`)
- Tauri-Capabilities und Datei-System-Zugriff (`src-tauri/capabilities/`)
- Updater-Signaturprüfung (Ed25519)
- XML-Parsing eingehender ZUGFeRD-PDFs (XXE, Billion-Laughs in `sidecar/invoice/extract.py`)
- PDF/HTML-Rendering (XSS in user-controlled fields, Jinja-Escaping)
- Restore-Pfad (`src-tauri/core/src/backup.rs`, insbesondere staged `pending_restore/`)
- Mail-Übergabe (`src-tauri/src/mail.rs`): Simple-MAPI-FFI unter Windows und die Argumente an `osascript` (macOS) bzw. `xdg-email` (Linux) — etwa Argument-Injection über Empfänger, Betreff oder Pfad, oder ein Anhang außerhalb des Dokumente-Ordners
- E-Rechnungs-Validierung (`src-tauri/src/validator.rs`): der Java-Subprozess (KoSIT-Validator) und das Parsen seines XML-Reports
- PDF-Vorschau (`src-tauri/core/src/files.rs`, Hüllen in `src-tauri/src/fs_export.rs`): Dateien im Cache-Ordner der App, Löschen beim Start und Beenden, `open_pdf_preview` darf nur Vorschaudateien öffnen, und die Vorschau darf nichts in die Datenbank oder in den Dokumente-Root schreiben
- Änderungsprotokoll und Rechnungssiegel (`audit_log`, `invoice_seals`, Migration 0029 und `src/lib/db/seals.ts`): ein Weg, sie über die App zu ändern oder zu löschen, oder die Integritätsprüfung zu umgehen, ist ein Security-Bug
- **Zettel Server** (`server/`, `src-tauri/host/`): jeder Zugriff auf Daten oder Belege ohne gültiges Token eines nicht gesperrten Geräts, eine Rolle, die mehr darf als ihre Routen (Handy nur die Handy-Schnittstelle), Umgehen der Kopplung (Einmal-Code, zehn Minuten) oder der Begrenzung von Fehlversuchen, Erreichen der Verwaltung (`127.0.0.1`, Schlüssel aus `state/admin.json`) von außen, Tokens im Klartext auf der Platte oder im Protokoll, Uploads außerhalb von `state/uploads/`, `cache/uploads/` und des Eingangsordners, ein Upload der Desktop-App, bei dem ein Pfad oder Name des Clients bestimmt, wo die Datei landet (`server/src/desktop-upload.ts`), Pfade aus Anfragen, die das Datenverzeichnis verlassen (auch über Kern-Aufrufe, `server/src/core-host.ts`), ein Kern-Aufruf außerhalb der Tabelle `server/src/core-table.ts`, eine Änderungsmeldung (`GET /api/core/events`), die mehr trägt als Themen oder an eine andere Rolle als „Desktop“ geht, ein doppelt ausgeführter Vorgang trotz gleicher `opId`, TLS ohne Prüfung des gepinnten Zertifikats in den Clients
- **Handy-App** (`mobile/`): ein Geräte-Token, das in den Webview oder außerhalb von Android Keystore bzw. iOS-Schlüsselbund gelangt, eine Verbindung, die ein anderes als das gepinnte Zertifikat annimmt (ohne Fingerabdruck: eines, das die öffentlichen Wurzelzertifikate nicht bestätigen), unverschlüsseltes HTTP zum Server, ein Telefon, das mit der Rolle einer Desktop-App gekoppelt bleibt, ein Weg, über den der Webview einen anderen Pfad des Servers abruft als die benannten Ressourcen oder über das Geräte-Plugin etwas anderes öffnet als einen Anruf, eine Mail oder eine Kartensuche, ein letzter Stand, Ausgangskorb, Beleg oder Timer, der das Entkoppeln überlebt, ein Vorgang des Ausgangskorbs, der an einen anderen Server geht als den, bei dem er erfasst wurde, eine Belegdatei, die nach dem Senden oder Verwerfen dauerhaft auf dem Telefon bleibt, ein `FileProvider`, der mehr freigibt als den Bilderordner der Kamera
- **Verbundene Desktop-App** (`src-tauri/src/core_server.rs`, `src-tauri/client/`): ein Token, das in den Webview oder außerhalb des Schlüsselspeichers des Betriebssystems gelangt (Anmeldeinformationsverwaltung unter Windows, Schlüsselbund unter macOS, Secret Service unter Linux), eine Verbindung, die ein anderes als das gepinnte Zertifikat annimmt (ohne Fingerabdruck: eines, das die öffentlichen Wurzelzertifikate nicht bestätigen), unverschlüsseltes HTTP zum Server, eine Weiterleitung, die Token oder Kopplungscode anderswohin trägt, ein Weg, über den der Webview eine Datei zum Server schicken lässt, die der Nutzer nicht gewählt hat (`src-tauri/src/picked_files.rs`, `core_upload.rs`), eine Kopplung, die einen Code einer anderen Rolle als „Desktop“ annimmt, ein Kern-Aufruf, der die App verlässt, während die Verbindung gesperrt, unbekannt, nicht erreichbar oder von anderer Version ist (`guardCoreSend`), ein gesperrtes oder unbekanntes Gerät, das von selbst immer wieder beim Server anfragt und so dessen Fehlversuch-Grenze für die Adresse füllt, eine Geräteverwaltung, die das eigene Gerät sperren lässt, oder eine Gerätekennung, die als Pfad des Servers mehr erreicht als `/lock` und `/unlock` eines Geräts

## Out of Scope

- Angriffe, die voraussetzen, dass der Angreifer bereits **Schreibrechte auf das User-AppData-Verzeichnis** hat — wer das hat, hat ohnehin alles
- Social-Engineering gegen den User (z.B. „User installiert manipulierte Sidecar-Binary")
- Denial-of-Service durch absichtlich riesige Eingangs-PDFs (das ist ein Bug, kein CVE)
- Fehlende Sicherheitsheader in `dev`-Mode (`pnpm tauri:dev`, `pnpm server:dev`)
- Beim Zettel Server: Angriffe, die Schreibrechte auf sein Datenverzeichnis oder Rechte des Benutzers voraussetzen, unter dem er läuft; ein Reverse Proxy, der `X-Forwarded-For` nicht anhängt (dokumentierte Voraussetzung); Denial-of-Service durch viele gültige Anfragen eines gekoppelten Geräts
- Vulnerabilities in End-of-Life-Versionen (< 0.13)
- Kosmetische Probleme ohne Sicherheits-Relevanz

## Disclosure

Wir folgen **Coordinated Disclosure**. Reporter werden — sofern gewünscht — in den Release-Notes und im GitHub Security Advisory namentlich erwähnt. Es gibt aktuell kein Bug-Bounty-Programm (Indie-Projekt, kein Budget) — herzlicher Dank und Credits sind alles, was wir bieten können.

## Sicherheits-relevante Architektur-Entscheidungen

- **Keine Telemetrie, kein Dienst des Herstellers.** Zettel sendet keine Daten an den Hersteller. Einzige ausgehende Verbindungen: ECB-Wechselkurs-Feed (`exchange.rs`, opt-in bei Multi-Currency), GitHub-Updater-Endpoint (Prüfung automatisch kurz nach dem Start, stabil oder Beta-Kanal) und der Versand der Umsatzsteuer-Voranmeldung an ELSTER über ERiC (`src-tauri/src/eric/`, nur auf Klick). ERiC verschlüsselt mit dem ELSTER-Zertifikat des Nutzers; Zettel liest die Zertifikatsdatei nur zum Senden und speichert die PIN nie. Auf der Rust-Seite liegen PIN und Zertifikat nur für den Aufruf in Puffern, die danach überschrieben werden (`Zeroizing`); die Kopien, die WebView und IPC beim Übergeben anlegen, kann Zettel nicht löschen. ERiC wird zur Laufzeit aus dem Installationsordner geladen (unter Windows nur aus seinem eigenen Ordner und System32), Release-Builds lassen sich dafür keinen anderen Ordner unterschieben. Die Mail-Übergabe öffnet das lokale Mail-Programm und baut selbst keine Verbindung auf.
- **Zettel Server nur selbst betrieben.** Den Server startet, wer ihn will, auf eigener Hardware ([`docs/server-betrieb.md`](./docs/server-betrieb.md)); ohne ihn läuft die Desktop-App wie bisher allein. Er ist gebaut, als stünde er im öffentlichen Netz:
  - **Verbindung:** nur TLS mit eigenem Zertifikat, dessen SHA-256-Fingerabdruck die Clients beim Koppeln pinnen. Hinter einem Reverse Proxy hört er per HTTP nur auf `127.0.0.1`.
  - **Geräte:** Jedes Gerät hat ein eigenes, sperrbares Token (256 Bit, auf der Platte nur als SHA-256-Hash in `state/devices.json`, nicht in der Datenbank und so nicht in Backups oder Exporten der Datenbank; ein Backup des Datenverzeichnisses enthält die Hashes und den TLS-Schlüssel und ist entsprechend zu schützen). Gekoppelt wird nur mit einem Einmal-Code, der zehn Minuten gilt.
  - **Fehlversuche:** zehn je Adresse in 15 Minuten, danach 429. Gültige Tokens kommen immer durch.
  - **Rollen:** Jede Route nennt die Rollen, die sie aufrufen dürfen; ohne Eintrag darf es niemand.
  - **Kern-Aufrufe:** Die verbundene Desktop-App ruft den Kern über `POST /api/core/calls` auf. Ein Desktop-Token darf deshalb alles, was die Desktop-App lokal darf, bis zum Löschen aller Daten; es ist entsprechend zu schützen. Erlaubt sind nur die gesendeten Exporte der Kern-Module, die die App außerhalb des Kerns aufruft (`server/src/core-table.ts`, erzeugt), nur bei gleicher Version von App und Server. Pfade an `zettel-host` müssen absolut sein, ohne `.`/`..` (unter Windows mit Laufwerksbuchstaben, ohne Punkt oder Leerzeichen am Ende eines Namens, ohne Datenstrom und Gerätenamen, weil Win32 solche Namen anders öffnet, als sie geprüft wurden), und im Dokumente- oder Cache-Ordner liegen (die Uploads der Handys erreichen nur die eigenen Aufrufe des Servers); maßgeblich ist auch der echte Pfad, ein Link nach draußen oder ins Leere zählt nicht. Auch die Pfade in den Nutzdaten der Sidecar-Befehle prüft der Server: `outputPath` eines Befehls, der ein Dokument schreibt, muss im Dokumente- oder Cache-Ordner liegen, das Logo aus den Einstellungen (`company.logoPath`) wird außerhalb weggelassen, ein anderes Feld, dessen Name nach Pfad, Datei, Ordner oder Adresse klingt, lehnt er ab (Plan 5.4). Den Pfad der Vorschau wählt der Kern selbst. `GET /api/core/events` sagt einem Desktop-Gerät nur, welche Bereiche sich geändert haben (Themen wie `invoices` oder `inbox`), nie einen Datensatz; das Token prüft der Server bei jeder Abfrage und nach dem Warten noch einmal, ein gesperrtes Gerät bekommt 401.
  - **Eingaben:** JSON-Rümpfe höchstens 16 KB (eine Beschreibung mit 2000 Zeichen braucht als JSON bis zu 12 KB), Kern-Aufrufe höchstens 8 MB, Belege höchstens 25 MB und nur mit der Signatur eines erlaubten Formats; Uploads der Handys landen in `state/uploads/` und erst danach im Eingangsordner. Die verbundene Desktop-App lädt Dateien über `POST /api/desktop/uploads` hoch (nur Rolle „Desktop“, nicht im Begleitbetrieb): Zweck und Signatur werden geprüft, der Dateiname wird bereinigt (kein Ordner, keine Zeichen und Gerätenamen, die Windows anders öffnet), die Datei landet in `cache/uploads/<Zufallsordner>/` und wird beim Start gelöscht (dann alle Uploads) und danach stündlich, wenn sie älter als 24 Stunden ist; das Logo liegt unter `documents/Logo/`. Eine verbundene App schickt dem Host-Befehl nie einen Pfad ihres Rechners (`src/lib/host-path-origins.ts`); `server/src/core-host.ts` lässt eine hochgeladene Datei (Pfad im Ordner `cache/uploads/`, entschieden am echten Pfad, auch über Verknüpfungen, andere Schreibweisen und Pfade, die sich nicht auflösen lassen) nur für Argumente mit Herkunft `upload` zu, nie etwa für `stage_restore`. Das ist eine Prüfung des Ortes, nicht der Herkunft: Eine Datei, die ein Import in den Dokumente-Ordner kopiert hat, ist dort eine gewöhnliche Datei des Datenbestands. Das reicht, weil nur ein Desktop-Token Kern-Aufrufe machen darf und es ohnehin alle Datenrechte hat; das Handy kann nur Belege in den Eingang legen und keinen Host-Befehl aufrufen, gewinnt über diese Prüfung also nichts. Der Speicher für Uploads ist begrenzt (2 GB zusammen, 507 darüber; der Platz wird vor dem Empfang reserviert, jeder Upload zählt mindestens zwei Blöcke, höchstens 1000 Uploads). Der Webview nennt auch dem Upload keinen Pfad: Rust öffnet den Dateidialog und trägt abgelegte Dateien aus dem Fensterereignis ein (`picked_files.rs`), jede Datei bekommt ein zufälliges Handle, und `upload_to_server` nimmt nur ein Handle, einmalig, mit Endung passend zum Zweck und über den echten Pfad. Ein manipulierter Webview kann so keine beliebige Datei des Nutzers verschicken; er kann nur eine hochladen lassen, die der Nutzer gerade gewählt hat.
  - **Verwaltung:** eigener Listener auf `127.0.0.1`, prüft den `Host`-Kopf und verlangt einen Schlüssel, der bei jedem Start neu entsteht.
  - **Backup und Restore:** Ein Voll-Restore ersetzt den ganzen Datenbestand und ist deshalb nur über die Verwaltung (Schlüssel, `127.0.0.1`) möglich, nie über ein Geräte-Token: `stageRestore` nimmt der Server von Geräten, auch der Desktop-Rolle, nur mit der Auswahl „nur Kunden“ an, als schlichtes Objekt mit genau den drei Schaltern; jede andere Form lehnt er ab, weil `zettel-host` auch Formen als Voll-Restore liest, die die Prüfung anders sähe (eine Liste aus drei Wahrheitswerten). Einen beim Start vorgefundenen Voll-Restore spielt der Server nur ein, wenn die Verwaltung ihn beauftragt und den Stand davor gesichert hat (`state/restore-request.json` mit vorhandener Sicherung); jeden anderen verwirft er, ebenso einen, der sich beim Start nicht einspielen lässt. Ein Geräte-Token kann im Backup-Ordner (`documents/Backups`) nur neue Backups anlegen, keines ersetzen, verschieben oder löschen (`keptOutOfBackups` in `server/src/core-host.ts`: kein Pfad eines Geräts dorthin außer dem Ziel eines neuen Backups unter freiem Namen und dem Backup, das ein Teil-Restore liest; die Prüfung folgt Links und Schreibweisen und zählt, was sie nicht auflösen kann, als im Ordner). Neue Backups darf ein Gerät beliebig viele anlegen, Grenze ist der Plattenplatz, auch unter einem freien Namen wie `auto-…`, den sonst das automatische Backup trägt; eine Wochentags-Datei, die es so anlegt, ersetzt das nächste automatische Backup. Das automatische Backup, das die Wochentags-Dateien überschreibt, läuft nur nach dem Zeitplan des Servers, nie auf Anfrage eines Geräts. Die Verwaltung liest die genannte Datei mit den Rechten des Server-Benutzers; ihr Schlüssel ist der Schutz. Während des ganzen Restores, ab der Prüfung des Backups, weist der Server Anfragen mit 503 ab, statt sie aus der halb ersetzten Datei zu bedienen oder ein Gerät die Vorbereitung ändern zu lassen; vor dem Ersetzen sichert er den Stand als `pre-restore-…zip`. Backups im Datenverzeichnis sind unverschlüsselt (Ordner nur für den Server-Benutzer, wie die Datenbank selbst); sie enthalten die Datenbank und Dateien unter `documents/`, keine Datei von anderswo, auch wenn eine Zeile auf sie zeigt, also nichts aus `state/` mit Tokens und Schlüsseln.
  - **Dateirechte:** Ordner, die der Server anlegt, gehören nur seinem Benutzer (`0700`, unter Windows eine ACL mit diesem Benutzer und SYSTEM); `state/` mit Tokens und Schlüsseln macht er bei jedem Start wieder privat.
  - **Release:** Das Container-Image geht erst mit dem veröffentlichten Release nach GHCR (`server-image.yml`), nicht mit dem Draft.
- **Keine eingebetteten Credentials.** Backup-Passwörter werden nicht gespeichert.
- **Migration-Inhalte sind nach Shipping unveränderlich** (siehe [`CLAUDE.md`](./CLAUDE.md#migrationen-vier-sync-punkte)) — verhindert stille Schema-Manipulation.
- **`capabilities/default.json:windows` ist auf `["main"]` beschränkt** — kein Pop-up-Webview kann frei navigieren.

Generelle Architektur-Übersicht: [`CLAUDE.md`](./CLAUDE.md). DSGVO/Datenschutz: [`PRIVACY.md`](./PRIVACY.md). Compliance-Hinweise: [`COMPLIANCE.md`](./COMPLIANCE.md).
