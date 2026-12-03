# Roadmap bis 1.0: Zettel schließt die Steuer ab

Stand 2026-12-02, geprüft gegen `release/v0.27` (0.27.0-rc.10 und die Pakete danach). „Beleg“ nennt die Stelle im Code, an der eine Lücke sichtbar ist. Steuerliche Angaben sind Orientierung aus den unten genannten Quellen, keine Steuerberatung; wo eine Angabe nur aus Sekundärquellen stammt, steht „prüfen“.

## Ziel

Die gesamte Zettelwirtschaft eines Solo-Selbstständigen in einem Tool: vom Beleg bis zur abgegebenen Meldung. Heute bereitet Zettel die Anlage EÜR zum Abtippen vor und die UStVA als XML-Datei für den Import in Mein ELSTER; beide Auswertungen sagen selbst, was ihnen fehlt (Hinweistexte am Ende von `src/routes/EuerReport.svelte` und `src/routes/UstvaReport.svelte`).

**1.0 ist erreicht, wenn** je ein Testmandant mit Regelbesteuerung und mit § 19 UStG ein volles Geschäftsjahr in Zettel abschließt: Alle Meldungen, die für ihn anfallen, stimmen mit einer von Hand gerechneten Referenz überein, sind abgegeben oder als abgegeben vermerkt, und keine Zahl wurde außerhalb von Zettel nachgetragen.

**Referenzjahre:** `docs/reference-years.md` rechnet beide Testmandanten für 2025 von Hand; der automatische Abgleich steht in `src/lib/reference-years/reference-years.test.ts`. Offen: die Nutzungsentnahme eines Anlageguts (B-12, Kz 108) sowie Kz 236 und Kz 48 für Kleinunternehmer mit § 13b-Bezügen.

## Entscheidungen

| Thema | Stand | Inhalt |
|---|---|---|
| Steuer abschließen ist das 1.0-Ziel | entschieden (2026-11-28) | Die Steuerlücken sind das Gate für 1.0. |
| ELSTER | entschieden (2026-11-28) | Der Direktversand über ERiC gehört zum 1.0-Gate. XML-Datei für die UStVA, Ausfüllhilfe und Abgabevermerk sind der Zwischenstand davor. Details unter „ELSTER“. |
| Zielgruppe | entschieden (2026-12-02, vom Maintainer an Claude delegiert) | Einzelunternehmer und Freiberufler mit EÜR, Regelbesteuerung oder § 19, Ist- oder Soll-Versteuerung. Nicht: Bilanzierung, GmbH/UG, Lohn. |
| Private Einkommensteuererklärung | entschieden (2026-11-28): draußen | Zettel liefert den Gewinn und die Anlage EÜR samt AVEÜR. Mantelbogen, Vorsorge und Anlage S/G bleiben in ELSTER. |
| Gewerbesteuererklärung | entschieden (2026-11-28): draußen | Zettel rechnet die Gewerbesteuer für die Rücklage (`src/lib/tax/trade.ts`) und nennt den Gewerbeertrag. Ob unter dem Freibetrag von 24.500 € eine Erklärung nötig ist, beantworten die Quellen unterschiedlich (prüfen). |
| Belege als Foto oder Scan | entschieden (2026-11-28) | Bilder und gescannte PDFs werden als Beleg angenommen und archiviert. Betrag, Datum und Lieferant schlägt die Texterkennung des Betriebssystems vor (Windows, macOS), der Nutzer bestätigt; unter Linux von Hand. Tesseract bleibt draußen. |
| Kassenbuch | entschieden (2026-11-28): nein | Barzahlungen sind Vorgänge mit Zahlungsart „bar“. |
| Periodensperre (4.3) | entschieden (2026-11-30, vom Maintainer an Claude delegiert): keine Sperre | Belege eines gemeldeten Zeitraums bleiben änderbar. Das Änderungsprotokoll hält jede Änderung fest, und weichen die Werte vom letzten Abgabevermerk ab, nennen Aufgabenliste und Bericht die fällige Berichtigung. Eine Sperre müsste Bank-Abgleich, Zahlungen und CLI abdecken und würde die gesetzlich vorgesehene Korrektur (berichtigte Anmeldung) nur umständlicher machen. |
| Meldezeitraum von Umsätzen ins EU-Ausland | entschieden (2026-12-02, vom Maintainer an Claude delegiert): Rechnungsdatum | Kennzahl 41 und 21 der UStVA und die ZM ordnen jede Rechnung nach ihrem Datum ein, wie Zettel bei Soll-Versteuerung alle Umsätze einordnet. Nach § 18b Satz 3 und § 18a Abs. 8 UStG gehören sonstige Leistungen in den Zeitraum ihrer Ausführung, Lieferungen spätestens in den des Folgemonats. Die ZM nennt Rechnungen, bei denen das auseinanderfällt, in beiden Meldezeiträumen; umstellen müsste UStVA und ZM zugleich, damit das BZSt beide abgleichen kann, und würde abgegebene Voranmeldungen ändern. Deshalb bleibt es beim Rechnungsdatum; der Hinweis der ZM auf abweichende Zeiträume bleibt. |
| Skonto bei Reverse Charge (2.2) | entschieden (2026-12-02, vom Maintainer an Claude delegiert): draußen | Bei § 13b und innergemeinschaftlichem Erwerb müsste ein Skonto Steuer und Vorsteuer zugleich berichtigen (Kz 46/47, 84/85, 89/61 und 67/61). Der Fall ist selten; Zettel lehnt den Skonto dort ab und sagt das. |
| Eingangsordner (2.5) | entschieden (2026-12-02, vom Maintainer an Claude delegiert): ohne Überwachung | Zettel liest `Eingang/` beim Öffnen der Ausgabenliste und wenn das Fenster den Fokus bekommt. Ein Datei-Watcher im Hintergrund bringt keinen Vorteil, solange niemand ohne offene Liste auf neue Belege wartet, und wäre auf Cloud-Ordnern unzuverlässig. |
| Server | entschieden (2026-11-28): nach 1.0 | Bis dahin die Naht offenhalten und einen Eingangsordner bauen. Details unter „Server“. |
| Kostenpflichtiges (Code-Signing, Apple-Konto, Steuerberatung) | vertagt | 7.1 und 5.6 sind damit für 1.0 nicht zugesagt; die Entscheidung muss vor 1.0 fallen. |

Arbeitsannahmen sind so gewählt, dass die Arbeit anfangen kann; jede lässt sich noch kippen.

## Arbeitspakete

Reihenfolge ist die Baureihenfolge. Paket 1 und 2 machen die Zahlen vollständig; ohne sie übermittelt Paket 4 nur schneller etwas Falsches.

### Paket 1: Zahlen vollständig

