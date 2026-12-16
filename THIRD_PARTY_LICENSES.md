# Third-Party Licenses

Zettel selbst steht unter der [MIT-Lizenz](./LICENSE). Diese Datei führt die direkten Abhängigkeiten und ihre Lizenzen auf. Eine vollständige, transitive Liste (inkl. Sub-Dependencies) kann jederzeit mit `pnpm licenses list`, `cargo about` bzw. `pip-licenses` erzeugt werden.

Die Versionen sind die aufgelösten Versionen aus `pnpm-lock.yaml`, `Cargo.lock` bzw. `sidecar/requirements.txt`; die Lizenzangaben stammen aus den Paket-Metadaten (`package.json` der installierten npm-Pakete, `cargo metadata`, Python-Paket-Metadaten samt Lizenzdatei). Wo das nicht geprüft werden konnte, steht es dabei. Stand: v0.25-Entwicklungszweig.

Sollte eine Lizenz hier fehlerhaft oder veraltet sein: bitte ein Issue öffnen oder direkt eine PR — wir korrigieren das umgehend.

## Frontend (npm / pnpm)

### Laufzeit (im App-Bundle)

| Paket | Version | Lizenz | Verwendung |
|---|---|---|---|
| `bits-ui` | 2.21.0 | MIT | Headless-UI-Primitives |
| `svelte-spa-router` | 5.1.1 | MIT | Hash-Routing |
| `@internationalized/date` | 3.12.4 | Apache-2.0 | Datums-Logik |
| `clsx` | 2.1.1 | MIT | Class-Concat |
| `tailwind-merge` | 3.7.0 | MIT | Tailwind-Class-Merge |
| `tailwind-variants` | 4.0.2 | MIT | Variant-API |
| `drizzle-orm` | 0.45.4 | Apache-2.0 | Schema-Typen (nur compile-time) |
| `@tauri-apps/api` | 2.12.4 | Apache-2.0 OR MIT | Tauri-Bridge |
| `@tauri-apps/plugin-dialog` | 2.8.4 | MIT OR Apache-2.0 | Datei-Dialoge |
| `@tauri-apps/plugin-opener` | 2.7.3 | MIT OR Apache-2.0 | Dateien, Ordner und Links öffnen |
| `@tauri-apps/plugin-process` | 2.4.0 | MIT OR Apache-2.0 | Neustart |
| `@tauri-apps/plugin-sql` | 2.6.0 | MIT OR Apache-2.0 | SQLite-Zugriff |
| `@tauri-apps/plugin-updater` | 2.14.1 | MIT OR Apache-2.0 | Auto-Update |

`svelte` (MIT) steht als `devDependency` unten bei den Build-Tools; sein Laufzeitcode steckt ebenfalls im Bundle.

### Zettel Server (`server/`, im Server-Bündel)

| Paket | Version | Lizenz | Verwendung |
|---|---|---|---|
| `uqr` | 0.1.3 | MIT | QR-Code zum Koppeln (Terminal und Weboberfläche) |

Die Weboberfläche des Servers (`server/web/`: Einrichtung und Verwaltung im Browser) bettet ihren gebauten Code in die Server-Datei ein. Sie nutzt dieselben Bausteine wie die Desktop-App (`src/lib/ui`, `src/app.css`); in ihrem Bundle stecken deshalb `svelte`, `bits-ui`, `clsx`, `tailwind-merge`, `tailwind-variants` und deren Laufzeit-Abhängigkeiten, nicht aber Tauri-Pakete. Aus den Importen der beiden Einstiege (`setup`, `admin`) und den `package.json`- und Lizenzdateien in `node_modules` ergibt sich (installierte Versionen, ohne Build geprüft):

