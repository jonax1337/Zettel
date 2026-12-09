---
title: Umsatzsteuer-Voranmeldung (UStVA)
description: Wie du die Umsatzsteuer-Voranmeldung in Zettel für einen Monat oder ein Quartal berechnen lässt, die Kennzahlen liest und die Voranmeldung abgibst.
sidebar:
  order: 3
---

Die Umsatzsteuer-Voranmeldung (UStVA) meldet dem Finanzamt, wie viel Umsatzsteuer du für einen Monat oder ein Quartal schuldest oder erstattet bekommst. Zettel rechnet sie aus deinen Belegen, sendet sie auf Wunsch direkt an ELSTER oder erzeugt eine Datei für Mein ELSTER. Als Kleinunternehmer:in brauchst du sie meist nicht (siehe [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/)).

![Die Umsatzsteuer-Voranmeldung für das vierte Quartal mit Kennzahlen und Beträgen.](../../../assets/screenshots/ustva.png)

## Voraussetzungen in den Einstellungen

Zettel nimmt für die UStVA diese Angaben aus **Einstellungen → Steuern** und **Einstellungen → Unternehmen**:

- „Steuernummer“ und „Bundesland des Finanzamts“. Zettel rechnet die Steuernummer aus der Nummer deines Bescheids und dem Bundesland in das Format um, das ELSTER erwartet. Das Ergebnis siehst du unter dem Feld „Bundesland des Finanzamts“.
- „Voranmeldungszeitraum“: „Quartal“, „Monat“ oder „keine Voranmeldung (vom Finanzamt befreit)“. Wähle, was im Schreiben deines Finanzamts steht: monatlich bei mehr als 9.000 € Umsatzsteuer im Vorjahr, sonst vierteljährlich. Bei „keine Voranmeldung“ zeigt Zettel die Quartale nur zur Übersicht an.
- „Besteuerung der Umsätze“: „Soll-Versteuerung (nach Rechnungsdatum, Standard)“ oder „Ist-Versteuerung (nach Zahlungseingang, § 20 UStG)“. Die Ist-Versteuerung gibt es nur mit Genehmigung des Finanzamts.
- „Dauerfristverlängerung“: Jede Voranmeldung ist dann einen Monat später fällig (§ 46 UStDV). Bei monatlicher Abgabe gehört dazu eine Sondervorauszahlung (siehe unten).
- Name und Anschrift deines Unternehmens unter **Einstellungen → Unternehmen**.

Fehlt für die XML-Datei oder den Versand eine Angabe, schreibt Zettel „Keine XML-Datei:“ und nennt, was fehlt.

## Zeitraum wählen

1. Öffne **Auswertungen → UStVA**.
2. Wähle im ersten Feld „Jahr“ das Jahr. Zur Auswahl stehen das aktuelle Jahr und die zwei Jahre davor.
3. Wähle im zweiten Feld den „Monat“ oder das „Quartal“, je nach deinem Voranmeldungszeitraum. Zettel zeigt zuerst den laufenden Zeitraum.

Aus der Aufgabenliste auf der **Übersicht** öffnest du die UStVA direkt mit dem passenden Zeitraum.

## Was die Seite zeigt

Oben stehen drei Beträge:

- „Umsatzsteuer“: die Steuer auf deine Umsätze und auf Bezüge aus dem Ausland, die du selbst versteuerst.
- „Abziehbare Vorsteuer“: die Umsatzsteuer aus deinen Eingangsrechnungen, die du abziehen darfst.
- „Zahllast“ oder „Erstattung“: der Unterschied, das ist Kennzahl 83. Solange der Zeitraum noch läuft, steht „bisher“ dabei.

Darunter nennt Zettel den Zeitraum und die Art der Versteuerung. In der Tabelle steht je Zeile eine **Kennzahl**, das ist eine Feldnummer im amtlichen Formular, mit Beschreibung und Betrag. Unter jeder Beschreibung erklärt Zettel in einem Satz, woraus der Betrag entsteht. Kennzahlen ohne Betrag blendet Zettel aus. Mit der Schaltfläche „… Kennzahlen ohne Betrag zeigen“ (vorn steht die Anzahl) siehst du sie.

