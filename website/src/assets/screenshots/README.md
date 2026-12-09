# Screenshots

Dieser Ordner enthält die Bilder, die im Haupt-README und in der Doku-Website (`website/src/content/docs/`) verwendet werden. Die Doku-Seiten binden sie per relativem Pfad ein, z. B. `../../../assets/screenshots/invoices.png` aus `website/src/content/docs/verkauf/rechnungen.md`. Bitte beim Erzeugen folgende Konventionen einhalten — das hält README und Doku konsistent und vermeidet Layout-Sprünge.

## Konventionen

- **Format:** PNG mit transparentem oder hellem Hintergrund (passend zum Light-Theme); WebP zusätzlich willkommen
- **Auflösung:** 1440×900 (16:10) für Vollbild-Screens; doppelt für Retina-Displays nicht zwingend nötig
- **Theme:** Light-Theme als Default; ein paar Dark-Mode-Variante als `*-dark.png`
- **Daten:** ausschließlich anonymisierte / fingierte Daten (Musterfirma GmbH, Max Mustermann, etc.) — **niemals** echte Kundennamen, Steuernummern, USt-IDs oder Beträge
- **Dateinamen:** `kebab-case`, sprechend, z.B. `dashboard.png`, `invoice-edit.png`, `expense-drop-zone.png`
- **Größe:** vor dem Commit mit `pngquant` oder `oxipng` komprimieren (Ziel < 300 KB pro Bild)

## Motive

Das README bindet 3–6 starke Bilder ein. `manifest.json` nennt zu jedem Bildschirmfoto Route, Titel und Alternativtext. Vorhanden sind:

| Datei | Motiv |
|---|---|
| `dashboard.png` | Übersicht (`/`) mit „Zu erledigen“, Gewinn, Einnahmen und Ausgaben, offenen Forderungen |
| `invoices.png` | `/invoices` — Rechnungsliste mit Status, Reitern und Filtern |
| `invoice-editor.png` | Rechnung im Entwurf mit mehreren Positionen, direkt auf dem Blatt bearbeitet |
| `invoice-validated.png` | Rechnungsseite mit dem Beleg als Blatt; in der Seitenspalte Zahlung, PDF-Versionen und die bestandene KoSIT-Prüfung |
| `offers.png` | `/offers` — Angebote mit Status |
| `reminders.png` | Rechnungen → „Überfällig und Mahnungen“ (`/reminders`) |
| `recurring.png` | Rechnungen → „Serien“ (`/recurring`), wiederkehrende Rechnungen |
| `time-tracking.png` | `/time` — Zeiten mit Timer, Wochenliste und „Offene Zeiten abrechnen“ |
| `catalog.png` | `/catalog` — Katalog |
| `expenses.png` | `/expenses` — Ausgaben mit Lieferanten, Kategorie und Status |
| `expense-editor.png` | Offene Ausgabe mit hinterlegtem Beleg und Positionen |
| `recurring-expenses.png` | Ausgaben → „Wiederkehrende Ausgaben“ (`/recurring-expenses`) |
| `customers.png` | `/customers` — Kundenliste |
| `customer-detail.png` | Kundenseite mit Kennzahlen, Belegen und Kontakt |
| `vendors.png` | `/vendors` — Lieferanten |
| `reports.png` | `/reports` — Auswertungen, Überblick |
| `ustva.png` | Auswertungen → UStVA |
| `euer.png` | Auswertungen → Anlage EÜR mit den Zeilen des Vordrucks |
| `vat-return.png` | Auswertungen → USt-Erklärung (`/reports/vat-return`) |
| `zm.png` | Auswertungen → ZM, Zusammenfassende Meldung mit einer Meldezeile |
| `year-end.png` | Auswertungen → Jahresabschluss mit Prüfliste |
| `tax-reserve.png` | Auswertungen → Steuer-Rücklage |
| `datev-export.png` | Auswertungen → DATEV-Export (`/export`) |
| `validate.png` | Auswertungen → „E-Rechnung prüfen“ mit einem Prüfbericht |
| `transactions.png` | `/transactions` — Vorgänge (Geld ohne Rechnung) |
| `flat-rates.png` | Vorgänge → „Pauschalen“ (`/flat-rates`) |
| `assets.png` | `/assets` — Anlageverzeichnis |
| `bank-import.png` | `/bank-import` — Bank-Abgleich |
| `settings-company.png` | Einstellungen → Unternehmen, mit Unternavigation |
| `settings-tax.png` | Einstellungen → Steuern |
| `settings-documents.png` | Einstellungen → Belege und Nummern (`/settings/documents`) |
| `settings-einvoice.png` | Einstellungen → E-Rechnung und PDF |
| `settings-data.png` | Einstellungen → Daten und Backup mit Backup-Optionen und Integritätsprüfung (GoBD) |
| `settings-server.png` | Einstellungen → Zettel Server |
| `settings-updates.png` | Einstellungen → Updates |
| `command-palette.png` | Befehlspalette (`Strg+K`) über der Übersicht |
| `pdf-preview.png` | generiertes PDF in einem Viewer mit sichtbaren ZUGFeRD-XML-Attachments |
| `zettel-demo.gif` | Rundgang durch die App (Übersicht, Rechnungen, geprüfte Rechnung als Blatt, Ausgaben, UStVA), 960×600 |

Alle Bildschirmfotos zeigen das Light-Theme bei 1440×900 und stammen aus der Sandbox mit fingierten Daten.

## Beitragen

Wenn du gute Screenshots erzeugen kannst und mitmachen willst: PR mit den Bildern in diesem Ordner + Anpassung des `Screenshots`-Abschnitts im Root-`README.md`. Bitte vorher in den **Sandbox-Modus** wechseln (Einstellungen → Daten und Backup → Sandbox), Testdaten anlegen, dann Screenshots erstellen — so kann nichts versehentlich aus den Echtdaten leaken.
