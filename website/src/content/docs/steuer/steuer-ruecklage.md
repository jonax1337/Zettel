---
title: Steuer-Rücklage
description: Wie Zettel schätzt, wie viel du für Einkommensteuer, Gewerbesteuer und Umsatzsteuer zurücklegen solltest, und welche Angaben dafür nötig sind.
sidebar:
  order: 9
---

Als Selbstständige:r zahlst du Steuern erst nach dem Jahr oder in Vorauszahlungen. Die Steuer-Rücklage schätzt, wie viel von deinem bisherigen Gewinn du dafür beiseitelegen solltest. Das ist eine Schätzung zur Liquiditätsplanung, kein Steuerbescheid und keine Steuerberatung. Zettel gibt dabei nichts ab.

![Die Steuer-Rücklage mit der Hochrechnung aufs Jahr und der Aufstellung, wie viel noch zurückzulegen ist.](../../../assets/screenshots/tax-reserve.png)

## Wo du sie findest

- **Auswertungen → Steuer-Rücklage** zeigt die ganze Rechnung.
- Auf der **Übersicht** steht eine Karte „Steuer-Rücklage“ mit der Kurzfassung: die geschätzte Steuerlast des Jahres (hochgerechnet), das Vorausgezahlte, „Noch zurücklegen“ und „Bisher zurückzulegen“. Über „Details“ kommst du zur ganzen Seite.

## Jahr und Berechnungsstand wählen

1. Öffne **Auswertungen → Steuer-Rücklage**.
2. Wähle im Feld „Jahr“ das Jahr. Zettel zeigt zuerst das Jahr, das auch die Übersicht zeigt, normalerweise das laufende Jahr.
3. Wähle den Berechnungsstand:
   - „Stand heute“: Die Steuerlast folgt aus dem, was du bis heute wirklich erwirtschaftet hast. Das ist vorsichtig und ohne Hochrechnung. Es passt früh im Jahr oder bei stark schwankenden Einnahmen.
   - „Aufs Jahr hochgerechnet“: Zettel rechnet den bisherigen Gewinn linear auf das ganze Jahr hoch. Es passt, wenn deine bisherigen Zahlen den Jahresverlauf gut abbilden. Das ist der Standard.

## Was die Seite zeigt

Oben stehen drei Beträge:

- „Gewinn laut EÜR bis heute“, mit „Tag x von y“
- „Noch erwartet“: der Rest, den Zettel linear hochrechnet
- „Jahres-Prognose“: die Basis der Hochrechnung

Darunter steht „Noch zurücklegen“ als großer Betrag. Ein Balken zeigt, wie viel der Steuerlast du schon als Vorauszahlung geleistet hast. Hast du noch keine Vorauszahlung für das Jahr erfasst, steht dort ein Hinweis. Fällt nach der Schätzung keine Steuer an, steht dort, dass deine Vorauszahlungen zu viel gezahlt wären.

Der Abschnitt „So setzt sich das zusammen“ nennt die Posten:

| Posten | Bedeutung |
|---|---|
| Gewinn | Der Gewinn laut Anlage EÜR, bis heute oder aufs Jahr hochgerechnet. Ein Verlust zählt für die Steuer als 0 €. |
| Einkommensteuer | Nach dem Tarif des Jahres (§ 32a EStG). |
| Solidaritätszuschlag | Mit der Milderungszone. |
| Kirchensteuer | Mit dem Satz aus deinen Einstellungen. |
| Gewerbesteuer | Vor und nach der Anrechnung auf die Einkommensteuer (§ 35 EStG). Für Freiberufler:innen entfällt sie. |
| Umsatzsteuer bis heute | Die Summe deiner Voranmeldungen der begonnenen Zeiträume. Für Kleinunternehmer:innen entfällt sie, außer der Steuer auf Bezüge nach § 13b UStG und innergemeinschaftliche Erwerbe. Ist schon Umsatzsteuer ans Finanzamt gezahlt, steht sie als „Davon schon ans Finanzamt gezahlt“ darunter. |
| Summe der Steuerlast | Die Summe aus Einkommen-, Gewerbe- und Umsatzsteuer. |
| Geleistete Vorauszahlungen | Deine Vorauszahlungen auf Einkommen- und Gewerbesteuer. |
| Noch zurücklegen | Steuerlast minus Vorauszahlungen. |

Übersteigen deine Vorauszahlungen die geschätzte Steuerlast, nennt Zettel den Überschuss. Er ist nicht abgezogen, die Rücklage bleibt bei 0 €.

## Wie die Zahlen zustande kommen

