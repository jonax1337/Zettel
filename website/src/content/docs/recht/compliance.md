---
title: Compliance und rechtliche Hinweise
description: Was Zettel zu E-Rechnung, Umsatzsteuer und Steuerabgaben leistet, wo die Grenzen liegen und was du selbst klären musst.
sidebar:
  order: 1
---

Zettel erzeugt elektronische Rechnungen nach **EN 16931** (ZUGFeRD/Factur-X, XRechnung) und bereitet Daten für die deutsche Buchführung vor. Damit ist Zettel ein **Hilfsmittel**, keine vollständige Buchhaltungssoftware — und ersetzt erst recht keinen Steuerberater. Diese Seite beschreibt, was Zettel kann, was bewusst nicht abgedeckt ist, und wo du als Nutzer selbst tätig werden musst.

Aufbewahrung, Änderungsprotokoll und Siegel stehen auf der Seite [GoBD und Aufbewahrung](/Zettel/recht/gobd/). Was Zettel mit deinen Daten macht, steht unter [Datenschutz](/Zettel/recht/datenschutz/).

## Keine Rechts- oder Steuerberatung

Die Inhalte dieser Seite sowie der Anwendung sind eine **technische Beschreibung**, keine Rechtsberatung. Konkrete Fragen zu Aufbewahrung, GoBD-Konformität, E-Rechnungspflicht, Umsatzsteuer-Behandlung oder Bilanzierung bitte mit deinem **Steuerberater** oder einer **Rechtsanwältin** klären. Die ersten Rechnungen vor dem produktiven Versand prüfen lassen.

Rechtliche Angaben (Fristen, Stichtage) sind eine allgemeine Orientierung ohne Gewähr.

## EN 16931, ZUGFeRD und Factur-X

:::note[Begriffe kurz erklärt]
- **E-Rechnung:** eine Rechnung in einem Format, das Programme lesen können, nicht nur ein Bild einer Rechnung.
- **EN 16931:** die europäische Norm für den Inhalt einer E-Rechnung. Nummern wie BT-29 oder BG-14 sind Feldnummern dieser Norm.
- **ZUGFeRD und Factur-X:** eine PDF-Datei (PDF/A-3), in der die Rechnungsdaten als XML eingebettet sind.
- **XRechnung:** eine reine XML-Datei ohne PDF.
- **Validator:** ein Prüfprogramm, das eine E-Rechnung gegen die Norm prüft. Zettel bringt den KoSIT-Validator mit.
:::

