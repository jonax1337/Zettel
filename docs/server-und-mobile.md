# Zettel Server und Mobile-App: Plan

Stand 2026-12-05. Entschieden ist:

- Der Server wird jetzt gebaut, nicht erst nach 1.0, und es gibt eine App fürs Handy für Belege und Zeiterfassung.
- Der Server ist ein eigener Download, nicht Teil des Desktop-Installers.
- Wie der Server erreichbar wird (Heimnetz, VPN, öffentlich im Web), entscheidet und verantwortet, wer ihn betreibt.
- Die App gibt es für Android und iOS.

Alles Weitere in diesem Dokument ist Vorschlag, bis es unter „Offene Entscheidungen“ abgehakt ist.

## Zielbild

```
Handy (Svelte-App)                        Rechner
┌──────────────────────┐   HTTPS    ┌──────────────────────────────────┐
│ Beleg aufnehmen      │ ─────────► │ zettel-server (Node)             │
│ Zeit erfassen, Timer │  /api/v1   │   src/lib (dieselbe Fachlogik)   │
│ Übersicht (lesen)    │ ◄───────── │   node:sqlite ──► zettel.db ◄──┐ │
│ Ausgangskorb offline │            │   Dateien ──► <Dokumente>/Zettel│ │
└──────────────────────┘            │ (eigener Download)              │ │
                                    │ Desktop-App (Tauri, wie heute) ─┘ │
                                    └──────────────────────────────────┘
```

- **Begleitserver zuerst.** Der Server läuft auf dem Rechner, auf dem die Zettel-Datenbank liegt, und arbeitet auf derselben Datei wie die Desktop-App. Er wird getrennt heruntergeladen und gestartet; die Desktop-App bringt ihn nicht mit, startet ihn nicht und bleibt, was sie ist: Doppelklick, direkt auf SQLite. Einen zweiten Schreiber neben der App gibt es mit der CLI schon heute.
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
- Welche Datenbank und welcher Dokumente-Root aktiv sind, liest er aus einer kleinen Datei, die die Desktop-App bei jedem Start und bei jedem Wechsel von Mandant oder Sandbox ins App-Datenverzeichnis schreibt (`active.json`). Quelle bleibt damit Rust (`tenants.rs`); es entsteht keine dritte Nachbildung der Auflösung neben Rust und CLI. Ändert sich die Datei, wechselt der Server mit. `--db` und `--documents` übersteuern das für den Betrieb ohne Desktop-App.
- API: `/api/v1`, JSON, zweckgebaute Endpunkte, die dieselben Funktionen aufrufen wie die Routen der Desktop-App (`listTimeEntries`, `createTimeEntry`, `startTimer`, `stopTimer`, …). Kein generisches SQL und kein generisches RPC über das Netz. Fehlertexte über `errorMessage()`.
- Python-Sidecar und Validator braucht v1 nicht. Wenn der Server später PDFs erzeugt, startet er den Sidecar als Prozess wie Rust heute.

### Genau-einmal für den Ausgangskorb

Jeder Vorgang vom Handy trägt eine auf dem Handy erzeugte UUID. Der Server schreibt sie in derselben Transaktion wie den Vorgang in eine Tabelle `client_ops (op_id, device_id, kind, result_id, created_at)` und beantwortet eine Wiederholung mit dem gespeicherten Ergebnis. Ein doppelt hochgeladener Zeiteintrag wäre eine doppelt abgerechnete Stunde, deshalb die Tabelle in der Datenbank statt einer Datei daneben (die Lösung der CLI, mit der bekannten Lücke zwischen Commit und Datei).

Das ist eine Migration mit allen fünf Sync-Punkten. Die Tabelle ist nicht auditiert und nicht Teil des Betriebsprüfungs-Exports; „Daten löschen“ (`danger.ts`) leert sie.

### Sicherheit

Der Server kann im öffentlichen Netz stehen. Er wird deshalb so gebaut, als stünde er dort, auch wenn die meisten ihn im Heimnetz betreiben.

