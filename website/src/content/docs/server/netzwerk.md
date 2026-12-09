---
title: "Erreichbarkeit: Heimnetz, VPN, Reverse Proxy"
description: Wie das Handy und die Desktop-App den Zettel Server erreichen, im Heimnetz, per VPN, hinter einem Reverse Proxy oder im Internet.
sidebar:
  order: 5
---

Der Zettel Server ist nur nützlich, wenn deine Geräte ihn erreichen. Diese Seite beschreibt die Wege und was du jeweils beachten musst. Am einfachsten ist es, wenn Server und Handy im selben WLAN sind.

Die Verbindung ist immer verschlüsselt (TLS, die Verschlüsselung, die auch Webseiten mit `https` nutzen). Wie der Server erreichbar ist, entscheidest du.

## Heimnetz

Der einfachste Weg: Server und Handy im selben WLAN. Die Verwaltung im Browser erreichst du dort von jedem Rechner im Heimnetz.

- **Adresse:** Der Server rät die Adresse für den QR-Code unter den Netzwerkadressen der Maschine und nennt beim Start alle Kandidaten. Virtuelle Adapter (Hyper-V, WSL, Docker, VPN) sehen aus wie jedes andere Netz. Gib deshalb die Adresse fest vor, am besten eine feste IP oder einen Namen im Heimnetz: bei der Einrichtung im Browser oder mit `--public-url` (in der Compose-Datei als `command:`, siehe [Starten](/Zettel/server/installieren/#starten)):

  ```
  command: ["serve", "--data", "/data", "--public-url", "https://192.168.1.10:8420"]
  ```

- **Port:** Veröffentliche den Port nur auf der Adresse des Hosts im Heimnetz (`"192.168.1.10:8420:8420"`), nicht auf allen Netzwerkkarten; Docker umgeht dabei ufw und firewalld (siehe [Container](/Zettel/server/installieren/#container)).

- **Unterwegs:** Außerhalb des WLANs erreicht das Handy den Server so nicht. Was es unterwegs erfasst, wartet im Ausgangskorb und geht beim nächsten Kontakt raus.

## VPN

Für den Zugriff von unterwegs, ohne den Server ins Internet zu stellen:

- **Einrichtung:** Server und Handy kommen ins selbe VPN (ein verschlüsseltes privates Netz, das Geräte an verschiedenen Orten verbindet; zum Beispiel WireGuard, Tailscale oder das VPN deines Routers). `--public-url` nennt die Adresse des Servers im VPN, etwa `https://100.64.0.5:8420`.
- **Zertifikat:** Das eigene Zertifikat bleibt, ein öffentlicher DNS-Name ist nicht nötig.
- **Nur im VPN hören:** Soll der Server nur dort erreichbar sein, veröffentliche den Port nur auf der VPN-Adresse des Hosts (`"100.64.0.5:8420:8420"`). Die Verwaltung im Browser nimmt Adressen aus `100.64.0.0/10` an.

## Reverse Proxy

Mit einem eigenen Namen und einem echten Zertifikat (etwa Let's Encrypt) steht ein Reverse Proxy vor dem Server, ein Vorschaltserver, der Anfragen aus dem Internet annimmt und an den Zettel Server weiterreicht. Dieser Abschnitt richtet sich an Administratoren; wenn du keinen Reverse Proxy betreibst, brauchst du ihn nicht. Er spricht von „Kopfzeilen“ (englisch Header): Zusatzangaben, die Browser, Proxy und Server zu jeder Anfrage mitschicken.

- **Rollen:** Der Server spricht HTTP nur auf `127.0.0.1`, der Proxy macht TLS.
- **Prüfung:** Die Apps prüfen das Zertifikat dann wie ein Browser; im QR-Code steht kein Fingerabdruck.
- **Einrichtung und Verwaltung:** Der Link im Protokoll trägt die Adresse aus `--public-url`; der Proxy muss `/setup`, `/admin`, `/assets` und `/api` (also `/api/setup` und `/api/admin`) an den Server weiterreichen (die Beispiele unten leiten alles weiter). Er darf die Kopfzeilen `Cookie`, `X-Zettel-Admin-CSRF` und `X-Zettel-Setup*` (`X-Zettel-Setup`, `X-Zettel-Setup-Session`) nicht protokollieren: Mit den ersten hätte ein Leser des Proxy-Protokolls die Einrichtung, mit Cookie und CSRF-Kopf die Sitzung der Verwaltung. Das Standardformat `combined` von nginx nennt sie nicht, und Caddy schreibt ohne die Direktive `log` kein Zugriffsprotokoll; wer ein eigenes Format mit `$http_cookie` oder `$http_x_zettel_…` oder Kopfzeilen im Protokoll nutzt, nimmt sie heraus. Die Verwaltung bleibt zu, bis du `--admin-from-anywhere` setzt (siehe [Wer die Verwaltung erreicht](/Zettel/server/einrichten/#wer-die-verwaltung-erreicht)).

```
zettel-server serve --data <Datenverzeichnis> --behind-proxy --port 8420 --public-url https://zettel.example.de
```

Caddy:

```
zettel.example.de {
	reverse_proxy 127.0.0.1:8420
}
```

nginx (Ausschnitt; `location /` leitet auch `/setup`, `/admin`, `/assets` und `/api` weiter):

```
location / {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 26m;
}

# Einrichtung im Browser: das Backup (bis 8 GB) und das Einspielen
location = /api/setup/backup {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 8g;
    proxy_request_buffering off;
}
location = /api/setup/restore {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 3600s;
}

# Verwaltung im Browser: Backup hochladen und Wiederherstellen, wie oben
location = /api/admin/backups/upload {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 8g;
    proxy_request_buffering off;
}
location = /api/admin/restore {
    proxy_pass http://127.0.0.1:8420;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 3600s;
}
```

- **`X-Forwarded-For`:** Diese Kopfzeile nennt dem Server die Adresse des Clients, die er hinter dem Proxy sonst nicht sähe. Der Proxy muss die Adresse des Clients anhängen (Caddy tut das von sich aus). Der Server begrenzt Fehlversuche nach dem letzten Eintrag und prüft danach, ob ein Client die Verwaltung erreichen darf. Fehlt der Kopf, teilen sich alle Clients beim Koppeln eine Grenze (das gilt weiter), und die Verwaltung antwortet mit 403: Sie bleibt im Zweifel zu, statt jeden als lokal zu behandeln.
- **Vertrauen in `X-Forwarded-For`:** Im Proxy-Betrieb glaubt der Server dem Kopf jeder Verbindung zu `127.0.0.1:8420`. Mit `--network host` erreicht jeder Prozess auf dem Host diesen Port und kann eine beliebige Adresse behaupten: Er kommt damit an der Beschränkung der Verwaltung vorbei, verteilt Fehlversuche auf erfundene Adressen und kann die Bindung einer Sitzung an ihre Adresse umgehen. Der Proxy-Betrieb mit Host-Netz setzt deshalb einen Host voraus, dessen Benutzer und Container du vertraust (einen, der dir allein gehört). Auf einem gemeinsam genutzten Host nimm den TLS-Betrieb mit veröffentlichtem Port.
- **Größe der Belege:** Belege und Dateien, die die Desktop-App hochlädt, dürfen bis 25 MB groß sein, nginx begrenzt Anfragen ohne `client_max_body_size` auf 1 MB.
- **Backup auf der Einrichtungsseite und in der Verwaltung:** Statt `26m` brauchen `/api/setup/backup` und `/api/admin/backups/upload` `client_max_body_size 8g`, sonst weist nginx jedes größere Backup mit 413 ab. `proxy_request_buffering off` leitet den Upload durch, statt ihn erst ganz auf die Platte des Proxys zu schreiben: Sonst stünden bis zu 8 GB zusätzlich dort, und die Prüfungen des Servers (Größe, freier Platz) kämen erst nach dem Upload. `/api/setup/restore` und `/api/admin/restore` antworten erst, wenn das Einspielen fertig ist, bei vielen Belegen nach Minuten: `proxy_read_timeout` dafür anheben, sonst antwortet nginx nach 60 Sekunden mit 504, obwohl der Server weiter einspielt (der Bericht steht dann im Protokoll). Caddy hat keine dieser Grenzen.
- **Änderungsmeldungen:** Der Server hält eine Abfrage der Desktop-App nach Änderungen bis zu 25 Sekunden offen; der Proxy sollte deshalb mindestens 30 Sekunden auf eine Antwort warten. nginx wartet von sich aus 60 Sekunden (`proxy_read_timeout`, wer ihn senkt, nicht unter `30s`), Caddy ohne Grenze. Wartet der Proxy kürzer als 25 Sekunden, bricht er jede Abfrage ab, in der sich nichts ändert (nginx antwortet dann 504, ein anderer Proxy vielleicht 408). Die App fragt nach jedem Abbruch erst nach einer Pause wieder, die bis auf eine Minute wächst; weil der Server dabei erreichbar bleibt, kürzt nichts diese Pause: Änderungen kommen dann bis zu gut eine Minute später an, und jeder Abbruch steht als Zeile im Protokoll. Hat die App dagegen bemerkt, dass der Server nicht erreichbar war (sie prüft dann alle 5 Sekunden), fragt sie nach Änderungen, sobald sie ihn wieder erreicht, nicht erst nach der Pause; einen kurzen Ausfall, den sie nicht bemerkt hat, holt erst die Pause nach. Verloren geht keine Änderung, die nächste Antwort nennt alle seit der letzten.
- **Steuerung der Kommandozeile:** Der Port 8421 gehört nicht in den Proxy.

## Im Internet

Der Server ist so gebaut, als stünde er im öffentlichen Netz: kein Zugriff ohne Token, kein Klartext, begrenzte Fehlversuche, geprüfte Uploads, und die Verwaltung nur mit Passwort und aus dem eigenen Netz. Trotzdem ist ein VPN der ruhigere Weg.

- **Portfreigabe:** Veröffentliche Port 8420 nicht ins Internet, wenn sich das vermeiden lässt (unter Docker Desktop und bei IPv6 über eine IPv4-Bridge schützt die Adressbeschränkung der Verwaltung dort nicht, siehe [Wer die Verwaltung erreicht](/Zettel/server/einrichten/#wer-die-verwaltung-erreicht)). Wer den Server per Portfreigabe oder Reverse Proxy öffentlich erreichbar macht, hält ihn aktuell und sieht ins Protokoll.
- **Gemieteter Server:** Hier verarbeitet der Hoster deine Geschäftsdaten (Auftragsverarbeitung nach Art. 28 DSGVO, siehe [Datenschutz](/Zettel/recht/datenschutz/)). Setzt du dort `--admin-from-anywhere`, schützt die Verwaltung nur ihr Passwort (mindestens 12 Zeichen, begrenzte Fehlversuche): Wähle ein langes, zufälliges.

## Siehe auch

- [Server installieren](/Zettel/server/installieren/): Port veröffentlichen, `--public-url` setzen
- [Server einrichten und verwalten](/Zettel/server/einrichten/#wer-die-verwaltung-erreicht): wer die Verwaltung erreicht
- [Datenschutz](/Zettel/recht/datenschutz/): Auftragsverarbeitung bei einem gemieteten Server
- [Sicherheit](/Zettel/recht/sicherheit/)
