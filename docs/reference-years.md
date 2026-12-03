# Referenzjahre 2025: zwei Testmandanten, von Hand gerechnet

Stand 2026-12-03. Diese Datei ist die Referenz für das 1.0-Kriterium aus `docs/roadmap-1.0.md`: Je ein Testmandant mit Regelbesteuerung (Mandant A) und mit § 19 UStG (Mandant B) schließt das Kalenderjahr 2025 ab, und jede Meldung muss mit den Zahlen hier übereinstimmen. Die Zahlen stammen aus Gesetz, amtlichen Vordrucken und Anleitungen, nicht aus Zettels Code. Maschinenlesbar stehen dieselben Geschäftsvorfälle und Ergebnisse in `src/lib/reference-years/mandant-a.json` und `mandant-b.json`.

Keine Steuerberatung: Wo das Recht oder der Vordruck keine eindeutige Antwort gibt, steht **Annahme:** mit Grund und dem Wert der Gegenposition (in der JSON unter `alternatives`). Ein Abgleich, der dort abweicht, ist eine Entscheidungsfrage, kein Rechenfehler.

## Schema der JSON-Dateien

```text
{
  "mandant": "A" | "B",
  "year": 2025,
  "settings":  { … steuerliche Einstellungen in Klartext … },
  "events":    [ Event, … ],
  "expected": {
    "euerGeneral": { "<Kz>": Schlüsselzahl },          // Allgemeine Angaben (Zeilen 8, 9, 11)
    "euer":        { "<Kz>": Cent },                    // Beträge der Anlage EÜR
    "aveur":       [ { "zeile": n, "kz": "<Kz>", "cents": Cent } ],
    "ustva":       { "Q1".."Q4": { "<Kz>": Euro oder Cent } },
    "vatReturn":   { "<Kz>": Euro oder Cent },          // Umsatzsteuererklärung USt 2 A
    "zm":          { "Q1".."Q4": [ { "country", "vatId", "amountEuro", "kind" } ] },
    "kleinunternehmer": { … }                           // nur Mandant B
  },
  "alternatives": [ { "path", "value", "assumption" } ]
}
```

**Einheiten.** Alles in ganzen Cent, außer den Feldern, die der Vordruck in vollen Euro führt: die Bemessungsgrundlagen der Voranmeldung und der Umsatzsteuererklärung (in den Daten: `81`, `86`, `21`, `46`, `48`, `177`, `275`, `721`, `846`, `236`) und `amountEuro` der ZM. `euerGeneral` enthält Schlüsselzahlen (z. B. Einkunftsart 3).

**Schlüssel.**
- `"<Kz>"` ist die Kennzahl des Vordrucks. Felder ohne Kennzahl heißen `"zeileNN"` (Zeile des Vordrucks) oder, für die Steuerspalte neben einer Bemessungsgrundlage ohne eigene Kennzahl, `"<Kz>_steuer"` (z. B. `81_steuer`).
- Die Anlage EÜR 2025 vergibt vier Kennzahlen doppelt: 103 (Zeile 8 Einkunftsart, Zeile 16 Betriebseinnahmen), 111 (Zeile 10 Betrieb beendet, Zeile 12 Betriebseinnahmen als Kleinunternehmer), 120 (Zeile 11 Grundstücke, Zeile 103 Auflösung von Rücklagen) und 123 (Zeile 87 Gewinnzuschlag, Zeile 107 Einlagen). In `euerGeneral` stehen die Zeilen 8, 9 und 11, in `euer` die Beträge: `103` ist Zeile 16, `111` ist Zeile 12, `123` ist Zeile 107. Die Zeilen 10, 87 und 103 bleiben bei beiden Mandanten leer.
- Ein fehlender Schlüssel heißt: Feld bleibt leer. Die Anleitungen verlangen, nicht betroffene Felder nicht auszufüllen, auch nicht mit 0 ([EÜR] Einleitung, [USt 1 A] „So werden die Vordrucke ausgefüllt“). Ausnahmen sind die Felder, die der Vordruck „in jedem Fall“ verlangt (Kz 83, Kz 816, Kz 820); sie stehen auch mit 0 da.
- `ustva` nennt nur Quartale, für die eine Voranmeldung abzugeben ist; `zm` nur Quartale mit meldepflichtigen Umsätzen.
- `alternatives[].path` zeigt auf ein Feld in `expected` (`*` für alle Quartale); `value` ist der Wert bei der anderen Lesart oder `null`, wenn die Lesart mehrere Felder ändert (dann nennt `assumption` sie alle).

**Events.** Gemeinsam: `id` (wie in den Tabellen unten), `kind`, optional `note`. Datumsangaben als `YYYY-MM-DD`. Die Feldnamen folgen den Spalten in `src/lib/db/schema.ts`, wo es eine gibt.

| `kind` | Felder |
|---|---|
| `invoice` | `number`, `issueDate`, `deliveryDate` oder `servicePeriod {start, end}`, `customer {name, country, vatId?}`, `reverseCharge` (`none` / `intra_eu`), `supplyKind`, `kleinunternehmer?`, `items [{description, quantity, unitPriceCent, vatRate}]`, `netCent`, `vatCent`, `grossCent`, `payments [{date, amountCent}]` |
| `credit_note` | wie `invoice`, dazu `correctsEventId`; Beträge und Erstattung negativ (Vorzeichen der Belegsumme) |
| `expense` | `issueDate`, `vendor {name, country}`, `reverseCharge`, `supplyKind`, `items [{…, euerKz, restriction?, reverseChargeRate?}]`, Summen, `payments`, optional `discount {date, amountCent}` (erhaltener Skonto, brutto) und `asset {name, group, method, acquiredOn, costCent, includedVatCent, usefulLifeYears}` |
| `transaction` | `type` (wie `transactions.kind`), `paidAt`, `amountCent` (brutto, positiv), `taxType`, `periodYear`, `periodQuarter`, `booksInPriorYear` (10-Tage-Regel), optional `paidFromPrivateAccount` |
| `flat_rate` | `type` (wie `flat_rates.type`), `entryDate`, `quantity` (Tage, Anzahl oder km), `amountCent` |

`items[].euerKz` ist die Kennzahl, in die der Betrag nach Vordruck gehört: `AV` heißt Anlagegut (Abschreibung über das Anlageverzeichnis), `175/165` heißt Bewirtung (70 % in Kz 175, 30 % in Kz 165). `restriction` markiert Bewirtung (`bewirtung`) und Geschenke über 50 € (`gift_over_50`). `reverseChargeRate` ist der Steuersatz eines § 13b-Bezugs oder innergemeinschaftlichen Erwerbs (19 oder 7); fehlt er, gilt 19. In Zettel entspricht das der Wahl einer Ausgabenkategorie, deren EÜR-Zeile diese Kennzahl ist.

## Quellen

| Kürzel | Quelle |
|---|---|
| [EÜR] | BMF-Schreiben vom 29.08.2025, IV C 6 - S 2142/00023/010/001: Vordruck Anlage EÜR 2025, Anlage AVEÜR 2025 und „Anleitung zur Anlage EÜR 2025“ (Version 1.9.1.1), bundesfinanzministerium.de. Zeilen und Kennzahlen sind am Vordruck abgelesen. |
| [USt 1 A] | Vordruck „Umsatzsteuer-Voranmeldung 2025“ (USt 1 A, Stand Dezember 2024) und „Anleitung zur Umsatzsteuer-Voranmeldung 2025“ (USt 1 E); gelesen in der Kopie der IHK Nordschwarzwald, weil die BMF-Adresse nicht mehr erreichbar war. |
| [USt 2 A] | Vordruck „Umsatzsteuererklärung 2025“ (USt 2 A) und Anleitung USt 2 E, BMF-Schreiben vom 09.12.2024, III C 3 - S 7344/19/10002 :007; gelesen in einer Kopie des BMF-Schreibens samt Anlagen (umsatzsteuer-erklaerung.taxpool.net), weil die BMF-Adresse nicht mehr erreichbar war. |
| [UStG] | §§ 13b, 15, 17, 18, 18a, 18b, 19, 20 UStG in der Fassung für 2025 (gesetze-im-internet.de). |
| [EStG] | §§ 7, 9b, 11 EStG (gesetze-im-internet.de); § 4 Abs. 5 EStG über die Anleitung [EÜR]. |

