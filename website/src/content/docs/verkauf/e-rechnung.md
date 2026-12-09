---
title: E-Rechnung
description: Was ZUGFeRD, Factur-X und XRechnung sind, welches Profil du wählst und wie du E-Rechnungen für Behörden und das Ausland erzeugst.
sidebar:
  order: 3
---

Eine E-Rechnung ist eine Rechnung mit Daten, die Software direkt lesen kann. Zettel baut sie bei jeder ausgestellten Rechnung automatisch ein. Diese Seite erklärt die Formate, die Profile und die Sonderfälle. Welche Pflichten dich treffen und ab wann, steht unter [Compliance](/Zettel/recht/compliance/). Wie du E-Rechnungen deiner Lieferanten prüfst, steht unter [E-Rechnung prüfen](/Zettel/export/e-rechnung-pruefen/).

## ZUGFeRD, Factur-X und XRechnung

- **ZUGFeRD** und **Factur-X** sind derselbe Standard unter einem deutschen und einem französischen Namen. Die Rechnung ist eine ganz normale PDF, die du lesen und ausdrucken kannst. In der PDF steckt zusätzlich eine XML-Datei mit denselben Angaben für die Software deiner Kundschaft. Zettel erzeugt dafür eine PDF/A-3, ein Format für die Langzeitarchivierung.
- **XRechnung** ist eine reine XML-Datei ohne PDF. Öffentliche Auftraggeber in Deutschland verlangen sie. Zettel legt sie auf Wunsch als eigene Datei neben die PDF.

Beide Formate folgen der europäischen Norm EN 16931. Du musst dafür nichts einstellen: Jede Rechnung, die du ausstellst, bekommt die eingebettete E-Rechnung. Angebote enthalten keine E-Rechnung.

## Einstellungen → E-Rechnung und PDF

![Die Einstellungen im Bereich E-Rechnung und PDF mit ZUGFeRD-Profil, PDF-Design, Sprache und PDF-Engine.](../../../assets/screenshots/settings-einvoice.png)

Hier legst du das Format und das Aussehen deiner PDFs fest. Mit **Speichern** am unteren Rand übernimmst du die Änderungen.

- **ZUGFeRD-Profil**: legt fest, wie ausführlich das eingebettete XML ist. Siehe unten.
- **PDF-Design**: **Klassisch**, **Modern** oder **Minimal**. Das ist rein optisch, das XML bleibt gleich.
- **Sprache der PDF**: **Deutsch** oder **Englisch**. Das ist die Vorgabe für neue Belege, du kannst sie je Beleg ändern. Das XML bleibt sprachneutral.
- **PDF-Engine**: **WeasyPrint (Standard)** oder **Typst**. Beide erzeugen dieselben Inhalte und dasselbe XML. Typst setzt die PDF mit eigenem Layout. Die Engine gilt für Rechnungen, Angebote und Mahnungen. Das Blatt am Bildschirm ist mit Typst nur eine Annäherung.

### Welches Profil?

| Profil | Wann |
| --- | --- |
| **EN 16931 / Comfort (Standard)** | Die richtige Wahl für fast alle. Deckt alle üblichen Geschäfte zwischen Unternehmen ab und wird als E-Rechnung allgemein akzeptiert. |
| **BASIC (Factur-X 1.0)** | Nur, wenn dein Empfänger ausdrücklich dieses Profil verlangt. Ob es dort als E-Rechnung gilt, klärst du mit deiner Steuerberatung. |
| **EXTENDED (Factur-X 1.0)** | Nur, wenn dein Empfänger ausdrücklich dieses Profil verlangt. Auch hier klärst du mit deiner Steuerberatung, ob es als E-Rechnung gilt. |

Zettel prüft EN 16931 und XRechnung mit dem KoSIT-Prüfwerkzeug, dem Prüfwerkzeug der öffentlichen Verwaltung für E-Rechnungen. BASIC und EXTENDED werden nicht geprüft. Nimm im Zweifel EN 16931. Die Profile MINIMUM und BASIC WL bietet Zettel nicht an.

Der Inhalt ist nicht in allen Profilen gleich. Jedes Profil enthält nur, was sein Schema vorsieht:

