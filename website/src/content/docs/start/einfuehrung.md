---
title: Was ist Zettel?
description: Zettel schreibt Rechnungen und bereitet die Steuer vor, lokal auf deinem Rechner und ohne Abo.
sidebar:
  order: 1
---

Zettel ist eine App für Selbstständige in Deutschland. Du schreibst damit Rechnungen und Angebote, erfasst Ausgaben und bereitest Steuermeldungen vor. Die App läuft auf deinem Rechner (Windows, macOS oder Linux), und deine Daten bleiben dort.

![Rundgang durch Zettel: Übersicht, Rechnungen, eine geprüfte Rechnung als Blatt, Ausgaben und UStVA](../../../assets/screenshots/zettel-demo.gif)

Die Aufnahmen in dieser Dokumentation stammen aus dem Sandbox-Modus (einem Testbereich) mit erfundenen Daten.

## Für wen ist Zettel?

Zettel ist für Freelancer und Kleinunternehmer in Deutschland gedacht. Beide Besteuerungsarten sind eingebaut:

- **Kleinunternehmerregelung** (§ 19 UStG): Du weist auf deinen Rechnungen keine Umsatzsteuer aus. Zettel ergänzt den Hinweistext automatisch.
- **Regelbesteuerung**: Deine Rechnungen weisen Umsatzsteuer aus.

Welche davon für dich gilt, legst du bei der [Einrichtung](/Zettel/start/erste-schritte/) fest.

## Was du mit Zettel machst

- **Verkaufen:** [Angebote](/Zettel/verkauf/angebote/) und [Rechnungen](/Zettel/verkauf/rechnungen/) schreiben, [Mahnungen](/Zettel/verkauf/mahnungen/) erstellen, [wiederkehrende Rechnungen](/Zettel/verkauf/wiederkehrende-rechnungen/) anlegen, [Zeiten](/Zettel/verkauf/zeiten/) erfassen und abrechnen, Leistungen im [Katalog](/Zettel/verkauf/katalog/) sammeln.
- **E-Rechnung:** Eine E-Rechnung ist eine Rechnung, die ein Programm automatisch lesen kann. Zettel erzeugt sie nach der europäischen Norm EN 16931, als ZUGFeRD- bzw. Factur-X-PDF (ein PDF mit eingebetteter XML-Datei) oder als XRechnung (eine reine XML-Datei für öffentliche Auftraggeber). Details auf der Seite [E-Rechnung](/Zettel/verkauf/e-rechnung/).
- **Einkaufen:** [Ausgaben](/Zettel/einkauf/ausgaben/) aus Belegen erfassen, [wiederkehrende Ausgaben](/Zettel/einkauf/wiederkehrende-ausgaben/) wie Miete und Abos anlegen.
- **Kontakte:** [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/) verwalten.
- **Finanzen:** [Vorgänge](/Zettel/finanzen/vorgaenge/) für Geld ohne Rechnung, [Pauschalen](/Zettel/finanzen/pauschalen/) ohne Beleg, [Anlagen](/Zettel/finanzen/anlagen/) mit Abschreibung, [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/) mit Kontoauszügen.
- **Steuer:** Umsatzsteuer-Voranmeldung ([UStVA](/Zettel/steuer/ustva/)), [Anlage EÜR](/Zettel/steuer/euer/), [Umsatzsteuererklärung](/Zettel/steuer/umsatzsteuererklaerung/), [Zusammenfassende Meldung](/Zettel/steuer/zusammenfassende-meldung/), [Jahresabschluss](/Zettel/steuer/jahresabschluss/) und die [Steuer-Rücklage](/Zettel/steuer/steuer-ruecklage/). Einen Überblick gibt die Seite [Steuer im Überblick](/Zettel/steuer/ueberblick/).
- **Export und Prüfung:** [DATEV-Export](/Zettel/export/datev/) für die Steuerberatung, Daten für die [Betriebsprüfung](/Zettel/export/betriebspruefung/), eigene und eingehende [E-Rechnungen prüfen](/Zettel/export/e-rechnung-pruefen/).
- **Daten:** [Backup](/Zettel/daten/backup/), [Sandbox und Mandanten](/Zettel/daten/mandanten-und-sandbox/), [Kommandozeile](/Zettel/daten/kommandozeile/).

## Warum lokal und ohne Cloud?

