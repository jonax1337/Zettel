---
title: Jahresabschluss
description: Wie die Prüfliste dein Steuerjahr vor der Anlage EÜR prüft, wo du das Ergebnis des Jahres siehst und wie du das Jahresarchiv mit Prüfsummen speicherst.
sidebar:
  order: 8
---

Am Jahresende prüfst du, ob deine Buchführung vollständig ist, bevor du die Anlage EÜR abgibst. Die Seite Jahresabschluss hilft dabei: Sie zeigt in einer Prüfliste, was noch offen ist, nennt das Ergebnis des Jahres und speichert das ganze Jahr als Jahresarchiv. Zettel gibt dabei nichts ab und sperrt nichts.

![Der Jahresabschluss 2025 mit den Kennzahlen des Jahres und einer Prüfliste mit erledigten und offenen Punkten.](../../../assets/screenshots/year-end.png)

## Jahr wählen

1. Öffne **Auswertungen → Jahresabschluss**.
2. Wähle im Feld „Jahr“ das Jahr. Zettel zeigt zuerst das Vorjahr, denn abgeschlossen wird nach dem Jahresende. Zur Auswahl stehen das aktuelle Jahr und die vier Jahre davor.

Läuft das Jahr noch, steht dort „… läuft noch. Die Prüfliste zeigt den Stand von heute.“

## Ergebnis des Jahres

Oben stehen „Betriebseinnahmen“, „Betriebsausgaben“ und das Ergebnis als „Gewinn (Kz 219)“ oder, bei einem Minus, „Verlust (Kz 219)“. Die Zahlen sind dieselben wie in der [Anlage EÜR](/Zettel/steuer/euer/). Kennzahl 219 ist der steuerpflichtige Gewinn im Vordruck.

## Die Prüfliste

Unter der Überschrift „Jahresabschluss …“ steht, wie viele Punkte offen sind („nichts offen“ oder „n Punkte offen“). Jeder Punkt hat einen von drei Zuständen:

- „Erledigt“: Hier ist nichts zu tun.
- „Offen“: Das solltest du vor der Anlage EÜR klären.
- „Hinweis“: Gut zu wissen, aber du musst nichts tun.

Bei den meisten Punkten führt eine Schaltfläche (zum Beispiel „Bank-Abgleich“ oder „UStVA“) direkt zur passenden Seite. Die Punkte stehen in der Reihenfolge der Arbeit: erst die Bücher vollständig machen, dann die Meldungen.

| Prüfpunkt | Offen, wenn … | Was du tust |
|---|---|---|
| Kontoumsätze | keine Kontoumsätze des Jahres eingelesen sind oder Umsätze weder zugeordnet noch als „kein Betriebsvorgang“ markiert sind | Lies die Auszüge des ganzen Jahres ein und ordne jeden Umsatz einer Rechnung, Ausgabe oder einem Vorgang zu, oder markiere ihn als „kein Betriebsvorgang“. Siehe [Bank-Abgleich](/Zettel/finanzen/bank-abgleich/). |
| Salden der Kontoauszüge | die Auszüge Lücken oder Unstimmigkeiten haben | Lies fehlende Auszüge als CAMT.053- oder MT940-Datei ein. Konten ohne Salden und Umsätze außerhalb der eingelesenen Auszüge nennt die Liste als Hinweis. |
| Entwürfe | Rechnungs- oder Ausgabenentwürfe aus dem Jahr bestehen | Entwürfe zählen nirgends. Stelle sie aus, erfasse sie oder verwirf sie. |
| Belege | Ausgaben keinen Beleg haben | Hänge die Rechnung an, damit sie im Archiv liegt. |
| Vorgänge ohne Beleg (Hinweis) | sonstige Einnahmen und Ausgaben ohne Beleg bestehen | Hänge den Kassenbon oder die Quittung an. Privatbewegungen und Steuerzahlungen brauchen keinen Beleg. |
| Noch offene Rechnungen und Ausgaben (Hinweis) | Rechnungen oder Ausgaben des Jahres noch unbezahlt sind | Nichts. Sie zählen in der Anlage EÜR erst im Jahr, in dem sie bezahlt werden. |
| Voranmeldungen | eine Voranmeldung keinen Abgabevermerk hat oder sich seit der Abgabe geändert hat | Gib Voranmeldungen ab, vermerke sie oder reiche berichtigte ein. Siehe [UStVA](/Zettel/steuer/ustva/). |
| Zusammenfassende Meldungen | es im Jahr welche gab und eine keinen Vermerk hat oder sich geändert hat | Siehe [ZM](/Zettel/steuer/zusammenfassende-meldung/). Den Punkt gibt es nur in Jahren mit innergemeinschaftlichen Lieferungen. |
| Anlage EÜR: Hinweise | die Anlage EÜR Hinweise zeigt | Öffne die [Anlage EÜR](/Zettel/steuer/euer/) und lies sie. |
| Anlage EÜR: Abgabe | die Anlage EÜR noch nicht abgegeben und vermerkt ist, oder sich seit der Abgabe geändert hat | Gib sie ab und vermerke die Abgabe. Im laufenden Jahr steht dort der Hinweis, dass du sie nach dem Jahresende abgibst. |
| Umsatzsteuererklärung | für das Jahr eine Erklärung nötig ist und sie noch nicht abgegeben und vermerkt ist, oder sich seit der Abgabe geändert hat | Siehe [Umsatzsteuererklärung](/Zettel/steuer/umsatzsteuererklaerung/). Den Punkt gibt es nicht für Kleinunternehmer:innen, die das ganze Jahr ohne Steuer auf Bezüge unter § 19 UStG fielen. |

