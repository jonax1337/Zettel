---
title: Einstellungen im Überblick
description: Welche Einstellungsseiten es gibt, was du auf jeder einstellst und wo die Fachseiten dazu stehen.
sidebar:
  order: 1
---

Unter **Einstellungen** legst du fest, was auf deinen Belegen steht, wie Zettel rechnet und wie deine Daten gesichert werden. Diese Seite zeigt dir, was auf welcher Einstellungsseite steht, und verweist auf die Seiten, die das Thema ausführlich erklären.

## So kommst du zu den Einstellungen

1. Klicke in der Seitenleiste unten auf **Einstellungen**.
2. Wähle links die Seite aus (auf schmalen Fenstern oben als Reihe). Die Seiten für deinen Betrieb stehen zuerst, nach einem Trennstrich folgen die Seiten für die App selbst.
3. Auch die Suche mit `Strg K` (macOS: `⌘K`) findet Einstellungsseiten über Stichwörter, zum Beispiel „Backup“ oder „Kleinunternehmer“.

Unter der Überschrift „Einstellungen“ steht eine Zeile mit der installierten Version und der Betriebsart, zum Beispiel „Zettel v…, lokal auf diesem Rechner“. Arbeitest du mit einem Zettel Server, steht dort stattdessen „verbunden mit …“.

## Speichern

Auf den Seiten **Unternehmen**, **Steuern**, **Belege und Nummern**, **E-Rechnung und PDF** und **E-Mail-Vorlagen** ändert sich nichts, bis du unten auf „Speichern“ klickst. Solange du nicht gespeichert hast, steht daneben „Ungespeicherte Änderungen.“. Gespeicherte Einstellungen gelten für neu erzeugte Belege; bereits erzeugte PDFs bleiben unverändert.

Die übrigen Seiten haben keine Leiste zum Speichern: Auswahlen und Schalter wirken sofort, Dialoge wie bei den Ausgabenkategorien haben eigene Schaltflächen.

## Seiten für deinen Betrieb

### Unternehmen

![Die Einstellungen im Bereich Unternehmen mit Firmenname, Kontaktdaten und Anschrift.](../../../assets/screenshots/settings-company.png)

Hier trägst du Firmenname, Inhaber:in, E-Mail, Telefon, Website, Anschrift, Bankverbindung (Bank, IBAN, BIC) und dein Logo ein. Diese Angaben stehen im Briefkopf jeder Rechnung. Für eine GmbH oder UG gibt es zusätzlich den Abschnitt „Handelsregister“ mit Registergericht, Registernummer und Geschäftsführung; bei Einzelunternehmen lässt du ihn leer. Das Logo wählst du über „Wählen…“ (PNG, JPG oder SVG). Zettel legt eine Kopie davon im Ordner `Logo` deines Dokumente-Ordners ab (siehe [Speicherorte](/Zettel/daten/speicherorte/)).

Mehr dazu: [Erste Schritte](/Zettel/start/erste-schritte/) und [Rechnungen](/Zettel/verkauf/rechnungen/).

### Steuern

![Die Einstellungen im Bereich Steuern mit Steuernummer, USt-IdNr., Kleinunternehmerregelung und Besteuerung der Umsätze.](../../../assets/screenshots/settings-tax.png)

Hier stehen deine Steuernummer und die USt-IdNr. (für E-Rechnungen brauchst du mindestens eine von beiden), das Bundesland deines Finanzamts und deine Besteuerung. Unter „Kleinunternehmerregelung“ siehst du deinen aktuellen Status und erfasst einen Wechsel mit Datum. Als Regelbesteuerte:r stellst du außerdem Versteuerung der Umsätze, Voranmeldungszeitraum und Dauerfristverlängerung ein. Die Abschnitte „Für ELSTER“ (Wirtschafts-Identifikationsnummer, Art des Betriebs, Rechtsform) und „Für die Steuer-Rücklage“ (Rechtsform, Kirchensteuer, Familienstand, weitere Einkünfte, optional ein Pauschal-Modus) liefern die Angaben für Meldungen und die Rücklage.

:::caution
Bei „Weitere Jahreseinkünfte“ trägst du das zu versteuernde Einkommen ein, ohne den Gewinn aus Zettel. Du findest es im letzten Steuerbescheid in der Zeile „zu versteuerndes Einkommen“. Steckt dort schon ein Gewinn aus deiner Selbstständigkeit drin, zieh ihn ab. Trägst du stattdessen dein Brutto-Gehalt ein, setzt Zettel die Rücklage zu hoch an.
:::