| Kennzahl | Bedeutung |
|---|---|
| 81 | Lieferungen und Leistungen zu 19 % (Bemessungsgrundlage) |
| 86 | Lieferungen und Leistungen zu 7 % (Bemessungsgrundlage) |
| 41 | Innergemeinschaftliche Lieferungen (steuerfrei) |
| 21 | Nicht steuerbare sonstige Leistungen im EU-Ausland (§ 18b S. 1 Nr. 2 UStG) |
| 43 | Steuerfreie Ausfuhrlieferungen |
| 45 | Übrige nicht steuerbare Umsätze (Leistungsort nicht im Inland) |
| 48 | Steuerfreie Umsätze als Kleinunternehmer (§ 19 Abs. 1 UStG) |
| 46, 47 | § 13b-Leistungen eines EU-Unternehmers: Bemessungsgrundlage und Steuer |
| 84, 85 | § 13b-Leistungen eines Drittland-Unternehmers: Bemessungsgrundlage und Steuer |
| 89, 93 | Innergemeinschaftliche Erwerbe zu 19 % und zu 7 % |
| 61 | Vorsteuer aus dem innergemeinschaftlichen Erwerb |
| 66 | Abziehbare Vorsteuer aus Eingangsrechnungen |
| 67 | Vorsteuer aus § 13b-Leistungen |
| 39 | Abzug der Sondervorauszahlung (nur mit Dauerfristverlängerung) |

## Wie die Zahlen zustande kommen

- **Umsätze (81, 86):** Zettel nimmt Rechnungen mit dem Status „Versendet“, „Teilbezahlt“ oder „Bezahlt“. Bei Soll-Versteuerung zählt das Rechnungsdatum, bei Ist-Versteuerung die Zahlung (bei Teilzahlungen anteilig). Stornorechnungen zählen negativ. Sonstige Einnahmen unter [Vorgänge](/Zettel/finanzen/vorgaenge/) zu 19 % oder 7 % zählen zum Zahlungsdatum mit.
- **Vorsteuer (66):** Zettel nimmt die Vorsteuer aus Ausgaben mit dem Status „Offen“, „Teilbezahlt“ oder „Bezahlt“ und aus sonstigen Ausgaben, nicht aus der Zeit als Kleinunternehmer:in. Ein Skonto auf eine Ausgabe mindert sie im Zeitraum des Skontos um seinen Steueranteil.
- **Reverse Charge (46, 47, 84, 85, 67):** Bei Leistungen von Unternehmern aus dem Ausland (§ 13b UStG) schuldest du die Steuer selbst, und zwar mit dem Satz, den du an der Position der Ausgabe gewählt hast (19 % oder 7 %, vorgewählt 19 %). Dieselbe Steuer ziehst du als Vorsteuer (67) wieder ab.
- **Innergemeinschaftlicher Erwerb (89, 93, 61):** Liefert dir ein EU-Lieferant Ware ohne Umsatzsteuer an deine USt-IdNr., versteuerst du den Erwerb in Deutschland (§ 1a UStG). Die Steuer darauf rechnet ELSTER aus. Zettel setzt dieselbe Steuer als Vorsteuer (61) an. Welche Art ein Bezug ist, wählst du an der Ausgabe im Feld „Umsatzsteuer“.
- **Rundung:** Wie in ELSTER sind Bemessungsgrundlagen auf volle Euro abgeschnitten, Steuerbeträge behalten ihre Cent.
- **Nicht enthalten:** Erwerbe zu anderen Sätzen als 19 % und 7 % (Kennzahl 90, 95 und 98), § 13b-Umsätze nach dem Grunderwerbsteuergesetz (Kennzahl 73 und 74), Einfuhren aus dem Drittland (Einfuhrumsatzsteuer, Kennzahl 62), Sonderfälle und Korrekturen aus früheren Zeiträumen. Sach- und Nutzungsentnahmen zählen nur, soweit du sie als Pauschale (private Nutzung von Firmenwagen und Anlagegütern) oder als Abgang im Anlageverzeichnis erfasst hast.