| Nr. | Lücke | Beleg | Zu tun |
|---|---|---|---|
| 1.1 | **Erledigt (0.27):** Anlagevermögen, AfA und die Anlage AVEÜR. | `assets` (Migration 0038), `src/lib/assets/` (`rules.ts`, `depreciation.ts`, `aveur.ts`) | Anlageverzeichnis unter Finanzen → Anlagen, aus einer Ausgabe der Kategorie „Anlagegut“ heraus anlegbar; bewegliche und immaterielle Güter, Grund und Boden, Gebäude und der Gebäudeteil des Arbeitszimmers. Lineare AfA monatsgenau, degressive AfA in den drei Fenstern (2020 bis 2022: 2,5-fach/25 %, 1.4. bis 31.12.2024: 2-fach/20 %, 1.7.2025 bis 31.12.2027: 3-fach/30 %, § 52 Abs. 15 EStG) mit Wechsel zur linearen, E-Auto-AfA nach § 7 Abs. 2a, Computerhardware und Software im Anschaffungsjahr (BMF 22.02.2022), Gebäude-AfA nach § 7 Abs. 4, GWG bis 800 € und Sammelposten über 250 € bis 1.000 € (netto, R 9b Abs. 2 EStR), § 7g-Sonderabschreibung bis 40 % mit Restwert-AfA danach (§ 7a Abs. 9), Abgang durch Verkauf, Entnahme oder Verschrottung. EÜR-Kennzahlen 102 und 130 bis 137 (ohne 138), Arbeitszimmer-AfA in Kz 172, die AVEÜR mit Kennzahlen und Zeilen (2025 und 2026 gleich, am Vordruck geprüft); Rücklage, UStVA (Kz 81) und DATEV-Export (Konten am Kontenrahmen 2026) rechnen mit. Kostendeckelung der 1-%-Regel bei einem Auto im Verzeichnis oder Leasing; die Umsatzsteuer darauf lässt Zettel dann mit Warnung stehen (UStAE 15.23 Abs. 5 verlangt eine Schätzung). Nicht drin: Finanzanlagen, Umlaufvermögen nach § 4 Abs. 3 Satz 4, Investitionsabzugsbetrag (Kz 138, 187), § 7b, Schuldzinsen. |
| 1.2 | **Erledigt (0.27):** Zahlungen an das und vom Finanzamt sind Vorgänge. | `transactions` (Migration 0035), `src/lib/db/transactions.ts`, `src/lib/transactions/rules.ts` | Steuerzahlung und -erstattung mit Datum, Steuerart (USt, ESt mit Soli und KiSt, GewSt) und Zeitraum (Jahr, optional Quartal). USt füllt Kz 186 und 141 nach Zahlungsdatum; die 10-Tage-Regel (§ 11 EStG) wählt der Nutzer am Vorgang, weil nur er weiß, ob die Zahlung bis 10. Januar fällig war. Die Rücklage rechnet nach dem Zeitraum: ESt und GewSt als Vorauszahlung, gezahlte USt mindert die offene. Die bisherigen ESt-Vorauszahlungen sind zu Steuerzahlungen mit dem Fälligkeitstag als Datum geworden; die Tabelle `tax_prepayments` ist entfallen. `bank_transaction_id` ist die Naht für 2.1. |
| 1.3 | **Erledigt (0.27):** Geld ohne Rechnung ist ein Vorgang. | `src/routes/TransactionsList.svelte`, `src/routes/TransactionEdit.svelte` | Sonstige Einnahmen und Ausgaben ohne Geschäftspartner (mit USt-Satz, Ausgaben mit Kategorie), Privatentnahmen und -einlagen (Kz 122/123, erfolgsneutral), Zahlungsart Bank oder bar. Sie zählen in Anlage EÜR, UStVA (81/86/66), Steuer-Rücklage, Kennzahlen der Übersicht, Kleinunternehmer-Grenze und DATEV-Export (gegen Bank 1200/1800 bzw. Kasse 1000/1600, Privat- und Steuerkonten laut Kontenrahmen 2026). Kein Kassenbuch. Ein Vorgang trägt seinen Beleg (PDF, XML oder Foto) unter `Vorgaenge/<Jahr>/` (Migration 0046); der Jahresabschluss nennt sonstige Einnahmen und Ausgaben ohne Beleg. |
| 1.4 | **Erledigt (0.27):** Beschränkt abziehbare Ausgaben, Pauschalen und der Firmenwagen. | `src/lib/reports/euer-deduction.ts`, `flat_rates` (Migration 0036), `src/lib/flat-rates/rules.ts` | Die Zeilen 62 bis 73 (2025) bzw. 63 bis 74 (2026) mit beiden Spalten; die Zeile einer Kategorie entscheidet über die Abzugsquote (Bewirtung 70/30, Geschenke über 50 € und nicht abziehbare Ausgaben brutto ohne Vorsteuer nach § 15 Abs. 1a UStG). Die Gewerbesteuer aus den Vorgängen steht in Kz 168. Pauschalen ohne Beleg (Vorgänge → Pauschalen): Tagespauschale und Jahrespauschale fürs Arbeitszimmer (je höchstens 1.260 €), Verpflegung im Inland, Fahrten mit dem Privatwagen, Entfernungspauschale; für den Firmenwagen die 1-%-Regel mit Umsatzsteuer (Kz 106/140, UStVA 81) und die 0,03-%-Kürzung (Kz 142) samt Entfernungspauschale. Sätze und Zeilen geprüft an der amtlichen Anleitung 2025 und 2026, Konten am DATEV-Kontenrahmen 2026. Die Kostendeckelung kam mit 1.1. |
| 1.5 | **Erledigt (0.27):** Eigene Ausgabenkategorien. | `src/lib/db/expense-categories.ts`, `src/routes/settings/ExpenseCategories.svelte` | Einstellungen → Ausgabenkategorien legt Kategorien an, benennt sie um und archiviert sie, mit SKR03/SKR04-Konto (vier Ziffern) und EÜR-Zeile; Namen sind eindeutig, auch gegenüber archivierten. Archivierte fehlen nur in der Auswahl neuer Positionen, ältere Ausgaben, Anlage EÜR und DATEV-Export werten sie weiter aus. Gelöscht wird nicht. |
| 1.6 | **Erledigt (0.27):** Die Kleinunternehmer-Grenzen werden überwacht. | `src/lib/tax/kleinunternehmer-limits.ts`, `src/lib/dashboard/kleinunternehmer-turnover.ts` | Gesamtumsatz nach § 19 Abs. 2 UStG (vereinnahmte Entgelte, ohne Leistungen mit Leistungsort im Ausland) für laufendes Jahr und Vorjahr auf der Übersicht; die Aufgabenliste warnt ab 80 % der 100.000 €, meldet das Überschreiten beider Grenzen und führt zum Wechsel in den Einstellungen. Geprüft am Volltext des BMF-Schreibens vom 18.3.2025 (Abschnitte 19.1 und 19.7 UStAE): Schon der vereinnahmte Umsatz, mit dem die Grenze überschritten wird, ist nicht mehr steuerfrei; im Jahr der Neugründung gilt die Grenze von 25.000 € für das laufende Jahr. Zettel kennt kein Gründungsdatum, die Gründungsregel erscheint deshalb nur als Hinweis. |
| 1.7 | **Erledigt (0.27):** Der Kleinunternehmer-Status hat ein Datum. | `kleinunternehmer_periods` (Migration 0033), `src/lib/db/kleinunternehmer.ts` | Ein Wechsel gilt ab einem Tag (Einstellungen → Steuern). EÜR, UStVA (KZ 66 und Zusammenfassung je Quartal), Steuer-Rücklage und DATEV-Export werten jede Ausgabe nach dem Status an ihrem Rechnungsdatum aus; Rechnungen behalten ihr eigenes Kennzeichen. Seit 0.28 kommt der Status nur mit der vollständigen Wiederherstellung zurück (5.4). |

