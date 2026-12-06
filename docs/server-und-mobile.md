# Zettel Server, Desktop als Client und Mobile-App: Plan

Stand 2026-12-06, Zielversion 0.30 und folgende (`release/v0.30`). Spikes S1 bis S4 sind gelaufen (Ergebnisse am Ende), S5 auf dem Android-Emulator; auf einem iPhone und einem echten Android-Gerät steht er aus. Phase 1 ist gemergt (#251 bis #253, #255 bis #257). Phase 2 ist gemergt (2.1 #258, 2.2 #259, 2.3 #260). Phase 3 läuft: 3.1 #266, 3.2 #270 und #271, 3.3 #272, 3.4 #273, 3.5 #274 und #276, 3.6 #275, 3.7 #277 und #278, 3.8 #279. Phase 4 läuft: 4.1 #280, 4.2 #281, 4.3 #283, 4.4 #284, 4.5. Geprüft sind beide Phasen in der CI und unter Linux, am 2026-12-05 auch unter Windows (Abschnitt „Windows-Prüfung nach Phase 2“); der Start der Desktop-App unter macOS steht noch aus.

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
- **Lokal** ist ein solcher Aufruf ein Funktionsaufruf wie heute. **Verbunden** wird er zum Server geschickt und dort ausgeführt. Die Routen merken davon nichts: Ein Build-Schritt (Vite-Plugin) erzeugt für die Kern-Module Hüllen mit denselben Namen, die je nach Betriebsart direkt aufrufen oder senden. Umgeleitet werden die Importe aus jedem Modul außerhalb des Kerns, also Oberfläche, Geräteteil und Helfer wie `mail/send.ts`, die Kern-Funktionen aufrufen und auf dem Gerät bleiben; Kern-Module rufen einander weiter direkt (1.5). Die Typen bleiben die echten, weil TypeScript weiter die Originaldatei auflöst. Was gesendet wird, entscheidet der Typprüfer, nicht die Schreibweise: jede exportierte Funktion, die ein `Promise` liefert, auch Aliase (`markSent`) und Pfeilfunktionen ohne `async` (`getInvoiceYears`); synchrone Exporte und Werte gehen unverändert durch und müssen deshalb ohne Datenbank auskommen (S2). Eine solche Funktion, die eine Funktion annimmt oder im Ergebnis trägt (Rückruf, `revert`), kann nicht über die Leitung: Sie gilt als kernintern und darf nur aus dem Kern gerufen werden; heute `writeLineItems`, `generateExpenseDatedAt`, `renderDocumentPdf`, `loadVatFigures` (1.6). Welche Module Kern sind, steht in einer Liste (`src/lib/core/manifest.ts`); der Server baut seine Aufruftabelle aus derselben Liste.
- **Regeln, die Tests erzwingen** (Muster `route-lint.test.ts`):
  - Die Oberfläche importiert weder `client.ts` noch `@tauri-apps/*` außerhalb des Geräteteils und ruft `host.call` und `device.call` nicht selbst, sondern benannte Funktionen aus `src/lib` (`surface-boundary.test.ts`, 1.4).
  - Kern-Module importieren keine `.svelte`-Datei und nichts aus Oberfläche und Geräteteil, auch nicht über Hilfsmodule, und fassen `window`, `localStorage`, `navigator` nicht an (`core/manifest.test.ts`, 1.5).
  - Parameter und Ergebnisse jeder Kern-Funktion überstehen den Transport. Dafür laufen die vorhandenen DB-Tests ein zweites Mal durch Kodieren, Senden und Dekodieren (Vitest-Projekt `transport`, 1.6). `Map`-Ergebnisse (vier Funktionen heute) und `undefined` trägt die Kodierung.
- **Ein Aufruf ist eine Transaktion.** Der Server führt Aufrufe nacheinander aus und klammert jeden in `BEGIN IMMEDIATE … COMMIT`. Das ist strenger als heute: Das SQL-Plugin hält einen sqlx-Pool mit bis zu zehn Verbindungen, jede Anweisung läuft für sich (Autocommit), und die DB-Schicht kennt keine Transaktionen. Ausgleichscode wie das Zurücksetzen in `assignFinalNumber` bleibt harmlos, wird im Server aber vom Rollback mit erledigt (S1).
- **Kein SQL über das Netz.** Die Aufruftabelle enthält nur die Funktionen des Kerns. Sonst könnte ein gestohlenes Token die Lock-Trigger von `audit_log` und `invoice_seals` entfernen.

### 2. Host-API: Fachlogik ruft Dateien, Sidecar, Validator

- Die 56 Rust-Commands teilen sich in **Host** (gehört zum Datenbestand: PDF erzeugen, Eingangsordner, PDF-Versionen, Belege importieren, Jahresarchiv, Backup und Restore, Validator, Sidecar, Wechselkurs) und **Gerät** (siehe 3); Sandbox und Mandanten sind **nur lokal** (Tabelle unter „Einteilung der Rust-Commands“).
- Der Host-Teil zieht in eine Rust-Bibliothek ohne Tauri (`zettel-core`). Statt `AppHandle` (heute in elf Dateien) bekommt er einen Kontext mit den Verzeichnissen. Die Desktop-App bindet die Bibliothek wie bisher als Tauri-Commands ein. Der Server startet daraus ein Hilfsprogramm `zettel-host`, das dieselben Commands unter denselben Namen auf stdin/stdout anbietet. Anders als der Python-Sidecar, der je Anfrage einen Prozess startet und stdin bis zum Ende liest, läuft `zettel-host` dauerhaft: eine JSON-Zeile je Anfrage (`{ id, command, payload }`), eine je Antwort (`{ id, success, result }` oder `{ id, success: false, error: { code, message } }`, die Hülle des Sidecars mit Kennung) (S3).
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

- **TypeScript auf Node** unter `server/`, gebaut mit Vite (wegen des `$lib`-Alias). Datenbank über `node:sqlite`, das die Tests schon nutzen; kein natives Modul. `node:sqlite` ist in Node 22 „Stability 1.1, Active development“ und meldet sich mit einer `ExperimentalWarning`. Der Treiber setzt die Wartezeit ausdrücklich auf 5 s wie sqlx (Vorgabe von `node:sqlite` ist 0, also sofortiger Fehler) und den Schalter `defensive` ausdrücklich (gibt es ab Node 24.12, ab 24.14 standardmäßig an). Migrationen laufen über `zettel-host`, daher kann der Server `defensive` einschalten (S1).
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
- Der Rest (Backup, Sidecar-Start, Validator, Jahresarchiv) folgt in Phase 5; die PDF-Versionen kamen schon mit 2.1.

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
src/lib/core/codec.ts        Kodierung (devalue)
src/lib/core/transport.ts    Aufruf lokal oder zum Server, Bündeln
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
- Kodierung mit `devalue` (geprüft mit 6.0.4 in S2): erhält `undefined` (auch als ausgelassenes Argument, das dann den Vorgabewert der Funktion bekommt), `Map`, `Set`, `Date`, `BigInt` und Zeilen ohne Prototyp aus `node:sqlite`; Klasseninstanzen und Funktionen lehnt es ab, Fehler reisen deshalb als Text. Geldbeträge sind ohnehin ganze Cent.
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
- QR-Inhalt: `zettel://pair?u=<Adresse>&c=<Code>&f=<SHA-256 des Zertifikats>`; `f` fehlt hinter einem Reverse Proxy. `f` ist SHA-256 über das DER des Zertifikats als 64 kleine Hex-Ziffern ohne Trenner; so zeigt ihn auch das Protokoll des Servers beim Start.
- Token: 32 zufällige Bytes, im Kopf `Authorization: Bearer`. Gespeichert wird nur der Hash.
- `state/devices.json`: Kennung, Name, Rolle, Plattform, angelegt, zuletzt gesehen, Token-Hash, gesperrt. Nur der laufende Server schreibt sie, jeweils ganz (Zwischendatei, dann umbenennen); „zuletzt gesehen“ höchstens alle zehn Minuten.
- Für die Desktop-App (Rolle „Desktop“, nicht Teil der Mobile-API): `GET /api/v1/devices`, `POST /api/v1/devices/:id/lock` und `…/unlock` (das eigene Gerät lässt sich nicht sperren, 409), `POST /api/v1/pairing-codes` `{ role }` gegen Code, Ablauf, Adresse, Fingerabdruck und Link.
- Jede Route nennt die Rollen, die sie aufrufen dürfen; ohne Eintrag darf es niemand. Ohne Token 401, gesperrtes Gerät 401 (`DEVICE_LOCKED`), falsche Rolle 403.
- Fehlversuche (falscher Code, falsches oder gesperrtes Token): zehn je Adresse in 15 Minuten, danach 429 mit `Retry-After`. Ein gültiges Token kommt immer durch, damit Fehlversuche anderer an derselben Adresse keine gekoppelten Geräte aussperren. Hinter einem Proxy zählt der letzte Eintrag von `X-Forwarded-For`, mit eigenem Zertifikat die Verbindung; der Proxy muss die Adresse des Clients dort anhängen (nginx `$proxy_add_x_forwarded_for`, Caddy von sich aus), sonst teilen sich alle Clients beim Koppeln eine Grenze. JSON-Rümpfe höchstens 16 KB, auch ohne `Content-Length`.
- Verwaltung: eigener Listener auf `127.0.0.1` (Vorgabe Port 8421, ein Proxy reicht ihn nicht weiter). Er prüft den `Host`-Kopf und verlangt für seine API den Schlüssel aus `state/admin.json` (bei jedem Start neu, nur für den Benutzer des Servers lesbar) im Kopf `X-Zettel-Admin`. `zettel-server admin --data <dir>` gibt die Adresse der Seite mit dem Schlüssel im Fragment aus, `zettel-server pair --data <dir> [--role phone|desktop]` den QR-Code im Terminal, `zettel-server devices --data <dir> [--lock <Kennung> | --unlock <Kennung>]` die gekoppelten Geräte (und sperrt oder entsperrt eines vorher). Beide gehen auch per `docker exec` in den Container, dessen Verwaltungsseite der Host nicht erreicht.
- Adresse im Link: `--public-url` (hinter einem Proxy Pflicht, immer `https://`, ohne Pfad), sonst die Adresse, auf der der Server hört. Bei `0.0.0.0` rät der Server unter den Adressen der Maschine (192.168 vor 10 vor 172.16/12, nie 169.254) und nennt im Protokoll alle Kandidaten: Virtuelle Adapter von Hyper-V, WSL, Docker oder VPN sehen aus wie jedes andere Netz.
- Auf dem Handy liegt das Token im Schlüsselspeicher des Systems (Keychain, Keystore), nicht in einer Datei der App.

### Datenverzeichnis des Servers

```
<daten>/zettel.db
<daten>/documents/{Rechnungen,Angebote,Mahnungen,Eingangsrechnungen,Eingang,Backups}
<daten>/state/{devices.json,admin.json,tls/,uploads/,pending_restore/}
<daten>/cache/pdf-preview/
```

Neue Ordner des Datenverzeichnisses gehören nur dem Benutzer des Servers: unter Linux und macOS Modus `0700`, unter Windows eine Zugriffsliste mit nur diesem Benutzer und SYSTEM. Ein vorhandener Ordner behält seine Rechte, außer `state/` mit Tokens, Verwaltungsschlüssel und TLS-Schlüssel: Den macht der Server bei jedem Start wieder privat. Im Begleitbetrieb zeigen `--db` und `--documents` stattdessen auf die Dateien der lokalen Desktop-App; `state/` und `cache/` bleiben beim Server.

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
| S1 | Läuft `src/lib/db` auf Node gegen eine DB-Datei, mit Transaktion je Aufruf? Vertragen sich Server und Desktop-App als zwei Schreiber? | Zeiteinträge und eine Rechnungsliste laufen über `node:sqlite`; paralleles Schreiben aus App und Skript führt zu keinem Fehler außer kurzem Warten. Journal-Modus und Wartezeit des SQL-Plugins sind notiert. **Erledigt 2026-12-05:** bestanden mit Auflage (Branch `spike/s1-node-sqlite`). |
| S2 | Trägt die erzeugte Hülle? | Für `time-entries` ruft eine Route unverändert die Funktionen auf; lokal direkt, mit Schalter über HTTP. Dessen Tests laufen durch Kodieren und Dekodieren. **Erledigt 2026-12-05:** bestanden (Branch `spike/s2-core-rpc`). |
| S3 | Rust ohne Tauri, und Migrationen wie das SQL-Plugin? | `list_inbox` liegt in `zettel-core` und läuft aus Tauri und aus `zettel-host`. `zettel-host migrate` bringt eine leere Datei auf den aktuellen Stand, und die Desktop-App öffnet sie danach, ohne erneut zu migrieren. **Erledigt 2026-12-05:** bestanden (Branch `spike/s3-rust-core`). |
| S4 | Lässt sich der Server bündeln? | Eine ausführbare Datei mit Node und `node:sqlite` startet auf Windows, macOS und Linux; Größe und Startzeit sind notiert. **Erledigt 2026-12-05:** bestanden (Branch `spike/s4-node-sea`, Workflow `spike-s4.yml` auf den Runnern). |
| S5 | Trägt Tauri Mobile? | Auf einem Android-Gerät und einem iPhone: Foto aufnehmen, an einen Server mit selbst signiertem Zertifikat senden (nur mit passendem Fingerabdruck), Daten überleben einen Neustart, Token liegt im Schlüsselspeicher. Auf dem Android-Emulator bestanden (Ergebnisse am Ende); iPhone und echtes Android-Gerät offen (braucht Geräte des Maintainers). |

### Phase 1: Nähte im TypeScript

| Nr. | Inhalt | Fertig, wenn |
|---|---|---|
| 1.1 | **DB-Treiber.** `client.ts` wird Schnittstelle; `driver-tauri.ts` enthält den heutigen Inhalt und wird in `main.ts` eingehängt. Sandbox- und Mandanten-Abfragen ziehen aus `client.ts` in ein Modul des Geräteteils. | `client.ts` importiert kein `@tauri-apps/*` mehr; die Tests mocken weiter `./client`. **Erledigt:** PR #251 (Modul des Geräteteils: `src/lib/device/data-set.ts`). |
| 1.2 | **Host-Naht.** `src/lib/host.ts` mit `host.call` und einer typisierten Liste der Host-Commands (Name, Argumente, Ergebnis). `sidecar/*`, `inbox.ts`, `validator.ts`, `utils/backup.ts`, `utils/auto-backup.ts`, `reports/procedure-doc-load.ts` rufen darüber. | Kein `invoke` eines Host-Commands außerhalb von `host.ts`. Die Liste steht zusätzlich als Fixture bereit (für 2.2). **Erledigt:** PR #252 (gestapelt auf #251). Fixture `src/lib/host-commands.json`, geprüft von `host-commands.test.ts` gegen die Rust-Signaturen. Das Kriterium galt auch für die Oberfläche: die Host-Aufrufe der Routen aus 1.4 laufen seitdem schon über `host.call`. |
| 1.3 | **Geräteteil.** `src/lib/device/` kapselt Dialog, Opener, Fenster, Drag-and-drop, Updater, Mail-Übergabe, Texterkennung, ERiC, „Speichern unter“. | Kein Import von `@tauri-apps/*` außerhalb von `device/`, `host.ts` und `driver-tauri.ts`. **Erledigt:** PR #253 (gestapelt auf #252). Geräte- und nur-lokale Commands über `device.call` (`device/commands.ts`); `device-commands.test.ts` prüft Argumente, dass die 56 registrierten Commands genau in Host, Gerät und nur lokal aufgehen, und die Importgrenze. `join` aus `@tauri-apps/api/path` verbindet Pfade des Hosts (Dokumente-Root) und steht deshalb als `joinHostPath` in `host.ts`. |
| 1.4 | **Oberfläche entkoppeln.** Routen und Komponenten, die Host- oder nur-lokale Commands selbst rufen (seit 1.2 und 1.3 über `host.call` bzw. `device.call`; `YearEndReport`, `CurrencyFields`, `FilingDialog`, `BackupSection`, `AutoBackupSection`, `Advanced`, `TenantSwitcher`, `SandboxSection`, `CliSection`, `filing-protocol.ts`, `last-export.ts`), gehen über Funktionen in `src/lib`. Die vier Importe von `client.ts` aus der Oberfläche entfallen. | Routen und Komponenten importieren aus `src/lib` nur Kern, Geräteteil und reine Helfer. **Erledigt:** PR #255. Host-Aufrufe in benannten Funktionen (`documents.ts`, `exchange-rate.ts`, `db/database-copy.ts`, `utils/backup.ts`, `reports/year-archive.ts`, `reports/audit-export.ts`, `sidecar/pdf-preview.ts`), Geräte- und nur-lokale in `device/data-set.ts`, `device/cli.ts`, `device/save-file.ts`; `surface-boundary.test.ts` prüft, dass die Oberfläche weder `db/client`, `host` noch `device/commands` importiert. Funde: Von den vier Importen von `client.ts` war nur noch einer übrig (`VACUUM INTO` in `TenantSwitcher`); zusätzlich rief `ExpensesList` den Eingangsordner über `device.call`. |
| 1.5 | **Wächter-Tests und Kern-Liste.** `core/manifest.ts`; Test: Oberfläche ohne `client.ts` und Tauri, Kern ohne `.svelte` und Browser-Globale, jedes Modul mit DB-Zugriff steht in der Liste. Fundstellen bereinigen (`utils/platform.ts`, `utils/sort.ts` gehören zur Oberfläche). | Der Test schlägt fehl, wenn man eine der Regeln bricht. **Erledigt:** PR #256 (gestapelt auf #255). 74 Kern-Module, dazu `NOT_CORE` mit Begründung (`elster/eric`, `mail/send`, `overdue-count.svelte`, `utils/company-guard`: rufen den Kern, bleiben auf dem Gerät) und die Nähte `db/client`, `host`. `core/exports.ts` teilt die Exporte mit dem Typprüfer ein. `core/manifest.test.ts` prüft: jedes Modul mit Zugriff auf eine Naht ist gelistet; was der Kern zur Laufzeit lädt, enthält weder Oberfläche, Geräteteil, `.svelte` noch Tauri, Svelte oder Bits UI und benutzt keine Browser-Globalen; jedes Modul, das Kern-Aufrufe asynchron zusammensetzt, ist eingeordnet; synchrone Kern-Exporte, die außerhalb benutzt werden, erreichen keine Naht. Bereinigt: Der Kern rief den Geräteteil (Vorschau öffnen, Texterkennung, Sandbox-Abfrage; jetzt in `device/` bzw. als Parameter) und benutzte `localStorage` (Standardzeitraum, letzter Fehlversuch des Auto-Backups; jetzt in `components/default-period.ts` und `components/auto-backup-run.ts`). Funde: Die Hüllen müssen Importe aus jedem Modul außerhalb des Kerns umleiten, nicht nur aus der Oberfläche (Abschnitt „Kern-API“); `utils/platform.ts` und `utils/sort.ts` lädt der Kern nicht, sie bleiben, wo sie sind. |
| 1.6 | **Node-Treiber und Transport-Parität.** `driver-node.ts` (aus `sqlite-test-db.ts`, mit Transaktion je Aufruf, Wartezeit 5 s), Kodierung (`devalue`), zweiter Vitest-Lauf der DB-Tests durch Kodieren und Dekodieren. Der zweite Lauf nimmt die Tests, die nur `./client` ersetzen; ersetzt ein Test ein Kern-Modul selbst (`vi.mock("./queries")`), greift die Attrappe hinter der Hülle nicht, solche Tests bleiben im ersten Lauf (S2). | Beide Läufe grün in der CI. **Erledigt:** PR #257 (gestapelt auf #256). `db/driver-node.ts`: Wartezeit 5 s und `defensive` ausdrücklich (Vorgabe an), Fremdschlüssel an, `BEGIN IMMEDIATE … COMMIT` je Aufruf, Aufrufe nacheinander, Rollback auch bei scheiterndem `COMMIT`; der Test-Client in `sqlite-test-db.ts` läuft seitdem über denselben Treiber. `core/codec.ts` mit `devalue` 6.0.4. `pnpm test` hat zwei Vitest-Projekte: `unit` (alle Tests wie bisher) und `transport` (59 Testdateien, die `db/client` und kein Kern-Modul ersetzen; Auswahl und Hüllen in `testing/transport.ts`). Fund: Vier Funktionen mit `Promise`-Ergebnis nehmen oder liefern eine Funktion und können nie über die Leitung; nach der Regel aus S2 wären sie gesendet worden (16 Tests im Transport-Lauf rot). Korrektur: Sie gelten als kernintern (Abschnitt „Kern-API“), `core/manifest.test.ts` hält sie im Kern. Der Test zu `defensive` läuft erst ab Node 24.12, also in der CI, nicht unter Node 22. |

Reihenfolge 1.1, 1.2, 1.3, dann 1.4, dann 1.5 und 1.6. Phase 1 braucht nur S1 und S2.

### Phase 2: Rust-Kern, erster Schnitt

| Nr. | Inhalt | Fertig, wenn |
|---|---|---|
| 2.1 | **Workspace und Kontext.** `src-tauri` wird Workspace mit `core` und `host` (`members = [".", "core", "host"]`, `Cargo.lock` bleibt in `src-tauri`). Ein Kontext mit Daten-, Konfigurations-, Dokumente-, Cache- und Ressourcen-Verzeichnis ersetzt `AppHandle` in `paths.rs`, `tenants.rs` (Pfadauflösung), `inbox.rs` und den Dateihelfern aus `fs_export.rs`. Tauri-Commands bleiben dünne Hüllen. `scripts/version.mjs` zieht die Versionen von `core` und `host` mit; die CI ruft `cargo clippy --workspace` und `cargo test --workspace --lib` (heute prüft `--lib` nur das Wurzelpaket). | Die verschobenen Rust-Tests laufen in `core`; `pnpm tauri:build` baut wie vorher. **Erledigt:** PR #258. `zettel-core` enthält `paths`, `tenants` (nur Auflösung; Verwaltung und Commands bleiben in der App), `inbox` (ohne `open_inbox_folder`) und `files` (aus `fs_export.rs`: Importe, PDF-Versionen, Vorschau-Pfade, Dateihelfer); `paths::context` der App baut den `Context`, der Dokumente-Root wird erst bei Bedarf aufgelöst. Die CI prüft `cargo test --workspace --lib --bins`, damit auch die Tests von `zettel-host` laufen. Abweichung: Die PDF-Versionen sind schon mitgezogen (sie brauchen keinen Kontext); unter „Phase 2“ standen sie für Phase 5. Geprüft ist der Linux-Build (`tauri build --bundles deb`), nicht Windows und macOS. |
| 2.2 | **`zettel-host`.** Dauerhafte Schleife mit einer JSON-Zeile je Anfrage und Antwort, Hülle wie `sidecar/main.py` plus Kennung (siehe „Host-API“), Verteiler mit denselben Command-Namen. | Ein Test prüft die Fixture aus 1.2 gegen den Verteiler: Jeder Host-Command, den der Server braucht, ist vorhanden; fehlende sind als „folgt in 5c“ gelistet. **Erledigt:** PR #259 (gestapelt auf #258). `zettel-host serve --data <dir> [--documents <dir>] [--resources <dir>]`; `payload` ist das Argument-Objekt wie bei `invoke` (camelCase); Fehlercodes `INVALID_JSON`, `UNKNOWN_COMMAND`, `NOT_AVAILABLE`, `INVALID_ARGS`, `FAILED`. Angeboten: 14 Host-Commands (Dokumente-Root, Eingangsordner, Importe, PDF-Versionen, Vorschauen verwerfen, Wechselkurs; `exchange.rs` zog dafür nach `core`). In `PENDING` mit „5c“: Sidecar (11), Jahresarchiv, Backup und Restore (6), Validator (3). `host/src/tests.rs` liest `host-commands.json` und prüft Namen und Argumente. |
| 2.3 | **Migrationen im Kern.** `build_migrations()` zieht nach `core`; `zettel-host migrate` wendet sie mit `Migrator::new` und derselben Umwandlung an wie das Plugin (`ReversibleUp`, `no_tx = false`). `core` pinnt sqlx auf genau die Version, die `tauri-plugin-sql` zieht (heute `=0.8.6`), weil die Prüfsumme (SHA-384 des SQL-Texts) und die Tabelle `_sqlx_migrations` von ihr abhängen. | Der vorhandene Test auf lückenlose Versionen läuft in `core`; Tests mit dem echten Plugin über Tauris Mock-Laufzeit (`tauri` mit Feature `test` als Dev-Abhängigkeit, Plugin-Konfiguration `preload`): eine vom Host migrierte Datei bleibt beim Öffnen unverändert, eine abweichende Prüfsumme lässt den Start scheitern (Vorlage: Branch `spike/s3-rust-core`). **Erledigt:** PR #260 (gestapelt auf #259). Registrierung in `core/src/migrations.rs`; die App bildet sie auf den Typ des Plugins ab. `migrate` legt eine fehlende Datei wie das Plugin über sqlx' `create_database` an (Journal-Modus `wal`, siehe Korrektur zu S1). `plugin_migrations_test.rs` prüft zusätzlich, dass Host und Plugin dieselbe Buchführung, dasselbe Schema und denselben Journal-Modus schreiben. Der Abgleich mit `CURRENT_SCHEMA` bleibt in der App, weil `backup.rs` erst mit 5c in den Kern zieht. Die gebaute App (Linux, xvfb) öffnete eine vom Host migrierte Datei, ohne sie zu ändern. |

### Phase 3: Server v1

| Nr. | Inhalt | Fertig, wenn |
|---|---|---|
| 3.1 | **Gerüst.** pnpm-Workspace, `server/` mit Vite-Build, Datenverzeichnis, Start von `zettel-host`, Migration beim Start, Schema-Prüfung, `GET /api/v1/meta`, Protokoll auf stdout. Keine Telemetrie. | `pnpm server:dev` startet gegen ein leeres Verzeichnis und legt eine aktuelle Datenbank an. **Erledigt:** PR #266. `zettel-server serve --data <dir> [--port] [--zettel-host]` legt das Datenverzeichnis an (neue Ordner unter Linux und macOS nur für den eigenen Benutzer), migriert über `zettel-host migrate`, lehnt ein anderes Schema als `CURRENT_DB_SCHEMA_VERSION` ab, startet `zettel-host serve` und hört bis 3.2 nur auf `127.0.0.1` (Port 8420). Neue Dateien sind `wal`; den Journal-Modus stellt der Server nie um. Der Build tauscht `$lib/host` mit Pfaden in `/`-Schreibweise, ein Test prüft am Bündel: ein Host, kein Tauri-Code (Gegenprobe ohne Tausch). Die Tests laufen auf einem Ersatz für `zettel-host` (`server/src/testing/fake-zettel-host.mjs`), weil der Frontend-Job kein Rust baut; die Ausgabe von `migrate` legt ein Rust-Test fest. Gegen den echten `zettel-host` lief `pnpm server:dev` unter Windows. Fund: Mit `@types/node` im Workspace löst Vitest Node-Typen auf, die Typprüfung der App kennt damit `node:`-Module. |
| 3.2 | **TLS, Koppeln, Geräte, Rollen.** Eigenes Zertifikat oder Betrieb hinter Proxy, `zettel-server pair`, Verwaltungsseite auf `127.0.0.1`, Begrenzung von Fehlversuchen. | Tests: ohne Token 401, gesperrtes Gerät 401, Code nur einmal und nur zehn Minuten, Rolle „Handy“ erreicht nichts außerhalb der Mobile-API. **TLS erledigt:** PR #270. Standard ist HTTPS auf `--listen` (Vorgabe `0.0.0.0`); `zettel-host tls-cert` (rcgen mit `ring`) erzeugt beim ersten Start `state/tls/{cert,key}.pem`, ECDSA P-256, Schlüssel unter Unix `0600`, und ersetzt nie eine vorhandene Datei; fehlt eine der beiden, startet der Server nicht. `--behind-proxy` spricht HTTP nur auf `127.0.0.1`. Tests: HTTPS mit dem protokollierten Fingerabdruck, derselbe nach Neustart, kein Klartext, einzelne Datei abgelehnt. **Koppeln, Geräte, Rollen erledigt:** PR #271, Einzelheiten unter „Koppeln und Geräte“. Die vier Gates oben sind HTTP-Tests gegen echtes SQLite mit eingespeister Uhr; ein Test hält die Liste der geschützten Routen vollständig, das Desktop-Token ist die Gegenprobe zur Rolle. |
| 3.3 | **Migration `client_ops`.** Fünf Sync-Punkte; `danger.ts` leert die Tabelle; sie fehlt im Betriebsprüfungs-Export und in den Audit-Triggern. | Die vorhandenen Wächter (Rust, `audit-log.test.ts`, CLI-Test) sind grün. **Erledigt:** PR #272. Migration `0053_v0.30_client_ops` (Schema 54): `op_id` (UUID vom Handy, Primärschlüssel, höchstens 64 Zeichen), `device_id`, `kind` (ohne CHECK, der Server prüft die Arten, neue brauchen keine Migration), `result` (JSON), `applied_at` (Unix-Sekunden). „Daten löschen“ leert sie, ein Teil-Löschen nicht; `audit-log.test.ts` führt sie bei den nicht auditierten Tabellen, der Export wählt seine Tabellen ausdrücklich. Gegenprobe je Sync-Punkt: zurückgedreht schlägt ein Test an; dabei fehlten zwei Wächter und kamen dazu (jede Datei registriert, `CURRENT_DB_SCHEMA_VERSION` gegen die neueste Datei). |
| 3.4 | **Mobile-API lesen.** `overview`, `projects`, `customers`, `invoices`, `time-entries`, `timer`, aufgebaut auf den vorhandenen Kern-Funktionen. | Tests auf HTTP-Ebene gegen echtes SQLite; „überfällig“ stimmt mit `overdue-count` überein. **Erledigt:** PR #273, `server/src/mobile-read.ts`. Überfällig ist, was `listOverdueInvoices` liefert (dieselbe Bedingung wie der Zähler der Seitenleiste), offen, was die Übersicht der Desktop-App als offene Forderung zählt (neue Kern-Funktion `listOpenInvoices`); Summen in EUR-Cent zum eingefrorenen Kurs (`openEurCent`), je Rechnung zusätzlich `openCent` in ihrer Währung. `invoices` ohne `filter` heißt `open`. `time-entries` verlangt `from` und `to` (beide eingeschlossen, höchstens 366 Tage), sonst 400; Status `running`, `open` oder `billed`. „Belege zu erfassen“ zählt die Dateien in `Eingang/` über `zettel-host` (`list_inbox`), wie die Übersicht der Desktop-App. Kern-Aufrufe laufen über eine Warteschlange je Verbindung (`createCallQueue`): Schreiben mit `BEGIN IMMEDIATE`, Lesen ohne Schreibsperre (WAL: die Desktop-App schreibt derweil weiter) und mit `query_only`. Das Handy erreicht genau diese Routen, die Desktop-Rolle liest sie ebenfalls. |
| 3.5 | **Mobile-API schreiben.** `ops` und `receipts`; Eingangsordner über `zettel-host`. | Tests: derselbe Vorgang zweimal ergibt einen Eintrag; abgerechneter Eintrag wird mit 409 und Text abgelehnt; unzulässige Datei wird abgelehnt. **Erledigt:** PR #274, `server/src/mobile-write.ts`. `POST /api/v1/ops` `{ opId, kind, payload }`: `opId` höchstens 64 Zeichen aus Buchstaben, Ziffern, `-` und `_`. Nutzdaten: `time.create` `{ projectId, date, description?, minutes }` oder statt `minutes` `startedAt` und `endedAt` (ein auf dem Handy gelaufener Timer; beide am Tag `date`); `time.update` `{ id, … }` wie `time.create`, ohne Zeitangabe bleibt die gespeicherte; `time.delete` `{ id }`; `timer.stop` `{ id }` mit der Kennung des angezeigten Timers (ein inzwischen anderer wird nicht gestoppt). Antwort `{ status: "applied" | "duplicate", result }`, Ablehnung des Kerns 409 `REJECTED` mit dessen Text (nichts wird vermerkt, ein späterer Versuch prüft neu), dieselbe Kennung für einen anderen Vorgang oder von einem anderen Gerät 409 `OP_ID_REUSED`, unzulässige Werte 400. `POST /api/v1/receipts?opId=…&capturedAt=…` mit der Datei als Rumpf, höchstens 25 MB: Die Art erkennt der Server an den ersten Bytes (PDF, JPEG, PNG, HEIC, WebP, TIFF, XML, sonst 415), den Namen vergibt er (`Handy JJJJ-MM-TT HH-MM-SS.<art>` nach der Aufnahmezeit), `zettel-host add_to_inbox` legt die Datei in `Eingang/`; Antwort wie bei `ops` mit `{ name }`. Live geprüft mit dem echten `zettel-host` (TLS, Koppeln, Vorgang doppelt gesendet, Foto doppelt hochgeladen, Textdatei abgelehnt). |
| 3.6 | **Begleitbetrieb.** `--db` und `--documents`; der Server migriert dann nicht, sondern prüft nur das Schema. Der Server hält die Schreibsperre nicht am Stück: Transaktionen kurz, zwischen zwei Aufrufen gibt er die Datei frei, und ein Stapel aus dem Ausgangskorb läuft nicht ohne Pause durch (S1: Dauerlast lässt die Desktop-App verhungern). | Test mit zwei Verbindungen auf einer Datei, davon einer unter Dauerlast; Doku nennt es Vorschau. **Erledigt:** PR #275. `zettel-server serve --data <dir> --db <zettel.db der App> --documents <Dokumente-Ordner der App>` (nur beide zusammen). Der Server legt im Datenverzeichnis nur `state/` und `cache/` an, migriert nicht, legt keine fehlende Datei an und lehnt ein anderes Schema mit dem Hinweis ab, was zu aktualisieren ist; weil die App beim Start eines neueren Release migriert, prüft er das Schema in jedem Aufruf erneut (503 `SCHEMA_CHANGED`). Nach jedem Aufruf lässt die Warteschlange die Datei 120 ms frei (`YIELD_PAUSE_MS`, länger als der längste Schlaf von SQLites Wartefunktion, 100 ms); ein Aufruf, der länger als 5 s auf die App wartet, wird 503 `BUSY` mit `Retry-After: 2`, der Ausgangskorb sendet dann erneut. Test (`driver-node.test.ts`): zweiter Schreiber in eigenem Thread neben einer Warteschlange unter Dauerlast, in `wal` und `delete` ohne Fehlschlag; ohne die Pause scheitert er in beiden Modi. Live unter Windows mit dem echten `zettel-host` auf einer frisch migrierten Datei: zwei Handys je 20 s Vorgänge ohne Pause (164 angewendet, keiner abgelehnt, längste Antwort 0,28 s), daneben ein Schreiber wie die App alle 50 ms (387 Runden, kein Fehlschlag, längstes Warten 16 ms) und ein Aufruf der CLI; `integrity_check` ok. |
| 3.7 | **Auslieferung.** Archiv je Betriebssystem (Node-Bündel und `zettel-host`), Container-Image, Schritte in `build.yml`, Versionsgleichheit, Signatur der Node-Datei unter Windows und macOS (S4: `postject` macht die Signatur von Node ungültig). Sidecar und JRE kommen erst mit 5c dazu. | Ein Tag-Build legt die Server-Artefakte in den Draft-Release. **Umgesetzt:** `server/scripts/package.mjs` baut mit dem Node aus `server/.node-version` (24.23.0, bricht bei einem anderen ab) die Single Executable Application (`--experimental-sea-config`, `postject` als devDependency), entfernt vorher Nodes Signatur (Windows `signtool remove /s`, macOS `codesign --remove-signature`, danach ad hoc signiert) und packt `zettel-server-<version>-<system>.zip|tar.gz` mit `zettel-host`, `LIESMICH.txt` und `LICENSE`. `server/scripts/smoke.mjs` startet die entpackte Datei ohne Node im `PATH`, prüft TLS mit dem Fingerabdruck aus dem Protokoll, 401 ohne Token und `pair`. Workflow `server.yml` (Archive auf Windows, macOS arm64, Linux; Image aus dem Linux-Archiv auf `debian:bookworm-slim`, Benutzer 10001, Volume `/data`, Rauchtest mit `docker exec … pair` und `docker stop`; `docker save` als Release-Datei), von `build.yml` aufgerufen, `release` wartet darauf. `server-image.yml` schiebt das Image erst beim Veröffentlichen nach `ghcr.io/<owner>/zettel-server` (`:latest` nur stabil). Versionsgleichheit: `server/package.json` gehört schon zu `version.mjs`. Signatur mit eigenem Zertifikat (Windows Authenticode, Apple Developer ID mit Notarisierung) braucht Schlüssel, die es noch nicht gibt; bis dahin unsigniert bzw. ad hoc wie die Desktop-App. **Erledigt:** PR #277; CI-Lauf des PR: Archive 37 MB (Windows), 41 MB (macOS), 45 MB (Linux), Image 77 MB, alle Rauchtests ohne Node im `PATH` bestanden (im Image auch `docker exec … pair` und `docker stop` mit 0). Dass ein Tag-Build die Dateien in den Draft legt, zeigt erst der nächste Release-Tag. Dazu #278: `zettel-server devices [--lock|--unlock]`, weil die Verwaltungsseite im Container vom Host aus nicht erreichbar ist. |
| 3.8 | **Doku.** `PRIVACY.md`, `SECURITY.md`, `README.md`, `docs/verfahrensdokumentation.md`, neue `docs/server-betrieb.md` (Start, Autostart, Heimnetz, VPN, Reverse Proxy, Backup). `CHANGELOG.md`. | Die Aussagen „kein Server“ sind überall durch die neue Fassung ersetzt. **Umgesetzt:** `docs/server-betrieb.md` (Download, Start, Optionen, Datenverzeichnis, Koppeln und Sperren, Heimnetz mit Firewall, VPN, Reverse Proxy mit Caddy und nginx, Container und Compose, Autostart unter systemd, Windows und launchd, Backup, Aktualisieren, Begleitbetrieb); `PRIVACY.md` (Kurzfassung, Abschnitt „Zettel Server“, Auftragsverarbeitung bei gemietetem Server), `SECURITY.md` (Server in Scope, Grenzen, Architektur-Abschnitt), `README.md`, `COMPLIANCE.md` (Eingang), `cli/README.md` (Begleitbetrieb), Verfahrensdokumentation samt Generator (`procedure-doc.ts`: Server als Platzhalter im Systemüberblick, Handy als Eingangsweg), `CHANGELOG.md`, Roadmap. Übrig bleiben nur Stellen, die die lokale Desktop-App beschreiben. **Erledigt:** PR #279. |

### Phase 4: Mobile-App v1

| Nr. | Inhalt | Fertig, wenn |
|---|---|---|
| 4.1 | **Gerüst.** `mobile/` mit Svelte 5, Tauri Mobile für Android und iOS, Bausteine aus `src/lib/ui`, Theme, vier Reiter: Heute, Belege, Übersicht, Mehr. Deutsche Texte. | Die App startet auf beiden Systemen; ein CI-Schritt baut beide. **Umgesetzt:** `mobile/` als Paket im pnpm-Workspace (Svelte 5, Vite, Tailwind aus `src/app.css`, `$lib` zeigt auf `src/lib`; nur UI-Bausteine, Theme und Icons, nie die DB-Schicht, geprüft von `mobile/scripts/check-bundle.mjs`), Reiter Heute, Belege, Übersicht und Mehr (Darstellung, Version) mit `svelte-spa-router`, damit die Zurück-Taste von Android die Reiter zurückgeht. `mobile/src-tauri` ist ein eigener Cargo-Workspace mit eigener `Cargo.lock` (tauri wie die Desktop-App auf 2.12.7), `gen/android` liegt im Repository, `gen/apple` erzeugt die CI (`tauri ios init` läuft nur unter macOS). Die Einschübe der Systemleisten reicht `MainActivity` an die Seite (`mobile/src/system-bars.ts`), ebenso die Farbe der Symbole in der Statusleiste, die dem Theme der App folgt. `pnpm version:set` zieht `mobile/` mit; `versionCode` rechnet Tauri aus der Version (0.29.0-rc.3 ergibt 29000, ein RC und das fertige Release haben also denselben Code). `pnpm check` prüft `mobile/` mit, `mobile.yml` baut die APK (Artefakt) und startet die App im iOS-Simulator (Bildschirmfoto als Artefakt). |
| 4.2 | **Verbindung.** Koppeln per QR-Scan oder Eingabe, Token im Schlüsselspeicher, HTTP über Rust mit Fingerabdruck oder Systemprüfung, Verbindungszustand, Hinweis bei unpassender API-Version. | Mit falschem Fingerabdruck kommt keine Verbindung zustande. **Umgesetzt:** Koppeln per QR-Code (`tauri-plugin-barcode-scanner`; die Kamera liegt hinter dem durchsichtigen Webview, darüber eine eigene Abbrechen-Schaltfläche, die Zurück-Taste von Android bricht ab) oder von Hand (Adresse, Code, Fingerabdruck). Ohne Fingerabdruck prüft die App das Zertifikat gegen die öffentlichen Wurzelzertifikate aus `webpki-roots`, nicht gegen den Zertifikatsspeicher des Systems; ein eigenes Firmen-Wurzelzertifikat reicht also nicht, dafür gibt es den Fingerabdruck. HTTP läuft in Rust (`reqwest` mit rustls und aws-lc-rs, `mobile/src-tauri/src/server.rs`); der Webview ruft benannte Befehle (`pair_from_link`, `pair_by_hand`, `connection`, `check_connection`, `unpair`) und sieht kein Token. Adresse, Fingerabdruck und Token liegen im Schlüsselspeicher (lokales Plugin `mobile/src-tauri/plugins/device`: Android Keystore mit AES-GCM, iOS-Schlüsselbund mit `AfterFirstUnlockThisDeviceOnly`). Ein Code für eine Desktop-App wird abgelehnt, die Kopplung nicht behalten. Der Client folgt keinen Weiterleitungen, spricht nur HTTPS und liest höchstens 4 MiB je Antwort; eine Adresse mit Zugangsdaten oder Fragment wird abgelehnt; unter iOS startet eine neu installierte App ungekoppelt (der Schlüsselbund überlebt das Löschen der App). Fehler kommen mit Code und deutschem Text: gesperrt, Token unbekannt, zu viele Fehlversuche mit Wartezeit, falsche API-Version mit der Seite, die zu aktualisieren ist. `cargo test` prüft gegen einen TLS-Testserver, dass ein falscher Fingerabdruck keine Verbindung bekommt; auf dem Emulator geprüft: Koppeln von Hand und per Link, falscher Fingerabdruck (der Code bleibt dabei unverbraucht), falscher Code, Code einer Desktop-App, Sperren und Entsperren am Server, Entkoppeln, Kamera-Erlaubnis und Abbrechen des Scans. Offen auf echten Geräten: einen QR-Code tatsächlich scannen, iOS-Schlüsselbund und Kamera. |
| 4.3 | **Lesen.** Übersicht, Kunden, Rechnungen, Projekte; letzter Stand bleibt offline lesbar und trägt sein Alter. | **Umgesetzt:** Reiter Übersicht mit offenen und überfälligen Rechnungen (Summe in Euro, Zahl), Zeit heute und diese Woche, Belegen „zu erfassen“; darunter Rechnungen (offen oder überfällig, Fremdwährung mit Euro-Betrag), Kunden (Suche nach Name, Nummer, Ort; Seite mit Kontakt, Adresse und offenen Rechnungen) und Projekte. Rust liest (`src/reads.rs`): Der Webview nennt eine Ressource (`overview`, `customers`, `customer` mit Kennung, `invoices` mit Filter, `projects`), keinen Pfad. Jede Antwort bleibt als Datei unter `readings/` im Cache-Ordner der App (unter Android und iOS nicht in Sicherungen); die Seite zeigt diese Kopie sofort, fragt dann den Server und nennt das Alter („Stand: vor 5 Minuten“, nach einem Tag Datum und Uhrzeit) und, wenn der Server nicht antwortet, den Grund. Einen Datensatz, den der Server nicht mehr hat (404), vergisst auch das Handy; sperrt der Server das Telefon oder kennt es nicht mehr, löscht es alle Kopien. Koppeln und Entkoppeln löschen alle Kopien zuerst; eine Antwort, die vorher losging, schreibt danach nichts mehr. Die E-Mail-Adresse geht nur als eine schlichte Adresse an die Mail-App (keine Prozent-Kodierung, keine Trenner). Anrufen, E-Mail und Route baut Rust als `tel:`, `mailto:` oder Kartensuche (Android `geo:`, iOS Apple Karten) und übergibt sie über das Geräte-Plugin an die App des Systems; der Android-Webview öffnet `tel:` nicht selbst. Geprüft mit `cargo test` (Ressourcen und Kopien, Links) und Vitest (Altersangabe), auf dem Emulator gegen einen Server mit Beispieldaten: alle Seiten, Flugmodus mit und ohne Kopie, gelöschter Kunde, Wähler, Mail und Karten öffnen sich, Entkoppeln leert `readings/`. |
| 4.4 | **Ausgangskorb und Zeit.** Timer, Einträge von Hand, Liste des Tages, Ausgangskorb mit Zuständen. | Im Flugmodus erfasste Einträge erscheinen nach dem Verbinden genau einmal. **Umgesetzt:** Reiter Heute mit dem Timer am Rechner (online stoppen), dem Timer des Handys (Projekt, Beschreibung; Stoppen legt den fertigen Eintrag in den Ausgangskorb: Uhrzeitspanne, wenn Beginn und Ende auf einem Tag des Handy-Kalenders liegen, sonst Dauer am Starttag), „Eintrag von Hand“ (Projekt, Datum, Dauer `1:30` oder `1,5`, Beschreibung) und der Liste des Tages (Einträge vom Server, dazu was noch im Ausgangskorb liegt, mit Zustand). Offene Einträge des Tages lassen sich ändern oder löschen; das geht sofort an den Server und nur online, eine unveränderte Dauer behält die Uhrzeitspanne. Den Ausgangskorb hält Rust (`src/outbox.rs`, Datei `outbox.json` im Datenordner, Timer in `phone-timer.json`): Jeder Vorgang bekommt eine UUID als `opId`, gesendet wird nacheinander in der Reihenfolge des Anlegens; eine Ablehnung (400, 409, 413, 415 mit Text des Servers) markiert den Vorgang „abgelehnt“ und es geht weiter, jeder andere Fehler beendet den Lauf, ein beim Beenden der App „wird gesendet“ gebliebener Vorgang geht beim nächsten Lauf mit derselben `opId` erneut. Ein Vorgang, der vielleicht schon angekommen ist (Zeitüberschreitung nach dem Verbindungsaufbau, verlorene Antwort, Fehlerstatus ohne Zettels eigene Fehlerantwort wie das 502 eines Proxys), lässt sich nicht mehr ändern, bis der Server antwortet; ändern geht danach online unter Heute. Verwerfen geht weiter, weil es nichts doppelt anlegt: Ist er angekommen, steht er unter Heute. Änderbar bleibt er nur, wenn der Server ihn sicher nicht aufgezeichnet hat: Der Verbindungsaufbau scheiterte, oder Zettel lehnte ihn mit eigener Fehlerantwort ab (der Server rollt vorher zurück und beantwortet eine bekannte `opId` vor jeder Prüfung als Wiederholung). Ein Sendelauf, der vor einem Entkoppeln begann, bricht danach ab (Zähler wie bei den Kopien), ein Timer trägt die `opId` seines Eintrags schon beim Start, ein neuer Eintrag eine `opId` je Formular, und `outbox.json` wird mit `fsync` geschrieben. Eine unlesbare Datei wird beiseitegelegt; ein Hinweis unter Heute bleibt, bis er bestätigt ist. Gesendet wird nach jedem neuen Vorgang, wenn die App in den Vordergrund kommt, wenn das Netz wiederkommt, und nach einem gescheiterten Lauf nach 5, 15, 30, 60, 120 und dann alle 300 Sekunden. Seite Mehr → Ausgangskorb zeigt jeden Vorgang mit Zustand und Grund einer Ablehnung; ein wartender oder abgelehnter Eintrag lässt sich ändern (neue `opId`) oder verwerfen. Der Reiter Mehr zählt, was wartet oder abgelehnt ist. Koppeln und Entkoppeln leeren Ausgangskorb und Timer (der Dialog nennt, was verloren geht); Koppeln geht nur ungekoppelt. Der Datenordner ist unter Android und iOS von Sicherungen ausgenommen. Geprüft mit `cargo test` (Vorgänge, Zustände, Timer über Mitternacht, Tage) und Vitest (Formular, Wartezeiten), auf dem Emulator gegen den Server mit Beispieldaten: im Flugmodus ein Eintrag von Hand und ein Timer, nach dem Verbinden binnen 5 s gesendet und je einmal angelegt; dieselben Vorgänge per `outbox.json` auf „wird gesendet“ zurückgesetzt und erneut gesendet ergeben `duplicate`, kein zweiter Eintrag; ein abgelehnter Vorgang zeigt den Grund, geändert geht er durch; Timer am Rechner gestoppt; Eintrag online geändert und gelöscht, offline mit Meldung abgelehnt. |
| 4.5 | **Belege.** Kamera oder Dateiwahl, Verkleinern, Einreihen, Hochladen. | Ein offline aufgenommenes Foto erscheint nach dem Verbinden in der Desktop-App unter „zu erfassen“. **Umgesetzt:** Reiter Belege mit „Foto aufnehmen“ (`<input capture>`: unter Android startet wry die Kamera-App, dafür nennt das Manifest den Intent `IMAGE_CAPTURE` unter `<queries>`; ohne Erlaubnis oder abgebrochen zeigt die Seite einen Hinweis) und „Datei wählen“ (Bilder, PDF, XML), der Zahl der Belege im Eingang am Rechner und der Liste der Belege dieses Telefons mit Zustand; wartende und abgelehnte lassen sich verwerfen. Fotos, die der Webview zeichnen kann (JPEG, PNG, WebP), werden aufrecht gedreht, auf höchstens 2500 Pixel lange Kante verkleinert und als JPEG (Qualität 0,85) ohne Metadaten der Kamera eingereiht; HEIC, TIFF, PDF und XML gehen unverändert. Der Webview übergibt die Datei in Base64-Stücken zu 3 MB an Rust (`append_receipt_part`; die IPC von Tauri unter Android kennt nur JSON) in `receipts/<opId>.part`; `queue_receipt` schreibt sie mit `fsync` fest, benennt sie in `receipts/<opId>.<ext>` um und legt den Vorgang `receipt.upload` in einem Schritt in den Ausgangskorb (`src/receipts.rs`). Gesendet wird an `POST /api/v1/receipts` mit 5 Minuten Zeitgrenze, Zeiteinträge vor Belegen; `IN_PROGRESS` gilt als „vielleicht angekommen“. Die Datei wird nach dem Senden oder Verwerfen gelöscht, was übrig bleibt (auch Teil-Dateien älter als einen Tag), räumt der nächste Sendelauf; Koppeln und Entkoppeln löschen den Ordner. Das Foto der Kamera-App im Bilderordner der App löscht das Geräte-Plugin (`discardCameraPhotos`), sobald die App ihre Kopie hat; der `FileProvider` gibt nur diesen Ordner frei. Der Server liest bei einer Wiederholung den Körper zu Ende, bevor er `duplicate` antwortet (sonst sah das Handy einen Verbindungsabbruch statt der Antwort). Geprüft mit `cargo test` (Stücke, Umbenennen, Aufräumen, Reihenfolge), Vitest (Dateiarten, Verkleinern; Server: 8 MB doppelt gesendet), auf dem Emulator gegen den Server: Kamerafoto und gewähltes Bild und PDF kommen byte-gleich bzw. verkleinert im Eingang an, ein JPEG mit EXIF-Drehung 6 aufrecht (1667 × 2500, ohne EXIF), 9 MB in drei Stücken vollständig, zwei Belege derselben Sekunde als `…-2`, bei gestopptem Server wartet der Beleg und geht nach dem Neustart von selbst, eine als HEIC getarnte Textdatei wird mit Grund abgelehnt und lässt sich verwerfen; nach jedem Senden und Verwerfen ist der Ordner der App leer; die Kamera fragt nach entzogener Erlaubnis erneut. |
| 4.6 | **Demo-Modus.** Beispieldaten auf dem Gerät, ohne Server, deutlich gekennzeichnet. | Alle Reiter sind ohne Kopplung benutzbar. |
| 4.7 | **Veröffentlichung.** Android-Signatur und APK im Release; iOS-Signatur, TestFlight, Angaben für den App Store (Datenschutzangaben: keine Erhebung durch den Hersteller). | Ein Tag-Build erzeugt APK und lädt nach TestFlight hoch. |

### Phase 5: Desktop-App als Client

Die Schnitte stehen unter „Phasen im Überblick“ und werden nach Phase 3 in Pakete zerlegt, mit dem, was Server und Handy-App bis dahin gelehrt haben. Fest steht die Reihenfolge 5a, 5c, 5b, 5d, 5e und dass „Verbunden“ bis zum Schluss hinter einem Entwicklerschalter bleibt.

## Risiken

| Risiko | Folge | Früh erkannt durch |
|---|---|---|
| `node:sqlite` in der gebündelten Node-Version nicht reif genug | Wechsel auf `better-sqlite3`, Bündeln wird aufwendiger | S1 (bestanden für Node 22.23), S4 (bestanden für Node 24.23 als eine Datei) |
| Buchführung der Migrationen von SQL-Plugin und `zettel-host` weicht ab | Backups wandern nicht zwischen lokal und Server | S3 (bestanden), Test aus 2.3; ein Update von `tauri-plugin-sql` mit neuer sqlx-Version muss `core` mitziehen |
| Kamera, Dateiwahl oder Zertifikats-Pinning in Tauri Mobile lückenhaft | Capacitor als Hülle, Oberfläche bleibt | S5 |
| Erzeugte Hüllen stolpern über nicht übertragbare Parameter oder senden am Transport vorbei | Einzelne Funktionen umbauen; Einteilung nach Typ statt Schreibweise | S2 (bestanden), Transport-Parität (1.6) |
| Seiten laden verbunden spürbar langsamer | Bündeln, einzelne Sammel-Funktionen im Kern | 5a, Messung an Übersicht und Rechnungsliste |
| Apple lehnt eine App ab, die einen eigenen Server braucht | Demo-Modus nachschärfen | 4.6, erste TestFlight-Prüfung |
| Zwei Schreiber im Begleitbetrieb | Wartezeiten bis einige Sekunden; unter Dauerlast eines Prozesses „database is locked“ beim anderen (SQLite teilt die Sperre nicht gerecht zu). Der Server zieht in v1 keine Nummern | S1, Regel in 3.6 |
| Umfang von Phase 5 | „Verbunden“ rutscht hinter 0.31 | Zerlegung nach Phase 3 |

## Spike-Ergebnisse

Gelaufen am 2026-12-05 in einem Linux-Container (x86_64, vier Kerne), Node 22.23.5, Rust 1.97, `release/v0.30` mit Schema 53. Der Code liegt auf den genannten Branches und wird nicht gemergt. Was die Tauri-App selbst betrifft, ist ohne Fenster geprüft: Das echte SQL-Plugin lief in Tauris Mock-Laufzeit, die Oberfläche im Browser. Nicht geprüft sind der Start der gebauten Desktop-App, `pnpm tauri:build` mit Workspace sowie Windows und macOS.

**S1, Kern auf Node und zwei Schreiber: bestanden mit Auflage** (`spike/s1-node-sqlite`). Geprüft: `src/lib/db` unverändert, gebündelt mit Vite 8 für Node (`ssr.noExternal`, `client.ts` per `resolveId` gegen einen Treiber auf `node:sqlite` getauscht; 347 kB, kein Tauri-Code im Bündel), gegen eine echte Datei mit allen 53 Migrationen. Jeder Aufruf läuft in `BEGIN IMMEDIATE … COMMIT`, Aufrufe nacheinander. Zeiteinträge anlegen und löschen, Timer starten und stoppen, Rechnungen anlegen und ausstellen, Rechnungs- und Zeitliste: 9087 Aufrufe in 30 s, ein absichtlich scheiternder Aufruf hinterlässt nichts, danach `integrity_check` ok, keine verletzten Fremdschlüssel, keine doppelte Nummer, je ausgestellter Rechnung ein Siegel. Zweiter Schreiber war ein Rust-Programm mit genau der Verbindung des Plugins: `tauri-plugin-sql` 2.6.0 öffnet `Pool::<Sqlite>::connect(url)` mit sqlx 0.8.6 und dessen Vorgaben, also Wartezeit (`busy_timeout`) 5 s, `foreign_keys = ON`, bis zu zehn Verbindungen, jede Anweisung im Autocommit, und setzt den **Journal-Modus nicht**: Eine schon vorhandene Datei behält ihren Modus. *Korrektur (2.3):* Eine **neue** Datei legt das Plugin über sqlx' `create_database` an, und das setzt `wal` (`CREATE_DB_WAL`, Vorgabe an); eine frische Desktop-Installation läuft also in `wal`. Die Messungen unten liefen mit vorhandenen Dateien in beiden Modi. Ergebnis bei realistischer Last (Node mit 50 bis 200 ms Pause je Runde aus acht Aufrufen, App mit ein bis vier gleichzeitigen Aufgaben, je 20 s): kein Fehler, längstes Warten 1,5 s auf Node-Seite und 3,6 s für eine App-Runde aus drei Anweisungen im Modus `delete`, 0,2 s und 2,1 s im Modus `wal`. Unter Dauerlast (Node ohne Pause) dagegen verhungert die App in beiden Modi: 21 von 28 Runden scheitern nach 5 s mit „database is locked“, während Node im Mittel 0,03 ms wartet. SQLite teilt die Sperre nicht gerecht zu. **Was sich ändert:** Der Node-Treiber setzt die Wartezeit ausdrücklich (Vorgabe in `node:sqlite` ist 0) und `defensive` ausdrücklich (Vorgabe kippt mit Node 24.14); der Server hält die Sperre nicht am Stück (Regel in 3.6); den Journal-Modus stellt der Server nie um, weil ein Wechsel die Datei der Desktop-App dauerhaft umstellt (neue Dateien der App sind `wal`, ältere oder per Kopie entstandene können `delete` sein). Im eigenen Datenverzeichnis legt `zettel-host migrate` die Datei mit `wal` an, und dabei bleibt es (3.1).

**S2, erzeugte Hülle: bestanden** (`spike/s2-core-rpc`). Geprüft: ein Vite-Plugin erzeugt aus einer Kern-Liste (`time-entries`, `projects`, `queries`, `time-billing`) Hüllen; Importe aus der Oberfläche landen bei der Hülle, die je nach Schalter direkt aufruft, über `POST /rpc` sendet oder (für Tests) Argumente und Ergebnis durch `devalue` 6.0.4 schickt. Ein Node-Server baut seine Aufruftabelle (34 Funktionen) aus derselben Liste, der Fingerabdruck ist SHA-256 aus sortierter Funktionsliste, Schema und Version. Die Route `TimeTracking.svelte` lief **unverändert** im Browser gegen den Server: drei Aufrufe beim Laden, „Timer starten“ per Klick legt den Eintrag in der Server-Datenbank an. Ein ausgelassenes Argument kommt als `undefined` an und bekommt den Vorgabewert, der deutsche Fehlertext kommt an, `db/client.execute` wird als unbekannte Funktion abgelehnt, ein falscher Fingerabdruck gibt 409. Die DB-Tests von `time-entries`, `time-billing`, `time-release` und `project-overview` liefen durch Kodieren und Dekodieren: 87 von 87 grün. Zwei Funde: Ein Generator, der nach Schreibweise einteilt (`async` oder Rückgabetyp `Promise<…>`), schickt vier Funktionen am Transport vorbei, den Alias `markSent` (= `issueInvoice`) und die Pfeilfunktionen `getInvoiceYears`, `getOfferYears`, `getExpenseYears`; mit dem Typprüfer sind es über ganz `src/lib/db` 214 sendepflichtige Funktionen, 59 synchrone und 21 Werte, in 1,5 s ermittelt. Und ein Test, der selbst ein Kern-Modul ersetzt (`vi.mock("./queries")`), verträgt sich nicht mit der Hülle: Mit der ganzen Suite durch die Hüllen scheitern genau diese acht Testdateien (52 von 3465 Tests), alle anderen sind grün. **Was sich ändert:** Einteilung nach Typ (Abschnitt „Kern-API“), `devalue` ist gesetzt (Abschnitt „Kern-RPC“), der zweite Testlauf in 1.6 nimmt nur Tests, die `./client` ersetzen.

**S3, Rust ohne Tauri und Migrationen: bestanden** (`spike/s3-rust-core`). Geprüft: `src-tauri` als Workspace mit `core` und `host`; `zettel-core` hängt nicht von Tauri ab (serde, sqlx 0.8.6, tokio). `list_inbox` und die Migrations-Registrierung liegen in `core`, der Tauri-Command und `build_migrations()` der App sind dünne Hüllen darüber. `zettel-host serve --documents <dir>` beantwortet `list_inbox` als JSON-Zeile, unbekannte Commands und kaputtes JSON mit Fehler; `zettel-host migrate <db>` bringt eine leere Datei in 0,7 s auf Schema 53, ein zweiter Lauf wendet nichts an; das Release-Binary ist 2,0 MB groß (Linux). Tests mit dem echten `tauri-plugin-sql` in Tauris Mock-Laufzeit (Plugin-Konfiguration `preload`, derselbe Weg aus Verbinden und `Migrator` wie beim Laden aus dem Fenster): Eine vom Host migrierte Datei ist nach dem Öffnen unverändert (`_sqlx_migrations` mit Version, Zeitpunkt, Erfolg und Prüfsumme, `user_version`, Schema); zur Kontrolle migriert das Plugin eine leere Datei vollständig; umgekehrt findet der Host auf einer vom Plugin migrierten Datei nichts zu tun; eine verfälschte Prüfsumme lässt den Start mit „migration 7 was previously applied but has been modified“ scheitern. `cargo clippy --workspace --all-targets -D warnings` und `cargo test --workspace --lib` (190 Tests) grün. Funde: Der Python-Sidecar ist keine Schleife, sondern ein Prozess je Anfrage; die Felder von sqlx' `Migrator` sind ausdrücklich nicht stabil, daher `Migrator::new` mit eigener `MigrationSource` wie im Plugin; `cargo test --lib` in der CI prüft in einem Workspace nur das Wurzelpaket. **Was sich ändert:** Beschreibung von `zettel-host` (Abschnitt „Host-API“), Pakete 2.1 bis 2.3.

**S4, Server als eine Datei: bestanden** (`spike/s4-node-sea`). Geprüft: der ganze Kern (alle 74 Module aus `CORE_MODULES`, 406 Funktionen) samt Einstieg mit Vite 8 zu einer CommonJS-Datei gebündelt (607 kB, kein Tauri-Code; `host.ts` gegen einen Ersatz getauscht, der `host.call` als JSON-Zeile an `zettel-host serve` schickt), daraus mit Node 24.23.0 eine Single Executable Application (`--experimental-sea-config`, `postject`; macOS: Signatur entfernen, Segment `NODE_SEA`, danach ad hoc signieren). Die Datei läuft ohne installiertes Node (unter Linux mit leerer Umgebung geprüft), legt über den echten Kern einen Kunden an, liest Kunden- und Rechnungsliste in `BEGIN IMMEDIATE … COMMIT`, fragt den Eingangsordner über `zettel-host` ab und beantwortet als HTTP-Server eine Anfrage. Die Datenbank legt vorher `zettel-host migrate` an (Schema 53, `wal`). `node:sqlite` gibt in 24.23 keine `ExperimentalWarning` mehr aus (stderr leer). Gemessen auf den GitHub-Runnern, je 20 Starts (Prozessstart bis Ende inklusive Start von `zettel-host`, einem Schreib- und drei Leseaufrufen; Median, in Klammern erster Start):

| System | Datei | `zettel-host` | Start bis Ende | davon im Skript | bis HTTP bereit | Migration neu |
|---|---|---|---|---|---|---|
| Linux x64 (ubuntu-22.04) | 121,7 MB | 3,3 MB | 71 ms (79) | 12 ms | 67 ms | 359 ms |
| macOS arm64 (macos-15) | 117,5 MB | 2,9 MB | 88 ms (137) | 11 ms | 86 ms | 210 ms |
| Windows x64 (windows-latest) | 87,5 MB | 3,0 MB | 109 ms (125) | 19 ms | 105 ms | 281 ms |

Die Datei ist fast genau das Node-Programm (das Bündel macht 0,6 MB aus); gepackt sind es unter Linux 41,6 MB (gzip -9) bzw. 28,6 MB (xz). Funde: Auf Windows lag der `host.ts`-Ersatz zuerst zweimal im Bündel, weil Vite Pfade mit `\` und `/` als zwei Module zählt; `server/` muss den Tausch mit normalisierten Pfaden machen (in 3.x). `postject` macht die Authenticode-Signatur von `node.exe` ungültig („signature seems corrupted“) und auf macOS bleibt nur eine Ad-hoc-Signatur: Für die Auslieferung muss die Datei unter Windows neu signiert (oder als unsigniert mit SmartScreen-Hinweis ausgeliefert) und unter macOS mit Developer ID signiert und notarisiert werden; ein Start nach Download (Gatekeeper, SmartScreen) ist nicht geprüft, nur auf den Runnern. Nicht geprüft: Container-Image und macOS Intel. **Was sich ändert:** nichts an den Entscheidungen; 3.7 nimmt die Signatur der Server-Datei auf beiden Systemen in seine Schritte auf, und `server/` setzt Node 24 voraus (CI läuft schon darauf).

**S5, Tauri Mobile: auf dem Android-Emulator bestanden, iPhone und echtes Gerät offen** (`spike/s5-tauri-mobile`, Ergebnisse auch in `mobile/SPIKE-S5.md` dort). Gebaut unter Windows mit tauri-cli 2.12.6 und tauri 2.12.7 (Android-Projekt: AGP 9.3.1, Gradle 9.6.1, `compileSdk` 37, NDK 30, JDK 17), geprüft auf einem Android-15-Emulator (x86_64) gegen einen Zettel Server mit selbst signiertem Zertifikat. Foto aufnehmen und Bild aus der Systemauswahl: bestanden, beide landen als `Handy … .jpg` in `Eingang/`; nur mit passendem Fingerabdruck: bestanden (rustls mit eigenem `ServerCertVerifier` über SHA-256 des DER, ein falscher Fingerabdruck bricht im Handshake ab); Daten überleben `force-stop` und einen Kaltstart des Emulators: bestanden; Token im Schlüsselspeicher: bestanden mit Einschränkung (AES-256-GCM-Schlüssel im Android Keystore, in den Einstellungen der App nur IV und Chiffrat; der Emulator meldet Sicherheitsstufe Software, TEE oder StrongBox zeigt erst ein Gerät). Funde: `<input type="file">` öffnet in der Android-WebView nur die Fotoauswahl, und das gewählte Bild ist danach nicht lesbar (`NotReadableError`); Fotos werden deshalb nativ aufgenommen oder gewählt, in den Cache der App gelegt und aus Rust hochgeladen (Kotlin-Plugin, iOS braucht das Gegenstück in Swift). Die App zeichnet ab Android 15 unter die Systemleisten, und die WebView des Emulators (Chrome 124) meldet für die Navigationsleiste kein `safe-area-inset-bottom`. `tauri android build` verlinkt die Bibliothek per Symlink und scheitert unter Windows ohne Entwicklermodus (Ausweg: kopieren und `gradlew … -x rustBuild…`; Linux und macOS betrifft das nicht). `rustls::crypto::ring::default_provider` ist veraltet. **Was sich ändert:** Die Hülle bleibt Tauri Mobile (der Ausweg Capacitor ist nicht nötig); natives Aufnehmen und Wählen gehört in 4.5, Einschübe der Systemleisten in 4.1. Offen bleibt alles, was nur ein iPhone oder ein echtes Gerät zeigt: Kamera, Keychain und Pinning unter iOS, Schlüsselspeicher in Hardware.

Phase 1 braucht S1 und S2; beide sind bestanden.

## Windows-Prüfung nach Phase 2

Am 2026-12-05 auf Windows 11 (Node 26, Rust stable) mit `release/v0.30` nach #261. Geprüft:

- **Build:** `pnpm tauri:build` baut Sidecar, CLI, App und den NSIS-Installer. Lokal scheitern nur zwei bekannte Schritte: MSI kann keine Version mit `-rc`, und ohne `TAURI_SIGNING_PRIVATE_KEY` entstehen keine Update-Signaturen.
- **Start mit echten Daten:** Die Release-App lief mit dem echten Identifier gegen Kopien der Datenbanken des Maintainers (Mandant mit Schema 51 und Journal `delete`, Standard-DB mit `wal`); die Originale blieben unberührt. Migrationen 52 und 53 liefen über die Registrierung in `zettel-core`, die Zeilen 1 bis 51 in `_sqlx_migrations` blieben byte-gleich, `integrity_check` und Fremdschlüssel ok, die Siegelkette intakt. Die Mandanten-Auflösung über den festen Identifier (`active_custom_db_url_static`) und den Dokumente-Ordner (OneDrive) stimmt. Alle 45 Routen laden ohne Fehler in der Konsole, das Blatt rendert, PDF-Vorschau, Validator, ERiC-Status und CLI-Pfad antworten.
- **Dev-Modus:** `pnpm tauri dev` (eigener Identifier) mit PDF erzeugen, PDF-Versionen, KoSIT-Prüfung, Eingangsordner, Beleg-, Vorgangs- und Protokoll-Import, ZUGFeRD-Auslesen und Wechselkurs über `host.call`.
- **Suite:** `pnpm check`, `pnpm test` (gleiche Zahlen wie die Linux-CI, `transport` mit 59 Dateien), `cargo fmt`, `clippy`, `cargo test --workspace`, `pytest`. Jede Wächter-Regel einmal gebrochen: Der zuständige Test schlägt an.

Funde und Korrekturen: Die Testbinaries der App scheiterten mit `STATUS_ENTRYPOINT_NOT_FOUND` (Mock-Laufzeit aus 2.3 braucht Common Controls v6, jetzt per Manifest für alle Ziele), der Wächter gegen synchrone Kern-Exporte war unter Windows wirkungslos (Pfade mit `\` gegen `/`), ein Test von `zettel-host` verglich Pfade mit `/` (alle drei #262). Unabhängig von Phase 1 und 2: Der eingefrorene Sidecar brauchte unter Windows 30 bis 40 Sekunden je Aufruf, weil Windows die exe bei jedem Modul-Import neu prüfte (#263). Die CI läuft nur unter Linux und sieht solche Fehler nicht.
