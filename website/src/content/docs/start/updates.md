---
title: Updates
description: "So aktualisiert sich Zettel: Prüfung beim Start, Installation per Klick und der Beta-Kanal für Vorab-Versionen."
sidebar:
  order: 5
---

Zettel prüft selbst, ob es eine neue Version gibt, und installiert sie auf Wunsch mit einem Klick. Hier steht, wie das abläuft, wie du von Hand nach Updates suchst und wie du Vorab-Versionen bekommst.

![Die Einstellungen im Bereich Updates mit der installierten Version und der Suche nach Updates.](../../../assets/screenshots/settings-updates.png)

## Automatische Prüfung

Etwa zehn Sekunden nach dem Start sucht Zettel im Hintergrund nach einer neueren Version. Gibt es eine, erscheint die Meldung **Update v… verfügbar** mit dem Hinweis „Klick zum Herunterladen und Neustarten.“ Die Meldung verschwindet nicht von selbst.

1. Klicke in der Meldung auf **Installieren**.
2. Zettel lädt das Update herunter und startet danach neu.

Erst dein Klick auf **Installieren** startet den Download. Zettel installiert nur Updates, die der Hersteller signiert hat (mit einer Ed25519-Signatur).

Findet die automatische Prüfung nichts oder klappt sie nicht, zum Beispiel weil du offline bist, bleibt Zettel still. Eine Fehlermeldung zeigt nur die manuelle Prüfung.

:::note[Datenschutz]
Die Prüfung ruft eine einzelne Datei von GitHub ab. Den Versionsvergleich macht Zettel auf deinem Rechner. GitHub sieht dabei, wie bei jedem Abruf, deine IP-Adresse. Es gibt keinen Schalter, der die Prüfung abschaltet. Wer sie nicht will, arbeitet offline oder sperrt in der Firewall den Zugriff auf `github.com` und `*.githubusercontent.com`. Mehr dazu unter [Datenschutz](/Zettel/recht/datenschutz/).
:::

## Von Hand nach Updates suchen

1. Öffne **Einstellungen → Updates**.
2. Dort stehen unter **Installiert** deine Version und unter **Stand** das Ergebnis der letzten Prüfung: „noch nicht geprüft“, „aktuell“ oder „v… verfügbar“.
3. Klicke auf **Nach Updates suchen**. Während der Prüfung steht auf der Schaltfläche „Prüfe…“.

Ist deine Version aktuell, meldet Zettel **Bereits aktuell.** und nennt die installierte Version. Gibt es ein Update, erscheint dieselbe Meldung wie bei der automatischen Prüfung mit der Schaltfläche **Installieren**. Schlägt die Prüfung fehl, siehst du **Update-Prüfung fehlgeschlagen** mit dem Grund.

## Stabil oder Beta

Zettel kennt zwei Kanäle:

| Kanal | Du bekommst | Für wen |
|---|---|---|
| **Stabil** (Standard) | nur die neueste Version, die keine Vorab-Version ist | alle, die nur geprüfte Versionen wollen |
| **Beta** | die neueste veröffentlichte Version, auch Release Candidates (Vorab-Versionen, an `-rc` in der Versionsnummer erkennbar, zum Beispiel `0.23.0-rc.2`) | wer neue Funktionen vor dem offiziellen Release ausprobieren will |

Den Kanal wählst du unter **Einstellungen → Updates** mit dem Häkchen **Beta-Updates erhalten**.

- Schaltest du Beta ein, sucht Zettel sofort nach Updates.
- Schaltest du Beta wieder aus, bleibt die installierte Version. Zettel geht nie auf eine ältere Version zurück. Du bekommst erst wieder ein Update, wenn eine neuere stabile Version erscheint.
- Hast du eine Vorab-Version installiert und noch nie einen Kanal gewählt, steht Zettel automatisch im Beta-Kanal.
- Die Wahl gilt für diesen Rechner.

Stabile Installationen bekommen Vorab-Versionen nie angeboten. Die Ausnahme ist die Verbindung zu einem Zettel Server, der selbst eine Vorab-Version betreibt: Dann bietet Zettel genau diese Version an, damit die Verbindung bestehen bleibt (siehe unten, [Mit dem Zettel Server verbunden](#mit-dem-zettel-server-verbunden)).

## Mit dem Zettel Server verbunden

Ist die Desktop-App mit einem [Zettel Server](/Zettel/server/desktop-verbinden/) verbunden, müssen App und Server genau dieselbe Version haben. Deshalb installiert Zettel dann nur ein Update, das zur Version des Servers passt, und der gewählte Kanal spielt keine Rolle:

- **Der Server ist neuer als die App:** Zettel meldet „Server läuft mit v…: Zettel aktualisieren“ und lädt mit **Installieren** genau die Version des Servers. Ist es eine Vorab-Version, steht „Vorabversion“ dabei. Dasselbe bietet der Hinweis über den Seiten („Zettel muss auf die Version des Servers aktualisiert werden“) mit der Schaltfläche **Auf v… aktualisieren** an.
- **App und Server haben dieselbe Version:** Gibt es eine neuere Version, nennt Zettel sie nur („zuerst den Zettel Server aktualisieren“) und bietet nichts zum Installieren an. Aktualisiere erst den Server ([Zettel Server aktualisieren](/Zettel/server/aktualisieren/)); danach bietet die App die neue Version an.
- **Der Server ist älter als die App:** Zettel installiert nichts und sagt, auf welche Version du den Server aktualisieren musst.
- **Die Version des Servers ist unbekannt** (zum Beispiel, weil er gerade nicht antwortet): Zettel installiert nichts, damit die Verbindung nicht abreißt.

Unter **Einstellungen → Updates** steht dann zusätzlich die Version des Zettel Servers, darunter der Grund, falls Zettel nichts installiert.

## Besonderheiten je Betriebssystem

- **Windows und macOS:** Zettel aktualisiert sich wie oben beschrieben. Für Intel-Macs baut Zettel derzeit keinen Installer, siehe [Installation](/Zettel/start/installation/).
- **Linux:** Es gibt kein automatisches Update. Lade das neue `.deb` von der [Release-Seite](https://github.com/jonax1337/zettel/releases/latest) herunter und installiere es wie in der [Installation](/Zettel/start/installation/) beschrieben. Willst du eine Vorab-Version durch die stabile Version ersetzen, brauchst du `apt install --allow-downgrades ./<Datei>.deb`. Das Paketsystem sortiert eine Vorab-Version wie `0.23.0-rc.1` sonst über `0.23.0`.

Das automatische Update gibt es ab Version 0.4.3. Ältere Installationen musst du einmal von Hand auf eine aktuelle Version bringen.

## Zettel Server

Diese Seite gilt nur für die Desktop-App. Der Zettel Server sucht nur nach Updates, wenn du das in seiner Verwaltung einschaltest. Wie du den Server aktualisierst, steht unter [Zettel Server aktualisieren](/Zettel/server/aktualisieren/).

## Siehe auch

- [Installation](/Zettel/start/installation/)
- [Datenschutz](/Zettel/recht/datenschutz/)
- [Versionshinweise](/Zettel/hilfe/versionshinweise/)
