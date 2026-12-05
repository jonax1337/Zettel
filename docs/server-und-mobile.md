# Zettel Server, Desktop als Client und Mobile-App: Plan

Stand 2026-12-05, Zielversion 0.30 und folgende (`release/v0.30`). Noch ist nichts gebaut.

## Entschieden

| Frage | Entscheidung (2026-12-05) |
|---|---|
| Server jetzt oder nach 1.0 | Jetzt. |
| Rolle der Desktop-App | Sie wird Client des Servers. Der Server hält Datenbank und Belege. |
| Server im Desktop-Installer | Nein, eigener Download. |
| Erreichbarkeit | Sache des Betreibers: Heimnetz, VPN oder öffentlich. Zettel richtet nichts davon ein. |
| Plattformen der App | Android und iOS; Apple-Entwicklerkonto und Mac sind vorhanden. |
| Betriebsart „Lokal“ | Bleibt dauerhaft und ist der Standard. |
| Reihenfolge | Handy-App vor dem Desktop-Umbau, übergangsweise über den Begleitbetrieb. |
| ELSTER-Versand | Bleibt auf dem Gerät; ERiC kommt nicht in den Server. |
| Mandanten | Ein Mandant je Server; Sandbox verbunden zunächst nicht. |
| Linux | Container-Image als Hauptweg. |
| Genau-einmal für das Handy | Tabelle `client_ops` per Migration. |

Technische Annahmen prüft Phase 0; was ein Spike kippt, steht unter „Risiken“.

## Zielbild

```
Handy (Android, iOS)        Desktop-App (Tauri)
  Belege, Zeit, Lesen         ganze Oberfläche
  Ausgangskorb offline        Geräteteil: Dateidialoge, Öffnen, Mail,
        │                     Texterkennung, ELSTER-Versand
        │ Mobile-API v1             │ Kern-RPC
        │ (klein, stabil)           │ (alles, an die Version gebunden)
        └──────────── HTTPS ────────┘
                        │
              zettel-server (eigener Download)
              ├─ Node: Fachlogik aus src/lib, node:sqlite ──► zettel.db
              ├─ zettel-host (Rust): Dateien, Backup, Migrationen ──► Belege
              ├─ Python-Sidecar: PDF, ZUGFeRD, XRechnung
              └─ KoSIT-Validator (JRE)
```

- **Eine Quelle.** Datenbank und Belege liegen beim Server. Nummern, Siegel und Änderungsprotokoll entstehen nur dort. Kein Gerät hält eine Kopie, die abgeglichen werden müsste.
- **Dieselbe Logik, zwei Orte.** Die Fachlogik bleibt das TypeScript in `src/lib` und der Rust-Code für Dateien. Lokal läuft sie wie heute im Fenster der Desktop-App, verbunden läuft sie im Server. Es entsteht keine zweite Implementierung.
- **Zwei Betriebsarten der Desktop-App.** „Lokal“ ist der heutige Zustand (Doppelklick, SQLite auf dem Rechner, kein Server, kein Handy). „Verbunden“ spricht mit einem Server. Der Wechsel ist ein Umzug des Datenbestands, kein Schalter im laufenden Betrieb.
- **Das Handy** liest über eine kleine, stabile API und legt Neues in einen Ausgangskorb, der hochgeladen wird, sobald der Server erreichbar ist.

## Die drei Grenzen

Der Umbau besteht darin, drei Grenzen zu ziehen, die es heute nicht gibt. Heute ruft die Oberfläche die DB-Schicht direkt auf, 28 Dateien der Oberfläche rufen Tauri direkt, und zwischen Fenster und Rust wandern Dateipfade.

### 1. Kern-API: Oberfläche ruft Fachlogik

- **Kern** ist alles in `src/lib`, das die Datenbank liest oder schreibt oder Dateien des Datenbestands anfasst: `db/` (276 exportierte Funktionen), dazu `sidecar/`, `reports/`, `elster/` (XML-Bau), `export/`, `dashboard/`, `bank/`, `mail/` (Vorlagen) und was sie aufrufen.
- **Oberfläche** sind `routes/`, `lib/components/`, `lib/ui/`. Sie ruft den Kern nur über dessen exportierte asynchrone Funktionen, nie `client.ts` und nie Tauri.
- **Lokal** ist ein solcher Aufruf ein Funktionsaufruf wie heute. **Verbunden** wird er zum Server geschickt und dort ausgeführt. Die Routen merken davon nichts: Ein Build-Schritt erzeugt für die Kern-Module Hüllen mit denselben Namen und Typen, die je nach Betriebsart direkt aufrufen oder senden. Welche Module Kern sind, steht in einer Liste (`src/lib/core/manifest.ts`); der Server baut seine Aufruftabelle aus derselben Liste.
- **Regeln, die Tests erzwingen** (Muster `route-lint.test.ts`):
  - Die Oberfläche importiert weder `client.ts` noch `@tauri-apps/*` außerhalb des Geräteteils.
  - Kern-Module importieren keine `.svelte`-Datei und fassen `window`, `localStorage`, `navigator` nicht an.
  - Parameter und Ergebnisse jeder Kern-Funktion überstehen den Transport. Dafür laufen die vorhandenen DB-Tests ein zweites Mal durch Kodieren, Senden und Dekodieren. `Map`-Ergebnisse (vier Funktionen heute) und `undefined` trägt die Kodierung.
- **Ein Aufruf ist eine Transaktion.** Der Server führt Aufrufe nacheinander aus und klammert jeden in `BEGIN IMMEDIATE … COMMIT`. Das ist strenger als heute, wo die DB-Schicht ohne Transaktionen auskommt.
- **Kein SQL über das Netz.** Die Aufruftabelle enthält nur die Funktionen des Kerns. Sonst könnte ein gestohlenes Token die Lock-Trigger von `audit_log` und `invoice_seals` entfernen.

### 2. Host-API: Fachlogik ruft Dateien, Sidecar, Validator

