# Architektur und Protokoll v2

```mermaid
flowchart LR
  A[Android-App mit lokalem Editor] -->|BLE GATT| E[ESP32-S3]
  B[Browser im WLAN oder Setup-AP] -->|HTTP| E
  E -->|USB Host · Brother Rasterprotokoll| P[PT-P700]
  E -->|manuell · HTTPS| G[Gitea-Releases]
```

`web/layout.js` berechnet Maße; `web/render.js` rastert Text und Grafiken mit den
mitgelieferten Schriften. Ein Feed-Schritt ist eine 128-Punkt-Spalte mit 16 Bytes,
MSB zuerst. Die bandabhängigen Ränder werden im Raster auf Weiß gesetzt. 180 dpi
entsprechen `180 / 25.4` Punkten pro Millimeter. Der ESP erhält fertige Rasterdaten,
keine Fonts und kein HTML. Die LabelSis-Komponenten erzeugen die Brother-Kommandos.

Der optionale HTTPS-Endpunkt der Firmware 1.1.0 rastert einfache Text- und Codeetiketten direkt auf dem ESP und nutzt dieselbe Druckwarteschlange. [MCP-Druckzugang](MCP.md)

## Gemeinsame API

Antworten sind JSON. Fehler: `{ "ok": false, "error": "…" }`, fehlende Anmeldung
zusätzlich `status: 401`. Über HTTP benötigen ab 0.2.12 sämtliche API-Endpunkte
außer Login eine Sitzung. Über BLE bleibt Status vor der Geräteanmeldung lesbar. `POST /api/login` erhält `{ "password": "…" }` und liefert
einen zufälligen `token`. HTTP: Header `X-P700-Session`. BLE: Feld `token` im RPC.
Sitzungen liegen im RAM, gelten maximal acht Stunden, höchstens acht gleichzeitig.
Passwortänderung verwirft alle Sitzungen, Neustart ebenfalls. Login ist auf einen
Versuch je Sekunde begrenzt. HTTP bietet bewusst kein CORS.

Ab Firmware 0.2.15 verwendet die normale Anmeldung PBKDF2-HMAC-SHA256 mit
1.000 Runden und dem zufälligen gerätespezifischen Passwort-Salt. Der zusätzliche
Prüfwert steht unter `password_fast_hash_v1` im NVS. Ein falsches Passwort wird
nur damit geprüft; es gibt keinen langsamen zweiten Versuch mit dem alten Hash.
Bestehende Konfigurationen werden bei der ersten erfolgreichen Anmeldung einmal
mit 50.000 Runden geprüft und um den dauerhaft gespeicherten schnellen Wert ergänzt.
Diese eine Anmeldung kann noch mehrere Sekunden dauern.

Der bisherige 50.000-Runden-Prüfwert bleibt für ältere Firmware nach einem Rollback
erhalten. Ein neu gesetztes Passwort erzeugt beide Werte; **das Speichern eines
neuen Passworts kann deshalb weiterhin mehrere Sekunden dauern**, spätere
Anmeldungen verwenden den schnellen Wert. Alte Firmware ignoriert das Zusatzfeld;
speichert sie ihre Konfiguration erneut, kann bei Rückkehr zu neuer Firmware eine
erneute einmalige Migration nötig sein. WLAN, Gerätepasswort und API bleiben gleich. HTTP-Loginantworten enthalten
`Server-Timing: auth;dur=…` mit der serverseitigen Prüfdauer in Millisekunden,
um sie von WLAN-/TCP-Wartezeiten unterscheiden zu können.


Der Webserver liefert ohne Sitzung nur die separate Anmeldeseite und ihre
Darstellungsdateien; Editor-HTML/-Skripte und API-Daten sind geschützt. Web-Login
setzt `p700_session` als acht Stunden gültiges HttpOnly-/SameSite=Strict-Cookie.
Der Browser sendet für API-Aufrufe zusätzlich `X-P700-Session: browser-session`;
der Server prüft dazu das Cookie. Schreibzugriffe benötigen weiterhin den
benutzerdefinierten Header. Externe Clients können den echten Sitzungstoken im
Header verwenden. Abmelden und Passwortänderung löschen das Cookie; nach einem
ESP-Neustart ist die Sitzung ungültig. HTTP bleibt unverschlüsselt.

