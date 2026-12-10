---
title: Datenschutz
description: Welche Daten Zettel speichert, wo sie liegen, was deinen Rechner verlässt und was das für die DSGVO bedeutet.
sidebar:
  order: 4
---

Diese Seite beschreibt, welche Daten Zettel speichert, wo sie liegen und was deinen Rechner verlässt. Sie ist die Datenschutzerklärung zu Zettel.

:::note[Begriffe kurz erklärt]
- **Telemetrie:** automatisch an den Hersteller gesendete Nutzungsdaten. Zettel sendet keine.
- **Betriebsart Lokal oder Verbunden:** Lokal liegen alle Daten auf deinem Rechner, Verbunden auf deinem eigenen Zettel Server.
- **Zettel Server:** ein Programm für einen Rechner, den du selbst betreibst. Handy-App und Desktop-App sprechen mit ihm.
- **Sandbox:** ein getrennter Testbereich mit eigener Datenbank.
- **Mandant:** ein eigener, getrennter Datenbestand, zum Beispiel für ein zweites Unternehmen.
- **WebView:** das Browserfenster des Betriebssystems, in dem die Oberfläche von Zettel läuft.
:::

**Kurz gesagt:** Zettel ist eine lokale Desktop-Anwendung. Sie sendet keine Telemetrie, kein Tracking, keine Analytics, und es gibt keinen Dienst des Herstellers, der Daten empfangen könnte.