- Die 56 Rust-Commands teilen sich in **Host** (gehört zum Datenbestand: PDF erzeugen, Eingangsordner, PDF-Versionen, Belege importieren, Jahresarchiv, Backup und Restore, Validator, Sidecar, Wechselkurs, Mandanten) und **Gerät** (siehe 3).
- Der Host-Teil zieht in eine Rust-Bibliothek ohne Tauri (`zettel-core`). Statt `AppHandle` (heute in elf Dateien) bekommt er einen Kontext mit den Verzeichnissen. Die Desktop-App bindet die Bibliothek wie bisher als Tauri-Commands ein. Der Server startet daraus ein Hilfsprogramm `zettel-host`, das dieselben Commands unter denselben Namen über JSON-RPC auf stdin/stdout anbietet, wie es der Python-Sidecar heute tut.
- Der Kern ruft `host.call("generate_invoice", …)`. Im Fenster ist das `invoke`, im Server `zettel-host`. Gleicher Name, gleiche Argumente, derselbe Rust-Code. Backup-Format, Verschlüsselung und Dateinamenregeln gibt es damit weiter genau einmal.
- **Migrationen** führt auf dem Server `zettel-host` aus, mit derselben Registrierung wie die Desktop-App (`build_migrations()`). Ein Backup vom Server lässt sich damit lokal einspielen und umgekehrt, ohne dass die Buchführung der Migrationen auseinanderläuft.

### 3. Geräte-API: was immer auf dem Gerät bleibt

- Dateidialoge und Drag-and-drop, Datei im Betrachter öffnen, „Speichern unter“, Übergabe an das Mail-Programm, Texterkennung des Betriebssystems, ELSTER-Versand über ERiC, Updater, Fenster.
- **ELSTER bleibt auf dem Gerät.** Der Kern baut die XML-Datei (auf dem Server), versendet wird von der Desktop-App. Zertifikatsdatei und PIN verlassen den Rechner nicht, und ERiC wird weiter nur im Desktop-Installer ausgeliefert (Lizenz, Abschnitt ELSTER der Roadmap).
- **Dateien überqueren die Grenze als Inhalt, nie als Pfad.** Heute reicht die Oberfläche Pfade an Rust und bekommt Pfade zurück; `pdf_path` und `logo_path` stehen absolut in der Datenbank. Verbunden sind das Pfade einer anderen Maschine. Jede dieser Stellen wird zu Hochladen (Beleg, Kontoauszug, Logo, Abgabeprotokoll) oder Herunterladen (PDF ansehen, mailen, speichern; Exporte; Jahresarchiv). Angefragt wird ein Dokument über Beleg und Art („PDF der Rechnung 12“), nicht über einen Pfad. Heruntergeladenes liegt im Cache-Ordner der App und wird wie die PDF-Vorschau bei Start und Ende geleert.

## Zwei Schnittstellen nach außen

| | Kern-RPC | Mobile-API v1 |
|---|---|---|
| Für | Desktop-App | Handy-App |
| Umfang | alle Kern-Funktionen | Belege hochladen, Zeit, Projekte, Übersicht, Kunden und Rechnungen lesen |
| Entsteht | erzeugt aus der Kern-Liste | von Hand entworfen, auf dem Kern aufgebaut |
| Stabilität | App und Server müssen dieselbe Version sein (Fingerabdruck aus Funktionsliste und Schema) | bleibt über Versionen kompatibel, weil die App-Stores Updates verzögern |
| Rechte | Rolle „Desktop“: alles, was die App heute kann | Rolle „Handy“: nichts ausstellen, nichts löschen außer nicht abgerechneten Zeiteinträgen, keine Einstellungen |

Passt die Version nicht, sagt die Desktop-App, welche Seite zu aktualisieren ist. Die Reihenfolge ist: erst Server, dann App.

## Was das Handy kann

| Funktion | v1 | Offline | Bemerkung |
|---|---|---|---|
| Beleg fotografieren oder Datei wählen | ja | ja (Ausgangskorb) | Landet in `Eingang/`; erfasst wird an der Desktop-App. |
| Timer starten und stoppen | ja | ja | Ein auf dem Handy gestarteter Timer lebt auf dem Handy und wird beim Stoppen als fertiger Eintrag hochgeladen. Ein am Rechner laufender Timer wird angezeigt und lässt sich online stoppen. |
| Zeiteintrag von Hand, Projekt wählen | ja | ja | Projekte liegen als Lesekopie auf dem Handy. Ändern und Löschen nur online. |
| Übersicht: offene und überfällige Rechnungen, Zeit heute und diese Woche, Belege „zu erfassen“ | ja | letzter Stand | Überfällig nach derselben Definition wie die Seitenleiste. |
| Kunden nachschlagen | ja | letzter Stand | Anrufen und Navigation über das Handy. |
| Rechnungs-PDF ansehen und teilen, Zahlung vermerken | v1.1 | nein | |
| Fahrten und Pauschalen | später | ja | |
| Beleg auf dem Handy fertig erfassen, mit Texterkennung des Handys | später | nein | |
| Rechnungen schreiben und ausstellen, Meldungen, Bank, Einstellungen, Backup | nein | | Bleibt an der Desktop-App. |

**Genau-einmal:** Jeder Vorgang aus dem Ausgangskorb trägt eine auf dem Handy erzeugte UUID. Der Server schreibt sie in derselben Transaktion wie den Vorgang in die Tabelle `client_ops` und beantwortet eine Wiederholung mit dem gespeicherten Ergebnis. Das ist eine Migration mit allen fünf Sync-Punkten; die Tabelle ist nicht auditiert, nicht Teil des Betriebsprüfungs-Exports, und „Daten löschen“ leert sie.

## Server