- **Nichts ohne Token.** Jeder Endpunkt außer Kopplung und einer Versionsauskunft ohne Daten verlangt ein Geräte-Token. Es gibt kein Benutzerkonto und kein Passwort.
- **Koppeln nur vom Rechner aus.** Eine Verwaltungsseite, die ausschließlich auf `127.0.0.1` antwortet, zeigt den QR-Code mit Adresse, Einmal-Code (kurze Gültigkeit, nur auf Anforderung erzeugt) und Zertifikats-Fingerabdruck; `zettel-server pair` zeigt dasselbe im Terminal. Das Handy erhält ein Geräte-Token (zufällig, serverseitig nur als Hash gespeichert). Dieselbe Seite listet die Geräte und sperrt sie einzeln. Tokens liegen in einer Datei im Zustandsordner des Servers, nicht in der Datenbank, damit sie nicht in Backups und Exporte geraten.
- **TLS immer, auf zwei Wegen.** Standard: Der Server erzeugt beim ersten Start ein selbst signiertes Zertifikat, die App vertraut genau dessen Fingerabdruck aus dem QR-Code. Hinter einem Reverse Proxy mit echtem Zertifikat spricht der Server HTTP auf `127.0.0.1`, und die App prüft das Zertifikat wie ein Browser. Im Klartext über das Netz spricht er nie.
- **Schmale Rechte.** Die API kann in v1 nichts löschen außer nicht abgerechneten Zeiteinträgen, nichts ausstellen und keine Einstellungen ändern. Uploads: Größenlimit, Endung und Dateisignatur gegen die Liste aus `inbox.rs`, Dateiname wird vom Server vergeben. Kopplungsversuche und fehlgeschlagene Anmeldungen sind begrenzt.
- **Erreichbarkeit ist Sache des Betreibers.** Zettel baut keinen Relay-Dienst und richtet weder VPN noch Portfreigabe ein. Die Doku beschreibt die üblichen Wege (Heimnetz, VPN, Reverse Proxy) und was jeweils zu beachten ist. Ist der Server nicht erreichbar, sammelt der Ausgangskorb.
- **Kein Dienst des Herstellers.** Das bleibt die Antwort auf „kein Server“ in `PRIVACY.md` und `SECURITY.md`: Wer den Server nicht installiert, hat keinen.

### Mobile-App: Svelte unter `mobile/`, verpackt mit Tauri Mobile für Android und iOS

- Eigene kleine Svelte-5-App mit eigenem Einstieg, nicht die Desktop-Oberfläche verkleinert. Sie nutzt `src/lib/ui`, die Theme-Tokens und die Helfer für Geld, Datum und Dauer weiter.
- **Hülle: Tauri Mobile, eine Codebasis für Android und iOS.** Korrektur zur ersten Einschätzung („PWA zuerst“): Ein Ausgangskorb, der offline funktioniert, braucht im Browser einen Service Worker und damit HTTPS mit einem Zertifikat, dem das Handy von sich aus vertraut. Ein Rechner im Heimnetz hat das nicht. In der Tauri-Hülle liegt die Oberfläche in der App, offline geht ohne Service Worker, und die Verbindung läuft über Rust mit dem gepinnten Zertifikat aus dem QR-Code oder, hinter einem Reverse Proxy, mit normaler Zertifikatsprüfung.
- Im Browser läuft dieselbe Oberfläche weiter, ausgeliefert vom Server. Das dient der Entwicklung; ausgeliefert werden die Apps.
- **Verteilung Android:** signierte APK im GitHub-Release, ohne Store. Play Store ist möglich (einmalige Gebühr), aber nicht nötig.
- **Verteilung iOS:** nur über Apple (TestFlight, dann App Store). Das setzt das Apple-Entwicklerkonto voraus (99 $ im Jahr) und damit den Teil „Apple-Konto“ der in der Roadmap vertagten Entscheidung „Kostenpflichtiges“. Gebaut wird auf macOS: in der CI auf dem vorhandenen `macos-15`-Runner, zum Ausprobieren und Fehlersuchen am Gerät braucht es einen Mac mit Xcode. Dazu kommt die Prüfung durch Apple vor jeder Veröffentlichung.
- Android wird zuerst fertig, weil es ohne Konto, Mac und Prüfung auskommt; iOS folgt aus derselben Codebasis, sobald Konto und Build stehen.
- Die App hat keinen eigenen Updater. `/api/v1/meta` nennt App-, Schema- und API-Version; passt die API-Version nicht, sagt die App, welche Seite zu aktualisieren ist.

### Auslieferung des Servers

