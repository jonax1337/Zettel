# Compliance & rechtliche Hinweise

Zettel erzeugt elektronische Rechnungen nach **EN 16931** (ZUGFeRD/Factur-X, XRechnung) und bereitet Daten für die deutsche Buchführung vor. Damit ist Zettel ein **Hilfsmittel**, keine vollständige Buchhaltungssoftware — und ersetzt erst recht keinen Steuerberater.

Dieses Dokument beschreibt, was Zettel kann, was bewusst nicht abgedeckt ist, und wo du als Nutzer selbst tätig werden musst.

## Keine Rechts- oder Steuerberatung

Die Inhalte dieser Datei sowie der Anwendung sind eine **technische Beschreibung**, keine Rechtsberatung. Konkrete Fragen zu Aufbewahrung, GoBD-Konformität, E-Rechnungspflicht, Umsatzsteuer-Behandlung oder Bilanzierung bitte mit deinem **Steuerberater** oder einer **Rechtsanwältin** klären. Die ersten Rechnungen vor dem produktiven Versand prüfen lassen. Rechtliche Angaben (Fristen, Stichtage) sind eine allgemeine Orientierung ohne Gewähr.

## EN 16931 / ZUGFeRD / Factur-X

Zettel erzeugt PDF/A-3 mit eingebettetem CII-XML. Geprüft wird mit dem mitgelieferten [KoSIT-Validator](https://github.com/itplr-kosit/validator) (Release-Build); dessen Konfiguration deckt **EN 16931** (Standardprofil) und **XRechnung** ab. **BASIC** und **EXTENDED** setzen nur eine andere Profil-URN auf denselben Inhalt und werden weder vom Validator noch gegen das XSD geprüft — im Zweifel EN 16931 verwenden.

**Was wir nach bestem Wissen umsetzen:**

- BR-CO-26-konformer `BT-29`-Fallback für Kleinunternehmer ohne USt-IdNr.
- Reverse-Charge intra-EU (`CategoryCode K`) und Drittland (`CategoryCode G`) inkl. Pflicht-Hinweistexte
- Storno als first-class Credit Note (CII `InvoiceReferencedDocument` in `ApplicableHeaderTradeSettlement`)
- Leistungszeiträume auf Header- (BG-14, BT-73/74) und Positions-Ebene (BG-26, BT-134/135)
- Lange Positions-Beschreibungen (BT-154)
- Käuferreferenz / Leitweg-ID (BT-10), wenn sie an der Rechnung gesetzt ist

**Positionsbeträge:** Menge × Einzelpreis wird exakt in Cent berechnet; halbe Cent werden zum höheren Wert gerundet. Jede Position wird einzeln gerundet, die USt ebenfalls je Position. Mengen werden mit höchstens vier Nachkommastellen gespeichert. Ausgestellte Rechnungen, wieder geöffnete Rechnungsentwürfe mit Nummer, Stornorechnungen dazu und Angebote, zu denen bereits ein PDF erzeugt wurde, behalten ihre gespeicherten Beträge, bis Menge oder Preis einer Position geändert werden — auch wenn sie aus der Zeit vor dieser Rundungsregel stammen.

**Aber:** Validierungs-Profile entwickeln sich weiter. Wir testen gegen den aktuellen KoSIT-Validator zum Zeitpunkt jedes Releases. Wenn dein Empfänger eine spezielle Validierungs-Regel (z.B. ein bestimmtes B2B-Portal) anwendet, kann es Edge-Cases geben. Bug-Reports mit konkretem Validator-Output sind willkommen — siehe Issue-Template „ZUGFeRD validation".

### XRechnung

Rechnungen lassen sich zusätzlich als **XRechnung 3.0 (CII)** exportieren — als eigenständige `.xml` neben dem PDF (Rechnungsdetail → Menü → „XRechnung exportieren", CLI: `invoice:xrechnung`).

- Die **Leitweg-ID** wird am Kunden hinterlegt und beim Anlegen als Käuferreferenz (BT-10) in die Rechnung kopiert; pro Rechnung lässt sie sich überschreiben. Stornorechnungen erben die Referenz der Originalrechnung.
- Vor dem Export prüft Zettel die Pflichtangaben (`src/lib/xrechnung/preflight.ts`): Leitweg-ID, Firmenname und Anschrift des Verkäufers, Ansprechpartner, Telefonnummer und E-Mail-Adresse des Verkäufers, USt-IdNr. oder Steuernummer, IBAN, Anschrift und E-Mail-Adresse des Kunden. Fehlt etwas, zeigt Zettel die Liste statt einer ungültigen Datei.
- Die erzeugte Datei besteht den gebündelten KoSIT-Validator mit dem Szenario „EN16931 XRechnung (CII)". Getestet ist das gegen diesen Validator, **nicht gegen jedes Behörden- oder Einkaufsportal**. Entwürfe lassen sich nicht exportieren; Rechnung erst ausstellen.

### E-Rechnungspflicht (B2B, Deutschland)

*Keine Rechtsberatung — Stichtage und Ausnahmen im Einzelfall mit dem Steuerberater abstimmen.*

- **Empfangen:** Unternehmen müssen E-Rechnungen im B2B-Bereich seit dem **1.1.2025** empfangen können.
- **Ausstellen:** Die Pflicht gilt schrittweise: ab dem **1.1.2027** für Unternehmen mit mehr als 800.000 € Vorjahresumsatz, ab dem **1.1.2028** für alle. Sie betrifft inländische B2B-Umsätze; Kleinbetragsrechnungen bis 250 € und Fahrausweise sind ausgenommen, ebenso **Kleinunternehmer** (§ 19 UStG, § 34a UStDV).

Was Zettel dazu bietet:

- **Ausgang:** ZUGFeRD/Factur-X (PDF/A-3 mit eingebettetem XML) im Profil EN 16931 sowie XRechnung (XML); beide prüft der gebündelte Validator. BASIC und EXTENDED bietet Zettel zusätzlich an, prüft sie aber nicht (siehe oben); ob sie bei deinem Empfänger als E-Rechnung gelten, klärst du mit dem Steuerberater. MINIMUM und BASIC WL bietet Zettel nicht an.
- **Eingang:** Zettel liest eingehende ZUGFeRD-/Factur-X-PDFs und reine XML-E-Rechnungen (XRechnung und andere CII-Rechnungen, UBL) als Ausgabe ein (Ausgaben → Drop-Zone oder Eingangsordner). Ob eine XML-Datei der Norm entspricht, prüft Auswertungen → „E-Rechnung prüfen". PDFs ohne XML liest Zettel über eine Text-Heuristik, Fotos und Scans über die Texterkennung des Betriebssystems (Windows, macOS); beides ist nur ein Vorschlag, den du prüfst.
- **Ablage:** Zettel kopiert das importierte Original (PDF mit eingebettetem XML, reine XML-Datei oder Bild) nach `Eingangsrechnungen/<Lieferant>/`; maßgeblich ist das Original, nicht die erfassten Felder. Bei einer reinen XML-E-Rechnung ist die XML-Datei das Original, nicht eine Darstellung davon. Wie lange und in welcher Form du empfangene E-Rechnungen aufbewahren musst, klärst du mit dem Steuerberater.

## GoBD — Grenzen, die du kennen musst

Die [Grundsätze zur ordnungsmäßigen Führung und Aufbewahrung von Büchern, Aufzeichnungen und Unterlagen in elektronischer Form sowie zum Datenzugriff (GoBD)](https://www.bundesfinanzministerium.de/) stellen Anforderungen u.a. an **Unveränderbarkeit**, **Nachvollziehbarkeit**, **Vollständigkeit**, **Zeitgerechtheit** und das Vorhandensein einer **Verfahrensdokumentation**.

**Was Zettel beiträgt:**

- Erzeugte Rechnungs-PDFs sind durch das eingebettete ZUGFeRD-XML inhaltlich identisch maschinen- und menschen-lesbar
- **Änderungsprotokoll:** Datenbank-Trigger schreiben jede Änderung (Anlegen, Ändern, Löschen) an Rechnungen, Positionen, Zahlungen, Mahnungen, Ausgaben und ihren Zahlungen, Kunden, Lieferanten, Einstellungen, Kleinunternehmer-Status, Ausgabenkategorien, Vorgänge, Pauschalen, Anlagen, Bankkonten, Kontoumsätzen und Kontoauszug-Salden, Skonti auf Ausgaben sowie jeden Abgabevermerk mit alten und neuen Werten in die Tabelle `audit_log`. Die Tabelle ist append-only: Trigger verhindern das Ändern und Löschen von Zeilen, auch für Änderungen über die CLI. „Daten löschen" entfernt das Protokoll nicht.
- **Abgabevermerke:** Was für eine Umsatzsteuer-Voranmeldung abgegeben wurde (Kennzahlen, Kennzahl 83, Datum, Weg, Transferticket, Protokoll-PDF), steht in `vat_filings`, was für eine Anlage EÜR abgegeben wurde (Kennzahlen, steuerpflichtiger Gewinn Kz 219, Datum, Weg, Transferticket, Protokoll-PDF unter `Steuer/EUER/<Jahr>/`) in `annual_filings`, dort auch die Umsatzsteuererklärung (Kennzahlen, Kennzahl 816, Protokoll unter `Steuer/USt/<Jahr>/`) und die Anmeldung der Sondervorauszahlung bei Dauerfristverlängerung (angemeldeter Betrag, Kennzahl 38; Protokoll unter `Steuer/UStVA/<Jahr>/`), was für eine Zusammenfassende Meldung abgegeben wurde (alle Meldezeilen des Zeitraums, auch nach einer Berichtigung; Protokoll unter `Steuer/ZM/<Jahr>/`) in `zm_filings`; alle sind append-only, eine Korrektur ist ein weiterer Vermerk. Die Voranmeldung für Dezember zieht die zuletzt vermerkte Sondervorauszahlung als Kennzahl 39 ab. „Daten löschen“ entfernt die Vermerke nicht. Belege eines gemeldeten Zeitraums bleiben bewusst änderbar (mit Änderungsprotokoll), eine Sperre gibt es nicht; weichen die Werte danach vom letzten Vermerk ab, nennen Bericht und Aufgabenliste die fällige Berichtigung.
- **Rechnungssiegel:** Beim Ausstellen (und beim bewussten Zurücksetzen auf Entwurf) hängt Zettel ein Siegel an eine SHA-256-Hash-Kette über den Rechnungsinhalt (`invoice_seals`, ebenfalls append-only). Die Kette macht Änderungen sichtbar, die an ihr vorbei erfolgen; gegen gezielte Manipulation der Datenbank schützt sie nicht (siehe Tabelle unten).
- **Integritätsprüfung:** Einstellungen → Daten und Backup → „Integritätsprüfung (GoBD)" vergleicht jede ausgestellte Rechnung mit ihrem Siegel und meldet unterbrochene Ketten, geänderte oder gelöschte Rechnungen. Das Änderungsprotokoll lässt sich als CSV exportieren.
- Im normalen Ablauf lassen sich Rechnungen mit vergebener Nummer nicht löschen und nicht ohne Stornorechnung stornieren; nur Entwürfe ohne Nummer können verworfen werden. Eine Ausnahme ist „Daten löschen“ (Einstellungen → Gefahrenbereich): Es löscht auch ausgestellte Rechnungen; Änderungsprotokoll und Siegel bleiben, die Integritätsprüfung meldet die Rechnungen dann als gelöscht.
- Stornos werden als Credit Note **zusätzlich** angelegt, nicht als Löschung der Originalrechnung — die ursprüngliche Rechnungsnummer bleibt belegt
- Rechnungs-Nummern sind lückenlos: Drafts bekommen einen `DRAFT-…`-Platzhalter, der echte Nummern-Counter wird erst beim Ausstellen gezogen (siehe `displayInvoiceNumber()`). Gelöschte Drafts erzeugen keine Lücke.
- DATEV-Export (Format 700) erlaubt Übergabe an den Steuerberater in branchenüblichem Format
- Eine ausfüllbare [Vorlage für die Verfahrensdokumentation](./docs/verfahrensdokumentation.md)

**Was Zettel NICHT leistet (das musst du selbst sicherstellen):**

| GoBD-Aspekt | Status in Zettel |
|---|---|
| Append-only Audit-Log aller Änderungen | ⚠️ teilweise — Änderungsprotokoll und Rechnungssiegel sind vorhanden (s. o.), aber **keine qualifizierte elektronische Signatur** und **kein Zeitstempel einer dritten Stelle**. Die Hash-Kette ist ein einfacher SHA-256 ohne geheimen Schlüssel und ohne externen Anker, die Sperr-Trigger sind gewöhnliche SQLite-Trigger: Wer die Datenbank mit einem SQLite-Werkzeug bearbeitet, kann Trigger entfernen und die Kette neu berechnen oder die gesamte Datenbank ersetzen. Dagegen helfen Zugriffsschutz und Backups an getrennten Orten. **Ausnahme von „append-only“:** Eine Teil-Wiederherstellung des Bereichs Rechnungen entfernt die Trigger kurzzeitig, ersetzt `invoice_seals` durch die Siegel des Backups (Siegel, die nach dem Backup entstanden sind, gehen verloren) und stellt die Trigger wieder her; im Änderungsprotokoll steht dafür ein Eintrag `restore`. Jede ausgestellte Rechnung ohne Siegel versiegelt Zettel beim Start nachträglich und zeigt einen Hinweis — der Nachweis beginnt für sie erst dann, den Hinweis also nicht übergehen. Nicht protokolliert werden u. a. Angebote, Vorlagen wiederkehrender Rechnungen und Ausgaben und Zeiterfassung; die aus einer Vorlage erzeugten Ausgaben stehen im Protokoll |
| Versionierung von Stammdaten (Kunde X hatte 2024 Adresse A, 2025 Adresse B) | ⚠️ teilweise — Änderungen an Kunden, Lieferanten, Einstellungen und Ausgabenkategorien stehen mit alten und neuen Werten im Änderungsprotokoll, eine Versionierung der Stammdaten selbst gibt es nicht (der aktuelle Stand überschreibt den alten). Ausgestellte Rechnungen enthalten den damaligen Kundenstand (Snapshot beim Ausstellen) |
| Verfahrensdokumentation | ⚠️ Du musst sie selbst erstellen — Zettel liefert nur die [Vorlage](./docs/verfahrensdokumentation.md), siehe Abschnitt unten |
| Aufbewahrung der Originale (Fristen siehe unten) | ⚠️ Liegt bei dir — Zettel legt die PDFs im Dokumente-Ordner ab (siehe „Speicherorte"), Backup-Verantwortung ist deine |
| Zertifizierung („GoBD-konform") | ❌ Zettel hat keine Software-Zertifizierung. Eine solche ist auch rechtlich **nicht vorgeschrieben** — entscheidend ist, dass dein **Gesamtprozess** die GoBD erfüllt |

### Du brauchst eine Verfahrensdokumentation

Bei einer Betriebsprüfung kann das Finanzamt verlangen, deine **Verfahrensdokumentation** einzusehen — also eine schriftliche Beschreibung, wie du Belege erfasst, ablegst und aufbewahrst. Das ist **deine Pflicht**, nicht die der Software.

Eine Minimal-Verfahrensdokumentation für einen Solo-Selbstständigen mit Zettel sollte enthalten:

1. **Allgemein:** Wer (du), wo (Privatadresse / Büro), womit (Zettel v0.x.y, Plattform)
2. **Erfassung:** Wie kommen Belege rein? (Eingangsrechnung als ZUGFeRD-PDF oder XML → Ausgaben → Drop-Zone; Papierbelege als Foto oder Scan, etwa vom Handy über den Eingangsordner `Eingang/`; Kassenbons und Bescheide als Beleg am Vorgang; ob und wann du Papieroriginale nach dem Scannen vernichtest, regelst du hier)
3. **Bearbeitung:** Wer hat Zugriff (nur du), wann werden Rechnungen ausgestellt (in der Regel innerhalb 6 Monate nach Leistungserbringung gemäß § 14 UStG)
4. **Speicherung:** Wo liegen die PDFs (Dokumente-Ordner, siehe „Speicherorte"), wo die DB (siehe `PRIVACY.md`), wie wird gesichert (Backup-Funktion in Zettel → verschlüsseltes ZIP → externe Festplatte / NAS / Cloud nach Wahl), Rotations-Intervall
5. **Aufbewahrung:** Fristen siehe Abschnitt „Aufbewahrungsfristen"; Sicherstellung der Lesbarkeit über diesen Zeitraum (das eingebettete ZUGFeRD-XML hilft hier — PDF/A-3 ist langzeit-archivfähig)
6. **Datenzugriff:** Wie kann eine Betriebsprüfung auf die Daten zugreifen? → DATEV-Export aus Zettel, plus die PDFs

Als Ausgangspunkt dient die mitgelieferte [Vorlage `docs/verfahrensdokumentation.md`](./docs/verfahrensdokumentation.md); sie beschreibt auch die technischen Schutzmechanismen (Änderungsprotokoll, Siegel, Integritätsprüfung, Backup/Restore). Eine weitere Vorlage ist die [Muster-Verfahrensdokumentation der Bundessteuerberaterkammer für die geordnete Belegablage](https://www.bstbk.de/) — frei verfügbar.

## Speicherorte

Zettel legt Belege (`Rechnungen/`, `Angebote/`, `Mahnungen/`, `Eingangsrechnungen/<Lieferant>/`, `Vorgaenge/<Jahr>/`), den Eingangsordner (`Eingang/`) und Backups (`Backups/`) unter einem Dokumente-Root ab:

- Standard: `<Dokumente>/Zettel`
- Sandbox: `<Dokumente>/Zettel-Sandbox`
- Eigener Mandant: `<Dokumente>/Zettel/Mandanten/<Mandanten-ID>`

`<Dokumente>` ist der Ordner „Dokumente" des Betriebssystems (unter Windows der bekannte Ordner „Dokumente", er folgt also einer Umleitung nach OneDrive). Die Datenbank liegt davon getrennt im App-Daten-Ordner (siehe [`PRIVACY.md`](./PRIVACY.md)).

**PDF-Vorschau von Entwürfen:** „PDF-Vorschau“ bei Rechnungs-, Stornorechnungs- und Angebotsentwürfen erzeugt eine Datei im Cache-Ordner der App (Windows `%LOCALAPPDATA%\digital.laux.zettel\pdf-preview`, Pfade für macOS und Linux in [`PRIVACY.md`](./PRIVACY.md)), nicht im Dokumente-Root. Sie ist **kein Beleg im Sinne der GoBD**: kein eingebettetes XML, kein PDF/A, kein Zahlungs-QR-Code, jede Seite trägt „ENTWURF“, es wird keine Nummer vergeben, nichts archiviert oder versioniert, und weder das Änderungsprotokoll noch die Siegelkette erfahren davon. Zettel überschreibt die Datei je Dokument und löscht alle Vorschauen beim Start und beim Beenden der App; verschickst oder bewahrst du eine Vorschau selbst auf, ist das deine Entscheidung und kein Zettel-Beleg.

## Mail-Übergabe

„Per E-Mail senden" bei Rechnungen, Angeboten und Mahnungen übergibt PDF und Empfänger an dein **lokales Mail-Programm** (Windows: Simple MAPI, macOS: Mail.app, Linux: `xdg-email`; schlägt das fehl, öffnet Zettel einen `mailto:`-Link ohne Anhang und zeigt den PDF-Ordner). Es gibt **keinen SMTP-Versand** durch Zettel und **keine Kopie der versendeten E-Mail** in Zettel.

Das hat eine Konsequenz für die Aufbewahrung: Die versendete E-Mail selbst (Geschäftsbrief, Frist siehe unten) archivierst **du** in deinem Mail-Programm bzw. Mail-Archiv. Zettel kann nicht sicher wissen, ob die Nachricht im Mail-Programm tatsächlich abgeschickt wurde.

## § 14 UStG — Rechnungs-Pflichtangaben

Zettel führt die Pflichtangaben nach § 14 Abs. 4 UStG. Du bist verantwortlich dafür, dass die Felder unter **Einstellungen → Unternehmen** (Name, Anschrift) und **Einstellungen → Steuern** (Steuernummer, USt-IdNr.) korrekt befüllt sind:

- Vollständiger Name und Anschrift (Aussteller + Empfänger)
- Steuernummer **oder** USt-IdNr. (für Kleinunternehmer reicht die Steuernummer)
- Ausstellungsdatum
- Fortlaufende Rechnungsnummer (Zettel handhabt das)
- Menge / Art der Leistung
- Leistungszeitpunkt / -zeitraum
- Entgelt + Steuersatz / Steuerbetrag — oder bei § 19 UStG der entsprechende Hinweistext

**Hinweistexte werden automatisch eingefügt:**

- § 19 UStG: „Gemäß § 19 UStG wird keine Umsatzsteuer berechnet."
- Reverse-Charge intra-EU: „Steuerschuldnerschaft des Leistungsempfängers / Reverse charge"
- Reverse-Charge Drittland: Hinweis auf Export außerhalb der EU

## § 19 UStG — Kleinunternehmer

Zettel unterstützt den Kleinunternehmer-Modus als First-Class-Feature. Der Status gilt ab einem Datum: Ein Wechsel (Einstellungen → Steuern, „Wechsel erfassen“) gilt vom gewählten Tag an, und Anlage EÜR, UStVA (Vorsteuer in KZ 66) und Steuer-Rücklage werten jede Ausgabe nach dem Status an ihrem Rechnungsdatum aus. Rechnungen tragen den Status, mit dem sie angelegt wurden, auch Entwürfe beim späteren Ausstellen. Die Historie steht in der Tabelle `kleinunternehmer_periods` und im Änderungsprotokoll. Die Umsatzgrenzen (seit 2025: **25.000 € Vorjahr / 100.000 € lfd. Jahr**, § 19 Abs. 1 UStG) zeigt die Übersicht, solange du Kleinunternehmer:in bist. Gerechnet wird der Gesamtumsatz nach § 19 Abs. 2 UStG aus den **Zahlungseingängen** auf Rechnungen in Zettel (netto, Erstattungen auf Stornorechnungen mindern ihn) und den sonstigen Einnahmen unter Vorgänge, von denen Zettel nicht weiß, welche nicht steuerbar sind; sonstige Leistungen mit Leistungsort im Ausland zählen nicht, Ausfuhren und innergemeinschaftliche Lieferungen schon. Umsätze außerhalb von Zettel, steuerfreie Umsätze nach § 4 Nr. 8 ff. UStG und Verkäufe von Anlagevermögen unterscheidet Zettel nicht. Die Aufgabenliste warnt ab 80 % der 100.000 €, meldet das Überschreiten (schon der vereinnahmte Umsatz, mit dem die Grenze überschritten wird, ist nicht mehr steuerfrei) und kündigt die Regelbesteuerung für das Folgejahr an, sobald der Umsatz 25.000 € übersteigt. Im Jahr der Neugründung gilt die Grenze von 25.000 € schon für das laufende Jahr (BMF-Schreiben vom 18.3.2025, Abschnitte 19.1 und 19.7 UStAE); ein Gründungsdatum kennt Zettel nicht, deshalb steht das nur als Hinweis da. Den Wechsel erfasst du mit Datum unter Einstellungen → Steuern; danach musst du u.a. Umsatzsteuer-Voranmeldungen abgeben.

## Umsatzsteuer-Voranmeldung (UStVA)

Zettel **bereitet vor**, aber **versendet nicht**. Der UStVA-Report (Auswertung → UStVA) zeigt die Kennzahlen 81/86/41/21/43/45/46/47/84/85/89/61/66/67 je Monat oder Quartal, wie unter Einstellungen → Steuern als Voranmeldungszeitraum gewählt. Sonstige Einnahmen zu 19 % oder 7 % zählen in 81/86, die Vorsteuer sonstiger Ausgaben in 66, jeweils zum Zahlungsdatum und nicht aus der Zeit als Kleinunternehmer. Für § 13b-Bezüge rechnet Zettel die Steuer (47/85) zum Regelsatz von 19 %, weil Reverse-Charge-Posten keinen eigenen Satz tragen; ein Bezug zum ermäßigten Satz muss von Hand korrigiert werden. Dieselbe Steuer ist Vorsteuer (67), außer bei Eingangsrechnungen aus der Zeit als Kleinunternehmer: Als Kleinunternehmer schuldest du die Steuer auf § 13b-Bezüge trotzdem (§ 13b Abs. 5 UStG), kannst sie nicht abziehen und gibst für den Zeitraum eine Voranmeldung ab (§ 18 Abs. 4a UStG); der Report nennt dann diese Zahllast. Ware, die ein EU-Lieferant ohne Umsatzsteuer an deine USt-IdNr. liefert, ist ein innergemeinschaftlicher Erwerb (§ 1a UStG): Er steht in Kennzahl 89, die Steuer darauf rechnet ELSTER mit 19 % der vollen Euro, Zettel setzt dieselbe Steuer als Vorsteuer in Kennzahl 61 an. Ein Kleinunternehmer erwirbt unter der Erwerbsschwelle von 12.500 € nur dann steuerpflichtig, wenn er seine USt-IdNr. verwendet (§ 1a Abs. 3 und 4 UStG; Abschnitte 19.1 Abs. 1 Satz 2 und 1a.1 Abs. 2 UStAE); dann schuldet er die Steuer wie bei § 13b, ohne Abzug. Erwerbe zu 7 % (Kennzahl 93) und Einfuhren aus dem Drittland (Einfuhrumsatzsteuer, Kennzahl 62) bildet Zettel nicht ab. Welche Art ein Bezug ist, wählst du an der Ausgabe unter „Umsatzsteuer“. Die Werte trägst du in Mein ELSTER ein oder lädst sie dort als XML-Datei hoch (Umsatzsteuer-Voranmeldung → Datenübernahme → XML-Import); die Datei enthält nur den Nutzdatenteil im Zeichensatz ISO-8859-15, wie die ELSTER-Hilfe „Hochladen von Formulardaten“ es verlangt, und die Steuernummer im ELSTER-Format, die Zettel aus Bescheid-Nummer und Bundesland umrechnet. Mein ELSTER füllt damit das Formular; prüfen und absenden musst du dort selbst. Danach vermerkst du die Abgabe in Zettel (siehe Abgabevermerke oben). Eine Übermittlung direkt aus Zettel ist **noch nicht implementiert**; sie ist das Ziel für 1.0 (siehe [`docs/roadmap-1.0.md`](./docs/roadmap-1.0.md)). Die Verantwortung für die abgegebenen Werte bleibt auch dann bei dir.

Die **Zusammenfassende Meldung** (Auswertung → ZM, § 18a UStG) ist eine Ausfüllhilfe für das Formular in Mein ELSTER oder im BZSt-Online-Portal: je USt-IdNr. eines Kunden in einem anderen EU-Staat die Summe der innergemeinschaftlichen Lieferungen (L) und der sonstigen Leistungen nach § 3a Abs. 2 UStG (S) aus den Rechnungen mit Reverse-Charge „Innergemeinschaftlich“. Die USt-IdNr. kommt aus dem Kundensnapshot der Rechnung; fehlt sie, ist sie keine eines anderen Mitgliedstaats oder ist sie nordirisch (XI) bei einer Dienstleistung, nennt der Bericht die Rechnung und lässt sie weg. Meldezeitraum ist das Quartal; übersteigen die Lieferungen in einem Quartal 50.000 €, meldet Zettel ab dem Monat des Überschreitens monatlich (die Monate davor zusammen mit diesem) und ebenso in den vier folgenden Quartalen, sonstige Leistungen dann in der Meldung mit dem letzten Monat des Quartals (§ 18a Abs. 1 und 2 UStG). Jede Rechnung zählt nach ihrem Datum wie in Kennzahl 41 und 21 der UStVA, Stornorechnungen mindern im eigenen Zeitraum. Jede Zeile ist auf volle Euro abgeschnitten (nicht gerundet; das ist eine Annahme); Kennzahl 41 und 21 schneiden nur ihre Summe ab und liegen deshalb bis zu einem Euro je Zeile höher. Nach § 18a Abs. 8 UStG gehören sonstige Leistungen in den Zeitraum ihrer Ausführung und Lieferungen spätestens in den des Folgemonats: Rechnungen, bei denen das vom Rechnungsdatum abweicht, nennt der Bericht in beiden Zeiträumen zur Prüfung. Fällig ist die ZM am 25. nach dem Zeitraum (keine Dauerfristverlängerung), Kleinunternehmer geben keine ab (§ 18a Abs. 4 UStG). Ändern sich die Zeilen nach der Abgabe, zeigt der Bericht die berichtigte Meldung: nur geänderte Zeilen mit voller Summe, weggefallene mit 0; berichtigt werden muss innerhalb eines Monats (§ 18a Abs. 10 UStG). Nicht enthalten: Dreiecksgeschäfte, Verbringen und Konsignationslager (§ 6b UStG), die jährliche ZM (§ 18a Abs. 9 UStG) und eine Importdatei.

Die **Fristen der Aufgabenliste** (Übersicht) rechnet Zettel aus dem Gesetz, ohne Gewähr: die Voranmeldung zum 10. nach dem Zeitraum, mit Dauerfristverlängerung einen Monat später (§ 18 Abs. 1 UStG, § 46 UStDV), die Sondervorauszahlung zum 10. Februar (§ 48 UStDV), die ZM zum 25. (§ 18a UStG), die Vorauszahlungen auf die Einkommensteuer zum 10. März, 10. Juni, 10. September und 10. Dezember (§ 37 Abs. 1 EStG) und auf die Gewerbesteuer zum 15. Februar, 15. Mai, 15. August und 15. November (§ 19 Abs. 1 GewStG) sowie Anlage EÜR und Umsatzsteuererklärung eines Jahres sieben Monate nach dessen Ende, also zum 31. Juli (§ 149 Abs. 2 Satz 1 AO; für Steuerpflichtige ohne Steuerberatung und ab Veranlagungszeitraum 2024, davor galten verlängerte Fristen nach Art. 97 § 36 EGAO; mit Steuerberatung gilt eine längere Frist nach § 149 Abs. 3 AO). Fällt ein Termin auf einen Samstag, Sonntag oder gesetzlichen Feiertag, zeigt Zettel den nächsten Werktag (§ 108 Abs. 3 AO), auch bei den Zahlungsterminen; wer am ursprünglichen Tag zahlt, ist nie zu spät. Maßgeblich sind die Feiertage am Sitz des Finanzamts: Zettel nimmt das Land aus Einstellungen → Steuern („Bundesland des Finanzamts“) und kennt dann auch die Feiertage dieses Landes (Heilige Drei Könige, Frauentag, Fronleichnam, Mariä Himmelfahrt im Saarland, Weltkindertag, Reformationstag, Allerheiligen, Buß- und Bettag in Sachsen, jeweils in den Ländern und ab dem Jahr, in dem sie gesetzlich gelten; die Liste mit Fundstellen steht in `src/lib/tax/holidays.ts`). Ohne Land zählen nur die bundesweiten Feiertage, der Termin kann dann einen Tag zu früh sein, nie zu spät. Nicht berücksichtigt sind Feiertage, die nur in Teilen eines Landes gelten (Mariä Himmelfahrt in Bayern, Fronleichnam in Sachsen und Thüringen), und einmalige Feiertage. Eine Steuervorauszahlung erscheint nur, wenn du für die Steuer schon eine Vorauszahlung als Vorgang (Steuerzahlung mit Quartal) erfasst hast, und zwar für das laufende oder das Vorjahr; sie gilt als bezahlt, wenn für Jahr und Quartal eine Steuerzahlung dieser Steuer vorliegt, und nennt als voraussichtlichen Betrag die zuletzt erfasste Vorauszahlung. Wurde die Vorauszahlung vom Finanzamt auf 0 € gesetzt, lässt sich der Hinweis nicht ausblenden; er endet, sobald keine Vorauszahlung dieser Steuer mehr für das laufende oder das Vorjahr erfasst ist.

Die **Umsatzsteuererklärung** (Auswertung → USt-Erklärung) ist eine Ausfüllhilfe zum Abtippen in Mein ELSTER: Zeilen und Kennzahlen des Vordrucks USt 2 A 2025 und 2026 (aus der Vordruckzeile der ERiC-Jahresdokumentation), gerechnet aus den Belegen des ganzen Jahres mit denselben Regeln wie die Voranmeldung. Die Bemessungsgrundlagen sind einmal fürs Jahr auf volle Euro abgeschnitten, die Steuer darauf ist der Steuersatz der vollen Euro; § 13b-Steuer und Vorsteuer behalten die Cent der Belege. Entnahmen von Anlagegütern (§ 3 Abs. 1b UStG, Kz 178) und die private Kfz-Nutzung (§ 3 Abs. 9a UStG, Kz 179) stehen getrennt von den übrigen Umsätzen zu 19 %. Das Vorauszahlungssoll ist die Summe der Voranmeldungen des Jahres, wie Zettel sie rechnet (mit Sondervorauszahlung); maßgeblich ist das Soll auf dem Kontoauszug des Finanzamts. Wer im ganzen Jahr Kleinunternehmer war, gibt keine ab (§ 19 Abs. 1 Satz 2 UStG), außer mit Steuer auf § 13b-Bezüge oder innergemeinschaftliche Erwerbe (§ 18 Abs. 4a UStG). Nicht enthalten: Umsätze aus der Zeit als Kleinunternehmer in einem Wechseljahr (Kz 236, der Bericht weist darauf hin), steuerfreie Umsätze nach § 4 Nr. 8 ff. UStG, Erwerbe und Bezüge zu 7 %, Einfuhrumsatzsteuer, Dreiecksgeschäfte, die Berichtigung nach § 15a UStG und die Anlage UN.

## Anlage EÜR

Auswertung → „Anlage EÜR" fasst Betriebseinnahmen und Betriebsausgaben eines Jahres zusammen, sortiert nach den Zeilen des amtlichen Vordrucks. Wie bei der UStVA gilt: Zettel **bereitet vor**, du **tippst die Werte in ELSTER ab** oder gibst sie dem Steuerberater; ein Upload ist **noch nicht implementiert** (geplant, siehe [`docs/roadmap-1.0.md`](./docs/roadmap-1.0.md)).

- **Zahlungsdatum (Zufluss/Abfluss):** Maßgeblich ist, wann Geld fließt, nicht das Rechnungsdatum. Eine Rechnung oder Ausgabe zählt anteilig in den Jahren, in denen Zahlungen darauf erfasst sind. Stornorechnungen mindern die Einnahmen erst, wenn die Erstattung als Zahlung auf der Stornorechnung erfasst ist.
- **Vorgänge** (Finanzen → Vorgänge) zählen mit ihrem Zahlungsdatum: sonstige Einnahmen wie Rechnungen (Kz 112/140, ohne USt 103, als Kleinunternehmer 111), sonstige Ausgaben in der Zeile ihrer Kategorie mit Vorsteuer in Kz 185, an das Finanzamt gezahlte Umsatzsteuer in Kz 186 und Erstattungen in Kz 141. Eine USt-Zahlung oder -Erstattung für das Vorjahr, die vom 1. bis 10. Januar fließt, zählt im Vorjahr, wenn du das am Vorgang wählst (10-Tage-Regel, § 11 EStG). Laut amtlicher Anleitung gilt das, wenn sie in diesen Tagen fällig und entrichtet ist; mit Dauerfristverlängerung ist eine Vorauszahlung einen Monat später fällig (§ 46 UStDV). Bei erteiltem Lastschriftauftrag nimmt die Anleitung den Abfluss am Fälligkeitstag an, wenn die Voranmeldung bis 10. Januar abgegeben ist; dann trägst du den Fälligkeitstag als Datum ein. Einkommen- und Gewerbesteuer mindern den Gewinn nicht; die Gewerbesteuer steht laut amtlicher Anleitung in der Spalte „nicht abziehbar“ der sonstigen beschränkt abziehbaren Betriebsausgaben (Kz 168), Erstattungen mindern sie. Privatentnahmen und -einlagen stehen als Geldbeträge unter „Zusätzliche Angaben" (Kz 122/123); andere Sach- und Nutzungsentnahmen ergänzt du selbst.
- **Beschränkt abziehbare Ausgaben** (Formular 2025 Zeilen 62 bis 67, 2026 Zeilen 63 bis 68) stehen mit beiden Spalten da; zur Summe zählt nur „abziehbar“. Die Zeile der Kategorie entscheidet: Bewirtung teilt Zettel 70/30 (§ 4 Abs. 5 Satz 1 Nr. 2 EStG) bei voller Vorsteuer. Geschenke über 50 € je Empfänger und Jahr (Kz 164) und nicht abziehbare Ausgaben wie Geldbußen (Kz 168) zählen brutto, weil § 15 Abs. 1a UStG die Vorsteuer ausschließt; sie fehlt dann auch in UStVA-Kz 66. Ob ein Geschenk die Grenze überschreitet, entscheidest du mit der Kategorie; die Empfänger zeichnest du auf (Anleitung zu Zeile 62).
- **Pauschalen und Firmenwagen** (Vorgänge → Pauschalen) zählen zu ihrem Datum mit den Sätzen der amtlichen Anleitung 2025 bzw. 2026: Tagespauschale (Kz 163) und Jahrespauschale fürs Arbeitszimmer (Kz 172) je höchstens 1.260 € im Jahr, Verpflegung im Inland (Kz 171), Fahrten mit dem Privatwagen (Kz 147) und Entfernungspauschale (Kz 176). Weil du diese Kosten privat getragen hast, stehen sie auch als Einlage in Kz 123. Die private Nutzung eines Firmenwagens nach der 1-%-Regel steht in Kz 106, die Umsatzsteuer auf 80 % des Werts (Vereinfachung laut Anleitung zu Zeile 20) in Kz 140 und UStVA-Kz 81, beides zusammen als Entnahme in Kz 122; als Kleinunternehmer entfällt die Umsatzsteuer. Die Umsatzsteuer zählt in der UStVA des Zeitraums, in den das Datum des Eintrags fällt; bei Regelbesteuerung erfasst du deshalb einen Eintrag je Voranmeldungszeitraum. Die Wege zur Betriebsstätte mit dem Firmenwagen kürzen nach der 0,03-%-Regel (Kz 142), die Entfernungspauschale dafür steht in Kz 176. Für die Umsatzsteuer gilt bei Elektro- und Hybridautos der volle Listenpreis (UStAE 15.23 Abs. 5). Die Kostendeckelung rechnet Zettel, wenn genau ein Auto im Anlageverzeichnis steht oder das Auto geleast ist: Kz 106 und 142 zusammen höchstens die Kfz-Kosten der Zeilen 69 bis 71 (2026) samt AfA, ohne Schuldzinsen; die Umsatzsteuer lässt es dann stehen und warnt, denn sie ist in diesem Fall zu schätzen. Fahrtenbuch, Auslands-Verpflegungspauschalen und die 4.500-€-Grenze für andere Verkehrsmittel rechnet Zettel nicht; für Jahre ohne hinterlegte Sätze nimmt es die des nächsten bekannten Jahres und sagt das im Editor.
- **Anlagevermögen** (Finanzen → Anlagen) füllt die AfA-Zeilen (2026: 32 bis 39, ohne Herabsetzungsbeträge nach § 7g Abs. 2), Kz 102 (Verkaufserlöse ohne Umsatzsteuer und Teilwerte der Entnahmen), die AfA des Arbeitszimmer-Gebäudeteils in Kz 172 und die Anlage AVEÜR. Die AfA zählt unabhängig von der Zahlung; Positionen der Kategorie „Anlagegut“ zählen deshalb nicht als Ausgabe, ihre Vorsteuer schon. Der Monat der Anschaffung und der des Abgangs zählen mit (§ 7 Abs. 1 Satz 4 EStG, R 7.4 Abs. 8 EStR). Die Grenzen für GWG (800 €) und Sammelposten (über 250 € bis 1.000 €) gelten ohne Umsatzsteuer, auch wenn sie nicht abziehbar war (R 9b Abs. 2 EStR). Ob die Voraussetzungen der Sonderabschreibung nach § 7g (Gewinngrenze, 90 % betriebliche Nutzung) erfüllt sind, prüfst du selbst.
- **Rahmen des Formulars:** Aus den „Allgemeinen Angaben“ füllt Zettel die Einkunftsart (Kz 103, aus der Rechtsform unter Einstellungen → Steuern) und die Frage nach entnommenen oder veräußerten Grundstücken (Kz 120, aus Verkäufen und Entnahmen von Grund und Boden und Gebäuden im Anlageverzeichnis; ein Abriss zählt nicht). Name, Steuernummer, Wirtschafts-Identifikationsnummer, Art und Rechtsform des Betriebs, Betriebsinhaber (Kz 104) und ein Betriebsende (Kz 111) trägst du selbst ein. Die „Ermittlung des Gewinns“ führt bis zum steuerpflichtigen Gewinn (Kz 290, 293, 219); weil Zettel steuerfreie Einnahmen, Investitionsabzugsbeträge, Beteiligungen und Schuldzinsen nicht erfasst, ist jede dieser Zeilen der Überschuss und der Hinzurechnungsbetrag nach § 4 Abs. 4a EStG (Kz 271) bleibt leer.
- **Nicht enthalten:** Finanzanlagen, Umlaufvermögen nach § 4 Abs. 3 Satz 4 EStG, Investitionsabzugsbeträge, Schuldzinsen und Sonderfälle. Diese Posten trägst du selbst nach bzw. klärst sie mit dem Steuerberater.
- **Brutto oder netto:** Ob Ausgaben brutto (Kleinunternehmer) oder netto mit Vorsteuer verbucht werden, richtet sich nach der Besteuerung **am Rechnungsdatum der Ausgabe**. Der Status hat ein Datum (Einstellungen → Steuern → „Wechsel erfassen“), ein Wechsel ändert abgeschlossene Jahre deshalb nicht.
- **Zeilennummern:** hinterlegt für die Formulare **2025** und **2026**; für andere Jahre zeigt Zettel das nächstliegende Formular und weist darauf hin. Welche Ausgabenkategorie in welcher Zeile erscheint, legst du unter Einstellungen → Ausgabenkategorien fest; Ausgaben ohne Kategorie landen in „Übrige unbeschränkt abziehbare Betriebsausgaben".
- **Export:** nur als CSV, kein PDF.

## Jahresabschluss

Auswertungen → „Jahresabschluss“ prüft ein Jahr, bevor seine Anlage EÜR abgegeben wird: Kontoumsätze des Jahres (eingelesen und alle zugeordnet oder als „kein Betriebsvorgang“ markiert), die Salden der Kontoauszüge (lückenlos und stimmig), Entwürfe von Rechnungen und Ausgaben, Ausgaben ohne Beleg, offene Rechnungen und Ausgaben (nur als Hinweis: sie zählen im Jahr der Zahlung), Voranmeldungen ohne Abgabevermerk oder mit geänderten Werten, ebenso Zusammenfassende Meldungen, wenn es im Jahr welche gab, die Hinweise der Anlage EÜR und ihren Abgabevermerk, und den Abgabevermerk der Umsatzsteuererklärung, wenn eine fällig ist. Die Prüfliste sagt, was offen ist; sie gibt nichts ab und sperrt nichts.

Das **Jahresarchiv** ist eine ZIP-Datei mit der Anlage EÜR, den Voranmeldungen, der Umsatzsteuererklärung und den Zusammenfassenden Meldungen des Jahres als CSV, den PDFs der Rechnungen und Ausgaben, die im Jahr ausgestellt oder bezahlt wurden (eine im Januar bezahlte Dezember-Rechnung liegt also in beiden Archiven; bei einer XRechnung auch die XML-Datei neben dem PDF), und den Übermittlungsprotokollen der Abgaben für das Jahr. `Pruefsummen.sha256` nennt die SHA-256-Prüfsumme jeder Datei. Aufgenommen werden nur Dateien unterhalb des Dokumente-Ordners; was fehlt oder außerhalb liegt, steht in `Fehlende-Dateien.txt`. Das Archiv hält den Stand zum Zeitpunkt des Erstellens fest und ersetzt weder das Backup noch die Aufbewahrung der Originale; Entwürfe, Angebote, Mahnungen und frühere PDF-Fassungen sind nicht enthalten.

## Steuer-Rücklage

Die Berechnung der Steuer-Rücklage (Auswertungen → Steuer-Rücklage, Kurzfassung auf der Übersicht) nutzt den **§ 32a EStG-Tarif für VZ 2024, 2025 und 2026** (BMF-Bekanntmachung, hartcodiert). Sie ist eine **Schätzung**, kein Steuerbescheid:

- Berücksichtigt: ESt, Soli (Milderungszone), Kirchensteuer 8/9 %, GewSt mit § 35-Anrechnung, Splittingtarif bei Verheirateten
- Gewinn ist der Überschuss der Anlage EÜR bis zum Stichtag (heute, für vergangene Jahre der 31.12.), mit allem, was dort gilt: Zufluss und Abfluss, beschränkt abziehbare Ausgaben, Pauschalen, Firmenwagen und AfA. Anlagen mit monatlicher AfA zählen bis zum Monat des Stichtags; Abgänge zählen mit Erlös, Umsatzsteuer und Restbuchwert, sobald sie erfasst sind.
- Die Hochrechnung skaliert den Überschuss ohne die Umsatzsteuer darin (Kz 140, 141, 185, 186) linear aufs Jahr und rechnet diese unverändert dazu, weil sie mit der nächsten Voranmeldung abfließt.
- Die Umsatzsteuer ist die Summe der Voranmeldungen der begonnenen Monate oder Quartale (Soll- oder Ist-Versteuerung wie eingestellt), für Kleinunternehmer nur die Steuer auf § 13b-Bezüge und innergemeinschaftliche Erwerbe.
- Steuerzahlungen aus den Vorgängen zählen für das Jahr, für das sie geleistet sind: Einkommen- und Gewerbesteuer als Vorauszahlung, gezahlte Umsatzsteuer (abzüglich Erstattungen) mindert die noch offene Umsatzsteuer. Die früheren Vorauszahlungen aus den Einstellungen sind beim Update zu Vorgängen mit dem Fälligkeitstag als Datum geworden.
- **Nicht berücksichtigt:** Werbungskosten, Sonderausgaben, außergewöhnliche Belastungen, Verlustvorträge, individuelle Freibeträge, Kirchensteuer-Sonderausgaben-Abzug, Nebenberuf-Spezialfälle jenseits einfacher marginaler ESt

Verwende die Zahl als groben Anhalt für Rücklagen, nicht für die Steuererklärung.

## Aufbewahrungsfristen (§ 147 AO)

*Keine Rechtsberatung — Fristen im Einzelfall mit Steuerberater abstimmen.*

| Unterlagen | Frist |
|---|---|
| Buchungsbelege, z. B. Ausgangs- und Eingangsrechnungen | 8 Jahre¹ |
| Bücher, Aufzeichnungen (auch die Zettel-Datenbank und DATEV-Exporte), Jahresabschlüsse, Inventare, Verfahrensdokumentation | 10 Jahre |
| Empfangene und abgesandte Handels- und Geschäftsbriefe (z. B. Angebote, Mahnungen, versendete E-Mails) | 6 Jahre |

¹ § 147 Abs. 3 AO in der Fassung des Bürokratieentlastungsgesetzes IV; gilt für Unterlagen, deren Aufbewahrungsfrist am 1.1.2025 noch nicht abgelaufen war.

Frist beginnt jeweils mit dem Schluss des Kalenderjahres, in dem der Beleg entstanden ist. Sie läuft nicht ab, solange die Steuer, für die die Unterlagen von Bedeutung sind, noch festgesetzt werden kann, z. B. bei laufender Betriebsprüfung (Ablaufhemmung, § 147 Abs. 3 Satz 5 AO). **Du** musst sicherstellen, dass die Dateien aus dem Dokumente-Ordner (siehe „Speicherorte") und die Backups so lange lesbar bleiben. Faustregel: 2× jährlich verschlüsseltes Backup auf externes Medium, zusätzlich Cloud nach Wahl. Während der Frist keine Belege oder Daten löschen; die Funktion „Daten löschen" gehört nicht in den Echtbetrieb.

## Haftungsausschluss

Zettel wird unter der MIT-Lizenz **„as is"** bereitgestellt — siehe [`LICENSE`](./LICENSE). Es besteht **kein Anspruch** auf Fehlerfreiheit, GoBD-Konformität, EN-16931-Konformität oder steuerliche Korrektheit der erzeugten Dokumente und Reports. Die Verantwortung für die Richtigkeit deiner Rechnungen, deiner Buchführung und deiner Steuererklärungen liegt **vollständig bei dir**.

Bug-Reports sind willkommen und werden ernst genommen — aber das ist ein Open-Source-Indie-Projekt, kein zertifiziertes ERP.