- **TypeScript auf Node** unter `server/`, gebaut mit Vite (wegen des `$lib`-Alias). Datenbank über `node:sqlite`, das die Tests schon nutzen; kein natives Modul.
- **Der Server besitzt seinen Datenbestand:** ein Datenverzeichnis mit Datenbank, Belegen, Backups und Zustand (Geräte, Zertifikat). Er migriert selbst.
- **Auslieferung:** eigenes Artefakt im selben GitHub-Release mit derselben Versionsnummer. Für Linux (NAS, VPS) ein Container-Image, für Windows und macOS ein Archiv. Enthalten sind Node mit dem Server, `zettel-host`, der Python-Sidecar, JRE und KoSIT-Validator; nicht enthalten ist ERiC.
- **Ein Mandant je Server** in der ersten Ausbaustufe. Mandantenwechsel und Sandbox gibt es verbunden zunächst nicht.
- **Backup:** automatische Backups macht der Server selbst (heute stößt sie die Desktop-App an). Die Desktop-App kann ein Backup herunterladen und eines zum Wiederherstellen hochladen; angewendet wird es beim Neustart des Servers, wie heute beim Neustart der App.
- **Die CLI** arbeitet auf der Maschine des Servers weiter direkt auf der Datenbank, als zweiter Schreiber wie heute. Sie zum API-Client zu machen ist ein späterer Schritt.

### Sicherheit

Der Server kann im öffentlichen Netz stehen und wird so gebaut, als stünde er dort.

- **Nichts ohne Token.** Jeder Endpunkt außer Kopplung und einer Versionsauskunft ohne Daten verlangt ein Geräte-Token. Kein Benutzerkonto, kein Passwort.
- **Erstes Gerät koppeln nur an der Maschine des Servers.** `zettel-server pair` zeigt Adresse, Einmal-Code (kurze Gültigkeit) und Zertifikats-Fingerabdruck als QR-Code im Terminal, eine Verwaltungsseite nur auf `127.0.0.1` dasselbe im Browser. Weitere Geräte koppelt eine verbundene Desktop-App aus ihren Einstellungen; dort stehen auch die Geräte mit Rolle, und dort werden sie gesperrt.
- **Tokens** sind zufällig, serverseitig nur als Hash gespeichert, je Gerät eines, in einer Datei im Datenverzeichnis und nicht in der Datenbank, damit sie nicht in Backups und Exporte geraten.
- **TLS immer, auf zwei Wegen.** Der Server erzeugt ein selbst signiertes Zertifikat, und die Apps vertrauen genau dessen Fingerabdruck aus dem QR-Code. Hinter einem Reverse Proxy mit echtem Zertifikat spricht der Server HTTP auf `127.0.0.1`, und die Apps prüfen wie ein Browser. Im Klartext über das Netz spricht er nie.
- **Fehlversuche** bei Kopplung und Token sind begrenzt. Uploads haben Größenlimit, Endungs- und Signaturprüfung; Dateinamen vergibt der Server.
- **Erreichbarkeit ist Sache des Betreibers.** Die Doku beschreibt Heimnetz, VPN und Reverse Proxy und was jeweils zu beachten ist, auch dass bei einem gemieteten Server der Hoster die Daten verarbeitet.

## Desktop-App verbunden

- **Verbinden:** Adresse und Code eingeben oder QR-Datei öffnen. Danach zeigt die App Server und Verbindungszustand an der Stelle, an der heute das Sandbox-Banner steht.
- **Ohne Verbindung** arbeitet die verbundene Desktop-App nicht. Sie sagt das deutlich und versucht es weiter; einen Offline-Modus mit späterem Abgleich gibt es nicht.
- **Umzug:** „Datenbestand auf einen Server umziehen“ macht ein Voll-Backup, lädt es hoch und stellt es dort wieder her; die absoluten PDF-Pfade richtet der vorhandene Restore neu aus. Der Rückweg ist derselbe Vorgang in die andere Richtung. Der lokale Bestand bleibt als Backup liegen.
- **Mehrere Geräte zugleich:** Der Server meldet Änderungen als Ereignisstrom, und offene Listen laden neu. Speichern zwei Geräte denselben Beleg, gewinnt zunächst der spätere; eine Prüfung auf `updated_at` beim Speichern folgt.
- **Bleibt je Gerät:** Sortierung, Update-Kanal, ausgeblendete Hinweise (`localStorage`), Fensterzustand.
- **Aufrufe bündeln:** Was eine Seite beim Laden im selben Augenblick anfragt, geht als eine Anfrage hinaus.

## Mobile-App

- Eigene Svelte-5-App unter `mobile/` mit eigenem Einstieg, nicht die verkleinerte Desktop-Oberfläche. Sie nutzt `src/lib/ui`, die Theme-Tokens und die Helfer für Geld, Datum und Dauer weiter.
- **Hülle: Tauri Mobile, eine Codebasis für Android und iOS.** Die Oberfläche liegt in der App, also geht offline ohne Service Worker, und die Verbindung läuft über Rust mit dem gepinnten Zertifikat aus dem QR-Code oder mit normaler Zertifikatsprüfung.
- **Android:** signierte APK im GitHub-Release; Play Store möglich, nicht nötig.
- **iOS:** TestFlight, dann App Store. Gebaut wird in der CI auf dem `macos-15`-Runner, Signatur über Secrets.
- **Prüfung durch Apple:** Die Prüfer brauchen eine benutzbare App ohne eigenen Server. Dafür bekommt die App einen Demo-Modus mit Beispieldaten auf dem Gerät.
- Die App hat keinen eigenen Updater. Passt die Mobile-API nicht mehr, sagt die App, welche Seite zu aktualisieren ist.

## Phasen im Überblick

Die Pakete je Phase stehen unter „Arbeitspakete“. Jede Phase lässt die lokale Desktop-App in jedem Zwischenstand unverändert benutzbar.

