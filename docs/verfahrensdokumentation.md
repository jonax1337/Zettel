# Verfahrensdokumentation nach GoBD

> **Hinweise (vor der Weitergabe löschen)**
> - Dies ist die **Vorlage**. In Zettel erzeugt Einstellungen → Daten und Backup → „Verfahrensdokumentation erzeugen“ dieselbe Gliederung mit den Angaben vorausgefüllt, die Zettel aus Einstellungen und Daten kennt. Alles in `[eckigen Klammern]` kann Zettel nicht wissen und ist von dir auszufüllen oder anzupassen; nicht zutreffende Abschnitte streichen. „[bestätigen: …]“ markiert Aussagen über deine Organisation, die nur du bestätigen kannst.
> - Zettel ist **nicht GoBD-zertifiziert**. Es gibt keine offizielle Zertifizierung von Buchhaltungssoftware durch die Finanzverwaltung. Zettel bietet technische Unterstützung (Änderungsprotokoll, Rechnungssiegel, Integritätsprüfung); die Ordnungsmäßigkeit hängt davon ab, wie die Software eingesetzt und organisiert wird.
> - Diese Dokumentation ist **keine Rechts- oder Steuerberatung**. Lass sie im Zweifel von deiner Steuerberatung prüfen.

## 1. Allgemeine Beschreibung

|  |  |
| --- | --- |
| Unternehmen / Inhaber | [Name] |
| Rechtsform | [Rechtsform] |
| Anschrift | [Straße, PLZ Ort] |
| Steuernummer / USt-IdNr. | Steuernummer [Nummer]; USt-IdNr. [Nummer, falls vorhanden] |
| Besteuerung | [Kleinunternehmer (§ 19 UStG) mit Zeiträumen / Regelbesteuerung, Soll- oder Istversteuerung; Voranmeldung monatlich, vierteljährlich oder keine; mit oder ohne Dauerfristverlängerung] |
| Einkunftsart | [Einkünfte aus selbständiger Arbeit / Gewerbebetrieb] |
| Gewinnermittlung | [bestätigen: Einnahmenüberschussrechnung (Anlage EÜR)] |
| Tätigkeit | [kurze Beschreibung der Leistungen] |
| Verantwortlich für die Dokumentation | [Name] |
| Stand dieser Fassung | [Datum] |
| Gültig ab | [Datum] |

**Eingesetzte Software**

| Software | Zweck | Version | Einsatz seit |
| --- | --- | --- | --- |
| Zettel | Angebote, Rechnungen, Mahnungen, Ausgaben, Auswertungen | [Versionsnummer] | [Datum] |
| [Bank-Software / Online-Banking] | Zahlungseingänge, Kontoauszüge | [–] | [Datum] |
| [Steuerberater-Schnittstelle, z. B. DATEV] | Übergabe der Buchungsdaten | [–] | [Datum] |
| [weitere Software, z. B. Mail-Programm, Textverarbeitung, Mein ELSTER] | [Zweck] | [–] | [Datum] |

Bei jedem Versionswechsel von Zettel sind diese Tabelle und die Änderungshistorie (Abschnitt 6) zu ergänzen.

**Genutzte Funktionen von Zettel**

| Funktion | Genutzt | Datensätze |
| --- | --- | --- |
| Angebote | [ja / nein] | [Anzahl] |
| Mahnungen | [ja / nein] | [Anzahl] |
| Wiederkehrende Rechnungen | [ja / nein] | [Anzahl] |
| Zeiterfassung | [ja / nein] | [Anzahl] |
| Rechnungen in Fremdwährung | [ja / nein] | [Anzahl] |
| Bank-Abgleich (eingelesene Kontoumsätze) | [ja / nein] | [Anzahl] |
| Saldenprüfung (eingelesene Kontoauszüge mit Salden) | [ja / nein] | [Anzahl] |
| Skonto auf Ausgaben | [ja / nein] | [Anzahl] |
| Wiederkehrende Ausgaben | [ja / nein] | [Anzahl] |
| Vorgänge (sonstige Einnahmen und Ausgaben, Privat, Steuerzahlungen) | [ja / nein] | [Anzahl] |
| Pauschalen | [ja / nein] | [Anzahl] |
| Anlageverzeichnis (Anlagen und AfA) | [ja / nein] | [Anzahl] |
| Abgabevermerke (UStVA, Anlage EÜR, Umsatzsteuererklärung, ZM) | [ja / nein] | [Anzahl] |

Hinweis (löschen): Zettel trägt hier ein, was in den Daten vorkommt. Abschnitte zu Funktionen, die du nicht nutzt, kannst du streichen.

## 2. Anwenderdokumentation

### 2.1 Belegfluss Ausgangsrechnungen

1. **Angebot** (`AN-JJJJ-NNNN`): wird als PDF/A-3 erzeugt. Angebote können in eine Rechnung umgewandelt werden.
2. **Rechnung als Entwurf**: Positionen, Kunde und Konditionen werden erfasst. Ein Entwurf trägt nur einen Platzhalter (`Entwurf #xxxx`) und noch keine Rechnungsnummer; er darf frei geändert werden. Gelöscht werden können nur Entwürfe mit diesem Platzhalter. „PDF-Vorschau“ zeigt einen Entwurf als PDF mit dem Aufdruck „ENTWURF“; sie ist kein Beleg (siehe 3.2).
3. **Rechnung ausstellen** (Versand, PDF-Erzeugung oder „Als versendet markieren“, das ohne PDF ausstellt): Erst dabei wird die fortlaufende Rechnungsnummer vergeben, bei Versand und PDF-Erzeugung das PDF erzeugt und die Rechnung **versiegelt** (siehe 3.5). Ab hier ist sie nicht mehr änderbar. Ausnahme ist „Zurück zu Entwurf“ (nur für versendete Rechnungen ohne Zahlung und Stornorechnung, siehe 3.3).
4. **Versand**: [per E-Mail aus dem Mailprogramm / per Post / Download aus Zettel]. Der Versendet-Zeitpunkt wird beim Ausstellen gesetzt; er kann gewählt werden, auch rückdatiert, die Oberfläche warnt nur weich. Zettel übergibt PDF und Empfänger an das Mailprogramm und erfährt nicht, ob die E-Mail tatsächlich abgeschickt wurde. [Nachweis des tatsächlichen Versands, z. B. gesendete E-Mail im Mail-Archiv].
5. **Zahlung**: Zahlungseingänge werden je Rechnung erfasst (Datum, Betrag), von Hand oder aus dem Kontoauszug (2.3). Teilzahlungen sind möglich; die Rechnung gilt erst bei vollständiger Zahlung als bezahlt.
6. **Mahnung** (`MA-JJJJ-NNNN`): bei Zahlungsverzug erzeugt Zettel eine Mahnung als PDF zur Rechnung.
7. **Korrektur / Storno**: Fehler in einer ausgestellten Rechnung werden nicht durch Ändern, sondern durch eine **Stornorechnung** (Gutschrift mit Bezug auf die Originalrechnung) und eine neue Rechnung korrigiert. [Ablauf bei Stornos, z. B. Rücksprache mit dem Kunden].