## Rechenregeln, die für beide Mandanten gelten

1. **Bemessungsgrundlagen in vollen Euro.** Die Anleitungen sagen: „Bemessungsgrundlagen sind stets Nettobeträge (ohne Umsatzsteuer), die in vollen Euro (ohne Centbeträge) anzugeben sind“ ([USt 1 A] Zeilen 13 bis 16, gleichlautend [USt 2 A] Zeilen 22 bis 31). **Annahme:** „Ohne Centbeträge“ heißt, die Cent fallen weg (3.587,50 € → 3.587), weil der Wortlaut nur das Weglassen nennt und keine Rundung. Gegenposition: kaufmännisch runden (3.587,50 € → 3.588); das ändert bei Mandant A Q1 (Kz 81 3.588, Kz 83 659,32), Q3 (Kz 86 383, Kz 83 226,12) und die Jahreserklärung (Kz 177 12.641, Kz 816 1.799,95, Kz 820 0,00), Werte unter `alternatives`. Bei Mandant B ändert sich nichts. Abgeschnitten wird die Summe des Zeitraums, nicht jeder Beleg. Steuer- und Vorsteuerbeträge stehen mit Cent ([USt 1 A] S. 1, [USt 2 A] S. 1).
2. **Steuer zu Kz 81 und 86 (und 177, 275).** Der Vordruck gibt der Steuerspalte dieser Zeilen keine eigene Kennzahl, anders als 36, 47, 85 oder 98. **Annahme:** Die Steuer ist Steuersatz × volle Euro der Bemessungsgrundlage (Q1: 3.587 × 19 % = 681,53 €), so wie sie aus der übermittelten Bemessungsgrundlage folgt. Gegenposition: Summe der in den Belegen ausgewiesenen Steuer (Q1: 681,63 €; § 14c Abs. 1 UStG lässt ausgewiesene Steuer geschuldet sein). Die Werte der Gegenposition stehen in den `alternatives` von Mandant A.
3. **Umsatzsteuer je Rechnung kaufmännisch auf Cent gerundet**, Vorsteuer ist die in der einzelnen Eingangsrechnung ausgewiesene Steuer (§ 15 Abs. 1 Satz 1 Nr. 1 UStG: „die gesetzlich geschuldete Steuer“ aus einer Rechnung nach §§ 14, 14a). Drei Monatsrechnungen zu je 6,38 € Vorsteuer ergeben 19,14 €, nicht 19 % von 100,80 € = 19,15 €.
4. **Ist-Versteuerung (Mandant A):** Die Umsatzsteuer auf eigene Umsätze entsteht mit Ablauf des Voranmeldungszeitraums der Vereinnahmung (§ 13 Abs. 1 Nr. 1 Buchst. b, § 20 UStG). Aus einer Zahlung wird die Steuer mit Satz/(100 + Satz) herausgerechnet und auf Cent gerundet, der Rest ist Entgelt. Die Vorsteuer hängt nicht an der Zahlung, sondern an Leistung und Rechnung (§ 15 Abs. 1 Satz 1 Nr. 1 UStG). Kz 21 und die ZM folgen der Ausführung der Leistung (§ 18b Satz 3, § 18a Abs. 8 UStG), nicht der Zahlung.
5. **Anlage EÜR nach Zu- und Abfluss** (§ 11 EStG, [EÜR] „Betriebseinnahmen sind grundsätzlich im Zeitpunkt des Zuflusses zu erfassen“). Ausgaben netto, Vorsteuer im Zahlungsjahr in Kz 185; ohne Vorsteuerabzug brutto ([EÜR] Zeilen 24 bis 75 und Zeile 57).
6. **Summe der Betriebsausgaben (Kz 199)** enthält in den Zeilen 62 bis 67 nur die Spalte „abziehbar“; die Spalte „nicht abziehbar“ wird nachrichtlich angegeben. So ist der Vordruck gebaut: Die Übertragssumme läuft in der rechten Spalte ([EÜR] Vordruck S. 3, Anleitung zu Zeilen 62 bis 67).
7. **AfA linear und monatsgenau:** Im Anschaffungsjahr ein Zwölftel weniger „für jeden vollen Monat, der dem Monat der Anschaffung … vorangeht“ (§ 7 Abs. 1 Satz 4 EStG); der Anschaffungsmonat zählt also mit. Beide Anlagegüter sind so gewählt, dass die AfA glatt aufgeht; eine Rundungsregel für AfA-Cent gibt es nicht und wird hier nicht gebraucht.

## Mandant A: Regelbesteuerung, Ist-Versteuerung

**Sachverhalt.** Diplom-Informatiker, beratend und als Fachautor tätig; das Finanzamt erkennt die Tätigkeit als freiberuflich an (Einkünfte aus selbständiger Arbeit, § 18 Abs. 1 Nr. 1 EStG: schriftstellerisch und ingenieurähnlich; Anlage EÜR Zeile 8: 3). Gesamtumsatz 2024 38.000 € (über 25.000 €, also keine Kleinunternehmerregelung), Umsatzsteuer 2024 2.950 €. Daraus: Voranmeldungszeitraum ist das Kalendervierteljahr (§ 18 Abs. 2 Satz 1 und 2 UStG: monatlich erst über 9.000 €). Das Finanzamt hat die Besteuerung nach vereinnahmten Entgelten gestattet (§ 20 Satz 1 Nr. 1 und Nr. 3 UStG). Keine Dauerfristverlängerung. USt-IdNr. DE123456788 (Prüfziffer gültig, fiktiv).

**Zettel-Einstellungen.** Rechtsform Freiberufler; Kleinunternehmer: nein, von Anfang an; Versteuerung nach vereinnahmten Entgelten (`vat_accounting = cash`); Voranmeldung vierteljährlich; Dauerfristverlängerung aus.

### Geschäftsvorfälle

Beträge in Euro. Bei Rechnungen „netto / USt / brutto“; die Zahlungen sind Bruttobeträge.

