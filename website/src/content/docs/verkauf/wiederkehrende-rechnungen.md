---
title: Wiederkehrende Rechnungen
description: Vorlagen für Retainer und Abos anlegen und daraus zu jeder Fälligkeit mit einem Klick einen Rechnungsentwurf erzeugen.
sidebar:
  order: 5
---

Stellst du einem Kunden regelmäßig dieselbe Leistung in Rechnung, etwa einen monatlichen Retainer oder ein Abo, legst du dafür eine Vorlage an. In Zettel heißt sie **Serie**. Zu jeder Fälligkeit erzeugst du daraus mit einem Klick einen Rechnungsentwurf.

![Die Serien für wiederkehrende Rechnungen mit Rhythmus, nächster Rechnung und Status.](../../../assets/screenshots/recurring.png)

Zettel erzeugt Rechnungen nicht von allein im Hintergrund. Du löst jede Rechnung selbst aus und kontrollierst sie, bevor du sie ausstellst.

## Die Serienliste

Du erreichst sie im Reiter **Serien** der Rechnungsliste, siehe [Rechnungen](/Zettel/verkauf/rechnungen/). Die Spalten sind:

- **Serie**: die Bezeichnung.
- **Kunde**
- **Rhythmus**: **Monatlich**, **Quartalsweise** oder **Jährlich**.
- **Nächste Rechnung**: das nächste Fälligkeitsdatum. Ist es erreicht, steht dort die Markierung **Fällig**. Darunter steht „zuletzt: …“ mit dem Datum der letzten Rechnung.
- **Status**: aktiv oder pausiert.

Die Schaltfläche **Rechnung erzeugen** erscheint, sobald die Serie aktiv ist und das Datum bei **Nächste Rechnung** erreicht ist. Das Menü am Zeilenende bietet **Bearbeiten**, **Pausieren** bzw. **Aktivieren** und **Löschen**. Beim Löschen bleiben bereits erzeugte Rechnungen bestehen.

## Eine Serie anlegen

1. Klicke im Reiter **Serien** auf **Neue Serie**.
2. Wähle im Feld **Serie** eine **Bezeichnung** (zum Beispiel „Monatlicher Retainer Acme“), das **Intervall** und die **Erste Fälligkeit**. Das Kästchen **Aktiv (erscheint in der Übersicht)** steuert, ob die Serie als Aufgabe auftaucht.
3. Wähle den Kunden im Adressfeld oben.
4. Trage die **Zahlungsfrist (Tage)** ein.
5. Schreibe die Positionen wie bei einer Rechnung, auch mit **Aus Katalog**, siehe [Katalog](/Zettel/verkauf/katalog/).
6. Ergänze **Zahlungsbedingungen** und **Fußtext**.
7. Wähle bei Bedarf **Reverse-Charge** (die Rechnung weist dann keine deutsche Umsatzsteuer aus, siehe [E-Rechnung](/Zettel/verkauf/e-rechnung/#reverse-charge)). Die Einstellung gilt für jede erzeugte Rechnung.
8. Speichere.

Das Formular heißt „Neue wiederkehrende Rechnung“ und sieht aus wie eine Rechnung. Die Rechnungsnummer vergibt Zettel erst bei jeder erzeugten Rechnung. Vorlagen rechnen immer in Euro.

Eine Serie speichert nur, was im Formular steht. Ein Skonto, eine Fremdwährung und eine eigene Sprache der PDF gibt es dort nicht. Die erzeugte Rechnung hat deshalb kein Skonto, und die Sprache der PDF kommt aus den Einstellungen.

### Aus einer Rechnung übernehmen

Hast du schon eine passende Rechnung, öffne sie und wähle im Menü **…** den Eintrag **Als wiederkehrende Rechnung speichern**. Das Formular ist dann vorausgefüllt, nur die **Erste Fälligkeit** bleibt leer und muss von dir kommen. Rechnungen in Fremdwährung lassen sich nicht übernehmen. Ein Skonto der Rechnung wird nicht übernommen.

## Eine Rechnung erzeugen

1. Klicke bei der fälligen Serie auf **Rechnung erzeugen**. Das geht auch in der Aufgabenliste der **Übersicht**. Dort erscheint die Serie schon 7 Tage vor der Fälligkeit mit der Schaltfläche **Jetzt erzeugen**.
2. Zettel legt einen Rechnungsentwurf an und öffnet ihn. Das Rechnungsdatum ist heute, fällig ist heute plus die Zahlungsfrist der Serie. Die Kundendaten übernimmt Zettel frisch aus der Kundenverwaltung, auch die Leitweg-ID als Käuferreferenz.
3. Prüfe den Entwurf und stelle ihn aus, siehe [Rechnungen](/Zettel/verkauf/rechnungen/).

Danach rückt die nächste Fälligkeit um ein Intervall weiter. Sie bleibt an deinem Starttag verankert. Beginnt die Serie am 31. Januar, ist die nächste Fälligkeit Ende Februar (28. oder 29.). Ein Doppelklick erzeugt nur eine Rechnung.

## Gut zu wissen

- Eine pausierte Serie erzeugt nichts, bis du sie wieder aktivierst.
- Änderungen an der Serie wirken nur auf künftige Rechnungen.
- Änderst du bei einer bestehenden Serie die **Erste Fälligkeit**, bleibt **Nächste Rechnung** unverändert. Das Datum legt nur den Tag fest, an dem die Fälligkeiten verankert sind.
- Die Serien selbst stehen nicht im Änderungsprotokoll, die daraus erzeugten Rechnungen schon, siehe [GoBD](/Zettel/recht/gobd/).

## Siehe auch

- [Rechnungen](/Zettel/verkauf/rechnungen/)
- [Wiederkehrende Ausgaben](/Zettel/einkauf/wiederkehrende-ausgaben/)
- [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/)