Rechnungsformat: PDF/A-3 mit eingebettetem ZUGFeRD/Factur-X-XML (Profil [Basic / EN 16931 / Extended]); für Behörden mit Leitweg-ID zusätzlich XRechnung (CII-XML). [Abweichungen, z. B. nur PDF ohne XML an Privatkunden]

Weitere Wege zu einer Rechnung:

- **Wiederkehrende Rechnungen**: Eine Vorlage (Kunde, Rhythmus, Positionen) erzeugt auf Klick einen Rechnungsentwurf, nie von selbst. Die Rechnung entsteht erst beim Ausstellen wie oben. Die Vorlage steht nicht im Änderungsprotokoll, die erzeugten Rechnungen schon.
- **Zeiterfassung**: Die Abrechnung legt zuerst einen Rechnungsentwurf an und ordnet ihm die Zeiteinträge zu; ein Eintrag lässt sich nicht doppelt abrechnen und wird erst frei, wenn der Entwurf gelöscht oder verworfen wird. Projekte und Zeiteinträge stehen nicht im Änderungsprotokoll.
- **Fremdwährung**: Bei einer Rechnung in Fremdwährung wird der Eurobetrag beim Speichern des Entwurfs aus dem eingegebenen Kurs berechnet und beim Ausstellen eingefroren. Auswertungen und DATEV-Export verwenden diesen Wert. Der Kurs wird von Hand eingegeben oder als EZB-Tageskurs abgerufen (3.1). Ausgaben werden immer in Euro erfasst.

### 2.2 Eingangsrechnungen und Ausgaben

