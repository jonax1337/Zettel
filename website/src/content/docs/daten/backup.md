---
title: Backup und Wiederherstellung
description: Wie du deine Daten von Hand und automatisch sicherst, ein Backup verschlüsselst, wiederherstellst und die Integrität prüfst.
sidebar:
  order: 2
---

Deine Buchhaltung liegt in Zettel nur auf deinem Rechner. Geht er kaputt oder wird gestohlen, sind die Daten ohne Backup weg. Ein Backup ist eine ZIP-Datei mit deinem kompletten Stand, die du an einem sicheren Ort aufbewahrst und bei Bedarf wieder einspielst. Alles dazu findest du unter **Einstellungen → Daten und Backup**.

![Die Einstellungen im Bereich Daten und Backup mit Backup und Wiederherstellung, Auto-Backup und Integritätsprüfung.](../../../assets/screenshots/settings-data.png)

:::note
Arbeitest du in der Betriebsart „Verbunden“ mit einem Zettel Server, sichert der Server deine Daten, nicht diese App. Lies dazu den Abschnitt [Verbunden mit einem Zettel Server](#verbunden-mit-einem-zettel-server).
:::

## Was ein Backup enthält

Ein Backup sichert

- die Datenbank mit allen Kunden, Rechnungen, Ausgaben, Einstellungen, dem Änderungsprotokoll und den Rechnungssiegeln,
- alle PDFs und Belege: Rechnungen, Angebote, Mahnungen, Ausgaben, Vorgänge, Steuer-Dokumente und den Eingangsordner,
- dein Firmenlogo.

Nicht enthalten ist der Backup-Ordner selbst: Backups landen nicht wieder in Backups. Wo die Ordner liegen, steht unter [Speicherorte](/Zettel/daten/speicherorte/).

## Backup von Hand erstellen

1. Öffne **Einstellungen → Daten und Backup**.
2. Möchtest du das Backup verschlüsseln, setze den Haken bei „Backup verschlüsseln (AES-256-GCM)“ und gib das Passwort zweimal ein. Mehr dazu im Abschnitt [Verschlüsselte Backups](#verschlüsselte-backups).
3. Klicke auf „Backup erstellen“.
4. Wähle im Speichern-Dialog den Ordner. Zettel schlägt einen Dateinamen wie `zettel-backup-20260503-0915.zip` vor (Datum und Uhrzeit des Backups).
5. Zettel meldet „Backup gespeichert“ und nennt den Pfad der Datei.

Lege eine Kopie des Backups auf einem anderen Datenträger ab, zum Beispiel auf einer externen Festplatte, einem NAS oder in einem Cloud-Ordner deiner Wahl. Ein Backup, das nur auf dem Rechner liegt, schützt dich nicht vor einem Totalausfall. Zettel lädt nichts hoch: Wohin die Datei geht, entscheidest du.

:::tip
Mach vor einem Programm-Update ein aktuelles Backup. Als Faustregel nennt die Seite [GoBD und Aufbewahrung](/Zettel/recht/gobd/#aufbewahrungsfristen) zwei verschlüsselte Backups pro Jahr auf einem externen Medium, zusätzlich eines in der Cloud nach deiner Wahl.
:::

## Automatisches Backup

Zettel kann beim Start der App selbst ein Backup anlegen.

1. Öffne **Einstellungen → Daten und Backup**.
2. Wähle im Abschnitt „Auto-Backup“ unter „Intervall“ einen Rhythmus: „Aus (Standard)“, „Täglich“, „Alle 3 Tage“, „Wöchentlich (empfohlen)“, „Alle 2 Wochen“ oder „Monatlich“.
3. Die Auswahl wirkt sofort. Zettel meldet „Auto-Backup gespeichert“.

Eine frische Installation startet mit „Aus (Standard)“. Schalte das Auto-Backup deshalb selbst ein.

So arbeitet es:

- Zettel prüft beim Start der App, ob das letzte automatische Backup länger her ist als das Intervall, und legt dann ein neues an.
- Die Datei heißt `auto-<Wochentag>.zip`. Es gibt höchstens sieben Dateien, eine pro Wochentag. Das neue Backup überschreibt die Datei des heutigen Wochentags. Wie weit du zurückgehen kannst, hängt vom Rhythmus ab: Bei „Täglich“ liegen bis zu sieben Stände der letzten Woche bereit. Bei „Wöchentlich“ ersetzt jedes Backup den Stand der Vorwoche, solange es immer am selben Wochentag läuft. Willst du ältere Stände behalten, kopiere die Dateien vorher weg.
- Das automatische Backup ist unverschlüsselt. Brauchst du ein verschlüsseltes oder ein externes Backup, erstelle es von Hand.
- Es liegt im Ordner `Backups` deines Dokumente-Ordners, bei einem eigenen Mandanten im Dokumente-Ordner dieses Mandanten (siehe [Speicherorte](/Zettel/daten/speicherorte/)). Ist der Dokumente-Ordner nicht erreichbar, zum Beispiel weil OneDrive offline ist, legt Zettel das Backup im Ordner `Backups` des App-Daten-Ordners ab. Der volle Pfad steht auf der Seite direkt unter „Auto-Backup“.
- „Letzte Ausführung“ zeigt, wann das letzte Backup lief. Ist ein Backup fehlgeschlagen, steht dort „Letzter Fehlversuch am …“ mit der Fehlermeldung.
- In der Sandbox läuft kein automatisches Backup.

## Verschlüsselte Backups

Mit „Backup verschlüsseln (AES-256-GCM)“ schützt du die ZIP-Datei mit einem Passwort. Das Passwort braucht mindestens 8 Zeichen, und du musst es im zweiten Feld „Passwort bestätigen“ wiederholen. Zettel meldet „Passwort zu kurz“ oder „Passwörter stimmen nicht überein“, bevor es etwas speichert.

:::caution
Zettel speichert das Passwort nirgends. Ohne das Passwort lässt sich das Backup nicht wiederherstellen. Bewahre es getrennt vom Rechner auf, zum Beispiel in einem Passwortmanager.
:::

## Backup wiederherstellen

1. Klicke auf „Backup auswählen…“ und wähle die ZIP-Datei. Zettel zeigt sie als „Quelle“ an.
2. Wähle unter „Was wiederherstellen?“ entweder „Alles“ oder „Nur Kunden“.
3. Klicke auf „Wiederherstellen“ und bestätige die Rückfrage. Mit „Abbrechen“ brichst du ab, bevor etwas passiert.
4. Ist das Backup verschlüsselt, meldet Zettel jetzt „Passwort erforderlich“ und zeigt das Feld „Passwort des Backups“. Gib das Passwort ein und starte die Wiederherstellung noch einmal.

Die beiden Umfänge verhalten sich sehr verschieden.

### Vollständig wiederherstellen

„Alles“ ersetzt die gesamte Datenbank und alle PDFs durch den Stand des Backups. Zettel spielt das Backup erst beim nächsten Start der App ein: Es meldet „Wiederherstellung vorbereitet“ und bietet „Jetzt neu starten“ an.

Die bisherige Datenbank bleibt im selben Ordner wie die Datenbank als `zettel.db.bak` liegen (bei einem eigenen Mandanten heißt sie `<Name>.db.bak`). Zettel überschreibt diese Datei erst bei der nächsten vollständigen Wiederherstellung. Ein weiteres Sicherheits-Backup legt die vollständige Wiederherstellung nicht an.

Das Änderungsprotokoll und die Rechnungssiegel kommen dabei aus dem Backup. Die Pfade der Belege und des Logos stellt Zettel auf den Dokumente-Ordner des Rechners um, auf dem du wiederherstellst. So lässt sich ein Backup auch auf einem anderen Rechner einspielen.

:::caution
Alles, was nach dem Backup entstanden ist, geht verloren. Auch die Nummernzähler stehen danach auf dem Stand des Backups: Nummern, die du nach dem Backup vergeben hast, kann Zettel erneut vergeben. Prüfe danach deine Belege und passe die Zähler gegebenenfalls unter [Einstellungen → Belege und Nummern](/Zettel/daten/einstellungen/#belege-und-nummern) an.
:::

Ein Backup, dessen Datenbank neuer ist als deine App, lehnt Zettel ab. Aktualisiere in diesem Fall zuerst die App.

### Nur Kunden wiederherstellen

„Nur Kunden“ übernimmt allein die Kundenstammdaten aus dem Backup und wirkt sofort, ohne Neustart. Vorher legt Zettel automatisch ein Sicherheits-Backup `pre-restore-…zip` im Backup-Ordner an. Danach meldet es „Kunden wiederhergestellt“ und nennt den Pfad des Sicherheits-Backups.

Beachte dabei:

- Änderungen an Kunden seit dem Backup gehen verloren.
- Kunden, die du nach dem Backup angelegt hast und auf die nichts verweist, entfernt Zettel.
- Zettel bricht ab, wenn danach Rechnungen, Angebote, Vorlagen oder Projekte auf einen Kunden zeigen würden, der im Backup fehlt oder dort ein anderer ist. Es ändert dann nichts.
- Ausgestellte Rechnungen behalten den Kundenstand, mit dem du sie ausgestellt hast.
- Im Änderungsprotokoll steht ein Eintrag `restore`. Protokoll und Siegel bleiben sonst unverändert.

Rechnungen, Ausgaben, Bankumsätze, Meldungen und Einstellungen lassen sich nicht einzeln wiederherstellen. Sie hängen steuerlich zusammen und gehen gemeinsam in die Zahlen vergangener Zeiträume ein. Dafür brauchst du „Alles“.

:::tip
Teste ein Backup, bevor du es brauchst. Die Vorlage der [Verfahrensdokumentation](/Zettel/recht/verfahrensdokumentation/) sieht vor, ein Backup regelmäßig testweise wiederherzustellen, am besten im Testmodus (siehe [Mandanten und Sandbox](/Zettel/daten/mandanten-und-sandbox/)).
:::

## Integritätsprüfung

Zettel schreibt jede Änderung an Rechnungen und anderen Belegen in ein Änderungsprotokoll und versiegelt ausgestellte Rechnungen in einer Kette von Prüfsummen (SHA-256). Die Integritätsprüfung vergleicht jede Rechnung mit ihrem Siegel.

1. Öffne **Einstellungen → Daten und Backup** und gehe zu „Integritätsprüfung (GoBD)“.
2. Klicke auf „Jetzt prüfen“.
3. Ist alles in Ordnung, steht dort „Kette intakt“ mit der Zahl der Siegel und Rechnungen. Sonst nennt Zettel die Zahl der Auffälligkeiten und listet die betroffenen Rechnungen auf. Ein Klick auf die Rechnungsnummer öffnet die Rechnung. Zusätzliche „Hinweise“ sind keine Fehler.

Die Prüfung ist ein technischer Nachweis, keine Zertifizierung. Sie schützt nicht vor gezielter Manipulation der Datenbank. Was Zettel zur GoBD beiträgt und was nicht, steht auf der Seite [GoBD](/Zettel/recht/gobd/).

Führe die Prüfung am besten nach einer vollständigen Wiederherstellung und nach einem Update aus.

## Änderungsprotokoll exportieren

Das Änderungsprotokoll hält fest, wann sich welcher Wert geändert hat (alter und neuer Wert). Es lässt sich nicht ändern oder löschen. Für deinen Steuerberater oder eine Betriebsprüfung exportierst du es als Tabelle:

1. Gehe zu „Integritätsprüfung (GoBD)“.
2. Klicke auf „Änderungsprotokoll exportieren (CSV)“.
3. Wähle den Speicherort. Zettel schlägt `Zettel_Aenderungsprotokoll_<Datum>.csv` vor und meldet „Änderungsprotokoll exportiert“.

Auf derselben Seite erzeugst du mit „Verfahrensdokumentation erzeugen“ die vorausgefüllte [Verfahrensdokumentation](/Zettel/recht/verfahrensdokumentation/).

## Verbunden mit einem Zettel Server

In der Betriebsart „Verbunden“ liegen Datenbank und Belege auf dem Server. Der Server legt Backups nach seinem eigenen Zeitplan im Ordner `documents/Backups/` seines Datenverzeichnisses an. Die Schaltflächen für Backup und Wiederherstellung und der Abschnitt „Auto-Backup“ erscheinen in der App deshalb nicht. Der Abschnitt „Backup und Wiederherstellung“ zeigt nur den Hinweis, dass der Server sichert.

Ein Backup von Hand, die Liste der Backups und die Wiederherstellung laufen auf dem Server: in seiner Verwaltung im Browser unter „Backups“ oder auf der Kommandozeile des Servers mit `zettel-server backup`, `zettel-server backups` und `zettel-server restore`. Die Integritätsprüfung, der Export des Änderungsprotokolls und die Verfahrensdokumentation bleiben in der App verfügbar. Einzelheiten stehen unter [Backup und Umzug](/Zettel/server/backup-und-umzug/) und [Desktop-App verbinden](/Zettel/server/desktop-verbinden/).

## Grenzen

- Zettel lädt keine Backups in eine Cloud hoch. Die Verantwortung für Aufbewahrung und Sicherung liegt bei dir.
- Backups schützen nur, solange sie lesbar bleiben. Wie lange du Belege aufbewahren musst, steht auf der Seite [GoBD und Aufbewahrung](/Zettel/recht/gobd/#aufbewahrungsfristen).
- Die Datenbank des lokalen Bestands und der Bestand auf einem Zettel Server gleichen sich nicht ab. Ein Datenbestand zieht per Backup um.

## Siehe auch

- [Einstellungen im Überblick](/Zettel/daten/einstellungen/)
- [Speicherorte](/Zettel/daten/speicherorte/)
- [Mandanten und Sandbox](/Zettel/daten/mandanten-und-sandbox/)
- [GoBD](/Zettel/recht/gobd/)
- [Backup und Umzug beim Zettel Server](/Zettel/server/backup-und-umzug/)