- Eigenes Artefakt im selben GitHub-Release wie die Desktop-App, mit derselben Versionsnummer: je Betriebssystem eine ausführbare Datei (Node samt Server gebündelt). Der Desktop-Installer wird nicht größer und bekommt keine dritte Laufzeit.
- Server und Desktop-App müssen zum selben Schema passen. Nach einem Desktop-Update mit Migration verweigert ein älterer Server den Dienst und sagt, welche Version er braucht; die App auf dem Handy zeigt das an.
- v1 startet man ihn von Hand. Autostart (Aufgabenplanung, `launchd`, `systemd`) beschreibt die Doku; einen eigenen Updater hat der Server zunächst nicht.

### Desktop-App

- Schreibt `active.json` (siehe oben). Sonst ändert sich nichts: kein Listener, keine neue Laufzeit, kein Kindprozess.
- Sie sieht, was das Handy geschickt hat, beim nächsten Seitenwechsel; den Eingangsordner liest sie schon bei Fensterfokus. Reicht das nicht, laden offene Listen bei Fensterfokus neu.
- Eine Seite „Handy verbinden“ in den Einstellungen erklärt den Server und öffnet dessen Verwaltungsseite, wenn er läuft.

## Phasen

Jede Phase ist für sich auslieferbar und lässt die Desktop-App in jedem Zwischenstand unverändert benutzbar.

**Phase 0: Festhalten und drei Spikes** (klein)
1. Roadmap, `CLAUDE.md` („Keine Backend-HTTP-Server“ bekommt die Ausnahme `server/`) und dieses Dokument.
2. Spike Datenbank: `src/lib/db` auf Node gegen eine echte DB-Datei, während die Desktop-App läuft. Journal-Modus und Wartezeit des SQL-Plugins feststellen, parallele Schreiblast testen.
3. Spike Bündel: Node mit `node:sqlite` als eine Datei auf Windows, macOS, Linux; Größe und Startzeit.
4. Spike Mobile: Tauri-Mobile-Hülle mit Kamera-Aufnahme, HTTPS gegen ein gepinntes selbst signiertes Zertifikat, Daten überleben App-Neustart. Auf Android am Gerät, für iOS mindestens ein Build in der CI.

Kippt ein Spike, ändert sich die Technik, nicht das Zielbild (Ausweichwege: `better-sqlite3`; Capacitor statt Tauri Mobile).

**Phase 1: Fachlogik läuft ohne Fenster** (mittel, kein sichtbares Verhalten)
- `src/lib/db/client.ts` wird zur Schnittstelle mit eingehängtem Treiber; der Tauri-Treiber zieht in eine eigene Datei, die nur die Desktop-App lädt. Die Tests mocken weiter `./client`.
- Node-Treiber aus `sqlite-test-db.ts` herausziehen (mit Schreib-Warteschlange und Transaktion).
- Wächter-Test nach dem Muster von `route-lint.test.ts`: Was vom Server-Einstieg aus erreichbar ist, importiert kein `@tauri-apps/*`, keine `.svelte`-Datei und fasst `window`, `localStorage`, `navigator` nicht an. Die Fundstellen bereinigen (heute unter anderem `utils/platform.ts`, `utils/sort.ts`).

**Phase 2: Server v1** (groß)
- `server/`: HTTP, TLS (eigenes Zertifikat oder hinter Proxy), Koppeln, Geräte, Begrenzung von Fehlversuchen, `/api/v1/meta`, Schema-Prüfung, `active.json` lesen.
- Endpunkte: Projekte (lesen), Zeiteinträge (lesen, anlegen, ändern, löschen), Timer (Stand, stoppen), Beleg-Upload nach `Eingang/` (Namensregeln aus `inbox.rs` in TypeScript, gemeinsame Testfälle als Fixture für Rust und Vitest), Übersicht, Rechnungen und Kunden (lesen).
- Migration `client_ops`.
- Tests: Vitest gegen echtes SQLite auf HTTP-Ebene, inklusive Wiederholung desselben Vorgangs, gesperrtem Gerät, falscher Schema-Version.
- Zeitzone: Der Server rechnet Tagesgrenzen in der Zeitzone des Rechners (wie die Desktop-App); das Handy schickt Zeitpunkte als Unix-Zeit und Kalendertage als Datum.

