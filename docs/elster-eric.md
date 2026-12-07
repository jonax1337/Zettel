# Direktversand an ELSTER über ERiC

Zettel sendet die Umsatzsteuer-Voranmeldung, die Umsatzsteuererklärung, die Anlage EÜR mit AVEÜR und die Zusammenfassende Meldung über ERiC, die C-Bibliothek der Steuerverwaltung (Roadmap, Abschnitt „ELSTER“, Stufe 2). Diese Seite beschreibt Aufbau, Build und Tests für Entwickler.

## Aufbau

- `src-tauri/src/eric/ffi.rs` lädt `ericapi` zur Laufzeit (Windows mit `LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32`, Linux und macOS mit `RTLD_GLOBAL`, Entwicklerhandbuch Kap. 4.2) und nutzt die Singlethread-API hinter einem Mutex. Pfade gehen unter Windows in der ANSI-Codepage an ERiC (Kap. 5.3.3.1). Das Zertifikat kommt als Bytes (`EricZertifikatOeffnenAusBytes`), das Protokoll-PDF über den PDF-Callback; beides vermeidet Pfade in der ANSI-Codepage für Dateien des Nutzers.
- `src-tauri/src/eric/document.rs` baut den ElsterXML-Rahmen (TransferHeader, NutzdatenHeader) um die Nutzdaten. Hersteller-ID und Testmerker stehen nur dort.
- `src/lib/elster/eric.ts` baut die Sendungen und liest die Antworten von ERiC und ELSTER. Die Nutzdaten kommen aus `ustva-xml.ts` (dieselbe Funktion wie die XML-Datei für Mein ELSTER, `buildUstvaPayload`), `ust-xml.ts` (Datenart `USt`, Schema E50), `euer-xml.ts` (`EUER`, E77) und `zm-xml.ts` (`ZMDO`); gemeinsamer Vorsatz, Zeichensatz und Feldverschachtelung in `elster-xml.ts`. Die Feldpfade stehen in Schema-Reihenfolge und sind je Kennzahl über die Vordruckzeile der Jahresdokumentation geprüft. `document.rs` unterscheidet ElsterAnmeldung (UStVA), ElsterErklaerung (USt, EUER) und ElsterExtern (ZMDO): Die ZM geht nicht an ein Finanzamt, sondern an das BZSt (`<Empfaenger id="L">BF</Empfaenger>`), und ihre Datenartversion trägt kein Jahr.
- `src/routes/parts/reports/EricSendDialog.svelte`: Datenschutzhinweise mit bestätigter Kenntnisnahme vor der ersten Nutzung (§ 5 des Lizenzvertrags): Die Bestätigung geht erst, nachdem die Hinweise geöffnet wurden (Command `eric_open_privacy_notice`, die Datei liegt außerhalb des Opener-Scopes), gespeichert als `eric-consent.json` im App-Datenordner; ohne sie lädt Zettel ERiC auch zum Prüfen nicht. Fehlt die Datei in der Installation, ist der Versand nicht verfügbar. Danach Zertifikatsdatei, PIN, Prüfen und Senden.
- **Ob eine Abgabe angekommen ist**, entscheidet die Antwort von ELSTER (Transferticket und nur Rückgabecode 0), nicht der Code von ERiC: ERiC druckt das Protokoll erst nach der Annahme, ein Druckfehler heißt also trotzdem „abgegeben“. Bricht die Verbindung ab (Codes in `UNCERTAIN_TRANSFER_CODES`), sagt der Dialog, dass nur Mein ELSTER Auskunft gibt. Eine angenommene echte Sendung hält Rust sofort im App-Datenordner fest (`eric-pending/<id>/`: Datenbestand, Werte des Vermerks, Transferticket, Annahmezeitpunkt und Übermittlungsprotokoll, `src-tauri/src/eric/pending.rs`), bevor der Dialog davon hört; in den Dokumente-Ordner schreibt Rust nichts. Den Abgabevermerk (Weg `eric`) legt danach der Kern-Aufruf `recordEricFiling` an, lokal in der eigenen Datenbank, verbunden auf dem Zettel Server, und kopiert das Protokoll nach `Steuer/<Art>/<Jahr>/` des Datenbestands (verbunden schickt Rust es vorher an den Server). Ein Transferticket wird nur einmal vermerkt, auch wenn zwei Zettel auf demselben Rechner oder auf derselben Datenbank es zugleich versuchen (Prüfung und Einfügen sind eine Anweisung, und jede Runde beansprucht die Sendung vorher mit einer Datei in ihrem Ordner, die den Prozess mit seiner Startzeit nennt: die Datei eines Prozesses, der nicht mehr läuft, übernimmt die nächste Runde sofort, jede andere nach zehn Minuten, und von zwei Runden, die sie zugleich übernehmen wollen, nur eine); erst danach löscht Rust die Sendung. Ob der Vermerk eine Berichtigung ist, nimmt er aus der gesendeten Abgabe (Kennzahl 10 bzw. Berichtigungsmerkmal), nicht aus der Reihenfolge der Vermerke. Ist das Ticket schon von Hand ohne Protokoll vermerkt, kopiert Zettel das Protokoll trotzdem nach `Steuer/<Art>/<Jahr>/`, der Vermerk selbst bleibt unverändert. Scheitert der Vermerk, versucht Zettel es beim Öffnen des Dialogs, beim nächsten Start und sobald die Verbindung zum Server wieder steht (`src/lib/elster/eric-pending.ts`); Senden ist bis dahin gesperrt, und der Dialog lässt sich nur ausdrücklich ohne Vermerk schließen, wenn Rust die Sendung nicht festhalten konnte. Verbunden sendet Zettel nur über eine nutzbare Verbindung zum Server. Eine Sendung gehört zu dem Datenbestand, aus dem sie kam (ein Mandant über seine Kennung, damit ein verschobener Mandant seine Sendungen behält, die Sandbox oder der gekoppelte Server); Sendungen eines anderen Datenbestands nennt der Dialog mit dessen Namen und bietet „Protokoll speichern…“ und, nach einer Bestätigung, „Verwerfen“ an: Den Abgabevermerk trägt man dann im richtigen Datenbestand von Hand ein.

