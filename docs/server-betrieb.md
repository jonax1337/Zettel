# Zettel Server betreiben

Der Zettel Server hält den Datenbestand von Zettel auf einem Rechner, den du selbst betreibst: einem PC, einem NAS, einem kleinen Server zu Hause oder einem gemieteten Server. Mit ihm spricht die Handy-App. Später kann auch die Desktop-App seine Daten nutzen, statt eigene zu führen. Es gibt keinen Dienst des Herstellers: Wer keinen Server betreibt, hat keinen, und die Desktop-App läuft wie bisher allein.

Stand dieser Fassung (Release 0.30):

- Der Server hat einen Mandanten, keine Sandbox.
- Er kann PDFs und E-Rechnungs-XML erzeugen und E-Rechnungen prüfen (der Python-Sidecar, der KoSIT-Validator und eine Java-Laufzeit liegen im Archiv und im Image) und ein Jahresarchiv packen, aber nichts im Server stößt das von sich aus an: Es geschieht erst, wenn die Desktop-App als Client verbunden ist (Phase 5 in [`server-und-mobile.md`](./server-und-mobile.md)). Backups macht er selbst (unten).
- Die Handy-App (Android als APK am Release, iOS über Apple) liest Übersicht, Kunden, Rechnungen, Projekte und Zeiten, erfasst Zeiten und lädt Belege hoch; was sie ohne Verbindung erfasst, sendet sie beim nächsten Kontakt.
- Der **Begleitbetrieb** auf den Dateien einer vorhandenen Desktop-App ist eine **Vorschau** (unten).

## Einrichten

Unter Windows richtet die Desktop-App den Server auf diesem PC selbst ein: Einstellungen → Zettel Server → **Diesen PC zum Server machen** (oder in der Befehlspalette „Server einrichten“). Das geht mit dem Installer der App (`…-setup.exe`), der den Server mitbringt, siehe Herunterladen. Auf macOS und Linux richtet Zettel den Server noch nicht ein; dort und für einen Server ohne Desktop-App gelten Herunterladen, Starten und Autostart weiter unten.

Der Assistent hat sechs Schritte:

1. **Datenordner.** Hier liegen Datenbank, Belege und Backups des Servers. Der Ordner muss auf einer lokalen festen Platte liegen, nicht in OneDrive und nicht in den Ordnern von Zettel; er ist leer oder der vorhandene Datenordner eines Zettel Servers. Der Vorschlag ist ein Ordner unter `%LOCALAPPDATA%`.
2. **Adresse.** Unter dieser Adresse erreichen Handys den PC. Der Assistent bietet die Adressen der Netzwerkadapter an und wählt die des Heimnetzes vor; virtuelle Adapter (Hyper-V, WSL, VirtualBox, VMware) sind markiert, weil ein Handy sie nicht erreicht. Alternativ gibst du einen Namen ein, den dein Router vergibt; Zettel prüft ihn nicht. Der Port ist 8420, solange du nichts anderes brauchst.
3. **Firewall und Autostart.** Ein Klick auf „Einrichten“ legt die geplante Aufgabe „Zettel Server“ und die Firewall-Regel an. Dafür fragt Windows **einmal** nach der Benutzerkontensteuerung; es ist der einzige erhöhte Schritt. Die Regel gilt nur für private Netzwerke und ist an die `zettel-server.exe` gebunden. Antwortet der Server danach nicht gleich, zeigt der Assistent „Erneut prüfen“.
4. **Daten.** „Daten dieses PCs übernehmen“ legt zuerst ein Backup im Backup-Ordner der App an (das ist die Sicherung und bleibt liegen) und spielt genau diese Datei in den Server ein; „Leer anfangen“ lässt den Server leer. In der Sandbox und in der Betriebsart „Verbunden“ gibt es nur „Leer anfangen“, ebenso wenn Zettel nicht feststellen kann, ob die Sandbox aktiv ist. Hat der Server schon Daten (ein Gerät ist gekoppelt oder der Ordner enthielt Daten eines Servers), warnt der Assistent, dass die Übernahme sie ersetzt; der Server sichert seinen bisherigen Stand vorher. Die Daten auf diesem PC bleiben in beiden Fällen unverändert liegen.
5. **Koppeln.** Die App koppelt sich selbst über `https://127.0.0.1:<Port>`; deshalb bleibt die Kopplung, wenn sich die Adresse des PCs im WLAN ändert. Eine Kopplung, die schon eingetragen ist (etwa von einem früheren, entfernten Server), prüft der Assistent dabei: Kennt der Server sie nicht mehr, ersetzt er sie. Ein Handy koppelst du hier mit einem Einmal-Code und einem QR-Code (gilt zehn Minuten, einmal); der Schritt ist für Handys optional, weitere Codes stellst du später unter Einstellungen → Zettel Server aus. Stuft Windows dein Netzwerk als „Öffentlich“ ein, zeigt der Assistent einen Hinweis, denn die Regel gilt dann nicht und ein Handy erreicht den Server nicht; „Netzwerkeinstellungen öffnen“ führt zu den Windows-Einstellungen, wo du das Profil auf „Privat“ stellst. Zettel ändert die Einstufung nicht.
6. **Verbunden.** Am Ende bietet der Assistent an, auf die Betriebsart „Verbunden“ zu wechseln (Neustart der App); „Lokal bleiben“ lässt die App bei ihren Daten.

Schließt du den Assistenten oder die App mittendrin, setzt er beim nächsten Öffnen dort fort, wo Aufgabe, Ordner und Server stehen; es gibt keinen eigenen Zwischenstand. Ist der Server eingerichtet, sind Datenordner und Port gesperrt (nur die Adresse lässt sich noch wählen); beides ändert sich nur, wenn du ihn entfernst und neu einrichtest. Läuft eine Übernahme noch, wartet der Assistent auf sie, statt eine zweite zu starten.

Danach zeigt Einstellungen → Zettel Server den Abschnitt **Server auf diesem PC**: ob er läuft, die Aufgabe (beim Start des PCs oder bei deiner Anmeldung), die Firewall-Regel, das Netzwerkprofil und die Adresse. Hat kein Netzwerkadapter dieses PCs die gespeicherte Adresse mehr (etwa weil der Router eine andere vergeben hat), steht dort ein Hinweis; „Adresse ändern“ setzt eine neue, bereits gekoppelte Handys behalten die alte und werden neu gekoppelt. „Entfernen“ beendet den Server und nimmt Aufgabe und Firewall-Regel weg (Windows fragt einmal nach); der Datenordner und die Kopplung dieser App bleiben. Arbeitet die App mit diesem Server (gekoppelt und verbunden, jetzt oder ab dem nächsten Start), geht das erst, nachdem du auf „Lokal“ umgestellt und Zettel neu gestartet hast.

## Herunterladen

**Windows:** Der Installer der Desktop-App (die `…-setup.exe`, nicht die `.msi`) bringt den Server mit (`server\zettel-server.exe` im Installationsordner der App, standardmäßig `%LOCALAPPDATA%\Zettel`, dazu Sidecar, Validator und JRE des Installers); es gibt dafür keine Auswahl. Er läuft erst, wenn du ihn unter Einstellungen → Zettel Server einrichtest, und jedes Update der App ersetzt ihn mit: Der Installer hält den eingerichteten Server an, tauscht die Dateien und startet ihn wieder. Beim Deinstallieren der App entfernt Windows (nach einer Benutzerkontensteuerung-Frage) Aufgabe und Firewall-Regel; dein Datenordner bleibt. Installierst du dieselbe oder eine andere Version von Hand über die vorhandene, bleibt der Server eingerichtet. Läuft der Server aus dem Installer als Aufgabe, steht sein Protokoll in `<Datenordner>\state\server.log` (kein Konsolenfenster; ab 1 MiB beginnt eine neue Datei, die volle heißt `server.log.1`; die Datei enthält den Einrichtungslink, `state/` gehört nur dir). Das Archiv unten brauchst du unter Windows nur, wenn der Server ohne die Desktop-App laufen soll oder wenn du ihn auf der Kommandozeile bedienen willst: Die `zettel-server.exe` des Installers ist ein Windows-Programm ohne Konsole, damit beim Start aus der Aufgabenplanung kein Fenster aufgeht. In einem Terminal gibt sie deshalb nichts aus (auch `pair`, `devices` und `admin` nicht), es sei denn, die Ausgabe wird umgeleitet, etwa `zettel-server.exe pair --data <Ordner> | more`. Die Exe im Archiv ist eine Konsolenanwendung. Fehler beim Start und Abstürze stehen in der Protokolldatei.

