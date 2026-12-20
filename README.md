# P700 Server

![P700 Server – Etiketten per App und Browser](docs/images/readme-header.png)

<p align="center">Brother P-touch P700 über einen ESP32-S3 bedienen.<br>Unterwegs per Android-App und Bluetooth, im WLAN per Browser.</p>

<p align="center">
<a href="docs/TESTING.md"><img src="docs/badges/version.svg" alt="Firmware 1.1.14"></a>
<a href="docs/HARDWARE.md"><img src="docs/badges/board.svg" alt="ESP32-S3 N16R8"></a>
<a href="docs/TESTING.md"><img src="docs/badges/build.svg" alt="Lokale Builds geprüft"></a>
<a href="docs/TESTING.md"><img src="docs/badges/hardware.svg" alt="Praxistest Referenz 1.0.0"></a>
<a href="LICENSE"><img src="docs/badges/license.svg" alt="MIT"></a>
</p>

<p align="center"><a href="#funktionen">Funktionen</a> · <a href="#gehäuse-und-blende">Gehäuse</a> · <a href="#einrichtung">Einrichtung</a> · <a href="#dokumentation">Dokumentation</a> · <a href="docs/BUILD.md">Entwicklung</a></p>

P700 Server besteht aus einer ESP32-Firmware, der Android-App **P700 ESP Client** und einem gemeinsamen
Etiketteneditor. Browser oder App berechnen das Druckbild; der ESP überträgt es per USB
an den P700. Die Android-App enthält den Editor vollständig und benötigt unterwegs
weder WLAN noch Internet, DNS oder ein HTTPS-Zertifikat.

