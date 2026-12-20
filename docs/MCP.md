# MCP-Druckzugang

Ab Firmware 1.1.0 kann der Drucker Text, QR-Code und Data Matrix ECC 200 direkt auf dem ESP32-S3 rendern. Für den Druck darf der Editor geschlossen sein. Der Einzelschnitt und die Warteschlange werden mit Browser und Android-App geteilt.

## Einrichten

1. Drucker über USB anschließen, Editor Lite ausschalten und die Kassette einsetzen. ESP und MCP-Client müssen sich im Netz erreichen können.
2. Im Editor anmelden und **Einstellungen → MCP-Druckzugang → Zugang aktivieren** wählen. Für die Ersteinrichtung die gekoppelte Android-App ab 1.1.0 oder den Webeditor in einem vertrauenswürdigen Netz verwenden. Der Webeditor verwendet weiterhin HTTP.
3. Das einmal angezeigte Token kopieren und **Gerätezertifikat speichern** wählen. Der Editor erzeugt ein zufälliges Token und übermittelt bei der Einrichtung seinen SHA-256-Prüfwert. Der ESP erzeugt den privaten TLS-Schlüssel auf dem Gerät.
4. Im MCP-Client einen Server mit **Streamable HTTP**, der angezeigten HTTPS-URL und Bearer-Authentifizierung eintragen. Der Header lautet `Authorization: Bearer <Token>`. Das gespeicherte PEM-Zertifikat als Vertrauensanker für diese Verbindung hinterlegen. Der angezeigte Gerätename mit `.local` muss vom Rechner des Clients auflösbar sein.
5. Zuerst `p700_status` aufrufen und `connected`, `ready` und `width` kontrollieren. Der Gerätecode 4 steht für 3,5-mm-Band.

**Token erneuern** ersetzt den bisherigen Zugang. Nach einer Änderung des ESP-Hostnamens das Token erneuern und das neue Zertifikat und die neue URL im Client übernehmen. **Zugang widerrufen** schaltet den HTTPS-Dienst ab. Standardmäßig ist der Zugang deaktiviert.

## Drucken

| Feld von `p700_print_text` | Bedeutung |
| --- | --- |
| `id` | Pro neuem Auftrag eine eindeutige ID aus 8–64 Kleinbuchstaben, Ziffern und Bindestrichen wählen. |
| `text` | Eine oder zwei Zeilen, Zeilenumbruch als `\n`. Druckbare Latin-1-Zeichen einschließlich Umlauten und ß. |
| `text_size_mm` | Höhe einer Schriftzeile einschließlich Ober- und Unterlängen, 1,7–18 mm. Ohne Angabe passt die Firmware die Höhe an Zeilenzahl und Band an. |
| `length_mm` | Fertige Länge mit Druckerrändern, auf 180-dpi-Punkte gerundet. Einzelschnitt ab 24,5 mm, bis 1000 mm auf TZe und 500 mm auf HSe. Ohne Angabe ergibt sich die Länge aus dem Inhalt. |
| `qr` oder `data_matrix` | Inhalt für einen Code pro Etikett, optional neben Text. UTF-8, höchstens 512 Eingabebytes. Die tatsächlich nutzbare Kapazität hängt von Inhalt und Band ab. |
| `copies` | 1–20 Kopien, standardmäßig eine. |
| `cut_mode` | `immediate` ist der Standard. `chain` hängt ein Etikett an die aktuelle Druckkette an und setzt `chain_epoch` voraus. |
| `chain_epoch` | Bei `chain` erforderlich. 16-stellige Hex-Zeichenfolge aus `p700_status.chain.epoch`. Bei Wiederholung zusammen mit der ursprünglichen ID unverändert mitsenden. |

Firmware 1.1.3 zeichnet MCP-Text mit DejaVu Sans in mittlerer Strichstärke direkt auf das 180-dpi-Druckraster. Bei automatischer Schriftgröße bestimmen die Buchstabenkonturen und die bedruckbare Bandhöhe die Größe.

Auf 6-mm-TZe druckt Firmware 1.1.4 Data Matrix mit drei Druckpunkten pro Modul, wenn Text, Code und Weißrand in die gewählte Länge passen. Bei knapperem Platz verwendet der Drucker zwei Druckpunkte pro Modul.

Dieses Beispiel druckt zwei schmale Inventaretiketten mit Data Matrix.

```json
{"id":"inventar-0042","data_matrix":"123456","length_mm":30,"copies":2}
```

Dieses Beispiel setzt zwei Zeilen Text in 3 mm Höhe neben einen QR-Code auf 12-mm-TZe.

```json
{"id":"etikett-0043","text":"Küche\nÖl","text_size_mm":3,"qr":"P700","length_mm":60}
```