| Nr. | Datum | Vorgang | Gegenüber | Netto | Satz | USt | Brutto | Zahlung(en) | Zettel-Eingabe |
|---|---|---|---|---:|---:|---:|---:|---|---|
| A-01 | 12.12.2024 | Rechnung RE-2024-0012, Beratung November 2024 | Müller Maschinenbau GmbH | 2.400,00 | 19 % | 456,00 | 2.856,00 | 14.01.2025 voll | Rechnung mit Datum 2024 ausstellen, Zahlung 14.01.2025 |
| A-02 | 10.02.2025 | Rechnung, 12,5 h × 95,00 | Müller Maschinenbau GmbH | 1.187,50 | 19 % | 225,63 | 1.413,13 | 03.03.2025 voll | Menge 12,5; USt 225,625 → 225,63 |
| A-03 | 20.03.2025 | Rechnung, Fachartikel mit Einräumung der Nutzungsrechte (§ 12 Abs. 2 Nr. 7 Buchst. c UStG) | Fachverlag Brandt KG | 850,00 | 7 % | 59,50 | 909,50 | 15.04.2025: 500,00; 10.07.2025: 409,50 | zwei Zahlungen, Status zwischendurch teilbezahlt |
| A-04 | 02.06.2025 | Rechnung, Architekturberatung (remote) 3 Tage × 1.050,00, Leistungszeitraum 01.–31.05.2025; Ort der Leistung beim Empfänger in Österreich (§ 3a Abs. 2 UStG) | Alpenblick Software GmbH, AT, ATU12345675 | 3.150,00 | RC | 0,00 | 3.150,00 | 08.07.2025 voll | Reverse Charge EU (`intra_eu`), sonstige Leistung, Leistungszeitraum Mai |
| A-05 | 12.05.2025 | Rechnung, Entwicklung Schnittstelle | Nordlicht Logistik GmbH | 2.000,00 | 19 % | 380,00 | 2.380,00 | 30.05.2025 voll | |
| A-06 | 21.07.2025 | Rechnung, 22 h × 120,00 | Nordlicht Logistik GmbH | 2.640,00 | 19 % | 501,60 | 3.141,60 | 04.08.2025 voll | |
| A-07 | 05.08.2025 | Stornorechnung zu A-05 über einen Teil (Teilstorno) | Nordlicht Logistik GmbH | −500,00 | 19 % | −95,00 | −595,00 | Erstattung 12.08.2025: 595,00 | Stornorechnung aus A-05, Position auf −500,00 netto; Erstattung als Zahlung auf die Stornorechnung |
| A-08 | 15.09.2025 | Rechnung, 7,25 h × 98,40 | Müller Maschinenbau GmbH | 713,40 | 19 % | 135,55 | 848,95 | 02.10.2025 voll | USt 135,546 → 135,55 |
| A-09 | 03.11.2025 | Rechnung, Migration Festpreis | Nordlicht Logistik GmbH | 4.200,00 | 19 % | 798,00 | 4.998,00 | 20.11.2025 voll | |
| A-10 | 15.12.2025 | Rechnung, Beratung Dezember 2025 | Müller Maschinenbau GmbH | 1.500,00 | 19 % | 285,00 | 1.785,00 | 12.01.2026 voll | zählt 2025 nirgends |
| A-11 | 05.01.2025 | Mobilfunk Januar | Funknetz AG | 33,60 | 19 % | 6,38 | 39,98 | 05.01.2025 | Ausgabe, EÜR-Zeile 43 (Kz 280) |
| A-12 | 05.02.2025 | Mobilfunk Februar | Funknetz AG | 33,60 | 19 % | 6,38 | 39,98 | 05.02.2025 | wie A-11 |
| A-13 | 05.03.2025 | Mobilfunk März | Funknetz AG | 33,60 | 19 % | 6,38 | 39,98 | 05.03.2025 | wie A-11 |
| A-14 | 18.02.2025 | Fachbuch | Fachbuchhandlung Lehmann | 46,64 | 7 % | 3,26 | 49,90 | 18.02.2025 | EÜR-Zeile 51 (Kz 229) |
| A-15 | 10.03.2025 | Jahreslizenz Monitoring-Software 2025, im Voraus bezahlt | CloudTools Ltd., Dublin, IE | 360,00 | § 13b | – | 360,00 | 10.03.2025 | Ausgabe mit Reverse Charge aus der EU, Leistung (`services`), EÜR-Zeile 50 (Kz 228) |
| A-16 | 24.04.2025 | Bewirtung von Geschäftspartnern, angemessen, Bewirtungsbeleg mit Anlass und Teilnehmern | Restaurant Seeblick | 85,50 | 19 % | 16,25 | 101,75 | 24.04.2025 | Kategorie Bewirtung |
| A-17 | 14.05.2025 | Notebook | Technikhaus Schmidt | 1.845,00 | 19 % | 350,55 | 2.195,55 | 14.05.2025 | Kategorie Anlagegut; Anlage: Büroausstattung, linear, 3 Jahre, angeschafft 14.05.2025, Kosten 1.845,00 |
| A-18 | 19.08.2025 | Bürostuhl | Büromöbel Krause | 699,00 | 19 % | 132,81 | 831,81 | 19.08.2025 | GWG (Sofortabschreibung), EÜR-Zeile 36 (Kz 132) |
| A-19 | 03.09.2025 | Werbeflyer | Druckerei Weber | 400,00 | 19 % | 76,00 | 476,00 | 08.09.2025: 466,48; Rest 9,52 als Skonto am 08.09.2025 | Zahlung 466,48, dann Skonto auf den Rest; EÜR-Zeile 54 (Kz 224) |
| A-20 | 16.10.2025 | Hotel Hamburg 15./16.10., ohne Frühstück | Hotel am Hafen | 112,15 | 7 % | 7,85 | 120,00 | 16.10.2025 | EÜR-Zeile 44 (Kz 221) |
| A-21 | 04.12.2025 | Präsentkorb für einen Kunden, Empfänger notiert | Weinhandlung Vogel | 75,00 | 19 % | 14,25 | 89,25 | 04.12.2025 | Kategorie Geschenke über 50 € |
| A-22 | 18.12.2025 | Steuerberatung, Leistung Dezember 2025 | Steuerbüro Hansen | 300,00 | 19 % | 57,00 | 357,00 | 08.01.2026 | EÜR-Zeile 46 (Kz 194); Zahlung erst 2026 |
| A-23 | 08.01.2025 | USt-Vorauszahlung Q4/2024 (fällig Fr 10.01.2025) | Finanzamt | | | | 612,40 | 08.01.2025 | Vorgang Steuerzahlung, USt, 2024 Q4, „in der Anlage EÜR des Vorjahres zählen“ an |
| A-24 | 10.04.2025 | USt-Vorauszahlung Q1/2025 | Finanzamt | | | | 659,13 | 10.04.2025 | Steuerzahlung, USt, 2025 Q1 |
| A-25 | 17.06.2025 | USt-Erstattung aus der Jahreserklärung 2024 | Finanzamt | | | | 84,30 | 17.06.2025 | Steuererstattung, USt, Jahr 2024 |
| A-26 | 10.07.2025 | USt-Vorauszahlung Q2/2025 | Finanzamt | | | | 45,89 | 10.07.2025 | Steuerzahlung, USt, 2025 Q2 |
| A-27 | 10.10.2025 | USt-Vorauszahlung Q3/2025 | Finanzamt | | | | 226,05 | 10.10.2025 | Steuerzahlung, USt, 2025 Q3 |
| A-28 | 12.01.2026 | USt-Vorauszahlung Q4/2025 (fällig Mo 12.01.2026, weil der 10.01.2026 ein Samstag ist, § 108 Abs. 3 AO) | Finanzamt | | | | 868,62 | 12.01.2026 | Steuerzahlung, USt, 2025 Q4, Vorjahres-Schalter aus |
| A-29 | 31.03.2025 | Privatentnahme | – | | | | 1.500,00 | 31.03.2025 | Vorgang Privatentnahme, Bank |
| A-30 | 01.07.2025 | Privateinlage | – | | | | 800,00 | 01.07.2025 | Vorgang Privateinlage, Bank |
| A-31–A-34 | 10.03., 10.06., 10.09., 10.12.2025 | ESt-Vorauszahlungen je 450,00, vom privaten Girokonto | Finanzamt | | | | 4 × 450,00 | jeweils am Termin | Steuerzahlung, ESt (nur für die Rücklage) |
| A-35 | 31.12.2025 | Tagespauschale, 180 Tage überwiegend in der Wohnung gearbeitet, kein Arbeitszimmer | – | | | | 1.080,00 | – | Pauschale `home_office_day`, 180 Tage |
| A-36 | 05.06.2025 | Verpflegung, Tagesreise Leipzig über 8 Stunden (Bahnticket zahlt der Kunde) | – | | | | 14,00 | – | Pauschale `meals_partial` (14 €), 1 Tag |
| A-37 | 16.10.2025 | Verpflegung, Reise Hamburg, An- und Abreisetag | – | | | | 28,00 | – | Pauschale `meals_partial` (14 €), 2 Tage |
| A-38 | 16.10.2025 | Fahrten mit dem Privatwagen, Hamburg hin und zurück 580 km | – | | | | 174,00 | – | Pauschale `private_car_trips`, 580 km |