| Endpunkt | Methode / Inhalt |
| --- | --- |
| `/api/status` | GET: Firmware, WLAN/AP, Druckerstatus und letzte Aufträge |
| `/api/login` | POST: `password` |
| `/api/logout` | POST: Sitzung löschen |
| `/api/config` | GET lesen; POST mit `save: true` und geänderten Feldern |
| `/api/wifi/scan` | POST `start: true`; GET bis `state: complete` |
| `/api/jobs/prepare` | POST: Auftragsmetadaten, siehe unten |
| `/api/jobs/data` | HTTP POST: Binärblock, eigene Header |
| `/api/jobs/commit` | POST: `id`; nach vollständigem Upload einreihen |
| `/api/jobs/cancel` | POST: `id`; Upload/noch wartenden Auftrag abbrechen |
| `/api/update` | GET: Updatezustand |
| `/api/update/check` | POST: Gitea-Prüfung starten |
| `/api/update/install` | POST: gefundenes Release installieren |
| `/api/update/prepare` | POST: lokales Manifest |
| `/api/update/upload` | HTTP POST: App-Binärdatei nach Vorbereitung |

Konfiguration: `ssid`, `wifi_password` (leer = behalten), `open_wifi` (Passwort
löschen), `hostname`, `password` (neues Gerätepasswort), `repository`,
`release_token` (leer = behalten), `clear_release_token`. Private Felder werden
nicht zurückgegeben. Ein WLAN-Wechsel beginnt verzögert, wird 30 Sekunden getestet
und bei Fehler auf die vorherige Konfiguration zurückgesetzt. Der AP bleibt beim
Wechsel bis fünf Minuten nach Erfolg erreichbar. Sonst schließt er nach erfolgreicher
Verbindung mit dem gespeicherten WLAN. Fehlendes WLAN wird alle 60 Sekunden erneut versucht.

## Blockierende Druckkette im Webeditor (ab 1.1.14)

Bei `chain_open` oder `chain_position_unknown` kann die Antwort auf
`/api/jobs/prepare` ein `discard_token` enthalten. Nur dann bietet der Browser
die Freigabe an. Nach Prüfung des freien Bands wiederholt er ausschließlich
die Vorbereitung mit denselben Auftragsdaten, dem Token und
`confirm_band_cleared: true`. Jede Änderung des Kettenbelegs entwertet das Token.
Laufende und wartende Kettenaufträge sowie Speicherfehler sperren die Freigabe.
Die Firmware reserviert den Upload und markiert die alte Ausgabe als
`unverified`. Die Freigabe selbst bewegt das Band nicht. Bei einem späteren
Übertragungsfehler bleibt die alte Kette geschlossen.

## USB-Verbindung und Bandbreite (ab 0.2.8)

`printer.connected` bezeichnet die tatsächliche USB-Verbindung. `printer.ready`
zeigt, ob ein höchstens zehn Sekunden alter gültiger Druckerstatus vorliegt und
kein sonstiger Statusfehler aufgetreten ist. Ein einzelner Timeout löscht weder
Verbindung noch zuletzt gemeldete Bandbreite. Nach einem echten USB-Abbruch
werden die alten Medieninformationen verworfen. Vor dem eigentlichen Druck
prüft die Sitzung das eingelegte Band erneut.

`printer.width` enthält den vom P700 ausgelesenen Bandcode (4 steht für 3,5 mm).
Der Editor übernimmt gültige Werte standardmäßig; eine manuelle Auswahl bleibt
möglich. Gespeicherte Stapel werden bei einem Kassettenwechsel nicht umgeschrieben.

