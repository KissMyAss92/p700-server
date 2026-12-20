# Tests und Kompatibilität

**Entwicklungsstand.** Zielhardware ist ein Brother PT-P700 am
ESP32-S3-DevKitC-1-N16R8. Android wird ab Version 8 unterstützt.

| Bereich | Geprüfter Umfang |
| --- | --- |
| Editor | 40 automatisierte Layout-, Raster- und Formatprüfungen. Browser- und Brückentests lieferten mit einem simulierten Drucker erfolgreiche Ergebnisse. |
| Firmware | Native Tests für USB-Sitzung, Druckwarteschlange, BOOT-Taste, Anmeldung und MCP. Der ESP32-S3-Build und die Firmware-Prüfsummen wurden geprüft (ESP-IDF 5.5.1). |
| Android | Release-Build und Lint für 1.1.3 bestanden. |
| Referenzgerät | An früheren Versionen sind USB-Druck, lokaler OTA-Upload mit Erhalt der WLAN-Einstellungen, Android-Druck über BLE sowie ein Kettenabschluss ohne zusätzlichen leeren Abschnitt bestätigt. |

In 1.1.14 prüfen simulierte USB-Sitzungen Kettendruck und Ausgabe auf TZe und HSe sowie die Erkennung von Bandwechseln. Der Browsertest prüft Abbrechen und Fortsetzen eines blockierten Einzel- und Sammeldrucks mit unveränderter Auftrags-ID.

## Formatwechsel und Schnitthinweise · Firmware 1.1.16

Der Browser prüft den Wechsel von fester Umlauflänge zur Fahne, die Änderung
des Kabelumfangs und die Rückkehr zum gespeicherten Umlauf. Nach ungültiger
Modulbreite lassen sich Patchpanel und Klemmleiste öffnen. Bei vier Klemmen
à 5,2 mm erscheint der manuelle Schnitthinweis, bei fünf verschwindet er.
Die Druckerantworten im Browser sind simuliert.

## Offen

- Gerätetest der öffentlichen Firmware 1.1.16 und der Android-App 1.1.3.
- VBUS und Kabel am lötfreien Aufbau für die jeweilige Boardrevision und
  vollständige praktische Prüfung der Schnitt- und Etikettenformate.

Der Druckstatus `sent` bedeutet Übertragung mit geschätztem Abschluss. Bei
unklarer Bestätigung löst die Firmware keine automatische Druckwiederholung aus.

[Prüfungen ausführen](BUILD.md#editor-und-prüfungen) · [Hardware](HARDWARE.md) · [Zuschnitt](CUTTING.md)