**Fertig, wenn** die Anlage EÜR beider Testmandanten ohne Hinweis „selbst ergänzen“ auskommt und die Summen der Referenz entsprechen.

### Paket 2: Bank als Wahrheit, Belege vollständig

| Nr. | Lücke | Beleg | Zu tun |
|---|---|---|---|
| 2.1 | **Erledigt (0.27):** Kontoumsätze werden gespeichert und zugeordnet. | `bank_accounts`, `bank_transactions` (Migration 0039), `src/lib/db/bank.ts`, `src/lib/bank/match.ts` | CAMT.052, .053 und .054 sowie MT940; Konten nach IBAN, Umsätze mit Wiedererkennung über `bankBookingKey` (gleiche Umsätze eines Auszugs mit Zählsuffix). Ein Umsatz bezahlt Rechnungen oder Ausgaben (auch mehrere) oder ist die Erstattung zu einer Gutschrift oder Stornorechnung, steht für einen Vorgang (Steuerzahlung, Privatbewegung, sonstige Einnahme oder Ausgabe) oder ist „kein Betriebsvorgang“; zugeordnet wird per Vorschlag und Klick, eindeutige Treffer gesammelt. Ob ein Umsatz zugeordnet ist, folgt aus den Zahlungen und Vorgängen mit seinem Schlüssel; Lösen entfernt die Zahlungen. Aus einem Umsatz lassen sich Ausgabe oder Vorgang anlegen. Offene Umsätze stehen in der Aufgabenliste und sind die Vollständigkeitsprüfung für den Jahresabschluss (4.4). Die Saldenprüfung (`bank_statements`, Migration 0047, `src/lib/bank/statement-check.ts`) speichert Anfangs- und Schlusssaldo jedes Auszugs und prüft je Konto und Währung, dass die Auszüge lückenlos anschließen und ihre Umsätze die Salden erklären; der Jahresabschluss führt Lücken als offenen Punkt. |
| 2.2 | **Erledigt (0.27):** Zahlungen je Ausgabe. | `expense_payments` (Migration 0039), `src/lib/db/expense-payments.ts` | Zahlungen mit Datum, Betrag und Zahlungsart, Status „Teilbezahlt“, die EÜR zählt jede Zahlung an ihrem Tag mit kumulierter Rundung wie bei Rechnungen. Skonto (`expense_discounts`, Migration 0048): Der Rest einer teilbezahlten Ausgabe wird als erhaltener Skonto ausgebucht; die Vorsteuer sinkt im Zeitraum des Skontodatums je Steuersatz (Kz 66), die EÜR zählt weiter die Zahlungen, DATEV bucht auf „Erhaltene Skonti“. Ohne Reverse Charge (siehe Entscheidungen). |
| 2.3 | **Erledigt (0.27):** Wiederkehrende Ausgaben. | `recurring_expenses` (Migration 0045), `src/lib/db/recurring-expenses.ts`, `src/routes/RecurringExpenseEdit.svelte` | Vorlagen mit Lieferant, Positionen, Rhythmus, Zahlungsfrist und Dauerrechnung oder Vertrag als Beleg; per Klick in der Liste oder der Aufgabenliste erzeugt, nie automatisch. Im Bank-Abgleich legt „Aus Vorlage anlegen“ die Ausgabe zum Umsatz an und bezahlt sie; ein Zeitraum wird nie doppelt erzeugt. |
| 2.4 | **Erledigt (0.27):** Belege als XML, Foto und Scan. | `sidecar/invoice/xml_extract.py`, `src-tauri/src/ocr.rs`, `src/routes/parts/expense/document-import.ts` | Reine XML-E-Rechnungen (CII inkl. XRechnung, UBL) werden als Ausgabe eingelesen, das Original archiviert. Fotos und gescannte PDFs liest die Texterkennung des Betriebssystems (Windows.Media.Ocr, unter macOS Vision über JXA), der Nutzer bestätigt; unter Linux von Hand. Mehrere Dateien auf einmal gehen in den Eingangsordner. Gutschriften und Fremdwährung übernehmen keine Beträge. |
| 2.5 | **Erledigt (0.27):** Eingangsordner. | `src-tauri/src/inbox.rs`, `src/routes/parts/expense/InboxReceipts.svelte` | `Eingang/` unter dem Dokumente-Root; die Ausgabenliste zeigt seine Dateien als „zu erfassen“, die Aufgabenliste die Zahl. Erfassen verschiebt die Datei nach `Eingangsrechnungen/<Lieferant>/`, Aussortieren nach `Eingang/Aussortiert/`. Gelesen wird beim Öffnen der Liste und bei Fensterfokus (siehe Entscheidungen). |
| 2.6 | **Kein Live-Bankabruf.** Import nur aus CAMT.053- und MT940-Dateien. | Issue #146 | Nicht 1.0-kritisch, wenn 2.1 steht. FinTS braucht eine Produktregistrierung bei der Deutschen Kreditwirtschaft. |

**Fertig, wenn** ein importierter Jahreskontoauszug keinen offenen Umsatz mehr hat und jede Ausgabe einen archivierten Beleg trägt.

### Paket 3: Umsatzsteuer komplett

