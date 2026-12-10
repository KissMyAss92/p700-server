# Hardware und Erstinbetriebnahme

Ziel: **ESP32-S3-DevKitC-1-N16R8**, 16 MB Flash und 8 MB Octal-PSRAM,
Brother **PT-P700**. Andere ESP-Varianten und Brother-Modelle sind nicht freigegeben.
Ein erster Testdruck mit dieser Kombination wurde vom Benutzer bestätigt.
Unterstützte Kombination und Prüfungen: [Tests und Kompatibilität](TESTING.md).

## Einfache Variante ohne Löten

Für den externen Aufbau sind **keine Lötarbeiten nötig**. Der P700 bleibt dabei
geschlossen.

| Menge | Teil |
| --- | --- |
| 1 | Brother PT-P700 mit eigener Stromversorgung und TZe-Kassette |
| 1 | ESP32-S3-DevKitC-1-N16R8, 16 MB Flash und 8 MB Octal-PSRAM, mit nativem USB-C-Anschluss und separatem USB-to-UART-Anschluss |
| 1 | USB-C-auf-Mini-USB-B-**Datenkabel**, vom nativen USB-C-Port des ESP zum Drucker |
| 1 | Datenfähiges USB-Kabel passend zur USB-to-UART-Buchse des ESP, zum Flashen und zur Stromversorgung |
| 1 | USB-Stromquelle für den ESP, etwa ein PC oder ein USB-Netzteil |

