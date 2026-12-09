---
title: Überblick
description: Was der Zettel Server ist, wann du ihn brauchst und was Handy-App und Desktop-App mit ihm können.
sidebar:
  order: 1
---

Der Zettel Server hält den Datenbestand von Zettel auf einem Rechner, den du selbst betreibst: einem NAS (ein Netzwerkspeicher, also ein kleiner Rechner im Heimnetz, der Dateien für andere Geräte bereithält), einem kleinen Server zu Hause oder einem gemieteten Server. Er läuft als Docker-Container (ein abgeschlossenes Paket aus Programm und allem, was es braucht, das das Programm Docker startet) und wird nur so ausgeliefert. Mit ihm spricht die Handy-App, und die Desktop-App kann seine Daten nutzen, statt eigene zu führen. Es gibt keinen Dienst des Herstellers: Wer keinen Server betreibt, hat keinen, und die Desktop-App läuft wie bisher allein.

## Wann brauchst du ihn?

- **Du willst unterwegs Belege fotografieren und Zeiten erfassen.** Das macht die Handy-App; sie spricht mit deinem Zettel Server.
- **Du willst, dass die Desktop-App mit den Daten des Servers arbeitet** statt mit eigenen auf dem Rechner. Dann ist die Desktop-App „verbunden“.

Du brauchst ihn nicht, wenn du nur am Rechner arbeitest. Die Desktop-App läuft dann wie bisher allein, mit allen Daten auf dem Rechner.

## So hängt alles zusammen

- **Eine Quelle.** Datenbank und Belege liegen beim Server. Die verbundene Desktop-App legt keine Kopie an, die Handy-App hält nur den zuletzt gelesenen Stand, damit sie ihn auch offline zeigen kann.
- **Die Handy-App** liest über eine kleine Schnittstelle des Servers und legt Neues in einen Ausgangskorb, der hochgeladen wird, sobald der Server erreichbar ist.
- **Die Desktop-App** hat zwei Betriebsarten:
  - **Lokal:** Datenbank und Belege liegen auf dem Rechner, ohne Server und ohne Handy-App.
  - **Verbunden:** Die Daten liegen auf dem Zettel Server, und dieser Rechner legt keine Kopie des Datenbestands an. Mandanten und Sandbox gibt es dann nicht, und der Server sichert selbst.
