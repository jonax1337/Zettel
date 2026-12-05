# Zettel Server und Mobile-App: Plan

Stand 2026-12-05. Entschieden ist: Der Server wird jetzt gebaut, nicht erst nach 1.0, und es gibt eine App fürs Handy für Belege und Zeiterfassung. Alles Weitere in diesem Dokument ist Vorschlag, bis es unter „Offene Entscheidungen“ abgehakt ist.

## Zielbild

```
Handy (Svelte-App)                        Rechner
┌──────────────────────┐   HTTPS    ┌──────────────────────────────────┐
│ Beleg aufnehmen      │ ─────────► │ zettel-server (Node)             │
│ Zeit erfassen, Timer │  /api/v1   │   src/lib (dieselbe Fachlogik)   │
│ Übersicht (lesen)    │ ◄───────── │   node:sqlite ──► zettel.db ◄──┐ │
│ Ausgangskorb offline │            │   Dateien ──► <Dokumente>/Zettel│ │
└──────────────────────┘            │ Desktop-App (Tauri, wie heute) ─┘ │
                                    └──────────────────────────────────┘
```

- **Begleitserver zuerst.** Der Server läuft auf dem Rechner, auf dem auch die Desktop-App läuft, und arbeitet auf derselben Datenbankdatei. Die Desktop-App startet ihn auf Wunsch („Handy verbinden“) und bleibt selbst, was sie ist: Doppelklick, direkt auf SQLite. Einen zweiten Schreiber neben der App gibt es mit der CLI schon heute.
- **Eine Quelle, kein Abgleich.** Das Handy hält keine Kopie der Datenbank. Es liest über die API und legt Neues (Belegfotos, Zeiteinträge) in einen Ausgangskorb, der hochgeladen wird, sobald der Server erreichbar ist. Rechnungsnummern, Siegel und Änderungsprotokoll entstehen nur auf dem Rechner.
- **Der zentrale Server kommt danach.** Derselbe Server ohne Desktop-App auf NAS oder VPS, mit der Desktop-App als Client, ist Phase 6. Bis dahin wird nichts gebaut, was dem im Weg steht (schmale API, Logik in `src/lib`, kein SQL über das Netz).

## Was das Handy kann

| Funktion | v1 | Offline | Bemerkung |
|---|---|---|---|
| Beleg fotografieren oder Datei wählen | ja | ja (Ausgangskorb) | Landet in `Eingang/`; erfasst wird wie bisher am Rechner, dort liest auch die Texterkennung des Betriebssystems. |
| Timer starten und stoppen | ja | ja | Ein auf dem Handy gestarteter Timer lebt auf dem Handy und wird beim Stoppen als fertiger Eintrag hochgeladen. Ein am Rechner laufender Timer wird angezeigt und lässt sich online stoppen. |
| Zeiteintrag von Hand, Projekt wählen | ja | ja | Projekte liegen als Lesekopie auf dem Handy. Ändern und Löschen nur online und nur für nicht abgerechnete Einträge (das prüft die vorhandene Logik). |
| Übersicht: offene und überfällige Rechnungen, Zeit heute und diese Woche, Belege „zu erfassen“ | ja | letzter Stand | Überfällig nach derselben Definition wie die Seitenleiste. |
| Kunden nachschlagen (Kontakt, Adresse, offene Rechnungen) | ja | letzter Stand | Anrufen und Navigation über das Handy. |
| Rechnungs-PDF ansehen und teilen | v1.1 | nein | Server liefert die Datei aus dem Dokumente-Root. |
| Zahlung vermerken | v1.1 | nein | `markPaid`; lädt den Überfällig-Zähler neu. |
| Fahrten und Pauschalen (Kilometer, Verpflegung, Homeoffice-Tag) | später | ja | Passt gut aufs Handy, braucht aber eigene Formulare. |
| Beleg auf dem Handy fertig erfassen (Betrag, Kategorie) | später | nein | Zieht eine `EX-`Nummer und verschiebt Dateien; erst, wenn Nummernvergabe mit zwei Schreibern geprüft ist. |
| Rechnungen schreiben und ausstellen, Meldungen, Bank, Einstellungen, Backup | nein | | Bleibt am Rechner. |

## Technik

### Server: TypeScript auf Node, im Repo unter `server/`