| Paket | Version | Lizenz |
|---|---|---|
| `svelte` | 5.59.2 | MIT |
| `bits-ui` | 2.22.0 | MIT |
| `svelte-spa-router` (mit `regexparam` 2.0.2) | 5.1.1 | MIT |
| `clsx` | 2.1.1 | MIT |
| `tailwind-merge` | 3.7.1 | MIT |
| `tailwind-variants` | 4.0.2 | MIT |
| `@floating-ui/core`, `@floating-ui/dom` | 1.8.0 | MIT |
| `@floating-ui/utils` | 0.2.12 | MIT |
| `esm-env` | 1.2.2 | MIT |
| `runed` | 0.35.1 | MIT |
| `dequal` | 2.0.3 | MIT |
| `lz-string` | 1.5.0 | MIT |
| `tabbable` | 6.5.2 | MIT |
| `style-to-object` / `inline-style-parser` | 1.0.14 / 0.2.7 | MIT |
| `svelte-toolbelt` | 0.10.7 | MIT (Lizenzdatei; `package.json` nennt keine Lizenz) |
| `@internationalized/date` | 3.12.4 | Apache-2.0 |
| `@swc/helpers` | 0.5.24 | Apache-2.0 |

Die Versionen weichen teils von den Tabellen oben ab, weil hier die installierten gelten. Nicht geprüft: der gebaute Server-Bundle selbst.

### Build und Entwicklung

| Paket | Version | Lizenz | Verwendung |
|---|---|---|---|
| `svelte` | 5.57.3 | MIT | UI-Framework (Compiler + Laufzeit) |
| `@sveltejs/vite-plugin-svelte` | 7.3.1 | MIT | Build-Plugin |
| `vite` | 8.3.8 | MIT | Dev-Server / Bundler |
| `tailwindcss` | 4.3.5 | MIT | Styling |
| `@tailwindcss/vite` | 4.3.5 | MIT | Tailwind-Integration |
| `typescript` (als `@typescript/native`) | 7.0.2 | Apache-2.0 | Type-Check (`svelte-check --tsgo`) |
| `typescript` | 6.0.3 | Apache-2.0 | Von `svelte-check` neben TypeScript 7 benötigt |
| `svelte-check` | 4.7.8 | MIT | Type-Check |
| `vitest` | 5.1.0 | MIT | Unit-Tests |
| `@phosphor-icons/core` | 2.1.1 | MIT | Icon-Formen, die `scripts/gen-brand-icons.mjs` nach `src/lib/brand-icons/nodes.ts` übernimmt (siehe Icons) |
| `@tauri-apps/cli` | 2.12.4 | Apache-2.0 OR MIT | Build-Tool |

## Rust (`src-tauri/Cargo.toml`)

