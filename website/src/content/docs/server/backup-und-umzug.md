---
title: Backup und Umzug
description: Wie der Zettel Server Backups macht, wie du sie einspielst und wie dein Datenbestand zwischen Desktop-App und Server umzieht.
sidebar:
  order: 6
---

Der Zettel Server sichert seinen Datenbestand selbst. Mit einem Backup ziehst du außerdem Datenbestand und Belege zwischen Desktop-App und Server um, in beide Richtungen. Diese Seite beschreibt beides.

## Backup

Der Server macht Backups seines Datenbestands im Format der Desktop-App: eine ZIP-Datei mit der Datenbank und den Belegen, im Ordner `documents/Backups`. Ein Backup der Desktop-App lässt sich auf dem Server einspielen und umgekehrt, auch ein verschlüsseltes (mit seinem Passwort). In der Verwaltung im Browser (Backups) erstellst du eines, lädst es herunter, lädst eines hoch und spielst es ein; dasselbe geht auf der Kommandozeile.

**Automatisch:** Der Server schaut beim Start und dann jede Stunde, ob ein Backup fällig ist, und legt es als `auto-mon.zip` … `auto-sun.zip` ab, je Wochentag eine Datei; die nächste Woche überschreibt sie, es bleiben also sieben Stände. Wie oft, bestimmt die Einstellung „Auto-Backup“ (in der Desktop-App unter **Einstellungen → Daten und Backup**, in Tagen), die im Datenbestand des Servers steht. Eine mit dem Server verbundene Desktop-App zeigt sie nicht und ändert sie nicht (verbunden steht dort nur, dass der Server nach seinem eigenen Zeitplan sichert); sie kommt mit einem Backup mit, das du auf dem Server einspielst. Steht sie auf 0, so wie sie anfangs ist, macht der Server **täglich** eins. Abschalten: `zettel-server serve … --no-auto-backup`. Die Backups sind nicht verschlüsselt und liegen im Datenverzeichnis, das nur der Benutzer des Servers lesen darf; sie belegen so viel Platz wie Datenbank und Belege zusammen, siebenmal.

**Von Hand:** In der Verwaltung unter Backups („Backup jetzt erstellen“, „Herunterladen“, Wiederherstellen). Auf der Kommandozeile, im Container mit `docker compose exec zettel` davor:

```
zettel-server backups --data <Datenverzeichnis>
zettel-server backup --data <Datenverzeichnis>
zettel-server restore --data <Datenverzeichnis> --file <Backup aus dem Backup-Ordner | Pfad>
```

`backups` listet die Dateien, `backup` legt jetzt eine als `manual-<Zeit>.zip` an. Die Verwaltung im Browser spielt über denselben Ablauf ein wie `restore`; sie verlangt dafür zusätzlich das Passwort der Verwaltung und, bei einem verschlüsselten Backup, das des Backups. `restore` ersetzt den **ganzen Datenbestand** durch das Backup (`--file`: der Name aus `backups` oder ein Pfad; ein verschlüsseltes Backup braucht sein Passwort in der Umgebungsvariable `ZETTEL_BACKUP_PASSWORD`).

Das läuft bei laufendem Server: Er hält Anfragen mit einer Meldung an (Handy und Desktop-App versuchen es später noch einmal), prüft das Backup und bringt es auf das Schema dieses Servers, sichert den jetzigen Stand als `pre-restore-<Zeit>.zip`, tauscht die Datenbank (die bisherige bleibt als `zettel.db.bak` daneben) und die Belege und nimmt dann wieder Anfragen an. Der Befehl wartet, bis der Server fertig ist, auch wenn das bei vielen Belegen dauert.

Wird der Server mittendrin beendet, spielt der nächste Start das Backup fertig ein, sofern der Stand davor schon gesichert war; sonst verwirft er die Vorbereitung (steht im Protokoll), und der Datenbestand bleibt, wie er war. Scheitert das Einspielen beim Start (etwa weil ein anderes Programm `zettel.db` geöffnet hält), verwirft er die Vorbereitung ebenfalls und startet mit dem vorhandenen Datenbestand; ein späterer Start spielt das alte Backup also nicht über das, was inzwischen dazukam. Dann `restore` noch einmal aufrufen.