Zum Sachverhalt gehören außerdem: A-17 wird linear über die Nutzungsdauer von 3 Jahren abgeschrieben; die Nutzungsdauer von einem Jahr für Computerhardware ist ein Wahlrecht („kann“, [EÜR] Zeilen 31 bis 33, BMF-Schreiben vom 22.02.2022) und wird nicht ausgeübt. Die Bewirtung A-16 erfüllt die Nachweise aus [EÜR] Zeile 63 (Anlass, Teilnehmer, maschineller Beleg). Für das Geschenk A-21 sind die Anschaffungskosten 75,00 € netto, also über der Freigrenze von 50 € ([EÜR] Zeile 62).

### Anlage EÜR 2025

Allgemeine Angaben: Zeile 8 Einkunftsart Kz 103 = 3 (selbständige Arbeit), Zeile 9 Betriebsinhaber Kz 104 = 1 (steuerpflichtige Person; [EÜR] Zeile 9: „Grundsätzlich ist hier der Wert ‚1‘ einzutragen“), Zeile 11 Kz 120 = 2 (keine Grundstücke entnommen oder veräußert).

| Zeile | Kz | Betrag | Herleitung | Quelle |
|---:|---:|---:|---|---|
| 15 | 112 | 13.490,90 | vereinnahmte Entgelte 2025: A-01 2.400,00 + A-02 1.187,50 + A-03 467,29 + 382,71 + A-05 2.000,00 − A-07 500,00 + A-06 2.640,00 + A-08 713,40 + A-09 4.200,00 | [EÜR] Zeile 15; § 11 Abs. 1 EStG |
| 16 | 103 | 3.150,00 | A-04, Zahlung 08.07.2025 (Leistungsempfänger schuldet die Steuer) | [EÜR] Zeile 16 |
| 17 | 140 | 2.461,28 | vereinnahmte USt: 456,00 + 225,63 + 32,71 + 26,79 + 380,00 − 95,00 + 501,60 + 135,55 + 798,00 | [EÜR] Zeile 17 |
| 18 | 141 | 84,30 | A-25 | [EÜR] Zeile 18 |
| 23 | 159 | 19.186,48 | 13.490,90 + 3.150,00 + 2.461,28 + 84,30 | Vordruck |
| 33 | 130 | 410,00 | AfA Notebook, aus AVEÜR Zeile 63 (siehe unten) | [EÜR] Zeile 33 |
| 36 | 132 | 699,00 | A-18, netto ≤ 800 € | [EÜR] Zeile 36, § 6 Abs. 2 EStG |
| 43 | 280 | 100,80 | A-11 bis A-13: 3 × 33,60 | [EÜR] Zeile 43 |
| 44 | 221 | 112,15 | A-20 | [EÜR] Zeile 44 |
| 50 | 228 | 360,00 | A-15 (netto, keine Vorsteuer, siehe Annahme A3) | [EÜR] Zeile 50 |
| 51 | 229 | 46,64 | A-14 | [EÜR] Zeile 51 |
| 54 | 224 | 392,00 | A-19: gezahlt 466,48 − Vorsteuer 74,48 | [EÜR] Zeile 54 |
| 57 | 185 | 604,34 | gezahlte Vorsteuer 2025: 3 × 6,38 + 3,26 + 16,25 + 350,55 + 132,81 + 74,48 + 7,85; ohne A-15 (§ 13b), A-21 (nicht abziehbar), A-22 (2026 gezahlt) | [EÜR] Zeile 57 |
| 58 | 186 | 931,07 | A-24 659,13 + A-26 45,89 + A-27 226,05; A-23 gehört zu 2024, A-28 zu 2026 (10-Tage-Regel, unten) | [EÜR] Zeile 58; § 11 Abs. 2 Satz 2 EStG |
| 62 | 164 | 89,25 | A-21 brutto, nicht abziehbar | [EÜR] Einleitung zu Zeilen 24 bis 75 und Zeile 62; § 15 Abs. 1a UStG |
| 63 | 165 | 25,65 | A-16: 30 % von 85,50 (nicht abziehbar) | [EÜR] Zeile 63 |
| 63 | 175 | 59,85 | A-16: 70 % von 85,50 | [EÜR] Zeile 63 |
| 64 | 171 | 42,00 | A-36 und A-37: 3 × 14 € | [EÜR] Zeile 64 |
| 66 | 163 | 1.080,00 | A-35: 180 × 6 €, unter dem Höchstbetrag 1.260 € | [EÜR] Zeile 66 |
| 71 | 147 | 174,00 | A-38: 580 km × 0,30 € | [EÜR] Zeilen 68 bis 73 |
| 75 | 199 | 5.011,85 | 410,00 + 699,00 + 100,80 + 112,15 + 360,00 + 46,64 + 392,00 + 604,34 + 931,07 + 59,85 + 42,00 + 1.080,00 + 174,00 (ohne die Spalte „nicht abziehbar“) | Vordruck |
| 92 | 290 | 14.174,63 | 19.186,48 − 5.011,85 (Zeilen 78 bis 91 leer) | Vordruck |
| 95 | 293 | 14.174,63 | wie Zeile 92 | Vordruck |
| 97 | 219 | 14.174,63 | kein Hinzurechnungsbetrag nach § 4 Abs. 4a EStG (keine Schuldzinsen) | Vordruck |
| 106 | 122 | 1.500,00 | A-29 | [EÜR] Zeilen 55/56 („Entnahmen und Einlagen … in den Zeilen 106 und 107“) |
| 107 | 123 | 974,00 | A-30 800,00 + Nutzungseinlage Privatwagen A-38 174,00 (Annahme A4) | Vordruck Zeilen 71 und 107 |

Nicht in der EÜR 2025: A-10 und A-22 (Zahlung 2026), die Anschaffungskosten von A-17 (nur über die AfA), A-23 (gehört nach § 11 Abs. 2 Satz 2 EStG zu 2024: fällig am Freitag, 10.01.2025, gezahlt am 08.01.2025, also innerhalb von zehn Tagen; [EÜR] Zeile 58 mit Beispiel), A-28 (gezahlt am 12.01.2026, also nach dem 10. Januar: gehört zu 2026, gleich wie man die Verschiebung des Fälligkeitstags auf Montag wertet), A-31 bis A-34 (Einkommensteuer ist keine Betriebsausgabe, § 12 Nr. 3 EStG; vom Privatkonto gezahlt, also auch keine Entnahme, Annahme A5).

### Anlage AVEÜR 2025

Nur das Notebook A-17. Der Bürostuhl A-18 fehlt, weil GWG nicht in die AVEÜR gehören ([EÜR] Zeile 36: „In der Anlage AVEÜR erfolgt keine Eintragung der GWG“).

AfA: 1.845,00 € / 3 Jahre × 8/12 (Mai bis Dezember, § 7 Abs. 1 Satz 4 EStG) = 410,00 €.

| Zeile | Kz | Betrag | Inhalt |
|---:|---:|---:|---|
| 50 | 412 | 1.845,00 | Büroausstattung: Summe Zugänge (Annahme A6) |
| 52 | 414 | 410,00 | AfA |
| 54 | 416 | 1.435,00 | Buchwert am Ende |
| 63 | 490 | 410,00 | Summe AfA aller beweglichen Wirtschaftsgüter → Anlage EÜR Zeile 33 |

Zeile 48 (Kz 410, Summe Anschaffungskosten) und Zeile 49 (Kz 411, Buchwert zu Beginn) bleiben leer: Beide nennen nur Wirtschaftsgüter, die zu Beginn des Jahres vorhanden waren, und am 01.01.2025 gab es kein Anlagegut. Die Anleitung zur Anlage AVEÜR: „In den jeweiligen Zeilen ‚Summe Anschaffungs-/Herstellungskosten/Einlagewerte‘ sind die historischen Anschaffungs-/Herstellungskosten bzw. Einlagewerte der zu Beginn des Gewinnermittlungszeitraums vorhandenen Wirtschaftsgüter … einzutragen.“ und „In den jeweiligen Zeilen ‚Summe Zugänge‘ sind die im laufenden Wj. angeschafften/hergestellten/eingelegten Wirtschaftsgüter mit den Anschaffungs-/Herstellungskosten oder den Einlagewerten … einzutragen.“ ([EÜR]). Ein 2025 gekauftes Gut steht also nur unter „Zugänge“; Kz 410 nennt es erst ab der AVEÜR 2026.