- Eingangsrechnungen werden als Ausgabe erfasst (Lieferant, Datum, Beträge, Positionen) und das Original wird importiert: PDF, E-Rechnung als XML oder Foto bzw. Scan. Zettel legt es unter `Eingangsrechnungen/<Lieferant>/` ab.
- ZUGFeRD-/Factur-X-Rechnungen und reine XML-E-Rechnungen (XRechnung/CII, UBL) werden beim Import ausgelesen. Bei PDFs ohne XML, Fotos und Scans erkennt Zettel Datum, Betrag, Rechnungsnummer und Lieferant als Vorschlag; Fotos und Scans liest die Texterkennung des Betriebssystems (nur unter Windows und macOS, lokal), unter Linux werden die Werte von Hand erfasst.
- Jeder Vorschlag wird geprüft. Bei Gutschriften und Rechnungen in fremder Währung übernimmt Zettel die Beträge nicht.
- Noch nicht erfasste Belege liegen im Eingangsordner `Eingang/` unter dem Dokumente-Root, etwa vom Handy über einen synchronisierten Ordner oder über die Handy-App und den Zettel Server (Dateiname `Handy <Datum> <Uhrzeit>`). Die Ausgabenliste zeigt sie als „zu erfassen“. Beim Speichern der Ausgabe kopiert Zettel das Original nach `Eingangsrechnungen/<Lieferant>/` und entfernt es aus `Eingang/`.
- „Aussortieren“ verschiebt eine Datei nach `Eingang/Aussortiert/`; dort löscht Zettel nichts. `Eingang/` ist Teil des Backups (4.1). [Digitalisierung von Papierbelegen, Prüfung, ob und wann Papieroriginale vernichtet werden]
- Regelmäßige Kosten (Miete, Abos) werden als **wiederkehrende Ausgabe** angelegt; Zettel erzeugt die einzelne Ausgabe nur auf Klick oder beim Zuordnen des Kontoumsatzes, mit der Dauerrechnung oder dem Vertrag als Beleg. Die Vorlage steht nicht im Änderungsprotokoll, die erzeugten Ausgaben schon.
- Der Originalbeleg ist maßgeblich, nicht die erfassten Felder; bei einer reinen XML-E-Rechnung ist das die XML-Datei.
- Zahlungen werden je Ausgabe erfasst (Datum, Betrag, Bank oder bar), von Hand oder aus dem Kontoauszug (2.3). Teilzahlungen sind möglich; die Ausgabe gilt erst bei vollständiger Zahlung als bezahlt, und die Anlage EÜR zählt jede Zahlung an ihrem Tag. Eine Ausgabe mit Zahlungen ist erst wieder änderbar, wenn die Zahlungen entfernt sind.
- Zieht ein Lieferant Skonto ab, wird der offene Rest einer teilbezahlten Ausgabe als **Skonto** ausgebucht (Datum, Betrag); die Ausgabe gilt dann als bezahlt. Der Skonto ist keine Zahlung: Die Anlage EÜR zählt weiter nur die Zahlungen, die Vorsteuer sinkt um seinen Steueranteil in der Voranmeldung des Skontodatums (§ 17 UStG). Solange ein Skonto besteht, lassen sich die Zahlungen der Ausgabe nicht ändern; bei Reverse Charge bucht Zettel keinen Skonto aus.
- Bei einer Ausgabe wird gewählt, wie die Umsatzsteuer läuft: Steuer auf der Rechnung, § 13b UStG (Leistung aus der EU oder dem Drittland) oder innergemeinschaftlicher Erwerb. Zettel überträgt das in die Voranmeldung (2.4).
- Prüfung und Freigabe: [wer, wann, z. B. wöchentlich].
- Geld ohne Rechnung wird als **Vorgang** erfasst (Finanzen → Vorgänge): sonstige Einnahmen und Ausgaben ohne Kunden oder Lieferanten, Privatentnahmen und -einlagen, Zahlungen an das und Erstattungen vom Finanzamt, jeweils per Bank oder bar. Jeder Vorgang trägt eine Nummer `VG-…`, die im DATEV-Export als Belegfeld steht.
- Zu einem Vorgang lässt sich ein Beleg anhängen (PDF, E-Rechnung als XML oder Foto, z. B. Kassenbon oder Steuerbescheid). Zettel kopiert die Datei beim Speichern in `Vorgaenge/<Jahr der Zahlung>/` und überschreibt dort nie etwas; wird der Vorgang gelöscht oder der Beleg ersetzt oder entfernt, bleibt die Datei liegen.
- Der Jahresabschluss weist darauf hin, wenn sonstige Einnahmen oder Ausgaben eines Jahres keinen Beleg haben; Privatbewegungen und Steuerzahlungen brauchen keinen. [Ablage von Belegen, die nicht in Zettel hängen, z. B. Kontoauszug; wann ein Eigenbeleg angefertigt wird]
- Beträge ohne Beleg und ohne Zahlung vom Geschäftskonto werden als **Pauschale** erfasst (Vorgänge → Pauschalen): Homeoffice-Tagespauschale, Jahrespauschale fürs Arbeitszimmer, Verpflegungsmehraufwand, Fahrten mit dem Privatwagen, Entfernungspauschale sowie private Nutzung und Wege mit dem Firmenwagen. Zettel rechnet den Betrag aus Tagen, Monaten oder Kilometern mit den Sätzen des Jahres und speichert ihn; jede Pauschale trägt eine Nummer `PA-…`.
- Die Aufzeichnungen zu Pauschalen liegen außerhalb von Zettel: [z. B. Kalender für Homeoffice-Tage, Reisekostenaufstellung, Fahrtenliste, Bruttolistenpreis aus dem Kaufvertrag].
- Das **Anlageverzeichnis** (§ 4 Abs. 3 Satz 5 EStG) führt Zettel unter Finanzen → Anlagen: Bezeichnung, Tag der Anschaffung oder Einlage, Anschaffungskosten oder Einlagewert, Abschreibungsmethode und Nutzungsdauer, Abgang mit Tag, Art und Erlös. Die AfA rechnet Zettel bei jeder Auswertung neu aus diesen Angaben; jedes Anlagegut trägt eine Nummer `AV-…`, ein Kauf verweist auf seine Ausgabe.
- GWG über 250 € stehen im Verzeichnis, wenn sie als Anlagegut erfasst sind; als Ausgabe der Kategorie „Hardware (Sofortabschreibung GWG)“ gehen Tag und Kosten aus der Ausgabe hervor (§ 6 Abs. 2 Satz 5 EStG). [Ablage von Kaufverträgen, Gutachten zum Teilwert und Nachweisen zur betrieblichen Nutzung]

### 2.3 Bankimport und Zahlungsabgleich

- Kontoauszüge werden als CAMT.053- oder MT940-Datei aus dem Online-Banking eingelesen (Finanzen → Bank-Abgleich). Zettel speichert jeden Umsatz mit Konto, Datum, Betrag, Gegenpartei, IBAN und Verwendungszweck. [Häufigkeit des Einlesens, z. B. monatlich, und welche Konten]
- Ein Umsatz, der schon eingelesen ist, wird nicht doppelt gespeichert. Erkannt wird er an Wertstellungsdatum, Betrag, Währung und Bankreferenz; bei Platzhalter-Referenzen (z. B. NONREF) an Verwendungszweck und Gegenpartei. Völlig gleiche Zeilen eines Auszugs werden mit „#2“, „#3“ unterschieden und alle behalten.
- Aus CAMT.053- und MT940-Dateien speichert Zettel außerdem Anfangs- und Schlusssaldo je Auszug. Die Saldenprüfung meldet im Bank-Abgleich und im Jahresabschluss, wenn der Schlusssaldo eines Auszugs nicht der Anfangssaldo des nächsten ist (ein Auszug fehlt) oder die Salden eines Auszugs nicht zu seinen Umsätzen passen.
- Jeder Umsatz wird zugeordnet: als Zahlung auf eine Rechnung oder Ausgabe (ein Umsatz kann mehrere bezahlen), als Vorgang (sonstige Einnahme oder Ausgabe, Privatbewegung, Steuerzahlung) oder als „kein Betriebsvorgang“, etwa eine Umbuchung zwischen eigenen Konten. Zettel schlägt Zuordnungen vor; zugeordnet wird nur, was bestätigt wird. Fehlt der Beleg noch, wird die Ausgabe oder der Vorgang aus dem Umsatz heraus angelegt.
- Jede Zuordnung, jedes Lösen und jede Markierung erscheint im Änderungsprotokoll (3.4). Offene Umsätze nennt die Aufgabenliste der Übersicht.
- Nicht zuordenbare Zahlungen: [Vorgehen, z. B. Rückfrage beim Kunden, Eigenbeleg].

### 2.4 Steuerauswertungen und Übergabe an die Steuerberatung