**Phase 3: Auslieferung und Doku** (mittel)
- Server als eine Datei je Betriebssystem, Build-Schritt und Release-Artefakt in `build.yml`, Versionsgleichheit mit `pnpm version:set`.
- Verwaltungsseite auf `127.0.0.1` (Koppeln, Geräte), `zettel-server pair`.
- Desktop-App: `active.json`, Einstellungsseite „Handy verbinden“.
- Doku: `PRIVACY.md`, `SECURITY.md` (Bedrohungsmodell: Netzwerkdienst, Kopplung, Token, Betrieb im öffentlichen Netz), `README.md`, `COMPLIANCE.md`, `docs/verfahrensdokumentation.md` (Systembeschreibung und mobiles Erfassen von Belegen als Eingangsweg), neue Betriebsanleitung für den Server (Start, Autostart, Heimnetz, VPN, Reverse Proxy).

**Phase 4: Mobile-App v1** (groß)
- `mobile/`: Koppeln, Heute (Timer, Einträge), Beleg aufnehmen, Ausgangskorb mit sichtbarem Zustand je Vorgang, Übersicht, Kunden.
- Fotos werden auf dem Handy zu JPEG mit begrenzter Kantenlänge verkleinert; ein Foto ist ein Beleg.
- Android: signierte APK im Release.
- iOS: Apple-Konto, Signatur-Secrets in der CI, TestFlight, dann App Store.

**Phase 5: Ausbau** (je klein bis mittel, Reihenfolge nach Bedarf)
- PDF ansehen und teilen, Zahlung vermerken.
- Fahrten und Pauschalen.
- Mehrseitige Belege als ein PDF.
- Beleg auf dem Handy fertig erfassen (setzt geprüfte Nummernvergabe mit zwei Schreibern voraus).
- Server als Dienst mit Installer und eigenem Updater.

**Phase 6: Zentraler Server** (eigene Entscheidung, groß)
- `zettel-server` ohne Desktop-App auf NAS oder VPS: migriert selbst, eigene Backups, Sidecar und Validator daneben.
- Desktop-App im Modus „verbunden“: Die Routen sprechen mit der API statt mit SQLite. Das ist der eigentliche Umbau (alle Routen, rund 50 Tauri-Commands) und der Grund, warum er nicht am Anfang steht.

## Was sich an den Regeln ändert

| Heute | Danach |
|---|---|
| „Keine Backend-HTTP-Server“ (`CLAUDE.md`) | Die Desktop-App enthält und startet weiterhin keinen. Einziger HTTP-Dienst ist `server/`, ein eigener Download. |
| „Es gibt keinen Server, der Daten empfangen könnte“ (`PRIVACY.md`, `README.md`) | Es gibt keinen Dienst des Herstellers. Der optionale Server läuft beim Nutzer, spricht nur mit gekoppelten Geräten, und wie er erreichbar ist, bestimmt der Nutzer. |
| Server „nach 1.0“ (Roadmap) | Begleitserver und Mobile-App jetzt, parallel zu den Arbeitspaketen; zentraler Server weiter nach 1.0. |
| Zwei Schreiber: App und CLI | Drei: App, CLI, Server. Der Server zieht in v1 keine Nummern. |
| Logik-Änderungen an zwei Stellen (App, CLI) | Bleibt bei zwei: Der Server benutzt die Logik der App. |

## Entschieden

| Frage | Entscheidung (2026-12-05) |
|---|---|
| Server jetzt oder nach 1.0 | Jetzt. |
| Erreichbarkeit | Sache des Betreibers: Heimnetz, VPN oder öffentlich. Zettel richtet nichts davon ein. |
| Server im Desktop-Installer | Nein, eigener Download. |
| Plattformen der App | Android und iOS. |

## Offene Entscheidungen

1. **Wo der Server läuft.** Dieser Plan nimmt an: auf dem Rechner mit der Zettel-Datenbank, neben der Desktop-App (Begleitserver). „Öffentlich im Web“ heißt dann, diesen Rechner erreichbar zu machen (Reverse Proxy, Tunnel). Ein Server auf einem VPS ohne Desktop-App daneben ist Phase 6, weil die Desktop-App dafür Client werden muss.
2. **`client_ops` als Migration** (Vorschlag) oder Datei neben der Datenbank wie bei der CLI?
3. **Apple-Entwicklerkonto und Mac.** Folgt aus „iOS“; wann das Konto angelegt wird, bestimmt, wann die iOS-App erscheinen kann.