- Importiert die Fachlogik aus `src/lib` und baut mit Vite (wegen `$lib`-Alias). Keine Logik wird kopiert; CLI-artige Spiegel wie in `cli/zettel.py` entstehen nicht.
- Datenbank über `node:sqlite`, das die Tests schon nutzen (`src/lib/db/sqlite-test-db.ts`). Vorteil gegenüber `better-sqlite3`: kein natives Modul, das Bündeln zu einer Datei bleibt einfach. Reifegrad in der gebündelten Node-Version im Spike prüfen.
- Schreibzugriffe laufen im Server nacheinander (eine Warteschlange) und je Vorgang in einer Transaktion (`BEGIN IMMEDIATE`). Das geht, weil der Server ein Prozess mit einer Verbindung ist; die Desktop-App kann das mit dem Pool des SQL-Plugins nicht und braucht es nicht.
- Der Server migriert in dieser Ausbaustufe nicht. Er prüft `user_version` gegen `CURRENT_DB_SCHEMA_VERSION` und verweigert sonst den Dienst, wie die CLI mit `EXPECTED_SCHEMA`. Migrationen macht weiter die Desktop-App.
- Pfade bekommt er als Argumente (`--db`, `--documents`, `--state-dir`, `--port`) von der Desktop-App. Damit entsteht keine dritte Nachbildung von Mandanten- und Sandbox-Auflösung neben Rust und CLI. Wechselt der Mandant, startet die App ohnehin neu und mit ihr der Server.
- API: `/api/v1`, JSON, zweckgebaute Endpunkte, die dieselben Funktionen aufrufen wie die Routen der Desktop-App (`listTimeEntries`, `createTimeEntry`, `startTimer`, `stopTimer`, …). Kein generisches SQL und kein generisches RPC über das Netz. Fehlertexte über `errorMessage()`.
- Python-Sidecar und Validator braucht v1 nicht. Wenn der Server später PDFs erzeugt, startet er den Sidecar als Prozess wie Rust heute.

### Genau-einmal für den Ausgangskorb

Jeder Vorgang vom Handy trägt eine auf dem Handy erzeugte UUID. Der Server schreibt sie in derselben Transaktion wie den Vorgang in eine Tabelle `client_ops (op_id, device_id, kind, result_id, created_at)` und beantwortet eine Wiederholung mit dem gespeicherten Ergebnis. Ein doppelt hochgeladener Zeiteintrag wäre eine doppelt abgerechnete Stunde, deshalb die Tabelle in der Datenbank statt einer Datei daneben (die Lösung der CLI, mit der bekannten Lücke zwischen Commit und Datei).

Das ist eine Migration mit allen fünf Sync-Punkten. Die Tabelle ist nicht auditiert und nicht Teil des Betriebsprüfungs-Exports; „Daten löschen“ (`danger.ts`) leert sie.

### Sicherheit

- **Aus, bis der Nutzer es einschaltet.** Ohne „Handy verbinden“ lauscht nichts. Das bleibt die Antwort auf „kein Server“ in `PRIVACY.md` und `SECURITY.md`: Es gibt weiterhin keinen Dienst des Herstellers; der Server ist der eigene Rechner.
- **Koppeln per QR-Code.** Die Desktop-App zeigt Adresse, Einmal-Code und den Fingerabdruck des Server-Zertifikats. Das Handy erhält ein Geräte-Token (zufällig, serverseitig nur als Hash gespeichert). Geräte stehen in den Einstellungen und lassen sich einzeln sperren. Tokens liegen in einer Datei im `--state-dir`, nicht in der Datenbank, damit sie nicht in Backups und Exporte geraten.
- **TLS immer.** Der Server erzeugt beim ersten Start ein selbst signiertes Zertifikat; die App vertraut genau diesem Fingerabdruck aus dem QR-Code. Finanzdaten und Token gehen nie im Klartext durchs WLAN.
- **Schmale Rechte.** Die API kann in v1 nichts löschen außer eigenen, nicht abgerechneten Zeiteinträgen, nichts ausstellen und keine Einstellungen ändern. Uploads: Größenlimit, Endung und Dateisignatur gegen die Liste aus `inbox.rs`, Dateiname wird vom Server vergeben. Kopplungsversuche sind begrenzt.
- **Von unterwegs** erreicht man den Rechner nur über ein eigenes VPN (zum Beispiel Tailscale oder WireGuard der Fritzbox). Zettel baut keinen Relay-Dienst und empfiehlt keine Portfreigabe. Ohne VPN sammelt der Ausgangskorb, bis das Handy wieder im Heimnetz ist.