### Umsatzsteuer-Voranmeldungen 2025

Bemessungsgrundlagen in vollen Euro, Steuer in Euro und Cent. „Zeile 37“ ist die Summe der Umsatzsteuer, „Zeile 45“ der verbleibende Betrag, Kz 83 die Vorauszahlung (Zeile 50).

**Q1** (Zahlung A-24 am 10.04.2025)

| Kz | Wert | Herleitung |
|---:|---:|---|
| 81 | 3.587 | vereinnahmt zu 19 %: A-01 2.400,00 + A-02 1.187,50 = 3.587,50 |
| Steuer zu 81 | 681,53 | 3.587 × 19 % (Belege: 456,00 + 225,63 = 681,63; Annahme A1) |
| 46 | 360 | A-15: im Voraus bezahlt, Steuer entsteht mit Ablauf des Zahlungs-Voranmeldungszeitraums (§ 13b Abs. 4 Satz 2 UStG) |
| 47 | 68,40 | 360 × 19 % |
| 66 | 22,40 | A-11 bis A-13: 3 × 6,38 + A-14 3,26 |
| 67 | 68,40 | Vorsteuer aus § 13b (§ 15 Abs. 1 Satz 1 Nr. 4 UStG) |
| Zeile 37 | 749,93 | 681,53 + 68,40 |
| Zeile 45 | 659,13 | 749,93 − 22,40 − 68,40 |
| 83 | 659,13 | |

**Q2** (Zahlung A-26 am 10.07.2025)

| Kz | Wert | Herleitung |
|---:|---:|---|
| 81 | 2.000 | A-05 (vereinnahmt 30.05.2025) |
| Steuer zu 81 | 380,00 | 2.000 × 19 % |
| 86 | 467 | A-03 Teilzahlung 500,00: USt 500,00 × 7/107 = 32,71, Entgelt 467,29 |
| Steuer zu 86 | 32,69 | 467 × 7 % (Beleg: 32,71; Annahme A1) |
| 21 | 3.150 | A-04, ausgeführt im Mai (§ 18b Satz 3 UStG); die Zahlung im Juli ändert daran nichts |
| 66 | 366,80 | A-16 16,25 + A-17 350,55 |
| Zeile 37 | 412,69 | 380,00 + 32,69 |
| Zeile 45 | 45,89 | 412,69 − 366,80 |
| 83 | 45,89 | |

**Q3** (Zahlung A-27 am 10.10.2025)

| Kz | Wert | Herleitung |
|---:|---:|---|
| 81 | 2.140 | A-06 2.640,00 − A-07 500,00 (Erstattung am 12.08.2025; Minderung im Zeitraum der Änderung, § 17 Abs. 1 Satz 1 und 7 UStG) |
| Steuer zu 81 | 406,60 | 2.140 × 19 % (Belege: 501,60 − 95,00 = 406,60) |
| 86 | 382 | A-03 Restzahlung 409,50: USt 26,79, Entgelt 382,71 |
| Steuer zu 86 | 26,74 | 382 × 7 % (Beleg: 26,79) |
| 66 | 207,29 | A-18 132,81 + A-19 76,00 − Skonto-Berichtigung 1,52 (9,52 × 19/119; § 17 Abs. 1 Satz 2 UStG) |
| Zeile 37 | 433,34 | 406,60 + 26,74 |
| Zeile 45 | 226,05 | 433,34 − 207,29 |
| 83 | 226,05 | |

**Q4** (Zahlung A-28 am 12.01.2026)

| Kz | Wert | Herleitung |
|---:|---:|---|
| 81 | 4.913 | A-08 713,40 (vereinnahmt 02.10.) + A-09 4.200,00 = 4.913,40; A-10 erst 2026 vereinnahmt |
| Steuer zu 81 | 933,47 | 4.913 × 19 % (Belege: 135,55 + 798,00 = 933,55) |
| 66 | 64,85 | A-20 7,85 + A-22 57,00 (Rechnung und Leistung im Dezember; dass erst 2026 gezahlt wird, ist für die Vorsteuer ohne Belang, § 15 Abs. 1 Satz 1 Nr. 1 UStG); A-21 nicht (§ 15 Abs. 1a UStG) |
| Zeile 37 | 933,47 | |
| Zeile 45 | 868,62 | 933,47 − 64,85 |
| 83 | 868,62 | |

Kz 50 und 37 (Minderungen nach § 17 Abs. 2 Nr. 1 UStG) bleiben leer: Sie gelten nur für uneinbringliche Entgelte ([USt 1 A] Zeilen 51 und 52), nicht für Storno oder Skonto.

### Umsatzsteuererklärung 2025 (USt 2 A)

Die Bemessungsgrundlagen werden für das Jahr einmal abgeschnitten, nicht als Summe der abgeschnittenen Quartale. Deshalb weicht die Jahressteuer um wenige Cent von den Voranmeldungen ab.

| Zeile | Kz | Wert | Herleitung |
|---:|---:|---:|---|
| 19 | 133 | 2 | Besteuerung nach vereinnahmten Entgelten ([USt 2 A] Zeile 19) |
| 22 | 177 | 12.640 | 3.587,50 + 2.000,00 + 2.140,00 + 4.913,40 = 12.640,90 |
| 22 | Steuer | 2.401,60 | 12.640 × 19 % |
| 25 | 275 | 850 | 467,29 + 382,71 = 850,00 |
| 25 | Steuer | 59,50 | 850 × 7 % (Voranmeldungen zusammen: 32,69 + 26,74 = 59,43) |
| 37 | – | 2.461,10 | Summe der Steuer |
| 65 | 846 | 360 | A-15 |
| 65 | 847 | 68,40 | |
| 68 | – | 68,40 | Summe der Steuer aus § 13b (Kz 847 + 874 + 878; 874 und 878 leer), zu übertragen in Zeile 107 |
| 74 | 721 | 3.150 | A-04 |
| 79 | 320 | 661,34 | Vorsteuer der vier Quartale: 22,40 + 366,80 + 207,29 + 64,85 |
| 83 | 467 | 68,40 | |
| 87 | – | 729,74 | 661,34 + 68,40 |
| 103 | – | 2.461,10 | aus Zeile 37 |
| 107 | – | 68,40 | aus Zeile 68 |
| 108 | – | 2.529,50 | Zwischensumme |
| 109 | – | 729,74 | aus Zeile 87 |
| 111 | – | 1.799,76 | 2.529,50 − 729,74 |
| 116 | – | 1.799,76 | Umsatzsteuer |
| 118 | 816 | 1.799,76 | verbleibende Umsatzsteuer |
| 119 | – | 1.799,69 | Vorauszahlungssoll: 659,13 + 45,89 + 226,05 + 868,62 (angemeldet, gleich ob schon gezahlt, [USt 2 A] Zeilen 118 bis 120) |
| 120 | 820 | 0,07 | Abschlusszahlung 1.799,76 − 1.799,69; das ist die 7-%-Differenz 59,50 − 59,43 |

### Zusammenfassende Meldung 2025

Nur Q2 (Meldezeitraum Kalendervierteljahr für sonstige Leistungen, § 18a Abs. 2 Satz 1 UStG; Angaben im Meldezeitraum der Ausführung, § 18a Abs. 8 UStG):

| Quartal | Länderkennzeichen | USt-IdNr. | Summe der Bemessungsgrundlagen (volle Euro) | Art |
|---|---|---|---:|---|
| Q2 | AT | U12345675 | 3.150 | S (sonstige Leistung, § 18a Abs. 7 Satz 1 Nr. 3 UStG) |

