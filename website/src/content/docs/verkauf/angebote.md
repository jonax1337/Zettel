---
title: Angebote
description: Angebote schreiben, verschicken, als angenommen oder abgelehnt festhalten und mit einem Klick in eine Rechnung umwandeln.
sidebar:
  order: 1
---

Unter **Verkauf → Angebote** schreibst du Angebote an deine Kundschaft. Nimmt jemand ein Angebot an, machst du daraus mit einem Klick einen Rechnungsentwurf.

![Die Angebotsliste mit Angeboten im Status Entwurf, Abgelaufen und Angenommen.](../../../assets/screenshots/offers.png)

## Die Angebotsliste

Die Spalten sind **Nummer**, **Kunde**, **Datum**, **Gültig bis**, **Status** und **Betrag**. Du suchst über das Suchfeld und grenzt mit **Alle Status**, dem Jahr und dem Kunden ein.

Ein Angebot hat einen dieser Status:

- **Entwurf**: noch in Arbeit, bearbeitbar.
- **Versendet**: an den Kunden gegangen.
- **Angenommen**: der Kunde hat zugesagt.
- **Abgelehnt**: der Kunde hat abgesagt.
- **Abgelaufen**: das Datum bei **Gültig bis** ist vorbei, ohne dass das Angebot angenommen wurde.

Zettel setzt Entwürfe und versendete Angebote nach dem Ablauf von **Gültig bis** automatisch auf **Abgelaufen**, sobald du die Liste öffnest. Der letzte Gültigkeitstag zählt noch mit.

Wählst du mehrere Zeilen aus, stehen Sammelaktionen bereit:

- **Als versendet markieren**: für Entwürfe.
- **Ablehnen**: für Entwürfe und versendete Angebote.
- **Löschen**: für Entwürfe sowie abgelehnte und abgelaufene Angebote.

## Ein Angebot schreiben

1. Klicke auf **Neues Angebot**. Auch die Suche (Strg K, Mac: ⌘K) kennt **Neues Angebot**, auf der Kundenseite findest du es im Menü.
2. Wähle den Kunden, siehe [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/).
3. Trage **Angebotsdatum** und **Gültig bis** ein. Die Gültigkeit ist mit den Tagen aus **Einstellungen → Belege und Nummern** vorbelegt (**Standard-Gültigkeit von Angeboten (Tage)**, Vorgabe 30). Solange du das Angebot neu anlegst, wandert **Gültig bis** mit dem Angebotsdatum mit.
4. Schreibe bei Bedarf einen **Einleitungstext**. Er steht über den Positionen. Weitere Hinweise gehören in die **Bemerkungen**.
5. Trage die Positionen ein. Sie funktionieren wie bei [Rechnungen](/Zettel/verkauf/rechnungen/), auch **Aus Katalog** und **Detail-Beschreibung**. Mindestens eine Position braucht eine Beschreibung und einen Preis über 0.
6. Wenn du über einen Zeitraum leistest, aktiviere **Leistungszeitraum angeben**.
7. Wähle bei Bedarf die **Optionen**: **Währung**, **Sprache der PDF**, **Reverse-Charge** (die Rechnung weist dann keine deutsche Umsatzsteuer aus, siehe [E-Rechnung](/Zettel/verkauf/e-rechnung/#reverse-charge)) und Skonto.
8. Klicke auf **Entwurf speichern**.

Anders als bei Rechnungen bekommt ein Angebot seine Nummer schon beim Speichern, zum Beispiel AN-2026-0001. Das Zahlenformat stellst du unter **Einstellungen → Belege und Nummern** ein, siehe [Einstellungen](/Zettel/daten/einstellungen/).

Das Skonto erscheint als Hinweis auf der Angebots-PDF und wird auf die daraus abgeleitete Rechnung übernommen.

Nur Entwürfe lassen sich bearbeiten. Bei allen anderen Angeboten steht: „Dieses Angebot ist kein Entwurf mehr und kann nicht bearbeitet werden.“

## Angebot verschicken

Öffne das Angebot. Der Fortschritt oben zeigt, wo es steht: **Entwurf**, **Versendet** und dann **Angenommen**. Ein abgelehntes Angebot endet bei **Abgelehnt**, ein abgelaufenes bei **Abgelaufen**. Der Schritt **Rechnung** kommt erst nach der Annahme dazu.

- **PDF erzeugen** erstellt die Angebots-PDF, danach öffnet **PDF öffnen** sie. Die PDF ist eine PDF/A-3 ohne eingebettete E-Rechnung, denn ein Angebot ist keine Rechnung.
- **PDF-Vorschau** im Menü **…** zeigt einen Entwurf mit dem Aufdruck „ENTWURF“. Die Vorschau wird nicht archiviert.
- **Per E-Mail senden** übergibt die PDF an dein Mail-Programm. Bei einem Entwurf erzeugt Zettel dafür eine frische PDF und fragt danach „Als versendet markieren?“. Betreff und Text stellst du unter **Einstellungen → E-Mail-Vorlagen** im Reiter für Angebote ein. Der Standardbetreff lautet „Angebot {nummer}“. Zum Versand siehe auch [Rechnungen](/Zettel/verkauf/rechnungen/).
- **Als versendet markieren** setzt den Status. Im Dialog trägst du **Versendet am** ein.

## Angenommen, abgelehnt, abgelaufen

- Ein versendetes Angebot setzt du mit **Angenommen** oder **Abgelehnt** auf den Bescheid deines Kunden. Zettel fragt vorher nach.
- **Zurück zu Entwurf** im Menü **…** macht ein versendetes, abgelehntes oder abgelaufenes Angebot wieder bearbeitbar. Ein angenommenes Angebot geht nur zurück, solange noch keine Rechnung daraus entstanden ist.
- **Löschen** gibt es für Entwürfe sowie abgelehnte und abgelaufene Angebote.

## In Rechnung umwandeln

Ist ein Angebot **Angenommen**, erscheint **In Rechnung umwandeln**.

1. Öffne das angenommene Angebot.
2. Klicke auf **In Rechnung umwandeln**.
3. Zettel legt einen Rechnungsentwurf an und öffnet ihn. Du siehst den Hinweis „Rechnung … erstellt — bitte Daten prüfen“.
4. Prüfe die Angaben und stelle die Rechnung wie unter [Rechnungen](/Zettel/verkauf/rechnungen/) beschrieben aus.

Der Entwurf übernimmt Kunde, Bemerkungen, Positionen mit langer Beschreibung und Zeitraum, Währung und Wechselkurs, Leistungszeitraum, Reverse-Charge, Skonto und die Sprache der PDF. Das Rechnungsdatum ist heute, die Fälligkeit richtet sich nach der Standard-Zahlungsfrist. Am Angebot steht danach „Umgewandelt in Rechnung“ mit der Nummer. Ein Angebot lässt sich nur einmal umwandeln.

:::note
Ein abgelehntes Angebot kannst du nicht umwandeln. Setze es zuerst mit **Zurück zu Entwurf** zurück, markiere es als versendet und danach als angenommen.
:::

## Siehe auch

- [Rechnungen](/Zettel/verkauf/rechnungen/)
- [Katalog](/Zettel/verkauf/katalog/)
- [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/)
- [Einstellungen](/Zettel/daten/einstellungen/)
