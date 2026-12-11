---
title: Geräte koppeln und verwalten
description: So koppelst du Handy und Desktop-App mit dem Zettel Server, welche Rollen es gibt und wie du ein verlorenes Gerät sperrst.
sidebar:
  order: 4
---

Jedes Gerät, das mit dem Zettel Server arbeiten soll, koppelst du einmal mit einem Einmal-Code. Danach hat es ein eigenes Token und kann einzeln gesperrt werden. Ohne Token kommt niemand an die Daten.

## Gerät koppeln

Geräte koppelst und verwaltest du in der [Verwaltung im Browser](/Zettel/server/einrichten/#verwaltung-im-browser) (Koppeln, Geräte). Die Desktop-App verwaltet die Geräte des Servers nicht; sie koppelt nur sich selbst. Auf der Maschine des Servers geht es auch auf der Kommandozeile, im Container mit `docker compose exec zettel` davor (bei einem neuen Server, solange die Einrichtung offen ist, außerdem im Browser, siehe [Einrichtung im Browser](/Zettel/server/einrichten/#einrichtung-im-browser)):

```
zettel-server pair --data <Datenverzeichnis>
```

- **Was erscheint:** ein QR-Code mit Adresse, Einmal-Code und Fingerabdruck des Zertifikats, darunter dasselbe als Text.
- **Code:** zehn Minuten gültig, nur einmal verwendbar.
- **Koppeln:** In der Handy-App unter **Einstellungen → Koppeln** den QR-Code scannen. Sie vertraut danach genau diesem Zertifikat und bekommt ein eigenes Token.

## Rollen: Handy und Desktop

- **Desktop-Gerät:** Die Verwaltung erzeugt für die Desktop-App einen Link, die Kommandozeile mit `--role desktop`. Die Handy-Rolle darf nur die Handy-Schnittstelle benutzen. Ein Desktop-Gerät darf auch Dateien des Dokumente- und Cache-Ordners herunterladen (PDF ansehen, mailen, Exporte); `cache/archives/` und `cache/pdf-preview/` leert der Server beim Start und Beenden, eine Export-Datei löscht er nach dem vollständigen Senden. Dazu zählen auch die Sicherungsdateien in `documents/Backups/`; `zettel.db` und `state/` liefert er nie, und überhaupt nur Dateien der Arten PDF, XML, ZIP und Bild (eine Datenbankkopie im Cache bleibt also, wo sie ist). Die Verwaltung (Geräte, Koppeln, Backups, Passwort) kann ein Desktop-Gerät nicht aufrufen.

Wie die Desktop-App sich koppelt und die Betriebsart wechselt, steht unter [Desktop-App mit dem Server verbinden](/Zettel/server/desktop-verbinden/). Wie du das Handy koppelst, steht unter [Handy-App](/Zettel/server/handy-app/#koppeln).

## Geräte anzeigen, sperren und entsperren

Gekoppelte Geräte anzeigen und ein verlorenes Gerät sperren (sein Token gilt dann sofort nicht mehr); in der Verwaltung unter Geräte, oder:

```
zettel-server devices --data <Datenverzeichnis>
zettel-server devices --data <Datenverzeichnis> --lock <Kennung>
zettel-server devices --data <Datenverzeichnis> --unlock <Kennung>
```

Die Kommandozeile spricht mit dem laufenden Server über die Steuerung auf `127.0.0.1` (Port 8421, nur API, keine Seite; im Container nur dort erreichbar, daher `docker exec`). Sie ist kein Weg für den Browser.

## Fehlversuche

Falsche Codes oder Tokens sind auf zehn je Adresse in 15 Minuten begrenzt, danach antwortet der Server eine Weile mit 429. Gekoppelte Geräte mit gültigem Token sind davon nicht betroffen. Die Anmeldung der Verwaltung hat einen eigenen Zähler.

## Gesperrte Desktop-App

Eine gesperrte Desktop-App erreicht den Server nicht mehr. Was sie dann zeigt und wie sie wieder zugreift, steht unter [Desktop-App mit dem Server verbinden](/Zettel/server/desktop-verbinden/#wenn-die-verbindung-nicht-steht).

## Siehe auch

- [Server einrichten und verwalten](/Zettel/server/einrichten/): Verwaltung im Browser mit den Seiten Geräte und Koppeln
- [Handy-App](/Zettel/server/handy-app/): Koppeln auf dem Handy
- [Desktop-App mit dem Server verbinden](/Zettel/server/desktop-verbinden/): Koppeln in der Desktop-App