Die Prüfliste sagt nur, was offen ist. Das Jahresarchiv kannst du trotzdem jederzeit speichern.

## Jahresarchiv speichern

Das Jahresarchiv ist eine ZIP-Datei, die das ganze Jahr festhält, damit du es aufbewahren und bei einer Prüfung vorlegen kannst.

1. Wähle das Jahr.
2. Klicke auf „Jahresarchiv speichern“.
3. Wähle im Dialog Ordner und Dateiname. Zettel schlägt `Zettel_Jahresarchiv_<Jahr>.zip` vor.

Zettel meldet danach „Jahresarchiv gespeichert“ mit der Zahl der Dateien. Fehlen einzelne Belege, schreibt Zettel „Archiv gespeichert, aber unvollständig“. Welche fehlen, steht im Archiv in `Fehlende-Dateien.txt`. Der Grund: Der Beleg wurde nicht gefunden oder lag außerhalb des Dokumente-Ordners.

### Was das Archiv enthält

- **Berichte als CSV:** die Anlage EÜR, die Voranmeldungen, die Umsatzsteuererklärung und die Zusammenfassenden Meldungen des Jahres, wie Zettel sie beim Erstellen berechnet.
- **Belege:** die PDFs der Rechnungen und Ausgaben, die im Jahr ausgestellt oder bezahlt wurden. Eine im Januar bezahlte Dezember-Rechnung liegt also in beiden Archiven. Bei einer XRechnung liegt auch die XML-Datei neben dem PDF, bei Ausgaben auch E-Rechnungen als XML und Fotos. Dazu kommen die Belege der Vorgänge, die in der Anlage EÜR des Jahres zählen.
- **Übermittlungsprotokolle** der Abgaben für das Jahr.
- **`Verfahrensdokumentation.md`:** die vorausgefüllte Fassung vom Tag der Archiverstellung, neu erzeugt aus den dann geltenden Einstellungen. Platzhalter bleiben unausgefüllt. Die ergänzte und unterschriebene Fassung bewahrst du gesondert auf. Siehe [Verfahrensdokumentation](/Zettel/recht/verfahrensdokumentation/).
- **`Pruefsummen.sha256`:** die SHA-256-Prüfsumme jeder Datei im Archiv.
- **`Inhalt.txt`:** eine kurze Beschreibung des Archivs.

Ob eine Datei seit dem Erstellen unverändert ist, siehst du an der Prüfsumme: Ändert sich eine Datei, passt ihre Prüfsumme nicht mehr. Die Prüfsummen prüfst du im entpackten Archiv: unter Linux mit `sha256sum -c Pruefsummen.sha256`, auf dem Mac mit `shasum -a 256 -c Pruefsummen.sha256`. Unter Windows gibt es `sha256sum` nicht. Dort zeigt `Get-FileHash -Algorithm SHA256 Dateiname` in PowerShell die Prüfsumme einer Datei, die du mit ihrer Zeile in `Pruefsummen.sha256` vergleichst.

### Grenzen des Archivs

- Das Archiv hält den **Stand zum Zeitpunkt des Erstellens** fest. Es ersetzt weder das [Backup](/Zettel/daten/backup/) noch die Aufbewahrung der Originale.
- Aufgenommen werden nur Dateien unterhalb des Dokumente-Ordners.
- Entwürfe ohne Rechnungsnummer, Angebote, Mahnungen und frühere PDF-Fassungen sind nicht enthalten. Eine zur Bearbeitung wieder geöffnete Rechnung mit Nummer ist enthalten, mit dem PDF ihrer letzten Erzeugung.
- Bewahre das Archiv getrennt vom Rechner auf.

## Export für die Betriebsprüfung

Neben dem Jahresarchiv bietet die Seite die Schaltfläche „Export für die Betriebsprüfung“. Sie erzeugt die Datenüberlassung für das Finanzamt. Das Archiv liefert die Belege, der Export die Daten. Mehr dazu unter [Export für die Betriebsprüfung](/Zettel/export/betriebspruefung/).

## Nach dem Abschluss

Prüfliste abgearbeitet? Dann geh so weiter:

1. Gib die [Anlage EÜR](/Zettel/steuer/euer/) und die [Umsatzsteuererklärung](/Zettel/steuer/umsatzsteuererklaerung/) ab und vermerke beide.
2. Speichere das Jahresarchiv.
3. Gib deiner Steuerberatung den [DATEV-Export](/Zettel/export/datev/).

## Siehe auch

- [Steuer im Überblick](/Zettel/steuer/ueberblick/)
- [Verfahrensdokumentation](/Zettel/recht/verfahrensdokumentation/)
- [GoBD](/Zettel/recht/gobd/)
- [Backup](/Zettel/daten/backup/)
