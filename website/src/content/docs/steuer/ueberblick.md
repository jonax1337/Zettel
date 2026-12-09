---
title: Steuer im Überblick
description: Was Zettel für deine Umsatzsteuer und die Anlage EÜR vorbereitet, was Zettel direkt an ELSTER sendet und wie das Steuerjahr abläuft.
sidebar:
  order: 1
---

Zettel rechnet aus den Belegen, die du erfasst hast, die Zahlen für deine Steuermeldungen aus. Diese Seite zeigt, welche Meldungen es gibt, was Zettel selbst abgibt und in welcher Reihenfolge du durchs Jahr gehst.

![Die Übersicht der Auswertungen mit den Reitern UStVA, Anlage EÜR, USt-Erklärung, ZM, Jahresabschluss, Steuer-Rücklage, DATEV-Export und E-Rechnung prüfen.](../../../assets/screenshots/reports.png)

Alle Steuerseiten findest du unter **Auswertungen**. Die Seite **Auswertungen → Überblick** listet sie auf. Bei der UStVA, der Anlage EÜR und der Steuer-Rücklage steht eine aktuelle Kennzahl dabei, zum Beispiel die Zahllast der Voranmeldung. Beim DATEV-Export steht, wann du zuletzt exportiert hast.

## Bereitet vor oder sendet

Zettel kennt zwei Stufen:

- **Bereitet vor:** Zettel berechnet die Zahlen und zeigt sie so, wie das amtliche Formular sie verlangt. Du trägst sie selbst in Mein ELSTER ein (das Online-Portal der Finanzverwaltung) oder gibst sie deiner Steuerberatung.
- **Sendet:** Zettel übermittelt die Meldung direkt an ELSTER. Dafür brauchst du ein ELSTER-Zertifikat und die Schnittstelle der Steuerverwaltung, die der offizielle Installer mitbringt. Die Voraussetzungen stehen unter [Direktversand an ELSTER](/Zettel/steuer/elster/).

| Meldung oder Auswertung | Wo in Zettel | Was Zettel macht |
|---|---|---|
| Umsatzsteuer-Voranmeldung (UStVA) | **Auswertungen → UStVA** | Rechnet die Kennzahlen aus, sendet auf Wunsch an ELSTER, erzeugt eine XML-Datei für Mein ELSTER und eine CSV-Datei. |
| Umsatzsteuererklärung (Jahreserklärung) | **Auswertungen → USt-Erklärung** | Rechnet das ganze Jahr in der Ordnung des Vordrucks. Sendet auf Wunsch für die Jahre 2025 und 2026, sonst bereitet Zettel vor. |
| Anlage EÜR (Einnahmenüberschussrechnung) | **Auswertungen → Anlage EÜR** | Rechnet Einnahmen und Ausgaben des Jahres in den Zeilen des Vordrucks. Sendet auf Wunsch für 2025 samt Anlage AVEÜR, andere Jahre bereitet Zettel vor. |
| Zusammenfassende Meldung (ZM) | **Auswertungen → ZM** | Rechnet die Meldezeilen für das Bundeszentralamt für Steuern aus und sendet sie auf Wunsch über ELSTER. |
| Jahresabschluss | **Auswertungen → Jahresabschluss** | Prüft das Jahr, speichert das Jahresarchiv und den Export für die Betriebsprüfung. Zettel gibt dabei nichts ab. |
| Steuer-Rücklage | **Auswertungen → Steuer-Rücklage** | Schätzt, wie viel du für Steuern zurücklegen solltest. Das ist nur eine Schätzung, keine Meldung. |

Eine Einkommensteuer- oder Gewerbesteuererklärung bietet Zettel nicht an. Die Steuer-Rücklage zeigt dir nur, wie hoch diese Steuern ungefähr ausfallen.

:::caution[Keine Steuerberatung]
Zettel ist ein Hilfsmittel und ersetzt keine Steuerberatung. Die Verantwortung für die abgegebenen Werte bleibt bei dir, auch wenn Zettel sie sendet. Lass die Werte vor der Abgabe von deiner Steuerberatung prüfen. Mehr dazu unter [Compliance und Haftung](/Zettel/recht/compliance/).
:::

## Das Steuerjahr in Schritten