Mehr dazu: [Steuer im Überblick](/Zettel/steuer/ueberblick/), [Kleinunternehmer](/Zettel/steuer/kleinunternehmer/), [UStVA](/Zettel/steuer/ustva/), [Steuer-Rücklage](/Zettel/steuer/steuer-ruecklage/) und [ELSTER](/Zettel/steuer/elster/).

### Ausgabenkategorien

Kategorien bestimmen, in welcher Zeile der Anlage EÜR und auf welchem DATEV-Konto (SKR03 und SKR04) eine Ausgabe landet. Mit „Neue Kategorie“ legst du eigene an, über das Menü einer Zeile bearbeitest oder archivierst du sie. Archivierte Kategorien fehlen in der Auswahl neuer Positionen, Ausgaben mit ihnen zählen weiter; „Archivierte anzeigen“ blendet sie ein. Ausgaben ohne Kategorie stehen in „Übrige unbeschränkt abziehbare Betriebsausgaben“.

Mehr dazu: [Ausgaben](/Zettel/einkauf/ausgaben/), [EÜR](/Zettel/steuer/euer/) und [DATEV-Export](/Zettel/export/datev/).

### Belege und Nummern

![Die Einstellungen im Bereich Belege und Nummern mit den Nummernkreisen und den Vorgaben für neue Belege.](../../../assets/screenshots/settings-documents.png)

Hier legst du die Nummernkreise für Rechnungen, Angebote, Mahnungen und die interne Nummer von Ausgaben fest. Jeder Nummernkreis hat ein Format mit Platzhaltern (`{YYYY}` Jahr, `{YY}` Jahr zweistellig, `{MM}` Monat, `{N}` bis `{NNNN}` laufende Nummer mit ein bis vier Stellen) und einen Zähler. Außerdem stellst du die Vorgaben für neue Belege ein: Standard-Zahlungsfrist, Standard-Gültigkeit von Angeboten und, wenn du willst, Skonto. Die Vorgaben lassen sich pro Beleg ändern.

Mehr dazu: [Rechnungen](/Zettel/verkauf/rechnungen/) und [Angebote](/Zettel/verkauf/angebote/).

### E-Rechnung und PDF

Hier wählst du das ZUGFeRD-Profil (das Format des eingebetteten XML), das PDF-Design (Klassisch, Modern oder Minimal), die Sprache der PDF (Deutsch oder Englisch) und die PDF-Engine (WeasyPrint oder Typst). Design, Sprache und Engine ändern nur das Aussehen: Das eingebettete E-Rechnungs-XML bleibt gleich. Die Sprache ist eine Vorbelegung, du änderst sie pro Beleg.

Mehr dazu: [E-Rechnung](/Zettel/verkauf/e-rechnung/).

### E-Mail-Vorlagen

Hier legst du Betreff und Text für „Per E-Mail senden“ fest, getrennt für Rechnung, Angebot und Mahnung. Ein leeres Feld verwendet den Standardtext, der grau hinterlegt ist. In den Texten füllt Zettel Platzhalter wie `{nummer}`, `{betrag}`, `{faellig}`, `{firma}` und `{kunde}` automatisch aus. Zettel übergibt die Mail an dein Mail-Programm und versendet sie nicht selbst.

Mehr dazu: [Rechnungen](/Zettel/verkauf/rechnungen/).

## Seiten für die App

### Darstellung

Hier wählst du das Erscheinungsbild: „Wie das System“, „Hell“ oder „Dunkel“. Die Auswahl gilt sofort und nur für diesen Rechner.

### Daten und Backup

Diese Seite sichert und prüft deine Daten. Sie enthält Backup und Wiederherstellung, das automatische Backup, die Integritätsprüfung, die Verfahrensdokumentation, die Sandbox zum Testen und den Pfad zur Kommandozeile.

Mehr dazu: [Backup](/Zettel/daten/backup/), [Mandanten und Sandbox](/Zettel/daten/mandanten-und-sandbox/), [Kommandozeile](/Zettel/daten/kommandozeile/), [GoBD](/Zettel/recht/gobd/) und [Verfahrensdokumentation](/Zettel/recht/verfahrensdokumentation/).

### Zettel Server

