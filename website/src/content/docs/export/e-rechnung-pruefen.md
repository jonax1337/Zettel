---
title: E-Rechnung prüfen
description: Wie du eine PDF oder XML-Datei mit dem KoSIT-Prüfwerkzeug auf Fehler prüfst, den Prüfbericht liest und wo die Grenzen der Prüfung liegen.
sidebar:
  order: 3
---

Unter **Auswertungen → E-Rechnung prüfen** prüfst du eine beliebige E-Rechnung. Das können Rechnungen deiner Lieferanten sein oder Dateien, die du selbst verschicken willst. Zettel prüft sie mit dem KoSIT-Prüfwerkzeug der öffentlichen Verwaltung und zeigt dir das Ergebnis als Bericht.

![Die Prüfung einer E-Rechnung mit dem Ergebnis „Bestanden“ für eine geprüfte PDF-Datei.](../../../assets/screenshots/validate.png)

Die Rechnungen, die Zettel selbst erzeugt, prüft das Programm beim Erzeugen automatisch. Das steht unter [E-Rechnung](/Zettel/verkauf/e-rechnung/).

## Welche Dateien du prüfen kannst

- **PDF mit eingebettetem ZUGFeRD- oder Factur-X-XML.** Zettel liest das XML aus der PDF und prüft es. Enthält die PDF kein XML, bricht die Prüfung mit „PDF enthält kein Factur-X/ZUGFeRD-XML — Validierung nicht möglich.“ ab.
- **Reine XRechnung-XML**, also eine `.xml`-Datei.

Andere Dateien lehnt Zettel ab. Beim Ziehen einer anderen Datei erscheint „Nur PDF- oder XML-Dateien können geprüft werden.“

## Datei prüfen

1. Öffne **Auswertungen → E-Rechnung prüfen**.
2. Ziehe die Datei in das gestrichelte Feld oder klicke auf **Datei prüfen** und wähle sie aus.
3. Warte kurz. Während der Prüfung steht dort „Prüfe …“ mit dem Dateinamen.

Die Prüfung läuft lokal gegen die offiziellen KoSIT- und XRechnung-Regeln, nichts verlässt deinen Rechner. Bist du mit einem Zettel Server verbunden, läuft sie dort und die Datei geht an deinen Server. Das steht auch im Feld selbst.

Wenn du mehrere Dateien auf einmal ziehst, prüft Zettel die erste PDF- oder XML-Datei.

## Den Prüfbericht lesen

Unter der Überschrift „Ergebnis“ siehst du:

- den Dateinamen und den Speicherort,
- das Urteil: **Bestanden** oder **Abgelehnt**,
- rechts das erkannte Prüfszenario, zum Beispiel „EN16931 (CII)“. Erkennt das Werkzeug keines, steht dort „Kein Szenario erkannt“,
- darunter die Meldungen als Tabelle mit den Spalten „Regel“ und „Meldung“. Über der ersten Spalte steht die Zahl der Meldungen. In der Meldung steht bei Bedarf die Fundstelle in der Datei. Gibt es keine Meldungen, steht dort „Es gibt keine Meldungen.“

Jede Meldung hat eine Schwere:

| Schwere | Bedeutung |
| --- | --- |
| **Fehler** | Eine Regel ist verletzt. Der Aussteller der Rechnung muss das korrigieren. |
| **Warnung** | Eine Unstimmigkeit, auf die das Regelwerk hinweist. |
| **Hinweis** | Eine Information. |

Das Urteil „Bestanden“ oder „Abgelehnt“ stammt vom Prüfwerkzeug. Auch eine bestandene Datei kann Warnungen und Hinweise enthalten. Meldet das Werkzeug eine Schwere, die Zettel nicht kennt, zeigt Zettel sie wie einen Fehler. So wird nichts verharmlost.

Ist die Datei abgelehnt, ohne dass das Werkzeug eine Regel nennt, zeigt Zettel eine allgemeine Meldung. Frage dann beim Aussteller der Rechnung nach.

## Was die Prüfung abdeckt

Das KoSIT-Prüfwerkzeug deckt die Norm **EN 16931** (Standardprofil) und **XRechnung** ab. Die Prüfung sagt dir, ob die Datei diese Regeln einhält. Sie sagt nicht, ob dein Empfänger oder ein bestimmtes Einkaufsportal die Rechnung annimmt. Manche Portale wenden eigene Regeln an.

Zwei Grenzen gelten:

- **BASIC** und **EXTENDED** (Factur-X) bietet Zettel beim Erzeugen an, prüft sie aber nicht. Beide tauschen nur die Profilkennung bei gleichem Inhalt. Nimm im Zweifel EN 16931. Mehr dazu unter [E-Rechnung](/Zettel/verkauf/e-rechnung/).
- Bei einer PDF prüft Zettel das eingebettete XML. Ob die PDF drumherum ein einwandfreies PDF/A-3 ist, prüft diese Seite nicht.

Die Prüfregeln entwickeln sich weiter. Zettel testet bei jeder Version gegen das aktuelle Werkzeug. Siehe auch [Compliance](/Zettel/recht/compliance/).

## Wenn die Prüfung nicht verfügbar ist

Oben erscheint dann „Validator nicht einsatzbereit.“ mit dem Hinweis, Zettel neu zu installieren oder auf die neueste Version zu aktualisieren. Die Schaltfläche **Datei prüfen** ist abgeschaltet und es lässt sich nichts prüfen. Wie du aktualisierst, steht unter [Updates](/Zettel/start/updates/).

## Eigene Rechnungen prüfen

Auf einer ausgestellten Rechnung findest du das Ergebnis im Feld **Dateien**, etwa „KoSIT OK“ oder „N Meldungen“. Dort startest du die Prüfung auch erneut. Diese Seite brauchst du vor allem für fremde Dateien.

## Siehe auch

- [E-Rechnung](/Zettel/verkauf/e-rechnung/)
- [Ausgaben](/Zettel/einkauf/ausgaben/)
- [Compliance](/Zettel/recht/compliance/)