Für die Diagnose gibt es `status_error`, `status_age_ms` (−1 ohne gültige Antwort),
`status_timeouts`, `status_failures`, `usb_connections` und `usb_disconnects`.
Die Zähler gelten seit dem letzten ESP-Neustart. `usb_empty_packets` zählt ab
0.2.9 erfolgreich empfangene leere USB-Pakete auf der aktuellen Verbindung.
Diese beenden einen USB-Transfer, sind aber kein Antwort-Timeout: Der Transport
liest innerhalb der verbleibenden Frist weiter. Für eine Statusantwort werden
fünf Sekunden eingeräumt. API-Version 2 bleibt bestehen; die Felder sind additiv.

## Druckauftrag

```json
{"id":"32-lowercase-hex-characters","bytes":4800,"width":12,"crc32":123456789,"copies":1,"cut":true}
```

Die ID muss 8–64 Zeichen aus `a-z`, `0-9`, `-` enthalten. `bytes` ist ein Vielfaches
von 16, maximal 113376; `width` ist der Gerätecode der Bandbreite (3,5 mm = 4).
CRC32 ist unsigned IEEE CRC32. Die UI erzeugt zufällige 128-Bit-IDs. Es gibt einen
laufenden Upload, maximal vier wartende/aktive Aufträge und bis zu 32 RAM-Belege.

HTTP-Blöcke: maximal 4096 Bytes, Header `X-P700-Job: id` und `X-P700-Offset: bytes`.
Blöcke müssen lückenlos eintreffen. Eine identische Wiederholung eines bereits
empfangenen Blocks ist zulässig; abweichende Daten oder Lücken werden abgewiesen.
Nach 60 Sekunden ohne Block wird ein unvollständiger Upload verworfen.

Erst `commit` prüft vollständige Länge/CRC und stellt den Auftrag in die Warteschlange.
`prepare`/`commit` mit einer bereits gespeicherten ID liefern denselben Beleg statt
nochmals zu drucken. Diese Deduplizierung gilt **nur bis zum Neustart und solange
der Beleg vorhanden ist**, nicht dauerhaft. Clients dürfen nach unklarem Commit
keinen automatischen neuen Auftrag erzeugen. Status `done` folgt einer Fertig-/Ruhezustandsmeldung. Der übernommene Treiber
kann nach Druckbeginn auch nur die geschätzte Druckdauer abwarten; dann lautet
der Zustand ab 0.2.0 `sent` mit `estimated: true`. Das ist kein physischer
Drucknachweis. Ein Transportfehler nach Druckbeginn kann eine Teilausgabe bedeuten.
Bereits druckende Aufträge werden nicht gewaltsam abgebrochen.

## Zusammenhängende Druckstapel (ab 0.2.0)

`/api/status` meldet `api_version: 2`. Der neue Client verlangt diese Version,
damit ältere Firmware einen Stapel nicht versehentlich als einzelnes Raster druckt.
Die bisherigen Endpunkte bleiben bestehen. `prepare` enthält zusätzlich:

```json
{"batch_version":1,"pages":[{"bytes":4352,"labels":1},{"bytes":5952,"labels":1}],"copies":1}
```

`bytes` im äußeren Auftrag ist die Summe aller Seitenbytes; die eine CRC32 umfasst
den gesamten konkatenieren Upload. Die Daten aller Seiten sind vor `commit`
vollständig vorhanden. Maximal 100 Seiten/Etiketten und 2 MiB Rasterdaten. Der
Gerätespeicher begrenzt außerdem alle aktiven/gespeicherten Raster zusammen auf
2 MiB. Eine Seite hat höchstens 7058 Rasterspalten, zuzüglich 28 Randpunkte beim
Druck. `labels` zählt die logischen Etiketten innerhalb eines manuellen Streifens.

Ein Auftrag initialisiert die Druckersitzung nur am Anfang. Fortsetzungsseiten
setzen das entsprechende Seitenkennzeichen; FF beendet Zwischenseiten, Ctrl-Z
die letzte. Automatisches Schneiden ist aktiv. Der Modus für Abschlussvorschub/-schnitt
bleibt auf jeder Seite gesetzt; der Abschlussbefehl Ctrl-Z steht nur am Stapelende. Beim manuellen Modus ist ein ganzer Streifen eine Druckerseite;
dessen innere Schnittlinien sind Bestandteil des Rasters.