**Phase 0: fünf Spikes** (klein, Wegwerfcode)
1. Kern auf Node: `src/lib/db` gegen eine echte DB-Datei, Transaktion je Aufruf.
2. Kern-RPC an einem Modul (`time-entries`): erzeugte Hülle, Kodierung, dessen Tests durch den Transport.
3. Rust ohne Tauri: ein Command (`list_inbox`) in `zettel-core`, aufgerufen aus Tauri und aus `zettel-host`.
4. Bündel: Node mit `node:sqlite` als eine Datei auf drei Systemen; Container-Image mit Sidecar und JRE.
5. Tauri Mobile auf Android und iOS: Kamera, HTTPS gegen ein gepinntes Zertifikat, Daten überleben einen Neustart.

Kippt ein Spike, ändert sich die Technik, nicht das Zielbild (Ausweichwege: `better-sqlite3`; Capacitor statt Tauri Mobile; Host-Teil für den Server in TypeScript nachbauen, nur als letzter Ausweg).

**Phase 1: Nähte im TypeScript** (mittel, kein sichtbares Verhalten)
- `client.ts` wird Schnittstelle mit eingehängtem Treiber; der Tauri-Treiber zieht in eine eigene Datei. Node-Treiber aus `sqlite-test-db.ts`.
- `host.call` ersetzt `invoke` im Kern.
- Geräteteil (`src/lib/device/`) sammelt, was auf dem Gerät bleibt.
- Die 28 Dateien der Oberfläche, die Tauri direkt rufen, und die vier, die `client.ts` importieren, gehen über Kern oder Geräteteil.
- Die Wächter-Tests aus „Kern-API“.

**Phase 2: Rust-Kern, erster Schnitt** (mittel)
- `zettel-core` mit Kontext statt `AppHandle`; zuerst Pfade, Eingangsordner, Dateihelfer, Migrationen. `zettel-host` mit JSON-RPC.
- Der Rest (Backup, Versionen, Sidecar-Start, Validator, Jahresarchiv) folgt in Phase 5.

**Phase 3: Server v1 mit Mobile-API** (groß)
- `server/`: Datenverzeichnis, Migration über `zettel-host`, TLS, Koppeln, Geräte und Rollen, Begrenzung von Fehlversuchen, Versionsauskunft.
- Mobile-API v1 und Migration `client_ops`.
- Tests auf HTTP-Ebene gegen echtes SQLite: Wiederholung desselben Vorgangs, gesperrtes Gerät, falsche Rolle, falsche Version.
- **Begleitbetrieb als Vorschau:** Bis die Desktop-App Client sein kann, lässt sich der Server auf die Datenbank und den Dokumente-Ordner einer lokalen Desktop-App richten (`--db`, `--documents`). Dann schreiben zwei Prozesse in eine Datei, wie heute App und CLI. Das macht die Handy-App benutzbar, bevor Phase 5 fertig ist, und entfällt danach.

**Phase 4: Mobile-App v1** (groß)
- Koppeln, Heute (Timer, Einträge), Beleg aufnehmen, Ausgangskorb mit sichtbarem Zustand je Vorgang, Übersicht, Kunden, Demo-Modus.
- Android-APK im Release, iOS über TestFlight.

**Phase 5: Desktop-App als Client** (sehr groß, in fünf Schnitten)
- 5a **Kern-RPC:** erzeugte Hüllen für alle Kern-Module, Kodierung, Bündeln, Fingerabdruck, Rolle „Desktop“.
- 5b **Dateien als Inhalt:** jede Pfad-Schnittstelle wird Hochladen oder Herunterladen (PDF ansehen, mailen, Versionen; Belege, Kontoauszüge, Logo, Abgabeprotokolle; Exporte, Jahresarchiv, E-Rechnung prüfen).
- 5c **Rust-Kern, zweiter Schnitt:** Backup und Restore, Auto-Backup im Server, Sidecar, Validator, Jahresarchiv über `zettel-host`.
- 5d **Betrieb:** Verbinden, Verbindungszustand, Geräteverwaltung, Ereignisstrom, Umzug in beide Richtungen; Mandanten und Sandbox verbunden ausgeblendet.
- 5e **Geräteteil:** Texterkennung und ELSTER-Versand mit Daten vom Server.

Die Betriebsart „Verbunden“ wird erst freigegeben, wenn 5a bis 5e stehen; eine halb verbundene App gibt es nicht. Bis dahin steckt sie hinter einem Entwicklerschalter.

**Phase 6: Ausbau** (je klein bis mittel)
- Handy: PDF teilen, Zahlung vermerken, Fahrten und Pauschalen, mehrseitige Belege, Beleg fertig erfassen mit Texterkennung des Handys.
- Server: Dienst-Installation und eigener Updater, mehrere Mandanten, Sandbox, Prüfung auf `updated_at`, CLI als API-Client.

**Zuordnung zu Versionen:** 0.30 trägt Phase 0 bis 4 (Server als Vorschau, Handy-App v1), 0.31 Phase 5. Phase 1 und 2 können früher in einem eigenen Release landen, weil sie nichts Sichtbares ändern.

**Doku, die mitzieht:** `PRIVACY.md`, `SECURITY.md` (Bedrohungsmodell: Netzwerkdienst, Kopplung, Token, öffentlicher Betrieb), `README.md`, `COMPLIANCE.md`, `docs/verfahrensdokumentation.md` (Systembeschreibung, Server als Speicherort, mobiles Erfassen als Eingangsweg), `cli/README.md`, eine neue Betriebsanleitung für den Server. Mit Phase 3 für den Server, mit Phase 5 für die verbundene Desktop-App.

## Was sich an den Regeln ändert

