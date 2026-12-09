---
title: Kleinunternehmerregelung (§ 19 UStG)
description: Wie du in Zettel die Kleinunternehmerregelung einstellst, was sie in Rechnungen und Auswertungen ändert und wie du den Wechsel zur Regelbesteuerung mit Datum erfasst.
sidebar:
  order: 2
---

Als Kleinunternehmer:in nach § 19 UStG weist du auf deinen Rechnungen keine Umsatzsteuer aus und kannst keine Vorsteuer abziehen (die Umsatzsteuer, die Lieferanten dir berechnen). Zettel unterstützt das als feste Betriebsart. Diese Seite erklärt, wie du sie einstellst, was sich dadurch ändert und wie du später zur Regelbesteuerung wechselst.

## Status einstellen

1. Öffne **Einstellungen → Steuern**.
2. Im Bereich „Kleinunternehmerregelung“ steht dein aktueller Status: „Kleinunternehmer:in nach § 19 UStG“ oder „Regelbesteuerung“, bei einem Wechsel mit dem Datum („seit …“).
3. Trage deine Steuernummer ein. Als Kleinunternehmer:in reicht sie aus, die USt-IdNr. brauchst du nur für Reverse-Charge-Rechnungen.
4. Prüfe das Feld „Hinweistext nach § 19 UStG“. Dieser Text steht auf deinen Rechnungen; Zettel fügt ihn automatisch ein. Du kannst den Wortlaut ändern.

Beim ersten Einrichten wählst du den Status einmal. Sobald du Rechnungen oder Ausgaben erfasst hast, ändert Zettel den Status von Beginn an nicht mehr, weil das vergangene Jahre umschreiben würde. Dann erfasst du einen Wechsel mit Datum (siehe unten).

## Was sich in Zettel ändert

**Rechnungen.** Rechnungen weisen keine Umsatzsteuer aus und tragen den Hinweis nach § 19 UStG. Eine Rechnung trägt den Status, mit dem sie angelegt wurde. Das gilt auch für Entwürfe, wenn du sie später ausstellst. Neue Rechnungen erhalten den aktuellen Status.

**Ausgaben.** Zettel wertet jede Ausgabe nach dem Status an ihrem Rechnungsdatum aus: Als Kleinunternehmer:in zählt der Bruttobetrag als Ausgabe, als Regelbesteuerte:r der Nettobetrag mit abziehbarer Vorsteuer.

**Auswertungen.** Die Steuerseiten nehmen den Status zum Datum des Belegs:

| Seite | Was sich ändert |
|---|---|
| [UStVA](/Zettel/steuer/ustva/) | Im ganzen Zeitraum Kleinunternehmer:in: Du schuldest keine Umsatzsteuer, es entfallen Umsatzsteuer, Vorsteuer und Zahllast. Vorsteuer aus der Zeit als Kleinunternehmer:in zählt nicht. |
| [Umsatzsteuererklärung](/Zettel/steuer/umsatzsteuererklaerung/) | Wer das ganze Jahr Kleinunternehmer:in war, gibt keine ab (§ 19 Abs. 1 Satz 2 UStG). |
| [Zusammenfassende Meldung](/Zettel/steuer/zusammenfassende-meldung/) | Kleinunternehmer:innen geben keine ab (§ 18a Abs. 4 UStG). |
| [Anlage EÜR](/Zettel/steuer/euer/) | Einnahmen aus der Zeit als Kleinunternehmer:in stehen in eigenen Zeilen, Ausgaben zählen brutto. |
| [Steuer-Rücklage](/Zettel/steuer/steuer-ruecklage/) | Die Umsatzsteuer entfällt (bei Kleinunternehmer:innen nur die Steuer auf Bezüge nach § 13b UStG und auf innergemeinschaftliche Erwerbe). |
| [DATEV-Export](/Zettel/export/datev/) | Rechnungen gehen auf das Konto für steuerfreie Umsätze, Ausgaben aus der Zeit als Kleinunternehmer:in auf das Konto ohne Vorsteuerabzug. |

Eine Ausnahme gilt auch als Kleinunternehmer:in: Bezüge von Unternehmern aus dem Ausland (§ 13b UStG) und Waren, die ein EU-Lieferant ohne Umsatzsteuer an deine USt-IdNr. liefert (innergemeinschaftlicher Erwerb), musst du trotzdem versteuern. Du kannst diese Steuer nicht als Vorsteuer abziehen und gibst dafür eine Voranmeldung ab (§ 18 Abs. 4a UStG). Zettel zeigt in diesem Fall die Zahllast und erzeugt eine Voranmeldung.

Die Pflicht zur E-Rechnung beim Ausstellen gilt nicht für Kleinunternehmer:innen. Mehr dazu unter [E-Rechnung](/Zettel/verkauf/e-rechnung/).

## Umsatzgrenzen im Blick behalten

Seit 2025 darfst du Kleinunternehmer:in bleiben, solange dein Gesamtumsatz im Vorjahr höchstens **25.000 €** und im laufenden Jahr höchstens **100.000 €** beträgt (§ 19 Abs. 1 UStG). Liegst du genau auf einer Grenze, gilt sie noch als nicht überschritten.

