# Changelog

Alle nennenswerten Änderungen an Zettel werden hier dokumentiert.
Das Format orientiert sich an [Keep a Changelog](https://keepachangelog.com/de/1.1.0/),
Versionen folgen [Semantic Versioning](https://semver.org/lang/de/).

## [Unreleased]

### Added
- **Signierter Update-Feed für den Zettel Server (intern).** Nach dem Push des Images zu GHCR schreibt die Release-CI `server.json` (Version, Image-Digest) mit minisign-Signatur `server.json.sig` an das Release und in den Beta-Feed; Grundlage für den Update-Hinweis der Verwaltung, noch ohne sichtbare Wirkung.

## [0.31.0]

### Fixed
- **Veraltete Hinweise in der App korrigiert.** Die Einkommensteuer-Seite behauptete, Zettel habe keine ELSTER-Anbindung; jetzt nennt sie, was Zettel senden kann (UStVA, Umsatzsteuererklärung, ZM, EÜR, wenn ERiC verfügbar ist) und dass die Einkommensteuererklärung nicht dazugehört. Die ZM verlinkt für die USt-IdNr. auf Einstellungen › Steuern statt auf Unternehmen. UStVA und DATEV-Export nennen auch teilbezahlte Belege, die sie schon immer mitzählen. Der Hinweis zu einem gesperrten Gerät sagt, wo man es entsperrt, und „Alle Geschäftsdaten löschen“ zählt vollständig auf, was es entfernt.
- **Weitere Jahreseinkünfte meinen das zu versteuernde Einkommen.** In den Steuer-Einstellungen nannte das Feld „Weitere Jahreseinkünfte“ das zu versteuernde Einkommen, der Hinweis darunter verlangte aber das Brutto-Jahresgehalt. Gerechnet hat die Steuerrücklage immer mit dem zvE; wer dem Hinweis folgte und das Brutto eintrug, bekam eine zu hohe Rücklage (bei 50.000 € Brutto statt 38.000 € zvE und 5.850 € Gewinn rund 13 %, 2.303 € statt 2.039 € ESt und KiSt). Label und Hinweis verlangen jetzt einheitlich das zvE ohne den Gewinn aus Zettel und sagen, wo es steht (letzter Steuerbescheid, Zeile „zu versteuerndes Einkommen“, abzüglich eines dort schon enthaltenen Gewinns aus der Selbstständigkeit). Die Berechnung ist unverändert; wer das Brutto eingetragen hat, sollte den Wert korrigieren.

### Added
- **Handbuch als Website.** Die Anleitung für Anwender steht jetzt als durchsuchbare Website auf GitHub Pages (https://jonax1337.github.io/Zettel/): von den ersten Schritten über Rechnungen, Ausgaben und Steuer bis zum Zettel Server, mit Screenshots. COMPLIANCE.md, PRIVACY.md und die Server-Anleitung verweisen auf die neuen Seiten; die Verweise in der App zeigen dorthin.
- **Verwaltung des Servers im Browser.** `https://<Server>:8420/admin` verwaltet den Server mit einem Passwort: Übersicht (Geräte, Datenbestand, letztes Backup, freier Speicher), Geräte (umbenennen, sperren, entsperren, entfernen), Koppeln (QR-Code für das Handy, Link für die Desktop-App), Backups (erstellen, herunterladen, hochladen, wiederherstellen), Einstellungen (Name, Adresse), Konto (Passwort ändern, alle Sitzungen abmelden) und Protokoll. Sitzungen enden nach 30 Minuten ohne Anfrage und nach 12 Stunden; falsche Passwörter sind auf zehn je Adresse in 15 Minuten begrenzt. Standardmäßig erreichen nur Clients aus dem eigenen Netz die Verwaltung (Loopback, private Adressen, `100.64.0.0/10`, IPv6-ULA); `zettel-server serve --admin-from-anywhere` hebt das auf. Beschrieben in `docs/server-betrieb.md`.
- **Passwort für die Verwaltung als erster Schritt der Einrichtung.** Die Einrichtung im Browser verlangt zuerst ein Passwort (mindestens 12 Zeichen); ohne es nimmt der Server keine Codes, kein Backup und kein „Fertig“ an. Ein abgeschlossener Server bietet kein Formular zum Setzen eines Passworts an.
- **`zettel-server admin-password`.** Setzt das Passwort der Verwaltung zurück, im Container `docker compose exec zettel zettel-server admin-password --data /data`: Der Befehl erzeugt ein zufälliges Passwort, zeigt es einmal an, beendet alle Sitzungen und setzt die Fehlversuche der Anmeldung zurück.
- **Backups in der Verwaltung herunterladen, hochladen und wiederherstellen.** Das Wiederherstellen aus der Verwaltung ersetzt den ganzen Datenbestand wie `zettel-server restore` (der bisherige liegt als `pre-restore-….zip` bereit) und verlangt das Passwort der Verwaltung.
- **Ereignisprotokoll der Verwaltung.** `state/admin-events.json` hält die letzten 200 Aktionen (Anmeldung, Passwort, Geräte, Codes, Einstellungen, Backups, Restore) mit Zeit, Adresse des Clients und dem Weg (Web, Kommandozeile, Einrichtung); die Verwaltung zeigt sie unter Protokoll, der Server schreibt sie auch ins Protokoll.
- **Geräte umbenennen und entfernen.** In der Verwaltung lassen sich Geräte umbenennen und entfernen (das Token gilt dann sofort nicht mehr), nicht nur sperren.
- **Docker Compose für den Server.** Am Release liegt `zettel-server-<version>-docker-compose.yml` (in einem eigenen Ordner, zum Beispiel `~/zettel`, als `compose.yml` speichern, dann gelten dort die kurzen `docker compose`-Befehle) mit dem Image in der Version des Releases, dem Volume `zettel-daten`, dem Port 8420 und `restart: unless-stopped`, ohne Befehl und ohne Adresse: `docker compose up -d` im Ordner, den Link `Einrichtung im Browser` aus `docker compose logs` mit Adresse und Port des Hosts öffnen, fertig (Passwort für die Verwaltung, Name, Adresse, Backup einspielen, Handy koppeln). Die Einrichtungsseite warnt, wenn im Adressfeld `localhost` oder eine `127.x`- oder `::1`-Adresse steht (das Handy fände den Server damit nicht). Ein Kommentar in der Datei warnt, dass Docker den Port so auf allen Netzwerkkarten des Hosts veröffentlicht. Die CI baut das Image unter dem Namen der Datei, startet es mit Compose und spielt die Einrichtung über HTTP durch, mit falschem und zweitem Token und einem Neustart ohne Link. Beschrieben in `docs/server-betrieb.md`, Abschnitt „Container“.
- **Einrichtung eines neuen Servers im Browser.** Ein Server mit neuem Datenverzeichnis schreibt beim Start einen Link `Einrichtung im Browser: https://…/setup#token=…` ins Protokoll (mit Fingerabdruck des Zertifikats und, wenn er seine Adresse nur rät, dem Hinweis, im Container die Adresse des Hosts einzusetzen). Die Seite dahinter führt in fünf Schritten durch die Einrichtung ohne Terminal (Passwort für die Verwaltung, Name, Adresse und Fingerabdruck, Backup einspielen, QR-Code für das Handy und Link für die Desktop-App, Abschluss); „Fertig“ schließt sie und führt zur Verwaltung. Der Link gilt für einen Browser (ein zweiter bekommt 409), höchstens 24 Stunden, und ein Neustart gibt einen neuen aus, bis ein Gerät gekoppelt ist; das Token steht nur im Speicher und im Fragment der Adresse, in keinem Anfrageprotokoll. Nach dem ersten gekoppelten Gerät lässt sich die Adresse nicht mehr ändern, nach „Fertig“ und der ersten Desktop-App gibt es die Seite nicht mehr. Der Server mit eigenem Zertifikat wird vom Browser mit Warnung angezeigt; den Fingerabdruck vergleichen. Beschrieben in `docs/server-betrieb.md` und `SECURITY.md`.
- **Backup beim Einrichten im Browser einspielen.** Die Einrichtungsseite eines neuen Servers nimmt das Backup einer Desktop-App oder eines anderen Servers an (ZIP, auch verschlüsselt mit Passwort, bis 8 GB, solange noch kein Gerät gekoppelt ist) und spielt es ein, ohne Terminal; sie zeigt denselben Bericht wie `zettel-server restore`, mit der Prüfung der Siegel. Der Server lehnt eine zu große Datei und zu wenig freien Platz (er braucht das Doppelte der Größe plus 1 GB) ab, bevor er ein Byte liest, nimmt einen Upload nach dem anderen, hinterlässt bei einem Abbruch keine Datei und löscht ein abgelehntes Backup wieder (auch bei falschem Passwort; dann lädst du es noch einmal hoch). Die laufende Sitzung bleibt danach nutzbar, damit die Codes zum Koppeln auf derselben Seite stehen; ein Neustart gibt dann keinen Einrichtungslink mehr aus, das erste Gerät koppelt `zettel-server pair --role desktop`. Der Upload hat keine Gesamtzeit und wird nur getrennt, wenn 60 Sekunden lang kein Byte ankommt; alle anderen Anfragen behalten fünf Minuten. Hinter nginx brauchen `/api/setup/backup` und `/api/setup/restore` (und in der Verwaltung `/api/admin/backups/upload` und `/api/admin/restore`) eigene Grenzen. Beschrieben in `docs/server-betrieb.md` und `SECURITY.md`.

### Changed
- **Einrichtung im Browser mit Passwort und Verwaltung.** „Fertig“ führt zur Anmeldung der Verwaltung („Zur Verwaltung“). Die Desktop-App zeigt nur noch Koppeln, Entkoppeln, Betriebsart, Verbindungszustand und Serverinfo; Geräte verwaltest du in der Verwaltung des Servers im Browser.
- **Der Steuerkanal auf `127.0.0.1` ist nur noch API** für die Kommandozeile (`pair`, `devices`, `backups`, `backup`, `restore`, `admin-password`); seine Seite entfällt.
- **Der Server wird nur als Container ausgeliefert.** Das Release hat das Image und die Compose-Datei; das Windows- und macOS-Archiv, das Linux-Archiv und ein Server im Windows-Installer gibt es nicht.

### Removed
- Der Assistent „Diesen PC zum Server machen“ (Windows) in der Desktop-App und der Zettel Server im Windows-Installer.
- Die Server-Archive für Windows, macOS und Linux am Release.
- Die Geräteverwaltung der Desktop-App (Liste, Sperren, Entsperren) und die Routen `GET /api/v1/devices`, `POST /api/v1/devices/<Kennung>/lock` und `…/unlock` sowie `POST /api/v1/pairing-codes`: Ein Geräte-Token ruft keine Verwaltungsroute mehr auf (404).
- `zettel-server stop`, `zettel-server start`, `zettel-server admin` und die Optionen `--setup-file`, `--log-file` und `--resources` von `serve`.

### Security
- Die Verwaltung des Servers im Browser ist durch ein Passwort geschützt (scrypt-Hash in `state/admin-password.json`), mit serverseitigen Sitzungen im Speicher und Cookie `__Host-zettel-admin` (`Secure`, `HttpOnly`, `SameSite=Strict`), CSRF-Kopfzeile plus Prüfung von Origin und Fetch-Metadata, eigener Begrenzung der Fehlversuche, strenger Content-Security-Policy ohne Inline-Skript und Zugriff standardmäßig nur aus dem eigenen Netz. Eine Sitzung gilt nur für die Adresse der Anmeldung, und hinter einem Proxy ohne `X-Forwarded-For` bleibt die Verwaltung zu. Zurücksetzen geht nur über `docker compose exec`. Ein Geräte-Token hat auf die Verwaltung keinen Zugriff. Siehe `SECURITY.md`.
- Entfallen sind der erhöhte Schritt (Benutzerkontensteuerung), die geplante Aufgabe, die Firewall-Regel und die Rechtevergabe am Datenordner, die der Windows-Assistent brauchte.

## [0.30.0]

### Fixed
- **SQL des Fensters bleibt bei der eigenen Datenbank.** Die Datenbank öffnet und migriert jetzt Zettel selbst statt des App-Fensters. Das Fenster kann im laufenden Betrieb keine andere Datenbankdatei mehr öffnen und per SQL keine andere Datei anhängen oder beschreiben; Kopien der Datenbank gehen nur noch an den Ort eines Backups oder an einen Ort, den du im Speichern-Dialog gewählt hast. „Datenbank verschieben“ bei den Mandanten fragt das Ziel deshalb über diesen Dialog, und einen neuen Mandanten nimmt Zettel nur mit einer Datenbank aus dem Dialog der Mandantenverwaltung an, nicht mehr von einer Netzwerkfreigabe (`\\server\…`); ein Netzlaufwerk mit Laufwerksbuchstaben geht weiter. Als vorhandene Datenbank nimmt Zettel nur eine, die Zettel angelegt hat; eine andere Datei (etwa ein zuvor gewählter Beleg, ein Exportziel oder die SQLite-Datei eines anderen Programms) wird nicht mehr zum Mandanten und beim nächsten Start nicht mehr umgebaut. Die Betriebsart der Desktop-App (lokal oder mit einem Zettel Server verbunden) hält jetzt Zettel selbst statt des Fensterspeichers; verbunden hat das Fenster kein SQL. Eine bisher gewählte Betriebsart übernimmt der erste Start einmal und startet dafür neu.
- **Ein Lauf bleibt bei seinem Datenbestand.** Wer den gerade geöffneten Mandanten entfernte, arbeitete bis zum nächsten Start weiter auf dessen Datenbank, während neue PDFs schon im Ordner des Standard-Mandanten landeten (mit dessen Nummern) und eine jetzt vorgemerkte Wiederherstellung die Standard-Datenbank ersetzt hätte. Den geöffneten Mandanten kannst du jetzt nicht mehr entfernen, und Dokumente-Ordner, Wiederherstellung und die Merker je Datenbestand (zuletzt geöffnet, letzter DATEV-Export, ELSTER-Abgaben) bleiben bis zum Neustart beim Datenbestand, mit dem Zettel gestartet ist, auch wenn der Neustart nach einem Wechsel von Mandant oder Sandbox scheitert.
- **Belege nur in den Dokumente-Ordner.** PDF und XRechnung schreibt Zettel nur noch unter den Dokumente-Ordner (Vorschauen in den Cache der App), wohin auch immer der Beleg zeigt; ein Beleg mit weiteren Pfadangaben wird abgelehnt.
- **Abgabevermerk aus ERiC: Berichtigung wie gesendet.** Ob ein Vermerk einer Sendung aus Zettel als Berichtigung gilt, nimmt Zettel jetzt aus der gesendeten Abgabe, nicht aus der Reihenfolge der Vermerke. Ein Transferticket, das schon vermerkt ist, lehnt der Vermerk-Dialog ab, bevor er das Protokoll kopiert.
- **Jahresarchiv einer gekoppelten App.** Einen Beleg auf einer fremden Netzwerkfreigabe lässt das Archiv aus und nennt ihn in `Fehlende-Dateien.txt`, statt ganz abzubrechen.
- **Firmenlogo als Kopie im Dokumente-Ordner.** Das Logo wählst du jetzt immer über den Dialog („Wählen…“); Zettel legt es als Kopie unter `Logo/` im Dokumente-Ordner ab, wie der Server, und das Feld zeigt nur noch den Pfad dieser Kopie, getippte Pfade nimmt es nicht mehr. Ein bisher eingetragenes Logo bleibt, bis du ein anderes wählst. Zettel löscht in `Logo/` nichts, auch keine ersetzten Logos: Ein Dokumente-Ordner, den zwei Rechner mit eigenen Daten synchronisieren, kann dieselbe Kopie nutzen. Die kleinen Dateien kannst du bei Bedarf von Hand entfernen. Belege betten nur noch eine Datei ein, deren Inhalt ein Bild ist (PNG, JPG, GIF, WebP, SVG).
- **Hängender PDF-Dienst unter Windows.** Etwa jeder hundertste PDF-, Vorschau- oder Blatt-Auftrag blieb unter Windows hängen: Der Dienst lief mit voller Prozessorlast weiter, weil die Thread-Bibliothek der mitgelieferten GTK-Laufzeit beim Beenden eines Hintergrund-Threads der Schriftenladung in einer Sperre kreiste, und Zettel meldete erst nach zwei Minuten einen Fehler. Antwortet der Dienst nicht innerhalb des Zeitlimits, beendet Zettel ihn jetzt und schickt den Auftrag einmal an einen neuen Prozess.
- **Keine Abgabe an ELSTER ohne Vermerk.** Ließ sich der Abgabevermerk nach einer angenommenen Sendung nicht speichern, hing er bisher am offenen Dialog. Jetzt hält Zettel die angenommene Abgabe mit Transferticket und Übermittlungsprotokoll im App-Datenordner fest und vermerkt sie beim nächsten Öffnen des Dialogs oder beim nächsten Start nach; ein Transferticket wird dabei nur einmal vermerkt, auch wenn du es schon von Hand eingetragen hast. Eine angenommene Abgabe aus einem anderen Datenbestand (Mandant, Sandbox) nennt der Dialog mit Transferticket und Datenbestand; gibt es diesen nicht mehr, lässt sich ihr Protokoll speichern und die Abgabe nach einer Bestätigung verwerfen.
- **Jahresarchiv folgt keinen Links aus dem Dokumente-Ordner hinaus.** Lag neben einer PDF-Datei eine XML, die per Link auf eine Datei außerhalb des Dokumente-Ordners zeigte, packte das Archiv diese Datei mit. Jetzt wird sie nicht gelesen und steht in `Fehlende-Dateien.txt`, wie jeder Beleg, der außerhalb liegt.
- **PDF, Blatt und E-Rechnung unter Windows wieder schnell.** Jeder Auftrag an den PDF-Dienst (PDF erzeugen, Vorschau, Blatt einer Rechnung, XRechnung, Belege auslesen) startete unter Windows erst nach 30 bis 40 Sekunden, weil Windows das Programm beim Laden jedes seiner rund 600 Module neu prüfte. Die Module liegen jetzt als einzelne Dateien bei; auf dem Testrechner sank eine Rechnung von 77 auf 5 Sekunden, das Blatt einer Rechnung von 18 auf 5 Sekunden.
- **Kommandozeile unter Windows schneller.** `zettel-cli` startete unter Windows erst nach rund 13 Sekunden, weil sie sich als Einzeldatei bei jedem Aufruf entpackte und Windows sie bei jedem Modul neu prüfte. Sie liegt jetzt als Ordner mit einzelnen Moduldateien bei (`cli/` im Installationsordner, Aufruf unverändert) und antwortet nach rund 3 Sekunden.
- **Backups mit Logo und Eingang.** Ein Backup enthielt weder das Logo (es liegt, wo du es gewählt hast) noch die Belege, die im Eingangsordner auf das Erfassen warten; nach dem Wiederherstellen auf einem anderen Rechner fehlten beide. Jetzt sind sie dabei; das Logo kommt beim Wiederherstellen nach `Logo/` im Dokumente-Ordner, und die Einstellung zeigt darauf, wenn die alte Datei fehlt. Eine Datei, auf die eine Zeile nach dem Wiederherstellen zeigt, die es aber nicht gibt, steht als Warnung im Ergebnis. Ein Backup, dessen Datenbank neuer ist als die App, wird auch dann abgelehnt, wenn sein Manifest ein älteres Schema nennt.

### Added
- **Desktop-App mit dem Zettel Server verbunden.** Unter Einstellungen → Zettel Server koppelst du die App mit deinem Server (Link aus `zettel-server pair --role desktop`) und wählst die Betriebsart: **Lokal** wie bisher oder **Verbunden**; dann liegen Datenbank und Belege auf dem Server, die Seiten arbeiten auf seinen Daten, und dieser Rechner legt keine Kopie des Datenbestands an. Die Betriebsart gilt nach einem Neustart; ohne Kopplung bleibt die App lokal. Verbunden gibt es keine Mandanten und keine Sandbox, der Server sichert selbst, und die Seitenleiste zeigt seinen Zustand, dieselbe Einstellungsseite die gekoppelten Geräte mit Sperren und Entsperren. Lokale und verbundene Daten gleichen sich nicht ab, ein Datenbestand zieht per Backup um; `zettel-cli` bedient weiter nur die lokale Datenbank. Beschrieben in `PRIVACY.md`, `SECURITY.md`, `COMPLIANCE.md`, `README.md`, `cli/README.md` und der Verfahrensdokumentation.
- **Handy-App für Android und iOS.** Zeiten und Belege unterwegs, mit deinem Zettel Server als Gegenstelle. Gekoppelt wird per QR-Code; danach vertraut die App genau dem Zertifikat dieses Servers. „Heute“ startet und stoppt einen Timer auf dem Handy und nimmt Einträge von Hand. Ohne Verbindung warten sie im Ausgangskorb, der den Stand jedes Vorgangs zeigt, und gehen beim nächsten Kontakt genau einmal an den Server. „Belege“ fotografiert einen Beleg oder nimmt eine Datei (PDF, XML, Bild) und legt sie in den Eingangsordner, wo die Desktop-App sie als „zu erfassen“ zeigt. Übersicht, Kunden (mit Anrufen, Mail und Route), offene und überfällige Rechnungen und Projekte bleiben als letzter Stand offline lesbar. „Ohne Server ausprobieren“ zeigt die App mit Beispieldaten, ohne etwas zu senden. Android: APK am Release (`Zettel_<version>_android.apk`); iOS über Apple. Was auf dem Handy liegt: neuer Absatz in `PRIVACY.md`.
- **Zettel Server (Vorschau).** Ein eigener Download, der Datenbank und Belege auf einem Rechner hält, den du selbst betreibst: PC, NAS, Server zu Hause oder gemietet. Jedes Release hat ihn als Archiv für Windows, macOS (Apple Silicon) und Linux, ohne installiertes Node, und als Container-Image `ghcr.io/jonax1337/zettel-server`. Er spricht nur TLS mit eigenem Zertifikat (oder HTTP auf `127.0.0.1` hinter einem Reverse Proxy). Geräte koppelst du per QR-Code (`zettel-server pair`), jedes bekommt ein eigenes, sperrbares Token (`zettel-server devices --lock` oder die Verwaltungsseite auf `127.0.0.1`). Pfade, die ein Gerät nennt, prüfen zwei Stellen unabhängig voneinander gegen den Datenbestand: der Server, bevor er einen Aufruf weitergibt, und `zettel-host`, das die Dateien öffnet, noch einmal am echten Pfad, sodass ein Pfad, den die erste Prüfung anders liest, an der zweiten scheitert. Überschneiden sich Dokumente- oder Cache-Ordner mit dem Ordner `state/` oder der Datenbank des Servers (etwa `--data` und `--documents` auf demselben Ordner), startet er nicht. Die Schnittstelle für die Handy-App liest Übersicht, Kunden, Rechnungen, Projekte und Zeiten, erfasst Zeiten genau einmal und nimmt fotografierte Belege in den Eingangsordner. Im Begleitbetrieb (`--db`, `--documents`) arbeitet er auf den Dateien einer Desktop-App derselben Version; die Desktop-App kann sich außerdem selbst mit dem Server verbinden (siehe oben), mit einem Server im Begleitbetrieb nicht. Betrieb, Heimnetz, VPN, Reverse Proxy, Autostart und Backup: `docs/server-betrieb.md`. Datenschutz und Sicherheit: neue Abschnitte in `PRIVACY.md` und `SECURITY.md`; „kein Server“ heißt dort jetzt „kein Dienst des Herstellers“.
- **Umzug zwischen Desktop-App und Zettel Server.** Datenbank und Belege ziehen mit einem Backup um: das Backup der App mit `zettel-server restore --file <Pfad>` auf den Server, zurück mit `zettel-server backup` und „Wiederherstellen“ in der App. `restore` nennt das Schema des Backups und das des Servers, legt das Backup als `import-<Zeit>.zip` in den Backup-Ordner (scheitert die Kopie, etwa bei voller Platte, liest er es, wo es liegt, sofern das im Datenbestand ist) und prüft danach die Siegel der Rechnungen wie „Jetzt prüfen“ in der App; Befunde stehen in der Ausgabe und im Protokoll, Fehler beenden den Befehl mit Exitcode 2. Laufen App und Server auf derselben Maschine, zeigen die Rechnungen, Belege und das Logo danach auf die Dateien der neuen Seite, nicht mehr auf die der alten; jede so umgestellte Zeile steht im Änderungsprotokoll. Anleitung: `docs/server-betrieb.md`, Umzug.

## [0.29.0]

### Fixed
- **Buchwert am Ende in der Anlage AVEÜR.** Hat eine Gruppe Beträge, aber am Jahresende keinen Buchwert mehr (etwa nach dem Verkauf des einzigen Grundstücks oder dem Ende der Abschreibung), zeigt die AVEÜR den Buchwert am Ende jetzt als 0,00 € statt als leere Zeile; ELSTER verlangt ihn neben Zugängen und Abgängen.

### Added
- **Zusammenfassende Meldung direkt an ELSTER senden.** Auswertungen → ZM hat „An ELSTER senden“ wie die Voranmeldung: Prüfen vorab, Versand mit Zertifikatsdatei und PIN, ELSTER leitet die Meldung an das Bundeszentralamt für Steuern weiter; danach Abgabevermerk mit Transferticket und Übermittlungsprotokoll unter `Steuer/ZM/<Jahr>/`. Nach einer Abgabe geänderte Zeilen gehen als berichtigte Meldung. Eigene USt-IdNr. und Anschrift kommen aus den Einstellungen; was fehlt, nennt der Bericht vor dem Senden. Hinweise von ERiC nennen die Felder der ZM mit ihrem Namen im Bericht (etwa „USt-IdNr. des Kunden“).
- **Umsatzsteuererklärung und Anlage EÜR direkt an ELSTER senden.** Auswertungen → USt-Erklärung (Jahre 2025 und 2026) und Anlage EÜR (Jahr 2025, mit Anlage AVEÜR) haben „An ELSTER senden“ wie die Voranmeldung: Prüfen vorab, Versand mit Zertifikatsdatei und PIN, danach Abgabevermerk mit Transferticket und Übermittlungsprotokoll unter `Steuer/USt/<Jahr>/` bzw. `Steuer/EUER/<Jahr>/`. Eine zweite Sendung derselben Umsatzsteuererklärung geht als berichtigte Erklärung. Was einer Sendung fehlt (Art des Betriebs, Anschrift, Steuernummer) oder was ELSTER nicht annimmt (Zeichen außerhalb seines Zeichensatzes, negative Beträge in Feldern ohne Vorzeichen), nennt der Bericht vor dem Senden. Andere Jahre der Anlage EÜR tippst du weiter ab.
- **Wirtschafts-Identifikationsnummer, Art und Rechtsform des Betriebs.** Einstellungen → Steuern → „Für ELSTER“ nimmt die W-IdNr. (DE und neun Ziffern, für die Anlage EÜR mit Unterscheidungsmerkmal, etwa DE123456788-00001; Zettel prüft die Prüfziffer), die Art des Betriebs (Pflicht in der Anlage EÜR, in der Umsatzsteuererklärung angegeben, wenn vorhanden) und den Rechtsformschlüssel der Anlage EÜR (für Gewerbe sonstige Einzelgewerbetreibende oder Hausgewerbetreibende, für selbständige Arbeit Angehörige der freien Berufe oder sonstige selbständig Tätige). Die Voranmeldung trägt die W-IdNr. ab 2025 ebenfalls, in der XML-Datei und beim Senden (Migration 0052, Schema 53).
- **Umsatzsteuer-Voranmeldung direkt an ELSTER senden.** Auswertungen → UStVA → „An ELSTER senden“ übermittelt die Voranmeldung über ERiC, die Schnittstelle der Steuerverwaltung, mit deiner ELSTER-Zertifikatsdatei (.pfx) und PIN; eine Berichtigung ebenso. „Prüfen“ lässt ERiC die Anmeldung vorher lokal prüfen und zeigt Fehler und Hinweise je Kennzahl. Vor dem ersten Versand zeigt Zettel die Datenschutzhinweise der Steuerverwaltung und lässt die Kenntnisnahme bestätigen. Nach dem Versand legt Zettel den Abgabevermerk mit Transferticket an und speichert das Übermittlungsprotokoll unter `Steuer/UStVA/<Jahr>/`. Zettel merkt sich den Pfad der Zertifikatsdatei, nie die PIN. Die XML-Datei für Mein ELSTER bleibt.
- **Umsätze als Kleinunternehmer:in in Voranmeldung und Erklärung.** Gibst du als Kleinunternehmer:in wegen Steuer auf Bezüge eine Voranmeldung oder Umsatzsteuererklärung ab oder wechselt der Status im Zeitraum, füllt Zettel die nach § 19 Abs. 1 UStG steuerfreien Umsätze selbst aus: Kennzahl 48 der Voranmeldung und Kennzahl 236 der Erklärung (Zeile 48, 2026 Zeile 53), aus den Rechnungen als Kleinunternehmer:in an Kunden im Inland nach Rechnungsdatum und den sonstigen Einnahmen aus dieser Zeit. Solche Voranmeldungen gibt es damit auch als XML-Datei und zum Senden an ELSTER. Abgabevermerke von früher, bei denen du die Zahl in Mein ELSTER selbst eingetragen hast, gelten deshalb nicht als geändert.
- **Private Nutzung von Anlagegütern.** Vorgänge → Pauschalen hat die Art „Anlagegut: private Nutzung (Nutzungsentnahme)“: Anlagegut (Büroausstattung oder sonstiges bewegliches Gut) und privaten Anteil wählen, Zettel bewertet die Entnahme mit dem Anteil an der AfA des Jahres und füllt Kz 108 der Anlage EÜR, mit der Umsatzsteuer zusammen Kz 122. Hast du beim Kauf Vorsteuer abgezogen, fällt Umsatzsteuer an (§ 3 Abs. 9a Nr. 1 UStG) auf den privaten Anteil an den Anschaffungskosten, ab 500 € auf fünf Jahre verteilt (§ 10 Abs. 4 Satz 1 Nr. 2 UStG): Kz 140, UStVA-Kz 81, Kz 179 der Umsatzsteuererklärung, im DATEV-Export auf 8920 und 8906 (SKR04 4640 und 4637). Ein Anlagegut mit solchen Einträgen lässt sich erst nach ihnen löschen (Migration 0051, Schema 52).

## [0.28.0]

### Added
- **Export für die Betriebsprüfung.** Auswertungen → Jahresabschluss → „Export für die Betriebsprüfung“ speichert die Datenüberlassung (Z3-Zugriff) eines Jahres als ZIP-Datei: `index.xml` im Beschreibungsstandard der Finanzverwaltung und je Tabelle eine CSV-Datei (Rechnungen mit Positionen und Steuersätzen, Zahlungseingänge, Ausgaben mit Positionen, Zahlungen und Skonti, Vorgänge, Anlagen, Kunden, Lieferanten, Bankumsätze und Änderungsprotokoll), in UTF-8 mit Semikolon und Dezimalkomma, dazu eine SHA-256-Prüfsumme je Datei. Rechnungen zählen mit ihrer Nummer, auch wieder geöffnete, Entwürfe nicht. Bankumsätze, die als kein Betriebsvorgang markiert sind, gehören nicht dazu. Das Änderungsprotokoll enthält die Einträge des Jahres zu gelieferten oder gelöschten Belegen, zu gelieferten auch spätere bis zum Export, ohne E-Mail, Telefon, Notizen und Dateipfade, und zeigt Name und Adresse nur von gelieferten Kunden und Lieferanten. Die Belege selbst liefert das Jahresarchiv. Die DTD des Standards liegt nicht bei, `index.xml` verweist nur auf sie.
- **Verfahrensdokumentation vorbefüllt.** Einstellungen → Daten und Backup → „Verfahrensdokumentation erzeugen“ speichert die GoBD-Verfahrensdokumentation als Markdown, gegliedert in allgemeine Beschreibung, Anwender-, System- und Betriebsdokumentation und internes Kontrollsystem und vorbefüllt mit dem, was Zettel aus Einstellungen und Daten kennt. Was Zettel nicht wissen kann, bleibt in eckigen Klammern zum Ausfüllen; Aussagen über deine Organisation stehen als „[bestätigen: …]“ da. Jedes Jahresarchiv enthält die Fassung vom Tag seiner Erstellung. `docs/verfahrensdokumentation.md` ist dieselbe Vorlage ohne Daten.
- **Steuertermine über die Voranmeldung hinaus.** Die Aufgabenliste nennt die Vorauszahlungen auf Einkommensteuer (10.3., 10.6., 10.9., 10.12., § 37 EStG) und Gewerbesteuer (15.2., 15.5., 15.8., 15.11., § 19 GewStG) 14 Tage vorher, sobald du für die Steuer im laufenden oder im Vorjahr eine Vorauszahlung mit Quartal als Steuerzahlung erfasst hast; ein Quartal gilt als bezahlt, wenn eine Steuerzahlung dafür vorliegt, und „Zahlung erfassen“ öffnet sie vorbefüllt mit dem zuletzt gezahlten Betrag. Zwei Quartale nach der letzten erfassten Vorauszahlung hört die Erinnerung auf. Anlage EÜR und Umsatzsteuererklärung des Vorjahres erscheinen mit dem 31. Juli (§ 149 Abs. 2 AO, Frist ohne Steuerberatung), bis ihre Abgabe vermerkt ist, danach als „noch nicht als abgegeben vermerkt“, nie als überfällig.
- **Feiertage des Landes.** Alle Steuertermine verschieben sich nach § 108 Abs. 3 AO auch um die Feiertage des Bundeslands, das unter Einstellungen → Steuern als Sitz des Finanzamts gewählt ist (Heilige Drei Könige, Frauentag, Fronleichnam, Reformationstag, Allerheiligen und weitere, jeweils ab dem Jahr, in dem sie gesetzlich gelten).
- **Angebote im Änderungsprotokoll.** Angebote und ihre Positionen stehen jetzt im Änderungsprotokoll; die Angebotsseite zeigt ihren Verlauf wie die Rechnungsseite (Migration 0049, Schema 50). Wiederkehrende Rechnungen und Zeiteinträge bleiben bewusst außen vor: Vorlagen sind keine Belege, und die abgerechneten Zeiteinträge stehen mit ihrer Rechnung im Protokoll.
- **Reverse-Charge-Einkäufe und innergemeinschaftliche Erwerbe zu 7 %.** Jede Ausgabenposition mit Reverse Charge oder Erwerb trägt ihren Steuersatz (19 % oder 7 %, Standard 19 %). Die Umsatzsteuer-Voranmeldung versteuert § 13b-Leistungen (Kz 46/47, 84/85) zum Satz der Position, bucht Erwerbe in Kz 89 (19 %) oder Kz 93 (7 %) und leitet die Vorsteuer (Kz 61/67) aus denselben Gruppen ab. Die USt-Erklärung führt Erwerbe zu 7 % in Kz 793, das ELSTER-XML enthält Kz 93, der DATEV-Export bucht 7 % auf eigene Konten (SKR03 3113/3115/3420, SKR04 5913/5915/5420). Kleinunternehmer schulden die Steuer weiterhin ohne Vorsteuerabzug (Migration 0050, Schema 51).

### Changed
- **Teil-Wiederherstellung nur noch für Kunden.** Beim Wiederherstellen eines Backups wählst du „Alles“ oder „Nur Kunden“. Rechnungen und Einstellungen kommen nur noch mit der vollständigen Wiederherstellung zurück, denn einzeln zurückgeholt passten sie nicht mehr zu Zahlungen, Bank-Zuordnungen und schon abgegebenen Voranmeldungen. „Nur Kunden“ bricht ab, wenn danach eine Rechnung, ein Angebot, eine Vorlage oder ein Projekt auf einen fehlenden oder anderen Kunden zeigen würde, und entfernt Kunden, die seit dem Backup angelegt wurden und auf die nichts verweist. Eine von einer älteren Version vorbereitete Teil-Wiederherstellung mit Rechnungen oder Einstellungen wird verworfen, ohne die Datenbank anzufassen.
- **DATEV-Export: Reverse Charge auf den Reverse-Charge-Konten.** Bei Ausgaben mit § 13b oder innergemeinschaftlichem Erwerb gilt das Konto der Ausgabenkategorie nicht mehr; sie buchen auf die Reverse-Charge-Konten mit den Steuerbuchungen. Ein am Posten selbst eingetragenes Konto hat weiter Vorrang.

### Fixed
- **Jahresarchiv mit wieder geöffneten Rechnungen.** Eine ausgestellte Rechnung, die als Entwurf wieder geöffnet wurde und ihre Nummer behält, fehlte im Jahresarchiv. Sie ist jetzt mit dem PDF ihrer letzten Erzeugung enthalten.
- **Wiederherstellung beim Start.** Lässt sich die vorbereitete Wiederherstellung beim Start nicht lesen (etwa wegen einer Sperre), bleibt sie für den nächsten Start liegen, statt verworfen zu werden. Lässt sich die wiederhergestellte Datenbank nicht einsetzen, überschreibt Zettel die PDFs nicht mehr, auf die die bisherige Datenbank zeigt.
- **Teil-Wiederherstellung und Neustart-Hinweis.** Solange eine vollständige Wiederherstellung auf den Neustart wartet, lässt sich kein weiteres Backup auswählen; der Hinweis versprach sonst eine Wiederherstellung, die eine neue Auswahl schon ersetzt hatte.
- **Umsatzsteuererklärung ganz unter § 19.** Wer das ganze Jahr Kleinunternehmer:in war und wegen § 13b-Bezügen oder Erwerben eine Erklärung abgibt (§ 18 Abs. 4a UStG), sieht die Besteuerungsart (Zeile 19, Kz 133) nicht mehr ausgefüllt; die Anleitung verlangt dort keine Angabe. Die Erklärung sagt außerdem, dass Zettel die steuerfreien Umsätze nach § 19 Abs. 1 UStG (Kz 236, Zeile 48, 2026 Zeile 53) nicht einträgt und du sie in Mein ELSTER von Hand ergänzt; der Hinweis im Wechseljahr nennt jetzt ebenfalls die Zeile.
- **Kennzahl 48 in der Voranmeldung von Kleinunternehmern.** Muss ein:e Kleinunternehmer:in für einen Zeitraum wegen Steuer auf Bezüge eine Voranmeldung abgeben oder wechselt der Status im Zeitraum, sagt die UStVA, dass Zettel Kennzahl 48 (Umsätze nach § 19 Abs. 1 UStG) nicht ausfüllt und du sie in Mein ELSTER von Hand einträgst.
- **Betriebsinhaber in der Anlage EÜR.** Die Allgemeinen Angaben füllen Zeile 9 (Kz 104) mit „1 = Steuerpflichtige Person“; bisher stand der Betriebsinhaber unter den Angaben, die du selbst einträgst. Zusammen veranlagte Ehegatten, die die Anlage EÜR unter derselben Steuernummer wie die Einkommensteuererklärung übermitteln und deren Betrieb nicht allein Person A gehört, tragen einen anderen Wert selbst ein. Bereits vermerkte Abgaben gelten weiter als unverändert.


## [0.27.1]

### Changed
- **Icons von Phosphor.** Alle Icons der App kommen jetzt aus [Phosphor Icons](https://phosphoricons.com) im Gewicht „regular“. Der aktive Eintrag der Seitenleiste und die gewählte Darstellung unter Einstellungen → Darstellung zeigen ihr Icon gefüllt.

## [0.27.0]

### Added
- **Saldenprüfung der Kontoauszüge.** Beim Einlesen eines CAMT.053- oder MT940-Auszugs speichert Zettel Anfangs- und Schlusssaldo jedes Auszugs. Der Bank-Abgleich zeigt je Konto unter „Kontoauszüge“, ob die Auszüge lückenlos aneinander anschließen (Schlusssaldo gleich Anfangssaldo des nächsten) und ob die Umsätze eines Auszugs seine Salden erklären; doppelt eingelesene und sich überschneidende Auszüge (Tages- neben Monatsauszug) stören nicht. Der Jahresabschluss führt Lücken und Unstimmigkeiten als offenen Punkt und nennt Konten ohne Salden und Umsätze außerhalb jedes eingelesenen Auszugs als Hinweis. MT940-Dateien mit mehreren Auszügen ordnen jeden Umsatz jetzt seinem eigenen Konto zu, Dateien mit Byte-Order-Mark verlieren ihren ersten Auszug nicht mehr, und Stornobuchungen (RC/RD) tragen das richtige Vorzeichen (Migration 0047, Schema 48).
- **Skonto auf Ausgaben.** Bei einer teilbezahlten Ausgabe bucht „Rest als Skonto ausbuchen“ den offenen Betrag als erhaltenen Skonto aus; die Ausgabe ist danach bezahlt. Der Dialog zeigt Datum, Betrag und die Vorsteuer, die zurückgenommen wird: Sie mindert Kennzahl 66 der Voranmeldung im Zeitraum des Skontodatums, aufgeteilt nach den Steuersätzen der Ausgabe (§ 17 Abs. 1 Satz 2 UStG), auch nach einem Wechsel zur Kleinunternehmerregelung, dann als Zahllast mit fälliger Voranmeldung. Die Anlage EÜR zählt weiter nur die Zahlungen. Der DATEV-Export bucht den Skonto vom Kreditor auf „Erhaltene Skonti“ (SKR03 3736/3731/3730, SKR04 5736/5731/5730). Nach einer Bank-Zuordnung, die höchstens 3 % offen lässt, bietet Zettel das Ausbuchen an. Solange ein Skonto besteht, lassen sich die Zahlungen der Ausgabe nicht ändern. Ausgaben mit Reverse Charge, Gutschriften und Ausgaben ohne Zahlung nehmen keinen Skonto an (Migration 0048, Schema 49).
- **Belege an Vorgängen.** Ein Vorgang (sonstige Einnahme oder Ausgabe, Privatbewegung, Steuerzahlung) trägt seinen Beleg, etwa den Kassenbon oder den Steuerbescheid: PDF, E-Rechnung (XML) oder Foto. Zettel kopiert die Datei beim Speichern nach `Vorgaenge/<Jahr>/` unter dem Dokumente-Root und überschreibt dabei nichts. Backup und Restore nehmen den Ordner mit. Das Jahresarchiv legt den Beleg in das Jahr, dessen Anlage EÜR den Vorgang zählt (auch bei der 10-Tage-Regel), und der Jahresabschluss nennt sonstige Einnahmen und Ausgaben ohne Beleg als Hinweis. Das Änderungsprotokoll hält Anhängen, Ersetzen und Entfernen fest (Migration 0046, Schema 47).
- **Wiederkehrende Ausgaben.** Unter Ausgaben → Wiederkehrende Ausgaben legst du Vorlagen für Miete, Abos und andere regelmäßige Kosten an: Lieferant, Positionen, Rhythmus, erste Fälligkeit, Zahlungsfrist und auf Wunsch die Dauerrechnung oder den Vertrag als Beleg jeder erzeugten Ausgabe. Eine gespeicherte Ausgabe bietet „Als wiederkehrende Ausgabe anlegen“ an. Eine fällige Vorlage erzeugt ihre Ausgabe per Klick in der Liste oder in der Aufgabenliste der Übersicht, nie von selbst; ein doppelter Klick erzeugt sie nur einmal. Im Bank-Abgleich bietet ein abgehender Umsatz mit dem Bruttobetrag einer Vorlage „Aus Vorlage anlegen“ an: Die Ausgabe trägt das Datum des Umsatzes und ist mit ihm bezahlt. Fällt der Umsatz in einen Zeitraum, für den die Vorlage schon eine Ausgabe erzeugt hat, oder hat der Lieferant eine passende offene Ausgabe, schlägt Zettel die Vorlage nicht vor. Vorlagen stehen wie wiederkehrende Rechnungen nicht im Änderungsprotokoll, die erzeugten Ausgaben schon (Migration 0045, Schema 46).
- **Eingangsordner.** Unter dem Dokumente-Root liegt der Ordner `Eingang/`. Was dort landet, etwa Belege vom Handy über einen synchronisierten Ordner, zeigt die Ausgabenliste als „zu erfassen“, und die Aufgabenliste der Übersicht nennt die Zahl. Erfassen öffnet eine neue Ausgabe mit dem Beleg; nach dem Speichern liegt das Original unter `Eingangsrechnungen/<Lieferant>/` und verschwindet aus dem Eingang. „Aussortieren“ verschiebt eine Datei nach `Eingang/Aussortiert/`, gelöscht wird nichts. Mehrere auf die Ausgabenliste gezogene Dateien landen ebenfalls im Eingang. Zettel liest den Ordner beim Öffnen der Liste und wenn das Fenster den Fokus bekommt, ohne Hintergrund-Überwachung.
- **E-Rechnungen als XML, Fotos und Scans als Beleg.** Eine Ausgabe nimmt neben ZUGFeRD-/Factur-X-PDFs reine XML-E-Rechnungen an (XRechnung und andere CII-Rechnungen sowie UBL) und füllt Lieferant, Nummer, Daten, Positionen und Beträge daraus. Fotos (JPG, PNG, HEIC, TIFF, WebP) und gescannte PDFs liest die Texterkennung des Betriebssystems (Windows, macOS): Sie schlägt Betrag, Datum, Rechnungsnummer und Lieferant vor, du prüfst und bestätigst. Unter Linux und bei schlechter Erkennung erfasst du die Werte von Hand. Die Erkennung läuft lokal, kein Bild verlässt den Rechner. Das Original, auch XML und Bild, liegt als Beleg unter `Eingangsrechnungen/<Lieferant>/` und kommt ins Jahresarchiv. Bei Gutschriften und Rechnungen in fremder Währung übernimmt Zettel die Beträge nicht und sagt das.
- **Zusammenfassende Meldung.** Auswertungen → ZM fasst die Rechnungen mit Reverse-Charge „Innergemeinschaftlich“ je Meldezeitraum zusammen, wie sie ins Formular in Mein ELSTER oder ins BZSt-Online-Portal gehören: Länderkennzeichen, USt-IdNr. des Kunden aus der Rechnung, Summe in vollen Euro und Art der Leistung (Lieferung oder sonstige Leistung). Meldezeitraum ist das Quartal; übersteigen die Lieferungen in einem Quartal 50.000 €, wechselt Zettel ab dem Monat des Überschreitens und für die vier Quartale danach auf Monate, sonstige Leistungen stehen dann in der Meldung mit dem letzten Monat des Quartals (§ 18a Abs. 1 und 2 UStG). Stornorechnungen mindern die Summe in ihrem eigenen Zeitraum. Jede Zeile ist auf volle Euro abgeschnitten; die Kennzahlen 41 und 21 der UStVA schneiden nur ihre Summe ab und liegen deshalb bis zu einem Euro je Zeile höher. Rechnungen ohne gültige USt-IdNr. eines anderen EU-Staats (oder mit nordirischer bei einer Dienstleistung) nennt der Bericht und lässt sie weg; Rechnungen, deren Leistung oder Lieferung nach § 18a Abs. 8 UStG in einen anderen Meldezeitraum gehört als ihr Rechnungsdatum, zeigt er in beiden Zeiträumen zur Prüfung. Die Abgabe lässt sich mit Protokoll vermerken (`Steuer/ZM/<Jahr>/`); ändern sich die Zeilen danach, zeigt der Bericht genau die Zeilen der berichtigten Meldung (geänderte mit voller Summe, weggefallene mit 0). Die Aufgabenliste nennt jede fällige ZM mit Termin (25. nach dem Zeitraum, ohne Dauerfristverlängerung) und jede fällige Berichtigung, der Jahresabschluss führt die ZM als Schritt, das Jahresarchiv enthält sie als CSV. Nicht enthalten: Dreiecksgeschäfte, Verbringen, Konsignationslager, die jährliche ZM und eine Importdatei (Migration 0044, Schema 45).
- **Umsatzsteuererklärung.** Auswertungen → USt-Erklärung zeigt die Erklärung eines Jahres als Ausfüllhilfe in der Ordnung des Vordrucks USt 2 A 2025 und 2026, mit Zeile und Kennzahl: Besteuerungsart (Kz 133), Wechsel zur Regelbesteuerung (Kz 136), Umsätze zu 19 % und 7 % (Kz 177, 275), Entnahmen von Anlagegütern (Kz 178) und private Kfz-Nutzung (Kz 179) getrennt, innergemeinschaftliche Lieferungen und Ausfuhren (Kz 741, 752), Erwerbe (Kz 781), § 13b-Bezüge (Kz 846/847, 877/878), nicht steuerbare Leistungen (Kz 721, 205), Vorsteuer (Kz 320, 761, 467) und die Berechnung bis zur verbleibenden Umsatzsteuer (Kz 816) und Abschlusszahlung oder Erstattung (Kz 820) nach dem Vorauszahlungssoll. Die Bemessungsgrundlagen sind fürs Jahr auf volle Euro abgeschnitten, Zeilen aus der ERiC-Jahresdokumentation. Kleinunternehmer sehen, dass sie keine abgeben, außer mit Steuer auf § 13b-Bezüge oder Erwerbe. Die Abgabe lässt sich mit Protokoll vermerken (`Steuer/USt/<Jahr>/`), Änderungen danach meldet die Aufgabenliste; der Jahresabschluss führt sie als Schritt, das Jahresarchiv enthält sie als CSV. Nicht enthalten: Kz 236 (Umsätze als Kleinunternehmer), steuerfreie Umsätze nach § 4 Nr. 8 ff., 7-%-Erwerbe, Einfuhrumsatzsteuer, § 15a und Anlage UN.
- **Dauerfristverlängerung und Sondervorauszahlung.** Unter Einstellungen → Steuern hältst du fest, dass das Finanzamt die Fristen verlängert hat (§ 46 UStDV): Jede Voranmeldung ist dann einen Monat später fällig, auch in der Aufgabenliste. Wer monatlich abgibt, schuldet dafür bis 10. Februar eine Sondervorauszahlung; die UStVA schlägt sie vor (ein Elftel der Vorauszahlungen des Vorjahrs vor Abzug ihrer eigenen Sondervorauszahlung, in ganzen Euro, wie in der amtlichen Anleitung USt 5 E), du vermerkst die Anmeldung mit dem angemeldeten Betrag (Kennzahl 38), und die Voranmeldung für Dezember zieht ihn als Kennzahl 39 von Kennzahl 83 ab, auch in der XML-Datei. Die Aufgabenliste erinnert an die Anmeldung, bis sie vermerkt ist. Die Steuer-Rücklage rechnet weiter mit der Umsatzsteuer des ganzen Jahres; die Zahlung im Februar erfasst du als Steuerzahlung (Migration 0043, Schema 44).
- **Innergemeinschaftlicher Erwerb.** Eine Ausgabe wählt unter „Umsatzsteuer“, wie die Steuer läuft: mit Umsatzsteuer auf der Rechnung, § 13b für eine Leistung aus der EU oder aus dem Drittland, oder innergemeinschaftlicher Erwerb für Ware von einem EU-Lieferanten ohne Umsatzsteuer. Der Erwerb steht in der UStVA in Kennzahl 89, die Steuer darauf (19 % der vollen Euro, wie ELSTER sie rechnet) als Vorsteuer in Kennzahl 61; Kleinunternehmer schulden sie und ziehen sie nicht ab (§ 18 Abs. 4a UStG), die Voranmeldung zeigt dann diese Zahllast. Die XML-Datei für Mein ELSTER trägt beide Kennzahlen, 61 nie ohne 89. Der DATEV-Export bucht den Erwerb auf 3425/5425, als Kleinunternehmer auf 3435/5435. Erwerbe zu 7 % (Kennzahl 93) kennt Zettel nicht, weil Reverse-Charge-Posten keinen eigenen Satz tragen. Bestehende Ausgaben bleiben, wie sie waren (Migration 0042, Schema 43).
- **Jahresabschluss.** Auswertungen → Jahresabschluss zeigt für ein Jahr, was vor der Anlage EÜR erledigt sein sollte: Kontoumsätze eingelesen und zugeordnet, keine Entwürfe, jede Ausgabe mit Beleg, Voranmeldungen vermerkt und unverändert, keine Hinweise der Anlage EÜR, die Abgabe vermerkt; offene Rechnungen und Ausgaben stehen als Hinweis da; wer eine Umsatzsteuererklärung abgibt, sieht auch deren Abgabe als Schritt. Dazu Einnahmen, Ausgaben und Gewinn (Kz 219). „Jahresarchiv speichern“ legt eine ZIP-Datei an: Anlage EÜR, Voranmeldungen und Umsatzsteuererklärung als CSV, die PDFs der Rechnungen und Ausgaben, die im Jahr ausgestellt oder bezahlt wurden (XRechnungen mit ihrer XML-Datei), die Übermittlungsprotokolle und eine SHA-256-Prüfsumme je Datei.
- **Abgabe der Anlage EÜR vermerken.** Für ein abgeschlossenes Jahr hält die Anlage EÜR fest, dass sie abgegeben ist: Datum, Weg (Mein ELSTER, Steuerberatung, anders), Transferticket, Übermittlungsprotokoll als PDF und eine Notiz; Zettel speichert dazu die Kennzahlen und den steuerpflichtigen Gewinn (Kz 219), wie sie in dem Moment berechnet sind. Vermerke lassen sich nicht ändern oder löschen und stehen im Änderungsprotokoll, jeder weitere gilt als Berichtigung. Ändern sich die Werte nach der Abgabe, sagen das der Bericht und die Aufgabenliste. Protokolle liegen unter `Steuer/EUER/<Jahr>/` im Dokumente-Ordner und sind im Backup (Migration 0041, Schema 42).
- **Anlage EÜR vom Kopf bis zum Gewinn.** Der Bericht beginnt mit den „Allgemeinen Angaben“, die Zettel kennt: der Einkunftsart (Kz 103, Gewerbebetrieb oder selbständige Arbeit nach der Rechtsform unter Einstellungen → Steuern) und der Frage, ob Grundstücke entnommen oder veräußert wurden (Kz 120, aus dem Anlageverzeichnis). Er endet mit der „Ermittlung des Gewinns“ bis zum steuerpflichtigen Gewinn (Kz 290, 293 und 219), dem Betrag für die Anlage G oder S; der Hinzurechnungsbetrag für Schuldzinsen (Kz 271) bleibt leer, weil Zettel keine Schuldzinsen erfasst. Zeilen nach den Vordrucken 2025 und 2026, auch im CSV. Welche Kopfangaben du selbst einträgst, steht unter dem Bericht.
- **Steuertermine in der Aufgabenliste.** Die Übersicht nennt jede beendete Umsatzsteuer-Voranmeldung des Vor- und des laufenden Jahres, für die kein Abgabevermerk erfasst ist, mit ihrem Termin: dem 10. des Folgemonats, an Wochenenden und bundesweiten Feiertagen der nächste Werktag (§ 108 Abs. 3 AO). Mehrere versäumte stehen in einem Eintrag. Kleinunternehmer sehen nur Zeiträume mit Steuer auf § 13b-Bezüge, wer keine Voranmeldung abgeben muss, sieht keine. Ändern sich die Werte eines Zeitraums nach seiner Abgabe, meldet die Aufgabenliste die fällige berichtigte Voranmeldung. Jeder Eintrag öffnet den Zeitraum in der UStVA. Feiertage einzelner Länder kennt Zettel noch nicht.
- **Voranmeldung je Monat oder Quartal.** Unter Einstellungen → Steuern wählst du den Voranmeldungszeitraum: Monat, Quartal oder keine Voranmeldung (vom Finanzamt befreit). Die UStVA zeigt danach Monate oder Quartale, ohne Voranmeldung die Quartale mit Hinweis; die Übersicht unter Auswertungen nennt die Zahllast des laufenden Monats oder Quartals. Bestehende Daten bleiben beim Quartal (Migration 0040, Schema 41).
- **UStVA als XML-Datei für Mein ELSTER.** „XML für Mein ELSTER“ speichert die Voranmeldung im Format, das die ELSTER-Hilfe für den XML-Import (Datenübernahme) beschreibt, geprüft gegen das amtliche Schema: nur der Nutzdatenteil, im Zeichensatz ISO-8859-15, mit der Steuernummer im 13-stelligen ELSTER-Format und den Kennzahlen, die nicht null sind, dazu Kennzahl 83. Die Steuernummer rechnet Zettel aus der Nummer auf dem Bescheid und dem Bundesland des Finanzamts um, das du unter Einstellungen → Steuern wählst; dort steht auch das Ergebnis, und steht im Feld versehentlich die Steuer-ID, sagt Zettel das. Möglich für die Jahre 2024 bis 2026; was fehlt (Bundesland, Anschrift, Zeichen außerhalb des Zeichensatzes), nennt der Bericht. Absenden musst du in Mein ELSTER selbst. Kleinunternehmer mit § 13b-Bezügen tragen die Werte weiter von Hand ein.
- **Abgabe vermerken.** Unter der UStVA hältst du fest, dass ein Zeitraum abgegeben ist: Datum, Weg, Transferticket, Übermittlungsprotokoll als PDF und eine Notiz; Zettel speichert dazu die Kennzahlen und Kennzahl 83, wie sie in dem Moment berechnet sind; der Dialog nennt Kennzahl 83 zum Abgleich mit dem Protokoll. Vermerke lassen sich nicht ändern oder löschen und stehen im Änderungsprotokoll. Jeder weitere Vermerk für denselben Zeitraum gilt als berichtigte Anmeldung, und die XML-Datei trägt dann Kennzahl 10. Ändern sich die Werte nach der Abgabe, sagt der Bericht das. Protokolle liegen unter `Steuer/UStVA/<Jahr>/` im Dokumente-Ordner und sind im Backup.
- **Bank-Abgleich mit gespeicherten Kontoumsätzen.** Finanzen → Bank-Abgleich liest CAMT.053- und MT940-Auszüge (auch CAMT.052 und .054) ein und speichert jeden Umsatz mit Konto, Gegenpartei und IBAN; ein schon eingelesener Umsatz wird erkannt, zwei gleiche Umsätze am selben Tag bleiben getrennt. Jeder Umsatz wird zugeordnet: Geldeingänge zu Rechnungen und Gutschriften von Lieferanten, Geldausgänge zu Ausgaben und Erstattungen auf Stornorechnungen, beide zu Vorgängen, oder als „kein Betriebsvorgang“ markiert. Zettel schlägt vor (Rechnungs- oder Belegnummer im Verwendungszweck, IBAN des Lieferanten, offener Betrag, Name, ein Vorgang über denselben Betrag binnen einer Woche) und übernimmt eindeutige Treffer auf Wunsch gesammelt; zugeordnet wird nur, was du bestätigst. Eine Sammelüberweisung bezahlt mehrere Rechnungen oder Ausgaben, ein zu kleiner Umsatz zahlt einen Teil. Fehlt der Beleg, legst du Ausgabe oder Vorgang aus dem Umsatz heraus an, vorbefüllt mit Datum, Betrag, Gegenpartei und dem Lieferanten mit dieser IBAN. „Zuordnung lösen“ entfernt die Zahlungen wieder. Offene Umsätze stehen in der Aufgabenliste. Konten lassen sich benennen. Bankkonten und Umsätze stehen im Änderungsprotokoll, „Daten löschen“ bietet sie an (Migration 0039, Schema 40).
- **Zahlungen je Ausgabe.** Eine Ausgabe hat statt eines Zahlungsdatums eine Liste von Zahlungen mit Datum, Betrag und Zahlungsart (Bank oder bar); Teilzahlungen setzen sie auf „Teilbezahlt“, die Ausgabenliste zählt nur den Rest als offen. Die Anlage EÜR zählt jede Zahlung an ihrem Tag, eine über den Jahreswechsel bezahlte Ausgabe also anteilig in beiden Jahren. Eine Ausgabe mit Zahlungen ist nicht mehr änderbar, stornierbar oder löschbar, bis die Zahlungen entfernt sind. Bezahlte Ausgaben erhalten beim Update eine Zahlung über ihren Betrag an ihrem bisherigen Zahlungsdatum; eine Ausgabe über 0,00 € gilt mit einer Zahlung über 0 als bezahlt.
- **Anlagevermögen und Anlage AVEÜR.** Finanzen → Anlagen führt das Anlageverzeichnis: bewegliche und immaterielle Wirtschaftsgüter, Grund und Boden, Gebäude und den Gebäudeteil des Arbeitszimmers, gekauft oder aus dem Privatvermögen eingelegt. Zettel rechnet die AfA aus Kosten, Datum und Methode: linear monatsgenau, degressiv in den gesetzlichen Fenstern mit Wechsel zur linearen AfA, die E-Auto-AfA nach § 7 Abs. 2a EStG (75 % im Anschaffungsjahr), Computerhardware und Software im Anschaffungsjahr, Gebäude nach festem Satz, GWG bis 800 € und Sammelposten, dazu die Sonderabschreibung nach § 7g. Ein Abgang durch Verkauf, Entnahme oder Verschrottung bucht Erlös, Umsatzsteuer und Restbuchwert. Die Anlage EÜR füllt die Kennzahlen 102 und 130 bis 137 und zeigt die Anlage AVEÜR mit Kennzahlen (auch im CSV); Steuer-Rücklage, UStVA (Kz 81) und DATEV-Export (AfA, Einlagen, Abgänge) rechnen mit. Für Käufe gibt es die Kategorie „Anlagegut (wird abgeschrieben)“: Ihre Positionen zählen nicht als Betriebsausgabe, die Ausgabe bietet „Anlagegut erfassen“ an und die EÜR warnt, solange der Eintrag fehlt. Steht genau ein Auto im Verzeichnis oder ist es geleast, deckelt Zettel die 1-%-Regel auf die tatsächlichen Kosten samt AfA (Kostendeckelung). Anlagen stehen im Änderungsprotokoll (Migration 0038, Schema 39).
- **Kleinunternehmer-Status mit Datum.** Unter Einstellungen → Steuern erfasst du einen Wechsel zwischen Kleinunternehmerregelung und Regelbesteuerung ab einem Tag; der bisherige Schalter galt rückwirkend für alle Jahre. Anlage EÜR, UStVA, Steuer-Rücklage und DATEV-Export werten jede Ausgabe nach dem Status an ihrem Rechnungsdatum aus: Ein Wechsel zum 1. Januar lässt das Vorjahr unverändert, auch für Belege, die erst danach erfasst werden. Ein Wechsel liegt nach dem zuletzt erfassten und nicht in der Zukunft, der letzte lässt sich zurücknehmen. Vor dem Erfassen nennt Zettel ausgestellte Rechnungen und Entwürfe ab diesem Tag, denn beide behalten den Status, mit dem sie angelegt wurden. Bestehende Datenbanken übernehmen den bisherigen Schalter als Status „von Anfang an“ (Migration 0033, Tabelle `kleinunternehmer_periods` im Änderungsprotokoll); die Teil-Wiederherstellung eines älteren Backups leitet ihn aus dessen Einstellungen ab.
- **Umsatzgrenzen für Kleinunternehmer auf der Übersicht.** Solange du Kleinunternehmer:in bist, zeigt die Übersicht den Gesamtumsatz des laufenden Jahres gegen 100.000 € und den des Vorjahres gegen 25.000 € (§ 19 UStG). Gezählt werden die Zahlungseingänge auf Rechnungen in Zettel, netto und ohne sonstige Leistungen mit Leistungsort im Ausland; genau auf der Grenze gilt sie als eingehalten. Die Aufgabenliste warnt ab 80 % der 100.000 €, meldet jede überschrittene Grenze mit „Wechsel erfassen“ und kündigt ab 25.000 € im laufenden Jahr die Regelbesteuerung für das Folgejahr an, mit dem Hinweis, dass im Gründungsjahr schon 25.000 € die Grenze sind.
- **§ 13b in der UStVA.** Die UStVA rechnet die Steuer auf Reverse-Charge-Bezüge (Kennzahl 47 für Leistungen eines Unternehmers aus dem übrigen EU-Gebiet, 85 aus dem Drittland) zum Regelsatz von 19 % und zieht sie in Kennzahl 67 als Vorsteuer wieder ab; Umsatzsteuer, Vorsteuer und Zahllast schließen beides ein. Bisher waren die drei Kennzahlen von Hand nachzutragen. Reverse-Charge-Posten tragen keinen eigenen Steuersatz, ein Bezug zu 7 % muss deshalb in ELSTER korrigiert werden.
- **Vorgänge: Geld ohne Rechnung.** Finanzen → Vorgänge erfasst sonstige Einnahmen und Ausgaben ohne Kunden oder Lieferanten (mit USt-Satz, Ausgaben mit Kategorie), Privatentnahmen und -einlagen sowie Steuerzahlungen und -erstattungen (Umsatzsteuer, Einkommensteuer mit Soli und Kirchensteuer, Gewerbesteuer; mit Jahr und optional Quartal), jeweils per Bank oder bar. Sie zählen in der Anlage EÜR (wie Rechnungen und Ausgaben; gezahlte und erstattete Umsatzsteuer in Kz 186 und 141, auf Wunsch mit der 10-Tage-Regel im Vorjahr; Entnahmen und Einlagen in Kz 122 und 123), in der UStVA (81/86 und Vorsteuer 66), in der Steuer-Rücklage, in den Kennzahlen und Diagrammen der Übersicht und in der Kleinunternehmer-Grenze. Der DATEV-Export bucht sie gegen Bank (SKR03 1200, SKR04 1800) oder Kasse (1000/1600) auf Erlös-, Aufwands-, Privat- und Steuerkonten. Vorgänge stehen im Änderungsprotokoll.
- **Eigene Ausgabenkategorien.** Die neue Seite Einstellungen → Ausgabenkategorien legt Kategorien an, benennt sie um, archiviert und reaktiviert sie, jeweils mit SKR03- und SKR04-Konto (vier Ziffern) und Zeile der Anlage EÜR; die Zuordnung zur Anlage EÜR stand bisher unter Einstellungen → Steuern. Namen sind eindeutig, auch gegenüber archivierten Kategorien, und Änderungen gelten auch für schon erfasste Ausgaben; deshalb stehen sie jetzt im Änderungsprotokoll (Migration 0034, Schema 35). Archivierte Kategorien fehlen in der Auswahl neuer Positionen; Ausgaben, die eine tragen, zeigen sie weiter, und Anlage EÜR und DATEV-Export werten sie aus. Ändert sich das SKR03-Konto einer Kategorie, entfernt Zettel die Kopie dieses Kontos, die Ausgaben aus v0.22 am Posten tragen, damit der Export das Konto der Kategorie nimmt (protokolliert wie jede Änderung an Posten). Die Vorschläge für eine frei eingetragene Kategorie nennen nur noch frei eingetragene, nicht mehr alte Namen von Kategorien aus der Liste.
- **Kleinunternehmer mit § 13b-Bezügen.** Die Steuer auf solche Bezüge schuldet auch ein Kleinunternehmer, ohne sie abziehen zu können, und gibt dafür eine Voranmeldung ab (§ 18 Abs. 4a UStG). Die UStVA zeigt dann diese Zahllast statt „entfällt“, ebenso der Überblick unter Auswertungen, und die Steuer-Rücklage rechnet sie in die Umsatzsteuer-Schuld ein.
- **Beschränkt abziehbare Ausgaben.** Die Anlage EÜR hat die Zeilen für Geschenke, Bewirtung, Verpflegungsmehraufwand, Arbeitszimmer, Tagespauschale und sonstige beschränkt abziehbare Betriebsausgaben (Formular 2025 Zeilen 62 bis 67, 2026 Zeilen 63 bis 68) mit beiden Spalten; zur Summe zählt nur die Spalte „abziehbar“. Die Zeile einer Kategorie entscheidet: Bewirtung teilt Zettel in 70 % abziehbar (Kz 175) und 30 % nicht abziehbar (Kz 165) bei voller Vorsteuer; Geschenke über 50 € (Kz 164) und nicht abziehbare Ausgaben (Kz 168) zählen brutto, ihre Vorsteuer fehlt auch in UStVA-Kz 66 und in der Steuer-Rücklage (§ 15 Abs. 1a UStG). Die Gewerbesteuer aus den Vorgängen steht in Kz 168, Erstattungen mindern sie. Die Kfz-Kosten (Kz 144 bis 146) lassen sich Kategorien zuordnen. Neu mitgeliefert sind die Kategorien Bewirtung, Geschenke bis 50 €, Geschenke über 50 €, Kfz-Leasing, Kfz-Steuer, Kfz-Versicherung und Kfz-Betriebskosten und Reparaturen; eine Kategorie gleichen Namens bleibt, wie sie ist. Der DATEV-Export bucht die nicht abziehbaren 30 % der Bewirtung auf SKR03 4654 bzw. SKR04 6644.
- **Pauschalen und Firmenwagen.** Vorgänge → Pauschalen erfasst ohne Beleg die Homeoffice-Tagespauschale (6 € je Tag) und die Jahrespauschale fürs Arbeitszimmer (105 € je Monat), beide höchstens 1.260 € im Jahr, Verpflegung im Inland (14 € bzw. 28 € je Tag), geschäftliche Fahrten mit dem Privatwagen (0,30 € je km) und die Entfernungspauschale (2025 0,30 € bis 20 km und 0,38 € ab dem 21., 2026 0,38 € ab dem ersten km). Für einen Firmenwagen kommen die private Nutzung nach der 1-%-Regel dazu (Kz 106, Umsatzsteuer auf 80 % des Werts in Kz 140 und UStVA-Kz 81; halber oder Viertel-Listenpreis für Hybrid- und Elektroautos) und die Wege zur Betriebsstätte nach der 0,03-%-Regel (Kz 142) samt Entfernungspauschale (Kz 176). Zettel rechnet mit den Sätzen des Jahres und speichert den Betrag. Pauschalen zählen in Anlage EÜR (auch als Einlage bzw. Entnahme in Kz 123/122), UStVA, Steuer-Rücklage und DATEV-Export (gegen Privateinlagen bzw. Privatentnahmen); Kostendeckelung und Fahrtenbuch rechnet Zettel nicht. Tabelle `flat_rates` im Änderungsprotokoll (Migration 0036, Schema 37).

### Changed
- **Steuer-Rücklage aus der Anlage EÜR.** Der Gewinn der Rücklage ist der Überschuss der Anlage EÜR bis heute: Einnahmen und Ausgaben zählen am Tag der Zahlung statt am Rechnungsdatum, Anlagen mit ihrer AfA bis zum laufenden Monat; für ein abgeschlossenes Jahr stimmt er mit der Anlage EÜR auf den Cent überein. Die Hochrechnung rechnet nur das Erwirtschaftete aufs Jahr hoch, die Umsatzsteuer im Überschuss bleibt, wie sie ist. Die Umsatzsteuer der Rücklage ist die Summe der Voranmeldungen der begonnenen Monate oder Quartale, nach Soll- oder Ist-Versteuerung wie eingestellt. Der Pauschal-Modus rechnet mit den Einnahmen (mit Umsatzsteuer, ohne deren Erstattungen) statt mit dem Rechnungsumsatz. Der Schalter „Ausgaben in der Steuerrücklage brutto abziehen“ entfällt: Wie in der Anlage EÜR zählen Ausgaben aus der Zeit als Kleinunternehmer immer brutto.
- **Steuer-Vorauszahlungen sind Steuerzahlungen.** Die Quartalsbeträge unter Einstellungen → Steuern sind beim Update zu Vorgängen „Steuerzahlung (Einkommensteuer)“ geworden, datiert auf den Fälligkeitstag (10.3., 10.6., 10.9., 10.12.) und so gekennzeichnet; leere Quartale entfallen (Migration 0035, Schema 36). Die Steuer-Rücklage rechnet ESt- und GewSt-Zahlungen als Vorauszahlung und zieht für das Jahr schon gezahlte Umsatzsteuer von der offenen ab; die Aufschlüsselung zeigt beides. „Daten löschen“ bietet statt der Vorauszahlungen die Vorgänge an.
- **DATEV-Export: Ausgaben aus der Zeit als Kleinunternehmer** gehen auf das Aufwandskonto ohne Vorsteuerabzug (SKR03 3200, SKR04 5200) statt auf die Konten mit automatischer Vorsteuer (3400/3300 bzw. 5400/5300). Ein Konto am Posten oder an der Kategorie hat weiter Vorrang, Reverse-Charge-Bezüge bleiben auf 3123/5923.
- **Einrichtungsassistent** setzt die Besteuerung nur, solange es noch keine Rechnungen oder Ausgaben gibt, und sagt sonst, dass ein Wechsel unter Einstellungen → Steuern erfasst wird.

### Fixed
- **§ 13b-Bezüge aus dem Drittland.** Im Ausgaben-Formular gab es nur einen Haken „Reverse-Charge“, der immer einen Bezug aus der EU anlegte: Eine Leistung eines Lieferanten außerhalb der EU (etwa ein US-Dienst) landete in Kennzahl 46/47 statt 84/85. Die neue Auswahl unter „Umsatzsteuer“ trennt beides; bestehende Ausgaben prüfst du am besten einmal. Im DATEV-Export gehen Drittland-Bezüge jetzt auf 3125/5925 statt 3123/5923, und § 13b-Bezüge aus der Zeit als Kleinunternehmer auf die Konten ohne Vorsteuer (3143/3145 bzw. 5943/5945), denn abziehen kann der Kleinunternehmer die Steuer nicht.
- **MT940: Name der Gegenpartei.** Bei Auszügen mit IBAN der Gegenpartei (Unterfeld ?31) stand die IBAN vor dem Namen („DE89…Kunde GmbH“), sodass der Abgleich über den Namen nicht griff. Die IBAN wird jetzt getrennt gelesen.
- **Umsatzsteuer auf die private Nutzung von Elektro- und Hybridautos.** Für die Umsatzsteuer gilt der volle Bruttolistenpreis, nicht die Hälfte oder das Viertel der Einkommensteuer (UStAE 15.23 Abs. 5). Zettel rechnete sie bisher vom gekürzten Wert; jetzt stimmen Kz 140, UStVA-Kz 81, Rücklage und DATEV-Export (der Unterschied geht auf das Konto ohne Umsatzsteuer).
- **Konten der mitgelieferten Ausgabenkategorien.** Fünf Kategorien buchten im DATEV-Export auf Konten, die die DATEV-Kontenrahmen 2026 anders belegen oder nicht kennen: Reisekosten auf „Reisekosten Arbeitnehmer“ (jetzt SKR03 4676, SKR04 6680, Reisekosten Unternehmer), Fortbildung in SKR03 auf „Freiwillige Sozialleistungen“ (jetzt 4945), Honorare / Subunternehmer auf 4783 bzw. „Sonstige betriebliche Aufwendungen“ (jetzt Fremdleistungen 3100/5900), Werbung / Marketing in SKR03 auf 4610 (jetzt 4600) und Software / SaaS in SKR04 auf Bürobedarf (jetzt 6495). Ein Konto, das du selbst eingetragen hast, bleibt; die Kopien der alten Konten an Posten aus v0.22 entfernt die Migration (0037, Schema 38).
- **UStVA, Kennzahl 66** zählte Vorsteuer aus Ausgaben mit, die in die Zeit als Kleinunternehmer fallen.

## [0.26.0]

### Added
- **Neue Navigation und Gestaltung.** Die Seitenleiste ist in beiden Themes dunkel und ordnet die Einträge nach Geldfluss: Übersicht, Verkauf (Angebote, Rechnungen, Zeiten, Katalog), Einkauf (Ausgaben), Kontakte (Kunden, Lieferanten) und Finanzen (Auswertungen, Bank-Abgleich); Einstellungen und der Mandant sitzen im Fuß. Pro Ansicht gibt es eine gefüllte Hauptschaltfläche, Statusabzeichen tragen feste Töne (Entwurf, offen, überfällig, bezahlt), und der Inhalt springt beim Seitenwechsel an den Anfang. Die Befehlspalette (`Cmd/Ctrl+K`) erreicht weiterhin jedes frühere Ziel, auch über die alten Namen („Dashboard“, „Eingangsrechnungen“, „E-Rechnung validieren“), und findet Einstellungsseiten über Stichwörter.
- **Listen nach einem Muster, Reiter unter Rechnungen.** Alle acht Listen haben eine Werkzeugzeile mit Suche, Status und weiteren Filtern, die Tabelle direkt auf der Seite und eine Summenzeile mit Anzahl und Summen je Währung; Spalten niedriger Priorität blenden unter 1181 px aus, statt zu überlaufen, weitere Nebenspalten (E-Mail, Beleg-Nr., Fällig bei Ausgaben, „Bisher“ bei den Mahnungen) erst ab 1400 px ein, damit der Name in der Standard-Fenstergröße auf einer Zeile bleibt. Mahnungen und wiederkehrende Rechnungen sind keine eigenen Seitenleisteneinträge mehr, sondern Reiter neben „Alle“ und „Offen“ im Bereich Rechnungen. Die Ansicht „Offen“ steht in der Adresse (`/invoices?view=open`) und ist kein gespeicherter Filter mehr.
- **Übersicht statt Dashboard.** Die Aufgabenliste nennt, was zu tun ist: überfällige Rechnungen, fällige wiederkehrende Rechnungen, ablaufende Angebote, Wiedervorlagen, nicht abgerechnete Zeiten und Rechnungsentwürfe; sie hängt nicht vom gewählten Zeitraum ab. Daneben steht der Gewinn des Zeitraums mit Vorjahresvergleich. Einnahmen und Ausgaben je Monat teilen sich ein Diagramm mit dem Vorjahr als Marke, offene Forderungen erscheinen einmal nach Alter, und „Erwartete Eingänge“ zeigt die nächsten 30 Tage pro Woche (ersetzt die Karte „Liquiditäts-Vorschau“).
- **Beleg als Blatt.** Die Seiten von Rechnungen und Angeboten zeigen das Dokument selbst, gerendert aus denselben Vorlagen und demselben Stylesheet wie das PDF, mit Fortschrittszeile, einer Hauptaktion je Zustand und dem Rest im Menü. Die Aktionen bleiben neben der Rechnungsnummer stehen, solange diese daneben passt (bei Rechnungen ab etwa 1100 px Fensterbreite): Eine überfällige Rechnung zeigt, wie lange sie überfällig ist, statt zusätzlich „Versendet“; das Ergebnis der E-Rechnungs-Prüfung steht bei den Dateien und nur eine fehlgeschlagene Prüfung zusätzlich neben der Nummer; bei einem Rechnungsentwurf liegt „Per E-Mail senden“ im Menü, weil er zuerst ausgestellt wird. Zahlungen, Dateien, Mahnungen, Eckdaten, Notiz und Verlauf stehen in einer Seitenspalte. Ein mehrseitiges Dokument erscheint als ein durchgehendes Blatt (Seitenumbrüche gibt es nur im PDF und in der PDF-Vorschau), und mit der Typst-Engine ist das Blatt eine Annäherung an das PDF. Das Blatt wird nur gelesen: keine Nummer, nichts wird aufgezeichnet, archiviert oder auf die Platte geschrieben (Sidecar-Methode `render_document_html`). Beim Ausstellen sagt Zettel, was endgültig wird und was möglich bleibt, getrennt für einen Entwurf ohne Nummer, einen wieder geöffneten Entwurf mit behaltener Nummer und eine Stornorechnung; das Entfernen einer Zahlung fragt vorher nach.
- **PDF-Vorschau für Entwürfe.** Rechnungs-, Stornorechnungs- und Angebotsentwürfe haben „PDF-Vorschau“: das Dokument als PDF aus denselben Vorlagen und derselben Engine, auf jeder Seite mit „ENTWURF“ markiert. Die Vorschau hat kein ZUGFeRD-/XRechnung-XML, keinen PDF/A-Anspruch und keinen Zahlungs-QR-Code, zeichnet keine Nummer und versiegelt, protokolliert, archiviert und versioniert nichts; sie liest die Einstellungen, ohne sie anzulegen, und Tests lehnen jeden Schreibzugriff während der Vorschau ab. Die Datei liegt im Cache-Ordner der App (`pdf-preview`, unter Windows `%LOCALAPPDATA%\digital.laux.zettel\pdf-preview`), wird je Dokument überschrieben und beim Start und Beenden der App gelöscht; ein Cache-Ordner im Dokumente-Root wird abgelehnt. Blatt und Vorschau zeigen die Kundendaten, die das Ausstellen verwenden würde.
- **Editoren auf dem Blatt.** Rechnungen, Angebote und wiederkehrende Rechnungen schreibst du auf einem weißen Blatt: Kunde im Adressfenster, Daten im Kopfblock, Positionen, Summen und Texte auf dem Blatt; Währung, PDF-Sprache, Reverse Charge, Skonto und Kunde stehen in einer Seitenspalte, gespeichert wird über eine feste Leiste am unteren Rand. Der Mahnungs-Editor zeigt die gerenderte Mahnung neben den Feldern und fragt, bevor ungespeicherte Änderungen verloren gehen. Ein fehlgeschlagenes Speichern nennt das Problem und springt zum Feld. Ein wieder geöffneter Entwurf zeigt die Nummer, die er behält. Beträge werden wie bisher berechnet und gespeichert.
- **Kundenseite.** Ein Klick auf einen Kunden öffnet eine Seite statt des Formulars: Umsatz des Jahres, offener Betrag, durchschnittliche Tage bis zur Zahlung und nicht abgerechnete Zeit, dazu Rechnungen und Angebote des Kunden in einer Tabelle, Kontaktdaten, wiederkehrende Rechnungen und die Notiz. Bearbeitet wird unter `/customers/:id/edit`. Die Kundenliste zeigt Umsatz, offenen Betrag und das Datum der letzten Rechnung je Kunde; die Zahlen folgen den Definitionen der Übersicht. Das Angebots-Formular übernimmt den vorgewählten Kunden von der Kundenseite.
- **Zeiten: „Offene Zeiten abrechnen“.** Der Timer ist eine ruhige Zeile, Zeitraum und Filter sitzen in zwei kompakten Zeilen, die drei Kennzahlen in einer Kennzahlenzeile, die Einträge nach Tagen gruppiert. „Offene Zeiten abrechnen“ rechnet alle nicht abgerechneten Einträge der aktuellen Ansicht in einem Schritt ab, ohne die Auswahl anzufassen, und sagt, wie es weitergeht, wenn die Einträge zu mehreren Kunden gehören. Projekte folgt demselben Listenmuster.
- **Ausgaben: Editor, Drop-Zone, Bank-Abgleich.** Der Ausgaben-Editor ist ein Formular mit schlichten Abschnitten und fester Speicherleiste; ein fehlgeschlagenes Speichern scrollt zum ersten ungültigen Feld und sagt, was fehlt. Eine PDF- oder E-Rechnung, die auf die Ausgabenliste gezogen wird, öffnet den Editor mit der eingelesenen Datei. Der Bank-Abgleich zeigt den Kontoauszug als eine Tabelle mit zugeordneter Rechnung, Begründung und dem, was nach einer Teilzahlung offen bleibt; eine zweite Datei, die während des Einlesens oder Anwendens abgelegt wird, wird abgelehnt, statt die erste stillschweigend zu ersetzen.
- **Überfällige Rechnungen in der Seitenleiste.** „Rechnungen“ zeigt die Zahl der überfälligen Rechnungen, nach derselben Definition wie der Reiter „Überfällig und Mahnungen“. Die Zahl aktualisiert sich beim Seitenwechsel, nach Aktionen, die sie ändern, und wenn das Fenster den Fokus zurückbekommt.
- **Mehr Kennzahlen in Lieferanten-, Projekt- und Ausgabenliste.** Lieferanten zeigen „Ausgaben <Jahr>“ (brutto) und „Letzte Ausgabe“, Projekte die Stunden „Offen“ und „Abgerechnet“ statt der Anzahl der Einträge, Ausgaben eine Spalte „Kategorie“ (Kategorie der größten Position, „+n“ bei weiteren) und einen Kategorie-Filter, der eine Ausgabe findet, sobald eine ihrer Positionen die Kategorie trägt.
- **Zeiten per Link und „Aus offenen Zeiten“.** `/time?customerId=…&status=open` öffnet Zeiten gefiltert und zeigt alle Zeiträume. Die Kundenseite verlinkt „Nicht abgerechnete Zeit“ dorthin; der Rechnungs-Editor bietet bei einer neuen Rechnung, deren Kunde nicht abgerechnete Zeit hat, „Aus offenen Zeiten“ an. Der Link führt zu Zeiten, erst dort legt das Abrechnen den Entwurf an.
- **„Zuletzt exportiert am …“ beim DATEV-Export.** Der Überblick unter Auswertungen zeigt das Datum des letzten DATEV-Exports; es wird je Datenbank im `localStorage` gemerkt.
- **Auswertungen mit Reitern.** Auswertungen ist ein Bereich mit den Reitern Überblick, UStVA, Anlage EÜR, Steuer-Rücklage, DATEV-Export und E-Rechnung prüfen; der Überblick nennt die aktuelle Kennzahl jeder Auswertung. Die UStVA leitet Umsatzsteuer, Vorsteuer und Zahllast wie ELSTER aus den Kennzahlen ab und zeigt diese Überschrift für Kleinunternehmer nicht; Zeilen ohne Betrag liegen hinter einem Schalter, der CSV-Export bleibt vollständig. Die Steuer-Rücklage zeigt je ein Szenario mit einer Aufschlüsselung, die aufgeht, auch bei Verlust und bei Vorauszahlungen über der Schätzung.
- **Einstellungen mit Unternavigation.** Statt des Hubs mit fünf langen Seiten gibt es neun kurze: Unternehmen, Steuern, Belege und Nummern, E-Rechnung und PDF, E-Mail-Vorlagen, Darstellung, Daten und Backup, Updates und Gefahrenbereich. Jede Formularseite speichert über eine feste Leiste mit einer Schaltfläche. Die Nummernkreise von Mahnungen und Ausgaben sind wie die von Rechnungen und Angeboten einstellbar; ein Format ohne Platzhalter für die laufende Nummer und ein leerer Zähler werden abgelehnt, statt doppelte Nummern zu erzeugen. Hinweise auf fehlende Firmendaten verlinken auf die Seite mit dem fehlenden Feld.
- **Gemeinsame Formularbausteine.** Formulare für Kunden, Lieferanten und Katalog folgen dem Aufbau der Einstellungen und des Ausgaben-Editors: schlichte Abschnitte, Beschriftung über dem Feld, feste Speicherleiste mit einem „Speichern“. Ein fehlgeschlagenes Speichern nennt das Problem am Feld und setzt den Fokus dorthin. `FormSection`, `Field`, `FieldGrid` und `CheckField` in `src/lib/ui` verknüpfen Hinweise und Fehler mit ihren Feldern und beschriften Datumsfelder.

### Changed
- **Ziel für 1.0 festgelegt.** Zettel soll die Steuer abschließen können, nicht nur vorbereiten; die Abgabe an ELSTER ist damit kein ausgeschlossenes Vorhaben mehr. Was dafür fehlt und in welcher Reihenfolge es kommt, steht in [`docs/roadmap-1.0.md`](./docs/roadmap-1.0.md). Am Verhalten ändert sich in dieser Version nichts: UStVA und Anlage EÜR werden weiterhin zum Abtippen vorbereitet. README und `COMPLIANCE.md` nennen bei der UStVA jetzt alle Kennzahlen, die der Bericht liefert (43, 45, 46 und 84 fehlten in der Aufzählung).
- **„Ausgaben“ statt „Eingangsrechnungen“.** Die App nennt den Bereich und seine Texte „Ausgabe“; der Ordner `Eingangsrechnungen/<Lieferant>/` auf der Platte und der buchhalterische Begriff bleiben.
- **Neue Orte in der App.** „Dashboard“ heißt „Übersicht“, „E-Rechnung validieren“ heißt „E-Rechnung prüfen“ und liegt unter Auswertungen. Einstellungen → „Steuerprofil“ und die Steuernummer finden sich unter Einstellungen → Steuern, die Anlage-EÜR-Kategorien ebenfalls dort; Backup, Integritätsprüfung, Sandbox und Kommandozeile unter Einstellungen → Daten und Backup, das Löschen von Daten unter Einstellungen → Gefahrenbereich.
- **Verworfener Entwurf.** Ein verworfener Entwurf bietet die PDF-Vorschau an, statt ein PDF mit Platzhalternummer zu erzeugen und per Mail zu versenden.
- **Fehlertexte.** Fehlertexte in Listen, Formularen und Löschdialogen beginnen nicht mehr mit einem rohen „Error:“.
- **Übrige Oberflächen im neuen Stil.** Der Einrichtungsassistent ohne Karte im Dialog, der Mandanten-Dialog mit Flächen, die Befehlspalette ohne Gruppenüberschriften in Großbuchstaben, die 404-Seite mit Weg zurück zur Übersicht und Menüs ohne Fokusrahmen um das ganze Menü.
- **Daten löschen** entfernt auch die PDF-Vorschauen aus dem Cache-Ordner.

### Fixed
- **Zuletzt geöffnete Suchtreffer je Mandant und Sandbox.** Die Befehlspalette speicherte ihre Treffer unter einem globalen Schlüssel; Einträge eines Mandanten tauchten in der Sandbox und bei anderen Mandanten auf und zeigten auf fremde Datensätze. Der Schlüssel enthält jetzt die URL der aktiven Datenbank, der alte Schlüssel wird entfernt.
- **Ungespeicherte-Änderungen-Frage nach Tippen und Löschen.** Ein Feld, in das getippt und das wieder geleert wurde, löst die Frage beim Verlassen der Seite nicht mehr aus.
- **Englische Fehlermeldungen** für fehlende Rechnungen, Angebote, Kunden und Lieferanten sind deutsch; übrig gebliebene Texte mit „Dashboard“ und alten Einstellungspfaden sind korrigiert.
- **Doppeltes Euro-Zeichen im Katalog-Picker** entfernt.
- **Englischer Platzhalter.** Der Platzhalter der Zahlungsnotiz lautete „Banküberweisung von Customer X“.
- **Enter im Preisfeld speicherte den alten Preis.** Ein mit Enter bestätigter Preis wird in den Editoren für Rechnung, Angebot, wiederkehrende Rechnung und Ausgabe übernommen.
- **Vorjahresvergleich um den 29. Februar.** Der Vergleich eines laufenden Zeitraums endet am heutigen Datum des Vorjahres, auch rund um den 29. Februar.
- **Validator-Funde tragen ihre Schwere.** Der KoSIT-Bericht gab jede fehlgeschlagene Prüfung als Fehler weiter; die Regelwerke EN 16931 und XRechnung kennzeichnen die meisten als Warnung, sodass eine gültige E-Rechnung eine Liste von „Fehlern“ zeigen konnte. Die Schwere folgt jetzt dem Kennzeichen der Prüfung (fatal, Warnung, Information); ein unbekanntes oder fehlendes Kennzeichen zählt weiter als Fehler.
- **Leerer Zähler eines Nummernkreises** wurde als 0 gespeichert; er wird jetzt abgelehnt.
- **Leerer USt-Satz im Katalog** wurde stillschweigend zu 19 %; er wird jetzt abgelehnt.
- **Rechnungsseite lud sich in einer Schleife neu**, zeigt nach einem fehlgeschlagenen PDF beim Ausstellen den neuen Zustand und kann nicht mehr auf eine ältere Darstellung zurückfallen.
- **`saveSettings` nimmt den ganzen Datensatz.** Der Typ erlaubte einen Teildatensatz, geschrieben werden aber alle Spalten; ein Aufrufer mit wenigen Feldern hätte den Rest der Einstellungen geleert. Beide bestehenden Aufrufer übergeben den vollen Datensatz.
- **Doppelter Punkt nach „USt-IdNr.“** in der Meldung zu unvollständigen Firmendaten und im Hinweis auf der Übersicht, in der App und in der CLI. Die CLI nennt wie die App die Einstellungsseite, auf der die fehlende Angabe steht (Unternehmen, Steuern oder beide), statt immer „Unternehmen“.

## [0.25.0]

### Added
- **CLI im Installer.** Die Kommandozeile wird als `zettel-cli` mitgeliefert (Einstellungen → Daten → „Kommandozeile“ zeigt den Pfad zum Kopieren) und findet den PDF-Sidecar der Installation selbst. Das `.deb` legt zusätzlich `/usr/bin/zettel-cli` an; unter Windows und macOS gibt es keinen PATH-Eintrag, dort gilt der volle Pfad.
- **CLI: Kunden, Angebote, Mahnungen, `--json`, Idempotenz.** `customer:create`, `offers`/`offer:create|show|send|accept|reject|convert|pdf`, `reminders`/`reminder:create|send|pdf` und `invoices --overdue` spiegeln die App-Logik (Nummern aus dem Belegdatum, Reverse Charge, Währung, Mahnbetrag = offener Rest; `offer:convert` legt einen Rechnungsentwurf an, der beim Ausstellen wie jede Rechnung versiegelt wird). `--json` liefert ein JSON-Objekt (`{"ok": …}`), `--idempotency-key` macht `*:create` wiederholbar; derselbe Schlüssel mit anderen Angaben bricht ab, statt den alten Datensatz zu liefern (#186). Jeder Befehl prüft vorher `PRAGMA user_version` und bricht bei abweichendem Schema ab; `status` zeigt Ist und Soll. PDFs aus der CLI verlangen vollständige Firmendaten wie die App.

### Changed
- **Dependencies auf aktuellen Stand.** Sidecar: factur-x 7.10 (Zeitstempel in den PDF-Metadaten jetzt in UTC statt Ortszeit mit UTC-Kennung), pypdf 7.2, tzdata 2026.6. KoSIT-Validator 1.6.3 (behebt eine Sicherheitslücke beim Auflösen von Stylesheets) mit der XRechnung-Prüfkonfiguration 2026-08-31 (CEN-Schematron 1.3.16). Frontend: Svelte 5.59, Vite 8.4, bits-ui 2.22, Type-Check mit TypeScript 7 (`svelte-check --tsgo`; TypeScript 6 bleibt daneben installiert, weil `svelte-check` es noch braucht). Rust: Tauri 2.12.7, ureq 3.5, zip 9.8 und die übrigen Crates im Lockfile. `rusqlite` bleibt bei 0.32, solange `tauri-plugin-sql` (sqlx 0.8) dieselbe SQLite-Bindung vorgibt.

### Fixed
- **Vorheriges PDF bleibt nach gescheiterter Erzeugung erhalten.** Scheitert das Erzeugen eines Rechnungs-, Angebots- oder Mahnungs-PDFs, legt Zettel das vorherige PDF zurück an seinen Platz (App und CLI). Bisher lag es danach nur noch unter `Versionen/`, und der Beleg verwies auf eine fehlende Datei.
- **CLI findet den Sidecar des Repos unter Windows.** `sidecar/.venv` und `ZETTEL_SIDECAR=<…\python.exe>` wurden wegen der Endung `.exe` für das fertige Sidecar-Binary gehalten, PDFs scheiterten mit einem Python-Fehler. Umgekehrt startet ein Sidecar-Binary ohne Endung (Linux, macOS) in `ZETTEL_SIDECAR` nicht mehr als Python-Interpreter.
- **CLI: umgeleitete Ausgabe ist UTF-8.** In eine Pipe oder Datei schrieb die CLI unter Windows in der ANSI-Codepage: Umlaute kamen falsch an, ein Zeichen außerhalb der Codepage (z. B. „Ł“ in einem Kundennamen) brach die Ausgabe ab. Gilt für Text, `--json` und Fehlermeldungen. Die Antwort des Sidecars liest die CLI ebenfalls als UTF-8, ein PDF-Pfad mit Umlaut wird damit richtig gespeichert.

## [0.24.0]

### Added
- **Per E-Mail senden (#141).** Rechnungen, Angebote und Mahnungen öffnen im Standard-Mail-Programm eine neue Nachricht mit Empfänger, Betreff, Text und angehängtem PDF, ohne SMTP und ohne Netzwerkzugriff: unter Windows über Simple MAPI (klassisches Outlook, Thunderbird u. a.), unter macOS über Mail.app, unter Linux über `xdg-email`. Geht das nicht (z. B. nur „neues Outlook“), öffnet Zettel eine `mailto:`-Nachricht und den PDF-Ordner mit einem Hinweis, das PDF von Hand anzuhängen. Ein Entwurfs-Angebot oder eine Entwurfs-Mahnung lässt sich danach auf Nachfrage als versendet markieren. Betreff und Text sind je Belegart unter Einstellungen → Dokumente anpassbar (Platzhalter `{nummer}`, `{betrag}`, `{faellig}`, `{firma}`, `{kunde}`).
- **XRechnung 3.0 (CII).** Rechnungen an öffentliche Auftraggeber lassen sich als eigene `.xml` exportieren (Rechnungsdetail → Menü → „XRechnung exportieren“, CLI: `invoice:xrechnung <id>`); die Datei landet neben dem PDF und besteht den gebündelten KoSIT-Validator mit dem Szenario „EN16931 XRechnung (CII)“. Der Kunde bekommt „Empfängt XRechnung“ und eine Leitweg-ID, die als Käuferreferenz in neue Rechnungen übernommen und pro Rechnung überschrieben werden kann. Fehlen Pflichtangaben (Leitweg-ID, Ansprechpartner, Telefon, E-Mail, Adressen, IBAN, USt-IdNr. oder Steuernummer, E-Mail des Kunden), zeigt der Export die Liste statt einer ungültigen Datei. Stornorechnungen und Reverse Charge funktionieren auch als XRechnung (#142). Der Export wird für jede ausgestellte Rechnung angeboten, nicht nur für Kunden mit „Empfängt XRechnung“; Leitweg-ID und E-Mail des Kunden, die erst nach dem Ausstellen ergänzt wurden, liest er aus den aktuellen Kundendaten, ohne die Rechnung zu ändern. Wiederkehrende Rechnungen übernehmen die aktuelle Leitweg-ID des Kunden; eine pro Rechnung überschriebene Käuferreferenz geht nicht in die Vorlage über.
- **GoBD: Änderungsprotokoll und Hash-Kette (#143).** Jede Änderung an Rechnungen, Positionen, Zahlungen, Mahnungen, Ausgaben, Kunden, Lieferanten und Einstellungen landet per Datenbank-Trigger in einem unveränderlichen Änderungsprotokoll, auch Änderungen über die CLI. Ausgestellte Rechnungen werden in einer SHA-256-Hash-Kette versiegelt (Wiedereröffnen wird ebenfalls versiegelt); bestehende Rechnungen versiegelt Zettel beim ersten Start nachträglich. Die Rechnungsseite zeigt den Änderungsverlauf und den Siegel-Status, Einstellungen → Daten eine Integritätsprüfung (meldet veränderte Rechnungen, manipulierte oder entfernte Siegel) und den CSV-Export des Protokolls. Ein Teil-Restore nimmt die Siegel mit und warnt, wenn Siegel verloren gehen oder die Sicherung noch keine hat. Vorlage für die Verfahrensdokumentation in `docs/verfahrensdokumentation.md`. Keine GoBD-Zertifizierung, nur technische Unterstützung.
- **Anlage EÜR (#144).** Auswertung → „Anlage EÜR“ zeigt Betriebseinnahmen und Betriebsausgaben eines Jahres nach Zahlungsdatum (Zufluss/Abfluss, § 11 EStG), sortiert nach Kennzahlen und Zeilen des amtlichen Vordrucks (Formular 2025 und 2026; für andere Jahre das nächstliegende, mit Hinweis). Teilzahlungen werden anteilig auf das Jahr der Zahlung verteilt, erstattete Stornos (Stornorechnung als bezahlt erfasst) mindern die Einnahmen, Kleinunternehmer-Einnahmen (Kz 111), Reverse Charge und vereinnahmte Umsatzsteuer werden getrennt ausgewiesen. Zeilen ohne Beleg bleiben leer, wie im Formular verlangt. Ausgabenkategorien lassen sich unter Einstellungen → Dokumente einer Zeile der Anlage EÜR zuordnen (die Standardkategorien sind vorbelegt, nicht zugeordnete landen in Kz 183). Export nur als CSV (kein PDF) zum Abtippen in ELSTER; AfA, Anlagevermögen und Zahlungen an das Finanzamt sind nicht enthalten.
- **Zeiterfassung (#145).** Unter „Zeiterfassung“ lassen sich Projekte (Kunde, Name, Stundensatz) anlegen und Zeiten per Timer oder von Hand erfassen (Von–Bis oder Dauer wie `1:30`, `1,5`). Der Timer speichert seine Startzeit in der Datenbank und läuft nach einem Neustart weiter. Die Liste zeigt Woche oder Monat nach Tagen gruppiert, filterbar nach Kunde, Projekt und Status, mit Summen für gesamt, offen (samt offenem Nettobetrag) und abgerechnet. „Abrechnen“ macht aus den gewählten offenen Einträgen eines Kunden einen Rechnungsentwurf: eine Position je Projekt oder je Eintrag, Einheit Std, Leistungszeitraum je Position (landet im ZUGFeRD-XML als BG-26), mit Vorschau und wahlweisem Takt (exakt, 6, 15 oder 30 Minuten, die Zeit einer Position wird aufgerundet). Die Menge sind Stunden, kaufmännisch auf 0,01 Std gerundet; der Betrag ist Menge × Stundensatz und stimmt mit der Rechnung auf den Cent überein. Ein Eintrag lässt sich nicht doppelt abrechnen: abgerechnete Einträge sind gesperrt und werden erst wieder frei, wenn der Rechnungsentwurf gelöscht oder verworfen wird. Projekte mit Zeiteinträgen lassen sich nur archivieren, ihr Kunde nicht löschen; Backup, Teil-Restore und „Daten löschen“ umfassen die neuen Tabellen. Auch in der Befehlspalette („Zeit erfassen“).
- **Zeiten nach vollständigem Storno wieder freigeben (#154).** Ist eine Rechnung aus der Zeiterfassung durch ausgestellte Stornorechnungen vollständig storniert, gibt Rechnungsdetail → Menü → „Zeiten wieder freigeben“ ihre Zeiteinträge zum erneuten Abrechnen frei (Teilstornos lassen sie gesperrt); die Zeiterfassung markiert solche Einträge mit „Rechnung storniert“, die Freigabe steht im Änderungsverlauf der Rechnung, danach kann die Stornorechnung nicht mehr zum Entwurf werden.
- **Käuferreferenz im ZUGFeRD-XML.** Ist eine Leitweg-ID/Käuferreferenz gesetzt, steht sie auch im eingebetteten ZUGFeRD-XML (BT-10).
- **PDF-Layout nach DIN 5008 Form B** (beide Engines, alle drei Themes): Anschrift im Fenster eines DL-Umschlags (Anschriftfeld 85 × 45 mm bei 20/45 mm mit Rücksendeangabe), Informationsblock rechts auf Höhe der Rücksendeangabe (125–190 mm), Betreffzeile mit Dokumenttyp und Nummer, Falz- und Lochmarken am linken Rand, schmale Kopfzeile ab Seite 2. Aufbau wie bei gängigen Rechnungsprogrammen: Logo bzw. Firmenname rechts oben, Tabellenkopf mit grauer Fläche, Beträge in Tabellenziffern und bündig mit den Summen. Die Themes unterscheiden sich nur noch in Farben und Linien (classic schwarz-grau, modern petrol, minimal ohne Flächen).
- **Handelsregister und Geschäftsführung.** Einstellungen → Unternehmen → „Handelsregister“: Registergericht, Registernummer und Geschäftsführung erscheinen in der Fußzeile von Rechnung, Angebot und Mahnung (Pflichtangaben für GmbH/UG, § 35a GmbHG); leer lassen bei Einzelunternehmen.
- **PDF-Engine Typst.** Einstellungen → Dokumente → „PDF-Engine“ wählt zwischen WeasyPrint (Standard, wie bisher) und [Typst](https://typst.app) für Rechnungen, Angebote und Mahnungen. Typst setzt die PDFs mit eigenem Layout in allen drei Themes; Inhalt, PDF/A-3b und das eingebettete ZUGFeRD-XML sind identisch (ein Test vergleicht den Text beider Engines für alle Test-Rechnungen). Die Vorlage liegt in `sidecar/templates/document.typ`, ihre Daten baut `sidecar/invoice/document_view.py`; Typst kommt als Python-Paket in den Sidecar, ohne zusätzliche Laufzeit.

### Fixed
- **Positionsbeträge mit Kommamengen** werden jetzt exakt kaufmännisch gerundet (vorher in Einzelfällen 1 Cent zu wenig, z. B. 0,47 × 85,50 € = 40,185 € ergab 40,18 €); gilt in der App und in der CLI. Die exakte Rundung gilt für neue und noch nicht ausgestellte Belege: Entwürfe ohne Rechnungsnummer, Angebotsentwürfe ohne erzeugtes PDF rechnen beim nächsten Speichern neu (kann um 1 Cent steigen). Ausgestellte Rechnungen, wieder geöffnete Rechnungsentwürfe mit Nummer, Stornorechnungen dazu und Angebote, zu denen bereits ein PDF erzeugt wurde (auch wieder geöffnet), behalten ihre gespeicherten Beträge (Positionen, USt, Summe) auf den Cent, auch bei Belegen aus der Zeit vor dieser Änderung; erst wenn Menge oder Preis einer Position geändert werden, wird sie neu berechnet. Offene Eingangsrechnungen werden beim nächsten Speichern exakt neu berechnet (kann sich um 1 Cent ändern). Mengen werden mit höchstens vier Nachkommastellen gespeichert (Rechnungen, Angebote, wiederkehrende Rechnungen, Eingangsrechnungen), damit gespeicherte Menge, Betrag und XML übereinstimmen. Das Mengenfeld nimmt jetzt auch drei und vier Nachkommastellen sowie negative Mengen an, und eine geleerte Menge wird beim Speichern abgelehnt, statt als 0 gespeichert zu werden.

- **PDF-Fußzeile auf jeder Seite.** Firmen-, Steuer- und Bankangaben stehen jetzt unten auf jeder Seite statt einmal am Dokumentende; eine kurze Rechnung landete dadurch mit der Fußzeile allein auf einer zweiten Seite. Positionen werden nicht mehr mitten in der Zeile auf die nächste Seite umbrochen, und englische PDFs zählen „Page 1 of 2“ statt „Seite 1 von 2“.

- **ZUGFeRD-XML schema-gültig in jedem Profil.** Skonto stand als strukturierte `ApplicableTradePaymentDiscountTerms` im XML, die das Factur-X-Schema nur im Profil EXTENDED kennt; in BASIC und EN 16931 (Standard) steht es jetzt wie bei XRechnung als `#SKONTO#TAGE=…#PROZENT=…#`-Zeile in den Zahlungsbedingungen. Rechnungen im Profil BASIC enthielten außerdem BIC und lange Positionsbeschreibung, die BASIC nicht vorsieht; beide fehlen jetzt nur im XML (auf dem PDF bleiben sie). Ein Test prüft jede Test-Rechnung in allen drei Profilen gegen das offizielle Schema.
- **CLI gegen eine noch nicht migrierte Datenbank** bricht nicht mehr an der neuen PDF-Engine-Einstellung ab, sondern nutzt WeasyPrint.

### Migration
- **Migrationen `0028_v0.24_mail_xrechnung`, `0029_v0.24_gobd_audit`, `0030_v0.24_euer_mapping`, `0031_v0.24_time_tracking` und `0032_v0.24_pdf_renderer`**, Schema `user_version = 33`: Mail-Vorlagen und XRechnung-Felder (Leitweg-ID, Käuferreferenz), Änderungsprotokoll mit Triggern und Rechnungssiegel, Zuordnung der Ausgabenkategorien zur Anlage EÜR, Projekte und Zeiteinträge, Wahl der PDF-Engine (`settings.pdf_renderer`, Audit-Trigger der Einstellungen neu erzeugt).

## [0.23.0]

### Added
- **Beta-Updates.** Einstellungen → „Beta-Updates" schaltet auf den Beta-Kanal: Release Candidates (`vX.Y.Z-rc.N`) werden vor dem stabilen Release angeboten und installiert. Ohne Häkchen kommen wie bisher nur stabile Versionen. Wer eine RC installiert hat, bleibt standardmäßig im Beta-Kanal.
- **IBAN-Prüfung und -Gruppierung.** Einstellungen, Lieferanten und Onboarding nutzen das neue Feld `IbanInput`: Die IBAN wird beim Verlassen normalisiert (Großbuchstaben, keine Leerzeichen), außerhalb des Fokus in Vierergruppen angezeigt und bei ungültiger Prüfsumme markiert. Gespeichert wird immer die kompakte Form, auch für bestehende Einträge. Rechnungs- und Mahnungs-PDFs zeigen sie ebenfalls in Vierergruppen, ohne Leerzeichen im Text.

### Changed
- **CI:** Rust-Formatierung und Clippy (`-D warnings`) sind Pflicht, Frontend-Build und Versionsgleichheit aller Manifeste werden geprüft. Ein Release-Tag muss zur App-Version passen, ein RC-Tag auf dem passenden `release/vX.Y`-Branch liegen.

### Fixed
- **Teil-Wiederherstellung der Rechnungen schlug immer fehl** (`invoice_attachments: no such table`): Die Restore-Liste führte noch eine Tabelle, die Migration 0013 längst entfernt hatte. Ein neuer Test spielt den Teil-Restore gegen das echte, migrierte Schema durch.
- **Datum auf PDF und E-Rechnung einen Tag zu früh.** Der Sidecar gab Daten in UTC aus, die App speichert lokale Mitternacht. Rechnungsdatum, Fälligkeit, Leistungszeitraum, Skonto-Frist und Mahnungen erscheinen jetzt korrekt (Europe/Berlin). Bereits erzeugte PDFs bitte neu erzeugen.
- **Teilzahlungen gingen nie durch.** Die Tabelle `invoices` ließ den Status `partial` per CHECK nicht zu; die Zahlung wurde gespeichert, der Status nicht, und ein erneuter Bank-Import buchte doppelt. Die Migration erlaubt den Status und repariert betroffene Rechnungen.
- **Betragseingabe „119.00“ ergab 11.900 €.** Der Punkt galt immer als Tausendertrenner; jetzt werden deutsche und Dezimalpunkt-Schreibweise unterschieden.
- **Backups** enthalten jetzt auch Eingangsrechnungen und Mahnungen, ein Voll-Restore nimmt die WAL-Dateien mit, ein Teil-Restore stellt Zahlungen und Mahnungen mit wieder her und setzt Nummernkreise nie zurück, ein fehlgeschlagenes Backup überschreibt das vorherige nicht mehr. Ein Teil-Restore fragt nach und legt vorher ein Sicherheits-Backup an.
- **Auto-Backup** konnte Nummernkreise auf einen alten Stand zurücksetzen.
- **Sandbox und Mandanten** legen PDFs in eigenen Ordnern ab (`Zettel-Sandbox`, `Zettel/Mandanten/<id>`) statt die echten PDFs mit gleicher Nummer zu verdrängen. „Datenbank verschieben“ ist in der Sandbox gesperrt.
- **Fremdwährung:** Angebote und Mahnungen zeigen die Belegwährung; Angebot → Rechnung friert den EUR-Betrag ein; Steuerrücklage und offene Angebote rechnen in EUR um.
- **Reverse Charge Drittland** bleibt bei Angebot → Rechnung und wiederkehrender Rechnung → Rechnung erhalten (vorher immer innergemeinschaftlich).
- **Storno:** übernimmt die Kleinunternehmer-Einstellung der Originalrechnung; eine ausgestellte Stornorechnung nimmt das Original aus Mahnungen, überfälligen Posten, offenen Posten und Bank-Abgleich; eine bezahlte Stornorechnung zeigt keinen negativen Restbetrag mehr.
- **GoBD:** Rechnungen mit vergebener Nummer lassen sich nicht mehr löschen oder ohne Stornorechnung stornieren.
- **Doppelklick** auf Ausstellen, „Jetzt erzeugen“ oder „In Rechnung umwandeln“ erzeugt keine doppelten Rechnungen oder Nummern mehr.
- **ZUGFeRD-Import** von Eingangsrechnungen übernimmt Positionssummen statt gerundeter Einzelpreise (richtige Vorsteuer).
- **Steuern:** Skonto-, Gewerbesteuer- und UStVA-Rundung korrigiert (UStVA-Bemessungsgrundlagen in vollen Euro), ESt-Tarif 2024 rückwirkend angepasst (Grundfreibetrag 11.784 €), DATEV-Export behält das Vorzeichen negativer Buchungsgruppen und lehnt Zeiträume über zwei Wirtschaftsjahre ab.
- **DATEV-Erlöskonten bei Reverse Charge** nach Typ und Art des Umsatzes: SKR03 8125/8336/8120/8338, SKR04 4125/4336/4120/4338 (ig. Lieferung / EU-Leistung / Ausfuhr / Drittland-Leistung) (#134).
- **DATEV-Export mit SKR04 nutzte für kategorisierte Ausgaben SKR03-Konten** (seit v0.22.0): Das Ausgabenformular speicherte beim Wählen einer Kategorie deren SKR03-Konto in der Position. Das Formular speichert nur noch ein selbst eingetragenes Konto; bestehende Ausgaben werden beim Export korrigiert (#156).
- **Skonto** wird kaufmännisch gerundet statt abgerundet (#136).
- **EPC-QR-Code** fordert nach Teilzahlungen nur den offenen Betrag.
- **Teil-Stornos** rechnen betragsgenau: offen ist Rechnungsbetrag − Zahlungen − Stornorechnungen. Ein verbleibender Rest bleibt mahnbar, im Bank-Abgleich und in den offenen Posten (#131).
- **Angebote mit Reverse Charge Drittland** kündigen eine steuerfreie Ausfuhrlieferung bzw. eine Leistung ohne deutsche Umsatzsteuer an statt des EU-Hinweises (#135).
- **Mahngebühr und Zinsen** gelten in der Rechnungswährung; die Standardgebühr aus den Einstellungen wird per Kurs umgerechnet, das PDF zeigt eine einheitliche Summe (#132).
- **Kundenadresse** auf Entwürfen wird beim Speichern und Ausstellen aktualisiert.
- Kunden und Lieferanten mit Belegen lassen sich nicht mehr löschen.
- Sidecar und Validator brechen nach einem Timeout ab, statt ewig zu hängen.
- **Linux: CLI findet die Datenbank.** `zettel-cli` sucht `zettel.db` und `zettel-sandbox.db` unter `~/.config/digital.laux.zettel/` (dort legt tauri-plugin-sql sie ab); `sandbox.flag` und `tenants.json` bleiben im Data-Dir.
- **Linux-`.deb` deklariert die PDF-Abhängigkeiten** (`libpango-1.0-0`, `libpangoft2-1.0-0`, `libharfbuzz0b`, `libfontconfig1`; empfohlen: `libharfbuzz-subset0`), damit WeasyPrint auf frischen Systemen läuft. Getestet auf Ubuntu 22.04, 24.04 und 26.04.

### Changed
- **PDF-Ablage:** PDFs liegen im echten Dokumente-Ordner des Systems (bei OneDrive-Umleitung dort), derselbe Ort, den Backups sichern. Bestehende PDFs bleiben, wo sie sind, und werden weiter gefunden.
- **Rechnungs-PDF** weist Netto und Umsatzsteuer je Steuersatz aus.
- **Rechnung:** Erste Teilzahlung direkt auf der Rechnung erfassbar; „PDF erzeugen“ auf einem Entwurf fragt nach, weil es die Nummer vergibt; Fälligkeit folgt den eingestellten Zahlungstagen; überfällige Rechnungen sind markiert; Prüfergebnisse der E-Rechnung lassen sich auf der Rechnung öffnen.
- **Ausgaben:** Lieferant direkt im Formular anlegen, Zahldatum wählbar, „Speichern & weitere erfassen“, PDF erst beim Speichern ablegen, Duplikatwarnung.
- **Bank-Import:** erkennt bereits importierte Buchungen, manuelle Zuordnung, Zusammenfassung nach dem Buchen.
- **Navigation:** „E-Rechnung prüfen“ und „Steuern“ in der Sidebar, Aktionen in der Befehlspalette, Filter bleiben beim Zurückkehren erhalten, Warnung bei ungespeicherten Änderungen.
- **Einheitliche Begriffe:** „Versendet“, „Mandant“, „Wiederkehrende Rechnungen“.
- **Barrierefreiheit:** Beschriftungen sind mit ihren Feldern verknüpft, Icon-Buttons benannt, Tabellenzeilen per Tastatur bedienbar.
- **Onboarding** als echter Dialog; Kleinunternehmer muss bewusst gewählt werden.
- Positions-Editor, Formular-Bausteine, Listen- und Detailseiten sowie Datenbank-Abfragen zusammengeführt; PDF-Vorlagen teilen sich Bausteine.
- `tauri-plugin-shell` und `@lucide/svelte` entfernt.

### Hinweis zum Update
- **Teil-Stornos aus früheren Versionen:** Rechnungen, die nur teilweise per Stornorechnung gutgeschrieben wurden, galten bisher als komplett erledigt. Nach dem Update erscheint der Restbetrag wieder in offenen Posten, Mahnungen und im Bank-Abgleich. Wurde der Rest bewusst abgeschrieben, die Rechnung mit einer weiteren Stornorechnung über den Restbetrag ausgleichen.
- **DATEV:** Bereits exportierte Reverse-Charge-Buchungen in SKR04 lagen auf 4125, EU-Leistungen gehören auf 4336. Betroffene Zeiträume ggf. mit dem Steuerberater abstimmen.

### Migration
- **Migration `0027_v0.23_lifecycle`**, Schema `user_version = 28`: erlaubt den Rechnungsstatus `partial` (Änderung des CHECK ohne Tabellen-Neuaufbau), repariert hängengebliebene Teilzahlungen, ergänzt `reverse_charge_type` für Angebote und wiederkehrende Rechnungen sowie `bank_transaction_id` für Zahlungen.

## [0.22.0]

### Added
- **Lieferung oder Leistung bei Reverse-Charge.** Rechnung, Angebot und Serienrechnung haben die Auswahl „Art des Umsatzes“. Die UStVA meldet EU-Lieferungen in KZ 41, EU-Leistungen in KZ 21, Drittland-Lieferungen in KZ 43 und Drittland-Leistungen in KZ 45. Der Pflichthinweis im PDF passt sich an. Die Art bleibt bei Storno, Angebot → Rechnung und Serienrechnung → Rechnung erhalten. CLI: `--supply-kind goods|services`.
- **Ist-Versteuerung (§ 20 UStG).** In Einstellungen → Unternehmen wählbar. Inlandsumsätze zählen im Zeitraum des Zahlungseingangs, Teilzahlungen anteilig, Gutschriften erst bei Rückzahlung. KZ 41/21, § 13b-Bezüge und Vorsteuer bleiben beim Rechnungsdatum. Der UStVA-Bericht zeigt die Versteuerungsart an.
- **Steuerrücklage: Ausgaben netto oder brutto.** Schalter für Kleinunternehmer; Standard bleibt netto (konservatives Minimum). Der Steuerbericht zeigt, welche Variante gilt.

### Changed
- **Nummernkreise nach Belegdatum.** `{YYYY}`, `{YY}` und `{MM}` kommen aus dem Belegdatum statt aus dem heutigen Datum, für Rechnungen, Angebote, Ausgaben, Mahnungen und die CLI. Eine rückdatierte Rechnung vom 15.03.2024 bekommt `RE-2024-…`.
- **Onboarding:** Der Button heißt jetzt „Nicht mehr anzeigen“.
- **Clean-Code-Durchgang** über Frontend, Sidecar, CLI und Rust-Backend, abgesichert durch neue Tests (483 Vitest, 172 Pytest, 81 Rust).
- Auf deutschen PDFs steht der Reverse-Charge-Hinweis wieder zusätzlich auf Englisch.

### Fixed
- **UStVA bei Fremdwährung:** Fremdwährungsrechnungen wurden bei Soll-Versteuerung in Fremdwährungs-Cent gemeldet. Jetzt wird über den eingefrorenen EUR-Betrag umgerechnet.
- **UStVA Drittland:** Drittland-Rechnungen tauchten in keiner Kennzahl auf.
- **Teil-Restore** übernimmt nur Spalten, die in Backup und App-DB existieren, und scheitert so nicht mehr an neuen Spalten. Backups älter als Schema 19 werden für einen Teil-Restore abgelehnt; der volle Restore geht weiter.
- **Mahnungen** fordern bei Teilzahlungen den offenen Betrag statt der vollen Rechnungssumme.
- **Einkommensteuer-Tarif 2026:** Konstanten korrigiert.
- **CLI** stürzte mit älteren Python-Versionen (SQLite < 3.38) beim Ausstellen, Bezahlen und PDF-Erzeugen ab (`no such function: unixepoch`).

### Migration
- **Migration `0026_v0.22_tax_options`**, Schema `user_version = 27`.
- Bestehende Reverse-Charge-Belege werden zu „Leistung“, bestehende Drittland-Rechnungen zu „Lieferung“. So bleiben bereits verschickte PDFs beim Neu-Erzeugen identisch.
- **Achtung:** Eine neu berechnete UStVA meldet alte EU-Umsätze dadurch in **KZ 21 statt KZ 41**. Wer schon UStVAs mit Zahlen aus Zettel abgegeben hat, sollte betroffene Zeiträume vergleichen und echte Warenlieferungen auf „Lieferung“ umstellen.

## [0.21.0]

### Changed
- **Neues Design: Bürofreund.** Die App nutzt jetzt das Design Kit aus `branding/buerofreund/`: warme Palette (Creme, Rosine, Koralle, Rosé) in Hell und Dunkel, Nunito für Überschriften und Nunito Sans für Text und Zahlen (Tabellenziffern statt Monospace), 12 px Ecken an Bedienelementen und 20 px an Karten.
- **Eigene Icons.** Alle App-Icons kommen aus `$lib/brand-icons` statt aus Lucide.
- **Logo und Maskottchen** in Titelleiste und Sidebar; neue App- und Installer-Icons in allen Größen.
- **Leere Listen** zeigen Illustrationen aus dem Kit, bei aktiver Suche die „Keine Treffer"-Grafik.
- **Globale Suche** (Strg+K) sitzt jetzt oben in der Sidebar statt in der Titelleiste.
- Warn- und Erfolgsfarben laufen durchgehend über die Theme-Tokens; Umsatz-Charts in Koralle.

### Removed
- **Akzentfarbe** in Einstellungen → Darstellung, inklusive Übernahme der Windows-Akzentfarbe. Das Design gibt die Farben jetzt fest vor.

## [0.20.0]

### Changed
- **Dependencies auf aktuellen Stand.** Frontend: Vite 8, Vitest 5, TypeScript 6, bits-ui 2, tailwind-merge 3 (versteht jetzt Tailwind-v4-Klassen korrekt), tailwind-variants 3, Drizzle 0.45, Tauri 2.12. Sidecar: WeasyPrint 70, factur-x 7.1, pypdf 6, mt-940 5, PyInstaller 6.22. Rust: rand 0.10, ureq 3, zip 8, dirs 7, winreg 0.56, rusqlite 0.32 (zieht sqlx von 0.8.0 auf 0.8.6 und damit eine neuere gebündelte SQLite).
- **Node ≥ 22.12** für die Entwicklung (Vitest 5). CI läuft auf Node 24, GitHub Actions auf aktuellen Majors.
- **Schematron-Check von factur-x explizit aus.** factur-x prüft seit 6.0 per HTTP gegen einen Saxon-Server; Zettel validiert weiterhin offline über den gebündelten KoSIT-Validator.

### Migration
- **Keine DB-Migration** — Schema bleibt auf `user_version = 26`.

## [0.19.1]

> **Hotfix.** Windows-Updates ersetzten den Sidecar (PDF-Generator), die JRE und den KoSIT-Validator nicht zuverlässig — installierte Builds konnten monatelang auf veralteten, gebündelten Ressourcen hängen bleiben, während `zettel.exe` selbst korrekt aktualisiert wurde.

### Fixed
- **NSIS-Update überschrieb `sidecar/`, `jre/`, `kosit-validator/` nicht zuverlässig.** Diese Ressourcen-Ordner enthalten unversionierte Dateien (PyInstaller-Exe + DLLs, rohe JRE-/Validator-Assets ohne Windows-Versionsinfo) — NSIS' Standard-`SetOverwrite`-Heuristik überspringt solche Dateien beim Update teils komplett (bekannter Tauri-Bug, siehe tauri-apps/tauri#15134). Ergebnis: Nutzer erhielten stillschweigend Rechnungs-PDFs mit fehlendem Leistungszeitraum, fehlenden Positions-Langbeschreibungen und fehlendem EPC-QR-Code, weil ihr Sidecar de facto auf dem Stand der Erstinstallation eingefroren war — teils Monate alt, unabhängig von der angezeigten App-Version. Fix: Neuer NSIS-Preinstall-Hook (`src-tauri/installer-hooks.nsh`) killt einen eventuell noch laufenden `zettel-sidecar.exe`-Prozess und löscht `sidecar/`, `jre/`, `kosit-validator/` vollständig, bevor der Installer die frischen Versionen kopiert — garantiert byte-identischen Zustand bei jedem Install/Update statt NSIS' Heuristik zu vertrauen.

### Migration
- **Keine DB-Migration** — Schema bleibt auf `user_version = 26`.
- **Bereits installierte Versionen:** Dieses Update repariert sich beim nächsten Auto-Update selbst (der neue Hook läuft dann erstmals). Wer sofort sichergehen will, dass PDFs korrekt sind: App neu installieren (Deinstallieren + `Zettel_0.19.1_x64-setup.exe` frisch ausführen) statt auf den Auto-Updater zu warten.

## [0.19.0]

### Added
- **Zettel CLI (`cli/zettel.py`).** Headless-Steuerung der Zettel-Datenbank für Automatisierung — Rechnungen anlegen, bereitstellen, als bezahlt markieren, PDFs generieren, Kennzahlen abrufen. Nur Python-stdlib, nutzt denselben Sidecar (JSON-RPC) wie die App und folgt derselben DB-Auswahl (Sandbox > aktiver Tenant > Standard). Repliziert die App-Geschäftslogik exakt: DRAFT-Placeholder, lazy Rechnungsnummern, Per-Line-Rundung (Cent-Integer), Payment-Protokoll, PDF-Versionierung vor Überschreiben. Details: `cli/README.md`.

### Migration
- **Keine DB-Migration** — Schema bleibt auf `user_version = 26`.

## [0.18.4]

### Changed
- **Tenant-Switcher ohne Avatar-Icon.** Das führende Initialen-Icon vor den Tenants ist entfernt — im Sidebar-Trigger, in den Dropdown-Einträgen und im Verwalten-Dialog.

### Migration
- **Keine DB-Migration** — Schema bleibt auf `user_version = 26`.

## [0.18.3]

> **Hotfix.** Die E-Rechnungs-Validierung schlug in installierten Builds auf Windows immer fehl — der gebündelte Validator wird jetzt korrekt aufgerufen.

### Fixed
- **KoSIT-Validierung scheiterte mit „Kein Report gefunden … unerwarteter Fehler beim Öffnen der Datei".** Tauris `resource_dir()` liefert auf Windows einen *verbatim* Pfad (`\\?\C:\…`). Die JVM kann ein JAR aber nicht öffnen, wenn es als `\\?\`-präfigiertes `-jar`-Argument übergeben wird → jede Validierung brach ab, der Status blieb „Validator offline". JRE und Validator **waren** also korrekt mitinstalliert; nur der Aufruf war kaputt. Fix: Resource-Pfade (Validator-JAR, Szenarien, Repository, JRE) werden vor der Übergabe an `java` vom `\\?\`-Präfix befreit (`simplify()` in `validator.rs`).
- **Selbstheilung alter Stati.** Rechnungen, die unter einer älteren Version mit Status `unavailable` validiert wurden, zeigten dauerhaft „Validator offline". Beim Öffnen einer solchen Rechnung mit vorhandener PDF wird nun einmalig still neu validiert und der Status (`gültig`/`ungültig`) aktualisiert.

### Migration
- **Keine DB-Migration** — Schema bleibt auf `user_version = 26`.

## [0.18.2]

> **Fix zu v0.18.1.** Lange Datenbank-Pfade sprengen nicht mehr das Layout, der Tenant-Switcher unten in der Sidebar ist aufgeräumt.

### Fixed
- **Pfad-Overflow im Tenant-Switcher und Verwalten-Dialog.** Lange DB-Pfade verbreiterten die UI, weil der `Menu.Trigger`-Wrapper content-breit ist und `truncate` so ins Leere lief. `DropdownMenu` erhält ein optionales `triggerClass`; der Switcher-Trigger ist nun `w-full`, das Label wird abgeschnitten und der **vollständige Pfad erscheint nur noch im Hover-Tooltip**. Im Dialog werden Pfade ebenfalls abgeschnitten (Hover zeigt den vollen Pfad), `min-w-0` am Container verhindert das Aufblähen.

### Changed
- **Tenant-Switcher aufgeräumt.** Der Theme-Umschalter ist aus dem Switcher entfernt (Darstellung wird in den Einstellungen geändert). Der Divider über dem Switcher ist weg; der Trigger ist jetzt ein über fast die volle Breite gestreckter Button mit `border` + abgerundeten Ecken.

### Migration
- **Keine DB-Migration** — Schema bleibt auf `user_version = 26`.

## [0.18.1]

> **Politur zu v0.18.0.** Tenants lassen sich jetzt in einen Cloud-Ordner verschieben, neue DB-Dateien werden nach Firmenname benannt, die PDF-Versionen-Leiste ist kompakter, und die Sidebar unten links zeigt nur noch den Tenant-Switcher.

### Added
- **Tenant „Verschieben…".** Im Verwalten-Dialog kann die **aktive** Datenbank an einen neuen Ort verschoben werden (z. B. OneDrive für Geräte-Unabhängigkeit). Technisch ein `VACUUM INTO` auf die offene DB (konsistente Kopie, WAL-sicher) → Config zeigt auf den neuen Pfad → Relaunch. Die bisherige lokale Datei bleibt als Sicherung erhalten. Neuer Command `relocate_active_tenant`.

### Changed
- **DB-Dateiname aus Firmenname/Bezeichnung.** Beim Anlegen oder Verschieben eines Tenants wird der Dateiname aus der Bezeichnung bzw. dem Firmennamen vorgeschlagen (slugify, z. B. `firma-a.db`) statt generisch `zettel.db`.
- **PDF-Versionen-Leiste kompakter.** Statt einer `Card` (mit `py-6`) jetzt ein schlanker Border-Container mit niedrigen Zeilen; bei nur einer Version entfällt die Kopfzeile. Spürbar flacher in der Rechnungs-Detailansicht.
- **Sidebar unten links aufgeräumt.** Versions-Anzeige und Theme-Umschalter sind aus der Bottom-Bar verschwunden und in den Tenant-Switcher-Dropdown gewandert (Darstellung + Version als Footer). Unten steht jetzt nur noch der Switcher.

### Migration
- **Keine DB-Migration** — Schema bleibt auf `user_version = 26`.

## [0.18.0]

> **Feature-Release.** Positionen lassen sich im Editor frei umsortieren, generierte Rechnungs-PDFs werden versioniert (nichts wird mehr überschrieben), und mehrere getrennte Datenbanken („Tenants") sind über einen Org-Switcher unten in der Sidebar wählbar — inklusive Geräte-Unabhängigkeit über Cloud-Ordner wie OneDrive.

### Added
- **Positions-Reihenfolge umsortierbar (Rechnungen + Angebote).** Jede Positions-Zeile hat jetzt ein Drag-Handle (Greifen + Ziehen, mit Flip-Animation) sowie Hoch/Runter-Pfeile als tastatur-/klickfreundliche Alternative. Die `position`-Spalte wird beim Speichern weiterhin aus der Array-Reihenfolge vergeben — keine Schema-Änderung nötig. Bei akzeptierten (read-only) Angeboten sind die Controls deaktiviert.
- **PDF-Versionierung für Rechnungen.** Beim Neu-Erzeugen einer Rechnungs-PDF wird die bisherige Datei nicht mehr überschrieben, sondern nach `Rechnungen/Versionen/<Nummer>__<Zeitstempel>.pdf` archiviert; `<Nummer>.pdf` bleibt stets die aktuelle Version. Die Rechnungs-Detailansicht zeigt einen „PDF-Versionen"-Block mit allen Versionen (Datum/Uhrzeit, Öffnen, im Ordner zeigen) — ein Audit-Trail besonders für Rechnungen, die in mehreren Schritten bezahlt und dabei mehrfach erzeugt werden. Neue Tauri-Commands `archive_pdf_version` / `list_pdf_versions` in `fs_export.rs`.
- **Mehrere Datenbanken / Tenants mit Org-Switcher.** Unten links in der Sidebar gibt es einen Avatar-/Org-Switcher (shadcn-Stil): zwischen benannten Tenants wechseln (jeder mit eigener DB-Datei) und neue anlegen. Wechsel schreibt die Auswahl in `tenants.json` und startet die App neu (wie der Sandbox-Toggle). DB-Datei in einem Cloud-Ordner (OneDrive o. ä.) ablegen = geräteübergreifend nutzbar (Caveat: nicht gleichzeitig auf zwei Geräten öffnen). Neues Rust-Modul `tenants.rs`; der aktive Custom-DB-Pfad wird beim Start als Migrations-URL registriert (exakter String-Match mit `client.ts`-`Database.load`). Sandbox hat weiterhin Vorrang.

### Migration
- **Keine DB-Migration** — Schema bleibt auf `user_version = 26`. Alle drei Features kommen ohne Schema-Änderung aus (Positions-Reihenfolge nutzt die bestehende Spalte, PDF-Versionen leben im Dateisystem, Tenant-Auswahl in einer JSON-Config).

## [0.17.0]

> **Polish-Release.** Detail-Schliff an der UX der drei Editor-Screens — der unschöne Inline-Period-Picker auf Positions-Ebene ist gegen einen kompakten Popover mit Tab-Switcher (Einzeltag/Zeitraum) ausgetauscht. Dazu eine größere Test-Investition (Vitest +47, Pytest +19, Pytest-Stdin-Bug behoben) und die DB-Math-Module dedupliziert.

### Changed
- **Positions-Zeitraum (BG-26, BT-134/135) bekommt eine eigene Popover-Komponente.** Vorher war die Periode in der schmalen Beschreibungs-Spalte als aufgeklappter Bereich mit zwei nebeneinander stehenden Text-Toggles (Mode-Wechsel + Entfernen) implementiert — visuell beengt, das Umschalten zwischen Einzeltag und Zeitraum war ein zweiter Klick nach dem Öffnen. Neu: ein kompakter Chip-Button in der Description-Cell. Klick öffnet ein Popover (300 px breit) mit einem segmented Tab-Switcher „Einzeltag · Zeitraum" oben, dem passenden DatePicker(s) darunter (Range-Modus mit Min-Date-Constraint auf das Start-Datum), und einem Footer mit „Entfernen" / „Fertig". Befüllt zeigt der Trigger den Wert als Chip mit Akzent-Border an („15.05.2026" oder „15.05.2026 – 22.05.2026"). InvoiceEdit, OfferEdit und RecurringEdit teilen sich die neue Komponente; das Detail-Beschreibungs-Toggle steht als zweiter Chip daneben.
- **Math-Module dedupliziert.** `computeLineTotal` / `computeTotals` lebten dreimal nahezu identisch in `src/lib/db/{invoices,offers,expenses}.ts`. Neu in `src/lib/utils/totals.ts` als pure Funktion mit einheitlichem `TotalsItem`-Interface; die drei DB-Module re-exportieren sie. Tests in `totals.test.ts` (12 Cases) decken jetzt die Produktions-Math direkt ab. Expenses passt sich semantisch an, indem es `isKleinunternehmer: false` an die generische Variante übergibt — die Rechen-Logik ist identisch.

### Fixed
- **PeriodSwitcher: 6 svelte-check-Warnings** zu `state_referenced_locally`. Das Anfangs-Snapshot der Period-Props (Year/Quarter/Month/Custom-From/To) wird jetzt via `untrack()` aus `svelte` gelesen — Intent ist „Initial-Wert übernehmen, dann lokal weiter editieren", was die Warnings korrekt adressiert (statt sie nur zu verstecken).
- **NotFound-Screen poliert.** Raw `text-neutral-500` ersetzt durch das semantische `text-muted-foreground`-Token, Lucide-Icon und animierter Back-Link konsistent mit der „Unified hover"-Konvention aus v0.13.
- **Pytest-Suite auf Windows: 15 zuvor stille Failures behoben.** Drei Test-Module (`test_validator_golden.py`, `test_end_to_end.py`, `test_missing_fields.py`) riefen `subprocess.run(["java", "-jar", validator.jar, …])` ohne explizite Stdin-Umleitung auf. Auf Windows erbt der Subprozess das Console-Handle, KoSIT prüft via `FileInputStream.available()` ob seine stdin gepiped ist — und crasht beim Character-Device. Symptom: kein Report wird geschrieben, der Test-Assert „report file exists" failt. Same root cause wie der App-seitige v0.16.1-Hotfix (`validator.rs`). Fix: alle drei Module füttern jetzt eine leere reguläre Datei als stdin — disk-type-Handle, `available()` liefert sauber 0.

### Tests
- **Vitest:** +47 Cases (134 total, vorher 87). Neue Suites für `lib/utils/currency.ts` (24), `lib/utils/date.ts` (11), `lib/utils/totals.ts` (12). Roundtrip-Edge-Cases für Multi-Currency-Konvertierung, DST-Boundary für Datums-Arithmetik, Storno-Vorzeichen-Propagation durch `computeTotals`.
- **Pytest-Sidecar:** +19 Cases (71 total, vorher 52 effektiv). Neue `test_i18n.py` (14) mit Key-Parität DE/EN, Placeholder-Drift-Check, Fallback-Verhalten. Neue `test_line_period.py` (5) für BillingSpecifiedPeriod-Emission im ZUGFeRD-XML (single-day, range, missing, partial).

### Migration
- **Keine DB-Migration** — Schema bleibt auf `user_version = 26`. v0.17 ist reine UI-/Code-Polish.

### Notes
- **`pdf-language`-String im Footer** (Seite N von M) bleibt sprach-fest auf Deutsch in v0.17 — der CSS-Counter-Workaround (`@page` + `string-set`) ist in v0.18 vorgesehen.

## [0.16.1]

### Fixed
- **KoSIT-Validator: `IOException: Unzulässige Funktion` auf Windows.** Der KoSIT-Validator prüft via `FileInputStream.available()`, ob seine stdin gepiped ist (`Validator.isPiped()`). Auf Windows wirft `available()` für character devices (geerbtes Console-Handle, auch `NUL` via `Stdio::null()`) eine `IOException` — KoSIT fängt das nicht und bricht ab, bevor überhaupt ein Report geschrieben wird. Folge: jede Validierung im Dev-Modus und auch in der installierten App lieferte „Kein Report gefunden. stderr: java.io.IOException: Unzulässige Funktion". Fix in `src-tauri/src/validator.rs`: stdin wird jetzt aus einer leeren regulären Datei gefüttert (disk-type-Handle, `available()` liefert sauber 0, `isPiped()` wird false). Datei wird pro Validierungs-Aufruf im Temp-Verzeichnis angelegt und sofort wieder aufgeräumt.

## [0.16.0]

> **Internationalisierung + Detail-Schliff.** Englische PDF-Variante, mehrsprachige Katalog-Beschreibungen, kuratierte Ausgaben-Kategorien mit SKR03/SKR04-Konten-Mapping, und Bulk-Aktionen jetzt auch für Angebote und Eingangsrechnungen.

### Added
- **Englische PDF-Variante** (Migration `0024_v0.16_pdf_language.sql`). Pro Rechnung und Angebot wählbar zwischen Deutsch und Englisch, Default in Settings → Dokumente. Die Übersetzung deckt alle Labels (Tabellenköpfe, Meta-Box, Totals, Rechtshinweise, Footer-Spalten) ab — das eingebettete ZUGFeRD-XML bleibt bewusst sprach-neutral. Neue Sidecar-Module `invoice/i18n.py` mit Translation-Dict für DE und EN, Templates nutzen jetzt `{{ t('key', lang) }}` durchgängig.
- **Mehrsprachige Katalog-Beschreibungen** sind jetzt im Picker aktiv. Wenn ein Katalog-Eintrag eine `description_en` hat und die Rechnung auf Englisch gestellt ist, wird die englische Beschreibung in den Item-Block eingefügt — sonst Fallback auf Deutsch. Schema (`catalog_items.description_en`) existierte bereits seit v0.14; jetzt wird sie auch genutzt.
- **Kuratierte Ausgaben-Kategorien** (Migration `0025_v0.16_expense_categories.sql`). Neue Tabelle `expense_categories` mit 10 seed-Einträgen (Software/SaaS, Hardware, Telefon, Reisekosten, Fortbildung, Bürobedarf, Honorare, Werbung, Bankgebühren, Sonstige), jeweils mit SKR03- **und** SKR04-Konto-Mapping. ExpenseEdit-Item-Block bekommt einen Kategorie-Select; bei Auswahl wird das `datev_account`-Feld automatisch mit dem SKR03-Default vorbelegt. Beim DATEV-Export wird das Konto über die `categoryId` zur Laufzeit gegen das jeweils aktive SKR-Profil aufgelöst — ein Eintrag mit `categoryId` wechselt also je nach Export-Auswahl korrekt zwischen SKR03 und SKR04. Legacy-Freitext-Kategorie bleibt als Fallback erhalten und ist editierbar wenn keine kuratierte Kategorie gewählt ist.
- **Bulk-Aktionen in OffersList.** Checkbox-Spalte + Select-All. Bar zeigt kontextsensitiv: „Versenden" (alle Drafts), „Ablehnen" (alle Drafts/Sent), „Löschen" (alle Drafts/Rejected/Expired). Angenommene Angebote bleiben vor Bulk-Delete geschützt.
- **Bulk-Aktionen in ExpensesList.** Selbes Muster: „Als bezahlt" (alle Open) und „Löschen" (alle Drafts/Cancelled). Offene und bezahlte Belege werden vor Bulk-Delete geschützt.

### Changed
- **`Settings.defaultPdfLanguage`** als neue Spalte mit `'de'`-Default. InvoiceEdit und OfferEdit füllen den Sprach-Selector aus dieser Vorgabe vor.
- **DATEV-Export** löst `categoryId` zur Export-Zeit gegen das gewählte SKR-Profil auf. Explizit gesetzte `datev_account`-Overrides auf Item-Ebene gewinnen weiterhin gegen die Kategorie-Auflösung — User-Intent ist King.

### Migration
- `0024_v0.16_pdf_language.sql` — `user_version = 25`. `pdf_language`-Spalten in `invoices`, `offers`, `settings`.
- `0025_v0.16_expense_categories.sql` — `user_version = 26`. `expense_categories`-Tabelle mit 10 builtin-Einträgen + `expense_items.category_id`.
- `CURRENT_SCHEMA` in `backup.rs` auf **26**, `CURRENT_DB_SCHEMA_VERSION` in `Advanced.svelte` / `Data.svelte` und in `lib/utils/auto-backup.ts` synchron.

### Notes
- **Page-Counter im PDF-Footer** (`Seite N von M`) ist über CSS-Counter realisiert und bleibt in v0.16 sprach-fest auf Deutsch. Für englische Rechnungen also ein kleiner sichtbarer DE-String am Seitenrand. Korrektur erfordert WeasyPrint-Magic mit `string-set`/`@page`-Pseudo-Selektoren — kommt bei Bedarf in einer späteren Version.
- **Custom Ausgaben-Kategorien** (über die 10 builtin-Einträge hinaus) sind heute nur direkt in der DB anlegbar — eine Settings-Verwaltungs-UI folgt in v0.17. Die DB-Schicht (`createCategory`/`updateCategory`/`setCategoryArchived`) ist bereits vorhanden.
- **Legacy-Freitext-Kategorien** in bestehenden Eingangsrechnungen bleiben unangetastet — `expense_items.category` (freier Text) wird weiterhin als Fallback gerendert. Beim Re-Save ohne Kategorie-Pick bleibt der Freitext erhalten.

## [0.15.0]

> **Zahlungs-Workflow.** Vier zusammenhängende Schritte schließen die Lücke zwischen „Rechnung versendet" und „Geld auf dem Konto": **Teilzahlungen** mit eigener Tabelle, **Bank-Import** für CAMT.053/MT940 mit Auto-Match auf Rechnungsnummer, **Bulk-Aktionen** in der Rechnungsliste und **rotierendes Auto-Backup** beim App-Start.

### Added
- **Teilzahlungen** (Migration `0022_v0.15_partial_payments.sql`). Neue Tabelle `invoice_payments` (id, invoice_id, paid_at, amount_cent, eur_amount_cent, source, notes) und `invoices.amount_paid_cent` als Cache. Neuer Status `partial` zwischen `sent` und `paid` — die Rechnung wird beim Erfassen einer Zahlung automatisch auf `partial` (Saldo < Total) oder `paid` (Saldo = Total) gesetzt. InvoiceDetail bekommt eine Zahlungs-Card mit Saldo-Übersicht (Total / Bezahlt / Offen) und chronologischer Liste aller erfassten Eingänge. Im PDF wird BT-113 `TotalPrepaidAmount` + `DuePayableAmount` strukturiert ausgewiesen, im Totals-Block stehen „Bereits gezahlt" und „Noch offen". KPIs / Dashboard / UStVA / Mahn-Liste / Cash-Flow zählen `partial` korrekt mit; offene Saldi werden überall als `total − amount_paid_cent` berechnet.
- **Bank-Import** (`/bank-import`). Drag&Drop für CAMT.053-XML oder MT940-Text aus dem Online-Banking. Format-Auto-Detection. Sidecar-Parser für beide Formate (neue Dep `mt-940==4.30.0`), neuer Tauri-Command `parse_bank_statement`. Match-Heuristik in drei Pässen: (1) Rechnungsnummer im Verwendungszweck (high confidence), (2) Betrag matcht offenen Saldo ±1 Cent (medium), (3) Kunde-Substring im Zahler-Namen (low). User bestätigt jede Zuordnung einzeln, dann werden ausgewählte Bookings als `invoice_payments` mit `source='camt053'` oder `'mt940'` erfasst. Keine Online-Banking-Anbindung — reine Datei-Verarbeitung lokal.
- **Bulk-Aktionen in InvoicesList.** Checkbox-Spalte + „Alle auswählen". Sticky-Bottom-Bar zeigt kontextsensitiv: „Versenden" (nur wenn alle Drafts), „Als bezahlt" (nur wenn alle sent/partial), „Löschen" (nur wenn alle Drafts oder Stornos). Schützt versendete Rechnungen vor versehentlichem Bulk-Delete.
- **Auto-Backup** (Migration `0023_v0.15_auto_backup.sql`). Rotierender Wochen-Snapshot in `~/Dokumente/Zettel/Backups/auto-<wochentag>.zip`. Settings → Daten neue Card mit Intervall-Selector (täglich / 3-Tage / 7-Tage / 14-Tage / 30-Tage / Aus). Läuft silent beim App-Start in `Layout.svelte`; nur wenn das letzte Auto-Backup länger als `interval` her ist. Sandbox-Modus überspringt komplett. Letzter Lauf sichtbar in der Settings-Card.

### Changed
- **`InvoiceStatus`-Enum** erweitert um `'partial'`. Anzeigen in `InvoicesList` (neuer Filter-Wert + warning-Badge) und `InvoiceDetail` (Badge mit Label „Teilbezahlt") konsistent aktualisiert. KPI-Queries in `loadKpis`, `oldestOverdue`, `cashFlowForecast30d`, `dashboardStats`, `monthlyRevenueInPeriod`, `topCustomersInPeriod` zählen `'partial'` als offen-und-versendet (Soll-Versteuerung).
- **`markPaid()`** legt jetzt einen Payment-Eintrag mit `source='auto'` für den Restbetrag an, statt nur den Status zu setzen — die Zahlungsliste bleibt konsistent, egal ob man Teilzahlungen einzeln erfasst oder direkt voll abschließt.

### Migration
- `0022_v0.15_partial_payments.sql` — `user_version = 23`. `invoice_payments`-Tabelle + Index + `invoices.amount_paid_cent`-Spalte.
- `0023_v0.15_auto_backup.sql` — `user_version = 24`. `auto_backup_interval_days` (Default 0=aus) + `last_auto_backup_at` in `settings`.
- `CURRENT_SCHEMA` in `backup.rs` auf **24**, `CURRENT_DB_SCHEMA_VERSION` in `Advanced.svelte` / `Data.svelte` synchron.

### Notes
- **Multi-Currency-Teilzahlungen** speichern den Betrag in Rechnungswährung. `eur_amount_cent` ist nullable und für FX-Buchhaltung gedacht — wird in v0.15 noch nicht automatisch berechnet (Kurs vom Zahltag fehlt sonst). DATEV-Export greift weiter auf den eingefrorenen `eur_total_cent` auf Rechnungs-Ebene zu — keine Änderung an der Buchungslogik des Steuerberaters.
- **CAMT.053-Namespaces variieren** (`.001.02` / `.04` / `.08`). Parser strippt Namespaces defensiv statt einzelne XSDs zu pflegen.
- **MT940-Parser** nutzt die `mt-940`-Library — Bank-spezifische `:86:`-Varianten werden weitgehend abgedeckt, in Sonderfällen kann `transaction_details` als Fallback dienen.
- **Auto-Backup** verschlüsselt nicht — wer das will, nimmt weiter das manuelle Backup mit Passwort. Auto-Backup ist als Krücken-zur-Cloud-Synchronisation gedacht (man legt `~/Dokumente/Zettel/Backups/` z. B. in OneDrive).
- **Bulk-Aktionen heute nur in InvoicesList.** OffersList und ExpensesList kommen in v0.16.

## [0.14.1]

### Fixed
- **`segno`-Sidecar-Dep fehlte in `requirements.txt`.** v0.14.0 hat den EPC-QR-Code-Generator (`sidecar/invoice/qr.py`) eingeführt, der `segno` per Lazy-Import lädt — die Dependency war lokal im venv installiert, aber durch ein verlorenes Edit nicht in `sidecar/requirements.txt` gelandet. Folge: CI-Tests rot, und der Production-PyInstaller-Bundle hatte segno nicht, sodass beim End-Anwender jede PDF-Generierung auf EUR-Rechnungen mit IBAN mit `ModuleNotFoundError: No module named 'segno'` abbrach. Reine `requirements.txt`-Korrektur, keine Code-Änderung. Bestehende v0.14.0-Installer **funktionieren nicht** — bitte auf v0.14.1 updaten.

## [0.14.0]

> **Daily-Driver-UX.** Sieben fokussierte Verbesserungen, die im Tagesgeschäft Reibung rausnehmen: ein wiederverwendbarer **Artikel-Katalog** spart das ständige Neutippen, **EPC-QR-Codes** auf jeder EUR-Rechnung ersetzen das Überweisungs-Abtippen, **Skonto** wird strukturiert ins ZUGFeRD-XML geschrieben, der **Liquiditäts-Forecast** auf dem Dashboard zeigt die nächsten 30 Tage, alle Listen sind **sortierbar**, und ein **Onboarding-Wizard** holt frische Installationen sauber ab.

### Added
- **Artikel-/Leistungs-Katalog** (`/catalog`). Wiederverwendbare Positionen mit Name, Beschreibung (DE + optional EN für v0.16), Standardpreis, USt-Satz, Einheit, optionalem DATEV-Konto und Tags. Picker (`Aus Katalog…`-Button) in InvoiceEdit, OfferEdit, RecurringEdit und ExpenseEdit fügt eine vorbefüllte Position mit einem Klick ein. Volltext-Suche, Archivierungs-Modus. Migration `0020_v0.14_catalog.sql`.
- **EPC-QR-Code** (Girocode, EPC069-12) im Rechnungs-PDF. Wird automatisch generiert, wenn Currency = EUR, IBAN hinterlegt, kein Storno, kein Reverse-Charge. Empfänger scannt mit der Banking-App, die Überweisung ist vorbefüllt (Empfänger, IBAN, Betrag, Verwendungszweck = Rechnungsnummer). Neue Sidecar-Dep `segno==1.6.1`. Renderpfad rein client-seitig — kein Cloud-Call.
- **Skonto** (Frühzahler-Rabatt). Pro Rechnung und Angebot konfigurierbar (Prozent + Tage). Settings → Dokumente trägt einen Default (Standard: 2 % / 7 Tage, off). Strukturierte Ausgabe als `ApplicableTradePaymentDiscountTerms` im ZUGFeRD-XML (EN-16931 BT-20 ff.) plus prominente Textzeile auf der PDF. Beim Konvertieren Angebot → Rechnung wird der Skonto übernommen. Migration `0021_v0.14_skonto.sql`.
- **Mahn-Eskalations-Strip in InvoiceDetail.** Übersicht aller bisher zur Rechnung erzeugten Mahnstufen (M1/M2/M3) mit Datum und Status, plus „Nächste Stufe"-Vorschlag wenn überfällig. Klick führt direkt in den Mahn-Editor.
- **Skonto-Anzeige in InvoiceDetail.** Wenn die Rechnung Skonto bietet: Card mit Frist, Betrag und Status („noch gültig" / „abgelaufen" / „bezahlt").
- **Liquiditäts-Vorschau im Dashboard.** Card unter den KPIs: Summe aller offenen `sent`-Rechnungen mit Fälligkeit in den nächsten 30 Tagen + überfällige Posten + Schätzung aus aktiven Wiederkehrenden. Hilft bei der Cashflow-Planung ohne Banking-Anbindung. Nur sichtbar wenn > 0.
- **Sortierbare Tabellen** in allen Listen (Rechnungen, Angebote, Eingangsrechnungen, Kunden, Lieferanten, Mahnungen, Wiederkehrende, Katalog). Klick auf Spaltenkopf zyklisch: asc → desc → off. Persistiert in localStorage je Liste.
- **Onboarding-Wizard** beim ersten Start. 4-Step-Modal: Firma → Steuer (Klein/Regular + IDs, BR-CO-26-Check) → Bank → Fertig. ESC-bar mit „Später erinnern". Sandbox-Modus löst keinen Wizard aus.

### Changed
- **EN-16931-Payment-Terms-Block** im ZUGFeRD-XML emittiert jetzt zusätzlich zu `Description` + `DueDateDateTime` einen `ApplicableTradePaymentDiscountTerms`-Block, wenn Skonto gesetzt ist.
- **PDF-Footer-Layout** für Zahlungsbedingungen umgebaut: zweispaltig (Text links, QR-Code rechts), Skonto-Zeile als visuell hervorgehobener Akzent.
- **Stammdaten-Sidebar** erweitert um „Katalog" als drittes Item neben Kunden und Lieferanten.

### Migration
- `0020_v0.14_catalog.sql` — `user_version = 21`. `catalog_items`-Tabelle mit DE/EN-Beschreibungs-Spalten (EN bleibt für v0.16 vorbereitet, aber das Schema steht heute).
- `0021_v0.14_skonto.sql` — `user_version = 22`. `default_skonto_*` (3 Spalten) in `settings`; `skonto_percent` + `skonto_days` in `invoices` und `offers`.
- `CURRENT_SCHEMA` in `backup.rs` auf **22**, `CURRENT_DB_SCHEMA_VERSION` in `Advanced.svelte` und `Data.svelte` synchron auf **22**.

### Notes
- **EPC-QR funktioniert nur für EUR-SEPA** (Spezifikation der EPC). Bei USD/GBP/CHF-Rechnungen wird der QR-Block einfach weggelassen — kein Hinweis nötig, weil reine Inland-Use-Cases den nicht erwarten.
- **Skonto-Frist** wird ab Issue-Date gerechnet, nicht ab Due-Date — entspricht der Verkehrssitte und der EN-16931-Interpretation („Bei Zahlung innerhalb von X Tagen ab Rechnungsausstellung").
- **Katalog-EN-Beschreibung** ist heute schon einpflegbar, wird aber erst in v0.16 (englische PDF-Variante) ausgewertet. Schema-Vorgriff vermeidet eine zweite Migration auf derselben Tabelle.
- Onboarding-Trigger ist `companyName === ''` — Sandbox bekommt den Wizard, wenn die Sandbox-DB neu angelegt wird (intentional, da gleiche Logik).

## [0.13.0]

> **Settings-Refactor + UI-Konsistenz.** Die Einstellungen leben jetzt in fünf klar getrennten Kategorien — Stamm­daten, Dokumente, Darstellung, Daten und Erweitert — statt einer 1.180-Zeilen-Endlos-Liste. Pfeil-Animationen und Lift-Hover sind durch die ganze App konsistent gemacht; Toast-Notifications gleiten endlich rein und raus statt zu poppen.

### Changed
- **Settings als Kategorie-Hub.** `/settings` zeigt jetzt fünf klickbare Kategorie-Cards (Unternehmen / Dokumente / Darstellung / Daten / Erweitert). Jede Kategorie ist eine eigene Route unter `/settings/<kategorie>` mit Breadcrumb-Back-Nav. Die alte Single-Page-Liste ist weg. Inhaltlich keine Settings verloren — nur neu sortiert. Darstellung bekommt zusätzlich einen expliziten Theme-Picker (light/dark/system), vorher nur im Sidebar-Dropdown.
- **Einheitliche Hover-/Pfeil-Animationen.** Back-Nav-Links auf zehn Detail-Routen (Customer/Vendor/Invoice/Offer/Recurring/Reminder/Expense Edit + Invoice/Offer Detail + TaxReport) bekommen einen Slide-Effekt: `ArrowLeft` wandert beim Hover sanft nach links. Dashboard Steuer-Rücklage-Card und Sandbox-Banner kriegen die volle Lift-Animation (`-translate-y-0.5 + shadow-md`) wie die Offer/Expense-Cards; literale „→"-Zeichen sind durch animierte `ArrowRight`-Icons ersetzt. ReminderEdit-Back-Button auf das Standard-`<a use:link>`-Muster vereinheitlicht.

### Fixed
- **Toast-Animation.** Der Toaster hatte gar keine Svelte-Transitions — Toasts erschienen und verschwanden ohne Animation. Mit `in:fly` (von unten reinwischen), `out:fly` (nach rechts rausschieben) und `animate:flip` (smooth Nachrutschen, wenn ein Toast aus der Mitte des Stacks dismissed wird) fühlt sich das jetzt richtig an.

### Added
- **Danger Zone in Settings.** Drei klar getrennte irreversible Aktionen: „Alle Geschäftsdaten löschen" (Settings bleiben), „Einzelne Tabellen leeren" (Multi-Select mit Cascade auf Children/Mahnungen), „Nummerierungs-Counter zurücksetzen". Bestätigung per Tippen von `LÖSCHEN`; vor jeder Aktion wird automatisch ein unverschlüsseltes Backup nach `~/Dokumente/Zettel/Backups/pre-wipe-<ts>.zip` geschrieben als Rettungsanker.
- **YTD-Modus in der Steuer-Rücklage.** Zwei klickbare Cards in `/reports/taxes` und nebeneinander im Dashboard-Widget: „Bisher ausgelöst (YTD)" zeigt die Steuerlast aus dem realen YTD-Gewinn (konservativ, ohne Hochrechnung), „Aufs Jahr hochgerechnet" extrapoliert linear. Beim Schalten wechselt die Aufschlüsselung darunter mit. Hilft besonders früh im Jahr und bei stark schwankenden Einnahmen, weil eine einzelne Rechnung im April nicht mehr zu absurden Jahresprognosen führt.

### Fixed
- **Storno-Bug im Dashboard.** Beim Bearbeiten/Speichern einer Stornorechnung wurde `eur_total_cent` positiv gespeichert, während `total` korrekt negativ war. Die KPI-Queries (`COALESCE(eur_total_cent, total)` und `eur_total_cent * subtotal / total`) nettoeten Stornos dadurch nicht aus — der Saldo wurde so um den doppelten Storno-Betrag zu hoch angezeigt. Fix: `eurTotalCent` bekommt jetzt in `createInvoice` / `updateInvoice` das gleiche Vorzeichen wie subtotal/total. Migration `0018_v0.11_fix_storno_eur_total.sql` flippt bestehende falsche Werte in der DB.
- **Storno-Aggregation in der Steuer-Rücklage.** Die separate Storno-Spalte in der YTD-Aggregation zog vom Gewinn ab, was — weil Stornos schon negativ gespeichert sind — den Storno-Betrag doppelt addierte statt abzuziehen. Gleicher Bug bei der USt-Schuld-YTD. Query auf simples `SUM(subtotal)` umgestellt, da das natürliche Vorzeichen der Stornos das richtige Ergebnis liefert.
- **Draft-Ausgaben im Dashboard-Saldo.** Die Expense-Aggregation hatte keinen Status-Filter und summierte auch Entwürfe mit, die noch nicht final sind. Auf `status IN ('open','paid')` gezogen — konsistent mit dem Tax-Aggregator und dem mentalen Modell „Drafts zählen erst nach Übernahme".

### Changed
- **„ggü. Vorjahr" entfernt.** Der prozentuale YoY-Vergleich unter den Dashboard-KPIs ist raus — der Periode-Selector macht das Vergleichsbedürfnis ohnehin uneindeutig, und die kleine ±%-Zeile war mehr Rauschen als Signal. `loadKpisWithYoY` / `KpisWithYoY` / `previousYearPeriod` als toter Code mit gelöscht.
- **Sonstige Einkünfte / Nebenberuf-Bug.** Wer hauptberuflich angestellt ist und nebenbei selbst rechnet, hat die selbst-Einnahmen ja oben drauf auf den Anstellungs-Lohn — also schon im höheren Grenzsteuersatz. Neue Settings-Spalte `other_income_annual_cent` (Brutto-Jahres-Lohn) füttert eine *marginale* ESt-Berechnung: `ESt(other + selbst) − ESt(other)`. Bei `other = 0` identisch zum Solo-Fall. Migration `0017_v0.11_other_income.sql`.

## [0.11.0] — 2026-05-18

> **Steuer-Rücklage.** Eine fokussierte Story — Zettel sagt dir jetzt im Dashboard, wieviel Geld du von deinem YTD-Gewinn für die Einkommensteuer am Jahresende zurücklegen solltest. § 32a EStG-Tarif für VZ 2024, 2025 und 2026 hartcodiert aus amtlicher BMF-Bekanntmachung, durchgetestet mit 38 Vitest-Cases gegen Eckpunkte aller Zonen.

### Added
- **Steuerprofil in Settings.** Neue Card mit Rechtsform (Freiberufler / Gewerbetreibender), Hebesatz für Gewerbe-Steuer (Default 400 % = Bundesdurchschnitt, nur bei Gewerbe sichtbar), Kirchensteuersatz (0 / 8 / 9 %), Familienstand (ledig / verheiratet-Splittingtarif) und 4× Quartals-Vorauszahlungen (Q1-Q4). Klar gelabelt als Vorhersage, keine Steuerberatung. (#64)
- **Tarif-Library** in `src/lib/tax/` — pure Functions, voll testbar:
  - `income.ts` — § 32a EStG mit 5-Zonen-Formel, Splittingtarif für `married`, Soli mit Milderungszone (§ 4 Abs. 2 SolzG), KiSt 0/8/9 %. Konstanten in `TARIF_2024` ausgelagert, Update-Pfad dokumentiert.
  - `trade.ts` — Gewerbesteuer (Freibetrag 24.500 €, Messzahl 3,5 %, Hebesatz), § 35 EStG Anrechnung auf ESt (3,8 × Messbetrag, gedeckelt). Freiberufler-Pfad: sofort 0.
  - 23 Vitest-Tests gegen amtliche BMF-Tarifrechner-Werte (Grundtarif + Splittingtarif × 6 Einkommensstufen, Soli-Freigrenze + Milderungszone + voller Satz, KiSt 8/9, GewSt-Freibetrag, ESt-Anrechnung bei niedrigem vs. hohem Hebesatz). (#65)
- **Tarif für VZ 2024, 2025 und 2026** als hartcodierte Konstanten aus der amtlichen BMF-Bekanntmachung (Steuerfortentwicklungsgesetz Dez 2024). `estimateIncomeTax(profit, status, churchRate, year)` wählt automatisch den Tarif für das angegebene Jahr; bei Zukunfts-Jahren wird der jeweils neueste hinterlegte Tarif genutzt (mit Code-Kommentar zum Update-Pfad pro Bekanntmachung). 38 Vitest-Cases verifizieren jede Zone (Grundfreibetrag → Reichensteuer), Splittingtarif, Soli-Milderungszone und KiSt 8/9 % pro Jahr — plus Cross-Year-Eigenschaftstest (Steuerlast sinkt 2024→2026 wegen Grundfreibetrag-Anhebung).
- **Dashboard-Card „Steuer-Rücklage".** Kompakt unter den KPI-Cards, vor Aging/Wiedervorlage. Headline-Betrag + ein-Zeilen-Aufschlüsselung (ESt+Soli+KiSt · GewSt · USt · Vorauszahlungen). Klick → Detail-Route. (#66)
- **Detail-Route `/reports/taxes`** (neue Komponente `TaxReport.svelte`):
  - Headline mit empfohlener Rücklage
  - Tarifjahr-Card mit Quellen-Hinweis (§ 32a EStG, BMF-Bekanntmachung)
  - Hochrechnungs-Card mit Was-wenn-Input („Restjahres-Gewinn (€)") für Szenarien
  - Aufschlüsselungs-Tabelle inkl. § 35 EStG-Anrechnung sichtbar
  - Drei Disclaimer-Absätze: keine Steuerberatung, USt-Approximation, kein ELSTER
- **Pauschal-Modus (optional).** Settings-Toggle „Pauschal-Modus zusätzlich anzeigen" + Prozent-Input (Default 30 %, Range 0-50 %). Wenn aktiv: Dashboard-Card zeigt den Pauschal-Wert (`% × Brutto-Umsatz YTD`) neben der Detail-Rücklage; Detail-Route hat eine zusätzliche „Detail vs. Pauschal"-Card mit Differenz-Sublabel („Detail höher — Pauschal unterschätzt" o. ä.). Lernhilfe für User, die ihren Daumen-Wert kalibrieren wollen. (#67)

### Migration
- `0014_v0.11_tax_profile.sql` — `user_version = 15`. Erweitert `settings` um `legal_form`, `trade_tax_rate`, `church_tax_rate`, `tax_filing_status`, `est_prepayment_q1..q4_cent`. Default `freelancer` / Hebesatz 400 % / keine KiSt / `single` / 0 € Vorauszahlungen — Bestandsuser sehen die Card direkt nutzbar ohne Konfigurations-Pflicht.
- `0015_v0.11_pauschal_mode.sql` — `user_version = 16`. `use_pauschal_tax_reserve` (Bool, Default off) + `pauschal_tax_percent` (Real, Default 30).
- `CURRENT_SCHEMA` in `backup.rs` auf 16, `CURRENT_DB_SCHEMA_VERSION` in `Settings.svelte` synchron.

### Notes
- **Kein BMF-Live-API-Call.** Wir hatten in einer Zwischen-Iteration einen Tauri-Command auf `bmf-steuerrechner.de/interface/<JAHR>Version1.xhtml` integriert — der Service verlangt aber einen **partnerregistrierten Zugriffscode**, den wir nicht haben (`<information>Der angegebene Zugriffscode existiert nicht!</information>`). Deshalb rausgenommen. Die Konstanten der amtlichen BMF-Bekanntmachung liefern dasselbe Ergebnis offline + deterministisch + testbar.
- **Tarif-Update jährlich.** Neue BMF-Bekanntmachung im Spätsommer/Herbst → `TARIF_YYYY`-Block in `src/lib/tax/income.ts` ergänzen, Tests dazu. `getTarifYear(year)` fällt für Jahre > letztem hinterlegtem Jahr auf den jüngsten Tarif zurück.
- **USt-Schuld YTD im Tax-Report ist eine Approximation** (Rechnungs-USt − Vorsteuer ohne RC). Für die echte UStVA bleibt `/reports/ustva` der maßgebliche Workflow.
- **Kein ELSTER, kein EÜR-Export, kein AfA, kein Bankabgleich, kein Krankenversicherungs-Rechner** — alles als Roadmap-Kandidaten dokumentiert, keiner davon in v0.11.

## [0.10.0] — 2026-05-18

> **Flexibilität & Datenpflege.** Sechs Module, die das Tagesgeschäft flexibler machen und den wachsenden Datenbestand handhabbar halten — kein Funktions-Sprung, sondern gezielte UX-Aufwertung. Plus ein neuer Sidecar-Pfad für PDF-Anhänge an Rechnungen und ein dev/bundle-Config-Split, der Cargo-Build-Probleme auf Windows behebt.

### Added
- **Flexibles Dashboard.** Zeitraum-Switcher in der Header-Leiste (`Jahr | Quartal | Monat | Benutzerdefiniert` mit DateRangePicker), KPI-Cards (Umsatz netto/brutto, Aufwand, Saldo, Offene Posten) filtern am Zeitraum mit YoY-Vergleich (Vorzeichen-korrekt: Aufwand-Steigerung rot, Umsatz-Steigerung grün). Zwei Charts: Umsatz/Monat (Bar) und Top-5-Kunden (Tabelle). Offene-Forderungen-Zeile zeigt Gesamtsumme + Anzahl + Tage seit Fälligkeit der ältesten offenen Rechnung. Neue Card „Wiedervorlage" zeigt Kunden + Rechnungen mit `follow_up_date <= today + 7d`, gruppiert nach heute/diese Woche/überfällig. Default-Zeitraum persistiert lokal. (#56)
- **Mehrwährungs-Support.** Currency-Dropdown (EUR, USD, GBP, CHF, AUD, CAD, JPY, NOK, SEK, DKK, PLN, CZK) in InvoiceEdit + OfferEdit, bei nicht-EUR erscheint ein Kurs-Feld („1 EUR = X CCY"). `eur_total_cent` wird beim Speichern via BigInt fixed-point-Division (8 Nachkommastellen Genauigkeit) eingefroren — DATEV-Export nimmt diesen Wert, sodass nachträgliche Kurs-Schwankungen Buchhaltungs-Daten nicht verfälschen. ZUGFeRD-XML `InvoiceCurrencyCode` parametrisiert. PDF-Templates zeigen Currency-Symbol (€/$/£/¥) bzw. ISO-Code als Suffix. **„EZB-Kurs"-Button** holt den aktuellen Tageskurs von ecb.europa.eu (ureq blocking call, ~8s Timeout), Wert ist anschließend frei editierbar. Aus-Scope: Pro-Position-Währung, Mischwährung, Live-Kurs-Updates auf Bestandsrechnungen. (#57)
- **Interne Notizen + Wiedervorlage.** Drei neue Daten-Stellen: `customers.follow_up_date`, `invoices.notes_internal` (klar abgegrenzt vom PDF-`notes`-Feld) und `invoices.follow_up_date`. Notizen-Section in CustomerEdit, „Notizen (intern) & Wiedervorlage"-Card im InvoiceDetail mit Inline-Edit (funktioniert auch auf bezahlten Rechnungen via tightly-scoped `updateInvoiceInternalMeta`). Filter „Nur mit Wiedervorlage" in CustomersList + InvoicesList. (#59)
- **Globale Suche (Cmd/Ctrl+K).** Neue Command-Palette in `src/lib/ui/CommandPalette.svelte`, getriggert per Shortcut oder Such-Icon in der Titlebar. LIKE-Suche über alle 6 Entity-Typen (Rechnungen, Kunden, Lieferanten, Ausgaben, Angebote, Mahnungen) inkl. Item-Beschreibungen via EXISTS-Subquery. 150ms Debounce, Tastatur-Navigation, gruppierte Ergebnisse, letzte 5 Treffer als Recents in localStorage. (#60)
- **EZB-Wechselkurs als Tauri-Command.** `fetch_ecb_exchange_rate(currency: String)` in `src-tauri/src/exchange.rs` — minimaler ureq-Aufruf gegen `eurofxref-daily.xml`, regex-frei via Substring-Match (Format stabil seit Jahren).

### Changed
- **Eindeutiger Draft-Handle.** Entwürfe zeigen `Entwurf #<4-hex>` statt nur `Entwurf` — bei mehreren parallelen Drafts unterscheidbar. Status-Badge wird für Drafts ausgeblendet (Spalte trägt die Info bereits, Doppel-Anzeige war redundant); Storno-Drafts behalten ihren Badge wegen der `destructive`-Variante.
- **Dashboard ist nicht mehr YTD-only.** Alle KPI-Cards und Charts respektieren den gewählten Zeitraum; YoY-Werte werden gegen denselben Zeitraum im Vorjahr berechnet.
- **DATEV-Buchungen für nicht-EUR-Rechnungen** verteilen den `eur_total_cent` proportional auf die VAT-Gruppen mit Cent-Residual auf der größten Gruppe, sodass die Buchungssumme exakt dem eingefrorenen EUR-Total entspricht.

### Removed
- **Bonitäts-Markierung / Dunkle Liste** (Spec war #58, kurz integriert, dann zurückgenommen). Für ein Tool dieser Skala — wenige Dutzend persönlich bekannte Kunden — ein Schufa-LARP-Feature ohne realen Nutzen. Spalten `customers.credit_status` / `credit_note` wurden vor Release wieder aus der Migration entfernt.
- **PDF-Anhänge an Rechnungen** (Spec war #61, kurz integriert, dann zurückgenommen). Pipeline WeasyPrint → pypdf-Merge → factur-x war nie gegen KoSIT validiert, und der reale Use Case (Stundennachweis dem Empfänger zusenden) ist über Mail-Attachment einfacher als über ZUGFeRD-PDF-Embed. Tabelle `invoice_attachments`, `attachments.rs`, `attachments.ts`, sha2-Dep, pypdf-Merge — alles raus.
- **Aging-Bucket-Chart** (0-30/31-60/61-90/>90 Tage). Enterprise-AR-Feature; bei realistisch <20 offenen Rechnungen pro Freelancer ist die Liste sortiert nach `due_date` aussagekräftiger als eine vier-Balken-Visualisierung. Ersetzt durch eine einzeilige Summary mit Tagen-Verzug der ältesten offenen Rechnung.

### Fixed
- **Cargo build failed mit `Zugriff verweigert (os error 5)` auf Windows.** `bundle.resources` (sidecar/dist, tools/jre, kosit-validator) emittierte `cargo:rerun-if-changed` für tausende Files; intermittente AV-/Reparse-Point-Effekte ließen tauri-build mid-scan abstürzen. **Resources in `tauri.bundle.conf.json` ausgelagert** und als Overlay nur beim `pnpm tauri build` (lokal + CI) reingeladen. Dev-Mode arbeitet ohne diese Resources, weil `sidecar.rs` im Debug-Build das Python-Script nimmt und die JRE nur on-demand beim Validieren gebraucht wird. Funktional unverändert für Release-Builds.
- **PDF-Rechnungen zeigten nur €** unabhängig von `invoice.currency`. `cents_to_eur`-Filter in `sidecar/invoice/templates.py` ist jetzt currency-aware, Symbole-Map (€/$/£/¥) mit ISO-Code-Fallback.
- **Credit-Status-Enum**: `'watch'` durch `'caution'` ersetzt (Issue-Spec-Aligned) — Migration nicht nötig, war reines TS-Property.

### Migration
- `0012_v0.10_flexibility.sql` — `user_version = 13`. ALTERs auf `customers` (`credit_status`, `credit_note`, `follow_up_date`), `invoices` (`currency`, `exchange_rate`, `eur_total_cent`, `notes_internal`, `follow_up_date`), `offers` (`currency`, `exchange_rate`). Tabelle `invoice_attachments`.
- `0013_v0.10_cleanup.sql` — `user_version = 14`. DROPpt die gecutteten Bonität-Spalten (`customers.credit_status`, `customers.credit_note`) und die `invoice_attachments`-Tabelle. Migration 0012 bleibt byte-stabil — Bestands-Installationen kriegen 0013 als Folge-Migration, frische Installationen laufen beide nacheinander durch.
- `CURRENT_SCHEMA` in `backup.rs` auf 14, `CURRENT_DB_SCHEMA_VERSION` in `Settings.svelte` synchron auf 14 (war seit v0.9 stale auf 12).

### Notes
- **Kein Accounts/Berechtigungen-Modul in v0.10** — wurde aus Scope entfernt; Profile/Mandanten als 1.0-Roadmap-Kandidat dokumentiert.
- **Kein SMTP-Versand** — bewusst nicht in Scope.

## [0.9.0] — 2026-05-18

> **Nacherfassung & Sandbox.** Drei zusammenhängende UX-Lücken im Buchhaltungs-Workflow geschlossen, dazu ein eigener DatePicker mit Quick-Navigation, neues App-Icon und Indigo als Default-Akzent.

### Added
- **Lazy Invoice Numbering.** Neue Rechnungs-Entwürfe ziehen erst beim „Festschreiben" (Versand oder PDF-Generierung) eine echte Nummer aus dem `RE-YYYY-NNNN`-Counter. Bis dahin tragen sie einen `DRAFT-<hex>`-Platzhalter und werden in Listen/Detail als „Entwurf" angezeigt. Test-Drafts oder verworfene Erfassungen hinterlassen damit keine Lücken mehr im fortlaufenden Nummernkreis — GoBD-relevant. PDF-Generierung issued einen Draft automatisch, damit kein Dokument mit Platzhalter-Nummer rausgeht. Gilt nur für Rechnungen; Angebote/Mahnungen/Ausgaben behalten Eager-Numbering. (#51, PR #50)
- **Backdating für Status-Übergänge.** `markSent(id, sentAt?)` und `markPaid(id, paidAt?)` akzeptieren ein optionales Unix-Timestamp (Default = jetzt). InvoiceDetail zeigt jetzt einen Date-Picker-Dialog statt direkt durchzuschalten — bei Nacherfassung kann das echte Versand-/Zahldatum eingetragen werden. Soft-Validation warnt bei Plausibilitäts-Verletzungen (Zahldatum vor Versand, Zukunftsdatum). Fixt latente Bugs in Dashboard YTD, Monats-Chart und DATEV-Datumsspalten bei nachträglich erfassten Rechnungen. (#51, PR #50)
- **Sandbox-Modus.** Settings-Toggle „Sandbox aktivieren" schaltet die App auf eine separate Test-Datenbank `zettel-sandbox.db` um (App-Restart via `plugin-process::relaunch`). Echte Buchhaltungs-DB bleibt unberührt. Status wird in einem Flag-File `sandbox.flag` im AppData-Dir gehalten (out-of-DB, da es bestimmt _welche_ DB geöffnet wird). Migrations werden für beide DB-URLs registriert. Klickbarer Badge in der Titlebar und Info-Card auf dem Dashboard machen den Modus jederzeit sichtbar; Klick führt zurück zu den Settings. (#52, PR #50)
- **DatePicker-Komponente** in `src/lib/ui/DatePicker.svelte` (bits-ui `DatePicker.Root` + `Calendar` mit shadcn-Styling). Segmentiertes Eingabefeld `TT.MM.JJJJ` mit Zahlentastatur + Pfeiltasten-Steppen, Kalender-Icon rechts öffnet Popover. Quick-Navigation: Klick auf Monatsname → 3×4 Monatsgrid, Klick auf Jahr → 4×3 Jahresgrid mit 12er-Pages. Locale `de-DE`, Woche startet Montag, aktuelles Datum mit Ring-Akzent. Ersetzt alle 14 nativen `<input type="date">` in InvoiceEdit/OfferEdit/ExpenseEdit/RecurringEdit/ReminderEdit/Export/InvoiceDetail. (#53, PR #50)
- **Neues App-Icon.** SVG-Source mit stilisiertem Beleg (Inhalts-Zeilen, gerissene Unterkante, grünes Check-Siegel) auf Indigo→Violett-Gradient-Squircle. Alle Plattform-Größen via `pnpm tauri icon` regeneriert (Windows ICO, macOS ICNS, Linux/Android/iOS PNGs). (#54, PR #50)

### Changed
- **Default-Akzentfarbe Indigo statt Slate-Fallback.** `src/lib/accent.svelte.ts` mappt frische Installs ohne gespeicherte Präferenz jetzt auf Indigo (matched die Icon-Palette). Bestehende User mit gespeicherter Auswahl behalten ihre Farbe; „System" bleibt eine eigenständige Option mit OS-Akzent-Lookup auf Windows.

### Notes
- **Kein Schema-Migration in v0.9.** Sandbox ist Flag-File-basiert, Lazy Numbering nutzt die existierende `number`-Spalte mit Platzhalter-Werten — der UNIQUE-Constraint ist erfüllt, ohne dass nullable gemacht werden müsste. Bestands-Drafts mit schon vergebenen `RE-…`-Nummern bleiben unangetastet.
- Neue Transitive-Dep `@internationalized/date` als direkter Dep nachgezogen (bits-ui hatte sie schon transitive).

## [0.8.0] — 2026-05-17

> **Compliance-Garantie.** Jeder ZUGFeRD-Output wird automatisch lokal gegen den offiziellen KoSIT-Validator geprüft, eine jlink-minimierte JRE wird mitgeliefert, und 80 Tests decken die kritischen Pfade ab.

### Added
- **Built-in KoSIT-Validator.** `src-tauri/src/validator.rs` spawnt `java -jar`, parsed das VARL-Report-XML zu strukturierten Findings. Drei Tauri-Commands: `validator_status`, `validate_einvoice_pdf`, `validate_einvoice_xml`. erechnungs-validator.de wird damit überflüssig — Validierung ist offline und sofort. (PR #49)
- **Soft-Gate in beiden Workflows.** Ausgehend: nach jeder PDF-Generierung wird automatisch validiert, Status persistiert in `invoices.last_validation_status` / `last_validated_at` / `last_validation_findings_count`. Eingehend: die ZUGFeRD-Drop-Zone im ExpenseEdit validiert die Lieferanten-XML direkt nach dem Extract. Neue Komponente `ValidationBadge.svelte` zeigt grün/rot/grau auf InvoiceDetail + ExpenseEdit.
- **JRE mitgeliefert** (`tools/build-jre.sh` baut per `jlink` eine ~56 MB Runtime: `java.base/xml/scripting/desktop/...`). CI zieht Temurin 17 vor `pnpm tauri build`. Endnutzer brauchen kein System-Java mehr.
- **Pflichtfeld-Enforcement im UI.** CustomerEdit + Settings markieren EN16931-Pflichtfelder mit Sternchen + HTML5 `required`, Land als ISO-2-Code geprüft. Settings erzwingt Steuernummer XOR USt-IdNr. (BR-CO-26).
- **Test Foundation** (`.github/workflows/test.yml` auf jedem PR): 29 Vitest (money, invoice-number, datev), 41 Pytest (golden ZUGFeRD-XML, semantic invariants, missing-fields exploration, end-to-end Sidecar, KoSIT-Cross-Validation), 10 Cargo (AES-GCM-Crypto, Validator-Report-Parser).

### Changed
- **InvoiceDetail-Action-Bar konsolidiert** von 8 auf max. 4 sichtbare Elemente. Split-Button-Pattern (`[ PDF erzeugen ]  [ Öffnen ▾ ]  [ Versenden ]  [ ⋯ ]`). Storno-Badge ins Status-Label gemerged (`Storno · Versendet`).
- PDF öffnet nicht mehr automatisch nach Erzeugen — Toast hat eine „Öffnen"-Action.
- `/validate` aus der Sidebar entfernt (Workflow ist jetzt automatisch); Route bleibt per Direkt-URL erreichbar.

### Fixed
- **Compliance BR-IC-12.** Reverse-Charge intra-EU emittiert jetzt BT-80 (Deliver-to-country) im korrekten Schema-Slot. Cross-Test verifiziert über den echten KoSIT-Validator.

### Migration
- `0011_validation_status.sql` — `user_version = 12`. Fügt drei Spalten (`last_validation_status`, `last_validated_at`, `last_validation_findings_count`) je auf `invoices` und `expenses` hinzu. Idempotent.

## [0.7.0] — 2026-05-17

> **UI-Polish.** Reine Oberflächen-Iteration: dezente Bewegung, Geist als App-Font, frei wählbare Akzentfarbe (inkl. Windows-System-Akzent), und der letzte native Form-Primitive ist weg.

### Added
- **Geist + Geist Mono** als App-Font (self-hosted via `@fontsource-variable/*`). Ersetzt Inter, das vorher nur als CSS-Name geführt und auf Windows-Systemen ohne Inter-Install still auf Segoe UI zurückfiel — jetzt konsistent über alle Plattformen. Tabular-Zahlen (Rechnungsnummern, Beträge, IBAN, Daten) ziehen automatisch über die existierenden `font-mono`-Klassen Geist Mono. PDF-Templates sind bewusst nicht angefasst.
- **Akzentfarbe konfigurierbar** in Settings → Darstellung. Sieben Presets (Schiefer/Indigo/Violett/Rosé/Smaragd/Bernstein/Himmel) mit jeweils light- und dark-tauglichen oklch-Werten, plus **„System"-Option**, die auf Windows die DWM-Akzentfarbe aus der Registry zieht (`HKCU\Software\Microsoft\Windows\DWM\AccentColor`). macOS/Linux fallen auf das Slate-Default zurück, bis Plattform-APIs ergänzt sind. Wechsel ist instant, ohne Save-Knopf; Persistenz via localStorage (analog zum Theme).
- **Dezente Animationen** durchgängig: 180-ms-Fade auf Routenwechsel, gestaffeltes Card-/Row-Entry auf Dashboard und allen Listen-Tabellen, animiertes Active-Indicator-Bar in der Sidebar, leichter Hover-Lift auf klickbaren Cards, `active:scale`-Feedback auf Buttons und Checkboxen. `prefers-reduced-motion` schaltet alles auf 0.01 ms.
- **Eigener `Checkbox`-Wrapper** in `src/lib/ui/` über Bits UI mit shadcn-Styling, Indeterminate-State und Active-Press-Feedback. Ersetzt 13 native `<input type="checkbox">` quer durch den Code — damit nutzt jedes Form-Element jetzt unsere UI-Schicht.

### Changed
- `--primary`, `--primary-foreground` und `--ring` werden jetzt zur Laufzeit überschrieben statt nur über `data-theme="dark"` gemappt. Erlaubt Live-Switch der Akzentfarbe ohne Reload.

### Notes
- Kein Schema-Migration, keine Backend-Änderung. Sidecar + PDF-Pipeline sind unangetastet — v0.7 ist garantiert byte-identische PDFs gegenüber v0.6.
- Windows-only neue Dependency: `winreg` als `cfg(windows)`-Target-Dep. Andere Plattformen ziehen das nicht.

## [0.6.0] — 2026-05-17

> **Mahnwesen + OCR-Light.** v0.6 schließt zwei der offensichtlichsten Lücken im Workflow: überfällige Rechnungen können jetzt sauber gemahnt werden, und Eingangsrechnungen ohne ZUGFeRD-XML werden per Text-Heuristik vorbefüllt statt komplett manuell.

### Added
- **Mahnungen als first-class Dokumente** (`/reminders`). Neue Tabelle `reminders` mit eigenem Nummernkreis `MA-YYYY-NNNN`, 3-stufiges Level-Modell (Zahlungserinnerung / Mahnung / Letzte Mahnung), Snapshot der Original-Rechnung pro Mahnung. Eigene PDF-Vorlage `reminder.html.j2` (PDF/A-3b, bewusst ohne ZUGFeRD-XML — eine Mahnung ist keine E-Rechnung im Sinne EN16931). Aufschlüsselung Rechnungsbetrag + Mahngebühr + Verzugszinsen = neuer Gesamtbetrag. (#44, PR #45)
- **Überfällige-Rechnungen-Widget** auf `/reminders` mit Tage-Überfälligkeit, bestehenden Mahnstufen und Direkt-Button für die nächste Stufe. Auch `InvoiceDetail.svelte` zeigt einen kontextsensitiven Mahn-Button für `sent`-Rechnungen mit überschrittenem `dueDate`, der die nächste plausible Stufe vorschlägt.
- **Default-Mahntexte** in Settings (`reminder_text_l1/l2/l3`) als deutsche Standardformulierungen — pro Mahnung im Editor noch frei änderbar. Tage-bis-Fälligkeit und Gebühren-Defaults pro Stufe konfigurierbar (Standard: 14 / 14 / 14 Tage, 0 / 5 / 10 EUR).
- **OCR-Light** für Eingangsrechnungen ohne ZUGFeRD-Anhang (`/expenses` Drop-Zone). Neuer Sidecar-Command `extract_text_pdf` (pypdf liest Text-Schicht, Regex-Pattern extrahieren Rechnungsnummer / Datum / Total / Vendor-Name / USt-IdNr.). Vendor-Match per USt-IdNr. (zuverlässig) oder Name-Substring (heuristisch). Bei zwei Stufen (ZUGFeRD scheitert → Text-Heuristik) bekommt der User einen deutlichen „bitte alle Werte prüfen"-Toast. Tesseract/Image-OCR bleibt **explizit ausgeschlossen** — reine Scans sind weiterhin manuell. (#43, PR #46)

### Fixed
- **`CURRENT_SCHEMA` in `backup.rs` stand seit v0.5 auf 9, obwohl `PRAGMA user_version` bereits 10 war.** Latente Bug, der v0.5-Backups beim Restore mit „Schema neuer als App-Version" abgelehnt hätte (analog v0.4.0-Bug, siehe Changelog). Mit v0.6 auf 11 gezogen, Frontend-Mirror in `Settings.svelte:CURRENT_DB_SCHEMA_VERSION` ebenfalls.

### Migration
- `0010_reminders.sql` — `user_version = 11`. Erstellt `reminders` und fügt 13 Settings-Spalten für Mahnungs-Defaults hinzu. Idempotent (`CREATE TABLE IF NOT EXISTS`, alle `ALTER TABLE … ADD COLUMN` haben Defaults).

### Notes
- **Bewusst NICHT in v0.6:** dediziertes Mahnwesen-Settings-UI (Defaults reichen für MVP, Mahntexte werden im Editor pro Mahnung angepasst), automatischer Mahn-Versand per Mail/SMTP, Hintergrund-Scheduler, gerichtliches Mahnverfahren / Inkasso, Tesseract-OCR für gescannte PDFs.

## [0.5.0] — 2026-05-16

> **Buchhaltungs-Light.** Zettel deckte bisher nur Ausgangsbelege ab — v0.5 macht den Gegenpol auf. Eingangsrechnungen mit ZUGFeRD-Drag-&-Drop, Lieferantenverwaltung, DATEV-Export inklusive Aufwände + Stornos, und ein UStVA-Vorbereitungs-Report. Damit ist der vollständige Steuerberater-Übergabe-Workflow abgebildet.

### Added
- **Eingangsrechnungen** (`/expenses`). Neues Datenmodell `expenses` + `expense_items` mit eigenem Nummernkreis `EX-YYYY-NNNN`, Statusfluss `draft → open → paid / cancelled`, Reverse-Charge-Erfassung als Leistungsempfänger, Kategorie-Feld mit Autocomplete aus der Belegehistorie. (#39, PR #42)
- **Lieferanten** (`/vendors`). Eigenes Stammdatenmodell `L-NNNN`, inkl. Bankverbindung und Standard-Kategorie für Vorbefüllung.
- **ZUGFeRD-Drop-Zone.** Eingehende PDFs per Drag & Drop in den Editor: neuer Sidecar-Command `extract_zugferd` (Python via `factur-x` + lxml) parsed eingebettete Factur-X-XML defensiv (BASIC/EN16931/EXTENDED). Vendor-Matching per USt-IdNr. (fallback Name), bei Treffer wird das Formular automatisch befüllt. Original-PDF landet kollisionssicher unter `~/Documents/Zettel/Eingangsrechnungen/<vendor-slug>/`. (#38, PR #42)
- **DATEV-Export erweitert.** Buchungsstapel enthält jetzt Erlöse **und** Aufwände im selben CSV. Konten-Mapping um Kreditor + Aufwand-19 %/7 %/Exempt/§13b erweitert (SKR03 + SKR04). `expense_items.datev_account` überschreibt Default-Konten pro Position. Stornorechnungen werden als Soll/Haben-Drehung exportiert. UI mit Checkboxen „Rechnungen / Eingangsrechnungen / Stornos einschließen". (#40, PR #42)
- **UStVA-Vorbereitungs-Report** (`/reports/ustva`). Quartalsweise Aggregation der ELSTER-Kennzahlen 81 / 86 / 41 / 21 / 66 als reine Vorbereitungshilfe zum Abtippen. CSV-Export. Disclaimer prominent: keine Steuerberatung, kein ELSTER-Upload. (#41, PR #42)
- **Dashboard-Cards** für „Offene Eingangsrechnungen", „Ausgaben YTD" und „Saldo YTD" (Einnahmen − Ausgaben als reiner Indikator, kein EÜR-Ersatz).
- **Sidebar aufgeräumt.** Nav-Items in Gruppen (Stammdaten, Ausgangsbelege, Eingangsbelege, Auswertung, System) mit dezenten Section-Headers. „Export" → „DATEV-Export" zur Abgrenzung vom UStVA-Report.

### Changed
- **Update-Check in den Settings-Header verschoben.** Statt einer eigenen Karte zwischen Backup und Save-Button sitzt der „Nach Updates suchen"-Button jetzt rechts oben im Header neben der Versionsanzeige — klare Trennung zwischen Formular (Daten ändern) und Aktion (App aktualisieren).

### Migration
- `0009_expenses.sql` — `user_version = 10`. Erstellt `vendors`, `expenses`, `expense_items` und fügt 4 Settings-Spalten (`vendor_number_format/counter`, `expense_number_format/counter`) hinzu. Idempotent.

### Notes
- **Bewusst NICHT in v0.5:** OCR für Nicht-ZUGFeRD-PDFs, Banking-Anbindung (FinTS), ELSTER-Direktupload, GoBD-Zertifizierung, wiederkehrende Eingangsrechnungen. Bleiben Non-Goals oder v0.6+.

## [0.4.3] — 2026-05-16

### Fixed
- **Auto-Update brach mit „None of the fallback platforms found in response platforms object" ab.** Zwei Ursachen: (1) `bundle.createUpdaterArtifacts` war in `tauri.conf.json` nicht gesetzt, sodass Tauri 2 keine `.sig`-Dateien für die Updater-Bundles generierte. (2) Der `latest.json`-Builder im CI-Workflow suchte nach Tauri-v1-Format `*.nsis.zip.sig`, Tauri 2 signiert die NSIS-`-setup.exe` aber direkt (sig = `-setup.exe.sig`). Damit blieb `platforms` im Feed leer, jeder Update-Check schlug fehl.

### Notes
- Damit ist v0.4.3 das erste tatsächlich Update-fähige Release. v0.4.2 → v0.4.3 ist der erste echte Auto-Update-Roundtrip.

## [0.4.2] — 2026-05-16

> **Hinweis:** v0.4.1 wurde nicht ausgeliefert — der CI-Build schlug fehl, weil `pnpm-lock.yaml` nicht aktualisiert war. v0.4.2 bündelt die Auto-Update-Implementierung und die Angebote-Verbesserungen mit dem Lockfile-Fix.

### Added
- **Auto-Update.** Tauri-Updater-Integration mit Ed25519-signierten Releases gegen einen statischen `latest.json`-Feed bei GitHub Releases. Beim App-Start (10 Sek nach Mount) prüft die App still auf neue Versionen; bei Verfügbarkeit erscheint ein Toast „Update v0.x.x verfügbar — Installieren". In den Einstellungen gibt es zusätzlich einen „Nach Updates suchen"-Button und die Anzeige der installierten Version. Plattformübergreifend (Windows NSIS, macOS, Linux AppImage). (#30, PR #33)
- **PDF-Themes auch für Angebote.** Das in v0.4 eingeführte `settings.pdf_theme` wirkt jetzt auch auf Angebot-PDFs. Kein separates Theme-Setting; gleicher Wert für Rechnungen und Angebote. (#31, PR #35)
- **Angebot-PDFs sind PDF/A-3b.** Angebote werden jetzt PDF/A-3-konform gerendert (XMP, sRGB-OutputIntent, eingebettete Schriften), passend zum Archivierungs-Charakter. Keine ZUGFeRD-XML-Einbettung — Angebote sind keine E-Rechnungen. (#32, PR #36)

### Fixed
- **CI baute keine Artefakte mehr.** Der Auto-Update-PR hatte die neuen Tauri-Plugin-Deps in `package.json` aufgenommen, `pnpm-lock.yaml` aber nicht regeneriert. `pnpm install --frozen-lockfile` (CI-Default) brach ab; v0.4.1 und ein erster v0.4.2-Tag wurden ohne Release-Artefakte gepublisht. Lockfile regeneriert, alte Tags entfernt, v0.4.2 frisch getagged.

### Internal
- Neue Tauri-Plugins `tauri-plugin-updater` und `tauri-plugin-process` (für `relaunch()`).
- Neues Frontend-Modul `src/lib/updater.ts`, kapselt `check()` / `downloadAndInstall()` / `relaunch()` mit Tauri-Guard.
- `Toaster` um optionale Action erweitert (Label + onClick), damit der Update-Toast einen klickbaren Installieren-Button hat.
- CI signiert Build-Artefakte mit `TAURI_SIGNING_PRIVATE_KEY` und uploadet `.sig`-Dateien + ein generiertes `latest.json` an den Release.
- WeasyPrint 65.1's nativer `pdf_variant="pdf/a-3b"` deckt PDF/A-3b vollständig ab — keine neue Python-Dep (pikepdf wurde nicht benötigt).
- `offer.html.j2` bekommt die Theme-Body-Klasse, `pdf.py` reicht `settings` in den Jinja-Context, `src/lib/sidecar/offer.ts` ergänzt `pdf_theme` im Payload — pure Vererbung über die geteilte `invoice.css`, kein CSS-Duplikat.
- Setup-Doku für Maintainer: `docs/auto-update-setup.md`.

### Notes
- Bestehende v0.4.0-Installationen erhalten dieses Update **nicht** automatisch — Auto-Update beginnt erst ab v0.4.2 → v0.4.3. v0.4.0-User müssen einmalig manuell upgraden.

## [0.4.0] — 2026-05-16

### Added
- **PDF-Themes.** Drei wählbare Designs (Klassisch, Modern, Minimal), umgesetzt über CSS-Variablen in einer einzigen `invoice.html.j2` — keine Template-Duplikation. Auswahl in den Einstellungen. ZUGFeRD-XML bleibt unberührt. (#18, PR #25)
- **Reverse-Charge Drittland.** Neuer Wert `reverse_charge_type = 'third_country'` zusätzlich zu `'intra_eu'`. ZUGFeRD/Factur-X weist `CategoryCode G` + `ExemptionReason "Export outside EU"` aus; Buyer-USt-IdNr. ist für Drittland-Ausfuhrlieferungen optional. UI wird Select statt Boolean. (#19, PR #27)
- **Optionale Backup-Verschlüsselung.** Passwort beim Backup → AES-256-GCM um den ZIP-Stream, Key via Argon2id. Magic-Header `ZETTEL-ENC-1` erkennt verschlüsselte Backups beim Restore automatisch; alte unverschlüsselte Backups bleiben restorebar. Kein gespeichertes Master-Passwort. (#20, PR #28)
- **Granularer Restore.** Drei unabhängige Checkboxen (Kunden, Rechnungen+PDFs, Einstellungen). Voll-Restore unverändert. Teil-Restore läuft via `ATTACH DATABASE` + selektivem `INSERT` nach App-Start, kein Neustart nötig. PDFs werden nur kopiert wenn der Rechnungs-Bereich gewählt ist. (#21, PR #26)
- **„Als Vorlage speichern" in Rechnungs-Detail.** Erzeugt aus einer Rechnung eine wiederkehrende Vorlage mit vorausgefülltem Kunde, Positionen, Reverse-Charge-Flag und Zahlungsfrist. User setzt nur noch Intervall + Erst-Fälligkeit. (#22, PR #23)

### Fixed
- **Storno-XML Schema-Reihenfolge.** `InvoiceReferencedDocument` lag im CII-Schema an falscher Position (vor statt nach `SpecifiedTradeSettlementHeaderMonetarySummation`). Audit + Korrektur. (#17, PR #24)
- **Backup-Restore lehnte v0.4-Backups ab.** `CURRENT_SCHEMA`-Konstante in `backup.rs` war seit v0.2 nicht mehr mitgewachsen; der Manifest-Check hätte jedes v0.4-Backup mit „Schema neuer als App-Version" abgelehnt. Auf 9 angehoben.
- **Settings-Schema-Mirror.** `CURRENT_DB_SCHEMA_VERSION` im Frontend wurde mit Migration 0008 nicht mitgezogen — auf 9 korrigiert.

### Internal
- Schema-Migrationen 0007 (`settings.pdf_theme`, DB-Version 8) und 0008 (`invoices.reverse_charge_type`, DB-Version 9).
- Neues Rust-Modul `crypto.rs` (AES-256-GCM + Argon2id).
- Neuer Tauri-Command `apply_pending_partial_restore` mit `rusqlite` + `ATTACH DATABASE` für selektive Wiederherstellung.
- `bundle_backup` packt jetzt auch Angebote-PDFs in den ZIP (war seit v0.3 ein stiller Gap).
- QA-Report unter `docs/v0.4-qa-report.md`.

### Known limitations
- Themes greifen nur für Rechnungen, nicht für Angebote (Follow-up).
- Drittland-Rechnungen + Themes-Rendering sollten stichprobenartig gegen `erechnungs-validator.de` validiert werden vor dem Release-Tag.
- Encrypted-Backup-Roundtrip einmal manuell durchspielen vor dem Tag.

## [0.3.0] — 2026-05-16

### Added
- **Angebote / Quotes.** Neuer Dokumenttyp unter `/offers` mit eigenem Nummernkreis (`AN-{YYYY}-{NNNN}`, in Settings konfigurierbar) und Statusflow Entwurf → Versendet → Angenommen / Abgelehnt / Abgelaufen. Eigenes PDF-Template ohne ZUGFeRD-Embed (Angebote sind keine E-Rechnungen) und ohne PDF/A-3. Output landet in `~/Documents/Zettel/Angebote/`. Konfigurierbare Standard-Gültigkeit in Tagen; abgelaufene Angebote werden beim Öffnen der Liste / des Dashboards automatisch auf „Abgelaufen" gesetzt.
- **In Rechnung umwandeln.** Angenommene Angebote können mit einem Klick in einen Rechnungs-Entwurf konvertiert werden: Positionen werden 1:1 kopiert, Customer + Reverse-Charge-Flag übernommen, der User landet direkt im Rechnungs-Editor um Lieferdatum, Zahlungsfrist etc. zu finalisieren. Verknüpfung in beide Richtungen sichtbar.
- **Stornorechnungen / Korrekturrechnungen.** Versendete oder bezahlte Rechnungen können storniert werden — erzeugt einen Rechnungs-Entwurf mit gespiegelten Positionen, die der User für Teilrückerstattungen anpassen kann. Originalrechnung bleibt unverändert (rechtssicher, kein Soft-Delete bezahlter Belege). Totals werden negativ gespeichert, sodass Dashboard- und DATEV-Summen automatisch netten.
- **ZUGFeRD/Factur-X für Stornorechnungen.** `TypeCode 381` (Credit Note) statt 380, `ram:InvoiceReferencedDocument` (BT-25/BT-26) mit Originalrechnungsnummer und Ausstellungsdatum, negative Beträge in Header und Positionen, keine `SpecifiedTradePaymentTerms` (Stornos haben keine Fälligkeit).
- **Dashboard-Kachel „Offene Angebote".** KPI mit Summe und „läuft bald ab"-Hinweis (Angebote, die in den nächsten 7 Tagen verfallen).
- **Sidebar-Versionsanzeige** ist jetzt dynamisch aus `package.json` (zuvor hardcoded `v0.1.0`).

### Changed
- **DATEV-Export** unterscheidet zwischen Rechnungen und Stornorechnungen: Storno-Zeilen erhalten Soll/Haben-Kennzeichen `H` (statt `S`), Buchungstext-Präfix wird zu „Storno". DATEV invertiert die Buchungsrichtung automatisch.
- **Invoice Detail / Edit / List** zeigen Storno-Status mit Bannern und einem inline „Storno"-Badge; Zahlungs- und Fälligkeits-Sektionen werden für Stornos unterdrückt.

### Internal
- Schema-Migrationen 0005 (`offers` + `offer_items` + drei `offer_*` Settings-Spalten, DB-Version 6) und 0006 (`is_credit_note` + `corrects_invoice_id` auf `invoices`, DB-Version 7).
- Neuer Tauri-Command `generate_offer` neben `generate_invoice`; gemeinsamer Python-Sidecar, eigener Template-Pfad `templates/offer.html.j2`.
- `Invoice.isCreditNote` / `correctsInvoiceId` durchgehend durch DB-Layer, TS-Sidecar-Wrapper und Jinja-Templates propagiert.

### Known limitations
- Manuelle Validierung der Storno-PDFs gegen `erechnungs-validator.de` steht aus — insbesondere die Platzierung von `InvoiceReferencedDocument` im EN-16931-CII-Schema
- Angebote-PDFs sind nicht-PDF/A; reicht für interne Belege aber nicht für rechtssicheres Langzeit-Archiv
- Kein automatisches Versenden von Erinnerungen bei demnächst ablaufenden Angeboten

## [0.2.0] — 2026-05-16

### Added
- **Reverse-Charge / intra-EU B2B.** Toggle im Rechnungs-Editor, ZUGFeRD `CategoryCode K` + `ExemptionReason "VAT exempt for EEA intra-community supply of goods and services"`, deutsch-englischer Hinweistext „Steuerschuldnerschaft des Leistungsempfängers / Reverse charge" auf der Rechnung. Aktivierbar nur wenn beide Parteien eine USt-IdNr. haben und der Sender nicht Kleinunternehmer ist; erzwingt 0 % auf allen Positionen. (#2, PR #7)
- **BASIC + EXTENDED ZUGFeRD-Profile** in den Settings aktivierbar. Profil-URN wird in der `GuidelineSpecifiedDocumentContextParameter` im XML gesetzt; `factur-x`-Level passend zum Profil. (#3, PR #9)
- **DATEV-Export** (Buchungsstapel, Format 700) unter `/export`. Zeitraum + Kontenrahmen wählen, CSV mit UTF-8-BOM und CRLF-Zeilenenden speichern. SKR03 (Default) und SKR04. Eine Buchungszeile pro USt-Rate pro Rechnung. Kleinunternehmer-Rechnungen auf das steuerfreie Erlöskonto (8200/4200), Reverse-Charge auf das innergemeinschaftliche Lieferungs-Konto (8336/4125), Kunden-USt-IdNr. im Feld „EU-Land u. UStID". (#4, PR #8)
- **Backup & Restore** unter Einstellungen → ZIP mit konsistentem SQLite-Snapshot (via `VACUUM INTO`), allen erzeugten PDFs aus `~/Documents/Zettel/Rechnungen/` und `manifest.json` (App-Version + Schema-Version). Restore wird beim nächsten App-Start eingespielt; alte DB landet als `zettel.db.bak`. (#5, PR #11)
- **Wiederkehrende Rechnungen / Retainer-Vorlagen** unter `/recurring`: Vorlage mit Kunde, Intervall (monatlich / quartalsweise / jährlich), Erst-Fälligkeit, Zahlungsfrist, Positionen, Reverse-Charge-Flag. Dashboard zeigt fällige Vorlagen prominent; „Jetzt erzeugen" erstellt einen Rechnungs-Entwurf und bumpt die nächste Fälligkeit. Keine automatische Hintergrund-Generierung — User bestätigt jede Rechnung. (#6, PR #12)

### Internal
- `.gitattributes` pinnt LF für alle Code-Files. Migrations werden via Rust `include_str!` zur Compile-Zeit gelesen — CRLF-Checkouts auf Windows hatten zu „migration N was previously applied but has been modified"-Panics geführt. Future-proof für Cross-Plattform-Contributors. (PR #10)
- CI-Workflow überspringt den Matrix-Build bei reinen Doku-Änderungen (`paths-ignore`).
- Neuer Rust-Command `save_text_file(path, content)` für CSV-Exporte ohne `plugin-fs`.
- Neues Rust-Modul `backup.rs` mit pre-Builder-Hook `apply_pending_restore_blocking()`, der vor SQL-Plugin-Init läuft.
- Schema-Migrations 0003 (`is_reverse_charge`) und 0004 (`recurring_invoices` + `recurring_invoice_items`).

### Known limitations
- macOS Intel (x86_64) Build wurde aus der Matrix entfernt — GitHub-Free-Tier-Runner für `macos-13` haben Queue-Zeiten von 1h+. macOS Apple Silicon (arm64) wird gebaut und deckt die meisten Nutzer ab. Intel-Build kommt zurück, sobald Capacity oder ein Use-Case da ist.
- Manuelle Validierung der neuen Features (Reverse-Charge, BASIC/EXTENDED) gegen `erechnungs-validator.de` steht aus
- Keine Verschlüsselung für Backup-ZIPs

## [0.1.0] — 2026-05-16

### Added
- Offline-first Tauri-2-Desktop-App (Windows / macOS / Linux)
- Lokale Kunden- und Rechnungsverwaltung (SQLite)
- Status-Workflow für Rechnungen: Entwurf → Versandt → Bezahlt → Storniert
- Mehrere Umsatzsteuersätze pro Rechnung (0 %, 7 %, 19 %)
- Kleinunternehmer-Modus nach § 19 UStG inkl. korrektem ZUGFeRD-XML-Fallback (BR-CO-26)
- PDF/A-3-Generierung mit eingebettetem Factur-X / EN-16931-XML (Python-Sidecar, WeasyPrint + factur-x)
- Logo-Upload für Rechnungs-Header
- ZUGFeRD-Profil-Selector in Settings (EN 16931 in v0.1 aktiv; BASIC / EXTENDED vorbereitet)
- Konfigurierbare Nummernkreise (`K-0001`, `RE-{YYYY}-{NNNN}`)
- shadcn-Style-UI-Schicht (`src/lib/ui/`) über Bits-UI-Primitives, Light/Dark/System-Theme, Lucide-Icons
- GitHub-Actions-Matrix-Build für Windows / macOS (arm + x86) / Linux
- Issue- und Pull-Request-Templates

### Validation
- 5 von 5 manuell erzeugten Test-Rechnungen erfolgreich gegen [erechnungs-validator.de](https://erechnungs-validator.de) validiert

### Known limitations
- Code-Signing fehlt — Windows zeigt SmartScreen-Warnung beim ersten Start
- macOS-Builds sind nicht notarisiert
- WeasyPrint benötigt unter Linux/macOS Pango/Cairo/gdk-pixbuf aus dem System
- Reverse-Charge / intra-EU B2B (CategoryCode K) noch nicht abgedeckt
- Eingangsrechnungs-Verarbeitung nicht im Scope von 0.1

[Unreleased]: https://github.com/jonax1337/zettel/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/jonax1337/zettel/releases/tag/v0.2.0
[0.1.0]: https://github.com/jonax1337/zettel/releases/tag/v0.1.0