Geräte bleiben gekoppelt, denn `state/` gehört nicht zum Backup. Ein Backup, das neuer ist als dieser Server, wird abgelehnt; dann zuerst den Server aktualisieren.

Danach nennt `restore` das Schema des Backups, legt ein Backup, das du als Pfad angegeben hast, zuerst als `import-<Zeit>.zip` in den Backup-Ordner und spielt es von dort ein (`zettel-host` liest ein Backup nur aus dem Datenbestand) und prüft die Siegel der Rechnungen (siehe Umzug).

Lehnt der Server das Backup ab oder scheitert das Einspielen, bevor der Datenbestand ersetzt ist, entfernt er die Kopie wieder; ist er ersetzt, bleibt sie, auch wenn danach etwas scheitert. Wird der Server beendet, bevor der Stand davor gesichert ist, bleibt die Kopie in der Liste, obwohl der nächste Start die Vorbereitung verwirft; dann darfst du sie löschen.

Scheitert die Kopie selbst (etwa bei voller Platte), steht eine Warnung im Protokoll und in der Ausgabe von `restore`, und der Server liest das Backup dort, wo es liegt; das gelingt nur, wenn es im Datenbestand liegt (Dokumente oder `cache/`), sonst lehnt er es ab und nennt beide Gründe. Ein Link im Backup-Ordner, der nach außerhalb zeigt, gilt als außerhalb: `restore` lehnt ihn ab (422).

Eine verbundene Desktop-App legt vor dem Löschen im Gefahrenbereich ihr Sicherheits-Backup hier als `pre-wipe-<Zeit>.zip` an (in der Liste als „andere“); gelingt das nicht, löscht sie nichts. `manual-`, `pre-restore-`, `pre-wipe-` und `import-` löscht niemand für dich.

**Vor einem Update:** Bereitet der Server sich auf ein Update vor (`zettel-server update-prepare --data <Datenverzeichnis> --to <Version>`, später der Selbst-Update-Dienst), schreibt er zuerst ein Pflicht-Backup `pre-update-<Version>-<Zeit>.zip` (in der Liste „vor einem Update“, in der Verwaltung „Vor Update“). Es ist kein Wochentags-Slot, die Rotation des automatischen Backups überschreibt es nie. Der Server räumt sie nicht von selbst weg; wenn der Selbst-Update-Dienst ein Update abgeschlossen hat, behält er die zwei neuesten davon. Dazu hält der Server in dieser Zeit alle Geräte mit „wird gerade aktualisiert“ (Handy und Desktop-App versuchen es später noch einmal) und legt unter `update-snapshots/` im Datenverzeichnis eine rohe Kopie von `zettel.db` und `state/` ab (nie von `documents/`): der Weg zurück, den `zettel-server update-rollback` bei gestopptem Server nutzt. Er braucht dafür freien Platz von etwa dem 1,1-Fachen von Datenbank und Belegen plus der Datenbank und 512 MB, sonst lehnt er ab, bevor er etwas ändert.

Nach `update-prepare` bleibt der Server so, bis er ersetzt oder neu gestartet wird. Ein Neustart bricht das Update ab: Der Server läuft danach wie zuvor, und die Kopie unter `update-snapshots/` wird in `stale-pre-<Version>-<Zeit>` umbenannt, damit kein späteres Zurückrollen auf einen veralteten Stand springt. In der Wartung bleiben Lesen, Anmelden und Abmelden in der Verwaltung offen; was Einstellungen des Servers schreibt (Geräte sperren, entfernen oder umbenennen, Passwort, Name und Adresse), antwortet „wird gerade aktualisiert“, sonst würde ein Zurückrollen die Änderung still rückgängig machen. `zettel-server update-rollback` läuft nur bei gestopptem Server und bricht sonst ab. Die Ordner `failed-<Zeit>` (was ein zurückgerolltes Update hinterlassen hat) und `stale-pre-…` unter `update-snapshots/` räumt der Server nicht von selbst auf; sie enthalten eine Datenbank und `state/` und lassen sich von Hand löschen, wenn sie nicht mehr gebraucht werden.

