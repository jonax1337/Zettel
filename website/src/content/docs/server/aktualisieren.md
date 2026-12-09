---
title: Server aktualisieren
description: So aktualisierst du den Zettel Server auf eine neue Version, von Hand oder mit dem Selbst-Update, und warum der Begleitbetrieb nicht unterstützt wird.
sidebar:
  order: 7
---

Zu jedem Release der Desktop-App gibt es den Zettel Server in derselben Version. Diese Seite zeigt, wie du ihn aktualisierst. Am Ende steht der Begleitbetrieb (der Server arbeitet direkt auf den Dateien einer Desktop-App), eine Vorschau, die nicht unterstützt wird.

## Auf neue Versionen hinweisen lassen

Der Server sucht von sich aus nicht nach Updates. Wenn du möchtest, schaltest du die Suche in der Verwaltung unter **Updates** ein (oder bei der Einrichtung mit „Nach neuen Versionen suchen“): Der Server holt dann einmal am Tag eine kleine, signierte Datei von GitHub und weist in der Übersicht und auf der Seite **Updates** auf eine neuere Version hin, dort stehen auch die Schritte von Hand zum Kopieren, der Knopf für das Backup und, wenn das Selbst-Update läuft, der Knopf **Jetzt aktualisieren**. Den Kanal („Stabil“ oder „Beta“) stellst du dort ebenfalls ein. Der Server lädt und installiert selbst nichts, außer du schaltest das Selbst-Update ein und stößt es an (unten); was genau abgerufen wird, steht im [Datenschutz](/Zettel/recht/datenschutz/#update-prüfung-des-zettel-servers). Verbundene Desktop-Apps bieten das passende Update danach selbst an.

## Server aktualisieren

Lege vorher ein Backup an (**Verwaltung → Backups** → „Backup jetzt erstellen“ und „Herunterladen“). Ein älterer Server startet nicht auf einer Datenbank, die ein neuerer migriert hat. Es gibt zwei Wege: von Hand mit Compose oder, wenn du es einschaltest, mit dem Selbst-Update.

### Von Hand

Aktualisiert wird mit Compose, im Ordner mit der `compose.yml`:

1. Lege ein Backup an und lade es aus der Verwaltung herunter, oder nimm die Kommandozeile: `docker compose exec zettel zettel-server backup --data /data` nennt die Datei, `docker cp zettel-zettel-1:/data/documents/Backups/<Datei> .` kopiert sie heraus (der Containername steht in `docker compose ps`).
2. Nenne Compose die neue Version. Hat deine `compose.yml` die Zeile `x-zettel-compose: 2` oben, trägst du in der `.env` neben ihr die zwei Zeilen ein, die die Seite **Updates** der Verwaltung zum Kopieren zeigt:

   ```
   ZETTEL_VERSION=<neue Version>
   ZETTEL_DIGEST=@sha256:<Digest der neuen Version>
   ```

   Der Digest steht am Release im Feed `server.json` und auf der Seite **Updates**. Er hält genau dieses Image fest; eine alte `ZETTEL_DIGEST`-Zeile passt nicht zur neuen Version und lässt den Start scheitern, also ersetze oder lösche sie immer mit. Ohne `x-zettel-compose: 2` (eine Datei aus einem älteren Release) lädst du die Datei des neuen Release einmal als `compose.yml`, sie ersetzt die alte: `curl -L -o compose.yml https://github.com/jonax1337/Zettel/releases/download/v<neue Version>/zettel-server-<neue Version>-docker-compose.yml`. Hast du `command:` oder einen anderen Port in die Datei geschrieben, übernimmst du das in die neue; `ZETTEL_VERSION` und `ZETTEL_DIGEST` löschst du aus einer vorhandenen `.env`, sonst bleibt der Server bei der alten.
3. `docker compose pull && docker compose up -d` zieht das Image der neuen Version und ersetzt den Container; das Volume `zettel-daten` bleibt, der Server migriert beim Start. Einen Einrichtungslink gibt er nicht aus, weil die Einrichtung abgeschlossen ist; Passwort und Geräte bleiben.

Ohne Compose lädst du das Image der neuen Version (`docker pull` oder `docker load`) und legst den Container mit demselben Volume neu an.

### Selbst-Update (Compose, einschaltbar)

Mit dem Selbst-Update aktualisiert sich der Server auf Wunsch selbst: Ein zweiter Container, der **Updater**, tauscht das Image aus und rollt zurück, wenn die neue Version nicht gesund hochkommt. Es ist aus, bis du es einschaltest, und es gibt nur Compose, kein `docker run`.

:::caution[Der Updater bekommt den Docker-Socket des Hosts]
Wer den Docker-Socket hat, kann auf dem Host alles, was Root kann. Der Updater ist deshalb klein gehalten: ohne Netzwerk, ohne veröffentlichten Port, er liest nur feste Dateien aus einem Auftrags-Ordner und ruft nur die wenigen Docker-Befehle auf, die das Update braucht (inspect, pull, compose up, stop und run, restart). Der Server selbst bekommt den Socket nie. Schalte es nur ein, wenn du dem Host und dem Image vertraust, das du ohnehin betreibst.
:::

**Einschalten:**

1. Die `compose.yml` muss vom Release stammen, das den Dienst `selbst-update` kennt (Zeile `x-zettel-compose: 2` oben). Eine ältere Datei tauschst du einmal von Hand aus (Schritt 2 oben).
2. Lege neben der `compose.yml` eine Datei `.env` an:

   ```
   COMPOSE_PROFILES=selbst-update
   ZETTEL_VERSION=<die Version, die du gerade betreibst>
   ```

   Läuft Docker mit einem anderen Socket (rootless: `/run/user/1000/docker.sock`), ergänzt du `DOCKER_SOCKET=<Pfad>`. Rootless Docker, Podman und der Container Manager von Synology sind nicht geprüft.
3. `docker compose up -d` startet zusätzlich den Updater. Der Server erkennt ihn an seinem Herzschlag (alle 30 Sekunden); ist der älter als zwei Minuten, lehnt er ein Update ab.

**Aus der Verwaltung:** Schaltest du in der Verwaltung unter **Updates** die Suche nach neuen Versionen ein und gibt es eine neuere Version, steht dort **Jetzt aktualisieren**. Der Knopf erscheint nur, solange der Updater sich meldet; sonst steht dort, wie du das Profil einschaltest. Ein Klick öffnet die Frage nach dem Passwort der Verwaltung (wie beim Wiederherstellen), danach zeigt die Seite den Lauf mit seinen Schritten (Angefordert, Neue Version geladen, Server wird gesichert, Server wird ersetzt, Neue Version wird geprüft, Abgeschlossen), mit Version, Startzeit und der letzten Meldung des Updaters. Das Update legt sein eigenes Backup an, ein eigenes davor ist freiwillig. Solange der Server neu startet, antwortet er nicht: Der Hinweis auf der Seite sagt dann „er antwortet gerade nicht“, und die Seite fragt in größer werdenden Abständen weiter. Sitzungen der Verwaltung gelten nur im Speicher des Servers, deshalb bist du nach dem Wechsel abgemeldet: Die Anmeldeseite sagt, dass der Server für ein Update neu gestartet wurde, und nach der Anmeldung steht auf **Updates**, dass das Update abgeschlossen ist (bis 15 Minuten nach dem Ende). Liegt ein Auftrag beim Updater, nimmt der Server keinen zweiten an und der Knopf fehlt, bis der Updater ihn aufgenommen oder abgelehnt hat (höchstens zwei Minuten). Der Feed kommt aus der Update-Suche: Der Server nimmt genau die Datei, die er bei GitHub geholt und geprüft hat. Ist die Suche aus, oder ließ sich der Feed nicht holen oder prüfen, lehnt er das Update mit einem Hinweis ab, der den Grund und den letzten Fehler nennt; dann schaltest du die Suche ein, prüfst noch einmal, oder gibst den Feed wie unten mit `--feed` selbst mit.

- **Zurückgerollt:** Der Server läuft wieder auf der alten Version, Daten und `.env` sind wie vor dem Update; die Seite zeigt die Meldung des Updaters und verweist auf diese Anleitung.
- **Fehlgeschlagen:** Auch das Zurückrollen ist gescheitert; der Updater startet nichts mehr, und der Server nimmt keine Geräte an, solange er die neue Version ist. Stelle den Zustand von Hand her (siehe unten). Danach bestätigst du den Fehler auf der Seite mit deinem Passwort, erst dann geht ein neuer Versuch.
- **Abgelehnt:** Der Updater nennt den Grund, zum Beispiel eine `compose.override.yml` oder `COMPOSE_FILE` in der `.env` (siehe unten).
- **Updater fehlt, Lauf unvollständig:** Die Seite zeigt den Befehl `docker compose up -d selbst-update` zum Kopieren (siehe unten).

Auf dem Server selbst geht dasselbe von der Kommandozeile:

```
docker compose exec zettel mkdir -p /tmp/feed
docker compose cp server.json zettel:/tmp/feed/server.json
docker compose cp server.json.sig zettel:/tmp/feed/server.json.sig
docker compose exec zettel zettel-server update --data /data --to <Version> --feed /tmp/feed/server.json
docker compose exec zettel zettel-server update-status --data /data
```

`--feed` nennt den signierten Feed der Version (`server.json` mit `server.json.sig` daneben, beide am Release). Der Pfad gilt im Container, deshalb legst du `/tmp/feed` zuerst an und kopierst beide Dateien hinein. Der Updater arbeitet nur mit der `compose.yml` und der `.env` im Projektordner: Liegt dort eine `compose.override.yml` (oder `docker-compose.override.yml`) oder setzt die `.env` `COMPOSE_FILE`, lehnt er das Update mit einem Hinweis ab (`update-status`), statt deren Inhalt still wegzulassen. Übernimm den Inhalt dann in die `compose.yml`. Ein angefordertes Update (Kommandozeile oder Verwaltungsroute) läuft so ab:

1. Der Server prüft vorab: Updater lebt und passt zur Compose-Datei, Feed signiert, Version neu genug, Einrichtung fertig, kein Restore, genug freier Platz (1,1 × Datenbank und Belege plus die Datenbank plus 512 MB), nicht schon ein Lauf aktiv. Dann schreibt er den Auftrag.
2. Der Updater prüft den Feed noch einmal mit dem Schlüssel aus seinem eigenen Image (nicht dem, den der Server ihm nennt), zieht das Image per Digest und vergleicht die Version im Image mit der im Feed. Der Server läuft währenddessen weiter.
3. Der Server geht in Wartung: Handy und Desktop-App sehen 503 „Update läuft“, die Verwaltung bleibt zum Lesen offen. Er schreibt das Backup `pre-update-<Version>-<Zeit>.zip` (bleibt außerhalb der Wochentags-Rotation, die zwei neuesten werden aufgehoben) und eine rohe Kopie von Datenbank und `state/` unter `update-snapshots/`.
4. Der Updater schreibt die neue Version in die `.env` (nur diese zwei Zeilen: `ZETTEL_VERSION` und `ZETTEL_DIGEST`) und startet den Server neu. Ein späteres `docker compose up -d` bleibt auf der neuen Version.
5. Wird der neue Server nicht gesund (Exit, Absturz, 15 Minuten ohne Antwort), **rollt der Updater zurück**: Server stoppen, `.env` zurück, die Kopie wiederherstellen (die Daten des gescheiterten Versuchs liegen danach unter `update-snapshots/failed-<Zeit>/`), den alten Server starten; jeder dieser Schritte wird bei einem Fehler bis zu dreimal versucht. Was Geräte in der Zwischenzeit schrieben, gab es nicht: Deshalb nimmt der neue Server bis zur Bestätigung durch den Updater (`done` im Journal) keine Geräte an, er meldet aber schon „gesund“.
6. Ist alles gut, ersetzt sich der Updater selbst durch den der neuen Version (über einen kurzlebigen Übergabe-Container).

Es läuft immer nur ein Update, höchstens drei in 24 Stunden. Scheitert auch das Zurückrollen (`failed`), startet nichts mehr, bis du es bestätigst. Der Server bleibt dabei gestoppt, die Daten sind im Volume und im Backup. Läuft die neue Version noch (der Stopp selbst scheiterte), nimmt sie weiter keine Geräte an (503 „Update läuft“), solange der Lauf `failed` ist und sie die neue Version ist. Sieh in `journal.json` nach (`docker compose logs selbst-update` nennt den Grund), setze in der `.env` `ZETTEL_VERSION` auf die Version, die laufen soll (und lösche `ZETTEL_DIGEST`, wenn sie nicht zu ihr passt), und starte den Server mit `docker compose up -d zettel`. Läuft er, bestätigst du mit `zettel-server update … --confirm-failed` beim nächsten Update. Was passiert ist, steht im Journal (`update-status`) und im Ereignisprotokoll der Verwaltung (Update angefordert, abgeschlossen, zurückgerollt, fehlgeschlagen). Ist ein Update abgeschlossen, geht ein Zurückrollen nur von Hand, und Änderungen seit dem Update gingen dabei verloren.

**Der Updater verschwindet mitten im Lauf** (Container gelöscht, Profil abgeschaltet, Host neu gestartet ohne Neustart-Richtlinie): `update-status` meldet „Updater fehlt, Lauf unvollständig“. Starte ihn wieder (`docker compose up -d selbst-update`); er findet sein Journal und führt den Lauf von der Phase an zu Ende oder zurück, jeder Schritt ist wiederholbar. Schalte das Profil nie ab, solange ein Lauf aktiv ist, sonst bleibt der Server in Wartung oder ein halber Wechsel unbetreut.

**Ausschalten:** Wenn kein Update läuft (`update-status`): `COMPOSE_PROFILES` aus der `.env` nehmen und `docker compose up -d --remove-orphans`; der Updater und der Socket sind dann weg.

## Begleitbetrieb (Vorschau, nicht unterstützt)

Der **Begleitbetrieb** ist eine Betriebsart, in der der Server keinen eigenen Datenbestand führt, sondern direkt auf der Datenbank und dem Dokumente-Ordner einer Desktop-App auf demselben Rechner arbeitet. Er ist nur eine Vorschau und wird nicht unterstützt. Die Seiten dieser Doku verlinken hierher, wenn er vorkommt. Wenn du den Server normal als Container betreibst, brauchst du diesen Abschnitt nicht.

:::caution[Nicht unterstützt]
Der Server läuft nur als Container, und die Datenbank einer Desktop-App von einem Windows- oder macOS-Rechner per Bind-Mount (ein Ordner des Rechners, der in den Container eingebunden wird) in einen Linux-Container zu legen ist nicht verlässlich. Die Beschreibung bleibt stehen, bis die Betriebsart entschieden ist.
:::

Die Desktop-App kann selbst Client des Servers sein (**Einstellungen → Zettel Server**, Betriebsart „Verbunden“). Für eine App, die lokal arbeitet, lässt sich der Server auf deren Datenbank und Dokumente-Ordner auf derselben Maschine richten. So siehst du am Handy schon die Daten, mit denen du am Rechner arbeitest.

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

Eine verbundene App kann sich mit einem Server im Begleitbetrieb nicht verbinden: Er beantwortet alle Routen der Desktop-Rolle (`/api/core/calls`, `/api/core/files`, `/api/core/events`, `/api/desktop/uploads`) und die Auskunft `GET /api/v1/meta` mit einem Desktop-Token mit 409 `COMPANION_MODE`. Die App zeigt das als Zustand „Gestört“ mit der Meldung des Servers („Im Begleitbetrieb arbeitet die Desktop-App direkt auf der Datenbank; verbinden kann sie sich nicht.“) und bietet den Neustart mit den Daten dieses Rechners an. Die Handy-Rolle arbeitet im Begleitbetrieb wie sonst. Der Plan lässt diese Betriebsart wegfallen, nachdem die Desktop-App Client sein kann ([Plan im Repository](https://github.com/jonax1337/zettel/blob/main/docs/server-und-mobile.md)).

## Siehe auch

- [Server installieren](/Zettel/server/installieren/): Compose-Datei und Container
- [Backup und Umzug](/Zettel/server/backup-und-umzug/): vor dem Aktualisieren sichern
- [Desktop-App mit dem Server verbinden](/Zettel/server/desktop-verbinden/): der unterstützte Weg für eine App, die mit dem Server arbeitet
