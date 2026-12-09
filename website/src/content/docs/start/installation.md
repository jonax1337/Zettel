---
title: Installation
description: So lädst du Zettel herunter und installierst es unter Windows, macOS und Linux.
sidebar:
  order: 2
---

Du lädst den Installer für dein Betriebssystem von der Release-Seite auf GitHub und führst ihn aus. Python oder Java musst du nicht installieren: Beides liefert Zettel mit.

## Herunterladen

1. Öffne die [aktuelle Release-Seite](https://github.com/jonax1337/zettel/releases/latest).
2. Lade unter „Assets“ die Datei für dein Betriebssystem herunter.

| Betriebssystem | Datei | Hinweis |
|---|---|---|
| Windows 10 und 11 | `.exe` (NSIS-Installer) oder `.msi` | Beim ersten Start warnt SmartScreen, siehe unten. |
| macOS (Apple Silicon) | `.dmg` | Zettel ist nicht notarisiert, siehe unten. |
| Linux (Ubuntu 22.04 oder neuer) | `.deb` | Du brauchst drei Systempakete, siehe unten. |

Die Dateien heißen zum Beispiel `Zettel_<Version>_x64-setup.exe`, `Zettel_<Version>_aarch64.dmg` und `Zettel_<Version>_amd64.deb`. An einem Release hängen noch weitere Dateien, etwa das Image für den Zettel Server und die Android-App. Für die Desktop-App brauchst du nur den Installer deines Betriebssystems.

## Windows

1. Starte die `.exe` oder die `.msi`.
2. Windows zeigt beim ersten Start eventuell die Warnung von SmartScreen (die Schutzfunktion von Windows). Klicke auf **Weitere Informationen** und dann auf **Trotzdem ausführen**.

Die Warnung kommt, weil der Installer nicht signiert ist. Die Updates von Zettel sind dagegen signiert, siehe [Updates](/Zettel/start/updates/).

Vorab-Versionen (Release Candidates, siehe [Updates](/Zettel/start/updates/)) gibt es für Windows nur als `.exe`, nicht als `.msi`.

## macOS

Es gibt einen Installer für Macs mit Apple Silicon. Der Build für Intel-Macs ist derzeit pausiert.

1. Öffne die `.dmg` und installiere Zettel.
2. Installiere die Systempakete mit Homebrew. Zettel braucht diese Bibliotheken für die PDF-Erzeugung:

   ```bash
   brew install pango cairo gdk-pixbuf
   ```

3. Zettel ist nicht notarisiert, Apple hat die App also nicht geprüft und freigegeben. Starte sie beim ersten Mal mit einem Rechtsklick auf die App und wähle **Öffnen**.

## Linux

Unterstützt ist Ubuntu 22.04 oder neuer als `.deb`-Paket.

1. Installiere die Systempakete für die PDF-Erzeugung:

   ```bash
   sudo apt install libpango1.0-0 libcairo2 libgdk-pixbuf2.0-0
   ```

2. Installiere das Paket, zum Beispiel so:

   ```bash
   sudo apt install ./Zettel_<Version>_amd64.deb
   ```

Unter Windows brauchst du keine zusätzlichen Systempakete, nur unter Linux und macOS.

:::note
Unter Linux aktualisiert sich Zettel nicht von selbst. Für eine neue Version lädst du das neue `.deb` herunter und installierst es erneut. Mehr dazu unter [Updates](/Zettel/start/updates/).
:::

## Nach der Installation

1. Starte Zettel. Beim ersten Start öffnet sich der Willkommen-Assistent. Wie es weitergeht, steht unter [Erste Schritte](/Zettel/start/erste-schritte/).
2. Wo Zettel Datenbank, PDFs und Backups ablegt, steht unter [Speicherorte](/Zettel/daten/speicherorte/).
3. Die Kommandozeile `zettel-cli` wird mit der App installiert. Sie ist auf der Seite [Kommandozeile](/Zettel/daten/kommandozeile/) beschrieben.

## Zettel Server und Handy-App

Der Zettel Server steckt nicht im Installer der Desktop-App. Er läuft als Docker-Container auf einem Rechner, den du selbst betreibst. Wie du ihn installierst, steht unter [Zettel Server installieren](/Zettel/server/installieren/).

Die Handy-App für Android liegt jedem Release als APK bei (`Zettel_<Version>_android.apk`). Die iOS-App kommt über Apple. Mehr dazu unter [Handy-App](/Zettel/server/handy-app/).

## Siehe auch

- [Was ist Zettel?](/Zettel/start/einfuehrung/)
- [Erste Schritte](/Zettel/start/erste-schritte/)
- [Updates](/Zettel/start/updates/)
- [Fehlerbehebung](/Zettel/hilfe/fehlerbehebung/)