Q1, Q3 und Q4: keine Meldung, weil keine meldepflichtigen Umsätze ausgeführt wurden.

### Annahmen bei Mandant A

- **A1 Steuer zu Kz 81/86/177/275:** Satz × volle Euro (Rechenregel 2). Gegenposition Summe der Belegsteuer: Q1 681,63, Q2 380,00 und 32,71, Q3 406,60 und 26,79, Q4 933,55; Kz 83 dann 659,23 / 45,91 / 226,10 / 868,70; in der Jahreserklärung Steuer zu 177 2.401,78, Kz 816 und Vorauszahlungssoll 1.799,94, Kz 820 0,00. Die Zahlungen A-24, A-26 bis A-28 sind als feste Geschäftsvorfälle mit den Werten der Hauptlesart angelegt; die EÜR hängt nicht von der Lesart ab.
- **A2 Erstattung aus der Stornorechnung (A-07):** als Minderung der Betriebseinnahmen im Jahr der Erstattung (Kz 112 −500,00, Kz 140 −95,00). Gegenposition: Betriebsausgabe (Kz 183 595,00), dann Kz 112 13.990,90, Kz 140 2.556,28, Kz 159 19.781,48, Kz 199 5.606,85; der Gewinn bleibt 14.174,63.
- **A3 Software-Jahreslizenz (A-15):** laufende EDV-Kosten, Kz 228. Gegenposition: übrige Betriebsausgaben, Kz 183 360,00 (Kz 199 und Gewinn unverändert).
- **A4 Einlagen (Kz 123):** Geldeinlage 800,00 plus die Nutzungseinlage des Privatwagens 174,00; der Vordruck nennt Zeile 71 selbst „Nutzungseinlage“, Zeile 107 „Einlagen einschließlich … Nutzungseinlagen“. Tagespauschale und Verpflegungspauschalen sind keine Nutzung eines Wirtschaftsguts und zählen hier nicht. Gegenpositionen: 800,00 (nur Geld) oder 2.096,00 (alle Pauschalen als Aufwandseinlage).
- **A5 ESt-Vorauszahlungen:** vom privaten Girokonto, daher weder Betriebsausgabe noch Entnahme. Würden sie vom betrieblichen Konto gezahlt, stiege Kz 122 auf 3.300,00.
- **A6 AVEÜR-Gruppe:** Das Notebook steht unter „Büroausstattung“. Gegenposition „Andere“ (Kz 422, 424, 426); Kz 490 und Kz 130 bleiben gleich.
- **A7 Teilzahlung bei Ist-Versteuerung (A-03):** Steuer = Zahlung × 7/107, kaufmännisch gerundet, Entgelt = Rest. Andere übliche Wege (Entgelt = Zahlung / 1,07 gerundet, oder kumuliert über alle Zahlungen) ergeben hier dieselben Cent.

## Mandant B: Kleinunternehmerin nach § 19 UStG

**Sachverhalt.** Webdesignerin mit Gewerbe (Einkünfte aus Gewerbebetrieb; Anlage EÜR Zeile 8: 2). Gesamtumsatz 2024 18.400 € (nicht über 25.000 €), Gesamtumsatz 2025 8.245,28 € (nicht über 100.000 €): Ihre Umsätze sind 2025 nach § 19 Abs. 1 Satz 1 UStG steuerfrei, auf die Regelung hat sie nicht verzichtet. Keine USt-IdNr. Die Gewerbesteuer fällt nicht an (Gewinn unter dem Freibetrag von 24.500 €) und gehört nicht zur Referenz.

**Zettel-Einstellungen.** Rechtsform Gewerbe; Kleinunternehmer: ja, von Anfang an (kein Wechsel); Voranmeldungszeitraum Quartal. Das Kalendervierteljahr ist der gesetzliche Voranmeldungszeitraum (§ 18 Abs. 2 Satz 1 UStG); abzugeben ist nur für Quartale mit Steuer nach § 13b Abs. 5 UStG (§ 18 Abs. 4a Satz 1 und 2 UStG, Abs. 2a ausgeschlossen). Ob Soll oder Ist, spielt keine Rolle: Jede Leistung ist im selben Quartal ausgeführt und bezahlt.

### Geschäftsvorfälle

| Nr. | Datum | Vorgang | Gegenüber | Netto | Satz | USt | Brutto | Zahlung(en) | Zettel-Eingabe |
|---|---|---|---|---:|---:|---:|---:|---|---|
| B-01 | 14.02.2025 | Rechnung, Webdesign Relaunch | Bäckerei Sommer | 1.850,00 | § 19 | – | 1.850,00 | 01.03.2025 | Rechnung ohne USt mit Hinweis auf § 19 UStG |
| B-02 | 20.05.2025 | Rechnung, Social-Media-Betreuung Mai | Yoga Studio Licht | 640,00 | § 19 | – | 640,00 | 02.06.2025 | Leistung im Mai |
| B-03 | 10.09.2025 | Rechnung, 34,5 h × 65,95 | Bäckerei Sommer | 2.275,28 | § 19 | – | 2.275,28 | 30.09.2025 | 2.275,275 → 2.275,28 |
| B-04 | 12.11.2025 | Rechnung, Online-Shop Festpreis | Feinkost Aydın | 3.480,00 | § 19 | – | 3.480,00 | 28.11.2025 | |
| B-05 | 20.01.2025 | Büromaterial | Papeterie Kunz | 30,00 | 19 % | 5,70 | 35,70 | 20.01.2025 | Ausgabe, EÜR-Zeile 51 (Kz 229); als Kleinunternehmerin zählt brutto |
| B-06 | 03.02.2025 | Fachbuch | Fachbuchhandlung Lehmann | 27,94 | 7 % | 1,96 | 29,90 | 03.02.2025 | EÜR-Zeile 51 (Kz 229) |
| B-07 | 18.03.2025 | Notebook | Technikhaus Schmidt | 1.210,08 | 19 % | 229,92 | 1.440,00 | 18.03.2025 | Kategorie Anlagegut; Anlage: Büroausstattung, linear, 3 Jahre, angeschafft 18.03.2025, Kosten 1.440,00 brutto, darin nicht abziehbare USt 229,92 |
| B-08 | 07.04.2025 | Jahreslizenz Designsoftware, im Voraus bezahlt | DesignSuite Ltd., Dublin, IE | 240,00 | § 13b | – | 240,00 | 07.04.2025 | Ausgabe mit Reverse Charge aus der EU, Leistung; EÜR-Zeile 50 (Kz 228) |
| B-09 | 16.06.2025 | Visitenkarten und Flyer | Druckerei Weber | 150,00 | 19 % | 28,50 | 178,50 | 16.06.2025 | EÜR-Zeile 54 (Kz 224) |
| B-10 | 10.07.2025 | Zahlung der Voranmeldung Q2/2025 | Finanzamt | | | | 45,60 | 10.07.2025 | Vorgang Steuerzahlung, USt, 2025 Q2 |
| B-11 | 30.06.2025 | Privatentnahme | – | | | | 1.000,00 | 30.06.2025 | Vorgang Privatentnahme, Bank |
| B-12 | 31.12.2025 | Private Nutzung des Notebooks B-07 zu 20 % (Nutzungsentnahme) | – | | | | 80,00 | – | keine passende Eingabe in Zettel gefunden (siehe unten) |

