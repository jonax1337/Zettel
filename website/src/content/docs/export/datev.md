---
title: DATEV-Export
description: Wie du Rechnungen, Ausgaben, Vorgänge, Pauschalen und Anlagevermögen als DATEV-Buchungsstapel für deine Steuerberatung exportierst und welche Konten Zettel bucht.
sidebar:
  order: 1
---

Zettel exportiert deine **Rechnungen (Erlöse)**, **Ausgaben (Aufwände)**,
**Vorgänge**, **Pauschalen** und das **Anlagevermögen** als **DATEV-Buchungsstapel** (Format 700, Format-Name „Buchungsstapel“ = 21).
Die CSV kannst du deiner Steuerberatung geben — DATEV-Unternehmen-Online und
DATEV Kanzlei-Rechnungswesen importieren das Format direkt. DATEV ist das Buchhaltungssystem,
das viele Steuerberatungen nutzen; ein Buchungsstapel ist eine Datei mit Buchungssätzen.

![Der DATEV-Export mit Zeitraum, Kontenrahmen, Auswahl der Buchungsarten und dem Knopf zum Exportieren.](../../../assets/screenshots/datev-export.png)

## Export erstellen

1. Öffne in der App **Auswertungen → DATEV-Export**.
2. Wähle den Zeitraum mit „Zeitraum von“ und „Zeitraum bis“ (Standard: Jahresanfang bis heute). Ein Stapel darf nur
   **ein Wirtschaftsjahr** umfassen: das DATEV-Belegdatum hat kein Jahr (`TTMM`, also nur Tag und Monat),
   Zettel lehnt längere Zeiträume ab (Meldung „Zeitraum zu groß“). Jedes Jahr einzeln exportieren.
3. Wähle den „Kontenrahmen“ (die Ordnung der Konten): „SKR03 (Standard)“ oder „SKR04“.
4. Lege fest, ob Rechnungen, Ausgaben, stornierte Ausgaben, Vorgänge, Pauschalen
   und Anlagevermögen mit in den Stapel sollen (Standard: alles). Dafür hakst du „Rechnungen als Erlöse“,
   „Ausgaben als Aufwand“, „Stornierte Ausgaben mit aufnehmen“, „Vorgänge gegen Bank oder Kasse“,
   „Pauschalen und Firmenwagen“ und „Anlagevermögen“ an oder ab. Neben dem Knopf „Exportieren“ zeigt die Vorschau
   („Im Zeitraum: …“) die Anzahl je Art; ohne Belege steht dort „Keine exportierbaren Belege im gewählten Zeitraum.“
5. Klicke auf „Exportieren“ und speichere die Datei. Zettel schlägt `EXTF_Buchungsstapel_<Datum>_<Uhrzeit>.csv` vor. Schicke sie deiner Steuerberatung per Mail oder Cloud.

Im Feld „Bezeichnung (max. 30 Zeichen)“ gibst du dem Stapel einen Namen (Vorgabe: „Zettel-Export“). Sind keine Belege im Zeitraum
oder ist nichts angehakt, meldet Zettel „Keine Belege im Zeitraum“ bzw. „Nichts ausgewählt“.
Die Seite **Auswertungen → Überblick** zeigt am Eintrag „DATEV-Export“, wann du zuletzt exportiert hast.

Berater- und Mandantennummer im Header kannst du auf dem Export-Bildschirm eintragen
(Felder „Beraternummer“ und „Mandantennummer“, Zettel merkt sich
die letzte Eingabe); ohne deine Angaben sind sie Platzhalter. Deine Steuerberatung trägt
sie beim Import um. Der Stapel wird nicht festgeschrieben, die Datei ist UTF-8 mit
BOM, Zeilenenden sind CRLF.

## Welche Belege exportiert werden

| Beleg | Aufnahme | Datum |
|---|---|---|
| Rechnungen und Stornorechnungen | Status **Versendet**, **Teilbezahlt** oder **Bezahlt** | Rechnungsdatum |
| Ausgaben | Status **Offen** oder **Bezahlt**; **Storniert** nur, wenn die Option gesetzt ist | Belegdatum |
| Skonto auf Ausgaben | mit den Ausgaben | Tag des Skontos |
| Vorgänge | alle | Zahlungsdatum |
| Pauschalen und Firmenwagen | alle, höchstens bis zum Jahreshöchstbetrag | Datum des Eintrags |
| Anlagevermögen | Einlagen, AfA und Abgänge im Zeitraum | Einlagetag, 31.12. bzw. Tag des Abgangs |