Data Matrix verwendet zwei Druckpunkte pro Modul und eine Ruhezone von einem Modul auf jeder Seite. Sechs Ziffern passen in ein 10 × 10-Symbol, mit Ruhezone also in **24 × 24 Druckpunkte** (rund 3,4 × 3,4 mm). Das passt ins Raster für 3,5-mm-TZe. Wenn die automatische Symbolwahl zu hoch ausfällt, prüft die Firmware zusätzlich die sechs klassischen rechteckigen ECC-200-Formate.

QR verwendet vier Module Ruhezone pro Seite und mindestens zwei Druckpunkte pro Modul. Der kleinste QR-Code braucht damit 58 × 58 Punkte. Kurze Inhalte passen ab 12-mm-Band. Bei zu wenig Platz meldet die Firmware den Fehler vor dem Einreihen. Die Lesbarkeit auf echtem Band hängt auch von Druck, Material und Scanner ab.

## Auftragsstatus

`p700_job_status` fragt einen Beleg über die ID ab. `queued` bedeutet eingereiht, `printing` läuft, `done` ist vom Drucker bestätigt und `sent` bezeichnet einen zeitlich geschätzten Abschluss. Mit `p700_cancel_job` lässt sich ein wartender Auftrag zurückziehen. Ein bereits laufender Druck endet regulär.

Beim Wiederholen desselben Druckaufrufs dieselbe ID verwenden. Solange der Beleg im ESP-RAM vorliegt, liefert die Firmware den vorhandenen Zustand zurück. Nach Neustart, abgelaufenem Beleg oder unklarer Rückmeldung zuerst die Ausgabe prüfen.

## Kettendruck für den Lazy Shop Organizer

