---
title: Zeiterfassung
description: Arbeitszeit auf Projekte buchen, mit Timer oder von Hand erfassen und offene Zeiten als Rechnungsentwurf abrechnen.
sidebar:
  order: 6
---

Rechnest du nach Stunden ab, erfasst du die Zeit unter **Verkauf → Zeiten** und machst daraus am Ende eine Rechnung. Jede Zeit gehört zu einem Projekt. Das Projekt verbindet einen Kunden mit einem Stundensatz.

![Die Zeiterfassung mit Timer, Wochenansicht, den Kennzahlen zu offenen Zeiten und den erfassten Einträgen der Woche.](../../../assets/screenshots/time-tracking.png)

## Erst ein Projekt anlegen

Ohne Projekt zeigt die Seite den Hinweis „Zeiten werden pro Projekt erfasst. Lege zuerst ein Projekt mit Kunde und Stundensatz an.“ mit der Schaltfläche **Projekt anlegen**. Später erreichst du die Projekte über **Projekte** oben auf der Seite.

1. Klicke auf **Projekte** und dann auf **Neues Projekt**.
2. Wähle im Feld **Kunde** den Kunden und trage im Feld **Projektname** den Namen ein.
3. Trage den **Stundensatz (netto, €)** ein. Er gilt für noch nicht abgerechnete Einträge. Abgerechnete behalten den Satz ihrer Rechnung.
4. Speichere.

Die Projektliste zeigt **Projekt**, **Kunde**, **Stundensatz**, **Offen** und **Abgerechnet**. Hat ein Projekt keinen Satz, steht dort **kein Satz**. Was du wissen solltest:

- Sobald ein Projekt Einträge hat, lässt sich der Kunde nicht mehr ändern.
- Im Menü einer Zeile findest du **Bearbeiten**, **Archivieren** bzw. **Reaktivieren** und **Löschen**. Löschen geht nur ohne Einträge, **Archivieren** geht immer. Archivierte Projekte blendest du mit **Archivierte anzeigen** ein.
- Einen Kunden mit Projekten kannst du nicht löschen, siehe [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/).

## Zeit erfassen

### Mit dem Timer

1. Wähle oben auf der Seite im Timer das Projekt.
2. Schreibe bei „Woran arbeitest du?“ eine kurze Beschreibung.
3. Klicke auf **Timer starten**.
4. Zum Beenden klickst du auf **Stopp**. Bis dahin steht der Eintrag mit dem Kennzeichen **läuft** in der Übersicht, danach ist die Dauer festgehalten.

Den Start des Timers merkt sich Zettel dauerhaft. Er läuft auch weiter, wenn du die App schließt und später wieder öffnest.

Es kann nur ein Timer gleichzeitig laufen. Startest du einen zweiten, meldet Zettel „Es läuft bereits ein Timer. Bitte zuerst stoppen.“. Ein gestoppter Timer zählt mindestens eine Minute, damit kein Eintrag mit 0 Minuten entsteht.

### Von Hand

1. Klicke auf **Zeit erfassen**. Alternativ öffnest du mit Strg K (Mac: ⌘K) die Suche und wählst **Zeit erfassen**.
2. Wähle das **Projekt** und das **Datum**.
3. Gib die Zeit als **Von–Bis** an oder als **Dauer**, zum Beispiel „1:30“ oder „1,5“.
4. Die **Beschreibung** ist freiwillig.
5. Speichere.

## Die Übersicht

- Oben stellst du **Woche** oder **Monat** ein, blätterst mit den Pfeilen und springst mit **Heute** zurück.
- Filter gibt es für **Kunde**, **Projekt** und **Status** (**Alle Status**, **Offen**, **Abgerechnet**).
- Die Einträge stehen nach Tagen gruppiert. Das Kennzeichen am Eintrag zeigt **offen**, **abgerechnet** oder **läuft**. Ein abgerechneter Eintrag nennt die Rechnungsnummer. Wurde die Rechnung storniert, steht dort „Rechnung storniert“.
- Offene Einträge, die noch nicht abgerechnet sind, bearbeitest und löschst du über das Menü am Eintrag.
- Die Kennzahlen zeigen **Diese Woche** bzw. **Dieser Monat**, **Noch nicht abgerechnet** (Stunden und Nettobetrag) und **Abgerechnet**.

