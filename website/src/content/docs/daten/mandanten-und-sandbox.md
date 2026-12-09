---
title: Mandanten und Sandbox
description: Mehrere Firmen getrennt verwalten, die Datenbank an einen anderen Ort verschieben und Zettel gefahrlos im Testmodus ausprobieren.
sidebar:
  order: 3
---

Mit **Mandanten** führst du mehrere Firmen oder Kunden in getrennten Datenbanken. Die **Sandbox** ist ein Testbereich, in dem du alles ausprobieren kannst, ohne deine echte Buchhaltung anzufassen. Beides schaltet Zettel um, indem es neu startet.

:::note
Mandanten und Sandbox gibt es nur in der Betriebsart „Lokal“. Arbeitest du verbunden mit einem Zettel Server, hältst du dort einen Datenbestand. Mehr dazu im Abschnitt [Grenzen in der Betriebsart Verbunden](#grenzen-in-der-betriebsart-verbunden).
:::

## Mandanten

Jeder Mandant hat eine eigene Datenbank und eine eigene Ablage für PDFs und Backups. Firmendaten, Einstellungen und Nummernkreise liegen in der Datenbank, also hat jeder Mandant seine eigenen. Die Rechnungsnummern zweier Mandanten sind voneinander unabhängig.

Du findest die Mandanten unten links in der Seitenleiste. Das Feld zeigt den Namen des aktuellen Mandanten und darunter „Mandant“. Der erste Mandant ist die Datenbank, mit der du Zettel von Anfang an benutzt. Im Feld unten links steht dafür dein Firmenname (ohne Firmennamen „Standard“), in der Liste und im Dialog „Mandanten“ heißt er „Standard“.

### Mandant wechseln

1. Klicke unten links auf das Mandanten-Feld.
2. Wähle in der Liste „Mandanten“ den gewünschten Eintrag. Der aktuelle trägt ein Häkchen.
3. Zettel startet neu und öffnet den gewählten Mandanten.

Du kannst auch „Mandanten verwalten…“ wählen und im Dialog „Mandanten“ neben dem Eintrag auf „Wechseln“ klicken.

### Neuen Mandanten anlegen

1. Klicke unten links auf das Mandanten-Feld und wähle „Mandanten verwalten…“.
2. Gib unter „Neuen Mandanten hinzufügen“ eine „Bezeichnung“ ein, zum Beispiel „Firma A“.
3. Lege die „Datenbank-Datei“ fest:
   - „Neue DB anlegen…“ legt eine neue, leere Datenbank an. Der Dateiname wird aus der Bezeichnung vorgeschlagen, zum Beispiel `firma-a.db`.
   - „Vorhandene wählen…“ nimmt eine Datenbank, die Zettel schon angelegt hat, zum Beispiel aus einem anderen Ordner.
4. Klicke auf „Hinzufügen & wechseln“. Zettel startet neu und öffnet den neuen Mandanten.

In einer neuen, leeren Datenbank zeigt Zettel den Einrichtungsassistenten wie bei einer frischen Installation. Die Datenbank wählst du immer über den Dialog von Zettel. Eine Datei, die Zettel nicht angelegt hat (zum Beispiel ein Beleg oder die Datenbank eines anderen Programms), nimmt Zettel nicht als Mandanten an. Eine Datenbank auf einer Netzwerkfreigabe (`\\server\…`) nimmt Zettel ebenfalls nicht an; ein Netzlaufwerk mit Laufwerksbuchstaben geht.

### Datenbank verschieben

Du kannst die Datenbank des aktuellen Mandanten an einen anderen Ort legen, zum Beispiel in einen Cloud-Ordner wie OneDrive.

1. Öffne den Dialog „Mandanten“ (Mandanten-Feld, „Mandanten verwalten…“).
2. Klicke beim aktuellen Mandanten auf „Verschieben…“.
3. Wähle im Dialog den neuen Ort. Der Dateiname wird aus dem Namen des Mandanten vorgeschlagen.
4. Zettel kopiert die Datenbank an den neuen Ort und startet neu. Danach arbeitet es mit der Kopie.

Die bisherige lokale Datei bleibt als Sicherung erhalten. Verschiebst du die Datenbank deiner ersten Firma, legt Zettel dafür einen Mandanten an, mit deinem Firmennamen als Bezeichnung. Nur die Datenbank wandert: Zettel kopiert keine PDFs. Neue PDFs landen ab dann im Ordner dieses Mandanten (siehe [Speicherorte](/Zettel/daten/speicherorte/)).

:::caution
Öffne dieselbe Datenbank nie gleichzeitig auf zwei Geräten, auch nicht, wenn sie in einem Cloud-Ordner liegt. Zettel führt die Daten nicht zusammen. Willst du mit deinen Daten von mehreren Geräten arbeiten, brauchst du einen [Zettel Server](/Zettel/server/ueberblick/).
:::

### Mandant entfernen

Im Dialog „Mandanten“ entfernst du einen Mandanten mit dem Papierkorb-Symbol („Mandant entfernen“). Zettel vergisst dabei nur den Eintrag: Die Datenbank-Datei bleibt erhalten, du kannst sie später über „Vorhandene wählen…“ wieder hinzufügen. Nicht entfernen lassen sich der erste Mandant, der gerade geöffnete und der, den du für den nächsten Start gewählt hast.

### Neustart nach einem Wechsel

Ein Wechsel gilt erst nach dem Neustart. Bis dahin arbeitet Zettel mit dem Mandanten, mit dem es gestartet ist: Der Dokumente-Ordner, eine vorgemerkte Wiederherstellung und die zuletzt geöffneten Suchtreffer gehören zu ihm. Die Suchtreffer sind pro Mandant getrennt.

Scheitert der automatische Neustart, meldet Zettel „Neustart fehlgeschlagen“ und nennt, was gilt: Entweder bleibt Zettel beim geöffneten Mandanten, oder es übernimmt die Umschaltung beim nächsten Start. Nach dem Verschieben einer Datenbank zeigt der Mandant schon auf die Kopie. Starte Zettel dann von Hand neu, bevor du weiterarbeitest.

## Sandbox

Die Sandbox ist ein Testbereich mit einer eigenen Datenbank (`zettel-sandbox.db`) und einem eigenen Dokumente-Ordner. Deine echten Daten bleiben unberührt. Nutze sie, um Zettel kennenzulernen, ein Backup probeweise wiederherzustellen oder etwas auszuprobieren, bevor du es im Echtbetrieb tust.

### Sandbox aktivieren

1. Öffne **Einstellungen → Daten und Backup**.
2. Klicke im Abschnitt „Sandbox“ auf „Sandbox aktivieren“.
3. Bestätige „Sandbox aktivieren?“ mit „Neu starten“. Zettel startet neu und öffnet den Testbereich.

### Erkennen, dass du in der Sandbox bist

- Auf der Übersicht steht das Feld „Sandbox aktiv“ mit dem Text „Hier kannst du gefahrlos testen. Echte Daten sind nicht betroffen.“.
- In der Titelleiste steht die Marke „Sandbox“.
- Ein Klick auf beides öffnet **Einstellungen → Daten und Backup**.

### Sandbox verlassen

1. Öffne **Einstellungen → Daten und Backup**.
2. Klicke auf „Sandbox verlassen“ und bestätige mit „Neu starten“.
3. Zettel startet neu und zeigt wieder deine echte Buchhaltung. Die Testdaten bleiben gespeichert, bis du die Sandbox wieder öffnest.

Solange der Neustart aussteht, steht unter dem Schalter, was beim nächsten Start passiert („Beim nächsten Start arbeitet Zettel in der Sandbox.“ oder „Beim nächsten Start verlässt Zettel die Sandbox.“). Mit „Zurücknehmen“ machst du die Umschaltung rückgängig.

### Was in der Sandbox anders ist

- Die Sandbox hat Vorrang vor dem Mandanten: Solange sie aktiv ist, arbeitet Zettel mit der Testdatenbank.
- Mandanten wechseln, verschieben, anlegen und entfernen geht erst wieder, wenn du die Sandbox verlassen hast.
- Das automatische Backup läuft in der Sandbox nicht.
- Im [Gefahrenbereich](/Zettel/daten/einstellungen/#gefahrenbereich) löscht Zettel in der Sandbox nur die Testdaten. Der Dialog sagt das ausdrücklich.
- Die [Kommandozeile](/Zettel/daten/kommandozeile/) arbeitet in der Sandbox ebenfalls mit der Testdatenbank.
- In einer neuen, leeren Sandbox zeigt Zettel den Einrichtungsassistenten wie bei einer frischen Installation, solange kein Firmenname gespeichert ist und du den Assistenten nicht ausgeblendet hast.

## Grenzen in der Betriebsart Verbunden

In der Betriebsart „Verbunden“ liegen Datenbank und Belege auf dem Zettel Server. Dann gilt:

- Es gibt keine Mandanten und keine Sandbox. Der Server hält einen Datenbestand.
- Statt des Mandanten-Feldes zeigt die Seitenleiste den Zustand des Servers.
- Der Abschnitt „Sandbox“ erscheint unter **Einstellungen → Daten und Backup** nicht.
- Deine lokalen Mandanten und die Sandbox bleiben unverändert auf dem Rechner. Sie erscheinen wieder, wenn du unter **Einstellungen → Zettel Server** zurück auf „Lokal“ wechselst.

Lokaler Bestand und Server gleichen sich nicht ab. Wie du Daten vom einen zum anderen bringst, steht unter [Backup und Umzug](/Zettel/server/backup-und-umzug/). Die Betriebsart wählst du, wie auf [Desktop-App verbinden](/Zettel/server/desktop-verbinden/) beschrieben.

## Siehe auch

- [Einstellungen im Überblick](/Zettel/daten/einstellungen/)
- [Backup und Wiederherstellung](/Zettel/daten/backup/)
- [Speicherorte](/Zettel/daten/speicherorte/)
- [Kommandozeile](/Zettel/daten/kommandozeile/)