### Mobile-App: Svelte unter `mobile/`, verpackt mit Tauri Mobile

- Eigene kleine Svelte-5-App mit eigenem Einstieg, nicht die Desktop-Oberfläche verkleinert. Sie nutzt `src/lib/ui`, die Theme-Tokens und die Helfer für Geld, Datum und Dauer weiter.
- **Hülle: Tauri Mobile, Android zuerst.** Korrektur zur ersten Einschätzung („PWA zuerst“): Ein Ausgangskorb, der offline funktioniert, braucht im Browser einen Service Worker und damit HTTPS mit einem Zertifikat, dem das Handy von sich aus vertraut. Ein Rechner im Heimnetz hat das nicht. In der Tauri-Hülle liegt die Oberfläche in der App, offline geht ohne Service Worker, und die Verbindung läuft über Rust mit dem gepinnten Zertifikat aus dem QR-Code.
- Im Browser läuft dieselbe Oberfläche weiter, ausgeliefert vom Server: für die Entwicklung und als Weg für alle, deren Server ein echtes Zertifikat hat (eigene Domain, Tailscale).
- **Verteilung:** Android als signierte APK im GitHub-Release, ohne Store. iOS braucht das Apple-Entwicklerkonto (99 $ im Jahr) und einen Mac zum Bauen; das hängt an der vertagten Entscheidung „Kostenpflichtiges“ in der Roadmap.
- Die App hat keinen eigenen Updater. `/api/v1/meta` nennt App-, Schema- und API-Version; passt die API-Version nicht, sagt die App, welche Seite zu aktualisieren ist.

### Desktop-App

- Neu: `src-tauri/src/server.rs` startet und beendet den gebündelten `zettel-server` (Muster wie `sidecar.rs`), eine Einstellungsseite „Handy verbinden“ (`SETTINGS_PAGES` in `navigation.ts`) mit Schalter, QR-Code und Geräteliste.
- Meldet der Server eine Änderung (eine Zeile auf stdout), gibt Rust ein Ereignis an das Fenster, und offene Listen laden neu. Bis das gebaut ist, sieht die App Neues beim nächsten Seitenwechsel; den Eingangsordner liest sie schon bei Fensterfokus.
- Bündeln: Node als eine ausführbare Datei, Resource in `tauri.bundle.conf.json` (nicht in `tauri.conf.json`), Build-Schritt neben `scripts/build-bundled-python.mjs`, CI-Schritt in `build.yml`. Das ist nach Python und der JRE die dritte mitgelieferte Laufzeit; Größe im Spike messen.

## Phasen

Jede Phase ist für sich auslieferbar und lässt die Desktop-App in jedem Zwischenstand unverändert benutzbar.

**Phase 0: Festhalten und drei Spikes** (klein)
1. Roadmap, `CLAUDE.md` („Keine Backend-HTTP-Server“ bekommt die Ausnahme `server/`) und dieses Dokument.
2. Spike Datenbank: `src/lib/db` auf Node gegen eine echte DB-Datei, während die Desktop-App läuft. Journal-Modus und Wartezeit des SQL-Plugins feststellen, parallele Schreiblast testen.
3. Spike Bündel: Node mit `node:sqlite` als eine Datei auf Windows, macOS, Linux; Größe und Startzeit.
4. Spike Android: Tauri-Mobile-Hülle mit Kamera-Aufnahme, HTTPS gegen ein gepinntes selbst signiertes Zertifikat, Daten überleben App-Neustart.

Kippt ein Spike, ändert sich die Technik, nicht das Zielbild (Ausweichwege: `better-sqlite3`; Capacitor statt Tauri Mobile).

**Phase 1: Fachlogik läuft ohne Fenster** (mittel, kein sichtbares Verhalten)
- `src/lib/db/client.ts` wird zur Schnittstelle mit eingehängtem Treiber; der Tauri-Treiber zieht in eine eigene Datei, die nur die Desktop-App lädt. Die Tests mocken weiter `./client`.
- Node-Treiber aus `sqlite-test-db.ts` herausziehen (mit Schreib-Warteschlange und Transaktion).
- Wächter-Test nach dem Muster von `route-lint.test.ts`: Was vom Server-Einstieg aus erreichbar ist, importiert kein `@tauri-apps/*`, keine `.svelte`-Datei und fasst `window`, `localStorage`, `navigator` nicht an. Die Fundstellen bereinigen (heute unter anderem `utils/platform.ts`, `utils/sort.ts`).

