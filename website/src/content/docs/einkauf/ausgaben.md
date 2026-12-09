---
title: Ausgaben
description: Eingangsrechnungen und Belege erfassen, Zahlungen und Skonto buchen, Belege vom Handy übernehmen.
sidebar:
  order: 1
---

Unter **Einkauf → Ausgaben** erfasst du, was du bei Lieferanten gekauft hast: Eingangsrechnungen, Abos, Material. Zettel nennt das „Ausgabe“. Jede Ausgabe hat einen Lieferanten, Positionen mit Kategorie und Umsatzsteuer, einen Beleg und eine Zahlung.

![Liste der Ausgaben mit Status und Beträgen](../../../assets/screenshots/expenses.png)

## Die Liste

Die Liste zeigt je Ausgabe die interne Nummer, den Lieferanten, die Kategorie, die Beleg-Nr. des Lieferanten, das Datum, die Fälligkeit, den Status und den Bruttobetrag. Mit den Filtern grenzt du nach Status, Jahr, Lieferant und Kategorie ein; ein Suchfeld gibt es auch. Unter der Liste stehen die Anzahl, die Summe und der noch offene Betrag der angezeigten Ausgaben.

Neben „Alle“ gibt es den Reiter „Wiederkehrende Ausgaben“. Er ist unter [Wiederkehrende Ausgaben](/Zettel/einkauf/wiederkehrende-ausgaben/) beschrieben.

Die interne Nummer vergibt Zettel selbst. Die „Beleg-Nr.“ ist die Rechnungsnummer deines Lieferanten.

Diese Status gibt es:

| Status | Bedeutung |
|---|---|
| Offen | Erfasst, noch nichts bezahlt. Jede neue Ausgabe beginnt hier. |
| Teilbezahlt | Ein Teil des Betrags ist bezahlt. |
| Bezahlt | Der volle Betrag ist bezahlt. |
| Storniert | Die Ausgabe ist storniert. |
| Entwurf | Ein Entwurf. Neue Ausgaben beginnen nicht hier, den Status kennst du nur von Ausgaben aus älteren Datenständen. Ein Entwurf lässt sich über die Liste löschen. |

## Ausgabe mit Beleg erfassen

![Eine offene Ausgabe mit hinterlegtem Beleg, Lieferant, Rechnungsdatum, Fälligkeit und zwei Positionen.](../../../assets/screenshots/expense-editor.png)

Am schnellsten geht es mit dem Beleg. Zettel liest ihn und füllt das Formular vor.