1. **Laufend erfassen.** Lege Rechnungen, Ausgaben, Vorgänge, Pauschalen und Anlagen an und ordne Kontoumsätze im Bank-Abgleich zu. Zettel rechnet jeden Beleg in die Steuerseiten ein. Grundlage sind deine Angaben unter **Einstellungen → Steuern**: Steuernummer, Kleinunternehmer-Status, Besteuerung und Voranmeldungszeitraum.
2. **Umsatzsteuer-Voranmeldung abgeben.** Öffne nach jedem Monat oder Quartal die Seite [UStVA](/Zettel/steuer/ustva/), prüfe die Zahlen und gib die Voranmeldung ab. Danach vermerkst du die Abgabe (oder Zettel vermerkt sie beim Senden selbst).
3. **Zusammenfassende Meldung abgeben.** Das gilt nur, wenn du Lieferungen oder Leistungen an Unternehmer in anderen EU-Staaten hattest: [Zusammenfassende Meldung](/Zettel/steuer/zusammenfassende-meldung/).
4. **Nach dem Jahresende das Jahr prüfen.** Die Prüfliste unter [Jahresabschluss](/Zettel/steuer/jahresabschluss/) zeigt, was vor der Anlage EÜR noch offen ist: nicht zugeordnete Kontoumsätze, Entwürfe, Ausgaben ohne Beleg, Voranmeldungen ohne Abgabevermerk.
5. **Anlage EÜR und Umsatzsteuererklärung abgeben.** Beide gibst du für das ganze Jahr ab: [Anlage EÜR](/Zettel/steuer/euer/) und [Umsatzsteuererklärung](/Zettel/steuer/umsatzsteuererklaerung/). Auch diese Abgaben vermerkst du in Zettel.
6. **Archivieren und übergeben.** Speichere das Jahresarchiv. Deiner Steuerberatung gibst du den [DATEV-Export](/Zettel/export/datev/), bei einer Betriebsprüfung brauchst du den [Export für die Betriebsprüfung](/Zettel/export/betriebspruefung/).

Zwischendurch zeigt die [Steuer-Rücklage](/Zettel/steuer/steuer-ruecklage/), wie viel du von deinem Gewinn für Steuern zurücklegen solltest. Eine Kurzfassung steht auch auf der **Übersicht**.

Als Kleinunternehmer:in fallen einige Schritte weg. Welche, steht unter [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/).

## Fristen

Die Aufgabenliste auf der **Übersicht** erinnert dich an die Termine. Zettel rechnet sie aus dem Gesetz, ohne Gewähr:

| Was | Frist |
|---|---|
| Umsatzsteuer-Voranmeldung | zum 10. nach dem Zeitraum, mit Dauerfristverlängerung einen Monat später |
| Sondervorauszahlung (bei Dauerfristverlängerung) | zum 10. Februar |
| Zusammenfassende Meldung | zum 25. nach dem Zeitraum |
| Vorauszahlungen Einkommensteuer | 10. März, 10. Juni, 10. September, 10. Dezember |
| Vorauszahlungen Gewerbesteuer | 15. Februar, 15. Mai, 15. August, 15. November |
| Anlage EÜR und Umsatzsteuererklärung | zum 31. Juli des Folgejahres, wenn keine Steuerberatung sie abgibt; mit Steuerberatung gilt eine längere Frist |

Fällt ein Termin auf einen Samstag, Sonntag oder Feiertag, zeigt Zettel den nächsten Werktag. Welche Feiertage zählen, hängt vom Land deines Finanzamts ab: Wähle es unter **Einstellungen → Steuern** im Feld „Bundesland des Finanzamts“. Ohne Land kann ein Termin einen Tag zu früh erscheinen, nie zu spät.

Ob eine Steuerberatung deine Anlage EÜR und Umsatzsteuererklärung abgibt, weiß Zettel nicht. Deshalb steht nach dem 31. Juli nur „noch nicht als abgegeben vermerkt“, nie „überfällig“.

Eine Vorauszahlung auf Einkommen- oder Gewerbesteuer erscheint nur, wenn du für diese Steuer schon eine Vorauszahlung als Vorgang erfasst hast (Steuerzahlung mit Quartal). Siehe [Vorgänge](/Zettel/finanzen/vorgaenge/).

## Abgabevermerk

Zettel hält fest, was du abgegeben hast: Kennzahlen, Datum, Weg, Transferticket (die Nummer, unter der ELSTER die Abgabe führt) und das Übermittlungsprotokoll. Das nennt Zettel Abgabevermerk. Wer die Abgabe direkt aus Zettel sendet, bekommt den Vermerk automatisch. Wer in Mein ELSTER abgibt, vermerkt die Abgabe danach selbst.

Ein Vermerk lässt sich nicht mehr ändern. Ändern sich später Belege des gemeldeten Zeitraums, bleibt der Vermerk stehen, und Zettel weist auf die fällige Berichtigung hin. Eine Berichtigung ist ein weiterer Vermerk.

## Siehe auch

- [Direktversand an ELSTER](/Zettel/steuer/elster/)
- [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/)
- [Einstellungen](/Zettel/daten/einstellungen/)
- [Compliance und Haftung](/Zettel/recht/compliance/)
