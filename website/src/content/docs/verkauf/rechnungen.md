---
title: Rechnungen
description: Rechnungen schreiben, ausstellen, per Mail verschicken, Zahlungen erfassen und mit einer Stornorechnung korrigieren.
sidebar:
  order: 2
---

Unter **Verkauf → Rechnungen** schreibst du Rechnungen und verfolgst, ob sie bezahlt sind. Zettel erzeugt daraus eine PDF mit eingebetteter E-Rechnung und hält jede ausgestellte Rechnung unveränderlich fest.

![Rechnungsliste mit Status und Filtern](../../../assets/screenshots/invoices.png)

## Die Rechnungsliste

Oben stehen vier Reiter, jeweils mit der Anzahl der Einträge:

- **Alle**: sämtliche Rechnungen.
- **Offen**: ausgestellte Rechnungen mit offenem Betrag, also versendet oder teilbezahlt. Entwürfe, Stornorechnungen und durch eine Stornorechnung ausgeglichene Rechnungen stehen dort nicht.
- **Überfällig und Mahnungen**: überfällige Rechnungen und deine Mahnungen, siehe [Mahnungen](/Zettel/verkauf/mahnungen/).
- **Serien**: Vorlagen für regelmäßige Rechnungen, siehe [Wiederkehrende Rechnungen](/Zettel/verkauf/wiederkehrende-rechnungen/).

In der Seitenleiste zeigt der Eintrag **Rechnungen** die Zahl der überfälligen Rechnungen.

Die Liste lässt sich eingrenzen:

- **Nummer oder Kunde suchen**: Suchfeld für Nummer oder Kundenname.
- **Alle Status**: Auswahl aus Entwurf, Versendet, Teilbezahlt, Bezahlt und Storniert. **Storniert** bezeichnet hier verworfene Entwürfe, siehe weiter unten bei „Entwurf verwerfen oder löschen“. Eine Rechnung mit Stornorechnung behält in der Liste ihren bisherigen Status.
- **Alle Jahre** und **Alle Kunden**: Auswahl nach Jahr und Kunde.
- **Filter**: Menü mit **Nur Stornorechnungen** und **Nur mit Wiedervorlage**. Eine Wiedervorlage ist ein Datum, an dem Zettel dich an die Rechnung erinnert, siehe [Notiz und Wiedervorlage](#notiz-und-wiedervorlage).

Die Spalten sind **Nummer**, **Kunde**, **Datum**, **Fällig**, **Status** und **Betrag**. Stornorechnungen tragen an der Nummer die Markierung **Storno**. Überfällige Rechnungen zeigen, wie viele Tage sie überfällig sind. Eine Zeile unter der Liste fasst die Anzahl, die Summe und die Teilsummen für offen und überfällig zusammen, bei Fremdwährungen je Währung.

Wählst du mehrere Zeilen aus, erscheinen Sammelaktionen:

- **Als versendet markieren**: nur für Entwürfe.
- **Als bezahlt**: markiert die Rechnungen als bezahlt.
- **Löschen**: nur für Entwürfe und verworfene Entwürfe.

Gibt es noch keine Rechnung, steht dort „Noch keine Rechnungen angelegt.“. Passt kein Eintrag zu deinen Filtern, setzt **Filter zurücksetzen** sie zurück.

## Eine Rechnung schreiben

Du schreibst die Rechnung direkt auf einem **Blatt**. Das ist eine Ansicht, die so aussieht wie das spätere Dokument.

1. Klicke in **Verkauf → Rechnungen** auf **Neue Rechnung**. Alternativ öffnest du mit Strg K (Mac: ⌘K) die Suche und wählst **Neue Rechnung**. Auf der Kundenseite legt **Neue Rechnung** die Rechnung gleich für diesen Kunden an.
2. Wähle den Kunden im Adressfeld. Den Kunden legst du vorher unter [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/) an.
3. Prüfe **Rechnungsdatum**, den Leistungszeitpunkt und **Fällig am**.
4. Trage die Positionen ein.
5. Kontrolliere die **Optionen** am Rand.
6. Klicke auf **Entwurf speichern**.

Das Ergebnis ist ein Entwurf. Nur Entwürfe lassen sich bearbeiten.

### Nummer und Entwurf

Eine neue Rechnung hat zunächst keine Rechnungsnummer. Im Feld **Rechnungsnummer** steht „wird beim Ausstellen vergeben“, in der Liste heißt der Entwurf zum Beispiel „Entwurf #ab8c“. Die echte Nummer, zum Beispiel RE-2026-0001, zieht Zettel erst beim Ausstellen und richtet sie nach dem Rechnungsdatum. Dadurch entstehen keine Lücken, wenn du einen Entwurf verwirfst. Wie die Nummern aufgebaut sind, stellst du unter **Einstellungen → Belege und Nummern** ein, siehe [Einstellungen](/Zettel/daten/einstellungen/).

### Daten

- **Rechnungsdatum**: Datum auf der Rechnung. Bei einer Stornorechnung heißt das Feld **Stornodatum**.
- **Leistungsdatum**: der Tag, an dem du geliefert oder geleistet hast. Wenn du über einen Zeitraum abrechnest, wähle **Stattdessen einen Zeitraum angeben** und trage **Leistung von** und **Leistung bis** ein. Es gilt entweder der Tag oder der Zeitraum, nicht beides.
- **Fällig am**: Zahlungsziel. Das Datum folgt der Zahlungsfrist in Tagen, bis du es selbst änderst. Die Frist stellst du unter **Einstellungen → Belege und Nummern** ein (**Standard-Zahlungsfrist (Tage)**).
- **Zahlungsbedingungen**: Text zur Zahlung. Vorbelegt ist „Zahlbar innerhalb von N Tagen ohne Abzug.“.
- **Fußtext**: freier Text unter den Positionen, zum Beispiel ein Dank oder ein Hinweis zur Leistung. Er ist freiwillig.

### Positionen

Jede Position hat **Leistung**, **Menge**, **Einheit**, **Einzelpreis**, **USt** und **Betrag**. Die Menge darf bis zu vier Nachkommastellen haben. Als Umsatzsteuersatz stehen 0, 7 und 19 Prozent zur Verfügung.

- **Position** fügt eine Zeile hinzu. Mit den Pfeilen oder durch Ziehen änderst du die Reihenfolge, mit dem Papierkorb entfernst du eine Zeile. Die letzte verbleibende Position lässt sich nicht entfernen.
- **Aus Katalog** fügt eine gespeicherte Leistung ein, siehe [Katalog](/Zettel/verkauf/katalog/).
- **Aus offenen Zeiten** fügt nichts in die Rechnung ein, sondern öffnet die Zeiterfassung mit den offenen Zeiten dieses Kunden. Dort rechnest du sie ab, siehe [Zeiterfassung](/Zettel/verkauf/zeiten/). Die Schaltfläche erscheint nur bei einer neuen Rechnung (keine Stornorechnung), wenn der gewählte Kunde noch nicht abgerechnete Zeiten hat.
- **Detail-Beschreibung** öffnet unter der Position ein Textfeld für eine lange Beschreibung. **Detail entfernen** nimmt sie wieder weg.
- **Leistungsdatum** an einer Position öffnet ein Fenster, in dem du **Einzeltag** oder **Zeitraum** wählst. Das ist nützlich, wenn einzelne Positionen zu verschiedenen Zeiten geleistet wurden. Mit **Fertig** übernimmst du die Angabe, mit **Entfernen** löschst du sie.

Einen Rabatt außer dem Skonto kennt Zettel nicht.

:::note
Bei einer gespeicherten Rechnung bleiben die Beträge unverändert, bis du Menge oder Preis einer Position änderst.
:::

### Optionen am Rand

- **Währung** und **Wechselkurs**: Rechnest du in einer anderen Währung als Euro, trägst du den Kurs als „1 EUR = X Währung“ ein. Die Schaltfläche **EZB-Kurs** holt den Tageskurs der Europäischen Zentralbank. Zur Auswahl stehen EUR, USD, GBP, CHF, AUD, CAD, JPY, NOK, SEK, DKK, PLN und CZK. Den Euro-Betrag hält Zettel mit dem Kurs fest, die Buchhaltung und der DATEV-Export rechnen damit. Eine Stornorechnung übernimmt Währung und Kurs der Originalrechnung.
- **Sprache der PDF**: Deutsch oder Englisch. Das gilt nur für die Beschriftungen der PDF, die eingebettete E-Rechnung bleibt sprachneutral. Den Standard stellst du unter **Einstellungen → E-Rechnung und PDF** ein, siehe [E-Rechnung](/Zettel/verkauf/e-rechnung/).
- **Reverse-Charge** und **Art des Umsatzes**: für Geschäfte mit Kunden im EU-Ausland und in Drittländern. Reverse Charge heißt: Die Rechnung weist keine deutsche Umsatzsteuer aus, bei Geschäften innerhalb der EU schuldet der Kunde sie. Mehr dazu unter [E-Rechnung](/Zettel/verkauf/e-rechnung/#reverse-charge).
- **Skonto bei früher Zahlung anbieten**: Ein Skonto ist ein Preisnachlass bei schneller Zahlung. Du legst den Prozentsatz (0,1 bis 20) und die Frist **Innerhalb (Tage)** (1 bis 60) fest. Der Hinweis steht auf der Rechnung und in der eingebetteten E-Rechnung. Vorgaben für neue Rechnungen stellst du unter **Einstellungen → Belege und Nummern** ein.
- **Leitweg-ID / Käuferreferenz**: erscheint nur bei Kunden, die XRechnung empfangen, siehe [E-Rechnung](/Zettel/verkauf/e-rechnung/).

Daneben zeigt ein Feld **Kunde** die E-Mail-Adresse, die Leitweg-ID und den offenen Betrag des Kunden.

:::note[Kleinunternehmer]
Bist du Kleinunternehmer, weist die Rechnung keine Umsatzsteuer aus. Auf dem Blatt steht der Hinweis „Ohne Umsatzsteuerausweis (§ 19 UStG)“. Eine gespeicherte Rechnung behält den Status, mit dem sie angelegt wurde. Mehr dazu unter [Kleinunternehmerregelung](/Zettel/steuer/kleinunternehmer/).
:::

## Rechnung ausstellen

Ausstellen heißt: Die Rechnung bekommt ihre Nummer, gilt als versendet und wird versiegelt. Versiegeln bedeutet, dass Zettel einen Fingerabdruck des Inhalts festhält, an dem sich spätere Änderungen erkennen lassen. Danach kannst du sie nicht mehr bearbeiten. Zettel sperrt das Ausstellen, solange Firmenname, Anschrift und Steuernummer oder USt-IdNr. fehlen, und verweist auf die Einstellungen.

1. Öffne den Entwurf.
2. Klicke auf **Rechnung ausstellen**.
3. Prüfe im Dialog das Datum **Versendet am**. Vorgabe ist heute. Liegt es vor dem Rechnungsdatum oder in der Zukunft, warnt Zettel.
4. Bestätige. Zettel vergibt die Nummer und erzeugt anschließend die PDF.

Auch **Per E-Mail senden** und **Als versendet markieren** stellen einen Entwurf aus. **Als versendet markieren** erzeugt dabei keine PDF, das kannst du später mit **PDF erzeugen** nachholen.

Der Fortschritt steht oben auf der Rechnung: **Entwurf**, **Ausgestellt**, **Versendet**, **Bezahlt**. Bei Teilzahlungen steht dort **Teilbezahlt**.

### Zurück zu Entwurf

Hast du sofort einen Fehler bemerkt, hilft **Zurück zu Entwurf** im Menü **…**. Das geht nur, wenn die Rechnung versendet ist, noch keine Zahlung gebucht wurde und keine Stornorechnung existiert. Die Nummer bleibt erhalten, beim erneuten Ausstellen wird die Rechnung wieder versiegelt. Eine PDF, die du schon verschickt hast, passt dann nicht mehr zur Rechnung.

## PDF und Vorschau

Mit **PDF-Vorschau** siehst du den Entwurf, wie er später aussieht. Die Vorschau trägt auf jeder Seite den Aufdruck „ENTWURF“, hat keine Nummer und kein Siegel, enthält keine E-Rechnung und keinen Zahlungs-QR-Code und wird nirgends archiviert. Sie ist kein Beleg. Zettel legt sie nur vorübergehend in einem Zwischenordner ab.

Das Blatt auf dem Bildschirm entsteht aus denselben Vorlagen wie die PDF, ist aber nur eine Ansicht. Maßgeblich ist die archivierte PDF. Seitenumbrüche siehst du nur in der PDF und in der Vorschau.

Beim Ausstellen erzeugt Zettel die endgültige PDF:

- Sie liegt im Unterordner `Rechnungen` deines Dokumente-Ordners und heißt wie die Nummer, zum Beispiel `RE-2026-0001.pdf`. Im Normalbetrieb ist das **Dokumente → Zettel → Rechnungen**, andere Datenbestände haben einen eigenen Ordner, siehe [Speicherorte](/Zettel/daten/speicherorte/#der-dokumente-ordner).
- Sie ist eine PDF/A-3 mit eingebetteter E-Rechnung. PDF/A ist ein Format für die Langzeitarchivierung, die E-Rechnung steckt als XML-Datei in der PDF.
- Bei Rechnungen in Euro mit hinterlegter IBAN erscheint automatisch ein Girocode. Das ist ein QR-Code, den deine Kundschaft in der Banking-App scannt.
- Drei Designs stehen zur Wahl: **Klassisch**, **Modern** und **Minimal**. Das Design stellst du unter **Einstellungen → E-Rechnung und PDF** ein.

![Erzeugtes PDF/A-3 mit Girocode, Factur-X-XML eingebettet](../../../assets/screenshots/pdf-preview.png)

### PDF-Versionen

Erzeugst du die PDF neu (Menü **…** → **PDF neu erzeugen**), landet die alte Datei im Unterordner `Rechnungen/Versionen`. Die aktuelle PDF behält den Namen der Rechnung. Im Feld **Dateien** auf der Rechnung siehst du alle Versionen („N PDF-Versionen“), die aktuelle trägt die Markierung **Aktuell**. **Öffnen** zeigt die PDF, **Im Ordner zeigen** öffnet den Speicherort.

### Prüfung der E-Rechnung

Nach dem Erzeugen prüft Zettel die PDF automatisch mit dem KoSIT-Prüfwerkzeug (dem Prüfwerkzeug der öffentlichen Verwaltung für E-Rechnungen), falls es verfügbar ist. Die Meldung lautet entweder „PDF erstellt · ZUGFeRD-konform“ oder „PDF erstellt · N KoSIT-Meldungen“ mit dem Hinweis, erst nach einer Korrektur zu versenden. Im Feld **Dateien** zeigt eine Markierung das Ergebnis: **KoSIT OK**, **N Meldungen** oder **nicht validiert**. Über den Pfeil neben **PDF öffnen** → **Validieren** startest du die Prüfung erneut. Die Prüfung blockiert nichts, sie warnt nur. Einzelheiten stehen unter [E-Rechnung](/Zettel/verkauf/e-rechnung/).

![Rechnung als Blatt, daneben Zahlung, PDF-Versionen und die bestandene KoSIT-Prüfung (ZUGFeRD-konform)](../../../assets/screenshots/invoice-validated.png)

## Per E-Mail senden

**Per E-Mail senden** übergibt die PDF und den Empfänger an dein Mail-Programm. Zettel versendet selbst nichts und braucht keine Mail-Zugangsdaten. Klappt die Übergabe mit Anhang nicht, öffnet sich eine neue Mail ohne Anhang, der PDF-Ordner wird gezeigt und Zettel weist darauf hin, die PDF von Hand anzuhängen.

Die Schaltfläche ist deaktiviert, solange beim Kunden keine E-Mail-Adresse steht. Bei einem Entwurf fragt Zettel zuerst nach dem Ausstellen und öffnet dann das Mail-Programm. Eine Kopie der gesendeten Mail speichert Zettel nicht, die Mail archivierst du selbst.

Betreff und Text stellst du unter **Einstellungen → E-Mail-Vorlagen** ein, getrennt für Rechnung, Angebot und Mahnung. Du kannst die Platzhalter `{nummer}`, `{betrag}`, `{faellig}`, `{firma}` und `{kunde}` verwenden. Ein leeres Feld nimmt den Standardtext. Vorgabe für den Betreff ist „Rechnung {nummer}“. Stornorechnungen haben einen festen eigenen Text.

## Zahlungen erfassen

1. Öffne die ausgestellte Rechnung.
2. Klicke auf **Zahlung erfassen**.
3. Prüfe **Zahldatum** und **Betrag**. Der offene Betrag ist vorausgefüllt. Eine **Notiz** ist freiwillig. Ein Betrag über dem offenen Betrag wird abgelehnt („Der Zahlbetrag übersteigt den offenen Betrag der Rechnung.“).
4. Bestätige.

Ist der volle Betrag gezahlt, steht die Rechnung automatisch auf **Bezahlt**, bei weniger auf **Teilbezahlt**.

Im Feld **Zahlung** siehst du den offenen Betrag, einen Fortschrittsbalken und alle Zahlungen. Mit dem Entfernen-Symbol löschst du eine Zahlung nach Rückfrage („Zahlung entfernen?“). Die einzige Zahlung einer bezahlten Rechnung lässt sich nicht entfernen, außer Stornorechnungen gleichen die Rechnung aus.

Alternativ markierst du im Menü **…** die Rechnung mit **Als bezahlt markieren** als bezahlt. Im Dialog fragt Zettel das **Zahldatum** ab und warnt, wenn es vor dem Rechnungs- oder Versanddatum oder in der Zukunft liegt. Bei einer teilbezahlten Rechnung heißt der Eintrag **Restbetrag als bezahlt markieren** und bucht den Rest. Wie du Zahlungen aus dem Kontoauszug zuordnest, steht unter [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/).

Ist ein Skonto vereinbart, zeigt das Feld **Skonto** den Prozentsatz und das Datum, bis zu dem er gilt, mit der Markierung **noch gültig**, **abgelaufen** oder **Rechnung bezahlt**.

### Notiz und Wiedervorlage

Im Feld **Notiz und Wiedervorlage** hältst du interne Hinweise fest. Sie erscheinen nicht auf der Rechnung. Bei **Wiedervorlage am** trägst du ein Datum ein, an dem Zettel dich in der Übersicht erinnert.

## Überfällig: Mahnung erstellen

Ist eine Rechnung überfällig, bietet Zettel auf der Rechnung **Erinnerung erstellen**, **Mahnung erstellen** oder **Letzte Mahnung erstellen** an, je nach Stufe. Mehr dazu unter [Mahnungen](/Zettel/verkauf/mahnungen/).

## Eine Rechnung korrigieren oder entfernen

Eine Rechnung mit Nummer kannst du nicht löschen. Das verlangen die Regeln der ordnungsgemäßen Buchführung, siehe [GoBD](/Zettel/recht/gobd/). Du korrigierst sie mit einer Stornorechnung.

### Stornorechnung

1. Öffne die Rechnung. Sie muss versendet, teilbezahlt oder bezahlt sein.
2. Wähle im Menü **…** den Eintrag **Stornorechnung erstellen**.
3. Zettel legt einen Entwurf an, der alle Positionen mit negativem Vorzeichen spiegelt. Kunde, Umsatzart, Währung, Kleinunternehmer-Status und Käuferreferenz kommen von der Originalrechnung.
4. Für eine Teilgutschrift senkst du Mengen oder entfernst Positionen, die nicht erstattet werden.
5. Stelle den Entwurf mit **Stornorechnung ausstellen** aus.

Zu jeder Rechnung gibt es höchstens eine Stornorechnung. Eine Stornorechnung wird nicht durch eine weitere korrigiert. Bis du sie ausstellst, bleibt die Rechnung offen und zeigt „Storno in Vorbereitung“. Danach zeigt die Rechnung „Storniert“ als Fortschritt und Hinweis, bei einer Teilgutschrift „Teilweise storniert“ mit dem Restbetrag. Eine vollständig stornierte Rechnung gilt als erledigt, sie wird nicht mehr gemahnt.

Eine ausgestellte Stornorechnung öffnest du mit **Zurück zu Entwurf** wieder, solange noch nichts darauf gebucht ist.

### Entwurf verwerfen oder löschen

Einen Entwurf ohne Nummer entfernst du mit **Löschen**. Er verschwindet vollständig. Mit **Entwurf stornieren** markierst du ihn stattdessen als storniert. Er bleibt in der Liste mit dem Status **Storniert**, lässt sich nicht mehr bearbeiten und gibt die verknüpften Zeiteinträge wieder frei. Ein Entwurf, der durch **Zurück zu Entwurf** schon eine Nummer hat, lässt sich weder löschen noch verwerfen.

### Zeiten wieder freigeben

Hast du eine Rechnung aus Zeiteinträgen komplett storniert, gibt **Zeiten wieder freigeben** im Menü **…** die Einträge nach Rückfrage frei. Dann kannst du sie neu abrechnen. Bei einer Teilgutschrift bleiben sie gesperrt. Mehr dazu unter [Zeiterfassung](/Zettel/verkauf/zeiten/).

## Weitere Aktionen im Menü …

- **Als wiederkehrende Rechnung speichern**: legt aus der Rechnung eine Vorlage in **Serien** an, siehe [Wiederkehrende Rechnungen](/Zettel/verkauf/wiederkehrende-rechnungen/). Bei Rechnungen in Fremdwährung ist das nicht möglich, weil Serien immer in Euro rechnen.
- **XRechnung exportieren**: erzeugt die E-Rechnung als eigene XML-Datei, siehe [E-Rechnung](/Zettel/verkauf/e-rechnung/).

Im Feld **Verlauf** siehst du, wann die Rechnung versiegelt wurde („Versiegelt am …“). **Alles zeigen** öffnet das Änderungsprotokoll. Zu Siegel und Protokoll siehe [GoBD](/Zettel/recht/gobd/).

## Siehe auch

- [Angebote](/Zettel/verkauf/angebote/): ein Angebot in eine Rechnung umwandeln
- [E-Rechnung](/Zettel/verkauf/e-rechnung/): Profile, XRechnung und Prüfung
- [Mahnungen](/Zettel/verkauf/mahnungen/)
- [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/)
- [Einstellungen](/Zettel/daten/einstellungen/)
