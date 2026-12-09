<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./branding/buerofreund/banners/readme-banner-dark.png">
  <img src="./branding/buerofreund/banners/readme-banner-light.png" alt="Zettel – Papierkram, halb so wild. Mit deinem kleinen Bürofreund." width="1280">
</picture>

# Zettel

**Offline-first Rechnungen und Steuer-Vorbereitung für deutsche Freelancer und Kleinunternehmer.**
ZUGFeRD- / Factur-X-konforme PDF/A-3 mit eingebettetem EN-16931-XML und XRechnung-Export — lokal, ohne Cloud, ohne Abo.

[![Release](https://img.shields.io/github/v/release/jonax1337/zettel?style=for-the-badge&logo=github&color=4f46e5)](https://github.com/jonax1337/zettel/releases)
[![Build](https://img.shields.io/github/actions/workflow/status/jonax1337/zettel/build.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white)](https://github.com/jonax1337/zettel/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/github/license/jonax1337/zettel?style=for-the-badge&color=4f46e5)](./LICENSE)

**[Dokumentation](https://jonax1337.github.io/Zettel/)** · [Download](https://github.com/jonax1337/zettel/releases/latest) · [Changelog](./CHANGELOG.md) · [Mitmachen](./CONTRIBUTING.md) · [Diskutieren](https://github.com/jonax1337/zettel/discussions) · [Security](./SECURITY.md) · [Design Kit](./branding/buerofreund/README.md)

</div>

## Screenshots

Alle Aufnahmen stammen aus dem Sandbox-Modus mit fiktiven Daten.

<p align="center">
  <img src="./website/src/assets/screenshots/zettel-demo.gif" alt="Rundgang durch Zettel: Übersicht, Rechnungen, eine geprüfte Rechnung als Blatt, Ausgaben und UStVA" width="960" />
</p>

<table>
  <tr>
    <td align="center"><a href="./website/src/assets/screenshots/dashboard.png"><img src="./website/src/assets/screenshots/dashboard.png" alt="Übersicht mit offenen Aufgaben, Gewinn, Einnahmen und Ausgaben und offenen Forderungen" /></a><br /><sub>Übersicht</sub></td>
    <td align="center"><a href="./website/src/assets/screenshots/invoices.png"><img src="./website/src/assets/screenshots/invoices.png" alt="Rechnungsliste mit Status und Filtern" /></a><br /><sub>Rechnungen</sub></td>
  </tr>
  <tr>
    <td align="center"><a href="./website/src/assets/screenshots/invoice-validated.png"><img src="./website/src/assets/screenshots/invoice-validated.png" alt="Rechnung als Blatt, daneben Zahlung, PDF-Versionen und die bestandene KoSIT-Prüfung (ZUGFeRD-konform)" /></a><br /><sub>KoSIT-geprüft</sub></td>
    <td align="center"><a href="./website/src/assets/screenshots/pdf-preview.png"><img src="./website/src/assets/screenshots/pdf-preview.png" alt="Erzeugtes PDF/A-3 mit Girocode, Factur-X-XML eingebettet" /></a><br /><sub>PDF/A-3 + ZUGFeRD</sub></td>
  </tr>
  <tr>
    <td align="center"><a href="./website/src/assets/screenshots/expenses.png"><img src="./website/src/assets/screenshots/expenses.png" alt="Ausgaben mit Lieferanten und Status" /></a><br /><sub>Ausgaben</sub></td>
    <td align="center"><a href="./website/src/assets/screenshots/ustva.png"><img src="./website/src/assets/screenshots/ustva.png" alt="UStVA-Vorbereitung mit Kennzahlen pro Monat oder Quartal" /></a><br /><sub>UStVA-Vorbereitung</sub></td>
  </tr>
</table>

## Warum Zettel?

Ich bin Solo-Selbstständig und hatte keine Lust auf weitere 20–30 € pro Monat für SaaS-Buchhaltung, nur um ein paar Rechnungen pro Quartal zu schreiben. Zettel ist ein kleines Desktop-Tool, das **lokal** läuft, die **E-Rechnungs-Norm EN 16931** umsetzt, den **Kleinunternehmer-Modus (§ 19 UStG)** als First-Class-Feature behandelt und keine Telemetrie sendet, weil es keinen Dienst des Herstellers gibt, an den es senden könnte. Mehr: [Was ist Zettel?](https://jonax1337.github.io/Zettel/start/einfuehrung/)

|  | SaaS-Tools | Zettel |
|---|---|---|
| Hosting | Cloud (DSGVO-AVV nötig) | Dein Rechner |
| Kosten | 15–40 €/Monat | Einmalig 0 € |
| Daten-Eigentum | Vendor-Lockin | SQLite-File auf deiner Disk |
| ZUGFeRD-XML | Häufig nur ab Premium | Standard, alle Profile |
| Funktioniert offline | Selten | Immer |
| Internet fällt aus | Zugriff auf Daten weg | Zettel arbeitet weiter, Backups liegen bei dir |

## Funktionen

Jede Funktion ist in der [Dokumentation](https://jonax1337.github.io/Zettel/) Schritt für Schritt erklärt.

- **Verkauf:** [Rechnungen](https://jonax1337.github.io/Zettel/verkauf/rechnungen/) als ZUGFeRD / Factur-X und [XRechnung](https://jonax1337.github.io/Zettel/verkauf/e-rechnung/), [Angebote](https://jonax1337.github.io/Zettel/verkauf/angebote/), [Mahnungen](https://jonax1337.github.io/Zettel/verkauf/mahnungen/), [wiederkehrende Rechnungen](https://jonax1337.github.io/Zettel/verkauf/wiederkehrende-rechnungen/), [Zeiterfassung](https://jonax1337.github.io/Zettel/verkauf/zeiten/), [Katalog](https://jonax1337.github.io/Zettel/verkauf/katalog/)
- **Einkauf und Kontakte:** [Ausgaben](https://jonax1337.github.io/Zettel/einkauf/ausgaben/) aus PDF, E-Rechnung oder Foto, [Kunden und Lieferanten](https://jonax1337.github.io/Zettel/kontakte/kunden-und-lieferanten/)
- **Finanzen:** [Bank-Abgleich](https://jonax1337.github.io/Zettel/finanzen/bank-abgleich/), [Vorgänge](https://jonax1337.github.io/Zettel/finanzen/vorgaenge/), [Pauschalen](https://jonax1337.github.io/Zettel/finanzen/pauschalen/), [Anlagen](https://jonax1337.github.io/Zettel/finanzen/anlagen/) mit Abschreibung
- **Steuer:** [UStVA](https://jonax1337.github.io/Zettel/steuer/ustva/), [Anlage EÜR](https://jonax1337.github.io/Zettel/steuer/euer/), [Umsatzsteuererklärung](https://jonax1337.github.io/Zettel/steuer/umsatzsteuererklaerung/) und [Zusammenfassende Meldung](https://jonax1337.github.io/Zettel/steuer/zusammenfassende-meldung/) mit Versand an [ELSTER](https://jonax1337.github.io/Zettel/steuer/elster/), [Jahresabschluss](https://jonax1337.github.io/Zettel/steuer/jahresabschluss/), [Steuer-Rücklage](https://jonax1337.github.io/Zettel/steuer/steuer-ruecklage/)
- **Export und Prüfung:** [DATEV-Export](https://jonax1337.github.io/Zettel/export/datev/), [Betriebsprüfung](https://jonax1337.github.io/Zettel/export/betriebspruefung/), [E-Rechnung prüfen](https://jonax1337.github.io/Zettel/export/e-rechnung-pruefen/) mit dem KoSIT-Validator
- **Deine Daten:** [Backup](https://jonax1337.github.io/Zettel/daten/backup/) mit Verschlüsselung, [Sandbox und Mandanten](https://jonax1337.github.io/Zettel/daten/mandanten-und-sandbox/), [GoBD-Unterstützung](https://jonax1337.github.io/Zettel/recht/gobd/), [Kommandozeile](https://jonax1337.github.io/Zettel/daten/kommandozeile/)
- **Server und Handy:** Optional hält der [Zettel Server](https://jonax1337.github.io/Zettel/server/ueberblick/) Daten und Belege auf eigener Hardware, die [Handy-App](https://jonax1337.github.io/Zettel/server/handy-app/) erfasst Belege und Zeiten

## Installation

Installer für Windows, macOS und Linux liegen im [aktuellen Release](https://github.com/jonax1337/zettel/releases/latest). Hinweise zu SmartScreen, macOS und den Linux-Systempaketen stehen in der [Installationsanleitung](https://jonax1337.github.io/Zettel/start/installation/). Danach geht es mit den [ersten Schritten](https://jonax1337.github.io/Zettel/start/erste-schritte/) weiter. Den Zettel Server installierst du [als Docker-Container](https://jonax1337.github.io/Zettel/server/installieren/).

## Was Zettel nicht ist

Bewusst ausgeschlossen — diese Dinge sind im Scope anderer Tools besser aufgehoben:

- **Keine vollständige Buchhaltung** (kein doppelter Eintrag, kein Konten-Plan, kein Jahresabschluss im Sinn der Buchführung)
- **Keine Online-Banking-Anbindung** — der Bank-Import liest CAMT.053-/MT940-Dateien lokal ein
- **Keine Cloud des Herstellers** — der Zettel Server läuft, wenn du ihn willst, bei dir; die Desktop-App braucht ihn nicht
- **Kein SMTP** — Zettel übergibt die Rechnung samt PDF an dein Mail-Programm
- **Kein mitgeliefertes OCR** — Fotos und Scans liest die Texterkennung des Betriebssystems (Windows, macOS)
- **Keine Telemetrie**

Die Abgabe an ELSTER ist kein Non-Goal mehr; den Weg bis 1.0 zeigt die [Roadmap](./docs/roadmap-1.0.md).

## Mitmachen

Issues, Patches und Vorschläge sind willkommen. Setup, Architektur, Build aus dem Quellcode und PR-Workflow stehen in [`CONTRIBUTING.md`](./CONTRIBUTING.md), der Verhaltenskodex in [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md). Gute Einstiegspunkte: [`good first issue`](https://github.com/jonax1337/zettel/issues?q=is%3Aopen+label%3A%22good+first+issue%22) und [`help wanted`](https://github.com/jonax1337/zettel/issues?q=is%3Aopen+label%3A%22help+wanted%22).

## Sicherheit, Datenschutz, Compliance

- **Schwachstelle melden:** [`SECURITY.md`](./SECURITY.md) — bitte keine öffentlichen Issues für Security-Bugs; die Sicherheitsarchitektur steht in der [Dokumentation](https://jonax1337.github.io/Zettel/recht/sicherheit/)
- **Was wird gespeichert, was geht raus:** [Datenschutz](https://jonax1337.github.io/Zettel/recht/datenschutz/) — keine Telemetrie, alle Daten lokal
- **GoBD, § 14 UStG, Aufbewahrung, Verfahrensdokumentation:** [Compliance](https://jonax1337.github.io/Zettel/recht/compliance/)

## Disclaimer

Zettel ist keine Rechts- oder Steuerberatung. Die erzeugten Rechnungen sind nach bestem Wissen EN-16931-konform, aber **ohne Garantie**. Die ersten Rechnungen vor dem Versand vom Steuerberater prüfen lassen. Die Steuer-Rücklage-Berechnung ist eine Vorhersage, kein Steuerbescheid — individuelle Sonderausgaben und außergewöhnliche Belastungen werden nicht berücksichtigt. UStVA, Umsatzsteuererklärung und Anlage EÜR bereiten Werte für ELSTER vor und gehen auf Wunsch direkt dorthin (ohne Finanzanlagen, Investitionsabzugsbeträge und Sonderfälle) und ersetzen weder die Steuererklärung noch den Steuerberater. Details zu den Grenzen (insbesondere GoBD, Änderungsprotokoll, E-Rechnungspflicht, Aufbewahrungsfristen): [Compliance](https://jonax1337.github.io/Zettel/recht/compliance/).

## Lizenz

[MIT](./LICENSE) — © Jonas Laux & Contributors. Lizenzen der verwendeten Open-Source-Komponenten: [`THIRD_PARTY_LICENSES.md`](./THIRD_PARTY_LICENSES.md).

## Acknowledgments

Dieses Projekt würde ohne diese tollen Open-Source-Tools nicht existieren: [Tauri](https://tauri.app), [Svelte](https://svelte.dev), [WeasyPrint](https://weasyprint.org), [factur-x](https://github.com/akretion/factur-x), [Bits UI](https://www.bits-ui.com) und die Schriften [Nunito](https://github.com/googlefonts/nunito). Die Icons kommen von [Phosphor Icons](https://phosphoricons.com). Validierung über [erechnungs-validator.de](https://erechnungs-validator.de) und den [KoSIT-Validator](https://github.com/itplr-kosit/validator).
