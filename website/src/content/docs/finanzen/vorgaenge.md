---
title: Vorgänge
description: "Geld ohne Rechnung erfassen: sonstige Einnahmen und Ausgaben, Privatentnahmen und -einlagen, Steuerzahlungen und -erstattungen."
sidebar:
  order: 1
---

Ein Vorgang ist eine Geldbewegung, zu der es keine Rechnung in Zettel gibt. Du erfasst sie unter **Finanzen → Vorgänge**. Dazu gehören:

![Die Liste der Vorgänge, also Geld ohne Rechnung wie sonstige Einnahmen und Ausgaben, Privatentnahmen und Steuerzahlungen.](../../../assets/screenshots/transactions.png)

- **Sonstige Einnahme:** Geld, das du ohne Rechnung in Zettel bekommen hast, etwa ein Honorar von einer Volkshochschule.
- **Sonstige Ausgabe:** Geld, das du ohne Eingangsrechnung ausgegeben hast, etwa Porto oder ein Kassenbon.
- **Privatentnahme:** Du nimmst Geld aus dem Betrieb für privat.
- **Privateinlage:** Du steckst privates Geld in den Betrieb.
- **Steuerzahlung:** Du zahlst Umsatzsteuer, Einkommensteuer oder Gewerbesteuer ans Finanzamt.
- **Steuererstattung:** Du bekommst Steuer zurück.

Eine Rechnung an einen Kunden erfasst du unter [Rechnungen](/Zettel/verkauf/rechnungen/), eine Eingangsrechnung unter [Ausgaben](/Zettel/einkauf/ausgaben/). Ein Vorgang ist kein Kassenbuch: Zettel führt keinen Kassenbestand.

Neben „Vorgänge“ gibt es den Reiter „Pauschalen“; er ist unter [Pauschalen](/Zettel/finanzen/pauschalen/) beschrieben.

## Die Liste

Die Liste zeigt je Vorgang die Nummer (zum Beispiel „VG-0001“), das Datum, die Art, die Beschreibung, die Zahlungsart und den Betrag. Einnahmen stehen mit „+“, Ausgaben mit „−“. Bei Steuerzahlungen steht darunter die Steuerart mit Zeitraum, sonst die Kategorie oder das Gegenüber.

Mit den Schaltflächen „Alle“, „Einnahmen“, „Ausgaben“, „Privat“ und „Steuern“ grenzt du nach Art ein, dazu kommen ein Jahrfilter und ein Suchfeld. Unter der Liste stehen die Anzahl, die Summe der Eingänge und die Summe der Ausgänge.

## Vorgang erfassen

1. Öffne **Finanzen → Vorgänge** und klicke „Vorgang erfassen“. Mit der Befehlspalette (Strg K, auf dem Mac ⌘K) erreichst du „Neuer Vorgang“ auch von jeder anderen Seite.
2. Wähle die „Art“: Sonstige Einnahme, Sonstige Ausgabe, Privatentnahme, Privateinlage, Steuerzahlung oder Steuererstattung.
3. Wähle die „Zahlungsart“: Bank oder Bar.
4. Trage das „Datum“ ein. Das ist der Tag, an dem das Geld geflossen ist.
5. Trage den „Betrag (brutto, €)“ ein.
6. Schreibe bei „Beschreibung“, wofür das Geld floss, zum Beispiel „Porto Briefmarken“.
7. Ergänze „Gegenüber“, wenn es keinen Kunden oder Lieferanten dafür gibt: wer gezahlt hat oder bezahlt wurde.
8. Fülle die Abschnitte aus, die zur Art gehören (siehe unten), und klicke „Speichern“.

Je nach Art erscheinen weitere Felder.

**Sonstige Einnahme und sonstige Ausgabe** haben den Abschnitt „Umsatzsteuer“ mit dem „USt-Satz“. Das ist die im Betrag enthaltene Umsatzsteuer. Als Kleinunternehmer weist du keine Umsatzsteuer aus; bei einer Einnahme musst du dann 0 % wählen. Bei einer Ausgabe gilt: Vorsteuer gibt es nur mit Rechnung, bis 250 € reicht eine Kleinbetragsrechnung; als Kleinunternehmer zählt der Betrag brutto. Siehe [Kleinunternehmer](/Zettel/steuer/kleinunternehmer/).

Eine **sonstige Ausgabe** hat außerdem eine „Kategorie“. Sie bestimmt die Zeile der Anlage EÜR und das DATEV-Konto. Ohne Auswahl steht die Ausgabe unter „Übrige Betriebsausgaben (ohne Kategorie)“. Eigene Kategorien legst du unter **Einstellungen → Ausgabenkategorien** an; siehe [Einstellungen](/Zettel/daten/einstellungen/).

**Privatentnahme und Privateinlage** haben keine Umsatzsteuer.

**Steuerzahlung und Steuererstattung** haben den Abschnitt „Steuer“:

- „Steuerart“: Umsatzsteuer, Einkommensteuer (mit Soli und Kirchensteuer) oder Gewerbesteuer.
- „Für das Jahr“: das Jahr, für das gezahlt wurde.
- „Zeitraum“: „ganzes Jahr“ oder das 1. bis 4. Quartal. Vorauszahlungen gehören zu einem Quartal, Nachzahlungen zum ganzen Jahr.