## Testmerker

Debug-Builds senden immer mit Testmerker `700000004`: ELSTER nimmt den Fall an und verarbeitet ihn nicht, Zettel vermerkt keine Abgabe und speichert kein Protokoll. Nur ein Release-Build sendet ohne Testmerker. Mit den Test-Zertifikaten aus dem ERiC-Entwicklerbereich (PIN `123456`) lassen sich nur Fälle mit Testmerker senden.

## Hersteller-ID

Die ID kommt beim Kompilieren aus der Umgebungsvariable `ERIC_HERSTELLER_ID` (GitHub-Secret gleichen Namens für `build.yml`) und steht nie im Repository, in Tests oder Fixtures. Ohne ID zeigt Zettel den Versand nicht an.

## ERiC beschaffen und bündeln

ERiC liegt nicht im Repository: Der Lizenzvertrag erlaubt die Auslieferung mit dem Installer, aber keine Unterlizenz (§ 4). Herunterladen aus dem ELSTER-Entwicklerbereich, entpacken, dann:

```
node scripts/prepare-eric.mjs <ERiC-<version>/<Plattform>> <Anhang2-DSGVO-Informationen.pdf>
```

Das Skript kopiert Kern (`ericapi`, `ericxerces`, `eSigner`), die Plugins `commonData`, `checkUStVA_2024` bis `_2026`, `checkUSt_2025` und `_2026`, `checkEUER_2025` und `checkZMDO` und die Datenschutzhinweise nach `tools/eric/` (unter Windows rund 35 MB statt 1,6 GB). `tauri.bundle.conf.json` bündelt den Ordner als `eric/`; Debug-Builds laden ihn direkt, dort überschreibt `ZETTEL_ERIC_DIR` den Ort (Release-Builds laden nur aus dem Installationsordner). Fehlt ERiC, zeigt Zettel den Versand nicht an.

