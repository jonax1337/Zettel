---
title: Erste Schritte
description: Von der Einrichtung beim ersten Start bis zur ersten ausgestellten Rechnung.
sidebar:
  order: 3
---

Hier richtest du Zettel ein und schreibst deine erste Rechnung. Du brauchst dafür deine Firmendaten, deine Steuernummer oder USt-IdNr. und einen ersten Kunden. Zettel installierst du vorher wie unter [Installation](/Zettel/start/installation/) beschrieben.

## Der Willkommen-Assistent

Beim ersten Start öffnet sich der Assistent **Willkommen bei Zettel**. Er hat vier Schritte und trägt deine Angaben in die Einstellungen ein. Mit **Weiter** und **Zurück** gehst du durch die Schritte.

1. **Schritt 1: Firma & Adresse.** Diese Angaben stehen im Briefkopf jeder Rechnung. Pflicht sind **Firmenname**, **Straße & Nr.**, **PLZ** und **Ort**. **Inhaber:in**, **E-Mail** und **Land** sind freiwillig. Beim Land ist **DE** vorbelegt (zweistelliger Ländercode).
2. **Schritt 2: Steuer.** Trage deine **Steuernummer** oder deine **USt-IdNr.** ein. Eine der beiden Angaben brauchst du, weil E-Rechnungen sie verlangen. Kleinunternehmer:innen geben üblicherweise nur die Steuernummer an. Wähle dann den **Umsatzsteuer-Status**. Zettel nimmt hier nichts für dich an, du musst eine Option wählen:
   - **Kleinunternehmer:in nach § 19 UStG:** Deine Rechnungen weisen keine Umsatzsteuer aus. Der Hinweistext wird automatisch ergänzt.
   - **Regelbesteuerung:** Deine Rechnungen weisen Umsatzsteuer aus.
3. **Schritt 3: Bankverbindung.** Bank, IBAN und BIC erscheinen im Fuß der Rechnung. Mit hinterlegter IBAN erzeugt Zettel auf EUR-Rechnungen automatisch einen EPC-QR-Code (Girocode), den deine Kundschaft mit der Banking-App scannen kann. Dieser Schritt ist freiwillig, du kannst ihn später in den Einstellungen nachholen.
4. **Fertig.** Mit **Loslegen** speicherst du die Angaben. Der Assistent erinnert dich noch an die nächsten Schritte: Kunden anlegen, Rechnung erstellen, Backup speichern.

:::note[Wenn du den Assistenten schließt]
Schließt du den Assistenten einfach, erscheint er beim nächsten Start wieder, solange noch kein Firmenname gespeichert ist. Mit **Nicht mehr anzeigen** blendest du ihn dauerhaft aus. Das gilt je Datenbank: Jeder Mandant und die Sandbox haben ihr eigenes Merkzeichen.
:::

:::note[Wenn es schon Belege gibt]
Gibt es schon Rechnungen oder Ausgaben, ändert der Assistent die Besteuerung nicht mehr. Einen Wechsel erfasst du dann mit Datum unter **Einstellungen → Steuern**, siehe [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/).
:::

## Ohne Assistenten einrichten

Du kannst alles auch von Hand eintragen. Auf der **Übersicht** zeigt Zettel dir dabei den Block **Erste Schritte** mit drei Aufgaben, die sich abhaken, sobald sie erledigt sind:

1. **Firmendaten eintragen**
2. **Ersten Kunden anlegen**
3. **Erste Rechnung schreiben**

Fehlen noch Firmenname, Anschrift oder Steuernummer bzw. USt-IdNr., zeigt die Übersicht außerdem die Meldung **Stammdaten unvollständig** mit dem Link **Firmendaten ergänzen**. Bis dahin lassen sich keine Rechnungen, Angebote und Mahnungen erzeugen.

## Unternehmensdaten

Unter **Einstellungen → Unternehmen** pflegst du die Angaben, die im Briefkopf jeder Rechnung stehen:

- **Firmenname** und **Inhaber:in**, dazu **E-Mail**, **Telefon** und **Website**.
- **Anschrift** mit **Straße und Hausnummer**, **PLZ**, **Ort** und **Land**. Das Land trägst du als zweistelligen Code ein, zum Beispiel DE. Diese Felder sind Pflicht für E-Rechnungen nach EN 16931.
- **Handelsregister** mit **Registergericht**, **Registernummer** und **Geschäftsführung**. Das brauchst du nur für GmbH und UG, bei Einzelunternehmen lässt du es leer.
- **Bankverbindung** mit **Bank**, **IBAN** und **BIC**. Eine IBAN zeigt Zettel in Vierergruppen an und markiert sie, wenn die Prüfsumme nicht stimmt.
- **Logo**: Wähle es mit **Wählen…**. Es erscheint im Kopf der Rechnung.

