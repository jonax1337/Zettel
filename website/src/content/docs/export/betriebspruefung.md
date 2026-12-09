---
title: Export für die Betriebsprüfung
description: Wie du die Daten eines Jahres als Datenüberlassung (Z3) für das Finanzamt speicherst, was in der ZIP-Datei steckt und was bewusst fehlt.
sidebar:
  order: 2
---

Bei einer Betriebsprüfung kann das Finanzamt deine Daten in maschinenlesbarer Form verlangen. Das heißt Datenüberlassung oder Z3-Zugriff (§ 147 Abs. 6 AO). Zettel speichert dafür die Daten eines Jahres in einer ZIP-Datei im Beschreibungsstandard der Finanzverwaltung. Die Prüfsoftware kann sie einlesen.

Der Export enthält nur Daten, keine Belege. Die PDF-Belege liefert das [Jahresarchiv](/Zettel/steuer/jahresabschluss/).

## Export speichern

1. Öffne **Auswertungen → Jahresabschluss**.
2. Wähle im Feld „Jahr“ das Jahr, das geprüft wird. Zur Auswahl stehen das aktuelle Jahr und die vier Jahre davor.
3. Klicke auf **Export für die Betriebsprüfung**.
4. Wähle im Dialog, wo die Datei liegen soll. Zettel schlägt den Namen `Zettel_Betriebspruefung_<Jahr>.zip` vor, zum Beispiel `Zettel_Betriebspruefung_2025.zip`.

Nach dem Speichern meldet Zettel „Export für die Betriebsprüfung gespeichert“ und nennt die Zahl der Dateien. Während der Export läuft, steht auf der Schaltfläche „Exportiere…“.

:::tip
Speichere zusammen mit dem Export das Jahresarchiv desselben Jahres. Dann hast du Daten und Belege beisammen. Beides ersetzt keine Sicherung der Datenbank, siehe [Backup](/Zettel/daten/backup/).
:::

## Was in der ZIP-Datei steckt

| Datei | Inhalt |
| --- | --- |
| `index.xml` | Beschreibt jede Tabelle mit Spalten, Datentypen, Schlüsseln und Verknüpfungen. Die Prüfsoftware liest damit die CSV-Dateien ein. |
| `LIESMICH.txt` | Kurze Erklärung zum Format und zur DTD. |
| `Pruefsummen.sha256` | Die SHA-256-Prüfsumme jeder Datei. |
| `Kunden.csv`, `Lieferanten.csv` | Die Stammdaten der Kunden und Lieferanten, auf die sich die Belege des Jahres beziehen, im heutigen Stand. |
| `Rechnungen.csv`, `Rechnungssteuersaetze.csv`, `Rechnungspositionen.csv` | Rechnungen und Stornorechnungen, ihre Beträge je Steuersatz und ihre Positionen. |
| `Zahlungseingaenge.csv` | Zahlungen auf Rechnungen mit Zahlungsdatum im Jahr. |
| `Ausgaben.csv`, `Ausgabenpositionen.csv`, `Ausgabenzahlungen.csv`, `Skonti.csv` | Ausgaben mit Positionen, Zahlungen und den Skonti des Jahres. |
| `Vorgaenge.csv` | Zahlungen ohne Rechnung, die in der Anlage EÜR des Jahres zählen, etwa sonstige Einnahmen und Ausgaben, Privatentnahmen und Steuerzahlungen. |
| `Anlagen.csv` | Das Anlagenverzeichnis mit der Abschreibung des Jahres. |
| `Bankumsaetze.csv` | Die eingelesenen Kontoumsätze des Jahres. |
| `Aenderungsprotokoll.csv` | Das Änderungsprotokoll zu den gelieferten Daten. |

Welche Zeilen eine Tabelle genau enthält, steht in ihrer Beschreibung in `index.xml`. Diese Datei ist die maschinenlesbare Beschreibung der Tabellen, die die Prüfsoftware liest.

## Welche Daten enthalten sind

- **Rechnungen und Ausgaben**: alle, die im Jahr ausgestellt oder bezahlt wurden, mit den Zahlungen und Skonti des Jahres.
- **Entwürfe fehlen**: Rechnungen ohne Nummer, auch verworfene, und Entwürfe von Ausgaben. Eine Rechnung, die du zum Bearbeiten wieder geöffnet hast, ist mit ihrer Nummer dabei.
- **Status** wie „bezahlt“ zeigen den Stand zum Zeitpunkt des Exports.
- **Bankumsätze**, die du als „kein Betriebsvorgang“ markiert hast, fehlen.
- **Das Änderungsprotokoll** enthält die Einträge vom 1. Januar des Jahres bis zum Export zu den gelieferten Zeilen. Eine spätere Änderung an einem Beleg des Jahres steht also auch darin, etwa sein Status nach einer Stornorechnung im Folgejahr. Einträge zu gelöschten Belegen enthält es nur aus dem Jahr selbst. Einstellungen, Angebote und Meldungen stehen nicht darin.

## Was bewusst fehlt

- **Die Belege selbst.** PDFs und Bilder liegen im Jahresarchiv.
- **Angaben, die auf keinem Beleg stehen**: E-Mail-Adresse, Telefonnummer, Notizen, Dateipfade und interne Vermerke. Auch Bankname und BIC der Lieferanten fehlen.
- **Die DTD** `gdpdu-01-09-2004.dtd`. Sie gehört zum Beschreibungsstandard (Audicon GmbH), eine Erlaubnis zur Weitergabe liegt Zettel nicht vor. `index.xml` verweist nur auf die Datei. Verlangt die Prüfsoftware sie, lege sie in denselben Ordner wie `index.xml`.

## Format der CSV-Dateien

- UTF-8 ohne BOM, Spalten durch Semikolon getrennt, die erste Zeile nennt die Spaltennamen.
- Beträge in Euro mit Dezimalkomma und zwei Nachkommastellen, ohne Tausendertrennzeichen. Das Minuszeichen steht vor der Zahl.
- Datum als TT.MM.JJJJ.
- Stornorechnungen tragen negative Summen. Ihre Positionen stehen wie auf dem Beleg mit positiven Beträgen.
- Der Standard kennt keine Maskierung für Anführungszeichen und Semikolons im Text. Zettel ersetzt deshalb Anführungszeichen durch Apostrophe, Semikolons durch Kommas und Zeilenumbrüche durch Leerzeichen. Du siehst das, wenn du Freitext aus der CSV mit dem Original vergleichst.

## Was Zettel nicht prüfen konnte

Ob die Prüfsoftware der Finanzverwaltung (IDEA) den Export ohne Nacharbeit einliest, hat Zettel nicht an der Software selbst geprüft. Frag im Zweifel vor der Prüfung bei deiner Steuerberatung nach. Dort klärst du auch, was das Finanzamt in deinem Fall verlangt.

## Siehe auch

- [Jahresabschluss](/Zettel/steuer/jahresabschluss/)
- [DATEV-Export](/Zettel/export/datev/)
- [GoBD](/Zettel/recht/gobd/)
- [Verfahrensdokumentation](/Zettel/recht/verfahrensdokumentation/)