**Release-Builds** (`build.yml`) holen den Minimalsatz je Plattform (`windows-x86_64`, `linux-x86_64`, `macos-universal`) aus dem privaten Repository `jonax1337/zettel-eric`, mit einem schreibgeschützten Deploy-Key im Secret `ERIC_DEPLOY_KEY`. Ohne dieses Secret oder ohne `ERIC_HERSTELLER_ID` (Forks, Dependabot) entstehen Installer ohne Versand; ein Tag-Build bricht ab. Neue ERiC-Version: `prepare-eric` je Plattform mit dem dritten Argument (Zielordner) in einen Klon von `zettel-eric` laufen lassen und dort committen.

## Tests

- `pnpm test` und `cargo test` laufen ohne ERiC (Rahmen, Antworten, Abgabevermerk).
- Abnahmetest gegen ERiC, nur lokal:

```
ZETTEL_ERIC_CASES=<Ordner> ERIC_HERSTELLER_ID=<ID> pnpm exec vitest run src/lib/elster/eric-cases
ZETTEL_ERIC_CASES=<Ordner> ZETTEL_ERIC_DIR=<ERiC> ERIC_HERSTELLER_ID=<ID> cargo test --manifest-path src-tauri/Cargo.toml eric_accepts -- --ignored
```

  `ZETTEL_ERIC_CASES` muss außerhalb des Repositorys liegen: Die Dateien tragen die Hersteller-ID in Kennzahl 09. Der erste Schritt schreibt Voranmeldungen 2024 bis 2026 (Monat, Quartal, Berichtigung, § 13b, Erwerb, Kennzahl 39, Erstattung, Kleinunternehmerin mit § 13b-Steuer, Erwerb oder nur Skonto, Zeitraum eines Statuswechsels, jeweils mit Kennzahl 48), Umsatzsteuererklärungen 2025 und 2026 (Regelbesteuerung mit allem, Kleinunternehmerin mit § 13b, Wechseljahr, Ist-Versteuerung mit Berichtigung, nur steuerfreie Umsätze, Gutschriften über den Umsätzen, Steuer gleich Vorsteuer), Anlagen EÜR 2025 (minimal, Verlust einer gewerblichen Kleinunternehmerin ohne W-IdNr., freiberuflich mit Anlagen, Sammelposten und AVEÜR), Zusammenfassende Meldungen (Quartal mit Lieferungen und sonstigen Leistungen, zwei Monate, ein Monat mit nordirischer Lieferung, Berichtigung) und je eine absichtlich fehlerhafte als Gegenprobe; der zweite lässt ERiC sie prüfen, ohne zu senden. Mit `ZETTEL_ERIC_CASES` schreibt auch `pnpm exec vitest run --project connected` Fälle (`connected-*.json`): Voranmeldung, Umsatzsteuererklärung, Anlage EÜR und ZM aus Daten, die ein Zettel Server hält und die die App über ihre Kern-Aufrufe lädt, dazu eine fehlerhafte Voranmeldung als Gegenprobe. ERiC prüft Form und Regeln (Pflichtfelder, Paare wie 46/47, Steuernummer), nicht, ob die Beträge stimmen.

## Jährliche Pflege

- Neues Jahr: Plugin in `PLUGINS` (`scripts/prepare-eric.mjs`) und `USTVA_XML_YEARS`, `UST_XML_YEARS` bzw. `EUER_XML_YEARS` zusammen anheben; für USt-Erklärung und Anlage EÜR vorher die Feldpfade (`UST_FIELD_PATHS`, `EUER_FIELDS`, `AVEUER_FIELDS`) gegen die neue Jahresdokumentation prüfen und einen Fall in `eric-cases.test.ts` ergänzen.
- ERiC-Mindestversion: Die Steuerverwaltung hebt sie jedes Jahr im April an; ein neues ERiC-Release heißt neues `prepare-eric` (lokal und in `zettel-eric`) und neuer Build.
