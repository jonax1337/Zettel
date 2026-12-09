---
title: GoBD und Aufbewahrung
description: Was Zettel für die GoBD tut, wo seine Grenzen liegen, welche Aufbewahrungsfristen gelten und warum du eine Verfahrensdokumentation brauchst.
sidebar:
  order: 2
---

Die GoBD sind Regeln der Finanzverwaltung dafür, wie du Bücher, Belege und Aufzeichnungen elektronisch führst und aufbewahrst. Diese Seite zeigt, was Zettel dazu beiträgt, wo seine Grenzen liegen und was du selbst sicherstellen musst. Keine Rechtsberatung: Fragen zur GoBD-Konformität klärst du mit deinem Steuerberater. Mehr dazu auf der Seite [Compliance und rechtliche Hinweise](/Zettel/recht/compliance/).

:::note[Begriffe kurz erklärt]
- **Änderungsprotokoll:** die Liste aller Änderungen an deinen Daten, mit altem und neuem Wert.
- **append-only:** Einträge können nur angehängt, nicht geändert oder gelöscht werden.
- **Trigger:** Regeln in der Datenbank, die bei jeder Änderung automatisch laufen.
- **Rechnungssiegel:** eine SHA-256-Prüfsumme (Hash) über den Rechnungsinhalt, die an die Prüfsumme der vorigen Rechnung gekettet ist.
- **Abgabevermerk:** der Eintrag in Zettel, dass und wie du eine Steuermeldung abgegeben hast.
:::