| Nr. | Lücke | Beleg | Zu tun |
|---|---|---|---|
| 3.1 | **Erledigt (0.27):** Voranmeldungszeitraum Monat, Quartal oder keiner. | `settings.vat_filing_period`, `src/lib/reports/vat-period.ts`, `src/routes/UstvaReport.svelte` | Einstellung unter Steuern (Migration 0040); der Bericht zeigt Monate oder Quartale, ohne Voranmeldung Quartale mit Hinweis. Die Übersicht unter Auswertungen folgt der Einstellung. |
| 3.2 | **Erledigt (0.27):** Die UStVA rechnet Steuer und Vorsteuer aus § 13b (Kennzahlen 47, 85 und 67). | `src/lib/reports/ustva.ts`, `src/lib/tax/reverse-charge.ts` | Steuer zum Satz der Position (19 % oder 7 %, `expense_items.reverse_charge_rate`, Migration 0050, seit 0.28) auf die Bemessungsgrundlagen 46 und 84, je Satz gerundet; Vorsteuer in 67 nur außerhalb der Zeit als Kleinunternehmer; die Zusammenfassung rechnet beides mit. In die EÜR gehört die Steuer nicht: Laut amtlicher Anleitung zur Anlage EÜR 2025 (Zeile 57, Kz 185) enthalten Eingangsrechnungen aus § 13b-Leistungen keine Vorsteuer; was ans Finanzamt fließt, steht in Kz 186 (1.2). Offen: § 13b nach dem Grunderwerbsteuergesetz (Kz 73/74). |
| 3.3 | **Innergemeinschaftlicher Erwerb erledigt (0.27):** Die Ausgabe wählt unter „Umsatzsteuer“ zwischen ausgewiesener Steuer, § 13b aus der EU oder dem Drittland und innergemeinschaftlichem Erwerb (`expenses.supply_kind`, Migration 0042); der Erwerb steht in Kennzahl 89 (19 %) oder seit 0.28 in Kennzahl 93 (7 %, USt-Erklärung Kz 793) mit Vorsteuer in 61, für Kleinunternehmer als Zahllast ohne Abzug, im DATEV-Export auf 3425/5425 bzw. 3435/5435. Die berichtigte Voranmeldung kam mit 4.2/4.3. **Dauerfristverlängerung erledigt (0.27):** Einstellung unter Steuern (`settings.vat_deadline_extension`, Migration 0043) verschiebt jeden Termin um einen Monat; Monatszahler bekommen den Vorschlag der Sondervorauszahlung (ein Elftel der Vorauszahlungen des Vorjahrs vor Abzug ihrer eigenen, ganze Euro), vermerken die Anmeldung mit dem angemeldeten Betrag (`annual_filings`, Art `vat_special_prepayment`), und die Voranmeldung für Dezember zieht ihn als Kennzahl 39 ab. | `src/lib/reports/ustva.ts`, `src/lib/reports/vat-special-prepayment.ts`, `src/routes/parts/expense/expense-form.ts` | Offen: Erwerbe zu 0 % und anderen Sätzen (Kz 90, 95/98); Hochrechnung der Sondervorauszahlung bei Beginn im Vorjahr oder laufenden Jahr (§ 47 Abs. 2 und 3 UStDV) rechnet der Nutzer selbst. |
| 3.4 | **Erledigt (0.27):** Kleinunternehmer mit § 13b-Bezügen. | `summarizeUstva` in `src/lib/reports/ustva.ts`, `src/lib/dashboard/tax.ts`, Tests in `ustva-summary.test.ts` | Geprüft an § 13b Abs. 5, § 18 Abs. 4a und § 19 Abs. 1 Satz 2 UStG: Der Kleinunternehmer schuldet die Steuer, kann sie nicht abziehen und gibt für die betroffenen Zeiträume eine Voranmeldung ab. Die UStVA zeigt dann 46/47 und 84/85 ohne 67 und nennt die Zahllast, die Steuer-Rücklage rechnet die Steuer ein. Der DATEV-Export bucht § 13b-Bezüge von Kleinunternehmern seit 3.3 auf die Konten „ohne Vorsteuer und 19 % Umsatzsteuer“ (3143/3145 bzw. 5943/5945), zu 7 % seit 0.28 auf 3133/3135 bzw. 5933/5935, weil der Kleinunternehmer die Steuer schuldet, aber nicht abzieht. |
| 3.5 | **Erledigt (0.27):** Zusammenfassende Meldung als Ausfüllhilfe in der Spaltenfolge des Formulars (Länderkennzeichen, USt-IdNr., Summe in vollen Euro, Art der Leistung L oder S) aus den Rechnungen mit Reverse-Charge `intra_eu` und der USt-IdNr. aus dem Kundensnapshot. Meldezeitraum Quartal, bei Lieferungen über 50.000 € je Quartal Monate (im Quartal des Überschreitens die Monate bis dahin zusammen, sonstige Leistungen in der Meldung mit dem letzten Quartalsmonat, § 18a Abs. 1 und 2 UStG, am Gesetzestext geprüft). Stornos mindern im eigenen Zeitraum. Jede Zeile ist auf volle Euro abgeschnitten (Arbeitsannahme: abschneiden statt runden, belegt nur durch die österreichische Finanzverwaltung und das Abschneiden der UStVA); Kz 41 und 21 schneiden nur ihre Summe ab und liegen bis zu einem Euro je Zeile höher. Abgabevermerk mit dem vollen Zeilenstand (`zm_filings`, Migration 0044), die berichtigte ZM zeigt nur geänderte Zeilen mit voller Summe und weggefallene mit 0 (ELSTER-Hilfe zur ZM). Die USt-IdNr. des Kunden war bei `intra_eu` schon Pflicht (`reverseChargeError`). | `src/lib/reports/zm.ts`, `src/lib/reports/zm-status.ts`, `src/routes/ZmReport.svelte` | Offen: Dreiecksgeschäfte (D), Verbringen und Konsignationslager (§ 6b), jährliche ZM (§ 18a Abs. 9), monatliche Meldung sonstiger Leistungen nach Anzeige (Abs. 3). Keine Importdatei: Die CSV-Anleitung für die ZM (ElsterOnline-Portal, Stand 2015) verlangt eine Versionszeile, deren aktuellen Stand nur die Hilfe im angemeldeten Portal nennt; die öffentliche ELSTER-Hilfe zum ZM-Formular nennt keinen Import. Ob es ihn gibt und mit welcher Version, lässt sich nur angemeldet prüfen. |
| 3.6 | **Erledigt (0.27):** Umsatzsteuererklärung als Ausfüllhilfe in der Ordnung des Vordrucks USt 2 A 2025 und 2026, aus den Belegen des ganzen Jahres (Bemessungsgrundlagen einmal fürs Jahr abgeschnitten), mit Vorauszahlungssoll aus den Voranmeldungen und Abschlusszahlung (Kz 820). Kleinunternehmer sind befreit (§ 19 Abs. 1 Satz 2 UStG, am Gesetzestext geprüft), außer mit Steuer nach § 13b Abs. 5 oder auf Erwerbe (§ 18 Abs. 4a UStG). | `src/lib/reports/vat-annual.ts`, `src/routes/VatReturnReport.svelte` | Offen: Kz 236 (Umsätze nach § 19 Abs. 1 UStG) im Wechseljahr und in einem Jahr ganz unter § 19, für das die Erklärung wegen § 13b oder Erwerben fällig ist, ebenso Kz 48 in der Voranmeldung eines Kleinunternehmers mit solchen Bezügen und im Zeitraum eines Statuswechsels (beide Berichte weisen darauf hin); steuerfreie Umsätze nach § 4 Nr. 8 ff., § 15a-Berichtigung, Anlage UN; für jedes neue Jahr die Zeilen in `LINES` (`vat-annual.ts`) aus der Jahresdokumentation nachtragen. |

**Fertig, wenn** jede Kennzahl beider Testmandanten ohne Nachtragen stimmt und zu den Belegen dahinter führt.