Entwürfe und verworfene Rechnungen bleiben draußen. Zahlungen auf Rechnungen
und Ausgaben werden nicht gebucht, nur Vorgänge laufen über Bank oder Kasse.
Ein Skonto auf eine Ausgabe dagegen schon: Er schließt den Rest, den die Ausgabe
auf dem Kreditor offen lässt (siehe „Skonto auf Ausgaben“).

## Kontenmapping

### Erlöse (Rechnungen)

| Sachverhalt | SKR03 | SKR04 |
|---|---|---|
| Debitor (Sammelkonto) | 10000 | 12000 |
| Erlöse 19 % USt | 8400 | 4400 |
| Erlöse 7 % USt | 8300 | 4300 |
| Steuerfreie Umsätze (§ 19 UStG, 0 %) | 8200 | 4200 |
| Steuerfreie innergem. Lieferung (§ 4 Nr. 1b UStG) | 8125 | 4125 |
| Im anderen EU-Land steuerpflichtige sonstige Leistung (§ 13b UStG) | 8336 | 4336 |
| Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1a UStG) | 8120 | 4120 |
| Im Drittland steuerbare sonstige Leistung | 8338 | 4338 |

Die vier Reverse-Charge-Konten werden nach Art des Reverse-Charge
(innergemeinschaftlich bzw. Drittland) und Leistungsart der Rechnung
(Lieferung bzw. sonstige Leistung) gewählt; Gutschriften nutzen dasselbe Konto
wie ihre Rechnung. Das sind die Konten der DATEV-Standardkontenrahmen — der
Steuerberater kann sie beim Import problemlos auf eigene Konten umbuchen.

### Aufwände (Ausgaben)

| Sachverhalt | SKR03 | SKR04 |
|---|---|---|
| Kreditor (Sammelkonto) | 70000 | 73000 |
| Aufwand mit 19 % Vorsteuer | 3400 | 5400 |
| Aufwand mit 7 % Vorsteuer | 3300 | 5300 |
| Aufwand ohne Vorsteuerabzug (0 %, z. B. Kleinunternehmer-Lieferant) | 3200 | 5200 |
| § 13b: sonstige Leistung eines Unternehmers aus dem EU-Ausland, 19 % | 3123 | 5923 |
| § 13b: sonstige Leistung eines Unternehmers aus dem EU-Ausland, 7 % | 3113 | 5913 |
| § 13b: Leistung eines Unternehmers aus dem Drittland, 19 % | 3125 | 5925 |
| § 13b: Leistung eines Unternehmers aus dem Drittland, 7 % | 3115 | 5915 |
| Innergemeinschaftlicher Erwerb 19 % (§ 1a UStG) | 3425 | 5425 |
| Innergemeinschaftlicher Erwerb 7 % (§ 1a UStG) | 3420 | 5420 |
| dieselben als Kleinunternehmer, ohne Vorsteuer, 19 % | 3143, 3145, 3435 | 5943, 5945, 5435 |
| dieselben als Kleinunternehmer, ohne Vorsteuer, 7 % | 3133, 3135, 3430 | 5933, 5935, 5430 |

Bei Reverse-Charge-Bezügen und Erwerben wählt jede Position ihren Steuersatz (19 % oder 7 %, Standard 19 %)
selbst; die Ausgabe wird dann pro Konto in einer Zeile gebucht, eine Ausgabe mit beiden Sätzen also in zwei
Zeilen. Die Konten stammen aus dem DATEV-Kontenrahmen SKR 03 und SKR 04 für 2026 (Art.-Nr. 11174 und 11175,
Stand 1.1.2026): „Sonstige Leistungen eines im anderen EU-Land ansässigen Unternehmers 7 % Vorsteuer und 7 %
Umsatzsteuer“ (3113/5913), „Leistungen eines im Ausland ansässigen Unternehmers 7 % Vorsteuer und 7 %
Umsatzsteuer“ (3115/5915), „Innergemeinschaftlicher Erwerb 7 % Vorsteuer und 7 % Umsatzsteuer“ (3420/5420) und die
Konten „ohne Vorsteuer und 7 % Umsatzsteuer“ (3133, 3135, 3430 bzw. 5933, 5935, 5430).