B-12 ist eine Nutzungsentnahme: Das Notebook gehört zu 80 % betrieblich genutzt ganz zum Betriebsvermögen, der private Anteil wird mit den Selbstkosten bewertet ([EÜR] Zeile 21: „Bei Aufwandsentnahmen sind die entstandenen Selbstkosten (Gesamtaufwendungen) anzusetzen“). Selbstkosten 2025 sind die AfA von 400,00 € (weitere Kosten fallen nicht an), privat 20 % = 80,00 €. Umsatzsteuerlich ist die Nutzung nicht steuerbar: § 3 Abs. 9a Nr. 1 UStG erfasst nur die Verwendung eines Gegenstands, „der zum vollen oder teilweisen Vorsteuerabzug berechtigt hat“, und als Kleinunternehmerin hatte B keinen Vorsteuerabzug. Deshalb gehört B-12 weder zum Gesamtumsatz noch in Kz 236, und es fällt keine Umsatzsteuer an (Zeile 17 bleibt leer). Die Geldentnahme B-11 ist ebenfalls kein Umsatz.

In Zettel fand sich dafür keine Eingabe: `schema.ts` kennt Nutzungsentnahmen nur für den Firmenwagen (`flat_rates.type = company_car_private_use`), Anlagegüter haben kein Feld für einen privaten Anteil. Der Abgleich zeigt hier also eine Lücke, keinen Rechenfehler.

### Gesamtumsatz nach § 19 Abs. 2 UStG

Gesamtumsatz ist „die nach vereinnahmten Entgelten berechnete Summe der vom Unternehmer ausgeführten steuerbaren Umsätze“ (§ 19 Abs. 2 Satz 1 UStG); Umsätze mit Anlagevermögen bleiben außer Ansatz (Satz 2), kommen hier aber nicht vor.

| Jahr | Gesamtumsatz | Grenze | Ergebnis |
|---|---:|---:|---|
| 2024 | 18.400,00 | 25.000 € (Vorjahr) | nicht überschritten |
| 2025 | 1.850,00 + 640,00 + 2.275,28 + 3.480,00 = 8.245,28 | 100.000 € (laufendes Jahr) | nicht überschritten; 2025 durchgehend § 19 |
| für 2026 | 8.245,28 als Vorjahresumsatz | 25.000 € | § 19 bleibt 2026 möglich |

### Anlage EÜR 2025

Allgemeine Angaben: Zeile 8 Kz 103 = 2 (Gewerbebetrieb), Zeile 9 Betriebsinhaber Kz 104 = 1, Zeile 11 Kz 120 = 2.

| Zeile | Kz | Betrag | Herleitung | Quelle |
|---:|---:|---:|---|---|
| 12 | 111 | 8.245,28 | vereinnahmt: B-01 + B-02 + B-03 + B-04 | [EÜR] Zeile 12 |
| 21 | 108 | 80,00 | B-12: 20 % von 400,00 | [EÜR] Zeile 21 |
| 23 | 159 | 8.325,28 | 8.245,28 + 80,00 | Vordruck |
| 33 | 130 | 400,00 | AfA Notebook aus AVEÜR Zeile 63 | [EÜR] Zeile 33 |
| 50 | 228 | 240,00 | B-08 (Annahme B2) | [EÜR] Zeile 50 |
| 51 | 229 | 65,60 | B-05 35,70 + B-06 29,90, brutto | [EÜR] Einleitung zu Zeilen 24 bis 75 („Kleinunternehmer geben den Bruttobetrag an“) |
| 54 | 224 | 178,50 | B-09 brutto | wie oben |
| 58 | 186 | 45,60 | B-10: an das Finanzamt gezahlte § 13b-Steuer, für Kleinunternehmer nicht als Vorsteuer abziehbar | [EÜR] Zeile 58; § 19 Abs. 1 UStG |
| 75 | 199 | 929,70 | 400,00 + 240,00 + 65,60 + 178,50 + 45,60 | Vordruck |
| 92 | 290 | 7.395,58 | 8.325,28 − 929,70 | Vordruck |
| 95 | 293 | 7.395,58 | | Vordruck |
| 97 | 219 | 7.395,58 | | Vordruck |
| 106 | 122 | 1.080,00 | B-11 1.000,00 + Nutzungsentnahme B-12 80,00 (Annahme B4) | Vordruck Zeile 106: „Entnahmen einschließlich Sach-, Leistungs- und Nutzungsentnahmen“ |

### Anlage AVEÜR 2025

Die Umsatzsteuer gehört zu den Anschaffungskosten, weil sie nicht als Vorsteuer abgezogen werden kann (§ 9b Abs. 1 EStG im Umkehrschluss). AfA: 1.440,00 € / 3 Jahre × 10/12 (März bis Dezember) = 400,00 €.

| Zeile | Kz | Betrag | Inhalt |
|---:|---:|---:|---|
| 50 | 412 | 1.440,00 | Büroausstattung: Summe Zugänge (Annahme B3) |
| 52 | 414 | 400,00 | AfA |
| 54 | 416 | 1.040,00 | Buchwert am Ende |
| 63 | 490 | 400,00 | Summe AfA → Anlage EÜR Zeile 33 |

Zeile 48 (Kz 410) und Zeile 49 (Kz 411) bleiben leer, aus demselben Grund wie bei Mandant A: Am 01.01.2025 war kein Anlagegut vorhanden.

### Umsatzsteuer-Voranmeldung Q2/2025

Nur Q2: Die Lizenz B-08 wurde vor der Leistung bezahlt, die Steuer entsteht mit Ablauf des Zahlungs-Voranmeldungszeitraums (§ 13b Abs. 4 Satz 2 UStG). Die Kleinunternehmerin schuldet sie als Leistungsempfängerin (§ 13b Abs. 5 Satz 1 UStG) und kann sie nicht als Vorsteuer abziehen ([USt 1 A] Zeile 23: Kleinunternehmer sind nicht berechtigt, „Vorsteuern nach § 15 UStG abzuziehen. Dies gilt auch für Steuerbeträge, die Sie als Kleinunternehmer schulden (unter anderem … § 13b Absatz 5 UStG)“). Q1, Q3 und Q4: keine Voranmeldung (§ 18 Abs. 4a Satz 2 UStG).

| Kz | Wert | Herleitung |
|---:|---:|---|
| 48 | 640 | B-02, steuerfrei nach § 19 Abs. 1 UStG, ausgeführt im Mai (Annahme B1) |
| 46 | 240 | B-08 |
| 47 | 45,60 | 240 × 19 % |
| Zeile 37 | 45,60 | |
| Zeile 45 | 45,60 | keine Vorsteuer (Kz 67 leer) |
| 83 | 45,60 | gezahlt am 10.07.2025 (B-10) |

### Umsatzsteuererklärung 2025 (USt 2 A)

Abzugeben, weil die Kleinunternehmerin Steuer nach § 13b Abs. 5 UStG zu entrichten hat (§ 18 Abs. 4a Satz 1 UStG; [USt 2 A] Zeile 48: „In den dort genannten Fällen haben Kleinunternehmer dem Finanzamt eine Umsatzsteuererklärung zu übermitteln“). Zeile 19 (Kz 133) bleibt leer: „Wird im laufenden Kalenderjahr ausschließlich die Kleinunternehmer-Regelung (§ 19 UStG) angewendet, müssen Sie keine Angabe in Zeile 19 vornehmen“ ([USt 2 A] Zeile 19).

| Zeile | Kz | Wert | Herleitung |
|---:|---:|---:|---|
| 48 | 236 | 8.245 | steuerfreie Umsätze nach § 19 Abs. 1 UStG, im Jahr der Ausführung: 8.245,28 ([USt 2 A] Zeile 48 verlangt die Angabe, wenn die Erklärung nach § 18 Abs. 4a UStG abzugeben ist) |
| 65 | 846 | 240 | B-08 |
| 65 | 847 | 45,60 | |
| 68 | – | 45,60 | Summe der Steuer aus § 13b (nur Kz 847), zu übertragen in Zeile 107 |
| 107 | – | 45,60 | aus Zeile 68 |
| 108 | – | 45,60 | Zwischensumme |
| 111 | – | 45,60 | keine Vorsteuer |
| 116 | – | 45,60 | Umsatzsteuer |
| 118 | 816 | 45,60 | verbleibende Umsatzsteuer |
| 119 | – | 45,60 | Vorauszahlungssoll (Voranmeldung Q2) |
| 120 | 820 | 0,00 | keine Abschlusszahlung |