**Phase 2: Server v1** (groß)
- `server/`: HTTP, TLS, Koppeln, Geräte, `/api/v1/meta`, Schema-Prüfung.
- Endpunkte: Projekte (lesen), Zeiteinträge (lesen, anlegen, ändern, löschen), Timer (Stand, stoppen), Beleg-Upload nach `Eingang/` (Namensregeln aus `inbox.rs` in TypeScript, gemeinsame Testfälle als Fixture für Rust und Vitest), Übersicht, Rechnungen und Kunden (lesen).
- Migration `client_ops`.
- Tests: Vitest gegen echtes SQLite auf HTTP-Ebene, inklusive Wiederholung desselben Vorgangs, gesperrtem Gerät, falscher Schema-Version.
- Zeitzone: Der Server rechnet Tagesgrenzen in der Zeitzone des Rechners (wie die Desktop-App); das Handy schickt Zeitpunkte als Unix-Zeit und Kalendertage als Datum.

**Phase 3: Desktop-Integration** (mittel)
- `server.rs`, Einstellungsseite, Bündel und CI, Änderungsereignis.
- Doku: `PRIVACY.md`, `SECURITY.md` (Bedrohungsmodell: Netzwerkdienst, Kopplung, Token), `README.md`, `COMPLIANCE.md`, `docs/verfahrensdokumentation.md` (Systembeschreibung und mobiles Erfassen von Belegen als Eingangsweg).

**Phase 4: Mobile-App v1** (groß)
- `mobile/`: Koppeln, Heute (Timer, Einträge), Beleg aufnehmen, Ausgangskorb mit sichtbarem Zustand je Vorgang, Übersicht, Kunden.
- Fotos werden auf dem Handy zu JPEG mit begrenzter Kantenlänge verkleinert; ein Foto ist ein Beleg.
- Android-Hülle, signierte APK im Release.

**Phase 5: Ausbau** (je klein bis mittel, Reihenfolge nach Bedarf)
- PDF ansehen und teilen, Zahlung vermerken.
- Fahrten und Pauschalen.
- Mehrseitige Belege als ein PDF.
- Beleg auf dem Handy fertig erfassen (setzt geprüfte Nummernvergabe mit zwei Schreibern voraus).
- Server ohne offenes Fenster (Autostart oder Tray), iOS.

**Phase 6: Zentraler Server** (eigene Entscheidung, groß)
- `zettel-server` ohne Desktop-App auf NAS oder VPS: migriert selbst, eigene Backups, Sidecar und Validator daneben.
- Desktop-App im Modus „verbunden“: Die Routen sprechen mit der API statt mit SQLite. Das ist der eigentliche Umbau (alle Routen, rund 50 Tauri-Commands) und der Grund, warum er nicht am Anfang steht.

## Was sich an den Regeln ändert

| Heute | Danach |
|---|---|
| „Keine Backend-HTTP-Server“ (`CLAUDE.md`) | Die Desktop-App braucht weiterhin keinen. Einziger HTTP-Dienst ist `server/`, ausgeschaltet bis zur Kopplung. |
| „Es gibt keinen Server, der Daten empfangen könnte“ (`PRIVACY.md`, `README.md`) | Es gibt keinen Dienst des Herstellers. Der optionale Server läuft auf dem eigenen Rechner und spricht nur mit gekoppelten Geräten. |
| Server „nach 1.0“ (Roadmap) | Begleitserver und Mobile-App jetzt, parallel zu den Arbeitspaketen; zentraler Server weiter nach 1.0. |
| Zwei Schreiber: App und CLI | Drei: App, CLI, Server. Der Server zieht in v1 keine Nummern. |
| Logik-Änderungen an zwei Stellen (App, CLI) | Bleibt bei zwei: Der Server benutzt die Logik der App. |

## Offene Entscheidungen

1. **Begleitserver zuerst** (Vorschlag) oder gleich der zentrale Server? Der zentrale Server macht das Handy überall erreichbar, verlangt aber den Umbau aus Phase 6 vor der ersten nutzbaren App.
2. **Welches Handy?** Android geht ohne Kosten (APK). Für iOS ist das Apple-Konto nötig; ohne bleibt dort nur der Browser-Weg mit eigenem Zertifikat.
3. **`client_ops` als Migration** (Vorschlag) oder Datei neben der Datenbank wie bei der CLI?
4. **Dritte Laufzeit im Installer** (Node neben Python und JRE): annehmen, oder den Server als getrennten Download anbieten?