- **Beide Bestände gleichen sich nicht ab.** Die Daten auf dem Rechner bleiben unverändert und erscheinen nach dem Zurückwechseln wieder. Ein Datenbestand zieht per Backup um: [Umzug](/Zettel/server/backup-und-umzug/#umzug).
- **Auf dem Rechner bleibt, was nur dort geht:** Dateidialoge, Mail, Texterkennung und der ELSTER-Versand laufen auch verbunden auf dem Rechner mit der Desktop-App.

## Was das Handy kann

| Funktion | Ohne Verbindung | Bemerkung |
|---|---|---|
| Beleg fotografieren oder Datei wählen | ja, wartet im Ausgangskorb | Landet im Eingang der Desktop-App; erfasst wird dort. |
| Timer starten und stoppen | ja | Ein auf dem Handy gestarteter Timer läuft auf dem Handy und wird beim Stoppen als fertiger Eintrag hochgeladen. Ein am Rechner laufender Timer wird angezeigt und lässt sich online stoppen. |
| Zeiteintrag von Hand, Projekt wählen | ja | Projekte liegen als Lesekopie auf dem Handy. Einträge, die schon beim Server liegen, lassen sich nur online ändern und löschen. |
| Übersicht: offene und überfällige Rechnungen, Zeit heute und diese Woche, Belege „zu erfassen“ | letzter Stand | Überfällig gilt nach derselben Definition wie in der Seitenleiste der Desktop-App. |
| Kunden nachschlagen | letzter Stand | Anrufen, Mail und Route über das Handy. |

Rechnungen schreiben und ausstellen, Meldungen, Bank, Einstellungen und Backup bleiben an der Desktop-App. Wie du die einzelnen Funktionen benutzt, steht unter [Handy-App](/Zettel/server/handy-app/).

## Was der Server heute kann

- Der Server hat einen Mandanten, keine Sandbox.
- Er kann PDFs und E-Rechnungs-XML erzeugen, E-Rechnungen prüfen und ein Jahresarchiv packen. Dazu liegen der Python-Sidecar, der KoSIT-Validator und eine Java-Laufzeit im Image. Nichts im Server stößt das von sich aus an: Es geschieht erst, wenn die Desktop-App als Client verbunden ist. Backups macht er selbst ([Backup](/Zettel/server/backup-und-umzug/#backup)).
- Die Handy-App (Android als APK am Release, iOS über Apple) liest Übersicht, Kunden, Rechnungen, Projekte und Zeiten, erfasst Zeiten und lädt Belege hoch; was sie ohne Verbindung erfasst, sendet sie beim nächsten Kontakt.
- Einrichtung und Verwaltung laufen im Browser: Die [Einrichtung](/Zettel/server/einrichten/#einrichtung-im-browser) unter `/setup` beginnt mit dem Passwort für die Verwaltung, danach steht die [Verwaltung im Browser](/Zettel/server/einrichten/#verwaltung-im-browser) unter `/admin`. Alles Übliche geht im Browser. Nur das Zurücksetzen des Passworts geht ausschließlich auf der Kommandozeile; Koppeln, Sperren und Backup gehen dort zusätzlich (`docker compose exec`).
- Der **Begleitbetrieb** (der Server arbeitet direkt auf den Dateien einer vorhandenen Desktop-App) wird **nicht unterstützt** ([Begleitbetrieb](/Zettel/server/aktualisieren/#begleitbetrieb-vorschau-nicht-unterstützt)).

## Sicherheit in Kürze

- Die Verbindung ist immer verschlüsselt (TLS, die Verschlüsselung, die auch Webseiten mit `https` nutzen).
- Jedes Gerät hat ein eigenes Token (ein langer Zufallsschlüssel, mit dem es sich beim Server ausweist), das du jederzeit sperren kannst. Geräte-Tokens und der Hash des Passworts liegen nicht in der Datenbank und geraten so weder in Backups noch in Exporte.
- Falsche Codes und Tokens sind auf zehn je Adresse in 15 Minuten begrenzt.
- Es gibt keinen Dienst des Herstellers: Wer keinen Server betreibt, hat keinen.

Mehr dazu: [Erreichbarkeit](/Zettel/server/netzwerk/), [Sicherheit](/Zettel/recht/sicherheit/) und [Datenschutz](/Zettel/recht/datenschutz/).

## Wo geht es weiter?

1. [Server installieren](/Zettel/server/installieren/): herunterladen und als Container starten
2. [Server einrichten und verwalten](/Zettel/server/einrichten/): Einrichtung und Verwaltung im Browser
3. [Geräte koppeln und verwalten](/Zettel/server/geraete-koppeln/): Handy und Desktop-App verbinden, Geräte sperren
4. [Erreichbarkeit: Heimnetz, VPN, Reverse Proxy](/Zettel/server/netzwerk/): wie das Handy den Server erreicht (ein VPN ist ein verschlüsselter Tunnel in dein Netz, ein Reverse Proxy ein Vorschaltserver, der Anfragen an den Zettel Server weiterreicht)
5. [Backup und Umzug](/Zettel/server/backup-und-umzug/): sichern und zwischen Desktop-App und Server umziehen
6. [Server aktualisieren](/Zettel/server/aktualisieren/): neue Version einspielen
7. [Desktop-App mit dem Server verbinden](/Zettel/server/desktop-verbinden/): **Einstellungen → Zettel Server**
8. [Handy-App](/Zettel/server/handy-app/): installieren, koppeln, benutzen
