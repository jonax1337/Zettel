---
title: Wiederkehrende Ausgaben
description: Vorlagen für Miete, Abos und andere regelmäßige Kosten anlegen und daraus je Fälligkeit eine Ausgabe erzeugen.
sidebar:
  order: 2
---

Für Kosten, die sich regelmäßig wiederholen, legst du eine Vorlage an: Miete, ein Abo, eine Versicherung. Aus der Vorlage erzeugst du pro Fälligkeit eine [Ausgabe](/Zettel/einkauf/ausgaben/), ohne sie neu einzutippen.

![Die Vorlagen für wiederkehrende Ausgaben mit einer monatlichen Vorlage, ihrem Betrag und der nächsten Fälligkeit.](../../../assets/screenshots/recurring-expenses.png)

Zettel erzeugt nie von selbst eine Ausgabe. Du löst es mit einem Klick aus, oder es passiert beim Zuordnen eines Kontoumsatzes im [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/).

Du findest die Vorlagen unter **Einkauf → Ausgaben** im Reiter „Wiederkehrende Ausgaben“. Der Reiter zeigt, wie viele Vorlagen du hast.

## Vorlage anlegen

1. Öffne **Einkauf → Ausgaben → Wiederkehrende Ausgaben** und klicke „Neue Vorlage“.
2. Gib eine „Bezeichnung“ ein, zum Beispiel „Büromiete“.
3. Wähle den „Lieferanten“ oder lege ihn mit „Lieferant anlegen“ neu an.
4. Wähle den „Rhythmus“: Monatlich, Quartalsweise oder Jährlich.
5. Trage die „Erste Fälligkeit“ ein.
6. Trage bei „Zahlungsfrist (Tage)“ ein, wie viele Tage die erzeugte Ausgabe zur Zahlung hat. Lass das Feld leer, wenn sie keine Fälligkeit haben soll.
7. Erfasse die Positionen und wähle bei „Umsatzsteuer“, wie die Ausgabe behandelt wird. Das funktioniert wie im Formular der [Ausgabe](/Zettel/einkauf/ausgaben/#umsatzsteuer-und-vorsteuer). Rechts unten zeigt „Betrag je Ausgabe“ die Summe.
8. Klicke „Speichern“.

Optional:

- **Beleg:** Ziehe die Dauerrechnung oder den Vertrag in das Feld „Dauerrechnung oder Vertrag hierher ziehen.“. Die Datei dient als Beleg jeder erzeugten Ausgabe. Mit „Beleg entfernen“ nimmst du sie von der Vorlage; schon erzeugte Ausgaben behalten ihre Kopie.
- **Interne Notiz:** Zettel übernimmt sie in jede erzeugte Ausgabe.
- **Aktiv:** Nur eine aktive Vorlage erscheint in der Liste „Zu erledigen“ auf der Übersicht, wenn sie fällig wird.

### Aus einer Ausgabe anlegen

Hast du die Ausgabe schon erfasst, geht es schneller. Öffne die Ausgabe, klicke das Menü „⋯“ und wähle „Als wiederkehrende Ausgabe anlegen“. Zettel füllt die Vorlage mit Lieferant, Positionen, Beleg, Notiz und Zahlungsfrist der Ausgabe vor. Als Rhythmus schlägt er „Monatlich“ vor und als erste Fälligkeit einen Monat nach dem Rechnungsdatum, denn die Ausgabe selbst deckt ihren Zeitraum schon ab. Bezeichnung, Rhythmus und Fälligkeit änderst du bei Bedarf.

## Ausgabe erzeugen

Die Liste zeigt je Vorlage die Bezeichnung, den Lieferanten, den Rhythmus, den Betrag, die nächste Fälligkeit und den Status („Aktiv“ oder „Pausiert“). Unter der Fälligkeit steht „zuletzt:“ mit dem Tag der letzten Erzeugung. Unten steht, was alle aktiven Vorlagen zusammen pro Jahr kosten.

Ist eine aktive Vorlage fällig, trägt sie das Zeichen „Fällig“ und die Schaltfläche „Jetzt erzeugen“:

1. Klicke „Jetzt erzeugen“.
2. Zettel legt eine neue Ausgabe an und öffnet sie. Sie hat das Datum der Fälligkeit und bekommt Positionen, Notiz und Beleg der Vorlage. Hat die Vorlage eine Zahlungsfrist, setzt Zettel die Fälligkeit der Ausgabe entsprechend. Die Beleg-Nr. des Lieferanten bleibt leer.
3. Die nächste Fälligkeit der Vorlage rückt um einen Rhythmus weiter. Sie behält den Tag der ersten Fälligkeit; in einem kürzeren Monat nimmt Zettel den letzten Tag des Monats (aus dem 31. Januar wird der 28. oder 29. Februar).
4. Prüfe die Ausgabe und buche die Zahlung, sobald du bezahlt hast.

Ein doppelter Klick erzeugt die Ausgabe nur einmal. Für einen Zeitraum gibt es nie zwei Ausgaben aus derselben Vorlage.

Dieselbe Schaltfläche steht auf der Übersicht in der Liste „Zu erledigen“. Dort erscheint eine aktive Vorlage, sobald sie in den nächsten sieben Tagen fällig wird, oder wenn sie überfällig ist.

Eine pausierte Vorlage erzeugt nichts. Zettel meldet „Die Vorlage ist pausiert. Setze sie erst wieder fort.“

## Aus dem Bank-Abgleich erzeugen

Siehst du im [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/) einen abgehenden Umsatz, dessen Bruttobetrag zu einer aktiven Vorlage passt, schlägt Zettel „Aus Vorlage anlegen“ vor. Ein Klick legt die Ausgabe an, mit dem Datum des Umsatzes, und bezahlt sie mit diesem Umsatz.

Zettel schlägt die Vorlage nicht vor, wenn

- sie für den Zeitraum des Umsatzes schon eine Ausgabe erzeugt hat, oder
- der Lieferant eine passende offene Ausgabe hat. Ordne den Umsatz dann dieser Ausgabe zu.

Das geht nur für einen Geldausgang in Euro.

## Vorlage ändern, pausieren, löschen

Klicke auf eine Vorlage, um sie zu bearbeiten. Das Menü „⋯“ in der Zeile bietet „Pausieren“ (später „Aktivieren“) und „Löschen“.

- Hat eine Vorlage noch keine Ausgabe erzeugt, verschiebt eine neue „Erste Fälligkeit“ auch die nächste Fälligkeit. Danach gibt die erste Fälligkeit nur noch den Tag des Monats vor; die nächste Fälligkeit bleibt, wo die Erzeugungen sie hingeschoben haben.
- Änderungen an der Vorlage wirken auf künftige Ausgaben. Schon erzeugte bleiben, wie sie sind.
- „Löschen“ entfernt die Vorlage unwiderruflich. Bereits erzeugte Ausgaben bleiben bestehen.

## Siehe auch

- [Ausgaben](/Zettel/einkauf/ausgaben/)
- [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/)
- [Wiederkehrende Rechnungen](/Zettel/verkauf/wiederkehrende-rechnungen/), das Gegenstück für deine Einnahmen
- [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/)