1. Öffne **Einkauf → Ausgaben** und klicke „Ausgabe erfassen“.
2. Ziehe den Beleg in das Feld „Beleg hierher ziehen.“ oder klicke „Datei wählen“.
3. Warte, bis „Beleg wird gelesen…“ verschwindet. Zettel füllt aus, was er im Beleg findet.
4. Prüfe alle Felder und ergänze, was fehlt (siehe [Felder im Formular](#felder-im-formular)).
5. Klicke „Speichern“. Mit „Speichern und weitere erfassen“ bleibst du im Formular und beginnst die nächste Ausgabe.

Du kannst den Beleg auch schon auf der Ausgabenliste ablegen. Eine einzelne Datei öffnet dann das Formular mit dem Beleg. Mehrere Dateien auf einmal landen im Eingangsordner (siehe [Eingangsordner](#eingangsordner-belege-sammeln)). Dasselbe gilt im Formular: Eine Ausgabe nimmt einen Beleg, die übrigen Dateien warten unter „Zu erfassen“.

Die Befehlspalette (Strg K, auf dem Mac ⌘K) bietet „Neue Ausgabe“ von jeder Seite aus.

:::note
Die Felder sind nur ein Vorschlag. Zettel liest nicht jeden Beleg richtig. Du prüfst und bestätigst jede Ausgabe selbst.
:::

## Welche Belege Zettel liest

Als Beleg nimmt Zettel PDFs, E-Rechnungen als XML und Fotos oder Scans (JPG, PNG, HEIC, TIFF, WebP). Eine E-Rechnung ist eine Rechnung mit maschinenlesbaren Daten; mehr dazu unter [E-Rechnung](/Zettel/verkauf/e-rechnung/). Wie gut Zettel Felder vorfüllt, hängt von der Belegart ab:

| Belegart | Was Zettel macht |
|---|---|
| PDF mit eingebetteter E-Rechnung (ZUGFeRD oder Factur-X) | Liest Lieferant, Nummer, Daten, Positionen und Beträge aus den Daten. |
| E-Rechnung als reine XML-Datei (XRechnung und andere Rechnungen im Format CII oder UBL, zwei gängigen XML-Aufbauten für E-Rechnungen) | Liest dieselben Felder aus der Datei. |
| PDF mit Text, aber ohne E-Rechnung | Schlägt Rechnungsnummer, Datum, Betrag und Lieferant aus dem Text vor. |
| Foto oder Scan, auch ein gescanntes PDF | Liest den Text mit der Texterkennung deines Betriebssystems und schlägt Betrag, Datum, Rechnungsnummer und Lieferant vor. Bei einem gescannten PDF liest die Texterkennung die ersten drei Seiten. |

Die Texterkennung gehört zu Windows und macOS. Zettel bringt kein eigenes Texterkennungsprogramm mit. Sie läuft auf deinem Rechner; kein Bild und kein erkannter Text verlässt ihn. Unter Linux gibt es sie nicht, dort trägst du die Werte von Hand ein.

Aus Text und Texterkennung kennt Zettel nur den Gesamtbetrag. Daraus macht er eine einzige Position „Pauschal“ mit 19 % Umsatzsteuer (bei Reverse Charge, wenn du statt des Lieferanten die Steuer schuldest, mit 0 %) und rechnet den Betrag auf netto zurück. Gilt für deinen Beleg ein anderer Satz oder gibt es mehrere Sätze, korrigierst du die Position. Bei Text und Texterkennung weist Zettel dich darauf hin, alle Werte zu prüfen. Findet er nichts, steht dort „Nichts zum Übernehmen gefunden“, und du trägst die Angaben von Hand ein. Der Beleg bleibt trotzdem der Beleg dieser Ausgabe, auch wenn Zettel ihn nicht lesen konnte.

**Gutschriften und fremde Währungen:** Eine Gutschrift deines Lieferanten und eine Rechnung in einer anderen Währung als Euro übernimmt Zettel nicht in die Beträge. Er sagt dir das, und du trägst die Beträge in Euro von Hand ein.

### Der Lieferant

Zettel sucht den Lieferanten über die USt-IdNr. und über den Namen. Findet er einen, wählt er ihn aus. Liest Zettel eine E-Rechnung und findet keinen Lieferanten, erscheint „Kein passender Lieferant — bitte anlegen oder oben auswählen.“ mit der Schaltfläche „Lieferant anlegen“. Der Dialog ist dann mit den Angaben des Verkäufers aus der E-Rechnung vorbelegt. Auch beim Einlesen aus Text oder Texterkennung kann Zettel einen Lieferanten zuordnen („über den Text zugeordnet“); findet er keinen, bekommst du nur den Hinweis, die Felder zu prüfen. Die Schaltfläche „Lieferant anlegen“ steht auch neben dem Lieferantenfeld; die Ausgabe bleibt beim Anlegen unverändert. Mehr zu Lieferanten unter [Kunden und Lieferanten](/Zettel/kontakte/kunden-und-lieferanten/).

### Prüfung der E-Rechnung

Liest Zettel eine E-Rechnung ein, prüft er sie gegen die Norm EN 16931 (mit dem KoSIT-Validator, dem Prüfwerkzeug der öffentlichen Verwaltung für E-Rechnungen). Das Ergebnis steht neben dem Beleg: „EN 16931-konform (KoSIT)“, „Validierung fehlgeschlagen“ oder „Nicht validiert (Validator offline)“. Zettel speichert das Ergebnis mit der Ausgabe. Mehr dazu unter [E-Rechnung prüfen](/Zettel/export/e-rechnung-pruefen/).

### Wo der Beleg liegt

Beim Speichern kopiert Zettel den Beleg in den Dokumente-Ordner, nach `Eingangsrechnungen/<Lieferant>/`. Das gilt auch für XML-Dateien und Fotos. Bei einer reinen XML-E-Rechnung ist die XML-Datei das Original. Der Beleg kommt außerdem ins Jahresarchiv. Wo der Dokumente-Ordner liegt, steht unter [Speicherorte](/Zettel/daten/speicherorte/).

Einen Beleg ersetzt du in einer bestehenden Ausgabe, indem du eine neue Datei in das Feld ziehst. Der neue Beleg ersetzt den alten beim Speichern. Eine Ausgabe hat einen Beleg: Ziehst du mehrere Dateien auf eine bestehende Ausgabe, nimmt Zettel die erste.

## Felder im Formular

**Lieferant und Beleg**

- „Lieferant“ (Pflicht): Wähle einen vorhandenen Lieferanten oder lege mit „Lieferant anlegen“ einen neuen an.
- „Beleg-Nr. des Lieferanten“: Die Rechnungsnummer deines Lieferanten.
- „Rechnungsdatum“ (Pflicht) und „Fällig am“.

**Positionen**

Jede Position hat Beschreibung, Kategorie, Menge, Einzelpreis, USt-Satz und eine Summe. Mit „Position“ fügst du eine hinzu, mit „Aus Katalog“ übernimmst du einen Artikel aus deinem [Katalog](/Zettel/verkauf/katalog/). Den Gesamtbetrag zeigt die Leiste am unteren Rand.

**Interne Notiz:** Nur für dich. Sie taucht auf keinem Beleg auf.

Zettel warnt vor einer Dublette. Gibt es für denselben Lieferanten schon eine Ausgabe mit derselben Beleg-Nr. (ohne Beleg-Nr.: mit demselben Betrag und Datum), fragt „Mögliche Dublette“, ob du trotzdem speichern willst.

### Kategorie

Die Kategorie einer Position bestimmt, in welcher Zeile der [Anlage EÜR](/Zettel/steuer/euer/) sie landet und auf welches Konto der [DATEV-Export](/Zettel/export/datev/) sie bucht. Du wählst sie aus der Liste, oder du trägst über „— frei eintragen —“ einen eigenen Text ein. Ausgaben ohne Kategorie stehen in „Übrige unbeschränkt abziehbare Betriebsausgaben“.

Eigene Kategorien legst du unter **Einstellungen → Ausgabenkategorien** an; siehe [Einstellungen](/Zettel/daten/einstellungen/). Archivierte Kategorien fehlen in der Auswahl für neue Positionen; Ausgaben, die sie schon tragen, zeigen sie weiter.

Hat ein Lieferant eine „Standard-Kategorie“, trägt Zettel sie bei neuen Ausgaben dieses Lieferanten vor.

Käufe, die du über mehrere Jahre abschreibst, gehören in die Kategorie „Anlagegut (wird abgeschrieben)“. Siehe [Anlagen](/Zettel/finanzen/anlagen/).

### Umsatzsteuer und Vorsteuer

Die Vorsteuer ist die Umsatzsteuer, die dir dein Lieferant berechnet hat. Bist du regelbesteuert, holst du sie dir über die [UStVA](/Zettel/steuer/ustva/) zurück (Kennzahl 66, die Feldnummer im Formular der Voranmeldung). Das Feld „Umsatzsteuer“ legt fest, wie Zettel die Ausgabe behandelt:

| Auswahl | Wann |
|---|---|
| Mit Umsatzsteuer auf der Rechnung | Eine normale Rechnung mit ausgewiesener Umsatzsteuer, oder ohne, etwa von einem Kleinunternehmer. Den Satz wählst du je Position (0 %, 7 %, 19 %). |
| § 13b: Leistung eines Unternehmers aus der EU | Der Lieferant berechnet keine Umsatzsteuer, du schuldest sie (Voranmeldung Kennzahl 46 und 47). Den Steuersatz wählst du je Position. |
| § 13b: Leistung eines Unternehmers aus dem Drittland | Der Lieferant sitzt außerhalb der EU und berechnet keine Umsatzsteuer, du schuldest sie (Kennzahl 84 und 85). Den Steuersatz wählst du je Position. |
| Innergemeinschaftlicher Erwerb: Ware aus der EU | Ware von einem EU-Lieferanten ohne Umsatzsteuer: Du schuldest die Erwerbsteuer (Kennzahl 89 zu 19 %, 93 zu 7 %) und ziehst sie als Vorsteuer ab (61). Als Kleinunternehmer nur mit deiner USt-IdNr. oder über der Erwerbsschwelle von 12.500 €, dann ohne Abzug. |

Zu jeder Auswahl zeigt das Formular einen Hinweis mit denselben Angaben.

Bist du Kleinunternehmer, kannst du keine Vorsteuer abziehen: Die Ausgabe zählt dann brutto. Ob das für eine Ausgabe gilt, hängt vom Status an ihrem Rechnungsdatum ab. Siehe [Kleinunternehmer](/Zettel/steuer/kleinunternehmer/).

## Zahlung und Status

Eine Ausgabe zählt in der Anlage EÜR an dem Tag, an dem du sie bezahlst, nicht am Rechnungsdatum. Deshalb hält Zettel Zahlungen fest.

**Zahlung erfassen**

1. Öffne die Ausgabe und gehe zum Abschnitt „Zahlung“.
2. Klicke „Zahlung erfassen“. Hast du Änderungen im Formular, speichert Zettel sie zuerst, denn eine Zahlung sperrt die Ausgabe für Änderungen.
3. Trage „Zahldatum“ und „Betrag (€)“ ein. Der Betrag ist mit dem offenen Rest vorbelegt.
4. Wähle die „Zahlungsart“: Bank oder Bar. Eine „Notiz (optional)“ ist möglich, etwa „Anzahlung“.
5. Klicke „Erfassen“.

Ist alles bezahlt, steht die Ausgabe auf „Bezahlt“. Bleibt ein Rest offen, steht sie auf „Teilbezahlt“. Mehr als den offenen Betrag nimmt Zettel nicht an. Bei einer Ausgabe über 0,00 € gibt es statt der Zahlung die Schaltfläche „Als bezahlt markieren“.

Mit dem Papierkorb-Symbol neben einer Zahlung entfernst du sie wieder. Zahlungen, die aus dem [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/) kommen, tragen die Markierung „Kontoauszug“; entfernst du sie, ist der Kontoumsatz danach wieder offen.

**Mehrere Ausgaben auf einmal bezahlen:** Markiere sie in der Liste und klicke „Als bezahlt“. Zettel fragt das Zahldatum ab (heute ist vorgewählt) und erfasst für jede Ausgabe eine Zahlung über ihren offenen Betrag. Das geht nur für offene und teilbezahlte Ausgaben.

:::caution
Eine ganz oder teilweise bezahlte oder stornierte Ausgabe lässt sich nicht mehr ändern („Bezahlte oder stornierte Ausgaben sind unveränderlich. Entferne erst die Zahlungen.“). Willst du eine bezahlte oder teilbezahlte Ausgabe korrigieren, entferne zuerst ihre Zahlungen.
:::

### Skonto

Skonto ist ein Preisnachlass, den dein Lieferant für schnelles Zahlen gibt. Hast du eine Ausgabe teilweise bezahlt und der Rest ist der Skonto, buchst du ihn aus.

1. Öffne die teilbezahlte Ausgabe.
2. Klicke im Abschnitt „Zahlung“ auf „Rest als Skonto ausbuchen“.
3. Prüfe das „Skontodatum“. Vorgewählt ist der Tag der letzten Zahlung.
4. Der Dialog zeigt den „Skonto (brutto)“ und die „Vorsteuer-Korrektur (Kz 66)“. Klicke „Ausbuchen“.

Danach steht die Ausgabe auf „Bezahlt“.

Das bewirkt der Skonto:

- Er senkt deine Vorsteuer. Er mindert Kennzahl 66 der Voranmeldung in dem Zeitraum, in dem das Skontodatum liegt, getrennt nach den Steuersätzen der Ausgabe (§ 17 Abs. 1 Satz 2 UStG). Das gilt auch, wenn du inzwischen Kleinunternehmer bist; dann entsteht eine Zahllast mit fälliger Voranmeldung.
- Die Anlage EÜR zählt weiter nur die Zahlungen, nicht den Skonto.
- Der DATEV-Export bucht den Skonto auf „Erhaltene Skonti“.
- Zahlungen lassen sich nicht ändern, solange der Skonto besteht. Entferne zuerst den Skonto (Papierkorb-Symbol neben dem Skonto).

Das Ausbuchen geht nicht bei Ausgaben mit Reverse Charge (§ 13b UStG, innergemeinschaftlicher Erwerb), bei Gutschriften, bei Ausgaben ohne Zahlung und bei Ausgaben, die schon bezahlt sind oder schon einen Skonto haben. Das Skontodatum darf nicht vor dem Rechnungsdatum liegen. Gehört zur Ausgabe ein Anlagegut, mindert der Skonto dessen Anschaffungskosten; die ziehst du im Anlagegut selbst ohne Vorsteuer ab.

Ordnest du im Bank-Abgleich eine Zahlung zu, die höchstens 3 % des Betrags offen lässt, bietet Zettel „Rest als Skonto ausbuchen“ gleich an.

## Stornieren und löschen

Das Menü „⋯“ oben im Formular bietet:

- „Als wiederkehrende Ausgabe anlegen“: macht aus der Ausgabe eine Vorlage, siehe [Wiederkehrende Ausgaben](/Zettel/einkauf/wiederkehrende-ausgaben/).
- „Stornieren“: nur für offene Ausgaben. Die Ausgabe bleibt für den DATEV-Export erhalten.
- „Löschen“: nur ohne Zahlung. Der Datensatz wird unwiderruflich entfernt.

In der Liste löschst du mehrere Ausgaben auf einmal mit „Löschen“, aber nur Entwürfe und stornierte. Offene und bezahlte bleiben unangetastet.

## Eingangsordner: Belege sammeln

Der Eingangsordner ist ein Ablageort für Belege, die du noch nicht erfasst hast. Er heißt `Eingang` und liegt im Dokumente-Ordner.

Was dort liegt, zeigt die Ausgabenliste im Abschnitt „Zu erfassen“. Dort steht je Datei der Name und das Datum. Zwei Schaltflächen gehören dazu:

- „Erfassen“ öffnet eine neue Ausgabe mit dem Beleg. Nach dem Speichern liegt das Original unter `Eingangsrechnungen/<Lieferant>/` und verschwindet aus dem Eingang.
- „Aussortieren“ verschiebt die Datei nach `Eingang/Aussortiert/`. Zettel löscht nichts.

Die Schaltfläche „Eingangsordner“ oben in der Liste öffnet den Ordner im Dateimanager. Dateien, die du dort ablegst oder die dein Handy über einen synchronisierten Ordner dorthin bringt, erscheinen beim nächsten Öffnen der Liste oder wenn das Zettel-Fenster wieder den Fokus bekommt. Zettel beobachtet den Ordner auf deinem Rechner nicht im Hintergrund. Bist du mit einem [Zettel Server](/Zettel/server/desktop-verbinden/) verbunden, lädt die Liste außerdem neu, sobald der Server eine Änderung im Eingang meldet, etwa einen Beleg vom Handy.

Auf der Übersicht erinnert die Liste „Zu erledigen“ an wartende Belege („… im Eingangsordner“).

Ein Backup enthält die Belege im Eingangsordner. Siehe [Backup](/Zettel/daten/backup/).

## Belege vom Handy

Mit der Handy-App fotografierst du einen Beleg oder wählst eine Datei (PDF, XML, Bild). Die App schickt sie an deinen Zettel Server, und sie landet im Eingangsordner. Auf dem Desktop erscheint sie unter „Zu erfassen“. Erfasst wird am Desktop. Einrichtung und Bedienung der App stehen unter [Handy-App](/Zettel/server/handy-app/).

## Siehe auch

- [Wiederkehrende Ausgaben](/Zettel/einkauf/wiederkehrende-ausgaben/)
- [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/)
- [Vorgänge](/Zettel/finanzen/vorgaenge/) für Geld ohne Rechnung
- [Anlagen](/Zettel/finanzen/anlagen/)
- [UStVA](/Zettel/steuer/ustva/) und [Anlage EÜR](/Zettel/steuer/euer/)
