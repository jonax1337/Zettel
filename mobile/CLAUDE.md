# Handy-App — Claude Code Context

Gilt für `mobile/`. Projektweite Regeln stehen in der Root-`CLAUDE.md`; Plan in `docs/server-und-mobile.md` (Phase 4), Veröffentlichung in `docs/mobile-release.md`, Server-Seite in `server/CLAUDE.md`.

## Aufbau
- Handy-App (Tauri Mobile, eigenes Paket im pnpm-Workspace). Eigener Einstieg, nutzt aus `src/lib` nur UI-Bausteine, Theme, Icons und Helfer, nie die DB-Schicht (`mobile/scripts/check-bundle.mjs`).
- `mobile/src-tauri` ist ein eigener Cargo-Workspace; `mobile/src-tauri/gen/android` ist eingecheckt (Anpassungen in `MainActivity.kt`), `mobile/src-tauri/gen/apple` erzeugt jeder iOS-Job der CI mit `mobile/scripts/ios-project.sh`, nicht mit nacktem `tauri ios init`: Das Skript gibt das Template `mobile/src-tauri/ios/project.yml` mit (Tauris Template der gepinnten CLI plus die Blöcke „Zettel:“; nach einem Update der CLI deren neues Template übernehmen, die Blöcke behalten und die Zeile `# tauri-cli: <Version>` im Kopf anheben, sonst bricht das Skript ab).
- Tests der Handy-Oberfläche (`mobile/src/**/*.test.ts`) laufen im Projekt „unit“ des Wurzel-Vitest.
- Tab-Leiste: Die Reiter stehen einmal in `mobile/src/tabs.ts`. Unter iOS zeichnet das System die Leiste (`UITabBar` als Unteransicht des Webviews in `DevicePlugin.swift`, Befehle `show_tab_bar`/`update_tab_bar` in `mobile/src-tauri/src/tab_bar.rs`, Ablauf in `mobile/src/native-tabs.svelte.ts`); `TabBar.svelte` bleibt, bis `show_tab_bar` mit der Höhe antwortet, und nach jedem Fehler. Ein Tipp kommt als Fenster-Ereignis `zettel-tab` (Index in `detail`) per `evaluateJavaScript` zurück, nicht über `Plugin.trigger`, das `register_listener` in der ACL bräuchte. Symbole sind SF Symbols (`symbol` am Tab, ausgewählt die `.fill`-Variante), weil `gen/apple` erst in der CI entsteht und keinen Asset-Katalog aus dem Repo hat. Android und der Browser behalten `TabBar.svelte`.

## Server, Token, Lesen
- Server-Verbindung und Token nur in Rust (`mobile/src-tauri/src/server.rs`, Pinning und Kopplungslink aus `src-tauri/client`, `mobile/src-tauri/src/connection.rs`), Schlüsselspeicher im lokalen Plugin `mobile/src-tauri/plugins/device` (Kotlin und Swift, nur von Rust gerufen); der Webview bekommt nie ein Token.
- Lesen über `mobile/src-tauri/src/reads.rs` (der Webview nennt eine Ressource, keinen Pfad; letzter Stand je Ressource als Datei unter `readings/` im Cache-Ordner der App, damit er unter iOS nicht in Backups landet; Koppeln, Entkoppeln und ein gesperrtes Gerät löschen ihn, ein Zähler in `Readings` hält Antworten zurück, die vor dem Löschen losgingen).
- Anrufen, Mail und Route über `mobile/src-tauri/src/contact.rs` (Link wird in Rust gebaut, `openUri` im Geräte-Plugin; der Android-Webview öffnet `tel:` nicht selbst).
- Koppeln und Entkoppeln leeren Kopien, Ausgangskorb, Belege, Timer und Demo (`forget_pairing_data`).