Die [Grundsätze zur ordnungsmäßigen Führung und Aufbewahrung von Büchern, Aufzeichnungen und Unterlagen in elektronischer Form sowie zum Datenzugriff (GoBD)](https://www.bundesfinanzministerium.de/) stellen Anforderungen u.a. an **Unveränderbarkeit**, **Nachvollziehbarkeit**, **Vollständigkeit**, **Zeitgerechtheit** und das Vorhandensein einer **Verfahrensdokumentation**.

## Was Zettel beiträgt

### PDF, DATEV und Verfahrensdokumentation

- Erzeugte Rechnungs-PDFs sind durch das eingebettete ZUGFeRD-XML inhaltlich identisch maschinen- und menschen-lesbar
- DATEV-Export (Format 700) erlaubt Übergabe an den Steuerberater in branchenüblichem Format
- Eine Verfahrensdokumentation, die Zettel vorausgefüllt erzeugt (**Einstellungen → Daten und Backup** → „Verfahrensdokumentation erzeugen“), und die dazugehörige [Vorlage](/Zettel/recht/verfahrensdokumentation/) zum Lesen

### Änderungsprotokoll

Datenbank-Trigger schreiben jede Änderung (Anlegen, Ändern, Löschen) an Rechnungen, Positionen, Zahlungen, Mahnungen, Ausgaben und ihren Zahlungen, Angebote und ihre Positionen, Kunden, Lieferanten, Einstellungen, Kleinunternehmer-Status, Ausgabenkategorien, Vorgänge, Pauschalen, Anlagen, Bankkonten, Kontoumsätzen und Kontoauszug-Salden, Skonti auf Ausgaben sowie jeden Abgabevermerk mit alten und neuen Werten in die Tabelle `audit_log`.

Die Tabelle ist append-only: Trigger verhindern das Ändern und Löschen von Zeilen, auch für Änderungen über die CLI. „Alle Geschäftsdaten löschen“ entfernt das Protokoll nicht.

### Abgabevermerke

Jeder Abgabevermerk steht in einer eigenen Tabelle:

- **Umsatzsteuer-Voranmeldung:** Was für eine Umsatzsteuer-Voranmeldung abgegeben wurde (Kennzahlen, Kennzahl 83, Datum, Weg, Transferticket, Protokoll-PDF), steht in `vat_filings`.
- **Anlage EÜR:** Was für eine Anlage EÜR abgegeben wurde (Kennzahlen, steuerpflichtiger Gewinn Kz 219, Datum, Weg, Transferticket, Protokoll-PDF unter `Steuer/EUER/<Jahr>/`), steht in `annual_filings`.
- **Umsatzsteuererklärung:** Sie steht ebenfalls in `annual_filings` (Kennzahlen, Kennzahl 816, Protokoll unter `Steuer/USt/<Jahr>/`).
- **Anmeldung der Sondervorauszahlung bei Dauerfristverlängerung:** Sie steht ebenfalls in `annual_filings` (angemeldeter Betrag, Kennzahl 38; Protokoll unter `Steuer/UStVA/<Jahr>/`).
- **Zusammenfassende Meldung:** Was für eine Zusammenfassende Meldung abgegeben wurde (alle Meldezeilen des Zeitraums, auch nach einer Berichtigung; Protokoll unter `Steuer/ZM/<Jahr>/`), steht in `zm_filings`.

Alle sind append-only, eine Korrektur ist ein weiterer Vermerk.

Die Voranmeldung für Dezember zieht die zuletzt vermerkte Sondervorauszahlung als Kennzahl 39 ab. „Alle Geschäftsdaten löschen“ entfernt die Vermerke nicht. Belege eines gemeldeten Zeitraums bleiben bewusst änderbar (mit Änderungsprotokoll), eine Sperre gibt es nicht; weichen die Werte danach vom letzten Vermerk ab, nennen Bericht und Aufgabenliste die fällige Berichtigung.

### Rechnungssiegel

Beim Ausstellen (und beim bewussten Zurücksetzen auf Entwurf) hängt Zettel ein Siegel an eine SHA-256-Hash-Kette über den Rechnungsinhalt (`invoice_seals`, ebenfalls append-only). Die Kette macht Änderungen sichtbar, die an ihr vorbei erfolgen; gegen gezielte Manipulation der Datenbank schützt sie nicht (siehe Tabelle unten).

### Integritätsprüfung

**Einstellungen → Daten und Backup** → „Integritätsprüfung (GoBD)“ vergleicht jede ausgestellte Rechnung mit ihrem Siegel und meldet unterbrochene Ketten, geänderte oder gelöschte Rechnungen. Das Änderungsprotokoll lässt sich als CSV exportieren.

### Löschen von Rechnungen

Im normalen Ablauf lassen sich Rechnungen mit vergebener Nummer nicht löschen und nicht ohne Stornorechnung stornieren; nur Entwürfe ohne Nummer können verworfen werden. Eine Ausnahme ist „Alle Geschäftsdaten löschen“ (**Einstellungen → Gefahrenbereich**): Es löscht auch ausgestellte Rechnungen; Änderungsprotokoll und Siegel bleiben, die Integritätsprüfung meldet die Rechnungen dann als gelöscht.

### Stornos und Rechnungsnummern

- Stornos werden als Credit Note **zusätzlich** angelegt, nicht als Löschung der Originalrechnung — die ursprüngliche Rechnungsnummer bleibt belegt
- Rechnungs-Nummern sind lückenlos: Entwürfe tragen nur einen Platzhalter, den die App als „Entwurf #…“ anzeigt (intern `DRAFT-…`); den echten Nummernzähler zieht Zettel erst beim Ausstellen (im Code: `displayInvoiceNumber()`). Gelöschte Entwürfe erzeugen keine Lücke.

## Was Zettel nicht leistet

Das musst du selbst sicherstellen. Die Übersicht nennt je GoBD-Aspekt den Stand in Zettel: „Teilweise“ heißt, Zettel unterstützt dich, aber nicht vollständig.

### Änderungsprotokoll und Siegel: Grenzen

**GoBD-Aspekt:** Append-only Audit-Log aller Änderungen

**Status: teilweise.** Änderungsprotokoll und Rechnungssiegel sind vorhanden (s. o.), aber **keine qualifizierte elektronische Signatur** und **kein Zeitstempel einer dritten Stelle**.

Die Hash-Kette ist ein einfacher SHA-256 ohne geheimen Schlüssel und ohne externen Anker, die Sperr-Trigger sind gewöhnliche SQLite-Trigger: Wer die Datenbank mit einem SQLite-Werkzeug bearbeitet, kann Trigger entfernen und die Kette neu berechnen oder die gesamte Datenbank ersetzen. Dagegen helfen Zugriffsschutz und Backups an getrennten Orten.

**Teil-Wiederherstellung:** Sie ersetzt nur die Kunden, entfernt dafür kurzzeitig alle Trigger und stellt sie wieder her; Änderungsprotokoll und Siegel bleiben unverändert, im Protokoll steht ein Eintrag `restore`. Rechnungen, Ausgaben, Bankumsätze, Meldungen und Einstellungen kommen nur mit einer vollständigen Wiederherstellung zurück, weil sie gemeinsam in die Zahlen vergangener Zeiträume und abgegebener Meldungen eingehen.

**Vollständige Wiederherstellung (auch der Umzug zwischen Desktop-App und Zettel Server):** Sie ersetzt Protokoll und Siegel durch die des Backups und stellt danach die Dateipfade der Belege und des Logos auf den Dokumente-Ordner um; jede umgestellte Zeile steht als Änderung ihres Dateipfads im Protokoll. Der Dateipfad ist nicht versiegelt, die Siegel bleiben gültig.

**Ausnahme von „append-only“ bis Version 0.27:** Eine Teil-Wiederherstellung des Bereichs Rechnungen ersetzte `invoice_seals` durch die Siegel des Backups (Siegel, die nach dem Backup entstanden waren, gingen verloren); auch das steht als `restore` im Protokoll.

Jede ausgestellte Rechnung ohne Siegel versiegelt Zettel beim Start nachträglich und zeigt einen Hinweis — der Nachweis beginnt für sie erst dann, den Hinweis also nicht übergehen. Angebote und ihre Positionen stehen seit 0.28 im Protokoll (versendete Angebote sind Handelsbriefe, § 147 Abs. 1 Nr. 2 und 3 AO); frühere Änderungen an ihnen sind nicht protokolliert.

Nicht protokolliert werden Vorlagen wiederkehrender Rechnungen und Ausgaben (Vorlagen, keine Belege; die aus einer Vorlage erzeugten Rechnungen und Ausgaben stehen im Protokoll) und die Zeiterfassung (Vorstufe: mit der Abrechnung halten die Rechnung und ihr Siegel die abgerechneten Werte fest, und das Freigeben von Zeiteinträgen einer stornierten Rechnung protokolliert Zettel selbst).

Ebenfalls nicht protokolliert und nicht Teil des Datenexports für die Betriebsprüfung ist die Liste der Vorgänge, die der Zettel Server vom Handy übernommen hat (`client_ops`): Sie schützt nur davor, einen Vorgang doppelt zu übernehmen; was er ändert, steht in den Tabellen, die er betrifft.

### Versionierung von Stammdaten

**GoBD-Aspekt:** Versionierung von Stammdaten (Kunde X hatte 2024 Adresse A, 2025 Adresse B)

**Status: teilweise.** Änderungen an Kunden, Lieferanten, Einstellungen und Ausgabenkategorien stehen mit alten und neuen Werten im Änderungsprotokoll, eine Versionierung der Stammdaten selbst gibt es nicht (der aktuelle Stand überschreibt den alten). Ausgestellte Rechnungen enthalten den damaligen Kundenstand (Snapshot beim Ausstellen).

### Verfahrensdokumentation

**GoBD-Aspekt:** Verfahrensdokumentation

**Status: teilweise.** Du musst sie selbst vervollständigen und verantworten — Zettel erzeugt sie mit den bekannten Angaben vorausgefüllt (Gliederung wie die [Vorlage](/Zettel/recht/verfahrensdokumentation/)), was es nicht wissen kann, bleibt als Platzhalter in eckigen Klammern; siehe Abschnitt [Du brauchst eine Verfahrensdokumentation](#du-brauchst-eine-verfahrensdokumentation).

### Aufbewahrung der Originale

**GoBD-Aspekt:** Aufbewahrung der Originale (Fristen siehe [Aufbewahrungsfristen](#aufbewahrungsfristen))

**Status: teilweise.** Liegt bei dir — Zettel legt die PDFs im Dokumente-Ordner ab (verbunden: im Dokumente-Ordner des Zettel Servers; siehe [Speicherorte](/Zettel/daten/speicherorte/)), Backup-Verantwortung ist deine.

### Zertifizierung

**GoBD-Aspekt:** Zertifizierung („GoBD-konform“)

**Status: nein.** Zettel hat keine Software-Zertifizierung. Eine solche ist auch rechtlich **nicht vorgeschrieben** — entscheidend ist, dass dein **Gesamtprozess** die GoBD erfüllt.

## Du brauchst eine Verfahrensdokumentation

Bei einer Betriebsprüfung kann das Finanzamt verlangen, deine **Verfahrensdokumentation** einzusehen — also eine schriftliche Beschreibung, wie du Belege erfasst, ablegst und aufbewahrst. Das ist **deine Pflicht**, nicht die der Software.

Eine Minimal-Verfahrensdokumentation für einen Solo-Selbstständigen mit Zettel sollte enthalten:

1. **Allgemein:** Wer (du), wo (Privatadresse / Büro), womit (Zettel v0.x.y, Plattform)
2. **Erfassung:** Wie kommen Belege rein? (Eingangsrechnung als ZUGFeRD-PDF oder XML → Ausgaben → Drop-Zone „Beleg hierher ziehen.“; Papierbelege als Foto oder Scan, etwa vom Handy über den Eingangsordner `Eingang/`; Kassenbons und Bescheide als Beleg am Vorgang; ob und wann du Papieroriginale nach dem Scannen vernichtest, regelst du hier)
3. **Bearbeitung:** Wer hat Zugriff (nur du), wann werden Rechnungen ausgestellt (in der Regel innerhalb 6 Monate nach Leistungserbringung gemäß § 14 UStG)
4. **Speicherung:** Wo liegen die PDFs (Dokumente-Ordner, siehe [Speicherorte](/Zettel/daten/speicherorte/)), wo die DB (siehe [Datenschutz](/Zettel/recht/datenschutz/)), wie wird gesichert (Backup-Funktion in Zettel → verschlüsseltes ZIP → externe Festplatte / NAS / Cloud nach Wahl), Rotations-Intervall
5. **Aufbewahrung:** Fristen siehe Abschnitt [Aufbewahrungsfristen](#aufbewahrungsfristen); Sicherstellung der Lesbarkeit über diesen Zeitraum (das eingebettete ZUGFeRD-XML hilft hier — PDF/A-3 ist langzeit-archivfähig)
6. **Datenzugriff:** Wie kann eine Betriebsprüfung auf die Daten zugreifen? → Export für die Betriebsprüfung (Datenüberlassung, Z3) oder DATEV-Export aus Zettel, plus die PDFs aus dem Jahresarchiv

Als Ausgangspunkt dient die Datei, die Zettel unter **Einstellungen → Daten und Backup** erzeugt; ihre Gliederung steht auch als [Vorlage](/Zettel/recht/verfahrensdokumentation/) zum Lesen bereit. Beide beschreiben auch die technischen Schutzmechanismen (Änderungsprotokoll, Siegel, Integritätsprüfung, Backup/Restore).

Eine weitere Vorlage ist die [Muster-Verfahrensdokumentation der Bundessteuerberaterkammer für die geordnete Belegablage](https://www.bstbk.de/) — frei verfügbar.

Die Seite [Verfahrensdokumentation](/Zettel/recht/verfahrensdokumentation/) zeigt, wo in der App du sie erzeugst, und enthält die leere Vorlage.

## Aufbewahrungsfristen

*Keine Rechtsberatung — Fristen im Einzelfall mit Steuerberater abstimmen.*

Die Fristen stammen aus § 147 AO.

| Unterlagen | Frist |
|---|---|
| Buchungsbelege, z. B. Ausgangs- und Eingangsrechnungen | 8 Jahre¹ |
| Bücher, Aufzeichnungen (auch die Zettel-Datenbank und DATEV-Exporte), Jahresabschlüsse, Inventare, Verfahrensdokumentation | 10 Jahre |
| Empfangene und abgesandte Handels- und Geschäftsbriefe (z. B. Angebote, Mahnungen, versendete E-Mails) | 6 Jahre |

¹ § 147 Abs. 3 AO in der Fassung des Bürokratieentlastungsgesetzes IV; gilt für Unterlagen, deren Aufbewahrungsfrist am 1.1.2025 noch nicht abgelaufen war.

Frist beginnt jeweils mit dem Schluss des Kalenderjahres, in dem der Beleg entstanden ist. Sie läuft nicht ab, solange die Steuer, für die die Unterlagen von Bedeutung sind, noch festgesetzt werden kann, z. B. bei laufender Betriebsprüfung (Ablaufhemmung, § 147 Abs. 3 Satz 5 AO).

**Du** musst sicherstellen, dass die Dateien aus dem Dokumente-Ordner (siehe [Speicherorte](/Zettel/daten/speicherorte/)) und die Backups so lange lesbar bleiben. Faustregel: 2× jährlich verschlüsseltes Backup auf externes Medium, zusätzlich Cloud nach Wahl. Während der Frist keine Belege oder Daten löschen; die Funktion „Alle Geschäftsdaten löschen“ gehört nicht in den Echtbetrieb.

## Wo deine Belege liegen

Die Ordner und Pfade stehen unter [Speicherorte](/Zettel/daten/speicherorte/) und in der Übersicht auf der Seite [Compliance und rechtliche Hinweise](/Zettel/recht/compliance/#speicherorte). Hier steht, was die Ablage für die GoBD bedeutet.

### Betriebsart „Verbunden“

Arbeitet die Desktop-App mit deinem Zettel Server (**Einstellungen → Zettel Server**), liegen Datenbank, Belege, Eingangsordner und Backups im Datenverzeichnis des Servers (`zettel.db`, `documents/`, `documents/Backups/`), nicht in einem Dokumente-Root dieses Rechners; die Backups macht der Server ([Backup und Umzug](/Zettel/server/backup-und-umzug/)).

Änderungsprotokoll, Rechnungssiegel und Integritätsprüfung gelten unverändert, denn der Server führt dieselbe Datenbank mit denselben Triggern. Mandanten und Sandbox gibt es verbunden nicht. Backup und Aufbewahrung der Serverdaten liegen bei dir (bei einem Hoster zusätzlich der Vertrag zur Auftragsverarbeitung, siehe [Datenschutz](/Zettel/recht/datenschutz/#zettel-server)).

**Beide Bestände sind getrennt:** Der Datenbestand auf diesem Rechner und der auf dem Server haben je eigene Nummernkreise und ein eigenes Änderungsprotokoll, und die Betriebsarten gleichen sich nicht ab. Wer nach einem Wechsel im alten Bestand weiterarbeitet, vergibt Rechnungsnummern ein zweites Mal; führe einen Bestand weiter und lasse den anderen nur als Sicherung liegen.

Ein Datenbestand zieht per Backup um ([Backup und Umzug](/Zettel/server/backup-und-umzug/)).

### PDF-Vorschau von Entwürfen

„PDF-Vorschau“ bei Rechnungs-, Stornorechnungs- und Angebotsentwürfen erzeugt eine Datei im Cache-Ordner der App (Windows `%LOCALAPPDATA%\digital.laux.zettel\pdf-preview`, Pfade für macOS und Linux unter [Datenschutz](/Zettel/recht/datenschutz/#daten-die-zettel-verarbeitet)), nicht im Dokumente-Root.

Sie ist **kein Beleg im Sinne der GoBD**: kein eingebettetes XML, kein PDF/A, kein Zahlungs-QR-Code, jede Seite trägt „ENTWURF“, es wird keine Nummer vergeben, nichts archiviert oder versioniert, und weder das Änderungsprotokoll noch die Siegelkette erfahren davon.

Zettel überschreibt die Datei je Dokument und löscht alle Vorschauen beim Start und beim Beenden der App; verschickst oder bewahrst du eine Vorschau selbst auf, ist das deine Entscheidung und kein Zettel-Beleg.

## Siehe auch

- [Compliance und rechtliche Hinweise](/Zettel/recht/compliance/)
- [Verfahrensdokumentation](/Zettel/recht/verfahrensdokumentation/)
- [Datenschutz](/Zettel/recht/datenschutz/)
- [Backup](/Zettel/daten/backup/)
- [Betriebsprüfung](/Zettel/export/betriebspruefung/)