### Paket 4: Abgabe und Jahresabschluss

| Nr. | Lücke | Beleg | Zu tun |
|---|---|---|---|
| 4.1 | **Nichts wird übermittelt.** Stufe 1 für die UStVA ist erledigt (0.27): XML-Datei für den Import in Mein ELSTER (`src/lib/elster/ustva-xml.ts`, Steuernummer im ELSTER-Format aus Bundesland und Bescheid-Nummer in `src/lib/elster/tax-number.ts`). Für die Anlage EÜR ist der Bericht die Ausfüllhilfe (0.27): Zeile und Kennzahl in der Reihenfolge des Vordrucks, von den Allgemeinen Angaben, die Zettel kennt (Einkunftsart Kz 103, Betriebsinhaber Kz 104, Grundstücke Kz 120), bis zum steuerpflichtigen Gewinn (Kz 219), dazu die AVEÜR; abgetippt wird weiter von Hand. Für die Umsatzsteuererklärung und die ZM ebenso (0.27, `VatReturnReport.svelte`, `ZmReport.svelte`). | `EuerReport.svelte`, `VatReturnReport.svelte`, `ZmReport.svelte` | Stufe 2 unter „ELSTER“. Ob Mein ELSTER die Datei annimmt, ist erst mit einem echten Upload belegt (Schema und Pflichtregeln der Jahresdokumentation sind lokal geprüft, für 2024 bis 2026). |
| 4.2 | **Für UStVA, Anlage EÜR, Umsatzsteuererklärung und ZM erledigt (0.27):** Abgabevermerk mit abgegebenen Werten, Datum, Weg, Transferticket und Protokoll-PDF. | Tabellen `vat_filings`, `annual_filings` und `zm_filings` (append-only, im Änderungsprotokoll), `src/lib/db/vat-filings.ts`, `src/lib/db/annual-filings.ts`, `src/lib/db/zm-filings.ts`; Protokolle unter `Steuer/UStVA/<Jahr>/`, `Steuer/EUER/<Jahr>/`, `Steuer/USt/<Jahr>/` und `Steuer/ZM/<Jahr>/` im Dokumente-Root, im Backup | Jede weitere Abgabe für denselben Zeitraum ist eine berichtigte (Kennzahl 10 in der UStVA-XML-Datei); ändern sich die Werte nach der Abgabe, zeigen Bericht und Aufgabenliste das an. |
| 4.3 | **Erledigt (0.27):** Belege eines gemeldeten Zeitraums lassen sich weiter ändern, aber nicht still: Weichen die Werte eines abgegebenen Zeitraums oder Jahres vom letzten Abgabevermerk ab, meldet die Aufgabenliste die fällige berichtigte Voranmeldung, Anlage EÜR, Umsatzsteuererklärung oder ZM (wie der jeweilige Bericht). Eine Sperre gibt es bewusst nicht (siehe „Entscheidungen“). | `src/lib/reports/vat-return-status.ts`, `src/lib/reports/euer-filing.ts`, `src/lib/reports/vat-annual.ts`, `src/lib/reports/zm-status.ts` | – |
| 4.4 | **Erledigt (0.27):** Auswertungen → Jahresabschluss. | `src/lib/reports/year-end.ts`, `src/lib/reports/year-archive.ts`, `src-tauri/src/year_archive.rs`, `src/routes/YearEndReport.svelte` | Prüfliste je Jahr: Kontoumsätze eingelesen und zugeordnet, Entwürfe, Ausgaben ohne Beleg, offene Posten (Hinweis), Voranmeldungen vermerkt und unverändert, Hinweise der Anlage EÜR (darunter Anlagegüter ohne Eintrag im Verzeichnis), Abgabevermerk der EÜR und, wenn eine fällig ist, der Umsatzsteuererklärung; dann Ergebnis und Jahresarchiv (ZIP mit CSV-Auswertungen, Belegen, Protokollen und SHA-256 je Datei). Die Saldenprüfung der Kontoauszüge (2.1) ist Teil der Prüfliste. |
| 4.5 | **Für die Voranmeldung erledigt (0.27):** Die Aufgabenliste nennt jede beendete Voranmeldung des Vor- und des laufenden Jahres ohne Abgabevermerk mit Termin (10. des Folgemonats, nach § 108 Abs. 3 AO auf den nächsten Werktag verschoben, bundesweite Feiertage), mehrere versäumte als einen Eintrag; Kleinunternehmer nur Zeiträume mit § 13b-Steuer, ohne Voranmeldung keine. Der Eintrag öffnet den Zeitraum in der UStVA. | `src/lib/tax/deadlines.ts`, `src/lib/reports/vat-return-status.ts`, `src/routes/parts/dashboard/todo.ts` | Die Dauerfristverlängerung verschiebt die Termine um einen Monat, die Sondervorauszahlung erscheint bis zu ihrem Vermerk mit dem 10. Februar (3.3). Die ZM erscheint mit dem 25. nach ihrem Zeitraum, ohne Dauerfristverlängerung (3.5). **Erledigt (0.28):** Feiertage des Landes am Sitz des Finanzamts (`src/lib/tax/holidays.ts`), Vorauszahlungen auf Einkommen- und Gewerbesteuer (nur für Steuern mit erfasster Quartals-Vorauszahlung, bis zwei Quartale nach der letzten) und Anlage EÜR und Umsatzsteuererklärung des Vorjahres zum 31. Juli (Frist ohne Steuerberatung, danach nie „überfällig“, weil Zettel die Steuerberatung nicht kennt). Offen: Feiertage, die nur in Teilen eines Landes gelten. |
| 4.6 | **Erledigt (0.27):** Die Rücklage rechnet mit den Zahlen der Meldungen. | `src/lib/dashboard/tax.ts`, `buildEuerReport(year, until)` in `src/lib/reports/euer-load.ts`, `sumUstvaPayableOfYear` in `src/lib/reports/ustva.ts` | Gewinn ist der Überschuss der Anlage EÜR bis heute (für vergangene Jahre auf den Cent gleich), AfA bis zum laufenden Monat; hochgerechnet wird nur das Erwirtschaftete, die Umsatzsteuer im Überschuss bleibt stehen. Die Umsatzsteuer ist die Summe der Voranmeldungen der begonnenen Zeiträume. Der Schalter „Ausgaben brutto abziehen“ ist entfallen. |

**Fertig, wenn** beide Testmandanten ihr Jahr über den geführten Ablauf abschließen und jede Meldung mit Nachweis in Zettel liegt.

### Paket 5: Prüfungsfestigkeit