- Zettel bereitet die Steuerangaben vor: Umsatzsteuer-Voranmeldung (UStVA, je Monat oder Quartal), Anlage EÜR, Umsatzsteuererklärung (Ausfüllhilfe) und Zusammenfassende Meldung (ZM) für innergemeinschaftliche Leistungen. Die Zahlen kommen aus den erfassten Rechnungen, Ausgaben, Vorgängen, Pauschalen und Anlagen; bei einem Wechsel der Besteuerung gilt je Beleg der Status zu seinem Datum (Kleinunternehmer-Zeiträume, Abschnitt 1).
- Eine Dauerfristverlängerung verschiebt jede Voranmeldung um einen Monat. Bei monatlicher Abgabe ist dafür bis 10. Februar eine Sondervorauszahlung anzumelden; Zettel schlägt den Betrag vor, die Anmeldung wird wie eine Voranmeldung vermerkt, die Dezember-Voranmeldung rechnet sie an.
- Die Aufgabenliste der Übersicht nennt fällige Voranmeldungen, ZM und Berichtigungen mit Termin. Sie erinnert nur; die Abgabe löst Zettel nicht aus.
- DATEV-Export (Format 700) und weitere Exporte: [Zeitpunkt, Empfänger, Übertragungsweg].
- Umsatzsteuer-Voranmeldung, Umsatzsteuererklärung, Anlage EÜR mit AVEÜR und Zusammenfassende Meldung übermittelt Zettel auf Wunsch selbst über ERiC, die Schnittstelle der Steuerverwaltung (Abgabevermerk mit Transferticket, Übermittlungsprotokoll unter `Steuer/UStVA/<Jahr>/`, `Steuer/USt/<Jahr>/`, `Steuer/EUER/<Jahr>/` bzw. `Steuer/ZM/<Jahr>/`); die Voranmeldung geht alternativ per XML-Import in Mein ELSTER.
- Die Zusammenfassende Meldung leitet ELSTER an das Bundeszentralamt für Steuern weiter. Alles, was Zettel nicht sendet, wird **außerhalb** von Zettel übermittelt.
- Jede abgegebene Voranmeldung wird in Zettel vermerkt (UStVA → Abgabe vermerken): Datum, Weg, Transferticket, Übermittlungsprotokoll (PDF unter `Steuer/UStVA/<Jahr>/` im Dokumente-Ordner) und die abgegebenen Kennzahlen. Vermerke sind unveränderlich und stehen im Änderungsprotokoll; eine Berichtigung ist ein weiterer Vermerk.
- Für die Anlage EÜR und die Umsatzsteuererklärung gilt dasselbe (Abgabe vermerken im jeweiligen Bericht, Protokolle unter `Steuer/EUER/<Jahr>/` und `Steuer/USt/<Jahr>/`), ebenso für die Anmeldung der Sondervorauszahlung (Protokolle unter `Steuer/UStVA/<Jahr>/`) und für die ZM (Protokolle unter `Steuer/ZM/<Jahr>/`).
- Ändern sich die Werte eines Zeitraums nach der Abgabe, weisen Bericht und Aufgabenliste darauf hin. [Wer vermerkt, wann (z. B. am Tag der Abgabe)]

### 2.5 Jahresabschluss und Jahresarchiv

- Auswertungen → Jahresabschluss zeigt für ein Jahr, was vor der Anlage EÜR erledigt sein sollte: Kontoumsätze eingelesen und zugeordnet (mit Saldenprüfung), keine Entwürfe, jede Ausgabe mit Beleg, Voranmeldungen vermerkt und unverändert, keine Hinweise der Anlage EÜR, die Abgabe vermerkt. Offene Punkte sind zu klären oder zu begründen: [wer, Nachweis].
- „Jahresarchiv speichern“ legt eine ZIP-Datei an: Anlage EÜR, Voranmeldungen, Umsatzsteuererklärung und ZM als CSV, die Belege der Rechnungen, Ausgaben und Vorgänge des Jahres, die Übermittlungsprotokolle und eine SHA-256-Prüfsumme je Datei.
- Dem Archiv liegt eine neu erzeugte, vorausgefüllte Fassung dieser Verfahrensdokumentation vom Tag der Archiverstellung bei (`Verfahrensdokumentation.md`), erzeugt aus den dann geltenden Einstellungen und mit unausgefüllten Platzhaltern. Die ergänzte und unterschriebene Fassung wird gesondert aufbewahrt: [Ablageort]. Lässt sich die Datei nicht erzeugen, fehlt sie im Archiv, und `Inhalt.txt` nennt das.
- Das Archiv ist nach dem Speichern an einem getrennten Ort abzulegen: [Ablageort].

## 3. Technische Systemdokumentation

### 3.1 Systemüberblick