- **BASIC** kennt keine lange Beschreibung einer Position und keine BIC (Bankkennung der Bank). Beides fehlt dort im XML, auf der PDF bleibt es stehen.
- **EXTENDED** ist das einzige Profil mit strukturierten Skonto-Angaben.

:::note
Ein Skonto steht bei BASIC, EN 16931 und XRechnung als genormte Zeile in den Zahlungsbedingungen. Bei EXTENDED übergibt Zettel es als strukturierte Angabe.
:::

## Prüfung mit KoSIT

KoSIT ist das Prüfwerkzeug der öffentlichen Verwaltung für E-Rechnungen. Zettel bringt es in den fertigen Versionen mit, eine eigene Java-Installation brauchst du nicht.

- Nach dem Erzeugen einer PDF prüft Zettel automatisch, wenn das Werkzeug verfügbar ist. Fehlt es, vermerkt Zettel nur „nicht validiert“ und blockiert nichts.
- Auf der Rechnung zeigt das Feld **Dateien** das Ergebnis: **KoSIT OK**, **N Meldungen** oder **nicht validiert**, dazu „geprüft am …“.
- **PDF öffnen** → **Validieren** startet die Prüfung erneut. Der Dialog listet jede Meldung mit Schwere, Code, Text und Fundstelle. **Erneut prüfen** wiederholt den Lauf.
- Bei Meldungen empfiehlt Zettel, die Rechnung erst nach einer Korrektur zu versenden.
- Unter **Auswertungen → E-Rechnung prüfen** kannst du außerdem beliebige PDFs und XML-Dateien prüfen, siehe [E-Rechnung prüfen](/Zettel/export/e-rechnung-pruefen/).

## XRechnung für öffentliche Auftraggeber

Behörden und andere öffentliche Auftraggeber verlangen XRechnung (Version 3.0). Dazu brauchst du die **Leitweg-ID** des Auftraggebers. Das ist ein Routing-Code, mit dem die Rechnung beim richtigen Empfänger ankommt, zum Beispiel 04011000-1234512345-35. Den Code teilt dir der Auftraggeber mit. In der E-Rechnung heißt er Käuferreferenz.

### Vorbereitung beim Kunden

1. Öffne den Kunden unter [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/) und klicke auf **Bearbeiten**.
2. Aktiviere im Abschnitt **Steuer und E-Rechnung** das Kästchen **Empfängt XRechnung (öffentlicher Auftraggeber)**.
3. Trage die **Leitweg-ID** ein.
4. Speichere.

Neue Rechnungen für diesen Kunden übernehmen die Leitweg-ID. Im Feld **Leitweg-ID / Käuferreferenz** unter den **Optionen** der Rechnung kannst du sie je Rechnung überschreiben. Eine Stornorechnung übernimmt die Käuferreferenz der Originalrechnung.

### XRechnung exportieren

1. Stelle die Rechnung aus. Entwürfe lassen sich nicht exportieren.
2. Öffne im Menü **…** der Rechnung den Eintrag **XRechnung exportieren**.
3. Fehlen Pflichtangaben, zeigt Zettel die Meldung „XRechnung nicht möglich: Pflichtangaben fehlen“ mit einer Liste. Mit **Firmendaten** und **Kunde bearbeiten** springst du zum Ergänzen. Danach exportierst du erneut.
4. Bei Erfolg meldet Zettel „XRechnung exportiert“. **Ordner öffnen** zeigt die XML-Datei neben der PDF.

Folgende Angaben verlangt die Vorprüfung:

- die Leitweg-ID bzw. Käuferreferenz
- vom Verkäufer: Firmenname, Anschrift, Ansprechpartner (Inhaber:in), Telefonnummer, E-Mail-Adresse, USt-IdNr. oder Steuernummer und die IBAN als Zahlungsweg
- vom Kunden: Anschrift und E-Mail-Adresse

Die Verkäuferdaten pflegst du unter **Einstellungen → Unternehmen** (Firmenname, Anschrift, Inhaber:in, Telefon, E-Mail, IBAN) und **Einstellungen → Steuern** (Steuernummer, USt-IdNr.), siehe [Einstellungen](/Zettel/daten/einstellungen/). Leitweg-ID und Kunden-E-Mail liest Zettel aus den aktuellen Kundendaten, die Anschrift aus der ausgestellten Rechnung.