- **Tarif:** Zettel nimmt den Tarif nach § 32a EStG für die Jahre 2024, 2025 und 2026 aus der Bekanntmachung des Bundesfinanzministeriums.
- **Gewinn:** Er ist der Überschuss der [Anlage EÜR](/Zettel/steuer/euer/) bis zum Stichtag (heute, für vergangene Jahre der 31.12.). Es gilt alles, was dort gilt: Einnahmen und Ausgaben zählen am Tag der Zahlung, dazu kommen beschränkt abziehbare Ausgaben, Pauschalen, Firmenwagen und die Abschreibung. Anlagen mit monatlicher Abschreibung zählen bis zum Monat des Stichtags. Abgänge zählen mit Erlös, Umsatzsteuer und Restbuchwert, sobald du sie erfasst hast.
- **Hochrechnung:** Zettel rechnet den Überschuss ohne die Umsatzsteuer darin linear aufs Jahr hoch. Die Umsatzsteuer im Überschuss lässt es unverändert, weil sie mit der nächsten Voranmeldung abfließt.
- **Umsatzsteuer:** Sie ist die Summe der Voranmeldungen der begonnenen Monate oder Quartale, wie unter **Einstellungen → Steuern** als Soll- oder Ist-Versteuerung eingestellt. Mehr zu Voranmeldungen unter [UStVA](/Zettel/steuer/ustva/).
- **Steuerzahlungen** aus den [Vorgängen](/Zettel/finanzen/vorgaenge/) zählen für das Jahr, für das du sie geleistet hast: Einkommen- und Gewerbesteuer als Vorauszahlung, gezahlte Umsatzsteuer (abzüglich Erstattungen) mindert die noch offene Umsatzsteuer. Erfasse jede Vorauszahlung deshalb als Vorgang mit dem richtigen Jahr, sonst fehlt sie hier.

## Angaben in den Einstellungen

Zettel schätzt mit deinem Steuerprofil unter **Einstellungen → Steuern**, Abschnitt „Für die Steuer-Rücklage“:

- „Rechtsform“: „Freiberufler (keine Gewerbesteuer)“ oder „Gewerbetreibender“.
- „Gewerbe-Hebesatz (%)“: der Hebesatz deiner Gemeinde, nur bei „Gewerbetreibender“. Der Bundesdurchschnitt liegt bei etwa 400 %.
- „Kirchensteuer“: „keine Kirchensteuer“, „8 % (BY, BW)“ oder „9 % (übrige Länder)“.
- „Familienstand (Steuer)“: „ledig“ oder „verheiratet (Splittingtarif)“.
- „Weitere Jahreseinkünfte (zu versteuerndes Einkommen ohne Zettel-Gewinn, € pro Jahr)“: das zu versteuernde Einkommen aus allen anderen Einkünften, etwa aus Anstellung, Rente oder Vermietung. Bei Zusammenveranlagung trägst du das gemeinsame Einkommen ein. Du findest es im letzten Steuerbescheid in der Zeile „zu versteuerndes Einkommen“. Steckt dort schon ein Gewinn aus deiner Selbstständigkeit drin, zieh ihn ab. Trage nicht das Bruttogehalt ein: Es liegt deutlich höher und würde die Rücklage zu hoch ansetzen. Die Rücklage rechnet als Aufschlag: Einkommensteuer auf das gesamte Einkommen minus Einkommensteuer nur auf dieses Einkommen.

Mehr zu den Einstellungen unter [Einstellungen](/Zettel/daten/einstellungen/).

### Pauschal-Modus

Wenn dir die genaue Rechnung zu kompliziert ist, kannst du daneben eine Pauschale anzeigen lassen. Schalte unter **Einstellungen → Steuern** im Abschnitt „Pauschale Rücklage“ die Option „Pauschal-Modus zusätzlich anzeigen“ ein und stelle den „Prozentsatz der Einnahmen (brutto)“ mit dem Regler ein (0 bis 50 %). Als Daumenwert für Solo-Selbstständige nennt Zettel 30 %.

Die Seite zeigt dann „Detail gegen Pauschale“: die „Detail-Rücklage“ aus dem Tarif, die „Pauschale“ (der Prozentsatz der Einnahmen bis heute, mit Umsatzsteuer) und die „Differenz“. Du entscheidest, welcher Wert dir mehr nützt.

## Grenzen

:::caution[Nur ein grober Anhalt]
Verwende die Zahl als groben Anhalt für Rücklagen, nicht für die Steuererklärung. Nicht berücksichtigt sind Werbungskosten, Sonderausgaben, außergewöhnliche Belastungen, Verlustvorträge, individuelle Freibeträge, der Abzug der Kirchensteuer als Sonderausgabe und Nebenberuf-Spezialfälle jenseits einer einfachen Grenzsteuer. Für eine verbindliche Steuererklärung wende dich an deine Steuerberatung.
:::

## Siehe auch

- [Steuer im Überblick](/Zettel/steuer/ueberblick/)
- [Anlage EÜR](/Zettel/steuer/euer/)
- [Umsatzsteuer-Voranmeldung](/Zettel/steuer/ustva/)
- [Vorgänge](/Zettel/finanzen/vorgaenge/)