Solange du Kleinunternehmer:in bist, zeigt die **Übersicht** deinen Umsatz des Jahres und des Vorjahres neben den Grenzen. Die Aufgabenliste warnt:

- ab 80 % der 100.000 €,
- wenn die Grenze überschritten ist (schon der Umsatz, mit dem du sie überschreitest, ist nicht mehr steuerfrei),
- und kündigt die Regelbesteuerung für das Folgejahr an, sobald dein Umsatz 25.000 € übersteigt.

Im Jahr der Neugründung gilt die Grenze von 25.000 € schon für das laufende Jahr (BMF-Schreiben vom 18.3.2025). Ein Gründungsdatum kennt Zettel nicht, deshalb steht das nur als Hinweis da.

So rechnet Zettel den Gesamtumsatz nach § 19 Abs. 2 UStG:

- Er besteht aus den **Zahlungseingängen** auf Rechnungen in Zettel, netto. Erstattungen auf Stornorechnungen mindern ihn.
- Dazu kommen die sonstigen Einnahmen unter [Vorgänge](/Zettel/finanzen/vorgaenge/). Zettel weiß nicht, welche davon nicht steuerbar sind, und zählt sie alle mit.
- Sonstige Leistungen mit Leistungsort im Ausland zählen nicht, Ausfuhren und innergemeinschaftliche Lieferungen schon.

:::caution
Zettel kennt nur Umsätze, die du in Zettel erfasst hast. Umsätze außerhalb von Zettel, steuerfreie Umsätze nach § 4 Nr. 8 ff. UStG und Verkäufe von Anlagevermögen unterscheidet Zettel nicht. Behalte die Grenzen deshalb selbst im Blick.
:::

## Wechsel erfassen

Den Wechsel zwischen Kleinunternehmerregelung und Regelbesteuerung erfasst du mit einem Datum. Der Status gilt ab diesem Tag. Zettel führt die Zeiträume in einer Liste, bewahrt sie auf und protokolliert jede Änderung im Änderungsprotokoll.

1. Öffne **Einstellungen → Steuern**.
2. Klicke im Bereich „Kleinunternehmerregelung“ auf „Wechsel zur Regelbesteuerung erfassen“ (bei Regelbesteuerung entsprechend auf „Wechsel zur Kleinunternehmerregelung erfassen“).
3. Wähle das Datum im Feld „Wechsel zur Regelbesteuerung ab“.
4. Lies die Hinweise unter dem Feld. Sie nennen ausgestellte Rechnungen und Entwürfe, die ab diesem Tag noch den bisherigen Status tragen.
5. Klicke auf „Wechsel erfassen“.

Der Wechsel gilt sofort, nicht erst mit „Speichern“.

Wann ein Wechsel möglich ist, sagt Zettel unter dem Datumsfeld:

- **Zur Regelbesteuerung:** Ab dem 1. Januar, wenn der Vorjahresumsatz 25.000 € überschritten hat oder du auf die Regelung verzichtest (der Verzicht bindet fünf Jahre). Im laufenden Jahr ab dem Umsatz, mit dem 100.000 € überschritten werden.
- **Zur Kleinunternehmerregelung:** Ab dem 1. Januar eines Jahres, wenn der Vorjahresumsatz 25.000 € nicht überschritten hat und ein Verzicht dich nicht mehr bindet.

Beim Erfassen prüft Zettel nur das Datum: Es muss gewählt sein, darf nicht in der Zukunft liegen und muss nach dem letzten erfassten Wechsel liegen. Ob die Voraussetzungen erfüllt sind, klärst du mit deiner Steuerberatung.

Hast du dich vertan, nimmst du den letzten Wechsel mit „Zurücknehmen“ in der Liste der Zeiträume zurück. Die Schaltfläche gibt es nur für den letzten Wechsel.

### Was der Wechsel für bestehende Belege bedeutet

- Ein Wechsel ändert abgeschlossene Jahre nicht, weil Auswertungen den Status zum Datum des Belegs nehmen.
- **Ausgestellte Rechnungen** bleiben, wie sie sind. Korrigiere sie bei Bedarf mit einer Stornorechnung.
- **Rechnungsentwürfe** behalten den bisherigen Status auch beim Ausstellen. Lege sie nach dem Wechsel neu an.

### Nach dem Wechsel zur Regelbesteuerung

Danach musst du unter anderem Umsatzsteuer-Voranmeldungen abgeben. Stelle dafür unter **Einstellungen → Steuern** die Besteuerung der Umsätze, den Voranmeldungszeitraum und, falls das Finanzamt sie bewilligt hat, die Dauerfristverlängerung ein. Alles Weitere steht unter [UStVA](/Zettel/steuer/ustva/).

Wechselt der Status mitten in einem Zeitraum, trägt Zettel die steuerfreien Umsätze aus der Zeit als Kleinunternehmer:in in die UStVA ein (Kennzahl 48).

## Siehe auch

- [Steuer im Überblick](/Zettel/steuer/ueberblick/)
- [UStVA](/Zettel/steuer/ustva/)
- [Einstellungen](/Zettel/daten/einstellungen/)
- [Rechnungen](/Zettel/verkauf/rechnungen/)
