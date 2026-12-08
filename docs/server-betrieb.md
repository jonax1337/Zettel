# Zettel Server betreiben

Der Zettel Server hält den Datenbestand von Zettel auf einem Rechner, den du selbst betreibst: einem NAS, einem kleinen Server zu Hause oder einem gemieteten Server. Er läuft als Docker-Container und wird nur so ausgeliefert. Mit ihm spricht die Handy-App, und die Desktop-App kann seine Daten nutzen, statt eigene zu führen. Es gibt keinen Dienst des Herstellers: Wer keinen Server betreibt, hat keinen, und die Desktop-App läuft wie bisher allein.

Stand dieser Fassung (Release 0.31):

- Der Server hat einen Mandanten, keine Sandbox.
- Er kann PDFs und E-Rechnungs-XML erzeugen und E-Rechnungen prüfen (der Python-Sidecar, der KoSIT-Validator und eine Java-Laufzeit liegen im Image) und ein Jahresarchiv packen, aber nichts im Server stößt das von sich aus an: Es geschieht erst, wenn die Desktop-App als Client verbunden ist (Phase 5 in [`server-und-mobile.md`](./server-und-mobile.md)). Backups macht er selbst (unten).
- Die Handy-App (Android als APK am Release, iOS über Apple) liest Übersicht, Kunden, Rechnungen, Projekte und Zeiten, erfasst Zeiten und lädt Belege hoch; was sie ohne Verbindung erfasst, sendet sie beim nächsten Kontakt.
- Einrichtung und Verwaltung laufen im Browser: Die Einrichtung unter `/setup` beginnt mit dem Passwort für die Verwaltung, danach steht die [Verwaltung im Browser](#verwaltung-im-browser) unter `/admin`. Auf der Kommandozeile bleiben Koppeln, Backup und das Zurücksetzen des Passworts (`docker compose exec`).
- Der **Begleitbetrieb** auf den Dateien einer vorhandenen Desktop-App wird **nicht unterstützt** (unten).

## Herunterladen

Jedes Release auf GitHub hat den Server in derselben Version wie die Desktop-App, als Container-Image und Compose-Datei:

| Was | Datei |
|---|---|
| Container (Linux x86-64) | `ghcr.io/jonax1337/zettel-server:<version>`, auch als `zettel-server-<version>-image-linux-x86_64.tar.gz` im Release (für `docker load`) |
| Compose-Datei | `zettel-server-<version>-docker-compose.yml` ([Mit Docker Compose](#mit-docker-compose)) |

Archive für Windows, macOS oder Linux gibt es nicht, und der Installer der Desktop-App bringt keinen Server mit: Der Server braucht einen Rechner mit Docker.

Das Image enthält:

- `zettel-server`: Node.js mit dem Server als eine Datei, dazu die Weboberfläche für Einrichtung und Verwaltung; ein installiertes Node braucht es nicht.
- `zettel-host`: Datenbank-Migrationen, Dateien, Zertifikat, die Befehle, die der Python-Sidecar ausführt (PDF und E-Rechnung erzeugen, PDFs auslesen, Kontoauszüge lesen), die Prüfung von E-Rechnungen und das Jahresarchiv.
- `sidecar/`: der Python-Sidecar als fertiger Ordner (WeasyPrint, `factur-x`), mit allem, was WeasyPrint lädt (Pango, Cairo, gdk-pixbuf und eine Schrift).
- `kosit-validator/` und `jre/`: der KoSIT-Validator mit den XRechnung-Prüfregeln und die Java-Laufzeit, die ihn startet (ein Java auf dem Host braucht es nicht). Eine Prüfung braucht einige Sekunden, in denen `zettel-host` keine anderen Host-Befehle beantwortet; der Server führt in der Zeit keinen anderen Kern-Aufruf aus (eine Verbindung, ein Aufruf nach dem anderen).
- Die Lizenzen (`LICENSE`, `LICENSE.node`, `THIRD_PARTY_LICENSES.md` und die der Schriften der Weboberfläche) unter `/opt/zettel/`.

Ein PDF braucht je nach Rechner einige Sekunden, in denen der Server nicht schreibt (die Schreibsperre bleibt für die Dauer des Aufrufs gehalten, siehe Plan 5.1).

Server und Desktop-App müssen aus demselben Release stammen, sobald sie dieselbe Datenbank sehen (Begleitbetrieb, nicht unterstützt) oder die App mit dem Server verbunden arbeitet. Der Server lehnt ein anderes Schema beim Start ab.

**Prüfsumme:** Die SHA-256-Prüfsumme jeder Datei am Release zeigt GitHub auf der Release-Seite neben dem Download. Vergleiche sie vor dem `docker load`: unter Linux `sha256sum <Datei>`, unter macOS `shasum -a 256 <Datei>`, unter Windows `Get-FileHash <Datei>`. Das Image von GHCR trägt die Version als Tag.

## Starten

Der Server läuft als Container: Das Image startet `zettel-server serve --data /data`, das Datenverzeichnis ist das Volume `/data`. Der kürzeste Weg ist die Compose-Datei ([Mit Docker Compose](#mit-docker-compose)); ein Aufruf mit `docker run` steht unter [Mit docker run](#mit-docker-run).

Beim ersten Start legt der Server das Datenverzeichnis an, migriert die Datenbank und erzeugt (außer mit `--behind-proxy`) ein eigenes TLS-Zertifikat. Er hört im Container auf allen IPv4-Adressen auf Port **8420** (HTTPS) und schreibt sein Protokoll auf die Standardausgabe (`docker compose logs`). Jede Anfrage steht dort mit Methode, Pfad, Status und Dauer, nie mit Parametern, Inhalt, Token oder Cookie. Eine verbundene Desktop-App fragt nach Änderungen anderer Geräte, etwa alle 25 Sekunden, solange sich nichts ändert, und bis zu einmal je Sekunde, solange sich laufend etwas ändert; das ist je eine Zeile `GET /api/core/events`. Aktionen der Verwaltung (Anmeldung, Fehlversuche, Passwortänderung, Geräte, Backups) stehen dazu mit der Adresse des Clients als Zeile `Verwaltung: …`, nie mit einem Passwort.

Die Optionen gehören hinter `serve`; mit Compose setzt du sie über `command:` (der Befehl ersetzt den Vorgabebefehl des Images ganz, `["serve", "--data", "/data", …]`):

| Option | Bedeutung |
|---|---|
| `--port <Port>` | Port für Geräte und die Verwaltung im Browser, Vorgabe 8420 |
| `--listen <Adresse>` | nur auf dieser Adresse hören, Vorgabe `0.0.0.0` (alle IPv4-Adressen); im Container meist unnötig, den Port bindest du mit `ports:` |
| `--public-url https://<Adresse>:<Port>` | die Adresse, die Geräte benutzen; sonst rät der Server sie (siehe Heimnetz) |
| `--behind-proxy` | HTTP nur auf `127.0.0.1` für einen Reverse Proxy, verlangt `--public-url`, schließt `--listen` aus |
| `--admin-from-anywhere` | erlaubt die Verwaltung im Browser auch von Adressen außerhalb des eigenen Netzes, siehe [Wer die Verwaltung erreicht](#wer-die-verwaltung-erreicht) |
| `--admin-port <Port>` | Port der Steuerung für die Kommandozeile auf `127.0.0.1` (nur API, keine Seite), Vorgabe 8421 |
| `--zettel-host <Pfad>` | `zettel-host` an anderer Stelle |
| `--db <Datei> --documents <Ordner>` | Begleitbetrieb, **nicht unterstützt**, siehe unten |

Beenden mit `docker compose stop` oder `docker stop <Container>`; beides schickt `SIGTERM`, der Server beendet sich sauber und nimmt `zettel-host` mit. Läuft der Container mit `restart: unless-stopped`, startet Docker ihn nach einem Absturz oder einem Neustart des Docker-Dienstes wieder, nach einem Stopp von Hand nicht.

### Datenverzeichnis

```
<daten>/zettel.db                 Datenbank (SQLite)
<daten>/documents/                Belege: Eingang/, Rechnungen/, Eingangsrechnungen/, …
<daten>/state/devices.json        gekoppelte Geräte (Tokens nur als Hash)
<daten>/state/admin-password.json Passwort der Verwaltung (scrypt-Hash, kein Klartext)
<daten>/state/admin-events.json   die letzten 200 Aktionen der Verwaltung
<daten>/state/admin.json          Schlüssel der Steuerung für die Kommandozeile, bei jedem Start neu
<daten>/state/setup.json          Name, Adresse und Zustand der Einrichtung (offen oder fertig)
<daten>/state/tls/                Zertifikat und privater Schlüssel des Servers
<daten>/state/uploads/            Belege während des Hochladens
<daten>/cache/pdf-preview/         PDF-Vorschau einer verbundenen Desktop-App
<daten>/cache/uploads/             Dateien, die eine verbundene Desktop-App hochlädt (nach 24 Stunden gelöscht)
<daten>/documents/Logo/            das hochgeladene Firmenlogo
```

- **Rechte:** Neue Ordner gehören nur dem Benutzer des Servers (Modus `0700`), `state/` macht der Server bei jedem Start wieder privat.
- **Benutzer:** Im Container läuft der Server als Benutzer 10001, nicht als root. Bei einem Bind-Mount statt eines Volumes muss der Ordner diesem Benutzer gehören (`chown 10001 <Ordner>`).
- **Name und Adresse:** Der Server schreibt `state/setup.json`, wenn ein Start die Datenbank neu anlegt (vorher weder `zettel.db` noch `state/devices.json`), mit dem Rechnernamen als Namen (er steht in `GET /api/v1/meta`), ohne Adresse und mit dem Zustand `open`. Ein Verzeichnis ohne die Datei, jeder Server bis 0.30, gilt als eingerichtet. Die gespeicherte Adresse steht in neuen Kopplungslinks, `--public-url` geht vor. Ein gekoppeltes Gerät schließt die Adresse und das Einspielen eines Backups für die [Einrichtung im Browser](#einrichtung-im-browser) aus, die erste gekoppelte Desktop-App beendet die Einrichtung. Name und Adresse ändert die Verwaltung im Browser jederzeit (Einstellungen).
- **Tokens und Passwort:** Geräte-Tokens und der Hash des Verwaltungspassworts liegen nicht in der Datenbank. Sie geraten so weder in Backups noch in Exporte.
- **Ort:** Dateipfade außerhalb von `documents/` und `cache/` nimmt der Server von Geräten nicht an.

## Einrichtung im Browser

Legt ein Start die Datenbank neu an (ein neues oder leeres Datenverzeichnis), ist der Server für die Einrichtung offen und schreibt dazu eine Zeile ins Protokoll (`docker compose logs`):

```
Einrichtung im Browser: https://192.168.1.10:8420/setup#token=…
```

Den Link im Browser öffnen, ohne Terminal und ohne Kopplung. Die Einrichtung hat fünf Schritte, einen je Bildschirm:

1. **Passwort für die Verwaltung.** Pflicht: mindestens 12 Zeichen, zweimal eingeben. Mit ihm meldest du dich später unter `/admin` an. Solange es fehlt, nimmt der Server nichts anderes an (kein Backup, keine Codes, kein „Fertig“; 409 `ADMIN_PASSWORD_MISSING`). Ein Server ohne Passwort wäre für den ersten Besucher der Verwaltung offen.
2. **Server.** Name des Servers, Adresse für Geräte und der Fingerabdruck seines Zertifikats.
3. **Daten übernehmen** (optional). Das Einspielen eines Backups, oder „Überspringen“.
4. **Geräte koppeln.** Handy: QR-Code und Code; Desktop-App: Link zum Einfügen unter Einstellungen → Zettel Server.
5. **Abschluss.** „Fertig“ schließt die Einrichtung. Danach steht dort „Die Einrichtung ist abgeschlossen.“ mit „Zur Verwaltung“ (`/admin`).

- **Zertifikat:** Der Browser warnt vor dem eigenen Zertifikat des Servers. Vor dem Bestätigen den Fingerabdruck im Zertifikat der Warnung mit dem aus dem **Protokoll** (die Zeile unter dem Link) vergleichen. Der Fingerabdruck auf der Seite ist nur eine spätere Kontrolle: Eine vorgetäuschte Seite zeigt einen beliebigen. Stimmen sie nicht überein, abbrechen, den Server neu starten und unbekannte Geräte in der Verwaltung sperren (oder mit `zettel-server devices`). Hinter einem Reverse Proxy mit echtem Zertifikat warnt nichts. Das Passwort tippst du auf dieser Seite ein: Wer den Link im Netz abfängt und dir eine falsche Seite zeigt, bekäme es, darum zählt der Vergleich schon vor Schritt 1.
- **Adresse:** Die Seite schlägt die Adresse vor, unter der du sie geöffnet hast; sie steht danach in den Kopplungscodes. Es muss die Adresse sein, unter der das Handy den Server erreicht, im Heimnetz die Adresse des Hosts (`https://192.168.1.10:8420`), nie `localhost` oder `127.0.0.1`: Damit suchte das Handy den Server auf sich selbst. Öffnest du die Seite über `localhost`, steht dieser Vorschlag im Feld, und die Seite warnt, solange er dort steht. Im Container rät der Server nur die Adresse des Containers: Die Zeile im Protokoll sagt dann, dass du Adresse und Port des Hosts einsetzen sollst, damit der Link im Browser aufgeht. `--public-url` legt die Adresse beim Start fest, die Seite zeigt sie dann nur an.
- **Einmal, 24 Stunden:** Der Link gilt für einen Browser; ein zweiter bekommt „schon verwendet“ (409). Er gilt höchstens 24 Stunden ab dem Start. Ein Neustart des Servers gibt einen neuen Link aus, der alte geht nicht mehr, solange noch kein Gerät gekoppelt ist. Wer die Seite neu lädt, bleibt im selben Tab drin.
- **Backup einspielen (Schritt 3):** Soll der neue Server die Daten einer Desktop-App oder eines anderen Servers übernehmen, wählst du die ZIP-Datei des Backups (Desktop-App: Einstellungen → Daten und Backup → „Backup erstellen“; Server: Verwaltung → Backups → „Herunterladen“ oder `zettel-server backup`), bei einem verschlüsselten Backup auch sein Passwort. Der Server legt die Datei als `import-<Zeit>.zip` in den Backup-Ordner und spielt sie ein wie `zettel-server restore` (siehe [Umzug](#umzug)); die Seite zeigt denselben Bericht, auch die Prüfung der Siegel.
  - **Grenzen:** Höchstens 8 GB; der Server braucht freien Platz für das Doppelte der Größe plus 1 GB (das Einspielen packt das Backup aus). Zu groß (413), ohne Größenangabe (411) oder bei zu wenig Platz (507) lehnt er die Datei ab, bevor er ein Byte liest (auch bei `curl` mit `Expect: 100-continue`: er bekommt den Status statt der 100); ein Browser zeigt das als abgebrochene Verbindung, die Seite erklärt es. Den freien Platz prüft die Seite vorher selbst und sagt, was frei ist. Solange ein Upload oder Einspielen läuft, erzeugt der Server keinen Kopplungscode und koppelt kein Gerät, auch nicht mit einem Code, den du vorher erzeugt hast (409, der Code bleibt gültig). Der Upload hat keine Gesamtzeit (andere Anfragen haben 5 Minuten), er wird nur getrennt, wenn 60 Sekunden lang kein Byte ankommt, und es läuft nur einer zugleich.
  - **Nichts bleibt liegen:** Eine Datei, die nicht mit der Signatur eines Backups beginnt, lehnt er mit den ersten Bytes ab (415), die Seite prüft das vorher selbst. Die Datei wächst als `import-<Zeit>.zip.part` und bekommt ihren Namen erst, wenn der letzte Byte da ist; ein abgebrochener Upload hinterlässt nichts. Lehnt der Server das Backup ab oder scheitert das Einspielen, auch bei falschem Passwort, löscht er die Datei: Für einen neuen Versuch lädst du das Backup noch einmal hoch (die Seite fragt das Passwort darum vor dem Upload). Ein vollständig hochgeladenes, noch nicht eingespieltes Backup liegt als `import-<Zeit>.zip.upload` im Backup-Ordner: Es ist noch kein Backup (die Liste zeigt es nicht, kein Gerät liest es), den Namen `….zip` bekommt es erst, wenn das Einspielen beginnt. Ein Start löscht `.part`- und `.upload`-Dateien, die ein früherer Lauf liegen ließ; ein neuer Upload ersetzt das wartende Backup.

  - **Danach die Geräte koppeln, vor dem Neustart:** Anders als `zettel-server restore` schließt das Einspielen über die Seite die Einrichtung nicht (das Passwort der Verwaltung steht nicht im Backup und bleibt, wie du es in Schritt 1 gesetzt hast). Die Geräte gehören nicht ins Backup, der Server hat danach also noch keines, und die Codes zum Koppeln des ersten stehen auf derselben Seite. Das Einspielen geht, solange kein Gerät gekoppelt ist, auch mehrmals (der Stand davor liegt jedes Mal als `pre-restore-….zip` bereit); danach antwortet der Server mit 409, und `zettel-server restore` bleibt. **Ein Neustart nach dem Einspielen gibt keinen Link mehr aus** (`state/setup.json` trägt `"imported": true`; das Protokoll sagt es): Ohne Gerät koppelst du das erste dann in der Verwaltung (Koppeln) oder am Server mit `docker compose exec zettel zettel-server pair --data /data --role desktop`. Scheitert das Einspielen, ohne etwas zu ersetzen, geht die Markierung zurück.

- **Handy zuerst:** Nach dem ersten gekoppelten Gerät lässt sich die Adresse auf der Seite nicht mehr ändern, und kein Backup mehr einspielen; Codes erzeugt sie weiter, damit danach auch die Desktop-App ohne Terminal dazukommt.
- **Abschluss:** „Fertig“, die erste gekoppelte Desktop-App und ein Voll-Restore (`zettel-server restore`) schließen die Einrichtung. Ist irgendein Gerät gekoppelt, gibt ein Start keinen Link mehr aus: Das Protokoll können mehr lesen als du (Gruppen `adm` und `systemd-journal`, Oberflächen von NAS-Systemen). Danach antwortet der Server unter `/setup` mit 404 und gibt auch nach einem Neustart keinen Link mehr aus. Weitere Geräte koppelst du in der Verwaltung, Name und Adresse ändert sie auch.
- **Wer es nicht sieht:** Ein Datenverzeichnis aus einer früheren Version, der Begleitbetrieb und jeder Server mit abgeschlossener Einrichtung haben weder Link noch Seite. Ein Backup spielt dort die Verwaltung (Backups) oder `zettel-server restore` ein (Umzug). Ein Passwort für die Verwaltung setzt dort der Befehl unter [Passwort vergessen oder nie gesetzt](#passwort-vergessen-oder-nie-gesetzt).

## Verwaltung im Browser

Nach der Einrichtung verwaltest du den Server im Browser unter `https://<Adresse des Servers>:8420/admin` (hinter einem Reverse Proxy unter dessen Adresse). Die Seite liegt auf dem Port für Geräte, nicht auf dem der Kommandozeile; der Browser warnt vor dem eigenen Zertifikat wie bei der Einrichtung, hinter einem Proxy mit echtem Zertifikat nicht. Angemeldet wirst du mit dem Passwort aus Schritt 1 der Einrichtung. Die Seiten (links, auf schmalen Bildschirmen als Reiter):

| Seite | Was sie kann |
|---|---|
| Übersicht | Kennzahlen: Geräte (mit der Zahl der gesperrten), Datenbestand, letztes Backup und freier Speicher. Darunter Server (Version, Läuft seit, Adresse mit Hinweis, wenn `--public-url` sie festlegt, Fingerabdruck des Zertifikats, Betrieb: TLS mit eigenem Zertifikat oder hinter einem Proxy, dazu „Begleitbetrieb“, und das automatische Backup, nur zur Ansicht) und Speicher (Datenbank, Dokumente, Backups, frei auf dem Datenträger). Solange die Einrichtung offen ist, steht ein Hinweis dabei |
| Geräte | Name, Rolle, Plattform, Kopplung, letzter Zugriff und Zustand; Umbenennen, Sperren und Entsperren, Entfernen (das Token gilt sofort nicht mehr; das Gerät muss neu koppeln) |
| Koppeln | QR-Code für das Handy oder Link für die Desktop-App; der Code gilt zehn Minuten und einmal |
| Backups | Liste, „Backup jetzt erstellen“, „Herunterladen“; Wiederherstellen aus der Liste oder aus einer hochgeladenen ZIP-Datei, bei einem verschlüsselten Backup mit seinem Passwort und immer mit dem Passwort der Verwaltung. Das Wiederherstellen ersetzt den ganzen Datenbestand; der bisherige bleibt als `pre-restore-….zip` liegen. Löschen gibt es nicht (siehe [Backup](#backup)) |
| Einstellungen | Name und Adresse für Geräte; gekoppelte Handys behalten die alte Adresse und müssen neu koppeln |
| Konto | Passwort ändern; „Alle Sitzungen abmelden“ |
| Protokoll | die letzten 200 Aktionen: Zeit, Aktion, Details, Adresse des Clients und ob sie über das Web, die Kommandozeile oder die Einrichtung kamen |

Die Backups des Servers sind nicht verschlüsselt: Ein Backup, das du herunterlädst, bewahrst du wie die Geschäftsdaten selbst auf. Den Server beenden oder aktualisieren kannst du nicht in der Verwaltung; das tut Docker.

- **Sitzung:** Sie endet nach 30 Minuten ohne Anfrage und spätestens nach 12 Stunden; ein Neustart des Servers meldet alle ab, und es gibt höchstens 20 Sitzungen zugleich (ist die Grenze erreicht, geht die am längsten ungenutzte). Eine Sitzung gilt nur für die Adresse, von der du dich angemeldet hast: Wechselt dein Browser die Adresse (anderes Netz, VPN an oder aus), antwortet der Server mit 401 „Anmeldung nötig oder die Sitzung ist abgelaufen“, und du meldest dich neu an. Auf einem Rechner, den andere mitnutzen, meldest du dich ab („Konto“, „Alle Sitzungen abmelden“), statt die Sitzung ablaufen zu lassen. Die Sitzung hängt an einem Cookie `__Host-zettel-admin` (`HttpOnly`, `Secure`, `SameSite=Strict`), das nur dafür dient; die Seite schickt bei jeder ändernden Anfrage zusätzlich `X-Zettel-Admin-CSRF`. Ein Gerät mit seinem Token hat auf die Verwaltung keinen Zugriff.
- **Passwort:** 12 bis 256 Zeichen, nicht der Name des Servers. Der Server speichert nur einen scrypt-Hash in `state/admin-password.json`. Bei einer Änderung enden alle anderen Sitzungen.
- **Fehlversuche:** Zehn je Adresse in 15 Minuten, danach antwortet der Server mit 429 und der Wartezeit; das gilt auch für ein richtiges Passwort von dieser Adresse. Falsche aktuelle Passwörter beim Ändern und falsche Passwörter beim Wiederherstellen zählen mit. Der Zähler ist ein anderer als der der Kopplung. Hinter einem Proxy ohne `X-Forwarded-For` bleibt die Verwaltung zu (403, siehe Reverse Proxy). Der Server merkt sich bis zu 10.000 Adressen mit Fehlversuchen; ist diese Liste voll, lehnt er neue Adressen mit 429 ab, bis die ältesten Einträge nach 15 Minuten herausfallen. Ein Angreifer mit sehr vielen Adressen kann so die Anmeldung eine Weile sperren, aber nicht unbegrenzt raten; `zettel-server admin-password` (siehe [Passwort vergessen oder nie gesetzt](#passwort-vergessen-oder-nie-gesetzt)) leert die Liste.
- **Was nur die Sitzung braucht:** Ein Backup herunterladen und einen Kopplungscode für ein Gerät erzeugen verlangen keine zweite Eingabe des Passworts, nur die angemeldete Sitzung; wer eine offene Sitzung vor sich hat, kommt also an beides. Das Wiederherstellen fragt das Passwort der Verwaltung noch einmal, auch mit gültiger Sitzung.
- **Protokoll:** `state/admin-events.json` hält die letzten 200 Aktionen mit Zeit und Adresse des Clients, auch die der Kommandozeile (Koppeln, Sperren, Backup, Restore, Passwort zurücksetzen). Passwörter, Sitzungskennungen und Cookies stehen nie darin. Das ist nicht das Änderungsprotokoll der Geschäftsdaten.

### Wer die Verwaltung erreicht

Standardmäßig nimmt der Server Anfragen an `/admin` und `/api/admin/` nur von Clients im eigenen Netz an: Loopback, private Adressen (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), Link-Local, `100.64.0.0/10` (Tailscale) und IPv6-ULA (`fc00::/7`). Von jeder anderen Adresse antwortet er mit 403 und nennt `--admin-from-anywhere`. Die Dateien der Seite (`/assets/`) liefert er an jeden aus; sie enthalten keine Daten. Wer die Verwaltung auch von außen braucht, etwa hinter einem öffentlichen Reverse Proxy, setzt die Option:

```
    command: ["serve", "--data", "/data", "--admin-from-anywhere"]
```

(in der Compose-Datei unter `zettel:`; der Befehl ersetzt den Vorgabebefehl des Images ganz.) Grenzen der Beschränkung:

- Die Adresse des Clients kennt der Server aus der Verbindung, hinter einem Proxy aus dem letzten Eintrag von `X-Forwarded-For`. Fehlt dieser Kopf hinter einem Proxy, ist die Adresse unbekannt, und der Server weist die Verwaltung mit 403 ab (er lässt sie nicht mit der Adresse des Proxys durch); nur mit `--admin-from-anywhere` gilt dann die Adresse der Verbindung.
- **Userland-Proxy von Docker:** Unter Docker Desktop (Windows, macOS) und wenn ein IPv6-Client eine IPv4-Bridge erreicht, sieht der Server jeden Client mit der Adresse des Gateways der Bridge (etwa `172.17.0.1`). Die ist privat: Die Beschränkung lässt dann jeden durch, der den veröffentlichten Port erreicht, und alle diese Clients teilen sich eine Grenze für Fehlversuche. Veröffentliche Port 8420 nie ins Internet. Muss er erreichbar sein, beschränke ihn in der Firewall des Hosts (bei Docker in der Kette `DOCKER-USER`; ufw allein greift bei veröffentlichten Ports nicht) oder im Router, binde ihn an die Adresse des Hosts im Heimnetz (`"192.168.1.10:8420:8420"`) oder bleibe im VPN.
- Hinter einem öffentlichen Proxy sind alle Clients öffentliche Adressen: Die Verwaltung bleibt zu, bis du `--admin-from-anywhere` setzt. Das ist gewollt. Mit der Option schützt nur das Passwort die Verwaltung; ein VPN ist der ruhigere Weg.

### Passwort vergessen oder nie gesetzt

Auf dem Rechner des Servers erzeugt dieser Befehl ein neues Passwort und zeigt es einmal an:

```
docker compose exec zettel zettel-server admin-password --data /data
```

Der Befehl zeigt „Neues Passwort der Verwaltung (wird nur jetzt angezeigt):“, das Passwort und den Hinweis „Alle Sitzungen sind beendet. Nach der Anmeldung unter Konto ändern.“ Der laufende Server speichert den Hash, beendet alle Sitzungen und setzt die Fehlversuche aller Adressen zurück; das Passwort besteht aus 20 Zeichen in Vierergruppen (mit den Bindestrichen eintippen) und steht sonst nirgends (nicht im Protokoll; im Ereignisprotokoll steht nur, dass es zurückgesetzt wurde). Melde dich damit an und ändere es unter Konto. Ohne laufenden Server scheitert der Befehl wie `pair`. Das Zurücksetzen verlangt Zugriff auf Docker, der ohnehin dem Root des Hosts gleichkommt.

Ein Server ohne Passwort bietet kein Formular zum Setzen an: Wer die Seite zuerst öffnete, würde den Server übernehmen. `/admin` zeigt dann nur diesen Befehl, die Anmeldung antwortet mit 409. Das trifft Datenverzeichnisse aus Vorabversionen und Server, deren Einrichtung ein gekoppeltes Desktop-Gerät oder `zettel-server restore` geschlossen hat, bevor ein Passwort gesetzt war.

## Geräte koppeln und verwalten

Geräte koppelst und verwaltest du in der [Verwaltung im Browser](#verwaltung-im-browser) (Koppeln, Geräte). Die Desktop-App verwaltet die Geräte des Servers nicht; sie koppelt nur sich selbst. Auf der Maschine des Servers geht es auch auf der Kommandozeile, im Container mit `docker compose exec zettel` davor (bei einem neuen Server, solange die Einrichtung offen ist, außerdem im Browser, siehe oben):

```
zettel-server pair --data <Datenverzeichnis>
```

- **Was erscheint:** ein QR-Code mit Adresse, Einmal-Code und Fingerabdruck des Zertifikats, darunter dasselbe als Text.
- **Code:** zehn Minuten gültig, nur einmal verwendbar.
- **Koppeln:** In der Handy-App unter Mehr → Koppeln den QR-Code scannen. Sie vertraut danach genau diesem Zertifikat und bekommt ein eigenes Token.
- **Desktop-Gerät:** Die Verwaltung erzeugt für die Desktop-App einen Link, die Kommandozeile mit `--role desktop`. Die Handy-Rolle darf nur die Handy-Schnittstelle benutzen. Ein Desktop-Gerät darf auch Dateien des Dokumente- und Cache-Ordners herunterladen (PDF ansehen, mailen, Exporte); `cache/archives/` und `cache/pdf-preview/` leert der Server beim Start und Beenden, eine Export-Datei löscht er nach dem vollständigen Senden. Dazu zählen auch die Sicherungsdateien in `documents/Backups/`; `zettel.db` und `state/` liefert er nie, und überhaupt nur Dateien der Arten PDF, XML, ZIP und Bild (eine Datenbankkopie im Cache bleibt also, wo sie ist). Die Verwaltung (Geräte, Koppeln, Backups, Passwort) kann ein Desktop-Gerät nicht aufrufen.
- **Desktop-App:** Einstellungen → Zettel Server. Dort koppelt sie sich mit dem Link aus der Verwaltung (oder aus `pair --role desktop`) und wechselt unter „Lokal oder verbunden“ die Betriebsart (wirksam nach einem Neustart; ohne Kopplung bleibt sie lokal); verbunden zeigt die Seitenleiste den Server mit seinem Zustand (Verbunden, Nicht erreichbar, Gesperrt, Nicht gekoppelt). Dieselben Einstellungen lösen die Kopplung wieder; Geräte sperren, umbenennen und entfernen geht dort nicht, nur in der Verwaltung des Servers im Browser.

Gekoppelte Geräte anzeigen und ein verlorenes Gerät sperren (sein Token gilt dann sofort nicht mehr); in der Verwaltung unter Geräte, oder:

```
zettel-server devices --data <Datenverzeichnis>
zettel-server devices --data <Datenverzeichnis> --lock <Kennung>
zettel-server devices --data <Datenverzeichnis> --unlock <Kennung>
```

Die Kommandozeile spricht mit dem laufenden Server über die Steuerung auf `127.0.0.1` (Port 8421, nur API, keine Seite; im Container nur dort erreichbar, daher `docker exec`). Sie ist kein Weg für den Browser.

**Fehlversuche:** Falsche Codes oder Tokens sind auf zehn je Adresse in 15 Minuten begrenzt, danach antwortet der Server eine Weile mit 429. Gekoppelte Geräte mit gültigem Token sind davon nicht betroffen. Die Anmeldung der Verwaltung hat einen eigenen Zähler.

**Gesperrte Desktop-App:** Die verbundene Desktop-App erreicht ihren Server dann nicht mehr und sagt das mit einem Hinweis über den Seiten (nichts wird gespeichert oder geöffnet). Sie fragt nicht von selbst nach, weil jede Anfrage eines gesperrten Geräts als Fehlversuch zählt; „Erneut prüfen“ fragt einmal. Mit „Entsperren“ in der Verwaltung oder `devices --unlock` geht sie ohne weiteres wieder; mit einem neuen Code kann sie auch neu koppeln. Ist der Server nur nicht erreichbar, versucht die App es alle paar Sekunden von selbst.

## Wie das Handy den Server erreicht

Die Verbindung ist immer verschlüsselt (TLS). Wie der Server erreichbar ist, entscheidest du.

### Heimnetz

Der einfachste Weg: Server und Handy im selben WLAN. Die Verwaltung im Browser erreichst du dort von jedem Rechner im Heimnetz.

- **Adresse:** Der Server rät die Adresse für den QR-Code unter den Netzwerkadressen der Maschine und nennt beim Start alle Kandidaten. Virtuelle Adapter (Hyper-V, WSL, Docker, VPN) sehen aus wie jedes andere Netz. Gib deshalb die Adresse fest vor, am besten eine feste IP oder einen Namen im Heimnetz: bei der Einrichtung im Browser oder mit `--public-url` (in der Compose-Datei als `command:`, siehe [Starten](#starten)):

  ```
  command: ["serve", "--data", "/data", "--public-url", "https://192.168.1.10:8420"]
  ```

- **Port:** Veröffentliche den Port nur auf der Adresse des Hosts im Heimnetz (`"192.168.1.10:8420:8420"`), nicht auf allen Netzwerkkarten; Docker umgeht dabei ufw und firewalld (siehe [Container](#container)).

- **Unterwegs:** Außerhalb des WLANs erreicht das Handy den Server so nicht. Was es unterwegs erfasst, wartet im Ausgangskorb und geht beim nächsten Kontakt raus.

### VPN

Für den Zugriff von unterwegs, ohne den Server ins Internet zu stellen:

- **Einrichtung:** Server und Handy kommen ins selbe VPN (WireGuard, Tailscale oder das VPN deines Routers). `--public-url` nennt die Adresse des Servers im VPN, etwa `https://100.64.0.5:8420`.
- **Zertifikat:** Das eigene Zertifikat bleibt, ein öffentlicher DNS-Name ist nicht nötig.
- **Nur im VPN hören:** Soll der Server nur dort erreichbar sein, veröffentliche den Port nur auf der VPN-Adresse des Hosts (`"100.64.0.5:8420:8420"`). Die Verwaltung im Browser nimmt Adressen aus `100.64.0.0/10` an.

### Reverse Proxy

Mit einem eigenen Namen und einem echten Zertifikat (etwa Let's Encrypt) steht ein Reverse Proxy vor dem Server:

- **Rollen:** Der Server spricht HTTP nur auf `127.0.0.1`, der Proxy macht TLS.
- **Prüfung:** Die Apps prüfen das Zertifikat dann wie ein Browser; im QR-Code steht kein Fingerabdruck.
- **Einrichtung und Verwaltung:** Der Link im Protokoll trägt die Adresse aus `--public-url`; der Proxy muss `/setup`, `/admin`, `/assets` und `/api` (also `/api/setup` und `/api/admin`) an den Server weiterreichen (die Beispiele unten leiten alles weiter). Er darf die Kopfzeilen `Cookie`, `X-Zettel-Admin-CSRF` und `X-Zettel-Setup*` (`X-Zettel-Setup`, `X-Zettel-Setup-Session`) nicht protokollieren: Mit den ersten hätte ein Leser des Proxy-Protokolls die Einrichtung, mit Cookie und CSRF-Kopf die Sitzung der Verwaltung. Das Standardformat `combined` von nginx nennt sie nicht, und Caddy schreibt ohne die Direktive `log` kein Zugriffsprotokoll; wer ein eigenes Format mit `$http_cookie` oder `$http_x_zettel_…` oder Kopfzeilen im Protokoll nutzt, nimmt sie heraus. Die Verwaltung bleibt zu, bis du `--admin-from-anywhere` setzt (siehe [Wer die Verwaltung erreicht](#wer-die-verwaltung-erreicht)).

```
zettel-server serve --data <Datenverzeichnis> --behind-proxy --port 8420 --public-url https://zettel.example.de
```

Caddy:

```
zettel.example.de {
	reverse_proxy 127.0.0.1:8420
}
```

nginx (Ausschnitt; `location /` leitet auch `/setup`, `/admin`, `/assets` und `/api` weiter):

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

# Verwaltung im Browser: Backup hochladen und Wiederherstellen, wie oben
location = /api/admin/backups/upload {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 8g;
    proxy_request_buffering off;
}
location = /api/admin/restore {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 3600s;
}
```

- **`X-Forwarded-For`:** Der Proxy muss die Adresse des Clients anhängen (Caddy tut das von sich aus). Der Server begrenzt Fehlversuche nach dem letzten Eintrag und prüft danach, ob ein Client die Verwaltung erreichen darf. Fehlt der Kopf, teilen sich alle Clients beim Koppeln eine Grenze (das gilt weiter), und die Verwaltung antwortet mit 403: Sie bleibt im Zweifel zu, statt jeden als lokal zu behandeln.
- **Vertrauen in `X-Forwarded-For`:** Im Proxy-Betrieb glaubt der Server dem Kopf jeder Verbindung zu `127.0.0.1:8420`. Mit `--network host` erreicht jeder Prozess auf dem Host diesen Port und kann eine beliebige Adresse behaupten: Er kommt damit an der Beschränkung der Verwaltung vorbei, verteilt Fehlversuche auf erfundene Adressen und kann die Bindung einer Sitzung an ihre Adresse umgehen. Der Proxy-Betrieb mit Host-Netz setzt deshalb einen Host voraus, dessen Benutzer und Container du vertraust (einen, der dir allein gehört). Auf einem gemeinsam genutzten Host nimm den TLS-Betrieb mit veröffentlichtem Port.
- **Größe der Belege:** Belege und Dateien, die die Desktop-App hochlädt, dürfen bis 25 MB groß sein, nginx begrenzt Anfragen ohne `client_max_body_size` auf 1 MB.
- **Backup auf der Einrichtungsseite und in der Verwaltung:** Statt `26m` brauchen `/api/setup/backup` und `/api/admin/backups/upload` `client_max_body_size 8g`, sonst weist nginx jedes größere Backup mit 413 ab. `proxy_request_buffering off` leitet den Upload durch, statt ihn erst ganz auf die Platte des Proxys zu schreiben: Sonst stünden bis zu 8 GB zusätzlich dort, und die Prüfungen des Servers (Größe, freier Platz) kämen erst nach dem Upload. `/api/setup/restore` und `/api/admin/restore` antworten erst, wenn das Einspielen fertig ist, bei vielen Belegen nach Minuten: `proxy_read_timeout` dafür anheben, sonst antwortet nginx nach 60 Sekunden mit 504, obwohl der Server weiter einspielt (der Bericht steht dann im Protokoll). Caddy hat keine dieser Grenzen.
- **Änderungsmeldungen:** Der Server hält eine Abfrage der Desktop-App nach Änderungen bis zu 25 Sekunden offen; der Proxy sollte deshalb mindestens 30 Sekunden auf eine Antwort warten. nginx wartet von sich aus 60 Sekunden (`proxy_read_timeout`, wer ihn senkt, nicht unter `30s`), Caddy ohne Grenze. Wartet der Proxy kürzer als 25 Sekunden, bricht er jede Abfrage ab, in der sich nichts ändert (nginx antwortet dann 504, ein anderer Proxy vielleicht 408). Die App fragt nach jedem Abbruch erst nach einer Pause wieder, die bis auf eine Minute wächst; weil der Server dabei erreichbar bleibt, kürzt nichts diese Pause: Änderungen kommen dann bis zu gut eine Minute später an, und jeder Abbruch steht als Zeile im Protokoll. Hat die App dagegen bemerkt, dass der Server nicht erreichbar war (sie prüft dann alle 5 Sekunden), fragt sie nach Änderungen, sobald sie ihn wieder erreicht, nicht erst nach der Pause; einen kurzen Ausfall, den sie nicht bemerkt hat, holt erst die Pause nach. Verloren geht keine Änderung, die nächste Antwort nennt alle seit der letzten.
- **Steuerung der Kommandozeile:** Der Port 8421 gehört nicht in den Proxy.

### Im Internet

Der Server ist so gebaut, als stünde er im öffentlichen Netz: kein Zugriff ohne Token, kein Klartext, begrenzte Fehlversuche, geprüfte Uploads, und die Verwaltung nur mit Passwort und aus dem eigenen Netz. Trotzdem ist ein VPN der ruhigere Weg.

- **Portfreigabe:** Veröffentliche Port 8420 nicht ins Internet, wenn sich das vermeiden lässt (unter Docker Desktop und bei IPv6 über eine IPv4-Bridge schützt die Adressbeschränkung der Verwaltung dort nicht, siehe oben). Wer den Server per Portfreigabe oder Reverse Proxy öffentlich erreichbar macht, hält ihn aktuell und sieht ins Protokoll.
- **Gemieteter Server:** Hier verarbeitet der Hoster deine Geschäftsdaten (Auftragsverarbeitung nach Art. 28 DSGVO, siehe [`PRIVACY.md`](../PRIVACY.md)). Setzt du dort `--admin-from-anywhere`, schützt die Verwaltung nur ihr Passwort (mindestens 12 Zeichen, begrenzte Fehlversuche): Wähle ein langes, zufälliges.

## Container

Der Server läuft als Container (Image `ghcr.io/jonax1337/zettel-server:<version>`). Der dokumentierte Weg ist Docker Compose; `docker run` geht ebenso.

### Mit Docker Compose

Am Release liegt `zettel-server-<version>-docker-compose.yml` (auch als `server/docker-compose.yml` im Repository, dort mit dem Platzhalter `VERSION` statt der Version). Sie hat das Image in der Version des Releases, das Volume `zettel-daten` für `/data` (aus jedem Ordner dasselbe, und dasselbe wie im `docker run`-Beispiel unten), den Projektnamen `zettel`, den Port `8420:8420` und `restart: unless-stopped`, aber weder einen Befehl noch eine Adresse: Die Adresse stellst du bei der [Einrichtung im Browser](#einrichtung-im-browser) ein.

Die Datei am Release hat einen langen Namen. Lege einen eigenen Ordner an (zum Beispiel `~/zettel`) und speichere sie dort als `compose.yml`: Compose findet sie in diesem Ordner unter diesem Namen, und die kurzen Befehle unten gelten dort. Der Ordner ist auch der Ort für spätere Versionen (siehe [Aktualisieren](#aktualisieren)).

```
mkdir ~/zettel && cd ~/zettel
curl -L -o compose.yml https://github.com/jonax1337/Zettel/releases/download/v<version>/zettel-server-<version>-docker-compose.yml
docker compose up -d
docker compose logs
```

Liegt die Datei unter ihrem langen Namen vor, nennst du sie mit `-f`: `docker compose -f zettel-server-<version>-docker-compose.yml up -d`.

1. Im Protokoll steht `Einrichtung im Browser: https://<Adresse des Containers>:8420/setup#token=…`. Im Link die Adresse des Containers durch Adresse und Port des Hosts ersetzen (`https://192.168.1.10:8420/setup#token=…`) und im Browser öffnen. Den Fingerabdruck des Zertifikats, den die Warnung zeigt, mit dem aus dem Protokoll vergleichen. Stehen nach Neustarts mehrere Links im Protokoll, gilt nur der letzte (`docker compose logs` zeigt den ältesten zuerst).
2. Auf der Seite das Passwort für die Verwaltung festlegen, dann Name und Adresse eintippen. Die Adresse ist die des Hosts im Netz, die das Handy erreicht (`https://192.168.1.10:8420`), nie `localhost`; die Seite warnt davor, wenn sie dort steht. Bei Bedarf ein Backup einspielen, das Handy mit dem QR-Code koppeln, „Fertig“ und „Zur Verwaltung“.
3. Danach gibt `docker compose restart` keinen Link mehr aus; Name, Adresse, Passwort und Daten bleiben im Volume. Die Verwaltung liegt unter `https://<Adresse des Hosts>:8420/admin`. `docker compose up -d` mit einer neuen Version des Releases ersetzt den Container, nicht das Volume (siehe [Aktualisieren](#aktualisieren)).

**Koppeln, Sperren, Backup, Passwort:** Das meiste geht in der Verwaltung. Auf der Kommandozeile gehen sie über den Container; hier heißt der Dienst `zettel`:

```
docker compose exec zettel zettel-server pair --data /data
docker compose exec zettel zettel-server backup --data /data
docker compose exec zettel zettel-server admin-password --data /data
```

**Port:** `8420:8420` lässt Docker den Port auf allen Netzwerkkarten des Hosts veröffentlichen, auf einem gemieteten Server also im Internet, und das umgeht ufw und firewalld (der Hinweis steht auch als Kommentar in der Datei). Wer das nicht will, setzt vor den Port die Adresse des Hosts im Heimnetz (`"192.168.1.10:8420:8420"`). Das gilt auch für die Verwaltung: Sie liegt auf demselben Port, ist standardmäßig nur aus dem eigenen Netz erreichbar und sperrt Fremde nicht verlässlich aus, wenn Docker die Adresse des Clients verdeckt (siehe [Wer die Verwaltung erreicht](#wer-die-verwaltung-erreicht)). Hinter einem Reverse Proxy gilt der Weg mit `--network host` im nächsten Abschnitt.

### Mit docker run

```
docker run -d --name zettel --restart unless-stopped \
  -p 192.168.1.10:8420:8420 -v zettel-daten:/data \
  ghcr.io/jonax1337/zettel-server:<version> \
  serve --data /data --public-url https://<Adresse des Hosts>:8420
```

- **Adresse:** Im Container sieht der Server nur die Adresse des Containers. `--public-url` mit der Adresse, unter der Geräte den Host erreichen, ist deshalb nötig: Sonst steht im QR-Code die interne Adresse des Containers, und das Handy findet den Server nicht. Die Compose-Datei nennt keine Adresse; dort legst du sie bei der Einrichtung im Browser fest.
- **Port:** Die Beispiele binden den Port an die Adresse des Hosts im Heimnetz (`192.168.1.10`, anpassen). Ohne Adresse (`-p 8420:8420`) veröffentlicht Docker ihn auf allen Netzwerkkarten des Hosts, auf einem gemieteten Server also im Internet, und umgeht dabei ufw und firewalld.
- **Hinter einem Reverse Proxy:** `--behind-proxy` hört nur auf `127.0.0.1`, im Container also nur im Container. Unter Linux teilt `--network host` das Netz des Hosts, dann erreicht der Proxy den Server auf `127.0.0.1:8420`: `docker run -d --name zettel --network host -v zettel-daten:/data ghcr.io/jonax1337/zettel-server:<version> serve --data /data --behind-proxy --port 8420 --public-url https://zettel.example.de`. Die Steuerung der Kommandozeile liegt dann auf `127.0.0.1:8421` des Hosts; sie ist reine API und gehört nicht in den Proxy. Mit `--network host` erreicht jeder Prozess des Hosts auch den Port des Servers und kann `X-Forwarded-For` setzen (siehe „Vertrauen in `X-Forwarded-For`“ oben): nur auf einem Host für dich allein.
- **Daten:** Das Datenverzeichnis ist das Volume `/data`.
- **Benutzer:** Der Server läuft als Benutzer 10001. Bei einem Bind-Mount statt eines Volumes muss der Ordner diesem Benutzer gehören (`chown 10001 <Ordner>`).
- **Kommandozeile:** Die Steuerung des Servers (`127.0.0.1:8421`) liegt *im* Container und ist vom Host aus nicht erreichbar. Koppeln, Sperren, Backup und das Zurücksetzen des Passworts gehen über `docker exec`; die Verwaltung im Browser braucht das nicht:

  ```
  docker exec zettel zettel-server pair --data /data
  docker exec zettel zettel-server devices --data /data --lock <Kennung>
  docker exec zettel zettel-server admin-password --data /data
  ```

- **Stoppen:** `docker stop` beendet den Server sauber.

## Autostart

Der Container startet nach einem Absturz oder einem Neustart des Rechners von selbst, solange `restart: unless-stopped` gilt (die Compose-Datei und das `docker run`-Beispiel setzen es) und der Docker-Dienst beim Start des Rechners läuft; unter Linux mit `systemctl enable docker`. Nach `docker compose stop` oder `docker stop` bleibt er aus, bis du ihn wieder startest. Einen eigenen Dienst, eine Aufgabe oder ein Startobjekt für den Server gibt es nicht.

## Backup

Der Server macht Backups seines Datenbestands im Format der Desktop-App: eine ZIP-Datei mit der Datenbank und den Belegen, im Ordner `documents/Backups`. Ein Backup der Desktop-App lässt sich auf dem Server einspielen und umgekehrt, auch ein verschlüsseltes (mit seinem Passwort). In der Verwaltung im Browser (Backups) erstellst du eines, lädst es herunter, lädst eines hoch und spielst es ein; dasselbe geht auf der Kommandozeile.

**Automatisch:** Der Server schaut beim Start und dann jede Stunde, ob ein Backup fällig ist, und legt es als `auto-mon.zip` … `auto-sun.zip` ab, je Wochentag eine Datei; die nächste Woche überschreibt sie, es bleiben also sieben Stände. Wie oft, bestimmt die Einstellung „Auto-Backup“ (Einstellungen, Daten und Backup, in Tagen) im Datenbestand des Servers, die eine mit dem Server verbundene Desktop-App ändert; steht sie auf 0, so wie sie anfangs ist, macht der Server **täglich** eins. Abschalten: `zettel-server serve … --no-auto-backup`. Die Backups sind nicht verschlüsselt und liegen im Datenverzeichnis, das nur der Benutzer des Servers lesen darf; sie belegen so viel Platz wie Datenbank und Belege zusammen, siebenmal.

**Von Hand:** In der Verwaltung unter Backups („Backup jetzt erstellen“, „Herunterladen“, Wiederherstellen). Auf der Kommandozeile, im Container mit `docker compose exec zettel` davor:

```
zettel-server backups --data <Datenverzeichnis>
zettel-server backup --data <Datenverzeichnis>
zettel-server restore --data <Datenverzeichnis> --file <Backup aus dem Backup-Ordner | Pfad>
```

`backups` listet die Dateien, `backup` legt jetzt eine als `manual-<Zeit>.zip` an. Die Verwaltung im Browser spielt über denselben Ablauf ein wie `restore`; sie verlangt dafür zusätzlich das Passwort der Verwaltung und, bei einem verschlüsselten Backup, das des Backups. `restore` ersetzt den **ganzen Datenbestand** durch das Backup (`--file`: der Name aus `backups` oder ein Pfad; ein verschlüsseltes Backup braucht sein Passwort in der Umgebungsvariable `ZETTEL_BACKUP_PASSWORD`). Das läuft bei laufendem Server: Er hält Anfragen mit einer Meldung an (Handy und Desktop-App versuchen es später noch einmal), prüft das Backup und bringt es auf das Schema dieses Servers, sichert den jetzigen Stand als `pre-restore-<Zeit>.zip`, tauscht die Datenbank (die bisherige bleibt als `zettel.db.bak` daneben) und die Belege und nimmt dann wieder Anfragen an. Der Befehl wartet, bis der Server fertig ist, auch wenn das bei vielen Belegen dauert. Wird der Server mittendrin beendet, spielt der nächste Start das Backup fertig ein, sofern der Stand davor schon gesichert war; sonst verwirft er die Vorbereitung (steht im Protokoll), und der Datenbestand bleibt, wie er war. Scheitert das Einspielen beim Start (etwa weil ein anderes Programm `zettel.db` geöffnet hält), verwirft er die Vorbereitung ebenfalls und startet mit dem vorhandenen Datenbestand; ein späterer Start spielt das alte Backup also nicht über das, was inzwischen dazukam. Dann `restore` noch einmal aufrufen. Geräte bleiben gekoppelt, denn `state/` gehört nicht zum Backup. Ein Backup, das neuer ist als dieser Server, wird abgelehnt; dann zuerst den Server aktualisieren. Danach nennt `restore` das Schema des Backups, legt ein Backup, das du als Pfad angegeben hast, zuerst als `import-<Zeit>.zip` in den Backup-Ordner und spielt es von dort ein (`zettel-host` liest ein Backup nur aus dem Datenbestand) und prüft die Siegel der Rechnungen (siehe Umzug). Lehnt der Server das Backup ab oder scheitert das Einspielen, bevor der Datenbestand ersetzt ist, entfernt er die Kopie wieder; ist er ersetzt, bleibt sie, auch wenn danach etwas scheitert. Wird der Server beendet, bevor der Stand davor gesichert ist, bleibt die Kopie in der Liste, obwohl der nächste Start die Vorbereitung verwirft; dann darfst du sie löschen. Scheitert die Kopie selbst (etwa bei voller Platte), steht eine Warnung im Protokoll und in der Ausgabe von `restore`, und der Server liest das Backup dort, wo es liegt; das gelingt nur, wenn es im Datenbestand liegt (Dokumente oder `cache/`), sonst lehnt er es ab und nennt beide Gründe. Ein Link im Backup-Ordner, der nach außerhalb zeigt, gilt als außerhalb: `restore` lehnt ihn ab (422). Eine verbundene Desktop-App legt vor dem Löschen im Gefahrenbereich ihr Sicherheits-Backup hier als `pre-wipe-<Zeit>.zip` an (in der Liste als „andere“); gelingt das nicht, löscht sie nichts. `manual-`, `pre-restore-`, `pre-wipe-` und `import-` löscht niemand für dich. Im Begleitbetrieb (nicht unterstützt) macht und spielt die Desktop-App die Backups, der Server nicht.

Das Backup deckt Datenbank und Belege ab. Willst du den ganzen Server sichern, nimm das Datenverzeichnis:

- **Bei gestopptem Container:** das Verzeichnis kopieren, an einen getrennten Ort; bei einem Volume etwa mit `docker run --rm -v zettel-daten:/data -v "$PWD":/sicherung alpine tar czf /sicherung/zettel-daten.tgz -C /data .`. Liegen `zettel.db-wal` und `zettel.db-shm` neben der Datenbank, gehören sie dazu.
- **Im laufenden Betrieb:** Die Datenbank mit SQLite sichern statt die Datei zu kopieren, die gerade geschrieben wird: `sqlite3 <daten>/zettel.db ".backup '<Ziel>/zettel.db'"` (bequemer ist ein Backup des Servers). Dazu `documents/` und `state/` kopieren.
- **Was dazugehört, auch wenn `zettel-server backup` es nicht enthält:** `state/` mit Zertifikat, Geräten und dem Passwort der Verwaltung. Ohne sie bekommt ein wiederhergestellter Server ein neues Zertifikat, jedes Gerät muss neu gekoppelt werden, und es gibt kein Passwort mehr (dann hilft `admin-password`).
- **Schutz:** `state/tls/key.pem` ist der private Schlüssel des Servers, `state/devices.json` hält die Hashes der Geräte-Tokens, `state/admin-password.json` den Hash des Verwaltungspassworts. Ein Backup mit `state/` gehört deshalb verschlüsselt oder an einen Ort, auf den nur du zugreifst, wie die Geschäftsdaten selbst. `state/admin.json` entsteht bei jedem Start neu und braucht kein Backup, `state/admin-events.json` ist nur das Protokoll der Verwaltung.
- **Begleitbetrieb (nicht unterstützt):** Datenbank und Belege gehören dann der Desktop-App und sind Teil von deren Backup; hier sicherst du nur `state/`.

Die Aufbewahrungspflichten für Belege (siehe [`COMPLIANCE.md`](../COMPLIANCE.md)) gelten für das Datenverzeichnis wie für die Daten der Desktop-App.

## Umzug

Datenbestand und Belege ziehen mit einem Backup um, von der Desktop-App zum Server und zurück. Einen eigenen Weg über das Netz gibt es dafür nicht: Du trägst die ZIP-Datei selbst hinüber. Ziehe auf ein Programm desselben oder eines neueren Release um; ein Backup, dessen Datenbank neuer ist als das Programm, das es einspielt, wird abgelehnt, bevor sich etwas ändert.

### Von der Desktop-App zum Server

Bei einem neuen Server geht es im Browser: Schritt 3 der [Einrichtung im Browser](#einrichtung-im-browser) nimmt die ZIP-Datei an und spielt sie ein; die Schritte 2 und 3 unten entfallen. Bei einem Server, dessen Einrichtung abgeschlossen ist, nimmt die [Verwaltung im Browser](#verwaltung-im-browser) sie an (Backups → ZIP-Datei hochladen → Wiederherstellen, mit dem Passwort der Verwaltung); auch dann entfallen die Schritte 2 und 3 unten.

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

1. In der Verwaltung unter Backups „Backup jetzt erstellen“ und „Herunterladen“. Auf der Kommandozeile `zettel-server backup --data <Datenverzeichnis>` (im Container `docker exec zettel zettel-server backup --data /data`); die Datei liegt dann als `manual-<Zeit>.zip` in `documents/Backups`. Ein automatisches Backup (`auto-…zip`) geht ebenso, wenn es frisch genug ist.
2. Die Datei auf den Rechner der App bringen: der Download der Verwaltung liegt dort schon, aus dem Container kopierst du sie mit `docker cp zettel:/data/documents/Backups/<Datei> .`.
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

Nicht mit kommen der Ordner `Backups/`, `state/` des Servers (Geräte, Zertifikat, Passwort der Verwaltung) und die Merker der App außerhalb der Datenbank (Update-Kanal, Suchverlauf). Die App sichert den Datenbestand, der gerade aktiv ist (Standard, Sandbox oder ein eigener Mandant); ein anderer Mandant zieht mit seinem eigenen Backup um. Ein Backup einer Version vor 0.30 bringt weder Logo noch `Eingang/` mit und nennt seinen Dokumente-Ordner nicht; seine Zeilen stellt der Server um, wenn ihre Datei nicht unter seinem `documents/` liegt, die App, wenn sie fehlt.

## Aktualisieren

Vorher ein Backup anlegen (Verwaltung → Backups → „Backup jetzt erstellen“ und „Herunterladen“). Ein älterer Server startet nicht auf einer Datenbank, die ein neuerer migriert hat. Aktualisiert wird mit Compose, im Ordner mit der `compose.yml`:

1. Backup anlegen und aus der Verwaltung herunterladen, oder auf der Kommandozeile: `docker compose exec zettel zettel-server backup --data /data` nennt die Datei, `docker cp zettel-zettel-1:/data/documents/Backups/<Datei> .` kopiert sie heraus (der Containername steht in `docker compose ps`).
2. Die Datei des neuen Release in denselben Ordner laden, wieder als `compose.yml` (sie ersetzt die alte): `curl -L -o compose.yml https://github.com/jonax1337/Zettel/releases/download/v<neue Version>/zettel-server-<neue Version>-docker-compose.yml`. Hast du `command:` oder einen anderen Port in die Datei geschrieben, übernimmst du das in die neue.
3. `docker compose up -d` zieht das Image der neuen Version und ersetzt den Container; das Volume `zettel-daten` bleibt, der Server migriert beim Start. Einen Einrichtungslink gibt er nicht aus, weil die Einrichtung abgeschlossen ist; Passwort und Geräte bleiben.

Ohne Compose: das Image der neuen Version laden (`docker pull` oder `docker load`) und den Container mit demselben Volume neu anlegen.

## Begleitbetrieb (Vorschau, nicht unterstützt)

**Nicht unterstützt.** Der Server läuft nur als Container, und die Datenbank einer Desktop-App von einem Windows- oder macOS-Rechner per Bind-Mount in einen Linux-Container zu legen ist nicht verlässlich. Die Beschreibung bleibt stehen, bis die Betriebsart entschieden ist.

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
