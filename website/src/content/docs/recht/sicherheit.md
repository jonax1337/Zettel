---
title: Sicherheit
description: Wie Zettel deine Daten schützt, welche Sicherheitsentscheidungen dahinterstehen und wo du eine Sicherheitslücke meldest.
sidebar:
  order: 5
---

Zettel verarbeitet sensible Geschäfts- und Steuerdaten lokal auf deinem Rechner oder, in der Betriebsart „Verbunden“, auf deinem eigenen Zettel Server. Diese Seite zeigt, wie Zettel diese Daten schützt und welche Sicherheitsentscheidungen dahinterstehen. Der erste Teil ist für alle gedacht, der zweite Teil ([Technische Einzelheiten](#technische-einzelheiten)) für Administratoren und Prüfer.

## Sicherheitslücke melden

Bitte keine öffentlichen GitHub-Issues für Sicherheitslücken. Öffne stattdessen ein privates Security Advisory: [Schwachstelle melden](https://github.com/jonax1337/zettel/security/advisories/new). Unterstützte Versionen, Antwortzeiten, was zum Geltungsbereich gehört und wie die Offenlegung abläuft, steht in [`SECURITY.md`](https://github.com/jonax1337/zettel/blob/main/SECURITY.md) im Repository.

## Auf einen Blick

- **Kein Dienst des Herstellers.** Zettel sendet keine Daten an den Hersteller. Ins Internet geht die App nur für die Update-Prüfung bei GitHub, für den Wechselkurs der EZB (nur auf Klick; verbunden ruft ihn der Zettel Server ab) und für den Versand an ELSTER (nur auf Klick). Mehr unter [Datenschutz](/Zettel/recht/datenschutz/#ausgehende-netzwerkverbindungen).
- **Updates sind signiert.** Updates kommen über den Auto-Updater und sind mit Ed25519 signiert. Bleib auf der aktuellen Version: Sicherheits-Fixes gibt es nur dort.
- **Backups lassen sich verschlüsseln.** Unter **Einstellungen → Daten und Backup** wählst du „Backup verschlüsseln (AES-256-GCM)“ und ein Passwort. Zettel speichert das Passwort nirgends; ohne es lässt sich das Backup nicht wiederherstellen. Automatische Backups und die Backups des Zettel Servers sind unverschlüsselt. Mehr unter [Backup](/Zettel/daten/backup/).
- **ELSTER-PIN.** Zettel speichert die PIN deines ELSTER-Zertifikats nie und liest die Zertifikatsdatei nur zum Senden.
- **Hilfsprogramm für PDFs.** Ein mitgeliefertes Hilfsprogramm (der Sidecar, ein Python-Programm) erzeugt PDFs und E-Rechnungs-XML. Es schreibt Belege nur in den Dokumente-Ordner oder den Cache der App und sendet nichts ins Netz.
- **Zettel Server.** Er spricht nur TLS, jedes Gerät hat ein eigenes, sperrbares Token, gekoppelt wird nur mit einem Einmal-Code (zehn Minuten gültig), Fehlversuche sind begrenzt, und die Verwaltung im Browser verlangt ein Passwort. Er ist gebaut, als stünde er im öffentlichen Netz. Veröffentliche den Port 8420 trotzdem nicht ins Internet, wenn sich das vermeiden lässt; Hinweise stehen unter [Netzwerk](/Zettel/server/netzwerk/).
- **Handy und Desktop-App.** Das Token deines Geräts liegt im Schlüsselspeicher des Systems (Android Keystore, iOS-Schlüsselbund, Anmeldeinformationsverwaltung unter Windows, Schlüsselbund unter macOS, Secret Service unter Linux), nicht in der Oberfläche der App.
- **Fenster-Rechte begrenzt.** Die Rechte der App gelten nur für das Hauptfenster; kein Pop-up-Fenster kann frei navigieren.
- **Datenbank-Änderungen sind festgeschrieben.** Der Inhalt ausgelieferter Datenbank-Migrationen ändert sich nie; das verhindert stille Eingriffe ins Schema.

## Fachbegriffe kurz erklärt

- **TLS:** die Verschlüsselung, die auch Webseiten mit `https` nutzen.
- **Zertifikat und Fingerabdruck:** Der Zettel Server weist sich mit einem eigenen Zertifikat aus. Sein Fingerabdruck (ein SHA-256-Hash) ist eine kurze Prüfsumme davon. Handy und Desktop-App merken sich den Fingerabdruck beim Koppeln und vertrauen danach nur diesem Zertifikat („pinnen“).
- **Token:** ein langer Zufallsschlüssel, mit dem sich ein gekoppeltes Gerät beim Server ausweist. Der Server speichert nur einen Hash davon.
- **Hash:** eine Prüfsumme, aus der sich der Ursprungswert nicht zurückrechnen lässt.
- **Kopplung:** das einmalige Verbinden eines Geräts mit dem Server per Code oder QR-Code.
- **Rolle:** was ein Gerät darf. Das Handy darf nur die Handy-Schnittstelle, die Desktop-App („Desktop“) mehr.
- **Reverse Proxy:** ein Vorschaltserver (zum Beispiel Caddy oder nginx), der Anfragen an den Zettel Server weiterreicht.
- **Steuerkanal:** die lokale Schnittstelle, über die die Kommandozeile des Servers (`zettel-server`) ihn steuert.
- **Cookie, CSRF, Content-Security-Policy:** Schutzmaßnahmen der Verwaltung im Browser. Das Sitzungs-Cookie hält die Anmeldung; CSRF-Schutz verhindert, dass fremde Webseiten in deinem Namen Aktionen auslösen; die Content-Security-Policy erlaubt dem Browser nur Inhalte von der eigenen Herkunft.
- **ERiC:** die Schnittstelle der Steuerverwaltung, über die Zettel Abgaben an ELSTER sendet.
- **Webview:** das Browserfenster des Betriebssystems, in dem die Oberfläche von Zettel läuft.

## Technische Einzelheiten

Die folgenden Abschnitte beschreiben die Sicherheitsarchitektur im Detail. Sie nennen Namen aus dem Quelltext von Zettel (Dateien, Kopfzeilen, Statuscodes), damit Administratoren und Prüfer sie nachvollziehen können.

### Keine Telemetrie, kein Dienst des Herstellers

Zettel sendet keine Daten an den Hersteller. Einzige ausgehende Verbindungen: ECB-Wechselkurs-Feed (der Abruf liegt in `src-tauri/core/src/exchange.rs`, der Tauri-Befehl der Desktop-App in `src-tauri/src/exchange.rs`; verbunden ruft ihn der Zettel Server als Host-Befehl `fetch_ecb_exchange_rate` ab; nur auf Klick bei einer Rechnung in Fremdwährung), GitHub-Updater-Endpoint (Prüfung automatisch kurz nach dem Start, stabil oder Beta-Kanal) und der Versand einer Abgabe (Umsatzsteuer-Voranmeldung, Umsatzsteuererklärung, Anlage EÜR oder Zusammenfassende Meldung) an ELSTER über ERiC (`src-tauri/src/eric/`, nur auf Klick).

ERiC verschlüsselt mit dem ELSTER-Zertifikat des Nutzers; Zettel liest die Zertifikatsdatei nur zum Senden und speichert die PIN nie. Auf der Rust-Seite liegen PIN und Zertifikat nur für den Aufruf in Puffern, die danach überschrieben werden (`Zeroizing`); die Kopien, die WebView und IPC beim Übergeben anlegen, kann Zettel nicht löschen.

ERiC wird zur Laufzeit aus dem Installationsordner geladen (unter Windows nur aus seinem eigenen Ordner und System32), Release-Builds lassen sich dafür keinen anderen Ordner unterschieben. Die Mail-Übergabe öffnet das lokale Mail-Programm und baut selbst keine Verbindung auf.

### Zwei Betriebsarten der Desktop-App

*Lokal* (Standard) arbeitet sie mit der SQLite-Datenbank auf diesem Rechner, *Verbunden* mit dem Zettel Server. Verbunden bekommt der Webview keinen Datenbanktreiber, nur den Transport über `core_calls` (`src/lib/db/data-source.ts`): Ein Aufruf, den kein Wrapper übernimmt, scheitert, statt die lokale Datenbank zu treffen.

Die Betriebsart hält Rust (`connected.flag` im App-Datenordner, siehe „SQL des Webviews“ im Abschnitt „In Scope“ der [`SECURITY.md`](https://github.com/jonax1337/zettel/blob/main/SECURITY.md)) und sie gilt nach einem Neustart; Koppeln allein ändert sie nicht, und ohne Kopplung kommt eine verbundene App an keine Daten (der Zustand ist „nicht gekoppelt“, `guardCoreSend` sendet nichts).

Der Webview ist kein Vertrauensanker: Er wählt nur die Betriebsart des nächsten Starts; Adresse, Fingerabdruck und Token liegen im Schlüsselspeicher des Betriebssystems und werden nur in Rust gelesen. Die lokale Datenbank bleibt verbunden unverändert liegen (die App öffnet sie nicht); sie ist dann keine Quelle der Wahrheit mehr und gleicht sich nicht mit dem Server ab.

### Zettel Server nur selbst betrieben

Den Server startet, wer ihn will, als Docker-Container auf eigener Hardware ([Zettel Server: Überblick](/Zettel/server/ueberblick/)); ohne Kopplung läuft die Desktop-App wie bisher lokal allein. Er ist gebaut, als stünde er im öffentlichen Netz:

#### Verbindung

Der Server spricht nur TLS mit eigenem Zertifikat, dessen SHA-256-Fingerabdruck die Clients beim Koppeln pinnen. Hinter einem Reverse Proxy hört er per HTTP nur auf `127.0.0.1`.

#### Geräte

Jedes Gerät hat ein eigenes, sperrbares Token (256 Bit, auf der Platte nur als SHA-256-Hash in `state/devices.json`, nicht in der Datenbank und so nicht in Backups oder Exporten der Datenbank; ein Backup des Datenverzeichnisses enthält die Hashes, den Hash des Verwaltungspassworts und den TLS-Schlüssel und ist entsprechend zu schützen). Gekoppelt wird nur mit einem Einmal-Code, der zehn Minuten gilt.

#### Fehlversuche

Zehn Fehlversuche je Adresse in 15 Minuten, danach 429. Gültige Tokens kommen immer durch. Die Anmeldung der Verwaltung hat einen eigenen Zähler (siehe [Verwaltung im Browser](#verwaltung-im-browser-admin)).

#### Rollen

Jede Route nennt die Rollen, die sie aufrufen dürfen; ohne Eintrag darf es niemand.

#### Kern-Aufrufe

Die verbundene Desktop-App ruft den Kern über `POST /api/core/calls` auf. Ein Desktop-Token darf deshalb alles, was die Desktop-App lokal darf, bis zum Löschen aller Daten; es ist entsprechend zu schützen. Erlaubt sind nur die gesendeten Exporte der Kern-Module, die die App außerhalb des Kerns aufruft (als erzeugte Liste im Quelltext: `server/src/core-table.ts`), nur bei gleicher Version von App und Server.

Pfade an `zettel-host` müssen absolut sein, ohne `.`/`..` (unter Windows mit Laufwerksbuchstaben, ohne Punkt oder Leerzeichen am Ende eines Namens, ohne Datenstrom und Gerätenamen, weil Win32 solche Namen anders öffnet, als sie geprüft wurden), und im Dokumente- oder Cache-Ordner liegen (die Uploads der Handys erreichen nur die eigenen Aufrufe des Servers); maßgeblich ist auch der echte Pfad, ein Link nach draußen oder ins Leere zählt nicht.

Auch die Pfade in den Nutzdaten der Sidecar-Befehle prüft der Server: `outputPath` eines Befehls, der ein Dokument schreibt, muss im Dokumente- oder Cache-Ordner liegen, das Logo aus den Einstellungen (`company.logoPath`) wird außerhalb weggelassen, ein anderes Feld, dessen Name nach Pfad, Datei, Ordner oder Adresse klingt, lehnt er ab. Den Pfad der Vorschau wählt der Kern selbst.

`GET /api/core/events` sagt einem Desktop-Gerät nur, welche Bereiche sich geändert haben (Themen wie `invoices` oder `inbox`), nie einen Datensatz; das Token prüft der Server bei jeder Abfrage und nach dem Warten noch einmal, ein gesperrtes Gerät bekommt 401.

Die zu prüfende Datei der E-Rechnungs-Prüfung (`xmlPath`, `pdfPath`) gilt wie jeder andere Pfad, die Zieldatei des Jahresarchivs (`target`) muss zudem im Unterordner `cache/archives/` liegen, damit ein Gerät keine PDF-Vorschau und keine Datei eines anderen Geräts im Cache ersetzt (jeder Export liegt dort in einem eigenen Unterordner, `export_target`).

Der Arbeitsordner des Validators `cache/zettel-validator/` (die XML eines Kunden für die Dauer einer Prüfung) gehört nicht zu den Ordnern, die ein Gerät nennen darf, auch nicht über einen Link. Die Belege und Protokolle des Jahresarchivs (`files`) sind Pfade, wie der Datenbestand sie ablegt, absolut oder relativ zum Dokumente-Ordner, und können von einem anderen Rechner stammen.

Jeder mit schlichtem Text geht durch, auch ein absoluter außerhalb des Datenbestands (nicht leer, kein `.`/`..`, unter Windows weder Netzwerkfreigabe noch Gerät noch Datenstrom noch ein Name, den Win32 anders öffnet): Das Archiv bricht deshalb nicht ab, wie es lokal nicht abbricht.

`zettel-host` löst einen relativen gegen den Dokumente-Ordner auf; es packt nur Dateien, deren echter Pfad darunter liegt (auch die XML neben einer PDF-Datei: ein Link hinaus wird nicht verfolgt), und nennt alle anderen unter dem gespeicherten Text in `Fehlende-Dateien.txt`. Aus einem Pfad außerhalb liest es nichts, es prüft nur, ob er auf eine Datei unter dem Dokumente-Ordner zeigt.

Diese Prüfung läuft zweimal, unabhängig voneinander: `core-host.ts` prüft jeden Pfad, bevor der Server einen Aufruf weitergibt, und `zettel-host`, das die Dateien öffnet, prüft jeden Pfad jedes Befehls noch einmal gegen seine eigenen Ordner, nach denselben Regeln je Argument (`src-tauri/host/src/path_rules.rs`; ein Test hält die Tabelle gegen die des Servers, `server/src/host-path-rules.json`) und am echten Pfad, den es öffnen würde; was es nicht auflösen kann, ein Link ins Leere eingeschlossen, zählt als außerhalb.

Argumente nimmt es nur als Objekt mit Namen an, nie als Liste. Dokumente- und Cache-Ordner müssen getrennt von `state/` und der Datenbank liegen, sonst starten weder Server noch `zettel-host` (etwa `--data` und `--documents` auf demselben Ordner); `documents/Mandanten/`, wo die Desktop-App ihre übrigen Mandanten ablegt, ist für jeden Pfad gesperrt.

Eine Abweichung zwischen dem geprüften Text und der geöffneten Datei ist damit kein Weg mehr aus dem Datenbestand.

`zettel-host` behandelt jede Anfrage als die eines Geräts, wenn der Server sie nicht als seine eigene kennzeichnet, und der Server kennzeichnet nur, was er an der Aufrufstelle ausdrücklich als eigen markiert (Handy-Beleg in den Eingang, automatisches Backup, Sicherungen vor einem Restore und von Hand); Anfragen der Handy-App gehen wie Kern-Aufrufe der Desktop-App als die eines Geräts; seine eigenen Aufrufe dürfen zusätzlich die Uploads der Handys nennen und im Backup-Ordner ändern, beide bleiben ebenso im Dokumente- und Cache-Ordner.

Ein Backup, das die Verwaltung als Pfad einspielt, kopiert der Server deshalb zuerst in den Backup-Ordner und liest es von dort; scheitert die Kopie, liest er es, wo es liegt, was `zettel-host` nur im Datenbestand zulässt, und ein Link im Backup-Ordner nach außerhalb wird ebenso abgelehnt.

#### Dateien herunterladen

`POST /api/core/files` (nur Rolle Desktop, nie im Begleitbetrieb) liefert den Inhalt einer Datei, die der Kern zurückgab. Der Server löst den Pfad auf, verlangt Dokumente- oder Cache-Ordner nach echtem Pfad (nicht `state/uploads/`; `zettel.db`, `state/` und Schlüssel liegen außerhalb und sind damit unerreichbar), nur reguläre Dateien, höchstens 512 MiB (`server/src/core-files.ts`, `remoteFilePath` in `core-host.ts`).

Ein Desktop-Token liest damit jede Datei des Datenbestands, was es über die Kern-Aufrufe ohnehin kann. Der Server liefert außerdem nur Dateien, deren Endung in derselben Liste steht wie in der App (`DOWNLOAD_EXTENSIONS` in `server/src/core-files.ts`; ein Test hält sie gleich zu `core_download.rs`), sonst 403: Eine Kopie der Datenbank oder eine andere Datei dieser Art im Cache ist deshalb nicht herunterladbar.

Eine Übertragung, bei der 60 Sekunden lang kein Byte abgenommen wird, bricht der Server ab.

Zum Dokumente-Ordner gehört auch `documents/Backups/`: Ein Desktop-Token kann die dort liegenden Sicherungsdateien herunterladen (auch die `import-…zip` eingespielter Backups, die Dateien der Desktop-App von außerhalb ihres Dokumente-Ordners enthalten können) (es kann sie über die Kern-Aufrufe ohnehin anlegen und auflisten); `zettel.db` und `state/` bleiben unerreichbar.

Ohne verbundenen `zettel-host` antwortet die Route mit 503, nicht mit 403.

Die Desktop-App behandelt den Server als nicht vertrauenswürdig (`core_download.rs`): Sie nimmt nur Dateiendungen einer festen Liste an (PDF, XML, ZIP und Bildarten; alles andere wird verworfen, sonst legte ein feindlicher Server `.lnk`, `.url` oder `.exe` ab), legt sie unter `server-files/` im eigenen Cache-Ordner ab, mit dem letzten Segment des Server-Pfads als Name, sicher gemacht (keine Trenner, keine Richtungszeichen, keine Windows-Gerätenamen, keine Punkte oder Leerzeichen am Ende, höchstens 120 Zeichen), je Download in einem eigenen Unterordner, Teil-Datei erst nach vollständigem Empfang umbenannt, Größe zweifach begrenzt (Content-Length und gezählte Bytes).

Unter Windows trägt die Datei die Herkunftsmarkierung „aus dem Internet“ (`Zone.Identifier`, ZoneId 3); unter macOS und Linux gibt es sie nicht (macOS bräuchte eine zusätzliche Abhängigkeit für `com.apple.quarantine`). Geöffnet werden nur PDF und Bilder; XML und ZIP zeigt die App im Ordner, statt sie zu öffnen. Beim Speichern an einen Pfad des Nutzers heißt die Zwischendatei neutral, der Name vom Server spielt keine Rolle.

Die Zeit eines Downloads ist nicht begrenzt, nur die Stille: Kommt 60 Sekunden nichts, bricht er ab. `reveal_download` zeigt nur Dateien im Download-Ordner. Der Mail-Anhang darf zusätzlich dort liegen (weiter nur PDF); das Zeigen der Kopie nach einem fehlgeschlagenen Mail-Programm geht über `reveal_download`, nicht über den Opener mit erweitertem Umfang.

Solange die Verbindung nicht nutzbar ist (nicht erreichbar, gesperrt, nicht gekoppelt), fragt die App keine Datei an und sagt „Es wurde nichts an den Zettel Server gesendet.“.

#### Eingaben

Grenzen: JSON-Rümpfe höchstens 16 KB (eine Beschreibung mit 2000 Zeichen braucht als JSON bis zu 12 KB), Kern-Aufrufe höchstens 8 MB, Belege höchstens 25 MB und nur mit der Signatur eines erlaubten Formats; Uploads der Handys landen in `state/uploads/` und erst danach im Eingangsordner.

Die verbundene Desktop-App lädt Dateien über `POST /api/desktop/uploads` hoch (nur Rolle „Desktop“, nicht im Begleitbetrieb): Zweck und Signatur werden geprüft, der Dateiname wird bereinigt (kein Ordner, keine Zeichen und Gerätenamen, die Windows anders öffnet), die Datei landet in `cache/uploads/<Zufallsordner>/` und wird beim Start gelöscht (dann alle Uploads) und danach stündlich, wenn sie älter als 24 Stunden ist; das Logo liegt unter `documents/Logo/`.

Eine verbundene App schickt dem Host-Befehl nie einen Pfad ihres Rechners (`src/lib/host-path-origins.ts`); `server/src/core-host.ts` lässt eine hochgeladene Datei (Pfad im Ordner `cache/uploads/`, entschieden am echten Pfad, auch über Verknüpfungen, andere Schreibweisen und Pfade, die sich nicht auflösen lassen) nur für Argumente mit Herkunft `upload` zu, nie etwa für `stage_restore`.

Das ist eine Prüfung des Ortes, nicht der Herkunft: Eine Datei, die ein Import in den Dokumente-Ordner kopiert hat, ist dort eine gewöhnliche Datei des Datenbestands. Das reicht, weil nur ein Desktop-Token Kern-Aufrufe machen darf und es ohnehin alle Datenrechte hat; das Handy kann nur Belege in den Eingang legen und keinen Host-Befehl aufrufen, gewinnt über diese Prüfung also nichts.

Der Speicher für Uploads ist begrenzt (2 GB zusammen, 507 darüber; der Platz wird vor dem Empfang reserviert, jeder Upload zählt mindestens zwei Blöcke, höchstens 1000 Uploads).

Der Webview nennt auch dem Upload keinen Pfad: Rust öffnet den Dateidialog und trägt abgelegte Dateien aus dem Fensterereignis ein (`picked_files.rs`), jede Datei bekommt ein zufälliges Handle, und `upload_to_server` nimmt nur ein Handle, einmalig, mit Endung passend zum Zweck und über den echten Pfad.

Ein manipulierter Webview kann so keine beliebige Datei des Nutzers verschicken; er kann nur eine hochladen lassen, die der Nutzer gerade gewählt hat.

#### Steuerkanal der Kommandozeile

Der Steuerkanal ist ein eigener Listener auf `127.0.0.1` (nur API, keine Seite), prüft den `Host`-Kopf und verlangt einen Schlüssel, der bei jedem Start neu entsteht. Über ihn laufen `pair`, `devices`, `backups`, `backup`, `restore` und `admin-password`; im Container erreicht ihn nur `docker exec`.

#### Verwaltung im Browser (`/admin`)

Die Verwaltung (`server/src/admin-web/`, Oberfläche `server/web/`) liegt auf dem Port für Geräte und ist nur mit Passwort erreichbar. Das Passwort (12 bis 256 Zeichen) setzt die Einrichtung als ersten Schritt; der Server speichert nur einen scrypt-Hash (N = 2^15, r = 8, p = 3, 16 Byte Salt) in `state/admin-password.json` (Modus 0600, nicht in der Datenbank, nicht im Backup), vergleicht zeitkonstant und hasht nur eines zugleich (höchstens vier warten, sonst 503).

Eine Sitzung hat eine zufällige Kennung von 32 Byte, der Server hält nur deren SHA-256 im Speicher (höchstens 20 Sitzungen; 30 Minuten ohne Anfrage, 12 Stunden insgesamt; ein Neustart meldet alle ab), nimmt nie eine Kennung an, die er nicht ausgegeben hat, bindet jede Sitzung an die Adresse der Anmeldung (von einer anderen Adresse gilt sie nicht, ohne dass sie endet: Eine gestohlene Kennung meldet den Besitzer nicht ab) und gibt bei der Anmeldung und beim Ändern des Passworts eine neue aus (gegen Fixierung).

Das Cookie heißt `__Host-zettel-admin` (`Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`).

Gegen CSRF: `SameSite=Strict`, die Kopfzeile `X-Zettel-Admin-CSRF` bei jeder ändernden Anfrage (bei der Anmeldung der feste Wert `1`, danach das Token der Sitzung, zeitkonstant verglichen), ein vorhandener `Origin` muss zum Host passen, `Sec-Fetch-Site` darf nur `same-origin` oder `none` sein, Rümpfe nur als `application/json` oder `application/zip`.

Fehlversuche zählt ein eigener Begrenzer mit den Werten der Kopplung (zehn je Adresse in 15 Minuten, danach 429), er wird vor dem Hashen befragt, und auch ein richtiges Passwort einer gesperrten Adresse wird abgelehnt; falsche Passwörter beim Ändern und beim Wiederherstellen zählen mit. Eine globale Sperre über alle Adressen gibt es nicht, damit niemand den Besitzer aussperren kann.

Die Seiten tragen eine strenge Content-Security-Policy (`default-src 'none'`; Skript, Stil, Schrift und Verbindung nur von der eigenen Herkunft, Bilder zusätzlich als `data:`; kein Inline-Skript; `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `nosniff` und `Cache-Control: no-store`; die Antworten der API ebenfalls `no-store`.

Kein HSTS: Mit einem selbst signierten Zertifikat sperrte es Nutzer nach einem Zertifikatswechsel aus. Die Oberfläche setzt keinen Text vom Server als Markup (ein Quelltext-Test verbietet `{@html}` und `innerHTML`); der QR-Code kommt als SVG-Text und wird nur als `<img>` mit `data:`-URL gezeigt.

Wer `/admin` und `/api/admin/` erreicht, bestimmt die Adresse des Clients (hinter einem Proxy der letzte Eintrag von `X-Forwarded-For`): Standard sind nur Loopback, private Adressen, Link-Local, `100.64.0.0/10` (Tailscale) und IPv6-ULA, alle anderen bekommen 403 (`ADMIN_NOT_FROM_HERE`); `--admin-from-anywhere` hebt das auf.

Hinter einem Proxy ohne `X-Forwarded-For` ist die Adresse unbekannt und die Verwaltung antwortet 403 (sie lässt nicht jeden als lokal durch); mit `--admin-from-anywhere` gilt dann die Adresse der Verbindung.

Mit dem Userland-Proxy von Docker (Docker Desktop, IPv6-Client an einer IPv4-Bridge) sieht der Server jeden Client mit der Adresse des Gateways der Bridge, etwa `172.17.0.1`, einer privaten Adresse: Die Beschränkung lässt dort jeden durch, der den veröffentlichten Port erreicht, und alle teilen sich eine Grenze für Fehlversuche.

Die Dokumentation sagt, Port 8420 nicht ins Internet zu veröffentlichen, wenn sich das vermeiden lässt, sonst in der Firewall des Hosts oder im Router zu beschränken, an die Adresse des Hosts im Heimnetz zu binden oder ein VPN zu nehmen. Gegen DNS-Rebinding braucht es keine Host-Liste: Die Seite des Angreifers hat eine eigene Herkunft, das Cookie des Servers geht nicht mit, und ihm fehlte das Passwort.

Ein Server ohne Passwort bietet kein Formular zum Setzen an, weil der erste Besucher ihn übernähme: Die Anmeldung antwortet 409, `/admin` zeigt nur den Befehl. Ein Backup herunterladen und einen Kopplungscode erzeugen verlangen nur die Sitzung, kein zweites Mal das Passwort; das Wiederherstellen fragt es noch einmal.

Zurücksetzen geht nur über den Steuerkanal (`zettel-server admin-password`, im Container `docker compose exec`): Es erzeugt ein Passwort mit 100 Bit, zeigt es einmal an, beendet alle Sitzungen und setzt den Begrenzer zurück.

`state/admin-events.json` hält die letzten 200 Aktionen mit Zeit und Adresse (auch die der Kommandozeile), die Zeilen `Verwaltung: …` stehen im Protokoll; nie Passwörter, Sitzungskennungen, CSRF-Token oder Cookies. Kein Geräte-Token ruft eine Route der Verwaltung auf (ein Routentest prüft es); ein Desktop-Token liest über die Kern-Aufrufe weiter den ganzen Datenbestand, wie oben.

**Restrisiken:** ein schwaches Passwort; ein Besitzer, der die Zertifikatswarnung ungeprüft wegklickt (die Anmeldung liefe dann über einen Angreifer; hinter einem Proxy mit echtem Zertifikat entfällt das); Browser-Erweiterungen; ein Proxy im Betrieb mit `--behind-proxy` und `--network host`: Der Server glaubt `X-Forwarded-For` jeder Verbindung zu `127.0.0.1:8420`, und mit Host-Netz erreicht jeder Prozess des Hosts diesen Port.

Er kann damit eine beliebige Adresse behaupten, die Beschränkung der Verwaltung umgehen, Fehlversuche auf erfundene Adressen verteilen und die Bindung einer Sitzung an ihre Adresse umgehen; der Betrieb setzt einen Host voraus, dessen Benutzer und Container du vertraust, auf einem gemeinsam genutzten Host gilt der TLS-Betrieb mit veröffentlichtem Port; der Userland-Proxy von Docker, der alle Clients als Gateway der Bridge zeigt (siehe oben); eine offene Sitzung an einem gemeinsam genutzten Rechner (Backup und Kopplungscode brauchen nur sie); ein Proxy, der `Cookie`, `X-Zettel-Admin-CSRF` oder `X-Zettel-Setup*` protokolliert.

#### Einrichtungslink

Sonst koppelt und sichert man den Server über die Verwaltung im Browser (mit Passwort) oder über die Kommandozeile auf dem Server, und ein Voll-Restore geht nur dort, nie über ein Geräte-Token. Der Einrichtungslink eines neuen Servers ist die Ausnahme: Mit ihm darfst du, solange die Einrichtung offen ist, Kopplungscodes für das erste Gerät erzeugen, ohne an der Maschine des Servers zu sein, und ein Backup einspielen (Voll-Restore, nur solange noch kein Gerät gekoppelt ist).

Bis ein Passwort für die Verwaltung gesetzt ist, nimmt die Einrichtung nur den Tausch des Tokens, `GET /api/setup` und `PUT /api/setup/password` an, alles andere antwortet 409 (`ADMIN_PASSWORD_MISSING`): kein Code, kein Backup, kein „Fertig“ ohne Passwort.

Ein Start, der die Datenbank neu anlegt, lässt den Server für die Einrichtung offen (`state/setup.json`, Zustand `open`), bis „Fertig“ gedrückt oder die erste Desktop-App gekoppelt ist; ein Verzeichnis aus einer früheren Version und der Begleitbetrieb haben keinen Link.

Solange sie offen ist und noch kein Gerät gekoppelt ist, schreibt der Server beim Start eine Zeile `Einrichtung im Browser: https://<Adresse>/setup#token=…` ins Protokoll.

Das Token (32 zufällige Bytes) lebt nur im Speicher, steht im Fragment der Adresse, das der Browser nie sendet (also in keinem Anfrageprotokoll des Servers und eines Proxys), und geht von der Seite im Kopf `X-Zettel-Setup`, zeitkonstant verglichen wie der Schlüssel der Verwaltung; ein Proxy, der Kopfzeilen protokolliert, sähe es bei diesem Aufruf und danach den Sitzungsschlüssel (`X-Zettel-Setup-Session`) bei jedem Aufruf der Einrichtung; wer so einen Proxy betreibt, schaltet das für die Einrichtung ab oder erneuert den Link danach durch einen Neustart.

Die erste Anfrage tauscht es gegen einen Sitzungsschlüssel (`X-Zettel-Setup-Session`; ein zweiter Tausch bekommt 409), Token und Sitzung gelten höchstens 24 Stunden ab dem Start, und ein Neustart gibt einen neuen Link aus, der alte gilt nicht mehr.

Ist irgendein Gerät gekoppelt oder ein Backup über den Link eingespielt (`imported` in `state/setup.json`, vor dem Einspielen geschrieben: scheitert das Schreiben, spielt der Server nichts ein; hat das Einspielen nichts ersetzt, geht es zurück), gibt ein Start keinen Link mehr aus (die laufende Sitzung gilt bis zu ihrem Ende; das Protokoll nennt dann `zettel-server pair`), denn Protokoll und Journal können mehr Menschen lesen als der Besitzer (systemd-Gruppen `adm` und `systemd-journal`, Container-Oberflächen von NAS-Systemen); das ist bewusst so entschieden (Stand: 2026-12-07).

Eine gekoppelte Desktop-App schließt die Seite sofort, auch wenn `state/setup.json` nicht beschrieben werden konnte (der Start holt das nach), und ein Voll-Restore über die Verwaltung (`zettel-server restore`) schließt die Einrichtung ebenfalls. Falsche Tokens zählen als Fehlversuche (zehn je Adresse in 15 Minuten, danach 429), ein richtiges nie; abgelaufene und schon verwendete zählen nicht.

Falsche Sitzungsschlüssel zählen nicht (256 Bit werden nicht erraten, und ein veralteter Tab soll das Koppeln eines Handys von derselben Adresse nicht sperren). Seite (`/setup`) und `/api/setup/…` liegen nur auf dem Port für Geräte (TLS oder hinter dem Proxy), nie auf dem Steuerkanal, mit den Kopfzeilen der Weboberfläche (siehe [Verwaltung im Browser](#verwaltung-im-browser-admin): CSP ohne Inline-Skript, nichts im Rahmen).

Der Link darf das Passwort der Verwaltung setzen, Name und Adresse setzen, Kopplungscodes für Handy und Desktop-App erzeugen und die Einrichtung abschließen; ein Backup einspielen darf er ebenfalls, aber nur, solange kein Gerät gekoppelt ist.

Ist ein Gerät gekoppelt, sperrt das Adresse und Import, die Codes bleiben; nach „Fertig“ und nach der ersten gekoppelten Desktop-App antwortet der Server unter `/setup` und `/api/setup/…` mit 404, auf jede Methode. Wer den Link hat, hat den Server: Er steht nur im Protokoll, und wer das liest (`docker logs`), verwaltet den Server ohnehin.

#### Backup über den Einrichtungslink

`POST /api/setup/backup` nimmt die Datei als Rumpf, `POST /api/setup/restore` spielt sie ein. Beide verlangen die Sitzung der Einrichtung und, dass noch kein Gerät gekoppelt ist (sonst 409 `SETUP_LOCKED`), und es gibt sie nur bei offener Einrichtung (sonst 404). Der Upload ist die größte Anfrage, die der Server annimmt, und die einzige dieser Größe ohne Geräte-Token.

Was sich aus den Kopfzeilen entscheiden lässt, beantwortet der Server, bevor er ein Byte des Rumpfes liest, und schließt die Verbindung: `Content-Length` fehlt (411), mehr als 8 GiB (413), weniger freier Platz als das Doppelte der Größe plus 1 GiB (507; das Einspielen packt das Backup aus), ein Upload läuft schon (409).

Die Datei wächst als `import-<Zeit>.zip.part` im Backup-Ordner und bekommt ihren Namen erst, wenn der ganze Rumpf da ist; ein Abbruch und eine Datei, die nicht mit einer ZIP-Signatur oder `ZETTEL-ENC-1` beginnt (415, mit den ersten Bytes: der Rest wird weder geschrieben noch gelesen, die Verbindung endet mit der Antwort), lassen keine Teildatei zurück.

Ein vollständiger Upload wartet als `import-…zip.upload`: Er ist kein Backup des Ordners (die Liste zeigt ihn nicht, ein Gerät kann ihn weder lesen noch als Quelle eines Teil-Restores nennen), und den Namen `….zip` bekommt er erst, wenn das Einspielen beginnt. Ein Start löscht `.part` und `.upload` (nur `import-…`, nie im Begleitbetrieb, wo der Ordner der Desktop-App gehört).

Die Sperre (ein gekoppeltes Gerät) prüft der Server vor dem Lesen des Rumpfes, nach dem Empfang vor dem Umbenennen und beim Beginn des Einspielens unter dem Besetzt-Zustand noch einmal, als Absicherung gegen ein Gerät, das dazwischen gekoppelt wurde: Dann löscht er die Datei.

Solange ein Upload oder Einspielen läuft, erzeugt er keinen Kopplungscode und koppelt er kein Gerät (409 `IMPORT_BUSY` für `/api/v1/pair` aller Rollen, ohne den Code zu verbrauchen, und für die Codes selbst, auch in der Verwaltung); ein Import ist nur ohne gekoppeltes Gerät erlaubt, und eine Kopplung in diesem Fenster bräche die Regel.

Das Einspielen nimmt nur den Namen, unter dem der Server die Datei eben abgelegt hat und den er sich merkt: `BackupService` nähme sonst jede Datei des Backup-Ordners und jeden absoluten Pfad, der Link läse damit mehr als sein eigenes Backup. Lehnt der Server das Backup ab oder scheitert das Einspielen (auch bei falschem Passwort, 422), löscht er die Datei, damit kein Rest von bis zu 8 GiB liegen bleibt.

Anders als das Einspielen über die Verwaltung schließt es die laufende Einrichtung nicht: Die Geräte stehen nicht im Backup (`state/` gehört nicht dazu), der Server hat danach noch keines, und die Codes der Seite sind der Weg, das erste ohne Terminal zu koppeln.

Das ist eine Ausweitung: Der Link kann den Datenbestand ersetzen, was bisher nur die Verwaltung konnte, und das mehrmals, bis ein Gerät gekoppelt ist (der Stand davor liegt jedes Mal als `pre-restore-…zip` bereit).

Begrenzt wird sie dadurch, dass es den Link nur gibt, bis ein Gerät gekoppelt ist und bis ein Neustart nach dem Einspielen: Danach druckt der Server keinen mehr (`imported`), und wer das Protokoll liest, kommt nicht mehr hinein. Ein Backup über ein langsames Netz braucht länger als die 300 Sekunden, die Node für eine ganze Anfrage lässt.

Nodes `requestTimeout` gilt aber für den ganzen Server und lässt sich nicht je Route setzen; er ist darum aus, und `http.ts` wendet die 300 Sekunden auf jede Anfrage an: Sie läuft ab dem Eingang, endet mit der Anfrage (nicht mit der Antwort, sonst hielte ein abgewiesener Rumpf, der weitertröpfelt, die Verbindung offen) und fällt nur für einen angenommenen Upload weg, also nach Route, Methode, Sitzung und den Ablehnungen aus den Kopfzeilen, nicht schon nach dem Pfad.

Eine Antwort, bevor der Rumpf ganz da ist, schließt außerdem die Verbindung (`connection: close`). Der Upload hat keine Gesamtzeit, aber eine Leerlaufzeit: 60 Sekunden ohne ein Byte, und der Server trennt, löscht die `.part`-Datei und gibt den Upload frei. Nur wer die Sitzung der Einrichtung hat, kommt zu dieser Route; die Kopfzeilen müssen weiter nach 60 Sekunden da sein (`headersTimeout`).

Ein Client mit `Expect: 100-continue` (curl bei großen Dateien) bekommt die 100 erst, wenn der Upload angenommen ist (`checkContinue`): Eine Ablehnung aus den Kopfzeilen erreicht ihn als Status, bevor er ein Byte sendet. `GET /api/setup` nennt der Seite den freien Platz und den größten Upload, der passt, damit sie vor dem Upload prüft; maßgeblich bleibt die Prüfung des Servers.

Dieselbe Mechanik (`BackupUpload`, dieselben Grenzen) hat der Upload der Verwaltung, `POST /api/admin/backups/upload`; er ist an die Sitzung gebunden und hat keine Sperre durch gekoppelte Geräte, wie der Befehl `restore`, und `POST /api/admin/restore` verlangt zusätzlich das Passwort der Verwaltung (der Name muss in der Liste der Backups stehen).

Das Herunterladen eines Backups (`GET /api/admin/backups/<Name>/download`) liefert nur Namen aus dieser Liste, mit `Content-Disposition: attachment` und `Cache-Control: no-store`.

#### Zertifikat im Browser (Restrisiko der Einrichtung)

Mit eigenem Zertifikat warnt der Browser vor der Seite. Verglichen wird vor dem Bestätigen mit dem Fingerabdruck aus dem Protokoll des Servers; der auf der Seite ist nur eine spätere Kontrolle, denn eine vorgetäuschte Seite zeigt einen beliebigen. Stimmen sie nicht überein: abbrechen, den Server neu starten und unbekannte Geräte mit `zettel-server devices` sperren.

Wer die Warnung ungeprüft wegklickt, kann im selben Netz an einen Angreifer geraten, der die Seite vortäuscht, das Token mitliest und damit die Einrichtung übernimmt (Codes für sein Gerät, die Adresse, das Backup). Auch das Passwort der Verwaltung, das du im ersten Schritt eintippst, ginge dann an ihn.

Die Seite kann das nicht verhindern, nur der Vergleich des Fingerabdrucks; wer den Server im Internet einrichtet, tut das hinter einem Proxy mit echtem Zertifikat, dort warnt nichts und das Risiko entfällt.

#### Backup und Restore

Ein Voll-Restore ersetzt den ganzen Datenbestand und ist deshalb nur über die Verwaltung möglich (im Browser mit Passwort, Sitzung und erneuter Eingabe des Passworts, auf der Kommandozeile mit dem Schlüssel des Steuerkanals auf `127.0.0.1`), nie über ein Geräte-Token (die Ausnahme ist der Einrichtungslink eines neuen Servers, siehe [Einrichtungslink](#einrichtungslink)): `stageRestore` nimmt der Server von Geräten, auch der Desktop-Rolle, nur mit der Auswahl „nur Kunden“ an, als schlichtes Objekt mit genau den drei Schaltern; jede andere Form lehnt er ab, weil `zettel-host` auch Formen als Voll-Restore liest, die die Prüfung anders sähe (eine Liste aus drei Wahrheitswerten).

Einen beim Start vorgefundenen Voll-Restore spielt der Server nur ein, wenn die Verwaltung ihn beauftragt und den Stand davor gesichert hat (`state/restore-request.json` mit vorhandener Sicherung); jeden anderen verwirft er, ebenso einen, der sich beim Start nicht einspielen lässt.

Ein Geräte-Token kann im Backup-Ordner (`documents/Backups`) nur neue Backups anlegen, keines ersetzen, verschieben oder löschen (`keptOutOfBackups` in `server/src/core-host.ts`: kein Pfad eines Geräts dorthin außer dem Ziel eines neuen Backups unter freiem Namen und dem Backup, das ein Teil-Restore liest; die Prüfung folgt Links und Schreibweisen und zählt, was sie nicht auflösen kann, als im Ordner).

Neue Backups darf ein Gerät beliebig viele anlegen, Grenze ist der Plattenplatz, auch unter einem freien Namen wie `auto-…`, den sonst das automatische Backup trägt; eine Wochentags-Datei, die es so anlegt, ersetzt das nächste automatische Backup. Das automatische Backup, das die Wochentags-Dateien überschreibt, läuft nur nach dem Zeitplan des Servers, nie auf Anfrage eines Geräts.

Die Kommandozeile liest die genannte Datei mit den Rechten des Server-Benutzers; der Schlüssel des Steuerkanals ist der Schutz. Die Verwaltung im Browser nimmt nur den Namen eines Backups der Liste oder einer eben hochgeladenen Datei, keinen Pfad.

Während des ganzen Restores, ab der Prüfung des Backups, weist der Server Anfragen mit 503 ab, statt sie aus der halb ersetzten Datei zu bedienen oder ein Gerät die Vorbereitung ändern zu lassen; vor dem Ersetzen sichert er den Stand als `pre-restore-…zip`.

Backups, die der Server anlegt, sind unverschlüsselt (Ordner nur für den Server-Benutzer, wie die Datenbank selbst) und enthalten die Datenbank und Dateien unter `documents/`, keine Datei von anderswo, auch wenn eine Zeile auf sie zeigt, also nichts aus `state/` mit Tokens und Schlüsseln.

Ein mit `restore --file <Pfad>` eingespieltes Backup legt er unverändert als `import-…zip` dazu: Ein verschlüsseltes bleibt verschlüsselt, und das Backup einer Desktop-App kann auch deren Dateien von außerhalb ihres Dokumente-Ordners enthalten. Beim Einspielen legt er jede Datei des Backups unter `documents/` ab.

#### Dateirechte

Ordner, die der Server anlegt, gehören nur seinem Benutzer (`0700`); `state/` mit Tokens und Schlüsseln macht er bei jedem Start wieder privat.

#### Selbst-Update (optional, Compose-Profil `selbst-update`)

Aus, bis du `COMPOSE_PROFILES=selbst-update` setzt. Dann läuft neben dem Server ein zweiter Container aus demselben Image mit dem Unterbefehl `update-agent`, als Root und **mit dem Docker-Socket des Hosts**: das ist Root auf dem Host. Der Server bekommt den Socket nie (ein Test hält fest, dass er nur im Dienst `selbst-update` steht), weil ein Dienst im Netz kein Root auf dem Host haben soll. Gegen einen kompromittierten Server und gegen einen Updater, der Falsches liest, gilt:

- **Der Updater hat kein Netzwerk** (`network_mode: none`), keinen veröffentlichten Port und kein `HEALTHCHECK`. Mit dem Server redet er nur über zwei Volumes mit je genau einem Schreiber: `zettel-update-auftrag` (der Server schreibt, der Updater mountet es `:ro`) und `zettel-update-stand` (der Updater schreibt, der Server mountet es `:ro`).
- **Der Inhalt des Auftrags-Volumes gilt als feindlich.** Ein `:ro`-Mount allein schützt nicht, ein Symlink darin löst sich im Dateisystem des Lesers auf. Der Updater liest deshalb nur feste Dateinamen in der Wurzel, öffnet sie mit `O_RDONLY|O_NOFOLLOW|O_NONBLOCK`, nimmt nur gewöhnliche Dateien bis 64 KB (geprüft am geöffneten Deskriptor, ein FIFO hält ihn nicht auf) und übernimmt Werte nur nach strenger Form (Version nach semver, Digest `sha256:` und 64 Hex-Zeichen, Kennung 32 Hex-Zeichen). Er schreibt nur `journal.json`, `agent.json` und zwei Zeilen der `.env` (`ZETTEL_VERSION`, `ZETTEL_DIGEST`, atomar, Besitzer und Rechte der Datei bleiben, auch wenn der Updater als Root läuft) und ruft Docker nur über `execFile` mit Argumentliste auf, nie über eine Shell.
- **Welche Version er installiert, bestimmt der Feed, nicht der Auftrag.** Er prüft `server.json` mit der minisign-Signatur gegen den öffentlichen Schlüssel, der beim Bau in sein Image kompiliert wurde (der des Auto-Updaters der Desktop-App; der Server nennt ihm keinen Schlüssel), für genau diese Datei und diese Version. Das Image muss aus dem festen Repository `ghcr.io/jonax1337/zettel-server` kommen (die Angabe im Feed wird nur verglichen, nie benutzt), der Digest zieht, und nach dem Ziehen muss das Label `org.opencontainers.image.version` des Images die Version des Feeds nennen. Die Signatur schützt nicht vor einem alten, gültig signierten Feed; deshalb muss die Version über der laufenden liegen, `minSelfUpdateFrom` und die Form der Compose-Datei (`x-zettel-compose`) müssen passen. Ein Angreifer mit dem Server kann so höchstens verlangen, dass eine echte, neuere Version installiert wird. Das ist nicht nichts: Jede neuere, gültig signierte Version gilt, auch eine Beta (wenn es sie signiert gibt). Er kann einen `failed`-Lauf bestätigen lassen, wenn er den Auftrag mit der Kennung dieses Laufs schreibt, und drei Läufe in 24 Stunden anstoßen; mehr nicht. Eine ältere oder fremde Version, ein anderes Repository, ein anderer Schlüssel und Eingriffe in die Compose-Datei gehören nicht dazu. Ein verlangtes, aber unerwünschtes Update lässt sich nur von Hand zurücknehmen (Backup).
- **Wer das Update auslöst:** die Verwaltung (Sitzung, CSRF, **Passwort erneut**, wie beim Restore) oder die Kommandozeile im Container. Es läuft ein Lauf zugleich, höchstens drei in 24 Stunden; nach einem fehlgeschlagenen Lauf startet kein neuer, bis der Administrator genau diesen bestätigt.
- **Der neue Server ist bis zur Bestätigung gesperrt** (Geräte bekommen 503 `UPDATING`), bis der Updater `done` schreibt, damit ein Zurückrollen keine Rechnung eines Geräts verwirft, deren PDF bliebe. Gibt der Updater auf (`failed`), bleibt sie gesperrt, solange die neue Version läuft.
- **Der Updater lässt nichts still weg.** Er kennt nur `compose.yml` und `.env`; liegt im Projektordner eine Override-Datei oder setzt die `.env` `COMPOSE_FILE`, lehnt er das Update ab, statt einen Container ohne deren Einstellungen zu bauen (etwa ohne eine Einschränkung, die du dort gesetzt hast). Texte von Docker und Registries kürzt und bereinigt er, bevor er sie ins Journal oder Log schreibt.
- **Restrisiko:** Wer die Compose-Datei, die `.env` oder den Socket schreiben kann, hat den Host ohnehin. Wer das Image in GHCR mit einem gültig signierten Feed austauschen kann, hat Code im Server. Der Docker-Client und Compose im Image sind fest mit SHA-256 eingebunden.

#### Release

Das Container-Image geht erst mit dem veröffentlichten Release nach GHCR (`server-image.yml`), nicht mit dem Draft.

### Weitere Festlegungen

- **Keine eingebetteten Credentials.** Backup-Passwörter werden nicht gespeichert.
- **Migration-Inhalte sind nach Shipping unveränderlich** (siehe [CLAUDE.md](https://github.com/jonax1337/zettel/blob/main/CLAUDE.md#migrationen-vier-sync-punkte)) — verhindert stille Schema-Manipulation.
- **Fenster-Berechtigungen auf das Hauptfenster beschränkt.** Die Berechtigungsdatei der App gilt nur für das Fenster `main` (`capabilities/default.json:windows` ist `["main"]`); kein Pop-up-Webview kann frei navigieren.

## Siehe auch

- [Datenschutz](/Zettel/recht/datenschutz/)
- [Compliance und rechtliche Hinweise](/Zettel/recht/compliance/)
- [Zettel Server: Überblick](/Zettel/server/ueberblick/)
- [Backup](/Zettel/daten/backup/)
- [Architektur-Übersicht für Entwickler](https://github.com/jonax1337/zettel/blob/main/docs/architecture.md) (`docs/architecture.md` im Repository)

Hintergrund und Planung: [docs/server-und-mobile.md](https://github.com/jonax1337/zettel/blob/main/docs/server-und-mobile.md)