Die USB-Buchsen und die VBUS-Versorgung der konkreten Boardrevision vor dem
Anschließen prüfen. [Hinweise zu Boardrevision und VBUS](#verbindungen)

1. Den **USB-to-UART-Anschluss** des ESP über ein USB-Kabel mit Strom versorgen.
2. Den **nativen USB-Anschluss** des ESP mit einem **USB-C-auf-Mini-USB-B-Datenkabel**
   an die USB-Buchse des P700 anschließen. Ein reines Ladekabel reicht nicht.
3. Den **P700 separat mit Strom versorgen** und **Editor Lite ausschalten**.

Die beiden ESP-Buchsen haben unterschiedliche Aufgaben: USB-to-UART dient auch
zum erstmaligen Flashen, der native USB-Port verbindet den Drucker.

## Optional: interner Aufbau des Prototyps

<a href="images/P700-PCB.jpg"><img src="images/P700-PCB.jpg" width="720" alt="Geöffneter Brother PT-P700 mit vom Benutzer markierten Anschlussstellen für 3,3 V, USB D+, USB D− und GND"></a>

Vom Benutzer bereitgestelltes und beschriftetes Foto des eigenen Umbaus.
[Bild in voller Auflösung öffnen](images/P700-PCB.jpg).
Die Markierungen dokumentieren die Anschlussstellen an dieser Platine:

| Signal im Foto | Anschluss am ESP32-S3 |
| --- | --- |
| 3,3 V | 3V3 |
| GND | GND |
| D+ | GPIO20 / USB D+ |
| D− | GPIO19 / USB D− |

D+ und D− werden jeweils gleichnamig verbunden. Der Benutzer hat die
3,3-V-Versorgung an seinem Gerät mit dem Multimeter identifiziert und nach
Korrektur einer Lötstelle einen Testdruck bestätigt. Stromreserve und
Übertragbarkeit auf andere Platinenrevisionen sind noch nicht vermessen.
Die beiden 3,3-V-Markierungen im Foto gehören zu diesem internen Umbau;
für einen externen USB-Hostanschluss gelten die folgenden VBUS-Hinweise.

## Verbindungen

| Verbindung | Verwendung |
| --- | --- |
| Board USB-to-UART | Firmware erstmals schreiben, serielle Konsole, Boardversorgung entsprechend Boardrevision |
| Nativer ESP-USB-Port | USB-Host für den P700; keine gleichzeitige USB-Debugverbindung zum PC |
| GPIO19 | USB D−, bei eigener Host-Buchse |
| GPIO20 | USB D+, bei eigener Host-Buchse |
| GPIO0 / BOOT | Kurz drücken und loslassen: letztes gehaltenes Kettenetikett ausgeben und schneiden. Zwei Sekunden halten: neue BLE-Kopplungen für 120 Sekunden zulassen |
| RESET / EN | ESP neu starten; nicht zur Kettenausgabe verwenden |
| P700-Stromversorgung | Drucker separat entsprechend Brother-Vorgaben versorgen |

Datenkabel/Host-Adapter müssen zum tatsächlichen Boardanschluss und zum USB-Anschluss
des P700 passen. Ein reines Ladekabel reicht nicht. Bei einer externen Host-Buchse D+/D− kurz und
als Paar führen, gemeinsame Masse verwenden und am Drucker-USB **5 V VBUS** vorsehen.
GPIO19/20 sind Datenleitungen, keine Versorgungsausgänge.

**VBUS gehört zur Hardwareprüfung:** Der DevKitC-1 ist kein fertiges USB-Host-Shield.
Seine USB-Versorgung ist revisionsabhängig; aus einer Versorgung am UART-Port folgt
nicht automatisch, dass der native Port 5 V an den Drucker ausgibt. Den konkreten
Schaltplan und Adapter prüfen. Für eine eigene Host-Buchse eine geeignete begrenzte
5-V-Versorgung mit Rückspeiseschutz vorsehen. Die Firmware schaltet keinen externen
VBUS-GPIO. Zwei unabhängige 5-V-Quellen nicht ungeprüft verbinden.

Grundlagen: [Espressif Boardhandbuch](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html),
[Schaltplan der Revision 1.1](https://dl.espressif.com/dl/schematics/SCH_ESP32-S3-DevKitC-1_V1.1_20220413.pdf)
und [ESP-IDF USB-Host](https://docs.espressif.com/projects/esp-idf/en/v5.5.1/esp32s3/api-reference/peripherals/usb_host.html).
Die Anleitung ersetzt keine Identifikation der tatsächlich vorhandenen Boardrevision.

## Reihenfolge für den ersten Test

1. Boardaufdruck N16R8 und Versorgung/Adapter prüfen. Das Firmwarepaket gemäß
   [Build-Anleitung](BUILD.md#firmware) erzeugen und den ESP zunächst ohne Drucker
   über USB-UART mit dem **Factory-Image** flashen. Den konkreten Befehl mit dem
   passenden seriellen Port enthält `FLASHING.txt` im erzeugten Paket.
2. Über USB-UART die Konsole ansehen: PSRAM muss erkannt werden, Neustartschleifen dürfen nicht auftreten.
3. Setup-WLAN `P700-Setup-…` mit `123456789` öffnen; `http://192.168.4.1/` muss die Anmeldung anzeigen. Mit dem Gerätepasswort anmelden, dann öffnet sich der Editor.
4. Am P700 **Editor Lite ausschalten**, TZe-Band einsetzen, Drucker einschalten.
5. P700 mit dem Hostanschluss verbinden. Unter **Einstellungen** müssen Verbindung und Bandbreite erscheinen.
6. Erst ein kurzes Standardetikett mit einer Kopie drucken. Dann Maße mit Lineal prüfen.
7. Die [Android-APK bauen](BUILD.md#android), auf das Smartphone übertragen und
   öffnen. Falls Android nachfragt, die Installation für die verwendete Datei-App
   erlauben. Bluetooth einschalten und in **Einstellungen → ESP über Bluetooth
   auswählen** den ESP wählen. Die Bluetooth-/Gerätesuche-Berechtigung zulassen;
   bei älteren Android-Versionen wird dafür eine Standortberechtigung verlangt.
   Mit dem Gerätepasswort `123456789` anmelden und dasselbe Etikett per BLE drucken.
   Erst danach Serien und OTA erproben.

Das Display fehlt: Für einen neuen BLE-Partner die ersten zwei Minuten nach Einschalten
nutzen oder BOOT im laufenden Betrieb zwei Sekunden halten. Bestehende Partner bleiben
auch außerhalb dieses Fensters zulässig. BOOT zusammen mit RESET ist weiterhin der
Hardware-Downloadmodus und kein Kopplungsbefehl.

Ein kurzer BOOT-Druck löst beim Loslassen dieselbe Kettenausgabe wie
`p700_flush` aus. Bereits wartende Kettenetiketten werden vorher
abgearbeitet. Bei leerer Kette bewegt sich kein Band; mehrere Tastendrücke
während derselben wartenden Ausgabe erzeugen keinen weiteren Ausgabeauftrag.
Bei ungeklärter Bandposition oder einem Druckerfehler bleibt die Ausgabe
gesperrt; BOOT bestätigt keine Wiederherstellung. Ablehnungen erscheinen im
seriellen Log. Ein langer Druck öffnet ausschließlich die BLE-Kopplung und löst
beim Loslassen keine Ausgabe aus. Eine beim Firmwarestart bereits gedrückte
Taste wird erst nach dem Loslassen für neue Betätigungen freigegeben.

## Wiederherstellung

Bei einem fehlgeschlagenen OTA-Start soll der Bootloader zum vorherigen Slot
zurückkehren. Bei anderen Startproblemen USB-UART verwenden und Logs sichern.
Das Factory-Image ist für die Ersteinrichtung, OTA-App-Images für normale Updates.
Das Programm löscht NVS bei Fehlern nicht automatisch. Ein bewusstes Löschen von
NVS/Flash setzt WLAN, Gerätepasswort, Lesetoken und Bluetooth-Kopplungen zurück;
vorher gespeicherte Vorlagen auf dem Smartphone exportieren.
