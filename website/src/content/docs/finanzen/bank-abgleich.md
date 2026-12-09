---
title: Bank-Abgleich
description: Kontoauszüge einlesen, jeden Umsatz Rechnungen, Ausgaben oder Vorgängen zuordnen und die Salden der Auszüge prüfen.
sidebar:
  order: 4
---

Im Bank-Abgleich liest du Kontoauszüge aus deinem Online-Banking ein und ordnest jeden Umsatz einer Rechnung, einer Ausgabe oder einem Vorgang zu. Zettel erfasst dabei die Zahlung auf der Rechnung oder Ausgabe mit dem Datum des Umsatzes. Ohne den Abgleich trägst du jede Zahlung von Hand ein.

![Der Bank-Abgleich mit Kontoumsätzen, die einer Rechnung, Ausgabe oder einem Vorgang zugeordnet werden.](../../../assets/screenshots/bank-import.png)

Zettel verbindet sich nicht mit deiner Bank und ruft keine Umsätze selbst ab: Es gibt keine Online-Banking-Anbindung. Du lädst den Auszug bei deiner Bank herunter und ziehst die Datei in Zettel.

Du findest die Seite unter **Finanzen → Bank-Abgleich**.

## Kontoauszug einlesen

Zettel liest zwei Formate:

- **CAMT.053** (Dateiendung .xml), ein Standardformat für Kontoauszüge,
- **MT940** (Dateiendungen .sta oder .txt), ein älteres Format.

Das Format erkennt Zettel selbst. CSV-Dateien liest Zettel nicht. Frage in deinem Online-Banking nach „CAMT“ oder „MT940“ als Exportformat.

1. Öffne **Finanzen → Bank-Abgleich**.
2. Ziehe die Datei in das Feld „Kontoauszug hierher ziehen.“ oder klicke „Datei wählen“.
3. Zettel zeigt „Kontoauszug wird gelesen…“ und danach, wie viele Umsätze neu sind, zum Beispiel „3 Umsätze neu, 2 schon vorhanden“. Das Feld nennt Dateiname und Format.
4. Mit „Anderen Auszug wählen“ liest du die nächste Datei ein.

Zettel nimmt eine Datei auf einmal. Liest du denselben Umsatz noch einmal ein, erkennt Zettel ihn wieder und legt ihn nicht doppelt an. Das gilt auch für überschneidende Auszüge, etwa einen Tagesauszug neben dem Monatsauszug. Umsätze ohne Datum überspringt Zettel und sagt es.

Die Konten legt Zettel nach der IBAN der Auszüge an. Unter dem Menü „⋯“ → „Konten benennen“ gibst du jedem Konto einen Namen. Er erscheint im Filter und an den Umsätzen.

## Umsätze zuordnen

Die Liste zeigt je Umsatz das Datum, den Namen der Gegenseite mit Verwendungszweck, den Betrag und den Stand der Zuordnung. Mit den Schaltflächen „Offen“, „Zugeordnet“, „Kein Betriebsvorgang“ und „Alle“ filterst du nach Stand. Dazu kommen ein Suchfeld, ein Jahrfilter und bei mehreren Konten ein Kontofilter. Beim Start zeigt die Liste die offenen Umsätze.

Jeder Umsatz hat einen Stand:

| Stand | Bedeutung |
|---|---|
| Offen | Noch nichts zugeordnet. |
| Teilweise zugeordnet | Ein Teil des Betrags ist zugeordnet, der Rest ist offen. Die Zeile zeigt „noch … offen“. |
| Zugeordnet | Der volle Betrag ist zugeordnet. |
| Kein Betriebsvorgang | Der Umsatz gehört nicht zum Geschäft. |

### Vorschläge übernehmen

Zu jedem offenen Umsatz macht Zettel Vorschläge. Jeder nennt, wie sicher er ist und warum. Ein Vorschlag steht an:

- Geldeingang: bei einer offenen Rechnung oder einer Gutschrift eines Lieferanten.
- Geldausgang: bei einer offenen Ausgabe oder der Erstattung einer Stornorechnung.
- Ein schon erfasster [Vorgang](/Zettel/finanzen/vorgaenge/) ohne Kontoumsatz, dessen Richtung stimmt und dessen Betrag gleich ist.

So sicher ist ein Vorschlag:

| Sicherheit | Woran Zettel sie erkennt |
|---|---|
| Sicher | Die Rechnungsnummer oder die Belegnummer der Ausgabe steht im Verwendungszweck. Bei Ausgaben auch: die IBAN des Lieferanten und der Betrag passen. Bei einem Vorgang: gleicher Betrag, Datum höchstens eine Woche entfernt. |
| Wahrscheinlich | Der Betrag entspricht dem offenen Betrag, mit höchstens einem Cent Abweichung. |
| Unsicher | Der Name von Kunde oder Lieferant passt zur Gegenseite. |

Klicke „Zuordnen“ am Vorschlag. Zugeordnet wird nur, was du bestätigst. Zettel zeigt je Umsatz höchstens drei Vorschläge.

Gibt es Umsätze mit genau einem sicheren Vorschlag, erscheint oben die Schaltfläche „… sichere Zuordnungen übernehmen“. Sie bestätigt alle auf einmal. Schlägt eine fehl, bleibt dieser Umsatz offen, und Zettel nennt den Grund.

### Selbst zuordnen

