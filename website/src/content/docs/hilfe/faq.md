---
title: Häufige Fragen
description: Kurze Antworten zu Kosten, Offline-Betrieb, Datenspeicherung, Steuer, Backup, Umzug, mehreren Firmen, Handy-App und Updates, mit Links zu den Fachseiten.
sidebar:
  order: 1
---

Hier findest du kurze Antworten auf die Fragen, die am häufigsten auftauchen. Zu jeder Antwort gehört ein Link auf die Seite, die das Thema ausführlich erklärt.

## Grundlagen

### Was kostet Zettel?

Nichts. Zettel ist kostenlos, ohne Abo und ohne Kauf, und steht unter der MIT-Lizenz. Es gibt keinen Dienst des Herstellers, für den du bezahlen müsstest. Betreibst du einen eigenen Zettel Server, trägst du dessen Betrieb selbst, bei einem gemieteten Server also zum Beispiel die Miete. Mehr dazu: [Einführung](/Zettel/start/einfuehrung/).

### Brauche ich Internet?

Nein. Zettel arbeitet offline, alle Daten bleiben auf deinem Rechner. In der Betriebsart „Lokal“ gehen nur drei Dinge ins Netz: die Suche nach Updates bei GitHub, der EZB-Wechselkurs, wenn du ihn für eine Fremdwährung abrufst, und das Senden einer Meldung an ELSTER, wenn du auf „Senden“ klickst. Mehr dazu: [Datenschutz](/Zettel/recht/datenschutz/).

### Wo liegen meine Daten?

Auf deinem Rechner. Die Datenbank liegt im App-Daten-Ordner, deine PDFs, Belege und Backups liegen im Ordner „Dokumente“ unter `Zettel`. Nichts davon lädt Zettel hoch. Mehr dazu: [Speicherorte](/Zettel/daten/speicherorte/).

### Sendet Zettel Telemetrie?

Nein. Zettel sendet keine Telemetrie, kein Tracking und keine Analysedaten, und es gibt keinen Dienst des Herstellers, der sie empfangen könnte. Mehr dazu: [Datenschutz](/Zettel/recht/datenschutz/).

### Auf welchen Betriebssystemen läuft Zettel?

Zettel gibt es für Windows 10 und 11, für macOS (Apple Silicon) und für Linux (Ubuntu 22.04 und neuer, als `.deb`). Unter Linux und macOS brauchst du für die PDF-Erzeugung zusätzliche Systempakete. Mehr dazu: [Installation](/Zettel/start/installation/) und [Fehlerbehebung](/Zettel/hilfe/fehlerbehebung/).

## Steuer und Recht

### Ich bin Kleinunternehmer. Kann ich Zettel nutzen?

Ja. Zettel behandelt den Kleinunternehmer-Modus (§ 19 UStG) als eigene Funktion. Du stellst den Status unter **Einstellungen → Steuern** ein und erfasst einen späteren Wechsel mit Datum. Solange du Kleinunternehmer:in bist, zeigt die Übersicht die Umsatzgrenzen. Mehr dazu: [Kleinunternehmer](/Zettel/steuer/kleinunternehmer/).

### Muss ich E-Rechnungen schreiben?

Das hängt von deinem Umsatz ab. Empfangen können musst du E-Rechnungen im B2B-Bereich (Geschäft zwischen Unternehmen) seit dem 1.1.2025. Ausstellen musst du sie ab dem 1.1.2027, wenn dein Vorjahresumsatz über 800.000 € lag, und ab dem 1.1.2028 für alle. Ausgenommen sind unter anderem Kleinbetragsrechnungen bis 250 €, Fahrausweise und Kleinunternehmer. Stimme Stichtage und Ausnahmen im Einzelfall mit deiner Steuerberatung ab. Zettel erzeugt ZUGFeRD- und XRechnung-Dateien und prüft sie mit dem eingebauten Validator. Mehr dazu: [E-Rechnung](/Zettel/verkauf/e-rechnung/) und [Compliance](/Zettel/recht/compliance/).

### Ist Zettel GoBD-zertifiziert?

Nein. Zettel hat keine Zertifizierung, und eine solche ist auch nicht vorgeschrieben. Entscheidend ist, dass dein gesamter Ablauf die GoBD erfüllt. Zettel hilft mit einem Änderungsprotokoll, Rechnungssiegeln und einer Integritätsprüfung und erzeugt eine vorausgefüllte Verfahrensdokumentation, die du ergänzt und verantwortest. Mehr dazu: [GoBD](/Zettel/recht/gobd/).

### Wie bekommt meine Steuerberatung meine Daten?

Über den DATEV-Export: Unter **Auswertungen → DATEV-Export** speicherst du deine Rechnungen, Ausgaben und weitere Buchungen als Datei, die DATEV-Programme direkt importieren. Für den Jahresabschluss gibt es außerdem das Jahresarchiv. Mehr dazu: [DATEV-Export](/Zettel/export/datev/) und [Jahresabschluss](/Zettel/steuer/jahresabschluss/).