Zettel erzeugt PDF/A-3 mit eingebettetem CII-XML. Geprüft wird mit dem mitgelieferten [KoSIT-Validator](https://github.com/itplr-kosit/validator) (Release-Build); dessen Konfiguration deckt **EN 16931** (Standardprofil) und **XRechnung** ab. **BASIC** und **EXTENDED** setzen nur eine andere Profil-URN auf denselben Inhalt und werden weder vom Validator noch gegen das XSD geprüft — im Zweifel EN 16931 verwenden.

**Was Zettel nach bestem Wissen umsetzt:**

- BR-CO-26-konformer `BT-29`-Fallback für Kleinunternehmer ohne USt-IdNr.
- Reverse-Charge intra-EU (`CategoryCode K`) und Drittland (`CategoryCode G`) inkl. Pflicht-Hinweistexte
- Storno als first-class Credit Note (CII `InvoiceReferencedDocument` in `ApplicableHeaderTradeSettlement`)
- Leistungszeiträume auf Header- (BG-14, BT-73/74) und Positions-Ebene (BG-26, BT-134/135)
- Lange Positions-Beschreibungen (BT-154)
- Käuferreferenz / Leitweg-ID (BT-10), wenn sie an der Rechnung gesetzt ist

**Positionsbeträge:** Menge × Einzelpreis wird exakt in Cent berechnet; halbe Cent werden zum höheren Wert gerundet. Jede Position wird einzeln gerundet, die USt ebenfalls je Position. Mengen werden mit höchstens vier Nachkommastellen gespeichert.

Ausgestellte Rechnungen, wieder geöffnete Rechnungsentwürfe mit Nummer, Stornorechnungen dazu und Angebote, zu denen bereits ein PDF erzeugt wurde, behalten ihre gespeicherten Beträge, bis Menge oder Preis einer Position geändert werden — auch wenn sie aus der Zeit vor dieser Rundungsregel stammen.

**Aber:** Validierungs-Profile entwickeln sich weiter. Wir testen gegen den aktuellen KoSIT-Validator zum Zeitpunkt jedes Releases. Wenn dein Empfänger eine spezielle Validierungs-Regel (z.B. ein bestimmtes B2B-Portal) anwendet, kann es Edge-Cases geben. Bug-Reports mit konkretem Validator-Output sind willkommen — siehe Issue-Template „ZUGFeRD validation“.

### XRechnung

Rechnungen lassen sich zusätzlich als **XRechnung 3.0 (CII)** exportieren — als eigenständige `.xml` neben dem PDF (**Rechnungsdetail → Menü** → „XRechnung exportieren“, Kommandozeile: `invoice:xrechnung`, siehe [Kommandozeile](/Zettel/daten/kommandozeile/)).

- Die **Leitweg-ID** wird am Kunden hinterlegt und beim Anlegen als Käuferreferenz (BT-10) in die Rechnung kopiert; pro Rechnung lässt sie sich überschreiben. Stornorechnungen erben die Referenz der Originalrechnung.
- Vor dem Export prüft Zettel die Pflichtangaben (im Code: `src/lib/xrechnung/preflight.ts`): Leitweg-ID, Firmenname und Anschrift des Verkäufers, Ansprechpartner, Telefonnummer und E-Mail-Adresse des Verkäufers, USt-IdNr. oder Steuernummer, IBAN, Anschrift und E-Mail-Adresse des Kunden. Fehlt etwas, zeigt Zettel die Liste statt einer ungültigen Datei.
- Die erzeugte Datei besteht den gebündelten KoSIT-Validator mit dem Szenario „EN16931 XRechnung (CII)“. Getestet ist das gegen diesen Validator, **nicht gegen jedes Behörden- oder Einkaufsportal**. Entwürfe lassen sich nicht exportieren; Rechnung erst ausstellen.

### E-Rechnungspflicht (B2B, Deutschland)

*Keine Rechtsberatung — Stichtage und Ausnahmen im Einzelfall mit dem Steuerberater abstimmen.*

- **Empfangen:** Unternehmen müssen E-Rechnungen im B2B-Bereich seit dem **1.1.2025** empfangen können.
- **Ausstellen:** Die Pflicht gilt schrittweise: ab dem **1.1.2027** für Unternehmen mit mehr als 800.000 € Vorjahresumsatz, ab dem **1.1.2028** für alle. Sie betrifft inländische B2B-Umsätze; Kleinbetragsrechnungen bis 250 € und Fahrausweise sind ausgenommen, ebenso **Kleinunternehmer** (§ 19 UStG, § 34a UStDV).

**Was Zettel dazu bietet:**

- **Ausgang:** ZUGFeRD/Factur-X (PDF/A-3 mit eingebettetem XML) im Profil EN 16931 sowie XRechnung (XML); beide prüft der gebündelte Validator. BASIC und EXTENDED bietet Zettel zusätzlich an, prüft sie aber nicht (siehe oben); ob sie bei deinem Empfänger als E-Rechnung gelten, klärst du mit dem Steuerberater. MINIMUM und BASIC WL bietet Zettel nicht an.
- **Eingang:** Zettel liest eingehende ZUGFeRD-/Factur-X-PDFs und reine XML-E-Rechnungen (XRechnung und andere CII-Rechnungen, UBL) als Ausgabe ein (Ausgaben: Beleg auf die Drop-Zone „Beleg hierher ziehen.“ ziehen oder über den Eingangsordner; dorthin legt auch der Zettel Server Belege, die mit der Handy-App fotografiert wurden). Ob eine XML-Datei der Norm entspricht, prüft **Auswertungen → E-Rechnung prüfen**.

  PDFs ohne XML liest Zettel über eine Text-Heuristik, Fotos und Scans über die Texterkennung des Betriebssystems (Windows, macOS); beides ist nur ein Vorschlag, den du prüfst.
- **Ablage:** Zettel kopiert das importierte Original (PDF mit eingebettetem XML, reine XML-Datei oder Bild) nach `Eingangsrechnungen/<Lieferant>/`; maßgeblich ist das Original, nicht die erfassten Felder. Bei einer reinen XML-E-Rechnung ist die XML-Datei das Original, nicht eine Darstellung davon. Wie lange und in welcher Form du empfangene E-Rechnungen aufbewahren musst, klärst du mit dem Steuerberater.

## Speicherorte

Zettel legt Belege (`Rechnungen/`, `Angebote/`, `Mahnungen/`, `Eingangsrechnungen/<Lieferant>/`, `Vorgaenge/<Jahr>/`), den Eingangsordner (`Eingang/`) und Backups (`Backups/`) unter einem Dokumente-Root ab:

- Standard: `<Dokumente>/Zettel`
- Sandbox: `<Dokumente>/Zettel-Sandbox`
- Eigener Mandant: `<Dokumente>/Zettel/Mandanten/<Mandanten-ID>`

`<Dokumente>` ist der Ordner „Dokumente“ des Betriebssystems (unter Windows der bekannte Ordner „Dokumente“, er folgt also einer Umleitung nach OneDrive). Die Datenbank liegt davon getrennt im App-Daten-Ordner (siehe [Datenschutz](/Zettel/recht/datenschutz/#daten-die-zettel-verarbeitet)).

Alle Ordner und Pfade je Betriebssystem stehen unter [Speicherorte](/Zettel/daten/speicherorte/). Was die Betriebsart „Verbunden“ und die PDF-Vorschau für die GoBD bedeuten, steht auf der Seite [GoBD und Aufbewahrung](/Zettel/recht/gobd/#wo-deine-belege-liegen).

## Mail-Übergabe

„Per E-Mail senden“ bei Rechnungen, Angeboten und Mahnungen übergibt PDF und Empfänger an dein **lokales Mail-Programm** (Windows: Simple MAPI, macOS: Mail.app, Linux: `xdg-email`; schlägt das fehl, öffnet Zettel einen `mailto:`-Link ohne Anhang und zeigt den PDF-Ordner). Es gibt **keinen SMTP-Versand** durch Zettel und **keine Kopie der versendeten E-Mail** in Zettel.

Das hat eine Konsequenz für die Aufbewahrung: Die versendete E-Mail selbst (Geschäftsbrief, Fristen siehe [Aufbewahrungsfristen](/Zettel/recht/gobd/#aufbewahrungsfristen)) archivierst **du** in deinem Mail-Programm bzw. Mail-Archiv. Zettel kann nicht sicher wissen, ob die Nachricht im Mail-Programm tatsächlich abgeschickt wurde.

## Rechnungs-Pflichtangaben nach § 14 UStG

Zettel führt die Pflichtangaben nach § 14 Abs. 4 UStG. Du bist verantwortlich dafür, dass die Felder unter **Einstellungen → Unternehmen** (Name, Anschrift) und **Einstellungen → Steuern** (Steuernummer, USt-IdNr.) korrekt befüllt sind:

- Vollständiger Name und Anschrift (Aussteller + Empfänger)
- Steuernummer **oder** USt-IdNr. (für Kleinunternehmer reicht die Steuernummer)
- Ausstellungsdatum
- Fortlaufende Rechnungsnummer (Zettel handhabt das)
- Menge / Art der Leistung
- Leistungszeitpunkt / -zeitraum
- Entgelt + Steuersatz / Steuerbetrag — oder bei § 19 UStG der entsprechende Hinweistext

**Hinweistexte werden automatisch eingefügt:**

- § 19 UStG: „Gemäß § 19 UStG enthält die Rechnung keinen Umsatzsteuerausweis.“ Das ist der Standardtext; du kannst ihn unter **Einstellungen → Steuern** im Feld „Hinweistext nach § 19 UStG“ ändern, solange du Kleinunternehmer bist.
- Reverse-Charge intra-EU: „Steuerschuldnerschaft des Leistungsempfängers / Reverse charge“
- Reverse-Charge Drittland: Hinweis auf Export außerhalb der EU

## Kleinunternehmer nach § 19 UStG

Zettel unterstützt den Kleinunternehmer-Modus als First-Class-Feature. Der Status gilt ab einem Datum: Ein Wechsel (**Einstellungen → Steuern**, „Wechsel erfassen“) gilt vom gewählten Tag an, und Anlage EÜR, UStVA (Vorsteuer in KZ 66) und Steuer-Rücklage werten jede Ausgabe nach dem Status an ihrem Rechnungsdatum aus. Rechnungen tragen den Status, mit dem sie angelegt wurden, auch Entwürfe beim späteren Ausstellen.

Die Historie steht in der Tabelle `kleinunternehmer_periods` und im Änderungsprotokoll. Die Umsatzgrenzen (seit 2025: **25.000 € Vorjahr / 100.000 € lfd. Jahr**, § 19 Abs. 1 UStG) zeigt die Übersicht, solange du Kleinunternehmer:in bist.

Gerechnet wird der Gesamtumsatz nach § 19 Abs. 2 UStG aus den **Zahlungseingängen** auf Rechnungen in Zettel (netto, Erstattungen auf Stornorechnungen mindern ihn) und den sonstigen Einnahmen unter Vorgänge, von denen Zettel nicht weiß, welche nicht steuerbar sind; sonstige Leistungen mit Leistungsort im Ausland zählen nicht, Ausfuhren und innergemeinschaftliche Lieferungen schon.

Umsätze außerhalb von Zettel, steuerfreie Umsätze nach § 4 Nr. 8 ff. UStG und Verkäufe von Anlagevermögen unterscheidet Zettel nicht. Die Aufgabenliste warnt ab 80 % der 100.000 €, meldet das Überschreiten (schon der vereinnahmte Umsatz, mit dem die Grenze überschritten wird, ist nicht mehr steuerfrei) und kündigt die Regelbesteuerung für das Folgejahr an, sobald der Umsatz 25.000 € übersteigt.

Im Jahr der Neugründung gilt die Grenze von 25.000 € schon für das laufende Jahr (BMF-Schreiben vom 18.3.2025, Abschnitte 19.1 und 19.7 UStAE); ein Gründungsdatum kennt Zettel nicht, deshalb steht das nur als Hinweis da. Den Wechsel erfasst du mit Datum unter **Einstellungen → Steuern**; danach musst du u.a. Umsatzsteuer-Voranmeldungen abgeben.

## Umsatzsteuer-Voranmeldung (UStVA)

:::note[Begriffe kurz erklärt]
- **Kennzahl (Kz):** ein nummeriertes Feld der amtlichen Formulare.
- **ERiC:** die Schnittstelle der Steuerverwaltung, über die Zettel Abgaben an ELSTER sendet.
- **Transferticket:** die Kennung, mit der ELSTER eine Übermittlung bestätigt.
- **Abgabevermerk:** der Eintrag in Zettel, dass und wie du eine Meldung abgegeben hast.
:::

Zettel **bereitet vor** und **sendet auf Wunsch selbst**. Der UStVA-Report (**Auswertungen → UStVA**) zeigt die Kennzahlen 81/86/41/21/43/45/48/46/47/84/85/89/93/61/66/67 je Monat oder Quartal, wie unter **Einstellungen → Steuern** als Voranmeldungszeitraum gewählt. Sonstige Einnahmen zu 19 % oder 7 % zählen in 81/86, die Vorsteuer sonstiger Ausgaben in 66, jeweils zum Zahlungsdatum und nicht aus der Zeit als Kleinunternehmer.

Mit „An ELSTER senden“ übermittelt Zettel die Voranmeldung über ERiC, die Schnittstelle der Steuerverwaltung, mit deiner ELSTER-Zertifikatsdatei und PIN; „Prüfen“ lässt ERiC die Anmeldung vorher lokal gegen die Regeln der Steuerverwaltung prüfen. Vor dem ersten Versand zeigt Zettel die Datenschutzhinweise der Steuerverwaltung und lässt dich die Kenntnisnahme bestätigen.

Nach dem Versand legt Zettel den Abgabevermerk (Weg „aus Zettel an ELSTER gesendet“) mit Transferticket an und speichert das Übermittlungsprotokoll unter `Steuer/UStVA/<Jahr>/`. Eine Berichtigung sendest du ebenso. Die Wirtschafts-Identifikationsnummer aus **Einstellungen → Steuern** geht ab 2025 mit (ohne Unterscheidungsmerkmal); fehlt sie, weist ERiC darauf hin, die Anmeldung geht trotzdem.

Anders kannst du die Werte in Mein ELSTER eintragen oder dort als XML-Datei hochladen (**Umsatzsteuer-Voranmeldung → Datenübernahme → XML-Import**); die Datei enthält nur den Nutzdatenteil im Zeichensatz ISO-8859-15, wie die ELSTER-Hilfe „Hochladen von Formulardaten“ es verlangt, und die Steuernummer im ELSTER-Format, die Zettel aus Bescheid-Nummer und Bundesland umrechnet.

Mein ELSTER füllt damit das Formular; prüfen und absenden musst du dort selbst. Danach vermerkst du die Abgabe in Zettel (siehe [Abgabevermerke](/Zettel/recht/gobd/#abgabevermerke)). Die Verantwortung für die abgegebenen Werte bleibt in beiden Fällen bei dir.

### Für die Steuerberatung: Kennzahlen im Detail

Die folgenden Absätze nennen die Kennzahlen der Voranmeldung im Einzelnen, vor allem für dich und deine Steuerberatung.

Für § 13b-Bezüge rechnet Zettel die Steuer (47/85) je Position zu dem Satz, den du an der Position wählst (19 % oder 7 %, vorgewählt 19 %); die Bemessungsgrundlage (46/84) enthält beide Sätze netto.

Dieselbe Steuer ist Vorsteuer (67), außer bei Eingangsrechnungen aus der Zeit als Kleinunternehmer: Als Kleinunternehmer schuldest du die Steuer auf § 13b-Bezüge trotzdem (§ 13b Abs. 5 UStG), kannst sie nicht abziehen und gibst für den Zeitraum eine Voranmeldung ab (§ 18 Abs. 4a UStG); der Report nennt dann diese Zahllast.

Gibst du als Kleinunternehmer wegen Steuer auf Bezüge ab oder wechselt der Status im Zeitraum, stehen deine nach § 19 Abs. 1 UStG steuerfreien Umsätze in Kennzahl 48: die Rechnungen als Kleinunternehmer an Kunden im Inland nach Rechnungsdatum und sonstige Einnahmen aus dieser Zeit nach Zahlungsdatum, in vollen Euro.

Die Anleitung verlangt sie im Zeitraum der Leistung; Zettel nimmt dafür wie bei der Soll-Versteuerung das Rechnungsdatum.

Ware, die ein EU-Lieferant ohne Umsatzsteuer an deine USt-IdNr. liefert, ist ein innergemeinschaftlicher Erwerb (§ 1a UStG): Er steht je Satz der Position in Kennzahl 89 (19 %) oder 93 (7 %), die Steuer darauf rechnet ELSTER mit dem Satz der vollen Euro, Zettel setzt dieselbe Steuer als Vorsteuer in Kennzahl 61 an.

Ein Kleinunternehmer erwirbt unter der Erwerbsschwelle von 12.500 € nur dann steuerpflichtig, wenn er seine USt-IdNr. verwendet (§ 1a Abs. 3 und 4 UStG; Abschnitte 19.1 Abs. 1 Satz 2 und 1a.1 Abs. 2 UStAE); dann schuldet er die Steuer wie bei § 13b, ohne Abzug.

Erwerbe zu anderen Sätzen (0 %, Kennzahl 90, sowie 95/98), § 13b-Umsätze nach dem Grunderwerbsteuergesetz (Kennzahl 73/74) und Einfuhren aus dem Drittland (Einfuhrumsatzsteuer, Kennzahl 62) bildet Zettel nicht ab. Welche Art ein Bezug ist, wählst du an der Ausgabe unter „Umsatzsteuer“.

### Zusammenfassende Meldung (ZM)

Die **Zusammenfassende Meldung** (**Auswertungen → Zusammenfassende Meldung**, § 18a UStG) sendet Zettel auf Wunsch über ERiC an ELSTER, das sie an das Bundeszentralamt für Steuern weiterleitet, wie die Voranmeldung (Prüfen, Zertifikatsdatei und PIN, Abgabevermerk mit Transferticket, Protokoll unter `Steuer/ZM/<Jahr>/`); eigene USt-IdNr. und Anschrift kommen aus den Einstellungen, eine Berichtigung geht als berichtigte Meldung mit den geänderten Zeilen.

Sonst ist sie eine Ausfüllhilfe für das Formular in Mein ELSTER oder im BZSt-Online-Portal: je USt-IdNr. eines Kunden in einem anderen EU-Staat die Summe der innergemeinschaftlichen Lieferungen (L) und der sonstigen Leistungen nach § 3a Abs. 2 UStG (S) aus den Rechnungen mit Reverse-Charge „Innergemeinschaftlich“.

Die USt-IdNr. kommt aus dem Kundensnapshot der Rechnung; fehlt sie, ist sie keine eines anderen Mitgliedstaats oder ist sie nordirisch (XI) bei einer Dienstleistung, nennt der Bericht die Rechnung und lässt sie weg.

Meldezeitraum ist das Quartal; übersteigen die Lieferungen in einem Quartal 50.000 €, meldet Zettel ab dem Monat des Überschreitens monatlich (die Monate davor zusammen mit diesem) und ebenso in den vier folgenden Quartalen, sonstige Leistungen dann in der Meldung mit dem letzten Monat des Quartals (§ 18a Abs. 1 und 2 UStG).

Jede Rechnung zählt nach ihrem Datum wie in Kennzahl 41 und 21 der UStVA, Stornorechnungen mindern im eigenen Zeitraum. Jede Zeile ist auf volle Euro abgeschnitten (nicht gerundet; das ist eine Annahme); Kennzahl 41 und 21 schneiden nur ihre Summe ab und liegen deshalb bis zu einem Euro je Zeile höher.

Nach § 18a Abs. 8 UStG gehören sonstige Leistungen in den Zeitraum ihrer Ausführung und Lieferungen spätestens in den des Folgemonats: Rechnungen, bei denen das vom Rechnungsdatum abweicht, nennt der Bericht in beiden Zeiträumen zur Prüfung. Fällig ist die ZM am 25. nach dem Zeitraum (keine Dauerfristverlängerung), Kleinunternehmer geben keine ab (§ 18a Abs. 4 UStG).

Ändern sich die Zeilen nach der Abgabe, zeigt der Bericht die berichtigte Meldung: nur geänderte Zeilen mit voller Summe, weggefallene mit 0; berichtigt werden muss innerhalb eines Monats (§ 18a Abs. 10 UStG). Nicht enthalten: Dreiecksgeschäfte, Verbringen und Konsignationslager (§ 6b UStG), die jährliche ZM (§ 18a Abs. 9 UStG) und eine Importdatei.

### Fristen der Aufgabenliste

Die **Fristen der Aufgabenliste** (Übersicht) rechnet Zettel aus dem Gesetz, ohne Gewähr:

- **Voranmeldung:** zum 10. nach dem Zeitraum, mit Dauerfristverlängerung einen Monat später (§ 18 Abs. 1 UStG, § 46 UStDV).
- **Sondervorauszahlung:** zum 10. Februar (§ 48 UStDV).
- **ZM:** zum 25. (§ 18a UStG).
- **Vorauszahlungen auf die Einkommensteuer:** zum 10. März, 10. Juni, 10. September und 10. Dezember (§ 37 Abs. 1 EStG).
- **Vorauszahlungen auf die Gewerbesteuer:** zum 15. Februar, 15. Mai, 15. August und 15. November (§ 19 Abs. 1 GewStG).
- **Anlage EÜR und Umsatzsteuererklärung eines Jahres:** sieben Monate nach dessen Ende, also zum 31. Juli (§ 149 Abs. 2 Satz 1 AO; für Steuerpflichtige ohne Steuerberatung und ab Veranlagungszeitraum 2024, davor galten verlängerte Fristen nach Art. 97 § 36 EGAO; mit Steuerberatung gilt eine längere Frist nach § 149 Abs. 3 AO).

Fällt ein Termin auf einen Samstag, Sonntag oder gesetzlichen Feiertag, zeigt Zettel den nächsten Werktag (§ 108 Abs. 3 AO), auch bei den Zahlungsterminen; wer am ursprünglichen Tag zahlt, ist nie zu spät.

Maßgeblich sind die Feiertage am Sitz des Finanzamts: Zettel nimmt das Land aus **Einstellungen → Steuern** („Bundesland des Finanzamts“) und kennt dann auch die Feiertage dieses Landes (Heilige Drei Könige, Frauentag, Fronleichnam, Mariä Himmelfahrt im Saarland, Weltkindertag, Reformationstag, Allerheiligen, Buß- und Bettag in Sachsen, jeweils in den Ländern und ab dem Jahr, in dem sie gesetzlich gelten; die Liste mit Fundstellen steht im Quelltext von Zettel, [`src/lib/tax/holidays.ts`](https://github.com/jonax1337/zettel/blob/main/src/lib/tax/holidays.ts)).

Ohne Land zählen nur die bundesweiten Feiertage, der Termin kann dann einen Tag zu früh sein, nie zu spät. Nicht berücksichtigt sind Feiertage, die nur in Teilen eines Landes gelten (Mariä Himmelfahrt in Bayern, Fronleichnam in Sachsen und Thüringen), und einmalige Feiertage.

Eine Steuervorauszahlung erscheint nur, wenn du für die Steuer schon eine Vorauszahlung als Vorgang (Steuerzahlung mit Quartal) erfasst hast, und zwar für das laufende oder das Vorjahr; sie gilt als bezahlt, wenn für Jahr und Quartal eine Steuerzahlung dieser Steuer vorliegt, und nennt als voraussichtlichen Betrag die zuletzt erfasste Vorauszahlung.

Nach der zuletzt erfassten Vorauszahlung einer Steuer zeigt Zettel höchstens zwei weitere Quartale ohne Zahlung an; danach nimmt es an, dass die Vorauszahlungen beendet oder geändert wurden (etwa vom Finanzamt auf 0 € gesetzt), und der Hinweis erlischt, ebenso wenn keine Vorauszahlung dieser Steuer mehr für das laufende oder das Vorjahr erfasst ist. Lücken zwischen erfassten Quartalen bleiben sichtbar.

Anlage EÜR und Umsatzsteuererklärung erscheinen ab dem 1. Januar des Folgejahres; ob eine Steuerberatung sie abgibt, weiß Zettel nicht (dann gilt ein späterer Termin nach § 149 Abs. 3 AO), deshalb steht nach dem 31. Juli nur „noch nicht als abgegeben vermerkt“, nie „überfällig“.

### Umsatzsteuererklärung

Die **Umsatzsteuererklärung** (**Auswertungen → Umsatzsteuererklärung**) sendet Zettel auf Wunsch über ERiC an ELSTER, wie die Voranmeldung (Prüfen, Zertifikatsdatei und PIN, Abgabevermerk mit Transferticket, Protokoll unter `Steuer/USt/<Jahr>/`; jede weitere Sendung ist eine berichtigte Erklärung).

Kopf und Unternehmen (Inhaber:in, Firma, Anschrift mit getrennter Hausnummer, Kontakt, W-IdNr., Art des Betriebs) kommen aus den Einstellungen; Besteuerungsart und Zeitpunkt eines Wechsels aus dem Bericht.

Sonst ist sie eine Ausfüllhilfe zum Abtippen in Mein ELSTER: Zeilen und Kennzahlen des Vordrucks USt 2 A 2025 und 2026 (aus der Vordruckzeile der ERiC-Jahresdokumentation), gerechnet aus den Belegen des ganzen Jahres mit denselben Regeln wie die Voranmeldung (innergemeinschaftliche Erwerbe stehen in Kz 781 zu 19 % und Kz 793 zu 7 %).

Die Bemessungsgrundlagen sind einmal fürs Jahr auf volle Euro abgeschnitten, die Steuer darauf ist der Steuersatz der vollen Euro; § 13b-Steuer und Vorsteuer behalten die Cent der Belege. Entnahmen von Anlagegütern (§ 3 Abs. 1b UStG, Kz 178) und die private Kfz-Nutzung (§ 3 Abs. 9a UStG, Kz 179) stehen getrennt von den übrigen Umsätzen zu 19 %.

Das Vorauszahlungssoll ist die Summe der Voranmeldungen des Jahres, wie Zettel sie rechnet (mit Sondervorauszahlung); maßgeblich ist das Soll auf dem Kontoauszug des Finanzamts. Wer im ganzen Jahr Kleinunternehmer war, gibt keine ab (§ 19 Abs. 1 Satz 2 UStG), außer mit Steuer auf § 13b-Bezüge oder innergemeinschaftliche Erwerbe (§ 18 Abs. 4a UStG).

Die steuerfreien Umsätze als Kleinunternehmer (Kz 236) stehen im Wechseljahr und in einem Jahr ganz unter § 19 UStG, für das eine Erklärung wegen § 13b-Bezügen oder Erwerben fällig ist, gerechnet wie Kennzahl 48 der Voranmeldung; für Jahre vor 2025 nennt der Bericht sie nur als Hinweis.

Nicht enthalten: steuerfreie Umsätze nach § 4 Nr. 8 ff. UStG, Erwerbe zu anderen Sätzen als 19 % und 7 %, § 13b-Umsätze nach dem Grunderwerbsteuergesetz, Einfuhrumsatzsteuer, Dreiecksgeschäfte, die Berichtigung nach § 15a UStG und die Anlage UN.

## Anlage EÜR

**Auswertungen → Anlage EÜR** fasst Betriebseinnahmen und Betriebsausgaben eines Jahres zusammen, sortiert nach den Zeilen des amtlichen Vordrucks. Die folgenden Abschnitte nennen die Kennzahlen (Kz) und Zeilen des Vordrucks im Detail, vor allem für dich und deine Steuerberatung.

Für 2025 **sendet** Zettel sie auf Wunsch samt Anlage AVEÜR über ERiC an ELSTER, wie die Voranmeldung (Prüfen, Abgabevermerk mit Transferticket, Protokoll unter `Steuer/EUER/<Jahr>/`); Anschrift, W-IdNr. mit Unterscheidungsmerkmal, Art des Betriebs und Rechtsformschlüssel kommen dann aus **Einstellungen → Steuern**, Entnahmen und Einlagen (Kz 122, 123) gehen immer mit, ohne erfasste Beträge mit 0 € (§ 4 Abs. 4a Satz 6 EStG); der Bericht weist dann vor dem Senden darauf hin.

Für andere Jahre **bereitet** Zettel **vor**, du **tippst die Werte in ELSTER ab** oder gibst sie dem Steuerberater.

### Zahlungsdatum (Zufluss/Abfluss)

Maßgeblich ist, wann Geld fließt, nicht das Rechnungsdatum. Eine Rechnung oder Ausgabe zählt anteilig in den Jahren, in denen Zahlungen darauf erfasst sind. Stornorechnungen mindern die Einnahmen erst, wenn die Erstattung als Zahlung auf der Stornorechnung erfasst ist.

### Vorgänge

**Vorgänge** (**Finanzen → Vorgänge**) zählen mit ihrem Zahlungsdatum: sonstige Einnahmen wie Rechnungen (Kz 112/140, ohne USt 103, als Kleinunternehmer 111), sonstige Ausgaben in der Zeile ihrer Kategorie mit Vorsteuer in Kz 185, an das Finanzamt gezahlte Umsatzsteuer in Kz 186 und Erstattungen in Kz 141.

Eine USt-Zahlung oder -Erstattung für das Vorjahr, die vom 1. bis 10. Januar fließt, zählt im Vorjahr, wenn du das am Vorgang wählst (10-Tage-Regel, § 11 EStG). Laut amtlicher Anleitung gilt das, wenn sie in diesen Tagen fällig und entrichtet ist; mit Dauerfristverlängerung ist eine Vorauszahlung einen Monat später fällig (§ 46 UStDV).

Bei erteiltem Lastschriftauftrag nimmt die Anleitung den Abfluss am Fälligkeitstag an, wenn die Voranmeldung bis 10. Januar abgegeben ist; dann trägst du den Fälligkeitstag als Datum ein. Einkommen- und Gewerbesteuer mindern den Gewinn nicht; die Gewerbesteuer steht laut amtlicher Anleitung in der Spalte „nicht abziehbar“ der sonstigen beschränkt abziehbaren Betriebsausgaben (Kz 168), Erstattungen mindern sie.

Privatentnahmen und -einlagen stehen als Geldbeträge unter „Zusätzliche Angaben“ (Kz 122/123); die private Nutzung von Firmenwagen und Anlagegütern kommt aus den Pauschalen dazu, andere Sach- und Nutzungsentnahmen ergänzt du selbst.

### Beschränkt abziehbare Ausgaben

**Beschränkt abziehbare Ausgaben** (Formular 2025 Zeilen 62 bis 67, 2026 Zeilen 63 bis 68) stehen mit beiden Spalten da; zur Summe zählt nur „abziehbar“. Die Zeile der Kategorie entscheidet: Bewirtung teilt Zettel 70/30 (§ 4 Abs. 5 Satz 1 Nr. 2 EStG) bei voller Vorsteuer.

Geschenke über 50 € je Empfänger und Jahr (Kz 164) und nicht abziehbare Ausgaben wie Geldbußen (Kz 168) zählen brutto, weil § 15 Abs. 1a UStG die Vorsteuer ausschließt; sie fehlt dann auch in UStVA-Kz 66. Ob ein Geschenk die Grenze überschreitet, entscheidest du mit der Kategorie; die Empfänger zeichnest du auf (Anleitung zu Zeile 62).

### Pauschalen und Firmenwagen

**Pauschalen und Firmenwagen** (**Finanzen → Vorgänge → Pauschalen**) zählen zu ihrem Datum mit den Sätzen der amtlichen Anleitung 2025 bzw. 2026: Tagespauschale (Kz 163) und Jahrespauschale fürs Arbeitszimmer (Kz 172) je höchstens 1.260 € im Jahr, Verpflegung im Inland (Kz 171), Fahrten mit dem Privatwagen (Kz 147) und Entfernungspauschale (Kz 176). Weil du diese Kosten privat getragen hast, stehen sie auch als Einlage in Kz 123.

Die private Nutzung eines Firmenwagens nach der 1-%-Regel steht in Kz 106, die Umsatzsteuer auf 80 % des Werts (Vereinfachung laut Anleitung zu Zeile 20) in Kz 140 und UStVA-Kz 81, beides zusammen als Entnahme in Kz 122; als Kleinunternehmer entfällt die Umsatzsteuer.

Die Umsatzsteuer zählt in der UStVA des Zeitraums, in den das Datum des Eintrags fällt; bei Regelbesteuerung erfasst du deshalb einen Eintrag je Voranmeldungszeitraum. Die private Nutzung eines anderen beweglichen Anlageguts (Büroausstattung, sonstige; nicht Firmenwagen, Gebäude oder Rechte) erfasst du je Jahr als Pauschale „Anlagegut: private Nutzung“ mit dem privaten Anteil in Prozent.

Den Wert in Kz 108 bewertet Zettel mit den Selbstkosten, und zwar dem privaten Anteil an der AfA des Jahres ohne Sonderabschreibung; laufende Kosten des Geräts buchst du nur mit dem betrieblichen Anteil. Umsatzsteuer fällt nur an, wenn du beim Kauf die Vorsteuer abgezogen hast (§ 3 Abs. 9a Nr. 1 UStG; Vorgabe: keine Einlage und keine Umsatzsteuer in den Anschaffungskosten).

Bemessungsgrundlage ist dann der private Anteil an den Netto-Anschaffungskosten (§ 10 Abs. 4 Satz 1 Nr. 2 UStG): ab 500 € gleichmäßig auf die fünf Jahre des § 15a UStG verteilt, Monate ab dem Monat der Anschaffung bis zum Abgang, darunter ganz im Jahr der Anschaffung (Arbeitsannahme zur Monatszählung).

Sie steht in Kz 140, in UStVA-Kz 81 des Zeitraums, in den das Datum fällt, und in Kz 179 der Erklärung; Wert und Steuer zusammen sind Entnahme in Kz 122. Je Anlagegut und Jahr gibt es einen Eintrag. Ist das Gut abgeschrieben, bleibt Kz 108 leer, die Umsatzsteuer bis zum Ende der fünf Jahre erfasst du trotzdem.

Zettel speichert beide Beträge beim Sichern und rechnet sie neu, wenn du das Anlagegut änderst (etwa einen späteren Verkauf erfasst); eine Änderung, zu der ein Eintrag nicht mehr passt (andere Gruppe, Abgang vor dem Jahr des Eintrags), lehnt Zettel ab. Ein Anlagegut mit solchen Einträgen lässt sich erst löschen, wenn die Einträge weg sind; „Einzelne Tabellen leeren“ für das Anlageverzeichnis nimmt sie mit.

Die Wege zur Betriebsstätte mit dem Firmenwagen kürzen nach der 0,03-%-Regel (Kz 142), die Entfernungspauschale dafür steht in Kz 176. Für die Umsatzsteuer gilt bei Elektro- und Hybridautos der volle Listenpreis (UStAE 15.23 Abs. 5).

Die Kostendeckelung rechnet Zettel, wenn genau ein Auto im Anlageverzeichnis steht oder das Auto geleast ist: Kz 106 und 142 zusammen höchstens die Kfz-Kosten der Zeilen 69 bis 71 (2026) samt AfA, ohne Schuldzinsen; die Umsatzsteuer lässt es dann stehen und warnt, denn sie ist in diesem Fall zu schätzen.

Fahrtenbuch, Auslands-Verpflegungspauschalen und die 4.500-€-Grenze für andere Verkehrsmittel rechnet Zettel nicht; für Jahre ohne hinterlegte Sätze nimmt es die des nächsten bekannten Jahres und sagt das im Editor.

### Anlagevermögen

**Anlagevermögen** (**Finanzen → Anlagen**) füllt die AfA-Zeilen (2026: 32 bis 39, ohne Herabsetzungsbeträge nach § 7g Abs. 2), Kz 102 (Verkaufserlöse ohne Umsatzsteuer und Teilwerte der Entnahmen), die AfA des Arbeitszimmer-Gebäudeteils in Kz 172 und die Anlage AVEÜR. Die AfA zählt unabhängig von der Zahlung; Positionen der Kategorie „Anlagegut“ zählen deshalb nicht als Ausgabe, ihre Vorsteuer schon.

Der Monat der Anschaffung und der des Abgangs zählen mit (§ 7 Abs. 1 Satz 4 EStG, R 7.4 Abs. 8 EStR). Die Grenzen für GWG (800 €) und Sammelposten (über 250 € bis 1.000 €) gelten ohne Umsatzsteuer, auch wenn sie nicht abziehbar war (R 9b Abs. 2 EStR). Ob die Voraussetzungen der Sonderabschreibung nach § 7g (Gewinngrenze, 90 % betriebliche Nutzung) erfüllt sind, prüfst du selbst.

### Rahmen des Formulars

Aus den „Allgemeinen Angaben“ füllt Zettel die Einkunftsart (Kz 103, aus der Rechtsform unter **Einstellungen → Steuern**), den Betriebsinhaber (Kz 104, immer „1 = Steuerpflichtige Person“, weil Zettel die Bücher einer Person führt; andere Werte gibt es nur für zusammen veranlagte Ehegatten, die die Anlage EÜR unter derselben Steuernummer wie die Einkommensteuererklärung übermitteln) und die Frage nach entnommenen oder veräußerten Grundstücken (Kz 120, aus Verkäufen und Entnahmen von Grund und Boden und Gebäuden im Anlageverzeichnis; ein Abriss zählt nicht).

Name, Steuernummer, Wirtschafts-Identifikationsnummer, Art und Rechtsform des Betriebs nimmt die Sendung aus den Einstellungen; beim Abtippen und für ein Betriebsende (Kz 111) trägst du sie selbst ein.

Die „Ermittlung des Gewinns“ führt bis zum steuerpflichtigen Gewinn (Kz 290, 293, 219); weil Zettel steuerfreie Einnahmen, Investitionsabzugsbeträge, Beteiligungen und Schuldzinsen nicht erfasst, ist jede dieser Zeilen der Überschuss und der Hinzurechnungsbetrag nach § 4 Abs. 4a EStG (Kz 271) bleibt leer.

### Nicht enthalten

Nicht enthalten sind Finanzanlagen, Umlaufvermögen nach § 4 Abs. 3 Satz 4 EStG, Investitionsabzugsbeträge, Schuldzinsen und Sonderfälle. Diese Posten trägst du selbst nach bzw. klärst sie mit dem Steuerberater.

### Brutto oder netto

Ob Ausgaben brutto (Kleinunternehmer) oder netto mit Vorsteuer verbucht werden, richtet sich nach der Besteuerung **am Rechnungsdatum der Ausgabe**. Der Status hat ein Datum (**Einstellungen → Steuern** → „Wechsel erfassen“), ein Wechsel ändert abgeschlossene Jahre deshalb nicht.

### Zeilennummern

Die Zeilennummern sind hinterlegt für die Formulare **2025** und **2026**; für andere Jahre zeigt Zettel das nächstliegende Formular und weist darauf hin. Welche Ausgabenkategorie in welcher Zeile erscheint, legst du unter **Einstellungen → Ausgabenkategorien** fest; Ausgaben ohne Kategorie landen in „Übrige unbeschränkt abziehbare Betriebsausgaben“.

### Export

Der Export geht nur als CSV, nicht als PDF.

## Jahresabschluss

### Prüfliste

**Auswertungen → Jahresabschluss** prüft ein Jahr, bevor seine Anlage EÜR abgegeben wird: Kontoumsätze des Jahres (eingelesen und alle zugeordnet oder als „kein Betriebsvorgang“ markiert), die Salden der Kontoauszüge (lückenlos und stimmig), Entwürfe von Rechnungen und Ausgaben, Ausgaben ohne Beleg, offene Rechnungen und Ausgaben (nur als Hinweis: sie zählen im Jahr der Zahlung), Voranmeldungen ohne Abgabevermerk oder mit geänderten Werten, ebenso Zusammenfassende Meldungen, wenn es im Jahr welche gab, die Hinweise der Anlage EÜR und ihren Abgabevermerk, und den Abgabevermerk der Umsatzsteuererklärung, wenn eine fällig ist.

Die Prüfliste sagt, was offen ist; sie gibt nichts ab und sperrt nichts.

### Jahresarchiv

Das **Jahresarchiv** ist eine ZIP-Datei mit der Anlage EÜR, den Voranmeldungen, der Umsatzsteuererklärung und den Zusammenfassenden Meldungen des Jahres als CSV, den PDFs der Rechnungen und Ausgaben, die im Jahr ausgestellt oder bezahlt wurden (eine im Januar bezahlte Dezember-Rechnung liegt also in beiden Archiven; bei einer XRechnung auch die XML-Datei neben dem PDF), den Übermittlungsprotokollen der Abgaben für das Jahr.

`Verfahrensdokumentation.md` ist die vorausgefüllte Fassung vom Tag der Archiverstellung (neu erzeugt aus den dann geltenden Einstellungen, Platzhalter unausgefüllt); die ergänzte und unterschriebene Fassung bewahrst du gesondert auf. `Pruefsummen.sha256` nennt die SHA-256-Prüfsumme jeder Datei. Aufgenommen werden nur Dateien unterhalb des Dokumente-Ordners; was fehlt oder außerhalb liegt, steht in `Fehlende-Dateien.txt`.

Das Archiv hält den Stand zum Zeitpunkt des Erstellens fest und ersetzt weder das Backup noch die Aufbewahrung der Originale; Entwürfe ohne Rechnungsnummer, Angebote, Mahnungen und frühere PDF-Fassungen sind nicht enthalten; eine zur Bearbeitung wieder geöffnete Rechnung mit Nummer ist enthalten, mit dem PDF ihrer letzten Erzeugung.

### Export für die Betriebsprüfung

Der **Export für die Betriebsprüfung** (**Auswertungen → Jahresabschluss**) ist die Datenüberlassung für den Datenzugriff Z3 (§ 147 Abs. 6 AO) im Beschreibungsstandard der Finanzverwaltung (Version 1.6 vom 1. März 2019): eine ZIP-Datei mit `index.xml`, die jede Tabelle mit Spalten, Datentypen, Schlüsseln und Verknüpfungen beschreibt, und je einer CSV-Datei für Kunden, Lieferanten, Rechnungen (mit Stornorechnungen, Kundenstand des Belegs, Netto, Steuer und Brutto je Steuersatz, Währung und EUR-Betrag), Rechnungspositionen, Zahlungseingänge, Ausgaben mit Positionen, Zahlungen und Skonti, Vorgänge, Anlagen mit der Abschreibung des Jahres, Bankumsätze und das Änderungsprotokoll.

Die Auswahl entspricht den Belegen des Jahresarchivs: Rechnungen und Ausgaben, die im Jahr ausgestellt oder bezahlt wurden, mit den Zahlungen und Skonti des Jahres. Entwürfe fehlen (Rechnungen ohne Nummer, auch verworfene, und Ausgaben-Entwürfe), eine zur Bearbeitung wieder geöffnete Rechnung mit ihrer Nummer ist enthalten. Status-Spalten zeigen den Stand beim Export.

Bankumsätze, die du als „kein Betriebsvorgang“ markiert hast, fehlen. Das Änderungsprotokoll enthält die Einträge ab dem 1. Januar des Jahres zu den Tabellen der Lieferung (Rechnungen mit Positionen und Zahlungen, Ausgaben mit Positionen, Zahlungen und Skonti, Vorgänge, Anlagen, Bankumsätze und -konten, Kunden, Lieferanten) und den Eintrag einer Teil-Wiederherstellung.

Zu gelieferten Zeilen und Teil-Wiederherstellungen reicht es bis zum Export: Eine spätere Änderung an einem Beleg des Jahres, etwa sein Status nach einer Stornorechnung im Folgejahr, steht mit darin, ebenso eine spätere Teil-Wiederherstellung, die gelieferte Kunden ohne eigene Einträge ersetzt haben kann; `index.xml` nennt für das Protokoll deshalb das Exportdatum als Ende.

Einträge zu gelöschten Zeilen enthält es nur aus dem Jahr selbst. Einträge zu allem anderen, etwa Einstellungen, Angeboten und Meldungen, fehlen.

Es nennt die Einträge zu den gelieferten Zeilen, dazu die zu Rechnungen, Ausgaben, Vorgängen, Anlagen und Bankumsätzen, die seither gelöscht wurden, und zu Bankkonten, wenn das Protokoll des Jahres einen ihrer gelöschten Umsätze nennt (nicht die gelöschter Entwürfe und gelöschter ignorierter Umsätze, auch nicht die gelöschter Kunden und Lieferanten), und es kann Zahlungen anderer Jahre der gelieferten Belege nennen.

Von den Werten zeigt es je Tabelle nur, was auf Beleg oder Stammdatenblatt steht (die Spalten der Lieferung und die Zahlungsbedingungen), und technische Angaben wie Zeitstempel und Prüfstatus; E-Mail, Telefon, Notizen, Dateipfade, interne Vermerke sowie Bankname und BIC der Lieferanten fehlen.

Der Kunden- oder Lieferantenstand eines Belegs zeigt nur Nummer, Name, Adresse und USt-IdNr., und nur, wenn er von einem gelieferten Kunden oder Lieferanten stammt: Den Kunden, den ein Entwurf vorher hatte, nennt das Protokoll nur mit seiner ID. Zettel erkennt das an der ID, nicht an der Nummer, die nach dem Löschen eines Kunden neu vergeben werden kann. Die Auswahl je Tabelle steht in ihrer Beschreibung in `index.xml`.

Die CSV-Dateien sind UTF-8 ohne BOM (der Standard kennt kein ISO-8859-15), mit Semikolon, Dezimalkomma und Datum als TT.MM.JJJJ; Beträge stehen als exakte Euro-Werte aus den Cent-Beträgen der Datenbank. Der Standard kennt kein Maskierungszeichen für Anführungszeichen und Semikolons im Text; Zettel ersetzt Anführungszeichen durch Apostrophe, Semikolons durch Kommas und Zeilenumbrüche durch Leerzeichen.

Stornorechnungen tragen negative Summen, ihre Positionen stehen wie auf dem Beleg positiv. Die PDF-Belege liefert weiter das Jahresarchiv. `index.xml` verweist auf `gdpdu-01-09-2004.dtd`; diese Datei gehört Audicon GmbH, eine Erlaubnis zur Weitergabe liegt Zettel nicht vor, deshalb liegt sie dem Export nicht bei. Verlangt die Prüfsoftware sie, lege sie neben `index.xml`.

Ob die Prüfsoftware der Finanzverwaltung (IDEA) den Export ohne Nacharbeit einliest, hat Zettel nicht an der Software selbst geprüft.

## Steuer-Rücklage

Die Berechnung der Steuer-Rücklage (**Auswertungen → Steuer-Rücklage**, Kurzfassung auf der Übersicht) nutzt den **§ 32a EStG-Tarif für VZ 2024, 2025 und 2026** (BMF-Bekanntmachung, hartcodiert). Sie ist eine **Schätzung**, kein Steuerbescheid:

- Berücksichtigt: ESt, Soli (Milderungszone), Kirchensteuer 8/9 %, GewSt mit § 35-Anrechnung, Splittingtarif bei Verheirateten
- Gewinn ist der Überschuss der Anlage EÜR bis zum Stichtag (heute, für vergangene Jahre der 31.12.), mit allem, was dort gilt: Zufluss und Abfluss, beschränkt abziehbare Ausgaben, Pauschalen, Firmenwagen und AfA. Anlagen mit monatlicher AfA zählen bis zum Monat des Stichtags; Abgänge zählen mit Erlös, Umsatzsteuer und Restbuchwert, sobald sie erfasst sind.
- Die Hochrechnung skaliert den Überschuss ohne die Umsatzsteuer darin (Kz 140, 141, 185, 186) linear aufs Jahr und rechnet diese unverändert dazu, weil sie mit der nächsten Voranmeldung abfließt.
- Die Umsatzsteuer ist die Summe der Voranmeldungen der begonnenen Monate oder Quartale (Soll- oder Ist-Versteuerung wie eingestellt), für Kleinunternehmer nur die Steuer auf § 13b-Bezüge und innergemeinschaftliche Erwerbe.
- Steuerzahlungen aus den Vorgängen zählen für das Jahr, für das sie geleistet sind: Einkommen- und Gewerbesteuer als Vorauszahlung, gezahlte Umsatzsteuer (abzüglich Erstattungen) mindert die noch offene Umsatzsteuer. Die früheren Vorauszahlungen aus den Einstellungen sind beim Update zu Vorgängen mit dem Fälligkeitstag als Datum geworden.
- **Nicht berücksichtigt:** Werbungskosten, Sonderausgaben, außergewöhnliche Belastungen, Verlustvorträge, individuelle Freibeträge, Kirchensteuer-Sonderausgaben-Abzug, Nebenberuf-Spezialfälle jenseits einfacher marginaler ESt

Verwende die Zahl als groben Anhalt für Rücklagen, nicht für die Steuererklärung.

## Haftungsausschluss

Zettel wird unter der MIT-Lizenz **„as is“** bereitgestellt — siehe [`LICENSE`](https://github.com/jonax1337/zettel/blob/main/LICENSE). Es besteht **kein Anspruch** auf Fehlerfreiheit, GoBD-Konformität, EN-16931-Konformität oder steuerliche Korrektheit der erzeugten Dokumente und Reports. Die Verantwortung für die Richtigkeit deiner Rechnungen, deiner Buchführung und deiner Steuererklärungen liegt **vollständig bei dir**.

Bug-Reports sind willkommen und werden ernst genommen — aber das ist ein Open-Source-Indie-Projekt, kein zertifiziertes ERP.

## Siehe auch

- [GoBD und Aufbewahrung](/Zettel/recht/gobd/)
- [Verfahrensdokumentation](/Zettel/recht/verfahrensdokumentation/)
- [Datenschutz](/Zettel/recht/datenschutz/)
- [Steuer: Überblick](/Zettel/steuer/ueberblick/)
- [Speicherorte](/Zettel/daten/speicherorte/)
