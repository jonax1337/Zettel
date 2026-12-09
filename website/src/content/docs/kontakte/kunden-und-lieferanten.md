---
title: Kunden und Lieferanten
description: Kunden und Lieferanten anlegen, pflegen und löschen, mit Leitweg-ID für Behörden, Bankverbindung und Wiedervorlage.
sidebar:
  order: 1
---

Unter **Kontakte → Kunden** legst du an, wem du Rechnungen und Angebote schreibst. Unter **Kontakte → Lieferanten** legst du an, von wem du Ausgaben bekommst. Beides funktioniert ähnlich, die Unterschiede stehen weiter unten.

## Kunden

### Die Kundenliste

![Die Kundenliste mit Nummer, Ort, E-Mail, Jahresumsatz, offenem Betrag und letzter Rechnung.](../../../assets/screenshots/customers.png)

Das Suchfeld „Name, Nummer, Ort oder E-Mail suchen“ grenzt die Liste ein. Der Filter **Nur mit Wiedervorlage** zeigt Kunden, bei denen ein Wiedervorlage-Datum eingetragen ist. Die Spalten sind **Nr.**, **Name**, **Ort**, **E-Mail**, **Umsatz** des laufenden Jahres, **Offen** und **Letzte Rechnung**. Im Menü einer Zeile findest du **Bearbeiten**, **Neue Rechnung** und **Löschen**.

### Einen Kunden anlegen

1. Klicke auf **Neuer Kunde**.
2. Trage bei **Stammdaten** im Feld **Name / Firma** den Namen ein. Das ist Pflicht. Im Feld **Ansprechpartner:in** kannst du eine Person ergänzen.
3. Trage die **Anschrift** ein: **Straße und Hausnummer**, **PLZ** und **Ort** sind Pflicht, weil E-Rechnungen sie verlangen. Das **Land** ist ebenfalls Pflicht. Du gibst es als Ländercode mit zwei Buchstaben an, zum Beispiel DE, AT oder FR. Vorgegeben ist DE. Fehlt es oder ist es kein gültiger Ländercode, lässt sich der Kunde nicht speichern.
4. Ergänze unter **Kontakt** die **E-Mail** und **Telefon**. Zettel prüft, ob die E-Mail-Adresse wie eine Adresse aufgebaut ist („Gib eine gültige E-Mail-Adresse an.“). Ohne E-Mail-Adresse kannst du Belege nicht direkt per Mail-Programm versenden, siehe [Rechnungen](/Zettel/verkauf/rechnungen/).
5. Trage unter **Steuer und E-Rechnung** die **USt-IdNr.** ein, falls es sie gibt. Du brauchst sie für Rechnungen an Kunden im EU-Ausland, siehe [E-Rechnung](/Zettel/verkauf/e-rechnung/).
6. Schreibe unter **Notiz** interne Hinweise. Sie stehen nicht auf Rechnungen. Bei **Wiedervorlage am** trägst du ein Datum ein, an dem Zettel dich in der Übersicht erinnert.
7. Klicke auf **Speichern**. Mit **Speichern & Rechnung erstellen** springst du danach direkt in eine neue Rechnung für diesen Kunden.

Die Kundennummer vergibt Zettel selbst, zum Beispiel K-0001. Im Formular lässt sie sich nicht ändern.

### Kunden öffentlicher Auftraggeber

Für Behörden und andere öffentliche Auftraggeber aktivierst du unter **Steuer und E-Rechnung** das Kästchen **Empfängt XRechnung (öffentlicher Auftraggeber)**. Danach erscheint das Feld **Leitweg-ID**. Sie wird als Käuferreferenz in neue Rechnungen übernommen und ist für XRechnungen Pflicht. Ein Beispiel dafür ist 04011000-1234512345-35. Alles weitere steht unter [E-Rechnung](/Zettel/verkauf/e-rechnung/).

### Die Kundenseite

![Die Seite eines Kunden mit Kennzahlen, allen Belegen, den Kontaktdaten und der zugehörigen Serie.](../../../assets/screenshots/customer-detail.png)

Ein Klick auf den Kunden öffnet seine Seite. Sie zeigt oben:

- **Umsatz** des Jahres (netto)
- **Offen**: die noch nicht bezahlten Rechnungen
- **Zahlt im Schnitt nach**: nach wie vielen Tagen der Kunde im Schnitt bezahlt. Das erscheint erst, wenn der Kunde Rechnungen vollständig bezahlt hat.
- **Nicht abgerechnete Zeit**. Der Link **Offene Zeiten ansehen** steht nur da, wenn es offene Zeiten gibt, siehe [Zeiterfassung](/Zettel/verkauf/zeiten/).

