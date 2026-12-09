---
title: Speicherorte
description: Wo Zettel Datenbank, PDFs, Belege und Backups auf deinem Rechner ablegt, getrennt nach Betriebssystem, Mandant und Sandbox.
sidebar:
  order: 4
---

Zettel legt deine Daten an zwei Orten ab: Die **Datenbank** und die internen Dateien liegen im App-Daten-Ordner. Die **PDFs, Belege und Backups** liegen im Ordner „Dokumente“ deines Betriebssystems. Diese Seite zeigt dir, wo du beides findest, zum Beispiel für ein eigenes Backup oder wenn der Steuerberater eine Datei braucht.

## Der App-Daten-Ordner

Hier liegt die Datenbank mit allen Kunden, Rechnungen, Ausgaben und Einstellungen.

| Betriebssystem | Ordner |
|---|---|
| Windows | `%APPDATA%\digital.laux.zettel\` |
| macOS | `~/Library/Application Support/digital.laux.zettel/` |
| Linux | Datenbanken in `~/.config/digital.laux.zettel/`, übrige Dateien in `~/.local/share/digital.laux.zettel/` |

Unter Windows tippst du `%APPDATA%\digital.laux.zettel` in die Adresszeile des Explorers, um den Ordner zu öffnen.

Das liegt dort:

- `zettel.db`: die Datenbank mit deinen Daten.
- `zettel-sandbox.db`: die Datenbank der [Sandbox](/Zettel/daten/mandanten-und-sandbox/), wenn du sie benutzt hast.
- `tenants.json`: die Liste deiner [Mandanten](/Zettel/daten/mandanten-und-sandbox/) (Name, Kennung und Pfad der Datenbank) und der aktive Mandant.
- `sandbox.flag`: eine Markierung, die anzeigt, ob die Sandbox aktiv ist.
- `connected.flag`: eine Markierung, die nur existiert, wenn du „Verbunden“ mit einem Zettel Server arbeitest.
- `pending_restore/`: ein Zwischenordner während einer [Wiederherstellung](/Zettel/daten/backup/). Zettel löscht ihn nach dem Einspielen.
- `zettel.db.bak`: deine Datenbank von vor der letzten vollständigen Wiederherstellung (bei einem eigenen Mandanten `<Name>.db.bak` neben seiner Datenbank).

Eigene Mandanten können ihre Datenbank an einem Ort deiner Wahl haben, zum Beispiel in einem Cloud-Ordner. Der Pfad steht in `tenants.json` und im Dialog „Mandanten“.

:::caution
Öffne die Datenbank nicht mit anderen Programmen und ändere sie nicht von Hand. Änderungen am Zettel vorbei umgehen das Änderungsprotokoll. Zum Sichern oder Umziehen nutzt du die [Backup-Funktion](/Zettel/daten/backup/).
:::

## Der Dokumente-Ordner

Alle PDFs, Belege und Backups liegen unter einem Ordner innerhalb von „Dokumente“. In dieser Dokumentation steht `<Dokumente>` für den Ordner „Dokumente“ deines Betriebssystems. Welcher Ordner zu welchem Datenbestand gehört:

| Datenbestand | Ordner |
|---|---|
| Normalbetrieb (Standard) | `<Dokumente>/Zettel` |
| [Sandbox](/Zettel/daten/mandanten-und-sandbox/) | `<Dokumente>/Zettel-Sandbox` |
| Eigener [Mandant](/Zettel/daten/mandanten-und-sandbox/) | `<Dokumente>/Zettel/Mandanten/<Mandanten-ID>` |

Die Mandanten-ID ist die Kennung, die Zettel dem Mandanten gegeben hat. Du findest sie in `tenants.json`. Jeder Datenbestand hat einen eigenen Ordner, weil jede Datenbank ihre Nummern selbst vergibt. Sonst würden sich PDFs mit gleicher Nummer gegenseitig überschreiben.

Darunter legt Zettel diese Unterordner an:

| Unterordner | Inhalt |
|---|---|
| `Rechnungen/` | erzeugte Rechnungs-PDFs, zum Beispiel `RE-2026-0001.pdf`, und die XRechnung-XML daneben |
| `Versionen/` (unter dem jeweiligen Ordner, zum Beispiel `Rechnungen/Versionen/`) | frühere Fassungen eines PDFs. Erzeugst du ein PDF neu, überschreibt Zettel das alte nicht, sondern legt es hier ab |
| `Angebote/`, `Mahnungen/` | erzeugte Angebote und Mahnungen |
| `Eingangsrechnungen/<Lieferant>/` | eingelesene Belege von Lieferanten (PDF, E-Rechnung als XML oder Foto), pro Lieferant ein Ordner |
| `Vorgaenge/<Jahr>/` | Belege von Vorgängen (Kassenbon, Steuerbescheid), nach dem Zahlungsjahr |
| `Eingang/` | der Eingangsordner: Belege, die noch nicht erfasst sind. Sie erscheinen in den Ausgaben als „zu erfassen“. Aussortierte liegen in `Eingang/Aussortiert/` |
| `Steuer/<Art>/<Jahr>/` | Übermittlungsprotokolle gesendeter Meldungen, zum Beispiel unter `Steuer/EUER/<Jahr>/` |
| `Logo/` | eine Kopie jedes Logos, das du gewählt hast |
| `Backups/` | Backups: das [automatische Backup](/Zettel/daten/backup/#automatisches-backup) und die Sicherheits-Backups, die Zettel vor riskanten Aktionen anlegt |

Ein Backup enthält diese Ordner bis auf `Backups/`, dazu das Logo. Zettel löscht im Ordner `Logo/` nichts, auch keine ersetzten Logos; die kleinen Dateien kannst du bei Bedarf selbst entfernen.

Ist der Dokumente-Ordner nicht erreichbar, legt Zettel das automatische Backup im Ordner `Backups/` des App-Daten-Ordners ab.

## PDF-Vorschau im Cache-Ordner

Die „PDF-Vorschau“ eines Entwurfs ist kein Beleg und liegt deshalb nicht im Dokumente-Ordner, sondern im Cache-Ordner der App unter `pdf-preview/`:

| Betriebssystem | Ordner |
|---|---|
| Windows | `%LOCALAPPDATA%\digital.laux.zettel\pdf-preview\` |
| macOS | `~/Library/Caches/digital.laux.zettel/pdf-preview/` |
| Linux | `~/.cache/digital.laux.zettel/pdf-preview/` |

Zettel löscht alle Vorschauen beim Start und beim Beenden der App.

## OneDrive und andere Cloud-Ordner

Unter Windows ist „Dokumente“ der bekannte Ordner „Dokumente“ und folgt damit einer Umleitung nach OneDrive. Leitet OneDrive bei dir „Dokumente“ um, liegen PDFs, Belege und Backups also in OneDrive. Die Datenbank liegt dagegen im App-Daten-Ordner und damit nicht in OneDrive, solange du sie nicht selbst an einen Cloud-Ordner [verschiebst](/Zettel/daten/mandanten-und-sandbox/).

Zettel lädt nichts selbst hoch oder synchronisiert nichts. Liegt ein Ordner in einem Cloud-Dienst, den du eingerichtet hast, synchronisiert dieser Dienst ihn. Öffne dieselbe Datenbank nie gleichzeitig auf zwei Geräten.

## Verbunden mit einem Zettel Server

Arbeitest du in der Betriebsart „Verbunden“, liegen Datenbank, Belege, Eingangsordner und Backups auf dem Zettel Server, in dessen Datenverzeichnis (`zettel.db`, `documents/`, `documents/Backups/`). Auf deinem Rechner entstehen nur Kopien einzelner Dateien im Cache-Ordner, wenn du ein PDF öffnest oder eine Datei speicherst. Die Daten auf deinem Rechner bleiben unverändert liegen und erscheinen wieder, wenn du zurück auf „Lokal“ wechselst. Mehr dazu unter [Desktop-App verbinden](/Zettel/server/desktop-verbinden/).

## Siehe auch

- [Backup und Wiederherstellung](/Zettel/daten/backup/)
- [Mandanten und Sandbox](/Zettel/daten/mandanten-und-sandbox/)
- [Datenschutz](/Zettel/recht/datenschutz/)