Mit **Speichern** am unteren Rand übernimmst du die Änderungen.

## Steuern

Unter **Einstellungen → Steuern** legst du fest, wie Zettel für dich rechnet:

- **Steuernummer** und **USt-IdNr.:** Du brauchst mindestens eine der beiden Angaben. Die USt-IdNr. brauchst du außerdem für Reverse-Charge-Rechnungen (Rechnungen, bei denen dein Kunde die Umsatzsteuer schuldet).
- **Bundesland des Finanzamts:** Das Land bestimmt die Feiertage, die Fristen verschieben.
- **Kleinunternehmerregelung:** Hier siehst du deinen aktuellen Status. Einen Wechsel erfasst du mit **Wechsel zur Regelbesteuerung erfassen** bzw. **Wechsel zur Kleinunternehmerregelung erfassen** und einem Datum. Er gilt sofort, nicht erst mit **Speichern**. Mehr dazu unter [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/).
- **Bei Regelbesteuerung** stellst du zusätzlich **Besteuerung der Umsätze** (nach Rechnungsdatum oder nach Zahlungseingang), **Voranmeldungszeitraum** (Quartal, Monat oder keine Voranmeldung) und **Dauerfristverlängerung** ein. Das sind die Angaben, die du aus dem Schreiben deines Finanzamts kennst. Einzelheiten stehen unter [UStVA](/Zettel/steuer/ustva/).

Weiter unten stehen die Angaben **Für ELSTER** und **Für die Steuer-Rücklage**. Für die Steuer-Rücklage trägst du unter anderem **Rechtsform**, **Kirchensteuer** und **Familienstand (Steuer)** ein. Das ist nur nötig, wenn Zettel dir ausrechnen soll, wie viel du zurücklegen solltest, siehe [Steuer-Rücklage](/Zettel/steuer/steuer-ruecklage/). Vorauszahlungen erfasst du als Vorgang „Steuerzahlung“, siehe [Vorgänge](/Zettel/finanzen/vorgaenge/).

## Nummernkreise und Vorgaben

Unter **Einstellungen → Belege und Nummern** legst du fest, wie Zettel Belege nummeriert. Es gibt vier Nummernkreise mit diesen Vorgaben:

| Nummernkreis | Format ab Werk |
|---|---|
| Rechnungen | `RE-{YYYY}-{NNNN}` |
| Angebote | `AN-{YYYY}-{NNNN}` |
| Mahnungen | `MA-{YYYY}-{NNNN}` |
| Ausgaben (interne Nummer) | `EX-{YYYY}-{NNNN}` |

Im Format stehen Platzhalter: `{YYYY}` für das Jahr, `{YY}` für das Jahr zweistellig, `{MM}` für den Monat und `{N}` bis `{NNNN}` für die laufende Nummer mit einer bis vier Stellen. `{NNNN}` ergibt zum Beispiel 0001. Ein Format ohne laufende Nummer lässt Zettel nicht zu, sonst wäre jede Nummer gleich.

Der **aktuelle Zähler** ist die zuletzt vergebene Nummer. Die nächste Nummer ist die danach. Unter dem Format zeigt Zettel sie als **Nächste Nummer** an. Mit dem Zähler 0 beginnt der Nummernkreis von vorn. Stelle den Zähler so ein, dass neue Nummern an deine bisherigen anschließen.

Darunter stehen die **Vorgaben für neue Belege**: **Standard-Zahlungsfrist (Tage)** (ab Werk 14), **Standard-Gültigkeit von Angeboten (Tage)** (ab Werk 30) und optional Skonto (ein Rabatt für schnelles Zahlen). Du kannst sie bei jedem Beleg ändern.

## Ersten Kunden anlegen

1. Öffne **Kunden** und klicke auf **Neuer Kunde**.
2. Trage **Name / Firma**, **Straße und Hausnummer**, **PLZ**, **Ort** und **Land** ein. Das sind die Pflichtfelder.
3. Ergänze bei Bedarf **Ansprechpartner:in**, **E-Mail**, **Telefon** und die **USt-IdNr.** des Kunden.
4. Klicke auf **Speichern**. Mit **Speichern & Rechnung erstellen** springst du direkt in eine neue Rechnung für diesen Kunden.

Mehr dazu unter [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/).

## Erste Rechnung schreiben