## Live-Aktivität des Timers (iOS)
- Läuft der Timer des Handys, zeigt iOS ihn als Live-Aktivität; der Timer am Rechner bekommt keine (ohne Push kann die App sie nicht verlässlich beenden). Abgleich in `timer.rs` (`show_activity`) unter dem `TimerLock` nach Starten, Stoppen, Verwerfen, Laden, `forget_pairing_data` und nach Änderungen im Ausgangskorb, die den Timer mitnehmen (`drop_if_entry`). Ein Fehler der Live-Aktivität oder keine Antwort binnen `ACTIVITY_WAIT` landet nur im Log und lässt nie einen Timer-Befehl scheitern; außerhalb von iOS ruft `timer.rs` das Plugin gar nicht erst auf.
- Eine neue Bundle-ID (etwa einer weiteren Erweiterung) legt `mobile/scripts/ios-register-bundle-ids.mjs` vor dem App-Store-Build über die App Store Connect API an; sie wird aus den `PRODUCT_BUNDLE_IDENTIFIER` des Templates gelesen. Die automatische Signierung beim Export erstellt nur Profile, keine Bundle-IDs.
- Die Widget-Erweiterung `TimerActivity` (Quellen in `mobile/src-tauri/ios/TimerActivity`, Bundle-ID `digital.laux.zettel.mobile.TimerActivity`) kompiliert `TimerActivityAttributes.swift` aus `plugins/device/ios/Sources` mit: eine Datei für Plugin und Erweiterung, weil ActivityKit beide über Typname und Codable-Form zusammenbringt. Der Target-Name enthält kein `_iOS`: Daran erkennt `tauri ios build` die Konfiguration der App, deren Signatur und Bundle-ID es setzt.
- Version, Build-Nummer und Team der Erweiterung kommen aus dem Template (wie bei der App); ActivityKit ist schwach gelinkt, weil die App ab iOS 15 läuft. `mobile.yml` prüft beides nach dem Simulator-Build; ob die Signierung klappt, zeigt nur der von Hand gestartete Job `ios-app-store` (`docs/mobile-release.md`).

## Ausgangskorb, Timer, Belege
- Ausgangskorb in `mobile/src-tauri/src/outbox.rs` (`outbox.json` im Datenordner, Vorgänge mit UUID-`opId`, nacheinander gesendet; wann gesendet wird, entscheidet `mobile/src/outbox.svelte.ts`), Timer des Handys in `mobile/src-tauri/src/timer.rs`; Ändern und Löschen von Einträgen auf dem Server nur online (`apply_now`).
- Ein Vorgang mit `attempted` (vielleicht schon angekommen, `OpFailure::may_have_arrived`) wird nicht geändert, nur mit derselben `opId` erneut gesendet; eine neue `opId` darf nur ein Vorgang bekommen, den der Server sicher nicht aufgezeichnet hat.
- Belege in `mobile/src-tauri/src/receipts.rs`: Der Webview übergibt die Datei in Base64-Stücken (`append_receipt_part`; Android-IPC ist nur JSON, `Uint8Array` würde ein Zahlen-Array) in `receipts/<opId>.part`, `queue_receipt` macht daraus `<opId>.<ext>` und den Vorgang `receipt.upload` in einem Schritt; aufbereitet werden Fotos in `mobile/src/receipt-capture.ts`.
- „Foto aufnehmen“ ist `<input capture>`; wry startet die Kamera-App nur, wenn das Manifest `IMAGE_CAPTURE` unter `<queries>` nennt, sonst kommt still die Fotoauswahl.
- `onBackButtonPress` (`@tauri-apps/api/app`) nur unter Android anmelden (`isAndroid` aus `mobile/src/platform.ts`): iOS hat kein natives App-Plugin dafür, und der Ersatzaufruf von `addPluginListener` scheitert dort an der ACL, das bricht den QR-Scan ab.
- Projektauswahl auf dem Handy ist ein natives `<select>` (`NativeSelect.svelte`), nicht der Select aus `src/lib/ui`.

## Demo-Modus
- `mobile/src-tauri/src/demo.rs` antwortet statt eines Servers aus `demo.json` im Datenordner; alles, was liest oder sendet, geht über `Backend::open` (`mobile/src-tauri/src/backend.rs`), nie direkt an `Server::new`.
- Die Antworten der Demo hält `mobile/src-tauri/tests/fixtures/demo-replies.json` fest; ändert sich eine Antwort des Servers, schlägt `server/src/mobile-read.test.ts` fehl, bis die Demo nachzieht.

## Build und Veröffentlichung
- Unter Windows scheitert `tauri android build` am Symlink in `jniLibs` (Entwicklermodus aus): `.so` aus `target/<triple>/debug` kopieren und `gradlew assemble<Arch>Debug -x rustBuild<Arch>Debug`.
- Veröffentlichung (APK im Release, TestFlight) über die Jobs `android` und `ios` in `build.yml`, Schlüssel und App-Store-Angaben in `docs/mobile-release.md`.
- Release-Builds verkleinert R8: Was per Reflexion lädt (ML Kit des QR-Scanners), braucht eine Regel in `mobile/src-tauri/gen/android/app/proguard-rules.pro`, und ein neues Plugin wird im Release-Build ausprobiert, nicht nur im Debug-Build.
- Die Handy-App bindet die Crate `src-tauri/client` per Pfad ein; `mobile.yml` baut bei Änderungen dort mit (`src-tauri/CLAUDE.md`).