Welches Aufwandskonto ein Posten bekommt, entscheidet diese Reihenfolge:

1. Ein am Posten eingetragenes **DATEV-Konto** (Katalog-Vorgabe oder von Hand).
2. Das Konto der gewählten **Ausgaben-Kategorie** für den gewählten Kontenrahmen
   (die mitgelieferten Kategorien tragen SKR03- und SKR04-Konten; Konten und
   eigene Kategorien legst du unter Einstellungen → Ausgabenkategorien fest).
   **Nicht bei Reverse Charge und Erwerb:** Das Aufwandskonto einer Kategorie bucht ohne die
   Steuerbuchungen, deshalb gilt dort nur Schritt 1 (ein Konto, das dem der Kategorie
   gleicht, zählt nicht als eingetragen) und sonst Schritt 3. Die Kategorie liefert dabei
   weiter die Kennzahl der Anlage EÜR.
3. Das Standardkonto aus der Tabelle oben, nach USt-Satz bzw. Reverse Charge.
   Ausgaben, deren Rechnungsdatum in die Zeit als Kleinunternehmer fällt
   (Einstellungen → Steuern), gehen auf das Konto ohne Vorsteuerabzug: Ohne
   Vorsteuerabzug ist der Bruttobetrag der Aufwand. Reverse-Charge-Bezüge und
   innergemeinschaftliche Erwerbe gehen dann auf das Konto „ohne Vorsteuer und
   19 % bzw. 7 % Umsatzsteuer“: Die Steuer schuldet der Kleinunternehmer, abziehen kann
   er sie nicht. Bis 0.27.0-rc.8 gingen alle § 13b-Bezüge auf 3123/5923, auch die
   aus dem Drittland und die eines Kleinunternehmers.

### Skonto auf Ausgaben

Buchst du den Rest einer teilbezahlten Ausgabe als Skonto aus, kommt er mit einer
Zeile je USt-Satz der Ausgabe in den Stapel, zum Tag des Skontos und brutto: Soll ist
der Sammel-Kreditor, Haben „Erhaltene Skonti“. Das Konto mit Vorsteuer korrigiert die
abgezogene Vorsteuer automatisch (§ 17 UStG), wie es die Voranmeldung in Kennzahl 66 tut.
Der Skonto verteilt sich nach den Bruttobeträgen der USt-Sätze der Ausgabe. Belegfeld 1
ist die interne Nummer der Ausgabe, der Buchungstext „Skonto &lt;Lieferant&gt;“.

| Sachverhalt | SKR03 | SKR04 |
|---|---|---|
| Erhaltene Skonti 19 % Vorsteuer | 3736 | 5736 |
| Erhaltene Skonti 7 % Vorsteuer | 3731 | 5731 |
| Erhaltene Skonti ohne Vorsteuer (Ausgabe aus der Zeit als Kleinunternehmer, Posten ohne Vorsteuerabzug) | 3730 | 5730 |

Gehört zur Ausgabe ein Anlagegut, mindert der Skonto eigentlich dessen
Anschaffungskosten; Zettel bucht ihn trotzdem auf „Erhaltene Skonti“, deine
Steuerberatung bucht ihn beim Import um. Skonto auf Reverse-Charge-Ausgaben
(§ 13b, innergemeinschaftlicher Erwerb) bucht Zettel nicht aus.

**Beschränkt abziehbare Posten:** Ein Posten einer Kategorie auf der Zeile
Bewirtung geht zu 70 % auf das Konto der Kategorie und zu 30 % auf „Nicht
abzugsfähige Bewirtungskosten“ (SKR03 4654, SKR04 6644), beide brutto. Ein Posten
auf „Geschenke über 50 €“ oder „nicht abziehbar“ ohne eigenes Konto geht auf das
Aufwandskonto ohne Vorsteuerabzug (3200/5200), denn seine Vorsteuer ist nicht
abziehbar (§ 15 Abs. 1a UStG). Die mitgelieferten Kategorien dafür:

| Kategorie | SKR03 | SKR04 |
|---|---|---|
| Bewirtung | 4650 | 6640 |
| Geschenke bis 50 € | 4630 | 6610 |
| Geschenke über 50 € | 4635 | 6620 |
| Kfz-Leasing | 4570 | 6560 |
| Kfz-Steuer | 4510 | 7685 |
| Kfz-Versicherung | 4520 | 6520 |
| Kfz-Betriebskosten und Reparaturen | 4530 | 6530 |

Ausgaben aus älteren Versionen von Zettel tragen das **SKR03**-Konto ihrer Kategorie
als DATEV-Konto am Posten. Solange es dem SKR03-Konto der Kategorie entspricht,
zählt es nicht als eingetragen: Beim SKR04-Export gilt das SKR04-Konto der
Kategorie. Änderst du das SKR03-Konto einer Kategorie, entfernt Zettel diese Kopien
an ihren Posten, damit beide Kontenrahmen das Konto der Kategorie nehmen.

### Vorgänge

Vorgänge (Finanzen → Vorgänge) gehen mit einer Zeile je Vorgang gegen das Bank-
oder Kassenkonto in den Stapel, zum Zahlungsdatum und brutto. Belegfeld 1 ist die
Nummer des Vorgangs (`VG-…`). Fließt Geld ab, ist das Gegenkonto Soll und Bank
bzw. Kasse Haben; fließt Geld zu, umgekehrt.

| Sachverhalt | SKR03 | SKR04 |
|---|---|---|
| Bank | 1200 | 1800 |
| Kasse (Zahlungsart „bar“) | 1000 | 1600 |
| Privatentnahmen allgemein | 1800 | 2100 |
| Privateinlagen | 1890 | 2180 |
| Einkommensteuer (Privatsteuern) | 1810 | 2150 |
| Umsatzsteuer-Vorauszahlungen (auch Erstattungen und Jahreszahlung) | 1780 | 3820 |
| Gewerbesteuer | 4320 | 7610 |

Sonstige Einnahmen gehen auf das Erlöskonto ihres Satzes (als Kleinunternehmer auf
das steuerfreie), sonstige Ausgaben auf das Konto ihrer Kategorie, sonst auf das
Aufwandskonto ihres Satzes. Die Konten stammen aus den DATEV-Kontenrahmen 2026
(Art.-Nr. 11174 und 11175). Ob Umsatzsteuer für das Vorjahr auf ein eigenes Konto
gehört, entscheidet die Steuerberatung beim Import.

### Pauschalen und Firmenwagen

Pauschalen (Vorgänge → Pauschalen) sind nicht vom Geschäftskonto bezahlt: Sie gehen mit
einer Zeile je Eintrag auf ihr Aufwandskonto gegen **Privateinlagen** (1890/2180),
zum Datum des Eintrags und höchstens bis zum Jahreshöchstbetrag (1.260 € für
Tagespauschale und Jahrespauschale fürs Arbeitszimmer; ein Eintrag darüber hinaus
geht nicht in den Stapel). Belegfeld 1 ist die Nummer der Pauschale (`PA-…`).

| Sachverhalt | Soll SKR03 | Haben SKR03 | Soll SKR04 | Haben SKR04 |
|---|---|---|---|---|
| Homeoffice-Tagespauschale | 4287 | 1890 | 6347 | 2180 |
| Arbeitszimmer, Jahrespauschale | 4288 | 1890 | 6348 | 2180 |
| Verpflegungsmehraufwand | 4674 | 1890 | 6674 | 2180 |
| Fahrten mit dem Privatwagen | 4590 | 1890 | 6590 | 2180 |
| Entfernungspauschale | 4678 | 1890 | 6688 | 2180 |
| Firmenwagen, private Nutzung: 80 % mit 19 % USt | 1800 | 8921 | 2100 | 4645 |
| Firmenwagen, private Nutzung: 20 % ohne USt | 1800 | 8924 | 2100 | 4639 |
| Anlagegut, private Nutzung: Bemessungsgrundlage mit 19 % USt | 1800 | 8920 | 2100 | 4640 |
| Anlagegut, private Nutzung: übriger Wert ohne USt | 1800 | 8906 | 2100 | 4637 |
| Firmenwagen, Wege: 0,03 % abzüglich Entfernungspauschale | 4679 | 4680 | 6689 | 6690 |