| Nr. | Lücke | Beleg | Zu tun |
|---|---|---|---|
| 5.1 | **Erledigt (0.28):** Export für die Datenüberlassung (Z3) im Beschreibungsstandard: `index.xml` plus CSV je Tabelle für Rechnungen, Ausgaben, Zahlungen, Vorgänge, Anlagen, Stammdaten, Bankumsätze und das Änderungsprotokoll eines Jahres (Auswertungen → Jahresabschluss). | `src/lib/export/gdpdu/`, `src/lib/reports/audit-export.ts` | Geprüft gegen eine öffentliche Kopie der DTD und eine aus dem Standard abgeleitete Fassung, nicht mit der Prüfsoftware IDEA. Die DTD liegt nicht bei. Der Standard ist für Software freiwillig, die Zugriffsart wählt das Finanzamt. |
| 5.2 | **Erledigt (0.28):** Angebote und ihre Positionen stehen im Änderungsprotokoll (Migration 0049), die Angebotsseite zeigt den Verlauf. Wiederkehrende Rechnungen und Zeiteinträge bewusst nicht: Vorlagen sind keine Belege, abgerechnete Zeiteinträge stehen mit ihrer Rechnung im Protokoll (`releaseTimeEntriesOfReversedInvoice`). | `COMPLIANCE.md`, `tools/gen_audit_triggers.py` (`AUDITED_TABLES`) | Jede neue steuerrelevante Tabelle auditieren (Guard-Test `audit-log.test.ts`). |
| 5.3 | **Stammdaten sind nicht versioniert** (der aktuelle Stand überschreibt den alten). | `COMPLIANCE.md` | Reicht mit dem Änderungsprotokoll, solange Belege Snapshots tragen; Lieferanten-Snapshot an Ausgaben gibt es, für neue Vorgänge beibehalten. |
| 5.4 | **Erledigt (0.28):** Die Teil-Wiederherstellung bietet nur noch Kunden an; Rechnungen, Einstellungen und alles Steuerrelevante kommen nur mit der vollständigen Wiederherstellung zurück. | `src-tauri/src/backup.rs` (`PartialRestoreSections`), `BackupSection.svelte` | Charakterisierungstests zeigten, dass einzeln zurückgeholte Rechnungen Bank-Zuordnungen und abgegebene Voranmeldungen still verfälschten und Einstellungen den Status abgegebener Zeiträume zurückdrehten. „Nur Kunden“ bricht ab, wenn ein Verweis ins Leere oder auf einen anderen Kunden zeigen würde. |
| 5.5 | **Erledigt (0.28):** Zettel erzeugt die Verfahrensdokumentation vorbefüllt aus Einstellungen und Daten (Einstellungen → Daten und Backup), jedes Jahresarchiv enthält sie. | `src/lib/reports/procedure-doc.ts`, `docs/verfahrensdokumentation.md` (Generator-Ausgabe ohne Daten, per Test verglichen) | Organisatorisches bleibt als Platzhalter oder „[bestätigen: …]“ für den Nutzer. |
| 5.6 | **Steuerlogik ist nicht fachlich geprüft.** | `COMPLIANCE.md` („nach bestem Wissen“) | Vor 1.0 beide Testjahre von einer Steuerberatung gegenrechnen lassen (kostet Geld). |

### Paket 6: Rechnungsseite

Kein Steuer-Gate, aber für 1.0 erwartet.

| Nr. | Lücke | Beleg | Zu tun |
|---|---|---|---|
| 6.1 | **Abschlags- und Schlussrechnungen** fehlen. | kein Treffer im Code | Abschlagsrechnung mit Bezug zum Auftrag, Schlussrechnung mit Abzug der Abschläge, im XML korrekt abgebildet. |
| 6.2 | **Kein Import.** Ohne ihn steigt kein Bestandsnutzer um. | kein Treffer | CSV für Kunden, Lieferanten, Katalog; Übernahme alter Jahre als Belege mit Summen (lexoffice, sevDesk) mindestens als archivierte PDFs plus Eröffnungswerte (offene Posten, Anlagen-Restwerte). |
| 6.3 | **Verzugszinsen sind ein Handeingabefeld.** | `src/routes/ReminderEdit.svelte:450` | Vorschlag aus Basiszinssatz, Verzugstagen und Betrag. |
| 6.4 | **Profile BASIC und EXTENDED werden nicht geprüft.** | `COMPLIANCE.md` | Prüfen oder als „ungeprüft“ aus der Auswahl nehmen. |
| 6.5 | **Englische Oberfläche** fehlt. | README-Roadmap; kein i18n-Paket | Für 1.0 nicht nötig (Zielgruppe deutsch), bewusst danach. |
| 6.6 | **Offene Gestaltungsfragen aus 0.26:** Stempel „Bezahlt“, Belege im dunklen Design, „Exportieren“ in Listen, Anzeige verworfener Entwürfe. | im Konzept zu 0.26 vorgesehen, nicht gebaut | Je Punkt entscheiden oder streichen. |

### Paket 7: Auslieferung und Vertrauen

| Nr. | Lücke | Beleg | Zu tun |
|---|---|---|---|
| 7.1 | **Installer unsigniert** (Windows SmartScreen, macOS nicht notarisiert). Signiert wird nur das Update. | `.github/workflows/build.yml:204` (nur `TAURI_SIGNING_*`) | Windows-Zertifikat und Apple-Entwicklerkonto (kostet Geld), Signieren und Notarisieren im Build. |
| 7.2 | **macOS und Linux brauchen Systempakete** (Pango, Cairo) für WeasyPrint; unter macOS heißt das Homebrew. | `README.md` (Install) | Bibliotheken mitliefern oder Typst dort zum Standard machen (`settings.pdf_renderer`, Standard ist WeasyPrint: `src/lib/sidecar/payload.ts:105`). |
| 7.3 | **Plattformen:** macOS Intel ist abgeschaltet, Linux gibt es nur als `.deb`. | `build.yml:87` bis `:95`, `:201` | Für 1.0 festlegen und in der README sagen, was unterstützt ist. |
| 7.4 | **Keine Tests gegen die laufende App.** Vitest, Pytest und cargo test decken Logik ab; der Rauchtest des eingefrorenen Sidecars schickt nur `ping`. | kein Playwright/WebDriver in `package.json` und `.github/workflows` | Ein durchgehender Lauf je Release: Rechnung ausstellen, PDF, Zahlung, Ausgabe, UStVA, EÜR gegen die gebaute App; jede Sidecar-Methode im Rauchtest. |
| 7.5 | **Keine Anwenderdoku und keine Projektseite.** `docs/` ist technisch. | `docs/`, kein `homepage` in `package.json` | Handbuch für die Abläufe aus Paket 1 bis 4 (auch als Hilfe in der App) und eine Seite mit Download. |
| 7.6 | **Stabilitätsversprechen für 1.0 fehlt.** | – | Festlegen, was ab 1.0 stabil bleibt: Datenbank (nur Vorwärtsmigrationen, Backup älterer Versionen lesbar), Siegelformat, CLI-Ausgabe mit `--json`. |
| 7.7 | **Erledigt:** v0.26.0 ist seit 2026-11-28 stabil veröffentlicht. | `gh release list` | – |

## Was jedes Paket mitziehen muss

