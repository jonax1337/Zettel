---
title: Mahnungen
description: Überfällige Rechnungen erkennen, Zahlungserinnerung, Mahnung und letzte Mahnung schreiben und per Mail verschicken.
sidebar:
  order: 4
---

Zahlt jemand nicht rechtzeitig, schreibst du in Zettel eine Zahlungserinnerung, eine Mahnung oder eine letzte Mahnung. Zettel rechnet den offenen Betrag aus, setzt eine neue Frist und erzeugt die PDF.

![Der Reiter „Überfällig und Mahnungen“ mit einer Rechnung, die jetzt gemahnt werden kann, und einer bereits versendeten Zahlungserinnerung.](../../../assets/screenshots/reminders.png)

## Überfällige Rechnungen finden

Eine Rechnung gilt als überfällig, wenn sie versendet oder teilbezahlt ist, das Fälligkeitsdatum vorbei ist und sie nicht schon durch eine Stornorechnung ausgeglichen wurde. Stornorechnungen selbst werden nicht gemahnt.

Du findest sie an drei Stellen:

- In der Seitenleiste zeigt **Rechnungen** die Zahl der überfälligen Rechnungen.
- In der Rechnungsliste zeigt eine überfällige Rechnung, wie viele Tage sie überfällig ist.
- Im Reiter **Überfällig und Mahnungen** der Rechnungsliste stehen alle überfälligen Rechnungen zusammen.

## Übersicht: Überfällig und Mahnungen

Der Reiter hat zwei Abschnitte.

**Jetzt mahnen** listet die überfälligen Rechnungen mit **Rechnung**, **Kunde**, **Fällig**, **Überfällig seit**, **Bisher** (die schon geschriebenen Stufen) und **Offen**. Bei **Offen** ist bereits abgezogen, was bezahlt oder per Stornorechnung gutgeschrieben wurde. In der letzten Spalte steht die Schaltfläche für die nächste Stufe.

**Mahnungen** listet alle geschriebenen Mahnungen mit **Nummer**, **Rechnung**, **Kunde**, **Stufe**, **Datum**, **Zu zahlen** und **Status**. Der Status ist **Entwurf** oder **Versendet**, siehe unten bei „PDF erzeugen und verschicken“. Ein Klick öffnet die Mahnung.

## Die drei Stufen

1. **Zahlungserinnerung**
2. **Mahnung**
3. **Letzte Mahnung**

Zettel schlägt immer die nächste Stufe vor: die höchste vorhandene plus eins, höchstens die dritte. Die Schaltflächen heißen entsprechend **Zahlungserinnerung erstellen**, **Mahnung erstellen** und **Letzte Mahnung erstellen**. Auf der Rechnung selbst heißt die erste Schaltfläche **Erinnerung erstellen**.

Ist schon eine letzte Mahnung geschrieben, bietet die Rechnung keine weitere Stufe mehr an. Die Liste **Jetzt mahnen** zeigt dagegen weiter **Letzte Mahnung erstellen**.

Mahnungen gibt es nur für versendete oder teilbezahlte Rechnungen.

## Eine Mahnung schreiben

1. Klicke im Reiter **Überfällig und Mahnungen** bei der Rechnung auf die Stufen-Schaltfläche. Oder öffne die Rechnung und klicke dort auf **Erinnerung erstellen**, **Mahnung erstellen** oder **Letzte Mahnung erstellen**.
2. Prüfe im Abschnitt **Termine** das **Mahnungsdatum** und die **Neue Zahlungsfrist**.
3. Prüfe im Abschnitt **Beträge** die Felder **Offener Rechnungsbetrag**, **Mahngebühr** und **Verzugszinsen**. Der **Zu zahlender Gesamtbetrag** wird daraus berechnet.
4. Lies den **Mahntext** und passe ihn an. Er erscheint unter der Anrede „Sehr geehrte Damen und Herren,“.
5. Trage bei Bedarf eine **Interne Notiz** ein. Sie steht nicht auf der Mahnung.
6. Klicke auf **Speichern**. Die Mahnung bekommt ihre Nummer, zum Beispiel MA-2026-0001. Das Format stellst du unter **Einstellungen → Belege und Nummern** ein, siehe [Einstellungen](/Zettel/daten/einstellungen/).

Das Blatt zeigt die Mahnung erst nach dem Speichern.

Zettel belegt Frist, Gebühr und Text je nach Stufe vor:

| Stufe | Frist | Mahngebühr |
| --- | --- | --- |
| Zahlungserinnerung | 14 Tage | 0,00 € |
| Mahnung | 14 Tage | 5,00 € |
| Letzte Mahnung | 14 Tage | 10,00 € |

Diese Vorgaben und die Mahntexte lassen sich nicht in den Einstellungen ändern. Du passt sie in der einzelnen Mahnung an. Bei Rechnungen in Fremdwährung rechnet Zettel die Gebühr in die Rechnungswährung um. Die **Verzugszinsen** rechnet Zettel nicht aus. Das Feld startet bei 0, du trägst einen Betrag selbst ein.

:::caution
Die Mahnung ist eine Zahlungserinnerung und keine Rechtsberatung. Für ein gerichtliches Mahnverfahren holst du dir rechtliche Beratung.
:::

## PDF erzeugen und verschicken

- **PDF erzeugen** erstellt die Mahnung als PDF. Welche PDF-Engine und welches Design gelten, stellst du unter **Einstellungen → E-Rechnung und PDF** ein, siehe [E-Rechnung](/Zettel/verkauf/e-rechnung/).
- **Per E-Mail senden** übergibt die PDF an dein Mail-Programm, wie bei [Rechnungen](/Zettel/verkauf/rechnungen/). Vorgabe für den Betreff ist „Zahlungserinnerung zur Rechnung {nummer}“. Den Text stellst du unter **Einstellungen → E-Mail-Vorlagen** im Reiter für Mahnungen ein. Bei Mahnungen steht `{nummer}` für die Rechnungsnummer und `{faellig}` für die neue Zahlungsfrist.
- **Als versendet markieren** hält fest, wann du die Mahnung verschickt hast. Aus dem Status **Entwurf** wird dabei **Versendet**. Im Dialog trägst du **Versendet am** ein. Danach ist die Mahnung schreibgeschützt: Du kannst sie nicht mehr bearbeiten oder löschen. Nach dem Mailversand fragt Zettel selbst, ob es sie als versendet markieren soll.

Solange eine Mahnung nicht als versendet markiert ist, löschst du sie im Menü mit **Mahnung löschen**. Der Eintrag verschwindet dann vollständig.

## Siehe auch

- [Rechnungen](/Zettel/verkauf/rechnungen/)
- [Wiederkehrende Rechnungen](/Zettel/verkauf/wiederkehrende-rechnungen/)
- [Einstellungen](/Zettel/daten/einstellungen/)