Zahlst du Umsatzsteuer für das Vorjahr zwischen dem 1. und 10. Januar, erscheint ein Kästchen „In der Anlage EÜR des Vorjahres zählen (10-Tage-Regel)“. Wähle es nur, wenn die Zahlung bis zum 10. Januar fällig und gezahlt war. Bei einem erteilten Lastschriftauftrag gilt laut amtlicher Anleitung der Fälligkeitstag als Zahltag, wenn die Voranmeldung bis zum 10. Januar abgegeben ist; dann trägst du den Fälligkeitstag als Datum ein. Hast du eine Dauerfristverlängerung, ist eine Vorauszahlung einen Monat später fällig und zählt im Jahr der Zahlung. Zettel folgt hier der amtlichen Anleitung zur Anlage EÜR.

:::tip
Die Liste „Zu erledigen“ auf der Übersicht erinnert an fällige Steuer-Vorauszahlungen. Ihre Schaltfläche öffnet „Neuer Vorgang“ mit Steuerart, Jahr, Quartal und Betrag schon eingetragen.
:::

## Beleg anhängen

Ein Vorgang trägt seinen Beleg, etwa den Kassenbon oder den Steuerbescheid.

1. Ziehe die Datei in das Feld „Beleg hierher ziehen.“ oder klicke „Datei wählen“. Erlaubt sind PDF, E-Rechnung (XML) oder ein Foto. Ein Vorgang hat einen Beleg; ziehst du mehrere Dateien hinein, nimmt Zettel die erste.
2. Zettel zeigt „… wird beim Speichern abgelegt“.
3. Klicke „Speichern“.

Zettel kopiert die Datei beim Speichern in den Dokumente-Ordner, nach `Vorgaenge/<Jahr>/`, und überschreibt dabei nichts. Das Jahr ist das Jahr des Zahlungsdatums. Mit „Öffnen“ siehst du den abgelegten Beleg, mit „Beleg entfernen“ löst du ihn vom Vorgang, und „Auswahl verwerfen“ nimmt eine noch nicht gespeicherte Datei zurück.

Backup und Jahresarchiv enthalten die Belege der Vorgänge. Der [Jahresabschluss](/Zettel/steuer/jahresabschluss/) nennt sonstige Einnahmen und Ausgaben ohne Beleg als Hinweis. Wo der Dokumente-Ordner liegt, steht unter [Speicherorte](/Zettel/daten/speicherorte/).

## Vorgang aus einem Kontoumsatz anlegen

Im [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/) legst du aus einem offenen Umsatz mit „Vorgang anlegen“ einen Vorgang an. Das Formular zeigt dann oben den Umsatz, und beim Speichern verbindet Zettel beide. Das Formular prüft vorher, ob der Vorgang zum Umsatz passt:

- Ein Vorgang mit Zahlungsart „Bar“ gehört zu keinem Kontoumsatz.
- Ein Geldeingang passt zu Einnahme, Einlage oder Erstattung, ein Geldausgang zu den übrigen Arten.
- Der Vorgang darf nicht höher sein als der noch offene Betrag des Umsatzes.

Ein Vorgang gehört höchstens zu einem Umsatz.

## Wie Vorgänge wirken

Ein Vorgang zählt mit seinem Zahlungsdatum.

- **[Anlage EÜR](/Zettel/steuer/euer/):** Sonstige Einnahmen und Ausgaben zählen wie Rechnungen und Ausgaben. An das Finanzamt gezahlte Umsatzsteuer steht in Kz 186 (Kz steht für Kennzahl, die Feldnummer im Formular), erstattete in Kz 141. Einkommensteuer und Gewerbesteuer mindern den Gewinn nicht; die Gewerbesteuer steht laut amtlicher Anleitung in Kz 168, Erstattungen mindern sie. Privatentnahmen und -einlagen stehen als Geldbeträge in Kz 122 und 123.
- **[UStVA](/Zettel/steuer/ustva/):** Sonstige Einnahmen zu 19 % oder 7 % zählen in Kz 81 und 86, die Vorsteuer sonstiger Ausgaben in Kz 66. Beides gilt nicht aus der Zeit als Kleinunternehmer.
- **[Steuer-Rücklage](/Zettel/steuer/steuer-ruecklage/):** Zahlungen für Einkommensteuer und Gewerbesteuer zählen als Vorauszahlung. Schon gezahlte Umsatzsteuer des Jahres mindert die offene.
- **Übersicht:** Vorgänge fließen in die Kennzahlen und Diagramme ein, auch in die Umsatzgrenzen für Kleinunternehmer.
- **[DATEV-Export](/Zettel/export/datev/):** Zettel bucht Vorgänge gegen das Bankkonto oder, bei Zahlungsart „Bar“, gegen die Kasse, auf Erlös-, Aufwands-, Privat- und Steuerkonten. Belegfeld 1 ist die Nummer des Vorgangs („VG-…“).

Die Beträge der früheren Steuer-Vorauszahlungen, die du in den Steuer-Einstellungen eingetragen hattest, sind seit Version 0.27 Vorgänge der Art „Steuerzahlung“ mit dem Fälligkeitstag als Datum.

## Ändern und löschen

Klicke einen Vorgang in der Liste an, um ihn zu ändern. Das Menü „⋯“ bietet „Löschen“. Ein gelöschter Vorgang verschwindet aus Liste, Auswertungen und DATEV-Export; das Änderungsprotokoll behält ihn.

## Siehe auch

- [Pauschalen](/Zettel/finanzen/pauschalen/)
- [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/)
- [Ausgaben](/Zettel/einkauf/ausgaben/)
- [Steuer-Rücklage](/Zettel/steuer/steuer-ruecklage/)