Die Sammelliste liegt auf dem jeweiligen Client in `localStorage`, nicht als
unvollständiger Auftrag auf dem ESP. Sie speichert vollständige Entwurfsschnappschüsse,
Serienindex und Kopien. Bei unklarem Commit bleibt ein lokaler Sperrvermerk über
einen Neustart der Oberfläche erhalten, bis der Benutzer die Ausgabe geprüft hat.

## BLE

Der ESP32-S3 nutzt **Bluetooth Low Energy**, kein Classic-SPP. Die Android-App
fragt MTU 247 an und verwendet bestätigte GATT-Schreibzugriffe. Geringere MTUs sind
zulässig. Android kann selbst größere MTUs aushandeln; die App begrenzt Nutzblöcke.

| Zweck | UUID |
| --- | --- |
| Service | `6f4b7000-8e3b-4c89-a301-7a2bd7000001` |
| Control: Write + Notify | `6f4b7001-8e3b-4c89-a301-7a2bd7000001` |
| Raster: Write | `6f4b7002-8e3b-4c89-a301-7a2bd7000001` |

Control ist UTF-8-JSON mit abschließendem LF, fragmentiert auf MTU−3:

```json
{"id":"17","path":"/api/status","token":"session-token-or-empty","body":{}}
```

Antwort, ebenfalls LF-terminiert: `{"id":"17","result":{"ok":true,...}}`.
Maximal 8192 Request-Bytes; Antworten werden bis 32768 Bytes zusammengesetzt.
Der Client hält jeweils eine Control-Anfrage aktiv und ordnet die Antwort über `id` zu.
Ein eigener Firmware-Worker führt die Operation aus, damit der BLE-Host nicht
während Passwortprüfung oder API-Arbeit blockiert.

Raster-Characteristic: vier Bytes Offset in Little Endian, danach Rasterdaten.
Der vorherige `prepare` bindet die Auftrags-ID an die BLE-Verbindung; die erfolgreiche
Anmeldung bindet ihre Sitzung. Nach jedem Write bestätigt GATT die Annahme,
`commit` bleibt erforderlich. Nach Trennung wird ein unvollständiger BLE-Upload
freigegeben. Es gibt keinen Firmware-Binär-Upload über BLE; die App kann aber
Releaseprüfung und Download auf dem ESP anstoßen.

Ein BLE-Partner gleichzeitig; verschlüsselte Writes, gespeicherte Bonds und
Secure Connections mit **Just Works** (ohne Display-/PIN-basierte MITM-Prüfung).
Neue Partner nur im 120-Sekunden-Fenster nach Boot oder BOOT-Tastendruck. Die
zusätzliche Geräteanmeldung ist auch bei bekannter Kopplung nötig.

## Android-Brücke

Die WebView lädt nur eingebettete Assets über `WebViewAssetLoader`; externe
Webressourcen werden blockiert. `P700Native.request(id,path,json)` vermittelt
zwischen Editor und Java. `window.nativeReply(id,result)` liefert Antworten.
Native Sonderwege: `/native/connect` (Geräteauswahl), `/native/connect-last`
(ein Versuch zum zuletzt verbundenen Gerät, ohne Auswahl; `connected: false`,
wenn noch keines gespeichert ist), `/native/login-saved` (Anmeldung mit dem
nativen Passwortspeicher), `/native/forget-passwords` (lokale Passwörter löschen),
`/native/raster` und `/native/export`. Diese Wege existieren nur in der App,
nicht als HTTP-Endpunkte auf dem ESP. `window.nativeResume()` startet bei Rückkehr
zur App ohne bestehende Verbindung einen erneuten Verbindungsversuch.
Dateien werden über Androids Dateiauswahl importiert/exportiert. Es gibt keinen
Cloud-Dienst und keine HTTP-Verbindung der App zum ESP.