Daten verlassen den Rechner nur, wenn du selbst etwas an ELSTER sendest (siehe [Ausgehende Netzwerkverbindungen](#ausgehende-netzwerkverbindungen)) oder einen eigenen Zettel Server betreibst, mit dem deine Geräte sprechen (siehe [Zettel Server](#zettel-server)). Wer keinen Server betreibt, hat keinen.

Die Desktop-App arbeitet in einer von zwei Betriebsarten: **Lokal** (Standard, alle Daten auf diesem Rechner) oder **Verbunden** (die Daten liegen auf deinem Zettel Server; **Einstellungen → Zettel Server**, siehe [Zettel Server](#zettel-server)).

## Daten, die Zettel verarbeitet

Alle Daten bleiben auf deinem Gerät, in der Betriebsart „Verbunden“ auf deinem eigenen Zettel Server (siehe [Zettel Server](#zettel-server)). Dieser Abschnitt beschreibt die Betriebsart „Lokal“; was sich verbunden ändert, steht dort und in den Absätzen zu den Belegen. Die Anwendung legt Dateien an folgenden Stellen ab:

| Plattform | App-Daten |
|---|---|
| Windows | `%APPDATA%\digital.laux.zettel\` |
| macOS | `~/Library/Application Support/digital.laux.zettel/` |
| Linux | `~/.config/digital.laux.zettel/` (Datenbanken), `~/.local/share/digital.laux.zettel/` (`sandbox.flag`, `tenants.json`, `pending_restore/`) |

Die **generierten PDFs und Backups** liegen unter einem Dokumente-Root im Ordner „Dokumente“ des Betriebssystems (unter Windows der bekannte Ordner „Dokumente“, er folgt also einer Umleitung nach OneDrive):

- Standard: `<Dokumente>/Zettel`
- Sandbox: `<Dokumente>/Zettel-Sandbox`
- Eigener Mandant: `<Dokumente>/Zettel/Mandanten/<Mandanten-ID>`

Darunter liegen `Rechnungen/`, `Angebote/`, `Mahnungen/`, `Eingangsrechnungen/<Lieferant>/` (eingelesene Belege von Lieferanten: PDF, E-Rechnung als XML oder Foto; der Ordnername ist unverändert), `Vorgaenge/<Jahr>/` (Belege von Vorgängen, nach dem Zahlungsjahr), `Eingang/` (der Eingangsordner: Belege, die noch nicht erfasst sind, aussortierte unter `Eingang/Aussortiert/`), `Logo/` (jedes gewählte Logo als Kopie und das Logo aus einem eingespielten Backup; Zettel löscht dort nichts, die kleinen Dateien kannst du bei Bedarf von Hand entfernen) und `Backups/`.

Ein Backup enthält diese Ordner bis auf `Backups/` und dazu das Logo.

**Texterkennung:** Fotos und gescannte PDFs liest Zettel mit der Texterkennung des Betriebssystems (Windows: `Windows.Media.Ocr`, macOS: Apple Vision). Sie läuft auf deinem Gerät; Zettel schickt kein Bild und keinen erkannten Text an einen Dienst. Den erkannten Text speichert Zettel nicht, nur die Werte, die du in der Ausgabe bestätigst.

Die **PDF-Vorschau** von Entwürfen („PDF-Vorschau“ bei Rechnungs-, Stornorechnungs- und Angebotsentwürfen) schreibt ihre Dateien nicht dorthin, sondern in den Cache-Ordner der App unter `pdf-preview/`:

| System | Pfad |
|---|---|
| Windows | `%LOCALAPPDATA%\digital.laux.zettel\pdf-preview\` |
| macOS | `~/Library/Caches/digital.laux.zettel/pdf-preview/` |
| Linux | `~/.cache/digital.laux.zettel/pdf-preview/` |

Die Vorschau ist kein Beleg: sie trägt auf jeder Seite „ENTWURF“, enthält kein ZUGFeRD-/XRechnung-XML, keinen PDF/A-Anspruch und keinen Zahlungs-QR-Code, vergibt keine Nummer und wird weder archiviert noch versioniert noch im Änderungsprotokoll oder in der Siegelkette vermerkt. Sie kann Kundendaten des Entwurfs enthalten.

Pro Dokument gibt es eine Datei (`Vorschau-Rechnung-<id>.pdf` bzw. `Vorschau-Angebot-<id>.pdf`), die bei der nächsten Vorschau überschrieben wird; beim Start und beim Beenden der App löscht Zettel alle Vorschauen, ebenso „Alle Geschäftsdaten löschen“. Eine Datei, die ein PDF-Programm noch geöffnet hält, bleibt bis zum nächsten Start liegen. Liegt der Cache-Ordner innerhalb des Dokumente-Roots, legt Zettel keine Vorschau an.

Arbeitet die App verbunden (Betriebsart „Verbunden“, **Einstellungen → Zettel Server**), liegen die Belege auf dem Server. Öffnest du ein PDF, hängst es an eine Mail oder speicherst einen Export, holt die App die Datei vom Server und legt eine Kopie im Cache-Ordner dieses Rechners ab (`server-files/`, nie im Dokumente-Ordner und nicht in Backups).

Die Kopie bleibt bis zum nächsten Start oder Beenden der App (oder „Alle Geschäftsdaten löschen“) liegen; eine Datei, die ein Programm noch geöffnet hält, bis zum nächsten Start. Die PDF-Vorschau eines Entwurfs landet verbunden ebenfalls auf diesem Rechner, in `pdf-preview/` des Cache-Ordners (siehe oben), nicht in `server-files/`. Beim Speichern unter einem Pfad deiner Wahl bleibt keine Kopie im Cache zurück.

Exporte (Jahresarchiv, Betriebsprüfung) schreibt der Server vorher in einen eigenen Unterordner von `cache/archives/` und löscht ihn, sobald die Datei vollständig gesendet ist (oder wenn die App die Übertragung 60 Sekunden lang nicht abnimmt); was übrig bleibt (etwa ein abgebrochener Export), räumt er beim Start und Beenden von `zettel-host` und bei „Alle Geschäftsdaten löschen“ auf. Backups enthalten den Cache-Ordner nicht.

Im App-Daten-Verzeichnis liegen:

- `zettel.db` — die SQLite-Datenbank mit Kunden, Lieferanten, Rechnungen, Angeboten, Ausgaben, Vorgängen, Pauschalen, Anlagen, Projekten und Zeiteinträgen, eingelesenen Kontoumsätzen, Kontoauszug-Salden und Bankkonten, Einstellungen (inkl. Bankverbindung und Mail-Vorlagen), Änderungsprotokoll und Rechnungssiegeln
- `zettel-sandbox.db` — separate DB für den Sandbox-Modus (nur wenn aktiviert)
- `sandbox.flag` — Marker-Datei für den aktiven Modus
- `tenants.json` — Liste deiner Mandanten (Name und Pfad der jeweiligen Datenbank) und der aktive Mandant
- `eric-consent.json` — Zeitpunkt, zu dem du die Datenschutzhinweise der Steuerverwaltung vor dem ersten Versand an ELSTER zur Kenntnis genommen hast
- `eric-pending/` — eine Abgabe, die ELSTER angenommen hat, bis ihr Abgabevermerk gespeichert ist: die gesendeten Kennzahlen bzw. Zeilen der ZM, Transferticket, Zeitpunkt der Annahme, welcher Datenbestand, und das Übermittlungsprotokoll. Zettel löscht den Ordner der Abgabe, sobald der Vermerk steht; meist ist er nach Sekunden weg.

  Länger bleibt er bei einer Abgabe aus einem anderen Datenbestand (bis dieser wieder geöffnet ist oder du sie im Sendedialog nach dem Speichern des Protokolls verwirfst) und bei einer, deren `filing.json` Zettel nicht lesen kann (der Dialog nennt den Ordner; löschen musst du ihn dann selbst)
- `pending_restore/` — temporärer Ordner während eines Restore-Vorgangs (wird nach Anwendung gelöscht)
- `zettel.db.bak` (bzw. `<name>.db.bak` bei Mandanten-Datenbanken) — nach einer Vollwiederherstellung die vorherige Datenbank samt WAL-Dateien, im selben Ordner wie die Datenbank. Zettel überschreibt sie erst bei der nächsten Vollwiederherstellung und löscht sie sonst nicht

Eigene Mandanten-Datenbanken können an einem von dir gewählten Ort liegen (z. B. in einem Cloud-Ordner); Zettel legt sie dann dort ab.

**Nichts davon wird von Zettel hochgeladen, gesynct oder geteilt.** Liegt ein Ordner in einem Cloud-Dienst, den du selbst eingerichtet hast (z. B. OneDrive), synchronisiert dieser Dienst ihn.

### Änderungsprotokoll und Rechnungssiegel

Für die GoBD-Nachvollziehbarkeit protokolliert Zettel Änderungen in der Datenbank:

- **Änderungsprotokoll (`audit_log`):** Jede Änderung an Rechnungen, Angeboten, Positionen, Zahlungen, Mahnungen, Ausgaben und ihren Zahlungen, Kunden, Lieferanten, Einstellungen, Kleinunternehmer-Status, Ausgabenkategorien, Vorgängen, Pauschalen, Anlagen, Bankkonten, Kontoumsätzen und Kontoauszug-Salden wird mit Zeitpunkt sowie **alten und neuen Werten** gespeichert. Dazu gehören auch personenbezogene Daten deiner Kunden und Lieferanten (z. B. Name, Anschrift, E-Mail) und deine Bankverbindung.
- **Kontoumsätze:** Ein eingelesener Kontoauszug wird vollständig gespeichert, mit Name, IBAN und Verwendungszweck der Gegenpartei, auch private Umsätze eines gemischt genutzten Kontos, die du als „kein Betriebsvorgang“ markierst. Sie stehen damit auch im Änderungsprotokoll. Von Auszügen im Format CAMT.053 oder MT940 speichert Zettel zusätzlich Anfangs- und Schlusssaldo je Auszug, damit die Saldenprüfung eine Lücke zwischen den Auszügen findet. Lies nur Auszüge der Konten ein, die du für das Geschäft brauchst.
- **Rechnungssiegel (`invoice_seals`):** SHA-256-Hashes und Zeitpunkte zu ausgestellten Rechnungen.
- Beide Tabellen sind **append-only**: Datenbank-Trigger verhindern das Ändern und Löschen einzelner Zeilen. Das schützt vor Versehen und macht Änderungen sichtbar, die an der Hash-Kette vorbei erfolgen, ist aber kein kryptografischer Schutz (kein geheimer Schlüssel, kein externer Anker): Wer die Datenbank mit einem SQLite-Werkzeug bearbeitet, kann die Trigger entfernen und die Kette neu berechnen. Dagegen helfen Zugriffsschutz auf deinen Rechner und Backups an getrennten Orten.
- **Teil-Wiederherstellung:** Sie ersetzt nur die Kunden, entfernt dafür kurzzeitig die Trigger und stellt sie wieder her. Protokoll und Siegel bleiben unverändert, das Protokoll erhält einen Eintrag `restore`. Bis Version 0.27 konnte eine Teil-Wiederherstellung des Bereichs Rechnungen `invoice_seals` durch die Siegel des Backups ersetzen; auch das steht als `restore` im Protokoll.

## Änderungsprotokoll und Löschung

Das Änderungsprotokoll überlebt die Funktion „Alle Geschäftsdaten löschen“ (**Einstellungen → Gefahrenbereich**); auch ein gelöschter Kunde bleibt dort mit seinen früheren Werten sichtbar. Aus der App heraus lässt sich das Protokoll nicht bearbeiten, und auch nach Ablauf der Aufbewahrungsfristen lassen sich einzelne Einträge nicht selektiv bereinigen.

Es verschwindet nur, wenn die Datenbank-Datei selbst gelöscht oder durch eine Vollwiederherstellung ersetzt wird.

„Alle Geschäftsdaten löschen“ entfernt außerdem nur Datensätze in der Datenbank. Nicht berührt werden:

- die erzeugten PDFs (`Rechnungen/`, `Angebote/`, `Mahnungen/`, `Eingangsrechnungen/`, `Vorgaenge/`), die Belege in `Eingang/`, das Logo in `Logo/` und alle Backups in `Backups/`
- das **unverschlüsselte** Sicherheits-Backup `pre-wipe-…zip`, das Zettel vor dem Löschen in den Backup-Ordner schreibt; es enthält die Daten von vor dem Löschen im Klartext
- die vorherige Datenbank `zettel.db.bak` nach einer Vollwiederherstellung

Diese Dateien löschst du bei einem Löschwunsch selbst (auch in Cloud-Ordnern, Papierkorb und externen Backups).

### Löschung und Einschränkung

Ein Löschwunsch nach Art. 17 DSGVO kann mit gesetzlichen Aufbewahrungspflichten zusammentreffen (Art. 17 Abs. 3 lit. b DSGVO nimmt Verarbeitungen, die zur Erfüllung einer rechtlichen Verpflichtung erforderlich sind, von der Löschpflicht aus; Fristen siehe [Aufbewahrungsfristen](/Zettel/recht/gobd/#aufbewahrungsfristen)). Dabei gilt:

- Die Ausnahme trifft nur Daten, die tatsächlich einer Aufbewahrungspflicht unterliegen (z. B. Rechnungen, Belege, Buchführungsunterlagen), und nur bis zum Ablauf der Frist. Daten ohne Aufbewahrungspflicht (z. B. ein Kontakt ohne Beleg, interne Notizen) fallen nicht unter Art. 17 Abs. 3 lit. b und sind auf Wunsch zu löschen.
- Während der Aufbewahrungsfrist kommt statt der Löschung eine **Einschränkung der Verarbeitung** (Art. 18 DSGVO) in Betracht: Die Daten werden nur noch aufbewahrt, nicht mehr genutzt. Eine technische Sperrfunktion bietet Zettel dafür nicht; du setzt sie organisatorisch um (nicht mehr verwenden, Zugriff beschränken).
- Nach Ablauf der Fristen ist ein Löschwunsch zu erfüllen. Weil sich das Änderungsprotokoll nicht selektiv bereinigen lässt (s. o.), bleibt dafür nur, die Datenbank neu anzulegen und die Daten zu übernehmen, die weiter benötigt werden.

Wie du im Einzelfall vorgehst, klärst du mit deinem Steuerberater oder deiner Datenschutzberatung — **keine Rechtsberatung**.

## Browser- und WebView-Daten

Zettel rendert seine UI in einem System-WebView (WebView2 auf Windows, WKWebView auf macOS, WebKitGTK auf Linux). Der WebView speichert intern:

- `localStorage` — UI-Präferenzen und Merker: Theme (`zettel.theme`), Sortierung der Listen (`zettel.sort.*`), Standard-Zeitraum der Übersicht, Update-Kanal (`zettel.update_channel`), „Onboarding nicht mehr anzeigen“ pro Datenbank, die zuletzt eingegebene Berater-/Mandantennummer und Stapelbezeichnung des DATEV-Exports (`zettel.datev-export`), das Datum des letzten DATEV-Exports (`zettel.datev-last-export:<Datenbank-URL>`, je Datenbank) und ein Merker zum letzten fehlgeschlagenen Auto-Backup.

  Dazu kommt die Liste „Zuletzt geöffnet“ der globalen Suche (`zettel.search.recents:<Datenbank-URL>`, je Datenbank, also getrennt für jeden Mandanten und die Sandbox, bis zu 5 Treffer): Sie speichert Belegnummer und Anzeigetexte (z. B. Kunden- oder Lieferantenname) der zuletzt geöffneten Treffer, also **personenbezogene Daten**.
- `sessionStorage` — die Listenfilter (`zettel.filters.*`); sie enden mit dem Schließen der App
- Caches für Schriftarten und gebundelte Assets

„Alle Geschäftsdaten löschen“ räumt diese WebView-Daten nicht auf: Die „Zuletzt geöffnet“-Liste kann einen gelöschten Kunden weiter nennen, bis sie durch neue Treffer verdrängt wird. Eine eigene Löschfunktion dafür gibt es in Zettel nicht; die Daten liegen im WebView-Profil deines Benutzerkontos und verlassen das Gerät nicht.

## Ausgehende Netzwerkverbindungen

Zettel hat exakt drei Funktionen, die das Internet kontaktieren — alle mit klar definierten Endpunkten (verbunden ruft der Zettel Server den Wechselkurs ab, siehe [EZB-Wechselkurs](#ezb-wechselkurs); auf Wunsch sucht er außerdem nach neuen Versionen seiner selbst, siehe [Update-Prüfung des Zettel Servers](#update-prüfung-des-zettel-servers)):

### GitHub Updater

- Endpunkt stabiler Kanal: `https://github.com/jonax1337/zettel/releases/latest/download/latest.json`; Endpunkt Beta-Kanal: `https://github.com/jonax1337/zettel/releases/download/beta-feed/latest.json`; die Ed25519-Signatur steht in der `latest.json`. Der Installer wird erst heruntergeladen, wenn du bei der Update-Meldung auf „Installieren“ klickst (GitHub leitet den Download auf `*.githubusercontent.com` um)
- Mit dem Zettel Server verbunden (Betriebsart „Verbunden“) und neuerem Server: Endpunkt `https://github.com/jonax1337/zettel/releases/download/v<Version>/latest.json`, wobei `<Version>` die Version ist, mit der dein Zettel Server läuft (nur die Version, die der Server meldet und Zettel als gültige Versionsnummer erkannt hat). Zettel installiert dann nur genau diese Version, damit die Verbindung zum Server erhalten bleibt; die Signatur wird wie sonst geprüft. Ist der Server gleich alt oder älter, ruft Zettel höchstens den Endpunkt des gewählten Kanals ab und installiert nichts
- Inhalt: ein HTTPS-Abruf einer statischen Datei; der Versionsvergleich passiert lokal in der App. Wie bei jedem Abruf sieht GitHub technisch bedingt deine IP-Adresse
- Frequenz: automatisch kurz (etwa 10 Sekunden) nach dem App-Start und manuell über „Nach Updates suchen“ unter **Einstellungen → Updates**
- Die Wahl **stabil/beta** triffst du unter **Einstellungen → Updates** („Beta-Updates erhalten“); sie wird im `localStorage` unter `zettel.update_channel` gespeichert
- **Nicht abschaltbar:** Es gibt keinen Schalter, der die Prüfung deaktiviert. Offline schlägt sie still fehl; wer keine Prüfung will, betreibt die App offline bzw. sperrt den Zugriff auf GitHub (`github.com` und `*.githubusercontent.com`) in seiner Firewall
- Nachprüfen im Code: `@tauri-apps/plugin-updater`, Kanal-Logik und Abruf einer festen Version in `src-tauri/src/updates.rs`, Entscheidung in `src/lib/device/update-gate.ts`

### EZB-Wechselkurs

- Endpunkt: `https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml`
- Inhalt: GET-Request ohne Parameter, keine Identifikation
- Frequenz: **nur on-demand**, wenn du eine Rechnung in einer Fremdwährung erstellst und auf „EZB-Kurs“ klickst
- Wer ruft ab: lokal die Desktop-App. Verbunden ruft der Zettel Server den Kurs ab (der Befehl läuft dort, wo die Daten liegen); der Server braucht dafür Zugang zum Internet, die Desktop-App fragt die EZB dann nicht selbst
- **Abschaltbar:** einfach den Kurs manuell eintippen
- Nachprüfen im Code: `src-tauri/core/src/exchange.rs` (der Abruf, dort steht auch die Adresse), `src-tauri/src/exchange.rs` (der Befehl der Desktop-App)

### Versand an ELSTER

Der Versand läuft über ERiC, die Bibliothek der Steuerverwaltung.

- Endpunkt: die Annahmeserver der Steuerverwaltung; ERiC wählt sie selbst und verschlüsselt die Daten mit deinem ELSTER-Zertifikat
- Inhalt: die Umsatzsteuer-Voranmeldung, die Umsatzsteuererklärung oder die Anlage EÜR mit AVEÜR (Steuernummer, Wirtschafts-Identifikationsnummer, Name, Anschrift, Telefon, E-Mail und Art des Betriebs aus den Einstellungen, Kennzahlen) oder die Zusammenfassende Meldung (eigene USt-IdNr., Name und Anschrift aus den Einstellungen, USt-IdNr. deiner Kunden in anderen EU-Staaten mit den Summen; ELSTER leitet sie an das Bundeszentralamt für Steuern weiter) und, wie bei jeder ELSTER-Software, Angaben zu Betriebssystem und Software, die ERiC selbst ermittelt; Einzelheiten in den Datenschutzhinweisen der Steuerverwaltung, die Zettel vor dem ersten Versand zeigt
- Frequenz: **nur, wenn du „Senden“ klickst**; „Prüfen“ läuft lokal ohne Verbindung
- Zertifikat und PIN: Zettel merkt sich den Pfad der Zertifikatsdatei (`localStorage`, `zettel.eric_certificate`), nie die PIN. Die Datei liest Zettel nur zum Senden
- Protokolldateien: ERiC schreibt `eric.log` in den Log-Ordner der App (Windows `%LOCALAPPDATA%\digital.laux.zettel\logs\eric`, macOS `~/Library/Logs/digital.laux.zettel/eric`, Linux `~/.local/share/digital.laux.zettel/logs/eric`). Zettel liest und sendet sie nicht; du kannst sie jederzeit löschen
- Das Übermittlungsprotokoll (PDF) speichert Zettel mit dem Abgabevermerk unter `Steuer/<Art>/<Jahr>/` im Dokumente-Ordner des Datenbestands (verbunden auf dem Zettel Server); bis dahin liegt es mit den gesendeten Werten in `eric-pending/` im App-Datenordner (siehe oben)
- „Prüfen“ und „Senden“ gibt es erst, nachdem du die Datenschutzhinweise geöffnet und ihre Kenntnisnahme bestätigt hast
- **Abschaltbar:** nicht senden; die XML-Datei für Mein ELSTER und das Abtippen gehen weiter
- Nachprüfen im Code: `src-tauri/src/eric/`

Es gibt **keine** weiteren ausgehenden Verbindungen. Insbesondere:

- Kein Analytics (Google Analytics, Plausible, Matomo, Mixpanel, etc.)
- Kein Error-Reporting (Sentry, Bugsnag, Rollbar, etc.)
- Kein Telemetrie-Ping
- Keine Font-CDNs (die Schriften Nunito und Nunito Sans sind lokal gebundelt)
- Keine Auth-Provider, keine Cloud-Sync, keine Backups in fremde Clouds

Das kannst du selbst verifizieren — z.B. mit Wireshark/Little Snitch/`tcpdump` oder schlicht offline arbeiten.

### Mail-Übergabe

„Per E-Mail senden“ (Rechnungen, Angebote, Mahnungen) baut **keine** Verbindung auf: Zettel übergibt Empfänger, Betreff, Text und PDF an dein lokales Mail-Programm (Windows: Simple MAPI, macOS: Mail.app, Linux: `xdg-email`; Fallback: `mailto:`-Link plus Anzeige des PDF-Ordners). Versendet wird dort, mit den Servern und Einstellungen deines Mail-Programms.

Zettel hat keine SMTP-Anbindung, speichert keine Zugangsdaten und keine Kopie der gesendeten Nachricht. In der Datenbank liegen nur die **Mail-Vorlagen** (Betreff und Text je Dokumenttyp) in den Einstellungen.

## Zettel Server

Den Zettel Server gibt es als Docker-Container (Image und Compose-Datei) für einen Rechner, den du selbst betreibst (NAS, Server zu Hause oder gemietet). Er hält eine eigene Datenbank und einen eigenen Belegordner; mit ihm sprechen die Handy-App und, in der Betriebsart „Verbunden“, die Desktop-App. Betrieb und Einrichtung: [Zettel Server: Überblick](/Zettel/server/ueberblick/).

### Wo die Daten liegen

Die Daten liegen im Datenverzeichnis, das du beim Start angibst: `zettel.db` (dieselben Inhalte wie die Datenbank der Desktop-App, siehe oben), `documents/` (Belege, auch die vom Handy fotografierten unter `documents/Eingang/`), `state/` (Zertifikat und privater Schlüssel des Servers, gekoppelte Geräte mit Name, Rolle, Plattform, Kopplungs- und letztem Kontaktzeitpunkt, Tokens nur als SHA-256-Hash, Schlüssel des Steuerkanals der Kommandozeile, Hash des Passworts der Verwaltung, Ereignisprotokoll der Verwaltung), `cache/` (dort liegen die Dateien der PDF-Vorschau, wenn eine verbundene Desktop-App eine anfordert; der Server löscht sie beim Start und beim Beenden von `zettel-host`, wie die App es lokal tut; dasselbe gilt für das Jahresarchiv und die Betriebsprüfung in `cache/archives/`, jeder Export in einem eigenen Unterordner, den der Server löscht, sobald die ZIP-Datei vollständig gesendet ist, auch bei „Alle Geschäftsdaten löschen“; dazu die Dateien, die sie hochlädt: Der Server löscht beim Start alle diese Dateien und danach stündlich die, die älter als 24 Stunden sind).

Die PDFs und E-Rechnungs-XML einer verbundenen Desktop-App erzeugt der Python-Sidecar auf dem Server, im Dokumente-Ordner dort; er sendet nichts ins Netz.

Dasselbe gilt für die Prüfung einer E-Rechnung (der mitgelieferte KoSIT-Validator läuft als Java-Prozess auf dem Server, mit der mitgelieferten Java-Laufzeit; der Bericht des Validators und, bei einer PDF-Datei, die daraus gelesene XML liegen für die Dauer der Prüfung in einem eigenen Ordner unter `cache/zettel-validator/` und werden danach gelöscht (Reste eines abgestürzten Laufs räumt die nächste Prüfung nach einer Stunde weg); unter Linux und macOS gehört der Ordner nur dem Benutzer, unter dem der Server läuft) und für das Jahresarchiv (die ZIP-Datei entsteht auf dem Server, in `cache/archives/`).

Der Server legt von Datenbank und Belegen Backups an (`documents/Backups/`, ZIP-Dateien im Format der Desktop-App, unverschlüsselt, die automatischen (sieben, eines je Wochentag, das nächste überschreibt das alte) und die von dir angestoßenen; ein Backup, das du von anderswo einspielst, legt er unverändert als `import-…zip` dazu); sie enthalten dieselben Daten wie der Datenbestand und gehören in deine eigene Sicherung.

Im Begleitbetrieb (Vorschau) nutzt er stattdessen Datenbank und Dokumente-Ordner der Desktop-App.

### Was übertragen wird

Übertragen werden zwischen Handy und Server die Daten, die die Handy-App anzeigt oder erfasst (Übersicht, Kunden, Rechnungen, Projekte, Zeiten, fotografierte Belege), zwischen einer verbundenen Desktop-App und dem Server alles, was ihre Seiten zeigen oder ändern, und die Dateien, die du wählst (siehe [Desktop-App verbunden](#desktop-app-verbunden)), immer über TLS.

Außer dem EZB-Wechselkurs auf Klick (siehe [EZB-Wechselkurs](#ezb-wechselkurs)) und der Update-Prüfung, die du erst einschalten musst (siehe [Update-Prüfung des Zettel Servers](#update-prüfung-des-zettel-servers)), hat der Server keine Ziele: Er sendet keine Telemetrie und gibt nichts an den Hersteller.

Wenn du das [Selbst-Update](/Zettel/server/aktualisieren/#selbst-update-compose-einschaltbar) einschaltest, ändert sich das für den Server nicht: Auch dann lädt er nichts und sendet nichts. Der Updater hat kein Netzwerk. Das neue Image zieht der Docker-Dienst deines Hosts aus `ghcr.io` (GitHub Container Registry), und zwar erst, wenn du ein Update anforderst; dabei sieht GitHub die Adresse deines Hosts und welche Version er lädt, wie bei jedem `docker compose pull` von Hand. Der Feed, der eine Version beschreibt, kommt von dir (Datei am Release, mit `--feed` übergeben) oder, wenn du die Update-Suche eingeschaltet hast, von dieser Suche ([Update-Prüfung](#update-prüfung-des-zettel-servers)); der Updater selbst lädt keinen Feed.

### Auf dem Handy

Die Handy-App hält Adresse des Servers, Fingerabdruck seines Zertifikats und das Geräte-Token im Schlüsselspeicher des Telefons (Android Keystore, iOS-Schlüsselbund), nur für dieses Gerät. Die Kamera liest den QR-Code zum Koppeln (ein Bild davon wird nicht gespeichert) und fotografiert Belege.

Gelesenes (Übersicht, Kunden mit Kontakt und Adresse, offene Rechnungen, Projekte) bleibt als letzter Stand im Cache-Ordner der App, damit es offline lesbar ist; der Ordner gehört unter Android und iOS nicht zu den Sicherungen, und das System darf ihn bei Platzmangel leeren. Sperrt der Server das Telefon oder kennt es nicht mehr, löscht die App den letzten Stand bei der nächsten Anfrage.

Anrufen, E-Mail und Route übergeben Nummer, Adresse oder Anschrift an die Telefon-, Mail- oder Karten-App des Handys. Auf dem Handy erfasste Zeiten und ein auf dem Handy laufender Timer (Projekt, Datum, Dauer oder Uhrzeiten, Beschreibung) liegen bis zum Senden im Ausgangskorb im Datenordner der App; gesendete Vorgänge bleiben dort sieben Tage sichtbar, dann löscht die App sie.

Fotografierte oder gewählte Belege liegen bis zum Senden als Datei im Datenordner der App und werden nach dem Senden oder Verwerfen gelöscht. Ein Foto bereitet die App vorher auf: aufrecht, höchstens 2500 Pixel lange Kante, als JPEG ohne die Metadaten der Kamera (etwa den Aufnahmeort); PDFs, XML-Dateien, Bilder in HEIC oder TIFF und Bilder, die die App nicht lesen kann, gehen unverändert, mit ihren Metadaten.

Unter Android legt die Kamera-App das Foto zuerst im Bilderordner der App ab, den nur die App selbst lesen kann; die App löscht es, sobald sie ihre Kopie hat. Der Server benennt einen Beleg nach dem Zeitpunkt der Aufnahme (bei einer gewählten Datei: ihrer letzten Änderung). Die Kamera fragt beim ersten Foto nach der Erlaubnis.

Die Demo („Ohne Server ausprobieren“) hält ihre Beispieldaten und was in ihr erfasst wird in einer Datei im Datenordner der App; sie spricht mit keinem Server, ein in ihr aufgenommenes Foto löscht die App nach dem Übergeben wie sonst nach dem Senden. Beenden und Koppeln löschen die Demo. Koppeln und Entkoppeln löschen den Ausgangskorb mit seinen Belegen und einen laufenden Timer.

Entkoppeln löscht die Angaben und den letzten Stand auf dem Handy; am Server bleibt das Gerät eingetragen und lässt sich dort sperren. Unter Android nimmt sich die App von System-Sicherungen und Geräteumzug aus, unter iOS ist ihr Datenordner von iCloud- und Computer-Sicherungen ausgenommen.

### Desktop-App verbunden

Betriebsart „Verbunden“. Unter **Einstellungen → Zettel Server** lässt sich die Desktop-App mit einem Zettel Server koppeln (Rolle „Desktop“). Ohne Kopplung arbeitet sie lokal, und kein Teil davon spricht mit einem Server. Beim Koppeln schickt sie den Code, den von dir gewählten Namen des Rechners und das Betriebssystem (`windows`, `macos` oder `linux`) an den Server.

Adresse, Fingerabdruck und Token liegen danach nur im Schlüsselspeicher des Betriebssystems (Anmeldeinformationsverwaltung unter Windows, Schlüsselbund unter macOS, Secret Service unter Linux) unter dem Namen der App; ohne Schlüsselspeicher koppelt sie nicht.

Die Betriebsart (lokal oder verbunden) wählst du dort selbst; die App merkt sie sich als Datei `connected.flag` im App-Datenordner, die nur verbunden existiert, und sie gilt nach einem Neustart.

Verbunden legt dieser Rechner keine Kopie des Datenbestands an (Kopien einzelner Dateien: siehe oben); der Datenbestand dieses Rechners bleibt unverändert liegen und erscheint nach dem Zurückwechseln wieder, beide Bestände gleichen sich nicht ab (zum Umziehen dient ein Backup, siehe [Backup und Umzug](/Zettel/server/backup-und-umzug/)).

Verbunden gehen die Daten, die eine Seite zeigt oder ändert, über TLS zum Server, ebenso jede Datei, die du wählst oder ablegst (Beleg, Kontoauszug, Abgabeprotokoll, Logo, Datei zum Prüfen oder Auslesen): Die App liest sie und lädt sie auf deinen eigenen Server hoch; Die hochgeladene Datei löscht der Server aus `cache/uploads/`, beim Start (dann alle) und danach stündlich, wenn sie älter als 24 Stunden ist; Kopien, die ein Import in den Dokumente-Ordner dort anlegt, und das Logo bleiben.

Die Texterkennung eines Belegs läuft weiter auf deinem Rechner, mit der Originaldatei, wenn du den Beleg hier gewählt hast; einen Beleg, der schon auf dem Server liegt (etwa vom Handy im Eingang), holt die App dafür in `server-files/` ihres Cache-Ordners und löscht die Kopie gleich nach dem Lesen.

Eine Abgabe an ELSTER baut die App aus den Daten des Servers und sendet sie von diesem Rechner aus (ERiC, Zertifikat und PIN bleiben hier); Abgabevermerk und Übermittlungsprotokoll gehen danach an den Server; verbunden öffnet die App die Datenbank auf dem Rechner nicht und sichert sie auch nicht automatisch. Mandanten und Sandbox gibt es verbunden nicht.

Zusätzlich fragt die App den Server nach seinem Zustand (beim Start, dann alle 30 Sekunden, bei fehlender Verbindung alle 5 Sekunden, und wenn das Fenster den Fokus zurückbekommt, solange die Verbindung besteht oder fehlt; ein gesperrtes oder unbekanntes Gerät fragt nicht von selbst nach) und zeigt ihn in den Einstellungen und der Seitenleiste; die Geräte des Servers zeigt und verwaltet die Verwaltung des Servers im Browser, nicht die App.

Das geht nur zum gekoppelten Server und mit dem Token der App. Außerdem fragt die App den Server, solange die Verbindung steht, laufend, welche Bereiche andere Geräte geändert haben (eine Anfrage, die der Server bis zu 25 Sekunden offen hält, dann die nächste; ändert sich laufend etwas, höchstens eine je Sekunde); die Antwort nennt nur Bereiche wie Rechnungen, Zeiten oder Eingang, keine Inhalte.

Arbeitet die gekoppelte App lokal, fragt sie den Server nur, wenn du unter **Einstellungen → Zettel Server** „Server prüfen“ wählst (und beim Koppeln). Entkoppeln löscht den Eintrag im Schlüsselspeicher; am Server bleibt das Gerät eingetragen und lässt sich dort sperren.

### Update-Prüfung des Zettel Servers

Auf Wunsch kann der Zettel Server nachsehen, ob es eine neuere Version von ihm gibt. Das ist **ausgeschaltet**, bis du es einschaltest (bei der Einrichtung im Browser mit „Nach neuen Versionen suchen“ oder später in der Verwaltung unter **Updates**); ein Update des Servers schaltet es nie von selbst ein.

- Endpunkt stabiler Kanal: `https://github.com/jonax1337/zettel/releases/latest/download/server.json` samt `server.json.sig`; Endpunkt Beta-Kanal: `https://github.com/jonax1337/zettel/releases/download/beta-feed/server.json` samt Signatur. GitHub leitet auf `*.githubusercontent.com` um; andere Ziele folgt der Server nicht
- Inhalt: zwei Abrufe von Dateien (mit Weiterleitungen innerhalb von GitHub), ohne Cookies und ohne Kennung des Servers (nur `User-Agent: zettel-server`); der Versionsvergleich passiert lokal. Wie bei jedem Abruf sieht GitHub technisch bedingt die IP-Adresse des Servers. Die Datei muss zur Signatur des App-Updaters passen, sonst verwirft der Server sie
- Frequenz: kurz nach dem Start, wenn die letzte Prüfung über 20 Stunden zurückliegt, danach einmal am Tag und auf „Jetzt prüfen“ (höchstens einmal pro Minute). Dazu einmal, wenn du über die Verwaltung ein Update installieren lässt und der Server den geprüften Feed nach einem Neustart nicht mehr im Speicher hat
- Einstellung und letztes Ergebnis stehen in `state/updates.json` (nicht in Backups); der Kanal folgt zunächst der installierten Version (Vorabversion: Beta) und lässt sich in der Verwaltung ändern
- Der Server lädt außer diesen beiden Dateien nichts und installiert nichts selbst: Er zeigt, dass eine Version verfügbar ist. Aktualisieren kann ihn nur das [Selbst-Update](/Zettel/server/aktualisieren/#selbst-update-compose-einschaltbar), das du getrennt einschaltest, und erst, wenn du ein Update anforderst
- Nachprüfen im Code: `server/src/update-check.ts`

### Verwaltung im Browser

Der Server hat unter `/admin` eine Verwaltung, in die du dich mit einem Passwort anmeldest, das du bei der Einrichtung im Browser festlegst. Vom Passwort speichert der Server nur einen Hash (`state/admin-password.json`, nicht in der Datenbank und nicht in Backups).

Der Server führt ein Ereignisprotokoll der Verwaltung (`state/admin-events.json`): die letzten 200 Aktionen (Anmeldung und fehlgeschlagene Anmeldung, Abmelden, Passwort gesetzt, geändert oder zurückgesetzt, Geräte umbenannt, gesperrt, entsperrt oder entfernt, Kopplungscode erzeugt, Name oder Adresse geändert, Einstellungen der Update-Suche geändert, Einrichtung abgeschlossen, Backup erstellt, heruntergeladen, hochgeladen oder eingespielt) mit Zeitpunkt und der IP-Adresse des Clients, auch die Aktionen der Kommandozeile auf dem Server.

Passwörter, Sitzungskennungen und Cookies stehen nie darin. Die Datei liegt in `state/` (nur für den Benutzer des Servers lesbar), du siehst sie in der Verwaltung unter Protokoll. Nichts davon verlässt den Server.

### Protokoll

Der Server schreibt je Anfrage Zeitpunkt, Methode, Pfad, Status und Dauer auf die Standardausgabe, ohne Parameter, Inhalt, Token oder Adresse des Geräts. Eine verbundene Desktop-App hinterlässt so eine Zeile `GET /api/core/events` etwa alle 25 Sekunden, solange sich nichts ändert, und bis zu eine je Sekunde, solange sich laufend etwas ändert.

Dazu kommen Name und Kennung eines Geräts, wenn es gekoppelt, gesperrt oder entsperrt wird, und bei einem Fehler dessen Text. Adressen hält er sonst nur im Arbeitsspeicher, um Fehlversuche zu begrenzen; nach einem Neustart sind sie weg. Ausnahme sind die Aktionen der Verwaltung: Das Ereignisprotokoll (siehe oben) und die Zeilen `Verwaltung: …` im Protokoll nennen die Adresse des Clients, nie ein Passwort.

Wohin die Standardausgabe geht (Terminal, systemd-Journal, Container-Log), bestimmst du.

### Gemieteter Server oder Hosting

Läuft der Server bei einem Anbieter, verarbeitet dieser die Geschäftsdaten deiner Kunden in deinem Auftrag. Dafür brauchst du mit ihm einen Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO). Auf einem eigenen Gerät zu Hause entfällt das.

### Löschen

Ein gesperrtes Gerät verliert sofort den Zugriff. Für die Daten im Datenverzeichnis gelten dieselben Regeln wie für die Desktop-App (Abschnitte [Änderungsprotokoll und Löschung](#änderungsprotokoll-und-löschung) und [Löschung und Einschränkung](#löschung-und-einschränkung)).

## DSGVO

Da Zettel keine personenbezogenen Daten an einen Verantwortlichen außerhalb deiner Geräte überträgt, ist Zettel selbst kein „Auftragsverarbeiter“ im Sinne der DSGVO (Art. 28). Das gilt auch für den Zettel Server: Er läuft bei dir, nicht beim Hersteller. Ein Hoster, bei dem du ihn betreibst, ist dagegen Auftragsverarbeiter (siehe [Zettel Server](#zettel-server)).

**Du als Nutzer bist Verantwortlicher** für die Daten deiner Kunden und Lieferanten, die du in Zettel speicherst. Das umfasst u.a.:

- Erfüllung von Auskunfts-, Berichtigungs-, Löschungs- und Einschränkungs-Pflichten (Art. 15–18 DSGVO) gegenüber deinen Kunden — beachte dabei den Abschnitt [Änderungsprotokoll und Löschung](#änderungsprotokoll-und-löschung)
- Technisch-organisatorische Maßnahmen (Art. 32 DSGVO) — Geräteverschlüsselung, Backups, Zugriffsschutz auf deinen Rechner
- Aufbewahrungsfristen nach § 147 AO (siehe [Aufbewahrungsfristen](/Zettel/recht/gobd/#aufbewahrungsfristen))

Zettel unterstützt dich dabei durch:

- **Lokale Speicherung** — keine Auftragsverarbeitungsvereinbarung mit einem Cloud-Anbieter nötig, solange du den Zettel Server, wenn überhaupt, auf eigener Hardware betreibst
- **Verschlüsselte Backups** (AES-256-GCM + Argon2id) — siehe [Backup](/Zettel/daten/backup/) (im Code: `src-tauri/core/src/crypto.rs`)
- **Restore** komplett oder nur der Kunden und **Sandbox-Modus** zum Testen ohne Risiko für die Echtdaten
- **Datenexport** über Backup-ZIP, DATEV-CSV, UStVA- und Anlage-EÜR-CSV, die UStVA als XML-Datei für Mein ELSTER, das Änderungsprotokoll als CSV und die XRechnung-XML

## Cookies, Tracking und Werbung

Keine in der Desktop-App und der Handy-App, kein Tracking, keine Werbung. Eine Ausnahme hat der Zettel Server, wenn du ihn betreibst: Die Verwaltung im Browser setzt nach der Anmeldung ein Sitzungs-Cookie (`__Host-zettel-admin`).

Es ist für die Anmeldung unbedingt erforderlich, enthält nur eine zufällige Kennung, hat kein festes Ablaufdatum (ein Sitzungs-Cookie) und wird nur an deinen eigenen Server gesendet; der Server beendet die Sitzung nach 30 Minuten ohne Anfrage, nach 12 Stunden oder beim Abmelden. Es dient nicht der Wiedererkennung und geht an niemanden.

## Kontakt

Fragen zum Datenschutz: Issue im [GitHub-Repo](https://github.com/jonax1337/zettel/issues) öffnen.

Sicherheitsrelevante Themen: siehe [Sicherheit](/Zettel/recht/sicherheit/) und den Meldeweg in [`SECURITY.md`](https://github.com/jonax1337/zettel/blob/main/SECURITY.md).

## Siehe auch

- [GoBD und Aufbewahrung](/Zettel/recht/gobd/)
- [Sicherheit](/Zettel/recht/sicherheit/)
- [Speicherorte](/Zettel/daten/speicherorte/)
- [Backup](/Zettel/daten/backup/)
- [Zettel Server: Überblick](/Zettel/server/ueberblick/)