Der Export besteht die Prüfung des mitgelieferten KoSIT-Werkzeugs im Szenario „EN16931 XRechnung (CII)“. CII (Cross Industry Invoice) ist das XML-Format, in dem die E-Rechnung aufgebaut ist. Das heißt nicht, dass jede Behörde oder jedes Einreichungsportal sie ohne Rückfrage annimmt. Frag im Zweifel beim Empfänger nach.

## Reverse Charge

Reverse Charge ist eine Sonderregel für Geschäfte mit Unternehmen im EU-Ausland und für Ausfuhren in Drittländer: Die Rechnung weist keine deutsche Umsatzsteuer aus. Du wählst es unter **Optionen** der Rechnung bei **Reverse-Charge**:

- **Keine**: normale Rechnung.
- **Innergemeinschaftlich (EU-B2B)**: Geschäft mit einem Unternehmen in einem anderen EU-Land.
- **Ausfuhrlieferung Drittland**: Lieferung oder Leistung in ein Land außerhalb der EU.

Dazu gibst du bei **Art des Umsatzes** an, ob es eine **Sonstige Leistung** oder eine **Lieferung** ist.

Voraussetzungen:

- Du brauchst deine eigene USt-IdNr. unter **Einstellungen → Steuern**.
- Für das EU-Geschäft braucht auch der Kunde eine USt-IdNr.
- Als Kleinunternehmer ist Reverse Charge nicht verfügbar („Nicht verfügbar für Kleinunternehmer (§ 19 UStG).“).

Zettel setzt dann alle Positionen auf 0 Prozent Umsatzsteuer und schreibt auf das Blatt „Ohne Umsatzsteuer (Reverse-Charge).“. Schaltest du es wieder aus, kommen die vorigen Steuersätze zurück. Auf der PDF steht je nach Auswahl und **Art des Umsatzes** ein passender Hinweis, zum Beispiel „Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge, § 13b UStG …)“ bei einer sonstigen Leistung an ein EU-Unternehmen. In der E-Rechnung kennzeichnet Zettel den Fall passend zur Auswahl und fügt den Hinweistext ein. Bei innergemeinschaftlichen Rechnungen ergänzt die XRechnung zusätzlich eine Lieferadresse. Wie diese Umsätze in der Steuer auftauchen, steht unter [Umsatzsteuer-Voranmeldung](/Zettel/steuer/ustva/) und [Zusammenfassende Meldung](/Zettel/steuer/zusammenfassende-meldung/).

## Kleinunternehmer

Als Kleinunternehmer nach § 19 UStG weist deine Rechnung keine Umsatzsteuer aus. Auf dem Blatt steht „Ohne Umsatzsteuerausweis (§ 19 UStG)“, in der E-Rechnung ist die Rechnung als steuerfrei gekennzeichnet. Hast du keine USt-IdNr., verwendet Zettel in der E-Rechnung die Steuernummer. Auf der PDF und in der E-Rechnung steht der Hinweistext, den du unter **Einstellungen → Steuern** einstellst (**Hinweistext nach § 19 UStG**, Vorgabe: „Gemäß § 19 UStG enthält die Rechnung keinen Umsatzsteuerausweis.“). Dort erfasst du auch einen Wechsel der Besteuerung. Mehr dazu unter [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/).

## Was die E-Rechnung noch enthält

- **Leistungszeitraum**: Du gibst entweder einen einzelnen Tag oder einen Zeitraum an, beides zusammen geht nicht. Zusätzlich kann jede Position einen eigenen Zeitraum haben.
- **Detail-Beschreibung**: Die lange Beschreibung einer Position steht zusätzlich zum Namen in der E-Rechnung (im Profil BASIC nur auf der PDF).
- **Stornorechnung**: Sie wird als Gutschrift mit negativen Beträgen eingebettet.
- **Sprache**: Nur die Beschriftungen der PDF sind übersetzt. Die Daten im XML sind sprachneutral.

## Siehe auch

- [Rechnungen](/Zettel/verkauf/rechnungen/)
- [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/)
- [Compliance](/Zettel/recht/compliance/)
- [E-Rechnung prüfen](/Zettel/export/e-rechnung-pruefen/)
- [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/)
