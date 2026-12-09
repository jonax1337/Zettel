---
title: Anlagen
description: "Anschaffungen über mehrere Jahre abschreiben: Anlageverzeichnis, AfA, GWG, Sammelposten, Abgang und Anlage AVEÜR."
sidebar:
  order: 3
---

Was länger als ein Jahr hält, setzt du in der Regel nicht im Kaufjahr voll als Ausgabe ab. Du verteilst die Kosten über die Nutzungsdauer. Diese Verteilung heißt Abschreibung oder AfA (Absetzung für Abnutzung). Für günstige Güter gibt es Ausnahmen: Bis 800 € ohne Umsatzsteuer darfst du ein geringwertiges Wirtschaftsgut (GWG) im Kaufjahr voll absetzen, und für Güter über 250 € bis 1.000 € ohne Umsatzsteuer gibt es alternativ den Sammelposten, der über fünf Jahre läuft. Beides steht unter [Abschreibungsmethoden](#abschreibungsmethoden). Zettel führt dafür das Anlageverzeichnis unter **Finanzen → Anlagen** und rechnet die AfA aus Kosten, Datum und Methode.

![Das Anlageverzeichnis mit Anschaffungen, Abschreibung, Kosten und Buchwert.](../../../assets/screenshots/assets.png)

Typische Anlagegüter sind ein Notebook, ein Auto, Möbel, Software oder das Arbeitszimmer in einem Haus, das dir gehört.

## Die Liste

Die Liste zeigt je Anlagegut die Nummer (zum Beispiel „AV-0001“), das Datum der Anschaffung, die Bezeichnung mit Art, die Abschreibung, die Kosten und den „Buchwert Ende“ des laufenden Jahres. Der Buchwert ist das, was nach der AfA noch übrig ist. Über „Im Bestand“, „Ausgeschieden“ und „Alle“ wählst du, welche Güter du siehst; ein Suchfeld gibt es auch. Unter der Liste stehen die Anzahl, die Anschaffungskosten und der Buchwert.

## Anlagegut aus einer Ausgabe anlegen

Der übliche Weg führt über die Eingangsrechnung.

1. Erfasse die Rechnung als [Ausgabe](/Zettel/einkauf/ausgaben/) und gib der Position die Kategorie „Anlagegut (wird abgeschrieben)“.
2. Speichere die Ausgabe. Sie zeigt jetzt den Abschnitt „Anlagevermögen“ mit der Schaltfläche „Anlagegut erfassen“.
3. Klicke „Anlagegut erfassen“. Zettel übernimmt Bezeichnung, Datum und Kosten aus der Position. Hat die Ausgabe mehrere Positionen, wählst du bei „Position der Ausgabe“ die richtige. Jedes Wirtschaftsgut bekommt einen eigenen Eintrag.
4. Wähle Art und Methode (siehe unten) und klicke „Speichern“.

Positionen der Kategorie „Anlagegut“ zählen nicht als Betriebsausgabe, ihre Vorsteuer schon. Solange der Eintrag im Anlageverzeichnis fehlt, warnt die [Anlage EÜR](/Zettel/steuer/euer/), denn dann fehlt die AfA.

:::caution
Hast du einen Kauf als normale Ausgabe erfasst und legst zusätzlich ein Anlagegut an, zählt er doppelt: als Ausgabe und über die AfA. Gib der Ausgabe die Kategorie „Anlagegut (wird abgeschrieben)“, und lege das Anlagegut von dort an.
:::

## Anlagegut ohne Ausgabe anlegen

Für etwas, das du aus dem Privatvermögen in den Betrieb einlegst oder vor Zettel gekauft hast:

1. Öffne **Finanzen → Anlagen** und klicke „Anlagegut erfassen“.
2. Fülle die Felder aus (siehe unten).
3. Prüfe unten den „AfA-Verlauf“. Er zeigt Jahr für Jahr AfA und Buchwert, sobald alle Angaben da sind.
4. Klicke „Speichern“.

Der Kauf selbst kommt nur mit der Ausgabe in den [DATEV-Export](/Zettel/export/datev/). Einen Kauf ohne Ausgabe bucht Zettel nicht nach.

## Felder

**Anlagegut**

- „Bezeichnung“ (Pflicht), zum Beispiel „Notebook“ oder „Firmenwagen B-XY 123“.
- „Art“ (Pflicht): Grund und Boden, Gebäude, „Arbeitszimmer: Anteil Grund und Boden“, „Arbeitszimmer: Gebäudeteil“, Immaterielle Wirtschaftsgüter (z. B. Software, Lizenzen), Kfz, Büroausstattung oder Andere bewegliche Wirtschaftsgüter (z. B. Computer, Maschinen). Die Art bestimmt, welche Methoden zur Wahl stehen. Bei „Kfz“ gibst du zusätzlich den „Antrieb“ an: Verbrenner, Extern aufladbarer Hybrid oder Reines Elektrofahrzeug.
- „Angeschafft am“ (bei einer Einlage „Eingelegt am“): der Tag der Lieferung oder Fertigstellung. Der Monat zählt für die AfA.
- „Anschaffungskosten (€)“ (bei einer Einlage „Einlagewert (€)“): ohne abziehbare Vorsteuer, mit Nebenkosten. Als Kleinunternehmer brutto.
- „Darin nicht abziehbare Umsatzsteuer (€)“: nur als Kleinunternehmer. Die Grenzen für GWG und Sammelposten gelten ohne sie.
- „Aus dem Privatvermögen eingelegt“: Statt gekauft. Das Gut zählt mit dem „Einlagewert (€)“ als Einlage (Kz 123; Kz steht für Kennzahl, die Feldnummer im Formular der Anlage EÜR). Degressive AfA und Sonderabschreibungen gibt es dann nicht.
- „Interne Notiz“: etwa Seriennummer, Kennzeichen oder wo der Kaufvertrag liegt.

Die beiden Arten für das Arbeitszimmer brauchst du nur, wenn das Arbeitszimmer zum Betriebsvermögen gehört. Die AfA des Gebäudeteils zählt zu den Kosten des Arbeitszimmers (Zeile 65 bzw. 66 der Anlage EÜR), nicht zusammen mit einer Pauschale.

## Abschreibungsmethoden

Welche Methoden du wählen kannst, hängt von der Art des Guts ab:

| Methode | Wofür | So rechnet Zettel |
|---|---|---|
| Keine AfA (nicht abnutzbar) | Grund und Boden, auch der Anteil des Arbeitszimmers | Grund und Boden nutzt sich nicht ab. Die Kosten wirken erst beim Verkauf oder der Entnahme (Restbuchwert, Kz 135). |
| Gebäude-AfA nach festem Satz (§ 7 Abs. 4 EStG) | Gebäude, Gebäudeteil des Arbeitszimmers | Fester Satz im Feld „AfA-Satz (%)“: 3 % für Betriebsgebäude (Bauantrag nach dem 31.3.1985) und Neubauten ab 2023, sonst 2 % (fertiggestellt 1925 bis 2022) oder 2,5 % (vor 1925). Ist die tatsächliche Nutzungsdauer kürzer, darf der Satz höher sein. |
| Linear, monatsgenau (§ 7 Abs. 1 EStG) | bewegliche Güter, Software | Gleichmäßig über die „Nutzungsdauer (Jahre)“, im ersten Jahr ab dem Anschaffungsmonat. Die Nutzungsdauer nimmst du aus der amtlichen AfA-Tabelle, zum Beispiel Pkw 6, Büromöbel 13, Smartphone 5 Jahre. |
| Degressiv, mit Wechsel zur linearen AfA (§ 7 Abs. 2 EStG) | bewegliche Güter | Ein fester Prozentsatz vom Restbuchwert. Nur bei Anschaffung 2020 bis 2022 (2,5-fach, höchstens 25 %), vom 1.4. bis 31.12.2024 (2-fach, 20 %) oder vom 1.7.2025 bis 31.12.2027 (3-fach, 30 %). Zettel nennt den Höchstsatz für dein Datum und deine Nutzungsdauer und wechselt zur linearen AfA, sobald sie höher ist (§ 7 Abs. 3 EStG). Nicht bei einer Einlage. |
| Elektrofahrzeug: 75, 10, 5, 5, 3 und 2 % (§ 7 Abs. 2a EStG) | reine Elektrofahrzeuge | 75 % im Anschaffungsjahr ohne Monatskürzung, danach 10, 5, 5, 3 und 2 %. Nur für ein Kfz mit dem Antrieb „Reines Elektrofahrzeug“ und bei Anschaffung vom 1.7.2025 bis 31.12.2027. Nicht zusammen mit Sonderabschreibungen. |
| Computerhardware oder Software: im Anschaffungsjahr voll | Computer samt Peripherie, Software | Nutzungsdauer ein Jahr, im Anschaffungsjahr voll abziehbar (BMF-Schreiben vom 22.02.2022). Steht trotzdem in der Anlage AVEÜR. |
| Geringwertiges Wirtschaftsgut: sofort (§ 6 Abs. 2 EStG) | Kfz, Büroausstattung, andere bewegliche Güter | Bis 800 € ohne Umsatzsteuer: im Anschaffungsjahr voll als Betriebsausgabe (Kz 132), nicht in der Anlage AVEÜR. |
| Sammelposten: fünf Jahre je ein Fünftel (§ 6 Abs. 2a EStG) | Kfz, Büroausstattung, andere bewegliche Güter | Über 250 € bis 1.000 € ohne Umsatzsteuer: je ein Fünftel im Anschaffungsjahr und den vier Jahren danach. Die Wahl gilt für alle solchen Anschaffungen eines Jahres. Ein Abgang ändert den Sammelposten nicht. |

Die Grenzen für GWG und Sammelposten gelten ohne Umsatzsteuer, auch wenn du sie nicht abziehen konntest.

:::note
Steht ein GWG schon als Ausgabe der Kategorie „Hardware (Sofortabschreibung GWG)“, zählt es dort. Erfasse es dann nicht noch einmal als Anlagegut.
:::

### Sonderabschreibung nach § 7g

Die Sonderabschreibung nach § 7g EStG ist eine zusätzliche Abschreibung, die kleine und mittlere Betriebe neben der normalen AfA ansetzen können. Für Kfz, Büroausstattung und andere bewegliche Güter mit linearer oder degressiver AfA erscheint der Abschnitt „Sonderabschreibung nach § 7g EStG“. Du trägst je Jahr einen Betrag ein, im Anschaffungsjahr und den vier Jahren danach, insgesamt höchstens 40 % der Kosten (20 % bei Anschaffung vor 2024). Zettel zeigt das Höchstmaß für dein Datum.

Die Voraussetzungen prüfst du selbst: Der Gewinn im Vorjahr betrug höchstens 200.000 €, und das Gut wird in diesem und dem nächsten Jahr zu mindestens 90 % betrieblich genutzt. Zettel prüft sie nicht.

## Abgang: Verkauf, Entnahme, Verschrottung

Scheidet ein Gut aus dem Betrieb aus, setzt du das Kästchen „Ausgeschieden“.

1. Trage bei „Am“ den Tag des Abgangs ein.
2. Wähle die „Art“: „Verkauf“, „Entnahme ins Privatvermögen“ oder „Verschrottung oder Verlust“.
3. Bei Verkauf trägst du den „Verkaufspreis ohne USt (€)“ ein, bei Entnahme den „Teilwert (€)“, also den Wert am Tag der Entnahme. Bei „Verschrottung oder Verlust“ entfallen diese Angaben.
4. Wähle bei Verkauf und Entnahme die „Umsatzsteuer“: 19 % oder ohne.
5. Klicke „Speichern“.

Die AfA läuft bis zum Monat des Abgangs. Der Restbuchwert ist Betriebsausgabe. Ein Verkaufserlös ist Betriebseinnahme in Kz 102, eine Entnahme zählt mit dem Teilwert in Kz 102 und als Entnahme in Kz 122.

Zur Umsatzsteuer: Ein Verkauf beweglicher Güter kostet 19 %, auch wenn du beim Kauf keine Vorsteuer abgezogen hast; Grundstücke und Gebäude verkaufst du ohne (§ 4 Nr. 9a UStG). Bei einer Entnahme wählst du 19 % nur, wenn du beim Kauf Vorsteuer abgezogen hast (§ 3 Abs. 1b UStG), sonst ohne. Als Kleinunternehmer rechnet Zettel ohne Umsatzsteuer.

## Firmenwagen

Ein Auto im Anlageverzeichnis legst du als Art „Kfz“ an, mit dem passenden „Antrieb“. Steht hier genau ein Auto, rechnet Zettel bei der 1-%-Regel die Kostendeckelung. Die Regel selbst erfasst du unter [Pauschalen](/Zettel/finanzen/pauschalen/).

## Anlage AVEÜR

Das Anlageverzeichnis erscheint in der [Anlage EÜR](/Zettel/steuer/euer/) (**Auswertungen → Anlage EÜR**) als eigener Abschnitt „Anlage AVEÜR“. Zettel trägt die Gruppen mit Kennzahlen und Zeilen ein, auch in der CSV-Datei. Hat eine Gruppe am Jahresende keinen Buchwert mehr, steht der Buchwert am Ende als 0,00 €.

Die Anlage EÜR füllt aus dem Anlageverzeichnis außerdem:

- die AfA-Zeilen (Kz 130 bis 137) und Kz 102 für Verkaufserlöse und Teilwerte,
- Kz 132 für GWG,
- die AfA des Gebäudeteils des Arbeitszimmers in Kz 172.

Die AfA zählt unabhängig von der Zahlung. Der Monat der Anschaffung und der Monat des Abgangs zählen mit. Steuer-Rücklage, UStVA (Kz 81) und DATEV-Export rechnen mit dem Anlageverzeichnis.

## Skonto auf den Kauf

Bekommst du auf eine Ausgabe mit Anlagegut Skonto, mindert er dessen Anschaffungskosten. Zettel ändert sie nicht selbst: Ziehe den Skonto im Anlagegut ohne Vorsteuer ab. Siehe [Ausgaben](/Zettel/einkauf/ausgaben/#skonto).

## Ändern und löschen

Klicke ein Anlagegut in der Liste an, um es zu ändern. Das Menü „⋯“ bietet „Löschen“. Ein gelöschtes Anlagegut verschwindet aus Verzeichnis, Auswertungen und DATEV-Export. Wurde es verkauft oder entnommen, erfasse besser den Abgang. Das Änderungsprotokoll behält das Anlagegut. Hat das Gut Einträge der Pauschale „Anlagegut: private Nutzung“, lösche zuerst diese.

## Was Zettel nicht kann

Nicht im Anlageverzeichnis sind Finanzanlagen, Umlaufvermögen nach § 4 Abs. 3 Satz 4 EStG, der Investitionsabzugsbetrag (Kz 138 und 187), die Sonderabschreibung nach § 7b und Schuldzinsen.

## Siehe auch

- [Ausgaben](/Zettel/einkauf/ausgaben/)
- [Pauschalen](/Zettel/finanzen/pauschalen/)
- [Anlage EÜR](/Zettel/steuer/euer/)
- [DATEV-Export](/Zettel/export/datev/)
