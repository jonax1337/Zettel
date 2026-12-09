---
title: Fehlerbehebung
description: Was du tun kannst, wenn die PDF-Erzeugung scheitert, die Prüfung nicht verfügbar ist, kein Update kommt, eine Wiederherstellung hakt oder der Server nicht erreichbar ist.
sidebar:
  order: 2
---

Diese Seite beschreibt Fehlerbilder, die in Zettel oder seiner Dokumentation belegt sind, mit Ursache und Lösung. Findest du dein Problem hier nicht, hilft der [Support](/Zettel/hilfe/support/).

## Die PDF-Erzeugung schlägt fehl

### Meldung „Firmendaten unvollständig“

Zettel braucht für Rechnungen, Angebote und Mahnungen vollständige Angaben zu deiner Firma. Die Karte nennt, was fehlt, und hat den Knopf „Firmendaten ergänzen“.

Das brauchst du mindestens:

- den Firmennamen,
- die Anschrift (Straße, PLZ und Ort),
- die Steuernummer oder die USt-IdNr.

Trage Firmenname und Anschrift unter **Einstellungen → Unternehmen** ein, die Steuernummer oder USt-IdNr. unter **Einstellungen → Steuern**. Danach erzeugst du das PDF erneut. Mehr dazu: [Einstellungen im Überblick](/Zettel/daten/einstellungen/).

### Meldung „PDF-Generierung fehlgeschlagen“

Diese rote Karte zeigt unter der Überschrift die technische Fehlermeldung. Unter Linux und macOS können fehlende Systembibliotheken die Ursache sein, denn die PDF-Erzeugung lädt Pango und Cairo vom System.

1. Installiere unter Ubuntu und Debian die Pakete:
   ```
   sudo apt install libpango1.0-0 libcairo2 libgdk-pixbuf2.0-0
   ```
2. Installiere unter macOS die Pakete mit Homebrew:
   ```
   brew install pango cairo gdk-pixbuf
   ```
3. Starte Zettel neu und erzeuge das PDF erneut.

Unter Windows musst du nichts nachinstallieren: Die nötigen Bibliotheken liegen der App bei.

Unter der Fehlermeldung steht der Hinweis „Sidecar-Setup geprüft? Siehe sidecar/README.md“. Er richtet sich an Entwickler:innen, die Zettel selbst bauen. Als Anwender:in kannst du ihn ignorieren.

Hilft das nicht, kopiere die Fehlermeldung aus der Karte und melde sie im [Support](/Zettel/hilfe/support/).

## Die Prüfung ist nicht verfügbar

Zettel prüft erzeugte Rechnungen und die Dateien unter **Auswertungen → E-Rechnung prüfen** mit dem eingebauten KoSIT-Validator. Du siehst das Problem an zwei Stellen:

- An der Rechnung steht „Nicht validiert (Validator offline)“. Fährst du mit der Maus darüber, steht „Validator nicht installiert oder Java fehlt“.
- Auf der Seite „E-Rechnung prüfen“ steht „Validator nicht einsatzbereit.“ mit dem Zusatz, dass die Prüfung auf diesem Gerät nicht verfügbar ist.

Das PDF ist trotzdem erzeugt, nur die Prüfung fehlt. Du musst kein Java selbst installieren, denn Zettel bringt eine eigene Java-Laufzeit mit. Installiere Zettel neu oder aktualisiere auf die neueste Version, wie die Meldung vorschlägt. Mehr dazu: [Updates](/Zettel/start/updates/) und [E-Rechnung prüfen](/Zettel/export/e-rechnung-pruefen/).

Eine andere Meldung ist „Validierung fehlgeschlagen“ mit einer Zahl von Meldungen. Dann läuft die Prüfung, aber die Datei erfüllt die Norm nicht. Die Meldungen nennen die Fundstellen. Bei einer von Zettel erzeugten Rechnung melde sie bitte mit der Vorlage „ZUGFeRD/Factur-X Validierungsfehler“ ([Support](/Zettel/hilfe/support/)).

## Das Update kommt nicht

Prüfe der Reihe nach:

1. Zettel sucht kurz nach dem Start nach Updates. Klicke unter **Einstellungen → Updates** auf „Nach Updates suchen“. Steht dort „Bereits aktuell.“, ist deine Version die neueste im gewählten Kanal.
2. Erscheint „Update-Prüfung fehlgeschlagen“, erreicht Zettel GitHub nicht. Prüfe deine Internetverbindung. Sperrt deine Firewall `github.com` oder `*.githubusercontent.com`, gib beides frei. Die automatische Prüfung beim Start schlägt ohne Verbindung still fehl, du siehst dann keine Meldung.
3. Willst du Vorabversionen, schalte unter **Einstellungen → Updates** „Beta-Updates erhalten“ ein. Schaltest du es wieder aus, bleibt die installierte Version, bis eine neuere stabile Version erscheint.
4. Zettel installiert ein Update erst, wenn du in der Meldung auf „Installieren“ klickst.
5. Installationen vor Version 0.4.3 aktualisieren sich nicht von selbst. Installiere dann einmal die aktuelle Version von Hand von der [Release-Seite](https://github.com/jonax1337/zettel/releases/latest).

Mehr dazu: [Updates](/Zettel/start/updates/).

## Windows oder macOS blockiert den Start

- **Windows:** Beim ersten Start meldet SmartScreen eine unbekannte App. Klicke auf „Weitere Informationen“ und dann auf „Trotzdem ausführen“.
- **macOS:** Die App ist nicht notarisiert. Öffne sie mit Rechtsklick und „Öffnen“.

Mehr dazu: [Installation](/Zettel/start/installation/).

## Die Wiederherstellung klappt nicht

Prüfe, welche Meldung Zettel zeigt:

- **„Passwort erforderlich“:** Das Backup ist verschlüsselt. Gib im Feld „Passwort des Backups“ das Passwort ein und starte die Wiederherstellung noch einmal. Ohne das Passwort lässt sich ein verschlüsseltes Backup nicht wiederherstellen.
- **Zettel lehnt das Backup ab:** Ein Backup, dessen Datenbank neuer ist als deine App, nimmt Zettel nicht an. Aktualisiere zuerst die App.
- **„Wiederherstellung vorbereitet“, aber nichts hat sich geändert:** Eine vollständige Wiederherstellung spielt Zettel erst beim nächsten Start der App ein. Klicke auf „Jetzt neu starten“. Scheitert der Neustart („Neustart fehlgeschlagen“), starte Zettel von Hand neu.
- **„Sicherheits-Backup fehlgeschlagen, nichts wurde verändert“:** Beim Wiederherstellen von „Nur Kunden“ legt Zettel zuerst ein Sicherheits-Backup an. Klappt das nicht, bricht es ab und ändert nichts. Der Grund steht hinter dem Doppelpunkt der Meldung.
- **„Nur Kunden“ bricht ab:** Zettel stellt die Kunden nicht wieder her, wenn danach Rechnungen, Angebote, Vorlagen oder Projekte auf einen Kunden zeigen würden, der im Backup fehlt oder dort ein anderer ist. Dafür brauchst du dann eine vollständige Wiederherstellung.
- **Du willst eine vollständige Wiederherstellung zurücknehmen:** Die bisherige Datenbank liegt als `zettel.db.bak` im App-Daten-Ordner ([Speicherorte](/Zettel/daten/speicherorte/)).

Führe nach einer vollständigen Wiederherstellung die Integritätsprüfung aus. Mehr dazu: [Backup](/Zettel/daten/backup/).

## Zettel startet nach einem Wechsel nicht neu

Wechselst du den Mandanten oder die Sandbox, startet Zettel neu. Klappt das nicht, meldet es „Neustart fehlgeschlagen“, nennt den Grund und sagt, was jetzt gilt:

- Bleibt Zettel beim bisherigen Mandanten oder bei den bisherigen Daten, ist der Wechsel zurückgenommen. Wiederhole ihn dann.
- Übernimmt erst der nächste Start die Umschaltung, starte Zettel von Hand neu.
- Hast du die Datenbank verschoben, starte Zettel von Hand neu, bevor du weiterarbeitest. Der Mandant zeigt schon auf die Kopie.

Beim Wechsel der Betriebsart unter **Einstellungen → Zettel Server** heißt die Meldung „Zettel konnte nicht neu starten“. Starte Zettel dann von Hand neu. Mehr dazu: [Mandanten und Sandbox](/Zettel/daten/mandanten-und-sandbox/).

## Der Zettel Server ist nicht erreichbar

Arbeitest du verbunden mit einem Zettel Server, zeigt die Seitenleiste dessen Zustand. Bei einer fehlenden Verbindung steht dort „Nicht erreichbar“ und über den Seiten „Keine Verbindung zum Zettel Server“. Solange die Verbindung fehlt, lässt sich nichts speichern und nichts öffnen. Zettel versucht es weiter; mit „Jetzt versuchen“ fragst du sofort nach.

Weitere Zustände:

- **„Gesperrt“:** Die Desktop-App ist am Server gesperrt. Entsperren lässt sie sich in der Verwaltung des Servers im Browser.
- **„Nicht gekoppelt“:** Zettel muss neu koppeln. Einen Kopplungscode erzeugt die Verwaltung des Servers im Browser oder `zettel-server pair --role desktop` am Server.
- **„Gestört“:** Der Server antwortet nicht wie erwartet. Mit „Erneut prüfen“ fragst du noch einmal nach.

Wie Geräte den Server erreichen (Heimnetz, VPN, Reverse Proxy), steht unter [Netzwerk](/Zettel/server/netzwerk/). Über **Einstellungen → Zettel Server** und „Server prüfen“ siehst du, was der Server meldet. Mit „Lokal“ arbeitest du wieder mit den Daten auf diesem Rechner, nach einem Neustart.

## Zwei Programme greifen auf dieselbe Datenbank zu

Die Datenbank erlaubt nur einen schreibenden Zugriff gleichzeitig.

- Die [Kommandozeile](/Zettel/daten/kommandozeile/) meldet Datenbankfehler als „DB-Fehler: …“. Schreibe mit ihr nicht, während die App läuft und selbst schreibt. Wiederhole den Befehl, wenn die App fertig ist.
- Öffne dieselbe Datenbank nie gleichzeitig auf zwei Geräten, auch nicht in einem Cloud-Ordner. Zettel führt die Daten nicht zusammen.

Meldet die Kommandozeile „Schema-Version … der Datenbank passt nicht zu dieser CLI“, passen App und Kommandozeile nicht zusammen. Aktualisiere beide auf dieselbe Version und starte die App einmal lokal. Mehr dazu unter [Schema-Schutz](/Zettel/daten/kommandozeile/#schema-schutz).

## Siehe auch

- [Häufige Fragen](/Zettel/hilfe/faq/)
- [Support](/Zettel/hilfe/support/)