![Eine Rechnung im Entwurf, die direkt auf dem Blatt bearbeitet wird, mit mehreren Positionen und den Optionen zu Währung, PDF-Sprache und Reverse-Charge in der Seitenspalte.](../../../assets/screenshots/invoice-editor.png)

1. Klicke auf der Übersicht oder unter **Rechnungen** auf **Neue Rechnung**. Du schreibst direkt auf einem Blatt, das dem späteren PDF ähnelt.
2. Wähle bei **Kunde** den Kunden aus. Prüfe **Rechnungsdatum**, **Fällig am** und das **Leistungsdatum** (oder **Leistung von** und **Leistung bis**, wenn die Leistung über einen Zeitraum lief).
3. Klicke auf **Position**, trage **Leistung**, **Menge**, **Einheit** und **Einzelpreis** ein und prüfe den Satz in der Spalte **USt**. Bei Kleinunternehmer:innen entfällt diese Spalte. Mit **Aus Katalog** übernimmst du eine gespeicherte Leistung.
4. Klicke auf **Entwurf speichern**. Die Rechnung hat jetzt noch keine Nummer. Die Nummer steht auf dem Blatt erst nach dem Ausstellen.
5. Prüfe das Ergebnis mit **PDF-Vorschau**. Die Vorschau trägt auf jeder Seite „ENTWURF“. Dabei wird nichts ausgestellt, nummeriert oder archiviert.
6. Klicke auf **Rechnung ausstellen** und bestätige im Fenster mit **Rechnung ausstellen**. Unter **Versendet am** steht standardmäßig heute. Trage ein anderes Datum ein, wenn du die Rechnung nachträglich erfasst.

Beim Ausstellen bekommt die Rechnung ihre Nummer, gilt als versendet und wird versiegelt. Danach erzeugt Zettel das PDF. Du öffnest es mit **PDF öffnen**. Mit **Per E-Mail senden** übergibt Zettel die Rechnung samt PDF an dein Mail-Programm, abgeschickt wird sie dort.

Das PDF liegt unter `<Dokumente>/Zettel/Rechnungen/` mit der Rechnungsnummer als Dateiname, zum Beispiel `RE-2026-0001.pdf`. `<Dokumente>` ist der Ordner „Dokumente“ deines Betriebssystems. Sandbox und eigene Mandanten haben andere Ordner, siehe [Speicherorte](/Zettel/daten/speicherorte/).

:::caution
Eine ausgestellte Rechnung lässt sich nicht mehr ändern. Korrigieren kannst du sie per Stornorechnung. Solange die Rechnung versendet ist und noch keine Zahlung und keine Stornorechnung zu ihr erfasst sind, geht das auch über **Zurück zu Entwurf**. Die Rechnung behält dabei ihre Nummer. Fehlen beim Ausstellen noch Firmendaten, stellt Zettel nicht aus. Es meldet „Firmendaten unvollständig“, nennt, was fehlt, und bietet **Firmendaten ergänzen** an.
:::

Alles Weitere zur Rechnung steht unter [Rechnungen](/Zettel/verkauf/rechnungen/).

## Eingehende Rechnungen erfassen

Öffne **Ausgaben** und ziehe den Beleg in das Feld **Beleg hierher ziehen.** Das kann ein PDF, eine E-Rechnung als XML-Datei oder ein Foto sein. Zettel liest Lieferant, Datum und Betrag aus. Bei einem ZUGFeRD-PDF liest es die eingebettete XML-Datei und ordnet den Lieferanten über die USt-IdNr. zu. Mehr dazu unter [Ausgaben](/Zettel/einkauf/ausgaben/).

## Backup einrichten

Sichere deine Daten, bevor du ernsthaft loslegst. Das geht unter **Einstellungen → Daten und Backup**. Wie ein Backup funktioniert und wie du ein automatisches Backup einstellst, steht unter [Backup und Wiederherstellung](/Zettel/daten/backup/).

## Erst ausprobieren

Willst du Zettel erst mit Testdaten kennenlernen, aktiviere unter **Einstellungen → Daten und Backup** die **Sandbox**. Sie arbeitet mit einer getrennten Datenbank, deine echte Buchhaltung bleibt unberührt. Mehr dazu unter [Sandbox und Mandanten](/Zettel/daten/mandanten-und-sandbox/).

## Siehe auch

- [Die Oberfläche](/Zettel/start/oberflaeche/)
- [Einstellungen](/Zettel/daten/einstellungen/)
- [Rechnungen](/Zettel/verkauf/rechnungen/)
- [Steuer im Überblick](/Zettel/steuer/ueberblick/)
