---
title: Support
description: Wo du Fragen stellst, Fehler meldest und Sicherheitslücken privat meldest, und welche Angaben in einen guten Bericht gehören.
sidebar:
  order: 4
---

Zettel ist ein kleines Open-Source-Projekt auf GitHub. Fragen, Fehler und Wünsche laufen dort über drei Wege. Welcher passt, hängt davon ab, was du melden willst.

| Was du hast | Wohin |
|---|---|
| Eine Frage oder eine Idee | [GitHub Discussions](https://github.com/jonax1337/zettel/discussions) |
| Etwas funktioniert nicht, oder du wünschst dir eine Funktion | [GitHub Issues](https://github.com/jonax1337/zettel/issues/new/choose) mit einer Vorlage |
| Eine Sicherheitslücke | Ein privates GitHub Security Advisory, siehe [Sicherheitslücken melden](#sicherheitslücken-melden) |

Lies vorher die [Häufigen Fragen](/Zettel/hilfe/faq/) und die [Fehlerbehebung](/Zettel/hilfe/fehlerbehebung/). Vielleicht steht deine Antwort schon dort.

:::note
Zettel ist keine Rechts- oder Steuerberatung. Für Fragen zu deiner Steuer, zur Pflicht zur E-Rechnung oder zur Buchführung wende dich an deine Steuerberatung. Mehr dazu: [Compliance](/Zettel/recht/compliance/).
:::

## Fragen und Ideen

Allgemeine Fragen, Ideen und Diskussionen gehören in die [GitHub Discussions](https://github.com/jonax1337/zettel/discussions). Das Projekt bittet darum, dort zuerst zu fragen. Du brauchst dafür ein GitHub-Konto.

## Fehler melden

Einen Fehler meldest du als Issue unter [github.com/jonax1337/zettel/issues](https://github.com/jonax1337/zettel/issues/new/choose). Leere Issues sind abgeschaltet: Du wählst eine der drei Vorlagen.

### Bug Report

Für Dinge, die nicht wie erwartet funktionieren („Etwas funktioniert nicht wie erwartet“). Die Vorlage fragt nach:

- „Was ist passiert?“: Beschreibe das Problem so konkret wie möglich.
- „Erwartetes Verhalten“: Was hätte passieren sollen?
- „Reproduktion“: Eine Schritt-für-Schritt-Anleitung, wie der Fehler auftritt.
- „Zettel-Version“: Siehe [Version herausfinden](#version-herausfinden).
- „Betriebssystem“: Windows 11, Windows 10, macOS (Apple Silicon), macOS (Intel) oder Linux.
- „Logs / Screenshots“: Falls vorhanden.

### Feature Request

Für Vorschläge („Vorschlag für ein neues Feature oder eine Verbesserung“). Die Vorlage fragt nach dem Problem, das die Funktion löst, deiner vorgeschlagenen Lösung und Alternativen, die du erwogen hast. Du bestätigst außerdem, dass dein Vorschlag kein erklärtes Nicht-Ziel ist. Zettel will bewusst kein Online-Banking, keinen Cloud-Dienst des Herstellers, keinen SMTP-Versand, kein mitgeliefertes OCR, keine Telemetrie und keine vollständige doppelte Buchhaltung.

### ZUGFeRD/Factur-X Validierungsfehler

Für den Fall, dass ein Prüfprogramm eine von Zettel erzeugte Rechnung ablehnt. Die Vorlage fragt nach dem verwendeten Validator, der Fehlermeldung, dem ZUGFeRD-Profil, dem anonymisierten Eingabe-Payload und danach, ob die Rechnung im Kleinunternehmer-Modus (§ 19 UStG) entstand.

:::caution
Hänge keine echten Rechnungen mit personenbezogenen Daten an einen öffentlichen Bericht an. Anonymisierte Beispiele genügen. Das gilt für jeden Bericht auf GitHub: Auch Screenshots können Kundennamen, Beträge und IBANs enthalten. Schwärze sie vorher.
:::

## Was in einen Bericht gehört

Je genauer der Bericht, desto schneller lässt sich der Fehler finden. Nenne mindestens:

1. **Die Version von Zettel.** Siehe unten.
2. **Das Betriebssystem**, also Windows, macOS oder Linux.
3. **Die Betriebsart:** Arbeitest du lokal oder verbunden mit einem Zettel Server? Bei Problemen mit dem Server nennst du auch dessen Version. Du findest sie unter **Einstellungen → Zettel Server**.
4. **Die Schritte**, mit denen sich der Fehler wiederholen lässt, vom Start bis zur Fehlermeldung.
5. **Was passiert ist und was du erwartet hast.**
6. **Den genauen Text der Fehlermeldung**, am besten kopiert. Ein Screenshot hilft zusätzlich.

### Version herausfinden

Die installierte Version zeigt Zettel an drei Stellen:

- Oben auf der Seite **Einstellungen**, in der Zeile unter der Überschrift („Zettel v…“).
- Unter **Einstellungen → Updates** in der Zeile „Installiert“.
- Im Mandanten-Menü unten links in der Seitenleiste, am Ende der Liste („v… · MIT“). Das Menü gibt es nicht in der Betriebsart „Verbunden“.

## Sicherheitslücken melden

Melde Sicherheitslücken nicht als öffentliches Issue. Öffne stattdessen ein privates GitHub Security Advisory unter [github.com/jonax1337/zettel/security/advisories/new](https://github.com/jonax1337/zettel/security/advisories/new).

Nenne dort:

- die betroffene Version (siehe oben),
- Schritte zum Nachstellen oder einen Proof of Concept,
- die geschätzte Auswirkung, zum Beispiel Datenzugriff, Ausführen von Code oder Umgehen einer Schutzfunktion,
- die Plattform (Windows, macOS oder Linux) und gegebenenfalls deine Konfiguration.

Als Richtwerte nennt das Projekt (Best Effort, es ist ein kleines Projekt): eine erste Bestätigung innerhalb von 3 Werktagen, eine Erstbewertung innerhalb von 10 Werktagen und einen Fix oder Plan zur koordinierten Offenlegung innerhalb von 90 Tagen, bei hoher Schwere früher. Sicherheitskorrekturen gibt es nur für die neueste stabile Version und für Release Candidates bis zur zugehörigen stabilen Version. Halte Zettel deshalb aktuell. Wie Zettel Sicherheit umsetzt, steht unter [Sicherheit](/Zettel/recht/sicherheit/).

## Mitmachen

Issues, Korrekturen und Vorschläge sind willkommen. Wie du beitragen kannst, steht in der [Beitragsanleitung](https://github.com/jonax1337/zettel/blob/main/CONTRIBUTING.md). Was in welcher Version neu ist, steht in den [Versionshinweisen](/Zettel/hilfe/versionshinweise/).
