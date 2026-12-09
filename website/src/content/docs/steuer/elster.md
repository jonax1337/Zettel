---
title: Direktversand an ELSTER
description: Wie du Umsatzsteuer-Voranmeldung, Umsatzsteuererklärung, Anlage EÜR und Zusammenfassende Meldung direkt aus Zettel an ELSTER sendest und was danach passiert.
sidebar:
  order: 7
---

ELSTER ist das Steuerportal der deutschen Finanzverwaltung. Zettel kann vier Meldungen direkt dorthin senden, ohne dass du sie in Mein ELSTER abtippst. Die Übertragung läuft über ERiC, die Programmbibliothek, die die Steuerverwaltung für Software wie Zettel bereitstellt. Diese Seite erklärt, was du dafür brauchst, wie du sendest und was danach in Zettel passiert.

## Welche Meldungen Zettel sendet

| Meldung | Wo in Zettel | Jahre | Empfänger |
|---|---|---|---|
| [Umsatzsteuer-Voranmeldung](/Zettel/steuer/ustva/) | **Auswertungen → UStVA** | 2024 bis 2026 | dein Finanzamt |
| [Umsatzsteuererklärung](/Zettel/steuer/umsatzsteuererklaerung/) | **Auswertungen → USt-Erklärung** | 2025 und 2026 | dein Finanzamt |
| [Anlage EÜR](/Zettel/steuer/euer/) mit Anlage AVEÜR | **Auswertungen → Anlage EÜR** | 2025 | dein Finanzamt |
| [Zusammenfassende Meldung](/Zettel/steuer/zusammenfassende-meldung/) | **Auswertungen → ZM** | jeder Zeitraum | das Bundeszentralamt für Steuern, über ELSTER |

Für alle anderen Fälle, zum Beispiel eine Anlage EÜR für 2024, bereitet Zettel vor, und du gibst auf anderem Weg ab.

## Voraussetzungen

- **Die Schnittstelle ist in deiner Installation enthalten.** Die offiziellen Installer von Zettel bringen sie mit. Fehlt sie, zeigt Zettel die Schaltfläche „An ELSTER senden“ gar nicht an, und dir bleiben die Wege ohne Direktversand. Das trifft zum Beispiel selbst gebaute Versionen.
- **Ein ELSTER-Zugang mit Zertifikatsdatei.** Du brauchst die .pfx-Datei deines ELSTER-Kontos (Zettel nimmt auch .p12) und die PIN dazu.
- **Angaben in den Einstellungen.** Steuernummer und Bundesland unter **Einstellungen → Steuern**, Anschrift unter **Einstellungen → Unternehmen**. Für die Anlage EÜR und die Umsatzsteuererklärung kommt die „Art des Betriebs“ dazu (Pflichtangabe, Abschnitt „Für ELSTER“ unter **Einstellungen → Steuern**), für die ZM eine deutsche USt-IdNr. Die „Wirtschafts-Identifikationsnummer“ und die „Rechtsform für ELSTER“ im selben Abschnitt sind keine Voraussetzung: Zettel schickt die Nummer mit, wenn du sie eingetragen hast, und nimmt bei der Rechtsform ohne Auswahl den Standard zu deiner Rechtsform. Was fehlt, nennt Zettel vor dem Senden auf der Seite der Meldung („Keine XML-Datei:“ oder „Nicht übermittelbar:“).
- **Verbunden mit einem Zettel Server:** Dann sendet Zettel nur, solange die Verbindung zum Server nutzbar ist. Mehr zu dieser Betriebsart unter [Zettel Server im Überblick](/Zettel/server/ueberblick/).

## Meldung senden

