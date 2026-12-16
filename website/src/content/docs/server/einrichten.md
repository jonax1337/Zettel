---
title: Server einrichten und verwalten
description: Die Einrichtung des Zettel Servers im Browser, die Verwaltung unter /admin, wer sie erreicht und was du bei vergessenem Passwort tust.
sidebar:
  order: 3
---

Einrichtung und Verwaltung des Zettel Servers laufen im Browser, ohne Terminal. Alles Übliche geht im Browser. Nur das Zurücksetzen des Passworts geht ausschließlich auf der Kommandozeile; Koppeln, Sperren und Backup gehen dort zusätzlich (`docker compose exec`). Diese Seite setzt voraus, dass der Server schon [läuft](/Zettel/server/installieren/). Begriffe wie Token, TLS oder Reverse Proxy erklärt [Sicherheit](/Zettel/recht/sicherheit/#fachbegriffe-kurz-erklärt).

Der Ablauf in Kürze:

1. Starte den Server und öffne den Link `Einrichtung im Browser` aus dem Protokoll.
2. Lege das Passwort für die Verwaltung fest, trage Name und Adresse ein und spiele bei Bedarf ein Backup ein.
3. Koppele Handy und Desktop-App und schließe die Einrichtung mit „Fertig“ ab.
4. Danach verwaltest du den Server unter `/admin`.

## Einrichtung im Browser

Legt ein Start die Datenbank neu an (ein neues oder leeres Datenverzeichnis), ist der Server für die Einrichtung offen und schreibt dazu eine Zeile ins Protokoll (`docker compose logs`):

```
Einrichtung im Browser: https://192.168.1.10:8420/setup#token=…
```

Öffne den Link im Browser, ohne Terminal und ohne Kopplung. Die Einrichtung hat fünf Schritte, einen je Bildschirm:

1. **Passwort für die Verwaltung.** Pflicht: mindestens 12 Zeichen, zweimal eingeben. Mit ihm meldest du dich später unter `/admin` an. Solange es fehlt, nimmt der Server nichts anderes an (kein Backup, keine Codes, kein „Fertig“). Ein Server ohne Passwort wäre für den ersten Besucher der Verwaltung offen. Für Administratoren: Der Server antwortet dann mit dem HTTP-Statuscode 409 und dem Fehlercode `ADMIN_PASSWORD_MISSING`. (HTTP-Statuscodes sind die dreistelligen Antwortnummern des Servers wie 404 oder 409; du siehst sie vor allem in Fehlermeldungen, im Protokoll und bei einem Reverse Proxy.)
2. **Server.** Name des Servers, Adresse für Geräte und der Fingerabdruck seines Zertifikats. Dazu die Frage „Nach neuen Versionen suchen“, standardmäßig ohne Haken: Ohne Haken fragt der Server nirgends nach; mit Haken lädt er einmal am Tag eine kleine, signierte Datei von GitHub (siehe [Server aktualisieren](/Zettel/server/aktualisieren/)). Du kannst das später unter **Updates** in der Verwaltung ändern.
3. **Daten übernehmen** (optional). Das Einspielen eines Backups, oder „Überspringen“.
4. **Geräte koppeln.** Handy: QR-Code und Code; Desktop-App: Link zum Einfügen unter **Einstellungen → Zettel Server**.
5. **Abschluss.** „Fertig“ schließt die Einrichtung. Danach steht dort „Die Einrichtung ist abgeschlossen.“ mit „Zur Verwaltung“ (`/admin`).

- **Zertifikat:** Der Browser warnt vor dem eigenen Zertifikat des Servers. Vergleiche vor dem Bestätigen den Fingerabdruck im Zertifikat der Warnung mit dem aus dem **Protokoll** (die Zeile unter dem Link). Wo der Browser den Fingerabdruck zeigt, hängt vom Browser ab: Meist erreichst du das Zertifikat über die Details der Warnseite oder über das Symbol vor der Adresse (Schloss oder Warnzeichen); gesucht ist der SHA-256-Fingerabdruck. Der Fingerabdruck auf der Seite ist nur eine spätere Kontrolle: Eine vorgetäuschte Seite zeigt einen beliebigen. Stimmen sie nicht überein, brich ab, starte den Server neu und sperre unbekannte Geräte in der Verwaltung (oder mit `zettel-server devices`). Hinter einem Reverse Proxy mit echtem Zertifikat warnt nichts. Das Passwort tippst du auf dieser Seite ein: Wer den Link im Netz abfängt und dir eine falsche Seite zeigt, bekäme es, darum zählt der Vergleich schon vor Schritt 1.
- **Adresse:** Die Seite schlägt die Adresse vor, unter der du sie geöffnet hast; sie steht danach in den Kopplungscodes. Es muss die Adresse sein, unter der das Handy den Server erreicht, im Heimnetz die Adresse des Hosts (`https://192.168.1.10:8420`), nie `localhost` oder `127.0.0.1`: Damit suchte das Handy den Server auf sich selbst. Öffnest du die Seite über `localhost`, steht dieser Vorschlag im Feld, und die Seite warnt, solange er dort steht. Im Container rät der Server nur die Adresse des Containers: Die Zeile im Protokoll sagt dann, dass du Adresse und Port des Hosts einsetzen sollst, damit der Link im Browser aufgeht. `--public-url` legt die Adresse beim Start fest, die Seite zeigt sie dann nur an.
- **Einmal, 24 Stunden:** Der Link gilt für einen Browser; ein zweiter bekommt „schon verwendet“ (409). Er gilt höchstens 24 Stunden ab dem Start. Ein Neustart des Servers gibt einen neuen Link aus, der alte geht nicht mehr, solange noch kein Gerät gekoppelt ist. Wer die Seite neu lädt, bleibt im selben Tab drin.
- **Backup einspielen (Schritt 3):** Soll der neue Server die Daten einer Desktop-App oder eines anderen Servers übernehmen, wählst du die ZIP-Datei des Backups (Desktop-App: **Einstellungen → Daten und Backup** → „Backup erstellen“; Server: **Verwaltung → Backups** → „Herunterladen“ oder `zettel-server backup`), bei einem verschlüsselten Backup auch sein Passwort. Der Server legt die Datei als `import-<Zeit>.zip` in den Backup-Ordner und spielt sie ein wie `zettel-server restore` (siehe [Umzug](/Zettel/server/backup-und-umzug/#umzug)); die Seite zeigt denselben Bericht, auch die Prüfung der Siegel.
  - **Grenzen:** Höchstens 8 GB; der Server braucht freien Platz für das Doppelte der Größe plus 1 GB (das Einspielen packt das Backup aus). Zu groß (413), ohne Größenangabe (411) oder bei zu wenig Platz (507) lehnt er die Datei ab, bevor er ein Byte liest (auch bei `curl` mit `Expect: 100-continue`: er bekommt den Status statt der 100); ein Browser zeigt das als abgebrochene Verbindung, die Seite erklärt es. Den freien Platz prüft die Seite vorher selbst und sagt, was frei ist. Solange ein Upload oder Einspielen läuft, erzeugt der Server keinen Kopplungscode und koppelt kein Gerät, auch nicht mit einem Code, den du vorher erzeugt hast (409, der Code bleibt gültig). Der Upload hat keine Gesamtzeit (andere Anfragen haben 5 Minuten), er wird nur getrennt, wenn 60 Sekunden lang kein Byte ankommt, und es läuft nur einer zugleich.
  - **Nichts bleibt liegen:** Eine Datei, die nicht mit der Signatur eines Backups beginnt, lehnt er mit den ersten Bytes ab (415), die Seite prüft das vorher selbst. Die Datei wächst als `import-<Zeit>.zip.part` und bekommt ihren Namen erst, wenn der letzte Byte da ist; ein abgebrochener Upload hinterlässt nichts. Lehnt der Server das Backup ab oder scheitert das Einspielen, auch bei falschem Passwort, löscht er die Datei: Für einen neuen Versuch lädst du das Backup noch einmal hoch (die Seite fragt das Passwort darum vor dem Upload). Ein vollständig hochgeladenes, noch nicht eingespieltes Backup liegt als `import-<Zeit>.zip.upload` im Backup-Ordner: Es ist noch kein Backup (die Liste zeigt es nicht, kein Gerät liest es), den Namen `….zip` bekommt es erst, wenn das Einspielen beginnt. Ein Start löscht `.part`- und `.upload`-Dateien, die ein früherer Lauf liegen ließ; ein neuer Upload ersetzt das wartende Backup.

  - **Danach die Geräte koppeln, vor dem Neustart:** Anders als `zettel-server restore` schließt das Einspielen über die Seite die Einrichtung nicht (das Passwort der Verwaltung steht nicht im Backup und bleibt, wie du es in Schritt 1 gesetzt hast). Die Geräte gehören nicht ins Backup, der Server hat danach also noch keines, und die Codes zum Koppeln des ersten stehen auf derselben Seite. Das Einspielen geht, solange kein Gerät gekoppelt ist, auch mehrmals (der Stand davor liegt jedes Mal als `pre-restore-….zip` bereit); danach antwortet der Server mit 409, und `zettel-server restore` bleibt. **Ein Neustart nach dem Einspielen gibt keinen Link mehr aus** (`state/setup.json` trägt `"imported": true`; das Protokoll sagt es): Ohne Gerät koppelst du das erste dann in der Verwaltung (Koppeln) oder am Server mit `docker compose exec zettel zettel-server pair --data /data --role desktop`. Scheitert das Einspielen, ohne etwas zu ersetzen, geht die Markierung zurück.

- **Handy zuerst:** Nach dem ersten gekoppelten Gerät lässt sich die Adresse auf der Seite nicht mehr ändern, und kein Backup mehr einspielen; Codes erzeugt sie weiter, damit danach auch die Desktop-App ohne Terminal dazukommt.
- **Abschluss:** „Fertig“, die erste gekoppelte Desktop-App und ein Voll-Restore (`zettel-server restore`) schließen die Einrichtung. Ist irgendein Gerät gekoppelt, gibt ein Start keinen Link mehr aus, denn das Protokoll können mehr Menschen lesen als nur du (Gruppen `adm` und `systemd-journal`, Oberflächen von NAS-Systemen). Danach antwortet der Server unter `/setup` mit 404 und gibt auch nach einem Neustart keinen Link mehr aus. Weitere Geräte koppelst du in der Verwaltung, Name und Adresse ändert sie auch.
- **Wer es nicht sieht:** Ein Datenverzeichnis aus einer früheren Version, der [Begleitbetrieb](/Zettel/server/aktualisieren/#begleitbetrieb-vorschau-nicht-unterstützt) (nicht unterstützt) und jeder Server mit abgeschlossener Einrichtung haben weder Link noch Seite. Ein Backup spielt dort die Verwaltung (Backups) oder `zettel-server restore` ein ([Umzug](/Zettel/server/backup-und-umzug/#umzug)). Ein Passwort für die Verwaltung setzt dort der Befehl unter [Passwort vergessen oder nie gesetzt](/Zettel/server/einrichten/#passwort-vergessen-oder-nie-gesetzt).

## Verwaltung im Browser

Nach der Einrichtung verwaltest du den Server im Browser unter `https://<Adresse des Servers>:8420/admin` (hinter einem Reverse Proxy unter dessen Adresse). Die Seite liegt auf dem Port für Geräte, nicht auf dem der Kommandozeile; der Browser warnt vor dem eigenen Zertifikat wie bei der Einrichtung, hinter einem Proxy mit echtem Zertifikat nicht. Angemeldet wirst du mit dem Passwort aus Schritt 1 der Einrichtung. Die Seiten (links, auf schmalen Bildschirmen als Reiter):

| Seite | Was sie kann |
|---|---|
| Übersicht | Kennzahlen: Geräte (mit der Zahl der gesperrten), Datenbestand, letztes Backup und freier Speicher. Darunter Server (Version, Läuft seit, Adresse mit Hinweis, wenn `--public-url` sie festlegt, Fingerabdruck des Zertifikats, Betrieb: TLS mit eigenem Zertifikat oder hinter einem Proxy, dazu „Begleitbetrieb“ (siehe [Begleitbetrieb](/Zettel/server/aktualisieren/#begleitbetrieb-vorschau-nicht-unterstützt)), und das automatische Backup, nur zur Ansicht) und Speicher (Datenbank, Dokumente, Backups, frei auf dem Datenträger). Solange die Einrichtung offen ist, steht ein Hinweis dabei |
| Geräte | Name, Rolle, Plattform, Gekoppelt, Zuletzt gesehen und Zustand; Umbenennen, Sperren und Entsperren, Entfernen (das Token gilt sofort nicht mehr; das Gerät muss neu koppeln) |
| Koppeln | QR-Code für das Handy oder Link für die Desktop-App; der Code gilt zehn Minuten und einmal |
| Backups | Liste, „Backup jetzt erstellen“, „Herunterladen“; Wiederherstellen aus der Liste oder aus einer hochgeladenen ZIP-Datei, bei einem verschlüsselten Backup mit seinem Passwort und immer mit dem Passwort der Verwaltung. Das Wiederherstellen ersetzt den ganzen Datenbestand; der bisherige bleibt als `pre-restore-….zip` liegen. Löschen gibt es nicht (siehe [Backup](/Zettel/server/backup-und-umzug/#backup)) |
| Einstellungen | Name und Adresse für Geräte; gekoppelte Handys behalten die alte Adresse und müssen neu koppeln |
| Konto | Passwort ändern; „Alle Sitzungen abmelden“. Nur die eigene Sitzung beendet „Abmelden“ unten in der Seitenleiste (auf schmalen Bildschirmen in der Leiste oben) |
| Protokoll | die letzten 200 Aktionen: Zeit, Aktion, Details, Adresse des Clients und ob sie über das Web, die Kommandozeile oder die Einrichtung kamen |

Die Backups des Servers sind nicht verschlüsselt: Ein Backup, das du herunterlädst, bewahrst du wie die Geschäftsdaten selbst auf. Den Server beenden oder aktualisieren kannst du nicht in der Verwaltung; das tut Docker.

- **Sitzung:** Sie endet nach 30 Minuten ohne Anfrage und spätestens nach 12 Stunden; ein Neustart des Servers meldet alle ab, und es gibt höchstens 20 Sitzungen zugleich (ist die Grenze erreicht, geht die am längsten ungenutzte). Eine Sitzung gilt nur für die Adresse, von der du dich angemeldet hast: Wechselt dein Browser die Adresse (anderes Netz, VPN an oder aus), antwortet der Server mit 401 „Anmeldung nötig oder die Sitzung ist abgelaufen“, und du meldest dich neu an. Auf einem Rechner, den andere mitnutzen, meldest du dich ab („Konto“, „Alle Sitzungen abmelden“), statt die Sitzung ablaufen zu lassen. Technisch hängt die Sitzung an einem Cookie (eine kleine Datei, mit der dein Browser angemeldet bleibt) namens `__Host-zettel-admin` (`HttpOnly`, `Secure`, `SameSite=Strict`), das nur dafür dient; als Schutz vor CSRF (Aktionen, die eine fremde Webseite in deinem Namen auslösen will) schickt die Seite bei jeder ändernden Anfrage zusätzlich `X-Zettel-Admin-CSRF`. Ein Gerät mit seinem Token hat auf die Verwaltung keinen Zugriff.
- **Passwort:** 12 bis 256 Zeichen, nicht der Name des Servers. Der Server speichert nur einen Hash (einen Prüfwert, aus dem sich das Passwort nicht zurückrechnen lässt; Verfahren: scrypt) in `state/admin-password.json`. Bei einer Änderung enden alle anderen Sitzungen.
- **Fehlversuche:** Zehn je Adresse in 15 Minuten, danach antwortet der Server mit 429 („zu viele Anfragen“) und der Wartezeit; das gilt auch für ein richtiges Passwort von dieser Adresse. Falsche aktuelle Passwörter beim Ändern und falsche Passwörter beim Wiederherstellen zählen mit. Der Zähler ist ein anderer als der der Kopplung. Hinter einem Proxy ohne `X-Forwarded-For` bleibt die Verwaltung zu (403, „verboten“; siehe [Reverse Proxy](/Zettel/server/netzwerk/#reverse-proxy)). Der Server merkt sich bis zu 10.000 Adressen mit Fehlversuchen; ist diese Liste voll, lehnt er neue Adressen mit 429 ab, bis die ältesten Einträge nach 15 Minuten herausfallen. Ein Angreifer mit sehr vielen Adressen kann so die Anmeldung eine Weile sperren, aber nicht unbegrenzt raten; `zettel-server admin-password` (siehe [Passwort vergessen oder nie gesetzt](/Zettel/server/einrichten/#passwort-vergessen-oder-nie-gesetzt)) leert die Liste.
- **Was nur die Sitzung braucht:** Ein Backup herunterladen und einen Kopplungscode für ein Gerät erzeugen verlangen keine zweite Eingabe des Passworts, nur die angemeldete Sitzung; wer eine offene Sitzung vor sich hat, kommt also an beides. Das Wiederherstellen fragt das Passwort der Verwaltung noch einmal, auch mit gültiger Sitzung.
- **Protokoll:** `state/admin-events.json` hält die letzten 200 Aktionen mit Zeit und Adresse des Clients, auch die der Kommandozeile (Koppeln, Sperren, Backup, Restore, Passwort zurücksetzen). Passwörter, Sitzungskennungen und Cookies stehen nie darin. Das ist nicht das Änderungsprotokoll der Geschäftsdaten.

### Wer die Verwaltung erreicht

Standardmäßig nimmt der Server Anfragen an `/admin` und `/api/admin/` nur von Clients im eigenen Netz an: Loopback, private Adressen (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), Link-Local, `100.64.0.0/10` (Tailscale) und IPv6-ULA (`fc00::/7`). Von jeder anderen Adresse antwortet er mit 403 und nennt `--admin-from-anywhere`. Die Dateien der Seite (`/assets/`) liefert er an jeden aus; sie enthalten keine Daten. Wer die Verwaltung auch von außen braucht, etwa hinter einem öffentlichen Reverse Proxy, setzt die Option:

```
    command: ["serve", "--data", "/data", "--admin-from-anywhere"]
```

(in der Compose-Datei unter `zettel:`; der Befehl ersetzt den Vorgabebefehl des Images ganz.) Grenzen der Beschränkung:

- Die Adresse des Clients kennt der Server aus der Verbindung, hinter einem Proxy aus dem letzten Eintrag von `X-Forwarded-For`. Fehlt dieser Kopf hinter einem Proxy, ist die Adresse unbekannt, und der Server weist die Verwaltung mit 403 ab (er lässt sie nicht mit der Adresse des Proxys durch); nur mit `--admin-from-anywhere` gilt dann die Adresse der Verbindung.
- **Userland-Proxy von Docker:** Unter Docker Desktop (Windows, macOS) und wenn ein IPv6-Client eine IPv4-Bridge erreicht, sieht der Server jeden Client mit der Adresse des Gateways der Bridge (etwa `172.17.0.1`). Die ist privat: Die Beschränkung lässt dann jeden durch, der den veröffentlichten Port erreicht, und alle diese Clients teilen sich eine Grenze für Fehlversuche. Veröffentliche Port 8420 nicht ins Internet, wenn sich das vermeiden lässt. Muss er erreichbar sein, beschränke ihn in der Firewall des Hosts (bei Docker in der Kette `DOCKER-USER`; ufw allein greift bei veröffentlichten Ports nicht) oder im Router, binde ihn an die Adresse des Hosts im Heimnetz (`"192.168.1.10:8420:8420"`) oder bleibe im VPN.
- Hinter einem öffentlichen Proxy sind alle Clients öffentliche Adressen: Die Verwaltung bleibt zu, bis du `--admin-from-anywhere` setzt. Das ist gewollt. Mit der Option schützt nur das Passwort die Verwaltung; ein VPN ist der ruhigere Weg.

### Passwort vergessen oder nie gesetzt

Auf dem Rechner des Servers erzeugt dieser Befehl ein neues Passwort und zeigt es einmal an:

```
docker compose exec zettel zettel-server admin-password --data /data
```

Der Befehl zeigt „Neues Passwort der Verwaltung (wird nur jetzt angezeigt):“, das Passwort und den Hinweis „Alle Sitzungen sind beendet. Nach der Anmeldung unter Konto ändern.“ Der laufende Server speichert den Hash, beendet alle Sitzungen und setzt die Fehlversuche aller Adressen zurück; das Passwort besteht aus 20 Zeichen in Vierergruppen (mit den Bindestrichen eintippen) und steht sonst nirgends (nicht im Protokoll; im Ereignisprotokoll steht nur, dass es zurückgesetzt wurde). Melde dich damit an und ändere es unter Konto. Ohne laufenden Server scheitert der Befehl wie `pair`. Das Zurücksetzen verlangt Zugriff auf Docker, der ohnehin dem Root des Hosts gleichkommt.

Ein Server ohne Passwort bietet kein Formular zum Setzen an: Wer die Seite zuerst öffnete, würde den Server übernehmen. `/admin` zeigt dann nur diesen Befehl, die Anmeldung antwortet mit 409. Das trifft Datenverzeichnisse aus Vorabversionen und Server, deren Einrichtung ein gekoppeltes Desktop-Gerät oder `zettel-server restore` geschlossen hat, bevor ein Passwort gesetzt war.

## Siehe auch

- [Server installieren](/Zettel/server/installieren/): Container starten und das Protokoll lesen
- [Geräte koppeln und verwalten](/Zettel/server/geraete-koppeln/): Handy und Desktop-App mit dem Server verbinden
- [Backup und Umzug](/Zettel/server/backup-und-umzug/): Backup einspielen, Datenbestand umziehen
- [Erreichbarkeit: Heimnetz, VPN, Reverse Proxy](/Zettel/server/netzwerk/): Adresse, unter der Geräte den Server erreichen
- [Sicherheit](/Zettel/recht/sicherheit/): Sicherheitsentscheidungen im Überblick
