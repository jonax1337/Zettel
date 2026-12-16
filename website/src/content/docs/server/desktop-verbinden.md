---
title: Desktop-App mit dem Server verbinden
description: So koppelst du die Desktop-App mit deinem Zettel Server, wechselst zwischen lokal und verbunden und weißt, was bei Verbindungsproblemen passiert.
sidebar:
  order: 8
---

Die Desktop-App kann mit den Daten eines Zettel Servers arbeiten, den du selbst betreibst, statt mit Daten auf dem Rechner. Du richtest das unter **Einstellungen → Zettel Server** ein. Ohne Kopplung arbeitet die App lokal, und kein Teil davon spricht mit einem Server.

![Die Einstellungen im Bereich Zettel Server mit der Kopplung und der Betriebsart Lokal oder Verbunden.](../../../assets/screenshots/settings-server.png)

Voraussetzung ist ein laufender, [eingerichteter](/Zettel/server/einrichten/) Zettel Server. Server und Desktop-App müssen aus demselben Release stammen. Deshalb bietet die verbundene App nur Updates auf die Version des Servers an ([Updates](/Zettel/start/updates/#mit-dem-zettel-server-verbunden)).

## Die App koppeln

Du brauchst einen Kopplungslink für die Desktop-App. Die [Verwaltung des Servers im Browser](/Zettel/server/einrichten/#verwaltung-im-browser) erzeugt ihn unter „Koppeln“ (Link für die Desktop-App). Auf der Kommandozeile des Servers geht es mit `zettel-server pair --role desktop`, im Container mit `docker compose exec zettel` davor ([Geräte koppeln](/Zettel/server/geraete-koppeln/)). Der Code im Link gilt zehn Minuten und einmal.

1. Öffne **Einstellungen → Zettel Server**.
2. Füge im Abschnitt „Kopplung“ den Link in das Feld „Kopplungslink“ ein. Er beginnt mit `zettel://pair?`.
3. Gib im Feld „Name dieses Rechners“ einen Namen an, zum Beispiel „Büro-PC“. So erscheint der Rechner in der Geräteverwaltung des Servers.
4. Wähle „Koppeln“.

Fehlt der Link oder der Name, sagt dir das Formular: „Bitte den Kopplungslink einfügen.“ oder „Bitte einen Namen für diesen Rechner angeben.“ Gelingt die Kopplung, meldet Zettel „Mit dem Zettel Server gekoppelt“. Der Abschnitt zeigt dann „Gekoppelt mit“ und die Adresse des Servers, dazu Name, Version und Zeitzone des Servers.

:::note
Die Kopplung liegt im Schlüsselspeicher deines Betriebssystems, nicht in einer Datei der App. Ohne Schlüsselspeicher koppelt die App nicht.
:::

Mit „Server prüfen“ fragt Zettel den Server sofort. Läuft die App lokal, fragt sie den Server sonst nie von selbst, auch nicht beim Öffnen dieser Seite.

## Betriebsart wechseln

Im Abschnitt „Lokal oder verbunden“ wählst du die „Betriebsart“:

- **Lokal:** Die Daten liegen auf diesem Rechner.
- **Verbunden:** Die Daten liegen auf dem Zettel Server, und dieser Rechner legt keine Kopie des Datenbestands an. Mandanten und Sandbox gibt es dann nicht, und der Server sichert selbst.

So wechselst du:

1. Wähle die neue „Betriebsart“. Bis zum Koppeln ist „Verbunden“ nicht wählbar. Steht die Betriebsart auf „Verbunden“, obwohl die Kopplung fehlt, zeigt das Feld „Verbunden geht erst nach dem Koppeln.“
2. Wähle „Neu starten“. Das Feld sagt dazu: „Die Betriebsart wechselt beim Neustart.“
3. Bestätige im Dialog „Zettel neu starten?“ mit „Neu starten“. Zettel startet dann mit den Daten des Zettel Servers oder, beim Zurückwechseln, wieder mit den Daten auf diesem Rechner.

Die Daten auf diesem Rechner bleiben unverändert und erscheinen nach dem Zurückwechseln wieder. Beide Bestände gleichen sich nicht ab. Verbunden siehst du die Daten des Servers, nicht die auf deinem Rechner. Willst du bestehende Daten mitnehmen, ziehst du sie per Backup um; die Anleitung steht unter [Umzug](/Zettel/server/backup-und-umzug/#umzug). Arbeite danach nur noch auf einer Seite, sonst laufen die beiden Bestände auseinander.

## Arbeiten mit dem Server

Verbunden sieht die App fast aus wie sonst. Das ändert sich:

- **Seitenleiste:** Statt des Mandantenwechsels steht dort der Server mit seinem Zustand. Ein Klick öffnet **Einstellungen → Zettel Server**. Die Zustände heißen „Prüfe…“, „Verbunden“, „Nicht erreichbar“, „Gestört“, „Andere Version“, „Gesperrt“ und „Nicht gekoppelt“ (siehe [Wenn die Verbindung nicht steht](/Zettel/server/desktop-verbinden/#wenn-die-verbindung-nicht-steht)).
- **Mehrere Geräte:** Ändert ein anderes Gerät etwas, zum Beispiel ein Beleg vom Handy im Eingang, laden offene Listen neu. Dazu fragt die App den Server, welche Bereiche sich geändert haben. Das nennt nur Bereiche wie Rechnungen, Zeiten oder Eingang, keine Inhalte.
- **Dateien:** Wählst du eine Datei oder legst sie ab (Beleg, Kontoauszug, Abgabeprotokoll, Logo, Datei zum Prüfen), liest die App sie und lädt sie auf deinen Server hoch. Die Texterkennung eines Belegs läuft weiter auf deinem Rechner. Eine Datei darf bis 25 MB groß sein.
- **E-Rechnung prüfen:** Die Prüfung läuft auf dem Server, die Datei geht dorthin ([E-Rechnung prüfen](/Zettel/export/e-rechnung-pruefen/)).
- **ELSTER:** Eine Abgabe an ELSTER baut die App aus den Daten des Servers und sendet sie von diesem Rechner aus. Zertifikat und PIN bleiben hier.
- **Zeitzone:** Tagesgrenzen wie Fälligkeiten und Zeiträume richten sich nach dem Server. Rechnet er in einer anderen Zeitzone als dieser Rechner, zeigt Zettel den Hinweis „Andere Zeitzone als dieser Rechner“.

### Was verbunden nicht geht

- **Mandanten und Sandbox** gibt es nicht. Die Seitenleiste zeigt den Server statt des Mandantenwechsels, und der Abschnitt für die Sandbox fehlt unter **Einstellungen → Daten und Backup**.
- **Backup:** Unter **Einstellungen → Daten und Backup** steht verbunden nur: „Verbunden sichert der Zettel Server Datenbank und Belege selbst, nicht diese App.“ Automatische Backups macht der Server nach seinem eigenen Zeitplan (täglich, solange der Datenbestand des Servers keine andere Einstellung „Auto-Backup“ enthält; siehe [Backup](/Zettel/server/backup-und-umzug/#backup)), ein Backup von Hand, die Liste und die Wiederherstellung laufen auf dem Server ([Backup und Umzug](/Zettel/server/backup-und-umzug/#backup)). Auch das Sicherungs-Backup vor dem Löschen im **Gefahrenbereich** legt der Server an (`pre-wipe-…zip`, siehe [Backup](/Zettel/server/backup-und-umzug/#backup)).
- **Kommandozeile:** `zettel-cli` arbeitet nur mit der Datenbank dieses Rechners, nicht mit den Daten des Servers ([Kommandozeile](/Zettel/daten/kommandozeile/)).
- **Ohne Verbindung** arbeitet die verbundene App nicht. Sie sagt das deutlich und versucht es weiter. Einen Offline-Modus mit späterem Abgleich gibt es nicht.

## Wenn die Verbindung nicht steht

Ist die Verbindung nicht brauchbar, schickt Zettel nichts an den Server und legt einen Hinweis über die Seiten. Scheitert eine Aktion deshalb, beginnt ihre Fehlermeldung mit „Es wurde nichts an den Zettel Server gesendet.“, damit du weißt, dass nichts halb gespeichert wurde. Solange der Hinweis steht, lässt sich nichts speichern und nichts öffnen. Der Hinweis hat immer die Schaltfläche „Mit den Daten dieses Rechners neu starten“; sie wechselt zurück zur lokalen Betriebsart.

| Zustand | Hinweis | Was passiert |
|---|---|---|
| Nicht erreichbar | „Keine Verbindung zum Zettel Server“ | Zettel versucht es alle paar Sekunden von selbst. „Jetzt versuchen“ fragt sofort. |
| Gestört | „Der Zettel Server antwortet nicht wie erwartet“ | Zettel fragt nicht von selbst nach. „Erneut prüfen“ fragt einmal. |
| Andere Version | „Zettel muss auf die Version des Servers aktualisiert werden“ oder „Der Zettel Server muss aktualisiert werden“ | Zettel fragt jede Minute von selbst nach, ob beide wieder zusammenpassen. Ist der Server neuer, installiert **Auf v… aktualisieren** genau seine Version und startet Zettel neu. Ist der Server älter, aktualisierst du ihn ([Zettel Server aktualisieren](/Zettel/server/aktualisieren/)); die Schaltfläche **Anleitung: Zettel Server aktualisieren** öffnet die Anleitung. |
| Gesperrt | „Diese Desktop-App ist gesperrt“ | Siehe „Gesperrte Desktop-App“ unter der Tabelle. Darunter steht das Formular zum neuen Koppeln. |
| Nicht gekoppelt | „Zettel muss neu koppeln“ | Der Server kennt das Gerät nicht (mehr). Darunter steht das Formular zum Koppeln; einen Kopplungscode erzeugt `zettel-server pair --role desktop` am Server oder die Verwaltung im Browser. |

Sobald die Verbindung wieder steht, laden die Seiten neu, außer ein Formular enthält Eingaben, die du noch nicht gespeichert hast.

**Gestört** meldet zum Beispiel, wenn der Server im Begleitbetrieb läuft: „Im Begleitbetrieb arbeitet die Desktop-App direkt auf der Datenbank; verbinden kann sie sich nicht.“ Zettel bietet dann den Neustart mit den Daten dieses Rechners an. Der Begleitbetrieb wird nicht unterstützt ([Begleitbetrieb](/Zettel/server/aktualisieren/#begleitbetrieb-vorschau-nicht-unterstützt)).

**Gesperrte Desktop-App:** Die verbundene Desktop-App erreicht ihren Server dann nicht mehr und sagt das mit einem Hinweis über den Seiten (nichts wird gespeichert oder geöffnet). Sie fragt nicht von selbst nach, weil jede Anfrage eines gesperrten Geräts als Fehlversuch zählt; „Erneut prüfen“ fragt einmal. Mit „Entsperren“ in der Verwaltung oder `devices --unlock` geht sie ohne weiteres wieder; mit einem neuen Code kann sie auch neu koppeln. Ist der Server nur nicht erreichbar, versucht die App es alle paar Sekunden von selbst.

## Kopplung entfernen

1. Wähle unter **Einstellungen → Zettel Server** „Kopplung entfernen“.
2. Bestätige im Dialog „Kopplung entfernen?“ mit „Kopplung entfernen“.

Der Rechner vergisst die Kopplung mit dem Server. Um wieder zu koppeln, brauchst du einen neuen Kopplungscode vom Server. Dort bleibt das Gerät eingetragen, bis du es in der Verwaltung des Servers im Browser sperrst. Geräte sperren, umbenennen und entfernen geht nur dort, nicht in der Desktop-App. Entfernst du die Kopplung, während die App verbunden läuft, fragt Zettel nach dem Neustart, ab dem sie wieder mit den Daten auf diesem Rechner arbeitet. Koppeln geht danach wieder nach diesem Neustart.

## Siehe auch

- [Geräte koppeln und verwalten](/Zettel/server/geraete-koppeln/): Kopplungslink erzeugen, Geräte sperren und entsperren
- [Backup und Umzug](/Zettel/server/backup-und-umzug/): Datenbestand zwischen App und Server umziehen
- [Server aktualisieren](/Zettel/server/aktualisieren/): App und Server in derselben Version halten
- [Datenschutz](/Zettel/recht/datenschutz/): was verbunden an den Server geht