Die private Nutzung bucht Zettel brutto auf die Erlöskonten mit automatischer
Umsatzsteuer; als Kleinunternehmer geht der ganze Wert auf das Konto ohne
Umsatzsteuer. Bei Elektro- und Hybridautos rechnet die Umsatzsteuer mit dem vollen
Listenpreis (UStAE 15.23 Abs. 5): Das Konto mit Umsatzsteuer bekommt 80 % des Werts
aus dem vollen Preis, das Konto ohne Umsatzsteuer den Rest bis zum gekürzten Wert der
Einkommensteuer, also oft einen Betrag im Haben (Soll und Haben gedreht). Beim Anlagegut bekommt das Konto mit
Umsatzsteuer die gespeicherte Bemessungsgrundlage samt Steuer, das Konto ohne Umsatzsteuer den übrigen Wert; ist die
Bemessungsgrundlage höher als der Wert (lange Nutzungsdauer), steht die Differenz dort im Haben. Übersteigt die Entfernungspauschale die 0,03-%-Kürzung, dreht die
Wege-Buchung Soll und Haben.

### Anlagevermögen

Anlagegüter (Finanzen → Anlagen) bringen ihre AfA, Einlagen und Abgänge mit. Der Kauf
selbst kommt mit der Ausgabe: Positionen der Kategorie „Anlagegut (wird abgeschrieben)“
buchen auf das Konto der Kategorie (0490/0690); hat die Ausgabe genau ein Anlagegut,
auf dessen Anlagenkonto. Ein Kauf ohne Ausgabe (etwa per Vorgang oder vor Zettel)
bucht Zettel nicht nach. Belegfeld 1 ist die Nummer des Anlageguts (`AV-…`).

| Anlagenkonto | SKR03 | SKR04 | AfA SKR03 | AfA SKR04 |
|---|---|---|---|---|
| Grund und Boden | 0085 | 0235 | – | – |
| Gebäude | 0090 | 0240 | 4831 | 6221 |
| Arbeitszimmer: Grundstücksanteil | 0059 | 0229 | – | – |
| Arbeitszimmer: Gebäudeteil | 0149 | 0329 | 4833 | 6223 |
| Immaterielle Wirtschaftsgüter (EDV-Software) | 0027 | 0135 | 4822 | 6200 |
| Kfz (Pkw) | 0320 | 0520 | 4832 | 6222 |
| Büroeinrichtung | 0420 | 0650 | 4830 | 6220 |
| Sonstige Betriebs- und Geschäftsausstattung | 0490 | 0690 | 4830 | 6220 |
| Geringwertige Wirtschaftsgüter | 0480 | 0670 | 4855 | 6260 |
| Sammelposten | 0485 | 0675 | 4862 | 6264 |

| Sachverhalt | Soll SKR03 | Haben SKR03 | Soll SKR04 | Haben SKR04 |
|---|---|---|---|---|
| AfA, GWG, Sammelposten (31.12. oder Tag des Abgangs) | AfA-Konto | Anlagenkonto | AfA-Konto | Anlagenkonto |
| Sonderabschreibung § 7g (Kfz / sonstige) | 4852 / 4851 | Anlagenkonto | 6242 / 6241 | Anlagenkonto |
| Einlage aus dem Privatvermögen | Anlagenkonto | 1890 | Anlagenkonto | 2180 |
| Restbuchwert beim Abgang (Buchverlust / Buchgewinn) | 2310 / 2315 | Anlagenkonto | 6895 / 4855 | Anlagenkonto |
| dito immaterielle Wirtschaftsgüter | 2311 / 2316 | Anlagenkonto | 6896 / 4856 | Anlagenkonto |
| Verkauf mit 19 % USt (Buchverlust / Buchgewinn), brutto | 1200 | 8801 / 8820 | 1800 | 6885 / 4845 |
| Verkauf ohne USt (Buchverlust / Buchgewinn) | 1200 | 8800 / 8829 | 1800 | 6889 / 4849 |
| Entnahme mit 19 % / ohne USt, brutto | 1800 | 8910 / 8905 | 2100 | 4620 / 4605 |

Buchgewinn heißt: Der Erlös ohne Umsatzsteuer liegt über dem Restbuchwert. Der
Verkaufserlös geht auf das Bankkonto; lief das Geld anders, bucht deine Steuerberatung um.

## Was ein Beleg in DATEV-Zeilen wird