Aus `CLAUDE.md`, hier als Prüfliste je Änderung:

- **Migration:** die vier Stellen plus `EXPECTED_SCHEMA` in `cli/zettel.py`.
- **Auditierte Tabellen:** Trigger neu erzeugen (`tools/gen_audit_triggers.py`); bei `invoices`/`invoice_items` die Siegel-Entscheidung.
- **CLI:** Fachlogik spiegeln, Paritätsfälle in `sidecar/tests/fixtures/invoice-parity.json`.
- **Backup:** Voll-Backup und vollständige Wiederherstellung tragen neue Tabellen automatisch; die Teil-Wiederherstellung kennt seit 0.28 nur Kunden (5.4); „Daten löschen“ (`danger.ts`) trägt neue Tabellen nicht automatisch.
- **DATEV-Export:** neue Vorgänge mit Konten (`docs/datev-export.md`).
- **Doku:** `COMPLIANCE.md`, `PRIVACY.md` (sobald Zettel für ELSTER oder Bank ins Netz geht), `docs/verfahrensdokumentation.md`, README.
- **Navigation:** neue Seiten in `src/lib/navigation.ts`, Routen im Lint-Test.
- **Geld:** Cent als Integer, Rundung wie `computeLineTotal`.

## ELSTER

Was die Quellen hergeben:

- **XML-Upload in Mein ELSTER** ist eine offizielle Funktion („Hochladen von Formulardaten“), aber nur für die UStVA und die Mitteilung nach § 146a AO. Hochgeladen wird der Nutzdatenteil ab `Anmeldungssteuern`, Zeichensatz ISO-8859-15. Für USt-Erklärung, EÜR und ZM gibt es das nicht.
- **ERiC** ist eine kostenlose C-Bibliothek der Steuerverwaltung. Der Weg: als Hersteller registrieren, Prüfung durch das Bayerische Landesamt für Steuern, Zugang zum Entwicklerbereich, ERiC laden, Hersteller-ID beantragen.
- **Lizenz (Lizenzvertrag ERiC-Release 44, am 2026-11-30 gelesen und angenommen):** § 4 Abs. 1 erlaubt, ERiC in die eigene Software zu integrieren und „zusammen mit der eigenen Software als einheitliches Produkt“ zu verbreiten; der Installer darf ERiC also mitliefern. Unterlizenzieren und Übertragen sind verboten (§ 4 Abs. 3), ERiC gehört deshalb nicht ins MIT-Repository, und ein Fork braucht eigenen Vertrag und eigene Hersteller-ID. Pflichten (§ 5, § 15): vor der ersten Nutzung das Datenschutzschreiben (Anhang 2) mit bestätigter Kenntnisnahme zeigen, auf die übermittelten Betriebssystemdaten, auf lokal gespeicherte Protokolldateien und auf Datensicherung hinweisen, die Dokumentation befolgen und die Mindestversion halten (Anhebung jedes Jahr im April, neue Steuerjahre im November-Release). Support leistet allein der Hersteller (§ 7). Bei Verstößen kann die Hersteller-ID gesperrt werden (§ 9). Kein „ELSTER“ im Produktnamen, das ELSTER-Logo nur in der Dokumentation (§ 12). Die frühere Test-ID ist gesperrt, schon das Prüfen braucht die eigene.
- **Hersteller:** Der Maintainer ist Hersteller; alle Nutzer der offiziellen Builds senden mit seiner Hersteller-ID, die als Build-Secret in die Builds kommt und nicht im Repository steht. Die ID gilt je Produkt und ist für „Zettel“ beantragt (2026-11-30).
- **Paketgröße:** Das Windows-Paket von ERiC 44 ist entpackt 1,6 GB, fast alles Prüf-Plugins je Steuerart und Jahr. Ausgeliefert werden nur der Kern und die Plugins für UStVA, USt-Erklärung, EÜR und ZM.
- **Der Nutzer braucht** für ERiC ein ELSTER-Konto mit Zertifikatsdatei und PIN; ELSTER Secure reicht nur für das Portal.
- **Ausfüllen im Portal ohne Hersteller-ID:** Haben liefert dafür eine Browser-Erweiterung, die in Mein ELSTER alle vier Formulare (UStVA, USt-Erklärung, Anlage EÜR, Einkommensteuer) über die amtlichen Feldkennungen befüllt und nie selbst klickt oder absendet. Derselbe Weg stünde Zettel offen: Die Ausfüllhilfe aus Stufe 1 liefert die Werte je Feldkennung, eine Erweiterung trägt sie ein.

Plan:

1. **Stufe 1, ohne Abhängigkeit:** UStVA als XML-Datei für den Upload (erledigt in 0.27); für USt-Erklärung, EÜR mit AVEÜR und ZM eine Ausfüllhilfe in der Reihenfolge des Formulars mit Feldkennungen; Abgabevermerk (4.2) für alles. Die Zahlen sind damit vollständig und nachgewiesen, die Jahreserklärungen tippt der Nutzer aber weiter im Portal ein.
   - **Stufe 1b, optional:** eine Browser-Erweiterung, die die Ausfüllhilfe in Mein ELSTER einträgt. Kein Vertrag nötig, aber ein zweites Auslieferungsartefakt, das jedem Formularwechsel folgen muss.
2. **Stufe 2, nach Vertrag und ID:** Direktversand über ERiC aus Rust heraus. ERiC kommt im Installer mit (nur die benötigten Plugins), nie ins Repository. Zuerst UStVA, dann EÜR mit AVEÜR und USt-Erklärung. ERiC 44 gibt es für Windows (x86, x64), Linux (x64, ppc64le), macOS (universal) und AIX.
3. **Abnahme:** Stufe 2 gehört zum 1.0-Gate (entschieden 2026-11-28). Stufe 1 ist der Zwischenstand, mit dem Zettel schon vorher nutzbar abschließt; Stufe 1b entfällt, wenn Stufe 2 steht. Für die ZM ist der Weg über ERiC noch zu prüfen.

## Jährliche Pflege

Sobald Zettel Erklärungen abgibt, ist das ein fester Release-Schritt pro Jahr:

- ESt-Tarif (`src/lib/tax/income.ts:18`, hinterlegt 2024 bis 2026).
- Anlage EÜR und AVEÜR (`EUER_LINE_NUMBERS` in `euer-form.ts:268`, hinterlegt 2025 und 2026; `AVEUR_LINES` in `src/lib/assets/aveur.ts`; der Vordruck erscheint im Spätsommer). Die Fenster der degressiven AfA und der E-Auto-AfA in `src/lib/assets/rules.ts` laufen Ende 2027 aus.
- UStVA- und USt-Erklärungsvordruck (Zeilen in `LINES`, `src/lib/reports/vat-annual.ts`, hinterlegt 2025 und 2026), ZM-Format; für die XML-Datei das neue UStVA-Jahr in `USTVA_XML_YEARS` (`src/lib/elster/ustva-xml.ts`) nach Prüfung gegen dessen Schema (Mein ELSTER bietet das laufende und die drei vorherigen Jahre).
- Pauschalen und Grenzen (`src/lib/flat-rates/rules.ts`, hinterlegt 2025 und 2026), AfA-Regeln.
- ERiC-Mindestversion, KoSIT-Regelwerk.

