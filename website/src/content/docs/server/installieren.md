---
title: Server installieren
description: So lädst du den Zettel Server herunter, startest ihn als Container mit Docker Compose oder docker run und richtest Datenverzeichnis und Autostart ein.
sidebar:
  order: 2
---

Der Zettel Server läuft als Docker-Container auf einem Rechner, den du selbst betreibst. Diese Seite zeigt, wie du ihn herunterlädst, startest und dauerhaft laufen lässt. Danach geht es mit der [Einrichtung im Browser](/Zettel/server/einrichten/#einrichtung-im-browser) weiter.

:::note
Du brauchst einen Rechner mit Docker (einem Programm, das Anwendungen als abgeschlossene Pakete, sogenannte Container, startet), zum Beispiel ein NAS, einen kleinen Server zu Hause oder einen gemieteten Server. Dieser Rechner heißt in dieser Doku auch „Host“. Was der Server ist und wofür du ihn brauchst, steht im [Überblick](/Zettel/server/ueberblick/).
:::

## Herunterladen

Jedes Release auf GitHub hat den Server in derselben Version wie die Desktop-App, als Container-Image und Compose-Datei:

| Was | Datei |
|---|---|
| Container (Linux x86-64) | `ghcr.io/jonax1337/zettel-server:<version>`, auch als `zettel-server-<version>-image-linux-x86_64.tar.gz` im Release (für `docker load`) |
| Compose-Datei | `zettel-server-<version>-docker-compose.yml` ([Mit Docker Compose](/Zettel/server/installieren/#mit-docker-compose)) |

Archive für Windows, macOS oder Linux gibt es nicht, und der Installer der Desktop-App bringt keinen Server mit: Der Server braucht einen Rechner mit Docker.

Das Image bringt alles mit, was der Server braucht: den Server samt Weboberfläche für Einrichtung und Verwaltung, die PDF- und E-Rechnungs-Erzeugung, die Prüfung von E-Rechnungen und die Lizenzen. Du musst nichts davon zusätzlich installieren, auch kein Node.js, Python oder Java. Was genau im Image liegt, steht unter [Für Administratoren](/Zettel/server/installieren/#für-administratoren).
Server und Desktop-App müssen aus demselben Release stammen, sobald sie dieselbe Datenbank sehen ([Begleitbetrieb](/Zettel/server/aktualisieren/#begleitbetrieb-vorschau-nicht-unterstützt), nicht unterstützt) oder die App mit dem Server verbunden arbeitet. Der Server lehnt ein anderes Schema beim Start ab.

**Prüfsumme:** Die SHA-256-Prüfsumme jeder Datei am Release zeigt GitHub auf der Release-Seite neben dem Download. Vergleiche sie vor dem `docker load`: unter Linux `sha256sum <Datei>`, unter macOS `shasum -a 256 <Datei>`, unter Windows `Get-FileHash <Datei>`. Das Image von GHCR trägt die Version als Tag.

## Container

Der Server läuft als Container (Image `ghcr.io/jonax1337/zettel-server:<version>`). Der dokumentierte Weg ist Docker Compose; `docker run` geht ebenso.

### Mit Docker Compose

Am Release liegt `zettel-server-<version>-docker-compose.yml` (auch als `server/docker-compose.yml` im Repository, dort mit dem Platzhalter `VERSION` statt der Version). Sie hat das Image in der Version des Releases, das Volume `zettel-daten` für `/data` (ein von Docker verwalteter Speicher, in dem die Daten außerhalb des Containers liegen und ein Update überstehen; aus jedem Ordner dasselbe, und dasselbe wie im `docker run`-Beispiel unten), den Projektnamen `zettel`, den Port `8420:8420` und `restart: unless-stopped`, aber weder einen Befehl noch eine Adresse: Die Adresse stellst du bei der [Einrichtung im Browser](/Zettel/server/einrichten/#einrichtung-im-browser) ein.

Die Datei am Release hat einen langen Namen. Lege einen eigenen Ordner an (zum Beispiel `~/zettel`) und speichere sie dort als `compose.yml`: Compose findet sie in diesem Ordner unter diesem Namen, und die kurzen Befehle unten gelten dort. Der Ordner ist auch der Ort für spätere Versionen (siehe [Aktualisieren](/Zettel/server/aktualisieren/)).

```
mkdir ~/zettel && cd ~/zettel
curl -L -o compose.yml https://github.com/jonax1337/Zettel/releases/download/v<version>/zettel-server-<version>-docker-compose.yml
docker compose up -d
docker compose logs
```

Liegt die Datei unter ihrem langen Namen vor, nennst du sie mit `-f`: `docker compose -f zettel-server-<version>-docker-compose.yml up -d`.

1. Im Protokoll steht `Einrichtung im Browser: https://<Adresse des Containers>:8420/setup#token=…`. Ersetze im Link die Adresse des Containers durch Adresse und Port des Hosts (`https://192.168.1.10:8420/setup#token=…`) und öffne ihn im Browser. Vergleiche den Fingerabdruck des Zertifikats, den die Warnung zeigt, mit dem aus dem Protokoll (wie du ihn im Browser findest, steht unter [Einrichtung im Browser](/Zettel/server/einrichten/#einrichtung-im-browser) beim Punkt „Zertifikat“). Stehen nach Neustarts mehrere Links im Protokoll, gilt nur der letzte (`docker compose logs` zeigt den ältesten zuerst).
2. Lege auf der Seite das Passwort für die Verwaltung fest, dann tippe Name und Adresse ein. Die Adresse ist die des Hosts im Netz, die das Handy erreicht (`https://192.168.1.10:8420`), nie `localhost`; die Seite warnt davor, wenn sie dort steht. Spiele bei Bedarf ein Backup ein, koppele das Handy mit dem QR-Code und wähle „Fertig“ und „Zur Verwaltung“.
3. Danach gibt `docker compose restart` keinen Link mehr aus; Name, Adresse, Passwort und Daten bleiben im Volume. Die Verwaltung liegt unter `https://<Adresse des Hosts>:8420/admin`. `docker compose up -d` mit einer neuen Version des Releases ersetzt den Container, nicht das Volume (siehe [Aktualisieren](/Zettel/server/aktualisieren/)). Die Datei enthält auch den Dienst `selbst-update` für das [Selbst-Update](/Zettel/server/aktualisieren/#selbst-update-compose-einschaltbar); er startet nur, wenn du ihn mit `COMPOSE_PROFILES=selbst-update` in einer `.env` einschaltest, sonst läuft nur der Server.

**Koppeln, Sperren, Backup, Passwort:** Das meiste geht in der Verwaltung. Auf der Kommandozeile gehen sie über den Container; hier heißt der Dienst `zettel`:

```
docker compose exec zettel zettel-server pair --data /data
docker compose exec zettel zettel-server backup --data /data
docker compose exec zettel zettel-server admin-password --data /data
```

**Port:** `8420:8420` lässt Docker den Port auf allen Netzwerkkarten des Hosts veröffentlichen, auf einem gemieteten Server also im Internet, und das umgeht ufw und firewalld (der Hinweis steht auch als Kommentar in der Datei). Wer das nicht will, setzt vor den Port die Adresse des Hosts im Heimnetz (`"192.168.1.10:8420:8420"`). Das gilt auch für die Verwaltung: Sie liegt auf demselben Port, ist standardmäßig nur aus dem eigenen Netz erreichbar und sperrt Fremde nicht verlässlich aus, wenn Docker die Adresse des Clients verdeckt (siehe [Wer die Verwaltung erreicht](/Zettel/server/einrichten/#wer-die-verwaltung-erreicht)). Hinter einem Reverse Proxy (einem Vorschaltserver, siehe [Erreichbarkeit](/Zettel/server/netzwerk/#reverse-proxy)) gilt der Weg mit `--network host` im nächsten Abschnitt.

### Mit docker run

```
docker run -d --name zettel --restart unless-stopped \
  -p 192.168.1.10:8420:8420 -v zettel-daten:/data \
  ghcr.io/jonax1337/zettel-server:<version> \
  serve --data /data --public-url https://<Adresse des Hosts>:8420
```

- **Adresse:** Im Container sieht der Server nur die Adresse des Containers. `--public-url` mit der Adresse, unter der Geräte den Host erreichen, ist deshalb nötig: Sonst steht im QR-Code die interne Adresse des Containers, und das Handy findet den Server nicht. Die Compose-Datei nennt keine Adresse; dort legst du sie bei der Einrichtung im Browser fest.
- **Port:** Die Beispiele binden den Port an die Adresse des Hosts im Heimnetz (`192.168.1.10`, anpassen). Ohne Adresse (`-p 8420:8420`) veröffentlicht Docker ihn auf allen Netzwerkkarten des Hosts, auf einem gemieteten Server also im Internet, und umgeht dabei ufw und firewalld.
- **Hinter einem Reverse Proxy:** `--behind-proxy` hört nur auf `127.0.0.1`, im Container also nur im Container. Unter Linux teilt `--network host` das Netz des Hosts, dann erreicht der Proxy den Server auf `127.0.0.1:8420`: `docker run -d --name zettel --network host -v zettel-daten:/data ghcr.io/jonax1337/zettel-server:<version> serve --data /data --behind-proxy --port 8420 --public-url https://zettel.example.de`. Die Steuerung der Kommandozeile liegt dann auf `127.0.0.1:8421` des Hosts; sie ist reine API und gehört nicht in den Proxy. Mit `--network host` erreicht jeder Prozess des Hosts auch den Port des Servers und kann `X-Forwarded-For` setzen (siehe „Vertrauen in `X-Forwarded-For`“ unter [Reverse Proxy](/Zettel/server/netzwerk/#reverse-proxy)): nur auf einem Host für dich allein.
- **Daten:** Das Datenverzeichnis ist das Volume `/data`.
- **Benutzer:** Der Server läuft als Benutzer 10001. Bei einem Bind-Mount (ein Ordner des Hosts, der statt eines Volumes in den Container eingebunden wird) muss der Ordner diesem Benutzer gehören (`chown 10001 <Ordner>`).
- **Kommandozeile:** Die Steuerung des Servers (`127.0.0.1:8421`) liegt *im* Container und ist vom Host aus nicht erreichbar. Koppeln, Sperren, Backup und das Zurücksetzen des Passworts gehen über `docker exec`; die Verwaltung im Browser braucht das nicht:

  ```
  docker exec zettel zettel-server pair --data /data
  docker exec zettel zettel-server devices --data /data --lock <Kennung>
  docker exec zettel zettel-server admin-password --data /data
  ```

- **Stoppen:** `docker stop` beendet den Server sauber.

## Starten

Der Server läuft als Container: Das Image startet `zettel-server serve --data /data`, das Datenverzeichnis ist das Volume `/data`. Der kürzeste Weg ist die Compose-Datei ([Mit Docker Compose](/Zettel/server/installieren/#mit-docker-compose)); ein Aufruf mit `docker run` steht unter [Mit docker run](/Zettel/server/installieren/#mit-docker-run).

Beim ersten Start legt der Server das Datenverzeichnis an, migriert die Datenbank und erzeugt (außer mit `--behind-proxy`) ein eigenes TLS-Zertifikat. Er hört im Container auf allen IPv4-Adressen auf Port **8420** (HTTPS) und schreibt sein Protokoll auf die Standardausgabe (`docker compose logs`). Was darin steht, beschreibt der Abschnitt [Protokoll](/Zettel/server/installieren/#protokoll) unter „Für Administratoren“.

Die Optionen gehören hinter `serve`; mit Compose setzt du sie über `command:` (der Befehl ersetzt den Vorgabebefehl des Images ganz, `["serve", "--data", "/data", …]`):

| Option | Bedeutung |
|---|---|
| `--port <Port>` | Port für Geräte und die Verwaltung im Browser, Vorgabe 8420 |
| `--listen <Adresse>` | nur auf dieser Adresse hören, Vorgabe `0.0.0.0` (alle IPv4-Adressen); im Container meist unnötig, den Port bindest du mit `ports:` |
| `--public-url https://<Adresse>:<Port>` | die Adresse, die Geräte benutzen; sonst rät der Server sie (siehe [Heimnetz](/Zettel/server/netzwerk/#heimnetz)) |
| `--behind-proxy` | HTTP nur auf `127.0.0.1` für einen Reverse Proxy, verlangt `--public-url`, schließt `--listen` aus |
| `--no-auto-backup` | schaltet das automatische Backup des Servers ab, siehe [Backup](/Zettel/server/backup-und-umzug/#backup) |
| `--admin-from-anywhere` | erlaubt die Verwaltung im Browser auch von Adressen außerhalb des eigenen Netzes, siehe [Wer die Verwaltung erreicht](/Zettel/server/einrichten/#wer-die-verwaltung-erreicht) |
| `--admin-port <Port>` | Port der Steuerung für die Kommandozeile auf `127.0.0.1` (nur API, keine Seite), Vorgabe 8421 |
| `--zettel-host <Pfad>` | `zettel-host` an anderer Stelle |
| `--db <Datei> --documents <Ordner>` | Begleitbetrieb, **nicht unterstützt**, siehe [Begleitbetrieb](/Zettel/server/aktualisieren/#begleitbetrieb-vorschau-nicht-unterstützt) |

Beenden mit `docker compose stop` oder `docker stop <Container>`; beides schickt `SIGTERM`, der Server beendet sich sauber und nimmt `zettel-host` mit. Läuft der Container mit `restart: unless-stopped`, startet Docker ihn nach einem Absturz oder einem Neustart des Docker-Dienstes wieder, nach einem Stopp von Hand nicht.

## Autostart

Der Container startet nach einem Absturz oder einem Neustart des Rechners von selbst, solange `restart: unless-stopped` gilt (die Compose-Datei und das `docker run`-Beispiel setzen es) und der Docker-Dienst beim Start des Rechners läuft; unter Linux mit `systemctl enable docker`. Nach `docker compose stop` oder `docker stop` bleibt er aus, bis du ihn wieder startest. Einen eigenen Dienst, eine Aufgabe oder ein Startobjekt für den Server gibt es nicht.

## Für Administratoren

Dieser Abschnitt nennt Einzelheiten, die du für den Alltag nicht brauchst: was im Image liegt, was im Protokoll steht und was das Datenverzeichnis enthält.

### Inhalt des Image

- `zettel-server`: Node.js (die Laufzeit für das Programm) mit dem Server als eine Datei, dazu die Weboberfläche für Einrichtung und Verwaltung; ein installiertes Node braucht es nicht.
- `zettel-host`: das Hilfsprogramm des Servers für Datenbank-Migrationen (Anpassungen der Datenbank an die neue Version), Dateien, Zertifikat, die Befehle, die der Python-Sidecar ausführt (PDF und E-Rechnung erzeugen, PDFs auslesen, Kontoauszüge lesen), die Prüfung von E-Rechnungen und das Jahresarchiv.
- `sidecar/`: der Python-Sidecar (ein mitgeliefertes Python-Programm, das PDFs und E-Rechnungs-XML erzeugt) als fertiger Ordner (WeasyPrint, `factur-x`), mit allem, was WeasyPrint lädt (Pango, Cairo, gdk-pixbuf und eine Schrift).
- `kosit-validator/` und `jre/`: der KoSIT-Validator mit den XRechnung-Prüfregeln und die Java-Laufzeit, die ihn startet (ein Java auf dem Host braucht es nicht). Eine Prüfung braucht einige Sekunden, in denen `zettel-host` keine anderen Host-Befehle beantwortet; der Server führt in der Zeit keinen anderen Kern-Aufruf aus (eine Verbindung, ein Aufruf nach dem anderen).
- `/usr/local/bin/docker` und das Compose-Plugin (`/usr/local/lib/docker/cli-plugins/docker-compose`): der Docker-Client (Version 29.10.1) und Docker Compose (5.8.1), fest mit Prüfsumme eingebunden. Nur der Dienst `selbst-update` der Compose-Datei nutzt sie; der Server startet sie nie, und ohne dass du das [Selbst-Update](/Zettel/server/aktualisieren/#selbst-update-compose-einschaltbar) einschaltest, läuft der Dienst nicht. Das Image wird davon um etwa 22 MB größer (gepackt).
- Die Lizenzen (`LICENSE`, `LICENSE.node`, `THIRD_PARTY_LICENSES.md` und die der Schriften der Weboberfläche) unter `/opt/zettel/`, die von Docker-Client und Compose unter `/opt/zettel/docker-licenses/`.

Ein PDF braucht je nach Rechner einige Sekunden, in denen der Server nicht schreibt (die Schreibsperre bleibt für die Dauer des Aufrufs gehalten).

### Protokoll

Jede Anfrage steht im Protokoll mit Methode, Pfad, Status und Dauer, nie mit Parametern, Inhalt, Token oder Cookie. Eine verbundene Desktop-App fragt nach Änderungen anderer Geräte, etwa alle 25 Sekunden, solange sich nichts ändert, und bis zu einmal je Sekunde, solange sich laufend etwas ändert; das ist je eine Zeile `GET /api/core/events`. Aktionen der Verwaltung (Anmeldung, Fehlversuche, Passwortänderung, Geräte, Backups) stehen dazu mit der Adresse des Clients als Zeile `Verwaltung: …`, nie mit einem Passwort.

### Datenverzeichnis

Im Datenverzeichnis liegt alles, was der Server hält. Im Container ist es das Volume `/data`.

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
- **Name und Adresse:** Der Server schreibt `state/setup.json`, wenn ein Start die Datenbank neu anlegt (vorher weder `zettel.db` noch `state/devices.json`), mit dem Rechnernamen als Namen (er steht in der Auskunft des Servers an Geräte, `GET /api/v1/meta`), ohne Adresse und mit dem Zustand `open`. Ein Verzeichnis ohne die Datei, jeder Server bis 0.30, gilt als eingerichtet. Die gespeicherte Adresse steht in neuen Kopplungslinks, `--public-url` geht vor. Ein gekoppeltes Gerät schließt die Adresse und das Einspielen eines Backups für die [Einrichtung im Browser](/Zettel/server/einrichten/#einrichtung-im-browser) aus, die erste gekoppelte Desktop-App beendet die Einrichtung. Name und Adresse ändert die Verwaltung im Browser jederzeit (Einstellungen).
- **Tokens und Passwort:** Geräte-Tokens und der Hash des Verwaltungspassworts liegen nicht in der Datenbank. Sie geraten so weder in Backups noch in Exporte.
- **Ort:** Dateipfade außerhalb von `documents/` und `cache/` nimmt der Server von Geräten nicht an.

## Siehe auch

- [Einrichtung im Browser](/Zettel/server/einrichten/#einrichtung-im-browser): der nächste Schritt nach dem Start
- [Erreichbarkeit: Heimnetz, VPN, Reverse Proxy](/Zettel/server/netzwerk/): wie das Handy den Server erreicht
- [Server aktualisieren](/Zettel/server/aktualisieren/): neue Version einspielen
- [Backup und Umzug](/Zettel/server/backup-und-umzug/): den Datenbestand sichern und umziehen
