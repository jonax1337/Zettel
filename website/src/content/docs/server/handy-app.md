---
title: Handy-App
description: So bekommst du die Handy-App, koppelst sie mit deinem Zettel Server und erfasst damit Belege und Zeiten, auch ohne Verbindung.
sidebar:
  order: 9
---

Mit der Handy-App fotografierst du unterwegs Belege und erfasst Zeiten. Sie spricht mit deinem [Zettel Server](/Zettel/server/ueberblick/); was ohne Verbindung entsteht, wartet auf dem Handy und geht beim nächsten Kontakt raus. Rechnungen schreiben, Meldungen, Bank, Einstellungen und Backup bleiben an der Desktop-App.

Die App hat vier Reiter in der unteren Leiste: **Heute**, **Belege**, **Übersicht** und **Optionen**.

## App bekommen

- **Android:** Jedes Release hat die App als APK, die Datei heißt `Zettel_<version>_android.apk`. Du findest sie auf der [Release-Seite](https://github.com/jonax1337/Zettel/releases). Die App hat keinen eigenen Updater: Eine neue APK installierst du über die alte, sie behält die Kopplung.
- **iOS:** Die iOS-Version wird über TestFlight verteilt, Apples Plattform für Testversionen; ein Download wie die APK liegt dem Release nicht bei. Wie du dort teilnehmen kannst, klärst du über die [Support-Seite](/Zettel/hilfe/support/).

:::note
Die Handy-App und der Zettel Server müssen zusammenpassen. Ist der Server neuer als die App, sagt die App: „Der Server ist neuer als diese App. Bitte die App aktualisieren.“ Ist er älter, sagt sie: „Der Server ist älter als diese App. Bitte den Zettel Server aktualisieren.“
:::

## Koppeln

Du brauchst einen laufenden [Zettel Server](/Zettel/server/installieren/) und einen Kopplungscode. Den zeigt die Verwaltung des Servers im Browser auf der Seite „Koppeln“ als QR-Code, ebenso die [Einrichtung im Browser](/Zettel/server/einrichten/#einrichtung-im-browser) oder der Befehl `zettel-server pair` ([Geräte koppeln](/Zettel/server/geraete-koppeln/)). Der Code gilt zehn Minuten und einmal.

1. Öffne den Reiter **Optionen** und wähle „Koppeln“. Solange die App nicht gekoppelt ist, steht dort unter „Verbindung“ der Hinweis „Nicht gekoppelt“.
2. Ändere bei Bedarf den „Name dieses Telefons“. So erscheint es in der Geräteverwaltung des Servers.
3. Wähle „QR-Code scannen“ und halte den QR-Code des Servers ins Bild. Mit „Abbrechen“ brichst du ab.

Darf die App die Kamera nicht verwenden, sagt sie „Zettel darf die Kamera nicht verwenden.“ und bietet „Einstellungen öffnen“ an; dort erlaubst du sie.

Die App vertraut danach genau dem Zertifikat dieses Servers und bekommt ein eigenes Token, das im Schlüsselspeicher des Telefons liegt.

### Von Hand koppeln

Geht der QR-Code nicht, trägst du die Angaben unter „Von Hand eingeben“ ein und wählst „Koppeln“:

- **Adresse:** zum Beispiel `192.168.1.10:8420`
- **Code:** zum Beispiel `ABCD-2345`
- **Fingerabdruck:** Das Feld bleibt leer, wenn der Server hinter einem Reverse Proxy mit öffentlichem Zertifikat steht ([Reverse Proxy](/Zettel/server/netzwerk/#reverse-proxy)). Sonst trägst du die 64 Zeichen des Zertifikat-Fingerabdrucks ein, den die Einrichtung und die Verwaltung zeigen.

Nach dem Koppeln zeigt **Optionen** den Namen des Servers, seine Adresse und den Zustand, etwa „Verbunden, Server“ mit der Version des Servers. „Prüfen“ fragt den Server sofort. Erreicht das Handy den Server nicht, zeigt die App die Fehlermeldung. Im Heimnetz klappt es im selben WLAN; unterwegs hilft ein VPN ([Erreichbarkeit](/Zettel/server/netzwerk/)).

### Entkoppeln

Wähle unter **Optionen** „Entkoppeln“ und bestätige. Das Telefon vergisst den Server, sein Token und alles, was es von ihm gelesen hat. Am Server bleibt es eingetragen; sperren lässt es sich dort in der Geräteverwaltung. Was der Server noch nicht bestätigt hat, geht dabei verloren: Das Dialogfeld nennt die Einträge und Belege im Ausgangskorb und einen laufenden Timer.

## Heute: Zeiten erfassen

Der Reiter **Heute** zeigt das Datum und die Einträge von heute mit der Summe.

### Timer

1. Wähle ein „Projekt“. Gibt es nur eines, ist es schon gewählt.
2. Schreibe bei Bedarf eine „Beschreibung“ („Woran arbeitest du?“).
3. Wähle „Timer starten“.
4. Wähle später „Stoppen“. Die gemessene Zeit wird als fertiger Eintrag in den [Ausgangskorb](/Zettel/server/handy-app/#ausgangskorb-und-arbeiten-ohne-verbindung) gelegt und geht von dort an den Server.

„Verwerfen“ beendet den Timer ohne zu speichern; Zettel fragt vorher „Timer verwerfen?“ („Die gemessene Zeit wird nicht gespeichert.“). Ein Timer, den du am Handy startest, lebt auf dem Handy. Läuft ein Timer am Rechner, zeigt ihn die App als „Läuft am Rechner seit …“. Den kannst du mit „Stoppen“ beenden, wenn das Handy den Server erreicht.

Auf dem iPhone (ab iOS 16.2) zeigt iOS einen Timer, den du am Handy gestartet hast, als Live-Aktivität auf dem Sperrbildschirm und in der Dynamic Island: Projekt, Beschreibung und die laufende Zeit. Ein Tipp darauf öffnet die App. „Stoppen“ und „Verwerfen“ beenden die Live-Aktivität. Nach acht Stunden beendet iOS sie von selbst; auf dem Sperrbildschirm bleibt sie danach noch höchstens vier Stunden stehen. Der Timer läuft trotzdem weiter. Hat iOS die Live-Aktivität beendet oder hast du sie weggewischt, erscheint sie wieder, sobald die App den Timer das nächste Mal liest, etwa beim Start der App. Ein Timer, der am Rechner läuft, bekommt keine Live-Aktivität. Abschalten kannst du sie in den Einstellungen des iPhones unter „Zettel“.

### Eintrag von Hand

1. Wähle „Eintrag von Hand“.
2. Wähle das „Projekt“, das „Datum“ und die „Dauer“ (zum Beispiel `1:30` oder `1,5`). Eine „Beschreibung“ ist möglich.
3. Wähle „Speichern“.

Ohne Verbindung geht der Eintrag in den [Ausgangskorb](/Zettel/server/handy-app/#ausgangskorb-und-arbeiten-ohne-verbindung). Die Projekte liegen als Lesekopie auf dem Handy. In der Liste „Einträge heute“ trägt ein Eintrag, den der Server noch nicht angenommen hat, den Stand „Wartet“, „Wird gesendet“ oder „Abgelehnt“. Hat der Server ihn angenommen, steht er dort wie jeder andere Eintrag von heute (ohne Stand); „Gesendet“ zeigt der [Ausgangskorb](/Zettel/server/handy-app/#ausgangskorb-und-arbeiten-ohne-verbindung). Bereits abgerechnete Einträge heißen „Abgerechnet“.

### Eintrag ändern oder löschen

- **Eintrag von heute auf dem Server:** Tippe ihn in der Liste an. Du änderst ihn mit „Speichern“ oder löschst ihn mit „Löschen“. Beides geht sofort an den Server und braucht eine Verbindung. Nur offene Einträge lassen sich antippen; abgerechnete („Abgerechnet“) nicht.
- **Eintrag im Ausgangskorb:** Solange er wartet, änderst du ihn oder wählst „Verwerfen“. Hat der Server ihn abgelehnt, steht dort „Der Server hat den Eintrag abgelehnt“ mit dem Grund; korrigiere ihn und speichere erneut.

## Belege fotografieren

Der Reiter **Belege** schickt Fotos und Dateien in den Eingang der Desktop-App. Erfasst werden sie dort.

1. Wähle „Foto aufnehmen“ für ein neues Foto oder „Datei wählen“ für ein Bild aus der Galerie, ein PDF oder eine XML-Datei (E-Rechnung).
2. Die App bereitet den Beleg vor („Der Beleg wird vorbereitet …“) und legt ihn in den Ausgangskorb.
3. Sobald der Server erreichbar ist, geht der Beleg raus. In der Liste „Von diesem Telefon“ siehst du seinen Stand.

So behandelt die App die Datei:

- Ein Foto dreht sie aufrecht, verkleinert die längste Kante auf höchstens 2500 Pixel und speichert es als JPEG ohne die Metadaten der Kamera, etwa den Aufnahmeort.
- PDFs, XML-Dateien und Bilder in HEIC oder TIFF gehen unverändert.
- Eine Datei darf bis 25 MB groß sein.
- Die Liste zeigt „Foto“, „PDF“ oder „E-Rechnung (XML)“ mit Zeitpunkt und Größe. Gesendete Belege bleiben sieben Tage sichtbar.

Unter „Im Eingang am Rechner zu erfassen“ steht, wie viele Belege dort noch warten. Mit „Verwerfen“ löschst du einen Beleg vom Handy, bevor er gesendet ist. Hat er den Server vielleicht schon erreicht, warnt das Dialogfeld: Verworfen wird nur die Kopie auf dem Telefon.

Öffnet sich die Kamera nicht, braucht Zettel die Erlaubnis dafür in den Einstellungen des Telefons. Ein Foto aus der Galerie geht über „Datei wählen“.

Die Desktop-App zeigt die Belege in der Ausgabenliste als „zu erfassen“ ([Ausgaben](/Zettel/einkauf/ausgaben/)).

## Übersicht, Kunden und Projekte lesen

Der Reiter **Übersicht** zeigt vier Kacheln: „Offen“ und „Überfällig“ (Betrag und Zahl der Rechnungen), „Zeit heute“ (mit der Zeit der Woche) und „Belege“ („zu erfassen“). Darunter führen drei Zeilen weiter:

- **Rechnungen:** offene und überfällige Rechnungen, mit einem Umschalter „Offen“ und „Überfällig“. Jede Zeile nennt Nummer, Kunde, Fälligkeitsdatum und offenen Betrag, dazu „Überfällig“ oder „Teilbezahlt“.
- **Kunden:** Du suchst nach Name, Nummer oder Ort. Ein Kunde zeigt Ansprechpartner, Telefon, E-Mail und Adresse und seine offenen Rechnungen. „Anrufen“, „Schreiben“ und „Route“ übergeben Nummer, Adresse oder Anschrift an die Telefon-, Mail- oder Karten-App des Handys.
- **Projekte:** die aktiven Projekte mit Stundensatz.

Oben auf jeder Lese-Seite steht, wie alt der Stand ist („Stand: gerade eben“, „Stand: vor 5 Minuten“). Die Schaltfläche mit dem Pfeil-Symbol („Aktualisieren“) lädt neu. Ohne Verbindung zeigt die App den letzten Stand.

## Ausgangskorb und Arbeiten ohne Verbindung

Alles, was du auf dem Handy erfasst (Zeiteinträge und Belege), landet zuerst im Ausgangskorb und geht von dort an den Server.

Du findest ihn unter **Optionen → Ausgangskorb**; die Zeile zeigt „Alles gesendet“ oder „n wartend, n abgelehnt“, und am Reiter **Optionen** steht ein Zähler für alles, was noch wartet oder abgelehnt ist. Gesendet wird in der Reihenfolge des Erfassens, wenn die App in den Vordergrund kommt, wenn das Netz wiederkommt und nach jedem neuen Eintrag. Bei Fehlern versucht die App es mit wachsendem Abstand (5 Sekunden bis 5 Minuten) wieder und nennt den nächsten Versuch. „Jetzt senden“ stößt es sofort an.

- **Genau einmal:** Jeder Vorgang trägt eine eindeutige Kennung. Sendet die App ihn zweimal, nimmt der Server ihn nur einmal an.
- **Zeitzone:** Das Handy schickt Zeitpunkte und Kalendertage; Tagesgrenzen rechnet der Server in seiner Zeitzone, wie die Desktop-App.
- **Sieben Tage:** Gesendete Vorgänge bleiben sieben Tage sichtbar.

## Ohne Server ausprobieren (Demo)

Ohne Server lässt sich die App mit Beispieldaten ausprobieren. Wähle „Ohne Server ausprobieren“ unter **Optionen** oder auf einer der Seiten, die sonst „Koppeln“ anbieten.

- Die Demo zeigt Beispielkunden, -rechnungen und -zeiten auf dem Telefon. Timer, Einträge von Hand und Belegfotos laufen gegen diese Beispieldaten; nichts geht an einen Server.
- Ein Banner „Demo · Beispieldaten, nichts geht an einen Server.“ steht über den Seiten. „Beenden“ im Banner oder „Demo beenden“ unter **Optionen** beendet die Demo.
- Was du in der Demo erfasst, bleibt auf dem Telefon und wird mit der Demo gelöscht. Auch das Koppeln mit einem Server beendet die Demo und löscht ihre Beispieldaten.

## Darstellung und Version

Unter **Optionen** stellst du die „Darstellung“ auf „System“, „Hell“ oder „Dunkel“. Dort steht auch die „Version“ der App.

## Siehe auch

- [Zettel Server und Handy](/Zettel/server/ueberblick/): was das Handy kann, in einer Tabelle
- [Geräte koppeln und verwalten](/Zettel/server/geraete-koppeln/): Kopplungscode erzeugen, Handy sperren
- [Erreichbarkeit](/Zettel/server/netzwerk/): wie das Handy den Server erreicht
- [Datenschutz](/Zettel/recht/datenschutz/): was auf dem Handy liegt