Findet Zettel keinen Vorschlag, oder willst du etwas anderes zuordnen: Menü „⋯“ am Umsatz → „Selbst zuordnen…“. Wähle im Dialog den Beleg oder Vorgang aus der Liste und klicke „Zuordnen“. Zugeordnet wird höchstens, was noch offen ist; der Rest des Umsatzes bleibt für eine weitere Zuordnung. Ein Umsatz kann mehrere Rechnungen oder Ausgaben bezahlen.

Was bei der Zuordnung passiert:

- **Rechnung oder Ausgabe:** Zettel legt eine Zahlung über den zugeordneten Betrag an, mit dem Datum des Umsatzes. Bei Ausgaben trägt die Zahlung die Markierung „Kontoauszug“. Der Status der Rechnung oder Ausgabe und die [Anlage EÜR](/Zettel/steuer/euer/) folgen der Zahlung. Eine Rechnung in einer anderen Währung als der Umsatz lehnt Zettel ab.
- **Vorgang:** Zettel verbindet den Vorgang mit dem Umsatz.

### Neu anlegen aus einem Umsatz

Gibt es zu einem Umsatz noch nichts, legst du es aus dem Umsatz an. Das Menü „⋯“ bietet:

- **„Ausgabe anlegen“** (nur bei Geldausgang): Öffnet das Formular für eine [Ausgabe](/Zettel/einkauf/ausgaben/) mit Betrag und Datum des Umsatzes. Beim Speichern ist die Ausgabe mit ihm bezahlt.
- **„Vorgang anlegen“:** Öffnet das Formular für einen [Vorgang](/Zettel/finanzen/vorgaenge/). Beim Speichern verbindet Zettel ihn mit dem Umsatz. Zettel prüft vorher, ob Art, Zahlungsart und Betrag zum Umsatz passen.

**„Aus Vorlage anlegen“** steht nicht im Menü „⋯“. Passt der Umsatz zu einer [wiederkehrenden Ausgabe](/Zettel/einkauf/wiederkehrende-ausgaben/), zeigt Zettel diese Schaltfläche als eigenen Vorschlag neben den übrigen Vorschlägen am Umsatz. Die Ausgabe bekommt das Datum des Umsatzes und ist mit ihm bezahlt.

### Kein Betriebsvorgang

Ein privater Umsatz, den Zettel nicht braucht, markierst du über „⋯“ → „Kein Betriebsvorgang“. Er zählt dann als erledigt. Mit „Wieder öffnen“ holst du ihn zurück.

### Zuordnung lösen

Über „⋯“ → „Zuordnung lösen“ nimmst du eine Zuordnung zurück. Zettel entfernt die Zahlungen dieses Umsatzes von ihren Rechnungen und Ausgaben, die damit wieder offen sind. Vorgänge bleiben erhalten und verlieren nur die Verbindung zum Umsatz. Eine Ausgabe mit Skonto lässt sich nicht lösen; entferne zuerst den Skonto.

### Rest als Skonto

Bleibt nach einer Zuordnung zu einer Ausgabe höchstens 3 % des Betrags offen, bietet Zettel „Rest als Skonto ausbuchen“ an. Der Skonto ist ein Preisnachlass des Lieferanten. Die Schaltfläche öffnet die Ausgabe mit dem Dialog; siehe [Ausgaben](/Zettel/einkauf/ausgaben/#skonto).

## Salden der Kontoauszüge prüfen

Beim Einlesen eines CAMT.053- oder MT940-Auszugs speichert Zettel den Anfangs- und Schlusssaldo jedes Auszugs. Im Abschnitt „Kontoauszüge“ unter der Liste zeigt Zettel je Konto, ob die Auszüge zusammenpassen:

- **Salden stimmig:** Alles passt.
- **Lücke:** Der Schlusssaldo eines Auszugs ist nicht der Anfangssaldo des nächsten. Dann fehlt ein Auszug, oder einer wurde verändert.
- **In sich unstimmig:** Die Umsätze eines Auszugs erklären seinen Anfangs- und Schlusssaldo nicht.
- **Keine Salden:** Für das Konto wurden keine Salden eingelesen. Dann kann Zettel nicht prüfen, ob ein Auszug fehlt; lies den Auszug als CAMT.053 oder MT940 ein.

Jede Zeile zeigt den Zeitraum des Auszugs und Anfangs- und Schlusssaldo. Doppelt eingelesene und sich überschneidende Auszüge stören die Prüfung nicht. Umsätze, die außerhalb jedes eingelesenen Auszugs liegen, nennt Zettel als „Umsätze ohne Kontoauszug-Saldo“.

## Wofür der Abgleich gut ist

- Auf der Übersicht erinnert die Liste „Zu erledigen“ an Kontoumsätze, die noch nicht zugeordnet sind. Erst wenn jeder Umsatz zugeordnet ist, sind Einnahmen und Ausgaben vollständig.
- Der [Jahresabschluss](/Zettel/steuer/jahresabschluss/) prüft, ob alle Umsätze des Jahres eingelesen und zugeordnet oder als „Kein Betriebsvorgang“ markiert sind. Lücken und Unstimmigkeiten der Salden führt er als offenen Punkt, Konten ohne Salden als Hinweis.

## Siehe auch

- [Ausgaben](/Zettel/einkauf/ausgaben/)
- [Rechnungen](/Zettel/verkauf/rechnungen/)
- [Vorgänge](/Zettel/finanzen/vorgaenge/)
- [Jahresabschluss](/Zettel/steuer/jahresabschluss/)
