<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./branding/buerofreund/banners/readme-banner-dark.png">
  <img src="./branding/buerofreund/banners/readme-banner-light.png" alt="Zettel – Papierkram, halb so wild. Mit deinem kleinen Bürofreund." width="1280">
</picture>

# Zettel

**Offline-first Rechnungen für deutsche Freelancer und Kleinunternehmer.**
ZUGFeRD- / Factur-X-konforme PDF/A-3 mit eingebettetem EN-16931-XML und XRechnung-Export — lokal, ohne Cloud, ohne Abo.

[![Release](https://img.shields.io/github/v/release/jonax1337/zettel?style=for-the-badge&logo=github&color=4f46e5)](https://github.com/jonax1337/zettel/releases)
[![Build](https://img.shields.io/github/actions/workflow/status/jonax1337/zettel/build.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white)](https://github.com/jonax1337/zettel/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/github/license/jonax1337/zettel?style=for-the-badge&color=4f46e5)](./LICENSE)
[![Stars](https://img.shields.io/github/stars/jonax1337/zettel?style=for-the-badge&logo=github&color=4f46e5)](https://github.com/jonax1337/zettel/stargazers)

[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white)](https://tauri.app)
[![Svelte](https://img.shields.io/badge/Svelte-5-FF3E00?style=for-the-badge&logo=svelte&logoColor=white)](https://svelte.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind](https://img.shields.io/badge/Tailwind-v4-38BDF8?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://python.org)
[![Java](https://img.shields.io/badge/Java-KoSIT--Validator-ED8B00?style=for-the-badge&logo=openjdk&logoColor=white)](https://github.com/itplr-kosit/validator)
[![XRechnung](https://img.shields.io/badge/XRechnung-3.0-4f46e5?style=for-the-badge)](https://xeinkauf.de/xrechnung/)
[![SQLite](https://img.shields.io/badge/SQLite-local-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://sqlite.org)

[Download](https://github.com/jonax1337/zettel/releases/latest) · [Diskutieren](https://github.com/jonax1337/zettel/discussions) · [Changelog](./CHANGELOG.md) · [Mitmachen](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [Design Kit](./branding/buerofreund/README.md)

</div>

<br />

## Screenshots

<!--
  Bilder leben unter `docs/screenshots/` — siehe `docs/screenshots/README.md` für Konventionen.
  Alle Aufnahmen stammen aus dem Sandbox-Modus mit fiktiven Daten (Musterstudio Webdesign).
-->

<p align="center">
  <img src="./docs/screenshots/zettel-demo.gif" alt="Rundgang durch Zettel: Übersicht, Rechnungen, eine geprüfte Rechnung als Blatt, Ausgaben und UStVA" width="960" />
</p>

<table>
  <tr>
    <td align="center"><a href="./docs/screenshots/dashboard.png"><img src="./docs/screenshots/dashboard.png" alt="Übersicht mit offenen Aufgaben, Gewinn, Einnahmen und Ausgaben und offenen Forderungen" /></a><br /><sub>Übersicht</sub></td>
    <td align="center"><a href="./docs/screenshots/invoices.png"><img src="./docs/screenshots/invoices.png" alt="Rechnungsliste mit Status und Filtern" /></a><br /><sub>Rechnungen</sub></td>
  </tr>
  <tr>
    <td align="center"><a href="./docs/screenshots/invoice-validated.png"><img src="./docs/screenshots/invoice-validated.png" alt="Rechnung als Blatt, daneben Zahlung, PDF-Versionen und die bestandene KoSIT-Prüfung (ZUGFeRD-konform)" /></a><br /><sub>KoSIT-geprüft</sub></td>
    <td align="center"><a href="./docs/screenshots/pdf-preview.png"><img src="./docs/screenshots/pdf-preview.png" alt="Erzeugtes PDF/A-3 mit Girocode, Factur-X-XML eingebettet" /></a><br /><sub>PDF/A-3 + ZUGFeRD</sub></td>
  </tr>
  <tr>
    <td align="center"><a href="./docs/screenshots/expenses.png"><img src="./docs/screenshots/expenses.png" alt="Ausgaben mit Lieferanten und Status" /></a><br /><sub>Ausgaben</sub></td>
    <td align="center"><a href="./docs/screenshots/ustva.png"><img src="./docs/screenshots/ustva.png" alt="UStVA-Vorbereitung mit Kennzahlen pro Monat oder Quartal" /></a><br /><sub>UStVA-Vorbereitung</sub></td>
  </tr>
</table>

## Warum Zettel?

Ich bin Solo-Selbstständig und hatte keine Lust auf weitere 20–30 € pro Monat für SaaS-Buchhaltung, nur um ein paar Rechnungen pro Quartal zu schreiben. Erst recht nicht, wenn meine Buchhaltungs-Daten dann irgendwo in einem AWS-Bucket eines deutschen GmbH-mit-niederländischer-Holding-Konstrukts liegen.

Zettel ist das, was dabei rausgekommen ist: ein kleines Desktop-Tool, das **lokal** läuft, die **deutsche E-Rechnungs-Norm EN 16931** korrekt umsetzt, den **Kleinunternehmer-Modus (§ 19 UStG)** als First-Class-Feature behandelt — und keine Telemetrie sendet, weil es keinen Dienst des Herstellers gibt, an den es senden könnte. Wer Belege und Zeiten vom Handy will, startet den Zettel Server auf eigener Hardware, und die Desktop-App kann sich mit ihm verbinden und auf seinen Daten arbeiten; ohne ihn bleibt alles auf dem Rechner.

|  | SaaS-Tools | Zettel |
|---|---|---|
| Hosting | Cloud (DSGVO-AVV nötig) | Dein Rechner |
| Kosten | 15–40 €/Monat | Einmalig 0 € |
| Daten-Eigentum | Vendor-Lockin | SQLite-File auf deiner Disk |
| ZUGFeRD-XML | Häufig nur ab Premium | Standard, alle Profile |
| Funktioniert offline | Selten | Immer |
| Internet weg → kein Backup? | Problem | Egal |

## Features

### Rechnungen, die EN 16931 wirklich erfüllen
- PDF/A-3 mit eingebettetem **Factur-X-XML** in den Profilen **BASIC**, **EN 16931** und **EXTENDED**
- **Kleinunternehmer-Modus** mit korrektem `CategoryCode E` und BR-CO-26-konformem `BT-29`-Fallback ohne USt-IdNr.
- **Reverse-Charge** intra-EU (CategoryCode K) und Drittland (CategoryCode G) inkl. Pflicht-Hinweistexte
- **Stornorechnungen** als first-class Credit-Notes mit korrektem CII-Schema
- **XRechnung 3.0 (CII)** als eigene `.xml` für öffentliche Auftraggeber, mit **Leitweg-ID** am Kunden (als Käuferreferenz in die Rechnung übernommen) und Pflichtangaben-Prüfung vor dem Export; auch per CLI (`invoice:xrechnung`)
- **E-Rechnung prüfen** (Auswertungen → „E-Rechnung prüfen“): eingebauter KoSIT-Validator — erzeugte und eingehende Rechnungen (PDF oder XML) direkt in der App gegen die offiziellen XRechnung-Scenarios prüfen, mit Fundstellen-genauem Report (gebundelte JRE, kein System-Java nötig)
- **Per E-Mail senden:** Rechnung, Angebot oder Mahnung wird samt PDF an dein Mail-Programm übergeben (Vorlagen unter Einstellungen → E-Mail-Vorlagen); versendet wird dort, Zettel selbst baut keine Verbindung auf
- **IBAN-Prüfung:** IBANs werden normalisiert, in Vierergruppen angezeigt und bei ungültiger Prüfsumme markiert
- Mehrere USt-Sätze pro Rechnung (0 %, 7 %, 19 %), Multi-Currency mit eingefrorenem EUR-Wert
- Drei PDF-Themes (classic / modern / minimal) per CSS-Variablen
- **PDF auf Deutsch oder Englisch** pro Rechnung wählbar (XML bleibt sprach-neutral nach Norm)
- **Leistungszeiträume** (BG-14 / BG-26) auf Header- und Positions-Ebene, lange Positions-Beschreibungen (BT-154)
- **Artikel-/Leistungs-Katalog** für wiederverwendbare Positionen (DE + EN-Beschreibungen)
- **Skonto** (Frühzahler-Rabatt) im XML als `#SKONTO#`-Zeile der Zahlungsbedingungen (BASIC, EN 16931, XRechnung), im Profil EXTENDED strukturiert als `ApplicableTradePaymentDiscountTerms`
- **EPC-QR-Code (Girocode)** automatisch auf EUR-Rechnungen mit IBAN — Empfänger scannt mit Banking-App
- **Angebote** als eigener Dokumententyp mit One-Click-Konvertierung zur Rechnung
- **Beleg als Blatt** (mehrseitige Dokumente als ein durchgehendes Blatt; Seitenumbrüche zeigt das PDF): Rechnungs- und Angebotsseiten zeigen das Dokument selbst, aus denselben Vorlagen wie das PDF gerendert; die Editoren für Rechnungen, Angebote und wiederkehrende Rechnungen schreiben direkt auf dem Blatt
- **PDF-Vorschau für Entwürfe:** Entwurfs-Rechnungen, Stornorechnungs- und Angebotsentwürfe lassen sich als PDF mit „ENTWURF“ auf jeder Seite ansehen, ohne dass etwas ausgestellt, nummeriert, versiegelt oder archiviert wird (kein XML, kein Zahlungs-QR-Code; die Datei liegt nur im Cache-Ordner der App)

### Buchhaltungs-Light
- **Ausgaben** (Eingangsrechnungen) aus ZUGFeRD-PDFs, reinen XML-E-Rechnungen (XRechnung/CII und UBL), PDFs mit Text sowie Fotos und Scans (Texterkennung des Betriebssystems unter Windows und macOS, kein Tesseract); Zahlungen je Ausgabe mit Teilzahlungen, Bank oder bar, und Skonto mit Vorsteuerkorrektur
- **Eingangsordner** `Eingang/` im Dokumente-Ordner: Belege, etwa vom Handy über einen synchronisierten Ordner, erscheinen in der Ausgabenliste als „zu erfassen“
- **Wiederkehrende Ausgaben** für Miete und Abos als Vorlagen, per Klick erzeugt oder aus dem passenden Kontoumsatz
- **Lieferanten-Verwaltung** mit USt-IdNr.-Matching beim Drop
- **Ausgabenkategorien** mit SKR03- und SKR04-Konto und Zeile der Anlage EÜR: mitgelieferte (Software, Hardware, Reise, Bewirtung, Geschenke, Kfz, …), eigene anlegen, umbenennen und archivieren; Bewirtung zählt zu 70 %, Geschenke über 50 € ohne Vorsteuer
- **Bank-Abgleich**: Kontoauszüge (CAMT.053, MT940) einlesen, jeden Umsatz einer Rechnung, Ausgabe oder einem Vorgang zuordnen (mit Vorschlägen, Sammelüberweisungen auf mehrere Belege) oder als „kein Betriebsvorgang“ markieren; offene Umsätze stehen in der Aufgabenliste; die Saldenprüfung meldet fehlende Auszüge
- **Vorgänge** für Geld ohne Rechnung: sonstige Einnahmen und Ausgaben, Privatentnahmen und -einlagen, Steuerzahlungen und -erstattungen, bar oder per Bank, mit Beleg (Kassenbon, Steuerbescheid); sie zählen in Anlage EÜR (auch Kz 141/186/122/123, Gewerbesteuer in Kz 168), UStVA, Steuer-Rücklage und DATEV-Export
- **Pauschalen** ohne Beleg: Homeoffice-Tagespauschale, Arbeitszimmer, Verpflegung, Fahrten mit dem Privatwagen, Entfernungspauschale und der Firmenwagen (1-%-Regel mit Umsatzsteuer und Kostendeckelung, 0,03 % für die Wege), mit den Sätzen und Höchstbeträgen des Jahres
- **Anlagen**: Anlageverzeichnis mit AfA (linear, degressiv, E-Auto, Gebäude, GWG, Sammelposten, § 7g), Abgängen und der Anlage AVEÜR; aus einer Ausgabe heraus anlegbar
- **Teilzahlungen** mit eigener Tabelle und automatischem `partial`-Status für teil-bezahlte Rechnungen
- **Bank-Import** für CAMT.053 (XML) und MT940 (Text) mit Auto-Match auf Rechnungsnummer / Betrag / Kunde
- **DATEV-Export** (Format 700, SKR03/SKR04) — Erlöse, Aufwände, Stornos und Vorgänge gegen Bank oder Kasse in einem Buchungsstapel
- **UStVA-Vorbereitung** (Kennzahlen 81/86/41/21/43/45/46/47/84/85/89/61/66/67 je Monat oder Quartal, mit Dauerfristverlängerung und Sondervorauszahlung in Kennzahl 39) mit Versand an ELSTER direkt aus Zettel oder als XML-Datei für den Import in Mein ELSTER, mit Abgabevermerk samt Übermittlungsprotokoll
- **Anlage EÜR** nach Zahlungsdatum, sortiert nach den Zeilen des amtlichen Vordrucks (Formular 2025/2026) von der Einkunftsart bis zum steuerpflichtigen Gewinn (Kz 219), für 2025 mit AVEÜR direkt an ELSTER gesendet, sonst zum Abtippen, mit Abgabevermerk; Export als CSV
- **Umsatzsteuererklärung** in der Ordnung des Vordrucks USt 2 A (2025/2026), direkt an ELSTER gesendet, mit Abschlusszahlung und Abgabevermerk
- **Zusammenfassende Meldung** je Quartal oder Monat aus den EU-Reverse-Charge-Rechnungen (USt-IdNr., Summe, Lieferung oder sonstige Leistung) zum Senden an ELSTER (weiter an das BZSt) oder zum Abtippen, mit Termin, Abgabevermerk und den Zeilen einer Berichtigung
- **Jahresabschluss**: Prüfliste vor der Anlage EÜR (offene Kontoumsätze, Salden der Kontoauszüge, Entwürfe, Ausgaben ohne Beleg, Voranmeldungen, ZM, Hinweise der EÜR, Abgaben) und Jahresarchiv als ZIP mit Anlage EÜR, Voranmeldungen, Umsatzsteuererklärung, ZM, Belegen, Übermittlungsprotokollen, einer vorausgefüllten Verfahrensdokumentation (Fassung vom Tag der Archiverstellung; die ergänzte und unterschriebene Fassung bewahrst du gesondert auf) und SHA-256-Prüfsummen; dazu der Export für die Betriebsprüfung (Datenüberlassung Z3: `index.xml` und CSV-Tabellen im Beschreibungsstandard der Finanzverwaltung)
- **Zeiterfassung** mit Projekten je Kunde, Timer oder Handeingabe und Abrechnung der Zeiten als Rechnungsentwurf; „Offene Zeiten abrechnen“ rechnet alle noch nicht abgerechneten Einträge der aktuellen Ansicht in einem Schritt ab
- **Mahnungen** als eigene Dokumentenklasse mit Nummernkreis `MA-…`, Eskalations-Strip pro Rechnung; Mahnungen und wiederkehrende Rechnungen sind Reiter im Bereich Rechnungen
- **Bulk-Aktionen** in Rechnungen-, Angebote- und Ausgaben-Listen

### Steuer-Rücklage
- § 32a EStG-Tarif für **VZ 2024, 2025 und 2026** hartcodiert aus amtlicher BMF-Bekanntmachung, 38 Testfälle
- Splittingtarif für Verheiratete, Soli mit Milderungszone, KiSt 8/9 %, GewSt mit § 35-Anrechnung
- Gewinn aus der Anlage EÜR bis heute (nach Zahlungsdatum), Umsatzsteuer aus den Voranmeldungen
- Pauschal-Modus (% × Einnahmen) als zusätzliche Sanity-Check-Anzeige
- YTD-Modus vs. Hochrechnung; Steuerzahlungen aus den Vorgängen werden gegengerechnet (ESt und GewSt als Vorauszahlung, gezahlte Umsatzsteuer mindert die offene)
- Nebenberuf: marginale ESt-Berechnung wenn `other_income_annual_cent` gesetzt ist

### Übersicht & Workflow
- **Übersicht** mit Aufgabenliste (überfällige Rechnungen, fällige und geänderte Umsatzsteuer-Voranmeldungen, Termine für Zusammenfassende Meldung, Steuervorauszahlungen, Anlage EÜR und Umsatzsteuererklärung mit den Feiertagen des Finanzamts-Landes, fällige wiederkehrende Rechnungen, ablaufende Angebote, Wiedervorlagen, nicht abgerechnete Zeiten, Entwürfe) und dem Gewinn des Zeitraums mit Vorjahresvergleich
- Zeitraum-Switcher (Jahr / Quartal / Monat / Custom) mit YoY-Kontext
- **Globale Suche** (`Cmd/Ctrl+K`) über alle Entities inkl. Item-Beschreibungen
- **Erwartete Eingänge** der nächsten 30 Tage, pro Woche dargestellt (offene Posten + überfällige + wiederkehrend)
- **Wiedervorlage**-Liste pro Kunde/Rechnung mit `follow_up_date`
- **Onboarding-Wizard** beim ersten Start, sortierbare Tabellen in allen Listen
- Interne Notizen (nicht auf der PDF)
- **Wiederkehrende Rechnungen** (monatlich / quartalsweise / jährlich) — explizit per Klick erzeugen, kein stilles Background-Cron

### Daten gehören dir
- **GoBD-Unterstützung:** unveränderliches **Änderungsprotokoll** (Datenbank-Trigger, alte und neue Werte), **Rechnungssiegel** als SHA-256-Hash-Kette und **Integritätsprüfung** unter Einstellungen → Daten und Backup; Rechnungen mit Nummer lassen sich nur per Stornorechnung korrigieren. Keine Zertifizierung und keine qualifizierte Signatur — Grenzen in [`COMPLIANCE.md`](./COMPLIANCE.md), **Verfahrensdokumentation** vorausgefüllt als Markdown erzeugt (Gliederung in [`docs/verfahrensdokumentation.md`](./docs/verfahrensdokumentation.md))
- **Backup** als verschlüsseltes ZIP (AES-256-GCM + Argon2id) oder unverschlüsselt
- **Auto-Backup** mit konfigurierbarem Intervall (rotierender Wochen-Snapshot)
- **Restore** komplett oder nur der Kunden; Rechnungen, Ausgaben, Bank, Meldungen und Einstellungen nur vollständig, weil sie steuerlich zusammenhängen
- **Sandbox-Modus** mit separater DB zum Ausprobieren (nur lokal)
- **Mandanten:** mehrere getrennte Datenbanken, wählbar unten links in der Sidebar (nur lokal)
- **Verbunden mit deinem Zettel Server:** Einstellungen → Zettel Server; Daten und Belege liegen dann auf deinem Server statt auf diesem Rechner (siehe [Zettel Server](#zettel-server))
- **Auto-Update** Ed25519-signiert via GitHub Releases, wahlweise im stabilen Kanal oder im **Beta-Kanal** (Release Candidates)
- **Gefahrenbereich** (Einstellungen → Gefahrenbereich) mit Auto-Backup vor jeder destruktiven Aktion

## Install

Vorgebaute Installer für Windows, macOS und Linux: [latest release](https://github.com/jonax1337/zettel/releases/latest).

| Plattform | Format | Hinweis |
|---|---|---|
| Windows 10/11 | `.exe` (NSIS), `.msi` | Beim ersten Start: SmartScreen → *Weitere Informationen → Trotzdem ausführen* |
| macOS (Apple Silicon) | `.dmg` | Nicht notarisiert — Rechtsklick → *Öffnen*. Intel-Build pausiert (CI-Capacity) |
| Linux (Ubuntu 22.04+) | `.deb` | System-Pango/Cairo nötig (siehe unten) |

**Linux / macOS Systempakete** (WeasyPrint lädt Pango und Cairo dynamisch):

```bash
# Ubuntu / Debian
sudo apt install libpango1.0-0 libcairo2 libgdk-pixbuf2.0-0

# macOS
brew install pango cairo gdk-pixbuf
```

Auto-Update ist ab v0.4.3 aktiv. Ältere Installationen einmal manuell auf die aktuelle Version ziehen. Die Prüfung läuft automatisch kurz nach dem Start; unter Einstellungen → Updates wählst du zwischen stabilem Kanal und Beta-Kanal (Release Candidates). Details: [`PRIVACY.md`](./PRIVACY.md).

### Zettel Server

Optional: Der Zettel Server hält Datenbank und Belege auf einem Rechner, den du selbst betreibst (NAS, Server zu Hause oder gemietet). Mit ihm spricht die Handy-App für Belege und Zeiterfassung, und die Desktop-App kann auf seinen Daten arbeiten. Er läuft als Docker-Container: Jedes Release hat das Image (`ghcr.io/jonax1337/zettel-server`) und eine Compose-Datei (`zettel-server-<version>-docker-compose.yml`), sonst nichts; Archive oder einen Server im Installer der Desktop-App gibt es nicht.

```
docker compose up -d
docker compose logs     # Link zur Einrichtung im Browser
```

Einrichtung und Verwaltung laufen im Browser: Der Link aus dem Protokoll führt durch die Einrichtung, deren erster Schritt das Passwort für die Verwaltung ist (Name und Adresse, Backup einspielen, Geräte koppeln); danach meldest du dich unter `https://<Server>:8420/admin` an und koppelst und verwaltest Geräte, legst Backups an und spielst sie ein. Einen Assistenten in der Desktop-App gibt es dafür nicht. Einrichten, Verwaltung, Heimnetz, VPN, Reverse Proxy, Container und Backup: [`docs/server-betrieb.md`](./docs/server-betrieb.md).

Die Handy-App für Android liegt jedem Release als APK bei (`Zettel_<version>_android.apk`), die für iOS kommt über Apple. Gekoppelt wird sie per QR-Code mit deinem Server; „Ohne Server ausprobieren“ zeigt sie mit Beispieldaten, ohne etwas zu senden. Die Desktop-App arbeitet in einer von zwei Betriebsarten. **Lokal** (Standard) hält sie Datenbank und Belege auf dem Rechner, wie bisher. **Verbunden** arbeitet sie auf den Daten deines Servers: unter Einstellungen → Zettel Server den Kopplungslink der Desktop-App (aus der Verwaltung des Servers im Browser oder `zettel-server pair --role desktop`) einfügen, die Betriebsart „Verbunden“ wählen und neu starten; dieselbe Seite wechselt zurück. Verbunden gibt es keine Mandanten und keine Sandbox, der Server sichert selbst, und die Kommandozeile `zettel-cli` arbeitet weiter nur mit der Datenbank dieses Rechners. Beide Bestände gleichen sich nicht ab; ein Datenbestand zieht per Backup um (Umzug in [`docs/server-betrieb.md`](./docs/server-betrieb.md)). Plan und Stand: [`docs/server-und-mobile.md`](./docs/server-und-mobile.md).

## Quickstart

Beim ersten Start führt der **Onboarding-Wizard** durch Firma, Steuer, Bank. Schließt du ihn einfach, erscheint er beim nächsten Start wieder, solange kein Firmenname gespeichert ist; „Nicht mehr anzeigen“ blendet ihn dauerhaft aus. Wer manuell loslegen will:

1. **Einstellungen → Unternehmen** öffnen, Firmendaten eintragen; die Steuernummer (bzw. USt-IdNr.) steht unter **Einstellungen → Steuern**
2. **Einstellungen → Steuern** ausfüllen (Rechtsform, Kirchensteuer), damit die Steuer-Rücklage berechnet werden kann; Vorauszahlungen erfasst du als Vorgang „Steuerzahlung“
3. **Kunde** anlegen (`/customers/new`)
4. **Neue Rechnung** → Kunde wählen → Positionen → speichern
5. **PDF erzeugen** → `<Dokumente>/Zettel/Rechnungen/RE-2026-0001.pdf` (`<Dokumente>` ist der Ordner „Dokumente“ deines Betriebssystems; Sandbox und eigene Mandanten haben eigene Unterordner, siehe [`PRIVACY.md`](./PRIVACY.md))

Für eingehende Rechnungen: **Ausgaben** öffnen, PDF in die Drop-Zone ziehen — ZUGFeRD-XML wird automatisch geparsed, Vendor via USt-IdNr. gematcht.

## Was Zettel nicht ist

Bewusst ausgeschlossen — diese Dinge sind im Scope anderer Tools besser aufgehoben:

- **Keine vollständige Buchhaltung** (kein doppelter Eintrag, kein Konten-Plan, kein Jahresabschluss)
- **Keine Online-Banking-Anbindung** — der Bank-Import liest CAMT.053-/MT940-Dateien lokal ein, keine Live-Verbindung zur Bank
- **Keine Cloud des Herstellers** — der Zettel Server läuft, wenn du ihn willst, bei dir (siehe [Zettel Server](#zettel-server)); die Desktop-App braucht ihn nicht
- **Kein SMTP** — Zettel übergibt die Rechnung samt PDF an dein Mail-Programm, versendet wird dort
- **Kein mitgeliefertes OCR** — Fotos und Scans liest die Texterkennung des Betriebssystems (Windows, macOS); unter Linux trägst du die Werte von Hand ein
- **Keine Telemetrie** — es gibt buchstäblich keinen Dienst des Herstellers, der was empfangen könnte

Umsatzsteuer-Voranmeldung, Umsatzsteuererklärung, Anlage EÜR mit AVEÜR und Zusammenfassende Meldung sendet Zettel direkt an ELSTER (die Anlage EÜR für 2025). Was bis 1.0 noch fehlt, steht in der [Roadmap bis 1.0](./docs/roadmap-1.0.md).

## Architektur

Vier Laufzeiten, sternförmig orchestriert über Rust — Frontend, Python und Java reden nie direkt miteinander:

```
┌─────────────────────────────────────────────────────────────┐
│  Frontend  Svelte 5 (runes) · Tailwind v4 · Bits UI         │
│            svelte-spa-router (hash)                         │
└──────────────────────────┬──────────────────────────────────┘
                           │ Tauri Commands (invoke, IPC)
┌──────────────────────────┴──────────────────────────────────┐
│  Rust       Tauri 2 · plugin-sql · Updater · ureq           │
│             AES-256-GCM Backup · Sandbox · Mandanten        │
│             ECB-Kurs · Mail-Übergabe                        │
└────┬─────────────────┬─────────────────────────┬────────────┘
     │ SQLite          │ spawn(stdio JSON)        │ spawn(CLI)
     ▼                 ▼                          ▼
┌──────────┐  ┌───────────────────┐  ┌───────────────────────┐
│ zettel.db│  │  Python Sidecar   │  │  Java (gebundelte JRE) │
│ (SQLite) │  │  WeasyPrint       │  │  KoSIT-Validator       │
└──────────┘  │  factur-x · lxml  │  │  XRechnung-Scenarios   │
              │  pypdf            │  └───────────────────────┘
              └───────────────────┘
```

- **Frontend** (`src/`) — Svelte 5 mit Runes, hash-Routing via `svelte-spa-router`, UI als shadcn-Style-Wrapper über Bits UI in `src/lib/ui/`. Ruft Rust über Tauri-`invoke()` auf
- **Persistenz** (`src/lib/db/`) — SQLite direkt via `@tauri-apps/plugin-sql`. Schema-Typen aus Drizzle (nur compile-time), Queries als raw parameterized SQL. Migrations werden compile-time via `include_str!` in den Rust-Layer eingebettet
- **Rust** (`src-tauri/src/`) — der zentrale Orchestrator: Tauri-Commands, Backup, Crypto, Sandbox und Mandanten, ECB-Wechselkurs, Mail-Übergabe (`mail.rs`), Updater (`updates.rs`), Sidecar-Bridge (`sidecar.rs`, die Logik in `core/src/sidecar.rs`, sie nutzt auch `zettel-host` für den Server) und Validator-Bridge (`validator.rs`, die Logik in `core/src/validator.rs`, ebenso)
- **Python-Sidecar** (`sidecar/`) — JSON-RPC über stdin/stdout. Rust spawnt pro Aufruf einen frischen Prozess. PDF-Rendering via WeasyPrint + Jinja2, ZUGFeRD-XML via `factur-x`, eingehende PDFs via `factur-x.extract` oder `pypdf`-Heuristik. PyInstaller-gebundelt im Release-Build
- **Java-Validator** (`tools/kosit-validator`, `tools/jre`) — der offizielle [KoSIT-Validator](https://github.com/itplr-kosit/validator) (`validator.jar`) prüft erzeugte und eingehende E-Rechnungen gegen die XRechnung-Scenarios. Rust extrahiert dazu erst die XML über den Sidecar und startet dann Java als CLI-Subprozess (`java -jar validator.jar …`). Eine per `jlink` minimierte JRE (~35 MB) wird mitgebundelt — **kein System-Java nötig**. Nur im Release-Build aktiv (bzw. in dev mit lokalem `tools/jre` + `tools/kosit-validator`)

Implementierungs-Details und Konventionen: [`CLAUDE.md`](./CLAUDE.md). DATEV-Mapping: [`docs/datev-export.md`](./docs/datev-export.md).

## Build from source

```bash
git clone https://github.com/jonax1337/zettel
cd zettel
pnpm install

# Sidecar-Venv für dev
cd sidecar
python -m venv .venv
# Windows:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
source .venv/bin/activate
pip install -r requirements.txt
cd ..

pnpm tauri:dev
```

**Release-Build** (mit gebundeltem Sidecar, KoSIT-Validator und JRE):

```bash
tools/download-validator.sh   # KoSIT validator.jar + XRechnung-Scenarios
tools/build-jre.sh            # per jlink minimierte JRE nach tools/jre/
pnpm tauri:build              # baut vorher Sidecar und CLI neu (scripts/build-bundled-python.mjs)
```

Vollständige Plattform-Voraussetzungen (GTK3-Runtime auf Windows, Tauri-System-Deps, Python 3.12) und Konventionen: [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## Roadmap

Ziel für 1.0: Zettel schließt die Steuer ab, vom Beleg bis zur abgegebenen Meldung. Was dafür fehlt und in welcher Reihenfolge es kommt, steht in [`docs/roadmap-1.0.md`](./docs/roadmap-1.0.md). Einzelne Vorhaben: [Issues](https://github.com/jonax1337/zettel/issues) und [Discussions](https://github.com/jonax1337/zettel/discussions). Größere Themen daraus:

- Englische UI (PDF auf Englisch existiert seit v0.16, die App-UI ist noch nur Deutsch)

Was bereits drin ist: [`CHANGELOG.md`](./CHANGELOG.md).

## Mitmachen

Issues, Patches und Vorschläge sind willkommen. Setup, Konventionen und PR-Workflow in [`CONTRIBUTING.md`](./CONTRIBUTING.md). Code of Conduct in [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).

Gute Einstiegspunkte: Issues mit Label [`good first issue`](https://github.com/jonax1337/zettel/issues?q=is%3Aopen+label%3A%22good+first+issue%22) und [`help wanted`](https://github.com/jonax1337/zettel/issues?q=is%3Aopen+label%3A%22help+wanted%22).

## Sicherheit, Datenschutz, Compliance

- **Schwachstelle melden:** [`SECURITY.md`](./SECURITY.md) — bitte keine öffentlichen Issues für Security-Bugs
- **Was wird gespeichert, was geht raus:** [`PRIVACY.md`](./PRIVACY.md) — keine Telemetrie, alle Daten lokal
- **GoBD, § 14 UStG, Aufbewahrung, Verfahrensdokumentation:** [`COMPLIANCE.md`](./COMPLIANCE.md)

## Disclaimer

Zettel ist keine Rechts- oder Steuerberatung. Die erzeugten Rechnungen sind nach bestem Wissen EN-16931-konform, aber **ohne Garantie**. Die ersten Rechnungen vor dem Versand vom Steuerberater prüfen lassen. Die Steuer-Rücklage-Berechnung ist eine Vorhersage, kein Steuerbescheid — individuelle Sonderausgaben und außergewöhnliche Belastungen werden nicht berücksichtigt. UStVA, Umsatzsteuererklärung und Anlage EÜR bereiten Werte für ELSTER vor und gehen auf Wunsch direkt dorthin (ohne Finanzanlagen, Investitionsabzugsbeträge und Sonderfälle) und ersetzen weder die Steuererklärung noch den Steuerberater. Details zu den Grenzen (insbesondere GoBD, Änderungsprotokoll, E-Rechnungspflicht, Aufbewahrungsfristen): [`COMPLIANCE.md`](./COMPLIANCE.md).

## Lizenz

[MIT](./LICENSE) — © Jonas Laux & Contributors

Lizenzen der verwendeten Open-Source-Komponenten: [`THIRD_PARTY_LICENSES.md`](./THIRD_PARTY_LICENSES.md).

## Acknowledgments

Dieses Projekt würde ohne diese tollen Open-Source-Tools nicht existieren: [Tauri](https://tauri.app), [Svelte](https://svelte.dev), [WeasyPrint](https://weasyprint.org), [factur-x](https://github.com/akretion/factur-x), [Bits UI](https://www.bits-ui.com) und die Schriften [Nunito](https://github.com/googlefonts/nunito). Die Icons kommen von [Phosphor Icons](https://phosphoricons.com). Validierung über [erechnungs-validator.de](https://erechnungs-validator.de) und den [KoSIT-Validator](https://github.com/itplr-kosit/validator).