- **Deine Daten liegen auf deinem Rechner.** Zettel speichert sie in einer SQLite-Datei (einer einfachen Datenbankdatei) auf deiner Festplatte. Belege und PDFs liegen als normale Dateien in deinem Ordner „Dokumente“. Wo genau, steht unter [Speicherorte](/Zettel/daten/speicherorte/).
- **Zettel funktioniert offline.** Eine Internetverbindung braucht es nur für drei Dinge (abgesehen von der Verbindung zu deinem eigenen Zettel Server, falls du einen nutzt): die [Update-Prüfung](/Zettel/start/updates/), den EZB-Wechselkurs, wenn du in einer Fremdwährung abrechnest und auf „EZB-Kurs“ klickst, und das Senden an ELSTER, wenn du auf „Senden“ klickst.
- **Es gibt kein Abo.** Zettel ist kostenlos und steht unter der MIT-Lizenz, einer freien Open-Source-Lizenz.
- **Zettel sendet keine Telemetrie.** Es gibt keinen Dienst des Herstellers, der Daten empfangen könnte. Was die App sonst noch ins Netz schickt und was nicht, steht unter [Datenschutz](/Zettel/recht/datenschutz/).

## Zettel Server und Handy-App

Wer Belege und Zeiten auch vom Handy erfassen will, betreibt den **Zettel Server** auf eigener Hardware, zum Beispiel auf einem NAS, einem Server zu Hause oder einem gemieteten Server. Die Handy-App (Android und iOS) und die Desktop-App sprechen dann mit diesem Server. Ohne Server bleibt alles auf deinem Rechner. Einen Server des Herstellers gibt es nicht.

Mehr dazu: [Zettel Server im Überblick](/Zettel/server/ueberblick/), [Zettel Server installieren](/Zettel/server/installieren/) und [Handy-App](/Zettel/server/handy-app/).

## Was Zettel nicht ist

Diese Dinge sind bewusst nicht Teil von Zettel. Andere Tools erledigen sie besser:

- **Keine vollständige Buchhaltung:** kein doppelter Eintrag (doppelte Buchführung) und kein Konten-Plan. Der Bereich „Jahresabschluss“ in Zettel meint etwas anderes: eine Prüfliste vor der Anlage EÜR und das Jahresarchiv.
- **Keine Online-Banking-Anbindung:** Der Bank-Abgleich liest Kontoauszugsdateien (CAMT.053 und MT940) lokal ein. Eine Live-Verbindung zur Bank gibt es nicht.
- **Keine Cloud des Herstellers:** Der Zettel Server läuft, wenn du ihn willst, bei dir. Die Desktop-App braucht ihn nicht.
- **Kein eigener E-Mail-Versand:** Zettel übergibt die Rechnung samt PDF an dein Mail-Programm. Abgeschickt wird dort.
- **Keine mitgelieferte Texterkennung:** Fotos und Scans liest die Texterkennung deines Betriebssystems (Windows und macOS). Unter Linux trägst du die Werte von Hand ein.
- **Keine Telemetrie.**

ELSTER ist dagegen kein Ausschluss mehr: Zettel sendet die Umsatzsteuer-Voranmeldung, die Umsatzsteuererklärung, die Anlage EÜR mit Anlage AVEÜR und die Zusammenfassende Meldung direkt an ELSTER. Welche Jahre das jeweils unterstützt, steht auf der Seite [ELSTER-Versand](/Zettel/steuer/elster/).

## Grenzen

- Die Oberfläche der App gibt es nur auf Deutsch. Das PDF einer Rechnung kannst du pro Rechnung auf Deutsch oder Englisch erzeugen.
- Was bis zur Version 1.0 noch fehlt, steht in der [Roadmap bis 1.0](https://github.com/jonax1337/zettel/blob/main/docs/roadmap-1.0.md).

:::caution[Keine Rechts- oder Steuerberatung]
Zettel ersetzt weder die Steuerberatung noch die Steuererklärung. Die erzeugten Rechnungen sind nach bestem Wissen EN-16931-konform, aber ohne Garantie. Lass die ersten Rechnungen vor dem Versand von deiner Steuerberatung prüfen. Die Steuer-Rücklage ist eine Vorhersage und kein Steuerbescheid. Die Grenzen im Einzelnen stehen auf der Seite [Compliance](/Zettel/recht/compliance/).
:::

## Siehe auch

- [Installation](/Zettel/start/installation/)
- [Erste Schritte](/Zettel/start/erste-schritte/)
- [Die Oberfläche](/Zettel/start/oberflaeche/)