Hier koppelst du Zettel mit einem Zettel Server, den du selbst betreibst, und wählst die Betriebsart „Lokal“ oder „Verbunden“. Lokal liegen deine Daten auf diesem Rechner, verbunden liegen sie auf dem Server. Die Betriebsart wechselt erst nach einem Neustart.

Mehr dazu: [Desktop-App verbinden](/Zettel/server/desktop-verbinden/) und [Server und Handy im Überblick](/Zettel/server/ueberblick/).

### Updates

Zettel prüft beim Start, ob es eine neue Version gibt. Hier siehst du die installierte Version, suchst mit „Nach Updates suchen“ von Hand und schaltest „Beta-Updates erhalten“ ein, wenn du Vorabversionen (Release Candidates) vor dem offiziellen Release haben willst.

Mehr dazu: [Updates](/Zettel/start/updates/).

### Gefahrenbereich

Hier löschst du Daten unwiderruflich. Es gibt drei Aktionen:

- „Alle Geschäftsdaten löschen…“ entfernt Rechnungen, Angebote, Mahnungen, Ausgaben (auch wiederkehrende), Kunden, Lieferanten, wiederkehrende Rechnungen, Vorgänge (auch Steuerzahlungen), Pauschalen, Anlagegüter, Kontoumsätze und Bankkonten, Projekte und Zeiteinträge. Deine Einstellungen (Firma, Steuerprofil, Logo, Zählerstände) bleiben.
- „Einzelne Tabellen leeren“ löscht gezielt, was du ankreuzt, und dazu alles, was daran hängt. Was das ist, steht in der Warnung unter dieser Liste.
- „Zähler zurücksetzen…“ setzt die Nummernzähler für Rechnung, Angebot, Ausgabe, Mahnung und Lieferant auf 0. Das ergibt nur nach dem Leeren der Tabellen Sinn: Bestehende Nummern bleiben unverändert, neue Datensätze starten wieder bei 0001.

Vor jeder Aktion legt Zettel ein unverschlüsseltes Backup `pre-wipe-…zip` im Backup-Ordner an. Zum Bestätigen tippst du das Wort `LÖSCHEN` ein. Das Änderungsprotokoll, die Rechnungssiegel und die Abgabevermerke zu Steuermeldungen löscht Zettel nie: Ausgestellte Rechnungen bleiben im Protokoll, und die Integritätsprüfung meldet sie nach dem Löschen als gelöscht.

:::danger[Einzelne Tabellen leeren löscht mehr, als du ankreuzt]
Zettel löscht alles mit, was an einer Tabelle hängt:

- **Kunden** löscht auch alle Rechnungen mit Positionen, Zahlungen und Mahnungen, alle Angebote, alle wiederkehrenden Rechnungen, alle Projekte und alle Zeiteinträge.
- **Lieferanten** löscht auch alle Ausgaben mit Positionen, Zahlungen und Skonti sowie alle wiederkehrenden Ausgaben.
- **Rechnungen** löscht auch Positionen, Zahlungen und Mahnungen. Die Zeiteinträge bleiben und werden wieder offen.
- **Angebote**, **Ausgaben** und **wiederkehrende Rechnungen** löschen ihre Positionen mit, Ausgaben auch Zahlungen, Skonti und wiederkehrende Ausgaben.
- **Anlageverzeichnis** löscht auch die private Nutzung der Anlagegüter.
- **Kontoumsätze** löscht auch die Kontoauszug-Salden und die Bankkonten. Zahlungen auf Rechnungen und Ausgaben bleiben.
:::

:::danger
Der Gefahrenbereich gehört nicht in den Echtbetrieb. Das Löschen lässt sich nicht rückgängig machen, und Aufbewahrungsfristen laufen weiter. Willst du nur ausprobieren, nutze die [Sandbox](/Zettel/daten/mandanten-und-sandbox/): Dort löscht Zettel nur die Testdaten.
:::

Arbeitest du verbunden mit einem Zettel Server, legt der Server das Backup `pre-wipe-…zip` in seinem Backup-Ordner an. Mehr dazu auf der Seite [Backup und Umzug des Servers](/Zettel/server/backup-und-umzug/).

## Siehe auch

- [Backup](/Zettel/daten/backup/)
- [Mandanten und Sandbox](/Zettel/daten/mandanten-und-sandbox/)
- [Speicherorte](/Zettel/daten/speicherorte/)
