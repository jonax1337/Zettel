---
title: Kommandozeile (zettel-cli)
description: Rechnungen, Angebote, Mahnungen und Kunden per Terminal und Skript bedienen, mit allen Befehlen, JSON-Ausgabe und sicheren Wiederholungen.
sidebar:
  order: 5
---

Mit der Kommandozeile bedienst du dieselben Daten wie in der App per Terminal: Kunden anlegen, Rechnungen erstellen und ausstellen, PDFs erzeugen, Zahlungen verbuchen, Angebote und Mahnungen verwalten. Das hilft bei Automatisierung, zum Beispiel mit Skripten, Cron-Jobs oder KI-Agenten. Die Kommandozeile heißt `zettel-cli` und kommt mit der App. Du brauchst sie nicht für den normalen Betrieb.

:::caution
Die Kommandozeile arbeitet direkt in der Datenbank. Schreibe nicht gleichzeitig mit der laufenden App (siehe [Nicht parallel zur App schreiben](#nicht-parallel-zur-app-schreiben)).
:::

## Wo die Kommandozeile liegt

Der Installer liefert `zettel-cli` mit. Sie ist ein eigenständiges Programm und findet den PDF-Dienst der Installation selbst. **Einstellungen → Daten und Backup** zeigt im Abschnitt „Kommandozeile“ den Pfad zum Programm. Mit „Kopieren“ legst du ihn in die Zwischenablage.

| Plattform | So rufst du sie auf |
|---|---|
| Linux (`.deb`) | `zettel-cli`. Das Paket legt einen Verweis unter `/usr/bin` an, beim Entfernen des Pakets verschwindet er |
| Windows, macOS | mit dem vollen Pfad aus den Einstellungen. Es gibt keinen Eintrag im Suchpfad (PATH) |
| Linux (selbst gebautes AppImage) | gar nicht. Zettel liefert kein AppImage. In einem selbst gebauten fehlt der Abschnitt „Kommandozeile“ in den Einstellungen, weil sich das AppImage bei jedem Start unter einem neuen Pfad in `/tmp` einhängt |

Unter Windows und macOS setzt du den Pfad in Anführungszeichen, wenn er Leerzeichen enthält. Die Beispiele auf dieser Seite schreiben `zettel-cli`; setze dort deinen Pfad ein.

## Erste Schritte

1. Prüfe mit `zettel-cli status`, welche Datenbank die Kommandozeile öffnet. Die Ausgabe zeigt den Pfad der Datenbank, das Schema, ob die Sandbox aktiv ist, die Zahl der Rechnungen und Kunden und den PDF-Dienst. Sie nennt auch, ob die Kommandozeile zur Datenbank passt (siehe [Schema-Schutz](#schema-schutz)). `status` ist der einzige Befehl, der auch bei einer unpassenden Datenbank läuft.
2. Rufe `zettel-cli -h` auf. Die Hilfe fasst Befehle, Formate und Wiederholungsregeln zusammen.
3. Mit `zettel-cli --version` siehst du, welches Datenbank-Schema die Kommandozeile erwartet.

## Welche Datenbank die Kommandozeile nimmt

Die Kommandozeile wählt die Datenbank wie die App (im Code: `src-tauri/src/tenants.rs`):

1. Ist die [Sandbox](/Zettel/daten/mandanten-und-sandbox/) aktiv, arbeitet sie mit der Sandbox-Datenbank.
2. Sonst nimmt sie den aktiven [Mandanten](/Zettel/daten/mandanten-und-sandbox/).
3. Sonst nimmt sie die Standard-Datenbank `zettel.db`.

Sie liest dafür bei jedem Aufruf nach, was für den nächsten Start der App gilt. Hast du in der App gerade Mandant oder Sandbox gewechselt und Zettel noch nicht neu gestartet, arbeitet die Kommandozeile also schon mit dem neuen Datenbestand. Wo die Dateien liegen, steht unter [Speicherorte](/Zettel/daten/speicherorte/). Unter Linux liegen die eingebauten Datenbanken in `~/.config/digital.laux.zettel/`, `sandbox.flag` und `tenants.json` in `~/.local/share/digital.laux.zettel/`.

### Mit der App im Modus „Verbunden“

Die Kommandozeile öffnet immer eine lokale Datenbank und spricht nie mit einem Zettel Server. Welche Betriebsart die App gerade hat, liest sie nicht. Arbeitet die App in der Betriebsart „Verbunden“ (**Einstellungen → Zettel Server**), liegen ihre Daten auf dem Server. Dann gilt:

- Die Kommandozeile sieht die Daten der verbundenen App nicht und ändert sie nicht. Sie arbeitet mit dem lokalen Bestand, der während der Verbindung unverändert daliegt.
- Was die Kommandozeile dort anlegt, erscheint in der verbundenen App nicht. Außerdem kann ihr lokaler Nummernkreis Nummern vergeben, die der Server schon hat.
- Die App bringt die lokale Datenbank nur auf den neuen Stand, wenn sie lokal läuft. Nach einem Update, solange die App verbunden ist, bricht die Kommandozeile deshalb mit einem Schema-Unterschied ab, bis du die App einmal lokal gestartet hast.
- Eine Kommandozeile für den Zettel Server gibt es noch nicht.

Die Einstellungen zeigen das ebenfalls: Verbunden steht dort, dass die Kommandozeile nur mit der Datenbank dieses Rechners arbeitet.

### Nicht parallel zur App schreiben

Die Datenbank erlaubt immer nur einen schreibenden Zugriff gleichzeitig. Schreibe daher nicht mit der Kommandozeile, während die App läuft und selbst schreibt. Lesende Befehle wie `customers` oder `invoices` sind unproblematisch. Ein [Zettel Server](/Zettel/server/ueberblick/) im Begleitbetrieb (Vorschau, nicht unterstützt) auf derselben Datei gibt sie nach jedem Aufruf frei. Die Kommandozeile wartet dann höchstens kurz.

## Die Befehle

Alle Befehle haben die Form `zettel-cli <Befehl> [Optionen]`. Wo ein Befehl eine `<id>` verlangt, meinst du die interne Nummer (ID) des Datensatzes aus den Listen oder aus `…:create`, **nicht** die Dokumentnummer. Rechnungsentwürfe haben noch keine Nummer und erscheinen als „Entwurf #abcd“. Angebote und Mahnungen bekommen ihre Nummer sofort.

### Übersicht aller Befehle

Eckige Klammern stehen für optionale Angaben, „Sidecar“ ist der PDF-Dienst der Installation. Zu den Befehlen gibt es weiter unten Beispiele.

```
zettel-cli status                          # DB, Schema (Ist/Soll), Sandbox, Sidecar
zettel-cli customers                       # Kunden listen
zettel-cli customer:create --name "ACME GmbH" [--city ..] [--leitweg-id ..]  # Nummer K-NNNN
zettel-cli invoices [--status X] [--year N] [--overdue]
zettel-cli invoice:show <id>
zettel-cli invoice:create --customer "ITGG Berlin e.V." \
    --items "IT-Vor-Ort-Service|2|Std|90|0;Remote-Support|1.5|Std|90|0" \
    [--issue-date 2026-08-27] [--issue] [--pdf]
zettel-cli invoice:issue <id>              # Nummer ziehen (lazy) + Rechnung versiegeln
zettel-cli invoice:pdf <id>                # PDF via Sidecar
zettel-cli invoice:xrechnung <id>          # XRechnung (CII) als .xml neben dem PDF
zettel-cli invoice:paid <id>               # bezahlt + Payment-Eintrag
zettel-cli offers [--status X] [--year N]
zettel-cli offer:create --customer K-0001 --items "..." [--valid-until ..] [--pdf]
zettel-cli offer:show|send|accept|reject|pdf <id>
zettel-cli offer:convert <id>              # Rechnungsentwurf (ohne Zahlungsziel-Text, wie die App); zweiter Aufruf liefert denselben
zettel-cli reminders [--invoice <id>]
zettel-cli reminder:create --invoice <id> --level 1|2|3 [--fee 5,00] [--interest ..] [--pdf]
zettel-cli reminder:send|pdf <id>
zettel-cli stats                           # Umsatz / offene Posten
zettel-cli --version                       # erwartetes DB-Schema
```

### Kunden

```
zettel-cli customers
zettel-cli customer:create --name "ACME GmbH" --city Berlin
```

`customer:create` vergibt die Kundennummer `K-NNNN` automatisch. Pflicht ist nur `--name`. Optional gibst du an: `--number` (eigene, eindeutige Kundennummer statt `K-NNNN`), `--contact-person`, `--street`, `--postal-code`, `--city`, `--country` (ISO-Code, Standard `DE`), `--email`, `--phone`, `--vat-id` (USt-IdNr.), `--leitweg-id` (für XRechnung), `--receives-xrechnung` und `--notes`.

### Rechnungen

```
zettel-cli invoices --status sent --year 2026
zettel-cli invoices --overdue
zettel-cli invoice:create --customer "ITGG Berlin e.V." \
    --items "IT-Vor-Ort-Service|2|Std|90|0;Remote-Support|1.5|Std|90|0" \
    --issue-date 2026-08-27 --issue --pdf
zettel-cli invoice:show 12
zettel-cli invoice:issue 12
zettel-cli invoice:pdf 12
zettel-cli invoice:xrechnung 12
zettel-cli invoice:paid 12
```

- `invoices` listet die neuesten zuerst. Filter: `--status` (`draft`, `sent`, `partial`, `paid`, `cancelled`), `--year` und `--overdue` (nur überfällige Rechnungen, die nicht durch eine Stornorechnung ausgeglichen sind; die JSON-Ausgabe enthält dann `reminderLevels`).
- `invoice:create` legt einen **Entwurf ohne Nummer** an. `--issue` stellt ihn gleich aus (zieht die Nummer), `--pdf` erzeugt zusätzlich das PDF und impliziert `--issue`.
- `invoice:issue` zieht die Rechnungsnummer und versiegelt die Rechnung. Ist sie schon ausgestellt, passiert nichts. Mit `--sent-at` setzt du das Versanddatum.
- `invoice:pdf` erzeugt das PDF. Ein Entwurf wird dafür vorher ausgestellt.
- `invoice:xrechnung` schreibt die XRechnung (CII, XML) als `<Rechnungsnummer>.xml` in denselben Ordner wie das PDF (siehe [XRechnung erzeugen](#xrechnung-erzeugen)).
- `invoice:paid` markiert die Rechnung als bezahlt und trägt den Restbetrag als Zahlung ein. `--paid-at` setzt das Zahlungsdatum. Es geht nur bei Status `sent` oder `partial`; ein Entwurf wird vorher ausgestellt. Bei `paid` oder `cancelled` bricht der Befehl ohne Änderung mit einem Fehler ab.

Weitere Optionen von `invoice:create` (die meisten gelten genauso für `offer:create`):

| Option | Bedeutung |
|---|---|
| `--customer` | Pflicht. ID, Kundennummer (`K-0001`) oder exakter Name |
| `--items` | Pflicht. Positionen, siehe [Positionen angeben](#positionen-angeben) |
| `--issue-date` | Rechnungsdatum. Standard: heute |
| `--due-date`, `--payment-terms` | Fälligkeitsdatum oder Zahlungsziel in Tagen. Standard: Zahlungsfrist aus den Einstellungen |
| `--delivery-date`, `--service-start`, `--service-end` | Lieferdatum oder Leistungszeitraum |
| `--reverse-charge` | `none` (Standard), `intra_eu` oder `third_country` |
| `--supply-kind` | `goods` oder `services` (Standard). Nur bei Reverse-Charge relevant |
| `--skonto-percent`, `--skonto-days`, `--no-skonto` | Skonto, siehe [Voreinstellungen und Fremdwährung](#voreinstellungen-und-fremdwährung) |
| `--pdf-language` | `de` oder `en` |
| `--currency`, `--exchange-rate` | Fremdwährung, siehe unten |
| `--notes` | Interne Notiz |

### Angebote

```
zettel-cli offers --status sent
zettel-cli offer:create --customer K-0001 --items "Konzept|1|Std|1200|19" --valid-until 2026-09-30 --pdf
zettel-cli offer:show 4
zettel-cli offer:send 4
zettel-cli offer:accept 4
zettel-cli offer:convert 4
```

- `offers` listet Angebote, neueste zuerst. Filter: `--status` (`draft`, `sent`, `accepted`, `rejected`, `expired`) und `--year`.
- `offer:create` legt einen Angebotsentwurf an. Die Nummer `AN-…` bekommt er sofort. Zusätzlich gibt es `--valid-until` (Standard: Ausstellung plus Gültigkeit aus den Einstellungen), `--intro-text` (Einleitungstext über den Positionen) und `--pdf`.
- `offer:send` markiert als gesendet (nur aus dem Entwurf), `offer:accept` als angenommen und `offer:reject` als abgelehnt (jeweils aus „gesendet“ oder aus dem Entwurf).
- `offer:convert` wandelt das Angebot in einen Rechnungsentwurf um, ohne Zahlungsziel-Text, wie die App. Das Angebot wird dabei „angenommen“. Ein zweiter Aufruf liefert denselben Entwurf. Mit `--payment-terms` setzt du das Zahlungsziel in Tagen.
- `offer:pdf` erzeugt das Angebots-PDF.

### Mahnungen

```
zettel-cli invoices --overdue
zettel-cli reminder:create --invoice 12 --level 1 --fee 5,00 --pdf
zettel-cli reminders --invoice 12
zettel-cli reminder:send 3
zettel-cli reminder:pdf 3
```

- `reminder:create` legt eine Mahnung zu einer offenen Rechnung an (Status `sent` oder `partial`) und vergibt die Nummer `MA-…` sofort. Für Stornorechnungen und per Storno ausgeglichene Rechnungen gibt es keine Mahnung. Die Forderung ist der offene Rest.
- `--level` ist Pflicht: `1` Zahlungserinnerung, `2` Mahnung, `3` Letzte Mahnung.
- `--fee` (Mahngebühr) und `--interest` (Verzugszinsen) gibst du in der Währung der Rechnung an. Ohne `--fee` gilt die Standardgebühr der Stufe (Stufe 1: 0,00 €, Stufe 2: 5,00 €, Stufe 3: 10,00 €), ohne `--interest` null. Weitere Optionen: `--issue-date`, `--due-date` (Standard: Ausstellung plus 14 Tage), `--body` (Text, Standard: der Standardtext der Stufe), `--notes` und `--pdf`. Diese Vorgaben gelten auch beim Anlegen einer Mahnung in der App. Einstellen lassen sie sich nicht, in der App änderst du Gebühr, Frist und Text je Mahnung.
- `reminder:send` markiert als gesendet (`--sent-at` setzt das Datum). `reminder:pdf` erzeugt das PDF.

### Kennzahlen

`zettel-cli stats` zeigt den Umsatz des laufenden Jahres und die offenen Forderungen.

### Typische Abläufe

- **Rechnung:** `customers`, dann `invoice:create`, `invoice:issue`, `invoice:pdf` und `invoice:paid`. Kurz: `invoice:create … --pdf`.
- **Angebot:** `offer:create`, `offer:send`, `offer:accept`, `offer:convert` (erzeugt einen Rechnungsentwurf).
- **Mahnung:** `invoices --overdue`, dann `reminder:create --invoice <id> --level 1`, dann `reminder:send` oder `reminder:pdf`.

### Positionen angeben

Positionen übergibst du mit `--items` in diesem Format. Mehrere Positionen trennst du mit `;`:

```
Beschreibung|Menge|Einheit|Einzelpreis-Euro[|MwSt%][|Langtext]
```

- Menge und Preis schreibst du mit Punkt oder Komma. Die Menge rundet Zettel auf höchstens vier Nachkommastellen.
- Lässt du die Einheit leer, gilt „Std“.
- **Die MwSt ist optional und steht ohne Angabe auf 0.** Für 19 % schreibst du ausdrücklich `19`. Bei Kleinunternehmer:innen und bei Reverse-Charge ist die MwSt 0.
- Datumsangaben schreibst du als `JJJJ-MM-TT`, `TT.MM.JJJJ` oder als Unix-Zeitstempel.
- Den Kunden gibst du mit `--customer` als ID, Kundennummer (`K-0001`) oder exaktem Namen an.

## Ausgabe als JSON

Ohne weitere Option antwortet die Kommandozeile in deutschem Klartext. Mit `--json`, vor oder nach dem Befehl, gibt sie genau ein JSON-Objekt auf der Standardausgabe aus:

```
{"ok": true, ...}
{"ok": false, "error": "..."}
```

Bei einem Fehler endet der Befehl mit dem Exit-Code 1. Beträge sind ganze Cent-Zahlen (Feldnamen enden auf `Cent`, allgemein `*Cent`), Daten stehen im ISO-Format `YYYY-MM-DD` da.

Eine umgeleitete Ausgabe (Pipe oder Datei) ist immer UTF-8, mit und ohne `--json`, auch unter Windows. Das gilt ebenso für Fehlermeldungen. Umlaute kommen so beim Empfänger richtig an.

## Wiederholungen sicher machen

Bei Automatisierung kann ein Aufruf zweimal laufen, etwa nach einem Timeout oder dem Neustart eines Agenten. Damit dabei nichts doppelt entsteht, akzeptieren alle `*:create`-Befehle (`customer:create`, `invoice:create`, `offer:create`, `reminder:create`) `--idempotency-key <String>`:

```
zettel-cli invoice:create --customer K-0001 --items "Beratung|2|Std|90|19" \
    --idempotency-key mai-beratung --json
```

- Derselbe Schlüssel mit demselben Auftrag legt nichts neu an und liefert den vorhandenen Datensatz (`"reused": true`). Der Schlüssel gilt pro Datenbank und Typ.
- Derselbe Schlüssel mit anderen Angaben bricht ab (Exit-Code 1, `{"ok": false, …}`) und legt nichts an. Er liefert nicht still den alten Datensatz.
- Ohne Schlüssel legt jeder Aufruf einen neuen Datensatz an. Bei Angeboten und Mahnungen verbraucht das eine Nummer.
- Zum Vergleich dient ein Fingerabdruck der übergebenen Argumente, ohne `--json`, `--pdf` und `--issue`. Der Kunde zählt als aufgelöste ID, `7`, `K-0007` und der Name sind also derselbe Auftrag. Positionen werden geparst, `2` ist gleich `2,0`. Vorgaben wie „heute“ oder Werte aus den Einstellungen gehen nicht in den Vergleich ein. Einträge einer älteren Kommandozeile ohne Fingerabdruck gelten weiter als Treffer.
- Die Schlüssel stehen in der Datei `cli-idempotency.json` im [App-Daten-Ordner](/Zettel/daten/speicherorte/), nicht in der Datenbank. Sie merken sich `created_at` des Datensatzes, also wann er angelegt wurde. Ein Schlüssel aus einer anderen Datenbank-Generation (nach einer Wiederherstellung oder nach „Alle Geschäftsdaten löschen…“) wird ignoriert.
- Stirbt der Prozess zwischen dem Anlegen und dem Schreiben der Datei, kann ein erneuter Aufruf ein Duplikat erzeugen.

Von Natur aus gefahrlos wiederholbar sind `offer:convert`, `*:send` (`offer:send`, `reminder:send`), `*:accept` (`offer:accept`), `*:reject` (`offer:reject`), `invoice:issue` und `invoice:paid`. Die PDF-Befehle erzeugen dagegen jedes Mal neu: Das alte PDF wandert in den Ordner `Versionen`.

## Schema-Schutz

Jeder Befehl außer `status` prüft, ob die Datenbank zu dieser Kommandozeile passt. Weicht das Schema ab, bricht der Befehl ab, bevor er etwas schreibt. Bringe dann App und Kommandozeile auf dieselbe Version. Nach einem Update der App muss die App dafür einmal lokal gestartet worden sein, denn nur dann bringt sie die lokale Datenbank auf den neuen Stand.

## PDFs und XRechnung

### PDFs erzeugen

PDFs für Rechnungen, Angebote und Mahnungen brauchen vollständige Firmendaten, wie in der App: Firmenname, Anschrift und Steuernummer oder USt-IdNr. (siehe [Einstellungen](/Zettel/daten/einstellungen/)). Die PDFs landen in den Ordnern `Rechnungen/`, `Angebote/` und `Mahnungen/` des Dokumente-Ordners (siehe [Speicherorte](/Zettel/daten/speicherorte/)). Für die PDF-Erzeugung nutzt die Kommandozeile den PDF-Dienst der Installation. Mit der Umgebungsvariable `ZETTEL_SIDECAR` kannst du einen anderen PDF-Dienst angeben.

### XRechnung erzeugen

`invoice:xrechnung` schreibt `<Rechnungsnummer>.xml` in denselben Ordner wie das PDF. Vorher prüft der Befehl dieselben Pflichtangaben wie die App: Leitweg-ID, Verkäufer-Kontakt mit Telefon und E-Mail, Adressen, IBAN, USt-IdNr. oder Steuernummer und die E-Mail des Kunden. Fehlt etwas, bricht er mit der Liste der fehlenden Angaben ab, statt eine ungültige Datei zu schreiben. Entwürfe lehnt er ab: Stelle die Rechnung zuerst mit `invoice:issue` aus. `invoice:create` übernimmt die Leitweg-ID des Kunden als Käuferreferenz der neuen Rechnung. Mehr zur E-Rechnung: [E-Rechnung](/Zettel/verkauf/e-rechnung/).

### Voreinstellungen und Fremdwährung

Neue Rechnungen übernehmen wie das Formular in der App die Sprache der PDF (`default_pdf_language`) und die Skonto-Voreinstellung aus den Einstellungen. Mit `--pdf-language`, `--skonto-percent` und `--skonto-days` überschreibst du sie, `--no-skonto` schaltet Skonto ab.

Für eine Fremdwährung gibst du Währung und Kurs an:

```
zettel-cli invoice:create --customer K-0001 --items "Beratung|2|Std|90" --currency USD --exchange-rate 1.0832
```

Der Kurs heißt „1 EUR = X Fremdwährung“ und ist Pflicht, außer bei EUR. Wie in der App friert Zettel den EUR-Gegenwert ein. Die Kommandozeile kennt EUR, USD, GBP, CHF, AUD, CAD, JPY, NOK, SEK, DKK, PLN und CZK.

## Was die Kommandozeile wie die App macht

Die Kommandozeile bildet die Logik der App nach, damit beide dieselben Ergebnisse liefern:

- **Nummern:** Rechnungsentwürfe tragen einen Platzhalter, sodass keine Nummer verbraucht wird. Die echte Nummer `RE-JJJJ-NNNN` zieht die Kommandozeile erst beim Ausstellen (`invoice:issue`, `invoice:pdf`, `invoice:create --issue`).
- **Siegel (GoBD):** Beim Ausstellen versiegelt die Kommandozeile die Rechnung in der Prüfsummen-Kette. Das gilt auch für `invoice:pdf` und `invoice:paid` an einem Entwurf. Das [Änderungsprotokoll](/Zettel/daten/backup/#änderungsprotokoll-exportieren) füllen Trigger in der Datenbank, es ist also auch für Änderungen per Kommandozeile vollständig.
- **Beträge:** Jede Position wird für sich gerundet und in Cent gerechnet. Die Kommandozeile legt neue Rechnungen an und rechnet immer exakt.
- **Fristen:** Fälligkeit und Skonto zählen Kalendertage in lokaler Zeit. Das Skonto rundet sie kaufmännisch (ab 5 auf). Jahresfilter und Statistik gruppieren nach lokalem Jahr.
- **PDF-Versionen:** Ein vorhandenes PDF verschiebt sie vor dem Neuerzeugen nach `Versionen/`. Scheitert das Rendern, kommt das alte PDF zurück an seinen Platz.
- **Keine Validierung:** Die Kommandozeile prüft das neue PDF nicht mit dem E-Rechnungs-Validator (das macht die App). Ein neu erzeugtes PDF setzt den Prüfstatus zurück, statt den des alten PDFs stehen zu lassen. Prüfe es in der App unter **Auswertungen → E-Rechnung prüfen**.

## Grenzen

- Ausgestellte Rechnungen sind gesperrt (GoBD-Siegel). Korrekturen gehen nur per Stornorechnung in der App.
- Nicht möglich sind: Dokumente bearbeiten, löschen oder stornieren, Kunden ändern, Ausgaben, Einstellungen.
- Die Kommandozeile arbeitet nur mit einer lokalen Datenbank, nie mit einem Zettel Server.
- Für PDFs und XRechnung braucht sie vollständige Firmendaten und den PDF-Dienst.

## Siehe auch

- [Einstellungen im Überblick](/Zettel/daten/einstellungen/)
- [Mandanten und Sandbox](/Zettel/daten/mandanten-und-sandbox/)
- [Rechnungen](/Zettel/verkauf/rechnungen/)
- [Mahnungen](/Zettel/verkauf/mahnungen/)
- [E-Rechnung](/Zettel/verkauf/e-rechnung/)