Seit Firmware 1.1.11 ist Kettendruck im Standard-Build verfügbar. Der Client
bietet den Modus an, wenn `p700_status.chain.supported` den Wert `true` hat.
[Protokoll und Geräteprüfung](CUTTING.md#kettendruck-über-getrennte-shopaufträge)

Ab 1.1.14 unterstützt die Kette alle Bandbreiten und Längen des MCP-Einzeldrucks
auf laminiertem und nicht laminiertem TZe sowie HSe. Pro Aufruf ist eine Kopie
möglich. Während einer offenen Kette muss dieselbe Kassette eingelegt bleiben.

1. In der Shop-Anbindung standardmäßig `immediate` verwenden. Dieses Beispiel
   zeigt ein 25-mm-Kettenetikett mit Data Matrix für 6-mm-TZe.

   ```json
   {"id":"shop-0042","text":"BAT42","data_matrix":"B5","text_size_mm":4.5,"length_mm":25,"copies":1,"cut_mode":"chain","chain_epoch":"1234567890abcdef"}
   ```

2. `p700_job_status` mit der Auftrags-ID abfragen. `printed: 1` mit
   `delivery: "pending"` heißt, dass das Etikett nach Protokollstand gedruckt
   ist und am Gerät gehalten wird. Der nächste Kettenauftrag transportiert
   es zur Ausgabe. Dessen Beleg enthält `released_job_id`, und der ältere
   Beleg wechselt zu `delivery: "released"`.
3. **Letzten Auftrag ausgeben** ruft `p700_flush` mit eigener stabiler ID und
   der aktuellen Epoche auf. Beim Ausschalten der Shop-Option zuerst keine
   weiteren Kettenaufträge zulassen, dann mit demselben Dialog leeren. Auf
   den Ausgabe-Beleg und `chain.state: "idle"` warten, bevor der Shop wieder
   Standardaufträge abschickt.

   ```json
   {"id":"shop-flush-0043","chain_epoch":"1234567890abcdef"}
   ```

   Die Ausgabe läuft in derselben Warteschlange wie Kettenetiketten.
   Eine leere Kette ergibt `done` ohne Bandbewegung. Eine leere
   `released_job_id` zeigt, dass dieser Auftrag kein Etikett ausgegeben hat.

### Kettenstatus und Belege

| Feld in `p700_status.chain` | Bedeutung |
| --- | --- |
| `supported` | Verfügbarkeit in der laufenden Firmware. |
| `epoch` | Gültige Epoche für neue Kettenaufträge, Ausgabe und Wiederaufnahme. |
| `state` | `idle` frei, `reserved` Kettenauftrag wartet oder läuft, `open` vorgemerkte Ausgabe, `unknown` Bandposition unklar. |
| `reason` | Fehlercode zu `unknown`, sonst leer. |
| `blocks_immediate` | Gerät ist für Kettendruck reserviert. Auch Web-, Android- und Rasteraufträge erhalten eine Fehlermeldung. |
| `pending` | Liste der Kettenetikett-Belege mit `delivery: "pending"` oder `"unknown"`. |

Kettenbelege ergänzen `operation` (`chain_print`, `flush`, `recover`),
`delivery` (`none`, `pending`, `released`, `unknown`, `unverified`),
`delivery_estimated`, `released_job_id`, `error_code` und bei einem
Protokollfehler optional `printer_error`. `state` und `estimated` beziehen
sich auf den ausgeführten Auftrag. `sent` beruht auf der gemeldeten Druckphase
und der geschätzten Dauer. `released` ist eine aus dem Protokoll abgeleitete
Ausgabe (`delivery_estimated: true`). Das P700-Statuspaket liefert keine
Messerposition. `unverified` bezeichnet eine am Gerät geklärte Kette mit
weiterhin unbekanntem Ausgang des einzelnen Etiketts. Bei `flush` und
`recover` bleiben `copies` und `printed` bei 0.

Der ESP speichert Kettenbelege vor der Geräteaktion im NVS. Eine Wiederholung
derselben ID liefert den vorhandenen Beleg. Die Firmware behält bis zu 32
Kettenbelege und erhält ungeklärte und wartende Einträge beim Kürzen. Zugleich
wechselt die Epoche. Sobald ein Beleg herausfällt, verhindert die alte Epoche
eine erneute Ausführung des ursprünglichen Aufrufs. Der Client speichert die
Epoche mit der ID. Bei einer unklaren Antwort zuerst `p700_job_status`
abfragen und eine ID nie mit der aktuellen Epoche neu senden. Epochenwechsel
nach einer eindeutig abgewiesenen, frischen Anfrage erlauben einen neuen
Auftrag mit frischer ID. Standarddruck nutzt weiterhin RAM-Belege.

### Fehler und Wiederaufnahme

| `error_code` oder `chain.reason` | Aktion im Shop |
| --- | --- |
| `chain_label_unsupported` | Bandtyp, Breite, Länge und Kopienzahl (eine) prüfen. |
| `chain_open`, `printer_busy`, `queue_full` | Status neu lesen. Offene Kette gezielt ausgeben oder laufende Aufträge beziehungsweise Upload abwarten. |
| `chain_epoch_expired`, `id_conflict` | Ursprünglichen Beleg prüfen. Eine möglicherweise ausgeführte Anfrage nicht mit einer anderen Epoche oder einem anderen Auftragstyp erneut abschicken. |
| `esp_restarted`, `usb_disconnected`, `tape_changed`, `printer_status_lost`, `printer_error`, `chain_position_unknown` | Automatik anhalten. Band und physische Ausgabe am P700 prüfen. Ein beim Ausfall noch wartender Kettenauftrag wird nicht automatisch ausgeführt. |
| `chain_storage_error` | ESP-Speicherzustand klären. Solange dauerhafte Belege fehlen, bleibt die Druckkette gesperrt. |
| `printer_not_ready`, `chain_not_unknown`, `job_running` | Gerät und Kettenstatus neu lesen. Einen bereits laufenden Auftrag auslaufen lassen. |

Ein Fehler bei der Annahme liefert `ok: false`. Ein bereits angenommener
Auftrag bleibt mit `ok: true` abfragbar und kann `state: "error"` melden.
Der ESP kennt keine eindeutige Kassetten-ID. Eine unbeobachtete Entnahme mit
gleichen Bandwerten oder ein manueller Eingriff am Gerät kann die Lage
verändern. Während einer bekannten offenen Kette **Feed & Cut am Gerät**
und Kassettenwechsel vermeiden.

Bei `unknown` muss jemand am P700 verbliebene Etiketten prüfen und das Band
manuell in eine definierte Ausgangslage bringen, etwa mit **Feed & Cut** und
anschließender Sichtprüfung. Erst danach `p700_recover_chain` senden. Das
Werkzeug bestätigt die Klärung im NVS ohne Bandbewegung. Bei getrenntem USB
oder fehlerhaftem Druckerstatus wartet die Wiederaufnahme auf einen gültigen
Status. Aufträge mit ungeklärtem Ergebnis bleiben über ihren Beleg erkennbar.

```json
{"id":"shop-recovery-0044","chain_epoch":"1234567890abcdef","confirm_band_cleared":true}
```

Der Endpunkt unterstützt `initialize`, `notifications/initialized`, `ping`, `tools/list` und `tools/call` über HTTPS-POST auf `/mcp`. Er unterstützt die Protokollstände 2025-03-26, 2025-06-18 und 2025-11-25. Druckaufträge laufen asynchron. Den Fortschritt fragt der Client über die Auftrags-ID ab. [MCP-Transportspezifikation](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

## Lokal prüfen

Mit aktivierter ESP-IDF-Umgebung prüft `sh tests/mcp.sh` den Dispatcher, die Rasterung und die Gerätewarteschlange mit simuliertem USB und NVS. Für unabhängiges Rücklesen der ausgegebenen Raster `MCP_DECODER_PYTHON` auf einen Python-Interpreter mit Pillow und zxing-cpp setzen. Der Firmware-Build prüft zusätzlich, ob Code und Weboberfläche gemeinsam in den OTA-Slot passen.
