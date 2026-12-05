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

Alles Weitere ist Vorschlag, bis es unter „Offene Entscheidungen“ abgehakt ist.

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

- Die rund 60 Rust-Commands teilen sich in **Host** (gehört zum Datenbestand: PDF erzeugen, Eingangsordner, PDF-Versionen, Belege importieren, Jahresarchiv, Backup und Restore, Validator, Sidecar, Wechselkurs, Mandanten) und **Gerät** (siehe 3).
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

## Phasen

Jede Phase lässt die lokale Desktop-App in jedem Zwischenstand unverändert benutzbar.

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

**Zuordnung zu Versionen (Vorschlag):** 0.30 trägt Phase 0 bis 4 (Server als Vorschau, Handy-App v1), 0.31 Phase 5. Phase 1 und 2 können früher in einem eigenen Release landen, weil sie nichts Sichtbares ändern.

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

## Offene Entscheidungen

1. **Bleibt „Lokal“ dauerhaft?** Vorschlag: ja, als Standard. Es ist der heutige Code, kostet durch die erzeugten Hüllen wenig und bleibt Zettels Unterschied (Doppelklick statt Docker).
2. **Handy-App vor dem Desktop-Umbau, über den Begleitbetrieb?** Vorschlag: ja. Sonst erscheint die Handy-App erst nach Phase 5.
3. **ELSTER-Versand bleibt auf dem Gerät, ERiC nicht im Server.** Vorschlag: ja.
4. **Ein Mandant je Server, Sandbox verbunden zunächst nicht.** Vorschlag: ja.
5. **Container-Image als Hauptweg für Linux.** Vorschlag: ja, wegen der Bibliotheken von WeasyPrint.
6. **`client_ops` als Migration.** Angenommen, weil kein Einwand kam.