- **Rechnungen:** eine Zeile pro USt-Satz. Sammel-Debitor ist Konto (Soll), das
  passende Erlöskonto Gegenkonto (Haben) — die Rechnung wird als Forderung gegen
  den Kunden gebucht. Beträge sind brutto (inkl. USt). Kleinunternehmer- und
  Reverse-Charge-Rechnungen werden mit Satz 0 gebucht.
- **Ausgaben:** eine Zeile pro Kombination aus Aufwandskonto und
  USt-Satz. Aufwandskonto ist Konto (Soll), Sammel-Kreditor Gegenkonto (Haben).
- **Skonto auf Ausgaben:** eine Zeile pro USt-Satz. Sammel-Kreditor ist Konto
  (Soll), „Erhaltene Skonti“ Gegenkonto (Haben).
- **Belegfeld 1** = Rechnungsnummer bzw. interne Nummer der Ausgabe
- **Buchungstext** = „Rechnung &lt;Kundenname&gt;", „Storno &lt;Kundenname&gt;" bzw.
  „Eingangsrechnung &lt;Lieferant&gt; (&lt;Lieferantennummer&gt;)" (auf 60 Zeichen gekürzt)
- **EU-Land u. UStID (Bestimmung)** = USt-IdNr. des Kunden bzw. Lieferanten bei
  Reverse-Charge-Belegen
- **Fremdwährung:** gebucht wird in EUR; maßgeblich ist der bei der Rechnung
  eingefrorene EUR-Betrag, der auf die USt-Sätze verteilt wird.

## Stornos

- **Stornorechnungen** (Gutschriften) werden als Gegenbuchung exportiert: dieselben
  Konten, Soll/Haben gedreht, Buchungstext „Storno …".
- **Stornierte Ausgaben** werden (wenn die Option gesetzt ist) ebenfalls
  mit gedrehtem Soll/Haben exportiert, Buchungstext „Storno …".
- Ein negativer Betrag (z. B. eine Rabattzeile mit eigenem USt-Satz) kehrt die
  Richtung ebenfalls um, denn DATEV-Beträge haben kein Vorzeichen.

## Was nicht abgedeckt ist

- Einzel-Debitoren- und -Kreditorenkonten pro Kunde bzw. Lieferant — alle Buchungen
  laufen über die Sammelkonten (10000/70000 bei SKR03, 12000/73000 bei SKR04)
- Zahlungsbuchungen (Bank/Kasse) auf Rechnungen und Ausgaben, und Skonto auf Rechnungen
- BU-Schlüssel (Steuerschlüssel-Override) — die Erlöskonten sind bereits
  steuersatz-codiert; das Feld bleibt leer
- Kostenstellen (KOST1/KOST2)
- Vorsteuer beim Kauf von Anlagegütern: Die Position bucht brutto auf das Anlagenkonto
  (ein Konto ohne automatische Vorsteuer), die AfA danach netto. Deine Steuerberatung
  trennt die Vorsteuer beim Import, ebenso bei anderen Kategorien mit eigenem Bestandskonto
  wie GWG (0480/0670).

Brauchst du eines dieser Felder, melde dich gern in einem Issue (siehe [Support](/Zettel/hilfe/support/)).

## Beispiel

[`datev-export-sample.csv`](/Zettel/beispiele/datev-export-sample.csv) zeigt einen Stapel mit
vier Rechnungen: eine Standard-Rechnung (19 %), eine gemischte Rechnung
(7 % + 19 %), eine Kleinunternehmer-Rechnung (0 %, steuerfrei) und eine
Reverse-Charge-Rechnung an einen niederländischen B2B-Kunden. Ausgaben
enthält das Beispiel nicht.

## Spezifikation

[DATEV Developer Portal — DTVF/EXTF Grundlagen](https://developer.datev.de/portal/de/dtvf/grundlagen)

## Siehe auch

- [Steuer im Überblick](/Zettel/steuer/ueberblick/)
- [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/)
- [Vorgänge](/Zettel/finanzen/vorgaenge/)
- [Pauschalen](/Zettel/finanzen/pauschalen/)
- [Anlagen](/Zettel/finanzen/anlagen/)
- [Export für die Betriebsprüfung](/Zettel/export/betriebspruefung/)
- [Einstellungen](/Zettel/daten/einstellungen/)