| Heute | Danach |
|---|---|
| „Keine Backend-HTTP-Server“ (`CLAUDE.md`) | Die Desktop-App enthält und startet weiterhin keinen. Einziger HTTP-Dienst ist `server/`, ein eigener Download. |
| „Es gibt keinen Server, der Daten empfangen könnte“ (`PRIVACY.md`, `README.md`) | Es gibt keinen Dienst des Herstellers. Lokal bleibt alles wie bisher; wer einen Server betreibt, bestimmt selbst, wo er steht und wer ihn erreicht. |
| Oberfläche ruft DB-Schicht und Tauri direkt | Oberfläche ruft nur Kern und Geräteteil. |
| Pfade zwischen Fenster und Rust | Pfade nur innerhalb des Hosts; über die Grenze geht Inhalt. |
| Rust-Commands hängen an `AppHandle` | Host-Teil in `zettel-core` mit Kontext; Tauri und `zettel-host` binden ihn ein. |
| Migrationen: fünf Sync-Punkte | Bleiben fünf; der Server benutzt die Registrierung der App. |
| Logik-Änderungen an zwei Stellen (App, CLI) | Bleibt bei zwei. |
| Zentraler Server „nach 1.0“ (Roadmap) | Jetzt, mit der Desktop-App als Client. |

## Festlegungen im Detail

### Ablage im Repository

```
src/lib/core/manifest.ts     Liste der Kern-Module (Quelle für Hüllen und Aufruftabelle)
src/lib/core/transport.ts    Aufruf lokal oder zum Server, Kodierung, Bündeln
src/lib/host.ts              host.call mit typisierter Command-Liste
src/lib/device/              Geräteteil: Dialoge, Öffnen, Speichern unter, Mail, Texterkennung, ERiC, Updater, Fenster, Drag-and-drop
src/lib/db/client.ts         Treiber-Schnittstelle (select, execute, insert)
src/lib/db/driver-tauri.ts   Treiber der lokalen Desktop-App
src/lib/db/driver-node.ts    Treiber des Servers und der Tests
src-tauri/                   Desktop-Hülle; wird Cargo-Workspace
src-tauri/core/              zettel-core: Rust ohne Tauri
src-tauri/host/              zettel-host: JSON-RPC auf stdin/stdout
server/                      Node-Server (eigenes Paket im pnpm-Workspace)
mobile/                      Svelte-App und mobile/src-tauri (Tauri Mobile)
```

Der Cargo-Workspace liegt in `src-tauri/`, damit `Cargo.lock` bleibt, wo `scripts/version.mjs` und die CI es erwarten. `pnpm version:set` zieht `server/` und `mobile/` mit.

### Einteilung der Rust-Commands

| Teil | Commands |
|---|---|
| **Host** (läuft, wo die Daten liegen) | `generate_invoice`, `generate_offer`, `generate_reminder`, `generate_xrechnung`, `generate_pdf_preview`, `render_document_html`, `extract_zugferd`, `extract_text_pdf`, `extract_einvoice_xml`, `extract_text_fields`, `parse_bank_statement`, `list_inbox`, `inbox_contains`, `add_to_inbox`, `remove_inbox_file`, `set_aside_inbox_file`, `import_expense_pdf`, `import_transaction_document`, `import_filing_protocol`, `archive_pdf_version`, `restore_pdf_version`, `list_pdf_versions`, `discard_pdf_previews`, `write_year_archive`, `snapshot_db_path`, `auto_backup_target`, `bundle_backup`, `stage_restore`, `apply_pending_partial_restore`, `discard_pending_restore`, `validator_status`, `validate_einvoice_xml`, `validate_einvoice_pdf`, `fetch_ecb_exchange_rate`, `get_documents_root` |
| **Gerät** (immer lokal) | `recognize_document_text`, `save_text_file`, `save_binary_file`, `open_pdf_preview`, `compose_mail`, `check_for_update`, `eric_status`, `eric_record_consent`, `eric_open_privacy_notice`, `eric_validate`, `eric_send`, dazu die Plugins Dialog, Opener, Fenster, Drag-and-drop |
| **Nur lokal** (verbunden ausgeblendet) | `is_sandbox`, `set_sandbox`, `list_tenants`, `add_tenant`, `set_active_tenant`, `relocate_active_tenant`, `remove_tenant`, `get_active_db_url`, `open_inbox_folder`, `cli_path` |

- Host-Commands, die heute einen lokalen Pfad annehmen (`add_to_inbox`, `import_*`, `stage_restore`, `validate_*`, `extract_*`, `parse_bank_statement`), bekommen verbunden den Pfad einer hochgeladenen Datei im Datenverzeichnis des Servers. Die Commands selbst ändern sich nicht.
- Host-Commands, die in einen vom Nutzer gewählten Pfad schreiben (`write_year_archive`, `bundle_backup`), schreiben verbunden ins Datenverzeichnis; die App lädt das Ergebnis herunter und legt es über den Geräteteil ab.
- `get_active_db_url` dient heute auch als Schlüssel für `localStorage`-Einträge je Datenbestand. Dafür kommt eine Kennung des Datenbestands, die lokal und verbunden gilt.

### Kern-RPC (Desktop)

- `POST /rpc`, Rumpf `{ v, calls: [{ id, fn, args }] }`, Antwort `{ results: [{ id, ok, value }] }` oder je Aufruf `{ id, ok: false, error: { message } }`. `fn` ist `modul.funktion` aus der Kern-Liste, `v` der Fingerabdruck.
- Kodierung mit einer Bibliothek, die `undefined`, `Map`, `Set` und `Date` erhält (Vorschlag `devalue`; im Spike prüfen). Geldbeträge sind ohnehin ganze Cent.
- Fehler: Der Kern wirft heute nur `Error` mit deutschem Text, keine eigenen Klassen. Der Text reist mit, und `errorMessage()` zeigt ihn wie bisher.
- Aufrufe eines Bündels laufen in ihrer Reihenfolge, jeder in eigener Transaktion.
- **Fingerabdruck:** Hash aus sortierter Funktionsliste, Schema-Version und Versionsnummer. Ungleich heißt: Antwort 409 mit beiden Versionen, die App nennt die zu aktualisierende Seite.
- **Dateien:** `POST /uploads` nimmt eine Datei an und gibt eine kurzlebige Kennung zurück, die Kern-Funktionen anstelle eines Pfads annehmen. `GET /files/…` liefert ein Dokument zu Beleg und Art (PDF, XML, Version n, Beleg einer Ausgabe, Protokoll einer Meldung, Logo, Export). Der Server löst das über die Datenbank auf; ein Pfad kommt in keiner Anfrage vor.
- **Ereignisse:** `GET /events` als Ereignisstrom, eine Zeile je geänderter Tabelle. Die Quelle ist der Server selbst: Er weiß nach jedem Aufruf, welche Tabellen er geschrieben hat.