### Sendet Zettel meine Steuermeldungen ans Finanzamt?

Auf Wunsch ja. Zettel kann die Umsatzsteuer-Voranmeldung, die Umsatzsteuererklärung, die Anlage EÜR mit Anlage AVEÜR und die Zusammenfassende Meldung direkt an ELSTER senden. Die Anlage EÜR geht derzeit nur für das Jahr 2025 direkt; sonst bereitet Zettel sie zum Abtippen vor. Dafür brauchst du dein ELSTER-Zertifikat und die PIN. Zettel merkt sich nur den Pfad der Zertifikatsdatei, nie die PIN. Gesendet wird nur, wenn du „Senden“ klickst. Zettel ersetzt weder die Steuerberatung noch deine Verantwortung für die Angaben. Mehr dazu: [ELSTER](/Zettel/steuer/elster/).

## Daten und Sicherung

### Wie sichere ich meine Daten?

Mit einem Backup unter **Einstellungen → Daten und Backup**. Du kannst es von Hand erstellen, verschlüsseln und ein automatisches Backup einschalten. Das automatische Backup ist bei einer neuen Installation aus. Lege Kopien an einem anderen Ort ab, zum Beispiel auf einer externen Festplatte. Mehr dazu: [Backup](/Zettel/daten/backup/).

### Wie ziehe ich auf einen neuen Rechner um?

1. Erstelle auf dem alten Rechner ein Backup unter **Einstellungen → Daten und Backup** („Backup erstellen“), am besten verschlüsselt, und notiere das Passwort.
2. Kopiere die ZIP-Datei auf den neuen Rechner.
3. Installiere Zettel auf dem neuen Rechner.
4. Wähle dort unter **Einstellungen → Daten und Backup** „Backup auswählen…“, die Datei und den Umfang „Alles“, und starte Zettel neu.

Die Pfade der Belege stellt Zettel auf den Dokumente-Ordner des neuen Rechners um. Mehr dazu: [Backup](/Zettel/daten/backup/).

### Ich führe mehrere Firmen. Geht das?

Ja, mit Mandanten. Jeder Mandant hat eine eigene Datenbank mit eigenen Firmendaten und Nummern. Du wechselst unten links in der Seitenleiste zwischen ihnen. Mehr dazu: [Mandanten und Sandbox](/Zettel/daten/mandanten-und-sandbox/).

### Kann ich Zettel gefahrlos ausprobieren?

Ja, in der Sandbox. Sie arbeitet mit einer eigenen Testdatenbank, deine echten Daten bleiben unberührt. Du schaltest sie unter **Einstellungen → Daten und Backup** ein und aus. Mehr dazu: [Mandanten und Sandbox](/Zettel/daten/mandanten-und-sandbox/).

### Kann ich Rechnungen per E-Mail verschicken?

Zettel übergibt Empfänger, Betreff, Text und PDF an dein Mail-Programm. Versendet wird dort, Zettel selbst verschickt keine Mails. Betreff und Text der Vorlagen stellst du unter **Einstellungen → E-Mail-Vorlagen** ein. Mehr dazu: [Rechnungen](/Zettel/verkauf/rechnungen/).

### Muss ich Java installieren?

Nein. Der Prüfer für E-Rechnungen braucht Java, bringt es aber mit. Mehr dazu: [E-Rechnung prüfen](/Zettel/export/e-rechnung-pruefen/).

## Mehrere Geräte

### Gibt es eine Handy-App, und brauche ich einen Server dafür?

Ja, es gibt eine Handy-App für Belege und Zeiterfassung. Sie spricht mit dem Zettel Server, den du selbst betreibst, zum Beispiel auf einem NAS, einem Server zu Hause oder einem gemieteten Server. Gekoppelt wird sie per QR-Code. Die Android-App liegt jedem Release als APK bei. Die Desktop-App braucht den Server nicht. Wer ihn betreibt, kann die Desktop-App mit ihm verbinden und auf seinen Daten arbeiten. Mehr dazu: [Server und Handy im Überblick](/Zettel/server/ueberblick/) und [Handy-App](/Zettel/server/handy-app/).

## Updates und Hilfe

### Wie bekomme ich Updates?

Zettel prüft kurz nach dem Start, ob es eine neue Version gibt, und fragt, bevor es etwas installiert. Du kannst auch unter **Einstellungen → Updates** auf „Nach Updates suchen“ klicken. Dort wählst du auch den Beta-Kanal für Vorabversionen. Mehr dazu: [Updates](/Zettel/start/updates/).

### Wo bekomme ich Hilfe oder melde einen Fehler?

Fragen stellst du in den GitHub Discussions, Fehler meldest du als Issue mit einer Vorlage. Sicherheitslücken meldest du privat. Mehr dazu: [Support](/Zettel/hilfe/support/) und [Fehlerbehebung](/Zettel/hilfe/fehlerbehebung/).