### Zusammenfassende Meldung

Keine: Mandant B erbringt keine Leistungen an Unternehmer im übrigen Gemeinschaftsgebiet.

### Annahmen bei Mandant B

- **B1 Kz 48 in der Voranmeldung:** Die Anleitung zur Voranmeldung zählt „Umsätze nach § 19 Absatz 1 UStG als Kleinunternehmer“ zu Zeile 23 (Kz 48) und verlangt dort den Gesamtbetrag im Zeitraum der Leistungsausführung ([USt 1 A] Zeile 23). Anders als die Jahreserklärung (Zeile 48) sagt sie nicht ausdrücklich, dass ein Kleinunternehmer, der nur wegen § 13b anmeldet, sie angeben muss. Angenommen wird: ja, 640. Gegenposition: Kz 48 leer.
- **B2 Software-Jahreslizenz (B-08):** Kz 228 wie bei A3; Gegenposition Kz 183 240,00.
- **B3 AVEÜR-Gruppe:** wie A6.
- **B4 Entnahmen (Kz 122):** Geldentnahme 1.000,00 plus Nutzungsentnahme 80,00, weil Zeile 106 Nutzungsentnahmen ausdrücklich einschließt (Gegenstück zu A4). Gegenposition: nur die Geldentnahme, 1.000,00.
- **B5 Privatanteil des Notebooks:** 20 % ist Sachverhalt (geschätzt aus der Nutzung), keine Rechenfrage; die AfA in Kz 130 bleibt voll, der private Anteil kommt über Kz 108 zurück.

## Cent-Fallen

| Stelle | Falle | Richtiger Wert |
|---|---|---|
| A-02 | 12,5 × 95,00 = 1.187,50; USt 225,625 | 225,63 (kaufmännisch) |
| A-08 | 7,25 × 98,40 = 713,40; USt 135,546 | 135,55 |
| A-11 bis A-13 | Vorsteuer je Rechnung 6,384 | 3 × 6,38 = 19,14, nicht 19,15 |
| A-03 | Ist-Versteuerung einer Teilzahlung zu 7 % | 500,00 → 467,29 + 32,71; 409,50 → 382,71 + 26,79 |
| Kz 81 Q1 | 3.587,50 € Bemessungsgrundlage | 3.587; Steuer 681,53 statt 681,63 (Annahme A1) |
| Kz 86 Q2/Q3 und Kz 275 | Quartale einzeln abgeschnitten, Jahr einmal | 32,69 + 26,74 = 59,43 in den Voranmeldungen, 59,50 in der Erklärung, daher Kz 820 = 0,07 |
| A-19 | Skonto 9,52 brutto | Vorsteuer −1,52; EÜR 392,00 + 74,48 |
| B-03 | 34,5 × 65,95 = 2.275,275 | 2.275,28 |
| Kz 236 | 8.245,28 | 8.245 |
| AfA | Anschaffungsmonat zählt mit | A: Mai bis Dezember = 8 Monate; B: März bis Dezember = 10 Monate |

## Prüfung

Die Zahlen wurden zweimal gerechnet: von Hand (Tabellen oben, Werte unter `expected`) und ein zweites Mal mit einem eigenständigen Skript, das allein aus `events` und den Rechenregeln dieser Datei die Werte unter `expected` neu bildet: `euerGeneral`, `euer`, `aveur`, `ustva`, `vatReturn`, `zm` und den Gesamtumsatz 2025 von Mandant B (nicht nachgerechnet sind die Vorjahreswerte, sie sind Sachverhalt). Beide Rechnungen stimmen für beide Mandanten in jedem dieser Felder überein; dasselbe Skript liefert die Werte der Gegenposition „kaufmännisch runden“ in `alternatives`. Das Skript liegt nicht im Repository; es nutzt keine Zeile von Zettels Code.

Für den Abgleich mit Zettel: Ein Unterschied in einem Feld, das unter `alternatives` steht, ist zuerst darauf zu prüfen, ob Zettel die Gegenposition rechnet; erst sonst ist es ein Fehler.

## Automatischer Abgleich

`src/lib/reference-years/reference-years.test.ts` (Vitest, echte SQLite-Datenbank) rechnet beide Mandanten in Zettel nach. `reference-year.ts` legt die Einstellungen an und erfasst jeden Vorfall aus `events` über dieselbe DB-Schicht wie die Masken, mit den Daten der JSON (Rechnung ausstellen, Stornorechnung zur Originalrechnung, Zahlungen, Ausgaben mit Kategorie nach `euerKz`, Anlagegut zur Ausgabe der Kategorie „Anlagegut“, Skonto, Vorgänge, Pauschalen). Den Gesamtumsatz des Vorjahres (`settings.previousYear`) erfasst er für die Kleinunternehmerin als sonstige Einnahme ohne Umsatzsteuer am 31.12.2024, weil Zettel ihn aus den Zahlungen des Vorjahres liest; so prüft der Test auch die Grenze von 25.000 €. Danach lädt der Test die Berichte wie ihre Seiten (Anlage EÜR mit AVEÜR, UStVA je Quartal, Umsatzsteuererklärung, ZM, Gesamtumsatz nach § 19) und vergleicht jedes Feld unter `expected`, Summenzeilen ohne Kennzahl eingeschlossen. Zusätzlich prüft er, dass Zettel jeden Beleg mit den Summen der JSON speichert. Beträge stehen nur in der JSON.

Ein Feld, das die Referenz nicht nennt, muss in Zettel leer sein. Zettels Berichte führen jede Zeile des Vordrucks, leere mit 0; der Test lässt deshalb eine 0 für ein nicht genanntes Feld gelten, jeden anderen Wert nicht. Zeile 68 der Umsatzsteuererklärung steht seit dem Abgleich in `expected` (A 68,40, B 45,60), mit dem Wert, den die Tabellen oben für Zeile 107 „aus Zeile 68“ nennen.

Abweichungen sind im Test benannt; wer eine schließt, muss den Eintrag entfernen, sonst schlägt der Test fehl:

- **Gegenposition übernommen:** A4 (Zettel bucht jede privat getragene Pauschale als Einlage, Kz 123 = 2.096,00). Der Test nimmt den Wert aus `alternatives`.
- **Lücken** (`KNOWN_GAPS`): B-12, die Nutzungsentnahme des Notebooks, lässt sich nicht erfassen (Nutzungsentnahmen kennt Zettel nur für den Firmenwagen); Kz 108, 159, 290, 293, 219 und 122 liegen genau um 80,00 unter der Referenz. Kz 48 der Voranmeldung Q2 und Kz 236 der Umsatzsteuererklärung (die Umsätze nach § 19 Abs. 1 UStG) füllt Zettel bei Mandant B nicht aus; UStVA und Erklärung sagen das und verweisen auf die Eingabe in Mein ELSTER.
- **Nicht verglichen:** die Steuer zu Kz 81 und 86 (ELSTER rechnet sie, Zettel hat dafür kein Feld; verglichen wird Zeile 37), Zeile 116 der Erklärung (Zettel zeigt Zeile 111 und Kz 816) und Zeile 37 der Voranmeldung von Mandant B (Zettel zeigt einem Kleinunternehmer nur die Zahllast). Für Zeile 116 und Zeile 37 prüft der Test, dass Zettel sie nicht zeigt.
- **Zweifel an der Referenz, geklärt:** Zeile 48 (Kz 410) der AVEÜR. Die Referenz trug dort die Anschaffungskosten der 2025 gekauften Notebooks ein; nach der Anleitung zur Anlage AVEÜR gehören in diese Zeile nur die Wirtschaftsgüter, die zu Beginn des Jahres vorhanden waren. Die Referenz ist korrigiert, Kz 410 bleibt bei beiden Mandanten leer, wie in Zettel.