Jedes Release auf GitHub hat neben den Installern der Desktop-App den Server in derselben Version:

| System | Datei |
|---|---|
| Windows (x86-64) | `zettel-server-<version>-windows-x86_64.zip` |
| macOS (Apple Silicon) | `zettel-server-<version>-macos-arm64.tar.gz` |
| Linux (x86-64) | `zettel-server-<version>-linux-x86_64.tar.gz` |
| Container (Linux x86-64) | `ghcr.io/jonax1337/zettel-server:<version>` (auch als `zettel-server-<version>-image-linux-x86_64.tar.gz` im Release, für `docker load`), dazu `zettel-server-<version>-docker-compose.yml` ([Container](#container)) |

Das Archiv enthält:

- `zettel-server`: Node.js mit dem Server als eine Datei; ein installiertes Node braucht es nicht.
- `zettel-host`: Datenbank-Migrationen, Dateien, Zertifikat, die Befehle, die der Python-Sidecar ausführt (PDF und E-Rechnung erzeugen, PDFs auslesen, Kontoauszüge lesen), die Prüfung von E-Rechnungen und das Jahresarchiv. Es muss neben `zettel-server` liegen.
- `sidecar/`: der Python-Sidecar als fertiger Ordner (WeasyPrint, `factur-x`). `zettel-host` sucht ihn neben sich; `--resources <Ordner>` (dann `<Ordner>/sidecar/`) oder die Umgebungsvariable `ZETTEL_SIDECAR` (Pfad der Sidecar-Programmdatei) nennen einen anderen Ort. Der Ordner muss neben `zettel-host` bleiben, wenn du das Archiv verschiebst.
- `kosit-validator/` und `jre/`: der KoSIT-Validator mit den XRechnung-Prüfregeln und die Java-Laufzeit, die ihn startet (ein Java auf dem System braucht es nicht; ohne `jre/` nähme `zettel-host` ein `java` aus dem `PATH`). `zettel-host` sucht beide neben sich oder unter `--resources`. Eine Prüfung braucht einige Sekunden, in denen `zettel-host` keine anderen Host-Befehle beantwortet. Die Prüfung und das Jahresarchiv laufen als lesende Aufrufe und halten die Schreibsperre der Datenbank nicht: Im Begleitbetrieb bekommen Desktop-App und CLI in dieser Zeit kein „database is locked“. Der Server selbst führt in der Zeit trotzdem keinen anderen Kern-Aufruf aus (eine Verbindung, ein Aufruf nach dem anderen).
- `LIESMICH.txt` und die Lizenzen (`LICENSE`, `THIRD_PARTY_LICENSES.md`).

WeasyPrint im Sidecar lädt beim Erzeugen eines PDFs Pango, Cairo und gdk-pixbuf des Systems. Unter Windows liegen sie im Ordner `sidecar/`. Unter Linux brauchst du `libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 libcairo2 libgdk-pixbuf-2.0-0` und eine Schrift (`fonts-liberation`), unter macOS `brew install pango cairo gdk-pixbuf`; der Sidecar sucht sie dort in `/opt/homebrew/lib`, `/usr/local/lib` und `/usr/lib` (hat deine Umgebung `DYLD_FALLBACK_LIBRARY_PATH` schon Einträge, bleiben sie vorn und die fehlenden dieser Ordner kommen dahinter). Das Image bringt alles mit. Ein PDF braucht je nach Rechner einige Sekunden, in denen der Server nicht schreibt (die Schreibsperre bleibt für die Dauer des Aufrufs gehalten, siehe Plan 5.1).

Server und Desktop-App müssen aus demselben Release stammen, sobald sie dieselbe Datenbank sehen (Begleitbetrieb). Der Server lehnt ein anderes Schema beim Start ab.

**Prüfsumme:** Die SHA-256-Prüfsumme jeder Datei zeigt GitHub auf der Release-Seite neben dem Download. Vergleiche sie, bevor du die Datei entsperrst: unter Windows `Get-FileHash <Datei>`, unter macOS `shasum -a 256 <Datei>`, unter Linux `sha256sum <Datei>`.

**Signatur:**

- **Windows:** Die Dateien sind noch nicht mit einem eigenen Zertifikat signiert, Windows warnt beim ersten Start einer heruntergeladenen Datei. Nach dem Entpacken in PowerShell: `Get-ChildItem .\zettel-server-* -Recurse | Unblock-File`.
- **macOS:** Die Dateien sind ad hoc signiert, nicht notarisiert. Nach dem Entpacken: `xattr -dr com.apple.quarantine zettel-server-<version>-macos-arm64`.

## Starten

```
zettel-server serve --data <Datenverzeichnis>
```

Beim ersten Start legt der Server das Datenverzeichnis an, migriert die Datenbank und erzeugt (außer mit `--behind-proxy`) ein eigenes TLS-Zertifikat. Er hört auf allen IPv4-Adressen auf Port **8420** (HTTPS) und schreibt sein Protokoll auf die Standardausgabe. Jede Anfrage steht dort mit Methode, Pfad, Status und Dauer, nie mit Parametern, Inhalt oder Token. Eine verbundene Desktop-App fragt nach Änderungen anderer Geräte, etwa alle 25 Sekunden, solange sich nichts ändert, und bis zu einmal je Sekunde, solange sich laufend etwas ändert; das ist je eine Zeile `GET /api/core/events`.

| Option | Bedeutung |
|---|---|
| `--port <Port>` | Port für Geräte, Vorgabe 8420 |
| `--listen <Adresse>` | nur auf dieser Adresse hören, Vorgabe `0.0.0.0` (alle IPv4-Adressen) |
| `--public-url https://<Adresse>:<Port>` | die Adresse, die Geräte benutzen; sonst rät der Server sie (siehe Heimnetz) |
| `--behind-proxy` | HTTP nur auf `127.0.0.1` für einen Reverse Proxy, verlangt `--public-url`, schließt `--listen` aus |
| `--admin-port <Port>` | Port der Verwaltung auf `127.0.0.1`, Vorgabe 8421 |
| `--zettel-host <Pfad>` | `zettel-host` an anderer Stelle |
| `--db <Datei> --documents <Ordner>` | Begleitbetrieb (Vorschau), siehe unten |

Beenden mit Strg+C, `SIGTERM` oder von einer zweiten Konsole aus:

```
zettel-server stop --data <Datenverzeichnis>
```

Der Befehl fragt die Verwaltung des laufenden Servers. Der beendet sich wie bei `SIGTERM` und nimmt `zettel-host` mit; der Befehl wartet, bis dessen Prozess weg ist (höchstens 60 Sekunden; läuft er dann noch, endet der Befehl mit Exitcode 1 und einem Hinweis), und endet sonst mit Exitcode 0. Wer danach Dateien des Servers ersetzt, findet sie also nicht mehr in Benutzung. Läuft auf dem Verzeichnis kein Server, ist das ein Fehler. Im Container (`docker exec <Container> zettel-server stop --data /data`) startet `restart: unless-stopped` den Container nach dem Beenden wieder; zum dauerhaften Anhalten `docker stop` oder `docker compose stop` benutzen. Statt `--data` nennt `--setup-file <server-setup.json>` das Datenverzeichnis über die Datei, die der Assistent der Desktop-App unter Windows anlegt: `{ "version": 1, "dataDir": "<Datenverzeichnis>", "port": 8420 }` (`port` ist der `--port` des Servers; ein relativer `dataDir` zählt vom Ordner der Datei). Gibt es die Datei nicht, tut der Befehl nichts und sagt das.

### Datenverzeichnis

```
<daten>/zettel.db                 Datenbank (SQLite)
<daten>/documents/                Belege: Eingang/, Rechnungen/, Eingangsrechnungen/, …
<daten>/state/devices.json        gekoppelte Geräte (Tokens nur als Hash)
<daten>/state/admin.json          Schlüssel der Verwaltung, bei jedem Start neu
<daten>/state/setup.json          Name, Adresse und Zustand der Einrichtung (offen oder fertig)
<daten>/state/tls/                Zertifikat und privater Schlüssel des Servers
<daten>/state/uploads/            Belege während des Hochladens
<daten>/cache/pdf-preview/         PDF-Vorschau einer verbundenen Desktop-App
<daten>/cache/uploads/             Dateien, die eine verbundene Desktop-App hochlädt (nach 24 Stunden gelöscht)
<daten>/documents/Logo/            das hochgeladene Firmenlogo
```

- **Rechte:** Neue Ordner gehören nur dem Benutzer des Servers (Linux und macOS Modus `0700`, Windows nur dieser Benutzer und SYSTEM). `state/` macht der Server bei jedem Start wieder privat. Ein älterer Datenordner, der noch die Rechte des übergeordneten Ordners erbt, wird beim ersten Start unter Windows auf den Benutzer des Servers, das System und die Administratoren beschränkt: Nach dem Update kommt nur noch dieses Konto, das System und die Administratoren an den Datenordner, jedes andere Konto verliert den Zugriff. Gelingt das nicht, steht eine Warnung im Protokoll (der Server startet trotzdem), ebenso für Dateien darin, die einem anderen Konto gehören, und für Verknüpfungen darin (der Server folgt ihnen nicht, ihre Ziele behalten ihre Rechte). Ein Datenordner, der selbst eine Verknüpfung ist, behält seine Rechte: Der Server schreibt unter Windows eine Warnung ins Protokoll und startet, ohne sie zu ändern (die Einrichtung in der App lehnt Verknüpfungen ab). Gib besser den Ordner an, auf den sie zeigt.
- **Benutzer:** Den Server unter einem eigenen Benutzer laufen lassen, nicht als Administrator oder root.
- **Name und Adresse:** Der Server schreibt `state/setup.json`, wenn ein Start die Datenbank neu anlegt (vorher weder `zettel.db` noch `state/devices.json`), mit dem Rechnernamen als Namen (er steht in `GET /api/v1/meta`), ohne Adresse und mit dem Zustand `open`. Ein Verzeichnis ohne die Datei, jeder Server bis 0.30, gilt als eingerichtet. Die gespeicherte Adresse steht in neuen Kopplungslinks, `--public-url` geht vor. Ein gekoppeltes Gerät schließt die Adresse und das Einspielen eines Backups für die [Einrichtung im Browser](#einrichtung-im-browser) aus, die erste gekoppelte Desktop-App beendet die Einrichtung. Die Verwaltung ändert Name und Adresse jederzeit (`PUT /api/setup`).
- **Tokens:** Geräte-Tokens liegen nicht in der Datenbank. Sie geraten so weder in Backups noch in Exporte.
- **Ort:** Unter Windows braucht das Datenverzeichnis einen Laufwerksbuchstaben; ein verbundenes Netzlaufwerk geht, ein Pfad wie `\\nas\freigabe` nicht. Dateipfade außerhalb von `documents/` und `cache/` nimmt der Server von Geräten nicht an.

## Einrichtung im Browser

Legt ein Start die Datenbank neu an (ein neues oder leeres Datenverzeichnis), ist der Server für die Einrichtung offen und schreibt dazu eine Zeile ins Protokoll (im Container `docker logs <Container>`):

```
Einrichtung im Browser: https://192.168.1.10:8420/setup#token=…
```

Den Link im Browser öffnen, ohne Terminal und ohne Kopplung. Die Seite zeigt Name und Adresse des Servers, den Fingerabdruck seines Zertifikats, das Einspielen eines Backups, den QR-Code zum Koppeln des Handys, den Link zum Koppeln der Desktop-App (unter Einstellungen → Zettel Server einfügen) und „Fertig“.

- **Zertifikat:** Der Browser warnt vor dem eigenen Zertifikat des Servers. Vor dem Bestätigen den Fingerabdruck im Zertifikat der Warnung mit dem aus dem **Protokoll** (die Zeile unter dem Link) vergleichen. Der Fingerabdruck auf der Seite ist nur eine spätere Kontrolle: Eine vorgetäuschte Seite zeigt einen beliebigen. Stimmen sie nicht überein, abbrechen, den Server neu starten und unbekannte Geräte mit `zettel-server devices` sperren. Hinter einem Reverse Proxy mit echtem Zertifikat warnt nichts.
- **Adresse:** Die Seite schlägt die Adresse vor, unter der du sie geöffnet hast; sie steht danach in den Kopplungscodes. Es muss die Adresse sein, unter der das Handy den Server erreicht, im Heimnetz die Adresse des Hosts (`https://192.168.1.10:8420`), nie `localhost` oder `127.0.0.1`: Damit suchte das Handy den Server auf sich selbst. Öffnest du die Seite über `localhost`, steht dieser Vorschlag im Feld, und die Seite warnt, solange er dort steht. Im Container rät der Server nur die Adresse des Containers: Die Zeile im Protokoll sagt dann, dass du Adresse und Port des Hosts einsetzen sollst, damit der Link im Browser aufgeht. `--public-url` legt die Adresse beim Start fest, die Seite zeigt sie dann nur an.
- **Einmal, 24 Stunden:** Der Link gilt für einen Browser; ein zweiter bekommt „schon verwendet“ (409). Er gilt höchstens 24 Stunden ab dem Start. Ein Neustart des Servers gibt einen neuen Link aus, der alte geht nicht mehr, solange noch kein Gerät gekoppelt ist. Wer die Seite neu lädt, bleibt im selben Tab drin.
- **Backup einspielen:** Soll der neue Server die Daten einer Desktop-App oder eines anderen Servers übernehmen, wählst du die ZIP-Datei des Backups (Desktop-App: Einstellungen → Daten und Backup → „Backup erstellen“; Server: `zettel-server backup`), bei einem verschlüsselten Backup auch sein Passwort. Der Server legt die Datei als `import-<Zeit>.zip` in den Backup-Ordner und spielt sie ein wie `zettel-server restore` (siehe [Umzug](#umzug)); die Seite zeigt denselben Bericht, auch die Prüfung der Siegel.
  - **Grenzen:** Höchstens 8 GB; der Server braucht freien Platz für das Doppelte der Größe plus 1 GB (das Einspielen packt das Backup aus). Zu groß (413), ohne Größenangabe (411) oder bei zu wenig Platz (507) lehnt er die Datei ab, bevor er ein Byte liest (auch bei `curl` mit `Expect: 100-continue`: er bekommt den Status statt der 100); ein Browser zeigt das als abgebrochene Verbindung, die Seite erklärt es. Den freien Platz prüft die Seite vorher selbst und sagt, was frei ist. Solange ein Upload oder Einspielen läuft, erzeugt der Server keinen Kopplungscode und koppelt kein Gerät, auch nicht mit einem Code, den du vorher erzeugt hast (409, der Code bleibt gültig). Der Upload hat keine Gesamtzeit (andere Anfragen haben 5 Minuten), er wird nur getrennt, wenn 60 Sekunden lang kein Byte ankommt, und es läuft nur einer zugleich.
  - **Nichts bleibt liegen:** Eine Datei, die nicht mit der Signatur eines Backups beginnt, lehnt er mit den ersten Bytes ab (415), die Seite prüft das vorher selbst. Die Datei wächst als `import-<Zeit>.zip.part` und bekommt ihren Namen erst, wenn der letzte Byte da ist; ein abgebrochener Upload hinterlässt nichts. Lehnt der Server das Backup ab oder scheitert das Einspielen, auch bei falschem Passwort, löscht er die Datei: Für einen neuen Versuch lädst du das Backup noch einmal hoch (die Seite fragt das Passwort darum vor dem Upload). Ein vollständig hochgeladenes, noch nicht eingespieltes Backup liegt als `import-<Zeit>.zip.upload` im Backup-Ordner: Es ist noch kein Backup (die Liste zeigt es nicht, kein Gerät liest es), den Namen `….zip` bekommt es erst, wenn das Einspielen beginnt. Ein Start löscht `.part`- und `.upload`-Dateien, die ein früherer Lauf liegen ließ; ein neuer Upload ersetzt das wartende Backup.
  - **Danach die Geräte koppeln, vor dem Neustart:** Anders als `zettel-server restore` schließt das Einspielen über die Seite die Einrichtung nicht. Die Geräte gehören nicht ins Backup, der Server hat danach also noch keines, und die Codes zum Koppeln des ersten stehen auf derselben Seite. Das Einspielen geht, solange kein Gerät gekoppelt ist, auch mehrmals (der Stand davor liegt jedes Mal als `pre-restore-….zip` bereit); danach antwortet der Server mit 409, und `zettel-server restore` bleibt. **Ein Neustart nach dem Einspielen gibt keinen Link mehr aus** (`state/setup.json` trägt `"imported": true`; das Protokoll sagt es): Ohne Gerät koppelst du das erste dann am Server mit `zettel-server pair --data <Verzeichnis> --role desktop`. Scheitert das Einspielen, ohne etwas zu ersetzen, geht die Markierung zurück.
- **Handy zuerst:** Nach dem ersten gekoppelten Gerät lässt sich die Adresse auf der Seite nicht mehr ändern, und kein Backup mehr einspielen; Codes erzeugt sie weiter, damit danach auch die Desktop-App ohne Terminal dazukommt.
- **Abschluss:** „Fertig“, die erste gekoppelte Desktop-App und ein Voll-Restore (`zettel-server restore`) schließen die Einrichtung. Ist irgendein Gerät gekoppelt, gibt ein Start keinen Link mehr aus: Das Protokoll können mehr lesen als du (Gruppen `adm` und `systemd-journal`, Oberflächen von NAS-Systemen). Danach antwortet der Server unter `/setup` mit 404 und gibt auch nach einem Neustart keinen Link mehr aus. Weitere Geräte koppelt die Desktop-App oder `zettel-server pair`, Name und Adresse ändert die Verwaltung (`PUT /api/setup`).
- **Wer es nicht sieht:** Ein Datenverzeichnis aus einer früheren Version, der Begleitbetrieb und jeder Server mit abgeschlossener Einrichtung haben weder Link noch Seite. Ein Backup spielt dort `zettel-server restore` ein (Umzug).

## Geräte koppeln und verwalten

Ein Gerät koppelst du an der Maschine des Servers, während er läuft (bei einem neuen Server, solange die Einrichtung offen ist, geht es auch im Browser, siehe oben):

```
zettel-server pair --data <Datenverzeichnis>
```

- **Was erscheint:** ein QR-Code mit Adresse, Einmal-Code und Fingerabdruck des Zertifikats, darunter dasselbe als Text.
- **Code:** zehn Minuten gültig, nur einmal verwendbar.
- **Koppeln:** In der Handy-App unter Mehr → Koppeln den QR-Code scannen. Sie vertraut danach genau diesem Zertifikat und bekommt ein eigenes Token.
- **Desktop-Gerät:** `--role desktop` koppelt ein Gerät mit der Rolle Desktop. Die Handy-Rolle darf nur die Handy-Schnittstelle benutzen. Ein Desktop-Gerät darf auch Dateien des Dokumente- und Cache-Ordners herunterladen (PDF ansehen, mailen, Exporte); `cache/archives/` und `cache/pdf-preview/` leert der Server beim Start und Beenden, eine Export-Datei löscht er nach dem vollständigen Senden. Dazu zählen auch die Sicherungsdateien in `documents/Backups/`; `zettel.db` und `state/` liefert er nie, und überhaupt nur Dateien der Arten PDF, XML, ZIP und Bild (eine Datenbankkopie im Cache bleibt also, wo sie ist).
- **Desktop-App:** Einstellungen → Zettel Server. Dort koppelt sie sich mit dem Link aus `pair --role desktop` und wechselt unter „Lokal oder verbunden“ die Betriebsart (wirksam nach einem Neustart; ohne Kopplung bleibt sie lokal); verbunden zeigt die Seitenleiste den Server mit seinem Zustand (Verbunden, Nicht erreichbar, Gesperrt, Nicht gekoppelt), und dieselben Einstellungen listen die Geräte des Servers mit Rolle und letztem Zugriff und sperren oder entsperren sie. Das eigene Gerät lässt sich dort nicht sperren; am Server geht es mit `devices --lock`.

Gekoppelte Geräte anzeigen und ein verlorenes Gerät sperren (sein Token gilt dann sofort nicht mehr):

```
zettel-server devices --data <Datenverzeichnis>
zettel-server devices --data <Datenverzeichnis> --lock <Kennung>
zettel-server devices --data <Datenverzeichnis> --unlock <Kennung>
```

`zettel-server admin --data <Datenverzeichnis>` gibt die Adresse der Verwaltungsseite aus. Sie läuft nur auf `127.0.0.1` derselben Maschine und kann dasselbe im Browser: Geräte sehen, sperren, Kopplungscodes erzeugen.

**Fehlversuche:** Falsche Codes oder Tokens sind auf zehn je Adresse in 15 Minuten begrenzt, danach antwortet der Server eine Weile mit 429. Gekoppelte Geräte mit gültigem Token sind davon nicht betroffen.

**Gesperrte Desktop-App:** Die verbundene Desktop-App erreicht ihren Server dann nicht mehr und sagt das mit einem Hinweis über den Seiten (nichts wird gespeichert oder geöffnet). Sie fragt nicht von selbst nach, weil jede Anfrage eines gesperrten Geräts als Fehlversuch zählt; „Erneut prüfen“ fragt einmal. Mit `devices --unlock` geht sie ohne weiteres wieder; mit einem neuen Code kann sie auch neu koppeln. Ist der Server nur nicht erreichbar, versucht die App es alle paar Sekunden von selbst.

## Wie das Handy den Server erreicht

Die Verbindung ist immer verschlüsselt (TLS). Wie der Server erreichbar ist, entscheidest du.

### Heimnetz

Der einfachste Weg: Server und Handy im selben WLAN.

- **Adresse:** Der Server rät die Adresse für den QR-Code unter den Netzwerkadressen der Maschine und nennt beim Start alle Kandidaten. Virtuelle Adapter (Hyper-V, WSL, Docker, VPN) sehen aus wie jedes andere Netz. Gib deshalb die Adresse fest vor, am besten eine feste IP oder einen Namen im Heimnetz:

  ```
  zettel-server serve --data <Datenverzeichnis> --public-url https://192.168.1.10:8420
  ```

- **Windows-Firewall:** Port 8420 nur für private Netze freigeben (PowerShell als Administrator):

  ```
  New-NetFirewallRule -DisplayName "Zettel Server" -Direction Inbound -Protocol TCP -LocalPort 8420 -Action Allow -Profile Private
  ```

- **Unterwegs:** Außerhalb des WLANs erreicht das Handy den Server so nicht. Was es unterwegs erfasst, wartet im Ausgangskorb und geht beim nächsten Kontakt raus.

### VPN

Für den Zugriff von unterwegs, ohne den Server ins Internet zu stellen:

- **Einrichtung:** Server und Handy kommen ins selbe VPN (WireGuard, Tailscale oder das VPN deines Routers). `--public-url` nennt die Adresse des Servers im VPN, etwa `https://100.64.0.5:8420`.
- **Zertifikat:** Das eigene Zertifikat bleibt, ein öffentlicher DNS-Name ist nicht nötig.
- **Nur im VPN hören:** Soll der Server nur dort erreichbar sein, `--listen` auf die VPN-Adresse setzen.

### Reverse Proxy

Mit einem eigenen Namen und einem echten Zertifikat (etwa Let's Encrypt) steht ein Reverse Proxy vor dem Server:

- **Rollen:** Der Server spricht HTTP nur auf `127.0.0.1`, der Proxy macht TLS.
- **Prüfung:** Die Apps prüfen das Zertifikat dann wie ein Browser; im QR-Code steht kein Fingerabdruck.
- **Einrichtung:** Der Link im Protokoll trägt die Adresse aus `--public-url`; der Proxy muss `/setup` und `/api/setup` an den Server weiterreichen (die Beispiele unten leiten alles weiter) und sollte die Kopfzeilen `X-Zettel-Setup` und `X-Zettel-Setup-Session` nicht protokollieren: Mit ihnen hätte ein Leser des Proxy-Protokolls die Einrichtung.

```
zettel-server serve --data <Datenverzeichnis> --behind-proxy --port 8420 --public-url https://zettel.example.de
```

Caddy:

```
zettel.example.de {
	reverse_proxy 127.0.0.1:8420
}
```

nginx (Ausschnitt):

```
location / {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 26m;
}

# Einrichtung im Browser: das Backup (bis 8 GB) und das Einspielen
location = /api/setup/backup {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 8g;
    proxy_request_buffering off;
}
location = /api/setup/restore {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 3600s;
}
```

- **`X-Forwarded-For`:** Der Proxy muss die Adresse des Clients anhängen (Caddy tut das von sich aus). Der Server begrenzt Fehlversuche nach dem letzten Eintrag. Fehlt er, teilen sich alle Clients beim Koppeln eine Grenze.
- **Größe der Belege:** Belege und Dateien, die die Desktop-App hochlädt, dürfen bis 25 MB groß sein, nginx begrenzt Anfragen ohne `client_max_body_size` auf 1 MB.
- **Backup auf der Einrichtungsseite:** Statt `26m` braucht `/api/setup/backup` `client_max_body_size 8g`, sonst weist nginx jedes größere Backup mit 413 ab. `proxy_request_buffering off` leitet den Upload durch, statt ihn erst ganz auf die Platte des Proxys zu schreiben: Sonst stünden bis zu 8 GB zusätzlich dort, und die Prüfungen des Servers (Größe, freier Platz) kämen erst nach dem Upload. `/api/setup/restore` antwortet erst, wenn das Einspielen fertig ist, bei vielen Belegen nach Minuten: `proxy_read_timeout` dafür anheben, sonst antwortet nginx nach 60 Sekunden mit 504, obwohl der Server weiter einspielt (der Bericht steht dann im Protokoll). Caddy hat keine dieser Grenzen.
- **Änderungsmeldungen:** Der Server hält eine Abfrage der Desktop-App nach Änderungen bis zu 25 Sekunden offen; der Proxy sollte deshalb mindestens 30 Sekunden auf eine Antwort warten. nginx wartet von sich aus 60 Sekunden (`proxy_read_timeout`, wer ihn senkt, nicht unter `30s`), Caddy ohne Grenze. Wartet der Proxy kürzer als 25 Sekunden, bricht er jede Abfrage ab, in der sich nichts ändert (nginx antwortet dann 504, ein anderer Proxy vielleicht 408). Die App fragt nach jedem Abbruch erst nach einer Pause wieder, die bis auf eine Minute wächst; weil der Server dabei erreichbar bleibt, kürzt nichts diese Pause: Änderungen kommen dann bis zu gut eine Minute später an, und jeder Abbruch steht als Zeile im Protokoll. Hat die App dagegen bemerkt, dass der Server nicht erreichbar war (sie prüft dann alle 5 Sekunden), fragt sie nach Änderungen, sobald sie ihn wieder erreicht, nicht erst nach der Pause; einen kurzen Ausfall, den sie nicht bemerkt hat, holt erst die Pause nach. Verloren geht keine Änderung, die nächste Antwort nennt alle seit der letzten.
- **Verwaltung:** Der Verwaltungsport 8421 gehört nicht in den Proxy.

### Im Internet

Der Server ist so gebaut, als stünde er im öffentlichen Netz: kein Zugriff ohne Token, kein Klartext, begrenzte Fehlversuche, geprüfte Uploads. Trotzdem ist ein VPN der ruhigere Weg.

- **Portfreigabe:** Wer den Server per Portfreigabe oder Reverse Proxy öffentlich erreichbar macht, hält ihn aktuell und sieht ins Protokoll.
- **Gemieteter Server:** Hier verarbeitet der Hoster deine Geschäftsdaten (Auftragsverarbeitung nach Art. 28 DSGVO, siehe [`PRIVACY.md`](../PRIVACY.md)).

## Container

```
docker run -d --name zettel --restart unless-stopped \
  -p 192.168.1.10:8420:8420 -v zettel-daten:/data \
  ghcr.io/jonax1337/zettel-server:<version> \
  serve --data /data --public-url https://<Adresse des Hosts>:8420
```

- **Adresse:** Im Container sieht der Server nur die Adresse des Containers. `--public-url` mit der Adresse, unter der Geräte den Host erreichen, ist deshalb nötig: Sonst steht im QR-Code die interne Adresse des Containers, und das Handy findet den Server nicht. Die [Compose-Datei](#mit-docker-compose) nennt keine Adresse; dort legst du sie bei der Einrichtung im Browser fest.
- **Port:** Die Beispiele binden den Port an die Adresse des Hosts im Heimnetz (`192.168.1.10`, anpassen). Ohne Adresse (`-p 8420:8420`) veröffentlicht Docker ihn auf allen Netzwerkkarten des Hosts, auf einem gemieteten Server also im Internet, und umgeht dabei ufw und firewalld.
- **Hinter einem Reverse Proxy:** `--behind-proxy` hört nur auf `127.0.0.1`, im Container also nur im Container. Unter Linux teilt `--network host` das Netz des Hosts, dann erreicht der Proxy den Server auf `127.0.0.1:8420`: `docker run -d --name zettel --network host -v zettel-daten:/data ghcr.io/jonax1337/zettel-server:<version> serve --data /data --behind-proxy --port 8420 --public-url https://zettel.example.de`. Die Verwaltung liegt dann auf `127.0.0.1:8421` des Hosts.
- **Daten:** Das Datenverzeichnis ist das Volume `/data`.
- **Benutzer:** Der Server läuft als Benutzer 10001. Bei einem Bind-Mount statt eines Volumes muss der Ordner diesem Benutzer gehören (`chown 10001 <Ordner>`).
- **Verwaltung:** Die Verwaltungsseite liegt auf `127.0.0.1` *im* Container und ist vom Host aus nicht erreichbar. Koppeln und Sperren gehen über `docker exec`:

  ```
  docker exec zettel zettel-server pair --data /data
  docker exec zettel zettel-server devices --data /data --lock <Kennung>
  ```

- **Stoppen:** `docker stop` beendet den Server sauber.

### Mit Docker Compose

Am Release liegt `zettel-server-<version>-docker-compose.yml` (auch als `server/docker-compose.yml` im Repository, dort mit dem Platzhalter `VERSION` statt der Version). Sie hat das Image in der Version des Releases, das Volume `zettel-daten` für `/data` (aus jedem Ordner dasselbe, und dasselbe wie im `docker run`-Beispiel oben), den Projektnamen `zettel`, den Port `8420:8420` und `restart: unless-stopped`, aber weder einen Befehl noch eine Adresse: Die Adresse stellst du bei der [Einrichtung im Browser](#einrichtung-im-browser) ein.

Die Datei am Release hat einen langen Namen. Lege einen eigenen Ordner an (zum Beispiel `~/zettel`) und speichere sie dort als `compose.yml`: Compose findet sie in diesem Ordner unter diesem Namen, und die kurzen Befehle unten gelten dort. Der Ordner ist auch der Ort für spätere Versionen (siehe [Aktualisieren](#aktualisieren)).

```
mkdir ~/zettel && cd ~/zettel
curl -L -o compose.yml https://github.com/jonax1337/Zettel/releases/download/v<version>/zettel-server-<version>-docker-compose.yml
docker compose up -d
docker compose logs
```

Liegt die Datei unter ihrem langen Namen vor, nennst du sie mit `-f`: `docker compose -f zettel-server-<version>-docker-compose.yml up -d`.

1. Im Protokoll steht `Einrichtung im Browser: https://<Adresse des Containers>:8420/setup#token=…`. Im Link die Adresse des Containers durch Adresse und Port des Hosts ersetzen (`https://192.168.1.10:8420/setup#token=…`) und im Browser öffnen. Den Fingerabdruck des Zertifikats, den die Warnung zeigt, mit dem aus dem Protokoll vergleichen. Stehen nach Neustarts mehrere Links im Protokoll, gilt nur der letzte (`docker compose logs` zeigt den ältesten zuerst).
2. Auf der Seite Name und Adresse eintippen. Die Adresse ist die des Hosts im Netz, die das Handy erreicht (`https://192.168.1.10:8420`), nie `localhost`; die Seite warnt davor, wenn sie dort steht. bei Bedarf ein Backup einspielen, das Handy mit dem QR-Code koppeln, „Fertig“.
3. Danach gibt `docker compose restart` keinen Link mehr aus; Name, Adresse und Daten bleiben im Volume. `docker compose up -d` mit einer neuen Version des Releases ersetzt den Container, nicht das Volume (siehe [Aktualisieren](#aktualisieren)).

**Koppeln, Sperren, Backup:** Wie beim `docker run` gehen sie über den Container; hier heißt der Dienst `zettel`:

```
docker compose exec zettel zettel-server pair --data /data
docker compose exec zettel zettel-server backup --data /data
```

**Port:** `8420:8420` lässt Docker den Port auf allen Netzwerkkarten des Hosts veröffentlichen, auf einem gemieteten Server also im Internet, und das umgeht ufw und firewalld (der Hinweis steht auch als Kommentar in der Datei). Wer das nicht will, setzt vor den Port die Adresse des Hosts im Heimnetz (`"192.168.1.10:8420:8420"`). Hinter einem Reverse Proxy gilt der Weg mit `--network host` weiter oben.

## Autostart

**Linux (systemd).** Den Benutzer vorher anlegen: `useradd --system --home-dir /var/lib/zettel --shell /usr/sbin/nologin zettel`. Dann `/etc/systemd/system/zettel-server.service`; `StateDirectory` legt `/var/lib/zettel` für ihn an:

```ini
[Unit]
Description=Zettel Server
After=network-online.target
Wants=network-online.target

[Service]
User=zettel
StateDirectory=zettel
StateDirectoryMode=0700
ExecStart=/opt/zettel/zettel-server serve --data /var/lib/zettel --public-url https://192.168.1.10:8420
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Danach `systemctl enable --now zettel-server`. Das Protokoll zeigt `journalctl -u zettel-server`.

**Windows:** eine Aufgabe, die beim Start des Rechners unter deinem Benutzer läuft, auch ohne Anmeldung (PowerShell als Administrator, Pfade anpassen):

```
$action = New-ScheduledTaskAction -Execute "C:\Zettel-Server\zettel-server.exe" -Argument 'serve --data "C:\Zettel-Daten" --public-url https://192.168.1.10:8420'
$boot = New-ScheduledTaskTrigger -AtStartup
$restart = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(-1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskPath '\Zettel\' -TaskName 'Zettel Server' -Action $action -Trigger @($boot, $restart) -Principal $principal -Settings $settings
```

`S4U` speichert kein Kennwort. Die Aufgabe erreicht damit keine Netzlaufwerke, das Datenverzeichnis liegt deshalb auf einer lokalen Platte. `-ExecutionTimeLimit ([TimeSpan]::Zero)` hebt die Vorgabe auf, nach der Windows eine Aufgabe nach drei Tagen beendet; die beiden Akku-Schalter lassen den Server auch auf einem Notebook ohne Netzteil laufen. Der zweite Auslöser startet die Aufgabe jede Minute (`PT1M`) und `-MultipleInstances IgnoreNew` macht daraus keinen zweiten Server, solange einer läuft: So kommt ein beendeter Server wieder, was die Wiederholungsversuche der Einstellungen (`-RestartCount`) nicht leisten. Der Ordner `\Zettel\` trennt die Aufgabe von anderen.

Der Assistent der Desktop-App unter Windows legt seine Aufgabe als `\Zettel\Server <SID>` an (die SID deines Benutzers, so heißt auch die Firewall-Regel `ZettelServer-<SID>`) und fasst nur sie an. Eine Aufgabe von Hand, wie die oben, heißt anders und bleibt unberührt; sie startet allerdings denselben Server auf demselben Port, entferne sie deshalb, bevor du den Assistenten benutzt. Die Aufgabe und die Regel gehören dem Assistenten, wenn sie eine `zettel-server.exe` starten (die Datei, in welchem Ordner auch immer: Wurde Zettel an anderer Stelle neu installiert, ersetzt der Assistent, was die Installation davor angelegt hat) und die Aufgabe als dein Benutzer läuft. Liegt am Ort der Aufgabe (`\Zettel\Server <SID>`) eine Aufgabe, die etwas anderes startet, oder unter dem Namen der Regel (`ZettelServer-<SID>`) eine Regel für ein anderes Programm, bricht der Assistent beim Einrichten mit einer Meldung ab und ändert und entfernt nichts; das Entfernen fasst eine solche Aufgabe oder Regel nicht an und fragt dann auch nicht nach der Benutzerkontensteuerung. Bleibt von einer Einrichtung, die mittendrin scheiterte, nur die eigene Firewall-Regel übrig, entfernt der Assistent sie beim Entfernen; ein fehlgeschlagener erhöhter Schritt nimmt außerdem selbst zurück, was er angelegt hat.

**macOS (launchd)**, `~/Library/LaunchAgents/de.zettel.server.plist`, läuft, solange du angemeldet bist:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>de.zettel.server</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/du/Zettel-Server/zettel-server</string>
    <string>serve</string><string>--data</string><string>/Users/du/Zettel-Daten</string>
    <string>--public-url</string><string>https://192.168.1.10:8420</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/Users/du/Library/Logs/zettel-server.log</string>
  <key>StandardErrorPath</key><string>/Users/du/Library/Logs/zettel-server.log</string>
</dict>
</plist>
```

Danach `launchctl load ~/Library/LaunchAgents/de.zettel.server.plist`.

## Backup

Der Server macht Backups seines Datenbestands im Format der Desktop-App: eine ZIP-Datei mit der Datenbank und den Belegen, im Ordner `documents/Backups`. Ein Backup der Desktop-App lässt sich auf dem Server einspielen und umgekehrt, auch ein verschlüsseltes (mit seinem Passwort).

**Automatisch:** Der Server schaut beim Start und dann jede Stunde, ob ein Backup fällig ist, und legt es als `auto-mon.zip` … `auto-sun.zip` ab, je Wochentag eine Datei; die nächste Woche überschreibt sie, es bleiben also sieben Stände. Wie oft, bestimmt die Einstellung „Auto-Backup“ (Einstellungen, Daten und Backup, in Tagen) im Datenbestand des Servers, die eine mit dem Server verbundene Desktop-App ändert; steht sie auf 0, so wie sie anfangs ist, macht der Server **täglich** eins. Abschalten: `zettel-server serve … --no-auto-backup`. Die Backups sind nicht verschlüsselt und liegen im Datenverzeichnis, das nur der Benutzer des Servers lesen darf; sie belegen so viel Platz wie Datenbank und Belege zusammen, siebenmal.

**Von Hand:**

```
zettel-server backups --data <Datenverzeichnis>
zettel-server backup --data <Datenverzeichnis>
zettel-server restore --data <Datenverzeichnis> --file <Backup aus dem Backup-Ordner | Pfad>
```

`backups` listet die Dateien, `backup` legt jetzt eine als `manual-<Zeit>.zip` an. `restore` ersetzt den **ganzen Datenbestand** durch das Backup (`--file`: der Name aus `backups` oder ein Pfad; ein verschlüsseltes Backup braucht sein Passwort in der Umgebungsvariable `ZETTEL_BACKUP_PASSWORD`). Das läuft bei laufendem Server: Er hält Anfragen mit einer Meldung an (Handy und Desktop-App versuchen es später noch einmal), prüft das Backup und bringt es auf das Schema dieses Servers, sichert den jetzigen Stand als `pre-restore-<Zeit>.zip`, tauscht die Datenbank (die bisherige bleibt als `zettel.db.bak` daneben) und die Belege und nimmt dann wieder Anfragen an. Der Befehl wartet, bis der Server fertig ist, auch wenn das bei vielen Belegen dauert. Wird der Server mittendrin beendet, spielt der nächste Start das Backup fertig ein, sofern der Stand davor schon gesichert war; sonst verwirft er die Vorbereitung (steht im Protokoll), und der Datenbestand bleibt, wie er war. Scheitert das Einspielen beim Start (etwa weil ein anderes Programm `zettel.db` geöffnet hält), verwirft er die Vorbereitung ebenfalls und startet mit dem vorhandenen Datenbestand; ein späterer Start spielt das alte Backup also nicht über das, was inzwischen dazukam. Dann `restore` noch einmal aufrufen. Geräte bleiben gekoppelt, denn `state/` gehört nicht zum Backup. Ein Backup, das neuer ist als dieser Server, wird abgelehnt; dann zuerst den Server aktualisieren. Danach nennt `restore` das Schema des Backups, legt ein Backup, das du als Pfad angegeben hast, zuerst als `import-<Zeit>.zip` in den Backup-Ordner und spielt es von dort ein (`zettel-host` liest ein Backup nur aus dem Datenbestand) und prüft die Siegel der Rechnungen (siehe Umzug). Lehnt der Server das Backup ab oder scheitert das Einspielen, bevor der Datenbestand ersetzt ist, entfernt er die Kopie wieder; ist er ersetzt, bleibt sie, auch wenn danach etwas scheitert. Wird der Server beendet, bevor der Stand davor gesichert ist, bleibt die Kopie in der Liste, obwohl der nächste Start die Vorbereitung verwirft; dann darfst du sie löschen. Scheitert die Kopie selbst (etwa bei voller Platte), steht eine Warnung im Protokoll und in der Ausgabe von `restore`, und der Server liest das Backup dort, wo es liegt; das gelingt nur, wenn es im Datenbestand liegt (Dokumente oder `cache/`), sonst lehnt er es ab und nennt beide Gründe. Ein Link im Backup-Ordner, der nach außerhalb zeigt, gilt als außerhalb: `restore` lehnt ihn ab (422). Eine verbundene Desktop-App legt vor dem Löschen im Gefahrenbereich ihr Sicherheits-Backup hier als `pre-wipe-<Zeit>.zip` an (in der Liste als „andere“); gelingt das nicht, löscht sie nichts. `manual-`, `pre-restore-`, `pre-wipe-` und `import-` löscht niemand für dich. Im Begleitbetrieb macht und spielt die Desktop-App die Backups, der Server nicht.

Das Backup deckt Datenbank und Belege ab. Willst du den ganzen Server sichern, nimm das Datenverzeichnis:

- **Bei gestopptem Server:** das Verzeichnis kopieren, an einen getrennten Ort. Liegen `zettel.db-wal` und `zettel.db-shm` neben der Datenbank, gehören sie dazu.
- **Im laufenden Betrieb:** Die Datenbank mit SQLite sichern statt die Datei zu kopieren, die gerade geschrieben wird: `sqlite3 <daten>/zettel.db ".backup '<Ziel>/zettel.db'"`. Dazu `documents/` und `state/` kopieren.
- **Was dazugehört, auch wenn `zettel-server backup` es nicht enthält:** `state/` mit Zertifikat und Geräten. Ohne sie bekommt ein wiederhergestellter Server ein neues Zertifikat, und jedes Gerät muss neu gekoppelt werden.
- **Schutz:** `state/tls/key.pem` ist der private Schlüssel des Servers, `state/devices.json` hält die Hashes der Geräte-Tokens. Ein Backup mit `state/` gehört deshalb verschlüsselt oder an einen Ort, auf den nur du zugreifst, wie die Geschäftsdaten selbst. `state/admin.json` entsteht bei jedem Start neu und braucht kein Backup.
- **Begleitbetrieb:** Datenbank und Belege gehören dann der Desktop-App und sind Teil von deren Backup; hier sicherst du nur `state/`.

Die Aufbewahrungspflichten für Belege (siehe [`COMPLIANCE.md`](../COMPLIANCE.md)) gelten für das Datenverzeichnis wie für die Daten der Desktop-App.

## Umzug

Datenbestand und Belege ziehen mit einem Backup um, von der Desktop-App zum Server und zurück. Einen eigenen Weg über das Netz gibt es dafür nicht: Du trägst die ZIP-Datei selbst hinüber. Ziehe auf ein Programm desselben oder eines neueren Release um; ein Backup, dessen Datenbank neuer ist als das Programm, das es einspielt, wird abgelehnt, bevor sich etwas ändert.

### Von der Desktop-App zum Server

Bei einem neuen Server geht es auch im Browser: Die Seite der [Einrichtung im Browser](#einrichtung-im-browser) nimmt die ZIP-Datei an und spielt sie ein; die Schritte 2 und 3 entfallen.

1. In der Desktop-App unter Einstellungen → Daten und Backup „Backup erstellen“. Verschlüsseln geht, das Passwort brauchst du beim Einspielen.
2. Die ZIP-Datei auf die Maschine des Servers kopieren. Der Server liest sie mit den Rechten seines Benutzers. Im Container kopierst du sie hinein und gibst sie dem Benutzer des Servers: `docker cp umzug.zip zettel:/data/umzug.zip`, dann `docker exec -u 0 zettel chown 10001 /data/umzug.zip`.
3. Bei laufendem Server einspielen (verschlüsselt mit dem Passwort in `ZETTEL_BACKUP_PASSWORD`):

   ```
   zettel-server restore --data <Datenverzeichnis> --file <Pfad zur ZIP-Datei>
   ```

   Im Container: `docker exec zettel zettel-server restore --data /data --file /data/umzug.zip` (verschlüsselt mit `-e ZETTEL_BACKUP_PASSWORD=…` nach `exec`). Der Server ersetzt seinen Datenbestand wie unter Backup beschrieben und sichert den bisherigen als `pre-restore-<Zeit>.zip`. Die ZIP-Datei legt er zusätzlich als `import-<Zeit>.zip` in seinen Backup-Ordner (in `backups` als „eingespielt“); die Datei, die du hinübergetragen hast, kannst du danach löschen.
4. Die Ausgabe lesen, etwa:

   ```
   Wiederhergestellt: /data/umzug.zip
   Im Backup-Ordner abgelegt als: import-2026-12-07_12-00-00.zip
   Schema: Backup 52, auf 54 gebracht.
   Der Stand davor liegt als Backup bereit: /data/documents/Backups/pre-restore-2026-12-07_12-00-00.zip
   Integritätsprüfung: ohne Befund (48 Siegel, 48 versiegelte Rechnungen).
   ```

5. Die Desktop-App behält ihren Datenbestand. Arbeite nach dem Umzug nur noch auf einer Seite, sonst laufen die beiden Bestände auseinander (und die Nummernkreise vergeben Rechnungsnummern doppelt). Um in der App auf dem Server weiterzuarbeiten, koppelst du sie unter Einstellungen → Zettel Server und wählst „Verbunden“; die lokale Datenbank bleibt unverändert und erscheint nach dem Zurückwechseln wieder.

### Vom Server zur Desktop-App

1. Auf dem Server `zettel-server backup --data <Datenverzeichnis>` (im Container `docker exec zettel zettel-server backup --data /data`); die Datei liegt dann als `manual-<Zeit>.zip` in `documents/Backups`. Ein automatisches Backup (`auto-…zip`) geht ebenso, wenn es frisch genug ist.
2. Die Datei auf den Rechner der App kopieren, aus dem Container mit `docker cp zettel:/data/documents/Backups/<Datei> .`.
3. In der Desktop-App, nicht mit dem Server verbunden: Einstellungen → Daten und Backup → „Backup auswählen…“, Umfang „Alles“, „Wiederherstellen“ und die App neu starten. Beim Start spielt sie das Backup ein und bringt es auf ihr Schema; die bisherige Datenbank bleibt als `zettel.db.bak` daneben.
4. Danach unter Einstellungen → Daten und Backup → Integritätsprüfung „Jetzt prüfen“. Die App prüft nach dem Einspielen nicht von selbst.

### Was geprüft wird

- **Schema:** Vor dem Einspielen liest Zettel das Schema der Datenbank im Backup selbst, nicht nur die Angabe im Manifest. Ist es neuer als das des Programms, bleibt alles, wie es war. Ein älteres bringt der Server vor dem Austausch auf sein Schema, die App beim Start; `restore` nennt beide Stände.
- **Siegel:** Nach dem Einspielen prüft der Server die Siegel der ausgestellten Rechnungen, dieselbe Prüfung wie „Jetzt prüfen“ in der App, und schreibt das Ergebnis in die Ausgabe und sein Protokoll (auch wenn er ein unterbrochenes Einspielen beim Start beendet). Findet sie Fehler oder kann sie nicht laufen, endet `restore` mit dem Exitcode 2; der Datenbestand ist trotzdem eingespielt, und der Stand davor liegt als `pre-restore-…zip` bereit. Der Umzug ändert keine versiegelte Angabe einer Rechnung. Ein Befund heißt also, dass das Backup schon so war; die Rechnungen, die die Prüfung nennt, siehst du dir dann in der Quelle an. „Noch nicht versiegelt“ ist ein Hinweis, kein Fehler. Solche Rechnungen versiegelt die Desktop-App bei jedem Start: lokal in ihrer eigenen Datenbank, mit dem Server verbunden auf dem Server, sobald die Verbindung steht. Der Server selbst versiegelt nichts nach; ohne verbundene Desktop-App bleiben sie unversiegelt.
- **Belege:** Die Zeilen, die auf Dateien zeigen (PDFs von Rechnungen, Angeboten und Mahnungen, Belege von Ausgaben und Vorgängen, das Logo), zeigen danach auf die Kopien im Dokumente-Ordner der neuen Seite, auch wenn App und Server auf derselben Maschine laufen. Was fehlt oder auf dem Server außerhalb von `documents/` liegt, nennt der Server in der Ausgabe als „Hinweis:“; die App schreibt es nur in ihre Konsolenausgabe. Eine Zeile, deren Datei nicht unter dem Dokumente-Ordner des Backups lag (etwa ein PDF aus einem früheren Mandanten), stellt der Server immer auf die Kopie um, weil er nur Dateien unter `documents/` liest; die App nur, wenn die Datei am alten Ort fehlt. Jede umgestellte Zeile steht im Änderungsprotokoll als Änderung ihres Dateipfads, nach einem Umzug mit vielen Belegen also viele Einträge. Das ist der Umzug, keine Änderung eines Belegs; die Siegel betrifft es nicht, der Dateipfad ist nicht versiegelt.

### Was mitkommt

- die Datenbank mit Änderungsprotokoll und Siegeln;
- die Ordner `Rechnungen/`, `Angebote/`, `Mahnungen/`, `Eingangsrechnungen/`, `Vorgaenge/`, `Steuer/` (Übermittlungsprotokolle) und `Eingang/` (Belege, die auf das Erfassen warten);
- das Logo, als `Logo/<Dateiname>` im Dokumente-Ordner der neuen Seite;
- aus der Desktop-App auch PDFs außerhalb ihres Dokumente-Ordners, auf die eine Zeile zeigt (etwa von einem früheren Mandanten oder Cloud-Ordner). Der Server nimmt nur Dateien unter seinem `documents/` mit.

Nicht mit kommen der Ordner `Backups/`, `state/` des Servers (Geräte, Zertifikat) und die Merker der App außerhalb der Datenbank (Update-Kanal, Suchverlauf). Die App sichert den Datenbestand, der gerade aktiv ist (Standard, Sandbox oder ein eigener Mandant); ein anderer Mandant zieht mit seinem eigenen Backup um. Ein Backup einer Version vor 0.30 bringt weder Logo noch `Eingang/` mit und nennt seinen Dokumente-Ordner nicht; seine Zeilen stellt der Server um, wenn ihre Datei nicht unter seinem `documents/` liegt, die App, wenn sie fehlt.

## Aktualisieren

1. Server beenden.
2. `zettel-server` und `zettel-host` durch die Dateien des neuen Release ersetzen (oder das neue Image starten).
3. Server starten. Er migriert die Datenbank beim Start.

Vorher ein Backup anlegen. Ein älterer Server startet nicht auf einer Datenbank, die ein neuerer migriert hat.

**Container mit Compose:** Im Ordner mit der `compose.yml`:

1. Backup anlegen und aus dem Container holen: `docker compose exec zettel zettel-server backup --data /data` nennt die Datei, `docker cp zettel-zettel-1:/data/documents/Backups/<Datei> .` kopiert sie heraus (der Containername steht in `docker compose ps`).
2. Die Datei des neuen Release in denselben Ordner laden, wieder als `compose.yml` (sie ersetzt die alte): `curl -L -o compose.yml https://github.com/jonax1337/Zettel/releases/download/v<neue Version>/zettel-server-<neue Version>-docker-compose.yml`.
3. `docker compose up -d` zieht das Image der neuen Version und ersetzt den Container; das Volume `zettel-daten` bleibt, der Server migriert beim Start. Einen Einrichtungslink gibt er nicht aus, weil die Einrichtung abgeschlossen ist.

## Begleitbetrieb (Vorschau)

Die Desktop-App kann selbst Client des Servers sein (Einstellungen → Zettel Server, Betriebsart „Verbunden“). Für eine App, die lokal arbeitet, lässt sich der Server auf deren Datenbank und Dokumente-Ordner auf derselben Maschine richten. So siehst du am Handy schon die Daten, mit denen du am Rechner arbeitest.

```
zettel-server serve --data <Verzeichnis für den Server> --db <zettel.db der App> --documents <Dokumente-Ordner der App>
```

| System | `--db` | `--documents` |
|---|---|---|
| Windows | `%APPDATA%\digital.laux.zettel\zettel.db` | `<Dokumente>\Zettel` |
| macOS | `~/Library/Application Support/digital.laux.zettel/zettel.db` | `~/Documents/Zettel` |
| Linux | `~/.config/digital.laux.zettel/zettel.db` | `~/Documents/Zettel` (bzw. der Dokumente-Ordner deiner Sprache) |

Für einen eigenen Mandanten gelten dessen Datenbank und `<Dokumente>/Zettel/Mandanten/<Mandanten-ID>`. Für die Sandbox ist der Begleitbetrieb nicht gedacht.

- **Benutzer:** Der Server läuft unter demselben Benutzer wie die Desktop-App.
- **Datenverzeichnis:** Im Verzeichnis von `--data` legt er nur `state/` und `cache/` an. Es muss außerhalb des Dokumente-Ordners der App liegen und darf ihn nicht enthalten, ebenso wenig darf die Datenbank im Dokumente-Ordner liegen; sonst startet der Server nicht und nennt die überlappenden Ordner. Der Ordner `Mandanten/` unter den Dokumenten bleibt für verbundene Geräte gesperrt.
- **Keine Migration:** Der Server migriert die Datei der App nicht und legt keine fehlende an. Haben App und Server verschiedene Releases, lehnt er beim Start ab und sagt, was zu aktualisieren ist. Aktualisiert sich die App, während der Server läuft, antwortet er mit 503, bis er selbst auf demselben Stand neu gestartet ist.
- **Zwei Schreiber:** Beide Programme schreiben in dieselbe Datei, wie heute App und Kommandozeile. Der Server gibt die Datei nach jedem Aufruf kurz frei, damit die App nicht warten muss. Hält die App die Datei länger als 5 Sekunden, antwortet der Server mit 503, und das Handy sendet später erneut.
- **Anzeige:** Was das Handy erfasst, erscheint in der Desktop-App beim nächsten Laden der jeweiligen Seite.

Eine verbundene App kann sich mit einem Server im Begleitbetrieb nicht verbinden: Er beantwortet alle Routen der Desktop-Rolle (`/api/core/calls`, `/api/core/files`, `/api/core/events`, `/api/desktop/uploads`) und die Auskunft `GET /api/v1/meta` mit einem Desktop-Token mit 409 `COMPANION_MODE`. Die App zeigt das als Zustand „Gestört“ mit der Meldung des Servers („Im Begleitbetrieb arbeitet die Desktop-App direkt auf der Datenbank; verbinden kann sie sich nicht.“) und bietet den Neustart mit den Daten dieses Rechners an. Die Handy-Rolle arbeitet im Begleitbetrieb wie sonst. Der Plan lässt diese Betriebsart wegfallen, nachdem die Desktop-App Client sein kann (`docs/server-und-mobile.md`).