1. Öffne die Seite der Meldung und wähle Jahr und Zeitraum. Prüfe die Zahlen.
2. Klicke auf „An ELSTER senden“. Gibt es zum Zeitraum schon einen Abgabevermerk, heißt die Schaltfläche „Berichtigung senden“ (siehe unten).
3. **Nur beim ersten Mal:** Zettel zeigt Hinweise zum Datenschutz. ERiC übermittelt neben der Meldung Angaben zu deinem Betriebssystem an die Steuerverwaltung und legt Protokolldateien auf deinem Rechner an. Klicke auf „Datenschutzhinweise der Steuerverwaltung öffnen“, lies sie, setze das Häkchen bei „Ich habe die Datenschutzhinweise zur Kenntnis genommen.“ und klicke auf „Weiter“. Das Häkchen lässt sich erst nach dem Öffnen der Hinweise setzen. Ohne diese Bestätigung sendet und prüft Zettel nicht.
4. Wähle unter „Zertifikatsdatei“ mit „Datei wählen…“ deine .pfx-Datei. Zettel merkt sich den Pfad der Datei für das nächste Mal.
5. Gib die „PIN“ ein. Zettel speichert die PIN nie.
6. Klicke auf „Prüfen“ (optional). ERiC prüft die Meldung lokal gegen die Regeln der Steuerverwaltung und zeigt Fehler und Hinweise, mit der Kennzahl dabei. Findet ERiC nichts, steht dort „ERiC hat keine Fehler gefunden.“ Die Prüfung läuft lokal auf deinem Rechner und sendet die Meldung nicht.
7. Klicke auf „Senden“. „Senden“ lässt sich erst anklicken, wenn Zertifikatsdatei und PIN gesetzt sind.

Nach dem Senden zeigt Zettel eine Meldung, zum Beispiel „Voranmeldung gesendet“, mit dem Transferticket, der Nummer, unter der ELSTER die Meldung führt. Zettel legt den Abgabevermerk an, speichert das Übermittlungsprotokoll und schließt den Dialog. Das Transferticket steht danach in der Tabelle „Abgabe“ der Seite.

:::tip
Sichere deine Daten regelmäßig, zum Beispiel mit dem Backup unter **Einstellungen → Daten und Backup**. Zettel weist beim ersten Senden selbst darauf hin. Mehr dazu unter [Backup](/Zettel/daten/backup/).
:::

## Abgabevermerk und Protokoll

Nach jeder angenommenen Sendung legt Zettel selbst einen Abgabevermerk an. Er enthält die Kennzahlen, das Datum, den Weg „aus Zettel an ELSTER gesendet“, das Transferticket und das Übermittlungsprotokoll als PDF. Im Bereich „Abgabe“ der Seite öffnest du das Protokoll über „Protokoll“.

Zettel speichert das Protokoll im Dokumente-Ordner unter `Steuer/<Art>/<Jahr>/`, mit diesen Ordnern:

| Meldung | Ordner |
|---|---|
| Umsatzsteuer-Voranmeldung | `Steuer/UStVA/<Jahr>/` |
| Umsatzsteuererklärung | `Steuer/USt/<Jahr>/` |
| Anlage EÜR | `Steuer/EUER/<Jahr>/` |
| Zusammenfassende Meldung | `Steuer/ZM/<Jahr>/` |