### Mobile-API v1

Alle Antworten JSON. Geld in Cent, Zeitpunkte als Unix-Sekunden, Kalendertage als `JJJJ-MM-TT`. Fehler als `{ error: { code, message } }` mit deutschem Text. Innerhalb von v1 kommen nur Felder und Endpunkte hinzu.

| Endpunkt | Zweck |
|---|---|
| `GET /api/v1/meta` | Ohne Token: unterstützte API-Versionen. Mit Token: Servername, Version, Rolle. |
| `POST /api/v1/pair` | `{ code, deviceName, platform }` gegen `{ token, deviceId, role }`. |
| `GET /api/v1/overview` | Offene und überfällige Rechnungen (Zahl, Summe), Zeit heute und diese Woche, Zahl der Belege „zu erfassen“. |
| `GET /api/v1/projects` | Aktive Projekte mit Kundenname, als Lesekopie fürs Handy. |
| `GET /api/v1/customers`, `GET /api/v1/customers/:id` | Liste; Kontakt, Adresse, offene Rechnungen. |
| `GET /api/v1/invoices?filter=open\|overdue` | Nummer, Kunde, Betrag, Fälligkeit, Status. |
| `GET /api/v1/time-entries?from&to` | Einträge im Zeitraum mit Status (offen, abgerechnet). |
| `GET /api/v1/timer` | Der auf dem Server laufende Timer oder nichts. |
| `POST /api/v1/ops` | Ein Vorgang aus dem Ausgangskorb: `{ opId, kind, payload }`. Arten in v1: `time.create`, `time.update`, `time.delete`, `timer.stop`. Antwort `applied` oder `duplicate` mit dem Ergebnis. |
| `POST /api/v1/receipts` | Datei mit `opId` und Aufnahmezeit; landet im Eingangsordner. |

Ein abgelehnter Vorgang (zum Beispiel Projekt inzwischen archiviert, Eintrag inzwischen abgerechnet) kommt mit 409 und Text zurück. Das Handy behält ihn als „abgelehnt“ im Ausgangskorb, bis der Nutzer ihn ändert oder verwirft; still verloren geht nichts.

### Koppeln und Geräte

- Einmal-Code: acht Zeichen aus einem Alphabet ohne verwechselbare Zeichen, zehn Minuten gültig, einmal verwendbar, an eine Rolle gebunden.
- QR-Inhalt: `zettel://pair?u=<Adresse>&c=<Code>&f=<SHA-256 des Zertifikats>`; `f` fehlt hinter einem Reverse Proxy.
- Token: 32 zufällige Bytes, im Kopf `Authorization: Bearer`. Gespeichert wird nur der Hash.
- `state/devices.json`: Kennung, Name, Rolle, Plattform, angelegt, zuletzt gesehen, Token-Hash, gesperrt.
- Auf dem Handy liegt das Token im Schlüsselspeicher des Systems (Keychain, Keystore), nicht in einer Datei der App.

### Datenverzeichnis des Servers

```
<daten>/zettel.db
<daten>/documents/{Rechnungen,Angebote,Mahnungen,Eingangsrechnungen,Eingang,Backups}
<daten>/state/{devices.json,tls/,uploads/,pending_restore/}
<daten>/cache/pdf-preview/
```

Im Begleitbetrieb zeigen `--db` und `--documents` stattdessen auf die Dateien der lokalen Desktop-App; `state/` und `cache/` bleiben beim Server.

### Ausgangskorb auf dem Handy

- Fotos als Dateien im Datenordner der App, dazu ein Verzeichnis der Vorgänge. Zustände: wartet, wird gesendet, gesendet, abgelehnt.
- Gesendet wird in der Reihenfolge des Anlegens, wenn die App in den Vordergrund kommt, wenn das Netz wiederkommt und nach jedem neuen Vorgang; bei Fehlern mit wachsendem Abstand.
- Gesendete Vorgänge bleiben sieben Tage sichtbar. Ein Zähler am Reiter zeigt, was noch wartet oder abgelehnt ist.
- Fotos: JPEG, längste Kante 2500 Pixel; ein Foto ist ein Beleg.
- Zeitzone: Das Handy schickt Zeitpunkte und Kalendertage; Tagesgrenzen rechnet der Server in seiner Zeitzone, wie die Desktop-App.

## Arbeitspakete

Jedes Paket ist ein Pull Request auf `release/v0.30` (Squash, Conventional Commits). Abnahme für alle: `pnpm check`, `pnpm test`, `cargo fmt`, `cargo clippy -D warnings`, `cargo test`, `cd sidecar && pytest` grün; die lokale Desktop-App verhält sich wie vorher, soweit das Paket nichts anderes sagt.

### Phase 0: Spikes

Wegwerfcode auf Branches `spike/…`, die nicht gemergt werden. Jeder Spike endet mit einem Absatz unter „Spike-Ergebnisse“ in diesem Dokument: was geprüft wurde, was herauskam, was sich am Plan ändert.