**Entwicklungsstand.** Firmware 1.1.14 für den ESP32-S3 N16R8.
[Downloads](https://github.com/KissMyAss92/p700-server/releases) ·
[Tests und Kompatibilität](docs/TESTING.md).

## Funktionen

- Verständliche Druckerfehler mit Abhilfe und gespeichertem Fehlergrund bei unterbrochenen Stapeln.
- Etiketten im Browser oder in der Android-App gestalten und als Stapel drucken.
- Kettendruck über MCP für alle unterstützten TZe- und HSe-Bänder. Im Webeditor lässt sich eine blockierende Kette nach der Bandprüfung löschen und der Druck fortsetzen. [Ablauf und Prüfgrenzen](docs/CUTTING.md#kettendruck-über-getrennte-shopaufträge)
- Letztes gehaltenes Kettenetikett direkt am ESP ausgeben und schneiden: **BOOT kurz drücken**. Langdruck öffnet weiterhin die Bluetooth-Kopplung.
- Text, QR und Data Matrix direkt über den MCP-Druckzugang drucken. [MCP einrichten](docs/MCP.md)
- **Standard, Kabelumlauf, Frontplatte, Fahne, Patchpanel, Verteiler und Klemmleiste.**
- Text, Symbole, Bilder, QR-/Barcodes, Nummernserien und CSV-Import.
- Automatischer Zuschnitt oder zusammenhängende Streifen mit Schnittlinien.
- Automatische Bandbreite, Schriftgröße und Zeilenumbrüche bei fester Länge.
- Vorschau und Einzellänge in jeder Stapelkarte, Vorlagen und gespeicherte Einstellungen pro Etikettenformat.
- TZe, nicht laminierte Kassetten und HSe-Schrumpfschlauch (2:1).

Die App zeigt Fortschritt beim Verbinden und Anmelden. Auf Wunsch merkt sie sich
das Gerätepasswort verschlüsselt pro ESP. Beim Öffnen verbindet sie sich mit dem
zuletzt verwendeten ESP und meldet sich wieder an. Unter **Einstellungen → Zugang** lassen sich gespeicherte Passwörter löschen.

[Formate und Parameter](docs/FORMATS.md) · [Zuschnitt und Verschnitt](docs/CUTTING.md)

## Oberfläche

<p align="center">
<a href="docs/images/editor-desktop.png"><img src="docs/images/editor-desktop.png" width="560" alt="Etiketteneditor am Desktop"></a>
<a href="docs/images/editor-mobile.png"><img src="docs/images/editor-mobile.png" width="258" alt="Etiketteneditor auf dem Smartphone"></a>
</p>

Browser und App teilen sich den Editor. Die Bilder zeigen simulierte Gerätedaten;
anklicken öffnet die volle Auflösung. Weitere Ansichten:
[Einstellungen](docs/images/device-mobile.png) · [Druckstapel](docs/images/queue-mobile.png) ·
[Stapelkarten mit Vorschau und Länge](docs/images/queue-cards-mobile.png).

## Gehäuse und Blende

<p align="center">
<a href="hardware/gehaeuse/esp-gehaeuse-part-1.stl"><img src="hardware/gehaeuse/esp-gehaeuse-part-1.png" width="250" alt="ESP-Gehäuse Part 1"></a>
<a href="hardware/gehaeuse/esp-gehaeuse-part-2.stl"><img src="hardware/gehaeuse/esp-gehaeuse-part-2.png" width="250" alt="ESP-Gehäuse Part 2"></a>
<a href="hardware/gehaeuse/blende-p700.3mf"><img src="hardware/gehaeuse/blende-p700.png" width="250" alt="Blende für P700"></a>
</p>

[ESP-Gehäuse Part 1 (STL)](hardware/gehaeuse/esp-gehaeuse-part-1.stl) ·
[ESP-Gehäuse Part 2 (STL)](hardware/gehaeuse/esp-gehaeuse-part-2.stl) ·
[Blende für P700 (3MF)](hardware/gehaeuse/blende-p700.3mf).

<p align="center">
<a href="hardware/gehaeuse/blende-p700-aufgeklebt.png"><img src="hardware/gehaeuse/blende-p700-aufgeklebt.png" width="560" alt="Aufgeklebte Blende am Brother P-touch P700"></a>
</p>

Die Modellbilder zeigen 3D-Vorschauen; das Foto zeigt die aufgeklebte Blende.
Modelle von Niun: **Share alike, no commercial**.
[Maße, Nutzung und Prüfstand](hardware/gehaeuse/README.md).

## Einrichtung

1. **Hardware vorbereiten:** ESP32-S3-DevKitC-1 **N16R8**, Brother **PT-P700**,
   TZe-Band oder HSe-Schrumpfschlauch und passende USB-Host-Verkabelung. Am Drucker **Editor Lite ausschalten**.
   [Anschluss und Stromversorgung mit Platinenfoto](docs/HARDWARE.md).
2. **Installieren:** Das Firmwarepaket aus dem [Release](https://github.com/KissMyAss92/p700-server/releases)
   laden und den leeren ESP über USB-UART mit dem Factory-Image nach `FLASHING.txt`
   einrichten. Für Android die APK aus demselben Release verwenden.
   [Selbst bauen](docs/BUILD.md) · [Erste Schritte](docs/HARDWARE.md#reihenfolge-für-den-ersten-test).
3. **Verbinden:** In der App unter **Einstellungen** den ESP per Bluetooth auswählen.
   Für eine neue Kopplung den ESP neu starten oder **BOOT zwei Sekunden halten**.
   Für den Browser mit dem Heimnetz des ESP oder seinem Setup-WLAN verbinden (siehe unten).
   Gerätepasswort beim ersten Start: **`123456789`**; anschließend unter **Zugang** ändern.
4. **Im Browser anmelden:** Vor dem Editor das Gerätepasswort eingeben. Die
   Anmeldung bleibt bis zum Abmelden, Ablauf der Sitzung oder ESP-Neustart gültig.
5. **Drucken:** Bandbreite und Format wählen, Text eingeben, Vorschau prüfen.
   **Sammeln** fügt Etiketten zum Stapel hinzu; gedruckt wird erst auf Knopfdruck.

**Schrumpfschlauch:** Eine HSe-17,7-mm-Kassette wird vom Drucker als 18 mm
gemeldet. Unter **Band → Material → Schrumpfschlauch (HSe)** die passende
Druckfläche wählen, wenn die Kassette sich als nicht laminiertes Band meldet.
Eindeutig als HSe erkannte Kassetten werden automatisch berücksichtigt.

Optional unter **Einstellungen → WLAN** das Heimnetz hinterlegen. Danach ist der ESP
unter seiner lokalen IP im Browser erreichbar. Ohne erreichbares WLAN öffnet er
**`P700-Setup-…`**, Passwort **`123456789`**. Darin **`http://192.168.4.1/`** öffnen.
Die Einstellungen sind auch direkt unter `http://<ESP-IP>/#settings` erreichbar.
Bereits gespeicherte Gerätepasswörter bleiben bei Firmwareupdates erhalten.

**Nur im vertrauenswürdigen lokalen Netz verwenden:** Das Webinterface unterstützt
**ausschließlich unverschlüsseltes HTTP, kein HTTPS**. Passwörter und Druckinhalte
werden dabei unverschlüsselt übertragen. **Nicht offen ins Internet stellen und
keine Portfreigabe zum ESP einrichten.**

Beim Wechsel von einer bisherigen Debug-App zur Release-App diese einmal deinstallieren;
dabei werden ihre lokalen Daten gelöscht. Spätere Release-APKs können als Update installiert werden.

Firmwareupdates erfolgen unter **Einstellungen → Updates → Firmware lokal hochladen**.
Dort `update.json` und die App-Firmware auswählen.
[Updateablauf und Grenzen](docs/OTA.md).

## Dokumentation

| Thema | Anleitung |
| --- | --- |
| Hardware, USB und Stromversorgung | [Hardware](docs/HARDWARE.md) |
| Formate, Gestaltung und Speicherung | [Etikettenformate](docs/FORMATS.md) |
| Zuschnitt, kurze Etiketten und Stapel | [Druck und Schnitt](docs/CUTTING.md) |
| Firmware und Android bauen | [Entwicklung und Build](docs/BUILD.md) |
| Updates und Release-Dateien | [OTA](docs/OTA.md) |
| Tests und Kompatibilität | [Übersicht](docs/TESTING.md) |
| MCP-Druckzugang ab Firmware 1.1.0 | [Einrichten, Schriftgröße, Länge und Matrixcodes](docs/MCP.md) |
| Architektur und Schnittstellen | [Protokoll](docs/PROTOCOL.md) |

Quellcode unter [MIT](LICENSE). Übernommene Komponenten, ihre Lizenzen und die
Nutzungsbedingungen der 3D-Modelle sind in [THIRD_PARTY.md](THIRD_PARTY.md)
verlinkt. Das bereitgestellte Originalmotiv und die
bearbeitbare Kopfkarte bleiben im Repository erhalten.

---

Made with AI assistance. Most of this project was generated with AI.