- Zettel ist eine **lokale Desktop-Anwendung** (Windows / macOS / Linux). Es gibt keinen Dienst und keine Cloud des Herstellers; die Daten verlassen den Rechner nur durch Aktionen des Anwenders (E-Mail-Versand, Backup in einen Cloud-Ordner, Export, Versand an ELSTER; in der Betriebsart „Verbunden“ an den Zettel Server des Anwenders).
- Zettel Server: [nicht eingesetzt / eingesetzt auf: Gerät, Standort, Betreiber (eigene Hardware oder Anbieter mit Vertrag zur Auftragsverarbeitung), Datenverzeichnis, Erreichbarkeit (Heimnetz, VPN, Reverse Proxy), gekoppelte Geräte].
- Der Zettel Server ist ein selbst betriebenes Programm mit eigener Datenbank und eigenem Belegordner im Datenverzeichnis ([Zettel-Doku: Zettel Server](https://jonax1337.github.io/Zettel/server/ueberblick/)); für ihn gilt diese Dokumentation wie für die Desktop-App, seine Datenbank enthält dasselbe Änderungsprotokoll. Vom Handy fotografierte Belege legt er in den Eingangsordner (`Eingang/`), von wo sie wie jeder andere Beleg erfasst werden.
- Zettel greift nur in zwei Fällen auf das Netz zu und überträgt dabei keine Geschäftsdaten: die automatische Update-Prüfung (GitHub, kurz nach dem Start und auf Anforderung; sie lässt sich nicht abschalten) und der Abruf des EZB-Tageskurses, wenn bei einer Rechnung in Fremdwährung „EZB-Kurs“ gewählt wird.
- Die Desktop-App arbeitet in einer von zwei Betriebsarten, die der Anwender unter Einstellungen → Zettel Server wählt (wirksam nach einem Neustart). **Lokal** (Standard): Datenbank und Belege liegen auf dem eingesetzten Rechner. **Verbunden**: Datenbank und Belege liegen auf dem Zettel Server; der Rechner legt keine Kopie des Datenbestands an, Mandanten und Sandbox gibt es nicht, und der Server erstellt die Backups.
- Beide Bestände sind getrennt: eigene Nummernkreise, eigenes Änderungsprotokoll, kein Abgleich. Ein Datenbestand wird per Backup umgezogen ([Zettel-Doku: Backup und Umzug](https://jonax1337.github.io/Zettel/server/backup-und-umzug/#umzug)); danach wird nur ein Bestand weitergeführt, der andere bleibt als Sicherung. Betriebsart im Einsatz: [lokal / verbunden mit dem Zettel Server].
- Lokal liegen die Daten in einer **SQLite-Datenbank** im Anwendungsdatenordner (Windows: `%APPDATA%\digital.laux.zettel\`, macOS: `~/Library/Application Support/digital.laux.zettel/`, Linux: Datenbanken in `~/.config/digital.laux.zettel/`, übrige App-Daten wie `sandbox.flag`, `tenants.json` und `pending_restore/` in `~/.local/share/digital.laux.zettel/`).
- Lokal liegen Belege im Dokumentenordner `<Dokumente-Root>/{Rechnungen,Angebote,Mahnungen,Eingangsrechnungen,Eingang,Vorgaenge,Steuer,Backups}/`. Der Root ist `<Dokumente>/Zettel` (Standard), `<Dokumente>/Zettel-Sandbox` (Sandbox) bzw. `<Dokumente>/Zettel/Mandanten/<Mandanten-ID>` (eigener Mandant); `<Dokumente>` ist der Ordner „Dokumente“ des Betriebssystems (unter Windows folgt er einer Umleitung nach OneDrive).
- Tatsächlicher Root beim Erzeugen dieser Fassung: [Pfad des Dokumente-Roots auf dem eingesetzten Rechner].
- Eingesetzter Rechner: [Gerät, Betriebssystem, Speicherort der Daten, Festplattenverschlüsselung ja/nein].

### 3.2 Belegformate und Nummern

- Ausgangsrechnungen: PDF/A-3 mit eingebettetem maschinenlesbarem XML (ZUGFeRD/Factur-X, Profil [Basic / EN 16931 / Extended]) oder XRechnung 3.0 (CII). Bei ZUGFeRD/Factur-X ist das PDF das archivierte Original. Bei XRechnung ist die `.xml` das Original, das PDF nur eine Darstellung.
- Die versendete Datei bleibt aufbewahrt; ein späterer erneuter XRechnung-Export liest Leitweg-ID und E-Mail des Kunden aus den dann aktuellen Kundendaten und kann abweichen.
- Eingehende reine XML-E-Rechnungen (XRechnung, CII, UBL) liest Zettel beim Erfassen einer Ausgabe aus; die XML-Datei bleibt als Original unter `Eingangsrechnungen/<Lieferant>/`.
- Die „PDF-Vorschau“ eines Entwurfs ist kein Beleg: kein XML, kein PDF/A, kein Zahlungs-QR-Code, keine Nummer, nicht archiviert und nicht im Änderungsprotokoll oder in der Siegelkette.
- Die Vorschau-Datei liegt im Cache-Ordner der App (Windows `%LOCALAPPDATA%\digital.laux.zettel\pdf-preview\`, macOS `~/Library/Caches/digital.laux.zettel/pdf-preview/`, Linux `~/.cache/digital.laux.zettel/pdf-preview/`), wird je Dokument überschrieben und beim Start und Beenden der App sowie bei „Alle Geschäftsdaten löschen“ gelöscht.
- Beträge werden als ganze Cent gespeichert (keine Rundungsfehler durch Fließkommazahlen).
- Rechnungsnummern werden fortlaufend vergeben, Entwürfe verbrauchen keine Nummer. Format und Zähler sind in den Einstellungen änderbar.
- Unter Einstellungen → Gefahrenbereich löschen „Alle Geschäftsdaten löschen“ und „Einzelne Tabellen leeren“ Daten, „Nummernzähler zurücksetzen“ setzt die Zähler zurück. [bestätigen: Diese Funktionen werden im Echtbetrieb nicht benutzt, und Format und Zähler werden nicht geändert, solange Nummern vergeben sind]. Die Prüfung auf Lücken erfolgt von Hand an der Rechnungsliste (5.1).
- Eingestellte Nummernkreise:

| Beleg | Format | Beispiel |
| --- | --- | --- |
| Rechnungen | [Format] | [Beispiel] |
| Angebote | [Format] | [Beispiel] |
| Ausgaben | [Format] | [Beispiel] |
| Mahnungen | [Format] | [Beispiel] |
| Kunden | `K-NNNN` (fest) | `K-0001` |
| Lieferanten | `L-NNNN` (fest) | `L-0001` |
| Vorgänge, Pauschalen, Anlagen | `VG-NNNN`, `PA-NNNN`, `AV-NNNN` (fest) | `VG-0001` |

- Zettel kann erzeugte E-Rechnungen gegen die Regeln der KoSIT-Prüfkonfiguration prüfen (Auswertungen → „E-Rechnung prüfen“ bzw. „Validieren“ im Rechnungsdetail).

### 3.3 Unveränderbarkeit ausgestellter Rechnungen

- Nur **Entwürfe** sind änderbar. Eine ausgestellte Rechnung (versendet, teilweise bezahlt, bezahlt) kann in der Oberfläche nicht bearbeitet werden.
- Korrekturen erfolgen per Stornorechnung und neuer Rechnung (2.1).
- Ausnahme „Zurück zu Entwurf“: möglich nur für versendete Rechnungen ohne erfasste Zahlung und ohne Stornorechnung. Die Rechnung behält ihre Nummer; der Schritt wird als eigenes Siegel („reopen“) festgehalten und im Änderungsprotokoll geführt. Beim erneuten Ausstellen entsteht ein neues Siegel. [Wann dies genutzt und wie es dokumentiert wird, z. B. nur vor dem Versand an den Kunden]
- Bei einer Neuerzeugung versioniert Zettel die vorherige PDF-Fassung nach Möglichkeit (best effort) und überschreibt sie nicht; schlägt das Versionieren fehl, wird trotzdem neu erzeugt.

### 3.4 Änderungsprotokoll (Audit-Log)

- Datenbank-Trigger schreiben jede Änderung (Anlegen, Ändern, Löschen) an Rechnungen, Positionen, Zahlungen, Mahnungen, Angeboten (seit Version 0.28), Ausgaben mit ihren Zahlungen und Skonti, Kunden, Lieferanten, Einstellungen, Kleinunternehmer-Status, Ausgabenkategorien, Vorgängen, Pauschalen, Anlagen, Bankkonten, Kontoumsätzen, Kontoauszug-Salden und Abgabevermerken (UStVA, Anlage EÜR, Umsatzsteuererklärung, ZM) in die Tabelle `audit_log`.
- Ein Eintrag enthält Zeitpunkt, Tabelle, Datensatz, Aktion sowie alte und neue Werte.
- Nicht protokolliert werden Projekte, Zeiteinträge und die Vorlagen für wiederkehrende Rechnungen und Ausgaben; die daraus erzeugten Rechnungen und Ausgaben stehen im Protokoll.
- Das Protokoll wird **in der Datenbank** geführt und ist damit auch bei Änderungen über die Kommandozeile (`zettel-cli`) vollständig.
- Die Tabelle ist **append-only**: Datenbank-Trigger verhindern das Ändern und Löschen von Protokollzeilen (Schutz vor Versehen und Fehlern der App, nicht vor gezielten Eingriffen in die Datenbank, siehe 3.5).
- „Alle Geschäftsdaten löschen“ (Gefahrenbereich) entfernt das Protokoll nicht; gelöschte ausgestellte Rechnungen bleiben darin sichtbar.
- Eine Teil-Wiederherstellung der Kunden aus einem Backup (4.3) wird als ein Eintrag `restore` protokolliert.

### 3.5 Rechnungssiegel und Hash-Kette

- Beim Ausstellen einer Rechnung berechnet Zettel einen SHA-256-Hash über den Inhalt (Rechnungskopf und Positionen) und hängt ihn als **Siegel** an eine Kette (`invoice_seals`). Jedes Siegel enthält zusätzlich den Hash seines Vorgängers; eine nachträglich geänderte, entfernte oder eingefügte Zeile bricht die Kette.
- Nicht versiegelt sind Felder, die sich legitim nach dem Ausstellen ändern (Status, Versand-/Zahlungsdatum, bezahlter Betrag, interne Notizen, PDF-Pfad).
- Beim Programmstart versiegelt Zettel nachträglich alle ausgestellten Rechnungen ohne Siegel: Rechnungen aus einer älteren Programmversion und Rechnungen, deren Siegel beim Ausstellen fehlschlug. Der Nachweis beginnt für diese Rechnungen erst zu diesem Zeitpunkt.
- Die Hash-Kette macht Änderungen sichtbar, die an ihr vorbei erfolgen (z. B. über einen Fehler oder ein anderes Programm). Sie ist ein einfacher SHA-256 ohne geheimen Schlüssel und ohne externen Anker, **keine qualifizierte Signatur** und kein Zeitstempel einer dritten Stelle; die Sperr-Trigger sind gewöhnliche SQLite-Trigger.
- Wer die Datenbank mit einem SQLite-Werkzeug bearbeitet, kann Trigger entfernen und die Kette neu berechnen oder die gesamte Datenbank ersetzen. Dagegen helfen Zugriffsschutz (5.2) und Backups an getrennten Orten (4.1) sowie das regelmäßige Festhalten des letzten Prüfstands (5.1).

### 3.6 Integritätsprüfung

- Einstellungen → Daten und Backup → Integritätsprüfung prüft die Siegelkette (Verkettung, Hashes) und vergleicht jede ausgestellte Rechnung mit ihrem Siegel.
- Gemeldet werden u. a.: unterbrochene Kette, manipuliertes Siegel, geänderter Rechnungsinhalt, gelöschte Rechnung, nicht versiegelte Rechnung (Warnung).
- Jede Meldung ist zu klären und das Ergebnis zu dokumentieren (5.1).

### 3.7 Schnittstellen und Exporte

- Export: DATEV-Buchungsstapel (CSV), UStVA-, Anlage-EÜR-, Umsatzsteuererklärungs- und ZM-Auswertung (CSV), UStVA als XML für Mein ELSTER, Änderungsprotokoll (CSV), XRechnung-XML, Backup-ZIP, Jahresarchiv (2.5), Export für die Betriebsprüfung (ZIP mit `index.xml` und CSV-Tabellen im Beschreibungsstandard der Finanzverwaltung, ein Jahr; Auswertungen → Jahresabschluss) und diese Verfahrensdokumentation (Markdown; Einstellungen → Daten und Backup).
- Kommandozeile: `zettel-cli` steuert dieselbe Datenbank ohne die App (Rechnungen, Angebote, Mahnungen, Kunden) und führt Siegel und Änderungsprotokoll nach denselben Regeln. [Falls genutzt: wofür, durch wen]
- Versand per E-Mail: Zettel übergibt PDF und Empfänger an das lokale Mail-Programm (kein SMTP, keine Kopie der Nachricht in Zettel). Die versendete E-Mail wird im Mail-Programm archiviert (Aufbewahrung siehe 4.2).
- Maschinelle Auswertbarkeit für Betriebsprüfungen (Datenzugriff Z1–Z3): Für Z3 (Datenüberlassung) bietet Zettel den Export für die Betriebsprüfung: `index.xml` mit CSV-Tabellen je Jahr, dazu die PDF-Belege aus dem Jahresarchiv. Die DTD `gdpdu-01-09-2004.dtd` des Beschreibungsstandards liegt nicht bei und wird bei Bedarf neben `index.xml` gelegt. [Vorgehen ergänzen: Herausgabe auf Datenträger, Ansprechpartner, Zeitpunkt].

## 4. Betriebsdokumentation

### 4.1 Datensicherung

- Zettel erstellt auf Wunsch ein **Backup** (ZIP mit Datenbank-Snapshot, den Belegen aus `Rechnungen`, `Angebote`, `Mahnungen`, `Eingangsrechnungen`, `Vorgaenge`, `Steuer` und `Eingang`, dem Logo sowie Manifest). Nicht enthalten ist `Backups/`.
- [Intervall des automatischen Backups oder aus; manuelle Backups jeweils ___] Das automatische Backup legt beim Start der App einen rotierenden Wochen-Snapshot (`auto-<Wochentag>.zip`, unverschlüsselt) im Ordner `Backups/` des Dokumente-Roots an, bei nicht erreichbarem Dokumente-Ordner im Ordner `Backups/` des App-Datenverzeichnisses. Zusätzlich sind manuelle Backups möglich.
- Manuelle Backups können mit einem Passwort **verschlüsselt** werden (AES-256-GCM, Schlüsselableitung Argon2id). Zettel speichert kein Passwort; **ohne Passwort ist ein verschlüsseltes Backup unbrauchbar**. Ablage des Passworts: [Passwortmanager / Tresor]. [bestätigen: Backup-Passwörter werden getrennt vom Rechner aufbewahrt]
- Speicherorte: lokal `<Dokumente-Root>/Backups/` (siehe 3.1), und zusätzlich [externe Festplatte / verschlüsselter Cloud-Ordner / NAS]. [bestätigen: Mindestens eine Kopie liegt außerhalb des Rechners]
- Prüfung: [vierteljährlich] wird ein Backup testweise wiederhergestellt (am besten im Sandbox-Modus von Zettel) und die Integritätsprüfung durchgeführt.

### 4.2 Aufbewahrung

*Keine Rechtsberatung — Fristen im Einzelfall mit Steuerberater abstimmen.*

| Unterlagen | Frist |
| --- | --- |
| Buchungsbelege, z. B. Ausgangs- und Eingangsrechnungen | 8 Jahre¹ |
| Bücher, Aufzeichnungen (auch die Zettel-Datenbank und DATEV-Exporte), Jahresabschlüsse, Inventare, Verfahrensdokumentation | 10 Jahre |
| Empfangene und abgesandte Handels- und Geschäftsbriefe (z. B. Angebote, Mahnungen, versendete E-Mails) | 6 Jahre |

¹ § 147 Abs. 3 AO in der Fassung des Bürokratieentlastungsgesetzes IV; gilt für Unterlagen, deren Aufbewahrungsfrist am 1.1.2025 noch nicht abgelaufen war.

- Die Frist beginnt mit Ende des Kalenderjahres, in dem der Beleg entstanden ist. Sie läuft nicht ab, solange die Steuer, für die die Unterlagen von Bedeutung sind, noch festgesetzt werden kann, z. B. bei laufender Betriebsprüfung (Ablaufhemmung, § 147 Abs. 3 Satz 5 AO).
- Die Verfahrensdokumentation wird so lange aufbewahrt wie die Unterlagen, auf die sie sich bezieht, auch in älteren Fassungen. Jedes Jahresarchiv (2.5) enthält zusätzlich die vorausgefüllte Fassung vom Tag seiner Erstellung.
- [bestätigen: Während der Aufbewahrungsfrist werden Daten und Belege nicht gelöscht; „Alle Geschäftsdaten löschen“ und „Einzelne Tabellen leeren“ werden im Echtbetrieb nicht benutzt]
- [bestätigen: Die Lesbarkeit von Backups und PDF/A-Belegen wird jährlich geprüft; bei einem Datenträger- oder Systemwechsel werden die Daten vollständig migriert]

### 4.3 Wiederherstellung

- **Vollständige Wiederherstellung**: ersetzt die gesamte Datenbank samt Änderungsprotokoll, Siegelkette und Einstellungen sowie die Belege durch den Stand des Backups und wird beim nächsten Programmstart angewendet. Alles, was nach dem Backup entstanden ist, geht verloren.
- Danach zeigen die Dateipfade der Belege und des Logos auf die wiederhergestellten Dateien im Dokumente-Ordner. Jede so umgestellte Zeile steht als Änderung ihres Dateipfads im Änderungsprotokoll; die Siegel berührt das nicht, der Dateipfad ist nicht versiegelt.
- Ein Sicherheits-Backup legt die vollständige Wiederherstellung nicht an: Die bisherige Datenbank bleibt als `zettel.db.bak` im App-Datenverzeichnis liegen und wird bei der nächsten vollständigen Wiederherstellung überschrieben.
- Die Nummernzähler stehen danach auf dem Stand des Backups; nach dem Backup vergebene Nummern können erneut vergeben werden. [Vorgehen, wenn nach dem Backup Belege entstanden sind: Zähler anpassen, Belege prüfen]
- Rechnungen, Ausgaben, Bankumsätze, Meldungen und Einstellungen lassen sich nur vollständig wiederherstellen: Sie gehen gemeinsam in die Zahlen vergangener Zeiträume und abgegebener Meldungen ein und verweisen teils ohne Fremdschlüssel aufeinander (z. B. Zahlung und Kontoumsatz).
- **Teil-Wiederherstellung der Kunden**: legt zuerst ein Sicherheits-Backup an (`pre-restore-….zip` im Backup-Ordner) und ersetzt dann nur die Kundenstammdaten. Kunden, die nach dem Backup angelegt wurden und auf die nichts verweist, entfallen dabei.
  - Ausgestellte Rechnungen behalten den Kunden-Schnappschuss, mit dem sie ausgestellt wurden; ZM und DATEV-Export lesen den Kunden daraus, die übrigen Auswertungen brauchen keine Kundendaten. Einzige Ausnahme: Fehlen im Schnappschuss Leitweg-ID oder E-Mail-Adresse, nimmt der XRechnung-Export einer ausgestellten Rechnung sie aus den aktuellen Kundendaten. Entwürfe übernehmen beim Ausstellen die dann gültigen Kundendaten.
  - Zettel bricht ab, wenn danach Rechnungen, Angebote, Vorlagen oder Projekte auf einen Kunden zeigen würden, der im Backup fehlt oder dort ein anderer ist (erkennbar an Kundennummer und Anlagezeitpunkt).
  - Das Änderungsprotokoll bleibt erhalten; es erhält genau einen Eintrag `restore`. Die einzelnen ersetzten Zeilen werden nicht protokolliert: Zettel entfernt dafür kurzzeitig alle Trigger und stellt sie danach wieder her. Protokoll und Rechnungssiegel bleiben unverändert.
  - Bis Version 0.27 ließen sich auch Rechnungen und Einstellungen einzeln wiederherstellen; dabei wurde `invoice_seals` durch die Siegel aus dem Backup ersetzt, später entstandene Siegel gingen verloren. Steht ein solcher `restore`-Eintrag im Protokoll, ist die Integritätsprüfung auszuführen.
- Jede Wiederherstellung wird hier festgehalten: [Datum, Grund, Backup-Datei, durchgeführt von, Ergebnis der Integritätsprüfung].

### 4.4 Programmaktualisierungen

- Zettel prüft auf Updates (signiert) und installiert sie nach Bestätigung. [Update-Kanal stabil / Beta].
- Vor einem Update ist ein aktuelles Backup zu erstellen. Nach einem Update ist die Version in Abschnitt 1 einzutragen und die Integritätsprüfung auszuführen.
- Datenbank-Migrationen laufen automatisch beim Start. Wirkung auf die Dokumentation: siehe [Versionshinweise](https://jonax1337.github.io/Zettel/hilfe/versionshinweise/).

## 5. Internes Kontrollsystem (IKS)

### 5.1 Regelmäßige Kontrollen

| Kontrolle | Rhythmus | Verantwortlich | Nachweis |
| --- | --- | --- | --- |
| Integritätsprüfung durchführen, Meldungen klären | [monatlich und vor jeder Übergabe an die Steuerberatung] | [Name] | [Notiz/Ablage] |
| Letzten Prüfstand festhalten: Ergebnis der Integritätsprüfung (Anzahl Siegel/Rechnungen) und Siegel-Hash der zuletzt ausgestellten Rechnung (Rechnungsdetail → Verlauf, erste 12 Zeichen) notieren und getrennt vom Rechner ablegen | [monatlich] | [Name] | [Notiz/Ablage] |
| Lückenlose Rechnungsnummern prüfen (Rechnungsliste, von Hand) | [vierteljährlich] | [Name] | [Notiz/Ablage] |
| Offene Posten und Zahlungseingänge abgleichen | [wöchentlich] | [Name] | [Notiz/Ablage] |
| Kontoauszüge eingelesen, Saldenprüfung ohne Meldung | [monatlich] | [Name] | [Notiz/Ablage] |
| Eingangsordner leer, Eingangsrechnungen vollständig erfasst | [monatlich] | [Name] | [Notiz/Ablage] |
| Abgabevermerke der Voranmeldungen vollständig | [monatlich] | [Name] | [Notiz/Ablage] |
| Backup erstellt und extern abgelegt | [wöchentlich] | [Name] | [Backup-Dateiname/Datum] |
| Wiederherstellungstest | [vierteljährlich] | [Name] | [Protokoll] |
| Jahresabschluss durchgehen, Jahresarchiv speichern und ablegen | [jährlich] | [Name] | [Archivdatei] |

Auffälligkeiten (z. B. Meldung der Integritätsprüfung) werden mit Datum, Ursache und Maßnahme hier oder in [Ablageort] festgehalten.

### 5.2 Zugriffsschutz

- Der Rechner ist durch [Anmeldepasswort / PIN / Biometrie] geschützt, die Bildschirmsperre aktiviert sich nach [Minuten]. Die Festplatte ist [verschlüsselt: BitLocker / FileVault / LUKS].
- Zettel selbst kennt keine Benutzerverwaltung; der Zugriff auf die Daten entspricht dem Zugriff auf das Benutzerkonto des Betriebssystems. [Nur der Inhaber nutzt das Konto / weitere Personen: ___ mit eigenem Konto].
- Betriebssystem und Virenschutz werden aktuell gehalten: [Verfahren].
- [bestätigen: Backup-Passwörter und Zugänge werden getrennt vom Rechner aufbewahrt]

### 5.3 Mandanten und Sandbox

- Zettel kann mehrere Mandanten (eigene Datenbank und Ablage) verwalten. Eingesetzte Mandanten: [Liste].
- Der **Sandbox-Modus** arbeitet mit einer getrennten Testdatenbank; das Banner „Sandbox“ zeigt ihn an. [bestätigen: Echte Belege entstehen ausschließlich im Echtbetrieb]

## 6. Änderungshistorie der Dokumentation

| Datum | Version der Dokumentation | Änderung | Zettel-Version | Bearbeiter |
| --- | --- | --- | --- | --- |
| [Datum] | 1.0 | Erstfassung | [Version] | [Name] |
| [Datum] | [1.1] | [z. B. neues Backup-Ziel] | [Version] | [Name] |

Frühere Fassungen werden aufbewahrt: [Ablageort].