| Nr. | Frage | Bestanden, wenn |
|---|---|---|
| S1 | Läuft `src/lib/db` auf Node gegen eine DB-Datei, mit Transaktion je Aufruf? Vertragen sich Server und Desktop-App als zwei Schreiber? | Zeiteinträge und eine Rechnungsliste laufen über `node:sqlite`; paralleles Schreiben aus App und Skript führt zu keinem Fehler außer kurzem Warten. Journal-Modus und Wartezeit des SQL-Plugins sind notiert. |
| S2 | Trägt die erzeugte Hülle? | Für `time-entries` ruft eine Route unverändert die Funktionen auf; lokal direkt, mit Schalter über HTTP. Dessen Tests laufen durch Kodieren und Dekodieren. |
| S3 | Rust ohne Tauri, und Migrationen wie das SQL-Plugin? | `list_inbox` liegt in `zettel-core` und läuft aus Tauri und aus `zettel-host`. `zettel-host migrate` bringt eine leere Datei auf den aktuellen Stand, und die Desktop-App öffnet sie danach, ohne erneut zu migrieren. |
| S4 | Lässt sich der Server bündeln? | Eine ausführbare Datei mit Node und `node:sqlite` startet auf Windows, macOS und Linux; Größe und Startzeit sind notiert. |
| S5 | Trägt Tauri Mobile? | Auf einem Android-Gerät und einem iPhone: Foto aufnehmen, an einen Server mit selbst signiertem Zertifikat senden (nur mit passendem Fingerabdruck), Daten überleben einen Neustart, Token liegt im Schlüsselspeicher. |

### Phase 1: Nähte im TypeScript

| Nr. | Inhalt | Fertig, wenn |
|---|---|---|
| 1.1 | **DB-Treiber.** `client.ts` wird Schnittstelle; `driver-tauri.ts` enthält den heutigen Inhalt und wird in `main.ts` eingehängt. Sandbox- und Mandanten-Abfragen ziehen aus `client.ts` in ein Modul des Geräteteils. | `client.ts` importiert kein `@tauri-apps/*` mehr; die Tests mocken weiter `./client`. |
| 1.2 | **Host-Naht.** `src/lib/host.ts` mit `host.call` und einer typisierten Liste der Host-Commands (Name, Argumente, Ergebnis). `sidecar/*`, `inbox.ts`, `validator.ts`, `utils/backup.ts`, `utils/auto-backup.ts`, `reports/procedure-doc-load.ts` rufen darüber. | Kein `invoke` eines Host-Commands außerhalb von `host.ts`. Die Liste steht zusätzlich als Fixture bereit (für 2.2). |
| 1.3 | **Geräteteil.** `src/lib/device/` kapselt Dialog, Opener, Fenster, Drag-and-drop, Updater, Mail-Übergabe, Texterkennung, ERiC, „Speichern unter“. | Kein Import von `@tauri-apps/*` außerhalb von `device/`, `host.ts` und `driver-tauri.ts`. |
| 1.4 | **Oberfläche entkoppeln.** Routen und Komponenten, die Host-Commands direkt rufen (`YearEndReport`, `CurrencyFields`, `FilingDialog`, `BackupSection`, `AutoBackupSection`, `Advanced`, `TenantSwitcher`, `SandboxSection`, `CliSection`, `filing-protocol.ts`, `last-export.ts`), gehen über Funktionen in `src/lib`. Die vier Importe von `client.ts` aus der Oberfläche entfallen. | Routen und Komponenten importieren aus `src/lib` nur Kern, Geräteteil und reine Helfer. |
| 1.5 | **Wächter-Tests und Kern-Liste.** `core/manifest.ts`; Test: Oberfläche ohne `client.ts` und Tauri, Kern ohne `.svelte` und Browser-Globale, jedes Modul mit DB-Zugriff steht in der Liste. Fundstellen bereinigen (`utils/platform.ts`, `utils/sort.ts` gehören zur Oberfläche). | Der Test schlägt fehl, wenn man eine der Regeln bricht. |
| 1.6 | **Node-Treiber und Transport-Parität.** `driver-node.ts` (aus `sqlite-test-db.ts`, mit Transaktion je Aufruf), Kodierung, zweiter Vitest-Lauf der DB-Tests durch Kodieren und Dekodieren. | Beide Läufe grün in der CI. |

Reihenfolge 1.1, 1.2, 1.3, dann 1.4, dann 1.5 und 1.6. Phase 1 braucht nur S1 und S2.

### Phase 2: Rust-Kern, erster Schnitt

| Nr. | Inhalt | Fertig, wenn |
|---|---|---|
| 2.1 | **Workspace und Kontext.** `src-tauri` wird Workspace mit `core` und `host`. Ein Kontext mit Daten-, Konfigurations-, Dokumente-, Cache- und Ressourcen-Verzeichnis ersetzt `AppHandle` in `paths.rs`, `tenants.rs` (Pfadauflösung), `inbox.rs` und den Dateihelfern aus `fs_export.rs`. Tauri-Commands bleiben dünne Hüllen. `scripts/version.mjs` und CI angepasst. | Die verschobenen Rust-Tests laufen in `core`; `pnpm tauri:build` baut wie vorher. |
| 2.2 | **`zettel-host`.** JSON-RPC-Schleife nach dem Muster von `sidecar/main.py`, Verteiler mit denselben Command-Namen. | Ein Test prüft die Fixture aus 1.2 gegen den Verteiler: Jeder Host-Command, den der Server braucht, ist vorhanden; fehlende sind als „folgt in 5c“ gelistet. |
| 2.3 | **Migrationen im Kern.** `build_migrations()` zieht nach `core`; `zettel-host migrate` wendet sie an. | Der vorhandene Test auf lückenlose Versionen läuft in `core`; eine vom Host migrierte Datei öffnet die Desktop-App ohne erneute Migration (Test). |

### Phase 3: Server v1