## Nicht Teil von 1.0

Bilanzierung, GmbH/UG, Lohn, private Einkommensteuererklärung, Gewerbesteuererklärung, Kassenbuch, mitgeliefertes OCR (Tesseract), SMTP-Versand, englische Oberfläche, Server, Live-Bankabruf, OSS-Verfahren für EU-Privatkunden, Investitionsabzugsbetrag. Die Sonderabschreibung nach § 7g ist seit 1.1 drin.

## Server

Ein Server ist nicht falsch, aber er gehört hinter 1.0.

- **Was er bringt:** Belege vom Handy, mehrere Geräte, Lesezugang für die Steuerberatung, Bankabruf und wiederkehrende Vorgänge im Hintergrund.
- **Was er kostet:** Anmeldung, TLS, Updates und Backups eines Dienstes mit Finanzdaten. Er widerspricht dem heutigen Versprechen („kein Server, an den etwas gesendet werden könnte“) und der Regel „Keine Backend-HTTP-Server“.
- **Lage im Code:** Die DB-Schicht ist TypeScript hinter drei Funktionen (`select`, `execute`, `insert` in `src/lib/db/client.ts`) und läuft in den Tests bereits auf `node:sqlite` (`src/lib/db/sqlite-test-db.ts`). Sidecar und Validator sind eigene Prozesse. Die Routen rufen die DB-Schicht aber direkt aus dem WebView auf, und rund 35 Tauri-Commands (Backup, Mandanten, Mail, Dateien) sind für den Desktop geschrieben. Mit einem Server darf die Logik nicht im Browser bleiben.
- **Bis 1.0 offenhalten:** DB-Zugriffe nur über `client.ts`, Fachlogik in `src/lib` statt in Komponenten.
- **Zwischenlösung:** der Eingangsordner (2.5).
- **Danach:** „Zettel Server“ als dieselbe Fachlogik ohne Fenster, für eine Person auf eigenem Rechner oder NAS. Die Desktop-App bleibt der Standard.

## Einordnung gegen Haben

`Speicherstadt/haben` ist das Vergleichsprojekt (Web-App für den eigenen Server, AGPL-3.0, seit Oktober 2026, 851 Sterne am 2026-11-28, nach eigener Angabe Beta). Sein README nennt fast alles aus Paket 1 bis 4 als vorhanden, dazu doppelte Buchführung, Lohn und GmbH; geprüft ist davon nichts. Seine ELSTER-Doku ist die beste öffentliche Beschreibung der Wege und oben verwertet. Code wird nicht übernommen (AGPL gegen MIT). Zettels Unterschied bleibt: Doppelklick statt Docker.

## Braucht den Maintainer

1. **Hersteller-ID abwarten:** Registrierung, Lizenzvertrag ERiC-Release 44 und Antrag auf die Hersteller-ID für „Zettel“ sind erledigt (2026-11-30); die ID kommt per E-Mail. Sie liegt auf dem kritischen Pfad für 1.0: Ohne eigene ID prüft ERiC nicht einmal.
2. **ELSTER-Konto mit Zertifikatsdatei** für Tests (Aktivierung per Brief).
3. **Vertagt:** Zertifikate für Windows und Apple (7.1) und die Gegenrechnung durch eine Steuerberatung (5.6). Beides kostet Geld und muss vor 1.0 entschieden sein.
4. **Zielgruppe** (letzte Arbeitsannahme oben) bestätigen.
## Quellen

- ELSTER-Hilfe „Hochladen von Formulardaten“: https://www.elster.de/eportal/helpGlobal?themaGlobal=ustva_upload
- ELSTER für Entwickler: https://www.elster.de/eportal/infoseite/entwickler
- Steuernummer im ELSTER-Format: BayLfSt, „Prüfung der Steuer- und Steueridentifikationsnummer“ (Stand 02.09.2026), https://download.elster.de/download/schnittstellen/Pruefung_der_Steuer_und_Steueridentifikatsnummer.pdf
- UStVA-Schema und Jahresdokumentation 2023 bis 2026: ERiC-44.3.6.0-Dokumentation.zip (Entwicklerbereich, nicht im Repository)
- Voranmeldungszeitraum, Grenze 9.000 € ab 2025: https://lfst.bayern.de/fileadmin/RESSOURCEN/INFORMATIONEN/Steuerinfos/Steuerarten/Umsatzsteuer/Wissenswertes_zur_Umsatzsteuer_Dez_2024_gesamt.pdf
- Haben, ELSTER einrichten und Abgabewege: https://haben.app/einrichtung-elster.html, https://haben.app/elster-abgabe.html
- Anlage EÜR, § 60 Abs. 4 EStDV: https://www.haufe.de/id/beitrag/gewinnermittlung-nach-estg-238-vordruck-zur-einnahmenueberschussrechnung-anlage-euer-HI12069575.html
- BMF-Schreiben vom 18.3.2025 zur Kleinunternehmerregelung (III C 3 - S 7360/00027/044/105), Abschnitte 19.1 und 19.7 UStAE
- § 19 UStG: https://www.gesetze-im-internet.de/ustg_1980/__19.html
- Kleinunternehmer und Jahreserklärung: https://www.ihk.de/lippe-detmold/hauptnavigation/beraten-und-informieren/steuern/kleinunternehmerregelung-6420918
- § 13b UStG: https://www.gesetze-im-internet.de/ustg_1980/__13b.html, § 18 UStG (Abs. 4a): https://www.gesetze-im-internet.de/ustg_1980/__18.html
- Anlage EÜR 2025 mit Anleitung (BMF-Schreiben vom 29.8.2025), Zeile 57 zu § 13b: https://www.steuerschroeder.de/blog/wp-content/uploads/2025/09/2025-08-29-anlage-EUER-2025.pdf
- Kleinunternehmer und § 13b: https://forum.elster.de/anwenderforum/forum/elster-webanwendungen/mein-elster/365807-umsatzsteuervoranmeldung-mit-„reverse-charge-verfahren“-als-kleinunternehmer
- Zusammenfassende Meldung, Importformat: https://download.elster.de/bop/importsheet/Benutzeranleitung_ZM_Import.pdf
- Degressive AfA 2025 bis 2027: https://www.bundesregierung.de/breg-de/aktuelles/wachstumsbooster-2351752
- Gewerbesteuererklärung, § 25 GewStDV: https://www.gesetze-im-internet.de/gewstdv_1955/__25.html
- GoBD, Datenüberlassung: https://www.lfst.bayern.de/fileadmin/RESSOURCEN/INFORMATIONEN/Steuerinfos/Weitere_Themen/Aussenpruefung/2024-03-11-aenderung-gobd.pdf