Auch das Protokoll, das du bei einem von Hand angelegten Vermerk auswählst, legt Zettel in diesen Ordnern ab. Das gilt zum Beispiel für die Anmeldung der Sondervorauszahlung: Zettel sendet sie nicht, du vermerkst sie nur ([UStVA](/Zettel/steuer/ustva/#sondervorauszahlung-bei-dauerfristverlängerung)). Ihr Protokoll liegt in `Steuer/UStVA/<Jahr>/`.

Mit einem Zettel Server liegt das Protokoll danach im Dokumente-Ordner des Servers. Die Protokolle kommen ins Jahresarchiv ([Jahresabschluss](/Zettel/steuer/jahresabschluss/)).

Ein Vermerk lässt sich nicht ändern. Zettel vermerkt ein Transferticket nur einmal.

## Wann gilt eine Abgabe als angekommen?

Ob die Meldung angekommen ist, entscheidet die Antwort von ELSTER, nicht Zettel. Zettel wertet das Transferticket aus. Drei Ausgänge sind möglich:

- **Angenommen:** ELSTER hat die Meldung angenommen, und Zettel zeigt „… gesendet“. Ein Fehler beim Drucken des Protokolls ändert daran nichts: Dann zeigt Zettel „Übermittlungsprotokoll fehlt“, die Abgabe gilt trotzdem als gesendet.
- **Nicht angenommen:** ELSTER lehnt die Meldung ab. Der Dialog nennt den Grund aus der Antwort von ELSTER. Korrigiere die Angaben und sende erneut.
- **Verbindung abgebrochen:** Dann weiß Zettel nicht, ob die Meldung angekommen ist. Das siehst du in Mein ELSTER. Sende erst danach erneut.

### Wenn der Vermerk nicht gelingt

Wenn ELSTER eine Meldung angenommen hat, Zettel den Abgabevermerk aber nicht speichern konnte, geht nichts verloren: Zettel hält die angenommene Abgabe mit Transferticket und Protokoll auf diesem Rechner fest. Der Dialog sagt das ausdrücklich und fordert dich auf, nicht erneut zu senden. Zettel vermerkt die Abgabe beim nächsten Öffnen des Dialogs, beim nächsten Start und, wenn du mit einem Zettel Server verbunden bist, sobald die Verbindung zum Server wieder steht. Bis dahin ist Senden gesperrt. Das schützt davor, dass eine zweite Sendung als Berichtigung gilt.

Der Dialog bietet dann „Abgabe vermerken“ oder „Später vermerken“ an. Konnte Zettel die Sendung gar nicht festhalten, kannst du den Dialog mit „Ohne Vermerk schließen“ verlassen und den Vermerk von Hand mit dem Transferticket anlegen („Abgabe vermerken“ auf der Seite der Meldung).

Zettel kann eine festgehaltene Abgabe manchmal nicht lesen. Dann nennt der Dialog sie und bittet dich, in Mein ELSTER nachzusehen, ob sie angenommen wurde, und sie dann von Hand zu vermerken.

Eine angenommene Abgabe gehört zu dem Datenbestand, aus dem sie kam (Mandant, Sandbox oder verbundener Server). Wurde sie in einem anderen Datenbestand gesendet, nennt der Dialog sie mit Transferticket und Namen dieses Datenbestands. Du trägst den Vermerk dann dort von Hand ein. Mit „Protokoll speichern…“ sicherst du das Übermittlungsprotokoll. Nach einer Bestätigung kannst du die festgehaltene Abgabe mit „Verwerfen“ löschen. Speichere das Protokoll vorher, sonst ist es weg.

## Berichtigung

Haben sich Werte nach der Abgabe geändert, weist Zettel darauf hin und bietet „Berichtigung senden“ an. Der Ablauf ist derselbe wie beim ersten Senden. Ob ein Vermerk eine Berichtigung ist, nimmt Zettel aus der gesendeten Meldung, nicht aus der Reihenfolge der Vermerke.

- **Voranmeldung:** Die Berichtigung geht als berichtigte Anmeldung (Kennzahl 10).
- **Umsatzsteuererklärung:** Jede weitere Sendung für dasselbe Jahr geht als berichtigte Erklärung.
- **Zusammenfassende Meldung:** Sie geht als berichtigte Meldung mit den geänderten Zeilen. Berichtige innerhalb eines Monats.
- **Anlage EÜR:** Reiche die Anlage EÜR berichtigt ein, solange der Steuerbescheid noch änderbar ist.

## Testübermittlung (nur Entwicklungsversionen)

Steht im Dialog „Testübermittlung: ELSTER nimmt die Daten an, verarbeitet sie aber nicht. Zettel vermerkt keine Abgabe.“, hast du keine echte Abgabe gemacht. ELSTER nimmt die Daten nur zum Test entgegen, und Zettel legt keinen Abgabevermerk an. Nach „Gesendet“ steht dann „(Testfall)“.

Das gibt es nur in Entwicklungsversionen von Zettel, die zum Programmieren gebaut werden. Technisch senden sie mit einem Testmerker, einer Kennzeichnung für Testmeldungen. Die veröffentlichten Versionen von Zettel (Release-Builds) senden echt. Siehst du diese Warnung dort, melde dich beim [Support](/Zettel/hilfe/support/).

## Andere Wege, wenn Direktversand nicht geht

- **Umsatzsteuer-Voranmeldung:** XML-Datei für Mein ELSTER hochladen oder die Werte abtippen ([UStVA](/Zettel/steuer/ustva/)).
- **Alle anderen Meldungen:** Werte in Mein ELSTER, im BZSt-Online-Portal (nur ZM) oder über deine Steuerberatung abgeben, danach in Zettel den Abgabevermerk anlegen.

Die Verantwortung für die abgegebenen Werte bleibt in jedem Fall bei dir.

## Siehe auch

- [Steuer im Überblick](/Zettel/steuer/ueberblick/)
- [Umsatzsteuer-Voranmeldung](/Zettel/steuer/ustva/)
- [Fehlerbehebung](/Zettel/hilfe/fehlerbehebung/)
- [Datenschutz](/Zettel/recht/datenschutz/)