Im [Begleitbetrieb](/Zettel/server/aktualisieren/#begleitbetrieb-vorschau-nicht-unterstützt) (nicht unterstützt) macht und spielt die Desktop-App die Backups, der Server nicht.

Das Backup deckt Datenbank und Belege ab. Willst du den ganzen Server sichern, nimm das Datenverzeichnis:

- **Bei gestopptem Container:** das Verzeichnis kopieren, an einen getrennten Ort; bei einem Volume etwa mit `docker run --rm -v zettel-daten:/data -v "$PWD":/sicherung alpine tar czf /sicherung/zettel-daten.tgz -C /data .`. Liegen `zettel.db-wal` und `zettel.db-shm` neben der Datenbank, gehören sie dazu.
- **Im laufenden Betrieb:** Die Datenbank mit SQLite sichern statt die Datei zu kopieren, die gerade geschrieben wird: `sqlite3 <daten>/zettel.db ".backup '<Ziel>/zettel.db'"` (bequemer ist ein Backup des Servers). Dazu `documents/` und `state/` kopieren.
- **Was dazugehört, auch wenn `zettel-server backup` es nicht enthält:** `state/` mit Zertifikat, Geräten und dem Passwort der Verwaltung. Ohne sie bekommt ein wiederhergestellter Server ein neues Zertifikat, jedes Gerät muss neu gekoppelt werden, und es gibt kein Passwort mehr (dann hilft `admin-password`).
- **Schutz:** `state/tls/key.pem` ist der private Schlüssel des Servers, `state/devices.json` hält die Hashes der Geräte-Tokens, `state/admin-password.json` den Hash des Verwaltungspassworts. Ein Backup mit `state/` gehört deshalb verschlüsselt oder an einen Ort, auf den nur du zugreifst, wie die Geschäftsdaten selbst. `state/admin.json` entsteht bei jedem Start neu und braucht kein Backup, `state/admin-events.json` ist nur das Protokoll der Verwaltung.
- **[Begleitbetrieb](/Zettel/server/aktualisieren/#begleitbetrieb-vorschau-nicht-unterstützt) (nicht unterstützt):** Datenbank und Belege gehören dann der Desktop-App und sind Teil von deren Backup; hier sicherst du nur `state/`.

Die Aufbewahrungspflichten für Belege (siehe [Compliance](/Zettel/recht/compliance/)) gelten für das Datenverzeichnis wie für die Daten der Desktop-App.

## Umzug

Datenbestand und Belege ziehen mit einem Backup um, von der Desktop-App zum Server und zurück. Einen eigenen Weg über das Netz gibt es dafür nicht: Du trägst die ZIP-Datei selbst hinüber. Ziehe auf ein Programm desselben oder eines neueren Release um; ein Backup, dessen Datenbank neuer ist als das Programm, das es einspielt, wird abgelehnt, bevor sich etwas ändert.

### Von der Desktop-App zum Server

Bei einem neuen Server geht es im Browser: Schritt 3 der [Einrichtung im Browser](/Zettel/server/einrichten/#einrichtung-im-browser) nimmt die ZIP-Datei an und spielt sie ein; die Schritte 2 und 3 unten entfallen. Bei einem Server, dessen Einrichtung abgeschlossen ist, nimmt die [Verwaltung im Browser](/Zettel/server/einrichten/#verwaltung-im-browser) sie an (**Backups** → ZIP-Datei hochladen → Wiederherstellen, mit dem Passwort der Verwaltung); auch dann entfallen die Schritte 2 und 3 unten.

1. Wähle in der Desktop-App unter **Einstellungen → Daten und Backup** „Backup erstellen“. Verschlüsseln geht, das Passwort brauchst du beim Einspielen.
2. Kopiere die ZIP-Datei auf die Maschine des Servers. Der Server liest sie mit den Rechten seines Benutzers. Im Container kopierst du sie hinein und gibst sie dem Benutzer des Servers. Welche Befehle gelten, hängt davon ab, wie du den Server gestartet hast:
   - **Mit Docker Compose** (im Ordner mit der `compose.yml`; der Dienst heißt `zettel`): `docker compose cp umzug.zip zettel:/data/umzug.zip`, dann `docker compose exec -u 0 zettel chown 10001 /data/umzug.zip`.
   - **Mit `docker run --name zettel`** (siehe [Mit docker run](/Zettel/server/installieren/#mit-docker-run)): `docker cp umzug.zip zettel:/data/umzug.zip`, dann `docker exec -u 0 zettel chown 10001 /data/umzug.zip`.
3. Spiele sie bei laufendem Server ein (verschlüsselt mit dem Passwort in `ZETTEL_BACKUP_PASSWORD`):

   ```
   zettel-server restore --data <Datenverzeichnis> --file <Pfad zur ZIP-Datei>
   ```

   Im Container mit Compose: `docker compose exec zettel zettel-server restore --data /data --file /data/umzug.zip`; mit `docker run`: `docker exec zettel zettel-server restore --data /data --file /data/umzug.zip` (verschlüsselt jeweils mit `-e ZETTEL_BACKUP_PASSWORD=…` nach `exec`). Der Server ersetzt seinen Datenbestand wie unter Backup beschrieben und sichert den bisherigen als `pre-restore-<Zeit>.zip`. Die ZIP-Datei legt er zusätzlich als `import-<Zeit>.zip` in seinen Backup-Ordner (in `backups` als „eingespielt“); die Datei, die du hinübergetragen hast, kannst du danach löschen.
4. Lies die Ausgabe, etwa:

   ```
   Wiederhergestellt: /data/umzug.zip
   Im Backup-Ordner abgelegt als: import-2026-12-07_12-00-00.zip
   Schema: Backup 52, auf 54 gebracht.
   Der Stand davor liegt als Backup bereit: /data/documents/Backups/pre-restore-2026-12-07_12-00-00.zip
   Integritätsprüfung: ohne Befund (48 Siegel, 48 versiegelte Rechnungen).
   ```

5. Die Desktop-App behält ihren Datenbestand. Arbeite nach dem Umzug nur noch auf einer Seite, sonst laufen die beiden Bestände auseinander (und die Nummernkreise vergeben Rechnungsnummern doppelt). Um in der App auf dem Server weiterzuarbeiten, koppelst du sie unter **Einstellungen → Zettel Server** und wählst „Verbunden“; die lokale Datenbank bleibt unverändert und erscheint nach dem Zurückwechseln wieder.

### Vom Server zur Desktop-App

1. Wähle in der Verwaltung unter Backups „Backup jetzt erstellen“ und „Herunterladen“. Auf der Kommandozeile geht es mit `zettel-server backup --data <Datenverzeichnis>` (im Container mit Compose `docker compose exec zettel zettel-server backup --data /data`, mit `docker run` `docker exec zettel zettel-server backup --data /data`); die Datei liegt dann als `manual-<Zeit>.zip` in `documents/Backups`. Ein automatisches Backup (`auto-…zip`) geht ebenso, wenn es frisch genug ist.
2. Bringe die Datei auf den Rechner der App: Der Download der Verwaltung liegt dort schon, aus dem Container kopierst du sie mit `docker compose cp zettel:/data/documents/Backups/<Datei> .` (Compose, im Ordner mit der `compose.yml`) bzw. `docker cp zettel:/data/documents/Backups/<Datei> .` (`docker run`).
3. Wähle in der Desktop-App, nicht mit dem Server verbunden, **Einstellungen → Daten und Backup** → „Backup auswählen…“, Umfang „Alles“ und „Wiederherstellen“, und starte die App neu. Beim Start spielt sie das Backup ein und bringt es auf ihr Schema; die bisherige Datenbank bleibt als `zettel.db.bak` daneben.
4. Wähle danach unter **Einstellungen → Daten und Backup** bei der Integritätsprüfung „Jetzt prüfen“. Die App prüft nach dem Einspielen nicht von selbst.

### Was geprüft wird

- **Schema:** Vor dem Einspielen liest Zettel das Schema der Datenbank im Backup selbst, nicht nur die Angabe im Manifest. Ist es neuer als das des Programms, bleibt alles, wie es war. Ein älteres bringt der Server vor dem Austausch auf sein Schema, die App beim Start; `restore` nennt beide Stände.
- **Siegel:** Nach dem Einspielen prüft der Server die Siegel der ausgestellten Rechnungen, dieselbe Prüfung wie „Jetzt prüfen“ in der App, und schreibt das Ergebnis in die Ausgabe und sein Protokoll (auch wenn er ein unterbrochenes Einspielen beim Start beendet). Findet sie Fehler oder kann sie nicht laufen, endet `restore` mit dem Exitcode 2; der Datenbestand ist trotzdem eingespielt, und der Stand davor liegt als `pre-restore-…zip` bereit. Der Umzug ändert keine versiegelte Angabe einer Rechnung. Ein Befund heißt also, dass das Backup schon so war; die Rechnungen, die die Prüfung nennt, siehst du dir dann in der Quelle an. „Noch nicht versiegelt“ ist ein Hinweis, kein Fehler. Solche Rechnungen versiegelt die Desktop-App bei jedem Start: lokal in ihrer eigenen Datenbank, mit dem Server verbunden auf dem Server, sobald die Verbindung steht. Der Server selbst versiegelt nichts nach; ohne verbundene Desktop-App bleiben sie unversiegelt.
- **Belege:** Die Zeilen, die auf Dateien zeigen (PDFs von Rechnungen, Angeboten und Mahnungen, Belege von Ausgaben und Vorgängen, das Logo), zeigen danach auf die Kopien im Dokumente-Ordner der neuen Seite, auch wenn App und Server auf derselben Maschine laufen. Was fehlt oder auf dem Server außerhalb von `documents/` liegt, nennt der Server in der Ausgabe als „Hinweis:“; die App schreibt es nur in ihre Konsolenausgabe. Eine Zeile, deren Datei nicht unter dem Dokumente-Ordner des Backups lag (etwa ein PDF aus einem früheren Mandanten), stellt der Server immer auf die Kopie um, weil er nur Dateien unter `documents/` liest; die App nur, wenn die Datei am alten Ort fehlt. Jede umgestellte Zeile steht im Änderungsprotokoll als Änderung ihres Dateipfads, nach einem Umzug mit vielen Belegen also viele Einträge. Das ist der Umzug, keine Änderung eines Belegs; die Siegel betrifft es nicht, der Dateipfad ist nicht versiegelt.

### Was mitkommt

- die Datenbank mit Änderungsprotokoll und Siegeln;
- die Ordner `Rechnungen/`, `Angebote/`, `Mahnungen/`, `Eingangsrechnungen/`, `Vorgaenge/`, `Steuer/` (Übermittlungsprotokolle) und `Eingang/` (Belege, die auf das Erfassen warten);
- das Logo, als `Logo/<Dateiname>` im Dokumente-Ordner der neuen Seite;
- aus der Desktop-App auch PDFs außerhalb ihres Dokumente-Ordners, auf die eine Zeile zeigt (etwa von einem früheren Mandanten oder Cloud-Ordner). Der Server nimmt nur Dateien unter seinem `documents/` mit.

Nicht mit kommen der Ordner `Backups/`, `state/` des Servers (Geräte, Zertifikat, Passwort der Verwaltung) und die Merker der App außerhalb der Datenbank (Update-Kanal, Suchverlauf). Die App sichert den Datenbestand, der gerade aktiv ist (Standard, Sandbox oder ein eigener Mandant); ein anderer Mandant zieht mit seinem eigenen Backup um. Ein Backup einer Version vor 0.30 bringt weder Logo noch `Eingang/` mit und nennt seinen Dokumente-Ordner nicht; seine Zeilen stellt der Server um, wenn ihre Datei nicht unter seinem `documents/` liegt, die App, wenn sie fehlt.

## Siehe auch

- [Server einrichten und verwalten](/Zettel/server/einrichten/): Backups in der Verwaltung, Backup bei der Einrichtung einspielen
- [Desktop-App mit dem Server verbinden](/Zettel/server/desktop-verbinden/): Betriebsart wechseln
- [Backup in der Desktop-App](/Zettel/daten/backup/): Backup erstellen und wiederherstellen
- [Compliance](/Zettel/recht/compliance/): Aufbewahrungspflichten