Darunter listet die Tabelle **Belege** alle Rechnungen und Angebote des Kunden mit einem Filter. Die Spalten sind **Nummer**, **Art**, **Datum**, **Status** und **Betrag**. Am Rand stehen die Felder **Kontakt** (Ansprechpartner, E-Mail, Telefon, Anschrift, USt-IdNr., Leitweg-ID und ob der Kunde XRechnung empfängt, dann steht dort „Wird beliefert“), **Serie** (wiederkehrende Rechnungen des Kunden) und **Notiz und Wiedervorlage**. Was nicht ausgefüllt ist, blendet Zettel aus: **Serie** erscheint nur, wenn der Kunde Serien hat, **Notiz und Wiedervorlage** nur, wenn eine Notiz oder ein Datum eingetragen ist.

Oben stehen **Bearbeiten** und **Neue Rechnung**. Im Menü findest du **Neues Angebot** und **Löschen**.

### Änderungen und ausgestellte Rechnungen

Beim Ausstellen speichert Zettel die Kundendaten in der Rechnung mit. Änderst du später Namen oder Anschrift des Kunden, bleiben ausgestellte Rechnungen so, wie sie waren. Nur für die XRechnung liest Zettel Leitweg-ID und E-Mail-Adresse aus den aktuellen Kundendaten, die Anschrift kommt aus der ausgestellten Rechnung.

### Kunden löschen

Ein Kunde lässt sich nur löschen, solange nichts mehr auf ihn verweist. Hängen Rechnungen, Angebote, wiederkehrende Rechnungen oder Projekte an ihm, meldet Zettel zum Beispiel „Der Kunde kann nicht gelöscht werden, es gibt noch 3 Rechnungen“. Archivieren gibt es für Kunden nicht. Beim Löschen fragt Zettel nach, der Kunde wird dann unwiderruflich entfernt.

## Lieferanten

![Die Lieferantenliste mit Ort, E-Mail, den Ausgaben des Jahres und der letzten Ausgabe.](../../../assets/screenshots/vendors.png)

Lieferanten funktionieren wie Kunden, sie tragen die Nummer L-0001 und folgende und haben ein paar andere Felder.

Die Lieferantenliste hat ein Suchfeld und die Spalten **Nr.**, **Name**, **Ort**, **E-Mail**, **Ausgaben** des laufenden Jahres (brutto) und **Letzte Ausgabe**. Neue Lieferanten legst du mit **Neuer Lieferant** an.

Im Formular sind die Stammdaten und Kontaktfelder dieselben wie beim Kunden. Die Anschrift ist beim Lieferanten nicht verpflichtend, nur das **Land** (Ländercode, Vorgabe DE) ist auch dort Pflicht. Dazu kommen:

- **Steuer und Buchhaltung**: die **USt-IdNr.** und die **Standard-Kategorie**. Mit der Kategorie füllt Zettel neue Ausgaben dieses Lieferanten vor.
- **Bankverbindung** für Überweisungen: **Bank**, **IBAN** und **BIC**. Die IBAN prüft Zettel auf eine gültige Prüfziffer und formatiert sie in Vierergruppen. Ist die Prüfziffer falsch, markiert Zettel das Feld rot („IBAN-Prüfsumme ungültig.“). Speichern lässt sich der Lieferant trotzdem.
- **Notiz**: interne Hinweise.

Legst du einen Beleg in den Ausgaben ab, ordnet Zettel ihn anhand der USt-IdNr., sonst anhand des Namens, einem passenden Lieferanten zu. Mehr dazu unter [Ausgaben](/Zettel/einkauf/ausgaben/).

Löschen geht, solange keine Ausgaben oder wiederkehrenden Ausgaben am Lieferanten hängen, sonst nennt Zettel, was noch daran hängt. Auch Lieferanten lassen sich nicht archivieren.

## Siehe auch

- [Rechnungen](/Zettel/verkauf/rechnungen/)
- [Angebote](/Zettel/verkauf/angebote/)
- [E-Rechnung](/Zettel/verkauf/e-rechnung/)
- [Ausgaben](/Zettel/einkauf/ausgaben/)
- [Wiederkehrende Ausgaben](/Zettel/einkauf/wiederkehrende-ausgaben/)