| Nr. | Inhalt | Fertig, wenn |
|---|---|---|
| 3.1 | **Gerüst.** pnpm-Workspace, `server/` mit Vite-Build, Datenverzeichnis, Start von `zettel-host`, Migration beim Start, Schema-Prüfung, `GET /api/v1/meta`, Protokoll auf stdout. Keine Telemetrie. | `pnpm server:dev` startet gegen ein leeres Verzeichnis und legt eine aktuelle Datenbank an. |
| 3.2 | **TLS, Koppeln, Geräte, Rollen.** Eigenes Zertifikat oder Betrieb hinter Proxy, `zettel-server pair`, Verwaltungsseite auf `127.0.0.1`, Begrenzung von Fehlversuchen. | Tests: ohne Token 401, gesperrtes Gerät 401, Code nur einmal und nur zehn Minuten, Rolle „Handy“ erreicht nichts außerhalb der Mobile-API. |
| 3.3 | **Migration `client_ops`.** Fünf Sync-Punkte; `danger.ts` leert die Tabelle; sie fehlt im Betriebsprüfungs-Export und in den Audit-Triggern. | Die vorhandenen Wächter (Rust, `audit-log.test.ts`, CLI-Test) sind grün. |
| 3.4 | **Mobile-API lesen.** `overview`, `projects`, `customers`, `invoices`, `time-entries`, `timer`, aufgebaut auf den vorhandenen Kern-Funktionen. | Tests auf HTTP-Ebene gegen echtes SQLite; „überfällig“ stimmt mit `overdue-count` überein. |
| 3.5 | **Mobile-API schreiben.** `ops` und `receipts`; Eingangsordner über `zettel-host`. | Tests: derselbe Vorgang zweimal ergibt einen Eintrag; abgerechneter Eintrag wird mit 409 und Text abgelehnt; unzulässige Datei wird abgelehnt. |
| 3.6 | **Begleitbetrieb.** `--db` und `--documents`; der Server migriert dann nicht, sondern prüft nur das Schema. | Test mit zwei Verbindungen auf einer Datei; Doku nennt es Vorschau. |
| 3.7 | **Auslieferung.** Archiv je Betriebssystem (Node-Bündel und `zettel-host`), Container-Image, Schritte in `build.yml`, Versionsgleichheit. Sidecar und JRE kommen erst mit 5c dazu. | Ein Tag-Build legt die Server-Artefakte in den Draft-Release. |
| 3.8 | **Doku.** `PRIVACY.md`, `SECURITY.md`, `README.md`, `docs/verfahrensdokumentation.md`, neue `docs/server-betrieb.md` (Start, Autostart, Heimnetz, VPN, Reverse Proxy, Backup). `CHANGELOG.md`. | Die Aussagen „kein Server“ sind überall durch die neue Fassung ersetzt. |

### Phase 4: Mobile-App v1

| Nr. | Inhalt | Fertig, wenn |
|---|---|---|
| 4.1 | **Gerüst.** `mobile/` mit Svelte 5, Tauri Mobile für Android und iOS, Bausteine aus `src/lib/ui`, Theme, vier Reiter: Heute, Belege, Übersicht, Mehr. Deutsche Texte. | Die App startet auf beiden Systemen; ein CI-Schritt baut beide. |
| 4.2 | **Verbindung.** Koppeln per QR-Scan oder Eingabe, Token im Schlüsselspeicher, HTTP über Rust mit Fingerabdruck oder Systemprüfung, Verbindungszustand, Hinweis bei unpassender API-Version. | Mit falschem Fingerabdruck kommt keine Verbindung zustande. |
| 4.3 | **Lesen.** Übersicht, Kunden, Rechnungen, Projekte; letzter Stand bleibt offline lesbar und trägt sein Alter. | |
| 4.4 | **Ausgangskorb und Zeit.** Timer, Einträge von Hand, Liste des Tages, Ausgangskorb mit Zuständen. | Im Flugmodus erfasste Einträge erscheinen nach dem Verbinden genau einmal. |
| 4.5 | **Belege.** Kamera oder Dateiwahl, Verkleinern, Einreihen, Hochladen. | Ein offline aufgenommenes Foto erscheint nach dem Verbinden in der Desktop-App unter „zu erfassen“. |
| 4.6 | **Demo-Modus.** Beispieldaten auf dem Gerät, ohne Server, deutlich gekennzeichnet. | Alle Reiter sind ohne Kopplung benutzbar. |
| 4.7 | **Veröffentlichung.** Android-Signatur und APK im Release; iOS-Signatur, TestFlight, Angaben für den App Store (Datenschutzangaben: keine Erhebung durch den Hersteller). | Ein Tag-Build erzeugt APK und lädt nach TestFlight hoch. |

### Phase 5: Desktop-App als Client

Die Schnitte stehen unter „Phasen im Überblick“ und werden nach Phase 3 in Pakete zerlegt, mit dem, was Server und Handy-App bis dahin gelehrt haben. Fest steht die Reihenfolge 5a, 5c, 5b, 5d, 5e und dass „Verbunden“ bis zum Schluss hinter einem Entwicklerschalter bleibt.

## Risiken

| Risiko | Folge | Früh erkannt durch |
|---|---|---|
| `node:sqlite` in der gebündelten Node-Version nicht reif genug | Wechsel auf `better-sqlite3`, Bündeln wird aufwendiger | S1, S4 |
| Buchführung der Migrationen von SQL-Plugin und `zettel-host` weicht ab | Backups wandern nicht zwischen lokal und Server | S3 |
| Kamera, Dateiwahl oder Zertifikats-Pinning in Tauri Mobile lückenhaft | Capacitor als Hülle, Oberfläche bleibt | S5 |
| Erzeugte Hüllen stolpern über nicht übertragbare Parameter | Einzelne Funktionen umbauen | S2, Transport-Parität (1.6) |
| Seiten laden verbunden spürbar langsamer | Bündeln, einzelne Sammel-Funktionen im Kern | 5a, Messung an Übersicht und Rechnungsliste |
| Apple lehnt eine App ab, die einen eigenen Server braucht | Demo-Modus nachschärfen | 4.6, erste TestFlight-Prüfung |
| Zwei Schreiber im Begleitbetrieb | Seltene Wartezeiten; der Server zieht in v1 keine Nummern | S1, 3.6 |
| Umfang von Phase 5 | „Verbunden“ rutscht hinter 0.31 | Zerlegung nach Phase 3 |

## Spike-Ergebnisse

Noch keine.