Auf der Kundenseite öffnet **Offene Zeiten ansehen** die offenen Zeiten dieses Kunden über alle Zeiträume („Alle Zeiträume“).

## Zeiten abrechnen

Du rechnest entweder ausgewählte Einträge oder alle offenen Einträge der aktuellen Ansicht ab. Eine Rechnung kann nur Einträge eines Kunden enthalten.

1. Wähle Einträge aus und klicke in der Leiste auf **Abrechnen**. Oder klicke bei **Noch nicht abgerechnet** auf **Offene Zeiten abrechnen**. Dafür filterst du vorher auf einen Kunden.
2. Wähle im Dialog **Zeiten abrechnen** bei **Positionen**, ob es **Eine Position pro Projekt** oder **Eine Position pro Eintrag** geben soll. Bei **Eine Position pro Projekt** trägt die Position den Projektnamen, und die einzelnen Zeiten (Datum, Dauer, Beschreibung) stehen in ihrer Detail-Beschreibung. Bei **Eine Position pro Eintrag** nennt die Position die Beschreibung des Eintrags, ohne Beschreibung den Projektnamen.
3. Wähle den **Takt**: **Exakt (Minuten)**, 6, 15 oder 30 Minuten. Mit einem Takt rundet Zettel die Zeit je Position auf.
4. Kontrolliere die Vorschau mit **Beschreibung**, **Zeitraum**, **Menge (Std)**, **Satz** und **Betrag** sowie die **Netto-Summe**. Die Menge sind Stunden, kaufmännisch auf 0,01 gerundet. Der Betrag ist Menge mal Stundensatz.
5. Klicke auf **Rechnungsentwurf anlegen**.

Fehlt bei einem Projekt der Stundensatz, warnt der Dialog: Die Position wird mit 0,00 € berechnet. Hinterlege den Satz vorher unter **Projekte**.

Zettel legt einen Rechnungsentwurf an und öffnet ihn. Du siehst „Rechnungsentwurf angelegt“ und „Die Zeiteinträge sind jetzt abgerechnet.“. Der Entwurf enthält:

- Rechnungsdatum heute, Fälligkeit nach der Standard-Zahlungsfrist
- als Leistungszeitraum den ersten bis letzten Arbeitstag
- Positionen in der Einheit „Std“ mit dem Zeitraum je Position
- 19 Prozent Umsatzsteuer, bei Kleinunternehmern keine
- die Skonto-Vorgaben aus den Einstellungen

Prüfe den Entwurf und stelle die Rechnung aus, siehe [Rechnungen](/Zettel/verkauf/rechnungen/). Bei einer neuen Rechnung führt dich im Rechnungsformular die Schaltfläche **Aus offenen Zeiten** zu den offenen Zeiten des gewählten Kunden. Sie fügt nichts in die Rechnung ein, abgerechnet wird hier.

### Gesperrt und wieder frei

Abgerechnete Einträge sind gesperrt. Frei werden sie nur in diesen Fällen:

- Du löschst den Rechnungsentwurf oder verwirfst ihn mit **Entwurf stornieren**. Ein verworfener Entwurf lässt sich nicht wieder öffnen.
- Du stornierst eine ausgestellte Rechnung vollständig und wählst im Menü **…** der Rechnung **Zeiten wieder freigeben**. Zettel fragt nach und hält es im Änderungsprotokoll fest. Bei einer Teilgutschrift bleiben die Zeiten gesperrt. Nach dem Freigeben lässt sich die Stornorechnung nicht mehr zum Entwurf zurücksetzen.

Die Zeiterfassung selbst steht nicht im Änderungsprotokoll. Zu Protokoll und Unveränderlichkeit siehe [GoBD](/Zettel/recht/gobd/).

## Siehe auch

- [Rechnungen](/Zettel/verkauf/rechnungen/)
- [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/)
- [Katalog](/Zettel/verkauf/katalog/)
