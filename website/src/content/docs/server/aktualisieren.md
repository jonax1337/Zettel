---
title: Server aktualisieren
description: So aktualisierst du den Zettel Server auf eine neue Version, und warum der Begleitbetrieb nicht unterstützt wird.
sidebar:
  order: 7
---

Zu jedem Release der Desktop-App gibt es den Zettel Server in derselben Version. Diese Seite zeigt, wie du ihn aktualisierst. Am Ende steht der Begleitbetrieb (der Server arbeitet direkt auf den Dateien einer Desktop-App), eine Vorschau, die nicht unterstützt wird.

## Auf neue Versionen hinweisen lassen

Der Server sucht von sich aus nicht nach Updates. Wenn du möchtest, schaltest du die Suche in der Verwaltung unter **Updates** ein (oder bei der Einrichtung mit „Nach neuen Versionen suchen“): Der Server holt dann einmal am Tag eine kleine, signierte Datei von GitHub und weist in der Übersicht und auf der Seite **Updates** auf eine neuere Version hin, dort stehen auch die Befehle unten zum Kopieren und der Knopf für das Backup. Den Kanal („Stabil“ oder „Beta“) stellst du dort ebenfalls ein. Der Server lädt und installiert selbst nichts; was genau abgerufen wird, steht im [Datenschutz](/Zettel/recht/datenschutz/#update-prüfung-des-zettel-servers). Verbundene Desktop-Apps bieten das passende Update danach selbst an.

## Server aktualisieren

Lege vorher ein Backup an (**Verwaltung → Backups** → „Backup jetzt erstellen“ und „Herunterladen“). Ein älterer Server startet nicht auf einer Datenbank, die ein neuerer migriert hat. Aktualisiert wird mit Compose, im Ordner mit der `compose.yml`:

1. Lege ein Backup an und lade es aus der Verwaltung herunter, oder nimm die Kommandozeile: `docker compose exec zettel zettel-server backup --data /data` nennt die Datei, `docker cp zettel-zettel-1:/data/documents/Backups/<Datei> .` kopiert sie heraus (der Containername steht in `docker compose ps`).
2. Lade die Datei des neuen Release in denselben Ordner, wieder als `compose.yml` (sie ersetzt die alte): `curl -L -o compose.yml https://github.com/jonax1337/Zettel/releases/download/v<neue Version>/zettel-server-<neue Version>-docker-compose.yml`. Hast du `command:` oder einen anderen Port in die Datei geschrieben, übernimmst du das in die neue.
3. `docker compose up -d` zieht das Image der neuen Version und ersetzt den Container; das Volume `zettel-daten` bleibt, der Server migriert beim Start. Einen Einrichtungslink gibt er nicht aus, weil die Einrichtung abgeschlossen ist; Passwort und Geräte bleiben.

Ohne Compose lädst du das Image der neuen Version (`docker pull` oder `docker load`) und legst den Container mit demselben Volume neu an.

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