### Als Kleinunternehmer:in

Warst du den ganzen Zeitraum Kleinunternehmer:in, schuldest du keine Umsatzsteuer und kannst keine Vorsteuer abziehen. Zettel zeigt dann einen Hinweis statt einer Zahllast: Umsatzsteuer, Vorsteuer und Zahllast entfallen.

Eine Voranmeldung gibst du trotzdem ab, wenn du Steuer auf Bezüge nach § 13b UStG oder auf innergemeinschaftliche Erwerbe schuldest (§ 18 Abs. 4a UStG) oder wenn ein Skonto auf eine Ausgabe aus der Zeit der Regelbesteuerung Vorsteuer zurücknimmt (§ 17 UStG). Zettel zeigt dann diese Zahllast. Wechselt der Status im Zeitraum, trägt Zettel deine steuerfreien Umsätze als Kleinunternehmer:in in Kennzahl 48 ein, in vollen Euro. Kennzahl 48 gehört in den Zeitraum der Leistung. Zettel nimmt dafür wie bei der Soll-Versteuerung das Rechnungsdatum.

### Sondervorauszahlung bei Dauerfristverlängerung

Gibst du monatlich mit Dauerfristverlängerung ab, zeigt die UStVA unter der Tabelle den Abschnitt „Sondervorauszahlung“ mit dem Vorschlag von Zettel: ein Elftel der Vorauszahlungen des Vorjahres, anzumelden in Kennzahl 38 und zu zahlen bis zum 10. Februar (fällt der Tag auf ein Wochenende oder einen Feiertag, gilt der nächste Werktag, siehe [Fristen](/Zettel/steuer/ueberblick/#fristen)). Warst du im Vorjahr nur einen Teil des Jahres tätig oder fängst du gerade an, rechnest du den Betrag selbst (§ 47 UStDV).

1. Melde die Sondervorauszahlung bei ELSTER an. Zettel sendet sie nicht.
2. Klicke in Zettel im Abschnitt „Sondervorauszahlung“ auf „Anmeldung vermerken“ und trage den angemeldeten Betrag in ganzen Euro in „Angemeldete Sondervorauszahlung (Kennzahl 38)“ ein.
3. Erfasse die Zahlung unter [Vorgänge](/Zettel/finanzen/vorgaenge/) als Steuerzahlung Umsatzsteuer für das Jahr.

Die Voranmeldung für Dezember zieht den vermerkten Betrag als Kennzahl 39 ab. Ohne vermerkte Anmeldung ist der Betrag 0 €. Die Zeile bleibt dann ausgeblendet, bis du „… Kennzahlen ohne Betrag zeigen“ wählst. Dort steht der Hinweis, dass keine Anmeldung vermerkt ist.

## Voranmeldung abgeben

Du hast drei Wege. Auf jedem prüfst du die Zahlen vorher selbst.

### Direkt aus Zettel an ELSTER senden

Klicke auf „An ELSTER senden“. Zettel prüft die Meldung, sendet sie und vermerkt die Abgabe selbst. Die Schaltfläche erscheint nur, wenn die Schnittstelle zu ELSTER in deiner Installation vorhanden ist. Den Ablauf und die Voraussetzungen erklärt [Direktversand an ELSTER](/Zettel/steuer/elster/). Die Wirtschafts-Identifikationsnummer aus **Einstellungen → Steuern** geht ab 2025 mit. Fehlt sie, weist ELSTER darauf hin, die Anmeldung geht trotzdem.

### XML-Datei für Mein ELSTER

1. Klicke auf „XML für Mein ELSTER“ und speichere die Datei.
2. Öffne Mein ELSTER und wähle Umsatzsteuer-Voranmeldung → Datenübernahme → XML-Import. Lade die Datei hoch.
3. Prüfe das ausgefüllte Formular in Mein ELSTER und sende es dort selbst ab.
4. Vermerke die Abgabe in Zettel (siehe unten).

Die Datei enthält nur die Nutzdaten der Voranmeldung. Mein ELSTER füllt damit das Formular.

### Von Hand eintragen

Klicke auf „Als CSV speichern“ oder lies die Werte von der Seite ab und trage sie in Mein ELSTER ein. Oder gib sie deiner Steuerberatung.

## Abgabe vermerken

Im Abschnitt „Abgabe“ unter der Tabelle hältst du fest, dass du abgegeben hast. Das ist wichtig, damit Zettel später erkennt, ob sich Werte nach der Abgabe geändert haben. Der Jahresabschluss und die Aufgabenliste nutzen den Vermerk.

1. Klicke auf „Abgabe vermerken“.
2. Trage das Datum unter „Abgegeben am“ ein.
3. Wähle den „Weg“: „Mein ELSTER, XML-Datei hochgeladen“, „Mein ELSTER, Formular ausgefüllt“, „über die Steuerberatung“ oder „anders“.
4. Trage das „Transferticket“ ein. Es steht im Übermittlungsprotokoll von ELSTER.
5. Wähle bei „Übermittlungsprotokoll (PDF)“ mit „PDF wählen…“ das Protokoll aus. Optional schreibst du eine „Notiz“.
6. Klicke auf „Vermerken“.

Zettel hält die Kennzahlen so fest, wie sie jetzt berechnet sind. Vermerke nur, was genau so abgegeben ist: Im Übermittlungsprotokoll muss Kennzahl 83 den Betrag zeigen, den Zettel im Dialog nennt. Ein Vermerk lässt sich nicht mehr ändern. Ein Transferticket nimmt Zettel nur einmal an.

Die Tabelle „Abgabe“ zeigt dann „Abgegeben am“, „Weg“, „Transferticket“ und Kennzahl 83. Über „Protokoll“ öffnest du das gespeicherte Übermittlungsprotokoll.

Ist ein Zeitraum noch nicht vermerkt, steht dort „Für … ist noch keine Abgabe vermerkt.“

## Berichtigung

Ändern sich Werte nach der Abgabe, zum Beispiel weil du einen Beleg nachträglich erfasst hast, weist Zettel darauf hin: „Die Werte haben sich seit der Abgabe am … geändert.“ Gib dann eine berichtigte Voranmeldung ab. Die nächste XML-Datei ist als berichtigte Anmeldung gekennzeichnet (Kennzahl 10). Aus Zettel sendest du sie mit „Berichtigung senden“. Danach vermerkst du sie mit „Berichtigte Abgabe vermerken“.

Zettel sperrt Belege eines gemeldeten Zeitraums nicht. Du kannst sie ändern, jede Änderung steht im Änderungsprotokoll. Weichen die Werte dann vom letzten Vermerk ab, nennen Bericht und Aufgabenliste die fällige Berichtigung.

## Hinweise und Grenzen

:::caution
Zettel rechnet aus den erfassten Belegen und ersetzt keine Steuerberatung. Lass die Werte vor der Abgabe von deiner Steuerberatung prüfen. Die Verantwortung für die abgegebenen Werte bleibt in jedem Fall bei dir.
:::

- Die UStVA bereitet Zettel für jeden Weg vor. Direkt senden kann Zettel sie für die Jahre 2024 bis 2026.
- Was du für die Steuer zurücklegen solltest, zeigt die [Steuer-Rücklage](/Zettel/steuer/steuer-ruecklage/).

## Siehe auch

- [Direktversand an ELSTER](/Zettel/steuer/elster/)
- [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/)
- [Zusammenfassende Meldung](/Zettel/steuer/zusammenfassende-meldung/)
- [Jahresabschluss](/Zettel/steuer/jahresabschluss/)
- [Ausgaben](/Zettel/einkauf/ausgaben/)
- [Einstellungen](/Zettel/daten/einstellungen/)
