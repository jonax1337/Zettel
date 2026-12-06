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

- Backup-Verschlüsselung (AES-256-GCM + Argon2id, `src-tauri/src/crypto.rs`)
- Sidecar-IPC (JSON über stdin/stdout, `src-tauri/core/src/sidecar.rs`)
- SQL-Injection im Query-Layer (`src/lib/db/`)
- Tauri-Capabilities und Datei-System-Zugriff (`src-tauri/capabilities/`)
- Updater-Signaturprüfung (Ed25519)
- XML-Parsing eingehender ZUGFeRD-PDFs (XXE, Billion-Laughs in `sidecar/invoice/extract.py`)
- PDF/HTML-Rendering (XSS in user-controlled fields, Jinja-Escaping)
- Restore-Pfad (`src-tauri/src/backup.rs`, insbesondere staged `pending_restore/`)
- Mail-Übergabe (`src-tauri/src/mail.rs`): Simple-MAPI-FFI unter Windows und die Argumente an `osascript` (macOS) bzw. `xdg-email` (Linux) — etwa Argument-Injection über Empfänger, Betreff oder Pfad, oder ein Anhang außerhalb des Dokumente-Ordners
- E-Rechnungs-Validierung (`src-tauri/src/validator.rs`): der Java-Subprozess (KoSIT-Validator) und das Parsen seines XML-Reports
- PDF-Vorschau (`src-tauri/core/src/files.rs`, Hüllen in `src-tauri/src/fs_export.rs`): Dateien im Cache-Ordner der App, Löschen beim Start und Beenden, `open_pdf_preview` darf nur Vorschaudateien öffnen, und die Vorschau darf nichts in die Datenbank oder in den Dokumente-Root schreiben
- Änderungsprotokoll und Rechnungssiegel (`audit_log`, `invoice_seals`, Migration 0029 und `src/lib/db/seals.ts`): ein Weg, sie über die App zu ändern oder zu löschen, oder die Integritätsprüfung zu umgehen, ist ein Security-Bug
- **Zettel Server** (`server/`, `src-tauri/host/`): jeder Zugriff auf Daten oder Belege ohne gültiges Token eines nicht gesperrten Geräts, eine Rolle, die mehr darf als ihre Routen (Handy nur die Handy-Schnittstelle), Umgehen der Kopplung (Einmal-Code, zehn Minuten) oder der Begrenzung von Fehlversuchen, Erreichen der Verwaltung (`127.0.0.1`, Schlüssel aus `state/admin.json`) von außen, Tokens im Klartext auf der Platte oder im Protokoll, Uploads außerhalb von `state/uploads/` und des Eingangsordners, Pfade aus Anfragen, die das Datenverzeichnis verlassen (auch über Kern-Aufrufe und die Download-Route, `server/src/core-host.ts`, `server/src/core-files.ts`), ein Kern-Aufruf außerhalb der Tabelle `server/src/core-table.ts`, ein doppelt ausgeführter Vorgang trotz gleicher `opId`, TLS ohne Prüfung des gepinnten Zertifikats in den Clients
- **Handy-App** (`mobile/`): ein Geräte-Token, das in den Webview oder außerhalb von Android Keystore bzw. iOS-Schlüsselbund gelangt, eine Verbindung, die ein anderes als das gepinnte Zertifikat annimmt (ohne Fingerabdruck: eines, das die öffentlichen Wurzelzertifikate nicht bestätigen), unverschlüsseltes HTTP zum Server, ein Telefon, das mit der Rolle einer Desktop-App gekoppelt bleibt, ein Weg, über den der Webview einen anderen Pfad des Servers abruft als die benannten Ressourcen oder über das Geräte-Plugin etwas anderes öffnet als einen Anruf, eine Mail oder eine Kartensuche, ein letzter Stand, Ausgangskorb, Beleg oder Timer, der das Entkoppeln überlebt, ein Vorgang des Ausgangskorbs, der an einen anderen Server geht als den, bei dem er erfasst wurde, eine Belegdatei, die nach dem Senden oder Verwerfen dauerhaft auf dem Telefon bleibt, ein `FileProvider`, der mehr freigibt als den Bilderordner der Kamera
- **Verbundene Desktop-App** (`src-tauri/src/core_server.rs`, `src-tauri/client/`): ein Token, das in den Webview oder außerhalb des Schlüsselspeichers des Betriebssystems gelangt (Anmeldeinformationsverwaltung unter Windows, Schlüsselbund unter macOS, Secret Service unter Linux), eine Verbindung, die ein anderes als das gepinnte Zertifikat annimmt (ohne Fingerabdruck: eines, das die öffentlichen Wurzelzertifikate nicht bestätigen), unverschlüsseltes HTTP zum Server, eine Weiterleitung, die Token oder Kopplungscode anderswohin trägt, eine Kopplung, die einen Code einer anderen Rolle als „Desktop“ annimmt, ein Kern-Aufruf, der die App verlässt, während die Verbindung gesperrt, unbekannt, nicht erreichbar oder von anderer Version ist (`guardCoreSend`), ein gesperrtes oder unbekanntes Gerät, das von selbst immer wieder beim Server anfragt und so dessen Fehlversuch-Grenze für die Adresse füllt, eine Geräteverwaltung, die das eigene Gerät sperren lässt, oder eine Gerätekennung, die als Pfad des Servers mehr erreicht als `/lock` und `/unlock` eines Geräts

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
  - **Kern-Aufrufe:** Die verbundene Desktop-App ruft den Kern über `POST /api/core/calls` auf. Ein Desktop-Token darf deshalb alles, was die Desktop-App lokal darf, bis zum Löschen aller Daten; es ist entsprechend zu schützen. Erlaubt sind nur die gesendeten Exporte der Kern-Module, die die App außerhalb des Kerns aufruft (`server/src/core-table.ts`, erzeugt), nur bei gleicher Version von App und Server. Pfade an `zettel-host` müssen absolut sein, ohne `.`/`..` (unter Windows mit Laufwerksbuchstaben, ohne Punkt oder Leerzeichen am Ende eines Namens, ohne Datenstrom und Gerätenamen, weil Win32 solche Namen anders öffnet, als sie geprüft wurden), und im Dokumente- oder Cache-Ordner liegen (die Uploads der Handys erreichen nur die eigenen Aufrufe des Servers); maßgeblich ist auch der echte Pfad, ein Link nach draußen oder ins Leere zählt nicht. Auch die Pfade in den Nutzdaten der Sidecar-Befehle prüft der Server: `outputPath` eines Befehls, der ein Dokument schreibt, muss im Dokumente- oder Cache-Ordner liegen, das Logo aus den Einstellungen (`company.logoPath`) wird außerhalb weggelassen, ein anderes Feld, dessen Name nach Pfad, Datei, Ordner oder Adresse klingt, lehnt er ab (Plan 5.4). Den Pfad der Vorschau wählt der Kern selbst.
  - **Dateien herunterladen:** `POST /api/core/files` (nur Rolle Desktop, nie im Begleitbetrieb) liefert den Inhalt einer Datei, die der Kern zurückgab. Der Server löst den Pfad auf, verlangt Dokumente- oder Cache-Ordner nach echtem Pfad (nicht `state/uploads/`; `zettel.db`, `state/` und Schlüssel liegen außerhalb und sind damit unerreichbar), nur reguläre Dateien, höchstens 512 MiB (`server/src/core-files.ts`, `remoteFilePath` in `core-host.ts`). Ein Desktop-Token liest damit jede Datei des Datenbestands, was es über die Kern-Aufrufe ohnehin kann. Der Server liefert außerdem nur Dateien, deren Endung in derselben Liste steht wie in der App (`DOWNLOAD_EXTENSIONS` in `server/src/core-files.ts`; ein Test hält sie gleich zu `core_download.rs`), sonst 403: Eine Kopie der Datenbank oder eine andere Datei dieser Art im Cache ist deshalb nicht herunterladbar. Eine Übertragung, bei der 60 Sekunden lang kein Byte abgenommen wird, bricht der Server ab. Zum Dokumente-Ordner gehört auch `documents/Backups/`: Ein Desktop-Token kann die dort liegenden Sicherungsdateien herunterladen (es kann sie über die Kern-Aufrufe ohnehin anlegen und auflisten); `zettel.db` und `state/` bleiben unerreichbar. Ohne verbundenen `zettel-host` antwortet die Route mit 503, nicht mit 403. Die Desktop-App behandelt den Server als nicht vertrauenswürdig (`core_download.rs`): Sie nimmt nur Dateiendungen einer festen Liste an (PDF, XML, ZIP und Bildarten; alles andere wird verworfen, sonst legte ein feindlicher Server `.lnk`, `.url` oder `.exe` ab), legt sie unter `server-files/` im eigenen Cache-Ordner ab, mit dem letzten Segment des Server-Pfads als Name, sicher gemacht (keine Trenner, keine Richtungszeichen, keine Windows-Gerätenamen, keine Punkte oder Leerzeichen am Ende, höchstens 120 Zeichen), je Download in einem eigenen Unterordner, Teil-Datei erst nach vollständigem Empfang umbenannt, Größe zweifach begrenzt (Content-Length und gezählte Bytes). Unter Windows trägt die Datei die Herkunftsmarkierung „aus dem Internet“ (`Zone.Identifier`, ZoneId 3); unter macOS und Linux gibt es sie nicht (macOS bräuchte eine zusätzliche Abhängigkeit für `com.apple.quarantine`). Geöffnet werden nur PDF und Bilder; XML und ZIP zeigt die App im Ordner, statt sie zu öffnen. Beim Speichern an einen Pfad des Nutzers heißt die Zwischendatei neutral, der Name vom Server spielt keine Rolle. Die Zeit eines Downloads ist nicht begrenzt, nur die Stille: Kommt 60 Sekunden nichts, bricht er ab. `reveal_download` zeigt nur Dateien im Download-Ordner. Der Mail-Anhang darf zusätzlich dort liegen (weiter nur PDF); das Zeigen der Kopie nach einem fehlgeschlagenen Mail-Programm geht über `reveal_download`, nicht über den Opener mit erweitertem Umfang. Solange die Verbindung nicht nutzbar ist (nicht erreichbar, gesperrt, nicht gekoppelt), fragt die App keine Datei an und sagt „Es wurde nichts an den Zettel Server gesendet.“.
  - **Eingaben:** JSON-Rümpfe höchstens 16 KB (eine Beschreibung mit 2000 Zeichen braucht als JSON bis zu 12 KB), Kern-Aufrufe höchstens 8 MB, Belege höchstens 25 MB und nur mit der Signatur eines erlaubten Formats; Uploads landen in `state/uploads/` und erst danach im Eingangsordner.
  - **Verwaltung:** eigener Listener auf `127.0.0.1`, prüft den `Host`-Kopf und verlangt einen Schlüssel, der bei jedem Start neu entsteht.
  - **Dateirechte:** Ordner, die der Server anlegt, gehören nur seinem Benutzer (`0700`, unter Windows eine ACL mit diesem Benutzer und SYSTEM); `state/` mit Tokens und Schlüsseln macht er bei jedem Start wieder privat.
  - **Release:** Das Container-Image geht erst mit dem veröffentlichten Release nach GHCR (`server-image.yml`), nicht mit dem Draft.
- **Keine eingebetteten Credentials.** Backup-Passwörter werden nicht gespeichert.
- **Migration-Inhalte sind nach Shipping unveränderlich** (siehe [`CLAUDE.md`](./CLAUDE.md#migrationen-vier-sync-punkte)) — verhindert stille Schema-Manipulation.
- **`capabilities/default.json:windows` ist auf `["main"]` beschränkt** — kein Pop-up-Webview kann frei navigieren.

Generelle Architektur-Übersicht: [`CLAUDE.md`](./CLAUDE.md). DSGVO/Datenschutz: [`PRIVACY.md`](./PRIVACY.md). Compliance-Hinweise: [`COMPLIANCE.md`](./COMPLIANCE.md).