| Crate | Version | Lizenz | Verwendung |
|---|---|---|---|
| `tauri` | 2.12.5 | Apache-2.0 OR MIT | Application-Framework |
| `tauri-build` (build) | 2.7.4 | Apache-2.0 OR MIT | Build-Skript |
| `tauri-plugin-sql` | 2.6.0 | Apache-2.0 OR MIT | SQL-Plugin (Migrationen, DB-Zugriff aus dem Frontend) |
| `tauri-plugin-dialog` | 2.8.4 | Apache-2.0 OR MIT | Datei-Dialoge |
| `tauri-plugin-opener` | 2.7.3 | Apache-2.0 OR MIT | Dateien, Ordner und Links öffnen |
| `tauri-plugin-process` | 2.4.0 | Apache-2.0 OR MIT | Neustart |
| `tauri-plugin-updater` | 2.14.1 | Apache-2.0 OR MIT | Auto-Update |
| `tauri-plugin-window-state` | 2.5.0 | Apache-2.0 OR MIT | Fenstergröße und -position merken |
| `serde` / `serde_json` | 1.0.229 / 1.0.154 | MIT OR Apache-2.0 | JSON-Serialisierung (Sidecar-IPC, Konfiguration) |
| `ureq` | 3.5.2 | MIT OR Apache-2.0 | Synchroner HTTP-Client (ECB-Wechselkurs) |
| `rusqlite` | 0.32.1 | MIT | SQLite-Bindung (Backup, Restore; Feature `bundled`) |
| `aes-gcm` | 0.11.1 | Apache-2.0 OR MIT | Backup-Verschlüsselung |
| `argon2` | 0.6.0 | MIT OR Apache-2.0 | Key-Derivation für Backups |
| `rand` | 0.10.3 | MIT OR Apache-2.0 | Zufall (u. a. Salt, Nonce) |
| `zeroize` | 1.9.1 | Apache-2.0 OR MIT | Schlüsselmaterial aus dem Speicher löschen |
| `zip` | 9.5.1 | MIT | Backup-Archiv |
| `walkdir` | 2.5.0 | Unlicense/MIT | Verzeichnisse durchlaufen (Backup) |
| `dirs` | 7.0.0 | MIT OR Apache-2.0 | Dokumente-Ordner ermitteln |
| [`notar`](https://github.com/jjjsood/notar) | 0.1.0 (Git-Tag `v0.1.0`) | MPL-2.0 (Quelltext unter dem Link, unverändert) | Prüfung von E-Rechnungen, mit eingebetteten Prüfregeln (siehe unten) |
| `rcgen` | 0.14.11 | MIT OR Apache-2.0 | Selbst signiertes TLS-Zertifikat des Zettel Servers (`zettel-host tls-cert`, Backend `ring`) |

Vollständige Auflistung inkl. transitiver Crates: `cargo tree --manifest-path src-tauri/Cargo.toml` bzw. `cargo about generate`.

**In `notar` eingebettete Prüfregeln:** die Stylesheets der XRechnung-Prüfkonfiguration 2026-08-31 (Apache-2.0) mit dem Schematron der EN 16931, Release 1.3.16 (EUPL-1.2, Text in `tools/licenses/EUPL-1.2.txt`), die Stylesheets, Codelisten und Schemas von Factur-X 1.09.2 / ZUGFeRD 2.5.2 (FeRD, Apache-2.0) sowie die XML-Schemas von UBL 2.1 (OASIS Notices; darin ein W3C-Schema unter der W3C-Lizenz und zwei ETSI-Schemas, für die keine Lizenz angegeben ist) und UN/CEFACT CII D16B (Hinweis im Dateikopf). Dazu kommen Zeichentabellen von Unicode (Unicode-3.0, `crates/notar-xpath/LICENSE-UNICODE`). Herkunft, Prüfsummen und Lizenztexte je Datei stehen in `crates/notar-rules/packs/*/NOTICE` und `LICENSES/` des Notar-Repositorys. Wiedergabe der EN 16931 mit Erlaubnis von CEN und DIN als Inhaber des Copyrights.

## Python-Sidecar (`sidecar/requirements.txt`)

| Paket | Version | Lizenz | Verwendung |
|---|---|---|---|
| `weasyprint` | 70.0 | BSD-3-Clause | HTML → PDF/A-3-Rendering |
| `Jinja2` | 3.1.6 | BSD-3-Clause | Template-Engine |
| `factur-x` | 7.9 | BSD-3-Clause | ZUGFeRD/Factur-X-XML-Embedding und -Extraction |
| `lxml` | 6.1.3 | BSD-3-Clause (libxml2/libxslt: MIT) | XML-Verarbeitung |
| `pypdf` | 7.1.0 | BSD-3-Clause | Text-Extraktion aus Eingangsrechnungen |
| `segno` | 1.6.6 | BSD-3-Clause | EPC-QR-Code (Girocode) |
| `mt-940` | 5.1.3 | BSD-3-Clause | MT940-Kontoauszüge einlesen |
| `tzdata` | 2026.6 | Apache-2.0 | Zeitzonen-Daten (Europe/Berlin) |
| `pyinstaller` (nur Build, CI-Pin) | 6.22.3 | GPL-2.0-or-later mit Bootloader-Exception ([Details](https://pyinstaller.org/en/stable/license.html)) | Sidecar-Bundling |

Die Lizenzen von WeasyPrint, Jinja2, factur-x und segno wurden anhand der mitgelieferten Lizenzdatei (BSD-3-Clause-Text) geprüft, die übrigen anhand der Paket-Metadaten. Die Angabe „libxml2/libxslt: MIT" für `lxml` wurde nicht erneut geprüft.

**Hinweis zu PyInstaller:** Der mit PyInstaller erzeugte Binary fällt **nicht** unter die GPL, weil die Bootloader-Ausnahme das ausdrücklich erlaubt. Die generierte ausführbare Datei kann unter beliebiger Lizenz weitergegeben werden.

## Native Runtime-Abhängigkeiten

Diese Libraries werden zur **Laufzeit** dynamisch geladen, sind nicht statisch gebundelt:

| Library | Lizenz | Bezugsweg |
|---|---|---|
| **GTK 3** (Pango, Cairo, GDK-Pixbuf, GLib) | LGPL-2.1+ | Windows: GTK-for-Windows-Runtime-Installer; macOS: `brew install pango cairo gdk-pixbuf`; Linux: `apt install libpango1.0-0 libcairo2 libgdk-pixbuf2.0-0` |
| **System-WebView** | OS-spezifisch | WebView2 (Windows), WKWebView (macOS), WebKitGTK (Linux) |

*(Lizenzangabe zu GTK aus der bisherigen Fassung übernommen, nicht neu geprüft.)*

WeasyPrint nutzt diese Libraries über die Python-Bindings `cffi` / `pycairo` / `pangocairo`. Die GTK-Lizenz (LGPL) bleibt unverletzt, weil die Bibliotheken **dynamisch** gelinkt werden — Nutzer können sie ohne unsere Mitwirkung gegen kompatible Versionen austauschen.

**Windows-Build:** Der Sidecar-Build-Prozess (`sidecar/build.py`) kopiert die `.dll`s aus dem GTK3-Runtime-Verzeichnis neben die PyInstaller-Exe. Diese Kopie ist eine reine Distribution unveränderter LGPL-Binaries — die Original-Lizenzen liegen unter `C:\Program Files\GTK3-Runtime Win64\share\doc\` bzw. werden ungeändert mit dem Installer ausgeliefert. Das Container-Image des Servers enthält den Linux-Sidecar mit seinen Python-Bibliotheken; Pango, Cairo und gdk-pixbuf kommen dort aus den Paketen von Debian.

## Gebündelte Tools (Release-Build)

| Tool | Version | Lizenz | Verwendung |
|---|---|---|---|
| [**Docker CLI**](https://github.com/docker/cli) (statischer Client, nur im Updater-Dienst des Server-Images) | 29.10.1 (`server/scripts/docker-tools.ts`) | Apache-2.0 (`docker-cli-LICENSE.txt`, `docker-cli-NOTICE.txt` in `tools/licenses/`, im Image unter `/opt/zettel/docker-licenses/`) | Steuert den Docker des Hosts für das Selbst-Update |
| [**Docker Compose**](https://github.com/docker/compose) (Plugin, nur im Updater-Dienst des Server-Images) | 5.8.1 (`server/scripts/docker-tools.ts`) | Apache-2.0 (`docker-compose-LICENSE.txt`, `docker-compose-NOTICE.txt` in `tools/licenses/`, im Image unter `/opt/zettel/docker-licenses/`) | Startet den Server für das Selbst-Update neu |
| [**KoSIT-Validator**](https://github.com/itplr-kosit/validator) (`validator.jar`, standalone) | 1.6.3 (`tools/download-validator.sh`) | Apache-2.0 (Lizenztext `LICENSE.validator` im Jar) | Validierung der erzeugten E-Rechnungs-XML |
| [**XRechnung-Prüfkonfiguration**](https://github.com/itplr-kosit/validator-configuration-xrechnung) (Scenarios, Schematron, XSD) | Konfiguration 2026-08-31, XRechnung 3.0.2 | Apache-2.0 (Lizenzangabe des Upstream-Repositorys bei GitHub, am 2026-12-06 abgefragt; das entpackte Paket enthält keine Lizenzdatei). Darin das Schematron der EN 16931 (`EN16931-CII-validation.xsl`, `EN16931-UBL-validation.xsl`): EUPL-1.2, Text `tools/licenses/EUPL-1.2.txt`, im Ordner `kosit-validator/` als `EUPL-1.2.txt` mitgeliefert | Prüfregeln für KoSIT |
| [**Node.js**](https://nodejs.org) (`zettel-server` ist eine Kopie von `node` mit dem Server darin, `server/scripts/package.mjs`) | 24.23.0 (`server/.node-version`) | MIT (die `LICENSE` von Node nennt dazu die Lizenzen der Teile, die Node enthält) | Laufzeit des Zettel Servers; die Lizenz liegt als `LICENSE.node` neben `zettel-server` (im Image unter `/opt/zettel/`) |
| **Java-Runtime** (per `jlink` minimiert, `tools/build-jre.sh`) | Java 17 (CI: `actions/setup-java`, Distribution Temurin) | GPL-2.0 mit Classpath-Exception (Lizenztexte in `jre/legal/`) | Laufzeit für den KoSIT-Validator, unter `jre/` mit Release-Builds gebündelt |

Die gebündelte JRE wird unverändert verteilt; die Classpath-Exception erlaubt das Bundling mit Software unter beliebiger Lizenz.

Die Prüfkonfiguration bringt Drittartefakte mit, die ihr README nennt: das Schematron der EN 16931, das Schematron von CIUS und Extension XRechnung sowie die XML-Schemas von UBL 2.1 und UN/CEFACT (16B). Das Schematron der EN 16931 steht unter der EUPL-1.2: Die `LICENSE.txt` seines Repositorys ([ConnectingEurope/eInvoicing-EN16931](https://github.com/ConnectingEurope/eInvoicing-EN16931), am 2026-12-06 über die GitHub-Schnittstelle abgerufen) beginnt mit „Licensed under European Union Public Licence (EUPL) version 1.2“; GitHub erkennt sie nicht als Lizenz (`NOASSERTION`), deshalb steht sie hier. Der Wortlaut liegt unverändert als `tools/licenses/EUPL-1.2.txt` im Repository; `tools/download-validator.sh` legt ihn in `tools/kosit-validator/` und damit in die Installer, `server/scripts/package.mjs` in den Ordner `kosit-validator/` des Images. Die Lizenztexte der übrigen Drittartefakte wurden hier nicht einzeln geprüft.

**Server-Bündel:** Das Container-Image des Zettel Servers enthält die unveränderten Teile als `kosit-validator/` und `jre/` neben `zettel-host` (`server/scripts/package.mjs`, `server/Dockerfile`); es enthält dazu diese Datei, die Lizenz des Projekts und die von Node (`THIRD_PARTY_LICENSES.md`, `LICENSE`, `LICENSE.node`, im Image unter `/opt/zettel/`, dort auch `Nunito-OFL.txt` und `NunitoSans-OFL.txt`, die Lizenzen der Schriften der Weboberfläche) und die EUPL-1.2 im Ordner `kosit-validator/`. Die der JRE stehen unter `jre/legal/`, der des Validators als `LICENSE.validator` im Jar. Das Image bringt kein Java außer dieser JRE mit.

## Fonts

- **Nunito & Nunito Sans** — SIL Open Font License 1.1. Variable Schriftdateien liegen in der App und in der Weboberfläche des Servers (sie baut aus `src/app.css`, die Dateien stecken im Bundle des Servers und werden von ihm selbst ausgeliefert, nie von einem fremden Host) unter `src/assets/fonts/` (lokal gebundelt, keine externe Anfrage zur Laufzeit) und für das Bürofreund-Design-Kit unter `branding/buerofreund/fonts/`; die vollständigen Lizenzen liegen dort als [Nunito-OFL.txt](src/assets/fonts/Nunito-OFL.txt) und [NunitoSans-OFL.txt](src/assets/fonts/NunitoSans-OFL.txt) (Kopien im Design Kit: [Nunito-OFL.txt](branding/buerofreund/fonts/Nunito-OFL.txt), [NunitoSans-OFL.txt](branding/buerofreund/fonts/NunitoSans-OFL.txt)).

## Icons

Die Icons der App stammen aus [Phosphor Icons](https://phosphoricons.com) (`@phosphor-icons/core` 2.1.1, MIT, Copyright (c) 2023 Phosphor Icons), Gewichte `regular` und `fill`. Die Pfaddaten stecken in `src/lib/brand-icons/nodes.ts` und damit im App-Bundle; der Kopf dieser Datei trägt den Lizenzhinweis. Die eigenen Bürofreund-Icons liegen weiter im Design Kit (`branding/buerofreund/`), die App nutzt sie nicht mehr.

## Externe Online-Dienste (optional, on-demand)

- **EZB Euro foreign exchange reference rates** — <https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml>, frei nutzbar laut [EZB-Disclaimer](https://www.ecb.europa.eu/services/disclaimer/html/index.en.html)
- **GitHub Releases** — für Auto-Update; unterliegt den [GitHub Terms](https://docs.github.com/en/site-policy)

## Komplette Inventarisierung

Für einen SBOM (Software Bill of Materials) im SPDX-/CycloneDX-Format können `cargo cyclonedx`, `cyclonedx-bom` (npm) und `cyclonedx-py` genutzt werden — wir generieren das aktuell nicht automatisch, planen es aber für ein zukünftiges Release.
